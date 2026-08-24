# 第23阶段｜批量导入操作绑定能力、可撤销分组会话与可重试提交契约修订设计 Codex 独立验收

- 验收日期：2026-08-24
- 验收编号：ACCEPT-095
- 验收对象：`results/23-batch-import-operation-bound-capability-revocable-draft-session-retry-contract-design.md`
- 结论：**不通过。不得实施 23B-02，不得进入 23B-03。**

## 1. 验收方式

本轮是只读设计门禁。独立对照候选报告与真实 import scanner、资源类型映射、Video/VideoFolder acceptedExtensions、group-candidate-scanner、media-group repository/handlers、coordinator 和 BatchImportService；按约束未运行 tsc、测试、Build 或 Electron，未修改生产代码。

用户已确认的素材删除、`src/fun-ui` 既有脏状态和此前未通过的 23B-02 代码/测试均保持原样，不计为本轮越界。

## 2. ACCEPT-094 已关闭项

- source token 已绑定 pageResourceType/policy/version/strategy/extensions snapshot，后续 scan/build/draft IPC 只接收 token。
- 取消独立 rootToken 两步派生，改成主进程原子创建 DraftSession。
- DraftSession 与父 source token 建立级联撤销关系。
- T1 真抛错返回候选态时保留 lease；saveData 内部失败摘要与真 throw 已区分。
- `group-candidate-scanner.js` 已加入白名单并明确窄导出。
- commit-draft 已补充候选子集、跨组重复、角色、事务、状态与错误码。

这些方向可以继续保留。

## 3. 阻断项

### P1-1：主进程没有验证 `pageId + pageResourceType` 的权威配对

源选择 IPC 仍接收 renderer 提交的 `{ pageId, pageResourceType }`。设计只要求 `pageResourceType ∈ SCAN_POLICY`，随后便把两个字段写进 token；没有主进程权威 `PAGE_IMPORT_POLICY` 或数据库规则验证两者是否允许配对。

因此 renderer 可以在铸 token 的第一步就提交例如 `{ pageId:'videos', pageResourceType:'Other' }`。虽然 token 此后不能切换 policy，但它从一开始就绑定了错误且更宽的策略。ACCEPT-094 要求的“策略不可扩大”仍可被绕过。

修订要求：主进程必须以共享/主进程权威映射验证 `(canonicalPageId, canonicalPageResourceType)`，规则须与真实 coordinator `PRTM`/`PRODUCTION_RESOURCE_CLASS_MAP` 一致；未知 page、类型错配、resourceTypeValue 别名如何规范化都要给出唯一规则和稳定错误码。不能只分别验证两个字符串存在。

### P1-2：T1 单类型导入无法落地媒体组草案中的跨类型成员

真实 `group-candidate-scanner` 会把同组文件识别为：

- video 主资源/备用视频；
- singleImage 封面或图库；
- audio 音轨；
- other 字幕/附件。

但普通 `executeBatchImport` 每次只使用一个 `request.pageResourceType` 和对应 ResourceClass acceptedExtensions。Video 批量导入只会创建视频资源；Anime 的 `<folder>` 策略只会创建文件夹资源。它不会同时创建草案中的封面、字幕、音轨等跨类型资源。

当前 T2 规定“未在 DB 命中的成员全部 skipped，不创建资源”，随后又要求剩余成员至少两个且恰一个 main。因此常见的“主视频+封面”“主视频+字幕”“主视频+音轨”会在 T2 被裁成单成员并整组失败；Anime 文件夹导入甚至可能没有任何单文件成员能与 T1 新资源匹配。该方案无法实现产品长期锚点中的图片+视频等资源组，也不能替代原 `media-group-confirm-candidates` 的跨类型资源创建能力。

修订要求：必须明确 23B-02 的产品边界并选择唯一可实现方案：

1. 若本轮必须支持跨类型分组导入，则需设计受信的多类型 companion import 阶段，明确每类资源的 ResourceClass/表/StorageBinding/Tag/回滚/摘要，但不得偷偷复用会提前写库的旧确认接口；是否需要解冻写入编排必须诚实写入 MASTER-PLAN。
2. 若本轮只允许对“已存在资源 + T1 同类型新资源”建组，则 UI 和验收目标必须明确降级，过滤掉无法落地的跨类型建议，且把完整图片/字幕/音轨伴随导入安排到明确后续小阶段。不得继续宣称当前流程完成跨类型资源分组。

### P1-3：重新调用可变 `detectExistingResources` 不是“新鲜权威解析”

