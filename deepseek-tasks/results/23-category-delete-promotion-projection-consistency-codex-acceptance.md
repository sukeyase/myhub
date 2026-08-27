# 第23阶段｜删除父分类时子分类提升数量确认与三投影一致性收口 Codex 独立验收

验收日期：2026-08-27
验收编号：ACCEPT-126
结论：**不通过。** 直接子分类数量展示、权限矩阵、删除红线和常规工程门禁通过，但成功回执没有验证 `promotedChildren` 的真实存在与合法性，会把畸形 `ok:true` 响应当作成功并伪造“上移 0 个”；新增投影测试也没有按其名称证明一次真实广播驱动已挂载的侧栏、首页和详情投影读取新结构。不得进入批 10，不得 commit/push。

## 1. 已通过部分

- 删除确认框已区分 childrenCount 未知、真实 0 与正数；CategoryCenterView 只统计 `parentId === categoryId` 的直接子分类，孙分类不计入，成员数与子分类数独立展示。
- system 分类页面无删除入口，对话框伪造 system props 时 fail-closed；custom/system 菜单权限未回退。
- 确认文案明确只解除分类关系，不删除资源记录或磁盘文件，直接子分类提升到原父级；四语言键树同步。
- 正常完整回执下，success toast 使用回执中的 promotedChildren；选择被删分类时，权威列表重载后右栏通过既有 watcher 退回引导态。
- repository/IPC 删除提升、单次广播、事务回滚和零资源/文件删除既有测试保持通过。

## 2. P1 阻断：畸形成功回执会伪造提升数量

位置：

- `green-resources-manager/src/components/category/CategoryDeleteConfirmDialog.vue:151-152`
- `green-resources-manager/src/pages/CategoryCenterView.vue:752-762`

对话框只判断 `result && result.ok`，不验证 `result.data` 是否为完整 `CategoryDeleteResult`，随后直接发出 `confirmed` 并关闭。父页面又使用：

```ts
promoted: data?.promotedChildren ?? 0
```

因此当主进程返回：

```ts
{ ok: true, data: { removedMembers: 5, removedPending: 0 } }
```

页面会把缺失的 promotedChildren 伪造成 0，并显示成功提示。这与本批“成功 toast 必须包含服务端真实 promotedChildren，不能使用估算或默认值冒充”的硬要求冲突，也回退了 ACCEPT-125 已确立的成功封套 fail-closed 原则。

Codex 独立临时 Vitest 探针真实挂载 `CategoryDeleteConfirmDialog`，期望畸形成功响应不发出 confirmed/close；实际收到：

```text
expected confirmed to be undefined
received [[{ removedMembers: 5, removedPending: 0 }]]
```

探针 1 failed，已从工作树删除。常规 22 个对话框测试只覆盖完整回执，未覆盖缺字段、错误类型、负数、NaN/Infinity 或小数。

## 3. P2 阻断：详情生产链不刷新提升子分类元数据，投影测试绕过了缺口

位置：`green-resources-manager/src/tests/round23-category-projection-consistency.spec.ts:202-253`。

- `postBroadcastProjectionsReadNewChildVersion` 只对 center 真实执行 `handleBroadcast`；随后对 sidebar 重新直接调用 `loadRegistryCategories()`，对 home 新建 `useHomeCategoryEntries()` 后主动 `load()`。它没有挂载 App/HomeView，也没有把同一 categories-changed 事件送入它们的真实订阅回调。
- home 断言只检查分类 ID，不检查任何新 version；sidebar 的新 version 断言检查的是共享 mock 的原始 `categoryList` 返回值，不是侧栏投影状态。
- detail 用例虽然挂载了 CategoryResourceView，但随后又直接调用测试 mock `api.categoryGet()` 并断言 mock 自己返回的 parentId/version/ancestors；没有验证已挂载详情页在广播后发生刷新或其可观察状态使用新记录。
- 最后一个用例明确只是“文档性锚点”，没有行为断言，不能算新增投影一致性证明。

实际生产链也存在确定性缺口：`CategoryResourceView` 的元数据只在 mounted 和路由参数切换时调用 `loadCategoryMeta()`；它依赖的 `useCategoryMembers.handleBroadcast()` 对 delete 只在 `payload.categoryId === 当前分类` 时设置 deleted，对“当前子分类的父分类被删除并提升当前子分类”的广播会当作旧分类 delete 忽略。主进程删除父分类只广播 `{ changeType:'delete', categoryId:父分类id }`，所以已打开的子分类详情不会重新 categoryGet，面包屑、parentId 和 version 会保持删除前旧值。

返工应保持单一订阅所有权，最小扩展既有 CategoryResourceView/useCategoryMembers 结构广播路由：当前分类自身 delete 仍退出；其他 create/update/reorder/reset/delete 结构变化触发带 generation/dispose/防抖门禁的 categoryGet 元数据刷新，绝不重复加载成员或叠加全局监听。测试必须复用既有 App/HomeView/CategoryResourceView 订阅夹具，真实挂载对应消费者，捕获并触发各自注册的 categories-changed 回调，然后断言刷新请求、投影结果、面包屑/返回目标及新 version 身份；不能通过主动调用 loader 或直接调用 mock API 自证。

## 4. 独立工程门禁

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 三个本批专项文件：3 files / 58 passed / 0 failed。
- 8 个分类关联文件：8 files / 308 passed / 0 failed。
- 标准全量：299 files / 6193 passed / 4 skipped / 0 failed，exit 0；性能用例本次通过。
- Build：exit 0，1018 modules，6.56s；仅既有 Vite/Sass 警告。
- Emoji 门禁、`git diff --check`：exit 0。
- 本批无 JavaScript 新增或修改，`node --check` 不适用。

## 5. 安全核对

- HEAD 与私人 `backup/main` 均保持 `3fe83dcf21e893ef353c8af8ec45021d79cacf7a`；因验收不通过未 commit、未 push。
- `origin.pushurl=DISABLED`、`push.default=nothing`。
- 真实数据库保持 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7` / 450560 bytes / UTC `2026-08-25T20:28:11.5803442Z`。
- Backups 保持 670 files / 65863680 bytes；pet-data.json 不存在；`grm-test/grm-smoke/grm-cdp/grm-probe` 临时项为 0。
- `src/fun-ui` 用户既有脏子模块保持；桌宠冻结区和后端/IPC/数据库零改动。

## 6. 裁定

本批主体方向正确，但成功提示必须来自经过完整验证的真实回执，投影一致性测试也必须验证真实广播消费者而非主动重载和 mock 自证。ACCEPT-126 判定不通过。

下一唯一任务：**第23阶段｜分类删除成功回执完整性与真实广播投影测试修复**。只关闭以上两项，不得进入批 10、23D/23E、第 24 阶段或桌宠。
