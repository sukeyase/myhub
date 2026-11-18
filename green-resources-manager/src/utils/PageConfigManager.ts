import type { PageConfig, ResourceType } from '../types/page'
import { pageConfigLoader, type PageConfigMeta } from '../configs/pages/PageConfigLoader'

function toPage({ config, order, isHidden, isDefault }: PageConfigMeta, loadedAt: number): PageConfig {
  return {
    id: config.id,
    name: config.name,
    icon: config.icon,
    type: (config.resourceTypes?.[0] ?? 'Other') as ResourceType,
    description: config.description || '',
    isDefault: isDefault !== false,
    isHidden: isHidden || false,
    order,
    createdAt: loadedAt,
    updatedAt: loadedAt,
  }
}

export class PageConfigManager {
  private projection?: Promise<PageConfig[]>
  private orderQueue = Promise.resolve(true)

  private pages(): Promise<PageConfig[]> {
    if (!this.projection) {
      const loadedAt = Date.now()
      const pending = pageConfigLoader.ready().then(() => pageConfigLoader.getAllPageConfigs()
        .map(meta => toPage(meta, loadedAt))
        .sort((left, right) => left.order - right.order))

      this.projection = pending
      void pending.catch(() => {
        if (this.projection === pending) this.projection = undefined
      })
    }
    return this.projection
  }

  async init(): Promise<void> {
    await this.pages()
  }

  async getPages(): Promise<PageConfig[]> {
    return (await this.pages()).slice()
  }

  async getVisiblePages(): Promise<PageConfig[]> {
    return (await this.pages()).filter(page => !page.isHidden)
  }

  async getPage(id: string): Promise<PageConfig | undefined> {
    return (await this.pages()).find(page => page.id === id)
  }

  getPageConfig(id: string) {
    return pageConfigLoader.getPageConfig(id)
  }

  reload(): void {
    void this.reloadAsync().catch(error => {
      console.error('[PageConfigManager] Failed to refresh page configuration:', error)
    })
  }

  async reloadAsync(): Promise<void> {
    this.projection = undefined
    await this.init()
  }

  hasPage(id: string): boolean {
    return pageConfigLoader.hasPage(id)
  }

  async getDefaultPages(): Promise<PageConfig[]> {
    return (await this.pages()).filter(page => page.isDefault)
  }

  async getStats() {
    const pages = await this.pages()
    const total = pages.length
    const visible = pages.filter(page => !page.isHidden).length
    const defaults = pages.filter(page => page.isDefault).length
    return { total, visible, hidden: total - visible, default: defaults, custom: total - defaults }
  }

  async savePageOrder(pages: PageConfig[]): Promise<boolean> {
    const order = pages.map(page => page.id)
    const hidden = pages.filter(page => page.isHidden).map(page => page.id)

    // Capture each change before queueing. The loader updates shared JSON and
    // re-reads the files before it acknowledges a write.
    const operation = this.orderQueue.then(async () => {
      try {
        await pageConfigLoader.ready()
        const saved = await pageConfigLoader.savePageOrder(order, hidden)
        if (saved) await this.reloadAsync()
        return saved
      } catch (error) {
        console.error('[PageConfigManager] Failed to save page order:', error)
        return false
      }
    })
    this.orderQueue = operation
    return operation
  }
}

export const pageConfigManager = new PageConfigManager()
export default pageConfigManager
