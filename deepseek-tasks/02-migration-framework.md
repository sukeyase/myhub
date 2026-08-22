# 第 2 次：版本化数据迁移与测试夹具

## 前置条件

第 1 次已通过验收。

## 目标

建立后续新增字段和表所需的幂等、可备份、可恢复迁移框架。

## 具体工作

1. 审查 better-sqlite3、页面数据和 SaveManager 的初始化/迁移方式。
2. 定义 schema version 的唯一保存位置。
3. 建立按版本顺序执行的 migration runner。
4. 迁移前备份数据库/存档；失败时保留原数据并返回可恢复错误。
5. 重复运行同一迁移不能重复建表、重复插入或破坏数据。
6. 添加临时数据库测试：空库、旧库、重复迁移、迁移失败恢复。
7. 暂不创建活动、磁盘或文件夹业务表，只建立框架和示例空迁移。

## 重点文件

- `electron/database/sqlite.js`
- `src/utils/SaveManager.ts`
- 新增 `electron/database/migrations/*`
- 测试夹具

## 验证

- migration runner 单元/集成测试。
- `npm run test:run`
- `npx tsc --noEmit`
- `npm run build`

## 完成标准

- 可以从旧版本迁移到当前版本并保留全部数据。
- 同一迁移执行两次结果一致。
- 模拟失败后原数据库仍可读取。

