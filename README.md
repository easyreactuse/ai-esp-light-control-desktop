# ESP Light Control 桌面端

基于 Electron、React 和 TypeScript 的跨平台 BLE 控制程序，对应相邻 `esp32s3_rgb_flow` 固件。主要用于监听 Codex 任务状态，并将状态转换为 BLE 灯光指令。

## 功能

- 扫描支持指定 Service UUID 的 BLE 设备，选择、绑定、自动重连和解绑
- 启动后自动连接仍有系统授权的上次绑定设备，并恢复最后一次成功的灯光指令（包括关灯）；授权失效时提示点击重新连接
- 纯色、亮度、闪烁间隔控制
- 彩虹跑马灯亮度和移动速度控制
- 流光模式亮度和渐变速度控制（所有灯珠始终同色）
- 关闭灯光和固件支持的纯色快捷测试
- 校验并发送不超过 255 字节的自定义 JSON 指令
- 订阅 Notify，并在超时后 Read 读取固件执行结果
- 通过 Codex 生命周期 Hooks 检测任务运行、完成和会话关闭
- 为运行中、完成、闲置、错误、关闭五种状态配置独立 JSON 灯光指令
- Codex 联动和 BLE 下发由 Electron 后台进程负责；关闭控制窗口后联动继续工作，重新打开窗口不会重放旧状态

## Codex 联动

1. 运行应用并在“设备管理”中连接 ESP 设备。
2. 打开“Codex 联动”，点击“安装集成”。应用会把自身 Hook 合并到 `~/.codex/hooks.json`，不会删除已有 Hooks。
   也可以在项目目录运行 `npm run hooks:install`，适合修复或重新安装 Hook。
3. 在 Codex 中使用 `/hooks` 检查并信任新增的 Hooks。
4. Hook 程序把状态持久化到 `~/.codex/ble-light-desktop/state.json`；桌面应用监听该文件，并通过 BLE 下发相应指令。Hook 触发日志位于同目录的 `hook.log`。

默认映射：

- 运行中：所有灯珠同色渐变的流光模式
- 完成：绿色常亮
- 闲置：完成后 5 分钟没有新 Hook 事件，50% 白色常亮
- 需要处理：红色闪烁
- Codex 会话关闭：熄灯

状态判断采用事件驱动：`UserPromptSubmit`、`PreToolUse` 和 `PostToolUse` 表示运行中；单纯打开或恢复 Codex 的 `SessionStart` 表示闲置，而上下文压缩期间的 `SessionStart(source: compact)` 仍表示运行中，`Stop` / `SubagentStop` 表示完成。完成或运行状态连续 5 分钟没有任何新 Hook 事件会转为闲置，避免异常退出留下旧的“运行中”状态；任意新事件都会取消等待。`PermissionRequest` 表示需要处理。应用不再分析最终回复文本，因此问号、“错误”或 `failed` 等词不会造成误判。正常退出、归档或结束会话可以触发熄灯；进程被操作系统强制结束时，Hook 可能来不及执行。

升级到 V5 后，Hook 会在首个新事件到来时忽略旧版根据回复文本生成的派生状态，避免历史误判让多会话聚合状态一直保持红灯。这个迁移只重置灯光状态缓存，不会删除 Codex 对话。

V7 起，已经不在状态表中的历史任务所发出的 `SessionEnd` 只会写入日志，不会再把当前聚合状态误判为“Codex 已关闭”。

## 开发运行

要求 Node.js 20 或更高版本，并打开电脑蓝牙。

```bash
npm install
npm run dev
```

应用首次访问蓝牙时，macOS/Windows/Linux 可能弹出系统授权。Linux 还需要 BlueZ 和可用的 D-Bus 蓝牙服务。

## 构建

```bash
npm run build       # 检查 TypeScript 并构建前端
npm run desktop     # 构建后直接启动桌面应用
npm run dist        # 生成当前系统的安装包
```

安装包输出在 `release/`。跨系统发行通常应在对应系统或 CI 中分别执行 `npm run dist`，macOS 和 Windows 正式分发还需要配置代码签名。

## 固件协议

- Service UUID：`7b9a0001-6d4f-4f4b-9f2a-1c5e7a3d1000`
- Characteristic UUID：`7b9a0002-6d4f-4f4b-9f2a-1c5e7a3d1000`
- 格式：UTF-8 JSON，最大 255 字节

更完整的协议定义见 [`../esp32s3_rgb_flow/BLE_COMMANDS.md`](../esp32s3_rgb_flow/BLE_COMMANDS.md)。
