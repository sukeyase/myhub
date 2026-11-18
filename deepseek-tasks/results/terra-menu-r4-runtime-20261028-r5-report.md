# R4 类型修正后首次完整复验

日期：2026-10-28；owner：/root/terra_menu_r4_and_runtime；parentThreadId：01a16425-eb5d-7801-a4df-5d155ae7e774；deliveryId：303025b1-50f3-4778-bb01-073a826fbc63。

## 结果

FAIL / FIX_REQUIRED。N 全局 TypeScript 修正后一次退出 0；两个完整 spec 首次合计 9 项，8 passed、1 failed、0 pending，Vitest 退出 1。owner spec 6/6 passed；favorite spec 2/3 passed。按红灯边界没有运行 APP Vite Build、GUI、Electron 或解释器；没有新 dist 版本。未改生产、测试或工具。

失败为 favorite spec 的贯通用例：在 :525 调用 toggleFavoritesOnlyFilter 时，:173 的 sender.wrapper.findComponent({ name: 'FilterSidebar' }) 未找到匹配组件，:174 抛出 “Real FilterSidebar is not mounted”。这证明该定位失败，不足以单凭报错文字断定产品页面未挂载，也没有确认根因。

到达失败前，该完整用例执行了九类叶子逐次菜单收藏、受控真实 repository、广播、JSON/version/timestamp/索引与 cache/scoped 投影断言，以及相同 id 跨类型两行断言。随后筛选开启、取消收藏筛选恢复、missing-row 错误反馈和 stale A/B 分支均未到达，整个贯通用例仍为 FAIL，不能将其作为完成通过。

## 只读诊断线索

生产 GenericResourceView.vue:27–59 的 left slot 中包含 FilterSidebar，:745 导入、:969 注册；FilterSidebar.vue:159–160 声明 name。测试 sender 在 :429 使用 useActualFilterSidebar=true，但其后 :435 和 :446 继续挂载默认会 stub FilterSidebar 的其他 GRV。测试 helper :172–174 按名称查询 sender。源码仅支持进一步检查这些挂载/组件定位的关系，不能证明哪一步导致缺失。

另查当前 Vue Test Utils 在 vue-test-utils.cjs.js:8320 设置 Vue.transformVNodeArgs，Vue runtime-core.cjs.js:7483–7489 将该 transformer 存在模块级变量；每个测试 mount 的 stub 配置可能影响后续其他组件重新渲染。这是有源码依据但尚未运行受控反例的夹具假设，不作为已确认根因，也不因测试红就改产品。

## 范围、证据和安全

已读作者 6b76e03e-66f9-4301-a50c-82771e5ccbcf 的 receipt/report/errors，核 AudioFolder.fromJSON 和 Partial<AudioFolder>；artist 值、字段、原目标与取消零写断言仍在。两份 APP/N spec 的 ordinal 文本一致。上一份 tsc 首红未覆盖。

- 同前缀 r5-types.log：本轮 tsc 首次退出 0。
- 同前缀 r5-tests.log / r5-tests.json：首次两个完整 spec 输出及结构化结果，退出 1。
- 直接使用 N 的 Node v24.15.0/ABI137、既有 Vitest 和 TypeScript 入口；未使用 npm pretest/native 重建/安装/下载，未重跑其它已绿 spec。
- 复用本任务此前创建的 C:/Users/34036/AppData/Local/Temp/grm-terra-menu-r4-runtime-20261028-01；启动前后核对仅 Node 编译缓存、无 SaveData。测试用 SQLite 由既有 fixture 在该根下创建并由 fixture 收尾。真实 SaveData/Backups 未访问。
- 既有临时根删除在前轮被自动审批以 blocked by policy 拒绝；本轮未再尝试清理该根，也未换路径绕过。无 Git 写入。

真实菜单、CategoryPicker、KRKR/ONS 实机及组合构建均 NOT VERIFIED。