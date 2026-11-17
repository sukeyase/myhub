import appearanceManager from '../composables/useAppearance'
import { resolveCover, themePackForAppearance } from './themeRuntime'

const FALLBACK_DISGUISE_TEXTS = [
  '工作台资料',
  '归档笔记',
  '项目清单',
  '阅读记录',
  '资料索引',
  '本地文档',
  '参考目录',
  '待办合集',
  '分类草稿',
  '个人备忘',
] as const

type DisguiseImagesPayload = {
  success?: unknown
  imageUrls?: unknown
  texts?: unknown
}

type DisguiseBridgeWindow = Window & {
  electronAPI?: Window['electronAPI'] & {
    readDisguiseImages?: () => Promise<unknown>
  }
}

type DisguiseSnapshot = {
  images: string[]
  texts: string[]
}

type PendingTag = {
  generation: number
  promise: Promise<string>
}

class DisguiseManager {
  private disguiseImages: string[] = []
  private disguiseTexts: string[] = this.getDefaultDisguiseTexts()
  private initialized = false
  private loadGeneration = 0
  private initializePromise: Promise<boolean> | null = null
  private tagGeneration = 0
  private disguiseTags = new Map<string, string>()
  private pendingTags = new Map<string, PendingTag>()

  getDefaultDisguiseTexts(): string[] {
    return [...FALLBACK_DISGUISE_TEXTS]
  }

  initialize(forceReload = false): Promise<boolean> {
    if (!forceReload) {
      if (this.initializePromise) return this.initializePromise
      if (this.initialized) return Promise.resolve(this.disguiseImages.length > 0)
    }

    const generation = ++this.loadGeneration
    this.initialized = false
    this.disguiseImages = []
    this.disguiseTexts = this.getDefaultDisguiseTexts()

    return this.startInitialization(generation)
  }

  private startInitialization(generation: number): Promise<boolean> {
    let task: Promise<boolean>
    task = this.readSnapshot()
      .then(async (snapshot) => {
        if (generation !== this.loadGeneration) {
          return this.currentAvailabilityAfterSuperseded(task)
        }
        this.disguiseImages = snapshot.images
        this.disguiseTexts = snapshot.texts
        this.initialized = true
        return this.disguiseImages.length > 0
      })
      .catch(async () => {
        if (generation !== this.loadGeneration) {
          return this.currentAvailabilityAfterSuperseded(task)
        }
        this.disguiseImages = []
        this.disguiseTexts = this.getDefaultDisguiseTexts()
        this.initialized = true
        return false
      })
      .finally(() => {
        if (generation === this.loadGeneration && this.initializePromise === task) {
          this.initializePromise = null
        }
      })
    this.initializePromise = task
    return task
  }

  private async currentAvailabilityAfterSuperseded(task: Promise<boolean>): Promise<boolean> {
    const active = this.initializePromise
    return active && active !== task ? active : this.disguiseImages.length > 0
  }

  private async readSnapshot(): Promise<DisguiseSnapshot> {
    try {
      if (typeof window === 'undefined') return this.emptySnapshot()
      const bridge = (window as DisguiseBridgeWindow).electronAPI
      if (typeof bridge?.readDisguiseImages !== 'function') return this.emptySnapshot()

      const result = await bridge.readDisguiseImages()
      if (!result || typeof result !== 'object' || (result as DisguiseImagesPayload).success !== true) {
        return this.emptySnapshot()
      }

      const payload = result as DisguiseImagesPayload
      const images = Array.isArray(payload.imageUrls)
        ? [...payload.imageUrls] as string[]
        : []
      const texts = Array.isArray(payload.texts)
        ? payload.texts.filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
        : []

      return {
        images,
        texts: texts.length > 0 ? texts : this.getDefaultDisguiseTexts(),
      }
    } catch {
      return this.emptySnapshot()
    }
  }

  private emptySnapshot(): DisguiseSnapshot {
    return {
      images: [],
      texts: this.getDefaultDisguiseTexts(),
    }
  }

  async getRandomDisguiseImage(_originalPath = '', themeId?: string): Promise<string> {
    await this.initialize()
    if (this.disguiseImages.length > 0) {
      const index = Math.floor(Math.random() * this.disguiseImages.length)
      return this.disguiseImages[index]
    }

    const selectedThemeId = typeof themeId === 'string' && themeId.trim().length > 0
      ? themeId
      : themePackForAppearance(appearanceManager.getAppearance()?.themeId)
    return resolveCover('other', { themeId: selectedThemeId })
  }

  async getRandomDisguiseText(): Promise<string> {
    await this.initialize()
    return this.pickDisguiseText()
  }

  getDisguiseTag(tagName: string): Promise<string> {
    const cached = this.disguiseTags.get(tagName)
    if (cached !== undefined) return Promise.resolve(cached)

    const pending = this.pendingTags.get(tagName)
    if (pending?.generation === this.tagGeneration) return pending.promise

    const generation = this.tagGeneration
    let task: Promise<string>
    task = this.initialize()
      .then(() => {
        const value = this.pickDisguiseText()
        if (generation === this.tagGeneration) this.disguiseTags.set(tagName, value)
        return value
      })
      .finally(() => {
        const current = this.pendingTags.get(tagName)
        if (current?.promise === task) this.pendingTags.delete(tagName)
      })

    this.pendingTags.set(tagName, { generation, promise: task })
    return task
  }

  private pickDisguiseText(): string {
    const texts = this.disguiseTexts.length > 0 ? this.disguiseTexts : this.getDefaultDisguiseTexts()
    const index = Math.floor(Math.random() * texts.length)
    return texts[index]
  }

  clearCache(): void {
    this.tagGeneration += 1
    this.disguiseTags.clear()
    this.pendingTags.clear()
  }

  async reload(): Promise<void> {
    this.clearCache()
    await this.initialize(true)
  }

  async getDisguiseImageCount(): Promise<number> {
    await this.initialize()
    return this.disguiseImages.length
  }

  async hasDisguiseImages(): Promise<boolean> {
    await this.initialize()
    return this.disguiseImages.length > 0
  }
}

const disguiseManager = new DisguiseManager()

export default disguiseManager
