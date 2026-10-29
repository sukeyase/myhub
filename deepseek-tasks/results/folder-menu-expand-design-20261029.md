# 文件夹右键“在当前页展开”接线窄设计

2026-10-29 Asia/Shanghai；owner `/root/running_game_menu_design`；parent `01a16425-eb5d-7801-a4df-5d155ae7e774`。SOURCE_DESIGN_ONLY；未授实施、未运行测试或GUI。

P = C:/Users/34036/Desktop/codex/GreenResourcesManager。
APP = P/.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager。
N = P/.grm-workspaces/node-current-20261023/green-resources-manager。

## 1. 现象与源码根因

parent 转交 Terra 的新实机事实：自有小说已分配进QA资源folder，卡片显示1子资源；右键选择“在当前页展开”后未见子卡，未反复点击。本设计者没有操作该运行实例，不把此事实改称本人复现，也不推断数据丢失或分配失败。

本次已重新读取CURRENT当前owner、既有WORKFLOW分工、相关源码/定向Git diff和ledger末段。reader_action_impl仍写GRV，以下行号仅为读取定位，后续按方法名重定位，不能从设计快照覆盖其新内容。

实际可见区读新树，而菜单写旧展开owner，形成确定的状态错接：

| 环节 | 当前APP源码位置与事实 |
| --- | --- |
| 文件夹卡菜单 | `ExpandableResourceFolderCard.vue` 约197–209产生 `expandFolderInline`，沿原folder引用和menuItems进入资源页 |
| 新树模板 | GRV约176/183通过 `folderTree.isExpanded(folder.id)` 决定卡片展开态和是否挂载 `FolderTreeChildren`；约187–189把同一树的expandedIds/nodeStates/childrenCache交给孩子 |
| 右键分支 | GRV `handleContextMenuClickWrapper` 的 `expandFolderInline` 分支约3759–3760调用 `forceExpandFolder(selectedResource.id)` |
| 旧owner | GRV约1469–1486的forceExpandFolder来自 `useInlineFolderExpansion`；该函数约112–115只加载旧 `expandedFolderId/expandedChildren`，不会写新树的expandedIds/childrenCache |
| 正常卡片 | GRV `handleFolderClick` 约1493–1503：默认window进窗口，否则 `handleFolderRecToggle(folder.id)` |
| 正确树链 | `useFolderRecommendation.handleFolderRecToggle` 约34–45同步更新推荐目标，再调用 `folderTree.toggleExpand`；`useFolderTree.expand` 约71–74同步登记expandedIds，再加载直接孩子 |
| 现有加载 | useFolderTree约95–111请求 `folderTreeChildren({pageId,parentFolderId})` 与 `folderChildren({folderId})`；成功写childrenCache，失败仍用现有nodeStates.error，不造成功结果 |

这条源码链足以说明为什么“有孩子计数”不等于可见树已展开；无需靠重试点击定位。当前GRV有大量已存在dirty，相关定向diff显示新树slot的阅读/动作接线仍在变动，本批仅修上述菜单分支。

## 2. 唯一最小生产修正

唯一生产叶为APP的 `src/components/GenericResourceView.vue`，由同一writer同步到N同叶。只改 `handleContextMenuClickWrapper` 内现有 `expandFolderInline` 分支：

- 目标未在 `folderTree` 展开时，转交 `handleFolderRecToggle(selectedResource.id)`；目标已展开时直接返回，保持展开，不重发加载、不改变别的已展开目录。
- 不得无条件调用toggle：这会让已经展开的“在当前页展开”变成收起。`useFolderTree.expand`在首个await前同步置expanded，因此第一次加载中重开菜单再选择也应保持展开，不重复加载或折叠。
- 不得改成 `handleFolderClick`：该函数会服从 `defaultOpenMode='window'`，而显式“在当前页展开”应覆盖此偏好，仍留当前页，零openFolderWindow IPC。普通卡片点击的window/inline约定保持。
- 不需要新helper/store/watcher/listener/定时器/菜单协议/本地缓存，不改文案或主题。推荐状态由现有handleFolderRecToggle更新；已展开的重复命令是无副作用的保展开，不额外切换推荐目标。
- 入口仍经过BaseView当次菜单叶和adapter的当前folder实例门禁。不得把旧A菜单按id重定向替换后的B，不旁路 `resourceLibraryActions.onContextMenuClick`。

**不删除或重构旧扩展系统。** `useInlineFolderExpansion`、其解构/返回绑定、旧reload与导入路径仍有其他调用；本批不把无关清理、旧Grid迁移、全文保存、文件夹布局或错误重试产品化捆入此修正。已展开且加载失败时维持现有错误展示，本批不把重复“展开”偷偷改为新重试协议。

## 3. 保持现owner、slot水合及保存边界

菜单只改变正确树的展开入口。实际数据继续从useFolderTree.childrenCache流入FolderTreeChildren，递归组件约99–113按parentFolderId读同一cache与nodeStates；约44–48用真实资源行填 `resource-card` slot。

