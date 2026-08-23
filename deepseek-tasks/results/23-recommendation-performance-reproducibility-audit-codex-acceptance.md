# 第23阶段｜推荐性能预算可复现性审计与首页推荐测试夹具收口 Codex 独立验收（ACCEPT-081）

验收日期：2026-08-23
结论：**不通过**。首页推荐测试夹具已经诚实收口，本轮独立运行的 TypeScript、定向测试、性能测试、全量测试和 Build 也全部通过；但交付物的核心性能归因与下一步建议违背已批准的原始端到端延迟预算，且关键分段数据不可独立复现。因此不得进入“推荐性能测试计时边界准确性修复”，也不得进入 23A-14。

## 一、阻断项

### P1：把原契约明确计入的 Availability 等待误判为“不应计入的夹具成本”

权威设计 `results/18-design-report.md` §17.3 明确以“并发 32、每项 mock 1ms”为理论下限，并把 10 万项约 3125ms 的 Availability 等待、listVolumes 和纯内存计算共同计入 `<6000ms` 墙钟预算；其注释还明确说明该宽松阈值已经考虑 CI/Windows 调度波动。现有 `recommendation-performance.spec.ts` 也在 `svc.query()` 整体墙钟上执行同一 §17.3 严格预算。生产 `recommendation-service.js` 的 `query()` 确实会 `await resolveAvailabilityBatchAsync()`，因此这也是用户可感知查询链的一部分。

本审计将该等待定性为“计时边界包含不应计入的成本”，并建议下一轮把它移出预算。即使预算数字不改，这也会把原来的端到端 `<1000/<3000/<6000ms` 契约实质放宽为只约束部分 CPU 阶段。没有新的产品决策或设计变更授权，不能把这种契约改变包装成计时修复。

### P1：关于真实 `fs.access` 的结论无证据支持

报告声称“真实 `fs.access` 远快于 1ms/实体”，但没有提供 Windows 本地盘、移动硬盘、缺盘或路径失败场景的可复现实测。生产 resolver 使用真实 `fs.promises.access`，而项目还必须覆盖移动硬盘可用性；不能用未测量的速度假设证明测试模拟“不反映生产成本”。

### P2：62% 阶段归因不可复核

报告的 359.3ms / 3114.7ms / 约1572ms 分段来自系统 Temp 中运行后删除的临时诊断脚本；仓库中没有脚本、补丁、原始输出或明确插桩点。报告同时把 359+1572称为“引擎 CPU 约1931ms”，表明 1572ms本身是剩余项而非被独立计时的生产阶段。当前证据无法让 Codex复现阶段边界、确认是否存在重叠等待，或验证“62% 是主因”的精确归因。

## 二、已关闭事项

- `round23-home-context-recommendation.spec.ts` 的设置夹具已改为 `mockImplementation(async () => ({ recommendations: { enabled } }))`；不再使用 vacuous `satisfies any`，扫描未发现 `as any`、`: any`、`unknown as`、`@ts-ignore` 或 `@ts-nocheck`。
- 数据库 Branch B 已由用户在 Codex 对话直接授权，当前权威指纹保持不变。
- 本轮低负载环境确实复现了性能通过；这只能证明当前运行通过，不能反向授权改变原预算定义。

## 三、独立验证

| 门禁 | Codex 实测 |
|---|---|
| `npx.cmd tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| 23A-13 定向 | 1 file / 21 passed / 0 failed |
| 详情与文件夹/资源组回归 | 2 files / 81 passed / 0 failed |
| Emoji 脚本与门禁 | 脚本 exit 0；1 file / 58 passed / 0 failed |
| `recommendation-performance.spec.ts` | 1 file / 14 passed / 0 failed；PERF-02 2208.4ms，PERF-03 4443.6ms，PERF-12 的 10k/50k/100k 为 415.0/2144.1/4341.9ms |
| 标准全量 | 279 files / 5600 passed / 4 skipped / 0 failed，exit 0 |
| `npm.cmd run build` | exit 0，945 modules，5.14s |
| `git diff --check` | exit 0；仅既有 LF/CRLF 提示 |
| `node --check` | 不适用；本轮无新增或修改的源 `.js` 文件 |

## 四、安全与范围

- HEAD：`d73915bb66e041aed66d4bcc14ce17d60addc703`。
- `origin.pushurl=DISABLED`，`push.default=nothing`；私人备份 remote 仍为 `https://github.com/sukeyase/resourcemanage.git`。
- 真实 `SaveData/database.db` 验收前后均为 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`。
- `Backups` 670 files / 65863680 bytes；`pet-data.json` 不存在。
- 系统 Temp 仍有既有 12 个空 `grm-abi-probe-*` 目录，本轮未运行 Electron、未新增探针目录、未删除既有目录。
- `src/fun-ui` 既有脏子模块保持；桌宠冻结区零改动；未安装依赖，`test:run` 的既有 pretest 仅执行 `npm rebuild better-sqlite3`。
- 未 commit、未 push；不通过批次不进入私人 GitHub 备份。

## 五、处置

下一唯一任务为：**第23阶段｜推荐性能审计证据可复现化与原始端到端预算契约澄清**。

该任务必须保留当前 §17.3 端到端墙钟预算为权威契约，先用可留存、可复跑的诊断证据区分 CPU、Availability 与调度噪声；除非用户另行批准设计变更，不得把 Availability 从既有预算移出，不得修改性能测试、预算、timeout、Vitest 配置或生产推荐代码。Electron ABI 探针临时目录清理继续作为独立后续任务，不得混入。
