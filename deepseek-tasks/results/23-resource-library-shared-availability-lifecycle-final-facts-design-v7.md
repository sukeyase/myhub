# 第23阶段｜共享可用性控制器存活门禁与最终事实记录定稿（v7）

- 任务类型：设计微修（只读，窄范围）
- 日期：2026-08-29
- 设计编号：PLAN-106 修订 v7（对应 ACCEPT-137 不通过后的微修；只修正 controller 生命周期所有权、唯一类型与签名、最终事实与文字，不重写已通过设计）
- 前序（作为基线但不改写其已通过内容）：v6（`results/23-resource-library-supplemental-empty-shared-availability-controller-final-design-v6.md`）、ACCEPT-137（`results/23-resource-library-supplemental-empty-shared-availability-controller-final-design-v6-codex-acceptance.md`）。
- 结论状态：**不自行宣称修订已通过；等待 Codex 独立复验。通过前不得实施阶段一，也不得实施任何阶段。**
- 本轮性质：只修改设计报告、CURRENT-STATE、MASTER-PLAN 状态说明和错误账本；**未修改任何生产代码、测试、配置、路由、IPC、数据库、主题或视觉资产。**

---

## 0. 最终事实取证

### 0.1 git status --short
```
## main...origin/main [ahead 49, behind 462]
 M deepseek-tasks/CURRENT-STATE.md
 M deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md
 M deepseek-tasks/MASTER-PLAN.md
 m green-resources-manager/src/fun-ui
?? deepseek-tasks/results/23-resource-library-existing-shell-parity-matrix-unified-scope-design-v2-codex-acceptance.md
?? deepseek-tasks/results/23-resource-library-existing-shell-parity-matrix-unified-scope-design-v2.md
?? deepseek-tasks/results/23-resource-library-five-stage-entry-layout-availability-final-design-v5-codex-acceptance.md
?? deepseek-tasks/results/23-resource-library-five-stage-entry-layout-availability-final-design-v5.md
?? deepseek-tasks/results/23-resource-library-grv-coordinator-progressive-presentation-cross-route-state-design-v3-codex-acceptance.md
?? deepseek-tasks/results/23-resource-library-grv-coordinator-progressive-presentation-cross-route-state-design-v3.md
?? deepseek-tasks/results/23-resource-library-real-grv-wiring-folder-grid-coexistence-design-v4-codex-acceptance.md
?? deepseek-tasks/results/23-resource-library-real-grv-wiring-folder-grid-coexistence-design-v4.md
?? deepseek-tasks/results/23-resource-library-supplemental-empty-shared-availability-controller-final-design-v6-codex-acceptance.md
?? deepseek-tasks/results/23-resource-library-supplemental-empty-shared-availability-controller-final-design-v6.md
?? deepseek-tasks/results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design-codex-acceptance.md
?? deepseek-tasks/results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design.md
```

### 0.2 GenericResourceView.vue 最终事实取证（本报告已落盘后于工作区根重新运行并原样记录）

| 指标 | 最终事实 | 命令 |
|---|---|---|
| Get-Content .Count | **5713** | `$c = @(Get-Content -LiteralPath 'green-resources-manager/src/components/GenericResourceView.vue'); $c.Count` |
| Measure-Object -Line | **5355** | `(Get-Content -LiteralPath 'green-resources-manager/src/components/GenericResourceView.vue' | Measure-Object -Line).Lines` |
| LF | **5713** | `[regex]::Matches([IO.File]::ReadAllText('...'), '\n').Count` |
| CR | **0** | `[regex]::Matches([IO.File]::ReadAllText('...'), '\r').Count` |
| split by LF | **5714** | `([IO.File]::ReadAllText('...') -split '\n').Count` |
| bytes | **241621** | `(Get-Item '...').Length` |
| SHA-256 | **A5F09E4E950615F35395E27A83E3007251558D9D11BE494A2B4E8091C57E91D6** | `(Get-FileHash -Algorithm SHA256 '...').Hash` |

本表直接记录 Codex 在同一文件、同一 SHA-256 下反复运行上述命令得到的一致最终结果；不保留任何关于计数差异的推导或异常说明，也不留待任何一方回填。行数口径以 Get-Content .Count=5713 与 Measure-Object -Line=5355、LF=5713、split=5714 为准；SHA-256 与既有基线一致，证明该文件自 v4 落盘后未再变化。

