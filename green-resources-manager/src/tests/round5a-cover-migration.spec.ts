/**
 * Round 5A · B4 — 卡片 / 详情 / 查看器默认封面迁移测试
 *
 * - 挂载真实组件（MediaCard / ResourceCard / DetailPanel / ComicViewer / VideoSelector）；
 * - mock useThemeAssets（acquireThemeAssets / getThemePack），保证确定性主题；
 * - resolveCover / applyCoverFallback 保持真实，验证冻结索引路径与 onerror FSM；
 * - 不访问真实 SaveData / database.db，无网络 / 时间 / 随机依赖。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { hasThemeAsset } from '../utils/themeAssetIndex'
import { resolveCover } from '../utils/themeRuntime'
import MediaCard from '../components/MediaCard.vue'
import ResourceCard from '../components/home/ResourceCard.vue'
import DetailPanel from '../components/DetailPanel.vue'
import ComicViewer from '../components/ComicViewer.vue'
import VideoSelector from '../pages/video/VideoSelector.vue'
import { VideoFolder } from '../configs/resources/videoFolder.ts'
import { Game } from '../configs/resources/game.ts'

const fake = vi.hoisted(() => {
  const state = {
    theme: 'a',
    acquireCalls: 0,
    disposers: [] as Array<ReturnType<typeof vi.fn>>,
  }
  return { state }
})

vi.mock('../composables/themeAssets/useThemeAssets', async () => {
  const { reactive } = await import('vue')
  fake.state = reactive(fake.state)
  return {
    acquireThemeAssets: vi.fn(() => {
      fake.state.acquireCalls += 1
      const d = vi.fn()
      fake.state.disposers.push(d)
      return d
    }),
    getThemePack: vi.fn(() => fake.state.theme),
    getThemePackRef: vi.fn(() => ({ get value() { return fake.state.theme } })),
    useThemePack: vi.fn(),
    useThemeCover: vi.fn(),
    useThemeEmptyState: vi.fn(),
    useThemeAppMark: vi.fn(),
    __resetThemeAssetsForTest: vi.fn(),
  }
})

const FIVE_COMPONENT_FILES = [
  'src/components/MediaCard.vue',
  'src/components/home/ResourceCard.vue',
  'src/components/DetailPanel.vue',
  'src/components/ComicViewer.vue',
  'src/pages/video/VideoSelector.vue',
]

let wrappers: VueWrapper[] = []

function track<T extends VueWrapper>(w: T): T {
  wrappers.push(w)
  return w
}

beforeEach(() => {
  fake.state.theme = 'a'
  fake.state.acquireCalls = 0
  for (const d of fake.state.disposers) d.mockClear()
  fake.state.disposers = []
  document.body.innerHTML = ''
  // 彻底隔离测试网络：mock fetch，避免任何 localhost / HTTP / 真实网络请求
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, headers: { get: () => '0' } })))
})

afterEach(() => {
  vi.unstubAllGlobals()
  for (const w of wrappers) {
    try { w.unmount() } catch { /* 已卸载 */ }
  }
  wrappers = []
  vi.clearAllMocks()
  document.body.innerHTML = ''
})

function mountMediaCard(props: Record<string, unknown> = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  return track(mount(MediaCard, {
    props: { item: { id: 'm1', name: '媒体', coverPath: '' }, type: 'novel', scale: 100, isElectronEnvironment: false, ...props },
    global: {
      plugins: [pinia],
      stubs: {
        'fun-card': { template: '<div><slot /></div>' },
        'fun-tag': true,
        'fun-progress': true,
        'fun-rating': true,
      },
    },
    attachTo: document.body,
  }))
}

function mountResourceCard(resource: Record<string, any>) {
  return track(mount(ResourceCard as any, {
    props: { resource },
    attachTo: document.body,
  }))
}

function mountDetailPanel(item: any, type = 'novel', extraProps: Record<string, any> = {}) {
  return track(mount(DetailPanel as any, {
    props: { visible: true, item, type, ...extraProps },
    global: { stubs: { 'fun-rate': true, 'fun-tag': true } },
    attachTo: document.body,
  }))
}

function mountComicViewer(props: Record<string, any> = {}) {
  return track(mount(ComicViewer, {
    props: { visible: true, pages: [], initialPageIndex: 0, ...props },
    global: {
      stubs: {
        teleport: true, // These tests inspect image fallback behavior inside the mounted wrapper.
        'fun-modal': true,
        'fun-loading': true,
        'fun-button': { template: '<button type="button"><slot /></button>' },
      },
    },
    attachTo: document.body,
  }))
}

function mountVideoSelector(videos: any[] = [], selectedVideos: Array<string | number> = [], title = '选择视频') {
  return track(mount(VideoSelector, {
    props: { videos, selectedVideos, title },
    attachTo: document.body,
  }))
}

