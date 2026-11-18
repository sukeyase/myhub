<template>
  <section class="database-snapshot-settings" aria-labelledby="database-snapshot-settings-title">
    <h3 id="database-snapshot-settings-title" class="database-snapshot-settings__heading">
      {{ t('settings.databaseSnapshot.title') }}
    </h3>

    <div class="database-snapshot-settings__rows">
      <article class="database-snapshot-settings__row" data-testid="database-snapshot-create-row">
        <div class="database-snapshot-settings__copy">
          <h4 class="database-snapshot-settings__row-title">
            {{ t('settings.databaseSnapshot.backupTitle') }}
          </h4>
          <p class="database-snapshot-settings__description">
            {{ t('settings.databaseSnapshot.backupDescription') }}
          </p>
        </div>

        <div class="database-snapshot-settings__actions">
          <button
            type="button"
            class="database-snapshot-settings__button database-snapshot-settings__button--primary"
            data-testid="database-snapshot-create"
            :disabled="isPending || isExitActionsBlocked"
            :aria-busy="isPending"
            :aria-label="t('settings.databaseSnapshot.createButton')"
            @click="onCreateClick"
          >
            {{ t('settings.databaseSnapshot.createButton') }}
          </button>
          <button
            type="button"
            class="database-snapshot-settings__button database-snapshot-settings__button--secondary"
            data-testid="database-snapshot-open-last"
            :disabled="isPending || isExitActionsBlocked || !hasCreatedSnapshot"
            :aria-busy="isPending"
            :aria-label="t('settings.databaseSnapshot.openLastButton')"
            @click="onOpenLastClick"
          >
            {{ t('settings.databaseSnapshot.openLastButton') }}
          </button>
        </div>
      </article>

      <article class="database-snapshot-settings__row" data-testid="database-snapshot-inspect-row">
        <div class="database-snapshot-settings__copy">
          <h4 class="database-snapshot-settings__row-title">
            {{ t('settings.databaseSnapshot.inspectTitle') }}
          </h4>
          <p class="database-snapshot-settings__description">
            {{ t('settings.databaseSnapshot.inspectDescription') }}
          </p>
        </div>

        <div class="database-snapshot-settings__actions">
          <button
            type="button"
            class="database-snapshot-settings__button database-snapshot-settings__button--secondary"
            data-testid="database-snapshot-inspect"
            :disabled="isPending || isExitActionsBlocked"
            :aria-busy="isPending"
            :aria-label="t('settings.databaseSnapshot.inspectButton')"
            @click="onInspectClick"
          >
            {{ t('settings.databaseSnapshot.inspectButton') }}
          </button>
        </div>

        <div
          v-if="lastValidatedManifest"
          class="database-snapshot-settings__summary"
          data-testid="database-snapshot-summary"
          :data-created-at="lastValidatedManifest.createdAt"
        >
          <dl class="database-snapshot-settings__summary-details">
            <div class="database-snapshot-settings__summary-item">
              <dt>{{ t('settings.databaseSnapshot.createdAtLabel') }}</dt>
              <dd>
                <time :datetime="lastValidatedManifest.createdAt">
                  {{ formatCreatedAt(lastValidatedManifest.createdAt) }}
                </time>
              </dd>
            </div>
            <div class="database-snapshot-settings__summary-item">
              <dt>{{ t('settings.databaseSnapshot.scopeLabel') }}</dt>
              <dd>{{ t('settings.databaseSnapshot.databaseOnly') }}</dd>
            </div>
            <div class="database-snapshot-settings__summary-item">
              <dt>{{ t('settings.databaseSnapshot.versionLabel') }}</dt>
              <dd>
                {{ t('settings.databaseSnapshot.versionValue', { version: lastValidatedManifest.schemaVersion }) }}
              </dd>
            </div>
          </dl>
          <div class="database-snapshot-settings__summary-actions">
            <div class="database-snapshot-settings__summary-status">
              <AppIcon name="check-circle" decorative size="16" />
              <span>{{ t('settings.databaseSnapshot.validationPassed') }}</span>
            </div>
            <button
              type="button"
              class="database-snapshot-settings__button database-snapshot-settings__button--secondary"
              data-testid="database-snapshot-view-details"
              :disabled="isPending || isExitActionsBlocked"
              @click="openValidationDialog"
            >
              {{ t('settings.databaseSnapshot.detailsRestoreButton') }}
            </button>
          </div>
        </div>
      </article>
    </div>

    <p
      v-if="isPending || statusMessage"
      class="database-snapshot-settings__status"
      :class="{ 'database-snapshot-settings__status--pending': isPending }"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {{ restoreSubmitting ? t('settings.databaseSnapshot.restorePending') : isPending ? t('settings.databaseSnapshot.pending') : statusMessage }}
    </p>

    <Teleport to="body">
      <div
        v-if="dialogOpen && dialogManifest"
        class="database-snapshot-settings__modal-layer"
        data-testid="database-snapshot-modal-layer"
        @click.self="closeValidationDialog"
      >
        <section
          ref="dialogElement"
          class="database-snapshot-settings__dialog"
          data-testid="database-snapshot-dialog"
          role="dialog"
          aria-modal="true"
          :data-state="dialogState"
          tabindex="-1"
          aria-labelledby="database-snapshot-dialog-title"
          :aria-describedby="dialogState === 'confirmation' ? 'database-snapshot-dialog-note database-snapshot-restore-warning' : 'database-snapshot-dialog-note'"
        >
          <header class="database-snapshot-settings__dialog-header">
            <h3 id="database-snapshot-dialog-title" class="database-snapshot-settings__dialog-title">
              {{ t(dialogState === 'confirmation' ? 'settings.databaseSnapshot.restoreTitle' : 'settings.databaseSnapshot.dialogTitle') }}
            </h3>
            <button
              ref="dialogHeaderClose"
              type="button"
              class="database-snapshot-settings__icon-button"
              data-testid="database-snapshot-dialog-header-close"
              :aria-label="t(dialogState === 'confirmation' ? 'settings.databaseSnapshot.cancelRestoreButton' : 'settings.databaseSnapshot.closeDialog')"
              @click="closeValidationDialog"
            >
              <AppIcon name="close" decorative size="18" />
            </button>
          </header>

          <div class="database-snapshot-settings__dialog-status">
            <AppIcon name="check-circle" decorative size="36" />
            <h4>{{ t('settings.databaseSnapshot.validationPassed') }}</h4>
          </div>

          <dl class="database-snapshot-settings__dialog-details">
            <div v-if="dialogRestoreOffer?.state === 'ready'" class="database-snapshot-settings__dialog-item">
              <dt>{{ t('settings.databaseSnapshot.backupNameLabel') }}</dt>
              <dd data-testid="database-snapshot-restore-name">{{ dialogRestoreOffer.displayName }}</dd>
            </div>
            <div class="database-snapshot-settings__dialog-item">
              <dt>{{ t('settings.databaseSnapshot.createdAtLabel') }}</dt>
              <dd>
                <time :datetime="dialogManifest.createdAt">
                  {{ formatCreatedAt(dialogManifest.createdAt) }}
                </time>
                <span class="database-snapshot-settings__exact-time" data-testid="database-snapshot-exact-time">{{ dialogManifest.createdAt }}</span>
              </dd>
            </div>
            <div class="database-snapshot-settings__dialog-item">
              <dt>{{ t('settings.databaseSnapshot.scopeLabel') }}</dt>
              <dd>{{ t('settings.databaseSnapshot.databaseOnly') }}</dd>
            </div>
            <div class="database-snapshot-settings__dialog-item">
              <dt>{{ t('settings.databaseSnapshot.versionLabel') }}</dt>
              <dd>
                {{ t('settings.databaseSnapshot.versionValue', { version: dialogManifest.schemaVersion }) }}
              </dd>
            </div>
          </dl>

          <p id="database-snapshot-dialog-note" class="database-snapshot-settings__dialog-note">
            {{ t('settings.databaseSnapshot.mediaExclusion') }}
          </p>
          <p v-if="dialogState === 'validation'" class="database-snapshot-settings__dialog-note">
            {{ t('settings.databaseSnapshot.inspectionOnly') }}
          </p>
          <p
            v-else
            id="database-snapshot-restore-warning"
            class="database-snapshot-settings__dialog-warning"
            data-testid="database-snapshot-restore-warning"
          >
            {{ t('settings.databaseSnapshot.restoreWarning') }}
          </p>
          <p
            v-if="restoreUnavailableReason"
            id="database-snapshot-restore-unavailable"
            class="database-snapshot-settings__dialog-note"
            data-testid="database-snapshot-restore-unavailable"
          >
            {{ restoreUnavailableReason }}
          </p>
          <p v-if="restoreError" class="database-snapshot-settings__dialog-error" role="alert">
            {{ restoreError }}
          </p>

          <footer class="database-snapshot-settings__dialog-footer">
            <button
              v-if="dialogState === 'validation'"
              type="button"
              class="database-snapshot-settings__button database-snapshot-settings__button--primary"
              data-testid="database-snapshot-restore-offer"
              :disabled="!canRestore || exitLeaseState !== 'none'"
              :aria-describedby="restoreUnavailableReason ? 'database-snapshot-restore-unavailable' : undefined"
              @click="openRestoreConfirmation"
            >
              {{ t('settings.databaseSnapshot.restoreButton') }}
            </button>
            <button
              ref="dialogCancel"
              type="button"
              class="database-snapshot-settings__button database-snapshot-settings__button--secondary"
              data-testid="database-snapshot-dialog-close"
              :aria-label="t(dialogState === 'confirmation' ? 'settings.databaseSnapshot.cancelRestoreButton' : 'settings.databaseSnapshot.closeButton')"
              @click="closeValidationDialog"
            >
              {{ t(dialogState === 'confirmation' ? 'settings.databaseSnapshot.cancelRestoreButton' : 'settings.databaseSnapshot.closeButton') }}
            </button>
            <button
              v-if="dialogState === 'confirmation'"
              type="button"
              class="database-snapshot-settings__button database-snapshot-settings__button--primary"
              data-testid="database-snapshot-restore-confirm"
              :disabled="!canRestore || restoreSubmitting || exitLeaseState !== 'none'"
              @click="submitRestore"
            >
              {{ t(restoreError ? 'settings.databaseSnapshot.retryRestoreButton' : 'settings.databaseSnapshot.confirmRestoreButton') }}
            </button>
          </footer>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'
