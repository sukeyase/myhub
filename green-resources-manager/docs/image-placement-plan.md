# 图片放置计划：固定外层布局后的资产分工

更新：2026-10-15 14:53 UTC。范围：当前项目的实际组件、A/B/D manifest、主题解析器与已有图片消费者。用户07:04要求先明确“什么地方用什么图片”；07:05提出按本机时间切换晨/昼/昏/夜及Live2D，07:09进一步授权并行探索少量动作的Live2D/Live2.5D效果。本文件是放置与验收合同，不是新原生验收收据；本次仅编写此文档。

**08:22新反馈，设计复审中**：用户要求A/B/D各有对应人物，并指出分类密集区缺少磨砂/可读性，要求重新目视检查。A/B人物身份与资产、共享局部表面和分类由并行任务审查；可恢复密集卡片的选择性局部模糊，但不能铺整页模糊或覆盖人物焦点。下列原始分工及第9节已验结果是此前本地快照，不能表示新要求已实现或整体设计已接受。远端/待确认blob审批均不变。

**09:26当前实现覆盖说明**：A/B规范人物身份已恢复为v5，D仍v3；下表较早A/B无人物v3构图作为历史计划保留，不是当前生效资产。当前库存561项、分类图8项；分类minimal/illustrated对两种卡片有效、独立于ordinary/frosted，illustrated使用104px art strip；分类插画不能挪作资源封面。ordinary详情/选中卡片不透明度已修正。B minimal普通/玻璃、A资源和D分类已有Linux配对图，新修正仍待原生复验。main-D0UANwce的tsc/Vite通过，当前portable运行中。首个blob审批已解决，其余上传处于设计暂停，当前无待确认审批；尚未发布。

当前 A/B/D 内置场景使用对应主题目录内的 `raster/widescreen-hd-light.webp` 和 `raster/widescreen-hd-dark.webp`。ImageGen 修图的原生尺寸为 1672×941，发行文件经 Lanczos 缩放为 2560×1440 并以 WebP 质量 92 编码。下文的既有 PNG 场景仍保留在资产库存。分类专用图为A/B各自`category-art/game-v4.png`、`books-v4.png`，D为`category-art/video-v3.png`、`single-image-v3.png`、`novel-v3.png`、`game-v3.png`。这8图仅供对应分类illustrated条带，不承担场景/用户资源封面职责；缺专用图保留现有语义fallback，不把其他分类插画冒充真实封面。

**10:39验收状态覆盖**：main-D0UANwce runtime未再改；普通选中卡/详情不透明、快速材质/illustrated切换后侧栏跳转及重开、重启持久化、800px两列已有Linux原生验证，D夜间普通/玻璃对照已交付。首轮745文件中6文件/13项失败为旧测试期待，修正6测试文件与harness后249项聚焦通过，全量重跑进行中；详见[发布状态](release-status.md)。后续GitHub审批10:34转交后待确认，分支未更新，较早“无待确认审批”仅为当时状态；新备份检查点早于最新测试修正。

- 待润色：illustrated未匹配类型仍使用原亮色SVG资源封面fallback，无暗色变体且D浅渐变硬编码；规范8张PNG不受影响。下一轮可仅将未匹配fallback换为主题令牌CategoryGlyph底板，当前冻结runtime尚未实施，不声称视觉润色全完成

**10:49本地测试里程碑**：最终portable745/745文件通过，11,113测试11,087通过/26跳过/0失败，554.79秒、退出0；TypeScript退出0。main-D0UANwce沿用已验runtime，最终manifest已核对：TypeScript与重跑期间全部2,841文件不变，runtime/dist匹配main-D0UANwce，收据portable-retry-summary.json。首轮6文件/13项失败保留为历史，未匹配illustrated fallback润色仍开放；GitHub审批仍待确认、HEAD仍29a5702，未发布。

**13:32最新配对合同**：玻璃+主题人物、ordinary纯色+无主题人物；用户壁纸保留。此项覆盖早期ordinary仍显示内建场景的计划。真实卡片外层持有白天44%/夜间40%底色与18px局部blur，嵌套内容透明；8张分类PNG保留，未匹配illustrated改为主题语义CategoryGlyph底板，旧亮色SVG fallback问题已在当前源码修正。D日/夜玻璃与夜间ordinary无人物已原生检查，main-Bw5zeFSe聚焦39/49/106及tsc/Vite通过；新全量746/746文件、11,107通过/26跳过/0失败（11,133总数），599.76秒、退出0，最终manifest已闭合：2,842文件不变、零差异，收据portable-summary.json。19二进制资产暂存、旧3文本暂存，13:26恢复授权后尚未更新ref；旧审批/待修复文字仅为历史阶段。