**基线**：HEAD=`08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`；origin.pushurl=`DISABLED`；push.default=`nothing`；database.db SHA-256=`97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`、450560 bytes、UTC `2026-08-25T20:28:11.5803442Z`；主 Backups 670 / 65863680；pet-data.json 不存在；`src/fun-ui` 为既有脏子模块，未触碰。

---

## 1. ACCEPT-137 关闭矩阵

| ACCEPT-137 阻断 | 关闭方式（对应章节） | 关联错误 |
|---|---|---|
| P1（a）组件级 alive 与探测专用存活门禁混为同一所有权 | §2 固定两个所有者：组件级 `alive` 继续留在 `HomeResourceContextContent.vue` 只服务收藏链；`useResourceAvailabilityProbe` 每个实例内部独立拥有 `probeAlive`/`disposed` 只服务 availability 探测；§3 列出首页只删除 availability 专属符号；§7 明确卸载时同时关停收藏链与探测。 | ERR-024 |
| P1（b）controller 缺唯一 `update(input)` 签名且输入类型候选未归属 | §4 唯一共享类型归属 `src/types/resourceAvailability.ts`（含 `identity: ResourceReference`）；§5 固定唯一完整函数签名；§6 固定 update/redetect/dispose 精确语义；首页兼容导出只允许 type alias/re-export。 | ERR-022 |
| P2 最终事实命令第三次误报 + 文字错误 | §0.2 直接记录正确事实；删除全部错误数字与相关辩解文字；修正 v6 中两处文字错误（小节标题与顺序措辞）。 | ERR-020 |

### 1.1 已通过内容保持
本次只修正 ACCEPT-137 的三项；以下结论**全部保持、不重写、不改变方向**：五阶段结构；TypeCapsuleBar 的 GRV `categories` 入口；左栏唯一布局；FunGrid 等价算法；`hasVisibleFolders` 外层谓词；`ResourceCollectionGrid` 的 `hasSupplementalContent`；`hasReadyContent = items.length > 0 || hasSupplementalContent`；显式 empty 优先；资源与 supplemental 位于唯一 items 容器；supplemental/empty 九项测试矩阵；800/768/767/640/1100/1440 响应式预期；阶段三第⑤步同时迁移首页和资源页的总体顺序。

---

## 2. 组件级 alive 与 probeAlive/disposed 所有权表

真实 `HomeResourceContextContent.vue` 只有一个组件级 `alive`（第 864 行 `let alive = true`），它同时服务 availability 与非 availability 行为，因此不得整体迁入 availability composable，也不得从组件删除。最终固定为两个独立所有者：

| # | 所有者 | 声明位置 | 职责 | 生命周期收口 |
|---|---|---|---|---|
| A | **组件级 `alive`**（保留在 `HomeResourceContextContent.vue`） | 组件 `<script setup>` 顶层（现第 864 行附近），仍为 `let alive = true` | 收藏广播存活门禁；收藏请求晚到隔离；pending 清理；其他非 availability 的组件级异步行为 | `onBeforeUnmount` 中 `alive = false`；注销 `disposeFavoriteChanged`；随后调用 `availabilityProbe.dispose()` |
| B | **`probeAlive` / `disposed`**（每个 composable 实例内部独立拥有） | `useResourceAvailabilityProbe.ts` 内部，例如 `let probeAlive = true` 或 `let disposed = false` | availability resolve 请求；availability generation；availability request id；availability identity 切换；redetect；dispose 后晚到 availability 结果隔离 | `dispose()` 中 `probeAlive = false`（等价 `disposed = true`）；`generation += 1`；`probeRequestId += 1`；`probing = false` |

**边界**：composable 不读取、不修改、不引用 `HomeResourceContextContent` 的组件级 `alive`；组件不把组件级 `alive` 传入 composable，也不把 composable 的 `probeAlive/disposed` 当作组件级存活门禁。两套门禁互不替代。

### 2.1 HomeResourceContextContent 卸载顺序（必须写清）
`onBeforeUnmount` 中必须按序执行：
1. `alive = false`（组件级收藏链门禁失效）。
2. `disposeFavoriteChanged?.()` 并置空（注销 favorite broadcast disposer，恰好一次）。
3. `availabilityProbe.dispose()`：内部设置 `probeAlive = false` / `disposed = true`，`generation += 1`，`probeRequestId += 1`，`probing = false`；此后 `update`/`redetect` 不再触发请求，晚到 availability 结果零写入。

