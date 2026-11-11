<template>
  <Teleport to="body">
    <div
      v-if="renderVisible"
      ref="dialogHost"
      class="game-process-binding-dialog-host"
      role="dialog"
      aria-modal="true"
      :aria-label="t('views.gameProcessBinding.title')"
      :aria-describedby="descriptionId"
      tabindex="-1"
      @keydown.capture="handleDialogKeydown"
    >
      <FunModal
        :model-value="true"
        :title="t('views.gameProcessBinding.title')"
        content-class="game-process-binding-dialog__sheet"
        max-width="min(42rem, calc(100vw - 32px))"
        :close-label="t('views.gameProcessBinding.close')"
        :close-disabled="busy"
        @update:model-value="handleModalVisibility"
      >
        <main class="game-process-binding-dialog__body">
          <section class="game-process-binding-dialog__resource" :aria-label="resourceName">
            <span class="game-process-binding-dialog__resource-icon" aria-hidden="true">
              <AppIcon name="game" decorative size="20" />
            </span>
            <div class="game-process-binding-dialog__resource-copy">
              <p class="game-process-binding-dialog__resource-name">{{ resourceName }}</p>
              <p class="game-process-binding-dialog__timing">{{ t('views.gameProcessBinding.timing') }}</p>
            </div>
          </section>

          <div class="game-process-binding-dialog__toolbar">
            <div class="game-process-binding-dialog__heading-copy">
              <h4 :id="listLabelId" class="game-process-binding-dialog__list-title">
                {{ t('views.gameProcessBinding.candidates') }}
              </h4>
              <span class="game-process-binding-dialog__count">
                {{ t('views.gameProcessBinding.candidateCount', { count: candidates.length }) }}
              </span>
            </div>
            <button
              ref="refreshButton"
              type="button"
              class="game-process-binding-dialog__button game-process-binding-dialog__button--secondary game-process-binding-dialog__refresh"
              :disabled="busy || loading || outcomeUncertain"
              @click="refreshCandidates"
            >
              <AppIcon name="refresh" decorative size="16" />
              <span>{{ t('views.gameProcessBinding.refresh') }}</span>
            </button>
          </div>

          <p
            v-if="statusMessage"
            class="game-process-binding-dialog__status"
            :class="statusClass"
            :role="statusRole"
            aria-live="polite"
          >
            <AppIcon v-if="statusIcon" :name="statusIcon" decorative size="16" />
            <span>{{ statusMessage }}</span>
          </p>

          <p
            v-if="truncated && !loading && !listError"
            class="game-process-binding-dialog__truncated"
            role="note"
          >{{ t('views.gameProcessBinding.truncated') }}</p>

          <div
            ref="candidateList"
            class="game-process-binding-dialog__candidates"
            role="radiogroup"
            :aria-labelledby="listLabelId"
            :aria-describedby="descriptionId"
            :aria-disabled="!canChooseCandidate"
            :tabindex="canChooseCandidate ? -1 : 0"
          >
            <label
              v-for="(candidate, index) in candidates"
              :key="candidate.candidateId"
              class="game-process-binding-dialog__candidate"
              :class="{
                'game-process-binding-dialog__candidate--selected': selectedCandidateId === candidate.candidateId,
                'game-process-binding-dialog__candidate--blocked': blockedCandidateIds.has(candidate.candidateId),
                'game-process-binding-dialog__candidate--readonly': snapshotReadonly,
              }"
            >
              <input
                :ref="element => setCandidateElement(candidate.candidateId, element)"
                class="game-process-binding-dialog__radio"
                type="radio"
                :name="radioGroupName"
                :value="candidate.candidateId"
                :checked="selectedCandidateId === candidate.candidateId"
                :disabled="!isCandidateSelectable(candidate)"
                :tabindex="radioTabIndex(candidate, index)"
                :aria-label="candidateAccessibleName(candidate)"
                @focus="focusedCandidateId = candidate.candidateId"
                @change="selectCandidate(candidate.candidateId)"
                @keydown="handleCandidateKeydown($event, candidate.candidateId)"
              />
              <span class="game-process-binding-dialog__candidate-copy">
                <span class="game-process-binding-dialog__candidate-identity">
                  <strong>{{ candidate.displayName }}</strong>
                  <span class="game-process-binding-dialog__pid">{{ t('views.gameProcessBinding.pid', { pid: candidate.pid }) }}</span>
                </span>
                <code class="game-process-binding-dialog__path" dir="ltr">{{ candidate.imagePath }}</code>
                <span v-if="candidate.windowTitle || formatStartedAt(candidate.startedAt)" class="game-process-binding-dialog__metadata">
                  <span v-if="candidate.windowTitle" class="game-process-binding-dialog__window-title">
                    {{ t('views.gameProcessBinding.windowTitle', { title: candidate.windowTitle }) }}
                  </span>
                  <span v-if="formatStartedAt(candidate.startedAt)" class="game-process-binding-dialog__started-at">
                    {{ t('views.gameProcessBinding.startedAt', { date: formatStartedAt(candidate.startedAt) }) }}
                  </span>
                </span>
              </span>
            </label>
          </div>

          <p :id="descriptionId" class="game-process-binding-dialog__hint">
            {{ t('views.gameProcessBinding.hint') }}
          </p>
        </main>

        <template #footer>
          <div class="game-process-binding-dialog__actions">
            <button
              type="button"
              class="game-process-binding-dialog__button game-process-binding-dialog__button--quiet game-process-binding-dialog__abandon"
              :disabled="busy || loading || outcomeUncertain"
              @click="abandonAttempt"
            >{{ t('views.gameProcessBinding.abandon') }}</button>
            <button
              type="button"
              class="game-process-binding-dialog__button game-process-binding-dialog__button--secondary game-process-binding-dialog__later"
              :disabled="busy"
              @click="requestDismiss('later')"
            >{{ t('views.gameProcessBinding.later') }}</button>
            <button
              type="button"
              class="game-process-binding-dialog__button game-process-binding-dialog__button--primary game-process-binding-dialog__confirm"
              :disabled="!canConfirm"
              @click="confirmBinding"
            >{{ busy && busyAction === 'bind' ? t('views.gameProcessBinding.confirming') : t('views.gameProcessBinding.confirm') }}</button>
          </div>
        </template>
      </FunModal>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from './common/AppIcon.vue'
