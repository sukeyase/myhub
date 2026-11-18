# 资源右键压缩与解压：最小完整批设计

2026-10-28；设计 owner `/root/archive_action_design`（Sol 6.1 ultra）；parentThreadId `01a16425-eb5d-7801-a4df-5d155ae7e774`。状态：**SOURCE-ONLY DESIGN / 待 main 审阅激活；不是实施、测试或实机通过**。

P=`C:/Users/34036/Desktop/codex/GreenResourcesManager`。
APP=`P/.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager`。
N=`P/.grm-workspaces/node-current-20261023/green-resources-manager`，只作逐叶 Node 验证镜像。以下生产/测试相对路径均相对 APP，N 仅同步这些相同相对叶。

本任务只读当前权威、既有报告、实际生产源码和相关 Git diff；只写本文、同前缀 errors 和唯一 immutable receipt。没有 production/tests/tools 写入，没有 tests/types/Build、GUI、端口连接、压缩工具或引擎运行、下载、安装、Git 写操作、真实 SaveData/Backups 访问。初始宽读取的截断和错误路径在私有 errors 中记录并以准确文件/行段补核。

## 1. 当前依据及实际缺口

已读 AGENTS、CURRENT 最新 R4 覆盖、DEVELOPMENT-WORKFLOW（含 10-28 Terra 验收分工）、PROMPT-INDEX、MASTER 产品边界/5.3、`all-resource-context-menu-design-20261028.md` 的 A 段及首批 owner 合同、Terra 菜单报告/errors、相关共享 ledger 尾部。当前 R4 只有测试修正写权，**生产冻结**。本文不激活任何代码；main 决定后续 R 与 A 的 GRV 串行顺序。

| 已按当前代码核定的事实 | 位置与实际含义 |
| --- | --- |
| 四个动作键仍无业务接线 | `game.ts:240–256` 声明 compress-to / compress-here / extract / extract-here；`useResourceLibraryActions.ts:43–57` 已准入；GRV `5103–5125` 有其他统一绑定，但没有这四键。不能以 adapter 转发等同压缩成功。 |
| 服务已存在但没有生产 consumer | `useArchive.ts:53–624` 有四个公开方法及密码 callback；当前生产只有 `ResourceActionHandlers`/`ResourceSizeService` 使用同文件的 isArchiveFile。preload `174/177/180/183` 已暴露解压、测试密码、压缩、读密码本。 |
| 普通文件被扩大成父目录 | `useArchive.ts:92–132` 的 getFolderToCompress 对 stats.isFile=true 一律取 dirname；stats 未确认也按 exe/swf/bat/cmd/com/scr/msi/zip/rar/7z 后缀猜。`compressFile:189` 与 here `237–276` 复用它，TXT 正常 stat 成功同样扩大。不是只影响游戏 EXE。 |
| here 的目录输出可能落在源里 | `useArchive.ts:237–283` 对真实目录保 currentDir=item.path，再拼 item.name.zip；普通文件也会先扩大源目录，输出又在该目录内。输出还使用可编辑展示名，未验证单一路径段。 |
| 解压默认覆盖且可能先产生空目录 | `system-handlers.js:605–608` 在工具探测前 mkdir；`728/738/743/756` 为 -o+，7-Zip `749/751` 为 -y，前端指定目录分支 `540–543` 连最终确认都没有。 |
| 三处把 signal/null 关闭当成功 | compress close `384–391`、extract close `795–815` 均为 code===0 或 null；test-password `1077–1096` 同样把 null 当 passwordCorrect。实际源码反例，未执行红测试。 |
| 密码在日志中明文泄露 | extract `765` 打印含 -p<password> 的 args；test-password `1054` 同样打印 args。后面另打印星号不能抵消前面明文；stdout/stderr/raw error 也未经脱敏输出/返回（extract `785/792/803/806/859/866` 等）。 |
| 首次密码流程不是无写探测 | useArchive `318–345` 首次即读密码本；read-archive-passwords `1145–1169` 缺文件就 mkdir/write 默认十条密码。随后因 fileCreated 直接提示“需要密码”并打开回调，未先确认该包是否加密。 |
| 密码测试与解压能力不一致 | test-password `938–1027` 只找 WinRAR/unrar，没有 7-Zip；extract 优先 unrar（`613–625`），未按格式筛选。不能宣称 7-Zip-only 环境或 ZIP 经 unrar 已闭。 |
| 缺测试 API 时会真实反复解压 | useArchive `384–410` 将每个常用密码直接交 extractArchive；这会多次写同一输出。当前 showPasswordDialog 缺 callback 只 warn，callback 返回前外层可先结束，不能作为完整 await/取消协议。 |
| 现有 owner 可以复用 | GRV `2249–2307` 已捕获当前注册实例、canonical type/id、scope、cache raw 引用；`5155` 附近 isResourceLibraryPayloadCurrent 核当前实例；`2634–2654` 已有 pageWrites.track/退出等待。`executeGuardedResourceAction.ts` 已统一 StorageBinding 解析和插盘取消。 |
| 页面等待不能独自覆盖切页后退出 | App `901–909` 只收当前 routerView 的 page owners；closeTab `1568–1574` 没有保留旧 archive owner。main `79–88` 现有 stopServices 等 HTTP/数据库快照，未等压缩进程。因此必须在现 main 服务停止列表加原 archive handler 的 drain，不能只靠已卸载 GRV 的 pageWrites 声称退出已闭。 |

