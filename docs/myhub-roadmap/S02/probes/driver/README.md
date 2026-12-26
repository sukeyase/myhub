# S02.1 独立 Windows 原生驱动试验

以下命令在作者根运行。第一个路径为主任务已准备的加密驱动独立 npm 项目，第二个路径为既有应用依赖根。

~~~powershell
node docs/myhub-roadmap/S02/probes/driver/run.cjs --package '<isolated-temporary-root>/driver' (Resolve-Path green-resources-manager).Path
~~~

脚本每次创建新的系统临时目录，输出证据目录以便保留首败。以本地 Electron 45.3.3 dist 和 electron-builder 24.13.3 生成 Windows x64 目录成品，参数为 --win --x64 --dir --publish never。禁用原生依赖重建和签名编辑，显式解包两个本机绑定。无需系统安装。实际试验启动 win-unpacked/MyHubDriverProbe.exe，只接受四次独立进程的结果和退出状态。打包日志在该目录的 build.log，定向结果在 synthetic/*.json。替换参数为 --node 可自验 Node 原生绑定和夹具流程。

父进程为单次试验随机生成 32 字节测试密钥，仅经子进程 stdin 管道传入。子进程先设置 ChaCha20 并调用库的 key(Buffer)，然后核查 SQLite3 Multiple Ciphers 2.7.1 身份、密码套件及 HMAC 检查开关。原生包为 better-sqlite3-multiple-ciphers 13.2.0，底层为 SQLite3 Multiple Ciphers，采用现有 Windows x64 预构建绑定。同进程使用 better-sqlite3 13.2.0 对普通数据库单独读写。

源库保持活动 WAL 时检查独立读句柄和数据可见性，验证事务提交、回滚、内存临时表，并检查驻留 WAL 的大小和测试标记。备份使用 SQLite 截断检查点并关闭写入进程的全部句柄，再独占创建密文副本、刷新文件。恢复复制到独立目录，两次冷启都检查源库和恢复库的完整性及两条合成记录。源库、快照和恢复库都须拒绝随机错误密钥及普通 SQLite 打开。损坏副本须拒绝可读状态。缺驱动试验在自有成品里短暂移开加密原生绑定，验证失败时普通库仍正常读写，并恢复该绑定。

包的公开 backup(filename, options) 没有目的密钥参数。包源码 src/objects/backup.cpp 以 sqlite3_open_v2 打开目标连接后直接调用 sqlite3_backup_init，该路径没有为目的连接注入密钥。试验采用关闭所有句柄后的密文快照。产品采用此策略前仍需定义覆盖所有句柄和写入者的排他协调、恢复原子提交及异常中止处理。

标记检查覆盖活动 WAL、数据库、合成备份、恢复副本和应用控制的临时与运行目录。标记检查与文件头、驱动身份、密钥读回及失败关闭检查共同形成验收证据。试验范围限隔离目录成品和合成数据。产品密钥生命周期、密码验证延迟、真实锁定与渲染权限、异常退出恢复、操作系统页文件及内存转储、正式安装包均需独立验收。
