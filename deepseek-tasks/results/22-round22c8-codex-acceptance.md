# Round 22C8 Codex 独立验收

- 日期：2026-08-18
- 验收编号：ACCEPT-027
- 验收对象：Round 22C8（PLAN-025）
- 结论：**不通过；生产实现与行为验证通过，但 C8 源码所有权门禁包含 3 个 U+0008 控制字符并产生确定性假阴性。不得进入 Round 22C9。**

## 1. 生产实现审查

C8 的生产实现符合已通过的 C7 设计边界：

- `useDetailPanelState.ts` 唯一创建 `isOpen/showDetailDialog`、`selectedItem`、show/close/dispose；别名使用同一 Ref/同一函数。
- show 先写 selected item 再打开，A→B 同步替换且保持引用；close 先关后清；dispose 清理并阻止再次 show 复活。
- `useResourceCRUD.ts` 删除了自有详情 refs/方法；编辑和删除成功消费注入 controller 的 close，取消/失败不关闭。
- `createResourcePage.ts` 将同一 controller 注入 CRUD，itemStats/itemActions 读取同一 selectedItem，并直通 controller API。
- GRV 只创建一次 controller；onOpened 显式打开 workspace right；`showDetailModal` 为只读 computed；旧 boolean 镜像 watcher 已删除。
- DetailPanel/edit/delete/action 的 close 不关闭右栏；right toggle=false/ESC/遮罩同时关闭右栏和详情；toggle=true 不创建详情。
- activity 仍在 show 之后 fire-and-forget，失败不回滚详情。
- 没有提前迁移 preview generation/late callback、图片/archive/截图/Anime、`detailPages`、资源字段回写、推荐、媒体组或阅读器。

因此本轮没有发现生产行为阻断；唯一问题位于新增测试文件本身。

## 2. 阻断：三个源码正则使用退格字符而非单词边界

`src/tests/round22c8-detail-panel-state.spec.ts` 的字节扫描发现：

- 第 728 行：`const selectedItem` 后为字符码 8（U+0008）。
- 第 737 行：`const showDetailDialog` 后为字符码 8。
- 第 738 行：`const selectedItem` 后为字符码 8。

文件中这三处表面显示为 `\b`，实际不是反斜杠字符加字母 b，而是单个退格控制字符。对应正则只会匹配“变量名后紧跟退格字符”的源码，不会匹配真实违规声明。

独立反例验证：

```text
badSelectedMatchesViolation=false
badDialogMatchesViolation=false
goodSelectedMatchesViolation=true
goodDialogMatchesViolation=true
```

也就是说，当前以下违规内容即使重新出现在生产源码中，三个门禁仍会错误通过：

```ts
const selectedItem = ref(null)
const showDetailDialog = ref(false)
```

这直接削弱了任务要求 23/24 的唯一所有权回归保护。全量测试为绿不能关闭该问题，因为假阴性测试的表现正是“错误通过”。

## 3. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试：12 files / 154 passed / 0 failed，其中 C8 新测试 29/29。
- 标准全量：262 files / 4999 passed / 4 skipped / 0 failed，exit 0，67.02s。
- `npm run build`：exit 0，900 modules，5.70s；只有既有 Vite/Sass/chunk 警告。
- `git diff --check`：exit 0；只有既有 LF/CRLF 提示。
- 本轮没有修改 JS，`node --check` 不适用。

实施报告中的两次全量分别为 4997 passed + 2 failed 和 4998 passed + 1 failed；两次总测试数都与 29 个 C8 新测试相符。Codex 本次独立运行最终取得 4999 passed / 0 failed。

## 4. 安全门禁

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`。
- 应用根 `Backups/`：670 个文件；最新仍为 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC mtime `2026-08-17T12:23:15.1894422Z`，总大小 65863680 bytes。
- 未写真实 SaveData；`pet-data.json` 不存在；桌宠冻结区零改动；无本轮项目内 tmp/bak/orig/rej 产物。
- 未安装依赖，未 commit/push/publish/PR，未 reset/checkout/restore/clean/stash，未删除或整理既有备份。

## 5. 下一轮边界

下一轮固定为 **Round 22C8 Fix1：源码所有权门禁控制字符修复**：

- 只修改 `src/tests/round22c8-detail-panel-state.spec.ts`、Fix1 报告和 CURRENT-STATE。
- 将三处 U+0008 替换为真正的正则单词边界 `\b`（文件字节必须是 `0x5C 0x62`）。
- 增加反例断言，证明正则对 `const selectedItem = ref(...)` 和 `const showDetailDialog = ref(...)` 返回 true，再由 `not.toMatch` 对真实生产源码执行禁止声明门禁。
- 增加该 C8 测试文件不得包含除 tab/CR/LF 外 C0 控制字符的检查。
- 不修改已经通过审查的 C8 生产文件，不进入 C9。

Fix1 通过 Codex 复验后，才可关闭 C8 并进入 C9。
