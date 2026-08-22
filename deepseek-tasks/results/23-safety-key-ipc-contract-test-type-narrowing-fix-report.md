# 第23阶段｜安全键 IPC 契约测试类型收窄修复 实施报告

- 日期：2026-08-18
- 修复编号：PLAN-037
- 修复依据：ACCEPT-038（唯一阻断 = 新增安全键测试区段 8 处显式 `(c: any[])`；生产实现与契约已通过，禁止再修改）
- 性质：最小修复轮。只修改 `src/tests/preload-contract.spec.ts` 的新增安全键测试区段与文档；生产 preload、global.d.ts 零修改。
- 结论状态：**不自行宣称通过；等待 Codex 独立复验。** 复验通过前不进入 App.vue 生命周期清理。

---

## 1. 实际修改文件（白名单内共 1 个文件 + 2 个文档）

| 文件 | 状态 | 修改内容 |
|---|---|---|
| `green-resources-manager/src/tests/preload-contract.spec.ts` | 修改 | 安全键测试区段（第 757 行起）8 处 `(c: any[])` 全部替换为只读 `unknown[]` 辅助函数；2 处函数类型断言替换为 `typeof` 收窄守卫；新增区段类型逃逸门禁 SK-G1；顶部新增 `node:fs`/`node:path` import |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 本轮同步（状态写为“第23阶段｜安全键 IPC 契约测试类型收窄修复已实施，等待 Codex 独立复验。”） |
| `deepseek-tasks/results/23-safety-key-ipc-contract-test-type-narrowing-fix-report.md` | 新增 | 本报告 |

零修改：`electron/preload.js`、`public/preload.js`、`src/global.d.ts`（冻结，见 §5）、App.vue、GenericResourceView.vue、UI/页面/路由/主题/桌宠、依赖、其他测试文件。

## 2. 8 处类型逃逸的替换明细（原行号 → 现实现）

原 8 处形式均为 `on.mock.calls.find/filter((c: any[]) => ...)` 或 `invoke.mock.calls.find((c: any[]) => ...)`。替换后统一改为调用两个最小安全辅助函数（位于区段 describe 内部，仅接收 `readonly (readonly unknown[])[]`）：

```ts
type ChannelEntry = readonly unknown[]

function findChannelCall(
  calls: readonly (readonly unknown[])[],
  channel: string
): ChannelEntry | undefined {
  return calls.find((entry) => entry[0] === channel)
}

function filterChannelCalls(
  calls: readonly (readonly unknown[])[],
  channel: string
): readonly (readonly unknown[])[] {
  return calls.filter((entry) => entry[0] === channel)
}

function requireListener(
  entry: ChannelEntry | undefined
): (...args: unknown[]) => void {
  const candidate = entry?.[1]
  if (typeof candidate !== 'function') {
    throw new Error('expected safety-key listener wrapper function')
  }
  return candidate as (...args: unknown[]) => void
}
```

| ACCEPT-038 原行号 | 原代码 | 替换后（现文件行号） |
|---|---|---|
| 772（SK-01） | on.mock.calls.find 内 `(c: any[])` | `findChannelCall(on.mock.calls, SAFETY_KEY_CHANNEL)`（803 行） |
| 790（SK-03） | on.mock.calls.find 内 `(c: any[])` | `findChannelCall(on.mock.calls, SAFETY_KEY_CHANNEL)`（821 行） |
| 803（SK-04） | on.mock.calls.filter 内 `(c: any[])` | `filterChannelCalls(on.mock.calls, SAFETY_KEY_CHANNEL)`（834 行） |
| 814（SK-05） | on.mock.calls.filter 内 `(c: any[])` | `filterChannelCalls(on.mock.calls, SAFETY_KEY_CHANNEL)`（845 行） |
| 844（SK-07） | on.mock.calls.find 内 `(c: any[])` | `findChannelCall(on.mock.calls, SAFETY_KEY_CHANNEL)`（875 行） |
| 862（SK-08） | on.mock.calls.filter 内 `(c: any[])` | `filterChannelCalls(on.mock.calls, SAFETY_KEY_CHANNEL)`（893 行） |
| 884（SK-09） | on.mock.calls.find 内 `(c: any[])` | `findChannelCall(on.mock.calls, SAFETY_KEY_CHANNEL)`（915 行） |
| 916（SK-10） | invoke.mock.calls.find 内 `(c: any[])` | `findChannelCall(invoke.mock.calls, 'set-safety-key')`（947 行） |

另外 2 处相关类型断言一并替换（同属新增安全键区段）：

- 原 845 行 `const fn = call![1] as (...args: unknown[]) => void` → `const fn = requireListener(call)`（876 行，SK-07），调用前经 `typeof candidate !== 'function'` 收窄。
- 原 885 行 `const fn = call![1] as () => void` → `const fn = requireListener(call)`（916 行，SK-09），同上收窄。