**13:45发布核对**：功能分支runtime提交`ee52689cf0351b75ba9fd0045b75dc45f0da150a`已于13:45 UTC核对远端HEAD；树`edce6e6a5eb552135e90bd95f646014c72acec91`，97项payload匹配、2,136项基线文件保留，共2,233项、无意外变更。该提交workflow/check/status均为0，只有本地全量通过证据，不称GitHub CI通过；main未动、非正式发行。收据`../../../evidence/character-readability-20261015/git-publication-receipt.json`；前文审批/暂存描述保留为历史阶段，本段是runtime提交后文档更新。

**14:05实验接入覆盖说明**：D自定义2.5D已接入当前工作副本，`characterMotionEnabled`默认false，仅D+frosted+启用theme背景生效；A/B静态、ordinary/user/None不激活。两张RGBA从原型逐字节复制，主题资产563项；启用原子替换静态、关闭恢复，未重复叠人物。D1180/800头身配准、开关与重启已原生检查；本地时钟四时段、减少动态/生命周期有测试，不能外推原生全部时段。设置16/场景102（含15）项、tsc/Vite通过；新全量748/748文件、11,129通过/26跳过/0失败（11,155总数），601.37秒、退出0，2,850份runtime一致。下面“隔离/未接入”保留为先前阶段，不代表此工作副本；仍无Cubism/眨眼/真实3D，新修改尚未发布。

**14:34发布边界更新**：D动态已核对发布为`e2556b16aa4346ad0d033da715aa6749d20545c4`，树`9d746f380e3a0a2f56123bdeecab8eb97b5dd73f`，25项payload/2,214保留/2,239总数，main未动、CI0。以下“未发布”均为先前阶段。新导入键盘与取消修改独立在验、不属于该提交；首次749文件有3失败文件/50旧摘要失败，守卫保留并更新，取消修正244通过/13Windows跳过，最终tsc/Vite及749文件全量通过：11,153通过/26跳过/0失败（11,179总数），600.54秒，2,851份runtime及harness摘要不变；14:40原生Cancel干净关闭并重开到第1步已验。GTK空白目录仍阻止候选键盘原生链，只有DOM键盘测试，尚未解决，不影响图片角色规划，也不据此宣称导入验收通过。

**14:53发布补记**：导入runtime提交`f655d6c9d586f23fdd7532e4a1e3271e730d7168`（父e2556b16，树`68093015cdc6327bec0cf2217e02b8320ff09f5d`）已核对功能分支HEAD；10项payload匹配、2,230其他文件保留，共2,240项，main未动、CI workflow/check/status均0。本地全量通过不等于远端CI或项目全部完成；GTK目录空白/候选键盘原生、Windows与完整业务矩阵仍是缺口。先前“导入未发布”仅对应当时阶段；Cancel干净关闭/重开已验，不宣称通用GTK修复。本次为runtime提交后的文档补记。

**16:01在制放置草稿**：分类52px图标居中于80px视觉槽，名称次要，描述保留可访问语义而不常驻显示，元信息/动作弱化；illustrated专用图保留，不生成新配色插画。分类内宽≥380px双列正在恢复。昼夜分别采用本主题浅/深色，夜间A深海蓝、B鼠尾草森林、D午夜蓝紫。分类114/配色34聚焦通过。当前`main-CdY9h3e0`云端Linux Electron已检查1180×812和800×600：A/B/D昼夜玻璃人物、D minimal/illustrated切换、普通夜间隐藏人物并恢复全宽；入口打开SingleImage、更多菜单打开/Escape关闭、图标主体选择显示详情；中英文800px双列及长英文Open resources无裁切。证据`../../../evidence/category-hierarchy-20261015/`，D昼minimal/夜illustrated截图已交付。首轮全量已终态：750文件749通过/1失败，11,158测试通过/2失败/26跳过，614.77秒，2,876文件稳定；两项均为desktop-rebuild/category-entry-presentation.spec.ts旧期待，仅修测试后6项通过，16:16已启动全量重跑。原生构建之后runtime未改；六张A/B/D截图已交付，D普通及800px中英文证据保留。功能分支HEAD仍ab75067，新批未发布，不声称最终全量通过。A页头月亮区域对比度属此前遗留待润色、未全面审计，Windows未验；原生结论限上述样本。

