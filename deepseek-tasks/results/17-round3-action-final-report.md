# 第 17 阶段 Round 3 动作最终整改报告

- **依据**：Round 3 最终阻塞问题任务书（搜索结果打开必须复用完整生产动作上下文）
- **日期**：2026-08-03
- **状态**：阻塞问题解决，等待 Codex 验收
- **基线**：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；pushurl `DISABLED`；push.default `nothing`

---

## 一、方案选择与理由

**选择方案 B：权威引用 + 一次性 `action=open` 标记的深链**（复用 GenericResourceView 完整生产动作上下文）。

**为什么不用 A（抽共享动作宿主）**：GenericResourceView（3200+ 行）的动作上下文依赖组件内部状态——`items`/`saveData`/`pages`/`currentAlbum`/`showComicViewer`/`currentReadingNovel`/`showNovelReader`/`showEbookReaderV2`/`gameRunningStore`/`resourcePage`/`recordActivityFromParts` 等。抽取意味着重构已验收组件，且搜索中心自身没有阅读器组件（ComicViewer/NovelReader/EbookReaderV2 只存在于 GenericResourceView 模板）——方案 A 必须复制第二套阅读器 UI，违背"最小、安全"。

**方案 B 完整调用链**：

```
SearchView.launchResource(hit)
  → router.push({ name: hit.pageId,
      query: { resourceId: hit.resourceId, resourceType: hit.resourceType,
               pageId: hit.pageId, action: 'open' } })        // 权威身份 + 一次性标记
  → GenericResourceView.consumeResourceReference（新增 action 分支）
  → handleResourceAction(target)                              // 完整生产动作上下文
  → executeActionHandler(resource, 完整 ActionHandlerContext)
  → executeGuardedResourceAction（含 InsertDriveDialogCoordinator 守卫）
  → 类型专属 handler → 阅读器/播放器/外部打开真实启动
  → updateResource → saveData → visitedSessions/playCount 持久化
  → result.ok && result.action → recordActivityFromParts       // 成功才记活动
```

- **单次执行无双重守卫**：consumeResourceReference 一次性消费 + `deepLinkBusy` 防重入 + query 立即清理（含 action 标记）。
- **成功语义/失败不更新统计/活动记录**与普通卡片点击完全一致（handler 内既有逻辑）。
- **resolvedPath 仅用于本次动作**，不写回模型/数据库/搜索结果（SV/SRD 测试锁定）。

**audioFolder 例外**（生产局限）：audio 页由页面主类 Audio 转换全部行，audioFolder 行被误转成 Audio 实例，深链 action=open 会错误触发 playAudio。SearchView 对 `resourceType==='audioFolder'` 特判走 `openFolderHit`：AudioFolder 实例 + openFolderHandler 所需的完整生产上下文（`isElectronEnvironment` + `electronAPI.openFolder` + 守卫 resolvedPath——与 GenericResourceView 对该 handler 提供的上下文逐字段一致）+ 成功记 activityAdd。同时**修复生产缺陷**：`resourceReference.ts` 的 `RESOURCE_TYPE_ALIAS_MAP`/`CANONICAL_RESOURCE_TYPES` 补 `audioFolder`（此前服务端 canonical 身份 audioFolder 前端不认识，audioFolder 资源无法深链定位——CategoryResourceView 曾为此特判跳过深链）。

---

## 二、真实修改文件清单

| 文件 | 类型 | 内容 |
|------|------|------|
| `src/components/GenericResourceView.vue` | 修改 | `consumeResourceReference` 新增 `action=open` 分支 → `handleResourceAction(target)`（完整上下文执行动作，替代仅打开详情）；query 清理同时删除 action 标记 |
| `src/utils/searchResultActions.ts` | 修改 | **删除空上下文 `openResourceHit`**（防误用）；`buildResourceDeepLink` 改用权威身份（hit.resourceId + hit.resourceType，不信任 payload）；新增 `buildResourceLaunchLink`（+action=open）；新增 `openFolderHit`（audioFolder） |
| `src/pages/SearchView.vue` | 修改 | `launchResource` 改深链（action=open）；audioFolder 特判走 `openFolderHit` |
| `src/utils/resourceReference.ts` | 修改 | 补 `audioFolder` 别名与 canonical 集合（生产引用契约修复） |
| `src/tests/search-resource-action-deep-link.spec.ts` | 新增 | 逐类型真实动作参数化测试（15 用例） |
| `src/tests/search-view-integration.spec.ts` | 修改 | SV-17 更新为深链断言；新增 SV-18（audioFolder 打开链路） |

---

## 三、逐类型真实行为验证（任务五）

