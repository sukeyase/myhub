<template>
  <div class="user-view">
    <div class="user-content" data-reading-surface="module">
      <AppPageHeader
        class="user-page-header"
        :title="userPageHeader.title"
        :description="userPageHeader.description"
        :icon="userPageHeader.icon"
        :scene-readable="true"
      />

      <!-- 子页面导航 -->
      <nav class="user-nav" :aria-label="userNavLabel">
        <router-link
          v-for="tab in userTabs" 
          :key="tab.id"
          :to="{ name: `users-${tab.id}` }"
          class="user-nav-item"
          active-class="active"
        >
          <span class="user-view__nav-icon"><AppIcon :name="resolveIconKey(tab.icon)" decorative size="16" /></span>
          <span class="user-view__nav-text">{{ tab.name }}</span>
        </router-link>
      </nav>
      
      <!-- 子页面内容 -->
      <div ref="userBody" class="user-body">
        <div class="user-page-workspace">
          <router-view v-slot="{ Component }">
            <component :is="Component" :ref="setActiveUserChild" />
          </router-view>
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import AppIcon from '../components/common/AppIcon.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import i18n from '../locales'
import { resolveIconKey } from '../utils/iconRegistry'

type UserViewExitResult = { ok: true } | { ok: false; code: string }

interface UserViewExitParticipant {
  prepareExit(id: string): unknown
  abortExit(id: string): unknown
  commitExit(id: string): unknown
}

type UserViewExitAttemptStatus = 'preparing' | 'ready' | 'committing' | 'failed'

interface UserViewExitAttempt {
  id: string
  child: unknown
  routeFullPath: string
  status: UserViewExitAttemptStatus
  cancelled: boolean
  preparePromise: Promise<UserViewExitResult>
  commitPromise: Promise<UserViewExitResult> | null
}

interface UserViewExitState {
  alive: boolean
  ended: boolean
  child: unknown
  lease: UserViewExitAttempt | null
  retiredAttemptIds: Set<string>
}

interface UserViewRouteIdentity {
  name?: unknown
  matched: ReadonlyArray<{ name?: unknown }>
}

type ChildCommitOutcome = { kind: 'result'; value: unknown } | { kind: 'error' }

const userViewExitStates = new WeakMap<object, UserViewExitState>()
const userTabScrollAfterEachRemovers = new WeakMap<object, () => void>()

function getUserViewExitState(instance: object): UserViewExitState {
  let state = userViewExitStates.get(instance)
  if (!state) {
    state = {
      alive: true,
      ended: false,
      child: null,
      lease: null,
      retiredAttemptIds: new Set<string>()
    }
    userViewExitStates.set(instance, state)
  }
  return state
}

function isValidExitAttemptId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  if ((typeof value !== 'object' || value === null) && typeof value !== 'function') return false
  try {
    return typeof (value as { then?: unknown }).then === 'function'
  } catch {
    void Promise.resolve(value).catch(() => undefined)
    return false
  }
}

function isUserViewExitParticipant(value: unknown): value is UserViewExitParticipant {
  if (typeof value !== 'object' || value === null) return false
  try {
    const candidate = value as {
      prepareExit?: unknown
      abortExit?: unknown
      commitExit?: unknown
    }
    return typeof candidate.prepareExit === 'function'
      && typeof candidate.abortExit === 'function'
      && typeof candidate.commitExit === 'function'
  } catch {
    return false
  }
}

function normalizeExitResult(value: unknown): UserViewExitResult | null {
  if (typeof value !== 'object' || value === null) return null
  try {
    const candidate = value as { ok?: unknown; code?: unknown }
    if (candidate.ok === true) return { ok: true }
    if (candidate.ok === false && typeof candidate.code === 'string' && candidate.code.trim().length > 0) {
      return { ok: false, code: candidate.code }
    }
  } catch {
    return null
  }
  return null
}

function consumeUnexpectedPromise(value: PromiseLike<unknown>): void {
  void Promise.resolve(value).then(() => undefined, () => undefined)
}

function callCapturedChildAbort(attempt: UserViewExitAttempt): UserViewExitResult {
  const capturedChild = attempt.child
  if (!isUserViewExitParticipant(capturedChild)) {
    return { ok: false, code: 'EXIT_CHILD_UNAVAILABLE' }
  }
  try {
    const response: unknown = capturedChild.abortExit(attempt.id)
    if (isPromiseLike(response)) {
      consumeUnexpectedPromise(response)
      return { ok: false, code: 'EXIT_CHILD_FAILED' }
    }
    return normalizeExitResult(response) ?? { ok: false, code: 'EXIT_CHILD_FAILED' }
  } catch {
    return { ok: false, code: 'EXIT_CHILD_FAILED' }
  }
}

