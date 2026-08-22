# 第 7 次：批量导入服务、预览窗口和公共 tag

## 前置条件

结构化异步扫描器已通过测试。

## 目标

让用户选择整个文件夹、预览候选、添加公共 tag，并安全地批量保存资源。

## 具体工作

1. 新增 `BatchImportRequest`、`BatchImportSummary`。
2. 从 GenericResourceView 抽离 `BatchImportService/useBatchImport`。
3. 扩展 BatchImportDialog：默认全选、搜索/分组、发现/选择计数、公共 tag。
4. 规范化 tag：trim、去空、去重。
5. 规范化路径并检测数据库重复和批次内重复。
6. 使用候选 absolutePath，渲染进程不手写路径拼接。
7. 移动硬盘资源创建时写入 StorageBinding。
8. 整批只保存一次，保存失败回滚内存插入。
9. 各页面使用配置选择扫描策略。

## 本次不做

- 不创建分类文件夹容器。
- 不实现文件夹封面或独立窗口。

## 完成标准

- 用户可一步批量导入并设置公共 tag。
- 游戏/软件候选必须由用户选择。
- 结果明确显示成功、重复、跳过、失败数量。
- test、tsc、build 和 Electron 手工导入通过。

