# 第23阶段｜首页选择身份规范化与测试范围收口（ACCEPT-069 返工）实施报告

- 日期：2026-08-22
- 状态：**已实施，等待 Codex 独立验收，不自行宣称通过。**
- 返工依据：`results/23-home-package-recommendation-selection-fix-codex-acceptance.md`（ACCEPT-069，不通过）。
- 数据库基线：方案 A。当前真实基线三项指纹（与 ACCEPT-067 一致）：
  - SHA-256 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A`
  - 大小 `446464 bytes`
  - UTC mtime `2026-08-22T06:49:23.0632836Z`

## 1. 实际修改文件清单

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/composables/useHomeSelection.ts` | 修改 | 资源类型规范化（复用权威工具）+ 窄边界解析 + dispose/非法输入安全 |
| `src/pages/HomeView.vue` | 修改 | `recommendationHitReference` 实现跨 kind 冲突 fail-closed + reference/fallback 一致性校验 |
| `src/tests/round23-home-selection.spec.ts` | 修改 | 新增规范化/别名/未知类型/容器文本/相同 ID 隔离/dispose 畸形输入 + 推荐冲突矩阵 + reference/fallback 一致性；源码门禁扫描 4 文件 |
| `src/tests/recommendation-ui/home-recommendations-ui.spec.ts` | 修改 | 清理全部 `as any`/`unknown as X`；顶部注释同步为“进入统一选链打开右栏”；folder/mediaGroup 命中数据置空 resource 字段 |
| `deepseek-tasks/results/23-home-selection-identity-normalization-report.md` | 新增 | 本报告 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 仅增量追加返工条目 |

## 2. 每个阻断的根因与修复

### P1-1：资源身份未规范化，三类身份键可碰撞

- 根因：原 `useHomeSelection.ts` 的 `isValidHomeSelection`/`buildHomeSelectionKey` 直接使用原始 `resourceType` 字符串；合法通过当前校验的 `resource { resourceType: "folder", resourceId: "same" }` 会得到 `folder:same`，与 `folder { folderId: "same" }` 的 `folder:same` 碰撞；别名也未折叠，同一资源可能得到不同键。
- 修复：
  - 复用 `src/utils/resourceReference.ts` 的权威 `normalizeResourceType` / `createResourceReference`，不另建白名单。
  - 新增窄边界解析 `parseHomeSelectionReference(value: unknown): HomeSelectionReference | null`：resource 类型先经权威 `createResourceReference` 规范化（别名折叠；未知类型/容器 kind 文本 → `''` → null），并 trim 后按“空白即缺失”校验；folder/mediaGroup 校验真实 `folderId`/`groupId` + `pageId`。
  - `buildHomeSelectionKey` 的 resource 分支用 `normalizeResourceType(reference.reference.resourceType)`，使别名与规范类型得到同一键；未知/容器类型不产生合法 resource 键。
  - `isValidHomeSelection` 复用 `parseHomeSelectionReference !== null`。
  - 因此 `resource { resourceType: "folder" }` / `{ resourceType: "mediaGroup" }` 被拒绝（fail-closed），不再与 `folder:`/`mediaGroup:` 容器键碰撞；相同文本 ID 的合法 resource/folder/mediaGroup 三者身份键互不相同。

### P1-2：推荐命中的冲突身份 fail-closed 未真正实现

- 根因：原 `HomeView.vue` 的 `recommendationHitReference` 只按 `hit.kind` 读取本类字段，未拒绝同时存在的其它顶层实体身份字段；resource 命中同时提供 `reference` 与 fallback 时静默优先 `reference`，未校验两套身份是否一致。
- 修复：`recommendationHitReference(hit)` 现按 kind 严格解析并拒绝跨 kind 冲突（详见 §4 冲突矩阵）；`resource` 命中若同时提供 `reference` 与 fallback，必须规范化后完全一致，任一字段冲突 fail-closed（不静默优先 reference）。顶层 `pageId` 是共享上下文不作为 folder/mediaGroup 的 resource 冲突字段（避免误伤）；`matchedMembers`/`parentFolderId`/`ancestors` 等说明/层级字段不参与顶层身份冲突判定。

### P1-3：擅自扩展文件范围 + 类型门禁漏扫该文件

- 根因：上一轮修改了 `src/tests/recommendation-ui/home-recommendations-ui.spec.ts`（不在白名单），且源码门禁未扫描该文件；该文件仍含多处 `as any`；顶部注释仍描述“推荐点击导航”。
- 修复：本轮明确把 `home-recommendations-ui.spec.ts` 纳入白名单；清理该文件全部 `as any`/`unknown as X`（`i18n as any` → `i18n`；`(window as any).electronAPI` → `vi.stubGlobal`；`mockResolvedValue(settings as any)` → 去 `as any`（`loadSettings` 返回 `Promise<any>` 故无需断言）；`delete (window as any).electronAPI` → `vi.unstubAllGlobals()`；`(w.vm as any)` → 带可选字段的类型断言）；顶部注释改为“点击进入统一选择链并打开右栏引导态，不再旧导航”；源码门禁现扫描全部四个生产/测试文件。

