# 第 6 次：异步文件夹候选扫描器

## 目标

替换当前每个子树只取首个匹配文件的同步扫描，提供结构化候选项。

## 具体工作

1. 定义 `ImportScanOptions` 和 `ImportCandidate`。
2. 使用 `fs.promises.readdir({withFileTypes:true})` 异步遍历。
3. 支持 `all-files`、`folders-as-resources`、`launcher-candidates`。
4. 正确实现 `*` 和 `<folder>`。
5. 返回 absolutePath、relativePath、kind、extension、suggestedResourceType、warning。
6. 跳过符号链接循环；无权限目录记录 warning 而非整批失败。
7. 新增 scanner IPC/preload/类型；旧 API 暂时保留兼容。
8. 不在本次修改导入对话框和资源保存。

## 测试夹具

- 根目录多文件、深层多文件、空目录。
- 文件夹候选、通配符、多个 exe、符号链接、无权限目录。
- Windows 中文/空格路径。

## 完成标准

- 全文件策略不漏掉深层匹配项。
- 启动器策略返回候选而不擅自决定导入。
- 大目录扫描不使用同步递归阻塞主进程。

