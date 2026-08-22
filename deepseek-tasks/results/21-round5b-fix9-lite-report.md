# Round 5B-Fix 9 Lite 结果报告 — 桌宠收敛为“仅显示版本”

日期：2026-08-14
基线 HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`
项目：`green-resources-manager`（私人项目，未 commit/push/publish/PR，未上传 GitHub）
测试环境：Windows 11，Vitest 4.0.18

## 一、最终结论与范围声明

**当前桌宠为“仅显示版本”。** 桌宠窗口能够打开、角色正常显示、窗口透明无边框、支持显示/隐藏/关闭/拖动、重复打开保持单实例、主进程退出时随窗口清理、导航与 IPC 授权保持严格安全限制、preload 保持最小权限、角色资产加载失败时显示安全占位（不崩溃、不白屏）。

**以下桌宠活动功能已推迟到桌面端开发最后阶段处理，本轮不宣称完成：**
收益 / 金币变动 / 好感度 / 商店 / 背包 / 规则 / 状态衰减 / 资源统计 / 自动互动 / 活动调度。相关源码保留，但 UI 入口隐藏，且不注册任何活动定时器、不产生收益、不修改 coins / lastEarningsTime、不调用 savePetData、不查询资源统计数据库。

**本报告不宣称完成真实视觉验收**；最终视觉（含 DPI 100/125/150/200%）由 Codex 本机检查。

## 二、修改文件清单

| 类别 | 文件 | 改动 |
|---|---|---|
| 新增 | `src/config/petActivity.ts` | **活动总开关唯一控制位置**：`PET_ACTIVITY_ENABLED = false`。最后阶段改为 true 即可重新启用全部活动功能。 |
| 修改 | `src/composables/pet/usePetResourceEarnings.ts` | 开关关闭时纯 no-op：不加载资源统计、不启动收益定时器、不产生收益、不修改 coins / lastEarningsTime、不调用 savePetData（loadResourceCount / generateEarnings / startEarningsTimer / onMounted 全部守卫）。 |
| 修改 | `src/components/pet/PetView.vue` | 仅显示版本：活动 UI（调试覆盖层/按钮、PetInput、PetDialog、PetMenu）以 `v-if="PET_ACTIVITY_ENABLED"` 隐藏；点击互动（好感度/对话框/点击标记）与发送/购买/使用在开关关闭时跳过；拖动窗口与缩放保留。 |
| 修改 | `src/components/pet/AnimatedPetSprite.vue` | 角色图集加载失败 → 回退图；回退图也失败 → **安全占位**（CSS 圆环），不崩溃、不白屏。 |
| 修改 | `src/pet-styles.scss` | html/body 铺满 BrowserWindow（100%），保持透明，无横向滚动条。 |
| 测试新增 | `src/tests/round5b-fix9-lite.spec.ts` | 8 例：开关默认关闭 / 收益 no-op / PetView 挂载不查询不保存且活动 UI 不渲染 / 精灵渲染 / 资源失败占位 / 构建产物含 pet.html 与资产。 |
| 测试新增 | `src/tests/round5b-fix9-lite-pet-window.spec.ts` | 9 例：显示/隐藏/关闭 IPC / 单实例 / dev·prod 精确导航 / 外部 URL·伪造 file·iframe·伪 sender 拒绝。 |

## 三、真实显示链检查与修复

| 检查项 | 状态 | 说明 |
|---|---|---|
| `pet.html`（项目根） | 通过 | Vite 多页入口（main/pet/video-player），构建后 `dist/pet.html` 引用 `./assets/pet-*.js/css`。 |
| 桌宠 Vue 入口 | 通过 | `src/pet-main.ts` → `PetPage.vue` → `PetView.vue`。 |
| 角色资产 | 通过 | `public/imgs/pets/tianai-xing/spritesheet.webp` 与 `public/imgs/pets/仓鼠娘.png`；构建复制到 `dist/imgs/pets/`。 |
| 开发模式路径 | 通过 | `pet-window` 开发加载 `http://localhost:5173/pet.html`（精确 pathname 授权）；资产经 Vite `/imgs/pets/`。 |
| 生产构建路径 | 通过 | `dist/pet.html` + `./assets/pet-*` + `./imgs/pets/...`（`base:'./'` 相对解析）。 |
| 窗口透明 / 无边框 | 通过 | `frame:false`、`transparent:true`、`alwaysOnTop:true`、`skipTaskbar:true`；`pet-styles.scss` 强制 `background:transparent`。 |
| 无横向滚动条 | 通过 | html/body/pet-view `overflow:hidden`，html/body 铺满窗口。 |
| 角色不被裁切 | 通过 | 精灵 350x379 位于窗口内（left:500 bottom:50），容器 `overflow:hidden`。 |
| 占位（资源缺失） | 通过 | 图集 error → 回退图 error → CSS 占位（不白屏）。 |
| 拖动区域 | 通过 | `interaction-area` 覆盖精灵区，`usePetInteraction` 拖动窗口（getPetWindowPosition/movePetWindow）。 |
| DPI | 部分验证 | 窗口使用 CSS px，Electron 自动按设备像素缩放；100/125/150/200% 的具体观感由 Codex 本机检查（未宣称视觉验收）。 |

## 四、活动功能关闭方式（唯一开关 + 行为守卫）

