# 第23阶段｜首页资源包预览与真实数据接线 Codex 独立验收

- 日期：2026-08-22
- 验收编号：ACCEPT-059
- 结论：**不通过。不得进入「第23阶段｜首页主要分类入口」。** group-capable 候选筛选、有限并发、全局排序、partial/重试和大卡基础结构可保留，但存在可用性阶段越界、离线状态误判、格式派生错误及类型逃逸。

## 阻断问题

### P1-1：首页挂载即批量探测列表成员，越过可用性阶段边界，且仍不能得出整个资源包的“部分可用”结论

- `useHomePackagePreview.ts:421-473` 在首页首轮资源包加载时，对两张卡的主预览与代表成员调用 `resolveResourceAvailability`。权威设计 §10 与 §5.1.14 明确要求列表级不批量探测，只有选中资源或用户显式触发项才能探测；统一可用性/缺盘表达属于后续「首页资源可用性与缺盘状态呈现」。
- 当前探测同时是不完整的：`pickRepresentativeMembers` 只取前两名，`partialAvailable` 只检查主预览和这两名展示成员。若第 3 个或更后的成员离线，卡片仍返回 `partialAvailable=false`，因此“成员部分离线时显示部分可用”的声明不成立。
- Codex 临时内存测试构造 3 个成员且仅第 3 个离线，实际结果为 `partialAvailable=false`，离线成员的 `resolveResourcePath` 调用次数为 0。临时测试文件已删除。
- 修复决策：本阶段移除自动可用性探测和“部分可用”生产判断，不对未探测的整个资源包作结论；把真实缺盘状态继续留给既定后续阶段。同步修订设计 §5.1.8 的冲突文字，明确本阶段只展示真实成员摘要、不批量探测。

### P1-2：新增代码存在从 unknown 直接断言为 StorageBinding 的类型逃逸

- `useHomePackagePreview.ts:161-166` 的 `raw as StorageBinding` 把 `BaseResources.extractPrimitiveValue` 返回的 unknown 直接断言成业务类型，违反本轮“禁止 unknown as X/虚假断言”的明确约束。
- 该断言只服务于 P1-1 的越界可用性探测；按上述决策删除整条探测链后应一并消失，不得换成另一种双重断言或 any。

### P2-1：Windows 路径的格式派生正则错误，无扩展名文件被伪造成格式

- `useHomePackagePreview.ts:137-145` 使用 `resourcePath.split(/[\/]/)` 的实际源码形态只匹配 `/`，没有按 Windows `\\` 分隔；随后正则 `/.([A-Za-z0-9]+)$/` 的点未转义，会把任意末尾字母数字串当作扩展名。
- Codex 临时内存测试输入 `C:\\media\\README`，实际派生格式为 `README`，期望应为空。临时测试文件已删除。
- 修复应复用 `HomeFavoriteGrid.vue:176-182` 的已验证口径：Windows/Unix 双分隔符取末段，并使用转义点号；补充有扩展名、无扩展名、尾随点与 Windows 路径回归。

## 已通过部分

- group-capable 页面过滤覆盖系统、受限自定义、unlimited、隐藏和非法 ID；全部候选页面有限并发查询，峰值上限 3，每个 pageId 恰一次。
- 合并顺序为 group.id 去重 → updatedAt DESC / id ASC 全局排序 → 截取 2；第 4 页结果、部分失败、失败页重试、全部失败、代次与卸载门禁均有测试。
- HomePackageCard 使用真实标题、成员数、主预览和代表成员，保持一级尺寸层级；点击只选择或发出 view-all，不播放、不启动、不打开成员。
- 四语言键树、无假资源包、无新增 IPC、数据库与桌宠冻结范围均未倒退。

## 独立运行结果

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- 新定向测试：32/32 passed；Electron ABI 恢复后复跑仍为 32/32 passed。
- 相关回归：10 files / 365 passed / 0 failed。
- 标准全量：274 files / 5370 passed / 4 skipped / 0 failed。
- Build：exit 0，935 modules，5.92s。
- 真实 Electron smoke：PASS；真实窗口、临时数据库、preload 235 keys、页面加载与正常退出均通过，临时数据根已清理。随后 `npm rebuild better-sqlite3` 恢复 Node ABI成功。
- `git diff --check`：exit 0。本轮无 `.js` 修改，`node --check` 不适用。

## 安全与数据基线

- HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库 SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`，前后一致。
- Backups 670 files / 65863680 bytes；最新文件与时间保持基线。
- `pet-data.json` 未创建；临时 Codex 测试与 Electron 数据目录均已清理；未 commit/push/publish/PR，未安装依赖，未执行破坏性 Git 操作。

## 下一任务

下一唯一任务为：**第23阶段｜首页资源包可用性边界与格式派生修复**。只关闭上述三个问题并补精确回归，不得进入主要分类入口、首页选择状态、右栏或完整可用性阶段。
