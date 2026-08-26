# 第23阶段｜分类范围切换与名称搜索父路径过滤 — 实施报告

- 任务标题：第23阶段｜分类范围切换与名称搜索父路径过滤
- 对应设计：Round 23C v4 §15 批 4（范围胶囊取代 showHidden 复选框 + displayName 归一化过滤 + 命中结果父路径 + searchNoResult 独立空态与清除筛选）
- 日期：2026-08-26
- 基线 HEAD：`a091a1412d95fa5976f78ba795676ea0eae00189`（全程未变化）
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。**
- 本轮只完成：分类范围切换、名称搜索、搜索命中父路径、searchNoResult 空态；未进入中央分类树、右栏详情、父级选择器或移动拖拽等后续批次。

---

## 1. 路径说明（任务书与实际仓库差异）

任务书写的是 `src/views/CategoryCenterView.vue`；实际项目经 rg 核实为 **`src/pages/CategoryCenterView.vue`**（`src/views/` 目录不存在），路由与全部既有测试均引用 pages 路径。本轮按真实路径实施，调用链未变。

## 2. 实际修改文件

| 文件 | 修改 |
|---|---|
| green-resources-manager/src/pages/CategoryCenterView.vue | 工具行两个非交互占位槽位升级为真实控件：范围 chip 组（全部/系统分类/用户自定义/隐藏项目）+ 名称搜索输入（带清除按钮）；移除页头旧“显示隐藏分类”复选框；新增 searchNoResult 空态与区块可见性逻辑；过滤/路径计算纯前端 |
| green-resources-manager/src/components/category/center/CategoryCard.vue | 新增可选 parentPath prop（string 或 null）；命中卡在描述下方渲染弱化父路径文本（data-testid="category-parent-path"）；空值不渲染 |
| green-resources-manager/src/components/category/center/CategoryRow.vue | 同上（行版式） |
| green-resources-manager/src/utils/categoryTree.ts | 新增：buildCategoryNodeIndex / categoryParentPath 最小纯函数集 |
| green-resources-manager/src/locales/{zh-CN,zh-TW,en,ja}/categories.json | center.* 各新增 9 键（四语言键树一致，见 §6） |
| green-resources-manager/src/tests/round23-category-scope-search.spec.ts | 新增，16 例（§8） |
| green-resources-manager/src/tests/round23-category-card-menu.spec.ts | 2 处适配：原“显示隐藏分类”复选框用例改为“默认全部不含隐藏项 + 隐藏项目范围可达”；隐藏夹具的 2 个既有行为用例先切“隐藏项目”范围再访问（断言逐字保留） |
| green-resources-manager/src/tests/category-center-view.spec.ts | 1 处同语义适配（showHidden 用例改范围切换） |
| green-resources-manager/src/tests/round23-category-center-workspace.spec.ts | 工具行契约用例从“非交互占位 aria-disabled”更新为“四个真实范围 chip + 搜索输入可用”（批 4 后占位即成真，属直接受影响断言路径） |
| deepseek-tasks/CURRENT-STATE.md | §1 定位、§4 置顶条目 |
| deepseek-tasks/results/23-category-scope-name-search-parent-path-report.md | 本报告 |

冻结区零改动：useCategories 生产实现主体、三个对话框、CategoryResourceView、HomeView/useHomeCategoryEntries、App.vue、GenericResourceView、electron/preload/IPC、数据库/repository/migration、主题架构、src/fun-ui、桌宠目录均未触碰。

## 3. 范围选择的精确定义

| 范围 | system 部分 | custom 部分 | 说明 |
|---|---|---|---|
| 全部（all，默认） | 未隐藏 system | 未隐藏 custom | 取代旧 showHidden=true 默认视图；隐藏项一律不显示 |
| 系统分类（system） | 仅未隐藏 system | 区块整节隐藏 | 自定义区块不渲染（不是空态占位） |
| 用户自定义（custom） | 区块整节隐藏 | 仅未隐藏 custom | 与系统范围对称 |
| 隐藏项目（hidden） | 仅隐藏 system | 仅隐藏 custom | 不因 kind 遗漏任何一方；各自仍出现在对应身份区块并保留系统/自定义徽标与已隐藏徽标 |

