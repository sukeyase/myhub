# 普通游戏启动失败提示 R3 窄修报告

日期：2026-10-28 UTC  
owner：`/root/game_engine_r2_fix`  
parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`  
状态：源码修改完成，待 Terra 按授权复验；不代表独立验收通过。

## 修改

仅修改 APP/N 的 `src/utils/ResourceActionHandlers.ts` 同一失败提示分支：

- `errorCode` 仍由 `result.error || 'LAUNCH_FAILED'` 产生，非已知引擎错误的内部返回码路径保持 `LAUNCH_FAILED`。
- toast 文案对已知引擎错误仍使用 `gameLaunchFailureMessage(errorCode)`；其它失败优先显示真实 `result.error`，缺少详情时显示“未知错误”。
- launch 调用、错误返回、统计、guard 和其它 handler 均未改。旧 `round23-resource-library-actions.spec.ts` 断言保留，未修改测试文件。
- APP 原有 `ResourceActionHandlers.ts` B1 dirty 内容保留；本批只叠加上述提示 hunk。APP/N 当前文件文本逐字一致。测试文件在本批开始前已有其它任务的 dirty 状态，本批未触碰。

## 验证边界

本批未运行 Vitest、TypeScript、Build、GUI、Electron、native 或外部引擎。R2 首轮 71/72 的原报告与日志保持不变；修后行为待 Terra 复验。本批未写共享状态、错误台账或总队列，也未做 Git 写操作。

执行中的只读 Git 查询曾用错仓库相对路径，失败发生在读取阶段，没有写入或产品影响，详见同前缀 errors。
