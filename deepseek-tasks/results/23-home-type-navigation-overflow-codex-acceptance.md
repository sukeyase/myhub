# 第23阶段｜首页资源类型导航映射与溢出菜单 Codex 独立验收

- 验收编号：ACCEPT-049
- 日期：2026-08-21
- 对象：设计内部 ID 23A-03
- 结论：**不通过。不得进入「第23阶段｜活动记录添加与查询类型声明分别补齐」；必须先修复“更多”菜单被横向滚动行裁切的问题并重新验收。**

## 1. 阻断项

### P1：“更多”下拉菜单被胶囊横向滚动容器裁切，四个次要类型中三个无法点击

`src/components/home/HomeTypeChips.vue` 把 `.home-type-chips__overflow-menu` 放在 `.home-type-chips__row` 内部；后者在第 236～242 行使用 `overflow-x: auto`。浏览器计算样式因此同时得到 `overflow-x:auto`、`overflow-y:auto`，绝对定位菜单超出胶囊行的部分会被该祖先裁切。

Codex 在本地真实 Chromium 页面分别以 1672×941 与 900×700 视口打开首页并点击“更多”后实测：

- 1672px：胶囊行 `top=206`、`bottom=230.33`；菜单 `top=193`、`bottom=355.67`。菜单绝大部分越出滚动行。
- 900px：胶囊行 `top=197.25`、`bottom=231.58`；菜单 `top=184.25`、`bottom=346.92`，同样被裁切。
- 两个宽度下对四个菜单项中心点执行 `document.elementFromPoint`：只有“软件”命中自身；“音频”“网站”“其它”分别命中 `.home-content` 或推荐区域，证明用户无法点击这三项。

实施报告只采集了菜单节点与文本存在、`aria-expanded=true`，没有检查裁切、可见交集或实际命中目标，所以报告中“overflowOnly 项仍在更多菜单内可访问”的结论不成立。现有测试第 379 行附近只验证 DOM 结构在两宽度下一致，第 403 行附近只检查 `nowrap`/`overflow-x` 源码字符串，也无法捕获该真实布局缺陷。

## 2. 已通过的工程门禁

- 映射表 12 项、规范资源身份、`overflow`/`mediaGroup` 负向语义、四语言键与规范搜索路由接线未发现其他阻断。
- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 规定定向回归：5 files / 110 passed / 0 failed。
- 标准全量：269 files / 5187 passed / 4 skipped / 0 failed。
- `npm run build`：exit 0。
- `git diff --check`：exit 0，仅既有 LF/CRLF 警告。
- 本批无新增或修改 `.js` 源文件，`node --check` 不适用。

## 3. 范围与安全

- 本轮实现文件与报告声明的白名单相符；长期脏工作树全部保留。
- `git status --short`：700 条；HEAD 为 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`。
- `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`。
- 两处 `pet-data.json` 均不存在；桌宠冻结区未因本批修改。
- 仓库根 `results/02-result.md.bak` 创建及修改时间均为 2026-07-13，属于本阶段之前已存在的用户文件；本轮未删除或修改它。应用目录内未发现本批新增 tmp/bak/orig/rej 产物。

## 4. 修复验收要求

1. 保持胶囊主行单行和窄窗横向滚动能力，但菜单浮层必须脱离会裁切它的滚动祖先；可在组件内部调整 DOM/CSS，禁止为此修改全局壳层或主题系统。
2. 1672×941 与 900×700 下四个 overflowOnly 项都必须完整可见并可点击，菜单不得被首页后续内容遮挡或裁切。
3. 新增真实布局回归：至少检查菜单矩形不被滚动祖先裁切，并对 software/audio/website/other 每项中心点或真实点击做可命中验证；不得继续只断言 DOM 节点存在。
4. 保持既有映射、局部选择、规范搜索路由、Escape/外部点击、焦点归还、四语言和全部安全门禁。

修复完成后重新执行 TypeScript、定向测试、标准全量、Build、`git diff --check`、真实双宽度布局抽样和全部安全检查，并提交修复报告等待 Codex 重新验收。
