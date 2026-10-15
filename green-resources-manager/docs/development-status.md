# 模块开发状态与禁止重复开发边界

核对日期：2026-10-14。范围：当前 `green-resources-manager` 源码工作副本及历史需求、实施收据。本文是当前模块盘点，不是发行验收证明；维护者交叉核对源码、接口登记、执行日志与主任务原生观察，未额外重跑测试。

## 最新状态快照（2026-10-15 01:30 UTC：推荐惩罚字典修正与有界排序候选）

- 已发布基线`a37746f2c3fb6f36bf956cecb3d0fde05638ed57`，树`1e0cfad5463daf3b71ed248c6b77a0b2652c49c3`；9条路径已核对，check-runs=0不等于CI通过。收据`../../../evidence/motion-polish-next/published.json`
- 本轮冻结5条源码/测试路径（含新增导航测试准备修正），加3份状态文档共8条候选路径；清单`../../../evidence/recommendation-ranking-final/snapshot-manifest.json`。修正后的heap候选已于00:53复制至当前工作区；**生产候选语法检查/TypeScript/Vite通过，测试准备修正后的最终聚合已完成但非全绿、发布待核对**，不宣称已提交、主分支合并或正式发行
- 确认的生产缺陷：合法IPC惩罚字典未含constructor自有项时，两个评分入口读取继承的Object.prototype.constructor，产生NaN。`recommendation-service.js`仅对context/home两处惩罚读取补自有属性检查；13项回归修前10失败/3通过，修后12文件292项普通/shuffle通过。IPC handler未改，既有危险键拒绝、有限数值校验及警告语义保持；证据`../../../evidence/recommendation-own-penalties-next/README.md`
- 有界最终选择沿原recommendation-service owner调用内部`recommendation-top-k.js`最差优先heap，以稳定序号保留相等项顺序；完整群体评分、全局份额、availability顺序、locale比较、分组/目录折叠、SQL/探针及公开返回合同保持。修正基线上156组完整查询对比（含活动驱动home constructor兴趣）与2,000组随机群体、最终14文件302项普通/shuffle通过，独立复核无正确性阻断；证据`../../../evidence/recommendation-topk-experiment/corrected-baseline/RESULT.md`
- 无效直接调用的自有NaN/字符串惩罚仍在IPC有效输入合同之外；不声称为任意畸形直接调用定义heap等价性。旧隔离报告中的promotion hold及301项为中间状态，以修正后活动home覆盖的302项报告为准；未增加公共服务API或放宽输入守卫
- 性能证据有界：旧有限分数普通A/B中位5716.1/5420.9ms且范围重叠，三组诊断局部ranking差值中位降低32.9ms；修正后实际字节单对A总5440.3/rank237.4ms，B总5968.3/rank155.1ms，总耗时反增528ms、ranking减82.3ms。仅支持局部排序收益，不证明稳定总耗时改善、因果总回归或预算闭合；不追加诊断重跑。见`../../../evidence/recommendation-topk-experiment/corrected-baseline/TIMING-RESULT.md`
- 最终service/helper的node --check、TypeScript及Vite均退出0；前端入口仍为`main-CbhfXipU.js` / `GenericResourceView-oQP8cP58.js`，2,779份新鲜运行时文件匹配且包含新后端。Linux D1178×814合成音频/图片推荐图库加载、点击刷新后重绘，Ctrl+Q退出0；证据`../../../evidence/recommendation-ranking-final/native-report.md`及两张截图。GUI不覆盖constructor缺陷或10万实体，相关证明来自专门测试；冻结源码的首次聚合终态见下一条
- 首次本轮聚合729文件727通过/2失败，10,957测试10,929通过/2失败/26跳过，791.44秒，退出1，sourceStable=true。失败为PERF-02的3016.707174ms＞原3000ms，以及`round23-app-shell-navigation-componentization.spec.ts:1498`首个真实App.vue导航集成用例超过默认5000ms；证据`../../../evidence/recommendation-ranking-aggregate/verification-summary.json`及portable.log。冷导入/测试准备诊断及有界修正见下一条，不认定生产回归；此前PERF-02/PERF-03失败及中断记录保留，预算不变
- 首个App导航5秒超时已作测试准备修正：仅`round23-app-shell-navigation-componentization.spec.ts`增加beforeAll冷依赖图预热，不预挂载、不增加超时，每次测试的resetModules、独立IPC/Pinia/router与清理归属保持。隔离原样诊断3346ms（import2648/prep502/mount-ready147ms）未重现聚合超时，不证明全部因果；修后46项普通/46项shuffle（seed23016）通过，首个App约170ms。证据`../../../evidence/app-shell-cold-setup-next/README.md`；主任务修后TypeScript退出0、新鲜2,779文件同步完成，最终聚合App-shell全部46项通过，完整终态见下一条。生产代码未变，沿用此前Vite/原生证据，不宣称新原生验收
- 最终聚合729文件728通过/1失败，10,957测试10,929通过/2失败/26跳过，931.32秒，退出1，sourceStable=true；唯一失败文件`round4c-open-with-default-guard.spec.ts`第183/222行前两项均超过默认5000ms。推荐性能门禁仅本次通过，历史阈值波动仍开放，不宣称整体全绿、稳定性能或因果总提速。证据`../../../evidence/recommendation-ranking-aggregate-final/verification-summary.json`及portable.log；后续只读调查这两项超时，原因未定，当前5条源码/测试保持冻结、发布门禁未闭合
- a377基线Linux tar及提取AppRun原生smoke/物理配置数据库检查通过；**直接AppImage现已实际尝试，因缺libfuse.so.2在app-ready前退出1**，未安装软件或改宿主设置，不再称仅未测试。报告`../../../package-motion-linux-20261015/evidence/report.md`；这些包不含本轮评分/排序改动，提取启动通过不等于FUSE或完整业务通过
- Windows真实原生、听觉质量及完整状态矩阵仍未验；DBus/Ctrl+F12/cwd可选mods警告、旧SIGSEGV未定因保持。恢复执行/自动更新禁用、技能上传暂停；本次只维护3份文档，未改源码、运行测试/构建或上传。下方00:32及更早段落为历史，当前状态以本节为准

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

