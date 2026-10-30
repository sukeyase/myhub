# Reader/Menu R3 精确修复报告

- 日期：2026-10-30（Asia/Shanghai）
- owner：`/root/reader_menu_r3_repairs`
- parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`
- deliveryId：18ada8ef-086b-4eea-ae0d-a7198b4416f7
- 状态：`stopWrites`
- APP：`C:/Users/34036/Desktop/codex/GreenResourcesManager/.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager`
- N：`C:/Users/34036/Desktop/codex/GreenResourcesManager/.grm-workspaces/node-current-20261023/green-resources-manager`

## 授权范围

仅修改并同步 APP/N 的一个生产叶和五个测试叶：

- `src/components/GenericResourceView.vue`
- `src/tests/resource-reader-action-contract.spec.ts`
- `src/tests/media-group-novel-action-owner.spec.ts`
- `src/tests/desktop-rebuild/grv-text-reader-exit-owner.spec.ts`
- `src/tests/desktop-rebuild/folder-menu-expand-inline.spec.ts`
- `src/tests/desktop-rebuild/running-resource-context-menu.spec.ts`

修改前六叶的 APP/N 文本逐一相同；修改后再次逐一文本比较，六叶全部相同。仅执行逐文件同步，没有目录复制。

## 根因与修复

1. `GenericResourceView.vue` 的遮罩、右上角关闭和取消按钮将 DOM `MouseEvent` 作为 `closeTerminateConfirmDialog` 的首参，误与当前菜单快照比较。三个模板绑定改为显式无参调用。函数内 `expectedMenuTarget` 快照 guard 及确认/终止路径保持原样。
2. 两份 reader spec 的 shell stub 调用右侧 slot 时漏传参数。真实 `AdaptiveWorkspaceShell.vue` 对 right slot 提供 `closePanel`。两处 stub 现在传入 `{ closePanel: () => {} }`；页面和 reader 业务逻辑未 stub。
3. `grv-text-reader-exit-owner.spec.ts` 的合成 API 已多处调用 `clone`，但该文件没有定义或导入。补上与两份兄弟 reader spec 一致的 JSON 深拷贝 helper，保留传入、返回和保存数据的分离。
4. `folder-menu-expand-inline.spec.ts` 删除冲突的 `FolderTreeChildren: false` stub 注册，让 GRV 已导入的真实递归组件解析；子卡可见性、类型、标题、请求和保存断言不变。
5. `running-resource-context-menu.spec.ts` 将 `Date.now()=100` 的 mock 移至 GRV mount 之前，使 Vue listener 的 attached 时间与后续事件使用同一时钟基线；随后切到 200 的身份替换断言和其他业务断言不变。已有 `afterEach` 恢复全部 mocks。

## 范围与验证

没有删除或放宽业务断言，没有修改 timeout、测试平台或被测逻辑，没有发现需扩展范围的产品问题。APP/N 六叶同步完成。

本任务未运行测试、TypeScript、Build、GUI、引擎或任何门禁，未启动 Electron。Terra 修后验证仍待执行；33 pass/26 fail 是保留的首次结果，不被本报告改称为通过。

根 Git 的 `.grm-workspaces/` 由 `.gitignore` 忽略，因此针对 APP/N 叶的根仓库 `git diff` 无内容；这不用于判断文件一致性。以实际六叶 APP/N 文本比较作为同步证据。未执行 Git 写操作。