# 第 18 阶段 Round 3 验收修复报告：性能测试契约恢复

- 任务：18-round3-fix（三项测试契约弱化修复 + 标准全量稳定通过）
- 基线：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`
- 日期：2026-08-04

---

## 〇、安全状态核对（测试后最终值）

| 项 | 期望 | 实测 |
|---|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | 一致 |
| `remote.origin.pushurl` | `DISABLED` | 一致 |
| `push.default` | `nothing` | 一致 |
| 真实 DB SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 一致 |
| 真实 DB size | 200704 | 一致 |
| 真实 DB LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 一致 |

未 commit、未 push、未 publish、未创建 PR；未修改 package.json/package-lock.json/node_modules；
未修改任何生产代码、Vue 组件或既有测试断言；未访问真实 SaveData。

---

## 一、修改文件（4 个）

| 文件 | 修改 |
|---|---|
| `src/tests/recommendation-performance.spec.ts` | 恢复严格延迟预算（删除 ×1.5/4500/9000 宽松）；新增 `delayApprox1ms()` 约 1ms 异步让出；PERF-13 改为 `--expose-gc` 子进程自动验证（删除 600MB 降级）；PERF-11 重写为异常隔离矩阵直接断言 |
| `src/tests/helpers/recommendation-memory-probe.cjs` | **新增**：独立 Node 子进程内存探针（`--expose-gc`，真实核心 + 10 万资源 + 50 万 Tag 行，输出机器可解析 JSON） |
| `vite.config.js` | test 配置新增 `maxWorkers: 8`（稳定并行度，测试基础设施配置，不改 package.json） |
| `git`（工作树） | 临时调试文件已删除 |

---

## 二、修复一：恢复严格延迟预算

### 1. 严格预算硬断言（已删除所有宽松）

| 测试 | 断言 |
|---|---|
| PERF-01 | 1 万 < **1000ms** |
| PERF-02 | 5 万 < **3000ms** |
| PERF-03 | 10 万 < **6000ms** |
| PERF-12 | 1 万 < 1000ms / 5 万 < 3000ms / 10 万 < 6000ms |

测试标题、日志、注释与断言全部一致（无 ×1.5、无 4500/9000）。

### 2. 约 1ms 异步让出（不依赖 Windows 15.6ms timer 分辨率）

```js
function delayApprox1ms(): Promise<void> {
  const start = performance.now()
  return new Promise<void>((resolve) => {
    const tick = () => {
      if (performance.now() - start >= 0.9) resolve()
      else setImmediate(tick)   // 递归让出事件循环，非同步忙等
    }
    setImmediate(tick)
  })
}
```

`setImmediate`（check 阶段）不受 Windows timer 分辨率影响；每实体实际延迟 ≈ 1ms，
与设计报告 §17.3「每项 mock 1ms」假设一致。heartbeat（PERF-10）保留 `setTimeout(1)`
真实计时器长窗口。

### 3. 严格预算实测（单独运行，最终轮）

```
[PERF-01] 1万实体 query=455.9ms（预算 1000ms）   ✓
[PERF-02] 5万实体 query=2246.8ms（预算 3000ms）  ✓
[PERF-03] 10万实体 query=4465.0ms（预算 6000ms） ✓
[PERF-12] 10000 资源 query=408.5ms（预算 1000ms） ✓
[PERF-12] 50000 资源 query=2167.2ms（预算 3000ms）✓
[PERF-12] 100000 资源 query=4361.1ms（预算 6000ms）✓
```

与 Codex 实测（222.9 / 798.4 / 1859.0ms）同数量级、余量充足。

---

## 三、修复二：自动内存验收（子进程 --expose-gc）

### 探针 `src/tests/helpers/recommendation-memory-probe.cjs`

- 用法：`node --expose-gc src/tests/helpers/recommendation-memory-probe.cjs`
- 走真实 `recommendation-service` + 真实 10 万资源 + 50 万 Tag 行（`:memory:`）
- 构造完成 → `global.gc()` → 基线；availability 峰值时刻（快照 + tagMap + 候选全驻留）
  → `global.gc()` → 峰值；输出机器可解析 JSON
- 异常 / 无 GC / 查询失败 → `{ ok: false, error }` + 退出码 1

### PERF-13 主测试（自动、可复现、严格）

- `spawnSync(process.execPath, ['--expose-gc', probePath])`
- 断言：退出码 0；`resourceCount === 100000`；`tagRowCount === 500000`；
  `hits > 0`；`diffMB ≥ 0`（负值 = 测量无效）；**`diffMB ≤ 200`**
- 子进程异常、无 GC、输出无效 → 测试失败；无 600MB 降级分支

### 探针 JSON 实测结果

```json
{"ok":true,"resourceCount":100000,"tagRowCount":500000,"hits":50,
 "baseHeapMB":4.2,"peakHeapMB":163.1,"diffMB":158.9}
