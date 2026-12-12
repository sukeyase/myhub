# myhub 当前状态

## 2026-12-12 小说退出与 A/B/D 高清背景

修复 TXT 阅读器关闭时的阅读进度写入失败。分面索引触发器的去重更新采用明确的冲突目标，现有辅助索引按需升级，SQLite 保持 user_version = 8。TXT 在有效恢复锚点下续读时同步恢复页码。适配 PDF 的关闭、Escape 和焦点归还。

A、B、D 三套主题的浅深六张场景用 ImageGen 修复角色边缘、发丝、服装和场景细节，输出经 Lanczos 放大并保存为 2560×1440 WebP，合计约 3.33 MB。ImageGen 原始输出为 1672×941。壁纸画面无全局模糊，瀑布流空隙直接透出背景，工具栏和卡片保留局部毛玻璃，较窄窗口优先保住右侧人物。内置原 PNG 可继续解析。

隔离 Electron 使用合成资源验证 TXT、PDF、EPUB 的窗口关闭，TXT 正文与页码续读，PDF 第二页位置回写，以及速览和封面工坊退出。在 1200×900 CSS 像素、1.5 倍设备缩放下实测六种内置背景均加载实际 WebP 并解码为 2560×1440。更窄窗口下，前景卡片仍可能遮住部分角色。

Vue 类型检查、独立 TypeScript 检查、82 套相关 Vitest 共 998 项及生产构建通过。另行复测的旧 main-service-quit-wait 套件有 11 项在模拟主进程装载时失败，缺少当前视频和 LAN 等模块的夹具，尚未执行退出断言。隔离 Electron 已走真实应用关闭入口并观察到退出事件。

## 2026-12-12 0.3 批次 N 实机缺陷与角色主题

资源库总览已接入受控资源菜单，支持打开、定位详情、显示所在文件夹、收藏、换封面和档案。详情栏展示封面与对应操作。筛选、排序或分页使选中资源离开当前页时，详情会清除旧选择。切换伪装模式会关闭旧菜单、隐藏敏感详情并拦截过期动作。

侧栏偏离默认宽度超过 0.25 rem 时才显示恢复按钮。面板切换及右侧关闭按钮在精细指针下为 36 像素，粗指针下为 44 像素。分类图标选择器的勾选角标离开排版流，无图标选项居中，自定义值输入占满可用宽度。补齐各主题图标包中的侧栏符号与收藏心形。

创作者可在封面工坊分别保存头像与代表封面，分类中心与画报卡共享自定义头像、代表图、作品封面和首字的回退顺序。SQLite 保持 user_version = 8，验证了旧快照与可选创作者封面表的兼容。若自动代表图加载失败，持续挂载的视图会保留首字回退，重新进入页面会重试。现有封面工坊将透明 PNG 保存为 JPEG 时，透明部分会呈黑色。

A、B、D 浅色面板底色为 63%、64%、63%，深色面板为 68%，资源卡为 72%。工作区间隙透出主题场景。面板采用 20 像素模糊、165% 饱和度与明暗玻璃亮边。六套主题的主次正文通过 4.5:1 合成背景对比度契约。

Vue 和独立 TypeScript 检查、生产构建均通过。135 套相关回归共 2071 项通过，64 项按平台或夹具条件跳过。修正网站图标测试的页面与独立详情挂载次序，保留真实右键与写入确认断言。隔离 Electron 实机检查分两轮完成，分别通过 39 项和 9 项。覆盖总览右键和焦点、收藏与封面写入、六套主题、创作者头像与代表封面独立保存及重置、侧栏宽度、按钮尺寸、900 像素详情浮层与 800 像素图标选择器。所有运行使用内存数据库或隔离合成样本。

## 2026-12-11 0.3 批次 M-3 资源详情栏与弹窗

嵌入详情使用全宽封面、右下角毛玻璃相机、作品标题和独立收藏星标。类型同行仅保留缺失、离线、绑定提示等需要关注的状态。主动作占满首行，次操作使用两列共享按钮，移除记录位于详情末尾。

路径支持在原位展开和复制，统计为两列微卡，较长日期独占一行。视频书签保留原跳转身份与播放位置。独立弹窗采用相同控件，窄窗切换为单列。封面工坊中的 Escape 优先由工坊处理，再次按下才关闭底层浮动详情。

Vue 类型检查、独立 TypeScript 检查、68 套相关 Vitest 共 924 项及生产构建通过。隔离 Electron 在 800、1600 像素窗口完成 19 项检查，另对 470 像素独立弹窗核对单列、零横向溢出与焦点恢复。所有验收使用合成样本。

## 2026-12-11 0.3 批次 M-2 网格封面切换修复

收藏与自定义分类的网格和瀑布流均提供「铺满 / 完整」，切换后同一页面中的两种视图沿用当前选择。紧凑列表隐藏切换并省略封面适配属性，图片与单图资源库的列表一致。默认占位与封面加载失败后的后备图继续完整显示。

Vue 类型检查、独立 TypeScript 检查、34 套相关 Vitest 共 454 项测试及生产构建均通过。验证使用隔离测试数据。

## 2026-12-11 0.3 批次 M-2 一级页面与共享控件

