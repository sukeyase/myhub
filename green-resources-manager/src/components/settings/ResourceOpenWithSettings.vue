<template>
  <section
    class="resource-open-with"
    :data-page-kind="pageKind"
    :aria-labelledby="headingId"
  >
    <div class="resource-open-with__surface">
      <header class="resource-open-with__heading">
        <span class="resource-open-with__mark" aria-hidden="true">
          <AppIcon :name="pageIcon" decorative size="18" />
        </span>
        <div class="resource-open-with__heading-copy">
          <h3 :id="headingId">{{ t('settings.openWith.title') }}</h3>
          <p>{{ t('settings.openWith.description') }}</p>
        </div>
      </header>

      <div
        v-if="!activeSettings"
        class="resource-open-with__notice resource-open-with__notice--error"
        role="alert"
        data-testid="open-with-invalid-settings"
      >
        <div class="resource-open-with__notice-copy">
          <strong>{{ t('settings.openWith.status.invalidSettings') }}</strong>
          <span>{{ t('settings.openWith.repair.description') }}</span>
        </div>
        <button
          type="button"
          class="resource-open-with__button resource-open-with__button--quiet"
          data-testid="open-with-repair"
          :disabled="exitLocked || pending || confirming"
          @click="repairSettings"
        >{{ t('settings.openWith.repair.confirm') }}</button>
      </div>

      <template v-else>
        <div class="resource-open-with__defaults" data-testid="open-with-defaults">
          <div
            v-for="kind in visibleKinds"
            :key="kind"
            class="resource-open-with__row"
            :data-kind="kind"
          >
            <div class="resource-open-with__row-label">
              <AppIcon :name="iconForKind(kind)" decorative size="18" />
              <div>
                <label class="resource-open-with__title" :for="selectId(kind)">
                  {{ t('settings.openWith.defaults.' + kind) }}
                </label>
                <p v-if="kind === 'manga'" class="resource-open-with__description">
                  {{ t('settings.openWith.resource.mangaFormatNote') }}
                </p>
              </div>
            </div>
            <div class="resource-open-with__row-control">
              <FunSelect
                :id="selectId(kind)"
                :data-testid="'open-with-default-' + kind"
                :aria-label="t('settings.openWith.defaults.' + kind)"
                :model-value="activeSettings.defaults[kind].mode"
                :options="modeOptions(kind)"
                :disabled="!canEditDefaults"
                @update:model-value="selectDefault(kind, String($event))"
              />
              <div
                v-if="activeSettings.defaults[kind].mode === 'program'"
                class="resource-open-with__program-selection"
              >
                <FunSelect
                  :data-testid="'open-with-program-' + kind"
                  :aria-label="t('settings.openWith.mode.program') + ': ' + t('settings.openWith.defaults.' + kind)"
                  :model-value="activeSettings.defaults[kind].mode === 'program' ? activeSettings.defaults[kind].programId : ''"
                  :options="programOptionsForKind(kind)"
                  :disabled="!canEditDefaults"
                  @update:model-value="selectDefaultProgram(kind, String($event))"
                />
                <span
                  v-if="selectedProgramForKind(kind)"
                  class="resource-open-with__selected-program-path"
                >{{ selectedProgramForKind(kind)?.executablePath }}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="resource-open-with__programs" data-testid="open-with-programs">
          <div class="resource-open-with__programs-heading">
            <div>
              <h4>{{ t('settings.openWith.programs.title') }}</h4>
              <p>{{ t('settings.openWith.mode.program') }}</p>
            </div>
            <button
              type="button"
              class="resource-open-with__button resource-open-with__button--primary"
              data-testid="open-with-add-program"
              :disabled="!canEditPrograms"
              @click="openProgramEditor('create', null, $event)"
            >
              <AppIcon name="plus" decorative size="16" />
              <span>{{ t('settings.openWith.programs.add') }}</span>
            </button>
          </div>

          <p
            v-if="visiblePrograms.length === 0"
            class="resource-open-with__empty"
            data-testid="open-with-empty"
          >{{ t('settings.openWith.programs.empty') }}</p>

          <ul v-else class="resource-open-with__program-list">
            <li
              v-for="program in visiblePrograms"
              :key="program.id"
              class="resource-open-with__program"
              :data-program-id="program.id"
            >
              <AppIcon :name="iconForProgram(program.kind)" decorative size="18" />
              <div class="resource-open-with__program-copy">
                <strong>{{ program.label }}</strong>
                <span class="resource-open-with__program-path">{{ program.executablePath }}</span>
              </div>
              <div class="resource-open-with__program-actions">
                <button
                  type="button"
                  class="resource-open-with__button resource-open-with__button--quiet"
                  :aria-label="t('settings.openWith.programs.edit') + ': ' + program.label"
                  :data-testid="'open-with-edit-program-' + program.id"
                  :disabled="!canEditPrograms"
                  @click="openProgramEditor('edit', program, $event)"
                >{{ t('settings.openWith.programs.edit') }}</button>
                <button
                  type="button"
                  class="resource-open-with__button resource-open-with__button--quiet"
                  :aria-label="t('settings.openWith.programs.remove') + ': ' + program.label"
                  :data-testid="'open-with-remove-program-' + program.id"
                  :disabled="!canEditPrograms || isDefaultProgram(program.id)"
                  :title="isDefaultProgram(program.id) ? t('settings.openWith.remove.defaultInUse') : undefined"
                  @click="removeProgram(program)"
                >{{ t('settings.openWith.programs.remove') }}</button>
              </div>
              <p
                v-if="isDefaultProgram(program.id)"
                class="resource-open-with__program-note"
                role="note"
              >{{ t('settings.openWith.remove.defaultInUse') }}</p>
            </li>
          </ul>
        </div>

        <div
          v-if="pending || saveFailure || saveSuccess || pickerFailureKey"
          class="resource-open-with__status"
          :class="{ 'resource-open-with__status--error': saveFailure || pickerFailureKey }"
          :role="saveFailure || pickerFailureKey ? 'alert' : 'status'"
          aria-live="polite"
          data-testid="open-with-status"
        >
          <AppIcon :name="saveFailure || pickerFailureKey ? 'warning' : 'check-circle'" decorative size="16" />
          <span>{{ statusMessage }}</span>
          <div v-if="saveFailure && !editorOpen" class="resource-open-with__status-actions">
            <button
              type="button"
              class="resource-open-with__button resource-open-with__button--quiet"
              data-testid="open-with-retry"
              :disabled="pending || exitLocked"
              @click="retryFailedSave"
            >{{ t('settings.openWith.programs.save') }}</button>
            <button
              type="button"
              class="resource-open-with__button resource-open-with__button--quiet"
              data-testid="open-with-discard"
              :disabled="pending || exitLocked"
              @click="discardFailedSave"
            >{{ t('settings.openWith.programs.cancel') }}</button>
          </div>
        </div>
      </template>
    </div>

    <Teleport to="body">
      <div
        v-if="editorOpen"
        ref="dialogHost"
        class="resource-open-with__dialog-host"
        role="dialog"
        aria-modal="true"
        :aria-label="editorTitle"
        @keydown.tab="trapFocus"
      >
        <FunModal
          :model-value="true"
          :title="editorTitle"
          content-class="resource-open-with__modal"
          max-width="520px"
          @update:model-value="handleModalVisibility"
        >
          <form
            :id="editorFormId"
            class="resource-open-with__form"
            data-testid="open-with-program-form"
            @submit.prevent="saveProgramDraft"
          >
            <label class="resource-open-with__field" :for="programNameInputId">
              <span>{{ t('settings.openWith.programs.name') }}</span>
              <FunInput
                :id="programNameInputId"
                ref="programNameInput"
                :model-value="programDraft?.label ?? ''"
                :max-length="80"
                :disabled="exitLocked || pending"
                :error="Boolean(editorError)"
                data-testid="open-with-program-name"
                @update:model-value="setProgramName"
              />
            </label>

            <div class="resource-open-with__field">
              <span>{{ t('settings.openWith.programs.executablePath') }}</span>
              <div class="resource-open-with__path-control">
                <div
                  :id="programPathInputId"
                  class="resource-open-with__path-display"
                  role="textbox"
                  aria-readonly="true"
                  tabindex="0"
                  :aria-label="t('settings.openWith.programs.executablePath')"
                  data-testid="open-with-program-path"
                >{{ programDraft?.executablePath || t('settings.openWith.programs.selectExecutable') }}</div>
                <button
                  type="button"
                  class="resource-open-with__button resource-open-with__button--quiet"
                  data-testid="open-with-select-executable"
                  :disabled="exitLocked || pending || pickerPending"
                  @click="selectExecutable"
                >{{ t('settings.openWith.programs.selectExecutable') }}</button>
              </div>
            </div>

            <p v-if="editorError" class="resource-open-with__form-error" role="alert">
              {{ editorError }}
            </p>
            <p v-else-if="saveFailure" class="resource-open-with__form-error" role="alert">
              {{ statusMessage }}
            </p>
          </form>

          <template #footer>
            <button
              type="button"
              class="resource-open-with__button resource-open-with__button--quiet"
              data-testid="open-with-program-cancel"
              :disabled="pending || pickerPending || exitLocked"
              @click="closeProgramEditor"
            >{{ t('settings.openWith.programs.cancel') }}</button>
            <button
              type="submit"
              class="resource-open-with__button resource-open-with__button--primary"
              :form="editorFormId"
              data-testid="open-with-program-save"
              :disabled="pending || pickerPending || exitLocked"
            >{{ pending ? t('settings.openWith.status.saving') : t('settings.openWith.programs.save') }}</button>
          </template>
        </FunModal>
      </div>
    </Teleport>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  ResourceOpenWithChoice,
  ResourceOpenWithKind,
  ResourceOpenWithProgram,
  ResourceOpenWithProgramKind,
  ResourceOpenWithSettingsV1,
} from '../../types/resourceOpenWith'
import {
  createLegacyResourceOpenWithSettings,
  isResourceOpenWithSettingsV1,
} from '../../utils/resourceOpenWith'
import AppIcon from '../common/AppIcon.vue'
import FunInput from '../../fun-ui/basic/Input/FunInput.vue'
import FunSelect from '../../fun-ui/data-input/Select/FunSelect.vue'
import FunModal from '../../fun-ui/feedback/Modal/FunModal.vue'
import confirmService from '../../utils/ConfirmService.ts'

