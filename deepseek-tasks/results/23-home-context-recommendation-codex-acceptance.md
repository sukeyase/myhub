# 第23阶段｜首页右栏相似推荐与异步状态隔离 Codex 独立验收

- 验收编号：ACCEPT-078
- 日期：2026-08-23
- 结论：**不通过**
- 验收对象：`results/23-home-context-recommendation-report.md` 及当前未提交实现
- 验收基线 HEAD：`d73915bb66e041aed66d4bcc14ce17d60addc703`

## 1. 阻断项

### P1：真实数据库已偏离用户授权基线

- ACCEPT-077 结束时 Codex 独立复核的真实库仍为 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / UTC `2026-08-22T06:49:23.0632836Z`。
- 本次验收实际读取为 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`。
- 本次 Codex Build 与隔离 Electron Smoke 前后均保持 `A332...` 不变，说明复验没有继续改写，但不能消除进入验收前已经发生的漂移。
- 只读扫描项目内同尺寸数据库候选，仅找到当前真实库；授权哈希精确副本为 0。禁止自动覆盖、VACUUM、迁移、伪造 mtime 或擅自把 `A332...` 登记为新基线。
- 在用户明确选择“提供授权基线副本恢复”或“授权登记当前 `A332...` 为新基线”前，23A-13 不能通过。

### P1：新增测试违反本轮禁止 `any` 的硬约束

- `src/tests/round23-home-context-recommendation.spec.ts:73` 使用 `as any`。
- 实施方新增的类型逃逸源码门禁只扫描生产文件，因此没有检查到本轮新增测试自身的违规。
- 必须改为从 `saveManager.loadSettings` 的真实返回类型派生的最小合法夹具，不能改成其他断言或宽泛类型断言。

### P1：规定的标准全量 0 failed 未能独立复现

- Codex 标准全量：279 files；278 passed / 1 failed；5597 passed / 4 skipped / 3 failed，exit 1。
- 失败均位于既有 `recommendation-performance.spec.ts` 的 PERF-02、PERF-03、PERF-12；本轮未修改推荐引擎，但验收规则要求标准全量 0 failed。
- 随后单文件隔离复跑仍为 11 passed / 3 failed，未能复现实施报告所述低负载通过。本返工不得越界修改推荐引擎或放宽预算；应在真正低负载环境如实重跑并记录，不能把失败写成通过。

## 2. 已通过的独立验证

- 实际 diff 范围符合 23A-13 白名单；`RecommendationSection.vue`、`useRecommendations.ts`、`recommendationFeedbackOwner.ts`、App、GRV、IPC、数据库代码、主题和桌宠零修改。
- 生产链使用独立 `useRecommendations` 实例，context 为 `{kind:'resource', resourceType, resourceId, pageId}`、limit 3；首页 `{kind:'home'}` 实例保持独立。
- `operationId`/disposed 门禁、真实重试、不可用命中禁用、统一选择链与零路径解析/零资源动作方向成立。
- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 新定向：21/21；上一右栏回归：81/81。
- Emoji 脚本门禁通过；Emoji spec 58/58。
- Build：945 modules，exit 0。
- Electron Smoke：PASS，preload 235 keys，使用独立临时数据根；当前真实库前后未继续变化。
- `git diff --check`：通过；本轮无新增或修改 `.js`，`node --check` 不适用。
- Backups：670 files / 65863680 bytes；`pet-data.json` 不存在；`origin.pushurl=DISABLED`；`push.default=nothing`；既有 `src/fun-ui` 脏状态保留。
- 发现 10 个空 `grm-abi-probe-*` 目录，最新一个由本次 Smoke 产生；自动清理操作被执行环境策略阻止，未绕过限制。其余既有目录未触碰。

## 3. 阶段结论

23A-13 的核心功能实现暂不要求回退，但项目整体门禁不通过。不得 commit、不得推送私人 GitHub、不得进入“首页资源可用性与缺盘状态呈现”。下一轮只能修复测试类型逃逸、如实复跑验证，并等待用户明确决定真实数据库方向。