import { activateFocusTrap, isolateBackground } from '../../utils/modalFocus'
import type {
  DatabaseSnapshotCommands,
  DatabaseSnapshotCreateResult,
  DatabaseSnapshotInspectResult,
  DatabaseSnapshotManifest,
  DatabaseSnapshotOpenLastResult,
  DatabaseSnapshotRestoreOffer,
} from '../../types/databaseSnapshot'

interface Props {
  commands?: Partial<DatabaseSnapshotCommands>
}

type SnapshotOperation = 'create' | 'inspect' | 'openLast'
type SnapshotCommand = NonNullable<DatabaseSnapshotCommands[SnapshotOperation]>
type SnapshotOperationOutcome = 'completed' | 'canceled' | 'failed' | 'owner-ended' | 'ignored'
type SnapshotExitResult = { ok: true } | { ok: false; code: string }
type SnapshotExitPhase = 'preparing' | 'ready' | 'failed'
type SnapshotExitLeaseState = 'none' | 'preparing' | 'ready' | 'failed' | 'dialog-open-failed' | 'ended'

interface SnapshotExitAttempt {
  id: string
  phase: SnapshotExitPhase
  failureCode: string | null
  promise: Promise<SnapshotExitResult>
}

const props = withDefaults(defineProps<Props>(), {
  commands: () => ({}),
})

