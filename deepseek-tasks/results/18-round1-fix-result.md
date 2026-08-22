# 第 18 阶段 Round 1 验收修复报告（最终版）

- 任务：18-round1-fix（三轮修复：三缺陷修复 + 公开契约脱敏与测试覆盖 + 对象隔离与连接所有权）
- 基线：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`
- 日期：2026-08-03

---

## 〇、安全核对（测试后最终值）

| 项目 | 期望 | 实测 |
|------|------|------|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | 一致 |
| `remote.origin.pushurl` | `DISABLED` | 一致 |
| `push.default` | `nothing` | 一致 |
| 真实 DB SHA256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 一致 |
| 真实 DB size | 200704 | 一致 |
| 真实 DB LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 一致 |

未 commit、未 push、未 publish、未创建 PR、未修改依赖/package.json/node_modules。
测试仅使用 `:memory:` 和 `createTempFileDatabase()`，未访问真实 SaveData。

---

## 一、实际修改文件

| 文件 | 修改类型 | 说明 |
|------|----------|------|
| `electron/services/recommendation-service.js` | 修改 | 新增 `sanitizeResourcePayload`、`buildAtomReasons`、`computeMatchedTagCanonicals`；`toPublicHit` 使用清理函数；资源/文件夹候选构造调用 atomReasons |
| `src/tests/recommendation-concurrency-and-snapshot.spec.ts` | 修改 | CS-05/CS-06 改用 `createTempFileDatabase()` + `new Database(tmp.path)` 真实连接所有权 |
| `src/tests/recommendation-scoring.spec.ts` | 修改 | SC-04 reasons 断言适配 |
| `src/tests/recommendation-folder-collapse.spec.ts` | 修改 | 10 处独立文件夹 reasons 断言适配 |
| `src/tests/recommendation-public-contract.spec.ts` | **新增** | 10 项 payload 契约 + 17 项 reasons 契约 = 27 测试 |

---

## 二、修复一·第一轮：补齐普通候选 reasons + resourcePayload 保留 + CS-05/06 连接泄漏

### 缺陷：普通候选缺失 reasons

新增 `computeMatchedTagCanonicals(canonSet, contextKind, Tc, homeU)` 与 `buildAtomReasons({ tagSim, fav, act, fresh, weights, matchedTagCanonicals })`，在步骤 6 资源/文件夹候选构造时替换 `reasons: []`。

顺序固定：tag-overlap → favorite → recent-activity → recently-added。
detail 脱敏、matchedTagCanonicals 为真实 canonical 去重排序后的交集。

### 缺陷：resourcePayload 删除 resourcePath/storageBinding

移除 `toPublicHit` 中的两行 `delete`，替换为 `sanitizeResourcePayload(c._res.p)`（见下文第二轮强化）。

### 缺陷：CS-05/CS-06 shim 连接泄漏

两测试改为真实连接所有权：seed → `tmp.db.close()` → `acquireDb: () => new Database(tmp.path)` → writer 独立连接 finally close → `await tmp.close()` 清理临时目录。

---

## 三、修复一·第二轮：sanitizeResourcePayload 白名单脱敏

### 新增函数

```js
const PAYLOAD_STRIP_EXACT = new Set(['resolvedPath', 'sourceTable', 'tableName', 'sqlTable'])

