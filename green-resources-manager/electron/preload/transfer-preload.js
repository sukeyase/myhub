'use strict'

const { contextBridge, ipcRenderer } = require('electron')
const invoke = (action, payload = {}) => ipcRenderer.invoke('private-transfer:request', action, payload)

contextBridge.exposeInMainWorld('privateTransfer', {
  status: () => invoke('status'),
  preview: selection => invoke('preview', selection),
  commit: confirmation => invoke('commit', confirmation),
  recover: confirmed => invoke('recover', { confirmed }),
  cancel: () => invoke('cancel'),
  close: () => invoke('close')
})
