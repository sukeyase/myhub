# 第 1 次：基线检查与私人构建加固

## 目标

建立可重复的测试基线，并从项目配置层面阻止误发布和公开 GitHub 自动更新。

## 具体工作

1. 检查 Git、Node、npm、依赖安装和现有测试状态。
2. `package.json` 增加 `"private": true`。
3. 移除或禁用 `build.publish`，禁止任何自动 publish 配置。
4. 检查 `electron/services/auto-updater.js` 及启动注册，私人构建默认不访问公开 GitHub release。
5. 保留清晰的本地版本信息；不要无理由删除 `electron-updater` 依赖。
6. 建立临时目录/临时数据库测试辅助文件，禁止使用真实 SaveData。
7. 记录基线测试、TypeScript 检查和 Vite build 结果。

## 重点文件

- `package.json`
- `electron/services/auto-updater.js`
- `electron/main.js` 或 updater 注册位置
- `src/tests`、Vitest 配置

## 本次不做

- 不实现活动记录、移动硬盘、导入、文件夹、收藏或推荐。
- 不升级 Electron/Vue/TypeScript 或批量更新依赖。

## 验证

```powershell
npm run test:run
npx tsc --noEmit
npm run build
git remote -v
git config --get push.default
```

## 完成标准

- package 明确为 private；不存在可误触的 GitHub publish 路径。
- 私人构建默认不检查公开 GitHub 更新。
- push URL 仍为 `DISABLED`，push.default 仍为 `nothing`。
- 基线命令结果完整记录在 `results/01-result.md`。

