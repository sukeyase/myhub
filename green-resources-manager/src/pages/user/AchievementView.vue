<template>
  <div class="achievement-view">
    <div class="achievement-content">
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
import { createAchievementCatalogue } from '../../config/achievementCatalogue'
import { readAchievementSnapshot, projectAchievementProgress, planAchievementPersistence } from '../../utils/achievementSnapshot'

type AchievementExitResult = { ok: true } | { ok: false; code: string }
type AchievementInitializationOutcome = 'pending' | 'saved' | 'unchanged' | 'save-failed' | 'initialization-failed' | 'cancelled'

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


const allAchievementDefinitions = createAchievementCatalogue()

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
      achievementStates: createAchievementCatalogue(),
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
        const api = window.electronAPI
        const snapshot = await readAchievementSnapshot(
          pageId => api?.sqliteGetPageData?.(pageId) ?? Promise.resolve({ ok: false }),
          () => saveManager.loadAchievementStates(),
        )
        if (!this.isComponentActive || operation.cancelled) {
          operation.cancelled = true
          operation.outcome = 'cancelled'
          return
        }

        const { saved, ...metrics } = snapshot
        Object.assign(this, metrics, { savedAchievementStates: saved })
        this.updateAchievementProgress()
        await this.checkNewlyUnlockedAchievements(operation)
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
    updateAchievementProgress() {
      this.achievementStates = projectAchievementProgress(
        this.achievementStates,
        this,
        this.savedAchievementStates,
      )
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

      const { newlyUnlocked } = planAchievementPersistence(
        this.allAchievements,
        this.savedAchievementStates,
      )

      if (!this.isComponentActive || operation.cancelled) return false
      if (newlyUnlocked.length === 0) {
        operation.outcome = 'unchanged'
        return true
      }

      let saveSucceeded: boolean
      try {
        // 成就只从未解锁变为已解锁；空变更不触碰存档，旧窗口也不能把 true 写回 false。
        saveSucceeded = await saveManager.updateAchievementStates(
          new Map(newlyUnlocked.map(achievement => [achievement.id, true])),
        )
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

      this.savedAchievementStates = new Map([
        ...this.savedAchievementStates,
        ...newlyUnlocked.map(achievement => [achievement.id, true] as const),
      ])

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
/* UserView's .user-body scrolls the full achievement list. */
.achievement-view {
  container: achievements / inline-size;
  display: grid;
  inline-size: 100%;
  min-inline-size: 0;
  min-block-size: 0;
  color: var(--text-primary);
}

.achievement-content {
  display: grid;
  min-inline-size: 0;
  min-block-size: 0;
}

.achievement-body {
  min-inline-size: 0;
  min-block-size: 0;
  padding: var(--spacing-lg);
}

.achievement-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--spacing-md);
  margin-block-end: var(--spacing-xl);
  padding-block: var(--spacing-md);
  border-block-end: 1px solid var(--border-color);
}

.stat-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--spacing-sm);
  min-inline-size: 0;
  padding: var(--spacing-sm) var(--spacing-md);
}

.stat-item + .stat-item { border-inline-start: 1px solid var(--border-color); }

.stat-number {
  color: var(--color-primary);
  font-size: clamp(1.5rem, 5cqi, 2.25rem);
  font-weight: var(--font-weight-bold);
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.stat-label {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
}

.achievement-list {
  display: grid;
  gap: var(--spacing-md);
  min-inline-size: 0;
}

@container achievements (max-width: 22rem) {
  .achievement-body { padding: var(--spacing-md); }
  .achievement-stats { grid-template-columns: minmax(0, 1fr); gap: 0; }
  .stat-item { flex-direction: row; align-items: baseline; justify-content: space-between; }
  .stat-item + .stat-item { border-inline-start: 0; border-block-start: 1px solid var(--border-color); }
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
