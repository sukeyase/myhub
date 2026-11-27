/**
 * 第 21 阶段 Round 2B — 页面/组件真实 mount 验证
 *
 * 验证：
 * - 主要页面（搜索/收藏/分类）真实 mount 后渲染 AppIcon，不渲染功能 Emoji
 * - 工具栏配置经 AppIcon 渲染规范键
 * - 空状态配置经 AppIcon 渲染规范键
 * - 播放器控制图标正确（播放/暂停/上一首/下一首/随机/循环/音量/静音/关闭）
 * - 未知配置图标回退 placeholder，不回显未知 Emoji
 * - 只有图标的按钮带可访问 aria-label
 * - BatchImportDialog 四语言无 missing-key warning
 */
import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createApp, nextTick, type App } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import Toolbar from '../components/Toolbar.vue'
import BaseView from '../components/BaseView.vue'
import GlobalAudioPlayer from '../components/GlobalAudioPlayer.vue'
import FunContextMenu from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import BatchImportDialog from '../components/BatchImportDialog.vue'
import MediaCard from '../components/MediaCard.vue'
import DetailPanel from '../components/DetailPanel.vue'
import type { MediaGroupData } from '../types/MediaGroup'
import { resolveIconKey } from '../utils/iconRegistry'

const EMOJI_RE =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}\u{25A0}-\u{25FF}\u{2190}-\u{21FF}]/u

function noEmoji(html: string, ctx: string): void {
  expect(EMOJI_RE.test(html), `${ctx} 渲染出 Emoji`).toBe(false)
}

describe('Round 2B — 工具栏/空状态配置经 AppIcon 渲染', () => {
  it('Toolbar 按钮图标经 AppIcon 渲染规范键（icon:<key>）', () => {
    const w = mount(Toolbar, {
      props: {
        items: [
          { type: 'button', label: '添加', action: 'showAddDialog', icon: 'icon:plus', buttonType: 'primary' },
          { type: 'search', placeholder: '搜索...' },
        ],
      },
      global: { stubs: { 'fun-button': { template: '<button class="stub-btn"><slot/></button>' } } },
    })
    const keys = w.findAll('svg.app-icon').map((s) => s.attributes('data-icon-key'))
    expect(keys).toContain('plus')
    expect(keys).toContain('search')
    noEmoji(w.html(), 'Toolbar')
    w.unmount()
  })

  it('Toolbar 未知配置图标回退 placeholder，不回显未知 Emoji', () => {
    const w = mount(Toolbar, {
      props: {
        items: [{ type: 'button', label: '未知', action: 'x', icon: '🎯' }],
      },
      global: { stubs: { 'fun-button': { template: '<button class="stub-btn"><slot/></button>' } } },
    })
    expect(resolveIconKey('🎯')).toBe('placeholder')
    const keys = w.findAll('svg.app-icon').map((s) => s.attributes('data-icon-key'))
    expect(keys).toContain('placeholder')
    expect(w.html()).not.toContain('🎯')
    noEmoji(w.html(), 'Toolbar-unknown')
    w.unmount()
  })

  it('BaseView 空状态优先显示主题插画，与 AppIcon 互斥（v-else 契约）', async () => {
    const w = mount(BaseView, {
      props: {
        items: [],
        filteredItems: [],
        emptyStateConfig: {
          emptyIcon: 'icon:game', emptyTitle: '空', emptyDescription: '', emptyButtonText: '', emptyButtonAction: null,
          noResultsIcon: 'search', noResultsTitle: '无', noResultsDescription: '', noPageDataIcon: 'file',
          noPageDataTitle: '无', noPageDataDescription: '',
        },
      },
      global: {
        stubs: {
          'fun-empty-state': { template: '<div class="stub-empty"><slot name="icon" /></div>' },
          'fun-context-menu': { template: '<div />' },
          'fun-grid': { template: '<div><slot /></div>' },
          'fun-pagination': { template: '<div />' },
          GameToolbar: { template: '<div />' },
        },
      },
    })
    await flushPromises()
    // Round 5A B6 互斥契约：有效主题插画 → 只显示插画，同一 #icon 插槽内不渲染 AppIcon。
    // AppIcon 的规范键回退（空态 icon 配置 → data-icon-key）由 round5a-empty-state.spec.ts
    // 的"解析器返回 null"回退用例覆盖。
    expect(w.find('img.base-view-empty-state-illustration').exists()).toBe(true)
    expect(w.find('.stub-empty svg.app-icon').exists()).toBe(false)
    noEmoji(w.html(), 'BaseView-empty')
    w.unmount()
  })
})

