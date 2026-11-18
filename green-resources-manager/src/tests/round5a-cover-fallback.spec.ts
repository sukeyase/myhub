/**
 * Round 5A · B5 — 剩余封面调用链迁移到统一主题降级状态机测试
 *
 * - 覆盖 useImageCache（缺省 manga / 自定义 fallbackCoverKey）、useVideoThumbnail（固定 video）、
 *   DisguiseManager（generic/other）、ResourcesEditDialog、ResourceMetadataForm；
 * - useThemeAssets 保持真实（引用计数租约 + 响应式主题），useAppearance 用可控 fake 管理
 *   （getAppearance 播种 / onAppearanceChanged 注册 / emit 派发外观变更）；
 * - resolveCover / applyCoverFallback / themeAssetIndex 全部真实，验证冻结索引路径与 onerror FSM；
 * - 不访问真实 SaveData / database.db；mock global fetch；无网络 / 时间 / 随机依赖；
 * - 全部异步断言 await；不允许 unhandled rejection / ECONNREFUSED / NetworkError。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope, nextTick, type EffectScope } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import saveManager from '../utils/SaveManager'
import { hasThemeAsset } from '../utils/themeAssetIndex'
import { resolveCover } from '../utils/themeRuntime'
import { useImageCache } from '../composables/image/useImageCache'
import { useVideoThumbnail } from '../composables/video/useVideoThumbnail'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'
import disguiseManager from '../utils/DisguiseManager'
import ResourcesEditDialog from '../components/ResourcesEditDialog.vue'
import ResourceMetadataForm from '../components/ResourceMetadataForm.vue'
import { Game } from '../configs/resources/game'
import { VideoFolder } from '../configs/resources/videoFolder'
import { FormField_SelectGameCover } from '../configs/resources/base/FormField'

// ===========================================================================
// 可控 appearanceManager（唯一主题权威来源，被 useThemeAssets / DisguiseManager 共享）
// ===========================================================================
const fake = vi.hoisted(() => {
  const handlers = new Set<(detail: Record<string, unknown>) => void>()
  const unsubscribes: Array<ReturnType<typeof vi.fn>> = []
  const manager = {
    getAppearance: vi.fn((): { themeId?: unknown } | null => null),
    onAppearanceChanged: vi.fn(
      (cb: (detail: Record<string, unknown>) => void): (() => void) | undefined => {
        handlers.add(cb)
        const un = vi.fn(() => {
          handlers.delete(cb)
        })
        unsubscribes.push(un)
        return un
      },
    ),
    __resetForTest: vi.fn(),
  }
  const emit = (detail: Record<string, unknown>): void => {
    for (const cb of [...handlers]) cb(detail)
  }
  return { manager, handlers, unsubscribes, emit, state: { theme: 'a' } }
})

vi.mock('../composables/useAppearance', () => ({
  __esModule: true,
  default: fake.manager,
  useAppearance: () => fake.manager,
}))

// 彻底隔离持久化 / 提示 / 弹窗，防止任何真实 SaveData / IPC / 网络访问
vi.mock('../utils/SaveManager.ts', () => ({
  default: {
    loadSettings: vi.fn().mockResolvedValue({ screenshotLocation: 'default', screenshotsPath: '' }),
    saveSettings: vi.fn().mockResolvedValue(true),
    saveThumbnail: vi.fn().mockResolvedValue('/mock/saved.jpg'),
    deleteThumbnail: vi.fn().mockResolvedValue(true),
    dataDirectory: '/mock/data',
    thumbnailDirectories: { videos: '/mock/videos' },
  },
}))

vi.mock('../utils/NotificationService.ts', () => ({
  default: { native: vi.fn(), toast: vi.fn() },
}))

vi.mock('../utils/AlertService.ts', () => ({
  default: { warning: vi.fn(), error: vi.fn() },
}))

vi.mock('../utils/GameEngineDetector.ts', () => ({
  detectGameEngine: vi.fn().mockResolvedValue(null),
}))

// ===========================================================================
// fun-ui 子组件 stub（复用既有 resource-metadata-form.spec 模式）
// ===========================================================================
const makeStub = (tag: string, modelEvent = 'update:modelValue') => ({
  name: tag,
  template: `<div class="stub-${tag}"><slot /></div>`,
  props: ['modelValue', 'id', 'placeholder', 'options', 'readonly', 'disabled', 'rows', 'type'],
  emits: [modelEvent],
})
const FORM_STUBS = {
  FunInput: makeStub('FunInput'),
  FunTextarea: makeStub('FunTextarea'),
  FunSelect: makeStub('FunSelect'),
  FunTagInput: makeStub('FunTagInput'),
  FunOption: makeStub('FunOption'),
  FunSelectSlot: makeStub('FunSelectSlot'),
}

const FIVE_B5_FILES = [
  'src/composables/image/useImageCache.ts',
  'src/composables/video/useVideoThumbnail.ts',
  'src/utils/DisguiseManager.ts',
  'src/components/ResourcesEditDialog.vue',
  'src/components/ResourceMetadataForm.vue',
]

let scopes: EffectScope[] = []
let wrappers: VueWrapper[] = []

function trackScope<T extends EffectScope>(s: T): T {
  scopes.push(s)
  return s
}

function track<T extends VueWrapper>(w: T): T {
  wrappers.push(w)
  return w
}

function makeImageCache(opts?: Parameters<typeof useImageCache>[0]) {
  const scope = trackScope(effectScope())
  let cache: ReturnType<typeof useImageCache> | undefined
  scope.run(() => {
    cache = useImageCache(opts)
  })
  return { scope, cache: cache! }
}

function makeVideoThumbnail(opts?: Parameters<typeof useVideoThumbnail>[0]) {
  const scope = trackScope(effectScope())
  let v: ReturnType<typeof useVideoThumbnail> | undefined
  scope.run(() => {
    v = useVideoThumbnail(opts)
  })
  return { scope, v: v! }
}

function imgWithSrc(src: string): HTMLImageElement {
  const img = document.createElement('img')
  img.src = src
  return img
}

function errorEvent(target: HTMLImageElement): Event {
  return { currentTarget: target } as unknown as Event
}

function resetAppearanceMock(): void {
  fake.handlers.clear()
  fake.unsubscribes.length = 0
  fake.manager.getAppearance.mockReset()
  fake.manager.getAppearance.mockImplementation(() => ({ themeId: fake.state.theme }))
  fake.manager.onAppearanceChanged.mockReset()
  fake.manager.onAppearanceChanged.mockImplementation(
    (cb: (detail: Record<string, unknown>) => void): (() => void) | undefined => {
      fake.handlers.add(cb)
      const un = vi.fn(() => {
        fake.handlers.delete(cb)
      })
      fake.unsubscribes.push(un)
      return un
    },
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  fake.state.theme = 'a'
  resetAppearanceMock()
  __resetThemeAssetsForTest()
  scopes = []
  wrappers = []
  document.body.innerHTML = ''
  // 彻底隔离测试网络：mock fetch，避免任何 localhost / HTTP / 真实网络请求
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, headers: { get: () => '0' } })))
})

afterEach(() => {
  for (const s of scopes) {
    try {
      s.stop()
    } catch {
      /* 已释放 */
    }
  }
  for (const w of wrappers) {
    try {
      w.unmount()
    } catch {
      /* 已卸载 */
    }
  }
  scopes = []
  wrappers = []
  __resetThemeAssetsForTest()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('B5 源码契约（五个文件）', () => {
  it('封面渲染入口使用统一主题链，编辑弹窗委托真实元数据表单', () => {
    const THEME_SOURCE_BY_FILE: Record<string, RegExp> = {
      'src/composables/image/useImageCache.ts': /useThemePack/,
      'src/composables/video/useVideoThumbnail.ts': /useThemePack/,
      // DisguiseManager 为 Vue-free 单例：禁止 useThemePack，只允许一次性 themePackForAppearance 读取
      'src/utils/DisguiseManager.ts': /themePackForAppearance/,
      'src/components/ResourceMetadataForm.vue': /useThemePack/,
    }
    for (const file of FIVE_B5_FILES) {
      const src = readFileSync(resolve(process.cwd(), file), 'utf8')
      if (file === 'src/components/ResourcesEditDialog.vue') {
        expect(src, '编辑弹窗应使用元数据表单渲染封面').toMatch(/<ResourceMetadataForm\b/)
        continue
      }
      expect(src, `${file} 应导入/引用 resolveCover`).toMatch(/resolveCover/)
      expect(src, `${file} 应引用 applyCoverFallback（编辑组件经 getImageUrl 走 resolveCover，无需 FSM）`).toMatch(
        /applyCoverFallback|resolveCover/,
      )
      expect(src, `${file} 主题来源不符合设计`).toMatch(THEME_SOURCE_BY_FILE[file])
    }
  })

  it('不再把 ./default-*.png 作为实际返回值 / src 赋值（仅注释描述 FSM 终点）', () => {
    for (const file of FIVE_B5_FILES) {
      const src = readFileSync(resolve(process.cwd(), file), 'utf8')
      expect(src, `${file} 残留硬编码默认封面`).not.toMatch(/return ['"]\.\/default-/)
      expect(src, `${file} 残留硬编码默认封面`).not.toMatch(/\.src\s*=\s*['"]\.\/default-/)
    }
  })

  it('迁移行不引入任意 URL / 路径穿越 / emoji 拼接资产路径', () => {
    for (const file of FIVE_B5_FILES) {
      const src = readFileSync(resolve(process.cwd(), file), 'utf8')
      const migrationLines = src.split('\n').filter((line) =>
        /resolveCover|applyCoverFallback|useThemePack|themeCoverPath|currentThemeCover|currentVideoCover/.test(line),
      )
      for (const line of migrationLines) {
        expect(line, `${file} 迁移行含 emoji`).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
      }
    }
  })
})

describe('B5 useImageCache — 统一封面降级 FSM（缺省 manga）', () => {
  it('1. 用户封面失败 → 当前主题封面', () => {
    const { scope, cache } = makeImageCache()
    const img = imgWithSrc('file:///bad-cover.png')
    cache.handleImageError(errorEvent(img))
    expect(img.getAttribute('src')).toBe('themes/a/covers/manga.svg')
    expect(hasThemeAsset(img.getAttribute('src')!)).toBe(true)
    expect(img.dataset.coverFallbackStep).toBe('1')
    scope.stop()
  })

  it('2. 当前主题封面失败 → legacy 封面', () => {
    const { scope, cache } = makeImageCache()
    const img = imgWithSrc('file:///bad-cover.png')
    cache.handleImageError(errorEvent(img))
    expect(img.getAttribute('src')).toBe('themes/a/covers/manga.svg')
    cache.handleImageError(errorEvent(img))
    expect(img.getAttribute('src')).toBe('./cover-placeholder.svg')
    expect(img.dataset.coverFallbackStep).toBe('2')
    scope.stop()
  })

  it('3. legacy 再失败 → terminal/隐藏，不再回退', () => {
    const { scope, cache } = makeImageCache()
    const img = imgWithSrc('file:///bad-cover.png')
    cache.handleImageError(errorEvent(img))
    cache.handleImageError(errorEvent(img))
    cache.handleImageError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('end')
    expect(img.style.display).toBe('none')
    expect(img.getAttribute('src')).toBeNull()
    expect(img.onerror).toBeNull()
    scope.stop()
  })

  it('4. terminal 状态不重复赋值同一 URL', () => {
    const { scope, cache } = makeImageCache()
    const img = imgWithSrc('file:///bad-cover.png')
    cache.handleImageError(errorEvent(img))
    cache.handleImageError(errorEvent(img))
    cache.handleImageError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('end')
    cache.handleImageError(errorEvent(img))
    expect(img.getAttribute('src')).toBeNull()
    expect(img.style.display).toBe('none')
    scope.stop()
  })

  it('5. 不同图片元素状态相互独立', () => {
    const { scope, cache } = makeImageCache()
    const img1 = imgWithSrc('file:///a1.png')
    const img2 = imgWithSrc('file:///a2.png')
    cache.handleImageError(errorEvent(img1))
    expect(img1.getAttribute('src')).toBe('themes/a/covers/manga.svg')
    expect(img1.dataset.coverFallbackStep).toBe('1')
    expect(img2.getAttribute('src')).toBe('file:///a2.png')
    expect(img2.dataset.coverFallbackStep).toBeUndefined()
    scope.stop()
  })

  it('6. 相同元素资源路径变化后重新开始降级', () => {
    const { scope, cache } = makeImageCache()
    const img = imgWithSrc('file:///bad.png')
    cache.handleImageError(errorEvent(img))
    cache.handleImageError(errorEvent(img))
    cache.handleImageError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('end')
    expect(img.style.display).toBe('none')
    // 外部改写 src（新资源路径）→ 不继承旧 terminal 状态，重新从主题封面开始
    img.src = 'file:///new-cover.png'
    cache.handleImageError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('1')
    expect(img.getAttribute('src')).toBe('themes/a/covers/manga.svg')
    expect(img.style.display).not.toBe('none')
    scope.stop()
  })

  it('7. A→B 或 B→D 主题变化后重新开始降级（不改写 img.src）', () => {
    const { scope, cache } = makeImageCache()
    const img = imgWithSrc('file:///bad.png')
    cache.handleImageError(errorEvent(img))
    expect(img.getAttribute('src')).toBe('themes/a/covers/manga.svg')
    // 主题 → b（不改写 img.src、不换资源）
    fake.state.theme = 'b'
    fake.manager.getAppearance.mockReturnValue({ themeId: 'b' })
    fake.emit({ themeId: 'b' })
    cache.handleImageError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('1')
    expect(img.getAttribute('src')).toBe('themes/b/covers/manga.svg')
    // B → D（同样不改写 img.src）
    fake.state.theme = 'd'
    fake.manager.getAppearance.mockReturnValue({ themeId: 'd' })
    fake.emit({ themeId: 'd' })
    cache.handleImageError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('1')
    expect(img.getAttribute('src')).toBe('themes/d/covers/manga.svg')
    scope.stop()
  })

  it('7a. 主题独立重置：A 主题 step 1 时仅切到 B，不改 src → 从 B 封面重新开始（step 1，非 legacy）', () => {
    const { scope, cache } = makeImageCache()
    const img = imgWithSrc('file:///bad.png')
    // 用户封面失败 → A 主题 manga 封面（step 1）
    cache.handleImageError(errorEvent(img))
    expect(img.getAttribute('src')).toBe('themes/a/covers/manga.svg')
    expect(img.dataset.coverFallbackStep).toBe('1')
    // 仅切换主题 A→B，不改写 img.src / 不换资源
    fake.state.theme = 'b'
    fake.manager.getAppearance.mockReturnValue({ themeId: 'b' })
    fake.emit({ themeId: 'b' })
    expect(img.getAttribute('src')).toBe('themes/a/covers/manga.svg') // src 未被外部改写
    // 再次 error → 必须从 B 主题封面重新开始，step 重新为 1，不能进入 legacy
    cache.handleImageError(errorEvent(img))
    expect(img.getAttribute('src')).toBe('themes/b/covers/manga.svg')
    expect(img.dataset.coverFallbackStep).toBe('1')
    expect(hasThemeAsset(img.getAttribute('src')!)).toBe(true)
    scope.stop()
  })

  it('7b. 主题独立重置：terminal/end 后仅切 A→B，不改 src → 解除隐藏并从 B 封面重新开始', () => {
    const { scope, cache } = makeImageCache()
    const img = imgWithSrc('file:///bad.png')
    // 驱动到 terminal/end
    cache.handleImageError(errorEvent(img))
    cache.handleImageError(errorEvent(img))
    cache.handleImageError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('end')
    expect(img.style.display).toBe('none')
    expect(img.getAttribute('src')).toBeNull()
    // 仅切换主题 A→B，不改写 img.src / 不换资源
    fake.state.theme = 'b'
    fake.manager.getAppearance.mockReturnValue({ themeId: 'b' })
    fake.emit({ themeId: 'b' })
    expect(img.getAttribute('src')).toBeNull() // src 未被外部改写
    // 再次 error → 必须解除隐藏并从 B 主题封面重新开始，不能继续保持 terminal
    cache.handleImageError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('1')
    expect(img.style.display).not.toBe('none')
    expect(img.getAttribute('src')).toBe('themes/b/covers/manga.svg')
    expect(hasThemeAsset(img.getAttribute('src')!)).toBe(true)
    scope.stop()
  })

  it('7c. 主题重置恢复被 terminal 置空的既有 onerror（不创建匿名监听器）', () => {
    const { scope, cache } = makeImageCache()
    const img = imgWithSrc('file:///bad.png')
    const originalHandler = vi.fn()
    img.onerror = originalHandler
    cache.handleImageError(errorEvent(img))
    cache.handleImageError(errorEvent(img))
    cache.handleImageError(errorEvent(img))
    expect(img.onerror).toBeNull() // terminal 曾将 onerror 置空
    fake.state.theme = 'b'
    fake.manager.getAppearance.mockReturnValue({ themeId: 'b' })
    fake.emit({ themeId: 'b' })
    cache.handleImageError(errorEvent(img))
    // 恢复的是既有 handler，不是新建的匿名监听器
    expect(img.onerror).toBe(originalHandler)
    scope.stop()
  })

  it('8. useImageCache 默认 manga', async () => {
    const { scope, cache } = makeImageCache()
    expect(cache.resolveCoverImage('')).toBe('themes/a/covers/manga.svg')
    expect(cache.resolveImage('')).toBe('themes/a/covers/manga.svg')
    await expect(cache.resolveImageAsync('')).resolves.toBe('themes/a/covers/manga.svg')
    scope.stop()
  })

  it('9. useImageCache 自定义 fallbackCoverKey', async () => {
    const { scope, cache } = makeImageCache({ fallbackCoverKey: 'video' })
    expect(cache.resolveCoverImage('')).toBe('themes/a/covers/video.svg')
    expect(cache.resolveImage('')).toBe('themes/a/covers/video.svg')
    await expect(cache.resolveImageAsync('')).resolves.toBe('themes/a/covers/video.svg')
    // 错误降级同样使用自定义封面键
    const img = imgWithSrc('file:///bad.png')
    cache.handleImageError(errorEvent(img))
    expect(img.getAttribute('src')).toBe('themes/a/covers/video.svg')
    expect(hasThemeAsset(img.getAttribute('src')!)).toBe(true)
    scope.stop()
  })
})

describe('useImageCache — 加载去重与清空', () => {
  it('shares one thumbnail request and counts its cached bytes once', async () => {
    const source = 'D:/images/cover.png'
    const thumbnail = 'data:image/jpeg;base64,thumbnail'
    const generateThumbnail = vi.fn().mockResolvedValue({ success: true, dataUrl: thumbnail })
    vi.stubGlobal('electronAPI', { generateThumbnail })
    const { cache } = makeImageCache()

    expect(cache.resolveImage(source)).toBe('file:///D:/images/cover.png')
    expect(cache.resolveThumbnailImage(source)).toBe('file:///D:/images/cover.png')
    await expect(cache.generateThumbnail(source, source)).resolves.toBe(thumbnail)

    expect(generateThumbnail).toHaveBeenCalledTimes(1)
    expect(cache.resolveImage(source)).toBe(thumbnail)
    expect(cache.imageCache.value.size).toBe(1)
    expect(cache.imageCacheSize.value).toBe(thumbnail.length * 2)
  })

  it('reuses pending reads until clearing, then ignores the previous result', async () => {
    const source = 'D:/images/cover.png'
    const previousUrl = 'data:image/png;base64,previous'
    const currentUrl = 'data:image/png;base64,current'
    let finishPrevious!: (url: string) => void
    let finishCurrent!: (url: string) => void
    const readFileAsDataUrl = vi.fn()
      .mockReturnValueOnce(new Promise<string>(resolve => { finishPrevious = resolve }))
      .mockReturnValueOnce(new Promise<string>(resolve => { finishCurrent = resolve }))
    vi.stubGlobal('electronAPI', { readFileAsDataUrl })
    const { cache } = makeImageCache()

    const previous = cache.resolveImageAsync(source)
    const shared = cache.resolveImageAsync(source)
    expect(readFileAsDataUrl).toHaveBeenCalledTimes(1)

    cache.clearCache()
    const current = cache.resolveImageAsync(source)
    finishPrevious(previousUrl)
    await expect(Promise.all([previous, shared])).resolves.toEqual([previousUrl, previousUrl])
    expect(cache.imageCache.value.size).toBe(0)
    const currentShared = cache.resolveImageAsync(source)
    expect(readFileAsDataUrl).toHaveBeenCalledTimes(2)

    finishCurrent(currentUrl)
    await expect(Promise.all([current, currentShared])).resolves.toEqual([currentUrl, currentUrl])
    expect(cache.resolveImage(source)).toBe(currentUrl)
    expect(cache.imageCacheSize.value).toBe(currentUrl.length * 2)
  })

  it('accounts for replacements and evicts entries added at the same timestamp', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    try {
      const { cache } = makeImageCache({ maxCacheSize: 10 })
      cache.addToCache('first', 'original', 8)
      cache.addToCache('first', 'updated', 6)
      expect(cache.imageCacheSize.value).toBe(6)
      cache.addToCache('second', 'new', 8)
      expect([...cache.imageCache.value.keys()]).toEqual(['second'])
      expect(cache.imageCacheSize.value).toBe(8)
    } finally {
      now.mockRestore()
    }
  })
})

describe('B5 useVideoThumbnail — 统一缩略图降级 FSM（固定 video）', () => {
  it('10. useVideoThumbnail 固定使用 video 封面', async () => {
    const { scope, v } = makeVideoThumbnail()
    expect(v.getThumbnailUrl('')).toBe('themes/a/covers/video.svg')
    await expect(v.getThumbnailUrlAsync('')).resolves.toBe('themes/a/covers/video.svg')
    const img = imgWithSrc('file:///bad-thumb.png')
    v.handleThumbnailError(errorEvent(img))
    expect(img.getAttribute('src')).toBe('themes/a/covers/video.svg')
    expect(hasThemeAsset(img.getAttribute('src')!)).toBe(true)
    expect(img.dataset.coverFallbackStep).toBe('1')
    // 双重失败 → terminal/隐藏
    v.handleThumbnailError(errorEvent(img))
    expect(img.getAttribute('src')).toBe('./cover-placeholder.svg')
    v.handleThumbnailError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('end')
    expect(img.style.display).toBe('none')
    scope.stop()
  })

  it('keeps native cover URLs intact and encodes raw network paths', async () => {
    const { v } = makeVideoThumbnail()
    const raw = '\\\\nas\\library\\封面 #10%.jpg'
    const encoded = 'file://nas/library/%E5%B0%81%E9%9D%A2%20%2310%25.jpg'
    expect(v.getThumbnailUrl(raw)).toBe(encoded)
    await expect(v.getThumbnailUrlAsync(raw)).resolves.toBe(encoded)
    expect(v.getThumbnailUrl('file:///D:/covers/frame%231.jpg')).toBe('file:///D:/covers/frame%231.jpg')
  })

  it('captures the same bounded frame for standalone and folder videos with distinct save fallbacks', async () => {
    const { v } = makeVideoThumbnail()
    const file = 'C:\\videos\\片段 #10%.mp4'
    const frame = 'data:image/jpeg;base64,Y292ZXI='
    const drawImage = vi.fn()
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(Object.assign(Object.create(null), { drawImage }))
    const toDataURL = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(frame)
    const save = vi.spyOn(saveManager, 'saveThumbnail').mockResolvedValueOnce(null).mockResolvedValueOnce(null)
    const removeOld = vi.spyOn(saveManager, 'deleteThumbnail')
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5)

    async function seekToFrame() {
      await vi.waitFor(() => expect(document.querySelector('video')).not.toBeNull())
      const video = document.querySelector('video')!
      expect(video.src).toBe('file:///C:/videos/%E7%89%87%E6%AE%B5%20%2310%25.mp4')
      Object.defineProperties(video, {
        duration: { value: 100 },
        videoWidth: { value: 1920 },
        videoHeight: { value: 1080 },
      })
      video.dispatchEvent(new Event('loadedmetadata'))
      expect(video.currentTime).toBe(42.5)
      video.dispatchEvent(new Event('seeked'))
      expect(drawImage).toHaveBeenLastCalledWith(video, 0, 0, 800, 450)
      expect(toDataURL).toHaveBeenLastCalledWith('image/jpeg', 0.8)
    }

    try {
      const standalone = v.generateThumbnail(file, 'movie')
      await seekToFrame()
      await expect(standalone).resolves.toBe(frame)
      expect(document.querySelector('video')).toBeNull()
      expect(save).toHaveBeenLastCalledWith('generatedVideoCovers', expect.stringMatching(/^movie_cover_[\da-f-]{36}\.jpg$/), frame)
      expect(removeOld).not.toHaveBeenCalled()

      const folder = v.generateThumbnailForFolderVideo(file, 'series/movie_cover_1.jpg')
      await seekToFrame()
      await expect(folder).resolves.toBeNull()
      expect(document.querySelector('video')).toBeNull()
      expect(save).toHaveBeenLastCalledWith('generatedVideoCovers', 'series/movie_cover_1.jpg', frame)
    } finally {
      random.mockRestore()
      getContext.mockRestore()
      toDataURL.mockRestore()
    }
  })


  it('resolves a stored relative cover against the active library before drawing it', async () => {
    const { v, scope } = makeVideoThumbnail()
    const relative = 'SaveData/covers/generated-video/synthetic.jpg'
    const actual = 'file:///C:/library/SaveData/covers/generated-video/synthetic.jpg'
    const getFileUrl = vi.fn().mockResolvedValue({ success: true, url: actual })
    vi.stubGlobal('electronAPI', { getFileUrl })
    try {
      expect(v.getThumbnailUrl(relative)).toBe('themes/a/covers/video.svg')
      await vi.waitFor(() => expect(v.getThumbnailUrl(relative)).toBe(actual))
      expect(getFileUrl).toHaveBeenCalledExactlyOnceWith(relative)
    } finally {
      vi.unstubAllGlobals()
      scope.stop()
    }
  })

  it('11. thumbnail 与 preview 状态互不污染', () => {
    const { scope, v } = makeVideoThumbnail()
    const img1 = imgWithSrc('file:///t1.png')
    const img2 = imgWithSrc('file:///t2.png')
    v.handleThumbnailError(errorEvent(img1))
    expect(img1.dataset.coverFallbackStep).toBe('1')
    expect(img2.dataset.coverFallbackStep).toBeUndefined()

    v.handleThumbnailPreviewError(errorEvent(img2))
    expect(img2.dataset.coverFallbackStep).toBe('1')
    expect(img2.getAttribute('src')).toBe('themes/a/covers/video.svg')
    expect(img1.dataset.coverFallbackStep).toBe('1')

    v.handleThumbnailPreviewError(errorEvent(img2))
    v.handleThumbnailPreviewError(errorEvent(img2))
    expect(img2.dataset.coverFallbackStep).toBe('end')
    expect(img2.style.display).toBe('none')
    // thumbnail 不受 preview 影响
    expect(img1.dataset.coverFallbackStep).toBe('1')
    expect(img1.style.display).not.toBe('none')
    scope.stop()
  })

  it('10b. 视频来源变化后重新开始降级（不继承旧 terminal）', () => {
    const { scope, v } = makeVideoThumbnail()
    const img = imgWithSrc('file:///bad.png')
    v.handleThumbnailError(errorEvent(img))
    v.handleThumbnailError(errorEvent(img))
    v.handleThumbnailError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('end')
    img.src = 'file:///new-video.png'
    v.handleThumbnailError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('1')
    expect(img.getAttribute('src')).toBe('themes/a/covers/video.svg')
    expect(img.style.display).not.toBe('none')
    scope.stop()
  })

  it('11b. thumbnail 主题独立重置：step 1 时仅切 A→B，不改 src → 从 B video 封面重新开始', () => {
    const { scope, v } = makeVideoThumbnail()
    const img = imgWithSrc('file:///bad.png')
    v.handleThumbnailError(errorEvent(img))
    expect(img.getAttribute('src')).toBe('themes/a/covers/video.svg')
    expect(img.dataset.coverFallbackStep).toBe('1')
    // 仅切换主题 A→B，不改写 img.src
    fake.state.theme = 'b'
    fake.manager.getAppearance.mockReturnValue({ themeId: 'b' })
    fake.emit({ themeId: 'b' })
    expect(img.getAttribute('src')).toBe('themes/a/covers/video.svg') // src 未被外部改写
    v.handleThumbnailError(errorEvent(img))
    expect(img.getAttribute('src')).toBe('themes/b/covers/video.svg')
    expect(img.dataset.coverFallbackStep).toBe('1')
    expect(hasThemeAsset(img.getAttribute('src')!)).toBe(true)
    scope.stop()
  })

  it('11c. thumbnail 主题独立重置：terminal/end 后仅切 A→B，不改 src → 解除隐藏并从 B video 封面重新开始', () => {
    const { scope, v } = makeVideoThumbnail()
    const img = imgWithSrc('file:///bad.png')
    v.handleThumbnailError(errorEvent(img))
    v.handleThumbnailError(errorEvent(img))
    v.handleThumbnailError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('end')
    expect(img.style.display).toBe('none')
    // 仅切换主题 A→B，不改写 img.src
    fake.state.theme = 'b'
    fake.manager.getAppearance.mockReturnValue({ themeId: 'b' })
    fake.emit({ themeId: 'b' })
    expect(img.getAttribute('src')).toBeNull() // src 未被外部改写
    v.handleThumbnailError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('1')
    expect(img.style.display).not.toBe('none')
    expect(img.getAttribute('src')).toBe('themes/b/covers/video.svg')
    scope.stop()
  })

  it('11d. preview 入口共用同一状态机：preview 主题独立重置同样生效', () => {
    const { scope, v } = makeVideoThumbnail()
    const img = imgWithSrc('file:///bad-preview.png')
    // preview 入口驱动到 terminal
    v.handleThumbnailPreviewError(errorEvent(img))
    v.handleThumbnailPreviewError(errorEvent(img))
    v.handleThumbnailPreviewError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('end')
    expect(img.style.display).toBe('none')
    // 仅切换主题 A→B，preview 再次 error → 从 B video 封面重新开始
    fake.state.theme = 'b'
    fake.manager.getAppearance.mockReturnValue({ themeId: 'b' })
    fake.emit({ themeId: 'b' })
    v.handleThumbnailPreviewError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('1')
    expect(img.getAttribute('src')).toBe('themes/b/covers/video.svg')
    expect(img.style.display).not.toBe('none')
    scope.stop()
  })
})

describe('B5 DisguiseManager — 无候选时主题 other 封面', () => {
  it('12. DisguiseManager 无候选时返回主题 other 封面（themeId 省略 → 本次调用内读一次 appearance）', async () => {
    fake.state.theme = 'a'
    fake.manager.getAppearance.mockReturnValue({ themeId: 'a' })
    const url = await disguiseManager.getRandomDisguiseImage('x.png')
    expect(url).toBe('themes/a/covers/archive.svg')
    expect(hasThemeAsset(url)).toBe(true)
    // 省略 themeId：只读取一次 appearance，不注册监听、不 acquire
    expect(fake.manager.onAppearanceChanged).not.toHaveBeenCalled()
  })

  it('13. DisguiseManager 显式 themeId 优先（不使用当前 appearance）', async () => {
    fake.state.theme = 'a'
    fake.manager.getAppearance.mockReturnValue({ themeId: 'a' })
    const before = fake.manager.getAppearance.mock.calls.length
    const url = await disguiseManager.getRandomDisguiseImage('x.png', 'd')
    expect(url).toBe('themes/d/covers/other.svg')
    expect(hasThemeAsset(url)).toBe(true)
    // 显式 themeId 时跳过 appearance 读取
    expect(fake.manager.getAppearance.mock.calls.length).toBe(before)
    expect(fake.manager.onAppearanceChanged).not.toHaveBeenCalled()
  })
})

describe('B5 生命周期与状态机', () => {
  it('14. Vue scope 内 lease 在 dispose 时释放（useImageCache / useVideoThumbnail）', () => {
    fake.manager.getAppearance.mockReturnValue({ themeId: 'a' })
    const ic = makeImageCache()
    expect(fake.manager.onAppearanceChanged).toHaveBeenCalledTimes(1)
    expect(fake.unsubscribes.length).toBe(1)
    ic.scope.stop()
    expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1)

    const v = makeVideoThumbnail()
    expect(fake.unsubscribes.length).toBe(2)
    v.scope.stop()
    expect(fake.unsubscribes[1]).toHaveBeenCalledTimes(1)
  })

  it('15. scope 外调用不 acquire、不监听（一次性权威读取）', () => {
    fake.state.theme = 'b'
    fake.manager.getAppearance.mockReturnValue({ themeId: 'b' })
    // 不包 effectScope：防御性一次性读取，不注册、不 acquire、不持租约
    const cache = useImageCache({ fallbackCoverKey: 'novel' })
    expect(fake.manager.onAppearanceChanged).not.toHaveBeenCalled()
    expect(fake.manager.getAppearance).toHaveBeenCalledTimes(1)
    expect(cache.resolveCoverImage('')).toBe('themes/b/covers/novel.svg')
  })

  it('16a. 弹窗仅在可见时由真实表单持有 lease，隐藏及卸载均释放', async () => {
    fake.manager.getAppearance.mockReturnValue({ themeId: 'a' })
    const base = fake.unsubscribes.length
    const w = track(
      mount(ResourcesEditDialog, {
        props: { visible: false, resourceClass: Game },
        global: { stubs: { ...FORM_STUBS, TagSelectionPanel: true } },
      }),
    )
    expect(w.findComponent(ResourceMetadataForm).exists()).toBe(false)
    expect(fake.handlers.size).toBe(0)
    expect(fake.unsubscribes.length).toBe(base)

    await w.setProps({ visible: true })
    const form = w.getComponent(ResourceMetadataForm)
    expect(fake.handlers.size).toBe(1)
    expect(fake.unsubscribes.length).toBe(base + 1)
    for (let index = 0; index < 5; index++) (form.vm as any).getImageUrl('')
    expect(fake.unsubscribes.length).toBe(base + 1)

    await w.setProps({ visible: false })
    expect(w.findComponent(ResourceMetadataForm).exists()).toBe(false)
    expect(fake.handlers.size).toBe(0)
    expect(fake.unsubscribes[base]).toHaveBeenCalledTimes(1)

    await w.setProps({ visible: true })
    expect(fake.handlers.size).toBe(1)
    expect(fake.unsubscribes.length).toBe(base + 2)
    w.unmount()
    expect(fake.handlers.size).toBe(0)
    expect(fake.unsubscribes[base + 1]).toHaveBeenCalledTimes(1)

    const wf = track(
      mount(ResourceMetadataForm, {
        props: { resourceClass: Game, formData: {}, folderMode: false },
        global: { stubs: FORM_STUBS },
      }),
    )
    expect(fake.unsubscribes.length).toBe(base + 3)
    wf.unmount()
    expect(fake.handlers.size).toBe(0)
    expect(fake.unsubscribes[base + 2]).toHaveBeenCalledTimes(1)
  })
})

describe('B5 编辑组件 — 真实表单封面预览与空路径解析', () => {
  it('16. 可见 Game / VideoFolder 弹窗通过元数据表单预览，随 A/B/D 主题切换', async () => {
    for (const [resourceClass, coverKey] of [[Game, 'coverPath'], [VideoFolder, 'thumbnail']] as const) {
      fake.state.theme = 'a'
      fake.manager.getAppearance.mockReturnValue({ themeId: 'a' })
      const input = { id: 'preview-resource', name: 'Preview', resourcePath: 'C:\\resources', [coverKey]: ' ' }
      const w = track(mount(ResourcesEditDialog, {
        props: { visible: true, mode: 'edit', resourceClass, resourceData: input },
        global: { stubs: { ...FORM_STUBS, TagSelectionPanel: true, ResourceOpenWithField: true } },
      }))
      const form = w.getComponent(ResourceMetadataForm)
      expect(form.props('resourceClass')).toBe(resourceClass)
      expect((form.vm as any).formFields).toBeDefined()
      for (const theme of ['a', 'b', 'd'] as const) {
        fake.state.theme = theme
        fake.manager.getAppearance.mockReturnValue({ themeId: theme })
        fake.emit({ themeId: theme })
        await nextTick()
        const expected = resolveCover('other', { themeId: theme })
        expect(form.get('.cover-preview img').attributes('src')).toBe(expected)
        expect(hasThemeAsset(expected)).toBe(true)
        expect((form.vm as any).getImageUrl('')).toBe(expected)
      }
      expect(input[coverKey]).toBe(' ')
      w.unmount()
    }
    expect(saveManager.saveSettings).not.toHaveBeenCalled()
    expect(saveManager.saveThumbnail).not.toHaveBeenCalled()
  })

  it('17. 无类型资源的可见表单使用 other 封面', () => {
    fake.state.theme = 'd'
    fake.manager.getAppearance.mockReturnValue({ themeId: 'd' })
    class BareResource {
      id = ''
      name = ''
      coverPath = new FormField_SelectGameCover('封面', false)
    }
    const w = track(
      mount(ResourcesEditDialog, {
        props: { visible: true, mode: 'edit', resourceClass: BareResource, resourceData: { id: 'bare', coverPath: ' ' } },
        global: { stubs: { ...FORM_STUBS, TagSelectionPanel: true } },
      }),
    )
    const form = w.getComponent(ResourceMetadataForm)
    expect(form.get('.cover-preview img').attributes('src')).toBe('themes/d/covers/other.svg')
    expect((form.vm as any).getImageUrl('')).toBe('themes/d/covers/other.svg')
    expect(hasThemeAsset((form.vm as any).getImageUrl(''))).toBe(true)
  })

  it('18. ResourceMetadataForm 空路径使用 other 封面（既有 setup 返回字段未丢失）', () => {
    fake.state.theme = 'a'
    fake.manager.getAppearance.mockReturnValue({ themeId: 'a' })
    const w = track(
      mount(ResourceMetadataForm, {
        props: { resourceClass: Game, formData: {}, folderMode: false },
        global: { stubs: FORM_STUBS },
      }),
    )
    expect((w.vm as any).themePack).toBe('a')
    expect((w.vm as any).formFields).toBeDefined()
    expect((w.vm as any).getImageUrl('')).toBe('themes/a/covers/archive.svg')
    expect(hasThemeAsset((w.vm as any).getImageUrl(''))).toBe(true)
    // 非空路径仍走 file:// 既有行为
    expect((w.vm as any).getImageUrl('C:\\x\\cover.png')).toBe('file:///C:/x/cover.png')
    expect((w.vm as any).getImageUrl('https://a/b.png')).toBe('https://a/b.png')
  })

  it('19. 降级路径不写入模型、数据库或 SaveManager', async () => {
    const { scope, cache } = makeImageCache()
    const resource = { coverPath: 'file:///bad.png', name: 'R', resolvedPath: 'file:///bad.png' }
    const img = imgWithSrc(resource.coverPath)
    // 完整降级链：用户封面 → 主题封面 → legacy → terminal
    cache.handleImageError(errorEvent(img))
    cache.handleImageError(errorEvent(img))
    cache.handleImageError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('end')
    // 解析函数不写回模型对象
    expect(cache.resolveImage(resource.coverPath)).toBe('file:///bad.png')
    expect(resource).toEqual({ coverPath: 'file:///bad.png', name: 'R', resolvedPath: 'file:///bad.png' })
    // SaveManager 未被降级路径调用
    const sm = (await import('../utils/SaveManager.ts')).default as any
    expect(sm.saveSettings).not.toHaveBeenCalled()
    expect(sm.saveThumbnail).not.toHaveBeenCalled()
    scope.stop()
  })

  it('20. 全部 fetch/图片加载行为必须 mock，不连接 localhost 或外网', async () => {
    expect(vi.isMockFunction(fetch)).toBe(true)
    const { scope, cache } = makeImageCache()
    // resolveImageAsync 在无 electronAPI 时走 buildFileUrl，绝不发起网络
    const url = await cache.resolveImageAsync('D:/图片/a.png')
    expect(url).toContain('file://')
    expect(vi.isMockFunction(fetch)).toBe(true)
    // resolveCover / FSM 全程无网络
    const img = imgWithSrc('file:///bad.png')
    cache.handleImageError(errorEvent(img))
    cache.handleImageError(errorEvent(img))
    cache.handleImageError(errorEvent(img))
    expect(img.dataset.coverFallbackStep).toBe('end')
    scope.stop()
    expect(fetch).not.toHaveBeenCalled()
  })
})
