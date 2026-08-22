# 第 21 阶段设计更新 v5（2026-08-11）

本文件是 `21-design-report.md`、`21-design-update-v4.md` 和 `21-ui-design-and-custom-themes.md` 的最新权威增量修订。旧报告继续作为历史证据，但与本文件冲突时以 v5 为准。

## 1. 当前真实基线

- Round 1～4B 已完成并验收。
- Round 4C 已实施，当前全量为 203 files / 4182 passed / 5 skipped / 0 failed，Build 通过；`tsc` 仍为 35 条历史诊断。
- Round 4C 尚有 1 个阻塞问题：`GenericResourceView.vue` 新增的 `openWithDefault` 只传 name/filePath，丢失 storageBinding/id。修复验收前不得进入 Round 5。
- Codex 已提前完成 A/B/D 内置主题运行时：539 个纯运行时文件（522 SVG、14 PNG、3 manifest）、主题图标安全解析、背景与 D 角色面板、主题切换、可隐藏主导航、AdaptiveWorkspaceShell 和 library-shell 基础组件。
- 真实数据库基线保持 SHA-256 `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA`、200704 bytes；HEAD 仍为 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`。

## 2. 第 21 阶段剩余顺序

1. **Round 4C-Fix**：修复外部视频打开的完整资源身份传递，补真实 handler → guard → openExternal 测试；通过后单独验收。
2. **Round 5A**：只补齐现有主题资产消费。统一 resolveAsset/resolveCover、默认封面、空状态、App mark、用户/主题背景优先级及安全回退；禁止重新批量生成资产。
3. **Round 5B**：Windows Electron 真实视觉验收。覆盖 A/B/D、明暗模式、四语言、100～200% 缩放、宽窄窗口、左右面板、文件夹窗口、查看器和空/错状态，并保存截图。
4. Round 5B 验收通过后，第 21 阶段完成，才允许进入第 22 阶段。

## 3. Round 5 已完成与不得重复的内容

- 不再生成 A/B/D 的整套功能图标、背景、角色面板、默认封面或空状态源资产。
- 不再创建第二套主题运行时、第二套图标组件或第二套工作区外壳。
- 不覆盖 `public/themes/`、`themeRuntime.ts`、`AdaptiveThemeIcon.vue`、`useAppearance.ts`、`abd.css`、`AdaptiveWorkspaceShell.vue` 和 library-shell；只能基于真实缺口增量修复。
- 不恢复赞助、创意工坊、本地刮削库主导航入口；兼容路由可继续保留。
- 不提前修改 MediaGroup/ResourcePackage 数据语义。

## 4. Round 5A 必须完成

- 先列出现有 539 个运行时资产的实际消费者和未消费资产，不按旧设计报告假设缺失。
- 建立受信资产描述符和主题 manifest 查询链；所有路径必须是应用内相对路径并有确定回退。
- 把资源模型、ResourceCard、DetailPanel、ComicViewer、VideoSelector、缩略图 composable 等仍使用 `default-*.png` 的回退收敛到统一主题封面解析；迁移必须分批并有回归测试。
- 空状态插画只作装饰，loading/error/empty 文案、角色和操作按钮继续由程序渲染。
- 用户背景、主题背景、无背景三种来源保持单一事实来源；切换、取消、恢复默认和失效路径均可回退。
- 禁止主题携带脚本、任意 CSS、远程 URL、协议 URL、路径穿越和不受信 SVG。

## 5. Round 5B 视觉矩阵

- 主题：A、B、D；模式：浅色、深色、跟随系统。
- 缩放：Windows 100%、125%、150%、200%；至少一个小窗口和一个 1920×1080 以上窗口。
- 页面：首页、搜索、收藏、分类、动态资源页、设置、文件夹窗口、阅读/播放窗口、空状态、错误状态。
- 行为：主导航隐藏/恢复、左筛选弹出、Escape/遮罩关闭、键盘焦点、减少动效、毛玻璃不支持回退。
- D 主题角色不得遮挡任何可点击控件；背景 cover 裁切不得破坏内容可读性。
- 四语言长文案不得裁切。正式 UI 不得使用 Emoji。
- 若 DeepSeek/Claude Code 无 Windows 视图或截图能力，视觉矩阵转由 Codex或用户执行；实现报告必须明确未验证，禁止用组件挂载测试冒充人工视觉通过。

## 6. 后续阶段边界

- **第 22 阶段**：清零 TypeScript并拆分超大视图，严格保持第21阶段行为与视觉，不新增产品功能。
- **第 23 阶段**：实现通用资源包并复用现有查看器，解决游戏＋视频等组合；不重复开发播放器。
- **第 24 阶段**：KRKR、ONS和自定义游戏启动配置。
- **第 25 阶段**：本地“仅移除管理记录/删除存储文件”双删除与安全恢复。
- **第 26～30 阶段**：远程安全底座、手机App、媒体串流、游戏串流、远程真实删除和最终本地打包，顺序不变。

## 7. 通用安全与验收

- 禁止 commit、push、publish、PR、reset、checkout、restore、stash、clean和依赖安装。
- 测试只使用 mock、`:memory:` 或临时目录；不得由应用或 SQLite 打开真实 SaveData。
- 每个 Round 必须独立报告并运行定向测试、全量测试、Build、tsc、Emoji门禁、diff check及Git/数据库安全复核。
- 无法自动验证的 Electron视觉项目必须由人工完成并保存截图，不得用结构测试冒充视觉验收。
