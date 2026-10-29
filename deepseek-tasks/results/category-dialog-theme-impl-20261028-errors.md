# 分类编辑弹窗主题修复错误记录

2026-10-28；owner /root/category_dialog_theme_impl。只记录本任务的命令/源码复核失误；未改动白名单以外文件。

## E001 合并读取造成返回内容裁短

首次并行读取多个长协调文件和全局搜索结果，工具输出达到上限。之后按文件和精确命中拆分读取，确认完整设计、相关状态和主题 token 后才实施。未把被裁短的片段当作完整证据。

## E002 ParentSelector 初次路径猜测错误

先尝试读取错误位置 src/components/category/ParentSelector.vue，该文件不存在。由真实 import 确认实际路径为 src/components/category/center/ParentSelector.vue，并据此核对 class。没有写入错误路径。

## E003 只读 PowerShell/exec 复核命令语法错误

一次在 foreach 语句块后直接接管道，PowerShell 报语法错误；另一次 JavaScript 模板字符串中的反引号与 PowerShell 内容冲突，exec 在调用命令前报语法错误。改为简单逐项输出和不含嵌套反引号的命令后完成只读复核。

## E004 首次 apply_patch hunk 未匹配

首个补丁未覆盖旧 scoped block 后续规则，apply_patch 拒绝 hunk；工具没有改动文件。之后确认目标文件原始编码/换行，再按唯一 <style scoped> 边界同步替换两叶，保留边界外源码。

## E005 图标无图标项的状态级联顺序

首轮源码静态复核发现无图标按钮 base 规则排在共享 hover/selected 规则之后，可能覆盖其状态外观。写回前/验收前追加了位于 base 后方的 hover、selected 与 selected:hover 规则，并把无颜色项选中文字固定为 primary text。修正已同步两叶；未运行测试或 GUI。