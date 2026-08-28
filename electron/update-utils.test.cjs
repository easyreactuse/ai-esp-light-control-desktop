const assert = require('node:assert/strict')
const test = require('node:test')
const {
  htmlToPlainText,
  isPendingReleaseMetadataError,
  releaseNotesToPlainText,
} = require('./update-utils.cjs')

test('GitHub release HTML is displayed as readable plain text', () => {
  const html = '<h2>修复内容</h2><ul><li>修复等待状态。</li><li>保留灯光映射。</li></ul><p>安装包已上传 &amp; 验证。</p>'
  assert.equal(htmlToPlainText(html), '修复内容\n\n- 修复等待状态。\n- 保留灯光映射。\n\n安装包已上传 & 验证。')
})

test('plain release notes remain plain and release note arrays are combined', () => {
  assert.equal(htmlToPlainText('修复内容\n\n- 修复更新检查'), '修复内容\n\n- 修复更新检查')
  assert.equal(releaseNotesToPlainText([
    { version: '0.1.3', note: '<p>第一项</p>' },
    { version: '0.1.2', note: '<p>第二项</p>' },
  ]), '第一项\n\n第二项')
})

test('only a missing updater channel file is treated as a pending release', () => {
  assert.equal(isPendingReleaseMetadataError({ code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' }), true)
  assert.equal(isPendingReleaseMetadataError(new Error('Cannot find latest-mac.yml in the latest release artifacts')), true)
  assert.equal(isPendingReleaseMetadataError(Object.assign(new Error('Network unavailable'), { code: 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND' })), false)
  assert.equal(isPendingReleaseMetadataError(Object.assign(new Error('404 Not Found'), { code: 'HTTP_ERROR_404' })), false)
})