**16:39当前illustrated迭代，最终全量/发布待结果**：已采用约76–80%卡片视觉槽容纳生成图片，点击图片直接进入资源；图片使用contain，实际绘制面积随原图宽高比变化，不保证80%非透明像素。minimal不变；A/B原人物插画完整放入大槽，保留原不透明背景，不伪称抠图。当前main-CardVNWx的TypeScript/Vite及聚焦319项（14文件）通过；本迭代全量750文件通过、11,162测试通过/26跳过，576.38秒，2,876文件稳定；此前minimal版750文件/11,160通过仅为旧基线。

Linux原生已验D昼夜大图、800×600双列，鼠标点击图片/Tab+Enter/ShiftTab+Space均进入SingleImage资源，标签选择打开inspector，角落更多菜单打开不导航且Escape关闭；A/B白天原人物完整显示。证据`../../../evidence/illustrated-entry-20261015/`：d-day-image-entry.jpg、d-night-image-entry.jpg、d-day-image-entry-800.jpg、a-day-image-entry.jpg、b-day-image-entry.jpg，D昼夜截图16:35交付。新迭代未发布，Windows及未列明矩阵未验；此前小图方案及截图仅作沿革。

**17:03最终放大迭代，功能分支发布已核对**：main-DWHVmUFP经CSS调整放大实际主体、压缩caption，无新资产；图片槽约在182px卡片占80%、294px卡片占88%（caption有36px下限），不声称各尺寸普遍90%。聚焦319项/14文件与TypeScript/Vite通过。Linux原生D昼夜1180×812及白天800×600双列已验；SingleImage/novel/game/video绘制边缘完整，昼夜截图16:49交付。证据`../../../evidence/illustrated-dominance-20261015/`内d-day-dominant.jpg、d-night-dominant.jpg、d-day-dominant-800.jpg、d-night-novel-edge-check.jpg、d-night-game-video.jpg及native-verification.txt。最终全量750/750文件通过，11,162测试通过/26跳过/0失败（11,188总数），586.33秒、退出0；2,876文件稳定，聚焦319/319与tsc/Vite退出0。收据`../../../evidence/illustrated-dominance-20261015/portable-summary.json`对应当前main-DWHVmUFP。runtime提交`45ac1ede6c6f4d3e0acf303039aee25692fd42d1`（父ab75067、树`6adb33cb4da2ff84cac35bec3fcc10888e625d74`）已核对功能分支HEAD；20项payload匹配、2,222基线文件保留，共2,242项、零删除。该精确提交workflow/check均0、statuses为空，仅有本地验证证据；main未动、非正式发行。本次文档为发布后状态补记，不代表新一轮runtime验证；下面576.38秒等结果为此前迭代，不替代本次收据。

**17:37自适应/拖拽功能分支发布已核对**：用户要求分类自适应列数、系统卡片拖拽定位并重启保持，以及仅恢复布局顺序。网格改为auto-fill目标16rem，内部≥376px可两列，足够宽时三/四/更多列；沿用应用全局缩放，不新增分类专用缩放滑条。系统拖拽拟由44px grip、排队reorder/session及resetSystemOrder操作负责，main/renderer共用`shared/system-category-order.json`；仅置换根系统分类槽，保留自定义子树/元数据。初次集成6项旧合同失败及teardown未处理错误已修正，重跑15文件415项通过、TypeScript/Vite退出0；最终全量750/750文件通过，11,185测试通过/26跳过/0失败（11,211总数），577.16秒、退出0；2,877份runtime及harness前后一致，含新增共享JSON。聚焦415/415、TypeScript/Vite退出0，当前main-Cr34n7e4；收据`../../../evidence/category-layout-drag-20261015/portable-summary.json`。最终main-Cr34n7e4云端Linux合成数据原生已验：真实grip将图片拖至网站之后、不导航，重启保持网站在图片之前；恢复默认顺序games/software/...，Alt+Up/Down移动及反向操作保持同卡片，名称/资源计数保留，改序后点图片仍打开SingleImage并加载3夹具。宽内容100%三列、Ctrl-minus至83%四列、Ctrl+0重置已验，截图three-columns-final.jpg/four-columns-final.jpg于17:22交付，证据`../../../evidence/category-layout-drag-20261015/`含before/after及restart-order-persisted。main/shared JSON同步后原生启动成功、打包glob源码已核对，但没有新发行包验收；Windows仍未验。runtime提交`f3e52a0037711fa10f78a3bae7e3271d613ad97a`（父d58cdea、树`d7f56b77fc8a9be677a177c75f594e07523d382e`）已核对功能分支HEAD；20项payload匹配、2,223文件保留，共2,243项、零删除，main未动。精确提交workflow/check均0、statuses为空，不称远端CI通过。本次为发布后文档补记，不代表新runtime验证或正式发行。

