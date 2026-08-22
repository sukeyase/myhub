# 第23阶段｜首页最近浏览横向陈列 Codex 独立验收

- 验收编号：ACCEPT-052
- 日期：2026-08-21
- 对象：设计内部 ID 23A-05
- 结论：**不通过。不得进入「第23阶段｜首页继续阅读与最近播放入口」。先实施「第23阶段｜首页最近浏览水合失败与活动身份保持修复」。**

## 1. 阻断项

### P1-1：页面水合失败被伪装成“资源已删除”或空状态，错误重试链失效

`src/composables/useHomeRecentEntries.ts` 的 `loadPageIndex` 在 `sqliteGetPageData(pageId)` 抛错、缺少 API、返回 `ok:false` 或返回非数组时均返回空 `Map`。随后 `hydrateActivities` 把该页的全部活动当成无法解析的资源计入 `skipped`，并以 `loading=false/error=''` 提交；如果相关活动都在失败页，HomeView 会显示“暂无最近浏览”，且没有重试按钮。visitedSessions 兜底也会静默跳过失败页并把部分结果或空结果表述为完整成功。

这不是“活动指向已删除资源”：IPC 读取失败时无法判定资源是否存在。PLAN-041-v2 §5.1.5 要求加载错误经 `AppStateBlock` 展示且重试真实重发；当前实现只覆盖 activityQuery 失败，没有覆盖水合来源失败。

修复必须区分至少三种结果：成功索引、请求失败、代次失效/已卸载。活动水合任一必需 pageId 失败时进入错误态并保留真实重试；兜底扫描任一页面失败也不得冒充完整空结果。不得把失败行增加到“资源已删除” skipped 中。

缺失测试：`sqliteGetPageData` 返回 `ok:false`、抛错、API 缺失，以及这些错误发生在活动水合与 visitedSessions 兜底两条路径时的错误态、重试调用次数和旧代次丢弃。

### P1-2：活动记录中的权威资源身份未被用于构建条目

活动记录已经提供 `resourceType`，但 `hydrateActivities` 调用 `buildEntryFromRow` 时没有传入该字段；`buildEntryFromRow` 只读取水合 JSON 内重复的 `row.resourceType`。因此合法活动行在 JSON 缺少该字段时被错误跳过，JSON 内字段陈旧或不一致时还可能形成错误的 `canonicalType`、过滤身份和选择 key。

`sqliteGetPageData` 的真实实现只是解析资源表 `jsonData` 并展开，未承诺为旧数据补写 `resourceType`。本轮只读数据库复核也确认既有 `video` 表中存在缺少 `resourceType` 的真实 JSON 行。现有测试 helper 为所有 mock 行都主动补上 `resourceType`，没有覆盖真实兼容分支。

活动水合路径必须以活动行的 `resourceType` 经既有 `normalizeResourceType` 后作为权威身份；水合行只提供名称、封面、格式等展示字段。若水合行也有资源类型，可做一致性校验，但不得让其覆盖活动身份。测试必须覆盖水合 JSON 缺少类型以及水合 JSON 与活动类型不一致的场景。

## 2. 已通过但不足以放行的验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试：5 files / 121 passed / 0 failed；其中新增最近浏览 spec 为 37 passed。
- 标准全量：271 files / 5244 passed / 4 skipped / 0 failed。
- `npm run build`：exit 0。
- `git diff --check`：exit 0，仅既有 LF/CRLF 警告。
- 本批无新增或修改 `.js` 文件，`node --check` 不适用。

自动化测试全绿只能证明当前测试覆盖的分支通过，不能关闭上述缺失行为分支。

## 3. 范围与安全

- `git status --short`：704 条；相对 ACCEPT-051 的 701 条增加 3 个本批新增应用文件，长期脏工作树完整保留。
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`。
- `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`。
- 两处 `pet-data.json` 均不存在；桌宠冻结区未被本批修改。
- 未发现本批新增 `.js`、tmp、bak、orig、rej 或调试残留。

## 4. 下一步

只允许实施「第23阶段｜首页最近浏览水合失败与活动身份保持修复」。修复范围限于 `useHomeRecentEntries.ts`、最近浏览定向 spec、实施报告与 CURRENT-STATE；若不需要修改 HomeView、HomeRecentStrip 或四语言文案，则保持零修改。修复通过 Codex 重新验收前不得进入继续阅读、最近播放或其他后续首页内容。
