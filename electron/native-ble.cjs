const nobleLibrary = require('@stoprocent/noble')

const SERVICE_UUID = '7b9a00016d4f4f4b9f2a1c5e7a3d1000'
const CHARACTERISTIC_UUID = '7b9a00026d4f4f4b9f2a1c5e7a3d1000'
const AUTO_CONNECT_TIMEOUT_MS = 12_000
const QUIT_STEP_TIMEOUT_MS = 800
const RESUME_DISCONNECT_TIMEOUT_MS = 1_500
const OFF_COMMAND = Buffer.from('{"cmd":"off"}', 'utf8')

function asError(error, fallback) {
  return error instanceof Error ? error : new Error(error ? String(error) : fallback)
}

function settleWithin(promise, timeoutMs) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs)
    Promise.resolve(promise).catch(() => {}).finally(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

class NativeBleController {
  constructor({ sendDevices, sendConnection, persistDevice, clearSavedDevice }) {
    this.sendDevices = sendDevices
    this.sendConnection = sendConnection
    this.persistDevice = persistDevice
    this.clearSavedDevice = clearSavedDevice
    this.devices = new Map()
    this.peripheral = null
    this.characteristic = null
    this.connectedInfo = null
    this.desiredDeviceId = null
    this.selection = null
    this.autoWaiter = null
    this.scanning = false
    this.connectingId = null
    this.responseWaiter = null
    this.shuttingDown = false
    this.connectionGeneration = 0
    // A disconnect emitted around a system sleep is not always a clean BLE
    // disconnect. Keep this separate from connectedInfo so reconnect() knows
    // when it must not reuse CoreBluetooth's previous central manager.
    this.adapterNeedsRecovery = false
    this.noble = nobleLibrary.withBindings()

    this.onNobleStateChange = (state) => {
      if (state !== 'poweredOn') return
      if (this.selection || this.autoWaiter) this.startScanning().catch(() => {})
    }
    this.onNobleDiscover = (peripheral) => this.handleDiscover(peripheral)
    this.onNobleScanStop = () => { this.scanning = false }
    this.attachNobleListeners()
  }

  attachNobleListeners() {
    this.noble.on('stateChange', this.onNobleStateChange)
    this.noble.on('discover', this.onNobleDiscover)
    this.noble.on('scanStop', this.onNobleScanStop)
  }

  detachNobleListeners(noble = this.noble) {
    noble.removeListener('stateChange', this.onNobleStateChange)
    noble.removeListener('discover', this.onNobleDiscover)
    noble.removeListener('scanStop', this.onNobleScanStop)
  }

  rebuildNobleAdapter() {
    const previous = this.noble
    this.detachNobleListeners(previous)
    try { previous.stopScanning() } catch { /* The old manager may already be unavailable. */ }
    try { previous.stop() } catch { /* stop() is best-effort during wake recovery. */ }

    this.scanning = false
    this.noble = nobleLibrary.withBindings()
    this.attachNobleListeners()
    this.adapterNeedsRecovery = false
  }

  infoFor(peripheral) {
    return {
      id: peripheral.id,
      name: peripheral.advertisement?.localName || 'ESP RGB Light',
    }
  }

  state() {
    return { connected: Boolean(this.connectedInfo), device: this.connectedInfo }
  }

  async beginSelection(preferredId = null) {
    if (this.selection) throw new Error('正在扫描设备，请先完成或取消当前选择')
    this.devices.clear()
    this.sendDevices([])
    this.desiredDeviceId = preferredId || null
    return new Promise((resolve, reject) => {
      this.selection = { resolve, reject }
      this.startScanning().catch((error) => this.finishSelection(asError(error, '无法开始扫描')))
    })
  }

  async selectDevice(id) {
    const peripheral = this.devices.get(id)
    if (!peripheral) throw new Error('设备已离开扫描范围，请重新扫描')
    this.desiredDeviceId = id
    try {
      const info = await this.connect(peripheral)
      this.finishSelection(null, info)
      return info
    } catch (error) {
      this.finishSelection(asError(error, '连接失败'))
      throw error
    }
  }

  cancelSelection({ silent = false } = {}) {
    if (silent) {
      this.selection = null
      this.desiredDeviceId = null
      this.stopScanning()
      return
    }
    this.finishSelection(new Error('已取消选择设备'))
    this.desiredDeviceId = null
    this.stopScanning()
  }

  finishSelection(error, info) {
    const selection = this.selection
    this.selection = null
    if (!selection) return
    if (error) selection.reject(error)
    else selection.resolve(info)
  }

  async reconnect(id) {
    if (!id) return null
    this.desiredDeviceId = id
    // Do this before looking at connectedInfo: after a sleep, CoreBluetooth
    // can report a stale peripheral as connected although its GATT session is
    // already unusable.
    if (this.adapterNeedsRecovery) this.rebuildNobleAdapter()
    if (this.connectedInfo?.id === id) return this.connectedInfo
    return new Promise((resolve, reject) => {
      if (this.autoWaiter) {
        clearTimeout(this.autoWaiter.timeout)
        this.autoWaiter.resolve(null)
      }
      const timeout = setTimeout(() => {
        if (this.autoWaiter?.resolve === resolve) this.autoWaiter = null
        this.stopScanning()
        resolve(null)
      }, AUTO_CONNECT_TIMEOUT_MS)
      this.autoWaiter = { resolve, timeout }
      this.startScanning().catch((error) => {
        if (this.autoWaiter?.resolve === resolve) this.autoWaiter = null
        clearTimeout(timeout)
        reject(asError(error, '无法开始自动连接'))
      })
    })
  }

  async startScanning() {
    const state = this.noble.state || this.noble._state
    if (state !== 'poweredOn') {
      if (state === 'unauthorized') throw new Error('未获得蓝牙权限，请在系统设置中允许 ESP Light Control 使用蓝牙')
      if (state === 'poweredOff') throw new Error('蓝牙已关闭')
      return
    }
    if (this.scanning) return
    await this.noble.startScanningAsync([SERVICE_UUID], false)
    this.scanning = true
  }

  stopScanning() {
    if (!this.scanning) return
    this.scanning = false
    // Do not wait for CoreBluetooth's scan-stop callback. It may never arrive
    // while macOS is closing the app, which would leave the native manager alive.
    try { this.noble.stopScanning() } catch { /* The adapter may already be stopped. */ }
  }

  handleDiscover(peripheral) {
    this.devices.set(peripheral.id, peripheral)
    this.sendDevices([...this.devices.values()].map((device) => this.infoFor(device)))
    if (this.desiredDeviceId === peripheral.id && this.connectingId !== peripheral.id && !this.connectedInfo) {
      this.connect(peripheral).catch(() => {})
    }
  }

  async connect(peripheral) {
    if (this.connectedInfo?.id === peripheral.id) return this.connectedInfo
    if (this.connectingId) throw new Error('正在连接设备')
    const generation = this.connectionGeneration
    this.connectingId = peripheral.id
    try {
      this.stopScanning()
      if (this.peripheral && this.peripheral.id !== peripheral.id && this.peripheral.state === 'connected') {
        await this.peripheral.disconnectAsync().catch(() => {})
      }
      await peripheral.connectAsync()
      if (generation !== this.connectionGeneration || this.shuttingDown) throw new Error('连接已取消')
      const { characteristics } = await peripheral.discoverSomeServicesAndCharacteristicsAsync([SERVICE_UUID], [CHARACTERISTIC_UUID])
      if (generation !== this.connectionGeneration || this.shuttingDown) throw new Error('连接已取消')
      const characteristic = characteristics.find((item) => item.uuid === CHARACTERISTIC_UUID)
      if (!characteristic) throw new Error('未找到 ESP Light 控制特征')

      characteristic.on('data', (data) => {
        const resolve = this.responseWaiter
        this.responseWaiter = null
        if (resolve) resolve(data.toString('utf8'))
      })
      await characteristic.subscribeAsync()
      peripheral.once('disconnect', () => this.handleDisconnect(peripheral))

      this.peripheral = peripheral
      this.characteristic = characteristic
      this.connectedInfo = this.infoFor(peripheral)
      await this.persistDevice?.(this.connectedInfo)
      this.sendConnection(true, this.connectedInfo)
      this.resolveAutoWaiter(this.connectedInfo)
      return this.connectedInfo
    } catch (error) {
      await peripheral.disconnectAsync().catch(() => {})
      throw error
    } finally {
      this.connectingId = null
    }
  }

  async resume() {
    if (this.shuttingDown) return null
    const desiredDeviceId = this.desiredDeviceId || this.connectedInfo?.id
    if (!desiredDeviceId) return null

    // CoreBluetooth can leave a peripheral looking connected after macOS wakes,
    // while its GATT characteristic is no longer usable. Invalidate that stale
    // session and scan again instead of trusting the cached connectedInfo value.
    this.connectionGeneration += 1
    this.stopScanning()
    const peripheral = this.peripheral
    const connectingPeripheral = this.connectingId ? this.devices.get(this.connectingId) : null
    const wasConnected = Boolean(this.connectedInfo)
    this.peripheral = null
    this.characteristic = null
    this.connectedInfo = null
    this.responseWaiter = null
    this.connectingId = null
    this.devices.clear()
    this.desiredDeviceId = desiredDeviceId

    if (connectingPeripheral?.state === 'connecting') {
      try { connectingPeripheral.cancelConnect() } catch { /* It may already have settled. */ }
    }
    if (peripheral?.state === 'connected') {
      await settleWithin(peripheral.disconnectAsync(), RESUME_DISCONNECT_TIMEOUT_MS)
    }
    // A long macOS sleep can leave CBCentralManager poweredOn but unable to
    // deliver discoveries. Recreate the native binding; restarting a scan on
    // that stale manager is insufficient and only an app restart recovered it.
    this.rebuildNobleAdapter()
    if (wasConnected) this.sendConnection(false, null)
    return this.reconnect(desiredDeviceId)
  }

  handleDisconnect(peripheral) {
    if (this.peripheral?.id !== peripheral.id) return
    this.peripheral = null
    this.characteristic = null
    this.connectedInfo = null
    this.responseWaiter = null
    // In particular after a long sleep, this event can be delivered while the
    // OS still retains the physical connection. Scanning on the old manager
    // then produces no discoveries. Recreate it before our automatic retry.
    this.adapterNeedsRecovery = true
    this.sendConnection(false, null)
    if (!this.shuttingDown && this.desiredDeviceId === peripheral.id) this.reconnect(peripheral.id).catch(() => {})
  }

  resolveAutoWaiter(info) {
    if (!this.autoWaiter) return
    clearTimeout(this.autoWaiter.timeout)
    this.autoWaiter.resolve(info)
    this.autoWaiter = null
  }

  async send(command) {
    if (!this.characteristic || !this.connectedInfo) throw new Error('请先连接设备')
    const payload = Buffer.from(command, 'utf8')
    if (payload.length === 0 || payload.length > 255) throw new Error(`指令必须为 1–255 字节，当前 ${payload.length} 字节`)

    const notification = new Promise((resolve) => { this.responseWaiter = resolve })
    await this.characteristic.writeAsync(payload, false)
    const pushed = await Promise.race([notification, new Promise((resolve) => setTimeout(() => resolve(null), 650))])
    if (pushed !== null) return pushed

    this.responseWaiter = null
    return (await this.characteristic.readAsync()).toString('utf8')
  }

  async forget() {
    this.desiredDeviceId = null
    if (this.autoWaiter) {
      clearTimeout(this.autoWaiter.timeout)
      this.autoWaiter.resolve(null)
      this.autoWaiter = null
    }
    this.stopScanning()
    const peripheral = this.peripheral
    this.peripheral = null
    this.characteristic = null
    this.connectedInfo = null
    this.responseWaiter = null
    await this.clearSavedDevice?.()
    if (peripheral?.state === 'connected') await peripheral.disconnectAsync().catch(() => {})
    this.sendConnection(false, null)
  }

  async shutdown() {
    this.shuttingDown = true
    this.connectionGeneration += 1
    this.desiredDeviceId = null
    if (this.autoWaiter) {
      clearTimeout(this.autoWaiter.timeout)
      this.autoWaiter.resolve(null)
      this.autoWaiter = null
    }
    this.selection = null
    this.responseWaiter = null
    this.stopScanning()
    const peripheral = this.peripheral
    const characteristic = this.characteristic
    const connectingPeripheral = this.connectingId ? this.devices.get(this.connectingId) : null

    if (peripheral?.state === 'connected' && characteristic) {
      await settleWithin(characteristic.writeAsync(OFF_COMMAND, false), QUIT_STEP_TIMEOUT_MS)
      await settleWithin(characteristic.unsubscribeAsync(), QUIT_STEP_TIMEOUT_MS)
      characteristic.removeAllListeners('data')
    }
    if (connectingPeripheral?.state === 'connecting') {
      try { connectingPeripheral.cancelConnect() } catch { /* The connection may have just settled. */ }
    }
    if (peripheral?.state === 'connected') {
      await settleWithin(peripheral.disconnectAsync(), QUIT_STEP_TIMEOUT_MS)
    }
    this.detachNobleListeners()
    this.devices.clear()
    this.connectingId = null
    this.peripheral = null
    this.characteristic = null
    this.connectedInfo = null
    // Dispose the maintained binding while Node is still fully alive. Leaving
    // this to the environment finalizer is what deadlocked the old macOS addon.
    this.noble.stop()
  }
}

module.exports = { NativeBleController }
