'use strict'

require('./utils/standard-log-pipe').guardStandardLogPipes(process)

const { parseDatabaseRestoreLaunchRequest } = require('./services/database-restore-launch-request')
const launchRequest = parseDatabaseRestoreLaunchRequest(process.argv)
const ownedStartup = require('./services/database-restore-startup')
const platform = launchRequest.ok === true ? process.platform : null

if (launchRequest.ok !== true) {
  require('electron').app.exit(64)
} else if (platform === 'linux' && ownedStartup.isOwnedProfileSelected()) {
  const { app } = require('electron')
  // Chromium flags must still be installed synchronously, before awaiting I/O.
  require('./services/electron-early-startup').configureEarlyStartup(app)
  ownedStartup.startOwnedProfile(app, launchRequest).then(admitted => {
    if (admitted) require('./main')
  }).catch(error => {
    console.error('[GRM-OWNED-STARTUP]' + JSON.stringify({ event: 'blocked', code: error.message }))
    app.exit(error.message === 'PROFILE_BUSY' ? 75 : 78)
  })
} else if (platform === 'win32') {
  const { app } = require('electron')
  const failWindowsStartup = (error) => {
    const busy = error && error.message === 'PROFILE_BUSY'
    console.error('[GRM-WINDOWS-STARTUP]' + JSON.stringify({ event: 'blocked', code: busy ? 'PROFILE_BUSY' : 'STARTUP_BLOCKED' }))
    app.exit(busy ? 75 : 78)
  }
  try {
    if (app.isPackaged) app.setAppUserModelId(require('../package.json').appUserModelId)
    require('./utils/windows-portable').prepareWindowsStartupDirectory({
      platform,
      isPackaged: app.isPackaged,
      env: process.env,
      getExecutablePath: () => app.getPath('exe'),
      chdir: directory => process.chdir(directory),
    })
    // Keep Chromium configuration synchronous, before profile inspection or restore I/O.
    require('./services/electron-early-startup').configureEarlyStartup(app)
    const windowsRestoreEntry = require('./services/database-restore-windows-entry')
    windowsRestoreEntry.startWindowsProfile(app, launchRequest, {
      loadMain: () => require('./main'),
    }).catch(failWindowsStartup)
  } catch (error) {
    failWindowsStartup(error)
  }
} else if (launchRequest.mode === 'normal') {
  require('./main')
} else {
  // UUID alone does not authorize a restore of a real/default profile.
  require('electron').app.exit(78)
}
