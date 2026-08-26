# 第23阶段｜收藏馆卡片行重构与权限更多菜单同批落地 — 实施报告

- 批次：Round 23C 批 3（设计 v4 §15 批 3）
- 日期：2026-08-26
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。**
- 依据设计：23-category-center-collection-gallery-architecture-design.md v4 §7/§8/§9/§10/§11/§14/§15 批 3；D 分类中心文字基准 d-categories-target-v1-text-spec.md。

---

## 1. 本轮目标与结论

把分类中心现有的“按钮墙”替换为个人收藏馆风格的统一分类卡片/分类行与低频“更多”权限菜单，并在同一批次内保证所有既有适用操作继续可达（能力连续性硬门禁）。卡面重构与权限菜单**同批**落地，未先删旧按钮后补菜单；未进入批 4（范围/搜索）、批 5（父级选择器）、批 6（分类树）、批 7（右栏详情）、批 8（移动父级/拖拽）、资源页重构、搜索收藏或第 24 阶段。

---

## 2. 实际修改文件

### 2.1 新增生产代码

| 文件 | 职责 |
|---|---|
| src/components/category/center/categoryMenu.ts | 唯一 CategoryMenuAction 动作模型（id/label/iconKey/danger/disabled/onClick）。只定义形状，不承载权限逻辑。 |
| src/components/category/center/CategoryMoreMenu.vue | 通用“更多”权限菜单：触发按钮 + role=menu/menuitem；键盘打开/方向键漫游/Home/End/Enter/Space 激活/Escape 关闭焦点返回/Tab 关闭/外部 pointerdown 关闭；危险项置底 + 分隔线隔离；关闭或卸载后不残留全局监听器；容器 @click.stop 防止冒泡触发卡片进入。 |
| src/components/category/center/CategoryCard.vue | 系统分类横向媒体入口卡：受信图标（resolveIconKey）、名称、非空简介、真实数量（未知占位）、kind/隐藏徽标、受信色条、进入主动作、更多菜单；隐藏分类徽标 + 降透明。 |
| src/components/category/center/CategoryRow.vue | 自定义分类纵向行（与收藏馆目标一致的分类行）：与 CategoryCard 同构字段，行排版；隐藏降透明。 |

### 2.2 修改生产代码

| 文件 | 职责 |
|---|---|
| src/pages/CategoryCenterView.vue | 系统区改用 CategoryCard 横向媒体入口卡、自定义区改用 CategoryRow；新增 menuActions(cat) 按 kind 构建权限动作（system 无 delete/moveParent；custom 无 reset/moveParent）；动作全部经既有 useCategories 写封装与既有路由构造器；移除旧卡面按钮墙与页内 resolveIconKey（改由卡片组件内解析）。 |

### 2.3 修改 locale（四语言 categories.json）

新增 categories.menu 键树（四语言一致）：

| 键 | zh-CN / zh-TW | en | ja |
|---|---|---|---|
| menu.more | 更多 / 更多 | More | もっと |
| menu.label | 更多操作 / 更多操作 | More actions | その他の操作 |
| menu.openAria | 更多操作：{name} / 更多操作：{name} | More actions: {name} | その他の操作：{name} |

card.*（searchIn/edit/moveUp/moveDown/hide/unhide/reset/delete/hiddenBadge/systemBadge/customBadge/countLabel/enterResource）与 center.* 复用既有键，未新增其他键。

### 2.4 修改/新增测试

| 文件 | 说明 |
|---|---|
| src/tests/round23-category-card-menu.spec.ts | 新增，27 例（本轮核心行为测试，见 §6）。 |
| src/tests/category-center-view.spec.ts | 直接受影响：原“按钮墙”定位改为“更多菜单”定位（权限矩阵、隐藏/上移/下移/恢复默认/删除/编辑/搜索、VERSION_CONFLICT、Emoji 断言保持）。仅改断言路径，不改行为语义。 |
| src/tests/round23-category-center-workspace.spec.ts | 直接受影响：现有卡片和操作按钮仍可达断言改为打开菜单验证系统无删除/自定义有删除；其余状态机/计数/首页订阅断言零改动。 |
| src/tests/category-search-entry.spec.ts | 直接受影响：CE-04/CE-05 的“在搜索中查看”改为打开菜单后点击（该动作已收进菜单）。 |

