# 本任务错误与处理

1. 开始时宽泛 `git status` 输出被截断；后续仅看本批路径及 submodule 状态，未把截断输出当完整差异证据。两份实施回执第一次查错到 results 根，随后通过文件清单定位并读取 `results/task-completions` 中的原件。
2. 第一次尺寸菜单选择右边缘后未完成终点点击，误以为菜单未响应，按 Return 结束后重新观察菜单、选择尺寸并点击截图内坐标；最终截图宽 802，helper 独立回读 CSS 宽 800。没有使用窗口外坐标。
3. 查 `DesktopFrame.vue` 时猜错目录，`rg` 报不存在；随后用 `rg --files` 找到 `src/components/desktop-rebuild/DesktopFrame.vue`。没有修改文件。
4. 搜索旧全量结果时范围过宽并命中巨型 JSON，输出截断；随后只对精确的 `node-current-portable-r8-20261026.json` 读取计数。首次检查本轮 JSON 的 PowerShell 通配路径被 `rg` 当字面路径，改用 `-g` 过滤，未发现图像 data URI 或长 data 字段。
5. 检查交付文件不存在时，PowerShell 在 `foreach` 后直接接管道产生解析错误；随后逐项输出 `Test-Path`，确认报告、错误文件、回执均不存在后再写。解析错误未产生部分写入。
6. 点击窗口关闭后窗口不可用，但进程实际上驻留托盘；通过 PID/命令行及端口复核发现仍运行。对本次启动会话发送 Ctrl+C 后 exit 1，再核本次进程及端口均消失。该退出不是正常 exit 0 的证据，报告如实保留。
7. 开始前进程过滤覆盖 Electron、目标数据根、端口参数与交互 helper，但未包括独立配置的 `chrome-devtools-mcp.js` 服务。收口时发现 PID 43100 由 Codex app-server 启动，创建时间早于本次运行；不能证明其期间连接活动，因非本次启动而保留，不按名称终止。目标端口启动前及收口后均无监听；本次各 helper 自报 server cleanup confirmed/exit 0。后续启动前应连同已配置 MCP 服务一起明确归属和活动。
