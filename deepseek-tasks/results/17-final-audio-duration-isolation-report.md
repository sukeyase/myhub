# 第 17 阶段最终整改报告：音频时长探测隔离

- **依据**：最后一组验收问题任务书（refreshUnknownAudioDurations 类型隔离 + 并发去重）
- **日期**：2026-08-03
- **状态**：时长探测隔离完成，等待 Codex 验收
- **基线**：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；pushurl `DISABLED`；push.default `nothing`

---

## 一、根因

`src/components/GenericResourceView.vue` 的 `refreshUnknownAudioDurations` 原过滤条件只判断 `duration`（0/undefined/null）与 `resourcePath != null`：

- **问题 1**：不检查 resourceType → audio 页的 **audioFolder 行**（多态水合后是 AudioFolder 实例，resourcePath 是目录）也进入待探测列表，目录路径被传给 `getAudioDuration()`。
- **问题 2**：两个调用点（`onMounted` 数据加载后、`items.length` watcher）都可能对同一普通 audio 发起探测——初次加载时同一资源+路径**并发两次**时长探测。

---

## 二、修改文件

| 文件 | 内容 |
|------|------|
| `src/components/GenericResourceView.vue` | ① `refreshUnknownAudioDurations` 增加真实身份过滤：`normalizeResourceType(...) === 'audio'` 才进入探测；② 新增组件级 single-flight 集合 `audioDurationInFlight`（按 `resourceId::path` 键），探测进行中跳过重复，`finally` 清理（成功/失败路径均清理） |
| `src/tests/search-authoritative-identity.spec.ts` | 新增 `useAudioDuration` mock（默认返回 0，不影响既有保存断言）+ ADD-01 集成回归；既有 AID/PMH 测试保留 |
| `src/tests/search-resource-action-deep-link.spec.ts` | 更新过时的"audio 页由页面主类 Audio 转换行 / 深链无法触发 openFolder（生产局限）"注释（多态水合已修复） |

---

## 三、single-flight / 去重机制

```ts
// 组件级 in-flight 集合：同一资源+路径探测进行中 → 跳过重复调用
const audioDurationInFlight = new Set<string>()
// 每次探测：
const probeKey = `${rid}::${path}`
if (audioDurationInFlight.has(probeKey)) continue   // mounted 与 watcher 并发时第二次直接跳过
audioDurationInFlight.add(probeKey)
try { const duration = await getAudioDuration(path); ... }
catch (e) { console.warn(...) }
finally { audioDurationInFlight.delete(probeKey) }   // 成功/失败路径都清理，后续可重新探测
```

初次加载时序：`onMounted` 数据加载完成赋值 `items` → watcher 触发第一次 refresh（探测 A 进入 in-flight）→ `onMounted` 继续到自身的 refresh（A 在 in-flight → 跳过）→ 探测完成清理。同一资源一次加载期间只探测一次。

---

## 四、audio 与 audioFolder 的过滤依据

```ts
// 真实身份过滤：支持 ResourceField 与普通值两种 resourceType 形式，规范化比较
const rawType = BaseResources.extractPrimitiveValue(item.resourceType?.value ?? item.resourceType)
if (normalizeResourceType(rawType) !== 'audio') return false
```

- `normalizeResourceType` 与深链双重校验同一权威映射：`audio`/`Audio` → `'audio'`；`audioFolder`/`AudioFolder` → `'audioFolder'` ≠ `'audio'`。
- audioFolder **无论是否缺少 duration、是否存在 resourcePath** 都不得进入探测：不过滤条件（duration/resourcePath 检查）在身份检查**之后**，身份不通过直接排除。
- audioFolder 不会被动态添加 duration（AudioFolder 类本就无 duration 字段），不会因时长探测触发保存。
- 普通 audio 未知时长补全行为不变（探测 → duration>0 写入 → saveData）。

---

## 五、新增测试（ADD-01，真实 GenericResourceView 集成）