消息中心、收藏、最近浏览、设置与数据库沿用共享页头和 20 像素水平留白。消息中心移除正式界面的测试通知入口，使用共享分段筛选、工具栏动作和行内图标。B 主题改用内描边保留原材质与页头坐标。

收藏工具栏采用 32 像素高度、13 像素字号和 8 像素圆角，类型与标签使用柔和浅底，粗指针命中区为 44 像素。最近浏览使用圆角封面、15 像素标题和 12 像素相对时间。右键可打开详情、制作档案或更换封面，封面操作核对记录原始身份。

设置分类采用无硬框选中态，主要设置下拉与常用按钮迁移到共享控件。数据库表切换使用共享分段控件，支持键盘和细滚动条。开启减少动态效果时使用即时滚动。

隔离 Electron 使用合成资料在 800 与 1600 CSS 像素窗口通过 43 项检查。覆盖共享页头、消息已读与筛选键盘操作、最近页右键动作、设置下拉、数据库键盘切表和窄窗滚动。五页窗口使用 A 浅色，另复验 B 浅色消息页的页头、标题起始区与正文，均对齐 20 像素。

Vue 类型检查、独立 TypeScript 检查与生产构建通过。相关回归共 158 套，1900 项通过，64 项沿用平台或权限条件跳过，失败 0 项。Vite 仍提示约 1016 kB 的主包体积。

## 2026-12-11 0.3 批次 M-1 搜索与标签界面

共享搜索框只在外框显示主题焦点环，强制颜色模式使用系统高对比轮廓。资源库没有标签或生效条件时显示一条自适应宽度提示。工作区顶栏继续使用左右面板图标、中文操作提示、4 像素间距和 32/44 像素操作区。

全局搜索的标题、输入行、条件条和正文共用 20 像素左边距及 1440 像素内容上限，修复索引紧靠搜索框。细指针标签行高 30 像素，包含为整行主操作，任一和排除在悬停或键盘聚焦时显露。粗指针保持快捷操作可见。列表使用 80 × 60 像素封面与 78 像素基础行高，打开与文件夹定位横向排列，仅显示缺失或磁盘离线警示。网格使用 3∶4 画幅、两行信息，触屏混用时保留操作可见。

隔离 Electron 使用合成资料在 800 与 1600 CSS 像素窗口通过 32 项检查。验证 A/B/D 浅色切换、强制颜色、键盘分面、缩略图加载、粗指针操作和窄窗命中。可用和未知状态的徽记隐藏，以及缺失和离线的警示行为，均有受控回归覆盖。

Vue 类型检查、独立 TypeScript 检查和生产构建通过。相关搜索、工作区与字号回归共 133 套、1950 项，全部通过。Vite 仍提示主包体积约 1015 kB。

## 2026-12-11 0.3 工作区侧栏切换精修

工作区顶栏改用镜像的 `panel-left` 和 `panel-right` 面板图标，分别控制筛选栏和详情栏。两个按钮同组靠右，间距 4 像素，细指针下为 32 × 32 像素和 8 像素圆角，粗指针下为 44 × 44 像素。收起时使用透明底与次要前景，展开时用主题主色图标和浅色底。悬停提示与无障碍名称随打开状态更新，沿用简中、繁中、英文和日文词条。

隔离 Electron 使用合成资源在 800、1200 和 1600 CSS 像素窗口完成 16 项检查。验证尺寸、间距、Enter 切换、状态提示及可见焦点。1600 像素下模拟粗指针；800 像素左浮层与 1600 像素右浮层均验证隐藏原入口，以及从浮层关闭按钮按 Escape 后返回原入口。

Vue 类型检查、独立 TypeScript 检查与生产构建通过，31 套相关 Vitest 共 598 项通过。旧视觉受控测试在临时隔离目录补齐本地测试夹具后录入同一轮回归。Vite 仍提示主块约 1015 kB。

## 2026-12-11 0.3 批次 L-3 工具栏与页面骨架对齐

紧凑按钮、下拉、分段和搜索统一为 32 像素高、13 像素字及 8 像素圆角，粗指针目标为 44 像素。范围和排序共用下拉组件，已接入范围标签、键盘操作和焦点恢复。A/B/D 各自保留浅深配色和原有材质。

系统资源工具栏的实心主操作为添加，批量导入使用柔和次操作。搜索可收缩，排序、封面与视图保持同一行。媒体组、重复静帧显示和网站书签导入放在相邻的范围筛选行。漫画和单图保留封面切换。窄窗的第二行集中放视图控制，左侧过滤栏空间不足时沿用应用原有覆盖模式。

资源页、组合包、分类中心、档案馆、收藏、搜索和最近页使用共享页头。页面统一 20 像素水平留白、16/12 像素页头内边距及 24 像素标题。组合包去除重复页头，档案列表可滚动至分页，组合包、档案和分类搜索恢复独立清空动作。

隔离 Electron 在真实生产页面验证 42 个不同场景与 325 项检查，涵盖 A/B/D 明暗主题。左栏展开时，1100 至 1440 像素的样本中，资源工具栏保持一行且右侧控件全可见。1200 像素的视频、漫画和单图均复测。常用一级页面标题与资源页按主区域相对坐标对齐，800 像素窗口使用两行。1100 像素的 D 深色粗指针场景实测 44 像素高，右区溢出为 0。

