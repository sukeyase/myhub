# 开发与验收工作流

2026-10-25 用户最新覆盖：后续用当前任务子智能体，不创建新对话；main 亲审/规划/整合/独立验收，Sol 6.1 ultra 设计、Luna max 工程。旧 no-subagents 与强制 standalone 无效。旧作者产品仅参考，旧 UI 保留规则不得阻止按用户需求替换/弃用旧表达；合法归属声明、数据与既有工作仍保护。具体本批范围见 CURRENT 顶部。

更新：2026-10-02。本文是当前有效规则；所有旧覆盖和过程历史完整保存在archive/project-file-optimization-20261002/DEVELOPMENT-WORKFLOW.md。历史不得覆盖当前用户要求。

## 1. 权威与范围

AGENTS → CURRENT → MASTER本批相关段 → PROMPT-INDEX → 实际源码/diff/本批交付/相关错误。只当前入口授权执行，不读历史ACTIVE复活任务。不为每个缺陷、同步或验收器补丁新增产品阶段。维护项不影响证据可信度时登记，不因此冻结全部开发。

## 2. 分工与设计

2026-10-06后续用户要求“按照以前的开发方式”：恢复main安排、设计/预览、项目亲审和独立验收，fresh项目local Luna gpt-6-luna/max写生产、测试、脚本与有界整合；main不继续代码代写。先前main直接开发来自该轮明确授权，保留成果/首失败与自验证，不改称不同owner独立验收；当时收藏四红后来由Luna小修，经R58/types0/C175/owned独立验收，准确当前见CURRENT与主审，不继续沿用“未修”历史状态。2026-10-22已改为main优先多子智能体实施，standalone可选；无心跳/周期poll。最新人类明确要求临时阻断重试：容量/连接失败可在核原操作停止、文件归属和未完成范围后，同模型同批最多两次有界重试，保首失败、不复制活跃writer；权限/安全/策略/真实额度拒绝仍停止相关动作，不换通道/模型/付费绕过。产品测试红灯仍先定位，不重复无变化测试取绿。

前端目标图由主任务生成审核，Luna按已审图/书面合同实施；图不是运行证据。不换Vue/Electron/设计系统。A冷静轻盈，B奶油/鼠尾草/淡紫日常，D蓝白天空/花瓣/蝴蝶结，保留二次元气质；艺术字体/排版需可读并保留语言回退/缩放/阅读器设置。不自动下载字体或依赖。

## 3. 小批次与文件归属

批次明确用户可见成果、真实入口、精确清单、成功/失败/取消/卸载边界及验收要求。一文件一writer；独立线无固定数量上限，但共享文档、重型门禁、同步与运行资源冲突串行。相邻产品问题集中处理；不为并行数扩大白名单。

## 4. 取消常规哈希

普通开发不计算SHA、不制作前后像表、不做精确逆像或反复副本指纹。用当前源码、Git diff、文件归属、针对性测试和真实行为核对。报告无需哈希字段。旧报告/提示/Skill中的哈希仪式不再是前提。依赖锁文件已有integrity等结构保留，不把“不跑哈希”误解成删掉标准依赖信息。

产品R是实现入口，owned Node/Electron只作必要工具链与已审运行副本；不长期把多个副本当独立源码。依赖/native修改必须明确批准，不整目录覆盖，不做无关同步。

## 5. 按风险验证，不重复无变化门禁

先检查实际diff与既有dirty/submodule，再types/本批定向与真实相关integration；阶段组合点集中全量、Build和真实UI。纯文档不跑编译；清死文件采用引用/配置检查与一次renderer Build，不自动开GUI。具体顺序和必要命令以CURRENT当前批次为准。

禁止R执行带rebuild的pretest；直接用既有node node_modules/vitest/vitest.mjs等已审入口。全量默认owned Node；Node/Electron native分开，绝不为跑绿临时安装重建。Build≠安装包验证。首失败保留，不重跑未变化代码到绿、不放宽阈值/timeout/跳过测试/改单线程掩盖问题。

UI要验证真实入口、鼠标/键盘、宽窄、长文案、空/错/加载、滚动末项、裁切、焦点与取消；显示文字/子组件事件≠业务闭环。默认视觉normal GPU/no-preference；reduced-motion仅明确行为线，软件渲染仅标注兼容性线，不强制关GPU。每个结论标源码/受控/真实runtime与NOT VERIFIED。

2026-10-02用户追加：暂时无法视觉验收不能停掉整条开发。只暂停受影响GUI链；主任务继续批准的互斥CODE_ONLY、设计/源码审阅、回执FIFO及不抢前台的工作，待视觉条件恢复再验，不凭静态预览升级视觉通过。用户若明确暂停全部开发，或出现权限/安全阻断，则仍按该边界停，不以此条绕过。

## 6. 安全、失败与清理

真实SaveData/Backups不SQLite/app/IPC打开、不复制、不删除；原文件保留，必要时仅metadata/归属/路径检查，不哈希。保护所有dirty、fun-ui、新成果、许可证/第三方声明、历史seed/temp/workspaces和首失败。只有本批精确批准的退役文件可移入可恢复归档；不全仓按后缀删除。

