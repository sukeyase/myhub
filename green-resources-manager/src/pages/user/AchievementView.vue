<template>
  <div class="achievement-view">
    <div class="achievement-content">
      <div class="achievement-header">
        <!-- <div class="test-buttons">
          <button @click="resetAchievementStates" class="test-button reset-button">
            重置成就状态
          </button>
        </div> -->
      </div>
      
      <div class="achievement-body">
        <!-- 成就统计 -->
        <div class="achievement-stats">
          <div class="stat-item">
            <div class="stat-number">{{ unlockedAchievements }}</div>
            <div class="stat-label">已解锁</div>
          </div>
          <div class="stat-item">
            <div class="stat-number">{{ totalAchievements }}</div>
            <div class="stat-label">总成就</div>
          </div>
          <div class="stat-item">
            <div class="stat-number">{{ achievementProgress }}%</div>
            <div class="stat-label">完成度</div>
          </div>
        </div>

        <!-- 成就列表 -->
        <div class="achievement-list">
          <fun-achievement-item
            v-for="achievement in allAchievements"
            :key="achievement.id"
            :achievement="achievement"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { unlockAchievement as _unlockAchievement, setAchievementDefinitionMap } from '../../utils/achievementUtils'
import saveManager from '../../utils/SaveManager.ts'
import  notify  from '../../utils/NotificationService.ts'

import { playInterfaceCue } from '../../utils/interfaceCues'

type AchievementExitResult = { ok: true } | { ok: false; code: string }
type AchievementInitializationOutcome = 'pending' | 'saved' | 'save-failed' | 'initialization-failed' | 'cancelled'

interface AchievementInitializationOperation {
  completion: Promise<void>
  resolveCompletion: () => void
  outcome: AchievementInitializationOutcome
  cancelled: boolean
}

interface AchievementExitLease {
  id: string
  status: 'preparing' | 'ready' | 'committing' | 'retired'
  cancelled: boolean
  initializations: AchievementInitializationOperation[]
  preparePromise: Promise<AchievementExitResult> | null
  commitPromise: Promise<AchievementExitResult> | null
}

interface AchievementExitState {
  lease: AchievementExitLease | null
  retiredAttemptIds: Set<string>
  ended: boolean
  pendingInitializations: Set<AchievementInitializationOperation>
  latestInitialization: AchievementInitializationOperation | null
}

const achievementExitStates = new WeakMap<object, AchievementExitState>()

function getAchievementExitState(view: object): AchievementExitState {
  let state = achievementExitStates.get(view)
  if (!state) {
    state = {
      lease: null,
      retiredAttemptIds: new Set(),
      ended: false,
      pendingInitializations: new Set(),
      latestInitialization: null
    }
    achievementExitStates.set(view, state)
  }
  return state
}

function createAchievementInitializationOperation(): AchievementInitializationOperation {
  let resolveCompletion = () => {}
  const completion = new Promise<void>((resolve) => {
    resolveCompletion = resolve
  })
  return {
    completion,
    resolveCompletion,
    outcome: 'pending',
    cancelled: false
  }
}

function completeAchievementInitializationOperation(
  state: AchievementExitState,
  operation: AchievementInitializationOperation
) {
  if (operation.outcome === 'pending') {
    operation.outcome = operation.cancelled ? 'cancelled' : 'initialization-failed'
  }
  state.pendingInitializations.delete(operation)
  operation.resolveCompletion()
}

function isValidAchievementExitAttemptId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id
}

function retireAchievementExitLease(
  state: AchievementExitState,
  lease: AchievementExitLease,
  endParticipant = false
) {
  lease.status = 'retired'
  lease.cancelled = true
  state.retiredAttemptIds.add(lease.id)
  if (state.lease === lease) state.lease = null
  if (endParticipant) state.ended = true
}


type AchievementKind = 'progress' | 'trigger'

class BaseAchievementType
{
  kind: AchievementKind
  constructor(kind: AchievementKind)
  {
    this.kind = kind
  }
}


class ProgressAchievementType extends BaseAchievementType
{
  target: number 
  constructor(target: number) 
  {
    super('progress')
    this.target = target
  }
}