Vue 类型、独立 TypeScript 和生产构建通过。完整联合回归为 242 套、3748 项通过、1 项按原平台条件跳过。最后的触控样式修订后重复两项类型检查、构建、实机补测及 7 套定向回归，186 项通过。新增契约验证共享控件、资源工具栏与页头骨架。验证使用隔离合成资料库。Vite 继续对约 1015 kB 主文件提示体积。

## 2026-12-11 0.3 批次 L-2 核心页面控件统一

资源库、自定义分类资源页和收藏的视图、封面模式、排序及筛选接入共享组件。组合包中心、画廊、分类探索、档案馆与档案工坊统一操作层级。批量导入的目标切换、来源和确认，与封面工坊的来源、构图和保存都采用相同的按钮和分段控件。现有业务事件、禁用状态和关键测试标识继续沿用。

下拉列表在原生模态内部挂载，鼠标和键盘均可选择。Escape 先收起列表，再关闭外层弹窗，关闭后还原焦点。分类探索的搜索框恢复主题配色及键盘焦点，普通分段标签和选中多选按钮加深前景。粗指针使用 44 像素操作区。恢复渲染器已使用的红心分类图标白名单。

最终候选通过 `npm run type-check`、`npx tsc --noEmit` 与 `npm run build`。220 套相关 Vitest 合计 3449 项通过，保留 1 项原有环境跳过，包含 14 套字号契约。新增静态契约检查八个指定视图接入共享控件、移除裸原生下拉框，并检查 A/B/D 明暗主题的按钮对比度和粗指针尺寸。

隔离 Electron 以合成资源验证 72 个场景和 396 个检查。覆盖 A/B/D 明暗、520 至 1280 像素窗口、键盘焦点、原生与自定义模态下拉框、粗指针命中和长筛选标签。资源工具栏与画廊未选中分段的最小文字对比度为 5.43∶1，批量导入的对应值为 4.90∶1。合集等整页业务由相关 Vitest 验证。所有验证使用内存或临时隔离目录。既有设置退出相邻旧失败在本批回归范围之外，Vite 仍提示主块体积。

## 2026-12-11 0.3 批次 L-1 基础交互组件体系

`AppButton` 保留 `FunButton` 的入口，提供 30、36、42 像素桌面尺寸、四种外观和等宽加载态。公开 `.btn-*` 同步采用 150 毫秒按压曲线、浅深微阴影和细边。粗指针触控区为 44 像素，字号沿用全局缩放。危险动作的底色和前景分别在 A/B/D 及中性深色下通过对比复核。

`AppSegmentedControl` 和 `AppIconButton` 提供受控状态、方向键焦点和清晰标签。分段切换已接入资源库、收藏、自定义分类、搜索、分类探索与管理、组合包画廊、漫画及 PDF 阅读器和封面工坊。

`AppSelect` 使用主题化列表、视口翻转与边界避让。标签直接关联可见控件，表单桥接保留提交、重置与字符串变更事件。实际模态中的列表保留可访问性归属，内部 Escape 先关闭列表。对话框只在实际关闭时恢复焦点，隐藏状态下选项更新保留当前焦点。

Vue 类型检查、独立 TypeScript 检查和生产构建通过。96 套 Vitest 共 1290 项通过，含 14 套字号契约。打开方式对话框的新增焦点回归单独通过。Vite 继续对约 1011 kB 的主 JavaScript 块提示体积。

隔离 Electron 的 14 个场景共 51 项通过。覆盖 A/B/D 明暗、400 至 1200 像素、粗指针、真实标签点击与表单重置、菜单手动滚动、两层 Escape 及 Tab 后方向键移焦。B 浅色危险按钮文字的实测对比度为静息 4.84∶1、悬停 4.75∶1。实测只使用合成夹具和独立临时配置。

同口径的 16 套相邻对照中，K-3 基线有 12 项失败及 2 个未处理错误。本批复验剩余 10 项原有失败及 1 个旧夹具未处理错误，集中在设置退出与旧动态外壳测试。临时打开方式的两项旧失败通过。

## 2026-12-10 0.3 批次 K-3 统一封面工坊

资源、组合包、档案立绘与横幅、逻辑文件夹接入同一工坊。支持本地文件、拖入和贴图，也可从包内成员、图集页和档案关联资源选图。视频可抽取七个片段时间点，也可精确选帧。指针和键盘可调焦点，三个裁切比例即时预览。保存后相关卡片和已挂载的档案署名同步更新，恢复默认会还原既有展示。工坊在打开时按需加载。工坊通过生产构建生成约 14.3 kB 的独立 JavaScript 文件，应用主块为 1003.46 kB，仍略高于 Vite 体积提示阈值。

受控图片经类型、大小和像素校验后转为长边最多 1600 像素的 JPEG。按内容哈希去重，焦点和尺寸随覆盖保存。SQLite 保持 v8，数据库快照包含去重后的封面字节，可重建缺失缓存。最后一个有效引用移除后清理受管资产。局域网组合包使用受控封面和版本化会话句柄，成员变更后重新校验回退范围。伪装开启后拦截自定义图片和选源。

