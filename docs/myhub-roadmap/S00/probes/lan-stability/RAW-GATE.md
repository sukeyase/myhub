# S00 原样 LAN 十轮门禁

适用于已审批的 Windows 专用离线 VirtualBox Host-Only 网卡与本机已有 Node 24.24.0。准备独占实体临时根，使应用目录精确位于 TEMP 下的 qa/green-resources-manager。使用实体源码与配置。可使用已准备好的依赖目录联接。不得在个人资料、正常应用目录或有外部网络路径的环境启用。运行中要保持既有外部隔离。

在上述 QA 应用目录，以该 Node 可执行文件的绝对路径运行。示例中 $node2424、$rawGate 和 $approvedAddress 由主验预先设置。地址不写入报告。

    $env:MYHUB_LAN_STABILITY = '1'
    $env:MYHUB_CI_ISOLATED_CHECKOUT = '1'
    $env:MYHUB_LAN_STABILITY_ADDRESS = $approvedAddress
    & $node2424 $rawGate

备用入口使用同一 QA 位置。先在 QA 测试目录放入 Git 916cee7b 的原文件，核对内容完整且保持相对导入，命名 src/tests/only-original-21.spec.ts。门禁通过确切文件与 21 项计数验证执行，冻结源的逐字内容由主验在准备时核对。

    & $node2424 $rawGate --original-21

每种模式各十轮，每轮用独占合成 profile、数据与临时目录。现有网卡脚本检查路由、转发与桥接。每轮检查真实产品的第一接口，继而启动单独的 Vitest 进程，使用原 portable 配置、原文件、threads 池和一个 worker。只附加 Vitest 内置 default 与 JSON 两个 reporter，在内存核对统计、单文件身份和每条断言状态。退出 0 且计数完整才能通过。原生退出单列无符号代码，缺统计用 null。没有测试前置 hook、资源插桩、测试标题筛选和失败重试。

标准输出与本轮独占的 TEMP 下 s00-raw-*/results.jsonl 只有匿名 JSONL。原始 Vitest 输出仅在内存读取，证据无地址、路径、信任材料、错误正文或测试标题。普通测试失败后继续下一个预定轮次，汇总保留最早失败。接口证明不成立时停止，退出 2；任一测试轮失败退出 1；全组通过退出 0。测试临时目录和匿名结果留在主验创建的专用 TEMP 内，随该根统一收尾。

仅供定向验收。既有 24.15.0 原生首败、两项 Windows 链接前提和 Electron 同进程证书错误另行保留。