---

## 3. system / custom 权限矩阵（逐格实测）

| 动作 | 系统分类 | 自定义分类 | 后端依据 |
|---|---|---|---|
| 进入分类 | 可用 | 可用 | buildCategoryLocation（系统→稳定 pageId；custom→category-detail） |
| 在搜索中查看 | 可用 | 可用 | buildSearchLocation({ categoryIds:[id] }) |
| 编辑… | 可用（系统类型只读，对话框既有语义） | 可用 | updateCategory |
| 上移 / 下移 | 可用 | 可用 | categoryReorder（既有 store.moveCategory） |
| 隐藏 / 取消隐藏 | 可用 | 可用 | updateCategory({ isHidden }) |
| 恢复默认 | 可用 | 不出现 | resetSystemCategory（SYSTEM_ONLY_OPERATION） |
| 删除… | 不出现（后端硬闸） | 可用（确认对话框） | deleteCategory（SYSTEM_CATEGORY_UNDELETABLE） |
| 移动到其他父级… | 不出现 | 不出现（本轮为批 8 范围，未实现） | 无 |

越权项均为“不渲染”（页面按 kind 构建动作列表），不是弱化的 disabled 占位。实测断言见 round23-category-card-menu.spec.ts §一/§二与 §六危险项隔离。

---

## 4. 每个动作的真实调用链

| 动作 | 渲染触发 | 调用链 |
|---|---|---|
| 进入分类 | 卡片整卡点击 / 进入资源按钮 / 卡片 Enter | openCategory(cat) → router.push(buildCategoryLocation(cat.id))（系统 pageId 路由 / custom category-detail）。经既有 categoryRoute.ts。 |
| 在搜索中查看 | 菜单 action search | openCategorySearch(cat) → router.push(buildSearchLocation({ categoryIds:[cat.id] }))。经既有 searchQueryRoute.ts。 |
| 编辑… | 菜单 action edit | openEditDialog(cat) → 打开 CategoryEditDialog（mode=edit；系统分类只读 allowedResourceTypes）。对话框保存走 api.categoryUpdate（useCategories.updateCategory 未直接调用，由对话框既有路径触发，属既有链路）。 |
| 上移 / 下移 | 菜单 action moveUp/moveDown | void move(cat, ±1) → store.moveCategory(cat.id, dir) → api.categoryReorder({ orderedIds, expectedVersions })（全集相邻交换）。 |
| 隐藏 / 取消隐藏 | 菜单 action toggleHidden | void toggleHidden(cat) → store.updateCategory({ categoryId, expectedVersion: cat.version, updates:{ isHidden: !cat.isHidden } }) → api.categoryUpdate。 |
| 恢复默认 | 菜单 action reset（仅 system） | void resetSystem(cat) → window.confirm(resetConfirm) → store.resetSystemCategory({ categoryId, expectedVersion }) → api.categoryResetSystem。 |
| 删除… | 菜单 action delete（仅 custom，danger） | openDeleteDialog(cat) → 打开 CategoryDeleteConfirmDialog（memberCount=countOf）；确认后 store.deleteCategory → api.categoryDelete。 |

所有菜单动作 仅调用既有 useCategories 写封装与既有路由构造器；未绕过封装直接调用 IPC，未新增第二套分类状态模型。useCategories.ts 本体零改动（冻结）。

---

## 5. 键盘与焦点行为