发布检出累计覆盖 115 套相关 Vitest，合计 1977 项通过，64 项按原有平台和条件跳过。对最后修改的入口、预加载、原生仓储和工坊再跑 13 套共 312 项。Vue 类型检查、TypeScript 检查和生产构建通过。独立复核验证旧快照、实体删除后旧链接失效、共享封面清理、局域网成员变更和新档案署名同步。

隔离 Electron 的 A/B/D 宽窄六组共通过 53 项，包含真实视频解码、七帧和精确选帧、焦点实时预览、实际预加载保存与已挂载卡片更新。最小窗口保存按钮保持可见。拖放及贴图回归用合成事件和真实 PNG 文件。

## 2026-12-10 0.3 批次 K-2 视频书签、截图封面与沉浸阅读

独立播放器保存音量、静音、倍速、画面填充、字幕字号和连播偏好。历史位置达到 3 秒时显示 5 秒续播提示，可从头播放。显式书签定位独立于普通进度读取，关闭前可在当前租约上提交最后样本。播放进度在结束或终止样本应用 98% 完成阈值。播放器在 A/B/D 下显示时间轴书签、跳转、编辑及 A 点设置，支持保存当前帧或将其设为视频封面。操作反馈、续播提示和字幕分区显示。

漫画和图集采用可隐藏的悬浮工具栏，支持单页、连续、双页及点击边缘翻页。重新打开可回到已保存页码，书签能筛选缩略图。目录或 CBZ/ZIP 的当前页面可设为封面。封面提交后更新资源库、收藏和自定义分类中的相应卡片。续读与访问记录通过字段级 SQLite 写入，和封面任意顺序提交均保留。速览双击按适配尺寸放大到 175%，支持还原和进入完整查看器。视频使用实际播放控件，关闭或切换后释放媒体。

可选书签表保留 SQLite v8。独立复核分别用有、无书签表的 v8 库通过恢复语义检查，并验证视频窗口按当前绑定操作。保持专用预加载、原视频 CSP 和 500 毫秒关窗握手。

隔离发布检出累计覆盖 74 套 Vitest，72 套通过，合计 1160 项。64 项按原有平台或条件跳过。联合运行中的 Windows 恢复用例超时，原时限下单独复验该套 12 项全部通过。最后的阅读器修订重新运行 12 套 195 项。Vue 类型、TypeScript 与生产构建通过。Electron 离屏使用真实合成视频与图片及模拟 IPC，播放器 A/B/D 宽窄六种组合共 96 项通过，另复验延迟书签、字幕和 A/B/D 的漫画侧栏与速览，其中 B 使用 640 × 420 最小窗口。

## 2026-12-10 0.3 批次 K-1 两步批量导入与增量复扫

批量导入默认智能分流。可拖入文件、文件夹或混合媒体目录，也可使用文件或文件夹选择器。切换系统分类或自定义分类后，当前资料库会记住目标模式。主进程在导入成功后登记最多五个已授权目录，伪装开启时隐藏最近目录。增量复扫复核目录身份和当前库的已入库记录，保留有效的新资源，识别既有图集覆盖的图片及其重复派生目录。

常规流程为选择来源和一次审阅。工作台合并候选、冲突和分组、公共标签、自定义归属、创作者建议及确认。显示全部候选可查看已入库项，增量复扫仍按权威结果跳过重复。扫描期间可观察总数和分类型数量，也可取消。后续响应遵循原操作及页签的归属。完成页显示成功、跳过重复和新建组合包，支持打开导入结果或继续选源。

生产写入沿用既有去重与事务入口。旧 R8 导入工具的源码契约已对齐当前分支、真实保存回调及操作清理。独立复核用两张已入图集的图片和一个旧视频验证嵌套目录复扫只导入新增文本，报告成功 1 项、跳过重复 3 项和新建组合包 0 个。

末版隔离检出通过 31 套 Vitest 共 634 项，保留一项原有平台跳过。Vue、TypeScript 和生产构建通过。Electron 使用合成媒体和模拟保存接口复验 A、B、D 宽窄布局及选源、取消、审阅、导入结果和继续入口。最后定向复验确认混合包名称可完整编辑，深色主操作前景与素材布局一致。

## 2026-12-10 0.3 批次 J-3 独立档案馆

档案馆是独立一级模块，支持主角、创作者与作品三类档案。主导航、Ctrl+K、分类探索和资源署名可直接进入档案。资源右键、多选、详情与组合包均可新建档案或归入已有档案。制作工坊支持智能草稿、剪裁焦点、别名、属性、关联档案、个人手记、评分及自动收录规则。

按稳定资源身份存储立绘与关联。显式链接和全库自动匹配合并去重，保留精选、普通成员与附件角色。档案删除保留底层资源记录和物理文件。档案详情复用跨媒体瀑布流，已加载的单图、GIF 与图集可连续阅读。SQLite 迁移保持 v8，旧快照和含档案表的快照通过恢复回归。

独立验收共 94 份套件通过，合计 1,786 项，另有 64 项按平台或条件跳过。两种 TypeScript 检查和生产构建通过。A/B 浅色与 D 深色的宽窄 Electron 离屏验证使用合成素材，覆盖建档、归入、立绘选择、属性表、连续翻页、伪装遮蔽和附件筛选。视频验收到受控打开入口。

## 2026-12-10 0.3 批次 J-2 多维分类探索中心