GRV 当前已有大量有效 dirty（实例菜单、缓存水合/owner、收藏、reader、低高度等）；已查看相关 diff 和准确函数，不以旧行号/旧页面类菜单覆盖当前成果。backend/useArchive 当前未见本工作树 diff；preload dirty 是既有 Wallpaper Engine 只读状态一项，必须保留。

## 2. 本批确定的用户行为

成果是 GRV 中适用本地资源能从真实卡片右键完成压缩/解压，源、最终输出与结果准确。复用 useArchive、现有四键和现有 IPC handler，不新建压缩框架、任务平台或第二保存 owner。

### 2.1 适用对象与菜单

| 当前注册实例/路径 | 压缩 | 解压 |
| --- | --- | --- |
| Game、Software、Manga/Image、SingleImage、Video、Audio、Novel、Other 的具体本地文件或目录 | 提供两项；实际 stat 必须为 file 或 directory | 仅实际文件，支持本批明确的 .zip/.7z/.rar；.cbz/.cbr 分别作为 ZIP/RAR 别名。后端 t 命令仍须成功验证实际格式/可读性。 |
| AudioFolder、VideoFolder 的具体本地 resourcePath 目录 | 提供两项；只压这个磁盘目录 | 目录不提供解压；不得因位于 Audio/Anime 页套用另一类路径或菜单。 |
| Website、http/https、无有效本地路径、虚拟 ResourceFolderData、MediaGroup 本身 | 不提供这四个文件系统动作 | 不从虚拟成员/集合猜一个目录，不以 Website 的 URL 传入跳过硬盘守卫的通道。组内具体本地成员卡仍按其真实实例处理。 |

这不是“只有游戏可管理”的永久限制，也不是任意资源、任意压缩格式均支持。tar/gz/bz2/xz 及多层复合包、多卷、SFX 不在本有限批的解压承诺中；原通用 isArchiveFile 的既有 broad 判断不能被缩短而破坏启动/大小消费者。新增一份小的本批解压 capability 判定，和 backend 格式准入保持一致。强行派发不适用键时明确反馈，不启动工具。

菜单沿 GRV 当前实例菜单的递归 clone 投影：从自己的 clone 移除旧游戏 compress/extract 子树，再按本实例能力添加各一组，避免重复/不适用项；不修改类级静态数组。保持四个叶子键；压缩 here 显示“压缩到所在目录”，解压 here 显示“解压到同名文件夹”，减少“当前”指窗口还是磁盘的歧义。工具未安装不在菜单打开时扫描/安装，真正调用时返回清楚错误。

### 2.2 源与输出规则（本批无覆盖分支）