type PageKind = 'website' | 'image' | 'video'
type ExitResult = { ok: true } | { ok: false; code: string }
type SaveOptions = { replaceInvalidRegistry?: boolean }
type SaveResult = { ok: boolean; reason?: string }
type SaveCallback = (candidate: ResourceOpenWithSettingsV1, options?: SaveOptions) => Promise<SaveResult>
type ProgramDraft = Pick<ResourceOpenWithProgram, 'id' | 'label' | 'kind' | 'executablePath'>
type SelectOption = { value: string; label: string; disabled?: boolean }
type ModuleExitAttempt = {
  id: string
  phase: 'preparing' | 'ready' | 'failed' | 'aborted' | 'committed' | 'ended'
  promise: Promise<ExitResult>
  resolveAbort(result: ExitResult): void
}

const props = defineProps<{
  settings: Record<string, unknown>
  pageKind: PageKind
  saveResourceOpenWith?: SaveCallback
}>()

const { t } = useI18n()
const instanceId = globalThis.crypto?.randomUUID?.()
  || (props.pageKind + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2))
const headingId = 'resource-open-with-heading-' + instanceId
const editorFormId = 'resource-open-with-form-' + instanceId
const programNameInputId = 'resource-open-with-name-' + instanceId
const programPathInputId = 'resource-open-with-path-' + instanceId

