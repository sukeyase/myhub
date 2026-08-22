# 第23阶段｜首页资源类型溢出菜单可见性与点击命中修复 Codex 独立验收

- 验收编号：ACCEPT-050
- 日期：2026-08-21
- 对象：ACCEPT-049 唯一阻断修复
- 结论：**通过。ACCEPT-049 已关闭，23A-03「第23阶段｜首页资源类型导航映射与溢出菜单」完成；允许进入「第23阶段｜活动记录添加与查询类型声明分别补齐」。**

## 1. 代码与范围

1. `.home-type-chips__scroll` 现在只包裹七个主类型胶囊，并独立保留 `overflow-x:auto`、`flex-wrap:nowrap`。
2. `.home-type-chips__overflow` 与滚动区成为兄弟节点；菜单不再是滚动节点后代，ACCEPT-049 的裁切根因已消除。
3. “更多”保持固定可达；菜单定位、层级、Escape、外部点击、焦点归还、局部选择与规范搜索路由语义均保持。
4. 新增四个 overflowOnly 项逐项点击回归，以及 DOM/CSS 无裁切结构门禁。
5. 本批只修改 `HomeTypeChips.vue`、对应 spec、修复报告与 `CURRENT-STATE.md`；映射、HomeView、locale、壳层、主题、IPC、数据库与后续首页能力零修改。

## 2. Codex 真实浏览器复验

Codex 使用本地真实 Chromium 页面独立复测，不采用实施报告的自报几何结论。

### 1672×941

- 菜单 rect：left 1448、top 234.33、right 1616、bottom 397，完整位于视口内。
- `menuInsideScroll=false`。
- software/audio/website/other 四项中心点均由 `document.elementFromPoint` 命中对应按钮自身。
- 四项逐一真实点击均成功；每次点击后菜单关闭，触发按钮可访问名分别变为“更多（软件/音频/网站/其它）”。

### 900×700

- 菜单 rect：left 696、top 230.58、right 864、bottom 393.25，完整位于视口内。
- `menuInsideScroll=false`；“更多”触发器同样不在滚动区内并位于视口内。
- 七个主胶囊 top 均为 197.25，保持单行。
- 滚动区 `scrollWidth=538 > clientWidth=472`，窄窗横向滚动能力保留。
- 四项中心点均命中对应按钮，逐一真实点击、菜单关闭和选择标签均正确。

## 3. 独立工程验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向与相关回归：5 files / 114 passed / 0 failed。
- 标准全量：269 files / 5191 passed / 4 skipped / 0 failed。
- `npm run build`：exit 0。
- `git diff --check`：exit 0，仅既有 LF/CRLF 警告。
- 本批无新增或修改 `.js` 文件，`node --check` 不适用。

## 4. 安全核对

- `git status --short`：700 条，长期脏工作树完整保留。
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`。
- `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`。
- 两处 `pet-data.json` 均不存在；桌宠冻结区未被本批修改。
- 仓库根既有 `results/02-result.md.bak` 仍保持 2026-07-13 时间戳，本轮未修改或删除；未发现本批新临时产物。

## 5. 下一步

允许实施「第23阶段｜活动记录添加与查询类型声明分别补齐」。该批只补精确 TypeScript 契约，不修改两份 preload、IPC、数据库或首页 UI；完成后仍须等待 Codex 独立验收。