| 类型 | 最终 IPC / 阅读器 | 测试 |
|------|------------------|------|
| game | resolveResourcePath（守卫）→ launchGame；visitedSessions/playCount 持久化；activityAdd open | SRD-01 |
| software | resolveResourcePath → launchGame；统计记录 | SRD-02 |
| manga | resolveResourcePath → listImageFiles → **ComicViewer visible=true、pages=2**；updateViewInfo；activityAdd read | SRD-03 |
| singleImage | 单页加载（pages=[path]）→ **ComicViewer visible=true**；activityAdd read | SRD-04 |
| video | resolveResourcePath → openVideoWindow（title 传入）；统计；activityAdd play | SRD-05 |
| videoFolder | resolveResourcePath → openFolder | SRD-06 |
| novel internal(txt) | **showNovelReader=true + currentReadingNovel + .novel-reader-overlay 渲染**；activityAdd read | SRD-07 |
| novel internal(epub) | **showEbookReaderV2=true + ebookReaderV2FilePath** | SRD-08 |
| novel external | openExternal(filePath)；activityAdd read | SRD-09 |
| website | **跳过磁盘守卫**（resolveResourcePath 不被调用）→ openExternal(url) | SRD-10 |
| audio | **GlobalAudioPlayer 确认链**：`global-play-audio` 事件 dispatch（id/filePath/activityRequestId）+ waitForAudioPlaybackConfirmation + activityAdd play | SRD-11 |
| audioFolder | openFolderHit：AudioFolder 实例 + 守卫 → openFolder；activityAdd open（权威 id） | SV-18 |
| other | resolveResourcePath → openExternal（系统默认程序） | SRD-13 |

**权威身份 / 失败语义 / resolvedPath**：
- SRD-14：payload 伪造/缺失 id 不影响——动作目标与统计/活动全部落到权威 `hit.resourceId`。
- SRD-15：manga 空目录 → READ_FAILED——**阅读器不显示、visitedSessions 不更新、无 read 活动**。
- SRD-16：守卫解析返回不同路径 → 启动用 resolvedPath，但**持久化数据 resourcePath 保持原值**（不写回）。

---

## 四、测试真实结果

### 新增动作定向测试

```
search-resource-action-deep-link.spec.ts（15）— 逐类型 + 权威/失败/resolvedPath
search-view-integration.spec.ts（21）— SV-17 深链断言、SV-18 audioFolder

Test Files  2 passed
     Tests  36 passed（SRD 15 + SV 21）
```

### 第 17 阶段完整定向测试（28 文件 / 394 用例）

```
search-ipc use-global-search search-query-route search-view-tag-placeholder
search-view-integration category-search-entry search-facet-panel
tag-canonical-consistency search-resource-action-deep-link preload-contract
global-search-*(7) tag-index-write-path tag-query-route category-center-view
category-route-utils media-group-search-contract media-group-ui-integration
resource-route-reference favorites-deep-link-router category-resource-view
storage-ipc-binding resource-folder-tree-delete

Test Files  28 passed (28)
     Tests  394 passed (394)
```

### 全量测试（实际运行 2 次）

```
第 1 次：Test Files  121 passed (121)
         Tests  2446 passed | 1 skipped (2447)
第 2 次：Test Files  121 passed (121)
         Tests  2446 passed | 1 skipped (2447)
```

（修复前基线 120 files / 2430 passed；本轮 +1 文件、+16 用例，0 failed 连续 2 次。）

---

## 五、Build / TypeScript / node --check / git

```
npm run build                    → ✓ built in 4.58s
npx tsc --noEmit --pretty false  → 35 项诊断（与历史基线一致）
                                  历史：全部位于 src/composables/* 与 src/utils/NotificationService.ts
                                  本轮新增：0（新增/修改文件均无 tsc 错误）
node --check electron/ipc/search-handlers.js           → OK
node --check electron/services/global-search-service.js → OK
node --check electron/main.js                           → OK
node --check electron/preload.js                        → OK
node --check public/preload.js                          → OK
git diff --check                                       → exit 0（仅既存 LF/CRLF warning）
```

---

## 六、Git 安全状态与真实数据库指纹

| 项 | 期望 | 实测 |
|---|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | 一致 ✅ |
| `git config --get remote.origin.pushurl` | `DISABLED` | 一致 ✅ |
| `git config --get push.default` | `nothing` | 一致 ✅ |
| 工作树 | 保留全部未提交修改 | 完整保留 ✅ |
| 真实 `SaveData/database.db` SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 一致 ✅ |
| Size | 200704 bytes | 一致 ✅ |
| LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 一致 ✅ |

---

## 七、安全声明

- [x] **未 commit、未 push、未 publish、未创建 PR**（pushurl 保持 `DISABLED`，push.default 保持 `nothing`）
- [x] **未访问或修改真实 SaveData**——全部测试仅用临时内存数据库；未运行任何针对真实库的读写
- [x] 未安装/删除/升级依赖；未修改 package.json / package-lock.json
- [x] 未 reset / checkout / restore / stash / clean；未创建分支/工作树
- [x] 搜索打开动作全部经 `executeGuardedResourceAction` 守卫链（本报告不以 router.push 冒充守卫打开）
- [x] 未复制第二套阅读器/动作实现——动作宿主为 GenericResourceView 完整生产上下文（方案 B）
- [x] 未破坏已验收的 Tag/Facet/URL/空查询/索引协调/IPC 修复（对应测试全部通过）
- [x] 未启动自动更新、发布或网络上传流程；**未开始第 18 阶段**——等待 Codex 重新验收

（完）