function cloneSettings(value: ResourceOpenWithSettingsV1): ResourceOpenWithSettingsV1 {
  return JSON.parse(JSON.stringify(value)) as ResourceOpenWithSettingsV1
}

function expectedProgramKind(kind: ResourceOpenWithKind): ResourceOpenWithProgramKind {
  if (kind === 'website') return 'browser'
  if (kind === 'singleImage' || kind === 'manga') return 'image'
  return 'video'
}

function hasValidProgramReferences(value: ResourceOpenWithSettingsV1): boolean {
  const defaults: Array<[ResourceOpenWithKind, ResourceOpenWithChoice]> = [
    ['website', value.defaults.website],
    ['singleImage', value.defaults.singleImage],
    ['manga', value.defaults.manga],
    ['video', value.defaults.video],
  ]
  return defaults.every(([kind, choice]) => {
    if (choice.mode !== 'program') return true
    return value.programs.some(program =>
      program.id === choice.programId && program.kind === expectedProgramKind(kind),
    )
  })
}

const pageIcon = computed(() => {
  if (props.pageKind === 'website') return 'website'
  if (props.pageKind === 'image') return 'single-image'
  return 'video'
})

const visibleKinds = computed<ResourceOpenWithKind[]>(() => {
  if (props.pageKind === 'website') return ['website']
  if (props.pageKind === 'image') return ['singleImage', 'manga']
  return ['video']
})

const liveSettings = computed<ResourceOpenWithSettingsV1 | null>(() => {
  const stored = props.settings.resourceOpenWith
  if (stored === undefined) return createLegacyResourceOpenWithSettings(props.settings.videoPlayMode)
  if (!isResourceOpenWithSettingsV1(stored) || !hasValidProgramReferences(stored)) return null
  try {
    return cloneSettings(stored)
  } catch {
    return null
  }
})

const draftSettings = ref<ResourceOpenWithSettingsV1 | null>(null)
const activeSettings = computed(() => draftSettings.value ?? liveSettings.value)
const visiblePrograms = computed(() => {
  const registry = activeSettings.value
  if (!registry) return []
  const kind: ResourceOpenWithProgramKind = props.pageKind === 'website'
    ? 'browser'
    : props.pageKind === 'image' ? 'image' : 'video'
  return registry.programs.filter(program => program.kind === kind)
})

const exitLocked = ref(false)
const pending = ref(false)
const confirming = ref(false)
const saveFailure = ref(false)
const saveSuccess = ref(false)
const saveFailureReason = ref('')
const saveOptions = ref<SaveOptions>({})
const pickerFailureKey = ref('')
const editorError = ref('')
const pickerPending = ref(false)
const editorOpen = ref(false)
const editorMode = ref<'create' | 'edit'>('create')
const programDraft = ref<ProgramDraft | null>(null)
const dialogHost = ref<HTMLElement | null>(null)
const programNameInput = ref<{ focus?: () => void } | null>(null)
const returnFocusTarget = ref<HTMLElement | null>(null)
const pendingOperations = new Set<Promise<void>>()

let alive = true
let editorGeneration = 0
let pickerGeneration = 0
let programIdSequence = 0
let activeExitAttempt: ModuleExitAttempt | null = null
const retiredExitIds = new Set<string>()
const committedExitIds = new Set<string>()

const editorTitle = computed(() => t(
  editorMode.value === 'edit' ? 'settings.openWith.programs.edit' : 'settings.openWith.programs.add',
))
const editorCanSubmit = computed(() => Boolean(
  alive && !exitLocked.value && !pending.value && !pickerPending.value
    && typeof props.saveResourceOpenWith === 'function',
))
const canEditDefaults = computed(() => Boolean(
  alive && !exitLocked.value && !pending.value && !confirming.value
    && !saveFailure.value && activeSettings.value
    && typeof props.saveResourceOpenWith === 'function',
))
const canEditPrograms = computed(() => Boolean(
  canEditDefaults.value && typeof props.saveResourceOpenWith === 'function',
))

const statusMessage = computed(() => {
  if (pending.value) return t('settings.openWith.status.saving')
  if (pickerFailureKey.value) return t(pickerFailureKey.value)
  if (saveSuccess.value) return t('settings.openWith.status.saved')
  if (!saveFailure.value) return ''
  const code = saveFailureReason.value
  if (code === 'OPEN_WITH_INVALID_SETTINGS') return t('settings.openWith.errors.invalidSettings')
  if (code === 'OPEN_WITH_INVALID_CHOICE') return t('settings.openWith.errors.invalidChoice')
  if (code === 'OPEN_WITH_PROGRAM_NOT_FOUND') return t('settings.openWith.errors.programNotFound')
  if (code === 'OPEN_WITH_PROGRAM_KIND_MISMATCH') return t('settings.openWith.errors.programKindMismatch')
  if (code === 'OPEN_WITH_PROGRAM_UNAVAILABLE') return t('settings.openWith.errors.programUnavailable')
  if (code === 'UNSUPPORTED_PLATFORM') return t('settings.openWith.errors.unsupportedPlatform')
  if (code === 'OPEN_WITH_API_UNAVAILABLE') return t('settings.openWith.errors.apiUnavailable')
  return t('settings.openWith.status.saveFailed')
})

