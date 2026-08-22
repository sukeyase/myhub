# 第 17 阶段 Round 1 实施报告（验收修正版）: Tag 索引与共享路径安全基础层

- **实施依据**：`deepseek-tasks/results/17-design-report.md` (v4)
- **任务文件**：`deepseek-tasks/17-global-tag-search-and-facets.md`
- **实施日期**：2026-08-02
- **修正日期**：2026-08-02（验收修正 v1 / v2）
- **范围**：基础层（tag 规范化、共享路径校验、迁移 007、tag-index-repository），不含搜索服务/IPC/UI

---

## 〇、二次修正记录（v2 — resource-metadata-form hook timeout）

### 问题

全量测试并发运行 `src/tests/resource-metadata-form.spec.ts` 时，`beforeEach` 中每个测试执行 `await import('../components/ResourceMetadataForm.vue')` 动态导入，累积超过默认 10000ms hook timeout：

```
ResourceMetadataForm > 基础实例化 > 使用 Game 类实例化不抛出异常
Hook timeout: beforeEach
```

### 根因

原文件在 `beforeEach(async () => { ... })`（L50-55）中每个测试用例都执行一次顶层 `await import(...)`。全量测试约 2240 个用例并发竞争模块解析缓存时，动态导入链累计耗时超过 vitest 默认 10000ms。

### 修改内容

**仅修改 1 个文件**：[src/tests/resource-metadata-form.spec.ts](src\tests\resource-metadata-form.spec.ts)

| 位置 | 旧 | 新 |
|------|----|----|
| L47-48 | `let ResourceMetadataForm: any` | `import ResourceMetadataForm from '../components/ResourceMetadataForm.vue'` |
| L50-55 | `beforeEach(async () => { vi.clearAllMocks(); const mod = await import(...); ResourceMetadataForm = mod.default })` | `beforeEach(() => { vi.clearAllMocks() })` |

### 为什么静态导入不破坏 vi.mock

Vitest 将 `vi.mock()` 调用**提升（hoist）到文件最顶部**，在所有 `import` 语句执行之前完成 mock 注册。因此静态 `import ResourceMetadataForm from '...'` 解析时，`SaveManager`、`NotificationService`、`AlertService`、`GameEngineDetector` 的 mock 已经就位。此语义与项目中数百个其他测试文件完全一致（例如 `category-center-view.spec.ts`、`media-group-ui.spec.ts` 等均使用静态导入 + `vi.mock` 提升模式）。

### 验证结果

| 检查项 | 结果 |
|--------|------|
| 专项测试 | **1 文件，16 全部通过** |
| 全量测试 #1 | **105 文件，2240 通过，1 跳过，0 失败** |
| 全量测试 #2 | **105 文件，2240 通过，1 跳过，0 失败** |
| `npm run build` | ✓ built in 5.03s |
| `npx tsc --noEmit` | 35 条历史诊断，**0 新增**（无 resource-metadata-form 相关错误） |
| `git diff --check` | 仅预先存在的 CRLF 警告 |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` |
| `remote.origin.pushurl` | `DISABLED` |
| `push.default` | `nothing` |

### database.db 指纹（前后一致）

| 属性 | 值 |
|------|----|
| SHA256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` |
| Size | 200704 bytes |
| LastWriteTimeUtc | 2026-07-27 09:25:41 |

### 未执行事项

- 未修改第 17 阶段 Tag、迁移、Repository 或路径校验生产代码
- 未增加 hook/test timeout
- 未添加 retry
- 未跳过测试
- 未降低并发度
- 未删除断言
- 未安装/删除/升级依赖
- 未 commit/push/publish/PR
- 未访问或修改真实 SaveData

---

## 一、实际新增和修改文件

### 新增文件 (9)

| # | 文件 | 用途 |
|---|------|------|
| 1 | `electron/utils/tag-normalization.js` | `canonicalizeTag(raw)` + `processTagsList(tags)` 纯函数 |
| 2 | `electron/utils/storage-path-validation.js` | `validateRelativePath(relativePath, pathApi)` 共享纯函数 |
| 3 | `electron/database/migrations/migrations/007-tag-search-index.js` | resource_tags + search_index_state 表创建，通过共享 `rebuildAllTx` 回填 |
| 4 | `electron/database/tag-index-repository.js` | syncEntityTagsTx / deleteEntityTagsTx / rebuildAllTx(revision) / replaceAllFromEntitiesTx / revision管理 |
| 5 | `src/tests/tag-normalization.spec.ts` | canonicalizeTag 全线测试 |
| 6 | `src/tests/storage-path-validation.spec.ts` | validateRelativePath 边界测试 |
| 7 | `src/tests/migration-007-tag-index.spec.ts` | 迁移 007 全场景测试（含跨表身份校验、回滚） |
| 8 | `src/tests/tag-index-repository.spec.ts` | Repository Tx helper + 自行扫描 + 跨表身份 + 公开方法测试 |
| 9 | `src/tests/storage-binding-service.spec.ts` | validateRelativePath 抽取后 create/resolve/rebind 三个入口回归 |

