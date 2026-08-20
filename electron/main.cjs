const { app, BrowserWindow, ipcMain, nativeImage, powerMonitor } = require('electron/main')
const path = require('node:path')
const fs = require('node:fs/promises')
const { NativeBleController } = require('./native-ble.cjs')

let mainWindow = null
let ble = null
let hookPollTimer = null
let lastHookStateKey = ''
let quitInProgress = false
let codexSettings = null
let lastCommand = '{"cmd":"off"}'
let lastCommandOwner = null
let loadedPersistedCodexSettings = false
let bleCommandQueue = Promise.resolve()

function handleSystemResume() {
  ble?.resume().catch(() => {})
}

const HOOK_MARKER = 'codex-light-hook'
const HOOK_VERSION = 'CODEX_BLE_LIGHT_HOOK_V8'
const HOOK_STATE_VERSION = 7
const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest', 'Stop', 'SubagentStop', 'SessionEnd']
const IDLE_AFTER_MS = 5 * 60 * 1000
const DEFAULT_CODEX_COMMANDS = {
  running: '{"cmd":"flow","brightness":25,"speed":25}',
  complete: '{"cmd":"solid","r":0,"g":255,"b":90,"brightness":35,"blink_ms":0}',
  idle: '{"cmd":"solid","r":255,"g":255,"b":255,"brightness":50,"blink_ms":0}',
  error: '{"cmd":"solid","r":255,"g":20,"b":20,"brightness":40,"blink_ms":350}',
  off: '{"cmd":"off"}',
}

function defaultCodexSettings() {
  return { enabled: true, commands: { ...DEFAULT_CODEX_COMMANDS } }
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
      commands: { ...DEFAULT_CODEX_COMMANDS, ...(saved.commands || {}) },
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
  if (!force && state.kind === 'running' && lastCommandOwner?.owner === 'codex'
      && lastCommandOwner.codexState === 'running' && lastCommand === command) return

  lastCommand = command
  lastCommandOwner = { owner: 'codex', codexState: state.kind }
  void saveCodexSettings().catch(() => {})
  if (ble?.state().connected) await sendBleCommand(command)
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

function hookDataDirectory() {
  return path.join(app.getPath('home'), '.codex', 'ble-light-desktop')
}

function hookStatePath() {
  return path.join(hookDataDirectory(), 'state.json')
}

function installedHookPath() {
  return path.join(app.getPath('home'), '.codex', 'bin', `${HOOK_MARKER}.cjs`)
}

function applicationIconPath() {
  return path.join(__dirname, '..', 'build', 'icon.png')
}

function nativeBleDevicePath() {
  return path.join(app.getPath('userData'), 'native-ble-device.json')
}

async function saveNativeBleDevice(device) {
  await fs.mkdir(path.dirname(nativeBleDevicePath()), { recursive: true })
  await fs.writeFile(nativeBleDevicePath(), `${JSON.stringify(device)}\n`, 'utf8')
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

async function setHooksInstalled(installed) {
  let config = removeOurHooks(await readHooksFile())
  if (installed) {
    await fs.mkdir(path.dirname(installedHookPath()), { recursive: true })
    await fs.copyFile(path.join(__dirname, 'codex-hook.cjs'), installedHookPath())
    for (const event of HOOK_EVENTS) {
      const group = {
        ...(event === 'PreToolUse' || event === 'PostToolUse' || event === 'PermissionRequest' || event === 'SubagentStop' ? { matcher: '.*' } : {}),
        hooks: [{ type: 'command', command: hookCommand(event), timeout: 5, statusMessage: `ESP Light: ${event}` }],
      }
      config.hooks[event] = [...(config.hooks[event] || []), group]
    }
  }
  await fs.mkdir(path.dirname(hooksFilePath()), { recursive: true })
  await fs.writeFile(hooksFilePath(), `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  return { installed, path: hooksFilePath(), logPath: path.join(hookDataDirectory(), 'hook.log') }
}

async function getHooksStatus() {
  const config = await readHooksFile()
  const text = JSON.stringify(config)
  const legacyInstalled = text.includes(HOOK_MARKER) && !text.includes(HOOK_VERSION)
  if (legacyInstalled) {
    await setHooksInstalled(true)
    return { installed: true, upgraded: true, path: hooksFilePath(), logPath: path.join(hookDataDirectory(), 'hook.log') }
  }
  return { installed: text.includes(HOOK_MARKER) && text.includes(HOOK_VERSION), upgraded: false, path: hooksFilePath(), logPath: path.join(hookDataDirectory(), 'hook.log') }
}

async function readLastHookState() {
  try {
    const snapshot = JSON.parse(await fs.readFile(hookStatePath(), 'utf8'))
    if (snapshot.schema_version !== HOOK_STATE_VERSION) return null
    const updatedAt = Number(snapshot.updated_at) || Date.now()
    const idle = (snapshot.aggregate_state === 'complete' || snapshot.aggregate_state === 'running')
      && Date.now() - updatedAt >= IDLE_AFTER_MS
    return {
      kind: idle ? 'idle' : (snapshot.aggregate_state || 'off'),
      payload: snapshot.last_payload || {},
      eventName: idle ? 'IdleTimeout' : (snapshot.last_event || ''),
      receivedAt: new Date(idle ? updatedAt + IDLE_AFTER_MS : updatedAt).toISOString(),
    }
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
    await applyCodexState(state).catch(() => {})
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
  codexSettings = { enabled: settings.enabled !== false, commands: { ...DEFAULT_CODEX_COMMANDS, ...commands } }
  if (!loadedPersistedCodexSettings) {
    if (typeof settings.lastCommand === 'string') lastCommand = settings.lastCommand
    if (settings.lastCommandOwner?.owner === 'manual' || settings.lastCommandOwner?.owner === 'codex') {
      lastCommandOwner = settings.lastCommandOwner
    }
    loadedPersistedCodexSettings = true
  }
  await saveCodexSettings()
  return { ok: true }
})

app.whenReady().then(async () => {
  if (process.argv.includes('--install-hooks')) {
    await setHooksInstalled(true)
    app.quit()
    return
  }
  if (process.platform === 'darwin') {
    const icon = nativeImage.createFromPath(applicationIconPath())
    if (!icon.isEmpty()) app.dock.setIcon(icon)
  }
  await loadCodexSettings()
  ble = new NativeBleController({
    sendDevices: (devices) => mainWindow?.webContents.send('bluetooth:devices', devices),
    sendConnection: (connected, device) => {
      mainWindow?.webContents.send('bluetooth:connection', { connected, device })
      if (connected) void restoreLightAfterConnection().catch(() => {})
    },
    persistDevice: saveNativeBleDevice,
    clearSavedDevice: clearNativeBleDevice,
  })
  powerMonitor.on('resume', handleSystemResume)
  createWindow()
  hookPollTimer = setInterval(pollHookState, 500)
  pollHookState()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', (event) => {
  if (hookPollTimer) clearInterval(hookPollTimer)
  if (quitInProgress) return

  event.preventDefault()
  quitInProgress = true
  powerMonitor.removeListener('resume', handleSystemResume)
  Promise.resolve(ble?.shutdown())
    .catch(() => {})
    .finally(() => app.quit())
})
