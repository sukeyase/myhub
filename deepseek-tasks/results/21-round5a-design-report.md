# 第 21 阶段 Round 5A 设计报告 v5 — 现有主题资产消费补齐（响应式 resolveAsset/resolveCover）

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21 Round 5A（v5 修订）| **日期**: 2026-08-11
- **性质**: 实施前设计（本轮**不修改**任何产品代码、测试、资产或配置）
- **基线**: 主仓库 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）；嵌套仓库 `src/fun-ui` HEAD `b79f4503af9a9580949a9897cddc4122d8709edc`（未变）
- **安全声明**: 本轮仅读取真实代码 / manifest / 磁盘文件清单与 git 安全配置复核；未 commit / push / publish / PR；未 reset / checkout / restore / stash / clean；未安装/升级/删除依赖；未访问/打开/修改真实 SaveData；未处理 macOS；未进入 Round 5B / 第 22 / 第 23 阶段。
- **v3 变更（相对 v2）**: ① 监听器生命周期**锁定方案 A**（复用 `appearanceManager.onAppearanceChanged()` 的 unsubscribe，引用计数注册/释放，无任何 renderer 常驻匿名监听器）；② 文件清单改为**完全精确**——每个文件独立列出、归属唯一批次、数字与列表严格一致；③ B6 接线点按**真实代码**确定（BaseView/fun-empty-state，而非 LibraryPageFrame/ResourceCollectionGrid）；④ 末尾新增「最终冻结范围」。
- **v4 变更（相对 v3，小范围闭环，不扩展范围）**: ① 逐文件补齐 B4 五个 Options API 组件的监听租约所有权（created acquire 一次 / beforeUnmount release 一次 / getter 只读 / 合并既有清理）；② 逐文件补齐 B5 五个文件的主题来源与调用边界（composable 在 setup 内一次 useThemePack、scope 外一次性权威读取、DisguiseManager 禁止持监听、编辑对话框经 setup 取得一次 ref）；③ 明确 AppStateBlock 显式/隐式 themeId 行为；④ 补充 8 条孤立消费者测试；⑤ 修正 B1 批次计数文字（2 源 + 1 测试 + 1 修改）。文件范围不变：新增源 3、测试 6、修改 13。
- **v5 变更（相对 v4，仅两项闭环，不扩展范围）**: ① 修正两个编辑组件的真实 setup 结构——`ResourcesEditDialog.vue:194` 与 `ResourceMetadataForm.vue:100` **已有 setup(props)**，改为在既有 setup 顶层调用 `useThemePack()` 一次并**合并进既有 return**，删除一切"现状无 setup()/新增 setup()"的错误描述；② `acquireThemeAssets()` 改为返回**幂等 lease disposer**，并新增只读响应式 `getThemePackRef()`，使 AppStateBlock 支持显式/隐式 themeId 四种动态切换（初始隐式、初始显式、显式→undefined、undefined→显式），且不依赖 watch 回调内的 useThemePack。文件范围不变：新增源 3、测试 6、修改 13。

---

## 0. 摘要

Round 5A 只做**现有主题资产消费补齐**，不动 A/B/D 资产本体、不建第二套主题运行时、不修改资源模型层。真实盘点结论不变：

- `public/themes/{a,b,d}` 共 **539 个运行时文件**（522 SVG + 14 PNG + 3 manifest）：A=140、B=141、D=258。
- **已消费**：功能图标（App.vue 主导航）、宽屏背景、D 角色面板。
- **未消费**：30 张默认封面、18 张空状态插画、4 个 App mark、30 张装饰、侧栏/启动背景。
- 全项目约 30 处硬编码 `./default-*.png` 回退；**Anime 语义错误**（构造类为 VideoFolder，须按真实 resourceType 映射为 `anime`）。

v3 关键决策：

1. **监听器生命周期（方案 A 锁定，唯一方案）**：不做 renderer 常驻监听器。`useThemeAssets` 用**引用计数**复用 `appearanceManager.onAppearanceChanged()` 返回的 unsubscribe——第一位消费者挂载时注册一次，最后一位卸载时 unsubscribe；重新挂载从 `appearanceManager.getAppearance().themeId` 重新播种（不依赖 `data-theme-pack`）；稳定函数引用，防重复注册；卸载/晚到事件均不更新已卸载消费者。详见 §5–§6。
2. **精确文件清单**：新增源文件 **3**、新增测试文件 **6**、修改文件 **13**（§11），与 B1–B6 各批次一一对应（§10）。
3. **B6 接线点（真实代码）**：空态插图接入 `AppStateBlock`（能力）+ `BaseView`（动态资源页/文件夹窗口空态，经 `fun-empty-state` 图标槽）；**不改** GenericResourceView / LibraryPageFrame / ResourceCollectionGrid（后者当前无页面消费者）。
4. **本轮延期决定**：SponsorView 封面迁移 → 5B；App mark 接线 → 5B（仅登记索引 + 对账测试）；8 个直接使用 AppStateBlock 页面的语义键直连 → 5B。
5. **v4 小范围闭环（不扩展范围）**：逐文件锁定 B4 五组件的监听租约（created acquire 一次 / beforeUnmount release 一次 / getter 只读 / 合并既有清理）；逐文件锁定 B5 五文件的主题来源（composable 在 setup 内一次 useThemePack、scope 外一次性权威读取、DisguiseManager 禁止持监听、编辑对话框经 setup 取得一次 ref）；明确 AppStateBlock 显式/隐式 themeId；补充 8 条孤立消费者测试；修正 B1 批次计数。文件范围不变：新增源 3、测试 6、修改 13。
6. **v5 两项闭环（不扩展范围）**：① 修正 `ResourcesEditDialog.vue:194` / `ResourceMetadataForm.vue:100` 的既有 setup 合并方案（不再写"现状无 setup()/新增 setup()"）；② `acquireThemeAssets()` 改为返回幂等 lease disposer + 新增 `getThemePackRef()`，支撑 AppStateBlock 显式/隐式 themeId 四种动态切换。文件范围不变：新增源 3、测试 6、修改 13。

保留 v2 已确认正确内容：不修改 `src/configs/resources/**`；主题 UI 与数据模型解耦；3×8 空状态真实物理映射；AppStateBlock 只接受受限语义键、不接受任意 URL；用户封面走既有 CoverManager 安全链；有限 onerror FSM（用户封面→主题封面→`/default-image.png`→停止）；禁止回写 resolved/fallback URL；纯 resolver 显式接收 themeId；Anime→anime 等真实类型映射；全部测试不访问真实 SaveData。

---

## 1. 基线确认（只读复核）

| 项 | 值 | 结论 |
|---|---|---|
| 主仓库 HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | ✓ 未变 |
| `remote.origin.pushurl` | `DISABLED` | ✓ 未动 |
| `push.default` | `nothing` | ✓ 未动 |
| 嵌套仓库 src/fun-ui HEAD | `b79f4503af9a9580949a9897cddc4122d8709edc` | ✓ 未变 |
| 真实数据库 | 仅确认存在，未打开 | — |

