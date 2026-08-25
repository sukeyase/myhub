# 第23阶段｜分类层级必填类型契约与测试数据库连接泄漏修复 返工报告

- 日期：2026-08-25
- 依据：ACCEPT-108 三项阻断；Round 23C v4 设计（ACCEPT-107）；批 1 实施报告。
- 性质：**只修复 ACCEPT-108 的三项阻断，不重写已通过主体，不进入批 2。已完成并自检全绿，等待 Codex 独立验收；不自行宣称通过。**
- 保留不回退：migration-004 spec 注册数量 7→8、category-allowed-types spec 错误码数量 15→18、migration-005 spec 真实 v4 夹具补分类表族（ACCEPT-108 判定为注册 008 后的必要事实联动，不要求回退）。

---

## 1. 三项 ACCEPT-108 阻断的关闭方式

### P1-1：CategoryRecord.parentId 由可选改为必填

- `src/types/category.ts` 最终声明：`parentId: string | null`（必填，注释说明迁移 008 后主进程 rowToRecord 恒输出本字段）。
- 未以此前「兼容旧夹具」为由改回可选；未使用 `any`/`as unknown`/`@ts-ignore`/`@ts-nocheck`/`Partial<CategoryRecord>` 返回值/虚假接口/双重断言绕过；未修改 tsconfig。
- 依据 `npx tsc --noEmit` 的真实诊断，为**全部 10 个直接构造 CategoryRecord 的测试夹具文件**补齐 `parentId`（均代表根分类 → `parentId: null`；两个工厂 `makeCategory` 取 `partial.parentId ?? null`）。逐一修改文件见 §2。

### P1-2：两处数据库连接泄漏 + 可重复残余验证 + 残留清理

- 两处 `openDb().prepare(...).get()` 改为显式连接生命周期（`const db=openDb(); try { ... } finally { db.close() }`），代码见 §3。
- `category-repository.spec.ts` 新增确定性泄漏门禁：afterEach 断言本测试自身临时目录在 `tmp.cleanup()` 后已删除（`expect(fs.existsSync(tmpPath)).toBe(false)`）——把此前 temp-dir helper 的 `console.warn` 升级为硬失败；该断言只观察本测试拥有的目录，并行安全。
- 另加「本 spec 单独运行时运行前后系统 TEMP 的 grm-test-* 集合不增长」的全局对比（beforeAll/afterAll），仅当进程 argv 恰好携带一个 .spec 目标且为本文件名时开启（`isStandaloneRun()`），避免并行全量下其它 worker 并发创建的目录被误判为本文件泄漏。
- 清理：严格 PowerShell 流程——解析每个目标绝对路径、校验父目录 == 系统 TEMP 根、名称严格匹配 `^grm-test-`、不删除 TEMP 根、不触碰 `grm-abi-*`/`grm-pet-*`/`grm-probe*` 等其他前缀。清理前记录 39 个，清理后确认 0 个，删除失败 0。

### P2：新增 `as any` 消除

- `category-i18n-contract.spec.ts` 层级错误键测试改为明确类型索引：`hierarchyCodes` 声明为 `as const` + `type HierarchyErrorCode = (typeof hierarchyCodes)[number]` + `ReadonlyArray<{ loc: string; errors: Record<HierarchyErrorCode, string> }>` + `satisfies Record<HierarchyErrorCode, string>` 收窄。零类型逃逸。
- 本文件其余 `as any` 命中（L43/48/50-52/56/60/68/99/107/113/132）均为**批次一之前的历史遗留**（如 `(window as any).electronAPI`、`as any[]` 迭代），非本次返工新增；本次返工 diff 未新增任何 `any`/`@ts-ignore`/`@ts-nocheck`/`unknown as`。

## 2. 因父级必填修改的全部测试夹具

