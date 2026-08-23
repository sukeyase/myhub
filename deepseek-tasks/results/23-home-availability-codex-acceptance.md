# 第23阶段｜首页资源可用性与缺盘状态呈现 Codex 独立验收

验收编号：ACCEPT-084

验收日期：2026-08-23

结论：不通过

## 1. 验收范围

- 实施报告：`deepseek-tasks/results/23-home-availability-report.md`
- 生产代码：`HomeAvailabilityBadge.vue`、`HomeResourceContextContent.vue`、`HomeView.vue`
- 四语言 `home.json`
- 测试：`round23-home-availability.spec.ts`、`round23-home-context-recommendation.spec.ts`
- 状态文档：`CURRENT-STATE.md`
- 既有 `src/fun-ui` 脏子模块只读保留，不计入本轮实施范围。

## 2. 阻断问题

### P1-1：有真实路径但没有 StorageBinding 的当前选中资源被错误排除在探测边界之外

`HomeView.vue` 已从真实资源实例读取 `resourcePath`，但 `HomeResourceContextContent.vue:748-752` 的 `hasProbeInput()` 只接受真实 StorageBinding 或网站；仅有真实 `resourcePath` 时直接显示 unknown，完全不调用 `resolveResourceAvailability`。

这与权威设计和既有服务契约冲突：

- 设计 §5.1.14、§10、§18.2 均规定“列表不批量探测，但当前选中资源逐资源探测”。
- `ResourceAvailabilityService.resolveResourceAvailability(storageBinding, originalPath, isWebsite)` 明确允许 binding 为 null。
- 主进程 `storage-binding-service.js:102-130` 对 `resolveResourcePath(null, originalPath, false)` 有完整旧资源兼容逻辑：路径存在返回 AVAILABLE，不存在返回 RESOURCE_NOT_FOUND。

因此“不能猜造 StorageBinding”不等于“不能把真实 originalPath 交给既有解析服务”。当前实现会让一批合法旧资源或裸路径资源在被选中后永久显示“未知”，无法呈现真实文件缺失状态。

### P1-2：集成测试反向固化了错误行为

`round23-home-availability.spec.ts:704-710` 明确把 recent 条目被选择后仍为 0 次路径解析写成通过条件。该断言只证明列表级 0 探测和被选中后的 0 探测，没有覆盖本阶段要求的“选择后只探测当前项”。

返工时必须区分两个阶段：未选择时所有首页陈列仍为 0 次；选择携带真实路径的条目后，当前身份恰好 1 次。若既有 recent DTO 确实不携带路径，可以保留其 unknown/0 次降级，但必须用收藏资源或资源组水合成员等真实携带裸路径的入口完成集成覆盖，不得把所有无 binding 资源统一排除。

### P2-1：A→B→A 测试无法证明第一轮 A 不会覆盖第二轮 A

`round23-home-availability.spec.ts:466` 与 `:470` 让 A2 和迟到的 A1 都返回 AVAILABLE，最终断言仍为 available。即使代次门禁失效、A1 实际覆盖 A2，该测试也会通过。

必须让 A2 与 A1 返回可观察的不同状态，例如 A2 返回 RESOURCE_NOT_FOUND 并先提交，A1 迟到返回 AVAILABLE；在 A1 settle 后仍断言 missing。解析路径不得进入 UI 或模型，但状态必须可区分。

### P2-2：`git diff --check` 实际失败

独立运行发现 `deepseek-tasks/CURRENT-STATE.md:919: new blank line at EOF`，退出码 1；实施报告声称 exit 0 不准确。返工交付前必须清除该格式错误并重新运行门禁。

## 3. 已通过项目

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0 / 0 diagnostics。
- 定向测试：availability + recommendation + detail + folder/group + Emoji gate，共 5 files / 197 passed / 0 failed。
- 性能隔离复跑：`recommendation-performance.spec.ts`，14/14；本次 PERF-02、PERF-03、PERF-12 均在原预算内。
- 标准全量：281 files / 5645 passed / 4 skipped / 0 failed。
- Build：948 modules，exit 0，约 5.42s。
- Emoji：`node scripts/check-ui-emoji.js` exit 0。
- 本批没有新增或修改纯 `.js` 文件，`node --check` 不适用。

这些绿项不能抵消当前选中裸路径资源没有探测这一产品契约缺口。

## 4. 数据与 Git 安全

- 验收前后 HEAD 均为 `0be0328fba2fbe9a4fc9172c03f5fd87690c91ff`。
- `origin.pushurl=DISABLED`；`push.default=nothing`；私人备份 remote 未使用。
- 真实数据库前后均为 SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`。
- 主 `Backups` 保持 670 files / 65863680 bytes；`pet-data.json` 不存在。
- 系统 Temp 保持同一组 12 个历史 `grm-abi-probe-*-ud` 目录；未删除历史目录。
- 桌宠冻结区零改动；`src/fun-ui` 既有脏状态保留。
- 未执行 reset、checkout、restore、clean、stash、npm install 或 npm ci；未 commit、未 push。
- 标准全量的既有 `pretest:run` 执行了项目脚本 `npm rebuild better-sqlite3`；未访问或修改真实 database.db。

## 5. 结论与下一步

本轮不通过，不得进入“App 壳层死筛选镜像与全局筛选事件桥清理”，不得提交或上传当前失败批次。

下一唯一任务为：**第23阶段｜首页裸路径资源探测边界与异步代次测试修复**。只修复上述四项，并保持列表级零批量探测、推荐项直接消费 availability、StorageBinding 守卫链不改、resolvedPath 零写回、危险动作零调用。
