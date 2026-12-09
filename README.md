# AI ESP LIGHT CONTROL · Desktop

The cross-platform desktop app for AI ESP LIGHT CONTROL, built with Electron, React, and TypeScript. It manages and manually controls ESP BLE lights, and it can translate Codex, Antigravity, and Claude Code lifecycle events—running, complete, waiting for input, and more—into physical light signals.

Use it with the companion [ESP32-C3 Firmware](https://github.com/easyreactuse/ai-esp-light-control-firmware).

> [ESP32-C3 Firmware](https://github.com/easyreactuse/ai-esp-light-control-firmware) · [Complete BLE JSON protocol](https://github.com/easyreactuse/ai-esp-light-control-firmware/blob/main/BLE_COMMANDS.md)

## Features

- Scan, select, save, reconnect, replace, and forget BLE devices
- Restore the previously saved device and the last successful light command at startup
- Control solid color, brightness, blinking, rainbow chase, and synchronized color flow
- Validate and send custom JSON commands up to 255 bytes
- Subscribe to Notify and fall back to Read when a response times out
- Detect running, complete, idle, attention-needed, and inactive states through Codex, Antigravity, and Claude Code lifecycle Hooks and inactivity timing
- Configure an independent JSON light command for every lifecycle state
- Keep BLE delivery and Hook automation running in the Electron background process when the control window is closed
- Quick **Turn Off All Lights** action from the macOS Dock icon right-click menu and the system tray menu
- Automatically turn off all lights when the computer enters sleep, and reconnect on wake
- Start silently in the background without opening the main window when launched at login
- Simplified Chinese and English interface, following the operating-system language by default with an in-app override

## Screenshots

### Device management

Scan for an ESP light, save the preferred device, and reconnect automatically on the next launch.

![Device management screen](docs/screenshots/devices.png)

### Light control

Control the RGB board or select any combination of traffic lights, then choose steady, blink, or breathe effects and adjust brightness.

![Traffic-light control screen](docs/screenshots/light-control.png)

### Codex automation

Map Codex lifecycle states to independent light commands and monitor the current task status in real time.

![Codex status automation screen](docs/screenshots/codex-automation.png)

## Quick start

Requirements: Node.js 20 or later and an enabled Bluetooth adapter.

```bash
git clone https://github.com/easyreactuse/ai-esp-light-control-desktop.git
cd ai-esp-light-control-desktop
npm install
npm run dev
```

macOS, Windows, or Linux may request Bluetooth permission on first use. Linux also requires BlueZ and an available D-Bus Bluetooth service.

Before connecting, flash the [companion firmware](https://github.com/easyreactuse/ai-esp-light-control-firmware) to an ESP32-C3. Then open Devices in the app and connect to the device advertised as `ESP-TRAFFIC-LIGHT`.

## Language

The app supports:

- **System default**: the initial setting. Simplified Chinese is used when the operating-system language starts with `zh`; English is used for every other system language.
- **Simplified Chinese**: always use Simplified Chinese.
- **English**: always use English.

Choose the language from the selector in the app header. The preference is saved locally and restored on the next launch.

## Codex, Antigravity & Claude Code automation

1. Run the app and connect an ESP device.
2. Open **Codex Automation** and select **Install integration** on the **Codex Hooks integration** card (`~/.codex/hooks.json`), the **Antigravity Hooks integration** card (`~/.gemini/config/hooks.json`), or the **Claude Code Hooks integration** card (`~/.claude/settings.json`, or `$CLAUDE_CONFIG_DIR/settings.json` when set). All integrations preserve existing Hooks and settings.
3. Alternatively, run `npm run hooks:install` in the project directory to install or repair the Codex, Antigravity, and Claude Code integrations.
4. For Codex, run `/hooks` in Codex to review and trust the new commands. Antigravity discovers `~/.gemini/config/hooks.json` automatically. For Claude Code, restart running sessions (or open `/hooks` to review the change) so the new Hooks are loaded.

The Claude Code integration registers `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`, `Stop`, and `SessionEnd`. `SubagentStop` is intentionally not registered because subagents share the parent session ID and would mark the main task complete while it is still running. The hook always returns an empty JSON object, so it never approves, denies, or blocks Claude Code tool calls.

Hook state is stored in `~/.codex/ble-light-desktop/state.json`, and `hook.log` is written in the same directory. This legacy data path remains unchanged so existing installations keep their settings after the product rename.

The state file is a transport between short-lived Hook processes and the desktop app, not session history. Each desktop app launch clears tracked tasks and starts from the inactive default state.

Desktop releases stay in draft while GitHub Actions uploads every platform package and update metadata file. The release is published only after all package jobs succeed, so installed apps never discover a partially uploaded release. If a legacy or manually published release is temporarily missing its platform metadata, update checks report no update instead of showing a transient error. GitHub release notes are converted from feed HTML to readable plain text before display.

`release-notes.txt` is embedded into each platform update metadata file so clients upgrading from versions without HTML conversion also receive readable plain-text notes. Update this file before tagging each release.

Default status mapping:

| Codex state | Default light behavior |
|---|---|
| Running | Synchronized RGB color flow |
| Complete | Steady green after a brief double flash |
| Idle | Lights off, or steady green with the traffic-light preset |
| Confirmation needed | Yellow breathing or blinking |
| Warning | Fast yellow or amber blink |
| Blocked | Steady red |
| Inactive (five minutes after idle) | Lights off |

Status detection is event-driven. `UserPromptSubmit`, `PreInvocation`, `PreToolUse`, and `PostToolUse` indicate active work (`PreToolUse` enters waiting, and `PostToolUse` with an error triggers warning). A normal `SessionStart` is idle, while `SessionStart(source: compact)` remains active during context compaction. `Stop` and `SubagentStop` indicate completion (or blocked when terminated with an error). `PermissionRequest` requires confirmation. Completed state returns to idle after its brief notification; running state also falls back to idle after five minutes with no new Hook event. Five more minutes without activity changes idle to inactive, and any new event cancels that timer.

The app does not inspect final response text, so words such as “error,” `failed`, or a question mark do not cause false state changes. Normal exit, archive, or session end can turn the lights off. A process forcibly terminated by the operating system may not emit a final Hook event.

Upgrade compatibility: on the first new event, current Hooks remove legacy derived states that were based on response text without deleting Codex conversations. Legacy `SessionEnd` events are still handled safely by the local hook program, but new installations no longer register that event as a desktop-close signal.

## Development and builds

```bash
npm run dev            # Start Vite and Electron in development mode
npm test               # Run Electron background-logic tests
npm run build          # Type-check and build the renderer
npm run desktop        # Build and launch the desktop app
npm run dist           # Package the app for the current operating system
npm run dist:mac       # Build ad-hoc signed macOS DMG and ZIP packages
npm run dist:win       # Build a Windows NSIS installer
npm run dist:linux     # Build Linux AppImage and DEB packages
npm run hooks:install  # Install or repair Codex, Antigravity, and Claude Code Hooks integrations
```

Installers are written to `release/`. Build each operating-system package on its corresponding platform or CI runner. macOS development packages use an ad-hoc signature with a stable designated requirement so updates remain compatible between releases. Apple Developer ID signing is still recommended for trusted public distribution.

## Automated packages

Every push to `main` starts the **Package desktop apps** GitHub Actions workflow. It runs the tests and renderer build first, then packages the app independently on GitHub-hosted macOS, Windows, and Linux runners. Successful runs provide DMG/ZIP, EXE, AppImage, and DEB downloads under the workflow run's **Artifacts** section. Artifacts are retained for 14 days. The workflow can also be started manually from the Actions tab.

CI packages are development builds. macOS packages use a stable ad-hoc signature: users must approve the first installation manually, but subsequent builds can update in place. This does not provide the publisher identity or notarization guarantees of Apple Developer ID signing. Windows packages remain unsigned unless a trusted code-signing certificate is configured.

## Firmware protocol

| Item | Value |
|---|---|
| Advertised name | `ESP-TRAFFIC-LIGHT` |
| Service UUID | `7b9a0001-6d4f-4f4b-9f2a-1c5e7a3d1000` |
| Characteristic UUID | `7b9a0002-6d4f-4f4b-9f2a-1c5e7a3d1000` |
| Payload | UTF-8 JSON, up to 255 bytes |

See the Firmware repository's [BLE_COMMANDS.md](https://github.com/easyreactuse/ai-esp-light-control-firmware/blob/main/BLE_COMMANDS.md) for the complete protocol, parameter ranges, and response format.

## Project relationship

| Project | Purpose |
|---|---|
| [**AI ESP LIGHT CONTROL · Firmware**](https://github.com/easyreactuse/ai-esp-light-control-firmware) | ESP32-C3 firmware that drives the RGB board and traffic lights and implements the BLE JSON protocol |
| **AI ESP LIGHT CONTROL · Desktop** (this repository) | BLE device management, manual controls, and Codex / Antigravity / Claude Code Hooks automation |
