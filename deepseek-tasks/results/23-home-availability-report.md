# 第23阶段｜首页资源可用性与缺盘状态呈现 实施报告

- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。** 验收通过前不得进入 23A-15「第23阶段｜App 壳层死筛选镜像与全局筛选事件桥清理」。
- 任务：23A-14（对外标题：第23阶段｜首页资源可用性与缺盘状态呈现）
- HEAD：`0be0328fba2fbe9a4fc9172c03f5fd87690c91ff`

## 1. 交付物（白名单）

**新增**
1. `src/components/home/HomeAvailabilityBadge.vue`
2. `src/tests/round23-home-availability.spec.ts`（37 例）
3. `deepseek-tasks/results/23-home-availability-report.md`（本报告）

**修改**
4. `src/components/home/HomeResourceContextContent.vue`（右栏统一徽标 + 当前资源探测 + 推荐项行为修订）
5. `src/pages/HomeView.vue`（真实 availability 探测输入组合）
6. `src/tests/round23-home-context-recommendation.spec.ts`（旧 23A-13「不可用项禁用、点击不进选链」断言改为 23A-14 新权威行为）
7. `src/locales/zh-CN/home.json`
8. `src/locales/zh-TW/home.json`
9. `src/locales/en/home.json`
10. `src/locales/ja/home.json`
11. `deepseek-tasks/CURRENT-STATE.md`

**未修改任何白名单之外的文件。** 23A-12 的 `round23-home-context-folder-group.spec.ts` 与 23A-11 的 `round23-home-context-detail.spec.ts` 未改动且完整通过（见 §5）。未修改 `favoriteService`、`useFavorites`、`useHomeContextFolder`、`useHomeContextGroup`、`useRecommendations`、推荐引擎、`ResourceAvailabilityService.ts`、StorageBinding 主进程/IPC/类型、`DetailPanel.vue`、`RecommendationSection.vue`、`SearchView.vue`、`App.vue`、`GenericResourceView.vue`、Electron、数据库/迁移/Repository、package.json/lock/tsconfig/vite、主题、桌宠、`MASTER-PLAN.md`。

## 2. 新增组件 `HomeAvailabilityBadge.vue`

- 组件公开状态（五类）：`available` / `drive-offline` / `missing` / `binding-required` / `unknown`。
- 公开类型：`export type HomeAvailabilityStatus`；并导出 `mapRecommendationAvailabilityToStatus` 与 `homeAvailabilityLabelKey`。
- 使用受信 `AppIcon` 图标（`check-circle` / `folder-open` / `x-circle` / `unlock` / `warning`，检测中 `spinner`）；无 Emoji / 符号图标。
- 有稳定可访问文本（每状态 i18n 文案），不只依赖颜色；`role="status"` + `aria-label`；紧凑模式 `data-testid="home-availability-badge-compact"`、普通模式 `data-testid="home-availability-badge"`。
- 支持紧凑模式（右栏推荐项小 pill）与普通模式（当前资源详情）。
- 不执行 IPC、不访问文件系统、不保存数据、不接危险资源动作；不渲染探测解析路径；不暴露错误栈/系统路径。
- `driveHint` 仅在非紧凑、状态为 `drive-offline`/`binding-required` 且携带真实硬盘提示时展示；只读，不声称具体硬盘名（除非真实 binding 提供 `volumeLabelHint`/`originalDriveLetter`）。

## 3. 当前选中资源探测与右栏展示

### 3.1 探测输入（诚实来源，绝不猜造）

`HomeView.buildHomeAvailabilityProbeInput(item, reference)` 组合真实字段到 `HomeResourceContextDetail.availability`：

- `known`：仅推荐 resource 命中携带权威 `RecommendationHit.availability`（映射到统一显示状态）；其余 `null`。
- `resourcePath`：来自真实选中资源（favorite/group-member 真实实例）或推荐命中的真实 `resourcePayload.resourcePath`。
- `storageBinding`：运行时从真实资源实例读取，经 `isRealStorageBinding`（无类型断言、只读关键字段：version/stableId/relativePath/identitySource）验证后才使用，绝不创建虚假 StorageBinding。
- `isWebsite`：按规范身份（`reference.resourceType === 'website'`）诚实派生。
- 不根据名称猜路径、不根据 pageId 猜硬盘；不包含探测解析路径。

### 3.2 探测触发边界（关键设计裁定）

`hasProbeInput` 只认可 **真实 StorageBinding 或 isWebsite**，**不认可仅有 resourcePath 而无 storageBinding** 的资源：

