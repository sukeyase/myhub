# 第 14 阶段设计报告：分类中心与自定义大类管理（v3，最终修订版）

- 任务：`deepseek-tasks/14-category-center-and-custom-categories.md`
- 版本：v3。在 v2 基础上仅修正两处事务边界（其余设计与裁决全部保持 v2 不变）：**① `category-members-apply` 的移除语义**——纯 remove 不再要求底层资源存在/可解析，允许清理孤儿与损坏资源的残留关系（与既有 removeMembers 语义对齐）；含 add 时仍全量终验，任一失败全回滚（§4.2/§6.2/T-R3）。**② `allowedResourceTypes` 安全判定 fail-closed**——删除"解析损坏降级为不限"的表述，新增严格内部解析器 `parseAllowedResourceTypesStrict`，损坏/非法值一律折叠为 DATABASE_ERROR 且零写入（§3.5/T-R4）。两项修订**不新增 IPC、不新增公开错误码、不改 schema**：总数维持 **14 个 IPC、15 个 preload API、15 个公开错误码**。
- v2 修订范围（保留）：① 新增跨分类原子接口 `category-members-apply`，CategoryPickerDialog 不再循环调用 add/remove（修复"部分成功"阻断问题）；② `allowedResourceTypes` 升级为**服务端硬约束**，新增公开错误码 `RESOURCE_TYPE_NOT_ALLOWED` 与 `CATEGORY_MEMBERS_TYPE_CONFLICT`（categoryUpdate 收窄冲突拒绝）；③ D1–D7 全部落实为 Codex 已裁决（含 D6 扩展：MediaCard 标签也可点击）；④ `categoryMemberRefFromItem` 的 resourceId 取值改为严格 string 校验（修复 "undefined"/"[object Object]" 污染）；⑤ 同步更新 API 总数、错误码清单、文件清单、locale 统计与测试矩阵。
- 前置：第 13 阶段已通过 Codex 本机验收（专项 109/109、深链 5 轮、全量 1412 tests / 1411 passed / 0 failed / 1 skipped ×2、Build 通过、tsc 36 条历史诊断且第 13 阶段新增 0、HEAD=4643cb00e9717c13cdae53de51c5aa62c31c86a2、真实 SaveData 未变化）。
- 本报告为**纯设计**，未修改任何项目代码。设计前已实际阅读：任务文件、`results/13-design-report.md`（v3 全文）、`results/13-result.md`、`results/13-fix-result.md`、第 13 阶段全部真实实现（category-ids.js / category-repository.js / category-legacy-import.js / category-handlers.js / electron/preload.js / public/preload.js / global.d.ts / types/category.ts / 004 迁移 / sqlite.js 加固后代码）、`src/router/index.ts`、`App.vue` 侧边栏、`GenericResourceView.vue`、`BaseView.vue`、`MediaCard.vue`、`DetailPanel.vue`、`ContextMenu.vue`、`FavoritesView.vue` + `useFavorites.ts`（第 12 阶段跨类型水合样板）、`favorites-repository.js`、`resource-identity.js` / `resource-table-map.js`、`resourceReference.ts` / `resourceRouteReference.ts` / `resourceTypeRegistry.ts`、`PageConfigManager.ts` / `PageConfigLoader.ts`、`SearchView.vue`、四语言 locales 目录结构与 `views.json` / `common.json` / `nav.json` / `collections.json` 实际内容。

---

## 0. 现状盘点（设计依据，全部为实测结论）

1. **第 13 阶段已交付的数据层**：`categories` / `category_members` 等 5 张固定表；11 个 IPC + 12 个 preload API（`categoryList/Get/Create/Update/Reorder/ResetSystem/Delete/MembersAdd/MembersRemove/MembersList/categoriesForResource/onCategoriesChanged`）；乐观并发 `version`+`expectedVersion`；`category-members-list` 为 keyset 分页（主键序 `(resourceType ASC, resourceId ASC)`，不透明 cursor，`total`=孤儿过滤前原始行数，`skippedOrphans` 读时过滤）；错误码 13 个全脱敏；写成功广播 `categories-changed`。
2. **系统分类成员不物化**：系统分类资源集合 = 现有 `<pageId>_page` 索引 + 资源表（13 设计 §2.2 明确），`category_members` 只存自定义分类成员。因此"系统分类资源数量/资源列表"必须走页面索引路径，"自定义分类"走 `category_members` 路径——两条路径在本阶段的 UI 中必须统一呈现。
3. **`category-members-list` 只返回 `{resourceType, resourceId, addedAt}`**，没有 jsonData——前端拿到引用后若逐条查询即 N+1。第 12 阶段收藏中心的解法是 `favoritesList` 服务端一次性返回含 `jsonData` 的行 + `useFavorites.hydrateRow` 经 `resourceTypeRegistry` 白名单水合真实资源类实例，`MediaCard` 直接消费。本阶段沿用该已验收模式，但改为 keyset 分页版本（见 §2）。
4. **侧边栏现状**：`App.vue` 的"主页"子菜单 `resourcePages = pageConfigManager.getPages().filter(!isHidden)`，显示名/图标/隐藏全部来自 `configs/pages/*.json`；第 13 阶段已把这些 JSON 的元数据一次性导入注册表，此后注册表是分类元数据的唯一权威（S1/S2 一次性应用，用户经新 IPC 改名不会被 configs 覆写）。若本阶段不让侧边栏读注册表，会出现"分类中心改了名、侧边栏还是旧名"的双事实来源体验，重命名功能形同虚设。
5. **路由现状**：固定路由数组 + `pageConfigManager` 动态资源路由（`/${pageConfig.id}`，组件 ResourceView→GenericResourceView）。路由 name=pageId=系统分类稳定 ID；重命名只改 displayName 天然不影响路由。`router.afterEach` 把非 home 路由名写入 lastView（经 `route-changed` 事件）。
6. **资源卡片与批量选择**：GRV 多选模式为 `isMultiSelectMode` + `selectedItems: Set<string>`（只存 id，不存类型！见 §4.4）；右键菜单经 `BaseView.showContextMenuHandler(event, item, customMenuItems)` → `fun-context-menu`；多选菜单项目前为批量增/删 tag、批量删除文件三项（label 为硬编码中文，属既有现状）。
7. **Tag 现状**：`MediaCard` 与 `DetailPanel` 均用 `fun-tag` 纯展示，**无任何点击行为**；`SearchView` 是纯前端关键字搜索（不读 route.query，无 tag 语义）。
8. **前端类型规范化缺口（本阶段必须绕开的坑）**：`src/utils/resourceReference.ts` 的 `normalizeResourceType` 白名单**不含 `audioFolder`**（`CANONICAL_RESOURCE_TYPES` 10 项，无 audioFolder）；而主进程 `IDENTITY_ALIAS_MAP` 接受 11 个身份（含 audioFolder）。audio 页面里的 audioFolder 行如果经 `getResourceReferenceFromItem` 归一会得到 `null`。因此**分类成员引用不得复用 `getResourceReferenceFromItem`**，必须新建专用取值函数（§4.3），把模型自带的原始 `resourceType`（'game'/'audioFolder'/'animation'…）原样交给主进程 `canonicalResourceIdentity` 归一——主进程是身份唯一权威。
9. **i18n 现状**：4 语言（zh-CN/zh-TW/en/ja）按命名空间 JSON 文件组织，每语言一个 `index.ts` 聚合；新增命名空间 = 新增 4 个 JSON + 4 处 index.ts 注册。`views.json` 驱动侧边栏固定项文案。
10. **数据库 schema**：本阶段**零 schema 变更**——5 张表已满足全部需求，不新增迁移 005，不动 `user_version`。

---

## 1. 分类中心入口与导航

### 1.1 路由接入（`src/router/index.ts`，2 条新固定路由）

```ts
// fixedRoutes 追加（/favorites 之后）：
{
  path: '/category-center',
  name: 'category-center',
  component: () => import('../pages/CategoryCenterView.vue'),
  meta: { title: '分类中心', icon: '🗃️', description: '管理系统分类与自定义分类', requiresFilter: false }
},
{
  path: '/category/:categoryId',
  name: 'category-detail',
  component: () => import('../pages/CategoryResourceView.vue'),
  props: true,
  meta: { title: '分类资源', requiresFilter: false, skipLastView: true }
}
```

- `category-detail` 带参数，不适合作为 lastView 恢复目标（`navigateTo(name)` 不带 params 会导航失败回落主页）。为此 `router.afterEach` 的 lastView 写入在既有 `isFolderWindow` 早退之后追加 `if (to.meta?.skipLastView) return`（一行改动，既有行为零变化）。
- `/category/:categoryId` 参数守卫（组件内，见 §1.5 与 §2.2）：系统 ID → `router.replace({ name: categoryId })` 跳到既有页面路由；合法 custom-\* → 加载成员；其余 → toast + `replace('/category-center')`。**categoryId 永不进入任何 SQL、永不作为表名**（前端只透传给 IPC，主进程 `validateCategoryId` 是第一道闸）。
- 动态资源路由、`updateDynamicRoutes`、folder-window 路由全部不动。**系统分类重命名只改 displayName，路由 name/path=稳定 ID 不变**——旧收藏深链（`{name: pageId, query:{resourceId,...}}`）与 lastView 全部不受影响（§8 测试 T-R2 断言）。

### 1.2 侧边栏接入（`App.vue`）

两处改动，全部收敛在一个新 composable `useCategoryRegistryOverlay()`（§7.1）里，App.vue 只做消费：

