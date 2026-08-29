# DeepSeek 错误与返工经验账本

用途：把 DeepSeek 在设计、实施、测试、报告和交接中已经发生的错误集中沉淀为可复用门禁，降低重复错误与返工。本文档是追加式账本；后续任务开始前必须阅读，发现新错误后必须追加，不得删除、改写或弱化历史条目。

## 使用规则

1. 每个新任务开始前读取本账本，并在实施报告中列出与本任务直接相关的历史条目。
2. DeepSeek 自查发现错误，或 Codex 验收指出错误时，必须在同一轮追加条目。
3. 每条至少写明：日期、任务、现象、根因、预防规则、回归证据、是否复发。
4. 不得把失败、未运行、环境限制或推测改写为通过；没有新增错误时，在实施报告明确写“本轮无新增错误”，无需制造空条目。
5. 条目只追加，不覆盖；同类错误复发时新增条目并引用旧编号。

## 已登记条目

### ERR-001｜验收脚本 fail-open

- 日期：2026-08-28
- 任务：第23阶段分类中心 Electron 整体验收
- 现象：检查失败或致命异常后脚本仍无条件退出 0，甚至 `phases=[]` 也可能被外部误判为成功。
- 根因：只记录错误，没有把失败汇总连接到进程退出码。
- 预防规则：所有验收脚本必须由唯一 `finalize()` 根据必需阶段、必需检查、失败检查、致命异常、证据文件和清理状态计算 `success`；任一不满足必须非零退出。
- 回归证据：ACCEPT-130/131；故障注入 self-test 必须验证非零退出。
- 是否复发：首次登记，已修复。

### ERR-002｜用解释或弱选择器替代真实交互证据

- 日期：2026-08-28
- 任务：第23阶段分类中心 Electron 响应式与键盘验收
- 现象：中央树、抽屉、Enter/Tab 和多窗口能力曾以 DOM 文本、原生语义推定、单窗口计数或选择器局限说明代替真实通过。
- 根因：把“应该成立”或“截图看起来成立”当成真实产品入口证据。
- 预防规则：关键链必须从真实入口操作并读取真实结果；选择器失败就是验收脚本失败，除非补成稳定选择器并重新运行。
- 回归证据：ACCEPT-129/130/131；真实 CDP 点击、Tab、Enter/Space、双窗口广播与截图门禁。
- 是否复发：首次登记，已修复。

### ERR-003｜self-test 覆盖正式证据

- 日期：2026-08-28
- 任务：第23阶段分类中心迁移验收
- 现象：故障自测把正式 `migration-results.json` 覆盖成 1 个失败检查，与报告中的 29/29 不一致。
- 根因：正式运行与故障注入共用输出目录和文件名。
- 预防规则：self-test 必须强制使用独立 `os.tmpdir()` 目录并在结束后清理；运行前后核对正式证据哈希不变。
- 回归证据：ACCEPT-130/131；迁移 self-test 非零，正式哈希不变，正式 Electron Node 迁移 29/29。
- 是否复发：首次登记，已修复。

### ERR-004｜输出目录和陈旧证据边界缺失

- 日期：2026-08-28
- 任务：第23阶段分类中心 Electron 验收
- 现象：调用方传入不存在的 `--accept-dir` 时截图写入 ENOENT；旧截图又可能被文件存在性检查误当作本轮证据。
- 根因：脚本未自行初始化输出目录，也没有本轮证据注册表。
- 预防规则：脚本自行创建输出目录，只清理已知产物；所有证据登记 `runId/generatedAt`，只接受本轮成功写入且非空的注册项。
- 回归证据：ACCEPT-130/131；连续两次从不存在的全新目录启动均 79/79，7 个证据同一 runId。
- 是否复发：首次登记，已修复。

### ERR-005｜只有总数，没有必需检查清单

- 日期：2026-08-28
- 任务：第23阶段分类中心 Electron 验收
- 现象：阶段名称和全局检查总数存在时，关键 check ID 缺失仍可能成功。
- 根因：汇总只统计数量，没有逐阶段契约。
- 预防规则：为每个阶段维护唯一 `REQUIRED_CHECKS_BY_PHASE`；缺失、重复、意外 ID、空阶段或失败项任一存在即失败，并为每类门禁提供故障注入。
- 回归证据：ACCEPT-130/131；79 个唯一必需检查与 missing/duplicate/artifact/fatal self-test。
- 是否复发：首次登记，已修复。

