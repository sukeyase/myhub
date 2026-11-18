'use strict'
const { openOwnedContext, admitOwnedProfile } = require('../../electron/services/database-restore-startup')
const { acquireProfileProcessOwnership } = require('../../electron/services/profile-process-ownership')
async function main() {
  if (process.argv[2]?.startsWith('boot')) {
    const app = new (require('node:events').EventEmitter)()
    app.isPackaged = false
    app.requestSingleInstanceLock = () => true
    app.exit = code => { throw new Error('APP_EXIT_' + code) }
    const launch = process.env.STARTUP_REQUEST_ID ? { mode: 'restore-request', requestId: process.env.STARTUP_REQUEST_ID } : { mode: 'normal' }
    await require('../../electron/services/database-restore-startup').startOwnedProfile(app, launch)
    if (process.argv[2].startsWith('boot-outcome')) {
      const service = require('../../electron/services/database-restore-startup')
      const beforeReady = service.getOwnedRestoreOutcome()
      const contents = new (require('node:events').EventEmitter)()
      contents.isDestroyed = () => false
      contents.executeJavaScript = async () => ({ bridge: true, mounted: true })
      const signals = []
      contents.send = channel => {
        const stage = require('node:path').join(process.env.GRM_TEMP_DATA_ROOT, '.restore')
        const durableStarted = require('node:fs').readdirSync(stage).some(name => name.startsWith('started-'))
        signals.push({ channel, durableStarted })
        if (process.argv[2] === 'boot-outcome-send-fails') throw new Error('TEST_SEND_FAILED')
      }
      service.observeMainWindow({ webContents: contents })
      contents.emit('did-finish-load')
      await new Promise(resolve => setImmediate(resolve))
      const outcome = service.getOwnedRestoreOutcome()
      const ready = service.getOwnedStartupContext() !== null
      contents.emit('did-start-navigation', {}, 'file:///reload', false, true)
      console.log(JSON.stringify({ ok: true, beforeReady, signals, ready,
        outcome: outcome ? { initiatingRequestId: outcome.initiatingRequestId, requestId: outcome.requestId, outcome: outcome.outcome } : null,
        afterNavigation: service.getOwnedRestoreOutcome() }))
      return
    }
    if (process.argv[2] === 'boot-reload') {
      const service = require('../../electron/services/database-restore-startup')
      const contents = new (require('node:events').EventEmitter)()
      contents.isDestroyed = () => false
      contents.executeJavaScript = async () => ({ bridge: true, mounted: true })
      service.observeMainWindow({ webContents: contents })
      contents.emit('did-finish-load')
      await new Promise(resolve => setImmediate(resolve))
      const readyBefore = service.getOwnedStartupContext() !== null
      contents.emit('did-start-navigation', {}, 'file:///reload', false, true)
      const readyAfter = service.getOwnedStartupContext() !== null
      console.log(JSON.stringify({ ok: true, readyBefore, readyAfter }))
      return
    }
    console.log(JSON.stringify({ ok: true, booted: true }))
    return
  }
  const c = openOwnedContext()
  acquireProfileProcessOwnership(c.root)
  c.owner = { ...c.owner }
  const write = c.owner.writeExclusiveDurable
  // Synthetic test-only faults on either side of the durable admission boundary.
  c.owner.writeExclusiveDurable = (file, bytes) => {
    if (file.endsWith('/startup-admitted.json') && process.env.STARTUP_FAULT === 'before-admission') process.kill(process.pid, 'SIGKILL')
    const result = write(file, bytes)
    if (file.endsWith('/startup-admitted.json') && process.env.STARTUP_FAULT === 'after-admission') process.kill(process.pid, 'SIGKILL')
    return result
  }
  const result = await admitOwnedProfile(c, process.argv[2])
  console.log(JSON.stringify({ ok: true, admitted: !!result.admission, resumed: result.resumed === true }))
}
main().catch(error => { console.log(JSON.stringify({ ok: false, code: error.message })); process.exitCode = 1 })
