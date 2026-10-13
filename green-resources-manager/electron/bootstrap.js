'use strict'

const { parseDatabaseRestoreLaunchRequest } = require('./services/database-restore-launch-request')
const launchRequest = parseDatabaseRestoreLaunchRequest(process.argv)

if (launchRequest.ok === true && launchRequest.mode === 'normal') {
  require('./main')
} else if (launchRequest.ok === true && launchRequest.mode === 'restore-request') {
  // A well-formed UUID is only a routing identifier; restore is not admitted yet.
  // Exit 78 means this feature is not authorized for execution in this batch.
  const { app } = require('electron')
  app.exit(78)
} else {
  const { app } = require('electron')
  app.exit(64)
}
