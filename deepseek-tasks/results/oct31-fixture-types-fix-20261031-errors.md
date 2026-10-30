# 2026-10-31 互斥夹具与类型修复 R1 错误记录

- 工作流小失误：首次按通用 skills 根路径读取 `awesome-bug-fix/SKILL.md`，该路径不存在；随后依据项目技能目录读取 `.agents/skills/awesome-bug-fix/SKILL.md` 并完成适用规则检查。只有只读路径查询失败，没有改动文件或运行门禁。预防：项目任务优先使用技能目录清单中的仓库本地根。
- 搜索小失误：首次 `rg` 查询使用了无效的 PowerShell 通配符路径和一个不存在的 preload 相对路径；随后改查仓库实际 `electron/preload.js`、`src/composables/useMediaGroups.ts` 与 `src/global.d.ts`。查询失败没有产生文件改动或运行门禁。预防：先按 Windows 实际路径定位，再做针对性搜索。

以上为任务私有记录，留待 main 审阅后决定是否追加共享错误台账。未追加/改写 `DEEPSEEK-ERROR-LEDGER.md`。

## R2（2026-10-31 01:47 Asia/Shanghai）

- Terra R2 报告的唯一剩余类型诊断为 `media-group-novel-action-owner.spec.ts:627` 的 TS2554：调用点漏传已有 helper 要求的 `store`。按授权只补该实参，并精确同步 N。没有新的任务实施或工具错误；未运行任何门禁，未改共享错误台账。

## R3（2026-10-31 01:51 Asia/Shanghai）

- oracle 混淆：参数化夹具将组成员类型 `memberType: 'game'` 直接复用为 activity `resourceType` 期望。活动服务规范化 `Game` 为 `games`，所以组成员模型的 `game` 不能作为 activity 断言值。预防：对照字段分别表达业务模型与 activity 期望；该处新增显式 `expectedActivityType` (`games`/`video`)，不调用被测 normalize 逻辑生成 expected。
