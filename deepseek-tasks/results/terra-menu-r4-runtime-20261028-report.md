# R4 菜单夹具首次门禁报告

日期：2026-10-28；owner：/root/terra_menu_r4_and_runtime；parentThreadId：01a16425-eb5d-7801-a4df-5d155ae7e774；deliveryId：cc2445d3-6144-4d9f-8d11-d3035e2aa9fa。

## 结果

FAIL / FIX_REQUIRED。N 全局 TypeScript 首次运行退出 2，产生两处 TS2339。遵照“任何红灯后只读诊断”停下，owner/favorite 两个完整 spec 未运行，APP Vite Build 未运行，GUI、Electron、游戏解释器均未运行。无法据此确认 R4 业务反例通过，也没有新 dist 版本。本轮没有更改生产、测试或工具。

- src/tests/desktop-rebuild/all-resource-context-menu-owner.spec.ts:479:67：dialogResourceData.artist 在 BaseResources 类型上不存在。
- 同一 spec :494:60：audioFolder.artist 在 BaseResources 类型上不存在。

只读核查：makeResource 返回 BaseResources；dialogResourceData 显式断言为 BaseResources。AudioFolder 子类在 src/configs/resources/audioFolder.ts:35 定义 artist。这解释两条静态类型诊断，不证明运行时行为或产品缺陷。保留 artist、真实 AudioFolder 编辑字段、原目标/取消零写及其他业务反例，由实现 owner 处理类型后再获准重验。

## 审阅与范围

已读 R4 作者 9a2f8fd6-efb4-4218-b0df-b36bbce1d7ae 的 receipt/report/errors。所检两叶 APP/N ordinal 文本一致；查看 R3 首红相关的编辑草稿、真实 FilterSidebar 开关、missing-row 和 stale A/B 断言。APP 两 spec 在其 Git 中均为未跟踪文件，Git 无完整相对 R3 的差异；本任务只核对上述实际改动区域，不将其误称完整 R4 diff。main 已在激活前核过 writer 改动。

直接运行 N 既有 node node_modules/typescript/bin/tsc --noEmit --pretty false，一次；原始输出在同前缀 types.log。没有 npm pretest、native 重建、依赖切换、安装或下载。此前 R3 的首失败、结果与其它已绿用例均保留且未重跑。

## 数据与收尾

进程的 TMP、TEMP 和 GRM_TEMP_DATA_ROOT 均设为本任务事先确认不存在后新建的 C:/Users/34036/AppData/Local/Temp/grm-terra-menu-r4-runtime-20261028-01，Node os.tmpdir 实际一致。目录只见 Node 编译缓存，无 SaveData。类型进程已退出；没有访问真实 SaveData 或 Backups。

拟清理由本次创建的该临时根之前，已核准确绝对路径、无重解析点与无 SaveData；删除命令被自动审批拒绝，返回 blocked by policy，未执行删除。目录及其 node-compile-cache 保留，未换工具或方式绕过；后续清理须按现行策略处理。没有作任何 Git 写入。

测试和构建结论以实际证据为准：R4 owner/favorite 完整 spec、Build、真实菜单、CategoryPicker、KRKR/ONS 实机均 NOT VERIFIED。