`src/config/petActivity.ts` 为唯一开关；`usePetResourceEarnings` 与 `PetView` 全部引用它。关闭时：

- **不加载资源统计**：`usePetResourceEarnings` 不实例化（PetView 条件实例化），且其 `loadResourceCount` 内部守卫直接返回（不调用 `getPetResourceCounts`）。
- **不启动收益定时器**：composable 的 `onMounted` 直接返回；`startEarningsTimer` 直接返回（不注册 `setInterval`）。
- **不产生收益 / 不修改 coins / lastEarningsTime / 不调用 savePetData**：`generateEarnings` 直接返回。
- **商店/背包/购买/使用**：PetMenu 隐藏（`v-if`），`handleBuyItem`/`handleUseItem` 开关守卫。
- **好感度 / 对话框 / 互动**：点击分支开关守卫（仅保留动画反馈与拖动）；PetInput/PetDialog 隐藏。
- **不注册任何活动定时器**：非仅靠隐藏 UI；本轮未改动 `usePetDialog` 的打字/自动隐藏定时器（其仅在活动开启时经 showDialog 触发，隐藏后不可达）。

## 五、测试与命令结果

| 命令 | 结果 | 退出码 |
|---|---|---|
| Fix 9 Lite 定向（lite 8 + pet-window 9） | **17 passed** | 0 |
| 桌宠相关全部测试（11 文件，含 fix4-fix9 桌宠与精灵） | **73 passed** | 0 |
| Round 5 全相关（round5a/round5b 33 文件） | **426 passed** | 0 |
| `npm run test:run`（全量，含 pretest rebuild） | **245 files / 4755 passed / 4 skipped / 0 failed**（基线 243/4738，只增不减） | 0 |
| `npm run build` | `✓ built in 5.21s`；`dist/pet.html` + `dist/assets/pet-*.js/css` + `dist/imgs/pets/...` 存在 | 0 |
| `npx tsc --noEmit --pretty false` | **35 条历史错误；本轮文件 0 新增**；退出码如实 **2** | 2 |
| `node --check` 桌宠链路 JS（pet-window / pet-preload / pet-resource-counts，本轮未改，一致性 sanity） | 全部通过 | 0 |
| `git diff --check` | 干净（仅 LF→CRLF 提示，无错误） | 0 |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） | 0 |
| `git config --get remote.origin.pushurl` | `DISABLED` | 0 |
| `git config --get push.default` | `nothing` | 0 |
| 扫描 electron 原始 `ipcMain.handle/on`（除 ipc-gate.js） | **0 处** | - |
| 扫描 public / dist 主进程源码（ipcMain/BrowserWindow/shell.openExternal） | **0 处** | - |
| 扫描 `*.tmp` / 调试日志 / 测试产物 | 无 | 0 |
| 数据库安全验证（测试进程外 PowerShell） | 前后一致（见下） | - |

\* tsc 历史 35 条未归零（第 22 阶段范围），本轮无新增诊断；退出码按实际报告为 2。

## 六、数据库与 pet-data.json 前后指纹（测试进程外）

| 项 | 验收基线 | 本轮后 | 结论 |
|---|---|---|---|
| `SaveData/database.db` size | 446464 bytes | 446464 bytes | 一致 |
| `SaveData/database.db` SHA-256 | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | 一致 |
| `SaveData/database.db` 修改时间 | 2026/08/12 22:35:13 | 2026/08/12 22:35:13 | 一致 |
| `SaveData/Settings/pet-data.json` | 不存在 | 不存在（未被创建或修改） | 一致 |

指纹在测试进程外由 PowerShell `Get-FileHash` / `Get-Item` 计算；全部测试仅使用 mock / jsdom / :memory: / 临时目录，`round5b-fix8-test-isolation.spec.ts` 静态守卫确认测试源码不含真实 SaveData 访问（本轮新增测试均通过该守卫）。

## 七、未验证事项

1. **真实 Electron 桌宠视觉验收**：本报告明确声明**未做**桌宠窗口的真实渲染 / 动画 / 拖动 / 缩放视觉验收；最终视觉（含 DPI 100/125/150/200%、无白屏、角色不被裁切）由 Codex 本机检查。
2. **ABD v4 候选资产**：未接入，未做视觉验收。
3. **tsc 历史错误**：35 条历史错误未清理（第 22 阶段范围），本轮仅保证 0 新增。
4. **推迟功能**：收益、金币、好感度、商店、背包、规则、状态衰减、资源统计、自动互动未在本轮实现/验收，源码保留待桌面端最后阶段重新启用。

## 八、声明

- 当前桌宠为“仅显示版本”；收益、金币、好感度、商店、背包、资源统计和互动活动已推迟到桌面端最后阶段，未宣称这些功能完成。
- 全部“通过/PASS”均有真实命令输出与退出码为证；tsc 退出码 2、35 条历史错误、本轮 0 新增如实记录。
- 未 commit/push/publish；HEAD、pushurl、push.default、真实 database.db 与 pet-data.json 指纹均未变（测试进程外验证）。
- 未改动 `deepseek-tasks/assets/phase21-theme-packs/v4`；未扩大桌宠 preload（仍 7 个白名单 API）。
- 完成后已停止，等待 Codex 验收；未自行开始下一阶段。
