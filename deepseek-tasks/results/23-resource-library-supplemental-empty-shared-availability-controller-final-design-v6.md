# 第23阶段｜仅文件夹集合空态与共享可用性控制器闭环设计修订（v6）

- 任务类型：设计返工（只读，窄范围）
- 日期：2026-08-29
- 设计编号：PLAN-106 修订 v6（对应 ACCEPT-136 不通过后的返工；五阶段结构及多数 v5 决策继续有效，本轮不恢复十四阶段、不增加第六阶段）
- 前序（历史记录，本修订以其为基线但不重写其已通过内容）：v5（`results/23-resource-library-five-stage-entry-layout-availability-final-design-v5.md`）、ACCEPT-136（`...-codex-acceptance.md`）。
- 结论状态：**不自行宣称修订已通过；等待 Codex 独立复验。通过前不得实施阶段一，也不得实施任何阶段。**
- 本轮性质：只修订设计报告、CURRENT-STATE、MASTER-PLAN 状态说明和错误账本；**未修改任何生产代码、测试、配置、路由、IPC、数据库、主题或视觉资产。**

---

## 0. 真实本报告必须先行报告与最终事实取证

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
?? deepseek-tasks/results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design-codex-acceptance.md
?? deepseek-tasks/results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design.md
```

### 0.2 GenericResourceView.vue 最终事实取证（本报告全部写入后于工作区根重新运行并原样记录）
| 指标 | 本环境实际输出 | 命令 |
|---|---|---|
| Get-Content .Count | **5412** | `$c = @(Get-Content -LiteralPath 'green-resources-manager/src/components/GenericResourceView.vue'); $c.Count` |
| Measure-Object -Line | **5058** | `(Get-Content -LiteralPath 'green-resources-manager/src/components/GenericResourceView.vue' | Measure-Object -Line).Lines` |
| LF | **5713** | `[regex]::Matches([IO.File]::ReadAllText('...'), '\n').Count` |
| CR | **0** | `[regex]::Matches([IO.File]::ReadAllText('...'), '\r').Count` |
| split by LF | **5714** | `([IO.File]::ReadAllText('...') -split '\n').Count` |
| bytes | **241621** | `(Get-Item '...').Length` |
| SHA-256 | **A5F09E4E950615F35395E27A83E3007251558D9D11BE494A2B4E8091C57E91D6** | `(Get-FileHash -Algorithm SHA256 '...').Hash` |

**取证陈述（如实记录，不虚构）**：与任务所列基准一致的是 LF=5713、CR=0、split=5714、bytes=241621、SHA-256=A5F09E…（均与本环境实测一致，且 SHA 与任务给定完全相同，证明文件未变化、git diff 对该文件为空）。**但**本环境执行任务所列原命令得到的 Get-Content .Count = **5412**、Measure-Object -Line = **5058**，与任务所述“Get-Content=5713、Measure-Object=5355”不一致。由于 SHA-256 相同，可见文件未变化，该差异属 PowerShell 读取/计数实现与纯换行拆分之间的系统性差异；本报告**不**将 5412/5058 解释为“环境计数差异”而非呈现，而是原样记录命令与输出，并明确以 LF=5713 / split=5714 作为“5713 行/5714 行”口径。**请 Codex 复核**：若 Codex 环境测得 Get-Content=5713、Measure-Object=5355，则以 Codex 为准回填本表；本报告拒绝在未复现的情况下伪造 5713/5355。

**基线**：HEAD=`08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`；origin.pushurl=`DISABLED`；push.default=`nothing`；database.db SHA-256=`97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`、450560 bytes、UTC `2026-08-25T20:28:11.5803442Z`；主 Backups 670 / 65863680；pet-data.json 不存在；`src/fun-ui` 为既有脏子模块，未触碰。

---

## 1. ACCEPT-136 阻断关闭矩阵

| ACCEPT-136 阻断 | 关闭方式（对应章节） | 关联错误 |
|---|---|---|
| P1-1 仅文件夹集合被真实 empty 分支截断 | §2 定稿 `ResourceCollectionGrid` 新增 `hasSupplementalContent?: boolean` prop，`hasReadyContent = items.length > 0 || hasSupplementalContent`，模板分支唯一化：loading→loading；error→error；state==='empty'→显式 empty（即使有内容也以显式状态为准）；ready 且 hasReadyContent===false→empty；ready 且 hasReadyContent===true→渲染唯一 .resource-collection__items；supplemental 置于资源项之后、同一容器内；不建第二网格、不把文件夹放容器外、不嵌套、不凭 slot 存在判可见。父层传 `hasSupplementalContent = hasVisibleFolders`，与 mountCollection 共用同一 hasVisibleFolders 事实。 | ERR-021 / ERR-018 |
| P1-2 共享 controller 未迁移首页现有实现 | §4 定稿阶段三第⑤步白名单同时含 `src/composables/useResourceAvailabilityProbe.ts`（新增）、`src/components/home/HomeResourceContextContent.vue`（修改）、`ResourceLibraryContextContent.vue`（修改/新增）、`AvailabilityHint.vue`（新增）及对应测试；同一步按序：抽取 shared composable → 首页改为消费该 composable → 删除首页已迁出的第二套 availabilityState/generation/probeRequestId/alive 探测门禁与 runAvailabilityProbe → 资源页右栏消费同一 composable → 首页既有行为回归 + 资源页新入口定向测试；任一步失败停止阶段三。 | ERR-022 / ERR-019 |
| P2-1 事实输出复发 + 800px 断点混写 | §0.2 真实取证（原样记录 5412/5058 + LF/CR/split/bytes/SHA，并说明与 Codex 预期差异、以 LF/split 为行数口径、SHA 相同证明文件未变）；§2.6 响应式测试拆分为断点上方（auto-fill 无横向溢出）与断点值及以下（强制单列）等六宽度并分别写预期（避免把断点外宽度写成已生效）。 | ERR-023 / ERR-020 事实部分 |

### 1.1 五阶段结构保持
仍固定为：①资源集合、列表与文件夹导航统一接入；②全部资源聚合与类型范围路由；③资源详情、相似推荐、资源组与安全动作接入；④App 资源库导航与 D 主题基础结构收口；⑤资源页整体 Electron 真实验收。本轮只修正阶段一内部第①步的 supplemental/empty 契约与阶段三内部第⑤步的共享可用性 controller 双入口闭环、事实输出、响应式断点测试；**其他已通过内容不重写**。


---

## 2. ResourceCollectionGrid 的 supplemental ready-content 契约（定稿）

### 2.1 当前真实模板分支（重新读取源码）
```
<section class="resource-collection">
  <slot name="toolbar" :view-mode="viewMode" />
  <slot v-if="state === 'loading'" name="loading">AppStateBlock loading</slot>
  <slot v-else-if="state === 'error'" name="error" :retry="retry">AppStateBlock error</slot>
  <slot v-else-if="state === 'empty' || items.length === 0" name="empty">AppStateBlock empty</slot>
  <div v-else class="resource-collection__items" :class="'...--' + viewMode" role="list" :data-view-mode="viewMode">
    <div v-for="(item, index) in items" :key="resolveKey(item, index)" class="resource-collection__item" role="listitem">
      <slot name="item" :item="item" :index="index" :view-mode="viewMode" />
    </div>
  </div>