import FunModal from '../fun-ui/feedback/Modal/FunModal.vue'
import { activateFocusTrap, isolateBackground } from '../utils/modalFocus'
import type {
  GameSessionBindingCancelInput,
  GameSessionBindingOperationResult,
  GameSessionCandidate,
  GameSessionCandidateBindingInput,
  GameSessionCandidatesInput,
  GameSessionCandidatesResult,
  GameSessionConfirmedSnapshot,
  GameSessionResourceRef,
  GameSessionSnapshot,
  GameSessionSyncInput,
  GameSessionSyncResult,
} from '../types/gameSession'

const instanceId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID()
  : 'fallback-' + Math.random().toString(36).slice(2)

type PickerCloseReason = 'close' | 'escape' | 'later' | 'bound' | 'attempt-closed' | 'context-changed'
type BusyAction = 'bind' | 'sync' | 'cancel-attempt' | null
type PickerContext = { resourceRef: GameSessionResourceRef; sessionId: string }

const props = defineProps<{
  modelValue: boolean
  resourceRef: GameSessionResourceRef
  sessionId: string
  resourceName: string
  returnFocusTarget?: HTMLElement | null
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  close: [reason: PickerCloseReason]
  cancel: [reason: 'close' | 'escape' | 'later' | 'abandon']
  session: [snapshot: GameSessionSnapshot]
  bound: [snapshot: GameSessionConfirmedSnapshot]
}>()

const { t, locale } = useI18n()
const dialogHost = ref<HTMLElement | null>(null)
const candidateList = ref<HTMLElement | null>(null)
const refreshButton = ref<HTMLButtonElement | null>(null)
const candidates = ref<GameSessionCandidate[]>([])
const selectedCandidateId = ref<string | null>(null)
const focusedCandidateId = ref<string | null>(null)
const selectionId = ref<string | null>(null)
const expiresAt = ref<number | null>(null)
const loading = ref(false)
const listLoaded = ref(false)
const listError = ref(false)
const truncated = ref(false)
const expired = ref(false)
const stale = ref(false)
const noticeKey = ref<string | null>(null)
const outcomeUncertain = ref(false)
const busy = ref(false)
const busyAction = ref<BusyAction>(null)
const dismissed = ref(false)
const blockedCandidateIds = ref(new Set<string>())
const descriptionId = 'game-process-binding-description-' + instanceId
const listLabelId = 'game-process-binding-candidate-label-' + instanceId
const radioGroupName = 'game-session-candidate-' + instanceId

let requestGeneration = 0
let viewGeneration = 0
let alive = true
let activeContext: PickerContext | null = null
let busyContext: PickerContext | null = null
let queuedListContext: PickerContext | null = null
let rememberedOpener: HTMLElement | null = null
let releaseTrap: (() => void) | null = null
let restoreBackground: (() => void) | null = null
let expiryTimer: ReturnType<typeof setTimeout> | null = null
let focusFallbackGeneration = 0
const candidateElements = new Map<string, HTMLInputElement>()

const renderVisible = computed(() => props.modelValue && !dismissed.value)
const snapshotReadonly = computed(() => expired.value || stale.value)
const canChooseCandidate = computed(() =>
  !busy.value && !loading.value && !outcomeUncertain.value && !snapshotReadonly.value &&
  candidates.value.some(candidate => !blockedCandidateIds.value.has(candidate.candidateId)),
)

function currentContext(): PickerContext {
  return {
    resourceRef: { resourceType: props.resourceRef.resourceType, resourceId: props.resourceRef.resourceId },
    sessionId: props.sessionId,
  }
}

function sameContext(left: PickerContext | null, right: PickerContext | null): boolean {
  return Boolean(left && right &&
    left.resourceRef.resourceType === right.resourceRef.resourceType &&
    left.resourceRef.resourceId === right.resourceRef.resourceId &&
    left.sessionId === right.sessionId)
}

function matchesSnapshot(snapshot: GameSessionSnapshot, context: PickerContext): boolean {
  return snapshot.sessionId === context.sessionId &&
    snapshot.resourceRef.resourceType === context.resourceRef.resourceType &&
    snapshot.resourceRef.resourceId === context.resourceRef.resourceId
}

function isCandidateSuccess(result: GameSessionCandidatesResult): result is Extract<GameSessionCandidatesResult, { success: true }> {
  return 'success' in result && result.success === true
}

function isOperationSuccess(result: GameSessionBindingOperationResult): result is Extract<GameSessionBindingOperationResult, { success: true }> {
  return 'success' in result && result.success === true
}

function isSyncSuccess(result: GameSessionSyncResult): result is Extract<GameSessionSyncResult, { success: true }> {
  return 'success' in result && result.success === true
}

