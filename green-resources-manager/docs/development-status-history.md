# development-status 历史验证快照

本文件保存从[development-status.md](development-status.md)迁出的旧快照原文；顺序、文字及相对证据路径均保持。历史“当前/最新/待验”仅指记录当时版本，不覆盖主文档状态；失败、中断与未验边界未删除。证据路径可能位于工作区的仓库外，不保证远端可读取。

原文正文：56506 UTF-8字节；SHA-256 `21b76cf264526aaa0b5710ddc4d53f51d0b334310a8ea83375b2eefc9710b97f`。仅标题说明为迁移时新增，以下正文未经改写。

## 历史状态快照（2026-10-15 00:32 UTC：控件动效与焦点细化）

- 已发布基线`8bf149ab6685fec649ef025bae8875e9083a1561`，树`8fff90219e28807bde18580157801b8cae56a029`；正常fast-forward及11条路径已核对，check-runs=0不表示CI通过。收据`../../../evidence/close-recent-final/published.json`
- 本轮冻结6条路径（5组件CSS及1个13项合同测试），加3份状态文档共9条候选路径；清单`../../../evidence/motion-polish-next/snapshot-manifest.json`。**本候选聚合已完成但非全绿、发布待核对**，不宣称已提交、合并主分支或正式发行
- `GlobalAudioPlayer.vue`/`MediaCard.vue`去除进度/音量width插值；`DetailPanel.vue`移除可选hover位移、仅保留颜色过渡；`SettingInput.vue`/`SettingSelect.vue`采用即时主题色outline焦点。五组件template/script字节不变，必要滑块定位transform、事件、数值、播放/写入owner不变，不新建接口
- 定向普通/shuffle各9文件83项通过（含新13项合同），TypeScript及Vite退出0；初始未安装vue-tsc的调用错误日志保留，随后使用既有tsc --noEmit。入口`main-CbhfXipU.js`，2,776份新鲜运行时文件匹配；证据`../../../evidence/motion-polish-next/`内日志及runtime-parity.json
- Linux1178×814有界原生：A/B/D select焦点及键盘B→D切换、D input清晰焦点、D合成音频显式Play后seek至00:46/调音量/Pause保留进度，Ctrl+Q退出0。必要定位transform保留；双击卡片未启动播放，不宣称双击通过。证据`../../../evidence/motion-polish-next/native-report.md`及01–05截图；无听觉质量、帧时序、dark/系统reduce-motion或完整状态矩阵认证
- 首轮`../../../evidence/motion-polish-aggregate/`于00:17:34因exec服务传输断开而中断，原会话未知、日志停滞，缺少exit/JSON/after-manifest，不能认定通过或套件退出1；记录`../../../evidence/motion-polish-aggregate/interruption.txt`。相同冻结源码及默认预算的重跑已完成：727文件726通过/1失败，10,935测试10,908通过/1失败/26跳过，801.66秒，退出1，sourceStable=true。唯一失败为`recommendation-performance.spec.ts`的PERF-03：10万实体6541.201275ms＞原6000ms；PERF-02本次通过，不证明稳定性能或因果提速。证据`../../../evidence/motion-polish-aggregate-retry/verification-summary.json`。上一726文件/10,895通过/1失败/26跳过及PERF-02超原3000ms失败作为历史保留，所有预算未放宽
- 8bf149ab基线的新Linux tar/AppImage构建均退出0，810份ASAR文件、11份外置配置和ABI/SQLite检查通过；tar及提取AppRun原生smoke均退出0，各隔离根11配置/430,080字节数据库存在。报告`../../../package-close-recent-linux-20261015/evidence/report.md`；包不含本轮动效修正，启动检查不等于重启持久化/完整业务认证
- DBus、Ctrl+F12及cwd依赖的可选mods警告保留；FUSE挂载、Windows真实原生仍未验，旧SIGSEGV未定因。恢复执行/自动更新继续禁用、技能上传暂停；资产、静音及既有安全边界保持
- 本次仅维护3份状态文档，未改源码、运行测试/构建或上传；下方00:04及更早记录均为历史，其待发布/待打包措辞只指当时版本，当前状态以本节为准

## 历史状态快照（2026-10-15 00:04 UTC：详情关闭与最近浏览封面）

