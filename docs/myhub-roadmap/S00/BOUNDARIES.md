# S00.1　跨进程与非数据库出口

本表配合[按通道索引](channels.tsv)的 callback、startup、dependencies 和 gaps 列使用。入口均相对 [Electron 源码](../../../green-resources-manager/electron)。静态分析遇到注入式回调不再继续推断，此处按实际处理器归并接续。一个通道可能有多个出口。没有持久化也不等于没有隐私影响。

| 处理器或模块 | 从界面到下游的剩余路径 | 需要纳入隔离的对象 |
| --- | --- | --- |
| main-window、folder-window、tab-handlers、main | 标题栏和标签从桥接发往当前窗口、子窗口、路由与回执，退出准备反向通知。窗口尺寸、缩放、显示模式不需要资源表。 | 路由、查询词、窗口标题、历史、定位消息、待发事件。需按窗口角色和会话代次丢弃迟到响应。 |
| dialog-handlers、path-handlers、file-handlers、media-handlers | 选文件、卷、目录、截图和多媒体路径由系统对话框返回。路径解析后读取元信息、原始字节、压缩包目录或生成 URL。JSON 写入与目录操作可直接触达文件系统。 | 真实目录、压缩包成员名、原图、剪贴板和浏览器缓存、伪装替代图。文件名与命令参数也可能包含敏感内容。 |
| system-handlers、game-process、resource-open-with | 外部 URL 走 external-url-policy。程序、游戏、定位、压缩和解压最终经过系统 API 或子进程。压缩口令有单独的读写入口。 | 外部历史、参数、窗口名称、环境信息、盘符、密码、进程与时长。私密库解密流不允许透传给任意外部程序。 |
| settings-handlers、achievement-state-handlers、shortcuts、system-tray、auto-updater、screenshot | 设置更新入普通库并广播。成就另存 Settings/achievements.json。托盘、快捷键、启动项、通知和截图调用系统功能，截图可写到配置的目录。 | 用户偏好、成就、通知预览、全局按键、前台进程、截图内容和路径。后台窗口的授权必须单独撤销。 |
| theme-package-handlers、background-provider-handlers、pet-window、round23-native-window-witness | 主题包与背景能力读出资源清单或状态。桌宠有独立窗口，保持冻结。隔离诊断入口仅作测试。 | 自定义背景路径和窗口元信息。此轮未启用桌宠或向主题导出用户内容。 |
| import-scanner-handlers、media-group-handlers、media-group-smart-package-handler | 选源或原生拖放授予扫描来源，扫描产生受控草稿。确认后写入资源、页面索引和媒体组关系。查询时再经成员读取与可用性判断。 | 目录、临时来源权能、异步扫描结果、组员映射、封面和最近来源。提交与 UI 展示均须校验所属库。 |
| search-handlers、recommendation-handlers、facet-handlers、dossier-handlers、cover-studio-handlers | 检索、推荐、分面和档案分别委托服务或仓储。封面编辑同时维护数据库引用、受管文件与协议响应。 | 词条索引、人物关系、作品样本、头像、手动裁切图与衍生缓存，具体表见[字段清单](data-flow.md)。 |
| text-handlers、video-window、media-playback-handlers、media-bookmark-handlers | 正文依赖受控会话与游标。视频选集与字幕受窗口绑定约束。播放状态、书签和阅读位置另行入库，底层解码可继续持有数据。 | 游标、队列、字幕、书签、读取流、解码器、URL、租约及关闭写回。快速锁定时应撤销后续写入和访问。 |
| database-snapshot-handlers、database-restore-outcome、resource-trash-handlers | 快照、目录备份和受控恢复涉及 SQLite 以外的文件与下次启动流程。移除记录、移入回收站、物理删除分别授权。 | 快照清单、操作日志、目标路径、历史结果、失败时的回滚副本。不能从普通库恢复操作推出私密库许可。 |
| lan-ipc、lan-server | 桌面设置启停服务并更新配对码。网络请求经配对会话、授权句柄和资源解析进入只读投影或已允许的写服务。停服要覆盖握手前的连接。 | 会话令牌、证书、配对码、成员与播放句柄、媒体流、手机偏好和通知。对应[停服缺陷与对照](evidence/FIRST-FAILURES.md)。 |

这些边界是后续设计和负向测试的输入。本次没有将普通库的防窥设置升级为加密访问权限，也未在生产环境执行文件操作、外部打开、备份或恢复。
