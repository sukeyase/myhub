# 现有接口登记表（开发复用入口）

> **最新状态：2026-10-17（UTC+08）暂停开发。** 当前源码作为 WIP 存档，等待用户明确恢复。工具栏与 Recent 增量已实现但验收边界不同；最新两列调整仅聚焦测试通过，完整运行中断。整栏玻璃/字号设计被用户否定，相关视觉项重新开放，未完成组件重构；退出崩溃及 Windows 验收仍未解决。详见[暂停交接与验证状态](development-pause-handoff-2026-10-17.md)；该记录优先于下方历史结论。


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

## 2026-10-16 外观提交通知契约（本地实现，待后续门禁）

- `electron/ipc/appearance-commit-events.js`复用settings保存owner；提交成功且appearance变化后，仅向其他存活、受信任main/folder窗口发送无payload的`appearance-committed`。不发送设置内容或文件路径，通知失败不回滚已成功提交
- 两份main preload提供`onAppearanceCommitted(callback)`并返回取消订阅函数；`useAppearance.ts`沿既有外观加载/应用边界接收失效通知，不新增归属或资源写入接口。AppearanceManager维护init/dispose订阅及初始化排队，使用sqliteGetSettings绕过缓存读取并按已知theme IDs验证；共享applyAppearance/applyBackground使未决读取失效，保护本地预览/reset
- 此前225项聚焦测试及TypeScript退出0；审查发现直接reset入口保护缺口后已补回归，最终九spec/226项与TypeScript退出0，独立四spec/118项通过，构建、实时子窗切换原生、新全量及包验收待结果。此前仅启动材质呈现已验，run-J2u9N1P9退出139保留，不作clean-exit声明；已发布基线d87a66e未变


## 2026-10-16 文件夹归属/窗口边界更新（验证通过，待发布）

- 复用`useResourceFolders.ts`的`folderAssign({resourceId,resourceType,folderId,sourceOpId})`及既有写入owner；传递primitive身份，成功后由`useResourceFolderActions.ts`更新局部归属，不以显示标签替代DB父关系。picker/editor交接取消返回、创建后刷新，不隐式导入或归属
- 树、编辑遮罩、父级标签和独立窗口仍沿既有owner；main-BgB6 Linux已验三层导航/祖先返回、返回页面根节点关闭子窗并聚焦主窗、Ctrl+Q关闭全部窗口但第二次重启进程退出139（见顶部更正）；qaimage2归属Leaf写库/重启保持
- 广域269文件4,054项通过/5跳过，TypeScript/Vite通过；最终portable767/767文件、11,459通过/26跳过/0失败，562.31秒退出0，TypeScript退出0，2,916文件闭包稳定；收据`../../../evidence/folder-ux-integration/portable-final-summary.json`，当前发布基线6ee9834。失败/重试/stale保护仅自动测试，主窗关闭保留冲突、搜索64层及Windows未完成原生验收。证据`../../../evidence/folder-repair-native-20261016/`及`../../../evidence/folder-assignment-native-20261016/`；来源DB六类业务表与此前备份相等、20夹具文件不变，但整体hash不同，不作字节不变声明。提取包main-BgB6已验已有Leaf成员1、独立窗口三层面包屑/图片，以及子窗聚焦Ctrl+Q关闭双窗退出0；仅读取/生命周期，未验包内新归属或故障注入。截图`../../../package-folder-final/evidence/package-leaf-with-image.jpg`


> 依据当前工作树源码静态核对，日期：2026-10-15。本文登记已经存在的实现，不代表本次执行过测试、启动过 Electron、验证过 Windows 原生能力或调用过 HTTP 服务。源码、类型声明与运行结果有差异时，以 handler 校验和对应测试为准，并补充契约测试；不要复制出第二套实现。

快速查阅：[模块状态](development-status.md) · [完整历史验证](interface-registry-history.md)。

**16:39当前illustrated迭代，最终全量/发布待结果**：已采用约76–80%卡片视觉槽容纳生成图片，点击图片直接进入资源；图片使用contain，实际绘制面积随原图宽高比变化，不保证80%非透明像素。minimal不变；A/B原人物插画完整放入大槽，保留原不透明背景，不伪称抠图。当前main-CardVNWx的TypeScript/Vite及聚焦319项（14文件）通过；本迭代全量750文件通过、11,162测试通过/26跳过，576.38秒，2,876文件稳定；此前minimal版750文件/11,160通过仅为旧基线。

Linux原生已验D昼夜大图、800×600双列，鼠标点击图片/Tab+Enter/ShiftTab+Space均进入SingleImage资源，标签选择打开inspector，角落更多菜单打开不导航且Escape关闭；A/B白天原人物完整显示。证据`../../../evidence/illustrated-entry-20261015/`：d-day-image-entry.jpg、d-night-image-entry.jpg、d-day-image-entry-800.jpg、a-day-image-entry.jpg、b-day-image-entry.jpg，D昼夜截图16:35交付。新迭代未发布，Windows及未列明矩阵未验；此前小图方案及截图仅作沿革。

**17:03最终放大迭代，功能分支发布已核对**：main-DWHVmUFP经CSS调整放大实际主体、压缩caption，无新资产；图片槽约在182px卡片占80%、294px卡片占88%（caption有36px下限），不声称各尺寸普遍90%。聚焦319项/14文件与TypeScript/Vite通过。Linux原生D昼夜1180×812及白天800×600双列已验；SingleImage/novel/game/video绘制边缘完整，昼夜截图16:49交付。证据`../../../evidence/illustrated-dominance-20261015/`内d-day-dominant.jpg、d-night-dominant.jpg、d-day-dominant-800.jpg、d-night-novel-edge-check.jpg、d-night-game-video.jpg及native-verification.txt。最终全量750/750文件通过，11,162测试通过/26跳过/0失败（11,188总数），586.33秒、退出0；2,876文件稳定，聚焦319/319与tsc/Vite退出0。收据`../../../evidence/illustrated-dominance-20261015/portable-summary.json`对应当前main-DWHVmUFP。runtime提交`45ac1ede6c6f4d3e0acf303039aee25692fd42d1`（父ab75067、树`6adb33cb4da2ff84cac35bec3fcc10888e625d74`）已核对功能分支HEAD；20项payload匹配、2,222基线文件保留，共2,242项、零删除。该精确提交workflow/check均0、statuses为空，仅有本地验证证据；main未动、非正式发行。本次文档为发布后状态补记，不代表新一轮runtime验证；下面576.38秒等结果为此前迭代，不替代本次收据。

**17:37自适应/拖拽功能分支发布已核对**：用户要求分类自适应列数、系统卡片拖拽定位并重启保持，以及仅恢复布局顺序。网格改为auto-fill目标16rem，内部≥376px可两列，足够宽时三/四/更多列；沿用应用全局缩放，不新增分类专用缩放滑条。系统拖拽拟由44px grip、排队reorder/session及resetSystemOrder操作负责，main/renderer共用`shared/system-category-order.json`；仅置换根系统分类槽，保留自定义子树/元数据。初次集成6项旧合同失败及teardown未处理错误已修正，重跑15文件415项通过、TypeScript/Vite退出0；最终全量750/750文件通过，11,185测试通过/26跳过/0失败（11,211总数），577.16秒、退出0；2,877份runtime及harness前后一致，含新增共享JSON。聚焦415/415、TypeScript/Vite退出0，当前main-Cr34n7e4；收据`../../../evidence/category-layout-drag-20261015/portable-summary.json`。最终main-Cr34n7e4云端Linux合成数据原生已验：真实grip将图片拖至网站之后、不导航，重启保持网站在图片之前；恢复默认顺序games/software/...，Alt+Up/Down移动及反向操作保持同卡片，名称/资源计数保留，改序后点图片仍打开SingleImage并加载3夹具。宽内容100%三列、Ctrl-minus至83%四列、Ctrl+0重置已验，截图three-columns-final.jpg/four-columns-final.jpg于17:22交付，证据`../../../evidence/category-layout-drag-20261015/`含before/after及restart-order-persisted。main/shared JSON同步后原生启动成功、打包glob源码已核对，但没有新发行包验收；Windows仍未验。runtime提交`f3e52a0037711fa10f78a3bae7e3271d613ad97a`（父d58cdea、树`d7f56b77fc8a9be677a177c75f594e07523d382e`）已核对功能分支HEAD；20项payload匹配、2,223文件保留，共2,243项、零删除，main未动。精确提交workflow/check均0、statuses为空，不称远端CI通过。本次为发布后文档补记，不代表新runtime验证或正式发行。

**2026-10-16 08:06当前门禁**：最终结果通知门禁TypeScript退出0；portable762/762文件通过，11,404测试通过/26跳过/0失败（11,430总数），576.68秒退出0，2,910文件稳定；广域45文件783项通过。收据`../../../evidence/restore-outcome-integration/portable-final-summary.json`；当前发布基线a46f，本增量待发布。原生/包仍限定成功恢复后的显示、通知持续/手动关闭/不重复及退出；rollback未作原生验收，生产/default/Windows仍禁用。

**2026-10-16 09:08 media-group本地验证通过，待发布**：main-aO8q已作Linux标准跨页组原生检查：显示真实成员名/组主成员回退，跨页成员可用；封面进入正确SingleImage并返回主Novel，显式详情动作打开已关闭侧栏；创建窗口真实名称及全局遮罩完整。第二组创建、退出0/重启后2组5成员保持；导出核对9资源、20夹具文件及来源QA库不变，integrity=ok。证据`../../../evidence/media-group-repair-native/`。广域95文件/1,542项、定向222、独立34及59项分别通过，不相加为全量；最终TypeScript退出0；portable764/764文件通过，11,422测试通过/26跳过/0失败（11,448总数），562.15秒退出0，2,913份source/runtime/harness/tests稳定。最后仅修非法category夹具，相关31项及独立4项通过；广域95文件1,542项保留为独立范围。收据`../../../evidence/media-group-integration/portable-final-summary.json`；实际提取包main-aO8q已验2组卡片名称/5成员保留、显式打开详情、封面路由到正确SingleImage的D详情、退出0。截图`../../../package-media-group-final/evidence/package-two-groups.jpg`及package-cover-route.jpg；仅已有标准跨页组smoke，未验新包创建或自定义分类原生。自定义分类仅自动测试，Windows未验；发布基线422a，本轮未发布。

接口责任：沿既有media-group身份/成员关系与页面路由owner解析名称、主成员及跨页资源；显式打开详情不再受已保存关闭偏好阻挡。创建确认仍由原写库owner完成，overlay仅展示层修正，不重建组存储或跨页资源状态。

**2026-10-16 09:30旧宠物桥本地验证通过，待发布**：两份main preload（electron/preload.js、public/preload.js）及语义manifest移除无handler/consumer的getPetGamesData/get-pet-games-data；增加负向断言，旧精确key计数夹具仅按263→262、排除11项后的252→251更新，保留精确语义校验。聚焦149项、广域14文件224项、TypeScript/Vite通过，最终portable764/764文件通过，11,424测试通过/26跳过/0失败（11,450总数），566.45秒、2,913文件稳定；TypeScript/Vite退出0。收据`../../../evidence/obsolete-pet-bridge/portable-summary.json`。实际包ASAR两份main preload不再暴露旧桥，隔离pet preload逐字节不变、7 API保留；提取包普通资源启动/退出0已验，截图`../../../package-pet-bridge-final/evidence/package-resource-startup.jpg`。这不是pet窗口UI验收，不改变其他宠物API或activityEnabled=false；未发布，基线a7910bd。另在独立副本验既有文件夹原生链，不代表新runtime改动。

宠物隔离接口仍由`electron/preload/pet-preload.js`和`electron/window/pet-window.js`的PET_ONLY_ROLES守卫拥有，类型在`src/global.d.ts`；现有earnings消费者不变。本次只缩小main桥，不添加跨窗口通用能力。

## 恢复结果通知合同（2026-10-16 07:44，未发布）

既有notification host在readiness后消费restored/rolledback，双request ID ack独立关联；订阅/查询竞态、ack重试有覆盖，既有ack不重置。两类通知持续到手动关闭，普通重启不重复已确认结果。main-D91VGN2l原生成功路径及主机身份/完整性通过；rollback仅自动测试，最终包已有界验证已恢复profile显示/不重复/退出0，最终全量待结果；未做包UI新恢复或原生rollback，仅合成profile，生产/default/Windows不启用。

## 当前恢复集成边界（2026-10-16 06:44，未发布）

- 显式摘要详情动作交付现有确认/取消owner；取消不得更改原库，确认采用started收据与committed会话request关联，不用自动弹窗消失推断成功
- 当前仅合成profile门禁接入UI/冷启动链；生产/default/Windows恢复仍禁用，不扩展通用IPC或生产授权
- main-BzzYBaQ-原生确认退出0并自动重启，主机导出验证live/snapshot及original-retained/rollback身份和完整性；后续普通重启已见快照资源、resumed:true与匹配request的main-renderer-ready，Ctrl+Q实际退出0；最终760/760文件、11,352通过/26跳过、569.84秒及TypeScript通过，2,906文件稳定；独立39/39及专用engine30/startup21/bootstrap12收据保留，尚未发布，无重启后成功toast。证据见[当前开发状态](development-status.md)，HEAD仍93034f

## 当前阅读器接口补充（2026-10-16，待发布）

| 合同 | 现有owner与本批边界 |
| --- | --- |
| TXT会话/操作 | Electron真实frameTreeNodeId归属、默认绑定、初始化fingerprint与唯一session/operation ID；保留来源/资源隔离及metadata/state校验，不以缺省值绕过隔离 |
| 精确恢复 | 可选`resumeAnchorId`沿`src/types/textReading.ts`、`src/global.d.ts`与`electron/ipc/text-handlers.js`合同传递；`useTextReading.ts`/`useReadingProgressSaver.ts`消费，`reading-state-repository.js`保存，绑定资源身份，不跨书复用；保存数据JSON克隆，关闭等待既有持久化完成，非另建阅读进度库 |
| PDF / EPUB | PDF邻页布局完成后恢复viewport；EPUB CFI沿既有Novel JSON/saveData持久化；复用现有资源/保存owner |
| 恢复文件 | POSIX adapter/coordinator仅内部实现；UI/bootstrap仍禁用，不新增用户可执行恢复入口 |

main-DYil60IT类型/构建通过，当前TXT原生精确行与退出/重启已有界验证；最终755/755文件、11,304通过/26跳过、542.15秒及TypeScript通过；2,885份runtime/test/harness稳定，12项旧VM allowlist问题仅以两份批准夹具修正；最终tar已同版验证四阅读器及退出/SQLite，范围见当前状态。此前PDF/EPUB原生与本次包证据严格区分，详见[当前开发状态](development-status.md)。

