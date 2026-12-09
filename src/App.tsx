import { useEffect, useMemo, useRef, useState } from 'react'
import { bluetoothClient, MAX_COMMAND_BYTES } from './bluetooth'
import { LANGUAGE_STORAGE_KEY, resolveLocale, translations, type AppLocale, type LanguagePreference } from './i18n'
import './flow.css'
import './i18n.css'

type Page = 'devices' | 'control' | 'codex' | 'settings'
type ControlOutput = 'rgb' | 'traffic'
type TrafficLight = 'RED' | 'YELLOW' | 'GREEN'
type TrafficEffect = 'steady' | 'blink' | 'breathe'
type SavedDevice = { id: string; name: string }
type LogEntry = { time: string; command: string; response: string; ok: boolean }
type CodexState = 'idle' | 'running' | 'complete' | 'waiting' | 'confirmation' | 'warning' | 'blocked' | 'off'
type CodexMapping = Record<CodexState, { label: string; description: string; command: string }>
type CommandOwner = { owner: 'manual' | 'codex'; codexState?: CodexState }

const CODEX_SETTINGS_KEY = 'esp-light-codex-settings'
const LAST_COMMAND_KEY = 'esp-light-last-command'
const LAST_COMMAND_OWNER_KEY = 'esp-light-last-command-owner'
const encoder = new TextEncoder()
const LEGACY_RUNNING_COMMAND = '{"cmd":"chase","brightness":25,"step_ms":150}'
const LEGACY_RGB_RUNNING_COMMAND = '{"cmd":"flow","brightness":25,"speed":25}'
const LEGACY_RGB_COMPLETE_COMMAND = '{"cmd":"solid","r":0,"g":255,"b":90,"brightness":35,"blink_ms":0}'
const LEGACY_ALL_RUNNING_COMMAND = '[{"output":"8_BIT_RGB","cmd":"flow","brightness":25,"speed":25},{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":500}]'
const LEGACY_ALL_COMPLETE_COMMAND = '[{"output":"8_BIT_RGB","cmd":"solid","r":0,"g":255,"b":90,"brightness":35,"blink_ms":0},{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":0}]'
const LEGACY_RGB_IDLE_COMMAND = '{"cmd":"solid","r":255,"g":255,"b":255,"brightness":50,"blink_ms":0}'
const LEGACY_TRAFFIC_IDLE_COMMAND = '{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":0}'
const LEGACY_TRAFFIC_RUNNING_COMMAND = '{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":500}'
const LEGACY_CURRENT_ALL_RUNNING_COMMAND = '[{"output":"8_BIT_RGB","cmd":"flow","brightness":60,"speed":100},{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":500}]'
const LEGACY_TRAFFIC_GREEN_RUNNING_COMMAND = '{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":900}'
const LEGACY_CURRENT_ALL_GREEN_RUNNING_COMMAND = '[{"output":"8_BIT_RGB","cmd":"flow","brightness":60,"speed":100},{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":900}]'
const CODEX_STATES: CodexState[] = ['idle', 'running', 'complete', 'waiting', 'confirmation', 'warning', 'blocked', 'off']

const DEFAULT_CODEX_MAPPING: CodexMapping = {
  running: { label: '运行中', description: '收到任务或正在调用工具', command: '{"cmd":"flow","brightness":60,"speed":100}' },
  complete: { label: '已完成', description: '任务完成后双闪提示，再自动进入空闲', command: '{"cmd":"solid","r":0,"g":255,"b":90,"brightness":40,"blink_ms":250}' },
  idle: { label: '空闲', description: '系统在线且当前没有任务', command: '{"cmd":"off"}' },
  waiting: { label: '等待中', description: '正在等待命令、接口或外部服务返回', command: '{"cmd":"solid","r":255,"g":190,"b":0,"brightness":35,"blink_ms":0}' },
  confirmation: { label: '待确认', description: '需要用户输入、授权、选择或确认', command: '{"cmd":"solid","r":255,"g":190,"b":0,"brightness":35,"blink_ms":900}' },
  warning: { label: '警告', description: '出现异常，但任务仍可能继续', command: '{"cmd":"solid","r":255,"g":150,"b":0,"brightness":40,"blink_ms":250}' },
  blocked: { label: '已阻塞', description: '任务出错且无法继续，需要人工处理', command: '{"cmd":"solid","r":255,"g":20,"b":20,"brightness":40,"blink_ms":0}' },
  off: { label: '闲置', description: '空闲后连续 5 分钟没有活动', command: '{"cmd":"off"}' },
}

const TRAFFIC_CODEX_MAPPING: CodexMapping = {
  idle: { label: '空闲', description: '系统在线且当前没有任务', command: '{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":0}' },
  running: { label: '进行中', description: '正在思考、写代码或修改文件', command: '{"output":"TRAFFIC_LIGHT","light":["GREEN"],"effect":"breathe","period_ms":1800}' },
  complete: { label: '已完成', description: '双闪提示后自动回到空闲', command: '{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":250}' },
  waiting: { label: '等待中', description: '正在等待命令、接口或外部服务返回', command: '{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":0}' },
  confirmation: { label: '待确认', description: '需要用户输入、授权、选择或确认', command: '{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"effect":"breathe","period_ms":1800}' },
  warning: { label: '警告', description: '出现异常，但任务仍可能继续', command: '{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":250}' },
  blocked: { label: '已阻塞', description: '任务出错且无法继续，需要人工处理', command: '{"output":"TRAFFIC_LIGHT","light":["RED"],"blink_ms":0}' },
  off: { label: '闲置', description: '空闲后连续 5 分钟没有活动', command: '{"output":"TRAFFIC_LIGHT","light":[]}' },
}

