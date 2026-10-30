# ONS path integration design — task errors

2026-10-30；owner `/root/ons_path_integration_design`。

1. 多次把独立文档/源码组合读取时总输出超过functions默认输出预算；随后对准确诊断报告、完整Skill、源码函数/测试case与关键日志分别窄读，未把截断材料当完整验收证据。后续应先限制总预算与每次目标数量。
2. 一次把PowerShell不展开的通配文件字符串直接交rg，返回Windows文件名语法错误；改用rg --files定位准确设计/报告路径后读取，没有写文件或猜测结果。
3. Node latest-v24.x文档URL经web不可用；改读官方nodejs/node固定v24.15.0的doc/api/path.md，未使用当前v26文档冒称v24实测，也未下载/执行源码。

无权限/策略拒绝；无APP/N/QA或共享文档写入，无app/engine/GUI/测试/Build/native/真实数据访问。上述为只读查找/输出安排失误，不是产品失败或新的运行证据。只有main可将审定记录追加共享ledger，本任务不追加。
