# ONS path implementation — task errors

2026-10-30；owner `/root/ons_path_impl`；parent `01a16425-eb5d-7801-a4df-5d155ae7e774`。

1. 初次用宽泛 ONS/报告正则枚举结果过多；改用固定文件名定位后读取准确设计、错误记录和回执。没有把截断输出当完整依据。
2. 首次尝试从全局 Skill 目录读取 awesome-bug-fix，路径不存在；按项目安装位置读取完整 Skill，并遵循 `AGENT-SKILLS-PROJECT-RULES.md` 的覆盖。无文件修改。
3. 首次组合测试补丁上下文不匹配，被 patch 工具拒绝且未修改文件；按准确现有测试边界拆成小补丁后应用。
4. Main 首次源审指出盘符根字符串比较会把正斜线与反斜线根表示判作不同；根因是比较了 `parse().root` 的原样字符串。已在首回执前改为比较盘符字母与冒号（大小写不敏感），保留原 custom cwd，并由现有混合斜线同目录规格覆盖。未执行测试。
5. 检查官方构建路径时尝试读取不存在的仓库顶层 `Makefile`（404）；随后核对固定 v0.7.6 的 CMake 配置和 `BaseReader.h` 条件定义，未下载或执行源代码。

以上均未造成白名单外修改或产品运行；没有测试、types、Build、引擎、应用、GUI、native、安装、下载执行、真实数据或 Git 写入。共享 `DEEPSEEK-ERROR-LEDGER.md` 未修改，待 main 审定。