function iconForKind(kind: ResourceOpenWithKind): string {
  if (kind === 'website') return 'website'
  if (kind === 'singleImage') return 'single-image'
  if (kind === 'manga') return 'manga'
  return 'video'
}

function iconForProgram(kind: ResourceOpenWithProgramKind): string {
  if (kind === 'browser') return 'website'
  if (kind === 'image') return 'single-image'
  return 'video'
}

function selectId(kind: ResourceOpenWithKind): string {
  return 'resource-open-with-default-' + instanceId + '-' + kind
}

function programsForKind(kind: ResourceOpenWithKind): ResourceOpenWithProgram[] {
  const registry = activeSettings.value
  const expected = expectedProgramKind(kind)
  return (registry?.programs ?? []).filter(program => program.kind === expected)
}

function programOptionsForKind(kind: ResourceOpenWithKind): SelectOption[] {
  return programsForKind(kind).map(program => ({ value: program.id, label: program.label }))
}

function selectedProgramForKind(kind: ResourceOpenWithKind): ResourceOpenWithProgram | null {
  const registry = activeSettings.value
  const choice = registry?.defaults[kind]
  if (!registry || !choice || choice.mode !== 'program') return null
  return registry.programs.find(program => program.id === choice.programId) ?? null
}

function modeOptions(kind: ResourceOpenWithKind): SelectOption[] {
  const options: SelectOption[] = []
  if (kind !== 'website') {
    options.push({
      value: 'internal',
      label: t(kind === 'video' ? 'settings.openWith.mode.internalPlayer' : 'settings.openWith.mode.internalViewer'),
    })
  }
  options.push({
    value: 'system',
    label: t(kind === 'website' ? 'settings.openWith.mode.systemBrowser' : 'settings.openWith.mode.system'),
  })
  options.push({
    value: 'program',
    label: t('settings.openWith.mode.program'),
    disabled: programsForKind(kind).length === 0,
  })
  return options
}

function defaultProgramIds(): Set<string> {
  const registry = activeSettings.value
  if (!registry) return new Set()
  return new Set(Object.values(registry.defaults)
    .filter((choice): choice is Extract<ResourceOpenWithChoice, { mode: 'program' }> => choice.mode === 'program')
    .map(choice => choice.programId))
}

function isDefaultProgram(id: string): boolean {
  return defaultProgramIds().has(id)
}

function trackAccepted<T>(operation: Promise<T>): Promise<T> {
  const drained = operation.then(() => undefined, () => undefined)
  pendingOperations.add(drained)
  void drained.then(() => pendingOperations.delete(drained))
  return operation
}

function cloneCandidate(value: unknown): ResourceOpenWithSettingsV1 | null {
  if (!isResourceOpenWithSettingsV1(value) || !hasValidProgramReferences(value)) return null
  try {
    return cloneSettings(value)
  } catch {
    return null
  }
}

async function persistCandidate(
  candidate: unknown,
  options: SaveOptions = {},
): Promise<boolean> {
  if (!alive || pending.value) return false
  const copy = cloneCandidate(candidate)
  if (!copy) {
    saveFailure.value = true
    saveFailureReason.value = 'OPEN_WITH_INVALID_SETTINGS'
    return false
  }
  if (exitLocked.value) {
    draftSettings.value = copy
    saveOptions.value = options
    saveFailure.value = true
    saveSuccess.value = false
    saveFailureReason.value = 'BUSY'
    return false
  }
  const saveResourceOpenWith = props.saveResourceOpenWith
  if (typeof saveResourceOpenWith !== 'function') {
    saveFailure.value = true
    saveFailureReason.value = 'OPEN_WITH_API_UNAVAILABLE'
    return false
  }

  pending.value = true
  saveFailure.value = false
  saveSuccess.value = false
  saveFailureReason.value = ''
  pickerFailureKey.value = ''
  draftSettings.value = copy
  saveOptions.value = options

  const operation = (async () => {
    let result: SaveResult | null = null
    try {
      result = await saveResourceOpenWith(copy, options)
    } catch {
      result = null
    }
    if (!alive) return result?.ok === true
    if (result?.ok === true) {
      draftSettings.value = null
      saveFailure.value = false
      saveSuccess.value = true
      saveFailureReason.value = ''
      saveOptions.value = {}
      return true
    }
    saveFailure.value = true
    saveSuccess.value = false
    saveFailureReason.value = result?.reason ?? 'SAVE_FAILED'
    return false
  })()

  return trackAccepted(operation).finally(() => {
    if (alive) pending.value = false
  })
}

async function selectDefault(kind: ResourceOpenWithKind, value: string): Promise<void> {
  if (!canEditDefaults.value) return
  const current = activeSettings.value
  if (!current) return
  let choice: ResourceOpenWithChoice
  if (value === 'internal' && kind !== 'website') choice = { mode: 'internal' }
  else if (value === 'system') choice = { mode: 'system' }
  else if (value === 'program') {
    const programs = programsForKind(kind)
    if (programs.length === 0) return
    const existing = current.defaults[kind]
    choice = existing.mode === 'program' && programs.some(program => program.id === existing.programId)
      ? existing
      : { mode: 'program', programId: programs[0].id }
  } else return
  if (JSON.stringify(current.defaults[kind]) === JSON.stringify(choice)) return
  const next = cloneSettings(current)
  next.defaults[kind] = choice
  await persistCandidate(next)
}

async function selectDefaultProgram(kind: ResourceOpenWithKind, programId: string): Promise<void> {
  if (!canEditDefaults.value) return
  const current = activeSettings.value
  if (!current) return
  const program = current.programs.find(item => item.id === programId)
  if (!program || program.kind !== expectedProgramKind(kind)) return
  const currentChoice = current.defaults[kind]
  if (currentChoice.mode === 'program' && currentChoice.programId === programId) return
  const next = cloneSettings(current)
  next.defaults[kind] = { mode: 'program', programId }
  await persistCandidate(next)
}