1. **源始终是用户右键对象解析后的实际 file/directory。** 文件压缩该文件，目录压缩该目录。Game 指向 EXE/LNK 时只压该 EXE/LNK 文件，不自动扩大安装目录，也不解析 LNK 的目标；Game 指向引擎目录时压该目录。确认中写清“源文件/源文件夹”和完整实际路径，展示名仅作资源身份提示。
2. 压缩统一生成 ZIP。包名取真实磁盘 basename 再加 `.zip`（如 `说明.txt.zip`、`QA游戏.zip`），不用可编辑资源名拼路径。拒绝盘根/UNC share root、空 basename、非法路径、非 file/directory；不靠扩展名猜 stat。压缩包内部应仅含所选文件或所选目录及其子树；真实 smoke 要核两工具的路径布局，不把整个父目录装入包。
3. compress-to：用户选择目标目录，最终路径为 `所选目录/磁盘basename.zip`；compress-here：最终路径为 `源的父目录/磁盘basename.zip`，目录源同样放其父目录，绝不放入源内部。
4. extract：用户选择的是**目标父目录**，最终目录为 `所选目录/压缩包磁盘stem`；extract-here：`压缩包所在目录/磁盘stem`。确认明确“将在此新建同名文件夹”，两项都展示最终完整路径。没有直接把内容倾倒到用户选中已有目录的隐含分支。
5. **本批默认且唯一策略是不覆盖。** 已有最终包或最终目录（包括空目录）返回 OUTPUT_EXISTS；提示“目标已存在，请选择其他位置或取消”，保留已有文件。here 冲突可改选指定目录项。不追加覆盖确认、不自动合并、不以 -o+/-y 默认覆盖。这样不需要为“完整”再造复杂覆盖冲突编辑器。
6. source/output 的路径关系以主进程 path/realpath 的实际规范结果核定；Windows 大小写、同路径别名、junction 指向的目标父目录也须检查。目录压缩输出落在源内、输出等于源、目标父目录不存在/非目录/不可写均拒绝。renderer 做预览/友好早拒，backend 在执行时重核，不能信任 renderer 预检。
7. 选择器取消、最终确认取消、密码取消、缺功能、旧上下文失效在执行前均没有 mkdir/压缩输出/实际解压。允许明确的无写 stat、StorageBinding 解析、工具探测及 t 密码/完整性测试；不得把 t 称为零进程操作。

确认复用 confirmService，默认焦点取消，正文至少包括：操作、资源显示名、源类型/实际源路径、最终输出、不会覆盖。不得只有“压缩某某的文件夹”而不显示真实源。成功通知使用 backend 返回且验证过的最终路径；不从旧 resource.name 推测完成目标。

## 3. 单一操作 owner 与密码流程

### 3.1 GRV 捕获、等待及失效

- 四键交给同一个 GRV archive action owner，useResourceLibraryActions 已准入，无需重写 adapter/BaseView。使用当前 captureResourceMenuMutationTarget/isResourceMenuMutationTargetCurrent，包括 plain folderTreeChildren 经当前稳定水合实例的 owner；不另向 items 塞 cache 数据。
- 增量 snapshot 加：本地候选路径字段/值、StorageBinding 的标量副本、操作 id/代次。原 helper 只核 type/id/scope/reference，不核同对象内部路径变化，这一项必须补在 archive 局部 current predicate。不能用只比较 id 的新查找取代当前实例门槛。
- 每个 GRV 同时最多一个 archive 流程，四键共享 pending；B 再发起时反馈正在处理，不顶替 A 的确认/密码框。同一点击只执行一次。普通选择 B 不把已明确显示为 A 的确认改成 B；A 仍须是当前 scope 的同一可管理实例/同路径，才可执行。
- 调原 executeGuardedResourceAction，拒绝 website 后再入守卫；仅在其 callback 获得临时 resolvedPath 后形成操作用 ArchiveItem。resourcePath 为空而使用既有 filePath/executablePath fallback 时，传入守卫的仅是相同 id/type/StorageBinding 的临时动作投影，不改原模型。resolvedPath 不写回任何 ResourceField、sqlite、scope、统计或 activity。
- 每个 await 后（resolve/stat/selector/confirm/password/test）与实际写 IPC 前核 snapshot/current/exit admission。原路径/绑定改了、同 id 对象被替换、cache raw 被替换、换 scope/卸载则取消剩余阶段，不能继续弹旧密码框或调用执行 API。对话框 Promise 必须以 cancelled settled，不能只藏掉 DOM。
- useArchive 的四个公开方法 await 整个流程，直到成功、取消、失败。手动密码 callback 不能让外层先 return；dispose/缺 callback 也必须 settled。现有 setter 可兼容保留，不保留会早退的递归 callback 执行结构。
- **写入已被确认并发给 backend 后**，文件操作归捕获的源/输出所有，换选择不意味着撤回已经产生的磁盘效果。结果不改 B、不关闭 B 的弹窗、不写任何资源字段；scope/卸载后的晚到 UI 静默。backend 的已启动 Promise 继续被退出 owner 等待，不能因前端失效丢掉它。
- 将每一次已发出且可能启动子进程的 IPC（t/compress/x）的 Promise 接入现 pageWrites.track；不要把正在等待用户选择/密码的流程塞进页面保存队列，也不要调用 persistPageScope 去“保存”压缩结果。先把 API reject 转成准确失败 envelope 再跟踪，避免把压缩失败永久记作 PAGE_SAVE_FAILED、触发无关整页重存。pageWrites.isPreparing 时不新准入。当前页面正常退出等待已准入工具关闭，切页后进程还由下述 backend drain 兜底；复用既有 application-exit 服务阶段，不新建退出协议。

