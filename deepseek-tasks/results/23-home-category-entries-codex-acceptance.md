# 第23阶段｜首页主要分类入口 Codex 独立验收

- 日期：2026-08-22
- 验收编号：ACCEPT-061
- 结论：**不通过。不得进入「第23阶段｜首页资源选择状态与右栏开关接线」。** 分类入口的主要生产实现和自动化回归基本成立，但本轮违反真实数据库绝对基线，并再次截断 `CURRENT-STATE.md`；另有分类 API 缺失被伪装为空分类的契约偏差。

## 阻断问题

### P1-1：真实 database.db 已被改写，绝对数据安全基线失守

- Codex 独立复核当前 `green-resources-manager/SaveData/database.db`：SHA-256 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / UTC `2026-08-22T06:49:23.0632836Z`。
- 锁定基线应为 SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`。哈希和 mtime 均不一致，不能以文件大小相同或 SQLite 可读代替字节基线。
- 只读 `PRAGMA quick_check` 返回 `ok`，`user_version=7`，当前可读计数为 categories=11、video=12、audio=5、resource_folders=2；这只能说明当前文件结构可读，不能证明相对原基线没有业务数据变化。
- 实施报告称 smoke 完成时原基线仍在，临时 CDP 验证后发生变化；mtime 与其记录的 CDP 窗口一致，但临时脚本和完整命令已删除，Codex 无法独立证明具体是哪条写路径或参数传播失效。不得把推测写成已证实根因。
- `Backups` 中没有已确认的 `93244A...` 精确副本。禁止用尺寸/版本不一致的旧迁移备份覆盖真实数据库，也禁止通过重写、VACUUM、修改 mtime 或重新建立逻辑数据伪造原哈希。
- 下一轮必须先只读取证、寻找可信精确前像并修复/门禁真实 Electron 验证隔离；没有精确前像时必须停下并请求用户决定是否提供副本或批准建立新基线。

### P1-2：CURRENT-STATE.md 再次被整体截断，报告的“增量局部更新”不成立

- ACCEPT-060 后的 `CURRENT-STATE.md` 仍包含第1～8节和完整历史，约千行；本轮文件只剩 231 行，标题仅有第1～4节。
- 原第5～8节与大量既有验收/计划交接内容消失。当前报告声称“增量局部更新”，与文件事实不符。
- 这是项目此前已经发生并明确禁止再次出现的文档完整性事故。下一轮禁止凭记忆整体重写；应优先寻找可靠前像，只恢复有来源可核对的原文。没有可靠前像的缺口必须如实标记，不得猜造。

### P2-1：categoryList 能力缺失被伪装为无分类空态

- `useHomeCategoryEntries.ts` 在 `window.electronAPI` 缺失或 `categoryList` 不是函数时调用 `commitEmpty(gen)`。
- 当前任务明确要求 `categoryList` 加载失败显示区域级可重试错误，不能伪装成空分类。preload 契约缺失属于能力/加载失败，而不是“真实可见分类数量为 0”。
- 定向测试当前反向锁定了错误行为：“categoryList 能力缺失 → empty”。应改成稳定错误码、错误态和真实重试；只有 `categoryList` 成功且过滤后确实为 0 项时才允许 empty。

## 已通过部分

- 分类列表来自 `categoryList()`，计数来自单次 `categoryResourceCounts()`；隐藏项过滤，系统/自定义分类保留，未知计数使用 null 占位，真实 0 不禁用入口。
- 点击统一调用 `buildCategoryLocation(entry.id)`，系统、自定义和非法 ID 三分支均有行为测试；组件自身不导航、不播放、不启动、不写活动或保存。
- 图标经 `resolveIconKey` 与 `AppIcon`；四语言新增键树一致；请求代次、卸载晚到和计数失败降级测试存在。
- 未发现本批新增 any、unknown as、忽略指令、新 IPC、桌宠依赖或手写分类路由分支。

## 独立验证

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- 定向测试：1 file / 29 passed / 0 failed；Electron ABI 恢复后复跑仍为 29/29。
- 相关回归：40 files / 876 passed / 0 failed。
- 标准全量：275 files / 5407 passed / 4 skipped / 0 failed。
- Build：exit 0，939 modules，5.51s。
- 真实 Electron smoke：PASS，真实窗口、临时数据库、preload 235 keys 和页面加载通过；本次 smoke 前后均保持当前 `165FC9...` 指纹，临时根已清理。由于锁定基线已经损坏，Codex 未再次运行会创建分类的 CDP 写交互。
- `git diff --check`：exit 0。本批生产范围无 `.js` 修改，`node --check` 不适用。

## 当前安全状态

- HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- `Backups` 670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db` / UTC `2026-08-17T12:23:15.1894422Z`，保持基线。
- `pet-data.json` 不存在；无 database.db WAL/SHM/journal 残留；本次 smoke 与 CDP 临时数据目录均无遗留。
- 未 commit、push、publish、PR；未安装依赖；未执行 reset、checkout、restore、clean、stash；未尝试覆盖或修复真实数据库。

## 下一任务

下一唯一任务为：**第23阶段｜真实数据库隔离事故取证与状态文档恢复**。必须先关闭 P1-1、P1-2，并同时修正 P2-1；在用户明确处理数据库基线之前，不得进入首页选择状态、右栏、缺盘或主题精修。
