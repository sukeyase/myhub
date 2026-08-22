# 第23阶段｜首页搜索入口与规范搜索路由接线 Codex 独立验收

- 验收编号：ACCEPT-048
- 日期：2026-08-21
- 对象：设计内部 ID 23A-02
- 结论：**通过。允许进入「第23阶段｜首页资源类型导航映射与溢出菜单」，不得提前实施后续资源陈列或右栏。**

## 1. 独立代码审查

1. `HomeSearchBar.vue` 只拥有输入、提交、Enter、焦点和可访问性；使用受信 `AppIcon`，没有搜索 IPC、搜索状态机或第二个页头。
2. `useHomeSearchNavigation.ts` 是关键词 trim、UTF-16 128 上限、代理对安全截断、`buildSearchLocation` 调用和导航失败处理的唯一实现；没有手写搜索路由、`useNavigation.navigateTo('search')` 或 `useGlobalSearch`。
3. `HomeView.vue` 只接入搜索组件并调用该 composable；真正搜索仍由 `SearchView` 的 route query 监听链执行，首页 `searchQuery` 调用为 0。
4. 纯空白 no-op；普通导航拒绝被捕获且不回退 home；重复导航不添加时间戳或随机参数；输入内容在失败时保留。
5. 四语言新增五个键，键树一致；`HomeWorkspaceShell` 页头所有权未修改，首页仍恰好一个 `AppPageHeader`。
6. 本批新增代码未发现 `any`、`as any`、`unknown as X`、`@ts-ignore`、`@ts-nocheck` 或 Emoji 正式图标。

## 2. 独立测试与构建

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向与相关回归：7 files / 105 passed / 0 failed。其中新增搜索测试 22 passed，其余工作区、搜索路由、SearchView 与页头回归 83 passed。
- 标准全量：268 files；5155 passed / 4 skipped / 1 failed。唯一失败是未被本批修改的 `recommendation-performance.spec.ts` PERF-12，10 万规模 6443.38ms 超过 6000ms，属于既有并行负载计时抖动。
- 低负载隔离复跑 `recommendation-performance.spec.ts`：14/14 passed，exit 0；按 ACCEPT-034/035/044 既有判例不视为本批回归。
- `npm run build`：exit 0，HomeView 新 chunk 成功。
- `git diff --check`：exit 0，仅既有 LF/CRLF 警告。
- 本批无新增或修改 `.js` 文件，`node --check` 不适用。

首次定向测试在文件沙箱内因 esbuild 无权读取上级目录、无法加载 `vite.config.js` 而启动失败；在获准的沙箱外使用同一命令复跑后 105/105 通过。这是执行环境权限问题，不是代码或测试失败。

## 3. 范围与安全

- 实施时间窗内的应用源码新修改只命中：`HomeView.vue`、`HomeSearchBar.vue`、`useHomeSearchNavigation.ts`、新增搜索 spec 与四语言 `home.json`；未发现白名单外新修改。
- `git status --short`：698 条；较 ACCEPT-047 的 695 条增加三个新增应用文件，符合本批交付结构；保留全部既有脏工作树内容。
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`。
- `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`。
- `pet-data.json` 不存在；桌宠冻结状态不变；无 `*.tmp/*.bak/*.orig/*.rej`。
- 未 commit、push、publish、PR、reset、checkout、restore、clean、stash 或安装依赖。

## 4. 下一阶段

下一项唯一允许的代码任务是：**第23阶段｜首页资源类型导航映射与溢出菜单**（设计内部 ID 23A-03）。只建立类型胶囊的单一映射事实来源、局部筛选/规范搜索路由能力和窄窗溢出交互；不得开始活动类型声明、最近浏览、收藏、资源包或右栏。