本轮无任何产品文件写入；报告覆盖保存于 `deepseek-tasks/results/21-round5a-design-report.md`（v5）。

---

## 2. 当前真实资产清单（539，保留）

| 包 | 文件数 | icons | brand/logo | empty-states | covers | decor/ations | raster(PNG) | manifest |
|---|---|---|---|---|---|---|---|---|
| **A** | 140 | core 73 + future 37 = 110 | `brand/app-mark.svg` (1) | 6 | 10 | 8 | 4 | 1 |
| **B** | 141 | 110（`icons/*.svg` 单目录） | `logo.svg` + `app-mark.svg` (2) | 6 | 10 | 8（`decor/`） | 4 | 1 |
| **D** | 258 | compact 110 + decorated 110 | `logo/app-mark.svg` (1) | 6 | 10 | 14 | 6 | 1 |
| 合计 | **539** | 440 SVG | 4 | 18 | **30** | **30** | 14 | 3 |

封面包间差异（需别名链）：`image`(A/D)、`singleImage`(B)、`other`(B/D)、`archive`(A) 存在差异。manifest 异构：A 完整枚举、B 未枚举 110 图标、D 用逻辑键——三份均为开发期元数据，运行时以**编译期冻结索引表**为准（§10-B1）。空状态物理文件见 §9 的 3×8 矩阵。

---

## 3. 资产消费矩阵（保留）

**已消费**：功能图标（`AdaptiveThemeIcon` → `resolveRuntimeThemeIcon`，App.vue 主导航 8 处）；宽屏背景（`resolveRuntimeThemeBackground` → `--theme-background-image` → `abd.css`）；D 角色面板（`resolveRuntimeCharacterPanel` → `--theme-character-image` → `abd.css`）。

**未消费**：30 封面（本轮经 `resolveCover` 接入）；18 空状态（B6 经 `AppStateBlock`/`BaseView` 接入）；4 App mark（**延期 5B**，仅索引+对账）；30 装饰（仅索引，不接 UI）；侧栏/启动背景（仅索引，视觉决策留 5B）。

**重复/过时/死资产（保留）**：`themeAssetContract.ts` descriptor 路径方案与真实布局不符，保留原样仅复用安全工具；`FormField.ts` 引擎图标 `default.png`（8 处，文件不存在）不在范围内；legacy `public/default-*.png` ×6 作为 onerror 第 2 步固定兜底保留。

---

## 4. 硬编码 `default-*.png` 回退清单（迁移目标，保留）

无测试直接断言这些字符串。展示层组件按真实 type/resourceType 调 `resolveCover`，**不修改任何 `configs/resources/*.ts`**。

| 文件 | 次数 | 封面键来源 |
|---|---|---|
| `components/MediaCard.vue`（getDefaultImage/handleImageError） | ~10 | `this.type`（GenericResourceView 已传 lowercase） |
| `components/home/ResourceCard.vue:149-158` | 2 | `this.resource.type`（删硬表） |
| `components/DetailPanel.vue:567/610/639` | 3 | `this.item?.resourceType`（PascalCase） |
| `components/ComicViewer.vue:420/594/769/793` | 4 | 固定 `manga` |
| `pages/video/VideoSelector.vue:96/115/121` | 3 | 固定 `video` |
| `components/ResourcesEditDialog.vue:863` | 1 | `resourceType`（可用时）否则通用封面 |
| `components/ResourceMetadataForm.vue:167` | 1 | 通用封面（表单预览占位） |
| `composables/image/useImageCache.ts:317/351/397/442/443/447/448/532` | 8 | 可选 `fallbackCoverKey`（缺省 `manga`） |
| `composables/video/useVideoThumbnail.ts:52/98/113/154/189` | 5 | 固定 `video` |
| `utils/DisguiseManager.ts:170` | 1 | 通用封面 |
| `pages/SponsorView.vue:34/56` | 2 | **延期 5B**（compat 路由，登记保持） |

---

## 5. 响应式主题来源（v3 锁定：方案 A，引用计数 + unsubscribe）

### 5.1 设计（唯一方案，不做 renderer 常驻监听器）

`src/composables/themeAssets/useThemeAssets.ts`（新增）：

```ts
import { shallowRef, computed, onScopeDispose, type Ref, type ComputedRef } from 'vue'
import appearanceManager from '../useAppearance'                       // 复用单例（唯一权威状态）
import { resolveCover, resolveThemeEmptyState, resolveThemeAppMark,
         themePackForAppearance, type BuiltinThemePack } from '../../utils/themeRuntime'

const themePack = shallowRef<BuiltinThemePack>('a')   // 模块级响应式真相（每 renderer 一份）
let consumerCount = 0                                  // 当前持有 lease 数
let unsubscribe: (() => void) | null = null            // appearanceManager.onAppearanceChanged 返回的清理函数
let seeded = false

// 稳定函数引用：一次创建，永不更换（满足"重复挂载不得重复注册"）
function handleAppearance(detail: { themeId?: unknown }): void {
  const pack = themePackForAppearance(detail?.themeId)
  if (pack !== themePack.value) themePack.value = pack
}

/**
 * 获取一个**幂等 lease disposer**（v5 核心 API）。
 * - 返回的 disposer：同一 lease 最多实际释放一次（重复调用安全，不误减其他消费者）；
 * - 第一位 lease 注册监听，最后一位释放时 unsubscribe 恰好一次；
 * - 归零时 seeded=false，下次 acquire 从 manager 重新播种；
 * - SSR/无 window：只播种不注册，disposer 仅减计数。
 */
export function acquireThemeAssets(): () => void {
  consumerCount += 1
  if (!unsubscribe) {
    if (!seeded) {                                           // 重新挂载时从管理器权威状态重新播种
      const app = appearanceManager.getAppearance()          // 来源 = manager，非 document.documentElement.dataset
      themePack.value = themePackForAppearance(app?.themeId) // init 未完成 → null → 'a'，随后由事件自愈
      seeded = true
    }
    if (typeof window !== 'undefined') {
      unsubscribe = appearanceManager.onAppearanceChanged(handleAppearance)
    }
  }
  let released = false
  return () => {
    if (released) return                                     // 幂等：同一 lease 最多释放一次
    released = true
    consumerCount = Math.max(0, consumerCount - 1)           // 防下溢
    if (consumerCount === 0 && unsubscribe) {
      unsubscribe()                                          // 最后一位消费者卸载 → 清理一次
      unsubscribe = null
      seeded = false                                         // 下次再挂载重新播种
    }
  }
}

/** 只读响应式 themePack ref：已持有 lease 的调用方读取（不注册、不 acquire） */
export function getThemePackRef(): Readonly<Ref<BuiltinThemePack>> { return themePack }

/** Options API 组件 computed getter 内只读当前包（纯读，不注册、不重复 acquire） */
export function getThemePack(): BuiltinThemePack { return themePack.value }

/** Composition API：必须在 setup/有效 scope 内调用一次；内部使用同一 lease disposer */
export function useThemePack(): Ref<BuiltinThemePack> {
  const release = acquireThemeAssets()
  onScopeDispose(release)                                    // 同一 lease 随 scope 自动释放
  return themePack
}
export function useThemeCover(type: unknown): ComputedRef<string> {
  const pack = useThemePack()                              // setup 时取得一次（有效 scope）
  return computed(() => resolveCover(type, { themeId: pack.value }))
}
export function useThemeEmptyState(semantic: unknown): ComputedRef<string | null> {
  const pack = useThemePack()
  return computed(() => resolveThemeEmptyState(pack.value, semantic))
}
export function useThemeAppMark(): ComputedRef<string | null> {
  const pack = useThemePack()
  return computed(() => resolveThemeAppMark(pack.value))
}

/** 测试用：清空注册与计数，防跨测试泄漏（禁止生产调用） */
export function __resetForTest(): void {
  if (unsubscribe) { unsubscribe(); unsubscribe = null }
  consumerCount = 0
  seeded = false
  themePack.value = 'a'
}
```

