# Phase 11 Design Report v6: 分类文件夹独立 Electron 窗口

> **版本**: v6 (Codex 第五轮定点修正)
> **状态**: 实施前设计，待 Codex 审批
> **日期**: 2026-07-26
> **平台**: **仅 Windows**
> **项目路径**: `green-resources-manager/`
> **Electron**: 29.x · **Vue Router**: 4.x (createWebHashHistory)
> **约束**: 禁止修改项目代码 · 禁止 git 写操作 · 仅调查与设计

---

## v5 → v6 定点修正

| # | 问题 | v5 | v6 |
|---|---|---|---|
| 1 | executeGuardedResourceAction 返回 void | `return guardResult` (不符合 Promise\<void\> 契约) | 局部变量捕获 handlerResult；ok:false 时 throw 通知 Coordinator |
| 2 | overrideHandlerName | 修改 resource.constructor | 作为 executeActionHandler 显式参数 |
| 3 | openFolderHandler 二次守卫 | 内部调用 executeGuardedResourceAction | 只消费外层 resolvedPath |
| 4 | 音频确认 | 两个 timer + 手写 Promise | 修改 audioPlaybackConfirmation.ts 新增 `waitForAudioPlaybackConfirmation` |
| 5 | 漫画/单图 | loadAlbumPages 不返回结果 | 返回 `{ok,pageCount,code?}` + 接收 resolvedPath |
| 6 | handler 注册 | 无 descriptor | registerActionHandler(name, handler, { activityAction }) |
| 7 | preload helper | 文件名含糊 | `electron/utils/resolve-preload-path.js` |
| 8 | 文件清单 | 缺失项 | 补全 |

---

## 一、executeActionHandler: 适配 Promise\<void\> 契约

### 1.1 事实

`src/services/executeGuardedResourceAction.ts` L45:
```ts
export type ResourceAction = (resolvedPath: string) => Promise<void>
```

`executeGuardedResourceAction` 返回 `Promise<void>`。callback 的返回值被丢弃。不能把 handler 返回值当作 guard 返回值。

### 1.2 方案: 局部变量 + throw 通知

```ts
export async function executeActionHandler(
  resource: any,
  context: ActionHandlerContext,
  overrideHandlerName?: string,
): Promise<ActionExecutionResult> {
  const handlerName =
    overrideHandlerName ??
    (typeof resource.constructor?.getActionHandlerName === 'function'
      ? resource.constructor.getActionHandlerName()
      : null)

  if (!handlerName) {
    return { ok: false, code: 'HANDLER_NOT_FOUND' }
  }

  const handler = getActionHandler(handlerName)
  if (!handler) {
    return { ok: false, code: 'HANDLER_NOT_FOUND' }
  }

  const resourceType = BaseResources.extractPrimitiveValue(
    resource.resourceType?.value || resource.resourceType,
  ) || ''

  let handlerResult: ActionExecutionResult | null = null

  try {
    await executeGuardedResourceAction(
      resource,
      resourceType,
      async (resolvedPath) => {
        const result = await handler(resource, context, resolvedPath)

        if (!isValidActionExecutionResult(result)) {
          handlerResult = { ok: false, code: 'INVALID_HANDLER_RESULT' }
          const err = new Error('INVALID_HANDLER_RESULT')
          ;(err as any).code = 'INVALID_HANDLER_RESULT'
          throw err
        }

        handlerResult = result

        // handler 返回失败 → 通知 Coordinator pendingAction 失败
        if (!result.ok) {
          const err = new Error(result.code || 'ACTION_FAILED')
          ;(err as any).code = result.code || 'ACTION_FAILED'
          throw err
        }
      },
    )

    // 守卫正常完成 + callback 执行成功
    if (handlerResult?.ok) {
      return handlerResult
    }

    // 守卫正常完成但 callback 未执行 (同 resourceKey 共享 Coordinator Promise)
    // 声明动作由注册 descriptor 提供
    const declaredAction = getDeclaredActivityAction(handlerName)
    return declaredAction
      ? { ok: true, action: declaredAction }
      : { ok: false, code: 'INVALID_HANDLER_RESULT' }
  } catch (error: any) {
    // 守卫异常 (CANCELLED/RESOLVE_FAILED/BUSY/...)
    // 或 handler throw
    // 此时 handlerResult 已设置
    return {
      ok: false,
      code: error?.code || 'ACTION_FAILED',
    }
  }
}
```

### 1.3 isValidActionExecutionResult

