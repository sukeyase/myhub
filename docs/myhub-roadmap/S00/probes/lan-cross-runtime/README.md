# S00 LAN 跨运行时预验

在 Windows 使用已准备好的 Node 24.24.0 客户端和作者根现有 Electron 45.3.3。先确认专用离线 VirtualBox Host-Only IPv4 已通过项目门禁。沿用现有 LAN 稳定性预检及产品首接口要求，不更换网卡和路由。

```powershell
$env:MYHUB_LAN_STABILITY = '1'
$env:MYHUB_LAN_STABILITY_ADDRESS = $approvedOfflineAddress
& $node2424 docs/myhub-roadmap/S00/probes/lan-cross-runtime/run.cjs
```

父进程是 Node HTTPS 客户端。子进程通过已安装的 Electron 原样运行产品 `createLanMobileHost`，无需图形窗口。子进程经专属 IPC 提交实际监听器的公开证书给父进程。父进程仅针对该连接使用该证书，校验签名、IP SAN、会话指纹和实际 TLS 对端，不修改证书库。客户端和服务端均复验指定的首选接口，服务端在每次启用前重新检查。

这是一组跨进程 smoke，只有一次成功配对。覆盖未授权请求、一次性配对码重放拒绝、非空合成列表、已验证 TLS 连接在停服时关闭、停服后端口拒绝，以及使用重启后新证书复查旧令牌已失效。第二个监听器也必须正常停服。

输出仅包含固定阶段、错误类别、少量计数和运行时版本。证书、地址、指纹、口令、令牌、合成内容和原始日志均不写入输出。若父进程报告 TLS 验证错误，该阶段由 Node 客户端执行、监听器由 Electron 提供。该结果用于区分运行时角色，不替代原 21 项同进程回归。

交付前只做语法检查和无效运行时入口拒绝检查，未启动监听器或执行网络回归。