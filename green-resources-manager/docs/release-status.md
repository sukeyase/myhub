# 桌面版开发与发布验收状态

更新：2026-10-14。分支：`amadeus/resource-manager-refresh`。

**本批为开发分支源码更新，不是正式安装包发布；推送状态以远端分支为准。未合并主分支，旧包验收不代表本批新包验收。**

历史发布沿革（不代表当前基线）：上一阶段源码已于09:05 UTC推送并核对远端为 `31931fbd42253538df2f556cbda4bce8e551c7cb`。后续详情阶段基线为 `9b6bc4f`；后续缩放阶段已发布为 `f40413f49a1b9f320b02fcbe602518e4f326a2d1`；验收合同24路径批次已发布并核对为 `601c17212d4a3d96b6437dcb6603fda4e2e6d173`，该头check-runs为0（不等于CI通过）；当时卷查找性能阶段已发布62ca9bc3083fca4de9c775169fda3e0737e6910b并远端核对、check-runs为0；tuple物化为后续迭代，不将旧提交视为本轮最终版本。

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

接口责任及五项待实现路线图见[模块状态](development-status.md#历史modalselect接口归属与后续边界2218-utc)；不与本批8路径补丁混算。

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

接口责任与各面板待办见[模块状态与设置接口归属](development-status.md#当前设置接口归属与未闭合项1941-utc)。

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

证据入口：`../../evidence/followon-quality-bundle/REVIEW.md`、`icon-contract-fixes/report.md`、`full-suite-followon-20261015-classification.md`、`design-contract-reconciliation/report.md`及`combined-final-build.log`、`audio-cold-layout-fix/REPORT.md`、`category-icon-design-proposal/IMPLEMENTATION-RESULT.md`及`integration-freeze.json`、`followon-native-20261014/report.md`、`recommendation-budget-followon/REPORT.md`（后续路径均相对同一evidence根）。详见[设计清单](design-quality-checklist-20261015.md)。下方保留历史阶段记录，“本轮/当前”均须结合该阶段版本阅读，不覆盖以上最新状态。

## 当前阶段：已验与待验

| 范围 | 当前已确认 | 下一步/边界 |
| --- | --- | --- |
| 品牌、小图标 | 显示名“藏宝箱”，保留内部标识/个人数据路径，补Linux中文字体回退；24个原创侧栏小图标及品牌在Linux D主题1180px真实窗口已显示；最终聚焦100项、TypeScript通过 | A于08:40 UTC、B于08:45 UTC首页基础原生检查已见既有背景及新小图标；完整对比度/缩放矩阵未验；不是替换大型主题素材 |
| 首页、通知 | 复用既有最近、收藏、资源包与导入入口；空最近区压缩；通知可见且主体顶部约45px不再下移；800px首页全局导航自动隐藏，主要控件可见 | 更多数据量、焦点、图片失败及主题/缩放矩阵待验 |
| 主题背景 | 显式none/theme/user控件复用appearance整对象与保存队列；D主题背景选择后重启保留；首页根/main原双重88%底色遮挡已局部修正，原生背景可见 | 默认/显式none不变，取消选图不写设置；A/B首页背景与新小图标基础原生检查已过（A 08:40 UTC，B 08:45 UTC）；完整明暗/对比度/缩放矩阵未验；资源库不透明画布另行评估，不降低所有卡片不透明度 |
| SVG导入与首页业务 | 原创几何SVG夹具导入成功3、失败0，重启仍3条；修正既有读文件助手的image/svg+xml后原记录封面可见；选择详情→收藏→首页真实最近/收藏已出现 | 复用原导入、收藏、活动入口，没有新增旁路接口；不是全部资源格式全链通过 |
| 工作区布局 | Linux950px右详情384px浮层在工作区内，单一页头；关闭/Escape后主区不被阻挡；左筛选显式打开在工作区内、不藏于全局导航下；260px停靠详情原生已见五颗完整大小星星在首行、“未评价”整词次行，无纵向逐字堆叠 | 此前顶部约270px密度缺口已由下列紧凑控制区迭代处理；更广主题/缩放仍待验 |
| 详情细化与动作接线 | `DetailPanel.vue`、`ResourceLibraryContextContent.vue`使用SingleImage.resourcePath显示真实封面；标题/类型/动作在前，元数据/标签早于评价，低强调删除位于评价之后，路径限两行、窄栏封面128px；修复GenericResourceView漏转发open/play/read/read-v2/visit，复用既有handleResourceAction；D主题260px标题/封面/动作、384px浮层已见，09:15 UTC实际点击“打开图片”成功打开SVG查看器 | 09:17 UTC最终260px原生已验：次要按钮单列且中文标签完整、封面128px、标题/主操作早于事实信息、实际打开后浏览计数1；CSS层叠回归14/14及最终构建通过；B主题260/384px仅为细化前初版观察，不代表最终全主题矩阵；其他动作/类型未全部原生验收 |
| 顶部控制区密度 | 范围与标签同一可换行行、工具栏不再强制三行；空闲标题保持可访问但不占可见行，活动标题/芯片/清除同一可换行行；Linux D主题1178px首卡顶部约255px（旧1180px约421px）；本阶段3张新QA SVG导入成功3/失败0，260px详情保留；10:42 UTC最终948px空闲、qa标签折叠/展开、选中摘要、清除、384px详情浮层/Escape均已验证 | 同版本A/B资源密度1178px与B260px详情基础原生已见；A124%放大布局已见，精确125%、完整对比度矩阵及Windows尚未验；云端窗口缩放曾间歇出现条纹，不能宣称永久图形修复 |
| Electron窗口缩放反馈 | App.vue最小修正显示换算2^level→1.2^level；21项挂载测试、TypeScript/构建通过；10:54 UTC Linux A主题1178px实际Ctrl+0后12次Ctrl+=显示124%（旧显示230%），重置100%通过，124%放大布局已见 | 精确125%及完整主题/缩放/对比度矩阵未验；与资源卡片缩放100→85是不同设置 |
| 资源缩放 | 修复首次150单位错误及Toolbar漏传pageType；80项定向和TypeScript通过；08:38 UTC原生已验：SingleImage无已存设置时默认100；键盘调整真实滑条为85、Tab、正常退出并以同一隔离库重启后仍85，3条SVG仍在 | 其他类型/缩放矩阵未验 |
| Windows/包 | Windows在主任务08:12检查仍离线，无新增原生证据或授权连接动作 | 不能用Linux路径mock代替；旧版提取AppRun启动已通过；FUSE挂载及本批新安装包未验 |

## 本批阶段账本（测试不是原生验收）

开发证据在本工作区 `../../evidence/`；仅在该工作区可用，不假定发行包含这些文件。每个数字只代表其批次，存在重叠，不相加为全量成绩。已执行f146与后续冻结源码两次完整快照，各自结果如下；后续快照新增34测试/1文件，不作受控性能对比，不从定向通过数推算全量成绩。

| 批次 | 结果/证据 | 解释 |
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
| 首页/材质/退役图片 | 首页276、主题70；16张图片源码121与构建后22项通过；home-tests、theme-tests、image-retirement相关日志 | 16张原作者默认封面/名片/仓鼠回退/赞助图退役；543项A/B/D主题资产和天爱星精灵保留 |
| 品牌/字体 | 六组31项及打包品牌断言通过；较宽36/37，失败为历史归档缺vite.config.help.js | 未删除或放宽失败断言；早期整合构建9.09秒通过 |
| 外观控件/画布/通知 | 控件99、首页画布47、通知/空态46、SVG MIME3项通过；theme-controls-tests、theme-home-canvas-tests、home-native-fixes-tests、svg-mime-after日志 | 局部源码通过与上述D原生观察分别记账 |
| 小图标/品牌 | 早期96项，最终聚焦100项及TypeScript通过（主任务执行回报） | 最终范围取代旧96项作为当前摘要，不与早期数量相加 |
| 布局/评分/守卫 | native-layout-final-all.log：124通过；native-layout-rating-tests.log：42通过；native-layout-toggle-guard-tests.log：44通过 | 早期70/53项为迭代批次；评分42与守卫44可能重叠，不合并成全量 |
| 详情细化 | 当前6文件83项定向、TypeScript及构建通过；初版曾160项定向通过 | 两次为不同迭代范围，不相加；最终CSS层叠回归14/14、构建及09:17 UTC窄栏原生通过；完整A/B主题与动作矩阵未验 |
| 顶部密度 | 初期两批95项；最终活动态43项、密度5项分别通过，TypeScript/构建通过；见density-tests.log、density-adjacent.log、density-active-final-tests.log、density-new-tests.log、density-active-tsc.log、density-active-build.log | 范围重叠，不相加为全量；原生仅上述D主题宽窄窗局部样本 |
| 缩放 | resource-scale-after.log：4文件80通过；resource-scale-tsc.log通过 | 邻接初跑resource-scale-adjacent.log为45通过/1旧previousOwner源码断言失败；后续守卫44项重跑通过，不隐藏初跑失败 |
| 集成与邻接 | 18文件220通过/1历史归档缺失；33文件757通过/3失败 | HomeTypeChips旧注释定位修复后35通过；另2项Linux上的Windows路径夹具仍失败；非全量全绿 |
| 类型/构建 | TypeScript通过（含修正早期测试Array.at目标库不兼容后重跑）；frozen-phase-build.log最终冻结构建10.47秒通过 | 构建通过不证明原生启动、包或全部业务通过 |

关键原生证据：`linux-sidebar-icons-d-current.png`（D图标/品牌）、`linux-home-empty-current.png`、`linux-notification-visible-verified.png`、`linux-svg-card-fixed.png`、`linux-home-populated-before-icons.png`、`linux-detail-950-verified.png`、`linux-detail-closed-950-verified.png`、`linux-filter-950-verified.png`、`linux-home-800-verified.png`。对应运行记录包括 `native-background-control.log`、`native-fixture-import.log`、`native-svg-home-pass.log`、`native-icons-layout-pass.log`。早期 `linux-theme-surface-current.png` 和 `linux-layout-959-obstructed.png` 是问题证据，不能标作修复后的通过截图。

密度阶段图形环境异常：早期948px调整曾出现条纹；外部启动器尝试 `--no-xshm` 后触发GTK MIT-SHM BadAccess启动失败（`native-density-no-xshm-failed.log`）。已撤回该外部诊断启动参数，普通重启恢复，之后1198→958→948重复调整可用（`native-density.log`）。这是云端间歇性缩放问题记录，不是永久图形修复，未更改应用或安全设置；宽窗截图为 `density-wide-native.png`。

## 前次f146完整套件：历史失败分类与后续验证

快照 `f146beae3e3d948aec41fb6bfe451c8ec34d7bab` 的690文件共10,151测试：9,982通过、168失败、1跳过；654文件通过、36失败，退出1，411.66秒。相较旧9,878/130基线，用例与收集范围已变化，不能将数字差直接当作受控新增回归数量。

168个失败断言分类：97恢复运行前提（73为Linux平台守卫、24为journal夹具缺`.grm-workspaces`父目录）、31其他Windows路径/进程/运行夹具、36陈旧UI/源码合同、2历史归档/工作区材料缺失、2性能预算。另有6个历史工具/结果文件缺失造成的收集失败，已包含在36失败文件内，不另加到168断言。

性能不能标作无害环境噪声：完整跑50k核心3350.0ms超3000ms预算、100k核心6105.9ms超6000ms；单worker隔离复跑50k为2943.1ms通过，100k为6427.2ms仍失败，需分析主机负载与算法因素，不能放宽阈值求绿。独立复跑总计21通过/3失败，另2项为旧图标选择器超时，不加到全量统计。

陈旧UI合同须在保留行为、可访问性、所有权与清理断言下更新；Windows/恢复须补真实平台和夹具前提，缺失归档要恢复或显式标阻断。分类不等于所有失败无害，也不证明全部替换行为已验收。完整证据见 `full-suite-current-classification-20261014.md`、`full-suite-current-20261014.log/.json`、`full-suite-followup-isolated-20261014.log/.json`（本工作区evidence目录）。窗口缩放反馈缺陷由独立原生检查发现，不归因于该次全量报告。

## 后续验收合同修复（不改写f146全量结果）

- 响应式合同9文件初跑273/273；之后补2项真实挂载动作转发用例，该动作文件11/11通过。最终库存275项尚未同次整批重跑。保留真实显示/关闭、所有权、监听清理与动作分派验证，非删除失败断言求绿
- 侧栏6份改动测试加既有图标套件共7文件串行196/196；此前未改路由用例在主机负载下曾超时，串行未复现，不宣称永久解决所有时序问题。日志：responsive-acceptance-tests-20261014.log、responsive-action-forwarding-20261014.log、sidebar-acceptance-final-serial-20261014.log
- 分析器现代化已最终冻结：71通过/4原有Windows夹具失败，共75项；12项旧源码失败已修，新增21项检查，Node语法检查通过；侧栏相关上传清单共8个文件；继续保留旧位图live路径BLOCKED，不伪造SVG原生证明。日志：sidebar-abd-source-modernized-20261014.log/.json
- 从main提交50d4109恢复4份真实退役帮助文件，仅放archive并添加来源README，清理合同6/6通过；未执行这些文件、未恢复运行时入口。完整3476项main树及恢复归档仍无3份缺失收集源，关联6个测试文件的收集阻断仍在
- 真实Windows恢复/平台守卫不变，100k推荐核心隔离6427ms仍超6000ms预算；最新PERF-03独立诊断为6942.5ms，尚无已测得的性能优化，不能覆盖或混入先前完整/隔离基线。执行连接恢复后已核对保存日志；后续冻结全量结果另列；不得把旧168失败减去定向通过数形成虚构成绩

## 独立性能修正阶段

最小变更仅建立一次批次内stable-ID卷查找，避免每条资源重扫200个卷；保留重复卷语义、输入顺序、路径校验、并发限制及真实fs检查，不建立跨查询缓存。8个聚焦文件238项通过，最终扩展查找用例10/10；选取8项性能合同通过，包括内存152.2MB≤200MB、并发32、SQL18、全部5000候选确实检查、心跳及清理。不同批次可能重叠，不相加为全量。

前9775.3ms、后7171.7ms均未满足6000ms预算；主机噪声也影响未改阶段，所以只能确认移除了重复卷扫描，不能宣称已测得速度提升或预算已过。该诊断与此前f146、6427ms隔离结果及PERF-03 6942.5ms分别保留。TypeScript初次暴露新增侧栏测试第352行themeId/never类型错误；复用已有SidebarProps接口作单行修正且保留原相等断言，随后26/26通过、tsc退出0。冻结后完整套件以maxWorkers1结束，结果见下节；新增卷查找10/10通过，整体仍有131失败。

## tuple前62ca源码冻结全量终态（2026-10-14）

此全量对应已发布62ca阶段源码，早于本次tuple物化，不能移作tuple后全量结果。691文件：671通过、20失败；10,185测试：10,053通过、131失败、1跳过。退出1，耗时1010.92秒，maxWorkers1；源码运行前后哈希一致。相较f146多34测试/1文件，因此保留两个快照分别记录，不能当作受控性能前后对照。

131失败分类：73 Windows恢复平台守卫（preparation23/request24/inspection26）；24 journal夹具因缺失兄弟`.grm-workspaces`目录而在平台守卫之前失败；20 Windows进程/运行夹具（ABD4/batchdriver13/messagecenter3）；11 Windows路径夹具（launcher2/cover2/r5path2/video3/tempdir2）；1历史配置备份库存；2推荐性能预算。另有6个缺失历史源造成的测试文件收集失败，零断言，已计入20失败文件，不加到131。

前次36个陈旧UI/源码合同失败及1个归档失败在本次消失，新增卷索引10/10通过；不能据此称全量全绿或Windows/安装包验收通过。性能仍需处理：50k核心3606.849898ms超3000ms预算，100k核心6913.764362ms超6000ms；未提升阈值，也未证明因果提速。

证据：`full-suite-final-20261014.log/.json/.exit`、`full-suite-final-failures-20261014.json`、`full-suite-final-classification-20261014.md`、`full-suite-final-source-before.sha256`、`full-suite-final-source-after.sha256`与空的`full-suite-final-source-diff.log`，均在本工作区evidence目录。

## 有界标签行物化阶段

卷查找阶段已发布并核对 `62ca9bc3083fca4de9c775169fda3e0737e6910b`，树为 `9815f692f6c7062a230ef9eb4aa84bca5b64ce83`，该头check-runs为0，不等于CI通过。本次只改既有`electron/utils/tag-batch-resolver.js`五列SELECT物化及4份测试适配/覆盖；raw().all()返回tuple后位置解构，保持相邻身份分组、规范排序、重复项、请求顺序、回退及公开对象形状，不加缓存/依赖、不放宽阈值。测试代理保留fluent raw()身份与all/get/run真实执行计数。

13个等价文件229项通过；诊断/性能合同选择13通过、4跳过，SQL仍18、单次标签全扫、所有候选检查、并发/心跳/错误隔离/连接清理保持，内存152.2MB≤200MB。Node语法检查及TypeScript退出0，5个文件已冻结；tuple后没有完整套件重跑，10,053/131/1仅为此前62ca源码基线。

同一真实SQLite、100k实体/500k标签的6次交错测量，tuple为911.2/1030.8/1334.0ms，对象为1595.7/2869.0/3631.1ms；计时后全部返回map哈希相同。该有界tag阶段探针支持小改动，不保证生产整体提速比例。端到端顺序诊断前6468.6ms、后10623.5ms均超6000ms；未改阶段也明显膨胀，不能归因为整体提速或因果退化，预算仍未恢复。

证据：`recommendation-tuples-verification-20261014.md`、`recommendation-tuples-final-20261014.patch`、`recommendation-tuples-interleaved-20261014.jsonl`、`recommendation-tuples-before-20261014.log`、`recommendation-tuples-after-20261014.log`、`recommendation-tuples-equivalence-20261014.log`、`recommendation-tuples-contracts-20261014.log`、`recommendation-tuples-typecheck-20261014.log`。

## Linux分类生命周期与共享确认焦点修正

分类QA以已发布 `22c8cdbec960b8cb6b45bea7f8948295bfbd87d5` 为起点，7份提交清单文件Git SHA匹配，构建通过、1,388个同步运行文件SHA-256匹配；保留独立Node/Electron依赖，未安装或重编译原生依赖。真实Linux Electron A主题1178×814，使用现有隔离QA库及3张原创SVG，不接触个人SaveData/Backups。

已原生验证：脏新分类草稿取消确认保留内容、X重新确认放弃后新建为空；创建alpha/beta两分类，双击保存只生成1条；alpha改名、下移排序；QA1加入改名后的分类，中心计数1/0、首页SingleImage=3与分类计数/顺序正确，分类资源页显示唯一QA1；正常退出并重启后名称/顺序/计数/成员保留。

发现真实缺陷：取消放弃草稿确认后焦点落到body，重复Escape无法再次打开确认，重启后仍可复现；X仍可用、无观察到的数据丢失。共享FunConfirmDialog恢复焦点所有权的最小修正及2项测试已完成，9文件92项、TypeScript/构建通过；修正后main-Cu-bzaux.js原生复验通过：新建qa-fixed→Escape→点击取消恢复名称输入焦点；第二次Escape打开确认，确认内Escape返回保留且聚焦的草稿；第三次Escape重开确认，确认放弃关闭两弹窗并把焦点交回新建分类按钮；Return重开空表单，干净Escape直接关闭。中心仍仅beta=0、renamed=1，无QA草稿被保存。补丁后只复验该弹窗链与保留状态，前述创建/改名/排序/成员/首页/重启是补丁前22c8证据，不混称整链同版复验。

原始报告与截图：`category-lifecycle-20261014/report.md`，其中05-category-count-one.png及09-restart-category-resource.png为分类计数与重启成员证据；11–15为修正后焦点/重复Escape复验证据。未验Windows、安装包、删除/嵌套移动、多主题/资源类型完整矩阵；此补丁后无全量重跑，10,053/131/1仍是tuple及本补丁之前的62ca源码结果。

## 侧栏收起入口可见性（与分类焦点修正同批）

用户反馈收起按钮难以找到。原生确认既有顶部和分类边缘控件都存在且可操作，但尺寸/透明样式使入口不明显；未新增状态或另建收起逻辑。App.vue保留44px顶部按钮，将20px外链主题图改为24px currentColor线性SVG并加动态title；AppNavMenu.vue把32px透明/16px图改为36px常驻边框底色与20px左箭头，沿用原handler、焦点与独立owner。

4个spec最终串行157/157，TypeScript退出0、Vite构建退出0，最终产物main-e8cFisZP.js确认SVG。初轮并发有1项路由5秒超时，单worker全过；保留该观察，不宣称所有时序问题已解决。两份测试变更覆盖语义、图形、收起后焦点/恢复及独立owner。

最终原生1178×814：全局关闭后顶部按钮仍可见并可恢复，资源标题收起后rail可恢复；800×814：全局按钮仍可见可打开，资源收起/rail恢复通过。报告为`sidebar-collapse-20261014/report.md`，截图06–08。未做完整主题、Windows、安装包或补丁后全量验收。

本轮分类焦点与侧栏可见性以22c8cdb为基线共同形成开发分支源码更新；实际推送以远端分支为准，不表示正式安装包发布。

## 单图默认文案清理

分类/侧栏合并9路径阶段已于13:26 UTC发布并核对 `d71d148f81a840741e23c8aa54e1ab49cfa146b1`，树 `a302bd4dc53210cbdff2ddf307b54271aec80e3f`，check-runs为0（不等于CI通过）。本轮是其后的有界默认文案清理，推送以远端为准。

唯一生产变更为`configs/pages/singleImagePage.json`默认名“单图喵”→“单图”，描述“可以管理单一图片文件喵~~~”→“可以管理单一图片文件”；既有CustomPageManager fallback与SYSTEM_CATEGORY_SEED已经使用中性名。更新2份默认夹具，新增`single-image-default-copy.spec.ts`验证真实随包配置、fallback、分类种子与实际PageConfigLoader启动/新模块重载。保留`category-legacy-import.spec.ts`对用户自定义“单图喵”的兼容断言；不迁移用户数据，不改ID、键、图像或归属信息。

6个聚焦文件79项通过，TypeScript退出0、Vite构建退出0（既有Sass弃用警告保留）。Linux Electron29.4.6实际生产dist、桌面创建的全新专属隔离库，启动与正常退出重启后侧栏、页头、文件夹根及类型范围均显示“单图”，描述中性，选中页恢复；QA应用已正常退出，未接触个人SaveData。初次短smoke因执行器与桌面/tmp不同而提前退出，改用桌面自有临时根并保持运行后完成复验；无关Ctrl+F12注册警告仍记录。

证据为`default-copy/report.txt`与同目录两张未修改截图。未重跑完整套件，10,053/131/1仍为更早62ca源码；未验Windows、完整主题矩阵或安装包。

## 分类卡比例、文字和边框细化

默认文案6路径阶段已于14:39 UTC发布并核对 `2a8999aad0885e9cfaac1aea8b26416caea0ebcd`，树 `49ae0c28ca5cedf1ab871dc8ded9a735fa884cf0`。本轮基于其调整3个Vue文件与2个测试，未改分类记录/ID、路由、写入、动作映射、树、主题资产或状态所有者。

旧gallery允许10rem列，在详情栏旁约550px区域挤出3列而使文字/徽章换行，卡片偏细长。现按实际gallery内容宽度作命名容器查询：大于32rem为等宽2列、以下1列；10rem最小高度、自然内容高度，不强制固定比例。标题16px、描述/操作14px、元信息12px，内边距16px、组间距10px，保留44px操作点击区和完整标签；边框更低强调，只移除详情内层边框/阴影，保留外层工作区。窄抽屉由已有chrome提供标题，仅隐藏重复内标题，宽屏标题保留。

10文件189项通过；旧几何断言曾中途失败后按新基础/容器规则精确更新，后续分类抽屉标题修正再跑71项通过，范围不累加。TypeScript/构建通过。证据为`category-card-proportions-20261014/design-report.md`、`tests.log`、`overlay-polish-tests.log`、`tsc.log`、`build.log`、`changed-files.json`，旧断言失败保存在`superseded-old-geometry-assertion.log`。

最终原生main-WP_HRkEl.js：fresh-default QA运行目录672个dist文件与构建逐字节一致；1178px约270×171横卡，800px导航自动隐藏时约375×171，标题/描述/计数/进入资源/更多无溢出，窄屏空白与选中详情均只有一个“分类详情”，宽屏保留标题。同设计先前density QA库已验仅选择、进入3条QA资源、更多菜单/Escape、详情关闭/重开及侧栏收起/恢复；A/B/D宽屏基础目视通过，只有A验窄屏，不是完整矩阵。

最终截图为`category-proportions-final-wide-1178.png`、`category-proportions-final-narrow-800.png`、`category-proportions-final-detail-800.png`。fresh-default库显示中性“单图”，旧density库自定义“单图喵”未迁移。初次条纹经不改启动flags的正常退出/重启恢复，不声明永久图形修复。QA应用已正常退出；同源tar.gz候选已独立完成提取后原生启动与自动正常退出，范围仅启动链；不能扩展为完整打包业务、AppImage或Windows安装器通过。本轮无完整套件重跑，10,053/131/1仍为更早62ca源码。

## 当前Linux tar.gz候选：提取后启动验证

最终`藏宝箱 0.7.5.tar.gz`约195MB，SHA-256 `0a00f2ccb57b45b306b600b5d5cbd98d0d5f78b01d5a2b9201946333918cdabd`，包含main-WP_HRkEl.js。基于2a8999a加分类卡后续修改，由final-source-manifest.json标识，不冒充干净提交构建。16:03 UTC核对2,756份活跃源码文件匹配；之后状态文档变化不自动进入包，也不保证未来提交逐字节相同。早期main-CP7rwrAg.js产物仅诊断，已被替代。

16:07 UTC最终tar.gz提取包在云端真实桌面使用全新专属绝对临时数据根启动：退出0，app-ready、数据库迁移0→8、window-created、page-loaded/preloadPresent=true，无main-error/page-load-failed/renderer-gone，自动正常退出后无残留窗口；未用个人SaveData/Backups。保留缺失system dbus与截图快捷键冲突，日志因此有renderer-console-error，不是零警告。

构建使用既有Electron29.4.6及已验证SQLite ABI121，shared依赖哈希未变；包内SQLite SELECT1成功，bootstrap/shared pet layout/renderer资产存在。未下载/安装或重编译依赖、未改安全开关。此结论仅为提取包原生启动：包内重启持久化、托盘/图标交互和完整视觉/业务仍未验，AppImage未重建且FUSE/wrapper验收仍开放，Windows未验，非正式发布。

独立报告位于本工作区`../../package-current-20261014/evidence/report.md`；同目录保留final-source-manifest.json、final-artifacts.sha256、final-source-comparison.json、native-smoke.log、native-smoke-exit.txt、native-smoke-result.json及原生隔离根记录。构建报告较早的“无GUI操作”仅指构建步骤，后续原生启动结果以上述16:07节为准。

## 最新118756ce证据复验（2026-10-14）

分类卡7路径阶段已于16:11 UTC发布并核对 `118756ce08184711071a0f4f1033627f2e2b9fc8`，树 `b4df3fa8024de73dc4361cd62ae275cf56e14d9e`，check-runs为0，不等于CI通过。本轮仅汇总已执行证据，无产品源码变化。

最新串行全量：694文件675通过/19失败，10,204测试10,074通过/129失败/1跳过；退出1，772.44秒。最新7份变更清单Git blob在运行前匹配；此为变更清单对应，不冒充独立拉取完整提交树。2,074份非文档/非生成源码前后SHA一致、diff退出0，manifest SHA256为2635bc4c849cdbc91b90907e308a28c8e474c8c4142ccdb8930b4cec4beb2e2d。对比上一完整快照没有新失败身份，增加19测试/3文件且未删除用例。剩余129断言为73 Windows恢复守卫、24 journal前提ENOENT、20 Windows进程/运行夹具、11 Windows路径夹具、1历史配置备份库存；另外6个历史模块缺失收集失败零断言，已含在19失败文件内。50k2759.4ms与100k5953.9ms此次均满足原预算，只能称本次共享主机样本通过，不抹去历史失败或宣称稳定/因果提速。实际执行16:15:00–16:27:54 UTC，100k预算余量仅46.1ms；报告为`full-suite-latest-20261015-classification.md`。证据：`full-suite-latest-20261015.log/.json/.exit`及同前缀source-before/after.sha256、source-diff.log；目录日期标签不改变实际2026-10-14执行日期。

分类关系删除有界QA：2文件78/78（8.23秒），原生118756ce/main-WP_HRkEl.js运行文件1,388项哈希一致。新建QA分类并为QA1增加关系时保留已有分类成员；隐藏后仅在隐藏范围可见且仍可进入QA1，显示恢复；删除提示确切目标/1关系/无子节点，确认需勾选，取消保留分类及成员；再次确认后仅该分类/关系消失，3条SVG记录和原始文件SHA-256均不变，无关分类仍含QA1，正常退出重启后保持。未验嵌套父项删除/提升、隐藏态重启、多主题/类型、Windows或包内业务，未作物理资源删除。证据`category-removal-20261015/report.md`及截图/前后文件哈希；实际执行16:08–16:17 UTC，20261015只是预先命名标签。

当前AppImage SHA256 `2249a938b2fb1fe660199f302f92bb39e30395eb8f860e6b0ebc6b04e10f4cd1`；官方appimage-12.0.1.7z SHA512验证后在隔离缓存使用，构建与提取均退出0。提取asar/Electron与tar.gz相同；5份变化源码/测试Git blob匹配118756ce，两份打包后更新状态文档不在此匹配声明内。16:18 UTC标准APPDIR指向squashfs-root、全新隔离根执行未修改AppRun，app/db/window/page与preload=true，退出0，无main-error/page-load-failed/renderer-gone；dbus缺失/截图快捷键冲突仍在。没有FUSE挂载或主机/安全配置修改；当前条件未复现历史崩溃，不是根因已修。挂载AppImage、完整业务、Windows、正式发布仍未验。独立报告`../../package-current-20261014/evidence/report.md`含helper校验、artifact哈希、published-phase-correspondence及apprun-smoke日志/结果。

隔离备份原生QA后续完成下述有界生命周期；不延伸为恢复或保留清理验收。

## 隔离备份生命周期与启动器夹具后续批次

前一证据文档批次于16:31 UTC发布并核对 `9638a457a94bc9a7e363f175820f5f896210469c`，树 `b34c6d361228f59a2c1623118545c101b0c39102`，父118756ce，check-runs为0不表示CI通过。本批产品源码不变，增加备份原生证据及1个启动器测试夹具修正；10,074/129/1仍为夹具修改前全量，没有新全量或算术推算成绩。

使用未修改的提取AppRun与APPDIR，在无应用运行时复制助手QA库至专属根，确认3合成SVG/2QA分类、无symlink、自动备份关闭及默认数据位置；只创建新snapshot-*数据库快照，不触发SaveData_N保留/清理。原生创建、schema8/database-only校验、精确目录打开（database.db+manifest.json）、Ctrl+Q退出0、同根重启并精确选择快照复检均通过；数据库/manifest重启前后SHA一致，只读integrity_check=ok，3资源/2分类保留。

初次打开目录观察不确定，限定重试后看见确切目录；重启后摘要/open-last消失符合组件refs及每进程sender状态，不推断跨会话保存承诺。首次重启后误选父目录校验失败，准确选择高亮快照目录后通过，未证明快照缺陷。证据`backup-lifecycle-20261015/report.md`、01–07截图、前后哈希及退出记录；UTC创建16:23:40.337，20261015只是目录标签。

未执行恢复、运行库替换、回滚、媒体包含备份、保留清理、物理删除、挂载FUSE或Windows验收；restoreReady仍false，独立恢复语义研究尚无完成结论，不启用恢复。

启动器仅测试夹具改变：成功路径以宿主自有真实绝对临时路径替代C:/字面量，全部断言与拒绝分支保留；27启动器+6隔离项及TypeScript通过。未改生产代码/路径隔离，Windows原生未验；测试blob清单`native-launcher-fixture-blobs.json`。

## 当前分类操作/资源标题功能基线与只读语义后续阶段

此阶段此前基线为 `d13db31e829ba01e410bfc9885ebe2fb535134e2`；该阶段已发布基线为 `9e8b671ba03f10e3eb253917c16f677d53b0044c`，树 `67f653a2fdf7ee8f6b6fb3fb38303ad650f39836`。用户16:49反馈此轮视觉仍过于简单，要求研究Apple设计指导；本轮只作为功能验证基线，不是用户认可的最终设计，后续工作区视觉细化已实施，有界原生QA通过，详见下一节。本轮用户优先项是分类按钮重设计及资源预览下方白色标题区留白；UI沿现有横向分类卡和业务状态调整，10文件最终150/150定向通过，补充15/30/150缩放含元数据/不可用/收藏/操作覆盖；最终TypeScript和冻结运行时Vite构建通过。前阶段最终记录为A的1178/800原生按钮/菜单/Escape/选择/进入（主题归属本轮未重新核实）通过；15/50/100/150缩放、长短标题、窄详情作者/描述/操作及窄分类标签/操作已验；单行标题区约39px、双行约59px，预览不变。云端原生HTML tooltip呈黑矩形，其文字未验证；本阶段未验B/D或Windows，不是完整主题/平台矩阵。

样式实现仅沿既有控件：范围共享低强调分段托盘，选中项抬起，新建为主色；分类卡/行进入统一软主色胶囊和尾箭头，更多用可信省略号SVG并保留44px目标/语义标签/焦点与Escape。MediaCard标题去掉强制3em占位，100%垂直padding为8px、末项无额外底margin，空标题区可折叠；保留封面比例、缩放、双行长标题、元数据/收藏/不可用/操作条件和既有tooltip接线。tooltip接线测试不等于此次原生文字可读性通过。

实施证据`card-action-caption-report.md`、tests/tsc/build日志与11文件精确哈希；原生证据目录`card-actions-caption-20261015/`的01–12截图、runtime-parity.json、native.log及前后夹具记录。截图重试后最终画面已确认；不得把云端截屏过渡帧当产品失败或把其恢复称永久图形修复。

独立只读恢复语义提取仅3个实现/测试文件，原语义函数除调用者所有权注释外保持字节一致；wrapper路径、sidecar、身份、打开/关闭及Windows守卫保持。14项新真实SQLite用例覆盖有效schema、journal模式、真实索引损坏integrity失败、版本/缺表缺列/view、查询故障、精确读序列、数据库/目录不变与调用者连接所有权。语义14+平台守卫5+bootstrap12+snapshot source9共40/40，TypeScript退出0；旧target-inspection在Linux为1通过/26Windows平台阻断失败，不能作为Windows操作验收。

仍未交付可执行恢复，合法恢复请求bootstrap退出78，restoreReady不据此改变；无UI/IPC/bootstrap接线、真实恢复或依赖重建。证据`restore-semantic-20261015/report.md`、patch及focused/target/tsc日志。该阶段完整套件为118756ce的10,074/129/1，早于启动器夹具、本轮UI与语义改动，不推算新全量成绩。

## 工作区视觉细化与项目内设计技能（有界原生QA通过）

本轮基于已发布9e8b671，在现有分类和资源工作区内细化表现：移除重复嵌套圆角框、边框和模糊层，统一标题/搜索/主要操作与工具栏的水平对齐，形成连续内容画布；分类范围改用低强调文字与下划线导航。停靠检查栏用单一分隔线，分类关闭入口复用既有页头actions slot，移除空页脚；浮层仍保留不透明背景、边框、层级和原有关闭/焦点恢复。分类卡保留双列尺寸、选择与明确进入的区别；资源分页、搜索IME、筛选、实际计数和现有状态所有权不变。

14个源码/测试路径对应17个spec、289项定向通过，最终TypeScript及Vite构建通过（18.32秒）。包括前阶段150项及共享工作区、抽屉、响应式、工具栏搜索/IME、分页与9项新组合检查，存在重叠，不相加为新全量。原有media-card-tag-click夹具的fun-card未解析警告保留，5项断言通过也不是原生GUI证明。证据位于本工作区`../../evidence/workspace-refinement-report.md`、`workspace-refinement-tests.log`、`workspace-refinement-tsc.log`、`workspace-refinement-build.log`、`workspace-refinement-file-verification.json`；最后一项记录14条路径的字节数、SHA-256与Git blob标识。

用户要求研究Apple设计指导，随后明确授权只在本项目安装；仓库根`.agents/skills/`现已验证安装`apple-design-skill`、`frontend-design`、`interface-design`、`review-animations`和`animation-performance`五项，附来源固定提交、安装清单、逐文件哈希与许可证；仅本地项目可用，无全局配置更改、hooks/可执行脚本或新增运行时依赖。技能远端blob暂存首次在75/179时取消；用户随后授权恢复上传，第二次在95/187时再次取消，已停止，未创建技能tree/ref或完整远端清单，不宣称技能已发布到远端。Apple指导用于层次、分组、减少嵌套和克制控件装饰，不代表原生AppKit实现或HIG认证；44px目标沿既有产品合同保留，不宣称是通用macOS要求。A/B/D素材、字体、主题tokens及现有全局导航保持，未引入SF字体/Symbols、系统窗口控件或新的主题运行时。

同版本Linux A/B/D分类1178×814与800×814有界原生检查通过，主题均由设置页核实。初始夹具实际为D，最初误标为A的01–15截图已更名、像素未改；A/B随后显式选择并确认，旧阶段A记录不作为本轮证据。页头/搜索/主操作对齐、范围导航、停靠检查栏及窄浮层无观察到的裁切；分类正文选择与明确进入分离，菜单开关/Escape、检查栏X/Escape通过。D资源网格/列表/Tag筛选及清除、窄菜单/长标题详情通过，B窄网格可用；15/50/150%缩放已见，98–99%中间态不写成精确100%。分页只验3条记录的第1/1页及禁用前后按钮，未验多页导航；有限焦点观察不等于完整键盘遍历/焦点陷阱或实测WCAG对比度。早期批量输入中的关闭过渡观察经重新打开/单次操作复测通过，不作为产品缺陷。原生证据`../../evidence/workspace-design-native-20261014/report.md`及25张原始JPEG、`screenshots.json`、`runtime-parity.json`、`runtime-after.json`；1,390运行时文件同步一致且退出前未变，QA正常Ctrl+Q退出。

单图资源组入口与后端允许类型不一致，已追溯到9e8b671基线，后端在数据库写入前拒绝不支持类型；此既有功能缺口不计作本轮新回归，也不宣称该链路通过。资源组能力门控及音频修正的后续实现与原生边界见顶部最新状态，本节只保留当时证据；完整资源类型/交互矩阵和用户最终设计认可尚未完成；用户16:49“过于简单”的反馈仍属前阶段事实，不能被定向测试抹去。本轮未重跑全量或制作验收新包，Windows仍离线/未验。该阶段完整成绩为118756ce的10,074通过/129失败/1跳过，早于启动器、UI与语义改动。恢复仍禁用，合法恢复请求bootstrap退出78。本轮14个冻结UI源码/测试blob已暂存并逐项验证，清单`../../evidence/workspace-refinement-blobs.json`；暂存不等于创建提交或更新分支，该暂存阶段尚未提交/发布；随后工作区细化已随00fa55fe发布并核对16条路径，见顶部最新状态。完整项目优化/设计/图标审计清单另行整理，不把本节有界检查扩展为全项目审核完成。

## 既有开发基线能力（勿重复开发）

- 资源组创建入口与页面保存接入退出等待，区分关闭主窗口与退出整个应用
- 全目录备份使用独立 SQLite 在线快照，并只清理本应用确认完成的历史备份
- 资源卡片和搜索交互改进；资源总览新增名称搜索，可组合类型、标签筛选
- 资源总览离开再返回时保留当前搜索、筛选、排序、页码和选中项；重新读取资源记录，避免显示过时数据
- Linux 原生本地页面路径识别、打包入口及用户数据目录/可写配置覆盖层
- Linux 清理限定在明确的应用自有子路径，保留根目录、数据库、设置、外部文件和链接越界保护
- 可选伪装素材目录统一解析，由主进程生成正确转义的图片 URL；缺少自定义素材仍使用默认封面和文字
- 不安全的在线存储目录搬迁已停用，设置界面明确说明；已有自定义库仍可读取
- 本地 HTTP API 默认关闭，普通界面继续使用原有 IPC；显式启用时仅接受符合边界的本机请求
- 修复快照测试对大型 Buffer 的低效逐属性比较，保留逐字节相等验证和原测试时限

## 历史阶段账本（不自动适用于本批新UI）

| 阶段 | 已有证据与修复 | 未闭合事项 |
| --- | --- | --- |
| 初始已提交基线 | TypeScript/Vite通过；全量9,813通过、155失败、1跳过，674文件中27失败；HTTP边界新增37通过 | 该基线GUI/安装包/SQLite ABI当时未验 |
| Linux首轮原生 | 云端真实Electron、隔离临时库；官方better-sqlite3 12.6.2 Electron ABI121独立环境加载，未替换Node测试依赖；首页/空库/分类/设置/中英/明暗与窄窗样本；修复导航素材包覆盖暗色与hover变量 | 更多格式/托盘/完整原生业务未齐；GRM_DISABLE_GPU=1仅用于虚拟显示，不改用户默认；Linux/macOS不再默认强制Windows D3D11/DirectComposition，Windows及显式覆盖保留 |
| 图片与搜索 | 页面清单大小写修正；两图导入2成功/0失败、封面可见、重启存在；重复导入新增0/重复2/失败0；名称搜索、选择、分类返回保留；四语言导入标签字典通过；临时目录/平台文件名夹具修正且清理边界未放宽 | 不等于全类型与Windows原生通过 |
| 打包中间基线 | shared/pet-layout.json漏包修正；Linux unpacked启动并建隔离库，生成AppImage/tar.gz；打包/翻译34项及类型/构建通过；排除未完成恢复草稿后的验证副本全量9,860通过、130失败、1跳过，678文件中20失败 | AppImage缺libfuse.so.2，解包AppRun仍崩溃；直接程序可启动不算AppImage通过；桌面入口显式窗口类避免工具默认附加--no-sandbox |
| 本地路径/漫画 | POSIX路径入口修复，Windows绑定不在Linux回退；含#/%/空格的两页CBZ实际导入1成功/0失败；archive注册/编码、标题对象、大小显示与主侧栏遮挡修正；两页/中文名/缩略图/键盘/850px/Escape原生可用；不放宽sandbox或webSecurity | Windows盘符/UNC、POSIX与真实ZIP字节属于代码回归；不是Windows原生证据 |
| 历史已提交完整基线 | 路径/归档/IPC40、阅读器/主题回退/会话83项；退出夹具修正后12、性能原阈值单跑15通过；重建tar.gz在已关闭的隔离QA库启动，漫画键盘翻页正常、退出0；全量9,878通过、130失败、1跳过，681文件中20失败 | 仍非全绿；Windows合同/路径、历史材料等失败保留；旧tar.gz不能证明本批新UI包已验 |

测试分层及前提见[测试说明](testing-layers.md)。历史性能单跑不能清零全量失败，旧截图不能替代同版本证据。

## 日常可用版的完成标准

以下是后续验收清单，不是已经通过的声明：

- [ ] 全新隔离安装可启动，空资源库导航与提示正常
- [ ] 添加/导入代表性资源，修改名称、分类和标签，搜索/筛选/收藏/资源组/打开链路可用
- [ ] 重复和取消操作不产生重复记录或卡死，文件丢失时有可恢复提示
- [ ] 重启后记录、设置和资源组保留；保存期间重复退出不会丢失已接纳写入
- [ ] 快照备份及校验完整验证，损坏输入拒绝且不修改源数据
- [ ] 原始素材齐全，目标系统安装包使用正确的 Electron 原生依赖并能正常启动
- [ ] 同版本宽窄窗口、缩放、长标题、键盘操作、图片失败、托盘和系统文件打开实测通过

## 功能边界与阻断

- 快照当前支持备份创建和校验，不提供可执行恢复流程。不要手工替换运行中的数据库
- 所有平台暂不支持在应用内搬迁存储目录，避免直接复制运行中的数据库；详见
  [存储搬迁说明](storage-relocation-safety.md)
- Linux 保持有限兼容范围；Windows 的卷绑定、注册表/快捷方式、外部工具及游戏启动能力
  不能仅凭代码构建视为已移植。详见 [Linux 兼容说明](linux-compatibility.md)
- 历史素材包的下载仅用于恢复源码完整性，不代表其中图片属于用户原创或获准继续使用。原作者默认封面、名片、仓鼠回退图与赞助图共 16 项已退出当前运行目录；A/B/D 现有 543 项主题资产与天爱星精灵保持不变。先前含原作者素材的截图不作为本次视觉验收证据。`disguise/` 是可选自定义内容
- 不自动移动已有个人库，不把测试指向个人 SaveData/Backups
- 本地 HTTP 接口的显式启用仍允许本机原生进程访问，不是带用户认证的远程服务；详见
  [本地 API](local-http-api.md)

旧 README 中资源组变量名/退出编号等已修复问题不再是当前阻断。
快照未包含部分旧 `deepseek-tasks` 文档；这些不可用链接不构成本分支的验收证据。


## 后续维护与防重复边界

- 开发前先查[模块状态](development-status.md)和[接口登记](interface-registry.md)，沿已有入口修真实缺口；资源身份、查询、收藏队列、数据库和路径守卫不另建一套
- v4视觉候选 `runtimeIntegrated=false`，没有接入产品运行时，不作为A/B/D替代或发布证据
- SingleImage缩放重启和260px评分局部样本已闭合；下一步补完整主题对比度/明暗、更广类型/缩放矩阵及新密度完整主题矩阵与精确125%验证；Windows恢复在线和包验收另记，不掩盖恢复流程、AppImage和全量失败
- 同一模块状态直接更新本表，阶段账本保留证据与失败，不再靠末尾重复追加制造互相矛盾的“待验/已验”
