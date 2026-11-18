# 更新记录

> **最新状态：2026-10-17（UTC+08）暂停开发。** 当前源码作为 WIP 存档，等待用户明确恢复。工具栏与 Recent 增量已实现但验收边界不同；最新两列调整仅聚焦测试通过，完整运行中断。整栏玻璃/字号设计被用户否定，相关视觉项重新开放，未完成组件重构；退出崩溃及 Windows 验收仍未解决。详见[暂停交接与验证状态](docs/development-pause-handoff-2026-10-17.md)；该记录优先于下方历史结论。


## 2026-10-16 16:39 当前增量：整栏磨砂与管理器审查（最终门禁通过，待发布）

- 发布基线为开发检查点`a99735c6a306cad76b12d5f24a44a2fe2c4e9507`；本轮产品变更限定两份CSS/测试文件，整栏磨砂替代分散局部capsule，不增加API或数据语义
- main-CVSJNf0X/run-Sa0nWCxG已作Linux原生检查：A/B/D1180、D957与B普通模式通过，退出0；证据`../../evidence/full-width-bars-native-20261016/`。广域77文件/1,193项通过、5跳过，TypeScript/Vite退出0；最终portable768/768文件通过，11,477项通过/26跳过/0失败（11,503总数），591.35秒退出0、TypeScript退出0、2,918文件稳定。收据`../../evidence/full-width-glass-bars-20261016/portable-final-summary.json`
- [资源管理器视觉与交互审查](docs/visual-ux-review-2026-10-16.md)作为后续修复队列，按四个维度区分源码发现和实际原生证据；29项去重记录中S01整栏已验收，其余28项待修/验证；首页/推荐/资源库/用户页大白面板和人物保护带仍待统一，不能因条带完成而关闭更广的工作。审查覆盖不等于全产品验收
- 新提取包main-CVSJNf0X/run-DheUEmrU已验B玻璃主窗/独立root标签和空状态措辞、退出0，收据`../../package-full-width-bars-final-20261016/evidence/package-native-acceptance.json`；并非包内全部场景验收。root含子文件夹行时B工具栏带触及人物头发上缘，既有组合构图仍待审查，不称所有角色区域安全；此前Leaf A/B/D及D957检查保留其限定范围
- 已知间歇性原生SIGSEGV尚未修复，仍阻断稳定发行就绪；Windows未验，不作全项目完成或稳定发行声明。本轮最终全量与限定包证据已齐，文档冻结后待发布5文件开发检查点；审查PDF已于16:35交付，S01之外28项仍待修/验证


## 12:23当前开发检查点：最终门禁通过，待功能分支发布

- main-COmsel6J/run-l8pgErXy退出0：B普通模式初始保持，同一子窗root→child→leaf；B/A/D在1180宽度阅读capsule清晰、页脚安全，D957控件安全换行，人物背景裁剪未改。收据`../../evidence/folder-heading-native-20261016/acceptance-summary.json`；本阶段未验夜间、自定义背景、None或Windows
- 新鲜提取包run-X0bsqfEi已验D玻璃主窗3图片/卡片/页脚、独立root面包屑/child按钮/正确空状态/阅读capsule；子窗聚焦Ctrl+Q关闭双窗、退出0。SQLite完整性ok，4文件夹/9资源/2组5成员、image2归属Leaf保持，六业务表和20夹具未变；未走包内Leaf或全主题矩阵。构建0、831runtime/11config/4thirdparty及ABI121 SQLite探针0，未包含本地诊断Crashpad bootstrap。报告`../../package-folder-heading-final-20261016/evidence/report.md`
- 最终portable768/768文件通过，11,477项通过/26跳过/0失败（11,503总数），579.44秒退出0；TypeScript退出0，2,918文件闭包稳定。收据`../../evidence/folder-visual-polish-20261016/portable-final-summary.json`。本轮门禁已完成并冻结，待基于d87a发布20文件开发检查点；仅解除开发检查点发布暂缓，不代表稳定发行或项目全部完成
- 已知间歇性原生SIGSEGV在更早归属批次已有记录，当前仍未修复；阻断稳定发行就绪判断。本轮全量已通过，可按授权发布明确保留该已知问题的功能/视觉开发检查点；Windows仍未验，12:16连接检查离线且无任务授权