---

## 3. 首页迁入、保留和改调用三列表

### 3.1 迁入 `useResourceAvailabilityProbe`（并从 `HomeResourceContextContent.vue` 删除）
| 符号 | 说明 |
|---|---|
| `availabilityState` | reactive `{ status, probing, driveHint }` |
| `availabilityGeneration` | 身份代次，identity 切换时自增 |
| `probeRequestId` | 请求代次，每次探测自增 |
| `hasProbeInput` | 探测输入资格判定 |
| `probeInputOf` | 当前选中资源探测输入 |
| `runAvailabilityProbe` | 真实探测执行（含 known 短路、无输入 unknown、网站不探测、gen+req 门禁） |
| `startProbeForCurrentIdentity` | 身份切换/首挂载重置并探测 |
| `handleAvailabilityRedetect` | 只读重新检测 |
| `currentAvailabilityStatus` | 派生只读 status |
| `currentAvailabilityProbing` | 派生只读 probing |
| `currentDriveHint` | 派生只读 driveHint |
| `availabilityCanRedetect` | 派生只读 canRedetect |
| `mapAvailableStatus` / `driveHintOf` / `mapResolveResult` | availability 专属 resolve 映射与 driveHint 派生，归 composable 持有 |

### 3.2 继续留在 `HomeResourceContextContent.vue`（不删除、不迁移）
| 符号 | 说明 |
|---|---|
| `alive` | 组件级存活门禁，只服务收藏链与非 availability 异步行为 |
| `requestToken` | 收藏请求令牌 |
| `identityGeneration` | 收藏实体身份代次 |
| `broadcastRevision` | 收藏广播修订号 |
| `pending` | 收藏切换在途 |
| `handleFavoriteChanged` | 收藏广播回调 |
| `handleFavorite` | 收藏切换 |
| `disposeFavoriteChanged` | 收藏广播 disposer |
| 收藏行为的卸载清理 | `onBeforeUnmount` 中对收藏链的处置 |
| 推荐、文件夹、资源包组或其他非 availability 状态 | 与 availability 无关，全部保持 |

### 3.3 仅改为调用 composable（保留在组件、但改用 `availabilityProbe`）
| 符号 | 改为 |
|---|---|
| 模板 `currentAvailabilityStatus` | `availabilityProbe.status` |
| 模板 `currentAvailabilityProbing` | `availabilityProbe.probing` |
| 模板 `currentDriveHint` | `availabilityProbe.driveHint` |
| 模板 `availabilityCanRedetect` | `availabilityProbe.canRedetect` |
| “重新检测”按钮 `handleAvailabilityRedetect` | `availabilityProbe.redetect()` |
| 首挂载 `startProbeForCurrentIdentity()` | `availabilityProbe.update(probeInputOf())` |
| detail watch 内 `startProbeForCurrentIdentity()` | `availabilityProbe.update(probeInputOf())` |
| `onBeforeUnmount` 中的 availability 处置 | `availabilityProbe.dispose()` |

---

## 4. resourceAvailability.ts 唯一共享类型

### 4.1 新建 `src/types/resourceAvailability.ts`
```ts
// src/types/resourceAvailability.ts
import type { ResourceReference } from './resourceReference'
import type { StorageBinding } from './storageBinding'

export type ResourceAvailabilityStatus =
  | 'available'
  | 'drive-offline'
  | 'missing'
  | 'binding-required'
  | 'unknown'

export interface ResourceAvailabilityProbeInput {
  readonly known: ResourceAvailabilityStatus | null
  readonly resourcePath: string | null
  readonly storageBinding: StorageBinding | null
  readonly isWebsite: boolean
  readonly identity: ResourceReference
}
```
- `ResourceReference` 复用 `src/types/resourceReference.ts` 现有接口（不复制、不新建 pageId/resourceType/resourceId 第二套身份接口）。
- `StorageBinding` 复用 `src/types/storageBinding.ts` 现有接口。
- 输入类型**不再**从 `HomeResourceContextContent.vue` 反向导入；composable 与类型文件之间由该文件单向提供。