GRV现slot约195–214继续由 `getFolderTreeResourceInstance(resource)` 水合为登记资源类并复用实例。该函数约1986–2032先查raw行WeakMap，再按id+规范类型复用root实例，否则通过registry创建合法cache实例；同id不同类型不能借页类水合。新菜单修不替换它、不塞入root items、不把其他页孩子保存进当前页。

孩子详情/阅读/右键/编辑/记录移除继续走现slot事件、当前实例守卫与已存在cache-only owner；禁止为证明展开“顺手”加整页save或直接sqlite写。当前workspace snapshot约6186取 `folderTree.expandedIds`，restore约6201写同字段，保留此schema和现有恢复流程；本批不改捕获/恢复或宣称关闭跨标签完整恢复矩阵。

## 4. 精确后续writer与验证叶

本件不激活源码。等reader_action_impl实际stopWrites、main审reader交付并释放GRV后，可以与 `running-game-menu-design-20261028.md` 的运行态菜单交同一Luna writer串行整合；两个问题的生产hunk分开审阅、测试与结论分别记录。当前稳定dist不热改，不要求在写reader停工。

本补丁新增白名单仅以下4个物理叶，别的现有文件不因本文扩写：

| APP、N两根内各同一相对叶 | 用途 |
| --- | --- |
| `src/components/GenericResourceView.vue` | 上述单个expandFolderInline分支，不动slot/旧展开系统 |
| `src/tests/desktop-rebuild/folder-menu-expand-inline.spec.ts`（新） | 实际folder卡→真实菜单→新树→孩子可见的定向回归 |

可参考 `desktop-rebuild/all-resource-context-menu-owner.spec.ts` 的现GRV/API合成夹具、真实FunContextMenu DOM选择和cache子卡断言；不复制整套数百行测试或放宽旧断言。该既有spec约589先直接调用 `folderTree.expand`，证明的是展开后孩子owner，**不能覆盖本次菜单接线**。`round2b-grv-folder-menu.spec.ts` 的BaseViewCaptureStub只捕获菜单图标，旧 `folder-inline-expand.spec.ts` 主要覆盖旧composable/子组件，也不能代替新回归。

## 5. 定向回归与真实验收合同

writer只写测试，不运行门禁。Terra在所有冲突writer停写后，依次运行types、新spec、受影响既有folder/menu定向及APP Build，native不重建、不用npm pretest。不得以读取方法名或检查spy调用代替可见孩子。

新spec至少覆盖以下真实行为，初始collapsed状态必须由真实卡片/页面产生，禁止测试中先直接 `folderTree.expand`、预置expandedIds或stub正确展开handler：

1. 合成父folder有1个合法小说孩子，主页面可设Game以检验混合类型；folder默认window。真实folder卡contextmenu打开真实BaseView/FunContextMenu，点菜单DOM中expandInline项。断言当前树expanded、卡片isExpanded为true，真实FolderTreeChildren内出现唯一data-resource-id与MediaCard标题；item为真实Novel登记类。核两条children API准确folder/page参数、零openFolderWindow/整页保存；初始root items身份/类型不变。推荐目标按现链成为父folder。原错接代码必须在子卡可见这一业务断言失败。
2. 首次加载deferred期间重开同folder菜单再次明确展开；加载完成后再重开第三次。每次仍展开、不折叠、不重复请求、不重复子卡；不能拿同一旧叶重复emit冒充重开。普通卡片点击的既有toggle或window正控制仍成立。
3. 真实展开树中子folder的菜单同样能展开自己的孩子；递归slot保持合法水合、请求目标是该子folder，父展开不丢。孩子可打开已有详情且目标是该子卡实例，保存不被改走root owner；现有all-resource owner中cache-only保存/失败/取消用例作为组合回归继续保留，无需在本新spec再实现保存机制。
4. 打开folder A菜单后，用真实folder列表/cache刷新路径换成同id的B，再点击A旧菜单叶：零children/window/save业务调用，B未被展开。保现adapter对象当前性，不mock `isFolderCurrent=false`求通过。一次children失败的负控制保现node error、无伪子卡/无成功保存，不在本批修复错误UI或新建重试能力。

后续Terra GUI使用新稳定构建和owned合成库，复用真实“QA资源folder内1小说”的公开入口：一次右键“在当前页展开”后核子卡标题可见、可进入正确详情；再次明确展开仍可见，普通点击行为保持；默认window偏好的folder显式当前页命令不新开窗口。若有加载/空/错误而非孩子，保首证和准确API/页面范围，不反复点击掩盖。没做的nested、window偏好或跨标签恢复逐项NOT VERIFIED。

本任务仅做源码核对与设计；未修改production/tests/tools/shared，未运行tests/types/Build/GUI/native/工具脚本，未连接端口、操作进程或访问真实SaveData/Backups，无下载/安装、无派生agent。实现与实际修后行为全部NOT VERIFIED。
