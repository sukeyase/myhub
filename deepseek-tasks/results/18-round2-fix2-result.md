# 第 18 阶段 Round 2 第二次验收修复报告：全零权重警告丢失

- 任务：18-round2-fix2（验收阻塞修复：normalizeRecommendationInput 二次调用非语义幂等）
- 基线：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`
- 日期：2026-08-03

---

## 〇、根因

`electron/ipc/recommendation-handlers.js` 上一轮修复后执行：

1. `normalizeRecommendationInput(rawInput)` → 得到规范化结果 `nres`
2. `service.query(nres)`
3. `service.query` 内再次调用 `normalizeRecommendationInput(nres)`

这对**全零权重输入**不是语义幂等的：

```
原始输入：{ context: { kind: 'home' }, weights: { tag: 0, favorite: 0, activity: 0, freshness: 0 } }

第一次规范化（handler）：
  weights 全 0 → 回退默认值
  warnings = ['weights_all_zero_fallback']

第二次规范化（service.query 收到已规范化对象）：
  输入已是默认权重（非全 0）→ 无回退
  warnings = []

最终 IPC 公开响应丢失 'weights_all_zero_fallback'。
```

---

## 一、修改文件（2 个）

| 文件 | 修改 |
|---|---|
| `electron/ipc/recommendation-handlers.js` | `recommend-query`：C1 前仍调用 `normalizeRecommendationInput(rawInput)` **只做合法性判断**；校验成功后把**原始 rawInput** 交给 `service.query`（不再传规范化结果）；修正"传入规范化结果、幂等"的不准确注释 |
| `src/tests/recommendation-ipc.spec.ts` | 新增 RI-21 真实 IPC 链回归测试（全零权重警告不丢失） |

未修改：`recommendation-service.js`（`normalizeRecommendationInput` 与 `query()` 语义零改动）、
任何 Vue/i18n 文件、package.json/package-lock.json、真实 SaveData。

---

## 二、修复后的执行顺序

```
步骤 1a  validateSenderFrame(event)                       → 非法 → UNAUTHORIZED（0 数据库访问）
步骤 1b  normalizeRecommendationInput(rawInput)          → 只判断合法性
         非法 → INVALID_INPUT（0 dbFactory / 0 prepare / 0 availabilityResolver）
步骤 2    C1 settings 检查（合法输入才打开）               → disabled 提前返回
步骤 3–13 service.query(rawInput)                          ← 原始输入
         service.query 内部用同一 normalizeRecommendationInput 做正式规范化：
         全零权重 → 回退默认 + warnings=['weights_all_zero_fallback']（不丢失）
         两次调用处理的是同一份原始输入 → 语义幂等
步骤 14   C3 settings 二次检查                             → 计算期间关闭 → 丢弃结果
步骤 15   返回公开结果（warnings 原样透传）
```

仍然只有一个校验事实来源（`normalizeRecommendationInput`）；`service.query` 绝不信任调用方
传入的"已规范化对象"，也不允许调用方伪造 warnings。

---

## 三、新增测试（RI-21，真实 IPC 链回归）

输入四项全零权重（`{tag:0, favorite:0, activity:0, freshness:0}`）经 `recommend-query` 通道：

- 返回 `ok: true`
- `data.warnings` 必须包含且仅包含 `['weights_all_zero_fallback']`
- 推荐查询仍正常执行（src 排除自身后有候选，`hits.length > 0`）
- 公开结果 JSON 不含 resolvedPath / _availRp / _availBinding / _tagEntries / sourceTable

recommendation-ipc.spec.ts：20 → **21 用例**。

---

## 四、所有命令真实结果

| 命令 | 结果 |
|---|---|
| recommendation-ipc.spec.ts（含 RI-08～11、19、20、21） | **21 passed (21)** |
| 12 个推荐相关定向测试 | **312 passed (312)** |
| 全量第一轮 | 1 failed（`folder-inline-expand` Vue 挂载 5s 偶发超时——机器负载波动，单独运行 66/66 通过，与本次改动零交集，既往已多次对照实验证明为既有偶发） |
| 全量第二轮 | **Test Files 133 passed (133) \| Tests 2731 passed \| 1 skipped (2732)** |
| 全量第三轮 | **Test Files 133 passed (133) \| Tests 2731 passed \| 1 skipped (2732)** |
| `npm run build` | **✓ built in 4.78s** |
| `npx tsc --noEmit --pretty false` | **35 项诊断，0 新增**（全部为既有文件，无 recommendation 相关错误） |
| `node --check electron/ipc/recommendation-handlers.js` | 通过 |
| `node --check electron/services/recommendation-service.js` | 通过 |
| `git diff --check` | 通过（仅 LF→CRLF 提示，无空白错误） |

确认保持：RI-08～11、RI-19、RI-20 零数据库访问断言全部通过；非法输入仍在 C1 前返回
INVALID_INPUT；C1/C2/C3 独立连接与二次开关检查（settings-toggle 18 用例）全部通过；
临时数据库无 cleanup failed、无 EPERM。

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
  （本轮 3 次全量中 1 次触发；单独运行 66/66 通过；与本次改动零交集）。属既有测试基础设施问题。
- 无其他未解决问题。
