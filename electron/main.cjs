const { app, BrowserWindow, ipcMain, Menu, nativeImage, powerMonitor, Tray } = require('electron/main')
const path = require('node:path')
const fs = require('node:fs/promises')
const { autoUpdater } = require('electron-updater')
const { NativeBleController } = require('./native-ble.cjs')
const { freshCodexSnapshot, resolveTimedCodexState } = require('./codex-state.cjs')
const { STATUS_TRAY_STYLE, createStatusDotPng } = require('./status-tray.cjs')
const { isPendingReleaseMetadataError, releaseNotesToPlainText } = require('./update-utils.cjs')

let mainWindow = null
let statusTray = null
let statusTrayBlinkTimer = null
let currentCodexState = 'off'
let ble = null
let hookPollTimer = null
let codexLightDebounceTimer = null
let pendingCodexLightState = null
let lastHookStateKey = ''
let quitInProgress = false
let codexSettings = null
let lastCommand = '{"cmd":"off"}'
let lastCommandOwner = null
let loadedPersistedCodexSettings = false
let bleCommandQueue = Promise.resolve()
let appSettings = { launchAtLogin: false, autoCheckUpdates: true }
let updateState = { status: 'idle', currentVersion: app.getVersion() }
let updateCheckPromise = null

const ALL_OFF_COMMAND = '[{"output":"8_BIT_RGB","cmd":"off"},{"output":"TRAFFIC_LIGHT","light":[]}]'
const LOGIN_LAUNCH_ARG = '--launched-at-login'
// Agent state changes are debounced so rapid hook bursts settle before a BLE write.
const CODEX_LIGHT_DEBOUNCE_MS = 1000

function shouldStartHidden() {
  if (process.argv.includes(LOGIN_LAUNCH_ARG)) return true
  if (process.platform === 'darwin') {
    const loginSettings = app.getLoginItemSettings()
    return Boolean(loginSettings.wasOpenedAtLogin || loginSettings.wasOpenedAsHidden)
  }
  return false
}

function applyLaunchAtLoginSetting(enabled) {
  if (process.platform === 'darwin') {
    app.setLoginItemSettings({ openAtLogin: enabled, openAsHidden: enabled })
  } else if (process.platform === 'win32') {
    app.setLoginItemSettings({ openAtLogin: enabled, args: enabled ? [LOGIN_LAUNCH_ARG] : [] })
  }
}

function turnOffAllLights({ rememberManual = false } = {}) {
  if (rememberManual) {
    lastCommand = ALL_OFF_COMMAND
    lastCommandOwner = { owner: 'manual' }
    void saveCodexSettings().catch(() => {})
  }
  if (!ble?.state().connected) return Promise.resolve()
  return sendBleCommand(ALL_OFF_COMMAND).catch(() => {})
}

function handleSystemSuspend() {
  void turnOffAllLights({ rememberManual: false })
}

function handleSystemResume() {
  ble?.resume().catch(() => {})
}

function appSettingsPath() {
  return path.join(app.getPath('userData'), 'app-settings.json')
}

async function loadAppSettings() {
  try {
    const saved = JSON.parse(await fs.readFile(appSettingsPath(), 'utf8'))
    appSettings = {
      launchAtLogin: saved.launchAtLogin === true,
      autoCheckUpdates: saved.autoCheckUpdates !== false,
    }
  } catch {
    appSettings = { launchAtLogin: false, autoCheckUpdates: true }
  }
  if (process.platform === 'darwin' || process.platform === 'win32') {
    const actual = app.getLoginItemSettings().openAtLogin
    appSettings.launchAtLogin = actual
    if (actual) applyLaunchAtLoginSetting(true)
  }
}

async function saveAppSettings() {
  await fs.mkdir(path.dirname(appSettingsPath()), { recursive: true })
  await fs.writeFile(appSettingsPath(), `${JSON.stringify(appSettings, null, 2)}\n`, 'utf8')
}

function publicUpdateInfo(info) {
  if (!info) return {}
  return {
    version: info.version,
    releaseName: typeof info.releaseName === 'string' ? info.releaseName : '',
    releaseNotes: releaseNotesToPlainText(info.releaseNotes),
    releaseDate: info.releaseDate,
  }
}

function publishUpdateState(status, details = {}) {
  updateState = { status, currentVersion: app.getVersion(), ...details }
  mainWindow?.webContents.send('app:update-status', updateState)
  return updateState
}

