# 第23阶段｜导航组件化测试类型逃逸与样式作用域修复 Codex 独立重新验收

验收日期：2026-08-23
验收编号：ACCEPT-088
验收结论：**通过**

## 1. 结论

ACCEPT-087 的两个阻断已真实关闭：新增导航组件化 spec 不再含类型逃逸，门禁使用 TypeScript AST 扫描真实语法节点并覆盖测试自身；从 scoped 样式迁出的版本规则已收窄为 `.sidebar .version`。23A-16“App 壳层导航区域组件化与应用标识收敛”整体通过，允许进入“第23阶段｜App 壳层全局对话框宿主与启动遮罩组件化”。

## 2. 阻断关闭证据

- 原两处 `as unknown as` 已改为直接调用 `saveManager.__resetSettingsSaveStateForTest()` 与 `appearanceManager.__resetForTest()`；生产对象公开方法类型真实可用，TypeScript 0 diagnostics。
- `findForbiddenTypeEscapes()` 用 `ts.createSourceFile()` 遍历真实 `AsExpression`，识别 any/unknown 断言及嵌套 unknown 链；扫描列表包含测试自身，并用旧违规形态探针证明会被识别。测试描述、字符串与正则不被误当成真实断言。
- `sidebar.scss` 不再存在裸顶层 `.version`；新规则为 `.sidebar .version`，内部视觉值保持；既有 `.nav-footer .version` 保留并按源序覆盖 footer 细化样式；App.vue 没有重新加入重复规则。
- 返工没有修改 App.vue、四个 app-shell 生产组件、types.ts 或其他既有测试；上一轮完整组件化生产实现保持。

## 3. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 返工及关键回归：7 files / 135 passed / 0 failed（新增 spec 29 例）。
- 标准全量：283 files / 5694 passed / 4 skipped / 0 failed，exit 0。
- `node scripts/check-ui-emoji.js`：exit 0。
- `npm run build`：exit 0，built in 8.25s。
- `git diff --check`：exit 0（仅 LF/CRLF 提示）。
- 本批无新增或修改纯 `.js` 文件，`node --check` 不适用。
- 返工未修改生产行为，按 ACCEPT-087 边界不重复运行 Electron；上一轮安全 smoke PASS 证据保留，导航、折叠、拖拽与批量导入由定向和全量回归覆盖。

## 4. 数据与安全

- 验收前 HEAD：`32ae06c1a12198fc04f1965fb7b2a90ff36ec0fc`；`origin.pushurl=DISABLED`，`push.default=nothing`。
- 数据库前后保持 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`。
- 主 Backups 670 files / 65863680 bytes；`pet-data.json` 不存在；12 个历史 ABI 探针目录不变；`grm-smoke-*`、`grm-cdp-*` 均为 0。
- `src/fun-ui` 既有脏子模块和桌宠冻结区保持；未发现临时或调试产物。

## 5. 放行

下一唯一任务：**第23阶段｜App 壳层全局对话框宿主与启动遮罩组件化**。必须按设计完整抽取全局批量导入宿主边界，不得同批进入 Round 23B。
