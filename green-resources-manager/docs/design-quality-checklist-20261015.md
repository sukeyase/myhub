# 藏宝箱：设计与功能优化清单

检查日期：2026-10-15（UTC+08:00）；本清单截至06:18（2026-10-14 22:18 UTC）

本轮结合 Apple 设计参考、frontend-design、interface-design、review-animations、animation-performance，检查当前源码、资产清单及 Linux 实机画面。五项技能只在本项目本地安装；远端技能上传于95/187取消，未创建技能tree/ref，不宣称远端安装完成。

## 最新状态快照（2026-10-14 22:18 UTC）

- 最近已发布开发基线为`705d93b7943f09dc6e692676faf1876218ea74e2`，树`d05c8884687cf074a6ecf1b7fa937c6a7765c9f6`。本轮modal/select冻结清单`../../../evidence/modal-select-final/snapshot-manifest.json`包含8条源码/测试路径；加本次3份状态文档共11条待发布路径。尚未宣称本轮提交、主分支合并或正式发行
- 本轮沿现有资源编辑弹窗修正视口边界、底部动作和标签区，沿共享`FunSelectSlot`修正裁切祖先内上下放置、可用高度及菜单内部键盘滚动。modal定向普通129项/shuffle129项、select定向普通48项/shuffle48项通过；各批范围不相加为全量。全局TypeScript退出0，新鲜Vite构建退出0，入口`main-mQMw4_Vp.js`；2,763份新鲜同步运行时文件匹配
- **最新实际portable聚合仍非全绿**：716文件（715通过/1失败），10,712测试（10,685通过/1失败/26跳过），退出1，823.87秒；运行前后源码清单完全一致。唯一失败是`recommendation-performance.spec.ts`的PERF-03，100k真实核心查询8012.672341ms超过原6000ms预算，不是modal/select UI用例失败。证据`../../../evidence/modal-select-aggregate-retry/verification-summary.json`及同目录`portable.json`、`portable.log`、`portable.exit`、`before.manifest`、`after.manifest`
- 先前隔离性能17项通过，50k为2834.9ms、100k为5842.4ms；聚合后单次PERF-03诊断退出0，1通过/16项因筛选有意跳过，查询5637.8ms。这些局部通过均不覆盖上述聚合失败，不证明性能稳定或因果提速。诊断availability3044.9ms，SQL934.6ms/18次（games434.6ms、tags499.7ms），decode408.9ms、tagBatch951.3ms、preAvailability138.3ms、postAvailability30.0ms、scoreAndGroup419.2ms、finalRank182.4ms；分阶段计时可能嵌套，不相加。报告`../../../evidence/modal-select-aggregate-retry/performance-diagnostic.log`只用于下一步有界定位，原预算不放宽
- 本轮Linux原生报告`../../../evidence/modal-select-final/native/native-report.md`及9张图片：A主题800×600靠底触发器向上打开，完整可滚动菜单在滚动区内；End只滚菜单而不移动外层表单，Home+Enter选择Unity，触发器移到顶部后向下打开并保留值；第一次Escape只关菜单且保留值，第二次取消未保存弹窗，游戏列表仍空。D主题800×600上下限、双列与页脚有界；B/D主题1170×810浏览/自定义封面次要动作可读、不可用动作禁用。未添加资源或运行exe
- 较早六路径modal修正的`../../../evidence/modal-action-next/native/native-report.md`另有A主题800×814边缘及放大后单列、标签/页脚可达证据；未测具体缩放比例，不能称200%认证。该早期画面不代替最终select原生证据；当前有界通过也不是全部资源类型、语言、状态、读屏或平台矩阵完成
- 原生退出保留异常：旧`main-B7hnbk1r.js`交互PID3526在清理期间/之后报告SIGSEGV，原因仍未定位。当前交互PID3622的同终端退出码为0；独立新配置baseline PID3723及modal PID3823均退出0，持久退出状态/日志见`../../../evidence/native-shutdown-diagnostics-20261015/report.md`。后续未复现不等于修复旧崩溃，也不证明select变更与崩溃存在因果。DBus及Ctrl+F12注册警告保留，不据此推断快捷键被谁占用
- 早期`modal-action-next`聚合为发现原生问题后有意停止、退出130；`modal-select-final`聚合丢失会话，没有可用最终聚合计数。两次不完整记录保留，不写通过；只有上述独立`modal-select-aggregate-retry`是本轮完成的聚合终态。21:23的713文件全通过仅属上一基线，不继承到本轮
- portable仍有明确选择边界：6个历史缺失材料组及5个整文件Windows组NOT RUN，混合套件26项跳过保留；不是无排除完整套件。22:07 UTC最近环境复查Windows仍离线，Windows真实原生NOT RUN；AppImage实际FUSE挂载、原创提示音真实听觉/端到端音频验收仍NOT VERIFIED
- 已有tar.gz与提取AppRun证据仅覆盖上一705d93b基线包；本轮8路径补丁没有新包，不能继承旧包smoke/ASAR验收。恢复执行、私有自动更新/公开feed继续禁用，技能上传仍暂停；已批准A/B/D素材、具名引擎标记、静音语义与既有数据/退出owner保持。五项后续设计审计均为待实现，不混入本批完成项

本次文档维护只修改这3份既有状态文档，未运行测试/构建、操作GUI、上传或提交。以上计数与原生结果来自冻结证据及主任务回报。以下历史收据原样保留（标题注明历史）；其中“当前/最新/待验”只描述当时版本，当前状态以上述快照为准。