function isConfirmedSnapshot(snapshot: GameSessionSnapshot): snapshot is GameSessionConfirmedSnapshot {
  return typeof snapshot.confirmedAt === 'number' && Number.isFinite(snapshot.confirmedAt) &&
    snapshot.phase !== 'binding-required' && snapshot.phase !== 'binding-closed'
}

function api() {
  return typeof window === 'undefined' ? undefined : window.electronAPI
}

async function listCandidates(input: GameSessionCandidatesInput): Promise<GameSessionCandidatesResult | null> {
  const bridge = api()
  if (typeof bridge?.listGameSessionCandidates !== 'function') return null
  try {
    return await bridge.listGameSessionCandidates(input)
  } catch {
    return null
  }
}

async function bindCandidate(input: GameSessionCandidateBindingInput): Promise<GameSessionBindingOperationResult | null> {
  const bridge = api()
  if (typeof bridge?.bindGameSessionCandidate !== 'function') return null
  try {
    return await bridge.bindGameSessionCandidate(input)
  } catch {
    return null
  }
}

async function cancelBinding(input: GameSessionBindingCancelInput): Promise<GameSessionBindingOperationResult | null> {
  const bridge = api()
  if (typeof bridge?.cancelGameSessionBinding !== 'function') return null
  try {
    return await bridge.cancelGameSessionBinding(input)
  } catch {
    return null
  }
}

async function syncAttempt(context: PickerContext): Promise<GameSessionSyncResult | null> {
  const bridge = api()
  if (typeof bridge?.syncGameSessions !== 'function') return null
  const input: GameSessionSyncInput = {
    targets: [{ resourceRef: context.resourceRef, sessionId: context.sessionId }],
  }
  try {
    return await bridge.syncGameSessions(input)
  } catch {
    return null
  }
}

function emitSnapshot(snapshot: GameSessionSnapshot, context: PickerContext): boolean {
  if (!matchesSnapshot(snapshot, context)) return false
  emit('session', snapshot)
  if (isConfirmedSnapshot(snapshot)) emit('bound', snapshot)
  return true
}

function clearExpiryTimer(): void {
  if (expiryTimer !== null) clearTimeout(expiryTimer)
  expiryTimer = null
}

function hasOtherModal(): boolean {
  const ownDialog = dialogHost.value
  return Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'))
    .some(dialog => dialog !== ownDialog && dialog.isConnected)
}

function markExpired(expectedSelectionId: string, expectedExpiry: number): void {
  if (selectionId.value !== expectedSelectionId || expiresAt.value !== expectedExpiry) return
  if (Date.now() < expectedExpiry) return
  const active = document.activeElement
  const radioHadFocus = active instanceof HTMLInputElement && Boolean(candidateList.value?.contains(active))
  const confirmHadFocus = active instanceof HTMLElement && Boolean(dialogHost.value?.contains(active)) &&
    active.classList.contains('game-process-binding-dialog__confirm')
  const expectedView = viewGeneration
  expired.value = true
  noticeKey.value = 'expired'
  clearExpiryTimer()
  if (confirmHadFocus) dialogHost.value?.focus()
  if (radioHadFocus) {
    void nextTick(() => {
      if (!alive || expectedView !== viewGeneration || !renderVisible.value || hasOtherModal()) return
      const current = document.activeElement
      const disabledRadio = current instanceof HTMLInputElement && current.disabled
      if ((current === document.body || current === null || disabledRadio) && candidateList.value?.tabIndex === 0) {
        candidateList.value.focus()
      }
    })
  }
}

function scheduleExpiry(expectedSelectionId: string, expectedExpiry: number): void {
  clearExpiryTimer()
  const delay = expectedExpiry - Date.now()
  if (delay <= 0) {
    markExpired(expectedSelectionId, expectedExpiry)
    return
  }
  if (delay > 2_147_000_000) return
  expiryTimer = setTimeout(() => markExpired(expectedSelectionId, expectedExpiry), delay)
}

function observeExpiry(): boolean {
  const id = selectionId.value
  const deadline = expiresAt.value
  if (!id || deadline === null) return expired.value
  if (Date.now() >= deadline) markExpired(id, deadline)
  return expired.value
}

function isCurrentDialog(context: PickerContext, generation: number): boolean {
  return alive && renderVisible.value && sameContext(activeContext, context) && requestGeneration === generation
}

function resetListState(): void {
  clearExpiryTimer()
  candidates.value = []
  selectedCandidateId.value = null
  focusedCandidateId.value = null
  selectionId.value = null
  expiresAt.value = null
  loading.value = false
  listLoaded.value = false
  listError.value = false
  truncated.value = false
  expired.value = false
  stale.value = false
  noticeKey.value = null
  outcomeUncertain.value = false
  blockedCandidateIds.value = new Set<string>()
}

function requestSelectionCancellation(context: PickerContext, selectedId: string): void {
  const input: GameSessionBindingCancelInput = {
    resourceRef: context.resourceRef,
    sessionId: context.sessionId,
    scope: 'selection',
    selectionId: selectedId,
  }
  void cancelBinding(input).then(result => {
    if (alive && result && isOperationSuccess(result)) emitSnapshot(result.session, context)
  })
}

function dismissWithoutSelectionCancellation(reason: PickerCloseReason, updateModel = true): void {
  const closingContext = activeContext
  dismissed.value = true
  viewGeneration += 1
  requestGeneration += 1
  queuedListContext = null
  resetListState()
  activeContext = null
  releaseFocus(true, closingContext)
  if (updateModel) emit('update:modelValue', false)
  emit('close', reason)
}

