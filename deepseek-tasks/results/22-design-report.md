# 第 22 阶段 Round 22A v2 — TypeScript 诊断处置、死代码收敛与模块化实施前设计（修订版）

报告日期：2026-08-16
任务编号：GRM-P22A-V2-20260816-01
范围：仅修订设计报告与 CURRENT-STATE.md。**未修改任何产品代码**，未开始 Round 22B，未运行全量测试或 Build。
v1 结论已被 Codex 验收标记为"暂不批准"；本 v2 修正 v1 的三处错误：旧媒体 composable 可达性判断、useImageAlbum 根因与修法、Round 22B 性质与批次。

---

## 1. 执行摘要（v2）

1. **TypeScript 基线复测**：真实执行 npx tsc --noEmit --pretty false → 退出码 **2**，**35 条诊断**，**22 个文件**。与 v1 冻结表一致。

2. **旧媒体代码生产可达性（本 v2 核心修正）**：逐文件真实扫描后，35 条诊断中**至少 22 条位于零调用方的死代码**。v1 错误地把 11 个旧 composable 全部当作"注入 GenericResourceView/旧资源视图"的在用代码；实际只有 useVideoFolder、useVideoPlayback、VideoManager 生产可达，useAudioPlayback 仅测试可达，其余旧 audio/novel/video/image composable 与 AudioManager/NovelManager 全部无任何调用方。

3. **不需要新增 4 套类型文件**：只需 **types/video.ts**（Video、VideoFolder、FolderVideo，供两个生产 video composable）与**最小 types/audio.ts**（仅 Audio 接口，供仅测试可达的 useAudioPlayback）。types/novel.ts 与 types/image.ts **不需要**（其消费方均为死代码）。

4. **useImageAlbum 根因与修法**：v1 的"AlbumUpdates DTO"不成立。真实根因是 ref<Manga[]> 的 Vue 深层 UnwrapRef 把 Manga 类实例在**类型层**降级为结构对象（丢失 protected generateId/extractSaveableFields），运行时代码其实仍是 Manga 实例。推荐**结构接口方案**（见 §4），不选 shallowRef（会破坏 ResourceField.value 深层响应）。

5. **Round 22B 更名**为"行为保持型 TypeScript 修复与死代码收敛"，分 3 批，统一使用非交互门禁 npm run test:run。不再称"纯类型、运行时零修改"。

6. **useGameFilter.ts 直接决定删除**（零调用方，见 §5），不再留作待审批问题。

7. **数据与 Git 安全**：database.db 指纹、HEAD、push 安全配置全程未变（见 §2）。

---

## 2. 实际基线（本轮真实命令输出）

### 2.1 TypeScript

npx tsc --noEmit --pretty false → **退出码 2**，**35 条诊断**，**22 文件**，0 语法错误。35 条明细与 v1 冻结表逐条一致（见 §6 逐条处置表，含行号/错误码/根因/可达性/处置）。

### 2.2 Git 与安全

| 项 | 值 |
|---|---|
| HEAD | 4643cb00e9717c13cdae53de51c5aa62c31c86a2 |
| origin.pushurl | DISABLED |
| push.default | nothing |
| git diff --check | 干净（仅既有 CRLF warning） |

### 2.3 真实 database.db（只读元数据 + 哈希）

| 项 | 值 |
|---|---|
| SHA-256 | 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D |
| 大小 | 446464 bytes |
| UTC 修改时间 | 2026-08-12T14:35:13.0684147Z |

### 2.4 本轮未运行全量测试与 Build

本轮仅设计；全量/定向测试与 Build 列为 Round 22B/C/D 的验收门禁（见 §10、§11）。真实 SaveData 未被测试访问。

---

## 3. 旧媒体代码生产可达性矩阵（15 文件 + 补充）

> 扫描方法：对每个导出标识做单词边界 grep（排除 useGameRunning 误配 useGameRunningStore 之类子串假阳性），覆盖 src/ 全部静态 import、动态 import、字符串路径，以及 electron/configs/shared/scripts/public 的字符串/注册表引用；测试文件单独区分。结论：**无动态 import、无字符串路径/路由/配置/注册表调用方**（除 VideoManager 经 CollectionsView 静态 import 外）。