## 当前五项设计落实情况（2026-10-16核对，保留验收边界）

| 原缺口 | 已有实现 | 尚需区别的证据范围 |
| --- | --- | --- |
| 推荐容器硬编码色 | RecommendationSection图库/加载/空/错/确认态已用语义令牌 | 完整主题/状态对比度矩阵不可由迁移自动推定 |
| 清反馈确认键盘 | modalFocus焦点/隔离、双向Tab/Escape/恢复及body Teleport已实施，取消不清除/确认恰一次 | 历史冷导入准备修正及定向79普通/shuffle保留；不等于所有对话框全部验收 |
| 推荐封面回退 | RecommendationCard已复用AppIcon，media group沿resource-view | 不替换批准图片或资源payload；更多失败/类型样本继续补 |
| 本地封面URL | recommendationCoverUrl已处理编码、已存在URL保留及非法输入拒绝 | 盘符/UNC字符串测试不等于Windows原生加载 |
| 详情四语言 | DetailPanel指定收藏/关闭/缺文件/评价标签已沿四locale本地化 | 用户内容/自定义标签不变，不等于全部可编辑详情验收 |

依据[接口实现记录](interface-registry.md)及其中recommendation-gallery-next收据；以上项目不再列为“未实现”。紧凑密度、长chip及图标光学调整仍须具体画面；后续media-group实际原生生命周期计划使用可丢弃QA数据，尚无该新轮完成证据。未使用getPetGamesData主窗口暴露面已在09:21候选移除，负向/精确合同及149聚焦、14文件224项和类型/构建通过；包普通启动/退出已验，最终764文件/11,424通过/26跳过、566.45秒、2,913稳定，类型/构建通过；发布待执行，未作宠物窗口原生验收。

## 历史设计路线图（原文保留；“五项均待实现”仅为当时审计）

只读审计`../../../evidence/remaining-design-audit-20261015.md`确认以下源码缺口；本轮没有实施或原生验收这些修正。它们不重新打开已完成的分类中心/共享分类图形迁移，也不重复本轮modal/select owner工作。

1. `RecommendationSection.vue`图库容器及loading/empty/error/确认态仍有硬编码配色：仅迁移既有语义令牌，保留几何、网格和事件；补A/B/D及暗色状态原生样本
2. 推荐“清除反馈”确认缺少完整键盘模态语义：沿既有focus/isolation工具补角色、名称、初始焦点、Tab/Shift+Tab、Escape和恢复/卸载清理，验证实际背景隔离；取消绝不清除、确认仅发一次，不全局重构所有对话框
3. `RecommendationCard.vue`封面回退仍使用独立图形：映射已有可信类别图标及未知回退，保留资源payload、自定义标签和批准资产；补缺封面/失败封面与真实尺度样本
4. 推荐本地封面URL直接拼接未编码路径：以窄范围纯工具处理明确的POSIX/盘符/UNC形状及#/%/空格/非ASCII，避免双重编码，POSIX问号另测；保留已有URL/回退，不修改用户文件。现有缓存/IPC helper不是已认证通用替代，Windows字符串测试不算Windows原生加载通过
5. 活动`DetailPanel.vue`收藏/关闭/错误/评价等内建控件仍硬编码简中：沿既有四语言locale归属补可见及可访问名称，保留用户内容与自定义动作标签；补窄栏/长文案原生检查，不重做已修布局

执行顺序为本轮冻结后分别做令牌、确认键盘、回退图形、URL编码、详情本地化；每项分别记录实现、定向测试、Linux原生、Windows及包/发布状态。紧凑图库密度、长chip裁切及广泛图标光学校准仍需具体画面证据，不作为已确认缺陷或已实现工作。