```ts
function isValidActionExecutionResult(v: any): v is ActionExecutionResult {
  return v && typeof v === 'object' && 'ok' in v && typeof v.ok === 'boolean'
}
```

### 1.4 DEDUPED 语义

当同一 resourceKey 的两个并发调用共享 Coordinator 的 pendingAction Promise 时:
- 第一个调用的 callback 执行 → `handlerResult` 被设置
- 第二个调用的 callback **不执行** → handlerResult 仍为 null
- 守卫正常完成 → handlerResult?.ok 为 false → 走 DEDUPED 分支
- `getDeclaredActivityAction(handlerName)` 返回注册 descriptor 中的 activityAction
- 返回 `{ ok: true, action: declaredAction }` — 不重复执行动作，但报告成功

这是正确的行为: 同一资源已被另一个调用成功处理。

---

## 二、overrideHandlerName 显式参数

### 2.1 设计

`executeActionHandler` 新增第三个参数 `overrideHandlerName?: string`。

GenericResourceView:
```ts
const result = await executeActionHandler(
  resource,
  context,
  options?.handlerName,  // 显式传入，不修改 constructor
)
```

**删除 v5 的 constructor 修改代码。**

### 2.2 并发测试要求

- 调用 A: 普通 launchExecutable
- 调用 B: override launchWithLocale
- 两者同时执行
- A 和 B 选择正确 handler
- resource.constructor 在 A、B 前后完全一致
- 两者都经过 StorageBinding 守卫

---

## 三、openFolderHandler: 禁止二次守卫

### 3.1 设计

```ts
export const openFolderHandler: ActionHandler = async (
  resource,
  context,
  resolvedPath,
) => {
  // resolvedPath 来自 executeActionHandler → executeGuardedResourceAction
  // 不在此 handler 内再次调用 executeGuardedResourceAction
  if (!resolvedPath) {
    return { ok: false, code: 'NO_PATH' }
  }

  const api = (window as any).electronAPI
  if (!context.isElectronEnvironment || !api?.openFolder) {
    return { ok: false, code: 'API_NOT_AVAILABLE' }
  }

  const result = await api.openFolder(resolvedPath)
  if (!result?.success) {
    return { ok: false, code: 'OPEN_FAILED' }
  }

  return { ok: true, action: 'open' }
}

registerActionHandler('openFolder', openFolderHandler, { activityAction: 'open' })
```

### 3.2 不调用

- 不调用 `executeGuardedResourceAction`
- 不调用 `executeResourceFolderAction` (该函数内部也会再次调用 executeGuardedResourceAction → 双重守卫)
- resolvedPath 只作为局部变量，不写回 resource/模型/数据库

### 3.3 测试要求

- DRIVE_NOT_CONNECTED → Coordinator → retry/rebind → openFolder 只调用一次
- 不存在自等待 / 双重守卫
- 0 unhandled rejection

---

## 四、音频确认: 单一 Promise Helper

### 4.1 修改 audioPlaybackConfirmation.ts

新增:

```ts
/**
 * 等待音频播放确认。
 * 先调用此函数注册监听器，再 dispatch 'global-play-audio'。
 *
 * @param requestId 期望的 requestId
 * @param timeoutMs 超时毫秒数 (默认 5000)
 * @returns Promise<boolean> true=确认匹配, false=超时
 */
export function waitForAudioPlaybackConfirmation(
  requestId: string,
  timeoutMs: number = 5000,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false

    const listener = (e: Event) => {
      const detail = (e as CustomEvent).detail as AudioConfirmationDetail | undefined
      if (!detail || detail._activityRequestId !== requestId || settled) return
      settled = true
      clearTimeout(timeout)
      window.removeEventListener(CONFIRM_EVENT, listener)
      resolve(true)
    }

    const timeout = setTimeout(() => {
      if (settled) return
      settled = true
      window.removeEventListener(CONFIRM_EVENT, listener)
      resolve(false)
    }, timeoutMs)

    window.addEventListener(CONFIRM_EVENT, listener)
  })
}
```

保留现有 `createAudioConfirmationListener` 兼容已有测试。

### 4.2 playAudioHandler 使用