1. **新增一级菜单项"分类中心"**：插在"收藏中心"之后，模式与 favorites 项完全一致（`viewConfig['category-center']` 兜底 + `$t('views.category-center.name')`），点击 `navigateTo('category-center')`。
2. **"主页"子菜单显示元数据接管（overlay，只读投影）**：`resourcePages` 的每一项在渲染前用注册表数据装饰——`displayName/icon/isHidden/sortOrder` 以 `categoryList` 返回值为准（按 id 匹配系统分类），**路由跳转仍用 pageId，pageConfig/动态路由完全不动**。规则：
   - 注册表 `isHidden=true` 的系统分类 → 从子菜单过滤（**路由仍注册**，直接输入 URL / 旧深链仍可达——"从导航移除"只影响导航显示）；
   - 排序按注册表 `sortOrder`；
   - `categoryList` 调用失败或 API 不可用（如极端降级场景）→ 原样回退 pageConfig 数据，侧边栏行为与第 13 阶段完全一致（护栏，杜绝"分类表坏了导致侧边栏消失"）；
   - 订阅 `onCategoriesChanged` → 300ms 防抖重载（复用 useFavorites 的防抖模式），跨窗口同步改名/隐藏/排序。
3. **自定义分类进入侧边栏子菜单（Codex 已裁决 D1）**：在系统分类之后追加可见（!isHidden）的自定义分类项，点击 `router.push({ name: 'category-detail', params: { categoryId } })`；图标取 `icon`（空则默认 '🗂️'）；排序按注册表 sortOrder。overlay 失败回退时自定义项整体不渲染（系统项回退 pageConfig），保证侧边栏永不因分类数据异常而不可用。

### 1.3 分类中心页（`src/pages/CategoryCenterView.vue`）

- 数据源：`categoryList`（含隐藏项、含 version）+ 新 IPC `category-resource-counts`（§6.2，一次调用拿全部计数，禁 N+1）。
- 布局：两个分区的卡片网格——"系统分类"（10 个，按 sortOrder）与"自定义分类"（按 sortOrder；空时显示空状态 + "新建分类" CTA）。隐藏分类不单独分区，原位显示并加"已隐藏"徽标（更利于恢复操作的可发现性）。
- 每张卡片显示：icon（空回退 '🗂️'）、displayName、description（单行截断 + title 提示）、颜色（**左侧 4px 色条 + 色点**，颜色不用于文字着色，规避对比度问题；color 为空不渲染色条）、资源数量（§2.5 语义）、隐藏徽标、kind 徽标（系统/自定义）。
- 卡片操作（按钮组，非仅右键，保证键盘可达）：编辑（打开 CategoryEditDialog）、上移/下移（reorder）、隐藏/取消隐藏（categoryUpdate isHidden）、系统分类专属"恢复默认"（categoryResetSystem，二次确认）、自定义分类专属"删除"（CategoryDeleteConfirmDialog）。卡片主体点击 = 进入分类资源列表（系统→`{name: id}`，自定义→`category-detail`）。
- 顶部工具条：新建分类按钮、"显示隐藏分类"开关（默认开，关掉后隐藏项从列表暂时过滤——纯视图开关，不写库）。
- 排序交互（**Codex 已裁决 D2：上移/下移按钮**）：键盘可达、无新依赖、天然一次一步；每次点击构造全集 `orderedIds`（当前列表顺序交换相邻两项）+ `expectedVersions`（当前列表各行 version）调 `categoryReorder`；VERSION_CONFLICT → §3.4 统一处理。不做拖拽。

### 1.4 隐藏与恢复

- 隐藏：卡片"隐藏"按钮 → `categoryUpdate({ categoryId, expectedVersion, updates: { isHidden: true } })`。隐藏系统分类 → 侧边栏子菜单即时消失（overlay 订阅广播）；隐藏自定义分类 → 侧边栏（若 D1 采纳）与分类中心默认视图同步。
- 恢复：分类中心始终能看到隐藏项（徽标 + "取消隐藏"按钮）→ `isHidden: false`。分类中心自身是固定路由，不受隐藏影响，**不存在"全部隐藏后无处恢复"的死角**。
- 与 pageConfig 的 isHidden 关系：本阶段注册表是显示层唯一权威；`configs/pages` 的 isHidden 只在 overlay 失败回退时生效。不写回 configs JSON（S1/S2 一次性导入语义不破坏）。

### 1.5 稳定 ID 与旧路由（明确保证）

- 系统分类：id=pageId=路由 name=页面索引表派生名，全部不变；重命名/图标/颜色/描述/排序/隐藏均为 `categories` 表显示元数据操作。
- 自定义分类：id=`custom-<epoch>-<hex8>`，仅作为 `category-detail` 的路由参数与 IPC 入参；前端新增 `src/utils/categoryRoute.ts` 提供 `isSystemCategoryId` / `isCustomCategoryIdShape`（正则与 10 个系统 ID 的前端镜像，仅用于路由分流与显示分区，**不做安全依据**——安全闸永远在主进程 validateCategoryId）。镜像常量以注释标注"与 electron/database/category-ids.js 保持一致"，并有测试用同一组夹具字符串同时喂前后端校验器断言行为一致（§8 T-U1），防止两侧漂移。

---

## 2. 分类资源列表（跨类型加载，零 N+1）

### 2.1 两条资源路径的统一呈现

| 分类种类 | 数据路径 | 页面 |
| --- | --- | --- |
| 系统分类 | 点击直接导航到既有页面路由（`{name: pageId}`），由 GRV 走 `sqliteGetPageData` 既有链路 | 既有 10 个资源页，零改动 |
| 自定义分类 | `/category/:categoryId` → 新 IPC `category-members-hydrate`（keyset 分页 + 服务端水合）→ 前端 `resourceTypeRegistry` 白名单实例化 → MediaCard 网格 | 新 CategoryResourceView |

系统分类**不**走 members 链路（成员未物化），自定义分类**不**走页面索引链路——两条链路各自复用既有已验收实现，不出现第三套加载逻辑。

### 2.2 新 IPC `category-members-hydrate`（解决"只有引用、没有卡片数据"）

`category-members-list` 保持原样（第 17 阶段等消费方仍需要轻量引用版）。新增水合版，输入输出：

```
channel: 'category-members-hydrate'   （preload: categoryMembersHydrate）
输入 = CategoryMembersListInput 原样：{ categoryId, types?, limit?(1–500, 默认200), cursor? }
输出 = { ok, data?: {
  items: Array<{ resourceType, resourceId, addedAt, jsonData: object }>,
  total,          // types 过滤后原始成员行数（孤儿过滤前，与 members-list 同语义）
  nextCursor,     // 与 members-list 同一 keyset 游标语义（base64 {t,i}），null=完
  skippedOrphans, // 本页被过滤行数（资源缺失/JSON 损坏/身份不一致）
  limit }, code?, message? }
```

Repository 实现 `listMembersHydrated(input)`（`category-repository.js` 内新函数，复用既有私有件）：

1. 入参校验、cursor 解码、types 归一、`total` 统计、keyset 页查询（`LIMIT ?+1` 判定 nextCursor）——**逐字复用 `listMembers` 的既有代码路径**（抽出共享内部函数 `scanMembersPage(db, input)`，`listMembers` 与 `listMembersHydrated` 共同调用，避免两份分页实现漂移）。
2. 水合（替代原"SELECT 1 存在性探测"）：对本页行按 `identityToTableName(resourceType)` 分组，**每表一条参数化批量查询** `SELECT id, jsonData FROM "<白名单表字面量>" WHERE id IN (?…?)`（每页 ≤500 个占位符，低于 SQLite 999 限制；表名只能来自 `RESOURCE_TYPE_TO_TABLE` 白名单，categoryId/别名/页面 id 均无法到达表名位置）。
3. 逐行身份终验（audio/audioFolder、videoFolder/animation 共表正确性的关键）：`JSON.parse(jsonData)` 失败或非对象 → 孤儿；`jsonData.resourceType`（缺失时 `TABLE_LEGACY_DEFAULT_TYPE[表]`）经 `canonicalResourceIdentity` 归一后必须 === 成员行 `resourceType`，不符 → 孤儿。与 `assertMemberResolvable` / favorites `setFavorite` 步骤 6–9 同构：audio 表里的 audioFolder 行绝不会以 audio 身份出现在 audio 过滤结果里，反之亦然。
4. 孤儿（含身份不符）只计入 `skippedOrphans` 并跳过，**游标仍按原始行推进**（继承 13 阶段裁决 D3：无死循环、并发增删不重复）。
5. 错误处理：`mapError` 既有脱敏路径；无新错误码（PUBLIC_ERROR_CODES 不变）。连接生命周期与既有函数一致（acquireDb → finally close；只读操作不开写事务）。

### 2.3 前端加载策略（禁一次性无上限加载；**Codex 已裁决 D3：keyset 200/批 + load-more**）