- 控件形态：工具行内一组胶囊 chips（role="group" + aria-label 复用既有 center.scopePlaceholder 键），每枚 chip 为原生 button + aria-pressed，激活态主色弱强调；无新页面导航、无新大型组件。
- 搜索始终在当前范围内执行：过滤管线为「范围谓词 → 名称匹配」，先范围后搜索，不存在绕过范围的路径。
- 区块可见性规则：范围排除的一方整节隐藏；筛选激活时零命中的区块静默隐藏；仅当「全部 + 无搜索」且确实没有自定义分类时才显示既有 emptyCustom 提示（原语义逐字保留）。
- 顺序保证：filteredSystem / filteredCustom 由 store 权威数组（注册表/返回顺序）单向派生，过滤从不写回、不重排；清除筛选后列表自然回到进入筛选前的顺序与状态（页面唯一可变视图状态就是 scope/searchQuery 两个 ref，均由 clearAllFilters 显式复位）。

## 4. 搜索规范化规则

- 匹配前对查询串做：query.trim().toLowerCase()；
- 对每个候选的 displayName 做：displayName.trim().toLowerCase().includes(q)；
- 即规范化 = 去首尾空白 + 小写折叠（覆盖拉丁字母大小写差异；CJK 天然不受影响）；
- 输入框保留用户原始输入（不改写用户所见文本），规范化只发生在匹配计算内；
- 空串（含全空白）= 搜索未激活 = 显示当前范围完整结果；
- 纯前端 computed 派生，零 IPC、零数据库查询、零写操作、不修改分类数据本身。

## 5. 父路径算法及损坏数据降级行为（src/utils/categoryTree.ts）

- buildCategoryNodeIndex(categories)：id 到节点的唯一索引；重复 id 首个出现者生效（确定性）。
- categoryParentPath(targetId, index)：从命中分类沿 parentId 上溯，返回**根到直接父**的 displayName 序列，**不含命中自身**。
- 安全降级（全部有限时间返回，绝不挂起/崩溃/伪造）：
  - parentId 为 null（根分类）：返回空数组，不显示父路径；
  - parentId 指向自身：视为环，返回空数组；
  - 上溯途中任一祖先缺失（孤儿 parentId）：返回空数组。理由：展示契约要求路径必须自根开始；截断的部分链会暗示断点处是根，构成误导，因此宁可不显示。命中分类本身保持可见，页面不报错；
  - visited 集合发现重复访问（祖先环）：返回空数组；
  - 步数上界 = 索引节点总数（合法链每步恰消耗一个未访问节点），超出即数据异常：返回空数组（visited 之外的第三重保险）。
- 展示层：仅在搜索激活时对当前命中集合计算；以 " / " 连接；经 :title 提供完整路径悬停；长路径省略号截断。根命中与降级命中的卡片/行完全正常渲染。

## 6. 四语言键树（categories.center.*，四份文件同步新增 9 键）

scopeAll / scopeSystem / scopeCustom / scopeHidden / searchInputAria / clearSearchAria / searchNoResult / searchNoResultHint / clearFilters

- 既有键零删除：scopePlaceholder 转用作范围组 aria-label；searchPlaceholder 继续作为输入 placeholder；showHidden 键保留于 JSON 但不再被模板引用（避免破坏键树一致性）。
- category-i18n-contract.spec 的四语言键树校验持续绿（149 键一致）。
- 全部文案纯文本，无 Emoji、无符号图标。

## 7. emptyAll 与 searchNoResult 的区别