## 当前在制（2026-10-15 16:01 UTC：分类图标主次与主题昼夜色）

- 最新要求以图标为主、名称为辅：分类居中52px glyph/80px视觉槽，名称次要，说明保留可访问语义但不常驻显示，元信息/动作弱化；illustrated模式保留。正在恢复内部宽度≥380px时双列，不改外层导航/框架
- 白天浅色、夜间深色均沿各自主题色相；共用棕色夜间底改为A深海蓝、B鼠尾草森林、D午夜蓝紫，不生成新配色插画
- 当前聚焦分类114项、配色34项通过；当前`main-CdY9h3e0`云端Linux Electron已检查1180×812和800×600：A/B/D昼夜玻璃人物、D minimal/illustrated切换、普通夜间隐藏人物并恢复全宽；入口打开SingleImage、更多菜单打开/Escape关闭、图标主体选择显示详情；中英文800px双列及长英文Open resources无裁切。证据`../../../evidence/category-hierarchy-20261015/`，D昼minimal/夜illustrated截图已交付。首轮全量已终态：750文件749通过/1失败，11,158测试通过/2失败/26跳过，614.77秒，2,876文件稳定；两项均为desktop-rebuild/category-entry-presentation.spec.ts旧期待，仅修测试后6项通过，16:16已启动全量重跑。原生构建之后runtime未改；六张A/B/D截图已交付，D普通及800px中英文证据保留。功能分支HEAD仍ab75067，新批未发布，不声称最终全量通过。A页头月亮区域对比度属此前遗留待润色、未全面审计，Windows未验。此为在制草稿，不把聚焦通过称为完整验收或发布；下方f655d6c9等收据仅是此前已验阶段

## 最新状态快照（2026-10-15 14:53 UTC：导入runtime已发布，验收缺口保留）

- 导入runtime提交`f655d6c9d586f23fdd7532e4a1e3271e730d7168`（父e2556b16，树`68093015cdc6327bec0cf2217e02b8320ff09f5d`）已核对功能分支HEAD；10项payload匹配、2,230其他文件保留，共2,240项，main未动、CI workflow/check/status均0。本地全量通过不等于远端CI或项目全部完成；GTK目录空白/候选键盘原生、Windows与完整业务矩阵仍是缺口。本次文档为提交后的状态补记，不自称包含于该runtime提交
- D动态runtime已发布并核对功能分支`e2556b16aa4346ad0d033da715aa6749d20545c4`，树`9d746f380e3a0a2f56123bdeecab8eb97b5dd73f`：25项payload匹配、2,214项保留，共2,239项。main未动，workflow/check/status均0；本地748文件通过不称远端CI通过。收据`../../../evidence/motion-scene-20261015/git-publication-receipt.json`
- 导入阶段验证沿革：修正文本字段Ctrl/Cmd+A误将已排除文件重新全选，66项聚焦通过。首次全量749文件746通过/3失败，11,089测试通过/50失败/26跳过，640.33秒；2,851份runtime稳定，50失败来自旧固定源码摘要期待
- 摘要更新已审查，138通过/13既有Windows专用跳过，精确hash及防篡改守卫保留。GTK选择器空白阻止候选键盘原生验收；取消操作另暴露真实CANCELLED误报扫描错误，不能把空白选择器或该错误说成已原生修好
- 取消修正源码现已冻结：资源/全局入口仅在归属核对后按显式cancelled结果走既有清理；trusted CANCELLED及旧取消干净关闭、只清理一次，不扫描/保存/建组草稿，可重开，真实选择/扫描/容量错误保留。非重复10文件聚焦244通过/13既有Windows专用跳过（含14新增测试）；TypeScript/Vite退出0；最终全量749/749文件，11,179测试11,153通过/26跳过/0失败，600.54秒、退出0，2,851份runtime及harness摘要不变
- 上述导入修改由f655d6c9发布，不属于旧e2556b16；本地全量通过；14:40原生GTK Cancel干净回资源页且无错误、重开导入恢复chooser第1步，截图`../../../evidence/import-shortcut-20261015/native-folder-cancel-fixed.jpg`（先前错误图native-folder-cancel-error.jpg保留）。目录列表空白仍阻止候选Ctrl/Cmd+A原生链，键盘仅有聚焦DOM测试；不是通用GTK修复。D动态的9.23秒原生录屏、1180/800配准和静态回退仍只覆盖下方既有样本，无Windows/Cubism声明

## 前次本地快照（2026-10-15 14:14 UTC：D实验性2.5D接入，全量通过、未发布）

- 新增默认关闭的`characterMotionEnabled`布尔设置，仅D+frosted+已启用theme背景可激活；A/B仍静态，ordinary、用户壁纸、None均不激活。启用时原子替换静态人物场景，关闭恢复静态，避免重复人物；不是Cubism、无眨眼或真实3D
- 主题库存现563项，新增两张RGBA与原型来源逐字节一致。设备本地时间驱动晨/昼/昏/夜；状态转换、reduced-motion及生命周期有单元覆盖，不声称原生逐时段全部验收
- 设置16项、场景聚焦102项通过（其中15项已包含，不重复相加），修正测试.at兼容后TypeScript退出0、最终motion-geometry Vite退出0。新全量748/748文件通过，11,155测试11,129通过/26跳过/0失败，601.37秒、退出0；2,850份runtime前后一致，证据`../../../evidence/character-motion-integration-20261015/`；此前746文件通过属于旧静态/玻璃基线
- Linux原生已验D启用/关闭静态回退、无重复人物、重启保持，以及1180/800右侧可见与头身配准；60帧不同原生画面覆盖9.139秒，编码9.233秒MP4于14:03交付。仅覆盖所述样本，未作Windows/完整生命周期/所有时段原生验收
- 本轮接入尚未发布；上阶段已核对runtime提交ee52689cf0351b75ba9fd0045b75dc45f0da150a仅作历史发布基线，以下旧“未接入生产”描述对应当时隔离原型。新全量已通过，提交收据待补，未合并main/正式发行

## 前次已验快照（2026-10-15 13:45 UTC：玻璃人物/纯色无人物配对，功能分支已核对）

- 按最新选择配对：玻璃模式显示主题人物，ordinary内建主题使用干净纯色底、不显示人物图片；用户自选壁纸保留。卡片由实际外层owner统一白天44%/夜间40%底色与18px局部blur，嵌套内容透明，避免多层叠色；不是整页模糊
- 8张规范分类插画PNG保留；illustrated未匹配类型已改为主题语义CategoryGlyph底板，不再使用亮色SVG资源封面块。minimal/illustrated仍是独立分类展示选择，不改真实资源封面或外层导航布局
- 聚焦39、49、106项分别通过，TypeScript/Vite退出0，当前入口`main-Bw5zeFSe`。D白天/夜间玻璃及夜间ordinary无人物已作Linux原生检查，配对截图13:31交付；本版全量746/746文件通过，11,133测试11,107通过/26跳过/0失败，599.76秒、退出0；最终manifest已闭合：2,842文件不变、零差异，收据portable-summary.json。之前745文件/11,087通过保留为旧基线
- 功能分支runtime提交`ee52689cf0351b75ba9fd0045b75dc45f0da150a`已于13:45 UTC核对远端HEAD；树`edce6e6a5eb552135e90bd95f646014c72acec91`，97项payload匹配、2,136项基线文件保留，共2,233项、无意外变更。该提交workflow/check/status均为0，只有本地全量通过证据，不称GitHub CI通过；main未动、非正式发行。收据`../../../evidence/character-readability-20261015/git-publication-receipt.json`；以下历史待上传记录仅代表当时状态，本次文档后续提交不自称包含于该runtime提交
- Windows原生、新安装包及完整业务矩阵未验；旧缩放条纹原因未定。独立2.5D原型不等于Cubism模型，无眨眼/真实3D；真正Cubism仍需受支持Editor或成品模型。保留以下历史失败与已验范围

## 前次本地快照（2026-10-15 10:49 UTC：人物恢复与分类外观，本地测试通过、未发布）

- A/B已恢复各自规范人物身份的v5背景，D保留v3；资产库存561项，其中分类图8项。分类minimal/illustrated设置对两种卡片生效、独立于玻璃开关，illustrated采用104px插画条；不得混同资源真实封面或强制全页玻璃
- ordinary详情及选中卡片不透明度已修正；侧栏Settings即时导航复用现有保存事务guard（13项测试），caption一致性32项通过。TypeScript/Vite退出0，当前入口`main-D0UANwce`；首轮portable为745文件、6失败文件，11,074测试通过/13失败/26跳过，561.69秒，2,841份runtime稳定；13项失败已诊断为旧图标/default-open inspector期待，焦点返回正确。6测试文件及harness脚本修正后249项聚焦通过，最终重跑745/745文件通过，11,113测试11,087通过/26跳过/0失败，554.79秒、退出0，TypeScript退出0；main-D0UANwce之后未改runtime，最终manifest已核对：TypeScript与重跑期间全部2,841文件不变，runtime/dist匹配main-D0UANwce，收据portable-retry-summary.json，不能用旧11,043通过覆盖此版
- Linux原生B分类minimal普通/玻璃对照已于09:17交付，A资源及D分类对照09:25交付；最终runtime原生已验普通模式选中卡片/详情不透明、快速关闭玻璃→侧栏→重开仍OFF、快速illustrated→侧栏→重开仍illustrated、重启保持illustrated+glass、800px两列；D夜间普通/玻璃对照10:38交付。合成夹具tag索引重建5行、nativeqa标签3项已确认，仅是本地QA数据范围；无Windows原生或完整业务通过声明
- 首个Git blob审批曾解决并生成`af6c79…`；后续GitHub审批10:34已转交、目前待确认，远端分支未更新。09:31–10:34容量中断已告知。功能分支基线仍`29a5702`，新源码检查点（Library `libfile_14c76c6a24cc8191bd80cb894bc5f77a`，22,356,462字节）是进行中备份，早于最新测试修正、不是发行包；未更新为最终发布、未合并main或正式发行
- 待润色：illustrated未匹配类型仍使用原亮色SVG资源封面fallback，无暗色变体且D浅渐变硬编码；规范8张PNG不受影响。下一轮可仅将未匹配fallback换为主题令牌CategoryGlyph底板，当前冻结runtime尚未实施，不声称视觉润色全完成
- 下列08:24/08:22测试与原生结果保留为历史本地快照；用户设计复审仍开放，本地全量通过，最终manifest已核对，待润色项仍开放。图片角色与材质边界见[图片放置计划](image-placement-plan.md)

## 前次本地快照（2026-10-15 08:24 UTC：选择性玻璃与场景分工，设计复审中、未发布）

- 用户08:22新反馈要求A/B/D各有人物、分类密集区恢复局部磨砂与可读性，并重新目视检查；当前设计已重开，尚未获得整体接受。A/B人物身份/资产及共享表面/分类正在审查，允许密集卡片局部选择性模糊，同时避免整页模糊或遮挡人物区域。以下最终测试/原生结果保留为反馈前的本地快照，不覆盖新修改
- 最后已发布基线仍为`29a5702`；当前修改未上传/更新远端引用。GitHub原始审批提示“Allow GitHub to create a Git blob?”自07:37待确认；未合并main、未正式发行
- 常驻页面清楚呈现场景/人物，玻璃限打开的设置/窗口/popover；独立ordinary/frosted与原保存owner保留。六张A/B/D日夜背景各有用途，D旧独立portrait停用，真实封面/空态/图标不混用，见[图片放置计划](image-placement-plan.md)
- 最终`main-DIzjw6dE`构建及`tsc-chip-final`退出0；**最终portable740/740文件通过，11,069测试11,043通过/26跳过/0失败，553.02秒、退出0，2,816份runtime不变**。证据`../../../evidence/glass-redesign-20261015/portable-final-summary.json`；按记录排除6个历史材料及5个Windows原生文件，不替代包或完整业务验收
- 保留本阶段前两轮：首轮740文件739通过/1失败，11,066测试11,039通过/1失败/26跳过，594.12秒；旧D文件名期待以一行修正、14项持久化测试通过。中间重跑740/740文件，11,067测试11,041通过/26跳过，548.50秒、退出0。分别见同目录`portable-summary.json`、`portable-retry-summary.json`；均记录2,816份runtime稳定，不能把中间通过替代后续chips/caption补丁最终运行
- 有界Linux原生已验A/B/D日夜资源/设置、独立切换保持；D资源800px/131%两列、分类人物避让清楚。最终D Home1180×812及800×600在chips/caption修正后人物清楚，适用宽度收藏至少两列，More弹层不裁切；证据`d-home-accepted.jpg`、`d-home-800-accepted.jpg`在上述目录。播放器玻璃浮层及特殊文件名Track2播放到90/90秒已见
- 本受控周期未复现缩放条纹；此前条纹及终端受影响的记录仍未定因，不能声称根因修复。当前没有重新构建安装包或Windows原生验收；下面旧包/旧阶段结果仅对应当时版本。4s/8s性能预算为已授权验收条件调整，不是稳定提速证明
- 隔离`prototypes/character-motion`自定义2.5D增加本机晨/昼/昏/夜及手动覆盖，14项确定性测试和时区重跑通过；浏览器AutoNight→手动Dusk→手动Night→Auto及暂停保持已验。头身/视差动画和6秒录屏已交付，脚部轻微漂浮待完善；未接入生产，无Cubism绑定、眨眼或真实3D。真正Cubism需受支持Windows/macOS上的Editor或提供成品模型

## 上一阶段已验证快照（2026-10-15 04:19 UTC：左侧播放器、独立材质与功能配色）

