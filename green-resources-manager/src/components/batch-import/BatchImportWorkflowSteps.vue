<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'

const props = withDefaults(defineProps<{
  activeStep: number
  complete?: boolean
}>(), {
  complete: false,
})

const { t } = useI18n()

const steps = [
  { number: 1, label: 'common.batchImport.stepCategory' },
  { number: 2, label: 'common.batchImport.stepSource' },
  { number: 3, label: 'common.batchImport.stepScan' },
  { number: 4, label: 'common.batchImport.stepMetadata' },
  { number: 5, label: 'common.batchImport.stepConfirm' },
] as const

function statusFor(step: number): 'completed' | 'active' | 'pending' {
  if (props.complete || step < props.activeStep) return 'completed'
  if (step === props.activeStep) return 'active'
  return 'pending'
}

const statusLabelKey = {
  completed: 'common.batchImport.stepStatusCompleted',
  active: 'common.batchImport.stepStatusActive',
  pending: 'common.batchImport.stepStatusPending',
} as const

const progressLabel = computed(() => t('common.batchImport.workflowProgress'))
const progressSteps = computed(() => steps.map((step) => {
  const status = statusFor(step.number)
  const label = t(step.label)
  return {
    ...step,
    status,
    label,
    ariaLabel: `${step.number}. ${label}, ${t(statusLabelKey[status])}`,
  }
}))
</script>

<template>
  <ol class="batch-import__workflow-steps" :aria-label="progressLabel">
    <li
      v-for="step in progressSteps"
      :key="step.number"
      class="batch-import__workflow-step"
      :class="`batch-import__workflow-step--${step.status}`"
      :data-step="step.number"
      :data-status="step.status"
      :aria-current="step.status === 'active' ? 'step' : undefined"
      :aria-label="step.ariaLabel"
    >
      <span class="batch-import__workflow-step-number" aria-hidden="true">
        <AppIcon v-if="step.status === 'completed'" name="check" decorative size="12" />
        <span v-else>{{ step.number }}</span>
      </span>
      <span class="batch-import__workflow-step-label">{{ step.label }}</span>
    </li>
  </ol>
</template>
