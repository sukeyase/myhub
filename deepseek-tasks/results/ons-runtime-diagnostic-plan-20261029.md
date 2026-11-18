# ONS Yuri 0.7.6：后续两步诊断设计

2026-10-29；owner/actualTaskId：`/root/ons_runtime_diagnostic_plan`；parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`。仅源码与既有证据审阅；本任务没有执行引擎、GUI、门禁或新工具，没有改动 production/tests/QA。结论为 **DESIGN_ONLY / runtime cause NOT DETERMINED**。

## 1. 先纠正证据层级

- 既有 app.log:534–535、801–802 只显示官方 exe、cwd 和 PID 4384/30308。当前 `electron/services/game-process.js:1329` 在窗口等待和确认之前打印“游戏已启动，进程ID”；真正 `acknowledged=true` 在 1374，成功返回在 1377–1382。现有材料没有捕获这两次 IPC `success:true`，所以应写“获得 spawn PID；正式 ACK 未证”，不能仅凭该日志行写“两次应用 ACK”。
- exit listener 在 1274 已登记，但 1278 在 `!acknowledged` 时直接返回；该分支先设 `processExited=true` 并移除登记，再静默退出。因此“无 exit 日志”不能证明没有发生 exit event；它完全兼容引擎在 1 秒确认等待内退出、调用随后返回启动失败的情形。现有日志也不能证明这个具体时序已经发生。
- tool-v2 在 1119–1125 用 `shell:false / detached:true / stdio:'ignore'` 启动；engine 参数在 716 为 `['--root', entryPath, ...extraArgs]`。监听器安装前没有新的 await；不能凭短命进程推断监听器必然漏装。`unref()` 不等于删除 exit listener。未捕获的 stderr 与确认前被抑制的 exit 日志是两种不同缺口。
- 独立日志全文只有 `[diagnostic] exitCode=0`，无 PID、Process handle、等待结果或输出。旧报告说明这是 PowerShell 的 LASTEXITCODE；无法据它确认等待了该 GUI 子进程或该码来自本次引擎，更不能证明脚本执行成功。
- APP fixture 与 owned ONS-r2 当前均为修正后的 56-byte 脚本：`*define / game / *start / "GRM_ONS_YURI_B1_FIXTURE" / click / end`。本轮只读确认 ONS-r2 目录当前仅有 0.txt，没有 ons_args、stdout.txt、stderr.txt。系统字体元数据仍为 `C:\Windows\Fonts\msyh.ttc`，19,704,352 bytes。未读取/复制字体内容。

依据：CURRENT 最新覆盖、MASTER:296 游戏范围、DEVELOPMENT-WORKFLOW 当前分工；ons-fixture-diagnosis-20261028-report.md（含 R2）；terra-menu-r4-runtime-20261028-runtime-report.md/errors；ons-r2-diagnostic.log；两次应用日志；APP 当前源码与相关 Git diff。已有 dirty 均保留。PROMPT-INDEX 历史入口不另授运行权。

## 2. 官方 v0.7.6 的实际阶段与路径

下列行号以本轮直接读取官方 tag raw 文本为准；网页提取显示会压缩空行。没有读取 latest/master 来替代指定版本。

| 阶段 | 已核源码事实 | 对当前判断的意义 |
| --- | --- | --- |
| main/CLI | `onscripter_main.cpp:353` 的 parseOption 消费 --root、--font 的下一个 argv；538–564 先解析 CLI，再读 root 下 ons_args 并二次解析；573–581 顺序为 openScript → init → executeLabel → exit(0)。未识别的非选项可进入 help 的 exit(0)。 | 即使本次真实 exitCode=0，也可来自帮助/脚本正常结束，不能单独证 token。当前目录没有 ons_args，暂未发现第二轮参数覆盖。 |
| Windows 参数入口 | 发布 workflow 调用 cross_mingw64；其默认 MinSizeRel。Windows CMake 配置链接 SDL2main、定义 USE_FILELOG，release 为 Windows subsystem。源码 fetch 配置写 SDL2 2.26.3；该 SDL Windows main 用 GetCommandLineW → CommandLineToArgvW → 每 token 转 UTF-8 → SDL_main。 | 空格必须按单 token 传递；不能用手拼、未转义的参数串。workflow 使用第三方缓存，未反汇编所选 exe，不能把声明的 SDL 版本当成已验证的二进制依赖清单。 |
| root 与引擎日志 | `ONScripter.cpp:430–446` 的 setArchivePath 在路径后补分隔符，并将 g_stdoutpath/g_stderrpath 指向该 root 的 stdout.txt/stderr.txt；setSaveDir 可再次改变它们。`Utils.h:56–123` 的 USE_FILELOG 分支用普通 fopen 创建/追加文件，同时也向 stdout/stderr 输出。 | 当前无 --save-dir，应在 root 检查引擎文件日志，不能只查 exe 目录或只查捕获管道。首次 printInfo/printError 分别以 w 打开，会覆盖同名文件；两次诊断间必须先完整保全首输出。 |
| 脚本打开 | `ScriptHandler.cpp:153–165` 拼 root+文件名并用 `::fopen`；991–1024 首查 0.txt 等候选，全部失败时报错并返回 -1。 | SDL 参数通常是 UTF-8，而这里仍是 narrow CRT 文件名接口，存在中文绝对 root 的编码边界。源代码支持该假说，但尚无本机失败码/输出，不能定因为中文路径。无窗口也可能是 init 之前就 openScript 失败。 |
| window/default | `ONScripter.cpp:373–375` 默认 fullscreen=false；init:536–539 先 initSDL/openAudio；initSDL:226 起创建 SHOWN 窗口，失败直接 exit(-1)。resetSentenceFont:815–836 已给字体尺寸、坐标、字距及整屏文本区域，背景 reset 为 black。 | 当前 fixture 不因缺 setwindow 就必然没有窗口或文字；没有源码依据先添 --window 或整套 setwindow/背景命令。旧 owned root 当前未见 envdata，仍不泛化任意历史游戏。 |
| text/click/end | `ScriptHandler.cpp:182–255` 把行首引号判为 text；`ONScripter.cpp:1121–1123` 转 textCommand；`ONScripter_text.cpp:680–765` 进入文本显示并处理文本。`ONScripter_command.cpp:2654` 的 game 离开 define；3232–3246 的 click 清除普通 skip，设置等待输入并 waitEvent(-1)；2880–2885 的 end 才 exit(0)。 | 修正版具备显示 token 后停在 click 的源码依据；在未输入且到达 click 的条件下，应保持运行。没有必要先换新原创 fixture。源码可证明语义，不能证明本次二进制已到达该阶段。 |
| 字体实际路径 | `ONScripter.cpp:415–418` 保存 --font 原值，567–570 原样复制为 font_file；没有拼在 root 下。680–682 调 openFont 失败返回 -1。`FontInfo.cpp:112–146` 在 Windows 走 SDL_RWFromFile(传入路径)，再交 TTF_OpenFontRW。声明的 SDL_ttf 2.20.2 将其转 TTF_OpenFontIndexRW(index=0)，最终 FT_Open_Face。 | 此配置试读的是绝对 `C:\Windows\Fonts\msyh.ttc`，不是 root/default.ttf。无 .ttc 特判不等于 TTC 被拒绝；FreeType face 0 路径存在。该具体发行 exe 是否成功打开该 TTC、实际 face/字形是否成功仍 NOT VERIFIED；先换字体没有当前证据依据。 |

官方原始依据：

- [v0.7.6 main](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/onscripter_main.cpp)、[ONScripter](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/ONScripter.cpp)、[ScriptHandler](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/ScriptHandler.cpp)。
- [textCommand](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/ONScripter_text.cpp)、[game/click/end](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/ONScripter_command.cpp)、[FontInfo](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/FontInfo.cpp)、[Utils 日志](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/Utils.h)。
- [Windows 发布 workflow](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/.github/workflows/build_win.yml)、[CMake Windows 配置](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/CMakeLists.txt)、[cross_mingw64](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/script/cross_mingw64.sh)、[声明的依赖版本](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/script/_fetch.sh)。
- [SDL 2.26.3 Windows main](https://github.com/libsdl-org/SDL/blob/release-2.26.3/src/main/windows/SDL_windows_main.c)、[SDL_ttf 2.20.2](https://github.com/libsdl-org/SDL_ttf/blob/release-2.20.2/SDL_ttf.c)。

## 3. 最多两步，由 Terra 在新的唯一运行授权后执行

不需要新的 helper 文件；本机既有 exec_command 是 PowerShell Core 7.6.5，ProcessStartInfo.ArgumentList 属性存在（仅元数据检查，未启动引擎）。使用现有 .NET Process/ProcessStartInfo 即能建立真正的子进程观察；不继续 `& exe; $LASTEXITCODE` 方案。下述是执行合同，不是本轮运行记录。

固定值：

```text
exe = C:\Users\34036\Desktop\codex\GreenResourcesManager\.grm-workspaces\game-engine-downloads-20261028\onsyuri_v0.7.6_x64_win.exe
root/cwd = C:\Users\34036\Desktop\codex\GreenResourcesManager\.grm-workspaces\qa-engine-menu-20261028\fixtures\中文 空格\ONS-r2
argv = [--root, <上述 root>, --font, C:\Windows\Fonts\msyh.ttc]
```

### 第一步：只修正观察方式，保持运行输入不变

1. Terra 在前一 GUI/门禁 owner 已收口后确认只使用此 owned root；只核该 root 当前文件名与元数据、0.txt 内容、无 ons_args，不打开任何应用数据。保留原 ONS 首目录和所有旧报告/log。
2. 现有 PowerShell 命令内直接构造 ProcessStartInfo：FileName/cwd 为上述固定值，UseShellExecute=false，RedirectStandardOutput=true，RedirectStandardError=true；用 ArgumentList.Add 逐个加入四个 token，不用 Arguments/Start-Process 的拼接字符串，不改 env，不添加参数。引擎窗口保持正常，不设置 hidden/no-window 来掩盖显示。
3. Process.Start 成功后立即记录该 Process 对象的 Id、StartTime、启动 UTC、计划 FileName/ArgumentList/cwd；启动异常记录异常类型、Message、NativeErrorCode。启动失败时无 PID 就明确写“未创建”，不取旧 PID。能在存活期取得的单 PID Win32_Process ExecutablePath/CommandLine/ParentProcessId另存；取不到明确 unavailable，不把计划 argv 写成引擎已解析 argv。
4. 对 stdout/stderr 同时开始 ReadToEndAsync，之后使用同一个 Process 对象 WaitForExit(10000)，记录其返回值与实际等待时长；已退出才读其 ExitCode（signed decimal 与十六进制）及完整双输出。禁止顺序同步读取两条管道造成阻塞，也不在超时后等待未完成的 ReadToEndAsync。
5. 若仍存活，记录“10 秒时 alive”及该 PID 的当前窗口标题/handle；这只证存活/窗口元数据，不证 token。该次诊断可以在明确授权的短观察窗口内由 Terra查看 token，随后仅向这个已确认的子进程请求正常关闭并有界等待；若不退出，报准确 PID 交 main，不扩大终止范围。禁止把观察超时记为引擎失败或自行开始第二轮。
6. 每次实际退出后读取该 root 新生成的 stdout.txt/stderr.txt及其它引擎输出的文件名/元数据；把双管道、文件日志、Process结果按 step1 独立保存，原独立 diagnostic.log 不覆盖。先存证再判断第二步，不因捕获输出为空直接重试。

观察的唯一改变量为“从未绑定的 LASTEXITCODE 观察，改为绑定本次 Process 的 PID/Wait/ExitCode/双输出”；engine/root/font/cwd/script 不变。直接调用与应用 stdioignore/detached 条件不同，因此仍是引擎诊断，不能升级应用链成功。

判读：明确脚本打开失败可定位到 openScript 之前；明确 font/SDL错误可定位其阶段；真实 exit0 若只有 help 是参数解析分支；native exception exit status只能支持 native故障类别。空输出+真实 exit0 仍不是内容成功。若已得到明确非路径错误，停止，不运行第二步。

### 第二步：仅在第一步支持 root 读入失败时，改一个 root 值

条件：第一步已绑定真实 PID/退出并保存全部输出，结果指向无法打开脚本/root路径；或在没有更明确非路径错误时，main审读首证后决定启用此源码支持的对照。若第一步正常存活/显示 token，或 Process.Start 失败、权限/策略拒绝、字体/SDL/native错误已明确，本步不执行。

只将 argv[1] 从绝对中文 root 改为 `.`；FileName、同一个中文 cwd、原 56-byte 0.txt、绝对字体、其余三个 token、env、观察器均保持。无需新 ASCII 目录、复制字体、修改 fixture、追加 --window/--debug/--enc/--save-dir。setArchivePath 将形成相对 root，脚本与日志文件名走 ASCII 相对路径；OS 的 cwd仍指向原中文目录。这比同时换 root/cwd/字体的对照更能隔离原因。

完全复用第一步的 Process观察；step2输出独立落件。引擎自己的同名日志会被重新打开，第二步之前必须已完整保存 step1文件日志；若 main不授权在这个owned root重开该引擎输出，第二步停，不私改输出路径或新建副本。

若第一步显示脚本打不开、第二步读取并保持窗口/token，支持“绝对root的编码/路径形式边界”根因，而不是TTC不兼容或quoted文本错误。cwd未改，可排除“只要cwd含中文就必失败”的笼统说法。即便如此，仍不能仅凭这个对照断言Windows系统ACP具体值或其底层API失败码；需要精确到编码机制的修复前由main复核源码。若两步同样失败或第二步只出现不同错误，停止并保留该边界，不再盲试第三组参数。

## 4. 建议 main 的精准授权

授权 fresh Terra：仅上述最多两次既有官方 exe 的直接启动与 owned 进程有界观察/正常收尾；第一步固定原输入，第二步条件化仅 root='.'。可写指定私有 process/双管道/文件日志快照/报告/errors/唯一receipt；允许引擎在 ONS-r2 产生其自有日志和保存文件并在首证已完整落件后重开其自有输出，禁止修改/覆盖0.txt和旧 ONS首根/原报告。不得借诊断修改production/tests/tools或读取真实SaveData；无安装/下载/依赖/native/门禁/应用重启。GUI查看如启用仍由唯一Terra owner负责，普通引擎存活超时不触发多轮重跑。

如果两步未给出可定位证据，再由main按实际首输出定一个窄问题交Luna；本设计不预授新helper、原创fixture、ASCII副本或生产修复。当前fixture的text/click/default窗口已有源码依据，先改它们会同时改变待验证对象，收益不足。

过程API依据：[ArgumentList自动转义单token](https://learn.microsoft.com/en-us/dotnet/api/system.diagnostics.processstartinfo.argumentlist?view=net-9.0)、[WaitForExit绑定关联进程](https://learn.microsoft.com/en-us/dotnet/api/system.diagnostics.process.waitforexit?view=net-9.0)。

## 5. 交付边界

本次只写本报告、同前缀 errors 与自己的唯一不可变 receipt；没有实际引擎PID/Wait/ExitCode新证据，没有测试/Build/GUI结果，没有修改共享CURRENT/queue/ledger。最关键的源审结果是：旧PID日志不是正式ACK证明，确认前exit事件被静默分支处理；下一步先建立真实Process观察，再至多做root单变量对照。
