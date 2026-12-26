# ADR 002　Windows 独立加密存储驱动

2026-12-25，起始 HEAD `f85bfbe295581a88c02a03dcbf3316c2b1f9e8d4`。S02.1 原生可行性门槛 PASS。产品 G1–G5 仍待验证。[边界](BOUNDARIES.md)和[探针实现及重跑方式](probes/driver/README.md)。

## 取舍

保留普通库 better-sqlite3 13.2.0、user_version 8 和原恢复校验。Windows x64 私密库选用 [better-sqlite3-multiple-ciphers 13.2.0](https://github.com/m4heshd/better-sqlite3-multiple-ciphers) 的本机绑定。选用试验所核实的 SQLite3 Multiple Ciphers 2.7.1 ChaCha20 配置，按[驱动配置接口](https://utelle.github.io/SQLite3MultipleCiphers/docs/configuration/config_sql_pragmas/)检查完整性认证与实际读取。使用独立目录、独立数据库、独立连接。禁止在原普通库上原位换密钥或自动回落到普通驱动。

| 选择 | 运行与维护代价 | 结论 |
| --- | --- | --- |
| 两个独立绑定 | 与现有同步数据库接口接近。包体增加一个绑定，需固定版本并在每次 Electron 升级后重跑 Windows 打包、断电及恢复验证。KDF、页认证与检查点另有开销。 | 当前选定。必须分开解包绑定，明确选择驱动，不能由模块搜索顺序猜测。 |
| [官方 SQLCipher](https://www.zetetic.net/sqlcipher/sqlcipher-api/) | 需另验原生集成、部署、许可与多平台维护。 | 可评估的后备路径。本次未测试该产品，不声明相同文件格式。 |
| 在普通 SQLite 上只加密单个字段 | 不能覆盖临时表、索引、历史页和 WAL 中所有字段。 | 排除。 |

## 主任务独立验证

全新 Windows 临时目录，除合成夹具外无用户库。普通驱动和私密驱动同驻。Node 24.24.0 运行 `run.cjs --node` 返回 0，见 [Node 输出](evidence/native-before.jsonl)。运行 `run.cjs --package` 返回 0，electron-builder 24.13.3、Electron 45.3.3、Windows x64，asarUnpack 目录成品，未联网发布或安装，见 [Windows 输出](evidence/native-windows-r1.jsonl)。均为四个独立进程。临时随机密钥只经管道传送。

- 新建、事务提交、回滚、活动 WAL 32,992 字节、自有临时表驻内存均通过。库和关闭后快照各 24,576 字节。
- 两个新进程分别解锁活动库及恢复副本，完整性和内容核对成功。错误密钥、普通驱动和测试损坏副本未能读取。第四个进程移走加密绑定，普通驱动继续工作，私密操作关闭。
- 14 个受控文件检查无明文测试标记，包含活动 WAL。另有接口、密钥、错误读回和磁盘内容检查。初版探针两次 cold-1 失败保留在[任务记录](../work/s02-driver/task-errors.md)和隔离输出中，不能与最终结果相加。
- 备份只采用阻止新增写入、排空读写句柄、截断检查点、关闭、独占密文快照、刷新文件、独立恢复和实际解锁核读。禁止未经验证的在线导出。S03 另行验证归档、恢复中断及原子切换。
- 本次只保证试验数据量下的正确性。未测大规模吞吐、密钥恢复向导、安装版和便携版私密能力。不得沿用普通库性能数值作为私密库结论。

[凭据与锁定策略](BOUNDARIES.md)约束后续实现。产品入口在普通桥接、会话撤销、缓存和日志的隔离未通过验证时关闭。
