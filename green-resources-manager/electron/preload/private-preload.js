'use strict'

const { contextBridge, ipcRenderer } = require('electron')

const CHANNEL = 'private-library:request'
const invoke = (operation, payload) => ipcRenderer.invoke(CHANNEL, operation, payload)

contextBridge.exposeInMainWorld('privateLibrary', {
  status: () => invoke('status'),
  enable: (adultConfirmed, password) => invoke('enable', { adultConfirmed, password }),
  unlock: password => invoke('unlock', { password }),
  recover: (recoveryCode, newPassword) => invoke('recover', { recoveryCode, newPassword }),
  changePassword: (password, newPassword) => invoke('changePassword', { password, newPassword }),
  verifyRecovery: recoveryCode => invoke('verifyRecovery', { recoveryCode }),
  importPreview: (selection, mode, classification) => invoke('importPreview', { selection, mode, classification }),
  importCommit: token => invoke('importCommit', { token }),
  importCancel: () => invoke('importCancel'),
  importList: (scope, page) => invoke('importList', { scope, page }),
  importReview: (token, classification) => invoke('importReview', { token, classification }),
  catalogTools: input => invoke('catalogTools', input),
  backupCreate: input => invoke('backupCreate', input),
  backupPreview: input => invoke('backupPreview', input),
  backupRestore: input => invoke('backupRestore', input),
  backupRollback: input => invoke('backupRollback', input),
  setIdleMinutes: minutes => invoke('setIdleMinutes', minutes),
  lock: () => invoke('lock'),
  activity: () => invoke('activity')
})
