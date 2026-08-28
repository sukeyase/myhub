# 第23阶段｜分类中心 Electron 验收输出目录、证据隔离与必需检查清单修复 Codex 独立验收

验收编号：ACCEPT-131

日期：2026-08-28

结论：**通过。Round 23C 完成，允许进入第23阶段“资源页与文件夹树现状审计及分批重构设计”。**

## 1. 独立代码与范围核对

- 实际生产变化只有 `green-resources-manager/electron/window/folder-window.js` 一行：补入生产调用已使用的 `sameWindowsPath`，关闭真实文件夹窗口 `ReferenceError`；未扩展 IPC、数据库模式、主题或桌宠。
- 两个新增验收脚本为 `scripts/round23-electron-accept.cjs` 与 `scripts/round23-migration-harness.cjs`。Electron 脚本新增输出目录初始化、本轮证据 registry、逐阶段必需检查清单、失败传播、真实 Tab 证据和五类故障注入；迁移 self-test 强制隔离。
- `src/fun-ui` 是用户既有脏子模块，本轮未读取为交付证据、未修改、未暂存。
- `node --check` 两脚本均 exit 0；新增脚本扫描 `any/as any/unknown as/@ts-ignore/@ts-nocheck/debugger/私钥特征` 为 0。

## 2. ACCEPT-130 四项阻断关闭证据

1. 从两个不同且运行前不存在的 `--accept-dir` 启动真实 Electron，均由脚本自行建目录并 exit 0；每次 8 phases / 79 checks / 79 passed / 0 failed，7 个必需证据均登记为同一轮 runId，临时数据根清理为 true。
2. 五个 Electron self-test（失败检查、缺必需检查、重复检查、缺证据、致命异常）均 exit 2 / success=false；迁移 self-test 亦非零。全部自测前后正式 `results.json` 与 `migration-results.json` 哈希不变，`grm-selftest-*`/`grm-migrate-selftest-*` 终态为 0。
3. `REQUIRED_CHECKS_BY_PHASE` 覆盖全部 8 阶段；独立结果中 missingPhases、missingChecks、duplicateChecks、unexpectedCheckIds、zeroCheckPhase、missingArtifacts 均为空。
4. 真实 CDP Tab 序列第 4 项命中“新建分类”；`tab-focus-hits-new` 不再由 `.focus()` 代替，程序化可聚焦使用独立 `new-category-programmatic-focusable` 检查。

六张截图逐张检查通过：800/1100 的右栏打开与关闭状态可区分，关闭后中央入口无遮挡；1440 为左导航、中央分类馆、右详情栏三栏；树截图显示实际测试数据与层级交互证据，无空白或陈旧截图冒充。

## 3. 测试、构建与真实运行

| 门禁 | 独立结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| 分类定向测试 | 33 files / 683 passed / 0 failed |
| Electron 综合验收 | 连续两次全新目录，均 8 phases / 79 passed / 0 failed |
| 迁移 harness（Electron Node） | 3 phases / 29 passed / 0 failed |
| `npm run build` | exit 0 |
| `node scripts/check-ui-emoji.js` | exit 0 |
| Electron smoke | exit 0；真实窗口、迁移 0→8、preload 243 keys、正常退出及临时根清理通过 |
| `git diff --check` | exit 0 |

标准全量 `npm run test:run -- --reporter=dot` 的真实结果为 299 files：297 passed、2 failed；6212 passed、4 skipped、4 failed。失败为未被本轮修改触及的 `recommendation-performance.spec.ts` PERF-02/03/12 严格墙钟预算，以及高并发时 `round2c-emoji-gate` 的 5 秒子进程超时。Emoji 隔离复跑 58/58；性能隔离复跑 11 passed / 3 wall-clock failed（3081ms>3000、6759ms>6000、3204ms>3000）。按用户已登记的“运行游戏导致性能抖动”例外，本轮不修改、不放宽性能预算，也不把全量结果伪写为全绿；本次交付仅涉及验收脚本与一行已验证的窗口路径导入，不构成 Round 23C 阻断。

## 4. 数据与安全

- HEAD 与验收前本地 `backup/main` 均为 `6e1b151c3d4340211bf715f6d5c547e253c237a7`；验收执行阶段未 commit/push。
- `origin.pushurl=DISABLED`，`push.default=nothing`；私人备份 remote 为 `https://github.com/sukeyase/resourcemanage.git`。
- 真实 `SaveData/database.db` 严格保持 SHA-256 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`、450560 bytes、UTC mtime `2026-08-25T20:28:11.5803442Z`。
- 主 `Backups` 保持 670 files / 65863680 bytes；`pet-data.json` 不存在。
- `grm-test/smoke/cdp/probe/accept/migrate/selftest/migrate-selftest` 终态均为 0；桌宠冻结区无 diff；未安装依赖，未触碰真实 SaveData。

## 5. 验收裁定与下一步

ACCEPT-130 的四个实质阻断均被真实失败注入与两次干净 Electron 运行关闭；Round 23C 至此完成。下一步只允许先做“第23阶段｜资源页与文件夹树现状审计及分批重构设计”，只读审计并形成小批次设计，不得直接重构 `GenericResourceView.vue`，不得与搜索收藏、主题精修或桌宠并行实施。

本轮同时按用户新流程建立 `deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md`，并把强制读取、追加和报告规则写入 `TASK_TEMPLATE.md`。
