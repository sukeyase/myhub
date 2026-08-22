# 第23阶段｜新文档基线与私人 GitHub 备份规则重建 工作报告

- 日期：2026-08-22
- 阶段：第 23 阶段（文档与数据库安全门禁收口）
- 任务性质：纯文档重建与政策登记，不创建远程仓库、不 commit、不 push、不上传任何文件、不运行 Electron/CDP/测试/Build/npm。
- 权威方案：`deepseek-tasks/MASTER-PLAN.md`
- 状态：已完成实施，等待 Codex 独立验收；不得进入「第23阶段｜首页资源选择状态与右栏开关接线」（23A-10）。

---

## 1. 用户授权原文（本次登记的决策）

用户于本任务中明确作出的决定如下（节选与本次任务直接相关原文）：

1. **用户接受当前 `CURRENT-STATE.md` 第1～4节、`MASTER-PLAN.md` 和已有实施/验收报告作为新的文档交接基线。**
2. **用户不再要求恢复已经丢失的旧第5～8节逐字原文。**
3. **用户要求根据现存可核实资料建立新的第5～8节结构。**
4. **用户允许后续把项目代码上传至 GitHub 用于备份，但远程仓库必须是私人仓库。**
5. **本轮只登记和设计私人备份规则，不创建远程仓库、不 commit、不 push、不上传任何文件。**
6. **用户尚未决定是否把当前 `database.db` 的 `165FC9...` 观察值登记为新的数据库安全基线，因此本轮不得替用户决定，也不得进入后续 UI 实施。**

以上第 1～3 条构成“新文档基线”授权；第 4～5 条构成“私人 GitHub 备份规则”授权；第 6 条构成“数据库基线仍未决定”的明确保留。本轮严格只做登记与设计，不越权执行任何代码、数据库或 Git 写操作。

---

## 2. 新文档基线的定义

新的文档交接基线由三部分共同构成：

- **`deepseek-tasks/CURRENT-STATE.md` 第1～4节**：当前定位、不得遗忘的用户决策、最新视觉基准、最新可核实工程证据（含 ACCEPT-061/062/063 等既有独立验收结论）。
- **`deepseek-tasks/MASTER-PLAN.md`**：唯一有效的后续开发方案与阶段总览。
- **既有实施报告与 Codex 验收报告**（`deepseek-tasks/results/*`）：作为每项工作的历史证据与验收记录。

基线声明要点：

- 旧第5～8节**逐字原文已经无法可靠恢复**（多次整文件截断后无可靠前像）。
- 用户于 2026-08-22 明确接受上述第1～4节、MASTER-PLAN、既有实施报告、既有 Codex 验收报告作为新的文档交接基线。
- 新建立的第5～8节是**依据现存证据重建的新结构**，**不是旧原文的恢复**。
- 旧报告中的历史结论**继续有效**，不因文档基线重建而被覆盖。
- **不得声称恢复了无法核实的旧文字。**

---

## 3. 新第5～8节的章节结构及证据来源

| 章节 | 标题 | 内容 | 证据来源 |
|---|---|---|---|
| §5 | 当前风险与安全基线 | 数据库基线待决定、测试隔离、GitHub 私人备份规则、Git 工作树、桌宠冻结、当前工程风险 | `CURRENT-STATE.md` §1（数据库/状态决策待定）、§4（ACCEPT-061/062/063）、`MASTER-PLAN.md` §2（永久安全约束）、`results/23-empty-temp-root-recent-tests-codex-acceptance.md` |
| §6 | 下一唯一任务与准入门禁 | 当前唯一允许的下一项工作是文档与数据库安全门禁收口；数据库决定未完成前不得进入 23A-10；GitHub 私有首次备份为独立任务；三种下一任务语义化标题 | `results/23-empty-temp-root-recent-tests-codex-acceptance.md`（尚未解除的阶段门禁）、`results/23-database-isolation-state-recovery-codex-acceptance.md`、`results/23-home-category-entries-codex-acceptance.md` |
| §7 | 阶段状态总表 | 第21～29阶段状态、语义标题、准入或剩余工作 | `MASTER-PLAN.md` §5（阶段总览）、§6～§14（各阶段）、`results/21-core-final-implementation-report.md`、`results/21-core-final-fix1-report.md`、`results/22-round22c3/22c4/22c5/22c7-fix2-report.md` |
| §8 | 决策与调整日志 | “历史索引说明” + 2026-08-22 首条语义化决策记录 | 本次用户决定；`CURRENT-STATE.md` 既有 §8 同步惯例（见 22C3/22C4/22C5/22C7-fix2 各报告“文档同步”节） |