function requestDismiss(reason: 'close' | 'escape' | 'later'): void {
  if (busy.value || !renderVisible.value) return
  emit('cancel', reason)
  const context = activeContext
  const currentSelectionId = selectionId.value
  if (context && currentSelectionId) requestSelectionCancellation(context, currentSelectionId)
  dismissWithoutSelectionCancellation(reason)
}

function handleExternalClose(): void {
  if (dismissed.value && activeContext === null) return
  const closingContext = activeContext
  const context = activeContext
  const currentSelectionId = selectionId.value
  if (!busy.value && context && currentSelectionId) requestSelectionCancellation(context, currentSelectionId)
  resetListState()
  dismissed.value = false
  activeContext = null
  queuedListContext = null
  viewGeneration += 1
  requestGeneration += 1
  releaseFocus(true, closingContext)
}

function dismissForContextChange(): void {
  const context = activeContext
  const currentSelectionId = selectionId.value
  if (!busy.value && context && currentSelectionId) requestSelectionCancellation(context, currentSelectionId)
  dismissWithoutSelectionCancellation('context-changed')
}

function releaseBusy(context: PickerContext): void {
  if (!sameContext(busyContext, context)) return
  busy.value = false
  busyAction.value = null
  busyContext = null
  const nextContext = activeContext
  const queuedContext = queuedListContext
  queuedListContext = null
  if (nextContext && renderVisible.value && queuedContext && sameContext(queuedContext, nextContext)) {
    void startCandidateList(nextContext)
  } else if (nextContext && renderVisible.value && !sameContext(nextContext, context)) {
    void startCandidateList(nextContext)
  }
}

function focusRefreshIfNeeded(generation: number, shouldFallback: boolean): void {
  if (!shouldFallback) return
  const fallbackGeneration = ++focusFallbackGeneration
  void nextTick(() => {
    if (fallbackGeneration !== focusFallbackGeneration || !alive || !renderVisible.value || generation !== requestGeneration) return
    const active = document.activeElement
    if (active !== document.body && active !== null) return
    if (candidateList.value?.tabIndex === 0) {
      candidateList.value.focus()
      return
    }
    if (refreshButton.value && !refreshButton.value.disabled) refreshButton.value.focus()
  })
}

async function startCandidateList(context: PickerContext): Promise<void> {
  if (!renderVisible.value || !sameContext(activeContext, context)) return
  if (busy.value) {
    queuedListContext = busyContext && !sameContext(busyContext, context) ? context : null
    return
  }
  queuedListContext = null
  const listHadFocus = Boolean(candidateList.value?.contains(document.activeElement))
  const previousSelectionId = selectionId.value
  const generation = ++requestGeneration
  if (previousSelectionId) requestSelectionCancellation(context, previousSelectionId)
  resetListState()
  loading.value = true
  focusRefreshIfNeeded(generation, listHadFocus)

  const result = await listCandidates({ resourceRef: context.resourceRef, sessionId: context.sessionId })
  if (!result || !('success' in result && result.success === true)) {
    if (!isCurrentDialog(context, generation)) return
    loading.value = false
    listLoaded.value = true
    listError.value = true
    return
  }

  if (!isCurrentDialog(context, generation)) {
    requestSelectionCancellation(context, result.selectionId)
    return
  }

  candidates.value = result.candidates.slice()
  selectionId.value = result.selectionId
  expiresAt.value = result.expiresAt
  truncated.value = result.truncated
  focusedCandidateId.value = result.candidates.find(candidate => !blockedCandidateIds.value.has(candidate.candidateId))?.candidateId ?? null
  loading.value = false
  listLoaded.value = true
  if (!Number.isFinite(result.expiresAt)) {
    expired.value = true
    noticeKey.value = 'expired'
  } else {
    scheduleExpiry(result.selectionId, result.expiresAt)
  }
  focusRefreshIfNeeded(generation, listHadFocus)
}

async function refreshCandidates(): Promise<void> {
  if (busy.value || loading.value || outcomeUncertain.value || !activeContext) return
  await startCandidateList(activeContext)
}

function isCandidateSelectable(candidate: GameSessionCandidate): boolean {
  if (busy.value || loading.value || outcomeUncertain.value || snapshotReadonly.value) return false
  return !blockedCandidateIds.value.has(candidate.candidateId)
}

function radioTabIndex(candidate: GameSessionCandidate, index: number): number {
  if (!isCandidateSelectable(candidate)) return -1
  const selectedFocusId = candidates.value.find(item =>
    item.candidateId === focusedCandidateId.value && isCandidateSelectable(item),
  )?.candidateId ?? candidates.value.find(item => isCandidateSelectable(item))?.candidateId
  return (selectedFocusId === candidate.candidateId || (!selectedFocusId && index === 0)) ? 0 : -1
}

function setCandidateElement(candidateId: string, element: unknown): void {
  if (element instanceof HTMLInputElement) candidateElements.set(candidateId, element)
  else candidateElements.delete(candidateId)
}

function focusDialogHostIfDisabledControlWillLoseFocus(): void {
  const host = dialogHost.value
  const active = document.activeElement
  if (!host || !(active instanceof HTMLElement) || !host.contains(active)) return
  if (active.matches('button:not([disabled]), input:not([disabled])')) host.focus()
}