| 文件 | 静态 import 调用方 | 动态 import | 字符串/路由/注册表 | 测试调用方 | 生产可达 | 仅测试可达 | 完全不可达 | Round 22B 处置 | 删除需更新的测试/导出 | 保留所需类型声明 |
|---|---|---|---|---|---|---|---|---|---|---|
| useAudioManagement.ts | 无 | 无 | 无 | 无 | 否 | 否 | 是 | **删除** | 无 | 不需要 |
| useAudioFilter.ts | 无 | 无 | 无 | 无 | 否 | 否 | 是 | **删除** | 无 | 不需要 |
| useAudioDragDrop.ts | 无 | 无 | 无 | 无 | 否 | 否 | 是 | **删除** | 无 | 不需要 |
| useAudioPlayback.ts | 无（生产） | 无 | 无 | media-playback-entry-guard.spec.ts（import） | 否 | 是 | 否 | **保留** | 若删除：移除该测试 4 个音频用例 | types/audio.ts 的 Audio（最小） |
| useNovelManagement.ts | 无 | 无 | 无 | 无 | 否 | 否 | 是 | **删除** | 无 | 不需要 |
| useNovelFilter.ts | 无 | 无 | 无 | 无 | 否 | 否 | 是 | **删除** | 无 | 不需要 |
| useVideoManagement.ts | 无 | 无 | 无 | 无 | 否 | 否 | 是 | **删除** | 无 | 不需要 |
| useVideoFilter.ts | 无 | 无 | 无 | 无 | 否 | 否 | 是 | **删除** | 无 | 不需要 |
| useVideoDragDrop.ts | 无 | 无 | 无 | 无 | 否 | 否 | 是 | **删除** | 无 | 不需要 |
| useVideoFolder.ts | GenericResourceView.vue | 无 | 无 | 无 | **是** | 否 | 否 | **保留+修复** | 无 | types/video.ts 的 VideoFolder、FolderVideo |
| useVideoPlayback.ts | GenericResourceView.vue、ResourceActionHandlers.ts | 无 | 无 | media-playback-entry-guard.spec.ts | **是** | 否 | 否 | **保留+修复** | 无 | types/video.ts 的 Video |
| useImageDragDrop.ts | 无 | 无 | 无 | 无 | 否 | 否 | 是 | **删除** | 无 | 不需要 |
| AudioManager.ts | useAudioManagement.ts（本身死） | 无 | 无 | 无 | 否 | 否 | 是 | **删除** | 无 | 不需要 |
| VideoManager.ts | CollectionsView.vue（生产）+ useVideoManagement.ts（死） | 无 | 无 | favorites-view-sync.spec.ts | **是** | 否 | 否 | **保留**（无 tsc 错误） | 无 | types/video.ts 描述其形状 |
| NovelManager.ts | useNovelManagement.ts（本身死） | 无 | 无 | 无 | 否 | 否 | 是 | **删除** | 无 | 不需要 |

### 3.1 补充：非 15 文件清单内的其他出错文件可达性

| 文件 | 生产调用方 | 测试调用方 | 可达性 | 处置 |
|---|---|---|---|---|
| useGameDragAndDrop.ts | 无 | 无 | 完全不可达 | 删除 |
| useGameFilter.ts | 无 | 无 | 完全不可达 | 删除 |
| useGamePlayTime.ts | 无 | 无 | 完全不可达 | 删除 |
| useGameRunning.ts（composable，非 Pinia useGameRunningStore） | 无 | 无 | 完全不可达 | 删除 |
| useImageAlbum.ts | 无 | 无 | 完全不可达 | 保留修复（见 §4）或删除 |
| useImageFilter.ts | 无 | 无 | 完全不可达 | 删除 |
| useResourceDragDrop.ts | 无 | 无 | 完全不可达 | 删除 |
| useResourceFilter.ts | GenericResourceView.vue、filterLibrary.ts、useGameFilter.ts（死） | favorites-filter.spec.ts | 生产可达 | 保留修复 |
| createResourcePage.ts | GenericResourceView.vue、useResourcePage.ts | 无 | 生产可达 | 保留修复 |
| NotificationService.ts | 全应用（App.vue、各 composable/组件） | 多 | 生产可达 | 保留修复 |

### 3.2 类型文件范围结论

| 类型文件 | 是否需要 | 依据 |
|---|---|---|
| types/video.ts | **需要** | useVideoFolder、useVideoPlayback 为生产调用方；需 Video、VideoFolder、FolderVideo |
| types/audio.ts | **需要（最小）** | useAudioPlayback 仅测试可达但仍被守卫契约测试引用；仅需 Audio 一个接口 |
| types/novel.ts | **不需要** | useNovelFilter、useNovelManagement 均死，删除后无消费方 |
| types/image.ts | **不需要** | useImageDragDrop 死；useImageAlbum/useImageFilter 用 @resources/manga.ts 而非 types/image |

