import { useEffect, useMemo, useRef, useState } from 'react'
import { bluetoothClient, MAX_COMMAND_BYTES } from './bluetooth'
import './flow.css'

type Page = 'devices' | 'control' | 'codex'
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
  off: { label: 'Codex 已关闭', description: 'Codex 会话正常结束', command: '{"cmd":"off"}' },
}

const TRAFFIC_CODEX_MAPPING: CodexMapping = {
  idle: { label: '空闲', description: '系统在线且当前没有任务', command: '{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":0}' },
  running: { label: '进行中', description: '正在思考、写代码或修改文件', command: '{"output":"TRAFFIC_LIGHT","light":["GREEN"],"effect":"breathe","period_ms":1800}' },
  complete: { label: '已完成', description: '双闪提示后自动回到空闲', command: '{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":250}' },
  waiting: { label: '等待中', description: '正在等待命令、接口或外部服务返回', command: '{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":0}' },
  confirmation: { label: '待确认', description: '需要用户输入、授权、选择或确认', command: '{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"effect":"breathe","period_ms":1800}' },
  warning: { label: '警告', description: '出现异常，但任务仍可能继续', command: '{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":250}' },
  blocked: { label: '已阻塞', description: '任务出错且无法继续，需要人工处理', command: '{"output":"TRAFFIC_LIGHT","light":["RED"],"blink_ms":0}' },
  off: { label: 'Codex 已关闭', description: 'Codex 会话正常结束', command: '{"output":"TRAFFIC_LIGHT","light":[]}' },
}

const ALL_CODEX_MAPPING: CodexMapping = {
  idle: { label: '空闲', description: '系统在线且当前没有任务', command: '[{"output":"8_BIT_RGB","cmd":"off"},{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":0}]' },
  running: { label: '进行中', description: '正在思考、写代码或修改文件', command: '[{"output":"8_BIT_RGB","cmd":"flow","brightness":60,"speed":100},{"output":"TRAFFIC_LIGHT","light":["GREEN"],"effect":"breathe","period_ms":1800}]' },
  complete: { label: '已完成', description: '双闪提示后自动回到空闲', command: '[{"output":"8_BIT_RGB","cmd":"solid","r":0,"g":255,"b":90,"brightness":40,"blink_ms":250},{"output":"TRAFFIC_LIGHT","light":["GREEN"],"blink_ms":250}]' },
  waiting: { label: '等待中', description: '正在等待命令、接口或外部服务返回', command: '[{"output":"8_BIT_RGB","cmd":"solid","r":255,"g":190,"b":0,"brightness":35,"blink_ms":0},{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":0}]' },
  confirmation: { label: '待确认', description: '需要用户输入、授权、选择或确认', command: '[{"output":"8_BIT_RGB","cmd":"solid","r":255,"g":190,"b":0,"brightness":35,"blink_ms":900},{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"effect":"breathe","period_ms":1800}]' },
  warning: { label: '警告', description: '出现异常，但任务仍可能继续', command: '[{"output":"8_BIT_RGB","cmd":"solid","r":255,"g":150,"b":0,"brightness":40,"blink_ms":250},{"output":"TRAFFIC_LIGHT","light":["YELLOW"],"blink_ms":250}]' },
  blocked: { label: '已阻塞', description: '任务出错且无法继续，需要人工处理', command: '[{"output":"8_BIT_RGB","cmd":"solid","r":255,"g":20,"b":20,"brightness":40,"blink_ms":0},{"output":"TRAFFIC_LIGHT","light":["RED"],"blink_ms":0}]' },
  off: { label: 'Codex 已关闭', description: 'Codex 会话正常结束', command: '[{"output":"8_BIT_RGB","cmd":"off"},{"output":"TRAFFIC_LIGHT","light":[]}]' },
}

