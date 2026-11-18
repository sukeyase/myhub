<template>
  <section class="message-center-view" role="region" :aria-label="messagePageTitle">
    <div class="message-reading-surface" data-reading-surface="module">
      <AppPageHeader
        class="grm-desktop-message-toolbar"
        :title="messagePageTitle"
        :description="messagePageDescription"
        icon="messages"
        :scene-readable="true"
      >
        <template #actions>
          <div class="grm-desktop-message-toolbar__actions" role="group" aria-label="信息中心操作">
          <button
            type="button"
            class="grm-desktop-message-toolbar__button grm-desktop-message-toolbar__button--secondary"
            @click="testNotifications"
          >
            <span class="grm-desktop-message-toolbar__label">测试通知</span>
          </button>
          <button
            type="button"
            class="grm-desktop-message-toolbar__button grm-desktop-message-toolbar__button--secondary"
            @click="clearAllMessages"
            :disabled="messages.length === 0"
          >
            <span class="grm-desktop-message-toolbar__icon"><AppIcon name="trash" decorative size="16" /></span>
            <span class="grm-desktop-message-toolbar__label">清空所有</span>
          </button>
          <button
            type="button"
            class="grm-desktop-message-toolbar__button grm-desktop-message-toolbar__button--primary"
            @click="refreshMessages"
          >
            <span class="grm-desktop-message-toolbar__icon"><AppIcon name="refresh" decorative size="16" /></span>
            <span class="grm-desktop-message-toolbar__label">刷新</span>
          </button>
          </div>
        </template>
      </AppPageHeader>

      <!-- 筛选和搜索 -->
      <MessageFilterBar
        v-model:active-tab="activeTab"
        v-model:search-query="searchQuery"
        :tabs="messageFilterOptions"
      />

      <!-- 消息列表 -->
      <div class="messages-container">
        <div v-if="paginatedMessages.length === 0" class="empty-state">
          <h4>暂无消息</h4>
          <p>{{ getEmptyMessage() }}</p>
        </div>

        <div v-else class="message-list">
          <div
            v-for="message in paginatedMessages"
            :key="message.id"
            :class="['message-item', `message-${message.type}`]"
          >
            <div class="message-header">
              <span class="message-status">
                <span class="message-status-icon" aria-hidden="true">
                  <AppIcon :name="resolveIconKey(getMessageStatus(message.type).icon)" decorative size="14" />
                </span>
                <span class="message-status-label">{{ getMessageStatus(message.type).label }}</span>
              </span>
              <time class="message-time" :datetime="message.timestamp">{{ formatTime(message.timestamp) }}</time>
            </div>

            <h4 class="message-title">{{ message.title }}</h4>
            <p class="message-text" v-if="message.content">{{ message.content }}</p>

            <div class="message-actions">
              <button
                v-if="!message.read"
                class="action-btn action-mark-read"
                type="button"
                @click="markMessageAsRead(message.id)"
                title="标为已读"
                aria-label="标为已读"
              >
                <span class="action-icon"><AppIcon name="check-circle" decorative size="16" /></span>
                <span>标为已读</span>
              </button>
              <button
                class="action-btn action-copy"
                type="button"
                @click="copyMessage(message)"
                title="复制消息"
                aria-label="复制消息"
              >
                <span class="action-icon"><AppIcon name="clipboard" decorative size="16" /></span>
                <span>复制</span>
              </button>
              <button
                class="action-btn action-delete"
                type="button"
                @click="removeMessage(message.id)"
                title="删除消息"
                aria-label="删除消息"
              >
                <span class="action-icon"><AppIcon name="trash" decorative size="16" /></span>
                <span>删除</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 分页 -->
      <div v-if="totalPages > 1" class="pagination">
        <button
          class="page-btn"
          :disabled="currentPage === 1"
          @click="currentPage = 1"
        >
          首页
        </button>
        <button
          class="page-btn"
          :disabled="currentPage === 1"
          @click="currentPage--"
        >
          上一页
        </button>

        <span class="page-info">
          第 {{ currentPage }} 页，共 {{ totalPages }} 页
        </span>

        <button
          class="page-btn"
          :disabled="currentPage === totalPages"
          @click="currentPage++"
        >
          下一页
        </button>
        <button
          class="page-btn"
          :disabled="currentPage === totalPages"
          @click="currentPage = totalPages"
        >
          末页
        </button>
      </div>
    </div>
  </section>
</template>

