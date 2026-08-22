# 第 3 次：统一资源引用、精确跳转和活动记录

## 前置条件

迁移框架已通过验收。

## 目标

让首页/最近页能精确打开某个资源，并统一记录 view/open/play/read，为推荐功能提供可靠数据。

## 具体工作

1. 定义 `ResourceReference { resourceId, resourceType, pageId }`。
2. 定义 `ResourceActivity { resourceId, resourceType, pageId, action, occurredAt }`。
3. 使用迁移新增活动记录存储和必要索引。
4. 活动记录设置数量/时间清理上限。
5. 路由支持通过 resourceId 精确定位并打开详情。
6. 打开详情记录 `view`；真实启动/播放/阅读记录对应动作。
7. HomeView、RecentView 先接入精确跳转，但不改变随机推荐算法。
8. 防止一次点击因多个 watcher 重复记录同一活动。

## 本次不做

- 不实现推荐评分。
- 不实现收藏中心。
- 不删除旧 lastPlayed/lastRead 等兼容字段。

## 验证

- 活动 CRUD、清理和去重测试。
- 路由精确打开测试。
- 重启/重新加载后活动仍存在。
- test、tsc、build。

## 完成标准

- 首页和最近页点击卡片能打开准确资源详情。
- 所有主要资源动作产生正确活动类型。
- 旧数据仍能加载。

