# 第 18 阶段 Round 2 验收修复报告：纯输入验证前置

- 任务：18-round2-fix（验收阻塞修复：IPC 详细输入校验必须在 C1 settings 读取之前）
- 基线：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`
- 日期：2026-08-03

---

## 〇、根因

`electron/ipc/recommendation-handlers.js` 在读取 C1 settings 前只检查 `rawInput` 是否为普通对象；
context、limit、weights、includeTags、anyTags、excludeTags 的详细校验在
`recommendation-service.query()` 内才执行。

Codex 实测复现（注入假数据库）：

```
输入：{ context: { kind: 'home' }, limit: 0 }
结果：返回 INVALID_INPUT，但数据库打开 1 次、settings 查询 1 次
```

违反已批准约束：所有纯输入验证必须在任何数据库、资源表、listVolumes、availabilityResolver
调用之前完成；任何非法输入都必须 0 数据库访问。

---

## 一、修改文件（3 个）

| 文件 | 修改 |
|---|---|
| `electron/services/recommendation-service.js` | 新增并导出 `normalizeRecommendationInput(input)` 单一事实来源纯输入验证；`query()` 改为复用该函数（删除内联复制逻辑） |
| `electron/ipc/recommendation-handlers.js` | `recommend-query` 在 C1 settings 检查前调用 `normalizeRecommendationInput`；失败 → `INVALID_INPUT`（0 数据库访问）；删除重复的 `isPlainObject` 检查；将规范化结果传给 `service.query` |
| `src/tests/recommendation-ipc.spec.ts` | RI-08/09/10/11 增加零数据库访问断言；新增 RI-19（null/undefined/数组/原始值/空对象/缺 context）、RI-20（开关关闭 + 非法输入仍 INVALID_INPUT 且零数据库访问） |

未修改：任何 Vue/i18n 文件、package.json/package-lock.json、Round 1 核心语义、真实 SaveData。

---

## 二、校验执行顺序（修复后实测）

```
步骤 1a  validateSenderFrame(event)                       → 非法 → UNAUTHORIZED（0 数据库访问）
步骤 1b  normalizeRecommendationInput(rawInput)           → 非法 → INVALID_INPUT（0 数据库访问）
         覆盖：null/undefined/数组/原始值/缺少 context
               四种 context 结构/必填字段/pageId 白名单/resourceType 规范身份
               limit 1～50 整数；weights 对象/字段类型/0～1 边界
               includeTags/anyTags/excludeTags 数组/≤10 项/成员字符串
步骤 2    C1 settings 检查（合法输入才允许打开 C1）        → disabled 提前返回
步骤 3–13 service.query(规范化结果)（C2，复用同一验证函数，幂等）
步骤 14   C3 settings 二次检查                            → 计算期间关闭 → 丢弃结果
步骤 15   返回公开结果
```

单一事实来源：`normalizeRecommendationInput` 是纯函数（不打开数据库、不访问文件系统、
不调用 listVolumes/availabilityResolver），IPC 与 service.query 共用，禁止复制第二套校验。

特别验证（RI-20）：开关关闭 + 非法输入 `{context:{kind:'home'},limit:0}` →
**INVALID_INPUT**（不是 disabled），且 dbFactory 打开 0 次、prepare 0 次、resolver 0 次；
对照合法输入 + 开关关闭 → disabled（既有行为不破坏）。

未破坏：C1/C2/C3 独立连接、二次开关检查（ST-10 计算期间关闭丢弃）、错误脱敏
（SQLITE_BUSY→DATABASE_BUSY、未知→DATABASE_ERROR）、TEST_DB_NOT_CONFIGURED 穿透。

---

## 三、测试变更与真实数量

| 测试 | 变更 |
|---|---|
| RI-08（非法 context） | 3 输入 → 5 输入，每个断言 INVALID_INPUT + open 0 增 + prepare 0 增 + resolver 0 增 |
| RI-09（limit 边界） | 5 非法输入每个断言零数据库访问；1/50 合法对照 |
| RI-10（weights 非法） | 4 输入 → 5 输入（含 weights 非对象），每个断言零数据库访问 |
| RI-11（tags 边界） | 2 输入 → 4 输入（含非数组/含 null），每个断言零数据库访问 |
| **RI-19（新增）** | null / undefined / 数组 / 字符串 / 数字 / 布尔 / 空对象 / 缺 context → 全部 INVALID_INPUT + 零数据库访问 |
| **RI-20（新增）** | 开关关闭 + 非法输入 → INVALID_INPUT + 零数据库访问；合法输入对照 → disabled |

recommendation-ipc.spec.ts：18 → **20 用例**。

---

## 四、所有命令真实结果

| 命令 | 结果 |
|---|---|
| 定向（12 个推荐相关 spec，含更新后的 ipc spec） | **311 passed (311)** |
| 全量第一轮 | 1 failed（`folder-inline-expand` Vue 挂载 5s 偶发超时——机器负载波动，单独运行 66/66 通过，与本次改动无关；此前已多次对照实验证明为既有偶发） |
| 全量第二轮 | **Test Files 133 passed (133) \| Tests 2730 passed \| 1 skipped (2731)** |
| 全量第三轮 | **Test Files 133 passed (133) \| Tests 2730 passed \| 1 skipped (2731)** |
| `npm run build` | **✓ built in 4.25s** |
| `npx tsc --noEmit --pretty false` | **35 项诊断，0 新增**（全部为既有文件；无任何 recommendation/global.d.ts 相关错误） |
| `node --check`（8 个 JS） | 全部通过：recommendation-handlers.js、recommendation-service.js、main.js、preload.js、public/preload.js、tag-batch-resolver.js、global-search-service.js、availability-resolver.js |
| `git diff --check` | 通过（仅 LF→CRLF 提示，无空白错误） |
| 临时数据库清理 | 无 `cleanup failed`、无 EPERM |

---

## 五、真实数据库指纹（测试前后只读核对）

| 项 | 期望 | 实测 |
|---|---|---|
| SHA256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 一致 |
| size | 200704 | 一致 |
| LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 一致 |

## 六、Git 安全状态

| 项 | 期望 | 实测 |
|---|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | 一致 |
| origin.pushurl | `DISABLED` | 一致 |
| push.default | `nothing` | 一致 |

未 commit、未 push、未 publish、未创建 PR、未上传 GitHub；
未执行 reset/checkout/restore/stash/clean；全部既有未提交修改保留。

---

## 七、未解决问题

- 全量并行下 `folder-inline-expand.spec.ts`（Vue 挂载 smoke，5s 超时）在本机高负载时偶发超时
  （本轮 3 次全量中 1 次触发；单独运行 66/66 通过；与本次改动零交集，此前已对照实验证明）。
  后续轮次若需绝对稳定可考虑上调该测试超时或降低并行度，属既有测试基础设施问题，非本轮范围。
- 无其他未解决问题。
