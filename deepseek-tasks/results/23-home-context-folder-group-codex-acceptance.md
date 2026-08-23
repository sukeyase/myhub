# 第23阶段｜首页右栏文件夹与资源组成员 Codex 独立验收

- 日期：2026-08-23
- 验收编号：ACCEPT-075
- 对象：`results/23-home-context-folder-group-report.md`
- 结论：**不通过。文件夹路径与资源组只读展示主体成立，但资源包成员点击把展示 DTO 当成真实选择对象，导致 23A-11 基础详情和本阶段文件夹信息退化；不得进入「首页右栏相似推荐与异步状态隔离」。**

## 1. 阻断问题

### P1：成员水合结果未进入统一选链，点击后真实详情字段被丢弃

`useHomeContextGroup.ts` 确实通过 `sqliteGetPageData(group.pageId)` 找到并校验了真实成员行，但随后只构造 `HomeGroupMemberEntry` 展示 DTO。该 DTO 仅保留名称、封面、格式和身份，不保留真实资源对象，也不保留 `parentFolderId`、`isFavorite`、`tags`、`rating` 等已水合字段。

`HomeView.handleGroupMemberSelect` 又直接把这个 DTO 交给 `commitSelection`。后续确定性结果是：

1. `contextResourceOf(member)` 因 DTO 没有 `resource` 字段而返回 null；
2. `deriveHomeContextParentFolderId(member)` 既取不到真实 resource，也不是 RecommendationHit，返回 null；
3. 新成员即使真实行有 `parentFolderId`，所在文件夹分区也会消失且 folder IPC 为 0；
4. 收藏按钮要求 `detail.resource`，因此新成员的收藏入口消失；真实 Tag、评分也退化为空状态。

这不符合“成员信息不足时使用现有只读水合入口安全构造现有选择对象”和“成员点击只切换选中”的要求。当前实现只是用真实行验证 DTO 是否可点击，没有让统一选链持有水合后的真实成员。

现有集成测试只断言点击后名称变成“夏日物语OP”；mock 的成员行没有 `parentFolderId`、收藏、Tag 或评分，所以没有检查点击前后基础详情与文件夹能力是否保持。所谓“基础详情与收藏广播不退化”用例也没有安装或触发真实广播回调，只断言回调不存在，不能覆盖该阻断。

## 2. 已验证通过

- 文件夹合法 ID 零请求门禁、folderGet/folderAncestors 路径组合、重复/断链降级、长路径显示、重试、A→B 与卸载隔离主体正确。
- 资源组反查、成员身份白名单、真实顺序、不可水合成员禁用、当前序号、A→B/A→B→A 与卸载隔离主体正确。
- 文件夹点击复用 `openFolderWindow({folderId})`，没有访问真实文件系统。
- TypeScript：exit 0，0 diagnostics。
- 定向测试：36/36；核心四文件 141/141。
- 标准全量：278 files / 5558 passed / 4 skipped / 0 failed。
- Build：exit 0，built in 5.33s。
- Electron smoke：PASS，preload 235 键，临时数据根已清理。
- `git diff --check`：exit 0；本批无 JS/CJS/MJS 修改，`node --check` 不适用。

## 3. 安全核对

- 当前 HEAD 与私人 `backup/main` 均为 `0b7a3cff8798d7e99691ef281fbbf6407918afda`；报告中的 `4a0da67` 是陈旧起点记录，但未造成代码回退。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库保持 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / `2026-08-22T06:49:23.0632836Z`。
- Backups 保持 670 files / 65863680 bytes；`pet-data.json` 不存在；`grm-smoke-*`、`grm-cdp-*` 为 0。
- 既有 `src/fun-ui` 脏子模块保持原样；没有 commit 或 push 本次未通过实现。

## 4. 最小返工方向

1. 复用项目现有资源类型注册/`fromJSON` 水合契约，把已校验的成员真实行转换为能够供 23A-11 详情和 favoriteService 使用的真实资源实例；不得手写第二套资源类或虚假字段。
2. 展示 DTO 可以保留，但成员选择事件必须携带明确分离的规范 reference 与真实水合资源/现有选择条目，不能再把纯展示 DTO 当作完整选中资源。
3. 成员点击后必须保持真实名称、封面、格式、评分、Tag、收藏对象及 `parentFolderId`；新的右栏文件夹与资源组请求随成员身份重新加载。
4. 添加集成行为测试：成员 v2 的真实水合行带不同 `parentFolderId`、Tag、评分和收藏状态；点击后断言详情完整切换、folderGet 使用 v2 的文件夹、收藏按钮仍存在，且危险行为仍为 0。
5. 修复“收藏广播不退化”测试：安装真实 preload 订阅形状并实际触发合法与畸形广播，而不是断言 callback 不存在。
6. 不扩大到相似推荐、完整缺盘状态、IPC、数据库或其他大组件重构。