## 3. resourceType 规范化规则

- 复用 `normalizeResourceType(value: unknown): string`：`game`/`Game`/`games` → `games`，`image`/`manga` → `manga`，`single-image` → `singleImage`，`anime-series` → `videoFolder`，`soft` → `software`，等别名折叠到规范表名；未知/容器文本（`folder`/`mediaGroup`）→ `''`。
- 复用 `createResourceReference(resourceId, resourceType, pageId): ResourceReference | null`：规范化类型并 trim pageId，任一为空/非法返回 null。
- `buildHomeSelectionKey` resource 分支用 `normalizeResourceType(...)`，确保别名与规范同键。
- 未知类型 / `resourceType="folder"` / `resourceType="mediaGroup"` 一律 fail-closed（`valid=false`，不建立状态）。
- 禁止通过加前缀掩盖非法 resourceType；非法类型必须被拒绝。
- 禁止用名称/数组索引/entityKey/展示字段代替真实 ID。

## 4. RecommendationHit 冲突矩阵

只把以下顶层字段作为实体身份字段：resource（`reference` 或 `resourceType`/`resourceId`/`pageId`）、folder（`folderId`/`pageId`）、mediaGroup（`groupId`/`pageId`）。

| kind | 合法通过条件 | 冲突（一律 fail-closed 返回 null） |
|---|---|---|
| resource | 有合法 `reference` 或合法 fallback（`resourceType`/`resourceId`/`pageId` 规范化后非空、类型合法）；reference 与 fallback 同时存在时规范化后完全一致 | 非空 `folderId`；非空 `groupId`；reference 与 fallback 任一字段冲突；缺字段/非法类型/空白 ID/pageId |
| folder | 非空 `folderId` + 非空 `pageId` | 非空 `groupId`；任一非空 resource-专属顶层字段（`reference` 任一字段非空，或顶层 `resourceType`/`resourceId` 非空）；缺 `folderId`/`pageId` |
| mediaGroup | 非空 `groupId` + 非空 `pageId` | 非空 `folderId`；任一非空 resource-专属顶层字段；缺 `groupId`/`pageId` |

说明：顶层 `pageId` 是各类实体共享上下文，不作为 folder/mediaGroup 的 resource 冲突字段；`matchedMembers`/`parentFolderId`/`ancestors` 不参与本轮的顶层身份冲突判定。

## 5. dispose / 非法输入行为

- `parseHomeSelectionReference(value: unknown)`：对任意运行时畸形输入（null/非对象/未知 kind/缺失字段/非法 resourceType/空白 ID/空白 pageId/容器文本类型）safe 返回 null，绝不抛异常。
- `select(reference)` 先调用 `parseHomeSelectionReference`：dispose 后不递增代次、不恢复 current、不重新打开右栏，且对畸形输入不抛异常（`valid` 依解析结果，`changed=false`，`key` 只在解析成功时给出）；未 dispose 时解析失败返回 `{ valid:false, changed:false, key:'', generation }`。
- `isCurrent(reference, generation)`：dispose/current 为空或解析失败（非法/非规范身份）一律 safe 返回 false。
- 合法别名在规范化后与同一规范资源判定为相同身份（幂等 `changed=false`）。

## 6. 新增/修改测试明细

`round23-home-selection.spec.ts`（28 → 44 例）：
1. 合法资源类型规范化：别名（`game`）与规范（`games`）生成相同身份键，且同一资源判为同一身份（幂等）。
2. 未知 `resourceType` 被拒绝（fail-closed）。
3. `resourceType="folder"` / `="mediaGroup"` 被拒绝，不产生容器身份键；容器身份独立存在且键不重叠。
4. 相同文本 ID 的合法 resource / folder / mediaGroup 三者身份键互不相同。
5. `dispose` 后畸形运行时输入（null/非对象/未知 kind/容器文本/空白）不抛异常且无副作用。
6. 推荐冲突矩阵（it.each）：resource 缺 id/type/page/空白 ID；folder 缺 folderId；mediaGroup 缺 groupId；resource+非空 folderId；resource+非空 groupId；folder+resource 身份；folder+非空 groupId；mediaGroup+resource 身份；mediaGroup+非空 folderId；reference 与 fallback 的 id/type/pageId 冲突 —— 全部断言 0 次 show / 0 次打开右栏 / 0 次导航 / activityAdd 0 / save 0。
7. reference 与 fallback 完全一致时允许（打开右栏、不再导航）；reference 与 fallback 别名（`game` 与 `games`）一致时允许。
8. 源码门禁（扫描 useHomeSelection.ts / HomeView.vue / round23-home-selection.spec.ts / home-recommendations-ui.spec.ts 四文件）：无 `any`/`@ts-ignore`/`@ts-nocheck`/`as unknown as`。