**12:03最新诊断与视觉进度，发布继续暂缓**：本地提取的官方签名/hash已核对Debian调试器依赖未改系统；GDB三次受控“关闭root子窗后Ctrl+Q”均退出0、未捕获信号，仅为未复现，不能称修复。随后视觉CSS1/main-CWUnA67c的run-MzDJKT60在同一子窗实时切换A/B/D后、子窗聚焦Ctrl+Q再次退出139，当前已知问题保留。页脚已验D1180/957、A/B1180和普通B；A/B标题繁忙背景仍失败，最小局部capsule样式后续已有63项测试、审查待完成，不作完整视觉通过结论。本地崩溃转储诊断准备中；此前768文件全量仅对应更早冻结源码，不能视为新CSS门禁。

## 11:44最新门禁：自动测试通过，当前包退出139已复现，发布暂缓

- 最终portable768/768文件通过，11,473项通过/26跳过/0失败（11,499总数），574.58秒；TypeScript退出0，2,918文件闭包稳定。功能分支仍为d87a66e，本轮尚未发布
- 提取包run-57uCC78h普通根/子窗→开启玻璃后同一子窗实时显示D人物，子窗聚焦Ctrl+Q关闭双窗退出0；未走包内Leaf导航。SQLite完整性ok，4文件夹/9资源/2组5成员、image2归属Leaf保持，六业务表及20夹具核对保留；不声称来源DB字节相同。收据`../../package-folder-bridge-final-20261016/evidence/package-native-acceptance.json`
- **当前包已知退出问题**：受控folder-exit-matrix的main-only三次均0；child-closed-first前两次0、第三次139。已完成六次，其余三次暂停作原生诊断。第三次明确先关闭子窗再退出主窗，因此不能归因于“同时清理子窗”；原因尚未证实，发布暂缓排查。当前main-B_WJRCcF及tar未变；证据`../../evidence/folder-exit-matrix-20261016/matrix-stopped-receipt.json`及runs/child-closed-first-3/exit.txt
- 先前成功的实时切换/内容保持收据仍有效，但不能概括当前包退出稳定。淡元数据对比及人物/分页重叠仍待视觉复核，不作最终视觉完善声明；历史139记录保留


**11:35最新有界原生**：run-yF4gGtYE在同一子窗27262997完成ordinary→frosted→ordinary实时切换，Leaf的1张图片与面包屑保持；子窗聚焦Ctrl+Q关闭双窗，实际退出0。DB integrity=ok、image2仍归属Leaf；收据`../../evidence/folder-bridge-native-20261016/acceptance-summary.json`。此前两次139原因仍未确认，正在只读调查；此次成功不证明崩溃原因已修复。该时点全量和新包门禁运行中；最新结果及当前包139复现以顶部11:44更新为准，基线d87a66e未变。

**2026-10-16 11:31退出收据更正**：归属批次首次`run-UYpNk5Fu`退出0，但第二次重启`run-sJQ3QG1D/exit.txt`实际为139；此前将第二次重启关闭窗口等同正常退出的结论撤回。归属持久化/导航观察仍保留，最终提取包退出0为独立有界结果。呈现批次`run-J2u9N1P9`同为139，原因尚未确认；该时点新桥原生刚启动；后来run-yF4gGtYE退出0见顶部新收据，仍不作此前139已修复结论。依据`../../evidence/folder-assignment-native-20261016/run-sJQ3QG1D/exit.txt`，以下旧段落须结合此更正阅读。

## 当前增量：2026-10-16 11:18 文件夹呈现与跨窗外观同步（未发布）

- 已发布基线d87a66e保持不变；本轮限定文件夹frosted局部token和空状态措辞，保留普通模式/人物设置，不扩展归属数据语义
- 初版启动时两种材质的原生呈现已检查，但已打开子窗无法随主窗实时切换；现已实现外观保存成功后的轻量通知，先前225项测试及TypeScript退出0；审查随后发现直接reset竞态缺口，owner已补入口失效保护及回归，最终九spec/226项与TypeScript退出0，独立四spec/118项通过。构建与后续原生、全量、新包门禁待结果
- 前次呈现原生run-J2u9N1P9退出139，不能称正常退出或本轮全部验收通过。证据`../../evidence/folder-presentation-20261016/`及`../../evidence/folder-presentation-native-20261016/`；下方已通过门禁属于此前批次