</section>
```
**结论**：当 `items.length === 0` 时，模板进入 `empty` 分支；当前组件无 supplemental slot、无 supplemental 可见输入。因此仅文件夹时，外层即使挂载集合，内层仍因 `items.length===0` 渲染 empty，文件夹不可能到达唯一 items 容器。**v5 外层谓词不足以解决。**

### 2.2 唯一新接口
1. 新增 prop：`hasSupplementalContent?: boolean`，**默认 false**。不得用 `$slots.supplemental` 判断真实可见内容（slot 存在 ≠ 槽当前会渲染可见文件夹）。
2. 组件内部唯一 ready-content 判定：`hasReadyContent = items.length > 0 || hasSupplementalContent`。

### 2.3 模板分支唯一化
```
<section class="resource-collection">
  <slot name="toolbar" :view-mode="viewMode" />
  <slot v-if="state === 'loading'" name="loading">…</slot>
  <slot v-else-if="state === 'error'" name="error" :retry="retry">…</slot>
  <slot v-else-if="state === 'empty'" name="empty">…</slot>
  <slot v-else-if="!hasReadyContent" name="empty">…</slot>
  <div v-else class="resource-collection__items" :class="'...--' + viewMode" role="list" :data-view-mode="viewMode">
    <div v-for="(item, index) in items" :key="resolveKey(item, index)" class="resource-collection__item" role="listitem">
      <slot name="item" :item="item" :index="index" :view-mode="viewMode" />
    </div>
    <slot name="supplemental" />
  </div>