接口责任见[modal/select归属](development-status.md#当前modalselect接口归属与后续边界2218-utc)。

## 历史共享控件与提示音快照（2026-10-14 21:24 UTC）

- 最近已发布开发提交`2c561b72e5faad1cd45c0cfe0c017c16a9eb1162`，树`3ccc4ddef9551a32fe132e28bf0fe6bf04b44d00`。本轮清单`../../../evidence/interface-cues-select-next/owned-paths.json`为29条已有归属路径，加3份状态文档共32条（含4项删除）；尚未发布或正式发行
- 共享select改为44px主题化控件，保留键盘、ARIA、Escape及真实值语义，聚焦普通117项与shuffle117项通过。原创源码生成界面提示音并退役3个旧MP3，聚焦42项通过；中性引擎fallback后旧default.png源/包payload退役，聚焦11项通过。各批不是全量成绩，不相加
- current controlled loader已恢复28项及31项回归；历史6项仍受缺失材料阻断（5项收集失败、1项缺失历史compile），未伪造历史源码或把历史缺口改为通过。本轮portable聚合于21:23结束，退出0、JSON success=true：713个文件全部通过，10,690测试（10,664通过/0失败/26跳过），850.34秒；前后源码清单完全一致。713为实际文件数，JSON numSuites=2600包含describe层级，不作文件数使用。上一portable冷态navigation失败现已在本次聚合通过，不再仅有定向证据；旧10,612/1/26保留为历史
- **绿色结论仅限所选portable层，不是无排除完整套件或正式发行通过**。6个历史组及5个整文件Windows组明确NOT RUN，混合Windows相关26项跳过仍保留（含此前1项）；Windows真实原生NOT RUN。历史缺失证据、恢复执行、完整平台/状态矩阵与性能稳定性不能由此关闭
- 全局TypeScript退出0，新鲜Vite构建退出0（13.61秒，`main-DPAVvFAn.js`）。六个运行时目录新鲜同步，2,760份文件匹配；当前public/dist中4个退役文件均不存在，旧运行时移到应用之外。这不同于上一批overlay，亦不代替包内GUI验收
- Linux D主题实际Add Game下拉已验证44px圆角触发器、主题焦点/弹层、16px图形；键盘定位Source Engine后Enter提交并关闭菜单，第一次Escape只关菜单且保留对话框/值，第二次Escape关未保存对话框，空Game列表保持。A/B/D真实菜单均已确认（截图01/05/06）。实际800×814最小窗截图07发现既有弹窗边缘裁切：表单左侧越出窗口，右侧标签区被切；窄窗验收仍开放，后续单独modal修正待做，不能写成响应式通过。未运行exe或保存QA资源
- 原创提示音已有源码/包及自动测试证据，但尚未建立听觉试听结论；下拉GUI验证不等于真实截图/成就流程的端到端声音捕获证据。A/B/D素材身份、具名引擎标记及用户静音语义保持；来源/许可未核实的其他素材不因此获得认证
- 新Linux tar.gz与AppImage构建均退出0，实际ASAR及提取后外层完整清单确认`default.png`、`unlock.mp3`、`camera.mp3`、`achievement.mp3`均不存在，配置备份未打入；关键bootstrap/preload/renderer/config/path源码匹配冻结版本，两包app.asar和Electron可执行文件哈希一致
- 两包提取运行时Electron29.4.6/ABI121与内存SQLite SELECT1均退出0；构建采用私有复制依赖，无安装/重建/下载或发布。ABI探针之外，主任务已通过真实GUI完成新tar与提取AppRun原生smoke：均退出0，app/db/window/page/preload=true标记齐全、current ASAR URL正确，无fatal标记或残留应用窗口；受限文件核对确认两份隔离根各有11个配置及430080字节SaveData/database.db。Ctrl+F12注册false警告仍在，硬编码“占用”提示不证明其他应用持有快捷键；AppImage FUSE挂载未验，Windows NOT RUN，optional disguise缺失及Ruffle Windows-only边界保留

证据：`../../../evidence/interface-cues-select-next/native/native-report.md`、同批owned-paths清单；新包报告位于工作区`../../../package-interface-cues-20261014/evidence/report.md`及其清单/日志。聚合已按上述713文件/10,664通过/0失败/26跳过完成且源码清单一致；两包提取后原生smoke已通过，文件证据另见`../../../package-interface-cues-20261014/evidence/native-data-root-probe.txt`；A/B/D菜单已验，800px弹窗裁切为未闭合缺口。恢复执行与私有自动更新继续禁用，技能上传暂停；不以Linux有界测试宣称正式发行或主分支合并。本次32条发布快照包括29条归属路径（含4项删除）及3份状态文档；接下来的800px modal裁切修正不纳入该快照，不继承本批构建/聚合/包证据。本次只更新3份状态文档，无其他路径编辑、测试/构建或上传。

## 历史portable与引擎快照（2026-10-14 20:58 UTC）

- 最近已发布开发分支提交为`fa1913bc3746b73d957e72393fbf320c6e8ab217`，树`73bb27df90a5d32df9f5a8f09d70ba1f9dbaad7f`。本轮21条路径快照见`../../../evidence/portable-next-batch/snapshot-manifest.json`，涵盖路径/IO边界、portable夹具、测试专用harness修正及中性引擎fallback；加上1条navigation测试准备修正与3份状态文档，本次冻结发布范围共25条路径；仍未宣称新提交生效，不是正式发行或主分支合并
- 完整portable聚合实际结束：708文件（707通过/1失败），10,639测试（10,612通过/1失败/26跳过），876.79秒；证据`../../../evidence/portable-next-batch/portable.json`。唯一失败为`round23-app-shell-navigation-componentization`的“十类资源路由仍可达，且资源视图与资源库保持不同路由”遇到原5秒超时，现象与冷态导入成本一致，现已仅在该测试文件修正fixture/setup，原46个完整测试名称与全部断言保留，普通46/46及shuffle种子20261015的46/46均通过，0失败/跳过；这是该失败的定向闭环。修正后尚未运行新聚合，**最后实际portable仍为10,612通过/1失败/26跳过**，不能从局部通过推算聚合全绿
- 该portable选择有意未运行6个历史缺失材料收集文件及5个整文件Windows组；混合套件26项跳过包含此前1项。Windows真实原生仍NOT RUN；这些未运行/跳过不是通过，也不能把portable结果称为无排除完整套件。主任务已核对冻结portable运行前后源码清单完全一致；此一致性不包含后续navigation测试准备修正
- 两处测试类型修正后全局TypeScript退出0；navigation测试准备修正后的最终TypeScript复查也已退出0（20:59 UTC）。Vite退出0、14.01秒，入口`main-YhyqkUx3.js`。2,762份源码到运行时文件匹配，但overlay同步不证明旧哈希dist文件已删除；构建通过不替代新包验收
- Linux原生A/B/D实际Add Game菜单已确认CryEngine/Source Engine使用中性软件图形，Unity/Unreal/Godot具名标记保持；A主题实际选择CryEngine生效并关闭菜单，随后取消合成QA草稿，未运行exe、未保存资源。4张JPEG与`../../../evidence/portable-next-batch/native/native-report.md`为有界证据，非Windows或完整状态矩阵
- 旧`default.png`已不再用于此活动fallback，但磁盘/包内仍保留，不能说已删除payload。默认3个MP3仍活动；素材来源、许可与产品声音决策未闭合。下拉控件仍有黑色方框、橙色焦点及白色弹层等主题不一致，属于另批共享控件样式工作，不把引擎fallback替换当成下拉视觉修复
- 上一无排除完整UI套件仍为10,502通过/125失败/1跳过，后续冷态fixture与单复数仅有定向结果；当前portable选择与库存不同，不把两个套件作同口径增减比较。Windows、历史材料、性能稳定性、恢复执行禁用、私有更新禁用及技能上传暂停边界继续保留

本节记录21路径快照、1条navigation测试准备修正及其有界证据；该后续修正没有生产变化，未另作生产构建，也没有修正后新聚合。接下来的共享控件UI/音频实现不属于本次25路径发布，不能自动继承本次构建/原生结果。本次只更新3份状态文档，没有源码/测试编辑、运行测试/构建或上传。

## 历史UI快照（2026-10-14 20:30 UTC）

- 上一批19条owner/合同/状态路径已于19:51发布并核对，提交`8c0b8ac7d20d8680cd5030dfac27686c1a39875a`；check-runs为0，不等于CI通过。本轮发布范围为17条源码、测试及locale路径（原16条UI路径加1条round4c测试准备修正）及3份状态文档，共20条路径，按`settings-visual-publication`冻结快照交接；尚未宣称新提交/tree/ref生效，不是正式发行
- Archive、Images、Novels、Pet、Updates五面板四语言正文及控件已沿既有A/B/D令牌统一。Archive局部50项、媒体面板63项、服务面板29项通过，各批可能重叠，不累计为全量成绩；根任务串行TypeScript退出0、生产构建退出0（15.11秒，`main-BpjI3yu3.js`），2,758份运行时文件哈希一致
- Linux原生18张JPEG记录代表性A/B/D、英文/简中/繁中/日文、800px窗口及998px窄内容容器；实际131%缩放所见区域无横向裁切，不是200%认证，也不是五面板×四语言×三主题×全部状态的完整矩阵。800px截图02为设置抽屉覆盖态，不作为正文布局证明
- 本地化Archive保持输入焦点、未blur/未点Save即正常退出，重启确认合成草稿保留；未读取真实密码。Updates只调用已核实的私有构建本地禁用响应，繁中反馈可见并正常退出；未联网检查、下载/安装或打开手动下载链接
- 英文Archive计数与保存反馈单复数已针对0/1/2修正，仅更新`en/settings.json`及Archive locale设计测试，定向28/28通过；20:30最终原生A主题英文界面已确认`1 password`，截图`19-a-archive-final-singular.jpg`。D主题滑块拇指对比度仍需共享控件复核。令牌计算的按钮对比度不等于原生像素认证；代表性截图不能关闭读屏、完整状态/缩放/主题矩阵或最终设计认可
- 19:52首次UI全量中断，没有最终JSON/退出码，部分证据保留，不算完成。独立重试`full-suite-settings-visual-retry-20261015`于20:22:05结束：716文件（697通过/19失败），10,628测试（10,502通过/125失败/1跳过），1029.58秒；2,108份源码清单在运行前后一致（source_diff_exit=0），仍非全绿。对比owner快照134失败：10项解决（9语义合同及100k性能）、1项新增、124项不变（123历史及50k性能）；此源码一致性不覆盖之后的定向修正或portable工作副本
- 新增失败为`round4c-shell`冷态SettingsView动态导入触发原5000ms测试超时；现仅调整fixture准备阶段，保留全部12用例及71行断言，普通12/12及shuffle种子4214的12/12均通过，没有提高超时、跳过用例或改变生产代码。证据：`../../../evidence/settings-visual-native-20261014/round4c-setup-report.md`。19:44 owner快照10,395通过/134失败/1跳过保留为历史；最后实际完整成绩仍为本轮10,502通过/125失败/1跳过，后续fixture修正仅有定向证据，不能推算新全量
- 单复数修正后最终前端构建`main-CrzMuoho.js` 20.28秒、退出0，676份dist文件哈希一致（此范围不同于前述2,758份完整运行时核对）；根任务串行最终TypeScript于20:28完成，`final-tsc.exit`为0、日志为空。原18张原生截图对应单复数修正前的`main-BpjI3yu3.js`，第19张最终英文计数截图对应`main-CrzMuoho.js`，前端dist 676份匹配，单数文案原生确认；不把旧图当作新文案验收
- 剩余失败只读审计精确识别123项历史失败/11文件及6个零测试收集失败；其中23项仍被portable选择，这是选择清单算术，不是已执行portable通过。平台、路径/工具夹具、历史材料缺失须分别处理；Windows仍离线未验，恢复执行禁用，性能50k/100k预算与美术来源/许可边界仍未闭合
- 私有构建自动下载/安装及公开feed仍禁用，发布链接保持预期`sukeyase/resourcemanage/releases/latest`。技能上传取消后暂停、旧95/187记录保留；不宣称远端技能安装完成、正式新包或主分支合并

本轮证据：工作区`../../../evidence/settings-visual-native-20261014/native-report.md`及18张JPEG、`settings-visual-publication/manifest.json`、`remaining-failure-triage-20261015.md`（后续路径相对同一evidence根）；完整重试结果见`../../../evidence/full-suite-settings-visual-retry-20261015.json`及同前缀日志/源码前后清单；后续冷态fixture与单复数修正已有上述定向通过证据，修正后新完整聚合未执行。其他portable helper/path及engine fallback下一批工作副本不纳入本次20条UI发布，亦无其聚合通过结论。上述原生观察仅对应冻结`main-BpjI3yu3.js`；后续编辑不能自动继承此验收。本次仅更新3份文档，没有执行源码/测试修改、构建或上传。

## 历史owner与合同快照（2026-10-14 19:47 UTC）

- 上一批19:17全量历史快照（不是本轮五面板修正后的全量）：709文件（692通过/17失败），10,457测试（10,333通过/123失败/1跳过），802.13秒、退出1；2,098份源码清单前后完全一致，**仍非全绿，不是正式发行验收通过**。对比前一design-final快照150失败，27项失败身份已解决、0项新增、123项保持不变；本次结果来自实际完整运行，不是局部测试数相减推算
- 本轮 `full-suite-settings-owners-20261015` 于19:44:27结束：713文件（691通过/22失败），10,530测试（10,395通过/134失败/1跳过），868.96秒、退出1；2,105份源码清单在本次运行前后一致（source_diff_exit=0）；此一致性不涵盖之后的合同修正或下一批UI工作副本。对比上轮123项失败：123项不变、11项新增、0项解决；所有新增owner套件在本次全量通过，仍非全绿
- 全量新增9项为canonical preload语义合同消费者拒绝四个新回调专属disposer。现仅修改独立`scripts/preload-semantic-contract.json`四行清理预期及`src/tests/round23-canonical-preload-semantic-contract.spec.ts`，新增40个受控反例；四个受影响套件73项与既有运行时preload 75项，共5文件148项通过，9项新语义失败均在定向重放解决。解析器、harness及生产实现未改；继续拒绝错误channel/callback/disposer、removeAllListeners和提前IPC。证据见`../../../evidence/service-settings-exit/canonical-preload-repair.md`
- 该合同修正后尚未跑新全量，最后实际全量仍为10,395通过/134失败/1跳过，**不能推算为125失败或宣称全绿**。完整聚合验证留待下一UI批次就绪；另2项性能为50k 3075.1ms与100k 6015.4ms，超过原3000/6000ms预算；共享主机窗口存在波动，不宣称已确定环境因果、整体退化或稳定达标
- 五个剩余面板Archive、Images、Novels、Pet、Updates现均已实现显式退出owner；SettingsView采用12-owner显式映射，preload更新订阅返回回调专属disposer。没有给未知owner返回成功，也没有增加重复最终设置写入器
- Archive专项6文件52项（含2文件30项新聚焦测试）、Images/Novels 2文件29项、Pet/Updates 1文件18项通过；各批覆盖重叠，不相加。部分worker末次类型检查被资源压力终止137，不算通过；随后主任务串行最终TypeScript与构建均退出0，入口`main-CW5GFL4g.js`，2,755份运行时文件哈希一致
- Linux A主题1178×814英文壳隔离副本已验证五面板普通Ctrl+Q退出。Archive仅用合成密码草稿，未blur退出/重启保留、删最后一行为空列表退出/重启保留、切换分类后草稿保留均通过；每次退出以新窗口清单确认，没有强退。8张JPEG属于此轮证据，不读取用户真实密码
- 原生范围不包含待完成IPC、文件对话框中断、失败注入、abort/retry或监听器隔离；这些是聚焦自动测试范围。Pet未启用美术，Updates未检查/下载/安装更新或打开发布页。五面板英文壳下仍有中文硬编码，Archive配色/嵌套留白/输入标签缺口仍待单独视觉与本地化批次，不把生命周期修正写成视觉认可
- 本次保持不变的123项历史失败按文件归组：恢复preparation/request-file/target-inspection共73项，restore-journal-store 24项，batch-import-cdp-runtime-driver 13项，message-center-r4-visual-harness 3项，video-url 3项，folder-cover-cache 2项，r5-path-resolution 2项，temp-dir 2项，packaging-config-filter 1项；另有6个历史缺失依赖/模块收集失败文件、零测试，不另计入123项。平台/路径/历史夹具限制仍需逐项处理，不能统称全部已验证
- 上次冻结全量作为历史保留：704文件（682通过/22失败），10,389测试（10,238通过/150失败/1跳过），退出1，826.34秒；2,091份源码清单前后完全一致。以下局部修正与本次完整运行分别记录范围
- 上次快照的新失败中20项属于共享可信VNode图标消费者/源码合同迁移，另1项50k性能为3069.3ms超3000ms，1项文件夹菜单为原5000ms超时。图标合同后续3文件124项及TypeScript通过，保留图形、键值、尺寸、安全与失败注入要求；这只是对应范围的修正，不是全量或原生视觉验收
- 文件夹菜单将不变依赖的动态导入移至模块收集阶段，真实挂载/菜单/载荷断言及原5000ms限制保留；2文件13项通过，交互144.4ms，收集5.95秒。未改生产逻辑，也未放宽超时
- Linux原生已验真实冷启动首次直接播放90秒WAV、800/1180页脚换行与控件完整、播放列表Escape与恢复入口；A/B/D共享分类图形已做有界观察。未覆盖所有图形×尺寸×主题组合、完整分页夹具或推荐图库真实卡片
- 分类可信图标ID校验修正：5文件145项及TypeScript通过；只对精确注册ID豁免旧16码点文本上限，保留自定义文本限制。修复构建 `main-WfLw0pws.js` 的2,744运行时文件已核对；原生打开既有单图分类无错误提示、实际保存成功，截图16–17
- 个性化标签/控件重叠与旧占位示例已局部修正，5文件27项及TypeScript通过；同一修复构建的英文1178宽窗与800窄窗原生无重叠，截图18–19。General原布局不变；并非四语言/全部缩放矩阵通过
- 旧构建Personalization退出出现 `EXIT_PREPARE_FAILED`（截图20），18:52切回General正常退出仅为当时临时路径。现已完成真实owner、image picker已接纳工作屏障与最终草稿发布；Personalization局部34项及Audio/Video/Websites基本面板18项通过，范围重叠不相加；最终TypeScript通过
- 上一批四面板组合生产构建16.21秒、退出0，入口 `main-BcmrrMdR.js`；2,748份运行时/源码文件哈希一致。19:06–19:12 Linux隔离QA副本真实Ctrl+Q验证Personalization、Audio、Video、Websites四面板正常退出；未强退、未绕过保存守卫
- Personalization标题保持焦点、未blur即退出，重启后标题仍在，随后经UI恢复默认；Video切换到系统默认播放模式、观察结果并恢复原应用内模式后退出。四面板原生证据不覆盖文件对话框中断或注入保存失败；Audio英文界面仍有中文占位说明，翻译清理未完成。当时未实现的五面板现由上列新批次补齐；此处四面板历史原生证据不替代新批次验收
- availability worker queue正确性68项通过。配对性能为两个窗口共6个完整样本（3对），不是连续单窗口6轮；原第五次中断样本排除。50k三对均改善（18.61%/3.73%/8.49%），候选2680.9/2824.1/2633.7ms均低于3000ms；100k混合（-1.45%/2.64%/7.03%），候选6097.5/6651.2/5130.0ms仍有两次超过6000ms，不能宣称整体提速或性能全绿。固定源码哈希核对一致、候选已恢复，旧三轮超预算仅保留为先前窗口证据
- 上一批19:17完整运行50k与100k均通过，本批19:44两项均超预算；前述两个窗口配对样本100k也仍混合。单次通过不构成稳定保证，原阈值保持3000/6000ms
- 上一批117条路径已于19:20发布并核对：提交`0cb98e068ade0c39561ab1aabe3717d38696b681`，树`6f7d661a5e24a7abf9a82cef477a0707ed71202f`，check-runs为0（不等于CI通过）。本轮计划发布范围为14条冻结owner源码/测试路径，加2条canonical合同修正，再加这3份状态文档，共19条路径；尚未宣称新的提交/tree/ref已生效。14条owner快照已暂存，合同及文档按最终哈希交接。随后正在编辑的Archive/Pet/Updates/Images/Novels视觉、本地化工作副本不纳入本次owner发布，亦不继承其构建或原生验收结论。技能上传取消后仍暂停，旧95/187取消记录保留，不宣称远端技能安装完成
- 18:58已向用户发送5张上一轮原生画面；此发送不代表19:06–19:12退出重放图片已交付，也不代表最终设计认可
- 18:53环境复查仍无可用Windows原生执行环境，Windows未验；恢复执行仍禁用。旧版提取AppRun启动通过不替代FUSE挂载、本批新包或正式发行验收

证据：全量及后续合同/原生/性能报告在工作区 `../../../evidence/full-suite-design-final-20261015-summary.md`、`icon-consumer-reconciliation/README.md`、`runtime-residual-check/REPORT.md`、`settings-native-20261014/root-native-report.md`（含截图16–20）、`native-exit-followon/diagnosis-and-fix.md`、`settings-exit-owner-audit.md`、`personalization-layout-fix/report.md`（后续路径相对同一工作区evidence根）。分类校验证据另在仓库根 `../../evidence/category-icon-validation-fix/report.md`。证据仅为工作区审阅路径，不保证随发行包提供。18:52正常退出及18:53环境状态来自主任务当次观察。新增证据：`../../../evidence/native-exit-followon/native-report.md`、同目录`combined-build.log`及`runtime-parity.json`、`../../../evidence/settings-basic-exit-fix/`、`../../../evidence/availability-worker-queue/recovery-summary.json`；发布暂存状态来自主任务交接；新全量终态见`../../../evidence/full-suite-native-fixes-20261015-comparison.json`、同前缀`.json`及`.log`、`-source-before.sha256`与`-source-after.sha256`，主任务19:17已核对前后2,098份清单一致。

本轮证据：`../../../evidence/archive-draft-repair/README.md`、`media-settings-exit/README.md`、`service-settings-exit/README.md`、`settings-final-native-20261014/native-report.md`及8张JPEG、`settings-next-visual-audit.md`（后续路径相对同一evidence根）。发布目标已核实为预期的`sukeyase/resourcemanage/releases/latest`，不是原作者上游；保留该目标、私有更新禁用策略及署名。本轮终态见`../../../evidence/full-suite-settings-owners-20261015-comparison.json`及同前缀`.json`/`.log`、源码前后清单；后续preload合同修正已有5文件148项定向通过，修正后完整验证尚未执行。

各批测试范围可能重叠，绝不累计；本次仅更新文档，未另跑测试或构建。以下历史阶段原样保留，阶段内“当前/待验/最新”只适用于当时版本，以本节最新证据为准。

## 当前设置接口归属与未闭合项（19:41 UTC）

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

## 历史检查与设计判断（18:17 UTC）

以下保留此前检查与未闭合范围；音频、分类图形、个性化布局及全量状态已由上方最新快照更新。旧“待原生验收”不覆盖新有界证据，也不扩大新证据范围。

## 总体结论

保留 A/B/D 三套已批准主题，不推倒重做。新的连续内容画布、统一工具栏、横向分类卡和分隔式详情区已有改善；下一步优先修复明确的交互缺口与图标规范不一致，再进行艺术细化。未发现可据此判定的 P0 缺陷，也不代表项目已经完成全部验收。

## 已完成的这一阶段

- 分类中心重新组织标题、搜索、新建、范围导航，减少重复白框
- 资源卡单行标题底栏从截图估算约72px缩至39px，保留长标题和真实元信息
- 分类详情关闭按钮移至标题行；宽窗为侧栏、窄窗为浮层
- A/B/D 分类中心均完成1178px与800px实机画面检查
- 工作区改动的17个定向测试文件、289项测试，以及类型检查、生产构建通过

这些结论对应本轮冻结版本。Windows、所有页面/资源类型、200%文字缩放、读屏及最终艺术满意度尚未完整验收。

## 优先修复：功能和交互

1. **媒体组入口与实际能力不一致（代码修复、有界原生已验）**
   - 单图等不支持的资源页仍显示媒体组入口，点击后出现类型不匹配
   - 已按现有业务能力控制入口与旧状态恢复；原生检查确认单图/音频入口隐藏，视频、游戏、小说入口保留

2. **音频播放器存在鼠标专用操作（代码修复、部分原生已验）**
   - 进度、音量、播放列表选择和恢复播放器入口需要完整键盘操作
   - 已改为带名称的原生滑块/按钮，补充随机与循环状态及焦点恢复测试；通过先加入播放列表后的原生键盘检查。另发现首次直接播放和播放器裁切两个既有缺陷，现已修复生命周期与响应式页脚，6文件72项及TypeScript通过；新改动原生复验待补

3. **分类卡选择语义不完整（代码修复、有界原生已验）**
   - 目前支持Enter但缺少Space；卡片按钮语义中还嵌套其他操作
   - 已保持“选择分类”和“进入资源”分离；原生Space/Enter选择、显式进入及菜单隔离已通过

## 小图标：明确问题与设计优化分开处理

4. **主题图标缺项与清单漂移（代码与合同已修复）**
   - 注册键more此前在主题资产目录中缺失；现已补齐四份主题资产，保留more-horizontal
   - A主题数量统计已同步；全量发现的9项旧数量断言已按75注册键+37未来键、A/B/D共547资产修正，保留完整路径、磁盘/索引一致性要求
   - 当前更多按钮使用另一条有效渲染路径，因此不能说它已经显示坏了

5. **同一分类在不同位置换了图形身份（共享图形已接入，待原生验收）**
   - 分类卡、详情、选择器、侧栏使用不同图标系统
   - 10种分类现共用icon-data与AppIcon可信渲染：小于24px采用2单位笔画紧凑版，32px卡片采用1.8单位标准版；50个既有SVG由同源生成，不引入另一套运行时资产
   - 侧栏、卡片、详情和选择器共享图形身份；7文件251项、4文件98项通过，范围重叠不相加。A/B/D实际颜色、14–48px尺度、100%/150%及最终艺术效果仍需同版本原生验收

6. **笔画与光学尺寸需要校准（分类已实施，其余待审）**
   - 分类图形现有紧凑/标准笔画规则与生成元数据；其余功能图标的笔画和manifest仍需逐项审查
   - 游戏等横向图形比高矩形图标显得轻；需要14/16/20/24/32/48px真实尺度对照
   - 这是逐图校准，不是把所有图形机械拉伸成一样大

7. **暗色、紧凑版本与无名图标语义（分项处理）**
   - 无标签图像的可访问性默认值已统一；名称/装饰语义及加载失败回退有定向覆盖，不等于读屏验收
   - 部分SVG声明了暗色/微型样式，但外部图片加载方式并未实际接入
   - 先明确要支持的主题与状态组合，再改渲染方案；不使用简单反色破坏主题色

现有小图标控件多数已保留约44px点击区域，不能把12px图形误判成12px按钮。图标是否艺术、是否贴合主题属于视觉判断，不能冒称违反Apple规范。

## 主题、阴影与动效

8. **首页推荐卡绕过主题令牌（代码修复，实卡原生待验）**
   - 默认卡片仍有固定白色、灰蓝边框/悬停颜色
   - 改用已有主题令牌，保持封面和布局，不新增一套配色系统

9. **减少无意义的布局动画（代码修复）**
   - 调整面板大小的指示条在悬停/焦点时改变高度并动画
   - 保持几何稳定、焦点即时；保留现有拖动和键盘调节

10. **精简重复动效（后续）**
    - 检查进度条宽度动画、transition: all、卡片反复上浮、阴影补间和收藏按钮缩放
    - 全局“减少动画”支持已经存在，不重复造机制
    - 没有性能轨迹前，不声称这些问题已经造成掉帧或修复后提高了多少帧率

11. **设置页控件统一（待实机复现）**
    - 输入和选择控件仍有旧圆角、固定最小宽度及浅色焦点样式
    - 优先检查窄窗、长中文标签和缩放，再按证据调整；目前不能宣称窄窗溢出已复现

## 资产、验收与发布

12. **建立美术来源与替换台账**
    - 已核对固定历史Phase21来源：492/544项主题美术与源包一致，16张已标退役图片在public/dist中消失；52项后改素材另列，应用图标、宠物、引擎标识和音效仍需补来源记录。来源一致不等于法律许可认证
    - “Original”注释和目录名都不是来源证明；也不能因缺少证明就判定侵权
    - 保留已批准A/B/D素材；引擎标识与装饰美术分别判断，不一律删除

13. **补齐页面与平台验收**
    - 首页、设置、搜索、导入、数据库、帮助、查看器等仍需逐页检查
    - 增加长标题、空态、加载/错误态、不可用资源、键盘/读屏与实际缩放验证
    - Windows未完成实机验收；旧安装包不等于本轮新代码已打包验收

14. **准确记录测试与发布边界**
    - 本轮冻结全量为10,165通过、141失败、1跳过；并非全绿。对比前次新增14项失败：9项资产数量期望、4项界面契约和1项性能预算；2项旧启动器失败已修复。前13项现已按实际设计和原生证据修正，最终8文件153项及TypeScript通过；全量快照早于这些修正及新分类图形、音频冷启动/布局修正，不能减去13推算新全量
    - 旧版已有提取后AppRun启动成功证据；FUSE挂载式AppImage、本批新包和完整分发验收仍未完成
    - 数据库快照创建/校验不等于恢复功能已交付，恢复执行仍禁用

## 最新验证与备份边界

- 已核对远端基线 `00fa55fe454954a87971cb5c4c8618d3b6282935`，树 `c8c50e179f98dd4cc712f92958b322c223792a0f`，工作区细化16条路径已发布核对；上述后续修正尚待本批开发分支备份，非正式发布
- 最终组合TypeScript和Vite构建通过（14.75秒，`main-D3oInvdq.js`）；各批定向测试有重叠，不能累计为新全量
- 100k性能阈值仍为小于6000ms：串行6064.955ms失败、5973.300ms通过、5954.000ms通过。通过余量0.45%/0.77%，仍是边界波动，未稳定闭合；不宣称优化或已证明环境原因
- 新音频冷启动/页脚与共享分类图形的原生复验待补；GUI会话两次超时后于18:16重置恢复，最新构建原生复验仍待完成。推荐图库真实卡片、键盘分隔条及完整主题/平台矩阵仍待验
- 18:16已启动最终冻结源码的新完整套件，结果待报告，不提前更新通过数
- 原始冻结全量18:05结束：701文件677通过/24失败、10,165通过/141失败/1跳过；127项旧失败与6个零测试收集失败保留，后续合同修正不改写这份历史快照

## 推进顺序

先完成媒体组能力、播放器键盘、分类卡语义与资产闭环；再完成主题令牌和动效修正；随后统一分类图标的视觉语言并验收真实尺度；最后按页面和平台补齐矩阵。每批分别记录实现、自动测试、实机结果和待验证项，不重复开发已有模块。


## 本轮新增验收发现

- 首次直接播放：播放器为空时音频节点未挂载，先访问节点导致播放失败；与键盘改动无关，固定历史版本也有同样问题，已修复生命周期，原生复验待补
- 播放器裁切：固定280px偏移与不换行控制行导致两端裁切；已改为主内容flex内正常流页脚与容器宽度分行，不复制导航状态；新宽窄窗原生几何复验待补
- 图标艺术细化：已完成10种分类图标的原创矢量方案和16–48px对照，已统一侧栏、分类卡、详情及选择器的图形身份；集成定向测试通过，设计样张和旧版截图不是本次新图形实机验收
- 阴影与布局动画：主题推荐卡和拖动标记的代码修正已通过定向测试；默认推荐图库的完整实机样本仍需补齐

已完成的检查、待修复代码、待补实机证据分别记录，未把新增技能安装等同于设计完成。


## 主要实现位置

- 分类选择、更多与图标：`src/components/category/center/CategoryCard.vue`、`CategoryMoreMenu.vue`、`CategoryIconPicker.vue`
- 主题图标：`src/components/theme-icons/AdaptiveThemeIcon.vue`、`src/utils/themeRuntime.ts`、`public/themes/*/manifest.json`
- 音频交互：`src/components/GlobalAudioPlayer.vue`
- 推荐卡与面板：`src/components/recommendation/RecommendationCard.vue`、`src/components/ui-shell/AdaptiveWorkspaceShell.vue`
- 设置控件：`src/components/settings/SettingInput.vue`、`SettingSelect.vue`
- 阶段状态与接口：`docs/development-status.md`、`docs/release-status.md`、`docs/interface-registry.md`

审计中的源码位置会随后续修复变化；清单状态须随每批测试和实机证据更新，不把“代码已改”直接写成“视觉已通过”。