- `useCategoryMembers(categoryId)` composable：首次 `categoryMembersHydrate({ categoryId, limit: 200 })`；水合成功行 push 入 `rawItems`；`nextCursor` 非 null 时页面底部显示"加载更多（已加载 x / 共 total）"按钮，点击取下一页**追加**；累计 `skippedOrphans`。
- 网格展示复用 FavoritesView 的成熟形态：`MediaCard` + 前端显示分页（40/页）+ 类型 chip 过滤（对已加载集合；types 参数留给"进入时按类型直达"的未来用法，本阶段 UI 不下发 types）。
- 前端水合：逐行经 `hydrateMemberRow`——与 `useFavorites.hydrateRow` 同构（`jsonData.resourceType` 合法优先；缺失时按成员行规范身份经白名单回退映射选择模型类；身份不一致/未知类型拒绝该行并 console.warn，**绝不降级成 Other**）。audioFolder/videoFolder 行有真实模型类（audio 页/番剧页的实际资源类），按 `mediaCardTypeForResource` 得 'audio'/'anime' 卡片型。前端拒绝的行计入 `skippedInvalidRows` 一并外显。
- Favorites 同款"一次全量 ≤2000 截断"方案已被 Codex 裁决否决：任务明令"禁止一次性无上限加载"，而 members 可超 2000；hydrate IPC 天生分页。

### 2.4 排序语义（诚实声明边界）

keyset 游标绑定主键序 `(resourceType, resourceId)`——服务端排序即"按类型分组、组内按 id"。本阶段：

- 默认展示顺序 = 服务端 keyset 序（类型分组天然成立，符合"跨类型列表"的浏览直觉）；
- 前端提供名称 ↑↓ / 加入时间 ↓ 排序选项，**仅作用于已加载集合**；当 `nextCursor != null` 时排序控件旁显示非阻断提示"排序仅覆盖已加载的 x 项"（i18n）。
- 不为 addedAt 全局排序新增索引/新游标设计（那是对 13 阶段分页契约的破坏性扩展，收益不匹配；记录在 §9 不做事项）。

### 2.5 资源数量语义（与计数 IPC 对齐，§6.2）

- 自定义分类计数 = `category_members` 原始行数（孤儿过滤前）——与 `total` 同语义，卡片 tooltip 注明"含可能已失效的条目"；分类资源页内用"共 total（其中 y 项已失效被跳过）"精确外显（累计 skippedOrphans + 前端 skippedInvalidRows）。
- 系统分类计数（**Codex 已裁决 D7**）= 对应 `<pageId>_page` 索引表**原始行数**（表缺失=0），卡片计数附 tooltip（i18n）明示"该数字为页面索引计数，可能包含已失效的索引条目"。两种计数都不做逐资源回查（计数接口必须 O(表数) 而非 O(行数×回查)）。

---

## 3. 分类管理（分类中心内的写操作）

### 3.1 能力矩阵（继承 13 设计 §3.1，UI 层收敛）

| 操作 | 系统分类 | 自定义分类 | UI 呈现 |
| --- | --- | --- | --- |
| 改名/图标/颜色/描述 | ✅ | ✅ | CategoryEditDialog |
| 排序 | ✅ | ✅ | 上移/下移（全集 reorder） |
| 隐藏/恢复 | ✅ | ✅ | 卡片按钮 |
| 恢复默认 | ✅（confirm 后 categoryResetSystem） | ❌ 按钮不渲染 | 卡片按钮 |
| 创建 | ❌ 无入口 | ✅ | 顶部"新建分类" |
| 删除 | ❌ **按钮不渲染**（服务端 SYSTEM_CATEGORY_UNDELETABLE 双保险） | ✅ | 二次确认对话框 |
| 改 id/kind | ❌ 无任何入口（服务端 INVALID_INPUT 兜底） | ❌ | — |
| allowedResourceTypes | ❌ 编辑框中只读展示 | ✅ 复选框组（**服务端硬约束**，收窄冲突拒绝，见 §3.5） | CategoryEditDialog |

### 3.2 CategoryEditDialog（创建/编辑合一）

- 字段：displayName（必填，实时按 **Unicode code point** 计数 `Array.from(v).length`，1–50，超限/控制字符即时前端提示）；icon（emoji/短文本 ≤16 cp，空=默认图标）；color（预设色板 + `#RRGGBB` 手输校验 + "无颜色"）；description（≤500 cp 多行）；allowedResourceTypes（仅自定义可编辑：11 个身份复选框，label 用 `resourceTypes.json` 既有文案 + audioFolder/videoFolder 补充键；全不选=空数组=不限类型，UI 明示该语义；提交后为**服务端硬约束**，收窄冲突协议见 §3.5）。
- 前端校验只是**体验层镜像**（即时反馈），提交后以主进程校验为准；`CATEGORY_NAME_TAKEN` → displayName 字段内联错误"名称已被占用"；`INVALID_INPUT`/`INVALID_RESOURCE_TYPE` → 表单顶部错误条。所有 13 个错误码在 `categories.json` 有对应文案（§7.3 错误码→i18n 映射表），未知码回退 `DATABASE_ERROR` 文案——**不出现裸 key、不回显用户输入**。
- 恶意输入：前端不做任何 SQL/路径拼接（输入只进 IPC 参数）；`x"; DROP TABLE games;--`、超长、控制字符依赖主进程既有拒绝（13 阶段 T4 已覆盖），本阶段补 UI 层测试：此类输入提交 → 对话框显示 INVALID_INPUT 文案且不崩溃（§8 T-C4）。

### 3.3 删除（二次确认，只删关系）

CategoryDeleteConfirmDialog：

1. 第一步信息展示：分类名、成员数（计数 IPC 值）、加粗说明文案（i18n）："删除分类只会解除 N 条分类关系；**不会删除任何资源记录，更不会删除磁盘上的任何文件**"。
2. 第二步显式确认：勾选"我已了解"复选框后"确认删除"按钮才可用（防误触的实质二次确认）；确认 → `categoryDelete({ categoryId, expectedVersion })`。
3. 成功 → toast 显示 `removedMembers` 计数；列表经广播自动刷新；若当前正位于该分类的 `category-detail` 页 → 自动退回分类中心（订阅广播的 delete 分支）。
4. 前端**不存在任何调用资源删除/文件删除 API 的代码路径**（测试对 `window.electronAPI` 全量 spy 断言只调了 categoryDelete，§8 T-C6）。

### 3.4 乐观并发与 VERSION_CONFLICT 的统一 UI 协议

所有写操作（update/reorder/reset/delete）携带列表当前持有的 `version`：

- 收到 `VERSION_CONFLICT` → toast 固定文案（"分类已被其他窗口修改，已为你刷新最新数据"）→ 立即整表 `categoryList` 重载；
- 若冲突发生在编辑对话框提交：对话框**不关闭、保留用户已填内容**，仅把内部 `expectedVersion` 替换为重载后的最新值并显示内联警告条，用户可直接重试提交（不丢输入）；
- 若冲突发生在删除确认框：关闭确认框（成员数/版本已变，需要用户重新发起）；
- reorder 冲突：重载后顺序以库内为准，用户重新点击。

### 3.5 allowedResourceTypes 服务端硬约束（**Codex 已裁决**，取代 v1 的"仅展示约定"）

裁决语义：`[]` = 不限类型；非空数组 = 只允许列表内**规范身份**（`canonicalResourceIdentity` 归一后比对）。**Repository 是唯一安全权威，前端提示/禁用不能替代服务端校验。**

1. **成员写入校验（addMembers 与新 membersApply 共用）**：写事务内读取目标分类真实 `allowedResourceTypes` 并经**严格解析器**（下述第 1a 条，v3 修订：**fail-closed，绝不降级为不限**）得到允许集；每个成员的 resourceType 经 `canonicalResourceIdentity` 归一后，若允许集非空且不含该身份 → 抛 `bizError('RESOURCE_TYPE_NOT_ALLOWED')`，**整批（apply 场景为全部分类）回滚**。别名天然归一：allowed 含 `videoFolder` 时，成员传 `animation` 允许；allowed 含 `audio` 不含 `audioFolder` 时，audioFolder 行拒绝（共表不共身份）。校验发生在既有 `assertMemberResolvable` 身份一致性终验**之后**（先证明"资源真实身份=请求身份"，再比对允许集，杜绝伪造身份绕过）。

   **1a. 严格内部解析器 `parseAllowedResourceTypesStrict(raw)`（v3 新增，category-repository.js 内部函数，不对外暴露）**：只接受合法 JSON **数组**；数组长度 ≤11；每项必须为 string 且可经 `canonicalResourceIdentity` 归一到 11 个合法身份（并通过 `identityToTableName` 白名单）；返回值为**规范身份数组**（重复项按既有 normalizeAllowedResourceTypes 规则去重保序）；**只有合法的 `[]` 才表示不限类型**。JSON 损坏、非数组（对象/字符串/null/数字）、非法元素、未知身份或超限 → 抛**内部数据库异常**（无 bizCode），经既有 `mapError` 对外折叠为 `DATABASE_ERROR` 固定文案；此时 addMembers/applyMembers **不得写入任何成员**（事务回滚）；日志仅含固定操作标签与 `DATABASE_ERROR`（沿用 13 修复轮脱敏纪律），**绝不输出原始 JSON、路径、SQL 或驱动消息**。安全判定**必须**使用本解析器，**禁止复用 `rowToRecord` 的显示层容错结果**（rowToRecord 的"损坏→空数组"仅服务于列表展示，保持不变，两者职责分离：展示容错、安全 fail-closed）。
