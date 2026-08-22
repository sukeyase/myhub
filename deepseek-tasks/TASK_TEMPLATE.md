# Claude Code 单阶段通用执行模板

所有编号任务都必须遵守 `MASTER-PLAN.md`、`CURRENT-STATE.md`、`README.md`、`C:\Users\34036\Desktop\codex\DEEPSEEK_DEVELOPMENT_SPEC.md` 和用户最新指示；冲突时以用户最新指示、更严格的安全约束、`MASTER-PLAN.md` 和 `CURRENT-STATE.md` 为准。

## 状态同步门禁

- 每次新对话开始时，必须先完整读取 `MASTER-PLAN.md` 和 `CURRENT-STATE.md`，不得只依赖聊天上下文或旧报告。
- 用户调整功能、视觉、主题、角色、优先级或阶段边界时，必须在同一轮同步 `CURRENT-STATE.md`；范围或阶段变化时同步 `MASTER-PLAN.md`。
- 每次代码实施或验收完成后，必须更新当前阶段、完成项、阻塞项、测试证据和下一轮唯一任务。
- 完成报告必须列出本轮对开发方案和当前状态文档的修改；未同步文档不得宣称本轮完成。

## 设计门禁

- 新对话第一次只检查真实代码、现有 `git diff`、测试与阶段依赖，保存该阶段实施前设计报告，不修改项目代码。
- 设计报告经 Codex 验收通过后，才在同一阶段实施；禁止顺手开始下一阶段。

## 实施前必须报告

- `git status --short --branch`、当前 HEAD、remote push 保护状态。
- 已阅读的关键文件。
- 数据模型、迁移、Repository、IPC/preload/类型、UI 与错误码的完整链路。
- 并发、事务、回滚、数据兼容、安全和性能风险。
- 预计修改文件、测试矩阵和明确不做事项。

## 完成后必须报告

- 实际修改文件和用户可见变化。
- 数据迁移与旧数据兼容情况。
- 精确测试命令和真实结果；未运行必须明确写出。
- `git diff --stat` 和 `git status --short`。
- 尚未验证或需要下一任务处理的内容。
- 是否逐项满足当前任务完成标准。
- `CURRENT-STATE.md` 已同步的内容；若范围或阶段发生变化，同时列出 `MASTER-PLAN.md` 的修订。

## 通用禁令

- 禁止 push、publish、PR、远程写入和数据上传。
- 禁止 commit、reset、checkout、restore、stash、clean 或覆盖现有未提交修改。
- 禁止插件化、云端推荐和遥测。
- 禁止覆盖用户修改、删除真实资源或修改真实 SaveData 做测试。
- 测试数据库只能使用 `:memory:` 或临时目录。
- 禁止顺手开发下一编号任务。
- 禁止用跳过测试、删除断言、吞异常或 TODO 代替完成。