| | emptyAll | searchNoResult |
|---|---|---|
| 触发条件 | 分类数据本身为空（store.status === 'emptyAll'，既有互斥状态机） | 有分类数据，但当前范围或搜索条件下命中数为 0 |
| 判定位置 | useCategories status 计算属性（未改动） | 页面 showSearchNoResult：status 为 loaded 且 filteredSystem 与 filteredCustom 均为空 |
| 清除操作 | 无（新建分类为主行动作，保持原样） | “清除筛选”动作按钮：scope 重置为 all、搜索清空，立即恢复完整列表 |
| 误判防护 | loading/listError 状态优先短路，加载中或失败绝不会落入任一空态 | 数据存在但全部被筛掉时绝不显示 emptyAll 文案 |

## 8. 测试文件、用例数量和实际结果

### 8.1 新增 round23-category-scope-search.spec.ts —— 16 passed / 0 failed

范围语义：1) 默认“全部”= 未隐藏 system+custom，隐藏项不可见；2) 系统范围只显示未隐藏 system（自定义区块整节隐藏）；3) 自定义范围对称；4) 隐藏项目范围双方出现且身份区块/kind 徽标/已隐藏徽标语义保持。

搜索：5) 大小写 + 首尾空白规范化（'  aNiMe  ' 命中 'Anime Collection'）；6) 先范围后搜索（同一查询在系统范围内无命中出 searchNoResult，切回全部即命中 custom 家族）。

父路径：7) 三层链命中孙合集 → 路径恰为「我的合集 / 子合集」（根到直接父，不含自身）；8) 根命中无父路径元素；9) 孤儿 parentId 命中保持可见且不伪造路径（不出现缺失 id）；10) 二元环（环甲⇄环乙）命中有限时间返回、可见、无路径、页面其余正常。

清空与恢复：11) 输入框清除按钮恢复当前范围完整结果；12) 组合筛选（隐藏范围+无命中查询）下点击“清除筛选”：回到全部 + 空搜索 + 列表顺序与初始权威数组完全一致（['游戏','电影'] 与 custom 行序逐一比对，无意外重排）。

空状态：13) 有数据无命中 → searchNoResult 出现且两区块消失、emptyAll 文案不出现；14) 真正无分类 → 既有 emptyAll 显示且无 searchNoResult；15) 仅搜索条件触发的 searchNoResult 经清除动作恢复完整列表。

IPC 纪律：16) 初始加载后连续执行搜索输入、三次范围切换、两次父路径计算的全程中 categoryList/categoryResourceCounts 调用数不变（零新增读取 IPC），categoryUpdate/categoryReorder/categoryResetSystem/categoryDelete 零调用（零写 IPC）。

方法纪律：全部挂载真实 CategoryCenterView/CategoryCard/CategoryRow 验证实际呈现、交互与恢复；断言读取真实 DOM（testid/文本/aria-pressed/input value），无源码字符串匹配；只访问 mock electronAPI/内存 i18n/memory router，不访问真实 SaveData。

### 8.2 既有测试适配（行为断言无一削弱）

- round23-category-card-menu.spec.ts（48 例全绿）：原第 25 例“关闭显示隐藏分类后过滤”改写为“默认全部不含隐藏项 + 隐藏项目范围可达 + 零写 IPC”（同一行为意图在新交互模型下的表达）；“已隐藏分类菜单取消隐藏”“隐藏徽标降透明可进入”两例因默认范围不再展示隐藏项，前置一步切到“隐藏项目”范围后再执行原有全部断言。
- category-center-view.spec.ts（18 例）：showHidden 用例同样改为范围切换表达。
- round23-category-center-workspace.spec.ts（22 例）：工具行契约从“两个 aria-disabled 占位槽位”更新为“四个真实 chip + 搜索输入可用且默认 all 激活”——批 4 使占位成真，属直接受影响的断言路径更新。

### 8.3 受影响分类定向组合

