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

interface CodexIntegrationApi {
  getStatus(): Promise<{ installed: boolean; upgraded?: boolean; path: string; logPath: string }>
  getLastState(): Promise<CodexHookStatus | null>
  setInstalled(installed: boolean): Promise<{ installed: boolean; path: string; logPath: string }>
  configure(settings: {
    enabled: boolean
    mapping: Record<string, { command: string }>
    lastCommand: string | null
    lastCommandOwner: { owner: 'manual' | 'codex'; codexState?: CodexHookStatus['kind'] } | null
  }): Promise<{ ok: boolean }>
  onStatus(listener: (status: CodexHookStatus) => void): () => void
}

interface Window { codexIntegration: CodexIntegrationApi }
