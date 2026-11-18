# 自定义打开 A R4 菜单规格首复验

2026-10-31，任务 `/root/open_with_combined_gate`。结果 `TARGETED_PASS`：仅 main 明确授权的一份完整 menu-owner 规格通过；不是自定义打开功能的整体独立验收。

## 准入与运行

- 已读 R4 continuation 报告、errors 和 stopWrites 回执 `open-actions-resume-r4b-20261031-0549-01`。本轮两改动叶 `ResourceOpenWithDialog.vue` 与 `resource-open-with-menu-owner.spec.ts` 及七个相关依赖，APP/N 共核 9/9 逐字节一致。未同步或修改任何源、测试、工具和共享文档。
- 使用 N 既有 Node/Vitest portable，运行 `node node_modules/vitest/vitest.mjs run --config vitest.portable.config.js --no-cache --no-color --reporter=default --reporter=json --outputFile.json=<owned evidence>/menu-r4-first.json src/tests/desktop-rebuild/resource-open-with-menu-owner.spec.ts`。
- 新建 owned 根 `.grm-workspaces/terra-open-with-a-r4-gate-20261031-01`：TEMP/TMP/TMPDIR 指向其 `temp`，GRM_TEMP_DATA_ROOT 指向 `data`；GRM_ROUND23_EXTERNAL_IO、GRM_SMOKE_TEST、GRM_ROUND23_IPC_DENIAL_DIAGNOSTIC 均设 0。未打开真实 SaveData/Backups、启动 app 或外部程序，未运行 npm pretest、native 重建、安装、Git 写入、其他测试、types、Build、GUI 或清理旧根。
- 开始 `2026-10-31 13:50:26.276 +08:00`，结束 `13:50:32.282 +08:00`；Vitest 进程 **exit 0，1 文件 8/8 通过，0 failed，0 pending**。JSON success=true，八项断言状态均 passed。完整 stdout、stderr、JSON、命令/环境/时间/退出码保留于 `.grm-workspaces/terra-open-with-a-r4-gate-20261031-01/evidence/menu-r4-first.*`；R1/R2/R3 首证未覆盖。
- stderr 未出现 `Unhandled`、`ReferenceError:`、`TypeError:`、`Error:`、`ERROR`、缺 images 配置或缺 pageId 记录。它仍有 Vue 组件未解析告警（`fun-empty-state` 42 次、`fun-pagination` 42 次、`fun-button` 7 次）和一次 Vite CJS API deprecated 提示；原日志保留，不把 mock 环境告警当作视觉验证。
- APP tracked dirty 计数前后均 221；这一计数不能证明完整工作树逐项不变。

## 本次实际到达的受控断言

1. 真实 GRV 资源右键菜单进入临时选择，K ACK 之前不计访问，ACK 后按测试断言记录一次；取消不 dispatch/save/activity。
2. 已移除程序：mount 和菜单展开阶段无 options 调用，打开弹窗后的首次 options 请求携带原 program，收到不存在后第二次明确以 null 请求候选；移除提示、选择临时程序、dispatch 中保留原 resourceChoice 且附临时 choice，以及原字段未被清除的断言均到达。
3. 真实 GRV 菜单快照在相同 ID 对象替换后不 dispatch；两个漫画受控竞争分别到达旧 A 的延迟 ACK 不覆盖 B 的 viewer 状态/保存/activity，以及同资源详情与菜单并发只 dispatch 一次且首请求仍可提交 viewer/记录一次；两个 deferred 的 finally 都释放并 drain。
4. 跨页 group 中的合成漫画成员：实际 resolver 输入、原路径和资源 choice 传入受控 K，随后读取 images 源页、经 fake SQLite 一次保存对应成员访问记录、当前页不整体保存、activity 指向 images 源页的断言均到达。另有 `useResourceLibraryActions` 层独立重复请求去重用例。

这些都是 happy-dom、合成资源与受控 IPC/存储证据；GRV 的 ComicViewer 显示组件被 stub，不能证明真实图像、外部程序、可见窗口或冷启。主卡保 summary-only，不声称存在可见卡片主按钮或双击。

R3 的 types exit 0、actions 10/10、video 7/7、editor 9/9 与本次 R4 是不同次运行；R4 还修改了 dialog 源，本任务未重跑 types。旧回归、Build、真实 Electron/GUI、视觉、外部目标及整体整合均 `NOT VERIFIED`，交 main 决定后续已授权边界。
