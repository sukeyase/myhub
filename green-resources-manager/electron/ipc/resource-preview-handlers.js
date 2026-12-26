'use strict'

const { createResourcePreviewService, MAX_BATCH_PREVIEWS } = require('../services/resource-preview-service')
const { secureHandle } = require('../utils/ipc-gate')

const RESOURCE_PREVIEW_CHANNEL = 'get-resource-preview'
const RESOURCE_PREVIEWS_BATCH_CHANNEL = 'get-resource-previews-batch'

function attachDevelopmentThumbnailUrl(result, developmentThumbnailProtocol) {
  if (!result || result.success !== true || !result.data || result.data.kind !== 'thumbnail' ||
      !developmentThumbnailProtocol || typeof developmentThumbnailProtocol.issueDevelopmentThumbnailUrl !== 'function') {
    return result
  }

  let developmentThumbnailUrl = null
  try {
    developmentThumbnailUrl = developmentThumbnailProtocol.issueDevelopmentThumbnailUrl(result.data.thumbnailUrl)
  } catch {
    return result
  }
  if (typeof developmentThumbnailUrl !== 'string' || !developmentThumbnailUrl) return result
  return {
    ...result,
    data: {
      ...result.data,
      developmentThumbnailUrl,
    },
  }
}

function registerResourcePreviewIpcHandlers(ipcMain, dependencies = {}) {
  const service = dependencies.service || createResourcePreviewService(dependencies)
  const developmentThumbnailProtocol = dependencies.developmentThumbnailProtocol || null
  if (typeof dependencies.authorizeNewResourceSource === 'function') {
    secureHandle(ipcMain, 'authorize-new-resource-source', async (event, input) => {
      try {
        return await dependencies.authorizeNewResourceSource(input, event.sender)
          ? { ok: true }
          : { ok: false, code: 'SOURCE_REVIEW_REQUIRED' }
      } catch {
        return { ok: false, code: 'SOURCE_REVIEW_REQUIRED' }
      }
    })
  }
  secureHandle(
    ipcMain,
    RESOURCE_PREVIEW_CHANNEL,
    async (_event, input) => {
      try {
        const result = await service.getResourcePreview(input)
        return attachDevelopmentThumbnailUrl(result, developmentThumbnailProtocol)
      } catch {
        return { success: false, error: { code: 'PREVIEW_FAILED', message: '预览生成失败' } }
      }
    },
    {
      deny: () => ({ success: false, error: { code: 'UNAUTHORIZED', message: '未授权的调用来源' } }),
    },
  )
  secureHandle(
    ipcMain,
    RESOURCE_PREVIEWS_BATCH_CHANNEL,
    async (_event, inputs) => {
      if (!Array.isArray(inputs)) return []
      try {
        const results = await service.getResourcePreviewsBatch(inputs)
        return Array.isArray(results)
          ? results.map(result => attachDevelopmentThumbnailUrl(result, developmentThumbnailProtocol))
          : results
      } catch {
        if (inputs.length > MAX_BATCH_PREVIEWS) return []
        return inputs.map(() => ({
          success: false,
          error: { code: 'PREVIEW_FAILED', message: '预览生成失败' },
        }))
      }
    },
    { deny: () => [] },
  )
  return service
}

module.exports = {
  RESOURCE_PREVIEW_CHANNEL,
  RESOURCE_PREVIEWS_BATCH_CHANNEL,
  attachDevelopmentThumbnailUrl,
  registerResourcePreviewIpcHandlers,
}
