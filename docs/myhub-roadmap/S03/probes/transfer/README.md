# S03.3 离线维护窗口合成演练

由主任务在 Windows x64 作者根运行。先将本批向导文件及依赖同步到独立已有 Electron 45.3.3 试验副本。保持 <stage> 为副本的 green-resources-manager 目录，父目录名为 stage，其上级为系统临时目录下符合 S02 规则的 myhub-s02 独占目录。在 stage 目录预置 .myhub-s03-transfer-stage，内容为 S03_OFFLINE_TRANSFER_STAGE_V1（纯 ASCII、无换行）。

```text
node docs/myhub-roadmap/S03/probes/transfer/run.cjs <stage>
node --test docs/myhub-roadmap/S03/probes/transfer/static.test.cjs
```

运行器只读试验副本，并在系统临时目录另建 myhub-s03-transfer-* 专属目录、一次性随机见证和浏览器资料目录。普通主进程、常规浏览窗口、索引后台、备份和 LAN 均未启动。维护协调器确认唯一进程、全新普通库和专用窗口后，才将两个测试库的独占租约给实际向导。使用继承自 S02 的隔离层和真正的 Electron BrowserWindow，窗口隐藏且静音，浏览器离线。剪贴板、外部程序、网络及系统集成由探针限制。普通 v8 采用现有迁移，私密库采用实际原生驱动和 Windows safeStorage。

演练从真实表单点击预检和确认。正向迁移到私密后，校验普通存储、普通搜索和普通数据库文件中的标记已清除，密文库内恰好一条引用。反向迁移通过相同界面回到普通库，两次重复尝试分别因无可迁移来源或已存在目标而被拦截。随后向真正的 powerMonitor 对象发出模拟屏幕锁定事件，并核对窗口和渲染上下文销毁、数据库关闭、租约撤销。最后用只读 v8 连接复查普通记录，核对私密数据库密文及合成原件。有待恢复的异常退出、物理断电、系统级锁屏、媒体播放和发布版入口仍需独立验证。

stdout 与临时 TRANSFER.jsonl 仅使用固定阶段码和布尔值。运行器保留本轮自有临时目录及首失败证据。普通库和原件均为本轮新建的合成夹具。