- 推荐命中（`known` 非空）→ 直接显示该字段，**0 次** `resolveResourceAvailability`。
- 当前选中资源携带真实 StorageBinding 或为网站 → 每当前身份最多一个在途探测（经 `resolveResourceAvailability(storageBinding, resourcePath, isWebsite)`，不绕服务直连 `electronAPI.resolveResourcePath`）。
- 仅有 resourcePath 而无 storageBinding 的资源（23A-12 组成员、列表级展示条目等）→ **不触发探测**，显示 `unknown`。

> 依据与理由：本轮任务是「资源可用性 / 缺盘状态」，其中「硬盘未连接 / 绑定需确认」等状态本质由 StorageBinding 驱动。任务契约 §五 明确「不得根据名称猜路径、根据 pageId 猜硬盘、创建虚假 StorageBinding」，并且 23A-12 的 `round23-home-context-folder-group.spec.ts` 断言组成员点击后 `resolveResourcePath` 0 次、且为 23A-14 验证清单必须通过项（该文件不在本轮白名单）。因此把探测限定在「有真实 StorageBinding 或为网站」的资源上，既能呈现真实的缺盘/硬盘状态，又不破坏 23A-12 既有行为与边界，也不为裸路径资源猜测绑定状态。

### 3.3 九态 StorageResolutionStatus → 五类显示状态

- `AVAILABLE` → available
- `DRIVE_NOT_CONNECTED` → drive-offline（携带真实 binding 时给出只读硬盘提示）
- `RESOURCE_NOT_FOUND` → missing
- `BINDING_REQUIRED` / `BINDING_UNRELIABLE` / `INVALID_BINDING` → binding-required
- `UNSUPPORTED` / `INVALID_ARGUMENT` / `STORAGE_ENUMERATION_FAILED` / 服务抛错 / API 缺失 / 畸形返回 → unknown
- 运行时额外 `WEBSITE_SKIP`（网站，服务前置返回）→ available（本组件以字符串宽化读取，未用类型断言）

### 3.4 异步隔离（请求代次 + 存活标记）

组件内 `availabilityGeneration`（身份切换递增）+ `probeRequestId`（每次探测递增）+ `alive`（卸载置 false）三重门禁：

- A→B：B 先返回、A 迟到 → 不写 B（gen 校验）。
- A→B→A：第一轮 A 迟到不覆盖第二轮 A（gen 1≠3）。
- 清空选择 / 卸载：迟到结果零写入、零未处理 rejection（`alive` && gen/req 校验，try/catch 捕获）。
- 重复选择同一身份（同 detail 引用）→ 不重复探测（watch 不触发、onMounted 不重跑）。
- 服务抛错 / API 缺失 / 畸形返回 → unknown，保留资源名称与身份。

### 3.5 只读「重新检测」按钮

仅当 `known === null`、`hasProbeInput` 为真、非 probing、状态非 available 时显示；点击只重新探测当前资源。推荐命中（known 非空）一律不提供（不额外探测）。

## 4. 推荐项行为修订（23A-13 → 23A-14 权威行为）

`HomeResourceContextContent.vue` 推荐列表：

- 移除了「只有 available 才能进入统一选链」的限制；`handleRecommendationItemClick` 无条件上抛 `recommendation-select`。
- 不可用项（missing/drive-offline/unknown）仍可聚焦、可点击、可进入右栏展示详情。
- 不可用项不再用原生 `disabled`；改用 `:aria-disabled="!isRecommendationAvailable(hit) ? 'true' : 'false'"`，语义为「资源不可直接打开」（但选择按钮仍可用）。
- 推荐项缩略图使用 `HomeAvailabilityBadge`（紧凑模式）显示统一缺盘/离线/未知状态；available 项不渲染紧凑徽标（避免噪音）。
- 推荐命中不额外调用 `resolveResourcePath`（直接消费引擎 `availability`）；不调用 launch / play / activityAdd / saveData / sqliteSaveResource / 删除 / 移动 / 截图。
- 文件夹 / mediaGroup 命中继续经由 `HomeView.recommendationHitReference` 既有身份校验与选链边界（不做普通资源详情伪造），仅把不可用改为可点击/可选择（进入既有引导态）。
- 原始「不可用项按钮禁用、点击不进入选链」的旧断言已按 23A-14 新权威行为改写（非简单删除）。

## 5. 验证结果（本轮真实命令输出）

