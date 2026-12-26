/**
 * 导入扫描器 IPC 处理器
 *
 * 注册 scan-import-candidates IPC handler。
 * 参数校验、错误脱敏在此层完成。
 */

const { createSourcePathEvaluator, evaluateDirectoryTree } = require('../services/library-source-policy')
const importScanner = require('../services/import-scanner')
const mixedPackageScanner = require('../services/mixed-package-scanner')
const { CLASS_IMPORT_POLICY, SCAN_POLICY_VERSION, resolvePageImportPolicy } = require('../services/import-policy')
const { secureHandle } = require('../utils/ipc-gate')

const fs = require('fs')
const path = require('path')
const { randomUUID } = require('node:crypto')
const sourceToken = require('../services/import-source-token')
const { createRecentImportSources } = require('../services/recent-import-sources')
const db = () => require('../database/sqlite')
const recentSources = createRecentImportSources({
  getDatabasePath: () => db().getDatabasePath(),
  getHistoryDirectory: () => path.join(require('electron').app.getPath('userData'), 'recent-import-sources'),
  validateSelectedPath: importScanner.validateSelectedPath,
})

const activeScans = new WeakMap()
const authorizedDrops = new WeakMap()
const recentAdmissions = new WeakMap()
const isOperationId = value => Number.isSafeInteger(value) && value > 0
const isPathList = paths => Array.isArray(paths) && paths.length > 0 &&
  paths.length <= 256 && paths.every(value => typeof value === 'string' && path.isAbsolute(value))

async function recentSourcesVisible(databasePath) {
  const result = await db().getSettingsFromSqlite()
  if (databasePath !== db().getDatabasePath()) return false
  if (!result.ok) return result.code === 'SETTINGS_NOT_FOUND'
  const settings = result.settings
  return settings && typeof settings === 'object' && !Array.isArray(settings) &&
    (settings.disguiseMode === undefined || settings.disguiseMode === false)
}

function createScanControl(sender, operationId, resourceType, librarySession) {
  let cancelled = false
  let lastSent = 0
  let visited = 0
  const seen = new Set()
  const countsByType = {}
  const typeByExtension = new Map()
  const checkSession = () => {
    if (!sourceToken.isLibrarySessionCurrent(librarySession)) {
      cancelled = true
      throw new Error('CANCELLED')
    }
  }
  const sendProgress = () => {
    checkSession()
    sender.send('import-scan-progress', { operationId, discovered: seen.size, countsByType: { ...countsByType } })
  }
  const valid = () => !cancelled && !sender.isDestroyed?.()
  return {
    get cancelled() { return !valid() },
    cancel() { cancelled = true },
    checkSession,
    check() { if (!valid()) throw new Error('CANCELLED') },
    async checkpoint() {
      if (++visited % 128 === 0) {
        await new Promise(resolve => setImmediate(resolve))
        checkSession()
      }
      this.check()
    },
    discover(candidate) {
      const filePath = candidate.absolutePath
      this.check()
      const key = process.platform === 'win32' ? filePath.toLowerCase() : filePath
      if (seen.has(key)) return
      seen.add(key)
      let type = resourceType || candidate.classifiedResourceType
      if (!type) {
        const extension = candidate.extension
        if (!typeByExtension.has(extension)) typeByExtension.set(extension, importScanner._internal.getAutoResourceType(extension))
        type = typeByExtension.get(extension) || 'Other'
      }
      countsByType[type] = (countsByType[type] || 0) + 1
      if (operationId && Date.now() - lastSent >= 75) {
        lastSent = Date.now()
        sendProgress()
      }
    },
    finish() {
      checkSession()
      this.check()
      if (operationId) sendProgress()
    },
  }
}

/**
 * 注册 IPC 处理器。
 * @param {import('electron').IpcMain} ipcMain
 */