- 功能分支已于04:13:55正常fast-forward至`0f8b693a8bc8bad53f721f70f9668a47c1b5a22c`，树`99eda184c0cd4dc56519435ee8a1ccc4b262d068`；99条路径及远端已核对，check-runs=0不等于CI通过。收据`../../../evidence/ui-recovered-final/published.json`；未合并主分支、未正式发行，81acf8b/f0f9698仅为恢复检查点
- 播放器40px封面位于左导航设置/用户入口上方；导航隐藏才使用边缘备用入口，相邻浮层按视口约束定位。单一GlobalAudioPlayer引擎仅切展示，AudioSettings保留左侧默认/可选底部，沿原保存/退出owner及重置广播；portal纳入导航焦点圈，空入口不占Tab
- 独立`appearance.surfaceMaterial`选择ordinary/frosted，经`data-surface-material`统一资源/首页/密码本及播放器；缺省兼容A/auto玻璃，显式选择独立于themeId。仅frosted且theme/user背景时清除指定不透明祖先，ordinary、None及拖拽边界保持；不另造资源或主题状态
- 内建功能accent沿primary统一，D夜间为暖中性而非玫红；主/次/选中层级、前景及开关拇指用语义令牌。装饰性A/B/D素材与美术accent保留，四语言键补齐；资源网格流动列宽约380px内部宽度可容两列，更窄单列；窄空详情派生可见性不改桌面手动偏好
- 用户授权50k/100k预算由3s/6s改为4s/8s，是验收条件调整而非提速证明；数据规模、SQL次数、正确性、内存和测试超时不变，旧门禁失败保留。恢复后定向播放器116、材质36、配色33、MediaCard边框11、viewport普通/shuffle各17项通过，范围不相加为全量
- **最新所选portable通过**：735/735文件，11,032测试11,006通过/0失败/26跳过，514.65秒，退出0；2,839份源码及dist前后一致。证据`../../../evidence/ui-recovered-retry/verification-summary.json`；有意排除6个历史材料及5个Windows原生文件，不是无排除完整套件或稳定时延保证
- 恢复后首轮735文件734通过/1失败、11,032测试11,005通过/1失败/26跳过，509.51秒、退出1，2,167份源码一致；唯一typography-last导入顺序失败以main.scss恢复末尾导入修正，15定向项、TypeScript及Vite通过，再执行上述重跑。证据`../../../evidence/ui-recovered-final/verification-summary.json`；最终入口`main-CD5z7fHC.js`
- 更早UI聚合732文件725通过/7失败（10,906通过/56失败/26跳过）与733文件732通过/1失败（10,977通过/3失败/26跳过）仍属历史失败；旧R8精确CSS锚、设置/配色/网格合同及3项桌面viewport夹具分别跟进，不抹去失败或降低安全断言
- 当前Linux原生A/B/D日夜样本已见左播放器/统一功能色，131%双列；特殊文件名WAV第2曲播放、暂停及seek45秒通过，frosted跨D→B→A及重启保持（数据库核对）。图片/日志在`../../../evidence/ui-recovered-final/`；日间Ctrl+Q观察到清理，但无捕获数字退出码，不写exit0；设置初帧短暂默认ON后加载ordinary属待润色，未证明持久化丢失
- **交互式OS缩放曾出现条纹，原因未定、仍待调查**；应用关闭后终端也受影响。相同构建/启动参数正常重启后，普通1180×812→800×600及玻璃800×600→1173×796→800×600未复现，131%双列且无空右侧遮罩；截图`../../../evidence/ui-recovered-final/d-ordinary-800.png`及`d-frosted-800-resize-recheck.png`。当前GPU禁用，重测不等于根因修复；非全主题/状态/听觉质量或Windows认证，旧SIGSEGV仍未定因
- 新鲜Linux tar构建退出0：`../../../package-left-glass-final-20261015/out-tar/藏宝箱 0.7.5.tar.gz`；实际ASAR803份runtime、11配置、4第三方文件及许可证核对通过，提取Electron ABI121/SQLite探针退出0。报告`../../../package-left-glass-final-20261015/evidence/report.md`；实际提取tar已完成有界GUI验收：新合成profile的D日间131%双列图库、含#/?/中文/%文件名第2曲播放，左侧弹层显示QA Quiet Track 2及00:22/01:30；正常Ctrl+Q退出0（04:18:04）。证据`../../../package-left-glass-final-20261015/evidence/native-acceptance/run-82qzGDI9/`内package-gallery.png、package-player.png及exit-code.txt。未验包内重启持久化/完整业务/Windows；AppImage helper缺失、本轮未构建，不改变此前缺libfuse.so.2证据
- 本轮仅协调现有模块/接口与验收状态；恢复/自动更新禁用及技能上传暂停保持。旧最新快照逐字保存至[阶段记录](status-history-ui-20261015.md)，原三份历史归档不改；功能分支已发布，本次为状态文档后续更新

当前配对合同覆盖较早表述：内建theme背景由surfaceMaterial派生为frosted人物场景/ordinary纯色；user壁纸保留。卡片外层持有44%/40%+18px blur，内层透明；分类未匹配插画由CategoryGlyph承担，资源封面owner不变。

D实验性动态接口：`characterMotionEnabled:boolean`默认false，沿现有设置保存owner；仅D/frosted/启用theme满足可见条件。静态与动态原子替换，设备时钟负责四时段；不扩展到A/B、用户背景、None或普通模式，不引入Cubism/IPC通用入口。

## 当前场景/材质接口归属（在制，沿用已有业务owner）

| 职责 | 唯一入口/边界 | 本批变更与限制 |
| --- | --- | --- |
| 主题场景、图片角色 | `themeRuntime.ts`、`useThemeAssets.ts`、A/B/D manifest；`#app::before` | 六张v3日夜背景；D整合人物不再重复portrait。资源封面/空态/AppIcon不借用场景；详见[放置矩阵](image-placement-plan.md) |
| 独立材质及临时玻璃 | `appearance.surfaceMaterial`、`useAppearance.ts`、`data-surface-material`；shared surface styles | 沿原保存队列/广播；常驻画布不全局模糊，打开的设置/浮层按材质呈现；None/user来源守卫保留 |
| 人物内容避让 | `surface-material.scss`及现有资源集合/分类/Home容器 | 仅条件匹配的内层安全区，不新建数据源/路由/固定导航；资源/分类及Home最终宽窄窗已有界原生验收 |
| 分类外观与即时设置导航 | 现有分类外观设置、两种分类卡片及侧栏Settings保存事务guard | minimal/illustrated与surfaceMaterial独立；104px art strip；沿原保存事务保证导航，不另建设置队列。13项导航、32项caption测试；当前全量/新原生仍待结果 |
| 角色动态原型 | `prototypes/character-motion` | 独立实验，含本机四时段/手动覆盖；不新增preload/IPC、生产渲染器或生产设置持久化合同；尚无Cubism模型 |

导入取消边界（本地在验）：现有coordinator的resource/global路径先核对请求归属，再将cancelled交给已有dispose；不绕过扫描/保存/草稿owner，真实错误仍走错误通道。此修正没有新增IPC通用入口。

## 1. 开发前先查这里

1. 先在下方按业务找现有 service/composable，再查精确 preload 方法及 IPC 通道。优先复用业务入口，不从页面直接重新实现 SQL、路径解析、导入或收藏队列。
2. 渲染进程接口是 `window.electronAPI`；实现源为 `electron/preload.js`，类型源为 `src/global.d.ts`。不要暴露通用 `invoke/send`，不要把完整 preload 给桌宠/播放器。
3. 主进程接口通常经 `secureHandle` 注册；保留真实 sender 对象、主帧、精确页面与窗口角色权限校验。注册入口在 `electron/main.js`，权限实现见 `electron/utils/ipc-gate.js`、`trusted-webcontents.js`、`validate-sender-frame.js`。
4. 新需求先扩展现有契约和测试；确实没有同义接口才新增。修改时同步：实现、preload、`global.d.ts`、共享类型、调用方、测试、本登记表。IPC 改名/返回字段/事件载荷变更都属于兼容性变更。
5. `ok`、`success`、裸数据不是同一封套。不要写一个假定所有接口都返回 `{ok,data}` 的统一适配器。
6. 用稳定 ID 和规范资源类型；不以名称、数组下标、路由名代替资源身份。分类、逻辑文件夹、物理目录、媒体组是不同实体。

## 2. 业务复用地图

| 需求 | 应优先复用的前端入口 | 主进程/持久化边界 | 不应另造的功能 |
|---|---|---|---|
| 资源页面、CRUD、资源实例化 | `src/composables/createResourcePage.ts`、`useResourcePage.ts`、`useResourceCRUD.ts`、`useResourceCollection.ts`；`src/utils/SaveManager.ts` | `electron/database/sqlite.js`；资源 JSON + 页面索引 | 每种页面单独写一套存取/资源身份转换 |
| 资源类型与序列化 | `src/configs/resources/base/ResourcesDataBase.ts` 的 `BaseResources.extractPrimitiveValue/getSaveableData/fromJSON` | `electron/database/resource-identity.js`、`resource-table-map.js` | 把响应式字段包装对象直接存库；把 pageId 当表名 |
| 本地资源打开/播放/阅读 | `src/services/executeGuardedResourceAction.ts` 的 `executeGuardedResourceAction(resource, resourceType, executeWithResolvedPath, options?)` | `ResourceAvailabilityService.ts` → `resolve-resource-path` → storage/local resolver | 页面自行拼盘符、绕过缺盘提示或持久化临时路径 |
| 批量导入 | `useBatchImportCoordinator.ts`、`useBatchImport.ts`、`BatchImportService.ts` 的 `executeBatchImport`、`classifyImportCandidate`、`preflightImportConflicts` | 来源 token、扫描、草稿媒体组提交；`electron/services/import-*` | 新建另一份扫描、去重、导入弹窗或提交循环 |
| 导入到逻辑文件夹 | `src/services/folderCreateImportFlow.ts` 的 `assignImportedResourcesToFolder/assignImportedWithTracking` | `folder-assign-many` | 把导入失败项也加入文件夹 |
| 收藏切换 | `src/services/favoriteService.ts` 的 `toggleFavorite(resource): Promise<{isFavorite:boolean}>`；`useFavorites.ts` | `favorite-set` 是已有资源收藏写入口，跨窗口广播 | 在通用保存中覆盖收藏；UI 先翻转再写库；第二份串行队列 |
| 分类与跨类型成员 | `useCategories.ts`、`useCategoryMembers.ts`、`useCategoryContextMembers.ts` | category repository，hydrate/apply 分页与事务 | 前端直接全库过滤模拟成员关系；自己造原子跨分类移动 |
| 文件夹树/封面/移动 | `useResourceFolders.ts`、`useFolderTree.ts`、`useResourceFolderActions.ts`、`useFolderHydration.ts` | resource-folder repository、folder-cover-cache | 把逻辑文件夹塞进普通资源表；绕过 staging/finalize 写封面 |
| 媒体组 | `useMediaGroups.ts` | media-group repository/member-reader、候选 scanner | 把 groupId 当资源 ID；跨页面成员依靠当前页面缓存猜测 |
| 全局搜索/推荐 | `useGlobalSearch.ts`、`useRecommendations.ts`、`useFolderRecommendation.ts` | `global-search-service.js`、`recommendation-service.js`、tag-index repository | 页面另建全库搜索、标签索引或推荐权重计算 |
| 小说大文本阅读 | `textReadingService.ts`、`useTextReading.ts`、`useReadingProgressSaver.ts` | text session/cursor、chunk-reader、reading-state repository | 用旧 `readTextFile` 全量读取替代会话；自行覆盖阅读进度 |
| 活动记录 | `ResourceActivityService.ts` 的 `recordActivity/queryActivities/deleteActivity/clearActivities` | `activity-*`、`resource-activity.js` | 重复统计或让展示组件直接写活动表 |
| 设置与退出写入 | `SaveManager.ts` 的 `enqueueSettingsSave/flushPendingSettings/getWorkspaceLayout/saveWorkspaceLayout`；`useApplicationExit.ts` | SQLite settings、`application-exit.js` | 并发覆盖完整设置；关闭窗口前丢失排队写入 |
| 主题/布局/壳层 | `useAppearance.ts`、`useTheme.ts`、`useWorkspacePanels.ts`、`useAppShell.ts`；`PersonalizationSettings` → `SettingsView.updateAppearanceBackground` → `models/appearance.updateAppearanceBackground`（显式source整对象，已接通UI，待原生复验） | 只读 themePackages 接口；既有设置保存队列；旧backgroundImagePath仅兼容投影 | 为 A/B/D 外观各复制一套业务状态；从旧背景路径旁路写入或覆盖用户none选择 |
| 工作区标签与文件夹窗口 | `useWorkspaceStartPage.ts`、`useWorkspaceStartNavigation.ts`；`src/types/workspace-tab.ts` | `tab-handlers.js`、`window/workspace-tab-state.js`、`folder-window.js` | 单凭 URL 更新假装路由已完成；遗漏 ready/failed 握手 |

上表前端文件无前缀时，composable 位于 `src/composables/`，service 位于 `src/services/`。下文给出精确接口索引。
| 左侧音频展示/布局 | `App.vue` / `AppSidebar.vue`提供左侧host与隐藏导航fallback；`GlobalAudioPlayer.vue`提供封面入口/相邻浮层/可选底部 | 单一播放引擎与队列；`audioPlayerLayout`沿AudioSettings→SettingsView保存队列，`audio-player-layout-changed`同步切换/重置 | 不创建第二播放器，不因展示切换重启音频；portal根纳入既有导航焦点圈，空入口不占Tab |
| 独立表面材质 | `models/appearance.ts`、`useAppearance.ts`、GeneralSettings与共享surface CSS；ordinary/frosted、`data-surface-material` | 可选`appearance.surfaceMaterial`沿既有外观保存；缺省legacy A/auto，显式选择独立于themeId | 不另造主题/资源状态；ordinary、None背景及拖拽保护不变，不将玻璃开关解释为换美术 |
| 功能配色与前景 | 既有theme/action语义令牌及控件消费者；内建功能accent→primary，选中行用低强调色 | 纯展示；D夜间暖中性，装饰accent和A/B/D素材保持 | 不复制功能逻辑，不把配色计算当全主题原生对比度认证 |
| 流动资源网格/窄详情 | ResourceLibraryCollection、library-shell.scss、GenericResourceView派生显示 | 网格列宽与窄窗详情可见性沿已有owner，保留桌面手动偏好 | 不新增资源查询/选择状态，不以测试viewport代替真实缩放验收 |

## 3. 共享模型和返回约定

