# terra_resume_verification task errors

2026-10-30 Asia/Shanghai；owner `/root/terra_resume_verification`。以下均为只读查询或输出显示错误，没有源文件、测试、工具或数据写入。

1. 一次用 `Get-Item -LiteralPath` 搭配通配符查 ONS 文件，因 LiteralPath 不展开通配符报路径不存在；随后使用 `Get-ChildItem -Path` 正确列出 5 个文件。
2. 一次用带通配符的字面文件参数搜索 Vitest chunks，在 Windows 上报路径语法错误；随后用目录加 `--glob` 检查缓存实现。
3. 一次猜测 `src/composables/useContextMenu.ts` 不存在，后用 `rg --files` 定位实际 `useResourceContextMenu.ts`。
4. 一次查询 N 下猜测的 `.gitignore` 不存在；这是无关的只读路径查询，无文件改动。
5. 两次组合输出超出预算被截断；之后按文件、失败摘要和具体源码行重读，没有把截断输出当作完整证据。原始首次 JSON 和完整日志未被截断或覆盖。

产品/测试红灯详见本任务报告；它们保留首证，不在本任务中修复或重跑。无共享 ledger/queue 文档改动。