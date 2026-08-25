# 第23阶段｜首页分类广播失败保留与删除确认未知计数修复 Codex 独立重新验收

- 验收编号：ACCEPT-111
- 日期：2026-08-26
- 结论：**通过**
- 验收对象：`23-home-category-refresh-preservation-delete-unknown-count-rework-report.md` 及当前实际工作树

## 1. 独立结论

ACCEPT-110 的两项阻断均已关闭，且未发现新的阻断问题：

1. `useHomeCategoryEntries` 已将首次加载 `load()` 与已有快照后的 `refreshPreservingSnapshot()` 明确分离。首页分类广播改走保留式刷新；请求期间旧入口仍可用，列表返回 `ok:false`、reject 或无效结构时保留旧 `entries/status/counts/error` 并暴露非阻断 `refreshFailed`，后续成功结果原子替换快照并清除失败状态。generation 与 dispose 门禁可阻止陈旧或卸载后写回。
2. `CategoryDeleteConfirmDialog.memberCount` 已收窄为 `number | null`。`null` 使用四语言独立未知文案，真实 `0` 与正数继续按真实数字显示；`CategoryCenterView` 不再用 `?? 0` 伪造计数。

因此「分类中心工作区外壳与数据加载状态收口」批次整体完成，可以进入下一个唯一小阶段「第23阶段｜收藏馆卡片行重构与权限更多菜单同批落地」。

## 2. 实际代码与测试复核

- 实际检查了 Git 状态、完整差异和实施报告，没有按报告直接判定。
- `HomeView.vue` 的 300ms 广播防抖、alive 门禁、订阅/注销结构保持，唯一刷新入口改为 `refreshPreservingSnapshot()`。
- `round23-home-category-entries.spec.ts` 覆盖首次失败、三类保留式失败、请求中保留、失败后成功替换、陈旧 generation 和 dispose 晚到。
- `category-delete-confirm.spec.ts` 分别覆盖未知、真实 0、真实正数；`category-center-view.spec.ts` 覆盖 unknown 集成传递；工作区集成测试覆盖首页广播列表失败仍保留旧入口。
- 实施报告把 `round23-category-center-workspace.spec.ts` 当前数量写成 23，独立运行实际为 22；总数与本次独立运行一致，属于非阻断的单文件计数笔误。
- 无新增或修改 `.js` 文件，`node --check` 不适用。

## 3. 独立运行结果

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- 定向测试：9 files / 145 passed / 0 failed。
- 标准全量：291 files / 5901 passed / 4 skipped / 0 failed；测试前后独立临时根均为 0。
- Build：`npm run build`，exit 0，Vite 构建通过。
- 正式 UI Emoji 门禁：`node scripts/check-ui-emoji.js`，exit 0。
- `git diff --check`：exit 0；仅有 Git 的 LF/CRLF 提示，无补丁错误。

## 4. 安全与冻结区

- 验收时 HEAD：`47657a281ab6e96c7e8993f60b8290533cb0e17b`，未回退。
- `origin.pushurl=DISABLED`；`push.default=nothing`；私人备份 remote 为 `https://github.com/sukeyase/resourcemanage.git`。
- 真实数据库保持 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`。
- 主 Backups 保持 670 files / 65863680 bytes；`pet-data.json` 不存在。
- `grm-test-*`、`grm-smoke-*`、`grm-cdp-*` 均为 0。
- `src/fun-ui` 用户既有脏状态未纳入本轮修改；桌宠冻结区无改动；未安装依赖。

## 5. 下一准入

下一唯一任务：**第23阶段｜收藏馆卡片行重构与权限更多菜单同批落地**。只实施 Round 23C v4 设计的下一小批，不得提前进入父级选择器、分类树、右栏详情、拖拽移动、资源页重构、搜索收藏、主题精修或第24阶段。