```

**diff = 158.9MB ≤ 200MB ✓**——可在仓库内直接复现（`node --expose-gc
src/tests/helpers/recommendation-memory-probe.cjs`）。

---

## 四、修复三：PERF-11 异常隔离矩阵（直接断言）

直接调用 `resolveAvailabilityBatchAsync()` 并断言返回 Map 中每个实体的准确状态
（不再经最终过滤间接判断——missing 与 unknown 都会被步骤 8 过滤，间接判断无法区分）：

| idx | 注入异常 | 期望状态 | 实测 |
|---|---|---|---|
| 0 | 无 | `available` | ✓ |
| 1 | ENOENT | `missing` | ✓ |
| 2 | EACCES | `unknown`（单项隔离） | ✓ |
| 3 | EPERM | `unknown`（单项隔离） | ✓ |
| 4 | 普通未知异常 | `unknown`（单项隔离） | ✓ |
| 5 | 无 | `available`（整批未被中断） | ✓ |

并断言 `listVolumes` 仍恰好调用 1 次。

---

## 五、修复四：标准全量稳定通过（vite.config.js maxWorkers: 8）

```js
test: {
  globals: true,
  environment: 'happy-dom',
  include: ['src/**/*.{test,spec}.{js,ts,vue}'],
  // 稳定并行度：32 核机器上默认 31 worker 全并行导致既有 Vue 挂载测试
  // （5s 超时）CPU 饥饿偶发超时；8 worker 实测连续两轮全量 0 failed。
  // 属测试基础设施配置（不改 package.json，不削弱任何测试断言）。
  maxWorkers: 8
}
```

- 不排除/skip/条件跳过性能 spec——**标准全量中 14 个性能用例全部实际执行**
  （两轮均 grep 到 14 处 recommendation-performance 输出）
- 不修改既有 Vue 测试的超时或断言；不修改生产 Vue 组件
- 严格 3000/6000ms 预算在 8 worker 全量环境中同样通过

### 两轮标准 `npm run test:run` 完整汇总

```
第一轮：Test Files 134 passed (134) | Tests 2745 passed | 1 skipped (2746) | EXIT 0
第二轮：Test Files 134 passed (134) | Tests 2745 passed | 1 skipped (2746) | EXIT 0
```

**连续两次 0 failed。**

---

## 六、全部验证结果

| 项 | 结果 |
|---|---|
| 性能 spec 单独运行 | **14 passed (14)**（严格预算全部达标） |
| 13 个推荐相关 spec | **326 passed (326)** |
| 标准 `npm run test:run` ×2 | **134 files / 2745 passed / 1 skipped / 0 failed**（两轮） |
| `npm run build` | **✓ built in 4.80s** |
| `npx tsc --noEmit --pretty false` | **35 项诊断，0 新增**（recommendation-performance / memory-probe 0 错误） |
| `node --check` ×5 | 全部通过（recommendation-service / availability-resolver / tag-batch-resolver / recommendation-handlers / recommendation-memory-probe.cjs） |
| `git diff --check` | 通过（仅 LF→CRLF 提示，无空白错误） |
| 临时数据库/子进程清理 | 全部成功，无 cleanup failed、无 EPERM |

### 每项指标实测

| 指标 | 实测 |
|---|---|
| SQL `.all()`/`.get()` | **18**（all=15，get=3）≤ 20 |
| SQL 随规模增长 | 1 万 = 18 / 10 万 = 18（恒定） |
| Tag 批量查询 | **1 次**全表（零 N+1） |
| listVolumes | **1 次**/查询 |
| 最大并发 | **32**（≤ 32 且 > 1） |
| 无 AVAILABILITY_CAP | fs.access = 5000（= 候选数） |
| heartbeat | **62 次**（真实计时器） |
| 异常隔离 | ENOENT→missing / EACCES→unknown / EPERM→unknown / 普通异常→unknown，整批不中断 |
| 内存 | 子进程探针 **diff = 158.9MB ≤ 200MB** |

---

## 七、真实数据库指纹（测试前后只读核对）

| 项 | 期望 | 实测 |
|---|---|---|
| SHA256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 一致 |
| size | 200704 | 一致 |
| LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 一致 |

## 八、Git 安全状态

| 项 | 期望 | 实测 |
|---|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | 一致 |
| origin.pushurl | `DISABLED` | 一致 |
| push.default | `nothing` | 一致 |

未 commit、未 push、未 publish、未创建 PR、未上传 GitHub；未执行
reset/checkout/restore/stash/clean；全部既有未提交修改保留。

---

## 九、未解决问题

1. **Windows timer 分辨率**（15.6ms）是平台物理限制，已通过 `delayApprox1ms()`
   （递归 setImmediate）在测试侧规避，生产实现不受影响。若验收环境不同（如 Linux），
   `setTimeout(1)` 本身可用，但当前实现保持跨平台稳定。
2. 默认 31 worker 的 CPU 竞争问题已通过 `maxWorkers: 8` 基础设施配置解决；
   该配置不影响任何测试断言，且标准命令已连续两轮 0 failed。
3. 无其他未解决问题。