## 2026-10-16 文件夹交互与资源归属（验证通过，待发布）

- 修正picker/editor交接、父级标签、全局遮罩和窄树显示；创建后只刷新选择器，不自动导入或分配资源
- 修正归属参数及局部状态/写入owner；main-BgB6 Linux已验Leaf归属持久化、三层独立窗口导航和祖先返回、返回主页面及全部窗口关闭；第二次重启进程退出139，见顶部更正
- 广域269文件4,054项通过（5跳过），TypeScript/Vite通过；最终portable767/767文件、11,459通过/26跳过/0失败，562.31秒退出0，TypeScript退出0，2,916文件稳定；收据`../../evidence/folder-ux-integration/portable-final-summary.json`，发布基线仍为6ee9834；提取包main-BgB6已验已有Leaf成员/三层面包屑/图片及子窗聚焦退出双窗、退出0，未验包内新归属或故障注入。先前DBSF失败保留；Windows、搜索64层与主窗关闭保留策略缺口仍在，不能称全树/全平台完成


**16:39当前illustrated迭代，最终全量/发布待结果**：已采用约76–80%卡片视觉槽容纳生成图片，点击图片直接进入资源；图片使用contain，实际绘制面积随原图宽高比变化，不保证80%非透明像素。minimal不变；A/B原人物插画完整放入大槽，保留原不透明背景，不伪称抠图。当前main-CardVNWx的TypeScript/Vite及聚焦319项（14文件）通过；本迭代全量750文件通过、11,162测试通过/26跳过，576.38秒，2,876文件稳定；此前minimal版750文件/11,160通过仅为旧基线。

Linux原生已验D昼夜大图、800×600双列，鼠标点击图片/Tab+Enter/ShiftTab+Space均进入SingleImage资源，标签选择打开inspector，角落更多菜单打开不导航且Escape关闭；A/B白天原人物完整显示。证据`../../evidence/illustrated-entry-20261015/`：d-day-image-entry.jpg、d-night-image-entry.jpg、d-day-image-entry-800.jpg、a-day-image-entry.jpg、b-day-image-entry.jpg，D昼夜截图16:35交付。新迭代未发布，Windows及未列明矩阵未验；此前小图方案及截图仅作沿革。

**17:03最终放大迭代，功能分支发布已核对**：main-DWHVmUFP经CSS调整放大实际主体、压缩caption，无新资产；图片槽约在182px卡片占80%、294px卡片占88%（caption有36px下限），不声称各尺寸普遍90%。聚焦319项/14文件与TypeScript/Vite通过。Linux原生D昼夜1180×812及白天800×600双列已验；SingleImage/novel/game/video绘制边缘完整，昼夜截图16:49交付。证据`../../evidence/illustrated-dominance-20261015/`内d-day-dominant.jpg、d-night-dominant.jpg、d-day-dominant-800.jpg、d-night-novel-edge-check.jpg、d-night-game-video.jpg及native-verification.txt。最终全量750/750文件通过，11,162测试通过/26跳过/0失败（11,188总数），586.33秒、退出0；2,876文件稳定，聚焦319/319与tsc/Vite退出0。收据`../../evidence/illustrated-dominance-20261015/portable-summary.json`对应当前main-DWHVmUFP。runtime提交`45ac1ede6c6f4d3e0acf303039aee25692fd42d1`（父ab75067、树`6adb33cb4da2ff84cac35bec3fcc10888e625d74`）已核对功能分支HEAD；20项payload匹配、2,222基线文件保留，共2,242项、零删除。该精确提交workflow/check均0、statuses为空，仅有本地验证证据；main未动、非正式发行。本次文档为发布后状态补记，不代表新一轮runtime验证；下面576.38秒等结果为此前迭代，不替代本次收据。