**哪些内容属于证据重建：**

- 第5节的前五项（数据库基线、测试隔离、GitHub 私人备份规则、Git 工作树、桌宠冻结）均来自可核实的现存证据：既有验收报告的数据库/Backups/pet-data 指纹、MASTER-PLAN 永久安全约束、本次用户的私人仓库决定。
- 第7节阶段状态表逐项对照 `MASTER-PLAN.md` 的真实标题与顺序，未猜造完成状态。

**哪些内容明确无法恢复：**

- 旧第5～8节（文档基线事故前）的**逐字原文**不可恢复；既有报告中多处如实披露“未找到可靠完整前像、不猜造历史”。本重建仅提供新结构的语义与证据映射，**不声称复现旧原文的任何逐字内容**。

---

## 4. MASTER-PLAN 的 GitHub 私人备份政策修改

`MASTER-PLAN.md` `§2 永久安全约束` 原有一条“私人项目，禁止 commit、push、publish、创建 PR 或上传 GitHub”。因用户改变 GitHub 安全政策，已做最小同步；同步后为：

- 默认禁止任何未验证远程上传。
- 用户允许使用 GitHub 私人仓库作为代码备份。
- 首次使用前必须验证仓库 visibility 为 PRIVATE。
- 必须完成敏感文件、Git 跟踪文件、历史和 `.gitignore` 审计。
- SaveData、database.db、Backups、pet-data、凭据、用户资源和临时数据永远禁止上传。
- 没有准确仓库地址和私人属性验证时保持 pushurl=DISABLED、push.default=nothing。
- 私人仓库首次上传必须独立实施和独立验收。
- 禁止自动创建公开仓库。
- 禁止把历史报告中的旧“禁止 GitHub”措辞改成当时不存在的新政策；历史报告保持原样。

阶段数量、阶段顺序和产品范围均未改变。第 28 阶段“仍禁止上传 GitHub、发布或自动更新到公网”已按同一政策最小澄清：其指向的是**成品发布 / 公网自动更新**仍禁止；源码如需备份，仅允许经 §2 验证的私人仓库。历史结果报告的旧措辞保持原样，未做任何改写。

---

## 5. 私人仓库首次备份前的安全门禁

在获得准确远程仓库地址并把仓库 visibility 验证为 PRIVATE 之前，任何 GitHub 操作都被禁止；`origin.pushurl=DISABLED`、`push.default=nothing` 保持不变。首次备份任务必须独立实施与独立验收，且上传前必须完成以下审计：

- 当前索引中的跟踪文件（`git ls-files`）。
- Git 历史是否已经包含敏感数据。
- `.gitignore` 是否覆盖敏感目录。
- 大文件和二进制资产。
- remote URL。
- 仓库 visibility（必须经工具或 API 实际验证为 PRIVATE，不得凭名称或口头描述）。
- 待上传 diff。

禁止上传清单：SaveData、database.db、Backups、pet-data.json、`.env`、凭据、Token、Cookie、用户文件、临时数据根、CDP 数据、日志、崩溃转储、node_modules、dist 和测试生成物。私人仓库不能替代本地数据库备份；数据库与用户资源仍禁止上传。每次 push 前必须先确认没有意外包含真实数据。

---

## 6. 数据库基线仍未决定的明确说明

- **原锁定基线**（事故前绝对基线）：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`。
- **当前只读观察值**：SHA-256 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A`，446464 bytes，UTC mtime `2026-08-22T06:49:23.0632836Z`。
- 用户**尚未授权**采用当前观察值。
- 在用户明确决定前，**不得**把 `165FC9...` 写成权威数据库基线。
- **不得**覆盖、恢复、迁移、VACUUM 或以任何方式修改真实数据库。

本轮保持只读核验，未采用、未覆盖、未修改任何数据库字节。

---

## 7. 实际修改文件

严格符合白名单，仅三份文档：

