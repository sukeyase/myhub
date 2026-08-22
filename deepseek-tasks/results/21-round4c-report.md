# 第 21 阶段 Round 4C 实施报告（动态资源页/设置页共享外壳 + 左右辅助区 + 视频默认内置播放）

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21 Round 4C | **日期**: 2026-08-11
- **性质**: 实施任务（修改指定范围内代码与测试）
- **范围**: 动态资源页（GenericResourceView 驱动）与设置页（SettingsView）迁移到共享 UI 基础组件；接入 library-shell / ui-shell / AdaptiveWorkspaceShell 个人媒体库布局；完成左右辅助区隐藏/弹出/窄窗响应式；视频默认播放 external→internal 并保留“使用系统默认程序打开”
- **基线**: 主仓库 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）；嵌套仓库 `src/fun-ui` HEAD `b79f4503af9a9580949a9897cddc4122d8709edc`（未变）
- **安全声明**: 全程未 commit / push / publish / 创建 PR；未创建/切换分支或额外工作树；未 reset / checkout / restore / stash / clean；保留工作树全部未提交修改；未安装/升级/删除依赖，未修改 package.json / package-lock.json / node_modules；未访问/打开/修改真实 SaveData；未处理 macOS；未修改 src/fun-ui（仅复用既有共享组件）；未使用 Emoji 作为正式图标；未生成任何图片/Logo/背景/封面/AI 资产；未覆盖 Codex 已完成的 A/B/D 主题运行时、public/themes 资产、App 导航隐藏功能及相关测试。

---

## 1. 修改文件及实际行为

### 生产文件（10）

| 文件 | 实际行为 |
|---|---|
| `src/App.vue` | `currentViewOwnsHeader` 白名单扩展为 home/search/favorites/category-center/recent/database/resource-view/category-detail + **settings** + **动态资源页**（`!!this.currentPageConfig`，动态路由 meta 带 pageConfig 精确命中，无模糊匹配）；移除全局 `filter-sidebar-container`/FilterSidebar 渲染（已内迁至 GenericResourceView 左辅助区）与 `content-body.with-filter` 布局类，避免双筛选栏；筛选事件链（`filter-data-updated` emit → `updateFilterData`）保留，`filter-request-update` 调度保留 |
| `src/components/GenericResourceView.vue` | 页面级共享外壳：新增 `AppPageHeader`（pageConfig 驱动 title/description，icon 经受信 `resolveIconKey` 解析）；外包 `AdaptiveWorkspaceShell`（`useWorkspacePanels` 状态，`leftOpen=true`/`rightOpen=false`）：`#header`=AppPageHeader、`#left`=FilterSidebar（数据来自本地 `pageFilterData` 镜像，事件直接调用组件 `handleFilterEvent`，主窗口与文件夹窗口均可用）、`#main`=LibraryPageFrame 画廊页框包裹原 BaseView 网格；`pageFilterData`/`pageFilterLoading` 本地镜像 + `publishFilterData` 统一更新（替代 6 处散落的 `emit('filter-data-updated')`，向上兼容 App.vue）；新增视频右键显式「使用系统默认程序打开」（`openWithDefault` → `playVideoExternal`）；新增 `.generic-resource-workspace` 高度贯通 CSS |
| `src/components/FilterSidebar.vue` | `.filter-sidebar` 固定 `width:250px` → `width:100%; min-width:0`（筛选器内迁至 AdaptiveWorkspaceShell 左面板后宽度跟随面板，桌面停靠/窄窗覆盖均不溢出） |
| `src/components/settings/VideoSettings.vue` | 视频播放方式选项重排：`internal`（在本应用新窗口中播放（默认））置顶；`external` 明确标注「使用系统默认程序打开」 |
| `src/components/ui-shell/AdaptiveWorkspaceShell.vue` | 左右 toggle 改为 slot 感知：`v-if="$slots.left && !hideLeftToggle"` / `v-if="$slots.right && !hideRightToggle"`（面板 slot 缺失时对应 toggle 自动隐藏）；新增可选 `hideLeftToggle`/`hideRightToggle` prop（默认 false，既有行为与单元测试不变） |
| `src/composables/video/useVideoPlayback.ts` | 播放方式默认逻辑：`settings.videoPlayMode !== 'external'` → internal（未设置/未知值默认内置播放） |
| `src/configs/resources/video.ts` | 视频右键菜单新增 `{ key: 'openWithDefault', icon: 'icon:window', label: '使用系统默认程序打开' }`（显式外部打开操作保留），原 detail/play/folder/edit/remove 项不变 |
| `src/pages/SettingsView.vue` | 页面级共享外壳：新增 `AppPageHeader`（`views.settings.name/description` + icon=settings）放入 AdaptiveWorkspaceShell `#header`；左侧分类导航迁入 `#left` 辅助区面板，右侧设置内容在 `#main`；`useWorkspacePanels` 状态（leftOpen=true/rightOpen=false）；设置默认值 `videoPlayMode` 两处 `'external'` → `'internal'`；`.settings-layout` 私有 flex 布局移除，样式令牌化并补 `.settings-workspace` 高度贯通 |
| `src/utils/ResourceActionHandlers.ts` | `playVideoHandler` 默认逻辑：`settings?.videoPlayMode === 'external' ? 'external' : 'internal'`（未设置默认内置播放） |
| `src/utils/SaveManager.ts` | 默认数据结构 `settings.videoPlayMode` `'external'` → `'internal'`（新增/重置存档默认内置播放） |