describe('Round 2B — 播放器控制图标', () => {
  it('GlobalAudioPlayer 控制按钮经 AppIcon 渲染（播放/暂停/上一首/下一首/随机/循环/音量）', () => {
    const w = mount(GlobalAudioPlayer, {
      data() {
        return {
          currentAudio: { id: 'a1', name: '测试', coverPath: '', duration: 10 },
          playlist: [{ id: 'a1', name: '测试', coverPath: '', duration: 10 }],
          isPlaying: true,
          isShuffled: false,
          repeatMode: 'all',
          isMuted: false,
          volume: 0.8,
          currentTime: 0,
        }
      },
      global: { stubs: { audio: { template: '<audio />' } } },
    })
    const keys = w.findAll('svg.app-icon').map((s) => s.attributes('data-icon-key'))
    // 播放中 → pause；上一首/下一首/随机/循环/音量/音频
    expect(keys).toContain('pause')
    expect(keys).toContain('skip-back')
    expect(keys).toContain('skip-forward')
    expect(keys).toContain('shuffle')
    expect(keys).toContain('repeat')
    expect(keys).toContain('volume')
    expect(keys).toContain('audio')
    noEmoji(w.html(), 'GlobalAudioPlayer')
    w.unmount()
  })

  it('GlobalAudioPlayer 图标按钮带可访问 aria-label', () => {
    const w = mount(GlobalAudioPlayer, {
      data() {
        return { currentAudio: null, playlist: [{ id: 'a1', name: 't', coverPath: '', duration: 1 }], isPlaying: false }
      },
      global: { stubs: { audio: { template: '<audio />' } } },
    })
    const labels = w.findAll('.control-btn').map((b) => b.attributes('aria-label')).filter(Boolean)
    expect(labels.length).toBeGreaterThanOrEqual(4)
    w.unmount()
  })
})

