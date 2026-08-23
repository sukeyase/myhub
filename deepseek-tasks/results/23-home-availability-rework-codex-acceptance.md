# 第23阶段｜首页裸路径资源探测边界与异步代次测试修复 Codex 独立验收

验收编号：ACCEPT-085

验收日期：2026-08-23

结论：通过

## 1. 结论

ACCEPT-084 的四项阻断全部关闭：真实裸路径当前资源进入既有可用性服务；列表级零批量探测与选择后单项探测边界得到真实 HomeView 集成覆盖；A→B→A 使用可区分状态证明旧请求不能覆盖新请求；格式门禁恢复通过。

23A-14「首页资源可用性与缺盘状态呈现」完成，可以进入下一小阶段「第23阶段｜App 壳层死筛选镜像与全局筛选事件桥清理」。

## 2. 代码与行为证据

- `HomeResourceContextContent.vue` 的 `hasProbeInput()` 在 `known === null` 时接受真实 StorageBinding、非空白真实 `resourcePath` 或网站身份。
- 裸路径调用复用 `resolveResourceAvailability(null, originalPath, false)`，未创建虚假 StorageBinding，未绕过服务直连 IPC。
- 推荐命中 `known !== null` 时仍直接显示 RecommendationHit.availability，零额外探测。
- 首页列表未选择时零探测；recent DTO 无路径时诚实 unknown/零探测；真实水合资源组成员被选择后以 `(null, C:\m\v2.mp4, false)` 恰探测一次。
- A2 先返回 RESOURCE_NOT_FOUND 并显示 missing，A1 迟到返回 AVAILABLE 后仍保持 missing，异步代次断言有效。
- 资源组成员选择只新增一次只读可用性探测；activity、保存、启动、播放、删除、移动、截图等危险动作仍为零。
- resolvedPath 未写回模型、资源、路径字段或数据库，也未渲染。

## 3. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0 / 0 diagnostics。
- availability 定向：1 file / **40 passed**。实施返工报告写成 39，实际为 40；原组合测试拆成两个并新增两个用例，净增 3，此计数误差不影响代码结论。
- recommendation + detail + folder/group：3 files / 102 passed。
- Emoji gate + 性能：2 files / 72 passed，其中 Emoji 58/58、性能 14/14。
- 标准全量：281 files / 5648 passed / 4 skipped / 0 failed。
- Build：948 modules，exit 0，约 5.34s。
- `git diff --check`：exit 0。
- 本批无新增或修改纯 `.js` 文件，`node --check` 不适用。
- 未执行真实拔盘 Electron；该场景继续保留到 23F，未伪造通过结论。

## 4. 数据与 Git 安全

- 验收前 HEAD：`0be0328fba2fbe9a4fc9172c03f5fd87690c91ff`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- database.db 前后均为 SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`。
- 主 Backups 保持 670 files / 65863680 bytes；pet-data.json 不存在。
- 系统 Temp 保持 12 个历史 `grm-abi-probe-*-ud` 目录；未新增、未删除。
- `src/fun-ui` 既有脏子模块未纳入本轮修改；桌宠冻结区零改动。
- 暂存前审计未发现 SaveData、Backups、database.db、pet-data、环境文件、私钥、令牌或大文件。

## 5. 下一步

下一唯一任务：**第23阶段｜App 壳层死筛选镜像与全局筛选事件桥清理**。这是无可见变化的行为保持型清理；只允许处理 `App.vue`、`ResourceView.vue`、定向测试和文档，`GenericResourceView.vue` 必须保持零修改。
