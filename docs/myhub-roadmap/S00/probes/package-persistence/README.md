# S00 Windows 成品持久化验收

在 Windows 上使用 Node 24。主任务先准备宿主 TEMP 的实体目录 `myhub-s00-packaged-<32位小写hex>`。脚本只接收 TEMP 的直接子目录，拒绝目录链接。分别准备如下产物。

| 变体 | 输入 |
| --- | --- |
| installed | 同一轮 NSIS 的 app-64.7z 原样提取到 `installed/`，包含 `installed/myhub.exe` 和 `installed/resources/app.asar` |
| portable | 同轮外层成品 `portable/myhub_Portable_<版本>.exe` |

从作者根各执行一次。两变体使用各自的新目录 `qa-installed` 和 `qa-portable`。存在同名验收目录时拒绝重用，保留失败现场。

```powershell
node docs/myhub-roadmap/S00/probes/package-persistence/run.cjs installed $root
node docs/myhub-roadmap/S00/probes/package-persistence/run.cjs portable $root
```

`installed` 覆盖 NSIS 安装载荷中的实际应用，属于提取后验收。没有执行安装器、写入安装注册表或验证卸载。便携验收启动外层包装，另核对其子进程确实处于本轮临时解包目录。

两条线各启动三个新的成品进程。第 1 次用产品 IPC 新建一条合成 TXT 资源、设置收藏、保存合成封面并记录 25% 进度。第 2 次冷启先复验旧值，再更新名称、封面和阅读进度至 65%。第 3 次冷启复验更新后的值。每轮确认库路径和本轮生成的 TXT 后才访问资源。每次核对页面成员、收藏查询、原版 `custom-cover:` 图片解码及原有阅读状态 IPC。正常关闭由产品关闭窗口 IPC 触发，脚本验证应用和外层进程均退出零、回环端口关闭。

Chromium 使用临时用户目录、仅回环的拒绝代理、禁用域名解析与后台网络。已有的生产更新入口不会发起请求。连接 CDP 前核对端口独占回环、PID 链、应用映像和 Chromium 用户目录，随后仅操作原始 ASAR 的入口 renderer，并关闭该 renderer 的外部 HTTP、HTTPS、WebSocket 和 FTP 请求。脚本不改任何系统网络设置。上述约束覆盖本脚本使用的成品入口与动作。若需要从操作系统层验证任意潜在外部连接都不可达，应使用已有的网络隔离环境。

成功结果只含变体、轮次、计数和退出结论。失败结果记录固定阶段，保留自有临时夹具。失败时，只有已复核隔离路径的会话才会收到产品退出请求；脚本不会杀其它进程。原始成品标准输出、错误、端口、调试 URL、TXT 正文和封面身份不写入验收结果。失败文件中的两个数字 PID 只用于核对本轮进程。