分类中心提供标签、主角角色、创作者、原作系列和收藏夹管理五个入口。标签墙有置顶和热门快捷胶囊，创作者行采用头像、媒体构成及最多四张代表作，角色和系列展示相关作品维度。原分类工作区的范围筛选、排序、自定义树、新建和右侧检查器由收藏夹管理继续承载。

现有资源表、逻辑文件夹及媒体组可自动生成分面。标签命名空间和结构化姓名共用索引，支持按作品数、最近活动或名称排序、置顶和分类提升。资源及标签写入在同一事务记录变化，查询时增量刷新。分面对象按需创建，SQLite 版本保持 v8，旧 v8 快照可通过原恢复检查。

包含条件使用交集，排除条件过滤命中项。关键词、媒体类型和分页接入 J-1 瀑布流。资源署名与详情标签可直达带条件的发现页，图库支持空格速览、受控打开、收藏提交和右键菜单。伪装状态隐藏真实封面和识别信息。

验收使用隔离临时 SQLite 与合成界面数据。去重后 53 份套件通过，共 1083 项，原有平台与条件跳过 64 项。Vue 类型检查、普通 TypeScript 检查和生产构建均通过。A/B/D 主题 Electron 离屏覆盖标签、创作者、角色、系列、组合条件结果和旧收藏管理。

2026-10-29 Asia/Shanghai；main=01a16425-eb5d-7801-a4df-5d155ae7e774。目标仍是完成项目开发，尚未完成。
本次完整前版保存在 archive/project-file-optimization-20261002/CURRENT-STATE.before-reader-menu-runtime-20261029.md；历史ACTIVE不授新权。这里只列当前有效状态。

## 1. 用户目标与分工
自有Windows本地收藏管理产品，原作者仅参考；保Vue/Electron、A/B/D身份、连续模块、数据、有效功能与许可证。取消自制2.5D运行，Wallpaper Engine只预留接口；桌宠冻结。右键管理面向所有资源，KRKR/ONS/custom/locale属于桌面范围。
只用当前任务子智能体，不建新聊天。main负责需求/亲自源审/整合/共享文档；设计Sol6.1 ultra，工程Luna max，测试与真实GUI由Terra6.1 max。按任务边界轮换，不按时间强换。旧no-subagents/main必须亲自跑GUI条款已被用户覆盖。
普通已批准开发连续推进，不反复问继续；下载与电脑操作已授权。安装/卸载/证书/发布不从下载授权推出；实际工具/额度拒绝不能换通道绕过。不做heartbeat/周期poll、不兑换重置或付费绕过。

## 2. 根、环境与保护
P=C:/Users/34036/Desktop/codex/GreenResourcesManager。
APP=P/.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager，唯一生产源。
N=P/.grm-workspaces/node-current-20261023/green-resources-manager，精确叶Node镜像，不是独立Git仓。旧P/green-resources-manager不改；根Git忽略工作区，不能用空status证明APP/N一致。
APP Electron29.4.6/ABI121；N Node24.15/ABI137。只用已有node/Vitest/tsc/Vite入口，禁止npm pretest、native重建/交换、依赖安装升级。clean runtime=P/.grm-workspaces/electron-dist-clean-29.4.6-20261027。
保dirty/submodule/所有历史根/首失败/immutable receipts；不commit/push/publish/PR/上传、不Git恢复。不做常规hash；下载官方digest校验例外。真实SaveData/Backups不打开/复制/清理/测试，仅owned合成资料。

## 3. 当前owner与精确写权
- running_game_menu_impl：r1已停写待门禁，当前无人写GRV。APP/N各8叶：GenericResourceView.vue、useResourceLibraryActions.ts仅RESOURCE_MENU_KEYS加入terminate、四src/locales/{zh-CN,zh-TW,en,ja}/common.json仅4个executableMenu键、新desktop-rebuild/running-resource-context-menu.spec.ts及folder-menu-expand-inline.spec.ts。按两设计修运行态菜单与folder右键展开。保reader/全部旧dirty；不改electron/dist，不跑门禁。
- terra_archive_first_and_reader_gates：唯一测试/当前ONS诊断owner。archive首反例已交；现ACTIVATE ONS observer R2先Parser语法、再固定Step1/RunId terra-first，可能GUI观察/正常关闭该owned子进程。首结果先报main，Step2未授。menu/backend写入中不得全局types/Build/reader门禁或APP启动。
- ons_process_observer：R2 65a5b941已停写，239行小工具由main完整读源码后准Terra验证；R1 985行未运行并保unrun档案。固定输入/Process PID-Wait-ExitCode/双输出、Step2独立开关，作者零运行。Sol设计4b1b00e2已停。
- archive_backend_impl：Luna精确4生产(system-handlers archive域、main stopServices、preload archive参数、global.d.ts archive类型)+2测试(archive-system-handlers、main-service-quit-wait)，均APP/N同叶；与menu互斥，零门禁。完整archive前端7叶未授。
- reader_action_impl R2已停：APP/N三生产GRV、ResourceActionHandlers、novel.ts；两新reader spec；四既有detail-panel-editorial-layout、mobi-unsupported、desktop-rebuild/grv-text-reader-exit-owner、folder-current-exit-owners的精确fixture/断言。共9叶，未跑门禁。
旧Terra实机task、archive_failure_reproductions、ons_fixture_diagnosis、两菜单设计均停写。archive完整11生产叶仍未授；必须等GRV释放且main明确激活。main独占CURRENT/queue/shared ledger，错误EOF追加；writer只私件/不可变回执。