## 1. 已确定的方向与状态标记

- 外层导航、页签、窗口框架和尺寸基本固定；不为图片新建页面壳、改导航宽度、改播放器位置或挤压现有资源双列布局。
- 主页面背景/人物应清楚；不铺一层永久全局毛玻璃。玻璃只用于打开的窗口、设置浮层、弹出层等临时表面；独立ordinary/frosted开关保留，不等同于背景来源或主题切换。
- 一图一职责：场景背景、人物、资源封面、空态插画、功能图标、品牌、头像彼此分开。禁止把同一壁纸填进所有卡片、空态和设置页。
- **已实现/源码核对**：文件及消费路径可确认，不自动代表像素/原生通过。**拟定**：下一步放置规则或未来扩展，尚未实施。**待验**：需要同版本原生图证明。文中美术人员的图片检查不替代窗口裁切验收。
- 所有装饰不接受点击、不进入Tab、无重复可访问名称；资源名称/空态说明仍由真实文本提供。背景失败不应阻断导航、数据或音频。

## 2. 当前六张场景图：唯一主画布用途

路径均相对`public/`。六张均为1672×941 RGB PNG，生成自现有风格参考；美术任务已报告六图完成并检查，无烘焙UI/文字。当前manifest/runtime接线可核对，最终窗口裁切与清晰度仍待验。

| 主题 | 白天文件 | 夜间文件 | 内容与焦点 | 当前状态 |
| --- | --- | --- | --- | --- |
| A | `themes/a/raster/widescreen-edge-light-v3.png` | `themes/a/raster/widescreen-edge-dark-v3.png` | 左上/右下柔和玻璃曲线，中央约75%安静；这些是画内美术，不是对整个UI做blur | 文件完成；runtime已指向v3；原生待验 |
| B | `themes/b/raster/widescreen-edge-light-v3.png` | `themes/b/raster/widescreen-edge-dark-v3.png` | 右上/左下稀疏鼠尾草绿植物，书在最右下，中央约80%安静；书叶允许边缘裁切，不遮文字 | 文件完成；runtime已指向v3；原生待验 |
| D | `themes/d/raster/widescreen-integrated-day-v3.png` | `themes/d/raster/widescreen-integrated-night-v3.png` | 人物整合在静态场景内，目标人物横向x78–86%、完整轮廓纵向y37–91%；左/中为内容安静区 | 文件完成；runtime已指向v3；人物裁切/遮挡待验 |

当前真实owner：`utils/themeRuntime.ts::resolveRuntimeThemeBackground`选择A/B边缘v3或D整合v3；`composables/useAppearance.ts`与`models/appearance.ts`负责主题/背景来源，`styles/themes/abd.css`的`#app::before`消费`--theme-background-image`。manifest是资产清单/说明，不能只改manifest就宣称runtime已换图。

D的`activeBackgrounds.characterIntegrated=true`、`separateCharacterPanel=false`；`resolveRuntimeCharacterPanel`当前返回null。manifest里仍有`right-character-panel-v2.png`、`character-panel-night.png`及preferred字段，这些是保留库存，**不能据此再叠一个人物**。旧背景/侧边图保留不代表它们仍是当前活动背景。

## 3. 具体放置矩阵

