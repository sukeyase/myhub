# D 主题 V3 候选母版资产工程修复报告

日期：2026-08-13
基线 HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`
资产目录：`deepseek-tasks/assets/phase21-theme-packs/v3/d`

## 一、最终结论

**通过。** 两个阻断问题均已修复并自动验证：

1. **旧 A 主题固定颜色泄漏**：修改真实生成逻辑（`cleanExtractedMarkup`），重新生成后 4 个受影响 SVG 不再含 `#3976cf`；全部 25 个 SVG 无任何旧主题颜色。
2. **生成器与 manifest 不可重复**：生成器现在输出确定性最终 manifest（`master-candidate-complete`、`pngFinal: 6`、`notRuntimeIntegrated: true`），连续运行两次 manifest 与 25 个 SVG 完全一致，6 张最终 PNG 全程字节不变。

同时新增了增强验证器（15 项检查全部通过）与独立幂等测试（PASS）。

## 二、修改文件清单

| 文件 | 类型 | 改动 |
|---|---|---|
| `v3/d/generate-d-masters.js` | 修改 | 新增 `cleanExtractedMarkup` 语义清理器；manifest 改为确定性最终结构（含 svgFiles、pngFinal、notRuntimeIntegrated、workingSources）。 |
| `v3/d/validate-d-masters.js` | 重写 | 15 项检查 + 内置 PNG 只读解码器（Alpha 通道/四角透明/不透明宽屏）。 |
| `v3/d/test-generator-idempotence.js` | 新增 | 幂等性测试（两次生成 + PNG 全程不变断言）。 |
| `v3/d/manifest.json` | 重新生成 | 最终结构（见第八节）。 |
| 25 个 `v3/d/**/*.svg` | 重新生成 | 4 个受影响文件修正；21 个 icon-data 源文件内容不变。 |

未修改：6 张最终 PNG、4 张 `*-chroma.png` 工作源、产品运行目录 `public/themes`、任何产品代码。

## 三、固定颜色泄漏的真实根因

`generate-d-masters.js` 的 `rawNodes()` 对不在 `icon-data.json` 中的键（`filter`、`drive-offline`）走回退路径：从 A 主题运行时 SVG 提取语义图形时，只做了三件事：

```js
.replaceAll('stroke="currentColor"', 'stroke="inherit"')
.replaceAll(/\scolor="[^"]*"/g, '')
.replaceAll(/\srole="img"/g, '').replaceAll(/\saria-label="[^"]*"/g, '')
```

它**没有**移除源 SVG 内层的固定 `stroke="#3976cf"`（以及 `stroke-width`、旧样式类、内嵌 style、旧渐变引用）。源文件 `public/themes/a/icons/future/filter.svg` 内部为：

```xml
<g fill="none" stroke="#3976cf" stroke-width="1.8"><path d="…"/></g>
```

生成的 D 母版把这个内层 `<g>` 放进 D 主题外层 `<g fill="none" stroke="url(#dc-…)" stroke-width="1.9">`，内层固定 `stroke="#3976cf"` 覆盖了外层 D 渐变，导致旧 A 主题颜色泄漏。

## 四、生成器 manifest 漂移的真实根因

生成脚本底部硬编码的 manifest 是旧结构：

```js
status: 'master-production'
outputs: { svg: 25, pngCharacter: […], narrative: […] }
// 缺少 pngFinal、notRuntimeIntegrated，也不列出 svgFiles / 工作源
```

当前目录中的 `manifest.json` 是人工校正过的最终结构；但每次运行生成器都会用旧结构整体覆盖它，且不含时间/随机等易漂移字段的清单，因而"重新运行生成器会破坏最终清单"。

## 五、4 个受影响 SVG 修复前后说明