function retireUserViewExitAttempt(
  state: UserViewExitState,
  attempt: UserViewExitAttempt,
  cancelled = false
): void {
  if (cancelled) attempt.cancelled = true
  state.retiredAttemptIds.add(attempt.id)
  if (state.lease === attempt) state.lease = null
}

function isCurrentUserViewExitAttempt(
  state: UserViewExitState,
  attempt: UserViewExitAttempt,
  routeFullPath: string
): boolean {
  return state.alive
    && !state.ended
    && !attempt.cancelled
    && state.lease === attempt
    && state.child === attempt.child
    && routeFullPath === attempt.routeFullPath
}

function invalidateUserViewExitAttempt(state: UserViewExitState, attempt: UserViewExitAttempt): void {
  if (state.lease !== attempt || attempt.cancelled) return
  attempt.cancelled = true
  if (attempt.status === 'committing') return
  const abortResult = callCapturedChildAbort(attempt)
  if (abortResult.ok) {
    retireUserViewExitAttempt(state, attempt, true)
  } else {
    attempt.status = 'failed'
  }
}

function failUnexpectedPrepare(state: UserViewExitState, attempt: UserViewExitAttempt): UserViewExitResult {
  if (state.lease !== attempt || attempt.cancelled) {
    return { ok: false, code: 'EXIT_PREPARE_CANCELLED' }
  }
  const abortResult = callCapturedChildAbort(attempt)
  if (abortResult.ok) {
    retireUserViewExitAttempt(state, attempt, true)
  } else {
    attempt.status = 'failed'
  }
  return { ok: false, code: 'EXIT_CHILD_FAILED' }
}

function failUnexpectedCommit(state: UserViewExitState, attempt: UserViewExitAttempt): UserViewExitResult {
  if (state.lease !== attempt) {
    return { ok: false, code: state.alive ? 'EXIT_PREPARE_CANCELLED' : 'EXIT_USER_VIEW_ENDED' }
  }
  attempt.status = 'ready'
  const abortResult = callCapturedChildAbort(attempt)
  if (abortResult.ok) {
    retireUserViewExitAttempt(state, attempt, true)
  } else {
    attempt.status = 'failed'
  }
  if (!state.alive || state.ended) return { ok: false, code: 'EXIT_USER_VIEW_ENDED' }
  if (attempt.cancelled || state.child !== attempt.child) {
    return { ok: false, code: 'EXIT_PREPARE_CANCELLED' }
  }
  return { ok: false, code: 'EXIT_CHILD_FAILED' }
}

function isUsersParentRoute(route: UserViewRouteIdentity): boolean {
  return route.matched.some(record => record.name === 'users')
}

function isInternalUserChildSwitch(
  to: UserViewRouteIdentity,
  from: UserViewRouteIdentity
): boolean {
  return isUsersParentRoute(to) && isUsersParentRoute(from) && to.name !== from.name
}