| 图片角色 | 实际表面/组件与owner | 主题/日夜与fit/focal/crop | 可见性、遮挡及回退规则 | 状态 |
| --- | --- | --- | --- | --- |
| 主场景壁纸 | App桌面框架背后连续的一层；themeRuntime/useAppearance→`#app::before` | 使用上表对应昼/夜图；现有CSS为cover、center。A/B可先裁边缘；D需按第4节核对人物安全区域，不能假设center已合格 | 主题选中时由唯一#app背景层按整合图原光照全不透明呈现；主页面不持续磨砂，文字/卡片靠局部底色保证可读。不重复画到导航、页签或每个工作区。加载失败保留主题纯色，不借用资源封面 | 已接线；清晰度/裁切待验 |
| 用户自选壁纸 | 既有PersonalizationSettings背景source=user→App解析的`--bg-image-url` | 使用用户原图，不用A/B/D替换；沿既有fit，不擅自改文件/持久化路径。无已知焦点元数据时保留既有center行为 | `frosted-chrome.scss`当前有frame-host单层user背景、禁用页内重复层的规则；用户壁纸仍保持既有0.3/multiply；ordinary页内owner不变。最终ordinary/frosted均检查，source=None/disabled绝不回填主题图片 | owner已存在；各模式最终叠层待验 |
| D人物 | 当前就是整合背景的像素，不是独立DOM人物；以后模型位置见第7节 | 昼/夜同一人物构图，保持脸、发顶、手和完整衣着轮廓；不得把旧portrait拉伸铺满 | 当前不同时显示旧独立人物panel。内容/打开窗口可正常遮人物，不把人物升到按钮/菜单上面，也不改外框让位 | 当前静态；独立层拟定 |
| 资源卡封面 | `MediaCard.vue`、`home/HomeResourceCard.vue`、HomeFavoriteGrid/Recent/Continue、`recommendation-ui/RecommendationCard.vue` | 第一来源是真实资源thumbnail/coverPath/image/cover等已有字段；现有多数object-fit:cover/center，HomeResourceCard为既有16:10框；不改变框比例来装场景 | 仅在卡片预览框裁切，不能溢出标题/动作。原图不随主题/日夜调色或换成场景；缺图用该消费者既有主题cover或可信类型AppIcon，非空态插画 | 已实现；全类型裁切待验 |
| 详情资源预览 | `DetailPanel.vue`现有cover解析；阅读器/图片查看器继续自己的查看owner | 当前详情缩略图object-fit:cover；建议需完整原图时通过既有查看入口contain/缩放，别把缩略图当全图证明 | 不把D人物当资源详情；保持真实资源标签与missing提示。无图用既有类型回退，不写回资源模型 | 现有行为；完整图查看独立验收 |
| 左侧音频封面/弹层/队列 | `GlobalAudioPlayer.vue`的currentAudio/playlist coverPath；单一引擎、左侧host及popup | 40px入口、当前弹层封面和队列缩略图分别在既有框内cover；各主题共用同一真实专辑/资源图 | 只在有曲目/队列时显示，空入口不占Tab。失败由coverSource/markCoverFailed及可信音频图标处理；不显示主题人物，不重新创建播放器 | 已实现；日夜/错误图待验 |
| 文件夹/资源组预览 | `ResourceFolderCard.vue`、`ChildResourceCoverGrid.vue`、`ExpandableResourceFolderCard.vue`及既有组卡 | 真实子资源封面组合、文件夹自选封面或现有类型图；各子格独立裁切，不塞整张场景 | 保留成员/封面选择owner；没有真实内容时用folder/group类型标识，不伪造资源 | 已有组件；全部类型待验 |
| 空态插画 | `common/AppStateBlock.vue`，由HomeView/FavoritesView/SearchView/CategoryCenterView/RecentView等传semantic | 只从themeAssetIndex的语义白名单选择当前主题SVG；contain、完整显示，不裁文字（图内应无UI文字）；夜间没有独立SVG则不虚构夜版 | 仅真实empty/error/offline等对应状态出现；加载时用spinner/skeleton，正常有内容不加空态大图。图缺失保留AppIcon、标题、说明和操作 | 现有语义owner；映射见第5节 |
| 导航/动作/类型图标 | `common/AppIcon.vue`、themeRuntime/index受信图标；导航/筛选/播放/关闭等 | SVG以contain/currentColor或既有主题令牌；14/16/20/24等实际尺寸使用既有geometry，不裁大型插画当小图标 | 同义动作保持同一key；功能颜色沿primary/foreground，装饰accent不接管按钮语义。未识别key沿注册表fallback | 已实现；不纳入场景生成 |
| 品牌标记 | `app-shell/AppBrandMark.vue`消费App解析结果 | 当前内建小侧栏slot使用24px紧凑书本SVG；自定义logo保留img/click/error通道，contain不裁 | 不把整幅主题app-mark插画缩成难辨点，也不放人物头像冒充应用标志；不改现有brand槽尺寸 | 源码已核对 |
| 用户头像 | `app-shell/AppUserSummaryCard.vue`的profile.avatarDataUrl及既有用户入口 | 用户自己的头像沿既有圆形/尺寸crop；不随主题/日夜自动换成D角色 | 无头像沿组件原回退；不得把装饰人物当作用户身份或修改用户资料 | 现有owner；不归美术背景任务 |
| 设置/密码本/表单 | SettingsView、GeneralSettings、PersonalizationSettings、ArchiveSettings、ResourcesEditDialog等现有表面 | **无额外装饰插画**；真正的封面选择器预览只显示所选图片。玻璃仅在打开的临时表面由material开关控制 | 设置页不重复场景、不额外加人物/书架图；只用图标、分组与局部底色。隐私/密码值不进入装饰素材 | 放置规则确定；最终玻璃范围待验 |
| 临时弹窗/浮层 | 既有对话框、详情overlay、音频popup、菜单/设置浮层；各自原owner | 普通或玻璃来自独立surfaceMaterial；透出的仍是背后一张场景，不再复制一张background-image | 只在打开时出现；可遮挡背景以保证操作可读，不允许人物穿透控件层，不扩大z-index到拖拽/安全层 | 目标确定；各overlay待验 |
| 侧边/splash/装饰库存 | manifest中的sidebar-panel、splash-background、decorations/decor与旧character panel | 角色专用、不能等同活动壁纸；未来真实splash才可用专用splash图；边角装饰必须有明确消费点 | 当前不为库存“找地方放”。不新增侧边插画、设置装饰或资源卡纹理；未核对到消费者时标库存，不写已实现 | 库存已列；新增放置未批准 |