> 关键修正：v1 提出的"新增 4 套 legacy interface、11 个 composable 全部保留"作废。实际只新增 2 个类型文件，其中 audio 是最小单接口。死代码（22 条诊断）通过删除消除，不为死代码扩建类型体系。

---

## 4. useImageAlbum 两个错误的根因与唯一推荐方案

### 4.1 真实根因（v1 修正）

- 错误 1（TS2345 @277）：refreshAlbumPages(target) 中 target 来自 albums.value[index]，而 albums = ref<Manga[]>([])。Vue 的 ref 对类实例做**深层 reactive 代理**，TypeScript 的 UnwrapRef<Manga> 把 Manga 在**类型层**映射为纯结构对象（每个 ResourceField 被展开为 {value, defaultValue, saveable, editType}），并**丢弃 protected 成员 generateId/extractSaveableFields**。因此参数类型 Manga（类实例）不匹配，报"missing generateId, extractSaveableFields"。注意：运行时代码 target 仍是 Manga 实例（reactive Proxy 保持原型链，instanceof Manga 仍为 true），这纯粹是类型层错位。
- 错误 2（TS2322 @359）：album.fileExists = true 把 boolean 赋给 ResourceField<boolean>，应为 album.fileExists.value = true。
- 附带问题：updateAlbum(id, updates: Partial<Manga> | any) 违反"禁止 any"。

### 4.2 三方案比较

| 维度 | 方案 1：shallowRef<Manga[]> | 方案 2：refreshAlbumPages 收窄为安全结构接口 | 方案 3（其他）：markRaw + ref |
|---|---|---|---|
| albums.value 数组响应性 | 仅 .value 整体替换触发 | 保持（ref 深层响应） | 保持 |
| ResourceField.value 更新触发界面 | **不触发**（浅层不追踪嵌套） | 触发 | 触发 |
| push/splice | 需手动 triggerRef 或整体重赋 | 自动 | 自动 |
| 整体替换数组 | 触发 | 触发 | 触发 |
| 是否保持 instanceof Manga（运行时） | 保持 | 保持（Proxy 不破坏原型） | 保持 |
| 类型层 target 是否仍是 Manga | 是（不再 UnwrapRef） | 否（参数改为结构接口，避免要求类身份） | 是 |
| 影响 getSaveData/saveAlbums | 无 | 无 | 无 |
| 改变现有运行时行为 | **是**（丢深层响应，需补 triggerRef，易漏） | 否（纯类型签名） | 是（markRaw 需额外维护） |
| 对现有调用方影响 | 大（编辑响应失效风险） | 小（仅 refreshAlbumPages 参数类型） | 中 |
| 所需测试 | 响应性回归 + triggerRef 全路径 | 实例保持 + 字段更新 + 刷新页数/封面 | 与方案 1 类似 |

### 4.3 唯一推荐方案：方案 2（安全结构接口）

**推荐方案 2**，理由：它是纯类型级修复，不改变 ref<Manga[]> 的深层响应性，ResourceField.value 读写继续触发界面更新，instanceof Manga 与 getSaveData/saveAlbums 保存链完全不变，运行时行为零变化。

**明确不选 shallowRef**：本代码库的资源编辑依赖"album.name.value = x 即时驱动界面"，shallowRef 会静默破坏这一深层响应，且 push/splice 需手工 triggerRef，回归风险高。

具体改动（Round 22B 批 3）：

1. 定义 refreshAlbumPages 只需要的安全结构接口（3 个字段，无索引签名、无 unknown as）：
   - src/composables/image/useImageAlbum.ts 内新增 interface AlbumPageView { resourcePath: ResourceField<string>; coverPath: ResourceField<string>; pagesCount: ResourceField<number> }。
   - refreshAlbumPages(album: AlbumPageView)。
2. album.fileExists = true 改为 album.fileExists.value = true。
3. updateAlbum 形参改为明确 DTO：

```ts
// 只允许编辑的字段，全部为**原始值**（不是 ResourceField，不含 any，无索引签名）
interface AlbumUpdateInput {
  name?: string
  author?: string
  description?: string
  tags?: string[]
  resourcePath?: string
  coverPath?: string
  rating?: number
  comment?: string
  isFavorite?: boolean
}
```

   - updateAlbum(id: string, updates: AlbumUpdateInput)。函数体去掉 extractPrimitiveValue/?.value 解包（输入已是原始值），直接 target.name.value = updates.name?.trim() 等；删除 folderPath/cover 两个遗留别名分支（useImageAlbum 零调用方，无需兼容）。