function configureUpdater() {
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('checking-for-update', () => publishUpdateState('checking'))
  autoUpdater.on('update-available', (info) => publishUpdateState('available', publicUpdateInfo(info)))
  autoUpdater.on('update-not-available', (info) => publishUpdateState('up-to-date', publicUpdateInfo(info)))
  autoUpdater.on('download-progress', (progress) => publishUpdateState('downloading', {
    percent: Math.round(progress.percent),
    transferred: progress.transferred,
    total: progress.total,
    version: updateState.version,
    releaseName: updateState.releaseName,
    releaseNotes: updateState.releaseNotes,
    releaseDate: updateState.releaseDate,
  }))
  autoUpdater.on('update-downloaded', (info) => publishUpdateState('downloaded', publicUpdateInfo(info)))
  autoUpdater.on('error', (error) => {
    if (!isPendingReleaseMetadataError(error)) publishUpdateState('error', { message: error?.message || String(error) })
  })
}

async function checkForAppUpdates() {
  if (!app.isPackaged) return publishUpdateState('unsupported', { message: 'Updates are only available in packaged builds.' })
  if (updateCheckPromise) return updateCheckPromise
  updateCheckPromise = autoUpdater.checkForUpdates()
    .then(() => updateState)
    .catch((error) => isPendingReleaseMetadataError(error)
      ? publishUpdateState('up-to-date')
      : publishUpdateState('error', { message: error?.message || String(error) }))
    .finally(() => { updateCheckPromise = null })
  return updateCheckPromise
}

const HOOK_MARKER = 'codex-light-hook'
const HOOK_VERSION = 'CODEX_BLE_LIGHT_HOOK_V12'
const HOOK_STATE_VERSION = 8
const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'Stop', 'SubagentStop']
const ANTIGRAVITY_HOOK_NAME = 'ai-esp-light-control'
const ANTIGRAVITY_HOOK_EVENTS = ['SessionStart', 'PreInvocation', 'PreToolUse', 'PostToolUse', 'Stop']
// Claude Code shares Codex's hooks schema. SubagentStop is deliberately omitted:
// subagents report the parent session_id, so it would mark the parent complete mid-turn.
const CLAUDE_HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'Stop', 'SessionEnd']
const CLAUDE_TOOL_HOOK_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest'])
const DEFAULT_CODEX_COMMANDS = {
  running: '{"output":"TRAFFIC_LIGHT","light":["GREEN"],"effect":"breathe","period_ms":1800}',
  complete: '{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":250}',
  idle: '{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":0}',
  waiting: '{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":0}',
  confirmation: '{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"effect":"breathe","period_ms":1800}',
  warning: '{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":250}',
  blocked: '{"output":"TRAFFIC_LIGHT","light":["RED"],"blink_ms":0}',
  off: '{"output":"TRAFFIC_LIGHT","light":[]}',
}
const TRAFFIC_RUNNING_BREATHE_COMMAND = '{"output":"TRAFFIC_LIGHT","light":["GREEN"],"effect":"breathe","period_ms":1800}'
const ALL_RUNNING_BREATHE_COMMAND = '[{"output":"8_BIT_RGB","cmd":"flow","brightness":60,"speed":100},{"output":"TRAFFIC_LIGHT","light":["GREEN"],"effect":"breathe","period_ms":1800}]'
const TRAFFIC_CONFIRMATION_BREATHE_COMMAND = '{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"effect":"breathe","period_ms":1800}'
const ALL_CONFIRMATION_BREATHE_COMMAND = '[{"output":"8_BIT_RGB","cmd":"solid","r":255,"g":190,"b":0,"brightness":35,"blink_ms":900},{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"effect":"breathe","period_ms":1800}]'
const LEGACY_DEFAULT_COMMANDS = new Map([
  ['{"cmd":"flow","brightness":25,"speed":25}', DEFAULT_CODEX_COMMANDS.running],
  ['{"cmd":"solid","r":0,"g":255,"b":90,"brightness":35,"blink_ms":0}', DEFAULT_CODEX_COMMANDS.complete],
  ['{"cmd":"solid","r":0,"g":255,"b":90,"brightness":40,"blink_ms":0}', DEFAULT_CODEX_COMMANDS.complete],
  ['{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":500}', TRAFFIC_RUNNING_BREATHE_COMMAND],
  ['{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":900}', TRAFFIC_RUNNING_BREATHE_COMMAND],
  ['[{"output":"8_BIT_RGB","cmd":"flow","brightness":25,"speed":25},{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":500}]', ALL_RUNNING_BREATHE_COMMAND],
  ['[{"output":"8_BIT_RGB","cmd":"flow","brightness":60,"speed":100},{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":500}]', ALL_RUNNING_BREATHE_COMMAND],
  ['[{"output":"8_BIT_RGB","cmd":"flow","brightness":60,"speed":100},{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":900}]', ALL_RUNNING_BREATHE_COMMAND],
  ['[{"output":"8_BIT_RGB","cmd":"solid","r":0,"g":255,"b":90,"brightness":35,"blink_ms":0},{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":0}]', '[{"output":"8_BIT_RGB","cmd":"solid","r":0,"g":255,"b":90,"brightness":40,"blink_ms":0},{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":0}]'],
])
const LEGACY_IDLE_COMMANDS = new Map([
  ['{"cmd":"solid","r":255,"g":255,"b":255,"brightness":50,"blink_ms":0}', '{"cmd":"off"}'],
  ['{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":0}', '{"output":"TRAFFIC_LIGHT","light":[]}'],
])
const LEGACY_CONFIRMATION_COMMANDS = new Map([
  ['{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":900}', TRAFFIC_CONFIRMATION_BREATHE_COMMAND],
  ['[{"output":"8_BIT_RGB","cmd":"solid","r":255,"g":190,"b":0,"brightness":35,"blink_ms":900},{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":900}]', ALL_CONFIRMATION_BREATHE_COMMAND],
])

