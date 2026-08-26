# 第23阶段｜分类范围标签运行时四语言响应修复 Codex 独立重新验收

- 验收编号：ACCEPT-116
- 日期：2026-08-26
- 结论：**通过**
- 验收前 HEAD：`a091a1412d95fa5976f78ba795676ea0eae00189`

## 1. 结论

ACCEPT-115 唯一阻断已关闭。`scopeOptions` 只保留稳定的 `value + labelKey`，范围标签在模板渲染期调用 `t(option.labelKey)`，已挂载页面可随 `setLanguage` 的 locale 更新即时重渲染；没有增加 watch 缓存、页面重载或全局语言行为修改。

分类范围切换、名称搜索、搜索命中父路径和两类空状态批次整体通过，可以进入下一唯一任务「第23阶段｜新建编辑分类父级选择与应用内确认替换」。

## 2. ACCEPT-115 关闭证据

- 真实挂载 `CategoryCenterView`：初始 zh-CN 四标签为“全部/系统分类/用户自定义/隐藏项目”；同一挂载实例切换 en 后为“All/System/Custom/Hidden”，继续切换 ja 后为“すべて/システム/カスタム/非表示”。
- 切换前选择 custom 范围并输入“合集”；两次语言切换后 `aria-pressed`、搜索框原始值、过滤结果及顺序全部保持。
- 语言切换不重新调用 categoryList/categoryResourceCounts，四类写 IPC 均为 0。
- 两个测试均恢复原始语言，未污染其他用例。
- ACCEPT-115 已通过的范围矩阵、搜索规范化、父路径损坏降级、emptyAll/searchNoResult、清除恢复和菜单 48 例均未回退。

## 3. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 分类定向测试：12 files / 186 passed / 0 failed。
- 第一次标准全量：292 files passed、1 file failed；5966 passed / 4 skipped / 1 failed。唯一失败为未触碰的 `electron-launcher.spec.ts`“开发服务超时”用例，Windows 子进程异常码 `3221226505`，期望 1。
- 隔离复跑 `electron-launcher.spec.ts`：27 passed / 0 failed。
- 第二次标准全量：293 files / 5967 passed / 4 skipped / 0 failed。保留首次原始抖动，不用隔离结果冒充全量。
- `npm run build`：exit 0，1002 modules，8.99s。
- `node scripts/check-ui-emoji.js`：通过。
- `git diff --check`：通过，仅既有 LF/CRLF 提示。
- 本批无 `.js` 新增或修改，`node --check` 不适用。
- diff 未新增 `any`、`@ts-ignore`、`@ts-nocheck` 或 `unknown as X`。

## 4. 数据与安全

- database.db：`97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7` / 450560 bytes / UTC `2026-08-25T20:28:11.5803442Z`，严格匹配当前权威基线。
- Backups：670 files / 65863680 bytes；pet-data.json 不存在。
- `grm-test-*`、`grm-smoke-*`、`grm-cdp-*`、`grm-probe*` 均为 0。
- `origin.pushurl=DISABLED`、`push.default=nothing`；`src/fun-ui` 用户既有脏子模块未触碰；桌宠冻结区零改动。

## 5. 下一唯一任务

**第23阶段｜新建编辑分类父级选择与应用内确认替换**。

只实施 Round 23C v4 §15 对应小批：父级选择器、候选资格/剩余深度提示、层级错误内联、两处原生 confirm 的应用内确认替换。不得提前进入中央树、右栏详情、移动菜单或拖拽。
