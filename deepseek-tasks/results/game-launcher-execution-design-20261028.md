# 游戏启动执行合同：首批 KRKRZ / ONS Yuri 纵向接线

2026-10-28；owner /root/game_launcher_execution_design；parent 01a16425-eb5d-7801-a4df-5d155ae7e774。这是限定专题设计与源码核查，不是实施、测试或游戏六项验收。只向 main 交合同，工程 Luna max，测试/真实视觉 Terra 6.1 max。

## 1. 裁定与首批成果

先交付一个完整小批：用户能从“添加游戏”选择没有原 EXE 的 KRKR 项目文件或 ONS 脚本，保存记录；在游戏详情明确选择入口和已配置的适配工具，保存重载后用普通“启动”实际调用 KRKRZ 1.4.0r2 或 ONScripter Yuri 0.7.6，正确处理 argv、启动目录、失败、已启动解释器的运行与退出统计。不是只交 schema 或让保存成功冒充支持。

直接 EXE、未配置 LNK、Flash 的现有执行路径保留。首批不引入通用启动器、native helper、Windows Job 或新的进程平台。自定义启动器与 per-game locale 仍是原完整目标，按第 8 节有限依赖续做；本批通过不关闭它们或游戏六项。

右键管理面向所有资源；本设计不将公共菜单改成仅游戏，也不更改公共菜单结构、编辑/删除/文件夹等公共动作。游戏的普通启动入口继续复用现有 action handler。

## 2. 当前证据与官方适配边界

已读 CURRENT 最新覆盖、MASTER 游戏六项、WORKFLOW、INDEX、gap inventory、2026-10-07 官方语义主审以及本批实际相关源和限定 Git diff。现普通 handler 对有效 locale/tool 明确拒绝，preload 本身已将非空第三参原样透传，缺口在 handler 与 main，不需要为新参数重写 preload。

现工具 V1 只有 id/label/kind/executablePath，不能识别程序真实版本；现游戏 V1 tool 配置没有项目入口。direct 的 extraArgs/workingDirectory 足够继续使用；两引擎必须扩展入口与显式 adapter。现 game.ts 的资源文件选择器只有 exe/bat/ps1/lnk，须补显式项目文件选择；不能要求用户伪造 EXE。

官方依据（2026-10-28 实时核源；源码推导不等于本机二进制验收）：

