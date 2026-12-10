<template>
  <div v-if="visible" class="insert-drive-overlay" @keydown.escape="onCancel" role="dialog" aria-modal="true" aria-label="插入硬盘" :data-resource-id="resourceId" :data-resource-type="resourceType" :data-operation-id="operationId">
    <div class="insert-drive-dialog">
      <h3 class="dialog-title">{{ $t('storage.driveNotConnected') }}</h3>

      <div class="resource-info">
        <p class="resource-name">{{ resourceName }}</p>
        <p v-if="volumeHint" class="volume-hint">{{ $t('storage.expectedDrive') }}: {{ volumeHint }}</p>
      </div>

      <div v-if="identityReliable === false" class="warning-banner">
        <AppIcon name="warning" decorative size="14" /> {{ $t('storage.unreliableIdentityWarning') }}
      </div>

      <div class="dialog-status">
        <p>{{ statusText }}</p>
      </div>

      <div class="dialog-actions">
        <button class="btn btn-primary" @click="onRetry" :disabled="checking">
          {{ $t('storage.retryDetection') }}
        </button>
        <button class="btn btn-outline" @click="onRebind">
          {{ $t('storage.rebind') }}
        </button>
        <button class="btn" @click="onCancel">
          {{ $t('common.cancel') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script>
import { getInsertDriveDialogCoordinator } from '../services/InsertDriveDialogCoordinator'
import AppIcon from './common/AppIcon.vue'

export default {
  name: 'InsertDriveDialog',
  components: { AppIcon },
  data() {
    return {
      visible: false,
      operationId: null,
      resourceName: '',
      resourceId: null,
      resourceType: null,
      entryKind: 'file',
      expectedOldBinding: null,
      volumeHint: null,
      identityReliable: true,
      binding: null,
      checking: false,
      statusText: '',
      pollTimer: null,
    }
  },
  watch: {
    visible(newVal) {
      if (newVal) { this.startPolling() }
      else        { this.stopPolling() }
    },
    operationId(newId, oldId) {
      this.stopPolling()
      if (this.visible && newId) { this.startPolling() }
    }
  },
  methods: {
    show(options) {
      this.operationId = options.operationId
      this.resourceName = options.resourceName
      this.resourceId = options.resourceId || null
      this.resourceType = options.resourceType || null
      this.entryKind = options.entryKind || 'file'
      this.binding = options.binding
      this.expectedOldBinding = options.binding ? JSON.parse(JSON.stringify(options.binding)) : null
      this.volumeHint = options.binding?.volumeLabelHint || options.binding?.originalDriveLetter || null
      this.identityReliable = options.binding?.identityReliable !== false
      this.statusText = this.$t('storage.checkingDrive')
      this.visible = true
    },

    dismissOperation(operationId) {
      if (operationId !== this.operationId) return
      this.stopPolling()
      this.visible = false
      this.operationId = null
      this.resourceName = ''
      this.resourceId = null
      this.resourceType = null
      this.binding = null
      this.expectedOldBinding = null
      this.volumeHint = null
      this.checking = false
    },

    startPolling() {
      this.stopPolling()
      this.checkOnce()
      this.pollTimer = setInterval(() => { this.checkOnce() }, 3000)
    },

    stopPolling() {
      if (this.pollTimer !== null) {
        clearInterval(this.pollTimer)
        this.pollTimer = null
      }
    },

    async checkOnce() {
      const capturedOpId = this.operationId
      if (!capturedOpId) return
      this.checking = true
      try {
        const result = await window.electronAPI.listStorageVolumes()
        if (!this.visible) return
        if (capturedOpId !== this.operationId) return
        if (result.success && result.data) {
          const matched = result.data.find(v =>
            v.stableId === this.binding?.stableId && v.isReady
          )
          if (matched) {
            this.stopPolling()
            this.statusText = this.$t('storage.driveFound')
            const coordinator = getInsertDriveDialogCoordinator()
            coordinator.resolveFound(this.operationId)
            this.visible = false
          } else {
            this.statusText = this.$t('storage.driveNotFound')
          }
        }
      } catch {
        // 枚举失败，下次重试
      } finally {
        this.checking = false
      }
    },

    onRetry() {
      this.checkOnce()
    },

    onRebind() {
      const capturedOpId = this.operationId
      this.stopPolling()
      this.$emit('rebind-requested', {
        operationId: capturedOpId,
        resourceId: this.resourceId,
        resourceType: this.resourceType,
        entryKind: this.entryKind,
        expectedOldBinding: this.expectedOldBinding,
      })
    },

    onRebindComplete(callerOperationId, newBinding) {
      if (callerOperationId !== this.operationId) return
      const coordinator = getInsertDriveDialogCoordinator()
      coordinator.resolveRebind(callerOperationId, newBinding)
      this.visible = false
    },

    onCancel() {
      this.stopPolling()
      const coordinator = getInsertDriveDialogCoordinator()
      coordinator.cancel(this.operationId)
      this.visible = false
    },
  },
  beforeUnmount() {
    this.stopPolling()
  },
}
</script>

<style scoped>
.insert-drive-overlay {
  position: fixed; inset: 0; z-index: 9999;
  background: rgba(0,0,0,.4); display: flex; align-items: center; justify-content: center;
}
.insert-drive-dialog {
  background: #fff; border-radius: 12px; padding: 32px; max-width: 420px; width: 90%;
  box-shadow: 0 8px 32px rgba(0,0,0,.15);
}
.dialog-title { font-size: 18px; font-weight: 700; margin: 0 0 16px; }
.resource-name { font-size: 14px; color: #0F172A; margin: 0 0 4px; }
.volume-hint { font-size: 12px; color: #64748B; margin: 0 0 12px; }
.warning-banner { background: #FEF3C7; border: 1px solid #F59E0B; border-radius: 6px; padding: 8px 12px; font-size: 12px; margin-bottom: 12px; }
.dialog-status { font-size: 13px; color: #475569; margin-bottom: 16px; }
.dialog-actions { display: flex; gap: 8px; }
.btn { padding: 8px 16px; border-radius: 6px; border: 1px solid #E2E8F0; background: #fff; cursor: pointer; font-size: 13px; }
.btn-primary { background: #2563EB; color: #fff; border-color: #2563EB; }
.btn-outline { border-color: #2563EB; color: #2563EB; }
.btn:disabled { opacity: .5; cursor: default; }
</style>
