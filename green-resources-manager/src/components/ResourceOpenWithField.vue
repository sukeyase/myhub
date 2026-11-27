<template>
  <div class="resource-open-with-field" data-testid="resource-open-with-field">
    <label class="form-label" :for="controlId">{{ fieldLabel }}</label>
    <FunSelect
      :id="controlId"
      data-testid="resource-open-with-select"
      v-model="selectedValue"
      :options="selectOptions"
      :disabled="optionsLoading"
      :error="Boolean(optionsErrorKey)"
    />
    <p v-if="optionsLoading" class="resource-open-with-field__status" role="status" data-testid="resource-open-with-status">
      {{ t('settings.openWith.status.loading') }}
    </p>
    <p v-else-if="optionsErrorKey" class="resource-open-with-field__status resource-open-with-field__status--error" role="status" data-testid="resource-open-with-status">
      {{ t(optionsErrorKey) }}
    </p>
    <p v-else-if="modelValue === null && defaultChoice" class="resource-open-with-field__hint" data-testid="resource-open-with-inherited-current">
      {{ t('settings.openWith.resource.inheritedCurrent', { choice: formatChoice(defaultChoice) }) }}
    </p>
    <p v-if="kind === 'manga'" class="resource-open-with-field__hint">
      {{ t('settings.openWith.resource.mangaFormatNote') }}
    </p>
    <p v-if="!optionsLoading && optionsLoaded && programs.length === 0" class="resource-open-with-field__hint" data-testid="resource-open-with-empty-programs">
      {{ t('settings.openWith.programs.empty') }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import FunSelect from '../fun-ui/data-input/Select/FunSelect.vue'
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
  kind: ResourceOpenWithKind
  modelValue?: unknown
  videoFolder?: boolean
}>(), {
  modelValue: null,
  videoFolder: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: unknown]
}>()

const { t } = useI18n()
const controlId = `resource-open-with-${getCurrentInstance()?.uid ?? 'field'}`
const optionsLoading = ref(false)
const optionsLoaded = ref(false)
const programs = ref<ResourceOpenWithProgramOption[]>([])
const defaultChoice = ref<ResourceOpenWithChoice | null>(null)
const optionsErrorKey = ref<string | null>(null)
let requestGeneration = 0
let alive = true

const fieldLabel = computed(() => t(props.videoFolder
  ? 'settings.openWith.resource.videoFolderLabel'
  : 'settings.openWith.resource.fieldLabel'))

const selectedValue = computed<string>({
  get() {
    const choice = props.modelValue
    if (choice === null) return 'inherit'
    if (!isResourceOpenWithChoice(choice, props.kind)) return 'invalid'
    return choice.mode === 'program' ? `program:${choice.programId}` : choice.mode
  },
  set(value) {
    if (value === 'inherit') {
      emit('update:modelValue', null)
    } else if (value === 'system') {
      emit('update:modelValue', { mode: 'system' } satisfies ResourceOpenWithChoice)
    } else if (value === 'internal' && props.kind !== 'website') {
      emit('update:modelValue', { mode: 'internal' } satisfies ResourceOpenWithChoice)
    } else if (value.startsWith('program:')) {
      const programId = value.slice('program:'.length)
      if (programs.value.some(program => program.id === programId)) {
        emit('update:modelValue', { mode: 'program', programId } satisfies ResourceOpenWithChoice)
      }
    }
  },
})

const selectOptions = computed(() => {
  const options: Array<{ value: string; label: string; disabled?: boolean }> = [
    { value: 'inherit', label: t('settings.openWith.resource.followGlobal') },
  ]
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

  const currentChoice = props.modelValue
  if (currentChoice !== null) {
    if (!isResourceOpenWithChoice(currentChoice, props.kind)) {
      options.push({ value: 'invalid', label: t('settings.openWith.status.invalidChoice'), disabled: true })
    } else if (currentChoice.mode === 'program' &&
      !programs.value.some(program => program.id === currentChoice.programId)) {
      options.push({ value: `program:${currentChoice.programId}`, label: t('settings.openWith.status.programRemoved'), disabled: true })
    }
  }
  return options
})