本批“取消”覆盖选择、确认、密码和写入前的上下文/退出撤销；**不新增执行中取消按钮或 cancel IPC**。执行中状态清楚为“正在压缩/解压”，不把切页/关闭提示说成磁盘操作已取消。子进程被系统终止、signal/null close 属失败/不完整，不能报告用户取消成功。

### 3.2 密码本保持，默认无写、无猜测解压

1. 最终用户确认后，用现 testArchivePassword 的 t 命令先无写检查包及无密码情形；后台执行必须非交互，不能弹 WinRAR 自带密码 GUI或挂住 stdin。7-Zip-only 也必须能走 t；若没有合适工具/测试 API 则明确失败，**不降级成实际解压尝密码**。
2. 只有已判定需要密码才读已有密码本。扩现 readArchivePasswords 的可选 `{ createIfMissing: false }`；archive action 明确传 false。文件不存在返回 success + 空列表 + fileCreated=false，不 mkdir/write。Settings 原无参数调用的创建/编辑流程保持现有合同；本批不改 ArchiveSettings/useArchiveSettingsDraft。
3. 复用已有密码列表，按原顺序去重后逐个 t 测试，任何时候都不打印密码/密码长度/数组。只有真正的 password incorrect 才试下一条；工具缺失、格式错、损坏、权限、信号失败不冒充“密码不对”继续循环。不能仅把 WinRAR/unrar code10 一概当密码错误。
4. 已有密码均不匹配或列表为空，再显示应用内手动输入。新 UI 用现 FunModal/FunInput 组成一个窄 ArchivePasswordDialog；当前仓库只有 useArchive 的 callback，没有已连接的密码输入组件，不能引用不存在的现成 PasswordDialog。输入 type=password，有可见 label、错误信息和取消；不使用 window.prompt，不修改全局 dialog host/基础组件。
5. 手动密码先 t，正确后只执行一次 x；错误留在同一 A 框可重试/取消，输入可修改，非密码错误终止并清楚反馈。取消/关闭/Escape/失效只 resolve cancelled、清空内存输入，不显示“解压失败”或“密码错误”。不自动保存手动密码、不调用 writeArchivePasswords。
6. t 与 x 的无密码/有密码参数由同一工具能力分支构造。WinRAR/unrar 采用明确禁止查询密码的模式；7-Zip 的无密码探测关闭 stdin，识别需要密码结果，不让控制台等待输入。不得把任意固定假密码当成“无密码”然后误分类。CLI 参数及实际版本的非交互行为由 Terra 的合成包实测；本次未运行，不能把注释视为已验证。

ArchivePasswordDialog 的开关和待决 resolver 归操作 id。关闭统一 cancel；确认禁重复，await 测试中只展示该操作状态，晚到结果不得复活框。卸载/owner 失效解掉 pending 并清空密码。复用现 token 材料/字体/按钮及弹窗层级，局部宽度约 460px，body 可滚动、footer 可达、长路径换行，A/B/D 明暗继承；确保在当前菜单关闭后位于已有详情/浮层之上，不扩共享主题或 z-index 改造。FunModal 本身没有完整 focus trap/Escape，所以这个局部组件必须负责初始焦点、局部循环 Tab、Escape 和关闭后在触发节点仍存在时恢复焦点，不能假称基础组件已经提供。

## 4. backend 的必要窄修

仍由 system-handlers.js 原 compress/extract/test-password/read-password handler 负责，可在同文件提取少量私有工具选择/结果脱敏函数；不新建 job manager、通用执行器或动态任意命令 IPC。原 secureHandle 授权及默认 main/folder roles 保持，不能放开 video/pet/外部 frame。

### 4.1 能力、参数与结果