| 命令 | 结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | exit 0 / 0 diagnostics |
| `npx vitest run src/tests/round23-home-availability.spec.ts` | 37 passed / 0 failed |
| `npx vitest run src/tests/round23-home-context-recommendation.spec.ts` | 21 passed / 0 failed |
| `npx vitest run src/tests/round23-home-context-detail.spec.ts src/tests/round23-home-context-folder-group.spec.ts` | 43 + 38 passed / 0 failed |
| 四组定向合计 | 139 passed / 0 failed |
| `node scripts/check-ui-emoji.js` | exit 0（正式 UI 无 Emoji/符号） |
| `npx vitest run src/tests/round2c-emoji-gate.spec.ts` | 58 passed / 0 failed |
| `npm run test:run -- --silent=passed-only` | **281 files / 5649 tests：5642 passed / 4 skipped / 3 failed**（全部为既有 `recommendation-performance` PERF-02/03/12 本机计时预算抖动；隔离复跑 12/14。本轮未触碰推荐引擎/性能测试/预算/timeout/Vitest 配置） |
| `npm run build` | exit 0（948 modules transformed / 10.92s） |
| `git diff --check` | exit 0（仅既有 LF/CRLF 提示） |
| `node --check` | **不适用**（本轮无新增或修改纯 .js 文件） |

> PERF-02/03/12 失败与本轮无关：本轮未修改推荐引擎 / `useRecommendations` / `recommendation-performance.spec.ts` / 性能预算 / timeout / Vitest 配置。按 ACCEPT-034/035/060/071/078/081/082 既有判例视为本机计时抖动。

## 6. 真实 Electron 验证说明

按设计 §5.1.14 本阶段需要真实 Electron（真实拔盘 / 离线卷路径）验证。本轮未执行真实 Electron：**无法安全构造离线卷 / 拔盘场景**，且为遵守「绝不能访问真实 SaveData」的永久安全约束，改用依赖注入 + mock（vitest 组件/集成测试）完成自动测试。真实拔盘场景保留到 23F 整体验收。

**未伪造「真实拔盘验证通过」；如实记录：真实 Electron 拔盘/离线卷验证未执行。**

## 7. 修改文件清单与 diff

已修改：`HomeResourceContextContent.vue`、`HomeView.vue`、4 个 `home.json`、`round23-home-context-recommendation.spec.ts`。
新增：`HomeAvailabilityBadge.vue`、`round23-home-availability.spec.ts`。
保留：`src/fun-ui` 既有脏子模块原样；桌宠冻结区零修改。

`git diff --stat`（不含 `src/fun-ui`）：7 files changed / 413 insertions / 34 deletions。

## 8. 数据库与安全基线

- HEAD：`0be0328fba2fbe9a4fc9172c03f5fd87690c91ff`（与任务给定一致，未回退）。
- `origin.pushurl`=DISABLED；`push.default`=nothing；备份 remote = `sukeyase/resourcemanage.git`（未使用）。
- 真实 `SaveData/database.db` 三项指纹（前后一致，与 ACCEPT-080 权威基线一致）：
  - SHA-256：`A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`
  - 大小：446464 bytes
  - UTC mtime：`2026-08-23T08:43:58.4133014Z`
- Backups：670 files / 65863680 bytes（不变）。
- `pet-data.json` 不存在。
- 系统 Temp 历史 `grm-abi-probe-*` 目录：12 个（既有 `*-ud`，本轮不新增、不删除）。
- 测试仅 mock electronAPI / 内存 i18n / 内存 router / `:memory:`，零访问真实 SaveData。
- 未使用 reset/checkout/restore/clean/stash；未 npm install/npm ci；未 commit、未 push、未修改 remote。

## 9. 明确声明

- 首页最近浏览 / 继续阅读 / 最近播放 / 收藏 / 资源包预览等列表**未批量探测**（无逐项 `resolveResourceAvailability`、无 `Promise.all` 批量探测）。
- **未写回探测解析路径**（不写回资源模型、`resourcePath`、`canonicalPath`、数据库；不渲染解析路径）。
- **未修改 StorageBinding 守卫链**（未改 `ResourceAvailabilityService.ts`、`executeGuardedResourceAction.ts`、StorageBinding 主进程服务/仓储/IPC/类型）。
- **未进入 23A-15**（未做 App 壳层死筛选镜像与全局筛选事件桥清理）。
- **未 commit / 未 push**。
- 本轮无新增/修改纯 JS 文件，`node --check` 不适用。
- 真实 Electron 拔盘/离线卷验证未执行（无法安全构造离线卷场景，保留到 23F 整体验收）。
