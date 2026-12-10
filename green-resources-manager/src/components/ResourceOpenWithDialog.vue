<template>
  <Teleport to="body">
    <div
      v-if="visible"
      ref="dialogHost"
      class="resource-open-with-dialog-host"
      role="dialog"
      aria-modal="true"
      :aria-label="t('settings.openWith.temporary.title')"
      tabindex="-1"
      @keydown.capture="handleKeydown"
    >
      <FunModal
        :model-value="true"
        :title="t('settings.openWith.temporary.title')"
        content-class="resource-open-with-dialog"
        max-width="560px"
        @update:model-value="handleModalVisibility"
      >
        <div class="resource-open-with-dialog__body">
          <p class="resource-open-with-dialog__target" data-testid="open-with-target-name">{{ resourceLabel }}</p>
          <p class="resource-open-with-dialog__note">{{ t('settings.openWith.temporary.onlyThisTime') }}</p>

          <p v-if="loading" class="resource-open-with-dialog__status" role="status" data-testid="open-with-loading">
            {{ t('settings.openWith.temporary.loading') }}
          </p>
          <p v-else-if="loadErrorKey" class="resource-open-with-dialog__status resource-open-with-dialog__status--error" role="alert" data-testid="open-with-load-error">
            {{ t(loadErrorKey) }}
          </p>
          <p v-else-if="optionsNoticeKey" class="resource-open-with-dialog__status resource-open-with-dialog__status--notice" role="status" data-testid="open-with-options-notice">
            {{ t(optionsNoticeKey) }}
          </p>

          <div v-if="optionsLoaded" class="resource-open-with-dialog__choice-label">
            <label id="resource-open-with-temporary-label" for="resource-open-with-temporary-choice">
              {{ t('settings.openWith.temporary.title') }}
            </label>
            <FunSelect
              id="resource-open-with-temporary-choice"
              ref="choiceSelect"
              aria-labelledby="resource-open-with-temporary-label"
              data-testid="open-with-temporary-choice"
              :model-value="selectedChoiceKey"
              :options="choiceOptions"
              :disabled="busy || loading"
              @update:model-value="selectChoice"
            />
          </div>

          <p v-if="optionsLoaded && choiceOptions.length === 0" class="resource-open-with-dialog__status" role="status" data-testid="open-with-empty">
            {{ t('settings.openWith.temporary.empty') }}
          </p>
          <p v-if="openErrorKey" class="resource-open-with-dialog__status resource-open-with-dialog__status--error" role="alert" data-testid="open-with-open-error">
            {{ t(openErrorKey) }}
          </p>
        </div>

        <template #footer>
          <button
            type="button"
            class="resource-open-with-dialog__button resource-open-with-dialog__button--quiet"
            data-testid="open-with-cancel"
            @click="emit('close')"
          >{{ t('settings.openWith.temporary.cancel') }}</button>
          <button
            type="button"
            class="resource-open-with-dialog__button resource-open-with-dialog__button--primary"
            data-testid="open-with-confirm"
            :disabled="!optionsLoaded || !selectedChoiceKey || loading || busy"
            @click="confirmOpen"
          >{{ t('settings.openWith.temporary.open') }}</button>
        </template>
      </FunModal>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import FunModal from '../fun-ui/feedback/Modal/FunModal.vue'
import FunSelect from '../fun-ui/data-input/Select/FunSelect.vue'
import { activateFocusTrap, isolateBackground } from '../utils/modalFocus'
import {
  getResourceOpenWithOptions,
  isResourceOpenWithChoice,
  isResourceOpenWithTransportDenial,
} from '../utils/resourceOpenWith'
import type {
  ResourceOpenWithChoice,
  ResourceOpenWithKind,
  ResourceOpenWithOptionsClientResult,
  ResourceOpenWithOptionsSuccess,
  ResourceOpenWithProgramOption,
} from '../types/resourceOpenWith'

const props = withDefaults(defineProps<{
  visible: boolean
  kind: ResourceOpenWithKind
  resourceLabel: string
  resourceChoice?: ResourceOpenWithChoice | null
  temporaryChoice?: ResourceOpenWithChoice | null
  initialNoticeKey?: string | null
  returnFocusTarget?: HTMLElement | null
  busy?: boolean
  openErrorKey?: string | null
}>(), {
  resourceChoice: null,
  temporaryChoice: null,
  initialNoticeKey: null,
  returnFocusTarget: null,
  busy: false,
  openErrorKey: null,
})

const emit = defineEmits<{
  close: []
  open: [choice: ResourceOpenWithChoice]
  'update-choice': [choice: ResourceOpenWithChoice]
}>()