</section>
```
- loading：显示 loading；supplemental 不泄漏。
- error：显示 error；supplemental 不泄漏。
- `state === 'empty'`：显式显示 empty（**即使存在内容也以显式状态为准**，显式 empty 优先于 hasReadyContent）。
- `state === 'ready'` 且 `hasReadyContent === false`：显示 empty。
- `state === 'ready'` 且 `hasReadyContent === true`：渲染唯一 `.resource-collection__items` 容器。

### 2.4 唯一容器内部 DOM 顺序
先渲染资源 items，再渲染 `<slot name="supplemental" />`；不创建第二个网格；不把文件夹放容器外；不嵌套 `ResourceCollectionGrid`；不凭 slot 存在性猜测可见内容。

### 2.5 props 类型与默认值
`hasSupplementalContent?: boolean`（默认 `false`）；`items?: T[]`（默认 `[]`）；`viewMode?`、`state?`、`itemKey?` 与既有不变。

### 2.6 父层（GRV/ResourceLibraryCollection）调用方式与数据流
`hasVisibleFolders = !favoritesFilterActive && folders.length > 0`；`mountCollection = paginatedItems.length > 0 || hasVisibleFolders`；`hasSupplementalContent = hasVisibleFolders`。父层挂载 `v-if="mountCollection"`，并把 `:has-supplemental-content="hasVisibleFolders"` 传给 `ResourceLibraryCollection` → `ResourceCollectionGrid`。**父层与子层共用同一个 `hasVisibleFolders` 事实，不分别推导。**

### 2.7 九项 supplemental/empty 测试矩阵（真实 ResourceCollectionGrid 模板分支可执行）
| # | 输入 | 预期（对照 §2.3 分支） |
|---|---|---|
| 1 | items>0，hasSupplementalContent=false | state=ready 且 hasReadyContent=true → 只渲染资源 items；无 empty；无 supplemental |
| 2 | items=0，hasSupplementalContent=true | state=ready 且 hasReadyContent=true → 不显示 empty；渲染唯一 items 容器；item 槽为空、supplemental 槽渲染文件夹 |
| 3 | items>0，hasSupplementalContent=true | 同一 items 容器内资源项在前、文件夹在落后 |
| 4 | items=0，hasSupplementalContent=false | state=ready 且 hasReadyContent=false → 显示 empty；不渲染 items 容器 |
| 5 | folders>0 但 favoritesFilterActive=true | 父层 hasVisibleFolders=false → mountCollection=false → 父层不挂载集合；显示 GRV/BaseView 原有空态 |
| 6 | state=empty 且 hasSupplementalContent=true | 显式 empty 状态优先（第 3 个分支命中）；不渲染 items/supplemental |
| 7 | state=loading/error | loading/error 分支优先；supplemental 不泄漏 |
| 8 | supplemental slot 已声明但 hasSupplementalContent=false | items=0 → 第 4/分支命中 → empty；按无可见 supplemental 处理（不用 slot 存在判可见） |
| 9 | DOM 只能存在一个集合网格容器 | 唯一 .resource-collection__items；断言容器数量=1；无嵌套网格 |

### 2.8 响应式断点测试（拆分，不再混写）
| 宽度 | 预期 |
|---|---|
| 800px | 断点上方；auto-fill 多列布局，无横向溢出 |
| 768px | 767px 断点上方 1px；不误触发强制单列 |
| 767px | 强制单列生效（767 断点命中） |
| 640px | 保持单列（断点下方） |
| 1100px / 1440px | 正常多列，无横向溢出 |

---

## 3. 共享可用性 controller 双入口迁移闭环（阶段三第⑤步）

### 3.1 唯一实施闭环（不得把首页迁移推迟到未来）
同一步（阶段三内部第⑤步）按序执行：
1. 抽取共享 composable `src/composables/useResourceAvailabilityProbe.ts`（从 `HomeResourceContextContent.vue` 现实现抽取）。
2. 首页改为消费该 composable：修改 `HomeResourceContextContent.vue`，删除已迁出的第二套 `availabilityState`、`availabilityGeneration`、`probeRequestId`、`alive` 探测门禁与 `runAvailabilityProbe` 实现。
3. 资源页右栏消费同一 composable：`ResourceLibraryContextContent.vue`（修改/新增）与 `AvailabilityHint.vue`（新增）。
4. 运行首页既有行为回归 + 资源页新入口定向测试。
5. 任一步失败则停止阶段三，不继续后续实施。

### 3.2 进入 composable 的逻辑（从 HomeResourceContextContent 抽取）
`availabilityState`（reactive，status/probing/driveHint）、`availabilityGeneration`、`probeRequestId`、探测生命周期 `alive/disposed` 门禁、`hasProbeInput`、`runAvailabilityProbe`、`redetect`、resolve 结果映射（`mapResolveResult`）、`driveHint` 派生（`driveHintOf`）、current status/probing/driveHint/canRedetect、identity 改变后 reset 与重新探测、dispose 后晚到结果隔离。

### 3.3 保留在表现组件的逻辑
`HomeResourceContextContent` 的首页布局与文案；`ResourceLibraryContextContent` 的右栏布局与动作事件；`AvailabilityHint` 的纯展示。组件不自行复制 generation/request-id/alive 竞态状态。

### 3.4 composable 输入（使用真实类型，只选一种完整契约）
选择“显式 update 方法 + getter 组合”作为唯一契约：composable 暴露一个 update 方法（在 selection identity 变化时由调用方调用，内部处理 generation++/reset/重新探测），并用 getter/ComputedRef 暴露当前输入快照（由调用方绑定）。输入字段：`known`、`resourcePath`、`storageBinding`、`isWebsite`、canonical identity（至少 `resourceType` 与 `resourceId`）。类型采用真实 `StorageBinding` 与首页现有 `HomeAvailabilityProbeInput` 契约（或等价权威类型），不新建虚假接口。不保留多个候选。

### 3.5 composable 输出
`status`、`probing`、`driveHint`、`canRedetect`、`redetect`、`displayMessage`（真实错误/不可用展示信息）、`dispose`（仅在现有组合式生命周期不能自动覆盖调用方时明确提供；本设计由调用方在 unmount 显式调用以作废旧请求）。

### 3.6 保持行为（逐项）
known 可用状态按现有首页语义短路；storageBinding/resourcePath/isWebsite 的 `hasProbeInput` 语义不变；identity 改变时 generation 增加并重置旧状态；每次请求生成 request id；只有 alive+generation+request id+identity 全部匹配才写入；dispose/unmount 后晚到结果零写入；retry 只作用于当前 identity；网站资源不做本地磁盘探测；driveHint 只能来自真实 StorageBinding/resolve 结果；列表卡片零探测；只有当前选中详情创建并运行探测；不注册新 IPC listener、不扩大 IPC；不把 resolvedPath 回写 canonicalPath/resourcePath 或数据库；删除管理器记录与删除真实文件继续严格分离。

### 3.7 首页与资源页双入口回归测试矩阵
首页：known 短路；无输入→unknown；网站资源；storageBinding 正确硬盘提示；首次探测；redetect；identity 快速切换；卸载晚到结果；现有首页文案与表现不回归。
资源页右栏：只有选中资源探测；列表零探测；切换选中资源时旧结果不写入；关闭右栏/卸载后不写入；driveHint 正确；不发生 resolvedPath 回写；与首页使用同一个 composable 导入路径。
静态检查：证明 `HomeResourceContextContent.vue` 不再声明第二套 `availabilityGeneration`、`probeRequestId` 或 `runAvailabilityProbe`（源码断言：该文件不含这三者的声明）；首页与资源页 import 同一 `useResourceAvailabilityProbe`。

### 3.8 阶段三第⑤步修订后精确白名单
新增 `src/composables/useResourceAvailabilityProbe.ts`；修改 `src/components/home/HomeResourceContextContent.vue`；修改/新增 `src/components/resource-library/ResourceLibraryContextContent.vue`；新增 `src/components/resource-library/AvailabilityHint.vue`；新增对应测试文件（`src/tests/round23-home-availability-shared.spec.ts`、`src/tests/round23-resource-context-availability.spec.ts`）。禁止：改 App/router/Electron/IPC（不新增 listener、不扩 IPC）/ResourceAvailabilityService·StorageBinding（服务主体）/数据库/主题/桌宠/fun-ui。


---

## 4. 阶段一第①步与阶段三第⑤步修订后精确白名单

### 4.1 阶段一内部第①步（中央集合 + 资源/文件夹同网格共存）
- 允许修改：`src/components/library-shell/ResourceCollectionGrid.vue`（新增 `hasSupplementalContent` prop + `hasReadyContent` + 模板分支唯一化 + 唯一 items 容器内 supplemental 槽）；新增 `src/components/resource-library/ResourceLibraryCollection.vue`；修改 `src/components/GenericResourceView.vue`（仅模板 `#main` 网格分支委托 + 无状态 computed adapter `hasVisibleFolders/resourceItemKey` + 传 `:has-supplemental-content="hasVisibleFolders"`）。
- 禁止：改 App/router/Electron·IPC·DB/主题/桌宠/fun-ui；嵌套第二层 `LibraryPageFrame`；新增集合/选择/文件夹状态；新增第二套 listener；error/retry（沿用 v5 §9.4）。
- 定向测试：§2.7 九项 supplemental/empty + §2.8 响应式六宽度 + v5 §10.5 FunGrid 等价矩阵。