### 4.4 测试规划（不访问真实 SaveData，用 :memory:/临时数据）

- 从 JSON 加载后 albums.value 元素仍是 Manga 实例（instanceof Manga，经 Manga.fromJSON）。
- 更新 name/author/tags/resourcePath/coverPath/rating/comment/isFavorite 各字段正确写入对应 ResourceField.value。
- ResourceField.value 更新可被 watch/组件观察到（浅 mount 或 watchEffect 断言）。
- 更换 resourcePath 后 refreshAlbumPages 重算 pagesCount（mock window.electronAPI.listImageFiles）。
- 单图模式（图片扩展名）封面 = resourcePath。
- fileExists 正确写 .value。
- saveAlbums（getSaveData）不丢字段（id/resourceType/name/description/author/tags/resourcePath/coverPath/visitedSessions/addedDate/rating/comment/isFavorite/storageBinding/parentFolderId 全量往返）。
- 建议测试文件 src/tests/useImageAlbum.spec.ts（新建，若 useImageAlbum 最终保留；见 §6 处置表备注）。

---

## 5. useGameFilter.ts 去留决定（直接决定，不再留作待审批）

真实扫描结果：

- 标识 useGameFilter：单词边界 grep 仅命中 useGameFilter.ts 自身；无任何静态 import、无动态 import。
- 标识 PageConfigWithFilter：仅命中 useGameFilter.ts（3 处，含自 re-export）；无其他文件引用。
- 字符串路径/路由/注册表：无。

**决定：Round 22B 批 1 删除 src/composables/game/useGameFilter.ts。** 无需更新任何测试或导出（无外部引用）。该文件已标记 @deprecated，其 TS2305（PageConfigWithFilter 未导出）随删除自然消失。

---

## 6. 35 条 TypeScript 诊断逐条处置表

> 处置标记：删除=删除零调用方死代码后自然消失；修复=保留文件并修复；连带=被另一项修复消除。"预期剩余"为按批累计的剩余诊断数（从 35 递减到 0）。

### 批 1：删除死代码（消除 22 条）

| # | 文件:行 | 错误码 | 当前根因 | 可达性 | 处置 | 运行时 | 测试 | 预期剩余 |
|---|---|---|---|---|---|---|---|---|
| 1 | audio/useAudioDragDrop.ts:7 | TS2307 | 缺 types/audio | 死 | 删除 | 否 | 无 | 34 |
| 2 | audio/useAudioFilter.ts:6 | TS2307 | 缺 types/audio | 死 | 删除 | 否 | 无 | 33 |
| 3 | audio/useAudioManagement.ts:8 | TS2307 | 缺 types/audio | 死 | 删除 | 否 | 无 | 32 |
| 4 | game/useGameDragAndDrop.ts:60 | TS2339 | GameDragDropOptions 缺 games | 死 | 删除 | 否 | 无 | 31 |
| 5 | game/useGameFilter.ts:5 | TS2305 | PageConfigWithFilter 未导出 | 死 | 删除 | 否 | 无 | 30 |
| 6 | game/useGamePlayTime.ts:26 | TS2339 | Game 无 executablePath | 死 | 删除 | 否 | 无 | 29 |
| 7 | game/useGamePlayTime.ts:35 | TS2345 | id ResourceField 当 string | 死 | 删除 | 否 | 无 | 28 |
| 8 | game/useGamePlayTime.ts:64 | TS2365 | + 作用于 ResourceField | 死 | 删除 | 否 | 无 | 27 |
| 9 | game/useGamePlayTime.ts:72 | TS2365 | > 作用于 ResourceField | 死 | 删除 | 否 | 无 | 26 |
| 10 | game/useGameRunning.ts:23 | TS2345 | id ResourceField 当 string | 死 | 删除 | 否 | 无 | 25 |
| 11 | game/useGameRunning.ts:71 | TS2367 | ResourceField===string | 死 | 删除 | 否 | 无 | 24 |
| 12 | image/useImageDragDrop.ts:10 | TS2307 | 缺 types/image | 死 | 删除 | 否 | 无 | 23 |
| 13 | image/useImageFilter.ts:161 | TS2551 | lastViewed getter 取 .value | 死 | 删除 | 否 | 无 | 22 |
| 14 | image/useImageFilter.ts:162 | TS2551 | 同上 | 死 | 删除 | 否 | 无 | 21 |
| 15 | image/useImageFilter.ts:163 | TS2551 | viewCount getter 取 .value | 死 | 删除 | 否 | 无 | 20 |
| 16 | image/useImageFilter.ts:164 | TS2551 | 同上 | 死 | 删除 | 否 | 无 | 19 |
| 17 | novel/useNovelFilter.ts:6 | TS2307 | 缺 types/novel | 死 | 删除 | 否 | 无 | 18 |
| 18 | novel/useNovelManagement.ts:8 | TS2307 | 缺 types/novel | 死 | 删除 | 否 | 无 | 17 |
| 19 | useResourceDragDrop.ts:67 | TS2339 | EventTarget 无 contains | 死 | 删除 | 否 | 无 | 16 |
| 20 | video/useVideoDragDrop.ts:7 | TS2307 | 缺 types/video | 死 | 删除 | 否 | 无 | 15 |
| 21 | video/useVideoFilter.ts:6 | TS2307 | 缺 types/video | 死 | 删除 | 否 | 无 | 14 |
| 22 | video/useVideoManagement.ts:8 | TS2307 | 缺 types/video | 死 | 删除 | 否 | 无 | 13 |

