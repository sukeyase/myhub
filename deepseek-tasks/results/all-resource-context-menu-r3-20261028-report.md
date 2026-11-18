# 所有资源右键 R3 测试夹具修正报告

日期：2026-10-28。owner：`/root/all_resource_context_menu_impl`；parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`。

## 范围与依据

仅修改 APP/N 两个授权叶：

- `src/tests/desktop-rebuild/all-resource-context-menu-owner.spec.ts`
- `src/tests/desktop-rebuild/all-resource-context-menu-favorite.spec.ts`

读取了 `terra-combined-r2-20261028-report.md` 及 `repaired.json`、`related.json` 的四项首失败。首轮 JSON、日志及 R1/R2 报告、errors、receipts 均未修改。第四项 `round23-resource-library-actions.spec.ts` 的启动失败提示不在本批范围，本次未改。

R2 报告把收藏成功后的 timestamp 描述为保持，与实际 `favorites-repository` 合同不符。当前实现成功更新 timestamp 并保留 version；本报告更正此事实，不修改 repository，也不改写旧 R2 报告。

## 精确修正

1. favorite 贯通用例保留九类菜单→favoriteService→受控真实 repository/IPC/广播、`jsonData` 除收藏字段外不变、version、row/page identity 和页面索引断言。将旧 timestamp 不变断言改为：写入后的值是可解析时间且不同于夹具旧值。其他真假态、容器排除、cache/scoped 广播等断言保留。
2. AudioFolder 编辑用例在真实 `ResourcesEditDialog` 实例中按 `mode='edit'` 且 `visible=true` 选择目标，再核登记类、合法字段、原实例身份和真实取消零写；没有改成 add 期望。
3. 两个 fixture 的 `folderList`、`folderChildren`、`folderTreeChildren` 现在每次返回独立的 plain-data JSON 快照。owner fixture 的 `storedChildRows` 作为独立模拟数据库存储；保存/删除只修改该存储，保存 payload 也先复制，不会原位替换已返回的 renderer cache source。`replaceChildRows` 仍经真实 `folderTree.loadChildren` 入口装载新的 A→B 快照，原 stale-target 零写断言保留。
4. 缓存子资源保存成功后等待写操作、刷新、Vue 更新完成，再按 id 重新定位当前可见的 tree `MediaCard`；核模型名称和 `.media-title` DOM 名称。旧卡 wrapper 不再用作成功投影证明。保存失败、正确 `sqliteSaveResource` payload、零整页保存、同 id 异类型保护、删除取消/成功及 scoped-window 项均保留。

## 同步与验证边界

编辑前两个 APP/N 目标叶内容相同。修改后只逐文件从 APP 同步这两个叶到 N，并确认每个文件内容相同。R1/R2 其他文件没有同步或覆盖。

只做了源码阅读、目标片段核对和 APP/N 精确叶内容比较。按本批约束没有运行 tests、TypeScript、Build、GUI/Electron 或外部程序。因此无法判断这三项测试在修后是否通过；若首次复验仍红，应由 Terra 提供新的准确反例，本批没有推断或修改产品源。
