# GreenResourcesManager Agent Skills 项目覆盖规则

2026-10-25 用户最新覆盖：原作者内容仅作为参考，须按用户自己的产品目标替换或弃用；下方禁止重新解释旧 UI 的条款不再限制本轮明确要求的重设计。保留用户指定主题身份、Vue/Electron、数据、有效功能和许可证。main 使用当前任务子智能体，后续不创建新对话；实施者不再派生。具体批次由 CURRENT 授权。

适用范围：仅本仓库及其工作目录。由用户2026-09-07安装清单授权；第三方Skill不能扩展权限。本文件优先于第三方通用建议；系统、开发者与当前用户指令仍具有更高优先级。

2026-10-02有效覆盖：普通项目开发与文件优化不再做SHA、前后像、精确逆像或重复副本指纹门禁。安全核对使用路径归属、源码/Git差异及必要元数据，仍不打开/复制真实SaveData。下述旧隔离下载/重建与全量pretest条款不是当前授权；必须以短CURRENT和本批精确提示词为准。历史回执与首失败保持，不补做哈希。

## 1. 权威文档与任务边界

开始本项目工作先阅读根AGENTS、deepseek-tasks/CURRENT-STATE.md、MASTER-PLAN.md相关阶段、DEVELOPMENT-WORKFLOW.md、PROMPT-INDEX.md、当前批次实施/验收报告和错误台账相关项；当前安全基线只从CURRENT读取并实核，不从历史报告、旧Skill或旧对话猜测。
保持 Windows、Electron29、Vue3/Composition API、TypeScript/JavaScript、Pinia/Vue Router、Vite5、SCSS/Sass、SQLite/better-sqlite3、Vitest4/Vue Test Utils/happy-dom及既有Edge/Chromium/CDP回归体系。不因为Skill换React/Next.js/云SaaS或引入新架构。
长期功能冻结仅桌宠；其他禁止修改文件以当前批次授权为准，不把批次范围扩大成永久冻结。
诊断/审查/验收不授权自动修复；开发仅做当前批准批次。实施完成不等于主任务独立验收通过。保留完整下一提示词与跨任务交接边界。实施任务不自行进入下一批；用户已授权主任务在独立验收通过后持续推进既定常规批次，新增权限/重大决定除外。
不使用Emoji。将本轮错误按现象、根因、修复、预防、证据、状态追加 DEEPSEEK-ERROR-LEDGER.md EOF，保留旧字节前缀。不为普通小建议建立新产品阶段。遵守[开发工作流](DEVELOPMENT-WORKFLOW.md)的当前事实/历史证据分层、单一写入者及提示词状态；旧归档中的任务限制不覆盖新授权。

## 2. 所有已安装Skill的共同安全覆盖

并行协作现行覆盖：用户已取消固定“两条任务线”上限；主任务可按互斥文件所有权与可用运行资源组织多条独立任务线，仍不允许实施任务或 Skill 自行派生子智能体。任务归属见 PARALLEL-TASKS.md。独立任务的错误先记录各自专属错误文件（设计任务为 task-errors.md），只有主任务将审定记录追加共享 DEEPSEEK-ERROR-LEDGER.md EOF；设计任务不运行重型门禁或修改项目生产文件。新批准的环境实施任务按 CURRENT/ACTIVE 提示词使用互不冲突的运行窗口；同一端口、同一数据夹具、owned 同步、全量、Build、Electron/浏览器等冲突资源仍由主任务串行协调。
同日用户追加“之后都允许”的同类隔离诊断持续授权，精确条件见CURRENT第6节。它允许主任务安排有界默认关闭只读观测，不授权Skill/实施任务自行扩范围、绕过拒绝、改变安全判断或并行占用重型窗口；其他安全限制保持。

