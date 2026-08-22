# 第 18 阶段 Round 3 最终验收整改报告：稳定并行度 4 worker

- 任务：18-round3-fix2（最后一项整改：`vite.config.js` maxWorkers 8 → 4）
- 基线：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`
- 日期：2026-08-04

---

## 〇、整改内容

**唯一修改文件：`vite.config.js`**

```js
test: {
  globals: true,
  environment: 'happy-dom',
  include: ['src/**/*.{test,spec}.{js,ts,vue}'],
  // 稳定并行度：Codex 验收机实测，4 worker 可让严格性能测试（1万/5万/10万
  // 1000/3000/6000ms 预算）与既有 Vue 挂载测试（5s 超时）稳定共存——
  // 8 worker 下 PERF-03（10万）偶发超 6000ms 预算，4 worker 全量 0 failed。
  // 属测试基础设施配置（不改 package.json，不削弱任何测试断言）。
  maxWorkers: 4
}
```

**未修改（明确）**：
- `recommendation-performance.spec.ts`（性能阈值 1000/3000/6000ms 保持严格）
- `recommendation-memory-probe.cjs`
- 任何既有测试超时或断言
- 任何生产代码
- `package.json` / `package-lock.json`
- 未排除/skip/条件跳过性能测试；未用命令行参数代替配置修复；未隐藏 performance spec

---

## 一、验证结果

### 1. 性能 spec 单独运行（4 worker 配置生效）

```
Test Files  1 passed (1)
     Tests  14 passed (14)
```

| 用例 | 实测 | 严格预算 | 结果 |
|---|---|---|---|
| PERF-01 1万 | **449.3ms** | < 1000ms | ✓ |
| PERF-02 5万 | **2239.8ms** | < 3000ms | ✓ |
| PERF-03 10万 | **4877.0ms** | < 6000ms | ✓ |
| PERF-12 1万/5万/10万 | 467.4 / 2358.8 / 4705.3ms | 1000/3000/6000ms | ✓ |
| PERF-04 SQL 总计 | **18**（all=15 get=3） | ≤ 20 | ✓ |
| PERF-05 SQL 恒定 | 1万=18 / 10万=18 | 恒定 | ✓ |
| PERF-06 Tag 批量 | **1 次**全表 | 零 N+1 | ✓ |
| PERF-07 listVolumes | **1 次** | 1 | ✓ |
| PERF-08 最大并发 | **32** | ≤ 32 | ✓ |
| PERF-09 无 CAP | fs.access=5000 | = 候选数 | ✓ |
| PERF-10 heartbeat | **62 次** | > 0 | ✓ |
| PERF-11 异常矩阵 | ENOENT→missing / EACCES→unknown / EPERM→unknown / 普通→unknown | 隔离 | ✓ |
| PERF-13 内存 | 子进程 diff=**158.9MB** | ≤ 200MB | ✓ |
| PERF-14 资源释放 | 全部释放 | — | ✓ |

### 2. 两轮标准 `npm run test:run`（无任何额外参数）

```
第一轮：EXIT 0 | Test Files 134 passed (134) | Tests 2745 passed | 1 skipped (2746)
第二轮：EXIT 0 | Test Files 134 passed (134) | Tests 2745 passed | 1 skipped (2746)
```

- 两轮均未带 `--maxWorkers` 等额外参数，实际读取 vite.config.js 的 4 worker 配置
- 均执行 **134 个测试文件**、**全部 14 个性能用例**（两轮日志均 grep 到 14 处 recommendation-performance 输出）
- **2745 passed、1 skipped、0 failed**

### 3. Build / tsc / node --check / git diff --check

| 项 | 结果 |
|---|---|
| `npm run build` | **✓ built in 4.68s** |
| `npx tsc --noEmit --pretty false` | **35 项诊断，0 新增**（无 recommendation 相关错误） |
| `node --check` ×5 | 全部通过（recommendation-service / availability-resolver / tag-batch-resolver / recommendation-handlers / recommendation-memory-probe.cjs） |
| `git diff --check` | 通过（仅 LF→CRLF 提示，无空白错误） |

### 4. 真实数据库指纹（测试前后只读核对）

| 项 | 期望 | 实测 |
|---|---|---|
| SHA256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 一致 |
| size | 200704 | 一致 |
| LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 一致 |

### 5. Git 安全状态

| 项 | 期望 | 实测 |
|---|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | 一致 |
| origin.pushurl | `DISABLED` | 一致 |
| push.default | `nothing` | 一致 |

未 commit、未 push、未 publish、未创建 PR、未上传 GitHub；未执行 reset/checkout/restore/stash/clean；全部既有未提交修改保留；未新增依赖。

---

## 一、结论

唯一整改（maxWorkers 8 → 4）已完成并验证：标准 `npm run test:run` 连续两轮
**134 files / 2745 passed / 1 skipped / 0 failed**，严格性能预算全部达标，
全部 14 个性能用例实际执行。等待 Codex 最终验收。
