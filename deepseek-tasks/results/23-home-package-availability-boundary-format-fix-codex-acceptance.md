# 第23阶段｜首页资源包可用性边界与格式派生修复 Codex 独立验收

- 日期：2026-08-22
- 验收编号：ACCEPT-060
- 结论：**通过。** ACCEPT-059 的三个阻断已关闭，「第23阶段｜首页资源包预览与真实数据接线」至此完成；允许进入下一唯一任务「第23阶段｜首页主要分类入口」。

## 独立代码核查

- `useHomePackagePreview.ts` 已完整移除 `StorageBinding`、`resolveResourceAvailability`、`resolveResourcePath`、成员 `available` 与资源包 `partialAvailable` 链；首页资源包加载不再批量探测成员可用性，也未以其它生命周期、watcher 或卡片逻辑换壳恢复探测。
- `HomePackageCard.vue` 已移除“部分可用”标签、字段消费与样式；四语言仅删除对应的 `packagePartialAvailable`，查询失败语义的 `packagePartialNotice` 仍保留。
- 查询失败的 `status='partial'` 继续表示部分 pageId 查询失败，与成员离线状态严格分离；相关重试、代次和卸载门禁未弱化。
- `deriveFormatLabel` 现在先按 Windows/Unix 双分隔符取文件名末段，再以转义点号识别真实扩展名。独立回归确认 `C:\\media\\movie.mp4` 得到 `MP4`，`C:\\media\\README`、尾随点和缺失路径均得到空串。
- 未发现 `any`、`as any`、`unknown as`、`@ts-ignore`、`@ts-nocheck` 或替代性业务类型断言；未新建虚假类型结构。
- 权威设计 §5.1.8 已做最小一致性修订：当前阶段只展示真实成员摘要，统一缺盘/部分可用表达继续留给后续「首页资源可用性与缺盘状态呈现」。阶段结构未改变。

## 独立运行结果

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- 定向测试：`round23-home-package-preview.spec.ts`，1 file / 40 passed / 0 failed。
- 相关回归：10 files / 373 passed / 0 failed，覆盖首页资源包、类型胶囊、收藏网格、首页工作区、媒体组 UI/集成/仓储/IPC 与分类仓储/IPC。
- 标准全量：`npm run test:run -- --silent=passed-only`，274 files / 5378 passed / 4 skipped / 0 failed。
- Build：`npm run build`，exit 0，935 modules，6.12s。
- 真实 Electron smoke：PASS；Electron 29.4.6，app/db/window/page/preload 链全部通过，preload 235 keys，临时数据根已清理。随后 `npm rebuild better-sqlite3` 恢复 Node ABI，并复跑定向 40/40 通过。
- `git diff --check`：exit 0。本修复未修改 `.js` 文件，`node --check` 不适用。

## 安全与数据基线

- HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`，完全一致。
- `Backups`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db` / UTC `2026-08-17T12:23:15.1894422Z`，完全一致。
- `pet-data.json` 未创建；桌宠冻结区零改动；Electron 临时数据根已清理；未访问或修改真实 SaveData。
- 未 commit、push、publish、PR；未安装依赖；未执行 reset、checkout、restore、clean、stash；既有未提交工作树完整保留。

## 下一任务

下一唯一任务为：**第23阶段｜首页主要分类入口**。只接入真实分类列表、真实资源计数和既有分类路由契约；不得提前混入首页统一选择状态、右栏、资源可用性/缺盘、主题精修或后续阶段。