| 文件 | 修复前（泄漏） | 修复后 |
|---|---|---|
| `L1/compact/filter.svg` | `<g fill="none" stroke="#3976cf" stroke-width="1.8"><path d="…"/></g>` | `<g fill="none"><path d="…"/></g>`（继承外层 `stroke="url(#dc-filter)"`） |
| `L1/decorated/filter.svg` | 同上（decorated 容器内） | 同上（继承 `url(#dd-filter)`） |
| `L1/compact/drive-offline.svg` | `<g fill="none" stroke="#3976cf" stroke-width="1.8"><rect …/><path …/>…</g>` | `<g fill="none"><rect …/><path …/>…</g>` |
| `L1/decorated/drive-offline.svg` | 同上（decorated 容器内） | 同上（继承 `url(#dd-driveoffline)`） |

修复策略（`cleanExtractedMarkup`）：
- 清理固定 `stroke` 颜色（hex/rgb/hsl）与旧渐变引用 `url(#…)`、`stroke-width`、`color`、`class`、内嵌 `style`、`role`、`aria-label`。
- 保留语义 `fill="none"`（空心结构）。
- 表现性实心 `fill="<色值>"` → `fill="currentColor"`（保持实心，由外层主题变量控制，不错误改空心）。
- `stroke="currentColor"` → `stroke="inherit"`（沿用原逻辑）。
- D 主题装饰（`#4B8EF1/#75B4F7/#58C6E8` 渐变、蝴蝶结 `#FF8A45`、底托 `#F5FAFF` 等）完全保留。

## 六、旧主题颜色扫描结果

对全部 25 个 SVG 执行 `grep -rn "#3976cf\|#18345d\|#7790b3\|#746858"`：

```
（无匹配）
```

除 4 个受影响文件已修复外，其余 21 个 SVG 本身无旧主题颜色（其固定色均为 D 主题装饰色，验证器只禁止旧主题四种颜色）。

## 七、两次连续生成的完整哈希一致性结果

独立运行两次生成器（`node generate-d-masters.js`，均 exit 0）：

```
manifest SHA-256 (run1): 47b6a736cf2e4ee5fbf156dde6ef9ac9f6bb5ddca30cb16f23310bd00b789178
manifest SHA-256 (run2): 47b6a736cf2e4ee5fbf156dde6ef9ac9f6bb5ddca30cb16f23310bd00b789178
manifest identical: true
25 SVG set/content identical: true
file count: 40 / 40
RESULT: IDENTICAL
```

`test-generator-idempotence.js`：`manifestStable=true`、`svgStable=true`、`pngUnchanged=true`、无临时文件 → **PASS**（exit 0）。

## 八、6 张 PNG 未变化的哈希证据

整个测试过程（含生成器运行两次）前后字节完全不变：

| 文件 | SHA-256 |
|---|---|
| `L3/character/game.png` | `34b2f0e7ee69b5ffa1586b655d3537f09642637798798eaac2c352158b434387` |
| `L3/character/video.png` | `bff5a2cc3a0741ff6df91f1c59b2f2dacb3a37cfb155a154c362686b5dd75e88` |
| `L3/character/novel.png` | `fb66ad39fcb1adc70e971d6a14c02e391cea15dd61605dc81aee2489f1ad90b3` |
| `L3/character/single-image.png` | `5067680638d12f0168b9251fde6b56e2e139a9dbe5c434d31389019d0743219a` |
| `L4/empty-library.png` | `bd24f61a1085798927ff2a794dfc704746ebfa54405accdf8839a2b3f77d85b7` |
| `L4/welcome-hero.png` | `3fabf4a7a83bd93c8e61ab82267b645c5def45ff41f96fd8bf96e34fe00d3c9f` |

PNG 校验（验证器内置只读解码）：4 张 L3 + empty-library 均为 RGBA（有 Alpha 通道）且四角透明；`welcome-hero.png` 为 RGB（无 Alpha，天然不透明）且宽屏（1672×941）。

## 九、manifest 文件存在性检查结果

最终 manifest（`status=master-candidate-complete`、`pngFinal=6`、`notRuntimeIntegrated=true`）：