function formatChoice(choice: ResourceOpenWithChoice): string {
  if (choice.mode === 'internal') {
    return t(props.kind === 'video'
      ? 'settings.openWith.mode.internalPlayer'
      : 'settings.openWith.mode.internalViewer')
  }
  if (choice.mode === 'system') {
    return t(props.kind === 'website'
      ? 'settings.openWith.mode.systemBrowser'
      : 'settings.openWith.mode.system')
  }
  return programs.value.find(program => program.id === choice.programId)?.label ??
    t('settings.openWith.status.programRemoved')
}

function resultFailureCode(result: ResourceOpenWithOptionsClientResult): string {
  if (isResourceOpenWithTransportDenial(result)) return 'UNAUTHORIZED'
  if ('success' in result && result.success === false) return result.code
  return 'OPEN_WITH_API_UNAVAILABLE'
}

function failureMessageKey(code: string): string {
  if (code === 'OPEN_WITH_INVALID_CHOICE') return 'settings.openWith.status.invalidChoice'
  if (code === 'OPEN_WITH_PROGRAM_NOT_FOUND') return 'settings.openWith.status.programRemoved'
  if (code === 'OPEN_WITH_PROGRAM_UNAVAILABLE') return 'settings.openWith.status.programUnavailable'
  const errorKey: Record<string, string> = {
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
  const key = errorKey[code]
  return key ? `settings.openWith.errors.${key}` : 'settings.openWith.status.optionsFailed'
}

function isOptionsSuccess(result: ResourceOpenWithOptionsClientResult): result is ResourceOpenWithOptionsSuccess {
  return 'success' in result && result.success === true
}

function applyOptions(result: ResourceOpenWithOptionsSuccess): void {
  defaultChoice.value = result.defaultChoice
  programs.value = result.programs.map(({ id, label }) => ({ id, label }))
  optionsLoaded.value = true
}

function copyChoiceForIpc(choice: ResourceOpenWithChoice): ResourceOpenWithChoice {
  if (choice.mode === 'program') return { mode: 'program', programId: choice.programId }
  return choice.mode === 'internal' ? { mode: 'internal' } : { mode: 'system' }
}

async function loadOptions(): Promise<void> {
  const generation = ++requestGeneration
  const kind = props.kind
  const modelValue = props.modelValue
  const invalidValue = modelValue !== null && !isResourceOpenWithChoice(modelValue, kind)
  const choice = invalidValue || modelValue === null
    ? null
    : copyChoiceForIpc(modelValue as ResourceOpenWithChoice)
  optionsLoading.value = true
  optionsLoaded.value = false
  let requestErrorKey = invalidValue ? failureMessageKey('OPEN_WITH_INVALID_CHOICE') : null
  optionsErrorKey.value = requestErrorKey
  defaultChoice.value = null
  programs.value = []

  let result = await getResourceOpenWithOptions({ kind, resourceChoice: choice })
  const primaryFailureCode = resultFailureCode(result)
  if (!isOptionsSuccess(result) && choice !== null && [
    'OPEN_WITH_INVALID_CHOICE',
    'OPEN_WITH_PROGRAM_NOT_FOUND',
    'OPEN_WITH_PROGRAM_KIND_MISMATCH',
  ].includes(primaryFailureCode)) {
    requestErrorKey = failureMessageKey(primaryFailureCode)
    result = await getResourceOpenWithOptions({ kind, resourceChoice: null })
  }

  if (!alive || generation !== requestGeneration) return
  if (isOptionsSuccess(result)) {
    applyOptions(result)
    optionsErrorKey.value = requestErrorKey
  } else {
    const code = resultFailureCode(result)
    optionsErrorKey.value = failureMessageKey(code || primaryFailureCode)
  }
  optionsLoading.value = false
}

watch(() => [props.kind, props.modelValue], () => { void loadOptions() }, { immediate: true, deep: true })
onBeforeUnmount(() => {
  alive = false
  requestGeneration += 1
})
</script>

<style scoped lang="scss">
.resource-open-with-field {
  margin-bottom: var(--spacing-lg, 20px);
  min-width: 0;
}

.resource-open-with-field .form-label {
  display: block;
  margin-bottom: var(--spacing-sm, 8px);
  color: var(--text-primary);
  font-weight: 600;
}

.resource-open-with-field__hint,
.resource-open-with-field__status {
  margin: var(--spacing-xs, 4px) 0 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm, 0.875rem);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.resource-open-with-field__status--error {
  color: var(--color-danger, var(--error-color, #b42318));
}
</style>