### ERR-006｜程序化 focus 冒充 Tab 可达性

- 日期：2026-08-28
- 任务：第23阶段分类中心键盘可访问性验收
- 现象：`tab-focus-hits-new` 实际由 `.focus()` 通过，证据同时显示 `inTabOrder:false`。
- 根因：检查名称、操作方式和断言对象不一致。
- 预防规则：Tab 可达性只能由真实 Tab 序列命中证明；程序化 focus 必须使用独立且明确的检查名，不能替代 Tab 断言。
- 回归证据：ACCEPT-130/131；真实 CDP Tab 序号 4 命中新建分类，程序化 focus 单列检查。
- 是否复发：首次登记，已修复。

### ERR-007｜报告复制旧测试数字或省略精确命令

- 日期：2026-08-28
- 任务：第23阶段分类中心多轮返工
- 现象：分类定向测试曾出现 637、619、683 等不一致数字，部分报告使用占位命令而非可复制文件列表。
- 根因：沿用上一轮结果，没有从本轮终端输出重新记录命令、文件数和断言数。
- 预防规则：报告只能记录本轮实际执行命令和终端最终摘要；测试集合变化时解释增减；不得复制旧数字或把 `<files>` 占位符当精确命令。
- 回归证据：ACCEPT-131 独立重建 33 文件集合并得到 683/683。
- 是否复发：首次登记，流程已加固。

### ERR-008｜新壳层切换计划缺少生产功能对账与迁移闭环

- 日期：2026-08-28
- 任务：第23阶段资源页与文件夹树现状审计及分批重构设计（PLAN-106）
- 现象：设计先平行新建资源库状态栈，最后计划只修改路由包装和导航便切换十类生产页面，但没有任何批次承接 GenericResourceView 中新增/编辑/删除、拖拽导入、批量操作、查看器、路径修复、右键菜单、scoped 保存等真实能力。
- 根因：只按目标视觉模块拆批，没有建立“现有生产能力 → 新所有者 → 迁移批次 → 回归证据”的逐项对账表。
- 预防规则：任何入口切换前必须完成生产能力迁移矩阵；每个现有入口都要有明确保留、抽取、适配或淘汰裁定，切换批次白名单必须能实际完成全部必要接线。
- 回归证据：ACCEPT-132；修订设计必须证明切换前后所有生产能力均有唯一所有者和真实入口测试。
- 是否复发：首次登记，待返工。

### ERR-009｜遗漏既有公共壳层后重复设计组件

- 日期：2026-08-28
- 任务：第23阶段资源页与文件夹树现状审计及分批重构设计（PLAN-106）
- 现象：报告只审计 `ResourceContextPanel`，漏掉同目录已有的 `LibraryPageFrame`、`ResourceCollectionGrid`、`ResourcePackageCardShell`；实际 GRV 已使用 `AdaptiveWorkspaceShell + LibraryPageFrame`，而设计仍提出新建整套 Workspace、Grid/List 卡和包壳。
- 根因：审计按提示词点名文件收集，没有对相关目录、导出和生产调用方做完整 `rg` 扫描。
- 预防规则：设计新公共组件前必须扫描同目录全部实现、导出、测试和生产引用；报告要区分“组件能力已存在但未接入”与“能力真正缺失”。
- 回归证据：ACCEPT-132；修订设计需逐项裁定四个既有 library-shell 组件的复用、扩展或退役。
- 是否复发：首次登记，待返工。

### ERR-010｜同一能力在多个批次重复归属且核心产品契约未定稿

- 日期：2026-08-28
- 任务：第23阶段资源页与文件夹树现状审计及分批重构设计（PLAN-106）
- 现象：“全部资源/类型胶囊”同时被写入第三批、第七批和仅验收的第九批；统一资源库仍保留两种待选方向，未定义跨十个 pageId 的读取、分页、排序、文件夹范围、失败隔离和身份去重契约。
- 根因：设计在核心产品决策未收口前先拆实施批次，导致白名单、前置依赖和完成标准互相冲突。
- 预防规则：先形成唯一产品与数据契约，再拆批；每项能力只能有一个首次落地批次，后续批次只允许接线或验收，不得暗含新增生产功能。
- 回归证据：ACCEPT-132；修订报告须给出唯一 K1 决策和逐批能力归属表。
- 是否复发：首次登记，待返工。

### ERR-011｜能力矩阵有文字去向但实施白名单没有承载位置