## 3. 18 个新增测试零删除、零弱化证明

18 个测试全部保留且断言强度未降低（定向运行 71 例 = 52 历史 + 18 安全键 + 1 新增门禁 SK-G1，全部通过）：

| 覆盖项 | 用例 | 断言强度保持 |
|---|---|---|
| 1. 注册 channel 正确 | SK-01（x2） | `expect(on).toHaveBeenCalledWith(SAFETY_KEY_CHANNEL, expect.any(Function))` 保留；`typeof call?.[1]` 为 function |
| 2. 返回值为函数 | SK-02（x2） | `typeof off === 'function'` 保留 |
| 3. 注册/移除同一引用 | SK-03（x2） | 严格引用相等 `expect(removeListener.mock.calls[0][1]).toBe(fn)` 保留 |
| 4. 两订阅者包装函数不同 | SK-04（x2） | `expect(calls[0][1]).not.toBe(calls[1][1])` 保留 |
| 5. 退订第一个不移除第二个 | SK-05（x2） | `toHaveBeenCalledWith(..., fn1)` / `not.toHaveBeenCalledWith(..., fn2)` 保留 |
| 6. 不调用 removeAllListeners | SK-06（x2） | `removeAllListeners` 0 次、`removeListener` 恰 2 次保留 |
| 7. 回调恰一次且无多余参数 | SK-07（x2） | `cb.mock.calls[0].length === 0`、带参触发不桥接、退订后触发不抛错保留 |
| 8. 同一 callback 重复订阅独立包装 | SK-08（x2） | `fn1 !== fn2`、`off1 !== off2` 保留 |
| 9. off1/off2 分别移除各自函数 | SK-08（x2） | off1 只移除 fn1、off2 只移除 fn2 保留 |
| 10. 两份 preload 行为一致 | SK-09 | `expect(a).toEqual(b)` 及 channel/offType/cbTimes/cbArgCount/sameFn/removeAllCalls 逐项断言保留 |
| 11. setSafetyKey 通道正确 | SK-10 | 两份 preload 均 `invoke('set-safety-key', ...)` 保留 |

测试总数：`preload-contract.spec.ts` **71 例**（>=70 要求）；两个定向文件合计 **82 例**（>=81 要求）；全量 265 files（未新增测试文件）。

## 4. 安全键测试区段类型逃逸扫描结果

新增 SK-G1 局部门禁（区段内第 19 例）：动态拼接 6 个检测模式（any[]、: any、as any、unknown as、@ts-ignore、@ts-nocheck），读取本文件源码并以 `indexOf('安全键 IPC 监听退订契约')` 截取安全键区段（758 行起）后逐一 includes 检查，命中列表必须为空。

- 门禁检测模式全部经 `join(head, tail)` 动态拼接，门禁源码不以字面量形式出现被禁止短语，不会自扫描误报（沿用 PLAN-029 判例）。
- `expect.any(Function)` 为 Vitest API，不属于类型逃逸，保留且不误报。
- 真实独立扫描（rg 六类模式全文件）：区段内（行号 >= 758）命中 **0**；全文件仅 10 处历史命中（第 16/19/62/90/399/426/438/566/579/594 行），全部位于安全键区段之前、属于本轮禁止清理的历史代码（mockElectron 的 parent/a 参数、既有 `as [string, ...any[]]`、既有 `(api as any)` 与既有 mediaGroup 区段 `(c: any[])`），未借机扩大清理。
- 门禁有效性：安全代码不误报（命中列表为空）；若人为在区段注入被禁止模式字面量，动态拼接模式可捕获（正/反例语义成立）。

## 5. 冻结三个生产文件 SHA-256（修复前后一致）

| 文件 | ACCEPT-038 冻结值 | 本轮实测（修复后） | 结果 |
|---|---|---|---|
| `electron/preload.js` | 9038F5C42C8E673C187E30B4D514F5EECBBCBA3657B76762AE19719B000B0841 | 9038F5C42C8E673C187E30B4D514F5EECBBCBA3657B76762AE19719B000B0841 | 一致 |
| `public/preload.js` | 70B89F469D18CA9FD669CF39F505FE1514F849346BBFB2AD5E90A272C0983231 | 70B89F469D18CA9FD669CF39F505FE1514F849346BBFB2AD5E90A272C0983231 | 一致 |
| `src/global.d.ts` | 7E14AAA38469DF7A54B1F2AE482EF4457E58B46882D596AB58EA60BC44B3F181 | 7E14AAA38469DF7A54B1F2AE482EF4457E58B46882D596AB58EA60BC44B3F181 | 一致 |

（修复前基线即上述冻结值；修复轮未触碰这三个文件；两份 preload 的 `node --check` 均 exit 0。）

## 6. 验证结果（真实命令输出）