**17:37自适应/拖拽功能分支发布已核对**：用户要求分类自适应列数、系统卡片拖拽定位并重启保持，以及仅恢复布局顺序。网格改为auto-fill目标16rem，内部≥376px可两列，足够宽时三/四/更多列；沿用应用全局缩放，不新增分类专用缩放滑条。系统拖拽拟由44px grip、排队reorder/session及resetSystemOrder操作负责，main/renderer共用`shared/system-category-order.json`；仅置换根系统分类槽，保留自定义子树/元数据。初次集成6项旧合同失败及teardown未处理错误已修正，重跑15文件415项通过、TypeScript/Vite退出0；最终全量750/750文件通过，11,185测试通过/26跳过/0失败（11,211总数），577.16秒、退出0；2,877份runtime及harness前后一致，含新增共享JSON。聚焦415/415、TypeScript/Vite退出0，当前main-Cr34n7e4；收据`../../evidence/category-layout-drag-20261015/portable-summary.json`。最终main-Cr34n7e4云端Linux合成数据原生已验：真实grip将图片拖至网站之后、不导航，重启保持网站在图片之前；恢复默认顺序games/software/...，Alt+Up/Down移动及反向操作保持同卡片，名称/资源计数保留，改序后点图片仍打开SingleImage并加载3夹具。宽内容100%三列、Ctrl-minus至83%四列、Ctrl+0重置已验，截图three-columns-final.jpg/four-columns-final.jpg于17:22交付，证据`../../evidence/category-layout-drag-20261015/`含before/after及restart-order-persisted。main/shared JSON同步后原生启动成功、打包glob源码已核对，但没有新发行包验收；Windows仍未验。runtime提交`f3e52a0037711fa10f78a3bae7e3271d613ad97a`（父d58cdea、树`d7f56b77fc8a9be677a177c75f594e07523d382e`）已核对功能分支HEAD；20项payload匹配、2,223文件保留，共2,243项、零删除，main未动。精确提交workflow/check均0、statuses为空，不称远端CI通过。本次为发布后文档补记，不代表新runtime验证或正式发行。

**2026-10-16 08:06当前门禁**：最终结果通知门禁TypeScript退出0；portable762/762文件通过，11,404测试通过/26跳过/0失败（11,430总数），576.68秒退出0，2,910文件稳定；广域45文件783项通过。收据`../../evidence/restore-outcome-integration/portable-final-summary.json`；当前发布基线a46f，本增量待发布。原生/包仍限定成功恢复后的显示、通知持续/手动关闭/不重复及退出；rollback未作原生验收，生产/default/Windows仍禁用。

**2026-10-16 09:08 media-group本地验证通过，待发布**：main-aO8q已作Linux标准跨页组原生检查：显示真实成员名/组主成员回退，跨页成员可用；封面进入正确SingleImage并返回主Novel，显式详情动作打开已关闭侧栏；创建窗口真实名称及全局遮罩完整。第二组创建、退出0/重启后2组5成员保持；导出核对9资源、20夹具文件及来源QA库不变，integrity=ok。证据`../../evidence/media-group-repair-native/`。广域95文件/1,542项、定向222、独立34及59项分别通过，不相加为全量；最终TypeScript退出0；portable764/764文件通过，11,422测试通过/26跳过/0失败（11,448总数），562.15秒退出0，2,913份source/runtime/harness/tests稳定。最后仅修非法category夹具，相关31项及独立4项通过；广域95文件1,542项保留为独立范围。收据`../../evidence/media-group-integration/portable-final-summary.json`；实际提取包main-aO8q已验2组卡片名称/5成员保留、显式打开详情、封面路由到正确SingleImage的D详情、退出0。截图`../../package-media-group-final/evidence/package-two-groups.jpg`及package-cover-route.jpg；仅已有标准跨页组smoke，未验新包创建或自定义分类原生。自定义分类仅自动测试，Windows未验；发布基线422a，本轮未发布。

**2026-10-16 09:30旧宠物桥本地验证通过，待发布**：两份main preload（electron/preload.js、public/preload.js）及语义manifest移除无handler/consumer的getPetGamesData/get-pet-games-data；增加负向断言，旧精确key计数夹具仅按263→262、排除11项后的252→251更新，保留精确语义校验。聚焦149项、广域14文件224项、TypeScript/Vite通过，最终portable764/764文件通过，11,424测试通过/26跳过/0失败（11,450总数），566.45秒、2,913文件稳定；TypeScript/Vite退出0。收据`../../evidence/obsolete-pet-bridge/portable-summary.json`。实际包ASAR两份main preload不再暴露旧桥，隔离pet preload逐字节不变、7 API保留；提取包普通资源启动/退出0已验，截图`../../package-pet-bridge-final/evidence/package-resource-startup.jpg`。这不是pet窗口UI验收，不改变其他宠物API或activityEnabled=false；未发布，基线a7910bd。另在独立副本验既有文件夹原生链，不代表新runtime改动。