2. **新公开错误码 `RESOURCE_TYPE_NOT_ALLOWED`**：加入 `PUBLIC_ERROR_CODES` 与 `PUBLIC_MESSAGES`（固定脱敏文案："该分类不允许此资源类型"），同步 `src/types/category.ts` 的 `CategoryErrorCode` 联合、global.d.ts 注释、四语言 `categories.json` 的 `errors.*` 映射。IPC 伪造（直接 invoke 构造非法组合）同样被 Repository 拒绝——handler 不做该业务判断，权威在库端，13 阶段分层不变。
3. **categoryUpdate 收窄冲突**：更新自定义分类 `allowedResourceTypes` 时，在**同一 IMMEDIATE update 事务内**（SELECT 分类行与版本校验之后、UPDATE 之前）执行 `SELECT DISTINCT resourceType FROM category_members WHERE categoryId = ?`；若新集合非空且存在成员身份 ∉ 新集合 → 抛新公开错误码 `CATEGORY_MEMBERS_TYPE_CONFLICT`（固定文案："分类中存在与新类型限制冲突的成员，请先移出后再修改"），整体回滚。空数组=不限，恒通过；放宽（超集）恒通过。**禁止静默删除现有成员关系**——事务内检查天然消灭 check-then-act 竞态（写锁内成员集不可能被并发修改）。（v3 补充）收窄检查的比对基准是**本次已通过 normalizeAllowedResourceTypes 校验的新输入**，与旧存储值无关；旧存储的 allowedResourceTypes 是否损坏不影响本检查，**禁止因旧存储损坏而把限制解释为不限**。
4. **UI 配合（不替代服务端）**：CategoryEditDialog 收到 `CATEGORY_MEMBERS_TYPE_CONFLICT` → 对话框不关闭、内联提示"请先移出不兼容成员"；CategoryPickerDialog 对明显不兼容的分类行禁用勾选并显示原因徽标（"仅允许：游戏、软件"），判断依据 = 本次待操作成员的原始类型经**前端展示层**归一预估——但提交后服务端仍复验（前端 audioFolder 等边界判断不可靠时宁可放行到服务端拒绝，不做静默隐藏）。

---

## 4. 资源加入 / 移出分类

### 4.1 入口

1. **单资源右键菜单**（GRV 非多选分支 `dynamicItems`）：追加一项 `{ key: 'manageCategories', icon: '🗃️', label: t('categories.contextMenu.manage') }` → 打开 CategoryPickerDialog（单资源模式）。用对话框而非 `fun-context-menu` 二级菜单：分类数量不定、需要勾选态/新建入口/键盘可达，菜单不承载；也回避 fun-context-menu 子菜单能力差异。
2. **多选工具栏/多选右键菜单**（GRV `handleContextMenu` 多选分支与 `contextMenuItems` computed 两处同步）：追加"批量加入分类""批量移出分类"两项 → CategoryPickerDialog（批量模式 add / remove）。新增项 label 走 i18n（既有三项的硬编码中文维持原状，不在本阶段顺手重构——避免无关 diff；记录在 §9）。

### 4.2 CategoryPickerDialog 行为（v2 重设计：**一次 `categoryMembersApply` 原子提交，禁止循环调用 add/remove**）

v1 的"每个分类一次 categoryMembersAdd/Remove"会产生**部分成功**（第 2 个分类失败时第 1 个已提交，无法回滚），不满足批量原子性——已废弃。v2 全部走 §6.2 的跨分类原子接口：

- 列出全部**自定义**分类（含隐藏项，隐藏项带徽标；系统分类绝不出现——服务端 CUSTOM_ONLY_OPERATION 双保险）+ 顶部"新建分类"快捷入口（内嵌打开 CategoryEditDialog，创建成功后自动勾选）；与本次成员类型明显不兼容的分类行按 §3.5(4) 禁用并注明原因。
- **单资源模式**：打开时调 `categoriesForResource` 预勾选当前归属；确定 → 计算 diff → **一次** `categoryMembersApply({ members: [ref], addCategoryIds: 新勾, removeCategoryIds: 取消勾 })` 提交全部增删——要么全部生效要么全不生效，不再有逐分类循环。
- **批量 add 模式**：不预勾选（N 个资源归属不一致，语义为"把选中项加入勾选分类"）；确定 → 一次 `categoryMembersApply({ members, addCategoryIds: 勾选集, removeCategoryIds: [] })`。**批量 remove 模式**同构（addCategoryIds 空、removeCategoryIds=勾选集）。
- **500 上限（Codex 已裁决 D5：硬上限，不自动拆分）**：members >500 时确定按钮禁用并提示"单次最多 500 项，请分批操作"；**不得自动分块为多个事务**（部分成功不可回滚，破坏原子语义）。服务端同限双保险。
- **失败语义**：任一分类不存在/非自定义/类型不允许（RESOURCE_TYPE_NOT_ALLOWED）、**含 add 时**任一资源不存在/身份不符 → **全部分类全部成员零写入**（单事务回滚），UI 显示错误码文案并保持勾选状态供用户重试。
- **移除语义（v3 修订）**：**纯 remove**（addCategoryIds 为空）不要求底层资源仍存在、不解析资源 jsonData——单资源 Picker 里取消勾选一个"资源已被删除/已损坏"的残留关系同样能成功清理（与既有 removeMembers 的宽松删除语义一致）；含 add 的混合提交则按上一条全量终验。
- **反馈**：成功 toast 用返回的总体计数汇总（"加入 x 项（y 项已在分类中）· 移出 z 项（w 项本就不在）"）；`byCategory` 分组结果用于对话框关闭前的逐分类明细（可折叠列表）——重复关系 duplicateCount / 缺失关系 missingCount **不是失败**。
- 兼容性：`categoryMembersAdd`/`categoryMembersRemove` 保留（13 阶段契约与既有测试不动），但**新 UI 一律不循环调用它们**；测试对 Picker 的 electronAPI spy 断言 add/remove 零调用（§8 T-V4）。

### 4.3 成员引用契约（跨页面/跨类型的 ResourceReference 边界）

- 新工具 `src/utils/categoryMemberRef.ts`：`categoryMemberRefFromItem(item): { resourceType: string; resourceId: string } | null`。
  - **resourceId 严格校验（v2 修正）**：取 `item.id?.value ?? item.id` 的**原始值**，`typeof !== 'string'` 一律返回 null——**禁止 `String(...)` 强转**（null/undefined/数字/对象强转会产出 `"null"`/`"undefined"`/`"123"`/`"[object Object]"` 污染成员表）；随后 `trim()`，空串或长度 >256 → null。失败项从批量集合剔除并计入"已跳过 x 项（无有效 ID）"提示（i18n）。边界测试见 §8 T-U1。
  - resourceType 取**模型自身原始值** `BaseResources.extractPrimitiveValue(item.resourceType?.value ?? item.resourceType)`（'game' / 'movie' / 'animation' / 'audioFolder' / 'single-image' …），非 string 或空则按当前页面类型映射表（Game→'game'、Anime→'animation'、Audio→'audio' 等，与 GRV 既有 `resourceTypeToPageIdMap` 同源方向）兜底；两者皆无 → null 同上剔除计数。
- **明确不用** `getResourceReferenceFromItem`/`normalizeResourceType`（§0.8：其白名单无 audioFolder，会把 audio 页的 audioFolder 行折叠丢失）。归一职责完全在主进程 `canonicalResourceIdentity`（audio/audioFolder 共表、videoFolder/animation 别名在库端做身份一致性校验，13 阶段 T5 已验证）。
- GRV 多选 `selectedItems` 只存 id 集合——构造 members 时从 `items.value`（含展开文件夹子资源 `expandedChildren`）按 id 反查实例再取引用；反查不到的 id（翻页丢失等）剔除并提示。**跨页面选择不存在**（多选状态是单页面内的），契约无需跨页聚合；分类资源页（CategoryResourceView）本阶段**不提供**多选移出（成员行自带右键"从此分类移出"单项操作即可，批量移出走资源页多选），避免第三处多选实现。

### 4.4 同步刷新

- `categoryMembersApply` 成功后**恰好广播一次** `categories-changed({ changeType:'members' })`（跨多分类，payload 省略 categoryId——类型定义中 categoryId 本为可选）；既有单分类 add/remove 通道维持"带 categoryId 广播一次"不变。订阅方协议：CategoryResourceView 对 `changeType==='members'` 且（payload 无 categoryId 或 categoryId 命中自身）→ 防抖重载；分类中心刷新计数；侧边栏 overlay 忽略 members；打开中的 CategoryPickerDialog 重拉 categoriesForResource 刷新勾选态。
- 资源页卡片本阶段不显示分类徽标（§9 不做），故资源页无需因 members 广播重载。

---

## 5. Tag 跳转契约（第 17 阶段可复用；本阶段仅占位）

### 5.1 契约模块 `src/utils/tagQueryRoute.ts`（唯一事实来源，17 阶段直接复用）

```ts
// 路由契约：{ name: 'search', query: { tags: string | string[], tagMode?: 'all' | 'any' } }
buildTagSearchLocation(tags: string[]): RouteLocationRaw
  // NFC 规范化 + trim + 去空 + 去控制字符项 + 去重 + 上限 10 个 + 单个 ≤100 cp；
  // 超限截断；全部非法 → 返回 { name: 'search' }（无 query）
parseTagQuery(query: LocationQuery): { tags: string[]; invalid: boolean }
  // 接受 string 与 string[]（vue-router 重复参数天然成 array）；
  // 逐项同上清洗；数组元素含 null/非字符串 → 跳过该项并置 invalid=true；
  // 清洗后为空且原始存在 tags 键 → invalid=true（供 UI 显示"参数无效"而非静默）
```

