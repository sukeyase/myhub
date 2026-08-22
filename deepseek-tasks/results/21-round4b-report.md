# 第 21 阶段 Round 4B 实施报告（剩余固定页面共享外壳与页头统一）

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21 Round 4B | **日期**: 2026-08-11
- **性质**: 实施任务（修改指定范围内代码与测试）
- **范围**: FavoritesView / CategoryCenterView / RecentView / DatabaseView / ResourceView / CategoryResourceView 迁移到共享 AppPageHeader/AppStateBlock/AppChip，扩展 App.vue 页头所有权白名单
- **基线**: 主仓库 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）；嵌套仓库 `src/fun-ui` HEAD `b79f4503af9a9580949a9897cddc4122d8709edc`（未变）
- **安全声明**: 全程未 commit / push / publish / 创建 PR；未创建/切换分支或额外工作树；未 reset / checkout / restore / stash / clean；保留工作树全部未提交修改；未安装/更新/删除依赖；未修改 package.json / package-lock.json / node_modules；未访问/打开/修改真实 SaveData；未处理 macOS；未修改 src/fun-ui（仅复用既有共享组件）；未使用 Emoji 作为正式图标；未生成任何图片/Logo/背景/封面/AI 资产。

---

## 1. 修改文件及实际行为

### 生产文件（7）

| 文件 | 实际行为 |
|---|---|
| `src/App.vue` | `currentViewOwnsHeader` 白名单从 home/search 扩展为 home/search/favorites/category-center/recent/database/resource-view/category-detail（精确路由名，无模糊匹配）；全局 `content-header` 对已迁移页面不再渲染 |
| `src/pages/FavoritesView.vue` | 原 `.favorites-toolbar` 标题迁移到 `AppPageHeader`（views.favorites.name/description + icon=favorites）；名称搜索框与「清空筛选」按钮放入 actions 插槽；类型/标签筛选 chip 迁移到 `AppChip`（as=button + active + click 切换，业务语义不变）；loading/error/empty/filteredEmpty 四态迁移到 `AppStateBlock`（error 用 warning 图标 + retry action；empty 用 star-outline；filteredEmpty 用 search + clearFilters action）；移除 `.favorites-toolbar/.favorites-title/.filter-chip/.favorites-state` 私有样式，令牌化搜索框/按钮 |
| `src/pages/CategoryCenterView.vue` | 原 `.category-center-toolbar` 标题迁移到 `AppPageHeader`（views.category-center.name/description + icon=category-center）；「新建分类」按钮与「显示隐藏」toggle 放入 actions 插槽；loading/error 迁移到 `AppStateBlock`；自定义分类空态迁移到 `AppStateBlock`（empty + 创建 action）；移除 toolbar/state 旧样式，令牌化按钮/提示条 |
| `src/pages/RecentView.vue` | 原 `.page-header` 迁移到 `AppPageHeader`（recent.title/recent.description + icon=recent）；FunLoading 迁移到 `AppStateBlock`（loading）；空态迁移到 `AppStateBlock`（empty）；令牌化 `.recent-content/.resources-container` 背景/间距/阴影 |
| `src/pages/DatabaseView.vue` | 新增 `AppPageHeader`（views.database.name/description + icon=database）；「转换旧存档为新存档」「启用编辑模式」放入 actions 插槽（按钮文案走 `common.database.*` 四语言键）；loading/error 迁移到 `AppStateBlock`；表内空数据迁移到 `AppStateBlock`（empty，`common.database.emptyTable`）；移除 `.action-bar/.loading/.error/.empty` 旧样式，令牌化 `.btn-convert` |
| `src/pages/ResourceView.vue` | 新增 `AppPageHeader`（views.resource-view.name/description + icon=resource-view）；loading 迁移到 `AppStateBlock`（`app.loading`）；令牌化 `.resource-content/.resources-container` |
| `src/pages/CategoryResourceView.vue` | 原 `.category-resource-toolbar` 迁移到 `AppPageHeader`（title=分类名或 `categories.detail.title`、description=`categories.detail.description`、icon=分类图标经 resolveIconKey）；返回/在搜索中查看/排序 select 放入 actions 插槽；loading/error/empty 迁移到 `AppStateBlock`；移除 toolbar/state 旧样式，令牌化按钮/菜单/notice |

### locale（8 个文件，四语言）

| 文件 | 实际行为 |
|---|---|
| `src/locales/{zh-CN,zh-TW,ja,en}/common.json` | 新增 `database` 段：`convert/converting/enableEditMode/emptyTable`（转换/转换中/启用编辑模式/暂无数据），四语言补齐 |
| `src/locales/{zh-CN,zh-TW,ja,en}/categories.json` | `detail` 段新增 `description`（查看该分类下的全部资源等），四语言补齐 |