`coverFallback.ts`已明确拒绝把背景、空态、装饰、图标或app-mark作为cover候选；其有界链为真实封面→受信theme cover→`cover-placeholder.svg`→隐藏。HomeRecent/推荐/播放器等有自己的失败态或AppIcon链，应沿实际消费者复用，不能强行统一成会写数据库的新fallback服务。

## 4. 裁切、焦点与遮挡验收规则

1. **外框不动，内容避开人物焦点**。画布应以实际桌面框架可见尺寸验收，不用单张图片预览代替。默认CSS的cover/center是现状，不是D人物完整性的承诺。
2. 1672×941图铺800×600时，cover约保留原图中央75%宽度，即x约12.5–87.5%；D人物右侧已接近裁切线。更窄高窗口会更严重。拟定先试右侧对齐的背景定位，让多余裁切发生在安静左区；图片定位与下述有界内层内容安全区分别验收，不调整外框/导航/页签尺寸。实际位置应根据全轮廓检查确定，不能把“人物x82%”直接当CSS background-position:82%的等价坐标。
3. 极宽/矮窗可能裁掉上下边界；优先保持头部与下摆同时可见。无法同时满足时，提出专用响应式构图或明确静态备选；不得拉伸人物、强行放大头像、重新叠旧portrait或声称全身可见。新备选属拟定，不在当前六文件交付范围。
4. 背景人物始终在业务内容后，但常驻资源缩略图/分类文字不应穿过人物焦点。1180px首次原生预览已发现第二张缩略图遮住D头部、分类文字跨过人物，不能以层级正常接受。已授权尝试仅D+source=theme+frosted的资源集合内层安全区：`.generic-resource-workspace .resource-library-collection`采用`inline-size:100%; max-inline-size:max(420px, calc(100% - 220px))`（`surface-material.scss`）。主区670px时集合450px/留220px，500px时集合420px/留80px，低于420px使用可用宽度；既有40px padding保留380px内层双列阈值。外框/导航不变，不使用固定vw栏、不透明化真实封面。分类页按右侧inspector条件细化，资源/分类已有界原生通过；Home后续chips/caption与安全区修正后，1180×812和800×600人物清楚、适用宽度收藏至少两列，More弹层未裁切。此结论限定已验窗口，不外推所有状态。
5. 打开设置/弹窗/popover可有局部玻璃、底色和遮罩，关闭后清楚主场景应恢复；主导航、固定页签、常驻卡片外框不得形成永久全屏模糊幕。ordinary/frosted均保留source=None和用户自选背景行为。
6. 降低透明度、叠乘暗层、重复壁纸与blur是不同问题。当前abd/App/frosted-chrome存在历史叠层规则，最终需检查computed style与截图，不能只看某一个文件中已经写了transparent就宣称背景清楚。
7. 禁止裁切图片中的UI文字（场景本身不应有UI文字）；禁止用整页截图作“背景”。封面既有中心crop不是人物焦点识别；暂不新建智能裁图元数据。

