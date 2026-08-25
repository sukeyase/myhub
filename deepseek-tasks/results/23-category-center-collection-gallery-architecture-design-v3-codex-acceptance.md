# 第23阶段｜分类中心层级设计 v3 Codex 独立复验（ACCEPT-106）

- 日期：2026-08-25
- 结论：**不通过。** ACCEPT-105 的子树深度公式、删除提升版本和并发胜负三项问题已按方向关闭，但遍历安全上限会拒绝合法宽树，repository 错误优先级又存在自相矛盾；不得开始批 1。
- 验收对象：`results/23-category-center-collection-gallery-architecture-design.md` v3、`CURRENT-STATE.md`，以及真实分类仓储、迁移基础设施和现有测试。

## 1. 已确认关闭

- 移动合法性已经改为 `newParentDepth + subtreeHeight <= CATEGORY_MAX_DEPTH`，并把三层子树挂到非根的反例写入批 1、批 8 和批 10。
- 删除提升直接子分类已经规定同事务 `parentId` 更新、`version + 1`、统一 `updatedAt`，并补陈旧版本冲突、广播和全回滚测试矩阵。
- 并发语义已经修正为首个成功提交者生效，后续陈旧写入 `VERSION_CONFLICT`，不再采用 last-writer-wins。

## 2. 新阻断项

### P1｜固定 32 次遍历上限把合法宽树误判为损坏数据

- v3 §7.4、§7-B、风险 R8 和交接附录统一规定“所有祖先/后代遍历”使用 `CATEGORY_HIERARCHY_WALK_CAP=32`。
- 真实仓库没有自定义分类总数上限，也没有每个父分类最多 32 个子分类的约束；`createCategory` 只按最大 `sortOrder + 1` 创建。
- 因此一个根分类拥有 33 个合法叶子子分类时，计算该根的 `subtreeHeight` 若把“步数”解释为访问节点数，就会超过 32 并返回 `DATABASE_ERROR`。这是正常宽树，不是环或异常深链。
- 修订必须把“路径深度保护”和“树节点总数”分开：祖先链、单条 DFS 路径可使用深度上限和 visited；遍历整棵后代树不得用固定 32 个访问节点作为失败阈值。可使用 visited 集合保证有限表上的终止，并以事务内 `SELECT COUNT(*) FROM categories` 作为最多可访问唯一节点数的权威界限，或给出等价且不限制合法宽度的确定算法。
- 必须增加：父节点拥有 33、100 个合法叶子时 `subtreeHeight=2` 且可合法移动；宽树中嵌入环时仍 fail-closed；重复边/重复访问不重复计数；访问唯一节点数不超过事务内分类总数。

### P2｜移动校验顺序与公开错误优先级相互矛盾

- v3 §7-A 固定步骤把 `expectedVersion` 比对放在第 9 步，位于 kind、父级、环和深度之后。
- 同一段却声明错误优先级为 `CATEGORY_NOT_FOUND → VERSION_CONFLICT → CUSTOM_ONLY_OPERATION → CATEGORY_INVALID_PARENT → CATEGORY_PARENT_CYCLE → CATEGORY_PARENT_DEPTH_EXCEEDED`，这要求 version 在这些层级错误之前检查。
- 该段还允许实施时把 version 临时挪到第 3 步，意味着所谓“定稿”没有形成唯一可测试契约。
- 修订必须只保留一个顺序。建议与现有 repository 保持：形状校验在事务外；事务内读取当前行后依次 `CATEGORY_NOT_FOUND → VERSION_CONFLICT → CUSTOM_ONLY_OPERATION → INVALID_PARENT → CYCLE → DEPTH_EXCEEDED → 更新`。若选择层级错误优先，也必须同步重排唯一优先级和所有测试，不得再留实施时二选一。

## 3. 独立验证

- TypeScript：0 diagnostics。
- 分类定向：23 files / 276 passed / 0 failed。
- 标准全量：289 files / 5809 passed / 4 skipped / 0 failed。
- Build：exit 0，989 modules，5.64s。
- Emoji 与 `git diff --check`：通过。
- 无新增或修改 `.js` 文件，`node --check` 不适用。

## 4. 安全

- HEAD `80f57d91c3784371a2d512c713abf90798f588a9`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库前后保持 SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`。
- 主 Backups 670 / 65863680；pet-data 不存在；无 smoke/cdp/test 临时根；fun-ui 既有状态与桌宠冻结区保持。
- 未 commit、push、修改 remote、安装依赖或执行破坏性 Git 操作。

## 5. 下一门禁

- 下一唯一任务：**第23阶段｜分类宽树遍历安全与移动错误优先级定稿**。
- 只修订设计报告和 `CURRENT-STATE.md`；不得实施生产或测试代码。