- 输入必须是规范的本地绝对路径和规定形状；fs stat 证明源为适用 file/directory，extract/test 必须为 regular archive file。`item.isArchive=true` 不能绕过扩展/真实 t 检查。源/output 非法或已有目标时必须在写入和 spawn 前返回。
- 按格式选工具：unrar 只参与 RAR/CBR；ZIP/CBZ/7Z 选确有能力的 WinRAR/7-Zip；t 与 x 使用相同能力规则。7-Zip-only 完整支持 t/x/ZIP创建。只找到 unrar 时仍可解 RAR，不能宣称可创建 ZIP或解 ZIP/7Z。
- ZIP 创建明确格式，保持 spawn argv 数组、shell=false，不手工包引号；中文/空格/#/%/& 和开头类似开关的文件名不被当 shell 或选项。命令必须是原探测的具体工具，不接来自资源的 command。windowsHide、stdin 关闭和对应工具不询问密码/覆盖设置必须生效。
- compress、extract、test-password 仅 **code===0 且无 signal** 才有成功候选；null、非零（包括 warning 1）、spawn throw/error、error 后 close 以及信号终止均精确失败，只 settle 一次。压缩还核最终输出 regular file 且 size>0；解压核本次建立的输出目录真实存在，合法空包不因文件数零误失败。不能依赖“stdout 有 Success 字样”。
- 返回现 success envelope，最少增稳定 code/exitCode/signal 及必要 partialOutput/outputPath 字段；renderer 按本地化映射反馈，不把 raw stdout/stderr、error.stack/spawnargs/command+argv 返回用户或 console。旧 success 路径字段保持可用，不能把 `{ok:false,code:UNAUTHORIZED}` 当成功。
- 提供清楚的失败类型：UNSUPPORTED_ENVIRONMENT、UNSUPPORTED_RESOURCE/FORMAT、SOURCE_NOT_FOUND、SOURCE_CHANGED、OUTPUT_EXISTS、OUTPUT_INSIDE_SOURCE、TOOL_NOT_FOUND/TOOL_UNSUPPORTED、PASSWORD_REQUIRED/INCORRECT、SPAWN_FAILED、PROCESS_TERMINATED、ARCHIVE_FAILED、OUTPUT_INVALID/WRITE_FAILED；具体命名可同现工具代码风格，不能泄漏内部错误对象。7-Zip/WinRAR 的非密码损坏/权限错误必须有终止分支。

### 4.2 不覆盖及失败后的磁盘边界

- compress 不直接向最终可能已有的 ZIP 执行 a 更新。先在目标父目录使用本操作唯一、原先不存在的临时 ZIP，成功后用系统排他创建语义发布最终文件（例如 copyFile + COPYFILE_EXCL），绝不覆盖；发布前目标出现也返回冲突。只核本操作暂存与最终 stat，不做常规 SHA。暂存成功后清理自己的暂存；清理失败返回可见 warning/准确路径，不能顺手清其他文件。
- extract 在**工具/密码验证通过、用户确认及路径重核之后**，以非 recursive 的排他 mkdir 建立最终同名新目录；EEXIST 不复用，即便是空目录。工具只向这个新目录写，用禁止覆盖的模式作为防御（WinRAR/unrar 不再 -o+，7-Zip 不用笼统 -y 代替无覆盖政策）。不能把“跳过冲突但 code0”冒称完整；若工具报告跳过/冲突，返回失败/不完整。
- 解压失败可能产生本操作的部分输出；不得伪称回滚完成。可用非 recursive rmdir 移除自己仍为空的目录；非空则保留并反馈“解压未完成，部分文件位于…”。不递归删除输出、源目录、用户已有目录或历史根。压缩失败只清准确自有临时文件；final EXCL 冲突时绝不删除冲突文件。
- 不启用恢复绝对路径/外部链接路径的危险工具选项。受控/实机合成 `../`、绝对路径和链接逃逸样本必须验证不会写出 owned 输出范围；若当前 provider 默认行为不能保证，该 provider/格式不得放行，先回 main 列最小补丁，不能只标 NOT VERIFIED 后上线。此处是解压写入边界，不授新解析平台或任意格式支持。

### 4.3 密码和日志

同时移除 extract 的原始 args 日志与 test-password 的原始 args 日志；处理原 stdout/stderr/raw Error 打印和 error 字段，不能只遮挡一个 `-p` console。日志仅工具种类、操作种类、退出码/signal、耗时、输出字节数量等非秘密元数据，不能含密码/候选数组。合成测试用唯一 sentinel 同时注入 argv、stdout/stderr、spawn error，再断言所有 console 参数和返回 envelope 序列化均无 sentinel。

本批关闭应用日志/反馈中的泄露；不承诺 Windows 进程查看工具完全看不到底层 CLI argv，不为此新建 credential broker/native helper。密码只保留在当前操作内存，流程结束即释放引用。

