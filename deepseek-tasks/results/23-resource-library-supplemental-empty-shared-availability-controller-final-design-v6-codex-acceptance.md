# 第23阶段｜仅文件夹集合空态与共享可用性控制器闭环设计 v6 Codex 独立验收

- 验收编号：ACCEPT-137
- 日期：2026-08-29
- 结论：**不通过；supplemental/empty 契约通过，共享 controller 生命周期与事实记录仍需微修**
- 验收对象：`23-resource-library-supplemental-empty-shared-availability-controller-final-design-v6.md`

## 1. 已通过并继续有效

- 五阶段结构保持不变。
- `ResourceCollectionGrid` 新增 `hasSupplementalContent`、以 `items.length > 0 || hasSupplementalContent` 判定 ready-content、显式 empty 优先、资源与 supplemental 共用唯一 items 容器的设计可执行。
- 父层使用同一个 `hasVisibleFolders` 同时驱动 `mountCollection` 与 `hasSupplementalContent`，仅文件夹、仅资源、混合、全空和 favorites 隐藏场景已经闭环。
- 800/768/767/640/1100/1440 的响应式预期已正确拆分。
- 阶段三第⑤步已把 `HomeResourceContextContent.vue` 纳入白名单，明确同一步抽取 composable、迁移首页并接入资源页。

## 2. 阻断项

### P1｜v6 把组件级 alive 与可用性探测存活门禁混为同一所有权

真实 `HomeResourceContextContent.vue` 只有一个组件级 `alive`，它不仅保护 availability 请求，还保护收藏广播、收藏切换的异步 settle 与 pending 清理。v6 把 `alive/disposed` 整体列为迁入 composable 的逻辑，并要求删除首页的 `alive`，但没有说明首页仍需保留组件级收藏门禁。

若按文字直接删除该变量，`handleFavoriteChanged`、`handleFavorite`、卸载 disposer 等既有链路将失去或无法编译其门禁。下一版必须区分两个所有者：

- composable 内部拥有独立的 `probeAlive`/`disposed`，只保护可用性探测。
- HomeResourceContextContent 继续保留组件级 `alive`，保护收藏广播和收藏请求；卸载时同时设置组件 alive=false、注销广播并调用 probe.dispose()。
- 首页只删除 availabilityState、availabilityGeneration、probeRequestId、runAvailabilityProbe、startProbeForCurrentIdentity、handleAvailabilityRedetect 等已迁出的可用性实现，不删除其他业务仍使用的组件 alive。

同时，v6 只写“显式 update 方法 + getter/ComputedRef”，没有给出唯一函数签名，并保留“HomeAvailabilityProbeInput 契约或等价权威类型”。下一版必须固定为一个接口，例如 `update(input: ResourceAvailabilityProbeInput): void`，其中 input 明确包含现有四字段和真实 `ResourceReference identity`；不得让 composable 反向从组件文件导入类型。输入类型应迁入 composable或独立 types 文件，首页兼容导出只能 type re-export。

### P2｜最终事实命令连续第三次误报

Codex 在当前同一文件、同一 SHA-256 下再次执行报告列出的原命令，结果为：

- `Get-Content .Count=5713`
- `Measure-Object -Line=5355`
- LF=5713
- CR=0
- split=5714
- bytes=241621
- SHA-256=`A5F09E4E950615F35395E27A83E3007251558D9D11BE494A2B4E8091C57E91D6`

v6 仍写 5412/5058，并把错误输出称为“本环境真实输出”，不符合 ACCEPT-136 的明确更正要求。报告另有“真实本报告必须先行报告”“文件夹在落后”等文字错误。下一版只需直接更正，不再保留所谓环境差异解释。

## 3. 安全与范围

- 本轮为只读设计验收，未运行 tsc、测试、Build、node --check 或 Electron。
- 生产代码零 diff；`src/fun-ui` 为用户既有脏子模块。
- HEAD 与 `backup/main` 均为 `08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`；`origin.pushurl=DISABLED`、`push.default=nothing`。
- database.db、主 Backups 和 pet-data 状态符合既定基线。
- 未 commit、未 push、未安装依赖，未触碰桌宠冻结区。

## 4. 裁定

禁止开始阶段一。下一唯一任务：**第23阶段｜共享可用性控制器存活门禁与最终事实记录定稿**。仅修 controller 类型/生命周期所有权和事实文字，不重写已经通过的 supplemental、响应式或五阶段设计。