| 文件 | 修改位置 | 补值 |
|---|---|---|
| category-center-view.spec.ts | systemCat / customCat 工厂 | `parentId: null` |
| category-delete-confirm.spec.ts | customCategory | `parentId: null` |
| category-edit-dialog.spec.ts | customCategory | `parentId: null` |
| category-picker-dialog.spec.ts | cat() 工厂 | `parentId: null` |
| category-resource-view.spec.ts | makeApi 内 categoryRecord | `parentId: null` |
| category-sidebar-overlay.spec.ts | systemCat 工厂（customCat 复用其扩展） | `parentId: null` |
| fix1-category-create-chain.spec.ts | systemCat / makeApi 内 createSpy cat | `parentId: null` |
| r5-navigation.spec.ts | systemCat 工厂 | `parentId: null` |
| round23-home-category-entries.spec.ts | makeCategory 工厂 | `parentId: partial.parentId ?? null` |
| round23-home-package-preview.spec.ts | makeCategory 工厂 | `parentId: partial.parentId ?? null` |

以上均只涉及测试夹具构造；未修改任何 renderer 生产逻辑/组件/composable，未修改 global.d.ts（tsc 证明必填类型可直接被既有导入消费，无需纯类型同步）。tsc 未再指出其它 CategoryRecord 对象字面量缺 parentId。

## 3. 两处数据库连接关闭代码

**parentWith100LeafChildrenComputesSubtreeHeightTwo**：
```ts
    const totalDb = openDb()
    let total = 0
    try {
      total = (totalDb.prepare('SELECT COUNT(*) AS c FROM categories').get() as { c: number }).c
    } finally {
      totalDb.close()
    }
    expect(total).toBeGreaterThanOrEqual(110)
```
**descendantTraversalNeverExceedsAuthoritativeCategoryCount** 同理（`totalBeforeDb`）。

## 4. 连续两轮 category-repository 测试的前后 grm-test-* 集合差值

| 轮次 | 运行命令 | 前 | 后 | 集合差 | 测试结果 |
|---|---|---|---|---|---|
| A | `npm run test:run -- --silent=passed-only src/tests/category-repository.spec.ts` | 39 | 39（名称集合逐项相同） | **0** | 62 passed |
| B | 同上 | 39 | 39（名称集合逐项相同） | **0** | 62 passed |
| 修复后复核 | 同上 | 0 | 0 | **0** | 62 passed |

两个周期新增数均为 0；说明连接泄漏已关闭，测试不再产出新残留。

## 5. 全量测试前后 grm-test-* 集合差值

- `npm run test:run -- --silent=passed-only`：运行前 0，运行后 0，差值 **0**。
- 全量结果：**290 files / 5863 passed / 4 skipped / 0 failed**（exit 0）。

## 6. 清理前后 grm-test-* 数量

- 清理前：39（全部直接位于系统 TEMP 根下、名称严格匹配 grm-test-*、目录内为 test.db——与 ACCEPT-108 描述一致）。
- 清理：严格校验后逐一删除，删除失败 0。
- 清理后：**0**。
- 未触碰 grm-abi-*/grm-pet-*/grm-probe* 等其他前缀；未删除 TEMP 根；本轮无新增 grm-smoke-*/grm-probe*。

## 7. i18n 测试使用的明确索引类型

```ts
const hierarchyCodes = ['CATEGORY_INVALID_PARENT', 'CATEGORY_PARENT_CYCLE', 'CATEGORY_PARENT_DEPTH_EXCEEDED'] as const
type HierarchyErrorCode = (typeof hierarchyCodes)[number]
const locales: ReadonlyArray<{ loc: string; errors: Record<HierarchyErrorCode, string> }> = [
  { loc: 'zh-CN', errors: zhCNCategories.errors satisfies Record<HierarchyErrorCode, string> },
  { loc: 'zh-TW', errors: zhTWCategories.errors satisfies Record<HierarchyErrorCode, string> },
  { loc: 'en', errors: enCategories.errors satisfies Record<HierarchyErrorCode, string> },
  { loc: 'ja', errors: jaCategories.errors satisfies Record<HierarchyErrorCode, string> },
]
for (const code of hierarchyCodes) {
  for (const { loc, errors } of locales) {
    const value = errors[code]
    expect(value, `${loc} 缺少 ${code}`).toBeTypeOf('string')
    expect(value.length, `${loc} 的 ${code} 为空`).toBeGreaterThan(0)
  }
}
```

