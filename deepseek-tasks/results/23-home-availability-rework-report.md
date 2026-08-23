# 第23阶段｜首页裸路径资源探测边界与异步代次测试修复 返工报告

- 状态：**已实施，等待 Codex 独立重新验收；不自行宣称通过。** 返工通过前不得进入「App 壳层死筛选镜像与全局筛选事件桥清理」（23A-15）。
- 任务：本任务为 ACCEPT-084 的定向返工，只修复四项：① 裸路径当前资源探测；② 集成测试边界；③ A→B→A 异步代次测试；④ 格式门禁。
- HEAD：`0be0328fba2fbe9a4fc9172c03f5fd87690c91ff`

## 1. 四项修复说明

### ① 修复真实裸路径资源的当前选择探测（P1-1）

- 修改 `green-resources-manager/src/components/home/HomeResourceContextContent.vue` 的 `hasProbeInput()`。
- 原实现只接受 `storageBinding` 非 null 或 `isWebsite === true`，错误排除了「有真实非空 `resourcePath`、无 `storageBinding`」的当前选中资源。
- 现改为（与既有服务契约一致）：
  - `known` 非 null（推荐命中已携带权威 availability）→ 直接使用已知状态，**0 次探测**。
  - `known` 为 null，且满足以下任一真实输入 → 允许探测当前选中资源：`storageBinding` 非 null；`resourcePath` 是非空白真实字符串；`isWebsite === true`。
  - 三者都没有 → 显示 `unknown`，**0 次探测**。
- 裸路径调用走 `resolveResourceAvailability(null, originalPath, false)`（`input.storageBinding` 为 null、`input.resourcePath` 为真实路径），主进程 `storage-binding-service.js` 的旧资源兼容分支会返回 `AVAILABLE`（存在）或 `RESOURCE_NOT_FOUND`（缺失）。
- 未创建任何虚假 StorageBinding；未根据名称/pageId/封面/展示位置猜路径；首页列表渲染阶段仍 0 次批量探测；推荐项仍直接消费 `RecommendationHit.availability`、不再新增 IPC；`resolvedPath` 零写回、零渲染。

### ② 修复集成测试边界（P1-2）

- 修改 `green-resources-manager/src/tests/round23-home-availability.spec.ts`，把原「列表级 0 + recent 选择后 0」合并断言拆成三个明确阶段：
  1. 首页各陈列区仅渲染、未选择任何资源 → `resolveResourcePath` 0 次。
  2. recent 条目选择（真实生产 DTO 不携带 `resourcePath`）→ 诚实 `unknown` / 0 次降级（不伪造路径、不额外水合 IPC）。
  3. **选择真实携带裸 `resourcePath`（`storageBinding` null）的普通资源 → 恰一次只读探测**：使用真实水合资源组成员入口（`mediaGroupGetByResource` 返回含 v2 成员的组、`sqliteGetPageData` 提供真实裸路径行），断言 `resolveResourcePath(null, 'C:\\m\\v2.mp4', false)` 且 `AVAILABLE → available`；并新增组件级「裸路径 + `RESOURCE_NOT_FOUND → missing`」用例。
- 不再用「recent 没有路径」替代全部普通资源的选择探测验收。
- 同时更新 `green-resources-manager/src/tests/round23-home-context-folder-group.spec.ts`：资源组成员被选中后 `resolveResourcePath` 的旧「永久 0 次」断言改为 `1`（当前被选中的真实成员携带裸 `resourcePath`，允许且仅允许一次只读可用性探测）；列表/成员未选择时仍为 0；`activity`/`saveData`/`sqliteSaveResource`/`launch`/`play`/`delete`/`move`/`screenshot` 等危险动作仍全部为 0；不削弱其他 23A-12 覆盖。

### ③ 修复 A→B→A 无效异步覆盖测试（P2-1）

- 原测试让 A1 与 A2 都返回 `AVAILABLE`，无法证明第一轮 A 不覆盖第二轮 A。
- 现让 A2 返回 `RESOURCE_NOT_FOUND`，先提交后断言 `missing`；再让迟到的 A1 返回 `AVAILABLE`，最终仍断言 `missing`，从而可观察地证明第一轮 A 不会覆盖第二轮 A。
- 不以 `resolvedPath` 证明隔离（`resolvedPath` 保持零写回、零渲染）；A→B、A→B→A 代次隔离、卸载后迟到零写入、重复同身份不重复自动探测、手动重新检测只针对当前身份、推荐 known 状态不重新检测等覆盖均保留。

### ④ 清除格式门禁问题（P2-2）

- `CURRENT-STATE.md` 上一版本原新增尾部空行导致 `git diff --check` 失败（退出码 1）。本轮重新核对：所有修改文件无尾随空白、无多余 EOF 空行；返工后 `CURRENT-STATE.md` 追加的验收条目末尾无多余空行。
- 最终 `git diff --check` 退出码 0（仅既有 LF/CRLF 提示）。