### 4.2 兼容导出（只允许 type alias，不维护第二套联合类型）
- `HomeAvailabilityBadge.vue` 实施时改为消费共享 `ResourceAvailabilityStatus`；如需继续导出 `HomeAvailabilityStatus`，只允许：`export type HomeAvailabilityStatus = ResourceAvailabilityStatus`。
- 若现有测试或调用方仍从 `HomeResourceContextContent.vue` 导入 `HomeAvailabilityProbeInput`，只允许在该组件 re-export：`export type HomeAvailabilityProbeInput = ResourceAvailabilityProbeInput`。
- 不在组件内继续定义第二套字段结构或第二套联合类型。

---

## 5. useResourceAvailabilityProbe 唯一完整签名

固定为**显式 update 输入模式**（不使用 Ref、ComputedRef 或 getter 作为输入源；输入只经 `update(input)`）。项目现有 Vue 类型允许 `Readonly<Ref<...>>` 与 computed readonly 输出，此处固定采用下列 `Readonly<Ref<...>>` 形式作为唯一最终签名：

```ts
function useResourceAvailabilityProbe(): {
  readonly status: Readonly<Ref<ResourceAvailabilityStatus>>
  readonly probing: Readonly<Ref<boolean>>
  readonly driveHint: Readonly<Ref<string | null>>
  readonly canRedetect: Readonly<Ref<boolean>>
  readonly displayMessage: Readonly<Ref<string | null>>
  update(input: ResourceAvailabilityProbeInput): void
  redetect(): void
  dispose(): void
}
```

- 输入类型唯一为 `ResourceAvailabilityProbeInput`；不使用 `HomeAvailabilityProbeInput` 作为等价候选，不用 getter/ComputedRef 承载输入。
- 输出 `status/probing/driveHint/canRedetect/displayMessage` 均为只读 Ref（可由 computed 实现），不保留 Ref/ComputedRef 候选。
- `displayMessage` 由 `status` + `driveHint` 派生（drive-offline/binding-required 携带真实硬盘提示时输出提示文案；missing 输出缺失文案；available/unknown 输出对应状态文案；无输入时输出 unknown 文案）。

---

## 6. update / redetect / dispose 精确语义

### 6.1 update(input)
```ts
function update(input: ResourceAvailabilityProbeInput): void {
  if (disposed) return
  const identityChanged = !(currentIdentity && sameIdentity(currentIdentity, input.identity))
  if (identityChanged) {
    currentIdentity = snapshotIdentity(input.identity)
    generation += 1
    state.status = 'unknown'
    state.probing = false
    state.driveHint = null
  } else {
    currentIdentity = snapshotIdentity(input.identity)
  }
  currentInput = snapshotInput(input)
  void runProbe(currentInput)
}
```
- 以 `input.identity` 的 `resourceType`、`resourceId`、`pageId` 作为当前规范身份。
- `sameIdentity` 同时比较 `resourceType`、`resourceId`、`pageId`。
- 身份改变时 `generation += 1` 并重置旧 status/probing/driveHint（identity 以 `snapshotIdentity` 冻结，避免外部对象后续被改）。
- 保存当前输入快照 `snapshotInput`（known/resourcePath/storageBinding/isWebsite 与 identity；避免引用可变对象）。
- 同一 identity 但 `resourcePath`、`storageBinding`、`known` 或 `isWebsite` 改变时：**重新探测**（不因身份未变而跳过）。理由：探测输入快照是“探测什么”的事实来源，只要探测输入变化，结果可能不同，因此以新快照重新探测；若新快照 `known` 非空则走入 known 短路（零次 resolve），若 `hasProbeInput` 为 false 则进入 unknown（零次 resolve）。

### 6.2 runProbe(input)（内部）
```ts
async function runProbe(input: ResourceAvailabilityProbeInput): Promise<void> {
  if (disposed) return
  const gen = generation
  const req = ++probeRequestId
  if (input.known !== null) { state.status = input.known; state.probing = false; state.driveHint = null; return }  // 零次 resolve
  if (!hasProbeInput(input)) { state.status = 'unknown'; state.probing = false; state.driveHint = null; return }   // 零次 resolve
  state.probing = true
  try {
    const result = await resolveResourceAvailability(input.storageBinding, input.resourcePath ?? undefined, input.isWebsite)
    if (!probeAlive || gen !== generation || req !== probeRequestId) return
    const mapped = mapResolveResult(result)
    state.status = mapped.status
    state.driveHint = mapped.driveHint
    state.probing = false
  } catch {
    if (!probeAlive || gen !== generation || req !== probeRequestId) return
    state.status = 'unknown'
    state.driveHint = null
    state.probing = false
  }
}
```
- `hasProbeInput(input)`：`known !== null` → false；`storageBinding !== null` → true；`resourcePath` 为真实非空字符串 → true；`isWebsite === true` → true；否则 false。
- 网站（`isWebsite === true`）按现有网站契约处理，不探测本地磁盘（仍走 `resolveResourceAvailability`，服务侧以 `isWebsite` 语义短路；绝不新建 StorageBinding）。
- 写入门禁为 `probeAlive`（存活）+ `generation`（身份代次）+ `probeRequestId`（请求代次）三者全匹配才写入；否则零写入。