## 2026-10-16 本地验证通过、待发布：重启后恢复结果通知

- 复用既有通知host，readiness后交付restored/rolledback，双ID确认及竞态/重试保护；结果保持至手动关闭，不重置旧ack
- main-D91VGN2l合成profile原生恢复成功后通知持续超过40秒，手动关闭、普通重启不重复且退出0；身份收据匹配、四DB完整性ok、原库/回滚副本保留
- rollback为自动测试而非原生验收；最终提取包已验恢复后profile显示/不重复/退出0（非包UI新恢复或原生rollback）；全量运行、未发布，生产/default/Windows保持禁用

## 2026-10-16 本地验证通过、待发布：仅合成profile的恢复确认与冷启动

- 增加显式摘要详情/确认入口，取消保留原库；合成profile通过收据关联恢复请求、冷启动准入与renderer-ready，生产/default/Windows继续禁用
- main-BzzYBaQ-原生确认后退出0并自动重启显示快照资源；主机导出核对live/snapshot、original-retained/rollback及备份、integrity全部符合预期
- 后续普通重启保持恢复资源，resumed:true和renderer-ready关联原请求，Ctrl+Q退出0；无重启后成功toast，不宣称电源故障耐久性或生产恢复完成
- 新鲜`package-restore-final-20261016` tar提取实际二进制main-BzzYBaQ-亦完成有界原生：package-restored-resource.jpg显示快照资源，日志resumed准入及main-renderer-ready匹配request（boot e1a45edc、PID4533），正常退出0。仅验已恢复合成profile的恢复启动/显示/退出，不是从新包UI重新执行恢复，更不是生产恢复；最终全量通过（见下一条）
- 最终TypeScript退出0，760/760文件、11,352通过/26跳过/0失败，569.84秒退出0、2,906文件稳定；独立39/39及engine30/startup21/bootstrap12专用验证通过，当前HEAD93034f，本轮未发布。原生收据见evidence/restore-ui-native-20261016及开发状态

## 2026-10-16 本地验证通过、待发布：阅读进度与导入修正

- TXT修正真实会话owner、默认绑定、初始化与唯一操作ID，保护metadata/state及资源隔离；可选resumeAnchorId精确书签、JSON克隆与等待关闭保存
- PDF恢复实际viewport，EPUB沿既有Novel保存durable CFI；阅读器浮层修正侧栏堆叠，PDF导入提示/预检按目标类型计数
- POSIX恢复适配文件为内部实现，UI/bootstrap未接线；最终tar同版四阅读器有界原生通过（两TXT精确0200、PDF page2、EPUB56%），退出0/SQLite完整性ok，不包含恢复执行验收
- main-DYil60IT类型/构建通过；UTF-8/GB中文TXT精确0200行关闭/重开/重启与直接退出已验。最终755/755文件、11,304通过/26跳过/0失败、542.15秒及TypeScript通过，2,885文件稳定；旧VM allowlist仅两份批准夹具修正；已有最终tar同版PDF/EPUB证据，Windows未验；尚未发布

## 2026-10-15 在制：分类图标主次与主题昼夜色

- 分类图标为主、名称为辅：52px glyph/80px视觉槽；说明可访问但不常驻显示，元信息/动作弱化，保留illustrated；内部≥380px双列恢复中
- 白天浅色、夜间深色沿各自主题；A深海蓝、B鼠尾草森林、D午夜蓝紫替代共用棕底，无新增配色插画
- 分类114项、配色34项聚焦通过；当前`main-CdY9h3e0`云端Linux Electron已检查1180×812和800×600：A/B/D昼夜玻璃人物、D minimal/illustrated切换、普通夜间隐藏人物并恢复全宽；入口打开SingleImage、更多菜单打开/Escape关闭、图标主体选择显示详情；中英文800px双列及长英文Open resources无裁切。证据`../../evidence/category-hierarchy-20261015/`，D昼minimal/夜illustrated截图已交付。首轮全量已终态：750文件749通过/1失败，11,158测试通过/2失败/26跳过，614.77秒，2,876文件稳定；两项均为desktop-rebuild/category-entry-presentation.spec.ts旧期待，仅修测试后6项通过，16:16已启动全量重跑。原生构建之后runtime未改；六张A/B/D截图已交付，D普通及800px中英文证据保留。功能分支HEAD仍ab75067，新批未发布，不声称最终全量通过。A页头月亮区域对比度属此前遗留待润色、未全面审计，Windows未验。发布仍待结果

