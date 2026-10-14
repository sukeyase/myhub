<template>
  <div class="settings-section update-settings">
    <section class="service-group">
      <header class="service-heading">
        <AppIcon name="refresh" decorative size="16" />
        <div><h3>{{ $t('settings.updates.title') }}</h3><p>{{ $t('settings.updates.description') }}</p></div>
      </header>
    <fieldset class="settings-grid" :disabled="exitLocked">
      <div class="setting-item">
        <div class="setting-label">
          <span class="setting-title">{{ $t('settings.updates.versionTitle') }}</span>
          <span class="setting-desc">{{ $t('settings.updates.versionDescription') }}</span>
        </div>
        <div class="setting-control">
          <span class="version-info">{{ currentVersion }}</span>
        </div>
      </div>

      <SettingToggle
        :title="$t('settings.updates.autoCheckTitle')"
        :description="$t('settings.updates.autoCheckDescription')"
        :model-value="autoCheckUpdatesValue"
        :disabled="exitLocked"
        @update:model-value="updateSetting('autoCheckUpdates', $event)"
      />

      <div class="setting-item">
        <div class="setting-label">
          <span class="setting-title">{{ $t('settings.updates.checkTitle') }}</span>
          <span class="setting-desc">{{ $t('settings.updates.checkDescription') }}</span>
        </div>
        <div class="setting-control">
          <button 
            class="btn btn-primary" type="button" 
            @click="checkForUpdates"
            :disabled="isCheckingUpdates || exitLocked"
          >
            <AppIcon name="refresh" decorative size="16" />
            <span v-if="isCheckingUpdates">{{ $t('settings.updates.checking') }}</span>
            <span v-else>{{ $t('settings.updates.check') }}</span>
          </button>
        </div>
      </div>

      <!-- 更新状态显示 -->
      <div class="status-region" role="status" aria-live="polite" aria-atomic="true">
      <div v-if="updateStatus" class="update-status">
        <div class="status-item" v-if="updateStatus.checking">
          <div class="status-icon"><AppIcon name="refresh" decorative size="16" /></div>
          <div class="status-text">{{ $t('settings.updates.checking') }}</div>
        </div>
        
        <div class="status-item" v-if="updateStatus.notAvailable">
          <div class="status-icon"><AppIcon name="check-circle" decorative size="16" /></div>
          <div class="status-content">
            <div class="status-text">{{ $t('settings.updates.current') }}</div>
            <div class="status-actions">
              <button class="btn btn-info" type="button" @click="openGitHubPage">
                <span class="btn-icon"><AppIcon name="website" decorative size="16" /></span>
                {{ $t('settings.updates.releasePage') }}
              </button>
            </div>
          </div>
        </div>
        
        <div class="status-item" v-if="updateStatus.available">
          <div class="status-icon"><AppIcon name="check-circle" decorative size="16" /></div>
          <div class="status-content">
            <div class="status-text">
              {{ $t('settings.updates.available', { version: updateStatus.version || $t('settings.updates.unknownVersion') }) }}
              <span v-if="updateStatus.manualDownload" class="manual-download-hint">
                {{ $t('settings.updates.manualHint') }}
              </span>
            </div>
            <div class="status-actions">
              <button class="btn btn-info" type="button" @click="openGitHubPage">
                <span class="btn-icon"><AppIcon name="website" decorative size="16" /></span>
                {{ $t('settings.updates.manualDownload') }}
              </button>
            </div>
          </div>
        </div>
        
        <div class="status-item" v-if="(updateStatus.error || updateStatus.errorKey) && !updateStatus.checksumError">
          <div class="status-icon"><AppIcon name="x-circle" decorative size="16" /></div>
          <div class="status-content">
            <div class="status-text">{{ $t('settings.updates.failed', { error: localizedUpdateError }) }}</div>
            <div class="status-actions">
              <button class="btn btn-info" type="button" @click="openGitHubPage">
                <span class="btn-icon"><AppIcon name="website" decorative size="16" /></span>
                {{ $t('settings.updates.manualDownload') }}
              </button>
            </div>
          </div>
        </div>
      </div>
      </div>
    </fieldset>
    </section>
  </div>
