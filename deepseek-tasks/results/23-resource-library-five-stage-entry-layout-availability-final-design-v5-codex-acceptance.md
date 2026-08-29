# 第23阶段｜五阶段资源库入口接线、布局等价与可用性状态定稿 v5 Codex 独立验收

- 验收编号：ACCEPT-136
- 日期：2026-08-29
- 结论：**不通过；五阶段结构及多数 v5 决策继续有效，禁止开始阶段一**
- 验收对象：`23-resource-library-five-stage-entry-layout-availability-final-design-v5.md`

## 1. 已通过并继续有效的设计

- Round 23D 继续固定为五个语义完整阶段，不恢复十四阶段。
- 阶段二已把 `GenericResourceView.vue` 的 `LibraryPageFrame #categories` 确认为十类类型路由的真实 TypeCapsuleBar 入口；当前范围由 route/pageConfig 派生，点击只走 router。
- 左栏已唯一确定为同一纵向列内“ResourceLibraryFolderTree 在上、FilterSidebar 在下”，两者同时挂载；不新增 activeRange 或第二套折叠状态。
- 可见文件夹权威谓词确定为 `hasVisibleFolders = !favoritesFilterActive && folders.length > 0`，集合外层挂载条件确定为 `paginatedItems.length > 0 || hasVisibleFolders`。
- FunGrid 的缩放、clamp、gap、padding、customLayoutStyle 与 767px 单列规则已基本写清。
- 五个阶段均给出内部顺序、允许文件、定向测试和停止条件；阶段三顺序固定为右栏壳与选择链、推荐、资源组、动作、可用性。

## 2. 阻断项

### P1-1｜仅文件夹集合仍会被 ResourceCollectionGrid 的真实 empty 分支截断

v5 只修正了 GRV 外层的 `mountCollection`，但真实 `ResourceCollectionGrid.vue` 当前模板顺序为：loading、error、`state === 'empty' || items.length === 0`、最后才渲染 `.resource-collection__items`。组件当前没有 supplemental slot，也没有“存在 supplemental 内容”的输入。

因此当 `paginatedItems.length === 0` 且 `hasVisibleFolders === true` 时，外层虽然挂载集合，内层仍会因 `items.length === 0` 进入 AppStateBlock empty，文件夹 supplemental 根本没有机会进入唯一 items 容器。v5 的“仅文件夹时无集合空态”真值表不可由现有白名单和已写契约直接实现。

下一版必须固定一个可执行接口，例如显式 `hasSupplementalContent`/`supplementalCount`，并把 ready-content 判定统一为 `items.length > 0 || hasSupplementalContent`；supplemental 必须在同一个 `.resource-collection__items` 容器内、位于资源项之后。需要覆盖仅文件夹、仅资源、资源加文件夹、全部为空以及 favorites 隐藏文件夹五种真实挂载测试。不得以 slot 是否存在代替 slot 是否有可见内容。

### P1-2｜可用性 controller 声称唯一，但阶段白名单没有迁移首页现有实现

v5 要求新增 `useResourceAvailabilityProbe.ts`，同时称首页和资源页共用唯一 controller、不复制两套竞态逻辑；但阶段三允许文件没有 `HomeResourceContextContent.vue`，§11.6 又明确写“首页未来逐步切换，本阶段仅在资源页首次接入”。

实际结果会是首页继续持有 `availabilityState`、`availabilityGeneration`、`probeRequestId`、`alive` 和 `runAvailabilityProbe`，资源页再创建一套新 composable，正好形成两套竞态实现。下一版必须把 `HomeResourceContextContent.vue` 加入阶段三第⑤步白名单，并明确同一步完成“抽取 composable → 首页改为消费 composable → 资源页消费同一 composable”；迁移后首页不得保留第二套 generation/request-id/alive 实现。必须为首页既有行为和资源页新入口分别提供定向回归。

### P2-1｜最终事实输出仍误报，800px 测试断言与 767px 断点混写

- 在当前同一文件、同一 SHA-256 下，Codex 实际运行报告所列原命令得到 `Get-Content .Count=5713`，不是 5412；`Measure-Object -Line=5355`，不是 5058。LF=5713、split=5714、bytes=241621、SHA-256=A5F09E4E950615F35395E27A83E3007251558D9D11BE494A2B4E8091C57E91D6。
- 测试矩阵把“800px 窄窗”和“767 断点单列生效”写在同一断言。800px 大于 767px，单列媒体查询不会生效。应拆成 800px 验证 auto-fill 无横向溢出，以及 767px 或更小验证强制单列。

这是 ERR-020 的事实取证复发，并新增响应式边界自检错误。

## 3. 范围与安全

- 本轮是设计验收，没有运行 tsc、测试、Build、node --check 或 Electron；这些门禁留到生产实施验收。
- 除文档和既有未跟踪设计/验收报告外，生产代码零 diff；`src/fun-ui` 为用户既有脏子模块。
- HEAD 与 `backup/main` 均为 `08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`；`origin.pushurl=DISABLED`、`push.default=nothing`。
- database.db 保持 SHA-256 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`、450560 bytes、UTC `2026-08-25T20:28:11.5803442Z`。
- 主 Backups 为 670 files / 65863680 bytes；`pet-data.json` 不存在。
- 未 commit、未 push、未安装依赖，未触碰桌宠冻结区。

## 4. 裁定

v5 已关闭 ACCEPT-135 的类型胶囊入口、左栏唯一布局、外层可见谓词和阶段内部顺序问题，但仅文件夹内容仍无法穿过真实集合 empty 分支，可用性 controller 也尚未形成跨首页与资源页的唯一生产实现。禁止开始阶段一。

下一唯一任务：**第23阶段｜仅文件夹集合空态与共享可用性控制器闭环设计修订**。只修订上述两个 P1 契约及事实/断点记录，不改变五阶段结构，不修改生产代码或测试。
