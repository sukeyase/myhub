<template>
  <section class="message-center-view" role="region" :aria-label="messagePageTitle">
    <div class="message-reading-surface" data-reading-surface="module">
      <AppPageHeader
        class="grm-desktop-message-toolbar"
        layout="page"
        :title="messagePageTitle"
        :description="messagePageDescription"
        icon="messages"
        :scene-readable="true"
      >
        <template #actions>
          <div class="grm-desktop-message-toolbar__actions" role="group" :aria-label="messageControls.toolbar">
            <AppButton
              class="message-clear"
              type="danger"
              variant="soft"
              size="sm"
              icon="trash"
              :disabled="messages.length === 0"
              @click="clearAllMessages"
            >{{ messageControls.clear }}</AppButton>
            <AppButton
              class="message-refresh"
              type="secondary"
              variant="soft"
              size="sm"
              icon="refresh"
              @click="refreshMessages"
            >{{ messageControls.refresh }}</AppButton>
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

            <div class="message-actions" role="group" :aria-label="messageControls.rowActions">
              <AppIconButton
                v-if="!message.read"
                class="action-mark-read"
                icon="check-circle"
                size="sm"
                :label="messageControls.markRead"
                @click="markMessageAsRead(message.id)"
              />
              <AppIconButton
                class="action-copy"
                icon="clipboard"
                size="sm"
                :label="messageControls.copy"
                @click="copyMessage(message)"
              />
              <AppIconButton
                class="action-delete"
                icon="trash"
                size="sm"
                danger
                :label="messageControls.delete"
                @click="removeMessage(message.id)"
              />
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
import AppButton from '../components/common/AppButton.vue'
import AppIconButton from '../components/common/AppIconButton.vue'
import AppIcon from '../components/common/AppIcon.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import MessageFilterBar from '../components/message-center/MessageFilterBar.vue'
import i18n from '../locales'
import { resolveIconKey } from '../utils/iconRegistry'

type MessageTab = {
  type: string
  label: string
  icon: string
  count: number
}

type ReadMessages = () => NotificationMessage[] | Promise<NotificationMessage[]>

const focusedActions = new WeakMap<Element, { button: HTMLButtonElement; row: Element | null; index: number }>()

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
  components: { AppButton, AppIconButton, AppIcon, AppPageHeader, MessageFilterBar },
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
    messageControls() {
      const t = (key: string) => i18n.global.t('messages.center.' + key)
      return {
        toolbar: t('toolbar'),
        clear: t('clear'),
        refresh: t('refresh'),
        rowActions: t('rowActions'),
        markRead: t('markRead'),
        copy: t('copy'),
        delete: t('delete'),
      }
    },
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
  beforeUpdate() {
    const root = this.$el as HTMLElement
    const button = root.ownerDocument.activeElement
    if (!(button instanceof HTMLButtonElement) || !root.contains(button)) return
    if (!button.matches('.message-actions button, .message-clear')) return
    const row = button.closest('.message-item')
    const index = row ? Array.from(root.querySelectorAll('.message-item')).indexOf(row) : -1
    focusedActions.set(root, { button, row, index })
  },
  updated() {
    const root = this.$el as HTMLElement
    const previous = focusedActions.get(root)
    if (!previous) return
    focusedActions.delete(root)

    const active = root.ownerDocument.activeElement
    if (active === previous.button && !previous.button.disabled && root.contains(previous.button)) return
    if (active !== previous.button && active !== root.ownerDocument.body) return

    const rows = root.querySelectorAll('.message-item')
    const row = previous.row && root.contains(previous.row)
      ? previous.row
      : rows[Math.min(previous.index, rows.length - 1)]
    const action = previous.button.matches('.action-delete') ? '.action-delete' : '.action-copy'
    const target = row?.querySelector<HTMLButtonElement>(action)
      ?? root.querySelector<HTMLButtonElement>('.message-refresh')
    target?.focus()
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
  box-sizing: border-box;
  padding-inline: var(--page-gutter-x);
  padding-block-end: var(--spacing-lg);
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg);
}

.message-reading-surface {
  display: contents;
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
  gap: var(--spacing-xs);
  max-width: 100%;
  margin-top: var(--spacing-sm);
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
  border-width: 0;
  outline: 1px solid var(--border-color);
  outline-offset: -1px;
  border-radius: var(--radius-xl);
}

:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .page-btn),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .page-btn) {
  background: var(--action-secondary-bg);
  border-color: var(--action-secondary-border);
  color: var(--action-secondary-fg);
}

:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .page-btn:hover:not(:disabled)),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .page-btn:hover:not(:disabled)) {
  background: var(--action-secondary-hover);
  border-color: var(--action-secondary-border);
  color: var(--action-secondary-fg);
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

</style>
