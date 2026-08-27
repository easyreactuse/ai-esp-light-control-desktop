const assert = require('node:assert/strict')
const test = require('node:test')
const zlib = require('node:zlib')
const { STATUS_TRAY_STYLE, createStatusDotPng } = require('./status-tray.cjs')

function decodePixels(png) {
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  const idat = []
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset)
    const type = png.toString('ascii', offset + 4, offset + 8)
    if (type === 'IDAT') idat.push(png.subarray(offset + 8, offset + 8 + length))
    offset += 12 + length
  }
  return { width, height, pixels: zlib.inflateSync(Buffer.concat(idat)) }
}

function rgbaAt(decoded, x, y) {
  const offset = y * (decoded.width * 4 + 1) + 1 + x * 4
  return [...decoded.pixels.subarray(offset, offset + 4)]
}

test('status tray PNG has a transparent edge and the configured center color', () => {
  const decoded = decodePixels(createStatusDotPng('running'))
  assert.equal(decoded.width, 36)
  assert.equal(decoded.height, 36)
  assert.deepEqual(rgbaAt(decoded, 0, 0), [84, 220, 142, 0])
  assert.deepEqual(rgbaAt(decoded, 18, 18), [84, 220, 142, 255])
})

test('dim frame preserves color while lowering opacity', () => {
  const decoded = decodePixels(createStatusDotPng('warning', false))
  const center = rgbaAt(decoded, 18, 18)
  assert.deepEqual(center.slice(0, 3), [255, 200, 61])
  assert.ok(center[3] > 40 && center[3] < 70)
  assert.equal(STATUS_TRAY_STYLE.warning.interval, 250)
})