- **Unicode 编码**：push 时把原始字符串放入 query 对象，编码/解码完全交给 vue-router（hash 模式 URL 自动 `encodeURIComponent`）；契约禁止手工预编码（防双重编码）。测试覆盖中文/emoji/组合字往返（§8 T-T1）。
- **多 Tag 未来扩展**：重复 query 参数 `?tags=a&tags=b`（vue-router 数组语义）；`tagMode` 保留字段（默认 'all'=AND），本阶段 build 只发单 tag、parse 已支持数组——17 阶段无需改契约只需实现引擎。
- **非法参数**：parse 永不抛错；`invalid=true` 时 SearchView 显示"Tag 参数无效"提示条并展示清洗后可用项（可为零项）。

### 5.2 本阶段占位实现（不复制、不提前实现搜索引擎）

- **触发点（Codex 已裁决 D6：DetailPanel 与 MediaCard 的标签均可点击）**：
  - `DetailPanel` 标签区的 `fun-tag` 包一层可点击（role="button"、tabindex=0、Enter/Space 触发、aria-label="按标签 X 查询"）→ `emit('tag-click', tag)`。
  - `MediaCard` 标签区（`displayTags` 渲染处）同样包可点击层并 `emit('tag-click', tag)`；**点击处理必须 `@click.stop.prevent`、键盘处理必须 `event.stopPropagation()+preventDefault()`**——绝不冒泡到卡片根元素触发 `showDetail`（专项测试：点击/Enter/Space 触发 tag-click 恰一次且详情不打开，§8 T-V9）。可点击性经新 prop `tagsClickable`（默认 false）开启：GRV 与 CategoryResourceView 传 true；FavoritesView 等其他消费方不传，行为零变化（伪装模式 disguiseTags 下展示的是伪装文本，点击仍携带**原始 tag**——契约按真实数据）。
  - 两处 `tag-click` 统一由所在页面处理器执行 `router.push(buildTagSearchLocation([tag]))`。
- **落点**：`SearchView` 挂载与 route.query watcher 中 `parseTagQuery`；有 tag → 顶部渲染只读 chip 行"标签查询：#tag"+ 非阻断提示条"标签组合查询将在后续版本提供，当前展示的是入口占位"（i18n ×4）；**不过滤结果、不把 tag 塞进关键字框、不新建任何搜索逻辑**（现有名称关键字引擎零改动）。清空按钮 → `router.replace` 移除 tags/tagMode 参数。
- 这满足任务"兼容占位路由但不得复制一套搜索逻辑"的字面与意图：契约（路由形状+编解码+清洗规则）固化并被测试锁定，引擎留白。

---

## 6. IPC 与类型

### 6.1 既有 11 IPC / 12 preload API 是否足够——结论：不够，缺两个只读通道 + 一个跨分类原子写通道

逐需求核对：分类 CRUD/排序/隐藏/恢复/删除/归属查询/广播 → 既有 API 覆盖；**缺口一**：分类中心计数若逐分类调 members-list 取 total 即 N+1（10 系统 + N 自定义 × 每个一次 IPC），且系统分类根本没有 members 数据；**缺口二**：分类资源列表若先 members-list 再逐条取资源即 N+1，若前端逐表批量查又不存在"按 id 批量取资源"的通用 IPC（`getResourcesByIds` 未暴露，且暴露通用版会开"任意表批量读"的新面，白名单收口更差）；**缺口三（v2）**：Picker 的"一批资源 × 多个分类"若循环调用单分类 add/remove 必然产生部分成功，批量原子性只能由**单事务跨分类写通道**保证。故新增 2 个只读通道 + 1 个写通道（共 3 个，IPC 11→14），全部沿用 13 阶段安全模式（sender 主帧校验 → 入参校验 → repository → 脱敏封套）。

### 6.2 新通道规格

| 通道 | 入参 | 成功 data | 错误码 | 说明 |
| --- | --- | --- | --- | --- |
| `category-resource-counts` | `{}` 或省略 | `{ counts: Record<categoryId, number> }`（键=全部 categories.id） | DATABASE_BUSY / DATABASE_ERROR | 单连接单调用：自定义 = `SELECT categoryId, COUNT(*) FROM category_members GROUP BY categoryId`；系统 = 逐个 pageId 经 `legacyPageIdToPageTableName`（category-ids.js 既有安全派生，10 个字面 ID 全通过）+ `sqlite_master` 参数化存在性确认 + `SELECT COUNT(*)`；表缺失=0。无任何输入派生表名路径 |
| `category-members-hydrate` | `{ categoryId, types?, limit?, cursor? }`（=CategoryMembersListInput） | `{ items:[{resourceType,resourceId,addedAt,jsonData}], total, nextCursor, skippedOrphans, limit }` | INVALID_INPUT / CATEGORY_NOT_FOUND / INVALID_RESOURCE_TYPE / DATABASE_BUSY / DATABASE_ERROR | §2.2 全文；分页/游标/total/孤儿语义与 members-list 逐字一致（共享内部扫描函数）；每页每表一次参数化 IN 批查；身份终验同 assertMemberResolvable |
| `category-members-apply`（**写**） | 见下方专节 | 见下方专节 | INVALID_INPUT / CATEGORY_NOT_FOUND / CUSTOM_ONLY_OPERATION / INVALID_RESOURCE_TYPE / RESOURCE_NOT_FOUND / RESOURCE_TYPE_MISMATCH / **RESOURCE_TYPE_NOT_ALLOWED** / DATABASE_BUSY / DATABASE_ERROR | 跨分类原子成员操作（v2 核心新增） |

**`category-members-apply` 规格（Repository：`applyMembers(input)`）**

```
输入：{
  members: Array<{ resourceType: string; resourceId: string }>,  // 形状校验同 validateMembersShape，1–500
  addCategoryIds: string[],      // 每个先过 validateCategoryId
  removeCategoryIds: string[]
}
输出 data：{
  addedCount, duplicateCount, removedCount, missingCount,        // 总体计数
  byCategory: Record<categoryId, {
    op: 'add' | 'remove',
    added?: number, duplicates?: number, removed?: number, missing?: number
  }>
}
```

1. **入参规则（不触库层）**：members 走既有 `validateMembersShape`（1–500）；addCategoryIds/removeCategoryIds 必须为字符串数组、逐个 `validateCategoryId`、**各自去重后使用**（含重复 id 的入参直接 INVALID_INPUT，防"重复即歧义"）；**二者交集必须为空**（重叠 → INVALID_INPUT）；`addCategoryIds.length + removeCategoryIds.length` 合计 1–32（0=空操作拒绝 INVALID_INPUT；上限 32 与 members-list 的 types 上限同量级，防滥用）。
2. **单连接单 IMMEDIATE 事务**：`acquireDb()` 一次；事务内顺序——
   (a) 对全部目标分类 `requireCustomCategory`（不存在 → CATEGORY_NOT_FOUND；系统 → CUSTOM_ONLY_OPERATION）；对每个 **addCategoryId** 额外经 `parseAllowedResourceTypesStrict`（§3.5(1a)）取允许集（损坏 → 内部异常 → DATABASE_ERROR 整体回滚）；
   (b) **成员基础校验（所有操作一律执行，不触资源表）**：resourceId 为合法非空字符串且 ≤256（validateMembersShape 既有规则）；resourceType 可经 `canonicalResourceIdentity` 归一且 `identityToTableName` 命中白名单（否则 INVALID_INPUT / INVALID_RESOURCE_TYPE）；归一结果缓存复用于后续全部 add/remove；
   (c) **资源终验（v3 修订：仅当 addCategoryIds 非空）**：对每个成员执行一次 `assertMemberResolvable`（存在性 + JSON 可解析 + audio/audioFolder、videoFolder/animation 身份一致性）；资源不存在、jsonData 损坏、身份不一致 → 整个 apply 事务回滚（RESOURCE_NOT_FOUND / RESOURCE_TYPE_MISMATCH）；通过后的规范身份复用于全部 add/remove。**纯 remove（addCategoryIds 为空）完全跳过本步**：不查询资源表、不要求资源存在、不解析 jsonData——直接用 (b) 已归一身份删除关系，从而允许清理孤儿成员与损坏资源的残留关系（与既有 removeMembers 语义一致）；
   (d) 对每个 addCategoryId：先按 §3.5(1) 比对允许集（不允许 → RESOURCE_TYPE_NOT_ALLOWED），再 `INSERT OR IGNORE`（changes=1 → added，否则 duplicate）；
   (e) 对每个 removeCategoryId：参数化 DELETE（changes=1 → removed，否则 missing）。
   **资源表查询次数上限（可测量承诺）**：纯 remove = **0 次/成员**；含 add = **最多 1 次/成员**（assertMemberResolvable 一次，结果复用），均不随分类数放大。
3. **原子性**：步骤中**任意**异常（任一分类不存在/非自定义/允许集损坏、含 add 时任一资源终验失败、任一允许集不允许）→ 整个事务回滚——**所有分类的全部增删零写入**（混合提交失败时 remove 目标关系原样保留）；重复关系/缺失关系只计数，**不是失败**。
4. **单次广播**：事务提交成功后 handler 恰好广播一次 `categories-changed({ changeType: 'members' })`（§4.4）；失败不广播。
5. **兼容**：`addMembers`/`removeMembers`/既有通道全部保留且行为不变（addMembers 额外接入 §3.5 硬约束校验——这是裁决二的要求，属服务端语义收紧，配套测试更新）；新 UI 仅调 apply。

- handler 前置校验：hydrate/apply 通道 `isPlainObject(input)`；apply 的每个 categoryId 过 `validateCategoryId`（'test-game'/'games_page'/含引号 → INVALID_INPUT 不触库，与 13 阶段 T19 同口径）；counts 通道仅 sender 校验（无输入）。全部通道 validateSenderFrame。
- 写通道 = 既有 6 个 + apply；读通道不广播。