- 最近已发布开发基线为`76429fb38ffd118d25a3b1a010622c8bb50227c3`，树`bb72ba1f077c94aea90fae83a19467a3e83710d5`。本轮冻结清单`../../../evidence/close-recent-final/snapshot-manifest.json`为8条源码/测试路径，加本次3份既有状态文档共11条待发布路径；**本候选聚合已完成但非全绿，发布仍待核对，不宣称已提交、主分支合并或正式发行**
- **本轮普通portable聚合已完成，仍非全绿**：726文件（725通过/1失败），10,922测试（10,895通过/1失败/26跳过），781.26秒，退出1；运行前后源码清单一致，sourceStable=true。唯一失败为`recommendation-performance.spec.ts`的PERF-02：3008.9051280000003ms超过未调整的3000ms预算。PERF-03本次通过，但生产性能实现未改变，不构成稳定性能或因果提速结论。证据`../../../evidence/close-recent-aggregate/verification-summary.json`。上一已完成聚合723文件（722通过/1失败）、10,893测试（10,865通过/2失败/26跳过）、退出1仍作为历史保留：PERF-02为3127.403383ms＞3000ms，PERF-03为6135.779589999999ms＞6000ms；见`../../../evidence/recommendation-linux-aggregate-final/verification-summary.json`。预算未放宽，不以本次单项通过抹去历史失败
- `GenericResourceView.vue`只修正既有context close的scoped CSS：复用语义令牌、圆角、`max(2.75rem, 44px)`目标、hover及可见焦点，无立即状态过渡动画；不改template、本地化名称、共享图标、事件/payload或overlay/dock与焦点owner。A/B/D/dark计算样式及既有可见overlay合同普通/shuffle各2文件18项通过（seed20261015），未改默认超时；冷SFC准备移至beforeAll，每次mount仍resetModules并创建独立IPC/Pinia/router。15秒诊断运行不作为验收，初始冷态/解析失败日志保留。收据`../../../evidence/grv-context-close-next/receipt.md`
- `HomeRecentStrip.vue`在展示边界统一编码封面源；原推荐工具实现提取至`localCoverUrl.ts`，`recommendationCoverUrl.ts`保留同函数兼容导出。原始路径编码#/%/空格等文件名字符，已有http/https/data/file URL保持原字节；既有协议/UNC/畸形Unicode拒绝边界不变。失败态按资源身份及源关联，换源/移除后清理，忽略旧DOM延迟error；不修改metadata优先级、SingleImage schema、Favorites、布局或IPC/安全守卫，不授予文件访问权限
- 最近浏览相关普通/shuffle各4文件139项通过（seed20261015）；末次只读fixture类型修正后新16项普通/shuffle再次通过。覆盖特殊文件名、逻辑盘符/UNC、既有URL、失败后换源恢复、移除/旧事件与选择事件；Windows字符串用例不是Windows真实加载证据。收据`../../../evidence/home-recent-cover-next/REPORT.md`；这些批次重叠，不相加为全量成绩
- deferred display tags生产优化**已拒绝并逐字恢复76429fb基线**。六次普通ABBAAB中位5767.6→5213.2ms的9.6%差异未在最终诊断复现（基线5123.0ms、候选6341.9ms并触发原6000ms失败）；未改阶段也有较大波动，不证明候选因果回归或稳定提速。原内存门禁152.2/152.1MB均通过，但采样在availability入口、早于display tags分配，不能证明该优化节省内存。仅保留独立8项行为合同，恢复基线后普通/shuffle各8项通过（seed76429），本轮聚合中通过，发布仍待核对。证据`../../../evidence/recommendation-deferred-display-tags-experiment/RESULT.md`；无新增性能重试或预算放宽
- 最终TypeScript与新鲜Vite构建均退出0，运行入口`main-ATLanFsG.js` / `GenericResourceView-C0CjrgTG.js`；2,775份新鲜运行时文件匹配、退役payload缺席。证据`../../../evidence/close-recent-final/`内tsc/build日志、退出码及runtime-parity.json；此运行时不是新安装包
- 本轮Linux A主题1178×814真实原生：最近浏览QA1特殊字符封面可见（01），详情关闭控件有主题化44px外观（02）；实际桌面Sky键盘从收藏Shift+Tab可见聚焦关闭（03），Space关闭（04），重开/重选后Return关闭（05）。关闭清除详情选中，再开显示选择资源提示；截图不推断重复事件次数。初次app-bound键盘未见焦点移动，验收采用后续实际Sky结果。正常Ctrl+Q关闭，`native.exit=0`。全部使用可丢弃合成QA副本，不改用户内容，最终收藏态未作断言；证据`../../../evidence/close-recent-final/native-report.md`及01–05图片
- 本轮没有新B/D/dark原生截图；四主题计算样式不等于原生矩阵完成。Windows真实原生NOT RUN，读屏/完整缩放/长文案/主题对比度矩阵未认证。旧SIGSEGV原因仍未定位，后续exit0不是根因修复证明；恢复执行、私有自动更新/公开feed继续禁用，技能上传暂停，A/B/D资产、具名引擎标记及用户静音语义保持
- **76429fb产品代码的Linux tar.gz和AppImage已构建，tar及提取AppRun原生smoke均退出0**：新ASAR加载、preload=true，隔离根均有11份配置和430,080字节数据库；ASAR一致、退役payload及第一方测试文件缺席，Electron ABI121/SQLite检查通过。DBus、Ctrl+F12注册及cwd依赖的可选mods发现警告保留；未证明重启持久化或完整业务。包报告`../../../package-recommendation-linux-20261015/evidence/report.md`；**这些包不含本轮关闭/最近浏览8路径修正，不能继承为本候选包验收**。AppImage FUSE挂载及Windows未验
- 上述旧包交互QA已验收藏徽标/Home Favorites、英文“My review”、窄详情动作换行与居中清反馈确认，正常退出0；同时发现未样式化关闭及Recent封面fallback，分别由本轮有界修正跟进。包交互报告`../../../package-recommendation-linux-20261015/evidence/interactive-report.md`中的当时“pending”是历史状态；本轮新运行时证据不倒写旧包。确认精确事件次数仅由自动测试证明；全页本地化、跨重启收藏持久化未验

