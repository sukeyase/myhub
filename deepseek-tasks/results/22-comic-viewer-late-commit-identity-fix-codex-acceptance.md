# 第22阶段｜漫画查看器晚到提交与权威身份修复 Codex 独立验收（ACCEPT-032）

- 日期：2026-08-18
- 结论：**不通过；不得进入第23阶段。**

## 1. 已通过部分

- ComicViewerLease 已真实进入生产链路；B 接管、close、dispose 后，旧 handler 不再通过最终 `openViewer(true, lease)` 重开查看器。
- preview handoff 与 direct handler 的 items 查找均改用共享 `resourceIdentityKey`；同 id、不同 resourceType 的 R4 真实 GRV 用例通过。
- 原 34 例保留，新测试增加到 39 例；页面加载 generation、viewer 状态唯一所有权、resolvedPath/canonicalPath、关闭矩阵等既有行为未回归。

## 2. 阻断问题

### 2.1 R1 没有证明“旧 A 不产生错误 activity/save”，实际已经写入

`GenericResourceView.vue:2688-2698` 在第一次 lease 校验后立即修改 A 的 `visitedSessions` 并调用 `saveData()`，随后才等待保存完成。若保存 pending 期间 B 接管或 close/dispose，第二次 lease 校验只能阻止最终打开和外层 `activityAdd`，无法撤销已经发生的 A 字段修改与数据库保存请求。

R1 在 `comic-viewer-session.spec.ts:1077` 明确等待 A 的第一笔 save 已经发起，之后才打开 B；测试最终只断言 `activityAdd` 只有 B，没有断言 A 的 `visitedSessions` 未变化，也没有断言保存载荷只包含 B。R3 更明确接受 `sqliteSavePageResources` 已调用一次。实施报告将“外层 activityAdd 未发生”等同于“无错误 activity/save”，结论不成立。

修复必须先定义唯一、可验证的提交点：要么在任何不可撤销的资源字段/数据库写入之前完成当前 lease 的可见会话提交，使随后 activity/save 对应一个确实已显示的资源；要么采用真正能在持久化开始前再次验证并取消的机制。不能继续采用“先修改并启动保存，保存返回后才判 stale”的结构。

### 2.2 resourceType 缺失仍会生成可匹配身份

`useComicViewerSession.ts:130-136` 只拒绝缺失 id；resourceType 缺失时 `typeStr` 变成空字符串并返回 `:id`。两个都缺 resourceType、但 id 相同的对象仍会互相匹配，违反 PLAN-031 明确要求“id 或 resourceType 缺失不得错误命中”及报告 §3.2 的声明。R4 只覆盖两个都具备 resourceType 的对象，没有缺字段正反例。

### 2.3 成功结果缺 lease 时仍 fail-open

`ResourceActionHandlers.ts:387-408` 将 lease 视为可选：成功 load 没有 lease 时跳过前后两次校验，并回退调用 `showComicViewer(true)`，最后返回成功 read。对于接入新 session 的生产 context，`openViewer(true)` 会拒绝无 lease，但 handler 仍报告成功并触发外层 activity，形成“未显示却成功”的不一致。PLAN-031 的事务 token 应对漫画/单图成功提交为必需条件，不能静默退回旧路径。

## 3. 独立验证

- TypeScript：exit 0，0 diagnostics。
- 漫画会话 + C9 + C8：3 files / 95 passed。
- 17 文件定向回归：321/321。
- 标准全量：264 files / 5065 passed / 4 skipped / 0 failed，exit 0。
- Build：902 modules，built in 5.18s，exit 0；仅既有 Vite/Sass/chunk 警告。
- `git diff --check`：exit 0；仅既有 LF/CRLF 提示。
- 本轮无 JavaScript 修改，`node --check` 不适用。

自动化全绿是因为 R1/R3 接受已经发起的 A 保存，且缺少 resourceType 缺失与成功无 lease 的反例，不能覆盖上述行为缺陷。

## 4. 安全与隔离

- HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库 SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`。
- 应用根 Backups：670 files / 65863680 bytes；最新文件与 UTC mtime匹配基线。
- `pet-data.json` 不存在；无 `.tmp/.bak/.orig/.rej` 产物；桌宠冻结区无本任务改动。
- 未安装依赖，未 commit/push/publish/PR，未执行禁止的 Git 操作。

## 5. 下一步

下一任务固定为“第22阶段｜漫画查看器可见提交原子化与身份缺失拒绝”。只修三个阻断并补精确反例；其余 PLAN-030/031 已通过行为冻结，不进入第23阶段。
