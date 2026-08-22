# 第 21 阶段 Round 4C 验收修复报告（openWithDefault 守卫字段完整性）

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21 Round 4C 修复 | **日期**: 2026-08-11
- **性质**: 修复任务（仅处理本提示词范围内的阻塞问题）
- **阻塞问题**: `GenericResourceView.vue` 的 `openWithDefault` 右键处理器只向 `playVideoExternal` 传递 `name/filePath`，丢失原资源的 `storageBinding` 与 `id`，导致移动硬盘守卫退化为路径级、`resourceKey` 退化为 `video:unknown`（不同视频可能共享同一协调操作）、插错/未插盘时无法显示正确插盘提示。
- **基线**: 主仓库 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）；嵌套仓库 `src/fun-ui` HEAD `b79f4503af9a9580949a9897cddc4122d8709edc`（未变）
- **安全声明**: 全程未 commit / push / publish / 创建 PR；未 reset / checkout / restore / stash / clean；未安装/升级/删除依赖；未访问/打开/修改真实 SaveData；未处理 macOS；未修改 fun-ui；未修改默认内置播放决策；未修改其他阶段代码（本次仅改动 1 个生产文件 + 新增 1 个测试文件）。

---

## 1. 实际修改文件

| 文件 | 状态 | 实际行为 |
|---|---|---|
| `src/components/GenericResourceView.vue` | 修改（仅 `openWithDefault` handler） | 不再只传 `name/filePath`；改为提取并完整传入原资源的 **canonical resourcePath / storageBinding / id / name**。canonical 路径经 `getResourceFilePath`（兼容 `resourcePath`/`filePath`/`executablePath` 三种字段，内部用 `BaseResources.extractPrimitiveValue` 兼容 `ResourceField.value` 与普通值）；storageBinding/id/name 均经 `BaseResources.extractPrimitiveValue` 递归提取（兼容 `ResourceField` 实例与普通 `{ value }`/纯值）。不写回 resolvedPath，不绕过/重复守卫。 |
| `src/tests/round4c-open-with-default-guard.spec.ts` | 新增 | 3 tests：执行 GenericResourceView **真实 `openWithDefault` handler**（经 `w.vm.handleContextMenuClick` → `resourcePage.handleContextMenuClick` → `useResourceContextMenu.handlers['openWithDefault']` 真实分发链），mock `executeGuardedResourceAction`，覆盖 `ResourceField.value` 与普通值两种输入。 |

## 2. 修复后的 openWithDefault 行为

```
contextMenuHandlers['openWithDefault'] = async (item) => {
  canonicalPath = getResourceFilePath(item)          // canonical，不取已解析路径
  storageBinding = extractPrimitiveValue(item.storageBinding)
  id             = extractPrimitiveValue(item.id)
  name           = extractPrimitiveValue(item.name)
  await playVideoExternal({ name, filePath: canonicalPath, storageBinding, id })
}
```

- `playVideoExternal`（未修改）把上述字段包装为 `{ resourcePath:{value}, resourceType:{value:'video'}, storageBinding:{value}, name:{value}, id:{value} }` 后调用 `executeGuardedResourceAction`。
- 守卫按 **稳定卷身份**（storageBinding）执行硬盘守卫并解析**临时 resolvedPath**；`resourceKey = video:<id>` 恢复唯一性。
- 守卫 callback 只把临时 RESOLVED 路径传给 `openExternal`；`resolvedPath` 不写回原资源/模型/数据库/播放列表。

## 3. 新增/修改测试及准确数量

| 文件 | 状态 | tests | 结果 |
|---|---|---|---|
| `src/tests/round4c-open-with-default-guard.spec.ts` | 新增 | 3 | 3 passed |

3 条覆盖：
1. **ResourceField.value 模型**：真实资源对象（`id/name/resourcePath/storageBinding` 均为 `ResourceField`）→ 断言守卫资源完整保留 canonicalPath/storageBinding/id/name、`resourceType='video'`；callback 只把 `RESOLVED` 传给 `openExternal`（且不等于 canonical）；原资源 `resourcePath.value`/`storageBinding.value` 前后不变。
2. **普通值模型**：同断言，字段为纯字符串/纯对象。
3. **守卫单次调用 + 无写回**：`executeGuardedResourceAction` 恰好调用 1 次（不绕过、不重复）；守卫资源 JSON 与原资源 JSON 均不包含 `RESOLVED`；原资源 `resourcePath.value` 保持 canonical。