### 修改文件 (3)

| # | 文件 | 变更 |
|---|------|------|
| 1 | `electron/services/storage-binding-service.js` | 内部 `validateRelativePath` 闭包替换为 `require('../utils/storage-path-validation')`，三处调用签名改为 `validateRelativePath(relativePath, pathApi)` |
| 2 | `electron/database/migrations/index.js` | 注册 `007-tag-search-index` 至 MIGRATIONS 数组 |
| 3 | `src/tests/migration-004-category-registry.spec.ts` | MIGRATIONS.length 断言 6→7，新增 v7 版本与名称断言 |

---

## 二、核心契约（验收修正后）

### 2.1 rebuildAllTx — 自行扫描，不接受外部 entities

```js
/**
 * 全量重建索引：自行扫描十张资源表 + resource_folders，在同一事务内
 * 完成 DELETE → 扫描 → INSERT → setRevision。
 *
 * @param db       调用方提供的数据库连接
 * @param newRevision  非空 revision 字符串
 * @returns {{ indexedRows, skippedInvalidTags, skippedInvalidEntities, revision }}
 */
function rebuildAllTx(db, newRevision)
```

**内部流程**（ [tag-index-repository.js](electron\database\tag-index-repository.js) L210-227）：
1. 校验 `newRevision` 是非空字符串
2. `DELETE FROM resource_tags`
3. 调用 `_rebuildFromTablesTx(db)` — 共享扫描
4. `setRevisionTx(db, newRevision)`
5. 返回 `{ indexedRows, skippedInvalidTags, skippedInvalidEntities, revision }`

**关键变更**：
- **旧契约**：`rebuildAllTx(db, entities)` — 接受外部预构造的 entities 数组
- **新契约**：`rebuildAllTx(db, newRevision)` — 自行扫描数据库，禁止 IPC 提供 entities
- **跨表身份校验**（新增）：`identityToTableName(identity) !== actualTable` → 跳过并计 `skippedInvalidEntities`

### 2.2 replaceAllFromEntitiesTx — 仅测试 helper

```js
function replaceAllFromEntitiesTx(db, entities)
```

从预构造 entities 数组替换全部索引，不做 revision 管理。**仅用于测试，禁止作为 reconcile 生产入口。**

### 2.3 _rebuildFromTablesTx — 迁移 007 与 Repository 共用

共享扫描 helper（ [tag-index-repository.js](electron\database\tag-index-repository.js) L109-157）：
- 扫描十张受信任资源表（RESOURCE_TABLES 白名单）
- 每行：safeParse → canonicalResourceIdentity → identityToTableName 校验
- 扫描 resource_folders（表存在时）
- 所有 INSERT OR IGNORE，返回累计统计
- 不做 DELETE、不管理 revision

**迁移 007**（ [migrations/007-tag-search-index.js](electron\database\migrations\migrations\007-tag-search-index.js) L69-76）：
```js
up(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS resource_tags ...`);
  db.exec(`CREATE TABLE IF NOT EXISTS search_index_state ...`);
  const stats = rebuildAllTx(db, '1');  // 共享入口
  console.log(`[Migration 007] ...`, stats);
}
```

禁止迁移和 Repository 维护两套扫描逻辑。

### 2.4 Tag 规范化（不变）

`canonicalizeTag(raw)` 全线行为不变：typeof 检查 → NFC → trim → C0/C1 拒绝 → 100 cp 上限 → 连续空白折叠 → 全角 ASCII 转半角 → ASCII 小写 → 双值返回 `{ tagDisplay, tagCanonical }`。

### 2.5 共享路径校验（不变）

`validateRelativePath(relativePath, pathApi)` 行为与抽取前逐字一致，三个入口全部改为调用共享 helper 并传递 `pathApi`。

---

## 三、测试数量

| 测试文件 | 测试数 |
|----------|--------|
| `tag-normalization.spec.ts` | 29 (T-01 – T-29) |
| `storage-path-validation.spec.ts` | 18 (P-01 – P-18) |
| `migration-007-tag-index.spec.ts` | 29 (M7-01 – M7-29) |
| `tag-index-repository.spec.ts` | 32 (R-01 – R-32) |
| `storage-binding-service.spec.ts` | 10 (SB-01 – SB-10) |
| **新增合计** | **118** |

### 覆盖明细（新增/变更部分）

**tag-index-repository.spec.ts**（32 测试）：
- R-01~12：syncEntityTagsTx / deleteEntityTagsTx / revision（不变）
- R-13~21：**rebuildAllTx 自行扫描**（NEW）— 十表+文件夹扫描、audio/audioFolder 共表隔离、跨表身份损坏跳过、malformed JSON 跳过、mixed tags 仅跳非法、清除旧索引、revision 与索引同一事务、INSERT 失败回滚、未知身份跳过
- R-22~23：replaceAllFromEntitiesTx（test helper）— 替换+计数、实体校验
- R-24~27：公开方法 — factory+注入、public rebuildAll 自扫描、多次调用、TEST_DB_NOT_CONFIGURED
- R-28~30：`_rebuildFromTablesTx` 直接测试 — 十表全扫描、audio/audioFolder 隔离、跨表身份损坏
- R-31~32：双重结构保有

**migration-007-tag-index.spec.ts**（29 测试）：
- M7-01~09：表创建与结构（不变）
- M7-10~18：回填资源表+文件夹（不变）
- M7-19~21：**跨表身份校验**（NEW）— games 表含 audio identity 跳过、audio 表含 video identity 跳过、未知身份跳过
- M7-22~26：幂等/validate/空库/全链路（不变）
- M7-27~28：**失败回滚**（NEW）— validate 失败回滚 v6、事务内失败 resource_tags+search_index_state 不存在
- M7-29：resource_folders 缺失时优雅降级

**storage-binding-service.spec.ts**（10 测试）：
- SB-01~04：resolveResourcePath 路径穿越拒绝（../ / ..\\ / C:\\ / UNC → PATH_TRAVERSAL_REJECTED）
- SB-05：正常 relativePath 通过 validateRelativePath（无 PATH_TRAVERSAL_REJECTED）
- SB-06~07：createStorageBinding / createRebinding 路径穿越拒绝
- SB-08~10：三入口正常行为回归（绑定字段、resolveResourcePath 正常路径、rebinding 字段）

---

## 四、测试结果

### 针对性测试

8 文件，**327 全部通过，0 失败**。

### 全量测试（第一次）

```
Test Files  105 passed (105)
     Tests  2240 passed | 1 skipped (2241)
