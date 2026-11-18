# 分类编辑弹窗主题补丁限定验收

2026-10-28；owner `/root/terra_resource_acceptance`；parent `01a16425-eb5d-7801-a4df-5d155ae7e774`。结论：**本批 B 深色磨砂白底反例和所测交互限定 PASS；完整主题/尺寸/保存矩阵 NOT VERIFIED**。实施回执 `5f99c4c8-b3c3-4a8b-b755-74a8b6d849bc` 已停写；APP/N 分类弹窗和四个指定 spec 逐文件文字一致。未修改生产源码、测试或工具。

## 门禁

- N 直接运行现有 Vitest 四个完整 spec：`category-edit-dialog` 49、`category-edit-dialog-session` 5、`category-icon-picker-contract` 13、`round23-category-app-confirm-modal` 6，合计 **73/73，0 pending，exit 0**。mock/受控用例不代替真实 Electron 视觉或保存。
- N `node node_modules/typescript/bin/tsc --noEmit` exit 0；APP `node node_modules/vite/bin/vite.js build` exit 0，日志 `built in 12.86s`，新 `dist/index.html` 时间 2026-10-28 09:23:32 UTC。之后游戏工程另行激活；本任务未重复类型检查或构建，GUI 使用本次已构建 dist，不把它当后续工程的验证。
- 未运行全量 Vitest、打包、安装或 native 重建。既有 portable-r8 全量仍为 11984 pass/24 fail/117 pending，不因本批定向通过而改写。

## 真实 B 深色磨砂

使用指定 clean Electron 29、APP 新 dist、owned W 的合成 `temp-data` 和 `chromium`；PID 45956、唯一窗口 199748、端口 49323。启动日志确认为临时数据根，native 截图 802×794，helper 回读 CSS viewport 800×763，GPU d3d11/nvidia。仅在真实分类中心打开“新建分类”，截图 inline，不保存图像数据。

旧首证 `category-dialog-b-dark-first-20261027.json` 的 B/dark/frosted 弹窗是白底 `rgb(255,255,255)`、深字。新构建同 B/dark/frosted：弹窗背景 `color(srgb 0.239216 0.270588 0.215686 / 0.88)`、文字 `rgb(238,240,230)`，`backdrop-filter: blur(18px) saturate(1.12)`；实际画面显示深色表面，名称、图标标签、错误提示可辨，旧白底消失。只读 helper 的 pass 代表观察完成，视觉判断来自真实窗口。

图标“游戏”实际选中后边框和勾选可见，当前图标预览同步变化。空名称时保存禁用，填写合成草稿 `QA-主题取消草稿-20261028` 后保存可用。物理滚轮从图标区向下到父级及允许资源类型的最后一项“其它”；标题和底部取消/保存仍在弹窗内，反向可回顶部。前后 helper 采样弹窗外框均为 x140/y53.44、520×656.46，header top 54.1/bottom 122.77，弹窗内保存按钮 top 653.23/bottom 697.23；下部 hint top 987.44→367.44，外框 scrollTop 保持 0。helper 没有 body 专属 selector，故内部 scrollTop/clientHeight 的精确数值 **NOT VERIFIED**，但窗口滚轮及内容移动/固定页脚已实见。

点取消出现“放弃未保存的修改？”；先取消确认，名称和已选游戏图标仍在；再次取消并确认丢弃，返回分类中心仍显示没有自定义分类。重开新建表单，名称为空、无图标选中、保存禁用。没有保存或删除分类；确认框取消后的精确焦点归属和完整键盘回路未证明。

## 其他实际采样

切换 owned 设置到普通材质，再分别查看 B、A、D 的**深色普通材质**新建弹窗，均为非白色、文字可辨，helper 所测弹窗 `backdrop-filter:none`：B `rgb(61,69,55)`、A `rgb(41,68,81)`、D `rgb(55,66,91)`。这只是 800×763、100% 首屏材料/颜色观察，未对 A/D 重复滚动、选中与取消完整链。最后经设置恢复 B/dark/frosted；独立只读采样回读 root 即该状态。设置变更仅作用于 owned W，随后恢复。

## 未验证

- A/B/D × light/dark × ordinary/frosted 全 12 状态、宽/中/窄与 125/150/200% 完整矩阵；此批没有作全矩阵通过结论。
- 合法分类保存一次及重开持久值、编辑已有分类、父级原生 select 展开、所有图标状态/四语言/长文案、焦点环和完整 Tab/Shift+Tab；本次没有创建合成分类。
- 实际 body 的 scrollTop/clientHeight 和所有后代的 computed 对比度；已有截图与可见性不等于自动化 WCAG 对比度证明。原 22px 颜色圆点未纳入模板改造，未称其达到 44px 点击目标。
- `CategoryPickerDialog`、`CategoryDeleteConfirmDialog`、`MoveCategoryDialog` 为独立兄弟范围，本批未改也未验。

## 清理与证据

以 Ctrl+Q 正常退出，session exit 0，运行日志显示 Electron exit 0、托盘和快捷键清理；本次 owned Electron/启动器/helper 不在，49323 无监听。预先存在的 Codex app-server MCP 服务未作为本次进程终止。没有打开/复制真实 SaveData 或 Backups。

证据：`terra-category-dialog-theme-20261028-first.json/.log`、`-types.log`、`-build.log`、`-runtime.log`；只读观察 JSON 为 `-b-dark-first`、`-b-dark-bottom`、`-b-ordinary`、`-a-ordinary`、`-d-ordinary`、`-restored`，均 helper exit 0/cleanup confirmed，JSON 未包含图像数据。错误与过程偏差见同前缀 `-errors.md`。
