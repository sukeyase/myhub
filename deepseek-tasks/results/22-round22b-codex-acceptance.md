# 第 22 阶段 Round 22B Codex 独立验收

验收日期：2026-08-16  
结论：**不通过。TypeScript、测试与 Build 门禁通过，但新增代码违反“禁止 any”硬约束；只允许做 Round 22B Fix1，不得进入 Round 22C。**

## 独立验收证据

- `22-round22b-report.md` 存在并已阅读；结论未直接采信。
- 19 个批准删除的文件均实际处于删除状态；逐标识、路径、静态/动态/字符串/路由/配置/测试引用复扫未发现新的真实调用方。
- 音频守卫覆盖复核通过：删除的 `useAudioPlayback` 4 个测试所要求的 StorageBinding、resolvedPath、canonicalPath 不回写、失败处理和 pendingAction 单次执行，确由 `generic-resource-folder-guard.spec.ts`、`storage-guard.spec.ts`、`round4c-open-with-default-guard.spec.ts`、`storage-guard-coordinator-integration.spec.ts` 的真实入口/统一守卫测试覆盖。
- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试：6 files / 37 passed / 0 failed。
- `npm run test:run`：254 files / 4818 passed / 4 skipped / 0 failed，exit 0；本次没有性能测试抖动或未处理拒绝。
- `npm run build`：通过，约 5.06s。
- `git diff --check`：exit 0；只有既有 CRLF 提示。
- 本轮没有新增或修改 JavaScript 文件，`node --check` 不适用。
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `database.db` 验收前后完全一致：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC `2026-08-12T14:35:13.0684147Z`。
- `pet-data.json` 不存在；未发现 Round 22B 新增桌宠改动。扫描命中的 `dist-electron/.../builder-debug.yml`、`usePetDebug.ts`、`DebugView.vue` 是既有正式/历史文件，不是本轮临时产物。

## 阻断问题

Round 22B 明确禁止新增 `any`、`@ts-ignore`、`@ts-nocheck`、`unknown as X` 等类型逃逸，但本轮新增内容仍包含：

1. `src/types/filter.ts:80-81`：新增 `ResolvedFilterConfig<T = any>`，且 `fieldAccessor?: (item: T) => any`。
2. `src/tests/resource-filter-accessor.spec.ts:13,32,35,41,44`：新增 5 处 `any` / `as any`。

这不是历史诊断，也不是仅靠 tsc 0 可以豁免的写法。`src/types/filter.ts` 中此前已存在的 `FilterConfig` any 不属于 Fix1 扩大清理范围；Fix1 只消除本轮新增的 7 处类型逃逸，避免扩散改动。

## Fix1 精确边界

- 只允许修改：
  - `green-resources-manager/src/types/filter.ts`
  - `green-resources-manager/src/tests/resource-filter-accessor.spec.ts`
  - `deepseek-tasks/results/22-round22b-fix1-report.md`
  - `deepseek-tasks/CURRENT-STATE.md`
- `ResolvedFilterConfig` 使用安全泛型，例如独立的访问器返回值泛型或 `unknown`；不得使用 `any`、`as any`、`unknown as X`、索引签名或关闭检查。
- 测试通过明确资源形状、`ReturnType<typeof useResourceFilter<...>>`、`FilterItem` 等真实类型完成断言，不得以断言逃逸代替类型设计。
- 不改变筛选运行时行为，不触碰 19 个删除结果、音频测试迁移、`types/video.ts`、分页、通知、App、GenericResourceView、IPC、数据库、主题或桌宠。
- 复验必须包含：禁用写法扫描、tsc 0、原 6 文件定向 37 例、全量 `npm run test:run` 0 failed、Build、diff check、Git/数据库/pet-data 安全核对。

Round 22B 仍未通过，Round 22C 不得开始。
