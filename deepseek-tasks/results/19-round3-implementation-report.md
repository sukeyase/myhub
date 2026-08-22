# 第 19 阶段 Round 3 实施报告（修订版 v6 最终）

> **日期**: 2026-08-05
> **依据**: `19-design-report.md`（v11 最终版，§14-§15）
> **基线**: HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`，origin.pushurl DISABLED，push.default nothing。

---

## 1. 文件清单

### 新增文件（8）

| # | 文件 | 说明 |
|---|------|------|
| 1 | `src/types/recommendationFeedback.ts` | FeedbackStore / LoadResult / MutationResult 类型 |
| 2 | `src/composables/recommendationFeedbackService.ts` | localStorage 反馈服务（dismiss/reduceTag/clear/loadStore） |
| 3 | `src/composables/recommendationFeedbackOwner.ts` | 反馈所有者共享 helper（HomeView/GRV/测试共用） |
| 4 | `src/utils/rebindStorageHandler.ts` | rebind 持久化链生产 helper（App.vue 与测试共用） |
| 5 | `src/tests/recommendation-ui/recommendationFeedbackService.spec.ts` | 13 tests |
| 6 | `src/tests/recommendation-ui/recommendation-action-guard.spec.ts` | 18 tests |
| 7 | `src/tests/recommendation-ui/recommendation-backend-input-extension.spec.ts` | 34 tests |
| 8 | `src/tests/recommendation-ui/RecommendationSection.spec.ts`（确认框追加） | 12 tests |

### 修改文件（9）

| # | 文件 | 变更 |
|---|------|------|
| 1 | `src/types/recommendation.ts` | excludeEntityKeys / tagPenalties 扩展 |
| 2 | `electron/services/recommendation-service.js` | penalty 公式（rawInter/adjustedInter，分母 rawUnion 不变） |
| 3 | `electron/ipc/recommendation-handlers.js` | validator（null→INVALID_INPUT；undefined→未提供）DB 前 fail-closed |
| 4 | `src/components/recommendation/RecommendationSection.vue` | 清除确认框（common.cancel/confirm i18n） |
| 5 | `src/pages/HomeView.vue` | 反馈 handler → 共享 owner helper + 失败 toast |
| 6 | `src/components/GenericResourceView.vue` | clear-feedback 显式来源（folder×2/detail×1） |
| 7 | `src/composables/useRecommendations.ts` | feedback → query payload；loadStore 失败 → 一次真实 toast |
| 8 | `src/App.vue` | onRebindRequested 改用 handleRebindRequested 生产 helper |
| 9 | `src/tests/recommendation-scoring.spec.ts` | penalty 纯函数 9 + 集成 17（精确 weightedScore 期望） |

---

## 2. 核心实现

### Penalty 公式（设计报告 v11 §15.5）
- Context: `adjustedIntersection = Σ max(0.01, 1-penalty)`，分母 `rawUnion = Tc.size + Ta.size - rawIntersection`
- Home: `Σ weight(tag) × max(0.01, 1-penalty) / UTotal`（denominator 不变）

### 精确分数集成断言（独立表达，非 toBeLessThan）
- **FCP-1**：文件夹折叠 `baseScore = 0.4×ownTagScore + 0.6×memberAvg`，ownFresh=0.5（无 createdAt），finalScore = clamp01(baseScore − 0.05×share)，share=1 → toBeCloseTo(10)
- **MGP-1**：media group `baseScore = weightedScore(tagSim(union), fav, act, freshG)` → clamp01 后 toBeCloseTo(10)；成员折叠抑制
- **ACT-1**：候选自身 activity（act=1/3）+ favorite + fresh → penalty 前后各自 weightedScore 精确断言；证明 activity 分量不变

### 真实 deferred Promise 晚到（参数化 resolve/reject 分支）
- op1 进入 NEEDS_DRIVE → resolveFound → a1 调用一次（deferred pending）
- cancel op1 释放 → op2 启动
- op1 旧 deferred resolve/reject 晚到 → op2 保持 pending（未 finish/cleanup）
- 完成 op2 → a2 恰一次

### 真实 rebind 持久化链
- handleRebindRequested：selectPath → rebindStorage（含 expectedOldBinding）→ 成功才 resolveRebind；失败/冲突 → CANCELLED + action 0 次

### null 契约
- tagPenalties/excludeEntityKeys `null` → INVALID_INPUT（acquireDb 前拒绝）；`undefined` → 未提供

---

## 3. 验证结果（真实命令与 Vitest 数字）

| 命令 | 结果 |
|------|------|
| `npm run test:run` | **149 文件 / 2997 通过 / 1 跳过 / 0 失败**（退出码 0） |
| `npm run build` | ✓ built in 4.30s（退出码 0） |
| `npx tsc --noEmit --pretty false` | **总错误 35（全历史）/ 本轮新增 0** |
| `node --check electron/services/recommendation-service.js` | 退出码 0 |
| `node --check electron/ipc/recommendation-handlers.js` | 退出码 0 |
| `git diff --check` | 退出码 0 |
| `git rev-parse HEAD` | 4643cb00e9717c13cdae53de51c5aa62c31c86a2 |
| `git config --get remote.origin.pushurl` | DISABLED |
| `git config --get push.default` | nothing |

### 每文件测试数（Vitest 最终输出）与本轮新增
| 测试文件 | 测试数 | 本轮新增 |
|----------|--------|----------|
| recommendationFeedbackService.spec.ts | 13 | 0 |
| recommendation-action-guard.spec.ts | 18 | +2（deferred 参数化 resolve/reject） |
| recommendation-backend-input-extension.spec.ts | 34 | 0 |
| RecommendationSection.spec.ts | 12 | 0 |
| recommendation-scoring.spec.ts | 66 | +2（ACT-1；FCP-1 精确化） |
| 其余（全部既有） | 2854 | 0 |
| **合计** | **2997 passed + 1 skipped** | **+4** |

### tsc 明细
- 35 个历史错误全部位于未修改文件
- 本轮新增错误 0（grep 无匹配）

---

## 4. 数据库与文件系统

| 指标 | 实施前后 | 一致 |
|------|----------|------|
| database.db SHA-256 | `7E0D9180…DAAA` | ✅ |
| database.db size | 200704 | ✅ |
| database.db mtime | 2026-07-27 09:25:41 | ✅ |
| 全部 SaveData 文件 mtime | 零变化 | ✅ |

## 5. 声明

- **未实施下一阶段**；未修改 CategoryResourceView.vue
- 未安装/更新依赖；未修改 package.json / package-lock.json / vite.config.js
- 未执行任何 Git 写操作
- 测试仅使用 :memory: 数据库 / localStorage mock / mock IPC

---

**下一动作**: 等待 Codex 验收。
