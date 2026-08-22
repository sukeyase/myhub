# Phase 12 Implementation Report v2: 收藏筛选与跨类型收藏中心（定点修复轮）

> **状态**: 首轮实施 + 本轮五项验收问题定点修复完成；容器端可执行验证全部通过；**Windows 端验证命令本轮未运行**（本会话为云端会话，无法在用户机器执行命令，如实标注，不声称未运行的测试通过）
> **日期**: 2026-07-26
> **平台**: 仅 Windows

## 0. Codex 首轮验收基线（本轮修复的输入）

npm run test:run：1323 total / 1317 passed / **5 failed** / 1 skipped；build 通过；`npx tsc --noEmit` 失败（含第 12 阶段新增 useResourceFilter 类型错误）；git diff --check 通过（仅既存 CRLF warning）；database.db 未变。

---

## 1. 本轮修改文件与原因（8 修改 + 1 新增）

| 文件 | 问题 | 修复方式 |
|---|---|---|
| `src/components/GenericResourceView.vue` | **一：无 Router 挂载回归**——无条件 `useRoute()/useRouter()`，watcher source 直接读 `route.query`，folder-inline-expand 三个无 Router mount smoke 在 ~1654 抛 `Cannot read properties of undefined (reading 'query')` | `useRoute()/useRouter()` 结果按 `undefined` 处理（`hasRouterContext` 判定）；**无 Router 时不注册 query watcher**（watcher 移入 `if (hasRouterContext && route)`）；`consumeResourceReference` 首行 Router 安全边界、`route.query` 经 `(route.query \|\| {})` 快照、`removeReferenceFields + router.replace` 包 try/catch。真实 Router 下深链消费与 query 清理完整保留（由新增 favorites-deep-link-router.spec 证明未以禁用深链方式修复） |
| `src/composables/useFavorites.ts` | **二：旧数据水合兼容**——hydrateRow 只读 `jsonData.resourceType`，仓储允许的"缺失该字段的合法旧行"被静默丢弃 | 双路径：字段合法时优先真实模型类型；字段缺失时**仅**按仓储已验证的规范 `row.resourceType` 经白名单 `CANONICAL_LEAF_TO_RAW_TYPE` 回退；另加一致性防线 `normalizeResourceType(rawType) === row.resourceType`（容器/伪造 jsonData.resourceType 亦被拒）；未知/容器身份无映射 → 拒绝，禁止降级 Other；reference/canonicalType 恒保持仓储规范身份 |
| `src/utils/resourceTypeRegistry.ts` | 同上 | 新增导出 `CANONICAL_LEAF_TO_RAW_TYPE`（九叶子完整白名单：games→game、software→software、manga→manga、singleImage→single-image、video→movie、novel→novel、website→website、audio→audio、other→other；无容器/未知映射） |
| `src/tests/favorite-set-update.spec.ts` | **三：测试助手自身错误**——`rowOf()` 无条件 `JSON.parse`，读取故意插入的 `'{bad'` 时在 helper 抛错 | 新增 `rawRowOf()`（原始 SQL 读取不解析）；损坏行断言改用 `rawRowOf('games','gbad').jsonData === '{bad'`；仍断言 `setFavorite → RESOURCE_TYPE_MISMATCH`；仓储生产行为零改动；测试未删除未跳过（仍 12 it） |
| `src/utils/scopedResourceSaver.ts` | **四：损坏快照场景未被真实覆盖** | 新增最小测试 seam `__setSnapshotForTest(resourceId, raw)`（注释明确仅供测试；snapshots Map 未作为任意生产写入口公开） |
| `src/tests/favorites-scoped-saver-patch.spec.ts` | 同上——原测试未真正破坏快照、item 无脏修改 | 重写该 it：`__setSnapshotForTest('r1','{corrupted-snapshot')` 真实注入不可 parse 快照 → `applyPersistedPatch` 后断言快照仍为损坏原串（未被伪装已保存）→ `saveDirtyResources` 判脏并保存**完整**当前数据 → 断言 `saveResource` 恰 1 次且载荷含未保存的 `rating:5` 与 `isFavorite:true` → 成功后快照恢复为真实已保存数据。未删除测试、未把期望改 0（仍 7 it） |
| `src/composables/useResourceFilter.ts` | **五：第 12 阶段新增 tsc 诊断**——`let filterConfigs = pageConfig.filterConfig \|\| []` 推断为页面配置窄类型，注入 `FilterConfig<T>` 后在 129/137/141 连锁报错 | 显式类型边界 + 数组复制：`let filterConfigs: FilterConfig<T>[] = [...(((pageConfig.filterConfig ?? []) as unknown) as FilterConfig<T>[])]`——favorites/missing-resources 注入、resolveFilterConfigs、extract/match 全链在 `FilterConfig<T>[]` 上统一；复制数组避免注入项写回共享页面配置 |
| `src/tests/favorites-view-sync.spec.ts` | 问题二的测试要求 | 新增 2 it（13→15）：①缺 `jsonData.resourceType`、`row.resourceType='games'` 的合法旧收藏经 useFavorites/FavoritesView 成功水合并显示（rawItems 计数、canonicalType/reference 保持规范身份、grid 渲染）；②未知规范身份（'mystery'）与伪造容器 jsonData.resourceType（'audioFolder'）均被跳过、不降级 Other |
| `src/tests/favorites-deep-link-router.spec.ts` **（新增）** | 问题一要求"安装真实 Router 的深链测试，证明不能以禁用深链方式修复" | 4 it：真实 `createRouter(createMemoryHistory)` 挂载 GRV——①携带 ResourceReference query → 打开对应资源详情 + `activityAdd` 恰记一次 view + query 被清理；②无 query → 不开详情不误报；③指向不存在资源 → 不开详情 + resourceNotFound toast + query 仍清理；④挂载后 query 变化（同页二次深链）→ watcher 消费并打开新详情 |