### 测试（2 个文件）

| 文件 | 状态 | tests | 结果 |
|---|---|---|---|
| `src/tests/round4c-shell.spec.ts` | 新增 | 11 | 11 passed |
| `src/tests/round4b-header-ownership.spec.ts` | 更新（未迁移页示例 settings→help） | 8 | 8 passed |

## 2. 每个目标页面的迁移结果

| 页面 | 页头 | 工作区外壳 | 左辅助区 | 主区 | 业务行为 |
|---|---|---|---|---|---|
| 设置页 SettingsView | ✅ AppPageHeader（唯一，`views.settings.*`） | ✅ AdaptiveWorkspaceShell | 设置分类导航（原 `settings-sidebar`） | 各分类设置内容 | 分类切换/保存/外观/页面管理不变 |
| 动态资源页 GenericResourceView | ✅ AppPageHeader（pageConfig 驱动，唯一） | ✅ AdaptiveWorkspaceShell | FilterSidebar（筛选数据本地镜像 + 直接派发） | LibraryPageFrame + BaseView 网格 | 资源网格/文件夹/媒体组/阅读器/详情/右键菜单不变 |
| 其余未迁移页（messages/help/changelog/users/...） | 仍由 App.vue 全局 content-header 提供 | — | — | — | 不变 |

## 3. 左右面板响应式行为

- **桌面（>1100px）**：左辅助区停靠（`--workspace-left-width: clamp(13rem,19vw,20rem)`），toggle 收起/展开。
- **平板（≤1100px）**：右面板覆盖（当前右面板无 slot，不渲染）；左面板保持停靠。
- **紧凑（≤800px）**：左右面板均覆盖弹出（`position:fixed` + backdrop），Escape 或点击 backdrop 关闭。
- **slot 感知 toggle**：设置页/动态资源页均无 `#right` slot → 右侧 toggle 自动隐藏；有 `#left` slot → 左侧 toggle 显示。
- **验证**：AdaptiveWorkspaceShell 既有单元测试（8 条）全部通过；round4c 新增断言设置页/动态资源页左面板存在、右 toggle 隐藏。

## 4. 视频内部/外部打开策略

| 资源类型 | 默认 | 显式外部打开 | 依据 |
|---|---|---|---|
| 视频 | **internal**（应用内新窗口播放） | 「使用系统默认程序打开」右键菜单项 + VideoSettings 外部选项 | Round 4C 决策 |
| 图片/漫画 | 内置查看（ComicViewer/专辑） | 既有系统默认打开 | 不变 |
| PDF/TXT/EPUB | 内置查看（PdfReader/TextReader/EbookReader） | 既有系统默认打开 | 不变 |
| 音频 | GlobalAudioPlayer | 既有外部播放 | 不变 |
| 游戏/软件 | 外部启动（launchExecutable） | — | 不变 |

