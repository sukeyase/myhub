/**
 * achievementUtils — 成就解锁逻辑（从 AchievementView.vue 抽取）
 *
 * 提供 unlockAchievement 函数，供 GlobalAudioPlayer 等组件调用。
 * AchievementView.vue 会在初始化后调用 setAchievementDefinitionMap 注册定义。
 */
import saveManager from './SaveManager'
import notify from './NotificationService'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let achievementDefinitionMap: Map<string, any> | null = null

/** AchievementView 挂载后调用，注册成就定义映射 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function setAchievementDefinitionMap(map: Map<string, any>): void {
  achievementDefinitionMap = map
}

/** 供外部使用的解锁逻辑 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function unlockAchievement(achievementId: string): Promise<{ success: boolean; reason?: string; alreadyUnlocked?: boolean; achievement?: any }> {
  try {
    if (!achievementDefinitionMap) {
      console.warn('成就定义未初始化')
      return { success: false, reason: 'DEFINITIONS_NOT_READY' }
    }

    const definition = achievementDefinitionMap.get(achievementId)
    if (!definition) {
      console.warn('未找到对应的成就定义:', achievementId)
      return { success: false, reason: 'UNKNOWN_ACHIEVEMENT' }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const achievementStates: any = await saveManager.loadAchievementStates()
    if (!achievementStates.unlockedAchievements) {
      achievementStates.unlockedAchievements = new Map()
    }

    const alreadyUnlocked = achievementStates.unlockedAchievements.get(achievementId)
    if (alreadyUnlocked) {
      return { success: true, alreadyUnlocked: true, achievement: definition }
    }

    achievementStates.unlockedAchievements.set(achievementId, true)
    achievementStates.lastCheckTime = new Date().toISOString()

    const saveSuccess = await saveManager.saveAchievementStates(achievementStates)
    if (!saveSuccess) {
      return { success: false, reason: 'SAVE_FAILED', achievement: definition }
    }

    notify.achievement({
      title: definition.title || achievementId,
      description: definition.description || '',
      icon: definition.icon || '',
    })

    return { success: true, alreadyUnlocked: false, achievement: definition }
  } catch (error) {
    console.error('成就解锁失败:', error)
    return { success: false, reason: 'UNLOCK_ERROR' }
  }
}
