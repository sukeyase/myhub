# 第 17 阶段 Round 2 实施报告（最终整改版）

- **依据**：`17-design-report.md` (v4)
- **日期**：2026-08-03
- **状态**：三项缺陷修复 + 写删路径测试补齐 + 精确回归测试完成，等待 Codex 验收
- **基线**：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；pushurl `DISABLED`；push.default `nothing`

---

## 一、本轮实际修改文件（7 个）

| 文件 | 修改类型 | 内容 |
|------|---------|------|
| `electron/services/global-search-service.js` | 生产代码 | 问题一（媒体组 `_tagEntries` 参与 Facet）、问题二（resourceTypes 对媒体组 eligibleMembers 过滤）、问题三（Facet tagDisplay S→B 查找） |
| `electron/database/sqlite.js` | 生产代码 | `getDatabasePath()` 增加 `TEST_DB_NOT_CONFIGURED` fail-closed 守卫 |
| `electron/database/resource-folder-repository.js` | 生产代码 | `_deleteFolderPurgeTx` 文件夹 Tag 清理从 `folders` 数组取 `resourceType` 改为读取真实行（修复真实缺陷，见 §二.4） |
| `src/tests/tag-index-write-path.spec.ts` | 测试 | 7 → 16 项，覆盖全部真实公开写删路径 |
| `src/tests/global-search-facet.spec.ts` | 测试 | 6 → 11 项（FC-08~12） |
| `src/tests/global-search-category-media-group.spec.ts` | 测试 | 7 → 10 项（CG-08~10） |
| `src/tests/global-search-contract-complete.spec.ts` | 测试 | 9 → 11 项（CC-10~11） |

---

## 二、每个缺陷的根因与修复方式

### 2.1 问题一：媒体组没有参与 Tag Facet

**根因**：`collectMediaGroups()` 返回的媒体组对象缺少 `_tagEntries`，而 `computeFacets()` 只从每个实体的 `_tagEntries` 聚合——媒体组 tags 显示在结果中却完全不参与 includeCount/excludeCount/anyCount。

**修复**（`collectMediaGroups`）：
- 为媒体组内部构造 `_tagEntries`（`groupEntries`），按 `tagCanonical` 去重（`seenCanon`），同一媒体组同一 canonical Tag 只计一次。
- `tagDisplay` 直接复用 `resolveTagEntries()` 从 `resource_tags` 读出的用户显示值（权威）。
- 媒体组 Tag 并集参与 includeCount/excludeCount/anyCount（`computeFacets` 从 `_tagEntries` 统一聚合，媒体组与其他实体同路径）。
- `_tagEntries` 为内部计算字段；`stripInternal()` 已在返回公开结果前删除它（既有逻辑，回归测试 FC-12 锁定）。
- 不泄漏其他内部字段（`_availRp`/`_availBinding`/`sourceTable` 照旧删除）。

### 2.2 问题二：resourceTypes 对媒体组的过滤不完整

**根因**：旧逻辑先生成全部 `validMembers`，仅用 `validMembers.some()` 判断"至少有一个成员命中 resourceTypes"，随后的 Tag 匹配（`passTags(allTags,...)`）、成员 keyword 匹配、`matchedMembers` 仍使用全部 validMembers——被 resourceTypes 排除的成员（如 singleImage 携带 Tag B）能单独促成整个媒体组命中。

**修复**（`collectMediaGroups` 重构）：
- 明确区分 `allValidMembers`（组内所有经过真实身份验证的有效成员）与 `eligibleMembers`（满足当前 resourceTypes 的成员）。
- 未指定 resourceTypes 时 `eligibleMembers = allValidMembers`；指定时 `eligibleMembers` 只含 canonical identity 命中的成员；`eligibleMembers` 为空时不返回媒体组。
- Tag 条件、成员 keyword 匹配、`matchedMembers`、`matchedMemberCount` 全部基于 `eligibleMembers`；被 resourceTypes 排除的成员不能单独促成命中。
- `matchedMemberCount` 与 `matchedMembers` 语义一致（同一 eligible 循环生成）。
- 展示集合与搜索匹配集合明确分离：公开 `memberCount`（全组 validMembers 数）与 `tags`（全成员显示并集）按"全组展示"契约；`_tagEntries`/`matchedMembers` 按搜索匹配集合（eligible）计算，不混用。
- 折叠保持正确：返回媒体组时组内全部有效成员加入 `groupedResIds`，不得作为独立结果重复出现；伪造/孤儿/身份不匹配成员不进 `allValidMembers`，也不被折叠（CG-09 锁定）。
- 成员身份验证照旧：`media_group_members` 声明的 resourceType 不可信，必须读取真实资源行并验证 `canonicalResourceIdentity(jsonData.resourceType)`、声明身份、实际表名三者一致（audio/audioFolder 共表按真实 canonical identity 隔离）。