| 契约 | 权威文件 | 核心形状/约束 |
|---|---|---|
| `ResourceReference` | `src/types/resourceReference.ts` | `{resourceId:string,resourceType:string,pageId:string}`；精确定位，三个字段有不同含义 |
| 资源表映射 | `electron/database/resource-table-map.js` | 真实资源表：games/manga/audio/novel/video/software/website/singleImage/other/videoFolder；audioFolder 共用 audio 表但保持自身规范身份；旧复数等别名由 `resolveTableName` 处理 |
| `ResourceFolderData` | `src/types/ResourceFolder.ts` | id/pageId/resourceType/name/description/tags/metadata、parentFolderId、defaultOpenMode、时间戳；独立 resource_folders 表；封面字段不能经普通 update 写入 |
| `CategoryRecord` | `src/types/category.ts` | id/kind/displayName/allowedResourceTypes/parentId/version 等；自定义分类层级上限 3；`CategoryEnvelope<T>={ok,data?,code?,message?}` |
| 分类成员 | 同上 | `{resourceType,resourceId,addedAt}`；hydrate 加 `jsonData`；分页 `{items,total,nextCursor,skippedOrphans,limit}`；items 少于 limit 不等于结束，nextCursor=null 才结束 |
| `MediaGroupData` | `src/types/MediaGroup.ts` | id/pageId/canonicalGroupKey/displayName/version/hasMain/members；成员含 resourceType/resourceId/role；修改使用 expectedVersion/sourceOpId（依接口而定） |
| `StorageBinding` | `src/types/storageBinding.ts` | version:1、stableId、identitySource、relativePath、entryKind、原始盘符提示与时间戳；原始 canonical resourcePath 不被 resolvedPath 覆写 |
| `ResolveResult` | 同上 | 成功可为 AVAILABLE+resolvedPath，或 DRIVE_NOT_CONNECTED/RESOURCE_NOT_FOUND/BINDING_UNRELIABLE 等交互状态；失败 `{success:false,error:{code,message}}`，不能仅检查 success |
| 导入候选/摘要 | `src/types/batch-import.ts` | ImportScanOptions={rootDir,strategy,extensions,recursive?}；候选含 absolutePath/relativePath/kind/name/extension；扫描返回 `{success:true,candidates,warnings}` 或 `{success:false,code,message}` |
| 搜索 | `src/types/search.ts` | SearchQuery 包含 keyword/includeTags/anyTags/excludeTags/categoryIds/resourceTypes/favorite/availability/sort/pageSize/cursor；pageSize 1–100；命中区分资源/文件夹/媒体组 |
| 推荐 | `src/types/recommendation.ts` | context.kind 为 resource/folder/mediaGroup/home；hit 有 entityKey、score、reasons、availability；保留 canonical resourcePayload，不含临时 resolvedPath |
| 阅读状态 | `src/types/textReading.ts` | 六数值字段 readProgress/currentPage/currentChapter/readTime/totalWords/totalChars + encoding + textFileFingerprint；写入有 mode、expectedOldState、sourceOpId |
| 快照 | `src/types/databaseSnapshot.ts` | manifest.format='grm-database-snapshot'、formatVersion:1、scope='database-only'；inspect 返回 verification='database-only'、restoreReady:false，不等于已可恢复 |
| 工作区标签 | `src/types/workspace-tab.ts` | FolderTabOpenInput、WorkspaceTabProjection/StateSnapshot、FolderRoutePhase/FailureCode；真实窗口状态与路由握手统一维护 |

## 4. 关键 IPC 契约（优先读）

所有调用为异步 Promise。完整逐项方法/参数/通道/实现/调用方索引在第 7 节；这里记录最容易被重复实现或误用的契约。

| 方法 → 通道 | 请求 | 响应与副作用 | 实现/测试定位 |
|---|---|---|---|
| `sqliteSaveResource` → sqlite-save-resource | `(resourceType, resource)` | SQLite 保存；不要假定能替代分类、收藏、阅读状态等专属事务 | `electron/database/sqlite.js`；`src/tests/resource-table-map.spec.ts` |
| `sqliteGetPageData` → sqlite-get-page-data | `(pageId)` | 页面资源读取；不是自定义分类 hydrate 的替代品 | `electron/database/sqlite.js`；`src/utils/SaveManager.ts` |
| `sqliteSaveSettings` → sqlite-save-settings | `(settings)` | 设置持久化；UI 使用 SaveManager 队列 | `src/tests/settings-save-queue.spec.ts` |
| `favoriteSet` → favorite-set | `{resourceType,resourceId,isFavorite}` | `{ok,data?,code?,message?}`；成功 data 提供规范身份/状态并广播 resource-favorite-changed | `electron/ipc/favorites-handlers.js`；favorite-service/favorites-ipc/favorite-set-update 测试 |
| `favoritesList` → favorites-list-resources | `pageIds` 必填，`types` 可选（其余字段按 repository/global.d.ts） | 收藏列表封套；跨表读取；不是文件夹收藏 API | `electron/database/favorites-repository.js` |
| `folderCreate` → folder-create | `{pageId,resourceType,folder:{name,...},sourceOpId}` | `{ok,data?,code?,message?}`；保存逻辑文件夹并广播；注意 FolderCreateInput 单独类型不涵盖所有 handler 要求 | `electron/ipc/resource-folder-handlers.js` |
| `folderUpdate` → folder-update | `{folderId,updates,sourceOpId}` | 更新白名单字段；封面字段走专用事务 | 同上、`src/types/ResourceFolder.ts` |
| `folderMove` → folder-move | `{folderId,targetParentFolderId,expectedOldParentFolderId,sourceOpId}` | 关系移动与并发检查；不是物理目录重命名 | 同上、resource-folder repository |
| `folderDelete` → folder-delete | `{folderId,strategy,previewToken,sourceOpId}` | 删除策略交给 repository 校验；purge-records 与提升关系语义不同；先用 delete-preview | 同上；`src/tests/folder-window-record-removal.spec.ts` |
| `categoryUpdate` → category-update | `{categoryId,expectedVersion,updates}` | CategoryEnvelope；VERSION_CONFLICT 需重新读取；parentId 省略不改、null 移到根 | `src/types/category.ts`、`electron/ipc/category-handlers.js` |
| `categoryMembersHydrate` → category-members-hydrate | `{categoryId,types?,limit?,cursor?}` | CategoryEnvelope<CategoryMembersHydrateResult>；limit 1–500，返回已解析 jsonData | `src/tests/category-members-hydrate.spec.ts` |
| `categoryMembersApply` → category-members-apply | `{members,addCategoryIds,removeCategoryIds}` | 跨分类原子事务；members 1–500，分类合计 1–32；失败整体回滚；成功返回各分类统计 | `src/tests/category-members-apply.spec.ts` |
| `mediaGroupCreate` → media-group-create | `{pageId,members:[{resourceType,resourceId,role}],displayName?,sourceOpId}` | 媒体组数据；复用现有成员身份，不生成另一份资源 | `src/types/MediaGroup.ts`、`electron/ipc/media-group-handlers.js` |
| `mediaGroupReadMembers` → media-group-read-members | `MediaGroupReadMembersInput` | `MediaGroupReadMembersResult`；跨页/跨类型成员读取；字段直接引用共享类型 | `electron/database/media-group-member-reader.js`；media-group-cross-page-member-reader 测试 |
| `importSelectFolderSource/importSelectFileSource` | 各自 input，具体策略由主进程 import-policy 决定 | 用户选择来源后获得 opaque sourceToken；token 与 sender 绑定 | `electron/ipc/dialog-handlers.js`、`electron/services/import-source-token.js` |
| `importScanFolderSource/importBuildFileCandidate` | 严格 `{sourceToken}`，拒绝多余字段 | success 封套；检查 token 存活/种类；扫描 candidates 或单 candidate。实际候选实现含 absolutePath，不能依据旧注释宣称整个结果完全不回传路径 | `electron/ipc/import-scanner-handlers.js`；`src/types/batch-import.ts` |
| `mediaGroupStartDraftScanFromImportSource/CommitDraft/RevokeDraft` | 共享 batch-import 类型定义；source/draft token 由原调用链获得 | 草稿生命周期、确认后提交；取消/卸载时释放，不伪造 token 或另走路径提交 | `useBatchImportCoordinator.ts`、media-group handlers |
| `resolveResourcePath` → resolve-resource-path | `(storageBinding,originalPath,isWebsite)` | ResolveResult；非 Windows 走 local-resource-path；resolvedPath 仅供本次动作 | `electron/ipc/storage-binding-handlers.js`；storage-binding-service 测试 |
| `createStorageBinding/rebindStorage/bindStorageToResource` | 分别 `(filePath)`、`(reference,newPath,expectedOldBinding)`、`(reference,binding)` | `{success,data:{binding}}` 或 `{success:false,error}`；创建/重绑定持久化路径；非 Windows 写绑定接口 UNSUPPORTED | 同上；`src/types/storageBinding.ts` |
| `searchQuery` → search-query | `SearchQuery` | `SearchResult`；keyset cursor + facets，见类型；不要前端二次全库实现 | `electron/ipc/search-handlers.js` |
| `recommendQuery` → recommend-query | `RecommendationQueryInput` | `RecommendationResult`；禁用推荐是 ok:true+disabled:true，不应当成错误 | `electron/ipc/recommendation-handlers.js` |
| `createTextSession` → createTextSession | `{resourceRef:{resourceType,resourceId},encoding?,expectedStorageBinding?}` | `{ok,sessionId?,detected?,encoding?,confidence?,candidates?,fileInfo?,code?}` | `src/services/textReadingService.ts`、`electron/ipc/text-handlers.js` |
| `readTextChunk` → readTextChunk | `{sessionId,cursorId?,maxChars?,anchorId?,charOffset?,operationId}` | `{ok,text?,startAnchorRef?,endAnchorRef?,truncated?,cursorId?,operationId?,code?}` | 同上；close/cancel 接口负责释放会话/游标/操作 |
| `updateNovelReadingState` | `UpdateNovelReadingStateInput` | `{ok,state?,code?,currentState?,recoveryToken?}`；冲突/文件变动按 mode/token 处理 | `electron/database/reading-state-repository.js` |
| `databaseSnapshotCreate/Inspect/OpenLast` | 无参数 | DatabaseSnapshot*Result；创建/检查数据库快照、打开上次目录；restore preload 仅接受主进程绑定 candidateId；仅已就绪的 Linux 显式合成配置可用，默认/Windows 禁用 | `electron/ipc/database-snapshot-handlers.js`、`src/types/databaseSnapshot.ts` |
| `launchGame` → launch-game | `(executablePath,gameName,launchConfig?)` | 可选 config 缺省时保持原二参数调用；启动外部进程、平台工具受环境限制 | `electron/services/game-process.js`；game-preload-optional-launch-contract 测试 |

### 事件和所有权

- `folders-changed`：有 changeType/pageId/folderId/affectedFolderIds/invalidateScope/sourceOpId/seq 等字段；消费方应复用现有失效刷新机制，不把一次广播当完整数据库快照。
- `categories-changed`：changeType=create/update/reorder/reset/delete/members/tags；tags 广播不得带 categoryId。
- `resource-favorite-changed`：`{resourceType,resourceId,isFavorite}`；按规范资源身份同步。
- `media-groups-changed`、`tab-*`、`app-exit-request`、`game-process-ended` 等事件的精确监听方法见完整索引。事件参数不能统一假定带 Electron event：有的 preload 去掉 event，有的原样传入 callback。
- 订阅清理函数的支持不统一：较新接口返回 unsubscribe，旧 `onMenuAction/onAppUpdate` 等直接调用 ipcRenderer.on。按实际 preload 配对清理，不假定每个 on* 都是同一约定。

### 其他基础能力的副作用边界

| 接口族（精确方法见第 7 节） | 返回/输入查阅位置 | 使用前必须知道的影响 |
|---|---|---|
| writeJsonFile/readJsonFile/writeFile/deleteFile/deleteDirectory/renameFolder/listFiles | `src/global.d.ts`、`electron/ipc/file-handlers.js` | 操作真实磁盘，不是只改资源记录；删除受 destructive-path-guard 约束；不为省事绕过专属持久化入口 |
| select* 文件对话框 | `electron/ipc/dialog-handlers.js` | 用户选择/取消是不同结果；新批量导入应使用 source-token 流程，不能只套旧 selectFolder |
| extractArchive/testArchivePassword/compressFile/readArchivePasswords/writeArchivePasswords | `electron/ipc/system-handlers.js`、`electron/utils/archive-protocol.js` | 解压/压缩会读写文件并依赖本机工具；密码与配置不应写日志；工具可用性需目标平台验证 |
| saveCoverToFolder/saveCoverFromDataUrl/getCoverFullPath/saveThumbnail | `electron/ipc/file-handlers.js`、`src/utils/CoverManager.ts` | 文件落盘和相对路径转换；逻辑文件夹封面必须用 folder-cover 专用事务 |
| launchGame/launchGameWithLocale/terminateGame/getAllWindowTitlesByPID | `electron/services/game-process.js` | 启动/终止真实进程；Locale Emulator 与 PID 窗口能力不能据 Linux 页面表现推定可用 |
| openExternal/openFolder/openFileFolder/openVideoWindow | `electron/ipc/system-handlers.js`、`electron/ipc/file-handlers.js`、`electron/ipc/media-handlers.js`、`electron/window/video-window.js` | 可能打开系统程序/浏览器/独立播放器；本地资源先走统一 availability guard |
| getSaveDataDirectory/setSaveDataDirectory/backupSaveDataDirectory | `electron/ipc/settings-handlers.js`、`electron/ipc/file-handlers.js`、`electron/services/save-data-backup.js` | 数据目录、备份与迁移边界；不要自行移动运行中的数据库 |
| listStorageVolumes/getStorageInfoForPath、系统/磁盘信息 | `electron/ipc/storage-handlers.js`、`electron/services/storage-resolver.js` | 系统探测/卷枚举；输入/输出与 Windows 支持边界按具体 handler，不统一假设跨平台 |
| updateGlobalShortcut/updateShowWindowShortcut/setSafetyKey | `electron/services/shortcuts.js` | 注册系统全局快捷键；冲突/可用性要使用现有检查与返回值 |
| takeScreenshot/getScreenshotsDirectory/setScreenshotsDirectory | `electron/services/screenshot.js` | 捕获屏幕与写图像文件；格式/质量/目标目录是实际输入 |
| setAutoStart、托盘、窗口/缩放 | `electron/ipc/settings-handlers.js`、`electron/tray/system-tray.js`、`electron/window/main-window.js` | 改系统启动项或窗口状态；不是纯 UI 响应式变量 |
| checkForUpdates/quitAndInstall | `electron/services/auto-updater.js` | 更新检查/退出安装；结果由 update-* 事件补充，开发态与打包态行为不同 |
| scraperDbImport/GetAll/Clear/Search/Apply/ReadExternal/Merge | `electron/database/scraper-db.js`、主进程注册 | 外部数据库读取/刮削元数据合并/清理；不是资源主库通用 CRUD |
| themePackagesList/Get | `electron/ipc/theme-package-handlers.js`、`src/types/themePackage.ts` | 只读校验后的主题摘要；封套是 `{ok,themes?/theme?,error?}`，并非 `{ok,data}` |

## 5. 本机 HTTP API（不是云端后端）

