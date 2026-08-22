# 第 17 阶段最终整改报告：权威身份

- **依据**：最终权威身份问题任务书（三项修复 + 补充测试）
- **日期**：2026-08-03
- **状态**：权威身份问题解决，等待 Codex 验收
- **基线**：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；pushurl `DISABLED`；push.default `nothing`

---

## 一、三项修复

### 1. openFolderHit 使用权威身份 ✅

（`src/utils/searchResultActions.ts`）

修复前：`AudioFolder.fromJSON(hit.resourcePayload)` —— payload 缺 id 时 BaseResources 会生成随机 ID；payload 内 id/resourceType 不可信。

修复后：

```ts
// 权威动作 payload：业务字段（resourcePath/storageBinding 等）复制，
// id/resourceType 一律覆盖为服务端搜索命中的权威值；禁止修改原始 hit.resourcePayload。
const actionPayload = { ...payload, id: hit.resourceId, resourceType: hit.resourceType }
instance = descriptor.resourceClass.fromJSON(actionPayload)
// 确认最终实例身份与权威命中一致（payload 缺失/伪造时不会以随机 ID 顶替）
const instId = BaseResources.extractPrimitiveValue(instance.id?.value ?? instance.id)
const instType = BaseResources.extractPrimitiveValue(instance.resourceType?.value ?? instance.resourceType)
if (String(instId) !== hit.resourceId || String(instType) !== hit.resourceType) { toast; return }
```

对 audioFolder 确认最终实例 `id === hit.resourceId` 且 `resourceType === 'audioFolder'`；原始 `hit.resourcePayload` 不被修改。

### 2. showInFolderForHit 使用权威身份 ✅

修复前：直接把 `hit.resourcePayload` 传给 `executeResourceFolderAction`。

修复后：构造不修改原对象的权威动作对象：

```ts
const actionItem = { ...payload, id: hit.resourceId, resourceType: hit.resourceType }
await executeResourceFolderAction(actionItem, notify, true, electronAPI, getResourceFilePath)
```

resourcePath/storageBinding 保留；id/resourceType 为权威命中值——移动硬盘离线时 InsertDriveDialogCoordinator 收到正确 resourceId/resourceType；resolvedPath 不写回该对象或搜索结果。

### 3. GenericResourceView 深链同时校验 ID 和类型 ✅

（`src/components/GenericResourceView.vue` `consumeResourceReference`）

修复前：target 查找只比较 resourceId。

修复后（权威身份双重校验）：

```ts
const target = items.value.find((it) => {
  const id = BaseResources.extractPrimitiveValue(it?.id?.value ?? it?.id)
  if (String(id) !== targetId) return false
  const rawType = BaseResources.extractPrimitiveValue(it?.resourceType?.value ?? it?.resourceType ?? it?.constructor?.name)
  return normalizeResourceType(rawType) === targetType   // canonical 类型必须一致
})
```

引用类型与真实资源类型不一致时：**不执行 action=open、不调用 resolveResourcePath、不启动/播放/打开任何文件**，显示安全的"资源不存在"提示（`common.resourceNotFound`），一次性 query（含 action 标记）照常清理，禁止重复执行。对 audio/audioFolder 共页身份隔离尤其关键（两行同页、canonical 身份不同）。

---

## 二、补充测试（`src/tests/search-authoritative-identity.spec.ts`，10 用例）