默认值变更点：`SaveManager.defaultData.settings.videoPlayMode`、`SettingsView` 两处初始化、`useVideoPlayback.playVideo` / `ResourceActionHandlers.playVideoHandler` / `GenericResourceView.playFolderVideo` 的 fallback 逻辑（未设置或未知值均默认 internal）。

## 5. 新增及修改测试与准确数量

| 文件 | 状态 | tests | 结果 |
|---|---|---|---|
| `src/tests/round4c-shell.spec.ts` | 新增 | 11 | 11 passed |
| `src/tests/round4b-header-ownership.spec.ts` | 更新 | 8 | 8 passed |

- round4c-shell 11 条覆盖：SaveManager/设置页 videoPlayMode 默认 internal；VideoSettings 选项顺序与文案；Video 右键 `openWithDefault`；SettingsView AppPageHeader + AdaptiveWorkspaceShell 左面板 + 右 toggle 隐藏 + 无 Emoji；GenericResourceView AppPageHeader（pageConfig）+ AdaptiveWorkspaceShell 左 FilterSidebar + LibraryPageFrame + 右 toggle 隐藏 + 无 Emoji；App.vue 设置页与动态资源页不再显示全局 content-header、未迁移页（messages）仍显示。

## 6. 定向测试、全量测试、Build、TypeScript 结果

**定向测试（主批次）**（round4c-shell + round4a-header-ownership + round4b-header-ownership + round4a-home-search + favorites-view-sync + category-center-view + category-resource-view + category-search-entry + nav-icon-integration + round3-navigation）→ **10 files, 137 passed, 0 failed**（exit 0）。

**页头所有权/工作区外壳**（adaptive-workspace-shell + round4a-header-ownership + round4b-header-ownership）→ **3 files, 20 passed, 0 failed**。

**设置/资源视图**（settings-appearance-apply + settings-save-queue + generic-resource-folder-guard + favorites-filter）→ **4 files, 49 passed, 0 failed**。

**视频播放/共享组件**（search-authoritative-identity + search-resource-action-deep-link + media-playback-entry-guard + app-page-header + app-state-block）→ **5 files, 62 passed, 0 failed**。

**导航/Emoji 门禁**（nav-icon-integration + round2b-emoji-gate + round3-navigation）→ **3 files, 61 passed, 0 failed**。

**Round 2 图标/Emoji 门禁回归**（icon-registry + app-icon + round2a/2b/2c-emoji-gate + round2b-ui + round2c-ui + app-chip + app-page-header + app-state-block + library-shell）→ **11 files, 171 passed, 0 failed**。

**GenericResourceView/外观回归**（round2b-grv-folder-menu + recommendation-ui/settings-toggle-state-machine + recommendation-appearance-concurrency + appearance-startup + appearance-persistence）→ **5 files, 67 passed, 0 failed**。

**全量测试** `npm run test:run` → **203 files, 4182 passed, 5 skipped, 0 failed**（exit 0）。较第 21 阶段验收基线（4171 passed）**+11**（round4c-shell 新增），无失败。

**Build** `npm run build` → **✓ built in 5.21s**（exit 0）。

**TypeScript** `npx tsc --noEmit --pretty false`（诊断保存至 `deepseek-tasks/results/21-round4c-tsc-diagnostics.txt`）：总数 **35 条**，与 Round 4B 基线文件 **逐字节一致**（diff 为空）——全部为历史既有（`src/composables/**` 31 条 + `src/utils/NotificationService.ts` 4 条）；**本轮修改/新增文件新增诊断 0 条**（App.vue / GenericResourceView / SettingsView / AdaptiveWorkspaceShell / FilterSidebar / VideoSettings / video.ts / useVideoPlayback / ResourceActionHandlers / SaveManager / round4c-shell.spec.ts 等均无 `error TS`）。未使用 any / @ts-ignore / 排除文件 / 关闭 strict 掩盖新增错误。