function validateParsedCommand(parsed: unknown): string | null {
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') return '数组中的每条指令都必须是对象'
  const value = parsed as Record<string, unknown>
  if (value.output === 'TRAFFIC_LIGHT') {
    const validLights = Array.isArray(value.light) && value.light.every((light) => typeof light === 'string' && ['RED', 'YELLOW', 'GREEN'].includes(light))
    const validBlink = value.blink_ms === undefined || (Number.isInteger(value.blink_ms) && Number(value.blink_ms) >= 0 && Number(value.blink_ms) <= 60000)
    const validEffect = value.effect === undefined || (typeof value.effect === 'string' && ['steady', 'blink', 'breathe'].includes(value.effect))
    const validPeriod = value.period_ms === undefined || (Number.isInteger(value.period_ms) && Number(value.period_ms) >= 400 && Number(value.period_ms) <= 20000)
    if (!validLights) return '交通灯指令需要有效的 light 数组'
    if (!validBlink) return 'blink_ms 需要是 0–60000 的整数'
    if (!validEffect) return 'effect 只能是 steady、blink 或 breathe'
    if (!validPeriod) return 'period_ms 需要是 400–20000 的整数'
    if (value.effect === 'blink' && !(Number(value.blink_ms) > 0)) return 'blink 模式需要大于 0 的 blink_ms'
    return null
  }
  if (value.output !== undefined && value.output !== '8_BIT_RGB') return 'output 只能是 8_BIT_RGB 或 TRAFFIC_LIGHT'
  if (typeof value.cmd !== 'string') return 'RGB 指令需要字符串类型的 cmd 字段'
  return null
}

function validateProtocolCommand(command: string) {
  const bytes = encoder.encode(command).byteLength
  if (bytes > MAX_COMMAND_BYTES) return { valid: false, bytes, message: `超过 ${MAX_COMMAND_BYTES} 字节限制` }
  try {
    const parsed: unknown = JSON.parse(command)
    if (Array.isArray(parsed)) {
      if (parsed.length === 0) return { valid: false, bytes, message: '命令数组不能为空' }
      for (let index = 0; index < parsed.length; index += 1) {
        const error = validateParsedCommand(parsed[index])
        if (error) return { valid: false, bytes, message: `第 ${index + 1} 条：${error}` }
      }
      return { valid: true, bytes, message: `${parsed.length} 条指令将同时执行` }
    }
    const error = validateParsedCommand(parsed)
    return error
      ? { valid: false, bytes, message: error }
      : { valid: true, bytes, message: '指令格式正确' }
  } catch {
    return { valid: false, bytes, message: 'JSON 格式不正确' }
  }
}

