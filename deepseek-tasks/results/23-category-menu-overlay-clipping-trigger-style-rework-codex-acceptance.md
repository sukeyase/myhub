# 第23阶段｜分类更多菜单浮层裁切与触发器样式修复 Codex 独立重新验收

- 验收编号：ACCEPT-113
- 日期：2026-08-26
- 总体结论：**不通过，等待用户裁定真实数据库基线**
- 代码结论：**通过**
- 验收对象：`23-category-menu-overlay-clipping-trigger-style-rework-report.md` 与当前实际工作树

## 1. 结论

ACCEPT-112 的两个代码阻断已经关闭：更多菜单通过 Teleport 成为 `document.body` 直接子节点，以 fixed 坐标脱离卡片 `overflow:hidden` 与 opacity stacking context；触发器完整样式由 `CategoryMoreMenu.vue` 自身 scoped style 所有。定位、边界、Teleport 内外点击、键盘、对话框焦点接管和监听器清理均通过真实挂载测试。

但整体验收不能放行：ACCEPT-112 验收结束时独立核对的授权数据库基线仍为 `A332...90D2F / 446464 / 2026-08-23T08:43:58.4133014Z`，本轮开始时已变为新的未授权指纹 `97BE...87EF7 / 450560 / 2026-08-25T20:28:11.5803442Z`。该变化不是本轮测试造成，但发生在两轮验收之间，且当前没有用户授权将其登记为新基线，也没有原基线副本可供核对。因此不 commit、不 push，不进入下一功能小阶段。

## 2. 代码复核

- `CategoryMoreMenu.vue` 使用 `<Teleport to="body">`；菜单面板实际为 body 直接子节点，不再位于 `.category-card` 裁切祖先内。
- 定位使用 trigger/menu 的 `getBoundingClientRect()` 和 fixed `top/left`；支持下方优先、空间不足向上、左右视口夹取、resize 与 capture scroll 重定位。
- 外部点击同时排除 `rootEl` 和 `menuRef`；Teleport 菜单内部 pointerdown 不会提前关闭，动作仍可执行。
- pointerdown、resize、scroll 三类监听器在关闭和卸载路径成对清理；浮层节点卸载后不残留。
- 触发器不再依赖父组件 scoped `.category-action-btn`，normal/hover/focus-visible/active/disabled 样式均由菜单组件所有，并使用现有主题令牌。
- 原权限矩阵、路由/写封装、unknown/0、危险项隔离、键盘漫游与对话框焦点行为保持。
- 白名单外测试联动仅为 Teleport 后查询路径的必要适配；未发现生产范围扩张。
- 本轮没有新增或修改 `.js` 文件，`node --check` 不适用。

## 3. 独立运行结果

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- 定向测试：9 files / 153 passed / 0 failed，其中菜单 spec 48 passed。
- 标准全量：292 files / 5949 passed / 4 skipped / 0 failed；`grm-test-*` 前后均为 0。
- Build：`npm run build`，exit 0。
- 正式 UI Emoji 门禁：exit 0。
- `git diff --check`：exit 0，仅 LF/CRLF 提示。

## 4. 数据与安全阻断

授权基线：

- SHA-256：`A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`
- 大小：446464 bytes
- UTC mtime：`2026-08-23T08:43:58.4133014Z`

当前实际值（本轮开始与结束相同）：

- SHA-256：`97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`
- 大小：450560 bytes
- UTC mtime：`2026-08-25T20:28:11.5803442Z`

其他安全项：HEAD `042bd49732b03c7fb0484c8e7f360ab721c7f477`；`origin.pushurl=DISABLED`；`push.default=nothing`；Backups 670 / 65863680；pet-data 不存在；三类临时目录为 0；fun-ui 用户既有脏状态和桌宠冻结区保持。

## 5. 用户必须裁定

只能二选一：

1. **A：授权当前数据库新指纹为新基线。** 这表示接受当前 450560 字节数据库作为后续安全对照点，不代表证明它与原数据库内容等价。
2. **B：不授权。** 用户提供或自行恢复原 `A332...90D2F` 数据库副本；Codex 只做指纹复核，不执行覆盖或恢复。

用户完成裁定并再次验收前，Round 23C 本批不 commit、不 push，不进入「分类范围切换与名称搜索父路径过滤」。