const { t } = useI18n()
const dialogHost = ref<HTMLElement | null>(null)
const choiceSelect = ref<InstanceType<typeof FunSelect> | null>(null)
const loading = ref(false)
const optionsLoaded = ref(false)
const loadErrorKey = ref<string | null>(null)
const optionsNoticeKey = ref<string | null>(null)
const programs = ref<ResourceOpenWithProgramOption[]>([])
const selectedChoiceKey = ref('')
let requestGeneration = 0
let alive = true
let releaseTrap: (() => void) | null = null
let restoreBackground: (() => void) | null = null
let rememberedOpener: HTMLElement | null = null

function copyChoice(value: ResourceOpenWithChoice): ResourceOpenWithChoice {
  if (value.mode === 'program') return { mode: 'program', programId: value.programId }
  return value.mode === 'internal' ? { mode: 'internal' } : { mode: 'system' }
}

function choiceKey(choice: ResourceOpenWithChoice | null): string {
  if (!choice) return ''
  return choice.mode === 'program' ? `program:${choice.programId}` : choice.mode
}

function choiceFromKey(key: string): ResourceOpenWithChoice | null {
  if (key === 'internal' && props.kind !== 'website') return { mode: 'internal' }
  if (key === 'system') return { mode: 'system' }
  if (key.startsWith('program:')) {
    const programId = key.slice('program:'.length)
    if (programs.value.some(program => program.id === programId)) return { mode: 'program', programId }
  }
  return null
}

const choiceOptions = computed(() => {
  const options: Array<{ value: string; label: string }> = []
  if (props.kind !== 'website') {
    options.push({
      value: 'internal',
      label: t(props.kind === 'video'
        ? 'settings.openWith.mode.internalPlayer'
        : 'settings.openWith.mode.internalViewer'),
    })
  }
  options.push({
    value: 'system',
    label: t(props.kind === 'website'
      ? 'settings.openWith.mode.systemBrowser'
      : 'settings.openWith.mode.system'),
  })
  for (const program of programs.value) {
    options.push({ value: `program:${program.id}`, label: program.label })
  }
  return options
})

function errorCode(result: ResourceOpenWithOptionsClientResult): string {
  if (isResourceOpenWithTransportDenial(result)) return 'UNAUTHORIZED'
  return 'success' in result && result.success === false ? result.code : 'OPEN_WITH_API_UNAVAILABLE'
}

function success(result: ResourceOpenWithOptionsClientResult): result is ResourceOpenWithOptionsSuccess {
  return 'success' in result && result.success === true
}

function optionErrorKey(code: string): string {
  const names: Record<string, string> = {
    OPEN_WITH_INVALID_REQUEST: 'invalidRequest',
    OPEN_WITH_INVALID_SETTINGS: 'invalidSettings',
    OPEN_WITH_INVALID_CHOICE: 'invalidChoice',
    OPEN_WITH_SETTINGS_READ_FAILED: 'settingsReadFailed',
    OPEN_WITH_PROGRAM_NOT_FOUND: 'programNotFound',
    OPEN_WITH_PROGRAM_KIND_MISMATCH: 'programKindMismatch',
    OPEN_WITH_PROGRAM_UNAVAILABLE: 'programUnavailable',
    OPEN_WITH_TARGET_INVALID: 'targetInvalid',
    OPEN_WITH_TARGET_UNAVAILABLE: 'targetUnavailable',
    OPEN_WITH_DISPATCH_FAILED: 'dispatchFailed',
    UNSUPPORTED_PLATFORM: 'unsupportedPlatform',
    OPEN_WITH_API_UNAVAILABLE: 'apiUnavailable',
    UNAUTHORIZED: 'unauthorized',
  }
  const name = names[code]
  return name ? `settings.openWith.errors.${name}` : 'settings.openWith.temporary.loadFailed'
}

