# 第23阶段｜分类更多菜单浮层裁切与触发器样式修复 — 返工实施报告

- 任务标题：第23阶段｜分类更多菜单浮层裁切与触发器样式修复
- 对应验收：ACCEPT-112（2026-08-26，结论不通过；P1-1 浮层裁切、P2-1 触发器缺样式）
- 日期：2026-08-26
- 基线 HEAD：`042bd49732b03c7fb0484c8e7f360ab721c7f477`（全程未变化）
- 状态：**已实施，等待 Codex 独立重新验收；不自行宣称通过。**
- 本轮只关闭 ACCEPT-112 的两个问题；未进入"分类范围切换与名称搜索父路径过滤"（批 4），未触碰任何冻结区。

---

## 1. P1｜菜单浮层被卡片裁切 — 具体修复方式

### 1.1 根因回顾（ACCEPT-112 P1-1）

- `.category-more-menu` 原为 `position: absolute` 且从触发器下方展开；
- `CategoryCard.vue` 与 `CategoryRow.vue` 的最近卡片祖先 `.category-card` 均 `overflow: hidden`；
- 菜单 DOM 处于卡片祖先内部，超出卡片矩形的部分被裁掉；提高 z-index 无法越过祖先 overflow 裁切。

### 1.2 选定方案：Vue Teleport 到 body + 内联 fixed 定位

采用任务推荐方案，修改完全收敛在 `CategoryMoreMenu.vue` 内：

1. **DOM 所有权**：菜单面板包裹于 `<Teleport to="body">`，打开时挂载为 `document.body` 的**直接子节点**（parentElement === document.body）。卡片祖先的 `overflow: hidden` 裁切链、相邻卡片的覆盖层级、隐藏分类 opacity 形成的 stacking context 全部不再作用于浮层。触发按钮与其容器（rootEl）留在原位，继续参与卡片布局。
2. **定位唯一锚点**：触发按钮的 getBoundingClientRect()。浮层尺寸通过自身的 getBoundingClientRect() 实测（首次测量前 visibility:hidden，避免闪现在错误坐标；visibility:hidden 元素仍参与布局，可安全测量）。
3. **定位方式**：top/left/z-index/position 全部以内联 style 写入（position:fixed、z-index:var(--z-popover, 1060)）。内联定位使"不受任何祖先 overflow 影响"成为结构性保证，而非依赖样式表加载顺序。
4. **垂直算法（优先向下，空间不足向上）**：
   - belowTop = trigger.bottom + 4px；若 belowTop + menuHeight <= viewportH - 8px 则向下放置；
   - 否则计算 aboveTop = trigger.top - 4px - menuHeight；若 aboveTop >= 8px 则向上放置；
   - 两侧都放不下时选择空间更大的一侧（比较下方剩余空间与上方空间），并把 top 夹取进 [8px, viewportH - 8px - menuHeight] 区间，绝不漂离触发器横轴范围。
   - 展开方向以 data-menu-placement="below|above" 暴露在浮层根节点，供测试与排查直接读取。
5. **水平算法（右缘对齐 + 双侧夹取）**：默认 left = trigger.right - menuWidth（延续原 right:0 的视觉锚点）；若越出右边界（left + width > viewportW - 8）则整体左移至 viewportW - 8 - width；再若小于左边界则抬升至 8px。任意情况下 left >= 8 且 left + width <= viewportW - 8。
6. **resize / scroll 契约**：打开期间订阅 window resize 与 window scroll（capture 阶段，可捕获工作区内任意滚动容器，包括 .category-center 的 overflow-y:auto）。事件触发一律调用同一定位函数按最新矩形**重新锚定触发器**——浮层既不漂离也不突兀消失。
7. **横向滚动条**：浮层为 position:fixed 的 body 直接子节点，不扩展文档滚动区域；坐标全部夹取进视口。

### 1.3 Teleport 后的外部点击判定

onDocPointerDown 同时检查两个"内部"区域：

- rootEl.contains(target)——触发按钮及其容器（防止点击触发器本身被判为外部而闪烁）；
- menuRef.contains(target)——Teleport 后位于 body 下的浮层本体。

两者都不包含目标时才视为外部点击并关闭。因此：点击菜单内部（含 padding 区与菜单项）不会提前关闭；菜单动作仍能执行；点击页面其他区域正常关闭。

### 1.4 新增全局监听器及完整清理路径

打开期间恰好存在三个新增监听器：

| 事件 | 目标 | capture | 订阅时机 | 移除时机 |
|---|---|---|---|---|
| pointerdown | document | 否 | open 变 true | 关闭（watch false 分支）/ 组件卸载 |
| resize | window | 否 | 同上 | 同上 |
| scroll | window | 是（capture:true） | 同上 | 同上（携带相同 capture 标记移除） |