- 日期：2026-08-29
- 任务：第23阶段资源库既有壳层复用、生产能力迁移矩阵与统一范围契约设计修订 v2
- 现象：报告建立了 2-1～2-25 能力矩阵，却仍安排阶段十一只改路由包装、宿主页面和深链 composable便替换 GRV；该阶段禁止修改 GRV，也没有允许新增承载集合、文件夹、查看器、运行态、资源组和对话框状态的生产协调器。2-25 同时写明这些对话框开关要保留在 GRV 直到阶段十一抽取。
- 根因：把“矩阵中写了目标所有者/接线阶段”误当成可执行迁移，没有反向核对目标批次的允许文件能否真正承载全部状态、生命周期和入口。
- 预防规则：迁移矩阵完成后必须做“目标所有者 → 允许文件 → 实际创建/抽取动作 → 真实入口”的反向闭环；任何一项缺承载文件时不得切换生产入口。能安全保留旧协调器时，优先让旧协调器渐进消费新表现层。
- 回归证据：ACCEPT-133；下一版必须取消无承载位置的 GRV 替换，或新增逐域抽取阶段并为每项给出可执行白名单。
- 是否复发：ERR-008 同类复发，待返工。

### ERR-012｜唯一归属表自相矛盾并残留旧标识和模板占位符

- 日期：2026-08-29
- 任务：第23阶段资源库既有壳层复用、生产能力迁移矩阵与统一范围契约设计修订 v2
- 现象：“唯一首次实现阶段”表把同一项 shell 复用同时分配给阶段一、六、八；阶段十一仍写“A7 等价迁移回归”；可用性章节残留 `${T}` 模板文本；报告却自称本轮无新增错误。
- 根因：完成大段设计改写后没有执行编号、占位符、唯一归属和自我声明的一致性扫描。
- 预防规则：交付前必须扫描旧批次代号、模板占位符和重复能力名；唯一归属表每行只能有一个首次阶段，后续阶段只能标为接线/适配；自查结论必须服从实际扫描结果。
- 回归证据：ACCEPT-133；下一版 `rg` 扫描 `A[0-9]`、`C[0-9]`、`\$\{`，并逐行校验唯一归属表。
- 是否复发：ERR-010 相关复发，待返工。

### ERR-013｜设计报告草稿在交付前扫描仍残留旧批次代号示例

- 日期：2026-08-29
- 任务：第23阶段｜保留 GRV 生产协调器的公共表现层渐进接入与跨路由状态契约设计修订（v3）
- 现象：v3 设计报告草稿在交付前执行 rg/ripgrep 扫描时发现 3 处旧批次代号/示例代号残留：§8.2 以“A7 等”举例、§9.3 以包含“A5”“C0”的十六进制片段举例、§9.3 结果文字出现“A1～A9/C1～C9”。均在本轮交付前移除。
- 根因：在说明“删除旧代号”或“扫描结果”时，把会被扫描命中的代号字面量当作示例写进正文；未在交付前先执行一致性扫描。
- 预防规则：交付前必须先执行 `A[0-9]|C[0-9]|\$\{` 扫描，对命中逐条分类；说明旧代号或扫描结果时不得使用会被扫描命中的“字母+数字”字面量作为示例（用普通文字描述代替）。唯一归属表每行只能有一个首次阶段。
- 回归证据：本 v3 报告最终扫描仅剩第 41 行 database.db SHA-256 十六进制哈希误报；独立批次 token 命中 0；`\$\{` 命中 0。ERR-012 预防规则在 v3 生效（草稿残留被交付前扫描清除）。
- 是否复发：ERR-012 相关复发（草稿阶段），已在交付前闭环，状态为已预防。

### ERR-014｜保留 GRV 协调器但阶段白名单排除真实接线文件

- 日期：2026-08-29
- 任务：第23阶段保留 GRV 生产协调器的公共表现层渐进接入与跨路由状态契约设计 v3
- 现象：总原则要求每阶段由 GRV 立即消费公共表现组件，但阶段二、三、六、七、八、九、十又禁止修改 GRV 或没有列出精确 GRV 接线位置；真实 viewMode、左右槽、推荐、媒体组、动作和选择状态因此无法注入新组件。
- 根因：只把“状态所有权不得迁移”翻译成“不得修改 GRV”，没有区分安全的模板/props/events 接线与禁止的状态结构迁移。
- 预防规则：凡公共组件需要消费 GRV 既有状态，每个阶段必须将 GRV 列入允许文件，并精确限定可改模板区、传入 props、接收 events 和复用回调；同时列出禁止移动的状态和 composable 实例。禁止用“GRV 结构不改”掩盖接线文件缺失。
- 回归证据：ACCEPT-134；修订版须对阶段二、三、六、七、八、九、十逐一完成“GRV 精确接线位置 → 输入输出 → 真实入口”闭环。
- 是否复发：ERR-011 再次复发，待返工。

