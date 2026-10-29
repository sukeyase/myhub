<template>
  <div class="grm-desktop-statistics">
    <div class="grm-desktop-statistics__content">
      <div class="grm-desktop-statistics__body">
        <!-- 时间统计 -->
        <div class="grm-desktop-statistics__section">
          <h5 class="grm-desktop-statistics__section-title">时间统计</h5>
          <div class="grm-desktop-statistics__time-list">
            <div class="grm-desktop-statistics__time-row">
              <div class="grm-desktop-statistics__time-copy">
                <div class="grm-desktop-statistics__time-label">第一次使用时间</div>
                <div class="grm-desktop-statistics__time-value">{{ formatJoinDate }}</div>
              </div>
            </div>
            <div class="grm-desktop-statistics__time-row">
              <div class="grm-desktop-statistics__time-copy">
                <div class="grm-desktop-statistics__time-label">本次登录时间</div>
                <div class="grm-desktop-statistics__time-value">{{ formatCurrentLogin }}</div>
              </div>
            </div>
            <div class="grm-desktop-statistics__time-row">
              <div class="grm-desktop-statistics__time-copy">
                <div class="grm-desktop-statistics__time-label">上一次登录时间</div>
                <div class="grm-desktop-statistics__time-value">{{ formatLastActive }}</div>
              </div>
            </div>
            <div class="grm-desktop-statistics__time-row">
              <div class="grm-desktop-statistics__time-copy">
                <div class="grm-desktop-statistics__time-label">总使用时长</div>
                <div class="grm-desktop-statistics__time-value">{{ formatTotalUsageTimeWithSession }}</div>
              </div>
            </div>
            <div class="grm-desktop-statistics__time-row">
              <div class="grm-desktop-statistics__time-copy">
                <div class="grm-desktop-statistics__time-label">本次会话时长</div>
                <div class="grm-desktop-statistics__time-value">{{ formatCurrentSessionTime }}</div>
              </div>
            </div>
          </div>
        </div>

        <!-- 登录日历 -->
        <div class="grm-desktop-statistics__section">
          <h5 class="grm-desktop-statistics__section-title">登录日历</h5>
          <div class="grm-desktop-statistics__calendar">
            <div class="grm-desktop-statistics__calendar-header">
              <button type="button" aria-label="上一个月" @click="previousMonth" class="grm-desktop-statistics__calendar-nav">
                ‹
              </button>
              <h6 class="grm-desktop-statistics__calendar-title">{{ currentMonthYear }}</h6>
              <button type="button" aria-label="下一个月" @click="nextMonth" class="grm-desktop-statistics__calendar-nav">
                ›
              </button>
            </div>
            <div class="grm-desktop-statistics__calendar-grid">
              <div class="grm-desktop-statistics__weekday" v-for="day in weekdays" :key="day">{{ day }}</div>
              <div
                v-for="day in calendarDays"
                :key="day.key"
                :class="['grm-desktop-statistics__day', {
                  'is-other-month': !day.isCurrentMonth,
                  'is-today': day.isToday,
                  'is-checked': day.isChecked,
                  'is-current-month': day.isCurrentMonth
                }]"
              >
                <span class="grm-desktop-statistics__day-number">{{ day.day }}</span>
                <span v-if="day.isChecked" class="grm-desktop-statistics__check-mark"><AppIcon name="check" decorative size="10" /></span>
              </div>
            </div>
            <div class="grm-desktop-statistics__calendar-stats">
              <div class="grm-desktop-statistics__calendar-stat">
                <span class="grm-desktop-statistics__calendar-number">{{ totalCheckDays }}</span>
                <span class="grm-desktop-statistics__calendar-label">总登录天数</span>
              </div>
              <div class="grm-desktop-statistics__calendar-stat">
                <span class="grm-desktop-statistics__calendar-number">{{ currentMonthCheckDays }}</span>
                <span class="grm-desktop-statistics__calendar-label">本月登录</span>
              </div>
              <div class="grm-desktop-statistics__calendar-stat">
                <span class="grm-desktop-statistics__calendar-number">{{ currentStreak }}</span>
                <span class="grm-desktop-statistics__calendar-label">连续登录</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 媒体数量总览 -->
        <div class="grm-desktop-statistics__section">
          <h5 class="grm-desktop-statistics__section-title">媒体数量总览</h5>
          <div class="grm-desktop-statistics__media-counts">
            <div
              class="grm-desktop-statistics__media-count"
              :class="{ 'grm-desktop-statistics__media-count--loading': isLoading }"
              v-for="stat in mediaStats"
              :key="stat.type"
            >
              <fun-statistic
                :value="stat.count"
                :label="stat.label"
                :icon="stat.icon"
                :loading="isLoading"
              />
            </div>
          </div>
        </div>

        <!-- 游戏数据总览 -->
        <div class="grm-desktop-statistics__section">
          <h5 class="grm-desktop-statistics__section-title"><AppIcon name="game" decorative size="18" /> 游戏数据总览</h5>
          <div class="grm-desktop-statistics__detail-grid grm-desktop-statistics__detail-grid--four">
            <div class="grm-desktop-statistics__detail-item">
              <fun-statistic
                :value="gameStats.count"
                label="游戏总数"
                icon="chart"
                :loading="isLoading"
              />
            </div>
            <div class="grm-desktop-statistics__detail-item">
              <fun-statistic
                :value="gameStats.storage"
                label="空间占用"
                icon="software"
                :loading="isLoading"
              />
            </div>
            <div class="grm-desktop-statistics__detail-item">
              <fun-statistic
                :value="gameStats.totalTime"
                label="总游戏时长"
                :loading="isLoading"
              />
            </div>
            <div class="grm-desktop-statistics__detail-item">
              <fun-statistic
                :value="gameStats.playedCount"
                label="已启动游戏"
                :loading="isLoading"
              />
            </div>
          </div>
        </div>

        <!-- 图片数据总览 -->
        <div class="grm-desktop-statistics__section">
          <h5 class="grm-desktop-statistics__section-title"><AppIcon name="manga" decorative size="18" /> 图片数据总览</h5>
          <div class="grm-desktop-statistics__detail-grid">
            <div class="grm-desktop-statistics__detail-item">
              <fun-statistic :value="imageStats.count" label="图片总数" icon="chart" :loading="isLoading" />
            </div>
            <div class="grm-desktop-statistics__detail-item">
              <fun-statistic :value="imageStats.storage" label="空间占用" icon="software" :loading="isLoading" />
            </div>
          </div>
        </div>

        <!-- 视频数据总览 -->
        <div class="grm-desktop-statistics__section">
          <h5 class="grm-desktop-statistics__section-title"><AppIcon name="video" decorative size="18" /> 视频数据总览</h5>
          <div class="grm-desktop-statistics__detail-grid">
            <div class="grm-desktop-statistics__detail-item">
              <fun-statistic :value="videoStats.count" label="视频总数" icon="chart" :loading="isLoading" />
            </div>
            <div class="grm-desktop-statistics__detail-item">
              <fun-statistic :value="videoStats.storage" label="空间占用" icon="software" :loading="isLoading" />
            </div>
          </div>
        </div>

        <!-- 小说数据总览 -->
        <div class="grm-desktop-statistics__section">
          <h5 class="grm-desktop-statistics__section-title"><AppIcon name="novel" decorative size="18" /> 小说数据总览</h5>
          <div class="grm-desktop-statistics__detail-grid">
            <div class="grm-desktop-statistics__detail-item">
              <fun-statistic :value="novelStats.count" label="小说总数" icon="chart" :loading="isLoading" />
            </div>
            <div class="grm-desktop-statistics__detail-item">
              <fun-statistic :value="novelStats.storage" label="空间占用" icon="software" :loading="isLoading" />
            </div>
          </div>
        </div>

        <!-- 网站数据总览 -->
        <div class="grm-desktop-statistics__section">
          <h5 class="grm-desktop-statistics__section-title"><AppIcon name="website" decorative size="18" /> 网站数据总览</h5>
          <div class="grm-desktop-statistics__detail-grid">
            <div class="grm-desktop-statistics__detail-item">
              <fun-statistic :value="websiteStats.count" label="网站总数" icon="chart" :loading="isLoading" />
            </div>
            <div class="grm-desktop-statistics__detail-item">
              <fun-statistic :value="websiteStats.storage" label="空间占用" icon="software" :loading="isLoading" />
            </div>
          </div>
        </div>

        <!-- 音频数据总览 -->
        <div class="grm-desktop-statistics__section">
          <h5 class="grm-desktop-statistics__section-title"><AppIcon name="audio" decorative size="18" /> 音频数据总览</h5>
          <div class="grm-desktop-statistics__detail-grid">
            <div class="grm-desktop-statistics__detail-item">
              <fun-statistic :value="audioStats.count" label="音频总数" icon="chart" :loading="isLoading" />
            </div>
            <div class="grm-desktop-statistics__detail-item">
              <fun-statistic :value="audioStats.storage" label="空间占用" icon="software" :loading="isLoading" />
            </div>
          </div>
        </div>

        <!-- 月度报告 -->
        <div class="grm-desktop-statistics__section">
          <h5 class="grm-desktop-statistics__section-title">月度报告</h5>
          <div class="grm-desktop-statistics__report">
            <div class="grm-desktop-statistics__report-header">
              <div class="grm-desktop-statistics__report-title">
                <h6>{{ currentMonthReport.title }}</h6>
                <p>{{ currentMonthReport.subtitle }}</p>
              </div>
              <div class="grm-desktop-statistics__report-actions">
                <button type="button" @click="refreshMonthlyReport" class="grm-desktop-statistics__refresh" :disabled="isLoadingReport">
                  <span class="grm-desktop-statistics__button-icon"><AppIcon name="refresh" decorative size="14" /></span>
                  <span>刷新</span>
                </button>
              </div>
            </div>

            <div class="grm-desktop-statistics__report-content">
              <!-- 使用概览 -->
              <div class="grm-desktop-statistics__report-section">
                <h7 class="grm-desktop-statistics__report-heading"><AppIcon name="chart" decorative size="16" /> 使用概览</h7>
                <div class="grm-desktop-statistics__overview-grid">
                  <div class="grm-desktop-statistics__overview-item">
                    <div class="grm-desktop-statistics__overview-number">{{ currentMonthReport.overview.newMediaCount }}</div>
                    <div class="grm-desktop-statistics__overview-label">新增媒体</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

      </div>
    </div>
  </div>