- 触发按钮：原生 button，aria-haspopup=menu + aria-expanded；点击或 Enter/Space 打开/关闭。
- 菜单：role=menu，项 role=menuitem。
- 打开后聚焦首个菜单项（rovingIndex=0，该项 tabindex=0，其余 -1）。
- 方向键：ArrowDown/Up 前后移动（首尾循环），Home/End 跳首尾；均 preventDefault。
- Enter/Space 激活当前项（@keydown.enter/.space .stop.prevent → activate；原生 click 也走 activate）。
- Escape 关闭并归还焦点到触发按钮；Tab 关闭（preventDefault + 还焦）；外部 pointerdown 关闭。
- 不可用动作由页面不渲染；组件对角 disabled 项做禁用兜底。
- 危险删除项置底 + 分隔线（role=separator）+ .category-more-item--danger（--status-error 色）隔离。
- 菜单容器 @click.stop：点击触发按钮/菜单项绝不冒泡触发卡片“进入分类”。
- 全局监听器卫生：pointerdown 只在打开期间订阅，关闭移除、卸载清理（实测：菜单关闭/卸载后 removeEventListener 均被调用）。

---

## 6. 测试文件与精确结果

### 6.1 本轮新增

src/tests/round23-category-card-menu.spec.ts —— 27 passed / 0 failed。覆盖：

1. system 权限矩阵逐格断言（搜索/编辑/上移/下移/隐藏/恢复默认；无删除、无移动父级）。
2. custom 权限矩阵逐格断言（搜索/编辑/上移/下移/隐藏/删除；无恢复默认、无移动父级）。
3. system 无删除、无移动父级（菜单项集合断言）。
4. custom 无恢复默认、无移动父级（菜单项集合断言）。
5. 所有菜单动作经既有 useCategories/store 封装触发（api.categoryUpdate/categoryReorder/categoryResetSystem/categoryDelete spy 断言真实载荷）。
6. 进入分类继续用 buildCategoryLocation（系统→pageId 路由；custom→category-detail）。
7. unknown 数量显示稳定占位“—”，绝不显示 0（data-count-unknown=true + 文案断言）。
8. 隐藏徽标 + .category-card-hidden 降透明且仍可进入。
9. 点击菜单不触发卡片进入（路由保持 category-center；点击更多触发按钮同样不进入）。
10. 键盘打开（触发按钮 Enter/Space）、方向键漫游、Enter/Space 激活、Escape 关闭+焦点返回。
11. 删除危险项置底 + 分隔线 + category-action-danger（仅 delete）。
12. 首项/末项与边界按键稳定（ArrowUp 首项循环到末项、ArrowDown 末项循环到首项、Home/End）。
13. 系统分类按注册表返回顺序渲染（顺序保持，无硬编码伪排序）；隐藏开关纯视图过滤不写库。
14. 菜单关闭/组件卸载后不残留全局 pointerdown 监听器（addEventListener/removeEventListener 配对断言）。

关键行为（权限矩阵、键盘漫游、点击不进入、监听器卫生）均挂载真实 CategoryCenterView/卡片/菜单组件验证，非纯源码字符串扫描。

### 6.2 直接受影响 + 必须保持通过（9 文件组合）

| 文件 | 结果 |
|---|---|
| round23-category-card-menu.spec.ts | 27 passed |
| category-center-view.spec.ts | 18 passed |
| round23-category-center-workspace.spec.ts | 22 passed |
| category-search-entry.spec.ts | 6 passed |
| category-delete-confirm.spec.ts | 11 passed |
| category-counts.spec.ts | 10 passed |
| category-i18n-contract.spec.ts | 9 passed |
| round5b-component-behavior.spec.ts | 16 passed |
| r5-navigation.spec.ts | 13 passed |
| 合计 | 132 passed / 0 failed |

### 6.3 标准全量

npm run test:run：292 files / 5928 passed / 4 skipped / 0 failed（新增 1 个测试文件）。

---

## 7. 质量与安全门禁结果

| 门禁 | 结果 |
|---|---|
| npx tsc --noEmit --pretty false | exit 0，0 diagnostics |
| 本轮新增与受影响定向测试 | 9 files / 132 passed |
| npm run test:run | 292 files / 5928 passed / 4 skipped / 0 failed |
| npm run build | exit 0（1001 modules，6.04s） |
| node scripts/check-ui-emoji.js | exit 0（正式 UI 无 Emoji/符号图标） |
| git diff --check | exit 0（仅 CRLF 提示，无空白错误） |
| 本轮新增/修改 JS 的 node --check | 不适用（本轮无 .js 生产文件新增或修改；仅 .vue/.ts/.json/.spec.ts） |
| 禁止 any / @ts-ignore / @ts-nocheck / unknown as X | 新增与修改源码均无（tsc 0 + 人工复核） |
| 未修改 tsconfig / package.json / lockfile / vite 配置 | 是 |
| 未 npm install / npm ci | 是（test:run 触发既有 pretest:run 的 rebuild:node，为既有流程，非安装） |

