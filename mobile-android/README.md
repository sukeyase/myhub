# myhub Android

myhub 的原生 Android 客户端。可在同一局域网内配对桌面端，按名称搜索、按类型筛选和分页浏览资源，显示名称、类型和标签。会话保留在手机进程内存中。

## 使用

1. 在 Android 8.0 或更新的设备上安装 APK。将电脑和手机接入同一个局域网。
2. 在桌面 myhub 打开「设置 → 手机连接」，选中手机所在网络的 IPv4 地址并开启服务。
3. 在手机 myhub 填写电脑端显示的完整地址（含端口）和 6 位配对码，点「配对并连接」。
4. 配对成功后会进入「资源库」。在「搜索」按名称或类型查找资源，切回「资源库」可继续浏览全部资源。
5. 在「连接」点「断开连接」可释放当前会话，也可在电脑上关闭手机连接。

连接使用局域网 HTTP，只接受 `10.x.x.x`、`172.16.x.x` 至 `172.31.x.x` 及 `192.168.x.x` 形式的 IPv4 地址。配对码只能使用一次，重新连接时请在桌面端获取新配对码。

## 构建

在 Windows 上使用 JDK 17、Android SDK Platform 34 和 Build Tools 34.0.0。脚本直接调用 SDK 和 JDK 工具，无需 Gradle 依赖。

```powershell
.\build-apk.ps1 -OutputDirectory 'E:\myhub-mobile-build' -JavaHome 'D:\jdk-17'
```

脚本优先从 `ANDROID_HOME` 或 `ANDROID_SDK_ROOT` 查找 SDK，也可传入 `-AndroidSdk`。构建成功后输出已签名并验证过的 `myhub-mobile-0.1.0.apk` 路径。相同的输出根目录沿用同一枚本地测试签名，便于覆盖安装。请保留输出根目录内的签名文件，以便后续更新该测试版本。
