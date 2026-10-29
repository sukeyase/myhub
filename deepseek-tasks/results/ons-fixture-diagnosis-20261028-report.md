# ONS Yuri 0.7.6 fixture diagnosis

更新时间：2026-10-29。运行证据来自 2026-10-28。任务：`/root/ons_fixture_diagnosis`；parent thread：`01a16425-eb5d-7801-a4df-5d155ae7e774`。

## 结论

- **脚本不能按当前写法显示唯一 token：已由 v0.7.6 源码确认。** 磁盘上的 APP fixture 和 QA 拷贝都包含 `game` 行；先前任务摘要漏写了这一行。真正的问题是 `mes "GRM_ONS_YURI_B1_FIXTURE"`：官方命令表有 `game`、`click`、`end`，没有 `mes`。Yuri 的 tokenizer 只把以引号开头的行标为文本；以 `mes` 开头会走命令分派，未命中时报告 unsupported 并跳过该命令行的剩余内容。因此这个 fixture 不满足“显示唯一 token”的验收条件。
- **这不能解释 PID 4384 为什么消失。** 没有 `exit`/`error` 记录，也没有引擎日志；本任务未再检查进程、打开 GUI 或重跑。进程退出原因保持 **NOT DETERMINED**。
- 建议的最小夹具改动只有一行：把 `mes "GRM_ONS_YURI_B1_FIXTURE"` 改成独立文本行 `"GRM_ONS_YURI_B1_FIXTURE"`。本任务未修改 APP fixture、QA fixture 或生产代码。

## 核对范围

只读了 CURRENT、MASTER 游戏范围、DEVELOPMENT-WORKFLOW、PROMPT-INDEX、B1 设计/实施和运行范围、阶段报告及相关 ledger；读取 APP fixture、QA ONS 目录、既有 Electron app log 和当前 `game-process.js`；通过 GitHub 官方 `v0.7.6` release/tag 与 raw 源码读取版本内容。未运行测试、GUI、Electron、解释器或诊断脚本；未读取真实 SaveData。

CURRENT 将 `terra_menu_r4_and_runtime` 列为唯一 GUI/引擎验收 owner，并明确 ONS 首次运行未闭、PID 4384 启动后消失；本任务保持只读，没有占用其 GUI 或端口。

## 本机运行证据

- `deepseek-tasks/results/terra-engine-menu-runtime-20261028-app.log:395,504-535` 记录资源入口为 `.grm-workspaces/qa-engine-menu-20261028/fixtures/中文 空格/ONS/0.txt`，保存配置的 entry 为目录 `.`，额外参数为 `--font C:\Windows\Fonts\msyh.ttc`，resource cwd 为该目录。应用随后记录 `入口: --root`、该工作目录和 `PID 4384`。
- app log 搜索 `4384` 与 `exit` 只返回启动 PID 行；没有该 PID 的应用退出记录。QA ONS 目录中只看到 60-byte `0.txt`，没有 `ons_args` 或错误/日志文件。APP fixture 与 QA 拷贝读取结果都为 60 bytes，并都呈现以下内容：

  ```text
  *define
  game
  *start
  mes "GRM_ONS_YURI_B1_FIXTURE"
  click
  end
  ```

- `C:\Windows\Fonts\msyh.ttc` 路径存在，文件扩展名为 `.ttc`、大小 19,704,352 bytes。只核了文件元数据，没有读取或复制字体。
- 当前 APP 的 `electron/services/game-process.js:695-725` 按目录入口组装预期参数 `['--root', entryPath, ...extraArgs]`；因此结合保存配置，预期 argv 为 `--root <中文空格目录> --font C:\Windows\Fonts\msyh.ttc`。Electron log 没有记录完整 child argv，故不能证明 Windows 进程实际解析到了这些参数，也不能证明引擎从该 root 打开了 `0.txt`。

## 官方 v0.7.6 源码核对

