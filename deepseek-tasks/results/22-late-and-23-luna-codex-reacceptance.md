# 第22阶段后半部分与第23阶段 LUNA 工作 Codex 重新验收

- 验收编号：ACCEPT-043
- 日期：2026-08-20
- 结论：**不通过；H2 暂停**

## 重新验收范围

- 第22阶段后半部分：Round 22B TypeScript/死代码收敛、Round 22C1～C9、详情预览、漫画会话与最终资源富集生命周期门禁。
- 第23阶段当前已实施部分：安全键 preload 退订契约与测试类型收窄、App 壳层监听稳定引用与对称清理、核心首页设计、H1 首页工作区外壳与三栏骨架。

## 唯一阻断

H1 新增文件 `green-resources-manager/src/tests/home-workspace-shell.spec.ts` 在第 17 行声明新代码无 `any / as any`，实施报告也作出同样声明，但实际存在：

- 第 41 行：`delete (window as any).electronAPI`
- 第 54 行：`(window as any).electronAPI = api`

这是本轮新测试代码中的明确类型逃逸，且报告与源码自述失实。该问题与测试是否运行通过无关；应使用 `Reflect.deleteProperty(window, 'electronAPI')` 与 Vitest `vi.stubGlobal`/`vi.unstubAllGlobals` 或其他类型安全方式修复，不得新增 `unknown as X`、`@ts-ignore`、`@ts-nocheck` 或宽泛 Window 索引签名。

## 已通过项目

- 19 个 Round 22B 删除目标均不存在；未发现真实生产 import/require 引用。历史诊断文本中的文件名以及 `useGameRunningStore` 与已删除 `useGameRunning` 的名称相似命中不构成生产引用。
- 合并定向回归：16 files / **338 passed / 0 failed**，覆盖 Round 22C1～C9、资源富集生命周期、分页/通知类型修复、安全键契约、App 监听清理和首页 H1。
- TypeScript：0 diagnostics。
- H1 单独定向测试：10/10 通过。
- 最近一次标准全量：267 files / **5133 passed / 4 skipped / 0 failed**。
- Build：903 modules，5.66s，通过。
- 两份 preload `node --check` 通过；`git diff --check` 通过。
- HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；origin.pushurl=DISABLED；push.default=nothing。
- database.db SHA-256/大小/UTC mtime 与基线一致；Backups 670 files / 65863680 bytes；pet-data.json 不存在；桌宠冻结区未变。

## 结论

第22阶段后半部分、以及第23阶段安全键/App 监听部分未发现新的行为或安全阻断；重新验收失败仅由 H1 新增测试中的两处 `as any` 导致。修复并重新验收通过前，不得开始 H2。
