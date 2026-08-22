# 第 17 阶段最终整改报告：audioFolder 类型分派

- **依据**：最后一个类型分派错误任务书（多态水合 + audioFolder 分派修正）
- **日期**：2026-08-03
- **状态**：类型分派错误解决，等待 Codex 验收
- **基线**：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；pushurl `DISABLED`；push.default `nothing`

---

## 一、根因与方案选择

**根因**：GenericResourceView 普通页面加载路径用页面主 `ResourceClass.fromJSON` 转换全部行。audio 页主类是 Audio，audioFolder 行被错误构造成 **Audio 实例** → 合法 audioFolder `action=open` 被分派到 playAudio（把目录路径发给 GlobalAudioPlayer，并可能用 Audio 模型回写该行）。此外 `getResourceClassForItem` 的 map 里 `'audiofolder': Audio` 同样是错误分派点（影响媒体组成员回退加载与文件夹窗口子资源加载）。

**方案选择**：**所有普通页面均逐行使用 `getResourceClassForItem`**（而非仅多类型页面）。
理由：
- **契约一致**：同一加载路径同一种水合规则，无"单类型页走主类、多类型页走逐行"的双轨分叉。
- **单类型页行为不变**：行类型即页面类型，`getResourceClassForItem` 返回同一真实类（PMH-04 锁定 games → Game）。
- **不复制映射**：`getResourceClassForItem` 本身是共享的组件内生产 helper（文件夹窗口/媒体组回退已在用），本次仅修正其 map 中 audioFolder 的错误映射并复用于普通加载。
- **未知类型不静默降级**：`getResourceClassForItem` 返回 null 的行跳过并 `console.warn`（任务要求，PMH-05 锁定），不再用页面主类或 Other 兜底。

---

## 二、真实修改文件

| 文件 | 类型 | 内容 |
|------|------|------|
| `src/components/GenericResourceView.vue` | 修改 | ① 导入 `AudioFolder`；② `getResourceClassForItem` map 修正：`'audiofolder': Audio` → `'audiofolder': AudioFolder`（媒体组回退/文件夹窗口子资源同步受益）；③ 普通 `sqliteGetPageData` 加载改为逐行多态水合：按行真实 resourceType 选择真实类，未知类型跳过（console.warn，不降级） |
| `src/tests/search-authoritative-identity.spec.ts` | 修改 | 重写 AID-10（10 条断言）；新增 AID-11（audio 对照）；新增 PMH-01~06（多态水合矩阵 + 共表保存回归）；挂载函数泛化为多页面 |

---

## 三、audioFolder action=open 现在执行的正确链路

```
合法引用 { resourceId:'af1', resourceType:'audioFolder', pageId:'audio', action:'open' }
→ 普通加载逐行多态水合：af1 行 → AudioFolder.fromJSON（AudioFolder 实例）
→ consumeResourceReference 双重校验（id + canonical type）命中 af1
→ handleResourceAction(AudioFolder 实例) → getActionHandlerName() === 'openFolder'
→ executeActionHandler → executeGuardedResourceAction（守卫）
→ openFolderHandler → electronAPI.openFolder(resolvedPath)
→ activityAdd { resourceId:'af1', resourceType:'audioFolder', pageId:'audio', action:'open' }
→ 不发送 global-play-audio、不调用音频播放确认链、不增加音频播放 visitedSessions、
   不用 Audio 模型保存 audioFolder
```

普通 audio 引用不变：水合 Audio → playAudio → global-play-audio → activityAdd 'play'（AID-11 对照锁定）。

---

## 四、AID-10 重写（10 条断言全部满足）

| # | 断言 | 验证 |
|---|------|------|
| 1 | audio 与 audioFolder 同页同时存在 | 两行 fixtures |
| 2 | audioFolder action=open 只命中 af1 → openFolder 恰好 1 次 | `openFolder` 1 次 |
| 3 | openFolder 使用 af1 的 resolvedPath | `openFolder('D:\af')` |
| 4 | global-play-audio 完全不触发 | dispatched === null |
| 5 | activityAdd = {resourceId:'af1', resourceType:'audioFolder', pageId:'audio', action:'open'} | 精确断言 |
| 6 | 不产生音频播放统计 | openFolder 无副作用 → **全程无任何保存调用** |
| 7 | 不用 Audio 模型覆盖 audioFolder | af1 行实例构造器 === 'AudioFolder'（a1 行 === 'Audio'） |
| 8 | 普通 audio 对照触发播放链 | AID-11：dispatched.id='a1'、filePath='D:\a\s.mp3'、无 openFolder、activity 'play' |
| 9 | 同 ID 错误类型继续拒绝并清理 query | AID-09（既有，保留通过） |
| 10 | SearchView 特判保留（不再是唯一防线） | SV-18 继续通过；深链自身已正确分派（AID-10 经深链验证） |

