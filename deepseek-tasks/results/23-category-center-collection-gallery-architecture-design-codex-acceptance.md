# 第23阶段｜分类中心收藏馆架构实施前设计 Codex 独立验收（ACCEPT-104）

- 日期：2026-08-25
- 结论：**不通过。** 当前报告不能作为 Round 23C 的实施依据；不得开始“分类中心工作区外壳与数据加载状态收口”或后续任何分类中心生产改动。
- 验收对象：`results/23-category-center-collection-gallery-architecture-design.md`、其同步的 `CURRENT-STATE.md`，以及报告引用的真实分类注册表、迁移、路由、页面、文字视觉规格与测试契约。结论以独立代码扫描和命令输出为准，不采信报告自证。

## 1. 阻断项

### P1-1｜强制父子层级被排除在全部九个实施批次之外

- `MASTER-PLAN.md` 明确规定视觉基准的产品语义、信息层级和禁止事项是强制约束。
- `d-categories-target-v1-text-spec.md` 明确要求“我的分类”表达父子层级、子分类胶囊、多层嵌套、父路径、右栏子分类、父级校验与循环关系拒绝，并明确禁止退化为平铺 Tag。
- 报告虽然识别 `categories` 缺少 `parentId`，却在 §14.1 把层级推迟到九批完成后再裁决；批 9 又被定义为分类中心整体验收。按该计划执行，会在 Round 23C 宣告完成时仍确定性违反强制文字规格。
- 用户没有授权删除或延期该产品语义。返工必须把父子层级数据契约、迁移、仓储/类型/对话框/路由/广播/测试和 UI 接入纳入 Round 23C，并安排在最终整体验收之前；若确需缩减产品范围，只能先取得用户明确决定，不能由设计报告自行延期。

### P1-2｜迁移编号与现有迁移历史冲突

- 实际迁移已为 `001-initial-baseline.js`、`002-resource-activity.js`、`003-resource-folders.js`、`004-category-registry.js`、`005-folder-parent-index.js`、`006-media-groups.js`、`007-tag-search-index.js`。
- 报告 §14.1 和批次交接把新分类层级迁移命名为“migration 005”，会与已存在的 `005-folder-parent-index.js` 冲突。
- 返工设计必须从当前迁移序列推导新编号；以当前仓库为准应为 `008-category-parent-hierarchy.js`（若返工前出现新迁移，则必须重新扫描并顺延），同时写清 migration runner/user_version、旧数据全部根分类、幂等升级与失败回滚测试。

### P1-3｜批次 2 至批次 6 有意制造现有功能回退

- 报告 §14.3-R5 与交接附录明确允许批 2 移除编辑、排序、隐藏等入口，而到批 6 才用更多菜单恢复，导致多个可独立验收批次中现有能力不可达。
- 小批次必须独立可用、可回归，不得以视觉收敛为由主动制造持续数批的功能回退。
- 返工必须重排：卡片/分类行改造时同步提供受权限矩阵约束的更多菜单，或在更多菜单落地前保留一个可达的临时操作入口；任何批次结束时，创建、进入、编辑、排序、隐藏/恢复、删除的既有适用能力都不得减少。

## 2. 需同步修正的事实错误

- migration 004 实际创建 `categories`、`category_members`、`category_legacy_units`、`category_legacy_sources`、`category_pending_members` 共 5 张表，即 1 张主表 + 4 张配套表；报告写成“categories 单表 + 5 张配套表”。
- `CURRENT-STATE.md` §1 仍写 ACCEPT-102 后私人备份推送失败，但同文件稍后已记录 ACCEPT-103 提交 `b70a649` 成功推送并补齐 ACCEPT-102 链；返工同步状态时必须统一为当前真实备份状态。

## 3. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 分类相关定向测试：23 files / 276 passed / 0 failed。
- 标准全量 `npm run test:run`：289 files / 5809 passed / 4 skipped / 0 failed。
- `npm run build`：exit 0，989 modules，6.10s。
- `node scripts/check-ui-emoji.js`：exit 0。
- `git diff --check`：exit 0，仅既有 LF/CRLF 提示。
- 本轮交付没有新增或修改 `.js` 文件，`node --check` 不适用。
- 基线全绿只能证明现有仓库健康，不会消除上述设计阻断。

## 4. 数据与 Git 安全

- 验收 HEAD：`80f57d91c3784371a2d512c713abf90798f588a9`；`origin.pushurl=DISABLED`；`push.default=nothing`；私人 `backup` 指向 `https://github.com/sukeyase/resourcemanage.git`。
- 真实 `SaveData/database.db` 验收前后均为 SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`。
- 主 `Backups` 保持 670 files / 65863680 bytes；`pet-data.json` 不存在；无新增 `grm-smoke-*`、`grm-cdp-*`、`grm-test-*` 临时根。
- `src/fun-ui` 既有嵌套脏状态保持；桌宠冻结区零改动。本轮未 commit、push、改 remote、reset、checkout、restore、clean、stash，也未安装依赖。

## 5. 返工门禁

- 下一唯一任务：**第23阶段｜分类中心父子层级契约、迁移序列与无回退批次重排设计修订**。
- 只修订设计报告和 `CURRENT-STATE.md`；不得修改生产代码、测试、样式、语言文件、IPC、数据库或迁移，不得开始 Round 23C 实施。
- 修订报告必须给出父子层级的完整行为矩阵：允许的父级 kind、最大深度或无限层级策略、环检测、同级命名、根级/同级排序、隐藏继承、移动父级、删除有子项时的确定策略、面包屑与返回、搜索父路径、跨窗口广播、冲突与回滚、旧数据升级和测试矩阵。
- 修订后的所有实施批次必须使用明确语义标题，且每批结束都保持现有功能可达；最终整体验收必须位于父子层级落地之后。
