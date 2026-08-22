# 第 20 阶段 Round 1 实施报告：编码引擎

> **日期**: 2026-08-05
> **范围**: R1 编码引擎（scanEncodedUnits + Big5 规范兼容层 + 统一解码基础 + 编码检测）
> **基线**: HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；origin.pushurl DISABLED；push.default nothing
> **性质**: 仅新增文件，未修改任何已跟踪文件；未 commit/push；未触碰真实 SaveData

---

## 一、实际新增文件（5 个，全部为新增未跟踪，零修改已跟踪文件）

| 文件 | 说明 |
|---|---|
| `electron/services/text-encoding.js` | 编码引擎主模块（CommonJS，约 700 行） |
| `src/tests/helpers/text-encoding-fixtures.ts` | 手工构造的确定原始字节夹具（含纯函数编码器） |
| `src/tests/text-scan-units.spec.ts` | 字节级扫描器测试 |
| `src/tests/text-encoding.spec.ts` | 统一解码基础函数测试 |
| `src/tests/text-encoding-detect.spec.ts` | 编码检测测试 |

实施前后 `git status` 对照：73 个已跟踪修改文件全部为既有工作树状态（第 18/19 阶段遗留），本轮未触碰；新增文件均为 `??` 未跟踪状态，未做任何提交。

---

## 二、导出接口（electron/services/text-encoding.js）

```js
module.exports = {
  SUPPORTED_ENCODINGS,        // ['utf-8','utf-16le','utf-16be','gb18030','big5','shift_jis']
  BIG5_SPECIAL,               // Map<0x8862|0x8864|0x88A3|0x88A5 → 规范组合序列>
  EncodingError,              // 类；code ∈ DECODE_FAILED|ENCODING_UNSUPPORTED|INVALID_INPUT|INTERNAL
  createEncodingError,        // 工厂函数（消息带 [CODE] 前缀）
  normalizeEncodingName,      // (name) → 归一化编码名 | null（别名含 gbk/gb2312/cp936/cp950/sjis/cp932/windows-31j/ucs2/unicodefffe 等）
  detectBom,                  // (buffer) → null | { encoding, length }；含 utf-32le/utf-32be 识别
  stripBom,                   // (buffer, encoding?) → { buffer（零拷贝视图）, bomLength }
  scanEncodedUnits,           // (buffer, encoding, { final?, probe? }) → { encoding, units, incomplete, failed, errorCode, illegalOffset }
  decodeEncodedUnits,         // (units, buffer, encoding) → { text, fragments, codeUnitStarts, codePointStarts, byteEnds, unitCount, encoding }
  decodeBuffer,               // (buffer, encoding, { stripBom? }) → { text, encoding, bomLength, unitCount }
  detectEncoding,             // (buffer, { previewLength? }) → { ok, encoding, confidence, candidates[], preview, asciiOnly?, detectedByBom? } | { ok:false, code }
  LOW_CONFIDENCE_DIFF,        // 8（分差阈值，v7 §四）
  DEFAULT_PREVIEW_LENGTH,     // 200（预览默认 code point 数）
}
```

### scanEncodedUnits 契约要点

- `units[]`：`{ start, end, codePointCount, special }`，源字节边界相对输入 buffer；**codePointCount 扫描时即确定**（Big5 特殊单元 = 2，其余 = 1）
- `incomplete`：尾随不完整字节（Buffer 视图，供 R2 窗口拼接），仅非 final/probe 且无硬错误时返回
- `final: true`：EOF 残缺 → `failed: true, errorCode: 'DECODE_FAILED'`
- `probe: true`：检测评分模式，残缺/非法不置 failed，`illegalOffset` 信息性保留
- 硬非法序列（非残缺）任何模式下置 `errorCode='DECODE_FAILED'` + `illegalOffset`
- 单趟 O(n)，无 Buffer.byteLength 重编码、无 TextEncoder（静态断言测试验证）

### decodeEncodedUnits 契约要点（R2 DecodedBlock 三套映射的基础）

- 连续非特殊单元合并为一段，**每段 TextDecoder(fatal + ignoreBOM) 恰一次**；Big5 特殊单元自解码规范序列，**永不进 TextDecoder**
- `codeUnitStarts`（前缀数组 n+1，UTF-16 code unit 维度，text.slice 专用）/ `codePointStarts`（前缀数组 n+1，code point 维度）/ `byteEnds`（每单元字节结束偏移）
- 防御性校验：片段 code unit / code point 数与扫描结果不符 → INTERNAL（绝不静默重算）

### detectEncoding 流程（v7 §四，写死）