### 5.2 不变量（一.1–一.5 全覆盖）

| 要求 | 实现 |
|---|---|
| 不依赖 `data-theme-pack` 作持续事实来源 | 播种/更新一律来自 `appearanceManager.getAppearance().themeId` 与 `appearance-changed`（manager 派发） |
| 复用 `onAppearanceChanged()` 的 unsubscribe | 直接持有其返回清理函数；**不**自行 `window.addEventListener` 匿名监听 |
| 不在 Options API computed getter 内反复 acquire | Options API 组件在 `created` 保存 disposer 一次、`beforeUnmount` 调用并清空 disposer；computed getter 只读 `getThemePack()` |
| 第一位 lease 注册 / 最后一位释放 | `acquireThemeAssets()` 返回**幂等 disposer**；`consumerCount` 引用计数；`unsubscribe` 存在时不再重复注册；最后一位释放时 unsubscribe 恰好一次 |
| 重新挂载重新播种 | disposer 归零时 `seeded=false`；下次 acquire 从 manager 重新播种 |
| 幂等 / 防下溢 | disposer 重复调用安全（`released` 守卫）；`consumerCount` 恒 ≥0；AppStateBlock 动态切换不重复 acquire/release |
| 稳定函数引用 | `handleAppearance` 模块级函数，注册一次后永不更换 |

### 5.3 状态所有权与生命周期（锁定）

| 状态 | 所有者 | 生命周期 |
|---|---|---|
| `appearance` 设置对象 | `useAppearance` 单例（唯一写者） | renderer 常驻 |
| `themePack` ref | `useThemeAssets` 模块（唯一订阅/写者） | 引用计数归零时**无监听器**；计数 >0 时有且仅有一个监听器 |
| `appearance-changed` 监听 | 由 `appearanceManager.onAppearanceChanged` 管理 | 第一位消费者挂载注册 → 最后一位卸载 unsubscribe |
| 组件 computed | 各组件（只读消费者） | 挂载期间有效；卸载后 Vue 停止追踪，无 DOM 写入 |
| 重新播种 | acquire 时（归零后首次） | 来源 = `getAppearance().themeId` |

### 5.4 各场景行为（一.7 明确）

| 场景 | 行为 |
|---|---|
| **SSR / `window` 不存在** | `acquireThemeAssets()` 只播种（`getAppearance()` null 安全 → 'a'），不注册监听；disposer 仅减计数；纯 resolver（§7）无 DOM 依赖仍可用；`themeAssetToUrl` 仅在有 DOM 时转绝对 URL |
| **初始化早于 `appearanceManager.init()`** | 首播 seed='a'；`init()` 完成时 `applyAppearance` 派发 `appearance-changed` → 监听器把 ref 更新为真实 themeId（自愈）；测试 T-3 覆盖 |
| **HMR** | 模块重求值产生新实例；旧组件卸载时调用**旧模块**的 disposer（幂等闭包仍持有共享 manager 的 unsubscribe）→ 正确移除旧监听，无泄漏；新组件挂载注册新监听（收敛） |
| **`vi.resetModules()`** | 测试须在 reset 前调用旧模块 `__resetForTest()` 注销监听；新模块实例全新计数；T-3 覆盖 |
| **多消费者同时存在** | N 个 lease → 1 次注册；释放 N-1 → 监听仍在；释放最后一个 → unsubscribe 恰好 1 次 |
| **晚到事件 / 卸载后事件** | 卸载组件已 release（或 Vue 已停止追踪）→ 事件不更新任何已卸载 DOM；模块 ref 即使被更新也不影响已卸载组件 |

### 5.5 切换行为矩阵

| 切换 | appearance-changed | themePack ref | 已挂载封面/空态/App mark |
|---|---|---|---|
| A→B / B→D / D→A | 派发 | a→b→d→a | 同一实例 `img.src` 立即更新（computed 重新求值，无需卸载/刷新） |
| A/D 内明暗切换 | 派发（themeId 不变） | 不变 | 无变化（539 资产中封面/空态/App mark 无暗色变体）→ 无脏 URL、无需重取 |
| 用户主题/legacy（light/dark/auto） | 派发（themeId 非 a/b/d） | →'a' | 回落中性 A 包（与图标一致） |

---

## 6. 监听器生命周期测试（一.8，spy 断言）

`src/tests/ui-framework/theme-asset-reactivity.spec.ts`（新增，约 12 条）。测试对 `appearanceManager.onAppearanceChanged` 与 `window.dispatchEvent` 真实事件流**双路 spy**：

1. **多消费者只注册一次**：挂载 2 个使用 `useThemeCover` 的组件 → spy 断言 `onAppearanceChanged` 恰调用 1 次。
2. **卸载一个但仍有消费者时不清理**：卸载 1 个 → 断言 unsubscribe 未调用、`consumerCount>0`。
3. **最后一个卸载时清理一次**：卸载第 2 个 → 断言 unsubscribe 恰调用 1 次。
4. **卸载后事件不更新**：卸载后 `window.dispatchEvent(new CustomEvent('appearance-changed', { detail:{ themeId:'b' } }))` → 无 DOM 变更、无 console.error。
5. **重新挂载只产生一个新监听**：重新挂载 → `onAppearanceChanged` 总调用数 +1（无叠加）；且主题从 `appearanceManager.getAppearance().themeId` 重新播种（先 `applyThemeOnly('d')` 再重挂载 → 初始即为 d）。
6. **不发生跨测试监听器泄漏**：`afterEach` 调用 `useThemeAssets.__resetForTest()` 与 `appearanceManager.__resetForTest()`；断言 `consumerCount===0`、unsubscribe 已清。
7. **真实切换链**：初始 A 封面 → `appearanceManager.applyThemeOnly('b')` → 同实例 src 变 b → `'d'` → `'a'`；全程 `flushPromises`。
8. **初始化晚于挂载**：先挂载（未 init）→ 断言 'a'；再执行 `init`（真实 loader 返回 themeId 'b'）→ 断言自动变为 b。
9. **SSR 纯函数**：在 `window` 缺省下（删除全局 window 后）`resolveCover('game', { themeId:'b' })` 仍返回 `themes/b/...` 相对路径。
10. **Options API 模式**：用 Options API 组件 `created`/`beforeUnmount` 调 acquire/release，断言计数行为与 setup 一致。
11. **明暗切换无脏更新**：`applyThemeOnly('d')` 后模拟 `prefers-color-scheme: dark` 变更 → themePack 仍 d，src 不变。