实现：`electron/api-server.js` + `electron/apis/index.js`。默认不启动，只有 `electron/main.js` 检查到 `GRM_ENABLE_HTTP_API=1` 才启用；普通 UI 不依赖它，参见 `docs/local-http-api.md`。启用后服务绑定 `127.0.0.1:8765`。仅接受一个 Host 且为 `127.0.0.1:8765` 或 `localhost:8765`；无 Origin 的本机原生客户端可访问，带 Origin 时必须严格 `http://${host}` 同源；拒绝重复 Host/Origin，不提供任意跨域 CORS。不是鉴权令牌方案，也不能据此宣称允许远程访问。

| 路径族 | 实现文件 | 方法与返回 | 数据作用 |
|---|---|---|---|
| `/` | `electron/api-server.js` | GET → 文本 hello | 健康探测级，无数据库变更 |
| `/api/games`、`/:id` | `electron/apis/games-api.js` | GET 列表支持 name/developer/publisher 查询；列表返回 `{status,message,total,data}` | games 资源 |
| `/api/manga`、`/:id` | `electron/apis/manga-api.js` | GET 列表直接数组；取单条直接资源对象 | 代码使用旧 images 别名，最终映射 manga |
| `/api/videos`、`/:id` | `electron/apis/videos-api.js` | 同上 | videos 旧别名 → video |
| `/api/audio`、`/:id` | `electron/apis/audio-api.js` | 同上 | audio |
| `/api/novels`、`/:id` | `electron/apis/novel-api.js` | 同上 | novels 旧别名 → novel |
| `/api/websites`、`/:id` | `electron/apis/website-api.js` | 同上 | websites 旧别名 → website |
| `/api/software`、`/:id` | `electron/apis/software-api.js` | 同上 | software |

上述七族均有 GET collection、GET `/:id`、POST collection、PUT `/:id`、DELETE `/:id`，合计 35 个资源路由，另有根路径。POST JSON 必须有 name，按资源模块选择字段并生成 ID/时间戳，成功 201 返回新资源；PUT 合并已有资源与 body 并保存，成功返回更新资源；DELETE 成功 204。单条不存在通常 404，参数缺失 400，异常 500（具体 body 见模块，games 列表封套特别不同）。POST 会保存资源并调用页面索引写入；不要把 HTTP POST 当纯暂存草稿。没有从源码发现完整分类/文件夹/媒体组 HTTP 同义 API，应继续复用 IPC 服务，而非凭空假设 REST 路由。

## 6. 关键验证边界与现有测试

| 范围 | 已存在测试示例（均在 src/tests） | 本次状态/后续验证 |
|---|---|---|
| preload 与权限 | round23-canonical-preload-semantic-contract.spec.ts、round5b-fix5-pet-window.spec.ts | 已定位源码，未运行；新增能力须检查 main/folder/pet/video 角色 |
| 资源身份/持久化 | resource-table-map.spec.ts、initialize-database.spec.ts、settings-save-queue.spec.ts | 未运行；共表类型和队列不能只靠 UI 测试 |
| 收藏 | favorite-service.spec.ts、favorites-ipc.spec.ts、favorites-save-preserve.spec.ts | 未运行；并发连点/失败回滚/广播同步 |
| 分类 | category-ipc.spec.ts、category-members-hydrate.spec.ts、category-members-apply.spec.ts、category-tree-parents.spec.ts | 未运行；孤儿分页、版本冲突、层级/事务 |
| 文件夹 | folder-repository-phase9.spec.ts、folder-cover-cache.spec.ts、folder-window-record-removal.spec.ts | 未运行；封面事务、删除策略、原生窗口需另测 |
| 导入 | import-scanner.spec.ts、batch-import-service.spec.ts、round23-import-policy-contract.spec.ts、round23-batch-import-entry-unification.spec.ts | 未运行；token 所有权/释放/过期及失败条目处理 |
| 存储与平台 | storage-ipc.spec.ts、storage-binding-service.spec.ts、storage-path-validation.spec.ts、storage-relocation-refusal.spec.ts | 未运行；Linux UI 成功不证明 Windows 卷识别/原生工具可用 |
| 媒体组 | media-group-cross-page-member-reader.spec.ts、media-group-context-cross-type-hydration-contract.spec.ts | 未运行；跨页/跨类型、版本、去敏 |
| 阅读 | text-encoding.spec.ts、text-scan-units.spec.ts、novel-fingerprint.spec.ts | 未运行；编码、指纹、会话生命周期 |
| 推荐与工作区 | recommendation-concurrency-and-snapshot.spec.ts、workspace-start-page-controller.spec.ts、round23-folder-tab-main-route-consumer.spec.ts | 未运行；过期响应、路由握手与快照一致性 |

本次仅文档编辑，不启动服务、不构建、不迁移数据库、不调用有副作用接口。`package.json` 已有 portable/windows-native/historical/artifacts 分组；执行测试前遵循当前环境的 native ABI 准备流程。不能把“有测试文件”写成“测试已通过”。

## 7. 主 preload 完整静态索引

以下从当前 `electron/preload.js` 的实际调用提取，按实现文件归组。签名是 JS 参数名；详细 TS 类型以 `src/global.d.ts` 及第 3 节共享类型为准。调用方是 `src/` 非测试文件中方法名匹配的代表性命中（最多 3 个），用于跳转，不是调用图证明；“未检出”不等于可删除。handler 路径后 `:行号` 方便检索；表中发现实现仅表示源码存在，运行注册仍以 main 启动条件为准。

静态计数：主 preload 共索引 **233 个方法/通道调用项**、**22 个事件订阅项**（重复条件分支合并；诊断条件追加项另列）。

### electron/ipc/system-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `getAppVersion()` | `get-app-version` | `electron/ipc/system-handlers.js:44` | `src/utils/SaveManager.ts`、`src/pages/SettingsView.vue` |
| `listLogicalDrives()` | `list-logical-drives` | `electron/ipc/system-handlers.js:59` | src 非测试文本未检出 |
| `openExternal(filePath)` | `open-external` | `electron/ipc/system-handlers.js:469` | `src/utils/ResourceActionHandlers.ts`、`src/composables/useHelpUtils.ts`、`src/components/settings/ArchiveSettings.vue` |
| `getSystemInfo()` | `get-system-info` | `electron/ipc/system-handlers.js:49` | src 非测试文本未检出 |
| `getDiskInfo()` | `get-disk-info` | `electron/ipc/system-handlers.js:97` | src 非测试文本未检出 |
| `getDiskTypeByPath(filePath)` | `get-disk-type-by-path` | `electron/ipc/system-handlers.js:421` | `src/App.vue` |
| `getLogicalDrivesInfo()` | `get-logical-drives-info` | `electron/ipc/system-handlers.js:158` | `src/pages/ResourceView.vue` |
| `getFileIcon(filePath, size)` | `get-file-icon` | `electron/ipc/system-handlers.js:1230` | `src/components/MediaCard.vue` |
| `checkWinRARInstalled()` | `check-winrar-installed` | `electron/ipc/system-handlers.js:512` | `src/App.vue` |
| `extractArchive(archivePath, outputDir, password)` | `extract-archive` | `electron/ipc/system-handlers.js:590` | `src/composables/useArchive.ts` |
| `testArchivePassword(archivePath, password)` | `test-archive-password` | `electron/ipc/system-handlers.js:923` | `src/composables/useArchive.ts` |
| `compressFile(sourcePath, archivePath)` | `compress-file` | `electron/ipc/system-handlers.js:268` | `src/composables/useArchive.ts` |
| `readArchivePasswords()` | `read-archive-passwords` | `electron/ipc/system-handlers.js:1136` | `src/composables/useArchive.ts`、`src/components/settings/ArchiveSettings.vue` |
| `writeArchivePasswords(passwords)` | `write-archive-passwords` | `electron/ipc/system-handlers.js:1197` | `src/components/settings/ArchiveSettings.vue` |
| `showNotification(title, body)` | `show-notification` | `electron/ipc/system-handlers.js:431` | `src/utils/NotificationService.ts`、`src/utils/PluginAPI.ts`、`src/components/GlobalAudioPlayer.vue` |

### electron/window/main-window.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `minimizeWindow()` | `minimize-window` | `electron/window/main-window.js:340` | src 非测试文本未检出 |
| `maximizeWindow()` | `maximize-window` | `electron/window/main-window.js:347` | src 非测试文本未检出 |
| `closeWindow()` | `close-window` | `electron/window/main-window.js:358` | src 非测试文本未检出 |
| `reloadWindow()` | `reload-window` | `electron/window/main-window.js:371` | src 非测试文本未检出 |
| `forceReloadWindow()` | `force-reload-window` | `electron/window/main-window.js:378` | src 非测试文本未检出 |
| `toggleDevTools()` | `toggle-dev-tools` | `electron/window/main-window.js:385` | src 非测试文本未检出 |
| `setFullscreen(fullscreen)` | `set-fullscreen` | `electron/window/main-window.js:392` | src 非测试文本未检出 |
| `toggleFullscreen()` | `toggle-fullscreen` | `electron/window/main-window.js:399` | `src/components/ComicViewer.vue` |
| `setZoomLevel(zoomLevel)` | `set-zoom-level` | `electron/window/main-window.js:406` | `src/composables/pet/usePetZoom.ts` |
| `getZoomLevel()` | `get-zoom-level` | `electron/window/main-window.js:413` | src 非测试文本未检出 |
| `zoomIn()` | `zoom-in` | `electron/window/main-window.js:421` | `src/components/ComicViewer.vue`、`src/components/PdfReader.vue` |
| `zoomOut()` | `zoom-out` | `electron/window/main-window.js:429` | `src/components/ComicViewer.vue`、`src/components/PdfReader.vue` |
| `resetZoom()` | `reset-zoom` | `electron/window/main-window.js:437` | `src/components/PdfReader.vue`、`src/composables/pet/usePetZoom.ts` |

### 广播订阅（主进程推送）

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `onAppExitRequest(callback)` | `app-exit-request`（事件） | preload 监听；生产者按通道名搜索 | `src/components/app/ApplicationExitGuard.vue` |
| `onAppZoomChanged(callback)` | `app-zoom-changed`（事件） | preload 监听；生产者按通道名搜索 | `src/App.vue` |
| `onMenuAction(callback)` | `menu-action`（事件） | preload 监听；生产者按通道名搜索 | src 非测试文本未检出 |
| `onAppUpdate(callback)` | `app-update`（事件） | preload 监听；生产者按通道名搜索 | src 非测试文本未检出 |
| `onGameProcessEnded(callback)` | `game-process-ended`（事件） | preload 监听；生产者按通道名搜索 | `src/components/GenericResourceView.vue` |
| `onGlobalScreenshotTrigger(callback)` | `global-screenshot-trigger`（事件） | preload 监听；生产者按通道名搜索 | `src/components/GenericResourceView.vue` |
| `onFlashPlayerError(callback)` | `flash-player-error`（事件） | preload 监听；生产者按通道名搜索 | src 非测试文本未检出 |
| `onUpdateChecking(callback)` | `update-checking`（事件） | preload 监听；生产者按通道名搜索 | `src/components/settings/UpdateSettings.vue` |
| `onUpdateAvailable(callback)` | `update-available`（事件） | preload 监听；生产者按通道名搜索 | `src/components/settings/UpdateSettings.vue` |
| `onUpdateNotAvailable(callback)` | `update-not-available`（事件） | preload 监听；生产者按通道名搜索 | `src/components/settings/UpdateSettings.vue` |
| `onUpdateError(callback)` | `update-error`（事件） | preload 监听；生产者按通道名搜索 | `src/components/settings/UpdateSettings.vue` |
| `onSafetyKeyTriggered(callback)` | `safety-key-triggered`（事件） | preload 监听；生产者按通道名搜索 | `src/App.vue`、`src/composables/useSafetyKey.ts` |
| `onTabLoaded(callback)` | `tab-loaded`（事件） | preload 监听；生产者按通道名搜索 | src 非测试文本未检出 |
| `onTabClosed(callback)` | `tab-closed`（事件） | preload 监听；生产者按通道名搜索 | src 非测试文本未检出 |
| `onTabActivated(callback)` | `tab-activated`（事件） | preload 监听；生产者按通道名搜索 | src 非测试文本未检出 |
| `onTabTitleUpdated(callback)` | `tab-title-updated`（事件） | preload 监听；生产者按通道名搜索 | src 非测试文本未检出 |
| `onTabStateChanged(callback)` | `tab-state-changed`（事件） | preload 监听；生产者按通道名搜索 | `src/App.vue` |
| `onTabAction(callback)` | `tab-action`（事件） | preload 监听；生产者按通道名搜索 | `src/App.vue` |
| `onFoldersChanged(callback)` | `folders-changed`（事件） | preload 监听；生产者按通道名搜索 | `src/composables/useFolderTree.ts` |
| `onResourceFavoriteChanged(callback)` | `resource-favorite-changed`（事件） | preload 监听；生产者按通道名搜索 | `src/services/favoriteService.ts` |
| `onCategoriesChanged(callback)` | `categories-changed`（事件） | preload 监听；生产者按通道名搜索 | `src/composables/useCategories.ts`、`src/composables/useCategoryMembers.ts`、`src/composables/useCategoryRegistryOverlay.ts` |
| `onMediaGroupsChanged(callback)` | `media-groups-changed`（事件） | preload 监听；生产者按通道名搜索 | `src/composables/useMediaGroups.ts` |