## 7. Emoji 门禁结果

`node scripts/check-ui-emoji.js` → 退出码 0，「通过：正式 UI 无 Emoji/符号图标。」（本轮修改页面/locale/配置无 Emoji；未扩大 allowlist）

## 8. diff check 结果

`git diff --check` → 退出码 0（仅有既存 LF→CRLF warning，非错误；无空白错误）。

本轮未新增任何 `.js/.cjs/.mjs` 文件（`node --check` 无本轮新增 JS 目标）。

## 9. HEAD、pushurl、push.default 和 fun-ui 状态

| 项 | 值 |
|---|---|
| 主仓库 HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓ 未变 |
| remote.origin.pushurl | `DISABLED` ✓ 未动 |
| push.default | `nothing` ✓ 未动 |
| 嵌套仓库 src/fun-ui HEAD | `b79f4503af9a9580949a9897cddc4122d8709edc` ✓ 未变 |
| 嵌套仓库 status | 既有 16 个已修改文件保留（Round 2B/2C），本轮未改动 fun-ui |

## 10. 数据库测试前后指纹

真实数据库：`green-resources-manager/SaveData/database.db`（仅读取文件属性与 SHA-256，未通过 SQLite 或应用打开）

| 项 | Round 4B 基线 | Round 4C 结束 | 结论 |
|---|---|---|---|
| 大小 | 200704 bytes | 200704 bytes | 一致 |
| LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 2026-07-27T09:25:41.1778380Z | 一致 |
| SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 一致 |

测试全部使用 mock electronAPI / 内存路由 / 真实页面配置读取（`readJsonFile` mock 从磁盘读取 configs/pages/*.json，不访问 SaveData）；未触发真实 SaveData。

## 11. 未完成或未人工验证项目

以下为代码层已验证、但未在真实 Windows Electron 窗口人工目视的项目（遵循约束：本环境无法截图）：

- [ ] 动态资源页 AdaptiveWorkspaceShell（左筛选停靠/覆盖）在真实窗口中的视觉与高度贯通
- [ ] 设置页 AdaptiveWorkspaceShell 左分类导航收起/窄窗覆盖后的布局与间距
- [ ] AppPageHeader 在 shell header 区与 toggle 并排的观感；LibraryPageFrame 高度贯通后网格滚动
- [ ] 视频默认内置播放 + 右键「使用系统默认程序打开」在真实窗口的交互
- [ ] 四语言下新增/修改文案长度不裁切
- [ ] 深色/legacy 主题下各页 AppPageHeader/FilterSidebar/AdaptiveWorkspaceShell 对比度
- [ ] `prefers-reduced-motion` 下覆盖面板动画静止

## 12. 明确声明

1. **未进入 Round 5 或第 22 阶段**；本轮完成即停止，等待 Codex 验收。
2. **未执行** commit / push / publish / 创建 PR；未创建/切换分支或额外工作树；未 reset / checkout / restore / stash / clean。
3. 工作树全部既有未提交修改原样保留（含第 20 阶段 R5 及第 21 阶段 R1–4B）。
4. 未安装/升级/删除依赖，未修改 package.json / package-lock.json / node_modules。
5. 未访问/打开/修改真实 SaveData/database.db（指纹前后一致）。
6. 未修改 src/fun-ui；仅复用既有 AppPageHeader/AppStateBlock/AppChip/AdaptiveThemeIcon 与 library-shell/ui-shell 共享组件，未重新创建重复组件。
7. 未覆盖 Codex 已完成的 A/B/D 主题运行时、public/themes 资产、App 导航隐藏功能及相关测试（App.vue 仅扩展页头所有权白名单与移除已内迁筛选渲染）。
8. 全量测试 0 failed；如有失败本报告如实列出（当前无）。

---

**状态**：Round 4C 完成。不自行进入 Round 5 / 第 22 阶段，等待 Codex 验收。