class TriggerAchievementType extends BaseAchievementType
{
  constructor()
  {
    super('trigger')
  }
}

export class Achievement {
  id: string
  title: string
  description: string
  target: number | null
  group: string
  type: BaseAchievementType
  kind: AchievementKind
  current: number | null
  unlocked: boolean

  /**
   * 是否隐藏
   * 如果隐藏，则显示？？？作为标题，描述部分则显示提示
   */
  isHidden: boolean

  /**
   * 隐藏提示
   * 如果隐藏，则显示提示
   */
  hiddenTip: string

  constructor(
    {
    id,
    title,
    description,
    group,
    type,
    isHidden = false,
    hiddenTip = ''
  }: AchievementOptions) {
    this.id = id
    this.title = title
    this.description = description
    this.group = group
    this.type = type
    this.kind = type.kind
    this.target = type instanceof ProgressAchievementType ? type.target : null
    this.current = type instanceof ProgressAchievementType ? 0 : null
    this.unlocked = false
    this.isHidden = isHidden
    this.hiddenTip = hiddenTip
  }
}

interface AchievementOptions {
  id: string
  title: string
  description: string
  group: string
  type: BaseAchievementType

  isHidden?: boolean
  hiddenTip?: string
}


const allAchievementDefinitions: Achievement[] = [
  // 图片收藏成就
  new Achievement({
    id: 'image_collector_50',
    title: '图片新手',
    description: '收藏50张图片',
    group: 'imageCollector',
    type: new ProgressAchievementType(50)

  }),
  new Achievement({
    id: 'image_collector_100',
    title: '图片爱好者',
    description: '收藏100张图片',
    group: 'imageCollector',
    type: new ProgressAchievementType(100)
  }),
  new Achievement({
    id: 'image_collector_500',
    title: '图片收藏家',
    description: '收藏500张图片',
    group: 'imageCollector',
    type: new ProgressAchievementType(500)
  }),
  new Achievement({
    id: 'image_collector_1000',
    title: '图片大师',
    description: '收藏1000张图片',
    group: 'imageCollector',
    type: new ProgressAchievementType(1000)
  }),

  // 游戏收藏成就
  new Achievement({
    id: 'game_collector_50',
    title: '游戏新手',
    description: '收藏50个游戏',
    group: 'gameCollector',
    type: new ProgressAchievementType(50)
  }),
  new Achievement({
    id: 'game_collector_100',
    title: '游戏爱好者',
    description: '收藏100个游戏',
    group: 'gameCollector',
    type: new ProgressAchievementType(100)
  }),
  new Achievement({
    id: 'game_collector_500',
    title: '游戏收藏家',
    description: '收藏500个游戏',
    group: 'gameCollector',
    type: new ProgressAchievementType(500)
  }),
  new Achievement({
    id: 'game_collector_1000',
    title: '游戏大师',
    description: '收藏1000个游戏',
    group: 'gameCollector',
    type: new ProgressAchievementType(1000)
  }),

  // 视频收藏成就
  new Achievement({
    id: 'video_collector_50',
    title: '视频新手',
    description: '收藏50个视频',
    group: 'videoCollector',
    type: new ProgressAchievementType(50)
  }),
  new Achievement({
    id: 'video_collector_100',
    title: '视频爱好者',
    description: '收藏100个视频',
    group: 'videoCollector',
    type: new ProgressAchievementType(100)
  }),
  new Achievement({
    id: 'video_collector_500',
    title: '视频收藏家',
    description: '收藏500个视频',
    group: 'videoCollector',
    type: new ProgressAchievementType(500)
  }),
  new Achievement({
    id: 'video_collector_1000',
    title: '视频大师',
    description: '收藏1000个视频',
    group: 'videoCollector',
    type: new ProgressAchievementType(1000)
  }),

  // 游戏时长成就
  new Achievement({
    id: 'game_time_1',
    title: '游戏新手',
    description: '游戏时长达到1小时',
    group: 'gameTime',
    type: new ProgressAchievementType(1)
  }),
  new Achievement({
    id: 'game_time_10',
    title: '游戏爱好者',
    description: '游戏时长达到10小时',
    group: 'gameTime',
    type: new ProgressAchievementType(10)
  }),
  new Achievement({
    id: 'game_time_20',
    title: '游戏玩家',
    description: '游戏时长达到20小时',
    group: 'gameTime',
    type: new ProgressAchievementType(20)
  }),
  new Achievement({
    id: 'game_time_50',
    title: '游戏达人',
    description: '游戏时长达到50小时',
    group: 'gameTime',
    type: new ProgressAchievementType(50)
  }),
  new Achievement({
    id: 'game_time_100',
    title: '游戏专家',
    description: '游戏时长达到100小时',
    group: 'gameTime',
    type: new ProgressAchievementType(100)
  }),
  new Achievement({
    id: 'game_time_500',
    title: '游戏大师',
    description: '游戏时长达到500小时',
    group: 'gameTime',
    type: new ProgressAchievementType(500)
  }),
  new Achievement({
    id: 'game_time_1000',
    title: '游戏传奇',
    description: '游戏时长达到1000小时',
    group: 'gameTime',
    type: new ProgressAchievementType(1000)
  }),


  new Achievement({
    id: 'first_login',
    title: '值得纪念的一天',
    description: '首次使用本软件，值得纪念！',
    group: 'firstLogin',
    type: new TriggerAchievementType()
  }),


  new Achievement({
    id: 'serect_click',
    title: '没有人不喜欢美少女吧？',
    description: '点击一次logo，显示美少女的隐藏logo',
    group: 'serectClick',
    type: new TriggerAchievementType(),
    isHidden: true,
    hiddenTip: '也许点击哪里之后可以解锁？'
  }),

  new Achievement({
    id: 'nocturne',
    title: '夜曲',
    description: '在半夜1点之后播放音乐',
    group: 'nocturne',
    type: new TriggerAchievementType(),
    isHidden: true,
    hiddenTip: '唯歌声与月夜相伴...'
  }),

  new Achievement({
    id: 'flash_game_collector',
    title: '老资历',
    description: '添加了一个Flash游戏',
    group: 'flashGameCollector',
    type: new TriggerAchievementType(),
    isHidden: true,
    hiddenTip: '游戏界曾经的辉煌'
  }),

]

