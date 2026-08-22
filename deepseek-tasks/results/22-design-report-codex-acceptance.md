# 第 22 阶段 Round 22A 设计报告 Codex 验收

验收日期：2026-08-16  
验收对象：`deepseek-tasks/results/22-design-report.md`  
结论：**暂不批准，需提交 v2 修订报告；不得开始 Round 22B 实施。**

## 已确认正确

- 实测 `npx tsc --noEmit --pretty false`：退出码 2，35 条诊断，分布于 22 个文件，与报告冻结表一致。
- 报告对 `App.vue`、`GenericResourceView.vue`、IPC 链路、状态所有权、Round 22B/C/D 顺序和数据隔离的主体调查具有可执行性。
- `BaseResources.extractPrimitiveValue` 确为公开静态方法，可作为 ResourceField 解包入口。
- Git 与数据安全状态保持不变：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`，`origin.pushurl=DISABLED`，`push.default=nothing`。
- 真实 `SaveData/database.db` 未变化：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`。
- 本轮为设计验收，未运行全量测试和 Build；没有必要用会执行数据库相关用例的全量验证替代源码审计。

## 阻断问题

### 1. 旧媒体组合式函数的生产可达性判断错误

报告 §4.1 声称缺失类型模块涉及的 11 个 composable 均注入 `GenericResourceView.vue / 旧资源视图`，但实际生产引用扫描只发现：

- `GenericResourceView.vue` 使用 `useVideoFolder` 和 `useVideoPlayback`；
- `CollectionsView.vue` 直接使用 `VideoManager`，并不使用 `useVideoManagement`；
- `useAudioManagement/useAudioFilter/useAudioDragDrop`、`useNovelManagement/useNovelFilter`、`useVideoManagement/useVideoFilter/useVideoDragDrop`、`useImageDragDrop` 等未发现生产调用方。

因此不能直接以“新增四套 legacy interface、11 个 composable 全部保留”为 Round 22B 既定方案。v2 必须逐文件给出生产引用链，并区分：

1. 当前可达且必须修复的代码；
2. 仅测试可达的代码；
3. 完全不可达、应安全删除的死代码；
4. 仍被直接调用的旧 Manager。

删除死代码前须验证动态 import、字符串路径、路由与测试引用；保留 legacy 类型时须说明保留期限和真实消费者。不得为了清零 tsc 给不可达代码继续扩建类型体系。

### 2. `useImageAlbum` TS2345 的根因与修法不成立

报告将 `refreshAlbumPages(target)` 的错误归因于“需要 AlbumUpdates DTO”，但实际 `target` 来自 `ref<Manga[]>([])`，TypeScript 诊断显示它已成为 Vue 深层 `UnwrapRef` 后的结构对象，缺少 `Manga` 的 protected/class 成员，因而不能传给参数类型 `Manga`。修改更新 DTO 并不会改变 `target` 的类型，也不能消除该错误。

v2 必须明确选择并论证一种真实修法，例如：

- 用 `shallowRef<Manga[]>` 保持类实例身份；或
- 将刷新函数收窄为它真正需要的安全结构接口；或
- 采用其他不破坏 Vue 响应性和 `Manga.fromJSON()` 实例语义的方案。

必须补测试验证：加载后仍是 `Manga` 实例、字段更新保持响应、刷新页数与封面正确、保存数据不丢字段。现有 `Partial<Manga> | any` 也与 Round 22B“禁止 any”原则冲突，v2 必须给出明确 DTO 字段，不得继续保留 `any`。

## 需要同步修正的计划表述

- Round 22B 不能称为“纯类型、运行时零修改”：`.value` 读写、`resourcePath` 路径匹配、`fileExists` 写入和 `shallowRef/ref` 选择均会改变运行时代码。应改为“行为保持型类型修复”，逐项配行为回归测试。
- 每批自动验证应使用非交互命令 `npm run test:run`，不能写 `npm test` 作为批次门禁。
- v2 应将 35 条诊断逐条映射到“保留并修复 / 删除死代码 / 由其他修复自然消除”，并给出每批预期剩余诊断数；不得预设新增四个类型文件一定是正确答案。
- v2 应直接作出 `useGameFilter.ts` 的去留结论（基于实际引用扫描），不再把 Round 22B 的关键范围留作待审批问题。

## 下一步

只修订 `22-design-report.md` 与 `CURRENT-STATE.md`，形成 Round 22A v2。不得修改产品代码、不得开始 Round 22B、不得运行会访问真实 SaveData 的测试。
