# Round 5B-Fix 10 Lite 结果报告 — 仅显示桌宠窗口尺寸 / 透明遮挡 / 屏幕边界

日期：2026-08-15
基线 HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`
项目：`green-resources-manager`（私人项目，未 commit/push/publish/PR，未上传 GitHub）
测试环境：Windows 11，Vitest 4.0.18

## 一、最终结论与范围声明

**当前仍是“仅显示桌宠”。** 本轮修复 Codex 真实 Electron 验收发现的三个真实问题：

1. **窗口尺寸**：活动关闭（`activityEnabled=false`）时不再创建 1200×700 旧菜单窗口，改为紧贴角色的 lite 小窗口（390×460），角色在窗口内水平居中、靠近底部，不再有数百像素宽的不可见透明交互区域。
2. **透明遮挡**：主要通过几何缩小消除大面积透明遮挡；未对整个窗口永久 `setIgnoreMouseEvents(true)`（那会破坏拖动）；仅保留少量安全透明边距（左/右/下 20px，上 61px 动画空间）。
3. **屏幕边界**：拖动经主进程 `clampPetWindowPosition` 按所在/最近显示器工作区钳制（含任务栏、负坐标副屏、多显示器、DPI 逻辑坐标）；IPC 输入校验（拒绝 NaN/Infinity/字符串/对象）；尺寸变化后自动回钳到可见区域。

**不宣称完成**收益、金币、好感度、商店、背包、规则、状态衰减、资源统计或互动活动；`PET_ACTIVITY_ENABLED=false` 保持关闭（唯一事实来源 `shared/pet-layout.json` 的 `activityEnabled`）。**不宣称完成真实视觉验收**，最终视觉继续由 Codex 本机检查（含 DPI 100/125/150/200%）。

## 二、修改文件清单

| 类别 | 文件 | 改动 |
|---|---|---|
| 新增 | `shared/pet-layout.json` | **唯一事实来源**：`activityEnabled`、`liteWindowWidth/Height`、`spriteWidth/Height`、`safeMargin`、`spriteTopSpace`、`activityWindowWidth/Height`。主进程与渲染进程共享，禁止散落互相矛盾的尺寸数字。 |
| 修改 | `src/config/petActivity.ts` | `PET_ACTIVITY_ENABLED` 改为从 `shared/pet-layout.json` 读取 `activityEnabled`（同一 JSON）。 |
| 修改 | `electron/window/pet-window.js` | 活动关闭时使用 `liteWindowWidth/Height` 创建窗口；新增纯函数 `sanitizePetPosition`（坐标校验）与 `clampPetWindowPosition`（显示器工作区钳制）；`move-pet-window` / `resize-pet-window` 主进程钳制；`resize` 事件回钳；初始定位到主屏工作区右下角。 |
| 修改 | `src/components/pet/PetView.vue` | `pet-view` 铺满窗口（100%）；角色与交互区域几何（left/bottom/width/height）来自 `shared/pet-layout.json`；移除旧 `left:500px` 定位；调试覆盖层对齐角色区域。 |
| 测试新增 | `src/tests/round5b-fix10-lite-window.spec.ts` | 18 例：窗口尺寸 / 角色完整入窗 / 边界钳制 / 负坐标副屏 / 多显示器 / 坐标校验 / move·resize 钳制 / 重复拖动不漂移 / 尺寸变化回钳。 |
| 测试新增 | `src/tests/round5b-fix10-lite-layout.spec.ts` | 8 例：PetView 100% 布局 / 无 left:500 / 角色与交互区域几何一致 / 角色完整入窗 / 活动仍关闭（不查询·不保存·无定时器）/ 构建产物。 |
| 测试更新 | `src/tests/round5b-fix9-lite.spec.ts` | 活动开关断言改为校验 `shared/pet-layout.json` 的 `activityEnabled` 与 petActivity 引用。 |
| 测试更新 | `src/tests/round5b-fix9-lite-pet-window.spec.ts` | 桌宠窗口 mock 补 `screen.getAllDisplays` / `getPosition` / `getSize`。 |

## 三、Lite BrowserWindow 最终尺寸与角色区域

| 项 | 值 |
|---|---|
| liteWindowWidth | **390 px** |
| liteWindowHeight | **460 px** |
| spriteWidth | 350 px |
| spriteHeight | 379 px |
| safeMargin（左/右/下透明安全边距） | 20 px |
| spriteTopSpace（上方阴影/动画空间） | 61 px |

几何关系：
- 角色区域：`left = safeMargin = 20`，`bottom = safeMargin = 20`，`width = spriteWidth = 350`，`height = spriteHeight = 379`；
- 角色右缘 `20+350=370 ≤ 390`（右 margin 20），顶缘 `20+379=399 ≤ 460`（上方 margin 61）→ **水平居中、靠近底部、完整位于窗口内、不裁切**；
- 建议范围校验通过：宽 390 ∈ [380,430]，高 460 ∈ [420,480]。

## 四、透明区域为何不会大面积遮挡桌面

1. **几何缩小为主**：窗口从 1200×700 缩至 390×460，透明区域仅剩：左/右/下 20px + 上 61px 动画空间，合计 `390×460 − 350×379 = 46750 px²`（约占窗口 26%），不存在“几百像素宽的不可见交互区域”。
2. **未对整个窗口永久 setIgnoreMouseEvents(true)**（那会导致角色无法拖动）；角色与交互区域几何一致（350×379），拖动/点击只作用于角色区域。
3. 自动化断言窗口尺寸与角色区域差值处于合理范围（`winWidth−spriteWidth ≤ 2×safeMargin`，`winHeight−spriteHeight ≤ safeMargin+spriteTopSpace`）。

## 五、拖动边界保护方法

- **`clampPetWindowPosition(x, y, w, h, displays)`（纯函数，可注入测试）**：
  - 选择目标显示器优先级：包含窗口中心的显示器 > 与窗口矩形重叠面积最大的显示器 > 工作区中心距离最近的显示器；
  - 将窗口钳制到该显示器 `workArea`（已排除 Windows 任务栏）；
  - 支持负坐标副显示器（`workArea.x/y` 可为负）与多显示器；
  - 窗口大于工作区时锚定在工作区左上角。
- **`sanitizePetPosition(x, y)`**：必须为有限数字，转安全整数；拒绝 `NaN` / `±Infinity` / 字符串 / 对象 / 非安全整数 / 超过 ±10^7 的超大值。
- **`move-pet-window`**：校验 + 主进程按当前窗口尺寸与 `screen.getAllDisplays()` 钳制后 `setPosition`，并返回钳制后的实际位置（不信任 renderer 越界值）。
- **`resize-pet-window` + 窗口 `resize` 事件**：尺寸变化后重新钳制位置，避免角色留在屏幕外。
- **重复拖动不漂移**：renderer 每次 mousedown 经 `getPetWindowPosition` 读取真实窗口位置，钳制由主进程统一处理，往返一致。

## 六、活动功能保持完全关闭

- `shared/pet-layout.json` 的 `activityEnabled=false`（唯一事实来源）；`PET_ACTIVITY_ENABLED` 由它导出。
- 桌宠显示/拖动/关闭期间：不调用 `getPetResourceCounts`、不实例化/启动收益系统、不调用 `generateEarnings`、不启动收益定时器、不改变 `coins` / `lastEarningsTime`、不调用 `savePetData`、不创建真实 pet-data.json。
- UI 不显示收益/商店/背包/好感度/输入框/对话框/调试入口；点击角色最多只播放显示动画，不进行数据活动。

## 七、测试与命令结果

| 命令 | 结果 | 退出码 |
|---|---|---|
| Fix 10 Lite 定向（window 18 + layout 8） | **26 passed** | 0 |
| Fix 9 Lite 回归（lite 8 + pet-window 9） | **17 passed** | 0 |
| 桌宠相关全部（15 文件，含 fix4-fix10 桌宠/精灵/数据） | **112 passed** | 0 |
| `npm run test:run`（全量，含 pretest rebuild） | **247 files / 4781 passed / 4 skipped / 0 failed**（基线 245/4755，只增不减） | 0 |
| `npm run build` | `✓ built in 5.68s`；`dist/pet.html` + `dist/assets/pet-*.js` + `dist/imgs/pets/...` 存在 | 0 |
| `npx tsc --noEmit --pretty false` | **35 条历史错误；本轮文件 0 新增**；退出码如实 **2** | 2 |
| `node --check electron/window/pet-window.js` | 通过 | 0 |
| `git diff --check` | 干净（仅 LF→CRLF 提示，无错误） | 0 |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） | 0 |
| `git config --get remote.origin.pushurl` | `DISABLED` | 0 |
| `git config --get push.default` | `nothing` | 0 |
| 扫描 electron 原始 `ipcMain.handle/on`（除 ipc-gate.js） | **0 处** | - |
| 扫描 public / dist 主进程源码（ipcMain/BrowserWindow/shell.openExternal） | **0 处** | - |
| 扫描 `*.tmp` / 调试日志 / 测试产物 | 无 | 0 |
| 数据库安全验证（测试进程外 PowerShell） | 与基线一致（见下） | - |

\* tsc 历史 35 条未归零（第 22 阶段范围），本轮无新增诊断；退出码按实际报告为 2。注：round4b-header-ownership 在首次全量并行运行中出现过 2 例瞬时失败，重跑后 247 文件全部通过（判定为既有并行负载下的偶发抖动，非本轮回归）。

## 八、数据库与 pet-data.json 前后指纹（测试进程外 PowerShell）

| 项 | 验收基线 | 本轮后 | 结论 |
|---|---|---|---|
| `SaveData/database.db` size | 446464 bytes | 446464 bytes | 一致 |
| `SaveData/database.db` SHA-256 | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | 一致 |
| `SaveData/database.db` UTC 修改时间 | `2026-08-12T14:35:13.0684147Z` | `2026-08-12T14:35:13.0684147Z` | 一致 |
| `SaveData/Settings/pet-data.json` | 不存在 | 不存在（前后均未被创建/修改） | 一致 |

指纹在测试进程外由 PowerShell `Get-FileHash` / `Get-Item` 计算；全部测试使用 mock / jsdom / :memory: / 临时目录；`round5b-fix8-test-isolation.spec.ts` 静态守卫确认测试源码不含真实 SaveData 访问（本轮新增测试均通过该守卫）。

## 九、未验证事项

1. **真实 Electron 桌宠视觉验收**：本报告明确声明**未做**桌宠窗口的真实渲染 / 拖动 / 缩放 / DPI（100/125/150/200%）视觉验收；最终视觉由 Codex 本机检查。
2. **ABD v4 候选资产**：未接入，未做视觉验收；未制作新角色资产。
3. **tsc 历史错误**：35 条历史错误未清理（第 22 阶段范围），本轮仅保证 0 新增。
4. **推迟功能**：收益、金币、好感度、商店、背包、规则、状态衰减、资源统计、自动互动未在本轮实现/验收，源码保留待桌面端最后阶段（将 `activityEnabled` 置 true）重新启用。
5. `shared/pet-layout.json` 随应用打包：electron-builder 默认包含非忽略文件；`pkg` 打包路径未在本轮实测（无安装依赖、未跑打包）。

## 十、声明

- 当前仍是“仅显示桌宠”；不宣称完成收益、金币、好感度、商店、背包或互动活动。
- 列出 Lite BrowserWindow 最终尺寸（390×460）、角色区域（350×379）与安全边距（20/61px）。
- 透明区域通过几何缩小消除大面积遮挡（不永久 setIgnoreMouseEvents）；多显示器与任务栏边界经 `clampPetWindowPosition` 按所在/最近显示器工作区钳制。
- 全部“通过/PASS”均有真实命令输出与退出码为证；tsc 退出码 2、35 条历史错误、本轮 0 新增如实记录。
- 未 commit/push/publish；HEAD、pushurl、push.default、真实 database.db 与 pet-data.json 指纹均未变（测试进程外验证）。
- 未改动 `deepseek-tasks/assets/phase21-theme-packs/v4`；未扩大桌宠 preload（仍 7 个白名单 API）。
- 完成后已停止，等待 Codex 验收；未自行开始下一阶段。
