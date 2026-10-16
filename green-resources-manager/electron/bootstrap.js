'use strict'

const { parseDatabaseRestoreLaunchRequest } = require('./services/database-restore-launch-request')
const launchRequest = parseDatabaseRestoreLaunchRequest(process.argv)
const ownedStartup = require('./services/database-restore-startup')

if (launchRequest.ok !== true) {
  require('electron').app.exit(64)
} else if (ownedStartup.isOwnedProfileSelected()) {
  const { app } = require('electron')
  // Chromium flags must still be installed synchronously, before awaiting I/O.
  require('./services/electron-early-startup').configureEarlyStartup(app)
  ownedStartup.startOwnedProfile(app, launchRequest).then(admitted => {
    if (admitted) require('./main')
  }).catch(error => {
    console.error('[GRM-OWNED-STARTUP]' + JSON.stringify({ event: 'blocked', code: error.message }))
    app.exit(error.message === 'PROFILE_BUSY' ? 75 : 78)
  })
} else if (launchRequest.mode === 'normal') {
  require('./main')
} else {
  // UUID alone does not authorize a restore of a real/default profile.
  require('electron').app.exit(78)
}