**6.1 孤立消费者租约测试（v4 补充）**

在前述 spy 基建（T-3）与 cover-migration（T-4）中新增以下孤立消费者用例，确保租约所有权逐组件成立：

1. **孤立 ResourceCard**：单独挂载 `home/ResourceCard`（不挂 MediaCard / BaseView），切 A→B→D，断言**同一实例**封面 `img.src` 即时更新（created acquire 生效）。
2. **孤立 DetailPanel**：单独挂载 DetailPanel，相同链路断言。
3. **孤立固定类型消费者**：单独挂载 `ComicViewer`（manga）**或** `VideoSelector`（video），断言固定封面键随主题切换更新。
4. **孤立编辑对话框**：单独挂载 `ResourcesEditDialog` **或** `ResourceMetadataForm`，断言其 `setup()` 取得的主题 ref 存在且为当前主题（显式/隐式模式至少一种）。
5. **全部卸载归零**：卸载以上全部组件后，断言 `onAppearanceChanged` 返回的 unsubscribe **恰执行一次**、`consumerCount===0`。
6. **prop/resourceType 更新不增计数**：对挂载组件更新 `type`/`resource` prop → `consumerCount` 不变（acquire 只在 created 一次）。
7. **DisguiseManager 不装监听**：单独调用 `disguiseManager.getRandomDisguiseImage('x')` → 断言 `onAppearanceChanged` 未被调用、`consumerCount` 未变。
8. **AppStateBlock 两种模式**：显式 `themeId` 模式 → `consumerCount` 不增；隐式模式（不传）→ 正确 acquire/release（挂载+1、卸载-1）。

**6.2 v5 新增/修订用例（编辑组件 setup 合并 + AppStateBlock 动态切换）**

9. **ResourcesEditDialog 既有 setup 返回字段未丢失**：挂载后断言 `formFields` 等 14 个既有返回绑定仍在，`themePack` 追加存在；渲染表单不破坏。
10. **ResourceMetadataForm 既有 setup 返回字段未丢失**：断言 `formFields` 等 12 个既有返回绑定仍在。
11. **AppStateBlock 初始显式**：显式 `themeId` 挂载 → `consumerCount` 不增加。
12. **AppStateBlock 初始隐式**：不传 `themeId` 挂载 → `consumerCount` +1；卸载 → 归零。
13. **显式 → undefined**：运行期改传 `themeId=undefined` → 取得 1 个 lease（计数 +1）。
14. **undefined → 显式**：运行期改传显式值 → 释放该 lease（计数回到切换前）。
15. **显式 → 显式**：`themeId` 从 'a' 改 'd' → 计数不变，插画更新（computed 重算）。
16. **多次相同切换不重复 acquire/release**：implicit→explicit→implicit 连续切换 → acquire/释放各恰一次，无叠加。
17. **卸载后计数为 0、unsubscribe 恰好一次**：隐式模式挂载→卸载 → spy 断言 unsubscribe 恰 1 次、`consumerCount===0`。
18. **disposer 重复调用安全**：对同一 disposer 调两次 → 第二次为 no-op，不误减其他消费者租约（先挂载另一个消费者，再重复释放其 disposer 验证计数）。

---

## 7. 模型层与主题 UI 解耦（保留 v2，v3 锁定）

- **不修改任何 `src/configs/resources/*.ts`**；`ResourcesDataBase` 及子类不导入 themeRuntime / useAppearance / Vue / document / window。
- `getDefaultIcon()` 保留为 legacy 兼容，新展示链不依赖。
- `resolveCover` / `resolveThemeAssetPath` / `themePackForAppearance` 为**纯函数**，显式接收 `themeId`，无 DOM 依赖（仅 `themeAssetToUrl` 在 URL 转换边界触碰 DOM）。
- 展示链调用点（真实类型键，Anime→anime 不经 constructor）：
  - MediaCard `this.type`（lowercase）、home/ResourceCard `this.resource.type`、DetailPanel `this.item?.resourceType`（PascalCase）、ComicViewer 固定 `manga`、VideoSelector 固定 `video`、编辑表单按可用 `resourceType` 否则通用封面。
- **Anime**：`resourceType==='Anime'` 或 `type==='anime'` → 封面键 `anime`；B4 测试用真实 Anime 实例断言 `/covers/anime`。

---

## 8. 用户封面与主题资产安全边界（保留 v2，锁定）

- `resolveThemeAssetPath` / `resolveThemeCover` 只处理受信应用内相对路径；拒绝 HTTP/HTTPS、`data:`、`file:`、`javascript:` 等协议、绝对路径、路径穿越、反斜杠/`//`、非法字符、不受信 SVG（复用 `isSafeThemeAssetPath`/`isSafeThemeRelativePath`/`isUrlOrProtocol`）。
- **不引入**任何新用户路径放行门（无 `isDisplayableImageSrc`）；用户封面范围与现状一致。
- 用户封面继续走既有 `CoverManager.getCoverUrl` / 组件 `resolveImage` 链；Round 5A 仅在「为空」或「onerror」介入。
- **onerror 有限状态机**（`src/utils/coverFallback.ts`，纯 UI 助手，B1 产出）：每 `<img>` 经 `data-cover-fallback-step` 记录，步进有界：
  ```
  0) 初始 src = 用户封面（既有链路）
  1) 用户封面 onerror → 主题封面 URL（按当前 themePack 实时求值，每元素至多一次）
  2) 主题封面 onerror → LEGACY_GENERIC_COVER = '/default-image.png'
  3) legacy onerror → 停止（隐藏），不再回退                     [终态]
  ```
  保证：不返回同一失败 URL（src 比对后跳过）、主题回退每元素至多一次、总步数 ≤2、无循环、不写回模型/数据库（仅改 `img.src`/dataset/style）。
- **测试**（round5a-cover-fallback.spec.ts）：用户封面失效→主题；主题失效→legacy；双重失效→隐藏停止；同 URL 不重复返回；step 只增不循环；`item.coverPath.value` 前后不变；卸载后 `@error` 不再改 DOM。

---

## 9. 空状态 3×8 物理映射矩阵（保留，锁定）

语义键白名单：`library | search | favorites | offline | import | error | folder | filter`。每个单元格为**磁盘真实文件**；缺失项按表回退。

| 语义 | A | B | D |
|---|---|---|---|
| library | `empty-library.svg` | `empty-library.svg` | `empty-library.svg` |
| search | `empty-search.svg` | `empty-search.svg` | `no-results.svg` |
| favorites | `empty-favorites.svg` | `empty-favorites.svg` | `no-favorites.svg` |
| offline | `empty-offline.svg` | `empty-offline.svg` | `offline.svg` |
| import | `empty-import.svg` | `empty-library.svg`（B 无 → library） | `import-ready.svg` |
| error | `empty-error.svg` | `empty-library.svg`（B 无 → library） | `error.svg` |
| folder | `empty-library.svg`（A 无 → library） | `empty-folder.svg` | `empty-library.svg`（D 无 → library） |
| filter | `empty-search.svg`（A 无 → search） | `empty-filter.svg` | `no-results.svg`（D 无 → search） |