## 2026-10-15 功能分支更新：导入文本快捷键与取消语义

- 导入runtime提交`f655d6c9d586f23fdd7532e4a1e3271e730d7168`（父e2556b16，树`68093015cdc6327bec0cf2217e02b8320ff09f5d`）已核对功能分支HEAD；10项payload匹配、2,230其他文件保留，共2,240项，main未动、CI workflow/check/status均0。本地全量通过不等于远端CI或项目全部完成；GTK目录空白/候选键盘原生、Windows与完整业务矩阵仍是缺口
- 文本输入Ctrl/Cmd+A不再重新选择排除文件，66项聚焦通过；首次749文件全量保留3文件/50旧源码摘要失败，精确hash守卫经审查更新，未放宽校验
- 取消按请求归属检查走既有一次清理，不扫描/保存/创建组草稿，保留真实错误及可重开；10文件244通过/13Windows专用跳过
- TypeScript/Vite及最终749/749文件全量通过：11,179测试11,153通过/26跳过/0失败，600.54秒、退出0；2,851份runtime及harness摘要不变。14:40原生Cancel干净关闭、重开到chooser第1步已验；GTK空白目录仍阻止候选键盘原生验收，键盘仅有DOM测试，非通用GTK修复；本轮已核对发布f655d6c9

## 2026-10-15 功能分支更新：D实验性2.5D与本机四时段

- 默认关闭的characterMotionEnabled，仅D玻璃主题背景激活；A/B静态、普通/用户壁纸/None不启用，静态/动态原子替换
- 两张原型同字节RGBA进入563项主题资产；设备本地时间驱动晨/昼/昏/夜，保留减少动态/生命周期逻辑
- 设置16项、场景102项（含15）及TypeScript/Vite通过；新全量748/748文件、11,129通过/26跳过/0失败（11,155总数），601.37秒、退出0，2,850份runtime一致；Linux已验启用/关闭、重启保持、1180/800头身配准及右侧可见，原生短录屏已交付
- 已核对发布`e2556b16aa4346ad0d033da715aa6749d20545c4`（25项payload、2,214保留、2,239总数；main未动、CI0）。不是Cubism，无眨眼/真实3D；Windows与原生全部时段/生命周期未验。下方746文件通过属于此前基线

## 2026-10-15 功能分支更新：玻璃人物与纯色模式配对

- 恢复A/B规范人物v5、保留D v3；玻璃显示人物场景，普通模式使用干净纯色底，保留用户壁纸
- 卡片采用外层统一局部玻璃（白天44%、夜间40%、18px blur），内层透明；分类minimal/illustrated独立，8张专用PNG保留，未匹配类型改用主题语义图标底板
- 修正普通模式详情/选中卡片不透明度、快速设置后导航保存与分类caption；保留既有资源封面、保存事务、侧栏及双列布局owner
- 当前main-Bw5zeFSe聚焦39/49/106项、TypeScript及Vite通过；D昼夜玻璃/夜间普通无人物Linux原生配对已验，新全量746/746文件通过，11,133测试中11,107通过/26跳过/0失败，599.76秒、退出0；最终manifest已闭合：2,842文件不变、零差异，收据portable-summary.json。前版745文件、11,087通过/26跳过已保存，不冒充当前全量结果
- 功能分支runtime提交`ee52689cf0351b75ba9fd0045b75dc45f0da150a`已于13:45 UTC核对远端HEAD；树`edce6e6a5eb552135e90bd95f646014c72acec91`，97项payload匹配、2,136项基线文件保留，共2,233项、无意外变更。该提交workflow/check/status均为0，只有本地全量通过证据，不称GitHub CI通过；main未动、非正式发行。Windows原生/新安装包待验，旧缩放条纹未定因；独立2.5D原型尚非Cubism，无眨眼或真实3D

建议提交说明：`完善人物玻璃与纯色配对，统一分类插画回退和局部表面`