用户2026-10-07本轮条件授权：既定产品阶段成功完成并由main独立验收关闭后，才提交已审的该阶段文件并推送Git；单项测试/回执/prepare/StageA交付不等于阶段关闭。main先核实remote/branch和提交白名单，排除个人数据、凭据、依赖、临时产物/运行日志，保其它dirty，不git add全仓。缺目标/隐私/权限阻断只停上传，不能借此停普通开发；不是PR/发布或任意外传权限。

除此明确阶段Git例外，无自动安装/升级/下载/重建、commit/push/PR/发布/上传、reset/checkout/restore/clean/stash或付费积分/reset兑换。审批/策略拒绝是停止条件，不换通道绕过。仅桌宠长期冻结，其余按本批授权。

未知根因先最小受控观察，不造新平台、不重试遮错。安全/目标/数据风险停止相关运行；普通产品失败保留且只停依赖链，独立证据可继续。连接、监听、deferred、timer、子进程/临时目录由所有者在失败路径收尾；不按名称杀进程、不清历史目录，删除前检查绝对路径和归属。

## 7. 回执与一次通知

未来每任务写C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/task-completions/<实际taskId-批次-rN>.md唯一不可变回执，private也由批次给绝对路径，消除相对results歧义；已有P/results原件保留并索引，不搬移/改写。含deliveryId、实际taskId/sourceThreadId/owner、parentThreadId、时间、stopWrites、范围、实际运行与未验证、报告/errors路径。不能用parent充自己的ID；主任务创建后主动回填准确ID，不把协调问题抛给用户。

人类用户已通过项目协作条款授权写回执后向主任务01a16425-eb5d-7801-a4df-5d155ae7e774发一次仅deliveryId/path/facts通知，不需每批再问。若工具不可用，回执保留、最终回复同事实，不伪称消息已送达，不换Bridge等通道绕过。实施者不并发写总队列、不另派任务、不心跳/监控/轮询。

主任务在门禁/cleanup结束、收到交付的安全边界和每次最终回复前实际检查队列与目录，按deliveryId去重。PENDING→PROCESSING→ACCEPTED仅在实际验收后；失败FIX、外部阻断BLOCKED、用户暂停PAUSED_USER。准备/设计/同步的限定通过不代表UI或阶段完成。旧HANDLED不自动解释为通过，历史不批量重裁。下一已授权待办在上一个收口后及时开始，不等用户重复说继续。

物理receipt同时检查canonical deepseek-tasks/results/task-completions和已有P/results/task-completions；若按LastWriteTimeUtc cutoff过滤，使用明确UTC DateTime（例如DateTimeOffset解析后UtcDateTime），不能将本地转换的Z字符串DateTime直接比较UTC ticks。解析deliveryId兼容非UUID/反引号/冒号形式，不因本地时间或字段格式得到假0漏件；不因此改写原immutable。

## 8. 简短交付与历史

一批一累计报告/问题表，写目标、变化、实际结果、失败/未验和下一步；不把每条命令变成长交接。CURRENT只当前8节，INDEX只当前/规划入口，队列只当前和历史链接。不可变原件与首失败保留，已完成历史只归档，不复写。共享ledger仅主任务EOF追加，任务错误先专属文件；按相关条目读，不每次全量加载。无额度百分比停线，不兑换reset/积分，真实工具配额拒绝不绕过。除非用户明确要求，不更新Codex memory。

实施与证据已就绪后，路径转义/反引号/段落样式等非阻断排版不延迟停写、immutable和一次parent事实通知。短事实与普通路径已足够交付；必要格式维护登记后处理，不在代码已停写时反复校对报告拖住main验收。已读过且未变化的通用规则/Skill/历史不重载，返修只看准确本批设计、首失败和改动片段。

## 2026-10-22 最新多子智能体协作规则

用户在旧主明确要求“尽量保持多子智能体开发，不强制要求使用子对话”，由旧主01a00a7e-5686-7b00-90fc-1c801458d4b5转达给唯一新主。本条覆盖旧no-subagents及强制fresh standalone规定。

main优先在当前任务下安排多个互斥实施子智能体，保留Luna gpt-6-luna/max偏好；按实际容量、文件所有权与任务价值安排，不凑数量。需要该模型时使用fresh无历史子智能体并给完整精确合同；独立子对话仍可用但不强制。main本人负责规划、整合、共享文档和独立验收，全面项目审查不委派。实施者不自行再分派，避免失去文件归属控制。

一文件一writer、重门禁串行、真实数据保护、保dirty/首失败、无heartbeat/周期poll/付费绕过继续有效。现有快捷方式修复owner01a1644d-8a9e-7693-b467-a9f94641c842继续至交付，不复制或迁移活跃writer。

子智能体仍先停写并交任务专属不可变回执，记录实际agentId/任务名、parentThreadId、deliveryId、范围、证据和未验；不得把agentId伪写成用户可见threadId。通过已有协作返回/一次消息交main；standalone继续原回执和一次主对话通知。main独占总队列，先验后消费。