全程 mock `executeGuardedResourceAction` / `NotificationService` / `electronAPI`，使用真实 `ResourceField` 类构造输入；未访问真实 SaveData。

## 4. 定向测试结果

`round4c-open-with-default-guard + media-playback-entry-guard + storage-guard + storage-guard-coordinator-integration + round4c-shell + round4b-header-ownership`
→ **6 files, 96 passed, 0 failed**（exit 0）

## 5. 全量测试结果

- 最终 `npm run test:run`：**204 files, 4185 passed, 5 skipped, 0 failed**（exit 0）。
- 较 Round 4C 基线（4182 passed）**+3**（round4c-open-with-default-guard 新增）。
- 说明：中途一次全量出现 `recommendation-performance.spec.ts` 的 PERF-03/PERF-12 计时超预算（本机负载所致；本轮未触碰推荐引擎代码，与 Round 4B §6 已记载的环境计时波动一致）；**单独复跑该文件 14 passed / 0 failed**（PERF-12 实际 4976ms < 6000ms 预算）后，重跑全量 **0 failed**。

## 6. Build 结果

`npm run build` → **✓ built in 6.59s**（exit 0）。

## 7. TypeScript 新旧诊断分类

- 命令：`npx tsc --noEmit --pretty false`，诊断保存至 `deepseek-tasks/results/21-round4c-fix-tsc-diagnostics.txt`。
- 总数：**35 条**，与 Round 4C 基线（`21-round4c-tsc-diagnostics.txt`）**逐字节一致**（diff 为空）——全部为历史既有（`src/composables/**` 31 条 + `src/utils/NotificationService.ts` 4 条）。
- **本轮修改/新增文件新增诊断：0 条**（GenericResourceView 修复行与 round4c-open-with-default-guard.spec.ts 均无 `error TS`）。
- 未使用 any / @ts-ignore / 排除文件 / 关闭 strict 掩盖新增错误（测试中 `ResourceField<any>` 仅为构造输入，未用于掩盖生产代码类型问题）。

## 8. Emoji 门禁结果

`node scripts/check-ui-emoji.js` → 退出码 0，「通过：正式 UI 无 Emoji/符号图标。」

## 9. diff check 结果

`git diff --check` → 退出码 0（仅有既存 LF→CRLF warning，非错误；无空白错误）。

本轮未新增任何 `.js/.cjs/.mjs` 文件。

## 10. HEAD、pushurl、push.default 和 fun-ui 状态

| 项 | 值 |
|---|---|
| 主仓库 HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓ 未变 |
| remote.origin.pushurl | `DISABLED` ✓ 未动 |
| push.default | `nothing` ✓ 未动 |
| 嵌套仓库 src/fun-ui HEAD | `b79f4503af9a9580949a9897cddc4122d8709edc` ✓ 未变 |

## 11. 数据库测试前后指纹

真实数据库：`green-resources-manager/SaveData/database.db`（仅读取文件属性与 SHA-256，未通过 SQLite 或应用打开）

| 项 | Round 4C 基线 | 修复后 | 结论 |
|---|---|---|---|
| 大小 | 200704 bytes | 200704 bytes | 一致 |
| LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 2026-07-27T09:25:41.1778380Z | 一致 |
| SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 一致 |

测试全部使用 mock electronAPI / 内存路由 / 真实页面配置读取（不访问 SaveData）；未触发真实 SaveData。

## 12. 未完成或未人工验证项目

- [ ] 真实 Windows Electron 窗口中，移动硬盘（多卷/未插入/插错盘）场景下 `openWithDefault` 的插盘提示与守卫协调的视觉/交互（本环境无法截图人工目视）。

## 13. 明确声明

1. **未进入 Round 5 或第 22 阶段**；本轮修复完成即停止，等待 Codex 重新验收。
2. **未执行** commit / push / publish / 创建 PR；未 reset / checkout / restore / stash / clean。
3. 工作树全部既有未提交修改原样保留。
4. 未安装/升级/删除依赖，未修改 package.json / package-lock.json / node_modules。
5. 未访问/打开/修改真实 SaveData/database.db（指纹前后一致）。
6. 未修改默认内置播放决策；未修改其他阶段代码（仅修复 openWithDefault handler + 新增测试）。
7. 全量测试 0 failed（含单独复跑通过的推荐性能文件）；如有失败本报告如实列出。

---

**状态**：Round 4C 验收修复完成。不自行进入 Round 5 / 第 22 阶段，等待 Codex 重新验收。
