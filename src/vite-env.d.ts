/// <reference types="vite/client" />

interface BluetoothDeviceInfo {
  id: string
  name: string
}

interface DesktopBluetoothApi {
  bind(preferredId: string | null): Promise<{ id: string; name: string }>
  reconnect(id: string): Promise<{ id: string; name: string } | null>
  selectDevice(id: string): Promise<{ id: string; name: string }>
  cancelSelection(): Promise<void>
  send(command: string): Promise<string>
  forget(): Promise<void>
  getState(): Promise<{
    connected: boolean
    device: { id: string; name: string } | null
    savedDevice: { id: string; name: string } | null
  }>
  onDevices(listener: (devices: BluetoothDeviceInfo[]) => void): () => void
  onConnection(listener: (state: { connected: boolean; device: { id: string; name: string } | null }) => void): () => void
}

interface Window { desktopBluetooth: DesktopBluetoothApi }

type CodexHookStatus = {
  kind: 'idle' | 'running' | 'complete' | 'waiting' | 'confirmation' | 'warning' | 'blocked' | 'off'
  payload: Record<string, unknown>
  eventName?: string
  receivedAt: string
}

type HooksIntegrationStatus = {
  installed: boolean
  upgraded?: boolean
  path: string
  logPath: string
  antigravityInstalled?: boolean
  antigravityPath?: string
  claudeInstalled?: boolean
  claudePath?: string
}

interface CodexIntegrationApi {
  getStatus(): Promise<HooksIntegrationStatus>
  getLastState(): Promise<CodexHookStatus | null>
  setInstalled(installed: boolean): Promise<HooksIntegrationStatus>
  setAntigravityInstalled(installed: boolean): Promise<HooksIntegrationStatus>
  setClaudeInstalled(installed: boolean): Promise<HooksIntegrationStatus>
  configure(settings: {
    enabled: boolean
    syncStatusBar: boolean
    mapping: Record<string, { command: string }>
    lastCommand: string | null
    lastCommandOwner: { owner: 'manual' | 'codex'; codexState?: CodexHookStatus['kind'] } | null
  }): Promise<{ ok: boolean }>
  onStatus(listener: (status: CodexHookStatus) => void): () => void
}

interface Window { codexIntegration: CodexIntegrationApi }

type AppUpdateStatus = {
  status: 'idle' | 'checking' | 'available' | 'up-to-date' | 'downloading' | 'downloaded' | 'error' | 'unsupported'
  currentVersion: string
  version?: string
  releaseName?: string
  releaseNotes?: string
  releaseDate?: string
  percent?: number
  transferred?: number
  total?: number
  message?: string
}

type DesktopAppSettings = {
  launchAtLogin: boolean
  autoCheckUpdates: boolean
  launchAtLoginSupported: boolean
  version: string
  updateState: AppUpdateStatus
}

interface DesktopAppApi {
  getSettings(): Promise<DesktopAppSettings>
  updateSettings(settings: Partial<Pick<DesktopAppSettings, 'launchAtLogin' | 'autoCheckUpdates'>>): Promise<Pick<DesktopAppSettings, 'launchAtLogin' | 'autoCheckUpdates'>>
  checkForUpdates(): Promise<AppUpdateStatus>
  downloadUpdate(): Promise<AppUpdateStatus>
  installUpdate(): Promise<{ ok: boolean }>
  onUpdateStatus(listener: (status: AppUpdateStatus) => void): () => void
}

interface Window { desktopApp: DesktopAppApi }