### 6.3 preload / global.d.ts / types 同步（三处逐字一致）

- `electron/preload.js` 与 `public/preload.js` 的 category 区块各追加（两份逐字相同）：

```js
categoryResourceCounts: () => ipcRenderer.invoke('category-resource-counts'),
categoryMembersHydrate: (input) => ipcRenderer.invoke('category-members-hydrate', input),
categoryMembersApply: (input) => ipcRenderer.invoke('category-members-apply', input),
```

- `src/types/category.ts` 追加：`CategoryCountsResult { counts: Record<string, number> }`；`CategoryHydratedMemberItem extends CategoryMemberItem { jsonData: Record<string, unknown> }`；`CategoryMembersHydrateResult`（items 换水合类型，其余字段同 CategoryMembersListResult）；`CategoryMembersApplyInput` / `CategoryMembersApplyResult`（§6.2 规格）；`CategoryErrorCode` 联合追加 `RESOURCE_TYPE_NOT_ALLOWED` 与 `CATEGORY_MEMBERS_TYPE_CONFLICT`。
- `src/global.d.ts` electronAPI 追加：

```ts
categoryResourceCounts: () => Promise<CategoryEnvelope<CategoryCountsResult>>
categoryMembersHydrate: (input: CategoryMembersListInput) => Promise<CategoryEnvelope<CategoryMembersHydrateResult>>
categoryMembersApply: (input: CategoryMembersApplyInput) => Promise<CategoryEnvelope<CategoryMembersApplyResult>>
```

- **总数变化**：IPC 通道 11→14；preload API 12→15（14 invoke + onCategoriesChanged）；`PUBLIC_ERROR_CODES` 13→15（+RESOURCE_TYPE_NOT_ALLOWED、+CATEGORY_MEMBERS_TYPE_CONFLICT，均含固定脱敏中文文案）。`preload-contract.spec.ts` 的通道断言与"双 preload API 名称集合一致"断言同步扩展到 15。

---

## 7. UI 与国际化

### 7.1 组件与模块结构（新增）

| 文件 | 职责 |
| --- | --- |
| `src/pages/CategoryCenterView.vue` | 分类中心页：两分区卡片网格、工具条、对话框编排（§1.3/§3） |
| `src/pages/CategoryResourceView.vue` | 自定义分类资源页：参数守卫、水合网格、load-more、排序、失效外显（§2） |
| `src/components/category/CategoryEditDialog.vue` | 创建/编辑对话框（§3.2） |
| `src/components/category/CategoryDeleteConfirmDialog.vue` | 删除二次确认（§3.3） |
| `src/components/category/CategoryPickerDialog.vue` | 单资源/批量 加入/移出 选择器（§4.2） |
| `src/composables/useCategories.ts` | categoryList + counts 加载、`onCategoriesChanged` 订阅（300ms 防抖重载、失败保持现列表 + 非阻断提示、卸载清理 + alive 丢弃晚到结果——逐字沿用 useFavorites 模式）、写操作封装（update/reorder/reset/delete + VERSION_CONFLICT 协议 §3.4） |
| `src/composables/useCategoryMembers.ts` | hydrate 分页累积、前端水合（hydrateMemberRow）、load-more、skipped 计数（§2.3） |
| `src/composables/useCategoryRegistryOverlay.ts` | 侧边栏 overlay 投影 + 失败回退（§1.2） |
| `src/utils/categoryRoute.ts` | 前端 ID 形状镜像 + 路由构造（§1.5） |
| `src/utils/categoryMemberRef.ts` | 成员引用取值（§4.3） |
| `src/utils/tagQueryRoute.ts` | Tag 路由契约（§5.1） |

复用不新造：MediaCard、FunGrid/fun-pagination/fun-empty-state/fun-tag、ContextMenu 经 BaseView 既有链路、notify/toast、i18n。所有对话框统一实现要点：`role="dialog"` + `aria-modal="true"` + `aria-labelledby` 指向标题；打开时焦点移入首个可交互控件、Tab 循环限制在框内（首尾哨兵或 keydown 处理）、ESC 关闭（有未保存改动时先 confirm）、关闭后焦点归还触发按钮；遮罩点击不关闭编辑框（防误丢输入）、可关闭确认框。

### 7.2 可访问性与视觉

- 键盘：分类卡片可聚焦（tabindex=0，Enter 进入、上下文按钮独立聚焦）；上移/下移按钮 `aria-label` 带分类名；隐藏开关用真实 `<button>`；DetailPanel 与 MediaCard 可点 tag 均为 role="button" + Enter/Space，且 MediaCard 内 stop/prevent 不触发卡片详情（§5.2）。
- 颜色对比：分类 color 仅用于装饰性色条/色点（§1.3），文字一律走主题前景色，不存在"用户选浅黄色导致文字不可读"路径；"已隐藏"徽标用主题灰阶 + 文字标签（不只靠颜色传达状态）。
- 空状态：分类中心自定义分区空 → 图标+文案+"新建分类"按钮；分类资源页空且 total=0 → "此分类还没有资源"+ 引导文案（到资源页右键加入）；total>0 但全被过滤 → "共 N 项均已失效"提示与移除入口不做（只读外显）。加载失败态复用 favorites 的"重试"模式。

### 7.3 国际化（四语言零裸 key）

- 新命名空间 `categories.json` ×4（zh-CN/zh-TW/en/ja）+ 每语言 `index.ts` 注册。键面（约 60 键，实施按此清单逐键落地）：`center.*`（标题/分区名/新建/显示隐藏/计数 tooltip/空状态×2）、`card.*`（编辑/上移/下移/隐藏/取消隐藏/恢复默认/删除/已隐藏徽标/系统徽标/自定义徽标）、`edit.*`（两种标题/5 字段 label+placeholder/类型不限说明/校验提示×4）、`delete.*`（标题/正文模板/知情勾选/确认/成功模板）、`picker.*`（三种标题/新建入口/空列表/超限提示/不兼容禁用原因模板/无效 ID 跳过模板/结果汇总模板/逐分类明细模板）、`detail.*`（返回/加载更多模板/已加载模板/失效模板/排序提示/排序选项×3/空态×2/系统计数 tooltip）、`contextMenu.*`（manage/batchAdd/batchRemove/removeFromCategory）、`tag.*`（按标签查询 aria-label 模板）、`errors.*`（**15 个错误码**逐一映射 + fallback，含 RESOURCE_TYPE_NOT_ALLOWED、CATEGORY_MEMBERS_TYPE_CONFLICT）。
- `views.json` ×4 追加 `category-center.name/description`（`category-detail` 标题在页面内自渲染分类名，不进 views）；`search.json` ×4 追加 `tagQuery.title/pending/invalid/clear`。
- 防裸 key 测试（§8 T-I1）：脚本级断言 4 语言 categories.json/views.json/search.json 新增键集合完全一致；组件测试用 en 与 zh-CN 分别挂载并断言渲染文本非 key 原文（vue-i18n missing 告警计数为 0）。
- 既有多选菜单三项硬编码中文与 GRV 各处硬编码 toast 文案：**维持原状**（i18n 化属历史债务，另阶段统一处理，避免无关 diff 扩大回归面；本阶段新增 UI 一律走 i18n）。

---

## 8. 测试设计（全部新增测试列表）

约束继承：数据库测试只用 `:memory:`/临时目录（temp-db.ts / temp-dir.ts + `__setDbFactory`）；**禁止 mock 核心 Repository/composable/组件本体伪造集成**——允许 mock 的边界仅：`window.electronAPI`（渲染进程的天然进程边界）、Electron `ipcRenderer/BrowserWindow`（ipc 测试的既有注入 seam）、NotificationService/PageConfigLoader（既有先例）；组件测试挂载**真实组件 + 真实 composable + 真实 Router/i18n**。每个新 .js 过 `node --check`；新测试不触碰历史 tsc 诊断文件。