<script lang="ts">
import { defineComponent } from 'vue'
import type { NotificationMessage } from '../fun-ui/feedback/Notification/NotificationStore'
import notificationService from '../utils/NotificationService.ts'
import notificationStore from '../fun-ui/feedback/Notification/NotificationStore'
import confirmService from '../utils/ConfirmService'
import AppIcon from '../components/common/AppIcon.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import MessageFilterBar from '../components/message-center/MessageFilterBar.vue'
import i18n from '../locales'
import { resolveIconKey } from '../utils/iconRegistry'

type MessageTab = {
  type: string
  label: string
  icon: string
  count?: number
}

type ReadMessages = () => NotificationMessage[] | Promise<NotificationMessage[]>

const messageTabs: Omit<MessageTab, 'count'>[] = [
  { type: 'all', label: '全部', icon: 'clipboard' },
  { type: 'success', label: '成功', icon: 'check-circle' },
  { type: 'error', label: '错误', icon: 'x-circle' },
  { type: 'warning', label: '警告', icon: 'warning' },
  { type: 'info', label: '信息', icon: 'messages' },
]

function isPromiseLike<T>(value: T | PromiseLike<T>): value is PromiseLike<T> {
  return Boolean(value && typeof (value as { then?: unknown }).then === 'function')
}

function notifySafely(action: () => unknown): void {
  try {
    action()
  } catch {
    // Keep a service failure from escaping an event or lifecycle callback.
  }
}

function messageIdentityWitness(message: NotificationMessage): string {
  return JSON.stringify([message.type, message.title, message.content, message.timestamp])
}

