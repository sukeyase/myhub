# D 主题（二次元星愿）资产包

本目录是 Phase 21 的独立设计资产，不会自动修改产品代码。

- 功能图标：110 个键，每键 compact / decorated 两版，共 220 个 SVG。
- compact：14–20px 使用，无装饰噪点；decorated：24–48px 使用，含克制的蝴蝶结与星光。
- 空状态：6；默认封面：10；装饰件：14。
- 所有 SVG 使用 viewBox 与透明背景，测试尺寸为 14 / 16 / 20 / 24 / 32 / 48px。

## Raster 背景与角色资产

所有 PNG 均不含烘焙文字或 UI，构图按 `cover` 裁切及 100%–200% 页面缩放预留安全区。

- `widescreen-background.png`：日间蓝白湖景主背景。
- `widescreen-dark.png`：蓝紫星夜湖景暗色主背景，中央为低对比内容区。
- `sidebar-panel.png`：蓝白蝴蝶结、花瓣与天空装饰的竖向侧栏背景。
- `splash-background.png`：启动页日间背景，中央留有 Logo 安全区。
- `right-character-panel-v2.png`：按用户参考生成的优先日间角色候选。
- `character-panel-night.png`：忠实保留参考角色发型、姿态与服装的夜间右栏候选。
- `right-character-panel.png`：早期泛化角色候选，仅保留用于比较。

角色面板建议使用 `contain` 或焦点约束的 `cover`；背景建议使用 `cover`。侧栏背景的中心区域刻意保持低对比，便于叠加导航文字和图标。

## 使用建议

在 100%–200% 页面缩放时优先以 CSS 尺寸渲染 SVG，不要先栅格化。14–20px 使用 compact，24px 以上使用 decorated。

## 生成与校验

运行 `node generate-assets.js` 可重建代码原生 SVG 资产。运行 `node validate-assets.js` 可校验 SVG、清单、PNG 签名与每张 raster 的实际宽高，并更新 `validation-report.json`。