`search-authoritative-identity.spec.ts` 新增 describe「音频时长隔离与 single-flight（ADD）」：

| 断言 | 实际验证 |
|------|---------|
| 同页加载一条 audio + 一条 audioFolder | fixtures：`String.raw`D:\audio\song.mp3`` + `String.raw`D:\audio\folder``（正确转义，不退化） |
| mock useAudioDuration/getAudioDuration | `vi.mock('../composables/audio/useAudioDuration')`，返回 180 |
| 等待 mounted 与 watcher 都有机会执行 | `vi.waitFor(getAudioDuration called)` + 双 flushPromises |
| audioFolder 路径从未传给 getAudioDuration | `probes` 不含 `D:\audio\folder` |
| 普通 audio 仍被探测 | `probes` 含 `D:\audio\song.mp3` |
| 同一普通 audio 一次加载不并发重复探测 | 该路径出现次数 === 1（mounted + watcher 两次 refresh，single-flight 跳过第二次） |
| 保存后 audioFolder 保持 resourceType='audioFolder' 且无 duration 字段 | 保存参数中 af1 行 `resourceType==='audioFolder'`、`duration===undefined` |
| 普通 audio 补全 | 保存参数中 a1 行 `duration===180` |

---

## 六、测试真实结果

### 任务指定定向测试（3 文件 / 54 用例）

```
search-authoritative-identity.spec.ts（18：AID-01~11 + PMH-01~06 + ADD-01）
search-resource-action-deep-link.spec.ts（15）
search-view-integration.spec.ts（21）

Test Files  3 passed
     Tests  54 passed
```

（AID-10、AID-11、PMH-01~06 全部保留并通过。）

### 第 17 阶段完整定向测试（28 文件 / 358 用例）

```
search-ipc use-global-search search-query-route search-view-tag-placeholder
category-search-entry search-facet-panel tag-canonical-consistency preload-contract
global-search-*(7) tag-index-write-path tag-query-route category-center-view
category-route-utils media-group-search-contract media-group-ui-integration
resource-route-reference favorites-deep-link-router category-resource-view
storage-ipc-binding resource-folder-tree-delete

Test Files  28 passed (28)
     Tests  358 passed (358)
```

### 全量测试（实际运行 3 次）

| 次数 | 结果 |
|------|------|
| 第 1 次 | 121 files / 2459 passed / 1 skipped / 0 failed（偶发文件收集差异，0 失败） |
| 第 2 次 | **122 files / 2464 passed / 1 skipped / 0 failed** |
| 第 3 次 | **122 files / 2464 passed / 1 skipped / 0 failed** |

（修复前基线 122 files / 2463 passed；本轮 +1 用例 ADD-01，0 failed 连续 2 次确认。）

---

## 七、Build / TypeScript / node --check / git

```
npm run build                    → ✓ built in 5.11s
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

## 八、真实数据库指纹（测试前后核对）

| 属性 | 基线 | 实测 |
|------|------|------|
| SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 一致 ✅ |
| Size | 200704 bytes | 一致 ✅ |
| LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 一致 ✅ |

---

## 九、Git 安全状态

| 项 | 期望 | 实测 |
|---|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | 一致 ✅ |
| `git config --get remote.origin.pushurl` | `DISABLED` | 一致 ✅ |
| `git config --get push.default` | `nothing` | 一致 ✅ |
| 工作树 | 保留全部未提交修改 | 完整保留 ✅ |

- [x] **未 commit、未 push、未 publish、未创建 PR**；未 reset/checkout/restore/stash/clean；未创建分支/工作树
- [x] **未访问或修改真实 SaveData**——全部测试仅用 mock/:memory:/临时目录
- [x] 未安装/删除/升级依赖；未修改 package.json / package-lock.json
- [x] 未删除音频时长自动刷新功能（保留普通 audio 补全）；未修改无关功能
- [x] 未启动自动更新、发布或网络上传流程；**未开始第 18 阶段**——等待 Codex 验收

（完）