```

### 全量测试（第二次）

```
Test Files  105 passed (105)
     Tests  2240 passed | 1 skipped (2241)
```

**两次全量均 100% 通过。** 新增测试数：2240 − 2122 = **118 个**。

---

## 五、构建与类型检查

| 检查项 | 结果 |
|--------|------|
| `npm run build` | ✓ built in 8.14s |
| `npx tsc --noEmit` | 35 条历史诊断，**0 新增** |
| `node --check` ×6 | 全部 OK |
| `git diff --check` | 仅有预先存在的 CRLF 警告 |

---

## 六、依赖声明

- 未安装、删除或升级任何依赖。
- `npm run test:run` 的 `pretest:run` 会自动执行项目已有的 `npm rebuild better-sqlite3`（属于项目既有构建步骤，非本轮新增）。
- 实际测试运行时直接调用 `npx vitest run` 跳过 pretest hook，避免修改 node_modules。

---

## 七、安全声明

- [x] 未访问、读取、stat、hash 或修改真实 `SaveData/database.db`
- [x] 未启动 Electron
- [x] 未安装、删除或升级依赖
- [x] 未修改 `package.json`、`package-lock.json`、`node_modules`
- [x] 未 commit、push、publish、创建 PR
- [x] 未 reset、checkout、restore、stash、clean
- [x] 保留工作树全部既有未提交修改
- [x] HEAD 保持 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`
- [x] origin pushurl 保持 `DISABLED`
- [x] push.default 保持 `nothing`
- [x] 未实施 global-search-service、availability-resolver、search-handlers、preload、SearchView、Facet UI
- [x] 未修改 sqlite.js 和 resource-folder-repository.js 的写路径

---

## 八、Round 2 尚未实施的完整清单

按 v4 设计报告 §十二 实施清单：

| 编号 | 文件/模块 | 说明 |
|------|-----------|------|
| 1 | `electron/services/global-search-service.js` | 统一搜索服务 |
| 2 | `electron/services/availability-resolver.js` | 批量可用性解析（调用共享 validateRelativePath） |
| 3 | `electron/ipc/search-handlers.js` | search-query / search-tag-reconcile IPC |
| 4 | `electron/main.js` | 注册 search-handlers |
| 5 | `electron/preload.js` + `public/preload.js` | +2 search API |
| 6 | `src/global.d.ts` | +search 类型 |
| 7 | `src/types/search.ts` | 搜索共享类型 |
| 8 | `src/composables/useGlobalSearch.ts` | 前端搜索 composable |
| 9 | `src/utils/searchQueryRoute.ts` | 搜索路由契约 |
| 10 | `src/components/SearchConditionBar.vue` | 渐进式条件条 UI |
| 11 | `src/components/SearchFacetPanel.vue` | Facet 侧栏 UI |
| 12 | `src/pages/SearchView.vue` | 替换为统一搜索 |
| 13 | `src/pages/CategoryCenterView.vue` | +搜索入口 |
| 14 | `electron/database/sqlite.js` | 写/删 tag 同步 |
| 15 | `electron/database/resource-folder-repository.js` | 文件夹 tag 同步 |
| 16 | `src/locales/{zh-CN,zh-TW,en,ja}` | search 新 i18n key |
| 17 | 7 个新 spec（search-service/facet/availability/ipc 等） | ~170+ 用例 |

---

（完）
