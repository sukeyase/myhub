# 引擎下载准备 2026-10-28

仅准备隔离资源，未安装、运行或接入生产。

目录：C:/Users/34036/Desktop/codex/GreenResourcesManager/.grm-workspaces/game-engine-downloads-20261028

- KRKRZ： https://github.com/krkrz/krkrz/releases/download/1.4.0r2/krkrz_20171225r2.7z ，实际4330388bytes，curl exit0；官方Release1.4.0r2。现有7za只读列表显示krkrz_20171225/tvpwin32.exe、tvpwin64.exe、plugin/plugin64、license.txt，未解压或执行。发布页未见digest，本次不伪称已与上游digest比对。
- ONS Yuri： https://github.com/YuriSizuku/OnscripterYuri/releases/download/v0.7.6/onsyuri_v0.7.6_x64_win.exe ，实际3969536bytes，curl exit0。官方发布SHA256 bfa11a620b33f1e2189e766481d84ca8142959dacb29401ec60cb67874b17142，与下载文件实测相等；这是已授权标准下载完整性校验，不是仓库常规hash gate。

只使用系统现有curl与项目现有7za；当前启用的loopback proxy仅用于该curl参数，没有修改系统网络或安全设置。日志krkrz-download-20261028.log、onsyuri-download-20261028.log。GitHub发布文件不等于所有游戏兼容性已验证；接入参数以准确版本source合同与Terra隔离实测为准。

2026-10-28 main准备KRKR运行文件：先列35archive entries，无绝对/父级/冒号路径及symlink，目标krkrz-runtime此前不存在；用现7za解压至同隔离下载根，exit0。tvpwin32.exe/tvpwin64.exe/plugin/plugin64/license.txt存在，原7z保留。日志krkrz-runtime-extraction-20261028.log。未启动解释器、未系统安装、未改应用打包输入；此为资源准备，不是Terra运行验收。
