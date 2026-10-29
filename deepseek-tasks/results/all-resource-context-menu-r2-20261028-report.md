# 所有资源右键 R2 测试夹具修正报告

日期：2026-10-28。owner：`/root/all_resource_context_menu_impl`；parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`。

## 范围与依据

仅修改 APP/N 的以下五个测试叶：

- `src/tests/desktop-rebuild/all-resource-context-menu-owner.spec.ts`
- `src/tests/desktop-rebuild/all-resource-context-menu-favorite.spec.ts`
- `src/tests/desktop-rebuild/resource-crud-unmount-boundaries.spec.ts`
- `src/tests/grv-category-menu.spec.ts`
- `src/tests/game-launch-config-page-persistence.spec.ts`

按要求读取 `terra-combined-first-20261028-report.md`、首轮 menu/picker/game-deferred 三份 JSON、相关源码与 R1 实施结果。首轮报告、JSON 和日志均保留。没有写生产源、其他测试、helper、工具或共享状态文件。

## 精确修正

1. owner/favorite 的展开缓存卡片通过容器 DOM 中 `findAllComponents(MediaCard)` 定位真实 `VueWrapper`，再读取 `item`。owner 继续从真实 `folderChildren` plain row、展开 slot 和右键路径验证；favorite 继续保留缓存广播与 DB 断言。
2. favorite fixture 移除独立局部 i18n，挂载 GRM 生产全局 i18n；每个 case 前设为受控 `zh-CN`，`afterEach` 恢复原 locale。中文菜单标签和 `true/1/false/0/'true'`、容器排除、DB 与广播断言保留。
3. AudioFolder 编辑用例移除虚构 `audioCount` 表单字段，使用真实 `ResourcesEditDialog` 与真实 AudioFolder 实例。检查合法 `name/description/artist` 字段、登记类及对象身份；真实取消按钮关闭对话框且不调用页面或单资源保存。其他用例仍使用原有最小 stub。
4. `resource-crud-unmount-boundaries.spec.ts` 仅将与 update false 协议相邻的 `Promise<void>`/观察结果类型兼容为 `void | false`，原生命周期行为断言不变。
5. T-V8 分类菜单 case 通过真实 GRV 资源实例对应卡片的公开 contextmenu 事件读取动态菜单；保留 manageCategories 与批量加入/移出/删除断言，不再依赖非多选的空 computed 菜单。
6. 游戏 persistence VM 从当前 GRV 提取实际 `menuRemoveTargets` 初始化和 `sameResourceObjectReference` 函数，并注入真实 Vue `toRaw`。`onDelete` 未被 stub，比较 guard 未改成恒真；原三组配置/删除顺序、tombstone 和迟到零写断言完整保留。既有 B1 `owned-krkr-adapter` fixture hunk 原样保留。

## 同步与验证边界

编辑前五个目标叶在 APP/N 内容完全一致。完成后只将这五个叶逐文件从 APP 增量同步到 N；同步后逐个比较内容均一致。N 是忽略的 Node 镜像，不将其空 Git 状态当作清洁证据。

只做了源码阅读、目标文件差异检查和 APP/N 精确叶内容比较。按激活要求没有运行 tests、TypeScript、Build、GUI/Electron 或外部程序；因此上述运行行为仍待 Terra/main 依照门禁计划验证，本报告不作通过或验收结论。
