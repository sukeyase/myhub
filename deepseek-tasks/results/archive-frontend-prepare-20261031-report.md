# Archive 前端接线只读准备

2026-10-31 Asia/Shanghai；owner /root/archive_frontend_prepare；parentThreadId 01a16425-eb5d-7801-a4df-5d155ae7e774。

状态：HOLD / 只读准备完成。main 最新告知当前组合门禁发现新的 reader/types 问题；archive 前端继续等待，不启动设计或实施。本报告不是前端实现、集成、运行或独立验收。

## 依据与边界

- 已读 CURRENT-STATE、DEVELOPMENT-WORKFLOW、PROMPT-INDEX、MASTER-PLAN §5.3、完整 archive-action-design-20261028、archive backend resume 报告/errors、Terra archive repair verification 报告/errors，以及当前 APP/N 的 archive、GRV、菜单分派、守卫和 backend API 源码。
- CURRENT 将 terra_oct31_combined_gate 列为组合验证 owner，生产/tests 冻结；GRV 有 reader/menu dirty。完整 archive 前端没有当前 ACTIVATE。PROMPT-INDEX 没有 archive 当前入口，MASTER 没有单列 archive 动作合同；旧设计不能自行授予写权。
- 共享 DEEPSEEK-ERROR-LEDGER.md 的精确 archive 搜索无匹配条目。已读设计、backend、Terra 私有 errors；没有写 shared ledger、CURRENT、INDEX 或队列。
- APP 与 N 当前 12 个相关源码叶逐文本比较相同：useArchive.ts、GenericResourceView.vue、system-handlers.js、preload.js、global.d.ts、四语言 common.json、useResourceLibraryActions.ts、game.ts、executeGuardedResourceAction.ts。这只是本次读取的文本一致性，不是 Git 状态结论，也不代表没有 dirty。

## 当前接线与后台事实

### 前端缺口

- game.ts 有旧的 compress/extract 子菜单和四个叶键；useResourceLibraryActions.ts 已准入 compress-to、compress-here、extract、extract-here。GenericResourceView.vue 没有 useArchive consumer，也没有对应 handler。
- 现有真实路由已经由 MediaCard、resourceLibraryActions、GRV 菜单回调和 contextMenuHandlers 串好。最小缺口在 GRV 对注册实例菜单的投影和 handler map；无需改 BaseView、adapter、useResourceContextMenu 或 useResourceLibraryActions。
- captureResourceMenuMutationTarget 已核当前实例、类型、ID、scope、folder-tree cache owner，但不快照路径和 StorageBinding。archive 需用局部 snapshot 增加候选路径值、StorageBinding 标量值、operation id/generation；保留现有稳定水合 child 检查。
- executeGuardedResourceAction 读取 resourcePath，且 Website 会跳过本地文件守卫。调用前拒绝 Website；若真实路径只在 filePath/executablePath，可用相同 ID、类型和 StorageBinding 的临时投影进入现守卫，不写回 ResourceField/cache/database。
- pageWrites.track、pageWrites.isPreparing 与页面退出 owner 已存在。只跟踪已发出的 test/compress/extract IPC Promise；选择、确认、密码框等待不进入保存队列。执行中切页或卸载只静默丢弃晚到 UI，不宣称撤回磁盘操作；Main 已接入 backend archive drain。

### useArchive.ts 的实际缺口

- getFolderToCompress 会把 file stat 结果变成父目录；stat 失败时又按扩展名猜文件，单文件压缩可能扩大成整目录。compressFile 和 here 使用可编辑 item.name 造输出名；here 对目录会把输出放进源目录。
- 普通解压将选择的父目录直接传给 backend，没有先算“父目录/磁盘 stem”的最终目录或最终确认；here 才有确认。密码流程先读取密码本，缺文件可触发旧默认文件创建；测试 API 不可用时会降级为重复实际解压；密码 callback 没有完整 await/cancel 生命周期。
- isArchiveFile 仍由 ResourceActionHandlers、ResourceSizeService、MediaCard、DetailPanel 等消费，范围较广。必须保持其现有合同；另设仅供本批解压菜单使用的小型能力判定，不以 item.isArchive 放行不支持格式。

### backend 当前支持与输出契约

