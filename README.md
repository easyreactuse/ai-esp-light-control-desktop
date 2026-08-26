# AI ESP LIGHT CONTROL · Desktop

AI ESP LIGHT CONTROL 的跨平台桌面端，基于 Electron、React 和 TypeScript。它既可以管理和手动控制 ESP BLE 灯光设备，也可以监听 Codex 生命周期事件，把 AI 编程任务的运行、完成、等待处理等状态转换为实体灯光提示。

本项目与配套的 [ESP32-C3 Firmware](https://github.com/easyreactuse/esp32s3_rgb_flow) 共同使用。

> [ESP32-C3 Firmware](https://github.com/easyreactuse/esp32s3_rgb_flow) · [完整 BLE JSON 协议](https://github.com/easyreactuse/esp32s3_rgb_flow/blob/main/BLE_COMMANDS.md)

## 功能

- 扫描、选择、绑定、自动重连和解绑 BLE 设备
- 启动后恢复上次绑定设备及最后一次成功的灯光指令
- 控制纯色、亮度、闪烁、彩虹跑马灯和同色渐变流光
- 校验并发送不超过 255 字节的自定义 JSON 指令
- 订阅 Notify，并在超时后 Read 读取固件执行结果
- 通过 Codex Hooks 检测任务运行、完成、闲置、需要处理和会话关闭
- 为每种 Codex 状态配置独立的 JSON 灯光指令
- Electron 后台持续负责 Codex 联动与 BLE 下发，关闭控制窗口也不中断

## 快速开始

要求 Node.js 20 或更高版本，并打开电脑蓝牙。

```bash
git clone https://github.com/easyreactuse/ble-light-desktop.git
cd ble-light-desktop
npm install
npm run dev
```

应用首次访问蓝牙时，macOS、Windows 或 Linux 可能弹出系统授权。Linux 还需要 BlueZ 和可用的 D-Bus 蓝牙服务。

开始前，需要先将 [配套固件](https://github.com/easyreactuse/esp32s3_rgb_flow) 烧录到 ESP32-C3，然后在应用的“设备管理”中连接广播名为 `ESP-TRAFFIC-LIGHT` 的设备。

## Codex 联动

1. 运行应用并连接 ESP 设备。
2. 打开“Codex 联动”，点击“安装集成”。应用会把自身 Hook 合并到 `~/.codex/hooks.json`，不会删除已有 Hooks。
3. 也可以在项目目录运行 `npm run hooks:install`，用于修复或重新安装 Hook。
4. 在 Codex 中使用 `/hooks` 检查并信任新增的 Hooks。

Hook 状态持久化在 `~/.codex/ble-light-desktop/state.json`，日志位于同目录的 `hook.log`。该路径为兼容已有安装而保留，不受项目展示名称变化影响。

默认映射：

| Codex 状态 | 默认灯光 |
|---|---|
| 运行中 | 所有灯珠同色渐变流光 |
| 完成 | 绿色常亮 |
| 闲置 | 熄灯 |
| 需要处理 | 红色闪烁 |
| 会话关闭 | 熄灯 |

状态采用事件驱动判断：`UserPromptSubmit`、`PreToolUse` 和 `PostToolUse` 表示运行中；普通 `SessionStart` 表示闲置，而上下文压缩期间的 `SessionStart(source: compact)` 仍表示运行中；`Stop` / `SubagentStop` 表示完成；`PermissionRequest` 表示需要处理。完成或运行状态连续 5 分钟没有新 Hook 事件会转为闲置，任意新事件都会取消等待。

应用不分析最终回复文本，因此问号、“错误”或 `failed` 等词不会造成误判。正常退出、归档或结束会话可以触发熄灯；进程被操作系统强制结束时，Hook 可能来不及执行。

升级兼容：新 Hook 会在首个事件到来时清理旧版基于回复文本生成的派生状态，但不会删除 Codex 对话；已经不在状态表中的历史任务所发出的 `SessionEnd` 只记录日志，不会覆盖当前聚合状态。

## 开发与构建

```bash
npm run dev            # 启动 Vite 与 Electron 开发环境
npm test               # 运行 Electron 后台逻辑测试
npm run build          # TypeScript 检查并构建前端
npm run desktop        # 构建后启动桌面应用
npm run dist           # 生成当前系统的安装包
npm run hooks:install  # 安装或修复 Codex Hooks
```

安装包输出在 `release/`。跨系统发行通常应在对应系统或 CI 中分别执行 `npm run dist`；macOS 和 Windows 正式分发还需要配置代码签名。

## 固件协议

| 项目 | 值 |
|---|---|
| 广播名称 | `ESP-TRAFFIC-LIGHT` |
| Service UUID | `7b9a0001-6d4f-4f4b-9f2a-1c5e7a3d1000` |
| Characteristic UUID | `7b9a0002-6d4f-4f4b-9f2a-1c5e7a3d1000` |
| 数据格式 | UTF-8 JSON，最大 255 字节 |

完整协议、参数范围和返回格式见 Firmware 仓库的 [BLE_COMMANDS.md](https://github.com/easyreactuse/esp32s3_rgb_flow/blob/main/BLE_COMMANDS.md)。

## 项目关系

| 项目 | 用途 |
|---|---|
| [**AI ESP LIGHT CONTROL · Firmware**](https://github.com/easyreactuse/esp32s3_rgb_flow) | ESP32-C3 固件，驱动 RGB 灯板和交通灯并提供 BLE JSON 协议 |
| **AI ESP LIGHT CONTROL · Desktop**（本仓库） | BLE 设备管理、手动控制和 Codex Hooks 联动 |
