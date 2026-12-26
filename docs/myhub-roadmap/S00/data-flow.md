# S00.1　双端数据流与敏感字段审计

起始 HEAD 为 `f85bfbe2`，按含未提交修改的实际工作树核对。本文是源码结构审计，列出实际入口、持久化和跨边界副作用。调用是否在测试中发生以独立验收结果为准。以下桌面路径相对 [green-resources-manager](../../../green-resources-manager)，手机路径相对 [mobile-android](../../../mobile-android)。没有读取用户记录或真实媒体。

## 整体路径

```mermaid
flowchart LR
  Vue["Vue 页面、组件与 composables"] --> Bridge["主窗/文件夹 preload · electronAPI"]
  Viewer["独立视频窗口"] --> VBridge["video-preload · 绑定窗口"]
  Vue --> Browser["localStorage、标签页、DOM 与媒体解码缓存"]
  Bridge --> Gate["IPC 发件对象、顶层帧、页面及角色"]
  VBridge --> Gate
  Gate --> Core["main.js 注册 · ipc handlers"]
  Core --> Repo["普通库 repository / sqlite.js"]
  Core --> Services["导入、检索、资源守卫、封面、阅读、播放"]
  Services --> Repo
  Repo --> DB[("SQLite v8 · 资源、关系、索引及衍生表")]
  DB --> Journal["WAL、SHM、回滚日志及临时页"]
  Services --> Files["本地文件、安装包外资源、缓存和自定义封面"]
  Services --> Out["系统打开、外部程序、浏览器、剪贴板与日志"]
  Core --> Snap["快照、目录备份、恢复请求与恢复日志"]
  DB --> Snap
  Snap --> Boot["bootstrap 启动检查与恢复协调"]
  Boot --> DB
  Core --> Host["LAN host · 配对、授权、会话"]
  Phone["Android 原生界面"] --> Client["LanClient / LanReaderSource"]
  Client <-->|"TLS 与会话句柄"| Host
  Host --> Read["catalog / collections / cover / media / reader"]
  Host --> Write["收藏与进度写入"]
  Read --> DB
  Read --> Files
  Write --> Repo
  Core --> Events["变更事件、退出握手、异步响应"]
  Events --> Vue
  Phone --> Local["本机阅读位置、播放历史、通知及内存"]
```

- [入口](../../../green-resources-manager/electron/bootstrap.js)先处理运行根与启动恢复，[主进程](../../../green-resources-manager/electron/main.js)注册服务。桌面普通桥见 [preload](../../../green-resources-manager/electron/preload.js)，独立播放桥见 [video-preload](../../../green-resources-manager/electron/preload/video-preload.js)。`getPathForFile` 走 webUtils，不是远程文件读取通道。手动导入的原始路径从此处或系统对话框进入。
- [ipc-gate](../../../green-resources-manager/electron/utils/ipc-gate.js)检查已登记的 WebContents 对象、顶层帧与入口、角色许可。IPC 身份不等于库身份。请求通过后仍须检查资源权限、存储绑定、会话和提交时状态。主窗、文件夹、视频接口不同，不能共享任意路径读取权限。
- 基础库通过 [sqlite.js](../../../green-resources-manager/electron/database/sqlite.js) 的 getSaveDataDirectory、数据库定位和初始化路径打开。设置允许重定向。资源以受信表中的 id 和 jsonData 为主体，页面索引引用类型和 ID。资源类型与表名必须经过 [映射白名单](../../../green-resources-manager/electron/database/resource-table-map.js)。十表为 games、software、manga、singleImage、video、videoFolder、novel、website、audio、other。audioFolder 归入 audio，images 归入 manga，不能混作 singleImage。
- 读与写不都经过 sqlite.js。分面、档案、缩略图、LAN 读取、快照、刮削库各有独立连接或文件入口。资源改名、收藏、分类、文件夹、主题、媒体组和封面变更还会通过通知反向回到多个窗口。通知本身会泄露资源身份。