三条清理路径全部收敛到同一个 detachGlobalListeners()：

1. open watcher false 分支（Escape / Tab / 动作激活 / 外部 pointerdown / 再次点击触发器）；
2. onBeforeUnmount（菜单仍打开时组件被卸载）；
3. add 与 remove 使用同一函数引用，scroll 的 remove 携带相同 true capture 参数（测试做了引用级配对断言）。

### 1.5 焦点与对话框接管

- Escape 关闭（菜单 keydown 或触发器 keydown）→ close(true) → triggerRef.focus()，焦点返回原触发按钮。
- 激活动作（含编辑/删除）：item.onClick() 先同步执行，随后 close(true) 同步归还触发器焦点；编辑/删除对话框在其自身 visible watcher 中记录 previousFocus 并在 nextTick 聚焦名称输入框——该时序晚于本组件的同步归还，对话框焦点接管不被破坏（有专门测试断言 activeElement 位于对话框内部）。

### 1.6 为什么不采用其他方案

- 仅调大 z-index：无法越过祖先 overflow 裁切，ACCEPT-112 已明确禁止。
- 删除 overflow:hidden：会破坏卡片圆角与色条裁切，且不能解决相邻卡片覆盖与隐藏分类 opacity stacking context 压制问题。
- 卡片内 position:fixed（不 Teleport）：依赖"祖先无 transform/filter/backdrop-filter"这一偶然布局事实，且会被 opacity stacking context 困住 z 序——属于任务禁止的"依赖偶然布局"方案。
- 因此选择 Teleport + 内联 fixed，结构上彻底脱离裁切链，并有真实挂载测试证明。

## 2. P2｜更多触发器缺少完整基础样式 — 具体修复方式

- 根因：触发按钮借用父组件 scoped 的 .category-action-btn；Vue scoped 选择器结构上不可能命中子组件模板内部的元素，触发器实际只剩 .category-more-trigger 的 display/gap。
- 修复：触发按钮不再携带 category-action-btn 类（菜单项同理移除该残留类），改由 CategoryMoreMenu.vue 自身 scoped 样式完整定义 .category-more-trigger：
  - normal：透明背景、--border-color 描边、--radius-md 圆角、--text-secondary 文字、--font-size-sm 字号、--spacing-xs/--spacing-sm 内边距；
  - hover：--bg-input-hover 背景 + --border-color-strong 边框 + 主文字色（仅 :not(:disabled)）；
  - focus-visible：outline: 2px solid var(--color-primary)（offset 1px）；
  - active：--color-primary-soft 背景 + 主色边框与文字（按下强调）；
  - disabled：opacity 0.5 + not-allowed 光标。
- 与"进入资源"按钮同属一套视觉体系（同尺寸档位/圆角/令牌描边家族），但中性配色、强调度更低；active 才出现主色。
- 全部使用现有主题令牌，零硬编码颜色（无十六进制色值）；无 Emoji；未使用任何 :deep() 穿透。
- 所有权证明（测试双通道）：运行时断言触发按钮类列表只含 category-more-trigger、不含 category-action-btn，且触发按钮的作用域 data-v 属性不同于卡片作用域属性（父 scoped 规则结构上不可命中）；辅以对组件样式块的结构契约断言（五态选择器齐全、关键声明齐全、无 :deep、无硬编码 hex）。

## 3. 必须保留的已通过行为 — 保持核对

| 既有行为 | 状态 |
|---|---|
| system：搜索/编辑/上移/下移/隐藏恢复显示/恢复默认；无删除、无移动父级 | 保持（测试 §一 逐格断言） |
| custom：搜索/编辑/上移/下移/隐藏恢复显示/删除；无恢复默认、无移动父级 | 保持（测试 §二 逐格断言） |
| 进入分类走 buildCategoryLocation（系统 pageId 路由 / custom category-detail） | 保持（测试 12） |
| 搜索入口走 buildSearchLocation | 保持（测试 2、10、40） |
| 写操作走既有 useCategories 封装（update/reorder/resetSystem/delete） | 保持（api spy 断言真实载荷） |
| unknown 数量不伪装为 0（稳定占位 + data-count-unknown） | 保持（测试 13、14） |
| 隐藏徽标与降透明视觉状态 | 保持（测试 15） |
| ArrowUp/ArrowDown、Home/End、Enter/Space、Escape 行为 | 保持（测试 19–23、41） |
| 危险删除项置底 + 分隔线 + 错误色隔离 | 保持（测试 18） |
| 关闭/卸载后无残留全局监听器 | 保持并加强（测试 26、27、42） |
| 点击触发器或菜单项不误触卡片进入 | 保持并加强（测试 16、17、38） |