const ALL_CODEX_MAPPING: CodexMapping = {
  idle: { label: '空闲', description: '系统在线且当前没有任务', command: '[{"output":"8_BIT_RGB","cmd":"off"},{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":0}]' },
  running: { label: '进行中', description: '正在思考、写代码或修改文件', command: '[{"output":"8_BIT_RGB","cmd":"flow","brightness":60,"speed":100},{"output":"TRAFFIC_LIGHT","light":["GREEN"],"effect":"breathe","period_ms":1800}]' },
  complete: { label: '已完成', description: '双闪提示后自动回到空闲', command: '[{"output":"8_BIT_RGB","cmd":"solid","r":0,"g":255,"b":90,"brightness":40,"blink_ms":250},{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":250}]' },
  waiting: { label: '等待中', description: '正在等待命令、接口或外部服务返回', command: '[{"output":"8_BIT_RGB","cmd":"solid","r":255,"g":190,"b":0,"brightness":35,"blink_ms":0},{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":0}]' },
  confirmation: { label: '待确认', description: '需要用户输入、授权、选择或确认', command: '[{"output":"8_BIT_RGB","cmd":"solid","r":255,"g":190,"b":0,"brightness":35,"blink_ms":900},{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"effect":"breathe","period_ms":1800}]' },
  warning: { label: '警告', description: '出现异常，但任务仍可能继续', command: '[{"output":"8_BIT_RGB","cmd":"solid","r":255,"g":150,"b":0,"brightness":40,"blink_ms":250},{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":250}]' },
  blocked: { label: '已阻塞', description: '任务出错且无法继续，需要人工处理', command: '[{"output":"8_BIT_RGB","cmd":"solid","r":255,"g":20,"b":20,"brightness":40,"blink_ms":0},{"output":"TRAFFIC_LIGHT","light":["RED"],"blink_ms":0}]' },
  off: { label: '闲置', description: '空闲后连续 5 分钟没有活动', command: '[{"output":"8_BIT_RGB","cmd":"off"},{"output":"TRAFFIC_LIGHT","light":[]}]' },
}

type Copy = (typeof translations)[AppLocale]

function validateParsedCommand(parsed: unknown, text: Copy): string | null {
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') return text.arrayObject
  const value = parsed as Record<string, unknown>
  if (value.output === 'TRAFFIC_LIGHT') {
    const validLights = Array.isArray(value.light) && value.light.every((light) => typeof light === 'string' && ['RED', 'YELLOW', 'GREEN'].includes(light))
    const validBrightness = value.brightness === undefined || (Number.isInteger(value.brightness) && Number(value.brightness) >= 0 && Number(value.brightness) <= 100)
    const validBlink = value.blink_ms === undefined || (Number.isInteger(value.blink_ms) && Number(value.blink_ms) >= 0 && Number(value.blink_ms) <= 60000)
    const validEffect = value.effect === undefined || (typeof value.effect === 'string' && ['steady', 'blink', 'breathe'].includes(value.effect))
    const validPeriod = value.period_ms === undefined || (Number.isInteger(value.period_ms) && Number(value.period_ms) >= 400 && Number(value.period_ms) <= 20000)
    if (!validLights) return text.invalidLights
    if (!validBrightness) return text.invalidBrightness
    if (!validBlink) return text.invalidBlink
    if (!validEffect) return text.invalidEffect
    if (!validPeriod) return text.invalidPeriod
    if (value.effect === 'blink' && !(Number(value.blink_ms) > 0)) return text.blinkNeedsInterval
    return null
  }
  if (value.output !== undefined && value.output !== '8_BIT_RGB') return text.invalidOutput
  if (typeof value.cmd !== 'string') return text.missingRgbCommand
  return null
}

function validateProtocolCommand(command: string, text: Copy) {
  const bytes = encoder.encode(command).byteLength
  if (bytes > MAX_COMMAND_BYTES) return { valid: false, bytes, message: `${text.byteLimit}: ${MAX_COMMAND_BYTES}` }
  try {
    const parsed: unknown = JSON.parse(command)
    if (Array.isArray(parsed)) {
      if (parsed.length === 0) return { valid: false, bytes, message: text.emptyArray }
      for (let index = 0; index < parsed.length; index += 1) {
        const error = validateParsedCommand(parsed[index], text)
        if (error) return { valid: false, bytes, message: `${text.item} ${index + 1}${text.itemSuffix}: ${error}` }
      }
      return { valid: true, bytes, message: `${parsed.length} ${text.simultaneous}` }
    }
    const error = validateParsedCommand(parsed, text)
    return error
      ? { valid: false, bytes, message: error }
      : { valid: true, bytes, message: text.commandValid }
  } catch {
    return { valid: false, bytes, message: text.invalidJson }
  }
}

const Icon = ({ name }: { name: 'device' | 'control' | 'bluetooth' | 'spark' | 'codex' | 'claude' | 'settings' }) => {
  const paths = {
    device: <><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 7h8M9 17h6"/></>,
    control: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></>,
    bluetooth: <path d="m12 3 5 4.5-5 4.5 5 4.5-5 4.5V3ZM7 7l10 9.5M7 17l10-9.5"/>,
    spark: <path d="m12 3 1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5L12 3Zm6 11 .8 2.2L21 17l-2.2.8L18 20l-.8-2.2L15 17l2.2-.8L18 14Z"/>,
    codex: <><path d="M8.5 3.5h7l3.5 6v5l-3.5 6h-7l-3.5-6v-5l3.5-6Z"/><path d="m9 9 3-2 3 2v6l-3 2-3-2V9Z"/></>,
    claude: <><rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 9 3 3-3 3M12 15h5"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21h-4v-.09A1.7 1.7 0 0 0 8.5 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3v-4h.09A1.7 1.7 0 0 0 4.6 8.5a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3h4v.09A1.7 1.7 0 0 0 15.5 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.4 9c.14.38.36.72.66 1 .3.27.68.41 1.08.4H21v4h-.09A1.7 1.7 0 0 0 19.4 15Z"/></>,
  }
  return <svg viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>
}

function parseColor(hex: string) {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
  }
}

function friendlyError(error: unknown, locale: AppLocale, text: Copy) {
  if (error instanceof DOMException && error.name === 'NotFoundError') return text.selectionCancelled
  const message = error instanceof Error ? error.message : String(error)
  if (locale === 'zh-CN') return message
  const knownErrors: Record<string, string> = {
    '设备连接已断开': 'The device disconnected', '正在扫描设备，请先完成或取消当前选择': 'A scan is already in progress; finish or cancel it first',
    '设备已离开扫描范围，请重新扫描': 'The device is no longer in range; scan again', '连接失败': 'Connection failed', '已取消选择设备': 'Device selection cancelled',
    '无法开始自动连接': 'Automatic connection could not start', '未获得蓝牙权限，请在系统设置中允许 AI ESP LIGHT CONTROL 使用蓝牙': 'Bluetooth access is denied. Allow AI ESP LIGHT CONTROL in system settings.',
    '蓝牙已关闭': 'Bluetooth is turned off', '正在连接设备': 'A device connection is already in progress', '连接已取消': 'Connection cancelled',
    '未找到 AI ESP LIGHT CONTROL 控制特征': 'The AI ESP LIGHT CONTROL characteristic was not found', '请先连接设备': 'Connect a device first',
    '发送指令超时，请重试': 'Sending the command timed out; try again', '读取设备响应超时，请重试': 'Reading the device response timed out; try again', '应用正在退出': 'The app is closing',
  }
  return knownErrors[message] || message.replace(/^指令必须为 1–(\d+) 字节，当前 (\d+) 字节$/, 'The command must be 1–$1 bytes; current size: $2 bytes')
}