当前证据：`WORK/evidence/glass-redesign-20261015/d-first-native.png`、`d-category-first-native.png`记录首次遮挡；设置玻璃初看可读、ordinary切换已观察。六张资产完成，主题runtime相关103项测试通过；该首次预览时的tsc/build尚未包括后续安全区补丁；后续最终构建与有界原生结果见第9节，首次遮挡记录保留。这些均不等于完整UI/原生矩阵验收。此处WORK指项目工作目录`treasurebox-work`。

## 5. 空态语义：准确映射，不按文件名猜

实际解析源：`utils/themeAssetIndex.ts::EMPTY_STATE_FILE_MAP`，消费源：`utils/themeRuntime.ts::resolveThemeEmptyState`与`AppStateBlock.vue`。以下文件位于相应主题`empty-states/`，均为SVG。

| semantic | A | B | D |
| --- | --- | --- | --- |
| library | empty-library | empty-library | empty-library |
| search | empty-search | empty-search | no-results |
| favorites | empty-favorites | empty-favorites | no-favorites |
| offline | empty-offline | empty-offline | offline |
| import | empty-import | empty-library（既有回退） | import-ready |
| error | empty-error | empty-library（既有回退） | error |
| folder | empty-library（既有回退） | empty-folder | empty-library（既有回退） |
| filter | empty-search（既有回退） | empty-filter | no-results（既有回退） |

示例：FavoritesView区分favorites/filter，CategoryCenterView与CategoryResourceView使用folder，SearchView由emptySemantic决定，HomeView区分library/filter，DatabaseView错误使用error。不要给有内容的首页常驻一张empty-library，也不要为了B缺专用error图而改写错误语义。B独立错误插画可另提资产需求，当前回退不是新图已完成。

## 6. 当前分工与放置验收清单

| 责任 | 要交付/保持 | 明确不负责 |
| --- | --- | --- |
| 场景美术 | 六张专用背景、无UI文字、A/B安静中区与D人物安全框、日夜一致构图 | 不改导航布局、不生成资源假封面、不把PNG称为Live2D模型 |
| 表面/材质 | 主画布清楚，打开表面才使用玻璃；独立开关、None/user背景守卫与唯一场景层 | 不替换图片、不引入永久全局blur、不复制设置状态 |
| 配色/图标 | 图片上局部文字/按钮可读，功能primary与装饰accent分离，受信图标key保持 | 不把主题场景作为icon/选中底图，不仅靠换图“解决”按钮对比 |
| 资源/音频组件 | 使用真实封面与既有失败链，左侧入口/弹层不改引擎及业务owner | 不修改用户原图、不因主题变化改playlist/收藏/资源身份 |
| 集成验收 | 同版本A/B/D×日/夜×ordinary/frosted，source=theme/user/None；宽窗、800×600、131%及侧栏隐藏；弹窗打开/关闭前后对照 | 不把静态画稿检查、计算对比度或单张截图说成完整原生矩阵 |

最低截图组：每主题昼/夜主页面（无弹窗，清楚背景）；D窄窗人物边界；真实资源卡与无图回退；真正空库/无结果；设置或音频弹层打开/关闭；ordinary/frosted和None对照。记录图片路径、渲染入口、窗口尺寸、主题/日夜/材质/背景来源，不用错主题旧截图补位。任一裁切/遮挡失败应回到本矩阵对应owner修正，不增加第二套背景或改外框掩盖。

## 7. 时间场景规划与已启动角色动效探索（未接入生产）

07:09用户已明确要求后台并行开展少量动作、尽量有Live2.5D效果的角色任务。现已组装隔离资产/2.5D原型（任务目录`prototypes/character-motion`），浏览器头身变换/分层/暂停及四时段切换QA已完成，不等于已交付Cubism绑定模型；尚未接入生产、未接受SDK法律协议。原型已包含本机晨/昼/昏/夜及手动覆盖，生产时间场景仍未接入。以下分层合同同时约束原型，**不因此扩大当前主UI构建/依赖范围**。

