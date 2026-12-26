# S00.2 同组 LAN 稳定性观测

在已准备好依赖和合成数据隔离的 QA 根内，当前目录必须是 QA 副本的应用目录（包含 `src/tests/lan-mobile-host.spec.ts` 和已安装的 `node_modules/vitest/vitest.mjs`）。可以从 QA 目录调用作者根中的本探针。探针只使用 QA 当前目录的测试、生产文件和依赖。

将已确认的专用 Windows VirtualBox Host-Only IPv4 放入 `MYHUB_S00_LAN_ADDRESS` 或本探针专用的 `MYHUB_LAN_STABILITY_ADDRESS` 环境变量。保持主机现有网络配置。启动示例中的 `$lanProbe` 是主任务事先定位的本目录 `run.cjs`。运行命令和保留的证据均无需包含实际地址。

```powershell
$env:MYHUB_LAN_STABILITY = '1'
node $lanProbe
```

默认命令执行 10 轮现有全文件 29 项。每轮独立子进程、独立临时根、单个 Vitest threads worker，保留同文件内的顺序和同进程原生资源生命周期。各轮之间重新核验隔离；每轮前与 worker 初始分别核验。每轮无重试，120 秒进程超时。首次失败保留，后续安全轮次可继续；隔离或 guard 失败停止。

原始反例模式只执行一轮 21 项。主任务须将冻结的原测试副本放进 QA 应用的同一测试目录，命名为 `only-original-21.spec.ts`，保持同样的相对导入。脚本不生成、覆盖或筛选该文件。

```powershell
node $lanProbe --original-21
```

选中的网卡必须具备唯一私有 IPv4、名称经系统验证为 VirtualBox Host-Only、无 IPv4/IPv6 默认路由和网关、转发及桥接关闭。只检查所选接口。启动后 worker 仅向产品披露该适配器，并拒绝任何非该地址的 listener（包括通配符）和夹具 HTTPS/TLS 目标。产品门禁、会话和测试源码保持原样。原测试的证书预取通过当前进程真实 HTTPS listener 的公开证书建立 CA 信任，第一条 TLS 连接也保留验证，既有客户端指纹和后续 TLS 检查继续执行。测试临时根带合成标记。SQLite 文件路径限制在本轮合成根内，内存库也可用。现有文件和用户数据不进入探针。

每轮只输出结构化计数、固定错误分类、进程退出状态和最近用例序号。没有原始 stdout、堆栈、测试标题、地址、凭据、证书或本机路径。独立临时树包含每轮检查点与聚合日志；若原生退出前未到达 reporter 或尾部检查点，相应字段为 null，禁止补零或判通过。Windows 退出码按无符号十进制保留，原生分类优先于 reporter 缺失。父进程仍保留首次失败所在轮及所有已写检查点。

- 数据库统计成功构造、显式 close 调用和真正由打开转为关闭的连接数。未显式关库不由垃圾回收推定已关。
- 流观察记录 LAN server 栈中的 AbortController 调用及实际信号转变。现有用例断言流取消；此计数不区分 reader、过期、停服和 unpair 原因。
- Timer 和选定 native async resource 通过 async_hooks 统计从用例开始创建且未报告 destroy 的项目。定时器区分可见引用状态，native 动态库载入计数来自真实 dlopen 返回。保留逐用例、用例组结束和额外一轮事件循环的样本。未直接观测 SQLite 内部原生对象终结、进程外句柄、操作系统 socket 缓存或任意无 async_hooks 可见性的资源。
- 监听通过真实 listener 的 listening/close 事件及最终 listening 状态取证。未处理 rejection 由原 Vitest reporter 的错误分类计数，未注册会吞掉 rejection 的额外处理器。异常 monitor 仅计数。观测包裹和记录可能改变时序，无异常的一轮不能推翻已有原始崩溃。
- `GROUP_PASSED` 表示该轮项目数、Vitest 退出和核心观测均齐全，未见未关数据库、残留 listener、未处理异常或 guard 拒绝。定时器和原生 async resource 是检查样本，需结合逐轮计数及具体资源类型判读，不等于系统级泄漏结论。

作者侧仅执行语法解析、默认关闭检查和两个静态自测。真实 LAN 执行交主任务。
