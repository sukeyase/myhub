# 第23阶段｜分类中心 Electron 验收脚本失败传播与真实交互证据修复 Codex 独立重新验收

验收日期：2026-08-28
验收编号：ACCEPT-130
结论：**不通过。** 生产修补、分类功能、迁移行为、真实 Electron 交互、TypeScript、全量测试与 Build 均未发现回归，但验收脚本和交付证据仍存在可复现的门禁缺口与证据污染，尚不能宣布 Round 23C 完成，也不得进入 Round 23D/23E。

## 1. 已独立确认成立

- `electron/window/folder-window.js` 仅补入 `sameWindowsPath` 的既有工具导入；真实 Electron 综合验收可由产品入口打开第二个窗口，两窗口各收到一次分类广播，销毁第二窗口后主窗口继续收到广播。该一行生产修补方向正确。
- 预先创建独立 `--accept-dir` 后，`round23-electron-accept.cjs` 独立运行得到 8 phases / 73 checks / 73 passed / 0 failed / success=true；中央 A/B/C 展开、折叠恢复、800/1100 抽屉关闭重开、1440 三栏、Enter/Space、焦点样式和两窗口广播均在真实 Electron 中执行。
- 两个 `--self-test-failure-propagation` 均独立返回 exit 2，`success=false`；不会启动真实 Electron 或触碰真实 SaveData。
- 迁移 harness 以项目 Electron Node 模式独立运行得到 3 phases / 29 checks / 29 passed / 0 failed；系统 Node 直接运行因当前 `better-sqlite3` 为 Electron ABI 121 而得到 ABI 137/121 不匹配，不能据此判定迁移逻辑失败。
- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 分类相关 29 文件在标准 `npm run test:run` 的 Node ABI 重建后独立定向运行：29 files / 619 passed / 0 failed。实施报告的 637 数量不是本轮可复现口径，但所有这些文件均通过。
- 标准全量：299 files / 6216 passed / 4 skipped / 0 failed。
- Build：exit 0，1018 modules，6.23s；Emoji 门禁、两个新增脚本 `node --check` 与 tracked `git diff --check` 均通过。
- 可信 `electron-smoke.cjs`：真实 Electron 29.4.6 窗口、临时库迁移 0→8、preload 243 keys、页面加载、正常退出和临时根清理全部通过。

## 2. P1：干净输出目录不能生成截图

文件：`green-resources-manager/scripts/round23-electron-accept.cjs`。

- `capture()` 直接 `fs.writeFileSync(path.join(args.acceptDir, name), ...)`，但正常模式在第一张截图前没有 `fs.mkdirSync(args.acceptDir, { recursive: true })`。
- Codex 对一个全新、此前不存在的隔离 `--accept-dir` 独立运行时，六张截图全部得到 `ENOENT`。脚本最终正确地因 `missingArtifacts` 返回 exit 3，但这意味着报告宣称的“任意独立输出目录可完整验收”不成立；它只在目录已由外部预建时成功。
- Codex 预建第二个隔离目录后同一脚本 73/73、exit 0，证明根因是输出目录初始化，而不是产品交互失败。

修复要求：解析参数后、任何截图或结果写入前，由脚本自身创建并验证 `acceptDir`；不得要求调用者预建目录。新增安全自测或隔离验证，必须从不存在的目录开始，并断言六张截图及 `results.json` 均生成且非空。

## 3. P1：交付迁移证据被 self-test 覆盖

交付文件 `deepseek-tasks/results/23-category-accept-run/migration-results.json` 当前不是报告所述的 29/29 成功结果，而是：

- expectedPhases/actualPhases 均为 `self-test`；
- totalChecks=1、passedChecks=0、failedChecks=1、success=false；
- 唯一检查为 `intentional-failure`。

因此 CURRENT-STATE 与两份实施报告把该路径登记成“29 pass”属于事实错误。正常迁移独立复跑虽然通过，但交付目录中的权威原始证据已经被 self-test 覆盖，必须重新生成。self-test 必须默认写到独立临时目录，或者明确禁止与正式证据目录共用；正式验收最后一步应重新写入 29/29 的 `migration-results.json`。

## 4. P1：关键阶段仍未绑定必需检查清单

`createRecorder.finalize()` 只验证：预期 phase 名存在、全局 `totalChecks>0`、没有已记录的 false check、产物存在和临时根已清理。它没有为每个 phase 声明并核对必需 check ID。

后果是：一个关键 phase 只要先调用 `recorder.phase(name)`，随后因分支遗漏或内部异常只写 `info`、零检查，`missingPhases` 仍为空；其他阶段提供的检查使全局 `totalChecks>0`，汇总仍可能成功。多窗口阶段的内部 `catch` 仍采用 `p.info('multi-window-error', ...)`，虽然当前代码之后用 `two-real-window-reconciliation=false` 兜住已知路径，但门禁仍依赖手工补写检查，未形成“必需证据缺一项即失败”的结构性保证。

修复要求：为八个 phase 定义稳定的 required check IDs（至少包括本轮强制交互项），`finalize()` 计算 `missingChecks`、`duplicateChecks` 与 `unexpectedCheckIds`；任一缺失或重复即 `success=false`、非零退出。self-test 至少加入“phase 存在但必需 check 缺失”的故障注入并验证非零。

## 5. P1：Tab 检查命名与实际证据不一致

- `tab-focus-hits-new` 的实际 pass 条件是 `newBtn.focus(); document.activeElement === newBtn`，不是 25 次真实 Tab 序列是否经过新建分类按钮。
- 交付 JSON 自己记录 `inTabOrder:false`，但该 check 仍为 pass；报告也明确承认按钮未进入默认顺序 Tab 序列。
- 程序化 `.focus()` 与 Enter/Space 可激活证明“可被脚本聚焦和激活”，不能证明键盘用户能通过 Tab 到达。把它命名为 `tab-focus-hits-new` 会制造错误验收语义。

修复要求：二选一，但必须诚实且与产品无障碍要求一致：

1. 修复实际页面，使新建分类按钮能由真实顺序 Tab 到达，并让 `tab-focus-hits-new` 只以 `tabLog` 中真实出现该按钮身份为通过；或
2. 若设计明确不要求它进入当前顺序 Tab 路径，则删除/重命名该断言，不得声称 Tab 命中，并提供另一个真实键盘导航入口及对应产品/设计依据。仅 `.focus()` 不得作为 `tab-focus-hits-*` 通过条件。

## 6. 安全与数据

- 验收前后 HEAD 与本地 `backup/main` 均为 `6e1b151c3d4340211bf715f6d5c547e253c237a7`；因不通过未 commit、未 push。
- `origin.pushurl=DISABLED`、`push.default=nothing`，私人 `backup` URL 未改变。
- 真实 database.db 保持 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7` / 450560 bytes / UTC `2026-08-25T20:28:11.5803442Z`。
- 主 Backups 保持 670 files / 65863680 bytes；pet-data.json 不存在。
- 全部 Codex 隔离输出和 `grm-test/smoke/cdp/probe/accept/migrate-*` 临时根在验收后清理；真实 SaveData 未被测试修改。
- `src/fun-ui` 用户既有脏子模块未触碰；桌宠冻结区零改动。

## 7. 裁定

ACCEPT-130 不通过。保留一行生产修补及已完成的脚本主体，但必须关闭输出目录初始化、正式迁移证据污染、必需 check 清单和 Tab 证据语义四项阻断。下一唯一任务：**第23阶段｜分类中心 Electron 验收输出目录、证据隔离与必需检查清单修复**。通过前不得进入 Round 23D/23E、第24阶段或桌宠。
