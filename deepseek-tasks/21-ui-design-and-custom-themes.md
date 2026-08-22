# 第 21 阶段：个人媒体库 UI、设计系统与自定义主题

## 当前状态（2026-08-11 修订）

- Round 1～4B 已完成并验收。
- Round 4C 已实施；当前全量为 203 files / 4182 passed / 5 skipped / 0 failed，Build 通过，但验收发现新增的 `openWithDefault` 视频入口丢失 `storageBinding/id`。修复并复验前 Round 4C 不算通过。
- Codex 已提前完成 A/B/D 内置主题运行时、539 个运行时资产、主题图标解析、背景与 D 角色面板、可隐藏主导航、AdaptiveWorkspaceShell 和 library-shell 基础组件。
- `tsc` 仍有 35 条历史诊断，本阶段禁止新增；完整清零留给第 22 阶段。
- `results/21-design-update-v5.md` 是本文件及旧设计报告的最新权威增量修订。

## 固定产品方向

- 个人收藏柜、媒体书架和内容画廊风格；禁止企业后台、商务仪表盘和大面积 KPI 卡片。
- A：简约毛玻璃；B：柔和个人媒体库；D：二次元插画主题。三者共享同一业务布局和安全主题模型。
- 左侧主导航、右侧筛选/详情辅助区均支持隐藏、弹出和恢复；窄窗口不能遮挡主要操作。
- 正式 UI 禁止 Emoji，功能图标只来自受信 AppIcon 注册表。
- 赞助产品、创意工坊、本地刮削库不再作为主导航入口；路由保留兼容，不删除用户数据。

## 已完成轮次

### Round 4B：剩余固定页面共享外壳（已验收）

- FavoritesView、CategoryCenterView、RecentView、DatabaseView、ResourceView、CategoryResourceView 迁移到 AppPageHeader/AppStateBlock/AppChip。
- 扩展 App.vue 的页头所有权白名单，保证每个页面只出现一个标题和说明；未迁移页面继续使用旧全局页头。
- 统一 loading/empty/error/disabled/focus 状态，但不改业务查询、路由、IPC、数据库或删除语义。
- 每次只迁移小批页面，新增真实挂载的页头所有权和路由切换测试。

## 剩余轮次

### Round 4C-Fix：资源页、设置页与个人媒体布局修复

- 修复 `GenericResourceView.vue` 的 `openWithDefault`：向视频守卫完整传递 canonical resourcePath、storageBinding、id、name，兼容 ResourceField 与普通值。
- 新测试必须执行真实右键 handler，而非只检查菜单项存在；断言 resolvedPath 只用于当次 `openExternal`，不得持久化。
- 复核左右辅助区、筛选镜像、页头所有权和默认内置视频策略，不扩大功能范围。
- 修复通过后立即停止，单独提交 `results/21-round4c-fix-report.md` 并等待验收。

### Round 5A：现有主题资产消费补齐

- 以 `public/themes/{a,b,d}` 的 539 个运行时文件为唯一内置资产基线；禁止重新生成、批量覆盖或再次复制整包。
- 建立/收敛受信 `resolveAsset/resolveCover` 链，把仍硬编码的 `default-game/image/video/audio/novel/web` 回退逐步映射到当前主题默认封面。
- 接入已有空状态、App mark 和必要装饰；页面无数据时仍必须有可访问文案，插画不得替代状态语义。
- 保持用户自定义背景与主题背景的明确优先级、取消预览和恢复默认；不得把 resolved 本地路径写入主题 manifest。
- 主题只允许受信相对资产；禁止脚本、任意 CSS、远程 URL、`data:`、`javascript:`、`file:` 和不受信 SVG。
- 先做资产使用清单和缺口报告；已有资产能满足时不得调用 AI 重生成。

### Round 5B：Windows 真实视觉验收与阶段收口

- 在真实 Windows Electron 中验收 A/B/D、浅/深色、100/125/150/200% 缩放、常见宽窄窗口和左右面板弹出/恢复。
- 检查字体栈、四语言长文案、毛玻璃回退、对比度、键盘焦点、减少动效、背景裁切、D 角色不遮挡按钮。
- 覆盖主页、搜索、收藏、分类、动态资源页、设置、文件夹窗口、阅读器、播放器、空状态和错误状态；保存必要截图到任务结果目录。
- 若实现模型无法控制 Windows 窗口或截图，必须如实停止在“代码验收完成”，由 Codex 或用户执行同一视觉矩阵；不得用 DOM/结构测试代替截图验收。
- 只修视觉/资产消费问题，不进入第 22 阶段类型重构或第 23 阶段资源包模型。

## 完成标准

- 全量测试、Build、Emoji 门禁、diff check 通过；本阶段文件新增 TypeScript 诊断为 0。
- 真实 SaveData 指纹不变；测试只用 mock、`:memory:` 或临时目录。
- Round 4C-Fix、Round 5A、Round 5B 必须分别验收；Windows Electron 手工视觉清单和截图完成，无法验证的项目必须如实标注。
- 第 21 阶段全部轮次验收后才能进入第 22 阶段。
