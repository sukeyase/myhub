# 第23阶段｜资源列表模式与网格视图共享状态接入 Codex 独立验收

- 验收编号：ACCEPT-140
- 日期：2026-08-29
- 验收对象：`23-resource-list-mode-grid-shared-state-implementation-report.md` 及当前实际工作树
- 结论：**不通过。不得进入专用文件夹树、面包屑或树搜索。**

## 1. 阻断项

### P1-1｜隐藏的递归树和推荐仍生成空网格/列表项

`GenericResourceView.vue` 把 `v-if` 放在 wrapper 内部：

- 第 123 行的 `.resource-collection__item[role=listitem]` 永远渲染，`FolderTreeChildren` 自己到第 125 行才判断文件夹是否展开。
- 第 168 行的 `.resource-collection__item[role=listitem]` 永远渲染，`RecommendationSection` 自己到第 170 行才判断是否为当前推荐文件夹。

因此每个未展开、无活动推荐的文件夹仍产生两个空 grid cell/list row。资源+文件夹布局会出现稳定空白卡位；现有“所有直接子级都是 listitem”测试只检查 role，没有检查 wrapper 是否为空或直接子级数量，反而掩盖了回归。

修复必须把相同 `v-if` 移到对应 wrapper 上；只在真实内容可见时创建 listitem。文件夹卡 wrapper 始终存在，递归树和推荐 wrapper 仅在对应内容存在时出现。

### P1-2｜action 与 Tag 测试没有证明 GRV 回调收到参数

新增测试声称验证 `action -> GRV 资源动作回调` 和 `tag-click -> GRV Tag 点击回调`，实际只读取 `mediaCards[0].emitted(...)`，这只能证明测试桩自身发出了事件，不能证明父组件绑定被调用，更不能证明 GRV 回调收到正确资源/Tag。

必须给 GRV 的真实 owner seam 安装可观察 spy/adapter，触发 DOM 后断言父回调调用次数和参数；不得再以子组件 `emitted()` 代替父回调证据。

### P1-3｜Build 出现本轮新增的重复键编译警告

`npm run build` 虽 exit 0，但 esbuild 明确报告：

```text
Duplicate key "toolbarConfig" in object literal
```

同一个 setup return object 在第 4899 行和第 5060 行两次显式返回 `toolbarConfig`。后者确实需要位于 `...resourcePage` 后覆盖 resourcePage 的字段，但前者必须删除。实施报告只记录 exit 0，遗漏了这条本轮新增编译警告，不能按“Build clean”验收。

## 2. 已通过部分

- `viewMode` 已扩展为 grid/list/groups，grid/list 共用 paginatedItems、选择、分页、搜索、排序和过滤状态。
- ResourceListView/ResourceLibraryCollection 保持无状态，groups 仍走原 FunGrid。
- grid/list 切换没有额外调用 sqliteGetPageData/folderList。
- 工具栏右侧 multi-select/layout/sort 判重逻辑已关闭 ERR-027。
- ERR-025 的两个 Backups 完整分列和最终测试 summary 记录规则本轮生效。

## 3. 独立门禁结果

- TypeScript：exit 0，0 diagnostics。
- 定向测试：5 files / 114 passed / 0 failed；但存在上述覆盖缺口。
- 全量测试：300 files / 6270 passed / 4 skipped / 0 failed（6274 total）。
- Build：exit 0，1024 modules；**有本轮新增 duplicate toolbarConfig key 警告，因此不视为 clean**。
- emoji gate：exit 0。
- `git diff --check`：exit 0。
- `node --check`：不适用；无新增或修改 `.js` 文件。

## 4. Git、数据库与隔离

- HEAD 仍为 `44558a10bdfa87210fafe7ae7a30f71b7bf5c7fc`；本轮未 commit、未 push。
- `origin.pushurl=DISABLED`，`push.default=nothing`。
- database.db：SHA-256 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`，450560 bytes，UTC mtime `2026-08-25T20:28:11.5803442Z`。
- 主 `green-resources-manager/Backups`：670 files / 65863680 bytes。
- `green-resources-manager/SaveData/Backups`：3 files / 647168 bytes。
- `pet-data.json` 不存在；无工作区根 `grm-*` 临时目录；`src/fun-ui` 仅为用户既有脏子模块。

## 5. 裁定

ACCEPT-140 不通过。保留当前实现供原地返工；只允许修复 P1-1～P1-3、补足精确测试和纠正报告。通过前不得进入阶段一第三个步骤或任何后续阶段。
