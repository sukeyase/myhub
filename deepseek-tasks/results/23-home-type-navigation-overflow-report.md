# 第23阶段｜首页资源类型导航映射与溢出菜单 — 实施报告

- 设计内部 ID：23A-03（仅文档定位用，对外标题使用上面的语义化标题）
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。** 验收通过前不得开始 23A-04（活动记录类型声明）或任何后续首页内容阶段。
- 实施依据：deepseek-tasks/results/23-core-home-information-architecture-design-v2.md §5.1.3 / §8（PLAN-041-v2，已由 ACCEPT-047 验收通过；23A-02 已由 ACCEPT-048 验收通过）。
- 实施日期：2026-08-21

---

## 1. 目标与范围

建立可验证的首页资源类型胶囊模型（单一映射事实来源 src/config/homeTypeChips.ts），
并在首页搜索框下方接入单行类型导航：宽窗口显示主要类型胶囊；overflowOnly 次要类型恒在
“更多”溢出菜单内（任何宽度不进主行，主行单行不换行）；胶囊只做首页局部过滤或经
buildSearchLocation 进入规范搜索路由；“更多”与“混合包”绝不伪造资源类型。

严格未做（按任务边界）：活动记录类型声明（23A-04）、最近浏览、继续阅读、收藏陈列、
资源包数据接线、主要分类、右栏（23A-05～23A-14）、壳层拆分、App 壳层、GenericResourceView 重构。

---

## 2. 实际修改文件（严格白名单）

| 文件 | 操作 |
|---|---|
| green-resources-manager/src/config/homeTypeChips.ts | 新增（唯一映射事实来源） |
| green-resources-manager/src/components/home/HomeTypeChips.vue | 新增（单行胶囊 + 更多溢出菜单） |
| green-resources-manager/src/pages/HomeView.vue | 修改（搜索框下方接入类型导航；局部选择状态 + 清除过滤 + 规范搜索路由方法） |
| green-resources-manager/src/locales/zh-CN/home.json | 修改（+16 键） |
| green-resources-manager/src/locales/zh-TW/home.json | 修改（+16 键） |
| green-resources-manager/src/locales/en/home.json | 修改（+16 键） |
| green-resources-manager/src/locales/ja/home.json | 修改（+16 键） |
| green-resources-manager/src/tests/round23-home-type-chips.spec.ts | 新增（31 例） |
| deepseek-tasks/results/23-home-type-navigation-overflow-report.md | 新增（本文件） |
| deepseek-tasks/CURRENT-STATE.md | 修改（状态同步） |

