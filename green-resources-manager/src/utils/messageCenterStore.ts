export interface NotificationMessage {
  id: string
  type: 'success' | 'error' | 'warning' | 'info'
  title: string
  content: string
  timestamp: string
  read: boolean
}

const STORAGE_KEY = 'notificationMessages'
const messageTypes = new Set(['success', 'error', 'warning', 'info'])
type NewMessage = Omit<NotificationMessage, 'id' | 'timestamp' | 'read'>

function isMessage(value: unknown): value is NotificationMessage {
  if (!value || typeof value !== 'object') return false
  const row = value as Partial<NotificationMessage>
  return typeof row.id === 'string' && typeof row.type === 'string' && messageTypes.has(row.type)
    && typeof row.title === 'string' && typeof row.content === 'string'
    && typeof row.timestamp === 'string' && typeof row.read === 'boolean'
}

function readMessages(): NotificationMessage[] {
  try {
    const text = localStorage.getItem(STORAGE_KEY)
    const stored: unknown = text ? JSON.parse(text) : []
    return Array.isArray(stored) ? stored.filter(isMessage) : []
  } catch {
    return []
  }
}

function createMessageStore() {
  let messages = readMessages()
  const listeners = new Set<() => void>()

  function commit(next: NotificationMessage[]) {
    messages = next
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // The current session remains usable when persistent storage is unavailable.
    }
    for (const listener of listeners) listener()
  }

  return {
    addMessage(input: NewMessage): NotificationMessage {
      const message: NotificationMessage = {
        ...input,
        id: typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : String(Date.now()) + Math.random().toString(36).slice(2),
        timestamp: new Date().toISOString(),
        read: false,
      }
      commit([message, ...messages])
      return message
    },
    removeMessage(id: string) {
      if (messages.some(message => message.id === id)) commit(messages.filter(message => message.id !== id))
    },
    clearAllMessages() {
      commit([])
    },
    markAsRead(id: string) {
      if (!messages.some(message => message.id === id)) return
      commit(messages.map(message => message.id === id ? { ...message, read: true } : message))
    },
    markAllAsRead() {
      commit(messages.map(message => message.read ? message : { ...message, read: true }))
    },
    getMessages() {
      return messages.map(message => ({ ...message }))
    },
    getUnreadCount() {
      return messages.reduce((count, message) => count + Number(!message.read), 0)
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

export default createMessageStore()