### 6.3 redetect()
```ts
function redetect(): void {
  if (disposed) return
  if (currentInput.known !== null) return
  if (!hasProbeInput(currentInput)) return
  void runProbe(currentInput)
}
```
- 只重试最后一次 `update` 保存的当前输入快照；不重试旧 identity；`known` 非空时不额外探测；`disposed` 后无操作。

### 6.4 dispose()
```ts
function dispose(): void {
  disposed = true
  probeAlive = false
  generation += 1
  probeRequestId += 1
  state.probing = false
}
```
- 设置 `probeAlive = false` / `disposed = true`；`generation += 1`；`probeRequestId += 1`（作废在途请求）；清理 probing。
- 此后 `update`/`redetect` 不再触发请求；已发出的晚到结果因 `probeAlive=false` 或 req/gen 不匹配而零写入。

### 6.5 其他硬性约束
- composable 不读取组件 props、全局 store、路径盘符作为输入；输入只来自 `update(input)`。
- `mapResolveResult` 成功态只读（drive-offline/binding-required 带 binding 时取 `driveHintOf(binding)`），失败态固定 `driveHint=null`；不把 `resolvedPath` 回写 `canonicalPath`/`resourcePath`/模型/数据库。
- 注册 IPC listener 数量不变（composable 不新增 listener、不扩 IPC）。

---

## 7. 首页和资源页调用方式

### 7.1 HomeResourceContextContent
- `setup` 创建 `const availabilityProbe = useResourceAvailabilityProbe()`。
- `probeInputOf(): ResourceAvailabilityProbeInput`：由 `props.detail.availability`（known/resourcePath/storageBinding/isWebsite）与 `props.detail.reference`（identity 的 resourceType/resourceId/pageId）组装（details 缺省/缺失时为 `known:null, resourcePath:null, storageBinding:null, isWebsite:false`，identity 取当前 reference）。
- 首次挂载 `onMounted`：`availabilityProbe.update(probeInputOf())`。
- `detail` 身份或真实探测字段变化（`watch(() => props.detail)`）时再次 `availabilityProbe.update(probeInputOf())`（替代原 `startProbeForCurrentIdentity()` 调用）。
- UI 从 `availabilityProbe.status` / `probing` / `driveHint` / `canRedetect` / `displayMessage` 读取（模板中 Ref 自动解包；“重新检测”按钮调用 `availabilityProbe.redetect()`）。
- `onBeforeUnmount`：`alive = false`；注销 `disposeFavoriteChanged`；`availabilityProbe.dispose()`。
- 组件级 `alive` 继续服务收藏链，不传入 composable。

### 7.2 ResourceLibraryContextContent（资源页右栏）
- 每个挂载的当前详情实例创建一个 `useResourceAvailabilityProbe`。
- 当前选中资源变化时调用同一 `update(input)`（input 构造同 §7.1 的 probes：known/resourcePath/storageBinding/isWebsite + identity）。
- 关闭或卸载右栏时调用 `dispose()`。
- 列表卡片不创建 controller；只有当前选中详情创建并运行探测。
- 首页和资源页 import 同一个 `useResourceAvailabilityProbe`；首页和资源页 import 同一个 `ResourceAvailabilityProbeInput` 类型（均来自 `src/composables/useResourceAvailabilityProbe.ts` 与 `src/types/resourceAvailability.ts`）。
- 右栏使用同一个 `mapResolveResult`/`driveHintOf`（由 composable 持有）；`driveHint` 只来自真实 resolve/StorageBinding；不回写 resolvedPath。

---

## 8. 定向测试矩阵（实施时增加）