禁止触碰文件（App.vue / GenericResourceView.vue / HomeWorkspaceShell.vue / searchQueryRoute.ts /
mediaResourceIdentity.ts / resourceReference.ts / iconRegistry.ts / SearchView.vue / configs/pages/*.json /
electron/** / public/preload.js / global.d.ts / 数据库 / IPC / package.json / tsconfig / vite 配置 /
主题系统与主题资产 / 桌宠冻结区 / 后续首页陈列与右栏）**零修改**。

---

## 3. 映射表最终实现（唯一事实来源）

src/config/homeTypeChips.ts 导出只读模型 HOME_TYPE_CHIPS（12 项，顺序即展示顺序），
每项含 id / labelKey / iconKey / resourceTypes / kind / overflowOnly / localFilterAllowed / searchRouteAllowed，
另导出 HOME_TYPE_ALL_ID / HOME_TYPE_OVERFLOW_ID / HOME_TYPE_MIXED_PACKAGE_ID 与 findHomeTypeChip。
全部项与数组经 Object.freeze 冻结；iconKey 全部属于现有 IconKey；resourceTypes 每项属于
searchQueryRoute.ts 的 11 项规范身份白名单。

| id | 展示（labelKey） | iconKey | resourceTypes | kind | overflowOnly | localFilterAllowed | searchRouteAllowed |
|---|---|---|---|---|---|---|---|
| all | home.typeAll（全部） | resource-view | []（空） | all | false | true | true（不写 resourceTypes） |
| games | home.typeGames（游戏） | game | [games] | resourceTypes | false | true | true |
| video | home.typeVideo（视频） | video | [video, videoFolder] | resourceTypes | false | true | true |
| manga | home.typeManga（漫画） | manga | [manga] | resourceTypes | false | true | true |
| novel | home.typeNovel（图书） | novel | [novel] | resourceTypes | false | true | true |
| singleImage | home.typeSingleImage（图片） | single-image | [singleImage] | resourceTypes | false | true | true |
| software | home.typeSoftware（软件） | software | [software] | resourceTypes | true | true | true |
| audio | home.typeAudio（音频） | audio | [audio, audioFolder] | resourceTypes | true | true | true |
| website | home.typeWebsite（网站） | website | [website] | resourceTypes | true | true | true |
| other | home.typeOther（其它） | other | [other] | resourceTypes | true | true | true |
| mixedPackage | home.typeMixedPackage（混合包） | folder-open | []（空） | mediaGroup | false | true（只作局部聚焦） | **false** |
| overflow | home.typeMore（更多） | chevron-down | []（空） | overflow | false | **false** | **false** |

---

## 4. 交互与响应式说明

### 4.1 组件（HomeTypeChips.vue）

- 主行 = 非 overflowOnly 且排除 overflow 控制项的胶囊（all/games/video/manga/novel/singleImage/mixedPackage）+ 更多触发按钮。
- overflowOnly 胶囊（software/audio/website/other）只出现在“更多”菜单，任何宽度都不进主行。
- 主行 flex-wrap: nowrap + 需要时横向滚动：任何宽度都保持一行，绝不换成两行；空间不足时 900px 下出现横向滚动而非换行（Electron 实测证实）。
- 点击胶囊 → update:selectedId（首页局部过滤）：不改 URL、不发起查询、不写资源页筛选状态、不进入搜索 query；刷新后回到“全部”。
- 更多触发按钮：aria-haspopup="menu" / aria-expanded；菜单 role="menu"、项 role="menuitem"；Escape / 外部点击关闭；键盘打开后焦点移到首项，Escape 关闭后焦点归还触发按钮。打开/关闭菜单绝不改变当前选择。
- “更多”绝不成过滤值（kind=overflow 守卫直接忽略）；“混合包”只成为聚焦状态（不写 query、不伪造类型）。
- 真实类型选择后出现“全库搜索”次级动作（仅 kind=resourceTypes 且 searchRouteAllowed），点击 emit searchRequest（规范身份数组），由 HomeView 经 buildSearchLocation 构造路由后导航；不手写路由、不调用搜索 IPC。

### 4.2 HomeView.vue

- data.homeTypeSelection 默认 HOME_TYPE_ALL_ID（全部），纯内存局部状态。
- handleHomeTypeSelect(id)：更新局部选择；clearHomeTypeFilter()：空结果契约的清除动作，恢复“全部”（区域级空状态文案与清除键已在四语言锁定，供 23A-05 起陈列区域消费，本轮不加载任何数据层）。
- handleHomeTypeSearchRequest(types)：buildSearchLocation({ resourceTypes: [...types] }) + router.push，NavigationDuplicated 静默、其他拒绝受控警告；实际搜索仍由 SearchView 执行。

### 4.3 i18n

四语言 home.json 各 +16 键（typeNavLabel / typeAll / typeGames / typeVideo / typeManga / typeNovel /
typeSingleImage / typeSoftware / typeAudio / typeWebsite / typeOther / typeMixedPackage / typeMore /
typeSearchInLibrary / typeEmptyFiltered / typeClearFilter），键树四语言一致，无 Emoji。

---

## 5. 1672px 与 900px Electron 抽样结果（真实 Electron，临时数据根）

方法：npm run build 后以 --prod --temp-data（系统临时目录）启动真实 Electron（better-sqlite3 先经
scripts/ensure-electron-native.cjs 切换 Electron ABI，抽样完成后 npm rebuild better-sqlite3 恢复 Node ABI），
经 --remote-debugging-port 用 CDP Runtime.evaluate 在渲染层以 window.resizeTo 调整窗口并采样 DOM 几何；
全部过程使用独立临时数据根，真实 SaveData/database.db 零接触，结束后临时目录与抽样脚本已清理确认无残留。

### 5.1 宽窗口（请求 1672×941，窗口内容区实测 1658×904）

JSON 摘要：mainIds=[all,games,video,manga,novel,singleImage,mixedPackage]；
chipRects 全部 top=206（同一行）；singleRow=true；rowScrollWidth=1265 且 rowClientWidth=1265（行内无需横向滚动）；
selected=[all]；menuItems=[software,audio,website,other]；overflowExpanded=true；overflowLabel=更多。

- 主行恰好 7 个主要类型胶囊 + 更多触发按钮，全部同一 top（单行），行内无需横向滚动。
- 默认选中“全部”；更多菜单打开后包含 software/audio/website/other 四项。

### 5.2 窄窗口（请求 900×700，窗口内容区实测 886×663）

JSON 摘要：mainIds=[all,games,video,manga,novel,singleImage,mixedPackage]；
chipRects 全部 top=197.07（同一行）；singleRow=true；rowScrollWidth=615 且 rowClientWidth=522；
selected=[all]；menuItems=[software,audio,website,other]。

- 主行结构与宽窗完全一致（7 主行胶囊 + 更多触发按钮，全部同一 top，**单行不换行**）。
- 行宽 615 > 容器宽 522：出现**横向滚动**而非换成两行（设计允许的单行溢出方案）；overflowOnly 项仍在更多菜单内可访问。

### 5.3 交互抽样（宽窗）

JSON 摘要：clickGames={selected:[games], hash:#/, searchBtnVisible:true}；
clickSearch={navigated:true, hash:#/search?resourceTypes=games}；afterSearchHash=#/search?resourceTypes=games；clickAll=[all]。

- 点击“游戏” → 局部选择 games，URL 保持 #/ 不变（不改 URL）；“全库搜索”按钮出现。
- 点击“全库搜索” → 经 buildSearchLocation 导航到 #/search?resourceTypes=games（规范搜索路由生效，真实搜索由 SearchView 执行）。
- 回到首页点击“全部” → 选择恢复 all（清除过滤）。

---

## 6. 测试、TypeScript、Build、diff check 原始结果（本轮真实命令输出）

| 项 | 结果 |
|---|---|
| npx tsc --noEmit --pretty false | exit 0，0 diagnostics |
| 定向测试（5 文件组合） | **5 files / 110 passed / 0 failed**（新增 31 + 既有首页搜索 22 + 工作区壳层 11 + 搜索路由 24 + SearchView 集成 22） |
| npm run test:run -- --silent=passed-only | **269 files / 5187 passed / 4 skipped / 0 failed**，exit 0（较 ACCEPT-048 基线 268 files / 5155 passed / 4 skipped / 1 failed：+1 file / +31 本轮定向测试，且推荐性能计时抖动本次未复现，0 failed） |
| npm run build | exit 0（7.04s，HomeView 独立 chunk 成功） |
| git diff --check | exit 0 |
| node --check | 不适用（本轮未新增或修改任何仓库内 .js 源文件，仅 .ts/.vue/.json/.md；抽样用临时 .cjs 已语法校验通过并在结束后删除） |
| 临时产物 *.tmp/*.bak/*.orig/*.rej | 0（仓库内）；系统临时目录抽样产物已清理确认无残留 |

---

## 7. Git 与数据库安全核对

- git rev-parse HEAD = 4643cb00e9717c13cdae53de51c5aa62c31c86a2（未变，无新提交）。
- git config --get remote.origin.pushurl = DISABLED；git config --get push.default = nothing。
- git status --short：700 条（较 ACCEPT-048 的 698 增 2 个新增条目：HomeTypeChips.vue 与 round23-home-type-chips.spec.ts；homeTypeChips.ts 位于既有未跟踪目录 src/config/ 内不单列；保留全部既有脏工作树内容）。
- 真实 SaveData/database.db：SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D / 446464 bytes / UTC 2026-08-12T14:35:13.0684147Z（三项指纹不变）。
- 应用根 Backups/：670 files / 65863680 bytes / 最新 backup-v4-to-v7-2026-08-17T20-23-15.db（UTC 2026-08-17T12:23:15.1894422Z）不变。
- pet-data.json：不存在；桌宠冻结区零改动。
- 未 commit / push / publish / PR / reset / checkout / restore / clean / stash / npm install / npm ci；
  仅按要求运行 npm run test:run（其 pretest 会 npm rebuild better-sqlite3）与临时 Electron 抽样所需的 ABI 切换/恢复。
- 未访问真实 SaveData / 真实 database.db 的任何测试或抽样（全部使用 :memory: 或系统临时目录）。

---

## 8. 与白名单的逐项对照

| 允许修改 | 实际 |
|---|---|
| src/pages/HomeView.vue | 修改（仅新增类型导航接入：模板块 + import + components + data 字段 + 3 个方法） |
| 新增 src/config/homeTypeChips.ts | 新增（唯一映射事实来源） |
| 新增 src/components/home/HomeTypeChips.vue | 新增 |
| src/locales/{zh-CN,zh-TW,en,ja}/home.json | 各 +16 键，键树一致 |
| 新增 src/tests/round23-home-type-chips.spec.ts | 新增（31 例） |
| 新增实施报告 | 本文件 |
| deepseek-tasks/CURRENT-STATE.md | 修改（见下文） |

禁止触碰清单（App.vue / GenericResourceView.vue / HomeWorkspaceShell.vue / searchQueryRoute.ts /
mediaResourceIdentity.ts / resourceReference.ts / iconRegistry.ts / SearchView.vue / configs/pages/*.json /
electron/** / public/preload.js / src/global.d.ts / 数据库与迁移 / SaveData / 主题系统与主题资产 /
桌宠相关代码与数据 / package.json / package-lock.json / tsconfig / vite 配置 / 后续首页数据陈列与右栏）**零修改**。
未安装或升级任何依赖。

---

## 9. 已知问题或停止条件

- 未触发任何停止条件：无需修改白名单外文件；无需修改 searchQueryRoute.ts 或 iconRegistry.ts；
  真实规范身份集合与设计的 11 项一致；无需新增 IPC、数据库或数据读取能力；无需同批修改 App.vue 或 GenericResourceView.vue；
  真实数据库 / Backups / pet-data / 桌宠冻结区无变化；无需 any / 类型逃逸 / 修改 tsconfig 即可实现“混合包”聚焦语义。
- 已知说明（非阻断）：HomeView 中 23A-02 之前的既有旧链（loadAllResources 及 RESOURCE_VIEW_MAP）仍含历史硬编码身份字符串，
  属上一阶段遗留，按设计将在 23A-05 移除；本轮源码门禁只约束本轮新增/修改区块，未删除该旧链（删除属后续阶段范围）。
- 空结果契约：typeEmptyFiltered（该类型暂无资源）与 typeClearFilter（清除类型过滤）四语言键已锁定，
  clearHomeTypeFilter() 已暴露；本轮不提前实现最近浏览/收藏/资源包数据层。

---

## 10. 交接

- 状态：**等待 Codex 独立验收**，不自行宣称通过。
- 下一任务（验收通过后）：23A-04「第23阶段｜活动记录添加与查询类型声明分别补齐」；本轮不得开始。
- 验收记录：待 Codex 生成。