const { t, locale } = useI18n()
const pendingOperation = ref<SnapshotOperation | null>(null)
const hasCreatedSnapshot = ref(false)
const lastValidatedManifest = ref<DatabaseSnapshotManifest | null>(null)
const dialogManifest = ref<DatabaseSnapshotManifest | null>(null)
const dialogOpen = ref(false)
const dialogState = ref<'validation' | 'confirmation'>('validation')
const dialogRestoreOffer = ref<DatabaseSnapshotRestoreOffer | null>(null)
const restoreSubmitting = ref(false)
const restoreError = ref('')
const statusMessage = ref('')
const dialogElement = ref<HTMLElement | null>(null)
const dialogHeaderClose = ref<HTMLButtonElement | null>(null)
const dialogCancel = ref<HTMLButtonElement | null>(null)
const isPending = computed(() => pendingOperation.value !== null || restoreSubmitting.value)
const canRestore = computed(() => dialogRestoreOffer.value?.state === 'ready' && typeof props.commands.restore === 'function')
const restoreUnavailableReason = computed(() => {
  if (dialogRestoreOffer.value?.state !== 'ready') return t('settings.databaseSnapshot.restoreUnavailable')
  if (typeof props.commands.restore !== 'function') return t('settings.databaseSnapshot.restoreApiUnavailable')
  return ''
})
const exitLeaseState = ref<SnapshotExitLeaseState>('none')
const isExitActionsBlocked = computed(() => (
  exitLeaseState.value !== 'none' && exitLeaseState.value !== 'dialog-open-failed'
))

let alive = true
let exitOwnerEnded = false
let operationSequence = 0
let restoreSequence = 0
let dialogRevision = 0
let exitPreparationSequence = 0
let dialogReturnFocus: HTMLButtonElement | null = null
let dialogFocusCleanup: (() => void) | null = null
let currentExitAttempt: SnapshotExitAttempt | null = null
const retiredExitAttemptIds = new Set<string>()
const activeOperations = new Set<Promise<SnapshotOperationOutcome>>()

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isValidManifest(value: unknown): value is DatabaseSnapshotManifest {
  if (!isRecord(value)) return false
  const manifestKeys = ['format', 'formatVersion', 'scope', 'schemaVersion', 'databaseFile', 'createdAt']
  if (
    Object.keys(value).length !== manifestKeys.length
    || manifestKeys.some((key) => !Object.prototype.hasOwnProperty.call(value, key))
  ) {
    return false
  }
  if (
    value.format !== 'grm-database-snapshot'
    || value.formatVersion !== 1
    || value.scope !== 'database-only'
    || value.databaseFile !== 'database.db'
    || typeof value.schemaVersion !== 'number'
    || !Number.isSafeInteger(value.schemaVersion)
    || value.schemaVersion < 0
    || typeof value.createdAt !== 'string'
  ) {
    return false
  }

  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.createdAt)) return false

  const parsedCreatedAt = Date.parse(value.createdAt)
  return Number.isFinite(parsedCreatedAt)
    && new Date(parsedCreatedAt).toISOString() === value.createdAt
}