### 2.3 问题三：Facet tagDisplay 没有从 B 集合查找

**根因**：`computeFacets()` 只从 `allEntities`（S 集合）查找 tagDisplay。当某 Tag 只存在于 anyTags 扩展集合 B 时，Facet 得到 canonical 与计数，但 tagDisplay 退回 tagCanonical，丢失用户原始大小写/Unicode 显示形式。

**修复**（`computeFacets`）：
- 新增 `findTagDisplay(entities, tc)` helper。
- 查找顺序：S → B（`broadenSet`）→ tagCanonical 回退。
- 覆盖大小写（FC-10：RPG/rpg）与 Unicode 全角（FC-11：ＲＰＧ）显示值。
- 不重新从 jsonData.tags 读取显示值；`resource_tags` 存在时以索引为权威（`_tagEntries` 全部经 `resolveTagEntries` 解析）。

### 2.4 附带发现并修复的真实生产缺陷：purge-records 永不清理文件夹 Tag

新增测试 TW-13 立即暴露：`_deleteFolderPurgeTx` 的文件夹 Tag 清理循环从 `_collectSubtreeTx` 返回的 `folders` 数组读取 `f.resourceType`，但该数组只含 `{id, parentFolderId}`——`canonicalResourceIdentity(undefined)` 恒为 null，文件夹 Tag 从未被清理（资源 Tag 正常清理）。

**修复**：循环内从 `resource_folders` 行读取真实 `resourceType` 后再清理。`computeSnapshotFingerprint` 只依赖 `f.id`/`f.parentFolderId`，不受影响；修改前后指纹行为不变。

---

## 三、新增测试名称与数量

### 3.1 tag-index-write-path.spec.ts（7 → 16，+9）

| 编号 | 名称 | 覆盖要求 |
|------|------|---------|
| TW-08 | savePageResources batch save syncs tags | req 5 批量保存同步 Tag |
| TW-09 | createFolder syncs tags | req 6 文件夹 createFolder 同步 Tag |
| TW-10 | updateFolder updates and clears tags | req 7 更新/清空 Tag |
| TW-11 | deleteResourceFromTable cleans resource_tags | req 8 普通资源删除清理 |
| TW-12 | deleteFolder promote cleans deleted folder tags, keeps promoted children tags | req 9 被删文件夹清理 + 被提升子项保留 |
| TW-13 | deleteFolder purge-records cleans all deleted folders and resources tags | req 10 全部清理（暴露 §二.4 生产缺陷） |
| TW-14 | legacy DB without resource_tags keeps save/delete working | req 13 旧库兼容 |
| TW-15 | transaction failure rolls back entity data and tag index together | req 14 事务双回滚 |
| TW-16 | fail-closed — missing test DB injection never touches real SaveData | req 17 fail-closed |

保留既有 TW-01~07 覆盖 req 1（新增同步）、req 2（更新替换）、req 3（清空）、req 4（inner payload.tags 权威）、req 11（audio/audioFolder 共表隔离）、req 12（非字符串跳过）、createResourceRowTx。全部经公开真实写删路径（saveResourceToTable/savePageResources/createFolder/updateFolder/deleteResourceFromTable/deleteFolder），不直接调用 syncEntityTagsTx/deleteEntityTagsTx 代替；全部使用独立临时目录数据库，结束关闭连接并清理临时目录。

### 3.2 global-search-category-media-group.spec.ts（7 → 10，+3）

- **CG-08**：媒体组 resourceTypes + Tag 组合（video 成员 Tag=A、singleImage 成员 Tag=B）——`resourceTypes=['video'], anyTags=['B']` 不得命中；`['video'], anyTags=['A']` 命中且 matchedMembers 只含 video 成员、matchedMemberCount=1、memberCount=2（展示/匹配分离）；`['singleImage'], anyTags=['B']` 命中；未指定 resourceTypes 时 A 或 B 均可命中。
- **CG-09**：伪造成员（声明 video、真实行 audio）不得促成命中、不得进入 matchedMembers、不被折叠（空查询下作为独立资源仍可搜索）。
- **CG-10**：伪造成员 Tag 不进入媒体组 `_tagEntries`（直接断言组内 canonical 集合）。

### 3.3 global-search-facet.spec.ts（6 → 11，+5）

