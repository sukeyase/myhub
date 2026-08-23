# 第23阶段｜首页右栏收藏广播一致性修复 Codex 独立验收

- 日期：2026-08-23
- 验收编号：ACCEPT-073
- 对象：`results/23-home-context-detail-broadcast-fix-report.md`
- 结论：**不通过。ACCEPT-072 的主要广播链已修复，但畸形广播边界仍未关闭；不得进入首页右栏文件夹与资源组成员。**

## 1. 剩余阻断

### P2：`isFavorite` 未做运行时布尔校验，畸形广播仍会污染右栏状态

返工要求明确规定“空白、畸形或不匹配 payload 必须安全忽略”。实际生产边界没有满足：

1. `src/services/favoriteService.ts` 的 `onFavoriteChanged` 只验证 payload 存在、`resourceId` 和 `resourceType` 为字符串，没有验证 `isFavorite` 是 boolean；
2. `HomeResourceContextContent.vue` 第 192～207 行只校验规范类型与 ID，命中后直接执行 `favState.value = payload.isFavorite`；
3. 因此 `{ resourceType:'games', resourceId:'g1' }`、`isFavorite:'false'`、`isFavorite:0` 等运行时畸形数据可以进入组件状态。字符串 `'false'` 在模板布尔上下文中为真，会错误显示已收藏；缺失值会把布尔 ref 写成 `undefined`。

实施报告 §2 声称“畸形 payload 由 favoriteService 守卫提前返回”，与真实代码不符；新增测试只覆盖空白/容器 `resourceType`，没有覆盖缺失或非布尔 `isFavorite`。这是本轮唯一剩余问题。

## 2. 已验证通过

- ACCEPT-072 的核心问题已关闭：组件复用 `onFavoriteChanged`，规范 `resourceType + resourceId` 精确匹配；同 ID 异类型、异 ID、A→B 旧广播均不会误更新。
- 广播订阅一次、卸载 disposer 恰一次、卸载后晚到回调无写入。
- `identityGeneration + broadcastRevision + requestToken` 能阻止旧请求覆盖较新广播或新实体状态。
- TypeScript：exit 0，0 diagnostics。
- 定向：35 passed；核心回归 3 files / 97 passed。
- 标准全量：277 files / 5514 passed / 4 skipped / 0 failed。
- Build：943 modules，exit 0。
- Electron smoke：PASS，preload 235 键，临时根已清理。
- `git diff --check`：exit 0；本批无 `.js` 修改，`node --check` 不适用。

## 3. 安全核对

- HEAD 与私人远端 main：`9b6f0d50928facee78b33a1165bac3e98bc0b6f9`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库保持 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / `2026-08-22T06:49:23.0632836Z`。
- Backups 670 files / 65863680 bytes；`pet-data.json` 不存在；`grm-smoke-*`、`grm-cdp-*` 均为 0。
- `src/fun-ui` 既有脏子模块保持原样；未 commit、未 push。

## 4. 最小返工要求

1. 只在 `HomeResourceContextContent.vue` 的广播入口增加 `typeof payload.isFavorite === 'boolean'` 运行时门禁；非布尔值直接忽略，且不得递增 `broadcastRevision`。
2. 在 `round23-home-context-detail.spec.ts` 增加行为测试，至少覆盖缺失、字符串、数字、null 的 `isFavorite`，证明 aria-pressed、图标状态和广播修订语义均不变化；随后合法 boolean 广播仍可正常生效。
3. 不修改 `favoriteService.ts`、IPC 或其他生产文件，不扩大阶段，不进入 23A-12。