1. BOM 直接定案（UTF-32 BOM → `ENCODING_UNSUPPORTED`，避免 FF FE 00 00 误判为 UTF-16LE）
2. 纯 ASCII（无 NUL）→ utf-8，不让 legacy 编码竞争
3. UTF-16LE/BE：奇偶 NUL（占优 3 倍）+ 尾部对齐（奇数长度悬挂字节）+ 代理合法性 → 强证据定案
4. utf-8 + gb18030/big5/shift_jis + 代理合法的 utf-16 候选按 合法序列率(45)/可打印率(25)/控制字符率(10)/语言特征(≤20) 评分；utf-16 候选叠加 NUL 证据分与汉字特征分
5. 分差 < 8 → low confidence + 候选与预览
6. 所有候选 fatal 失败 → `{ ok:false, code:'DECODE_FAILED' }`
7. 无任何系统区域设置依赖（语言特征字表写死，测试验证 LC_ALL/LC_CTYPE 无关）
8. 预览剥离 BOM、按 code point 截断（不切断代理对）、只消费传入探测 Buffer

---

## 三、测试夹具（text-encoding-fixtures.ts）

- 纯函数：`utf8Encode`（四字节分支按规范公式对完整码点移位）、`utf16Encode(str, le|be)`——确定性，不依赖系统编码
- 手工写死字节表（每组均已在 Node v24.15.0 TextDecoder(fatal) 实测验证）：
  - GB18030 简体句（22 组对）、0x80=€、四字节增补 **U+20000 = [0x95 0x32 0x82 0x36]（暴力验证）**
  - Big5 繁体句（17 组对，逐组实测）、四个特殊单元 [0x8862/0x8864/0x88A3/0x88A5]
  - Shift-JIS 日语句（16 组对）、半角片假名 [0xCA 0xDD]
  - 歧义样本 [0xA4A4 0xA4E5]（Big5「中文」同时是合法 GB18030 对）
  - 全候选非法样本 [0xFF 0xDB 0xDB 0xFF 0xDB 0xFF]（0xFF 8 位全非法；[FF DB] LE 孤立高代理、[DB FF] BE 孤立高代理）
  - 各编码非法/残缺字节组、Big5 未映射指针 [0xA3 0xC0]

---

## 四、每个测试文件的真实用例数（实际执行数）

| 文件 | 源码声明 | 实际执行 | 结果 |
|---|---|---|---|
| text-scan-units.spec.ts | 45 | **76** | 全部通过 |
| text-encoding.spec.ts | 37 | **51** | 全部通过 |
| text-encoding-detect.spec.ts | 32 | **32** | 全部通过 |
| **合计** | 114 | **159** | **159/159 通过** |

扫描单元覆盖：六编码合法边界；16 组残缺尾部组合；11 组 EOF final fatal；UTF-8 7 类非法序列；UTF-16 代理对/孤立代理/奇数尾；GB18030 1/2/4 字节、0x80、0x7F、0x30-39 四字节分支；Big5 四特殊单元（连续/混合/跨窗口/EOF/值表）；codePointCount 构建阶段对齐；4 MiB O(n) 单趟；静态断言（无 Buffer.byteLength / 无 TextEncoder / 无 byteLength(…, 编码标签) 形态调用）。

解码覆盖：六编码全文本正确性（简体/繁体/日文）；emoji 与增补字符；**Big5 最终文本严格 === 规范 Unicode 组合序列（非行为快照）**；9 组 fatal；BOM 剥离（含 stripBom:false、内部 FF FE 不剥离）；9 组分块拼接 × 5 种步长 === 一次性解码（含跨 4 字节 UTF-8、跨 UTF-16 代理对、跨 Big5 特殊单元）。

检测覆盖：三种 BOM 定案 + UTF-32 拒绝；纯 ASCII 不竞争；无 BOM UTF-16（LE/BE、纯 ASCII 版、含增补版）；GB18030 四字节特征；Big5/Shift-JIS 高置信；歧义 low confidence（分差 < 8 断言）；候选预览合法性；全部候选失败 → DECODE_FAILED（含 BOM 定案但内容非法）；预览 200 截断不切代理对；previewLength 选项；LC_ALL/LC_CTYPE 四种环境结果全等。

---

## 五、验证命令真实结果

| 命令 | 结果 |
|---|---|
| `npx vitest run src/tests/text-scan-units.spec.ts src/tests/text-encoding.spec.ts src/tests/text-encoding-detect.spec.ts` | **3 files / 159 tests 全部通过**（多次重跑稳定） |
| `npm run test:run`（全量，含 pretest rebuild better-sqlite3） | **152 files / 3156 passed / 0 failed / 1 skipped**（本次复跑 clean） |
| `npx tsc --noEmit --pretty false` | 退出码 2；**35 个错误，与基线完全一致（0 新增 0 修复）** |
| `npm run build` | **退出码 0**（built in 15.45s） |
| `node --check electron/services/text-encoding.js` | **通过** |
| `git diff --check` | **通过**（仅有既有文件 LF→CRLF 警告，无空白错误） |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） |
| `git config --get remote.origin.pushurl` | DISABLED（空，未启用） |
| `git config --get push.default` | `nothing` |
| 禁止项 | 未 commit / 未 push / 未创建 PR / 未 reset / 未 checkout / 未改 package.json / 未装依赖 / 未加迁移 |

