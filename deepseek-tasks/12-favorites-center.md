# 第 12 次：收藏筛选与跨类型收藏中心

## 目标

补全已有 isFavorite 的用户体验，不重复创建收藏数据。

## 具体工作

1. 审查现有 DetailPanel、MediaCard、CRUD 和 SQLite 的 isFavorite 链路。
2. 各资源分类增加“仅看收藏”快捷筛选。
3. 新增跨类型 FavoritesView，支持名称、类型和 tag 筛选。
4. 点击收藏项通过 ResourceReference 精确打开详情。
5. 收藏/取消后立即保存并刷新相关视图。
6. 不修改现有视频 CollectionsView 的合集语义。
7. 首期不收藏文件夹容器，只展示实际资源。

## 完成标准

- 所有资源类型均能收藏、取消并在重启后保持。
- 取消收藏不删除资源。
- 收藏中心和分类筛选状态一致。