## 4. 最新构建与受控证据
稳定dist：2026-10-28T15:12:37.2863686Z，main-WidYEd2l.js/main-BATKuGZI.css，Vite Build0。63ff2569回执：types0，favorite完整3/3；前303025b1 owner6/6。此前游戏R2十spec131/131；R3 actions72/72、invalid11/11。这些不包含后续reader/menu新源。
R3/R4 fixture首红全部保：表单副本误当原引用、仅收藏未复位、artist类型、VTU多mount不同stub干扰；修后限定通过，不算新产品周期。相关report以terra-combined-r3、terra-menu-r4-runtime-r5/r6为前缀。
archive首次10项：3正常控制通过、7反例失败（terra-archive-reader-gates-20261029-first.json/log，回执terra-archive-reader-gates-20261029-r1-01a16425）。三null/signal错误成功；四合成密码泄漏于返回envelope，后续console断言未到。CJS/secureHandle受控VM，不是真实压缩。后端尚未改。
最新完整portable-r8仍813spec/12125=11984pass24fail117pending；其中2旧恢复文案后定向26/26关闭，22旧Linux/权限类没有新full复跑，不减算新全量绿。reader/menu/新archive未完成综合回归。

## 5. 实机结果与保留根
9dc23f88-e811-458d-a998-c86b255091eb实机report=results/terra-menu-r4-runtime-20261028-runtime-report.md，PARTIAL/FIX REQUIRED，旧Terra已退休。新根P/.grm-workspaces/qa-engine-menu-20261028（temp-data/chromium/fixtures）保留。两Electron27072/34832正常CtrlQ退出0，49323释放；重用前再核，不能按历史PID输入。
KRKRZ x64官方tvpwin64实际显示原创token，中文空格目录/单一参数/custom cwd保存重开与取消草稿通过；正常退出日志213秒，renderer保存211秒/playCount1，冷启显示3分钟/1次。仅x64 directory，不泛化XP3/任意游戏或完整统计。
ONS原mes脚本和修后quoted text脚本各应用启动一次，提前打印PID4384/30308后无token/窗口，未见对应exit事件；main源核该PID日志早于acknowledged=true，不能称成功ACK，确认前exit无后续日志符合现实现，冷启次数/时长0。独立一次同root/font/cwd诊断仅LASTEXITCODE0/空输出，无诊断PID，不算内容成功；原因未定。首ONS60byte与ONS-r2 56byte均保。官方v0.7.6无mes已证，APP/N fixture单行修正fb591c7e完成，不解释进程消失。当前font引用系统msyh.ttc，未复制/捆绑。
游戏/小说收藏、筛选与取消、详情、编辑取消有限实测；分类/文件夹1个小说关联冷启保持。文件夹右键展开未见子卡，普通展开可见正控制；main源核旧forceExpandFolder错接新folderTree，已交当前writer。运行中菜单启动标签转结束确认已取消，已交当前writer。
Picker实际B/dark/frosted：88%底、blur18px、亮字；ordinary深色不透明/filter none。1186x763 CSS；窄窗尝试未生效、长列表未验。其他类型/媒体容器/完整主题矩阵仍未验。截图inline；picker-observations.json去图。首app日志误名前缀terra-engine-menu-runtime-20261028-app.log已准保原件。
更早owned根qa-category-business-20261028、APP父qa/windows-six-resources-20261017及qa/windows-restore-native-20261026全部保留，不迁移/清理。原未知归属Codex MCP进程不按名称kill。曾拒绝删除Local/Temp/grm-terra-menu-r4-runtime-20261028-01，保持原件，不重试/换工具删除。

## 6. 当前设计、实施与后续顺序
reader R设计results/resource-reader-action-design-20261028.md；实现report/errors与r1/r2 receipt。明确EPUB V2、共享group action、sourcePage单记录进度/退出owner；R2将新guard/detail/activity/identity限定Novel或group sourceCapture，普通非小说保持原路径。原Game/Video/source保存及late ACK必须由独立测试确认，当前不能报已验。
运行态菜单设计results/running-game-menu-design-20261028.md：Game/Software运行中明确terminate/stop/强制结束，运行Game隐藏locale；旧状态/旧确认不换目标，卡片默认启停保持。folder设计results/folder-menu-expand-design-20261029.md：仅expandFolderInline未展开时走handleFolderRecToggle，已展开幂等；不删旧系统、不重写slot水合。
archive设计results/archive-action-design-20261028.md：复用现服务，普通文件只压自身、目录不向自身输出、解压新目录不覆盖、密码无写探测和结果/日志不泄漏、main服务drain等。11生产/4tests仅提议；已准单一archive-system-handlers首反例且已跑，完整实施另授。
待menu writer停写：main源审并明确Terra的reader/menu/types/相关回归，绿后新Build与真实复验；不并发重门禁或读半写源。随后按原范围继续archive、favicon、跨页菜单消费者与游戏B2/B3/B4，不能把当前GRV菜单通过等同全应用右键完成。

