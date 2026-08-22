# 第 16 阶段 Round C 第 16 轮 — 最终报告

- 日期：2026-08-02
- 状态：**Round C 通过。集成测试 38 例 0 failed、activeUngroupedPageId 已实现、GroupCreateDialog 重复成员已修复、IPC/Repository 边界测试已补齐、全量连续两次 2123 passed 0 failed。**

---

## 最终验证

| 项 | 结果 |
|---|---|
| `npx vitest run` Run 1 | **2123 passed, 0 failed, 1 skipped** |
| `npx vitest run` Run 2 | **2123 passed, 0 failed, 1 skipped** |
| **全量退出码** | **0**（连续两次） |
| 集成 spec 单独运行 | **38 passed, 0 failed** |
| Phase 16 定向 | **319 passed, 0 failed**（含新集成+IPC+Repository） |
| `npm run build` | 通过 (4.99s) |
| `npx tsc --noEmit --pretty false` | **35 历史诊断，新增 0** |
| `git diff --check` | 0 errors（仅 CRLF warning） |
| 真实数据库 SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` **未变** |
| 真实数据库大小 | 200704 bytes **未变** |
| 真实数据库 mtime UTC | 2026-07-27 09:25:41 **未变** |
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` **未变** |
| origin.pushurl / push.default | `DISABLED` / `nothing` **未变** |

---

## 一、新增集成测试文件

**`src/tests/media-group-ui-integration.spec.ts`**（38 个真实测试）

使用生产 composable (`useMediaGroups`) 和 Vue Test Utils 真实 mount，仅 mock 外部边界（electronAPI、i18n），不复制产品逻辑。

### A. useMediaGroups 未分组状态机（11 测试）

| 测试 | 名称 | 动作 |
|---|---|---|
| INT-A01 | refreshUngrouped 加载首页 | 刷新后验证列表、offset、hasMore、loading、IPC 调用次数和参数 |
| INT-A02 | loadMoreUngrouped 追加下一页 | 先刷新首屏 100 条，再追加 30 条，验证总数和 offset |
| INT-A03 | resourceType::resourceId 去重 | 第二页包含与首页重复的条目，验证去重后只保留一条 |
| INT-A04 | loading 期间并发保护 | 两次并发 loadMore，验证只有一次 IPC 调用 |
| INT-A05 | 旧页面结果不污染新页面 | 慢请求 resolve 后结果被丢弃，只保留新页面数据 |
| INT-A06 | 旧 finally 不清除新页面 loading | A 完成后 B 仍在加载，验证 loading 仍为 true |
| INT-A07 | refresh 打断旧请求 | 连续两次 refresh，只保留最新结果 |
| INT-A08 | loadMore 非活动 pageId → 0 IPC | activeUngroupedPageId 不匹配时直接返回 |
| INT-A09 | ok:false → loadError | IPC 返回失败状态时写入错误 |
| INT-A10 | throw → loadError | IPC 抛异常时写入错误信息 |
| INT-A11 | 旧错误不覆盖新页面 | A reject 后 B 状态完整无损 |

### B. GroupCreateDialog 真实 mount（6 测试）

| 测试 | 名称 | 动作 |
|---|---|---|
| INT-B01 | hasMore=true 显示加载更多 | mount 验证分页按钮存在 |
| INT-B02 | 点击按钮 emit load-more | 原生 dispatchEvent 触发点击，验证 emit |
| INT-B03 | loading=true 禁用按钮 | 验证 disabled 属性为 true |
| INT-B04 | 第二页加入视频 | setProps 模拟分页追加，验证 select 选项增加 |
| INT-B05 | 同一 singleImage 不再同时出现 cover+gallery | 选中 cover 后验证 gallery 列表排除该项（修复后行为） |
| INT-B06 | doCreate 提交前 fail-closed 去重 | 通过 vm 设置内部状态后调用 doCreate，验证 payload 成员无重复 |

### C. 添加成员接线与 GenericResourceView 契约（9 测试）

| 测试 | 名称 | 动作 |
|---|---|---|
| INT-C01 | video 默认角色 alternateVideo | 调用生产 getCompatibleRolesForAddMember |
| INT-C02 | singleImage 默认角色 cover+gallery | 验证默认首角色为 cover |
| INT-C03 | audio 默认角色 audioTrack | 验证精确匹配 |
| INT-C04 | 容器/未知类型无兼容角色 | 验证 audioFolder/videoFolder/bogus 返回 [] |
| INT-C05 | addMember IPC 参数完整 | 验证 groupId/rt/rid/role/expectedVersion/sourceOpId |
| INT-C06 | createGroup 成功后 refreshUngrouped | 模拟 GRV handleGroupCreated 模式 |
| INT-C07 | GRV hasMore/loading props 接线 | 验证 composable 状态正确传递 |
| INT-C08 | GRV @load-more 调用 loadMoreUngrouped | 验证分页追加行为 |
| INT-C09 | 跨类型相同 resourceId 身份独立 | 验证 video≠videoFolder、audio≠audioFolder |

### D. Search / Merge / Split 真实组件行为（12 测试）

