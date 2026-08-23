# 第23阶段｜帮助站生成产物 Emoji 永久门禁恢复 Codex 独立验收

- 日期：2026-08-23
- 验收编号：ACCEPT-077
- 对象：`results/23-help-site-emoji-gate-recovery-report.md`，并重新验收 23A-12 整体
- 结论：**通过。ACCEPT-076 的确定性 Emoji 门禁阻断已关闭，ACCEPT-075 的真实水合选择链修复保持通过；23A-12「首页右栏文件夹与资源组成员」整体正式完成，允许进入「首页右栏相似推荐与异步状态隔离」。**

## 1. 门禁修复结论

- HTML 十六进制实体现在先解码 code point，再复用同一 `EMOJI_RANGES` 判断；`&#x2F;`、`&#x3D;` 等普通实体不再误报，真实 Emoji、Dingbat、星形和箭头实体仍被检出。
- Prism 只按 `help-site/assets/prism-vendor-<hash>.js` 精确生成块形状跳过；普通 index、其他 vendor、src 同名文件和 `help-site/index.html` 均不被豁免。
- 新增 19 个门禁行为测试，原有 39 个零删除；独立运行及 build-help 后复跑均为 58/58。
- `npm run build-help` 重新生成 176 modules；入口引用的四个资产均存在，hash 与内容确定性不变，无孤立旧 chunk。
- 实施报告关于“help-site 未被 Git 跟踪、git ls-files 为 0”的陈述不准确：独立核对显示当前有 5 个 help-site 产物处于 Git 跟踪中。此次确定性重建没有产生 help-site diff；该文档误述不影响代码和门禁结论，已在本验收中纠正。

## 2. 23A-12 整体复验

- ACCEPT-075 的展示 DTO/真实资源选择断层继续关闭：成员使用真实 ResourceClass.fromJSON 实例，点击后 parentFolderId、评分、Tag、收藏、封面与格式保留；文件夹和资源组按新身份重查。
- 文件夹路径、资源组成员、身份 fail-closed、异步代次、卸载隔离、真实收藏广播和危险行为零调用均保持通过。
- TypeScript：exit 0，0 diagnostics。
- Emoji 门禁：CLI exit 0；Round 2C 58/58；build-help 后 CLI 与 58/58 再次通过。
- 23A-12 定向：38/38；核心四文件 143/143。
- 标准全量：278 files / 5579 passed / 4 skipped / 0 failed。
- Build：945 modules，exit 0，built in 5.64s。
- Electron smoke：PASS，preload 235 键，临时数据根已清理。
- `node --check scripts/check-ui-emoji.js`：exit 0；`git diff --check`：exit 0。

## 3. 安全核对

- 验收前 HEAD 与私人 `backup/main` 均为 `9294b5c5a06dfe87849429694b448ec1214ce954`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库保持 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / `2026-08-22T06:49:23.0632836Z`。
- Backups 保持 670 files / 65863680 bytes；`pet-data.json` 不存在；`grm-smoke-*`、`grm-cdp-*` 为 0。
- 测试与 Electron smoke 使用 mock、内存或独立临时根；真实 SaveData 未被测试数据使用。
- `src/fun-ui` 既有脏子模块保持原样。

## 4. 放行结论

下一唯一开发任务为 **「第23阶段｜首页右栏相似推荐与异步状态隔离」**。只增加右栏资源上下文推荐与右栏整体异步状态收口，不得同时进入完整缺盘状态、App.vue 或 GenericResourceView.vue 重构。

## 5. 验收后私人备份

- 功能与验收闭环提交：`093bf61e907a2bbac8381f3a49c18d2cdcd07be6`。
- 已显式推送到私人仓库 `sukeyase/resourcemanage` 的 `main`；推送后远端 main 与该提交一致。
- 备份前暂存集无 SaveData、Backups、database.db、环境文件、私钥特征或超过 100MB 文件；既有 `src/fun-ui` 脏子模块未进入提交。
- 旧公开 origin 的 `pushurl=DISABLED` 与 `push.default=nothing` 保持不变。
