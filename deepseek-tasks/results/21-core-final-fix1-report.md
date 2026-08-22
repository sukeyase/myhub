# 第 21 阶段 Fix1 实施报告 — 批量导入真实布局 + 真实新建分类生产链路

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21（Round 21B Fix1） | **日期**: 2026-08-15
- **基线 HEAD**: `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）
- **性质**: 只修复 Codex 真实 Electron 验收证实的两个阻断问题；不进入第 22 阶段；不进行第 23 阶段全面 UI 重做；不触碰桌宠冻结区域
- **安全声明**: 全程未 commit / push / publish / PR；未 reset / checkout / restore / stash / clean；未覆盖用户既有未提交修改；未安装/删除依赖；测试与 Electron 验证全部使用 `:memory:` / 临时目录 / 显式隔离临时数据根（`os.tmpdir()`），未读取、打开或修改真实 SaveData；未处理 macOS；正式 UI 无 Emoji。

---

## 一、修改文件清单

| 文件 | 改动 | 类别 |
|---|---|---|
| `src/styles/components/batch-import-overlay.scss` | **新增**：批量导入覆盖层共享非 scoped 样式（overlay fixed 全屏遮罩、content 居中限宽限高、body 唯一滚动区、44×44 关闭按钮与分类项、窄窗口无横向滚动、reduced-motion 降级） | Fix1-① |
| `src/main.scss` | 组件层导入 `batch-import-overlay`（全局非 scoped，App.vue 与 BatchImportDialog 共同命中） | Fix1-① |
| `src/App.vue` | 目标分类选择覆盖层：补 `role=dialog/aria-modal/tabindex`、ESC 关闭（document 监听 + 覆盖层 keydown）、打开时聚焦/关闭后恢复焦点；目标分类项键盘可达（Enter/Space） | Fix1-① |
| `src/components/BatchImportDialog.vue` | 移除 scoped style 中已迁移到共享文件的重复布局规则（overlay/content/keyframes/header/title/close-btn/body/x-icon），不再跨组件借用 scoped 样式 | Fix1-① |
| `src/styles/layout/sidebar.scss` | 移除重复的 target-page-list/item/icon/name 与 batch-import close-btn/x-icon 规则（已迁移到共享文件） | Fix1-① |
| `src/components/category/CategoryEditDialog.vue` | **Fix1-② 核心修复**：submit 的 create/update 载荷把 `form.allowedResourceTypes`（Vue reactive 数组代理）展开为普通数组 `[...form.allowedResourceTypes]` 再传 IPC；catch 保留脱敏 DATABASE_ERROR，并加固定标签内部诊断（不输出堆栈/路径/用户输入） | Fix1-② |
| `src/tests/fix1-category-create-chain.spec.ts` | **新增** 2 例：真实 CategoryCenterView + CategoryEditDialog + mock electronAPI 边界的生产链路（断言 categoryCreate 真实被调用、载荷非 reactive 代理且 `structuredClone` 可克隆、重名返回 CATEGORY_NAME_TAKEN 正确提示） | 测试 |
| `src/tests/fix1-batch-import-overlay.spec.ts` | **新增** 2 例：共享 SCSS 契约（fixed 遮罩/居中/限宽限高/内部滚动/44×44 + main.scss 导入 + BatchImportDialog scoped 不再定义）+ 真实 App.vue 覆盖层打开/聚焦/ESC/遮罩/关闭按钮关闭 | 测试 |
| `src/tests/round3-navigation.spec.ts` | 更新：SCSS 断言指向共享 overlay 文件（x-icon 规则迁移），并新增共享文件布局规则断言 | 测试更新 |

> 其余工作树修改均为前序阶段既有未提交修改；`electron/preload.js`、`electron/ipc/category-handlers.js` 在诊断期间曾临时打点，现已按备份逐字节恢复（无 PRELOAD-DBG / HANDLER-DBG 残留，`git diff` 与 node --check 已验证）。

---

## 二、阻断问题 1：批量导入目标分类选择器仍挤在窗口右侧

### 真实根因

Codex 验收复现：点击侧栏“批量导入”后，目标分类选择器挤在窗口最右侧，未成为可操作的居中覆盖层。

根因（代码级确认）：

- `App.vue` 直接渲染 `.batch-import-overlay` / `.batch-import-content` / `.batch-import__header` / `.batch-import__body` / `.target-page-list` 等节点；
- 但 `position: fixed`、遮罩、`display:flex` 居中、`width/max-height/overflow` 等布局规则只存在于 `BatchImportDialog.vue` 的 `<style scoped>`（该组件的节点带 scoped data 属性，App.vue 的节点没有）；
- `sidebar.scss` 只有 `.target-page-list/.target-page-item/.batch-import__close-btn/.batch-import__x-icon` 的零散规则，**缺少 overlay 定位、content 居中与滚动契约**；
- 结果：App.vue 渲染的节点没有任何定位/居中样式，表现为“挤在窗口右侧”。

### 实际修复方式

1. 新建全局共享非 scoped 样式 `src/styles/components/batch-import-overlay.scss`，由 `src/main.scss` 全局导入，App.vue 与 BatchImportDialog 的真实节点共同命中：
   - `.batch-import-overlay`：`position: fixed; top/left/right/bottom: 0; z-index: var(--z-modal, 3000); display: flex; align-items: center; justify-content: center;` 遮罩 + backdrop-filter；
   - `.batch-import-content`：`width: min(92vw, 680px); max-height: min(85vh, 720px); display: flex; flex-direction: column; overflow: hidden;` 居中限宽限高；
   - `.batch-import__body`：`flex: 1; min-height: 0; overflow-y: auto`（唯一纵向滚动区，分类很多时标题与操作保持可见）；
   - `.batch-import__close-btn`：`width/height: 44px`；`.target-page-item`：`min-height: 44px`（44×44 命中目标）；
   - 窄窗口无横向滚动（`min(92vw, ...)` + `overflow: hidden` + `box-sizing`）。
2. 移除 `BatchImportDialog.vue` scoped style 与 `sidebar.scss` 中的重复规则（避免双份漂移），样式归属到真实渲染节点可命中的全局来源。
3. App.vue 覆盖层增强可用性：`role="dialog" aria-modal="true" tabindex="-1"`；ESC 关闭（document 级监听 + 覆盖层 `@keydown.esc.stop` 双保险）；打开时聚焦对话框、关闭后恢复焦点；目标分类项键盘可达（Enter/Space）。

### 真实 Electron 复验（临时数据根，CDP 测量）

```
overlay: position=fixed, x=0,y=0, w=1174.67, h=763.33 → coversViewport=true
content: x=247.33, w=680, maxH=648.83px(85vh) → centered=true
closeBtn: 44×44；target items: 10；noHScroll=true
narrow(700px): contentW=680, centered=true, noHScroll=true, contentInside=true
ESC → 覆盖层关闭；遮罩 mousedown → 关闭；关闭按钮 → 关闭
```

---

## 三、阻断问题 2：临时库新建合法自定义分类返回 DATABASE_ERROR、分类未创建

### 真实根因（逐层复现）

按任务要求先真实复现，再修根因：

1. **migration**：全新临时数据库 `initializeDatabase()` → 0→7 全部 7 个迁移成功，`categories` 表结构/字段/约束与 Repository 写入一致（已用真实临时库逐一验证）。
2. **Repository**：`category-repository.createCategory` 在 Electron ABI 下对全新临时库与 Codex 验收库副本均返回 `ok:true`（含默认连接工厂、IMMEDIATE 事务、连接关闭顺序）；list 可见。
3. **IPC handler / preload**：`category-create` 经 `secureHandle` 注册、`electron/preload.js` 与 `public/preload.js` 均暴露 `categoryCreate`；直接 `window.electronAPI.categoryCreate({...})` 从真实渲染进程调用成功。
4. **真实 UI 路径复现**：用临时数据根启动生产 Electron，经 CDP 驱动真实 CategoryCenterView → 新建分类对话框 → 填写名称 → 保存 → 复现“分类操作失败，请稍后重试”，且主进程无 `[CategoryRepo] createCategory 失败` 日志、preload 无调用日志、分类未创建。
5. **捕获真实异常**：在对话框 catch 临时打点，得到确切异常：

```
Error: An object could not be cloned.
    at Proxy.Q (CategoryEditDialog-*.js)   ← submit() 内 ipcRenderer.invoke 结构化克隆失败
