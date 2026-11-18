# ONS Windows 路径接线最小修复设计

2026-10-30 Asia/Shanghai；actualTaskId：`/root/ons_path_integration_design`；parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`。状态：DESIGN_ONLY / READY_FOR_MAIN_REVIEW。本件不授生产实施或运行权。

P = C:/Users/34036/Desktop/codex/GreenResourcesManager。
APP = P/.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager。
N = P/.grm-workspaces/node-current-20261023/green-resources-manager。

## 1. 裁定

当前 ONS 分支把已解析的入口目录无条件作为绝对 `--root`。建议只为 `onsyuri-0.7.6` 增加一次启动时的 root 表示选择：保留实际 entry 和用户选定的 OS cwd，优先选择相对该 cwd 的 ASCII root；相同目录为 `.`。跨盘等不能生成相对形式时，只有 ASCII 绝对 root 才保留原路径形式。不存在兼容候选就明确拒绝本次启动，不改 cwd、不换入口、不启动第二次。

这只能称“修复已证的绝对中文 root 路径形式问题，并明确限制尚不能表示的组合”。不能称“完整中文路径支持”。最常见的资源 cwd + `.` 有直接引擎诊断依据；同卷其它 ASCII 相对形式、跨盘 ASCII 绝对形式属于源码支持的实施候选，仍待本机二进制与应用实测。Unicode 相对 root、跨盘 Unicode root、任意游戏素材路径均无通用兼容证明。

建议总范围为 APP 2 生产叶 + 2 既有测试叶，以及 main 明确授权后的 N 同叶镜像；无需 schema、持久层、入口编辑器、GRV、preload、依赖、native、junction、引擎补丁或新启动平台。

## 2. 已核证据与准确边界

已读 CURRENT 最新恢复覆盖、WORKFLOW、MASTER 游戏六项、INDEX、AGENT-SKILLS-PROJECT-RULES、完整 awesome-bug-fix Skill、B1 设计/实施/R2 报告及相关 ledger 条目。遵循其根因与最小改动方法，但本任务明确只读，不新建或运行复现环。当前 game-process 及相关既有 dirty 保留；只读 Git 显示 game-process 已修改、engine execution spec 尚未跟踪，不能覆盖或按旧 HEAD 重做。

| 材料 | 实际事实 | 可以推出 / 不能推出 |
| --- | --- | --- |
| step1-terra-first-process.jsonl:1–11；pipe stdout/stderr | PID3212；同中文空格 cwd；root 为该目录绝对路径；绑定 Process 的 exit=-1 / 0xFFFFFFFF；stderr 为不能打开候选脚本；根 stdout/stderr 前后均 absent | 本次失败在脚本打开阶段。不是 PowerShell0；未证明底层 ACP、具体 Win32/CRT errno |
| step2-terra-relative-process.jsonl:1–14 | 同 exe/cwd/font/script，仅 root 改 `.`；PID27048；10秒时尚在运行，窗口 handle1903982/title ONScripter；之后同 Process 退出0，双管道完整 | root 形式变化后已越过 Step1 的脚本打开失败并进入初始化。不是视觉 token 或应用 ACK 的证明；不推断具体关闭动作 |
| Step2 双管道与 root-stdout-after/root-stderr-after | stdout 有版本、GameController、640x480、音频初始化与 cannot open system.lua；stderr 为6个默认 cursor bitmap 缺失警告，两处快照文本相应一致 | 缺省 bitmap 警告不等于新的致命失败；输出无 token。不能据 exit0 声称内容成功 |
| ons-fixture-diagnosis 及其 R2 | 原 mes 行与官方命令不符；后来已改独立 quoted text，56byte；game/click/end 保留 | 这是已修的夹具语法问题。不能再用它解释 Step1 can't-open，也不能倒推旧两次 PID 的退出原因 |
| APP electron/services/game-process.js:655–724、1107–1125 | entry 跟随本次 resolved resource anchor 父目录解析；resource cwd 已是 entryDirectory；custom cwd 原样使用；ONS root 仍绝对；spawn 为 shell:false | 最小修点在 ONS 参数生成，不是重新定义 resource cwd。entry/anchor/tool 路径仍须分别保留 |
| 同源 1274–1382 | PID日志早于正式 ACK，确认前 exit 不发 ended 日志 | 原 PID4384/30308日志不等于 success:true；本批不改 ACK 或统计合同 |

精确证据前缀均为 P/deepseek-tasks/results/ons-process-observer-20261029-；Step1 无根日志快照是明确 absent，不能补造空文件当“读到空日志”。旧首证、observer、原 QA 根全部保留。

根因假设顺序已经由现成单变量对照收窄：第一是 root 字符串的编码/路径形式边界（有直接正反证）；第二是 quoted 文本执行/字体显示（尚未得到 token 视觉证）；第三是字体/SDL 致命初始化失败（Step2 初始化输出与窗口元数据削弱笼统说法，仍不证明所有字体/内容）。不新增 --window、不改字体、不重写脚本，不把后两个问题和根参数一起猜修。

## 3. 官方源码复核

- 官方 [v0.7.6 ScriptHandler.cpp](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/ScriptHandler.cpp)：成员 fopen 将 archive_path 与候选文件名拼合后交普通 `::fopen`；readScript 按固定名称尝试脚本。该调用本身未把 root 转宽字符。故改 cwd 的 OS 表示与改传入引擎的字节字符串是不同边界。
- 官方 [v0.7.6 ONScripter.cpp](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/ONScripter.cpp)：setArchivePath 保留传入路径并补分隔符，root 同时影响 stdout.txt/stderr.txt。不会自动把相对 root 解析回绝对中文字符串。因此 `.` 能让这些根前缀保持 ASCII；引擎内容内部再产生的路径不因此全部安全。
- 官方 [v0.7.6 onscripter_main.cpp](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/onscripter_main.cpp)：CLI 后仍读 root 下 ons_args 并二次 parse，之后才 openScript/init/execute。现有 ons_args 预检及 spawn 前 snapshot 仍必要，不能因为 root 变相对而改读 cwd/ons_args。
- 官方 [Node v24.15.0 path 文档](https://github.com/nodejs/node/blob/v24.15.0/doc/api/path.md#pathrelativefrom-to)：win32 提供 Windows 路径语义，relative 在两端解析为同一路径时为空串。实施必须检查所得形式，不能把跨盘结果想当然称相对路径，也不能把盘符相对的 `C:foo` 当绝对路径。
- [Microsoft fopen 文档](https://learn.microsoft.com/en-us/cpp/c-runtime-library/reference/fopen-wfopen?view=msvc-170)区分 narrow 文件名与宽字符版本。这是解释机制的参考，不是对所下载 MinGW 发行 exe 的运行库、ACP 或 errno 实测；本件不声称已查明具体 codepage。

本轮直接读取官方固定 tag 文本；未下载保存源码、未执行第三方代码。网页 raw 展示行号会压缩空行，引用以上文件/函数，不拿上轮报告行号当本轮 raw 的稳定行号。

## 4. 最小生产合同

### 4.1 入口、cwd、身份

1. 仍由现有严格 config、可信 registry 与本次运行时 resource anchor 得到 entryPath；现有存在性、类型、可读性、同卷 entry 约束、ONS script 检查不放宽。
2. 仍先算 effective cwd：resource 使用 entryDirectory；custom 使用用户保存并经检查的绝对目录。相同路径的比较允许 Windows 正常大小写、斜线和尾分隔符归一化，但交 spawn 的 custom cwd 字符串保持原值。
3. rootArg 只存在于本次进程参数；不写回 config.entry.relativePath、custom cwd、canonical/resourcePath、StorageBinding、registry 或 SaveManager。gameProcesses/end payload/reservation 继续以原 resource anchor 归属；actualExecutablePath 继续是工具 exe。

### 4.2 rootArg 选择与有限支持域

本批明确限普通本地盘符绝对目录。UNC、device/extended namespace 不新增兼容实现，也不偷偷去掉前缀；落到该选择器时明确返回下述不支持码。这是保守的本适配器范围，不是声称 Windows/引擎绝不支持网络路径。

在保留 cwd/entry 后，候选按以下顺序选一个：

1. 两端为同一普通盘根时，用 `path.win32.relative(cwd, entryDirectory)` 得到候选；空串转 `.`。必须确为相对形式；允许正常 `..`，不得为避免 `..` 改 cwd。候选只含可打印 ASCII（含空格）才进入可用集。
2. 无可用相对候选时，只有 entryDirectory 本身是普通盘符绝对路径、完全为可打印 ASCII 时，才可使用其原绝对形式。跨盘保留该分支，不能把 `R:\...` 错当相对路径；不制造 drive-relative 值。
3. 官方 ScriptHandler::fopen 内有256字节拼接缓冲；所选 root 还需为分隔符、最长12字符固定脚本名与 NUL 留位，即 rootArg 至多242 ASCII字节。过长候选不能进入启动；可继续考察同顺序的另一个候选，无候选才失败。此上限只排除已见启动脚本拼接溢出条件，不承诺任意素材文件名/长路径支持。
4. 无候选时返回 `{success:false,error:GAME_ENGINE_ROOT_PATH_UNSUPPORTED}`，零 spawn、零 running、零 ended。沿原 finally 释放 reservation，不自动改配置、不 fallback 到 direct、不尝试第二个 cwd/引擎启动。

结果仍是逐项 `['--root', rootArg, ...原extraArgs]`，正常 spawn shell:false/cwd/stdio/env/detached 规则保持。引擎路径可含中文但属于 OS 启动边界，本件不把 exe 路径也转相对或禁中文。参数中的 font/save-dir/registry/dll/key-exe 值原样保留，不自动拼 root；这些选项及游戏内部素材的 Unicode 兼容不由本批保证。

| entryDirectory / effective cwd | rootArg 或结果 | 意义 |
| --- | --- | --- |
| `R:\中文 空格\ONS` / 同目录（resource 或用户明确选中的同目录 custom） | `.` | 常用已证候选，custom仍保持原模式 |
| `R:\中文 空格\ONS project` / `R:\中文 空格\run` | `..\ONS project` | 共享中文前缀被消除；ASCII 相对形式，待实机 |
| `R:\中文 空格\ONS` / `R:\中文 空格\ONS\work` | `..` | 不覆盖用户选择的子目录 cwd |
| `R:\中文 空格\ONS` / `R:\Run` | 不支持 | 相对 root 仍含中文，绝对 root 也含中文；不猜 ACP 转码 |
| `R:\Owned Games\ONS` / `C:\Run` | `R:\Owned Games\ONS` | 跨盘ASCII绝对形式保留，待实机 |
| `R:\中文 空格\ONS` / `C:\Run` | 不支持 | 不复制游戏、不建 junction、不替换 cwd |

不要按“config 原 relativePath 中有中文”整体拒绝：若 resource cwd 就是最终入口，root 可为 `.`，原配置包含中文并不构成该参数字符串的限制。相反，不能只要“同盘”就接受任意 Unicode 相对字符串。

### 4.3 用户反馈

在 ResourceActionHandlers 的既有 GAME_ENGINE_LAUNCH_FAILURES set 和 gameLaunchFailureMessage switch 加入唯一新码，避免未知码被归并成 LAUNCH_FAILED 或直接显示内部代码。文案建议：

“当前 ONS Yuri 0.7.6 适配器暂不支持此入口与工作目录的路径组合。请尝试使用资源目录，或较短的英文、数字本地路径。原配置已保留。”

不自动切换用户选项。失败后详情保持打开，统计、running、初始时长、visitedSessions、playCount 均无写入。沿现有中文失败文案机制最小追加，不为本修补重构全局多语言。若 main 希望前置配置提示或四语言错误系统，应另准确授权，不以此四叶包冒称已经完成。

## 5. 后续精确实施叶（提议，尚未 ACTIVATE）

| APP相对叶 | 唯一允许的 hunk |
| --- | --- |
| electron/services/game-process.js | ONS rootArg选择小 helper/必要常量、buildToolLaunchPlan 中 ONS args一接点；保原验证顺序、ons_args、spawn/ACK/统计/LNK全部dirty |
| src/utils/ResourceActionHandlers.ts | 仅上述 error set/switch 两接点；现 reader 等其它dirty不改 |
| src/tests/game-launch-engine-tools-execution.spec.ts | 使用既有真实 registered callback VM/OwnedFileSystem/timers；精确root/cwd合同与旧两处 root oracle更新，不引入第二套harness |
| src/tests/game-launch-invalid-config-handler.spec.ts | 真实 ordinary handler 的新错误提示/零副作用/配置与raw-resolved身份保留测试 |

无新测试文件、无fixture改动。N只在main另给上述同叶镜像同步权后同步；不得先复制整个APP、改旧P/green-resources-manager或动native。既有未跟踪spec同样要保原用例。当前game-process无writer是本次委派事实；未来实施前main仍核独占与已停写状态。

## 6. 精确测试合同

先由main核设计，再由Luna只写、Terra独立执行。受控测试用现有封闭VM，不创建/运行真实引擎，不从synthetic assert升级实际binary兼容。

engine-tools-execution 叶：原483–521两例 default root oracle 从绝对改 `.`，其它选项/ons_args原文/cwd/ACK断言全部保留。现有 KRKR directory/XP3/custom、direct、未知config、ons_args 16-token/size/change、ACK/error/early-exit、duplicate/identity 用例不删不放宽。新增以下独立行为叶，表格可在同一spec内参数化：

| 测试组 | 关键断言 |
| --- | --- |
| 中文空格 resource cwd，entry='.'；另一例entry.relativePath含中文子目录 | exact command/argv root `.`，cwd是最终entry，不是anchor父目录；原config深快照不变 |
| custom 与entry同目录，但大小写/尾分隔符/正反斜线等价 | root `.`；spawn cwd保留原custom字符串与mode，无改写 |
| 同盘同中文前缀的sibling/ancestor/descendant custom | 分别精确root为 `..\ONS project` / `ONS project` / `..`，空格单token；不输出绝对中文root |
| 同盘不同中文前缀，root相对仍Unicode | 新码、零spawn/running/ended；随后显式resource cwd重试可进入一次spawn，证明失败reservation释放 |
| 不同盘，ASCII entry+含空格；不同盘Unicode entry | 前者精确ASCII绝对root/cwd不变，后者新码零spawn；不将跨盘relative结果误认相对 |
| 自定义cwd内有另一份0.txt/含--help的ons_args；真实entry内为合法ons_args | 仍只检查并使用实际entry下ons_args；绝不以cwd内容替换entry；原两文件字节不变 |
| 运行时anchor换盘符 | root从本次resolved anchor得到；config.relativePath不改；ACK后exit payload仍是本次anchor，不是工具/root/cwd |
| ASCII root242/243字节边界；UNC/namespace输入 | 无合格备选时分别允许进入spawn/新码拒绝；明确本有限域，不把短ASCII判断当完整安全声明 |
| custom缺失/非目录的ONS变体 | 仍是INVALID_GAME_LAUNCH_WORKING_DIRECTORY，零spawn；不因为有可用`.`而忽略无效custom |

invalid-config-handler 叶：用现有Game和snapshotGame，backend返回新码，断言 ordinary handler保留该code并给上文可操作toast；updateResource/addRunningResource/saveInitialPlayTime/closeDetail均零，raw resourcePath、config、原计数不变，locale API不被调用。保旧entry-not-found失败和V2成功正控制。这个consumer用例是必要的：当前新码未入set时会退化为LAUNCH_FAILED，单backend测试抓不到。

测试只证明启动计划、错误消费和身份不变，不证明native引擎能读每种路径。UTF-8/中文脚本文本、素材/存档、字号/字体内容仍另列NOT VERIFIED。

Terra下一受控门禁建议为这两完整spec加现有 direct execution/boundary、start-confirmation/acknowledgement、duplicate、owned-termination/statistics相关对照；具体组合main按同版变化决定。全局types/Build等到archive writer停写，由唯一Terra串行，不在此设计任务或writer侧运行。现有首红/Step1/Step2不重跑取绿。

## 7. 后续应用实机矩阵（本轮未运行，需main独立激活）

这不是observer第三轮。生产修后，在唯一Terra GUI窗口，用官方既有0.7.6 exe、已批准56byte原创fixture/既有本地字体、自有合成profile/记录，从真实“详情配置→保存→重开→普通启动”做一次新的应用验收。先保存既有根日志；不覆盖首证/旧记录计数；不碰真实SaveData。每个case绑定本次child身份及ACK，不凭计划argv或早期PID日志。

| 次序/设置 | 必须取得的证据 | 若未取得 |
| --- | --- | --- |
| R0 中文空格入口，resource cwd | 实际token窗口截图/窗口身份、正式success:true、正确root/cwd；正常退出一次、无重复ended；一次启动与时长在重开后保持，原配置不改 | 即使window title/exit0仍只PARTIAL；不称路径修复实机通过 |
| R1 同一中文前缀的ASCII相对入口，custom sibling cwd | 已保存custom值回读；实际argv单token `..\ONS project` 和OS初始cwd对应；显示token/正常退出，未读cwd里的替代项目 | 不升级为custom中文路径通用兼容，不自动再换cwd试 |
| R2 custom与entry同目录 | 保存重开仍custom；root`.`；实际token与正常退出 | 不能只靠R0代表模式保存和执行正确 |
| R3 跨盘ASCII entry + custom cwd | 仅在确有两块已owned可用卷时执行；实际ASCII绝对root、custom cwd、token及正常退出 | 无两卷fixture则NOT VERIFIED；不新建卷/映射驱动，不拿VM代替实机 |
| R4 同盘Unicode相对root无法消除；R5跨盘Unicode root | 应用直接提示新码文案，无child/ACK、无计数/running；详情与已保存配置保持；显式改成resource cwd后只按另一个已计划case启动 | 这是明确不支持的失败合同，不是中文路径成功覆盖；缺两卷时R5只受控 |

R1如需证明真实OS初始cwd，使用已受审且授权的现有观察能力；不能因窗口出现就推断child cwd。没有该证据则此项精确标NOT VERIFIED，不临时编新helper。主任务可将R3的环境缺口保留为限制；不能因此声称完整custom/跨盘支持。失败、停止或工具拒绝时保该case首证，按授权正常收尾明确owned子进程；不换新引擎/字体/脚本盲试。

公开/交付限制文案应保持：“已验证的中文目录运行范围为本次官方引擎、自有夹具与列明的工作目录组合；其他路径组合或游戏内容尚未验证。当前适配器会拒绝无法生成兼容根路径的组合。” Token成功也只验ASCII测试文本，不等于中文字体字形或全游戏支持。

## 8. 本次实际交付

只写本设计、同前缀errors与自己的唯一immutable receipt。未改APP/N/QA/引擎/共享CURRENT/queue/ledger；无app/GUI/engine/tests/types/Build/native/安装/下载执行/派生/Git写。只读查找中无相关memory命中，未用旧memory作当前依据。

Symptom：绝对中文root打不开脚本；同cwd root`.`进入ONS窗口阶段。
Root cause：已证根字符串的路径形式边界；具体底层编码与errno未证。
Fix：无实施；提出仅ONS rootArg选择与精确失败反馈的四叶合同。
Evidence：现存Step1/Step2真实Process记录、完整双管道/根日志、当前源码/diff与官方固定tag源。
Regression：本任务零运行；测试与实际token/应用链均待独立验收。
Status：DONE_WITH_CONCERNS / DESIGN_ONLY；Unicode相对、跨盘Unicode明确不支持，ASCII其它组合仍须实机，非完整中文路径方案。