## 7. 历史已闭范围与交付边界
低高度导航/资源列、显式详情、overlay材质、筛选等有各自定向/有限A/B实机证据，完整A/B/D明暗ordinary/frosted、宽中窄、100/125/150/200、键盘/长列表仍待。CategoryEdit已有73/73/types/Build及有限视觉；分类创建编辑父子/隐藏恢复/冷启关联有实测，不含删除全矩阵。
恢复成功链已实测备份→改名→取消→恢复重启→原值/ACK→冷启不重放；故障/回滚矩阵不外推。报告windows-restore-native-main-review-20261026.md。
windows-release-branded-20261027 Setup197887858bytes/Portable197825577bytes，品牌藏宝箱0.7.5，NotSigned，MIT保，cleanElectron无旧MSI杂物；该包早于本轮变化，非最终发布。图标实显/安装卸载/升级/最终包仍未验。NSIS和winCodeSign隔离cache保，完整Mac解包未成功不能冒称。
官方引擎位于P/.grm-workspaces/game-engine-downloads-20261028；KRKR1.4.0r2已解压，ONS0.7.6发布digest已匹配。只明确自有QA运行，无系统安装/捆绑承诺。旧污染Electron dist不再打包但原件保。

## 8. 连续推进规则
收到receipt在安全边界按deliveryId去重/先读证据再消费，任务完成与实现/受控/实机/集成分开。没有用户stop不因普通批次结束反复求继续；无权限、真实危险/工具拒绝或缺外部条件才暂停对应动作。
GUI由唯一Terra，使用明确owned根/实际窗口/现有受审helper；错误app不输入，物理停止遵守。MCP截图仅inline，JSON删image data；60秒交互helper每次输入核剩>=10秒，finally恢复。不得临时编诊断脚本绕过工具策略；需要新工具由Luna明确范围实施。
项目完成仍需全部原核心七链、游戏完整会话/custom/locale、所有资源与跨页菜单、完整视觉矩阵、最终Windows交付。不得用测试数/百分比或部分绿宣布项目完成。


2026-10-29 archive后端子包ACTIVATE（覆盖上方完整11叶未授的后端部分）：archive_backend_impl Luna独占APP/N system-handlers.js现archive域、main.js stopServices单接点、preload archive参数、global.d.ts archive类型共4生产；archive-system-handlers及main-service-quit-wait两测试。已有正常3/产品7首证已main审。零worker门禁/真实工具运行；前端7叶尚未授，当前menu仍独占GRV/四locale。完整archive功能不得由backend交付宣布完成。新Terra下一global gates须等两个writer停写；当前无GUI。

2026-10-29 ONS observer R1 812b5806未准运行：985行过度复杂已退回R2最小约200行。原脚本先保results/ons-process-observer-20261029-r1-unrun.ps1，R1receipt保；无引擎/脚本已运行。工具完整源审与Terra执行待R2。官方7-Zip26.05已只下载校验/提取5普通文件到archive-tool-downloads-20261029/runtime/7-Zip，未执行/安装；详archive-tool-preparation-20261029.md。


2026-10-29 ONS Step1新确证：observer Parser0，绑定PID3212实际exit -1/FFFFFFFF，stderr不能打开脚本候选；同根56byte0.txt前后存在。管道捕获完整、root日志前后均absent，PowerShell0不冒engine成功。main读report/JSON后已ACTIVATE同工具Step2 -RunId terra-relative -Step1RunId terra-first，仅root改'.'，同cwd/font/script/exe；独占Terra观察token并正常退出，禁止第三轮。应用接线尚未修。

2026-10-29 用户明确：先停止吧。当前全部开发/测试/GUI/引擎新动作暂停；main已interrupt archive_backend_impl与terra_archive_first_and_reader_gates，两者此前running。保全部未提交/未完成修改、日志和首证，不补同步、不再运行门禁或诊断。ONS Step2已发授权但中断时实际执行/进程收尾状态尚未核定，不能声称已完成或已关闭；恢复时先核此状态。所有既有ACTIVATE在用户恢复前暂停。

2026-10-29 GitHub授权覆盖：用户明确允许当前备份推送GitHub，并重申每完成一个开发阶段就推送一次。此授权覆盖旧禁止自动commit/push限制，仅针对本项目阶段源码备份；后续阶段收口后执行并核远端，不重复求许可。当前暂停只为本次备份操作解除，开发/测试/GUI仍暂停。未完成改动用明确WIP备份分支，不冒完成版/不发布安装包；不推真实SaveData/Backups/凭据/运行缓存。

2026-10-29 当前GitHub备份已实际push并ls-remote核验：backup远端https://github.com/sukeyase/resourcemanage.git，分支codex/backup-20261029-paused-work，commit9108fd3dbd143f57065d23e495c251bb3e86d715。435文件增量（301源码条目及所选协调/证据/诊断源码），WIP/未验收标识；主分支仍50d4109688d3442aa4791fc2b1d7047f2b4b8fca。使用独立index/commit-tree，APP当前开发分支及正常index保留，未运行测试/GUI/恢复开发。排除QA、真实数据、依赖、下载缓存与安装包；仅APP当前源，非外层旧checkout/Node镜像全盘备份。

