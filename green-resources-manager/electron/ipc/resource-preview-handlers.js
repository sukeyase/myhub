'use strict'

const { createResourcePreviewService } = require('../services/resource-preview-service')
const { secureHandle } = require('../utils/ipc-gate')

const RESOURCE_PREVIEW_CHANNEL = 'get-resource-preview'

function registerResourcePreviewIpcHandlers(ipcMain, dependencies = {}) {
  const service = dependencies.service || createResourcePreviewService(dependencies)
  secureHandle(
    ipcMain,
    RESOURCE_PREVIEW_CHANNEL,
    async (_event, input) => {
      try {
        return await service.getResourcePreview(input)
      } catch {
        return { success: false, error: { code: 'PREVIEW_FAILED', message: '预览生成失败' } }
      }
    },
    {
      deny: () => ({ success: false, error: { code: 'UNAUTHORIZED', message: '未授权的调用来源' } }),
    },
  )
  return service
}

module.exports = { RESOURCE_PREVIEW_CHANNEL, registerResourcePreviewIpcHandlers }
