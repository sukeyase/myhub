# 第23阶段｜分类宽树遍历安全与移动错误优先级定稿 Codex 独立复验

- 验收编号：ACCEPT-107
- 日期：2026-08-25
- 验收对象：`results/23-category-center-collection-gallery-architecture-design.md` v4 与 `CURRENT-STATE.md` 同步
- 结论：**通过**

## 1. 独立结论

ACCEPT-106 的两项阻断已关闭，Round 23C 实施前设计现在具备唯一、可执行、可测试的契约，可以进入报告 §15 的首个小批次「第23阶段｜分类父子层级数据契约与迁移008仓储落地」。本次只批准批 1，不批准并行或提前进入批 2～10、23D、23E、第24阶段或桌宠。

## 2. 阻断关闭证据

### 2.1 合法宽树不再被固定遍历上限误拒

- v3 的固定 32 步/节点上限已明确全文作废；设计不再定义 `WALK_CAP` 类常量。
- `CATEGORY_MAX_DEPTH=3` 只限制路径深度，不限制分类总数或单父级宽度。
- 祖先链与后代树均使用 `visitedIds`；唯一节点访问安全上界取同一 IMMEDIATE 事务快照中的 `SELECT COUNT(*) FROM categories`，它只是有限表终止保护，不是产品数量上限。
- 后代队列携带 `nodeId + relativeDepth`，`subtreeHeight` 取最大相对深度；33/100 个直接叶子的父分类高度均为 2。
- 批 1、批 5、批 8、批 10 均写入宽树与损坏环测试门槛，其中批 1 明确要求真实构造不少于 33 和 100 个直接叶子的夹具。

### 2.2 移动校验顺序已成为单一契约

- 事务外形状错误固定返回 `INVALID_INPUT` 且零触库。
- 事务内顺序固定为：读取当前行 → `CATEGORY_NOT_FOUND` → `VERSION_CONFLICT` → `CUSTOM_ONLY_OPERATION` → `CATEGORY_INVALID_PARENT` → 环检测 → 目标父深度 → 子树高度 → `CATEGORY_PARENT_DEPTH_EXCEEDED` → 其他字段业务校验 → 原子更新与版本递增。
- `VERSION_CONFLICT` 明确先于全部新增层级语义错误；组合错误测试名称和预期返回已逐项列明。
- 设计删除了“实施期允许调整”的选择空间；真实代码若迫使顺序改变，必须停止实施并重新设计验收。
- 删除提升的直接子分类 `version+1/updatedAt`、整棵子树最大深度公式及“首个成功提交者生效”的乐观并发语义继续保持，不因 v4 修订而回退。

## 3. 范围与真实仓库核对

- 工作树中应用生产代码、测试、IPC、迁移、配置均无本轮修改；仅设计/状态/验收文档变化，`src/fun-ui` 为用户既有脏子模块且保持原样。
- 实际迁移目录仍为 001～007，新迁移使用 `008-category-parent-hierarchy.js` 正确。
- 现有 `category-repository.js` 的更新路径确实在 IMMEDIATE 事务内读取当前行后比较 `expectedVersion`，v4 的 `VERSION_CONFLICT` 优先纪律与真实实现一致。
- 十个实施批次均使用语义标题；没有 C1/C2 一类含糊命名。批 1 白名单、冻结区、行为连续性与后续批准入清晰。
- 本轮无新增或修改 JavaScript，`node --check` 不适用。

## 4. 独立运行验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 分类定向测试：23 files / 276 passed / 0 failed。
- `npm run test:run -- --silent=passed-only`：289 files / 5809 passed / 4 skipped / 0 failed。
- `npm run build`：通过，989 modules，6.49s。
- `node scripts/check-ui-emoji.js`：通过。
- `git diff --check`：通过。

## 5. 数据与 Git 安全

- 验收前后 HEAD：`80f57d91c3784371a2d512c713abf90798f588a9`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db` 前后完全一致：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`；446464 bytes；UTC mtime `2026-08-23T08:43:58.4133014Z`。
- `Backups`：670 files / 65863680 bytes，不变。
- `pet-data.json` 不存在；桌宠冻结区零改动。
- 测试使用内存库或独立临时目录；本轮没有新增 `grm-*` 残留、项目内 tmp/orig/rej/coverage/调试产物。

## 6. 准入决定

Round 23C v4 设计由 ACCEPT-107 通过。下一唯一任务是：

**第23阶段｜分类父子层级数据契约与迁移008仓储落地**

只实施 v4 报告 §15 批 1；完成后必须停下等待 Codex 独立验收，不得提前开始分类中心工作区外壳或任何后续批次。