const achievementDefinitionMap = new Map(
  allAchievementDefinitions.map(achievement => [achievement.id, achievement])
)
setAchievementDefinitionMap(achievementDefinitionMap)

function playAchievementSoundEffect() {
  playInterfaceCue('achievement')
}


/*
**给外部使用的解锁逻辑
***/
// Moved to src/utils/achievementUtils.ts; re-exported below
export { unlockAchievement } from '../../utils/achievementUtils'
/* OLD IMPL — replaced by achievementUtils.ts
export async function _old_unlockAchievement(achievementId) {
  try {
    const definition = achievementDefinitionMap.get(achievementId)

    if (!definition) {
      console.warn('未找到对应的成就定义:', achievementId)
      return { success: false, reason: 'UNKNOWN_ACHIEVEMENT' }
    }

    const achievementStates = await saveManager.loadAchievementStates()

    if (!achievementStates.unlockedAchievements) {
      achievementStates.unlockedAchievements = new Map()
    }

    const alreadyUnlocked = achievementStates.unlockedAchievements.get(achievementId)

    if (alreadyUnlocked) {
      return {
        success: true,
        alreadyUnlocked: true,
        achievement: definition
      }
    }

    achievementStates.unlockedAchievements.set(achievementId, true)
    achievementStates.lastCheckTime = new Date().toISOString()

    const saveSuccess = await saveManager.saveAchievementStates(achievementStates)

    if (!saveSuccess) {
      return { success: false, reason: 'SAVE_FAILED', achievement: definition }
    }

    playAchievementSoundEffect()
    notify.achievement({
      id: definition.id,
      title: definition.title,
      description: definition.description
    })

    return {
      success: true,
      alreadyUnlocked: false,
      achievement: definition
    }
  } catch (error) {
    console.error('主动解锁成就失败:', error)
    return {
      success: false,
      reason: 'UNEXPECTED_ERROR',
      error
    }
  }
}
*/