function sanitizeResourcePayload(raw) {
  if (!raw || typeof raw !== 'object') return {}
  const out = {}
  for (const key of Object.keys(raw)) {
    if (PAYLOAD_STRIP_EXACT.has(key)) continue       // 精确黑名单
    if (key.startsWith('_')) continue                  // 内部辅助字段（_availRp/_availBinding/_tagEntries/_res/_folder…）
    out[key] = raw[key]
  }
  return out
}
```

`toPublicHit` 调用 `h.resourcePayload = sanitizeResourcePayload(c._res.p)`。

### 保护规则

| 保留 | 删除 |
|------|------|
| `resourcePath`（持久化 canonical 值） | `resolvedPath`（availability resolver 临时构造） |
| `storageBinding`（持久化快照，不被 resolver 改写） | `sourceTable` / `tableName` / `sqlTable` |
| `name`, `tags`, `isFavorite`, `resourceType`, `addedDate`, `createdAt`, `parentFolderId` 等正常模型字段 | `_availRp`, `_availBinding`, `_tagEntries`, `_tagSim`, `_res`, `_folder` 等下划线前缀字段 |
| | 任意其他下划线前缀的内部字段 |

- 不修改原始 `c._res.p`（PAYLOAD-08 断言 JSON.stringify 不变）。
- storageBinding 保持持久化快照，resolver 不改写（PAYLOAD-07）。
- audio/audioFolder 共表身份保持真实 resourceType（PAYLOAD-09）。

---

## 三·二、修复一·第三轮：对象隔离（深拷贝）

### 根因

1. availability 批量调用直接传 `storageBinding: e.storageBinding`（浅引用）——resolver 篡改 stableId/relativePath/新增属性会反向污染事务快照 `r.p.storageBinding`。
2. `sanitizeResourcePayload` 直接 `out[key] = raw[key]`（浅引用）——外部修改公开 payload 的 storageBinding/tags 等嵌套字段会反向修改 `c._res.p`。

### 修复方式

新增纯函数 `cloneJsonValue(value)`：

```js
function cloneJsonValue(value) {
  if (value === null || value === undefined) return value
  const t = typeof value
  if (t === 'string' || t === 'number' || t === 'boolean') return value
  if (Array.isArray(value)) return value.map(cloneJsonValue)
  if (t === 'object') {
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) return null // Date/Map/Set 等 fail-safe
    const out = {}
    for (const key of Object.keys(value)) out[key] = cloneJsonValue(value[key])
    return out
  }
  return null // function/symbol/bigint → fail-safe
}
```

三处接线：

1. **availability 入参深拷贝**：`availBatch.map(e => ({ resourcePath: e.resourcePath, storageBinding: cloneJsonValue(e.storageBinding) }))`——resolver 收到的 storageBinding 是独立深拷贝，任何篡改不影响快照。
2. **sanitizeResourcePayload 深拷贝**：`out[key] = cloneJsonValue(raw[key])`——输出全部嵌套数组/对象与原始持久化对象解除引用。
3. `cloneJsonValue` 导出供测试（fail-safe 语义：异常值返回 null，绝不返回原引用）。

不修改数据库/模型；不把 resolvedPath 写入任何位置；无新依赖（纯 JS 递归）。

---

## 四、新增测试覆盖

### resourcePayload 脱敏（10 项）

| ID | 覆盖 |
|----|------|
| PAYLOAD-01 | resourcePayload 保留 resourcePath |
| PAYLOAD-02 | resourcePayload 保留完整 storageBinding |
| PAYLOAD-03 | 持久化 JSON 含 resolvedPath → 公开结果不含 |
| PAYLOAD-04 | _availRp/_availBinding/_tagEntries/_res/_folder/sourceTable/tableName/sqlTable 全部清理 |
| PAYLOAD-05 | JSON.stringify 不含上述内部字段和值 |
| PAYLOAD-06 | availability 解析后公开 payload 仅持久化 resourcePath |
| PAYLOAD-07 | resolver 不得改写 storageBinding |
| PAYLOAD-08 | 原始持久化对象 toPublicHit 后不变 |
| PAYLOAD-09 | audio/audioFolder 共表 identity 保持真实 resourceType |
| PAYLOAD-10 | canonical resourcePath+storageBinding 可供后续资源动作守卫使用 |

### reasons 契约（17 项）

| ID | 覆盖 |
|----|------|
| REASONS-01 | Tag 命中产生 tag-overlap，canonical 去重排序真实交集 |
| REASONS-02 | 收藏产生 favorite |
| REASONS-03 | 近期活动产生 recent-activity |
| REASONS-04 | 新鲜度产生 recently-added |
| REASONS-05 | 四信号同时存在：顺序严格 tag-overlap→favorite→recent-activity→recently-added |
| REASONS-06 | 权重=0 不生成对应原因 |
| REASONS-07 | 空 Tag 不生成 tag-overlap |
| REASONS-08 | home context 按兴趣权重 > 0 筛选 matchedTagCanonicals |
| REASONS-09 | resource context 的 matchedTagCanonicals 为 Tc ∩ 候选交集 |
| REASONS-10 | 逻辑文件夹与物理文件夹均覆盖 |
| REASONS-11 | 媒体组仅 group-members |
| REASONS-12 | 折叠文件夹以 folder-collapse 为最终原因，无重复条目 |
| REASONS-13 | detail 不含路径、binding、SQL、表名（脱敏抽样） |
| REASONS-14 | 纯函数 buildAtomReasons 权重全 0 + tagSim=0 → 全部不生成 |
| REASONS-15 | computeMatchedTagCanonicals context 模式验证 |
| REASONS-16 | computeMatchedTagCanonicals home 模式验证（action 权重=0 不入选） |
| REASONS-17 | recent-activity 权重=0 单独验证不产生 |

### 对象隔离测试（第三轮新增 4 项）

| ID | 覆盖 |
|----|------|
| PAYLOAD-07（重写） | resolver 主动篡改 stableId/relativePath/新增 injected → 公开 storageBinding 仍为数据库原始值、不含 injected、resourcePath 不变 |
| PAYLOAD-11 | toPublicHit 后修改返回结果 storageBinding 不反向修改 c._res.p |
| PAYLOAD-12 | 修改返回结果 tags 数组（push/改元素）不反向修改 c._res.p |
| PAYLOAD-13 | sanitizeResourcePayload 输出全部嵌套对象非原引用（tags/nested/arr/storageBinding） |
| PAYLOAD-14 | cloneJsonValue fail-safe：function/Date/Map → null；数组/对象递归深拷贝 |

### 连接所有权（第三轮）

public-contract spec 全部 `shim.close = () => {}` 已删除：
- `querySvc` 改为 `acquireDb: () => db`，查询后断言 `db.open === false`（service finally 真实关闭）。
- PAYLOAD-06 / REASONS-06 / REASONS-17 同样改为直接传递 db 并断言关闭。
- 每个测试独立 :memory: 连接，单次查询后真实关闭；无连接泄漏、无 cleanup failed、无 EPERM。

---

## 五、测试结果汇总

### Round 1 定向测试（8 spec，两轮）

| 轮次 | 测试文件 | 测试用例 | 结果 |
|------|---------|---------|------|
| Round 1 | 8 passed | 214 passed | 0 failed |
| Round 2 | 8 passed | 214 passed | 0 failed |

spec 明细：
| # | spec | 用例数 |
|---|------|--------|
| 1 | tag-batch-resolver.spec.ts | 17 |
| 2 | recommendation-scoring.spec.ts | 44 |
| 3 | recommendation-media-group.spec.ts | 29 |
| 4 | recommendation-folder-collapse.spec.ts | 30 |
| 5 | recommendation-availability-entity-types.spec.ts | 41 |
| 6 | recommendation-diversity-bucket.spec.ts | 10 |
| 7 | recommendation-concurrency-and-snapshot.spec.ts | 12 |
| 8 | recommendation-public-contract.spec.ts | **31**（三轮累计新增：27 → 31） |
| **合计** | | **214** |

### 全量测试

```
Test Files  130 passed (130)
     Tests  2678 passed | 1 skipped (2679)
```

**0 failed。**

### Build

```
✓ built in 5.01s
```

### tsc

```
35 diagnostics（与 Phase 17 历史 35 项一致，0 新增）
```

全部为既有 NotificationService（4）+ composables/video/*（31）诊断。推荐/Tag/availability 相关文件零新增诊断。

### node --check

4 个生产文件全部通过：tag-batch-resolver / recommendation-service / global-search-service / availability-resolver。

### git diff --check

通过（仅 LF→CRLF 提示，无空白错误）。

### 临时数据库清理

两轮定向 + 全量测试无 `[temp-dir] cleanup failed`、无 EPERM 警告。

---

## 六、Round 2/3 未实施项（明确声明）

- ICP/recommendation-handlers.js、preload ×2、main.js、global.d.ts（Round 2）
- 三连接 settings 两次检查测试（Round 2）
- recommendation-ipc / settings-toggle / preload-contract / performance spec（Round 2/3）
- 无新 npm 依赖、无 package.json 修改、无数据库迁移
- 未访问真实 SaveData（仅只读哈希核对）