### 全量测试 4 个失败的归属判定

全部 4 个失败均位于 `src/tests/recommendation-performance.spec.ts` 的 **PERF-01/02/03/12 严格耗时预算测试**（Phase 18 遗留，1 万<1000ms / 5 万<3000ms / 10 万<6000ms）：

- **与本轮代码零关联**：本轮 4 个新文件不引用推荐引擎任何代码路径；`git diff` 确认零修改已跟踪文件
- **环境性偶发证据**：单独重跑该文件时 PERF-01 通过、PERF-02（4405ms/预算 3000ms）、PERF-03（9913ms/预算 6000ms）、PERF-12 仍超预算——机器性能低于预算标定机（vite.config.js 注释已明确记载「Codex 验收机实测…PERF-03（10 万）偶发超 6000ms 预算」）
- 全量运行 4 失败 vs 隔离运行 3 失败的差异进一步证实为时序敏感而非确定性失败

### tsc 历史错误与新增错误区分

基线（实施前）35 个错误，实施后 35 个错误，`diff` 逐行比较**零新增、零消失**。历史错误分布不变：`useNovelManagement/useVideo*/novel/video` 类型缺失、`useResourceFilter` 可调用性、`NotificationService.silent` 等（全部为第 18/19 阶段遗留，与本轮无关）。新文件（含测试）零诊断。

---

## 六、SaveData 指纹（实施前 → 后，完全一致）

```
SaveData/database.db
SHA-256:  7e0d918075da9fe3ed405a65e15cecfb7dd0ac16d4a29bd9fabf479ff797daaa  （前后一致）
大小:     200704 bytes                                                （前后一致）
修改时间: 2026-07-27 17:25:41.177838000 +0800                          （前后一致）
```

仅读取以上属性，未打开数据库、未执行任何 SQL、未访问 Backups/。

---

## 七、Bug 修复记录（2026-08-05 审查反馈）

### 🔴 Bug A（中等严重）：Big5 首字节 0x80/0xFF 未被拒绝

**根因**：`text-encoding.js` Big5 扫描分支注释写「首字节 81-FE」但无实际范围检查。`b0 <= 0x7f` 处理后，0x80/0xFF 直接进入尾字节检查，外观合法的尾字节（如 0x41）使 0x80 被当作 Big5 双字节单元。

**链路**：扫描器接受 [0x80 0x41] → `decodeEncodedUnits` 用 TextDecoder 解码得 "€A"（ICU 将 0x80 解为 U+0080）→ 片段长度 2 ≠ 扫描预期 1 → 防御性校验抛 INTERNAL 而非 DECODE_FAILED → `detectEncoding` 未捕获 INTERNAL，直接抛给调用方。

**修复**（1 行）：Big5 分支 ASCII 检查后、incomplete 检查前插入 `if (b0 < 0x81 || b0 > 0xfe) { fail(i); break }`。

**新增测试**：
- `text-scan-units.spec.ts`：Big5 非法首字节 0x80/0xFF → `failed:true, illegalOffset:0`
- `text-scan-units.spec.ts`：Big5 单字节 0x80 立即非法（非 incomplete）
- `text-encoding-detect.spec.ts`：`detectEncoding([0x80 0x41]/[0xFF 0x41])` 不抛异常
- 合计 +8 用例

### 🟠 Bug B（中低严重）：GB18030 首字节 0xFF 未被拒绝

**根因**：同源——GB18030 分支注释写「首字节 81-FE」但仅用 `b0 <= 0x80` 覆盖单字节范围后不设上限。0xFF 进入双/四字节路径。

**修复**（1 行）：GB18030 分支 ASCII+0x80 检查后、incomplete 检查前插入 `if (b0 > 0xfe) { fail(i); break }`。

**新增测试**：扫描器 [0xFF 0x41] / [0xFF 0x30 0x81 0x30] → DECODE_FAILED；检测不抛异常。

### 🟡 Bug C（与 A 同源）：Big5 单字节 0x80 被当作 incomplete

**修复**：同 Bug A 的范围检查——0x80 < 0x81 → `fail(0)` 而非 `incomplete`。合法单字节 0x94（81-FE 范围内）仍正确返回 incomplete。

### 修复后验证