实现：冻结表 `EMPTY_STATE_FILE_MAP` 存于 `themeAssetIndex.ts`；`resolveThemeEmptyState(themeId, semantic)` 只查表 + `isSafeThemeAssetPath` 复核。**禁止语义字符串拼接文件名**。

`AppStateBlock`（B6）：新增 `illustrationSemantic?: EmptyStateSemanticKey` + 可选 `themeId?: string`（缺省 `useThemePack()`），内部调 `resolveThemeEmptyState`；**不接受任意 URL**；非法键/缺失资产/返回 null → 仅隐藏插画，`title`/`description`/`actionLabel`/`role` 必须保留、不抛错；`aria-hidden`、装饰性、`prefers-reduced-motion` 静止。

---

## 10. 批次 B1–B6（每批文件/测试/回滚一一对应）

回滚 = 恢复该批文件 + 重跑该批定向测试；**禁止 git reset/checkout/stash**。

### B1 纯资产索引 + 白名单 + 纯解析函数 + onerror FSM 助手

| 类型 | 文件 | 职责 |
|---|---|---|
| 新增 | `src/utils/themeAssetIndex.ts` | 冻结索引 `BUILTIN_THEME_ASSETS`；`COVER_KEYS` / `EMPTY_STATE_KEYS` 白名单；别名链；`EMPTY_STATE_FILE_MAP` 3×8 表；`GENERIC_COVER_BY_PACK` |
| 新增 | `src/utils/coverFallback.ts` | `applyCoverFallback` 有限状态机助手（有界步进、同 URL 跳过、终态隐藏） |
| 新增测试 | `src/tests/ui-framework/theme-asset-resolution.spec.ts` | 安全矩阵（穿越/协议/绝对/未知类型→通用封面）、别名链、包级通用封面、纯函数显式 themeId（无 DOM） |
| 修改 | `src/utils/themeRuntime.ts` | 扩展：`resolveThemeAssetPath` / `resolveThemeCover` / `resolveThemeEmptyState` / `resolveThemeAppMark` / `themeAssetToUrl` / `resolveCover`；只加导出，不动既有签名 |

回滚：删除新增文件 + 还原 themeRuntime 增量。

### B2 磁盘 / manifest / 索引三方对账

| 类型 | 文件 | 职责 |
|---|---|---|
| 新增测试 | `src/tests/ui-framework/theme-asset-inventory.spec.ts` | 索引↔磁盘↔三份 manifest；539 总数（A140/B141/D258）；3×8 矩阵存在性；无索引外文件；B manifest 图标缺枚举按目录推断 |

无产品文件。回滚：删除测试文件。

### B3 响应式主题资产消费

| 类型 | 文件 | 职责 |
|---|---|---|
| 新增 | `src/composables/themeAssets/useThemeAssets.ts` | §5 幂等 lease disposer + unsubscribe 生命周期；`useThemePack`/`useThemeCover`/`useThemeEmptyState`/`useThemeAppMark`/`acquireThemeAssets`（返回幂等 disposer）/`getThemePackRef`/`getThemePack`/`__resetForTest` |
| 新增测试 | `src/tests/ui-framework/theme-asset-reactivity.spec.ts` | §6 全 11–12 条（spy 断言） |

无产品修改。回滚：删除新增文件。

### B4 卡片 / 详情 / 查看器默认封面迁移

| 类型 | 文件 | 职责 |
|---|---|---|
| 修改 | `src/components/MediaCard.vue` | 空封面默认 + onerror FSM 接入（`this.type` → `resolveCover`；`handleImageError` → `applyCoverFallback`）；Options API `created`/`beforeUnmount` acquire/release |
| 修改 | `src/components/home/ResourceCard.vue` | 删 defaultImages 硬表 → `resolveCover(this.resource.type)`；onerror FSM |
| 修改 | `src/components/DetailPanel.vue` | 3 处 `./default-*.png` → `resolveCover(item.resourceType)`；onerror FSM |
| 修改 | `src/components/ComicViewer.vue` | 4 处 → `resolveCover('manga')`；onerror FSM |
| 修改 | `src/pages/video/VideoSelector.vue` | 3 处 → `resolveCover('video')`；onerror FSM |
| 新增测试 | `src/tests/round5a-cover-migration.spec.ts` | 5 组件默认封面 + **Anime→anime**（真实实例，不随 constructor）+ 用户封面优先 + 同实例切换更新 |

回滚：恢复 5 个组件文件。

**B4 各组件监听租约所有权（锁定，v4）**

| 组件 | 脚本形态 | created 保存 disposer | beforeUnmount 释放 | 既有钩子处置 |
|---|---|---|---|---|
| `src/components/MediaCard.vue` | Options API | `created(){ this._releaseThemeLease = acquireThemeAssets() }` 恰一次 | `if(this._releaseThemeLease){ this._releaseThemeLease(); this._releaseThemeLease = null }` 合并进既有 `beforeUnmount()`（约 L1405） | 保留既有清理，disposer 调用追加 |
| `src/components/home/ResourceCard.vue` | Options API | 新增 `created()` 保存 disposer | 合并进既有 `beforeUnmount()`（约 L260） | 保留既有清理，disposer 追加 |
| `src/components/DetailPanel.vue` | Options API（现无生命周期钩子） | 新增 `created()` 保存 disposer | 新增 `beforeUnmount()` 调用并清空 disposer | 无既有钩子可合并 |
| `src/components/ComicViewer.vue` | Options API | 新增 `created()` 保存 disposer | 合并进既有 `beforeUnmount()`（约 L823） | 保留既有清理，disposer 追加 |
| `src/pages/video/VideoSelector.vue` | Options API（现无生命周期钩子） | 新增 `created()` 保存 disposer | 新增 `beforeUnmount()` 调用并清空 disposer | 无既有钩子可合并 |

统一约束（五个组件全部适用）：
- `created` 中 `this._releaseThemeLease = acquireThemeAssets()` **恰好一次**（取得幂等 disposer）；`beforeUnmount` 中调用并**清空** disposer **恰好一次**；两者一一对应。
- disposer 重复调用安全（幂等），不会误减其他消费者的租约。
- computed / getter（如 `getDefaultCover`、`resolveImage`）内**只读** `getThemePack()`，禁止调用 `acquireThemeAssets()` / `useThemePack()`。
- 每次 `resolveCover(type, { themeId: getThemePack() })` **显式传入当前 themeId/themePack**。
- 重复更新 props / resource / type **不得**触发重新 acquire（acquire 只在 created 一次；getThemePack 只读不注册）。
- 既有 `beforeUnmount` 若含其他清理逻辑（MediaCard/ResourceCard/ComicViewer 已确认存在），disposer 调用必须**追加合并**而非覆盖。