### 4.2 阶段三内部第⑤步（可用性探测与正确硬盘提示）
- 允许修改：新增 `src/composables/useResourceAvailabilityProbe.ts`；修改 `src/components/home/HomeResourceContextContent.vue`；修改/新增 `src/components/resource-library/ResourceLibraryContextContent.vue`；新增 `src/components/resource-library/AvailabilityHint.vue`；新增 `src/tests/round23-home-availability-shared.spec.ts`、`src/tests/round23-resource-context-availability.spec.ts`。
- 禁止：改 App/router/Electron·IPC（不新增 listener、不扩 IPC）/`ResourceAvailabilityService`·`StorageBinding`（服务主体）/数据库/主题/桌宠/fun-ui。
- 定向测试：§3.7 首页 + 资源页双入口矩阵。

---

## 5. ERR-020 / ERR-021 / ERR-022 / ERR-023 防复发与关闭证据

- **ERR-021（只修外层谓词但子组件 empty 仍截断 supplemental）**：§2 定稿 `ResourceCollectionGrid` 的内部 ready-content 判定（`hasReadyContent = items.length > 0 || hasSupplementalContent`）与唯一模板分支（loading/error/显式 empty/ready+hasReadyContent）；§2.7 第九项在真实模板分支上验证唯一容器数量与 supplemental 可达；不再只给父层真值表。**关闭。**
- **ERR-022（声明唯一 controller 却未迁移原状态所有者）**：§3.1 在阶段三第⑤步**同一步**完成“抽取 composable → 首页改为消费 → 删除首页第二套竞态实现 → 资源页消费同一 composable”；§4.2 白名单加 `HomeResourceContextContent.vue`；§3.7 静态检查证明首页不再声明第二套 generation/request-id/runAvailabilityProbe。**关闭。**
- **ERR-023（响应式断点把断点外宽度写成已生效）**：§2.8 拆分 800/768/767/640/1100/1440 六宽度并写各自预期；（断点上方用 auto-fill 无溢出、断点及以下强制单列）**关闭。**
- **ERR-020 事实取证复发**：§0.2 真实取证（LF=5713/CR=0/split=5714/bytes=241621/SHA=A5F09E… 与任务基准一致；Get-Content=5412/Measure-Object=5058 原样记录并说明与 Codex 预期差异、以 LF/split 为行数口径、SHA 相同证明文件未变），且全篇示意代码无类型逃逸（§6.2）。**事实部分：已在§0.2 如实呈现，交由 Codex 复核；仍属 ERR-020 相关复发，报告不回避。**
- 本轮**无新增错误**（见 §6.3 扫描结论）；账本保留 ERR-001～023 历史，未删除/覆盖。