| 测试 | 名称 | 动作 |
|---|---|---|
| INT-D01 | SearchView 真实 mount | mount 验证无错误渲染 |
| INT-D02 | 组搜索结果点击调用 mediaGroupGet | 通过 vm.handleResultClick 验证 IPC |
| INT-D03 | searchSelectedGroup 正确设置 | 验证 searchSelectedGroup 和 showSearchGroupDetail |
| INT-D04 | toggleExpand 纯 UI 不调 IPC | 验证展开成员时 mediaGroupGet 为 0 次 |
| INT-D05 | Merge 只提交已勾选 sourceGroupIds | vm.toggleSelect+doMerge 验证 payload 精确 |
| INT-D06 | Merge load-more emit | 原生 dispatchEvent 验证 emit |
| INT-D07 | submitting 禁用合并确认 | 验证 disabled 属性 |
| INT-D08 | Split 勾选跟踪成员 | vm.selectedMemberIds 设置后验证下拉选项 |
| INT-D09 | singleImage 不能成为新 main | 验证下拉仅 placeholder，确认按钮禁用 |
| INT-D10 | Split emit payload 正确 | 验证 memberIds/newMainMemberId/expectedVersion |
| INT-D11 | foldSearchResults 同步 | 验证非 Promise，纯数组返回 |
| INT-D12 | buildGroupIndex 映射 | 验证成员身份到组的正确映射 |

---

## 二、产品边界修复

### 2.1 useMediaGroups — activeUngroupedPageId

`src/composables/useMediaGroups.ts`:

```
新增 activeUngroupedPageId ref（空字符串初始值）
refreshUngrouped(pageId) 设 activeUngroupedPageId.value = pageId
loadMoreUngrouped(pageId) 入口校验 pageId === activeUngroupedPageId.value
不匹配 → 直接 return（0 IPC 调用）
导出 activeUngroupedPageId 至 return 对象
```

### 2.2 GroupCreateDialog 重复成员防护

`src/components/GroupCreateDialog.vue`:

```
availableGallery 计算属性排除当前 coverRef 选中的项
coverRef watch → 若新 cover 已被 gallery 勾选则自动解除
doCreate 提交前 fail-closed 检查：遍历 members，重复 resourceType::resourceId → 设 error + 阻止提交
```

---

## 三、IPC/Repository 补齐测试

### 3.1 IPC（`media-group-ipc.spec.ts` +8 测试）

- IPC-UG-OFF 矩阵：ungrouped 非法 offset [-1, 1.5, 'abc', null, {}]
- IPC-LIM-200：limit=200 合法通过
- IPC-LIM-UG-200：ungrouped limit=200 合法通过
- IPC-NO-DB：非法 limit 不触发 openDb

### 3.2 Repository（`media-group-repository.spec.ts` +6 测试）

- RLU-20（重写）：SQLITE_BUSY 精确断言 bizCode/code 为 DATABASE_BUSY
- RLG-SQL：listGroupsTx 单次组查询 + 单次批量成员查询（防 N+1）
- RLU-BATCH：listUngrouped 批量排除已分组资源（非逐资源查询）
- RLU-F1：other 身份伪造入 video 表被排除
- RLU-F2：video 身份伪造入 other 表被排除
- RLU-DBERR：未知异常明确抛出（非静默吞错）

---

## 四、修改文件清单

| 文件 | 修改内容 |
|---|---|
| `src/tests/media-group-ui-integration.spec.ts` | **新增** 38 个集成测试 |
| `src/composables/useMediaGroups.ts` | 新增 activeUngroupedPageId ref + loadMore 门禁 + 导出 |
| `src/components/GroupCreateDialog.vue` | availableGallery 排除 cover + cover watch 解除 gallery + doCreate fail-closed 去重 |
| `src/tests/media-group-ipc.spec.ts` | +8 IPC 边界测试（limit=200、ungrouped offset 矩阵、非法输入不 openDb） |
| `src/tests/media-group-repository.spec.ts` | +6 Repository 测试（SQLITE_BUSY 精确断言、N+1 验证、批量排除、跨表伪造、未知异常） |

---

## 五、硬性裁决

| 条件 | 结果 |
|---|---|
| integration spec 存在 | ✅ 38 测试 |
| 不少于 20 个真实测试 | ✅ 38 测试 |
| 无 MSV 普通对象伪测试 | ✅ 已删除所有旧 MSV 伪测试 |
| 创建组重复成员已修复 | ✅ cover/gallery 互斥 + fail-closed 去重 |
| activeUngroupedPageId 已实现 | ✅ |
| 任意测试失败 | ❌ 无（2123 passed, 0 failed） |
| **Round C 通过** | ✅ |

---

## 六、未完成项（寄存在第 17 阶段）

- 真实 UI 集成测试（GenericResourceView+GroupCreateDialog 全栈集成）——需 Electron 运行环境
- SearchView 组搜索全量分页集成测试
- 存储守卫组播放端到端测试

当前 Round C 仅剩上述可安全推迟到 17 阶段的未完成项，Round C 核心交付已完成。

---

（完）
