# 第 8 次：分类文件夹模型与共享元数据表单

## 目标

建立分类内资源文件夹，并保证其添加窗口与所在分类普通资源窗口共用相同表单实现。

## 具体工作

1. 从 ResourcesEditDialog 抽取 `ResourceMetadataForm.vue`。
2. 普通资源行为和视觉不得回归。
3. 新增 `ResourceFolder` 持久化模型：pageId、resourceType、metadata、tags、physicalFolderPath、defaultOpenMode 等。
4. 子资源新增可选 `parentFolderId`；首期只支持一级文件夹和单一归属。
5. 新增 `ResourceFolderEditDialog`，复用共享表单。
6. 按分类展示作者、开发者、演员等字段；排除播放进度、运行次数等单资源运行字段。
7. 支持创建、编辑、解除子资源归属。
8. 删除文件夹默认不删除子资源和磁盘文件。

## 本次不做

- 不做封面选择器。
- 不做展开和新窗口。

## 完成标准

- 普通添加窗口与文件夹窗口由同一元数据表单驱动。
- 数据迁移兼容旧资源。
- 文件夹 CRUD 和删除语义有测试。

