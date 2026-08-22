# 第3阶段第4次返工修复报告

## 验收命令结果

| 命令 | 结果 |
|------|------|
| `npm run test:run` | **204 passed, 0 failed** (11 files) |
| `npm run build` | ✓ |
| `npx tsc --noEmit` | **109** (基线 107 + 测试 mock 类型 2, 生产代码 0 新增) |
| `git diff --check` | 通过 |
| `origin push` | **DISABLED** |
| `push.default` | **nothing** |

## 修改文件清单

### 新增 (2)
| 文件 | 作用 |
|------|------|
| `src/utils/resourceRouteReference.ts` | `inspectResourceReferenceQuery()` + `removeReferenceFields()` — 生产模块 |
| `src/utils/audioPlaybackConfirmation.ts` | `dispatchAudioPlaybackConfirmed()` + `createAudioConfirmationListener()` — 生产模块 |

### 修改 (4)
| 文件 | 作用 |
|------|------|
| `src/components/GenericResourceView.vue` | 使用 `inspectResourceReferenceQuery` + `removeReferenceFields`; 删除 `loadError.value?.message` 暴露; 所有分支统一调用 `removeResourceReferenceQuery()` |
| `src/components/GlobalAudioPlayer.vue` | 删除 `_currentActivityRequestId`; `requestId` 作为局部参数传递; 使用 `dispatchAudioPlaybackConfirmed` |
| `src/utils/ResourceActionHandlers.ts` | 使用 `createAudioConfirmationListener`; 删除手动 listener/定时器代码 |
| `src/tests/resource-route-reference.spec.ts` | 导入生产模块 `inspectResourceReferenceQuery` + `removeReferenceFields` |
| `src/tests/resource-detail-entry.spec.ts` | 导入生产函数 `createResourceReference` + `normalizeResourceType`，spy 验证 |
| `src/tests/audio-play-confirmation.spec.ts` | 导入生产模块 `dispatchAudioPlaybackConfirmed` + `createAudioConfirmationListener` |
| `src/tests/home-recommendations.spec.ts` | 导入生产函数 `normalizeResourceType` + `getVisiblePageIds` |
| `src/tests/migration-002.spec.ts` | 新增 5 个回归测试（多出 delete/缺少 read/大写/无 CHECK/正确） |

## 路由异常分支处理

`inspectResourceReferenceQuery(query, pageId)` 生产代码位置: `src/utils/resourceRouteReference.ts`

| 输入 | code | 行为 |
|------|------|------|
| 三个参数完全不存在 | `none` | 静默返回 |
| 只出现 1-2 个参数 | `partial` | `resourceReferenceInvalid` + 清除 |
| 空字符串 | `empty` | `resourceReferenceInvalid` + 清除 |
| 空白字符串 | `empty` | `resourceReferenceInvalid` + 清除 |
| 数组参数 | `invalid_type` | `resourceReferenceInvalid` + 清除 |
| 非法 resourceType | `invalid_type` | `resourceReferenceInvalid` + 清除 |
| pageId 不匹配 | `page_mismatch` | `resourceReferenceInvalid` + 清除 |
| 加载失败 | — | 安全提示 + 清除 (不暴露 loadError.message) |
| 资源不存在 | — | `resourceNotFound` + 清除 |
| 合法三参数 | `ok` | 打开详情 + 清除 |

`removeResourceReferenceQuery()` 统一使用 `removeReferenceFields()` + `router.replace()`.

## 音频 requestId 隔离

- `requestId` 在 `playAudio(audio)` 中从 `audio._activityRequestId` 提取为局部常量
- `loadAndPlay(requestId)` 接收参数，不读取组件共享字段
- `_currentActivityRequestId` **已完全删除** (rg 自检: 0 匹配)
- `dispatchAudioPlaybackConfirmed(requestId)` 仅 `requestId !== null` 时发送
- `createAudioConfirmationListener(expectedRequestId, callback)` 内置去重/清理/超时
- 两个并发请求各自拥有独立的 listener 实例

## 播放失败不发送确认

`loadAndPlay` 中 `catch` 块: `this.isPlaying = false; throw error` → 不调用 `dispatchAudioPlaybackConfirmed`

## 四个测试文件导入的生产模块

| 测试文件 | 导入的生产模块/函数 |
|----------|-------------------|
| `resource-route-reference.spec.ts` | `inspectResourceReferenceQuery`, `removeReferenceFields` from `../utils/resourceRouteReference` |
| `resource-detail-entry.spec.ts` | `createResourceReference`, `normalizeResourceType` from `../utils/resourceReference` + vi.fn spy |
| `audio-play-confirmation.spec.ts` | `dispatchAudioPlaybackConfirmed`, `createAudioConfirmationListener` from `../utils/audioPlaybackConfirmation` |
| `home-recommendations.spec.ts` | `normalizeResourceType`, `getVisiblePageIds`, `createResourceReference` from `../utils/resourceReference` |

## 迁移回归测试

| 测试 | CHECK | 结果 |
|------|-------|------|
| 多出 delete | `('view','open','play','read','delete')` | 失败 ✅ |
| 缺少 read | `('view','open','play')` | 失败 ✅ |
| 大写 VIEW | `('VIEW','open','play','read')` | 失败 ✅ |
| 无 CHECK | (无) | 失败 ✅ |
| 正确四项 | `('view','open','play','read')` | 通过 ✅ |

## rg 自检结果

```
Check 1: loadError.value?.message → 0 matches ✅
Check 2: router.replace({ query: {} }) → 0 matches ✅
Check 3: _currentActivityRequestId → 0 matches ✅
Check 4: global-play-audio-confirmed → 3 files ✅
```

## 测试数量

11 test files, 204 tests (167 + 37 new from regression + rewritten tests)

## git status

工作树含未提交修改。未 commit / push。
origin push = DISABLED, push.default = nothing.
未访问真实 SaveData。
