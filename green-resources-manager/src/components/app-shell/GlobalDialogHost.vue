<template>
  <!-- 仅投影同一通知实例；目标未就绪/销毁时 disabled 保持原 host 内安全回退。 -->
  <Teleport :to="notificationTarget || 'body'" :disabled="!notificationTarget">
    <fun-notification ref="toastNotification" :inline="true" />
  </Teleport>

  <!-- 全局 Alert 组件 -->
  <fun-alert ref="alert" />

  <!-- 全局插盘对话框（第5阶段） -->
  <InsertDriveDialog ref="insertDriveDialog" @rebind-requested="onRebindRequested" />

  <!-- 全局 Confirm 组件 -->
  <fun-confirm-dialog ref="confirm" :default-cancel="true" />

  <!-- 有已发布记录时显示启动版本弹窗；文件夹窗口或空记录时不挂载 -->
  <FunModal
    v-if="!isFolderWindow && changelogEntries.length > 0"
    v-model="versionModalModel"
    :title="t('versionModal.title')"
    :max-width="'560px'"
  >
    <div class="version-modal-body">
      <ChangelogEntryCard
        v-for="(entry, idx) in changelogEntries"
        :key="idx"
        :entry="entry"
        :highlight-as-latest="idx === 0"
      />
    </div>
    <template #footer>
      <button type="button" class="btn-confirm" @click="emit('close-version-modal')">{{ t('versionModal.gotIt') }}</button>
    </template>
  </FunModal>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import InsertDriveDialog from '../InsertDriveDialog.vue'
import FunModal from '../../fun-ui/feedback/Modal/FunModal.vue'
import ChangelogEntryCard from '../ChangelogEntryCard.vue'
import { changelogEntries } from '../../data/changelog'
import type { StorageBinding } from '../../types/storageBinding'
import notificationService from '../../utils/NotificationService.ts'
import alertService from '../../utils/AlertService.ts'
import confirmService from '../../utils/ConfirmService.ts'
import { registerInsertDriveDialog, unregisterInsertDriveDialog } from '../../services/dialogRegistry'
import { subscribeDatabaseRestoreOutcome } from '../../composables/useDatabaseRestoreOutcome'

interface Props {
  /** DesktopFrame 的通知行目标；为空时由 Teleport disabled 回退到本宿主。 */
  notificationTarget?: HTMLElement | null
  /** 版本更新弹窗显隐（状态源仍在 App.vue，宿主只负责显示与关闭转发） */
  showVersionModal: boolean
  /** folder-window 不显示版本弹窗 */
  isFolderWindow: boolean
}
const props = defineProps<Props>()

const emit = defineEmits<{
  // Round 23A-17 修复：版本弹窗关闭采用唯一契约 close-version-modal。
  // 底部“知道了”、右上角关闭按钮、点击遮罩三条真实入口经此统一通知 App 执行
  // onVersionModalClose()（关闭 + 持久化 hasShowUpdateDialog=true），不保留只改显隐的路径。
  'close-version-modal': []
  'rebind-requested': [payload: RebindRequestPayload]
}>()

interface RebindRequestPayload {
  operationId: string
  resourceId?: string
  resourceType?: string
  entryKind?: string
  expectedOldBinding?: StorageBinding
}

const { t } = useI18n()

// 对话框宿主引用：通知/Alert/Confirm 为全局组件（由宿主挂载并注入服务单例）。
const toastNotification = ref<unknown>(null)
const alert = ref<unknown>(null)
const confirm = ref<unknown>(null)
const insertDriveDialog = ref<InstanceType<typeof InsertDriveDialog> | null>(null)
let releaseNotification: (() => void) | undefined
let stopRestoreOutcome: (() => void) | undefined

// 版本弹窗：v-model 双向映射到 App 携带的 showVersionModal。
// 关闭语义统一：FunModal 的右上角关闭 / 遮罩 mousedown 通过 update:modelValue=false
// 写回本 computed，set 收敛为唯一契约 close-version-modal，由 App.onVersionModalClose
// 完成“关闭 + 持久化 hasShowUpdateDialog=true”，避免只改显隐而跳过保存。
const versionModalModel = computed({
  get: () => props.showVersionModal,
  set: (value: boolean) => { if (value === false) emit('close-version-modal') },
})

/** 插盘 rebind 事件转发给 App（保持回调顺序与语义不变） */
function onRebindRequested(payload: RebindRequestPayload) {
  emit('rebind-requested', payload)
}

/** App 在 rebind 完成后调用：转发到宿主内的 InsertDriveDialog */
function handleRebindComplete(opId: string, binding: StorageBinding) {
  insertDriveDialog.value?.onRebindComplete(opId, binding)
}

onMounted(() => {
  // 服务单例与宿主内的对话框组件引用绑定（原 App.vue mounted 职责迁入宿主）。
  try { releaseNotification = notificationService.init(toastNotification.value) } catch { /* 忽略 */ }
  try { alertService.init(alert.value) } catch { /* 忽略 */ }
  try { confirmService.init(confirm.value) } catch { /* 忽略 */ }
  if (insertDriveDialog.value) registerInsertDriveDialog(insertDriveDialog.value)
  if (!props.isFolderWindow) {
    stopRestoreOutcome = subscribeDatabaseRestoreOutcome(window.electronAPI, (result) => {
      if (!toastNotification.value || notificationService.toastComponent !== toastNotification.value) return null
      const restored = result.outcome === 'restored'
      return notificationService.show(
        restored ? 'success' : 'warning',
        t('settings.databaseSnapshot.restoreOutcomeTitle'),
        t(`settings.databaseSnapshot.${restored ? 'restoreOutcomeRestored' : 'restoreOutcomeRolledBack'}`),
        { persistent: true },
      )
    })
  }
})

onBeforeUnmount(() => {
  stopRestoreOutcome?.()
  releaseNotification?.()
  unregisterInsertDriveDialog()
  confirmService.release(confirm.value)
})

defineExpose({
  handleRebindComplete,
})
</script>

<style scoped>
/* 启动时版本更新弹窗（条目样式在 ChangelogEntryCard 中统一维护；从 App.vue 原 scoped 样式迁入） */
.version-modal-body {
  padding: 0;
  max-height: 60vh;
  overflow-y: auto;
}
.version-modal-body > * {
  margin-bottom: var(--spacing-sm);
}
.version-modal-body > *:last-child {
  margin-bottom: 0;
}
:deep(.fun-modal__footer) .btn-confirm {
  padding: 8px 20px;
  border-radius: 8px;
  border: none;
  background: var(--color-primary, #0ea5e9);
  color: var(--action-primary-fg);
  cursor: pointer;
  font-size: 0.95rem;
}
:deep(.fun-modal__footer) .btn-confirm:hover {
  opacity: 0.9;
}
</style>