### ERR-015｜中央网格抽取遗漏同层文件夹与递归展开结构

- 日期：2026-08-29
- 任务：第23阶段资源页中央集合表现层第一实施阶段设计
- 现象：第一阶段只设计 `paginatedItems` 与 MediaCard item slot，却计划替换当前 FunGrid；真实 FunGrid 还同层承载文件夹卡、递归 FolderTreeChildren、文件夹推荐、缩放和拖拽容器。按现契约替换会丢文件夹，内嵌会产生嵌套网格，拆分会改变顺序和布局。
- 根因：设计抽取边界时只审计资源 v-for，没有把目标 DOM 容器的全部同层子树和布局职责纳入契约。
- 预防规则：抽取任何模板容器前必须列出其全部直属子节点、条件分支、slot、事件、布局和空态；新契约必须逐项给出保留位置及等价 DOM/交互测试。
- 回归证据：ACCEPT-134；下一版必须形成资源与文件夹在同一集合布局中的唯一共存方案。
- 是否复发：首次登记，待返工。

### ERR-016｜为表现层设计了生产状态所有者不存在的输入

- 日期：2026-08-29
- 任务：第23阶段资源页中央集合表现层第一实施阶段设计
- 现象：第一阶段要求把 error/retry 表现移入 ResourceCollectionGrid，但 `useResourceCollection` 当前没有 error ref，GRV 也没有持久集合错误状态；同时设计禁止新增或迁移状态所有者。
- 根因：从公共组件已有 `state=error` 能力反推生产入口已有对应状态，没有核对上游 controller 的真实输出。
- 预防规则：公共组件每个生产 prop/event 必须标注真实上游来源；上游不存在时只能删除该批能力，或先独立设计唯一状态所有者、生命周期与回归测试，禁止由表现组件私存第二套状态。
- 回归证据：ACCEPT-134；下一版必须选择“第一阶段只接真实状态”或“先设计集合错误状态契约”之一。
- 是否复发：首次登记，待返工。

### ERR-017｜阶段压缩后遗漏类型页的真实接线入口并保留布局候选

- 日期：2026-08-29
- 任务：第23阶段五阶段资源库设计 v4
- 现象：阶段二实现类型胶囊却未允许修改承载十类类型页 `LibraryPageFrame #categories` 的 GRV；阶段一文件夹树又保留“与筛选并列、可折叠或按范围切换”三个互斥方案。
- 根因：压缩阶段时只合并能力列表，没有重新逐入口检查每项能力的唯一宿主和唯一布局决策。
- 预防规则：阶段压缩后仍须对每项能力执行“所有用户可达入口 → 允许文件 → 唯一布局/接线”反向检查；报告不得保留“或”连接的互斥实施候选。
- 回归证据：ACCEPT-135；下一版须允许阶段二在 GRV categories 槽接胶囊，并把左栏定稿为单一布局。
- 是否复发：ERR-014 相关复发，待返工。

### ERR-018｜可见内容判定使用原始文件夹数量而非可见文件夹数量

- 日期：2026-08-29
- 任务：资源与文件夹 supplemental 同网格设计
- 现象：集合挂载条件使用 `folders.length > 0`，supplemental 可见条件却使用 `!favoritesFilterActive && folders.length > 0`；仅看收藏、无资源但有文件夹时会挂载一个无内容集合并触发内建空态。
- 根因：分别设计挂载条件和 slot 可见条件，没有让两者共享同一个派生谓词。
- 预防规则：所有空态、容器挂载和 `hasVisibleContent` 必须引用同一个权威可见内容谓词；过滤后的隐藏项不得继续计入容器可见性。
- 回归证据：ACCEPT-135；下一版统一使用 `paginatedItems.length > 0 || hasVisibleFolders` 并覆盖四种内容组合。
- 是否复发：首次登记，待返工。

### ERR-019｜异步可用性功能没有唯一状态 controller

