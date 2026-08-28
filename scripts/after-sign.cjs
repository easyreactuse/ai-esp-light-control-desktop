const { execFile } = require('node:child_process')
const path = require('node:path')
const { promisify } = require('node:util')

const execFileAsync = promisify(execFile)
const MAC_APP_ID = 'io.esp.lightcontrol'
const STABLE_DESIGNATED_REQUIREMENT = `=designated => identifier "${MAC_APP_ID}"`

async function stableAdHocSign(context) {
  if (process.platform !== 'darwin') return

  const productFilename = context.packager.appInfo.productFilename
  const appPath = path.join(context.appOutDir, `${productFilename}.app`)
  const options = {
    env: {
      ...process.env,
      TMPDIR: process.env.RUNNER_TEMP || process.env.TMPDIR || '/tmp',
    },
  }

  // electron-builder has already signed all nested executables. Re-sign only
  // the outer bundle so Squirrel sees the same designated requirement in every
  // release. Using --deep here would invalidate Electron's nested signatures.
  await execFileAsync('/usr/bin/codesign', [
    '--force',
    '--sign', '-',
    '--requirements', STABLE_DESIGNATED_REQUIREMENT,
    appPath,
  ], options)

  await execFileAsync('/usr/bin/codesign', [
    '--verify',
    '--deep',
    '--strict',
    '--verbose=2',
    appPath,
  ], options)
}

module.exports = stableAdHocSign
module.exports.MAC_APP_ID = MAC_APP_ID
module.exports.STABLE_DESIGNATED_REQUIREMENT = STABLE_DESIGNATED_REQUIREMENT