function defaultCodexSettings() {
  return { enabled: true, syncStatusBar: true, commands: { ...DEFAULT_CODEX_COMMANDS } }
}

function codexSettingsPath() {
  return path.join(app.getPath('userData'), 'codex-light-settings.json')
}

async function loadCodexSettings() {
  try {
    const saved = JSON.parse(await fs.readFile(codexSettingsPath(), 'utf8'))
    loadedPersistedCodexSettings = true
    codexSettings = {
      enabled: saved.enabled !== false,
      syncStatusBar: saved.syncStatusBar !== false,
      commands: { ...DEFAULT_CODEX_COMMANDS, ...(saved.commands || {}) },
    }
    for (const kind of ['running', 'complete']) {
      if (LEGACY_DEFAULT_COMMANDS.has(codexSettings.commands[kind])) {
        codexSettings.commands[kind] = LEGACY_DEFAULT_COMMANDS.get(codexSettings.commands[kind])
      }
    }
    if (LEGACY_IDLE_COMMANDS.has(codexSettings.commands.idle)) {
      codexSettings.commands.idle = LEGACY_IDLE_COMMANDS.get(codexSettings.commands.idle)
    }
    if (LEGACY_CONFIRMATION_COMMANDS.has(codexSettings.commands.confirmation)) {
      codexSettings.commands.confirmation = LEGACY_CONFIRMATION_COMMANDS.get(codexSettings.commands.confirmation)
    }
    if (typeof saved.lastCommand === 'string') lastCommand = saved.lastCommand
    if (saved.lastCommandOwner?.owner === 'manual' || saved.lastCommandOwner?.owner === 'codex') {
      lastCommandOwner = saved.lastCommandOwner
    }
  } catch {
    codexSettings = defaultCodexSettings()
  }
}

async function saveCodexSettings() {
  await fs.mkdir(path.dirname(codexSettingsPath()), { recursive: true })
  await fs.writeFile(codexSettingsPath(), `${JSON.stringify({
    ...codexSettings,
    lastCommand,
    lastCommandOwner,
  }, null, 2)}\n`, 'utf8')
}

function sendBleCommand(command) {
  const task = bleCommandQueue.then(() => ble.send(command))
  bleCommandQueue = task.then(() => undefined, () => undefined)
  return task
}

function commandForCodexState(kind) {
  return codexSettings?.commands?.[kind] || DEFAULT_CODEX_COMMANDS[kind]
}

function passiveStateShouldPreserveManualChoice(kind) {
  return (kind === 'complete' || kind === 'idle') && lastCommandOwner?.owner === 'manual'
}

async function applyCodexState(state, { force = false } = {}) {
  if (!state || !codexSettings?.enabled) return
  const command = commandForCodexState(state.kind)
  if (typeof command !== 'string' || !command) return
  if (passiveStateShouldPreserveManualChoice(state.kind)) return
  // Same agent state and same command as the last one sent: nothing to do over BLE.
  if (!force && lastCommandOwner?.owner === 'codex'
      && lastCommandOwner.codexState === state.kind && lastCommand === command) return

  lastCommand = command
  lastCommandOwner = { owner: 'codex', codexState: state.kind }
  void saveCodexSettings().catch(() => {})
  if (ble?.state().connected) await sendBleCommand(command)
}