12 files / **184 passed** / 0 failed：
round23-category-scope-search(16) + round23-category-card-menu(48) + category-center-view(18) + round23-category-center-workspace(22) + category-search-entry(6) + category-delete-confirm(11) + category-counts(10) + category-i18n-contract(9) + category-edit-dialog + category-picker-dialog + category-sidebar-overlay(8) + category-resource-view。

## 9. 门禁结果（实际运行）

| 门禁 | 结果 |
|---|---|
| npx tsc --noEmit --pretty false | exit 0，0 diagnostics |
| 本轮新增测试 | 16 passed / 0 failed |
| 受影响分类定向组合（含现有 48 个菜单测试） | 12 files / 184 passed / 0 failed |
| npm run test:run -- --silent=passed-only | **293 files / 5965 passed / 4 skipped / 0 failed** |
| npm run build | exit 0（built in 6.32s） |
| node scripts/check-ui-emoji.js | exit 0（正式 UI 无 Emoji/符号图标） |
| git diff --check | exit 0（仅 LF/CRLF 提示，与前几轮一致） |
| 新增/修改 JS 的 node --check | 不适用（本轮新增/修改均为 .vue/.ts/.json/.md，无 .js 文件） |
| 禁止 any / @ts-ignore / @ts-nocheck / unknown as X | 本轮 diff 零新增（git diff -U0 逐行核验；两份旧 spec 中的历史 any 为先前批次遗留原文，本轮未触碰） |
| 未安装依赖 / 未运行 npm install 或 npm ci | 是（test:run 触发既有 pretest:run 的 rebuild:node，为项目既有流程） |

开发过程记录：一次中间验证曾暴露 CategoryCenterView-R2B Emoji 渲染测试失败——根因是本轮新增模板注释中的箭头字符（U+2192 右箭头）作为 DOM 注释节点进入 w.html() 并命中该测试的符号区间正则；已将注释改写为纯文字表述，并用 Node 对四个涉改 .vue 的 template 区间做全量禁用区间扫描（bad=0），相关测试随后全绿。

## 10. 数据库前后指纹（新权威基线）

| 时点 | SHA-256 | 大小 | UTC mtime |
|---|---|---|---|
| 开始前 | 97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7 | 450560 bytes | 2026-08-25T20:28:11.5803442Z |
| 结束后 | 97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7 | 450560 bytes | 2026-08-25T20:28:11.5803442Z |

严格等于 ACCEPT-114 授权的新基线；本轮未打开、读写或复制真实 SaveData（测试只用 mock electronAPI/内存对象）。历史 A332...90D2F 仅作历史记录保留。

## 11. Git 与安全核对

- HEAD：a091a1412d95fa5976f78ba795676ea0eae00189（开始前 = 结束后，未 commit）。
- origin.pushurl = DISABLED；push.default = nothing；未 push/publish/PR；未 reset/checkout/restore/clean/stash。
- Backups：670 files / 65863680 bytes（不变）。
- pet-data.json：不存在。
- 三类临时目录：grm-test-* / grm-smoke-* / grm-cdp-* 均为 0。
- 项目内 tmp/orig/rej/coverage/probe/debug/.vite：0（调试探针已清理）。
- src/fun-ui：用户既有脏子模块状态原样；桌宠冻结区零改动。

## 12. 明确列出未进入的后续功能

- 中央父子分类树与展开交互（批 6）、右栏分类上下文详情与代表资源懒加载（批 7）。
- 父级选择器（批 5）、应用内确认替换 window.confirm（批 5）。
- 移动到其他父级、拖拽排序（批 8）；删除提升数量提示（批 9）；Electron 整体验收与响应式收口（批 10）。
- 范围控件的别名/Tag 搜索（字段不存在，设计 §17.2 诚实降级登记，仍只有 displayName 搜索）。
- Round 23D 资源页重构、23E 搜索收藏、第 24 阶段主题精修、桌宠（第 29 阶段）。
- useCategories 生产实现主体零改动（过滤为页面视图派生）；未新增任何 IPC、迁移或数据库查询。

---

**状态：已实施，等待 Codex 独立验收。**