useCategories.ts、三个对话框、CategoryResourceView、HomeView、App、GenericResourceView、electron/preload/IPC、数据库与迁移、主题系统、src/fun-ui、桌宠代码均零改动。CategoryCenterView.vue 本轮**未改动**（权限矩阵构建与动作模型无需任何接线变化——P1/P2 全部收敛在 CategoryMoreMenu.vue 内部，props 接口零变化）。CategoryCard.vue 与 CategoryRow.vue 本轮亦零改动（虽在允许清单内，但 Teleport 方案不需要动它们；卡片保留 overflow:hidden 以继续裁切圆角与色条）。

## 4. 实际修改文件（本轮增量）

| 文件 | 修改 |
|---|---|
| green-resources-manager/src/components/category/center/CategoryMoreMenu.vue | 重写：Teleport 浮层 + fixed 定位算法 + 监听器生命周期 + 触发器自有样式（P1+P2） |
| green-resources-manager/src/tests/round23-category-card-menu.spec.ts | 原 27 例全保留（浮层查询适配 body 直挂），新增 21 例（见 §5/§6） |
| green-resources-manager/src/tests/helpers/category-more-menu-teleport.ts | 新增：body 直挂浮层查询辅助（findTeleportedMenu / requireTeleportedMenu / countActiveMenus） |
| green-resources-manager/src/tests/helpers/index.ts | 登记上述辅助导出（+9 行） |
| green-resources-manager/src/tests/category-center-view.spec.ts | openCardMenu 改返回浮层 wrapper + import（+1 行定位适配：Escape 直接在浮层根按键） |
| green-resources-manager/src/tests/category-search-entry.spec.ts | openCardMenu 改返回浮层 wrapper + import |
| green-resources-manager/src/tests/round23-category-center-workspace.spec.ts | openCardMenu 改返回浮层 wrapper + import（+1 行定位适配） |
| deepseek-tasks/CURRENT-STATE.md | §1 当前定位、§4 证据置顶条目 |
| deepseek-tasks/results/23-category-menu-overlay-clipping-trigger-style-rework-report.md | 本报告（新增） |

本轮无新增/修改 .js 生产文件（仅 .vue/.ts/.md），node --check **不适用**。

## 5. 白名单外联动披露（如实说明）

1. **3 个既有测试文件**（category-center-view / category-search-entry / round23-category-center-workspace）：这三个文件不在本轮白名单内，但其 openCardMenu 辅助函数原先返回卡片 wrapper 并在卡片子树内查询菜单项；Teleport 后菜单不在卡片子树中，这些查询必然失败。处理方式：各文件仅把该辅助函数改为返回 body 直挂的浮层 wrapper（复用白名单内的 helpers 辅助），另将 2 处 find('[role="menu"]') 的 Escape 按键定位改为直接在浮层根上触发（querySelector 不含自身，属等价改写）。**全部行为断言逐字保留、无一删除或削弱**（权限矩阵、VERSION_CONFLICT、confirm 流程、删除流、搜索入口均原样）。依据：任务要求"应挂载真实 CategoryCenterView…检查实际 Teleport DOM"，且上一批（批 3 报告 §9）已有同类"直接受影响测试文件"联动先例并被接受。
2. 其余白名单外生产文件零改动（见 §3 清单）；未改权限矩阵或动作模型；CategoryCenterView.vue 未做接线改动（无需）。

## 6. 新增/调整测试名称与精确结果

npx vitest run src/tests/round23-category-card-menu.spec.ts：**48 passed / 0 failed**（原 27 + 新增 21）。

### 6.1 原有 27 例（全保留；仅浮层定位改为 body 直挂查询）

一、权限矩阵 system：1) system 菜单项恰为 搜索/编辑/上移/下移/隐藏/恢复默认（无删除、无移动父级）；2) system 搜索 → buildSearchLocation 携带 categoryIds=games；3) system 编辑 → 打开编辑对话框；4) system 上移/下移 → categoryReorder 携带全集 orderedIds + expectedVersions；5) system 隐藏 → categoryUpdate({isHidden:true}) 携带当前 version；6) 已隐藏分类 toggleHidden 项显示"取消隐藏"；7) system 恢复默认 confirm 通过 → categoryResetSystem、取消零调用。

二、权限矩阵 custom：8) custom 菜单项恰为 搜索/编辑/上移/下移/隐藏/删除；9) custom 删除打开确认对话框且进入资源仍可达；10) custom 搜索携带 custom-*；11) custom 编辑上移下移隐藏经 store 封装触发（不绕过）。