function registerIpcHandlers(ipcMain, { loadSourceRules } = {}) {
  const sourceEvaluator = async () => loadSourceRules ? createSourcePathEvaluator(await loadSourceRules()) : undefined
  // =========================================================================
  // 新 API：scan-import-candidates
  // =========================================================================
  secureHandle(ipcMain, 'scan-import-candidates', async (_event, options) => {
    const librarySession = sourceToken.captureLibrarySession()
    if (!librarySession) return sourceErr('SOURCE_TOKEN_REVOKED', '导入来源已失效')
    try {
      const evaluator = await sourceEvaluator()
      if (!sourceToken.isLibrarySessionCurrent(librarySession)) return sourceErr('SOURCE_TOKEN_REVOKED', '导入来源已失效')
      const result = await importScanner.scanImportCandidates(options, undefined, undefined, sourceScanGuard(librarySession), evaluator)
      return sourceToken.isLibrarySessionCurrent(librarySession) ? result : sourceErr('SOURCE_TOKEN_REVOKED', '导入来源已失效')
    } catch (err) {
      if (!sourceToken.isLibrarySessionCurrent(librarySession)) return sourceErr('SOURCE_TOKEN_REVOKED', '导入来源已失效')
      // 意外错误脱敏处理
      return {
        success: false,
        code: 'IPC_ERROR',
        message: '扫描处理失败',
      }
    }
  })
function sourceScanGuard(librarySession) {
  let visited = 0
  return {
    check() { if (!sourceToken.isLibrarySessionCurrent(librarySession)) throw new Error('SOURCE_TOKEN_REVOKED') },
    async checkpoint() {
      if (++visited % 128 === 0) {
        await new Promise(resolve => setImmediate(resolve))
        this.check()
      }
    },
    discover() {},
  }
}

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) }
function sourceErr(code, message) { return { success: false, code, message: message || '来源授权失败' } }
function rejectExtraSourceFields(input, allowed) {
  if (!input || typeof input !== 'object') return null
  for (const k of Object.keys(input)) { if (!allowed.includes(k)) return k }
  return null
}

  // =========================================================================
  // 受信批量导入扫描（23B-02；只收 sourceToken，不回传路径）
  // =========================================================================
  secureHandle(ipcMain, 'import-scan-folder-source', async (event, input) => {
    if (!isPlainObject(input) || typeof input.sourceToken !== 'string' || !input.sourceToken) {
      return { success: false, code: 'INVALID_INPUT', message: '参数不合法' }
    }
    if (rejectExtraSourceFields(input, ['sourceToken'])) return { success: false, code: 'INVALID_INPUT', message: '参数不合法' }
    const alive = sourceToken.assertSourceAlive(input.sourceToken, event.sender.id)
    if (!alive.ok) return sourceErr(alive.code, alive.code === 'SOURCE_TOKEN_EXPIRED' ? '来源授权已过期，请重新选择' : (alive.code === 'SOURCE_TOKEN_REVOKED' ? '导入来源已取消' : '导入来源不存在'));
    const src = alive.source
    if (src.kind !== 'folder') return sourceErr('SOURCE_TOKEN_KIND_MISMATCH', '该来源不是文件夹')
    if (src.policySnapshot?.policyId === mixedPackageScanner.SMART_AUTO_POLICY_ID) {
      return sourceErr('SOURCE_TOKEN_KIND_MISMATCH', '该来源仅用于确认已扫描的混合包')
    }
    try {
      const evaluator = await sourceEvaluator()
      if (!sourceToken.isLibrarySessionCurrent(src.librarySession)) return sourceErr('SOURCE_TOKEN_REVOKED', '导入来源已失效')
      const result = await importScanner.scanImportCandidates(
        { rootDir: src.realPath, strategy: src.policySnapshot.strategy, extensions: src.policySnapshot.extensionsSnapshot, recursive: true },
        src.canonicalPageResourceType, sourceScanGuard(src.librarySession), evaluator,
      )
      const stillAlive = sourceToken.assertSourceAlive(input.sourceToken, event.sender.id)
      if (!stillAlive.ok) return sourceErr(stillAlive.code, '导入来源已失效')
      if (!result.success) return sourceErr(result.code, result.message)
      return result
    } catch (_) {
      if (!sourceToken.isLibrarySessionCurrent(src.librarySession)) return sourceErr('SOURCE_TOKEN_REVOKED', '导入来源已失效')
      return sourceErr('SCAN_ERROR', '扫描处理失败')
    }
  })

  secureHandle(ipcMain, 'import-register-native-drop', (event, paths) => {
    const librarySession = sourceToken.captureLibrarySession()
    if (!librarySession || !isPathList(paths)) return false
    const databasePath = db().getDatabasePath()
    if (!sourceToken.matchesLibraryDatabase(librarySession, databasePath)) return false
    authorizedDrops.set(event.sender, { librarySession, databasePath, paths: new Set(paths), expires: Date.now() + 10000 })
    return true
  })

  secureHandle(ipcMain, 'import-list-recent-sources', async (event) => {
    const librarySession = sourceToken.captureLibrarySession()
    if (!librarySession) return []
    const databasePath = db().getDatabasePath()
    try {
      if (!sourceToken.matchesLibraryDatabase(librarySession, databasePath)) return []
      if (!await recentSourcesVisible(databasePath) || !sourceToken.isLibrarySessionCurrent(librarySession)) return []
      const evaluateSource = await sourceEvaluator()
      if (!sourceToken.isLibrarySessionCurrent(librarySession)) return []
      const recent = recentSources.list(librarySession)
      if (!evaluateSource && !librarySession.libraryId) return recent
      const visible = []
      for (const entry of recent) {
        const source = await recentSources.resolve(entry.id, databasePath, librarySession)
        if (source && (!evaluateSource || (await evaluateSource(source.absolutePath)).traversable)) visible.push(entry)
        if (!sourceToken.isLibrarySessionCurrent(librarySession)) return []
      }
      if (databasePath !== db().getDatabasePath() || !sourceToken.isLibrarySessionCurrent(librarySession)) return []
      if (!librarySession.libraryId) return visible
      const previous = recentAdmissions.get(event.sender)
      const existing = previous && sourceToken.isLibrarySessionCurrent(previous.librarySession) ? previous.aliasById : new Map()
      const aliasById = new Map(visible.map(entry => [entry.id, existing.get(entry.id) || randomUUID()]))
      recentAdmissions.set(event.sender, { librarySession, aliasById })
      return visible.map(entry => ({ ...entry, id: aliasById.get(entry.id) }))
    } catch {
      return []
    }
  })
  secureHandle(ipcMain, 'import-get-preferred-mode', () => recentSources.getPreferredMode())
  secureHandle(ipcMain, 'import-set-preferred-mode', (_event, mode) => {
    if (typeof mode !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(mode)) return false
    return recentSources.setPreferredMode(mode)
  })
  secureHandle(ipcMain, 'import-discard-recent-source-proof', (event, id) => recentSources.discard(event.sender, id))
  secureHandle(ipcMain, 'import-record-recent-sources', async (event, scanProof, resources) => {
    if (typeof scanProof !== 'string' || !Array.isArray(resources) || resources.length > 5000 ||
        resources.some(item => typeof item?.resourceType !== 'string' || typeof item.resourceId !== 'string')) return false
    try {
      if (!loadSourceRules) return recentSources.record(event.sender, scanProof, resources)
      const librarySession = sourceToken.captureLibrarySession()
      if (!librarySession) return false
      const databasePath = db().getDatabasePath()
      if (!sourceToken.matchesLibraryDatabase(librarySession, databasePath)) return false
      const sourceRules = await loadSourceRules()
      if (!sourceToken.isLibrarySessionCurrent(librarySession)) return false
      const evaluateSource = createSourcePathEvaluator(sourceRules)
      return await recentSources.recordVerified(event.sender, scanProof, resources, async (candidatePath, isDirectory) => {
        const decision = isDirectory ? await evaluateDirectoryTree(candidatePath, evaluateSource) : await evaluateSource(candidatePath)
        return decision.traversable && databasePath === db().getDatabasePath()
      }, async () => JSON.stringify(sourceRules) === JSON.stringify(await loadSourceRules()))
    } catch {
      return false
    }
  })
  secureHandle(ipcMain, 'import-cancel-selected-scan', (event, operationId) => {
    if (!isOperationId(operationId)) return false
    const scan = activeScans.get(event.sender)?.get(operationId)
    scan?.cancel()
    return !!scan
  })

  // One-call native source selection and scan. File/folder paths come from the
  // OS chooser; drop paths are validated by the scanner before traversal.
  secureHandle(ipcMain, 'import-scan-selected-sources', async (event, input) => {
    if (!isPlainObject(input) || !['files', 'folder', 'drop', 'recent'].includes(input.source) || !['page', 'auto'].includes(input.mode)) {
      return sourceErr('INVALID_INPUT', '参数不合法')
    }
    const allowed = ['source', 'mode', 'pageId', 'resourceType', 'paths', 'operationId', 'recentRootId']
    if (rejectExtraSourceFields(input, allowed)) return sourceErr('INVALID_INPUT', '参数不合法')
    if (input.operationId !== undefined && (!Number.isSafeInteger(input.operationId) || input.operationId <= 0)) {
      return sourceErr('INVALID_INPUT', '操作编号无效')
    }
    let policy = null
    if (input.mode === 'page') {
      const resolved = resolvePageImportPolicy(input.pageId, input.resourceType)
      if (!resolved.ok) return sourceErr(resolved.code, resolved.message)
      policy = resolved.policy
    } else if (input.pageId !== undefined || input.resourceType !== undefined) {
      return sourceErr('INVALID_INPUT', '自动识别不接受页面类型')
    }

    if (input.source !== 'recent' && input.recentRootId !== undefined) return sourceErr('INVALID_INPUT', '参数不合法')
    const librarySession = sourceToken.captureLibrarySession()
    if (!librarySession) return sourceErr('SOURCE_TOKEN_REVOKED', '导入来源已失效')
    let scans = activeScans.get(event.sender)
    if (!scans) {
      scans = new Map()
      activeScans.set(event.sender, scans)
    }
    if (scans.has(input.operationId) || scans.size >= 4) return sourceErr('SCAN_BUSY', '已有扫描正在进行')
    const control = createScanControl(event.sender, input.operationId, input.mode === 'page' ? input.resourceType : undefined, librarySession)
    scans.set(input.operationId, control)
    try {
      const databasePath = db().getDatabasePath()
      if (!sourceToken.matchesLibraryDatabase(librarySession, databasePath)) return sourceErr('CANCELLED', '当前资料库已切换')
      let paths = input.paths
      let source = input.source
      let expectedRootIdentity
      const sourceRules = loadSourceRules ? await loadSourceRules() : undefined
      control.checkSession()
      const evaluateSource = loadSourceRules ? createSourcePathEvaluator(sourceRules) : undefined
      if (source === 'drop') {
        if (!isPathList(paths)) return sourceErr('INVALID_INPUT', '来源路径数量无效')
        const drop = authorizedDrops.get(event.sender)
        authorizedDrops.delete(event.sender)
        if (!drop || !sourceToken.isLibrarySessionCurrent(drop.librarySession) || drop.databasePath !== databasePath || drop.expires <= Date.now() || !paths.every(value => drop.paths.has(value))) {
          return sourceErr('SOURCE_SELECTION_FAILED', '请重新拖入文件或文件夹')
        }
      } else if (source === 'recent') {
        if (paths !== undefined || typeof input.recentRootId !== 'string') return sourceErr('INVALID_INPUT', '参数不合法')
        if (!await recentSourcesVisible(databasePath)) return sourceErr('SOURCE_SELECTION_FAILED', '最近来源目录已不可用')
        control.checkSession()
        const admission = recentAdmissions.get(event.sender)
        const recentId = librarySession.libraryId
          ? (admission && sourceToken.isLibrarySessionCurrent(admission.librarySession)
              ? [...admission.aliasById].find(([, alias]) => alias === input.recentRootId)?.[0]
              : undefined)
          : input.recentRootId
        if (!recentId) return sourceErr('SOURCE_SELECTION_FAILED', '最近来源目录已不可用')
        const recentRoot = await recentSources.resolve(recentId, databasePath, librarySession)
        control.checkSession()
        if (!recentRoot) return sourceErr('SOURCE_SELECTION_FAILED', '最近来源目录已不可用')
        source = 'folder'
        paths = [recentRoot.absolutePath]
        expectedRootIdentity = recentRoot.identity
      } else {
        if (paths !== undefined) return sourceErr('INVALID_INPUT', '参数不合法')
        try {
          const { BrowserWindow, dialog } = require('electron')
          const parent = BrowserWindow.fromWebContents(event.sender)
          if (!parent || parent.isDestroyed()) return sourceErr('SOURCE_SELECTION_FAILED', '主窗口不可用')
          const properties = input.source === 'files' ? ['openFile', 'multiSelections'] : ['openDirectory']
          const extensions = (policy?.extensions || []).filter(value => value !== '*' && value !== '<folder>').map(value => value.replace(/^\./, '').toLowerCase())
          const filters = input.source === 'files' && extensions.length
            ? [{ name: '支持的文件', extensions }, { name: '所有文件', extensions: ['*'] }]
            : undefined
          const result = await dialog.showOpenDialog(parent, {
            title: input.source === 'files' ? '选择导入文件' : '选择导入文件夹',
            properties,
            ...(filters ? { filters } : {}),
          })
          if (result.canceled || !result.filePaths?.length) return sourceErr('CANCELLED', '已取消选择')
          paths = result.filePaths
        } catch (_) {
          return sourceErr('SOURCE_SELECTION_FAILED', '文件选择器不可用')
        }
      }

      control.checkSession()
      control.check()
      const result = await importScanner.scanSelectedSources({
        source,
        mode: input.mode,
        ...(input.mode === 'page' ? { pageId: input.pageId, resourceType: input.resourceType } : {}),
        paths,
      }, { includeMixedPackageScan: input.mode === 'auto', includeSelectedRoots: true, expectedRootIdentity, control, evaluateSource })
      control.checkSession()
      if (!result.success) return result

      control.finish()
      // Let the renderer respond to the final progress update before issuing tokens.
      await new Promise(resolve => setImmediate(resolve))
      if (input.source === 'recent' && !await recentSourcesVisible(databasePath)) return sourceErr('CANCELLED', '最近来源目录已不可用')
      control.check()
      if (databasePath !== db().getDatabasePath()) return sourceErr('CANCELLED', '当前资料库已切换')
      if (loadSourceRules && JSON.stringify(sourceRules) !== JSON.stringify(await loadSourceRules())) {
        return sourceErr('CANCELLED', '来源规则已更新，请重新扫描')
      }
      control.checkSession()

      const packageScanInput = result.mixedPackageScanInput
      const selectedRoots = result.selectedRoots
      delete result.mixedPackageScanInput
      delete result.selectedRoots
      const finish = (albumPaths = []) => {
        control.checkSession()
        const scanProof = recentSources.issue(
          event.sender, databasePath, selectedRoots, packageScanInput?.candidates || result.candidates, albumPaths, librarySession,
        )
        return scanProof ? { ...result, scanProof } : result
      }
      if (input.mode === 'page' && input.resourceType === 'Video' && selectedRoots.length === 1 && paths.length === 1) {
        const folder = selectedRoots[0].absolutePath
        const authorized = sourceToken.createSourceToken(
          { webContentsId: event.sender.id }, 'folder', input.pageId, input.resourceType,
          { policyId: policy.policyId, policyVersion: SCAN_POLICY_VERSION, strategy: policy.strategy, extensionsSnapshot: policy.extensions },
          folder, path.basename(folder), '', librarySession,
        )
        if (!authorized.ok) return sourceErr(authorized.code, '来源授权失败')
        result.sourceToken = authorized.sourceToken
      }
      if (input.mode !== 'auto' || !packageScanInput) return finish()

      let packageDrafts = mixedPackageScanner.buildPackageDrafts({
        rootPath: result.rootPath,
        candidates: packageScanInput.candidates,
        completeDirectoryRoots: packageScanInput.completeDirectoryRoots,
      })
      if (evaluateSource) {
        const approved = []
        for (const draft of packageDrafts) {
          const selectedFolder = packageScanInput.authorizedSources.some(source => {
            if (source.kind !== 'folder') return false
            const relative = path.relative(source.absolutePath, draft.key)
            return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)
          })
          const policy = selectedFolder
            ? await evaluateDirectoryTree(draft.key, evaluateSource, () => control.checkpoint()).catch(() => null)
            : await evaluateSource(draft.key)
          control.check()
          if (policy?.traversable && policy.allowsAggregate) approved.push(draft)
        }
        packageDrafts = approved
      }
      if (packageDrafts.length === 0) return finish()
      if (!Number.isSafeInteger(input.operationId) || input.operationId <= 0) {
        return sourceErr('INVALID_INPUT', '缺少有效的导入操作编号')
      }

      await new Promise(resolve => setImmediate(resolve))
      if (input.source === 'recent' && !await recentSourcesVisible(databasePath)) return sourceErr('CANCELLED', '最近来源目录已不可用')
      control.check()
      if (databasePath !== db().getDatabasePath()) return sourceErr('CANCELLED', '当前资料库已切换')
      if (loadSourceRules && JSON.stringify(sourceRules) !== JSON.stringify(await loadSourceRules())) {
        return sourceErr('CANCELLED', '来源规则已更新，请重新扫描')
      }
      control.checkSession()

      // The selected-source scan already validated each path in main. This
      // opaque source token binds the resulting manifest to that exact sender;
      // commit IPC later accepts only manifest candidate/package IDs.
      let trustedRoot
      try {
        // Use one actual approved selection as the token anchor. A disjoint
        // multi-source drop may have no common directory; exact authorized
        // source roots are retained in the manifest instead.
        const anchor = packageScanInput.authorizedSources[0]?.absolutePath
        if (!anchor) throw new Error('NO_ANCHOR')
        const realAnchor = fs.realpathSync(anchor)
        const anchorStat = fs.statSync(realAnchor)
        trustedRoot = anchorStat.isDirectory() ? realAnchor : path.dirname(realAnchor)
        if (!fs.statSync(trustedRoot).isDirectory()) throw new Error('NOT_A_DIRECTORY')
      } catch (_) {
        return sourceErr('SOURCE_SELECTION_FAILED', '来源目录已不可用')
      }
      const autoSnapshot = {
        policyId: mixedPackageScanner.SMART_AUTO_POLICY_ID,
        policyVersion: 1,
        strategy: 'all-files',
        extensionsSnapshot: CLASS_IMPORT_POLICY.Other.extensions.slice(),
      }
      const authorizedSource = sourceToken.createSourceToken(
        { webContentsId: event.sender.id }, 'folder', 'other', 'Other', autoSnapshot,
        trustedRoot, path.basename(trustedRoot), '', librarySession,
      )
      if (!authorizedSource.ok) {
        return sourceErr(authorizedSource.code, authorizedSource.code === 'SOURCE_TOKEN_CAPACITY_EXCEEDED'
          ? '当前打开的导入流程过多，请关闭其他导入流程后重试'
          : '来源授权失败')
      }

      const mixedPackageManifest = mixedPackageScanner.createMixedPackageManifest({
        ownerId: event.sender.id,
        sourceToken: authorizedSource.sourceToken,
        operationId: input.operationId,
        rootPath: trustedRoot,
        candidates: packageScanInput.candidates,
        completeDirectoryRoots: packageScanInput.completeDirectoryRoots,
        authorizedSources: packageScanInput.authorizedSources,
        drafts: packageDrafts,
      })
      if (!mixedPackageManifest) {
        sourceToken.revokeSource(authorizedSource.sourceToken, 'manifest-failed')
        return sourceErr('PACKAGE_SCAN_FAILED', '智能分组扫描失败，请重新选择来源')
      }

      const candidateIdByPath = new Map(mixedPackageManifest.candidates.map(entry => [
        mixedPackageScanner.normalizePathForComparison(entry.candidate.absolutePath),
        entry.candidateId,
      ]))
      result.candidates = result.candidates.map(candidate => {
        const candidateId = candidateIdByPath.get(mixedPackageScanner.normalizePathForComparison(candidate.absolutePath))
        return candidateId ? { ...candidate, candidateId } : candidate
      })
      result.sourceToken = authorizedSource.sourceToken
      result.mixedPackageManifest = mixedPackageManifest
      const compiled = mixedPackageScanner.inspectMixedPackageManifest(
        mixedPackageManifest.manifestToken, event.sender.id, authorizedSource.sourceToken, input.operationId,
      )
      const eligibleAlbumPaths = compiled.ok
        ? compiled.manifest.packages.filter(pkg => pkg.albumEligible).map(pkg => pkg.albumPath)
        : []
      return finish(eligibleAlbumPaths)
    } catch (_) {
      return control.cancelled ? sourceErr('CANCELLED', '已取消扫描') : sourceErr('SCAN_ERROR', '扫描处理失败')
    } finally {
      scans.delete(input.operationId)
    }
  })

  // 从单一文件 source token 构建候选（不回传路径；token 是唯一授权依据）
  secureHandle(ipcMain, 'import-build-file-candidate', async (event, input) => {
    if (!isPlainObject(input) || typeof input.sourceToken !== 'string' || !input.sourceToken) {
      return { success: false, code: 'INVALID_INPUT', message: '参数不合法' }
    }
    if (rejectExtraSourceFields(input, ['sourceToken'])) return { success: false, code: 'INVALID_INPUT', message: '参数不合法' }
    const alive = sourceToken.assertSourceAlive(input.sourceToken, event.sender.id)
    if (!alive.ok) return sourceErr(alive.code, alive.code === 'SOURCE_TOKEN_EXPIRED' ? '来源授权已过期，请重新选择' : (alive.code === 'SOURCE_TOKEN_REVOKED' ? '导入来源已取消' : '导入来源不存在'));
    const src = alive.source
    if (src.policySnapshot?.policyId === mixedPackageScanner.SMART_AUTO_POLICY_ID) {
      return sourceErr('SOURCE_TOKEN_KIND_MISMATCH', '该来源仅用于确认已扫描的混合包')
    }
    if (src.kind !== 'file') return sourceErr('SOURCE_TOKEN_KIND_MISMATCH', '该来源不是文件')
    let sourcePolicy
    try {
      const evaluateSource = await sourceEvaluator()
      if (!sourceToken.isLibrarySessionCurrent(src.librarySession)) return sourceErr('SOURCE_TOKEN_REVOKED', '导入来源已失效')
      sourcePolicy = await evaluateSource?.(src.realPath)
      const stillAlive = sourceToken.assertSourceAlive(input.sourceToken, event.sender.id)
      if (!stillAlive.ok) return sourceErr(stillAlive.code, '导入来源已失效')
      if (sourcePolicy && !sourcePolicy.traversable) return sourceErr('SOURCE_REVIEW_REQUIRED', '所选来源需要审核')
    } catch {
      return sourceErr('SOURCE_REVIEW_REQUIRED', '所选来源需要审核')
    }
    let stat
    try { stat = fs.statSync(src.realPath) } catch (_) { return sourceErr('FILE_CHANGED', '文件已被移动或删除') }
    if (!stat.isFile()) return sourceErr('FILE_CHANGED', '文件已被移动或删除')
    const ext = path.extname(src.realPath).toLowerCase()
    const accepted = src.policySnapshot.extensionsSnapshot
    const isAccepted = accepted.includes('*') || accepted.some(e => e && e !== '<folder>' && e.toLowerCase() === ext.toLowerCase())
    if (!isAccepted) return sourceErr('EXTENSION_NOT_ACCEPTED', '文件类型不被接受')
    const candidate = importScanner._internal.markLauncherNoise({ absolutePath: src.realPath, relativePath: path.basename(src.realPath), kind: 'file', name: path.basename(src.realPath), extension: ext, suggestedResourceType: null, warning: null }, src.canonicalPageResourceType)
    if (sourcePolicy) candidate.contentRating = sourcePolicy.contentRating
    return { success: true, candidate }
  })
}

module.exports = {
  registerIpcHandlers,
}