- **FC-08**：媒体组成员 Tag 并集真实进入 Facet；同组两成员相同 canonical 只计一次（2 不是 3）；includeCount/excludeCount/anyCount 符合设计公式。
- **FC-09**：媒体组 anyCount 使用 B 扩展（A 非空时 `|S|+inB-inS`，媒体组只出现在 B 中）。
- **FC-10**：B-only tag 保留数据库大小写显示值（RPG），不退化为 canonical。
- **FC-11**：B-only tag 保留 Unicode 全角显示值（ＲＰＧ）。
- **FC-12**：stripInternal 后公开 hits 无 `_tagEntries`。

### 3.4 global-search-contract-complete.spec.ts（9 → 11，+2）

- **CC-10**：resource_tags 权威——文件夹 0 行视为无 Tag，不得回退 jsonData.tags。
- **CC-11**：resource_tags 权威——媒体组成员 0 行视为无 Tag，组不因该 tag 命中，空查询下组 tags 为空。

**本轮新增测试合计：9 + 3 + 5 + 2 = 19 个。**

---

## 四、定向测试真实结果

```
npx vitest run \
  src/tests/global-search-service.spec.ts \
  src/tests/global-search-facet.spec.ts \
  src/tests/global-search-category-media-group.spec.ts \
  src/tests/global-search-contract-complete.spec.ts \
  src/tests/global-search-public-pipeline.spec.ts \
  src/tests/global-search-availability.spec.ts \
  src/tests/global-search-db-safety.spec.ts \
  src/tests/tag-index-write-path.spec.ts

Test Files  8 passed (8)
     Tests  90 passed (90)
```

（含资源文件夹删除回归：`resource-folder-tree-delete.spec.ts` 由全量测试一并覆盖并通过。）

---

## 五、全量测试真实结果

```
Test Files  113 passed (113)
     Tests  2330 passed | 1 skipped (2331)
```

基线 2311 → 2330，**新增 19 个测试，0 失败**，测试数不低于基线。

---

## 六、构建真实结果

```
✓ built in 6.51s
```

---

## 七、TypeScript 真实结果

```
npx tsc --noEmit --pretty false
→ exit code 2，共 35 项诊断（与基线完全一致）
```

- **历史错误 35 项**：全部位于 `src/composables/*` 与 `src/utils/NotificationService.ts`（第 22 阶段前禁止修复的既有诊断）。
- **本轮新增错误 0 项**：本轮修改的 4 个测试文件（.spec.ts）与 3 个 electron JS 文件均无 TypeScript 错误。

---

## 八、JS 语法检查真实结果

```
node --check electron/services/global-search-service.js        → OK
node --check electron/database/sqlite.js                        → OK
node --check electron/database/resource-folder-repository.js    → OK
```

---

## 九、Git 验证真实结果

```
git diff --check        → 通过，仅有既存 CRLF/LF warning，exit 0
git rev-parse HEAD      → 4643cb00e9717c13cdae53de51c5aa62c31c86a2
git config --get remote.origin.pushurl → DISABLED
git config --get push.default          → nothing
```

---

## 十、真实数据库只读验证

`SaveData/database.db`（修复前后完全一致，未发生任何变化）：

| 属性 | 修复前（基线） | 修复后（本轮） |
|------|---------------|---------------|
| SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` |
| Size | 200704 bytes | 200704 bytes |
| LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 2026-07-27T09:25:41.1778380Z |

---

## 十一、安全声明

- [x] **未 commit、未 push、未 publish、未创建 PR**（pushurl 保持 `DISABLED`，push.default 保持 `nothing`）
- [x] **未访问或修改真实 SaveData**——所有测试仅使用 `:memory:` 或独立临时目录数据库，且 sqlite.js 新增 fail-closed 守卫保证测试环境无注入时绝不打开真实库
- [x] 未安装/删除/升级依赖，未修改 package.json / package-lock.json
- [x] 未 reset / checkout / restore / stash / clean
- [x] 保留第 2 阶段至今全部工作树修改
- [x] 未创建新工作树、未切换分支
- [x] 未修改既有公开 IPC 名称，未改变 cursor/queryHash 契约，未恢复已删除旧搜索逻辑
- [x] Facet 对完整候选集计算（非当前分页 hits）；Availability 在分页与 Facet 前应用；单次搜索 availability resolver 批量调用一次；DB 连接在 await availability 前关闭
- [x] `resource_tags` 存在时是 Tag 权威来源；未知 resourceType/pageId/categoryId 不拼接为 SQL 表名；settings/user 逻辑不受资源表白名单影响
- [x] 未启动自动更新、发布或网络上传流程；未开始第 18 阶段

（完）