| 文件 | 操作 | 说明 |
|---|---|---|
| `deepseek-tasks/CURRENT-STATE.md` | 局部增量补丁 | 开头插入“文档基线声明”；末尾新增第5～8节 |
| `deepseek-tasks/MASTER-PLAN.md` | 局部增量补丁 | §2 GitHub 私人备份政策最小同步；§28 一行最小澄清；修订日期更新 |
| `deepseek-tasks/results/23-document-baseline-private-github-policy-report.md` | 新增 | 本报告 |

**未修改**：任何生产代码、测试、package.json、package-lock.json、tsconfig、vite 配置、SaveData、database.db、Backups、Git 历史、Git remote、Git push 配置、App.vue、GenericResourceView.vue、首页/右栏/主题/批量导入代码、桌宠冻结区、任何既有结果报告。

---

## 8. 未执行的代码、数据库和 Git 操作

- 未运行 Electron、CDP、测试、Build 或任何 npm 命令。
- 未创建 GitHub 仓库。
- 未修改任何 Git remote（`origin` fetch 保持不变；`pushurl=DISABLED` 保持不变）。
- 未 commit；未 push；未 publish；未创建 PR。
- 未执行 reset / checkout / restore / clean / stash。
- 未覆盖、恢复、迁移、VACUUM 或修改任何数据库字节。
- 未修改或创建 `pet-data.json`。
- 未新增任何临时产物、日志或调试文件。

---

## 9. Git、数据库、Backups、pet-data 只读核验结果

| 核验项 | 结果 |
|---|---|
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） |
| `git config --get remote.origin.pushurl` | `DISABLED`（未变） |
| `git config --get push.default` | `nothing`（未变） |
| `git remote -v` | fetch `https://github.com/klsdf/GreenResourcesManager.git`；push `DISABLED` |
| `git diff --check` | exit 0，无 whitespace error |
| database.db SHA-256 | `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A`（当前观察值，未采纳） |
| database.db 大小 | 446464 bytes |
| database.db UTC mtime | `2026-08-22T06:49:23.0632836Z` |
| Backups 文件数 | 670 files |
| Backups 总大小 | 65863680 bytes |
| Backups 最新文件 | `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z` |
| `pet-data.json` | 不存在（`SaveData/Settings/pet-data.json` Test-Path = False） |
| 本轮实际修改文件是否符合白名单 | 是；严格为上述三份文档 |
| 是否创建 GitHub 仓库 / 修改 remote / commit / push | 均未执行 |
| CURRENT-STATE 第1～4节 | 未被整体覆盖或截断（本次仅在前部插入声明块、在末尾追加第5～8节） |

---

## 10. 下一任务的语义化标题和准入条件

- **当前唯一允许的下一项工作**：文档与数据库安全门禁收口。
- 数据库基线决定仍缺失；在数据库决定完成并经过 Codex 独立验收前，不得开始「第23阶段｜首页资源选择状态与右栏开关接线」（23A-10）。
- GitHub 私人仓库首次备份必须是独立任务，不能与 UI 实施合批。
- 依据用户下一步的选择，下一任务命名如下：
  - 若用户授权当前数据库为新基线：**「第23阶段｜真实数据库新基线只读登记」**。
  - 若用户提供原数据库副本：**「第23阶段｜原数据库副本真实性核验」**。
  - 若用户先要求建立 GitHub 备份：**「私人 GitHub 备份仓库安全建立与首次上传」**。
- 不使用 C1、C2 等含糊任务标题。
- 准入条件：任何下一开发任务都必须先由用户完成相关基线决定，且通过 Codex 独立验收后方可放行。

---

## 11. 结论

本轮为纯文档任务：完成了新文档基线的登记（旧第5～8节不再追求逐字恢复，接受现有第1～4节、MASTER-PLAN 与既有报告为基线），重建了 CURRENT-STATE 第5～8节（风险与安全基线、下一唯一任务与准入门禁、阶段状态总表、决策与调整日志），并把 GitHub 安全策略从“绝对禁止上传”调整为“只允许上传到经过验证的私人仓库”。数据库基线仍未决定，未采用 `165FC9...`。未创建仓库、未修改 remote、未 commit、未 push、未上传任何文件，未进入任何 UI 实施。

**等待 Codex 独立验收。**