export default {
  name: 'AchievementView',
  data() {
    return {
      isLoading: true,
      imageCount: 0,
      gameCount: 0,
      videoCount: 0,
      totalGameTime: 0, // 总游戏时长（秒）
      savedAchievementStates: new Map(), // 存储已保存的成就状态，用于检测新解锁的成就
      achievementStates: allAchievementDefinitions,
      isComponentActive: false,
      achievementNotificationTimers: new Set<ReturnType<typeof setTimeout>>()
    }
  },
  computed: {
    allAchievements() {
      return this.achievementStates
    },
    unlockedAchievements(): number {
      return this.allAchievements.filter(a => a.unlocked).length
    },
    totalAchievements() {
      return this.allAchievements.length
    },
    achievementProgress() {
      if (this.totalAchievements === 0) return 0
      return Math.round((this.unlockedAchievements / this.totalAchievements) * 100)
    }
  },
  methods: {
    prepareExit(id: unknown): Promise<AchievementExitResult> {
      if (!isValidAchievementExitAttemptId(id)) {
        return Promise.resolve({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      }

      const state = getAchievementExitState(this)
      if (state.retiredAttemptIds.has(id)) {
        return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      }
      if (state.ended || !this.isComponentActive) {
        return Promise.resolve({ ok: false, code: 'EXIT_PARTICIPANT_ENDED' })
      }

      if (state.lease) {
        if (state.lease.id === id) {
          return state.lease.preparePromise ?? Promise.resolve({ ok: false, code: 'EXIT_PREPARE_CANCELLED' })
        }
        return Promise.resolve({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      }

      const initializations = Array.from(state.pendingInitializations)
      if (initializations.length === 0 && state.latestInitialization?.outcome !== 'saved') {
        state.retiredAttemptIds.add(id)
        const code = state.latestInitialization?.outcome === 'save-failed'
          ? 'SAVE_FAILED'
          : 'EXIT_INITIALIZATION_FAILED'
        return Promise.resolve({ ok: false, code })
      }

      const lease: AchievementExitLease = {
        id,
        status: initializations.length > 0 ? 'preparing' : 'ready',
        cancelled: false,
        initializations,
        preparePromise: null,
        commitPromise: null
      }
      state.lease = lease

      if (initializations.length === 0) {
        lease.preparePromise = Promise.resolve({ ok: true })
        return lease.preparePromise
      }

      lease.preparePromise = Promise.all(initializations.map(operation => operation.completion)).then(() => {
        if (state.lease !== lease || lease.cancelled) {
          return { ok: false, code: 'EXIT_PREPARE_CANCELLED' }
        }
        if (state.ended || !this.isComponentActive) {
          retireAchievementExitLease(state, lease, true)
          return { ok: false, code: 'EXIT_PREPARE_CANCELLED' }
        }

        if (initializations.some(operation => operation.outcome === 'save-failed')) {
          retireAchievementExitLease(state, lease)
          return { ok: false, code: 'SAVE_FAILED' }
        }
        if (initializations.some(operation => operation.outcome === 'initialization-failed')) {
          retireAchievementExitLease(state, lease)
          return { ok: false, code: 'EXIT_INITIALIZATION_FAILED' }
        }
        if (initializations.some(operation => operation.outcome !== 'saved')) {
          retireAchievementExitLease(state, lease)
          return { ok: false, code: 'EXIT_INITIALIZATION_FAILED' }
        }

        lease.status = 'ready'
        return { ok: true }
      })
      return lease.preparePromise
    },
    abortExit(id: unknown): AchievementExitResult {
      if (!isValidAchievementExitAttemptId(id)) {
        return { ok: false, code: 'INVALID_EXIT_ATTEMPT' }
      }

      const state = getAchievementExitState(this)
      if (state.retiredAttemptIds.has(id)) {
        return { ok: false, code: 'STALE_EXIT_ATTEMPT' }
      }
      if (state.ended || !this.isComponentActive) {
        return { ok: false, code: 'EXIT_PARTICIPANT_ENDED' }
      }

      const lease = state.lease
      if (!lease || lease.id !== id) {
        return { ok: false, code: 'STALE_EXIT_ATTEMPT' }
      }
      if (lease.status === 'committing') {
        return { ok: false, code: 'EXIT_COMMIT_IN_PROGRESS' }
      }

      retireAchievementExitLease(state, lease)
      return { ok: true }
    },
    commitExit(id: unknown): Promise<AchievementExitResult> {
      if (!isValidAchievementExitAttemptId(id)) {
        return Promise.resolve({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      }

      const state = getAchievementExitState(this)
      if (state.retiredAttemptIds.has(id)) {
        return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      }
      if (state.ended || !this.isComponentActive) {
        return Promise.resolve({ ok: false, code: 'EXIT_PARTICIPANT_ENDED' })
      }

      const lease = state.lease
      if (!lease || lease.id !== id) {
        return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      }
      if (lease.status === 'preparing') {
        return Promise.resolve({ ok: false, code: 'EXIT_NOT_PREPARED' })
      }
      if (lease.status === 'committing') {
        return lease.commitPromise ?? Promise.resolve({ ok: false, code: 'EXIT_PARTICIPANT_ENDED' })
      }
      if (lease.status !== 'ready') {
        return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      }

      lease.status = 'committing'
      lease.commitPromise = Promise.resolve().then(() => {
        if (state.lease !== lease || lease.cancelled) {
          return state.ended || !this.isComponentActive
            ? { ok: false, code: 'EXIT_PARTICIPANT_ENDED' }
            : { ok: false, code: 'STALE_EXIT_ATTEMPT' }
        }
        if (state.ended || !this.isComponentActive) {
          return { ok: false, code: 'EXIT_PARTICIPANT_ENDED' }
        }

        this.isComponentActive = false
        this.achievementNotificationTimers.forEach(timerHandle => clearTimeout(timerHandle))
        this.achievementNotificationTimers.clear()
        retireAchievementExitLease(state, lease, true)
        return { ok: true }
      })
      return lease.commitPromise
    },
    async loadAchievementData() {
      const exitState = getAchievementExitState(this)
      if (!this.isComponentActive || exitState.ended || exitState.lease) return

      const operation = createAchievementInitializationOperation()
      exitState.pendingInitializations.add(operation)
      exitState.latestInitialization = operation

      try {
        this.isLoading = true
        console.log('开始加载成就数据...')
        
        const api = (window as any).electronAPI
        const [imgRes, gamesRes, vidRes, animeRes, achievementStates] = await Promise.all([
          api?.sqliteGetPageData?.('images') ?? Promise.resolve({ ok: false }),
          api?.sqliteGetPageData?.('games') ?? Promise.resolve({ ok: false }),
          api?.sqliteGetPageData?.('videos') ?? Promise.resolve({ ok: false }),
          api?.sqliteGetPageData?.('anime-series') ?? Promise.resolve({ ok: false }),
          saveManager.loadAchievementStates()
        ])
        if (!this.isComponentActive || operation.cancelled) {
          operation.cancelled = true
          operation.outcome = 'cancelled'
          return
        }

        const images = (imgRes as any)?.ok ? ((imgRes as any).data ?? []) : []
        const games = (gamesRes as any)?.ok ? ((gamesRes as any).data ?? []) : []
        const videos = [
          ...((vidRes as any)?.ok ? ((vidRes as any).data ?? []) : []),
          ...((animeRes as any)?.ok ? ((animeRes as any).data ?? []) : [])
        ]
        
        // 加载已保存的成就状态
        this.savedAchievementStates = achievementStates.unlockedAchievements || new Map()
        console.log('已加载成就状态:', this.savedAchievementStates.size, '个成就')
        
        this.imageCount = images.length
        this.gameCount = games.length
        this.videoCount = videos.length
        
        // 计算总游戏时长
        this.totalGameTime = this.calculateTotalGameTime(games)
        
        // 更新所有成就
        this.updateAchievementProgress()
        
        // 检测新解锁的成就并发送通知
        await this.checkNewlyUnlockedAchievements(operation)
        if (!this.isComponentActive || operation.cancelled) return
        
        console.log('成就数据加载完成:', {
          图片数量: this.imageCount,
          游戏数量: this.gameCount,
          视频数量: this.videoCount,
          总游戏时长: Math.floor(this.totalGameTime / 3600) + '小时',
          已解锁成就: this.unlockedAchievements
        })
        
      } catch (error) {
        if (operation.outcome !== 'save-failed' && operation.outcome !== 'cancelled') {
          operation.outcome = 'initialization-failed'
        }
        if (this.isComponentActive) {
          console.error('加载成就数据失败:', error)
        }
      } finally {
        completeAchievementInitializationOperation(exitState, operation)
        if (this.isComponentActive) {
          this.isLoading = false
        }
      }
    },
    calculateTotalGameTime(games) {
      let totalSeconds = 0
      games.forEach(game => {
        if (game.playTime) {
          totalSeconds += game.playTime
        }
      })
      return totalSeconds
    },
    updateAchievementProgress() {
      const totalHours = Math.floor(this.totalGameTime / 3600) // 转换为小时
      const currentValuesByGroup = {
        imageCollector: this.imageCount,
        gameCollector: this.gameCount,
        videoCollector: this.videoCount,
        gameTime: totalHours
      }

      this.achievementStates.forEach(achievement => {
        const savedState = this.savedAchievementStates.get(achievement.id)
        const isSavedUnlocked = savedState === true
        
        if (achievement.kind === 'progress') {
          achievement.current = currentValuesByGroup[achievement.group] ?? 0
          const target = achievement.target ?? 0
          achievement.unlocked = isSavedUnlocked || achievement.current >= target
        } else {
          achievement.current = null
          achievement.unlocked = isSavedUnlocked
        }
      })
    },
    async refreshAchievements() {
      await this.loadAchievementData()
    },
    
    // 播放成就解锁音效
    playAchievementSound() {
      playAchievementSoundEffect()
    },
    // 检测新解锁的成就
    async checkNewlyUnlockedAchievements(
      operation?: AchievementInitializationOperation
    ) {
      const exitState = getAchievementExitState(this)
      if (!operation) {
        if (!this.isComponentActive || exitState.ended || exitState.lease) return false

        const admittedOperation = createAchievementInitializationOperation()
        exitState.pendingInitializations.add(admittedOperation)
        exitState.latestInitialization = admittedOperation
        try {
          return await this.checkNewlyUnlockedAchievements(admittedOperation)
        } catch (error) {
          if (admittedOperation.outcome !== 'save-failed' && admittedOperation.outcome !== 'cancelled') {
            admittedOperation.outcome = 'initialization-failed'
          }
          throw error
        } finally {
          completeAchievementInitializationOperation(exitState, admittedOperation)
        }
      }
      if (
        !this.isComponentActive
        || operation.cancelled
        || !exitState.pendingInitializations.has(operation)
      ) return false

      const newlyUnlocked = []
      const currentAchievementStates = new Map()
      
      this.allAchievements.forEach(achievement => {
        const savedState = this.savedAchievementStates.get(achievement.id)
        
        // 如果之前未解锁，现在解锁了，则认为是新解锁的成就
        if (!savedState && achievement.unlocked) {
          newlyUnlocked.push(achievement)
        }
        
        // 记录当前成就状态
        currentAchievementStates.set(achievement.id, achievement.unlocked)
      })
      
      if (!this.isComponentActive || operation.cancelled) return false

      let saveSucceeded: boolean
      try {
        // 即使没有新解锁的成就，也要更新保存的状态（以防数据不同步）
        saveSucceeded = await saveManager.updateAchievementStates(currentAchievementStates)
      } catch (error) {
        operation.outcome = 'save-failed'
        if (this.isComponentActive) {
          console.error('成就状态保存失败:', error)
        }
        return false
      }

      if (saveSucceeded !== true) {
        operation.outcome = 'save-failed'
        return false
      }
      operation.outcome = 'saved'
      if (!this.isComponentActive || operation.cancelled) return false

      const savedAchievementStates = new Map(this.savedAchievementStates)
      currentAchievementStates.forEach((unlocked, achievementId) => {
        savedAchievementStates.set(achievementId, unlocked)
      })
      this.savedAchievementStates = savedAchievementStates

      if (newlyUnlocked.length > 0) {
        console.log('检测到新解锁的成就:', newlyUnlocked.map(a => a.title))
        console.log('成就状态已保存到文件')

        // 只在保存确认后安排本实例的通知；卸载时取消尚未触发的timer。
        newlyUnlocked.forEach((achievement, index) => {
          const timerHandle = setTimeout(() => {
            this.achievementNotificationTimers.delete(timerHandle)
            if (!this.isComponentActive) return

            this.playAchievementSound()
            notify.achievement(achievement)
          }, index * 1000)
          this.achievementNotificationTimers.add(timerHandle)
        })
      }

      return true
    },
    
    // 重置成就状态（用于测试）
    async resetAchievementStates() {
      try {
        // 清空保存的成就状态
        this.savedAchievementStates.clear()
        
        // 重置文件中的成就状态
        const emptyStates = new Map()
        await saveManager.updateAchievementStates(emptyStates)
        
        console.log('成就状态已重置')
        notify.success('成就状态已重置', '下次进入成就页面时会重新检测解锁的成就')
        
        // 重新加载成就数据以触发通知
        await this.loadAchievementData()
      } catch (error) {
        console.error('重置成就状态失败:', error)
        notify.error('重置失败', '无法重置成就状态')
      }
    }
  },
  beforeUnmount() {
    this.isComponentActive = false
    const exitState = getAchievementExitState(this)
    exitState.ended = true
    exitState.pendingInitializations.forEach(operation => {
      operation.cancelled = true
    })
    if (exitState.lease) {
      retireAchievementExitLease(exitState, exitState.lease, true)
    }
    this.achievementNotificationTimers.forEach(timerHandle => clearTimeout(timerHandle))
    this.achievementNotificationTimers.clear()
  },
  async mounted() {
    console.log('成就页面已加载')
    this.isComponentActive = true
    await this.loadAchievementData()
  }
}
</script>

<style scoped>
.achievement-view {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
}

.achievement-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}



.test-buttons {
  margin-top: 12px;
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.test-button {
  padding: 8px 16px;
  background: var(--accent-color);
  color: var(--action-accent-fg);
  border: none;
  border-radius: 6px;
  font-size: 0.9rem;
  cursor: pointer;
  transition: all 0.3s ease;
}

.test-button:hover {
  background: var(--accent-color-dark, #0056b3);
  transform: translateY(-1px);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
}

.test-button.reset-button {
  background: #dc3545;
}

.test-button.reset-button:hover {
  background: #c82333;
}

.achievement-body {
  flex: 1;
  padding: 20px;
  overflow-y: auto;
}

/* 成就统计样式 */
.achievement-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 16px;
  margin-bottom: 32px;
}

.stat-item {
  text-align: center;
  padding: 20px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-color);
  border-radius: 12px;
  transition: all 0.3s ease;
}

.stat-item:hover {
  background: var(--bg-hover);
  border-color: var(--accent-color);
  transform: translateY(-2px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
}

.stat-number {
  font-size: 2rem;
  font-weight: 700;
  color: var(--accent-color);
  line-height: 1;
  margin-bottom: 8px;
}

.stat-label {
  font-size: 0.9rem;
  color: var(--text-secondary);
  font-weight: 500;
}

/* 成就列表样式 */
.achievement-list {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* Full B/module/page selectors keep this consumer-only override out of other themes and routes. */
:global(:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .achievement-view .achievement-stats),
:global(:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .achievement-view .achievement-stats) {
  gap: 0;
  border-bottom: 1px solid var(--border-color);
}

:global(:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .achievement-view .stat-item),
:global(:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .achievement-view .stat-item) {
  padding: var(--spacing-md);
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  transition: none;
}

:global(:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .achievement-view .stat-item:hover),
:global(:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .achievement-view .stat-item:hover) {
  border: 0;
  background: transparent;
  transform: none;
  box-shadow: none;
}

:global(:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .achievement-view .fun-achievement-item),
:global(:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .achievement-view .fun-achievement-item) {
  background: transparent;
  box-shadow: none;
}

:global(:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .achievement-view .fun-achievement-item:hover),
:global(:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .achievement-view .fun-achievement-item:hover) {
  transform: none;
  box-shadow: none;
}

</style>