describe('Round 2B — 右键菜单图标', () => {
  function makeMenuItems() {
    return [
      { key: 'detail', icon: 'icon:eye', label: '查看详情' },
      { key: 'weird', icon: '🤖', label: '未知' },
    ]
  }

  async function withOwnedMenu(
    assertMenu: (menu: HTMLElement) => void | Promise<void>,
  ): Promise<void> {
    const host = document.createElement('div')
    host.dataset.testOwner = 'round2b-context-menu'
    const menusBeforeMount = new Set(
      Array.from(document.body.querySelectorAll<HTMLElement>('.fun-context-menu')),
    )
    const fixture: { app: App | null; mountAttempted: boolean } = {
      app: null,
      mountAttempted: false,
    }
    const cleanupErrors: Array<{ operation: string; error: unknown }> = []
    let primaryFailed = false
    let primaryError: unknown
    let failurePhase = 'fixture setup'

    const attemptCleanup = async (operation: string, cleanup: () => unknown | Promise<unknown>) => {
      try {
        await cleanup()
      } catch (error) {
        cleanupErrors.push({ operation, error })
      }
    }

    try {
      document.body.appendChild(host)
      fixture.app = createApp(FunContextMenu, {
        visible: true,
        position: { x: 0, y: 0 },
        menuItems: makeMenuItems(),
      })
      fixture.mountAttempted = true
      failurePhase = 'mount'
      fixture.app.mount(host)
      failurePhase = 'post-mount Vue flush'
      await nextTick()
      await flushPromises()

      failurePhase = 'menu assertions'
      const ownedMenus = Array.from(document.body.querySelectorAll<HTMLElement>('.fun-context-menu'))
        .filter((menu) => !menusBeforeMount.has(menu))
      expect(ownedMenus, 'the fixture should own one newly teleported FunContextMenu').toHaveLength(1)
      const menu = ownedMenus[0]
      expect(menu.parentElement).toBe(document.body)
      await assertMenu(menu)
    } catch (error) {
      primaryFailed = true
      primaryError = error
    } finally {
      if (fixture.mountAttempted && fixture.app) {
        await attemptCleanup('unmount captured Vue app', () => fixture.app?.unmount())
      }
      await attemptCleanup('flush Vue nextTick after unmount', () => nextTick())
      await attemptCleanup('drain Vue promises after unmount', () => flushPromises())

      const remainingOwnedMenus = Array.from(
        document.body.querySelectorAll<HTMLElement>('.fun-context-menu'),
      ).filter((menu) => !menusBeforeMount.has(menu))
      for (const menu of remainingOwnedMenus) {
        await attemptCleanup('remove fixture-owned teleported menu', () => menu.remove())
      }
      await attemptCleanup('remove fixture-owned host', () => host.remove())
    }

    if (cleanupErrors.length > 0) {
      const failures = [
        ...(primaryFailed ? [{ operation: failurePhase, error: primaryError }] : []),
        ...cleanupErrors,
      ]
      const combined = Object.assign(
        new Error('Round 2B owned FunContextMenu fixture failed; inspect each recorded operation.'),
        { failures },
      )
      combined.name = 'OwnedContextMenuFixtureAggregateError'
      throw combined
    }
    if (primaryFailed) throw primaryError
  }

  it('从真实 Teleport 浮层读取 AppIcon 键，未知图标回退 placeholder', async () => {
    await withOwnedMenu((menu) => {
      const keys = Array.from(menu.querySelectorAll<SVGSVGElement>('svg.app-icon'))
        .map((icon) => icon.getAttribute('data-icon-key'))
      const labels = Array.from(menu.querySelectorAll<HTMLElement>('.fun-context-label'))
        .map((label) => label.textContent?.trim())

      expect(keys).toContain('eye')
      expect(keys).toContain('placeholder')
      expect(labels).toEqual(['查看详情', '未知'])
      expect(menu.outerHTML).not.toContain('🤖')
      noEmoji(menu.outerHTML, 'FunContextMenu teleported body node')
    })
  })

  it('卸载本 fixture 后保留外部已存在的同名菜单节点', async () => {
    const externalMenu = document.createElement('div')
    externalMenu.className = 'fun-context-menu'
    externalMenu.dataset.testOwner = 'round2b-external-sentinel'
    document.body.appendChild(externalMenu)

    try {
      await withOwnedMenu((menu) => {
        expect(menu).not.toBe(externalMenu)
      })
      expect(externalMenu.isConnected).toBe(true)
      expect(externalMenu.parentElement).toBe(document.body)
    } finally {
      externalMenu.remove()
    }
  })
})

describe('Round 2B — BatchImportDialog 四语言国际化', () => {
  const langs = ['zh-CN', 'zh-TW', 'ja', 'en'] as const

  it('四语言渲染无 missing-key warning，按钮文案/aria-label 完整', async () => {
    for (const lang of langs) {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      // 真实 i18n 实例的语言切换
      const realI18n = (await import('../locales')).default
      const { setLanguage } = await import('../locales')
      setLanguage(lang)
      const w = mount(BatchImportDialog, {
        global: { plugins: [realI18n as any], stubs: { 'fun-button': { template: '<button class="stub-btn"><slot/></button>' } } },
        props: { visible: true, loading: false, candidates: [], rootPath: '', showSummary: false, summary: null },
      })
      await flushPromises()
      const missing = warnSpy.mock.calls.filter((c) => {
        const s = String(c[0]).toLowerCase()
        return s.includes('intlify') || s.includes('not found')
      })
      expect(missing, `${lang} 出现 missing-key warning`).toEqual([])
      // 标题已翻译（不再回显原始键）
      expect(w.text()).not.toContain('common.batchImport.title')
      expect(w.text()).not.toContain('batchImport.title')
      noEmoji(w.html(), `BatchImportDialog-${lang}`)
      warnSpy.mockRestore()
      w.unmount()
    }
  })
})