### B5 缩略图 / 编辑表单回退（onerror FSM 与默认占位）

| 类型 | 文件 | 职责 |
|---|---|---|
| 修改 | `src/composables/image/useImageCache.ts` | 8 处 → 可选 `fallbackCoverKey`（缺省 `manga`）+ `handleImageError` 接 FSM |
| 修改 | `src/composables/video/useVideoThumbnail.ts` | 5 处 → `resolveCover('video')`；`handleThumbnailError`/`handleThumbnailPreviewError` 接 FSM |
| 修改 | `src/utils/DisguiseManager.ts` | 无伪装图默认 → 通用封面 |
| 修改 | `src/components/ResourcesEditDialog.vue` | `getImageUrl` 空默认 → `resourceType` 可用时用之否则通用封面 |
| 修改 | `src/components/ResourceMetadataForm.vue` | `getImageUrl` 空默认 → 通用封面 |
| 新增测试 | `src/tests/round5a-cover-fallback.spec.ts` | 用户封面失效→主题→legacy→停止；同 URL 不重返回；每元素一次；双重失效隐藏；不写回模型/数据库 |

回滚：恢复 5 个文件。

**B5 各文件主题来源与调用边界（锁定，v4）**

| 文件 | 真实形态 | 主题来源设计 |
|---|---|---|
| `src/composables/image/useImageCache.ts` | Vue composable；在 GenericResourceView 的 `setup()` 内调用（已核实其 Options API `setup(props,{emit})` 为有效 scope） | composable 初始化时 `const themePack = getCurrentScope() ? useThemePack() : null` **一次**——scope 内 acquire + `onScopeDispose` 自动 release；scope 外（防御性）`themePack=null`，回退**一次性权威读取** `themePackForAppearance(appearanceManager.getAppearance()?.themeId)`，**不注册、不 acquire**。缺省封面键（缺省 `manga`）经当前 pack 调 `resolveCover` |
| `src/composables/video/useVideoThumbnail.ts` | Vue composable；在 GenericResourceView `setup()` 与 useVideoDuration（setup 内）调用 | 同上：`getCurrentScope()` 存在 → `useThemePack()` 一次 + 自动 release；否则一次性权威读取，不订阅。固定 `video` 封面键 |
| `src/utils/DisguiseManager.ts` | 普通单例模块（`export default new DisguiseManager()`），非 Vue composable | **禁止模块加载时 acquire、禁止永久持有监听器**。`getRandomDisguiseImage(originalPath, themeId?)`：`themeId` 缺省时在**单次调用内**读取权威状态 `themePackForAppearance(appearanceManager.getAppearance()?.themeId)`（无订阅、无生命周期）；默认图返回 `resolveCover('other', { themeId })`（通用封面）。模块保持 Vue-free |
| `src/components/ResourcesEditDialog.vue` | Options API，**已有 `setup(props)`**（L194，返回 formFields + 14 个 FormField 类，L230） | **合并进既有 setup**：在 setup 顶层 `const themePack = useThemePack()` 一次（自动 scope 释放），并**追加进既有 return**（不删除、不覆盖 formFields 等字段）；`getImageUrl` 经 `this.themePack`（自动解包）读取。**禁止**在 computed / getImageUrl 内重复 `useThemePack()` / acquire |
| `src/components/ResourceMetadataForm.vue` | Options API，**已有 `setup(props: any)`**（L100，返回 formFields + 12 个 FormField 类，L120） | 同上：在既有 setup 顶层 `const themePack = useThemePack()` 一次，**追加进既有 return**；getImageUrl 只读 `this.themePack` |

统一约束：**每个 acquire 必须有且只有一个对应 release**；`useThemePack()` 只在 composable/组件初始化调用一次；`getThemePack()` / `unref(themePack)` 为纯读，可在 getter 内使用但不得触发 acquire。

### B6 空状态语义接入 + 收口

| 类型 | 文件 | 职责 |
|---|---|---|
| 修改 | `src/components/common/AppStateBlock.vue` | 新增 `illustrationSemantic`（受限键）+ 可选 `themeId`；内部 `resolveThemeEmptyState`；非法/缺失仅隐藏插画，保留 title/desc/action/role |
| 修改 | `src/components/BaseView.vue` | 空态 `fun-empty-state` 的 `#icon` 槽：受信主题空态插画 `<img aria-hidden>`（empty→`library`、noResults→`search`），null 时回退现有 `AppIcon`；Options API acquire/release |
| 新增测试 | `src/tests/round5a-empty-state.spec.ts` | 全 3×8 矩阵；非法键；实时切换；无插画回退；AppStateBlock 拒绝任意 URL、保留文案/按钮/role |

回滚：恢复 AppStateBlock + BaseView。

**AppStateBlock 显式/隐式 themeId 行为（锁定，v5，支持动态切换）**

`AppStateBlock` 已有 `setup(props)`（L67）。实现用**幂等 lease disposer + 只读响应式 ref**，支持四种切换（初始隐式、初始显式、显式→undefined、undefined→显式），**不在 watch 回调内调用带 onScopeDispose 的 `useThemePack`**：

```ts
setup(props) {
  const themePackRef = getThemePackRef()                        // 只读模块 ref（不注册、不 acquire）
  let releaseLease: (() => void) | null = null                  // 隐式模式当前持有的 lease

  // 始终创建 computed：显式 prop → prop（归一化，非法回退 A）；隐式 → 模块只读 ref
  const resolvedPack = computed<BuiltinThemePack>(() =>
    props.themeId === undefined || props.themeId === null || props.themeId === ''
      ? themePackRef.value
      : themePackForAppearance(props.themeId))

  // 动态租约：进入隐式模式且无 lease 时 acquire；离开隐式模式时释放当前 lease
  watch(() => props.themeId, () => {
    const implicit = props.themeId === undefined || props.themeId === null || props.themeId === ''
    if (implicit) {
      if (!releaseLease) releaseLease = acquireThemeAssets()    // 幂等：已有 lease 不重复
    } else {
      if (releaseLease) { releaseLease(); releaseLease = null } // 释放并清空
    }
  }, { immediate: true })

  onScopeDispose(() => { if (releaseLease) { releaseLease(); releaseLease = null } })

  const illustration = computed(() => resolveThemeEmptyState(resolvedPack.value, props.illustrationSemantic))
  return { illustration, resolvedPack }
}
```

四种切换情况：

| 情况 | 行为 |
|---|---|
| 初始隐式，始终隐式 | `immediate` 进入隐式 → acquire 一次（1 lease）；卸载 → onScopeDispose 释放 → 计数归零 |
| 初始显式，始终显式 | `immediate` 为显式 → 不 acquire；卸载无 lease |
| 显式 → undefined | watch 触发隐式 → acquire（取得 1 个 lease） |
| undefined → 显式 | watch 触发显式 → 释放该 lease 并清空 |

