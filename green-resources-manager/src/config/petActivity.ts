/**
 * 桌宠活动总开关（Round 5B-Fix 9 Lite / Fix 10 Lite）
 *
 * 当前阶段桌宠收敛为“仅显示版本”：
 *   - 收益 / 金币 / 好感度 / 商店 / 背包 / 规则 / 状态衰减 / 资源统计 / 互动行为
 *     全部推迟到桌面端开发最后阶段处理；
 *   - 关闭时：不加载资源统计、不启动收益定时器、不产生收益、不调用 savePetData、
 *     不修改 coins / lastEarningsTime；
 *   - UI 中的收益 / 商店 / 背包 / 好感度等入口隐藏或禁用。
 *
 * 唯一事实来源：`shared/pet-layout.json` 的 `activityEnabled` 字段
 * （主进程与渲染进程共享同一份布局/活动配置，禁止散落互相矛盾的数值）。
 * 最后阶段将该字段改为 `true` 即可重新启用全部活动功能。
 * 桌宠的显示（窗口打开 / 角色显示 / 透明无边框 / 显示隐藏关闭 / 拖动 / 单实例）不受此开关影响。
 */
import petLayout from '../../shared/pet-layout.json'

export const PET_ACTIVITY_ENABLED = petLayout.activityEnabled