本次维护只编辑3份既有状态文档，未运行测试/构建、操作GUI、上传或提交。聚合终态已核对且非全绿，新候选发布仍待主任务核对；下方23:19及更早段落均为历史收据，其中“最新/当前/待发布/未打包”只指当时版本，当前状态以本节为准。

## 历史状态快照（2026-10-14 23:19 UTC：推荐图库与Linux本地可用性）

- 最近已发布开发基线为`65c4c9b5f9f25b30302c862e7810a97142c3136e`，树前缀`a0726ec5`。本轮冻结候选为28条归属源码/测试/说明路径（原实现25条，加Teleport集成测试2条、TTL同步测试1条），加本次3份既有状态文档共31条待发布路径。**尚未宣称本候选提交生效、主分支合并或正式发行**；不可变blob上传不等于分支已更新
- **第二次普通、无诊断插桩portable聚合已结束，仍非全绿**：723文件（722通过/1失败），10,893测试（10,865通过/2失败/26跳过），801.61秒，退出1；运行前后源码清单完全一致。唯一失败文件为`recommendation-performance.spec.ts`：PERF-02实际3127.403383ms超过原3000ms，PERF-03实际6135.779589999999ms超过原6000ms。前三条Teleport假设与TTL同步失败均已在本次聚合通过。证据`../../../evidence/recommendation-linux-aggregate-final/verification-summary.json`及同目录运行日志/前后清单；预算未放宽，不宣称全绿或性能已修复
- 本轮第一次聚合已失败且完整保留：723文件（719通过/4失败），10,861通过/5失败/26跳过，905.27秒，sourceStable=true；证据`../../../evidence/recommendation-linux-aggregate/verification-summary.json`。其中三条为Teleport之后未同步的测试假设（旧context后代CSS selector及A10/B04 wrapper内查询）；另有TTL用例pendingResolve未初始化、PERF-03查询6105.453569ms超过原6000ms预算。该失败不由后续定向绿灯改写
- Teleport两文件测试已修复并加强真实body弹层/实际context排版、取消不改store/刷新及确认恰一次owner链；扩展普通/shuffle各7文件79项通过（seed20261015）。第一次扩展的冷态GRV导入触发5秒超时属于测试准备证据：依赖图准备移至beforeAll，每次mount仍resetModules并建立独立真实fixture，feedbackService未mock，原5秒交互预算不变。收据`../../../evidence/recommendation-gallery-next/integration-repair-receipt.md`，保留initial失败日志
- TTL测试独立改为等待pending handler显式就绪再推进过期门禁，普通/shuffle各22项通过（主任务核实）；生产TTL规则未据此改变。测试类型兼容修复采用split/join而非提高target lib，并修正未知类型数组读取；最终全局TypeScript退出0。第二次聚合已验证Teleport与TTL修复通过，剩余失败仅为上述两项性能预算
- GC诊断源码保持稳定，但未观察/控制组三项性能预算仍失败，约1037ms、5201ms、7266.9ms；有观察插桩样本通过。观察差异不是GC因果证明，不构成性能修复或稳定提速结论；最终普通无插桩重跑仍有上述两项性能预算失败，原预算/数据规模未放宽
- 上一已完成聚合失败仍保留：`modal-select-aggregate-retry`为716文件（715通过/1失败）、10,712测试（10,685通过/1失败/26跳过），退出1；PERF-03的100k真实核心查询8012.672341ms超过原6000ms预算。该历史失败与本轮第一次失败分别保留；第二次聚合仍有性能失败，不能宣称性能门禁闭合，预算未放宽
- `RecommendationSection.vue`图库基底、标题、动作、骨架/空态/错误及确认态改用既有语义令牌，保留网格、间距、尺寸、断点、内容与事件。确认沿`modalFocus.ts`复用焦点/隔离工具，补dialog语义、取消优先焦点、双向Tab、Escape取消、触发器焦点恢复、精确背景恢复与关闭/禁用/卸载/延迟setup清理；取消不清反馈、同tick重复确认仅发一次事件
- 原生先发现嵌套fixed确认受滚动/变换祖先裁切（截图02），再改为body Teleport。生产主题/外观令牌由document.documentElement持有；确认自身data-layout保留context换行/间距，body兄弟区域隔离。确认两动作最小44px并保留focus-visible；确认及清除触发器hover使用可读文本令牌与危险边框，不新建调色板，不把浅红/白字令牌组合直接视为对比度认证
- `RecommendationCard.vue`回退改用共享装饰性AppIcon身份；media group使用resource-view，不替换批准资产或资源payload。`recommendationCoverUrl.ts`编码原始本地文件名，保持已有http/https/data/file URL原字节及既有relative→file:///relative语义；非法UNC authority、未知协议、畸形Unicode失败关闭，cover源变化重置失败态。Windows盘符/UNC字符串用例不等于Windows真实加载通过
- `DetailPanel.vue`只本地化收藏title/可访问名称、关闭名称、缺文件提示及评价标题；沿zh-CN/zh-TW/en/ja四词典复用已有键并增加common.detail两键。资源名、标签、评论、自定义动作文案、布局和持久化归属保持，不把只读drawer观察当成全部可编辑详情验收
- Linux路径owner为`local-resource-path.js`和`availability-resolver.js`：仅Linux枚举明确返回UNSUPPORTED且完全无binding时，允许符合已有本地打开资格的绝对POSIX文件/目录做类型及读权限检查；缺失为missing，权限/I/O等为unknown，均不进入推荐。任何present binding（含false/0/空串等畸形值）、Windows/UNC、相对路径、file URL、NUL路径均不启用fallback；真实枚举错误、抛错和其他平台UNSUPPORTED不启用。无稳定卷身份、无新import/open授权；缺挂载不能区分drive-offline，同路径替换不能按卷身份识别
- reviewer发现并闭合六处handoff边界：`recommendation-service.js`和`global-search-service.js`各三处`|| null`改为`?? null`，让畸形falsy binding传至严格拒绝逻辑。真实SQLite/文件系统回归覆盖资源、文件夹、媒体组及同步search过滤；不新增查询/写库owner。Linux语义限制另见[Linux存储](linux-storage.md#local-resource-availability-on-linux)
- 定向普通/shuffle：图库4文件32项（seed20261015）；详情4文件38项（seed20261015）；卡片/URL2文件68项（seed271828）；Linux最终handoff14文件409项（seed142243），两个消费者另通过node --check。各批有重叠，不相加为唯一全量数。收据分别在`../../../evidence/recommendation-gallery-next/`及`../../../evidence/linux-local-availability-next/`
- raw tuple优化试验已撤回：ABBAAB基线中位5263.3ms、候选5273.6ms（+0.20%），无有意义总耗时收益；只保留`recommendation-resource-row-materialization.spec.ts`行为回归，不要求内部row形状。生产优化恢复后才继续Linux修复。8次定向PERF-03通过不闭合旧聚合失败、不证明提速；完整报告`../../../evidence/recommendation-resource-tuples-experiment/REPORT.md`
- Linux真实原生最终UI入口`main-CJHgvQrH.js`：D/dark1178×814图库与居中完整确认（09–12）；B同尺寸（13–14）；A1178图库（15）及800×600图库/居中确认（16–17）。09已显示真正本地image/audio推荐和特殊字符文件名封面。Shift+Tab取消→确认、Tab确认→取消、Escape取消及恢复清除触发器已验（04–07）。窄窗侧栏退化，卡片动作可经滚动到达，未见横向文案重叠。证据`../../../evidence/recommendation-gallery-native-20261015/native-report.md`及对应图片，全部为独立合成QA资源，不改原用户数据
- D/dark的run-XO13npSC在六处nullish修复前且退出0；新鲜2771文件同步包含最终handoff后再验B/A，run-69GDurYj于22:48确认退出0。`../../../evidence/recommendation-linux-handoff-final/runtime-parity.json`记录2771匹配、fresh目录与退役payload缺席；这不是新包验收。原生只测取消，确认提交为自动测试覆盖；四语言有自动测试，但本轮只原生检查英文只读drawer。loading/shimmer、读屏、全语言长文案与正式像素对比度未认证
- 原生旧`main-B7hnbk1r.js` PID3526清理期间/之后SIGSEGV仍未定位；后续exit0不证明已修复或与select变更有因果。诊断见`../../../evidence/native-shutdown-diagnostics-20261015/report.md`。DBus与Ctrl+F12注册警告保持独立观察，不猜测快捷键占用来源
- **Windows真实原生NOT RUN**；portable历史材料/Windows整文件选择边界与混合跳过仍须按最终报告说明，不把portable称无排除全套。旧tar.gz/AppRun与ASAR验收仅覆盖705d93b基线，不能继承到本31路径候选；当前31路径候选未新打包。AppImage FUSE、原创提示音真实听觉/端到端认证仍未建立。恢复执行、私有自动更新/公开feed继续禁用，技能上传暂停；A/B/D资产、具名引擎标记与用户静音语义保持

本次状态维护只编辑3份既有状态文档，不运行新测试/构建、不操作GUI或提交。原25条及后补3条归属路径、证据草案见`../../../evidence/recommendation-linux-handoff-final/phase-report-draft.md`；当前聚合终态以上述723文件/2项性能失败为准，31路径候选发布仍待远端提交核对。下方22:18及更早内容均为历史收据，其中“最新/当前/待实现”仅指当时版本；旧五项审计的有界实现已由本节更新，未测矩阵仍保留。

## 历史modal/select状态快照（2026-10-14 22:18 UTC）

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

## 历史modal/select接口归属与后续边界（22:18 UTC）

| 已有owner | 本轮责任与保持不变的接口 | 验证边界 |
| --- | --- | --- |
| `ResourcesEditDialog.vue` | 拥有弹窗视口内布局、滚动正文、底部动作和窄窗单列退化；保留原草稿、提交/取消、焦点与退出协议，不新增写库或设置owner | modal普通/shuffle各129项；A/D800×600最终样本及早期A800×814/放大退化；不是完整模态故障矩阵 |
| `ResourceMetadataForm.vue` / `TagSelectionPanel.vue` | 拥有既有表单工具动作层次、禁用表现和标签区自适应；沿原事件交付值，不复制资源或标签持久化状态 | B/D工具动作与标签/页脚有界观察；长标签、全部资源类型/语言与读屏仍需补验 |
| `FunSelectSlot.vue` | 保持`modelValue`、`update:modelValue`、`change`和值身份；组件自己计算视口及裁切祖先交集、上下放置及高度，不把几何转交资源表单。选项键盘滚动只改菜单scrollTop；resize/祖先scroll重算，空间不足关闭 | select普通/shuffle各48项；最终A/D上下放置与A End/Home/Enter有界原生通过 |
| select与modal的事件/清理边界 | 展开时Escape只关闭菜单并阻止向外传播；菜单关闭后再Escape由原弹窗取消owner处理。Tab、外部点击和focusout关闭沿已有语义；卸载精确移除click/resize/capture-scroll监听并清typeahead计时器 | 不复制全局键盘/弹窗状态，不使用scrollIntoView移动外层表单，不新增通用弹窗服务；既有设置12-owner退出映射不变 |

## 历史下一批设计路线图（22:18 UTC当时五项均待实现）

只读审计`../../../evidence/remaining-design-audit-20261015.md`确认以下源码缺口；本轮没有实施或原生验收这些修正。它们不重新打开已完成的分类中心/共享分类图形迁移，也不重复本轮modal/select owner工作。

1. `RecommendationSection.vue`图库容器及loading/empty/error/确认态仍有硬编码配色：仅迁移既有语义令牌，保留几何、网格和事件；补A/B/D及暗色状态原生样本
2. 推荐“清除反馈”确认缺少完整键盘模态语义：沿既有focus/isolation工具补角色、名称、初始焦点、Tab/Shift+Tab、Escape和恢复/卸载清理，验证实际背景隔离；取消绝不清除、确认仅发一次，不全局重构所有对话框
3. `RecommendationCard.vue`封面回退仍使用独立图形：映射已有可信类别图标及未知回退，保留资源payload、自定义标签和批准资产；补缺封面/失败封面与真实尺度样本
4. 推荐本地封面URL直接拼接未编码路径：以窄范围纯工具处理明确的POSIX/盘符/UNC形状及#/%/空格/非ASCII，避免双重编码，POSIX问号另测；保留已有URL/回退，不修改用户文件。现有缓存/IPC helper不是已认证通用替代，Windows字符串测试不算Windows原生加载通过
5. 活动`DetailPanel.vue`收藏/关闭/错误/评价等内建控件仍硬编码简中：沿既有四语言locale归属补可见及可访问名称，保留用户内容与自定义动作标签；补窄栏/长文案原生检查，不重做已修布局

执行顺序为本轮冻结后分别做令牌、确认键盘、回退图形、URL编码、详情本地化；每项分别记录实现、定向测试、Linux原生、Windows及包/发布状态。紧凑图库密度、长chip裁切及广泛图标光学校准仍需具体画面证据，不作为已确认缺陷或已实现工作。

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

## 历史状态快照（2026-10-14 18:17 UTC）

- 已核对远端开发基线为 `00fa55fe454954a87971cb5c4c8618d3b6282935`，树 `c8c50e179f98dd4cc712f92958b322c223792a0f`；工作区细化16条发布路径已核对。下列后续修正为待备份工作副本，不预告提交或主分支合并
- 18:05结束的冻结全量为701文件（677通过/24失败）、10,307测试（10,165通过/141失败/1跳过），退出1。2,087份清单文件前后哈希一致；该快照早于后续音频冷启动/布局、共享分类图形及合同修正
- 14项新增失败身份为9项图标库存、4项UI合同及1项100k性能预算；2项旧启动器失败已通过，127项旧失败与6个零测试收集失败保留。前13项已按实际设计与原生证据修正，最终8文件153项及TypeScript通过；不能算术推导新的全量成绩
- 媒体组门控、音频可访问性、推荐卡主题令牌与缩放标记动效：8条实现/测试路径、17文件230项通过；分类原生按钮、无名图标语义与more资产：14条路径、10文件233项通过。各批重叠，不相加
- 首轮Linux原生已验不支持页面隐藏媒体组入口、支持页面保留入口、分类Space/Enter选择与独立进入、先加入播放列表后的音频键盘与焦点；未验完整媒体组CRUD、推荐图库实卡或完整键盘矩阵
- 首轮发现的既有音频首次播放失败及裁切已代码修复，6文件72项与TypeScript通过；10种分类共享图形已接入，7文件251项及4文件98项通过（重叠），50个既有SVG由同一源生成。两批新改动原生验收仍待补，不用旧截图代替
- 最终组合TypeScript通过、Vite构建14.75秒通过，入口 `main-D3oInvdq.js`。GUI会话两次超时后于18:16通过会话重置与新状态读取恢复，最新冻结构建的原生同步/复验待完成，不把会话恢复写成产品验收通过
- 18:16已启动最终冻结源码的新完整套件，结果仍待报告；上列18:05快照仍为最近已完成全量，不以运行中任务替代结果
- 100k未改阈值串行复测6064.955ms失败、5973.300ms通过、5954.000ms通过；后两次余量仅0.45%/0.77%，预算仍未稳定闭合。不宣称提速、已证实原因或全机空闲
- Windows仍离线/未验；恢复仍禁用（合法请求bootstrap退出78）。旧版提取AppRun启动已通过，FUSE挂载与本批新包未验。五项技能仅本项目本地安装；技能上传在95/187取消，未创建技能tree/ref

详细证据与范围见[发布状态最新快照](release-status.md#最新状态快照2026-10-14-2218-utc)及[设计清单](design-quality-checklist-20261015.md)。下方保留历史阶段记录，“本轮/当前”均须结合该阶段版本阅读，不覆盖以上最新状态。



## 2026-10-16归档：10月15日连续进度原文

以下完整保留从16:39插画记录至04:19旧阶段快照的原始排列；当时“当前/待发布/运行中”不代表现状，现状见[开发状态](development-status.md)。

**16:39当前illustrated迭代，最终全量/发布待结果**：已采用约76–80%卡片视觉槽容纳生成图片，点击图片直接进入资源；图片使用contain，实际绘制面积随原图宽高比变化，不保证80%非透明像素。minimal不变；A/B原人物插画完整放入大槽，保留原不透明背景，不伪称抠图。当前main-CardVNWx的TypeScript/Vite及聚焦319项（14文件）通过；本迭代全量750文件通过、11,162测试通过/26跳过，576.38秒，2,876文件稳定；此前minimal版750文件/11,160通过仅为旧基线。

Linux原生已验D昼夜大图、800×600双列，鼠标点击图片/Tab+Enter/ShiftTab+Space均进入SingleImage资源，标签选择打开inspector，角落更多菜单打开不导航且Escape关闭；A/B白天原人物完整显示。证据`../../../evidence/illustrated-entry-20261015/`：d-day-image-entry.jpg、d-night-image-entry.jpg、d-day-image-entry-800.jpg、a-day-image-entry.jpg、b-day-image-entry.jpg，D昼夜截图16:35交付。新迭代未发布，Windows及未列明矩阵未验；此前小图方案及截图仅作沿革。

**17:03最终放大迭代，功能分支发布已核对**：main-DWHVmUFP经CSS调整放大实际主体、压缩caption，无新资产；图片槽约在182px卡片占80%、294px卡片占88%（caption有36px下限），不声称各尺寸普遍90%。聚焦319项/14文件与TypeScript/Vite通过。Linux原生D昼夜1180×812及白天800×600双列已验；SingleImage/novel/game/video绘制边缘完整，昼夜截图16:49交付。证据`../../../evidence/illustrated-dominance-20261015/`内d-day-dominant.jpg、d-night-dominant.jpg、d-day-dominant-800.jpg、d-night-novel-edge-check.jpg、d-night-game-video.jpg及native-verification.txt。最终全量750/750文件通过，11,162测试通过/26跳过/0失败（11,188总数），586.33秒、退出0；2,876文件稳定，聚焦319/319与tsc/Vite退出0。收据`../../../evidence/illustrated-dominance-20261015/portable-summary.json`对应当前main-DWHVmUFP。runtime提交`45ac1ede6c6f4d3e0acf303039aee25692fd42d1`（父ab75067、树`6adb33cb4da2ff84cac35bec3fcc10888e625d74`）已核对功能分支HEAD；20项payload匹配、2,222基线文件保留，共2,242项、零删除。该精确提交workflow/check均0、statuses为空，仅有本地验证证据；main未动、非正式发行。本次文档为发布后状态补记，不代表新一轮runtime验证；下面576.38秒等结果为此前迭代，不替代本次收据。

**17:37自适应/拖拽功能分支发布已核对**：用户要求分类自适应列数、系统卡片拖拽定位并重启保持，以及仅恢复布局顺序。网格改为auto-fill目标16rem，内部≥376px可两列，足够宽时三/四/更多列；沿用应用全局缩放，不新增分类专用缩放滑条。系统拖拽拟由44px grip、排队reorder/session及resetSystemOrder操作负责，main/renderer共用`shared/system-category-order.json`；仅置换根系统分类槽，保留自定义子树/元数据。初次集成6项旧合同失败及teardown未处理错误已修正，重跑15文件415项通过、TypeScript/Vite退出0；最终全量750/750文件通过，11,185测试通过/26跳过/0失败（11,211总数），577.16秒、退出0；2,877份runtime及harness前后一致，含新增共享JSON。聚焦415/415、TypeScript/Vite退出0，当前main-Cr34n7e4；收据`../../../evidence/category-layout-drag-20261015/portable-summary.json`。最终main-Cr34n7e4云端Linux合成数据原生已验：真实grip将图片拖至网站之后、不导航，重启保持网站在图片之前；恢复默认顺序games/software/...，Alt+Up/Down移动及反向操作保持同卡片，名称/资源计数保留，改序后点图片仍打开SingleImage并加载3夹具。宽内容100%三列、Ctrl-minus至83%四列、Ctrl+0重置已验，截图three-columns-final.jpg/four-columns-final.jpg于17:22交付，证据`../../../evidence/category-layout-drag-20261015/`含before/after及restart-order-persisted。main/shared JSON同步后原生启动成功、打包glob源码已核对，但没有新发行包验收；Windows仍未验。runtime提交`f3e52a0037711fa10f78a3bae7e3271d613ad97a`（父d58cdea、树`d7f56b77fc8a9be677a177c75f594e07523d382e`）已核对功能分支HEAD；20项payload匹配、2,223文件保留，共2,243项、零删除，main未动。精确提交workflow/check均0、statuses为空，不称远端CI通过。本次为发布后文档补记，不代表新runtime验证或正式发行。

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



## 2026-10-16 07:57 活跃表修订前原文

以下过期行逐字保留，仅反映更早状态，不覆盖当前模块表。

| 数据库恢复 | 内部coordinator已发布且751文件通过；下一Slice A POSIX适配器开发中，UI/bootstrap仍禁用 | 沿现有安全检查/数据库owner接线，补隔离恢复、失败回滚、重启及数据保留；不得称恢复功能完成或已启用 |
| 最新Linux包 | 冻结main-Cr34n7e4 tar已完成上述有界原生/重启/退出/SQLite检查 | 包报告汇总及更广矩阵继续跟进；新恢复coordinator未包含，未正式发行 |
| TXT/PDF/EPUB | `src/components/TextReader.vue`、`PdfReader.vue`、`epub-reader-v2/EbookReader.vue`、`src/services/textReadingService.ts`、`electron/services/text-encoding.js`、`text-chunk-reader.js` | 第20编码/书籍及第23查看器；`results/20-round5-result.md` | `src/tests/text-reader-component.spec.ts`、`text-encoding.spec.ts`、`text-encoding-detect.spec.ts`、`text-index.spec.ts` | 本轮没有各格式原生打开/重开/释放证据；Windows未验 | 补多编码、超大TXT、PDF/EPUB进度、关闭释放；保留现成阅读器，编码覆盖不改源文件 |
| 恢复 | `electron/services/database-restore-*.js` 有准备/请求/日志/恢复策略组件；设置校验仍明确 `restoreReady === false` | 第30最终恢复要求；当前发布状态明确无可执行恢复流程 | `src/tests/desktop-rebuild/database-restore-request-codec.spec.ts`、`database-restore-journal-store.spec.ts` 等分层用例 | 两端均未证明可执行恢复全链 | **真实功能缺口：安全停库/替换/回滚/重启验证尚未交付。** 不将零散草稿称已完成，也不删除重写已有安全组件 |
