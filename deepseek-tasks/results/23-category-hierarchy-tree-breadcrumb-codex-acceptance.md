# 第23阶段｜中央我的分类树化与详情页面包屑返回 Codex 独立验收

- 验收编号：ACCEPT-119
- 日期：2026-08-26
- 结论：**不通过**
- 下一唯一任务：**第23阶段｜分类详情同路由切换重载与树语义修复**

## 1. 独立结论

本批树构建、合法宽树、胶囊溢出、展开内存态、同级 DFS 排序、root-only 投影及常规工程门禁主体通过；独立标准全量也达到 296 files / 6046 passed / 4 skipped / 0 failed。

但存在两个生产集成阻断和一个安全清理阻断：

1. 点击面包屑祖先或“返回父分类”只改变同一 `category-detail` 路由的 `categoryId` 参数，Vue Router 会复用 `CategoryResourceView`；页面只在初次 setup/onMounted 捕获旧 ID，因而 URL 已变为父分类，标题、面包屑、成员列表与广播身份仍停留在旧子分类。
2. 分类列表声明 `role="tree"`，但其后代行只是可聚焦 `<article>`，没有 `role="treeitem"`、层级或完整树键盘语义，形成不完整且误导辅助技术的 ARIA tree。
3. 系统临时目录遗留 `C:\Users\34036\AppData\Local\Temp\grm-probe2.log`，内容明确来自已删除的 `zzz-probe2.spec.ts` 调试探针；实施报告声称 `grm-probe*=0` 与实际不符。

因此不得进入批 7，也不得 commit 或 push。

## 2. P1：同路由参数切换不重载分类详情

- `CategoryResourceView.vue:199`：`useCategoryMembers(props.categoryId)` 在 setup 时以普通字符串捕获初始 ID。
- `CategoryResourceView.vue:294`：`loadCategoryMeta()` 同样读取当前 prop，但只在初次挂载调用。
- `CategoryResourceView.vue:373`：`goCategory()` 推送同名 `category-detail` 路由的新参数。
- `CategoryResourceView.vue:395`：只有 `onMounted` 初始化，没有监听 `props.categoryId` 或路由更新。
- 独立真实 `<router-view>` 探针：从叶分类点击直接父分类面包屑后，router params 已变，但 `categoryGet` 最后一次调用仍为旧叶 ID，而不是父 ID；探针 1 failed，已从工作树清除。
- 现有测试缺口：它直接挂载 `CategoryResourceView` 并只检查 `router.currentRoute`，没有通过真实 `<router-view>` 验证页面实例复用后的内容和数据请求。

修复必须覆盖完整会话切换：元数据、ancestors、成员列表、分页/错误/删除状态、广播过滤身份均切换到新 ID；旧分类晚到结果不得覆盖新分类；订阅不得叠加或泄漏。

## 3. P1：不完整 ARIA tree

- `CategoryCenterView.vue:184` 声明 `role="tree"`。
- `MyCategoryTreeRow.vue:26-27` 的真实行只有 `data-testid` 和 `tabindex="0"`，没有 `role="treeitem"`、`aria-level` 或完整 treeitem 展开语义。
- 当前也没有实现 ARIA tree 所需的方向键导航，因此容器声称是 tree、辅助技术却找不到树项。
- 最小修复建议：若本批只承诺 Enter/Space 行激活，则移除错误的 `role="tree"`，保留普通列表/文章语义；若保留 tree 角色，则必须完整实现 treeitem、层级、展开态与规范方向键交互，不能只补一个字符串断言。

## 4. P2：调试探针产物残留

- 路径：`C:\Users\34036\AppData\Local\Temp\grm-probe2.log`
- 创建时间 UTC：2026-08-26T12:18:00；最后写入 UTC：2026-08-26T12:18:06。
- 内容包含 `src/tests/zzz-probe2.spec.ts`、`STEP0/STEP1/STEP2 names` 等调试输出。
- 当前 `grm-probe*` 实测为 1，违反本批必须为 0 的安全门禁；返工需删除该确切文件并复核四类临时项全部为 0，不得清理不相关临时文件。

## 5. 已通过证据

- TypeScript：exit 0，0 diagnostics。
- 定向测试：13 files / 326 passed / 0 failed。
- 独立标准全量：296 files / 6046 passed / 4 skipped / 0 failed；DeepSeek 报告的两条性能失败本次未复现。
- Build：exit 0，1009 modules，5.87s。
- Emoji 门禁：通过。
- `git diff --check`：通过，仅 LF/CRLF 提示。
- 本轮无新增或修改 `.js`，`node --check` 不适用。
- 树与排序主体：三层、33/100 叶宽树、四枚胶囊与真实溢出、同级交换和 DFS 全集、失败重载、root-only overlay/home 投影均通过现有定向测试。

## 6. 数据与 Git 安全

- HEAD：`8f0d03ea7ae78996e83b83b41311fc16b2722b6c`，未变化。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库：SHA-256 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`；450560 bytes；UTC mtime `2026-08-25T20:28:11.5803442Z`。
- 主 Backups：670 files / 65863680 bytes；`pet-data.json` 不存在。
- `grm-test-*`、`grm-smoke-*`、`grm-cdp-*` 为 0；`grm-probe*` 为 1，构成本次清理阻断。
- `src/fun-ui` 用户既有脏状态原样；桌宠冻结区无改动。
- 因不通过，未 commit、未 push。

## 7. 准入裁定

只允许实施「第23阶段｜分类详情同路由切换重载与树语义修复」。必须关闭上述三项并由 Codex 重新验收通过后，才可进入批 7「右栏分类上下文摘要子分类区与代表资源懒加载」。