### 批 2：新增类型文件 + 纯类型契约修复（消除 11 条）

| # | 文件:行 | 错误码 | 当前根因 | 可达性 | 处置 | 运行时 | 测试 | 预期剩余 |
|---|---|---|---|---|---|---|---|---|
| 23 | video/useVideoFolder.ts:9 | TS2307 | 缺 types/video | 生产 | 保留+新增 types/video.ts | 否 | 复用 media-group-grv-integration、folder-videos 相关 | 12 |
| 24 | video/useVideoPlayback.ts:8 | TS2307 | 缺 types/video | 生产 | 保留+新增 types/video.ts | 否 | 复用 media-playback-entry-guard | 11 |
| 25 | audio/useAudioPlayback.ts:8 | TS2307 | 缺 types/audio | 仅测试 | 保留+新增最小 types/audio.ts | 否 | 复用 media-playback-entry-guard | 10 |
| 26 | createResourcePage.ts:91 | TS2345 | defaultPageSize 可选 vs 必填 | 生产 | usePagination 形参改可选 | 否 | 补 usePagination 缺省回退 20 | 9 |
| 27 | useResourceFilter.ts:244 | TS2349 | fieldAccessor 联合不可调用 | 生产 | ResolvedFilterConfig 收窄 | 否 | 复用 favorites-filter | 8 |
| 28 | useResourceFilter.ts:285 | TS2349 | 同上 | 生产 | 同上 | 否 | 同上 | 7 |
| 29 | useResourceFilter.ts:333 | TS2349 | 同上 | 生产 | 同上 | 否 | 同上 | 6 |
| 30 | NotificationService.ts:37 | TS2339 | options.silent 于 {} | 生产 | NotificationOptions 接口 | 否 | 补 silent 语义 1 例 | 5 |
| 31 | NotificationService.ts:47 | TS2339 | 同上 | 生产 | 同上 | 否 | 同上 | 4 |
| 32 | NotificationService.ts:57 | TS2339 | 同上 | 生产 | 同上 | 否 | 同上 | 3 |
| 33 | NotificationService.ts:67 | TS2339 | 同上 | 生产 | 同上 | 否 | 同上 | 2 |

### 批 3：useImageAlbum 行为保持型修复（消除 2 条）

| # | 文件:行 | 错误码 | 当前根因 | 可达性 | 处置 | 运行时 | 测试 | 预期剩余 |
|---|---|---|---|---|---|---|---|---|
| 34 | image/useImageAlbum.ts:277 | TS2345 | UnwrapRef 结构对象 vs Manga 类 | 死（0 调用方） | 结构接口 AlbumPageView（§4） | 是（类型签名） | useImageAlbum.spec（§4.4） | 1 |
| 35 | image/useImageAlbum.ts:359 | TS2322 | boolean 赋给 ResourceField | 死（0 调用方） | fileExists.value = true | 是 | 同上 | 0 |

> 备注：useImageAlbum 与 useImageFilter 实测零调用方。useImageFilter 已按死代码删除（批 1）；useImageAlbum 按第 2 节要求给出保留修复方案（批 3）。若 Codex 确认 useImageAlbum 也属死代码，则批 3 可改为"删除 useImageAlbum.ts"（同样消除 2 条、预期剩余 0），更符合"不为死代码扩建类型"的原则；此点已在 §12 待审批问题中列明。