function selectCandidate(candidateId: string): void {
  if (observeExpiry()) return
  const candidate = candidates.value.find(item => item.candidateId === candidateId)
  if (!candidate || !isCandidateSelectable(candidate)) return
  focusedCandidateId.value = candidateId
  selectedCandidateId.value = candidateId
}

function focusCandidate(candidateId: string): void {
  const candidate = candidates.value.find(item => item.candidateId === candidateId)
  if (!candidate || !isCandidateSelectable(candidate)) return
  focusedCandidateId.value = candidateId
  selectedCandidateId.value = candidateId
  void nextTick(() => {
    const element = candidateElements.get(candidateId)
    if (!element || !element.isConnected) return
    element.focus()
    element.scrollIntoView?.({ block: 'nearest' })
  })
}

function handleCandidateKeydown(event: KeyboardEvent, candidateId: string): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowRight' && event.key !== 'ArrowUp' && event.key !== 'ArrowLeft') return
  event.preventDefault()
  if (observeExpiry()) return
  const available = candidates.value.filter(isCandidateSelectable)
  if (available.length < 2) return
  const currentIndex = available.findIndex(candidate => candidate.candidateId === candidateId)
  if (currentIndex < 0) return
  const direction = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1
  const nextIndex = (currentIndex + direction + available.length) % available.length
  focusCandidate(available[nextIndex].candidateId)
}

function candidateAccessibleName(candidate: GameSessionCandidate): string {
  return [candidate.displayName, t('views.gameProcessBinding.pid', { pid: candidate.pid }), candidate.imagePath]
    .concat(candidate.windowTitle ? [candidate.windowTitle] : [])
    .join(', ')
}

function formatStartedAt(value?: number): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  try {
    return new Intl.DateTimeFormat(locale.value || undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
  } catch {
    return date.toLocaleString()
  }
}

const canConfirm = computed(() => Boolean(
  !busy.value && !loading.value && !listError.value && !outcomeUncertain.value &&
  !snapshotReadonly.value && selectionId.value && selectedCandidateId.value &&
  expiresAt.value !== null && Date.now() < expiresAt.value &&
  candidates.value.some(candidate => candidate.candidateId === selectedCandidateId.value && isCandidateSelectable(candidate)),
))

const statusMessage = computed(() => {
  if (busy.value) {
    if (busyContext && !sameContext(busyContext, currentContext())) return t('views.gameProcessBinding.previousOperation')
    if (busyAction.value === 'sync') return t('views.gameProcessBinding.checkingResult')
    if (busyAction.value === 'cancel-attempt') return t('views.gameProcessBinding.canceling')
    return t('views.gameProcessBinding.confirming')
  }
  if (outcomeUncertain.value) return t('views.gameProcessBinding.unconfirmed')
  if (noticeKey.value) return t('views.gameProcessBinding.' + noticeKey.value)
  if (loading.value) return t('views.gameProcessBinding.loading')
  if (listError.value) return t('views.gameProcessBinding.unavailable')
  if (listLoaded.value && candidates.value.length === 0) return t('views.gameProcessBinding.empty')
  return ''
})

const statusClass = computed(() => {
  if (listError.value || noticeKey.value === 'exitFinishing' || noticeKey.value === 'attemptEnded' || noticeKey.value === 'unavailable') {
    return 'game-process-binding-dialog__status--error'
  }
  if (noticeKey.value || expired.value || stale.value || outcomeUncertain.value) {
    return 'game-process-binding-dialog__status--warning'
  }
  return 'game-process-binding-dialog__status--neutral'
})

const statusRole = computed(() => listError.value || noticeKey.value === 'exitFinishing' ? 'alert' : 'status')
const statusIcon = computed(() => statusClass.value.endsWith('--error') || statusClass.value.endsWith('--warning') ? 'warning' : '')

function setNoticeForError(error: string): void {
  if (error === 'CANDIDATE_STALE' || error === 'CANDIDATE_EXPIRED') {
    stale.value = true
    noticeKey.value = error === 'CANDIDATE_EXPIRED' ? 'expired' : 'stale'
    return
  }
  if (error === 'PROCESS_ALREADY_BOUND') {
    if (selectedCandidateId.value) blockedCandidateIds.value = new Set([...blockedCandidateIds.value, selectedCandidateId.value])
    selectedCandidateId.value = null
    noticeKey.value = 'alreadyBound'
    return
  }
  if (error === 'EXIT_FINISHING') {
    noticeKey.value = 'exitFinishing'
    outcomeUncertain.value = true
    selectionId.value = null
    clearExpiryTimer()
    return
  }
  if (error === 'GAME_SESSION_CHANGED') {
    noticeKey.value = 'attemptEnded'
    outcomeUncertain.value = true
    selectionId.value = null
    clearExpiryTimer()
    return
  }
  noticeKey.value = 'unavailable'
}

function closeForResolvedSnapshot(snapshot: GameSessionSnapshot, context: PickerContext, reason: 'bound' | 'attempt-closed'): void {
  emitSnapshot(snapshot, context)
  releaseBusy(context)
  if (!sameContext(activeContext, context) || !renderVisible.value) return
  selectionId.value = null
  clearExpiryTimer()
  dismissWithoutSelectionCancellation(reason)
}