export default defineComponent({
  name: 'MessageCenterView',
  components: { AppIcon, AppPageHeader, MessageFilterBar },
  data() {
    return {
      activeTab: 'all',
      searchQuery: '',
      currentPage: 1,
      pageSize: 20,
      messageTabs,
      unsubscribe: null as (() => void) | null,
      localMessages: [] as NotificationMessage[],
      viewIsActive: true,
      loadRequest: 0,
    }
  },
  computed: {
    messagePageTitle(): string {
      return i18n.global.t('views.messages.name')
    },
    messagePageDescription(): string {
      return i18n.global.t('views.messages.description')
    },
    messages(): NotificationMessage[] {
      return this.localMessages
    },
    messageFilterOptions(): MessageTab[] {
      return this.messageTabs.map(tab => ({
        ...tab,
        count: this.getMessagesByType(tab.type).length,
      }))
    },
    messagesByType(): NotificationMessage[] {
      return this.getMessagesByType(this.activeTab)
    },
    filteredMessages(): NotificationMessage[] {
      const query = this.searchQuery.trim().toLowerCase()
      const matchingMessages = this.messagesByType.filter(message => {
        if (!query) return true
        return message.title.toLowerCase().includes(query)
          || (message.content || '').toLowerCase().includes(query)
      })

      return matchingMessages
        .map((message, index) => ({ message, index, timestamp: Date.parse(message.timestamp) }))
        .sort((left, right) => {
          const leftTime = Number.isFinite(left.timestamp) ? left.timestamp : Number.NEGATIVE_INFINITY
          const rightTime = Number.isFinite(right.timestamp) ? right.timestamp : Number.NEGATIVE_INFINITY
          return rightTime - leftTime || left.index - right.index
        })
        .map(entry => entry.message)
    },
    totalPages(): number {
      return Math.max(1, Math.ceil(this.filteredMessages.length / this.pageSize))
    },
    paginatedMessages(): NotificationMessage[] {
      const start = (this.currentPage - 1) * this.pageSize
      return this.filteredMessages.slice(start, start + this.pageSize)
    },
  },
  methods: {
    resolveIconKey,
    getMessageStatus(type: NotificationMessage['type']) {
      const status = this.messageTabs.find(tab => tab.type === type && tab.type !== 'all')
      return status || { label: '信息', icon: 'messages' }
    },
    getMessagesByType(type: string): NotificationMessage[] {
      if (type === 'all') return this.messages
      return this.messages.filter(message => message.type === type)
    },
    getEmptyMessage(): string {
      if (this.activeTab !== 'all') {
        const tab = this.messageTabs.find(candidate => candidate.type === this.activeTab)
        return `暂无${tab ? tab.label : ''}消息`
      }
      if (this.searchQuery.trim()) return '没有找到匹配的消息'
      return '还没有任何系统消息'
    },
    formatTime(timestamp: string): string {
      const milliseconds = new Date(timestamp).getTime()
      if (!Number.isFinite(milliseconds)) return '未知时间'

      const difference = Date.now() - milliseconds
      if (difference < 60_000) return '刚刚'
      if (difference < 3_600_000) return `${Math.floor(difference / 60_000)}分钟前`
      if (difference < 86_400_000) return `${Math.floor(difference / 3_600_000)}小时前`
      return new Date(milliseconds).toLocaleString()
    },
    loadMessages(onLoaded?: () => void): void {
      const request = ++this.loadRequest
      let result: NotificationMessage[] | Promise<NotificationMessage[]>

      try {
        result = (notificationStore.getMessages as ReadMessages)()
      } catch {
        if (this.viewIsActive && request === this.loadRequest) {
          notifySafely(() => notificationService.error('刷新失败', '无法刷新消息列表', { silent: true }))
        }
        return
      }

      const applySnapshot = (snapshot: NotificationMessage[]) => {
        if (!this.viewIsActive || request !== this.loadRequest) return
        this.localMessages = snapshot.slice()
        onLoaded?.()
      }
      const reportLoadFailure = () => {
        if (!this.viewIsActive || request !== this.loadRequest) return
        notifySafely(() => notificationService.error('刷新失败', '无法刷新消息列表', { silent: true }))
      }

      if (isPromiseLike(result)) {
        void Promise.resolve(result).then(applySnapshot).catch(reportLoadFailure)
        return
      }
      applySnapshot(result)
    },
    markMessageAsRead(id: string): void {
      if (!this.viewIsActive || !this.messages.some(message => message.id === id)) return
      try {
        void Promise.resolve(notificationStore.markAsRead(id)).catch(() => {
          if (this.viewIsActive) notifySafely(() => notificationService.error('标记失败', '无法更新消息状态', { silent: true }))
        })
      } catch {
        if (this.viewIsActive) notifySafely(() => notificationService.error('标记失败', '无法更新消息状态', { silent: true }))
      }
    },
    async removeMessage(id: string): Promise<void> {
      if (!this.viewIsActive) return
      const captured = this.messages.find(message => message.id === id)
      if (!captured) return
      const witness = messageIdentityWitness(captured)

      let confirmed: boolean
      try {
        confirmed = await confirmService.confirm(
          '删除后，这条本地记录将从信息中心移除。',
          '删除这条通知？',
        )
      } catch {
        if (this.viewIsActive) notifySafely(() => notificationService.error('删除失败', '无法确认删除操作', { silent: true }))
        return
      }

      if (!this.viewIsActive || !confirmed) return
      const current = this.messages.find(message => message.id === id)
      if (!current || messageIdentityWitness(current) !== witness) return

      try {
        await Promise.resolve(notificationStore.removeMessage(id))
      } catch {
        if (this.viewIsActive) notifySafely(() => notificationService.error('删除失败', '无法删除这条通知', { silent: true }))
      }
    },
    async clearAllMessages(): Promise<void> {
      if (!this.viewIsActive || this.messages.length === 0) return
      let confirmed: boolean
      try {
        confirmed = await confirmService.confirm(
          '清空后，信息中心中的所有通知记录都将被移除。',
          '清空所有通知？',
        )
      } catch {
        if (this.viewIsActive) notifySafely(() => notificationService.error('清空失败', '无法确认清空操作', { silent: true }))
        return
      }

      if (!this.viewIsActive || !confirmed) return
      try {
        await Promise.resolve(notificationStore.clearAllMessages())
      } catch {
        if (this.viewIsActive) notifySafely(() => notificationService.error('清空失败', '无法清空消息列表', { silent: true }))
      }
    },
    isCurrentMessage(message: NotificationMessage): boolean {
      const current = this.messages.find(candidate => candidate.id === message.id)
      return Boolean(current && messageIdentityWitness(current) === messageIdentityWitness(message))
    },
    async copyMessage(message: NotificationMessage): Promise<void> {
      if (!this.viewIsActive || !this.isCurrentMessage(message)) return
      const text = `${message.title}\n${message.content || ''}\n时间: ${this.formatTime(message.timestamp)}`

      try {
        const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
        if (!clipboard || typeof clipboard.writeText !== 'function') throw new Error('Clipboard API is unavailable')
        await clipboard.writeText(text)
      } catch {
        if (this.viewIsActive && this.isCurrentMessage(message)) {
          notifySafely(() => notificationService.error('复制失败', '无法复制到剪贴板'))
        }
        return
      }

      if (this.viewIsActive && this.isCurrentMessage(message)) {
        notifySafely(() => notificationService.success('复制成功', '消息已复制到剪贴板', { silent: true }))
      }
    },
    refreshMessages(): void {
      if (!this.viewIsActive) return
      this.loadMessages(() => {
        if (this.viewIsActive) {
          notifySafely(() => notificationService.info('刷新完成', '消息列表已更新', { silent: true }))
        }
      })
    },
    testNotifications(): void {
      if (!this.viewIsActive) return
      notifySafely(() => notificationService.testNotifications())
    },
  },
  watch: {
    searchQuery(): void {
      this.currentPage = 1
    },
    activeTab(): void {
      this.currentPage = 1
    },
    totalPages(pages: number): void {
      if (this.currentPage > pages) this.currentPage = pages
      else if (this.currentPage < 1) this.currentPage = 1
    },
  },
  mounted() {
    this.viewIsActive = true
    this.unsubscribe = notificationStore.subscribe(() => {
      if (this.viewIsActive) this.loadMessages()
    })
    this.loadMessages()
  },
  beforeUnmount() {
    this.viewIsActive = false
    this.loadRequest += 1
    this.unsubscribe?.()
    this.unsubscribe = null
  },
})
</script>