</template>

<script lang="ts">
import saveManager from '../../utils/SaveManager.ts'
import AppIcon from '../../components/common/AppIcon.vue'

type StatisticsExitResult = { ok: true } | { ok: false; code: string }

type StatisticsExitOperation = {
  status: 'pending' | 'succeeded' | 'failed'
  outcome: StatisticsExitResult | null
  promise: Promise<StatisticsExitResult>
  settle: (result: StatisticsExitResult) => void
}

type StatisticsExitLease = {
  id: string
  status: 'preparing' | 'ready' | 'committing' | 'retired'
  cancelled: boolean
  operations: StatisticsExitOperation[]
  preparePromise: Promise<StatisticsExitResult>
  commitPromise: Promise<StatisticsExitResult> | null
}

type StatisticsExitState = {
  lease: StatisticsExitLease | null
  retiredAttemptIds: Set<string>
  ended: boolean
  initialization: StatisticsExitOperation | null
  pendingWrites: Set<StatisticsExitOperation>
  lastWrite: StatisticsExitOperation | null
  trustedProfileAvailable: boolean
}

const statisticsExitStates = new WeakMap<object, StatisticsExitState>()

function getStatisticsExitState(statisticsView: object): StatisticsExitState {
  let state = statisticsExitStates.get(statisticsView)
  if (!state) {
    state = {
      lease: null,
      retiredAttemptIds: new Set<string>(),
      ended: false,
      initialization: null,
      pendingWrites: new Set<StatisticsExitOperation>(),
      lastWrite: null,
      trustedProfileAvailable: false
    }
    statisticsExitStates.set(statisticsView, state)
  }
  return state
}

function createStatisticsExitOperation(): StatisticsExitOperation {
  let resolveOperation: (result: StatisticsExitResult) => void = () => {}
  const promise = new Promise<StatisticsExitResult>((resolve) => {
    resolveOperation = resolve
  })
  const operation: StatisticsExitOperation = {
    status: 'pending',
    outcome: null,
    promise,
    settle(result) {
      if (operation.status !== 'pending') return
      operation.status = result.ok ? 'succeeded' : 'failed'
      operation.outcome = result
      resolveOperation(result)
    }
  }
  return operation
}

function isValidStatisticsExitAttemptId(id: string): boolean {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id
}

function isAcceptedStatisticsInitialization(
  state: StatisticsExitState,
  initialization?: StatisticsExitOperation
): boolean {
  return initialization !== undefined
    && state.initialization === initialization
    && initialization.status === 'pending'
}

function retireStatisticsExitLease(
  state: StatisticsExitState,
  lease: StatisticsExitLease,
  endParticipant = false
): void {
  lease.status = 'retired'
  lease.cancelled = true
  state.retiredAttemptIds.add(lease.id)
  if (state.lease === lease) state.lease = null
  if (endParticipant) state.ended = true
}

