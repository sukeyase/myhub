# 7-Zip 隔离测试资源准备

2026-10-29，main资源准备；不是工具运行或压缩功能验收。

官网 https://www.7-zip.org/download.html 当前指向26.05（2026-10-21）。下载官方 https://github.com/ip7z/7zip/releases/download/26.05/7z2605-x64.exe 至 .grm-workspaces/archive-tool-downloads-20261029/7z2605-x64.exe，实际1663506 bytes；GitHub release API的size一致，SHA256发布digest与下载值均为fd99e86f57d8f429ef5ed045bf98315af962e2309b0f1ba87a147a44c71647d0。该校验仅属于已授权下载完整性，不是常规工作树hash门禁。

没有执行安装程序。使用项目原有7za 21.07读取该SFX作为7z数据，先确认选定5项均为普通文件，再仅提取7z.exe、7z.dll、License.txt、readme.txt、History.txt到新目录：

C:/Users/34036/Desktop/codex/GreenResourcesManager/.grm-workspaces/archive-tool-downloads-20261029/runtime/7-Zip

实际目录仅这5项；7z.exe为577536 bytes、7z.dll为1908736 bytes，exe VersionInfo为26.05。列表selected-files-listing.txt与extraction.log在下载根。首次完整archive列表输出过宽截断，后准确5项列表补核；不把截断当完整清单证据。

本机标准位置只读元数据显示C:/Program Files/WinRAR/WinRAR.exe为7.1.0，两处标准7z候选未见。没有修改系统程序、注册表、PATH或应用生产候选路径，没有安装依赖，没有运行新7z或真实压缩/解压，没有读取用户档案。

后续仅Terra在明确owned样本/授权下运行此完整7z工具；若通过单进程ProgramFiles指向owned runtime测试候选发现，必须明确为QA环境，不能把项目缓存硬编码进生产或声称用户系统已安装7-Zip。是否捆绑发布/提供工具设置另核当前产品合同及许可证。本次准备不证明任何格式、密码、路径越界或应用集成通过。