function rememberCommand(command: string, owner: CommandOwner) {
  localStorage.setItem(LAST_COMMAND_KEY, command)
  localStorage.setItem(LAST_COMMAND_OWNER_KEY, JSON.stringify(owner))
}

function readLastCommandOwner() {
  try {
    return JSON.parse(localStorage.getItem(LAST_COMMAND_OWNER_KEY) || 'null') as CommandOwner | null
  } catch { return null }
}

export default function App() {
  const [languagePreference, setLanguagePreference] = useState<LanguagePreference>(() => {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY)
    return saved === 'zh-CN' || saved === 'en' || saved === 'system' ? saved : 'system'
  })
  const locale = resolveLocale(languagePreference)
  const text = translations[locale]
  const [page, setPage] = useState<Page>('devices')
  const [controlOutput, setControlOutput] = useState<ControlOutput>('rgb')
  const [savedDevice, setSavedDevice] = useState<SavedDevice | null>(null)
  const [connected, setConnected] = useState(false)
  const [busy, setBusy] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [replacingDevice, setReplacingDevice] = useState(false)
  const [devices, setDevices] = useState<BluetoothDeviceInfo[]>([])
  const [notice, setNotice] = useState('')
  const [color, setColor] = useState('#ff7a1a')
  const [brightness, setBrightness] = useState(35)
  const [blinkMs, setBlinkMs] = useState(0)
  const [chaseBrightness, setChaseBrightness] = useState(25)
  const [stepMs, setStepMs] = useState(150)
  const [flowBrightness, setFlowBrightness] = useState(25)
  const [flowSpeed, setFlowSpeed] = useState(25)
  const [trafficLights, setTrafficLights] = useState<TrafficLight[]>(['YELLOW'])
  const [trafficBrightness, setTrafficBrightness] = useState(100)
  const [trafficEffect, setTrafficEffect] = useState<TrafficEffect>('steady')
  const [trafficBlinkMs, setTrafficBlinkMs] = useState(500)
  const [trafficBreathePeriodMs, setTrafficBreathePeriodMs] = useState(1800)
  const [customJson, setCustomJson] = useState('{\n  "cmd": "solid",\n  "r": 80,\n  "g": 120,\n  "b": 255,\n  "brightness": 30\n}')
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [codexMapping, setCodexMapping] = useState<CodexMapping>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CODEX_SETTINGS_KEY) || '{}').mapping || {}
      const legacyTrafficPreset = saved.running?.command === LEGACY_TRAFFIC_RUNNING_COMMAND
        || saved.running?.command === LEGACY_TRAFFIC_GREEN_RUNNING_COMMAND
      const legacyAllPreset = saved.running?.command === LEGACY_ALL_RUNNING_COMMAND
        || saved.running?.command === LEGACY_CURRENT_ALL_RUNNING_COMMAND
        || saved.running?.command === LEGACY_CURRENT_ALL_GREEN_RUNNING_COMMAND
      const base = legacyAllPreset ? ALL_CODEX_MAPPING : TRAFFIC_CODEX_MAPPING
      const mapping = Object.fromEntries(CODEX_STATES.map((state) => [state, saved[state] || base[state]])) as CodexMapping
      if (legacyTrafficPreset || legacyAllPreset) {
        mapping.running = base.running
        mapping.complete = base.complete
        mapping.idle = base.idle
        mapping.confirmation = base.confirmation
      }
      if (mapping.running?.command === LEGACY_RUNNING_COMMAND) {
        mapping.running = DEFAULT_CODEX_MAPPING.running
      } else if (mapping.running?.command === LEGACY_RGB_RUNNING_COMMAND) {
        mapping.running = DEFAULT_CODEX_MAPPING.running
      } else if (mapping.running?.command === LEGACY_ALL_RUNNING_COMMAND) {
        mapping.running = ALL_CODEX_MAPPING.running
      }
      if (mapping.complete?.command === LEGACY_RGB_COMPLETE_COMMAND) {
        mapping.complete = DEFAULT_CODEX_MAPPING.complete
      } else if (mapping.complete?.command === LEGACY_ALL_COMPLETE_COMMAND) {
        mapping.complete = ALL_CODEX_MAPPING.complete
      }
      if (mapping.idle?.command === LEGACY_RGB_IDLE_COMMAND) {
        mapping.idle = DEFAULT_CODEX_MAPPING.idle
      } else if (mapping.idle?.command === LEGACY_TRAFFIC_IDLE_COMMAND) {
        mapping.idle = TRAFFIC_CODEX_MAPPING.idle
      }
      return mapping
    }
    catch { return TRAFFIC_CODEX_MAPPING }
  })
  const [automationEnabled, setAutomationEnabled] = useState(() => {
    try { return JSON.parse(localStorage.getItem(CODEX_SETTINGS_KEY) || '{}').enabled ?? true }
    catch { return true }
  })
  const [syncStatusBar, setSyncStatusBar] = useState(() => {
    try { return JSON.parse(localStorage.getItem(CODEX_SETTINGS_KEY) || '{}').syncStatusBar ?? true }
    catch { return true }
  })
  const [integration, setIntegration] = useState<HooksIntegrationStatus | null>(null)
  const [codexState, setCodexState] = useState<CodexState>('off')
  const [lastCodexEvent, setLastCodexEvent] = useState<{ receivedAt: string; kind: CodexState } | null>(null)
  const [appSettings, setAppSettings] = useState<DesktopAppSettings | null>(null)
  const [updateState, setUpdateState] = useState<AppUpdateStatus>({ status: 'idle', currentVersion: '0.0.0' })
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState('')
  const lastHookStateLoaded = useRef(false)
  const commandInFlight = useRef(false)

  useEffect(() => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, languagePreference)
    document.documentElement.lang = locale
  }, [languagePreference, locale])

  useEffect(() => bluetoothClient.onConnectionChange((isConnected, device) => {
    setConnected(isConnected)
    if (device) setSavedDevice(device)
    if (isConnected) {
      setScanning(false)
      setDevices([])
    }
  }), [])
  useEffect(() => window.desktopBluetooth.onDevices((next) => {
    setDevices(next)
  }), [])

  useEffect(() => {
    window.desktopBluetooth.getState().then((state) => {
      setConnected(state.connected)
      const device = state.savedDevice || state.device
      if (!device) return
      setSavedDevice(device)
    }).catch((error) => setNotice(`${text.syncBluetoothFailed}: ${friendlyError(error, locale, text)}`))
  }, [locale, text])

  useEffect(() => {
    localStorage.setItem(CODEX_SETTINGS_KEY, JSON.stringify({ enabled: automationEnabled, syncStatusBar, mapping: codexMapping }))
    window.codexIntegration.configure({
      enabled: automationEnabled,
      syncStatusBar,
      mapping: codexMapping,
      lastCommand: localStorage.getItem(LAST_COMMAND_KEY),
      lastCommandOwner: readLastCommandOwner(),
    }).catch((error) => setNotice(`${text.syncCodexFailed}: ${friendlyError(error, locale, text)}`))
  }, [automationEnabled, syncStatusBar, codexMapping, locale, text])

  useEffect(() => {
    window.codexIntegration.getStatus().then((status) => {
      setIntegration(status)
      if (status.upgraded) setNotice(text.hooksUpgraded)
    }).catch((error) => setNotice(friendlyError(error, locale, text)))
  }, [locale, text])

  useEffect(() => {
    const handleStatus = (event: CodexHookStatus) => {
      const nextState = event.kind
      setCodexState(nextState)
      setLastCodexEvent({ receivedAt: event.receivedAt, kind: nextState })
    }
    if (!lastHookStateLoaded.current) {
      lastHookStateLoaded.current = true
      window.codexIntegration.getLastState().then((state) => { if (state) handleStatus(state) }).catch(() => {})
    }
    return window.codexIntegration.onStatus(handleStatus)
  }, [])

  useEffect(() => {
    window.desktopApp.getSettings().then((settings) => {
      setAppSettings(settings)
      setUpdateState(settings.updateState)
    }).catch((error) => setNotice(friendlyError(error, locale, text)))
    return window.desktopApp.onUpdateStatus(setUpdateState)
  }, [locale, text])

  const jsonState = useMemo(() => {
    return validateProtocolCommand(customJson, text)
  }, [customJson, text])

  async function startBinding(preferredId?: string, replace = false) {
    setBusy(true)
    setNotice('')
    setDevices([])
    setReplacingDevice(replace)
    setScanning(true)
    try {
      const info = await bluetoothClient.bind(preferredId)
      setSavedDevice(info)
      setScanning(false)
      setNotice(`${text.connectedTo} ${info.name}`)
    } catch (error) {
      setScanning(false)
      setNotice(friendlyError(error, locale, text))
    } finally {
      setReplacingDevice(false)
      setBusy(false)
    }
  }

  function chooseDevice(id: string) {
    void window.desktopBluetooth.selectDevice(id).catch(() => {})
    setDevices([])
  }

  function cancelScan() {
    window.desktopBluetooth.cancelSelection()
    setScanning(false)
    setReplacingDevice(false)
  }

  async function unbind() {
    setBusy(true)
    try { await bluetoothClient.forget() } catch { /* OS may not expose forget(). */ }
    localStorage.removeItem(LAST_COMMAND_KEY)
    localStorage.removeItem(LAST_COMMAND_OWNER_KEY)
    setSavedDevice(null)
    setConnected(false)
    setNotice(text.unbound)
    setBusy(false)
  }

  async function send(command: object | string) {
    if (commandInFlight.current) return
    commandInFlight.current = true
    const outgoing = typeof command === 'string' ? command : JSON.stringify(command)
    try {
      const response = await bluetoothClient.send(command)
      let ok = true
      try { ok = JSON.parse(response).ok !== false } catch { ok = false }
      if (ok) rememberCommand(outgoing, { owner: 'manual' })
      setLogs((previous) => [{ time: new Date().toLocaleTimeString(locale, { hour12: false }), command: outgoing, response, ok }, ...previous].slice(0, 20))
      setNotice(ok ? text.commandSucceeded : `${text.deviceReturned}: ${response}`)
    } catch (error) {
      const response = friendlyError(error, locale, text)
      setLogs((previous) => [{ time: new Date().toLocaleTimeString(locale, { hour12: false }), command: outgoing, response, ok: false }, ...previous].slice(0, 20))
      setNotice(response)
    } finally {
      commandInFlight.current = false
    }
  }

  async function toggleCodexIntegration() {
    setBusy(true)
    setNotice('')
    try {
      const result = await window.codexIntegration.setInstalled(!(integration?.installed ?? false))
      setIntegration((previous) => ({ ...previous, ...result, logPath: result.logPath || previous?.logPath || '~/.codex/ble-light-desktop/hook.log' }))
      setNotice(result.installed ? text.hooksInstalled : text.hooksRemoved)
    } catch (error) {
      setNotice(`${text.hooksConfigFailed}: ${friendlyError(error, locale, text)}`)
    } finally {
      setBusy(false)
    }
  }

  async function toggleAntigravityIntegration() {
    setBusy(true)
    setNotice('')
    try {
      const nextInstalled = !(integration?.antigravityInstalled ?? false)
      const result = await window.codexIntegration.setAntigravityInstalled(nextInstalled)
      setIntegration((previous) => ({ ...previous, ...result, logPath: result.logPath || previous?.logPath || '~/.codex/ble-light-desktop/hook.log' }))
      setNotice(result.antigravityInstalled ? text.antigravityHooksInstalled : text.antigravityHooksRemoved)
    } catch (error) {
      setNotice(`${text.antigravityHooksConfigFailed}: ${friendlyError(error, locale, text)}`)
    } finally {
      setBusy(false)
    }
  }

  async function toggleClaudeIntegration() {
    setBusy(true)
    setNotice('')
    try {
      const nextInstalled = !(integration?.claudeInstalled ?? false)
      const result = await window.codexIntegration.setClaudeInstalled(nextInstalled)
      setIntegration((previous) => ({ ...previous, ...result, logPath: result.logPath || previous?.logPath || '~/.codex/ble-light-desktop/hook.log' }))
      setNotice(result.claudeInstalled ? text.claudeHooksInstalled : text.claudeHooksRemoved)
    } catch (error) {
      setNotice(`${text.claudeHooksConfigFailed}: ${friendlyError(error, locale, text)}`)
    } finally {
      setBusy(false)
    }
  }

  function updateCodexCommand(state: CodexState, command: string) {
    setCodexMapping((previous) => ({ ...previous, [state]: { ...previous[state], command } }))
  }

  function commandIsValid(command: string) {
    return validateProtocolCommand(command, text).valid
  }

  async function updateAppSetting(settings: Partial<Pick<DesktopAppSettings, 'launchAtLogin' | 'autoCheckUpdates'>>) {
    try {
      const saved = await window.desktopApp.updateSettings(settings)
      setAppSettings((previous) => previous ? { ...previous, ...saved } : previous)
    } catch (error) {
      setNotice(friendlyError(error, locale, text))
    }
  }

  async function checkForUpdates() {
    try { setUpdateState(await window.desktopApp.checkForUpdates()) }
    catch (error) { setNotice(friendlyError(error, locale, text)) }
  }

  async function downloadUpdate() {
    try { setUpdateState(await window.desktopApp.downloadUpdate()) }
    catch (error) { setNotice(friendlyError(error, locale, text)) }
  }

  async function installUpdate() {
    try { await window.desktopApp.installUpdate() }
    catch (error) { setNotice(friendlyError(error, locale, text)) }
  }

  const solidCommand = () => send({ cmd: 'solid', ...parseColor(color), brightness, blink_ms: blinkMs })
  const toggleTrafficLight = (light: TrafficLight) => {
    setTrafficLights((previous) => previous.includes(light) ? previous.filter((item) => item !== light) : [...previous, light])
  }
  const sendTrafficLights = () => send(trafficEffect === 'breathe'
    ? { output: 'TRAFFIC_LIGHT', light: trafficLights, brightness: trafficBrightness, effect: 'breathe', period_ms: trafficBreathePeriodMs }
    : { output: 'TRAFFIC_LIGHT', light: trafficLights, brightness: trafficBrightness, effect: trafficEffect, blink_ms: trafficEffect === 'blink' ? trafficBlinkMs : 0 })
  const stateText: Record<CodexState, { label: string; description: string }> = {
    idle: { label: text.stateIdle, description: text.stateIdleDesc }, running: { label: text.stateRunning, description: text.stateRunningDesc },
    complete: { label: text.stateComplete, description: text.stateCompleteDesc }, waiting: { label: text.stateWaiting, description: text.stateWaitingDesc },
    confirmation: { label: text.stateConfirmation, description: text.stateConfirmationDesc }, warning: { label: text.stateWarning, description: text.stateWarningDesc },
    blocked: { label: text.stateBlocked, description: text.stateBlockedDesc }, off: { label: text.stateOff, description: text.stateOffDesc },
  }
  const lastCodexEventText = lastCodexEvent
    ? `${new Date(lastCodexEvent.receivedAt).toLocaleTimeString(locale, { hour12: false })} · ${stateText[lastCodexEvent.kind].label}`
    : text.noCodexEvent

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><Icon name="spark" /></div>
          <div><strong>AI ESP LIGHT</strong><span>CONTROL</span></div>
        </div>
        <nav>
          <button className={page === 'devices' ? 'active' : ''} onClick={() => setPage('devices')}><Icon name="device" /><span>{text.deviceManagement}</span></button>
          <button className={page === 'control' ? 'active' : ''} onClick={() => setPage('control')}><Icon name="control" /><span>{text.lightControl}</span></button>
          <button className={page === 'codex' ? 'active' : ''} onClick={() => setPage('codex')}><Icon name="codex" /><span>{text.codexAutomation}</span></button>
          <button className={page === 'settings' ? 'active' : ''} onClick={() => setPage('settings')}><Icon name="settings" /><span>{text.basicSettings}</span></button>
        </nav>
        <div className="sidebar-status">
          <span className={`status-dot ${connected ? 'online' : ''}`} />
          <div><small>{text.deviceStatus}</small><strong>{connected ? text.connected : text.disconnected}</strong></div>
        </div>
      </aside>

      <main>
        <header>
          <div><p className="eyebrow">ESP32 · BLUETOOTH LOW ENERGY</p><h1>{page === 'devices' ? text.deviceManagement : page === 'control' ? text.deviceConsole : page === 'codex' ? text.codexStatusAutomation : text.basicSettings}</h1></div>
          <div className="header-actions">
            <label className="language-select"><span>{text.language}</span><select aria-label={text.language} value={languagePreference} onChange={(event) => setLanguagePreference(event.target.value as LanguagePreference)}><option value="system">{text.systemLanguage}</option><option value="zh-CN">{text.simplifiedChinese}</option><option value="en">{text.english}</option></select></label>
            <div className={`connection-pill ${connected ? 'connected' : ''}`}><span /><span>{connected ? savedDevice?.name : text.waitingForDevice}</span></div>
          </div>
        </header>

        {notice && <div className="notice" role="status"><Icon name="bluetooth" />{notice}<button onClick={() => setNotice('')}>×</button></div>}

        {page === 'devices' ? (
          <section className="device-page">
            <div className="hero-card">
              <div className="signal-orbit"><div className="device-core"><Icon name="bluetooth" /></div><i /><i /><i /></div>
              <div className="hero-copy">
                <span className="section-tag">DEVICE PAIRING</span>
                <h2>{savedDevice ? savedDevice.name : text.bindDevice}</h2>
                <p>{savedDevice ? `${text.deviceId} ${savedDevice.id}` : text.deviceHelp}</p>
                <div className="hero-actions">
                    {connected ? <><button className="primary" onClick={() => setPage('control')}>{text.openConsole} <span>→</span></button><button className="ghost" disabled={busy} onClick={() => startBinding(undefined, true)}>{text.replaceDevice}</button></> : <button className="primary" disabled={busy} onClick={() => startBinding(savedDevice?.id)}>{savedDevice ? text.reconnect : text.scanAndBind} <span>⌁</span></button>}
                  {savedDevice && <button className="ghost danger" disabled={busy} onClick={unbind}>{text.unbind}</button>}
                </div>
              </div>
            </div>

            {scanning && (
              <div className="scan-panel">
                <div className="panel-title"><div><span className="scanner-dot" /><strong>{text.scanning}</strong><p>{replacingDevice ? text.replaceHelp : text.selectHelp}</p></div><button className="ghost" onClick={cancelScan}>{text.cancel}</button></div>
                <div className="device-list">
                  {devices.length === 0 ? <div className="empty-scan"><span className="loader" />{text.discovering}</div> : devices.map((device) => (
                    <button className="device-row" key={device.id} onClick={() => chooseDevice(device.id)}>
                      <span className="row-icon"><Icon name="bluetooth" /></span><span><strong>{device.name}</strong><small>{device.id}</small></span><span className="bind-action">{replacingDevice ? text.replace : text.bind} →</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="info-grid">
              <article><span>01</span><h3>{text.powerOn}</h3><p>{text.powerOnHelp}</p></article>
              <article><span>02</span><h3>{text.selectAndBind}</h3><p>{text.selectAndBindHelp}</p></article>
              <article><span>03</span><h3>{text.startControl}</h3><p>{text.startControlHelp}</p></article>
            </div>
          </section>
        ) : page === 'control' ? (
          <section className="control-page">
            {!connected && <div className="offline-banner"><span>{text.noConnectedDevice}</span><button onClick={() => setPage('devices')}>{text.goToDevices} →</button></div>}
            <div className="output-tabs" role="tablist" aria-label={text.outputType}>
              <button role="tab" aria-selected={controlOutput === 'rgb'} className={controlOutput === 'rgb' ? 'active' : ''} onClick={() => setControlOutput('rgb')}>{text.rgb8}</button>
              <button role="tab" aria-selected={controlOutput === 'traffic'} className={controlOutput === 'traffic' ? 'active' : ''} onClick={() => setControlOutput('traffic')}>{text.trafficLight}</button>
            </div>
            {controlOutput === 'rgb' ? (
            <div className="control-grid">
              <article className="control-card solid-card">
                <div className="card-heading"><div><span className="section-tag">SOLID COLOR</span><h2>{text.solidAndBlink}</h2></div><div className="color-preview" style={{ background: color, boxShadow: `0 0 35px ${color}66` }} /></div>
                <div className="color-row"><input aria-label={text.lightColor} type="color" value={color} onChange={(e) => setColor(e.target.value)} /><div><small>{text.currentColor}</small><strong>{color.toUpperCase()}</strong></div><div className="color-values">{Object.entries(parseColor(color)).map(([key, value]) => <span key={key}>{key.toUpperCase()} {value}</span>)}</div></div>
                <label><span>{text.brightness} <b>{brightness}%</b></span><input type="range" min="0" max="100" value={brightness} onChange={(e) => setBrightness(Number(e.target.value))} /></label>
                <label><span>{text.blinkInterval} <b>{blinkMs === 0 ? text.steady : `${blinkMs} ms`}</b></span><input type="range" min="0" max="2000" step="100" value={blinkMs} onChange={(e) => setBlinkMs(Number(e.target.value))} /></label>
                <button className="primary full" disabled={!connected || busy} onClick={solidCommand}>{text.applySolid}</button>
              </article>

              <article className="control-card chase-card">
                <div className="card-heading"><div><span className="section-tag">RAINBOW CHASE</span><h2>{text.rainbowChase}</h2></div><div className="rainbow-icon">✦</div></div>
                <div className="rainbow-strip"><i/><i/><i/><i/><i/><i/><i/><i/></div>
                <label><span>{text.brightness} <b>{chaseBrightness}%</b></span><input type="range" min="0" max="100" value={chaseBrightness} onChange={(e) => setChaseBrightness(Number(e.target.value))} /></label>
                <label><span>{text.movementStep} <b>{stepMs} ms</b></span><input type="range" min="20" max="1000" step="10" value={stepMs} onChange={(e) => setStepMs(Number(e.target.value))} /></label>
                <button className="primary full rainbow-button" disabled={!connected || busy} onClick={() => send({ cmd: 'chase', brightness: chaseBrightness, step_ms: stepMs })}>{text.startChase}</button>
              </article>

              <article className="control-card flow-card">
                <div className="card-heading"><div><span className="section-tag">SYNCHRONIZED FLOW</span><h2>{text.flowMode}</h2></div><div className="flow-icon">◉</div></div>
                <div className="flow-strip"><i/><i/><i/><i/><i/><i/><i/><i/></div>
                <p className="mode-description">{text.flowHelp}</p>
                <label><span>{text.brightness} <b>{flowBrightness}%</b></span><input type="range" min="0" max="100" value={flowBrightness} onChange={(e) => setFlowBrightness(Number(e.target.value))} /></label>
                <label><span>{text.gradientSpeed} <b>{flowSpeed}%</b></span><input type="range" min="1" max="100" value={flowSpeed} onChange={(e) => setFlowSpeed(Number(e.target.value))} /></label>
                <button className="primary full flow-button" disabled={!connected || busy} onClick={() => send({ cmd: 'flow', brightness: flowBrightness, speed: flowSpeed })}>{text.startFlow}</button>
              </article>

              <article className="control-card quick-card">
                <div><span className="section-tag">QUICK ACTIONS</span><h2>{text.quickActions}</h2></div>
                <div className="quick-actions"><button disabled={!connected || busy} onClick={() => send({ cmd: 'off' })}><span className="power">○</span><strong>{text.turnOff}</strong><small>{'{"cmd":"off"}'}</small></button><button disabled={!connected || busy} onClick={() => send({ cmd: 'solid', r: 0, g: 255, b: 90, brightness: 35, blink_ms: 0 })}><span>●</span><strong>{text.testGreen}</strong><small>{text.solidCommandHelp}</small></button></div>
              </article>

            </div>
            ) : (
              <div className="control-grid traffic-grid">
                <article className={`control-card traffic-card effect-${trafficEffect}`}>
                  <div className="card-heading"><div><span className="section-tag">TRAFFIC LIGHT</span><h2>{text.trafficTitle}</h2></div><small>{text.multiSelect}</small></div>
                  <div className="traffic-light-picker">
                    {(['RED', 'YELLOW', 'GREEN'] as TrafficLight[]).map((light) => <button key={light} className={`${light.toLowerCase()} ${trafficLights.includes(light) ? 'active' : ''}`} aria-pressed={trafficLights.includes(light)} onClick={() => toggleTrafficLight(light)}><i /><strong>{{ RED: text.redLight, YELLOW: text.yellowLight, GREEN: text.greenLight }[light]}</strong><small>{light}</small></button>)}
                  </div>
                  <div className="traffic-effect-tabs" role="group" aria-label={text.trafficEffects}>
                    {([['steady', text.steady], ['blink', text.blink], ['breathe', text.breathe]] as [TrafficEffect, string][]).map(([effect, label]) => <button key={effect} className={trafficEffect === effect ? 'active' : ''} aria-pressed={trafficEffect === effect} onClick={() => setTrafficEffect(effect)}>{label}</button>)}
                  </div>
                  <label><span>{text.brightness} <b>{trafficBrightness}%</b></span><input type="range" min="0" max="100" value={trafficBrightness} onChange={(event) => setTrafficBrightness(Number(event.target.value))} /></label>
                  {trafficEffect === 'blink' && <label><span>{text.blinkInterval} <b>{trafficBlinkMs} ms</b></span><input type="range" min="100" max="2000" step="100" value={trafficBlinkMs} onChange={(event) => setTrafficBlinkMs(Number(event.target.value))} /></label>}
                  {trafficEffect === 'breathe' && <label><span>{text.breathePeriod} <b>{(trafficBreathePeriodMs / 1000).toFixed(1)} {text.seconds}</b></span><input type="range" min="400" max="6000" step="100" value={trafficBreathePeriodMs} onChange={(event) => setTrafficBreathePeriodMs(Number(event.target.value))} /></label>}
                  <div className="traffic-actions"><button className="ghost" disabled={!connected || busy} onClick={() => send({ output: 'TRAFFIC_LIGHT', light: [] })}>{text.turnOffAll}</button><button className="primary" disabled={!connected || busy} onClick={sendTrafficLights}>{text.applyTraffic}</button></div>
                </article>
              </div>
            )}

            <article className="control-card custom-card control-raw-card">
              <div className="card-heading"><div><span className="section-tag">RAW COMMAND</span><h2>{text.customJson}</h2></div><span className={`validity ${jsonState.valid ? 'valid' : ''}`}>{jsonState.message}</span></div>
              <textarea spellCheck={false} value={customJson} onChange={(e) => setCustomJson(e.target.value)} />
              <div className="editor-footer"><span className={jsonState.bytes > MAX_COMMAND_BYTES ? 'over' : ''}>{jsonState.bytes} / {MAX_COMMAND_BYTES} bytes</span><button className="primary" disabled={!connected || busy || !jsonState.valid} onClick={() => send(customJson)}>{text.sendCommand} <span>⌁</span></button></div>
            </article>

            <article className="history-card">
              <div className="card-heading"><div><span className="section-tag">COMMAND LOG</span><h2>{text.recentCommands}</h2></div>{logs.length > 0 && <button className="ghost" onClick={() => setLogs([])}>{text.clear}</button>}</div>
              {logs.length === 0 ? <div className="empty-log">{text.emptyLog}</div> : <div className="log-list">{logs.map((log, index) => <div className="log-row" key={`${log.time}-${index}`}><time>{log.time}</time><code>{log.command}</code><span className={log.ok ? 'log-ok' : 'log-error'}>{log.response}</span></div>)}</div>}
            </article>
          </section>
        ) : page === 'codex' ? (
          <section className="codex-page">
            <div className="codex-hero">
              <div>
                <span className="section-tag">CODEX AUTOMATION</span>
                <h2>{text.codexHero}</h2>
                <p>{text.codexHeroHelp}</p>
              </div>
              <div className={`codex-live-state state-${codexState}`}>
                <span className="state-light" />
                <div><small>{text.currentStatus}</small><strong>{stateText[codexState].label}</strong><em>{lastCodexEventText}</em></div>
              </div>
            </div>

            <div className="integration-card">
              <div className="integration-main">
                <span className={`integration-icon ${integration?.installed ? 'ready' : ''}`}><Icon name="codex" /></span>
                <div><strong>{text.hooksIntegration}</strong><p>{integration?.installed ? text.hooksReady : text.hooksNeeded}</p><code>{text.config}: {integration?.path || '~/.codex/hooks.json'} · {text.log}: {integration?.logPath || '~/.codex/ble-light-desktop/hook.log'}</code></div>
              </div>
              <div className="integration-actions">
                <label className="switch-label"><span>{text.autoSend}</span><input type="checkbox" checked={automationEnabled} onChange={(event) => setAutomationEnabled(event.target.checked)} /><i /></label>
                <label className="switch-label"><span>{text.syncStatusBar}</span><input type="checkbox" checked={syncStatusBar} onChange={(event) => setSyncStatusBar(event.target.checked)} /><i /></label>
                <button className={integration?.installed ? 'ghost' : 'primary'} disabled={busy || !integration} onClick={toggleCodexIntegration}>{integration?.installed ? text.uninstall : text.install}</button>
              </div>
            </div>

            <div className="integration-card">
              <div className="integration-main">
                <span className={`integration-icon ${integration?.antigravityInstalled ? 'ready' : ''}`}><Icon name="spark" /></span>
                <div><strong>{text.antigravityHooksIntegration}</strong><p>{integration?.antigravityInstalled ? text.antigravityHooksReady : text.antigravityHooksNeeded}</p><code>{text.config}: {integration?.antigravityPath || '~/.gemini/config/hooks.json'} · {text.log}: {integration?.logPath || '~/.codex/ble-light-desktop/hook.log'}</code></div>
              </div>
              <div className="integration-actions">
                <button className={integration?.antigravityInstalled ? 'ghost' : 'primary'} disabled={busy || !integration} onClick={toggleAntigravityIntegration}>{integration?.antigravityInstalled ? text.uninstall : text.install}</button>
              </div>
            </div>

            <div className="integration-card">
              <div className="integration-main">
                <span className={`integration-icon ${integration?.claudeInstalled ? 'ready' : ''}`}><Icon name="claude" /></span>
                <div><strong>{text.claudeHooksIntegration}</strong><p>{integration?.claudeInstalled ? text.claudeHooksReady : text.claudeHooksNeeded}</p><code>{text.config}: {integration?.claudePath || '~/.claude/settings.json'} · {text.log}: {integration?.logPath || '~/.codex/ble-light-desktop/hook.log'}</code></div>
              </div>
              <div className="integration-actions">
                <button className={integration?.claudeInstalled ? 'ghost' : 'primary'} disabled={busy || !integration} onClick={toggleClaudeIntegration}>{integration?.claudeInstalled ? text.uninstall : text.install}</button>
              </div>
            </div>

            {!connected && <div className="offline-banner"><span>{text.hooksOffline}</span><button onClick={() => setPage('devices')}>{text.connectDevice} →</button></div>}

            <div className="mapping-heading"><div><span className="section-tag">STATUS MAPPING</span><h2>{text.statusMapping}</h2></div><div className="mapping-presets"><span>{text.presets}</span><button className="ghost" onClick={() => setCodexMapping(DEFAULT_CODEX_MAPPING)}>{text.resetRgb}</button><button className="ghost" onClick={() => setCodexMapping(TRAFFIC_CODEX_MAPPING)}>{text.resetTraffic}</button><button className="ghost" onClick={() => setCodexMapping(ALL_CODEX_MAPPING)}>{text.resetAll}</button></div></div>
            <div className="mapping-grid">
              {CODEX_STATES.map((state) => {
                const mapping = codexMapping[state]
                const valid = commandIsValid(mapping.command)
                return <article className={`mapping-card mapping-${state}`} key={state}>
                  <div className="mapping-title"><span className="mapping-light" /><div><strong>{stateText[state].label}</strong><small>{stateText[state].description}</small></div><code>{state.toUpperCase()}</code></div>
                  <textarea aria-label={`${stateText[state].label} ${text.command}`} spellCheck={false} value={mapping.command} onChange={(event) => updateCodexCommand(state, event.target.value)} />
                  <div className="mapping-footer"><span className={valid ? 'valid-command' : 'invalid-command'}>{valid ? `${encoder.encode(mapping.command).byteLength} bytes · ${text.valid}` : text.invalidCommand}</span><button className="ghost" disabled={!connected || busy || !valid} onClick={() => send(mapping.command)}>{text.test}</button></div>
                </article>
              })}
            </div>

            <article className="detection-card">
              <div><span className="section-tag">EVENT DETECTION</span><h2>{text.detectionRules}</h2><p>{text.detectionHelp}</p></div>
              <div className="detection-note"><strong>{text.shutdownNote}</strong><span>{text.shutdownHelp}</span></div>
            </article>
          </section>
        ) : (
          <section className="settings-page">
            <div className="settings-hero">
              <span className="settings-hero-icon"><Icon name="settings" /></span>
              <div><span className="section-tag">APPLICATION SETTINGS</span><h2>{text.settingsHero}</h2><p>{text.settingsHeroHelp}</p></div>
            </div>

            <article className="settings-card">
              <div className="settings-card-heading"><div><span className="section-tag">GENERAL</span><h2>{text.generalSettings}</h2></div></div>
              <div className="setting-row">
                <div><strong>{text.launchAtLogin}</strong><p>{appSettings?.launchAtLoginSupported === false ? text.launchAtLoginUnsupported : text.launchAtLoginHelp}</p></div>
                <label className="switch-label"><input type="checkbox" disabled={!appSettings?.launchAtLoginSupported} checked={appSettings?.launchAtLogin ?? false} onChange={(event) => void updateAppSetting({ launchAtLogin: event.target.checked })} /><i /></label>
              </div>
              <div className="setting-row">
                <div><strong>{text.autoCheckUpdates}</strong><p>{text.autoCheckUpdatesHelp}</p></div>
                <label className="switch-label"><input type="checkbox" checked={appSettings?.autoCheckUpdates ?? true} onChange={(event) => void updateAppSetting({ autoCheckUpdates: event.target.checked })} /><i /></label>
              </div>
            </article>

            <article className="settings-card update-card">
              <div className="settings-card-heading"><div><span className="section-tag">SOFTWARE UPDATE</span><h2>{text.softwareUpdate}</h2></div><span className={`update-badge status-${updateState.status}`}>{updateState.status === 'up-to-date' ? text.latestVersion : updateState.status === 'available' ? text.newVersion : updateState.status === 'downloaded' ? text.readyToInstall : `v${appSettings?.version || updateState.currentVersion}`}</span></div>
              <div className="update-summary">
                <div><small>{text.currentVersion}</small><strong>v{appSettings?.version || updateState.currentVersion}</strong><p>{text.githubReleaseSource}</p></div>
                <div className="update-actions">
                  {updateState.status === 'available' && <button className="primary" onClick={() => void downloadUpdate()}>{text.downloadUpdate}</button>}
                  {updateState.status === 'downloaded' && <button className="primary" onClick={() => void installUpdate()}>{text.restartAndInstall}</button>}
                  <button className="ghost" disabled={updateState.status === 'checking' || updateState.status === 'downloading'} onClick={() => void checkForUpdates()}>{updateState.status === 'checking' ? text.checkingUpdates : text.checkNow}</button>
                </div>
              </div>
              {updateState.status === 'downloading' && <div className="update-progress"><div><span>{text.downloadingUpdate}</span><b>{updateState.percent ?? 0}%</b></div><progress max="100" value={updateState.percent ?? 0} /></div>}
              {updateState.status === 'error' && <p className="update-error">{text.updateFailed}: {updateState.message}</p>}
              {updateState.status === 'unsupported' && <p className="update-note">{text.devUpdateUnavailable}</p>}
              {updateState.releaseNotes && <details className="release-notes"><summary>{text.releaseNotes}</summary><p>{updateState.releaseNotes}</p></details>}
            </article>
          </section>
        )}
      </main>

      {(updateState.status === 'available' || updateState.status === 'downloading' || updateState.status === 'downloaded') && updateState.version !== dismissedUpdateVersion && (
        <div className="update-modal-backdrop" role="presentation">
          <section className="update-modal" role="dialog" aria-modal="true" aria-labelledby="update-dialog-title">
            <span className="update-modal-icon">↑</span>
            <span className="section-tag">SOFTWARE UPDATE</span>
            <h2 id="update-dialog-title">{updateState.status === 'downloaded' ? text.updateReadyTitle : text.updateAvailableTitle}</h2>
            <p>{updateState.status === 'downloaded' ? text.updateReadyHelp : `${text.updateAvailableHelp} v${updateState.version}`}</p>
            {updateState.releaseNotes && <div className="modal-release-notes">{updateState.releaseNotes}</div>}
            {updateState.status === 'downloading' && <div className="update-progress"><div><span>{text.downloadingUpdate}</span><b>{updateState.percent ?? 0}%</b></div><progress max="100" value={updateState.percent ?? 0} /></div>}
            <div className="update-modal-actions">
              {updateState.status !== 'downloading' && <button className="ghost" onClick={() => setDismissedUpdateVersion(updateState.version || 'unknown')}>{text.later}</button>}
              {updateState.status === 'available' && <button className="primary" onClick={() => void downloadUpdate()}>{text.downloadUpdate}</button>}
              {updateState.status === 'downloaded' && <button className="primary" onClick={() => void installUpdate()}>{text.restartAndInstall}</button>}
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