```ts
export const playAudioHandler: ActionHandler = async (resource, context, resolvedPath) => {
  // ... 路径检查 + 统计更新 ...

  const activityRequestId = `audio_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

  // 1. 先注册监听器
  const confirmationPromise = waitForAudioPlaybackConfirmation(activityRequestId, 5000)

  // 2. 再 dispatch 播放事件
  window.dispatchEvent(new CustomEvent('global-play-audio', {
    detail: {
      id: resourceId,
      name: resourceName,
      filePath,
      // ... 所有现有字段 ...
      activityRequestId,
    },
  }))

  // 3. 等待确认
  const confirmed = await confirmationPromise

  if (confirmed) {
    notify.native('开始播放', `正在播放: ${resourceName}`)
    if (context.closeDetail) context.closeDetail()
    return { ok: true, action: 'play' }
  }

  return { ok: false, code: 'PLAY_TIMEOUT' }
}
```

### 4.3 GlobalAudioPlayer 行为不变

`GlobalAudioPlayer.vue` L328: `dispatchAudioPlaybackConfirmed(candidate.activityRequestId || null)` — 只在 `audioElement.play()` 成功后调用。play 失败不确认。这个行为不变。

### 4.4 测试要求

- 先注册 listener，再 dispatch
- 匹配 → resolve(true) → listener + timeout 已清理
- 超时 → resolve(false) → listener 已移除
- 错误 requestId → 不匹配 → 超时 → resolve(false)
- play 失败不确认 → timeout → resolve(false)
- 不产生第二个 timer
- 0 unhandled rejection

---

## 五、漫画/单图加载: 返回结果 + resolvedPath

### 5.1 ActionHandlerContext 修改

```ts
// src/utils/ResourceActionHandlers.ts ActionHandlerContext:
loadAlbumPages?: (
  resolvedPath?: string,
) => Promise<{
  ok: boolean
  pageCount: number
  code?: string
}>
```

### 5.2 GenericResourceView.loadAlbumPages 修改

```ts
loadAlbumPages: async (resolvedPath?: string) => {
  if (!currentAlbum.value) {
    return { ok: false, pageCount: 0, code: 'NO_ALBUM' }
  }

  const canonicalPath = BaseResources.extractPrimitiveValue(
    currentAlbum.value.resourcePath?.value || currentAlbum.value.resourcePath,
  )

  // 使用 resolvedPath (守卫解析后的路径) 或 canonicalPath
  const resourcePath = resolvedPath || canonicalPath

  if (!resourcePath) {
    return { ok: false, pageCount: 0, code: 'NO_PATH' }
  }

  // 单图
  const singleImageExt = /\.(jpg|jpeg|png|gif|bmp|webp|svg|ico|tiff|tif|heic|heif)$/i
  if (singleImageExt.test(resourcePath.trim())) {
    pages.value = [resourcePath]
    return { ok: true, pageCount: 1 }
  }

  // CBZ/ZIP
  const cbzExt = /\.(cbz|zip)$/i
  if (cbzExt.test(resourcePath.trim()) && isElectronEnvironment.value && window.electronAPI?.listImageFilesInArchive) {
    try {
      const resp = await window.electronAPI.listImageFilesInArchive(resourcePath)
      if (resp.success && Array.isArray(resp.files) && resp.files.length > 0) {
        const base = `archive:///${resourcePath.replace(/\\/g, '/')}`
        pages.value = resp.files.map((entry: string) => `${base}#${encodeURIComponent(entry)}`)
        return { ok: true, pageCount: pages.value.length }
      }
      return { ok: false, pageCount: 0, code: resp.success ? 'EMPTY_ARCHIVE' : 'LOAD_FAILED' }
    } catch (err) {
      pages.value = []
      return { ok: false, pageCount: 0, code: 'LOAD_FAILED' }
    }
  }

  // 目录
  try {
    if (isElectronEnvironment.value && window.electronAPI?.listImageFiles) {
      const resp = await window.electronAPI.listImageFiles(resourcePath)
      if (resp.success && Array.isArray(resp.files) && resp.files.length > 0) {
        pages.value = resp.files
        return { ok: true, pageCount: pages.value.length }
      }
      return { ok: false, pageCount: 0, code: resp.success ? 'EMPTY_DIR' : 'LOAD_FAILED' }
    }
    return { ok: false, pageCount: 0, code: 'API_NOT_AVAILABLE' }
  } catch (err) {
    pages.value = []
    return { ok: false, pageCount: 0, code: 'LOAD_FAILED' }
  }
}
```

### 5.3 openAlbumHandler / openImageHandler 修改

```ts
export const openAlbumHandler: ActionHandler = async (resource, context, resolvedPath) => {
  try {
    // ... setCurrentAlbum / setCurrentPageIndex / clearPages ...

    if (context.updateViewInfo) {
      try { await context.updateViewInfo(resource) } catch { /* 不阻止 */ }
    }

    // 接收守卫传入的 resolvedPath
    let pageResult: { ok: boolean; pageCount: number }
    if (context.loadAlbumPages) {
      pageResult = await context.loadAlbumPages(resolvedPath)
    } else {
      return { ok: false, code: 'READ_FAILED' }
    }

    if (!pageResult.ok || pageResult.pageCount === 0) {
      return { ok: false, code: pageResult.code || 'READ_FAILED' }
    }

    if (context.showComicViewer) {
      context.showComicViewer(true)
    }

    return { ok: true, action: 'read' }
  } catch (error) {
    const resourceName = BaseResources.extractPrimitiveValue(resource.name?.value || resource.name)
    notify.toast('error', '打开失败', `无法打开 "${resourceName}"`)
    return { ok: false, code: 'READ_FAILED' }
  }
}