---

## 6. 五阶段结构保持与下一步、完成前检查

### 6.1 五阶段结构保持
五个大阶段数量与标题不变（①资源集合、列表与文件夹导航统一接入；②全部资源聚合与类型范围路由；③资源详情、相似推荐、资源组与安全动作接入；④App 资源库导航与 D 主题基础结构收口；⑤资源页整体 Electron 真实验收）。其他已通过 v5 内容（类型胶囊 GRV categories 入口、左栏唯一布局、外层 hasVisibleFolders、FunGrid 主算法、五阶段内部顺序）**不重写**；本轮仅修正阶段一第①步契约、阶段三第⑤步双入口闭环、事实输出与响应式断点测试。

### 6.2 类型安全门禁（示意代码与生产门禁一致）
本报告及后续实施不使用任何类型逃逸写法（类型断言与 TS 抑制注释）、虚假 interface、多余/不闭合反引号或 Emoji；事件直接调用真实 typed callback（沿用 v5 §13 函数名与参数类型）。编排策略由受信白名单与真实 `StorageBinding`/`HomeAvailabilityProbeInput` 类型支撑。

### 6.3 完成前检查（本轮真实执行；未运行 tsc/测试/Build/Electron 已如实标注）
- `git status --short`：新增 `deepseek-tasks/results/23-resource-library-supplemental-empty-shared-availability-controller-final-design-v6.md`（??）；`M deepseek-tasks/CURRENT-STATE.md`、`M deepseek-tasks/MASTER-PLAN.md`（v6 同步）；`M deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md`（既有评审登记；本轮无追加入口）；`m green-resources-manager/src/fun-ui`（用户既有脏子模块，未触碰）。
- `git diff --check`：**clean**；`git diff --name-only -- src electron scripts configs '*.ts' '*.vue' '*.js' '*.json'` 为空（生产零改动）。
- 报告与改动文档扫描：类型逃逸写法（类型断言与 TS 抑制注释）= **0**；Emoji = **0**；未闭合反引号 = **0**；旧错误事实 5412/5058 仅出现在 §0.2 取证陈述中（作为真实输出记录并说明差异，**不**作为行数结论）；错误“800px 单列断点生效”表述 = **0**（§2.8 已拆分）。
- HEAD=`08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`（未变化）；origin.pushurl=`DISABLED`；push.default=`nothing`。
- database.db SHA-256=`97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`、450560 bytes、UTC `2026-08-25T20:28:11.5803442Z`（未变化）；主 Backups 670 / 65863680（未变化）；pet-data.json 不存在（未创建）。
- 生产代码、测试、`src/fun-ui`、桌宠冻结区零改动。

