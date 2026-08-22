# A/B/D V2 候选资产包

该目录是新版主题资产候选区，不会被当前应用直接加载，也未覆盖 `public/themes`。

## 主题映射

- `a/standard`：A 二次元简约，蓝青圆润几何与轻玻璃高光。
- `b/standard`：B 二次元温馨，奶油米白、鼠尾草绿、蜜桃与淡紫。
- `d/compact`：D 二次元天爱星小尺寸紧凑图标。
- `d/decorated`：D 二次元天爱星中大尺寸装饰图标。
- `d/large`：D 主题 64px 以上大型分类/空状态角色融合资产。

三张用户参考图的固定对应顺序为 `D → A → B`。

## 当前内容

- 110 个语义键。
- A/B 各 110 个 SVG。
- D compact/decorated 各 110 个 SVG。
- 合计 440 个功能 SVG。
- `master-preview.svg`：12 个高频语义键的风格母版。
- `scale-preview.svg`：14/16/20/24/32/48px 缩放母版。
- `d/large/game-character.png`：D 主题大型“游戏”分类透明角色融合母版。
- `d/large/game-character-chroma.png`：透明化前工作底，仅供审计和再次抠图，不得接入应用。

## 接入规则

1. 小于等于20px的D图标使用 compact，32px以上优先 decorated。
2. 角色融合PNG只用于大型分类卡片、空状态、导入插画和欢迎区域。
3. 删除、警告、关闭、播放控制等动作不得使用角色形象。
4. 母版视觉验收后，才可复制到版本化运行时目录并修改 manifest。
5. 当前目录不是产品运行目录，禁止业务代码直接硬编码引用。

生成脚本：`generate-master-icons.js`。完整规范见上级目录 `ASSET-SPEC-V2.md`。