</template>

<script lang="ts">
import { useServiceSettingsExit } from '../../composables/useServiceSettingsExit'
import AppIcon from '../common/AppIcon.vue'
import SettingToggle from './SettingToggle.vue'
import { GITHUB_REPO } from '../../utils/constants'

export default {
  name: 'UpdateSettings',
  setup() {
    // Per-instance disposers only: App.vue and other panels retain their listeners.
    const disposers: (() => void)[] = []
    let clearTimer = () => {}
    const owner = useServiceSettingsExit(() => {
      clearTimer()
      disposers.splice(0).forEach(dispose => dispose())
    })
    return { ...owner, registerUpdateDisposer: (dispose: unknown) => {
      if (typeof dispose === 'function') disposers.push(dispose as () => void)
    }, registerTimerCleanup: (cleanup: () => void) => { clearTimer = cleanup } }
  },
  components: {
    SettingToggle,
    AppIcon
  },
  props: {
    settings: {
      type: Object,
      required: true
    },
    currentVersion: {
      type: String,
      default: '0.4.0'
    }
  },
  emits: ['update:settings'],
  computed: {
    localizedUpdateError(): string {
      const status = this.updateStatus
      if (!status) return ''
      const known: Record<string, string> = {
        '私人构建不支持自动更新。请手动管理版本。': 'privateBuild',
        '私人构建不支持自动更新。': 'privateBuild',
        '更新检查启动失败': 'startFailed',
        '自动更新功能不可用（当前环境不支持）': 'unavailable',
        '检查更新时发生未知错误': 'unknownError',
        '未知错误': 'unknownError'
      }
      const key = status.errorKey || known[status.error]
      const message = key ? this.$t('settings.updates.' + key) : (status.error || this.$t('settings.updates.unknownError'))
      return status.errorCode ? this.$t('settings.updates.errorCode', { message, code: status.errorCode }) : message
    },
    // 确保 autoCheckUpdates 始终是布尔值
    autoCheckUpdatesValue(): boolean {
      return this.settings.autoCheckUpdates ?? true
    }
  },
  data() {
    return {
      isCheckingUpdates: false,
      listenersRegistered: false,
      updateStatus: null as any,
      checkTimeout: null as any // 用于存储超时定时器的引用
    }
  },
  mounted() {
    this.registerTimerCleanup(() => this.clearCheckTimeout())
    this.setupUpdateListeners()
  },
  methods: {
    updateSetting(key: string, value: any) {
      if (!this.acceptsServiceInput()) return
      this.$emit('update:settings', { key, value })
    },
    
    checkForUpdates() {
      if (!this.acceptsServiceInput() || this.isCheckingUpdates) return Promise.resolve()
      // Reserve immediately so same-tick clicks cannot submit another check.
      this.isCheckingUpdates = true
      return this.runServiceOperation(() => this.performUpdateCheck())
    },
    async performUpdateCheck() {
      try {
        // 清理之前的超时定时器
        if (this.checkTimeout) {
          clearTimeout(this.checkTimeout)
          this.checkTimeout = null
        }
        
        this.isCheckingUpdates = true
        this.updateStatus = { checking: true }
        
        console.log('[UpdateSettings] 开始检查更新...')
        
        if (window.electronAPI && window.electronAPI.checkForUpdates) {
          const result = await window.electronAPI.checkForUpdates()
          if (!this.isServiceOwnerAlive()) return
          console.log('[UpdateSettings] IPC调用结果:', result)
          
          if (result.success) {
            // A terminal event may arrive before the invoke reply. Never restart its timer.
            if (!this.isCheckingUpdates) return
            if (this.exitLocked) {
              this.isCheckingUpdates = false
              this.updateStatus = null
              return
            }
            console.log('[UpdateSettings] 更新检查已启动，等待事件响应...')
            
            // 设置超时机制：30秒内如果没有收到任何事件，则显示错误
            this.checkTimeout = setTimeout(() => {
              console.warn('[UpdateSettings] 更新检查超时（30秒），可能网络问题或更新服务器无法访问')
              if (this.isServiceOwnerAlive() && this.isCheckingUpdates) {
                this.updateStatus = { 
                  errorKey: 'timeout' 
                }
                this.isCheckingUpdates = false
                this.checkTimeout = null
              }
            }, 30000) // 30秒超时
          } else {
            console.error('[UpdateSettings] IPC调用失败:', result.error)
            this.updateStatus = { error: result.error, errorKey: result.error ? null : 'startFailed' }
            this.isCheckingUpdates = false
          }
        } else {
          console.error('[UpdateSettings] electronAPI.checkForUpdates 不可用')
          this.updateStatus = { errorKey: 'unavailable' }
          this.isCheckingUpdates = false
        }
      } catch (error: any) {
        if (!this.isServiceOwnerAlive()) return
        console.error('[UpdateSettings] 检查更新异常:', error)
        this.updateStatus = { error: error?.message, errorKey: error?.message ? null : 'unknownError' }
        this.isCheckingUpdates = false
        if (this.checkTimeout) {
          clearTimeout(this.checkTimeout)
          this.checkTimeout = null
        }
      }
    },
    
    openGitHubPage() {
      return this.runServiceOperation(async () => {
        if (!this.isServiceOwnerAlive()) return
        try {
          if (window.electronAPI?.openExternal) {
            await window.electronAPI.openExternal(GITHUB_REPO.latestReleaseUrl)
          } else {
            window.open(GITHUB_REPO.latestReleaseUrl, '_blank')
          }
        } catch (error) {
          console.error('打开GitHub页面失败:', error)
          if (this.isServiceOwnerAlive()) window.open(GITHUB_REPO.latestReleaseUrl, '_blank')
        }
      })
    },

    // 清除超时并更新状态的辅助方法
    clearCheckTimeout() {
      if (this.checkTimeout) {
        clearTimeout(this.checkTimeout)
        this.checkTimeout = null
      }
    },
    
    // 监听自动更新事件（仅用于更新组件状态，不显示 toast，因为 App.vue 已经全局处理了）
    setupUpdateListeners() {
      if (!this.acceptsServiceInput() || this.listenersRegistered) return
      this.listenersRegistered = true
      const subscribe = (name: string, callback: (...args: any[]) => void) => {
        const api = window.electronAPI
        if (typeof api?.[name] !== 'function') return
        this.registerUpdateDisposer(api[name]((...args: any[]) => {
          if (this.isServiceOwnerAlive()) callback(...args)
        }))
      }
      if (window.electronAPI) {
        console.log('[UpdateSettings] 正在注册更新事件监听器...')
        
        // 注意：不清理 App.vue 中注册的全局监听器，因为它负责显示 toast
        // 这里只监听事件来更新组件内部状态
        
        // 监听更新检查事件
        subscribe('onUpdateChecking', () => {
          if (this.exitLocked) return
          console.log('[UpdateSettings] 收到 update-checking 事件')
          this.updateStatus = { checking: true }
          this.isCheckingUpdates = true
        })

        // 监听发现新版本事件
        subscribe('onUpdateAvailable', (event: any, info: any) => {
          console.log('[UpdateSettings] 收到 update-available 事件:', info)
          this.clearCheckTimeout() // 清除超时定时器
          this.updateStatus = { 
            available: true, 
            version: info?.version,
            releaseNotes: info?.releaseNotes 
          }
          this.isCheckingUpdates = false
          
          // 注意：不在这里显示 toast，因为 App.vue 已经全局处理了
        })

        // 监听没有新版本事件
        subscribe('onUpdateNotAvailable', (event: any, info: any) => {
          console.log('[UpdateSettings] 收到 update-not-available 事件:', info)
          this.clearCheckTimeout() // 清除超时定时器
          this.updateStatus = { notAvailable: true, version: info?.version || this.currentVersion }
          this.isCheckingUpdates = false
        })

        // 监听更新错误事件
        subscribe('onUpdateError', (event: any, error: any) => {
          console.error('[UpdateSettings] 收到 update-error 事件:', error)
          this.clearCheckTimeout() // 清除超时定时器
          
          // 处理不同类型的错误
          let errorMessage = error
          let is404Error = false
          let errorVersion = null
          
          if (error && typeof error === 'object') {
            errorMessage = error.message || ''
            is404Error = error.is404Error || false
            errorVersion = error.version || null
            
            // 如果是需要手动下载的错误（404），显示为可用更新而不是错误
            if (error.code === 'MANUAL_DOWNLOAD_REQUIRED' || is404Error) {
              this.updateStatus = { 
                available: true, 
                version: errorVersion,
                manualDownload: true // 标记为需要手动下载
              }
              this.isCheckingUpdates = false
              
              // 注意：不在这里显示 toast，因为 App.vue 已经全局处理了
              return
            }
            

          }
          
          this.updateStatus = { error: errorMessage, errorKey: errorMessage ? null : 'unknownError', errorCode: error?.code }
          this.isCheckingUpdates = false
        })
        
        console.log('[UpdateSettings] 更新事件监听器注册完成')
      } else {
        console.error('[UpdateSettings] window.electronAPI 不可用，无法注册事件监听器')
      }
    }
  }
}
</script>