版本通过官方 [OnscripterYuri v0.7.6 release/tag](https://github.com/YuriSizuku/OnscripterYuri/releases/tag/v0.7.6) 确认；raw 源码请求返回 HTTP 200。

1. **命令行和入口。** [`onscripter_main.cpp`](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/onscripter_main.cpp#L353-L581) 的 `parseOption` 接受 `--root` 和 `--font` 两个带值选项；CLI 解析后还会查找 `ons_args` 并再次解析最多 16 个空白 token。主流程依次调用 `openScript()`、`init()`、`executeLabel()`。[`ScriptHandler.cpp`](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/ScriptHandler.cpp#L991-L1069) 按档案根查找 `0.txt`，裸脚本文件不是该 adapter 的入口参数。QA 目录里没有 `ons_args`，所以本次没有该文件覆盖 CLI 的本地证据。
2. **脚本命令和文本。** 官方 [`ONScripter_lut.cpp`](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/ONScripter_lut.cpp#L1-L417) 命令表含 `game`、`click`、`end`，未含 `mes`；[`ONScripter.cpp`](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/ONScripter.cpp#L1112-L1170) 对未匹配命令落入 unsupported 分支；其 `skipToken()` 会越过该行剩余文本（[`ScriptHandler.cpp`](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/ScriptHandler.cpp#L403-L425)）。[`ScriptHandler.cpp`](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/ScriptHandler.cpp#L182-L255) 将行首引号识别为文本，`isText()` 后由 `parseLine()` 调到 `textCommand()`；所以建议的独立引号文本行与唯一 token 目标一致。现有 `game` 行合法地离开 define mode；`click` 等待输入，`end` 退出。
3. **窗口和字体顺序。** [`ONScripter.cpp`](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/ONScripter.cpp#L131-L250) 在 `initSDL()` 初始化 SDL/TTF 并创建 shown window；`ONScripter::init()` 随后加载所选字体并调用 `FontInfo::openFont()`。[`FontInfo.cpp`](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/FontInfo.cpp#L95-L146) 将路径交给 SDL RWops 和 `TTF_OpenFontRW`。[`onscripter_main.cpp`](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/onscripter_main.cpp#L55-L89) 的帮助把 `--font` 描述为 TTF 文件；源码没有 `.ttc` 专用处理或 TTC 兼容承诺。系统文件存在和参数形状合法，都不等于该发行二进制实际接受这个 collection 或成功绘制字形。窗口/字体初始化失败、脚本根未打开、token 行解析失败是不同阶段；现有日志没有区分它们。

## 证据边界和后续

**已证：** APP/QA 当前 fixture 中 `game` 存在、`mes` 不符合该版本的 builtin 命令表；本机配置记录了中文空格 root 与系统 TTC 路径；应用 log 记录 spawn ACK PID 4384，但没有对应 exit 记录；本机 TTC 文件路径存在。

**未证：** 进程实际接收的完整 argv/cwd、引擎是否读取 QA `0.txt`、TTC 能否被此二进制打开、中文路径是否被引擎成功解析、任何窗口曾否短暂创建、具体退出码/错误以及 PID 消失原因。ASCII token 也没有验证中文字体字形显示。

**有界下一步建议：** 等当前 Terra GUI/端口所有权收口后，由 main 单独授权一次仅夹具行的 APP/owned QA 修正；保留原首失败与 log，不改生产代码。之后由 Terra 在新的授权边界做一次真实启动。如果仍无 token，下一步需单独授权在 owned 运行边界捕获子进程启动错误/退出信息；当前 APP 的 `game-process.js:1121-1122` 将 stdio 设为 `ignore`，现有 app log 无法提供引擎 stderr。不得把该探针或本次静态缺陷改写成 PID 退出原因。

```text
Symptom:      ACK PID 4384; no observed token; process reportedly absent afterward
Environment:  Windows; official ONS Yuri 0.7.6 x64 release path; owned Chinese-space QA root
Root cause:   Fixture token line is invalid for the selected engine; PID disappearance cause remains NOT DETERMINED
Fix:          None applied; one-line fixture correction proposed only
Evidence:     Official v0.7.6 raw source + existing app log and fixture reads; no reproduction run
Regression:   NOT RUN (explicitly prohibited by task scope)
Status:       DONE_WITH_CONCERNS — fixture defect confirmed; runtime exit unresolved
```



---

## 2026-10-29 R2: authorized one-line fixture correction

The parent activated exactly the APP/N `src/tests/fixtures/game-engine-runtime/onsyuri/0.txt` leaf. Before editing, both files were 60 bytes and identical. Removed only the four-byte `mes ` prefix from the token line; it is now a standalone quoted text line. The `*define`, `game`, `*start`, `click`, and `end` lines remain. Both files are now 56 bytes and byte-for-byte identical after the one authorized edit.

The original `.grm-workspaces/qa-engine-menu-20261028` ONS `0.txt` and its logs were not modified. No production code, other test file, tool, or shared coordination document was changed. No tests, GUI, Electron, engine, or diagnostic run was performed. This corrects the fixture's text syntax only; it is not evidence about PID 4384's disappearance. That cause remains **NOT DETERMINED**. Terra should copy the corrected fixture into the separately authorized ONS-r2 synthetic root for independent UI retry.
