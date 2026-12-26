# S01 旧库预检离屏启动探针

从作者根以 Windows Node 24 运行，使用已经构建的本轮生产 Vite。构建路径必须位于当前宿主 TEMP 下，目录形状为 `myhub-s00-<32 位小写十六进制>/vite/dist`，不可有链接目录、链接资产或硬链接文件。必须已有仓库依赖中的 Electron 45.3.3。探针不会安装依赖或构建产物。

```powershell
node docs/myhub-roadmap/S01/probes/review-startup/run.cjs $dist
```

探针生成独占 TEMP 运行根，复用 S00 构建树检查、应用覆盖目录、进程与 Chromium 离线隔离。S00 文件不改写。运行根的 manifest 标注 `s01-legacy-review`，没有原始 stdout/stderr。结果和固定阶段失败证据保存在这个根下，终端只输出随机运行标识、阶段、计数及布尔值。

1. Electron 的 Node 模式通过生产迁移创建合成数据库，写入一条使用规范类型 `website` 的旧网站记录，保留 v8 版本、行时间和行版本，并删除本轮可缺省的两个策略附表。播种时同时确认生产索引确实建立一条资源描述。
2. 真正的生产 bootstrap、preload 和 Vite 依赖同一个独占数据库。探针验证 pending 提示、active 屏幕、两阶段普通读取和 LAN 状态拒绝、按类型分页及一次普通确认。点击完成后，普通界面通过正式 IPC 读回同一条合成记录，数据库保持 v8，原行和审核状态正确。
3. 正常退出并核对本轮进程退出后，在新 Electron 用户与会话目录冷启动，验证同一合成数据库保持完成状态，普通接口可读。原生窗口保持离屏，不调用系统托盘、宿主账号或外部网络服务。

原生窗口截图、跳过路径、多盘别名、实际 LAN 客户端和发布成品不属于此探针。若阶段失败，保留对应的 `failure.json` 与 `witness.json`。超时不强制结束任何进程，报告保留自有根和进程归属供主任务查看。

普通读取阶段会记录回复是否成功、返回总数和行数、身份及内容是否匹配，以及白名单错误码。见证不会记录行内容。

静态检查不会启动 Electron、打开 SQLite 或创建临时运行根。

```powershell
node --check docs/myhub-roadmap/S01/probes/review-startup/run.cjs
node --check docs/myhub-roadmap/S01/probes/review-startup/review-probe.cjs
node --test docs/myhub-roadmap/S01/probes/review-startup/static.test.cjs
```
