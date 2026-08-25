# 第23阶段｜分类层级必填类型契约与测试数据库连接泄漏修复 Codex 独立验收

- 验收编号：ACCEPT-109
- 日期：2026-08-26
- 结论：**通过**
- 验收对象：`23-category-hierarchy-required-type-test-db-leak-rework-report.md`、ACCEPT-108 返工后的实际代码与完整工作树差异

## 1. 结论

ACCEPT-108 的三项阻断均已按生产契约关闭：`CategoryRecord.parentId` 已恢复为必填 `string | null`；两处宽树测试数据库连接均在 `finally` 中关闭，并由测试自身的临时目录删除断言和单文件残留集合门禁持续约束；本轮新增 i18n 层级错误码断言不再使用类型逃逸。迁移 008、分类仓储层级行为、IPC 广播、四语言错误键及既有 UI 能力均保持。

Round 23C 批 1「分类父子层级数据契约与迁移008仓储落地」至此整体完成，准许进入下一唯一小阶段「第23阶段｜分类中心工作区外壳与数据加载状态收口」。

## 2. 阻断关闭证据

### 2.1 必填类型契约

- `src/types/category.ts` 的 `CategoryRecord.parentId` 为 `parentId: string | null`，不是可选字段。
- `CategoryCreateInput.parentId` 与 `CategoryUpdateInput.parentId` 继续保持可选，正确表达“创建缺省为根、更新省略为不改、显式 null 为移根”的输入语义。
- 10 个直接构造 `CategoryRecord` 的测试夹具均补入真实 `parentId` 值；未以 `any`、`Partial<CategoryRecord>`、双重断言或 tsconfig 放宽绕过。

### 2.2 数据库连接与临时目录

- `category-repository.spec.ts` 两处原泄漏查询现均保存连接，并以 `try/finally` 调用 `.close()`。
- 每测试清理后断言自己拥有的临时目录已删除；单文件运行时比较系统 TEMP 中 `grm-test-*` 前后集合，不把并行 worker 的目录误归因于本 spec。
- Codex 连续两次独立运行 `category-repository.spec.ts`：每次 62/62 通过，`grm-test-*` 均为 0→0。
- 最终标准全量测试前后同为 0→0；验收结束时仍为 0。

### 2.3 类型逃逸

- 新增层级错误码集合使用 `as const` 推导联合类型，并以 `Record<HierarchyErrorCode, string>` / `satisfies` 约束四语言字典。
- 对新增行扫描 `as any`、`as unknown`、`unknown as`、`@ts-ignore`、`@ts-nocheck` 无命中。
- 未新增虚假接口，未修改 tsconfig。

## 3. 独立验证结果

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- JS 语法：`category-repository.js`、`migrations/index.js`、`008-category-parent-hierarchy.js` 的 `node --check` 全部通过。
- 仓储泄漏定向：`category-repository.spec.ts` 连续两轮均 62 passed，临时目录均 0→0。
- 返工 14 文件组合定向：两轮均仅未修改生产行为的 `r5-navigation.spec.ts` 在并行竞争下触发 5 秒超时，其余断言通过；该文件隔离复跑 13/13 通过，关键用例约 3.78 秒。其本轮差异只有夹具补 `parentId: null`。
- 第一次标准全量：289 files passed，5861 passed / 4 skipped / 2 failed；两项失败仅为未修改的 `recommendation-performance.spec.ts` PERF-03/PERF-12 墙钟预算波动。
- 性能隔离：第一次 13/14（PERF-03 内部 6189ms > 6000ms），第二次 14/14；没有修改性能实现、预算、timeout 或 Vitest 配置。
- 最终标准全量：**290 files / 5863 passed / 4 skipped / 0 failed**，exit 0；`grm-test-*` 0→0。
- Build：`npm run build` 通过，989 modules，5.89s。
- UI Emoji 门禁：`node scripts/check-ui-emoji.js` 通过。
- 差异格式：`git diff --check` 通过。

上述定向/性能抖动的原始失败没有被隐藏；最终标准全量门禁已真实闭合。

## 4. 范围与安全

- 实际生产修改仍限定在批 1：migration 008、迁移注册、分类仓储、类型与四语言错误键；返工仅修改类型和测试夹具/泄漏断言，没有进入批 2 UI。
- `src/App.vue`、`src/components/GenericResourceView.vue`、preload、主题、桌宠及后续页面均未修改。
- `src/fun-ui` 是验收前既有脏子模块，保持原样且不得进入备份提交。
- 验收前 HEAD：`110debbeac686d1ea121b9b6f93fa795f71f268b`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `database.db`：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`；446464 bytes；UTC mtime `2026-08-23T08:43:58.4133014Z`，与权威基线完全一致。
- 主 `Backups`：670 files / 65863680 bytes；`pet-data.json` 不存在；验收未触碰真实 SaveData。
- 未发现新增调试探针、测试数据库残留或桌宠冻结区改动。

## 5. 下一唯一任务

**第23阶段｜分类中心工作区外壳与数据加载状态收口**

只实施 Round 23C v4 设计报告 §15 批 2：三栏工作区薄壳、右栏稳定引导态、工具行槽位、未知计数纪律、加载/错误/全空状态机及首页分类变更订阅。不得提前进入收藏馆卡片与更多菜单、范围搜索、父级选择、中央树、右栏分类上下文、拖拽排序或整体验收。
