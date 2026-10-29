<template>
  <section class="grm-desktop-game-settings-group game-launch-tools" :aria-labelledby="groupTitleId">
    <header class="game-launch-tools__heading">
      <div>
        <h4 :id="groupTitleId">启动工具</h4>
        <p>保存可供游戏配置引用的本地程序路径。</p>
      </div>
      <button
        type="button"
        class="game-launch-tools__button game-launch-tools__button--primary"
        data-testid="launch-tools-add"
        :disabled="!canEdit"
        @click="openCreate"
      >添加工具</button>
    </header>

    <div class="game-launch-tools__body">
      <p class="game-launch-tools__note">这里保存名称、类型、程序路径和引擎适配方式；设置页面不会启动工具。</p>

      <div v-if="registryError" class="game-launch-tools__notice game-launch-tools__notice--error" role="alert">
        <p>启动工具配置无法读取（{{ registryError }}）。现有配置已保留，没有替换为空列表。</p>
        <button
          type="button"
          class="game-launch-tools__button game-launch-tools__button--quiet"
          data-testid="launch-tools-repair"
          :disabled="!canRepair"
          @click="repairInvalidRegistry"
        >重置并修复</button>
      </div>

      <p v-else-if="profiles.length === 0" class="game-launch-tools__empty" data-testid="launch-tools-empty">
        尚未配置启动工具。
      </p>

      <ul v-else class="game-launch-tools__list" data-testid="launch-tools-list">
        <li
          v-for="profile in profiles"
          :key="profile.id"
          class="game-launch-tools__item"
          :data-profile-id="profile.id"
        >
          <AppIcon class="game-launch-tools__icon" name="game" decorative size="18" />
          <div class="game-launch-tools__details">
            <div class="game-launch-tools__name-line">
              <strong>{{ profile.label }}</strong>
              <span class="game-launch-tools__kind">{{ kindLabel(profile.kind) }}</span>
              <span class="game-launch-tools__kind" data-state="adapter-summary">{{ profileAdapterLabel(profile) }}</span>
            </div>
            <span class="game-launch-tools__path">{{ profile.executablePath }}</span>
          </div>
          <button
            type="button"
            class="game-launch-tools__button game-launch-tools__button--quiet"
            :aria-label="'编辑 ' + profile.label"
            :disabled="!canEdit"
            :data-testid="'launch-tools-edit-' + profile.id"
            @click="openEdit(profile, $event)"
          >编辑</button>
        </li>
      </ul>

      <p
        v-if="typeof props.onSave !== 'function'"
        class="game-launch-tools__notice"
        role="status"
        data-testid="launch-tools-save-unavailable"
      >保存入口未连接，当前不能保存启动工具设置。</p>
      <p v-if="pending" class="game-launch-tools__status" role="status" aria-live="polite">正在保存启动工具设置…</p>
      <p v-else-if="statusMessage" class="game-launch-tools__status" role="status" aria-live="polite">{{ statusMessage }}</p>
    </div>

    <Teleport to="body">
      <div
        v-if="editorOpen"
        ref="dialogHost"
        class="game-launch-tools-dialog-host"
        role="dialog"
        aria-modal="true"
        :aria-label="editorTitle"
        @keydown.tab="trapFocus"
      >
        <FunModal
          :model-value="true"
          :title="editorTitle"
          content-class="game-launch-tools-modal"
          max-width="480px"
          @update:model-value="handleModalVisibility"
        >
          <form
            :id="editorFormId"
            class="game-launch-tools__form"
            data-testid="launch-tools-form"
            @submit.prevent="saveDraft"
          >
            <label class="game-launch-tools__field" :for="editorNameInputId">
              <span>名称</span>
              <input
                :id="editorNameInputId"
                ref="nameInput"
                v-model="draft.label"
                data-testid="launch-tool-name"
                type="text"
                autocomplete="off"
                :disabled="pending || exitLocked"
              >
            </label>

            <label class="game-launch-tools__field" :for="editorKindSelectId">
              <span>类型</span>
              <select
                :id="editorKindSelectId"
                :value="draft.kind"
                data-testid="launch-tool-kind"
                :disabled="pending || exitLocked"
                @change="onKindChange"
              >
                <option value="krkr">KRKR</option>
                <option value="ons">ONS</option>
                <option value="custom">自定义</option>
              </select>
            </label>

            <label v-if="draft.kind !== 'custom'" class="game-launch-tools__field" :for="editorAdapterSelectId">
              <span>引擎适配方式</span>
              <select
                :id="editorAdapterSelectId"
                :value="draft.adapterId ?? ''"
                data-testid="launch-tool-adapter"
                :disabled="pending || exitLocked"
                @change="onAdapterChange"
              >
                <option value="">尚未指定适配方式</option>
                <option v-if="draft.kind === 'krkr'" value="krkrz-1.4.0r2">KRKRZ 1.4.0r2</option>
                <option v-if="draft.kind === 'ons'" value="onsyuri-0.7.6">ONS Yuri 0.7.6</option>
              </select>
            </label>
            <p v-else class="game-launch-tools__form-note" data-state="custom-adapter-unavailable">
              自定义启动器暂不支持普通启动；请先选择 KRKRZ 1.4.0r2 或 ONS Yuri 0.7.6。
            </p>

            <div class="game-launch-tools__field game-launch-tools__field--path">
              <label :for="editorPathInputId">程序路径</label>
              <input
                :id="editorPathInputId"
                v-model="draft.executablePath"
                data-testid="launch-tool-path"
                type="text"
                autocomplete="off"
                spellcheck="false"
                :disabled="pending || exitLocked"
              >
              <button
                type="button"
                class="game-launch-tools__button game-launch-tools__button--quiet"
                data-testid="launch-tool-browse"
                :disabled="pending || pickerPending || exitLocked"
                @click="browseExecutable"
              >{{ pickerPending ? '正在选择…' : '浏览' }}</button>
            </div>

            <p class="game-launch-tools__form-note">路径会按输入内容原样保存；这里不会检查文件是否存在。</p>
            <p v-if="editorError" class="game-launch-tools__notice game-launch-tools__notice--error" role="alert">
              {{ editorError }}
            </p>
          </form>

          <template #footer>
            <button
              v-if="editorMode === 'edit'"
              type="button"
              class="game-launch-tools__button game-launch-tools__button--danger"
              data-testid="launch-tool-remove"
              :disabled="pending || confirming || exitLocked"
              @click="removeEditedProfile"
            >移除工具</button>
            <span class="game-launch-tools__footer-spacer" />
            <button
              type="button"
              class="game-launch-tools__button game-launch-tools__button--quiet"
              data-testid="launch-tool-cancel"
              :disabled="exitLocked"
              @click="closeEditor"
            >取消</button>
            <button
              type="submit"
              class="game-launch-tools__button game-launch-tools__button--primary"
              data-testid="launch-tool-save"
              :form="editorFormId"
              :disabled="pending || exitLocked || typeof props.onSave !== 'function'"
            >{{ pending ? '正在保存…' : '保存' }}</button>
          </template>
        </FunModal>
      </div>
    </Teleport>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import type {
  GameLaunchToolAdapterId,
  GameLaunchToolKind,
  GameLaunchToolProfile,
  GameLaunchToolProfileDraft,
  GameLaunchTools,
} from '../../types/gameLaunchTools'
import { createGameLaunchToolsV2Candidate, isGameLaunchToolAdapterCompatible, validateGameLaunchTools } from '../../utils/gameLaunchTools'
import confirmService from '../../utils/ConfirmService.ts'
import AppIcon from '../common/AppIcon.vue'
import FunModal from '../../fun-ui/feedback/Modal/FunModal.vue'