---

## 7. Round 22B（修订）：行为保持型 TypeScript 修复与死代码收敛

> v1 的"纯类型修复、运行时零修改"表述作废。本轮会修改运行时代码（删除死代码、fileExists.value 写入、类型签名收窄），但**必须保持所有可达代码的行为不变**，故名"行为保持型"。所有非交互全量门禁统一使用 **npm run test:run**，不使用交互式 npm test。

### 批 1：死代码删除（消除 22 条，预期剩余 13）

- 允许修改文件（删除，共 17 个）：useAudioDragDrop.ts、useAudioFilter.ts、useAudioManagement.ts、useGameDragAndDrop.ts、useGameFilter.ts、useGamePlayTime.ts、useGameRunning.ts、useImageDragDrop.ts、useImageFilter.ts、useNovelFilter.ts、useNovelManagement.ts、useResourceDragDrop.ts、useVideoDragDrop.ts、useVideoFilter.ts、useVideoManagement.ts、utils/AudioManager.ts、utils/NovelManager.ts（路径前缀 src/composables/ 或 src/utils/）。
- 禁止修改文件：App.vue、GenericResourceView.vue、ResourceActionHandlers.ts、CollectionsView.vue、VideoManager.ts 及所有其余生产/测试/配置/主题/桌宠文件。
- 预计消除：§6 批 1 的 22 条（#1-22）。
- 预计剩余：13。
- 定向测试：无新增（零调用方，无测试引用）。删除前先只读 grep 复核每个导出标识无引用。
- 非交互全量：npm run test:run（须通过）。
- tsc 门禁：npx tsc --noEmit --pretty false 预期剩 13。
- Build 门禁：npm run build 通过。
- 数据库指纹复验：SHA-256/大小/UTC 前后一致。
- 回滚边界：恢复 17 个被删文件（git diff 对照，不 reset/checkout）。

### 批 2：新增类型文件 + 纯类型契约修复（消除 11 条，预期剩余 2）

- 允许修改文件：新增 src/types/video.ts、src/types/audio.ts；修改 src/composables/usePagination.ts、src/types/filter.ts、src/composables/useResourceFilter.ts、src/utils/NotificationService.ts。
- 禁止修改文件：useVideoFolder.ts / useVideoPlayback.ts / useAudioPlayback.ts（import 已就位，无需改）；所有组件、路由、IPC、数据库、主题、桌宠。
- 预计消除：§6 批 2 的 11 条（#23-33）。
- 预计剩余：2。
- 定向测试：notification-options.spec（silent 语义 1 例）、usePagination 缺省 defaultPageSize 回退 20、favorites-filter（筛选收窄回归）、media-playback-entry-guard（video/audio 类型闭环）。
- 非交互全量：npm run test:run。
- tsc 门禁：剩 2。
- Build 门禁：通过。
- 数据库指纹复验：一致。
- 回滚边界：撤销 2 个类型文件与 3 处类型修改。

### 批 3：useImageAlbum 行为保持型修复（消除 2 条，预期剩余 0）

- 允许修改文件：src/composables/image/useImageAlbum.ts（AlbumPageView 结构接口、fileExists.value、AlbumUpdateInput DTO）；新增 src/tests/useImageAlbum.spec.ts。
- 禁止修改文件：其余生产代码、主题、桌宠、数据库。
- 预计消除：§6 批 3 的 2 条（#34-35）。
- 预计剩余：0。
- 定向测试：useImageAlbum.spec（§4.4 全列：实例保持、字段更新、响应观察、刷新页数、单图封面、fileExists、saveAlbums 不丢字段）。
- 非交互全量：npm run test:run。
- tsc 门禁：npx tsc --noEmit --pretty false 退出码 0。
- Build 门禁：通过。
- 数据库指纹复验：一致。
- 回滚边界：撤销 useImageAlbum.ts 修改与新增测试。

> 备选：若 Codex 批准 §12 问题 1（useImageAlbum 也按死代码删除），则批 3 改为"删除 useImageAlbum.ts"，无新增测试，同样消除 2 条、剩余 0，且更符合"不为死代码扩建类型"。

---

## 8. Round 22C（保留 v1，不变）：核心视图模块化

保留 v1 §10.2 全部内容，要点重述：