2026-10-30 用户明确恢复开发。旧暂停解除，仅当前新owner激活：archive_backend_resume Luna接原4后端/类型+2测试准确域，先核中断APP/N差异再完成；terra_resume_verification Terra先核ONS Step2现存证据/PID身份，不重跑引擎，再运行8份已停写renderer定向spec。backend在写时不全局types/Build/archive门禁。Step2 JSON记录27048窗口metadata与exit0，但token视觉未获证不能报内容成功。main亲审/协调，阶段完成自动push并核远端；备份9108fd3与本地dirty保留。

2026-10-30 terra-resume-verification首8spec=33pass26fail，3文件过5失败。已读完整报告，确认取消DOM MouseEvent误当menu snapshot；16reader页面slot closePanel缺参、7reader owner clone未定义；nested递归stub及Date.now回拨事件丢弃待夹具修后验证。ACTIVATE reader_menu_r3_repairs Luna仅GRV取消绑定窄修+5失败spec精确fixture，保所有业务断言；与archive_backend_resume互斥。Terra已停，当前不重跑。ONS原27048进程已不存在，原窗口metadata/exit0非token证据。

2026-10-30 archive_backend_resume 5288190f已停交6叶，main读完整报告，RAR/CBR未支持/前端未接，未称功能闭合。ACTIVATE terra_resume_verification仅archive-system-handlers和main-service-quit-wait两完整spec修后首跑，与reader_menu_r3_repairs前端6叶互斥；全局types/Build仍等前端停写。

2026-10-30 ACTIVATE ons_path_impl Luna：按ons-path-integration-design-20261030有限合同，仅APP/N game-process ONS root选择、ResourceActionHandlers新错误反馈及engine-tools-execution/invalid-config-handler两tests；保custom cwd/entry身份/ons_args/其它启动分支。与reader_menu_r3_repairs的GRV+5tests互斥。作者不跑门禁，token/应用运行未证，不声称通用Unicode兼容。

2026-10-30 archive两spec首次修后39/39（24handler+15main）通过，main读完整report：原7红全部业务及console断言到达；仅受控VM，真实工具/前端/全局门禁未验。reader_menu_r3_repairs 18ada8ef六叶已停，main核三click无参源码与报告；私报告误写visualizations，main已原样复制到results，原件/receipt保。ONS writer仍活，待其停后整体types与失败5spec复验，不重复已绿无变spec。

2026-10-30 用户再次明确先暂停吧。main已中断唯一运行中的terra_resume_verification；所有工程writer已停。冻结开发/测试/GUI/新push，保本地改动和所有首证。archive受控39/39已完成；reader/menu六叶与ONS四叶修复已交，但刚授的组合types/定向/Build是否执行及其结果未核定，恢复时先检查已有输出，不重复首跑、不宣称组合通过。当前GitHub最近已核备份仍9108fd3（2026-10-29），今日未完成联合验收，不推作完成阶段。

2026-10-31 用户继续开发，暂停解除。当前无活跃旧writer；fresh terra_oct31_combined_gate独占组合验证，先核暂停前结果/owned进程，不重复已完成同版，再精确同叶核/全局types/7修正spec及必要游戏对照，红不Build，全绿才一次APP Build。当前生产/tests全部冻结，main审查及下一批只读准备；原首证/dirty/9108fd3备份保。

2026-10-31 并行只读准备archive_frontend_prepare：不写APP/tests，等组合门禁。另reader_runtime_fixtures仅新qa-reader-fixtures-20261031原创PDF/EPUB/TXT资料根与私件，允许文件格式静态自检，不运行APP/项目测试/GUI、不装依赖、不读个人资料。产品源仍冻结。

2026-10-31 组合首检types21测试类型错，17spec139pass12fail（151项）；ONS64与启动对照55受控全过，Build未跑。main核ref session与原对象===根因线索，ACTIVATE reader_session_identity_fix仅GRV session窄hunk+resource-reader-action-contract；oct31_fixture_types_fix只media-group-novel-action-owner及folder-current-exit-owners/grv-text-reader-exit-owner/folder-menu-expand-inline三类型spec。两writer互斥，零门禁；首证保。原创reader样本3份已交，静态通过非GUI；archive前端只读准备83fe5148已停HOLD，不抢GRV。

2026-10-31 reader_session_identity_fix 8f56dd53已交：GRV仅opaque session用shallowRef，source/current/ACK保护保，EPUB进度及退休owner断言补；oct31-fixture-types-fix四test已交：订阅API/释放、合成行Record类型、VueWrapper精确类型，未用any压错。main读两report与关键source。ACTIVATE Terra R2：全局types+受影响5spec全文件，绿后一次Build；所有writer停，旧首151结果保，ONS/启动/压缩已绿未变不重。

2026-10-31 main已读Terra R4完整report：types0、媒体组10/10、APP Vite Build0（main-BNTB2Otj.js，2026-10-30T17:59:44Z）。沿用R3其余4spec24/24，非同次运行；ONS64/启动55/menu3/archive39按既有各自证据引用。当前全部源writer停，接受受控/构建阶段，真实reader/ONS内容/新menu实机仍待。执行用户已授权阶段GitHub备份，不覆盖main、不包含QA数据或下载运行根。
