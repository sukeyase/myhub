# 第23阶段｜核心桌面 UI 实施设计第二轮 Codex 独立复验

- 验收编号：ACCEPT-046
- 日期：2026-08-20
- 对象：`results/23-core-home-information-architecture-design-v2.md` 的 ACCEPT-045 修订版
- 结论：**不通过；不得开始 23A-02 或其他第23阶段 UI 实施。**

## 1. 独立核对结论

ACCEPT-045 的五项原始阻断中，A～D 已关闭，E 的页面能力筛选已修正，但资源包候选页面截断仍留下一个会漏真实数据的阻断。

已关闭：

1. 页头迁移已拆为 23E-04～23E-07 四个原子所有权切换阶段，23E-08 单独最后退役全局旧页头；页面页头与 `App.vue.currentViewOwnsHeader` 名单同一 diff 修改，路由与 `UserView.vue` 父子结构和真实源码一致。
2. Round 23B 已冻结 `App.vue`；批量导入导航和宿主抽取前置到 23A-16/23A-17，现有 `home-open-batch-import` 稳定监听保留在 App 并只负责一行转调，未再与 X-2/X-2a 冲突。
3. `activityAdd` 与 `activityQuery` 已分别定义真实成功/失败 envelope；字段与 `electron/database/resource-activity.js` 及 `src/types/resourceActivity.ts` 一致，preload、仓储、TypeScript、源码门禁的测试职责已分开。
4. 阶段标题已改为「首页继续阅读与最近播放入口」；继续阅读明确从一次 `sqliteGetPageData('novels')` 全量读取，最近播放不再伪装成续播。
5. 资源包查询已改为先从 `categoryList()` 推导 group-capable pageId，能排除隐藏、非法 ID 和不允许 `video` 的页面，避免对十个系统页面盲调及正常路径的 `RESOURCE_TYPE_MISMATCH`。

## 2. 唯一剩余阻断

### P1：首页资源包在查询前固定截断前三个 group-capable 分类，会漏掉真实资源包

设计 §8.5.2 第 5 步先按 `sortOrder/id` 排序并只取前 K 个页面（默认 K=3），第 6 步才调用 `mediaGroupList`；第 7 步却把这个局部结果按 `updatedAt` 排序并取首页卡片。由此会出现确定性漏数：前三个允许页面都为空，而第 4 个自定义允许页面存在资源包时，首页仍显示空状态；第 4 个页面存在全局最新资源包时，也不可能进入“按 updatedAt 降序”的结果。这里限制的是分类位置，不是 IPC 并发，因此不能证明首页展示的是实际存在或最新的资源包。

修复要求：

1. 仍然只查询通过 group-capable 筛选的页面，绝不能回退为全部可见页面或十个系统页面盲调。
2. 移除“查询前固定取前 K 个 pageId”的规则。对全部 group-capable pageId 使用明确的有限并发和每页 `limit`/`offset`；当前仓储单页已按 `updatedAt DESC, id ASC` 返回，首页只需每页取足以覆盖最终展示数的首批候选，再做全局稳定合并。
3. 明确全局排序及并列规则，例如 `updatedAt DESC → group.id ASC`，再取首页展示 1～2 张；不得先按分类顺序截断候选页。
4. 失败隔离规则保留；若部分页面失败，可以展示成功页结果，但状态应保留“部分加载失败”信息供重试，不能把局部成功冒充完整全局结果。
5. 新增至少两个测试：`group-capable` 页面数大于 3 且只有第 4 页有组时必须展示；第 4 页拥有全局最新组时必须排第一。另增加有限并发上限断言。
6. 同步修订 §2.3/§2.4、§5.1.8、§8.5、§10、§11、§15.1、§19、附录 B-10、实施报告与 `CURRENT-STATE.md` 中所有“前 K 默认 3”复述。

## 3. 真实工程与安全验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- `npm run test:run`：267 files passed；5134 passed / 4 skipped / 0 failed；exit 0。测试运行使用既有 mock、`:memory:` 或临时目录链路，真实数据库指纹未变化。
- `npm run build`：exit 0，908 modules transformed。
- `git diff --check`：exit 0；只有既有 LF/CRLF 警告。
- 本轮候选修订为 Markdown 文档，未新增或修改 JavaScript，`node --check` 不适用。
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`，与基线一致。
- `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`，与基线一致。
- `pet-data.json` 未创建；桌宠仍冻结；未发现新增 `*.tmp/*.bak/*.orig/*.rej`。
- 未 commit、push、publish、PR、reset、checkout、restore、clean、stash 或安装依赖。

## 4. 阶段状态

PLAN-041-v2 仍未通过，ACCEPT-045 的 A～D 与 E 的页面能力筛选部分已关闭，只剩上述“查询前截断分类导致漏真实资源包”阻断。修订并重新验收通过前，不得开始「第23阶段｜首页搜索入口与规范搜索路由接线」。
