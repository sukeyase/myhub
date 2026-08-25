# 第23阶段｜分类中心父子层级契约与无回退批次设计 v2 Codex 独立复验（ACCEPT-105）

- 日期：2026-08-25
- 结论：**不通过。** ACCEPT-104 的三项原阻断已按方向修订，但新增层级契约仍有两项会破坏树结构与乐观并发的 P1；不得开始批 1“分类父子层级数据契约与迁移008仓储落地”。
- 验收对象：原地覆盖后的 `results/23-category-center-collection-gallery-architecture-design.md`（Round 23C 设计 v2）、`CURRENT-STATE.md`，以及真实迁移 runner、分类 repository、IPC handler、preload、共享类型和现有测试。

## 1. 已确认关闭的 ACCEPT-104 问题

- 父子层级已纳入 Round 23C，迁移、仓储、类型、对话框、中央树、面包屑、右栏子分类、广播和最终 Electron 验收均安排在批 10 整体验收之前。
- 迁移目录重新扫描正确，当前最新为 `007-tag-search-index.js`；新迁移按当前序列定为 `008-category-parent-hierarchy.js`，并保留实施前再次顺延门禁。
- 批次改为 10 个明确语义标题；卡片行与更多菜单在批 3 同批落地，不再允许批次间功能不可达。
- migration 004 表数与 ACCEPT-103 私人备份事实已经修正。

## 2. 本轮新增阻断项

### P1-1｜移动带后代节点时没有校验整棵子树的新最大深度

- v2 §7.3 只规定 `parentDepth + 1 > 3` 时拒绝；该公式只校验被移动节点自身，不包含它的后代。
- 反例：已有合法三层子树 `A(根) → B → C`。把 A 移到另一个根 X 下时，A 的新深度为 2，按现公式通过；但 B/C 变为 3/4 层，最终产生违反 `CATEGORY_MAX_DEPTH=3` 的树。
- §7.8、`eligibleParentsOf`、批 1 repository 测试和批 8 移动测试均只写“深度合规/深度超3”，没有锁定整棵子树高度。
- 必须定稿为：计算被移动节点的 `subtreeHeight`（叶节点为 1），仅当 `newParentDepth + subtreeHeight <= CATEGORY_MAX_DEPTH` 才允许；移动到根时 `newParentDepth=0`。UI 候选过滤和 repository 事务内权威校验必须使用同一数学口径，后端仍为最终门禁。
- 必须增加至少三类测试：叶节点合法移动；两层子树合法移动；三层子树挂到非根导致最深后代变四层并原子拒绝，原 parentId/version/排序全部不变。

### P1-2｜删除提升子分类未规定被修改子行的 version/updatedAt 语义

- v2 §7.10 规定删除父分类时直接子分类 `parentId` 上移，却没有规定这些实际被修改行的 `version` 和 `updatedAt` 必须同步更新；批 1 测试也只检查提升与成员保全。
- 现有分类仓储使用逐行 `version` 作为乐观并发权威。提升操作改变了子分类结构身份；若版本不递增，另一窗口持有的旧 `expectedVersion` 仍可能在结构变化后通过，破坏陈旧写入门禁。
- 必须定稿为：同一 IMMEDIATE 事务中，所有被提升的直接子分类执行 `parentId = deleted.parentId, version = version + 1, updatedAt = now`；随后删除父分类。整批失败必须完整回滚。
- 测试必须断言：每个直接子分类只递增一次；非直接后代不额外递增；`updatedAt` 更新；提升后使用旧 expectedVersion 更新/移动子分类得到 `VERSION_CONFLICT`；广播后的权威重载获得新版本；删除事务任一步失败时所有 parentId/version/updatedAt 均回滚。

## 3. P2 契约文字错误

- v2 §7.14 写“并发移动同一节点：后写者胜，先写者收 VERSION_CONFLICT”。真实 `category-repository.js` 在事务内先比较 `row.version === expectedVersion`：先成功提交者递增版本，后续携带旧版本的写入才收到 `VERSION_CONFLICT`。
- 修订为“首个成功提交者生效；后续陈旧写入失败并回滚本地、整表重载”。测试必须按真实时序命名，不能继续使用“后写者胜”。

## 4. 独立工程验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 分类相关定向：23 files / 276 passed / 0 failed。
- 标准全量 `npm run test:run -- --silent=passed-only`：289 files / 5809 passed / 4 skipped / 0 failed。
- `npm run build`：exit 0，989 modules，5.53s。
- `node scripts/check-ui-emoji.js`：exit 0。
- `git diff --check`：exit 0，仅既有 LF/CRLF 提示。
- 本轮无新增或修改 `.js` 生产文件，`node --check` 不适用。
- 现有仓库全绿仅证明基线健康；尚未实施的层级契约不会由现有测试发现，不能抵消上述设计阻断。

## 5. 数据与 Git 安全

- HEAD：`80f57d91c3784371a2d512c713abf90798f588a9`；`origin.pushurl=DISABLED`；`push.default=nothing`；私人 `backup` 远端保持。
- 真实 `SaveData/database.db` 前后均为 SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`。
- 主 `Backups` 保持 670 files / 65863680 bytes；`pet-data.json` 不存在；无新增 `grm-smoke-*`、`grm-cdp-*`、`grm-test-*` 临时根。
- `src/fun-ui` 既有脏状态和桌宠冻结区保持；未 commit、push、改 remote、reset、checkout、restore、clean、stash，也未安装依赖。

## 6. 下一门禁

- 下一唯一任务：**第23阶段｜分类子树移动深度与提升版本并发契约修订**。
- 只允许原地修订 v2 设计报告并同步 `CURRENT-STATE.md`；不得实施迁移、repository、类型、UI 或测试代码。
- 修订时新增“ACCEPT-105 问题关闭对照表”，精确覆盖子树高度公式、删除提升版本语义、事务回滚、并发先后顺序及相应测试断言。
