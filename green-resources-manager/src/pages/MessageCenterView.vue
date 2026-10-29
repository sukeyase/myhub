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
import notificationService from '../utils/NotificationService.ts'
import notificationStore from '../fun-ui/feedback/Notification/NotificationStore'
import confirmService from '../utils/ConfirmService'
import AppIcon from '../components/common/AppIcon.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import MessageFilterBar from '../components/message-center/MessageFilterBar.vue'
import i18n from '../locales'
import { resolveIconKey } from '../utils/iconRegistry'

export default {
  name: 'MessageCenterView',
  components: { AppIcon, AppPageHeader, MessageFilterBar },
  data() {
    return {
      activeTab: 'all',
      searchQuery: '',
      currentPage: 1,
      pageSize: 20,
      messageTabs: [
        { type: 'all', label: '全部', icon: 'clipboard' },
        { type: 'success', label: '成功', icon: 'check-circle' },
        { type: 'error', label: '错误', icon: 'x-circle' },
        { type: 'warning', label: '警告', icon: 'warning' },
        { type: 'info', label: '信息', icon: 'messages' }
      ],
      unsubscribe: null,
      localMessages: []
    }
  },
  computed: {
    messagePageTitle() {
      return i18n.global.t('views.messages.name')
    },
    messagePageDescription() {
      return i18n.global.t('views.messages.description')
    },
    // 使用本地消息副本
    messages() {
      return this.localMessages
    },

    // 只为展示组件提供状态数量，筛选仍由父页面负责
    messageFilterOptions() {
      return this.messageTabs.map(tab => ({
        ...tab,
        count: this.getMessagesByType(tab.type).length
      }))
    },
    
    // 根据类型筛选消息
    messagesByType() {
      return this.getMessagesByType(this.activeTab)
    },
    
    // 搜索筛选
    filteredMessages() {
      let messages = this.messagesByType
      
      if (this.searchQuery.trim()) {
        const query = this.searchQuery.toLowerCase()
        messages = messages.filter(message => 
          message.title.toLowerCase().includes(query) ||
          (message.content && message.content.toLowerCase().includes(query))
        )
      }
      
      // 按时间倒序排列
      messages.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      
      return messages
    },
    
    // 分页
    totalPages() {
      return Math.ceil(this.filteredMessages.length / this.pageSize)
    },
    
    paginatedMessages() {
      const start = (this.currentPage - 1) * this.pageSize
      const end = start + this.pageSize
      return this.filteredMessages.slice(start, end)
    }
  },
  methods: {
    resolveIconKey,
    getMessageStatus(type) {
      const status = this.messageTabs.find(tab => tab.type === type && tab.type !== 'all')
      return status || { label: '信息', icon: 'messages' }
    },
    // 根据类型获取消息
    getMessagesByType(type) {
      if (type === 'all') {
        return this.messages
      }
      return this.messages.filter(msg => msg.type === type)
    },
    
    // 获取空状态消息
    getEmptyMessage() {
      if (this.activeTab !== 'all') {
        const tab = this.messageTabs.find(t => t.type === this.activeTab)
        return `暂无${tab ? tab.label : ''}消息`
      }
      if (this.searchQuery.trim()) {
        return '没有找到匹配的消息'
      }
      return '还没有任何系统消息'
    },
    
    // 格式化时间
    formatTime(timestamp) {
      const now = Date.now()
      const msgTime = new Date(timestamp).getTime()
      const diff = now - msgTime
      
      if (diff < 60000) { // 1分钟内
        return '刚刚'
      } else if (diff < 3600000) { // 1小时内
        return `${Math.floor(diff / 60000)}分钟前`
      } else if (diff < 86400000) { // 1天内
        return `${Math.floor(diff / 3600000)}小时前`
      } else {
        const date = new Date(timestamp)
        return date.toLocaleString()
      }
    },
    
    // 删除消息
    async removeMessage(id) {
      try {
        const confirmed = await confirmService.confirm(
          '删除后，这条本地记录将从信息中心移除。',
          '删除这条通知？'
        )
        if (!confirmed) return

        console.log('=== 删除消息 ===')
        console.log('Message ID:', id)
        notificationStore.removeMessage(id)
        console.log('消息删除成功')
        console.log('=== 删除消息结束 ===')
      } catch (error) {
        console.error('删除消息失败:', error)
      }
    },

    // 标记单条通知为已读
    markMessageAsRead(id) {
      notificationStore.markAsRead(id)
    },
    
    // 清空所有消息
    async clearAllMessages() {
      try {
        const confirmed = await confirmService.confirm(
          '清空后，信息中心中的所有通知记录都将被移除。',
          '清空所有通知？'
        )
        if (!confirmed) return

        console.log('=== 清空所有消息 ===')
        notificationStore.clearAllMessages()
        console.log('消息清空成功')
        console.log('=== 清空所有消息结束 ===')
      } catch (error) {
        console.error('清空消息失败:', error)
      }
    },
    
    // 复制消息
    async copyMessage(message) {
      const text = `${message.title}\n${message.content || ''}\n时间: ${this.formatTime(message.timestamp)}`
      try {
        await navigator.clipboard.writeText(text)
        // 显示复制成功提示
        console.log('=== 复制消息 ===')
        console.log('Message:', message)
        notificationService.success('复制成功', '消息已复制到剪贴板', { silent: true })
        console.log('复制成功提示已发送')
      } catch (error) {
        console.error('复制失败:', error)
        notificationService.error('复制失败', '无法复制到剪贴板')
      }
    },
    
    // 刷新消息
    refreshMessages() {
      try {
        console.log('=== 刷新消息 ===')
        this.$forceUpdate()
        notificationService.info('刷新完成', '消息列表已更新', { silent: true })
        console.log('刷新完成提示已发送')
      } catch (error) {
        console.error('刷新消息失败:', error)
        notificationService.error('刷新失败', '无法刷新消息列表')
      }
    },
    
    // 测试通知
    async testNotifications() {
      try {
        console.log('=== 测试通知 ===')
        console.log('NotificationService:', notificationService)
        notificationService.testNotifications()
        console.log('测试通知已发送')
      } catch (error) {
        console.error('测试通知失败:', error)
      }
    }
  },
  
  // 监听搜索和分页变化
  watch: {
    searchQuery() {
      this.currentPage = 1
    },
    activeTab() {
      this.currentPage = 1
    }
  },

  mounted() {
    // 初始化本地消息
    this.localMessages = [...notificationStore.getMessages()]
    // 订阅消息变化
    this.unsubscribe = notificationStore.subscribe(() => {
      console.log('=== 收到消息更新通知 ===')
      this.localMessages = [...notificationStore.getMessages()]
      console.log('本地消息已更新:', this.localMessages)
    })
  },

  beforeUnmount() {
    if (this.unsubscribe) {
      this.unsubscribe()
      this.unsubscribe = null
    }
  }
}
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
