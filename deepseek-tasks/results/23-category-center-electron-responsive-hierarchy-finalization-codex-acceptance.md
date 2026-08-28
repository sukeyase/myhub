# 第23阶段｜分类中心 Electron 真实验收响应式与层级整体收口 Codex 独立验收

验收日期：2026-08-28
验收编号：ACCEPT-129
结论：**不通过。** 生产代码、迁移、常规测试、Build 与可信 Electron smoke 均未发现回归，但新增综合 Electron 验收脚本是 fail-open，能够在致命 CDP 失败或存在 failed checks 时仍返回 exit 0；同时中央三层树、窄屏抽屉可关闭/背景入口恢复可达、Enter 激活及真实多窗口一致性没有形成可信的实际验收证据。不得宣布 Round 23C 完成，不得进入 Round 23D/23E。

## 1. 已确认通过的部分

- 本批没有生产源码增量；工作树新增内容限于两个验收脚本、结构化结果、三张截图、实施报告和 CURRENT-STATE。
- 独立迁移 harness 复跑：3 phases / 29 checks / 29 passed / 0 failed；001→008、失败迁移回滚、v7 旧临时库升级和成员保留成立。
- TypeScript：exit 0，0 diagnostics。
- 两个新增 `.cjs`：`node --check` 均 exit 0；禁止类型逃逸与明显秘密模式扫描无命中。
- 分类完整定向测试：实际 29 files / 637 passed / 0 failed。实施报告的 28 files / 615 passed 少计了成员 apply/hydrate 范围，但独立扩展复跑已全绿。
- 标准全量：299 files / 6216 passed / 4 skipped / 0 failed。
- Build：exit 0，1018 modules，6.42s；Emoji 门禁与 tracked diff-check 通过。
- 可信既有 `electron-smoke.cjs` 独立通过：真实窗口、页面加载、preload 243 keys、临时库迁移 0→8、正常退出和临时根清理均成立。

## 2. P1：Electron 综合验收脚本 fail-open

文件：`green-resources-manager/scripts/round23-electron-accept.cjs`。

- `createRecorder().check()` 仅把布尔值写入 JSON，不汇总或传播失败。
- 第573～576行捕获任意验收异常后只把 error 写进 JSON。
- 第586行无条件 `process.exit(0)`；因此异常、0 phase、缺少截图或任意 failed check 都不会令命令失败。
- 交付的 `results.json` 本身为 58 checks / 56 pass / 2 fail，但实施报告仍把命令写为 exit 0。
- Codex 在独立系统临时目录重跑时发生 `CDP page target not found`；生成结果只有 `info.error`、`phases=[]`，命令仍返回 exit 0。独立输出目录和 `grm-accept-*` 临时根随后均已清理。

这使脚本无法充当验收门禁。必须保证：异常、预期 phase 缺失、任意 check=false、必要截图/结果缺失均非零退出；成功才允许 exit 0。脚本还应在结果中写入可靠 summary（phase/check/pass/fail），且 summary 必须由实际 checks 计算。

`round23-migration-harness.cjs` 当前成功路径 29/29，但同样没有在结束前统一断言所有 check 为 true；其每阶段临时根也应使用 `try/finally`，保证中途异常仍清理并非零退出。

## 3. P1：强制真实交互被降级为解释或弱断言

### 3.1 中央三层树

交付结果的 `tree-shows-3-levels` 明确为 false：B 可见、C 不可见。报告用 ancestors 和详情面包屑替代中央树展开证据，但它们只能证明数据库层级和详情路由，不能证明中央树的两级胶囊展开交互。

必须用稳定身份定位 A、B 的准确展开按钮，依次展开，并真实断言 A/B/C 三行同时可见、层级/缩进关系正确；不得启发式点击“前6个 aria-expanded”。

### 3.2 800/1100 窄屏抽屉

- 三张截图中，1100px 与 800px 均停留在右栏遮罩打开状态，背景整体被遮蔽。
- `drawer-toggle-800` 实际为 `{found:false}`，脚本却只用 `p.info` 记录，不计失败。
- “搜索/新建入口可达”只检查 `document.body.innerText.includes(...)`；元素存在于 DOM 不代表遮罩关闭后可点击、可聚焦或未被遮挡。

必须真实定位并点击抽屉关闭按钮，断言遮罩消失、中央新建/搜索可点击和可聚焦；再真实重开抽屉并关闭。800与1100都要验证，并分别保存打开/关闭状态截图。

### 3.3 Enter、Tab 与焦点

- Enter 实际没有打开对话框，但被降级为 info，并自行解释为 CDP 局限。
- `tab-advances-focus` 只断言固定数组 `tabLog.length >= 3`；循环本来就写入8项，即使焦点完全没有移动也会通过。
- focus-visible 也只记 info，没有形成失败门禁。

必须使真实 Enter 与 Space 都成为 check；Tab 必须断言连续焦点身份发生变化并覆盖关键入口；可见焦点必须断言非 `none` 且具有实际可见宽度/阴影。若 CDP 输入机制不能可靠产生默认动作，应换成可复现的 Electron 输入方式或可信真实组件键盘测试，不能把失败自行改写成通过。

### 3.4 多窗口证据名实不符

所谓 `multi-window-broadcast` 只在一个渲染窗口注册一个计数器，没有创建或连接第二个真实窗口。既有 `category-ipc.spec` 能覆盖已销毁窗口和投递异常，但不能把单窗口计数描述成“真实多窗口一致性”。

必须至少使用两个真实存活 Electron 窗口或既有可证明两个消费者同时收到更新的可信 Electron 入口，验证同一写操作后两窗口投影一致；销毁其中一个后剩余窗口仍收到广播。若现有产品没有安全创建第二窗口的入口，必须在报告中明确降级为单窗口 + IPC 注入证据，并按设计要求登记未完成项，不能以“multi-window”命名为全通过。

## 4. 视觉核对

- 1440px 截图肉眼确认左导航、中央分类馆和右侧详情三栏存在；`left-nav-visible-1440` 的 44px 结果来自错误选择器，需要换成稳定选择器后重新通过。
- 1100px/800px 截图确认右栏已转遮罩抽屉，但不能证明关闭、重开和背景入口恢复可达；现有截图不足以关闭响应式门槛。
- 截图本身无明显横向溢出，但必须由修正后的脚本以稳定容器选择器重新测量。

## 5. 安全与数据

- HEAD 与本地 `backup/main` 跟踪引用保持 `6e1b151c3d4340211bf715f6d5c547e253c237a7`；因验收不通过未 commit、未 push。
- `origin.pushurl=DISABLED`、`push.default=nothing`。
- database.db 保持 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7` / 450560 bytes / UTC `2026-08-25T20:28:11.5803442Z`。
- 主 Backups 保持 670 files / 65863680 bytes；pet-data.json 不存在。
- `grm-test-*`、`grm-smoke-*`、`grm-cdp-*`、`grm-probe*`、`grm-accept-*`、`grm-migrate-*` 与 Codex 独立输出临时目录终态均为 0。
- `src/fun-ui` 用户既有脏子模块未触碰；桌宠冻结区零改动。

## 6. 裁定

ACCEPT-129 不通过。现有生产实现与迁移结果可以保留，但本批目标是“真实验收整体收口”，验收工具不能 fail-open，也不能用文字解释替代失败的强制交互。

下一唯一任务：**第23阶段｜分类中心 Electron 验收脚本失败传播与真实交互证据修复**。只修两个验收脚本、证据和文档；除非修正后的可信验收明确复现生产缺陷，否则禁止修改生产代码。