<style scoped>
.message-center-view {
  padding: 20px;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.message-reading-surface {
  display: contents;
}

/* 信息中心工具栏 */
.grm-desktop-message-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
  min-width: 0;
  padding: var(--spacing-sm) var(--spacing-md);
  background: var(--bg-card);
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
  box-shadow: var(--shadow-xs);
  flex: 0 0 auto;
  margin-block: 0;
}

.grm-desktop-message-toolbar__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
  min-width: 0;
  max-width: 100%;
}

.grm-desktop-message-toolbar__button {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-sm);
  min-width: 44px;
  min-height: 44px;
  max-width: 100%;
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  text-align: center;
  white-space: normal;
  overflow-wrap: anywhere;
  transition: background-color 160ms ease, border-color 160ms ease;
}

.grm-desktop-message-toolbar__button:hover:not(:disabled) {
  background: var(--bg-popover);
  border-color: var(--color-primary);
}

.grm-desktop-message-toolbar__button:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.grm-desktop-message-toolbar__button:disabled {
  opacity: 0.56;
  cursor: not-allowed;
}

.grm-desktop-message-toolbar__button--primary {
  background: var(--color-primary-soft);
  border-color: var(--color-primary);
}

.grm-desktop-message-toolbar__button--primary:hover:not(:disabled) {
  background: var(--color-primary-soft);
  border-color: var(--color-primary-hover);
}

.grm-desktop-message-toolbar__icon {
  display: inline-flex;
  flex: 0 0 auto;
}

.grm-desktop-message-toolbar__label {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}

/* 筛选和搜索 */
/* 消息列表 */
.messages-container {
  flex: 1;
  min-height: 0;
  background: var(--bg-secondary);
  border-radius: 12px;
  border: 1px solid var(--border-color);
  overflow: hidden;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 60px 20px;
  text-align: center;
}

.empty-icon {
  font-size: 48px;
  margin-bottom: 16px;
  opacity: 0.5;
}

.empty-state h4 {
  margin: 0 0 8px 0;
  color: var(--text-primary);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: 1.35;
}

.empty-state p {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
}

.message-list {
  box-sizing: border-box;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 16px;
  padding: 16px 20px;
}

.message-item {
  position: relative;
  display: flex;
  flex-direction: column;
  align-self: flex-start;
  box-sizing: border-box;
  width: fit-content;
  max-width: 34rem;
  max-width: min(100%, 34rem);
  min-width: 0;
  padding: 14px 16px 12px;
  border: 1px solid var(--border-color);
  border-radius: 16px;
  background: var(--bg-primary);
  color: var(--text-primary);
  transition: border-color 0.2s ease, background-color 0.2s ease;
}

.message-item::before {
  content: '';
  position: absolute;
  left: -6px;
  top: 20px;
  width: 10px;
  height: 10px;
  background: inherit;
  border-left: 1px solid var(--border-color);
  border-bottom: 1px solid var(--border-color);
  transform: rotate(45deg);
  pointer-events: none;
}

.message-item:hover {
  background: var(--bg-tertiary);
}

.message-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}

.message-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: fit-content;
  max-width: 100%;
  padding: 4px 9px;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  background: var(--bg-tertiary);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.message-status-icon {
  display: inline-flex;
  flex: 0 0 auto;
  color: var(--accent-color);
}