### 4.4 切页/卸载后的进程仍有退出所有者

system-handlers 模块内仅增加 archive 三执行 handler 的活动 Promise 集合和停止准入标记，导出 `stopArchiveOperationsAndWait()`。从进入受信任业务 handler 到工具关闭/本次必要收尾结束都算活动，finally 退集合；不是只在 renderer 保一个 pending。停止后新 t/compress/x 返回明确停止中失败，已准入操作按捕获目标完成，drain 无活动才回 `{ok:true}`。child error 与 close 处理不能在进程仍活着时提前宣称 drain；spawn失败与实际close需精确区别。read密码本不产生子进程，不加入此集合。

`electron/main.js` 只在现 createApplicationExitCoordinator.stopServices 的 Promise.allSettled 列表追加 `systemHandlers.stopArchiveOperationsAndWait()`，保 HTTP/快照并行等待、结果判定及既有恢复/失败提示逻辑。系统模块从主进程启动已加载，main/folder 发起的压缩同在此集合；无新 IPC、无新 app.before-quit listener、无按名称扫描/杀进程。现 application-exit 的服务阶段超时保留应用与重试规则继续生效，不给所有大文件压缩新增一个短固定运行超时。正常退出遇长操作可以明确保持打开，而不能强行称已停止。

这是本批必需的第11生产叶：实际源码已证明只接当前 GRV pageWrites 不覆盖卸载后退出。相应既有 main-service-quit-wait fixture 必须精确接入该新依赖并新增 archive pending/已settled/停止准入和服务失败时不退出用例，不能用总是成功的 stub 代替所新增的等待合同。

## 5. 提议给 Luna 的精确写白名单

**尚未激活。** main 审后分配单一工程 owner；GRV 与后续 R reader 批绝不同时写。APP 原有 dirty 保留，N 只同步本批同叶增量，无目录同步/native交换。

生产精确 **11 叶**：

| APP 相对叶（N 同叶） | 唯一允许范围 |
| --- | --- |
| `src/components/GenericResourceView.vue` | 四键注册、当前实例能力的菜单增量投影、archive 局部 snapshot/pending/current/密码框接线、执行 Promise 接 pageWrites；仅必要 template/script 接口，不改 reader/engine/favorite/CRUD/资源持久化。 |
| `src/composables/useArchive.ts` | 四动作完整 await/结果/确认、准确源与输出规划、无覆盖/无写密码试验、callback取消及dispose/current；保现有 isArchiveFile 消费合同。 |
| `src/components/ArchivePasswordDialog.vue`（新增） | 只承载该操作的密码输入、取消/重试/等待/焦点与窄局部样式；复用 FunModal/FunInput，不能改全局宿主或组件库。 |
| `electron/ipc/system-handlers.js` | 原四类 archive handlers 及同文件必要私有 helper：格式能力、无覆盖目标、子进程结果/秘密封口、read 的 createIfMissing=false；其余系统 handler 冻结。 |
| `electron/main.js` | 仅现 applicationExit.stopServices 列表接上 archive drain，按4.4，保既有 HTTP/快照/恢复/正常退出合同与dirty，不动窗口/启动/native。 |
| `electron/preload.js` | 现 test/readArchivePasswords 最少参数转发与类型合同一致；既有 Wallpaper Engine等 dirty 保留，不新增任意执行通道。 |
| `src/global.d.ts` | 原 archive API 的 nullable/optional password、read选项和结果信封增量；不改 unrelated API。 |
| `src/locales/zh-CN/common.json` | 仅新增 common.archiveActions（或同一明确命名）本批菜单/确认/密码/结果文案。 |
| `src/locales/zh-TW/common.json` | 同一 key 集合的本批翻译。 |
| `src/locales/en/common.json` | 同一 key 集合的本批翻译。 |
| `src/locales/ja/common.json` | 同一 key 集合的本批翻译。 |

测试精确 **4 叶**（3新增、1既有），APP/N 同叶：

