# 模块开发状态与禁止重复开发边界

> **最新状态：2026-10-17（UTC+08）暂停开发。** 当前源码作为 WIP 存档，等待用户明确恢复。工具栏与 Recent 增量已实现但验收边界不同；最新两列调整仅聚焦测试通过，完整运行中断。整栏玻璃/字号设计被用户否定，相关视觉项重新开放，未完成组件重构；退出崩溃及 Windows 验收仍未解决。详见[暂停交接与验证状态](development-pause-handoff-2026-10-17.md)；该记录优先于下方历史结论。


## 2026-10-16 16:39 当前增量：整栏磨砂与管理器审查（最终门禁通过，待发布）

- 发布基线为开发检查点`a99735c6a306cad76b12d5f24a44a2fe2c4e9507`；本轮产品变更限定两份CSS/测试文件，整栏磨砂替代分散局部capsule，不增加API或数据语义
- main-CVSJNf0X/run-Sa0nWCxG已作Linux原生检查：A/B/D1180、D957与B普通模式通过，退出0；证据`../../../evidence/full-width-bars-native-20261016/`。广域77文件/1,193项通过、5跳过，TypeScript/Vite退出0；最终portable768/768文件通过，11,477项通过/26跳过/0失败（11,503总数），591.35秒退出0、TypeScript退出0、2,918文件稳定。收据`../../../evidence/full-width-glass-bars-20261016/portable-final-summary.json`
- [资源管理器视觉与交互审查](visual-ux-review-2026-10-16.md)作为后续修复队列，按四个维度区分源码发现和实际原生证据；29项去重记录中S01整栏已验收，其余28项待修/验证；首页/推荐/资源库/用户页大白面板和人物保护带仍待统一，不能因条带完成而关闭更广的工作。审查覆盖不等于全产品验收
- 新提取包main-CVSJNf0X/run-DheUEmrU已验B玻璃主窗/独立root标签和空状态措辞、退出0，收据`../../../package-full-width-bars-final-20261016/evidence/package-native-acceptance.json`；并非包内全部场景验收。root含子文件夹行时B工具栏带触及人物头发上缘，既有组合构图仍待审查，不称所有角色区域安全；此前Leaf A/B/D及D957检查保留其限定范围
- 已知间歇性原生SIGSEGV尚未修复，仍阻断稳定发行就绪；Windows未验，不作全项目完成或稳定发行声明。本轮最终全量与限定包证据已齐，文档冻结后待发布5文件开发检查点；审查PDF已于16:35交付，S01之外28项仍待修/验证


## 12:23当前开发检查点：最终门禁通过，待功能分支发布

- main-COmsel6J/run-l8pgErXy退出0：B普通模式初始保持，同一子窗root→child→leaf；B/A/D在1180宽度阅读capsule清晰、页脚安全，D957控件安全换行，人物背景裁剪未改。收据`../../../evidence/folder-heading-native-20261016/acceptance-summary.json`；本阶段未验夜间、自定义背景、None或Windows
- 新鲜提取包run-X0bsqfEi已验D玻璃主窗3图片/卡片/页脚、独立root面包屑/child按钮/正确空状态/阅读capsule；子窗聚焦Ctrl+Q关闭双窗、退出0。SQLite完整性ok，4文件夹/9资源/2组5成员、image2归属Leaf保持，六业务表和20夹具未变；未走包内Leaf或全主题矩阵。构建0、831runtime/11config/4thirdparty及ABI121 SQLite探针0，未包含本地诊断Crashpad bootstrap。报告`../../../package-folder-heading-final-20261016/evidence/report.md`
- 最终portable768/768文件通过，11,477项通过/26跳过/0失败（11,503总数），579.44秒退出0；TypeScript退出0，2,918文件闭包稳定。收据`../../../evidence/folder-visual-polish-20261016/portable-final-summary.json`。本轮门禁已完成并冻结，待基于d87a发布20文件开发检查点；仅解除开发检查点发布暂缓，不代表稳定发行或项目全部完成
- 已知间歇性原生SIGSEGV在更早归属批次已有记录，当前仍未修复；阻断稳定发行就绪判断。本轮全量已通过，可按授权发布明确保留该已知问题的功能/视觉开发检查点；Windows仍未验，12:16连接检查离线且无任务授权


**12:03最新诊断与视觉进度，发布继续暂缓**：本地提取的官方签名/hash已核对Debian调试器依赖未改系统；GDB三次受控“关闭root子窗后Ctrl+Q”均退出0、未捕获信号，仅为未复现，不能称修复。随后视觉CSS1/main-CWUnA67c的run-MzDJKT60在同一子窗实时切换A/B/D后、子窗聚焦Ctrl+Q再次退出139，当前已知问题保留。页脚已验D1180/957、A/B1180和普通B；A/B标题繁忙背景仍失败，最小局部capsule样式后续已有63项测试、审查待完成，不作完整视觉通过结论。本地崩溃转储诊断准备中；此前768文件全量仅对应更早冻结源码，不能视为新CSS门禁。

## 11:44最新门禁：自动测试通过，当前包退出139已复现，发布暂缓

- 最终portable768/768文件通过，11,473项通过/26跳过/0失败（11,499总数），574.58秒；TypeScript退出0，2,918文件闭包稳定。功能分支仍为d87a66e，本轮尚未发布
- 提取包run-57uCC78h普通根/子窗→开启玻璃后同一子窗实时显示D人物，子窗聚焦Ctrl+Q关闭双窗退出0；未走包内Leaf导航。SQLite完整性ok，4文件夹/9资源/2组5成员、image2归属Leaf保持，六业务表及20夹具核对保留；不声称来源DB字节相同。收据`../../../package-folder-bridge-final-20261016/evidence/package-native-acceptance.json`
- **当前包已知退出问题**：受控folder-exit-matrix的main-only三次均0；child-closed-first前两次0、第三次139。已完成六次，其余三次暂停作原生诊断。第三次明确先关闭子窗再退出主窗，因此不能归因于“同时清理子窗”；原因尚未证实，发布暂缓排查。当前main-B_WJRCcF及tar未变；证据`../../../evidence/folder-exit-matrix-20261016/matrix-stopped-receipt.json`及runs/child-closed-first-3/exit.txt
- 先前成功的实时切换/内容保持收据仍有效，但不能概括当前包退出稳定。淡元数据对比及人物/分页重叠仍待视觉复核，不作最终视觉完善声明；历史139记录保留


**11:35最新有界原生**：run-yF4gGtYE在同一子窗27262997完成ordinary→frosted→ordinary实时切换，Leaf的1张图片与面包屑保持；子窗聚焦Ctrl+Q关闭双窗，实际退出0。DB integrity=ok、image2仍归属Leaf；收据`../../../evidence/folder-bridge-native-20261016/acceptance-summary.json`。此前两次139原因仍未确认，正在只读调查；此次成功不证明崩溃原因已修复。该时点全量和新包门禁运行中；最新结果及当前包139复现以顶部11:44更新为准，基线d87a66e未变。

**2026-10-16 11:31退出收据更正**：归属批次首次`run-UYpNk5Fu`退出0，但第二次重启`run-sJQ3QG1D/exit.txt`实际为139；此前将第二次重启关闭窗口等同正常退出的结论撤回。归属持久化/导航观察仍保留，最终提取包退出0为独立有界结果。呈现批次`run-J2u9N1P9`同为139，原因尚未确认；该时点新桥原生刚启动；后来run-yF4gGtYE退出0见顶部新收据，仍不作此前139已修复结论。依据`../../../evidence/folder-assignment-native-20261016/run-sJQ3QG1D/exit.txt`，以下旧段落须结合此更正阅读。

## 当前增量：2026-10-16 11:18 文件夹呈现与跨窗外观同步（未发布）

- 已发布基线d87a66e保持不变；本轮限定文件夹frosted局部token和空状态措辞，保留普通模式/人物设置，不扩展归属数据语义
- 初版启动时两种材质的原生呈现已检查，但已打开子窗无法随主窗实时切换；现已实现外观保存成功后的轻量通知，先前225项测试及TypeScript退出0；审查随后发现直接reset竞态缺口，owner已补入口失效保护及回归，最终九spec/226项与TypeScript退出0，独立四spec/118项通过。构建与后续原生、全量、新包门禁待结果
- 前次呈现原生run-J2u9N1P9退出139，不能称正常退出或本轮全部验收通过。证据`../../../evidence/folder-presentation-20261016/`及`../../../evidence/folder-presentation-native-20261016/`；下方已通过门禁属于此前批次


## 当前增量：2026-10-16 10:55 文件夹交互与归属（功能分支已发布）

- 本批已核对发布`d87a66eb2fa8fd019043ac4ab44a04bcae56fdc0`，树`26b4dd973ae387110c0c16c48c2ff77529d7beea`；19项payload匹配、2,265文件保留、2,284总数、零删除，精确CI workflow/check/status均0，不称远端CI通过；当前main-BgB6已通过TypeScript/Vite及广域269文件/4,054项（5跳过），最终portable767/767文件通过，11,459测试通过/26跳过/0失败（11,485总数），562.31秒退出0，TypeScript退出0，2,916文件闭包稳定；收据`../../../evidence/folder-ux-integration/portable-final-summary.json`。新包有界原生结果见下，不扩展为完整发行验收
- Linux原生已验qaimage2归属Leaf实际入库并重启保持，4文件夹/9资源/2组5成员；独立窗口Root→Child→Leaf图片、面包屑与祖先返回，返回页面根节点后关闭子窗并聚焦主窗，以及子窗打开时Ctrl+Q关闭全部窗口；该第二次重启进程实际退出139，见顶部更正
- picker新建根目录handoff：取消回到picker，创建后刷新picker，无自动导入或隐式归属；父级标签、全局遮罩及窄树可读性已验。此前DBSF归属前失败保留为历史；当前primitive参数、局部更新和写入owner修正已作原生验证
- 证据：`../../../evidence/folder-repair-native-20261016/`、`../../../evidence/folder-assignment-native-20261016/`及`../../../evidence/folder-ux-integration-20261016/`。失败/重试/stale保护仅自动测试；主窗关闭保留策略的未测冲突未修复，搜索64层深度和Windows未作原生验收
- 新提取包main-BgB6已验已有Leaf成员数1、独立Leaf窗口正确三层面包屑及图片；子窗聚焦时Ctrl+Q关闭两个应用窗口、退出0。截图`../../../package-folder-final/evidence/package-leaf-with-image.jpg`；仅已有数据读取/生命周期，未验新包归属写入或故障注入
- 20份夹具文件未变；来源库singleImage/audio/novel/media_groups/media_group_members/resource_folders业务行与此前备份相等。整体DB hash因合法宠物包smoke变化，不声称逐字节不变。以下旧批次结论保留为历史，不替代本轮门禁
- 下一小步仅修文件夹玻璃token与空状态措辞：D文件夹不透明问题已确认，局部样式修正进行中，保留普通模式/人物设置，不扩展数据语义；尚无新门禁或发布结论


核对日期：2026-10-16。范围：当前 `green-resources-manager` 源码工作副本及历史需求、实施收据。本文是当前模块盘点，不是发行验收证明；维护者交叉核对源码、接口登记、执行日志与主任务原生观察，未额外重跑测试。

