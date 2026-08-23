# 第23阶段｜首页右栏相似推荐验收阻断修复与数据库方向澄清 Codex 独立重新验收

- 验收编号：ACCEPT-079
- 日期：2026-08-23
- 结论：**不通过**
- 基线 HEAD：`d73915bb66e041aed66d4bcc14ce17d60addc703`

## 阻断

1. **数据库授权不可独立核实。** DeepSeek报告自述用户回复B，但当前Codex对话没有直接授权原文。数据库基线属于用户决定，不能仅相信实施报告。当前真实库为 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 / UTC `2026-08-23T08:43:58.4133014Z`，本次验证前后未变化；在用户向Codex直接确认B前，A332登记不生效。
2. **夹具类型校验为空约束。** 新测试已移除显式 `as any`，但 `saveManager.loadSettings` 当前推导为 `Promise<any>`；因此 `satisfies Awaited<ReturnType<typeof saveManager.loadSettings>>` 实际是 `satisfies any`，没有验证夹具结构。应改为无断言、无伪类型声明的 `mockImplementation(async () => ({ recommendations: { enabled } }))`，并在报告中如实说明生产返回类型仍是any且不属于本批修改范围。
3. **性能与全量仍失败。** 独立性能复跑为11/14，PERF-02、PERF-03、PERF-12失败；标准全量为279 files / 278 passed / 1 failed，5599 passed / 4 skipped / 1 failed，唯一失败PERF-02。该套件已连续在隔离环境超预算，不能继续只按并发噪声豁免；需要先做只读可复现性与瓶颈审计，再决定优化引擎还是修正测量方法，禁止直接放宽预算。
4. **临时目录报告不准确。** 系统Temp现有12个空 `grm-abi-probe-*`，最新两项来自本轮DeepSeek与Codex运行；报告称无残留不成立。当前执行环境阻止自动删除，Codex未绕过策略。

## 通过证据

- TypeScript：0 diagnostics。
- 23A-13定向：21/21；上一右栏回归：81/81。
- Emoji脚本门禁及spec：58/58。
- Build：945 modules，exit 0。
- Electron Smoke：PASS，preload 235 keys，独立临时数据根；真实数据库前后不变。
- Backups：670 files / 65863680 bytes；pet-data不存在；`origin.pushurl=DISABLED`；`push.default=nothing`；既有`src/fun-ui`脏状态保留；`git diff --check`通过。

## 结论

23A-13核心功能不要求回退，但整体仍不允许提交、推送或进入23A-14。下一步先完成推荐性能预算可复现性审计与测试夹具诚实收口；数据库Branch B需用户在Codex对话直接确认。
