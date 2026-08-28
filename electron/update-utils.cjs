const NAMED_HTML_ENTITIES = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
}

function decodeHtmlEntities(value) {
  return value.replace(/&(#(?:x[0-9a-f]+|\d+)|[a-z]+);/gi, (entity, body) => {
    if (body[0] !== '#') return NAMED_HTML_ENTITIES[body.toLowerCase()] ?? entity
    const hexadecimal = body[1]?.toLowerCase() === 'x'
    const codePoint = Number.parseInt(body.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10)
    if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return entity
    try { return String.fromCodePoint(codePoint) } catch { return entity }
  })
}

function htmlToPlainText(value) {
  return decodeHtmlEntities(String(value || '')
    .replace(/\r\n?/g, '\n')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:blockquote|div|h[1-6]|ol|p|pre|tr|ul)\s*>/gi, '\n\n')
    .replace(/<[^>]+>/g, ''))
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function releaseNotesToPlainText(releaseNotes) {
  const notes = Array.isArray(releaseNotes)
    ? releaseNotes.map((item) => item?.note || '').filter(Boolean).join('\n\n')
    : typeof releaseNotes === 'string' ? releaseNotes : ''
  return htmlToPlainText(notes)
}

function isPendingReleaseMetadataError(error) {
  if (error?.code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND') return true
  return /Cannot find (?:latest|beta|alpha)(?:-[\w.-]+)?\.ya?ml in the latest release artifacts/i
    .test(error?.message || String(error || ''))
}

module.exports = {
  decodeHtmlEntities,
  htmlToPlainText,
  isPendingReleaseMetadataError,
  releaseNotesToPlainText,
}