1. `src/tests/desktop-rebuild/all-resource-context-menu-archive.spec.ts`：真实公开 card→BaseView/FunContextMenu→adapter→GRV→真实 useArchive 流程，覆盖 owner 与四键；可复用现测试思路，不能 mock useArchive 只验 callback。
2. `src/tests/archive-action-flow.spec.ts`：useArchive+密码组件的文件/目录输出、确认取消、密码/错误/失效/退出和 Promise 生命周期；真实组件的焦点/错误/取消交互也在此叶。
3. `src/tests/archive-system-handlers.spec.ts`：以现 VM/可注入 require 风格装载真实 system-handlers/registerIpcHandlers，捕获真实 secureHandle 注册的业务 handler；合成 child_process/fs/path，覆盖真正 args/事件/无覆盖/非写读取/秘密脱敏，不复制另一个“参考实现”来测。
4. `src/tests/desktop-rebuild/main-service-quit-wait.spec.ts`（既有）：只接 systemHandlers 新 drain 依赖并补切页后 archive 仍被 main 等待的服务关闭合同；现 HTTP/快照/失败/恢复等断言保留，不能重写公共fixture成无条件成功。

不写 `useResourceLibraryActions.ts`、BaseView、game/其他类配置、ResourceActionHandlers、StorageBinding services/DB schema、Settings 页面/composable、fun-ui、package/锁/依赖、诊断脚本或既有 R4 owner/favorite specs。main.js 除上述单一服务等待接点外冻结。若实际发现第12生产叶必需，先交准确文件/hunk/原因给 main，不能自己扩权。

工程只静态实施和精确 N 同步，零 worker gates/GUI/工具执行。私 report/errors/immutable receipt 由 main 另给准确名称；本设计的三个文档不是工程者写权。

## 6. 必须出现的测试与 Terra 验收终点

### 6.1 先保留 backend 首次反例

最先编写并由 Terra 在生产修复前/既有当前源上执行：compress、extract、test-password 的 close(null,signal) 全部失败；extract/test 的 sentinel 密码不进入任何 console/返回值。生产尚冻结，不能由设计者运行，也不能临时回滚旧源造红。main 可将 backend new spec 的首反例作为先行 tests-only 激活；收到其首证后，才释放同一工程 owner 的11叶实现。其余必需行为可随修复同批写，首失败照留。

### 6.2 新三 spec 的业务覆盖

- 公开四叶都到达正确 API；普通 TXT/单图文件只压自身、目录只压自身；Game EXE 不取父目录，Game目录/AudioFolder/VideoFolder适用。Website、虚拟 folder/group、目录解压、unsupported扩展不进入执行。Game旧静态树只投影一次，其余菜单/收藏不丢，混合实例不用页面类决定能力。
- 至少一个 grid 和一个真实 plain folderTreeChildren→稳定水合 child 贯通；同id异type、旧对象替换、同对象path/binding改变、A→B、换scope、卸载、迟到selector/confirm/password/t结果和重开后新操作，均不误目标/不复活旧框/不写新对象。API返值必须模拟真实 IPC 脱离快照。
- 四动作最终源/输出 exact，磁盘 basename 和恶意展示名区分；目录 here 为兄弟zip、extract here为同名新子目录；Windows中文/空格/大小写/UNC路径、已有目标、输出在源内和路径别名。选择/确认/密码取消无 mkdir、compress/x、DB/activity/统计写；t进程调用与真实写入分别计数。
- 无密码包不读密码本；加密包读 createIfMissing=false，缺文件不创建，正确密码只 t→一次x，错误/损坏/权限区分；7Zip-only、WinRAR-only、unrar-only能力；缺t API不降级x；手动取消/确认重复/错误重试、完整await、busy释放、缺密码UI明确失败。
- spawn error与close竞态只settle一次；code0但无包/零字节输出文件/目录不对失败，合法空档案仍按完整性和输出合同处理；null/signal/nonzero/warning失败；已有输出保内容，EXCL发布前竞争不覆盖，工具缺失不mkdir；failed partial准确反馈/仅自有temp清理；所有结果含最终实际路径且无秘密。
- 执行中切到B不改B，当前页面已准入t/compress/x由pageWrites等待；卸载后main服务drain仍阻止过早退出，drain后不新准入工具，API和快照等待仍保；prepare后不新开工具，UI阶段不阻塞退出；压缩失败不会变成页面保存失败/触发整页重存。所有路径资源原始ResourceField/StorageBinding及原持久化API调用断言保持。
- 新四locale keys一致，中文/英文长路径不溢出；密码组件 label、type=password、Enter/Tab/Escape/关闭/焦点恢复实际交互，onUnmount pending settled。

### 6.3 适用既有回归（执行清单由 Terra 核当前变化）