function scheduleCodexLightState(state) {
  pendingCodexLightState = state
  if (codexLightDebounceTimer) clearTimeout(codexLightDebounceTimer)
  codexLightDebounceTimer = setTimeout(() => {
    codexLightDebounceTimer = null
    const latest = pendingCodexLightState
    pendingCodexLightState = null
    void applyCodexState(latest).catch(() => {})
  }, CODEX_LIGHT_DEBOUNCE_MS)
}

function cancelCodexLightDebounce() {
  if (codexLightDebounceTimer) clearTimeout(codexLightDebounceTimer)
  codexLightDebounceTimer = null
  pendingCodexLightState = null
}

async function restoreLightAfterConnection() {
  const state = codexSettings?.enabled ? await readLastHookState() : null
  if (state && !passiveStateShouldPreserveManualChoice(state.kind)) {
    await applyCodexState(state, { force: true })
    return
  }
  if (lastCommand) await sendBleCommand(lastCommand)
}

function hooksFilePath() {
  return path.join(app.getPath('home'), '.codex', 'hooks.json')
}

function antigravityHooksFilePath() {
  return path.join(app.getPath('home'), '.gemini', 'config', 'hooks.json')
}

function claudeSettingsFilePath() {
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(app.getPath('home'), '.claude')
  return path.join(configDir, 'settings.json')
}

function hookDataDirectory() {
  return path.join(app.getPath('home'), '.codex', 'ble-light-desktop')
}

function hookStatePath() {
  return path.join(hookDataDirectory(), 'state.json')
}

async function resetHookState() {
  const statePath = hookStatePath()
  const temporaryPath = `${statePath}.${process.pid}.tmp`
  await fs.mkdir(path.dirname(statePath), { recursive: true })
  await fs.writeFile(temporaryPath, `${JSON.stringify(freshCodexSnapshot(HOOK_STATE_VERSION), null, 2)}\n`, 'utf8')
  await fs.rename(temporaryPath, statePath)
  lastHookStateKey = ''
}

function installedHookPath() {
  return path.join(app.getPath('home'), '.codex', 'bin', `${HOOK_MARKER}.cjs`)
}

function applicationIconPath() {
  return path.join(__dirname, '..', 'build', 'icon.png')
}

function statusTrayImage(kind, lit = true) {
  return nativeImage.createFromBuffer(createStatusDotPng(kind, lit), { scaleFactor: 2 })
}

