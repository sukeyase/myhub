<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import AppIcon from '../../components/common/AppIcon.vue'
import { FunStatistic } from '../../fun-ui'
import saveManager from '../../utils/SaveManager'

type ExitResult = { ok: boolean; code?: string }
type Profile = Record<string, unknown> & {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
}
type Resource = Record<string, unknown>
type MediaId = 'games' | 'images' | 'videos' | 'novels' | 'websites' | 'audio'
type PageId = MediaId | 'anime-series'
type PageRows = Record<PageId, Resource[] | null>
type Metric = { label: string; value: number | string }
type ExitAttempt = {
  id: string
  status: 'preparing' | 'ready' | 'failed' | 'committing'
  cancelled: boolean
  preparePromise: Promise<ExitResult>
  commitPromise: Promise<ExitResult> | null
}

const pageIds: PageId[] = ['games', 'images', 'videos', 'anime-series', 'novels', 'websites', 'audio']
const categories: { id: MediaId; name: string; icon: string }[] = [
  { id: 'games', name: '游戏', icon: 'game' },
  { id: 'images', name: '图片', icon: 'manga' },
  { id: 'videos', name: '视频', icon: 'video' },
  { id: 'novels', name: '小说', icon: 'novel' },
  { id: 'websites', name: '网站', icon: 'website' },
  { id: 'audio', name: '音频', icon: 'audio' },
]
const weekDays = ['日', '一', '二', '三', '四', '五', '六']
const monthNames = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月']
const profile = shallowRef<Profile | null>(null)
const profileError = ref('')
const usageTotalSeconds = ref<number | null>(null)
const sessionSeconds = ref<number | null>(null)
const usageTimer = shallowRef<ReturnType<typeof setInterval> | null>(null)
const today = ref(new Date())
const selectedMonth = ref(new Date(today.value.getFullYear(), today.value.getMonth(), 1))
const reportDate = ref(new Date())
const pageRows = shallowRef<PageRows>({ games: null, images: null, videos: null, 'anime-series': null, novels: null, websites: null, audio: null })
const loadingMedia = ref(true)
const refreshingReport = ref(false)
const reportHasLoaded = ref(false)
const participantEnded = ref(false)
let alive = false
let ended = false
let usageRevision = 0
let mediaRevision = 0
let usageReadPending = false
let trustedProfile = false
let failedWrite = false
let initialization: Promise<ExitResult> = Promise.resolve({ ok: false, code: 'EXIT_INITIALIZATION_FAILED' })
const acceptedWrites = new Set<Promise<ExitResult>>()
const retiredIds = new Set<string>()
let activeAttempt: ExitAttempt | null = null
let completedCommit: { id: string; promise: Promise<ExitResult> } | null = null

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
function isDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  return localDateKey(new Date(year, month - 1, day)) === value
}
function isProfile(value: unknown): value is Profile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  return typeof row.name === 'string'
    && typeof row.joinDate === 'string' && Number.isFinite(Date.parse(row.joinDate))
    && Array.isArray(row.loginHistory) && row.loginHistory.every(item => typeof item === 'string')
    && Array.isArray(row.checkInDays) && row.checkInDays.every(item => typeof item === 'string' && isDateKey(item))
    && typeof row.totalUsageTime === 'number' && Number.isFinite(row.totalUsageTime) && row.totalUsageTime >= 0
}
function copyProfile(row: Profile): Profile {
  // Keep metadata the page does not own; only the check-in list is changed here.
  return { ...row, loginHistory: [...row.loginHistory], checkInDays: [...row.checkInDays] }
}
function formatTimestamp(value: unknown): string {
  if (typeof value !== 'string' || !value) return '未知'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return '未知'
  const pad = (number: number) => String(number).padStart(2, '0')
  return `${date.getFullYear()}年${pad(date.getMonth() + 1)}月${pad(date.getDate())}日 ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}
function duration(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '未知'
  const seconds = Math.max(0, Math.floor(value))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  return `${hours ? `${hours}小时` : ''}${hours || minutes ? `${minutes}分` : ''}${seconds % 60}秒`
}
const timeRows = computed(() => [
  { label: '第一次使用时间', value: formatTimestamp(profile.value?.joinDate) },
  { label: '本次登录时间', value: formatTimestamp(profile.value?.loginHistory[0]) },
  { label: '上一次登录时间', value: formatTimestamp(profile.value?.loginHistory[1]) },
  { label: '总使用时长', value: duration(usageTotalSeconds.value ?? profile.value?.totalUsageTime) },
  { label: '本次会话时长', value: duration(sessionSeconds.value) },
])
const checkedDates = computed(() => new Set(profile.value?.checkInDays ?? []))
const calendarTitle = computed(() => `${selectedMonth.value.getFullYear()}年${selectedMonth.value.getMonth() + 1}月`)
const calendarDays = computed(() => {
  const first = new Date(selectedMonth.value.getFullYear(), selectedMonth.value.getMonth(), 1)
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - first.getDay())
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index)
    const key = localDateKey(date)
    return {
      key, number: date.getDate(), inMonth: date.getMonth() === first.getMonth(),
      today: key === localDateKey(today.value), checked: checkedDates.value.has(key),
    }
  })
})
const calendarStats = computed(() => {
  const prefix = `${today.value.getFullYear()}-${String(today.value.getMonth() + 1).padStart(2, '0')}-`
  let streak = 0
  const cursor = new Date(today.value.getFullYear(), today.value.getMonth(), today.value.getDate())
  while (checkedDates.value.has(localDateKey(cursor))) {
    streak += 1
    cursor.setDate(cursor.getDate() - 1)
  }
  return [
    { label: '总登录天数', value: checkedDates.value.size },
    { label: '本月登录', value: [...checkedDates.value].filter(day => day.startsWith(prefix)).length },
    { label: '连续登录', value: streak },
  ]
})
function changeMonth(offset: number): void {
  selectedMonth.value = new Date(selectedMonth.value.getFullYear(), selectedMonth.value.getMonth() + offset, 1)
}

function rowsFor(id: MediaId): Resource[] | null {
  if (id !== 'videos') return pageRows.value[id]
  const videos = pageRows.value.videos
  const series = pageRows.value['anime-series']
  return videos && series ? [...videos, ...series] : null
}
function countFor(id: MediaId): number | string { return rowsFor(id)?.length ?? '?' }
function nonnegative(value: unknown): number { return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0 }
function sum(rows: Resource[], key: string): number { return rows.reduce((total, row) => total + nonnegative(row[key]), 0) }
function formatBytes(value: number): string {
  if (value === 0) return '0B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const exponent = Math.max(0, Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1))
  return `${Number((value / (1024 ** exponent)).toFixed(2))}${units[exponent]}`
}
function storageFor(rows: Resource[] | null, isGame = false): string {
  if (!rows) return '?'
  if (!rows.length) return '0B'
  let total = 0
  for (const row of rows) {
    const value = isGame ? row.folderSize : (row.fileSize ?? row.size)
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '未知'
    total += value
  }
  return formatBytes(total)
}
function gameDuration(rows: Resource[] | null): string {
  if (!rows) return '?'
  const minutes = Math.floor(sum(rows, 'playTime') / 60)
  const hours = Math.floor(minutes / 60)
  return `${hours ? `${hours}小时` : ''}${minutes % 60}分钟`
}
const detailGroups = computed(() => categories.map(category => {
  const rows = rowsFor(category.id)
  const metrics: Metric[] = [{ label: `${category.name}总数`, value: rows?.length ?? '?' }]
  if (category.id === 'games') {
    metrics.push(
      { label: '空间占用', value: storageFor(rows, true) },
      { label: '总游戏时长', value: gameDuration(rows) },
      { label: '已启动游戏', value: rows ? rows.filter(row => nonnegative(row.playCount) > 0).length : '?' },
    )
  } else if (category.id === 'images' || category.id === 'videos') {
    metrics.push(
      { label: '空间占用', value: storageFor(rows) },
      { label: '总浏览次数', value: rows ? sum(rows, 'clickCount') : '?' },
    )
  } else if (category.id === 'novels') {
    metrics.push({ label: '空间占用', value: storageFor(rows) })
  }
  return { ...category, metrics, storage: storageFor(rows), hasStorageNote: category.id === 'audio' }
}))
const reportTitle = computed(() => `${reportDate.value.getFullYear()}年${monthNames[reportDate.value.getMonth()]}月度报告`)
const reportPeriod = computed(() => `数据统计时间：${reportDate.value.getFullYear()}年${reportDate.value.getMonth() + 1}月1日 - ${reportDate.value.getDate()}日`)
const reportCategories = computed(() => {
  const year = reportDate.value.getFullYear()
  const month = reportDate.value.getMonth()
  const lower = new Date(year, month, 1).getTime()
  const upper = new Date(year, month, reportDate.value.getDate() + 1).getTime()
  return categories.map(category => {
    const rows = rowsFor(category.id)
    const count = rows ? rows.filter(row => {
      if (typeof row.addedDate !== 'string' || !row.addedDate) return false
      const value = new Date(row.addedDate).getTime()
      return Number.isFinite(value) && value >= lower && value < upper
    }).length : null
    return { ...category, count }
  })
})
const newResourceCount = computed(() => reportCategories.value.some(category => category.count === null)
  ? '?' : reportCategories.value.reduce((total, category) => total + (category.count ?? 0), 0))
const mediaReadFailed = computed(() => reportHasLoaded.value && pageIds.some(id => pageRows.value[id] === null))

async function refreshMonthlyReport(): Promise<void> {
  if (!alive || ended || refreshingReport.value) return
  const revision = ++mediaRevision
  refreshingReport.value = true
  loadingMedia.value = true
  const date = new Date()
  const reads = await Promise.all(pageIds.map(async id => {
    try {
      const result = await window.electronAPI?.sqliteGetPageData?.(id)
      if (result?.ok !== true || !Array.isArray(result.data)) return [id, null] as const
      if (!result.data.every(row => row && typeof row === 'object' && !Array.isArray(row))) return [id, null] as const
      return [id, result.data as Resource[]] as const
    } catch { return [id, null] as const }
  }))
  if (!alive || ended || revision !== mediaRevision) return
  pageRows.value = Object.fromEntries(reads) as PageRows
  reportDate.value = date
  reportHasLoaded.value = true
  loadingMedia.value = false
  refreshingReport.value = false
}

function persistProfile(snapshot: Profile): Promise<ExitResult> {
  const operation = (async (): Promise<ExitResult> => {
    try {
      const acknowledged = await saveManager.saveUserProfile(snapshot)
      if (acknowledged !== true) {
        failedWrite = true
        if (alive && !ended) profileError.value = '登录记录保存失败，请稍后重新打开统计页面。'
        return { ok: false, code: 'SAVE_FAILED' }
      }
      return { ok: true }
    } catch {
      failedWrite = true
      if (alive && !ended) profileError.value = '登录记录保存失败，请稍后重新打开统计页面。'
      return { ok: false, code: 'SAVE_FAILED' }
    }
  })()
  acceptedWrites.add(operation)
  void operation.then(() => acceptedWrites.delete(operation))
  return operation
}
async function saveUserProfile(): Promise<boolean> {
  if (!alive || ended || activeAttempt || !trustedProfile || !profile.value) return false
  return (await persistProfile(copyProfile(profile.value))).ok
}
async function synchronizeUsage(): Promise<void> {
  if (!alive || ended || usageReadPending) return
  usageReadPending = true
  const revision = ++usageRevision
  try {
    const snapshot = await saveManager.getUsageTimeSnapshot()
    if (!alive || ended || revision !== usageRevision) return
    if (typeof snapshot?.sessionSeconds === 'number' && Number.isFinite(snapshot.sessionSeconds)) sessionSeconds.value = Math.max(0, snapshot.sessionSeconds)
    if (typeof snapshot?.totalSeconds === 'number' && Number.isFinite(snapshot.totalSeconds)) usageTotalSeconds.value = Math.max(0, snapshot.totalSeconds)
    today.value = new Date()
  } catch {
    // A read failure does not authorize a profile save or erase the last trusted value.
  } finally { usageReadPending = false }
}
async function startReadOnlyUsage(): Promise<void> {
  if (!alive || ended) return
  try {
    const loaded = await saveManager.loadUserProfile({ requireTrustedRead: true })
    if (!alive || ended) return
    if (isProfile(loaded)) profile.value = copyProfile(loaded)
  } catch {
    if (!alive || ended) return
  }
  if (!alive || ended) return
  await synchronizeUsage()
  if (!alive || ended || usageTimer.value !== null) return
  usageTimer.value = setInterval(() => { void synchronizeUsage() }, 1000)
}
async function initializeProfile(): Promise<ExitResult> {
  let loaded: unknown
  try { loaded = await saveManager.loadUserProfile({ requireTrustedRead: true }) }
  catch {
    if (alive && !ended) profileError.value = '暂时无法读取登录记录。'
    return { ok: false, code: 'PROFILE_READ_UNTRUSTED' }
  }
  if (!alive || ended) return { ok: false, code: 'EXIT_PARTICIPANT_ENDED' }
  if (!isProfile(loaded)) {
    profileError.value = '登录记录格式无法确认。'
    return { ok: false, code: 'PROFILE_READ_UNTRUSTED' }
  }
  trustedProfile = true
  const snapshot = copyProfile(loaded)
  const key = localDateKey(new Date())
  if (!snapshot.checkInDays.includes(key)) snapshot.checkInDays.push(key)
  profile.value = snapshot
  // Initialization was accepted on mount; a later prepare must wait for this one write.
  const result = await persistProfile(copyProfile(snapshot))
  if (result.ok && alive && !ended) void startReadOnlyUsage()
  return result
}
function validAttemptId(id: string): boolean { return typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id }
function prepareExit(id: string): Promise<ExitResult> {
  if (!validAttemptId(id)) return Promise.resolve({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
  if (retiredIds.has(id)) return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
  if (!alive || ended) return Promise.resolve({ ok: false, code: 'EXIT_PARTICIPANT_ENDED' })
  if (activeAttempt) return activeAttempt.id === id ? activeAttempt.preparePromise : Promise.resolve({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
  const attempt: ExitAttempt = { id, status: 'preparing', cancelled: false, preparePromise: Promise.resolve({ ok: true }), commitPromise: null }
  activeAttempt = attempt
  // Capture accepted initialization and writes, excluding the read-only usage projection.
  const work = [initialization, ...acceptedWrites]
  attempt.preparePromise = Promise.all(work).then((results): ExitResult => {
    if (attempt.cancelled || activeAttempt !== attempt) return { ok: false, code: 'EXIT_PREPARE_CANCELLED' }
    if (!alive || ended) return { ok: false, code: 'EXIT_PARTICIPANT_ENDED' }
    const failure = results.find(result => !result.ok)
    if (failure || failedWrite) {
      attempt.status = 'failed'
      return failure ?? { ok: false, code: 'SAVE_FAILED' }
    }
    attempt.status = 'ready'
    return { ok: true }
  }).catch((): ExitResult => {
    if (attempt.cancelled || activeAttempt !== attempt) return { ok: false, code: 'EXIT_PREPARE_CANCELLED' }
    attempt.status = 'failed'
    return { ok: false, code: 'EXIT_INITIALIZATION_FAILED' }
  })
  return attempt.preparePromise
}
function abortExit(id: string): ExitResult {
  if (!validAttemptId(id)) return { ok: false, code: 'INVALID_EXIT_ATTEMPT' }
  if (!alive || ended || retiredIds.has(id) || activeAttempt?.id !== id) return { ok: false, code: 'STALE_EXIT_ATTEMPT' }
  if (activeAttempt.status === 'committing') return { ok: false, code: 'EXIT_COMMIT_IN_PROGRESS' }
  activeAttempt.cancelled = true
  retiredIds.add(id)
  activeAttempt = null
  return { ok: true }
}
function clearUsageTimer(): void {
  if (usageTimer.value !== null) clearInterval(usageTimer.value)
  usageTimer.value = null
}
function commitExit(id: string): Promise<ExitResult> {
  if (!validAttemptId(id)) return Promise.resolve({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
  if (completedCommit?.id === id) return completedCommit.promise
  if (retiredIds.has(id)) return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
  if (!alive || ended) return Promise.resolve({ ok: false, code: 'EXIT_PARTICIPANT_ENDED' })
  const attempt = activeAttempt
  if (!attempt || attempt.id !== id) return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
  if (attempt.commitPromise) return attempt.commitPromise
  if (attempt.status !== 'ready') return Promise.resolve({ ok: false, code: 'EXIT_NOT_PREPARED' })
  attempt.status = 'committing'
  attempt.commitPromise = Promise.resolve().then((): ExitResult => {
    if (!alive || attempt.cancelled || activeAttempt !== attempt) return { ok: false, code: 'EXIT_PREPARE_CANCELLED' }
    ended = true
    participantEnded.value = true
    usageRevision += 1
    mediaRevision += 1
    clearUsageTimer()
    retiredIds.add(id)
    activeAttempt = null
    return { ok: true }
  })
  completedCommit = { id, promise: attempt.commitPromise }
  return attempt.commitPromise
}

onMounted(() => {
  alive = true
  initialization = initializeProfile().catch(() => {
    if (alive && !ended) profileError.value = '登录记录初始化失败。'
    return { ok: false, code: 'EXIT_INITIALIZATION_FAILED' }
  })
  void refreshMonthlyReport()
})
onBeforeUnmount(() => {
  alive = false
  ended = true
  participantEnded.value = true
  usageRevision += 1
  mediaRevision += 1
  clearUsageTimer()
  if (activeAttempt) {
    activeAttempt.cancelled = true
    retiredIds.add(activeAttempt.id)
    activeAttempt = null
  }
})
defineExpose({ prepareExit, abortExit, commitExit, saveUserProfile, refreshMonthlyReport, usageTimer })
</script>

<template>
  <div class="grm-desktop-statistics">
    <div class="grm-desktop-statistics__body">
      <section class="grm-desktop-statistics__time" aria-labelledby="statistics-time-title">
        <div class="grm-desktop-statistics__section-title">
          <AppIcon name="recent" :size="18" decorative /><h2 id="statistics-time-title">与收藏馆的时光</h2>
        </div>
        <dl class="grm-desktop-statistics__time-list">
          <div v-for="row in timeRows" :key="row.label" class="grm-desktop-statistics__time-row">
            <dt class="grm-desktop-statistics__time-label">{{ row.label }}</dt><dd class="grm-desktop-statistics__time-value">{{ row.value }}</dd>
          </div>
        </dl>
        <p v-if="profileError" class="grm-desktop-statistics__status" role="status">{{ profileError }}</p>
      </section>
      <section class="grm-desktop-statistics__calendar" aria-labelledby="statistics-calendar-heading">
        <div class="grm-desktop-statistics__calendar-header">
          <div><h2 id="statistics-calendar-heading" class="grm-desktop-statistics__eyebrow">登录日历</h2><p class="grm-desktop-statistics__calendar-title" aria-live="polite">{{ calendarTitle }}</p></div>
          <div class="grm-desktop-statistics__calendar-controls">
            <button type="button" class="grm-desktop-statistics__calendar-nav" aria-label="上一个月" @click="changeMonth(-1)"><AppIcon name="chevron-left" :size="18" decorative /></button>
            <button type="button" class="grm-desktop-statistics__calendar-nav" aria-label="下一个月" @click="changeMonth(1)"><AppIcon name="chevron-right" :size="18" decorative /></button>
          </div>
        </div>
        <div class="grm-desktop-statistics__calendar-grid" role="table" :aria-label="calendarTitle + '登录记录'">
          <div class="grm-desktop-statistics__weekdays" role="row"><span v-for="day in weekDays" :key="day" class="grm-desktop-statistics__weekday" role="columnheader">{{ day }}</span></div>
          <div v-for="week in 6" :key="week" class="grm-desktop-statistics__week" role="row">
            <div v-for="day in calendarDays.slice((week - 1) * 7, week * 7)" :key="day.key" class="grm-desktop-statistics__day" :class="{ 'is-current-month': day.inMonth, 'is-other-month': !day.inMonth, 'is-today': day.today, 'is-checked': day.checked }" role="cell" :aria-label="day.key + (day.checked ? ' 已登录' : '') + (day.today ? ' 今天' : '')" :aria-current="day.today ? 'date' : undefined">
              <span class="grm-desktop-statistics__day-number">{{ day.number }}</span><span v-if="day.checked" class="grm-desktop-statistics__check-dot" aria-hidden="true"></span>
            </div>
          </div>
        </div>
        <div class="grm-desktop-statistics__calendar-stats"><div v-for="stat in calendarStats" :key="stat.label" class="grm-desktop-statistics__calendar-stat"><strong class="grm-desktop-statistics__calendar-number">{{ stat.value }}</strong><span class="grm-desktop-statistics__calendar-label">{{ stat.label }}</span></div></div>
      </section>
      <section class="grm-desktop-statistics__media" aria-labelledby="statistics-media-title">
        <div class="grm-desktop-statistics__section-title"><AppIcon name="archive" :size="18" decorative /><h2 id="statistics-media-title">收藏概览</h2><span class="grm-desktop-statistics__section-note">六类资源</span></div>
        <div class="grm-desktop-statistics__media-counts"><FunStatistic v-for="category in categories" :key="category.id" class="grm-desktop-statistics__media-count" :label="category.name" :icon="category.icon" :value="countFor(category.id)" :loading="loadingMedia" /></div>
        <div class="grm-desktop-statistics__details">
          <article v-for="group in detailGroups" :key="group.id" class="grm-desktop-statistics__detail">
            <h3 class="grm-desktop-statistics__detail-title"><AppIcon :name="group.icon" :size="18" decorative />{{ group.name }}</h3>
            <div class="grm-desktop-statistics__detail-metrics"><FunStatistic v-for="metric in group.metrics" :key="metric.label" class="grm-desktop-statistics__detail-item" :label="metric.label" :value="metric.value" :loading="loadingMedia" /></div>
            <p v-if="group.hasStorageNote" class="grm-desktop-statistics__storage-note">空间占用：{{ group.storage }}</p>
          </article>
        </div>
        <p v-if="mediaReadFailed" class="grm-desktop-statistics__status" role="status">部分资源暂时无法读取，相关统计显示为 ?。</p>
      </section>
      <section class="grm-desktop-statistics__report" aria-labelledby="statistics-report-title" :aria-busy="refreshingReport">
        <div class="grm-desktop-statistics__report-header">
          <div class="grm-desktop-statistics__report-title"><h6 id="statistics-report-title">{{ reportTitle }}</h6><p>{{ reportPeriod }}</p></div>
          <button class="grm-desktop-statistics__refresh" type="button" :disabled="refreshingReport || participantEnded" @click="refreshMonthlyReport"><AppIcon name="refresh" :size="18" decorative /><span>{{ refreshingReport ? '刷新中' : '刷新' }}</span></button>
        </div>
        <div class="grm-desktop-statistics__report-overview"><div><span class="grm-desktop-statistics__overview-label">本月新增资源</span><strong class="grm-desktop-statistics__overview-number">{{ newResourceCount }}</strong></div><p>每一次收藏，都是兴趣的新一页。</p></div>
        <h3 class="grm-desktop-statistics__report-heading">新增资源分布</h3>
        <dl class="grm-desktop-statistics__report-breakdown"><div v-for="category in reportCategories" :key="category.id"><dt><AppIcon :name="category.icon" :size="16" decorative />{{ category.name }}</dt><dd>{{ category.count ?? '?' }}</dd></div></dl>
      </section>
    </div>
  </div>
</template>

<style scoped>
.grm-desktop-statistics {
  position: relative;
  isolation: isolate;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  color: var(--text-primary);
  font-family: inherit;
  --statistics-surface: color-mix(in srgb, var(--bg-page) 76%, transparent);
  --statistics-inset: color-mix(in srgb, var(--color-primary-soft) 42%, transparent);
  --statistics-edge: color-mix(in srgb, var(--border-color) 78%, transparent);
}
.grm-desktop-statistics__body { display: grid; min-width: 0; gap: 24px; }
.grm-desktop-statistics__body > section { min-width: 0; }
.grm-desktop-statistics h2, .grm-desktop-statistics h3, .grm-desktop-statistics h6, .grm-desktop-statistics p, .grm-desktop-statistics dl, .grm-desktop-statistics dd { margin: 0; }
.grm-desktop-statistics__section-title { display: flex; align-items: center; gap: 9px; min-height: 38px; padding: 0 2px 10px; border-bottom: 1px solid var(--statistics-edge); margin-bottom: 12px; color: var(--text-primary); font-size: 1rem; font-weight: 600; line-height: 1.35; }
.grm-desktop-statistics__section-title h2 { font: inherit; }
.grm-desktop-statistics__section-title > .app-icon { color: var(--color-primary); flex: 0 0 auto; }
.grm-desktop-statistics__section-note { margin-inline-start: auto; color: var(--text-secondary); font-size: 12px; }
.grm-desktop-statistics__time-list { display: grid; }
.grm-desktop-statistics__time-row { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 5px 20px; min-width: 0; padding: 10px 12px; border-radius: 8px; line-height: 1.5; }
.grm-desktop-statistics__time-row:nth-child(odd) { background: var(--statistics-inset); }
.grm-desktop-statistics__time-label { color: var(--text-secondary); font-size: 0.875rem; font-weight: 400; line-height: 1.5; }
.grm-desktop-statistics__time-value { color: var(--text-primary); font-size: 0.875rem; font-weight: 500; line-height: 1.5; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.grm-desktop-statistics__calendar, .grm-desktop-statistics__report { padding: 20px; border: 1px solid var(--statistics-edge); border-radius: 18px; background: var(--statistics-surface); }
.grm-desktop-statistics__calendar-header, .grm-desktop-statistics__report-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.grm-desktop-statistics__eyebrow { color: var(--text-secondary); font-size: 12px; font-weight: 500; line-height: 1.5; }
.grm-desktop-statistics__calendar-title { padding-top: 4px; font-size: 1rem; font-weight: 600; line-height: 1.35; font-variant-numeric: tabular-nums; }
.grm-desktop-statistics__calendar-controls { display: flex; gap: 6px; }
.grm-desktop-statistics__calendar-nav, .grm-desktop-statistics__refresh { display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 44px; box-sizing: border-box; border: 1px solid var(--statistics-edge); border-radius: 10px; color: var(--text-primary); background: var(--statistics-inset); font: inherit; cursor: pointer; transition: background 150ms ease, border-color 150ms ease; }
.grm-desktop-statistics__calendar-nav { min-width: 44px; padding: 8px; font-size: 1.5rem; line-height: 1; }
.grm-desktop-statistics__refresh { flex: 0 0 auto; padding: 8px 12px; font-size: 0.875rem; line-height: 1.5; }
.grm-desktop-statistics button:hover:enabled { background: var(--color-primary-soft); border-color: var(--color-primary); }
.grm-desktop-statistics button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 3px; }
.grm-desktop-statistics button:disabled { cursor: default; opacity: 0.65; }
.grm-desktop-statistics__calendar-grid { margin-top: 18px; }
.grm-desktop-statistics__weekdays, .grm-desktop-statistics__week { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
.grm-desktop-statistics__weekdays { padding-bottom: 8px; text-align: center; color: var(--text-secondary); font-size: 12px; }
.grm-desktop-statistics__weekday { font-size: 0.75rem; font-weight: 500; line-height: 1.5; }
.grm-desktop-statistics__week { margin-top: 4px; }
.grm-desktop-statistics__day { position: relative; display: flex; align-items: center; justify-content: center; min-height: 38px; border: 1px solid transparent; border-radius: 9px; font-size: 13px; font-variant-numeric: tabular-nums; cursor: default; }
.grm-desktop-statistics__day-number { font-size: 0.875rem; font-weight: 500; line-height: 1.5; }
.grm-desktop-statistics__day.is-other-month { color: var(--text-secondary); opacity: 0.62; }
.grm-desktop-statistics__day.is-checked { color: var(--color-primary); background: var(--color-primary-soft, var(--bg-hover)); }
.grm-desktop-statistics__day.is-today { border-color: var(--color-primary); }
.grm-desktop-statistics__check-dot { position: absolute; width: 3px; height: 3px; border-radius: 50%; background: currentColor; bottom: 4px; pointer-events: none; }
.grm-desktop-statistics__calendar-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; padding-top: 16px; margin-top: 16px; border-top: 1px solid var(--statistics-edge); }
.grm-desktop-statistics__calendar-stat { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 5px 8px; }
.grm-desktop-statistics__calendar-number { font-size: 1.125rem; font-weight: 600; line-height: 1.25; font-variant-numeric: tabular-nums; }
.grm-desktop-statistics__calendar-label { color: var(--text-secondary); font-size: 0.875rem; font-weight: 400; line-height: 1.5; }
.grm-desktop-statistics__media-counts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0; border-bottom: 1px solid var(--statistics-edge); padding: 0 0 14px; }
.grm-desktop-statistics__media-count { box-sizing: border-box; min-width: 0; gap: 10px; padding: 12px; }
.grm-desktop-statistics__media-count :deep(.fun-statistic__icon),
.grm-desktop-statistics__detail-item :deep(.fun-statistic__icon) { min-inline-size: 18px; min-width: 18px; width: 18px; height: 18px; font-size: 18px; line-height: 1; }
.grm-desktop-statistics__media-count :deep(.app-icon),
.grm-desktop-statistics__detail-item :deep(.app-icon) { width: 18px; height: 18px; }
.grm-desktop-statistics__media-count :deep(.fun-statistic__value),
.grm-desktop-statistics__detail-item :deep(.fun-statistic__value) { font-size: 1.125rem; font-weight: 600; line-height: 1.3; margin-bottom: 3px; }
.grm-desktop-statistics__media-count :deep(.fun-statistic__label),
.grm-desktop-statistics__detail-item :deep(.fun-statistic__label) { font-size: 0.875rem; font-weight: 400; line-height: 1.5; }
.grm-desktop-statistics__media-count :deep(.fun-statistic__suffix),
.grm-desktop-statistics__detail-item :deep(.fun-statistic__suffix) { font-size: 0.875rem; line-height: 1.5; }
.grm-desktop-statistics__details { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 24px; }
.grm-desktop-statistics__detail { min-width: 0; padding: 18px 2px; border-bottom: 1px solid var(--statistics-edge); }
.grm-desktop-statistics__detail-title { display: flex; align-items: center; gap: 7px; color: var(--text-primary); font-size: 14px; font-weight: 650; }
.grm-desktop-statistics__detail-title .app-icon { color: var(--color-primary); }
.grm-desktop-statistics__detail-metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 12px; margin-top: 16px; }
.grm-desktop-statistics__detail-metrics :deep(.fun-statistic) { display: block; }
.grm-desktop-statistics__storage-note { color: var(--text-secondary); font-size: 12px; padding-top: 10px; }
.grm-desktop-statistics__report-title { min-width: 0; }
.grm-desktop-statistics__report-title h6 { color: var(--text-primary); font-size: 1rem; font-weight: 600; line-height: 1.35; }
.grm-desktop-statistics__report-title p { margin-top: 4px; color: var(--text-secondary); font-size: 0.875rem; line-height: 1.5; overflow-wrap: anywhere; }
.grm-desktop-statistics__report-overview { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; padding: 20px 0; }
.grm-desktop-statistics__report-overview > div { display: flex; align-items: baseline; flex-wrap: wrap; gap: 14px; }
.grm-desktop-statistics__overview-number { color: var(--color-primary); font-size: 1.125rem; font-weight: 600; line-height: 1.3; font-variant-numeric: tabular-nums; }
.grm-desktop-statistics__overview-label { color: var(--text-secondary); font-size: 0.875rem; font-weight: 400; line-height: 1.5; }
.grm-desktop-statistics__report-heading { color: var(--text-primary); font-size: 0.875rem; font-weight: 600; line-height: 1.5; }
.grm-desktop-statistics__report-overview p { color: var(--text-secondary); font-size: 12px; }
.grm-desktop-statistics__report-breakdown { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px 20px; padding-top: 16px; border-top: 1px solid var(--statistics-edge); }
.grm-desktop-statistics__report-breakdown > div { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; }
.grm-desktop-statistics__report-breakdown dt { display: flex; align-items: center; gap: 6px; color: var(--text-secondary); font-size: 12px; }
.grm-desktop-statistics__report-breakdown dd { font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; }
.grm-desktop-statistics__status { padding: 12px 2px 0; color: var(--text-secondary); font-size: 13px; line-height: 1.5; }
:global(html[data-theme="a"] #app .grm-desktop-statistics .grm-desktop-statistics__calendar),
:global(html[data-theme="a"] #app .grm-desktop-statistics .grm-desktop-statistics__report) { background: color-mix(in srgb, var(--bg-page) 72%, transparent); backdrop-filter: blur(12px); }
:global(html[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__section-title),
:global(html[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__section-title) { background: transparent; border-bottom-width: 1px; border-bottom-style: solid; border-bottom-color: var(--color-primary); border-radius: 0; }
:global(html[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__time-row),
:global(html[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__time-row) { border-radius: 4px; }
:global(html[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__calendar),
:global(html[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__report),
:global(html[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__calendar),
:global(html[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__report) { background: transparent; border: 0; border-radius: 0; padding: 0; box-shadow: none; backdrop-filter: none; }
:global(html[data-theme="d"] #app .grm-desktop-statistics .grm-desktop-statistics__section-title) { background-image: linear-gradient(90deg, var(--color-primary-soft), var(--color-accent-soft)); border-bottom-color: var(--color-accent); border-radius: 8px; padding-inline: 10px; }
:global(html[data-theme="d"] #app .grm-desktop-statistics .grm-desktop-statistics__calendar),
:global(html[data-theme="d"] #app .grm-desktop-statistics .grm-desktop-statistics__report) { background: linear-gradient(130deg, var(--color-primary-soft), transparent 68%), color-mix(in srgb, var(--bg-page) 80%, transparent); border-color: color-mix(in srgb, var(--color-primary) 25%, var(--border-color)); }
:global(html[data-theme="d"] #app .grm-desktop-statistics::before) { content: none; pointer-events: none; }
html[data-theme="a"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__time-label,
html[data-theme="b"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__time-label,
html[data-theme="d"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__time-label { font-weight: 500; }
html[data-theme="a"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__time-value,
html[data-theme="b"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__time-value,
html[data-theme="d"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__time-value { font-weight: 600; }
html[data-theme="a"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__day.is-current-month .grm-desktop-statistics__day-number,
html[data-theme="b"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__day.is-current-month .grm-desktop-statistics__day-number,
html[data-theme="d"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__day.is-current-month .grm-desktop-statistics__day-number { font-weight: 600; }
@media (max-width: 520px) {
  .grm-desktop-statistics__body { gap: 20px; }
  .grm-desktop-statistics__calendar, .grm-desktop-statistics__report { padding: 14px; }
  .grm-desktop-statistics__calendar-stats { gap: 4px; }
  .grm-desktop-statistics__calendar-stat { flex-direction: column; }
  .grm-desktop-statistics__media-count { padding: 12px 6px; gap: 7px; }
  .grm-desktop-statistics__details { gap: 0 16px; }
  .grm-desktop-statistics__detail-metrics { grid-template-columns: minmax(0, 1fr); }
  .grm-desktop-statistics__report-breakdown { gap: 12px; }
}
@media (prefers-reduced-motion: reduce) { .grm-desktop-statistics button { transition: none; } }
</style>