### electron/main.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `respondAppExit(response)` | `app-exit-response` | `electron/main.js:147` | `src/components/app/ApplicationExitGuard.vue` |
| `requestAppExit()` | `app-exit-retry` | `electron/main.js:150` | `src/components/app/ApplicationExitGuard.vue` |
| `sqliteGetAllTablesData()` | `sqlite-get-all-tables-data` | `electron/main.js:484` | `src/pages/DatabaseView.vue` |
| `sqliteGetPageData(pageId)` | `sqlite-get-page-data` | `electron/main.js:487` | `src/utils/FolderManager.ts`、`src/components/GenericResourceView.vue`、`src/composables/useHomePackagePreview.ts` |
| `sqliteSaveResource(resourceType, resource)` | `sqlite-save-resource` | `electron/main.js:490` | `src/components/GenericResourceView.vue`、`src/pages/DatabaseView.vue` |
| `sqliteAddResourceToPage(pageId, resourceType, resourceId)` | `sqlite-add-resource-to-page` | `electron/main.js:493` | src 非测试文本未检出 |
| `sqliteSavePageResources(pageId, resources)` | `sqlite-save-page-resources` | `electron/main.js:496` | `src/utils/FolderManager.ts`、`src/utils/scopedResourceSaver.ts`、`src/components/GenericResourceView.vue` |
| `sqliteDeleteResource(tableName, resourceId)` | `sqlite-delete-resource` | `electron/main.js:499` | `src/components/GenericResourceView.vue`、`src/pages/DatabaseView.vue` |
| `sqliteMigrateToJsonFormat()` | `sqlite-migrate-to-json-format` | `electron/main.js:502` | src 非测试文本未检出 |
| `sqliteMigrateAchievements(customSaveDataPath)` | `sqlite-migrate-achievements` | `electron/main.js:505` | `src/pages/DatabaseView.vue` |
| `sqliteMigrateSettings(customSaveDataPath)` | `sqlite-migrate-settings` | `electron/main.js:508` | `src/pages/DatabaseView.vue` |
| `sqliteGetSettings()` | `sqlite-get-settings` | `electron/main.js:511` | `src/utils/SaveManager.ts` |
| `sqliteSaveSettings(settings)` | `sqlite-save-settings` | `electron/main.js:514` | `src/utils/SaveManager.ts` |
| `sqliteMigrateUser(customSaveDataPath)` | `sqlite-migrate-user` | `electron/main.js:517` | `src/pages/DatabaseView.vue` |
| `sqliteGetUser()` | `sqlite-get-user` | `electron/main.js:520` | `src/utils/SaveManager.ts` |
| `sqliteSaveUser(user)` | `sqlite-save-user` | `electron/main.js:523` | `src/utils/SaveManager.ts` |
| `activityAdd(input)` | `activity-add` | `electron/main.js:526` | `src/services/ResourceActivityService.ts`、`src/utils/searchResultActions.ts` |
| `activityQuery(filter)` | `activity-query` | `electron/main.js:537` | `src/services/ResourceActivityService.ts`、`src/composables/useHomeContinueEntries.ts`、`src/composables/useHomeRecentEntries.ts` |
| `activityDelete(id)` | `activity-delete` | `electron/main.js:545` | `src/services/ResourceActivityService.ts` |
| `activityClear()` | `activity-clear` | `electron/main.js:553` | `src/services/ResourceActivityService.ts` |
| `activityCleanup()` | `activity-cleanup` | `electron/main.js:561` | `src/services/ResourceActivityService.ts` |
| `scraperDbImport(scrapableFieldsByTable, sourceDbPath)` | `scraper-db-import` | `electron/main.js:573` | src 非测试文本未检出 |
| `scraperDbGetAll()` | `scraper-db-get-all` | `electron/main.js:574` | src 非测试文本未检出 |
| `scraperDbClear()` | `scraper-db-clear` | `electron/main.js:575` | src 非测试文本未检出 |
| `scraperDbSearch(sourceTable, name, resourcePath)` | `scraper-db-search` | `electron/main.js:576` | `src/components/GenericResourceView.vue` |
| `scraperDbApply(sourceTable, mainResourceId, jsonData)` | `scraper-db-apply` | `electron/main.js:577` | `src/components/GenericResourceView.vue` |
| `scraperDbReadExternal(dbPath)` | `scraper-db-read-external` | `electron/main.js:578` | src 非测试文本未检出 |
| `scraperDbMerge(overwrites, adds)` | `scraper-db-merge` | `electron/main.js:579` | src 非测试文本未检出 |
| `focusMainWindow()` | `focus-main-window` | `electron/main.js:404` | `src/pages/FolderWindowPage.vue` |

### electron/ipc/file-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `writeJsonFile(filePath, data)` | `write-json-file` | `electron/ipc/file-handlers.js:54` | `src/utils/CustomPageManager.ts`、`src/utils/SaveManager.ts`、`src/components/PageConfigEditor.vue` |
| `readJsonFile(filePath)` | `read-json-file` | `electron/ipc/file-handlers.js:58` | `src/utils/PluginManager.ts`、`src/utils/CustomPageManager.ts`、`src/utils/SaveManager.ts` |
| `deleteFile(filePath)` | `delete-file` | `electron/ipc/file-handlers.js:62` | `src/utils/SaveManager.ts`、`src/pages/video/AddVideoDialog.vue` |
| `deleteDirectory(dirPath)` | `delete-directory` | `electron/ipc/file-handlers.js:66` | `src/utils/SaveManager.ts` |
| `ensureDirectory(dirPath)` | `ensure-directory` | `electron/ipc/file-handlers.js:70` | `src/utils/SaveManager.ts`、`src/components/GenericResourceView.vue`、`src/components/ResourceMetadataForm.vue` |
| `writeFile(filePath, buffer)` | `write-file` | `electron/ipc/file-handlers.js:75` | src 非测试文本未检出 |
| `saveThumbnail(filePath, dataUrl)` | `save-thumbnail` | `electron/ipc/file-handlers.js:79` | `src/utils/SaveManager.ts`、`src/utils/VideoManager.ts`、`src/composables/video/useVideoThumbnail.ts` |
| `getFileStats(filePath)` | `get-file-stats` | `electron/ipc/file-handlers.js:91` | `src/utils/ResourceSizeService.ts`、`src/components/GenericResourceView.vue`、`src/components/ComicViewer.vue` |
| `listFiles(dirPath)` | `list-files` | `electron/ipc/file-handlers.js:83` | `src/utils/PluginManager.ts`、`src/utils/SaveManager.ts`、`src/utils/GameEngineDetector.ts` |
| `searchMatchingFiles(rootDir, extensions)` | `search-matching-files` | `electron/ipc/file-handlers.js:87` | src 非测试文本未检出 |
| `listImageFiles(folderPath)` | `list-image-files` | `electron/ipc/file-handlers.js:189` | `src/components/GenericResourceView.vue`、`src/components/ResourceMetadataForm.vue`、`src/components/MediaCard.vue` |
| `listImageFilesInArchive(archivePath)` | `list-image-files-in-archive` | `electron/ipc/file-handlers.js:213` | `src/components/GenericResourceView.vue`、`src/composables/useResourceViewers.ts`、`src/composables/useComicViewerSession.ts` |
| `getFolderSize(filePath)` | `get-folder-size` | `electron/ipc/file-handlers.js:148` | `src/utils/ResourceSizeService.ts`、`src/components/GenericResourceView.vue`、`src/composables/game/useGameManagement.ts` |
| `checkFileExists(filePath)` | `check-file-exists` | `electron/ipc/file-handlers.js:127` | `src/utils/PluginManager.ts`、`src/components/DetailPanel.vue`、`src/components/GenericResourceView.vue` |
| `readTextFile(filePath)` | `read-text-file` | `electron/ipc/file-handlers.js:95` | `src/utils/PluginManager.ts`、`src/composables/useTextReading.ts` |
| `openFileFolder(filePath)` | `open-file-folder` | `electron/ipc/file-handlers.js:100` | `src/utils/genericResourceFolderAction.ts` |
| `backupSaveDataDirectory(saveDataDir, maxBackups)` | `backup-save-data-directory` | `electron/ipc/file-handlers.js:273` | `src/utils/SaveManager.ts` |
| `saveCoverToFolder(sourceImagePath, saveDataDir, resourceType, resourceId)` | `save-cover-to-folder` | `electron/ipc/file-handlers.js:242` | `src/utils/CoverManager.ts` |
| `saveCoverFromDataUrl(dataUrl, saveDataDir, resourceType, resourceId)` | `save-cover-from-dataurl` | `electron/ipc/file-handlers.js:247` | `src/utils/CoverManager.ts` |
| `getCoverFullPath(coverPath, saveDataDir)` | `get-cover-full-path` | `electron/ipc/file-handlers.js:252` | `src/utils/CoverManager.ts` |

### electron/ipc/media-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `renameFolder(oldPath, newPath)` | `rename-folder` | `electron/ipc/media-handlers.js:90` | `src/composables/game/useGameScreenshot.ts` |
| `readDisguiseImages()` | `read-disguise-images` | `electron/ipc/media-handlers.js:134` | `src/utils/DisguiseManager.ts` |
| `openFolder(filePath)` | `open-folder` | `electron/ipc/media-handlers.js:32` | `src/utils/searchResultActions.ts`、`src/utils/genericResourceFolderAction.ts`、`src/utils/ResourceActionHandlers.ts` |

### electron/ipc/import-scanner-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `scanImportCandidates(options)` | `scan-import-candidates` | `electron/ipc/import-scanner-handlers.js:23` | `src/composables/useBatchImport.ts`、`src/composables/useBatchImportCoordinator.ts` |
| `importScanFolderSource(input)` | `import-scan-folder-source` | `electron/ipc/import-scanner-handlers.js:46` | `src/composables/useBatchImportCoordinator.ts` |
| `importBuildFileCandidate(input)` | `import-build-file-candidate` | `electron/ipc/import-scanner-handlers.js:65` | `src/composables/useBatchImportCoordinator.ts` |

### electron/ipc/dialog-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `importSelectFolderSource(input)` | `import-select-folder-source` | `electron/ipc/dialog-handlers.js:398` | `src/composables/useBatchImportCoordinator.ts` |
| `importSelectFileSource(input)` | `import-select-file-source` | `electron/ipc/dialog-handlers.js:417` | `src/composables/useBatchImportCoordinator.ts` |
| `importSourceRelease(input)` | `import-source-release` | `electron/ipc/dialog-handlers.js:444` | `src/components/BatchImportDialog.vue`、`src/composables/useBatchImportCoordinator.ts` |
| `selectExecutableFile()` | `select-executable-file` | `electron/ipc/dialog-handlers.js:139` | `src/components/settings/GameLaunchToolsSettings.vue`、`src/components/settings/GameSettings.vue`、`src/components/settings/SettingFilePicker.vue` |
| `detectLocaleEmulator()` | `detect-locale-emulator` | `electron/ipc/dialog-handlers.js:377` | `src/components/settings/GameSettings.vue` |
| `selectImageFile(defaultPath)` | `select-image-file` | `electron/ipc/dialog-handlers.js:164` | `src/components/FolderCoverPicker.vue`、`src/components/ResourceMetadataForm.vue`、`src/components/ResourcesEditDialog.vue` |
| `selectScreenshotImage(screenshotDir)` | `select-screenshot-image` | `electron/ipc/dialog-handlers.js:195` | `src/components/ResourceMetadataForm.vue`、`src/components/ResourcesEditDialog.vue`、`src/composables/image/useImageCover.ts` |
| `selectVideoFile()` | `select-video-file` | `electron/ipc/dialog-handlers.js:245` | `src/pages/video/AddVideoDialog.vue` |
| `selectFolder()` | `select-folder` | `electron/ipc/dialog-handlers.js:226` | `src/App.vue`、`src/components/GenericResourceView.vue`、`src/components/ResourceMetadataForm.vue` |
| `selectFileWithExtensions(filters, defaultPath, title)` | `select-file-with-extensions` | `electron/ipc/dialog-handlers.js:314` | `src/App.vue`、`src/components/ResourceMetadataForm.vue`、`src/components/ResourcesEditDialog.vue` |
| `selectAudioFile()` | `select-audio-file` | `electron/ipc/dialog-handlers.js:268` | src 非测试文本未检出 |
| `selectNovelFile()` | `select-novel-file` | `electron/ipc/dialog-handlers.js:290` | src 非测试文本未检出 |

### electron/ipc/path-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `getAppRootPath()` | `get-app-root-path` | `electron/ipc/path-handlers.js:70` | `src/utils/PluginManager.ts` |
| `getFileUrl(filePath)` | `get-file-url` | `electron/ipc/path-handlers.js:30` | `src/App.vue`、`src/components/GlobalAudioPlayer.vue`、`src/components/MediaCard.vue` |
| `readFileAsDataUrl(filePath)` | `read-file-as-data-url` | `electron/ipc/path-handlers.js:56` | `src/App.vue`、`src/utils/EpubParser.ts`、`src/components/PdfReader.vue` |

### electron/ipc/theme-package-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `themePackagesList()` | `themePackages:list` | `electron/ipc/theme-package-handlers.js:86` | `src/utils/themePackage.ts` |
| `themePackagesGet(themeId)` | `themePackages:get` | `electron/ipc/theme-package-handlers.js:101` | `src/utils/themePackage.ts` |

### electron/services/game-process.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `launchGame(executablePath, gameName, launchConfig)` | `launch-game` | `electron/services/game-process.js:1115` | `src/utils/ResourceActionHandlers.ts` |
| `launchGameWithLocale(localeEmulatorPath, executablePath, gameName)` | `launch-game-with-locale` | `electron/services/game-process.js:1120` | `src/utils/ResourceActionHandlers.ts` |
| `terminateGame(executablePath, gameName)` | `terminate-game` | `electron/services/game-process.js:1125` | `src/components/GenericResourceView.vue` |
| `getAllWindowTitlesByPID(pid)` | `get-all-window-titles-by-pid` | `electron/services/game-process.js:1130` | src 非测试文本未检出 |

### electron/services/screenshot.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `takeScreenshot(directory, format, quality, runningGameNames)` | `take-screenshot` | `electron/services/screenshot.js:622` | `src/components/GenericResourceView.vue`、`src/composables/game/useGameScreenshot.ts` |
| `getScreenshotsDirectory()` | `get-screenshots-directory` | `electron/services/screenshot.js:627` | `src/pages/SettingsView.vue` |
| `setScreenshotsDirectory()` | `set-screenshots-directory` | `electron/services/screenshot.js:632` | `src/components/settings/SettingFilePicker.vue` |
| `getAvailableWindows()` | `get-available-windows` | `electron/services/screenshot.js:637` | src 非测试文本未检出 |
| `getActiveWindow()` | `get-active-window` | `electron/services/screenshot.js:642` | src 非测试文本未检出 |

### electron/ipc/settings-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `getSaveDataDirectory(mode)` | `get-save-data-directory` | `electron/ipc/settings-handlers.js:32` | `src/utils/SaveManager.ts`、`src/pages/SettingsView.vue` |
| `setSaveDataDirectory()` | `set-save-data-directory` | `electron/ipc/settings-handlers.js:46` | `src/components/settings/SettingFilePicker.vue` |
| `setAutoStart(enabled)` | `set-auto-start` | `electron/ipc/settings-handlers.js:53` | `src/components/settings/GeneralSettings.vue` |
| `getAutoStart()` | `get-auto-start` | `electron/ipc/settings-handlers.js:80` | `src/pages/SettingsView.vue` |

