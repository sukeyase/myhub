# 游戏引擎、资源菜单与分类选择器：隔离实机验收

完成：2026-10-29 00:38 Asia/Shanghai；owner：/root/terra_menu_r4_and_runtime；parentThreadId：01a16425-eb5d-7801-a4df-5d155ae7e774；deliveryId：9dc23f88-e811-458d-a998-c86b255091eb。

## 结论与边界

PARTIAL / FIX REQUIRED。KRKRZ x64 的一条自有脚本启动、窗口 token、正常退出及冷启统计限定通过；ONS 两次应用启动和一次独立诊断均未观察到 token，原因未定，不能报 ONS 成功。游戏运行中右键显示“启动游戏”，实际触发强制结束确认，是用户可见的菜单含义不一致。资源文件夹右键“在当前页展开”后即时及紧随观察未见子卡，普通展开按钮的冷启正控制则显示了子卡；首现场保留，单次现象不独立证明根因。

本报告只裁定下列实际链路，不把受控 131 项游戏测试、owner 6/6、favorite 3/3 或 Build 结果扩大为全部引擎、所有资源类型或完整项目验收。

## 版本与隔离

- APP 为 .grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager；dist/index.html 的本次 Build 时间为 2026-10-28T15:12:37.2863686Z，主脚本 assets/main-WidYEd2l.js。运行日志两次确认加载该 APP dist；后续 renderer reader 源写入不在此 dist 中，本轮未重建。
- Electron 为指定 clean 29.4.6，GPU 日志 d3d11/nvidia。新根 .grm-workspaces/qa-engine-menu-20261028 创建前确认不存在，仅使用其 temp-data、chromium 与 fixtures。两次应用启动前端口 49323 无监听；首 PID 27072、冷启 PID 34832 均记录使用该 temp-data。截图只 inline。
- 原创 KRKR startup.tjs 117 bytes、原 ONS 0.txt 60 bytes 复制到本根中文空格目录；另创建 64-byte QA 小说.txt。ONS-r2 在新增授权后仅将作者修正版 56-byte 0.txt 复制到本根新 ONS-r2；原 ONS 文件与首次应用日志保留。没有复制历史数据库或打开真实 SaveData/Backups。

## KRKRZ 实际链

通过设置页新建 QA KRKRZ，类型 KRKR、adapter KRKRZ 1.4.0r2、程序 tvpwin64.exe；同时保存 QA ONS Yuri 的对应 adapter 和程序路径。真实“添加游戏”选择自有 startup.tjs 后保存 QA KRKR 测试。启动设置选 QA KRKRZ、directory 相对入口“.”、一个参数 QA 中文 空格及中文空格路径下自有 custom cwd，保存后重开看到这些值。将参数改为 QA discard 后取消；首次启动日志仍记录原参数，证明该次草稿未写。

普通“开始游戏”打开 tvpwin64.exe 的 GRM_KRKRZ_B1_FIXTURE 窗口，窗口正文实际显示同一 token 和关闭提示。进程 PID 17028，parent Electron 27072；当时 Windows 进程命令行显示内容目录、字面 -- 和单个 QA 中文 空格参数；应用日志记录所设 custom cwd。只测了 x64，不泛化其他架构、XP3 或任意游戏。

运行中详情显示运行中与次数 1。此时卡右键仍标“启动游戏”，点击显示“强制结束程序 QA KRKR 测试”确认框；实际选择取消，未确认终止，观察时仍仅有原 PID。此不等于重复启动防抖通过。随后在实际 fixture 窗口点“确定”，日志记录 PID 17028 exit code 0、213 秒、一次 game-process-ended；renderer 保存记录 playTime 211 秒、playCount 1。冷启详情显示 3 分钟及 1 次。两个时长来源不同，按原日志分别记录，不相互替换。

## ONS 首次和 R2

首次通过真实添加游戏选本根 ONS/0.txt，保存并重开启动设置，使用 QA ONS Yuri、directory 相对入口“.”、--font 与本机现有 C:/Windows/Fonts/msyh.ttc 两个参数、资源目录 cwd。普通启动日志记录指定 exe 和 PID 4384；随后该 PID 不存在，窗口列表中没有 ONS 窗口，未观察到 GRM_ONS_YURI_B1_FIXTURE。原 owned ONS 目录仅见 0.txt 60 bytes，没有 stderr/error/log 文件；应用日志未见该 PID 的 exit 或 game-process-ended 行。应用只读配置可证已保存参数，但进程结束前未抓到该次实际 argv，故实际 argv NOT VERIFIED。详情首次观察仍显示“开始游戏”和次数 0。