## 可核对的通道清单

[窗口入口](preload-windows.tsv)和[桥接索引](channels.tsv)可按窗口、API、调用方、通道、注册回调、启动入口及后续依赖定位源码。共 351 行，按桥接契约计数。主窗和文件夹共用 298 个普通调用、29 个事件，另有退出握手、隔离观测和原生拖入三条调用及一个额外事件。视频窗口有 15 个调用和一个事件。桌宠仅盘点原有四个调用，不启用、不改动。

320 个调用均定位到主进程注册和启动路径。[未展开注册清单](dynamic-registrations.txt)本次为空。索引中的调用方候选与已确认的直接调用分开。200 行的下游包含注入回调、动态派发或没有更深的静态链接，需结合下表和[边界补充](BOUNDARIES.md)核对，不能据此把系统窗口操作画成数据库操作。没有执行这 320 种动作来证明运行时覆盖。

31 个事件里，`menu-action`、`app-update`、`update-checking`、`update-available`、`update-not-available`、`update-error` 和 `app-ready` 未找到可确认的主进程同名 IPC 发送点。`smokeHooks.emit('app-ready')` 是内部通知。保留这些契约和缺口，不能据它们推断窗口一定收到消息。复查方式见[索引说明](../work/channels/s00-channels-report.md)。

## 数据域与字段

“限制”指后续接入私密库时必须遵守的边界，并非声称当前已有私密库。高敏为内容、凭证和可还原个人关系的数据；关联敏感为足以联结实体、推断偏好的标识、统计和时间。普通库中也存在两类字段。

