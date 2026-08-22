# 第14阶段验收问题修复报告（14-fix-result，含最终阻断修复）

- 最后更新：2026-07-26（第二次修复轮：skipLastView 用例全量超时终修）
- 范围：仅修复验收阻断；不实现第15阶段，不做无关重构
- 报告位置说明：本报告按要求保存于 `GreenResourcesManager\deepseek-tasks\results\14-fix-result.md`（与 01~14 各阶段报告同目录）。上一轮误存于 `green-resources-manager\deepseek-tasks\results\` 的副本已改写为一行指引存根（云端桥接工具无删除能力，无法物理删除，请 Codex 验收时顺手删除该存根与空目录）。
- 执行环境：云端沙箱（无 node_modules，禁止安装依赖）→ 能执行的验证已执行并如实记录；无法执行的命令在「未运行项」中明确标注，**本报告不声称任何未实际运行的命令已通过**。

---

## 一、Codex 上一轮实测（本轮修复的出发点）

| 项 | 结果 |
| --- | --- |
| 第14阶段专项 | **257/257 通过**（1221ms） |
| 全量第 1 轮 | 1584 passed / 0 failed / 1 skipped（4399ms） |
| 全量第 2 轮 | 1583 passed / **1 failed** / 1 skipped（5013ms） |
| tsc | 35 条，全部历史诊断，**第14阶段 0 条** |
| build / node --check / git diff --check | 均通过 |
| 唯一失败 | `src/tests/category-router.spec.ts` 的 skipLastView 用例，Vitest 默认 5 秒超时（错误显示 STACK_TRACE_ERROR） |

## 二、最终阻断：skipLastView 用例超时的根因与终修

### 结论修正（对上一轮报告的更正）

上一轮报告称"createMemoryHistory 注入解决了全量运行不稳定"，**该结论是错误的**：memory history 注入只解决了 hash history 向 `window` 注册全局监听且从未销毁的**测试隔离**问题，它并没有、也不可能解决本次超时。

### 真正根因

该用例执行了：

```ts
await router.push({ name: 'category-detail', ... })
await router.push({ name: 'category-center' })
```

这两个路由的 `component` 都是懒加载（`() => import('../pages/CategoryResourceView.vue')` / `CategoryCenterView.vue`）。vue-router 在**导航解析阶段就会真实加载异步组件**——即便测试从未挂载 `<RouterView>`。单文件运行时无压力（5/5 过），但全量运行负载高时，这两个大组件（连带其依赖链）的动态 import / 模块转换可超过 Vitest 默认 5 秒超时，表现为偶发一次 STACK_TRACE_ERROR。

### 终修方案（按要求 1~7 实施）

`src/tests/category-router.spec.ts` 的 skipLastView 用例重写为：

- **不再 push 任何懒加载路由**——全 spec 现在零动态 import（其余用例本就只用 `router.resolve()`，不加载组件）。
- 向**真实** `createAppRouter()` 返回的 router 临时加入两个**同步空组件**测试路由：`phase14-test-skip`（`meta.skipLastView: true`）与 `phase14-test-normal`（普通路由），`component: { template: '<div />' }`。
- 用这两个同步路由验证的仍是 createAppRouter 内部**真实注册的 afterEach 守卫本身**：push skip 路由 → 零派发；push 普通路由 → 恰好派发一次且 `routeName` 正确（断言收敛为 `expect(events).toEqual(['phase14-test-normal'])`）。
- `finally` 中移除监听并 `removeRoute` 两个临时路由，无残留。
- **未增加 testTimeout、未重试、未跳过任何测试。**
- 既有独立断言全部保留（本文件用例 1、2）：`category-detail` 路由真实存在、path/params 解析正确、`meta.skipLastView === true`——与新用例合并覆盖原用例全部意图。
- `createAppRouter` 生产默认行为不变（不传参仍为 `createWebHashHistory()`）；可选 `RouterHistory` 注入**保留**，理由仅为上述测试隔离价值，不再声称与超时有关。

### 耗时预期

新用例仅含：一次 createAppRouter（与本文件其他 4 个用例相同量级，专项实测 5 用例合计约 1.2 秒内）+ 两次同步组件导航 + 常数级断言，无任何动态 import 与 I/O。单次耗时应在数十毫秒量级，**明显低于 1 秒**——请以 `npx vitest run src/tests/category-router.spec.ts --reporter=verbose` 的逐用例耗时实测为准（沙箱无法运行，见「五、未运行项」）。

## 三、本轮又一次文件回退发现（重要，请核对）

本轮从设备重新暂存文件时发现（设备 mtime 均为 2026-07-26 15:30 UTC 附近，晚于我上一轮全部写回操作）：

- `src/router/index.ts` **再次回退为 HEAD 版本**（第14阶段的 category-center / category-detail 路由、skipLastView 守卫、RouterHistory 注入全部丢失）；
- `src/tests/category-router.spec.ts` 回退为实施轮版本（memory history 改动丢失）。

这与上一轮发现的 router/index.ts 回退是同一现象，且时间上均发生在 Codex 测试运行之后（本会话从未执行任何 reset / checkout / restore 类命令）。两个文件均已在设备当前基线上重建并写回（router/index.ts 保持 CRLF、338 行，内容与上一轮重建版一致；spec 在 memory history 版本之上应用本轮终修）。**建议 Codex 排查其工作流中是否存在对这两个文件的自动还原动作，否则本次验收通过后文件可能再次丢失改动。**

## 四、上一轮六项修复摘要（内容不变，仅修正修复 6 结论）

| 修复项 | 状态 | 核心改动 |
| --- | --- | --- |
| 1. 对话框首挂载初始化 | 已通过验收（专项 257/257） | 三对话框 visible watcher `{ immediate: true }`；Picker loadToken 陈旧结果丢弃；+8 测试 |
| 2. VERSION_CONFLICT UI 协议 | 已通过验收 | Edit/Delete 增发 `conflict`；CategoryCenterView 整体重载（categoryList + categoryResourceCounts）+ toast；Picker 内嵌冲突刷新；+2 父子集成测试 |
| 3. category-counts.spec 夹具 | 已通过验收 | 按迁移 001 三列表结构显式列名插入；未改生产 schema |
| 4. window.confirm 安全桩 | 已通过验收 | defineProperty 描述符保存/恢复；产品 confirm 行为未删改 |
| 5. 第14阶段 TS 诊断清零 | 已通过验收（tsc 35 条全部历史，14 阶段 0） | createI18n 改推断；vi.fn 完整函数签名泛型；无 @ts-ignore/any 掩盖 |
| 6. router spec 稳定性 | **本轮终修** | ~~memory history 解决超时~~（结论已更正）→ memory history 仅解决监听隔离；超时真因是懒加载路由的动态 import，已改同步测试路由（见第二节） |

## 五、本轮沙箱实际执行的验证与未运行项

**实际运行**（云端沙箱）：

| 命令 | 结果 |
| --- | --- |
| python 控制字符扫描（本轮 2 个修改文件） | clean |
| 全局 tsc 语法层扫描（`error TS1xxx`，category-router.spec.ts + router/index.ts） | 0 条 |
| 设备端 `.git` / SaveData 证据核对 | 见第七节，全部未变 |

（上一轮已实测且本轮未触碰相关文件，结果仍有效：`node --check` category-repository.js / category-handlers.js / 两份 preload 均 OK；repository 冒烟 45/45；前端工具冒烟 51/51。）

**未运行项（沙箱无 node_modules 且禁止安装依赖，以下命令本会话未运行、不声称通过，全部留待 Codex 本机执行）**：

1. `npx vitest run src/tests/category-router.spec.ts --reporter=verbose`（核对新用例单次耗时明显低于 1 秒）
2. 第14阶段专项（预期仍为 257 项，本轮只重写 1 个用例、未增删用例数）→ 0 失败
3. `npm run test:run` 连续两轮 → 均 0 失败、允许既有 1 skipped
4. `npx tsc --noEmit --pretty false` → 总诊断 ≤ 36（上轮实测 35），第14阶段 0 条
5. `npm run build`
6. `node --check` ×5（含 electron/main.js）
7. `git diff --check`
8. database.db SHA256

## 六、本轮修改文件清单

| 文件 | 改动 |
| --- | --- |
| `src/tests/category-router.spec.ts` | skipLastView 用例重写为同步测试路由方案；头部注释更正根因结论（回退重建 + 终修） |
| `src/router/index.ts` | 无新改动，仅因设备端再次回退而按上一轮重建版原样写回 |
| `deepseek-tasks\results\14-fix-result.md`（GreenResourcesManager 级） | 本报告（新位置） |
| `green-resources-manager\deepseek-tasks\results\14-fix-result.md` | 改写为指引存根（待删除） |

未触碰其他任何文件；无 IPC / 错误码 / schema / 依赖变更。

## 七、安全证据（本轮实测）

| 项 | 值 | 结论 |
| --- | --- | --- |
| `.git/HEAD` | `ref: refs/heads/main` | ✓ |
| `refs/heads/main` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | ✓ 未变 |
| `remote.origin.pushurl` | `DISABLED` | ✓ |
| `push.default` | `nothing` | ✓ |
| `SaveData/database.db` | 180224 字节，mtime 2026-07-14T11:55:38.650Z | ✓ 与前两轮记录一致，本轮未触碰；SHA256 由 Codex 本机复核 |

其他承诺遵守情况：未执行 commit / push / publish / PR；未执行 reset / checkout / restore / stash / clean；未安装/修改依赖；测试仅使用临时目录数据库与同步空组件路由，未访问真实 SaveData；全部未提交修改保留（含两处回退文件的重建）。

---

修复完成，停止并等待 Codex 再次验收。
