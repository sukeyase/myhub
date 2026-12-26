# S00 原生 Electron 冷启动

在 Windows 使用 Node 24。从作者根运行，传入主任务已经准备的生产 Vite 产物。参数目录必须是当前宿主 TEMP 下的 `myhub-s00-<32位小写hex>/vite/dist`，构建树不接受链接资产。

```powershell
node docs/myhub-roadmap/S00/probes/electron-startup/run.cjs --smoke $dist
node docs/myhub-roadmap/S00/probes/electron-startup/run.cjs --full $dist
```

Smoke 以 120 条合成数据运行一个真实 Electron 轮次。Full 使用 10,000 和 100,000 条数据，每种规模一次建库，运行 3 次预热和 30 次正式样本。每轮启动独立 Electron 45.3.3 进程，使用新的临时用户、会话和 Chromium 缓存目录。数据库和构建文件的宿主 OS 文件缓存可能被前轮使用，样本代表进程冷启。

探针加载生产 bootstrap、preload、renderer 和数据库，并调用已有 renderer IPC 核对首批记录及实际总数。首帧需要生产窗口的显示请求、已布局的启动页面和可见内容控件和含有效图像的离屏帧；组合就绪时间还包括数据库 IPC 校验。Electron 主进程 RSS、JS heap、应用工作集和 renderer 工作集在就绪时取样。任务栏、实际窗口显示、焦点、托盘、对话框及全局快捷键均由探针隔离，系统打开被阻断。离屏指标不等同于桌面可见窗口的视觉验收。

以各轮独立 Chromium 离线会话、URL 拦截和外部域名解析禁用阻断应用端点，Node 网络、DNS、衍生子进程和系统打开同时关闭。脚本不更改主机网络。生产源码、dist 和依赖只读引用。工作目录仅使用新建的宿主 TEMP 目录及其中的合成数据库、会话和配置。进程原始 stdout/stderr 不会转存。

成功时打印单份 JSON，含两种就绪时刻的偏移、内存、原始样本和最近秩 p50/p95。结果和每轮相对样本也保存在 `TEMP/myhub-s00-startup-<runId>` 下。失败输出固定阶段与随机 runId，首败的已写见证保留，停止后续轮次。探针使用生产 `app.quit()` 正常退出，并核对已观察到的进程已全部退出。超时仍活着的自有进程由验收者依据本轮证据处理，脚本不结束其它进程。


指定生产构建的 120 条 smoke 预验已通过。随机 runId 为 `4a2be688a4c24bfea43803196d4238c2`。实际离屏首帧 1,639.67 ms，生产 IPC 就绪 1,652.77 ms，整个进程退出 1,794.89 ms。验证 120 条真实返回、退出码 0、观测到的进程清空。完整 1 万和 10 万规模未运行。