type SaveOptions = { replaceInvalidRegistry?: boolean }
type SaveResult = boolean | { ok: boolean; reason?: string; code?: string }
type SaveCallback = (registry: GameLaunchTools | null, options?: SaveOptions) => Promise<SaveResult>
type ProfileDraft = GameLaunchToolProfileDraft
type ExitResult = { ok: true } | { ok: false; code: string }
type ExitAttemptState = 'pending' | 'ready' | 'failed' | 'aborted' | 'ended'

type TrackedAction = {
  completion: Promise<void>
  writeAttempted: boolean
  writeSucceeded: boolean
}

type ExitAttempt = {
  id: string
  state: ExitAttemptState
  promise: Promise<ExitResult>
  resolve: (result: ExitResult) => void
  abortSignal: Promise<void>
  resolveAbort: () => void
}

function createDeferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}

const props = defineProps<{
  registry?: unknown
  onSave?: SaveCallback
}>()

const componentId = globalThis.crypto?.randomUUID?.()
  || ('launch-tools-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2))
const groupTitleId = componentId + '-title'
const editorFormId = 'launch-tools-form-' + componentId
const editorNameInputId = 'launch-tools-name-' + componentId
const editorKindSelectId = 'launch-tools-kind-' + componentId
const editorAdapterSelectId = 'launch-tools-adapter-' + componentId
const editorPathInputId = 'launch-tools-path-' + componentId

const registryValidation = computed(() => validateGameLaunchTools(props.registry))
const registryError = computed(() => {
  const result = registryValidation.value
  return result.ok ? '' : result.code
})
const profiles = computed(() => {
  const result = registryValidation.value
  return result.ok ? (result.value?.profiles ?? []) : []
})
const canEdit = computed(() =>
  typeof props.onSave === 'function' && !registryError.value && !pending.value && !exitLocked.value,
)
const canRepair = computed(() =>
  typeof props.onSave === 'function' && Boolean(registryError.value)
    && !pending.value && !confirming.value && !exitLocked.value,
)

const editorOpen = ref(false)
const editorMode = ref<'create' | 'edit'>('create')
const draft = ref<ProfileDraft>(emptyDraft(''))
const adapterSelectionConfirmed = ref(false)
const editorError = ref('')
const statusMessage = ref('')
const pending = ref(false)
const pickerPending = ref(false)
const confirming = ref(false)
const exitLocked = ref(false)
const exitOwnerEnded = ref(false)
const dialogHost = ref<HTMLElement | null>(null)
const nameInput = ref<HTMLInputElement | null>(null)

let editorOwner = 0
let pickerRequest = 0
let profileIdSequence = 0
let confirmationOwner = 0
let returnFocusTarget: HTMLElement | null = null
let isUnmounted = false
let currentExitAttempt: ExitAttempt | null = null
const retiredExitAttemptIds = new Set<string>()
const acceptedActions = new Set<TrackedAction>()
const exitOwnerEndedSignal = createDeferred<ExitResult>()
let exitOwnerEndedSignaled = false

const editorTitle = computed(() => editorMode.value === 'edit' ? '编辑启动工具' : '新建启动工具')

function emptyDraft(id: string): ProfileDraft {
  return { id, label: '', kind: 'custom', executablePath: '', adapterId: null }
}

function nextProfileId(): string {
  const existingIds = new Set(profiles.value.map((profile) => profile.id))
  const randomUuid = globalThis.crypto?.randomUUID?.()
  let id = randomUuid || ('game-tool-' + Date.now().toString(36) + '-' + (++profileIdSequence).toString(36))
  while (existingIds.has(id)) {
    id = id + '-' + (++profileIdSequence).toString(36)
  }
  return id
}

function kindLabel(kind: GameLaunchToolKind): string {
  if (kind === 'krkr') return 'KRKR'
  if (kind === 'ons') return 'ONS'
  return '自定义'
}

function adapterLabel(adapterId: GameLaunchToolAdapterId | null | undefined): string {
  if (adapterId === 'krkrz-1.4.0r2') return 'KRKRZ 1.4.0r2'
  if (adapterId === 'onsyuri-0.7.6') return 'ONS Yuri 0.7.6'
  return '尚未指定适配方式'
}

function profileAdapterLabel(profile: GameLaunchToolProfile): string {
  if (profile.kind === 'custom') return '自定义启动器（普通启动暂不支持）'
  return adapterLabel('adapterId' in profile ? profile.adapterId : null)
}

function onKindChange(event: Event): void {
  const value = (event.target as HTMLSelectElement | null)?.value
  if (!draft.value || (value !== 'krkr' && value !== 'ons' && value !== 'custom')) return
  draft.value.kind = value
  if (!isGameLaunchToolAdapterCompatible(value, draft.value.adapterId)) {
    draft.value.adapterId = null
  }
  adapterSelectionConfirmed.value = false
  editorError.value = ''
}

function onAdapterChange(event: Event): void {
  if (!draft.value) return
  const value = (event.target as HTMLSelectElement | null)?.value ?? ''
  const adapterId = value === 'krkrz-1.4.0r2' || value === 'onsyuri-0.7.6'
    ? value
    : null
  if (!isGameLaunchToolAdapterCompatible(draft.value.kind, adapterId)) {
    editorError.value = '启动工具类型与适配方式不匹配，请重新选择。'
    return
  }
  draft.value.adapterId = adapterId
  adapterSelectionConfirmed.value = adapterId !== null
  editorError.value = ''
}

function isOwnerEnded(): boolean {
  return isUnmounted || exitOwnerEnded.value
}

function isValidExitAttemptId(attemptId: unknown): attemptId is string {
  return typeof attemptId === 'string'
    && attemptId.length > 0
    && attemptId.length <= 128
    && attemptId.trim() === attemptId
}

function exitFailure(code: string): ExitResult {
  return { ok: false, code }
}

function trackAcceptedAction(action: (tracked: TrackedAction) => Promise<void>): Promise<void> {
  if (isOwnerEnded() || exitLocked.value) return Promise.resolve()

  let finish!: () => void
  const completion = new Promise<void>((resolve) => {
    finish = resolve
  })
  const tracked: TrackedAction = {
    completion,
    writeAttempted: false,
    writeSucceeded: false,
  }
  acceptedActions.add(tracked)

  let actionPromise: Promise<void>
  try {
    actionPromise = action(tracked)
  } catch {
    tracked.writeAttempted = true
    tracked.writeSucceeded = false
    acceptedActions.delete(tracked)
    finish()
    return completion
  }

  void Promise.resolve(actionPromise).then(
    () => {
      acceptedActions.delete(tracked)
      finish()
    },
    () => {
      tracked.writeAttempted = true
      tracked.writeSucceeded = false
      acceptedActions.delete(tracked)
      finish()
    },
  )
  return completion
}

function openEditor(mode: 'create' | 'edit', profile: GameLaunchToolProfile | null, event?: MouseEvent): void {
  if (isOwnerEnded() || exitLocked.value) return
  if (!canEdit.value) {
    if (typeof props.onSave !== 'function') statusMessage.value = '保存入口未连接，当前不能保存启动工具设置。'
    return
  }

  editorOwner++
  editorMode.value = mode
  draft.value = profile
    ? {
      id: profile.id,
      label: profile.label,
      kind: profile.kind,
      executablePath: profile.executablePath,
      adapterId: 'adapterId' in profile ? profile.adapterId : null,
    }
    : emptyDraft(nextProfileId())
  adapterSelectionConfirmed.value = false
  editorError.value = ''
  statusMessage.value = ''
  returnFocusTarget = (event?.currentTarget as HTMLElement | null) ?? document.activeElement as HTMLElement | null
  editorOpen.value = true
  document.addEventListener('keydown', handleDocumentKeydown, true)
  const owner = editorOwner
  void nextTick(() => {
    if (!isOwnerEnded() && editorOpen.value && owner === editorOwner) nameInput.value?.focus()
  })
}

function openCreate(event: MouseEvent): void {
  openEditor('create', null, event)
}

function openEdit(profile: GameLaunchToolProfile, event: MouseEvent): void {
  openEditor('edit', profile, event)
}

function removeDocumentKeydown(): void {
  document.removeEventListener('keydown', handleDocumentKeydown, true)
}

function closeEditor(): void {
  if (isOwnerEnded() || exitLocked.value) return
  closeEditorInternal()
}

function closeEditorInternal(restoreFocus = true): void {
  if (!editorOpen.value) return
  editorOwner++
  editorOpen.value = false
  confirming.value = false
  removeDocumentKeydown()
  draft.value = emptyDraft('')
  adapterSelectionConfirmed.value = false
  editorError.value = ''
  const focusTarget = returnFocusTarget
  returnFocusTarget = null
  if (restoreFocus) {
    void nextTick(() => {
      if (!isOwnerEnded() && !editorOpen.value && focusTarget?.isConnected) focusTarget.focus()
    })
  }
}

function handleModalVisibility(visible: boolean): void {
  if (!visible) closeEditor()
}

function handleDocumentKeydown(event: KeyboardEvent): void {
  if (isOwnerEnded() || !editorOpen.value || event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  if (exitLocked.value) return
  closeEditor()
}

function trapFocus(event: KeyboardEvent): void {
  if (isOwnerEnded()) return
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

function resultMessage(result: SaveResult): string {
  if (result === false) return '保存失败，启动工具设置未更改。请重试。'
  if (typeof result !== 'object' || result === null) return '保存失败，启动工具设置未更改。请重试。'
  const reason = result.reason || result.code
  if (reason === 'BUSY') return '其他设置正在保存，请稍后重试。'
  if (reason === 'INVALID_GAME_LAUNCH_TOOLS') return '启动工具配置无效，请检查名称、类型、程序路径和适配方式。'
  if (reason === 'GAME_LAUNCH_TOOL_ADAPTER_MISMATCH') return '启动工具类型与适配方式不匹配，请先修正。'
  return '保存失败，启动工具设置未更改。请重试。'
}

async function persistCandidate(
  candidate: unknown,
  tracked: TrackedAction,
  options: SaveOptions = {},
): Promise<{ ok: boolean; message: string }> {
  if (pending.value) return { ok: false, message: '启动工具设置正在保存，请稍后重试。' }
  if (typeof props.onSave !== 'function') {
    const message = '保存入口未连接，当前不能保存启动工具设置。'
    statusMessage.value = message
    return { ok: false, message }
  }

  const validated = validateGameLaunchTools(candidate)
  if (!validated.ok) {
    const message = '启动工具配置无效，请检查名称、类型、程序路径和适配方式。'
    statusMessage.value = message
    return { ok: false, message }
  }

  pending.value = true
  editorError.value = ''
  statusMessage.value = '正在保存启动工具设置…'
  try {
    tracked.writeAttempted = true
    const result = await props.onSave(validated.value, options)
    const ok = result === true || (typeof result === 'object' && result !== null && result.ok === true)
    tracked.writeSucceeded = ok
    const message = ok ? '启动工具设置已保存。' : resultMessage(result)
    if (!isOwnerEnded()) statusMessage.value = message
    return { ok, message }
  } catch {
    tracked.writeAttempted = true
    tracked.writeSucceeded = false
    const message = '保存失败，启动工具设置未更改。请重试。'
    if (!isOwnerEnded()) statusMessage.value = message
    return { ok: false, message }
  } finally {
    if (!isOwnerEnded()) pending.value = false
  }
}

function makeCandidate(nextProfiles: GameLaunchToolProfile[]): GameLaunchTools | null {
  if (nextProfiles.length === 0) return null
  const currentRegistry = registryValidation.value.ok ? registryValidation.value.value : null
  if (currentRegistry?.version === 2) {
    return {
      version: 2,
      profiles: nextProfiles.map((profile) => ({
        id: profile.id,
        label: profile.label,
        kind: profile.kind,
        executablePath: profile.executablePath,
        adapterId: 'adapterId' in profile ? profile.adapterId : null,
      })),
    }
  }

  if (adapterSelectionConfirmed.value && draft.value.adapterId) {
    const migrated = createGameLaunchToolsV2Candidate(
      nextProfiles,
      draft.value.id,
      draft.value.adapterId,
    )
    if (migrated) return migrated
  }

  return {
    version: 1,
    profiles: nextProfiles.map((profile) => ({
      id: profile.id,
      label: profile.label,
      kind: profile.kind,
      executablePath: profile.executablePath,
    })),
  }
}

function saveDraft(): Promise<void> {
  if (isOwnerEnded() || exitLocked.value || !editorOpen.value || pending.value) return Promise.resolve()
  return trackAcceptedAction((tracked) => saveDraftAccepted(tracked))
}

async function saveDraftAccepted(tracked: TrackedAction): Promise<void> {
  if (!editorOpen.value || pending.value) return
  const owner = editorOwner
  const current = draft.value
  if (!current.label.trim() || !current.executablePath.trim()
      || current.label.includes(String.fromCharCode(0))
      || current.executablePath.includes(String.fromCharCode(0))) {
    editorError.value = '请填写名称和程序路径。'
    return
  }

  const nextProfiles: GameLaunchToolProfile[] = profiles.value.map((profile) => ({ ...profile }))
  if (editorMode.value === 'edit') {
    const index = nextProfiles.findIndex((profile) => profile.id === current.id)
    if (index < 0) {
      editorError.value = '这个启动工具已不在当前列表中，请关闭后重新打开。'
      return
    }
    nextProfiles[index] = {
      id: current.id,
      label: current.label,
      kind: current.kind,
      executablePath: current.executablePath,
      adapterId: current.adapterId,
    }
  } else {
    if (nextProfiles.some((profile) => profile.id === current.id)) {
      editorError.value = '启动工具标识冲突，请关闭后重试。'
      return
    }
    nextProfiles.push({
      id: current.id,
      label: current.label,
      kind: current.kind,
      executablePath: current.executablePath,
      adapterId: current.adapterId,
    })
  }

  if (nextProfiles.some((profile) => (
    'adapterId' in profile && !isGameLaunchToolAdapterCompatible(profile.kind, profile.adapterId)
  ))) {
    editorError.value = '启动工具类型与适配方式不匹配，请先修正适配方式。'
    return
  }

  const candidate = makeCandidate(nextProfiles)
  const result = await persistCandidate(candidate, tracked)
  if (isOwnerEnded() || owner !== editorOwner || !editorOpen.value) return
  if (result.ok) closeEditorInternal()
  else editorError.value = result.message
}

function removeEditedProfile(): Promise<void> {
  if (isOwnerEnded() || exitLocked.value || !editorOpen.value
      || editorMode.value !== 'edit' || pending.value || confirming.value) return Promise.resolve()
  return trackAcceptedAction((tracked) => removeEditedProfileAccepted(tracked))
}

async function removeEditedProfileAccepted(tracked: TrackedAction): Promise<void> {
  if (!editorOpen.value || editorMode.value !== 'edit' || pending.value || confirming.value) return
  const owner = editorOwner
  const profile = draft.value
  confirming.value = true
  let confirmed = false
  try {
    confirmed = await confirmService.confirm(
      '确定移除“' + profile.label + '”吗？现有游戏配置会保留原工具标识。',
      '移除启动工具',
    )
  } catch {
    confirmed = false
  } finally {
    if (!isOwnerEnded() && owner === editorOwner) confirming.value = false
  }
  if (!confirmed || isOwnerEnded() || owner !== editorOwner || !editorOpen.value) return

  const nextProfiles = profiles.value
    .filter((item) => item.id !== profile.id)
    .map((item) => ({ ...item }))
  const result = await persistCandidate(makeCandidate(nextProfiles), tracked)
  if (isOwnerEnded() || owner !== editorOwner || !editorOpen.value) return
  if (result.ok) closeEditorInternal()
  else editorError.value = result.message
}

function repairInvalidRegistry(): Promise<void> {
  if (isOwnerEnded() || !canRepair.value) return Promise.resolve()
  return trackAcceptedAction((tracked) => repairInvalidRegistryAccepted(tracked))
}

async function repairInvalidRegistryAccepted(tracked: TrackedAction): Promise<void> {
  if (isOwnerEnded() || !canRepair.value) return
  const owner = ++confirmationOwner
  confirming.value = true
  let confirmed = false
  try {
    confirmed = await confirmService.confirm(
      '当前启动工具列表无法读取。重置会移除整个无效列表；现有游戏配置中的工具标识不会更改。',
      '重置启动工具配置',
    )
  } catch {
    confirmed = false
  } finally {
    if (!isOwnerEnded() && owner === confirmationOwner) confirming.value = false
  }
  if (!confirmed || isOwnerEnded() || owner !== confirmationOwner || !registryError.value) return
  await persistCandidate(null, tracked, { replaceInvalidRegistry: true })
}

function browseExecutable(): Promise<void> {
  if (isOwnerEnded() || exitLocked.value || !editorOpen.value || pending.value || pickerPending.value) {
    return Promise.resolve()
  }
  return trackAcceptedAction((tracked) => browseExecutableAccepted(tracked))
}

async function browseExecutableAccepted(_tracked: TrackedAction): Promise<void> {
  if (!editorOpen.value || pending.value || pickerPending.value) return
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined
  if (typeof api?.selectExecutableFile !== 'function') {
    editorError.value = '当前环境不支持选择程序文件；你可以直接输入路径。'
    return
  }

  const owner = editorOwner
  const request = ++pickerRequest
  pickerPending.value = true
  editorError.value = ''
  try {
    const selected = await api.selectExecutableFile()
    if (isOwnerEnded() || owner !== editorOwner || !editorOpen.value) return
    if (typeof selected === 'string' && selected.length > 0) {
      draft.value.executablePath = selected
    }
  } catch {
    if (!isOwnerEnded() && owner === editorOwner && editorOpen.value) {
      editorError.value = '未能选择程序文件，路径没有更改。你可以重试或直接输入。'
    }
  } finally {
    if (!isOwnerEnded() && request === pickerRequest) pickerPending.value = false
  }
}

function resolveAttempt(attempt: ExitAttempt, result: ExitResult, state: ExitAttemptState): void {
  if (attempt.state !== 'pending') return
  attempt.state = state
  attempt.resolve(result)
}

function createExitAttempt(id: string): ExitAttempt {
  const completion = createDeferred<ExitResult>()
  const abort = createDeferred<void>()
  return {
    id,
    state: 'pending',
    promise: completion.promise,
    resolve: completion.resolve,
    abortSignal: abort.promise,
    resolveAbort: () => abort.resolve(),
  }
}

function signalExitOwnerEnded(): void {
  if (exitOwnerEndedSignaled) return
  exitOwnerEndedSignaled = true
  exitOwnerEndedSignal.resolve({ ok: false, code: 'EXIT_OWNER_ENDED' })
}

async function completeExitPreparation(attempt: ExitAttempt, actions: TrackedAction[]): Promise<void> {
  type WaitResult = { kind: 'actions' } | { kind: 'aborted' } | { kind: 'ended' }
  try {
    const drained = Promise.all(actions.map((action) => action.completion))
    const firstWait = await Promise.race<WaitResult>([
      drained.then(() => ({ kind: 'actions' as const })),
      attempt.abortSignal.then(() => ({ kind: 'aborted' as const })),
      exitOwnerEndedSignal.promise.then(() => ({ kind: 'ended' as const })),
    ])
    if (firstWait.kind === 'aborted') return
    if (firstWait.kind === 'ended' || isOwnerEnded()) {
      resolveAttempt(attempt, { ok: false, code: 'EXIT_OWNER_ENDED' }, 'ended')
      return
    }
    if (currentExitAttempt !== attempt) {
      resolveAttempt(attempt, { ok: false, code: 'STALE_EXIT_ATTEMPT' }, 'aborted')
      return
    }

    const tickWait = await Promise.race<WaitResult>([
      nextTick().then(() => ({ kind: 'actions' as const })),
      attempt.abortSignal.then(() => ({ kind: 'aborted' as const })),
      exitOwnerEndedSignal.promise.then(() => ({ kind: 'ended' as const })),
    ])
    if (tickWait.kind === 'aborted') return
    if (tickWait.kind === 'ended' || isOwnerEnded()) {
      resolveAttempt(attempt, { ok: false, code: 'EXIT_OWNER_ENDED' }, 'ended')
      return
    }
    if (currentExitAttempt !== attempt) {
      resolveAttempt(attempt, { ok: false, code: 'STALE_EXIT_ATTEMPT' }, 'aborted')
      return
    }

    if (actions.some((action) => action.writeAttempted && !action.writeSucceeded)) {
      resolveAttempt(attempt, { ok: false, code: 'SAVE_FAILED' }, 'failed')
      return
    }
    resolveAttempt(attempt, { ok: true }, 'ready')
  } catch {
    if (isOwnerEnded()) {
      resolveAttempt(attempt, { ok: false, code: 'EXIT_OWNER_ENDED' }, 'ended')
    } else if (currentExitAttempt === attempt) {
      resolveAttempt(attempt, { ok: false, code: 'SAVE_FAILED' }, 'failed')
    }
  }
}

function prepareExit(attemptId: string): Promise<ExitResult> {
  if (isOwnerEnded()) return Promise.resolve(exitFailure('EXIT_OWNER_ENDED'))
  if (!isValidExitAttemptId(attemptId)) return Promise.resolve(exitFailure('INVALID_EXIT_ATTEMPT'))
  if (retiredExitAttemptIds.has(attemptId)) return Promise.resolve(exitFailure('STALE_EXIT_ATTEMPT'))

  if (currentExitAttempt) {
    return currentExitAttempt.id === attemptId
      ? currentExitAttempt.promise
      : Promise.resolve(exitFailure('EXIT_ATTEMPT_BUSY'))
  }

  const attempt = createExitAttempt(attemptId)
  currentExitAttempt = attempt
  exitLocked.value = true
  const actions = Array.from(acceptedActions)
  void completeExitPreparation(attempt, actions)
  return attempt.promise
}

function commitExit(attemptId: string): Promise<ExitResult> {
  if (isOwnerEnded()) return Promise.resolve(exitFailure('EXIT_OWNER_ENDED'))
  if (!isValidExitAttemptId(attemptId)) return Promise.resolve(exitFailure('INVALID_EXIT_ATTEMPT'))
  if (retiredExitAttemptIds.has(attemptId)) return Promise.resolve(exitFailure('STALE_EXIT_ATTEMPT'))

  const attempt = currentExitAttempt
  if (!attempt) return Promise.resolve(exitFailure('EXIT_NOT_PREPARED'))
  if (attempt.id !== attemptId) return Promise.resolve(exitFailure('EXIT_ATTEMPT_BUSY'))
  if (attempt.state === 'pending') return Promise.resolve(exitFailure('EXIT_PREPARATION_PENDING'))
  if (attempt.state === 'failed') return Promise.resolve(exitFailure('SAVE_FAILED'))
  if (attempt.state !== 'ready') return Promise.resolve(exitFailure('STALE_EXIT_ATTEMPT'))

  retiredExitAttemptIds.add(attemptId)
  exitOwnerEnded.value = true
  exitLocked.value = true
  signalExitOwnerEnded()
  pickerRequest++
  confirmationOwner++
  removeDocumentKeydown()
  closeEditorInternal(false)
  returnFocusTarget = null
  return Promise.resolve<ExitResult>({ ok: true })
}

function abortExit(attemptId: string): ExitResult {
  if (isOwnerEnded()) return { ok: false, code: 'EXIT_OWNER_ENDED' }
  if (!isValidExitAttemptId(attemptId)) return { ok: false, code: 'INVALID_EXIT_ATTEMPT' }
  if (retiredExitAttemptIds.has(attemptId)) return { ok: false, code: 'STALE_EXIT_ATTEMPT' }

  const attempt = currentExitAttempt
  if (!attempt) return { ok: false, code: 'EXIT_NOT_PREPARED' }
  if (attempt.id !== attemptId) return { ok: false, code: 'EXIT_ATTEMPT_BUSY' }

  currentExitAttempt = null
  retiredExitAttemptIds.add(attemptId)
  exitLocked.value = false
  if (attempt.state === 'pending') {
    resolveAttempt(attempt, { ok: false, code: 'STALE_EXIT_ATTEMPT' }, 'aborted')
    attempt.resolveAbort()
  }
  return { ok: true }
}

defineExpose({ prepareExit, commitExit, abortExit })

onBeforeUnmount(() => {
  isUnmounted = true
  exitOwnerEnded.value = true
  exitLocked.value = true
  signalExitOwnerEnded()
  if (currentExitAttempt?.state === 'pending') {
    resolveAttempt(currentExitAttempt, { ok: false, code: 'EXIT_OWNER_ENDED' }, 'ended')
  }
  editorOwner++
  confirmationOwner++
  removeDocumentKeydown()
  returnFocusTarget = null
})
</script>

<style scoped>
.game-launch-tools {
  min-width: 0;
  font-size: 0.875rem;
  line-height: 1.5;
}

.game-launch-tools__heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  min-width: 0;
  padding: 1.1rem 1.4rem 0.65rem;
}

.game-launch-tools__heading h4 {
  margin: 0;
  color: var(--text-primary);
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.35;
}

.game-launch-tools__heading p,
.game-launch-tools__note,
.game-launch-tools__form-note {
  margin: 0.35rem 0 0;
  color: var(--text-secondary);
  font-size: 0.75rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.game-launch-tools__body {
  min-width: 0;
  padding: 0 1.4rem 1rem;
  font-size: 0.875rem;
  line-height: 1.5;
}

.game-launch-tools__note {
  margin: 0 0 0.75rem;
}

.game-launch-tools__list {
  display: grid;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.game-launch-tools__item {
  display: grid;
  grid-template-columns: 1.5rem minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.75rem;
  min-width: 0;
  min-height: 64px;
  padding: 0.65rem 0.85rem;
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, var(--color-primary));
  border-radius: 0.65rem;
  background: color-mix(in srgb, var(--bg-card) 92%, var(--color-primary-soft));
}

.game-launch-tools__icon {
  color: var(--color-primary-active);
}

.game-launch-tools__details {
  display: grid;
  gap: 0.25rem;
  min-width: 0;
}

.game-launch-tools__name-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  min-width: 0;
  color: var(--text-primary);
  font-size: 0.875rem;
  line-height: 1.5;
}

.game-launch-tools__name-line strong {
  overflow-wrap: anywhere;
}

.game-launch-tools__kind {
  padding: 0.2rem 0.45rem;
  border-radius: 0.35rem;
  background: var(--color-primary-soft);
  color: var(--text-secondary);
  font-size: 0.75rem;
  line-height: 1.5;
}

.game-launch-tools__path {
  min-width: 0;
  color: var(--text-secondary);
  font-size: 0.75rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
  word-break: break-word;
  user-select: text;
}

.game-launch-tools__empty {
  margin: 0;
  padding: 0.85rem 0;
  color: var(--text-secondary);
  font-size: 0.875rem;
  line-height: 1.5;
}

.game-launch-tools__notice,
.game-launch-tools__status {
  margin: 0.65rem 0 0;
  color: var(--text-secondary);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.game-launch-tools__notice {
  font-size: 0.875rem;
}

.game-launch-tools__status {
  font-size: 0.75rem;
}

.game-launch-tools__notice p {
  margin: 0;
}

.game-launch-tools__notice--error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.75rem 0.85rem;
  border: 1px solid color-mix(in srgb, #b73e55 32%, var(--border-color));
  border-radius: 0.6rem;
  background: color-mix(in srgb, #b73e55 7%, var(--bg-card));
  color: var(--text-primary);
}

.game-launch-tools__button {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  padding: 0.55rem 0.95rem;
  border: 1px solid color-mix(in srgb, var(--border-color) 74%, var(--color-primary));
  border-radius: 0.55rem;
  background: var(--bg-card);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.5;
  cursor: pointer;
}

.game-launch-tools__button:hover:not(:disabled) {
  background: color-mix(in srgb, var(--bg-card) 76%, var(--color-primary-soft));
}

.game-launch-tools__button:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.game-launch-tools__button--primary {
  border-color: var(--color-primary-active);
  background: var(--color-primary-active);
  color: var(--text-inverse, #fff);
}

.game-launch-tools__button--primary:hover:not(:disabled) {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
}

.game-launch-tools__button--danger {
  border-color: transparent;
  background: transparent;
  color: #b73e55;
}

.game-launch-tools__button--danger:hover:not(:disabled) {
  border-color: color-mix(in srgb, #b73e55 22%, transparent);
  background: color-mix(in srgb, #b73e55 8%, transparent);
}

.game-launch-tools button:focus-visible,
.game-launch-tools-dialog-host :deep(button:focus-visible),
.game-launch-tools-dialog-host :deep(input:focus-visible),
.game-launch-tools-dialog-host :deep(select:focus-visible) {
  outline: 2px solid var(--color-primary-active);
  outline-offset: 3px;
  box-shadow: 0 0 0 4px var(--color-primary-soft);
}

.game-launch-tools-dialog-host {
  position: fixed;
  inset: 0;
  z-index: 1000;
  pointer-events: none;
  font-size: 0.875rem;
  line-height: 1.5;
}

.game-launch-tools-dialog-host :deep(.fun-modal__overlay) {
  pointer-events: auto;
  background: color-mix(in srgb, var(--text-primary) 18%, transparent);
}

.game-launch-tools-dialog-host :deep(.fun-modal__content) {
  box-sizing: border-box;
  width: min(480px, calc(100vw - 32px));
  max-width: 480px;
  max-height: min(84vh, 640px);
  border-radius: 0.85rem;
  box-shadow: var(--shadow-md, 0 12px 28px rgba(24, 52, 93, 0.18));
  pointer-events: auto;
}

.game-launch-tools-dialog-host :deep(.fun-modal__header) {
  padding: 0.9rem 1.15rem;
}

.game-launch-tools-dialog-host :deep(.fun-modal__title) {
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1.25;
}

.game-launch-tools-dialog-host :deep(.fun-modal__close) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
}

.game-launch-tools-dialog-host :deep(.fun-modal__body) {
  padding: 1rem 1.15rem;
  overscroll-behavior: contain;
}

.game-launch-tools-dialog-host :deep(.fun-modal__footer) {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.85rem 1.15rem;
}

.game-launch-tools__form {
  display: grid;
  gap: 1rem;
  min-width: 0;
}

.game-launch-tools__field {
  display: grid;
  gap: 0.45rem;
  min-width: 0;
  color: var(--text-primary);
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.5;
}

.game-launch-tools__field input,
.game-launch-tools__field select {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 0.55rem 0.7rem;
  border: 1px solid color-mix(in srgb, var(--border-color) 72%, var(--color-primary));
  border-radius: 0.5rem;
  background: var(--bg-card);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.875rem;
  font-weight: 400;
  line-height: 1.5;
}

.game-launch-tools__field--path {
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: end;
}

.game-launch-tools__field--path > label {
  grid-column: 1 / -1;
}

.game-launch-tools__field--path > input {
  grid-column: 1;
}

.game-launch-tools__field--path > button {
  grid-column: 2;
}

.game-launch-tools__form-note {
  margin: -0.3rem 0 0;
}

.game-launch-tools__footer-spacer {
  flex: 1 1 auto;
}

@media (max-width: 840px) {
  .game-launch-tools__heading {
    align-items: flex-start;
    padding-inline: 1rem;
  }

  .game-launch-tools__body {
    padding-inline: 1rem;
  }

  .game-launch-tools__item {
    grid-template-columns: 1.25rem minmax(0, 1fr) auto;
    gap: 0.5rem;
    padding-inline: 0.65rem;
  }
}

@media (max-width: 520px) {
  .game-launch-tools-dialog-host :deep(.fun-modal__footer) {
    flex-wrap: wrap;
  }

  .game-launch-tools__footer-spacer {
    display: none;
  }

  .game-launch-tools__button--danger {
    margin-inline-end: auto;
  }

  .game-launch-tools__field--path {
    grid-template-columns: minmax(0, 1fr);
  }

  .game-launch-tools__field--path > label,
  .game-launch-tools__field--path > input,
  .game-launch-tools__field--path > button {
    grid-column: 1;
  }
}
</style>
