# 组合首次门禁任务错误与首失败

日期：2026-10-28；owner：/root/terra_engine_acceptance。

- 一次只读汇总 JSON 的 PowerShell 插值写成 `$tag:`，产生 ParserError，未写文件或运行测试。改为 `${tag}:` 后从三份原始 JSON 完整列出每个 spec、计数及失败名称。后续命令避免在变量后直接拼冒号。
- 一次只读查询使用未展开的 Windows 路径 `src/locales/index.*`，`rg` 返回 OS error 123；随后用 `rg --files src/locales` 定位真实 `index.ts` 并核 GRV 的实际导入。没有修改文件或基于失败查询判断源码。
- 初次合读设计/测试引用和菜单测试交互输出超过工具显示预算。分段补读必要设计与 fixture；菜单测试的完整首输出在 `terra-combined-first-20261028-menu.log`，JSON 用于逐项核对，未把截断的屏幕输出当完整结果。
- 全局 tsc 首次退出 2（12 条 TS 诊断），三组完整指定测试各首次退出 1（共 8 failed、2 unhandled rejections）。原始输出均保存；不重跑未变代码、不改测试或产品来取绿。完整失败与当前静态诊断见同名前缀 report。

仅本任务新建的合成 DB 临时根在测试后核实为空并非递归移除；未触及真实数据、历史 temp、生产/tests/tools 或共享 ledger。无其他已知任务操作错误。
