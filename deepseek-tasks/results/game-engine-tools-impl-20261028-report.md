# B1 KRKRZ / ONS Yuri 引擎工具纵向实施报告

日期：2026-10-28（UTC）  
owner：/root/game_engine_tools_impl  
parentThreadId：01a16425-eb5d-7801-a4df-5d155ae7e774  
范围：B1 两个官方引擎端到端接线；APP 与 N 同叶同步。实现回报不等于独立验收或实机通过。

## 实施

- 保留游戏启动配置 V1 的 direct、locale、tool 读写；新增严格 V2 tool 配置，入口只保存 kind 与相对资源锚点父目录的 relativePath。校验拒绝未知版本、accessor、稀疏参数数组、绝对入口路径及 NUL。
- 保留 registry V1 的字段和值，常规读取不迁移、不推断 adapter。新增 V2 的 adapterId；只在用户显式选定兼容 adapter 后把候选迁移为 V2，其余旧 profile 转为 adapterId null。V2 的 kind/adapter 不匹配返回 GAME_LAUNCH_TOOL_ADAPTER_MISMATCH。
- Game 的显式添加/编辑文件选择增加 KRKR tjs/xp3 和 ONS txt/dat/___/nt2/nt3；Game.acceptedExtensions 未扩展，因此不会自动把这些扩展名分类为 Game。
- 游戏详情编辑器增加目录与 KRKR XP3 入口选择、同卷相对路径保存、取消或过期 picker owner 隔离、入口兼容检查和工具版本提示；KRKR/ONS 的参数说明覆盖 zh-CN、zh-TW、en、ja。
- 普通启动 handler 只把 V2 tool config 交给 main。脚本锚点未配置时返回 GAME_LAUNCH_CONFIGURATION_REQUIRED；旧 V1 tool 返回 GAME_LAUNCH_ENTRY_REQUIRED；两者都不会把脚本直接交给 OS。
- main 在实际启动时读取当前 SQLite settings 中的 launchTools，根据可信 toolId 解析 adapter 与 exe，不接受 renderer 自带工具路径。KRKRZ 计划为 entry、双短横线、独立脚本参数；ONS Yuri 计划为 --root、入口目录、经校验的独立选项。两路均使用 shell:false 和显式 cwd。
- spawn 前验证锚点、工具、入口、ONS 脚本根和工作目录的存在、类型及可读性。资源 cwd 对目录入口使用入口本身，对 XP3 使用其父目录；custom cwd 沿用用户绝对路径。GameProcess Map 和结束回调继续以原 resource anchor 为身份，实际解释器路径单独保存在 actualExecutablePath。
- ONS Yuri 0.7.6 的 ons_args 按 ASCII/C 空白分词，只预检前 16 个 token；读取上限为 64 KiB，前 16 个 token 中任意 token 的编码字节长度达到 64 时以 GAME_ENGINE_LOCAL_OPTIONS_INVALID 拒绝。读取期间与 spawn 前比较 size/mtime，并保留文件原样。参数值不按引号做 shell 解析。
- ACK 继续使用现有 PID、spawn、早退/error 与 owner Map 闸门；只在 ACK 后由 handler 记一次启动统计。引擎成功反馈为“游戏引擎已启动”，不声称内容已加载。
- 为 Terra 后续实机验收新增原创 startup.tjs 与 0.txt：KRKR 显示唯一 token 并以确认框关闭；ONS 显示 ASCII token、等待 click 后 end。无个人素材，不在本任务执行。

## 官方源码依据

源码按指定版本只读核查，未运行二进制：

- [KRKRZ 1.4.0r2 SysInitImpl.cpp](https://github.com/krkrz/krkrz/blob/1.4.0r2/base/win32/SysInitImpl.cpp)：显式项目入口与双短横线参数边界。
- [ONS Yuri v0.7.6 onscripter_main.cpp](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/onscripter_main.cpp)：参数解析后读取 ons_args、最多 16 个 token；每个目标缓冲区 64 bytes 且 fscanf("%s") 没有宽度限制。代码因此独立施加 64KiB 文件上限与 64-byte token 限制。
- [ONS Yuri v0.7.6 ScriptHandler.cpp](https://github.com/YuriSizuku/OnscripterYuri/blob/v0.7.6/src/onsyuri/ScriptHandler.cpp)：入口目录支持的脚本名列表。

## 文件与同步

APP 改动限于设计 10 个生产叶、9 个原有 spec、2 个新 spec、2 个原创 fixture，以及 main 后续批准的 SettingsView 成功提交快照版本 hunk、game-launch-tools-exit-preparation V2 类型/握手测试、game-launch-tools-ui.spec 单条旧 V2 未知版本 oracle 调整。SettingsView 对 candidateCopy 的 profile spread 继续保留；本批只改硬编码 version=1 为 candidateCopy.version。

26 个获批叶已从 APP 精确同步到 N，并经逐文件文本比较确认相同。保留 APP 原有 game-process.js LNK literal dirty、global.d.ts Wallpaper Engine dirty 和 SettingsView 其余既有 dirty；未改任何 shared 文档、locale、preload、SaveManager 或 B2/B3/B4 文件。

测试/spec 编写或扩充涉及 game-launch-config-model、game-launch-config-editor、game-launch-config-context-integration、game-launch-config-page-persistence、game-launch-tools-settings、game-launch-tools-ui-persistence、game-launch-tools-trusted-read、game-launch-invalid-config-handler、resource-metadata-form、game-launch-tools-exit-preparation、game-launch-tools-ui，以及新增 game-launch-engine-tools-execution 与 game-launch-engine-add-flow。

## 验证边界

本任务没有运行 Vitest、TypeScript、Build、GUI、Electron、native、KRKR/ONS 解释器或官方 binary；没有安装、下载、访问真实 SaveData 或读真实数据库。SQLite 读取仅由新增 VM spec 的 owned stub 覆盖。没有统计测试数量，也没有宣称实机兼容。

Terra 尚需按 B1 合同运行 11 个本批 spec 及已列 direct、LNK、Flash、ACK、termination、duplicate、statistics/save 对照，并执行唯一获批官方 Windows 引擎实机链。实机结果、XP3 实测和最终兼容范围均为 NOT VERIFIED。自定义启动器、per-game locale、B2 session 生命周期及后续批次保持未完成。