<style scoped>

.version-info { max-width: 100%; padding: .35rem .6rem; border: 1px solid var(--border-color); border-radius: var(--radius-md); background: var(--bg-popover); color: var(--text-primary); font: 600 .9rem/1.4 monospace; overflow-wrap: anywhere; }
.update-status { margin-block-start: .5rem; padding: 1rem; border: 1px solid var(--border-color); border-radius: var(--radius-lg); background: var(--bg-popover); }
.status-item { display: flex; align-items: flex-start; gap: .65rem; min-width: 0; }
.status-icon { flex: 0 0 1rem; color: var(--color-primary); margin-block-start: .2rem; }
.status-content { flex: 1; min-width: 0; }
.status-text { font-size: .9rem; line-height: 1.5; overflow-wrap: anywhere; }
.status-actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-block-start: .75rem; }
.btn { box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: .5rem; min-height: 44px; max-width: 100%; padding: .6rem .9rem; border: 1px solid var(--border-color); border-radius: var(--radius-lg); color: var(--text-primary); background: var(--bg-card); font: inherit; font-size: .9rem; font-weight: 650; line-height: 1.35; white-space: normal; overflow-wrap: anywhere; cursor: pointer; transition: background-color var(--duration-fast) var(--ease-out), border-color var(--duration-fast) var(--ease-out); }
.btn > :deep(svg), .btn-icon { flex-shrink: 0; }
.btn-primary { border-color: var(--color-primary); background: var(--color-primary); color: var(--text-inverse); }
.btn-primary:hover:not(:disabled) { background: var(--color-primary-hover); }
.btn-info:hover:not(:disabled) { border-color: var(--color-primary); background: var(--color-primary-soft); }
.btn-primary:active:not(:disabled) { background: var(--color-primary-active); }
.btn-info:active:not(:disabled) { background: var(--color-primary-soft); border-color: var(--color-primary); box-shadow: inset 0 0 0 1px var(--color-primary); }
.btn:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 3px; }
.btn:disabled { opacity: .6; cursor: not-allowed; }
.manual-download-hint { display: block; color: var(--text-secondary); font-size: .85em; }