| # | 文件（新增/扩展） | 组 | 关键用例 |
| --- | --- | --- | --- |
| T-R1 | `category-counts.spec.ts`（新） | Repository | 自定义分类计数 GROUP BY 正确；系统分类 `_page` 表计数；表缺失=0；孤儿行计入（原始行数语义）；空库全 0；注入抛错 → DATABASE_ERROR 脱敏、日志无路径/SQL；SQLITE_BUSY → DATABASE_BUSY |
| T-R2 | `category-members-hydrate.spec.ts`（新） | Repository | 与 members-list 同游标可互换续页；水合行 jsonData 正确；孤儿（资源缺失/JSON 损坏）跳过且游标推进、skippedOrphans 计数；**audio 表 audioFolder 行按 audio 过滤不出现（反向同理）**；videoFolder 经 animation 身份行正确返回；601 行×limit=200 逐页无丢失无重复；limit/cursor 非法 → INVALID_INPUT；'test-game' → INVALID_INPUT 不触库；单页每表恰一次 IN 查询（prepare 调用 spy 计数，锁死零 N+1） |
| T-R3 | `category-members-apply.spec.ts`（新） | Repository | 一次加入 3 个分类全部成功且计数/byCategory 正确；第 2 个分类不存在 → 全部回滚（第 1 个分类零写入）；第 2 个为系统分类 → CUSTOM_ONLY_OPERATION 全部回滚；第 2 个分类 allowedResourceTypes 不允许该资源 → RESOURCE_TYPE_NOT_ALLOWED 全部回滚；批中**最后一个**资源不存在（含 add）→ 所有分类零写入；同一事务同时 add+remove 原子生效；重复关系→duplicateCount、缺失关系→missingCount 均非失败；audio/audioFolder、videoFolder/animation 一致性沿用 assertMemberResolvable（伪造身份拒绝）；含 add 时每成员恰校验一次（prepare spy，不随分类数放大）；**（v3 移除语义）资源已从资源表删除但 category_members 关系仍在 → 纯 remove 成功清理；jsonData 损坏行 → 纯 remove 成功；同一孤儿成员用于 add → RESOURCE_NOT_FOUND 全回滚；add+remove 混合且资源不存在 → 全部回滚且 remove 目标关系仍保留；prepare/query spy 证明纯 remove 对任何资源表零访问**；SQLITE_BUSY/注入异常 → 脱敏 |
| T-R4 | `category-allowed-types.spec.ts`（新） | Repository | 合法 `[]` 不限：任意白名单身份可入；非空集允许命中身份加入成功；不允许 → RESOURCE_TYPE_NOT_ALLOWED（addMembers 与 applyMembers 双入口）；别名归一（allowed 含 videoFolder、成员传 animation → 成功；allowed 仅 audio、成员 audioFolder → 拒绝）；**（v3 fail-closed）直接向库写入损坏 allowedResourceTypes 后：损坏 JSON → addMembers 返回 DATABASE_ERROR 且零写入；值为对象/字符串/null 非数组 → DATABASE_ERROR；数组含未知身份/非字符串元素/超过 11 项 → DATABASE_ERROR；applyMembers 多目标分类中任一限制字段损坏 → 所有分类全部回滚；console.error spy 断言日志只含固定标签与 DATABASE_ERROR，不含原始损坏 JSON/SQL/路径/驱动消息**；categoryUpdate 收窄且存在冲突成员 → CATEGORY_MEMBERS_TYPE_CONFLICT 回滚、成员关系零删除；收窄至恰好覆盖现有成员 → 成功；放宽/改回空数组 → 成功；旧存储损坏不影响收窄检查（比对基准为新输入）；同事务竞态防线；两个新错误码文案固定且脱敏 |
| T-I1 | `category-i18n-contract.spec.ts`（新） | i18n | 4 语言 categories/views/search 新增键集合一致；en/zh-CN 挂载 CategoryCenterView/PickerDialog 无 missing key（vue-i18n missing handler 计数 0）；errors.* 覆盖全部 15 码 |
| T-P1 | `preload-contract.spec.ts`（扩展） | preload | 两份 preload 各 15 API、3 个新通道名正确、双份名称集合一致 |
| T-X1 | `category-ipc.spec.ts`（扩展） | IPC | 新 3 通道：伪造 sender → UNAUTHORIZED 且 repo 未调用；hydrate/apply 传 'test-game'/'games_page'/'x"y' → INVALID_INPUT 不触库；apply：addCategoryIds 内重复 id / add-remove 重叠 / members 501 条 / 双空分类数组（空操作）→ 全部 INVALID_INPUT 不触库；apply 成功 → `categories-changed` **恰好一次**（webContents.send spy 计数=1，payload `{changeType:'members'}` 无 categoryId）；失败零广播；counts 正常透传；读通道不广播 |
| T-U1 | `category-route-utils.spec.ts`（新） | utils | categoryRoute 前后端镜像一致（同一夹具串喂 validateCategoryId 与前端镜像，结果一致，含 'test-game'/超长/引号）；categoryMemberRefFromItem：模型原始类型直传（audioFolder/animation/single-image）、缺失时页面级兜底；**resourceId 边界**：数字/对象/null/undefined id → null（绝不产出 "123"/"[object Object]"/"null"/"undefined"）、空串与纯空白 → null、257 字符 → null、'  abc  ' → trim 后 'abc'、失败项剔除并计数 |
| T-T1 | `tag-query-route.spec.ts`（新） | utils | build/parse 往返（中文/emoji/NFC 组合字）；数组参数解析；控制字符/空串/超长清洗；>10 截断；全非法 → invalid=true；query 无 tags → 空且 invalid=false |
| T-V1 | `category-center-view.spec.ts`（新） | 组件+composable（真实） | 列表渲染（分区/隐藏徽标/计数/排序）；重命名系统分类成功后 id 不变、卡片即时更新；系统分类无删除按钮且直接调 categoryDelete 被服务端拒（electronAPI stub 返回 SYSTEM_CATEGORY_UNDELETABLE → toast 文案）；隐藏/恢复；上移/下移发出全集 orderedIds+expectedVersions；恢复默认 confirm 流；VERSION_CONFLICT → toast+整表重载+对话框保留输入（§3.4 协议逐条）；broadcast members → 计数防抖重载；卸载清理 |
| T-V2 | `category-edit-dialog.spec.ts`（新） | 组件 | 50/51 code point 边界（含 emoji 代理对）；控制字符即时提示；color 校验；CATEGORY_NAME_TAKEN → 字段内联错误；恶意串提交 → INVALID_INPUT 文案不崩溃；ESC/焦点循环/关闭归还焦点；allowedResourceTypes 系统分类只读 |
| T-V3 | `category-delete-confirm.spec.ts`（新） | 组件 | 未勾选知情确认按钮禁用；确认恰调一次 categoryDelete；**全 API spy 断言未调用任何资源/文件删除通道**；成功 toast 含 removedMembers |
| T-V4 | `category-picker-dialog.spec.ts`（新） | 组件 | 单资源预勾选（categoriesForResource）与 diff → **恰一次 categoryMembersApply**（add+remove 同报文）；批量 add/remove 同样恰一次 apply；**categoryMembersAdd/Remove 零调用**（全 API spy）；members 含 audioFolder 原始类型；>500 禁用+提示且无自动分块；不兼容分类行禁用+原因徽标；无效 ID 项剔除+跳过提示；duplicateCount/missingCount 汇总与 byCategory 明细文案；系统分类不出现在列表；RESOURCE_NOT_FOUND / RESOURCE_TYPE_NOT_ALLOWED 整批失败保持勾选可重试 |
| T-V5 | `category-resource-view.spec.ts`（新） | 组件+composable（真实） | 系统 id 参数 → replace 到既有路由；非法 id → 回分类中心+toast；hydrate 首页渲染 MediaCard、load-more 追加不重复；孤儿/前端拒绝行外显计数；排序仅作用已加载集合且提示条出现；成员广播命中 categoryId → 防抖重载；delete 广播 → 退回分类中心 |
| T-V6 | `category-sidebar-overlay.spec.ts`（新） | 组件（App 侧） | overlay：重命名/图标/排序反映到子菜单；isHidden 项从子菜单消失但 `router.resolve(pageId)` 仍可达；categoryList 失败 → 回退 pageConfig 原样；广播触发防抖刷新；（D1 采纳时）自定义分类项渲染与跳转 |
| T-V7 | `search-view-tag-placeholder.spec.ts`（新） | 组件 | ?tags=中文 挂载显示 chip+占位提示；数组 tags；invalid 参数提示；清除按钮 replace 移除参数；**现有关键字搜索行为零变化**（同一输入前后结果一致断言） |
| T-V8 | `grv-category-menu.spec.ts`（新） | 组件（GRV 浅层真实挂载，沿用 favorites-deep-link-router.spec 的静态 import + mock 边界模式） | 非多选右键含 manageCategories 且打开 Picker（单资源模式带正确引用）；多选右键含批量两项；多选集合经 id 反查构造 members、audio 页 audioFolder 行不丢失 |
| T-V9 | `media-card-tag-click.spec.ts`（新） | 组件 | `tagsClickable=true`：鼠标点击 tag → tag-click 恰一次且卡片 click（详情）**不触发**；Enter/Space 键盘触发同断言；`tagsClickable` 缺省 → tag 不可聚焦、点击走卡片原行为零变化；DetailPanel tag 点击/键盘触发 tag-click；伪装模式下 emit 原始 tag |
| T-RT1 | `category-router.spec.ts`（新） | Router | 两条新路由存在且懒加载组件正确；skipLastView 生效（afterEach 不发 route-changed / 不写 lastView）；既有 favorites 深链路由行为回归（复跑关键断言） |
| T-G | 既有全量 | 护栏 | `npm run test:run` 全量通过（基线 1412 不回归）；`npm run build`；`npx tsc --noEmit` 诊断 ≤36 条且无本阶段新增文件的诊断 |

任务书与裁决要求逐条对号：系统分类不可删除（T-V1/既有 T2）、重命名后路由稳定（T-RT1/T-V6）、自定义 CRUD（既有 T3 + T-V1/T-V2）、排序（T-V1）、隐藏/恢复默认（T-V1）、**跨分类批量原子性（T-R3 全场景回滚 + T-X1 入参/广播 + T-V4 单次 apply）**、**allowedResourceTypes 硬约束与收窄冲突（T-R4）**、删除不删资源（既有 T3 + T-V3 全 spy）、跨类型加载（T-R2/T-V5）、孤儿过滤（T-R2/T-V5）、Tag 路由与双触发点（T-T1/T-V7/T-V9）、Unicode（T-V2/T-T1）、恶意输入与成员 ID 边界（T-R2/T-R3/T-X1/T-V2/T-U1）、可访问性（T-V2 焦点/ESC + T-V1 键盘操作 + T-V9 键盘 tag）。