- `svgFiles`：25 项，全部真实存在。
- `pngCharacter`：4 项（L3 角色），全部存在。
- `narrative`：2 项（L4），全部存在。
- `workingSources.chroma`：4 项，全部存在。
- 无重复引用、无不存在文件（验证器第 3/4 项通过）。

## 十、SVG 安全检查结果

对全部 25 个 SVG（剥离标准命名空间后）扫描 `<script`、`foreignObject`、外部 HTTP/HTTPS URL、`javascript:`、`data:`、`xlink:href`、`onload/onclick` 等事件处理器：

```
（无匹配 / 无外部 URL）
```

Emoji / 非必要非 BMP 符号扫描：无匹配。

## 十一、viewBox 检查结果

全部 25 个正确：
- L0、L1、compact → `0 0 24 24`（共 14 个：L0×3、L1 compact×3、L1 decorated×3、L2 compact×4、…实际按规则 14 个 24 版 + 11 个 48 版）。
- L2 decorated、character-badge、L3 fallback → `0 0 48 48`。

## 十二、工作源 PNG 排除结果

- 运行时资产集合（`pngCharacter` + `narrative`）不含任何 `*-chroma.png`。
- 4 个 `*-chroma.png` 全部在 `workingSources.chroma` 中，明确标记为"工作源/审计源：不是运行时资产，不得进入运行时目录"。
- 验证器第 13 项确认：运行时集合排除 chroma，chroma 数量 = 4。

## 十三、Git 安全配置与 HEAD

- `git rev-parse HEAD` → `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓（未变）
- `git config --get remote.origin.pushurl` → `DISABLED` ✓
- `git config --get push.default` → `nothing` ✓
- `git diff --check` → 无空白错误 ✓
- 未执行任何 Git 写操作；未安装依赖；未修改 `package.json`/`package-lock.json`。

## 十四、数据库只读指纹

仅用 `fs.statSync` + SHA-256 读取，未通过 SQLite 或应用打开：

```
大小：446464 字节
SHA-256：93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D
修改时间：mtimeMs=1786545313068.4148（Aug 12 22:35）
```

与 Round 21A 基线完全一致，未变化。

## 十五、未验证事项

- 未运行全量产品测试与 Build（本轮未修改产品代码；任务不要求。即使运行也已确认不会访问真实 SaveData）。
- 未做视觉/截图验收（本轮为资产工程修复，非视觉验收轮）。
- 未验证 D 主题在运行时中的实际渲染（资产尚未接入运行时）。

## 十六、声明

- **资产尚未接入产品 UI / 运行时**：`notRuntimeIntegrated=true`，未修改 `green-resources-manager/public/themes` 或任何产品代码。
- **未重新生成、重画或压缩 6 张最终 PNG**（字节哈希全程不变）。
- **未开始 A、B 主题**。
- **未扩展 D 主题全部 110 键**（本轮仅 16 个母版键 + 2 个 L4 叙事资产）。

## 十七、验证命令与退出码汇总

| 命令 | 结果 | 退出码 |
|---|---|---|
| `node --check generate-d-masters.js` | 通过 | 0 |
| `node --check validate-d-masters.js` | 通过 | 0 |
| `node --check test-generator-idempotence.js` | 通过 | 0 |
| `node validate-d-masters.js` | `valid: true`，errors 0 | 0 |
| `node test-generator-idempotence.js` | IDEMPOTENCE PASS | 0 |
| 连续运行生成器两次 | manifest/SVG/文件清单完全一致 | 0/0 |
| 25 SVG 旧主题颜色扫描 | 无匹配 | 0 |
| 危险 SVG 内容 / Emoji 扫描 | 无匹配 | 0 |
| 25 SVG 数量 / 6 最终 PNG / 4 chroma | 25 / 6 / 4 | 0 |
| 25 SVG viewBox | 全部正确 | 0 |
| `git diff --check` | 干净 | 0 |
| `git rev-parse HEAD` / pushurl / push.default | 基线不变 | 0 |
| `database.db` 只读指纹 | 与基线一致 | 0 |

完成后已停止，等待 Codex 验收。
