# 第23阶段｜App 壳层死筛选镜像与全局筛选事件桥清理 Codex 独立验收

验收日期：2026-08-23  
验收编号：ACCEPT-086  
验收结论：**通过**

## 1. 结论

本批实际修改与 23A-15 白名单一致：`App.vue` 删除无消费者的筛选镜像和窗口事件派发端，`ResourceView.vue` 删除窗口事件监听、向上转发及无效暴露层；`GenericResourceView.vue` 零修改，页面内 `FilterSidebar → dispatchFilterSelect/Exclude/Clear → handleFilterEvent` 真实链保留。未发现功能、类型、数据库或安全阻断，允许进入 **第23阶段｜App 壳层导航区域组件化与应用标识收敛**。

## 2. 独立代码审查

- `git status/diff` 仅包含 `App.vue`、`ResourceView.vue`、新增 17 例 spec、实施报告和 `CURRENT-STATE.md`；`src/fun-ui` 是验收前已有脏子模块，未纳入本批。
- `App.vue` 的 `FilterSidebar` 导入/注册、三项镜像状态、五个桥接方法、四类 CustomEvent 及 `requiresFilter` 死分支均已删除；插件视图关闭、`persistCurrentView()`、资源页菜单展开与其他壳层逻辑保持。
- `ResourceView.vue` 已收敛为按 `pageConfig.id` 键控并透传 `pageConfig` 的薄包装，不再注册或清理筛选窗口事件。
- 全量 `src` 复扫显示筛选事件只剩 `FilterSidebar.vue` 与 `GenericResourceView.vue` 的本地组件事件链及测试引用；不存在残留生产窗口桥。
- `GenericResourceView.vue` 无 diff，仍本地持有 `pageFilterData/pageFilterLoading`、渲染 FilterSidebar、在 mounted 初始化筛选数据。
- 新 spec 对页面内 select/exclude/clear 的动态断言仅证明“不抛错”，证明力有限；但既有 `favorites-filter.spec.ts` 已覆盖 FilterSidebar 点击、组件事件、动态筛选方法到 `filteredItems` 变化的完整行为链，并在本轮独立定向测试中通过，因此不存在实际覆盖缺口。

## 3. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 受影响定向测试：12 files / 196 passed / 0 failed；包含新增 17 例、筛选/集合/GRV、详情/预览和文件夹窗口回归。
- App 壳层相关隔离复验：`round4b-header-ownership.spec.ts` 8/8；全量中的 `round22c8-detail-panel-state` 单例超时在先前整文件定向运行中通过，确认是并发负载超时。
- 标准全量首次独立运行：282 files / 5661 passed / 4 skipped / 4 failed。失败为未改动的 `recommendation-performance` PERF-02/03/12 计时预算与一个 `round22c8` 5000ms 超时；后者隔离已通过。推荐性能空闲隔离复验 12/14，通过项与失败项均为真实端到端预算，失败值 PERF-03=6538.1ms（预算 6000ms）、PERF-12 10万=6008.9ms（预算 6000ms）。本批未修改推荐引擎、性能测试、预算、timeout 或 Vitest 配置；实施方同一交付中保留的原始结果为性能 14/14、全量 5665 passed / 4 skipped / 0 failed。结合既有性能契约审计已证明该墙钟测试随环境负载显著波动，当前红项不归因于本批，不阻断行为保持型清理，但本记录不伪造为 Codex 全量 0 failed。
- `node scripts/check-ui-emoji.js`：exit 0。
- `npm run build`：exit 0，945 modules，built in 11.93s。
- `git diff --check`：exit 0（只有 LF/CRLF 提示）。
- 本批无新增或修改纯 `.js` 文件，`node --check` 不适用。

## 4. 数据与安全

- 验收前 HEAD：`378b0a8cd0de1188aa7dd6496fd6fda395fe56dc`；未 reset/checkout/restore/clean/stash，未安装依赖。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库前后保持 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`。
- 主 Backups：670 files / 65863680 bytes；`pet-data.json` 不存在。
- 系统 Temp 保持 12 个历史 `grm-abi-probe-*-ud`；`grm-smoke-*`、`grm-cdp-*` 均为 0。
- 测试使用 mock、内存路由、`:memory:` 或独立临时目录，未发现访问真实 SaveData；桌宠冻结区、IPC、数据库、主题、批量导入与 `GenericResourceView.vue` 均零改动。

## 5. 放行

下一唯一任务：**第23阶段｜App 壳层导航区域组件化与应用标识收敛**。必须保持行为等价，只抽取左导航与品牌/用户卡；不得同批进入全局对话框宿主组件化，不得修改 `GenericResourceView.vue`。