新三 spec、修改的完整 `src/tests/desktop-rebuild/main-service-quit-wait.spec.ts`，以及下列已实际枚举存在的文件（后列路径相对 APP/src/tests）：`desktop-rebuild/resource-context-menu-runtime-contract.spec.ts`、`round23-resource-library-actions.spec.ts`、`desktop-rebuild/all-resource-context-menu-owner.spec.ts`、`desktop-rebuild/all-resource-context-menu-favorite.spec.ts`、`generic-resource-folder-guard.spec.ts`、`storage-guard.spec.ts`、`storage-guard-coordinator-integration.spec.ts`、`round5b-fix2-security.spec.ts`、`round5b-fix5-role-auth.spec.ts`、`round5b-fix6-pet-preload.spec.ts`、`archive-protocol-portability.spec.ts`、`desktop-rebuild/archive-settings-exit-owner.spec.ts`、`desktop-rebuild/settings-archive-exit-handoff.spec.ts`（证默认 read 行为与退出流程未回归）。不把改动前已有246pass升级为本批业务完成。

所有writer停写且 APP/N 同叶审阅后，Terra 用现 N node/Vitest 入口串行执行必要定向、一遍全局tsc；通过后一次 APP renderer Build。不得用 npm pretest、安装/重建 native、无变化反复重跑取绿。main负责源码审阅和范围裁定，Terra负责实际运行/视觉；工程作者不自称独立验收。

### 6.4 独占 owned 实机闭环

main明确 owned 根/运行owner后 Terra 创建新的合成 profile/fixture，先确认不存在，不复用/清理历史根，不打开真实 SaveData/Backups。不安装外部应用来代替缺能力。工具探测记录实际工具路径/版本及能力；能用哪一provider就只声称该provider实测。

1. 通过真实添加建立一份原创短 TXT、一份简单本地目录（两级与另一相邻无关marker），必要时以 Other/Novel/Game目录及一个媒体容器为资源。真实卡片右键压缩文件与目录，核最终源/确认/输出，并实际解包确认文件内容一致且相邻marker不在包内，不用 hashes 代替观察。
2. 对真实新生成ZIP，从公开 extract与extract-here各完成一次到不同新目录；实际查看目录树/原创内容一致。再点同一已有目标，明确冲突，既有marker/内容保持；选择器取消与最终取消均无新包/目录。
3. 合成加密ZIP或7Z：默认无文件密码本时取消不创建passwords.txt；手动错误→留框→正确→一次解压；另在该owned profile通过既有设置界面存一条合成密码，自动t命中后正确x。不得读取真实密码本、不把加密创建工具行为当本应用已提供加密压缩功能。
4. 真实A任务等待中选择B/切scope/关闭密码框后重开，核目标和反馈所有者；用受控spec承担不可安全GUI注入的信号/权限/晚到进程反例，清楚标等级。至少窄窗/200%下长路径与密码 footer可达，主主题B dark的焦点/取消实证，其余主题继承只按实际覆盖记。
5. 在完整owned sandbox的相邻marker旁验证含越界路径/链接的合成包不会越出输出；任何unsafe结果保首证并暂停该格式，不打开真实路径。RAR/CBR/7Z 的实际格式/密码/工具分支没跑就 NOT VERIFIED，不以ZIP通过外推。
6. 退出要等实际工具关闭；只清本次已确认owner进程/准确临时文件，不按名称杀进程、不删历史根。保新profile与失败partial证据。日志/JSON不含密码或image data，GUI截图沿现inline规约。

完整收口分别列：源码已接、受控通过、实际provider/格式与公开动作通过、明确不适用、失败、NOT VERIFIED。仅菜单可见、mock转发、退出0或产物存在均不能代表完成。网站图标、reader R、全应用Search/Recent/Favorites/Home消费者、引擎执行及最终交付包都不属于本批。

## 7. 交付与停写

本轮只有上述源码核查和可实施合同；没有红/绿测试、没有业务运行或视觉验收。生产11叶/测试4叶为**提议白名单**，不是当前写权。密码工具非交互细节、格式能力、输出布局及越界样本仍须受控/实际验证；不把本设计中的要求写成已发生事实。

报告：`P/deepseek-tasks/results/archive-action-design-20261028.md`。
错误：`P/deepseek-tasks/results/archive-action-design-20261028-errors.md`。
唯一回执：`P/deepseek-tasks/results/task-completions/archive_action_design-archive-action-design-20261028-r1.md`。
交付后 stopWrites=true；不改 CURRENT/INDEX/queue/shared ledger，不再发派任务或轮询。