function createProgramId(): string {
  const registry = activeSettings.value
  const ids = new Set(registry?.programs.map(program => program.id) ?? [])
  const randomId = globalThis.crypto?.randomUUID?.()
  let id = randomId || ('open-with-' + Date.now().toString(36) + '-' + (++programIdSequence).toString(36))
  while (ids.has(id)) id += '-' + (++programIdSequence).toString(36)
  return id
}

function kindForPage(): ResourceOpenWithProgramKind {
  if (props.pageKind === 'website') return 'browser'
  if (props.pageKind === 'image') return 'image'
  return 'video'
}

function openProgramEditor(
  mode: 'create' | 'edit',
  program: ResourceOpenWithProgram | null,
  event?: MouseEvent,
): void {
  if (!canEditPrograms.value) return
  editorGeneration += 1
  editorMode.value = mode
  programDraft.value = program
    ? { id: program.id, label: program.label, kind: program.kind, executablePath: program.executablePath }
    : { id: createProgramId(), label: '', kind: kindForPage(), executablePath: '' }
  editorError.value = ''
  pickerFailureKey.value = ''
  saveSuccess.value = false
  returnFocusTarget.value = (event?.currentTarget as HTMLElement | null) ?? document.activeElement as HTMLElement | null
  editorOpen.value = true
  document.addEventListener('keydown', handleDocumentKeydown, true)
  const generation = editorGeneration
  void nextTick(() => {
    if (alive && editorOpen.value && generation === editorGeneration) programNameInput.value?.focus?.()
  })
}

function setProgramName(value: string): void {
  if (programDraft.value) programDraft.value.label = value
  editorError.value = ''
}

function removeDocumentKeydown(): void {
  document.removeEventListener('keydown', handleDocumentKeydown, true)
}

function closeProgramEditorInternal(restoreFocus = true): void {
  if (!editorOpen.value) return
  editorGeneration += 1
  pickerGeneration += 1
  editorOpen.value = false
  pickerPending.value = false
  editorError.value = ''
  programDraft.value = null
  removeDocumentKeydown()
  const focusTarget = returnFocusTarget.value
  returnFocusTarget.value = null
  if (restoreFocus) {
    void nextTick(() => {
      if (alive && !editorOpen.value && focusTarget?.isConnected) focusTarget.focus()
    })
  }
}

function closeProgramEditor(): void {
  if (pending.value || pickerPending.value || exitLocked.value) return
  if (saveFailure.value) discardFailedSave()
  closeProgramEditorInternal()
}

function handleModalVisibility(visible: boolean): void {
  if (!visible) closeProgramEditor()
}

function trapFocus(event: KeyboardEvent): void {
  const root = dialogHost.value
  if (!root) return
  const focusable = Array.from(root.querySelectorAll<HTMLElement>(
    'button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])',
  ))
  if (focusable.length === 0) {
    event.preventDefault()
    root.focus()
    return
  }
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (event.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) {
    event.preventDefault()
    first.focus()
  }
}

function handleDocumentKeydown(event: KeyboardEvent): void {
  if (!alive || !editorOpen.value || event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  closeProgramEditor()
}

async function selectExecutable(): Promise<void> {
  if (!editorOpen.value || !editorCanSubmit.value || pickerPending.value) return
  const api = typeof window === 'undefined' ? undefined : window.electronAPI
  if (typeof api?.selectFileWithExtensions !== 'function') {
    pickerFailureKey.value = 'settings.openWith.status.optionsFailed'
    return
  }

  const editorAtRequest = editorGeneration
  const request = ++pickerGeneration
  pickerPending.value = true
  const operation = (async () => {
    try {
      const selected = await api.selectFileWithExtensions(
        [{ name: t('settings.openWith.programs.selectExecutable'), extensions: ['exe'] }],
        null,
        t('settings.openWith.programs.selectExecutable'),
      )
      if (!alive || !editorOpen.value || editorAtRequest !== editorGeneration || request !== pickerGeneration) return
      if (typeof selected === 'string' && selected.length > 0 && programDraft.value) {
        programDraft.value.executablePath = selected
        pickerFailureKey.value = ''
        editorError.value = ''
      }
    } catch {
      if (alive && editorOpen.value && editorAtRequest === editorGeneration && request === pickerGeneration) {
        pickerFailureKey.value = 'settings.openWith.status.optionsFailed'
      }
    } finally {
      if (alive && request === pickerGeneration) pickerPending.value = false
    }
  })()
  await trackAccepted(operation)
}

async function saveProgramDraft(): Promise<void> {
  if (!editorCanSubmit.value || !programDraft.value) return
  const current = activeSettings.value
  if (!current) return
  const candidate = cloneSettings(current)
  const draft = { ...programDraft.value }
  if (draft.kind !== kindForPage() || draft.label.trim().length === 0 || draft.executablePath.trim().length === 0) {
    editorError.value = t('settings.openWith.status.invalidChoice')
    return
  }
  const existingIndex = candidate.programs.findIndex(program => program.id === draft.id)
  if (editorMode.value === 'edit') {
    if (existingIndex < 0) {
      editorError.value = t('settings.openWith.status.programRemoved')
      return
    }
    candidate.programs[existingIndex] = draft
  } else {
    if (existingIndex < 0) candidate.programs.push(draft)
    else candidate.programs[existingIndex] = draft
  }
  editorError.value = ''
  const saved = await persistCandidate(candidate)
  if (saved && alive) closeProgramEditorInternal()
}

async function removeProgram(program: ResourceOpenWithProgram): Promise<void> {
  if (!canEditPrograms.value || isDefaultProgram(program.id)) return
  const operation = (async () => {
    confirming.value = true
    let confirmed = false
    try {
      confirmed = await confirmService.confirm(
        t('settings.openWith.remove.confirm', { program: program.label }) + '\n\n'
          + t('settings.openWith.remove.resourceReferences'),
        t('settings.openWith.programs.remove'),
      )
    } catch {
      confirmed = false
    } finally {
      if (alive) confirming.value = false
    }
    if (!alive || !confirmed) return
    const current = activeSettings.value
    if (!current || isDefaultProgram(program.id)) return
    const candidate = cloneSettings(current)
    candidate.programs = candidate.programs.filter(item => item.id !== program.id)
    await persistCandidate(candidate)
  })()
  await trackAccepted(operation)
}

async function repairSettings(): Promise<void> {
  if (exitLocked.value || pending.value || confirming.value) return
  const operation = (async () => {
    confirming.value = true
    let confirmed = false
    try {
      confirmed = await confirmService.confirm(
        t('settings.openWith.repair.description'),
        t('settings.openWith.repair.title'),
      )
    } catch {
      confirmed = false
    } finally {
      if (alive) confirming.value = false
    }
    if (!alive || !confirmed) return
    await persistCandidate(
      createLegacyResourceOpenWithSettings(props.settings.videoPlayMode),
      { replaceInvalidRegistry: true },
    )
  })()
  await trackAccepted(operation)
}

function retryFailedSave(): Promise<boolean> {
  if (!draftSettings.value || !saveFailure.value || pending.value || exitLocked.value) return Promise.resolve(false)
  return persistCandidate(draftSettings.value, saveOptions.value)
}

function discardFailedSave(): void {
  if (pending.value || exitLocked.value) return
  draftSettings.value = null
  saveFailure.value = false
  saveSuccess.value = false
  saveFailureReason.value = ''
  saveOptions.value = {}
}

function validExitId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.trim() === id && id.length <= 128
}