main 随后根据官方源码单独安排修正 fixture 的 mes 行；作者 fb591c7e-be9c-48e6-9d2a-4c127cee4e1b 停写并交付，APP/N 修正版均 56 bytes。经新授权在本根新建 ONS-r2，使用真实编辑将同一 QA ONS 资源锚点改至 ONS-r2/0.txt；重开看到 directory“.”、原 ONS Yuri adapter、--font 和字体路径、资源目录 cwd 模式。单次普通启动日志记录 PID 30308 和 ONS-r2 cwd；随后该 PID 与窗口均未见，也未观察到 token；日志未见对应 exit/game-process-ended。冷启后详情显示次数 0、时长 0、开始游戏。两次未出现 token 的原因尚未确定。

路径编辑时没有手动改 nameZh，但应用日志由原 nameZh 空变为“0”；仅记实际观察，不归因。该测试没有自行改产品或夹具来绕过失败。

应用冷启检查并正常退出后，依据新增授权对同一官方 exe 用 --root <本根 ONS-r2> --font C:/Windows/Fonts/msyh.ttc 和 ONS-r2 cwd 独立执行一次。PowerShell 记录 LASTEXITCODE=0，stdout/stderr 为空；随后未见 ONS 进程或 token 窗口。此次未捕获独立诊断 PID，返回码不能升级为内容成功，且独立调用不是应用链验收。结果见同前缀 ons-r2-diagnostic.log；未追加其他执行、换字体或改脚本。

## 资源菜单与文件夹

- 游戏：QA KRKR 右键收藏后星标出现、重开菜单为取消收藏；仅收藏筛选后只剩该卡，在筛选内取消收藏后结果为空，退出筛选恢复两张游戏卡。右键编辑 QA KRKR、改名后取消，列表及冷启仍为原名；右键详情指向对应资源。
- 小说：通过真实入口添加本根 QA 小说.txt 为 QA 菜单小说。右键收藏/取消、仅收藏筛选和恢复均观察到相应星标、数量及列表变化；右键详情显示该小说和本根路径。右键编辑打开正确对象、输入简介草稿后取消；未重新打开该简介验证持久值。
- 小说右键加入文件夹→新建 QA 资源文件夹→选择确认后，文件夹显示 1 个子资源；冷启后仍显示 1，小说菜单出现移动/解除文件夹归属。文件夹真实右键包含新窗口、当前页展开、新建子文件夹、移动、编辑、封面、删除，未出现收藏；没有执行删除。
- 右键“在当前页展开”点后即时及紧随画面仍未见子卡；冷启后对同名文件夹右上角普通展开按钮单次点击，左树出现 QA 菜单小说，网格出现子卡；该子卡右键详情显示 QA 菜单小说及所在 QA 资源文件夹。未获取 folderId，folderId NOT VERIFIED；未重复右键动作凑通过。其他资源类型、AudioFolder/VideoFolder 和媒体组真实样本未覆盖。

## 分类选择器

B 主题由真实设置页选择；先启用局部磨砂。通过分类中心创建 QA 分类选择器长名称测试用于检查折行和滚动（仅允许小说），再由小说右键打开“管理所属分类”，勾选确认；重开和冷启后该分类仍被勾选。

既有只读 inline helper 在实际 #/novels/选择器上临时模拟 dark，guard 确认 B/dark/frosted，CSS viewport 1186×763，选择器背景 color(srgb 0.239216 0.270588 0.215686 / 0.88)、文字 rgb(238,240,230)、backdrop-filter blur(18px) saturate(1.12)。图像实际可见深色底、长名称、勾选与按钮；旧白底首屏反例未出现。切到 ordinary 后同 helper 观测 B/dark/ordinary，背景 rgb(61,69,55)、backdrop-filter none；两次 helper 均恢复 auto、exit 0、cleanup confirmed。数值在 picker-observations.json，不包含图像数据。

实际窗口截图 1188×794；一次系统大小菜单及直接拖边尝试后宽度仍为 1188，不能称窄窗通过。当前只有一个自定义分类，没有形成长列表滚动样本；该项 NOT VERIFIED。未做完整 A/B/D、明暗/材质及键盘对比度矩阵。

## 进程与未覆盖

两次 Electron 均 Ctrl+Q，launcher 与日志均 exit 0，托盘/快捷键清理；PIDs 27072、34832、17028、4384、30308 检查时不存在，49323 最终无监听。未终止原有未知归属进程，保留新 QA 根和此前被策略拒绝删除的临时根。

缺工具/缺脚本的完整错误与零统计、重复点击竞态、ONS 窗口及正常退出/计时、KRKR XP3、wrapper/locale、多会话、全部资源和媒体容器、窄窗与长列表滚动、完整主题矩阵及 Windows 打包均 NOT VERIFIED。一次未配置 KRKR 时点击普通入口后未捕获明确提示，仅看到初始次数 0，不将其误记为缺工具测试通过。

证据：首次应用日志 C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/terra-engine-menu-runtime-20261028-app.log；同前缀 terra-menu-r4-runtime-20261028 的 reopen.log、ons-r2-diagnostic.log、picker-observations.json。首日志因本任务命名偏差不在原私件前缀，main 已明确允许保留原件。