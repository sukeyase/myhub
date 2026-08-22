# 第 4 次：Windows 卷身份枚举服务

## 目标

在 Electron 主进程可靠枚举逻辑卷的稳定身份，为移动硬盘绑定提供底层能力。

## 具体工作

1. 新增 `electron/services/storage-resolver.js` 的卷枚举部分。
2. 获取 driveLetter、Volume GUID/UniqueId、volumeSerial、volumeLabel、BusType、friendlyName。
3. 以卷而不是 PhysicalDisk DeviceID 作为主要识别对象。
4. PowerShell 使用固定脚本模板，不拼接用户输入。
5. 新增 `list-storage-volumes` 和 `get-storage-info-for-path` IPC。
6. 同步所有实际 preload 和 `src/global.d.ts`。
7. 正式日志不打印卷序列号和完整私人路径。
8. 非 Windows 返回明确 unsupported，不崩溃。

## 本次不做

- 不修改资源模型。
- 不弹插盘对话框。
- 不拦截资源打开。

## 验证

- PowerShell 输出解析测试：单卷、多卷、空输出、无权限、非 Windows。
- IPC 参数和返回结构测试。
- test、tsc、build、Electron 手工调用验证。

## 完成标准

- 同一卷换盘符后 stable ID 不变。
- API 不依赖固定 C:/D:/E: 列表。
- 无命令注入和敏感日志。