const Icon = ({ name }: { name: 'device' | 'control' | 'bluetooth' | 'spark' | 'codex' }) => {
  const paths = {
    device: <><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 7h8M9 17h6"/></>,
    control: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></>,
    bluetooth: <path d="m12 3 5 4.5-5 4.5 5 4.5-5 4.5V3ZM7 7l10 9.5M7 17l10-9.5"/>,
    spark: <path d="m12 3 1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5L12 3Zm6 11 .8 2.2L21 17l-2.2.8L18 20l-.8-2.2L15 17l2.2-.8L18 14Z"/>,
    codex: <><path d="M8.5 3.5h7l3.5 6v5l-3.5 6h-7l-3.5-6v-5l3.5-6Z"/><path d="m9 9 3-2 3 2v6l-3 2-3-2V9Z"/></>,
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

function friendlyError(error: unknown) {
  if (error instanceof DOMException && error.name === 'NotFoundError') return '已取消选择设备'
  return error instanceof Error ? error.message : String(error)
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
      const base = legacyTrafficPreset ? TRAFFIC_CODEX_MAPPING : legacyAllPreset ? ALL_CODEX_MAPPING : DEFAULT_CODEX_MAPPING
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
    catch { return DEFAULT_CODEX_MAPPING }
  })
  const [automationEnabled, setAutomationEnabled] = useState(() => {
    try { return JSON.parse(localStorage.getItem(CODEX_SETTINGS_KEY) || '{}').enabled ?? true }
    catch { return true }
  })
  const [integration, setIntegration] = useState<{ installed: boolean; upgraded?: boolean; path: string; logPath: string } | null>(null)
  const [codexState, setCodexState] = useState<CodexState>('off')
  const [lastCodexEvent, setLastCodexEvent] = useState<string>('尚未收到 Codex 事件')
  const lastHookStateLoaded = useRef(false)
  const commandInFlight = useRef(false)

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
    }).catch((error) => setNotice(`同步蓝牙状态失败：${friendlyError(error)}`))
  }, [])

  useEffect(() => {
    localStorage.setItem(CODEX_SETTINGS_KEY, JSON.stringify({ enabled: automationEnabled, mapping: codexMapping }))
    window.codexIntegration.configure({
      enabled: automationEnabled,
      mapping: codexMapping,
      lastCommand: localStorage.getItem(LAST_COMMAND_KEY),
      lastCommandOwner: readLastCommandOwner(),
    }).catch((error) => setNotice(`同步 Codex 设置失败：${friendlyError(error)}`))
  }, [automationEnabled, codexMapping])

  useEffect(() => {
    window.codexIntegration.getStatus().then((status) => {
      setIntegration(status)
      if (status.upgraded) setNotice('Codex 联动已升级为本地 Hook 程序；请在 Codex 中重新运行 /hooks 并信任新命令')
    }).catch((error) => setNotice(friendlyError(error)))
  }, [])

  useEffect(() => {
    const handleStatus = (event: CodexHookStatus) => {
      const nextState = event.kind
      setCodexState(nextState)
      setLastCodexEvent(`${new Date(event.receivedAt).toLocaleTimeString('zh-CN', { hour12: false })} · ${codexMapping[nextState].label}`)
    }
    if (!lastHookStateLoaded.current) {
      lastHookStateLoaded.current = true
      window.codexIntegration.getLastState().then((state) => { if (state) handleStatus(state) }).catch(() => {})
    }
    return window.codexIntegration.onStatus(handleStatus)
  }, [codexMapping])

  const jsonState = useMemo(() => {
    return validateProtocolCommand(customJson)
  }, [customJson])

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
      setNotice(`已连接 ${info.name}`)
    } catch (error) {
      setScanning(false)
      setNotice(friendlyError(error))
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
    setNotice('已解除绑定')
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
      setLogs((previous) => [{ time: new Date().toLocaleTimeString('zh-CN', { hour12: false }), command: outgoing, response, ok }, ...previous].slice(0, 20))
      setNotice(ok ? '指令执行成功' : `设备返回：${response}`)
    } catch (error) {
      const response = friendlyError(error)
      setLogs((previous) => [{ time: new Date().toLocaleTimeString('zh-CN', { hour12: false }), command: outgoing, response, ok: false }, ...previous].slice(0, 20))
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
      setIntegration({ ...result, logPath: integration?.logPath || '~/.codex/ble-light-desktop/hook.log' })
      setNotice(result.installed ? 'Codex Hooks 已写入；请在 Codex 中使用 /hooks 检查并信任' : '已移除本应用安装的 Codex Hooks')
    } catch (error) {
      setNotice(`配置 Codex Hooks 失败：${friendlyError(error)}`)
    } finally {
      setBusy(false)
    }
  }

  function updateCodexCommand(state: CodexState, command: string) {
    setCodexMapping((previous) => ({ ...previous, [state]: { ...previous[state], command } }))
  }

  function commandIsValid(command: string) {
    return validateProtocolCommand(command).valid
  }

  const solidCommand = () => send({ cmd: 'solid', ...parseColor(color), brightness, blink_ms: blinkMs })
  const toggleTrafficLight = (light: TrafficLight) => {
    setTrafficLights((previous) => previous.includes(light) ? previous.filter((item) => item !== light) : [...previous, light])
  }
  const sendTrafficLights = () => send(trafficEffect === 'breathe'
    ? { output: 'TRAFFIC_LIGHT', light: trafficLights, effect: 'breathe', period_ms: trafficBreathePeriodMs }
    : { output: 'TRAFFIC_LIGHT', light: trafficLights, effect: trafficEffect, blink_ms: trafficEffect === 'blink' ? trafficBlinkMs : 0 })

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><Icon name="spark" /></div>
          <div><strong>ESP Light</strong><span>BLE CONTROL</span></div>
        </div>
        <nav>
          <button className={page === 'devices' ? 'active' : ''} onClick={() => setPage('devices')}><Icon name="device" /><span>设备管理</span></button>
          <button className={page === 'control' ? 'active' : ''} onClick={() => setPage('control')}><Icon name="control" /><span>灯光控制</span></button>
          <button className={page === 'codex' ? 'active' : ''} onClick={() => setPage('codex')}><Icon name="codex" /><span>Codex 联动</span></button>
        </nav>
        <div className="sidebar-status">
          <span className={`status-dot ${connected ? 'online' : ''}`} />
          <div><small>设备状态</small><strong>{connected ? '已连接' : '未连接'}</strong></div>
        </div>
      </aside>

      <main>
        <header>
          <div><p className="eyebrow">ESP32 · BLUETOOTH LOW ENERGY</p><h1>{page === 'devices' ? '设备管理' : page === 'control' ? '灯光控制台' : 'Codex 状态联动'}</h1></div>
          <div className={`connection-pill ${connected ? 'connected' : ''}`}><span /><span>{connected ? savedDevice?.name : '等待设备'}</span></div>
        </header>

        {notice && <div className="notice" role="status"><Icon name="bluetooth" />{notice}<button onClick={() => setNotice('')}>×</button></div>}

        {page === 'devices' ? (
          <section className="device-page">
            <div className="hero-card">
              <div className="signal-orbit"><div className="device-core"><Icon name="bluetooth" /></div><i /><i /><i /></div>
              <div className="hero-copy">
                <span className="section-tag">DEVICE PAIRING</span>
                <h2>{savedDevice ? savedDevice.name : '绑定你的 ESP 灯光设备'}</h2>
                <p>{savedDevice ? `设备标识 ${savedDevice.id}` : '打开设备电源并确认蓝牙广播已开启。应用只会显示支持 ESP RGB Light 服务的设备。'}</p>
                <div className="hero-actions">
                    {connected ? <><button className="primary" onClick={() => setPage('control')}>进入控制台 <span>→</span></button><button className="ghost" disabled={busy} onClick={() => startBinding(undefined, true)}>更换设备</button></> : <button className="primary" disabled={busy} onClick={() => startBinding(savedDevice?.id)}>{savedDevice ? '重新连接' : '扫描并绑定'} <span>⌁</span></button>}
                  {savedDevice && <button className="ghost danger" disabled={busy} onClick={unbind}>解除绑定</button>}
                </div>
              </div>
            </div>

            {scanning && (
              <div className="scan-panel">
                <div className="panel-title"><div><span className="scanner-dot" /><strong>正在扫描附近设备</strong><p>{replacingDevice ? '当前绑定会保留到新设备连接成功后，再自动完成更换' : '选择一个设备以完成绑定'}</p></div><button className="ghost" onClick={cancelScan}>取消</button></div>
                <div className="device-list">
                  {devices.length === 0 ? <div className="empty-scan"><span className="loader" />正在发现 ESP RGB Light…</div> : devices.map((device) => (
                    <button className="device-row" key={device.id} onClick={() => chooseDevice(device.id)}>
                      <span className="row-icon"><Icon name="bluetooth" /></span><span><strong>{device.name}</strong><small>{device.id}</small></span><span className="bind-action">{replacingDevice ? '更换' : '绑定'} →</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="info-grid">
              <article><span>01</span><h3>打开设备</h3><p>ESP 固件启动后应广播为 ESP-RGB-LIGHT。</p></article>
              <article><span>02</span><h3>选择并绑定</h3><p>首次连接时系统可能会请求蓝牙访问权限。</p></article>
              <article><span>03</span><h3>开始控制</h3><p>绑定信息保存在本机，可在下次启动时快速重连。</p></article>
            </div>
          </section>
        ) : page === 'control' ? (
          <section className="control-page">
            {!connected && <div className="offline-banner"><span>当前没有已连接的设备</span><button onClick={() => setPage('devices')}>前往设备管理 →</button></div>}
            <div className="output-tabs" role="tablist" aria-label="灯光输出类型">
              <button role="tab" aria-selected={controlOutput === 'rgb'} className={controlOutput === 'rgb' ? 'active' : ''} onClick={() => setControlOutput('rgb')}>8 位 RGB</button>
              <button role="tab" aria-selected={controlOutput === 'traffic'} className={controlOutput === 'traffic' ? 'active' : ''} onClick={() => setControlOutput('traffic')}>Traffic light</button>
            </div>
            {controlOutput === 'rgb' ? (
            <div className="control-grid">
              <article className="control-card solid-card">
                <div className="card-heading"><div><span className="section-tag">SOLID COLOR</span><h2>纯色与闪烁</h2></div><div className="color-preview" style={{ background: color, boxShadow: `0 0 35px ${color}66` }} /></div>
                <div className="color-row"><input aria-label="灯光颜色" type="color" value={color} onChange={(e) => setColor(e.target.value)} /><div><small>当前颜色</small><strong>{color.toUpperCase()}</strong></div><div className="color-values">{Object.entries(parseColor(color)).map(([key, value]) => <span key={key}>{key.toUpperCase()} {value}</span>)}</div></div>
                <label><span>亮度 <b>{brightness}%</b></span><input type="range" min="0" max="100" value={brightness} onChange={(e) => setBrightness(Number(e.target.value))} /></label>
                <label><span>闪烁间隔 <b>{blinkMs === 0 ? '常亮' : `${blinkMs} ms`}</b></span><input type="range" min="0" max="2000" step="100" value={blinkMs} onChange={(e) => setBlinkMs(Number(e.target.value))} /></label>
                <button className="primary full" disabled={!connected || busy} onClick={solidCommand}>应用纯色</button>
              </article>

              <article className="control-card chase-card">
                <div className="card-heading"><div><span className="section-tag">RAINBOW CHASE</span><h2>彩虹跑马灯</h2></div><div className="rainbow-icon">✦</div></div>
                <div className="rainbow-strip"><i/><i/><i/><i/><i/><i/><i/><i/></div>
                <label><span>亮度 <b>{chaseBrightness}%</b></span><input type="range" min="0" max="100" value={chaseBrightness} onChange={(e) => setChaseBrightness(Number(e.target.value))} /></label>
                <label><span>移动步长 <b>{stepMs} ms</b></span><input type="range" min="20" max="1000" step="10" value={stepMs} onChange={(e) => setStepMs(Number(e.target.value))} /></label>
                <button className="primary full rainbow-button" disabled={!connected || busy} onClick={() => send({ cmd: 'chase', brightness: chaseBrightness, step_ms: stepMs })}>启动跑马灯</button>
              </article>

              <article className="control-card flow-card">
                <div className="card-heading"><div><span className="section-tag">SYNCHRONIZED FLOW</span><h2>流光模式</h2></div><div className="flow-icon">◉</div></div>
                <div className="flow-strip"><i/><i/><i/><i/><i/><i/><i/><i/></div>
                <p className="mode-description">所有灯保持相同颜色，并同步缓慢渐变全部色相，避免混光后变白。</p>
                <label><span>亮度 <b>{flowBrightness}%</b></span><input type="range" min="0" max="100" value={flowBrightness} onChange={(e) => setFlowBrightness(Number(e.target.value))} /></label>
                <label><span>渐变速度 <b>{flowSpeed}%</b></span><input type="range" min="1" max="100" value={flowSpeed} onChange={(e) => setFlowSpeed(Number(e.target.value))} /></label>
                <button className="primary full flow-button" disabled={!connected || busy} onClick={() => send({ cmd: 'flow', brightness: flowBrightness, speed: flowSpeed })}>启动流光</button>
              </article>

              <article className="control-card quick-card">
                <div><span className="section-tag">QUICK ACTIONS</span><h2>快捷操作</h2></div>
                <div className="quick-actions"><button disabled={!connected || busy} onClick={() => send({ cmd: 'off' })}><span className="power">○</span><strong>关闭灯光</strong><small>{'{"cmd":"off"}'}</small></button><button disabled={!connected || busy} onClick={() => send({ cmd: 'solid', r: 0, g: 255, b: 90, brightness: 35, blink_ms: 0 })}><span>●</span><strong>测试绿灯</strong><small>固件支持的 solid 指令</small></button></div>
              </article>

            </div>
            ) : (
              <div className="control-grid traffic-grid">
                <article className={`control-card traffic-card effect-${trafficEffect}`}>
                  <div className="card-heading"><div><span className="section-tag">TRAFFIC LIGHT</span><h2>红黄绿交通灯</h2></div><small>可同时选择多个灯</small></div>
                  <div className="traffic-light-picker">
                    {(['RED', 'YELLOW', 'GREEN'] as TrafficLight[]).map((light) => <button key={light} className={`${light.toLowerCase()} ${trafficLights.includes(light) ? 'active' : ''}`} aria-pressed={trafficLights.includes(light)} onClick={() => toggleTrafficLight(light)}><i /><strong>{{ RED: '红灯', YELLOW: '黄灯', GREEN: '绿灯' }[light]}</strong><small>{light}</small></button>)}
                  </div>
                  <div className="traffic-effect-tabs" role="group" aria-label="交通灯效果">
                    {([['steady', '常亮'], ['blink', '闪烁'], ['breathe', '呼吸']] as [TrafficEffect, string][]).map(([effect, label]) => <button key={effect} className={trafficEffect === effect ? 'active' : ''} aria-pressed={trafficEffect === effect} onClick={() => setTrafficEffect(effect)}>{label}</button>)}
                  </div>
                  {trafficEffect === 'blink' && <label><span>闪烁间隔 <b>{trafficBlinkMs} ms</b></span><input type="range" min="100" max="2000" step="100" value={trafficBlinkMs} onChange={(event) => setTrafficBlinkMs(Number(event.target.value))} /></label>}
                  {trafficEffect === 'breathe' && <label><span>呼吸周期 <b>{(trafficBreathePeriodMs / 1000).toFixed(1)} 秒</b></span><input type="range" min="400" max="6000" step="100" value={trafficBreathePeriodMs} onChange={(event) => setTrafficBreathePeriodMs(Number(event.target.value))} /></label>}
                  <div className="traffic-actions"><button className="ghost" disabled={!connected || busy} onClick={() => send({ output: 'TRAFFIC_LIGHT', light: [] })}>全部关闭</button><button className="primary" disabled={!connected || busy} onClick={sendTrafficLights}>应用交通灯</button></div>
                </article>
              </div>
            )}

            <article className="control-card custom-card control-raw-card">
              <div className="card-heading"><div><span className="section-tag">RAW COMMAND</span><h2>自定义 JSON 指令</h2></div><span className={`validity ${jsonState.valid ? 'valid' : ''}`}>{jsonState.message}</span></div>
              <textarea spellCheck={false} value={customJson} onChange={(e) => setCustomJson(e.target.value)} />
              <div className="editor-footer"><span className={jsonState.bytes > MAX_COMMAND_BYTES ? 'over' : ''}>{jsonState.bytes} / {MAX_COMMAND_BYTES} bytes</span><button className="primary" disabled={!connected || busy || !jsonState.valid} onClick={() => send(customJson)}>发送指令 <span>⌁</span></button></div>
            </article>

            <article className="history-card">
              <div className="card-heading"><div><span className="section-tag">COMMAND LOG</span><h2>最近指令</h2></div>{logs.length > 0 && <button className="ghost" onClick={() => setLogs([])}>清空</button>}</div>
              {logs.length === 0 ? <div className="empty-log">发送指令后，设备响应会显示在这里</div> : <div className="log-list">{logs.map((log, index) => <div className="log-row" key={`${log.time}-${index}`}><time>{log.time}</time><code>{log.command}</code><span className={log.ok ? 'log-ok' : 'log-error'}>{log.response}</span></div>)}</div>}
            </article>
          </section>
        ) : (
          <section className="codex-page">
            <div className="codex-hero">
              <div>
                <span className="section-tag">CODEX AUTOMATION</span>
                <h2>让任务状态变成桌面灯光</h2>
                <p>通过 Codex 生命周期 Hooks 接收任务事件，再把对应 JSON 指令发送给已连接的 ESP 灯光设备。</p>
              </div>
              <div className={`codex-live-state state-${codexState}`}>
                <span className="state-light" />
                <div><small>当前状态</small><strong>{codexMapping[codexState].label}</strong><em>{lastCodexEvent}</em></div>
              </div>
            </div>

            <div className="integration-card">
              <div className="integration-main">
                <span className={`integration-icon ${integration?.installed ? 'ready' : ''}`}><Icon name="codex" /></span>
                <div><strong>Codex Hooks 集成</strong><p>{integration?.installed ? 'Hooks 已配置，等待 Codex 生命周期事件' : '安装 Hooks 后才能自动检测任务开始、完成和会话关闭'}</p><code>配置：{integration?.path || '~/.codex/hooks.json'} · 日志：{integration?.logPath || '~/.codex/ble-light-desktop/hook.log'}</code></div>
              </div>
              <div className="integration-actions">
                <label className="switch-label"><span>自动发送灯光</span><input type="checkbox" checked={automationEnabled} onChange={(event) => setAutomationEnabled(event.target.checked)} /><i /></label>
                <button className={integration?.installed ? 'ghost' : 'primary'} disabled={busy || !integration} onClick={toggleCodexIntegration}>{integration?.installed ? '卸载集成' : '安装集成'}</button>
              </div>
            </div>

            {!connected && <div className="offline-banner"><span>Hooks 可以继续记录状态，但发送灯光前需要连接 ESP 设备</span><button onClick={() => setPage('devices')}>连接设备 →</button></div>}

            <div className="mapping-heading"><div><span className="section-tag">STATUS MAPPING</span><h2>状态灯光映射</h2></div><div className="mapping-presets"><span>快速设置</span><button className="ghost" onClick={() => setCodexMapping(DEFAULT_CODEX_MAPPING)}>恢复 8 位 RGB 默认</button><button className="ghost" onClick={() => setCodexMapping(TRAFFIC_CODEX_MAPPING)}>恢复 Traffic light 默认</button><button className="ghost" onClick={() => setCodexMapping(ALL_CODEX_MAPPING)}>合并默认</button></div></div>
            <div className="mapping-grid">
              {CODEX_STATES.map((state) => {
                const mapping = codexMapping[state]
                const valid = commandIsValid(mapping.command)
                return <article className={`mapping-card mapping-${state}`} key={state}>
                  <div className="mapping-title"><span className="mapping-light" /><div><strong>{mapping.label}</strong><small>{mapping.description}</small></div><code>{state.toUpperCase()}</code></div>
                  <textarea aria-label={`${mapping.label}指令`} spellCheck={false} value={mapping.command} onChange={(event) => updateCodexCommand(state, event.target.value)} />
                  <div className="mapping-footer"><span className={valid ? 'valid-command' : 'invalid-command'}>{valid ? `${encoder.encode(mapping.command).byteLength} bytes · 有效` : 'JSON 或指令无效'}</span><button className="ghost" disabled={!connected || busy || !valid} onClick={() => send(mapping.command)}>测试</button></div>
                </article>
              })}
            </div>

            <article className="detection-card">
              <div><span className="section-tag">EVENT DETECTION</span><h2>状态判断规则</h2><p>状态由 Codex 生命周期事件决定：任务提交后进入进行中；工具执行期间为等待中；PermissionRequest 为待确认；工具失败为警告；明确失败且无法继续时为已阻塞；正常完成短暂提示后自动回到空闲。</p></div>
              <div className="detection-note"><strong>关闭状态说明</strong><span>正常退出、归档或结束会话会触发熄灯；Codex 被强制终止时无法保证收到事件。</span></div>
            </article>
          </section>
        )}
      </main>
    </div>
  )
}