工作树保护：全部写回经 mtime 守卫（9 文件零拒绝）；第 2–11 阶段与第 12 阶段既有未提交修改完整保留；CRLF 文件（GRV/useResourceFilter）全程保持 CRLF。

## 2. 新增/修改测试清单与总量

| 文件 | it（本轮变化） |
|---|---|
| favorites-deep-link-router.spec.ts | **4（新增文件）** |
| favorites-view-sync.spec.ts | 15（+2） |
| favorites-scoped-saver-patch.spec.ts | 7（1 个 it 重写为真实损坏快照场景，数量不变） |
| favorite-set-update.spec.ts | 12（helper 修复，数量不变） |
| 其余 T0–T6/T9 六文件 | 不变（9/25/13/11/9/13/24） |

第 12 阶段测试合计：**11 文件 / 142 it**（较验收轮 +6，无删除/skip/todo/合并）。

## 3. 验证结果

### 3.1 已执行（本会话云端容器）

| 项 | 结果 |
|---|---|
| `node --check` 8 个指定 JS（resource-identity / favorites-repository / favorites-handlers / validate-sender-frame / sqlite.js / main.js / electron/preload.js / public/preload.js） | **全部通过**（本轮均未改动这些文件，为要求复跑） |
| 变更 TS/spec 独立 tsc 解析（tsc 6.0 strict；滤除无 node_modules 环境的 TS2307/TS2591 模块解析项） | useFavorites / scopedResourceSaver / resourceTypeRegistry / 4 个 spec：**0 诊断**；GRV script 块：**0 语法错误**、模板标签配平 4/4 |
| **useResourceFilter 历史 vs 新增诊断区分证据** | 修复后残余 7 处 TS7006 全部位于**基线既有代码行**（243/320/365/389/392/404/407，与基线文件 141/299/344/368/371/383/386 的相同代码模式一一对应，系独立解析下 `vue` 模块未解析致 `items.value` 退化 any 的环境性产物；项目内真实编译由 vue/Ref 类型消解）；**第 12 阶段新增行（注入块 125–139、options 参数、locale watcher 445–470）0 诊断**——首轮 Codex 报告的 129/137/141 连锁诊断源头（窄类型数组）已以显式 `FilterConfig<T>[]` 边界消除。最终裁定以 Windows 端 `npx tsc --noEmit` 为准 |
| 新增/修改行空白符（git diff --check 等价） | 0 问题（检出的空白行均为未触碰的基线行） |
| 写回后 SaveData/database.db | **180224 bytes / mtimeMs 1784030138650**（与首轮实施前完全一致，未变） |
| Git 安全配置（.git 文件直读） | HEAD → `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；pushurl `DISABLED`；push.default `nothing`；refs/heads/main 未变 |

### 3.2 未运行（须在 Windows 端执行，本会话无法在用户机器执行命令）

```powershell
npx vitest run src/tests/favorite-set-update.spec.ts src/tests/favorites-scoped-saver-patch.spec.ts src/tests/favorites-view-sync.spec.ts src/tests/folder-inline-expand.spec.ts
# 追加建议：src/tests/favorites-deep-link-router.spec.ts
npm run test:run    # 第一次（预期 0 failed；总量 1323+6=1329 total, 1 skipped）
npm run test:run    # 第二次
npm run build
npx tsc --noEmit --pretty false   # 预期：仅历史遗留诊断；useResourceFilter 129/137/141 连锁应消失
git diff --check
git rev-parse HEAD
git config --get remote.origin.pushurl
git config --get push.default
```

以上全部**未运行**，不声称通过。两次全量测试的精确 files/tests/passed/failed/skipped 数字待 Windows 端执行后由验收方回填。

## 4. Electron 手工回归

**未实际执行**（云端会话无法启动 Electron）。首轮报告 §5 的 10 步手工清单全部仍待执行；本轮新增关注点：真实应用中从收藏中心点击卡片 → 深链打开详情 → 星标/守卫正常（对应新增 spec 的端到端人工确认）。

## 5. 声明

- 未执行任何 git commit / push / publish / PR；HEAD、pushurl=DISABLED、push.default=nothing 经文件直读核验未变。
- 未运行 npm install，未修改 package.json / package-lock.json，未新增依赖。
- **未访问或修改真实 SaveData**：database.db 大小与 mtime 修复前后一致（180224 / 1784030138650）；全部测试仅用 `:memory:`/os.tmpdir 临时库。
- 未使用 reset/checkout/restore/stash/clean；既有未提交修改完整保留（9 文件 mtime 守卫零冲突）。
- 未开始第 13 阶段。

---

> 等待 Codex 在 Windows 端执行 §3.2 命令与手工回归后再次验收。
