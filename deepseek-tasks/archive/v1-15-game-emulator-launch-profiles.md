# 第 15 次：游戏模拟器启动配置（KRKR 与 ONS）

## 背景与目标

当前游戏启动链路支持直接启动 Windows 可执行文件、快捷方式、Flash/Ruffle 和 Locale Emulator。游戏的 `engine` 字段仅用于资料标记；即使选择了 `Kirikiri / 吉里吉里`、`Kirikiri Z` 或 `ONScripter`，也不会自动改用对应模拟器。

本阶段原生实现可复用的游戏模拟器启动配置，并首批支持：

- KRKR/Kirikiri 兼容的 Windows 模拟器。
- ONS/NScripter/ONScripter 兼容的 Windows 模拟器。
- 用户自行安装或提供模拟器，本项目不下载、捆绑、复制或分发模拟器及游戏数据。

本阶段不包含 Android Kirikiroid2、Android ONS 应用、ADB、手机投屏或远程控制。如以后需要，必须单独立项。

## 开工前检查

1. 阅读 `DEEPSEEK_DEVELOPMENT_SPEC.md`、`PRIVATE_ROADMAP.md` 和本任务全文。
2. 检查当前 `git status`、HEAD、push 保护及前 14 阶段验收状态。
3. 实际梳理以下链路，不得假设旧字段结构：
   - `src/configs/resources/game.ts`
   - 游戏编辑表单与设置页面
   - 游戏卡片、详情页、右键菜单的全部启动入口
   - `src/composables/game/useGameManagement.ts`
   - `src/utils/ResourceActionHandlers.ts`
   - `electron/services/game-process.js`
   - preload、IPC、`src/global.d.ts`
   - 第 5 阶段路径解析和打开前守卫
4. 先提交编码前报告，列出模型、迁移、兼容策略、预计文件和测试，再开始编码。

## 数据模型与旧数据兼容

### 模拟器配置

建立明确类型的 `GameEmulatorProfile`，至少包含：

- `id`：稳定唯一 ID。
- `name`：用户可见名称。
- `kind`：严格白名单 `krkr | onscripter | custom`。
- `executablePath`：模拟器可执行文件的规范路径。
- `executableStorageBinding`：模拟器位于移动硬盘时使用的稳定卷绑定。
- `argumentTemplate`：字符串数组，每一项是一个独立参数，禁止保存为拼接后的 shell 命令。
- `workingDirectoryMode`：`game-directory | emulator-directory | custom`。
- 可选的自定义工作目录及其 StorageBinding。
- 创建和更新时间。

配置持久化必须有 Repository、事务及旧数据兼容。不得让 `kind`、profile ID 或用户文本成为 SQL 表名。不得破坏 `settings`、`user` 和已有资源表映射。

### 单个游戏的启动配置

游戏资源至少增加：

- `launchMode`：`direct | locale | emulator`，旧数据缺失时默认为 `direct`。
- `emulatorProfileId`：仅 `emulator` 模式使用。
- `launchTargetPath`：传给模拟器的游戏目录、脚本或数据文件；为空时可按经过文档化的规则回退到 `resourcePath`。
- `launchTargetStorageBinding`：目标与 `resourcePath` 不同时使用；不得把临时解析路径写回模型或数据库。
- 可选 `extraArguments`：字符串数组，不允许原始命令行字符串。

`engine` 继续作为游戏资料字段，不能仅凭引擎名称静默改变旧游戏的启动方式。可以在用户新建配置时提供建议，但必须由用户确认。

## 参数模板

首批允许以下占位符：

- `{gamePath}`：解析后的游戏目标完整路径。
- `{gameDir}`：游戏目标所在目录；目标本身是目录时等于目标目录。
- `{gameName}`：游戏名称，仅作为一个参数值。
- `{emulatorDir}`：模拟器所在目录。

要求：

1. 模板必须解析为参数数组并直接传给 `spawn(executable, args, { shell: false })`。
2. 禁止通过 `cmd /c`、PowerShell、字符串拼接或 `shell: true` 启动。
3. 未知占位符、空 executable、非法 working directory 必须在启动前返回公开错误码。
4. 路径含中文、空格、括号、`&`、单引号和双引号时必须保持为单个正确参数。
5. UI 必须展示最终参数预览，但日志和公开错误不得泄露不必要的用户绝对路径。
6. 提供可编辑的默认模板建议，不把某一个模拟器版本的参数格式硬编码为所有实现都通用：
   - KRKR：默认建议 `["{gamePath}"]`。
   - ONScripter：默认建议可配置为 `["-r", "{gameDir}"]`。

## 路径解析与打开前守卫