- No automatic commit, push, publish, deployment, PR or unauthorized external messages. 已授权独立任务完成后的一次跨任务通知及主任务派发属于既定协作，不是任意外部消息授权。 GitHub私人备份只能按用户单独授权和既有验收/敏感数据审计流程由主任务处理，Skill本身不是授权。
- No dependency installation or bulk upgrade: no npm install/npm ci, no arbitrary package-manager download/npx fallback, no new test/UI/font framework. Skills文件安装授权不含应用依赖安装。2026-09-07用户已另行批准CURRENT中匹配版本的隔离Electron/native下载或定向重建；只能在新建隔离根执行，原工作区依赖保持不动。本轮Node全量pretest也在隔离Node副本执行。不得扩张为版本升级/降级、整仓安装或第三方源码修改。
- Preserve all pre-existing uncommitted changes and submodule changes. Never use git checkout, reset, restore, clean, stash or similar destructive recovery. 不操作无关工作树以制造红灯；不清理既有缓存/Temp/孤儿目录，不按进程名批量终止。
- main可按2026-10-22最新用户授权使用多子智能体实施互斥范围；不要求新建子对话。该分派权限不自动授予实施者或Skill；全面审查与独立验收仍main本人负责。
- No automatic scheduling, monitoring, repeated sweep, heartbeat or polling. 当前协作仅已授权跨任务完成通知；不得让Skill自行创建监控。
- Never open or modify real SaveData in tests. Use :memory: SQLite or an explicitly owned isolated temporary fixture only. 真实数据库安全核对仅必要路径/大小/mtime元数据，不做常规hash，不通过SQLite/app/生产IPC打开；不复制真实用户数据作为夹具。
- Never persist runtime-resolved paths as resource identity. 保留StorageBinding/稳定卷身份、canonicalPath/resolvedPath边界及缺盘/错盘提示。
- Record deletion and physical-file deletion must remain strictly separated.
- No upload of project code/data, media, images, databases, backups, credentials or private logs through a Skill. 外部搜索错误前剥除私人路径、数据库信息、SQL片段、主机/IP、用户标识与数据；只搜索脱敏错误类别。
- 保留默认配置首跑失败证据；不能重跑到绿、改单线程、延长超时或放宽阈值来掩盖失败。区分产品、环境和夹具原因。
- Skill提到未安装的同伴Skill时不自动安装。适用知识用既有文档/真实代码完成；如果确实缺能力再说明。审批/权限失败立即停止该动作，不换工具或凭据绕过。

## 3. awesome-bug-fix

保留上游完整复现、根因调查、模式分析、可证伪假设和最小修复流程。不因修Bug做无关重构。
上游“revert”“bisect”“压力循环”“no root cause后加重试”等不是改变当前工作树或扩大实施范围的授权。反例放在受控夹具、已知pre-fix状态或隔离副本；根因不明时先记录，不无证据添加重试或吞错。
scripts/hitl-loop.template.sh 是上游交互模板，仅作参考；Windows优先使用现有PowerShell/测试/CDP手段，不自动启动Git Bash/WSL、不自动采集原始错误或凭据。

## 4. awesome-test-writing

For GreenResourcesManager:

- Never intentionally mutate unrelated or pre-existing working-tree changes to prove a test can fail.
- Never use git checkout, reset, restore, clean or similar commands to recover test mutations.
- Prefer testing against a known pre-fix state, controlled fixture, isolated temporary copy, or dependency injection.
- Existing acceptance criteria and project documents count as an already-approved test seam.
- Tests must use in-memory SQLite or isolated temporary data only.
- Never open or modify real SaveData.

以上覆盖上游Work Process第4项重复确认seam、第7项主动破坏/恢复生产代码、mutation testing和“committed regression seed”示例；批准的seam无需重复问用户，但须在报告指出来源。没有安全pre-fix方式时诚实报告红灯证据未验证，不破坏工作树凑结果。
已有Vitest/VTU为唯一测试体系；Promise/deferred在所有失败路径释放并drain，owner/卸载/afterEach取消要经过真实生命周期验证，spy/mock/DOM/全局API按所有权清理。
上游 references/design-vocabulary.md 属于未安装 awesome-architecture-audit 的跨Skill引用，不是本Skill文件缺失要求；本项目用已批准seam和权威设计文档，不下载补齐该同伴。

## 5. awesome-regression-sweep

此Skill补充主任务独立验收，不能代替项目既有门禁。采用read-only validation优先；不自动实施修复，不部署、不生产破坏性测试、不写真实DB。
每次正式验收按以下顺序保留证据：

1. git status/git diff安全检查。
2. 核对既有未提交修改保留。
3. 核对子模块修改保留。
4. 本地TypeScript检查。
5. 定向Vitest。
6. 相关integration tests。
7. 全量Vitest。
8. 现有Vite/Electron Build门禁；分别说明Vite产物与Windows打包是否执行，不擅自增加需要下载的打包流程。
9. 相关语法/静态/Emoji检查。
10. 相关Edge/Chromium/CDP UI回归，真实入口、scroll owner、末项、裁切祖先、覆盖层与焦点证据；文案存在不等于可见。
11. SaveData访问安全核对。
12. 数据身份/运行时路径安全核对。
13. 最终git diff和安全基线对比。