| 门禁 | 命令 | 结果 |
|---|---|---|
| TypeScript | `npx.cmd tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| 定向契约测试 | `npx.cmd vitest run src/tests/preload-contract.spec.ts src/tests/recommendation-preload-contract.spec.ts` | **2 files / 82 passed / 0 failed**（preload-contract 71/71，recommendation 11/11），exit 0 |
| node --check | `node --check electron/preload.js` | exit 0 |
| node --check | `node --check public/preload.js` | exit 0 |
| 标准全量 | `npm.cmd run test:run` | 265 files / 5105 passed / 4 skipped / **3 failed**（3 个失败均为 recommendation-performance.spec.ts 计时预算：PERF-02 3362ms>3000、PERF-03 8205ms>6000、PERF-12 5万档 3155ms>3000），exit 1 |
| 性能文件隔离复跑 x4 | `npx.cmd vitest run src/tests/recommendation-performance.spec.ts` | 第 1 次 12/14（PERF-03 6611ms、PERF-12 超预算）；第 2 次 12/14（PERF-03 8940ms、PERF-12 超预算）；第 3 次 11/14（PERF-02/03/12 超预算）；第 4 次 12/14（PERF-03 10762ms、PERF-12 超预算）——10 万实体查询稳定 6.6~10.8s（预算 6000ms） |
| Build | `npm.cmd run build` | exit 0；903 modules；built in 11.85s（仅既有 Vite/Sass/chunk 警告） |
| git diff --check | `git -C <root> diff --check` | exit 0（仅既有 LF/CRLF 提示） |
| 区段类型逃逸扫描 | rg 六类模式（区段内） | 0 命中 |

**关于全量 3 failed 的如实说明**：失败全部为 `recommendation-performance.spec.ts` 的计时预算断言（PERF-02/PERF-03/PERF-12），与本轮改动无关——本轮仅修改 `preload-contract.spec.ts`（契约测试），不触碰推荐引擎、数据库或任何生产代码；非 perf 文件 **264/264 全部通过（0 failed）**。环境证据：本轮全量耗时 116.72s（ACCEPT-037/038 验收时为 65.76s，近 2 倍）；Build 11.85s（既往 5~6s）；实测系统可用物理内存仅 1.29GB/16GB，`Client-Win64-Shipping`（Epic 游戏客户端）常驻约 7.4GB。10 万实体推荐查询为内存密集路径，内存压力导致其稳定超出 6000ms 预算。按 ACCEPT-034/035 判例，此类计时项需低负载隔离复跑通过才能判定抖动；当前环境隔离复跑仍未通过，故如实登记为环境负载导致的计时失败，**不自行判定为通过**，交由 Codex 复验时结合环境判定（参考：ACCEPT-034 期间曾记录用户机器运行大型游戏占用 CPU 导致同类计时失败；PLAN-033 记录 PERF-12 曾仅超 1.8ms）。未修改 perf 测试、未降低预算、未跳过任何测试。

## 7. 安全核对结果（改动前后一致）

| 项 | 要求值 | 实测 |
|---|---|---|
| HEAD | 4643cb00e9717c13cdae53de51c5aa62c31c86a2 | 一致（无新提交） |
| remote.origin.pushurl | DISABLED | DISABLED |
| push.default | nothing | nothing |
| SaveData/database.db SHA-256 | 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D | 一致 |
| SaveData/database.db 大小 | 446464 bytes | 一致 |
| SaveData/database.db UTC mtime | 2026-08-12T14:35:13.0684147Z | 一致 |
| Backups 文件数 | 670 | 一致 |
| Backups 总大小 | 65863680 bytes | 一致 |
| Backups 最新文件 | backup-v4-to-v7-2026-08-17T20-23-15.db（UTC 2026-08-17T12:23:15.1894422Z） | 一致 |
| pet-data.json | 不存在 | 不存在（递归 0 个） |
| 桌宠冻结区 | 零修改 | 全部文件 mtime <= 2026-08-14，零改动 |
| 本轮新增 tmp/bak/orig/rej | 无 | 0 个（仅既有 2026-07-13 的 results/02-result.md.bak） |
| 本轮修改面 | 仅白名单测试文件 + 文档 | 实测本轮仅 preload-contract.spec.ts 更新 mtime（+ 本报告与 CURRENT-STATE 文档） |

未执行：commit、push、publish、PR、上传 GitHub、reset、checkout、restore、clean、stash、npm install、npm ci。工作树全部既有未提交修改原样保留。

## 8. 明确声明

1. **生产 preload 与 global.d.ts 零修改**（冻结 SHA-256 一致）；App.vue、GenericResourceView.vue 与全部 UI/页面/路由/主题/桌宠零修改。
2. **未开始「第23阶段｜App 壳层窗口监听稳定引用与对称清理」**。
3. **不自行宣称通过**：本报告仅登记实施事实与验证结果（含环境计时失败如实记录），等待用户提交“验收”后由 Codex 独立复验。

（报告结束。等待 Codex 独立复验。）
