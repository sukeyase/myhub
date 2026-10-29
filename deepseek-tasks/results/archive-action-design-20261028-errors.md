# 压缩解压设计任务私有错误记录

2026-10-28；owner `/root/archive_action_design`；parent `01a16425-eb5d-7801-a4df-5d155ae7e774`。本文件供 main 审阅后决定是否追加共享 ledger，本任务不写共享 ledger。

1. 初次把 AGENTS/CURRENT/WORKFLOW/INDEX、后续大段源码和大 Git status/diff 合批输出，多次超过输出预算而截断。已按准确文件/函数/行段补读有关权威、backend完整三个handler、useArchive完整源、当前GRV owner和菜单投影；未以截断输出当完整证据或运行通过。一次相关diff筛选仍带入大CRUD hunk而截断，之后已按三个准确小hunk补核菜单/准入变化；其余合同判断依此前已完整读取的准确源函数，不声称完整审完所有GRV dirty。
2. 探索时猜 `src/types/electron.d.ts`、`src/utils/storageGuard.ts`、`src/utils/resourceAvailability.ts`、`src/utils/resourceActionAvailability.ts`、`src/configs/resources/software.ts` 不存在。随后通过 rg --files/实际import定位 `src/global.d.ts`、`src/services/executeGuardedResourceAction.ts`、`ResourceAvailabilityService.ts`、`soft.ts`；未以错误搜索推断服务缺失。没有写错误路径。
3. 一次在APP workdir读取P的相对receipt路径失败，之后改在P明确workdir正确读 `deepseek-tasks/results/task-completions/all-resource-context-menu-design-20261028-r1.md`。未写P/results副本，未迁移/改写历史回执。
4. 为核命令行细节的一次网页检索仅将domain写在query，返回了第三方手册；没有把这些非primary结果作为合同事实。随后限定官方域/仓库，但两条猜测官方raw manual URL返回404。没有下载/运行或采用猜测的开关结果；最终设计把具体非交互行为列为实现/验收必须证明的要求，当前生产问题结论仍仅来自准确本地源码。
5. 追查卸载后的退出等待时猜 `electron/services/main-service-quit-wait.js` 不存在；已枚举并实读真正 `electron/services/application-exit.js`、main.js 的stopServices接点及既有 `src/tests/desktop-rebuild/main-service-quit-wait.spec.ts`。因此在交付前把提议白名单从10生产/3新增tests精确修订为11生产/4tests（含一个既有退出spec），仅补必要main drain依赖；没有实际写这些源码。本文当前计数为最终11/4，旧草稿未发通知或建回执。

本轮所有命令仅只读查询/文档写入工具调用；没有生产/tests/tools写入，没有门禁、GUI、外部程序或下载运行，没有真实数据访问、Git写操作或权限绕过。