function isCreateSuccess(value: unknown): value is Extract<DatabaseSnapshotCreateResult, { ok: true }> {
  return isRecord(value) && value.ok === true && isValidManifest(value.manifest)
}

function isInspectSuccess(value: unknown): value is Extract<DatabaseSnapshotInspectResult, { ok: true }> {
  return isRecord(value)
    && value.ok === true
    && isValidManifest(value.manifest)
    && value.verification === 'database-only'
    && value.restoreReady === false
}

function isOpenLastSuccess(value: unknown): value is Extract<DatabaseSnapshotOpenLastResult, { ok: true }> {
  return isRecord(value) && value.ok === true
}

function readRestoreOffer(value: unknown): DatabaseSnapshotRestoreOffer | null {
  if (!isRecord(value)) return null
  if (value.state === 'unavailable' && typeof value.code === 'string' && value.code.length > 0) {
    return { state: 'unavailable', code: value.code }
  }
  if (value.state !== 'ready' || Object.keys(value).length !== 3
    || typeof value.candidateId !== 'string' || !value.candidateId.trim()
    || value.candidateId !== value.candidateId.trim() || value.candidateId.length > 128
    || typeof value.displayName !== 'string' || !value.displayName.trim()
    || value.displayName.length > 255 || /[\/\\\u0000-\u001f\u007f]/.test(value.displayName)) return null
  return { state: 'ready', candidateId: value.candidateId, displayName: value.displayName }
}

function readFailureCode(value: unknown): string | null {
  if (!isRecord(value) || typeof value.code !== 'string') return null
  return value.code
}

function failureMessage(operation: SnapshotOperation, code: string | null): string | null {
  if (code === 'CANCELED') return null
  if (code === 'API_UNAVAILABLE') return t('settings.databaseSnapshot.apiUnavailable')
  if (code === 'SNAPSHOT_BUSY') return t('settings.databaseSnapshot.busy')
  if (code === 'NOT_AVAILABLE') return t('settings.databaseSnapshot.notAvailable')
  if (operation === 'create') return t('settings.databaseSnapshot.createFailed')
  if (operation === 'inspect') return t('settings.databaseSnapshot.inspectFailed')
  return t('settings.databaseSnapshot.openFailed')
}

function exitFailure(code: string): SnapshotExitResult {
  return { ok: false, code }
}

function isValidExitAttemptId(attemptId: string): boolean {
  return typeof attemptId === 'string' && attemptId.trim().length > 0
}

function failExitAttempt(attempt: SnapshotExitAttempt, code: string): SnapshotExitResult {
  if (currentExitAttempt !== attempt) {
    return exitFailure(exitOwnerEnded ? 'EXIT_OWNER_ENDED' : 'STALE_EXIT_ATTEMPT')
  }

  attempt.phase = 'failed'
  attempt.failureCode = code
  exitLeaseState.value = code === 'EXIT_DIALOG_OPEN'
    ? 'dialog-open-failed'
    : code === 'EXIT_OWNER_ENDED'
      ? 'ended'
      : 'failed'
  return exitFailure(code)
}

async function completeExitPreparation(
  attempt: SnapshotExitAttempt,
  operationCompletions: Array<Promise<SnapshotOperationOutcome>>,
): Promise<SnapshotExitResult> {
  const outcomes = await Promise.all(operationCompletions)
  if (currentExitAttempt !== attempt) {
    return exitFailure(exitOwnerEnded ? 'EXIT_OWNER_ENDED' : 'STALE_EXIT_ATTEMPT')
  }
  if (exitOwnerEnded || !alive) return failExitAttempt(attempt, 'EXIT_OWNER_ENDED')
  if (outcomes.some(outcome => outcome === 'failed')) {
    return failExitAttempt(attempt, 'EXIT_OPERATION_FAILED')
  }
  if (dialogOpen.value) return failExitAttempt(attempt, 'EXIT_DIALOG_OPEN')

  attempt.phase = 'ready'
  attempt.failureCode = null
  exitLeaseState.value = 'ready'
  return { ok: true }
}