- 前置：Round 22B 通过（tsc 0）。
- 一次迁移一个状态所有者或功能边界；每步保留适配层 + 独立测试；禁止一次性重写 GenericResourceView；禁止同时大改 App.vue + GenericResourceView + SearchView。
- 批次：① 消除游戏运行状态双份（App.vue data 与 Pinia useGameRunningStore 二选一为唯一）+ 批量导入 coordinator 单例化；② App.vue → useNavigation + useAppShell + useBackgroundTasks；③ GenericResourceView → useResourceCollection + useDetailPanelState；④ GenericResourceView → useMediaGroupDialogs + useResourceViewers；⑤ SettingsView/GlobalAudioPlayer/DetailPanel/ResourceActionHandlers 瘦身。
- 保留：AppPageHeader、AdaptiveWorkspaceShell、页面内 FilterSidebar、LibraryPageFrame、A/B/D 主题运行时、StorageBinding 打开前守卫、批量导入 coordinator、文件夹树、分类/收藏、资源组、相似推荐、preload/IPC 契约。
- 禁止重新引入：App.vue 全局双页头/双筛选栏、右栏批量导入分类器、旧橙黄主题、商务仪表盘、Emoji 图标、多份相同状态、绕过守卫打开资源。
- 门禁：定向 + 全量 npm run test:run + tsc 0 + Build + 指纹复验。

---

## 9. Round 22D（保留 v1，不变）：设计系统基础

仅建立字体/间距/圆角/阴影/毛玻璃/层级/动画/focus-visible/44×44 目标/100-200% 缩放/窄窗口断点 token；不提前做第 23 阶段业务页视觉重做；不改 A/B/D 角色资产。门禁：token 契约测试 + 缩放/断点测试 + 全量 npm run test:run + tsc 0 + Build。

---

## 10. 状态所有权地图 / IPC 链路 / 超大文件拆分边界（保留 v1 正确内容）

以下内容在 v1 报告中已经 Codex 确认正确，本 v2 原样保留，不在此重复展开：

1. **状态所有权地图**（v1 §5）：App.vue 各状态（导航/标签页/侧栏/lastView/批量导入 coordinator/全局对话框/主题外观/插盘/全局音频/游戏运行/应用时长/自动备份/生命周期监听）的所有者、写入者、读取者、生命周期、持久化、重复所有权、异步取消、清理位置、迁移后唯一所有者；路由、GenericResourceView、SearchView、分类/收藏、文件夹、媒体组/推荐、播放查看、IPC、右侧详情面板的地图。核心结论不变：**游戏运行状态在 App.vue data() 与 Pinia useGameRunningStore 双份，是首要去重目标**。

2. **IPC/renderer/repository 链路地图**（v1 §6）：renderer → window.electronAPI（preload contextBridge）→ ipcRenderer.invoke → secureHandle（ipc-gate 统一授权）→ handler → service/repository → SQLite；公开错误码与返回信封不变。

3. **超大文件规模统计与拆分边界**（v1 §7、§8）：GenericResourceView.vue 5524 行（上帝组件）、App.vue 2290、SettingsView 2158、GlobalAudioPlayer 1283、DetailPanel 1269、ResourceActionHandlers 781；SearchView 700 行为正面范例不拆。App.vue 拆分 useNavigation/useAppShell/useGameRuntime/useBackgroundTasks，GenericResourceView 按语义域下沉 useResourceCollection/useDetailPanelState/useMediaGroupDialogs/useResourceViewers。

4. **第 23/24/29 阶段**：第 23 阶段核心 UI 全面重做、第 24 阶段 A/B/D 主题精修、第 29 阶段桌宠（冻结）——不变。

---

## 11. 测试矩阵与数据隔离（保留 v1 + 修正门禁命令）

测试矩阵（v1 §11）保留，仅将全量门禁统一改为 **npm run test:run**。层级：单元测试（类型助手/取值/纯函数）、组件集成测试、Electron IPC 契约测试、临时数据库测试（:memory:/独立临时目录）、最终真实 Windows Electron 手工验收（隔离临时数据根）。

17 项门禁不变：① TypeScript 零诊断（tsc 退出码 0）；② 全量回归；③ Build；④ App.vue 行为契约；⑤ GenericResourceView 行为契约；⑥ SearchView 查询深链；⑦ 监听器清理；⑧ 异步取消；⑨ 重复请求与晚到结果；⑩ 对话框唯一所有权；⑪ IPC/preload 公共类型一致；⑫ ResourceField 运行时往返；⑬ 媒体类型守卫；⑭ 打开前 StorageBinding/availability guard 不被绕过；⑮ 主题布局结构不回归；⑯ 真实 SaveData 不被测试访问；⑰ 桌宠冻结区无修改。

