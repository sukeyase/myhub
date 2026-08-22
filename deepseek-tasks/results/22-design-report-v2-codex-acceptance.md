# 第 22 阶段 Round 22A v2 Codex 验收

验收日期：2026-08-16  
结论：**通过。Round 22A 完成，可以进入 Round 22B。**

## 独立复核结果

- `npx tsc --noEmit --pretty false`：退出码 2，35 条诊断，22 个文件，与 v2 报告一致。
- 旧媒体/游戏/图片 composable 生产引用复扫与 v2 的主体结论一致：列入批 1 的 17 个文件没有发现外部静态、动态、字符串、路由或测试引用。
- `useImageAlbum.ts` 没有生产或测试调用方；批准直接删除，不执行结构接口修复，不为死代码增加测试。
- `useGameFilter.ts` 与 `PageConfigWithFilter` 没有外部调用方；批准删除。
- v2 对 Vue `UnwrapRef<Manga>` 根因、`shallowRef` 风险和安全结构接口的分析正确，但因该文件不可达，不需要实施保留方案。
- v2 已正确将 Round 22B 定义为“行为保持型 TypeScript 修复与死代码收敛”，全量门禁使用 `npm run test:run`。
- 本轮设计验收未运行全量测试和 Build。

## Codex 最终决策

1. 批准删除 v2 批 1 的 17 个零调用方文件。
2. `useImageAlbum.ts` 同样按死代码删除；不新增 `useImageAlbum.spec.ts`。
3. `useAudioPlayback.ts` 只有测试引用，不应为了测试保留死生产代码：批准删除。
4. `media-playback-entry-guard.spec.ts` 中依赖死 `useAudioPlayback` 的 4 个音频用例不得简单删除覆盖；先核对真实音频入口 `ResourceActionHandlers` / `GlobalAudioPlayer` 的现有守卫测试。若等价契约已有覆盖，删除重复用例；若有缺口，将断言迁移到真实生产入口。
5. 不新增 `src/types/audio.ts`。只新增真实生产入口需要的 `src/types/video.ts`。
6. Round 22B 因此调整为两批：
   - 批 1 删除 19 个死文件（v2 的 17 个 + `useImageAlbum.ts` + `useAudioPlayback.ts`）并迁移必要的音频守卫测试，预计消除 25 条诊断，剩余 10 条；
   - 批 2 新增最小 `types/video.ts`，修复 `createResourcePage/usePagination`、`useResourceFilter/types/filter`、`NotificationService`，预计消除剩余 10 条，达到 tsc 0。
7. 若实施前重新扫描发现任一待删文件已有真实调用，必须停止删除该文件并如实报告，不得强行按旧清单执行。
8. 当前 `strict:false` 下 tsc 退出码 0 是本阶段标准；不修改 tsconfig。

## 安全状态

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`
- `origin.pushurl=DISABLED`
- `push.default=nothing`
- database.db：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC `2026-08-12T14:35:13.0684147Z`
- `pet-data.json` 不存在；桌宠冻结区未纳入下一轮。
