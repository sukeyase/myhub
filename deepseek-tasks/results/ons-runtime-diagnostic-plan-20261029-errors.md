# ONS runtime diagnostic plan — task errors

2026-10-29；owner：`/root/ons_runtime_diagnostic_plan`。

1. 初次合读CURRENT/工作流/索引/MASTER与宽ledger搜索输出超预算，随后按准确文件、函数和相关行补读。截断输出没有当成完整证据；没有运行引擎或写产品。
2. 三个猜测官方raw源路径返回404（Utils.cpp、ONScripterLabel.cpp、thirdparty/Makefile.sdl2）；改查官方v0.7.6 tree并读实际Utils.h、ONScripter.cpp、script/_fetch.sh。没有将404解读为功能或源码缺失。
3. 一次给parent的中间消息过早把USE_FILELOG输出说成cwd；读取setArchivePath后立即更正为root/stdout.txt、root/stderr.txt，setSaveDir还可覆盖。最终设计采用已核源码结论，未据前一说法运行或改动任何文件。

没有权限/策略拒绝，没有新安装/下载资产/依赖/native、GUI、测试或真实SaveData访问。官方源码通过只读网页与HTTPS文本读取，没有保存或执行第三方源码。