- [KRKRZ 1.4.0r2 SysInitImpl.cpp](https://github.com/krkrz/krkrz/blob/1.4.0r2/base/win32/SysInitImpl.cpp)：系统选项允许时以非 option 参数选择目录/档案；双短横线停止项目选择，之后的参数映射为项目脚本的 argN；引擎还会设置自身项目目录。首批将入口放在停止符之前，不靠 cwd 猜项目。适配声明只覆盖选定官方版本。
- [ONS Yuri v0.7.6 onscripter_main.cpp](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/onscripter_main.cpp)：--root/-r 设置档案根；额外位置参数进入帮助；各选项有明确 arity。CLI 解析之后还从入口根读取 ons_args 并再次解析，最多 16 个空白 token，可覆盖 CLI。不能套用其他 ONS fork 的 CLI，也不能漏掉这次覆盖。
- [ONS Yuri v0.7.6 ScriptHandler.cpp](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/ScriptHandler.cpp)：脚本根查找 0.txt、00.txt、nscr_sec.dat、nscript.___、nscript.dat、onscript.nt2、onscript.nt3。资源记录可选实际脚本文件作锚点；引擎接收的仍是根目录。
- [LEProc Program.cs](https://github.com/xupefei/Locale-Emulator/blob/master/LEProc/Program.cs)：默认路径与 -run/-runas 语义不同；profile.Parameter 可替代 CLI 参数，目标 child cwd 固定为目标目录。现 locale V1 的 custom cwd 不能据 wrapper cwd 宣称已经满足。
- [LEProc LoaderWrapper.cs](https://github.com/xupefei/Locale-Emulator/blob/master/LEProc/LoaderWrapper.cs)：普通成功路径会等待目标 process handle；Program 的提权/失败转交另有分支。所以“LEProc 总是启动即退”也不准确，但任意 wrapper PID 依然不是 child 身份证明。

main 提供的官方下载资产事实：KRKRZ krkrz_20171225r2.7z 内为 tvpwin32.exe/tvpwin64.exe 与 plugin/plugin64，不是 krkrz.exe；ONS 为 onsyuri_v0.7.6_x64_win.exe。资产在 P/.grm-workspaces/game-engine-downloads-20261028，仅下载、未由本任务解压/运行。下载校验由 main 持有，不在本设计重复。

## 3. 配置与兼容合同

### 工具 registry

保留且继续严格读取 GameLaunchToolsV1；新增 GameLaunchToolsV2（根 version=2），profile 仍有原四字段，加 adapterId 字段。首批值为 null、krkrz-1.4.0r2、onsyuri-0.7.6。kind=krkr 只可配 KRKRZ adapter，kind=ons 只可配 ONS Yuri adapter，custom 首批保持 null。id 稳定，不因改标签、选 adapter 或重选 executable 而重建。

不能凭 kind 自动补 adapter；不能凭 exe 名称或 PE 版本自动认证。旧 V1 registry 原样有效，列表显示“尚未指定适配方式”，原名称/类型/路径完整保留。进入编辑时以 null 草稿展示；用户显式选适配方式并保存，才将整个候选 registry 转成 V2，其余未编辑旧 profile 原四字段逐值保留，adapterId=null。取消、失败、关闭与重载不写迁移；正常读取也不自动改盘上版本。新 V2 保存后，旧 reader 不兼容的事实须按配置版本处理，不能谎称降级版本仍能运行。

全局设置只负责程序与 adapter，用户可选现有 exe，不能强制使用项目下载缓存，也不自动下载、安装或捆绑解释器。改变类型时只有明确相容 adapter 可保留，不把旧 adapter 静默映射给新 kind。

### 单游戏配置

保留 null 与全部 V1 direct/locale/tool 的合法读写，不重置已存无效原件。新增 ToolGameLaunchConfigV2：version=2、mode=tool、toolId、entry、extraArgs、workingDirectory。entry 为严格自有数据对象，字段仅 kind 与 relativePath；kind=directory 或 xp3。relativePath 非空、无 NUL、不是盘符/UNC/绝对路径，相对资源锚点父目录；点号表示用户明确确认的锚点父目录。同卷正常的父目录段允许，由路径库解析，不按 shell 解释。

两引擎的所有新工具配置保存 V2；V1 tool 保持原值并在详情提示“请选择游戏入口”，只有用户保存后升级。模式选项继续显示 direct/locale/tool；不能删除可保存模式来消除执行缺口。新建或从 direct 切至 tool 时入口是未确认草稿，不能自动保存点号。更换 adapter 后，原入口不相容时提示用户重选，取消不丢旧配置。

入口由用户明确选择目录或 XP3。选择器复用现 selectFolder/selectFileWithExtensions，无 preload 新 API；异步回选必须受 game identity、编辑 generation、visible 与 saving 状态保护，换游戏/关闭/卸载后不写旧草稿。选择的路径必须与锚点处于同一存储卷，保存相对路径；跨卷明确提示该首批入口需与游戏锚点同卷，用户可把真实项目文件设为该记录路径。首批不支持一个游戏跨多个独立资产卷；它不是取消自定义启动器的后续能力。

运行时入口基准只用本次 StorageBinding/availability guard 给出的 resolvedPath 的父目录；不得用盘上 canonical 字符串的旧盘符代替。relativePath 不回写成运行时绝对路径。这样同卷入口随原绑定重映射，缺盘仍走既有守卫。显式 custom cwd 仍为原绝对路径，失效则报错，不隐式绑定或替换。

### 没有游戏 EXE 的添加入口

game.ts 的 FormField_SelectFile 增加“KRKR 项目文件” tjs/xp3、“ONS 脚本文件” txt/dat/___/nt2/nt3 两组，保原 exe/bat/ps1/lnk。提示选择 startup.tjs/data.xp3 或 0.txt 等真实文件，之后在详情设置入口；不新增“伪 EXE”、空文件或第二套导入器。

不要给 Game.acceptedExtensions 增加泛 txt/dat/tjs：自动识别会与小说等类型冲突。本批只扩显式“添加游戏/编辑游戏”的文件选择与提示。新脚本锚点未完成 tool 配置时，普通启动返回 GAME_LAUNCH_CONFIGURATION_REQUIRED，提示进入游戏详情；不得把 txt/dat/tjs/xp3 直接交给 OS spawn，也不自动转成另一资源类型。现有普通直接路径行为不因此泛化。

## 4. 两 adapter 的实际 command / argv / cwd

main 以当前保存的 settings 加 config 生成一次计划，读取并验证选中 toolId 的 profile、显式 adapter 与 executablePath；不信 renderer 传入的工具路径。resourcePath 是记录/可用性/当前统计的锚点，entry 才是引擎内容入口。引擎字段 engine 只作元数据，绝不参与自动路由。

| 项 | KRKRZ 1.4.0r2 | ONS Yuri 0.7.6 |
| --- | --- | --- |
| command | 用户选定 tvpwin32.exe 或 tvpwin64.exe 的绝对可执行文件路径 | 用户选定 onsyuri v0.7.6 Windows exe 的绝对路径 |
| entry | 存在的目录或存在的 .xp3 文件；不把 Game.exe 自动当 XP3 | 存在的目录，内含该版本识别的脚本之一；不把 .nsa 档案或 Game.exe 当 root |
| argv | [entryAbsolute, 双短横线, ...extraArgs] | [--root, entryAbsolute, ...extraArgs] |
| extraArgs 意义 | 每项为项目脚本参数；停止符后引擎映射 argN，不是任意引擎选项 | 引擎选项及其独立值；按官方 parseOption 校 arity，额外 root/help/version 与未知 option 不进入启动 |
| resource cwd | directory 入口自身；XP3 的父目录 | 入口目录 |
| custom cwd | 验证后的用户绝对目录，作为 OS 初始 cwd | 同左；--root 仍是内容根，不用 cwd 替代 |
| 跟踪 owner | spawn 得到的解释器 PID | spawn 得到的解释器 PID |

两者均 spawn(command, argv, {shell:false, cwd, detached:true, stdio:ignore, env:既有继承})，不拼 shell，不手工给 argv 加引号，不使用 windowsVerbatimArguments。KRKR argv 中停止符是字面 --；empty、空格、引号、反斜线、中文、$HOME、&& 等都保留为独立脚本参数。引擎可能改变自身项目/虚拟工作目录；UI 使用“启动工作目录”，不承诺 OS cwd 能覆盖引擎内部目录逻辑。

ONS 首批允许零值项：--debug:1、--enc:sjis、--enc:gbk、--enc:utf8、--window、--fullscreen、--fullscreen2、--no-video、--no-vsync、--cdaudio、--force-button-shortcut、--enable-wheeldown-advance、--disable-rescale、--render-font-outline、--edit、--fontcache。允许一值项：-f/--font、--save-dir、--width、--height、--sharpness、--cdnumber、--registry、--dll、--key-exe。值保留原字符串；缺值或将另一个已识别 option 当值时拒绝。数值项需为对应合法有限数值，width/height 为正整数。-r/--root 由入口生成，用户额外提供时精确报入口冲突；-h/--help/-v/--version 是非启动动作，拒绝误记启动。裸位置参数、未知项与空 option 报参数位置，不能让引擎只开帮助而登记成功。以后增加其他 fork 必须另有 adapter，不扩这个 enum 的语义。

ONS ons_args 保持原文件，不修改/删除/生成替代文件。若存在，主进程只在本次用户启动时有界读取这一明确入口文件，按该版本空白分词、首 16 个 token 的语义预检，禁止 root/help/version 覆盖或 malformed arity；参数值含空白不能假装它支持引号解析。合法本地选项由引擎正常读取，UI/启动反馈说明“入口 ons_args 的选项优先”。若文件过大/不能完整有界解析/不可读，精确报 GAME_ENGINE_LOCAL_OPTIONS_INVALID；不猜有效选项、不静默忽略。实现可设置清楚的 64 KiB 读取上限，超限提示由外部工具配置处理，不能读无限内容。要检测源文件在计划生成到 spawn 前发生变化的明显 size/mtime 变化并重新拒绝本次，不修改外部文件；最终引擎对外部文件的运行时读取不是不可变快照，不能宣称完全消灭并发外部修改。

所有 mode=tool 的 spawn 前检查：锚点/工具/入口/启动 cwd 的类型、存在性与可访问性；工具绝对路径且普通文件，directory 入口为目录，xp3 入口为 .xp3 普通文件，cwd 为目录；捕获 fs 权限/离线错误。不得把缺工具、缺 entry、无 adapter、cwd 非目录变成 direct fallback。新增加的检查不趁机改写旧 direct/LNK/Flash 合同。

精确失败至少区分 GAME_LAUNCH_TOOL_NOT_FOUND、GAME_LAUNCH_TOOL_ADAPTER_REQUIRED、GAME_LAUNCH_TOOL_ADAPTER_MISMATCH、GAME_LAUNCH_ENTRY_REQUIRED、GAME_LAUNCH_ENTRY_NOT_FOUND、GAME_LAUNCH_ENTRY_INVALID、INVALID_GAME_LAUNCH_WORKING_DIRECTORY、GAME_LAUNCH_ARGUMENTS_INVALID、GAME_ENGINE_LOCAL_OPTIONS_INVALID、GAME_ENGINE_ENTRY_CONFLICT。错误提示给用户可修位置，参数/路径不当 shell 执行。旧 locale 未接通状态仍如实记录，不能在首批汇报中并入成功项。

## 5. ACK、运行与统计的首批证据边界

复用当前合法 PID + spawn 确认 + ACK 前未 exit/error + owner Map 仍一致的门槛。engine command 分支复用同一 pending/path gate，不开第二个绕过闸门的 IPC；配置无效/工具不存在/entry 不可用/早退/异步 error 均不增加 playCount/visitedSessions，不登记 running。

此批 owner 是实际运行游戏脚本的解释器，不是把游戏交给别的 exe 的 wrapper。ACK 文案为“游戏引擎已启动”，没有内容加载完成协议时不宣称“游戏内容已加载成功”。ACK 后登记一次启动、最近时间与当前解释器会话；退出仍沿现有一次消费门槛、秒单位、统计保存失败提示。main 的 Map 保存原 resource anchor 供既有退出匹配，actualExecutablePath 保存工具路径；不能用工具 exe 路径冒充资源身份，否则多个游戏都会混到同一解释器记录。

首批统计验收限定单选中资源、同 literal 锚点闸门、正常/失败/重复事件与原有 direct 对照。现 GRV 仍按 executablePath 找 resource，store 仍主要按 PID 一次消费，renderer 计时与 backend 起点也不同；这不足以关闭同路径双记录、PID 重用、切页遗漏与 wrapper-child。首批不得声称整个游戏生命周期已完成。第 8 节 B2 以 resourceId/sessionId 消除此边界；不把入口接通延期到一个无限进程平台。

## 6. B1 精确工程白名单

APP = C:/Users/34036/Desktop/codex/GreenResourcesManager/.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager。仅以下 APP 叶；N 或旧 P/green-resources-manager 不在本设计写权内。需要 Node 验证副本同步时由 main 在停写后另授相同叶的有界同步。

生产 10 叶：

1. APP/src/types/gameLaunchConfig.ts：保 V1，加 Tool V2/entry 联合。
2. APP/src/utils/gameLaunchConfig.ts：V1/V2 严格 detached 验证，不取 accessor、不丢未知版本原件。
3. APP/src/types/gameLaunchTools.ts：保 V1，加 V2/profile adapter 与公共联合类型。
4. APP/src/utils/gameLaunchTools.ts：双版本读取、显式候选迁移与 kind-adapter 相容验证。
5. APP/src/components/GameLaunchConfigEditor.vue：入口草稿/选择/参数说明/所有本地 copy 语言/owner 取消边界。
6. APP/src/components/settings/GameLaunchToolsSettings.vue：adapter 选择、旧 profile 未指定态、V2 候选保存与原退出合同。
7. APP/src/configs/resources/game.ts：仅显式 resourcePath 文件 filters/提示、必要 schema 类型接线；不改自动 acceptedExtensions、统计单位或菜单。
8. APP/src/utils/ResourceActionHandlers.ts：普通 launch 分发已支持的 tool V2、脚本锚点缺配置提示、失败码与“引擎已启动”反馈；direct/显式 locale 旧逻辑保。
9. APP/src/global.d.ts：launchGame config 参数扩为被支持的 GameLaunchConfig；可选 adapter/launchKind 返回信息，保 WPE 既有 dirty。
10. APP/electron/services/game-process.js：限定 config/registry/entry/ONS options 验证、两 adapter 计划与实际 spawn 分支，共享原 ACK/闸门/结束合同；保全部 LNK 字面解析 dirty。

不需要改 preload：它已透传第三参；其 WPE dirty 保。SaveManager、SettingsView、GameSettings、ResourceLibraryContextContent、GRV 采用 validator 返回联合与既有动态透传，首批不授这些生产叶。工程若发现类型或实际 save/load 必须改它们，先报准确阻点和 hunk 给 main 追加裁定，不能自己扩叶或只用 any 蒙混。

既有测试可改 9 叶，仅新增协议/迁移/输入/断言及必要 fixture，不减旧用例、不改旧预期来刷绿：

- APP/src/tests/game-launch-config-model.spec.ts
- APP/src/tests/game-launch-config-editor.spec.ts
- APP/src/tests/game-launch-config-context-integration.spec.ts
- APP/src/tests/game-launch-config-page-persistence.spec.ts
- APP/src/tests/game-launch-tools-settings.spec.ts
- APP/src/tests/game-launch-tools-ui-persistence.spec.ts
- APP/src/tests/game-launch-tools-trusted-read.spec.ts
- APP/src/tests/game-launch-invalid-config-handler.spec.ts
- APP/src/tests/resource-metadata-form.spec.ts

新增 2 个 spec：APP/src/tests/game-launch-engine-tools-execution.spec.ts（真实 game-process registered callbacks + 封闭 VM/child/fs/settings）；APP/src/tests/game-launch-engine-add-flow.spec.ts（真实添加游戏表单/元数据与 Game 模型的无 EXE 正常控制，不靠伪造 ResourceField 数据绕过真实入口）。

新增仅供 Terra 后续运行的自有测试内容 2 叶：APP/src/tests/fixtures/game-engine-runtime/krkrz/startup.tjs；APP/src/tests/fixtures/game-engine-runtime/onsyuri/0.txt。Luna 按官方脚本语义写最小合法窗口/唯一可见 token/明确关闭入口，零外部个人素材或下载，worker 不运行解释器。真实 QA root 的复制与引擎展开由 Terra 在自己的明确验收授权内完成；不能让生产读取 src/tests 路径，也不把这些 fixture 加入应用打包。

任务私 report/errors 与唯一 receipt 按 main 正式激活时分配；本设计不为后续工程指定虚假 taskId。main 先确认 game-process/global.d.ts 的唯一 writer 安全停写，再交一个 Luna writer。禁止整文件覆盖既有 dirty。所有工作只属于 B1，不包含 shared、native、依赖、包配置、真实数据、公共右键、安装或外部工具执行。

## 7. B1 独立验收合同

Terra 先实际审差异与文件归属，按当前依赖环境直接运行既有 Vitest/tsc，禁止 npm pretest/native 重建。新增 fixtures、source wired、受控 spawn 与官方二进制实机须分栏报告。

受控最小闭环：

1. V1 direct/locale/tool、registry V1 与 null 的正常重载不改内容；V1 旧 profile 不自动得到 adapter；升级 V2 时其他 id/label/kind/path 不丢，取消/false/reject/换 owner/迟到 picker 无副作用；未知版本/accessor/sparse args fail closed。
2. 无 exe 的实际添加入口：KRKR startup.tjs/XP3 与 ONS 0.txt 文件被显式 Game 表单接受，保存/重载仍是 Game；其他页面的 txt 自动类型未变。未配工具时普通启动给明确配置提示，零 spawn/统计。
3. KRKR directory 与 XP3 两计划、ONS directory 计划的 command/逐项 argv/cwd 精确一致；resource cwd/custom cwd 各正向；binding 已解析到新盘符时 relative entry 跟随且 canonical/model 不被写回。工具路径只取 main 当前 settings，renderer 伪工具路径无效。
4. 中文/空格/引号/反斜线/空参数/字面 metachar 的边界分模式验证：KRKR 原样数组，ONS 只对合法 option/value 语义接受；不存在 shell 解析。missing adapter/tool/entry/script/cwd、错类型/相对 cwd、不可访问目录、ONS reserved root/help/缺值/未知选项均零 spawn/统计。
5. ons_args 不存在、合法选项覆盖、入口冲突、help、缺值、超过实际 16 token 后忽略部分、不可读/超读取上限及读后明显变化；原文件不改。不能只测无 ons_args 正常路径。
6. 真实 callback 路径的异步 error、无 PID、ACK 前 exit、ACK 前同路径双点击、ACK 后重复点击、失败释放后重开、不同游戏可并行、正常 exit/重复 exit 与一次统计；原 direct-config、shortcut、start-confirmation、owned-termination、duplicate、statistics suites 作为对照保持。

首次运行组合至少覆盖上述 11 个本批 spec，加 gap inventory 所列 direct execution/boundary、shortcut literal/arguments、ack/start-confirmation、owned termination、duplicate 与 statistics/save boundary。执行后才填写数量，不预填全绿；types 与一次 renderer Build 在正确停写边界执行，失败保首证。旧 suite 若因本批新语义需改 harness 而不在白名单，交 main 一次准确补充，不删用例。

真实 Windows 关闭条件：用 main 已下载的指定官方解释器，仅 owned QA 内容/设置根，从真实“添加游戏→详情配置→保存→重载→普通启动”分别打开 KRKR 与 ONS 的唯一 fixture token，展示实际工具路径、entry、参数与窗口；至少一次中文空格目录、custom cwd、取消后重进、缺工具/缺脚本失败不增统计、重复点击与真实退出后秒数/次数持久化。KRKR 两架构先选本机可运行的一个，不把单架构证据升级为双架构兼容。ONS 所需字体等必须是许可证清楚的已批准本地测试资源或独立官方依赖，不碰用户游戏/SaveData；若缺合法 fixture 依赖，记录精确 runtime blocker，受控通过不升级实机通过。真实 XP3 只有存在自有合法 fixture 才可称实机覆盖，directory 通过不能代替 XP3。

解释器内容不兼容、错误对话框、进程提前退出都保首失败，不改 adapter 名称假称兼容全 KRKR/ONS 游戏。GUI 与重门禁仍由唯一 Terra owner 串行；Luna 零 GUI/外部引擎运行。

## 8. 其余有限批次顺序（仍是原目标）

B2：resource/session 生命周期闭环，先于将任意 wrapper 当游戏计时。最小数据为 main 生成 sessionId、请求 resourceId、启动 ACK/status/结束全携带同一身份；renderer/store 按 resourceId+sessionId 一次消费，不用 path 首个命中/PID 重用作身份，使用同一已确认区间的秒数。ACK 后退出但 renderer 尚未登记的结果要可回收（短缓冲/确认握手二选一在该批固定），切页/卸载不能丢结束入账；旧 IPC/直接路径有明确兼容层。预计叶为 game-process.js、preload.js、global.d.ts、ResourceActionHandlers.ts、game-running.ts、GRV 的启动/结束/终止/时长相关块及专属会话测试；公共菜单本体不改。完成后对 B1 两引擎追加双记录/迟到/切页实证，才收更强统计结论。

B3：自定义工具实际执行。工具 registry 新版本/执行子结构增加逐项参数模板：每项是 literal 或 entryFile/entryDirectory/resourceFile 这样的枚举 token，extraArgs 作为独立数组插入一次；不做任意字符串插值、shell 或 eval。单游戏 entry 增 file 类型；profile 明确“这个进程就是游戏”或“启动目标子进程”，后者要求明确 expected executable 与来源归属确认。command/cwd 精确预览、模板保存重载、缺 token/重复插入/无匹配子进程/launcher 先退出均有测试。没有可靠 child 证据时显示“已交给启动器，游戏运行尚未确认”，不给游戏时长，也不把它装成运行完成。该 unknown 态是异常反馈，不能作为完整 custom-child 功能的关闭条件。

B4：per-game locale 与显式转区 override 汇到同一计划入口。普通 mode=locale 消费单游戏 extraArgs/workingDirectory，显式“转区”覆写 mode 但保目标参数和资源身份，缺工具不回 direct。LEProc 原版只能承诺其真实 cwd/profile 优先级；要满足已保存 custom child cwd 和精确参数，不允许只改 wrapper cwd。该批必须在两个具体方案中选定一个并实证：兼容原 LEProc profile 语义并明确引擎限制/配置冲突，或使用明确支持 cwd/argv/PID 回执的专用 locale adapter。不能静默忽略字段、抄注释加 -run 或悄悄改用户 .le.config。LNK 先沿现字面解析取得真实 EXE/args，shortcut args 在 extraArgs 前，custom cwd 具有明确优先级；无配置 LNK 原行为继续保。Flash 仍走专门路径。

B3/B4 共用的 child 归属需求须在 B2 后单独小专题固定实现，不阻塞 B1。Windows Job helper 只是候选：理论上 suspended root→归入 session job→resume 可避免短 wrapper 扫描竞态；[Microsoft Job 文档](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)说明默认子进程继承以及 breakaway/嵌套限制。现项目未证明可用的封闭 API/工具链，本设计不授权新 helper、编译/安装或承诺解决提权。也不能用 WMI PPID 单次快照/同名窗口/猜 PID 冒充可靠归属。若采用候选，要另给精确实现叶、无 kill-on-close 的应用退出行为、资源释放、权限失败和独立 child 真实反例，限定只服务此游戏 session，不扩通用平台。

完成判定保持有限：B1 两官方解释器纵向链；B2 资源会话与统计；B3 自定义模板/实际调用和被证明的 wrapper-child；B4 locale 字段/override/真实工具/child 合同；最后 Terra 组合 direct/LNK/Flash、两引擎/custom/locale 与所有资源右键业务动作，main 整合为游戏六项/公共菜单各自 verdict。任何一批局部绿都不抹去后续项。

## 9. 本任务实际运行与停写

仅有界读取项目文档/实际源/Git status-diff 和官方公开源码，无 production/tests/tools 修改；无 GUI、测试、tsc、Build、Electron、native 加载、外部解释器、安装/解压、真实 SaveData 或数据库访问。没有创建新 agent/聊天、监控或心跳。内存检索仅快速查到无本专题相关条目，未将旧 memory 当当前证据。

本报告与 errors、唯一 receipt 写毕即 stopWrites。main 审后才产生 B1 正式实施权；报告不是自动激活或项目整体审计。