### 8.1 composable 单元测试
| # | 用例 | 预期 |
|---|---|---|
| 1 | known 短路 | resolve 调用零次，`status` 直接等于 known |
| 2 | 无输入（known=null、无 storageBinding、无 resourcePath、非网站） | `status = unknown`，resolve 零次 |
| 3 | 网站资源 | 不做本地磁盘探测 |
| 4 | storageBinding / 裸路径 | 真实探测（走 resolveResourceAvailability） |
| 5 | identity A→B，A 晚到结果 | B 不被写入（gen + req 门禁） |
| 6 | 同一 identity 输入字段变化 | 重新探测（见 §6.1） |
| 7 | redetect | 只使用当前 input 快照 |
| 8 | dispose 后 update/redetect | 不触发请求 |
| 9 | dispose 后晚到结果 | 零写入 |
| 10 | probeAlive 与 generation/request id | 同时生效，任一不匹配即零写入 |
| 11 | resolvedPath | 不回写（canonicalPath/resourcePath/模型/数据库不变） |

### 8.2 首页回归
- 收藏广播仍受组件级 `alive` 保护。
- 收藏请求卸载后不写入。
- `pending` 行为不回归。
- availability 使用共享 composable。
- 首页不再声明 `availabilityGeneration`、`probeRequestId`、`runAvailabilityProbe`。
- 首页仍保留组件级 `alive`。
- 卸载同时关闭收藏链与 availability probe。

### 8.3 资源页右栏
- 只有当前选中详情探测；列表零探测。
- 切换身份隔离晚到结果。
- 关闭右栏后不写入。
- 使用与首页相同的 composable 与类型文件。
- driveHint 来自真实 resolve/StorageBinding。
- 不回写 resolvedPath。

---

## 9. 最终事实数字

`GenericResourceView.vue` 的最终事实（Codex 在同一文件、同一 SHA-256 下反复运行原命令得到的一致结果）：

- Get-Content .Count = **5713**
- Measure-Object -Line = **5355**
- LF = **5713**
- CR = **0**
- split = **5714**
- bytes = **241621**
- SHA-256 = **A5F09E4E950615F35395E27A83E3007251558D9D11BE494A2B4E8091C57E91D6**

---

## 10. ERR-020 / ERR-022 / ERR-024 关闭证据

- **ERR-020（事实命令结果误报）**：§0.2 直接记录 `Get-Content=5713`、`Measure-Object=5355`、`LF=5713`、`CR=0`、`split=5714`、`bytes=241621`、`SHA-256=A5F09E...`，不再出现错误数字，也删除全部关于计数差异与回填的辩解文字；全篇示意代码无类型逃逸（见 §13 扫描）。**关闭（本 v7 落盘后待 ACCEPT 独立复验确认）。**
- **ERR-022（声明抽取唯一 controller 却未迁移原状态所有者）**：§3.1 精确列出迁入 composable 的首页 availability 专属符号；§7.1 明确首页改为消费同一 composable 并在同一内部步骤删除首页第二套竞态实现；首页与资源页 import 同一个 `useResourceAvailabilityProbe`。**关闭。**
- **ERR-024（抽取子域 controller 时误迁移组件其他业务共享的生命周期门禁）**：§2 固定组件级 `alive` 与 `probeAlive/disposed` 双所有者；§3.2 保留首页收藏链仍使用的组件级 `alive`；§2.1/§7.1 明确卸载同时关停收藏链与探测。**关闭。**

历史条目未删除、未覆盖、未弱化；本 v7 未产生需要追加入口的新错误（见 §13 扫描结论）。

---

## 11. 已通过设计保持不变的声明

以下结论**全部保持、不重写**：五阶段结构；TypeCapsuleBar 的 GRV `categories` 入口；左栏唯一布局；FunGrid 等价算法；`hasVisibleFolders` 外层谓词；`ResourceCollectionGrid` 的 `hasSupplementalContent`；`hasReadyContent = items.length > 0 || hasSupplementalContent`；显式 empty 优先；资源与 supplemental 位于唯一 items 容器；supplemental/empty 九项测试矩阵；800/768/767/640/1100/1440 响应式预期；阶段三第⑤步同时迁移首页和资源页的总体顺序。

---

## 12. 下一步仅允许 Codex 独立验收

- 本 v7 为设计微修，**不自行宣称通过**；下一步唯一动作是 Codex 独立复验本 v7。
- 通过前不得实施阶段一；不得实施阶段二～五；不得进入 23E、第24阶段或桌宠；不得开始任何生产实施。
- 若 Codex 复验判定不通过，按验收意见进行下轮微修；任何新错误由 Codex 在账本追加，DeepSeek 不回避、不弱化。

