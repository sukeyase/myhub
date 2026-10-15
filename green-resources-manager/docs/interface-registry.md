# 现有接口登记表（开发复用入口）

> 依据当前工作树源码静态核对，日期：2026-10-14。本文登记已经存在的实现，不代表本次执行过测试、启动过 Electron、验证过 Windows 原生能力或调用过 HTTP 服务。源码、类型声明与运行结果有差异时，以 handler 校验和对应测试为准，并补充契约测试；不要复制出第二套实现。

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

### 本轮接口归属（沿现有owner，不另建实现）

| 入口 | 保留的合同与本轮变化 | 不越过的边界 |
| --- | --- | --- |
| `src/utils/localCoverUrl.ts` / `recommendationCoverUrl.ts` | 中性纯格式器及旧名称同函数导出；已有URL原字节、原始路径编码、无效输入空串 | 不替代Electron协议、文件权限或availability owner；不新增IPC |
| `HomeRecentStrip.vue` | 仍只由entries/selectedKey展示并上抛select；源变化与迟到error由本地失败缓存处理 | 不写活动/收藏/资源，不改metadata、SingleImage schema或选择身份 |
| `GenericResourceView.vue` context close | 只更新scoped视觉令牌、44px尺寸和focus；沿现有原生button/关闭及overlay/dock owner | 不增第二个close监听，不改焦点、事件、payload或本地化合同 |
| `recommendation-display-tags-contract.spec.ts` | 八项公开行为验证索引/显示顺序、空缺表、选择排序、变更隔离及公共helper兼容 | 生产服务已恢复基线，不保留延迟分配优化，不把通过当性能改善 |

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
| `databaseSnapshotCreate/Inspect/OpenLast` | 无参数 | DatabaseSnapshot*Result；创建/检查数据库快照、打开上次目录；没有公开 restore preload 方法 | `electron/ipc/database-snapshot-handlers.js`、`src/types/databaseSnapshot.ts` |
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