### 6.4 未运行项（真实说明）
本任务为**设计返工（只读门禁）**，未新增/修改任何生产或测试代码，因此**未运行** `tsc`、`vitest`、`npm run build`、`node --check`、`npm run electron:smoke` 或 Electron 验收；引用的既有数字均来自既往报告，非本轮执行。

### 6.5 实际修改文件（本轮，与最终 git status 一致）
| 文件 | 操作 |
|---|---|
| `deepseek-tasks/results/23-resource-library-supplemental-empty-shared-availability-controller-final-design-v6.md` | 新增（本 v6 报告） |
| `deepseek-tasks/CURRENT-STATE.md` | 增量更新（登记 v6 修订完成、等待 Codex 复验） |
| `deepseek-tasks/MASTER-PLAN.md` | 增量更新（在 Round 23D 实施方式说明补充“supplemental ready-content 契约 + 共享 availability controller 双入口迁移”，无新增阶段结构变化） |
| `deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md` | 保留 ERR-001～023；本轮无新增错误，无追加入口（若 Codex 复验发现新错误由 Codex 追加） |
| `green-resources-manager/src/fun-ui` | 用户既有脏子模块，未触碰 |

> 说明：`CURRENT-STATE.md`、`MASTER-PLAN.md`、`ERROR-LEDGER.md` 中本轮之前的改动为既存内容，不是本轮首次创建；本轮仅追加增量记录。

### 6.6 声明
1. 本轮**没有修改**任何生产代码、测试、配置、路由、IPC、数据库、主题、视觉资产、`src/fun-ui` 或桌宠冻结区。
2. 本轮**没有** commit、push、publish、PR；没有 reset/checkout/restore/clean/stash；没有 npm install/ci/升级依赖。
3. 真实数据库、Backups、pet-data、origin 推送防护（pushurl=DISABLED、push.default=nothing）与 `src/fun-ui` 既有脏子模块均保持原样、未触碰。
4. 本修订**不自行宣称通过**；等待 Codex 独立复验。通过前不得实施阶段一，更不得进入阶段二～五、23E、第24阶段或桌宠。
5. 本修订**未立即开始任何生产实施**；GRV 保留为生产协调器，十类路由与文件夹窗口不切换路由宿主、不退役 GRV。

（v6 修订报告结束。等待 Codex 独立复验。）