async function recoverUncertainBinding(context: PickerContext, generation: number): Promise<void> {
  busyAction.value = 'sync'
  const result = await syncAttempt(context)
  if (result && isSyncSuccess(result)) {
    const matching = result.sessions.filter(snapshot => matchesSnapshot(snapshot, context))
    const confirmed = matching.find(isConfirmedSnapshot)
    if (confirmed) {
      closeForResolvedSnapshot(confirmed, context, 'bound')
      return
    }
    const closed = matching.find(snapshot => snapshot.phase === 'binding-closed')
    if (closed) {
      emitSnapshot(closed, context)
      releaseBusy(context)
      if (isCurrentDialog(context, generation)) {
        noticeKey.value = 'attemptEnded'
        outcomeUncertain.value = true
        selectionId.value = null
        clearExpiryTimer()
      }
      return
    }
    const pending = matching.find(snapshot => snapshot.phase === 'binding-required')
    if (pending) emitSnapshot(pending, context)
  }

  releaseBusy(context)
  if (!isCurrentDialog(context, generation)) return
  outcomeUncertain.value = true
  selectionId.value = null
  clearExpiryTimer()
  noticeKey.value = null
}

async function confirmBinding(): Promise<void> {
  if (busy.value || !activeContext) return
  if (observeExpiry()) return
  const context = activeContext
  const currentSelectionId = selectionId.value
  const candidateId = selectedCandidateId.value
  if (!currentSelectionId || !candidateId || !canConfirm.value) return
  const generation = requestGeneration
  const input: GameSessionCandidateBindingInput = {
    resourceRef: context.resourceRef,
    sessionId: context.sessionId,
    selectionId: currentSelectionId,
    candidateId,
  }

  busy.value = true
  busyAction.value = 'bind'
  busyContext = context
  focusDialogHostIfDisabledControlWillLoseFocus()
  noticeKey.value = null
  try {
    const result = await bindCandidate(input)
    if (result && isOperationSuccess(result)) {
      if (!matchesSnapshot(result.session, context)) {
        await recoverUncertainBinding(context, generation)
        return
      }
      if (isConfirmedSnapshot(result.session)) {
        closeForResolvedSnapshot(result.session, context, 'bound')
        return
      }
      if (result.session.phase === 'binding-closed') {
        emitSnapshot(result.session, context)
        releaseBusy(context)
        if (isCurrentDialog(context, generation)) {
          noticeKey.value = 'attemptEnded'
          outcomeUncertain.value = true
          selectionId.value = null
          clearExpiryTimer()
        }
        return
      }
      await recoverUncertainBinding(context, generation)
      return
    }

    const error = result && 'success' in result && result.success === false ? result.error : ''
    if (error === 'BINDING_BUSY' || error === '' || !result || ('ok' in result && result.ok === false)) {
      await recoverUncertainBinding(context, generation)
      return
    }
    releaseBusy(context)
    if (!isCurrentDialog(context, generation)) return
    setNoticeForError(error)
  } catch {
    await recoverUncertainBinding(context, generation)
  }
}

async function abandonAttempt(): Promise<void> {
  if (busy.value || loading.value || outcomeUncertain.value || !activeContext) return
  const context = activeContext
  const generation = requestGeneration
  const input: GameSessionBindingCancelInput = {
    resourceRef: context.resourceRef,
    sessionId: context.sessionId,
    scope: 'attempt',
  }
  busy.value = true
  busyAction.value = 'cancel-attempt'
  busyContext = context
  focusDialogHostIfDisabledControlWillLoseFocus()
  emit('cancel', 'abandon')
  const result = await cancelBinding(input)
  if (!result || !isOperationSuccess(result) || !matchesSnapshot(result.session, context)) {
    releaseBusy(context)
    if (!isCurrentDialog(context, generation)) return
    noticeKey.value = result && 'success' in result && result.success === false && result.error === 'GAME_SESSION_CHANGED'
      ? 'attemptEnded'
      : 'cancelFailed'
    return
  }

  if (isConfirmedSnapshot(result.session)) {
    closeForResolvedSnapshot(result.session, context, 'bound')
    return
  }
  emitSnapshot(result.session, context)
  if (result.session.phase !== 'binding-closed') {
    releaseBusy(context)
    if (!isCurrentDialog(context, generation)) return
    noticeKey.value = 'cancelFailed'
    return
  }

  releaseBusy(context)
  if (!isCurrentDialog(context, generation)) return
  selectionId.value = null
  dismissWithoutSelectionCancellation('attempt-closed')
}

function handleModalVisibility(visible: boolean): void {
  if (!visible) requestDismiss('close')
}

function handleDialogKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  requestDismiss('escape')
}

function releaseFocus(restore: boolean, closingContext: PickerContext | null = activeContext): void {
  const expectedView = viewGeneration
  releaseTrap?.()
  releaseTrap = null
  restoreBackground?.()
  restoreBackground = null
  const remembered = rememberedOpener
  const validRemembered = remembered?.isConnected && remembered !== document.body && remembered !== document.documentElement
    ? remembered
    : null
  const fallback = props.returnFocusTarget?.isConnected ? props.returnFocusTarget : null
  const target = validRemembered ?? fallback
  rememberedOpener = null
  if (!restore || !target?.isConnected) return
  void nextTick(() => {
    if (!alive || expectedView !== viewGeneration || renderVisible.value || activeContext !== null) return
    if (closingContext && !sameContext(closingContext, currentContext())) return
    if (hasOtherModal()) return
    const current = document.activeElement
    if (!target.isConnected) return
    if (current === document.body || current === target || (current instanceof HTMLElement && !current.isConnected)) target.focus()
  })
}

