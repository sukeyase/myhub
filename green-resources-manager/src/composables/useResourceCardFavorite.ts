import { reactive } from 'vue'
import { toggleFavorite } from '../services/favoriteService'

export function useResourceCardFavorite() {
  const pending = reactive(new Set<string>())

  async function toggle(key: string, resource: Parameters<typeof toggleFavorite>[0]): Promise<void> {
    if (pending.has(key)) return
    pending.add(key)
    try {
      await toggleFavorite(resource)
    } catch {
      // The service owns failure feedback and only commits successful writes.
    } finally {
      pending.delete(key)
    }
  }

  return { pending, toggle }
}
