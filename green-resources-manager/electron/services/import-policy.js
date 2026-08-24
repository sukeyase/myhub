/**
 * ============================================================================
 * 导入页面/资源策略（主进程唯一权威）
 * ============================================================================
 *
 * 23B-02 受信批量导入 —— 主进程权威授权白名单。
 * - PAGE_IMPORT_POLICY：pageId → 允许的规范 ResourceClass 名（大小写敏感）。
 * - CLASS_IMPORT_POLICY：12 个规范 ResourceClass → 导入策略 + 扩展名白名单 literal。
 *   extensions 与渲染层 src/configs/resources/*.ts 的 acceptedExtensions 逐字一致，
 *   由 round23-import-policy-contract.spec.ts（P-01/P-02/P-03/P-04）钉死防漂移。
 * - resolvePageImportPolicy：源选择铸 token 前校验 (pageId, pageResourceType) 合法配对。
 *
 * 安全边界：
 * - pageResourceType 只接受 12 个规范 ResourceClass 名（Game/Software/.../Other）。
 *   resourceTypeValue 别名（movie/animation/single-image/audioFolder/game...）不作为输入。
 * - 本模块被主进程对话框/IPC 与测试引用；绝不 import 渲染层 TypeScript。
 * ============================================================================
 */

const PAGE_IMPORT_POLICY = Object.freeze({
  'games': Object.freeze(['Game']),
  'software': Object.freeze(['Software']),
  'images': Object.freeze(['Image', 'Manga']),
  'single-image': Object.freeze(['SingleImage']),
  'videos': Object.freeze(['Video']),
  'anime-series': Object.freeze(['Anime']),
  'novels': Object.freeze(['Novel']),
  'websites': Object.freeze(['Website']),
  'audio': Object.freeze(['Audio', 'AudioFolder']),
  'other': Object.freeze(['Other']),
})

const CLASS_IMPORT_POLICY = Object.freeze({
  Game: Object.freeze({
    policyId: 'game',
    strategy: 'launcher-candidates',
    extensions: Object.freeze([
      '.exe', '.swf', '.bat', '.lnk',
      '.zip', '.rar', '.7z', '.tar', '.gz', '.tar.gz', '.bz2', '.tar.bz2', '.xz', '.tar.xz',
    ]),
  }),
  Software: Object.freeze({
    policyId: 'software',
    strategy: 'launcher-candidates',
    extensions: Object.freeze([
      '.exe', '.msi', '.dmg', '.app', '.apk', '.bat', '.sh',
      '.zip', '.rar', '.7z', '.tar', '.gz', '.tar.gz', '.bz2', '.tar.bz2', '.xz', '.tar.xz',
    ]),
  }),
  Image: Object.freeze({
    policyId: 'manga',
    strategy: 'all-files',
    extensions: Object.freeze(['.zip', '.rar', '.7z', '.cbr', '.cbz', '.pdf', '<folder>']),
  }),
  Manga: Object.freeze({
    policyId: 'manga',
    strategy: 'all-files',
    extensions: Object.freeze(['.zip', '.rar', '.7z', '.cbr', '.cbz', '.pdf', '<folder>']),
  }),
  SingleImage: Object.freeze({
    policyId: 'singleImage',
    strategy: 'all-files',
    extensions: Object.freeze([
      '.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg', '.ico', '.tiff', '.tif', '.heic', '.heif',
    ]),
  }),
  Video: Object.freeze({
    policyId: 'video',
    strategy: 'all-files',
    extensions: Object.freeze([
      '.mp4', '.avi', '.mkv', '.mov', '.wmv', '.flv', '.webm', '.m4v', '.mpg', '.mpeg', '.3gp', '.ogv', '.ts', '.m2ts',
    ]),
  }),
  Anime: Object.freeze({
    policyId: 'videoFolder',
    strategy: 'folders-as-resources',
    extensions: Object.freeze(['<folder>']),
  }),
  Novel: Object.freeze({
    policyId: 'novel',
    strategy: 'all-files',
    extensions: Object.freeze([
      '.txt', '.text', '.md', '.markdown', '.epub', '.pdf', '.mobi', '.azw', '.azw3', '.doc', '.docx', '.rtf',
    ]),
  }),
  Audio: Object.freeze({
    policyId: 'audio',
    strategy: 'all-files',
    extensions: Object.freeze([
      '.mp3', '.wav', '.flac', '.aac', '.ogg', '.m4a', '.wma', '.opus', '.ape', '.alac', '.aiff', '.mid', '.midi',
    ]),
  }),
  AudioFolder: Object.freeze({
    policyId: 'audioFolder',
    strategy: 'folders-as-resources',
    extensions: Object.freeze(['<folder>']),
  }),
  Website: Object.freeze({
    policyId: 'website',
    strategy: 'all-files',
    extensions: Object.freeze(['.url', '.webloc', '.html', '.htm']),
  }),
  Other: Object.freeze({
    policyId: 'other',
    strategy: 'all-files',
    extensions: Object.freeze(['*']),
  }),
})

const SCAN_POLICY_VERSION = 1

/**
 * 解析并校验 (pageId, pageResourceType) 是否为主进程允许的合法配对。
 * @param {unknown} pageId
 * @param {unknown} pageResourceType
 * @returns
 *   { ok:true, canonicalPageId, canonicalPageResourceType, policy, policyVersion }
 *   | { ok:false, code, message }
 */
function resolvePageImportPolicy(pageId, pageResourceType) {
  if (typeof pageId !== 'string' || !pageId) {
    return { ok: false, code: 'INVALID_PAGE_ID', message: '未指定页面' }
  }
  if (!Object.prototype.hasOwnProperty.call(PAGE_IMPORT_POLICY, pageId)) {
    return { ok: false, code: 'INVALID_PAGE_ID', message: '不支持的页面' }
  }
  if (typeof pageResourceType !== 'string' || !pageResourceType) {
    return { ok: false, code: 'INVALID_PAGE_RESOURCE_TYPE', message: '未指定资源类型' }
  }
  if (!Object.prototype.hasOwnProperty.call(CLASS_IMPORT_POLICY, pageResourceType)) {
    return { ok: false, code: 'INVALID_PAGE_RESOURCE_TYPE', message: '不支持的资源类型' }
  }
  const allowed = PAGE_IMPORT_POLICY[pageId]
  if (!allowed.includes(pageResourceType)) {
    return { ok: false, code: 'PAGE_RESOURCE_POLICY_MISMATCH', message: '页面与资源类型不匹配' }
  }
  const policy = CLASS_IMPORT_POLICY[pageResourceType]
  return {
    ok: true,
    canonicalPageId: pageId,
    canonicalPageResourceType: pageResourceType,
    policy,
    policyVersion: SCAN_POLICY_VERSION,
  }
}

module.exports = {
  PAGE_IMPORT_POLICY,
  CLASS_IMPORT_POLICY,
  SCAN_POLICY_VERSION,
  resolvePageImportPolicy,
}