async function loadOptions(): Promise<void> {
  const generation = ++requestGeneration
  const kind = props.kind
  const rawChoice = props.resourceChoice
  const invalidChoice = rawChoice != null && !isResourceOpenWithChoice(rawChoice, kind)
  const choice = rawChoice != null && !invalidChoice ? copyChoice(rawChoice as ResourceOpenWithChoice) : null
  loading.value = true
  optionsLoaded.value = false
  loadErrorKey.value = null
  optionsNoticeKey.value = props.initialNoticeKey ?? (invalidChoice ? 'settings.openWith.status.invalidChoice' : null)
  programs.value = []
  selectedChoiceKey.value = ''

  let result = await getResourceOpenWithOptions({ kind, resourceChoice: choice })
  if (!success(result) && choice !== null && [
    'OPEN_WITH_INVALID_CHOICE',
    'OPEN_WITH_PROGRAM_NOT_FOUND',
    'OPEN_WITH_PROGRAM_KIND_MISMATCH',
  ].includes(errorCode(result))) {
    const code = errorCode(result)
    optionsNoticeKey.value = code === 'OPEN_WITH_PROGRAM_NOT_FOUND'
      ? 'settings.openWith.status.programRemoved'
      : 'settings.openWith.status.invalidChoice'
    result = await getResourceOpenWithOptions({ kind, resourceChoice: null })
  }

  if (!alive || generation !== requestGeneration) return
  if (!success(result)) {
    loadErrorKey.value = optionErrorKey(errorCode(result))
    loading.value = false
    return
  }

  programs.value = result.programs.map(({ id, label }) => ({ id, label }))
  const pendingChoice = props.temporaryChoice
  selectedChoiceKey.value = pendingChoice && isResourceOpenWithChoice(pendingChoice, kind) &&
    choiceOptions.value.some(option => option.value === choiceKey(pendingChoice))
    ? choiceKey(pendingChoice)
    : choiceKey(result.effectiveChoice)
  optionsLoaded.value = true
  loading.value = false
  await nextTick()
  if (props.visible && alive && generation === requestGeneration) {
    choiceSelect.value?.focus()
  }
}

function selectChoice(value: string | number): void {
  const next = String(value)
  const choice = choiceFromKey(next)
  if (choice) {
    selectedChoiceKey.value = next
    emit('update-choice', copyChoice(choice))
  }
}

function confirmOpen(): void {
  if (!optionsLoaded.value || loading.value || props.busy) return
  const choice = choiceFromKey(selectedChoiceKey.value)
  if (!choice) return
  emit('open', copyChoice(choice))
}

function handleModalVisibility(visible: boolean): void {
  if (!visible) emit('close')
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  if (event.target instanceof Element && event.target.closest('[role=combobox][aria-expanded=true]')) return
  event.preventDefault()
  event.stopPropagation()
  emit('close')
}

function releaseFocus(restore: boolean): void {
  releaseTrap?.()
  releaseTrap = null
  restoreBackground?.()
  restoreBackground = null
  const target = rememberedOpener ?? props.returnFocusTarget
  rememberedOpener = null
  if (restore && target?.isConnected) {
    void nextTick(() => {
      if (target.isConnected) target.focus()
    })
  }
}

watch(
  () => [props.visible, props.kind, props.resourceChoice, props.initialNoticeKey] as const,
  ([visible], previous) => {
    requestGeneration += 1
    if (!visible) {
      loading.value = false
      releaseFocus(previous?.[0] === true)
      return
    }
    const active = document.activeElement
    rememberedOpener = props.returnFocusTarget ?? (active instanceof HTMLElement ? active : null)
    void loadOptions()
    void nextTick(() => {
      const host = dialogHost.value
      if (!host || !props.visible || !alive) return
      restoreBackground = isolateBackground({ root: document.body, modalElement: host })
      releaseTrap = activateFocusTrap({ container: host, initialFocus: host })
    })
  },
  { immediate: true, deep: true, flush: 'post' },
)

onBeforeUnmount(() => {
  alive = false
  requestGeneration += 1
  releaseFocus(false)
})
</script>

<style scoped lang="scss">
.resource-open-with-dialog-host {
  position: relative;
  z-index: 1000;
}

.resource-open-with-dialog__body {
  display: grid;
  gap: 12px;
  min-width: 0;
}

.resource-open-with-dialog__target,
.resource-open-with-dialog__note,
.resource-open-with-dialog__status {
  margin: 0;
  color: var(--text-secondary);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.resource-open-with-dialog__target {
  color: var(--text-primary);
  font-weight: 600;
}

.resource-open-with-dialog__status--error {
  color: var(--color-danger, var(--error-color, #b42318));
}

.resource-open-with-dialog__choice-label {
  display: grid;
  gap: 8px;
  color: var(--text-primary);
  font-weight: 600;
}

.resource-open-with-dialog__button {
  min-width: 96px;
  min-height: 44px;
  padding: 8px 16px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md, 8px);
  color: var(--text-primary);
  background: var(--bg-secondary);
  font: inherit;
  cursor: pointer;
}

.resource-open-with-dialog__button--primary {
  color: var(--text-on-accent, #fff);
  background: var(--accent-color);
  border-color: var(--accent-color);
}

.resource-open-with-dialog__button:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
</style>