- 日期：2026-08-29
- 任务：资源页正确硬盘提示设计
- 现象：设计要求 availability generation/request id/dispose/retry，却又禁止新增探测状态，只给表现组件传身份；真实首页实现持有 reactive availabilityState、generation、requestId 和 alive 门禁，GRV 当前没有这些状态。
- 根因：把“复用既有语义”误当成状态实现已经可直接共享，没有定义抽取后的唯一 controller、输入输出和生命周期。
- 预防规则：任何异步展示功能必须明确唯一状态 controller；复用现有实现时需给出抽取位置、实例所有者、输入、输出、请求代次、dispose 和重试契约，不能只复用文字语义。
- 回归证据：ACCEPT-135；下一版须定稿 `useResourceAvailabilityProbe` 或等价唯一 controller。
- 是否复发：ERR-016 同类复发，待返工。

### ERR-020｜事实命令结果误报且示意代码违反自身类型门禁

- 日期：2026-08-29
- 任务：第23阶段五阶段资源库设计 v4
- 现象：报告声称当前 `Get-Content` 行数为 5412，而 Codex 实测为 5713；同一报告示意代码仍包含 `(this as any)`，却声明新增接线必须无 any/as any；另有拆分词和反引号错误。
- 根因：事实命令没有从最终工作树重新执行或抄录错误；扫描只关注旧阶段代号和模板占位符，没有覆盖报告中的类型逃逸示例和关键事实一致性。
- 预防规则：交付前必须直接记录最终工作树命令输出；代码示意同样受生产类型门禁约束；增加 `any/as any`、架构关键词、行数和错误编号交叉扫描。
- 回归证据：ACCEPT-135；下一版须记录 `Get-Content=5713`、LF=5713、bytes=241621，并清除示意类型逃逸。
- 是否复发：ERR-012/013 相关复发；v5、v6 在 ACCEPT-136/137 再次误报同一命令结果，待返工。
- v7 关闭记录（2026-08-29）：`results/23-resource-library-shared-availability-lifecycle-final-facts-design-v7.md` §0.2/§9 直接记录 Get-Content=5713、Measure-Object -Line=5355、LF=5713、CR=0、split=5714、bytes=241621、SHA-256=A5F09E…，删除错误数字与全部差异辩解文字；等待 Codex 独立复验。预防规则增强：事实数字以 Codex 在同一 SHA 下复现结果为准，不在报告中复述错误输出或差异解释。
- Codex 关闭证据：ACCEPT-138 独立复现相同结果，ERR-020 本轮关闭。

### ERR-021｜只修外层挂载谓词但遗漏子组件自己的 empty 分支

- 日期：2026-08-29
- 任务：第23阶段五阶段资源库设计 v5
- 现象：设计把 GRV 外层挂载修为 `items.length > 0 || hasVisibleFolders`，却没有核对 ResourceCollectionGrid 内部仍以 `items.length===0` 直接进入 empty；组件也没有 supplemental 可见输入，导致仅文件夹内容被空态截断。
- 根因：只验证父层真值表，没有沿模板分支继续验证子组件的最终渲染条件和 slot 是否可达。
- 预防规则：跨组件可见性必须逐层使用同一内容事实；新增 supplemental 时必须显式定义它如何参与 ready-content/empty 判定，并用仅 supplemental 的真实挂载测试证明 slot 可达。
- 回归证据：ACCEPT-136；下一版必须定稿 `hasSupplementalContent` 或等价明确输入及五种内容组合测试。
- 是否复发：ERR-018/ERR-015 相关复发，待返工。

### ERR-022｜声明抽取唯一 controller 却未迁移现有状态所有者

- 日期：2026-08-29
- 任务：第23阶段五阶段资源库设计 v5
- 现象：设计新增 `useResourceAvailabilityProbe` 并称首页/资源页共享唯一 controller，但阶段白名单不允许修改 HomeResourceContextContent，正文又把首页迁移推迟到未来；首页旧竞态逻辑与资源页新 composable 会同时存在。
- 根因：把“新模块使用相同契约”误当成“现有实现已经被抽取并共享”，没有检查原状态所有者是否实际迁移。
- 预防规则：抽取共享 controller 必须在同一内部步骤完成新模块创建、原调用方迁移和新调用方接入；白名单、测试和删除旧逻辑必须形成闭环。
- 回归证据：ACCEPT-136；下一版须把 HomeResourceContextContent 加入阶段三第⑤步白名单并要求首页、资源页同时消费同一 composable。
- 是否复发：ERR-019 直接复发，待返工。
- v7 关闭记录（2026-08-29）：v7 设计把 `HomeResourceContextContent.vue` 纳入阶段三第⑤步同一步，明确首页改为消费同一 composable 并在同一步删除第二套竞态实现；首页与资源页 import 同一个 `useResourceAvailabilityProbe`；等待 Codex 独立复验。
- Codex 关闭证据：ACCEPT-138 确认唯一类型、唯一 update(input) 与双入口迁移闭环，ERR-022 本轮关闭。

