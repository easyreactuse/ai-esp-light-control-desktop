export const SERVICE_UUID = '7b9a0001-6d4f-4f4b-9f2a-1c5e7a3d1000'
export const CHARACTERISTIC_UUID = '7b9a0002-6d4f-4f4b-9f2a-1c5e7a3d1000'
export const MAX_COMMAND_BYTES = 255

export type ConnectionInfo = { id: string; name: string }
export type ConnectionListener = (connected: boolean, device: ConnectionInfo | null) => void

class EspBluetoothClient {
  private listeners = new Set<ConnectionListener>()
  private connected = false
  private device: ConnectionInfo | null = null
  private commandQueue: Promise<void> = Promise.resolve()

  constructor() {
    window.desktopBluetooth.onConnection(({ connected, device }) => {
      this.connected = connected
      this.device = device
      this.listeners.forEach((listener) => listener(connected, device))
    })
    window.desktopBluetooth.getState().then(({ connected, device }) => {
      this.connected = connected
      this.device = device
      this.listeners.forEach((listener) => listener(connected, device))
    }).catch(() => {})
  }

  onConnectionChange(listener: ConnectionListener) {
    this.listeners.add(listener)
    listener(this.connected, this.device)
    return () => { this.listeners.delete(listener) }
  }

  isConnected() {
    return this.connected
  }

  bind(preferredId?: string): Promise<ConnectionInfo> {
    return window.desktopBluetooth.bind(preferredId ?? null)
  }

  reconnect(deviceId: string): Promise<ConnectionInfo | null> {
    return window.desktopBluetooth.reconnect(deviceId)
  }

  async forget() {
    await window.desktopBluetooth.forget()
    this.connected = false
    this.device = null
    this.listeners.forEach((listener) => listener(false, null))
  }

  async send(command: unknown): Promise<string> {
    const task = this.commandQueue.then(async () => {
      const json = typeof command === 'string' ? command : JSON.stringify(command)
      const bytes = new TextEncoder().encode(json).byteLength
      if (bytes === 0 || bytes > MAX_COMMAND_BYTES) {
        throw new Error(`指令必须为 1–${MAX_COMMAND_BYTES} 字节，当前 ${bytes} 字节`)
      }
      return window.desktopBluetooth.send(json)
    })
    this.commandQueue = task.then(() => undefined, () => undefined)
    return task
  }
}

export const bluetoothClient = new EspBluetoothClient()