---

## 8. 数据库与 Git 安全核对

- HEAD：042bd49732b03c7fb0484c8e7f360ab721c7f477（与任务声明的当前 HEAD 一致，未变化）。
- remote.origin.pushurl：DISABLED；push.default：nothing。
- 真实数据库 green-resources-manager/SaveData/database.db：SHA-256 A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F；446464 bytes；UTC mtime 2026-08-23T08:43:58.4133014Z（前后一致，未打开/读写/复制）。
- 主 Backups：670 files / 65863680 bytes（基线不变）。
- pet-data.json：不存在。
- 三类临时目录：grm-test-*=0、grm-smoke-*=0、grm-cdp-*=0。
- 项目内调试/临时产物：tmp/orig/rej/coverage/probe/debug/.vite 均 0。
- src/fun-ui：既有脏子模块保持原样（工作树 m，未触碰）。
- 桌宠冻结区（shared/pet-layout.json、src/components/pet/**、src/composables/pet/**、src/config/petActivity.ts、electron/window/pet-window.js、pet tests）零改动。
- 未执行 reset/checkout/restore/clean/stash；未 commit/push/publish/PR。
- 测试只使用内存库/临时目录，未访问真实 SaveData。

---

## 9. 白名单外必要联动（如实披露）

- 4 个语言文件 categories.json（zh-CN/zh-TW/en/ja）：新增 categories.menu 三键（more/label/openAria）。属任务白名单“四语言 categories.json 中本轮菜单、卡片和无障碍文案”，非越权。键树四语言一致，category-i18n-contract.spec.ts 持续绿。
- 3 个既有测试文件（category-center-view.spec.ts、round23-category-center-workspace.spec.ts、category-search-entry.spec.ts）：卡面/菜单重构直接改变了其依赖的 DOM 结构与定位方式（按钮墙→菜单、显式“在搜索中查看”按钮→菜单项），故更新其定位/断言路径以保持行为覆盖；属任务白名单“本轮新增或直接受影响的测试文件”。未删除任何行为断言（权限矩阵、计数纪律、VERSION_CONFLICT、键盘、Emoji、搜索入口均保留）。
- 其余白名单外生产文件零改动（useCategories.ts、三个对话框、CategoryResourceView、HomeView、useHomeCategoryEntries.ts、App.vue、GenericResourceView、electron、preload、IPC、数据库/迁移、主题、src/fun-ui、桌宠、package.json/lockfile/tsconfig 均未动）。

---

## 10. 未做事项（明确排除）

- 分类范围切换与名称搜索过滤（批 4）。
- 父级选择器（批 5）、中央父子分类树/详情页面包屑（批 6）、右栏分类上下文详情与代表资源懒加载（批 7）。
- 移动到其他父级、拖拽排序（批 8）。
- 删除时子分类提升数量提示（批 9）。
- 资源页重构（23D）、搜索收藏（23E）、第 24 阶段主题精修。
- window.confirm 仍未替换（批 5 范围）。

---

## 11. 已知限制（如实登记）

- 卡片/行容器沿用既有 role=button tabindex=0（与“整卡可点 + 显式按钮 Enter 等效”一致；为兼容既有键盘测试与既有已验收结构，未在本批改为纯按钮树）。容器内含子按钮仍属交互嵌套的非理想 ARIA 形态，属上一批已承接结构，本批不扩权处理；如需更严格的 ARIA 树修正，应列入后续批次。
- 菜单项 disabled 兜底已实现，但本轮矩阵内无越权项，故生产上无 disabled 用例（不渲染策略优先）。
- 全量首轮观测到若干无关 fun-* 组件解析警告与既有日志，均为既有测试噪音，不涉及本批行为。