### 测试（3 个文件）

| 文件 | 实际行为 |
|---|---|
| `src/tests/round4b-header-ownership.spec.ts` | 新增，8 tests：真实 App.vue 外壳 × 8 个已迁移页面（真实组件）页头所有权 + actions 归属 + category-detail params + 未迁移页全局页头 + 多路由切换无残留 + 状态块（Database/Recent/ResourceView loading/error/empty）+ 无 Emoji |
| `src/tests/favorites-view-sync.spec.ts` | 更新：错误态重试按钮选择器 `.favorites-retry-btn` → `.app-state-block__action`（AppStateBlock 迁移后），保留原行为断言 |
| `src/tests/round4a-header-ownership.spec.ts` | 更新：第三测试的「未迁移页」示例从 `database`（本轮已迁移）改为 `messages`（仍未迁移），断言全局 content-header 仍显示（标题「信息中心」） |

## 2. 页头所有权最终列表

```
currentViewOwnsHeader = ($route.name ∈ {
  'home', 'search', 'favorites', 'category-center',
  'recent', 'database', 'resource-view', 'category-detail'
})

App.vue 全局 content-header 渲染条件：activeTabIsHome && !currentViewOwnsHeader
```

- 以上 8 个页面由自身 AppPageHeader 持有页头，App.vue 不再为其渲染全局 content-header。
- 其余未迁移页面（settings/messages/help/changelog/users/games/images/… 动态资源页/SettingsView 等）仍由 App.vue 显示全局 content-header。
- category-detail 带 `categoryId` 参数，路由名判定与参数无关，测试带 params 正常渲染（无伪失败）。

## 3. 每个目标页面的迁移结果

| 页面 | 页头 | 状态组件 | 原操作按钮位置 | 业务行为 |
|---|---|---|---|---|
| FavoritesView | ✅ AppPageHeader（唯一） | ✅ AppStateBlock ×4 + AppChip 筛选 | actions 插槽（搜索/清空） | 收藏筛选/分页/右键取消收藏不变 |
| CategoryCenterView | ✅ AppPageHeader（唯一） | ✅ AppStateBlock ×3 | actions 插槽（创建/显示隐藏） | 分类编辑/重命名/排序/隐藏/删除不变 |
| RecentView | ✅ AppPageHeader（唯一） | ✅ AppStateBlock ×2 | —（无操作按钮） | 最近浏览加载/点击导航不变 |
| DatabaseView | ✅ AppPageHeader（唯一） | ✅ AppStateBlock ×3 | actions 插槽（转换/编辑模式） | 存档转换/表浏览/编辑/删除/分页不变 |
| ResourceView | ✅ AppPageHeader（唯一） | ✅ AppStateBlock（loading） | — | 硬盘/分布统计加载不变 |
| CategoryResourceView | ✅ AppPageHeader（唯一，动态标题） | ✅ AppStateBlock ×3 | actions 插槽（返回/搜索/排序） | 分类资源水合/排序/load-more/移出分类不变 |

## 4. 新增/修改测试及真实测试数量

| 文件 | 状态 | tests | 结果 |
|---|---|---|---|
| `src/tests/round4b-header-ownership.spec.ts` | 新增 | 8 | 8 passed |
| `src/tests/favorites-view-sync.spec.ts` | 更新（选择器） | 16 | 16 passed |
| `src/tests/round4a-header-ownership.spec.ts` | 更新（未迁移页示例） | 3 | 3 passed |

## 5. 定向测试结果

`round4b-header-ownership + round4a-header-ownership + round4a-home-search + favorites-view-sync + category-center-view + category-resource-view + category-search-entry + nav-icon-integration + round3-navigation`
→ **9 files, 126 passed, 0 failed**（exit 0）

Round 2 图标/Emoji 门禁回归：`icon-registry + app-icon + round2a/2b/2c-emoji-gate + round2b-ui + round2c-ui`
→ **7 files, 124 passed, 0 failed**

## 6. 全量测试结果

- 全量 `npm run test:run` 最终轮：**197 files, 4117 passed, 5 skipped, 0 failed**（exit 0）
- 较 Round 4A 基线（196 files / 4109 passed / 5 skipped）：+1 测试文件（round4b-header-ownership 8 tests）、+8 断言。
- 说明：中途两轮全量出现 `recommendation-performance.spec.ts` 的 PERF-02/03/12 计时超预算（本机负载所致，与本轮改动无关，推荐引擎代码未触碰）；**单独复跑该文件 14 passed / 0 failed**（30.13s）后，重跑全量 0 failed。与 Round 2C 修复报告 §5.7 已记载的环境计时波动一致。