| UI 与触发点 | 桥接、处理器、服务 | 实际存储或输出 | 敏感字段与限制 |
| --- | --- | --- | --- |
| MyhubResourceView、瀑布流 ResourceMasonryFeed、编辑和拖放 | sqlite-get-page-data、sqlite-save-resource、sqlite-save-page-resources、sqlite-batch-add-resources-to-pages，经 main.js、resource-page-query、sqlite.js | 十表及 pages、动态页面索引 | 高敏名称、别名、描述、评论、评分、路径、封面、启动配置、标签、作者。资源 ID 和页面 ID 只能在所属库解释。 |
| 批量导入、复扫和混合套图 | import-select-*、import-scan-*、import-cancel-selected-scan、import-list-recent-sources、media-group-commit-smart-packages，经 import-scanner-handlers、import-draft-session、mixed-package-scanner、recent-import-sources | 目录枚举、进程内令牌和草稿、按库分组的近期来源 JSON、资源和关联表 | 根目录、文件名、冲突记录、扫描时间、来源令牌、创作者。禁止写到另一库的近期目录，取消后清理草稿与迟到结果。 |
| 存储管理、资源可用性、目录树 | create-storage-binding、resolve-resource-path、rebind-storage、folder-*，经 storage-binding-handlers、storage-resolver、resource-folder-repository | jsonData.storageBinding、resource_folders、封面暂存、卷信息缓存 | 稳定卷标识、相对路径、挂载盘、父子关系、自定义名称。运行期 resolvedPath 只用于本次 IO。 |
| 分类管理、收藏、媒体组与组合包画廊 | category-*、favorite-set、favorites-list-resources、media-group-*，经 category-repository、favorites-repository、media-group-repository、media-group-member-reader | categories、category_members、category_pending_members、旧分类映射、资源 JSON 收藏值、media_groups、media_group_members | 树、组名、成员排序与角色、主资源、收藏偏好、计数。隐匿成员仍可能通过聚合计数被推断。 |
| 全局搜索、Ctrl+K、推荐与最近浏览 | search-query、search-tag-reconcile、recommend-query、activity-add/query/delete/clear/cleanup，经 global-search-service、recommendation-service、resource-activity | resource_tags、search_index_state、resource_activity、路由和当前页面的查询状态 | 关键词、候选标题、规范标签、命中片段、打开记录、动作及时间。活动表有去重和清理逻辑，不等同于清空所有派生数据。 |
| Pixiv 多维探索 | facets:listSummary、queryResources、pin、reclassify，经 facet-handlers、facet-index-repository | resource_facets、resource_facet_meta，联查资源、文件夹和组 | dimension、canonical、display、父词、别名、头像关联、置顶、dossierId、代表作与计数。伪装下写操作拒绝，摘要和带词条件的部分查询返回空集合。 |
| 独立档案、工坊和关联选择 | dossiers:list/get/create/update/remove/attach/resources/findByFacet/suggestFromLibrary/draftFromResources，经 dossier-handlers、dossier-repository | resource_dossiers、resource_dossier_links、resource_dossier_rules | 人物关系、名称、简介、属性、别名、评分、标签、头像及横幅来源 JSON、角色与顺序。伪装状态不确定或开启时入口拒绝。 |
| 封面工坊、创作者头像与封面 | coverStudio:getOverride/getOverridesBatch/saveFromFile/saveFromBytes/saveFromMember/updateFocal/resetToDefault，经 cover-studio-handlers、custom-cover-service、cover-override-repository | resource_cover_overrides、resource_creator_cover_overrides、resource_cover_assets、resource_cover_cleanup、Thumbnails/custom-covers 和 custom-cover 协议 | 原图、剪贴板字节、帧、焦点、来源 ID、文件名。creator_avatar 与 creator_cover 独立于档案。锁定要撤销协议、待处理任务和缓存。 |
| MediaCardCover、搜索命中、图标、预览 | get-resource-preview、get-resource-previews-batch、get-file-icon，经 resource-preview-handlers、resource-preview-service、resource-preview-content | memoryResults、进行中的 Promise、Thumbnails/auto-previews、旧缩略图、开发协议、file URL、DOM | 图像、文本摘录、EXE 图标、侧车元数据、文件时间及封面比例。手动封面优先，伪装关闭自动预览。缓存命名不能代替加密。 |
| TXT 小说、EPUB、PDF、漫画、快速预览 | createTextSession、readTextChunk、buildTextIndex、searchText、scanTextChapters、closeTextCursor/Session、updateNovelReadingState、read-pdf-file-bytes、manga:save-reading、manga:set-page-cover | text-session-registry、text-chunk-reader、reading-state-repository、manga-reading、novel/manga JSON，浏览器 Blob、canvas、阅读器本地偏好 | 正文、章节、偏移、书签、页码、选区、查询匹配、原图和临时 URL。关闭要释放流、游标、PDF/EPUB 对象与解码缓存。保留 9 MiB 队列、游标串行和文件变更恢复。 |
| 视频独立窗口、全局音频、详情页 | open-video-window、playback:read/begin/update/close、media:bookmarks:*、video:bookmarks:*、video:open-bookmark、video:save-frame、read-audio-sidecar，经 video-window、media-playback-handlers、media-bookmark-handlers | media_playback_library、media_playback_state、media_bookmarks、视频窗口绑定、截图与缓存、音频侧车文件 | libraryId、playbackId、资源 ID、进度与时长、租约、版本、标签、备注、帧、歌词/字幕、队列。独立播放器必须绑定受权目标。锁定不能等同于普通窗口 500 ms 退出写回。 |
| 伪装、安全键、偏好、消息 | GeneralSettings.onDisguiseModeChange、disguise-mode-changed、sqlite-save-settings/patch-settings、appearance-committed、set-safety-key、safety-key-triggered | DisguiseManager、localStorage、settings 记录、设置文件、主进程快捷键和渲染窗口 | 伪装状态、替代图、用户资料、主题、默认程序、快捷键和网址。前端开关与数据库读出的状态有异步间隔，不能作为私密授权依据。 |
| 数据管理、刮削、压缩、回收站 | sqlite-get-all-tables-data、scraper-db-*、read/write-archive-passwords、resource-trash-preview/commit、文件及 JSON 通道 | sqlite.js、scraper-db.js 的 scraper-library.db、文件系统、系统回收站 | 全量 JSON、导入记录、压缩密码、关联路径与待删除清单。记录移除与物理删除分开，私密域不能复用外部明文中转。 |
| 快照、目录备份、恢复 | database-snapshot-create/inspect/restore/open-last、database-restore-get-outcome/acknowledge-outcome、backup-save-data-directory，经 database-snapshot-handlers、database-snapshot-*、database-restore-*、save-data-backup | SQLite 联机备份、目录清单、副本、恢复请求、操作日志及恢复结果 | 数据库、WAL、封面目录、配置、路径、文件大小与版本。普通库快照及目录备份的边界不同。私密库须单独定义备份和恢复，不混入普通备份。 |
| 外部打开、定位、游戏与工具 | executeGuardedResourceAction 经 open-resource-with、open-external、open-file-folder、launch-game*、bind-game-session-candidate 到 system-handlers、resource-open-with、game-process、系统 shell | 操作系统进程、参数、默认应用、最近使用记录、窗口标题、剪贴板 | 可执行文件、参数、URI、用户名、路径、PID、时间。外部程序取得明文后无法由应用保证撤回。不得将解密路径自动交给这些入口。 |
| 日志、错误、通知、崩溃和诊断 | IPC 错误处理、console、standard-log-pipe、主窗口和状态消息 | 标准流、测试输出、系统诊断、通知、内存中的错误对象 | 异常文本、文件名、调用栈、命令行、IPC 参数。standard-log-pipe 处理断管，未提供字段级脱敏。main.js 中迁移备份路径、file-handlers.js 打开目录、game-process.js 启动信息是具体风险点。 |
| 手机配对、浏览、媒体和阅读 | LanClient、LanReaderSource、lan-mobile:*、lan-server、lan-library、lan-collections、lan-cover、lan-media、lan-reader、收藏及播放服务 | 电脑只读投影和已授权写入、会话引用、Android LocalPlaybackHistory、NovelReaderActivity 偏好、播放器和通知 | 配对码、证书指纹、令牌、设备会话、资源句柄、画面和正文、进度。认证和会话句柄不能证明私密访问授权。手机不得因普通配对获得私密库。 |