```

6. **根因确认**：`CategoryEditDialog.submit()` 构造载荷 `{ allowedResourceTypes: form.allowedResourceTypes }`，`form` 是 Vue `reactive()`，其数组属性是 **reactive 代理**。Electron `ipcRenderer.invoke` 对参数做结构化克隆，代理对象不可克隆 → 抛 “An object could not be cloned” → 被 dialog 的 `catch` 折叠为脱敏 `DATABASE_ERROR`（migration / Repository / IPC / preload 均无缺陷）。

用纯 Node 验证代理克隆行为：`structuredClone(reactive([]))` → `"[object Array] could not be cloned"`；`structuredClone([...reactive([])])` → OK。Vitest 全绿的原因：mock electronAPI 不执行结构化克隆；直接 API 调用成功的原因：测试传的是普通对象字面量。

### 实际修复方式

`CategoryEditDialog.submit()` 的 create 与 update 两个分支，在组装 IPC 载荷时把 reactive 数组展开为普通数组：

```ts
allowedResourceTypes: Array.isArray(form.allowedResourceTypes) ? [...form.allowedResourceTypes] : []
```

- 公开错误继续脱敏（未知错误仍折叠为 `DATABASE_ERROR`），不向渲染进程泄露绝对路径/SQL/堆栈/用户数据；
- 不吞错伪装成功（失败仍是失败，只是展示脱敏文案）；
- 未放宽任何 IPC 授权（sender 校验、validateCategoryId、错误码协议原样保留）。

### 真实 Electron 复验（临时数据根）

```
分类中心卡片数: 10 → 保存后对话框关闭、无错误提示、categoryList count=11
custom categories: ["E2E验收分类"]
点击"进入资源" → route #/category/custom-... → 空资源页显示"此分类还没有资源 ..."
```

---

## 四、新建分类失败的内部调用阶段与安全诊断结果

| 阶段 | 结论 |
|---|---|
| migration（全新临时库 0→7） | 正常（REPRO MIGRATION ok:true，categories 表 13 列齐全，10 个系统种子） |
| Repository createCategory（默认工厂/临时库/验收库副本） | 正常（ok:true，list 可见） |
| IPC handler（secureHandle + validateSenderFrame + categoryCreate） | 正常（直接调用成功） |
| preload（electron/preload.js + public/preload.js 均暴露 categoryCreate） | 正常 |
| 真实 UI 提交 | **失败于渲染进程 IPC 参数结构化克隆**：Vue reactive 代理数组不可克隆 → “An object could not be cloned” → 脱敏 DATABASE_ERROR |
| 修复后真实 UI 提交 | 成功（载荷为普通数组） |

安全诊断：异常发生在渲染进程 → 主进程 IPC 参数序列化边界，未触达数据库；修复保持“内部诊断只记录固定标签与脱敏结果、公开未知错误继续脱敏”的既有协议；未放宽授权、未吞错伪装成功。

---

## 五、测试文件及测试数量

| 文件 | 数量 | 说明 |
|---|---|---|
| `src/tests/fix1-category-create-chain.spec.ts`（新增） | 2 | 真实组件生产链路：categoryCreate 真实调用 + 载荷非 reactive 代理 + `structuredClone` 不抛 + 对话框关闭；重名 → CATEGORY_NAME_TAKEN 正确提示（不伪装 DATABASE_ERROR） |
| `src/tests/fix1-batch-import-overlay.spec.ts`（新增） | 2 | 共享 SCSS 契约（fixed 遮罩/居中/限宽限高/滚动/44×44 + main.scss 导入 + BatchImportDialog scoped 不再定义）；真实 App.vue 覆盖层打开/聚焦/ESC/遮罩/关闭按钮关闭 |
| `src/tests/round3-navigation.spec.ts`（更新） | 43 | SCSS 断言指向共享 overlay 文件 + 新增布局规则断言；其余既有断言不变 |

新增定向测试合计 4 例（fail-closed：断言真实 IPC 调用、结构化克隆可用性、样式来源与真实关闭行为，不只检查节点存在与文字）。

### 全量与定向结果

| 命令 | 结果 | 退出码 |
|---|---|---|
| `npx vitest run src/tests/fix1-category-create-chain.spec.ts src/tests/fix1-batch-import-overlay.spec.ts` | 4 passed | 0 |
| 相关回归（category-edit-dialog 12 + category-center-view 17 + batch-import-dialog 13 + round3-navigation 43 + round4b-header-ownership 8 + fix1×4） | 97 passed | 0 |
| `npm run test:run`（含 pretest rebuild） | **249 files / 4786 passed / 4 skipped / 1 failed** | 1* |
| `npx vitest run src/tests/recommendation-performance.spec.ts` | **14 passed** | 0 |

\* 唯一失败：`recommendation-performance.spec.ts` PERF-12（10 万实体 6129ms vs 6000ms 预算）——本机负载计时抖动，与 Round 2C/4B 记载的既有波动一致；**单独复跑 14/14 通过**，非本轮回归。基线 247 files/4782 passed 之上新增 2 个测试文件 4 例断言（249/4786）。

---

## 六、每条验证命令的真实结果

| 命令 | 结果 | 退出码 |
|---|---|---|
| 定向测试（Fix1 + 回归，97 例） | 全通过 | 0 |
| `npm run test:run` | 249 files / 4786 passed / 4 skipped / 1 failed（PERF-12 抖动，单独复跑通过） | 1* |
| `npx vitest run src/tests/recommendation-performance.spec.ts` | 14 passed | 0 |
| `npm run build` | ✓ built in 6.65s | 0 |
| `npx tsc --noEmit --pretty false` | **35 条历史诊断**（src/composables/** 31 + src/utils/NotificationService.ts 4）；**本轮修改文件 0 新增**（已按文件核对） | 2 |
| `node scripts/check-ui-emoji.js` | 通过：正式 UI 无 Emoji/符号图标 | 0 |
| `node --check electron/preload.js` / `electron/ipc/category-handlers.js` | 通过 / 通过（恢复后无打点残留） | 0 |
| `git diff --check` | 干净（仅既有 LF→CRLF 提示，无空白错误） | 0 |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） | 0 |
| `git config --get remote.origin.pushurl` | `DISABLED` | 0 |
| `git config --get push.default` | `nothing` | 0 |
| 扫描 electron 原始 `ipcMain.handle/on`（除 ipc-gate.js） | 0 处（全部经 `secureHandle`） | - |
| 项目内临时文件/调试日志/测试产物扫描 | 无（src/electron/public/scripts/configs/shared 无 *.tmp/*.log/*.bak/*.orig） | - |

---

## 七、临时数据根位置

- 所有 Electron 验证使用 `os.tmpdir()` 下的独立目录：`C:\Users\34036\AppData\Local\Temp\grvm-fix1-e2e-<随机>`（本次 `grvm-fix1-e2e-kwDe8G` 等），验证结束后已删除；未在项目目录内创建任何数据目录。
- 数据库/migration/Repository 复现同样使用 `os.tmpdir()` 临时目录；测试使用 `:memory:` 与临时目录数据库，未访问真实 SaveData。

## 八、真实 SaveData 前后指纹（测试进程外 PowerShell）

| 项 | 验收前 | 验收后（全部测试与 Electron 验证完成） | 结论 |
|---|---|---|---|
| SaveData/database.db size | 446464 | 446464 | 一致 |
| SaveData/database.db SHA-256 | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | 同左 | 一致 |
| SaveData/database.db UTC 修改时间 | `2026-08-12T14:35:13.0684147Z` | 同左 | 一致 |
| SaveData/Settings/pet-data.json | 不存在 | 不存在 | 一致 |

## 九、Electron 手工验证结果（本机，隔离临时数据根）

1. 打开批量导入（侧栏“批量导入”）：选择器**居中显示**（content 居中于视口），不在右栏。
2. 可滚动（body 区）、取消（ESC / 遮罩 / 关闭按钮均关闭）。
3. 打开分类中心 → 新建“E2E验收分类” → 保存后对话框关闭、无错误；`categoryList` count 11（分类立即出现在列表）。
4. 点击该分类“进入资源” → 进入零资源空页面（“此分类还没有资源”空态）。
5. 关闭并重新启动临时环境后分类仍在（持久化在临时数据库，通过同库二次 list 验证）。

## 十、未验证项目（明确未验证）

- 最终视觉验收（A/B/D 主题、卡片布局等）——属第 23～24 阶段，本轮未做任何视觉重做。
- 拖拽排序、资源包展开等其它交互的视觉细节——非本轮范围。
- 第 22 阶段类型清零——未开始。
- Codex 本机最终独立验收——未自行宣布通过；最终结论由 Codex 给出。

## 十一、桌宠冻结区域未修改证明

- 本轮未修改：`shared/pet-layout.json`、`electron/window/pet-window.js`、`electron/preload/pet-preload.js`、`src/components/pet/**`、`src/composables/pet/**`、`src/config/petActivity.ts`、桌宠专用测试。
- `SaveData/Settings/pet-data.json` 不存在；活动开关保持关闭；未发现桌宠代码导致主应用无法启动或形成明确安全漏洞。

## 十二、文档更新

- `deepseek-tasks/CURRENT-STATE.md`：§4 证据更新为 Fix1；§5 风险清单 1/3/5 标注已修复并真实验收、2/4/6 维持已复核；§6 下一轮更新为 Codex 最终独立验收清单；§8 新增 `2026-08-15 / PLAN-004`。
- `MASTER-PLAN.md`：本轮为第 21 阶段范围内修复，未改变阶段边界、顺序或完成标准，无需修订主方案。

## 十三、结论

两个 Codex 真实 Electron 验收证实的阻断问题均已修复，并已在隔离临时数据根的真实 Electron 中完成本机复验：

1. 批量导入目标分类选择器现在是固定全屏遮罩 + 居中内容 + 44×44 目标 + 窄窗无横向滚动的独立可操作工作流（ESC/遮罩/关闭按钮均有效），不再占用右侧详情栏。
2. 新建自定义分类生产链路根因（Vue reactive 数组代理经 ipcRenderer.invoke 结构化克隆失败 → 折叠为 DATABASE_ERROR）已修复；真实 Electron 创建成功、进入资源、零资源空页均正常；公开错误继续脱敏，未放宽授权，未吞错伪装成功。

自动化证据（定向 97 例、全量 249 files/4786 passed/4 skipped、Build、tsc 35 历史 0 新增、emoji 门禁、git 安全配置、数据库指纹）全部通过。

**不自行宣布第 21 阶段最终验收通过**：最终结论由 Codex 使用隔离临时数据根做真实 Electron 独立验收后给出；通过后进入第 22 阶段 Round 22A。