.message-title {
  margin: 9px 0 0;
  min-width: 0;
  max-width: 100%;
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.message-time {
  display: inline-block;
  max-width: 100%;
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.message-text {
  min-width: 0;
  max-width: 100%;
  margin: 6px 0 0;
  font-size: var(--font-size-base);
  color: var(--text-secondary);
  line-height: var(--line-height-base);
  white-space: pre-line;
  overflow-wrap: anywhere;
}

:global([data-theme="d"] .message-center-view .message-text),
:global([data-theme="d"] .message-center-view .message-status-label) {
  color: var(--text-primary);
}

.message-actions {
  box-sizing: border-box;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  max-width: 100%;
  margin-top: 12px;
}

.action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 76px;
  min-height: 34px;
  padding: 6px 10px;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  background: var(--bg-primary);
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  transition: background-color 0.2s ease, color 0.2s ease, border-color 0.2s ease;
}

.action-btn:hover {
  background: var(--bg-tertiary);
  color: var(--text-primary);
}

.action-btn:focus-visible {
  outline: 2px solid var(--accent-color);
  outline-offset: 2px;
}

/* 分页 */
.pagination {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 12px;
  padding: 20px;
  background: var(--bg-secondary);
  border-radius: 12px;
  border: 1px solid var(--border-color);
}

.page-btn {
  padding: 8px 16px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-primary);
  color: var(--text-primary);
  cursor: pointer;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  transition: all 0.2s ease;
}

.page-btn:hover:not(:disabled) {
  background: var(--bg-tertiary);
}

.page-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.page-info {
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  color: var(--text-secondary);
  margin: 0 12px;
}

/* B light and dark share one reading surface for the complete message flow. */
:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"]),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"]) {
  box-sizing: border-box;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--spacing-lg);
  min-height: 0;
  min-width: 0;
  padding: var(--spacing-lg);
  border-radius: var(--radius-xl);
}

:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .grm-desktop-message-toolbar),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .grm-desktop-message-toolbar) {
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .grm-desktop-message-toolbar__button--secondary),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .grm-desktop-message-toolbar__button--secondary),
:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .page-btn),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .page-btn),
:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .action-btn),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .action-btn) {
  background: var(--action-secondary-bg);
  border-color: var(--action-secondary-border);
  color: var(--action-secondary-fg);
}

:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .grm-desktop-message-toolbar__button--secondary:hover:not(:disabled)),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .grm-desktop-message-toolbar__button--secondary:hover:not(:disabled)),
:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .page-btn:hover:not(:disabled)),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .page-btn:hover:not(:disabled)),
:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .action-btn:hover),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .action-btn:hover) {
  background: var(--action-secondary-hover);
  border-color: var(--action-secondary-border);
  color: var(--action-secondary-fg);
}

:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .grm-desktop-message-toolbar__button--primary),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .grm-desktop-message-toolbar__button--primary) {
  background: var(--color-primary);
  border-color: var(--color-primary);
  color: var(--action-primary-fg);
}

:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .grm-desktop-message-toolbar__button--primary:hover:not(:disabled)),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .grm-desktop-message-toolbar__button--primary:hover:not(:disabled)) {
  background: var(--color-primary-hover);
  border-color: var(--color-primary-hover);
}

:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .messages-container),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .messages-container) {
  border: 0;
  border-radius: 0;
  background: transparent;
}

:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .message-item),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .message-item) {
  background: var(--color-primary-soft);
}

:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .message-item:hover),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .message-item:hover) {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .message-text),
:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .message-status-label),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .message-text),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .message-status-label) {
  color: var(--text-primary);
}

:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .action-delete),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .action-delete),
:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .action-btn.action-delete:hover),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .action-btn.action-delete:hover) {
  background: var(--status-error-soft);
  border-color: var(--status-error);
  color: var(--status-error);
}

:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .pagination),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .pagination) {
  padding: var(--spacing-lg) 0 0;
  border: 0;
  border-top: 1px solid var(--border-color);
  border-radius: 0;
  background: transparent;
}

/* 响应式 */
@media (max-width: 768px) {
  .message-center-view {
    padding: 12px;
  }
  
  .grm-desktop-message-toolbar {
    padding: var(--spacing-sm);
  }
  
  .grm-desktop-message-toolbar__actions {
    width: 100%;
    justify-content: flex-start;
  }

  .grm-desktop-message-toolbar :deep(.app-page-header__actions) {
    flex-basis: 100%;
    width: 100%;
  }

  .grm-desktop-message-toolbar__button {
    flex: 1 1 9rem;
  }
  
  .message-list {
    padding: 12px;
    gap: 12px;
  }

  .message-item {
    padding: 12px;
  }

  .message-header {
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }
  
  .message-time {
    margin: 0;
  }

  .message-actions {
    justify-content: flex-start;
  }
}

@media (prefers-reduced-motion: reduce) {
  .grm-desktop-message-toolbar__button {
    transition: none;
  }
}
</style>