三、进入主动作与计数/隐藏：12) 进入资源系统走稳定 pageId 路由、custom 走 category-detail；13) 未知计数稳定占位绝不显示 0；14) 真实计数 0 照常显示；15) 隐藏徽标 + .category-card-hidden 降透明且仍可进入。

四、误触与隔离：16) 点击菜单项不触发卡片进入；17) 点击更多触发按钮本身不触发进入；18) 危险删除项置底 + 分隔线隔离（仅 delete）。

五、键盘：19) Enter/Space 打开并聚焦首项；20) 方向键漫游首尾循环；21) Home/End 跳转首尾；22) Enter/Space 激活当前项；23) Escape 关闭焦点归还触发按钮。

六、注册表顺序与监听器卫生：24) 系统分类按注册表顺序渲染；25) showHidden 过滤纯视图不写库；26) 菜单关闭后不残留全局 pointerdown 监听器；27) 组件卸载时移除全局 pointerdown 监听器。

### 6.2 返工新增 21 例

七、浮层 DOM 所有权（3）：28) 打开后浮层是 document.body 直接子节点，不再是 .category-card 后代；触发器仍在卡内；29) system 卡与 custom 行使用同一不受裁切浮层路径（均 body 直挂且 fixed 定位）；30) 浮层使用内联 fixed 定位与 popover 层级（不依赖任何祖先 stacking context）。

八、浮层定位算法（6，显式 mock getBoundingClientRect + viewport）：31) 默认向下展开坐标正确（below：top=134px / left=100px）；32) 下方空间不足向上展开（placement=above，top=446px）；33) 靠近视口右缘水平夹取不越界（left=712 且 left+180 <= 892）；34) 左缘夹取（left=8px）；35) resize 后按最新矩形重新锚定；36) 滚动容器 scroll（非 window 本体）后重新锚定。

九、Teleport 后点击判定（5）：37) 点击浮层内部（含菜单项）不被当成外部点击提前关闭；38) 点击浮层普通区域不触发卡片进入且浮层保持；39) 外部 pointerdown 正常关闭；40) 菜单动作执行真实 store/router 调用（search 导航 + categoryUpdate 真实载荷）；41) Escape 关闭并把焦点返回原触发按钮（Teleport 结构下）。

十、监听器生命周期（3）：42) 关闭与卸载后 pointerdown/resize/scroll 三类监听器全部成对移除（add/remove 引用级配对 + scroll capture:true 标记配对）；43) 多张卡片依次打开菜单（真实 pointerdown→click 序列）不留多个活动浮层或监听器；44) 卸载后 body 下不残留浮层节点。

十一、触发器样式所有权（2）：45) 触发按钮由 CategoryMoreMenu 自身拥有样式类（不含 category-action-btn；运行时 scope 属性证明父 scoped 规则不可命中）；46) 结构契约：样式块自带触发器五态完整规则且无 :deep() 穿透（与真实挂载行为测试并存）。

十二、对话框焦点接管（2）：47) 从浮层激活"编辑"：对话框打开、activeElement 位于对话框内、浮层从 body 移除、路由不变；48) 从浮层激活"删除"：确认对话框打开、浮层从 body 移除、路由不变。

### 6.3 测试方法说明

- 环境 happy-dom 无真实布局：31)–36) 显式以 vi.spyOn(Element.prototype, 'getBoundingClientRect') 按元素类别返回受控矩形（触发器/浮层/其余零矩形），并以 Object.defineProperty 覆写 window.innerWidth/innerHeight 模拟视口；afterEach 还原。断言读取浮层真实内联 style（top/left/position）与 data-menu-placement 属性，不是源码字符串匹配。
- "存在 Teleport"从未用字符串扫描单独断言：28)–30)、37)–39)、43)–44) 均挂载真实 CategoryCenterView/CategoryCard/CategoryRow/CategoryMoreMenu，检查实际 body 直挂 DOM、fixed 内联样式、跨实例浮层计数与动作行为。仅 46) 为补充性结构契约断言，且与其配对的真实挂载行为断言（45）同时存在。
- 测试只访问 mock electronAPI / 内存 i18n / memory router；未访问真实 SaveData；未创建 pet-data.json。

## 7. 质量与安全门禁结果（实际运行）