保证（v5）：
1. 重复相同切换不重复 acquire/release（`releaseLease` 非空/为空守卫）。
2. `consumerCount` 不 < 0（disposer 幂等 + `Math.max(0,...)` 守卫）。
3. **显式 → 显式**只更新插画（computed 重算），**不改变 consumerCount**。
4. 非法显式 themeId → `themePackForAppearance` 回退 `'a'`；**不接受任意资产 URL**（只接受受限 `illustrationSemantic` 键，内部 resolver 产出受信 URL）。
5. 隐式模式插画随全局主题切换实时更新（`themePackRef.value` 响应式）。

**接线点锁定（真实代码）**：GenericResourceView **不改**（空态经 BaseView/fun-empty-state，无需改）；LibraryPageFrame **不改**（纯布局壳，无空态路径）；ResourceCollectionGrid **不改**（当前无任何页面消费者）。SponsorView **延期 5B**；App mark **延期 5B**。

---

## 11. 精确修改文件清单（总数与逐项一致）

### 11.1 新增源文件（3）

| # | 完整路径 | 批次 | 职责 |
|---|---|---|---|
| 1 | `src/utils/themeAssetIndex.ts` | B1 | 冻结索引 + 白名单 + 别名链 + 3×8 空态表 + 通用封面表 |
| 2 | `src/utils/coverFallback.ts` | B1 | onerror 有限状态机助手 |
| 3 | `src/composables/themeAssets/useThemeAssets.ts` | B3 | 响应式主题来源（引用计数 + unsubscribe） |

### 11.2 新增测试文件（6）

| # | 完整路径 | 批次 | 职责 |
|---|---|---|---|
| 1 | `src/tests/ui-framework/theme-asset-resolution.spec.ts` | B1 | 纯函数/安全矩阵 |
| 2 | `src/tests/ui-framework/theme-asset-inventory.spec.ts` | B2 | 三方对账 + 539 总数 |
| 3 | `src/tests/ui-framework/theme-asset-reactivity.spec.ts` | B3 | 监听器生命周期 spy 断言 |
| 4 | `src/tests/round5a-cover-migration.spec.ts` | B4 | 卡片/详情/查看器默认封面 + Anime |
| 5 | `src/tests/round5a-cover-fallback.spec.ts` | B5 | onerror FSM + 不写回 |
| 6 | `src/tests/round5a-empty-state.spec.ts` | B6 | 3×8 矩阵 + AppStateBlock 契约 |

### 11.3 修改文件（13）

| # | 完整路径 | 批次 | 职责 |
|---|---|---|---|
| 1 | `src/utils/themeRuntime.ts` | B1 | 扩展 resolver（只加导出，不动既有签名） |
| 2 | `src/components/MediaCard.vue` | B4 | 默认封面 + onerror FSM + acquire/release |
| 3 | `src/components/home/ResourceCard.vue` | B4 | 删硬表 → resolver + FSM |
| 4 | `src/components/DetailPanel.vue` | B4 | 3 处回退 + FSM |
| 5 | `src/components/ComicViewer.vue` | B4 | 4 处回退（manga）+ FSM |
| 6 | `src/pages/video/VideoSelector.vue` | B4 | 3 处回退（video）+ FSM |
| 7 | `src/composables/image/useImageCache.ts` | B5 | fallbackCoverKey + FSM |
| 8 | `src/composables/video/useVideoThumbnail.ts` | B5 | video 回退 + FSM |
| 9 | `src/utils/DisguiseManager.ts` | B5 | 通用封面默认 |
| 10 | `src/components/ResourcesEditDialog.vue` | B5 | getImageUrl 空默认 |
| 11 | `src/components/ResourceMetadataForm.vue` | B5 | getImageUrl 空默认 |
| 12 | `src/components/common/AppStateBlock.vue` | B6 | illustrationSemantic 能力 |
| 13 | `src/components/BaseView.vue` | B6 | 空态插图接入（fun-empty-state 图标槽） |

**核对**：新增源文件 3 + 新增测试文件 6 = 新增 9；修改 13。批次文件归属：B1(**2源**+1测试+1修改)、B2(1测试)、B3(1源+1测试)、B4(5修改+1测试)、B5(5修改+1测试)、B6(2修改+1测试)。

---

## 12. 测试矩阵与新增数量预估

| ID | 文件 | 断言要点 | 条数 |
|---|---|---|---|
| T-1 | theme-asset-inventory | 索引↔磁盘↔manifest；539；3×8 存在性；无索引外文件 | ~8 |
| T-2 | theme-asset-resolution | 安全矩阵；别名链；包级通用封面；纯函数显式 themeId | ~12 |
| T-3 | theme-asset-reactivity | §6 全量 + §6.1 + §6.2（多消费者注册一次/卸载清理/重挂载/晚到事件/泄漏/真实链/init 晚于挂载/SSR/Options API/明暗/孤立 ResourceCard、DetailPanel、ComicViewer 或 VideoSelector/卸载归零/prop 不增计数/DisguiseManager 不装监听/AppStateBlock 显式隐式四切换与幂等 disposer） | ~27 |
| T-4 | round5a-cover-migration | 5 组件默认封面；Anime→anime；用户封面优先；同实例切换；孤立 ResourcesEditDialog / ResourceMetadataForm setup 取得主题 ref；**既有 setup 返回字段未丢失** | ~16 |
| T-5 | round5a-cover-fallback | FSM 全分支；同 URL 跳过；不写回 | ~10 |
| T-6 | round5a-empty-state | 3×8 全矩阵；非法键；实时切换；无插画回退；拒绝任意 URL | ~10 |
| T-7 | 回归 | 既有 `ui-framework/*`、`theme-package-security`、`appearance-*`、`round4c-*`、`folder-cover-*` 全绿；全量 0 failed；Build；`tsc --noEmit` 与 35 条基线逐字节一致（新增 0 诊断）；Emoji 门禁；`git diff --check` | — |

**新增测试合计约 83 条**（6 份新 spec；T-1~T-6 = 8+12+27+16+10+10）。全量基线：204 files / 4185 passed / 5 skipped / 0 failed（Round 4C-Fix 口径）；实施轮实测并如实记录（含环境计时波动单独复跑）。

---

## 13. Windows Electron 手工验证清单（5B 承接）

1. A/B/D 三主题 10 类默认封面 + 未知通用封面；缩略图/详情不破图、不裁切、不遮挡文字。
2. Anime→`anime`；soft/website/other 语义修正观感。
3. A 包通用封面（archive）的"通用感"（若 5B 判定不中性可改 A 包为 `image`，纯视觉、不改安全/回退）。
4. 空状态插画：动态资源页空态有插画且文案/按钮仍在；三包键名差异映射正确；明暗对比度。
5. **A→B→D→A 与明暗切换**：已打开页面封面/空态即时更新，无闪烁、无白图、无需刷新。
6. 用户背景（user）与 A/B/D 主题背景（theme）叠加优先级；取消/恢复默认。
7. 100/125/150/200% 缩放、宽窄窗口、四语言长文案、`prefers-reduced-motion`、D 角色不遮挡可点击控件。
8. 无法截图项如实标注"未人工验证"，不得用结构测试冒充视觉验收。

---

