# 轻量桌宠

在 myhub 的「设置 → 桌宠」中打开桌宠。点击角色会挥手，拖动角色可移动窗口，滚轮可缩放。隐藏后再次打开会保留已确认的缩放。

项目根的 `pet.html` 由 Vite 构建。`src/pet-main.ts` 挂载 `PetView.vue`。视图使用 `AnimatedPetSprite.vue`、指针手势和缩放，以及 `shared/pet-layout.json` 的角色和命中区域尺寸。

桌宠窗口的位置、显示与工作区边界由 Electron 主进程处理。渲染入口读取交互所需的窗口坐标与缩放。旧活动源码已归档，当前产品使用轻量桌宠入口。