DraftSession 保存的是初次扫描产生的可变 member 对象，其中可能已经有 `existingReference/alreadyImported/alreadyGrouped`。真实 `detectExistingResources()` 只在命中时写这些字段，不会先清空，也不会为“旧引用已删除、路径已改变、资源已取消分组”等情况重置旧状态。

直接对同一 session members 再调用该函数会保留陈旧 existingReference/alreadyGrouped；设计后续只校验磁盘文件 fingerprint，没有明确再次核对权威 DB 行的 resourcePath 是否仍等于 session fingerprint。这可能把已改路径的旧资源错误绑定进组，或把已经取消分组的资源错误判为仍已分组。

修订要求：不能只导出原可变函数。应新增纯/新鲜解析接口，每次从不可变 session fingerprint 构建新结果，不复用旧 `existingReference/alreadyGrouped`；在 commit 使用的同一 DB 连接/事务窗口内验证 authoritative row 的 canonical resourcePath、canonical identity、resourceId、已分组状态与文件 fingerprint。明确 DB 行变化、删除、路径变化、取消分组、同路径多记录的稳定结果。

### P1-4：T2 失败被声明“session 回 active 可重试”，但 coordinator 随即级联撤销

§14 规定事务或校验失败时 DraftSession 回到 `active`，用户修正后可重试。可是 confirm 伪代码无论 `mediaGroupCommitDraft` 返回 `ok:false` 还是成功，随后都进入 summary 并执行 `revokeSource(op)`；该动作会级联把刚恢复 active 的 DraftSession 改成 revoked。summary 阶段也没有编辑草案或重新提交入口。

因此“可重试”只是主进程瞬时状态，产品调用链中不可达。

修订要求二选一：

- T2 失败不可重试：session 直接 consumed/failed/revoked，summary 明确失败，删除“active 可重试”契约。
- T2 失败可重试：必须定义独立的 `group-commit-failed` 或等价状态、保留所需 capability/session、允许修改草案和重提，同时 T1 已完成不可再次执行；Close/TTL/retry 的清理语义也必须相应闭合。

不得让再次点击普通 confirm 重跑 T1，造成重复导入检查或不明确副作用。

### P1-5：IPC handler 放置仍不是精确白名单

白名单仍写成“新增 `import-source-handlers.js` **或** 修改 `dialog-handlers.js`”。真实 Electron 入口只显式 require/register 已知 handlers；如果新增文件，还必须修改 `electron/main.js` 注册，而 main.js 不在白名单。若使用 dialog-handlers，则无需 main.js，但设计没有作唯一选择。

修订要求：选择唯一落点。建议直接扩展已注册的 `dialog-handlers.js`，或把 `electron/main.js` 精确加入白名单并写明 require/register/lifecycle 注入。不得保留二选一给实施者自行决定。

### P1-6：operation 绑定仍等同于 source token，缺少“同一操作重新选源”稳定身份

报告把 `operationCapabilityId ≡ parentSourceTokenId`，但同一 coordinator operation 在 Back 到源选择后可以 revoke 旧源并选择新源。这样 operation identity 会随源改变，与 renderer 的稳定 operationId/opUuid 不是同一概念；迟到结果只能靠 renderer generation，而主进程无法判断新旧 source 是否属于同一导入操作，也无法形成每操作唯一的审计/幂等边界。

修订要求：明确是否真的需要主进程 operation capability。若需要，应在操作开始/目标确认时单独铸造、绑定 sender/page/policy，并允许其拥有 0..1 当前 source 与 0..1 draft；reselect 只替换子 source，不改变 operation identity。若不需要，则删除 `operationCapabilityId` 和“每操作唯一”声明，只以 source/draft 父子生命周期描述，避免虚假安全保证。

## 4. 安全核对

- 本轮仅有设计报告及 MASTER-PLAN/CURRENT-STATE 文档变化，没有新增生产实施。
- 按设计门禁未运行 tsc、测试、Build、Electron；本轮无 JS 修改，`node --check` 不适用。
- HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 数据库：`A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`，446464 bytes，UTC `2026-08-23T08:43:58.4133014Z`。
- 主 Backups：670 files / 65863680 bytes；`pet-data.json` 不存在。
- 未 commit、push、publish 或创建 PR。

## 5. 门禁结论

ACCEPT-095：**不通过。** 下一步仍是只读契约定稿，必须先决定跨类型 companion 资源到底在何处创建，并补齐页面策略配对、新鲜权威解析和 T2 失败的真实可达状态；不得实施或进入 23B-03。