function prepareExit(id: string): Promise<ExitResult> {
  if (!validExitId(id)) return Promise.resolve({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
  if (!alive) return Promise.resolve({ ok: false, code: 'EXIT_OWNER_ENDED' })
  if (activeExitAttempt) {
    return activeExitAttempt.id === id
      ? activeExitAttempt.promise
      : Promise.resolve({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
  }
  if (retiredExitIds.has(id)) return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })

  exitLocked.value = true
  let resolveAbort!: (result: ExitResult) => void
  const aborted = new Promise<ExitResult>(resolve => { resolveAbort = resolve })
  const current: ModuleExitAttempt = {
    id,
    phase: 'preparing',
    promise: Promise.resolve<ExitResult>({ ok: true }),
    resolveAbort,
  }
  activeExitAttempt = current
  const drained = Promise.all(Array.from(pendingOperations)).then((): ExitResult => {
    if (!alive) return { ok: false, code: 'EXIT_OWNER_ENDED' }
    if (activeExitAttempt !== current) return { ok: false, code: 'STALE_EXIT_ATTEMPT' }
    if (saveFailure.value) return { ok: false, code: 'OPEN_WITH_SETTINGS_SAVE_FAILED' }
    current.phase = 'ready'
    return { ok: true }
  }).catch((): ExitResult => {
    if (!alive) return { ok: false, code: 'EXIT_OWNER_ENDED' }
    if (activeExitAttempt !== current) return { ok: false, code: 'STALE_EXIT_ATTEMPT' }
    current.phase = 'failed'
    return { ok: false, code: 'EXIT_OPERATION_FAILED' }
  })
  current.promise = Promise.race([drained, aborted]).then(result => {
    if (result.ok === false && activeExitAttempt === current && current.phase === 'preparing') {
      current.phase = 'failed'
    }
    return result
  })
  return current.promise
}

async function commitExit(id: string): Promise<ExitResult> {
  if (!validExitId(id)) return { ok: false, code: 'INVALID_EXIT_ATTEMPT' }
  if (committedExitIds.has(id)) return { ok: true }
  if (!alive) return { ok: false, code: 'EXIT_OWNER_ENDED' }
  const current = activeExitAttempt
  if (!current) return { ok: false, code: retiredExitIds.has(id) ? 'STALE_EXIT_ATTEMPT' : 'EXIT_NOT_PREPARED' }
  if (current.id !== id) return { ok: false, code: 'EXIT_ATTEMPT_BUSY' }
  if (current.phase !== 'ready') return { ok: false, code: 'EXIT_NOT_PREPARED' }

  current.phase = 'committed'
  committedExitIds.add(id)
  retiredExitIds.add(id)
  activeExitAttempt = null
  alive = false
  exitLocked.value = true
  editorGeneration += 1
  pickerGeneration += 1
  closeProgramEditorInternal(false)
  draftSettings.value = null
  saveFailure.value = false
  return { ok: true }
}

function abortExit(id: string): ExitResult {
  if (!validExitId(id)) return { ok: false, code: 'INVALID_EXIT_ATTEMPT' }
  if (!alive) return { ok: false, code: 'EXIT_OWNER_ENDED' }
  const current = activeExitAttempt
  if (!current) return { ok: false, code: retiredExitIds.has(id) ? 'STALE_EXIT_ATTEMPT' : 'EXIT_NOT_PREPARED' }
  if (current.id !== id) return { ok: false, code: 'EXIT_ATTEMPT_BUSY' }
  if (current.phase === 'committed') return { ok: false, code: 'EXIT_NOT_PREPARED' }
  current.resolveAbort({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
  current.phase = 'aborted'
  activeExitAttempt = null
  retiredExitIds.add(id)
  exitLocked.value = false
  return { ok: true }
}

defineExpose({ prepareExit, commitExit, abortExit })

onBeforeUnmount(() => {
  alive = false
  exitLocked.value = true
  activeExitAttempt?.resolveAbort({ ok: false, code: 'EXIT_OWNER_ENDED' })
  activeExitAttempt = null
  editorGeneration += 1
  pickerGeneration += 1
  removeDocumentKeydown()
  returnFocusTarget.value = null
})
</script>

<style scoped lang="scss">
.resource-open-with {
  display: block;
  width: 100%;
  min-width: 0;
  color: var(--text-primary);
}

.resource-open-with__surface {
  position: relative;
  min-width: 0;
  padding: clamp(1rem, 2.2vw, 1.4rem);
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--surface-border-color, var(--border-color)) 82%, var(--color-primary) 18%);
  border-radius: var(--radius-xl);
  background: var(--surface-card-background, var(--bg-card));
  background-image: var(--surface-sheet-highlight, none);
  backdrop-filter: var(--surface-backdrop-filter, none);
  -webkit-backdrop-filter: var(--surface-backdrop-filter, none);
}

.resource-open-with__surface::before {
  position: absolute;
  inset: 1rem auto 1rem 0;
  width: 2px;
  border-radius: 0 2px 2px 0;
  background: linear-gradient(180deg, color-mix(in srgb, var(--color-primary) 55%, transparent), transparent);
  content: "";
  pointer-events: none;
}

.resource-open-with__heading {
  display: grid;
  grid-template-columns: 1.25rem minmax(0, 1fr);
  align-items: start;
  gap: 0.75rem;
  min-width: 0;
  margin-block-end: 0.45rem;
}

.resource-open-with__mark {
  display: grid;
  width: 1.1rem;
  height: 1.1rem;
  margin-block-start: 0.18rem;
  place-items: center;
  color: var(--color-primary);
}

.resource-open-with__heading-copy,
.resource-open-with__row-label,
.resource-open-with__program-copy,
.resource-open-with__notice-copy {
  min-width: 0;
}

.resource-open-with__heading h3,
.resource-open-with__programs-heading h4 {
  margin: 0;
  color: var(--text-primary);
  font-size: 1rem;
  font-weight: 650;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.resource-open-with__heading p,
.resource-open-with__programs-heading p,
.resource-open-with__description {
  max-width: 58ch;
  margin: 0.3rem 0 0;
  color: var(--text-secondary);
  font-size: 0.84rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.resource-open-with__defaults {
  min-width: 0;
  margin-block-start: 0.5rem;
}

.resource-open-with__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(12rem, 18rem);
  align-items: center;
  gap: 0.75rem 1.25rem;
  min-width: 0;
  padding: 0.9rem 0;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 76%, transparent);
}

.resource-open-with__row:last-child {
  border-bottom: 0;
}

.resource-open-with__row-label {
  display: flex;
  align-items: flex-start;
  gap: 0.7rem;
  overflow-wrap: anywhere;
}

.resource-open-with__row-label > .app-icon {
  flex: 0 0 auto;
  margin-block-start: 0.1rem;
  color: var(--color-primary);
}

.resource-open-with__title {
  display: block;
  color: var(--text-primary);
  font-size: 0.95rem;
  font-weight: 650;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.resource-open-with__description {
  margin-block-start: 0.3rem;
}

.resource-open-with__row-control,
.resource-open-with__row-control :deep(.fun-select) {
  width: 100%;
  min-width: 0;
}

.resource-open-with__row-control {
  display: grid;
  gap: 0.45rem;
}

.resource-open-with__program-selection {
  display: grid;
  gap: 0.3rem;
  min-width: 0;
}

.resource-open-with__selected-program-path {
  color: var(--text-secondary);
  font-size: 0.76rem;
  line-height: 1.4;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.resource-open-with__programs {
  min-width: 0;
  margin-block-start: 1rem;
  padding-block-start: 0.95rem;
  border-top: 1px solid color-mix(in srgb, var(--border-color) 76%, transparent);
}

.resource-open-with__programs-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  min-width: 0;
  margin-block-end: 0.7rem;
}

.resource-open-with__programs-heading p {
  margin-block-start: 0.2rem;
}

.resource-open-with__program-list {
  display: grid;
  gap: 0.45rem;
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.resource-open-with__program {
  display: grid;
  grid-template-columns: 1.25rem minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.7rem;
  min-width: 0;
  padding: 0.65rem 0;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 65%, transparent);
}

.resource-open-with__program:last-child {
  border-bottom: 0;
}

.resource-open-with__program > .app-icon {
  color: var(--color-primary);
}

.resource-open-with__program-copy {
  display: grid;
  gap: 0.2rem;
  overflow-wrap: anywhere;
}

.resource-open-with__program-copy strong {
  color: var(--text-primary);
  font-size: 0.9rem;
  font-weight: 600;
  line-height: 1.35;
}

.resource-open-with__program-path {
  color: var(--text-secondary);
  font-size: 0.78rem;
  line-height: 1.45;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.resource-open-with__program-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.45rem;
  min-width: 0;
}

.resource-open-with__program-note {
  grid-column: 2 / -1;
  margin: -0.25rem 0 0;
  color: var(--text-secondary);
  font-size: 0.78rem;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.resource-open-with__empty {
  margin: 0;
  padding: 0.75rem 0;
  color: var(--text-secondary);
  font-size: 0.875rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.resource-open-with__notice,
.resource-open-with__status {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-width: 0;
  margin-block-start: 0.85rem;
  padding: 0.75rem 0.85rem;
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--bg-secondary) 76%, var(--color-primary-soft));
  color: var(--text-primary);
}

.resource-open-with__notice-copy {
  display: grid;
  gap: 0.2rem;
  flex: 1 1 auto;
  font-size: 0.84rem;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.resource-open-with__notice-copy span {
  color: var(--text-secondary);
}

.resource-open-with__notice--error,
.resource-open-with__status--error {
  border: 1px solid color-mix(in srgb, var(--color-danger, #b64545) 38%, var(--border-color));
  background: color-mix(in srgb, var(--color-danger, #b64545) 8%, var(--bg-card));
}

.resource-open-with__status > span {
  min-width: 0;
  flex: 1 1 auto;
  font-size: 0.84rem;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.resource-open-with__status-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 0.35rem;
}

.resource-open-with__button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
  min-width: 44px;
  min-height: 44px;
  padding: 0.55rem 0.8rem;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  font-size: 0.84rem;
  line-height: 1.25;
  text-align: center;
  cursor: pointer;
  overflow-wrap: anywhere;
  transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;
}

.resource-open-with__button--primary {
  border-color: color-mix(in srgb, var(--color-primary) 35%, var(--border-color));
  background: color-mix(in srgb, var(--color-primary-soft) 62%, var(--bg-card));
  color: var(--text-primary);
  font-weight: 600;
}

.resource-open-with__button--quiet {
  border-color: color-mix(in srgb, var(--border-color) 78%, transparent);
  background: color-mix(in srgb, var(--bg-card) 80%, transparent);
}

.resource-open-with__button:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--color-primary) 48%, var(--border-color));
  background: color-mix(in srgb, var(--color-primary-soft) 72%, var(--bg-card));
}

.resource-open-with__button:active:not(:disabled) {
  transform: scale(0.98);
}

.resource-open-with__button:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.resource-open-with__button:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.resource-open-with__dialog-host {
  position: fixed;
  inset: 0;
  z-index: 1000;
}

.resource-open-with__form {
  display: grid;
  gap: 1rem;
  min-width: 0;
}

.resource-open-with__field {
  display: grid;
  gap: 0.4rem;
  min-width: 0;
  color: var(--text-primary);
  font-size: 0.86rem;
  font-weight: 600;
  line-height: 1.4;
}

.resource-open-with__field :deep(.fun-input) {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  box-sizing: border-box;
}

.resource-open-with__path-control {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: stretch;
  gap: 0.5rem;
  min-width: 0;
}

.resource-open-with__path-display {
  display: flex;
  align-items: center;
  min-width: 0;
  min-height: 44px;
  box-sizing: border-box;
  padding: 0.55rem 0.75rem;
  overflow-wrap: anywhere;
  word-break: break-word;
  white-space: pre-wrap;
  border: 1px solid var(--border-color-input, var(--border-color));
  border-radius: var(--radius-md, 6px);
  background: var(--bg-input, var(--bg-secondary));
  color: var(--text-primary);
  font-size: 0.84rem;
  font-weight: 400;
  line-height: 1.45;
}

.resource-open-with__form-error {
  margin: 0;
  color: var(--color-danger, #b64545);
  font-size: 0.84rem;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

:global([data-theme="a"] .resource-open-with__surface) {
  border-color: color-mix(in srgb, var(--color-primary) 18%, var(--surface-border-color, var(--border-color)));
  box-shadow: var(--shadow-xs);
}

:global([data-theme="a"] .resource-open-with__surface::before) {
  opacity: 0.55;
}

:global([data-theme="b"] .resource-open-with__surface) {
  border-radius: var(--radius-lg);
  background-color: var(--surface-card-background, var(--bg-card));
  background-image: repeating-linear-gradient(
    180deg,
    transparent 0,
    transparent 0.6rem,
    color-mix(in srgb, var(--color-primary) 2%, transparent) 0.6rem,
    color-mix(in srgb, var(--color-primary) 2%, transparent) 0.67rem
  );
  box-shadow: none;
}

:global([data-theme="b"] .resource-open-with__mark) {
  transform: rotate(45deg);
}

:global([data-theme="d"] .resource-open-with__surface) {
  border-inline-start-width: 2px;
  background-color: var(--surface-card-background, var(--bg-card));
  background-image: linear-gradient(135deg, color-mix(in srgb, var(--color-primary-soft) 48%, transparent), transparent 46%), var(--surface-sheet-highlight, none);
}

:global([data-theme="d"] .resource-open-with__surface::after) {
  position: absolute;
  inset: 1rem 1rem auto auto;
  width: 0.9rem;
  height: 0.36rem;
  border-radius: 85% 20% 85% 20%;
  background: color-mix(in srgb, var(--color-accent) 62%, transparent);
  content: "";
  opacity: 0.55;
  pointer-events: none;
  transform: rotate(28deg);
}

:global([data-theme="d"] .resource-open-with__heading) {
  padding-inline-end: 1.5rem;
}

@media (max-width: 560px) {
  .resource-open-with__row {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.55rem;
    align-items: start;
  }

  .resource-open-with__row-control {
    width: min(100%, 28rem);
  }

  .resource-open-with__programs-heading,
  .resource-open-with__notice,
  .resource-open-with__status {
    align-items: stretch;
    flex-direction: column;
  }

  .resource-open-with__program {
    grid-template-columns: 1.25rem minmax(0, 1fr);
  }

  .resource-open-with__program-actions,
  .resource-open-with__program-note {
    grid-column: 2;
  }

  .resource-open-with__program-actions {
    justify-content: flex-start;
    flex-wrap: wrap;
  }

  .resource-open-with__status-actions {
    flex-wrap: wrap;
  }

  .resource-open-with__path-control {
    grid-template-columns: minmax(0, 1fr);
  }

  .resource-open-with__path-control .resource-open-with__button {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .resource-open-with__button {
    transition: none;
  }
}
</style>