export default {
  name: 'UserView',
  components: { AppIcon, AppPageHeader },
  computed: {
    userPageHeader() {
      const activeTab = this.userTabs.find(tab => this.$route.name === 'users-' + tab.id)
      return {
        title: activeTab?.name || i18n.global.t('views.users.name'),
        description: i18n.global.t('views.users.description'),
        icon: activeTab?.icon || 'user'
      }
    },
    userNavLabel() {
      return i18n.global.t('views.users.navLabel')
    },
    userTabs() {
      return [
        {
          id: 'profile',
          name: i18n.global.t('views.users.profile'),
          icon: 'user'
        },
        {
          id: 'achievements',
          name: i18n.global.t('views.users.achievements'),
          icon: 'trophy'
        },
        {
          id: 'statistics',
          name: i18n.global.t('views.users.statistics'),
          icon: 'chart'
        }
      ]
    }
  },
  methods: {
    resolveIconKey,
    setActiveUserChild(value: unknown) {
      const state = getUserViewExitState(this)
      if (state.child === value) return
      state.child = value
      const attempt = state.lease
      if (attempt && attempt.child !== value) {
        invalidateUserViewExitAttempt(state, attempt)
      }
    },
    prepareExit(id: string): Promise<UserViewExitResult> {
      if (!isValidExitAttemptId(id)) {
        return Promise.resolve<UserViewExitResult>({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      }

      const state = getUserViewExitState(this)
      if (state.retiredAttemptIds.has(id)) {
        return Promise.resolve<UserViewExitResult>({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      }
      if (!state.alive || state.ended) {
        return Promise.resolve<UserViewExitResult>({ ok: false, code: 'EXIT_USER_VIEW_ENDED' })
      }
      if (state.lease) {
        if (state.lease.id === id) {
          return state.lease.cancelled
            ? Promise.resolve<UserViewExitResult>({ ok: false, code: 'EXIT_PREPARE_CANCELLED' })
            : state.lease.preparePromise
        }
        return Promise.resolve<UserViewExitResult>({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      }

      const attempt: UserViewExitAttempt = {
        id,
        child: state.child,
        routeFullPath: this.$route.fullPath,
        status: 'preparing',
        cancelled: false,
        preparePromise: Promise.resolve<UserViewExitResult>({ ok: false, code: 'EXIT_PREPARE_CANCELLED' }),
        commitPromise: null
      }
      state.lease = attempt

      const capturedChild = attempt.child
      if (!isUserViewExitParticipant(capturedChild)) {
        attempt.preparePromise = Promise.resolve<UserViewExitResult>({ ok: false, code: 'EXIT_CHILD_UNAVAILABLE' })
        retireUserViewExitAttempt(state, attempt)
        return attempt.preparePromise
      }

      let childPrepareResult: unknown
      try {
        childPrepareResult = capturedChild.prepareExit(id)
      } catch {
        attempt.preparePromise = Promise.resolve(failUnexpectedPrepare(state, attempt))
        return attempt.preparePromise
      }
      if (!isPromiseLike(childPrepareResult)) {
        attempt.preparePromise = Promise.resolve(failUnexpectedPrepare(state, attempt))
        return attempt.preparePromise
      }

      attempt.preparePromise = Promise.resolve(childPrepareResult).then((childResult: unknown): UserViewExitResult => {
        if (!isCurrentUserViewExitAttempt(state, attempt, this.$route.fullPath)) {
          if (state.lease === attempt) invalidateUserViewExitAttempt(state, attempt)
          return { ok: false, code: 'EXIT_PREPARE_CANCELLED' }
        }

        const normalizedResult = normalizeExitResult(childResult)
        if (!normalizedResult) return failUnexpectedPrepare(state, attempt)
        if (!normalizedResult.ok) {
          retireUserViewExitAttempt(state, attempt)
          return normalizedResult
        }

        attempt.status = 'ready'
        return { ok: true }
      }).catch((): UserViewExitResult => failUnexpectedPrepare(state, attempt))
      return attempt.preparePromise
    },
    abortExit(id: string): UserViewExitResult {
      if (!isValidExitAttemptId(id)) return { ok: false, code: 'INVALID_EXIT_ATTEMPT' }

      const state = getUserViewExitState(this)
      if (state.retiredAttemptIds.has(id)) return { ok: false, code: 'STALE_EXIT_ATTEMPT' }
      if (!state.alive || state.ended) return { ok: false, code: 'STALE_EXIT_ATTEMPT' }

      const attempt = state.lease
      if (!attempt || attempt.id !== id) return { ok: false, code: 'STALE_EXIT_ATTEMPT' }
      if (attempt.status === 'committing') return { ok: false, code: 'EXIT_COMMIT_IN_PROGRESS' }

      const abortResult = callCapturedChildAbort(attempt)
      if (!abortResult.ok) return abortResult
      retireUserViewExitAttempt(state, attempt, true)
      return { ok: true }
    },
    commitExit(id: string): Promise<UserViewExitResult> {
      if (!isValidExitAttemptId(id)) {
        return Promise.resolve<UserViewExitResult>({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      }

      const state = getUserViewExitState(this)
      if (state.retiredAttemptIds.has(id)) {
        return Promise.resolve<UserViewExitResult>({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      }
      if (!state.alive || state.ended) {
        return Promise.resolve<UserViewExitResult>({ ok: false, code: 'EXIT_USER_VIEW_ENDED' })
      }

      const attempt = state.lease
      if (!attempt || attempt.id !== id) {
        return Promise.resolve<UserViewExitResult>({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      }
      if (attempt.cancelled) return Promise.resolve<UserViewExitResult>({ ok: false, code: 'EXIT_PREPARE_CANCELLED' })
      if (attempt.commitPromise) return attempt.commitPromise
      if (attempt.status === 'preparing') {
        return Promise.resolve<UserViewExitResult>({ ok: false, code: 'EXIT_NOT_PREPARED' })
      }
      if (attempt.status !== 'ready') {
        return Promise.resolve<UserViewExitResult>({ ok: false, code: 'EXIT_NOT_PREPARED' })
      }
      if (!isCurrentUserViewExitAttempt(state, attempt, this.$route.fullPath)) {
        invalidateUserViewExitAttempt(state, attempt)
        return Promise.resolve<UserViewExitResult>({ ok: false, code: 'EXIT_PREPARE_CANCELLED' })
      }

      const capturedChild = attempt.child
      if (!isUserViewExitParticipant(capturedChild)) {
        attempt.status = 'failed'
        attempt.commitPromise = Promise.resolve<UserViewExitResult>({ ok: false, code: 'EXIT_CHILD_UNAVAILABLE' })
        return attempt.commitPromise
      }

      attempt.status = 'committing'
      let childCommitResult: unknown
      try {
        childCommitResult = capturedChild.commitExit(id)
      } catch {
        childCommitResult = null
      }

      let childOutcome: Promise<ChildCommitOutcome>
      if (isPromiseLike(childCommitResult)) {
        childOutcome = Promise.resolve(childCommitResult).then(
          (value: unknown): ChildCommitOutcome => ({ kind: 'result', value }),
          (): ChildCommitOutcome => ({ kind: 'error' })
        )
      } else {
        childOutcome = Promise.resolve<ChildCommitOutcome>({ kind: 'error' })
      }

      attempt.commitPromise = childOutcome.then((outcome: ChildCommitOutcome): UserViewExitResult => {
        if (outcome.kind === 'error') return failUnexpectedCommit(state, attempt)

        const normalizedResult = normalizeExitResult(outcome.value)
        if (!normalizedResult) return failUnexpectedCommit(state, attempt)
        if (!normalizedResult.ok) {
          if (state.lease === attempt) attempt.status = 'failed'
          return normalizedResult
        }
        if (!isCurrentUserViewExitAttempt(state, attempt, this.$route.fullPath)) {
          if (state.lease === attempt) retireUserViewExitAttempt(state, attempt, true)
          return { ok: false, code: state.alive && !state.ended ? 'EXIT_PREPARE_CANCELLED' : 'EXIT_USER_VIEW_ENDED' }
        }

        state.ended = true
        retireUserViewExitAttempt(state, attempt)
        return { ok: true }
      }).catch((): UserViewExitResult => failUnexpectedCommit(state, attempt))
      return attempt.commitPromise
    }
  },
  beforeRouteUpdate(to: UserViewRouteIdentity, from: UserViewRouteIdentity) {
    const state = userViewExitStates.get(this)
    if (state?.lease) return false
    if (state?.ended && isInternalUserChildSwitch(to, from)) return false
    return true
  },
  beforeRouteLeave() {
    const state = userViewExitStates.get(this)
    return !state?.lease
  },
  mounted() {
    getUserViewExitState(this)
    const removeAfterEach = this.$router.afterEach((to, from, failure) => {
      if (failure || !isInternalUserChildSwitch(to, from)) return
      const body = this.$refs.userBody
      if (body instanceof HTMLElement) body.scrollTop = 0
    })
    userTabScrollAfterEachRemovers.set(this, removeAfterEach)
    console.log('用户页面已加载')
    // 如果当前路由是 /users，重定向到 profile
    if (this.$route.path === '/users') {
      this.$router.replace({ name: 'users-profile' })
    }
  },
  beforeUnmount() {
    const removeAfterEach = userTabScrollAfterEachRemovers.get(this)
    if (removeAfterEach) removeAfterEach()
    userTabScrollAfterEachRemovers.delete(this)

    const state = userViewExitStates.get(this)
    if (!state) return

    state.alive = false
    state.ended = true
    const attempt = state.lease
    if (attempt) {
      attempt.cancelled = true
      if (attempt.status !== 'committing') callCapturedChildAbort(attempt)
      retireUserViewExitAttempt(state, attempt, true)
    }
    state.child = null
  }
}
</script>

<style scoped>
.user-view {
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.user-content {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.user-page-header {
  flex: 0 0 auto;
  min-width: 0;
  margin: 0;
  padding: var(--spacing-md) clamp(16px, 2.4vw, 28px) 0;
}

/* Keep the full B/module path in :global(); Vue drops a local suffix after a partial global selector. */
:global(:root[data-theme="b"][data-color-scheme="light"] .user-view),
:global(:root[data-theme="b"][data-color-scheme="dark"] .user-view) {
  box-sizing: border-box;
  margin: var(--spacing-xl);
  height: calc(100% - var(--spacing-xl) - var(--spacing-xl));
}

:global(:root[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"]),
:global(:root[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"]) {
  box-sizing: border-box;
  border-radius: var(--radius-xl);
}

:global(:root[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"] .user-page-header),
:global(:root[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"] .user-page-header) {
  padding: var(--spacing-lg) var(--spacing-lg) 0;
}

.user-nav {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
  padding: 12px clamp(16px, 2.4vw, 28px);
  background: transparent;
  border-bottom: 1px solid var(--border-color);
}

.user-nav-item {
  display: inline-flex;
  align-items: center;
  flex: 0 1 auto;
  max-width: 100%;
  gap: 8px;
  min-height: 44px;
  box-sizing: border-box;
  padding: 8px 14px;
  cursor: pointer;
  border: 1px solid transparent;
  border-radius: 12px;
  transition: color 160ms ease, background-color 160ms ease, border-color 160ms ease;
  color: var(--text-secondary);
  background: transparent;
  text-decoration: none;
}

.user-nav-item:hover {
  background: var(--color-primary-soft, var(--bg-hover));
  color: var(--color-primary, var(--text-primary));
}

.user-nav-item.active {
  color: var(--text-primary);
  background: var(--color-primary-soft, var(--bg-hover));
  border-color: color-mix(in srgb, var(--color-primary, var(--accent-color)) 28%, var(--border-color));
  font-weight: 600;
}

.user-nav-item:focus-visible {
  position: relative;
  z-index: 1;
  outline: 2px solid var(--color-primary, var(--accent-color));
  outline-offset: 2px;
  border-radius: 12px;
}

:global([data-theme="a"] .user-view .user-nav) {
  background: color-mix(in srgb, var(--bg-card) 72%, transparent);
  backdrop-filter: blur(0.75rem) saturate(120%);
  -webkit-backdrop-filter: blur(0.75rem) saturate(120%);
  border-bottom-color: color-mix(in srgb, var(--border-color) 82%, transparent);
}

:global(:root[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"] .user-nav),
:global(:root[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"] .user-nav) {
  margin: 0;
  padding: var(--spacing-md) var(--spacing-lg);
  border: 0;
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: var(--border-color);
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

:global(:root[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"] .user-nav-item.active),
:global(:root[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"] .user-nav-item.active) {
  border-radius: 10px;
}

:global([data-theme="d"] .user-view .user-nav) {
  position: relative;
  border-bottom-color: transparent;
  background: linear-gradient(180deg, color-mix(in srgb, var(--bg-card) 64%, transparent), transparent);
}

:global([data-theme="d"] .user-view .user-nav::after) {
  content: '';
  position: absolute;
  inset-inline: clamp(16px, 2.4vw, 28px);
  bottom: 0;
  height: 2px;
  border-radius: 999px;
  background: linear-gradient(
    90deg,
    transparent,
    color-mix(in srgb, var(--color-primary) 48%, transparent),
    color-mix(in srgb, var(--color-accent) 55%, transparent),
    color-mix(in srgb, var(--color-primary) 48%, transparent),
    transparent
  );
  pointer-events: none;
}

.user-view__nav-icon {
  display: inline-flex;
  flex: 0 0 18px;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
}

.user-view__nav-text {
  min-width: 0;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.user-body {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  padding: clamp(16px, 2.2vw, 24px) clamp(16px, 2.4vw, 28px);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  overflow: auto;
  overscroll-behavior: contain;
}

.user-page-workspace {
  flex: 0 1 48rem;
  width: 100%;
  max-width: 48rem;
  min-width: 0;
  min-height: 100%;
}

@media (max-width: 520px) {
  .user-nav {
    gap: 6px;
    padding-inline: 16px;
  }

  .user-nav-item {
    padding-inline: 12px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .user-nav-item {
    transition: none;
  }
}
</style>
