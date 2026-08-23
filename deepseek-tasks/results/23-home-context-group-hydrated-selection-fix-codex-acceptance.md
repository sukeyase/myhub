# 第23阶段｜首页右栏资源包成员真实水合选择链修复 Codex 独立验收

- 日期：2026-08-23
- 验收编号：ACCEPT-076
- 对象：`results/23-home-context-group-hydrated-selection-fix-report.md`
- 结论：**功能返工通过，但项目整体验收不通过。ACCEPT-075 的 DTO/真实资源选择断层已关闭；当前 HEAD 的 help-site 构建产物使永久 Emoji 门禁确定性失败，因此仍不得进入「首页右栏相似推荐与异步状态隔离」。**

## 1. ACCEPT-075 返工结论

- `useHomeContextGroup` 复用 `createResourceClassByTypeMap` 与真实 `ResourceClass.fromJSON` 水合成员；水合前后校验行类型、实例 ID 和规范类型，不一致或 fromJSON 抛错均 fail-closed。
- `HomeGroupMemberEntry` 继续作为展示 DTO，但新增的 `HomeGroupMemberSelection` 明确携带规范 reference 与真实资源实例；组件只对 `clickable && selection` 的成员上抛选择事件。
- `HomeView` 选择真实水合载荷，不再把展示 DTO 当完整资源；点击成员后真实 parentFolderId、评分、Tag、收藏、封面和格式均保留，文件夹与资源组按新身份重新请求。
- 新集成测试用 v1/v2 不同真实字段验证上述链路；fromJSON 失败和类型不一致不可点击；收藏广播测试安装真实 preload 订阅形状并实际触发合法/畸形广播与卸载 disposer。
- 本轮功能代码未发现新的阻断；ACCEPT-075 的唯一 P1 已关闭。

## 2. 当前项目阻断

### P1：当前 HEAD 的 help-site 产物稳定违反永久 Emoji 门禁

`src/tests/round2c-emoji-gate.spec.ts` 独立复跑仍为 37 passed / 2 failed，`node scripts/check-ui-emoji.js` 稳定报告：

- `help-site/assets/index-C_66luxO.js`：两个 HTML entity 符号命中；
- `help-site/assets/prism-vendor-CztPJKWv.js`：两个 `✖` 符号命中。

这些文件来自当前 HEAD 已提交的帮助站构建产物，不是本次 23A-12 返工 diff；但永久门禁要求真实项目 `runGate().pass === true`，不能因“与本返工无关”而把确定性红灯视为通过。必须先从帮助站源文件/构建配置或准确的生成产物扫描边界修复，禁止直接放宽全项目 Emoji 规则或添加宽泛 allowlist。

## 3. 独立验证

- TypeScript：exit 0，0 diagnostics。
- 返工定向：38/38；核心四文件 143/143。
- 独立全量：278 files / 5557 passed / 4 skipped / 3 failed。失败包括上述 2 个确定性 Emoji 门禁，以及 1 个 Electron launcher 并发 5 秒超时。
- Electron launcher 隔离复跑：27/27，通过；同一用例 535ms，判定为全量负载时序波动。
- 推荐性能测试本次全量全部通过。
- Build：exit 0，built in 9.16s。
- Electron smoke：PASS，preload 235 键，临时数据根已清理。
- `git diff --check`：exit 0；本返工无 JS/CJS/MJS 修改，`node --check` 不适用。

## 4. 安全核对

- 验收前 HEAD 与私人 `backup/main` 均为 `9294b5c5a06dfe87849429694b448ec1214ce954`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库保持 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / `2026-08-22T06:49:23.0632836Z`。
- Backups 保持 670 files / 65863680 bytes；`pet-data.json` 不存在；`grm-smoke-*`、`grm-cdp-*` 为 0。
- `src/fun-ui` 既有脏子模块保持原样；未 commit、未 push 本次未通过快照。

## 5. 下一步

下一唯一任务为 **「第23阶段｜帮助站生成产物 Emoji 永久门禁恢复」**。只关闭当前 HEAD 的四处确定性门禁命中并补足构建后门禁证据；完成后重新验收 23A-12 整体，不得进入相似推荐。