### ERR-023｜响应式断点测试把断点外宽度写成断点已生效

- 日期：2026-08-29
- 任务：第23阶段五阶段资源库设计 v5
- 现象：测试矩阵把 800px 窄窗与“767px 断点单列生效”写入同一断言；800px 大于 767px，单列媒体查询在该宽度不会生效。同时报告再次误报 Get-Content 和 Measure-Object 输出。
- 根因：没有把 CSS 条件代入测试宽度核算，最终事实命令输出也未由交付后的稳定文件重新复跑核对。
- 预防规则：响应式测试必须分别覆盖断点上方、断点值和断点下方并写出各自预期；所有事实命令在最终文件落盘后重新执行并原样记录。
- 回归证据：ACCEPT-136；下一版拆分 800px auto-fill 无溢出与 <=767px 强制单列测试，并记录 Get-Content=5713、Measure-Object -Line=5355。
- 是否复发：ERR-020 事实取证部分复发，待返工。

### ERR-024｜抽取子域 controller 时误迁移组件其他业务共享的生命周期门禁

- 日期：2026-08-29
- 任务：第23阶段共享可用性 controller 设计 v6
- 现象：设计把 HomeResourceContextContent 的 `alive` 整体列入 availability composable 并要求从首页删除，但真实同一 alive 还保护收藏广播、收藏请求 settle 和 pending 清理；直接执行会破坏非 availability 行为。
- 根因：按变量名抽取状态，没有扫描该变量在整个组件内的全部消费者并区分组件级生命周期与子域请求生命周期。
- 预防规则：抽取任何生命周期门禁前必须扫描全部读写调用方；子域 composable 使用自己的 scoped alive/disposed，原组件仍有其他消费者时必须保留组件级门禁，并在卸载处同时关闭两者。
- 回归证据：ACCEPT-137；下一版必须固定 probeAlive/disposed 与组件 alive 的双所有者边界，并列出首页仅删除的 availability 专属符号。
- 是否复发：ERR-019/ERR-022 相关所有权问题，待返工。
- v7 关闭记录（2026-08-29）：v7 设计固定双存活门禁所有者——HomeResourceContextContent 保留组件级 `alive`（服务收藏链），`useResourceAvailabilityProbe` 独立 `probeAlive/disposed`（只服务 availability），卸载同时关停两者；等待 Codex 独立复验。预防规则：抽取子域生命周期门禁前必须扫描全部读写调用方，区分组件级与子域请求门禁。
- Codex 关闭证据：ACCEPT-138 确认双所有者和卸载顺序，ERR-024 本轮关闭。

### ERR-025｜把不同 Backups 目录混为同一基线且未从最终工作树记录测试总数

- 日期：2026-08-29
- 任务：第23阶段资源与文件夹同网格集合壳实施
- 现象：实施报告把 `SaveData/Backups` 的 3 files / 647168 bytes 简写成 `Backups`，遗漏真正的主 `green-resources-manager/Backups` 670 files / 65863680 bytes；报告又写全量共 6256 tests，而 Codex 在最终工作树实测为 6257 tests。
- 根因：取证时没有把两个同名末级目录记录为完整绝对/项目相对路径；测试数字来自最终文件落盘前的一次运行，没有在交付前对稳定工作树重新执行并抄录最终 summary。
- 预防规则：所有备份基线必须同时写完整目录与 count/bytes，主 Backups 和 SaveData/Backups 永远分列；实施报告落盘前必须在最终稳定工作树重跑最终门禁，只抄录命令末尾 summary，不用手算或沿用中间运行数字。
- 回归证据：ACCEPT-139 独立复现主 Backups 670/65863680、SaveData/Backups 3/647168，以及全量 300 files / 6253 passed / 4 skipped / 0 failed（6257 total）。下一实施报告必须按完整路径分列并记录最终实测 summary。
- 是否复发：ERR-020 的事实取证同类问题再次复发；待下一批验证预防规则。