| 门禁 | 结果 |
|---|---|
| npx tsc --noEmit --pretty false | exit 0，0 diagnostics |
| round23-category-card-menu.spec.ts 单文件 | 48 passed / 0 failed |
| 原验收 9 文件组合定向测试 | 9 files / 153 passed / 0 failed（132 基线 + 21 新增） |
| npm run test:run -- --silent=passed-only | **292 files / 5949 passed / 4 skipped / 0 failed**（首轮 PERF-03 因本验证命令并发负载偶发超预算；停止一切并发后复跑全绿。该测试为 vite.config.js 注明的已知负载敏感项，maxWorkers 已固定 4） |
| npm run build | exit 0（built in 6.56s） |
| node scripts/check-ui-emoji.js | exit 0（正式 UI 无 Emoji/符号图标） |
| git diff --check | exit 0（仅 LF/CRLF 提示，无空白错误，与前几轮一致） |
| 新增/修改 JS 的 node --check | 不适用（本轮无 .js 文件新增或修改；仅 .vue/.ts/.md） |
| 禁止新增 any / @ts-ignore / @ts-nocheck / unknown as X | 本轮新增与修改内容均无（tsc 0 + 对本轮触及文件的逐行扫描复核；两份旧 spec 中既有的历史 any 与 Emoji 测试夹具为上一批遗留原文，本轮 diff 未新增任何一处） |
| 未安装依赖 / 未运行 npm install 或 npm ci | 是（test:run 触发既有 pretest:run 的 rebuild:node，为项目既有流程，非安装） |

## 8. Git 安全配置核对（开始前与结束前各实测一次）

- HEAD：042bd49732b03c7fb0484c8e7f360ab721c7f477（前后一致，未 commit）。
- remote.origin.pushurl：DISABLED；push.default：nothing。
- 未执行 reset / checkout / restore / clean / stash；未 push / publish / 创建 PR。私人 GitHub 备份仍由 Codex 在验收通过后执行。

## 9. 数据库与数据资产核对（如实披露一项基线偏差）

- **Backups**：670 files / 65863680 bytes（开始前与结束前一致，符合声明基线）。
- **pet-data.json**：不存在。
- **三类临时目录**：grm-test-* = 0、grm-smoke-* = 0、grm-cdp-* = 0（结束前实测；测试库仅用内存/独立临时目录）。
- **调试产物**：tmp/orig/rej/coverage/probe/debug/.vite 均为 0。
- **database.db 偏差披露（重要，非本轮造成）**：任务书声明的数据库基线为 SHA-256 A332B176…90D2F / 446464 bytes / UTC 2026-08-23T08:43:58.4133014Z。本轮开始前的只读实测即为 **97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7 / 450560 bytes / UTC 2026-08-25T20:28:11.5803442Z**（mtime 早于 ACCEPT-112 报告日期；大小恰增 4096 字节，疑似批 1 迁移 008 合入后某次真实应用启动所致；ACCEPT-112 报告记载"A332…完全一致"与本机现状矛盾，需 Codex 独立裁定）。本轮全程未打开、读写或复制该库；结束前复测与开始前完全一致，本轮对其零影响。按红线未执行任何恢复/重置操作。

## 10. 冻结区核对

- src/fun-ui：仅用户既有脏子模块状态原样保持，本轮零接触。
- 桌宠冻结区（shared/pet-layout.json、src/components/pet/**、src/composables/pet/**、src/config/petActivity.ts、electron/window/pet-window.js 及 pet 测试）：git status 零条目，零改动。
- electron、preload、IPC、数据库与迁移、主题系统、package.json、lockfile、tsconfig、四语言业务文案：零改动（本轮未新增无障碍键，沿用 categories.menu 既有四语言键树，category-i18n-contract.spec 持续绿）。

## 11. 未做事项（明确排除）

- 分类范围切换与名称搜索父路径过滤（批 4）及其余批 5～批 10 全部内容。
- 分类范围切换、中央分类树、右栏详情、代表资源加载、移动到其他父级、拖拽排序、删除提升数量提示、后续资源页/搜索收藏/主题阶段。
- window.confirm 仍未替换（批 5 范围）。

---

## 12. 结论

ACCEPT-112 的 P1（浮层裁切）与 P2（触发器样式）已按推荐方案关闭：浮层经 Teleport 彻底脱离所有卡片 overflow 裁切链并以触发器矩形为唯一锚点做 fixed 定位与四边夹取；触发器样式所有权回归 CategoryMoreMenu 自身；原有 27 例行为测试全部保留并通过，另以真实挂载 + 显式布局 mock 补足 21 例防回归断言；TypeScript、定向、全量、Build、Emoji、diff check 门禁全绿；Git 安全配置与数据资产基线保持（数据库指纹偏差为本轮开始前既有事实，已如实登记待 Codex 裁定）。

**状态：等待 Codex 独立重新验收。**