## 7. Build 结果

`npm run build` → **✓ built in 6.99s**（exit 0）。

## 8. TypeScript 新旧诊断分类

- 命令：`npx tsc --noEmit --pretty false`，诊断保存至 `C:\Users\34036\Desktop\codex\GreenResourcesManager\deepseek-tasks\results\21-round4b-tsc-diagnostics.txt`。
- 总数：**35 条**，全部为历史既有 —— `src/composables/**` 31 条（audio/game/image/novel/video/useResourceFilter/useResourceDragDrop/createResourcePage 等）+ `src/utils/NotificationService.ts` 4 条（与 Round 4A 视觉修复报告 §11 基线完全一致）。
- **本轮修改/新增文件新增诊断：0 条**（`App.vue / FavoritesView / CategoryCenterView / RecentView / DatabaseView / ResourceView / CategoryResourceView / round4b-header-ownership.spec.ts` 等均无 `error TS`）。
- 未使用 any / @ts-ignore / 排除文件 / 关闭 strict 掩盖新增错误。

## 9. Emoji 门禁结果

`node scripts/check-ui-emoji.js` → 退出码 0，「通过：正式 UI 无 Emoji/符号图标。」（本轮修改页面与 locale 无 Emoji；未扩大 allowlist）

## 10. diff check 结果

`git diff --check` → 退出码 0（仅有既存 LF→CRLF warning，非错误；无空白错误）。

本轮未修改任何 `.js/.cjs/.mjs` 文件（`node --check` 无本轮新增 JS 目标；既有 electron/*.js 等修改来自前序阶段，非本轮）。

## 11. HEAD、pushurl、push.default 和 fun-ui 状态

| 项 | 值 |
|---|---|
| 主仓库 HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓ 未变 |
| remote.origin.pushurl | `DISABLED` ✓ 未动 |
| push.default | `nothing` ✓ 未动 |
| 嵌套仓库 src/fun-ui HEAD | `b79f4503af9a9580949a9897cddc4122d8709edc` ✓ 未变 |
| 嵌套仓库 status | 既有 16 个已修改文件保留（Round 2B/2C），本轮未改动 fun-ui |

## 12. 数据库测试前后指纹

真实数据库：`green-resources-manager/SaveData/database.db`（仅读取文件属性与 SHA-256，未通过 SQLite 或应用打开）

| 项 | 开始 | 结束 | 结论 |
|---|---|---|---|
| 大小 | 200704 bytes | 200704 bytes | 一致 |
| LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 同 | 一致 |
| SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 同 | 一致 |

测试全部使用 mock electronAPI / 内存路由 / `:memory:` / 临时目录；未触发真实 SaveData。

## 13. 未验证的真实 Electron 视觉项目

以下为代码层已验证、但未在真实 Windows Electron 窗口人工目视的项目（遵循约束：本环境无法截图）：

- [ ] 8 个已迁移页面在真实窗口中的 AppPageHeader 标题/说明/actions 布局与间距
- [ ] FavoritesView 搜索框入 actions 插槽后的窄窗口换行；AppChip 筛选 active 态（check 图标 + 主色）观感
- [ ] DatabaseView 转换按钮/编辑模式 toggle 在 actions 区的视觉位置；ResourceView/CategoryCenterView 页面间距
- [ ] 四语言下新增文案（common.database.*、categories.detail.description）长度不裁切
- [ ] 深色/legacy 主题下各页 AppPageHeader/AppStateBlock/AppChip 对比度
- [ ] `prefers-reduced-motion` 下 AppStateBlock spinner 静止

## 14. 明确声明

1. **未进入 Round 4C、Round 5 或第 22 阶段**；本轮完成即停止，等待 Codex 验收。
2. **未执行** commit / push / publish / 创建 PR；未创建/切换分支或额外工作树；未 reset / checkout / restore / stash / clean。
3. 工作树全部既有未提交修改原样保留（含第 20 阶段 R5 及第 21 阶段 R1–4A）。
4. 未安装/升级/删除依赖，未修改 package.json / package-lock.json / node_modules。
5. 未访问/打开/修改真实 SaveData/database.db（指纹前后一致）。
6. 未修改 src/fun-ui；仅复用既有 AppPageHeader/AppStateBlock/AppChip 共享组件。
7. 未使用 Emoji 作为正式图标；未生成任何图片/Logo/背景/封面/AI 资产。
8. 全量测试 0 failed（含单独复跑通过的推荐性能文件）；如有失败本报告如实列出（当前无）。

---

**状态**：Round 4B 完成。不自行进入 Round 4C / Round 5 / 第 22 阶段，等待 Codex 验收。
