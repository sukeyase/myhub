/**
 * Folder constants shared between renderer and main process.
 *
 * These mirror electron/database/resource-folder-repository.js ALLOWED_PAGE_IDS.
 * A sync test (folder-window-route.spec.ts) verifies they stay aligned.
 */

/**
 * Phase 15: Allowed page IDs (mirrors repository ALLOWED_PAGE_IDS).
 */
export const FOLDER_ALLOWED_PAGE_IDS = new Set([
  'games',
  'software',
  'images',
  'single-image',
  'videos',
  'anime-series',
  'novels',
  'websites',
  'audio',
  'other',
])

/**
 * Phase 15: Maximum folder nesting depth (mirrors repository MAX_FOLDER_DEPTH).
 */
export const MAX_FOLDER_DEPTH = 64

/**
 * Phase 15: Folder ID validation regex (mirrors repository FOLDER_ID_RE).
 */
export const FOLDER_ID_RE = /^[a-z0-9]{1,128}$/