## 当前多智能体并行与读写冲突处理（2026-10-22）

用户再次直接要求尽量保持多智能体开发，出现读写问题可尝试其它开发架构。main已安排两条互斥实施准备子智能体，同时保留既有快捷方式生产修复owner：
- /root/node_runtime_inventory：Luna/max，仅读既有Node依赖/运行根元数据与配置；仅写results/node-runtime-reuse-inventory-20261022-report.md、同前缀-errors.md及自身唯一回执；零native加载/门禁/GUI/安装。
- /root/ui_diagnostics_inventory：Luna/max，仅读已有Electron/CDP诊断入口；仅写results/ui-diagnostics-reuse-inventory-20261022-report.md、同前缀-errors.md及自身唯一回执；零端口连接/GUI/脚本运行/安装。
- 01a1644d-8a9e-7693-b467-a9f94641c842：原shortcut三叶生产修复唯一writer，不移动、不复制活跃任务。

子智能体身份以协作工具实际返回任务名登记，不伪造用户可见threadId；回执记录可获得的实际agentId/任务名。main独占shared、整合审阅和重门禁，不委派已要求亲自完成的全面审查。

默认架构：共享当前APP、精确互斥文件，一文件一writer。若同文件依赖或观察到读写冲突，先冻结该文件并串行；若必须隔离，再按项目safe baseline条件在项目内已审位置建立独立工作区，包含所需dirty成果而非仅旧HEAD，交精确文件包/差异，由单一Luna集成者整合、main独立验收。不得覆盖已有dirty、迁移真实数据、默认删除旧根或重建共享native依赖。技术读写问题可调整架构，权限/安全/配额拒绝仍不得换路径通道绕过。

## 2026-10-23 设计模型与视觉优先级
用户直接要求“涉及设计这些问题就交给6.1sol ultra”。视觉设计/主题配色/图标/模块连贯性由当前子智能体/root/theme_b_design（gpt-6.1-sol/ultra，fresh无历史）负责。main负责需求把关、整合、独立源码及真实视觉验收；工程实施仍优先Luna/max。该条覆盖旧main必须亲自设计的模型分工，但不委派main独立验收或允许实施者抢共享写权。
设计唯一域：design-previews/theme-b-cohesion-20261023、design-theme-b-sol-cohesion-20261023.md、results/theme-b-sol-design-20261023-report/errors.md与自身receipt；APP生产/tests/tools不写。先交完整页面组预览与精确实施合同，保持模块整体，减少碎白底，B素材符合主题。现有自制2.5D取消/WPE预留不变。
工具落实已主验：项目MCP配置被codex mcp get识别为enabled；官方1.9.0实际list_pages/snapshot/console/固定evaluate四调用通过，自身server退出0。当前会话无动态工具热加载证明，直接标准协议smoke已连接隔离Electron；通用evaluate未对Codex开放。真实B白底computed证据mcp-b-material-first-20261023.json已交设计者。Node独立快照79pass，工具扩展到此停止，转视觉工作。

## 2026-10-23 连续开发与子智能体轮换
用户直接授权继续开发，不在普通批次后反复等待确认；需要的常规操作已允许。此授权不绕过工具强制拒绝、真实数据边界或不可确认的安全范围。
保持互斥多线。用户最新改为按任务边界轮换，不设固定时间；同批设计/实施/小返修可由原智能体连续完成，仅任务完成、切换独立领域或上下文明显变长时收口。到安全边界先stopWrites/immutable/准确交接再派fresh agent，不中途丢写入或复制活跃writer。新agent使用无历史上下文，只提供目标/白名单/源证据/首失败/剩余工作。完成的node_runtime_inventory与ui_diagnostics_inventory不再接新批；theme_b_design仅完成本设计包后退休。设计仍6.1sol/ultra，工程Luna/max，main亲审整合验收。

2026-10-23澄清：只读Git status/diff属于保护现有dirty的正常检查；禁止Git写操作。旧批zero Git不再作为拒绝只读检查的理由，原记录保留。

## 2026-10-28 用户最新验收模型分工
真实视觉验收及测试执行改由当前任务下 GPT-6.1 Terra / max 子智能体负责；main负责需求把关、源码审查、整合与共享文档，设计Sol6.1 ultra、工程Luna max保持。此条覆盖旧main必须亲自执行全部GUI/门禁的要求。实施与验收分离，GUI/重门禁由唯一验收owner串行；不重复无变化测试，先核已有证据并补未验项；不新建对话、不碰真实SaveData、不改生产/tests/tools来刷绿。

## 2026-10-29 阶段GitHub备份授权
用户明确重申每完成一个阶段推送一次，并授权当前未完成状态备份。main负责阶段收口后的源码与协调记录备份、实际push与远端commit核验，不再按旧禁止自动push条款等待重复授权。备份使用明确开发/备份分支，不强推或覆盖主分支；排除个人数据、凭据、依赖、运行根和安装包。阶段通过与WIP状态准确注明。当前开发暂停不因备份授权自动恢复。