export default {
  name: 'StatisticsView',
  components: { AppIcon },
  data() {
    return {
      userProfile: {
        name: '',
        joinDate: null,
        loginHistory: [], // 登录时间队列，最多2个元素：[本次登录时间, 上一次登录时间]
        checkInDays: [], // 登录日期数组，格式：['2024-01-15', '2024-01-16']
        totalUsageTime: 0 // 总使用时长（秒）
      },
      currentDate: new Date(),
      weekdays: ['日', '一', '二', '三', '四', '五', '六'],
      currentSessionTime: 0, // 当前会话使用时长（秒）
      usageTotalSeconds: null as number | null, // 最近一次一致性读取的总使用时长
      usageTimer: null, // 定时器引用
      isStatisticsViewActive: false,
      mediaStats: [
        { type: 'games', label: '游戏', icon: 'game', count: 0 },
        { type: 'images', label: '图片', icon: 'manga', count: 0 },
        { type: 'videos', label: '视频', icon: 'video', count: 0 },
        { type: 'novels', label: '小说', icon: 'novel', count: 0 },
        { type: 'websites', label: '网站', icon: 'website', count: 0 },
        { type: 'audios', label: '音频', icon: 'audio', count: 0 }
      ],
      isLoading: true,
      isLoadingReport: false,
      // 各媒体类型的详细统计
      gameStats: {
        count: 0,
        storage: '0B',
        totalTime: '0小时',
        playedCount: 0
      },
      imageStats: {
        count: 0,
        storage: '0B',
        clickCount: 0
      },
      videoStats: {
        count: 0,
        storage: '0B',
        clickCount: 0
      },
      novelStats: {
        count: 0,
        storage: '0B'
      },
      websiteStats: {
        count: 0,
        storage: '0B'
      },
      audioStats: {
        count: 0,
        storage: '0B'
      },
      currentMonthReport: {
        title: '',
        subtitle: '',
        overview: {
          newMediaCount: 0
        }
      }
    }
  },
  computed: {
    formatJoinDate() {
      if (!this.userProfile.joinDate) return '未知'
      const date = new Date(this.userProfile.joinDate)
      if (isNaN(date.getTime())) return '未知'
      const year = date.getFullYear()
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      const hours = String(date.getHours()).padStart(2, '0')
      const minutes = String(date.getMinutes()).padStart(2, '0')
      const seconds = String(date.getSeconds()).padStart(2, '0')
      return `${year}年${month}月${day}日 ${hours}:${minutes}:${seconds}`
    },
    formatCurrentLogin() {
      // 从登录队列读取本次登录时间（第一个元素）
      const loginTime = (this.userProfile.loginHistory && this.userProfile.loginHistory.length > 0) 
        ? this.userProfile.loginHistory[0] 
        : null
      
      if (!loginTime) return '未知'
      const date = new Date(loginTime)
      if (isNaN(date.getTime())) return '未知'
      const year = date.getFullYear()
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      const hours = String(date.getHours()).padStart(2, '0')
      const minutes = String(date.getMinutes()).padStart(2, '0')
      const seconds = String(date.getSeconds()).padStart(2, '0')
      return `${year}年${month}月${day}日 ${hours}:${minutes}:${seconds}`
    },
    formatLastActive() {
      // 从登录队列读取上一次登录时间（第二个元素），如果队列只有一个元素或为空，则显示"无记录"
      if (!this.userProfile.loginHistory || this.userProfile.loginHistory.length < 2) {
        return '无记录'
      }
      const lastLoginTime = this.userProfile.loginHistory[1]
      if (!lastLoginTime) return '无记录'
      const date = new Date(lastLoginTime)
      if (isNaN(date.getTime())) return '无记录'
      const year = date.getFullYear()
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      const hours = String(date.getHours()).padStart(2, '0')
      const minutes = String(date.getMinutes()).padStart(2, '0')
      const seconds = String(date.getSeconds()).padStart(2, '0')
      return `${year}年${month}月${day}日 ${hours}:${minutes}:${seconds}`
    },
    currentMonthYear() {
      return this.currentDate.toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: 'long'
      })
    },
    calendarDays() {
      const year = this.currentDate.getFullYear()
      const month = this.currentDate.getMonth()
      
      // 获取当月第一天和最后一天
      const firstDay = new Date(year, month, 1)
      const lastDay = new Date(year, month + 1, 0)
      
      // 获取第一天是星期几
      const firstDayWeek = firstDay.getDay()
      
      // 获取上个月最后几天
      const prevMonth = new Date(year, month, 0)
      const prevMonthLastDay = prevMonth.getDate()
      
      const days = []
      
      // 添加上个月的末尾几天
      for (let i = firstDayWeek - 1; i >= 0; i--) {
        const day = prevMonthLastDay - i
        days.push({
          day,
          key: `${year}-${month}-${day}`,
          isCurrentMonth: false,
          isToday: false,
          isChecked: false
        })
      }
      
      // 添加当月的所有天
      for (let day = 1; day <= lastDay.getDate(); day++) {
        const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
        const isToday = this.isToday(year, month + 1, day)
        const isChecked = this.userProfile.checkInDays.includes(dateStr)
        
        days.push({
          day,
          key: dateStr,
          isCurrentMonth: true,
          isToday,
          isChecked
        })
      }
      
      // 添加下个月的开头几天，补齐6行
      const remainingDays = 42 - days.length
      for (let day = 1; day <= remainingDays; day++) {
        days.push({
          day,
          key: `${year}-${month + 2}-${day}`,
          isCurrentMonth: false,
          isToday: false,
          isChecked: false
        })
      }
      
      return days
    },
    totalCheckDays() {
      return this.userProfile.checkInDays.length
    },
    currentMonthCheckDays() {
      const year = this.currentDate.getFullYear()
      const month = this.currentDate.getMonth() + 1
      const monthPrefix = `${year}-${String(month).padStart(2, '0')}-`
      
      return this.userProfile.checkInDays.filter(date => date.startsWith(monthPrefix)).length
    },
    currentStreak() {
      if (this.userProfile.checkInDays.length === 0) return 0
      
      const sortedDays = [...this.userProfile.checkInDays].sort()
      let streak = 0
      const today = new Date()
      const todayStr = this.formatDate(today)
      
      // 从今天开始往前计算连续登录天数
      for (let i = 0; i < 365; i++) {
        const checkDate = new Date(today)
        checkDate.setDate(today.getDate() - i)
        const checkDateStr = this.formatDate(checkDate)
        
        if (sortedDays.includes(checkDateStr)) {
          streak++
        } else {
          break
        }
      }
      
      return streak
    },
    // 格式化当前会话时长显示
    formatCurrentSessionTime() {
      return this.formatUsageTime(this.currentSessionTime)
    },
    // 格式化总使用时长（包含当前会话）
    formatTotalUsageTimeWithSession() {
      const totalSeconds = this.usageTotalSeconds ?? this.userProfile.totalUsageTime
      return this.formatUsageTime(totalSeconds)
    }
  },
  methods: {
    prepareExit(id: string): Promise<StatisticsExitResult> {
      if (!isValidStatisticsExitAttemptId(id)) {
        return Promise.resolve<StatisticsExitResult>({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      }

      const state = getStatisticsExitState(this)
      if (state.retiredAttemptIds.has(id)) {
        return Promise.resolve<StatisticsExitResult>({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      }
      if (!this.isStatisticsViewActive || state.ended) {
        return Promise.resolve<StatisticsExitResult>({ ok: false, code: 'EXIT_PARTICIPANT_ENDED' })
      }
      if (state.lease) {
        if (state.lease.id === id) return state.lease.preparePromise
        return Promise.resolve<StatisticsExitResult>({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      }
      if (state.initialization?.status === 'failed' && state.initialization.outcome) {
        state.retiredAttemptIds.add(id)
        return Promise.resolve(state.initialization.outcome)
      }
      if (!state.trustedProfileAvailable && state.initialization?.status !== 'pending') {
        state.retiredAttemptIds.add(id)
        return Promise.resolve<StatisticsExitResult>({ ok: false, code: 'PROFILE_READ_UNTRUSTED' })
      }

      const operations: StatisticsExitOperation[] = []
      if (state.initialization?.status === 'pending') {
        operations.push(state.initialization)
      }
      for (const operation of state.pendingWrites) {
        if (operation.status === 'pending' && !operations.includes(operation)) {
          operations.push(operation)
        }
      }
      if (state.lastWrite?.status === 'failed' && !operations.includes(state.lastWrite)) {
        operations.push(state.lastWrite)
      }

      const lease: StatisticsExitLease = {
        id,
        status: 'preparing',
        cancelled: false,
        operations,
        preparePromise: Promise.resolve<StatisticsExitResult>({ ok: false, code: 'EXIT_PREPARE_CANCELLED' }),
        commitPromise: null
      }
      state.lease = lease
      if (operations.length === 0) {
        lease.preparePromise = Promise.resolve().then<StatisticsExitResult>(() => {
          if (state.lease !== lease || lease.cancelled) {
            return { ok: false, code: 'EXIT_PREPARE_CANCELLED' }
          }
          if (!this.isStatisticsViewActive || state.ended) {
            retireStatisticsExitLease(state, lease, true)
            return { ok: false, code: 'EXIT_PARTICIPANT_ENDED' }
          }
          lease.status = 'ready'
          return { ok: true }
        })
        return lease.preparePromise
      }

      lease.preparePromise = Promise.all(operations.map((operation) => operation.promise)).then<StatisticsExitResult>((outcomes) => {
        if (state.lease !== lease || lease.cancelled) {
          return { ok: false, code: 'EXIT_PREPARE_CANCELLED' }
        }
        if (!this.isStatisticsViewActive || state.ended) {
          retireStatisticsExitLease(state, lease, true)
          return { ok: false, code: 'EXIT_PARTICIPANT_ENDED' }
        }
        for (const outcome of outcomes) {
          if (!outcome.ok) {
            retireStatisticsExitLease(state, lease)
            return outcome
          }
        }
        lease.status = 'ready'
        return { ok: true }
      })
      return lease.preparePromise
    },
    abortExit(id: string): StatisticsExitResult {
      if (!isValidStatisticsExitAttemptId(id)) {
        return { ok: false, code: 'INVALID_EXIT_ATTEMPT' }
      }

      const state = getStatisticsExitState(this)
      if (state.retiredAttemptIds.has(id)) {
        return { ok: false, code: 'STALE_EXIT_ATTEMPT' }
      }
      const lease = state.lease
      if (!lease || lease.id !== id) {
        return { ok: false, code: 'STALE_EXIT_ATTEMPT' }
      }
      if (lease.status === 'committing') {
        return { ok: false, code: 'EXIT_COMMIT_IN_PROGRESS' }
      }

      retireStatisticsExitLease(state, lease)
      return { ok: true }
    },
    commitExit(id: string): Promise<StatisticsExitResult> {
      if (!isValidStatisticsExitAttemptId(id)) {
        return Promise.resolve<StatisticsExitResult>({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      }

      const state = getStatisticsExitState(this)
      if (state.retiredAttemptIds.has(id)) {
        return Promise.resolve<StatisticsExitResult>({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      }
      if (!this.isStatisticsViewActive || state.ended) {
        return Promise.resolve<StatisticsExitResult>({ ok: false, code: 'EXIT_PARTICIPANT_ENDED' })
      }
      const lease = state.lease
      if (!lease || lease.id !== id) {
        return Promise.resolve<StatisticsExitResult>({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      }
      if (lease.status === 'preparing') {
        return Promise.resolve<StatisticsExitResult>({ ok: false, code: 'EXIT_NOT_PREPARED' })
      }
      if (lease.status === 'committing' && lease.commitPromise) return lease.commitPromise
      if (lease.status !== 'ready') {
        return Promise.resolve<StatisticsExitResult>({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      }

      lease.status = 'committing'
      lease.commitPromise = Promise.resolve().then<StatisticsExitResult>(() => {
        if (state.lease !== lease || lease.cancelled || !this.isStatisticsViewActive || state.ended) {
          return { ok: false, code: 'EXIT_PARTICIPANT_ENDED' }
        }
        retireStatisticsExitLease(state, lease, true)
        if (this.usageTimer !== null) {
          clearInterval(this.usageTimer)
          this.usageTimer = null
        }
        return { ok: true }
      })
      return lease.commitPromise
    },
    async loadUserProfile(initialization?: StatisticsExitOperation) {
      const state = getStatisticsExitState(this)
      const acceptedInitialization = isAcceptedStatisticsInitialization(state, initialization)
      if (!this.isStatisticsViewActive
        || state.ended
        || (state.lease && !acceptedInitialization)) return false
      try {
        console.log('加载用户资料...')
        const profile = await saveManager.loadUserProfile({ requireTrustedRead: true })
        if (!this.isStatisticsViewActive
          || state.ended
          || (state.lease && !acceptedInitialization)) return false
        if (profile) {
          state.trustedProfileAvailable = true
          this.userProfile = { ...this.userProfile, ...profile }
          // 确保 joinDate 有值
          if (!this.userProfile.joinDate) {
            this.userProfile.joinDate = new Date().toISOString()
          }
          // 确保 loginHistory 数组存在
          if (!this.userProfile.loginHistory) {
            this.userProfile.loginHistory = []
          }
          // 确保 checkInDays 数组存在
          if (!this.userProfile.checkInDays) {
            this.userProfile.checkInDays = []
          }
          console.log('用户资料加载成功:', this.userProfile)
          return true
        } else {
          // 如果是新用户，设置加入日期
          this.userProfile.joinDate = new Date().toISOString()
          // 确保 loginHistory 数组存在
          if (!this.userProfile.loginHistory) {
            this.userProfile.loginHistory = []
          }
          // 确保 checkInDays 数组存在
          if (!this.userProfile.checkInDays) {
            this.userProfile.checkInDays = []
          }
          return false
        }
      } catch (error) {
        if (!this.isStatisticsViewActive
          || state.ended
          || (state.lease && !acceptedInitialization)) return false
        console.error('加载用户资料失败:', error)
        // 即使出错，也设置默认值
        if (!this.userProfile.joinDate) {
          this.userProfile.joinDate = new Date().toISOString()
        }
        // 确保 loginHistory 数组存在
        if (!this.userProfile.loginHistory) {
          this.userProfile.loginHistory = []
        }
        // 确保 checkInDays 数组存在
        if (!this.userProfile.checkInDays) {
          this.userProfile.checkInDays = []
        }
        return false
      }
    },
    async saveUserProfile(initialization?: StatisticsExitOperation) {
      const state = getStatisticsExitState(this)
      const acceptedInitialization = isAcceptedStatisticsInitialization(state, initialization)
      if (!this.isStatisticsViewActive
        || state.ended
        || (state.lease && !acceptedInitialization)
        || !state.trustedProfileAvailable) return false

      const operation = createStatisticsExitOperation()
      state.pendingWrites.add(operation)
      state.lastWrite = operation
      try {
        // 确保 joinDate 有值（如果是新用户）
        if (!this.userProfile.joinDate) {
          this.userProfile.joinDate = new Date().toISOString()
        }
        // 确保 checkInDays 数组存在
        if (!this.userProfile.checkInDays) {
          this.userProfile.checkInDays = []
        }
        // lastActive 由 loginHistory 队列维护，不在这里更新
        
        // 自动记录登录日期：如果今天还没有记录，则自动记录
        await this.autoRecordLogin()
        if (!this.isStatisticsViewActive || state.ended) {
          operation.settle({ ok: false, code: 'EXIT_PARTICIPANT_ENDED' })
          return false
        }
        
        const success = await saveManager.saveUserProfile(this.userProfile)
        if (success === true) {
          operation.settle({ ok: true })
          console.log('用户资料保存成功')
          return true
        } else {
          operation.settle({ ok: false, code: 'SAVE_FAILED' })
          console.error('用户资料保存失败')
          return false
        }
      } catch (error) {
        operation.settle({ ok: false, code: 'SAVE_FAILED' })
        console.error('保存用户资料失败:', error)
        return false
      } finally {
        state.pendingWrites.delete(operation)
      }
    },
    async autoRecordLogin() {
      const today = new Date()
      const todayStr = this.formatDate(today)
      
      // 如果今天还没有记录登录，则自动记录
      if (!this.userProfile.checkInDays.includes(todayStr)) {
        this.userProfile.checkInDays.push(todayStr)
        console.log('自动记录登录日期:', todayStr)
      }
    },
    formatDate(date) {
      const year = date.getFullYear()
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      return `${year}-${month}-${day}`
    },
    isToday(year, month, day) {
      const today = new Date()
      return today.getFullYear() === year && 
             today.getMonth() + 1 === month && 
             today.getDate() === day
    },
    previousMonth() {
      this.currentDate = new Date(this.currentDate.getFullYear(), this.currentDate.getMonth() - 1, 1)
    },
    nextMonth() {
      this.currentDate = new Date(this.currentDate.getFullYear(), this.currentDate.getMonth() + 1, 1)
    },
    // 格式化使用时长显示（精确到秒）
    formatUsageTime(seconds) {
      const totalSeconds = Math.floor(seconds)
      if (totalSeconds < 60) {
        return `${totalSeconds}秒`
      } else if (totalSeconds < 3600) {
        const minutes = Math.floor(totalSeconds / 60)
        const remainingSeconds = totalSeconds % 60
        return `${minutes}分${remainingSeconds}秒`
      } else if (totalSeconds < 86400) {
        const hours = Math.floor(totalSeconds / 3600)
        const minutes = Math.floor((totalSeconds % 3600) / 60)
        const remainingSeconds = totalSeconds % 60
        return `${hours}小时${minutes}分${remainingSeconds}秒`
      } else {
        const days = Math.floor(totalSeconds / 86400)
        const hours = Math.floor((totalSeconds % 86400) / 3600)
        const minutes = Math.floor((totalSeconds % 3600) / 60)
        const remainingSeconds = totalSeconds % 60
        return `${days}天${hours}小时${minutes}分${remainingSeconds}秒`
      }
    },
    async initializeUsageTracking(initialization?: StatisticsExitOperation) {
      const state = getStatisticsExitState(this)
      const acceptedInitialization = initialization !== undefined
        && state.initialization === initialization
      if (!this.isStatisticsViewActive
        || state.ended
        || (state.lease && !acceptedInitialization)) return false
      try {
        // 同步更新本地 userProfile（可能已经处理了未结束的会话）
        const profile = await saveManager.loadUserProfile({ requireTrustedRead: true })
        if (!this.isStatisticsViewActive
          || state.ended
          || (state.lease && !acceptedInitialization)) return false
        if (profile) {
          this.userProfile.loginHistory = profile.loginHistory || []
          this.userProfile.totalUsageTime = profile.totalUsageTime
          this.usageTotalSeconds = profile.totalUsageTime
        } else {
          return false
        }
        // 重置当前会话时长为0（新的会话开始）
        this.currentSessionTime = 0
        if (!this.isStatisticsViewActive
          || state.ended
          || (state.lease && !acceptedInitialization)) return false
        this.startUsageTimer(initialization)
        console.log('使用时长跟踪已初始化')
        return true
      } catch (error) {
        if (this.isStatisticsViewActive) {
          console.error('初始化使用时长跟踪失败:', error)
        }
        return false
      }
    },
    // 开始定时器更新当前会话时长
    startUsageTimer(initialization?: StatisticsExitOperation) {
      const state = getStatisticsExitState(this)
      const acceptedInitialization = initialization !== undefined
        && state.initialization === initialization
      if (!this.isStatisticsViewActive
        || state.ended
        || (state.lease && !acceptedInitialization)) return
      this.updateCurrentSessionTime()
      if (!this.isStatisticsViewActive
        || state.ended
        || (state.lease && !acceptedInitialization)) return
      this.usageTimer = setInterval(() => {
        this.updateCurrentSessionTime()
      }, 1000) // 每秒更新一次
    },
    // 更新当前会话时长
    async updateCurrentSessionTime() {
      const state = getStatisticsExitState(this)
      if (!this.isStatisticsViewActive || state.ended) return
      try {
        const snapshot = await saveManager.getUsageTimeSnapshot()
        if (!this.isStatisticsViewActive || state.ended) return
        this.currentSessionTime = snapshot.sessionSeconds
        this.usageTotalSeconds = snapshot.totalSeconds
      } catch (error) {
        if (this.isStatisticsViewActive) {
          console.error('更新当前会话时长失败:', error)
        }
      }
    },
    async loadMediaStatistics() {
      try {
        this.isLoading = true
        console.log('开始加载媒体统计数据...')
        
        const api = (window as any).electronAPI
        if (!api?.sqliteGetPageData) {
          this.isLoading = false
          return
        }
        const pageIds = ['games', 'images', 'videos', 'anime-series', 'novels', 'websites', 'audio'] as const
        const results = await Promise.all(pageIds.map((id) => api.sqliteGetPageData(id)))
        const [games, images, videos, animeFolders, novels, websites, audios] = results.map((r: any) => (r?.ok ? (r.data ?? []) : []))
        
        this.updateMediaCount('games', games.length)
        this.updateMediaCount('images', images.length)
        this.updateMediaCount('videos', videos.length + animeFolders.length)
        this.updateMediaCount('novels', novels.length)
        this.updateMediaCount('websites', websites.length)
        this.updateMediaCount('audios', audios.length)
        
        this.calculateDetailedStats(games, images, [...videos, ...animeFolders], novels, websites, audios)
        
        console.log('媒体统计数据加载完成:', {
          游戏: games.length,
          图片: images.length,
          视频: videos.length,
          小说: novels.length,
          网站: websites.length,
          音频: audios.length
        })
        
      } catch (error) {
        console.error('加载媒体统计数据失败:', error)
        // 显示错误状态
        this.mediaStats.forEach(stat => {
          stat.count = '?'
        })
      } finally {
        this.isLoading = false
      }
    },
    updateMediaCount(type, count) {
      const stat = this.mediaStats.find(s => s.type === type)
      if (stat) {
        stat.count = count
      }
    },
    async refreshStatistics() {
      await this.loadMediaStatistics()
    },
    calculateDetailedStats(games, images, videos, novels, websites, audios) {
      // 游戏统计
      this.gameStats = {
        count: games.length,
        storage: this.calculateMediaStorage('games', games),
        totalTime: this.calculateTotalGameTime(games),
        playedCount: games.filter(g => g.playCount > 0).length
      }
      
      // 图片统计
      this.imageStats = {
        count: images.length,
        storage: this.calculateMediaStorage('images', images),
        clickCount: this.calculateClickCount(images)
      }
      
      // 视频统计
      this.videoStats = {
        count: videos.length,
        storage: this.calculateMediaStorage('videos', videos),
        clickCount: this.calculateClickCount(videos)
      }
      
      // 小说统计
      this.novelStats = {
        count: novels.length,
        storage: this.calculateMediaStorage('novels', novels)
      }
      
      // 网站统计
      this.websiteStats = {
        count: websites.length,
        storage: this.calculateMediaStorage('websites', websites)
      }
      
      // 音频统计
      this.audioStats = {
        count: audios.length,
        storage: this.calculateMediaStorage('audios', audios)
      }
    },
    calculateMediaStorage(type, mediaList) {
      let totalBytes = 0
      
      mediaList.forEach(item => {
        if (type === 'games' && item.folderSize) {
          // 游戏使用真实的文件夹大小
          totalBytes += item.folderSize
        } else {
          // 其他媒体类型使用估算大小
          const estimatedSizes = {
            'images': 5 * 1024 * 1024,    // 图片: 5MB
            'videos': 500 * 1024 * 1024,  // 视频: 500MB
            'novels': 2 * 1024 * 1024,    // 小说: 2MB
            'websites': 0,                 // 网站: 0MB (只是链接)
            'audios': 10 * 1024 * 1024    // 音频: 10MB
          }
          totalBytes += estimatedSizes[type] || 0
        }
      })
      
      return this.formatBytes(totalBytes)
    },
    calculateClickCount(mediaList) {
      let totalClicks = 0
      mediaList.forEach(item => {
        if (item.clickCount) {
          totalClicks += item.clickCount
        }
      })
      return totalClicks
    },
    calculateTotalStorageUsage(allMedia) {
      let totalBytes = 0
      
      allMedia.forEach((mediaList, index) => {
        mediaList.forEach(item => {
          // 游戏使用 folderSize 字段
          if (index === 0 && item.folderSize) { // games
            totalBytes += item.folderSize
          } else {
            // 其他媒体类型使用估算大小
            const estimatedSizes = {
              1: 5 * 1024 * 1024,    // 图片: 5MB
              2: 500 * 1024 * 1024,  // 视频: 500MB
              3: 2 * 1024 * 1024,    // 小说: 2MB
              4: 0,                   // 网站: 0MB (只是链接)
              5: 10 * 1024 * 1024    // 音频: 10MB
            }
            totalBytes += estimatedSizes[index] || 0
          }
        })
      })
      
      return this.formatBytes(totalBytes)
    },
    calculateTotalGameTime(games) {
      let totalSeconds = 0
      games.forEach(game => {
        if (game.playTime) {
          totalSeconds += game.playTime
        }
      })
      
      return this.formatTime(totalSeconds)
    },
    formatBytes(bytes) {
      if (bytes === 0) return '0B'
      
      const k = 1024
      const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
      const i = Math.floor(Math.log(bytes) / Math.log(k))
      
      return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + sizes[i]
    },
    formatTime(totalSeconds) {
      if (totalSeconds === 0) return '0分钟'
      
      const hours = Math.floor(totalSeconds / 3600)
      const minutes = Math.floor((totalSeconds % 3600) / 60)
      const seconds = totalSeconds % 60
      
      if (hours > 0) {
        if (minutes > 0) {
          return `${hours}小时${minutes}分钟`
        } else {
          return `${hours}小时`
        }
      } else if (minutes > 0) {
        return `${minutes}分钟`
      } else {
        return `${seconds}秒`
      }
    },
    async generateMonthlyReport() {
      try {
        this.isLoadingReport = true
        console.log('开始生成月度报告...')
        
        // 获取当前月份信息
        const now = new Date()
        const currentYear = now.getFullYear()
        const currentMonth = now.getMonth() + 1
        const monthNames = ['一月', '二月', '三月', '四月', '五月', '六月', 
                           '七月', '八月', '九月', '十月', '十一月', '十二月']
        
        // 设置报告标题
        this.currentMonthReport.title = `${currentYear}年${monthNames[currentMonth - 1]}月度报告`
        this.currentMonthReport.subtitle = `数据统计时间：${currentYear}年${currentMonth}月1日 - ${now.getDate()}日`
        
        // 并行加载所有媒体数据
        const [games, images, videos, novels, websites, audios] = await Promise.all([
          saveManager.loadGames(),
          saveManager.loadImages(),
          saveManager.loadVideos(),
          saveManager.loadNovels(),
          saveManager.loadWebsites(),
          saveManager.loadAudios()
        ])
        
        // 计算本月新增媒体数量
        const currentMonthStart = new Date(currentYear, currentMonth - 1, 1)
        const newMediaCount = this.calculateNewMediaCount([games, images, videos, novels, websites, audios], currentMonthStart)
        
        // 更新报告数据
        this.currentMonthReport.overview = {
          newMediaCount
        }
        
        console.log('月度报告生成完成:', this.currentMonthReport)
        
      } catch (error) {
        console.error('生成月度报告失败:', error)
      } finally {
        this.isLoadingReport = false
      }
    },
    calculateNewMediaCount(allMedia, monthStart) {
      let totalNew = 0
      allMedia.forEach(mediaList => {
        mediaList.forEach(item => {
          if (item.addedDate) {
            const addedDate = new Date(item.addedDate)
            if (addedDate >= monthStart) {
              totalNew++
            }
          }
        })
      })
      return totalNew
    },
    async refreshMonthlyReport() {
      await this.generateMonthlyReport()
    }
  },
  async mounted() {
    this.isStatisticsViewActive = true
    const state = getStatisticsExitState(this)
    const initialization = createStatisticsExitOperation()
    state.initialization = initialization
    console.log('统计页面已加载')
    try {
      const profileLoaded = await this.loadUserProfile(initialization)
      if (!this.isStatisticsViewActive || state.ended) {
        initialization.settle({ ok: false, code: 'EXIT_PARTICIPANT_ENDED' })
        return
      }
      if (profileLoaded) {
        const saveSucceeded = await this.saveUserProfile(initialization)
        if (!this.isStatisticsViewActive || state.ended) {
          initialization.settle({ ok: false, code: 'EXIT_PARTICIPANT_ENDED' })
          return
        }
        initialization.settle(saveSucceeded
          ? { ok: true }
          : { ok: false, code: 'SAVE_FAILED' })
        // Session timing follows the trusted read, independently of check-in persistence.
        await this.initializeUsageTracking(initialization)
        if (!this.isStatisticsViewActive || state.ended) return
      } else {
        initialization.settle({ ok: false, code: 'PROFILE_READ_UNTRUSTED' })
      }
    } catch (error) {
      initialization.settle({ ok: false, code: 'EXIT_INITIALIZATION_FAILED' })
      throw error
    }
    if (!this.isStatisticsViewActive || state.ended) return
    // 初始化使用时长跟踪（仅同步数据，startUsageTracking 已在 App.vue 中调用）
    await this.loadMediaStatistics()
    await this.generateMonthlyReport()
  },
  beforeUnmount() {
    this.isStatisticsViewActive = false
    const state = getStatisticsExitState(this)
    state.ended = true
    if (state.lease) {
      retireStatisticsExitLease(state, state.lease, true)
    }
    // 页面卸载时停止使用时长跟踪
    if (this.usageTimer !== null) {
      clearInterval(this.usageTimer)
      this.usageTimer = null
    }
  }
}
</script>

<style scoped>
.grm-desktop-statistics {
  position: relative;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  color: var(--text-primary);
  font: inherit;
}

.grm-desktop-statistics__content,
.grm-desktop-statistics__body {
  width: 100%;
  min-width: 0;
}

.grm-desktop-statistics__body {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.grm-desktop-statistics__section {
  min-width: 0;
}

.grm-desktop-statistics__section-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin: 0 0 12px;
  padding: 0 0 8px;
  border-bottom: 1px solid var(--border-color);
  color: var(--text-primary);
  font-size: var(--font-size-md);
  font-weight: 600;
  line-height: 1.35;
}

.grm-desktop-statistics__time-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 24px;
  min-width: 0;
}

.grm-desktop-statistics__time-row {
  min-width: 0;
  padding: 8px 0;
  border-bottom: 1px solid var(--border-color);
}

.grm-desktop-statistics__time-copy {
  display: grid;
  grid-template-columns: minmax(6.5rem, 0.72fr) minmax(0, 1.28fr);
  align-items: baseline;
  gap: 8px 12px;
  min-width: 0;
}

.grm-desktop-statistics__time-label,
.grm-desktop-statistics__calendar-label,
.grm-desktop-statistics__overview-label {
  min-width: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-base, 14px);
  font-weight: 400;
  line-height: var(--line-height-base);
}

.grm-desktop-statistics__time-value {
  min-width: 0;
  color: var(--text-primary);
  font-size: var(--font-size-base, 14px);
  font-weight: 500;
  line-height: var(--line-height-base);
  font-family: inherit;
  overflow-wrap: anywhere;
}

.grm-desktop-statistics__calendar,
.grm-desktop-statistics__report {
  min-width: 0;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-card, var(--bg-secondary));
}

.grm-desktop-statistics__calendar {
  padding: 16px;
}

.grm-desktop-statistics__calendar-header {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) 44px;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.grm-desktop-statistics__calendar-nav {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  min-width: 44px;
  min-height: 44px;
  box-sizing: border-box;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  font-size: 1.5rem;
  line-height: 1;
  cursor: pointer;
}

.grm-desktop-statistics__calendar-nav:hover {
  border-color: var(--color-primary, var(--accent-color));
  background: var(--color-primary-soft, var(--bg-hover));
}

.grm-desktop-statistics__calendar-title {
  min-width: 0;
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-md);
  font-weight: 600;
  line-height: 1.35;
  text-align: center;
  overflow-wrap: anywhere;
}

.grm-desktop-statistics__calendar-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 1px;
  min-width: 0;
  border: 1px solid var(--border-color);
  background: var(--border-color);
}

.grm-desktop-statistics__weekday,
.grm-desktop-statistics__day {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  box-sizing: border-box;
  background: var(--bg-card, var(--bg-secondary));
}

.grm-desktop-statistics__weekday {
  min-height: 32px;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: 500;
  line-height: var(--line-height-base);
}

.grm-desktop-statistics__day {
  position: relative;
  min-height: 38px;
  color: var(--text-primary);
  cursor: default;
}

.grm-desktop-statistics__day.is-other-month {
  color: var(--text-secondary);
  opacity: 0.62;
}

.grm-desktop-statistics__day.is-current-month {
  opacity: 1;
}

.grm-desktop-statistics__day.is-today,
.grm-desktop-statistics__day.is-checked {
  background: var(--color-primary-soft, var(--bg-hover));
  color: var(--text-primary);
}

.grm-desktop-statistics__day.is-today {
  box-shadow: inset 0 0 0 1px var(--color-primary, var(--accent-color));
}

.grm-desktop-statistics__day-number {
  font-size: var(--font-size-base, 14px);
  font-weight: 500;
  line-height: var(--line-height-base);
}

.grm-desktop-statistics__check-mark {
  position: absolute;
  top: 2px;
  right: 2px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.grm-desktop-statistics__calendar-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border-color);
}

.grm-desktop-statistics__calendar-stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  min-width: 0;
  padding: 4px 8px;
  border-inline-end: 1px solid var(--border-color);
  text-align: center;
}

.grm-desktop-statistics__calendar-stat:last-child {
  border-inline-end: 0;
}

.grm-desktop-statistics__calendar-number {
  order: 2;
  min-width: 0;
  color: var(--color-primary, var(--accent-color));
  font-size: var(--font-size-lg, 18px);
  font-weight: 600;
  line-height: 1.25;
  overflow-wrap: anywhere;
}

.grm-desktop-statistics__calendar-label {
  order: 1;
}

.grm-desktop-statistics__media-counts {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  min-width: 0;
  border-block: 1px solid var(--border-color);
}

.grm-desktop-statistics__media-count {
  display: flex;
  align-items: center;
  min-width: 0;
  padding: 12px 10px;
  border-inline-end: 1px solid var(--border-color);
}

.grm-desktop-statistics__media-count:last-child {
  border-inline-end: 0;
}

.grm-desktop-statistics__media-count--loading {
  color: var(--text-secondary);
}

.grm-desktop-statistics__media-count :deep(.fun-statistic),
.grm-desktop-statistics__detail-item :deep(.fun-statistic) {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
}

.grm-desktop-statistics__media-count :deep(.fun-statistic__icon),
.grm-desktop-statistics__detail-item :deep(.fun-statistic__icon) {
  display: inline-flex;
  flex: 0 0 18px;
  align-items: center;
  justify-content: center;
  width: 18px;
  min-width: 18px;
  height: 18px;
  margin: 0;
  font-size: 18px;
  line-height: 1;
}

.grm-desktop-statistics__media-count :deep(.fun-statistic__icon .app-icon),
.grm-desktop-statistics__detail-item :deep(.fun-statistic__icon .app-icon) {
  display: block;
  width: 18px;
  height: 18px;
}

.grm-desktop-statistics__media-count :deep(.fun-statistic__content),
.grm-desktop-statistics__detail-item :deep(.fun-statistic__content) {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex: 1;
  flex-wrap: wrap;
  gap: 4px 8px;
  min-width: 0;
}

.grm-desktop-statistics__media-count :deep(.fun-statistic__value),
.grm-desktop-statistics__detail-item :deep(.fun-statistic__value) {
  order: 2;
  min-width: 0;
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-lg, 18px);
  font-weight: 600;
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.grm-desktop-statistics__media-count :deep(.fun-statistic__suffix),
.grm-desktop-statistics__detail-item :deep(.fun-statistic__suffix) {
  font-size: var(--font-size-base, 14px);
  line-height: var(--line-height-base);
}

.grm-desktop-statistics__media-count :deep(.fun-statistic__label),
.grm-desktop-statistics__detail-item :deep(.fun-statistic__label) {
  order: 1;
  min-width: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-base, 14px);
  font-weight: 400;
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.grm-desktop-statistics__detail-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  min-width: 0;
}

.grm-desktop-statistics__detail-grid--four {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.grm-desktop-statistics__detail-item {
  display: flex;
  align-items: center;
  min-width: 0;
  padding: 8px 12px;
  border-inline-start: 1px solid var(--border-color);
}

.grm-desktop-statistics__detail-item:first-child {
  padding-inline-start: 0;
  border-inline-start: 0;
}

.grm-desktop-statistics__report {
  overflow: visible;
}

.grm-desktop-statistics__report-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 16px;
  min-width: 0;
  padding: 16px;
  border-bottom: 1px solid var(--border-color);
}

.grm-desktop-statistics__report-title {
  flex: 1 1 16rem;
  min-width: 0;
}

.grm-desktop-statistics__report-title h6 {
  margin: 0 0 4px;
  color: var(--text-primary);
  font-size: var(--font-size-md);
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.grm-desktop-statistics__report-title p {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-base, 14px);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.grm-desktop-statistics__report-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.grm-desktop-statistics__refresh {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-width: 88px;
  min-height: 44px;
  box-sizing: border-box;
  padding: 0 14px;
  border: 1px solid var(--color-primary, var(--accent-color));
  border-radius: 8px;
  background: transparent;
  color: var(--color-primary, var(--accent-color));
  font: inherit;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  cursor: pointer;
}

.grm-desktop-statistics__refresh:hover:not(:disabled) {
  background: var(--color-primary-soft, var(--bg-hover));
}

.grm-desktop-statistics__refresh:disabled {
  opacity: 0.58;
  cursor: not-allowed;
}

.grm-desktop-statistics__button-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}

.grm-desktop-statistics__report-content {
  min-width: 0;
  padding: 12px 16px 16px;
}

.grm-desktop-statistics__report-section {
  min-width: 0;
}

.grm-desktop-statistics__report-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 8px;
  color: var(--text-primary);
  font-size: var(--font-size-base, 14px);
  font-weight: 600;
  line-height: var(--line-height-base);
}

.grm-desktop-statistics__overview-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
}

.grm-desktop-statistics__overview-item {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 16px;
  min-width: 0;
  padding: 8px 0;
  border-top: 1px solid var(--border-color);
}

.grm-desktop-statistics__overview-number {
  order: 2;
  min-width: 0;
  color: var(--color-primary, var(--accent-color));
  font-size: var(--font-size-lg, 18px);
  font-weight: 600;
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.grm-desktop-statistics__overview-label {
  order: 1;
}

.grm-desktop-statistics__calendar-nav:focus-visible,
.grm-desktop-statistics__refresh:focus-visible {
  outline: 2px solid var(--color-primary, var(--accent-color));
  outline-offset: 2px;
}

html[data-theme="a"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__time-label,
html[data-theme="b"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__time-label,
html[data-theme="d"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__time-label {
  font-weight: 500;
}

html[data-theme="a"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__time-value,
html[data-theme="b"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__time-value,
html[data-theme="d"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__time-value {
  font-weight: 600;
}

html[data-theme="a"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__day.is-current-month .grm-desktop-statistics__day-number,
html[data-theme="b"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__day.is-current-month .grm-desktop-statistics__day-number,
html[data-theme="d"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__day.is-current-month .grm-desktop-statistics__day-number {
  font-weight: 600;
}

:global(html[data-theme="a"] #app .grm-desktop-statistics .grm-desktop-statistics__calendar),
:global(html[data-theme="a"] #app .grm-desktop-statistics .grm-desktop-statistics__report) {
  border-color: color-mix(in srgb, var(--color-primary, var(--accent-color)) 22%, var(--border-color));
  background: var(--bg-card);
}

/* Keep the full B/module/page path together; a partial :global() drops its trailing selector here. */
:global(html[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__section-title),
:global(html[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__section-title) {
  width: auto;
  max-width: 100%;
  padding: 0 0 8px;
  border: 0;
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: var(--border-color);
  border-radius: 0;
  background: transparent;
  color: var(--text-primary);
}

:global(html[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__time-row),
:global(html[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__time-row) {
  border-bottom-color: color-mix(in srgb, var(--color-primary, var(--accent-color)) 24%, var(--border-color));
}

:global(html[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__calendar),
:global(html[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__report),
:global(html[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__calendar),
:global(html[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__report) {
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

:global(html[data-theme="d"] #app .grm-desktop-statistics .grm-desktop-statistics__section-title) {
  padding-bottom: 9px;
  border-bottom-color: color-mix(in srgb, var(--color-primary, var(--accent-color)) 36%, var(--border-color));
  background-image: linear-gradient(90deg, var(--color-primary-soft), transparent 72%);
  color: var(--color-primary, var(--text-primary));
}

:global(html[data-theme="d"] #app .grm-desktop-statistics .grm-desktop-statistics__calendar),
:global(html[data-theme="d"] #app .grm-desktop-statistics .grm-desktop-statistics__report) {
  background: linear-gradient(180deg, var(--bg-card), color-mix(in srgb, var(--bg-card) 94%, var(--color-primary-soft)));
  border-color: color-mix(in srgb, var(--color-primary, var(--accent-color)) 28%, var(--border-color));
}

:global(html[data-theme="d"] #app .grm-desktop-statistics::before) {
  content: "";
  position: absolute;
  top: 3px;
  right: 4px;
  width: 9px;
  height: 4px;
  border-radius: 100% 0 100% 0;
  background: var(--color-accent);
  opacity: 0.26;
  pointer-events: none;
  transform: rotate(-20deg);
}

@media (max-width: 680px) {
  .grm-desktop-statistics__time-list {
    grid-template-columns: minmax(0, 1fr);
  }

  .grm-desktop-statistics__media-counts {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .grm-desktop-statistics__media-count:nth-child(3n) {
    border-inline-end: 0;
  }

  .grm-desktop-statistics__media-count:nth-child(n + 4) {
    border-top: 1px solid var(--border-color);
  }

  .grm-desktop-statistics__detail-grid--four {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 480px) {
  .grm-desktop-statistics__calendar {
    padding: 12px;
  }

  .grm-desktop-statistics__media-counts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .grm-desktop-statistics__media-count:nth-child(3n) {
    border-inline-end: 1px solid var(--border-color);
  }

  .grm-desktop-statistics__media-count:nth-child(2n) {
    border-inline-end: 0;
  }

  .grm-desktop-statistics__media-count:nth-child(n + 3) {
    border-top: 1px solid var(--border-color);
  }

  .grm-desktop-statistics__detail-grid:not(.grm-desktop-statistics__detail-grid--four) {
    grid-template-columns: minmax(0, 1fr);
  }

  .grm-desktop-statistics__report-header {
    align-items: flex-start;
  }

  .grm-desktop-statistics__report-actions,
  .grm-desktop-statistics__refresh {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .grm-desktop-statistics__calendar-nav,
  .grm-desktop-statistics__refresh {
    transition: none;
  }
}
</style>