1. 模拟器可执行文件、游戏目标和自定义工作目录都必须先经过第 5 阶段的统一解析与可用性守卫。
2. 同一次启动最多显示一个插盘/重绑定协调流程；不得形成 Coordinator 自等待。
3. 盘未插入、插错盘、卷换盘符和重新绑定行为必须与普通资源一致。
4. 重绑定必须使用真实 `expectedOldBinding` 乐观并发。
5. 临时 `resolvedPath` 仅存在于当前启动操作中，不得写回游戏、profile、playlist、数据库或 JSON。
6. 路径穿越、非文件 executable、非目录 working directory、目标不存在必须返回稳定公开错误码。
7. 模拟器 profile 已删除或损坏时，游戏条目仍可编辑、改回直接启动，不得导致页面无法加载。

## Electron 启动与进程管理

1. 新建统一的 `launchGameAction`/启动请求结构，直接启动、Locale Emulator 和模拟器启动共享守卫、结果和统计入口。
2. IPC 参数必须白名单校验；Renderer 不得直接传任意 executable 加任意 shell 命令。
3. KRKR/ONS 启动时跟踪真实模拟器子进程 PID，并关联到发起启动的游戏 resource key。
4. 同一个模拟器允许先后或并行启动不同游戏；进程统计必须按本次 PID 归属，不能只按模拟器 exe 名称判断。
5. 结束某个游戏时只终止该游戏记录的进程树。禁止因为多个游戏共用模拟器而按 exe 名称杀死所有模拟器实例。
6. 启动失败不得增加 playCount、visitedSessions 或时长；成功确认后才能写活动记录。
7. 模拟器快速派生子进程并退出父进程时，应在有界时间内接管可识别的子进程；无法可靠识别时明确记录限制，禁止误认其他实例。
8. 所有监听器、轮询和 timeout 在成功、失败、取消、窗口销毁时清理。

## 用户界面

### 设置页

增加“游戏模拟器”设置区域：

- 新增、编辑、复制、删除 profile。
- 选择模拟器可执行文件。
- 选择 KRKR、ONScripter 或自定义类型。
- 编辑参数数组/模板和工作目录模式。
- 保存前验证并提供“测试配置”；测试不得启动真实游戏，可执行参数解析与可执行文件存在性检查。
- 删除正在被游戏引用的 profile 时显示引用数量，要求用户先改绑或明确确认；不得留下无法解释的静默变化。

### 游戏编辑窗口

- 选择直接启动、转区启动或模拟器启动。
- 模拟器模式选择 profile 和游戏目标。
- 显示参数预览及配置缺失提示。
- KRKR/ONS 目标可以是目录或相应脚本/数据文件，不再强制只选择 `.exe`。
- 旧游戏编辑时保持原来的直接启动模式，不自动迁移。

### 启动入口

游戏卡片、详情页、右键菜单、搜索、最近使用、收藏、推荐和文件夹内的全部启动入口必须走同一个安全启动服务，禁止出现绕过守卫的旧入口。

四种语言补齐配置、验证、缺失 profile、错误模拟器、目标不可用、启动失败及进程退出文案。

## 测试要求

测试不得启动真实模拟器，不得访问真实 SaveData。使用 mock child process、临时目录和临时数据库。

至少覆盖：

1. 旧游戏缺少新字段时仍为 `direct`，保存后兼容。
2. profile CRUD、事务、引用检查、并发更新和非法 kind。
3. KRKR、ONS 默认模板及自定义模板展开。
4. 中文、空格、引号、`&` 等路径作为独立参数传入，始终 `shell: false`。
5. 未知占位符、字符串命令、非数组参数和非法工作目录被拒绝。
6. executable、目标和工作目录的 StorageBinding 解析、插盘、换盘符、重绑定和失败。
7. `resolvedPath` 不写回数据库和模型。
8. 同一模拟器同时启动两个游戏时 PID 和统计不串线。
9. 结束一个实例不终止另一个共用模拟器的实例。
10. 启动失败、快速退出、子进程接管、超时和清理。
11. 所有 UI 启动入口都调用统一 guarded action。
12. preload、IPC 和 `global.d.ts` 契约一致。
13. 四种语言 key 完整。
14. settings/user 和资源表白名单不受影响。

## 验证命令

```powershell
npm run test:run
npx tsc --noEmit --pretty false
npm run build
git diff --check
```

对所有新增或修改的 Electron JavaScript 文件运行 `node --check`。全量测试至少连续运行两次，以发现进程和 timeout 测试的不稳定性。

手工 Electron 验证必须使用专门准备的测试目录和测试程序，不得使用用户真实游戏或 SaveData。若机器上没有 KRKR/ONS 模拟器，必须写为“未进行真实模拟器验证”，不能把 mock 测试报告成真实验证。

## 完成标准

- 用户可以配置 Windows KRKR 或 ONScripter 模拟器，并为单个游戏选择对应 profile 和目标。
- 所有入口通过统一守卫安全启动，移动硬盘行为一致。
- 参数不经过 shell，路径和参数边界正确。
- 多游戏共用模拟器时进程、结束操作和统计互不干扰。
- 旧游戏和旧设置兼容。
- 自动测试、构建及安全检查通过。
- 完成报告保存至 `deepseek-tasks/results/15-result.md`。
- 不开始第 16 阶段。