function prepareExit(attemptId: string): Promise<SnapshotExitResult> {
  if (!isValidExitAttemptId(attemptId)) {
    return Promise.resolve(exitFailure('INVALID_EXIT_ATTEMPT'))
  }
  if (exitOwnerEnded || !alive) return Promise.resolve(exitFailure('EXIT_OWNER_ENDED'))
  if (retiredExitAttemptIds.has(attemptId)) {
    return Promise.resolve(exitFailure('STALE_EXIT_ATTEMPT'))
  }

  const currentAttempt = currentExitAttempt
  if (currentAttempt) {
    return currentAttempt.id === attemptId
      ? currentAttempt.promise
      : Promise.resolve(exitFailure('EXIT_ATTEMPT_BUSY'))
  }

  const operationCompletions = Array.from(activeOperations)
  let resolvePreparation!: (result: SnapshotExitResult) => void
  const promise = new Promise<SnapshotExitResult>((resolve) => {
    resolvePreparation = resolve
  })
  const attempt: SnapshotExitAttempt = {
    id: attemptId,
    phase: 'preparing',
    failureCode: null,
    promise,
  }
  currentExitAttempt = attempt
  exitPreparationSequence += 1
  exitLeaseState.value = 'preparing'
  void completeExitPreparation(attempt, operationCompletions).then(
    resolvePreparation,
    () => resolvePreparation(failExitAttempt(attempt, 'EXIT_OPERATION_FAILED')),
  )
  return promise
}

function commitExit(attemptId: string): Promise<SnapshotExitResult> {
  if (!isValidExitAttemptId(attemptId)) {
    return Promise.resolve(exitFailure('INVALID_EXIT_ATTEMPT'))
  }
  if (exitOwnerEnded || !alive) return Promise.resolve(exitFailure('EXIT_OWNER_ENDED'))
  if (retiredExitAttemptIds.has(attemptId)) {
    return Promise.resolve(exitFailure('STALE_EXIT_ATTEMPT'))
  }

  const attempt = currentExitAttempt
  if (!attempt) return Promise.resolve(exitFailure('EXIT_NOT_PREPARED'))
  if (attempt.id !== attemptId) return Promise.resolve(exitFailure('EXIT_ATTEMPT_BUSY'))
  if (attempt.phase !== 'ready') return Promise.resolve(exitFailure('EXIT_NOT_PREPARED'))

  exitOwnerEnded = true
  exitLeaseState.value = 'ended'
  return Promise.resolve<SnapshotExitResult>({ ok: true })
}

function abortExit(attemptId: string): SnapshotExitResult {
  if (!isValidExitAttemptId(attemptId)) return exitFailure('INVALID_EXIT_ATTEMPT')
  if (exitOwnerEnded || !alive) return exitFailure('EXIT_OWNER_ENDED')
  if (retiredExitAttemptIds.has(attemptId)) return exitFailure('STALE_EXIT_ATTEMPT')

  const attempt = currentExitAttempt
  if (!attempt) return exitFailure('EXIT_NOT_PREPARED')
  if (attempt.id !== attemptId) return exitFailure('EXIT_ATTEMPT_BUSY')

  retiredExitAttemptIds.add(attemptId)
  currentExitAttempt = null
  exitLeaseState.value = 'none'
  if (restoreSubmitting.value) {
    // The global exit owner handles every failure/cancel after handoff. A late
    // restore command response must not resurrect this confirmation dialog.
    restoreSequence += 1
    restoreSubmitting.value = false
    dialogReturnFocus = null
  }
  return { ok: true }
}

function formatCreatedAt(createdAt: string): string {
  const date = new Date(createdAt)
  if (!Number.isFinite(date.getTime())) return createdAt
  try {
    return new Intl.DateTimeFormat(locale.value, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date)
  } catch {
    return createdAt
  }
}

function isolateTeleportedBackground(modal: HTMLElement): () => void {
  const teardowns: Array<() => void> = []
  let ancestor = modal.parentElement

  while (ancestor) {
    teardowns.push(isolateBackground({ modalElement: modal, root: ancestor }))
    if (ancestor === document.body) break
    ancestor = ancestor.parentElement
  }

  return () => {
    for (let index = teardowns.length - 1; index >= 0; index -= 1) {
      teardowns[index]()
    }
  }
}

function teardownDialogFocus(): void {
  if (!dialogFocusCleanup) return
  dialogFocusCleanup()
  dialogFocusCleanup = null
}