export const openImageHandler: ActionHandler = (resource, context, resolvedPath) => {
  return openAlbumHandler(resource, context, resolvedPath)
}
```

### 5.4 测试要求

- canonicalPath 不存在但 resolvedPath 可用 → 使用 resolvedPath
- resolvedPath 不写回 currentAlbum.resourcePath
- list API 失败 → 不显示阅读器 → 不记录 read
- 0 页 → 不记录 read
- 成功加载 >0 页 → 显示阅读器 → 记录 read

---

## 六、Handler 注册 Descriptor

### 6.1 修改 registerActionHandler

```ts
interface ActionHandlerDescriptor {
  activityAction?: 'open' | 'play' | 'read'
}

const actionHandlerDescriptors = new Map<string, ActionHandlerDescriptor>()

function registerActionHandler(
  handlerName: string,
  handler: ActionHandler,
  descriptor?: ActionHandlerDescriptor,
): void {
  actionHandlers.set(handlerName, handler)
  if (descriptor) {
    actionHandlerDescriptors.set(handlerName, descriptor)
  }
}

function getDeclaredActivityAction(
  handlerName: string,
): 'open' | 'play' | 'read' | null {
  return actionHandlerDescriptors.get(handlerName)?.activityAction ?? null
}
```

### 6.2 注册调用

```ts
registerActionHandler('launchExecutable', launchExecutableHandler, { activityAction: 'open' })
registerActionHandler('launchDefault',     launchDefaultHandler,     { activityAction: 'open' })
registerActionHandler('launchWithLocale',  launchWithLocaleHandler,  { activityAction: 'open' })
registerActionHandler('openAlbum',         openAlbumHandler,         { activityAction: 'read' })
registerActionHandler('openNovelReader',   openNovelReaderHandler,   { activityAction: 'read' })
registerActionHandler('openWebsite',       openWebsiteHandler,       { activityAction: 'open' })
registerActionHandler('playAudio',         playAudioHandler,         { activityAction: 'play' })
registerActionHandler('playVideo',         playVideoHandler,         { activityAction: 'play' })
registerActionHandler('openImage',         openImageHandler,         { activityAction: 'read' })
registerActionHandler('openFolder',        openFolderHandler,        { activityAction: 'open' })
```

不维护独立的 handlerName → action 映射表。`getDeclaredActivityAction` 从同一注册表读取。

---

## 七、preload Helper: 唯一文件名

```js
// electron/utils/resolve-preload-path.js

const path = require('path')
const { app } = require('electron')

/**
 * @param {boolean} isDev
 * @returns {string}
 */
function resolvePreloadPath(isDev) {
  if (isDev) {
    return path.join(__dirname, '../preload.js')
  }
  const fs = require('fs')
  const appPath = app.getAppPath()
  const possiblePaths = [
    path.join(appPath, 'electron', 'preload.js'),
    path.join(appPath, 'preload.js'),
    path.join(__dirname, '../preload.js'),
  ]
  const found = possiblePaths.find(p => fs.existsSync(p))
  if (!found) {
    console.warn('[resolve-preload-path] not found:', possiblePaths)
  }
  return found || possiblePaths[0]
}