.settings-section { container-type: inline-size; width: 100%; min-width: 0; color: var(--text-primary); }
.service-group { min-width: 0; padding: clamp(1rem, 2.2vw, 1.4rem); border: 1px solid color-mix(in srgb, var(--border-color) 82%, var(--color-primary) 18%); border-radius: var(--radius-xl); background: var(--bg-card); }
.service-heading { display: grid; grid-template-columns: 1rem minmax(0, 1fr); align-items: start; gap: .65rem; margin-block-end: .45rem; }
.service-heading > :first-child { color: var(--color-primary); margin-block-start: .15rem; }
.service-heading h3 { margin: 0; font-size: 1rem; font-weight: 650; line-height: 1.35; overflow-wrap: anywhere; }
.service-heading p { margin: .3rem 0 0; color: var(--text-secondary); font-size: .875rem; line-height: 1.5; overflow-wrap: anywhere; }
.settings-grid { border: 0; padding: 0; margin: 0; min-width: 0; display: grid; }
:deep(.setting-item) { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: .65rem 1.25rem; min-width: 0; padding: .9rem 0; border-bottom: 1px solid color-mix(in srgb, var(--border-color) 76%, transparent); }
:deep(.setting-item:last-child) { border-bottom: 0; }
:deep(.setting-label) { display: flex; flex: 1 1 15rem; flex-direction: column; gap: .3rem; min-width: 0; overflow-wrap: anywhere; }
:deep(.setting-title) { color: var(--text-primary); font-size: .95rem; font-weight: 650; line-height: 1.35; }
:deep(.setting-desc) { max-width: 58ch; color: var(--text-secondary); font-size: .82rem; line-height: 1.5; }
:deep(.setting-control) { display: flex; align-items: center; gap: .6rem; min-width: 0; max-width: 100%; }
:deep(.fun-switch) { box-sizing: border-box; flex: 0 0 52px; width: 52px; height: 44px; }
:deep(.fun-switch__slider) { top: 10px; bottom: 10px; border-radius: var(--radius-pill); background: var(--bg-popover); }
:deep(.fun-switch__slider::before) { background: var(--bg-card); }
:deep(.fun-switch input:checked + .fun-switch__slider) { background: var(--color-primary); }
:deep(.fun-switch input:focus-visible + .fun-switch__slider) { outline: 2px solid var(--color-primary); outline-offset: 3px; }
.service-announcement { font-size: .82rem; line-height: 1.5; color: var(--text-secondary); overflow-wrap: anywhere; }
.service-announcement:empty { display: block; height: 0; }
:global([data-theme="a"] .pet-settings .service-group), :global([data-theme="a"] .update-settings .service-group) { background: color-mix(in srgb, var(--bg-card) 84%, transparent); box-shadow: var(--shadow-xs); backdrop-filter: blur(.55rem); }
:global([data-theme="b"] .pet-settings .service-group), :global([data-theme="b"] .update-settings .service-group) { border-radius: var(--radius-lg); background-color: var(--bg-card); background-image: repeating-linear-gradient(180deg, transparent 0, transparent .6rem, color-mix(in srgb, var(--color-primary) 2%, transparent) .6rem, color-mix(in srgb, var(--color-primary) 2%, transparent) .67rem); box-shadow: none; }
:global([data-theme="d"] .pet-settings .service-group), :global([data-theme="d"] .update-settings .service-group) { border-inline-start-width: 2px; background: linear-gradient(135deg, color-mix(in srgb, var(--color-primary-soft) 48%, transparent), transparent 46%), var(--bg-card); }
@container (max-width: 480px) {
  :deep(.setting-item) { flex-direction: column; align-items: stretch; }
  :deep(.setting-label) { flex-basis: auto; }
  :deep(.setting-control) { justify-content: flex-start; }
}
@media (prefers-reduced-motion: reduce) {
  :deep(.setting-item), :deep(.setting-title), :deep(.setting-desc), :deep(.fun-switch__slider), :deep(.fun-switch__slider::before), .btn { transition: none; }
}
</style>
