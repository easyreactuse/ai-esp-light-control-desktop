const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const test = require('node:test')

const { NativeBleController } = require('./native-ble.cjs')

class FakeNoble extends EventEmitter {
  constructor() {
    super()
    this.state = 'poweredOn'
  }

  async startScanningAsync() {}
  stopScanning() {}
  stop() {}
}

function fakePeripheral(id = 'saved-device') {
  const peripheral = new EventEmitter()
  const characteristic = new EventEmitter()
  characteristic.uuid = '7b9a00026d4f4f4b9f2a1c5e7a3d1000'
  characteristic.subscribeAsync = async () => {}
  peripheral.id = id
  peripheral.state = 'disconnected'
  peripheral.advertisement = { localName: 'ESP RGB Light' }
  peripheral.connectAsync = async () => { peripheral.state = 'connected' }
  peripheral.disconnectAsync = async () => { peripheral.state = 'disconnected' }
  peripheral.discoverSomeServicesAndCharacteristicsAsync = async () => ({ characteristics: [characteristic] })
  return peripheral
}

test('preferred-device discovery completes the pending binding request', async () => {
  const connectionEvents = []
  const controller = new NativeBleController({
    noble: new FakeNoble(),
    sendDevices: () => {},
    sendConnection: (connected) => connectionEvents.push(connected),
    persistDevice: async () => {},
    clearSavedDevice: async () => {},
  })

  const binding = controller.beginSelection('saved-device')
  controller.handleDiscover(fakePeripheral())

  const info = await binding
  assert.deepEqual(info, { id: 'saved-device', name: 'ESP RGB Light' })
  assert.equal(controller.selection, null)
  assert.deepEqual(connectionEvents, [true])
})

test('closing a selection view preserves the background connection target', async () => {
  const controller = new NativeBleController({
    noble: new FakeNoble(),
    savedDevice: { id: 'saved-device', name: 'Saved Light' },
    sendDevices: () => {},
    sendConnection: () => {},
    persistDevice: async () => {},
    clearSavedDevice: async () => {},
  })

  controller.beginSelection()
  controller.cancelSelection({ silent: true })

  assert.equal(controller.desiredDeviceId, 'saved-device')
  assert.deepEqual(controller.state().savedDevice, { id: 'saved-device', name: 'Saved Light' })
  controller.clearReconnectTimer()
})

test('replacing a device keeps the saved binding until the new connection succeeds', async () => {
  const persisted = []
  const oldDevice = { id: 'saved-device', name: 'Saved Light' }
  const controller = new NativeBleController({
    noble: new FakeNoble(),
    savedDevice: oldDevice,
    sendDevices: () => {},
    sendConnection: () => {},
    persistDevice: async (device) => persisted.push(device),
    clearSavedDevice: async () => {},
  })

  const replacement = controller.beginSelection()
  assert.deepEqual(controller.state().savedDevice, oldDevice)

  const newPeripheral = fakePeripheral('new-device')
  controller.handleDiscover(newPeripheral)
  await controller.selectDevice('new-device')
  const info = await replacement

  assert.deepEqual(info, { id: 'new-device', name: 'ESP RGB Light' })
  assert.deepEqual(controller.state().savedDevice, info)
  assert.deepEqual(persisted, [info])
})

test('cancelling device replacement leaves the old binding unchanged', async () => {
  const oldDevice = { id: 'saved-device', name: 'Saved Light' }
  const controller = new NativeBleController({
    noble: new FakeNoble(),
    savedDevice: oldDevice,
    sendDevices: () => {},
    sendConnection: () => {},
    persistDevice: async () => {},
    clearSavedDevice: async () => {},
  })

  const replacement = controller.beginSelection()
  controller.cancelSelection()

  await assert.rejects(replacement, /已取消选择设备/)
  assert.deepEqual(controller.state().savedDevice, oldDevice)
  assert.equal(controller.desiredDeviceId, oldDevice.id)
  controller.clearReconnectTimer()
})

test('a failed device replacement restores the old binding target', async () => {
  const persisted = []
  const oldDevice = { id: 'saved-device', name: 'Saved Light' }
  const controller = new NativeBleController({
    noble: new FakeNoble(),
    savedDevice: oldDevice,
    sendDevices: () => {},
    sendConnection: () => {},
    persistDevice: async (device) => persisted.push(device),
    clearSavedDevice: async () => {},
  })
  const brokenPeripheral = fakePeripheral('broken-device')
  brokenPeripheral.discoverSomeServicesAndCharacteristicsAsync = async () => { throw new Error('GATT unavailable') }

  const replacement = controller.beginSelection()
  controller.handleDiscover(brokenPeripheral)

  await assert.rejects(controller.selectDevice('broken-device'), /GATT unavailable/)
  await assert.rejects(replacement, /GATT unavailable/)
  assert.deepEqual(controller.state().savedDevice, oldDevice)
  assert.equal(controller.desiredDeviceId, oldDevice.id)
  assert.deepEqual(persisted, [])
  controller.clearReconnectTimer()
})

test('closing a window without an active selection does not stop background reconnect', () => {
  const noble = new FakeNoble()
  let stopCount = 0
  noble.stopScanning = () => { stopCount += 1 }
  const controller = new NativeBleController({
    noble,
    savedDevice: { id: 'saved-device', name: 'Saved Light' },
    sendDevices: () => {},
    sendConnection: () => {},
    persistDevice: async () => {},
    clearSavedDevice: async () => {},
  })
  controller.scanning = true

  controller.cancelSelection({ silent: true })

  assert.equal(controller.scanning, true)
  assert.equal(stopCount, 0)
})

test('shutdown turns off both RGB and traffic lights before disconnecting', async () => {
  const writes = []
  const noble = new FakeNoble()
  const controller = new NativeBleController({
    noble,
    sendDevices: () => {},
    sendConnection: () => {},
    persistDevice: async () => {},
    clearSavedDevice: async () => {},
  })
  const peripheral = fakePeripheral()
  const characteristic = new EventEmitter()
  characteristic.writeAsync = async (payload) => { writes.push(payload.toString('utf8')) }
  characteristic.unsubscribeAsync = async () => {}
  peripheral.state = 'connected'
  controller.peripheral = peripheral
  controller.characteristic = characteristic
  controller.connectedInfo = { id: peripheral.id, name: 'ESP RGB Light' }

  await controller.shutdown()

  assert.deepEqual(writes, [
    '[{"output":"8_BIT_RGB","cmd":"off"},{"output":"TRAFFIC_LIGHT","light":[]}]',
  ])
  assert.equal(peripheral.state, 'disconnected')
})