## 2. 修改文件清单（本返工实际改动）

- `green-resources-manager/src/components/home/HomeResourceContextContent.vue` —— 修复 `hasProbeInput()` 接受裸 resourcePath。
- `green-resources-manager/src/tests/round23-home-availability.spec.ts` —— A→B→A 可观察状态、P1-2 三阶段拆分、裸路径 AVAILABLE/RESOURCE_NOT_FOUND 用例（新增 2 例：bare-path 组件用例 + 唯一裸路径集成用例，原 37 例 → 39 例）。
- `green-resources-manager/src/tests/round23-home-context-folder-group.spec.ts` —— 仅把「资源组成员选中后 resolveResourcePath 0 次」这一与当前探测直接冲突的旧断言更新为 1 次（只读探测）。
- `deepseek-tasks/CURRENT-STATE.md` —— 追加本条返工记录。
- 新增 `deepseek-tasks/results/23-home-availability-rework-report.md`（本报告）。

**未修改**：`HomeAvailabilityBadge.vue`、四语言 `home.json`、`round23-home-context-recommendation.spec.ts`、`HomeView.vue`（本返工未发现需改的真实输入组合缺陷）、`ResourceAvailabilityService.ts`、StorageBinding 类型/服务/仓储/IPC、Electron 主进程/preload、数据库/迁移/Repository、`App.vue`、`GenericResourceView.vue`、推荐引擎/性能测试/预算/timeout、`package.json`/lock/tsconfig/Vite 配置、主题、批量导入、桌宠冻结区、`MASTER-PLAN.md`、`src/fun-ui`。

## 3. 验证结果（本轮真实命令输出）

| 命令 | 结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | exit 0 / 0 diagnostics |
| `npx vitest run src/tests/round23-home-availability.spec.ts --reporter=verbose` | **39 passed / 0 failed** |
| `npx vitest run round23-home-context-recommendation.spec.ts round23-home-context-detail.spec.ts round23-home-context-folder-group.spec.ts` | **102 passed / 0 failed**（21+43+38） |
| `node scripts/check-ui-emoji.js` | exit 0（正式 UI 无 Emoji/符号） |
| `npx vitest run src/tests/round2c-emoji-gate.spec.ts` | 58 passed / 0 failed |
| `npx vitest run src/tests/recommendation-performance.spec.ts` | **14 / 14 passed** |
| `npm run test:run -- --silent=passed-only` | **281 files / 5652 tests：5648 passed / 4 skipped / 0 failed**（exit 0） |
| `npm run build` | exit 0（948 modules transformed / 5.79s） |
| `git diff --check` | exit 0（仅既有 LF/CRLF 提示） |
| `node --check` | **不适用**（本返工仅修改 .vue/.ts/.md，无纯 JS 文件） |

## 4. 真实 Electron 验证说明

真实 Electron 拔盘/离线卷验证本次仍未执行：无法安全构造离线卷/拔盘场景，且遵守「绝不访问真实 SaveData」的永久安全约束。本轮以依赖注入 + mock（组件/集成测试）完成自动测试；**未伪造「真实拔盘验证通过」**，真实拔盘场景继续保留到 23F 整体验收。

## 5. 数据库与安全基线（前后一致）

- HEAD：`0be0328fba2fbe9a4fc9172c03f5fd87690c91ff`（未回退）。
- `origin.pushurl`=DISABLED；`push.default`=nothing；私人备份 remote 未使用。
- 真实 `SaveData/database.db` 三项指纹前后一致：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`。
- Backups：670 files / 65863680 bytes（不变）；`pet-data.json` 不存在。
- 系统 Temp 历史 `grm-abi-probe-*-ud`：12 个（不新增、不删除）。
- 桌宠冻结区零改动；`src/fun-ui` 既有脏子模块原样保留。
- 测试仅 mock electronAPI / 内存 i18n / 内存 router / `:memory:` / 独立临时目录，零访问真实 SaveData。
- 未使用 reset/checkout/restore/clean/stash；未 npm install/npm ci；未 commit、未 push、未修改 remote。

## 6. 明确声明

- 当前选中裸路径资源确实调用一次既有解析服务（`resolveResourceAvailability(null, originalPath, false)`），不绕服务直连 IPC。
- 首页最近/继续/收藏/资源包等列表仍 **0 次批量探测**；推荐项 **0 次额外探测**。
- `resolvedPath` 零写回、零渲染；危险动作零新增。
- 所有异步代次测试使用 **可观察、可区分** 的结果。
- **未进入 23A-15**；未修改 StorageBinding 守卫链、推荐引擎/性能预算、数据库/迁移/Repository。
- **未 commit / 未 push**；真实 Electron 拔盘/离线卷验证未执行。
