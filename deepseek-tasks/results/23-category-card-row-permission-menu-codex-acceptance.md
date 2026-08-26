# 第23阶段｜收藏馆卡片行重构与权限更多菜单同批落地 Codex 独立验收

- 验收编号：ACCEPT-112
- 日期：2026-08-26
- 结论：**不通过**
- 验收对象：`23-category-card-row-permission-menu-report.md` 与当前实际工作树

## 1. 总结

权限矩阵、既有动作调用链、键盘漫游、监听器清理、TypeScript、测试、构建及安全基线主体均通过，但生产布局存在一个直接破坏菜单可用性的 P1 阻断：菜单浮层被新卡片祖先的 `overflow: hidden` 裁切。测试仅在 jsdom 中确认菜单 DOM 存在，不能证明用户能看到或点击完整菜单。卡片重构与权限菜单必须同批保证全部既有能力可达，因此不能以全绿测试覆盖该缺口。

## 2. 阻断问题

### P1-1｜更多菜单浮层被卡片 overflow 裁切，低频操作在真实界面不可完整使用

证据链：

- `CategoryMoreMenu.vue:203` 的 `.category-more-menu` 使用 `position: absolute`，并从触发器下方 `top: calc(100% + var(--spacing-xs))` 展开。
- `CategoryCard.vue:106` 和 `CategoryRow.vue:117` 的最近卡片祖先 `.category-card` 都设置了 `overflow: hidden`。
- CSS 中提高子元素 `z-index` 不能越过祖先的 overflow 裁切边界。因此菜单虽留在 DOM 中，超出卡片矩形的绝大部分会被裁掉；系统与自定义分类均受影响。
- `round23-category-card-menu.spec.ts` 只检查 `role=menu/menuitem`、动作触发和焦点，不具备布局引擎，未覆盖浮层可见矩形或祖先裁切链。

影响：编辑、排序、隐藏、恢复默认、删除和搜索等本批主动收进菜单的能力无法在实际界面稳定访问，违反“卡面与权限菜单同批落地、既有能力零回退”的硬门禁。

### P2-1｜更多触发按钮未获得预期基础按钮样式

- 触发按钮位于 `CategoryMoreMenu.vue` 子组件内部，只有 `.category-more-trigger` 的 display/gap 样式。
- `.category-action-btn` 基础样式定义在 `CategoryCard.vue`/`CategoryRow.vue` 的 scoped style 中；父组件 scoped 选择器不会作用到子组件内部的 trigger button。
- 因而触发器会依赖浏览器默认按钮外观，与同卡“进入资源”按钮及收藏馆视觉不一致。应在菜单组件自身定义完整触发器样式或使用明确共享的非 scoped 样式组件，不得依赖跨组件 scoped 泄漏。

## 3. 已通过部分

- 实际修改范围符合白名单；冻结区唯一状态为用户既有 `src/fun-ui` 脏子模块。
- system/custom 权限矩阵与无越权项正确；动作继续走 `useCategories` 封装、`buildCategoryLocation` 和 `buildSearchLocation`。
- 键盘打开、方向键、Home/End、Enter/Space、Escape 焦点返回、危险项隔离、监听器移除等行为测试通过。
- unknown 与真实 0 的数量语义保持。
- 新增行未发现 `any`、`@ts-ignore`、`@ts-nocheck` 或 `unknown as X`。
- 本轮无新增或修改 `.js` 文件，`node --check` 不适用。

## 4. 独立运行结果

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试：9 files / 132 passed / 0 failed。
- `npm run test:run -- --silent=passed-only`：292 files / 5928 passed / 4 skipped / 0 failed；`grm-test-*` 前后均为 0。
- `npm run build`：exit 0，构建通过。
- `node scripts/check-ui-emoji.js`：exit 0。
- `git diff --check`：exit 0；仅 LF/CRLF 提示。

## 5. 安全复核

- HEAD：`042bd49732b03c7fb0484c8e7f360ab721c7f477`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 数据库：`A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`，完全一致。
- Backups：670 files / 65863680 bytes；`pet-data.json` 不存在。
- `grm-test-*`、`grm-smoke-*`、`grm-cdp-*` 均为 0。
- `src/fun-ui` 与桌宠冻结区保持；未安装依赖。
- 因验收不通过，本轮不 commit、不 push。

## 6. 下一准入

下一唯一任务：**第23阶段｜分类更多菜单浮层裁切与触发器样式修复**。只关闭上述两个问题并补足能阻止裁切回归的测试；通过前不得进入分类范围切换与名称搜索父路径过滤。