### electron/services/shortcuts.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `updateGlobalShortcut(newKey)` | `update-global-shortcut` | `electron/services/shortcuts.js:285` | `src/components/settings/GameSettings.vue`、`src/composables/game/useGameScreenshot.ts` |
| `checkGlobalShortcutAvailable(key)` | `check-global-shortcut-available` | `electron/services/shortcuts.js:296` | src 非测试文本未检出 |
| `updateShowWindowShortcut(newKey)` | `update-show-window-shortcut` | `electron/services/shortcuts.js:312` | `src/components/settings/GeneralSettings.vue` |
| `setSafetyKey(enabled, url)` | `set-safety-key` | `electron/services/shortcuts.js:301` | `src/App.vue`、`src/composables/useSafetyKey.ts`、`src/components/settings/GeneralSettings.vue` |

### electron/window/video-window.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `openVideoWindow(filePath, options)` | `open-video-window` | `electron/window/video-window.js:239` | `src/utils/ResourceActionHandlers.ts`、`src/composables/video/useVideoPlayback.ts` |

### electron/tray/system-tray.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `createTray()` | `create-tray` | `electron/tray/system-tray.js:205` | src 非测试文本未检出 |
| `destroyTray()` | `destroy-tray` | `electron/tray/system-tray.js:221` | src 非测试文本未检出 |
| `setTrayTooltip(tooltip)` | `set-tray-tooltip` | `electron/tray/system-tray.js:236` | src 非测试文本未检出 |
| `setTrayContextMenu(menuTemplate)` | `set-tray-context-menu` | `electron/tray/system-tray.js:251` | src 非测试文本未检出 |
| `minimizeToTray()` | `minimize-to-tray` | `electron/tray/system-tray.js:267` | `src/utils/SaveManager.ts`、`src/pages/SettingsView.vue`、`src/components/settings/GeneralSettings.vue` |
| `restoreFromTray()` | `restore-from-tray` | `electron/tray/system-tray.js:283` | src 非测试文本未检出 |
| `setMinimizeToTray(enabled)` | `set-minimize-to-tray` | `electron/tray/system-tray.js:300` | `src/components/settings/GeneralSettings.vue` |
| `getMinimizeToTray()` | `get-minimize-to-tray` | `electron/tray/system-tray.js:314` | `src/pages/SettingsView.vue` |

### electron/services/auto-updater.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `checkForUpdates()` | `check-for-updates` | `electron/services/auto-updater.js:185` | `src/components/settings/UpdateSettings.vue` |
| `quitAndInstall()` | `quit-and-install` | `electron/services/auto-updater.js:191` | src 非测试文本未检出 |

### electron/window/pet-window.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `showPetWindow()` | `show-pet-window` | `electron/window/pet-window.js:546` | src 非测试文本未检出 |
| `hidePetWindow()` | `hide-pet-window` | `electron/window/pet-window.js:551` | src 非测试文本未检出 |
| `togglePetWindow()` | `toggle-pet-window` | `electron/window/pet-window.js:557` | `src/components/settings/PetSettings.vue` |
| `isPetWindowVisible()` | `is-pet-window-visible` | `electron/window/pet-window.js:563` | `src/components/settings/PetSettings.vue` |
| `getPetWindowPosition()` | `get-pet-window-position` | `electron/window/pet-window.js:568` | `src/composables/pet/usePetInteraction.ts` |
| `movePetWindow(x, y)` | `move-pet-window` | `electron/window/pet-window.js:578` | `src/composables/pet/usePetInteraction.ts` |
| `resizePetWindow(width, height)` | `resize-pet-window` | `electron/window/pet-window.js:634` | src 非测试文本未检出 |
| `getPetAffection()` | `get-pet-affection` | `electron/window/pet-window.js:616` | src 非测试文本未检出 |
| `savePetAffection(affection)` | `save-pet-affection` | `electron/window/pet-window.js:682` | src 非测试文本未检出 |
| `getPetData()` | `get-pet-data` | `electron/window/pet-window.js:593` | `src/composables/pet/usePetData.ts` |
| `savePetData(data)` | `save-pet-data` | `electron/window/pet-window.js:654` | `src/config/petActivity.ts`、`src/components/pet/PetView.vue`、`src/composables/pet/usePetResourceEarnings.ts` |
| `setPetWindowZoom(zoomLevel)` | `set-pet-window-zoom` | `electron/window/pet-window.js:699` | `src/composables/pet/usePetZoom.ts` |
| `getPetWindowZoom()` | `get-pet-window-zoom` | `electron/window/pet-window.js:708` | `src/composables/pet/usePetZoom.ts` |
| `adjustPetWindowZoom(delta)` | `adjust-pet-window-zoom` | `electron/window/pet-window.js:716` | src 非测试文本未检出 |

### 遗留暴露：未发现对应 handler

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `getPetGamesData()` | `get-pet-games-data` | 全 electron 源码复核未发现 handler；遗留暴露，不应新增依赖 | src 非测试文本未检出 |

### electron/ipc/tab-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `tabCreate(options)` | `tab-create` | `electron/ipc/tab-handlers.js:28` | `src/App.vue` |
| `tabClose(tabId)` | `tab-close` | `electron/ipc/tab-handlers.js:40` | `src/App.vue`、`src/pages/FolderWindowPage.vue` |
| `tabActivate(tabId)` | `tab-activate` | `electron/ipc/tab-handlers.js:52` | `src/App.vue`、`src/pages/FolderWindowPage.vue` |
| `tabGetAll()` | `tab-get-all` | `electron/ipc/tab-handlers.js:64` | `src/App.vue`、`src/pages/FolderWindowPage.vue` |
| `tabNavigate(tabId, url)` | `tab-navigate` | `electron/ipc/tab-handlers.js:76` | src 非测试文本未检出 |
| `openFolderInTab(input)` | `tab-open-folder` | `electron/ipc/tab-handlers.js:88` | `src/components/GenericResourceView.vue`、`src/composables/useResourceLibraryActions.ts`、`src/components/resource-library/ResourceLibraryFolderTree.vue` |
| `captureFolderTabState(input)` | `tab-folder-capture` | `electron/ipc/tab-handlers.js:96` | `src/components/GenericResourceView.vue`、`src/pages/FolderWindowPage.vue` |
| `navigateFolderTab(input)` | `tab-folder-navigate` | `electron/ipc/tab-handlers.js:101` | `src/pages/FolderWindowPage.vue` |
| `folderTabRouteReady(input)` | `tab-folder-route-ready` | `electron/ipc/tab-handlers.js:109` | `src/pages/FolderWindowPage.vue` |
| `folderTabRouteFailed(input)` | `tab-folder-route-failed` | `electron/ipc/tab-handlers.js:114` | `src/App.vue`、`src/pages/FolderWindowPage.vue` |

### electron/ipc/storage-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `listStorageVolumes()` | `list-storage-volumes` | `electron/ipc/storage-handlers.js:60` | `src/components/InsertDriveDialog.vue` |
| `getStorageInfoForPath(filePath)` | `get-storage-info-for-path` | `electron/ipc/storage-handlers.js:67` | src 非测试文本未检出 |

### electron/ipc/storage-binding-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `createStorageBinding(filePath)` | `create-storage-binding` | `electron/ipc/storage-binding-handlers.js:88` | `src/services/BatchImportService.ts`、`src/composables/useBatchImport.ts`、`src/composables/useBatchImportCoordinator.ts` |
| `resolveResourcePath(storageBinding, originalPath, isWebsite)` | `resolve-resource-path` | `electron/ipc/storage-binding-handlers.js:101` | `src/services/ResourceAvailabilityService.ts` |
| `rebindStorage(reference, newPath, expectedOldBinding)` | `rebind-storage` | `electron/ipc/storage-binding-handlers.js:111` | `src/App.vue`、`src/utils/rebindStorageHandler.ts` |
| `bindStorageToResource(reference, binding)` | `bind-storage-to-resource` | `electron/ipc/storage-binding-handlers.js:141` | src 非测试文本未检出 |

### electron/ipc/resource-folder-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `folderCreate(input)` | `folder-create` | `electron/ipc/resource-folder-handlers.js:68` | `src/composables/useResourceFolders.ts` |
| `folderUpdate(input)` | `folder-update` | `electron/ipc/resource-folder-handlers.js:104` | `src/components/GenericResourceView.vue`、`src/composables/useResourceFolders.ts`、`src/types/ResourceFolder.ts` |
| `folderGet(input)` | `folder-get` | `electron/ipc/resource-folder-handlers.js:129` | `src/composables/useFolderHydration.ts`、`src/composables/useHomeContextFolder.ts`、`src/pages/FolderWindowPage.vue` |
| `folderList(input)` | `folder-list` | `electron/ipc/resource-folder-handlers.js:138` | `src/components/GenericResourceView.vue`、`src/components/FolderPickerDialog.vue`、`src/composables/useResourceLibraryFolderTree.ts` |
| `folderDelete(input)` | `folder-delete` | `electron/ipc/resource-folder-handlers.js:151` | `src/components/GenericResourceView.vue`、`src/composables/useResourceFolders.ts` |
| `folderAssign(input)` | `folder-assign` | `electron/ipc/resource-folder-handlers.js:294` | `src/components/GenericResourceView.vue`、`src/composables/useResourceFolders.ts` |
| `folderUnassign(input)` | `folder-unassign` | `electron/ipc/resource-folder-handlers.js:318` | `src/composables/useResourceFolders.ts` |
| `folderChildren(input)` | `folder-children` | `electron/ipc/resource-folder-handlers.js:285` | `src/components/GenericResourceView.vue`、`src/composables/useFolderTree.ts`、`src/composables/useResourceLibraryFolderTree.ts` |
| `folderCoverStage(input)` | `folder-cover-stage` | `electron/ipc/resource-folder-handlers.js:372` | `src/utils/CoverManager.ts` |
| `folderCoverFinalize(input)` | `folder-cover-finalize` | `electron/ipc/resource-folder-handlers.js:385` | `src/utils/CoverManager.ts` |
| `folderCoverDiscard(input)` | `folder-cover-discard` | `electron/ipc/resource-folder-handlers.js:410` | `src/utils/CoverManager.ts` |
| `folderCoverClear(input)` | `folder-cover-clear` | `electron/ipc/resource-folder-handlers.js:422` | `src/utils/CoverManager.ts`、`src/composables/useResourceFolders.ts` |
| `folderCoverStagingPreview(input)` | `folder-cover-staging-preview` | `electron/ipc/resource-folder-handlers.js:444` | `src/utils/CoverManager.ts` |
| `folderSyncTags(input)` | `folder-sync-tags` | `electron/ipc/resource-folder-handlers.js:455` | `src/composables/useResourceFolders.ts` |
| `folderAssignMany(input)` | `folder-assign-many` | `electron/ipc/resource-folder-handlers.js:339` | `src/services/folderCreateImportFlow.ts`、`src/composables/useResourceFolders.ts` |
| `folderMove(input)` | `folder-move` | `electron/ipc/resource-folder-handlers.js:181` | `src/components/GenericResourceView.vue`、`src/composables/useResourceFolders.ts` |
| `folderMoveResources(input)` | `folder-move-resources` | `electron/ipc/resource-folder-handlers.js:210` | `src/composables/useResourceFolders.ts` |
| `folderTreeChildren(input)` | `folder-tree-children` | `electron/ipc/resource-folder-handlers.js:236` | `src/components/FolderPickerDialog.vue`、`src/composables/useFolderTree.ts`、`src/composables/useDescendantScan.ts` |
| `folderAncestors(input)` | `folder-ancestors` | `electron/ipc/resource-folder-handlers.js:245` | `src/composables/useFolderTree.ts`、`src/composables/useHomeContextFolder.ts`、`src/pages/FolderWindowPage.vue` |
| `folderChildCounts(input)` | `folder-child-counts` | `electron/ipc/resource-folder-handlers.js:254` | `src/components/GenericResourceView.vue`、`src/composables/useResourceFolderActions.ts` |
| `folderDeletePreview(input)` | `folder-delete-preview` | `electron/ipc/resource-folder-handlers.js:263` | `src/components/GenericResourceView.vue` |
| `folderTreeSearch(input)` | `folder-tree-search` | `electron/ipc/resource-folder-handlers.js:272` | `src/composables/useFolderTree.ts` |

### electron/window/folder-window.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `openFolderWindow(input)` | `open-folder-window` | `electron/window/folder-window.js:418` | `src/utils/searchResultActions.ts`、`src/components/GenericResourceView.vue`、`src/pages/FolderWindowPage.vue` |

### electron/ipc/favorites-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `favoritesList(input)` | `favorites-list-resources` | `electron/ipc/favorites-handlers.js:36` | `src/composables/useFavorites.ts` |
| `favoriteSet(input)` | `favorite-set` | `electron/ipc/favorites-handlers.js:44` | `src/services/favoriteService.ts` |

### electron/ipc/category-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `categoryList()` | `category-list` | `electron/ipc/category-handlers.js:50` | `src/composables/useCategories.ts`、`src/composables/useHomePackagePreview.ts`、`src/composables/useCategoryRegistryOverlay.ts` |
| `categoryGet(input)` | `category-get` | `electron/ipc/category-handlers.js:55` | `src/composables/useCategoryMembers.ts`、`src/pages/CategoryResourceView.vue`、`src/types/category.ts` |
| `categoryCreate(input)` | `category-create` | `electron/ipc/category-handlers.js:61` | `src/composables/useCategories.ts`、`src/components/category/CategoryEditDialog.vue` |
| `categoryUpdate(input)` | `category-update` | `electron/ipc/category-handlers.js:69` | `src/composables/useCategories.ts`、`src/components/category/CategoryEditDialog.vue`、`src/components/category/center/reorderPlan.ts` |
| `categoryReorder(input)` | `category-reorder` | `electron/ipc/category-handlers.js:77` | `src/composables/useCategories.ts`、`src/composables/useCategoryMoveSession.ts`、`src/components/category/center/myCategoryTree.ts` |
| `categoryResetSystem(input)` | `category-reset-system` | `electron/ipc/category-handlers.js:88` | `src/composables/useCategories.ts` |
| `categoryDelete(input)` | `category-delete` | `electron/ipc/category-handlers.js:96` | `src/composables/useCategories.ts`、`src/pages/CategoryCenterView.vue`、`src/types/category.ts` |
| `categoryMembersAdd(input)` | `category-members-add` | `electron/ipc/category-handlers.js:104` | `src/components/category/CategoryPickerDialog.vue` |
| `categoryMembersRemove(input)` | `category-members-remove` | `electron/ipc/category-handlers.js:112` | src 非测试文本未检出 |
| `categoryMembersList(input)` | `category-members-list` | `electron/ipc/category-handlers.js:120` | src 非测试文本未检出 |
| `categoriesForResource(input)` | `category-categories-for-resource` | `electron/ipc/category-handlers.js:126` | `src/components/category/CategoryPickerDialog.vue` |
| `categoryResourceCounts()` | `category-resource-counts` | `electron/ipc/category-handlers.js:135` | `src/composables/useCategories.ts`、`src/composables/useHomeCategoryEntries.ts`、`src/pages/HomeView.vue` |
| `categoryTagFacets(input)` | `category-tag-facets` | `electron/ipc/category-handlers.js:141` | `src/composables/useCategoryContextTags.ts` |
| `categoryMembersHydrate(input)` | `category-members-hydrate` | `electron/ipc/category-handlers.js:148` | `src/composables/useCategoryMembers.ts`、`src/composables/useCategoryContextMembers.ts` |
| `categoryMembersApply(input)` | `category-members-apply` | `electron/ipc/category-handlers.js:155` | `src/components/GenericResourceView.vue`、`src/pages/CategoryResourceView.vue`、`src/components/category/CategoryPickerDialog.vue` |

