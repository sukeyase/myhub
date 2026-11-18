# 参考文件来源

基线提交：a7fb42ff40aee81c0b338643e08bb65b3e0280f1。
本包是后续本地工作的窄范围快照，不宣称基线仓库已包含全部背景改动。

| 交接文件 | 原消费者位置 |
| --- | --- |
| reference-source/ThemeCharacterScene.vue | green-resources-manager/src/components/ThemeCharacterScene.vue |
| reference-source/themeCharacterScene.ts | green-resources-manager/src/utils/themeCharacterScene.ts |
| reference-source/coordinatedCharacterLoop.ts | green-resources-manager/src/utils/coordinatedCharacterLoop.ts |
| reference-source/themeAssetIndex.ts | green-resources-manager/src/utils/themeAssetIndex.ts |
| reference-source/manifest-a.json、manifest-b.json、manifest-d.json | green-resources-manager/public/themes/{a,b,d}/manifest.json |
| assets/{a,b,d}/motion/** | green-resources-manager/public/themes/{a,b,d}/motion/** |

代码按原样保存为参考，不在本次上传中替换仓库的生产代码。它依赖appearance、themeRuntime等现有模块；Dot应检查实际仓库版本再设计接入。当前31PNG均为已有背景工作，不含人物照片或个人资源。