describe('B4 封面迁移 — 源码契约（补充检查）', () => {
  it('五个组件均使用 resolveCover / applyCoverFallback / acquireThemeAssets / getThemePack', () => {
    for (const file of FIVE_COMPONENT_FILES) {
      const src = readFileSync(resolve(process.cwd(), file), 'utf8')
      expect(src, `${file} 应导入 resolveCover`).toContain('resolveCover')
      expect(src, `${file} 应导入 applyCoverFallback`).toContain('applyCoverFallback')
      expect(src, `${file} 应导入 acquireThemeAssets`).toContain('acquireThemeAssets')
      expect(src, `${file} 应导入 getThemePack`).toContain('getThemePack')
    }
  })

  it('不再把 ./default-*.png 作为实际 src 赋值（仅注释描述 FSM 终点）', () => {
    for (const file of FIVE_COMPONENT_FILES) {
      const src = readFileSync(resolve(process.cwd(), file), 'utf8')
      expect(src, `${file} 残留硬编码默认封面`).not.toMatch(/\.src\s*=\s*['"]\.\/default-/)
      expect(src, `${file} 残留硬编码默认封面`).not.toMatch(/return ['"]\.\/default-/)
    }
  })

  it('未引入任意 URL、路径穿越或 emoji 拼接资产路径', () => {
    for (const file of FIVE_COMPONENT_FILES) {
      const src = readFileSync(resolve(process.cwd(), file), 'utf8')
      expect(src).not.toMatch(/https?:\/\/[^\s'"]+covers/)
      // 只检查迁移新增代码行不引入 emoji（模板既有 ★/☆ 星标不在迁移范围）
      const migrationLines = src.split('\n').filter((line) =>
        /resolveCover|applyCoverFallback|acquireThemeAssets|getThemePack|themeCoverPath/.test(line),
      )
      for (const line of migrationLines) {
        expect(line, `${file} 迁移行含 emoji`).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
      }
    }
  })
})

describe('B4 封面迁移 — 租约与生命周期', () => {
  it('五个组件均通过 acquireThemeAssets 取得一次租约', () => {
    mountMediaCard()
    expect(fake.state.acquireCalls).toBe(1)
    mountResourceCard({ id: 'r1', type: 'game', name: '资源' })
    expect(fake.state.acquireCalls).toBe(2)
    mountDetailPanel({ resourceType: 'game', name: '详情' }, 'game')
    expect(fake.state.acquireCalls).toBe(3)
    mountComicViewer({ pages: [] })
    expect(fake.state.acquireCalls).toBe(4)
    mountVideoSelector([])
    expect(fake.state.acquireCalls).toBe(5)
  })

  it('卸载时 disposer 恰好调用一次并清空 _releaseThemeLease', () => {
    const w = mountMediaCard({ type: 'anime' })
    const disposer = fake.state.disposers[0]
    w.unmount()
    expect(disposer).toHaveBeenCalledTimes(1)
    expect((w.vm as any)._releaseThemeLease).toBeNull()
  })

  it('props / resource / type 更新不重新 acquire', async () => {
    const w = mountMediaCard({ type: 'novel' })
    await w.setProps({ type: 'video', item: { id: 'm2', name: '换', coverPath: 'file:///c.png' } })
    expect(fake.state.acquireCalls).toBe(1)

    const rc = mountResourceCard({ id: 'r1', type: 'game', name: 'R' })
    await rc.setProps({ resource: { id: 'r2', type: 'novel', name: 'R2', thumbnail: 'x.png' } })
    expect(fake.state.acquireCalls).toBe(2) // 未因 prop 更新增加
  })

  it('getter / computed 中不 acquire', () => {
    const w = mountMediaCard({ type: 'game' })
    const before = fake.state.acquireCalls
    expect(before).toBe(1)
    ;(w.vm as any).getDefaultImage()
    expect(fake.state.acquireCalls).toBe(before)

    const rc = mountResourceCard({ id: 'r1', type: 'game', name: 'R' })
    const before2 = fake.state.acquireCalls
    expect(before2).toBe(2)
    void (rc.vm as any).thumbnailUrl
    expect(fake.state.acquireCalls).toBe(before2)
  })

  it('既有 beforeUnmount 清理未被覆盖（监听器移除仍保留）', () => {
    const mediaSrc = readFileSync(resolve(process.cwd(), 'src/components/MediaCard.vue'), 'utf8')
    expect(mediaSrc).toMatch(/removeEventListener\('storage', this\.handleStorageChange\)/)
    expect(mediaSrc).toMatch(/removeEventListener\('disguise-mode-changed'/)
    const comicSrc = readFileSync(resolve(process.cwd(), 'src/components/ComicViewer.vue'), 'utf8')
    expect(comicSrc).toMatch(/removeEventListener\('keydown', this\.handleKeydown\)/)
    expect(comicSrc).toMatch(/this\.cleanup\(\)/)
  })
})

describe('B4 封面迁移 — 各组件默认封面', () => {
  it('MediaCard 无用户封面时使用当前主题封面', () => {
    const w = mountMediaCard({ type: 'novel' })
    const src = w.find('img').attributes('src')
    expect(src).toBe('themes/a/covers/novel.svg')
    expect(hasThemeAsset(src!)).toBe(true)
  })

  it('ResourceCard 删除 defaultImages 硬表，默认封面用资源真实语义类型', () => {
    const rc = mountResourceCard({ id: 'r1', type: 'novel', name: '小说' })
    expect((rc.vm as any).getDefaultImage()).toBe('themes/a/covers/novel.svg')
    const rc2 = mountResourceCard({ id: 'r2', type: 'anime', name: '番剧' })
    expect((rc2.vm as any).getDefaultImage()).toBe('themes/a/covers/anime.svg')
    expect(hasThemeAsset((rc.vm as any).getDefaultImage())).toBe(true)
  })

  it('DetailPanel 用户封面优先，空时使用主题封面', () => {
    const w = mountDetailPanel({ resourceType: 'novel', name: 'N', coverPath: 'file:///user-cover.png' }, 'novel')
    expect(w.find('img').attributes('src')).toBe('file:///user-cover.png')
    const w2 = mountDetailPanel({ resourceType: 'game', name: 'G' }, 'game')
    expect(w2.find('img').attributes('src')).toBe('themes/a/covers/game.svg')
  })

  it('ComicViewer 漫画封面使用 manga', async () => {
    const w = mountComicViewer({ pages: [] })
    expect((w.vm as any).getThemeCover()).toBe('themes/a/covers/manga.svg')
    expect((w.vm as any).getThumbnailUrl('')).toBe('themes/a/covers/manga.svg')
    await expect((w.vm as any).resolveImageAsync('')).resolves.toBe('themes/a/covers/manga.svg')
  })

  it('ComicViewer resolves Windows filenames with literal punctuation and preserves archive and data URLs', async () => {
    const w = mountComicViewer({ pages: [] })
    const viewer = w.vm as any
    const local = 'D:\\漫画\\1 #50%.png'
    const expected = 'file:///D:/%E6%BC%AB%E7%94%BB/1%20%2350%25.png'
    const archive = 'archive://D%3A%2Fsample.cbz#pages%2F1.png'
    const data = 'data:image/png;base64,AA=='

    for (const [input, url] of [[local, expected], [archive, archive], [data, data]]) {
      await expect(viewer.resolveImageAsync(input)).resolves.toBe(url)
      expect(viewer.getThumbnailUrl(input)).toBe(url)
    }
  })

  it('ComicViewer ignores delayed file sizes after navigating to another page', async () => {
    type SizeReply = { success: boolean; size?: number; stats?: { size: number } }
    const stats = new Map<string, (reply: SizeReply) => void>()
    const getFileStats = vi.fn((path: string) => new Promise<SizeReply>(resolve => stats.set(path, resolve)))
    vi.stubGlobal('electronAPI', { getFileStats })
    const pages = ['D:/fixtures/one.png', 'D:/fixtures/two.png']
    const w = mountComicViewer({ pages })
    const viewer = w.vm as any
    vi.spyOn(viewer, 'preloadImages').mockResolvedValue(undefined)
    await flushPromises()
    expect(getFileStats).toHaveBeenCalledWith(pages[0])

    await w.setProps({ initialPageIndex: 1 })
    await flushPromises()
    expect(w.find('.comic-image').attributes('src')).toBe('file:///D:/fixtures/two.png')
    expect(getFileStats).toHaveBeenCalledWith(pages[1])

    stats.get(pages[1])?.({ success: true, size: 2_048 })
    await flushPromises()
    expect(w.get('.file-size').text()).toBe('(2 KB)')
    stats.get(pages[0])?.({ success: true, stats: { size: 4_096 } })
    await flushPromises()
    expect(w.get('.file-size').text()).toBe('(2 KB)')
    expect(w.emitted('page-change')).toBeUndefined()
  })

  it('ComicViewer reports user navigation before a page resolves and waits for parent close', async () => {
    const pages = ['file:///first.png', 'file:///second.png']
    const w = mountComicViewer({ pages })
    await flushPromises()
    const viewer = w.vm as any
    let resolvePage!: (url: string) => void
    vi.spyOn(viewer, 'resolveImageAsync').mockImplementationOnce(() =>
      new Promise<string>(resolve => { resolvePage = resolve }),
    )

    const next = w.findAll('.navigation-controls button').slice(-1)[0]!
    const clicked = next.trigger('click')
    expect(w.emitted('page-change')).toEqual([[1]])
    await clicked

    await w.get('button[aria-label="关闭"]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    expect(w.get('.page-info').text()).toBe('2 / 2')

    resolvePage(pages[1])
    await flushPromises()
    expect(w.get('.comic-image').attributes('src')).toBe(pages[1])
    expect(w.get('.thumbnail-item[aria-current="page"]').attributes('aria-label')).toBe('第 2 页')
    await w.setProps({ initialPageIndex: 1 })
    expect(w.emitted('page-change')).toEqual([[1]])
    await w.setProps({ visible: false })
    expect(w.find('.comic-image').exists()).toBe(false)
    expect(viewer.preloadedImages.size).toBe(0)
  })

  it('ComicViewer leaves page input arrows alone while supporting reader keyboard shortcuts', async () => {
    const w = mountComicViewer({ pages: ['file:///first.png', 'file:///second.png'] })
    await flushPromises()
    await w.get('.page-input').trigger('keydown', { key: 'ArrowRight' })
    expect(w.emitted('page-change')).toBeUndefined()

    await w.get('.comic-viewer-content').trigger('keydown', { key: 'ArrowRight' })
    expect(w.emitted('page-change')).toEqual([[1]])
    expect(w.get('.page-input').attributes('aria-label')).toBe('跳转页码')
  })

  it('VideoSelector 视频封面使用 video', () => {
    const w = mountVideoSelector([{ id: 'v1', name: '视频1', thumbnail: '' }])
    const img = w.find('img')
    expect(img.attributes('src')).toBe('themes/a/covers/video.svg')
  })

  it('VideoSelector 线性读取选中编号，更新选中状态时复用缩略图', async () => {
    let idReads = 0
    let thumbnailReads = 0
    const selectedIds = Array.from({ length: 60 }, (_, index) => `v${index * 2}`)
    const observedIds = new Proxy(selectedIds, {
      get(target, property, receiver) {
        if (typeof property === 'string' && /^\d+$/.test(property)) idReads += 1
        return Reflect.get(target, property, receiver)
      },
    })
    const videos = Array.from({ length: 120 }, (_, index) => ({
      id: `v${index}`,
      name: `视频 ${index}`,
      get thumbnail() {
        thumbnailReads += 1
        return ''
      },
    }))

    const w = mountVideoSelector()
    await w.setProps({ videos, selectedVideos: observedIds })
    expect(idReads).toBe(selectedIds.length)
    expect(thumbnailReads).toBe(videos.length)
    const images = w.findAll('img')
    expect(images).toHaveLength(videos.length)
    expect(images.every(img => img.attributes('loading') === 'lazy')).toBe(true)

    await w.setProps({ selectedVideos: ['v1'] })
    expect(thumbnailReads).toBe(videos.length)
    expect(w.findAll('[aria-pressed="true"]').map(button => button.text())).toEqual(['视频 1'])
    expect(w.findAll('img').every((img, index) => img.element === images[index].element)).toBe(true)
  })

  it('VideoSelector 保留来序、编号类型和多选操作', async () => {
    const videos = [
      { id: 9, name: '末场', series: '系列', duration: 2 },
      { id: '9', name: '序章', thumbnail: '' },
      { id: '7', name: '中场', thumbnail: '' },
    ]
    const initialIds = ['9', 'external', '9']
    const w = mountVideoSelector(videos, initialIds, '加入合辑')
    const buttons = w.findAll<HTMLButtonElement>('button.video-item')

    expect(w.get('h4').text()).toBe('加入合辑')
    expect(buttons.map(button => button.get('.video-title').text())).toEqual(['末场', '序章', '中场'])
    expect(buttons.map(button => button.attributes('aria-pressed'))).toEqual(['false', 'true', 'false'])
    expect(buttons.every(button => button.element.type === 'button')).toBe(true)
    expect(buttons[0].get('.video-series').text()).toBe('系列')
    expect(buttons[0].get('.video-duration').text()).toBe('02:00')

    await buttons[1].trigger('click')
    await buttons[0].trigger('click')
    await w.get('.btn-clear').trigger('click')
    expect(w.emitted('update:selectedVideos')).toEqual([
      [['external', '9']],
      [['9', 'external', '9', 9]],
      [[]],
    ])
    expect(initialIds).toEqual(['9', 'external', '9'])
  })

  it('Anime 真实 resourceType 解析到 themes/{a|b|d}/covers/anime.svg，不依赖 constructor.name', () => {
    const anime = VideoFolder.fromJSON({ id: 'a1', name: '番剧', resourceType: 'animation' })
    expect((anime.constructor as any).name).toBe('VideoFolder') // 类名非 Anime
    const raw = anime.resourceType?.value ?? anime.resourceType
    expect(raw).toBe('animation')
    // resolver 只读 resourceType，不依赖 constructor.name
    expect(resolveCover(raw, { themeId: 'a' })).toBe('themes/a/covers/anime.svg')
    expect(resolveCover(raw, { themeId: 'b' })).toBe('themes/b/covers/anime.svg')
    expect(resolveCover(raw, { themeId: 'd' })).toBe('themes/d/covers/anime.svg')

    // DetailPanel 挂载真实 Anime 实例 → getThemeCoverPath 用 item.resourceType（'animation'）→ anime
    // type 用 DetailPanel validator 内合法值（'video'）；resourceType 优先，结果仍为 anime
    const w = mountDetailPanel(anime, 'video')
    expect((w.vm as any).getThemeCoverPath()).toBe('themes/a/covers/anime.svg')

    // MediaCard type=anime → anime 封面
    const mc = mountMediaCard({ type: 'anime' })
    expect(mc.find('img').attributes('src')).toBe('themes/a/covers/anime.svg')
  })

  it('Game 真实实例默认封面为 game', () => {
    const game = Game.fromJSON({ id: 'g1', name: '游戏', resourceType: 'game', resourcePath: 'D:\\g.exe' })
    const w = mountDetailPanel(game, 'game')
    expect((w.vm as any).getThemeCoverPath()).toBe('themes/a/covers/game.svg')
  })

  it('所有组件默认封面路径命中冻结索引', () => {
    const media = mountMediaCard({ type: 'audio' })
    expect(hasThemeAsset(media.find('img').attributes('src')!)).toBe(true)
    const rc = mountResourceCard({ id: 'r1', type: 'website', name: '网站' })
    expect(hasThemeAsset(rc.find('img').attributes('src')!)).toBe(true)
    const dp = mountDetailPanel({ resourceType: 'novel', name: 'N' }, 'novel')
    expect(hasThemeAsset(dp.find('img').attributes('src')!)).toBe(true)
    const comic = mountComicViewer({ pages: [] })
    expect(hasThemeAsset((comic.vm as any).getThemeCover())).toBe(true)
    const vs = mountVideoSelector([{ id: 'v1', name: 'v', thumbnail: '' }])
    expect(hasThemeAsset(vs.find('img').attributes('src')!)).toBe(true)
  })
})

describe('B4 封面迁移 — 主题切换与用户封面优先', () => {
  it('同一组件实例从 A→B→D 切换时默认封面即时更新', async () => {
    const media = mountMediaCard({ type: 'novel' })
    expect(media.find('img').attributes('src')).toBe('themes/a/covers/novel.svg')
    fake.state.theme = 'b'
    await media.vm.$forceUpdate()
    await nextTick()
    expect(media.find('img').attributes('src')).toBe('themes/b/covers/novel.svg')
    fake.state.theme = 'd'
    await media.vm.$forceUpdate()
    await nextTick()
    expect(media.find('img').attributes('src')).toBe('themes/d/covers/novel.svg')

    const vs = mountVideoSelector([{ id: 'v1', name: 'v', thumbnail: '' }])
    fake.state.theme = 'b'
    await vs.vm.$forceUpdate()
    await nextTick()
    expect(vs.find('img').attributes('src')).toBe('themes/b/covers/video.svg')
  })

  it('用户封面存在时主题切换不得覆盖用户封面', async () => {
    const w = mountMediaCard({ type: 'novel', item: { id: 'm1', name: '媒体', coverPath: 'file:///user-cover.png' } })
    expect(w.find('img').attributes('src')).toBe('file:///user-cover.png')
    fake.state.theme = 'b'
    await w.vm.$forceUpdate()
    await nextTick()
    expect(w.find('img').attributes('src')).toBe('file:///user-cover.png')

    const dp = mountDetailPanel(
      { resourceType: 'novel', name: 'N', coverPath: { value: 'file:///dp-cover.png' } },
      'novel',
    )
    expect(dp.find('img').attributes('src')).toBe('file:///dp-cover.png')
    fake.state.theme = 'd'
    await dp.vm.$forceUpdate()
    await nextTick()
    expect(dp.find('img').attributes('src')).toBe('file:///dp-cover.png')
  })
})

describe('B4 封面迁移 — onerror 有限回退状态机', () => {
  it('用户封面加载失败后依次：当前主题封面 → ./cover-placeholder.svg → 隐藏终止', async () => {
    const w = mountMediaCard({ type: 'novel', item: { id: 'm1', name: '媒体', coverPath: 'file:///bad-cover.png' } })
    const img = w.find('img')
    expect(img.attributes('src')).toBe('file:///bad-cover.png')

    await img.trigger('error')
    expect(img.attributes('src')).toBe('themes/a/covers/novel.svg')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('1')

    await img.trigger('error')
    expect(img.attributes('src')).toBe('./cover-placeholder.svg')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('2')

    await img.trigger('error')
    expect((img.element as HTMLImageElement).style.display).toBe('none')
    expect((img.element as HTMLImageElement).onerror).toBeNull()
    expect((img.element as HTMLImageElement).getAttribute('src')).toBeNull()
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('end')

    // 终态后不再修改 src
    await img.trigger('error')
    expect((img.element as HTMLImageElement).getAttribute('src')).toBeNull()
  })

  it('同一个失败 URL 不重复写入（当前 src 与主题候选相同时跳过）', async () => {
    // 用户封面恰等于主题封面 → 跳过主题候选，直接落到 legacy
    const w = mountMediaCard({
      type: 'novel',
      item: { id: 'm1', name: '媒体', coverPath: 'themes/a/covers/novel.svg' },
    })
    const img = w.find('img')
    await img.trigger('error')
    expect(img.attributes('src')).toBe('./cover-placeholder.svg')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('2')
  })

  it('每个 img 元素状态独立', async () => {
    const w = mountVideoSelector([
      { id: 'v1', name: 'v1', thumbnail: 'bad1.png' },
      { id: 'v2', name: 'v2', thumbnail: 'bad2.png' },
    ])
    const imgs = w.findAll('img')
    expect(imgs).toHaveLength(2)
    expect(imgs[0].attributes('src')).toBe('file:///bad1.png')
    expect(imgs[1].attributes('src')).toBe('file:///bad2.png')
    await imgs[0].trigger('error')
    expect(imgs[0].attributes('src')).toBe('themes/a/covers/video.svg')
    expect((imgs[0].element as HTMLImageElement).dataset.coverFallbackStep).toBe('1')
    // 第二个元素不受影响
    expect(imgs[1].attributes('src')).toBe('file:///bad2.png')
    expect((imgs[1].element as HTMLImageElement).dataset.coverFallbackStep).toBeUndefined()
  })

  it('失败回退不写回 resource / model / database', async () => {
    const resource = { id: 'v1', name: 'v1', thumbnail: 'bad.png' }
    const w = mountVideoSelector([resource])
    const img = w.find('img')
    await img.trigger('error')
    await img.trigger('error')
    await img.trigger('error')
    expect(resource.thumbnail).toBe('bad.png')
    expect((w.vm as any).videos[0].thumbnail).toBe('bad.png')
  })
})

describe('B4 封面迁移 — 图片元素复用 FSM 终态清理', () => {
  it('MediaCard 失败到终态后 setProps 切换 item/type，新 img 干净且重新走 FSM', async () => {
    const w = mountMediaCard({ type: 'novel', item: { id: 'm1', name: '媒体', coverPath: 'file:///bad1.png' } })
    let img = w.find('img')
    await img.trigger('error') // 用户封面 → 主题封面
    await img.trigger('error') // 主题封面 → legacy
    await img.trigger('error') // 终态
    expect((img.element as HTMLImageElement).style.display).toBe('none')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('end')

    await w.setProps({ item: { id: 'm2', name: '新媒体', coverPath: 'file:///new-cover.png' }, type: 'game' })
    await nextTick()
    img = w.find('img')
    expect(img.attributes('src')).toBe('file:///new-cover.png')
    expect((img.element as HTMLImageElement).style.display).not.toBe('none')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBeUndefined()

    // 新封面失败 → 重新从主题封面开始（step 1），而非直接 no-op 或跳 legacy
    await img.trigger('error')
    expect(img.attributes('src')).toBe('themes/a/covers/game.svg')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('1')
  })

  it('ResourceCard 同实例切换 resource 后不保留 hidden / end', async () => {
    const rc = mountResourceCard({ id: 'r1', type: 'game', name: 'R', thumbnail: 'bad.png' })
    let img = rc.find('img')
    await img.trigger('error')
    await img.trigger('error')
    await img.trigger('error')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('end')
    expect((img.element as HTMLImageElement).style.display).toBe('none')

    await rc.setProps({ resource: { id: 'r2', type: 'novel', name: 'R2', thumbnail: 'new.png' } })
    await nextTick()
    img = rc.find('img')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBeUndefined()
    expect((img.element as HTMLImageElement).style.display).not.toBe('none')
    expect(img.attributes('src')).toContain('new.png')
  })

  it('DetailPanel 切换 item / coverPath / resourceType 后重新显示', async () => {
    const w = mountDetailPanel({ id: 'd1', resourceType: 'novel', name: 'N', coverPath: 'file:///bad.png' }, 'novel')
    let img = w.find('img')
    await img.trigger('error')
    await img.trigger('error')
    await img.trigger('error')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('end')

    await w.setProps({ item: { id: 'd2', resourceType: 'game', name: 'G', coverPath: 'file:///new.png' } })
    await nextTick()
    img = w.find('img')
    expect(img.attributes('src')).toBe('file:///new.png')
    expect((img.element as HTMLImageElement).style.display).not.toBe('none')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBeUndefined()
  })

  it('ComicViewer 正文页终态后切到另一页，不能继续隐藏', async () => {
    const w = mountComicViewer({ pages: ['page1.png', 'page2.png'] })
    ;(w.vm as any).currentPageIndex = 0
    ;(w.vm as any).currentPageImage = 'file:///page1.png'
    await nextTick()
    let mainImg = w.find('.comic-image')
    expect(mainImg.exists()).toBe(true)
    await mainImg.trigger('error')
    await mainImg.trigger('error')
    await mainImg.trigger('error')
    expect((mainImg.element as HTMLImageElement).dataset.coverFallbackStep).toBe('end')
    expect((mainImg.element as HTMLImageElement).style.display).toBe('none')

    ;(w.vm as any).currentPageIndex = 1
    ;(w.vm as any).currentPageImage = 'file:///page2.png'
    await nextTick()
    mainImg = w.find('.comic-image')
    expect((mainImg.element as HTMLImageElement).dataset.coverFallbackStep).toBeUndefined()
    expect((mainImg.element as HTMLImageElement).style.display).not.toBe('none')
    expect(mainImg.attributes('src')).toBe('file:///page2.png')
    // 第 2 页失败 → 从主题漫画封面重新开始
    await mainImg.trigger('error')
    expect(mainImg.attributes('src')).toBe('themes/a/covers/manga.svg')
    expect((mainImg.element as HTMLImageElement).dataset.coverFallbackStep).toBe('1')
  })

  it('ComicViewer 缩略图终态后来源变化不继承旧终态', async () => {
    const w = mountComicViewer({ pages: ['bad1.png', 'bad2.png'] })
    let thumbs = w.findAll('.thumbnail-image')
    expect(thumbs).toHaveLength(2)
    await thumbs[0].trigger('error')
    await thumbs[0].trigger('error')
    await thumbs[0].trigger('error')
    expect((thumbs[0].element as HTMLImageElement).dataset.coverFallbackStep).toBe('end')
    expect((thumbs[1].element as HTMLImageElement).dataset.coverFallbackStep).toBeUndefined()

    await w.setProps({ pages: ['new1.png', 'bad2.png'] })
    await nextTick()
    thumbs = w.findAll('.thumbnail-image')
    expect((thumbs[0].element as HTMLImageElement).dataset.coverFallbackStep).toBeUndefined()
    expect((thumbs[0].element as HTMLImageElement).style.display).not.toBe('none')
    expect(thumbs[0].attributes('src')).toContain('new1')
  })

  it('VideoSelector 同 id 的 thumbnail 更新后不能继承旧终态', async () => {
    const w = mountVideoSelector([{ id: 'v1', name: 'v1', thumbnail: 'bad1.png' }])
    let img = w.find('img')
    await img.trigger('error')
    await img.trigger('error')
    await img.trigger('error')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('end')

    await w.setProps({ videos: [{ id: 'v1', name: 'v1', thumbnail: 'new1.png' }] })
    await nextTick()
    img = w.find('img')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBeUndefined()
    expect((img.element as HTMLImageElement).style.display).not.toBe('none')
    expect(img.attributes('src')).toBe('file:///new1.png')
    // 新封面失败 → 重新从主题封面开始
    await img.trigger('error')
    expect(img.attributes('src')).toBe('themes/a/covers/video.svg')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('1')
  })

  it('主题切换仍实时更新（key 含主题包 → 重建 img 后 src 为新主题封面）', async () => {
    const media = mountMediaCard({ type: 'novel' })
    expect(media.find('img').attributes('src')).toBe('themes/a/covers/novel.svg')
    fake.state.theme = 'b'
    await media.vm.$forceUpdate()
    await nextTick()
    expect(media.find('img').attributes('src')).toBe('themes/b/covers/novel.svg')
    fake.state.theme = 'd'
    await media.vm.$forceUpdate()
    await nextTick()
    expect(media.find('img').attributes('src')).toBe('themes/d/covers/novel.svg')
  })

  it('网络隔离：fetch 为 mock 函数，ComicViewer getFileSize 不产生真实网络请求', async () => {
    expect(vi.isMockFunction(fetch)).toBe(true)
    const w = mountComicViewer({ pages: ['page1.png'] })
    const size = await (w.vm as any).getFileSize('page1.png')
    expect(size).toBe(0) // Local paths do not cause browser metadata requests.
    expect(vi.isMockFunction(fetch)).toBe(true)
  })

  it('MediaCard 主题 A→B 切换后 FSM 终态清理，用户封面仍优先', async () => {
    const w = mountMediaCard({ type: 'novel', item: { id: 'm1', name: '媒体', coverPath: 'file:///user.png' } })
    let img = w.find('img')
    await img.trigger('error')
    await img.trigger('error')
    await img.trigger('error')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('end')
    expect((img.element as HTMLImageElement).style.display).toBe('none')

    fake.state.theme = 'b'
    await w.vm.$forceUpdate()
    await nextTick()
    img = w.find('img')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBeUndefined()
    expect((img.element as HTMLImageElement).style.display).not.toBe('none')
    expect(img.attributes('src')).toBe('file:///user.png')
    // 新用户封面失败 → 从 B 主题封面开始
    await img.trigger('error')
    expect(img.attributes('src')).toBe('themes/b/covers/novel.svg')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('1')
  })

  it('MediaCard 主题 A→B 切换后无用户封面时新 img 使用 B 主题封面', async () => {
    const w = mountMediaCard({ type: 'novel' })
    let img = w.find('img')
    expect(img.attributes('src')).toBe('themes/a/covers/novel.svg')
    await img.trigger('error')
    await img.trigger('error')
    await img.trigger('error')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('end')
    expect((img.element as HTMLImageElement).style.display).toBe('none')

    fake.state.theme = 'b'
    await w.vm.$forceUpdate()
    await nextTick()
    img = w.find('img')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBeUndefined()
    expect((img.element as HTMLImageElement).style.display).not.toBe('none')
    expect(img.attributes('src')).toBe('themes/b/covers/novel.svg')
  })

  it('ResourceCard 主题 A→B 切换后 FSM 终态清理，用户缩略图仍优先', async () => {
    const rc = mountResourceCard({ id: 'r1', type: 'game', name: 'R', thumbnail: 'bad.png' })
    let img = rc.find('img')
    await img.trigger('error')
    await img.trigger('error')
    await img.trigger('error')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('end')
    expect((img.element as HTMLImageElement).style.display).toBe('none')

    fake.state.theme = 'b'
    await rc.vm.$forceUpdate()
    await nextTick()
    img = rc.find('img')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBeUndefined()
    expect((img.element as HTMLImageElement).style.display).not.toBe('none')
    // 用户缩略图仍优先（imageError 不再覆盖为默认封面）
    expect(img.attributes('src')).toBe('file:///bad.png')
    // 新缩略图失败 → 从 B 主题封面开始
    await img.trigger('error')
    expect(img.attributes('src')).toBe('themes/b/covers/game.svg')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('1')
  })

  it('DetailPanel 主题 A→B 切换后 FSM 终态清理，用户封面仍优先', async () => {
    const w = mountDetailPanel({ id: 'd1', resourceType: 'novel', name: 'N', coverPath: 'file:///user.png' }, 'novel')
    let img = w.find('img')
    await img.trigger('error')
    await img.trigger('error')
    await img.trigger('error')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('end')

    fake.state.theme = 'b'
    await w.vm.$forceUpdate()
    await nextTick()
    img = w.find('img')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBeUndefined()
    expect((img.element as HTMLImageElement).style.display).not.toBe('none')
    expect(img.attributes('src')).toBe('file:///user.png')
    // 新封面失败 → 从 B 主题封面开始
    await img.trigger('error')
    expect(img.attributes('src')).toBe('themes/b/covers/novel.svg')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('1')
  })

  it('ComicViewer 主题 A→B 切换后正文页 FSM 终态清理，再次失败从 B 主题漫画封面开始', async () => {
    const w = mountComicViewer({ pages: ['page1.png'] })
    ;(w.vm as any).currentPageIndex = 0
    ;(w.vm as any).currentPageImage = 'file:///page1.png'
    await nextTick()
    let mainImg = w.find('.comic-image')
    await mainImg.trigger('error')
    await mainImg.trigger('error')
    await mainImg.trigger('error')
    expect((mainImg.element as HTMLImageElement).dataset.coverFallbackStep).toBe('end')
    expect((mainImg.element as HTMLImageElement).style.display).toBe('none')

    fake.state.theme = 'b'
    await w.vm.$forceUpdate()
    await nextTick()
    mainImg = w.find('.comic-image')
    expect((mainImg.element as HTMLImageElement).dataset.coverFallbackStep).toBeUndefined()
    expect((mainImg.element as HTMLImageElement).style.display).not.toBe('none')
    expect(mainImg.attributes('src')).toBe('file:///page1.png')
    await mainImg.trigger('error')
    expect(mainImg.attributes('src')).toBe('themes/b/covers/manga.svg')
    expect((mainImg.element as HTMLImageElement).dataset.coverFallbackStep).toBe('1')
  })

  it('VideoSelector 主题 A→B 切换后 FSM 终态清理，用户封面仍优先', async () => {
    const w = mountVideoSelector([{ id: 'v1', name: 'v1', thumbnail: 'user.png' }])
    let img = w.find('img')
    await img.trigger('error')
    await img.trigger('error')
    await img.trigger('error')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('end')

    fake.state.theme = 'b'
    await w.vm.$forceUpdate()
    await nextTick()
    img = w.find('img')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBeUndefined()
    expect((img.element as HTMLImageElement).style.display).not.toBe('none')
    expect(img.attributes('src')).toBe('file:///user.png')
    // 新封面失败 → 从 B 主题视频封面开始
    await img.trigger('error')
    expect(img.attributes('src')).toBe('themes/b/covers/video.svg')
    expect((img.element as HTMLImageElement).dataset.coverFallbackStep).toBe('1')
  })

  it('五个组件卸载时 disposer 恰好调用一次', () => {
    const media = mountMediaCard({ type: 'novel' })
    const dMedia = fake.state.disposers[0]
    media.unmount()
    expect(dMedia).toHaveBeenCalledTimes(1)
    expect((media.vm as any)._releaseThemeLease).toBeNull()

    const rc = mountResourceCard({ id: 'r1', type: 'game', name: 'R' })
    const dRc = fake.state.disposers[1]
    rc.unmount()
    expect(dRc).toHaveBeenCalledTimes(1)
    expect((rc.vm as any)._releaseThemeLease).toBeNull()

    const dp = mountDetailPanel({ resourceType: 'novel', name: 'N' }, 'novel')
    const dDp = fake.state.disposers[2]
    dp.unmount()
    expect(dDp).toHaveBeenCalledTimes(1)
    // DetailPanel owns its lease in setup; verify acquisition/release, not its storage field.
    expect(fake.state.acquireCalls).toBe(3)

    const comic = mountComicViewer({ pages: [] })
    const dComic = fake.state.disposers[3]
    comic.unmount()
    expect(dComic).toHaveBeenCalledTimes(1)
    expect((comic.vm as any)._releaseThemeLease).toBeNull()

    const vs = mountVideoSelector([])
    const dVs = fake.state.disposers[4]
    vs.unmount()
    expect(dVs).toHaveBeenCalledTimes(1)
    expect((vs.vm as any)._releaseThemeLease).toBeNull()
  })
})
