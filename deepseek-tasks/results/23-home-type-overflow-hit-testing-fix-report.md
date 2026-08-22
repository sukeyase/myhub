# 第23阶段｜首页资源类型溢出菜单可见性与点击命中修复 — 修复报告

- 性质：ACCEPT-049 唯一阻断（P1）的修复，不是新的产品阶段；不新增设计内部 ID。
- 状态：**已实施修复，等待 Codex 重新验收；不自行宣称通过。** 重新验收通过前不得实施 23A-04（活动记录类型声明）或任何后续首页阶段。
- 依据：`deepseek-tasks/results/23-home-type-navigation-overflow-codex-acceptance.md`（ACCEPT-049）。
- 实施日期：2026-08-21

---

## 1. 根因

原 `HomeTypeChips.vue` 把 `.home-type-chips__overflow-menu`（绝对定位下拉菜单）放在
`.home-type-chips__row`（`overflow-x: auto`）内部。浏览器计算样式会同时把该容器解析为
`overflow-x:auto; overflow-y:auto`，绝对定位菜单超出胶囊行高度（约 24px）的部分被该滚动祖先裁切，
因此 software 以外三项的命中区域不可点击（Codex 实测 audio/website/other 中心点命中首页内容层/推荐区）。

## 2. 修改前后 DOM/CSS 结构

### 修改前

```text
nav.home-type-chips (position: relative)
  └─ div.home-type-chips__row   [overflow-x:auto → overflow-y 也计算为 auto]
       ├─ button 主行胶囊 × 7
       ├─ div.home-type-chips__overflow (position: relative)  ← 在滚动容器内部
       │    ├─ button 更多触发按钮
       │    └─ div.home-type-chips__overflow-menu (absolute, top:100%) ← 被滚动行裁切
       └─ button 全库搜索
```

### 修改后

```text
nav.home-type-chips (position:relative; z-index:5; display:flex; 不设置任何裁切纵向浮层的 overflow)
  ├─ div.home-type-chips__scroll   [flex:1; min-width:0; overflow-x:auto; flex-wrap:nowrap]
  │    └─ button 主行胶囊 × 7  （只包裹主类型胶囊）
  ├─ div.home-type-chips__overflow (position:relative; flex-shrink:0; 与滚动区为兄弟关系，不在滚动节点内部)
  │    ├─ button 更多触发按钮
  │    └─ div.home-type-chips__overflow-menu (absolute, top:100%; z-index:30) ← 不再被任何滚动祖先裁切
  └─ button 全库搜索（同级；900px 下“更多”无需横向滚动即可访问）
```

关键点：
- “更多”控制区与胶囊滚动区是**兄弟关系**，绝不在 `overflow-x:auto` 滚动节点内部，菜单浮层脱离裁切祖先。
- 外层 `nav` 用 `position:relative + z-index:5` 建立堆叠上下文，菜单（z-index:30）不被首页后续内容（推荐区等）覆盖。
- 胶囊滚动区保持 `overflow-x:auto + flex-wrap:nowrap`：窄窗只在该区域内横向滚动，主行绝不换行。

## 3. 实际修改文件（严格白名单）

| 文件 | 操作 |
|---|---|
| `green-resources-manager/src/components/home/HomeTypeChips.vue` | 修改（结构拆分：滚动区与更多控制区分离 + CSS 调整） |
| `green-resources-manager/src/tests/round23-home-type-chips.spec.ts` | 修改（31 → 35 例：新增 DOM/CSS 结构门禁与四项逐一交互回归；替换旧“DOM 节点存在”式断言） |
| `deepseek-tasks/results/23-home-type-overflow-hit-testing-fix-report.md` | 新增（本文件） |
| `deepseek-tasks/CURRENT-STATE.md` | 修改（状态同步） |