**数量估算（v3）**：新增 17 个测试文件 / 3 处扩展（preload-contract、category-ipc、category-repository），按用例明细估算新增 **约 155–180 个 it**（T-R2≈14、T-R3≈17（v3 +5 移除语义）、T-R4≈15（v3 +5 fail-closed）、T-V1≈15、T-V4≈12、T-V9≈6、其余各 5–10）。当前基线 1412 项，预计新总量 ≈ **1567–1592**；**最终以实施轮真实 Vitest 统计为准**，实施报告必须给出真实数字，估算偏差不作为验收标准。

---

## 9. 范围与风险

### 9.1 明确不做（本阶段边界）

1. 不做嵌套分类/分类树（任务 15）、Tag 组合搜索引擎与 tagMode 实现（任务 17，本阶段只留契约）、推荐（18/19）、跨媒体资源分组（16）。
2. 不做真实文件删除、不改资源删除语义；分类删除只删关系（服务端 13 阶段已保证，本阶段 UI 双保险）。
3. 不新增迁移、不改任何表结构、不动 `user_version`；不改 category-repository 既有函数的对外行为（只加新函数与共享内部抽取，`listMembers` 输出逐字节不变，既有 109 项专项测试回归锁定）。
4. 不给资源卡片加"所属分类"徽标；不做分类资源页内多选/拖入；不做 addedAt 全局排序游标；不做拖拽排序（Codex 裁决 D2：按钮方案）。
5. 不 i18n 化既有硬编码中文（历史债务另阶段）；不切换 pageConfig/动态路由的事实来源（overlay 仅显示层）；不自动分块 >500 批量（Codex 裁决 D5：硬上限）。
6. 不新增依赖、不修改 package.json / package-lock.json（现有 vue/vue-router/vue-i18n/vitest/@vue/test-utils 已覆盖全部需求；若实施中发现缺口，先停下等待 Codex 批准）。
7. 不动 FavoritesView/收藏链路（MediaCard 的 tag 可点击经 `tagsClickable` prop 隔离，未启用处行为零变化）。

### 9.2 文件级新增/修改清单

**新增（预计 31）**：§7.1 的 10 个源码文件 + `categories.json` ×4 + 新测试文件 17 个（T-R1/T-R2/T-R3/T-R4/T-I1/T-U1/T-T1/T-V1–T-V9/T-RT1）。
**修改（预计 20）**：`electron/database/category-repository.js`（+getResourceCounts/listMembersHydrated/applyMembers/共享扫描抽取 + addMembers 接入硬约束 + categoryUpdate 收窄检查 + 2 个新错误码）、`electron/ipc/category-handlers.js`（+3 通道，apply 单次广播）、`electron/preload.js`、`public/preload.js`（各 +3 API）、`src/types/category.ts`、`src/global.d.ts`、`src/router/index.ts`、`src/App.vue`、`src/components/GenericResourceView.vue`（菜单项+对话框挂载+处理器+tagsClickable 传参，最小插入点）、`src/components/MediaCard.vue`（tagsClickable prop + tag-click emit + stop/prevent）、`src/components/DetailPanel.vue`（tag-click emit）、`src/pages/SearchView.vue`（占位区）、locale 小改 **12 个文件**（`index.ts` ×4 + `views.json` ×4 + `search.json` ×4；v1 误计 8，含 index.ts 后为 12）、`src/tests/preload-contract.spec.ts`、`src/tests/category-ipc.spec.ts`、`src/tests/category-repository.spec.ts`（addMembers 硬约束回归口径同步）。

### 9.3 迁移需求与回滚策略

- **迁移：无（零 schema 变更承诺保持）**。分类数据 13 阶段已就位；本阶段为前端 + 追加 3 个 IPC（2 读 + 1 写 apply）+ 既有 addMembers/categoryUpdate 的服务端约束收紧，全部不改表结构、不动 `user_version`。
- 回滚 = 还原上述修改文件 + 删除新增文件即可整体退出；数据库无任何 schema/语义变化。用户在本阶段 UI 中创建的自定义分类/成员行在回滚后仍留在表中（休眠数据，无害，重新启用即恢复可见）——与 13 阶段"注册表只对 IPC 可见"状态等价。
- 风险最高的两处改动均有独立开关式回退：App.vue overlay（composable 失败自动回退 pageConfig，等效关闭）；GRV 菜单项（纯增量 item，删除即回退）。

### 9.4 Electron 手工回归步骤（实施报告需逐条记录）

1. `npm run electron-dev` 启动 → 侧边栏出现"分类中心"；10 个系统分类卡片与计数正确。
2. 重命名"游戏"→"我的游戏库"+改图标/颜色 → 侧边栏子菜单即时更新；点击进入的仍是 `/games` 旧路由与旧数据；**重启应用**配置保持（categories 表持久化）。
3. 隐藏"其它" → 侧边栏消失；地址栏直进 `#/other` 仍可用；分类中心取消隐藏恢复。
4. 恢复默认"游戏" → 名称/图标/描述回种子，排序/隐藏保持。
5. 新建自定义分类（中文+emoji 名）；在游戏页对单个资源右键加入；多选 20 个批量加入（观察一次 apply、一次广播）；audio 页混合 audio/audioFolder 多选加入 → 全部成功；再建一个仅允许"游戏"的分类，尝试把音频加入 → 得到"该分类不允许此资源类型"且其余勾选分类也未写入；把已含游戏成员的分类改为仅允许"软件" → 得到收窄冲突提示，成员关系未被删除。
6. 侧边栏/分类中心点该分类 → 资源列表跨类型正确显示；加载更多正常；删除库内某成员资源后刷新 → 失效计数外显。
7. 删除该分类 → 二次确认文案正确 → 确认后资源页数据与磁盘文件全部完好（抽查 games 页与对应文件）。
8. DetailPanel 点 tag → 搜索页显示占位 chip 与提示；既有关键字搜索不受影响。
9. 开第二窗口（文件夹窗口）观察 categories-changed 同步；四语言切换逐页查裸 key；`npm run build` 产物启动冒烟。
10. 复核真实 SaveData 哈希/大小仅因用户操作数据变化（无结构变化）、`git status` 无越界文件、HEAD 不变。

### 9.5 安全与纪律（逐条承诺）

私人项目禁 GitHub；禁 commit/push/publish/PR；禁 reset/checkout/restore/stash/clean；保留第 1–13 阶段全部未提交修改；测试与开发不访问/不修改真实 SaveData（测试仅 :memory:/临时目录）；Windows only；不安装依赖、不修改 package.json；本轮未实施任何代码。

---

## 10. Codex 裁决记录（v2 已全部落实，无待决项）

| # | 裁决结果 | 落实位置 |
| --- | --- | --- |
| 阻断一 | Picker 逐分类循环调用 add/remove 产生部分成功 → **新增跨分类原子接口 `category-members-apply`**（单连接单 IMMEDIATE 事务、任一失败全回滚、恰一次广播；保留旧接口但新 UI 禁循环调用） | §4.2 / §4.4 / §6.1–6.3 / T-R3 / T-X1 / T-V4 |
| 阻断二 | allowedResourceTypes 由展示约定升级为**服务端硬约束**：`[]`=不限、非空=白名单；新错误码 `RESOURCE_TYPE_NOT_ALLOWED`；categoryUpdate 收窄冲突拒绝 `CATEGORY_MEMBERS_TYPE_CONFLICT`（同事务检查、禁静默删关系）；前端禁用提示不替代服务端复验 | §3.5 / §4.2 / §6.2 / §7.3 / T-R4 |
| D1 | 自定义分类**进入**侧边栏"主页"子菜单 | §1.2(3) / T-V6 |
| D2 | 排序用**上移/下移按钮**（不做拖拽） | §1.3 |
| D3 | 分类资源 **keyset 200/批 + load-more**（否决一次全量截断） | §2.3 |
| D5 | 资源选择**硬上限 500**，禁止自动拆分多事务 | §4.2 / §6.2 |
| D6 | **DetailPanel 与 MediaCard 标签均可点击**；MediaCard 必须 stop/prevent 不触发详情，鼠标+Enter/Space+不误开详情有专项测试 | §5.2 / §7.2 / T-V9 |
| D7 | 系统分类计数用 **`_page` 原始行数** + "可能包含失效索引"tooltip | §2.5 / §6.2 |
| 附带修正 | `categoryMemberRefFromItem` resourceId 只接受 string、trim 非空且 ≤256，禁 String() 强转产出 "undefined"/"null"/"[object Object]"，失败返回 null 并计入跳过提示 | §4.3 / T-U1 |
| v3-① | `category-members-apply` 移除语义修正：纯 remove 不触资源表、不要求资源存在、不解析 jsonData（0 次资源表查询/成员），可清理孤儿/损坏残留关系；含 add 时全量终验（≤1 次/成员）且任一失败全部增删回滚；removeMembers 既有行为不变 | §4.2 / §6.2 / T-R3 |
| v3-② | allowedResourceTypes 安全判定 fail-closed：新增内部严格解析器 parseAllowedResourceTypesStrict，损坏/非数组/非法元素/未知身份/超限 → 内部异常折叠 DATABASE_ERROR、零写入、日志脱敏；安全路径禁用 rowToRecord 显示层容错；收窄检查以已校验新输入为基准，禁止因旧存储损坏解释为不限 | §3.5 / T-R4 |

**v3 边界确认**：两项修订均为 Repository 内部语义修正——不新增 IPC（仍 14）、不新增 preload API（仍 15）、不新增公开错误码（仍 15）、不改 schema/迁移、不新增依赖；文件清单不变（改动仍落在 category-repository.js 及其测试内）。

*报告完（v3）。本轮仅修改本设计报告，未修改任何项目源码；等待 Codex 最终设计验收，验收通过前不开始实施。*