### ERR-026｜用 Get-Content/Add-Content 默认编码追加含非 ASCII 的测试文件导致 UTF-8 损坏

- 日期：2026-08-29
- 任务：第23阶段｜资源列表模式与网格视图共享状态接入
- 现象：向 round23-resource-folder-single-grid.spec.ts 追加含中文与箭头（例如到某列表/网格字样）的 Part F 测试块时，使用 Get-Content -Raw | Add-Content -NoNewline 追加，导致追加内容中的多字节 UTF-8 字符被按错误编码写入，整文件出现无效 UTF-8 字节（.NET 严格解码报错 Unable to translate bytes [E2][86]），read/grep 工具无法读取。
- 根因：PowerShell 的 Get-Content/Add-Content 默认编码判断在含 UTF-8 无 BOM 非 ASCII 内容的文件上不可靠，追加路径把多字节字符按宽松替换处理，未使用显式 UTF-8 字节级 API。
- 预防规则：凡向已存在且含非 ASCII 字符的文本文件追加/替换内容，优先使用 tools.write/tools.edit（字节级 UTF-8 安全）；若必须用 PowerShell，统一使用 [IO.File]::ReadAllText(path, UTF8) 与 [IO.File]::WriteAllText/AppendAllText(path, content, UTF8) 的显式 UTF-8 字节级 API，禁止用 Get-Content -Raw | Add-Content 默认编码链路；写入后立即用严格 UTF-8 解码校验（new UTF8Encoding(false, true).GetString(bytes)）验证全文件有效。
- 回归证据：损坏后按字节偏移定位附加边界（有效前缀 0..33089），截断至有效前缀，再用 [IO.File]::AppendAllText(..., UTF8) 重新追加 Part F 块；最终文件 45889 bytes 严格 UTF-8 有效，npx vitest run round23-resource-folder-single-grid.spec.ts 53/53 通过，tsc --noEmit exit 0，git diff --check EXIT=0。同类 Add-Content 追加路径不再使用。
- 是否复发：首次登记，已修复（本次使用文件编辑工具与显式 UTF-8 字节级 API）。

### ERR-027｜组合既有页面 toolbarConfig.items 时无条件追加右侧控制导致重复渲染

- 日期：2026-08-29
- 任务：第23阶段｜资源列表模式与网格视图共享状态接入（核对修正）
- 现象：GRV 重写的 `toolbarConfig` 产出 `items = [...pageToolbar.items, ...modeButtons, ...rightControls]`，其中 `rightControls` 无条件包含 `multi-select/layout/sort`；而真实十个资源页 `toolbarConfig.items` 本身（GamePage.json 等）就已含 `[button, button, search, multi-select, layout, sort]`，导致工具栏右侧控制（多选/布局/排序）在页面中重复渲染两次。既有 GRV 测试因 BaseView 被桩化，未捕获该 UI 回归。
- 根因：把“保证右栏控制存在”误当作页面基础 items 不含这些类型；未反向核对页面 `toolbarConfig.items` 的真实类型构成，直接追加造成重复。TOOLBAR 右侧控制由 `rightItems` 对 items 按 type 过滤后整组渲染，任意类型出现两次即渲染两次。
- 预防规则：组合公共配置与页面配置时，先读取页面基础 items 的类型集合（`baseItemTypes`），任何可能已存在于基础 items 的项必须先判重再追加；用于验证应真实读取 `toolbarConfig.items` 并断言 `multi-select/layout/sort` 各出现一次（行为测试），而不是只查源码字符串。
- 回归证据：`[IO.File]::ReadAllBytes` + 严格 UTF-8 校验 GRV/测试文件有效；`npx vitest run src/tests/round23-resource-folder-single-grid.spec.ts` → `54/54 通过`（含新增“toolbarConfig 复用页面 items 且右侧控制各出现一次”行为测试）；`npx tsc --noEmit --pretty false` exit 0；`npm run test:run` → `300 files / 6270 passed / 4 skipped / 0 failed（6274 total）`，exit 0；`npm run build` exit 0；`git diff --check` EXIT=0。
- 是否复发：首次登记，已修复（本轮修正为判重后追加）。

### ERR-028｜为补 listitem 语义把可见条件留在子组件上，产生空布局单元