function showMainWindow() {
  if (!mainWindow) createWindow()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function isChineseSystemLocale() {
  return String(app.getLocale() || '').toLowerCase().startsWith('zh')
}

function quickActionMenuLabels() {
  if (isChineseSystemLocale()) {
    return {
      showApp: '显示 AI ESP LIGHT CONTROL',
      turnOffAllLights: '关闭所有灯光',
      quit: '退出',
    }
  }
  return {
    showApp: 'Show AI ESP LIGHT CONTROL',
    turnOffAllLights: 'Turn Off All Lights',
    quit: 'Quit',
  }
}

function setupDockMenu() {
  if (process.platform !== 'darwin' || !app.dock) return
  const labels = quickActionMenuLabels()
  app.dock.setMenu(Menu.buildFromTemplate([
    {
      label: labels.turnOffAllLights,
      click: () => { void turnOffAllLights({ rememberManual: true }) },
    },
  ]))
}

function ensureStatusTray() {
  if (statusTray) return
  const labels = quickActionMenuLabels()
  statusTray = new Tray(statusTrayImage(currentCodexState))
  statusTray.setContextMenu(Menu.buildFromTemplate([
    { label: labels.showApp, click: showMainWindow },
    { label: labels.turnOffAllLights, click: () => { void turnOffAllLights({ rememberManual: true }) } },
    { type: 'separator' },
    { label: labels.quit, click: () => app.quit() },
  ]))
  statusTray.on('click', showMainWindow)
}

function updateStatusTray(kind) {
  currentCodexState = STATUS_TRAY_STYLE[kind] ? kind : 'off'
  if (statusTrayBlinkTimer) {
    clearInterval(statusTrayBlinkTimer)
    statusTrayBlinkTimer = null
  }
  if (!codexSettings?.syncStatusBar) {
    statusTray?.destroy()
    statusTray = null
    return
  }
  ensureStatusTray()
  const style = STATUS_TRAY_STYLE[currentCodexState]
  let lit = true
  statusTray.setImage(statusTrayImage(currentCodexState, lit))
  statusTray.setToolTip(`AI ESP LIGHT CONTROL · Codex: ${style.label}`)
  if (style.interval) {
    statusTrayBlinkTimer = setInterval(() => {
      lit = !lit
      statusTray?.setImage(statusTrayImage(currentCodexState, lit))
    }, style.interval)
  }
}

function nativeBleDevicePath() {
  return path.join(app.getPath('userData'), 'native-ble-device.json')
}

async function saveNativeBleDevice(device) {
  await fs.mkdir(path.dirname(nativeBleDevicePath()), { recursive: true })
  await fs.writeFile(nativeBleDevicePath(), `${JSON.stringify(device)}\n`, 'utf8')
}

async function loadNativeBleDevice() {
  try {
    const device = JSON.parse(await fs.readFile(nativeBleDevicePath(), 'utf8'))
    if (typeof device?.id !== 'string' || !device.id) return null
    return { id: device.id, name: typeof device.name === 'string' ? device.name : 'ESP RGB Light' }
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    return null
  }
}

async function clearNativeBleDevice() {
  await fs.unlink(nativeBleDevicePath()).catch((error) => {
    if (error?.code !== 'ENOENT') throw error
  })
}

function quoteCommandArgument(value) {
  return `"${String(value).replaceAll('"', '\\"')}"`
}

function hookCommand(eventName) {
  const executable = quoteCommandArgument(process.execPath)
  const script = quoteCommandArgument(installedHookPath())
  if (process.platform === 'win32') return `set ELECTRON_RUN_AS_NODE=1&& set ${HOOK_VERSION}=1&& ${executable} ${script} ${eventName}`
  return `ELECTRON_RUN_AS_NODE=1 ${HOOK_VERSION}=1 ${executable} ${script} ${eventName}`
}

async function readHooksFile() {
  try {
    return JSON.parse(await fs.readFile(hooksFilePath(), 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') return { description: 'User lifecycle hooks.', hooks: {} }
    throw error
  }
}

function removeOurHooks(config) {
  const next = { ...config, hooks: { ...(config.hooks || {}) } }
  for (const [event, groups] of Object.entries(next.hooks)) {
    if (!Array.isArray(groups)) continue
    const filteredGroups = groups.map((group) => ({
      ...group,
      hooks: Array.isArray(group.hooks)
        ? group.hooks.filter((hook) => !String(hook.command || '').includes(HOOK_MARKER))
        : group.hooks,
    })).filter((group) => !Array.isArray(group.hooks) || group.hooks.length > 0)
    if (filteredGroups.length > 0) next.hooks[event] = filteredGroups
    else delete next.hooks[event]
  }
  return next
}

async function readAntigravityHooksFile() {
  try {
    return JSON.parse(await fs.readFile(antigravityHooksFilePath(), 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') return {}
    throw error
  }
}

function removeOurAntigravityHooks(config) {
  const next = { ...config }
  delete next[ANTIGRAVITY_HOOK_NAME]
  for (const [name, spec] of Object.entries(next)) {
    if (spec && typeof spec === 'object' && JSON.stringify(spec).includes(HOOK_MARKER)) {
      delete next[name]
    }
  }
  return next
}

async function readClaudeSettingsFile() {
  try {
    return JSON.parse(await fs.readFile(claudeSettingsFilePath(), 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') return {}
    throw error
  }
}

function removeOurClaudeHooks(config) {
  if (!config.hooks || typeof config.hooks !== 'object') return { ...config }
  const next = removeOurHooks(config)
  if (Object.keys(next.hooks).length === 0) delete next.hooks
  return next
}

async function ensureInstalledHookBinary() {
  await fs.mkdir(path.dirname(installedHookPath()), { recursive: true })
  await fs.copyFile(path.join(__dirname, 'codex-hook.cjs'), installedHookPath())
}

async function setHooksInstalled(installed) {
  let config = removeOurHooks(await readHooksFile())
  if (installed) {
    await ensureInstalledHookBinary()
    for (const event of HOOK_EVENTS) {
      const group = {
        ...(event === 'PreToolUse' || event === 'PostToolUse' || event === 'PostToolUseFailure' || event === 'PermissionRequest' || event === 'SubagentStop' ? { matcher: '.*' } : {}),
        hooks: [{ type: 'command', command: hookCommand(event), timeout: 5, statusMessage: `AI ESP LIGHT CONTROL: ${event}` }],
      }
      config.hooks[event] = [...(config.hooks[event] || []), group]
    }
  }
  await fs.mkdir(path.dirname(hooksFilePath()), { recursive: true })
  await fs.writeFile(hooksFilePath(), `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  const { upgraded: _upgraded, ...extras } = await otherIntegrationsStatus()
  return {
    installed,
    path: hooksFilePath(),
    logPath: path.join(hookDataDirectory(), 'hook.log'),
    ...extras,
  }
}

async function otherIntegrationsStatus() {
  const antigravity = await getAntigravityHooksStatus()
  const claude = await getClaudeHooksStatus()
  return {
    upgraded: Boolean(antigravity.upgraded || claude.upgraded),
    antigravityInstalled: antigravity.installed,
    antigravityPath: antigravity.path,
    claudeInstalled: claude.installed,
    claudePath: claude.path,
  }
}

async function setClaudeHooksInstalled(installed) {
  const config = removeOurClaudeHooks(await readClaudeSettingsFile())
  if (installed) {
    await ensureInstalledHookBinary()
    config.hooks = { ...(config.hooks || {}) }
    for (const event of CLAUDE_HOOK_EVENTS) {
      const group = {
        ...(CLAUDE_TOOL_HOOK_EVENTS.has(event) ? { matcher: '*' } : {}),
        hooks: [{ type: 'command', command: hookCommand(event), timeout: 5 }],
      }
      config.hooks[event] = [...(Array.isArray(config.hooks[event]) ? config.hooks[event] : []), group]
    }
  }
  await fs.mkdir(path.dirname(claudeSettingsFilePath()), { recursive: true })
  await fs.writeFile(claudeSettingsFilePath(), `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  return {
    installed,
    path: claudeSettingsFilePath(),
    logPath: path.join(hookDataDirectory(), 'hook.log'),
  }
}

async function getClaudeHooksStatus() {
  const config = await readClaudeSettingsFile()
  const text = JSON.stringify(config.hooks || {})
  const legacyInstalled = text.includes(HOOK_MARKER) && !text.includes(HOOK_VERSION)
  if (legacyInstalled) {
    await setClaudeHooksInstalled(true)
    return { installed: true, upgraded: true, path: claudeSettingsFilePath(), logPath: path.join(hookDataDirectory(), 'hook.log') }
  }
  return {
    installed: text.includes(HOOK_MARKER) && text.includes(HOOK_VERSION),
    upgraded: false,
    path: claudeSettingsFilePath(),
    logPath: path.join(hookDataDirectory(), 'hook.log'),
  }
}

async function setAntigravityHooksInstalled(installed) {
  let config = removeOurAntigravityHooks(await readAntigravityHooksFile())
  if (installed) {
    await ensureInstalledHookBinary()
    const hookSpec = {}
    for (const event of ANTIGRAVITY_HOOK_EVENTS) {
      const handler = { type: 'command', command: hookCommand(event), timeout: 5 }
      hookSpec[event] = event === 'PreToolUse' || event === 'PostToolUse'
        ? [{ matcher: '*', hooks: [handler] }]
        : [handler]
    }
    config[ANTIGRAVITY_HOOK_NAME] = hookSpec
  }
  await fs.mkdir(path.dirname(antigravityHooksFilePath()), { recursive: true })
  await fs.writeFile(antigravityHooksFilePath(), `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  return {
    installed,
    path: antigravityHooksFilePath(),
    logPath: path.join(hookDataDirectory(), 'hook.log'),
  }
}

async function getAntigravityHooksStatus() {
  const config = await readAntigravityHooksFile()
  const text = JSON.stringify(config)
  const legacyInstalled = text.includes(HOOK_MARKER) && !text.includes(HOOK_VERSION)
  if (legacyInstalled) {
    await setAntigravityHooksInstalled(true)
    return { installed: true, upgraded: true, path: antigravityHooksFilePath(), logPath: path.join(hookDataDirectory(), 'hook.log') }
  }
  return {
    installed: text.includes(HOOK_MARKER) && text.includes(HOOK_VERSION),
    upgraded: false,
    path: antigravityHooksFilePath(),
    logPath: path.join(hookDataDirectory(), 'hook.log'),
  }
}

async function getHooksStatus() {
  const config = await readHooksFile()
  const text = JSON.stringify(config)
  const legacyInstalled = text.includes(HOOK_MARKER) && !text.includes(HOOK_VERSION)
  let installed = text.includes(HOOK_MARKER) && text.includes(HOOK_VERSION)
  let upgraded = false
  if (legacyInstalled) {
    await setHooksInstalled(true)
    installed = true
    upgraded = true
  }
  const extras = await otherIntegrationsStatus()
  return {
    ...extras,
    installed,
    upgraded: upgraded || extras.upgraded,
    path: hooksFilePath(),
    logPath: path.join(hookDataDirectory(), 'hook.log'),
  }
}

async function readLastHookState() {
  try {
    const snapshot = JSON.parse(await fs.readFile(hookStatePath(), 'utf8'))
    if (snapshot.schema_version !== HOOK_STATE_VERSION) return null
    return resolveTimedCodexState(snapshot)
  } catch { return null }
}

async function pollHookState() {
  try {
    const stat = await fs.stat(hookStatePath())
    const state = await readLastHookState()
    if (!state) return
    const key = `${stat.mtimeMs}:${state.kind}`
    if (key === lastHookStateKey) return
    lastHookStateKey = key
    updateStatusTray(state.kind)
    scheduleCodexLightState(state)
    mainWindow?.webContents.send('codex:status', state)
  } catch { /* The state file is created by the first Codex event. */ }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 920,
    minHeight: 640,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor: '#0b1020',
    icon: applicationIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  })

  mainWindow.on('closed', () => {
    ble?.cancelSelection({ silent: true })
    mainWindow = null
  })

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }
}

function assertRenderer(event) {
  if (event.sender !== mainWindow?.webContents) throw new Error('Invalid sender')
}

ipcMain.handle('bluetooth:bind', (event, preferredId) => {
  assertRenderer(event)
  return ble.beginSelection(typeof preferredId === 'string' ? preferredId : null)
})

ipcMain.handle('bluetooth:reconnect', (event, id) => {
  assertRenderer(event)
  return ble.reconnect(typeof id === 'string' ? id : '')
})

ipcMain.handle('bluetooth:select', (event, id) => {
  assertRenderer(event)
  if (typeof id !== 'string') throw new Error('Invalid device')
  return ble.selectDevice(id)
})

ipcMain.handle('bluetooth:cancel', (event) => {
  assertRenderer(event)
  ble.cancelSelection()
})

ipcMain.handle('bluetooth:send', (event, command) => {
  assertRenderer(event)
  if (typeof command !== 'string') throw new Error('Invalid command')
  return sendBleCommand(command).then((response) => {
    lastCommand = command
    lastCommandOwner = { owner: 'manual' }
    void saveCodexSettings().catch(() => {})
    return response
  })
})

ipcMain.handle('bluetooth:forget', async (event) => {
  assertRenderer(event)
  await ble.forget()
  lastCommand = '{"cmd":"off"}'
  lastCommandOwner = null
  await saveCodexSettings()
})

ipcMain.handle('bluetooth:state', (event) => {
  assertRenderer(event)
  return ble.state()
})

ipcMain.handle('codex:integration-status', (event) => {
  if (event.sender !== mainWindow?.webContents) throw new Error('Invalid sender')
  return getHooksStatus()
})

ipcMain.handle('codex:set-integration', (event, installed) => {
  if (event.sender !== mainWindow?.webContents || typeof installed !== 'boolean') throw new Error('Invalid request')
  return setHooksInstalled(installed)
})

ipcMain.handle('codex:set-antigravity-integration', async (event, installed) => {
  if (event.sender !== mainWindow?.webContents || typeof installed !== 'boolean') throw new Error('Invalid request')
  await setAntigravityHooksInstalled(installed)
  return getHooksStatus()
})

ipcMain.handle('codex:set-claude-integration', async (event, installed) => {
  if (event.sender !== mainWindow?.webContents || typeof installed !== 'boolean') throw new Error('Invalid request')
  await setClaudeHooksInstalled(installed)
  return getHooksStatus()
})

ipcMain.handle('codex:last-state', (event) => {
  if (event.sender !== mainWindow?.webContents) throw new Error('Invalid sender')
  return readLastHookState()
})

ipcMain.handle('codex:configure', async (event, settings) => {
  if (event.sender !== mainWindow?.webContents || !settings || typeof settings !== 'object') throw new Error('Invalid request')
  const commands = {}
  for (const kind of Object.keys(DEFAULT_CODEX_COMMANDS)) {
    const command = settings.mapping?.[kind]?.command
    if (typeof command === 'string') commands[kind] = command
  }
  codexSettings = {
    enabled: settings.enabled !== false,
    syncStatusBar: settings.syncStatusBar !== false,
    commands: { ...DEFAULT_CODEX_COMMANDS, ...commands },
  }
  if (!loadedPersistedCodexSettings) {
    if (typeof settings.lastCommand === 'string') lastCommand = settings.lastCommand
    if (settings.lastCommandOwner?.owner === 'manual' || settings.lastCommandOwner?.owner === 'codex') {
      lastCommandOwner = settings.lastCommandOwner
    }
    loadedPersistedCodexSettings = true
  }
  await saveCodexSettings()
  updateStatusTray(currentCodexState)
  return { ok: true }
})

ipcMain.handle('app:settings', (event) => {
  assertRenderer(event)
  return {
    ...appSettings,
    launchAtLoginSupported: process.platform === 'darwin' || process.platform === 'win32',
    version: app.getVersion(),
    updateState,
  }
})

ipcMain.handle('app:update-settings', async (event, settings) => {
  assertRenderer(event)
  if (!settings || typeof settings !== 'object') throw new Error('Invalid settings')
  if (typeof settings.launchAtLogin === 'boolean' && (process.platform === 'darwin' || process.platform === 'win32')) {
    applyLaunchAtLoginSetting(settings.launchAtLogin)
    appSettings.launchAtLogin = app.getLoginItemSettings().openAtLogin
  }
  if (typeof settings.autoCheckUpdates === 'boolean') appSettings.autoCheckUpdates = settings.autoCheckUpdates
  await saveAppSettings()
  return { ...appSettings }
})

ipcMain.handle('app:check-updates', (event) => {
  assertRenderer(event)
  return checkForAppUpdates()
})

ipcMain.handle('app:download-update', async (event) => {
  assertRenderer(event)
  if (updateState.status !== 'available') return updateState
  const { status: _status, currentVersion: _currentVersion, ...release } = updateState
  publishUpdateState('downloading', { ...release, percent: 0 })
  try {
    await autoUpdater.downloadUpdate()
  } catch (error) {
    publishUpdateState('error', { message: error?.message || String(error) })
  }
  return updateState
})

ipcMain.handle('app:install-update', (event) => {
  assertRenderer(event)
  if (updateState.status !== 'downloaded') throw new Error('Update is not ready to install')
  setImmediate(async () => {
    if (hookPollTimer) clearInterval(hookPollTimer)
    cancelCodexLightDebounce()
    if (statusTrayBlinkTimer) clearInterval(statusTrayBlinkTimer)
    powerMonitor.removeListener('suspend', handleSystemSuspend)
    powerMonitor.removeListener('resume', handleSystemResume)
    await Promise.resolve(ble?.shutdown()).catch(() => {})
    quitInProgress = true
    autoUpdater.quitAndInstall(false, true)
  })
  return { ok: true }
})

app.whenReady().then(async () => {
  if (process.argv.includes('--install-hooks')) {
    await setHooksInstalled(true)
    await setAntigravityHooksInstalled(true)
    await setClaudeHooksInstalled(true)
    app.quit()
    return
  }
  await Promise.all([loadCodexSettings(), loadAppSettings()])
  await resetHookState()
  configureUpdater()
  setupDockMenu()
  updateStatusTray(currentCodexState)
  const savedDevice = await loadNativeBleDevice()
  ble = new NativeBleController({
    sendDevices: (devices) => mainWindow?.webContents.send('bluetooth:devices', devices),
    sendConnection: (connected, device) => {
      mainWindow?.webContents.send('bluetooth:connection', { connected, device })
      if (connected) void restoreLightAfterConnection().catch(() => {})
    },
    persistDevice: saveNativeBleDevice,
    clearSavedDevice: clearNativeBleDevice,
    savedDevice,
  })
  powerMonitor.on('suspend', handleSystemSuspend)
  powerMonitor.on('resume', handleSystemResume)
  if (!shouldStartHidden()) {
    createWindow()
  }
  if (appSettings.autoCheckUpdates) {
    setTimeout(() => { void checkForAppUpdates() }, 3000)
  }
  if (savedDevice) void ble.reconnect(savedDevice.id).catch(() => {})
  hookPollTimer = setInterval(pollHookState, 100)
  pollHookState()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !statusTray) app.quit()
})

app.on('before-quit', (event) => {
  if (hookPollTimer) clearInterval(hookPollTimer)
  cancelCodexLightDebounce()
  if (statusTrayBlinkTimer) clearInterval(statusTrayBlinkTimer)
  if (quitInProgress) return

  event.preventDefault()
  quitInProgress = true
  powerMonitor.removeListener('suspend', handleSystemSuspend)
  powerMonitor.removeListener('resume', handleSystemResume)
  Promise.resolve(ble?.shutdown())
    .catch(() => {})
    .finally(() => app.quit())
})