// 注：主要页面（SearchView / FavoritesView / CategoryCenterView）的真实 mount
// 已由既有测试覆盖（search-view-integration / favorites-view-sync / category-center-view），
// 本轮在这些测试中追加了「渲染 AppIcon、无功能 Emoji」断言（见各文件新增用例）。

describe('Round 2B 修复 — MediaCard 可见运行 Emoji → AppIcon play', () => {
  function makeRunningItem(): any {
    const item: any = { id: 'g-run', name: '运行中游戏', tags: [] }
    item.constructor = {
      cardDisplayConfig: {
        stats: [
          { type: 'text', field: 'playTime', label: '总时长:', formatter: 'formatPlayTime' },
          { type: 'text', field: 'lastPlayed', label: '', formatter: 'formatLastPlayed', showRunningStatus: true },
        ],
      },
    }
    return item
  }

  it('showRunningStatus + isRunning 时渲染 svg.app-icon[data-icon-key=play]，不渲染 ▶/▶️，保留"运行中"', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const w = mount(MediaCard, {
      props: { item: makeRunningItem(), type: 'game', scale: 100, isRunning: true },
      global: {
        plugins: [pinia],
        stubs: { 'fun-tag': true, 'fun-progress': true, 'fun-rating': true },
      },
    })
    // 运行状态图标存在且为 decorative（仅定位 .running-icon 内的 AppIcon）
    const playIcon = w.find('.running-icon svg.app-icon')
    expect(playIcon.exists()).toBe(true)
    expect(playIcon.attributes('data-icon-key')).toBe('play')
    expect(playIcon.attributes('aria-hidden')).toBe('true')
    // 渲染 HTML 不含 ▶ / ▶️
    expect(w.html()).not.toContain('▶')
    // 原行为保留
    expect(w.text()).toContain('运行中')
    w.unmount()
  })

  it('非运行状态不渲染运行图标（业务条件不变；主操作按钮 play 不受影响）', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const w = mount(MediaCard, {
      props: { item: makeRunningItem(), type: 'game', scale: 100, isRunning: false },
      global: {
        plugins: [pinia],
        stubs: { 'fun-tag': true, 'fun-progress': true, 'fun-rating': true },
      },
    })
    expect(w.find('.running-icon').exists()).toBe(false)
    expect(w.find('.running-icon svg.app-icon[data-icon-key="play"]').exists()).toBe(false)
    w.unmount()
  })
})

describe('Round 2B 修复 — DetailPanel 媒体组标题 🔗 → AppIcon link', () => {
  it('groupData 存在时渲染 link AppIcon，保留 groupLabel 与 open-group 点击，输出不含链接 Emoji', async () => {
    const w = mount(DetailPanel, {
      props: {
        visible: true,
        type: 'game',
        item: null,
        groupData: {
          id: 'mg1',
          pageId: 'games',
          canonicalGroupKey: 'mg1',
          displayName: '媒体组A',
          version: 1,
          hasMain: false,
          members: [],
          createdAt: '2026-11-27T00:00:00.000Z',
          updatedAt: '2026-11-27T00:00:00.000Z',
        } satisfies MediaGroupData,
      },
    })
    // link 图标存在
    expect(w.find('svg.app-icon[data-icon-key="link"]').exists()).toBe(true)
    // groupLabel 正常显示
    expect(w.text()).toContain('所属媒体组')
    // 点击组信息仍发出 open-group
    await w.find('.group-info').trigger('click')
    expect(w.emitted('open-group')).toBeTruthy()
    expect(w.emitted('open-group')![0]).toEqual(['mg1'])
    // 输出不含链接 Emoji
    expect(w.html()).not.toContain('🔗')
    w.unmount()
  })

  it('无 groupData 时不渲染媒体组区块（条件不变）', () => {
    const w = mount(DetailPanel, { props: { visible: true, type: 'game', item: null, groupData: null } })
    expect(w.find('svg.app-icon[data-icon-key="link"]').exists()).toBe(false)
    w.unmount()
  })
})
