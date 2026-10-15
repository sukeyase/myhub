# 模块开发状态与禁止重复开发边界

核对日期：2026-10-15。范围：当前 `green-resources-manager` 源码工作副本及历史需求、实施收据。本文是当前模块盘点，不是发行验收证明；维护者交叉核对源码、接口登记、执行日志与主任务原生观察，未额外重跑测试。

快速查阅：[模块表](#3-模块状态表) · [接口登记](interface-registry.md) · [完整历史验证](development-status-history.md)。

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
4. 恢复、AppImage的FUSE挂载/本批新包、Windows原生与全量失败清单属于真正未闭合项；分别跟进，不借局部通过清零旧失败。
5. 首页/主题调整只改表现和必要接线；资源身份、分页选择、查询、数据库写入、路径守卫继续由已有模块拥有。主题仍复用A/B/D和外观单例，禁止并存另一套未经采用的候选运行时。
6. 提交/发布是独立状态：源码存在→定向通过→原生验收→提交→包验证→发布不能合并成一个“完成”。开发分支源码更新不得表述为正式安装包已上线。

## 5. 来源与维护

- 当前应用：[源码索引](../src/README.md)、[发布状态](release-status.md)、[测试分层](testing-layers.md)、[存储搬迁边界](storage-relocation-safety.md)
- 历史主分支核对副本：[README](../../../../resource-design-review/resourcemanage-main/README.md)、[阶段索引](../../../../resource-design-review/resourcemanage-main/deepseek-tasks/README.md)、[主计划](../../../../resource-design-review/resourcemanage-main/deepseek-tasks/MASTER-PLAN.md)、[8月状态](../../../../resource-design-review/resourcemanage-main/deepseek-tasks/CURRENT-STATE.md)、[历史收据目录](../../../../resource-design-review/resourcemanage-main/deepseek-tasks/results/)。这些相对链接只在本次审阅工作区有效，不假定发行包包含历史副本。
- 本轮证据位于本工作区 `../../evidence/`；具体日志/截图名见发布状态。它们是开发证据，不保证随发行包分发。本文维护者未额外运行测试；原生几何和提交状态由主任务确认。

维护时同时更新“源码、测试、原生平台、提交/包状态”四类证据；未列出证据的功能不写“已验收”，已有模块也不降级成“未开发”。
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