快速查阅：[模块表](#3-模块状态表) · [接口登记](interface-registry.md) · [完整历史验证](development-status-history.md)。

**2026-10-16 08:06当前门禁**：最终结果通知门禁TypeScript退出0；portable762/762文件通过，11,404测试通过/26跳过/0失败（11,430总数），576.68秒退出0，2,910文件稳定；广域45文件783项通过。收据`../../../evidence/restore-outcome-integration/portable-final-summary.json`；本增量已发布`422a9de70266ec43953fe542c2a84d72f790d677`（父a46f，树`c519a1712eaaaa9b968b90e4f7fc4e1c41e0d808`）：非force CAS核对、26项payload匹配、2,252文件保留、2,278总数、零删除；精确CI workflow/check/status均0，不称CI通过。原生/包仍限定成功恢复后的显示、通知持续/手动关闭/不重复及退出；rollback未作原生验收，生产/default/Windows仍禁用。

**2026-10-16 09:14 media-group功能分支已发布**：main-aO8q已作Linux标准跨页组原生检查：显示真实成员名/组主成员回退，跨页成员可用；封面进入正确SingleImage并返回主Novel，显式详情动作打开已关闭侧栏；创建窗口真实名称及全局遮罩完整。第二组创建、退出0/重启后2组5成员保持；导出核对9资源、20夹具文件及来源QA库不变，integrity=ok。证据`../../../evidence/media-group-repair-native/`。广域95文件/1,542项、定向222、独立34及59项分别通过，不相加为全量；最终TypeScript退出0；portable764/764文件通过，11,422测试通过/26跳过/0失败（11,448总数），562.15秒退出0，2,913份source/runtime/harness/tests稳定。最后仅修非法category夹具，相关31项及独立4项通过；广域95文件1,542项保留为独立范围。收据`../../../evidence/media-group-integration/portable-final-summary.json`；实际提取包main-aO8q已验2组卡片名称/5成员保留、显式打开详情、封面路由到正确SingleImage的D详情、退出0。截图`../../../package-media-group-final/evidence/package-two-groups.jpg`及package-cover-route.jpg；仅已有标准跨页组smoke，未验新包创建或自定义分类原生。自定义分类仅自动测试，Windows未验；本轮已核对发布`a7910bd48b4c3b408dc1d2ea367d489bf84239d5`，树`ee00fe5ec44f56813ef889d236ca21d6a780ac27`；29项payload匹配、2,252文件保留、2,281总数、零删除，精确CI workflow/check/status均0，不称远端CI通过。下一小步审查清理两份main preload及合同中未使用的getPetGamesData，未产生新的验证/发布结论；Windows08:49检查离线且无授权环境，不作原生声明。

**2026-10-16 09:36旧宠物桥功能分支已发布**：两份main preload（electron/preload.js、public/preload.js）及语义manifest移除无handler/consumer的getPetGamesData/get-pet-games-data；增加负向断言，旧精确key计数夹具仅按263→262、排除11项后的252→251更新，保留精确语义校验。聚焦149项、广域14文件224项、TypeScript/Vite通过，最终portable764/764文件通过，11,424测试通过/26跳过/0失败（11,450总数），566.45秒、2,913文件稳定；TypeScript/Vite退出0。收据`../../../evidence/obsolete-pet-bridge/portable-summary.json`。实际包ASAR两份main preload不再暴露旧桥，隔离pet preload逐字节不变、7 API保留；提取包普通资源启动/退出0已验，截图`../../../package-pet-bridge-final/evidence/package-resource-startup.jpg`。这不是pet窗口UI验收，不改变其他宠物API或activityEnabled=false；已发布`6ee9834866c9fb4dab67d899ba3d20f1bb0fa1cf`，树`32246bc963a9e5c3d1e286922dc6322b79ad531c`；从a791非force CAS核对，10项payload匹配、2,271文件保留、2,281总数、零删除。精确CI检查待收据，不声称CI通过。独立副本文件夹原生已建根/子节点且DB父关系正确；picker位于editor之上/侧栏堆叠、DB正确但父级标签错误，以及locale中的取消/确认原始中文已确认；现沿既有owner实施最小handoff/标签/遮罩修正，三层/当前窗口原生验收仍进行中，不作完整树链通过声明，也不代表本批runtime变更。

## 当前状态（2026-10-16 05:59 UTC核对）

- **发布基线**：功能分支已发布HEAD `422a9de70266ec43953fe542c2a84d72f790d677`（合成恢复结果通知批次）；此前UI/包已验runtime `f3e52a0037711fa10f78a3bae7e3271d613ad97a`（main-Cr34n7e4）。未合并main、未正式发行；runtime精确提交workflow/check/status为0，不称远端CI通过
- **最新源码验证（07:08）**：合成profile恢复批次TypeScript退出0；portable760/760文件、11,352通过/26跳过/0失败，569.84秒退出0、2,906文件稳定；完整收据及原生/包边界见下方07:08段。前次阅读器755文件结果保留为历史批次；合成profile恢复批次已发布`a46f0890a0de07633f8684e1451097efcb3f0aa3`（父93034f，树`86a3fcf60cd4ee9f0c7203a91b768118e64826a2`），非force CAS核对；57项payload匹配、2,217文件保留、2,274总数、零删除，精确CI workflow/check/status均0，不称CI通过。收据`../../../evidence/restore-flow-publication-20261016/git-publication-receipt.json`
- **分类布局已实现**：自适应列宽而非固定双列；系统卡片44px grip/键盘排序、重启保持、仅恢复系统默认顺序，复用`shared/system-category-order.json`，保留自定义子树/元数据。Linux已验100%三列、83%四列、Ctrl+0复位及拖拽/重启/恢复；illustrated图片进入、标签选择与更多菜单各有独立事件边界
- **新补导入原生证据（10月16日04:19）**：通过GTK Ctrl+L及逐键输入进入`/workspace/shared/qa-import-files`，扫描3张PNG候选；搜索输入内Ctrl+A保持1项选中，候选区域Ctrl+A选择3项，取消后原有3资源不变。截图：[输入区保持选择](../../../evidence/import-native-20261016/search-select-all-preserves-one.jpg)、[候选区全选](../../../evidence/import-native-20261016/candidate-select-all-three.jpg)。此有界路径补齐此前候选键盘缺口；GTK Home列表仍空白，不能称通用选择器已修复
- **视觉/动态范围**：A/B/D昼夜与玻璃人物/普通纯色配对已有记录；D默认关闭的自定义2.5D已有1180/800、启停/重启及短录屏证据，A/B静态；不是Cubism，无眨眼或真实3D，不代表全平台/全部时段验收

- **新包有界原生验收（04:24）**：新鲜Linux tar实际提取应用已在独立合成profile原生检查：D玻璃加载3资源、隐藏侧栏三列，拖Games至Software之后，首次退出0、重启顺序保持；恢复布局后图片入口打开3资源、封面齐全/tag1，第二次退出0，退出后只读SQLite integrity_check=ok。证据`../../../package-current-20261016/evidence/`内native-category-drag.jpg、native-restart-order.jpg、native-resources-loaded.jpg、native-first-exit.txt、native-exit.txt、native-post-exit-sqlite.json；截图04:24交付。包来自冻结旧runtime main-Cr34n7e4，明确不含尚未接入的新恢复coordinator；不是正式发行、Windows或完整业务验收

### 2026-10-16 阅读器修正批次（05:57发布已核对）

- 最新TypeScript/Vite退出0，main-DYil60IT最终755文件全量通过；完整结果见本节末尾。TXT覆盖真实frame owner、默认绑定、fingerprint初始化、唯一session/operation ID、metadata/state保护、精确书签、资源隔离、JSON克隆与await-close；PDF恢复viewport、EPUB持久CFI、阅读器层级及PDF导入提示计数同时修正，POSIX恢复文件仍内部未接UI/bootstrap
- 当前Electron原生UTF-8/GB中文TXT：中点滑条后精确行0200在关闭/重开/整应用重启后保持；UTF-8下一页再上一页保持。GB阅读器打开时直接退出0，重启两本均精确0200，关闭弹窗再退出0。证据`../../../evidence/reader-repairs-20261016/`内txt-exact-before-close.jpg、txt-exact-reopen-same200.jpg、txt-utf8-app-restart-same200.jpg、txt-gb18030-app-restart-same200.jpg及native-final-run1/2-exit.txt
- PDF实际page2、EPUB56%跨重启及导入4/0的原生证据来自先前main-os-ZHAM7；相关owner未再改，但尚未在DYil逐项复测，不合称全新版原生矩阵。历史中断/旧pin失败保留，不作为当前全量成绩
- 新tar `package-readers-final-20261016`含内部未接线恢复文件，其后完成的有界原生门禁见05:31更新；此前main-Cr34n7e4包排除新coordinator的区别仍保留。本批源码已发布，Windows/完整业务故障矩阵未验

- **05:31新包验证更新**：最终DYil新鲜tar已完成同版四阅读器有界原生：UTF-8首行LINE0200、GB18030首行0200、PDF实际PAGE2且2/3标签、EPUB第2章第9段56%，无侧栏覆盖；GB阅读器打开时退出0，退出后只读SQLite integrity_check=ok。证据`../../../package-readers-final-20261016/evidence/`内native-{utf8-exact200,pdf-page2,epub-resume56,gb18030-exact200}.jpg、native-exit.txt、native-post-exit-integrity.json。包包含未接线恢复文件，不是恢复执行验收。该次全量当时观察到12项旧VM allowlist在进入数据库逻辑前拒绝新require；后续仅修两份批准夹具，最终通过结果见下条，保留此失败观察

- **最终验收收据**：最终验证TypeScript退出0；portable755/755文件通过，11,304测试通过/26跳过/0失败（11,330总数），542.15秒，2,885份runtime/test/harness一致。与先前失败尝试相比仅两份已批准VM夹具变化；收据`../../../evidence/reader-repairs-20261016/portable-finalverified-summary.json`。当前main-DYil60IT及最终tar的四阅读器有界原生已验，Windows未验；restore coordinator/POSIX adapter仍未接UI/bootstrap。APP外隔离CLI原型待审查，不属于本里程碑；阅读器/POSIX批次已核对发布`93034f045b4f4576eda6888b7d4c134832e51d57`（父a6a245b3，树`115b2160401e4a2d97b477b37f23f9b98f782b6b`）：49项payload匹配、2,203文件保留、2,252总数、零删除；精确提交workflow/check均0、statuses为空，不称远端CI通过。收据`../../../evidence/reader-restore-publication-20261016/git-publication-receipt.json`

### 本批较早观察（按时间解读，不代表当前失败或通过）

- **05:05有界原生进展（main-os-ZHAM7，未发布）**：PDF应用重启后实际画布显示PAGE2且标签2/3，侧栏叠层消除；EPUB第2章第9段56%在关闭/重开及整应用重启后保持。PDF导入不再误标，预检4可导入/0跳过，本次取消预览、未新增导入。证据`../../../evidence/reader-repairs-20261016/`：pdf-resume-page2-fixed.jpg、epub-reopen-progress56-fixed.jpg、epub-app-restart-progress56.jpg、pdf-preflight-four-fixed.jpg。TXT仍未解决：前两次修正及默认绑定修正后，暴露未初始化fingerprint误判编码变化，正补初始化及唯一operation ID，最终重建待完成。两轮全量为配合原生修正主动中断，保留日志，不归为全量通过/失败；首轮观察到21项旧摘要失败，已审查单一pin修正并保留tamper守卫，聚焦119通过/13跳过
- **本批实施沿革（截至04:52；后续结果见上条）**：Slice A POSIX适配器56项通过，预打开WAL副作用已发现、修正并审查，仍未接UI/bootstrap。旧tar原生QA另发现：Novel可接受PDF但错误标记及预检显示3可导入/1跳过，实际4成功；目标类型感知UI修正85项通过。TXT因Electron29缺senderFrame.id报缺会话归属，改用真实frameTreeNodeId共享owner并保留隔离测试，10spec/191项聚焦通过；阅读器body Teleport处理侧栏堆叠。PDF重开标签page2但canvas显示page1，邻页尺寸完成后的viewport修正6项通过；只读SQLite原已持久化currentPage2，不是数据耐久性修复。EPUB6%重开0已原生确认，正沿既有Novel JSON/saveData实现持久CFI。证据`../../../evidence/reader-native-20261016/`内native-*.jpg及验收记录；这些是待整合源码，不表示已修复旧tar或已进入实际包

- **下一阶段在制**：规范自有profile CLI集成及冷启动路径研究已开展；隔离原型30项测试经独立检查通过，但仍不是产品UI/bootstrap恢复证明。当时恢复UI/bootstrap尚未接线；后续合成profile集成见06:44记录，生产/default/Windows仍禁用

### 2026-10-16 06:44 恢复集成在验（合成profile门禁，未发布）

- **07:08最终验证**：最终门禁：TypeScript退出0，portable760/760文件通过，11,352测试通过/26跳过/0失败（11,378总数），569.84秒、退出0；2,906文件前后一致。独立复核39/39、engine30/startup21/bootstrap12各有专用收据，不相加充作全量。证据`../../../evidence/restore-ui-integration-20261016/portable-final-summary.json`。仅合成profile恢复原生/后续普通重启与包恢复启动范围通过，生产/default/Windows继续禁用；合成profile恢复批次已发布`a46f0890a0de07633f8684e1451097efcb3f0aa3`（父93034f，树`86a3fcf60cd4ee9f0c7203a91b768118e64826a2`），非force CAS核对；57项payload匹配、2,217文件保留、2,274总数、零删除，精确CI workflow/check/status均0，不称CI通过。收据`../../../evidence/restore-flow-publication-20261016/git-publication-receipt.json`

- **06:49包原生补证**：新鲜`package-restore-final-20261016` tar提取实际二进制main-BzzYBaQ-亦完成有界原生：package-restored-resource.jpg显示快照资源，日志resumed准入及main-renderer-ready匹配request（boot e1a45edc、PID4533），正常退出0。仅验已恢复合成profile的恢复启动/显示/退出，不是从新包UI重新执行恢复，更不是生产恢复；最终全量已通过，见07:08收据

main-BzzYBaQ-真实原生UI：显式摘要详情动作修正自动弹窗消失；取消保留原库，确认后初始应用退出0、自动重启显示“快照中的测试资源”。主机导出`../../../evidence/restore-ui-native-20261016/host-export-6lm8o8gj/report.json`核对live与snapshot标题一致，original-retained及rollback保留“恢复前的测试资源”且备份相同，全部integrity检查ok；committed会话request8d22…与发起UI request2726…的started收据对应。后续普通重启已验证仍显示快照资源（normal-restart-restored-resource.jpg）；native.log记录admitted resumed:true及main-renderer-ready，匹配原发起/引擎request，使用新boot bdfd9cc5…、PID4434；Sky Ctrl+Q实际退出，native-exit.txt记录initial_process_exit=0。该阶段原生观察后最终集成全量已通过，见07:08收据。生产/default/Windows恢复继续禁用，仅合成profile可用；尚无重启后成功toast。当前发布HEAD仍93034f，本轮不声称已发布。

- **07:17当时计划（后续见07:44）**：通过既有通知host增加request关联的重启后通知，仅合成profile范围；尚未形成新验证/发布收据。已发布恢复成功不能当作该通知已实现或已验

### 2026-10-16 07:44 恢复结果通知（原生有界通过，全量/包/发布待结果）

main-D91VGN2l沿既有notification host，仅在readiness后交付restored/rolledback结果，以独立双request ID ack关联；订阅/查询竞态与ack重试有测试，不重置既有ack。初版8秒通知错过目视捕获，现两种结果均持续至手动关闭。新合成profile真实UI恢复/重启后，`../../../evidence/restore-outcome-c-20261016/restored-resource-and-notification.jpg`显示恢复资源及通知，保持超过40秒；手动关闭、普通重启不重复且退出0。主机核对ack/request/ready身份匹配，四份DB integrity均ok，original/rollback保留。原生仅验证恢复成功，rollback为自动测试证据，非原生回滚验收。严格main夹具因缺outcome注册导致的失败已修，45文件783项通过，runtime未改；新全量重跑中。最终main-D91VGN2l实际提取包已验恢复后profile启动/资源显示/通知不重复/退出0；`../../../package-outcome-final-20261016/evidence/package-restored-resource-no-repeat.jpg`及日志匹配双ID、ready boot4f34bb96/PID5366。仅此包范围，不是新包UI发起恢复或原生rollback验收；此前全量状态已由08:06最终通过收据覆盖。发布基线仍a46f；生产/default/Windows范围不扩展。

- **media-group早期缺陷记录（后续修复见08:46）**：现有已验通知包的可丢弃QA原生已验创建前取消、创建3角色，数据库1组/3成员并退出重启保持。另确认展示仍有raw ID/group key、跨页不可用，以及显式详情点击被已保存的面板关闭偏好阻挡；现沿现有owner修正这些展示/入口问题，不重建已验组持久化

### 后续开发与未闭合项

| 优先项 | 当前进展 | 完成所需证据 / 不可越界的表述 |
| --- | --- | --- |
| 数据库恢复 | 合成profile UI/冷启动恢复已发布a46f，结果通知增量原生有界通过、最终全量重跑中 | 生产/default/Windows仍禁用；补原生rollback/包UI新恢复及更广故障矩阵，不能称整项全完成 |
| 最新Linux包 | main-D91VGN2l提取包已验已恢复合成profile显示/不重复通知/退出0；此前DYil四阅读器包证据保留 | 未验从新包UI发起恢复或原生rollback；不是Windows或正式发行验收 |
| 平台与业务覆盖 | Windows原生、完整业务/故障矩阵仍未闭合 | 按模块补同版本证据；Linux原生/单测不替代Windows |
| 已知环境/视觉限制 | GTK Home空白、旧缩放条纹原因未定；对比度/更广缩放需继续审查 | 有界成功路径不等于环境通用修复或全部视觉接受 |

此前多轮“当前/待发布/运行中”文字已逐字归入[10月15日进度沿革](development-status-history.md#2026-10-16归档10月15日连续进度原文)，仅描述当时版本。下方模块/接口表保留唯一owner及历史证据，不作为新的整体验收结论。

## 3. 模块状态表

状态说明：“已有实现”不等于整个模块完成验收；测试栏列出的文件是可定位覆盖面，除第2节明确通过的批次外，均不声称本次执行。源码路径相对应用根；历史文件相对历史主分支的 `deepseek-tasks/`。

| 模块 | 当前真实实现/入口 | 历史需求与收据 | 当前测试证据入口 | Linux / Windows 原生状态 | 真正剩余工作与禁止重建边界 |
| --- | --- | --- | --- | --- | --- |
| 导航、路由、工作区 | `src/App.vue`、`src/router/index.ts`、`src/components/app-shell/AppSidebar.vue`、`src/components/ui-shell/AdaptiveWorkspaceShell.vue`；首页/分类/设置等真实路由已有 | 第21/22/23阶段；Oct13 README 公共工作区已实现 | `src/tests/main-navigation-redesign.spec.ts`、`workspace-start-navigation.spec.ts`、`workspace-tabs-contract.spec.ts` | 本批Linux1180px品牌/侧栏已见；最终收起控件补丁1178px与800px全局关闭/顶部恢复、资源标题收起/rail恢复均原生通过。Windows未验 | 补同版键盘、宽窄/缩放、页签与文件夹窗口矩阵；不再建第二套路由/导航状态 |
| 首页 | `src/pages/HomeView.vue`、`src/components/home/HomeWorkspaceShell.vue`、`HomeContinueSection.vue`、`HomeFavoriteGrid.vue`、`HomeRecentStrip.vue` | 第23阶段首页工作区实施；Oct13 README | `src/tests/home-workspace-shell.spec.ts`、`round23-home-continue.spec.ts`、`round23-home-search-route.spec.ts`；本轮布局276通过 | 本批Linux空态、真实最近/收藏、D背景透出及800px布局已见。Windows未验 | 继续焦点、更多数据量/图片回退和主题矩阵；复用已有收藏、最近、继续入口，勿复制业务数据源 |
| 系统/自定义分类 | `src/pages/CategoryCenterView.vue`、`CategoryResourceView.vue`、分类编辑/删除/选择对话框、`electron/database/category-repository.js`、`electron/ipc/category-handlers.js` | 第13注册表、第14分类中心；`results/13-result.md`、`14-result.md`（历史实施、当时待独立验收） | `src/tests/category-repository.spec.ts`、`category-ipc.spec.ts`、`category-members.spec.ts`、`category-delete-confirm.spec.ts` | Linux隔离库创建2个QA分类、改名、排序、QA1成员/跨页计数与正常重启已验，双击保存无重复；新分类横卡A/B/D宽屏基础目视、A800窄屏及单标题详情已验；Windows未验 | 后续78项及隔离原生已验证隐藏/显示、取消/关系删除、3SVG/原文件哈希/无关成员保留与重启；继续嵌套移动/删除、隐藏态重启、异常提示及多类型/主题矩阵；共享确认焦点修正92项和类型/构建通过，重复Escape/取消/确认焦点恢复原生已通过，创建与持久化主链为补丁前22c8证据，修正后仅复验弹窗链及保留状态；保持稳定分类ID，删除分类只解除关系，勿重建分类系统 |
| 资源库与聚合浏览 | `src/components/GenericResourceView.vue`、`resource-library/ResourceLibraryRoute.vue`、`ResourceLibraryAggregateScope.vue`、`ResourceLibraryCollection.vue`、`ResourceListView.vue`、`src/composables/useResourceLibraryAggregate.ts` | 第23资源列表/网格共享状态；旧 `CURRENT-STATE` ACCEPT-139/141 收据 | `src/tests/round23-resource-library-aggregate-view.spec.ts`、`round23-resource-folder-single-grid.spec.ts`、`round23-resource-library-panels-integration.spec.ts` | 历史Linux两图搜索/返回已验；本批3条SVG封面、950px右详情384px工作区内浮层及关闭/Escape已验；详情细化D260/384px局部已见，09:15 UTC打开图片成功。Windows未验 | 详情复用现有ResourceLibraryContextContent/DetailPanel与handleResourceAction；09:17 UTC最终260px原生已验：次要按钮单列完整中文、128px封面、标题/主操作在事实信息前，打开后浏览计数1；CSS层叠14/14及最终构建通过，其他动作/主题需补验；补大图库、类型/Tag/排序/分页组合；缩放80项及SingleImage默认100→85正常退出重启保留已验；260px评分五颗完整星首行/未评价整词次行已验，顶部密度D宽窄窗及同版本A/B1178px、B260px详情已做基础原生验证；A124%布局已见，精确125%及完整矩阵待验；保持网格/列表共享选择与查询，不能另建一份资源状态  当前候选补流动两列及窄窗空详情派生显示；桌面偏好/资源状态owner不变，恢复版所选portable通过、131%双列有界原生已见，OS缩放条纹仍待调查 |
| 文件夹、树、独立窗口 | `src/composables/useResourceFolders.ts`、`useResourceLibraryFolderTree.ts`、`src/pages/FolderWindowPage.vue`、`electron/database/resource-folder-repository.js`、`electron/window/folder-window.js` | 第8–11/15阶段；`results/08-result.md`、`15-result.md`；第23后续树/面包屑 | `src/tests/folder-window-tree-navigation.spec.ts`、`folder-cover-ui.spec.ts`、`folder-tag-sync.spec.ts`、`round23-folder-window-state-contract.spec.ts` | 本轮无完整原生多窗口/深层树证据；Windows未验 | 补深层树、面包屑、封面/Tag同步、独立窗口退出；勿把文件夹当分类或媒体组重做 |
| 批量导入/扫描 | `src/components/BatchImportDialog.vue`、`src/services/BatchImportService.ts`、`electron/services/import-scanner.js`、`import-draft-session.js`、`electron/ipc/import-scanner-handlers.js` | 第6异步扫描、第7导入；`results/06-result.md`、`07-result.md` | `src/tests/import-scanner.spec.ts`、`useBatchImport-concurrency.spec.ts`、`round23-batch-import-entry-unification.spec.ts` | 历史Linux图片2成功/重复2与CBZ1成功；本批原创SVG成功3/失败0、重启3条。其他类型未齐，Windows未验 | 沿已有管线补代表类型/取消/重试/解压失败，勿重写扫描器或创建旁路写库 |
| 全局搜索、Tag、Facet | `src/pages/SearchView.vue`、`electron/services/global-search-service.js`、`electron/database/tag-index-repository.js`、`electron/ipc/search-handlers.js` | 第17渐进搜索；`results/17-round3-integration-report.md` 等历史分轮收据 | `src/tests/global-search-contract-complete.spec.ts`、`global-search-public-pipeline.spec.ts`、`tag-index-write-path.spec.ts` | Linux资源总览名称搜索已验；不是全局组合/Facet全验。Windows未验 | 补AND/OR/排除、分类/组去重与URL返回原生链；复用统一服务，勿前端扫表再造搜索 |
| 收藏、最近、继续、活动 | `src/pages/FavoritesView.vue`、`RecentView.vue`、`src/services/favoriteService.ts`、`ResourceActivityService.ts`、`electron/database/favorites-repository.js`、`reading-state-repository.js` | 第3资源身份/活动、第12收藏；Oct13 README | `src/tests/favorite-set-update.spec.ts`、`activity-preload-contract.spec.ts`、`round23-home-continue.spec.ts` | 本批Linux选中SVG→收藏→首页真实收藏/最近已见；完整收藏重启/继续矩阵未齐，Windows未验 | 补跨页广播、身份隔离、进度重开；不建立第二份收藏/阅读进度 |
| 本地推荐 | `electron/services/recommendation-service.js`、`electron/ipc/recommendation-handlers.js`、首页及资源详情消费入口 | 第18引擎、第19 UI；`results/18-round3-result.md`、`19-round3-implementation-report.md` | `src/tests/recommendation-concurrency-and-snapshot.spec.ts`、`home-recommendations.spec.ts` | 代码/历史性能回归存在；本轮完整原生推荐链未验。Windows未验 | 补推荐选择/打开/收藏联动及大图库；不能把历史性能单独复跑通过说成全量通过 |
| 跨类型资源组 | `src/composables/useMediaGroups.ts`、`src/components/MediaGroupDetailPanel.vue`、`electron/database/media-group-repository.js`、`electron/ipc/media-group-handlers.js` | 第16；`results/16-round-c-final-integration-result.md`；Oct13 README记录过旧阻断，当前发布状态已记修复 | `src/tests/media-group-cross-page-member-reader.spec.ts`、`media-group-context-cross-type-hydration-contract.spec.ts`，退出相关用例 | 当前创建→写入→退出→重启GUI全链未验；Windows未验 | 复核真实创建入口与页面写入等待已接线后的原生行为；勿复做已修变量名/退休编号问题 |
| 游戏启动/外部运行器 | `src/components/settings/GameLaunchToolsSettings.vue`、`electron/services/game-process.js`、`src/utils/gameLaunchTools.ts` | 第24启动配置；Oct13 README明确已有配置、防重复、时长实现，不能引用8月“未开始”推翻 | `src/tests/game-launch-config-editor.spec.ts`、`game-process-start-confirmation-boundary.spec.ts`、`game-duplicate-launch-contract-stage-a.spec.ts` | Linux不能替代Windows启动/注册表/运行器；Windows离线 | 安全临时程序验证direct/KRKR/ONS/custom、PID/时长/重复启动；不捆绑下载模拟器，不重写配置模型 |
| TXT/PDF/EPUB | `TextReader.vue`、`PdfReader.vue`、`epub-reader-v2/EbookReader.vue`、既有textReading/Novel保存与reading-state owner | 第20/23阶段；2026-10-16阅读器修正发布93034f | 可选resumeAnchorId、资源隔离、JSON克隆/await-close；755文件全量11,304通过/26跳过，具体接口见interface-registry | Linux源运行及main-DYil60IT新鲜tar已验UTF-8/GB18030精确0200行、PDF实际PAGE2/2of3、EPUB56%跨关闭/重启，直接退出0/SQLite完整性ok；见reader-repairs-20261016及package-readers-final-20261016 | 已补有界多格式进度证据，仍缺超大文件、更多编码/损坏输入、故障释放及Windows；不改原文件，不重建阅读器 |
| 图片、漫画、归档 | `src/components/ComicViewer.vue`、`src/composables/useComicViewerSession.ts`、`useResourceViewers.ts`、`electron/utils/archive-protocol.js` | 第23资源包/查看器；当前发布状态新增Linux证据 | `src/tests/comic-viewer-session.spec.ts`；发布状态路径/归档/IPC40、阅读器等83项历史定向回报 | Linux带#/%/空格CBZ两页、缩略图、键盘翻页、850px/Escape及tar包已验；Windows未验 | 这部分已有真实可用样本，只补格式/异常/大图覆盖和本轮视觉回归，不能重新开发漫画查看器 |
| 视频/音频 | `src/components/GlobalAudioPlayer.vue`、`src/pages/video/VideoSelector.vue`、`electron/window/video-window.js`、`electron/preload/video-preload.js`、`electron/ipc/media-handlers.js` | 第23多媒体查看器；Oct13 README已有入口 | `src/tests/round5b-fix4-video-window.spec.ts`；相关媒体/活动合同 | 本轮没有完整原生播放/暂停/重开/释放证据；Windows未验 | 补实际文件/编解码、独立视频窗口、音频归属；复用现成入口而非重新搭播放器 |
| A/B/D、明暗及外观 | `src/composables/useAppearance.ts`、`useTheme.ts`、`src/utils/themeRuntime.ts`、`themePackage.ts`、`src/styles/themes/abd.css`、`public/themes/a,b,d/` | 第21主题；第23旧设计任务已废止并入21；Oct13 README明确A白冰、B奶油/鼠尾草/淡紫、D暖蓝已有 | `src/tests/appearance-custom-theme-chain.spec.ts`、`appearance-persistence.spec.ts`、`theme-surface-materials.spec.ts`、`appearance-theme-surfaces.spec.ts`；本轮70通过 | 本批Linux D背景显式选择后首页可见、重启保留，24小图标/品牌已见；A于08:40 UTC、B于08:45 UTC首页基础原生检查已见背景与新小图标；完整对比度/缩放矩阵及Windows未验 | 现有个性化入口已接通背景来源（none/theme/user）与受控整对象更新，沿用保存队列；默认/显式none保持不变，选图取消不改设置。控件99项与首页画布47项通过；D选择/重启原生已验，资源库不透明画布仍需独立评估；继续A/B/D×明暗×宽窄×缩放、可读性/回退，不得重建主题或直接接入未采用v4候选 |
| 设置、资料、消息、多语言 | `src/pages/SettingsView.vue`、`MessageCenterView.vue`、`src/pages/user/`、`src/components/settings/`、`src/locales/` | Oct13 README资料设置/消息；既有四语言与第21/22页面收口 | `src/tests/settings-save-queue.spec.ts`、`settings-reset-persistence-feedback.spec.ts`、`message-settings-route-readiness-current.spec.ts`、`workspace-navigation-locales.spec.ts` | Linux设置/中文保存已见，通知正常可见且主体不再下移；四语言词典测试不等于全页原生验。Windows未验 | 补设置保存/取消/重启、长文案/提示；不为页面样式重建设置持久层 |
| SQLite、迁移、保存、退出 | `electron/database/sqlite.js`、`src/utils/SaveManager.ts`、`scopedResourceSaver.ts`、`src/composables/createPendingWriteExitOwner.ts`、`useApplicationExit.ts`、`electron/services/application-exit.js` | 第1/2基础/迁移；Oct13退出不足由当前发布状态记录后续修复 | `src/tests/initialize-database.spec.ts`、`application-exit.spec.ts`、`settings-save-queue.spec.ts` | Linux隔离库初始化/图片重启已有；完整并发写入退出/恢复矩阵不足。Windows未验 | 补已接纳写入聚合、取消/重复退出、异常持久化；禁止把退出模块当空白重造，禁止用个人库验收 |
| 备份创建/校验 | `electron/services/database-snapshot-backup.js`、`database-snapshot-inspection.js`、`save-data-backup.js`、`electron/ipc/database-snapshot-handlers.js`、`src/components/settings/DatabaseSnapshotSettings.vue` | 当前发布状态已记录在线SQLite快照及受控保留 | `src/tests/desktop-rebuild/database-snapshot-backup.spec.ts`、`save-data-backup.spec.ts`、`database-snapshot-settings.spec.ts` | Linux提取AppRun隔离库创建/校验/精确打开目录/正常重启复检已验，快照字节不变及3资源/2分类保留；完整矩阵/Windows未验 | 保留已有创建/校验接口，补失败、退出、损坏输入；备份完成不等于能恢复 |
| 恢复 | `database-restore-*` coordinator/POSIX adapter、owned-profile冷启动、既有设置确认与通知host；仅合成profile门禁 | 2026-10-16合成恢复发布a46f；生产/default/Windows仍禁用 | 760文件11,352通过/26跳过；engine30/startup21/bootstrap12、独立39/39各自收据；通知增量完整重跑中，严格main夹具缺outcome注册已修、45文件783项通过，runtime未改 | Linux真实UI摘要/取消/确认→退出0→自动重启、后续正常重启、身份收据/原库/rollback保留及完整性已验；main-D91成功通知持续/手动关闭/重启不重复已验，提取包仅验已恢复profile启动/显示/不重复/退出0 | 仍缺生产启用、Windows、原生rollback及新包UI从头恢复；rollback目前自动测试，不宣称全部恢复能力完成，不删除或重写已有安全组件 |
| 存储绑定、可用性、删除安全 | `electron/services/storage-binding-service.js`、`storage-resolver.js`、`local-resource-path.js`、`src/services/executeGuardedResourceAction.ts`、`electron/utils/destructive-path-guard.js` | 第4/5绑定；后续安全删除；`results/05-result.md`明确真实插拔当时未验证 | `src/tests/storage-binding-service.spec.ts`、`storage-relocation-refusal.spec.ts`、`local-resource-path.spec.ts`、`folder-window-record-removal.spec.ts` | Linux POSIX/归档路径有样本；Windows绑定只有Linux代码回归，未实机 | 补真实卷离线/错盘与失败恢复；在线目录搬迁目前有意禁用，记录移除不得变成物理删除 |
| 桌宠/成就/统计 | `src/pages/PetPage.vue`、`src/pages/user/AchievementView.vue`、`StatisticsView.vue`、`electron/window/pet-window.js`、`shared/pet-layout.json` | README说明游戏化逐步完善；既有模块而非本轮主任务 | `src/tests/pet-sprite-animator.spec.ts`、`user-statistics-presentation.spec.ts`、`round5b-fix5-pet-window.spec.ts` | 打包共享布局缺失曾修；本轮完整原生桌宠/统计未验 | 不把存在源码宣称游戏化全部完成，也不因首页改版扩展此模块 |
| 本地API、远程/移动端 | `electron/api-server.js`、`electron/apis/`；默认关闭，普通UI走IPC | 历史第25–30远程/移动/串流是规划，不是本地HTTP服务完成证明 | [本地API边界](local-http-api.md)、发布状态37项HTTP边界回报 | 本地接口回归不等于远程或手机验收 | 远程认证/配对、Android客户端、串流/远程删除没有本次交付证据；不得暴露公网或称移动端已完成 |
| 打包与发布 | `package.json`、打包脚本、共享资产清单；[Linux兼容](linux-compatibility.md) | 第30最终回归/交付要求；当前发布状态 | `src/tests/packaged-linux-config-overlay.spec.ts`、`packaging-config-filter.spec.ts`；旧基线构建通过 | 当前Linux tar.gz及标准APPDIR提取AppRun原生启动退出0；旧AppRun崩溃本条件未复现；FUSE挂载及Windows包未验 | 继续AppImage挂载/历史崩溃诊断、Windows原生与完整包验收；不能由构建通过推导稳定发行完成 |

### 本轮现有owner增量（候选，所选portable通过）

| 模块 | 实现与归属 | 验收边界 |
| --- | --- | --- |
| 音频展示 | 左侧40px封面/隐藏导航fallback/相邻浮层及可选底部共用一个GlobalAudioPlayer；设置/保存/焦点仍沿原owner | 用户修订版左侧入口/播放控制有界原生与所选portable通过；OS缩放条纹及包GUI未闭合 |
| 独立材质 | appearance.surfaceMaterial与data-surface-material；普通/玻璃独立于主题，重置保留兼容缺省 | 不修改资源状态或A/B/D美术；普通、None背景及拖拽保持 |
| 功能配色 | 统一主色功能令牌、次要/选中低强调表现、夜间前景及开关对比度；装饰accent保留 | 恢复版A/B/D日夜有界样本已见，非完整原生矩阵 |

## 1. 结论与证据优先级

**现有产品已经具有公共工作区、分类、资源库、导入、搜索收藏、资源组、查看器、A/B/D 主题和本地持久化基础。下一步是沿现有模块修缺口、补同版本实机验收，不是重新开发这些模块。**

1. 当前源码决定“代码是否存在、真实入口是否接入”；对应版本的执行记录才决定“是否测试通过”。文件名、设计稿和测试数量都不能单独证明业务完成。
2. [主分支 2026-10-13 README](https://github.com/sukeyase/resourcemanage/blob/main/README.md)明确记录 A/B/D 与上述核心模块已有实现；其中资源组变量/退出编号旧阻断已由当前分支修复，见[发布状态](release-status.md)。主分支状态说明不表示开发快照已经合并主分支。
3. 历史 `deepseek-tasks/CURRENT-STATE.md` 的更新日为 2026-08-29，其“第24阶段尚未开始”等只描述当时进度，不得覆盖10月现有代码，也不得据此重建启动配置、主题或资源库。旧编号存在废止/合并，按文件正文和真实入口定位需求。
4. 历史实施报告是当时的收据，不能自动升级为独立验收。例如 `13-result.md`、`14-result.md` 结尾仍写等待正式验收；`15-result.md` 写完成，也不等于当前版原生回归通过。
5. v4 视觉候选的 `runtimeIntegrated=false` 表示未纳入产品运行时，不能用它替代现有 A/B/D，也不能宣称候选稿已发布。
6. 本批为开发分支源码更新，不是正式安装包发布；推送状态以远端分支为准。未合并主分支，旧包验收不代表本批新包验收。

## 4. 后续工作顺序与防重复规则

1. 每个新任务先在本表找到所属模块，打开现成入口及其测试，再把真实缺口写成最小变更；只有证明不存在能力才新增模块。
2. 当前工作区A/B/D分类宽窄样本及有界菜单/选择/进入/检查栏关闭已验，继续补多页数据与完整键盘/焦点矩阵；继续本轮Linux尚未闭合的完整主题对比度/明暗及更广资源类型/缩放矩阵；SingleImage缩放重启与260px评分局部样本已验；已验证的D/首页/浮层样本不重复开发，再补Windows同版证据；旧版截图、HTML候选和Linux模拟不能替代。
3. 按实际模块跑隔离业务链：导入→分类/Tag→浏览/搜索/收藏→资源组→查看器/打开→保存退出→重启。每项保留成功与失败/取消证据，不接触个人 SaveData/Backups。
4. 恢复接线、AppImage的FUSE挂载/最新新包、Windows原生与更广故障矩阵属于真正未闭合项；旧全量失败保留为历史，不覆盖顶部已通过基线；分别跟进，不借局部通过清零旧失败。
5. 首页/主题调整只改表现和必要接线；资源身份、分页选择、查询、数据库写入、路径守卫继续由已有模块拥有。主题仍复用A/B/D和外观单例，禁止并存另一套未经采用的候选运行时。
6. 提交/发布是独立状态：源码存在→定向通过→原生验收→提交→包验证→发布不能合并成一个“完成”。开发分支源码更新不得表述为正式安装包已上线。

## 5. 来源与维护

- 当前应用：[源码索引](../src/README.md)、[发布状态](release-status.md)、[测试分层](testing-layers.md)、[存储搬迁边界](storage-relocation-safety.md)
- 历史主分支核对副本：[README](../../../../resource-design-review/resourcemanage-main/README.md)、[阶段索引](../../../../resource-design-review/resourcemanage-main/deepseek-tasks/README.md)、[主计划](../../../../resource-design-review/resourcemanage-main/deepseek-tasks/MASTER-PLAN.md)、[8月状态](../../../../resource-design-review/resourcemanage-main/deepseek-tasks/CURRENT-STATE.md)、[历史收据目录](../../../../resource-design-review/resourcemanage-main/deepseek-tasks/results/)。这些相对链接只在本次审阅工作区有效，不假定发行包包含历史副本。
- 本轮证据位于本工作区 `../../evidence/`；具体日志/截图名见发布状态。它们是开发证据，不保证随发行包分发。本文维护者未额外运行测试；原生几何和提交状态由主任务确认。

维护时同时更新“源码、测试、原生平台、提交/包状态”四类证据；未列出证据的功能不写“已验收”，已有模块也不降级成“未开发”。
## 2. 历史阶段验证账本（截至2026-10-15，非当前门禁）

以下保留既有阶段原始证据；其中“当前/最新/未闭合”仅按各行版本解读，现状以顶部单一快照为准。详细历史基线、日志名和局部验收范围见[发布状态](release-status.md)。各批定向用例有重叠，绝不相加为新的全量成绩。

| 层级/阶段 | 已确认 | 仍未确认 |
| --- | --- | --- |
| 工作区视觉细化（有界原生已验） | 基于9e8b671，14个源码/测试路径去除重复嵌套框、统一页头/工具栏与连续画布、细化分类检查栏；17个spec/289项通过，TypeScript及Vite构建通过；A/B/D素材、字体和主题tokens不变 | 同版本A/B/D分类1178/800原生样本通过（设置核实主题，初始D截图归属已纠正）；单图资源组类型不支持为9e8b671既有缺口，不宣称最终视觉认可；未跑新全量、Windows或新包；既有10,074/129/1仍只对应118756ce，不能外推到本轮 |
| 分类操作/资源标题功能基线 | 按用户反馈继续现有横向分类卡的按钮层次及资源预览下方留白；10文件最终150/150定向（含15/150真实滑条范围极值）、最终TypeScript/冻结运行时构建通过 | 前阶段记录为A的1178/800原生按钮/菜单/Escape/选择/进入（主题归属本轮未重新核实）、15/50/100/150缩放、短长标题及窄详情作者/描述/操作已验；云端原生HTML tooltip呈黑矩形，文字未验；本阶段B/D及Windows未验；用户16:49反馈视觉仍过于简单，后续工作区细化已实施、有界原生QA通过，不是用户认可的最终设计；不改业务完成口径，未做新全量 |
| 只读恢复语义提取 | 3个实现/测试文件提取既有只读语义检查；14项新真实SQLite语义用例，合并40/40与TypeScript通过；wrapper路径/sidecar/身份/开关库及Windows守卫不变，调用者保有连接 | 不是可执行恢复；合法恢复请求bootstrap仍退出78；Linux旧target-inspection为1通过/26平台阻断失败，不是Windows操作证明 |
| 隔离快照原生生命周期 | 当前提取AppRun在专属副本原生创建database-only快照、校验schema8、打开确切目录、正常退出重启与精确目录复检通过；快照数据库/manifest字节不变、只读integrity_check=ok，3QA资源/2QA分类保留 | 非媒体备份、恢复、保留清理、挂载AppImage或Windows验收；重启清空组件校验摘要/open-last为现有会话语义 |
| 启动器跨平台成功夹具 | 仅1测试文件把C:/成功路径换为宿主自有绝对路径，保留全部断言及拒绝分支；27启动器+6隔离项通过，TypeScript通过 | Windows原生未验；最新10,074/129/1全量早于此夹具修改，不按局部通过推算新全量 |
| 最近118756ce完整快照（启动器/UI/语义修改前） | 694文件675通过/19失败；10,204测试10,074通过/129失败/1跳过；退出1，772.44秒；2,074份非文档/非生成源码前后哈希一致；无新增失败身份，新增19测试/3文件且无删除 | 仍非全绿：73Windows恢复、24journal前提、20Windows运行夹具、11路径夹具、1历史配置库存；另6收集失败零断言；50k2759.4ms/100k5953.9ms仅本次共享主机通过，不等于稳定提速 |
| 分类隐藏/关系删除安全 | 2文件78项通过；Linux隔离库隐藏/显示、取消删除、确认仅移除关系、3条SVG记录与文件哈希保留、无关分类成员保留、正常重启持久化均原生通过 | 未验嵌套父分类删除/提升、隐藏态重启、多类型/主题矩阵、Windows及包内场景；未执行物理资源删除 |
| 当前提取AppRun启动 | 新AppImage构建/提取退出0，官方helper校验后使用；标准APPDIR指向squashfs-root时原生退出0，app/db/window/page就绪、preload=true、无致命标记；asar与tar.gz一致，5源码/测试blob匹配118756ce | 保留dbus/快捷键警告；未挂载FUSE、未改安全设置；本条件未复现旧崩溃，不等于根因修复；Windows/完整业务/正式发布未验 |
| 标签行tuple物化 | 既有tag-batch-resolver五列SELECT使用raw().all()与位置解构；1生产文件+4测试适配/覆盖，保留分组/排序/重复/请求顺序/回退/公开形状及SQL计数18；13等价文件229通过，诊断/性能选择13通过/4跳过，内存152.2MB≤200MB；Node语法/TypeScript退出0 | 仅tag阶段交错探针支持小变更；端到端6468.6→10623.5ms均超6000ms且未改阶段也明显变慢，不宣称整体提速、因果退化或预算恢复；此阶段当时未重跑全量，后续118756ce全量另列 |
| 当前Linux tar.gz启动候选 | main-WP_HRkEl.js候选提取后真实Electron原生启动退出0；app/db/window/page就绪、preloadPresent=true，未见main-error/page-load-failed/renderer-gone；SQLite ABI121核对通过；使用全新隔离根 | 启动链验证，不是包内重启持久化/托盘/完整视觉业务；dbus缺失、截图快捷键冲突仍在；非零警告；AppImage后续已构建并完成提取包装启动，挂载FUSE仍未验；Windows未验、未正式发布 |
| 分类卡比例与文字层次 | 实际gallery宽度>32rem为2列、以下1列，自然高度；16px标题/14px正文与操作、44px点击区，安静边框及去除内层重复详情框；10文件189项，抽屉重复标题修正后71项、TypeScript/构建通过；最终main-WP_HRkEl.js A主题1178约270×171、800约375×171横卡，窄抽屉仅一个标题 | A/B/D宽屏基础目视、A窄屏已验，非全矩阵；交互沿既有状态/动作；该阶段当时未重跑全量，后续118756ce结果另列，Windows/安装器未验；同源tar.gz已独立验证提取后原生启动，非完整业务验收 |
| 单图默认文案清理 | 仅随包singleImagePage.json默认名“单图喵”→“单图”，描述改为中性表达；既有fallback/分类种子已一致；2份默认夹具更新、新增实际PageConfigLoader启动/重载回归；6文件79项、TypeScript/构建通过；Linux全新隔离库启动及正常重启，侧栏/页头/文件夹根/类型范围均显示“单图” | 自定义旧名导入测试保持，未迁移用户数据或改ID/图像；旧62ca全量不覆盖此阶段，后续118756ce全量另列；Windows、完整主题与安装包未验 |
| 侧栏收起入口可见性 | 既有按钮未删除；顶部44px按钮改24px currentColor线性SVG与动态提示，分类边缘改36px常驻边框/底色及20px箭头，复用原状态/handler/focus；4spec串行157/157、TypeScript/构建通过；最终main-e8cFisZP.js原生1178×814与800×814均验证全局关闭后顶部可恢复、资源标题收起后rail恢复 | 初轮并发1项路由5秒超时，串行未复现；不代表完整主题/Windows/安装包/全量通过；与分类焦点修正同批，基线22c8cdb；发布以远端为准 |
| 分类生命周期与确认焦点 | Linux A主题1178px隔离库原生创建2个QA分类、改名、排序、QA1成员加入与中心/首页/分类资源计数、正常退出重启均通过；双击保存无重复；取消脏草稿后重复Escape曾因焦点落body失效，FunConfirmDialog共享恢复所有权最小修正及2项测试已完成，9文件92项、TypeScript/构建通过 | 修正后原生已验：取消确认焦点回名称输入，第二次Escape重开确认，确认内Escape保留并聚焦草稿，第三次Escape重开；确认放弃后焦点回新建按钮，Return打开空表单，干净Escape直接关闭；关系删除已由后续有界QA验证；嵌套移动、完整分类/多主题矩阵及Windows未验；最新全量另列 |
| tuple前62ca源码全量 | 691文件671通过/20失败；10,185测试10,053通过/131失败/1跳过；退出1，1010.92秒；源码前后哈希一致 | 仍非全绿：73恢复平台守卫、24journal前提、20Windows运行夹具、11Windows路径夹具、1历史配置库存、2性能预算；另6文件收集失败不另计断言 |
| 前次完整快照f146 | 9,982通过、168失败、1跳过；690文件654通过/36失败；退出1，411.66秒 | 非全绿；快照f146beae3e3d948aec41fb6bfe451c8ec34d7bab早于窗口缩放反馈及验收合同修复，后续冻结全量另列；两个快照库存不同，不能作为受控性能对照 |
| 验收合同修复与历史材料恢复 | 响应式9文件初跑273/273，新增2项挂载动作后该文件11/11，最终定向库存275未单独整批重跑，后续已纳入冻结全量；侧栏6个改动测试加既有图标套件共7文件串行196/196；从main 50d4109恢复4份真实退役帮助文件至archive并附来源README，清理合同6/6 | 本轮仅测试/分析器/归档，未恢复运行时路径或执行旧帮助文件；分析器最终71通过/4原有Windows夹具失败，12项旧源码失败已修并新增21项检查、Node语法检查通过；6项收集阻断及100k性能6427ms超6000ms未闭合；最新PERF-03诊断6942.5ms，无已测优化，后续冻结全量已执行，结果单列 |
| 批次内卷定位性能修正 | 用batch-local stable-ID卷查找替代每条资源遍历200个卷；保留重复项/顺序、路径、并发与fs检查，不引入跨查询缓存；8个聚焦文件238通过，最终扩展查找10/10；选取8项性能合同通过 | TypeScript初次暴露新增侧栏测试themeId/never类型错误，复用SidebarProps修正且保留相等断言后26/26、tsc退出0；冻结后maxWorkers1全量已结束：10,053通过/131失败/1跳过，详情见最新全量行；性能前9775.3ms/后7171.7ms均超6000ms，未改阶段受主机噪声影响，不能据此宣称已测提速 |
| 历史完整基线 | 9,878通过、130失败、1跳过；681文件中20失败 | 全量未绿；不能归到本轮新UI |
| 首页/主题/作者图 | 首页276、材质70、作者图源码121/构建后22；背景控件99、画布47、通知与空态46项定向通过 | 不等于A/B/D全矩阵或安装包通过 |
| 品牌/图标 | 24个原创小图标与品牌最终聚焦100项及TypeScript通过；原生D主题已显示 | A于08:40 UTC、B于08:45 UTC首页基础原生检查已见既有背景及新小图标；完整对比度/缩放矩阵未验；16张退役图片不等于543项主题资产被替换 |
| 布局/详情 | 124项布局、42项评分换行、44项过期状态守卫分别通过；260px停靠详情原生已见五颗完整大小星星首行、未评价整词次行，无纵向逐字堆叠 | 此前顶部约270px密度缺口已在下列控制区迭代处理；更广主题/缩放仍待验 |
| 详情细化 | SingleImage.resourcePath真实封面、标题/动作及元数据/标签优先、评价后低强调删除、两行路径与128px窄封面；补齐GRV五类动作转发到handleResourceAction；当前6文件83项、TypeScript/构建通过；D260/384px局部原生已见，09:15 UTC“打开图片”成功打开SVG查看器 | 09:17 UTC最终260px原生已验：次要按钮单列完整中文、128px封面、标题/主操作在事实信息前，打开后浏览计数1；CSS层叠14/14及最终构建通过；B260/384px为细化前初版观察，最终完整主题/动作矩阵未验 |
| 顶部控制区密度 | 范围与标签同一可换行行、工具栏不再强制三行；空闲标题保持可访问但不占可见行，活动标题/芯片/清除同一可换行行；Linux D主题1178px首卡顶部约255px（旧1180px约421px）；本阶段3张新QA SVG导入成功3/失败0，260px详情保留；10:42 UTC最终948px空闲、qa标签折叠/展开、选中摘要、清除、384px详情浮层/Escape均已验证 | 同版本A/B资源密度1178px与B260px详情基础原生已见；A124%放大布局已见，精确125%、完整对比度矩阵及Windows尚未验；云端窗口缩放曾间歇出现条纹，不能宣称永久图形修复 |
| Electron窗口缩放反馈 | App.vue最小修正显示换算2^level→1.2^level；21项挂载测试、TypeScript/构建通过；10:54 UTC Linux A主题1178px实际Ctrl+0后12次Ctrl+=显示124%（旧显示230%），重置100%通过，124%放大布局已见 | 精确125%及完整主题/缩放/对比度矩阵未验；与资源卡片缩放100→85是不同设置 |
| 资源缩放 | 首次150单位与Toolbar漏传pageType已修；80项定向及TypeScript通过；08:38 UTC原生：无已存设置时SingleImage默认100；实际键盘调整滑条为85、Tab、正常退出重启后仍85，3条SVG保留 | 其他资源类型及完整缩放矩阵待验 |
| 密度定向与环境 | 初期两批95项；最终活动态43项和密度5项、TypeScript/构建分别通过，不累加；撤回外部--no-xshm诊断后普通重启恢复，1198→958→948重复调整可用 | 早期948px条纹及GTK MIT-SHM BadAccess启动失败保留为环境异常，不宣称永久修复；未改应用/安全设置，详见发布状态 |
| 集成邻接 | 18文件220通过/1历史归档缺失；33文件757通过/3失败；其中HomeTypeChips旧断言修复后35项通过 | 另2项Linux上的Windows路径夹具失败未消除；最新f146全量另行记录，不能用本行局部重跑替代 |
| Linux本批原生 | 1180px品牌/侧栏；D背景显式选择并重启保留、首页画布透出；3条原创SVG导入/重启/封面/收藏与最近；通知无位移；950px左右浮层/关闭与Escape；800px首页导航自动隐藏 | 仅上述样本成立，其他模块/主题/打包及更广缩放矩阵仍按各行记录 |
| Windows原生 | 主任务08:12检查仍离线 | 无新增原生证据，无授权连接动作；Linux mock不替代Windows |
| 提交/发布 | 上一阶段源码31931fbd42253538df2f556cbda4bce8e551c7cb于09:05 UTC推送并核对远端；详情阶段基线9b6bc4f；最新已发布缩放阶段f40413f49a1b9f320b02fcbe602518e4f326a2d1；合同修复已发布601c17212d4a3d96b6437dcb6603fda4e2e6d173且远端核对通过、该头check-runs为0；卷查找性能阶段已发布62ca9bc3083fca4de9c775169fda3e0737e6910b并远端核对、check-runs为0；tuple阶段22c8cdb；分类/侧栏9路径阶段d71d148f81a840741e23c8aa54e1ab49cfa146b1于13:26 UTC远端核对且check-runs为0；默认文案6路径阶段2a8999aad0885e9cfaac1aea8b26416caea0ebcd于14:39 UTC核对；分类卡7路径阶段118756ce08184711071a0f4f1033627f2e2b9fc8于16:11 UTC远端核对，check-runs为0；证据更新9638a457a94bc9a7e363f175820f5f896210469c于16:31 UTC远端核对、check-runs为0；此前已发布基线9e8b671ba03f10e3eb253917c16f677d53b0044c，树67f653a2fdf7ee8f6b6fb3fb38303ad650f39836，前一基线d13db31e829ba01e410bfc9885ebe2fb535134e2；工作区细化后续已随00fa55fe发布并核对16条路径；后续修正发布以顶部最新快照为准 | 本批为开发分支源码更新，推送状态以远端分支为准；旧Linux tar.gz不等于本批新包验收；旧AppImage失败属历史；当前提取AppRun启动通过，挂载FUSE与完整包验收仍未闭合 |


## 已有实现边界（原文保留，勿重复开发）

以下是历史快照中的实现与归属原文；测试计数、待验措辞及阶段状态保留其原日期含义，最新验证以顶部为准。完整上下文见[development-status历史记录](development-status-history.md)。

- `GlobalAudioPlayer.vue`/`MediaCard.vue`去除进度/音量width插值；`DetailPanel.vue`移除可选hover位移、仅保留颜色过渡；`SettingInput.vue`/`SettingSelect.vue`采用即时主题色outline焦点。五组件template/script字节不变，必要滑块定位transform、事件、数值、播放/写入owner不变，不新建接口

- `GenericResourceView.vue`只修正既有context close的scoped CSS：复用语义令牌、圆角、`max(2.75rem, 44px)`目标、hover及可见焦点，无立即状态过渡动画；不改template、本地化名称、共享图标、事件/payload或overlay/dock与焦点owner。A/B/D/dark计算样式及既有可见overlay合同普通/shuffle各2文件18项通过（seed20261015），未改默认超时；冷SFC准备移至beforeAll，每次mount仍resetModules并创建独立IPC/Pinia/router。15秒诊断运行不作为验收，初始冷态/解析失败日志保留。收据`../../../evidence/grv-context-close-next/receipt.md`

- `HomeRecentStrip.vue`在展示边界统一编码封面源；原推荐工具实现提取至`localCoverUrl.ts`，`recommendationCoverUrl.ts`保留同函数兼容导出。原始路径编码#/%/空格等文件名字符，已有http/https/data/file URL保持原字节；既有协议/UNC/畸形Unicode拒绝边界不变。失败态按资源身份及源关联，换源/移除后清理，忽略旧DOM延迟error；不修改metadata优先级、SingleImage schema、Favorites、布局或IPC/安全守卫，不授予文件访问权限

- deferred display tags生产优化**已拒绝并逐字恢复76429fb基线**。六次普通ABBAAB中位5767.6→5213.2ms的9.6%差异未在最终诊断复现（基线5123.0ms、候选6341.9ms并触发原6000ms失败）；未改阶段也有较大波动，不证明候选因果回归或稳定提速。原内存门禁152.2/152.1MB均通过，但采样在availability入口、早于display tags分配，不能证明该优化节省内存。仅保留独立8项行为合同，恢复基线后普通/shuffle各8项通过（seed76429），本轮聚合中通过，发布仍待核对。证据`../../../evidence/recommendation-deferred-display-tags-experiment/RESULT.md`；无新增性能重试或预算放宽

- Teleport两文件测试已修复并加强真实body弹层/实际context排版、取消不改store/刷新及确认恰一次owner链；扩展普通/shuffle各7文件79项通过（seed20261015）。第一次扩展的冷态GRV导入触发5秒超时属于测试准备证据：依赖图准备移至beforeAll，每次mount仍resetModules并建立独立真实fixture，feedbackService未mock，原5秒交互预算不变。收据`../../../evidence/recommendation-gallery-next/integration-repair-receipt.md`，保留initial失败日志

- TTL测试独立改为等待pending handler显式就绪再推进过期门禁，普通/shuffle各22项通过（主任务核实）；生产TTL规则未据此改变。测试类型兼容修复采用split/join而非提高target lib，并修正未知类型数组读取；最终全局TypeScript退出0。第二次聚合已验证Teleport与TTL修复通过，剩余失败仅为上述两项性能预算

- `RecommendationSection.vue`图库基底、标题、动作、骨架/空态/错误及确认态改用既有语义令牌，保留网格、间距、尺寸、断点、内容与事件。确认沿`modalFocus.ts`复用焦点/隔离工具，补dialog语义、取消优先焦点、双向Tab、Escape取消、触发器焦点恢复、精确背景恢复与关闭/禁用/卸载/延迟setup清理；取消不清反馈、同tick重复确认仅发一次事件

- 原生先发现嵌套fixed确认受滚动/变换祖先裁切（截图02），再改为body Teleport。生产主题/外观令牌由document.documentElement持有；确认自身data-layout保留context换行/间距，body兄弟区域隔离。确认两动作最小44px并保留focus-visible；确认及清除触发器hover使用可读文本令牌与危险边框，不新建调色板，不把浅红/白字令牌组合直接视为对比度认证

- `RecommendationCard.vue`回退改用共享装饰性AppIcon身份；media group使用resource-view，不替换批准资产或资源payload。`recommendationCoverUrl.ts`编码原始本地文件名，保持已有http/https/data/file URL原字节及既有relative→file:///relative语义；非法UNC authority、未知协议、畸形Unicode失败关闭，cover源变化重置失败态。Windows盘符/UNC字符串用例不等于Windows真实加载通过

- `DetailPanel.vue`只本地化收藏title/可访问名称、关闭名称、缺文件提示及评价标题；沿zh-CN/zh-TW/en/ja四词典复用已有键并增加common.detail两键。资源名、标签、评论、自定义动作文案、布局和持久化归属保持，不把只读drawer观察当成全部可编辑详情验收

- Linux路径owner为`local-resource-path.js`和`availability-resolver.js`：仅Linux枚举明确返回UNSUPPORTED且完全无binding时，允许符合已有本地打开资格的绝对POSIX文件/目录做类型及读权限检查；缺失为missing，权限/I/O等为unknown，均不进入推荐。任何present binding（含false/0/空串等畸形值）、Windows/UNC、相对路径、file URL、NUL路径均不启用fallback；真实枚举错误、抛错和其他平台UNSUPPORTED不启用。无稳定卷身份、无新import/open授权；缺挂载不能区分drive-offline，同路径替换不能按卷身份识别

- reviewer发现并闭合六处handoff边界：`recommendation-service.js`和`global-search-service.js`各三处`|| null`改为`?? null`，让畸形falsy binding传至严格拒绝逻辑。真实SQLite/文件系统回归覆盖资源、文件夹、媒体组及同步search过滤；不新增查询/写库owner。Linux语义限制另见[Linux存储](linux-storage.md#local-resource-availability-on-linux)

- raw tuple优化试验已撤回：ABBAAB基线中位5263.3ms、候选5273.6ms（+0.20%），无有意义总耗时收益；只保留`recommendation-resource-row-materialization.spec.ts`行为回归，不要求内部row形状。生产优化恢复后才继续Linux修复。8次定向PERF-03通过不闭合旧聚合失败、不证明提速；完整报告`../../../evidence/recommendation-resource-tuples-experiment/REPORT.md`

- 本轮沿现有资源编辑弹窗修正视口边界、底部动作和标签区，沿共享`FunSelectSlot`修正裁切祖先内上下放置、可用高度及菜单内部键盘滚动。modal定向普通129项/shuffle129项、select定向普通48项/shuffle48项通过；各批范围不相加为全量。全局TypeScript退出0，新鲜Vite构建退出0，入口`main-mQMw4_Vp.js`；2,763份新鲜同步运行时文件匹配

- 共享select改为44px主题化控件，保留键盘、ARIA、Escape及真实值语义，聚焦普通117项与shuffle117项通过。原创源码生成界面提示音并退役3个旧MP3，聚焦42项通过；中性引擎fallback后旧default.png源/包payload退役，聚焦11项通过。各批不是全量成绩，不相加

- 原创提示音已有源码/包及自动测试证据，但尚未建立听觉试听结论；下拉GUI验证不等于真实截图/成就流程的端到端声音捕获证据。A/B/D素材身份、具名引擎标记及用户静音语义保持；来源/许可未核实的其他素材不因此获得认证

- 该portable选择有意未运行6个历史缺失材料收集文件及5个整文件Windows组；混合套件26项跳过包含此前1项。Windows真实原生仍NOT RUN；这些未运行/跳过不是通过，也不能把portable结果称为无排除完整套件。主任务已核对冻结portable运行前后源码清单完全一致；此一致性不包含后续navigation测试准备修正

- Linux原生A/B/D实际Add Game菜单已确认CryEngine/Source Engine使用中性软件图形，Unity/Unreal/Godot具名标记保持；A主题实际选择CryEngine生效并关闭菜单，随后取消合成QA草稿，未运行exe、未保存资源。4张JPEG与`../../../evidence/portable-next-batch/native/native-report.md`为有界证据，非Windows或完整状态矩阵

- Archive、Images、Novels、Pet、Updates五面板四语言正文及控件已沿既有A/B/D令牌统一。Archive局部50项、媒体面板63项、服务面板29项通过，各批可能重叠，不累计为全量成绩；根任务串行TypeScript退出0、生产构建退出0（15.11秒，`main-BpjI3yu3.js`），2,758份运行时文件哈希一致

- 英文Archive计数与保存反馈单复数已针对0/1/2修正，仅更新`en/settings.json`及Archive locale设计测试，定向28/28通过；20:30最终原生A主题英文界面已确认`1 password`，截图`19-a-archive-final-singular.jpg`。D主题滑块拇指对比度仍需共享控件复核。令牌计算的按钮对比度不等于原生像素认证；代表性截图不能关闭读屏、完整状态/缩放/主题矩阵或最终设计认可

- 新增失败为`round4c-shell`冷态SettingsView动态导入触发原5000ms测试超时；现仅调整fixture准备阶段，保留全部12用例及71行断言，普通12/12及shuffle种子4214的12/12均通过，没有提高超时、跳过用例或改变生产代码。证据：`../../../evidence/settings-visual-native-20261014/round4c-setup-report.md`。19:44 owner快照10,395通过/134失败/1跳过保留为历史；最后实际完整成绩仍为本轮10,502通过/125失败/1跳过，后续fixture修正仅有定向证据，不能推算新全量

- 私有构建自动下载/安装及公开feed仍禁用，发布链接保持预期`sukeyase/resourcemanage/releases/latest`。技能上传取消后暂停、旧95/187记录保留；不宣称远端技能安装完成、正式新包或主分支合并

- 全量新增9项为canonical preload语义合同消费者拒绝四个新回调专属disposer。现仅修改独立`scripts/preload-semantic-contract.json`四行清理预期及`src/tests/round23-canonical-preload-semantic-contract.spec.ts`，新增40个受控反例；四个受影响套件73项与既有运行时preload 75项，共5文件148项通过，9项新语义失败均在定向重放解决。解析器、harness及生产实现未改；继续拒绝错误channel/callback/disposer、removeAllListeners和提前IPC。证据见`../../../evidence/service-settings-exit/canonical-preload-repair.md`

- 五个剩余面板Archive、Images、Novels、Pet、Updates现均已实现显式退出owner；SettingsView采用12-owner显式映射，preload更新订阅返回回调专属disposer。没有给未知owner返回成功，也没有增加重复最终设置写入器

- 原生范围不包含待完成IPC、文件对话框中断、失败注入、abort/retry或监听器隔离；这些是聚焦自动测试范围。Pet未启用美术，Updates未检查/下载/安装更新或打开发布页。五面板英文壳下仍有中文硬编码，Archive配色/嵌套留白/输入标签缺口仍待单独视觉与本地化批次，不把生命周期修正写成视觉认可

- 上次快照的新失败中20项属于共享可信VNode图标消费者/源码合同迁移，另1项50k性能为3069.3ms超3000ms，1项文件夹菜单为原5000ms超时。图标合同后续3文件124项及TypeScript通过，保留图形、键值、尺寸、安全与失败注入要求；这只是对应范围的修正，不是全量或原生视觉验收

- 文件夹菜单将不变依赖的动态导入移至模块收集阶段，真实挂载/菜单/载荷断言及原5000ms限制保留；2文件13项通过，交互144.4ms，收集5.95秒。未改生产逻辑，也未放宽超时

- 分类可信图标ID校验修正：5文件145项及TypeScript通过；只对精确注册ID豁免旧16码点文本上限，保留自定义文本限制。修复构建 `main-WfLw0pws.js` 的2,744运行时文件已核对；原生打开既有单图分类无错误提示、实际保存成功，截图16–17

- 个性化标签/控件重叠与旧占位示例已局部修正，5文件27项及TypeScript通过；同一修复构建的英文1178宽窗与800窄窗原生无重叠，截图18–19。General原布局不变；并非四语言/全部缩放矩阵通过

- 旧构建Personalization退出出现 `EXIT_PREPARE_FAILED`（截图20），18:52切回General正常退出仅为当时临时路径。现已完成真实owner、image picker已接纳工作屏障与最终草稿发布；Personalization局部34项及Audio/Video/Websites基本面板18项通过，范围重叠不相加；最终TypeScript通过

- Personalization标题保持焦点、未blur即退出，重启后标题仍在，随后经UI恢复默认；Video切换到系统默认播放模式、观察结果并恢复原应用内模式后退出。四面板原生证据不覆盖文件对话框中断或注入保存失败；Audio英文界面仍有中文占位说明，翻译清理未完成。当时未实现的五面板现由上列新批次补齐；此处四面板历史原生证据不替代新批次验收

- 媒体组门控、音频可访问性、推荐卡主题令牌与缩放标记动效：8条实现/测试路径、17文件230项通过；分类原生按钮、无名图标语义与more资产：14条路径、10文件233项通过。各批重叠，不相加

- 首轮发现的既有音频首次播放失败及裁切已代码修复，6文件72项与TypeScript通过；10种分类共享图形已接入，7文件251项及4文件98项通过（重叠），50个既有SVG由同一源生成。两批新改动原生验收仍待补，不用旧截图代替

## 历史modal/select接口归属与后续边界（22:18 UTC）

| 已有owner | 本轮责任与保持不变的接口 | 验证边界 |
| --- | --- | --- |
| `ResourcesEditDialog.vue` | 拥有弹窗视口内布局、滚动正文、底部动作和窄窗单列退化；保留原草稿、提交/取消、焦点与退出协议，不新增写库或设置owner | modal普通/shuffle各129项；A/D800×600最终样本及早期A800×814/放大退化；不是完整模态故障矩阵 |
| `ResourceMetadataForm.vue` / `TagSelectionPanel.vue` | 拥有既有表单工具动作层次、禁用表现和标签区自适应；沿原事件交付值，不复制资源或标签持久化状态 | B/D工具动作与标签/页脚有界观察；长标签、全部资源类型/语言与读屏仍需补验 |
| `FunSelectSlot.vue` | 保持`modelValue`、`update:modelValue`、`change`和值身份；组件自己计算视口及裁切祖先交集、上下放置及高度，不把几何转交资源表单。选项键盘滚动只改菜单scrollTop；resize/祖先scroll重算，空间不足关闭 | select普通/shuffle各48项；最终A/D上下放置与A End/Home/Enter有界原生通过 |
| select与modal的事件/清理边界 | 展开时Escape只关闭菜单并阻止向外传播；菜单关闭后再Escape由原弹窗取消owner处理。Tab、外部点击和focusout关闭沿已有语义；卸载精确移除click/resize/capture-scroll监听并清typeahead计时器 | 不复制全局键盘/弹窗状态，不使用scrollIntoView移动外层表单，不新增通用弹窗服务；既有设置12-owner退出映射不变 |

## 设置接口归属与历史验收边界（19:41 UTC）

退出协议统一沿用 `prepareExit(attemptId)` / `abortExit(attemptId)` / `commitExit(attemptId)`。SettingsView拥有活动owner捕获、导航锁、已接纳工作排空、最终设置快照保存与提交；面板拥有本地草稿及原生异步操作。禁止另造设置写入器或给未知owner返回成功。

| 面板 / 现有实现 | 接口责任与下一步 | 当前证据 / 边界 |
| --- | --- | --- |
| PersonalizationSettings / SettingFilePicker | blur前发布标题/副标题草稿；image选择纳入既有picker屏障，等待已接纳结果；失败保留草稿并允许abort/retry | 真实owner已接线，局部34项与TypeScript通过；最新组合构建及原生未blur草稿退出/重启持久化通过；原生文件对话框中断及失败注入待验 |
| AudioSettings / WebsiteSettings | 各自显式惰性owner，带attempt、存活、abort语义；由父级保存最终设置 | 显式owner已实现，基本三面板局部18项通过（与Personalization批重叠）；Audio及Websites真实Ctrl+Q正常退出通过；Audio英文界面中文占位仍待清理 |
| VideoSettings | 冻结select及方法入口；即时更新仍交给父级保存 | 显式owner与冻结入口已实现，纳入上述18项；原生切换并恢复播放模式、Ctrl+Q正常退出通过；未启动外部播放器，仍由父级持久化 |
| ImageSettings / NovelSettings | 冻结控件与验证按钮；排空已接纳的完整save→reload→反馈流程，处理失败及失效回调 | 真实owner与完整save→reload→反馈排空已实现，2文件29项通过；两面板普通原生退出通过，待完成链及失败注入为自动测试证据 |
| ArchiveSettings | 独立密码草稿/文件owner，捕获未blur输入、空列表写入、排空load/save/open；保留失败草稿并协调卸载保存 | 修订安全草稿、初次加载守卫与跨实例串行写入已实现；6文件52项通过；原生未blur/空列表/导航持久化通过；导航后台写失败仍无法在已卸载面板交互恢复 |
| PetSettings | 跟踪可见性查询/切换IPC及状态回滚，冻结新操作并屏蔽失效回复 | 真实owner与顺序查询/切换已实现，纳入服务面板18项；普通原生退出通过，未启用宠物美术；原生窗口状态不伪装成父级设置 |
| UpdateSettings | 跟踪check/open工作，按订阅精确清理事件与计时器；保留私有构建禁止上游更新策略 | 真实owner、计时器与回调专属清理已实现，纳入服务面板18项；普通原生退出通过，未发起更新；私有构建自动下载/安装及公开feed仍禁用 |

这五面板现已实现并有普通Linux退出证据，SettingsView显式解析12类owner；拒绝未知/缺失owner的安全覆盖保持。待完成链、过期attempt、重复prepare/commit、abort/retry与父级保存失败由自动测试覆盖，不宣称全部原生故障矩阵完成。Archive普通导航保留非阻塞best-effort写入，失败后的交互重试保证属于终端退出边界；五面板四语言正文、A/B/D视觉与窄窗矩阵仍待单独验收。

## 历史快照链接（兼容既有引用）

<a id="历史状态快照2026-10-15-0032-utc控件动效与焦点细化"></a>
- [历史状态快照（2026-10-15 00:32 UTC：控件动效与焦点细化）](development-status-history.md#历史状态快照2026-10-15-0032-utc控件动效与焦点细化)
<a id="历史状态快照2026-10-15-0004-utc详情关闭与最近浏览封面"></a>
- [历史状态快照（2026-10-15 00:04 UTC：详情关闭与最近浏览封面）](development-status-history.md#历史状态快照2026-10-15-0004-utc详情关闭与最近浏览封面)
<a id="历史状态快照2026-10-14-2319-utc推荐图库与linux本地可用性"></a>
- [历史状态快照（2026-10-14 23:19 UTC：推荐图库与Linux本地可用性）](development-status-history.md#历史状态快照2026-10-14-2319-utc推荐图库与linux本地可用性)
<a id="历史modalselect状态快照2026-10-14-2218-utc"></a>
- [历史modal/select状态快照（2026-10-14 22:18 UTC）](development-status-history.md#历史modalselect状态快照2026-10-14-2218-utc)
<a id="历史下一批设计路线图2218-utc当时五项均待实现"></a>
- [历史下一批设计路线图（22:18 UTC当时五项均待实现）](development-status-history.md#历史下一批设计路线图2218-utc当时五项均待实现)
<a id="历史共享控件与提示音快照2026-10-14-2124-utc"></a>
- [历史共享控件与提示音快照（2026-10-14 21:24 UTC）](development-status-history.md#历史共享控件与提示音快照2026-10-14-2124-utc)
<a id="历史portable与引擎快照2026-10-14-2058-utc"></a>
- [历史portable与引擎快照（2026-10-14 20:58 UTC）](development-status-history.md#历史portable与引擎快照2026-10-14-2058-utc)
<a id="历史ui快照2026-10-14-2030-utc"></a>
- [历史UI快照（2026-10-14 20:30 UTC）](development-status-history.md#历史ui快照2026-10-14-2030-utc)
<a id="历史owner与合同快照2026-10-14-1947-utc"></a>
- [历史owner与合同快照（2026-10-14 19:47 UTC）](development-status-history.md#历史owner与合同快照2026-10-14-1947-utc)
<a id="历史状态快照2026-10-14-1817-utc"></a>
- [历史状态快照（2026-10-14 18:17 UTC）](development-status-history.md#历史状态快照2026-10-14-1817-utc)
<a id="当前modalselect接口归属与后续边界2218-utc"></a>
- [既有modal/select归属](#历史modalselect接口归属与后续边界2218-utc)