function activateFocus(context: PickerContext, generation: number): void {
  void nextTick(() => {
    const host = dialogHost.value
    if (!host || generation !== viewGeneration || !alive || !renderVisible.value || !sameContext(activeContext, context)) return
    restoreBackground = isolateBackground({ root: document.body, modalElement: host })
    releaseTrap = activateFocusTrap({ container: host, initialFocus: host })
  })
}

watch(
  () => [props.modelValue, props.resourceRef.resourceType, props.resourceRef.resourceId, props.sessionId] as const,
  ([visible], previous) => {
    if (!visible) {
      handleExternalClose()
      return
    }

    const context = currentContext()
    if (previous?.[0] && activeContext && !sameContext(activeContext, context)) {
      dismissForContextChange()
      return
    }
    if (!previous?.[0] || (!activeContext && !dismissed.value)) {
      resetListState()
      dismissed.value = false
      activeContext = context
      const focusGeneration = ++viewGeneration
      const active = document.activeElement
      rememberedOpener = props.returnFocusTarget ?? (active instanceof HTMLElement ? active : null)
      activateFocus(context, focusGeneration)
      void startCandidateList(context)
    }
  },
  { immediate: true, flush: 'post' },
)

onBeforeUnmount(() => {
  alive = false
  const context = activeContext
  const currentSelectionId = selectionId.value
  if (!busy.value && context && currentSelectionId) requestSelectionCancellation(context, currentSelectionId)
  clearExpiryTimer()
  viewGeneration += 1
  requestGeneration += 1
  releaseFocus(false)
})
</script>

<style scoped lang="scss">

.game-process-binding-dialog-host {
  position: relative;
  z-index: 1000;
}

:deep(.game-process-binding-dialog__sheet) {
  container: game-process-picker / inline-size;
  width: min(42rem, calc(100vw - 32px));
  max-width: min(42rem, calc(100vw - 32px));
  max-height: min(42rem, calc(100dvh - 32px));
  min-width: 0;
  overflow: hidden;
  color: var(--text-primary);
  background: var(--surface-popover-background, var(--bg-popover));
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-xl, 1rem);
  box-shadow: var(--shadow-md, 0 20px 40px var(--shadow-dark, rgba(0, 0, 0, 0.2)));
  backdrop-filter: var(--surface-sheet-filter, none);
  -webkit-backdrop-filter: var(--surface-sheet-filter, none);
}

:deep(.fun-modal__header) {
  gap: 12px;
  padding: 12px 20px;
  border-color: var(--surface-border-color, var(--border-color));
}

:deep(.fun-modal__title) {
  min-width: 0;
  color: var(--text-primary);
  font-size: var(--font-size-xl, 1.25rem);
  font-weight: var(--font-weight-semibold, 600);
  line-height: 1.25;
  overflow-wrap: anywhere;
}

:deep(.fun-modal__close) {
  display: grid;
  place-items: center;
  flex: none;
  inline-size: max(44px, var(--control-min-block-size, 2.75rem));
  block-size: max(44px, var(--control-min-block-size, 2.75rem));
  border-radius: var(--radius-md, 0.5rem);
}

:deep(.fun-modal__close:focus-visible) {
  outline: 2px solid var(--color-primary-active, var(--color-primary));
  outline-offset: 2px;
}

:deep(.fun-modal__body) {
  display: flex;
  min-block-size: 0;
  overflow: hidden;
  padding: 0;
}

:deep(.fun-modal__footer) {
  display: block;
  flex: none;
  padding: 12px 20px;
  border-color: var(--surface-border-color, var(--border-color));
}

.game-process-binding-dialog__body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 12px;
  min-inline-size: 0;
  min-block-size: 0;
  padding: 16px 20px;
}

.game-process-binding-dialog__resource {
  display: flex;
  align-items: center;
  gap: 10px;
  min-inline-size: 0;
  padding: 8px 10px;
  border: 1px solid var(--theme-surface-edge, var(--surface-border-color, var(--border-color)));
  border-radius: var(--radius-md, 0.5rem);
  background: var(--theme-canvas-material, var(--color-primary-soft));
}

.game-process-binding-dialog__resource-icon {
  display: grid;
  flex: none;
  place-items: center;
  inline-size: 36px;
  block-size: 36px;
  border-radius: var(--radius-sm, 0.375rem);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.game-process-binding-dialog__resource-copy,
.game-process-binding-dialog__candidate-copy,
.game-process-binding-dialog__heading-copy {
  min-inline-size: 0;
}

.game-process-binding-dialog__resource-name,
.game-process-binding-dialog__timing,
.game-process-binding-dialog__hint {
  margin: 0;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.game-process-binding-dialog__resource-name {
  color: var(--text-primary);
  font-size: var(--font-size-md, 1rem);
  font-weight: var(--font-weight-semibold, 600);
}

.game-process-binding-dialog__timing,
.game-process-binding-dialog__hint {
  color: var(--text-secondary);
  font-size: var(--font-size-sm, 0.8125rem);
}

.game-process-binding-dialog__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
  min-inline-size: 0;
}

.game-process-binding-dialog__heading-copy {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 8px;
}

.game-process-binding-dialog__list-title {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-md, 1rem);
  font-weight: var(--font-weight-semibold, 600);
}

.game-process-binding-dialog__count {
  color: var(--text-secondary);
  font-size: var(--font-size-sm, 0.8125rem);
  font-variant-numeric: tabular-nums;
}