## 需要跨边界处理的四条链

1. **快速防窥与锁定。** 当前 GeneralSettings 更新设置、清替代图缓存、发前端事件。前端 `src/utils/disguiseMode.ts` 读取本地偏好，部分主进程入口从数据库读取。普通会话应保留。后续私密库需要主进程先同步拒绝、递增代次，再中止或销毁 IPC、渲染上下文、流和媒体，迟到回调必须校验代次。不能让设置保存成功成为锁定前置条件。
2. **内容与衍生物。** 不仅保护数据库字段，还要覆盖缓存、临时文件、存储绑定、封面、读写侧车、检索摘要、系统外部打开、LAN、通知、日志和异常。按资源与库身份同时分区。对私密大文件只允许经过认证的按块内存读取与 Range 寻址。
3. **数据库恢复。** 当前 migration-runner 的最高版本为 8，[恢复检查](../../../green-resources-manager/electron/services/database-restore-semantic-inspection.js) 先校验完整性，再精确比较最新版本并检查 games、settings、user、pages、categories、resource_tags 的必要列。媒体播放、书签、档案、分面、封面使用附加表。S00 不新增表。若 S01 需要普通库扩展，优先评估可缺省的 v8 附表，必须做旧快照无表、初始化幂等、失败回滚测试。改为 v9 则需要先交付双版本检查、迁移、恢复失败回滚和回读证据。
4. **安全验收口径。** 使用独占合成库，运行记录只保留状态、计数、数值与代码符号。隔离程序内有意使用的合成标识不得出现在交付日志。当前静态审计不会证明未来私密库已经防止泄漏，权限、锁定、崩溃恢复和外部打开都需要各自的负向试验。