| 用例 | 覆盖 |
|------|------|
| AID-01 | payload 缺失 id + 移动硬盘离线 → coordinator 收到 `audioFolder:af1`、**dialog 收到 hit.resourceId='af1' + 'audioFolder'（不生成随机 ID）** |
| AID-02 | payload 伪造 id/resourceType（fake-id/audio）→ 重绑定仍使用 `af1` + `audioFolder` |
| AID-03 | 重绑定成功后 pendingAction **只执行一次** → openFolder 恰好一次（resolvedPath）→ activityAdd 一次（权威 id） |
| AID-04 | CANCELLED → 无下游动作、无活动记录、错误提示 |
| AID-05 | ACTION_FAILED → 与 CANCELLED 分开处理，无活动记录 |
| AID-06 | resolvedPath 不写回 hit.resourcePayload（resourcePath/storageBinding 原值、无 id 注入） |
| AID-07 | showInFolder payload 缺失/伪造身份 → coordinator 收到权威 `audioFolder:af1` |
| AID-08 | showInFolder 成功后 openFileFolder 用 resolvedPath，payload 不写回 |
| AID-09 | GenericResourceView 同 ID 错误 resourceType 的 action=open → **不守卫、不动作、query（含 action）清理** |
| AID-10 | audio/audioFolder 共页身份不混淆：audioFolder 引用只命中 af1 行（global-play-audio 事件 filePath='D:\af'，非 a1 行路径） |

测试基建：真实 `executeGuardedResourceAction` 全链（mock coordinator/dialogRegistry 边界），audioFolder 缺失/伪造身份场景直接驱动 InsertDriveDialogCoordinator 断言权威 resourceId/resourceType。

---

## 三、真实修改文件清单

| 文件 | 类型 | 内容 |
|------|------|------|
| `src/utils/searchResultActions.ts` | 修改 | openFolderHit 权威动作 payload + 实例身份确认；showInFolderForHit 权威动作对象（均不改原 payload） |
| `src/components/GenericResourceView.vue` | 修改 | consumeResourceReference 双重校验（resourceId + normalizeResourceType canonical 类型） |
| `src/tests/search-authoritative-identity.spec.ts` | 新增 | 10 用例（权威身份/离线弹窗/重绑定单次/CANCELLED 与 FAILED/类型不匹配/共页隔离） |

未修改既有逐类型动作链（openFolderHit 仅在构造实例前覆盖身份字段，executeActionHandler → executeGuardedResourceAction → handler 链路不变）。

---

## 四、测试真实结果

### 权威身份定向测试

```
search-authoritative-identity.spec.ts（10）

Test Files  1 passed
     Tests  10 passed
```

### 第 17 阶段完整定向测试（29 文件 / 404 用例）

```
search-ipc use-global-search search-query-route search-view-tag-placeholder
search-view-integration category-search-entry search-facet-panel
tag-canonical-consistency search-resource-action-deep-link(15)   ← 既有 36 个动作测试保留
search-authoritative-identity(10) preload-contract
global-search-*(7) tag-index-write-path tag-query-route category-center-view
category-route-utils media-group-search-contract media-group-ui-integration
resource-route-reference favorites-deep-link-router category-resource-view
storage-ipc-binding resource-folder-tree-delete

Test Files  29 passed (29)
     Tests  404 passed (404)
```

### 全量测试（实际运行 2 次）

```
第 1 次：Test Files  122 passed (122)
         Tests  2456 passed | 1 skipped (2457)
第 2 次：Test Files  122 passed (122)
         Tests  2456 passed | 1 skipped (2457)
```

（修复前基线 121 files / 2446 passed；本轮 +1 文件、+10 用例，0 failed 连续 2 次。）

---

## 五、Build / TypeScript / node --check / git

```
npm run build                    → ✓ built in 4.68s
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
- [x] **未访问或修改真实 SaveData**——全部测试仅用临时内存/模拟边界；未运行任何针对真实库的读写
- [x] 未安装/删除/升级依赖；未修改 package.json / package-lock.json
- [x] 未 reset / checkout / restore / stash / clean；未创建分支/工作树
- [x] 未重构已经通过的逐类型动作链（仅身份构造层覆盖权威字段，动作执行链路不变）
- [x] 权威身份贯穿：openFolderHit/showInFolder 动作对象、守卫内 InsertDriveDialogCoordinator、GenericResourceView 深链消费三处全部使用服务端命中身份
- [x] 未启动自动更新、发布或网络上传流程；**未开始第 18 阶段**——等待 Codex 验收

（完）