数据隔离：测试一律不打开真实 database.db，仅 :memory: 或临时目录；真实库只读元数据 + SHA-256；真实 Electron 验收用隔离临时数据根；pet-data.json 不得创建。

---

## 12. 风险及回滚边界

| 风险 | 缓解/回滚 |
|---|---|
| 删除死代码误删仍被引用的文件 | 删除前只读 grep 复核；npm run test:run 全量门禁；git diff 逐文件审 |
| types/video.ts / types/audio.ts 被臆造成与运行时不符的假 interface | 严格按 VideoManager/FolderManager 真实字段；satisfies 编译门禁；Codex 抽查 |
| useImageAlbum 修复破坏响应性/保存链 | 选结构接口（非 shallowRef），纯类型级；useImageAlbum.spec 全覆盖 |
| 启用 strict 或改 tsconfig exclude | 明确禁止；Round 22B 只在当前 strict:false 下清零 |
| 覆盖用户未提交修改 | 每批只动计划内文件；禁止 reset/checkout/clean/stash；git diff --check 门禁 |
| 桌宠冻结区被改 | git diff --name-only 断言不含冻结区文件 |

回滚边界：每批独立，回滚 = 撤销该批 git diff（不 reset/checkout）；一批失败只修该批，不进入下一批/下一 Round。

---

## 13. 不在本阶段处理的事项

不实施 Round 22B/C/D；不实施第 23 阶段 UI；不改桌宠冻结区；不改 package.json/lock；不安装/升级/删除依赖；不 commit/push/publish/创建 PR；不 reset/checkout/restore/clean/stash；不改应用源码/测试/数据库迁移/主题资产/配置（本轮 22A v2 仅改两份文档）；不启用 strict、不改 tsconfig；不建虚假 interface；不删仍有真实调用的业务代码。

---

## 14. 待 Codex 审批的明确问题（已缩减）

1. **useImageAlbum 处置**：实测 0 调用方（死代码）。第 2 节已按要求给出结构接口修复方案（批 3），但按 §3.2"不为死代码扩建类型"原则，更一致的做法是**删除 useImageAlbum.ts**（同样消除 2 条、剩余 0）。请 Codex 二选一：删除（推荐）或保留修复（结构接口）。
2. **useAudioPlayback（仅测试可达）处置**：保留 + 最小 types/audio.ts（推荐，守卫契约测试依赖它），或删除 + 移除 media-playback-entry-guard.spec.ts 的 4 个音频用例。
3. **死代码删除清单确认**：批准批 1 删除 17 个零调用方文件（含 AudioManager/NovelManager 与 useGameFilter）。
4. **Round 22B 命名与门禁**：确认以"行为保持型 TypeScript 修复与死代码收敛"命名，全量门禁统一 npm run test:run（非交互）。
5. **strict 状态声明**：确认 Round 22B 完成标准为"当前 tsconfig（strict:false）下 tsc 退出码 0"，不在本阶段启用 strict。

（useGameFilter.ts 去留、旧媒体类型文件范围等已在 §3、§5 依据源码调查直接决定，不再列为待审批问题。）

---

## 15. 本轮报告核对（满足任务要求）

1. 修改文档：22-design-report.md（覆盖）、CURRENT-STATE.md（PLAN-008）。
2. 产品代码修改数：**0**。
3. TypeScript 实测：退出码 2，35 条诊断，22 文件。
4. 旧媒体可达性矩阵：见 §3（13 死 / 1 仅测试 / 3 生产）。
5. useImageAlbum 最终方案：**结构接口 AlbumPageView + AlbumUpdateInput DTO + fileExists.value**（§4）。
6. 35 条处置矩阵：见 §6（22 删除 / 11 修复 / 2 useImageAlbum）。
7. Round 22B 修订批次与预期剩余：批 1→13、批 2→2、批 3→0（§7）。
8. 未运行全量测试与 Build：本轮仅设计（§2.4）。
9. database.db 验收前后 hash/大小/时间：未变（§2.3）。
10. HEAD/pushurl/pushdefault：未变（§2.2）。
11. 桌宠冻结区：未修改。
12. 未开始 Round 22B。

（报告结束。Round 22A v2 到此停止，不实施任何代码，等待 Codex 验收。）