.game-process-binding-dialog__button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-inline-size: 44px;
  min-block-size: max(44px, var(--control-min-block-size, 2.75rem));
  padding: 6px 12px;
  border: 1px solid transparent;
  border-radius: var(--radius-md, 0.5rem);
  font: inherit;
  font-weight: var(--font-weight-semibold, 600);
  line-height: 1.35;
  text-align: center;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.game-process-binding-dialog__button:focus-visible {
  outline: 2px solid var(--color-primary-active, var(--color-primary));
  outline-offset: 2px;
}

.game-process-binding-dialog__button:disabled {
  opacity: 0.56;
  cursor: not-allowed;
}

.game-process-binding-dialog__button--primary {
  color: var(--action-primary-fg, var(--text-on-accent, #fff));
  background: var(--color-primary);
}

.game-process-binding-dialog__button--primary:hover:not(:disabled) {
  background: var(--color-primary-hover, var(--color-primary));
}

.game-process-binding-dialog__button--secondary {
  color: var(--text-primary);
  border-color: var(--surface-border-color, var(--border-color));
  background: var(--action-secondary-bg);
}

.game-process-binding-dialog__button--secondary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--action-secondary-bg) 84%, var(--color-primary-soft));
}

.game-process-binding-dialog__button--quiet {
  color: var(--text-secondary);
  background: transparent;
}

.game-process-binding-dialog__button--quiet:hover:not(:disabled) {
  color: var(--text-primary);
  background: var(--action-secondary-bg);
}

.game-process-binding-dialog__refresh {
  flex: none;
}

.game-process-binding-dialog__status,
.game-process-binding-dialog__truncated {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0;
  min-inline-size: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm, 0.8125rem);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.game-process-binding-dialog__status--warning,
.game-process-binding-dialog__status--error {
  padding: 8px 10px;
  border-radius: var(--radius-md, 0.5rem);
  color: var(--text-primary);
  background: var(--status-warning-soft);
}

.game-process-binding-dialog__status--error {
  background: var(--status-error-soft, var(--status-warning-soft));
}

.game-process-binding-dialog__status :deep(.app-icon) {
  flex: none;
  margin-block-start: 1px;
}

.game-process-binding-dialog__candidates {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 8px;
  min-inline-size: 0;
  min-block-size: 96px;
  max-block-size: clamp(10rem, 42dvh, 24rem);
  overflow-x: hidden;
  overflow-y: auto;
  padding: 4px;
  margin: -4px;
  border-radius: var(--radius-lg, 0.75rem);
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}

.game-process-binding-dialog__candidates:focus-visible {
  outline: 2px solid var(--color-primary-active, var(--color-primary));
  outline-offset: 2px;
}

.game-process-binding-dialog__candidate {
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr);
  align-items: start;
  gap: 10px;
  min-inline-size: 0;
  padding: 10px;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-lg, 0.75rem);
  color: var(--text-primary);
  background: color-mix(in srgb, var(--bg-card) 92%, transparent);
  cursor: pointer;
}

.game-process-binding-dialog__candidate:hover:not(.game-process-binding-dialog__candidate--readonly):not(.game-process-binding-dialog__candidate--blocked) {
  background: var(--action-secondary-bg);
}

.game-process-binding-dialog__candidate--selected {
  border-color: var(--theme-surface-edge, var(--color-primary));
  background: var(--color-primary-soft);
}

.game-process-binding-dialog__candidate--readonly,
.game-process-binding-dialog__candidate--blocked {
  cursor: default;
}

.game-process-binding-dialog__radio {
  inline-size: 20px;
  block-size: 20px;
  margin: 1px 0 0;
  accent-color: var(--color-primary);
}

.game-process-binding-dialog__radio:focus-visible {
  outline: 2px solid var(--color-primary-active, var(--color-primary));
  outline-offset: 3px;
}

.game-process-binding-dialog__candidate-copy {
  display: grid;
  gap: 5px;
}

.game-process-binding-dialog__candidate-identity {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  min-inline-size: 0;
  line-height: 1.4;
}

.game-process-binding-dialog__candidate-identity strong {
  min-inline-size: 0;
  font-size: var(--font-size-md, 1rem);
  font-weight: var(--font-weight-semibold, 600);
  overflow-wrap: anywhere;
}

.game-process-binding-dialog__pid {
  color: var(--text-secondary);
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: var(--font-size-sm, 0.8125rem);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.game-process-binding-dialog__path {
  display: block;
  min-inline-size: 0;
  color: var(--text-secondary);
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: var(--font-size-base, 0.875rem);
  line-height: 1.5;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: normal;
}

.game-process-binding-dialog__metadata {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  min-inline-size: 0;
  color: var(--text-tertiary, var(--text-secondary));
  font-size: var(--font-size-sm, 0.8125rem);
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.game-process-binding-dialog__window-title,
.game-process-binding-dialog__started-at {
  min-inline-size: 0;
  overflow-wrap: anywhere;
}

.game-process-binding-dialog__hint {
  flex: none;
}

.game-process-binding-dialog__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-inline-size: 0;
}

.game-process-binding-dialog__abandon {
  margin-inline-end: auto;
}

@container game-process-picker (max-width: 32rem) {
  .game-process-binding-dialog__actions {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    align-items: stretch;
  }

  .game-process-binding-dialog__abandon {
    margin: 0;
  }

  .game-process-binding-dialog__confirm {
    grid-column: 1 / -1;
  }
}

@media (max-height: 30rem) {
  :deep(.fun-modal__body) {
    overflow-y: auto;
  }

  .game-process-binding-dialog__candidates {
    flex: none;
    max-block-size: none;
    overflow: visible;
    scrollbar-gutter: auto;
  }
}
</style>
