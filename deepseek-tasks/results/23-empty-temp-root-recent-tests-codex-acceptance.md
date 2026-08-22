# 第23阶段｜启动器空临时根拒绝与最近浏览测试覆盖恢复 Codex 独立验收

- 日期：2026-08-22
- 验收编号：ACCEPT-063
- 结论：**本轮代码与测试修复通过；第23阶段后续实施门禁仍未解除。** ACCEPT-062 的 P1-1、P1-2 已关闭。数据库字节基线与 CURRENT-STATE 历史完整性仍需用户明确决定，在此之前不得进入「首页资源选择状态与右栏开关接线」。

## 独立结论

### 已关闭：空或无效临时数据根统一 fail-closed

- `scripts/electron-dev.cjs` 以 `tempDataRequested`、校验后的 `tempData` 和 `isolateMisuse` 区分“未请求隔离”“有效隔离”“请求隔离但输入无效”。
- Codex 独立执行参数矩阵，确认 `--temp-data=`、仅空白等号值、独立空串/空白、后跟 `--smoke`、相对路径以及空环境变量均得到 `tempData=null / isolateMisuse=true`。
- 有效绝对 CLI 路径得到规范化后的绝对路径；有效 CLI 可以覆盖无效环境变量；无效显式 CLI 不会被有效环境变量掩盖。
- `runLaunch` 在生产构建检查、Vite 和 Electron 启动之前返回退出码 2。真实 CLI 假进程测试确认全部无效输入不启动 Electron，合法绝对路径仍能正确注入环境。

### 已关闭：最近浏览测试覆盖恢复

- `round23-home-recent-strip.spec.ts` 当前独立计数为 55 个 `it`，不再是 ACCEPT-062 的 49 个。
- 未找到逐字前像时，实施方按 ACCEPT-062 明确允许的方案新增了 6 个行为等价用例，并在报告中如实标注“新增等价覆盖、非原文恢复”。
- 六个用例分别覆盖刚刚、分钟、小时、昨天、多天、非法/未来时间回退，并对四语言输出、插值数字和异常文本作行为断言；既有综合键树与五档时间契约仍保留。
- 首页挂载、活动身份、水合失败、重试、代次、卸载、过滤和点击只选择契约未倒退。

## 独立验证

- `node --check scripts/electron-dev.cjs`：exit 0。
- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 核心定向：4 files / 118 passed / 0 failed，其中 launcher 27、recent strip 55、category entries 30、data-root isolation 6。
- 首页相关：8 files / 269 passed / 0 failed。
- 标准全量：275 files / 5428 passed / 4 skipped / 0 failed。
- `npm run build`：exit 0，939 modules，5.26s。
- `git diff --check`：exit 0；只有既有 LF/CRLF 提示，无 whitespace error。
- 本轮新增/修改的 JavaScript 类生产文件只有 `scripts/electron-dev.cjs`，已执行 `node --check`；其余范围文件为 TypeScript/Markdown。
- 未运行真实 Electron smoke 或 CDP；定向测试使用假 Vite、假 Electron和独立临时目录，足以验证本轮启动器 fail-closed，且避免在数据库基线未决时扩大风险。

## 安全核对

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 当前真实数据库在本次验收前后保持：SHA-256 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A`，446464 bytes，UTC mtime `2026-08-22T06:49:23.0632836Z`。该值仍只是事故后的观察值，**未采纳为新基线**；旧锁定基线仍为 `93244A...`。
- Backups 保持 670 files / 65863680 bytes；最新仍为 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`。
- `pet-data.json` 不存在；本轮交付范围没有桌宠文件；没有本轮新增的 grm smoke/CDP 临时目录或 tmp/orig/rej 产物。仓库中既有 `results/02-result.md.bak` 不是本轮产生。
- 未 commit、push、publish、PR；未执行 reset/checkout/restore/clean/stash；未运行 npm install/npm ci；长期脏工作树保留。

## 尚未解除的阶段门禁

1. 用户尚未决定：提供原 `93244A...` 数据库副本，还是授权把当前 `165FC9...` 观察值登记为新的真实数据库基线。
2. 用户尚未决定：是否接受 CURRENT-STATE 第 5～8 节历史无法逐字恢复，以当前第 1～4 节和既有独立验收报告作为新的文档交接起点。

这两项属于事故后的产品数据与文档基线授权，DeepSeek 和 Codex 都不得代替用户决定。ACCEPT-063 只放行本轮修复，不放行 23A-10。

## 下一步

下一任务标题为：**第23阶段｜数据库与状态文档基线决策登记**。该任务仅能在用户给出明确选择后执行，且只能登记授权与更新文档，不得修改数据库字节、不得开始首页选择状态或右栏代码。登记完成后仍需 Codex 独立验收，才可决定是否进入后续 UI 小阶段。