## 1. 结论与证据优先级

**现有产品已经具有公共工作区、分类、资源库、导入、搜索收藏、资源组、查看器、A/B/D 主题和本地持久化基础。下一步是沿现有模块修缺口、补同版本实机验收，不是重新开发这些模块。**

1. 当前源码决定“代码是否存在、真实入口是否接入”；对应版本的执行记录才决定“是否测试通过”。文件名、设计稿和测试数量都不能单独证明业务完成。
2. [主分支 2026-10-13 README](https://github.com/sukeyase/resourcemanage/blob/main/README.md)明确记录 A/B/D 与上述核心模块已有实现；其中资源组变量/退出编号旧阻断已由当前分支修复，见[发布状态](release-status.md)。主分支状态说明不表示开发快照已经合并主分支。
3. 历史 `deepseek-tasks/CURRENT-STATE.md` 的更新日为 2026-08-29，其“第24阶段尚未开始”等只描述当时进度，不得覆盖10月现有代码，也不得据此重建启动配置、主题或资源库。旧编号存在废止/合并，按文件正文和真实入口定位需求。
4. 历史实施报告是当时的收据，不能自动升级为独立验收。例如 `13-result.md`、`14-result.md` 结尾仍写等待正式验收；`15-result.md` 写完成，也不等于当前版原生回归通过。
5. v4 视觉候选的 `runtimeIntegrated=false` 表示未纳入产品运行时，不能用它替代现有 A/B/D，也不能宣称候选稿已发布。
6. 本批为开发分支源码更新，不是正式安装包发布；推送状态以远端分支为准。未合并主分支，旧包验收不代表本批新包验收。

## 2. 当前阶段验证账本

以下为截至本次同步的状态；详细历史基线、日志名和局部验收范围见[发布状态](release-status.md)。各批定向用例有重叠，绝不相加为新的全量成绩。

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

## 3. 模块状态表

状态说明：“已有实现”不等于整个模块完成验收；测试栏列出的文件是可定位覆盖面，除第2节明确通过的批次外，均不声称本次执行。源码路径相对应用根；历史文件相对历史主分支的 `deepseek-tasks/`。

| 模块 | 当前真实实现/入口 | 历史需求与收据 | 当前测试证据入口 | Linux / Windows 原生状态 | 真正剩余工作与禁止重建边界 |
| --- | --- | --- | --- | --- | --- |
| 导航、路由、工作区 | `src/App.vue`、`src/router/index.ts`、`src/components/app-shell/AppSidebar.vue`、`src/components/ui-shell/AdaptiveWorkspaceShell.vue`；首页/分类/设置等真实路由已有 | 第21/22/23阶段；Oct13 README 公共工作区已实现 | `src/tests/main-navigation-redesign.spec.ts`、`workspace-start-navigation.spec.ts`、`workspace-tabs-contract.spec.ts` | 本批Linux1180px品牌/侧栏已见；最终收起控件补丁1178px与800px全局关闭/顶部恢复、资源标题收起/rail恢复均原生通过。Windows未验 | 补同版键盘、宽窄/缩放、页签与文件夹窗口矩阵；不再建第二套路由/导航状态 |
| 首页 | `src/pages/HomeView.vue`、`src/components/home/HomeWorkspaceShell.vue`、`HomeContinueSection.vue`、`HomeFavoriteGrid.vue`、`HomeRecentStrip.vue` | 第23阶段首页工作区实施；Oct13 README | `src/tests/home-workspace-shell.spec.ts`、`round23-home-continue.spec.ts`、`round23-home-search-route.spec.ts`；本轮布局276通过 | 本批Linux空态、真实最近/收藏、D背景透出及800px布局已见。Windows未验 | 继续焦点、更多数据量/图片回退和主题矩阵；复用已有收藏、最近、继续入口，勿复制业务数据源 |
| 系统/自定义分类 | `src/pages/CategoryCenterView.vue`、`CategoryResourceView.vue`、分类编辑/删除/选择对话框、`electron/database/category-repository.js`、`electron/ipc/category-handlers.js` | 第13注册表、第14分类中心；`results/13-result.md`、`14-result.md`（历史实施、当时待独立验收） | `src/tests/category-repository.spec.ts`、`category-ipc.spec.ts`、`category-members.spec.ts`、`category-delete-confirm.spec.ts` | Linux隔离库创建2个QA分类、改名、排序、QA1成员/跨页计数与正常重启已验，双击保存无重复；新分类横卡A/B/D宽屏基础目视、A800窄屏及单标题详情已验；Windows未验 | 后续78项及隔离原生已验证隐藏/显示、取消/关系删除、3SVG/原文件哈希/无关成员保留与重启；继续嵌套移动/删除、隐藏态重启、异常提示及多类型/主题矩阵；共享确认焦点修正92项和类型/构建通过，重复Escape/取消/确认焦点恢复原生已通过，创建与持久化主链为补丁前22c8证据，修正后仅复验弹窗链及保留状态；保持稳定分类ID，删除分类只解除关系，勿重建分类系统 |
| 资源库与聚合浏览 | `src/components/GenericResourceView.vue`、`resource-library/ResourceLibraryRoute.vue`、`ResourceLibraryAggregateScope.vue`、`ResourceLibraryCollection.vue`、`ResourceListView.vue`、`src/composables/useResourceLibraryAggregate.ts` | 第23资源列表/网格共享状态；旧 `CURRENT-STATE` ACCEPT-139/141 收据 | `src/tests/round23-resource-library-aggregate-view.spec.ts`、`round23-resource-folder-single-grid.spec.ts`、`round23-resource-library-panels-integration.spec.ts` | 历史Linux两图搜索/返回已验；本批3条SVG封面、950px右详情384px工作区内浮层及关闭/Escape已验；详情细化D260/384px局部已见，09:15 UTC打开图片成功。Windows未验 | 详情复用现有ResourceLibraryContextContent/DetailPanel与handleResourceAction；09:17 UTC最终260px原生已验：次要按钮单列完整中文、128px封面、标题/主操作在事实信息前，打开后浏览计数1；CSS层叠14/14及最终构建通过，其他动作/主题需补验；补大图库、类型/Tag/排序/分页组合；缩放80项及SingleImage默认100→85正常退出重启保留已验；260px评分五颗完整星首行/未评价整词次行已验，顶部密度D宽窄窗及同版本A/B1178px、B260px详情已做基础原生验证；A124%布局已见，精确125%及完整矩阵待验；保持网格/列表共享选择与查询，不能另建一份资源状态 |
| 文件夹、树、独立窗口 | `src/composables/useResourceFolders.ts`、`useResourceLibraryFolderTree.ts`、`src/pages/FolderWindowPage.vue`、`electron/database/resource-folder-repository.js`、`electron/window/folder-window.js` | 第8–11/15阶段；`results/08-result.md`、`15-result.md`；第23后续树/面包屑 | `src/tests/folder-window-tree-navigation.spec.ts`、`folder-cover-ui.spec.ts`、`folder-tag-sync.spec.ts`、`round23-folder-window-state-contract.spec.ts` | 本轮无完整原生多窗口/深层树证据；Windows未验 | 补深层树、面包屑、封面/Tag同步、独立窗口退出；勿把文件夹当分类或媒体组重做 |
| 批量导入/扫描 | `src/components/BatchImportDialog.vue`、`src/services/BatchImportService.ts`、`electron/services/import-scanner.js`、`import-draft-session.js`、`electron/ipc/import-scanner-handlers.js` | 第6异步扫描、第7导入；`results/06-result.md`、`07-result.md` | `src/tests/import-scanner.spec.ts`、`useBatchImport-concurrency.spec.ts`、`round23-batch-import-entry-unification.spec.ts` | 历史Linux图片2成功/重复2与CBZ1成功；本批原创SVG成功3/失败0、重启3条。其他类型未齐，Windows未验 | 沿已有管线补代表类型/取消/重试/解压失败，勿重写扫描器或创建旁路写库 |
| 全局搜索、Tag、Facet | `src/pages/SearchView.vue`、`electron/services/global-search-service.js`、`electron/database/tag-index-repository.js`、`electron/ipc/search-handlers.js` | 第17渐进搜索；`results/17-round3-integration-report.md` 等历史分轮收据 | `src/tests/global-search-contract-complete.spec.ts`、`global-search-public-pipeline.spec.ts`、`tag-index-write-path.spec.ts` | Linux资源总览名称搜索已验；不是全局组合/Facet全验。Windows未验 | 补AND/OR/排除、分类/组去重与URL返回原生链；复用统一服务，勿前端扫表再造搜索 |
| 收藏、最近、继续、活动 | `src/pages/FavoritesView.vue`、`RecentView.vue`、`src/services/favoriteService.ts`、`ResourceActivityService.ts`、`electron/database/favorites-repository.js`、`reading-state-repository.js` | 第3资源身份/活动、第12收藏；Oct13 README | `src/tests/favorite-set-update.spec.ts`、`activity-preload-contract.spec.ts`、`round23-home-continue.spec.ts` | 本批Linux选中SVG→收藏→首页真实收藏/最近已见；完整收藏重启/继续矩阵未齐，Windows未验 | 补跨页广播、身份隔离、进度重开；不建立第二份收藏/阅读进度 |
| 本地推荐 | `electron/services/recommendation-service.js`、`electron/ipc/recommendation-handlers.js`、首页及资源详情消费入口 | 第18引擎、第19 UI；`results/18-round3-result.md`、`19-round3-implementation-report.md` | `src/tests/recommendation-concurrency-and-snapshot.spec.ts`、`home-recommendations.spec.ts` | 代码/历史性能回归存在；本轮完整原生推荐链未验。Windows未验 | 补推荐选择/打开/收藏联动及大图库；不能把历史性能单独复跑通过说成全量通过 |
| 跨类型资源组 | `src/composables/useMediaGroups.ts`、`src/components/MediaGroupDetailPanel.vue`、`electron/database/media-group-repository.js`、`electron/ipc/media-group-handlers.js` | 第16；`results/16-round-c-final-integration-result.md`；Oct13 README记录过旧阻断，当前发布状态已记修复 | `src/tests/media-group-cross-page-member-reader.spec.ts`、`media-group-context-cross-type-hydration-contract.spec.ts`，退出相关用例 | 当前创建→写入→退出→重启GUI全链未验；Windows未验 | 复核真实创建入口与页面写入等待已接线后的原生行为；勿复做已修变量名/退休编号问题 |
| 游戏启动/外部运行器 | `src/components/settings/GameLaunchToolsSettings.vue`、`electron/services/game-process.js`、`src/utils/gameLaunchTools.ts` | 第24启动配置；Oct13 README明确已有配置、防重复、时长实现，不能引用8月“未开始”推翻 | `src/tests/game-launch-config-editor.spec.ts`、`game-process-start-confirmation-boundary.spec.ts`、`game-duplicate-launch-contract-stage-a.spec.ts` | Linux不能替代Windows启动/注册表/运行器；Windows离线 | 安全临时程序验证direct/KRKR/ONS/custom、PID/时长/重复启动；不捆绑下载模拟器，不重写配置模型 |
| TXT/PDF/EPUB | `src/components/TextReader.vue`、`PdfReader.vue`、`epub-reader-v2/EbookReader.vue`、`src/services/textReadingService.ts`、`electron/services/text-encoding.js`、`text-chunk-reader.js` | 第20编码/书籍及第23查看器；`results/20-round5-result.md` | `src/tests/text-reader-component.spec.ts`、`text-encoding.spec.ts`、`text-encoding-detect.spec.ts`、`text-index.spec.ts` | 本轮没有各格式原生打开/重开/释放证据；Windows未验 | 补多编码、超大TXT、PDF/EPUB进度、关闭释放；保留现成阅读器，编码覆盖不改源文件 |
| 图片、漫画、归档 | `src/components/ComicViewer.vue`、`src/composables/useComicViewerSession.ts`、`useResourceViewers.ts`、`electron/utils/archive-protocol.js` | 第23资源包/查看器；当前发布状态新增Linux证据 | `src/tests/comic-viewer-session.spec.ts`；发布状态路径/归档/IPC40、阅读器等83项历史定向回报 | Linux带#/%/空格CBZ两页、缩略图、键盘翻页、850px/Escape及tar包已验；Windows未验 | 这部分已有真实可用样本，只补格式/异常/大图覆盖和本轮视觉回归，不能重新开发漫画查看器 |
| 视频/音频 | `src/components/GlobalAudioPlayer.vue`、`src/pages/video/VideoSelector.vue`、`electron/window/video-window.js`、`electron/preload/video-preload.js`、`electron/ipc/media-handlers.js` | 第23多媒体查看器；Oct13 README已有入口 | `src/tests/round5b-fix4-video-window.spec.ts`；相关媒体/活动合同 | 本轮没有完整原生播放/暂停/重开/释放证据；Windows未验 | 补实际文件/编解码、独立视频窗口、音频归属；复用现成入口而非重新搭播放器 |
| A/B/D、明暗及外观 | `src/composables/useAppearance.ts`、`useTheme.ts`、`src/utils/themeRuntime.ts`、`themePackage.ts`、`src/styles/themes/abd.css`、`public/themes/a,b,d/` | 第21主题；第23旧设计任务已废止并入21；Oct13 README明确A白冰、B奶油/鼠尾草/淡紫、D暖蓝已有 | `src/tests/appearance-custom-theme-chain.spec.ts`、`appearance-persistence.spec.ts`、`theme-surface-materials.spec.ts`、`appearance-theme-surfaces.spec.ts`；本轮70通过 | 本批Linux D背景显式选择后首页可见、重启保留，24小图标/品牌已见；A于08:40 UTC、B于08:45 UTC首页基础原生检查已见背景与新小图标；完整对比度/缩放矩阵及Windows未验 | 现有个性化入口已接通背景来源（none/theme/user）与受控整对象更新，沿用保存队列；默认/显式none保持不变，选图取消不改设置。控件99项与首页画布47项通过；D选择/重启原生已验，资源库不透明画布仍需独立评估；继续A/B/D×明暗×宽窄×缩放、可读性/回退，不得重建主题或直接接入未采用v4候选 |
| 设置、资料、消息、多语言 | `src/pages/SettingsView.vue`、`MessageCenterView.vue`、`src/pages/user/`、`src/components/settings/`、`src/locales/` | Oct13 README资料设置/消息；既有四语言与第21/22页面收口 | `src/tests/settings-save-queue.spec.ts`、`settings-reset-persistence-feedback.spec.ts`、`message-settings-route-readiness-current.spec.ts`、`workspace-navigation-locales.spec.ts` | Linux设置/中文保存已见，通知正常可见且主体不再下移；四语言词典测试不等于全页原生验。Windows未验 | 补设置保存/取消/重启、长文案/提示；不为页面样式重建设置持久层 |
| SQLite、迁移、保存、退出 | `electron/database/sqlite.js`、`src/utils/SaveManager.ts`、`scopedResourceSaver.ts`、`src/composables/createPendingWriteExitOwner.ts`、`useApplicationExit.ts`、`electron/services/application-exit.js` | 第1/2基础/迁移；Oct13退出不足由当前发布状态记录后续修复 | `src/tests/initialize-database.spec.ts`、`application-exit.spec.ts`、`settings-save-queue.spec.ts` | Linux隔离库初始化/图片重启已有；完整并发写入退出/恢复矩阵不足。Windows未验 | 补已接纳写入聚合、取消/重复退出、异常持久化；禁止把退出模块当空白重造，禁止用个人库验收 |
| 备份创建/校验 | `electron/services/database-snapshot-backup.js`、`database-snapshot-inspection.js`、`save-data-backup.js`、`electron/ipc/database-snapshot-handlers.js`、`src/components/settings/DatabaseSnapshotSettings.vue` | 当前发布状态已记录在线SQLite快照及受控保留 | `src/tests/desktop-rebuild/database-snapshot-backup.spec.ts`、`save-data-backup.spec.ts`、`database-snapshot-settings.spec.ts` | Linux提取AppRun隔离库创建/校验/精确打开目录/正常重启复检已验，快照字节不变及3资源/2分类保留；完整矩阵/Windows未验 | 保留已有创建/校验接口，补失败、退出、损坏输入；备份完成不等于能恢复 |
| 恢复 | `electron/services/database-restore-*.js` 有准备/请求/日志/恢复策略组件；设置校验仍明确 `restoreReady === false` | 第30最终恢复要求；当前发布状态明确无可执行恢复流程 | `src/tests/desktop-rebuild/database-restore-request-codec.spec.ts`、`database-restore-journal-store.spec.ts` 等分层用例 | 两端均未证明可执行恢复全链 | **真实功能缺口：安全停库/替换/回滚/重启验证尚未交付。** 不将零散草稿称已完成，也不删除重写已有安全组件 |
| 存储绑定、可用性、删除安全 | `electron/services/storage-binding-service.js`、`storage-resolver.js`、`local-resource-path.js`、`src/services/executeGuardedResourceAction.ts`、`electron/utils/destructive-path-guard.js` | 第4/5绑定；后续安全删除；`results/05-result.md`明确真实插拔当时未验证 | `src/tests/storage-binding-service.spec.ts`、`storage-relocation-refusal.spec.ts`、`local-resource-path.spec.ts`、`folder-window-record-removal.spec.ts` | Linux POSIX/归档路径有样本；Windows绑定只有Linux代码回归，未实机 | 补真实卷离线/错盘与失败恢复；在线目录搬迁目前有意禁用，记录移除不得变成物理删除 |
| 桌宠/成就/统计 | `src/pages/PetPage.vue`、`src/pages/user/AchievementView.vue`、`StatisticsView.vue`、`electron/window/pet-window.js`、`shared/pet-layout.json` | README说明游戏化逐步完善；既有模块而非本轮主任务 | `src/tests/pet-sprite-animator.spec.ts`、`user-statistics-presentation.spec.ts`、`round5b-fix5-pet-window.spec.ts` | 打包共享布局缺失曾修；本轮完整原生桌宠/统计未验 | 不把存在源码宣称游戏化全部完成，也不因首页改版扩展此模块 |
| 本地API、远程/移动端 | `electron/api-server.js`、`electron/apis/`；默认关闭，普通UI走IPC | 历史第25–30远程/移动/串流是规划，不是本地HTTP服务完成证明 | [本地API边界](local-http-api.md)、发布状态37项HTTP边界回报 | 本地接口回归不等于远程或手机验收 | 远程认证/配对、Android客户端、串流/远程删除没有本次交付证据；不得暴露公网或称移动端已完成 |
| 打包与发布 | `package.json`、打包脚本、共享资产清单；[Linux兼容](linux-compatibility.md) | 第30最终回归/交付要求；当前发布状态 | `src/tests/packaged-linux-config-overlay.spec.ts`、`packaging-config-filter.spec.ts`；旧基线构建通过 | 当前Linux tar.gz及标准APPDIR提取AppRun原生启动退出0；旧AppRun崩溃本条件未复现；FUSE挂载及Windows包未验 | 继续AppImage挂载/历史崩溃诊断、Windows原生与完整包验收；不能由构建通过推导稳定发行完成 |

## 4. 后续工作顺序与防重复规则

1. 每个新任务先在本表找到所属模块，打开现成入口及其测试，再把真实缺口写成最小变更；只有证明不存在能力才新增模块。
2. 当前工作区A/B/D分类宽窄样本及有界菜单/选择/进入/检查栏关闭已验，继续补多页数据与完整键盘/焦点矩阵；继续本轮Linux尚未闭合的完整主题对比度/明暗及更广资源类型/缩放矩阵；SingleImage缩放重启与260px评分局部样本已验；已验证的D/首页/浮层样本不重复开发，再补Windows同版证据；旧版截图、HTML候选和Linux模拟不能替代。
3. 按实际模块跑隔离业务链：导入→分类/Tag→浏览/搜索/收藏→资源组→查看器/打开→保存退出→重启。每项保留成功与失败/取消证据，不接触个人 SaveData/Backups。
4. 恢复、AppImage的FUSE挂载/本批新包、Windows原生与全量失败清单属于真正未闭合项；分别跟进，不借局部通过清零旧失败。
5. 首页/主题调整只改表现和必要接线；资源身份、分页选择、查询、数据库写入、路径守卫继续由已有模块拥有。主题仍复用A/B/D和外观单例，禁止并存另一套未经采用的候选运行时。
6. 提交/发布是独立状态：源码存在→定向通过→原生验收→提交→包验证→发布不能合并成一个“完成”。开发分支源码更新不得表述为正式安装包已上线。

## 5. 来源与维护

- 当前应用：[源码索引](../src/README.md)、[发布状态](release-status.md)、[测试分层](testing-layers.md)、[存储搬迁边界](storage-relocation-safety.md)
- 历史主分支核对副本：[README](../../../../resource-design-review/resourcemanage-main/README.md)、[阶段索引](../../../../resource-design-review/resourcemanage-main/deepseek-tasks/README.md)、[主计划](../../../../resource-design-review/resourcemanage-main/deepseek-tasks/MASTER-PLAN.md)、[8月状态](../../../../resource-design-review/resourcemanage-main/deepseek-tasks/CURRENT-STATE.md)、[历史收据目录](../../../../resource-design-review/resourcemanage-main/deepseek-tasks/results/)。这些相对链接只在本次审阅工作区有效，不假定发行包包含历史副本。
- 本轮证据位于本工作区 `../../evidence/`；具体日志/截图名见发布状态。它们是开发证据，不保证随发行包分发。本文维护者未额外运行测试；原生几何和提交状态由主任务确认。

维护时同时更新“源码、测试、原生平台、提交/包状态”四类证据；未列出证据的功能不写“已验收”，已有模块也不降级成“未开发”。