| 层 | 未来内容与owner建议 | 当前静态落点/限制 |
| --- | --- | --- |
| 场景层 | 每主题不含人物的环境底图；按固定构图组织晨/昼/昏/夜景，不改页面几何 | 当前A/B静态日夜图；D整合图可作完整静态fallback，不能再叠同角色 |
| 时间/光照层 | 独立本机时间控制器计算dawn/day/dusk/night；保留手动时段/静态覆盖，恢复/时区变化后重算；日夜可读令牌协调但不照搬画面滤镜 | 生产当前仅有日/夜资产选择；隔离原型已有本机四时段自动/手动调度。未来默认时间表需产品确认，无位置授权时不假称精确日出日落 |
| 角色层 | 专门模型slot位于当前D人物安全区、场景之上/内容之下；独立透明模型或透明静态角色；不截获点击，不进入业务Tab | 当前D角色与场景烘焙在同一PNG，**未分层、未绑定骨骼、不能独立动画**。需人物移除后的完整场景及补全遮挡部分的分层角色稿 |
| 内容/窗口层 | 现有固定外框、资源/文本/控件与临时窗口保持其owner；弹窗照常盖住角色 | 不把Live2D放到菜单/输入框/播放器上层，不为角色重新布局 |

如采用真正Live2D/Cubism，需先准备分层PSD/遮挡补全、Cubism模型绑定，导出model3.json、moc3、textures及所需motions/physics/expressions；单张生成PNG不能直接视为已可动画。静态回退、减少动态、隐藏/最小化/休眠暂停、电池节能与模型加载失败降级均需独立验收。当前探索限定内置第一方角色和少量动作，不扩展到任意模型导入。2.5D分层/视差原型需按实际技术命名，不能冒称已完成Live2D绑定。

官方参考：[SDK概览](https://www.live2d.com/en/sdk/about/)、[Web模型加载资料](https://docs.live2d.com/en/cubism-sdk-manual/model-web/)、[SDK许可](https://www.live2d.com/en/sdk/license/)。Web SDK用于TypeScript/WebGL；Electron适配仍是工程推断，需平台/GPU实测。发布前单独审查SDK及模型许可；本轮没有安装SDK、接受新协议或宣称完成动画功能。

## 8. 本次核对入口

- `public/themes/a/manifest.json`、`public/themes/b/manifest.json`、`public/themes/d/manifest.json`
- `src/utils/themeRuntime.ts`、`themeAssetIndex.ts`、`themeAssetContract.ts`、`coverFallback.ts`
- `src/composables/themeAssets/useThemeAssets.ts`、`src/composables/useAppearance.ts`、`src/models/appearance.ts`
- `src/App.vue`、`src/styles/themes/abd.css`、`src/styles/components/frosted-chrome.scss`（当前并行样式修改需以集成结果复核）
- `src/components/common/AppStateBlock.vue`、`AppIcon.vue`、`app-shell/AppBrandMark.vue`、`AppUserSummaryCard.vue`
- `src/components/MediaCard.vue`、`DetailPanel.vue`、`GlobalAudioPlayer.vue`、`home/HomeResourceCard.vue`、`HomeRecentStrip.vue`、`HomeContinueSection.vue`

后续新增图片先在此矩阵确定角色、消费者、fit/裁切与回退，再生成/接线；未知消费点的库存不自动进入UI。不新增固定12–14vw人物专用栏；按第4节已授权的条件性、有界内层安全区避免遮挡人物，保持外框与380px双列阈值。此前仅靠画内负空间的建议已被实际遮挡证据修正。状态/接口主表现已同步本地最终结果，旧历史归档未改。

## 9. 本地阶段最终验收（08:22 UTC，未发布）

`main-DIzjw6dE`构建/TypeScript通过；portable最终740文件、11,043通过/26跳过/0失败、553.02秒，2,816份runtime不变；前两轮结果保留在[发布状态](release-status.md)。A/B/D日夜资源/设置、D资源800px131%双列及分类、最终Home宽窄窗已验；截图`WORK/evidence/glass-redesign-20261015/d-home-accepted.jpg`与`d-home-800-accepted.jpg`。较早“待验”标记代表原始计划阶段，以上仅覆盖列出的实际样本，其余矩阵仍待验。无本批新包或Windows声明，旧缩放条纹原因未定。

原型14项确定性测试及TZ重跑通过，浏览器AutoNight/手动Dusk/手动Night/Auto与暂停保持通过；少量脚部漂浮仍待完善，无眨眼/真实3D/Cubism绑定。真正Cubism需要受支持Windows/macOS上的Editor或已有模型，未接受SDK协议或接入生产。远端仍为29a5702，GitHub创建blob审批未完成，本文件不表示已上传。
