# S03 Windows 私密导入探针

从作者工作树运行。主任务提供已构建的物理临时副本，包含 S03 主程序、私密窗口、生产渲染器和 Electron 45.3.3 x64 原生依赖。

```powershell
$stage = '<isolated-temporary-root>/stage/green-resources-manager'
node --test docs/myhub-roadmap/S03/probes/import/static.test.cjs
node docs/myhub-roadmap/S03/probes/import/run.cjs $stage
node docs/myhub-roadmap/S03/probes/import/run.cjs $stage --backup
```

在内存里按唯一锚点扩展 S02。真实主进程、Windows 系统存储、独立窗口、见证及原有限制继续生效。合成选择器仅替代 `showOpenDialog`，核对预期的私密父窗、WebContents、主帧地址、用途、模式及合成文件物理身份。

私密窗口验证单条引用、待审及分级、跨块受管导入、重复项、受保护来源跳过、锁后销毁和重新解锁后的目录。普通窗口验证普通读取对照、受保护读取拒绝和桥接隔离。`--backup` 额外通过维护界面制备包含受管媒体的备份，检查新窗口锁定提示，再次解锁并确认目录。

进程退出后扫描独立的私密根、普通库、浏览器缓存和隔离配置目录，检查 UTF-8 和 UTF-16LE 合成标记，并验证加密数据库、受管对象及可选归档。合成原件保留在 `originals`，单独核对保留结果。S02 对照使用独立内容。渲染器自动化脚本只传入中性的名称后缀，完整标记由产品列表显示。

标准输出仅包含阶段名和布尔值。原生进程输出丢弃，受控临时根及阶段记录保留。媒体播放及 Range 行为、档案恢复和完整 G1–G6 需各自验证。