function setupDialogFocus(): void {
  const modal = dialogElement.value
  if (!modal) return

  teardownDialogFocus()
  const restoreBackground = isolateTeleportedBackground(modal)
  const restoreFocusTrap = activateFocusTrap({
    container: modal,
    initialFocus: () => (dialogState.value === 'confirmation' ? dialogCancel.value : dialogHeaderClose.value) || modal,
  })
  const onEscape = (event: KeyboardEvent) => {
    if (!dialogOpen.value || event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()
    closeValidationDialog()
  }
  document.addEventListener('keydown', onEscape, true)

  dialogFocusCleanup = () => {
    document.removeEventListener('keydown', onEscape, true)
    restoreFocusTrap()
    restoreBackground()
  }
}

function closeValidationDialog(): void {
  if (!dialogOpen.value) return

  teardownDialogFocus()
  dialogOpen.value = false
  const revision = ++dialogRevision
  const restoreTarget = dialogReturnFocus
  dialogReturnFocus = null
  void nextTick(() => {
    if (alive && revision === dialogRevision && !isExitActionsBlocked.value
      && !document.querySelector('[role="alertdialog"][aria-modal="true"]')
      && restoreTarget?.isConnected && !restoreTarget.disabled) {
      restoreTarget.focus()
    }
  })
}

async function openValidationDialog(event: MouseEvent): Promise<void> {
  if (!alive || isPending.value || dialogOpen.value || currentExitAttempt || exitOwnerEnded || !lastValidatedManifest.value) return
  dialogReturnFocus = eventElement(event)
  dialogManifest.value = lastValidatedManifest.value
  dialogState.value = 'validation'
  restoreError.value = ''
  dialogOpen.value = true
  const revision = ++dialogRevision
  await nextTick()
  if (alive && dialogOpen.value && revision === dialogRevision) setupDialogFocus()
}

async function openRestoreConfirmation(): Promise<void> {
  if (!alive || !dialogOpen.value || !canRestore.value || currentExitAttempt || exitOwnerEnded || restoreSubmitting.value) return
  const revision = ++dialogRevision
  dialogState.value = 'confirmation'
  restoreError.value = ''
  await nextTick()
  if (alive && dialogOpen.value && revision === dialogRevision) setupDialogFocus()
}

async function submitRestore(): Promise<void> {
  const offer = dialogRestoreOffer.value
  const command = props.commands.restore
  if (!alive || !dialogOpen.value || dialogState.value !== 'confirmation'
    || restoreSubmitting.value || currentExitAttempt || exitOwnerEnded
    || offer?.state !== 'ready' || typeof command !== 'function') return

  restoreSubmitting.value = true
  restoreError.value = ''
  const requestId = ++restoreSequence
  const exitSequence = exitPreparationSequence
  // Do not join activeOperations: main asks prepareExit before the restore
  // request can settle. Close and release focus before main opens its guard.
  teardownDialogFocus()
  dialogOpen.value = false
  dialogRevision += 1
  await nextTick()
  if (!alive || requestId !== restoreSequence || exitOwnerEnded
    || currentExitAttempt || exitPreparationSequence !== exitSequence) return

  let result: unknown
  try { result = await command(offer.candidateId) } catch { result = null }
  if (!alive || requestId !== restoreSequence || exitOwnerEnded) return
  if (isRecord(result) && result.ok === true && result.status === 'exit-pending') return
  if (currentExitAttempt || exitPreparationSequence !== exitSequence) return

  restoreSubmitting.value = false
  if (document.querySelector('[role="alertdialog"][aria-modal="true"]')) return
  restoreError.value = t('settings.databaseSnapshot.restoreFailed')
  dialogOpen.value = true
  const revision = ++dialogRevision
  await nextTick()
  if (alive && dialogOpen.value && revision === dialogRevision && !currentExitAttempt) setupDialogFocus()
}

function runOperation(
  operation: SnapshotOperation,
): Promise<SnapshotOperationOutcome> {
  if (isPending.value || dialogOpen.value || currentExitAttempt !== null || exitOwnerEnded) {
    return Promise.resolve('ignored')
  }

  const command = props.commands?.[operation]
  if (typeof command !== 'function') {
    statusMessage.value = t('settings.databaseSnapshot.apiUnavailable')
    return Promise.resolve('failed')
  }

  const requestId = ++operationSequence
  pendingOperation.value = operation
  statusMessage.value = ''
  // Starting a new picker retires the main-owned candidate even if it is later
  // canceled. Keep the historical verification summary, never its restore offer.
  if (operation === 'inspect') dialogRestoreOffer.value = null

  let resolveOperation!: (outcome: SnapshotOperationOutcome) => void
  const completion = new Promise<SnapshotOperationOutcome>((resolve) => {
    resolveOperation = resolve
  })
  activeOperations.add(completion)
  void executeOperation(operation, command, requestId).then(
    (outcome) => {
      activeOperations.delete(completion)
      resolveOperation(outcome)
    },
    () => {
      activeOperations.delete(completion)
      resolveOperation('failed')
    },
  )
  return completion
}

async function executeOperation(
  operation: SnapshotOperation,
  command: SnapshotCommand,
  requestId: number,
): Promise<SnapshotOperationOutcome> {
  try {
    const result: unknown = await command()
    if (!alive || requestId !== operationSequence) return 'owner-ended'

    const code = readFailureCode(result)
    if (code !== null) {
      const message = failureMessage(operation, code)
      if (message) statusMessage.value = message
      return code === 'CANCELED' ? 'canceled' : 'failed'
    }

    if (operation === 'create') {
      if (!isCreateSuccess(result)) {
        statusMessage.value = t('settings.databaseSnapshot.invalidResponse')
        return 'failed'
      }
      hasCreatedSnapshot.value = true
      statusMessage.value = t('settings.databaseSnapshot.createSuccess')
      return 'completed'
    }

    if (operation === 'inspect') {
      if (!isInspectSuccess(result)) {
        statusMessage.value = t('settings.databaseSnapshot.invalidResponse')
        return 'failed'
      }
      lastValidatedManifest.value = result.manifest
      dialogManifest.value = result.manifest
      dialogRestoreOffer.value = readRestoreOffer(result.restoreOffer)
      dialogState.value = 'validation'
      restoreError.value = ''
      statusMessage.value = t('settings.databaseSnapshot.inspectSuccess')
      return 'completed'
    }

    if (!isOpenLastSuccess(result)) {
      statusMessage.value = t('settings.databaseSnapshot.invalidResponse')
      return 'failed'
    }
    statusMessage.value = t('settings.databaseSnapshot.openSuccess')
    return 'completed'
  } catch (error) {
    if (!alive || requestId !== operationSequence) return 'owner-ended'
    const code = readFailureCode(error)
    const message = failureMessage(operation, code)
    if (message) statusMessage.value = message
    return code === 'CANCELED' ? 'canceled' : 'failed'
  } finally {
    if (alive && requestId === operationSequence) {
      pendingOperation.value = null
      if (operation === 'inspect' && !dialogOpen.value) dialogReturnFocus = null
    }
  }
}

function eventElement(event: MouseEvent): HTMLButtonElement | null {
  return event.currentTarget instanceof HTMLButtonElement ? event.currentTarget : null
}

function onCreateClick(): void {
  void runOperation('create')
}

function onInspectClick(): void {
  void runOperation('inspect')
}

function onOpenLastClick(): void {
  void runOperation('openLast')
}

defineExpose({
  prepareExit,
  commitExit,
  abortExit,
})

onBeforeUnmount(() => {
  exitOwnerEnded = true
  exitLeaseState.value = 'ended'
  alive = false
  operationSequence += 1
  restoreSequence += 1
  dialogRevision += 1
  teardownDialogFocus()
  dialogOpen.value = false
  dialogReturnFocus = null
})
</script>

<style scoped>
.database-snapshot-settings {
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  color: var(--text-primary);
}

.database-snapshot-settings__heading {
  margin: 0 0 0.75rem;
  color: var(--text-primary);
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.database-snapshot-settings__rows {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.75rem;
  width: 100%;
  min-width: 0;
}

.database-snapshot-settings__row {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, auto);
  align-items: center;
  gap: 1rem 1.5rem;
  width: 100%;
  min-width: 0;
  padding: 1rem 1.5rem;
  border: 1px solid color-mix(in srgb, var(--border-color) 76%, transparent);
  border-radius: 14px;
  background: color-mix(in srgb, var(--bg-card) 90%, var(--bg-page));
  box-shadow: var(--shadow-xs);
}

.database-snapshot-settings__copy {
  display: grid;
  gap: 0.25rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.database-snapshot-settings__row-title {
  margin: 0;
  color: var(--text-primary);
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.database-snapshot-settings__description {
  margin: 0;
  color: var(--text-secondary);
  font-size: 0.75rem;
  font-weight: 400;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.database-snapshot-settings__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 0.625rem;
  width: 100%;
  max-width: 100%;
  min-width: 0;
}

.database-snapshot-settings__button {
  box-sizing: border-box;
  display: inline-flex;
  flex: 0 1 auto;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  min-width: 0;
  min-height: 44px;
  padding: 0.625rem 0.875rem;
  border: 1px solid transparent;
  border-radius: 10px;
  font: inherit;
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.4;
  text-align: center;
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}

.database-snapshot-settings__button--primary {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--text-inverse, #fff);
}

.database-snapshot-settings__button--primary:hover:not(:disabled) {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
}

.database-snapshot-settings__button--secondary {
  border-color: color-mix(in srgb, var(--color-primary) 38%, var(--border-color));
  background: color-mix(in srgb, var(--bg-card) 94%, var(--bg-page));
  color: var(--text-primary);
}

.database-snapshot-settings__button--secondary:hover:not(:disabled) {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 8%, var(--bg-card));
}

.database-snapshot-settings__button:focus-visible,
.database-snapshot-settings__icon-button:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.database-snapshot-settings__button:disabled {
  color: var(--text-disabled, var(--text-secondary));
  cursor: not-allowed;
  opacity: 0.72;
}

.database-snapshot-settings__summary {
  box-sizing: border-box;
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 1rem;
  min-width: 0;
  padding: 0.875rem 1rem;
  border: 1px solid color-mix(in srgb, var(--border-color) 72%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-card) 82%, var(--bg-page));
}

.database-snapshot-settings__summary-details,
.database-snapshot-settings__dialog-details {
  display: grid;
  gap: 0.5rem;
  min-width: 0;
  margin: 0;
}

.database-snapshot-settings__summary-item,
.database-snapshot-settings__dialog-item {
  display: grid;
  grid-template-columns: minmax(5.5rem, 0.7fr) minmax(0, 1fr);
  gap: 0.75rem;
  min-width: 0;
  line-height: 1.5;
}

.database-snapshot-settings__summary-item dt,
.database-snapshot-settings__dialog-item dt {
  color: var(--text-secondary);
  font-size: 0.75rem;
  overflow-wrap: anywhere;
}

.database-snapshot-settings__summary-item dd,
.database-snapshot-settings__dialog-item dd {
  min-width: 0;
  margin: 0;
  color: var(--text-primary);
  font-size: 0.875rem;
  overflow-wrap: anywhere;
}

.database-snapshot-settings__summary-status {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.375rem;
  min-width: 0;
  color: var(--status-success, var(--color-primary));
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.database-snapshot-settings__summary-actions {
  display: grid;
  justify-items: end;
  gap: 0.625rem;
  min-width: 0;
}

.database-snapshot-settings__status {
  margin: 0.75rem 0 0;
  color: var(--text-secondary);
  font-size: 0.75rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.database-snapshot-settings__status--pending {
  color: var(--text-secondary);
}

.database-snapshot-settings__modal-layer {
  position: fixed;
  z-index: 1000;
  inset: 0;
  box-sizing: border-box;
  display: grid;
  place-items: center;
  padding: 1rem;
  overflow: auto;
  background: color-mix(in srgb, var(--text-primary) 18%, transparent);
}

.database-snapshot-settings__dialog {
  box-sizing: border-box;
  width: min(31rem, 100%);
  max-width: 100%;
  max-height: calc(100vh - 2rem);
  min-width: 0;
  overflow: auto;
  padding: 1.25rem 1.5rem;
  border: 1px solid color-mix(in srgb, var(--border-color) 82%, transparent);
  border-radius: 14px;
  background: color-mix(in srgb, var(--bg-card) 96%, var(--bg-page));
  color: var(--text-primary);
  box-shadow: 0 0.5rem 1.5rem color-mix(in srgb, var(--text-primary) 8%, transparent);
}

.database-snapshot-settings__dialog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  min-width: 0;
}

.database-snapshot-settings__dialog-title {
  min-width: 0;
  margin: 0;
  color: var(--text-primary);
  font-size: 1.125rem;
  font-weight: 600;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.database-snapshot-settings__icon-button {
  box-sizing: border-box;
  display: inline-flex;
  flex: 0 0 44px;
  align-items: center;
  justify-content: center;
  width: 44px;
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.database-snapshot-settings__icon-button:hover {
  border-color: var(--border-color);
  background: color-mix(in srgb, var(--bg-page) 70%, var(--bg-card));
  color: var(--text-primary);
}

.database-snapshot-settings__dialog-status {
  display: grid;
  justify-items: center;
  gap: 0.375rem;
  margin: 0.75rem 0 1.25rem;
  color: var(--status-success, var(--color-primary));
  text-align: center;
}

.database-snapshot-settings__dialog-status h4 {
  margin: 0;
  color: var(--status-success, var(--color-primary));
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.database-snapshot-settings__dialog-details {
  gap: 0.75rem;
  padding: 1rem;
  border: 1px solid color-mix(in srgb, var(--border-color) 72%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-card) 84%, var(--bg-page));
}

.database-snapshot-settings__dialog-item {
  grid-template-columns: minmax(6rem, 0.75fr) minmax(0, 1fr);
  gap: 1rem;
}

.database-snapshot-settings__dialog-note {
  margin: 0.875rem 0 0;
  color: var(--text-secondary);
  font-size: 0.75rem;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.database-snapshot-settings__exact-time {
  display: block;
  margin-top: 0.25rem;
  color: var(--text-secondary);
  font-size: 0.75rem;
  overflow-wrap: anywhere;
}

.database-snapshot-settings__dialog-warning,
.database-snapshot-settings__dialog-error {
  margin: 0.875rem 0 0;
  padding: 0.75rem;
  border: 1px solid color-mix(in srgb, var(--status-warning, var(--color-primary)) 50%, var(--border-color));
  border-radius: 10px;
  background: color-mix(in srgb, var(--status-warning, var(--color-primary)) 8%, var(--bg-card));
  color: var(--text-primary);
  font-size: 0.875rem;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.database-snapshot-settings__dialog-error {
  border-color: var(--status-error, var(--color-primary));
}

.database-snapshot-settings__dialog-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1.25rem;
}

@media (max-width: 800px) {
  .database-snapshot-settings__row {
    grid-template-columns: minmax(0, 1fr);
    padding: 1rem;
  }

  .database-snapshot-settings__actions {
    justify-content: flex-start;
  }

  .database-snapshot-settings__actions .database-snapshot-settings__button {
    flex: 1 1 9rem;
  }

  .database-snapshot-settings__summary {
    grid-template-columns: minmax(0, 1fr);
  }

  .database-snapshot-settings__summary-status {
    justify-content: flex-start;
  }

  .database-snapshot-settings__summary-actions {
    justify-items: start;
  }

  .database-snapshot-settings__dialog {
    padding: 1rem;
  }

  .database-snapshot-settings__dialog-item {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.125rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .database-snapshot-settings__button {
    transition: none;
  }
}
</style>
