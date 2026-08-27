const zlib = require('node:zlib')

const STATUS_TRAY_STYLE = {
  idle: { color: '#54dc8e', label: 'Idle' },
  running: { color: '#54dc8e', label: 'Running', interval: 900 },
  complete: { color: '#54dc8e', label: 'Complete', interval: 500 },
  waiting: { color: '#ffc83d', label: 'Waiting' },
  confirmation: { color: '#ffc83d', label: 'Confirmation needed', interval: 900 },
  warning: { color: '#ffc83d', label: 'Warning', interval: 250 },
  blocked: { color: '#ff5252', label: 'Blocked' },
  off: { color: '#596174', label: 'Inactive' },
}

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, data = Buffer.alloc(0)) {
  const typeBuffer = Buffer.from(type, 'ascii')
  const chunk = Buffer.alloc(12 + data.length)
  chunk.writeUInt32BE(data.length, 0)
  typeBuffer.copy(chunk, 4)
  data.copy(chunk, 8)
  chunk.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 8 + data.length)
  return chunk
}

function parseHexColor(color) {
  return [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16))
}

function circleCoverage(distance, radius) {
  return Math.max(0, Math.min(1, radius + 0.5 - distance))
}

function createStatusDotPng(kind, lit = true, size = 36) {
  const style = STATUS_TRAY_STYLE[kind] || STATUS_TRAY_STYLE.off
  const [red, green, blue] = parseHexColor(style.color)
  const center = size / 2
  const scale = size / 36
  const haloRadius = 14 * scale
  const dotRadius = 9 * scale
  const dotOpacity = lit ? 1 : 0.2
  const haloOpacity = lit ? 0.2 : 0.05
  const stride = size * 4 + 1
  const raw = Buffer.alloc(stride * size)

  for (let y = 0; y < size; y += 1) {
    const row = y * stride
    raw[row] = 0
    for (let x = 0; x < size; x += 1) {
      const distance = Math.hypot(x + 0.5 - center, y + 0.5 - center)
      const haloAlpha = circleCoverage(distance, haloRadius) * haloOpacity
      const dotAlpha = circleCoverage(distance, dotRadius) * dotOpacity
      const alpha = 1 - (1 - haloAlpha) * (1 - dotAlpha)
      const offset = row + 1 + x * 4
      raw[offset] = red
      raw[offset + 1] = green
      raw[offset + 2] = blue
      raw[offset + 3] = Math.round(alpha * 255)
    }
  }

  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 6

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND'),
  ])
}

module.exports = { STATUS_TRAY_STYLE, createStatusDotPng }
