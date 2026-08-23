# 第23阶段｜首页右栏基础资源详情 Codex 独立验收

- 日期：2026-08-23
- 验收编号：ACCEPT-072
- 对象：`results/23-home-context-detail-report.md`
- 结论：**不通过。不得进入「第23阶段｜首页右栏文件夹与资源组成员」。**

## 1. 阻断项

### P1：右栏收藏状态未接入跨窗口广播，报告声称的广播一致性并不存在

`src/components/home/HomeResourceContextContent.vue` 第 111 行只导入 `toggleFavorite`；组件仅在 `props.detail` 对象变化时重读收藏状态（第 178～186 行），没有订阅 `favoriteService.onFavoriteChanged`，也没有卸载 disposer。

生产链的真实行为是：

1. `electron/ipc/favorites-handlers.js` 第 44～67 行在 `favorite-set` 成功后向所有窗口广播 `resource-favorite-changed`；
2. `src/composables/useFavorites.ts` 第 198～213 行只有收藏陈列列表消费该广播：取消收藏时从 `rawItems` 移除，新增收藏时防抖重载；
3. `HomeView` 的 `detailPanel.selectedItem` 仍持有选择时的旧资源实例，列表移除或重载不会替换这个已选实例；
4. 因此，资源在另一窗口取消收藏后，首页右栏的 `favState` 不会更新，仍显示旧星标。再次点击同一身份又会被 `useHomeSelection` 的同实体幂等门禁拦住，不能靠重新选择稳定修复。

这与权威设计 §5.1.11 的“收藏切换允许（`favoriteService`，幂等 + 广播）”以及实施报告 §3/§8 的“沿用广播语义”直接冲突。新测试只覆盖本组件发起切换的成功、失败与 pending，没有注入或触发 `onResourceFavoriteChanged`，所以 26 个绿色用例没有证明跨窗口一致性。

## 2. 已通过项

- 修改范围主体符合 23A-11 白名单；未进入文件夹/资源组成员、右栏相似推荐、可用性/缺盘。
- 真实字段归一化、未选中零假数据、封面失败占位、Tag 规范路由、危险动作零接线、四语言键树均通过静态与定向核对。
- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 核心定向：3 files / 88 passed / 0 failed。
- 其余首页回归：7 files / 258 passed / 0 failed。
- 标准全量：277 files / 5505 passed / 4 skipped / 0 failed。
- Build：943 modules，exit 0。
- Electron smoke：PASS；临时绝对数据根、preload 235 键、正常退出并清理。
- `git diff --check`：exit 0；本批无 `.js` 修改，`node --check` 不适用。

## 3. Git、私人备份与数据安全

- 当前 HEAD：`9b6f0d50928facee78b33a1165bac3e98bc0b6f9`；私人备份远端 `sukeyase/resourcemanage` 的 `main` 与该 HEAD 一致。
- 私有性复核：未登录 GitHub REST 查询返回 404，同时已配置 Git 凭据可读取远端，符合 PRIVATE 仓库特征；公开旧仓库 `klsdf/GreenResourcesManager` 仍为 public，但 `origin.pushurl=DISABLED`、`push.default=nothing`。
- 真实数据库验收前后保持：`165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / `2026-08-22T06:49:23.0632836Z`。
- Backups：670 files / 65863680 bytes；`pet-data.json` 不存在；`grm-smoke-*` 与 `grm-cdp-*` 均为 0。
- `src/fun-ui` 的既有脏子模块仍保留，未被本次验收修改或清理。
- 因本轮不通过，没有为 23A-11 创建提交或推送。

## 4. 返工验收要求

只修复右栏收藏广播一致性：

1. `HomeResourceContextContent.vue` 复用 `favoriteService.onFavoriteChanged`；只在广播的规范 `resourceType + resourceId` 与当前 `detail.reference` 精确匹配时更新当前显示，异身份同 ID 不得误更新。
2. 组件卸载必须调用 disposer 恰一次；切换 A→B 后，A 的广播不得污染 B。
3. 处理本地收藏请求与广播的时序：广播晚于请求开始时，旧请求 settle 不得覆盖更新后的广播状态；pending 仍只能由发起请求真正 settle 结束。
4. 在 `round23-home-context-detail.spec.ts` 增加真实 preload 订阅形状的行为用例：匹配广播、同 ID 异类型、A→B 后旧广播、卸载清理、请求与广播竞态。
5. 不改 `favoriteService.ts`、`useFavorites.ts`、IPC、数据库或其他 23A 阶段内容；不进入 23A-12。