---

## 五、多态水合测试（PMH-01~06）

| 用例 | 断言 |
|------|------|
| PMH-01 | audio 页逐行水合：a1→Audio、af1→AudioFolder；action handler：playAudio / openFolder |
| PMH-02 | videos 页 movie 别名行 → Video 实例 |
| PMH-03 | anime-series 页 animation 别名行 → VideoFolder（openFolder handler） |
| PMH-04 | games 单类型页行为不变：game → Game，items 长度 1 |
| PMH-05 | 未知类型行跳过（不静默降级成页面主类） |
| PMH-06 | audio/audioFolder 共表保存不互相覆盖：a1 播放后保存（visitedSessions=1），af1 保持 resourceType='audioFolder' 且无播放统计 |

---

## 六、测试真实结果

### 权威身份 + 多态水合定向测试

```
search-authoritative-identity.spec.ts（17：AID-01~11 + PMH-01~06）

Test Files  1 passed
     Tests  17 passed
```

### 第 17 阶段完整定向测试（29 文件 / 411 用例）

```
search-ipc use-global-search search-query-route search-view-tag-placeholder
search-view-integration category-search-entry search-facet-panel
tag-canonical-consistency search-resource-action-deep-link(15)   ← 既有 36 个动作测试保留
search-authoritative-identity(17) preload-contract
global-search-*(7) tag-index-write-path tag-query-route category-center-view
category-route-utils media-group-search-contract media-group-ui-integration
resource-route-reference favorites-deep-link-router category-resource-view
storage-ipc-binding resource-folder-tree-delete

Test Files  29 passed (29)
     Tests  411 passed (411)
```

### 全量测试（实际运行 2 次）

```
第 1 次：Test Files  122 passed (122)
         Tests  2463 passed | 1 skipped (2464)
第 2 次：Test Files  122 passed (122)
         Tests  2463 passed | 1 skipped (2464)
```

（修复前基线 122 files / 2456 passed；本轮 +7 用例，0 failed 连续 2 次。）

---

## 七、Build / TypeScript / node --check / git

```
npm run build                    → ✓ built in 4.33s
npx tsc --noEmit --pretty false  → 35 项诊断（与历史基线一致）
                                  历史：全部位于 src/composables/* 与 src/utils/NotificationService.ts
                                  本轮新增：0（新增/修改文件均无 tsc 错误）
node --check electron/ipc/search-handlers.js           → OK
node --check electron/services/global-search-service.js → OK
node --check electron/main.js                           → OK
node --check electron/preload.js                        → OK
node --check public/preload.js                          → OK
git diff --check                                       → exit 0（仅既存 LF/CRLF warning）
```

---

## 八、Git 安全状态与真实数据库指纹

| 项 | 期望 | 实测 |
|---|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | 一致 ✅ |
| `git config --get remote.origin.pushurl` | `DISABLED` | 一致 ✅ |
| `git config --get push.default` | `nothing` | 一致 ✅ |
| 工作树 | 保留全部未提交修改 | 完整保留 ✅ |
| 真实 `SaveData/database.db` SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 一致 ✅ |
| Size | 200704 bytes | 一致 ✅ |
| LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 一致 ✅ |

---

## 九、安全声明

- [x] **未 commit、未 push、未 publish、未创建 PR**（pushurl 保持 `DISABLED`，push.default 保持 `nothing`）
- [x] **未访问或修改真实 SaveData**——全部测试仅用临时内存/模拟边界；未运行任何针对真实库的读写
- [x] 未安装/删除/升级依赖；未修改 package.json / package-lock.json
- [x] 未 reset / checkout / restore / stash / clean；未创建分支/工作树
- [x] 未破坏已经通过的权威身份与移动硬盘重绑定修复（AID-01~09 全部保留通过）
- [x] 未复制新类型映射——复用既有 `getResourceClassForItem`（共享生产 helper），仅修正其 audioFolder 错误映射
- [x] audioFolder 不再被 Audio 模型播放/保存；SearchView 特判保留但不再是唯一防线（深链自身正确分派）
- [x] 未启动自动更新、发布或网络上传流程；**未开始第 18 阶段**——等待 Codex 验收

（完）