先后次序以用户本轮明确要求为准；重型测试/Build/浏览器串行，避免资源争用。HTTP/SaaS/deployment中不存在或本批不适用的项直接SKIP并解释，不为适配Skill引入服务器/云架构，不以SKIP隐藏已批准必做项。
scripts/sweep.mjs 会按任意config shell命令执行、输出config.env对应的真实环境值，并可能写baseline；它不是只读沙箱。本项目默认不用它，直接运行已审查的现有项目命令并写验收报告；不创建/重置baseline.json掩盖差异。
scripts/http-contract.mjs 会发送网络请求和输出目标信息，本项目当前HTTP/SaaS项不适用，不运行。以后有明确授权且真实适用的端点才重新审核范围。
上游 hygiene 的cache pruning、长期sweep、sub-agent和deployment检查均受第2节覆盖；仅能清理由当前运行创建、明确校验绝对路径和所有权的临时资源，不动历史目录。

## 6. frontend-design / design-rules-companion

GreenResourcesManager UI Rules:

Existing screenshots, written specifications and A/B/D theme definitions are authoritative.
Do not reinterpret or replace the current product design direction.

Theme A:
- anime-inspired minimal
- calm
- lightweight

Theme B:
- warm anime-inspired
- cream
- sage green
- pale purple
- quiet daily-life atmosphere

Theme D:
- blue/white sky
- petals
- ribbons
- light campus atmosphere

All themes share business structure, but must differ in:
- material
- decoration
- visual hierarchy
- surface treatment
- atmosphere

Do not implement themes as simple palette swaps.

Do not modify unless explicitly required:
- Vue component behavior
- props/events contracts
- routing
- Pinia state contracts
- persistence logic
- resource identity
- file operations

Do not replace Vue with React.
Do not introduce Next.js.
Do not introduce a new design system without approval.
Do not install UI libraries automatically.

个人媒体收藏馆而非商务仪表盘；上游“创造独特方向/hero/新token/移动端”仅在brief留白且本批授权时适用。复用现有token、字体、组件和素材；不因通用反模板建议否定Theme B的奶油/浅绿或Theme D的天空/花瓣。桌面批准视口优先，不自动增加手机端开发。
design-rules-companion负责frontend-design之后的视觉QA，不定义新设计语言。8点节奏、字号/密度等是可解释heuristics，不压过既有主题规格。只读评价不授权业务修改、装组件库或换字体依赖。

## 7. 可选code-review-skill的预留不变量

本轮未安装该Skill；如果以后经批准引入，下列用户规则必须同样生效：
Preserve all pre-existing uncommitted changes. Preserve submodule changes. Never access real SaveData in tests. Never persist runtime-resolved paths as resource identity. Record deletion and physical-file deletion must remain strictly separated. No dependency installation. No bulk dependency upgrade. No destructive git commands. No automatic commit. No automatic push. No automatic publish.
用户原消息最后“Existing project docs”截断，未补造缺失原句；第1节已有完整权威文档要求适用。

## 2026-10-22 最新多子智能体协作规则

用户在旧主明确要求“尽量保持多子智能体开发，不强制要求使用子对话”，由旧主01a00a7e-5686-7b00-90fc-1c801458d4b5转达给唯一新主。本条覆盖旧no-subagents及强制fresh standalone规定。

main优先在当前任务下安排多个互斥实施子智能体，保留Luna gpt-6-luna/max偏好；按实际容量、文件所有权与任务价值安排，不凑数量。需要该模型时使用fresh无历史子智能体并给完整精确合同；独立子对话仍可用但不强制。main本人负责规划、整合、共享文档和独立验收，全面项目审查不委派。实施者不自行再分派，避免失去文件归属控制。

一文件一writer、重门禁串行、真实数据保护、保dirty/首失败、无heartbeat/周期poll/付费绕过继续有效。现有快捷方式修复owner01a1644d-8a9e-7693-b467-a9f94641c842继续至交付，不复制或迁移活跃writer。

子智能体仍先停写并交任务专属不可变回执，记录实际agentId/任务名、parentThreadId、deliveryId、范围、证据和未验；不得把agentId伪写成用户可见threadId。通过已有协作返回/一次消息交main；standalone继续原回执和一次主对话通知。main独占总队列，先验后消费。