## 8. diff 新增类型逃逸扫描结果

- 对本次返工修改/新增的全部文件做字符串扫描（`as any` / `as unknown` / `unknown as` / `@ts-ignore` / `@ts-nocheck`）：
- 本次返工**新增**的行：零命中（类型/连接/断言/注释均无逃逸；注释已改写，不包含 `as any`/`unknown as` 字样，避免字符串扫描误判）。
- `category-i18n-contract.spec.ts` 剩余 `as any` 命中全部为批次一之前的历史遗留（原文件既有），本次未新增。
- `src/types/category.ts`、migration-008 spec：零命中。

## 9. 真实验证结果

| # | 命令（cwd = green-resources-manager） | 退出码 | 结果 |
|---|---|---|---|
| 1 | `npx tsc --noEmit --pretty false` | 0 | 0 diagnostics |
| 2 | 定向返工批次（14 文件：category-repository、category-i18n-contract、category-center-view、category-delete-confirm、category-edit-dialog、category-picker-dialog、category-resource-view、category-sidebar-overlay、fix1-category-create-chain、r5-navigation、round23-home-category-entries、round23-home-package-preview、migration-008-category-parent-hierarchy、category-ipc） | 0 | **14 files / 253 passed / 0 failed**（连续两次复跑均绿） |
| 3 | `npm run test:run -- --silent=passed-only src/tests/category-repository.spec.ts`（连续三轮） | 0 | 62 passed ×3；前后 grm-test-* 差值 0 |
| 4 | `npm run test:run -- --silent=passed-only` | 0 | **290 files / 5863 passed / 4 skipped / 0 failed** |
| 5 | `npm run build` | 0 | ✓ built in 11.87s |
| 6 | `node scripts/check-ui-emoji.js` | 0 | 正式 UI 无 Emoji/符号图标 |
| 7 | `git diff --check` | 0 | 干净 |
| 8 | `node --check` 008 迁移 / category-repository.js / migrations/index.js | 0×3 | 语法通过 |

说明：一次全量首次运行因「构建与测试并发」叠加 `pretest:run` 的 `npm rebuild better-sqlite3`（node-gyp）瞬态失败，非代码错误；随后单独/无并发重跑全量即 0 failed，且 better-sqlite3 原生模块独立加载正常（该变更为 `npm rebuild` 工具链瞬时抖动，与内容无关）。

## 10. 数据库、Backups、Git 与桌宠安全核对（结束前实测）

- 真实 database.db：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC mtime `2026-08-23T08:43:58.4133014Z` —— 与基线完全一致（本轮零真实库访问）。
- Backups 目录：670 files / 65863680 bytes，与基线一致。
- HEAD：`110debbeac686d1ea121b9b6f93fa795f71f268b`（未回退）；`remote.origin.pushurl=DISABLED`；`push.default=nothing`。
- `pet-data.json` 不存在；桌宠冻结区零改动；`src/fun-ui` 既有脏子模块保持原样。
- 未 commit/push/publish/PR；未 reset/checkout/restore/clean/stash；未 npm install/npm ci。
- 系统 TEMP 残留 grm-test-* 已清零；本轮无新增 grm-smoke-*/grm-probe*；调试探针/临时脚本已全部删除。

## 11. 未进入批 2 及后续功能的明确声明

本返工仅关闭 ACCEPT-108 三项阻断（必填类型契约、连接泄漏与残留验证、新增 as any），未实现任何新功能，行为与批 1 已通过主体保持一致。**未进入**：Round 23C 批 2「分类中心工作区外壳与数据加载状态收口」及其后各批、Round 23D 资源页、23E 搜索收藏、第 24 阶段主题精修、桌宠。完成后立即停止，等待 Codex 独立验收；不自行开始下一个小阶段。
