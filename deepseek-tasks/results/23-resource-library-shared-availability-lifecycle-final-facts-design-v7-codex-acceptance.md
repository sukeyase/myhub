# 第23阶段｜共享可用性控制器存活门禁与最终事实记录 v7 Codex 独立验收

- 验收编号：ACCEPT-138
- 日期：2026-08-29
- 结论：**通过；Round 23D 五阶段设计门禁完成，允许开始阶段一的第一个内部步骤**
- 验收对象：`23-resource-library-shared-availability-lifecycle-final-facts-design-v7.md`

## 1. 独立验收结论

- 组件级 `alive` 与探测专用 `probeAlive/disposed` 已明确分属 HomeResourceContextContent 和每个 availability composable 实例；收藏广播、收藏请求、pending 清理及卸载行为不会被错误迁移。
- `src/types/resourceAvailability.ts` 的共享类型所有权明确，复用真实 `ResourceReference` 与 `StorageBinding`；现有类型名只允许 alias/re-export，不保留第二套结构。
- `useResourceAvailabilityProbe` 固定为显式 `update(input: ResourceAvailabilityProbeInput)`，并定义 readonly outputs、redetect、dispose、identity/input 变化、generation/request-id、known/无输入/网站、晚到和 resolvedPath 不回写语义。
- 首页和资源页右栏在阶段三第⑤步使用同一个 composable、同一个输入类型；HomeResourceContextContent 只删除 availability 专属符号，保留组件 alive 和收藏链。
- 最终事实已纠正并由 Codex 独立复现：Get-Content=5713、Measure-Object -Line=5355、LF=5713、CR=0、split=5714、bytes=241621、SHA-256=A5F09E4E950615F35395E27A83E3007251558D9D11BE494A2B4E8091C57E91D6。
- ACCEPT-135～137 的设计阻断全部关闭；ERR-020～024 的预防契约均已进入最终设计。

## 2. 实施时必须保留的防御细节

阶段三真正实现 composable 时，`currentInput` 与 `currentIdentity` 必须显式初始化为 nullable；`redetect()` 在首次 `update()` 前必须安全返回，禁止读取未初始化的 `currentInput.known`。这是实现门禁，不改变 v7 已批准架构。

## 3. 范围与安全

- 本轮为只读设计验收，未运行 tsc、测试、Build、node --check 或 Electron；生产实施验收必须重新执行全部门禁。
- 生产代码零 diff；`src/fun-ui` 为用户既有脏子模块，未触碰。
- HEAD 与 `backup/main` 在写档前均为 `08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`；数据库、主 Backups、pet-data 和推送防护符合基线。

## 4. 下一唯一任务

**第23阶段｜资源与文件夹同网格集合壳接入**。

只实施阶段一内部第一个步骤：扩展 ResourceCollectionGrid 的 supplemental ready-content 契约，新增 ResourceLibraryCollection，并在 GRV 中完成中央网格单点委托。不得同时实现列表模式、左栏文件夹树、类型胶囊、聚合路由、右栏、可用性 controller、App 导航或 D 主题。