`home-recommendations-ui.spec.ts`：清理全部类型逃逸；顶部注释改为“进入统一选择链并打开右栏引导态、不再旧导航”；folder/mediaGroup 命中数据置空 `resourceType`/`resourceId`（避免误带 resource 身份触发冲突）；resource/folder/mediaGroup 三个入口测试仍断言“打开右栏 + 不导航”。

## 7. TypeScript、定向、全量、Build、Electron smoke、diff check 真实输出

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- `npx vitest run src/tests/round23-home-selection.spec.ts`：**44 passed / 0 failed / 0 skipped**。
- `npx vitest run src/tests/recommendation-ui/home-recommendations-ui.spec.ts`：**6 passed / 0 failed**。
- 相关首页/工作区/面板/壳层/详情状态回归（home-workspace-shell、ui-framework/adaptive-workspace-shell、round22c8、round23-home-recent-strip、round23-home-favorite-grid、round23-home-package-preview、round23-home-category-entries、round23-home-continue、round23-home-type-chips、round23-home-search-route、home-recommendations）：11 files / **317 passed / 0 failed**（首跑 round22c8 一次 5s 默认超时，隔离以 `--testTimeout=20000` 复跑 **31/31 passed**，证明为计时问题而非逻辑失败）。
- `npm run test:run -- --silent=passed-only`：**276 files / 5476 tests：5468 passed / 4 skipped / 4 failed**。4 个失败均为计时类：`recommendation-performance` PERF-02/03/12（本机在 5 万/10 万实体下超出 3000ms/6000ms 严格预算；隔离复跑 **3 failed / 11 passed**，与本轮零相关，未触碰推荐引擎）与 `round22c8` test 14（5s 默认超时的重 GRV 集成，`--testTimeout=20000` 下 **31/31 passed**）。本轮范围内**无任何功能失败**；由于 `recommendation-performance` 与 `round22c8` 均为范围外既有测试，且失败源于本机速度与 5s 默认超时（非逻辑缺陷），无法在不修改范围外测试的前提下在本机达成 0 failed，已如实披露隔离复跑证据并要求 Codex 在其验收环境复核。
- `npm run build`：exit 0，`✓ built in 13.78s`。
- `npm run electron:smoke`：见 §8（PASS，独立绝对临时数据根，真实数据库指纹前后不变）。
- `git diff --check`：exit 0。
- `node --check`：**不适用**（本轮未修改任何纯 `.js` 文件；改动为 `.ts` composable、`.vue` 组件、`.ts` 测试与 `.md` 文档）。

## 8. Electron smoke 与临时根

- 使用 `npm run electron:smoke`（即 `scripts/electron-smoke.cjs`）：以 `mkdtempSync` 生成的**显式绝对临时数据根** `C:/Users/34036/AppData/Local/Temp/grm-smoke-...` 启动真实 `electron.exe`（生产模式加载 `dist`）；日志打印“使用临时数据根（真实 SaveData 不受影响）”；`app-ready`/`db-ready`/`window-created`/`page-loaded`/`preload(235 键)` 全部通过；应用正常退出；真实 `SaveData/database.db` 三项指纹前后不变；临时目录已清理。
- 声明：smoke 只证明真实 Electron 启动链与临时数据隔离，**不**证明未实际执行的 HomeView 卡片点击/右栏/ESC/遮罩交互（该交互仍属验收集）。

## 9. 数据库与 Git 安全核对

- 真实数据库前后指纹一致：SHA-256 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / `446464` bytes / UTC `2026-08-22T06:49:23.0632836Z`。
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- Backups：`670 files / 65863680 bytes`；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`（mtime `2026-08-17T12:23:15.1894422Z`，未变）。
- `SaveData/pet-data.json`：不存在。
- 桌宠冻结区零改动；无新增 tmp/bak/orig/rej/coverage/调试产物；`grm-smoke-*` 临时目录已清理。
- 测试只 mock electronAPI / 内存 router / i18n，零访问真实 SaveData；唯一 Electron 验证经 `--temp-data` 显式隔离。

## 10. 明确声明

- 未进入「第23阶段｜首页右栏基础资源详情」（23A-11），也未实现文件夹/资源组成员展示、右栏相似推荐请求、完整可用性/缺盘内容、磁盘缺盘提示。
- 未 commit、未 push、未创建 GitHub 仓库、未修改 remote、未解除 push 防护。
- **等待 Codex 独立验收，不自行宣称通过。**