- 已有 IPC：compressFile(sourcePath, archivePath)、extractArchive(archivePath, outputDir, password?)、testArchivePassword(archivePath, password?)、readArchivePasswords(options?)。没有 provider capability 查询 API。
- 压缩目标参数必须是最终 ZIP 文件路径，basename 为磁盘源 basename 加 .zip；解压目标参数必须是最终新目录路径，basename 为压缩包磁盘 stem。文件夹选择器给出的是父目录，前端须计算完整目标再确认。
- 压缩使用 owned temporary directory 和 COPYFILE_EXCL；解压以非递归 mkdir 建立新目录，并用 -aos 防覆盖。backend 拒绝已有目标、源内输出和无法核验的 listing。失败时 partialOutput 标出可能遗留的部分目录，不得声称已回滚或递归删除。
- 当前 archiveFormatForPath 只接受 .zip/.cbz（映射 ZIP）和 .7z。RAR/CBR 明确不支持。ZIP/CBZ/7Z 的 test/extract 要求可识别且声明格式能力的 7-Zip 26.05 或更高版本；真实 provider 命令尚未运行验证。压缩源码优先 WinRAR，另有 7-Zip 选择路径；实际命令兼容仍未验证。
- password-test 的结果必须看 passwordCorrect、requiresPassword 与 code，不能只看 success。readArchivePasswords 支持 { createIfMissing: false }；仅在无密码 t 检查判定需要密码后读取，并明确传 false，避免创建默认密码文件。Settings 无参数旧行为保持。
- 后端操作已由活动 Promise 集合跟踪，Main stopServices 等待 stopArchiveOperationsAndWait。Terra 2026-10-30 的 39/39 只覆盖两份受控 VM spec，不证明真实工具、preload IPC、renderer 接线或运行行为。

## 未来 ACTIVATE 后的最小范围

生产 7 叶（APP/N 同相对叶）：src/components/GenericResourceView.vue、src/composables/useArchive.ts、新增 src/components/ArchivePasswordDialog.vue、src/locales/zh-CN/common.json、src/locales/zh-TW/common.json、src/locales/en/common.json、src/locales/ja/common.json。

新增前端测试 2 叶：src/tests/desktop-rebuild/all-resource-context-menu-archive.spec.ts、src/tests/archive-action-flow.spec.ts。archive-system-handlers.spec.ts 与 desktop-rebuild/main-service-quit-wait.spec.ts 已在 backend 批次更新并受控 39/39；前端准备无需再改。后续回归由 main/Terra 按最终 diff 审定。

必要差异：在 GRV 当前实例菜单 clone 移除旧 Game compress/extract 子树，再按本地资源能力添加四个既有叶键；拒绝 Website、虚拟 folder/group、HTTP(S) 与无有效本地路径；隐藏 RAR/CBR，并对强制派发明确报告 unsupported。压缩以实际 stat 得到的文件/目录为源，磁盘 basename 定名，here 输出置源父目录；解压目标为选择目录下的磁盘 stem。确认完整展示真实源、最终路径和不覆盖政策；成功反馈使用 backend 验证返回路径。

密码动作先做无写 t 检查，只有需要密码才用 createIfMissing:false 读取密码本；候选和手输密码逐个 t 验证，错误手输留在同一对话框重试/取消，正确后只调用一次 extract。未发出写 IPC 前的选取、确认、密码和上下文取消均结算；发出后不新增取消 IPC。密码 UI 只新增一个组件，复用 FunModal/FunInput/主题 token，局部负责焦点、Tab、Escape、取消、错误和 Promise 结算，长路径换行、内容可滚动、footer 可达，继承 A/B/D 明暗。四语言仅补现有 common.json，locale loader 已导入这些文件。

不动 reader/menu 六叶、Game 静态类菜单、useResourceLibraryActions、BaseView、ResourceActionHandlers、StorageBinding 服务、设置页、全局 modal/theme、backend 四叶或依赖。

## Sol 设计判断

不需要重画流程或另造框架。旧设计的 owner、输出、不覆盖、取消、密码和退出合同仍适用；其中格式表把 RAR/CBR 列为可用，与当前 backend 明确拒绝相冲突。当前 HOLD 不启动 Sol 补设计；未来 main ACTIVATE 文本必须明确只支持 ZIP/CBZ/7Z，并标注 provider 运行能力未验证。若需同步旧设计文档，只需 Sol 窄改这一能力表，不扩大其他设计范围。

## 验证边界

本任务未运行 Git、测试、types、Build、GUI、Electron、压缩工具或 native 程序；未下载/安装或访问真实 SaveData/Backups；未改生产/tests。39/39 是 Terra 2026-10-30 的受控 VM 结果。真实格式命令、密码分类、Windows 文件系统竞争、前端交互/主题与 reader/menu 联合结果仍未验证。

报告：deepseek-tasks/results/archive-frontend-prepare-20261031-report.md
错误：deepseek-tasks/results/archive-frontend-prepare-20261031-errors.md
唯一回执：deepseek-tasks/results/task-completions/archive_frontend_prepare-archive-frontend-prepare-20261031-r1.md

stopWrites=true；等待 main ACTIVATE。