module.exports = { resolvePreloadPath }
```

main-window.js 和 folder-window.js 均 `require('../utils/resolve-preload-path')`。

---

## 八、完整测试矩阵 (v6)

### 8.1 新增套件

#### T20: executeActionHandler 契约 (~8 tests)

| ID | 测试 |
|---|---|
| EAC-01 | handler ok:true → guard 完成 → 返回 { ok:true, action } |
| EAC-02 | handler ok:false + throw → Coordinator 收到 ACTION_FAILED → 返回 { ok:false } |
| EAC-03 | 同 resourceKey 共享 Coordinator Promise → callback 只执行一次 → 第二调用返回 DEDUPED |
| EAC-04 | DEDUPED 返回注册 descriptor 中的 action |
| EAC-05 | 无 descriptor → DEDUPED 返回 INVALID_HANDLER_RESULT |
| EAC-06 | CANCELLED → { ok:false } → handlerResult 不设置 |
| EAC-07 | handler 返回非 ActionExecutionResult → INVALID_HANDLER_RESULT |
| EAC-08 | overrideHandlerName 作为参数传入 → 不修改 constructor |

#### T21: 音频确认 (~5 tests)

| ID | 测试 |
|---|---|
| AFC-01 | 先注册 listener → 再 dispatch → 匹配 → resolve(true) → listener+timeout 已清理 |
| AFC-02 | 超时 → resolve(false) → listener 已移除 → 无第二个 timer |
| AFC-03 | 错误 requestId → 不匹配 → timeout → resolve(false) |
| AFC-04 | GlobalAudioPlayer play 失败不确认 → timeout → resolve(false) |
| AFC-05 | 快速确认 + 重复事件 → 只 settle 一次 |

#### T22: 漫画/单图加载 (~4 tests)

| ID | 测试 |
|---|---|
| ALB-01 | canonicalPath 不存在 → 使用 resolvedPath → 加载成功 → showComicViewer → { ok:true, action:'read' } |
| ALB-02 | listImageFiles 失败 → { ok:false } → 不显示阅读器 → 不记录 read |
| ALB-03 | 0 页 → { ok:false } → 不显示阅读器 → 不记录 read |
| ALB-04 | resolvedPath 不写回 currentAlbum.resourcePath |

#### T23: other handler tests (~4)

| ID | 测试 |
|---|---|
| OHF-01 | openFolder → 不调用 executeGuardedResourceAction (仅消费 resolvedPath) |
| OHF-02 | DRIVE_NOT_CONNECTED → Coordinator retry/rebind → openFolder shell API 只调用一次 |
| OHF-03 | override launchWithLocale + 普通 launchExecutable 同时执行 → constructor 不变 |
| OHF-04 | 两者都经过 StorageBinding 守卫 |

### 8.2 完整清单

| # | 文件 | it 数 |
|---|---|---|
| T1 | `folder-window.spec.ts` | 15 |
| T2 | `folder-window-pending-opens.spec.ts` | 6 |
| T3 | `folder-window-entry-identity.spec.ts` | 8 |
| T4 | `folder-window-shutdown.spec.ts` | 5 |
| T5 | `folder-window-lifecycle-sync.spec.ts` | 6 |
| T6 | `folder-window-ipc.spec.ts` | 5 |
| T7 | `folder-window-preload-contract.spec.ts` | 4 |
| T8 | `folder-window-route.spec.ts` | 12 |
| T9 | `folder-window-page.spec.ts` | 8 |
| T10 | `folder-window-scoped-grv.spec.ts` | 8 |
| T11 | `folder-window-persistence.spec.ts` | 5 |
| T12 | `folder-window-app-shell.spec.ts` | 7 |
| T13 | `folder-window-action-chains.spec.ts` | 8 |
| T14 | `folder-window-favorite.spec.ts` | 3 |
| T15 | `folder-window-storage-guard.spec.ts` | 4 |
| T16 | `folder-window-activity-recording.spec.ts` | 7 |
| T17 | `folder-window-snapshot-race.spec.ts` | 5 |
| T18 | `folder-window-url-validation.spec.ts` | 5 |
| T19 | `folder-window-handler-results.spec.ts` | 14 |
| T20 | `folder-window-open-no-reject.spec.ts` | 3 |
| T21 | `folder-window-eac-contract.spec.ts` | 8 |
| T22 | `folder-window-audio-confirm.spec.ts` | 5 |
| T23 | `folder-window-album-load.spec.ts` | 4 |
| T24 | `folder-window-other-handlers.spec.ts` | 4 |
| **合计** | | **159** |

---

## 九、文件清单

### 9.1 新增文件

| # | 文件 | 类型 |
|---|---|---|
| 1 | `electron/window/folder-window.js` | 主进程 |
| 2 | `electron/utils/resolve-preload-path.js` | 主进程 |
| 3 | `src/pages/FolderWindowPage.vue` | Vue 页面 |
| 4 | `src/constants/folderConstants.ts` | TS 常量 |
| 5 | `src/tests/folder-window.spec.ts` | T1 |
| 6 | `src/tests/folder-window-pending-opens.spec.ts` | T2 |
| 7 | `src/tests/folder-window-entry-identity.spec.ts` | T3 |
| 8 | `src/tests/folder-window-shutdown.spec.ts` | T4 |
| 9 | `src/tests/folder-window-lifecycle-sync.spec.ts` | T5 |
| 10 | `src/tests/folder-window-ipc.spec.ts` | T6 |
| 11 | `src/tests/folder-window-preload-contract.spec.ts` | T7 |
| 12 | `src/tests/folder-window-route.spec.ts` | T8 |
| 13 | `src/tests/folder-window-page.spec.ts` | T9 |
| 14 | `src/tests/folder-window-scoped-grv.spec.ts` | T10 |
| 15 | `src/tests/folder-window-persistence.spec.ts` | T11 |
| 16 | `src/tests/folder-window-app-shell.spec.ts` | T12 |
| 17 | `src/tests/folder-window-action-chains.spec.ts` | T13 |
| 18 | `src/tests/folder-window-favorite.spec.ts` | T14 |
| 19 | `src/tests/folder-window-storage-guard.spec.ts` | T15 |
| 20 | `src/tests/folder-window-activity-recording.spec.ts` | T16 |
| 21 | `src/tests/folder-window-snapshot-race.spec.ts` | T17 |
| 22 | `src/tests/folder-window-url-validation.spec.ts` | T18 |
| 23 | `src/tests/folder-window-handler-results.spec.ts` | T19 |
| 24 | `src/tests/folder-window-open-no-reject.spec.ts` | T20 |
| 25 | `src/tests/folder-window-eac-contract.spec.ts` | T21 |
| 26 | `src/tests/folder-window-audio-confirm.spec.ts` | T22 |
| 27 | `src/tests/folder-window-album-load.spec.ts` | T23 |
| 28 | `src/tests/folder-window-other-handlers.spec.ts` | T24 |

**4 非测试 + 24 测试 = 28 新增文件**

### 9.2 修改文件

| # | 文件 | 修改 |
|---|---|---|
| 1 | `electron/main.js` | 引入 folder-window + resolve-preload-path；configure + registerIpcHandlers + lifecycleCallbacks |
| 2 | `electron/window/main-window.js` | preloadPath 改用 `resolvePreloadPath(isDev)` |
| 3 | `electron/ipc/resource-folder-handlers.js` | registerFolderIpcHandlers 新增 lifecycleCallbacks 参数 |
| 4 | `electron/preload.js` | 新增 openFolderWindow |
| 5 | `public/preload.js` | 新增 openFolderWindow |
| 6 | `src/global.d.ts` | 新增 openFolderWindow 类型 + FolderWindowScope import |
| 7 | `src/router/index.ts` | 新增 `/folder/:folderId` 路由 + afterEach 跳过 |
| 8 | `src/App.vue` | 两套互斥 shell |
| 9 | `src/components/GenericResourceView.vue` | folderWindowScope prop + scoped 加载/保存 + handleFolderClick 分流 + showDetail 活动记录 + handleResourceAction ActionExecutionResult + loadAlbumPages 返回结果 |
| 10 | `src/components/ResourceFolderCard.vue` | 右键菜单 openFolderInWindow |
| 11 | `src/components/ExpandableResourceFolderCard.vue` | 右键菜单 openFolderInWindow |
| 12 | `src/types/ResourceFolder.ts` | FolderWindowScope 接口 |
| 13 | `src/utils/ResourceActionHandlers.ts` | ActionExecutionResult；ActionHandler 签名；executeActionHandler(含 overrideHandlerName)；所有 handler 返回 ActionExecutionResult；registerActionHandler(含 descriptor)；openFolderHandler 新增；playAudio 确认链；loadAlbumPages context 类型；openWebsite 删除 window.open 降级 |
| 14 | `src/utils/audioPlaybackConfirmation.ts` | 新增 `waitForAudioPlaybackConfirmation` |

**14 修改文件**

### 9.3 复用不修改

`src/services/executeGuardedResourceAction.ts` — 保持 `Promise<void>`，不修改。
`electron/database/resource-folder-repository.js`、`electron/database/sqlite.js` — 不修改。

---

> **v6 报告完成。** 仅 Windows。未修改项目代码。等待 Codex 验收。
