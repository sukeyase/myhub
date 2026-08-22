# D 二次元天爱星主题：分级正式母版

状态：`master-candidate-complete`。本目录只保存候选母版，尚未复制到 `public/themes`，也未接入产品UI。

## L0 瞬时动作

14/16/20/24px，compact SVG：

- `play`
- `close`
- `trash`

不使用角色形象，保持动作识别优先。

## L1 工具

20/24/32px，compact＋decorated SVG：

- `folder`
- `filter`
- `drive-offline`

允许蝴蝶结、星点和主题底托，不使用人物。

## L2 主导航

24/32/40/48px，compact＋decorated＋character-badge SVG：

- `home`
- `search`
- `favorites`
- `import`

角色徽章只用于40/48px，人物占比不超过25%。

## L3 资源大类

48/64/80/96px，48px SVG fallback＋透明角色PNG：

- `game`
- `video`
- `novel`
- `single-image`

资源物件保持主体，天爱星角色位于后侧或侧边。

## L4 叙事资产

- `empty-library.png`：透明空资源库插画。
- `welcome-hero.png`：宽屏欢迎主页Hero，左侧为真实UI安全区，角色位于右侧。

## 工作底

文件名包含 `-chroma` 的PNG是透明化前审计源，不得被产品代码引用。最终运行时只允许引用不含 `-chroma` 的PNG。

## 安全规则

- SVG禁止脚本、`foreignObject`、外部URL和危险协议。
- 所有功能SVG必须使用正确viewBox：L0/L1 compact为24×24，L2/L3大版为48×48。
- 不包含烘焙文字，不使用Emoji。
- 本批母版通过视觉确认后才扩展D主题全部110键。