## 14. 不做事项

1. 不修改任何 `src/configs/resources/*.ts`；`getDefaultIcon()` 保留 legacy。
2. 不修改/重新生成/覆盖/复制 `public/themes/{a,b,d}` 任何文件或 manifest。
3. 不创建第二套主题运行时/图标组件/工作区外壳/解析链。
4. 不删除或改写 `themeAssetContract.ts`；不扩展其路径方案。
5. 不修改 MediaGroup / ResourcePackage 数据语义。
6. 不新增用户主题资产 serving 协议；用户主题 covers/background 保持已验证元数据，不渲染。
7. 不引入新用户路径放行门；用户封面范围与现状一致。
8. 不替换侧栏产品 Logo；App mark 本轮不接线（延期 5B）。
9. 不把装饰资产硬接 UI；媒体组卡片不强行加图。
10. 空状态插画不替代文案/错误码/操作按钮；不接受任意 URL。
11. 不写回用户路径/resolvedPath/失败 URL 到模型或数据库。
12. 不做 renderer 常驻匿名监听器（方案 A 锁定）；不改 `useAppearance` 单例。
13. 不进入 Round 5B / 第 22 / 第 23 阶段。
14. 禁止 commit / push / publish / PR / reset / checkout / restore / stash / clean / 依赖安装 / SaveData 访问 / macOS 工作。

---

## 15. 最终冻结范围

| 项 | 数量 | 明细 |
|---|---|---|
| 新增源文件 | **3** | themeAssetIndex.ts、coverFallback.ts、useThemeAssets.ts |
| 新增测试文件 | **6** | theme-asset-resolution / theme-asset-inventory / theme-asset-reactivity / round5a-cover-migration / round5a-cover-fallback / round5a-empty-state（.spec.ts） |
| 修改文件 | **13** | themeRuntime.ts、MediaCard、home/ResourceCard、DetailPanel、ComicViewer、VideoSelector、useImageCache、useVideoThumbnail、DisguiseManager、ResourcesEditDialog、ResourceMetadataForm、AppStateBlock、BaseView（完整路径见 §11.3） |
| 新增测试合计 | ~83 条 | T-1~T-6（8+12+27+16+10+10） |
| 不修改列表 | — | `src/configs/resources/**`、`public/themes/**`、`src/utils/themeAssetContract.ts`、`AdaptiveThemeIcon.vue`、`useAppearance.ts`、`useLogicalIconVariant.ts`、`abd.css`、`AdaptiveWorkspaceShell.vue`、`GenericResourceView.vue`、`LibraryPageFrame.vue`、`ResourceCollectionGrid.vue`、`BaseView` 之外的所有页面、`src/fun-ui/**`、`electron/**`、IPC、preload、package.json/lock、MediaGroup/ResourcePackage 类型 |
| 延期到 Round 5B 的明确事项 | 5 项 | ① SponsorView 封面迁移；② App mark 接线；③ 8 个直接使用 AppStateBlock 页面的空态语义键直连（Home/Search/Favorites/CategoryCenter/CategoryResource/Database/Recent/ResourceView）；④ 动态资源页 folder 语义空态插画细化；⑤ 装饰资产 UI 接线与 A 包通用封面视觉定夺 |

---

## 16. 风险与兼容策略

| 风险 | 说明 | 缓解 |
|---|---|---|
| 监听器生命周期回归 | 引用计数/重新播种出错导致泄漏或漏更新 | T-3 spy 全量覆盖；`__resetForTest` 防跨测试泄漏 |
| Options API 误在 getter 内 acquire | 重复注册 | 只提供 `acquireThemeAssets`（返回幂等 disposer）/`getThemePackRef`/`getThemePack`（纯读），getter 内不可 acquire；代码审查 |
| 模型层依赖回潮 | 新代码误 import themeRuntime 到模型 | `configs/resources` 零修改 + T-7 回归 |
| Anime 误回 video | 仍走 constructor | 展示链只按 type/resourceType/pageId；T-4 断言 |
| onerror 死循环/重复 URL | 回退无界 | `data-cover-fallback-step` 有界 FSM；T-5 |
| 空状态键名拼接破图 | 语义→文件无表 | 3×8 冻结表 + 存在性测试；非法键隐藏插画 |
| BaseView 空态改动影响范围 | 共享大组件 | 仅改 `#icon` 槽内容（fun-empty-state 的 title/desc/button 不动）；T-6 + T-7 回归 |
| 三包封面键差异 | 直拼破图 | 别名链 + 包级通用封面 + T-2 |
| manifest 漂移 | 对账失效 | T-1 持续守护，以磁盘为准 |
| tsc 35 条历史诊断 | 新增诊断 | 新代码严格类型，`tsc` diff 基线比对 |
| 推荐性能计时波动 | 假阳性 | 沿用单独复跑流程 |

---

## 17. 结论与停止声明

Round 5A 设计已修订为 **v5** 并覆盖保存。相对 v4 的实质变更：

1. **监听器生命周期锁定方案 A（唯一方案）**：复用 `appearanceManager.onAppearanceChanged()` 的 unsubscribe，引用计数注册/释放；无 renderer 常驻匿名监听器；重新挂载从 `getAppearance().themeId` 重新播种；覆盖多消费者/卸载清理/晚到事件/重挂载/跨测试泄漏/SSR/init 时序/HMR/resetModules 全部场景并有 spy 测试（§5–§6）。
2. **精确文件清单**：新增源 3、新增测试 6、修改 13，逐项列出且与 B1–B6 一一对应（§10–§11）。
3. **B6 接线点按真实代码锁定**：AppStateBlock + BaseView（fun-empty-state 图标槽）；GenericResourceView / LibraryPageFrame / ResourceCollectionGrid 均不改（给出真实原因）。
4. **本轮延期决定**：SponsorView 封面迁移、App mark 接线、8 页面空态语义键直连 → 明确延期 5B。
5. 末尾给出「最终冻结范围」（§15）。
6. **v4 小范围闭环**：补齐 B4/B5 逐文件监听租约与主题来源、AppStateBlock 显式/隐式 themeId 行为、8 条孤立消费者测试、修正 B1 批次计数文字；文件范围与 v3 完全一致（新增源 3、测试 6、修改 13）。
7. **v5 两项闭环**：① 修正两个编辑组件的真实 setup 结构（`ResourcesEditDialog.vue:194` / `ResourceMetadataForm.vue:100` 已有 setup，改为顶层一次 `useThemePack()` + 合并进既有 return，不再写"新增 setup"）；② `acquireThemeAssets()` 改为返回**幂等 lease disposer** + 新增 `getThemePackRef()`，支撑 AppStateBlock 显式/隐式 themeId 四种动态切换；相应新增/修订测试 10 条（§6.2）。文件范围与 v4 完全一致（新增源 3、测试 6、修改 13）。

按任务约束：**完成修订后立即停止，不实施代码**。等待 Codex 对 Round 5A v5 设计再次验收；验收通过后再进入 5A 实施（每批单独验收），再进入 5B 视觉验收。本报告不构成任何代码修改。
