export type LanguagePreference = 'system' | 'zh-CN' | 'en'
export type AppLocale = Exclude<LanguagePreference, 'system'>

export const LANGUAGE_STORAGE_KEY = 'ai-esp-light-control-language'

export const translations = {
  'zh-CN': {
    deviceManagement: '设备管理', lightControl: '灯光控制', codexAutomation: 'Codex 联动',
    deviceStatus: '设备状态', connected: '已连接', disconnected: '未连接', waitingForDevice: '等待设备',
    deviceConsole: '灯光控制台', codexStatusAutomation: 'Codex 状态联动',
    language: '语言', systemLanguage: '跟随系统', simplifiedChinese: '简体中文', english: 'English',
    bindDevice: '绑定你的 ESP 灯光设备', deviceId: '设备标识', deviceHelp: '打开设备电源并确认蓝牙广播已开启。应用只会显示支持 AI ESP LIGHT CONTROL 服务的设备。',
    openConsole: '进入控制台', replaceDevice: '更换设备', reconnect: '重新连接', scanAndBind: '扫描并绑定', unbind: '解除绑定',
    scanning: '正在扫描附近设备', replaceHelp: '当前绑定会保留到新设备连接成功后，再自动完成更换', selectHelp: '选择一个设备以完成绑定', cancel: '取消', discovering: '正在发现 AI ESP LIGHT CONTROL…', replace: '更换', bind: '绑定',
    powerOn: '打开设备', powerOnHelp: 'ESP 固件启动后应广播为 ESP-TRAFFIC-LIGHT。', selectAndBind: '选择并绑定', selectAndBindHelp: '首次连接时系统可能会请求蓝牙访问权限。', startControl: '开始控制', startControlHelp: '绑定信息保存在本机，可在下次启动时快速重连。',
    noConnectedDevice: '当前没有已连接的设备', goToDevices: '前往设备管理', outputType: '灯光输出类型', rgb8: '8 位 RGB', trafficLight: '交通灯',
    solidAndBlink: '纯色与闪烁', lightColor: '灯光颜色', currentColor: '当前颜色', brightness: '亮度', blinkInterval: '闪烁间隔', steady: '常亮', applySolid: '应用纯色',
    rainbowChase: '彩虹跑马灯', movementStep: '移动步长', startChase: '启动跑马灯', flowMode: '流光模式', flowHelp: '所有灯保持相同颜色，并同步缓慢渐变全部色相，避免混光后变白。', gradientSpeed: '渐变速度', startFlow: '启动流光',
    quickActions: '快捷操作', turnOff: '关闭灯光', testGreen: '测试绿灯', solidCommandHelp: '固件支持的 solid 指令',
    trafficTitle: '红黄绿交通灯', multiSelect: '可同时选择多个灯', redLight: '红灯', yellowLight: '黄灯', greenLight: '绿灯', trafficEffects: '交通灯效果', blink: '闪烁', breathe: '呼吸', breathePeriod: '呼吸周期', seconds: '秒', turnOffAll: '全部关闭', applyTraffic: '应用交通灯',
    customJson: '自定义 JSON 指令', sendCommand: '发送指令', recentCommands: '最近指令', clear: '清空', emptyLog: '发送指令后，设备响应会显示在这里',
    codexHero: '让任务状态变成桌面灯光', codexHeroHelp: '通过 Codex 生命周期 Hooks 接收任务事件，再把对应 JSON 指令发送给已连接的 ESP 灯光设备。', currentStatus: '当前状态', noCodexEvent: '尚未收到 Codex 事件',
    hooksIntegration: 'Codex Hooks 集成', hooksReady: 'Hooks 已配置，等待 Codex 生命周期事件', hooksNeeded: '安装 Hooks 后才能自动检测任务开始、完成和会话关闭', config: '配置', log: '日志', autoSend: '自动发送灯光', uninstall: '卸载集成', install: '安装集成',
    hooksOffline: 'Hooks 可以继续记录状态，但发送灯光前需要连接 ESP 设备', connectDevice: '连接设备', statusMapping: '状态灯光映射', presets: '快速设置', resetRgb: '恢复 8 位 RGB 默认', resetTraffic: '恢复交通灯默认', resetAll: '恢复合并默认', command: '指令', valid: '有效', invalidCommand: 'JSON 或指令无效', test: '测试',
    detectionRules: '状态判断规则', detectionHelp: '状态由 Codex 生命周期事件决定：任务提交后进入进行中；工具执行期间为等待中；PermissionRequest 为待确认；工具失败为警告；明确失败且无法继续时为已阻塞；正常完成短暂提示后自动回到空闲。', shutdownNote: '关闭状态说明', shutdownHelp: '正常退出、归档或结束会话会触发熄灯；Codex 被强制终止时无法保证收到事件。',
    stateIdle: '空闲', stateRunning: '进行中', stateComplete: '已完成', stateWaiting: '等待中', stateConfirmation: '待确认', stateWarning: '警告', stateBlocked: '已阻塞', stateOff: 'Codex 已关闭',
    stateIdleDesc: '系统在线且当前没有任务', stateRunningDesc: '正在思考、写代码或修改文件', stateCompleteDesc: '双闪提示后自动回到空闲', stateWaitingDesc: '正在等待命令、接口或外部服务返回', stateConfirmationDesc: '需要用户输入、授权、选择或确认', stateWarningDesc: '出现异常，但任务仍可能继续', stateBlockedDesc: '任务出错且无法继续，需要人工处理', stateOffDesc: 'Codex 会话正常结束',
    syncBluetoothFailed: '同步蓝牙状态失败', syncCodexFailed: '同步 Codex 设置失败', hooksUpgraded: 'Codex 联动已升级为本地 Hook 程序；请在 Codex 中重新运行 /hooks 并信任新命令', connectedTo: '已连接', unbound: '已解除绑定', commandSucceeded: '指令执行成功', deviceReturned: '设备返回', hooksInstalled: 'Codex Hooks 已写入；请在 Codex 中使用 /hooks 检查并信任', hooksRemoved: '已移除本应用安装的 Codex Hooks', hooksConfigFailed: '配置 Codex Hooks 失败', selectionCancelled: '已取消选择设备',
    arrayObject: '数组中的每条指令都必须是对象', invalidLights: '交通灯指令需要有效的 light 数组', invalidBlink: 'blink_ms 需要是 0–60000 的整数', invalidEffect: 'effect 只能是 steady、blink 或 breathe', invalidPeriod: 'period_ms 需要是 400–20000 的整数', blinkNeedsInterval: 'blink 模式需要大于 0 的 blink_ms', invalidOutput: 'output 只能是 8_BIT_RGB 或 TRAFFIC_LIGHT', missingRgbCommand: 'RGB 指令需要字符串类型的 cmd 字段', byteLimit: '超过字节限制', emptyArray: '命令数组不能为空', simultaneous: '条指令将同时执行', commandValid: '指令格式正确', invalidJson: 'JSON 格式不正确', item: '第', itemSuffix: '条',
  },
  en: {
    deviceManagement: 'Devices', lightControl: 'Light Control', codexAutomation: 'Codex Automation',
    deviceStatus: 'Device status', connected: 'Connected', disconnected: 'Disconnected', waitingForDevice: 'Waiting for device',
    deviceConsole: 'Light Console', codexStatusAutomation: 'Codex Status Automation',
    language: 'Language', systemLanguage: 'System default', simplifiedChinese: '简体中文', english: 'English',
    bindDevice: 'Connect your ESP light', deviceId: 'Device ID', deviceHelp: 'Power on the device and make sure BLE advertising is enabled. Only devices supporting the AI ESP LIGHT CONTROL service are shown.',
    openConsole: 'Open console', replaceDevice: 'Replace device', reconnect: 'Reconnect', scanAndBind: 'Scan and connect', unbind: 'Forget device',
    scanning: 'Scanning nearby devices', replaceHelp: 'The current device remains saved until the replacement connects successfully.', selectHelp: 'Select a device to finish connecting.', cancel: 'Cancel', discovering: 'Discovering AI ESP LIGHT CONTROL…', replace: 'Replace', bind: 'Connect',
    powerOn: 'Power on', powerOnHelp: 'The ESP firmware should advertise as ESP-TRAFFIC-LIGHT.', selectAndBind: 'Select and connect', selectAndBindHelp: 'Your operating system may request Bluetooth access on first use.', startControl: 'Start controlling', startControlHelp: 'The saved device is stored locally for faster reconnection next time.',
    noConnectedDevice: 'No device is currently connected', goToDevices: 'Go to devices', outputType: 'Light output type', rgb8: '8-bit RGB', trafficLight: 'Traffic light',
    solidAndBlink: 'Solid color and blink', lightColor: 'Light color', currentColor: 'Current color', brightness: 'Brightness', blinkInterval: 'Blink interval', steady: 'Steady', applySolid: 'Apply solid color',
    rainbowChase: 'Rainbow chase', movementStep: 'Step interval', startChase: 'Start chase', flowMode: 'Flow mode', flowHelp: 'All LEDs keep the same color and smoothly move through the hue spectrum together, avoiding mixed white light.', gradientSpeed: 'Transition speed', startFlow: 'Start flow',
    quickActions: 'Quick actions', turnOff: 'Turn lights off', testGreen: 'Test green', solidCommandHelp: 'Firmware solid command',
    trafficTitle: 'Red, yellow, and green lights', multiSelect: 'Multiple lights can be selected', redLight: 'Red light', yellowLight: 'Yellow light', greenLight: 'Green light', trafficEffects: 'Traffic light effect', blink: 'Blink', breathe: 'Breathe', breathePeriod: 'Breathing period', seconds: 'sec', turnOffAll: 'Turn all off', applyTraffic: 'Apply traffic lights',
    customJson: 'Custom JSON command', sendCommand: 'Send command', recentCommands: 'Recent commands', clear: 'Clear', emptyLog: 'Device responses will appear here after you send a command.',
    codexHero: 'Turn task status into desktop light', codexHeroHelp: 'Receive task events through Codex lifecycle Hooks and send the matching JSON command to the connected ESP light.', currentStatus: 'Current status', noCodexEvent: 'No Codex event received yet',
    hooksIntegration: 'Codex Hooks integration', hooksReady: 'Hooks are configured and waiting for Codex lifecycle events.', hooksNeeded: 'Install Hooks to detect task start, completion, and session shutdown automatically.', config: 'Config', log: 'Log', autoSend: 'Send lights automatically', uninstall: 'Uninstall integration', install: 'Install integration',
    hooksOffline: 'Hooks can continue recording status, but an ESP device must be connected to send light commands.', connectDevice: 'Connect device', statusMapping: 'Status-to-light mapping', presets: 'Presets', resetRgb: 'Reset 8-bit RGB', resetTraffic: 'Reset traffic light', resetAll: 'Reset combined', command: 'command', valid: 'valid', invalidCommand: 'Invalid JSON or command', test: 'Test',
    detectionRules: 'Status detection rules', detectionHelp: 'Codex lifecycle events determine status: submitting a task starts running; tool execution may wait; PermissionRequest requires confirmation; tool failures trigger a warning; an unrecoverable failure is blocked; successful completion flashes briefly before returning to idle.', shutdownNote: 'Shutdown behavior', shutdownHelp: 'Normal exit, archive, or session end turns the light off. A forced Codex termination may not emit an event.',
    stateIdle: 'Idle', stateRunning: 'Running', stateComplete: 'Complete', stateWaiting: 'Waiting', stateConfirmation: 'Confirmation needed', stateWarning: 'Warning', stateBlocked: 'Blocked', stateOff: 'Codex closed',
    stateIdleDesc: 'Online with no active task', stateRunningDesc: 'Thinking, coding, or modifying files', stateCompleteDesc: 'Flash twice, then return to idle', stateWaitingDesc: 'Waiting for a command, API, or external service', stateConfirmationDesc: 'User input, permission, selection, or confirmation is needed', stateWarningDesc: 'An issue occurred, but work may continue', stateBlockedDesc: 'The task cannot continue without manual action', stateOffDesc: 'The Codex session ended normally',
    syncBluetoothFailed: 'Failed to sync Bluetooth state', syncCodexFailed: 'Failed to sync Codex settings', hooksUpgraded: 'Codex automation was upgraded to the local Hook program. Run /hooks in Codex again and trust the new commands.', connectedTo: 'Connected to', unbound: 'Device forgotten', commandSucceeded: 'Command completed successfully', deviceReturned: 'Device response', hooksInstalled: 'Codex Hooks were added. Use /hooks in Codex to review and trust them.', hooksRemoved: 'The Codex Hooks installed by this app were removed.', hooksConfigFailed: 'Failed to configure Codex Hooks', selectionCancelled: 'Device selection cancelled',
    arrayObject: 'Every command in an array must be an object', invalidLights: 'A traffic-light command requires a valid light array', invalidBlink: 'blink_ms must be an integer from 0 to 60000', invalidEffect: 'effect must be steady, blink, or breathe', invalidPeriod: 'period_ms must be an integer from 400 to 20000', blinkNeedsInterval: 'blink mode requires blink_ms greater than 0', invalidOutput: 'output must be 8_BIT_RGB or TRAFFIC_LIGHT', missingRgbCommand: 'An RGB command requires a string cmd field', byteLimit: 'Exceeds byte limit', emptyArray: 'The command array cannot be empty', simultaneous: 'commands will run simultaneously', commandValid: 'Command format is valid', invalidJson: 'Invalid JSON', item: 'Item', itemSuffix: '',
  },
} as const

export type TranslationKey = keyof typeof translations.en

export function resolveLocale(preference: LanguagePreference, systemLanguage = navigator.language): AppLocale {
  if (preference !== 'system') return preference
  return systemLanguage.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
}