未修改：`src/config/homeTypeChips.ts`、`src/pages/HomeView.vue`、四语言 locale、HomeSearchBar、useHomeSearchNavigation、HomeWorkspaceShell、App.vue、GenericResourceView、SearchView、searchQueryRoute、iconRegistry、configs/pages/*.json、electron/**、public/preload.js、global.d.ts、package.json、tsconfig、vite 配置、IPC/数据库/SaveData、主题系统、桌宠冻结区、后续首页数据能力。

## 4. 单元测试结果

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向组合：`npx vitest run round23-home-type-chips.spec.ts round23-home-search-route.spec.ts home-workspace-shell.spec.ts search-query-route.spec.ts search-view-integration.spec.ts --silent=passed-only` → **5 files / 114 passed / 0 failed**（本轮定向 35 例 + 既有首页搜索 22 + 工作区壳层 11 + 搜索路由 24 + SearchView 集成 22）。
- 新增/收紧的门禁（round23-home-type-chips.spec.ts，35 例）：
  1. DOM 结构门禁：滚动区只包裹 7 个主类型胶囊；更多控制区与滚动区同父（兄弟）；更多控制区与菜单都不是滚动容器后代（`scroll.contains(overflow/menu) === false`）；菜单的组件内祖先链 = 更多控制区 → 外层导航（两者都不裁切）。
  2. CSS 门禁：滚动区保持 `overflow-x:auto` + `flex-wrap:nowrap`；外层导航 `position:relative + z-index:5` 且不声明裁切溢出属性；更多控制区同样不声明裁切溢出属性；菜单 `position:absolute + z-index:30`。
  3. 交互回归：software/audio/website/other 每一项真实按钮点击 → 正确 emit `update:selectedId`、菜单关闭、焦点归还“更多”触发按钮（不再只测首项）。
  4. 既有映射、buildSearchLocation 往返、overflow/mixedPackage 负例、i18n 键树、页头所有权、源码门禁（无 any/类型逃逸/硬编码规范身份/Emoji）全部保留通过。
- 说明：happy-dom/jsdom 不做真实几何计算，因此“无裁切”由 DOM/CSS 结构门禁锁定，真实几何与点击命中由下方真实 Electron 双宽度抽样证明。

## 5. 全量测试与 Build

| 项 | 结果 |
|---|---|
| `npm run test:run -- --silent=passed-only` | **269 files / 5191 passed / 4 skipped / 0 failed**，exit 0（较修复前 5187 passed +4 = 本轮新增门禁净增） |
| `npm run build` | exit 0（6.59s，HomeView 独立 chunk 成功） |
| `git diff --check` | exit 0 |
| `node --check` | 不适用（本轮仅修改 .vue 与 .ts 测试文件，无仓库内 .js 修改） |
## 6. 1672×941 与 900×700 真实布局与逐项点击命中抽样

方法：`npm run build` 后以 `--prod --temp-data <系统临时目录>` 启动真实 Electron（better-sqlite3 经 `scripts/ensure-electron-native.cjs` 切换 Electron ABI，抽样后 `npm rebuild better-sqlite3` 恢复 Node ABI），经 `--remote-debugging-port` 用 CDP `Runtime.evaluate` 在渲染层采样 DOM 几何、`document.elementFromPoint` 与真实点击；全程使用独立临时数据根，不访问真实 SaveData；抽样临时目录与脚本已清理确认无残留。首次启动的“更新说明”弹层已先行关闭，避免遮挡命中测试。

### 6.1 宽窗口（请求 1672×941，内容区实测 1658×904）

| 项 | 值 |
|---|---|
| 胶囊滚动区 rect | top=206，bottom=230.33，left=324，right=1524.33 |
| “更多”触发按钮 rect | top=206，bottom=230.33，left=1532.33，right=1600.67 |
| 菜单 rect | top=234.33，bottom=391.67，left=1432.67，right=1600.67（168×157.33） |
| 菜单 computed display / visibility | flex / visible |
| 菜单与最近裁切祖先关系 | 菜单不在滚动区（menuInsideScroll=false）、更多控制区不在滚动区（overflowInsideScroll=false）；组件内祖先链只有 overflow（visible）→ nav（visible）；页面级滚动外壳（shell main / home-view / page-content / content-body）盒子均延伸到 bottom≈933.83，远大于菜单 bottom=391.67，不构成实际裁切 |
| software 项 | rect 243～275，中心 (1516.67, 259) → elementFromPoint 命中 BUTTON[data-chip-id=software]（自身/后代=true） |
| audio 项 | rect 279～311，中心 (1516.67, 295) → 命中 BUTTON[data-chip-id=audio]（true） |
| website 项 | rect 315～347，中心 (1516.67, 331) → 命中 BUTTON[data-chip-id=website]（true） |
| other 项 | rect 351～383，中心 (1516.67, 367) → 命中 BUTTON[data-chip-id=other]（true） |
| 菜单中心点 elementFromPoint | 命中菜单自身（menuHitIsSelfOrDescendant=true）→ 未被首页内容/推荐区遮挡 |
| 菜单在视口内 | true（top≥0、bottom≤innerHeight、左右在视口内） |
| 主行单行 | 7 个胶囊全部 top=206（mainRowSingleLine=true） |
| 触发按钮在视口内 | true |

### 6.2 窄窗口（请求 900×700，内容区实测 886×663）

| 项 | 值 |
|---|---|
| 胶囊滚动区 rect | top=197.07，bottom=232.74，left=315.07，right=772.33 |
| “更多”触发按钮 rect | top=202.74，bottom=227.07，left=780.33，right=848.67 |
| 菜单 rect | top=231.07，bottom=388.41，left=680.67，right=848.67（168×157.33） |
| 菜单 computed display / visibility | flex / visible |
| 菜单与最近裁切祖先关系 | menuInsideScroll=false；overflowInsideScroll=false；页面级外壳盒子均延伸到视口高度以下，不构成实际裁切 |
| software / audio / website / other | 四项中心点 elementFromPoint 均命中对应 BUTTON（hitIsSelfOrDescendant=true） |
| 菜单中心点 elementFromPoint | 命中菜单自身 → 未被首页内容/推荐区遮挡 |
| 菜单在视口内 | true |
| 主行单行 | 7 个胶囊全部 top=197.07（mainRowSingleLine=true）→ 未换成两行 |
| 主要胶囊区可横向滚动 | true（scrollWidth=538 > clientWidth=457） |
| “更多”按钮无需横向滚动可访问 | true（触发按钮在视口内，且不在滚动区内） |

### 6.3 四个菜单项逐项真实点击（两个宽度各执行一轮）

宽窗与窄窗结果一致：software / audio / website / other 每项点击后
`clicked=true`、`menuClosed=true`、`selectedNow=true`（触发按钮呈现选中态并带出当前类型名，如“更多（软件）”）；
最后点击“全部”恢复默认（finalSelected=[all]）。

## 7. Git、数据库、Backups、pet-data、桌宠安全检查

- `git rev-parse HEAD` = `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变，无新提交）。
- `git config --get remote.origin.pushurl` = `DISABLED`；`git config --get push.default` = `nothing`。
- `git status --short`：700 条（与修复前一致；本轮仅修改既有 HomeTypeChips.vue 与既有测试文件，无新增文件条目；长期脏工作树全部保留）。
- `git diff --stat`：247 files / 14101 insertions / 22345 deletions（与修复前一致的既有累计脏工作树；HomeTypeChips.vue 与测试文件为未跟踪文件，不出现在 diff）。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`（三项指纹不变）。
- 应用根 `Backups/`：670 files / 65863680 bytes / 最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`（UTC `2026-08-17T12:23:15.1894422Z`）不变。
- `pet-data.json`：不存在；桌宠冻结区零改动。
- 仓库根旧 `results/02-result.md.bak`（2026-07-13）未删除或修改。
- 未 commit / push / publish / PR / reset / checkout / restore / clean / stash / npm install / npm ci；未访问真实 SaveData 或真实 database.db 的任何测试/抽样。
- 本轮抽样临时脚本、日志与临时数据目录已全部清理并确认无残留；better-sqlite3 已恢复 Node ABI。

## 8. 已知问题或停止条件

- 未触发任何停止条件：修复只收敛于白名单内文件；未修改映射、HomeView、locale、全局壳层、主题或依赖。
- 说明（非阻断）：菜单浮层位于页面滚动外壳（shell main 等）的文档流内，这是页面级正常滚动行为（页面可滚动使菜单完全可见，与任何普通下拉菜单一致）；ACCEPT-049 的阻断（嵌套滚动行裁切导致后三项不可点击）已通过“菜单脱离滚动容器”修复，并由 elementFromPoint 与真实点击证明。

## 9. 交接

- 状态：**ACCEPT-049 阻断已实施修复，等待 Codex 重新验收；不自行宣称通过。**
- 下一任务（重新验收通过后）：23A-04「第23阶段｜活动记录添加与查询类型声明分别补齐」；验收通过前不得开始。
- 验收记录：待 Codex 生成。