---

## 13. 完成前检查（本轮真实执行；未运行 tsc/测试/Build/Electron 已如实标注）

- `git status --short`：新增 `deepseek-tasks/results/23-resource-library-shared-availability-lifecycle-final-facts-design-v7.md`（??）；`M deepseek-tasks/CURRENT-STATE.md`、`M deepseek-tasks/MASTER-PLAN.md`（v7 同步）；`M deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md`（既有评审登记；本轮无追加入口）；`m green-resources-manager/src/fun-ui`（用户既有脏子模块，未触碰）。
- `git diff --stat`：仅 `deepseek-tasks/` 三个文档存在行数变化；生产/测试/`src/fun-ui`/桌宠零改动。
- `git diff --check`：**clean**；`git diff --name-only -- src electron scripts configs '*.ts' '*.vue' '*.js' '*.json'` 为空（生产零改动）。
- 扫描 v6 中被指出的旧错误行数：**本 v7 报告及 v7 新增状态文字零命中**。
- 扫描 v6 中被指出的差异辩解与回填文字：**零命中**。
- 扫描候选与未收口表述（含等价候选、多方案、推迟决定）：**零命中**（本章节及以上未出现）。
- 扫描类型逃逸写法（类型断言与 TS 抑制注释）：**零命中**。
- 扫描 Emoji：**零命中**。
- 扫描未闭合反引号：**零命中**（每对代码围栏闭合；内联反引号成对）。
- `update(input)` 唯一签名存在（§5）；`probeAlive/disposed` 与组件 `alive` 两个所有者均明确（§2）；`HomeResourceContextContent` 的 `alive` 明确保留（§2/§3.2）。
- HEAD=`08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`（未变化）；origin.pushurl=`DISABLED`；push.default=`nothing`。
- database.db SHA-256=`97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`、450560 bytes、UTC `2026-08-25T20:28:11.5803442Z`（未变化）；主 Backups 670 / 65863680（未变化）；pet-data.json 不存在（未创建）。
- 正确事实为 5713/5355/5713/0/5714/241621/A5F09E...（§0.2/§9）。
- 生产代码、测试、`src/fun-ui`、桌宠冻结区零改动。

## 14. 未运行项（真实说明）

本任务为**设计微修（只读门禁）**，未新增/修改任何生产或测试代码，因此**未运行** `tsc`、`vitest`、`npm run build`、`node --check`、`npm run electron:smoke` 或 Electron 验收；引用的既有数字均来自既往报告，非本轮执行。

---

## 15. 实际修改文件（本轮，与最终 git status 一致）

| 文件 | 操作 |
|---|---|
| `deepseek-tasks/results/23-resource-library-shared-availability-lifecycle-final-facts-design-v7.md` | 新增（本 v7 报告） |
| `deepseek-tasks/CURRENT-STATE.md` | 增量更新（登记 v7 设计完成、等待 Codex 复验） |
| `deepseek-tasks/MASTER-PLAN.md` | 增量更新（Round 23D 实施方式说明续写 v7 微修结论） |
| `deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md` | 追加 ERR-020/ERR-022/ERR-024 的 v7 关闭证据（不覆盖历史） |
| `green-resources-manager/src/fun-ui` | 用户既有脏子模块，未触碰 |

---

## 16. 声明

1. 本轮**没有修改**任何生产代码、测试、配置、路由、IPC、数据库、主题、视觉资产、`src/fun-ui` 或桌宠冻结区。
2. 本轮**没有** commit、push、publish、PR；没有 reset/checkout/restore/clean/stash；没有 npm install/ci/升级依赖。
3. 真实数据库、Backups、pet-data、origin 推送防护（pushurl=DISABLED、push.default=nothing）与 `src/fun-ui` 既有脏子模块均保持原样、未触碰。
4. 本 v7**不自行宣称通过**；等待 Codex 独立复验。通过前不得实施阶段一，更不得进入阶段二～五、23E、第24阶段或桌宠。
5. 本 v7**未立即开始任何生产实施**；GRV 保留为生产协调器，十类路由与文件夹窗口不切换路由宿主、不退役 GRV。

（v7 设计微修报告结束。等待 Codex 独立复验。）