### electron/ipc/media-group-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `mediaGroupCreate(input)` | `media-group-create` | `electron/ipc/media-group-handlers.js:434` | `src/composables/useMediaGroups.ts` |
| `mediaGroupGet(input)` | `media-group-get` | `electron/ipc/media-group-handlers.js:443` | `src/utils/searchResultActions.ts`、`src/components/GenericResourceView.vue`、`src/composables/useMediaGroups.ts` |
| `mediaGroupList(input)` | `media-group-list` | `electron/ipc/media-group-handlers.js:448` | `src/utils/mediaGroupSearch.ts`、`src/components/GenericResourceView.vue`、`src/composables/useHomePackagePreview.ts` |
| `mediaGroupListUngrouped(input)` | `media-group-list-ungrouped` | `electron/ipc/media-group-handlers.js:459` | `src/composables/useMediaGroups.ts` |
| `mediaGroupAddMember(input)` | `media-group-add-member` | `electron/ipc/media-group-handlers.js:483` | `src/composables/useMediaGroups.ts` |
| `mediaGroupRemoveMember(input)` | `media-group-remove-member` | `electron/ipc/media-group-handlers.js:483` | `src/composables/useMediaGroups.ts` |
| `mediaGroupChangeRole(input)` | `media-group-change-role` | `electron/ipc/media-group-handlers.js:483` | `src/composables/useMediaGroups.ts` |
| `mediaGroupChangeMain(input)` | `media-group-change-main` | `electron/ipc/media-group-handlers.js:483` | `src/composables/useMediaGroups.ts` |
| `mediaGroupMerge(input)` | `media-group-merge` | `electron/ipc/media-group-handlers.js:483` | `src/composables/useMediaGroups.ts` |
| `mediaGroupSplit(input)` | `media-group-split` | `electron/ipc/media-group-handlers.js:483` | `src/composables/useMediaGroups.ts` |
| `mediaGroupDissolve(input)` | `media-group-dissolve` | `electron/ipc/media-group-handlers.js:483` | `src/composables/useMediaGroups.ts` |
| `mediaGroupSelectScanRoot()` | `media-group-select-scan-root` | `electron/ipc/media-group-handlers.js:511` | `src/composables/useMediaGroups.ts` |
| `mediaGroupStartScan(input)` | `media-group-start-scan` | `electron/ipc/media-group-handlers.js:524` | `src/composables/useMediaGroups.ts` |
| `mediaGroupConfirmCandidates(input)` | `media-group-confirm-candidates` | `electron/ipc/media-group-handlers.js:553` | `src/composables/useMediaGroups.ts` |
| `mediaGroupStartDraftScanFromImportSource(input)` | `media-group-start-draft-scan-from-import-source` | `electron/ipc/media-group-handlers.js:770` | `src/composables/useBatchImportCoordinator.ts` |
| `mediaGroupCommitDraft(input)` | `media-group-commit-draft` | `electron/ipc/media-group-handlers.js:805` | `src/composables/useBatchImportCoordinator.ts` |
| `mediaGroupRevokeDraft(input)` | `media-group-revoke-draft` | `electron/ipc/media-group-handlers.js:794` | `src/composables/useBatchImportCoordinator.ts` |
| `mediaGroupGetByResource(input)` | `media-group-get-by-resource` | `electron/ipc/media-group-handlers.js:703` | `src/composables/useMediaGroups.ts`、`src/composables/useHomeContextGroup.ts`、`src/components/home/HomeResourceContextContent.vue` |
| `mediaGroupReadMembers(input)` | `media-group-read-members` | `electron/ipc/media-group-handlers.js:717` | `src/composables/useHomeContextGroup.ts` |

### electron/ipc/search-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `searchQuery(input)` | `search-query` | `electron/ipc/search-handlers.js:136` | `src/App.vue`、`src/components/GenericResourceView.vue`、`src/components/Toolbar.vue` |
| `searchTagReconcile(input)` | `search-tag-reconcile` | `electron/ipc/search-handlers.js:165` | `src/pages/SearchView.vue` |

### electron/ipc/recommendation-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `recommendQuery(input)` | `recommend-query` | `electron/ipc/recommendation-handlers.js:276` | `src/composables/useRecommendations.ts` |

### electron/ipc/text-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `createTextSession(input)` | `createTextSession` | `electron/ipc/text-handlers.js:170` | `src/services/textReadingService.ts`、`src/composables/useTextReading.ts` |
| `closeTextSession(input)` | `closeTextSession` | `electron/ipc/text-handlers.js:262` | `src/services/textReadingService.ts`、`src/composables/useTextReading.ts` |
| `closeTextCursor(input)` | `closeTextCursor` | `electron/ipc/text-handlers.js:275` | `src/services/textReadingService.ts`、`src/composables/useTextReading.ts` |
| `cancelTextOperation(input)` | `cancelTextOperation` | `electron/ipc/text-handlers.js:288` | `src/services/textReadingService.ts`、`src/composables/useTextReading.ts` |
| `readTextChunk(input)` | `readTextChunk` | `electron/ipc/text-handlers.js:301` | `src/services/textReadingService.ts`、`src/composables/useTextReading.ts` |
| `buildTextIndex(input)` | `buildTextIndex` | `electron/ipc/text-handlers.js:341` | `src/services/textReadingService.ts`、`src/composables/useTextReading.ts` |
| `searchText(input)` | `searchText` | `electron/ipc/text-handlers.js:358` | `src/services/textReadingService.ts`、`src/components/BatchImportDialog.vue`、`src/composables/useTextReading.ts` |
| `updateNovelReadingState(input)` | `updateNovelReadingState` | `electron/ipc/text-handlers.js:375` | `src/services/textReadingService.ts`、`src/composables/useReadingProgressSaver.ts`、`src/types/textReading.ts` |
| `getNovelReadingState(input)` | `getNovelReadingState` | `electron/ipc/text-handlers.js:413` | `src/services/textReadingService.ts`、`src/composables/useTextReading.ts`、`src/composables/useReadingProgressSaver.ts` |

### electron/ipc/database-snapshot-handlers.js

| JS 方法签名 | IPC 精确名称 | 实现定位 | 代表调用方 |
|---|---|---|---|
| `databaseSnapshotCreate()` | `database-snapshot-create` | `electron/ipc/database-snapshot-handlers.js:289` | `src/components/settings/GeneralSettings.vue` |
| `databaseSnapshotInspect()` | `database-snapshot-inspect` | `electron/ipc/database-snapshot-handlers.js:289` | `src/components/settings/GeneralSettings.vue` |
| `databaseSnapshotOpenLast()` | `database-snapshot-open-last` | `electron/ipc/database-snapshot-handlers.js:289` | `src/components/settings/GeneralSettings.vue` |

动态注册已人工补核：media-group 的七个 CRUD 通道通过 crudSpecs 循环注册；database-snapshot 三通道通过局部 register 包装注册。唯一未定位 handler 的主 preload 调用为 getPetGamesData，保留为显式缺口。

## 8. 辅助窗口与诊断接口

| 暴露范围 | 实际接口 | 限制 |
|---|---|---|
| `electron/preload/pet-preload.js` | getPetData/savePetData/getPetResourceCounts/getPetWindowPosition/movePetWindow/getPetWindowZoom/setPetWindowZoom | 冻结最小 API；savePetData 白名单 affection/appetite/sleepiness/libido/coins/lastEarningsTime/affectionLevel/affectionExp，数值校验与钳制；不可复用主 preload 全部文件/数据库能力 |
| `electron/preload/video-preload.js` | openExternal(filePath) → open-external | 冻结最小 API，只有受控外部打开能力 |
| 主 preload 条件诊断 | round23NativeWindowWitness(challenge) → round23-native-window-witness，实际 IPC 参数 `{challenge}` | 受源码条件控制，仅验收诊断，不是正式业务接口；不要添加产品依赖 |

## 9. 维护检查清单

- [ ] 搜索同义业务 service、共享类型、精确通道，写清为何现有接口不够
- [ ] 明确调用窗口/角色、输入验证、返回封套、公开错误码、平台差异
- [ ] 明确写库/写文件/启动进程/删除/广播等副作用，保留对应事务与幂等/并发字段
- [ ] 同步 preload、global.d.ts、共享类型、handler、调用方和事件释放逻辑
- [ ] 增补正常、非法输入、未授权、版本冲突、取消/卸载、跨窗口测试
- [ ] 区分源码实现、测试覆盖存在、实际执行通过、Windows/打包实机验证四种状态
- [ ] 更新本文并记录兼容迁移；不要为了绕过现有校验新增另一条捷径

## 已有实现边界（原文保留，勿重复开发）

以下是历史快照中的实现与归属原文；测试计数、待验措辞及阶段状态保留其原日期含义，最新验证以顶部为准。完整上下文见[interface-registry历史记录](interface-registry-history.md)。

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

### 本轮接口归属（沿现有owner，不另建实现）

| 入口 | 保留的合同与本轮变化 | 不越过的边界 |
| --- | --- | --- |
| `src/utils/localCoverUrl.ts` / `recommendationCoverUrl.ts` | 中性纯格式器及旧名称同函数导出；已有URL原字节、原始路径编码、无效输入空串 | 不替代Electron协议、文件权限或availability owner；不新增IPC |
| `HomeRecentStrip.vue` | 仍只由entries/selectedKey展示并上抛select；源变化与迟到error由本地失败缓存处理 | 不写活动/收藏/资源，不改metadata、SingleImage schema或选择身份 |
| `GenericResourceView.vue` context close | 只更新scoped视觉令牌、44px尺寸和focus；沿现有原生button/关闭及overlay/dock owner | 不增第二个close监听，不改焦点、事件、payload或本地化合同 |
| `recommendation-display-tags-contract.spec.ts` | 八项公开行为验证索引/显示顺序、空缺表、选择排序、变更隔离及公共helper兼容 | 生产服务已恢复基线，不保留延迟分配优化，不把通过当性能改善 |

## 历史快照链接（兼容既有引用）

<a id="历史状态快照2026-10-15-0032-utc控件动效与焦点细化"></a>
- [历史状态快照（2026-10-15 00:32 UTC：控件动效与焦点细化）](interface-registry-history.md#历史状态快照2026-10-15-0032-utc控件动效与焦点细化)
<a id="历史状态快照2026-10-15-0004-utc详情关闭与最近浏览封面"></a>
- [历史状态快照（2026-10-15 00:04 UTC：详情关闭与最近浏览封面）](interface-registry-history.md#历史状态快照2026-10-15-0004-utc详情关闭与最近浏览封面)
<a id="历史状态快照2026-10-14-2319-utc推荐图库与linux本地可用性"></a>
- [历史状态快照（2026-10-14 23:19 UTC：推荐图库与Linux本地可用性）](interface-registry-history.md#历史状态快照2026-10-14-2319-utc推荐图库与linux本地可用性)

### Synthetic-only restore confirmation bridge (2026-10-16)

- `databaseSnapshotInspect()` remains inspection-only (`restoreReady:false`), and optionally returns `restoreOffer` with an opaque sender-bound candidate ID or an unavailable reason. The candidate path never crosses the renderer bridge.
- `databaseSnapshotRestore(candidateId)` / `database-snapshot-restore` returns only `{ok:true,status:"exit-pending"}`. The existing application-exit coordinator owns flush, service stop, cancellation, retry, and final handoff.
- `cancelAppExit()` / `app-exit-cancel` acknowledges cancellation. Finishing and recovery-required requests reject cancellation; the renderer waits for this acknowledgment.
- Restore is limited to actual-renderer-ready, marked Linux synthetic profiles and snapshots beneath the same root, with one session per profile. Default/production/Windows profiles remain unavailable.
- `database-restore-ui-request.js` writes a main-owned durable `.restore-request.json` only after exit preparation and service stop. Cold startup validates it under the profile lock. Selection replacement invalidates prior candidate IDs.
- A queued Electron relaunch cannot be unscheduled. If quit fails after scheduling, retain recovery-required state rather than offering retry/cancel. Background services may already be stopped after post-flush failures.
- Successful restore is established by the cold-start admission and actual renderer-ready receipt, never by the submission response. GUI verification remains separate from focused tests.

### Synthetic restore outcome feedback (2026-10-16)

- `databaseRestoreGetOutcome()` / `database-restore-get-outcome` returns a verified `{initiatingRequestId,requestId,outcome,scope:'database-only'}` or null; no result is available before the startup owner's durable started receipt and actual renderer readiness. Outcomes are `restored` or `rolled-back`, derived from admitted terminal phase.
- `onDatabaseRestoreOutcomeReady(callback)` subscribes to `database-restore-outcome-ready`; the existing main GlobalDialogHost subscribes before its first read and uses its existing NotificationService. Folder windows do not participate.
- `databaseRestoreAcknowledgeOutcome({initiatingRequestId,requestId})` / `database-restore-acknowledge-outcome` accepts only an outcome previously issued to that authorized current main sender. It durably writes `.restore/result-notified.json` without changing pending request, journal, admission, started receipts, or retained databases.
- Read is non-consuming. The host acknowledges only after a notification ID is accepted, deduplicates within its mounted lifetime, and retries an unsuccessful acknowledgment on a later ready signal. Durable acknowledgment suppresses ordinary subsequent boots. Crash between display and acknowledgment may repeat feedback; this is at-least-once-until-acknowledged, not transactional exactly-once display.
- Synthetic-only admission remains unchanged. Default/Windows/unadmitted profiles return no outcome. Feedback failure never revokes admission, triggers rollback, or blocks startup.
