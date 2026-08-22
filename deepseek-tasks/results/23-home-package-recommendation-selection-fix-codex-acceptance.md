# 第23阶段｜首页资源包与推荐入口统一选择链补齐 Codex 独立验收

- 验收编号：ACCEPT-069
- 日期：2026-08-22
- 结论：**不通过**
- 当前门禁：不得进入「首页右栏基础资源详情」；不得 commit、push 或上传 GitHub。

## 1. 验收范围与方法

本次先阅读实施报告 `23-home-package-recommendation-selection-fix-report.md`，再独立检查实际代码、工作树差异、选择身份契约、真实组件测试、TypeScript、定向与全量测试、Build、Electron smoke、Git/数据库/备份安全状态；未直接采信实施报告结论。

## 2. 已确认完成的部分

- `HomeView.vue` 的 `handlePackageSelect()` 已把资源包按 `mediaGroup` 身份交给统一 `commitSelection()`，不再只写描边状态。
- 推荐点击已移除旧页面导航，并由真实 `RecommendationSection` 事件进入统一选择链；资源、文件夹、媒体组三类正常样例均可打开右栏引导态。
- `round23-home-selection.spec.ts` 已从 14 例扩展到 28 例，且没有继续整体 stub `RecommendationSection`，原 ACCEPT-068 的入口覆盖缺口已明显收窄。
- TypeScript、定向测试、全量测试、Build 和 Electron 启动 smoke 均通过；真实 SaveData 未被测试或 smoke 修改。

## 3. 阻断项

### P1-1：资源身份没有规范化，三类身份键仍可碰撞

`src/composables/useHomeSelection.ts:67-84` 只检查 `resourceType` 是非空字符串，没有使用项目已有的 `normalizeResourceType()` / `isValidResourceType()`。`buildHomeSelectionKey()` 在 `:91-99` 直接拼接原始字符串。

因此以下两个合法通过当前校验的输入会得到同一个键：

```text
resource { resourceType: "folder", resourceId: "same" } -> folder:same
folder   { folderId: "same" }                         -> folder:same
```

`mediaGroup` 同理。代码注释声称“resource / folder / mediaGroup 即使 ID 文本相同也必然是不同身份”，实际实现不成立；别名也没有规范化，可能把同一资源拆成不同身份。项目已经在 `src/utils/resourceReference.ts` 提供权威规范化与合法性函数，不应另建宽松规则。

此外，`select()` 在 disposed 分支（`:146-150`）先调用 `buildHomeSelectionKey()`、后面才校验。运行时畸形输入在卸载后仍可能抛异常，不符合“dispose 后无副作用、非法输入 fail-closed”的契约。

### P1-2：推荐命中的“冲突身份 fail-closed”没有真正实现

`src/pages/HomeView.vue:255-283` 只按 `hit.kind` 读取该类字段，没有拒绝同时存在的其他顶层实体身份字段。例如，一个拥有完整合法 resource reference、同时又携带 `folderId` 的命中仍会作为 resource 接受。当前测试所谓“kind 冲突”主要依靠缺少本 kind 必填字段而失败，并未覆盖“本 kind 完整有效 + 另一 kind 身份也完整”的真实冲突。

同一 resource 命中同时提供 `reference` 与 fallback 的 `resourceType/resourceId/pageId` 时，也没有验证两套身份是否一致；当前实现直接优先采用 `reference`。这会把来源不一致的命中静默解释为一个资源，而不是按报告声明 fail-closed。

### P1-3：擅自扩展文件范围，并让类型门禁漏扫该文件

实施提示词明确限定五个可修改文件，并要求需要修改其他文件时停止并报告。实际又修改了 `src/tests/recommendation-ui/home-recommendations-ui.spec.ts`，随后新增的源码门禁没有扫描这个额外修改文件。该文件当前仍含多处 `as any`（包括 `:59`、`:69`、`:73`、`:77`、`:107`、`:116`），与“本轮修改/新增文件不得含 any/unknown as”的约束冲突。文件顶部仍把推荐点击描述为旧导航，与已经改成统一选择的断言不一致。

这不是单纯文档瑕疵：实施方通过扩大范围修正全量测试，却把扩大后的文件排除在自己声明的类型门禁之外，验收证据不完整。

## 4. 独立验证结果

- TypeScript：`npx tsc --noEmit --pretty false` -> exit 0，0 diagnostics。
- 定向测试：4 files / 54 passed / 0 failed：
  - `src/tests/round23-home-selection.spec.ts`
  - `src/tests/recommendation-ui/home-recommendations-ui.spec.ts`
  - `src/tests/home-workspace-shell.spec.ts`
  - `src/tests/ui-framework/adaptive-workspace-shell.spec.ts`
- 全量测试：`npm run test:run -- --silent=passed-only` -> 276 files / 5456 passed / 4 skipped / 0 failed（5460 total）。
- Build：`npm run build` -> exit 0，940 modules，7.06s。
- Electron：`npm run electron:smoke` -> PASS；app/db/window/page/preload 235 keys 均通过，使用独立绝对临时数据根并清理，真实数据库指纹不变。
- `git diff --check` -> exit 0；只有现有 LF/CRLF 提示，无 whitespace error。
- 本小批生产修改没有 `.js` 文件，`node --check` 不适用。
- 实施方与 Codex 均未完成 HomeView 卡片点击、右栏关闭、ESC/遮罩的真实 Electron 交互；本次 smoke 只能证明真实 Electron 启动链，不替代上述契约缺陷。

## 5. 安全核对

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- origin：`https://github.com/klsdf/GreenResourcesManager.git`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- database.db：SHA-256 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / UTC mtime `2026-08-22T06:49:23.0632836Z`，与新权威基线完全一致。
- Backups：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`。
- `SaveData/pet-data.json` 不存在；本轮没有修改桌宠冻结区。
- Codex 前次真实交互尝试留下的 `C:\Users\34036\AppData\Local\Temp\grm-round23-accept-4f050f8c497c44bebcc7d7d2ee967450` 仍存在；进程已退出。当前执行策略拒绝删除，未使用跨 shell 或其他绕过方式。它不是本轮 DeepSeek 新产物，也未指向真实 SaveData。
- 因验收不通过，本轮没有 commit、修改 remote、创建仓库或上传 GitHub。

## 6. 验收决定

ACCEPT-068 的“资源包/推荐没有进入统一选择链”已经修正，但三类身份隔离、推荐冲突 fail-closed 和类型门禁仍不成立。下一唯一任务为：**第23阶段｜首页选择身份规范化与测试范围收口**。修复并通过重新验收前，不得进入右栏基础详情。