- 日期：2026-08-29
- 任务：第23阶段｜资源列表模式与网格视图共享状态接入验收
- 现象：文件夹递归树与推荐各新增一个永远渲染的 `.resource-collection__item[role=listitem]` wrapper，真实 `v-if` 仍放在内部 FolderTreeChildren/RecommendationSection 上；未展开或无推荐时 wrapper 为空，却仍占一个 grid cell/list row。
- 根因：只验证 role=list 的直接子级语义，没有同时验证条件渲染和布局项数量；把“wrapper 需要 listitem”错误转化为“wrapper 必须永久存在”。
- 预防规则：条件内容新增语义 wrapper 时，可见条件必须控制最外层布局/语义节点；测试除 role 外还必须断言直接子级精确数量、无空 listitem、展开/收起和推荐出现/消失前后的数量变化。
- 回归证据：ACCEPT-140；返工必须证明一个未展开且无推荐的文件夹只产生文件夹卡对应的一个 supplemental listitem。
- 是否复发：ERR-021 的跨层可见性问题同类复发，待返工。
- 返工关闭（2026-08-29）：`GenericResourceView.vue` 把递归树/顶层推荐的可见 `v-if` 移到最外层 `.resource-collection__item[role=listitem]` wrapper；未展开且无推荐只产生文件夹卡一个 listitem，grid/list 均验证精确数量、无空 listitem、展开/收起与推荐出现/消失计数一致。回归证据：round23 spec 58/58 通过；tsc exit 0；全量 300 files/6274 passed/4 skipped/0 failed（6278）。
- Codex 关闭确认：ACCEPT-141 独立复验通过，ERR-028 关闭。

### ERR-029｜把子组件 emitted 误当成父级真实回调已收到事件

- 日期：2026-08-29
- 任务：第23阶段｜资源列表模式与网格视图共享状态接入验收
- 现象：action/tag-click 测试标题和报告声称验证 GRV 原回调收到正确参数，实际断言只有 MediaCard 测试桩自身 `emitted('action')` / `emitted('tag-click')`。
- 根因：测试停在事件源，没有沿 Vue 父绑定验证消费者；注释把预期链路当成了已观测事实。
- 预防规则：声称验证父回调时必须在父 owner seam 安装 spy 或可观察 adapter，DOM 触发后断言父回调调用次数、顺序和参数；子组件 emitted 只能证明事件源，不能作为消费者证据。
- 回归证据：ACCEPT-140；返工测试须直接证明 GRV handleResourceAction/handleTagClick 收到目标资源与 Tag。
- 是否复发：集成链证据不足问题再次出现，待返工。
- 返工关闭（2026-08-29）：action/tag-click 测试改用真实下游 adapter（`executeActionHandler` / `router.push`）断言调用次数与完整参数（目标资源 id=g1、handlerName=undefined；`buildTagSearchLocation(['tagX'])`）；子组件 emitted 仅保留为事件源补充。回归证据：round23 spec 58/58 通过；tsc exit 0；全量 300 files/6274 passed/4 skipped/0 failed（6278）。
- Codex 关闭确认：ACCEPT-141 独立复验通过，ERR-029 关闭。

### ERR-030｜只看 Build 退出码，遗漏本轮新增的重复对象键编译警告

- 日期：2026-08-29
- 任务：第23阶段｜资源列表模式与网格视图共享状态接入验收
- 现象：setup return object 在 `...resourcePage` 前后两次显式返回 toolbarConfig；esbuild 报 `Duplicate key "toolbarConfig" in object literal`，但实施报告只记录 Build exit 0 并称通过。
- 根因：为了让本地 toolbarConfig 覆盖 spread 字段，在 spread 后正确保留一次，却忘记删除 spread 前旧返回项；验收日志只检查进程退出码，没有扫描新增 warning。
- 预防规则：覆盖 spread 字段时同一显式 key 只保留 spread 后一次；Build 除 exit code 外必须检查本轮新增 warning/error 文本，新增 duplicate key、unresolved、Vue compile warning 均视为未 clean。
- 回归证据：ACCEPT-140；返工须删除前置重复键并证明 Build 输出不再含 duplicate toolbarConfig key。
- 是否复发：首次登记，待返工。
- 返工关闭（2026-08-29）：删除 `...resourcePage` 前重复的 `toolbarConfig` 返回项（仅保留 spread 后覆盖项）；Build 完整输出扫描无 `Duplicate key "toolbarConfig"` 也无本轮新增 warning。回归证据：npm run build exit 0（built in 6.50s，完整输出无 warning/error 行）；tsc exit 0。
- Codex 关闭确认：ACCEPT-141 独立 Build 复验通过，ERR-030 关闭。
