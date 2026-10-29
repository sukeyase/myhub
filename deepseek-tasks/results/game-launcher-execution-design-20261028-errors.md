# 游戏启动执行设计：任务错误记录

owner /root/game_launcher_execution_design；2026-10-28。

- 初次把 CURRENT/MASTER/INDEX/ledger 与多份源组合读取，输出发生截断；已缩小到实际相关段，未将截断部分当读齐，也未据此执行任何生产修改或测试。
- 读取时猜了不存在的 src/types/gameProcess.ts、src/types/index.ts、src/types/storage.ts、src/types/resources.ts；实际 payload 在 src/global.d.ts，StorageBinding 在 src/types/storageBinding.ts，已定位并核对。均零写。
- 官方源码初猜 ONS 仓库根 onscripter_main.cpp、LECommonLibrary/LoaderWrapper.cs 导致 404；实际分别为 src/onsyuri/onscripter_main.cpp 与 LEProc/LoaderWrapper.cs。GitHub tree API 的 web 访问失败后用可用 connector 找真实路径，再以带 tag 的 raw 官方源核语义。
- GitHub connector 对带 v0.7.6 的 blob 请求返回内容与官方 raw tag 行数不一致，故未将 connector 行号作为指定版本证据；合同的 ONS CLI/ons_args/脚本入口按官方 raw v0.7.6 核定。不推定原因，不宣称本机 binary 兼容已验。
- 一次限定 diff 在 P 而非 APP 运行，得到空输出；没有据空输出声称 clean。随后在 APP 用 ignore-space-at-eol 的真实 diff 核到 LNK 与 WPE dirty；global.d.ts 的 WPE dirty 也已告 main。
- 最后核 archive guard 时将 Windows 路径字面通配符 src/utils/archive* 交给 rg 导致 OS123；实际 import 定位 src/composables/useArchive.ts 后精确读取纠正，未据错误宣称 XP3 被支持或拒绝。

无 source/test/tool/GUI/门禁错误；本任务未执行这些动作。共享错误 ledger 由 main 审阅后 EOF 追加，本任务不并发写 shared。