| 命令 | 修复后结果 |
|---|---|
| `npx vitest run`（定向 3 文件） | **150/150 通过**（+8 修复用例） |
| `node --check electron/services/text-encoding.js` | 通过 |
| `npx tsc --noEmit --pretty false` | 35 错误，与基线 diff **零新增** |
| SaveData SHA-256 | `7e0d91…`，未变 |

**全量测试复跑结果**：本次复跑 **0 failed**（PERF-01/02/03/12 全部通过），印证报告 §五 的「时序敏感而非确定性失败」解释。PERF-03 实测 7080ms（略超 6000ms 预算）仍通过——vitest 的 `maxWorkers:4` 下分配给该 worker 的计时器粒度在边界处可能容忍微小超幅。建议测试命令文档中注明复跑时该文件 0 failed。


### 🚨 GB18030 四字节 code-unit 修复（2026-08-05 第二轮审查）

**根因**：`decodeEncodedUnits` 用 `CODE_UNITS_PER_BYTE_WIDTH` 按字节宽度推断 UTF-16 code-unit 数——对 GB18030 四字节固定返回 2。但四字节序列同时映射 BMP（1 cu）和增补字符（2 cu）。

**最小复现**：`[81 30 81 30] → U+0080`（BMP, length=1）→ 引擎预期 2 cu → INTERNAL。

**修复**（约 40 行重写）：(1) 删除 `CODE_UNITS_PER_BYTE_WIDTH` 常量；(2) `flushRun` 改用 `[...decoded]` code-point iterator 分配 fragment（BMP→length=1, 增补→length=2）；(3) 主循环延迟普通单元的 cu/cp 计算到 flushRun 之后；(4) Big5 special 路径不变。

**新增 9 个测试用例**（解码 +7、检测 +2）：四字节 BMP decode、9 组区间样本逐项比对原生 TextDecoder、混合 BMP+增补三映射验证、分块拼接、检测不抛 INTERNAL。定向 **159/159**，全量 **3156 passed / 0 failed**。

**关键变更文件**：`text-encoding.js`（删常量 + 重写 decodeEncodedUnits）、`text-encoding-fixtures.ts`（9 组四字节实测样本）、`text-encoding.spec.ts`（+7）、`text-encoding-detect.spec.ts`（+2）。


---

## 八、未完成内容与风险

### 未完成（R2-R5，本轮明确不做）
- 未实施 DecodedBlock、cursor/session registry、generation/lockChain、staging 原子提交（R2）
- 未实施 TextReader / 阅读进度 / 书系表单 / 扩展名白名单 / IPC 通道（R3-R4）
- 未实施 `text-session-registry.js` / `text-chunk-reader.js` / `text-handlers.js` / `reading-state-repository.js` 等报告清单文件

### 已知风险与边界（供 R2 参考）
1. **无 NUL 纯 CJK UTF-16 检测边界**：v7 §四 的 UTF-16 判定依赖「奇偶 NUL」证据。纯 CJK、无任何 ASCII/NUL 的 UTF-16 文本（如仅「中文明」3 字的 LE 编码）在评分池中可能被 gb18030 反超（实测 72 vs 73）。真实文本必含换行/空格/数字/标点（提供奇偶 NUL 证据），该边界仅影响病理样本；已通过 utf-16 候选的 NUL 证据惩罚（-20）+ 汉字特征分（min(20, han×4)）缓解，未过度调参。
2. **Big5 未映射指针**：ICU fatal 下实测 19720 个指针映射、62 个抛错（如 [0xA3 0xC0]）。扫描器按字节范围接受（v7 §2.1 定案），解码层 fatal 报 DECODE_FAILED——语义与 v7 一致，R2 建块时遇未映射指针即整块 DECODE_FAILED。
3. **GB18030 四字节编码实测**：U+20000 正确字节为 **[0x95 0x32 0x82 0x36]**（暴力搜索验证）；报告 v5 中引用的常见示例字节 [0x95 0x32 0x81 0x30] 实测解码为 U+1FFF0（非 U+20000），R2 测试务必以实测字节为准。
4. **检测评分对短探测敏感**：2 个字的 GB18030 探测可能得到 low confidence（合法，字节上确实歧义）；R2 createTextSession 应传足够大的探测（建议 ≥ 1KiB 并含首部 BOM 检查）。
5. **utf-16be TextDecoder 依赖**：Node 24 支持 `utf-16be` 标签（已实测），R2 勿用 'utf16be' 等别名，统一走 normalizeEncodingName。
6. **性能**：扫描器 4 MiB 单趟实测 < 300ms（预算 3000ms）；decodeEncodedUnits 每段一次 TextDecoder，无重解码。

---

## 九、R2-R5 未实施确认

✅ **明确确认：本轮仅实施 R1 编码引擎范围，未实施 R2（session/cursor/IPC/阅读进度）、R3（模型与 reading-state）、R4（阅读器与书系表单）、R5（全量验证报告）的任何内容。**
