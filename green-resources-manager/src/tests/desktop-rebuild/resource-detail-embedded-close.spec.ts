/**
 * Stage A seam: a real ResourceLibraryContextContent -> DetailPanel mount.
 * The GRV shell is outside this seam; these tests do not claim GRV/Electron
 * integration evidence.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import {
  createApp,
  defineComponent,
  h,
  type App,
  type Component,
  type VNodeChild,
} from 'vue'
import { createI18n } from 'vue-i18n'

import DetailPanel from '../../components/DetailPanel.vue'
import i18n from '../../locales'
import ResourceLibraryContextContent from '../../components/resource-library/ResourceLibraryContextContent.vue'
import { AudioFolder } from '../../configs/resources/audioFolder.ts'
import { Game } from '../../configs/resources/game.ts'
import FunRate from '../../fun-ui/data-input/Rate/FunRate.vue'
import FunTag from '../../fun-ui/basic/Tag/FunTag.vue'

interface MountedTarget {
  app: App
  host: HTMLElement
  events: {
    close: ReturnType<typeof vi.fn>
    action: ReturnType<typeof vi.fn>
    tagClick: ReturnType<typeof vi.fn>
  }
}

const mountedTargets = new Set<MountedTarget>()
const originalLocale = i18n.global.locale.value
beforeEach(() => { i18n.global.locale.value = 'zh-CN' })

function mountOwned(
  component: Component,
  props: Record<string, unknown>,
  slots: Record<string, () => VNodeChild> = {},
): MountedTarget {
  const events = {
    close: vi.fn(),
    action: vi.fn(),
    tagClick: vi.fn(),
  }
  const targetProps = {
    ...props,
    onClose: events.close,
    onAction: events.action,
    onTagClick: events.tagClick,
  }
  const host = document.createElement('div')
  host.dataset.testOwner = 'resource-detail-embedded-close'
  document.body.appendChild(host)

  const root = defineComponent({
    name: 'ResourceDetailCloseTestRoot',
    setup() {
      return () => h(component, targetProps, slots)
    },
  })
  const app = createApp(root)
  const owned: MountedTarget = { app, host, events }
  mountedTargets.add(owned)

  try {
    app.use(createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } }))
    app.component('fun-rate', FunRate)
    app.component('fun-tag', FunTag)
    app.mount(host)
    return owned
  } catch (error) {
    let cleanupFailed = false
    let cleanupError: unknown
    try {
      app.unmount()
    } catch (unmountError) {
      cleanupFailed = true
      cleanupError = unmountError
    }
    host.remove()
    mountedTargets.delete(owned)
    if (cleanupFailed) {
      console.error(
        '[resource-detail-embedded-close] app.unmount failed after mount error',
        cleanupError,
      )
    }
    throw error
  }
}

afterEach(async () => {
  let cleanupFailed = false
  let cleanupError: unknown

  for (const owned of [...mountedTargets]) {
    try {
      owned.app.unmount()
    } catch (error) {
      if (!cleanupFailed) cleanupError = error
      cleanupFailed = true
    }
    owned.host.remove()
  }
  mountedTargets.clear()

  await flushPromises()
  vi.restoreAllMocks()
  i18n.global.locale.value = originalLocale

  if (cleanupFailed) throw cleanupError
})

function makeGame(id = 'embedded-game'): Game {
  const game = new Game()
  game.id.value = id
  game.name.value = '合成右栏游戏'
  game.description.value = '仅供本测试使用的合成资源'
  game.resourceType.value = 'game'
  game.tags.value = ['右栏标签']
  game.rating.value = 0
  game.comment.value = ''
  game.isFavorite.value = false
  return game
}

function makeAudioFolder(): AudioFolder {
  const folder = new AudioFolder()
  folder.id.value = 'embedded-audio-folder'
  folder.name.value = '合成专辑'
  return folder
}

function contentProps(
  item: unknown,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    selectedItem: item,
    detailPanelType: 'game',
    isRunning: false,
    visible: true,
    reference: null,
    parentFolderId: null,
    onUpdateResource: vi.fn(async () => {}),
    onToggleFavorite: vi.fn(async () => {}),
    recommendationVisible: false,
    ...overrides,
  }
}

function requireElement(root: ParentNode, selector: string): HTMLElement {
  const element = root.querySelector(selector)
  if (!(element instanceof HTMLElement)) {
    throw new Error('Expected an owned element matching ' + selector)
  }
  return element
}

function requireTextarea(root: ParentNode, selector: string): HTMLTextAreaElement {
  const element = root.querySelector(selector)
  if (!(element instanceof HTMLTextAreaElement)) {
    throw new Error('Expected an owned textarea matching ' + selector)
  }
  return element
}

function requireParent(element: HTMLElement): HTMLElement {
  const parent = element.parentElement
  if (parent === null) throw new Error('Expected the detail root to have a parent')
  return parent
}

function mouseDown(element: HTMLElement): void {
  element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
}

function keyDown(element: HTMLElement, key: string, code: string): void {
  element.dispatchEvent(new KeyboardEvent('keydown', {
    key,
    code,
    bubbles: true,
    cancelable: true,
  }))
}

async function settleVue(): Promise<void> {
  await flushPromises()
}

describe('resource detail embedded close contract', () => {
  it('omits the DetailPanel close button inside the resource right-column content', () => {
    const owned = mountOwned(
      ResourceLibraryContextContent,
      contentProps(makeGame()),
    )

    expect(owned.host.querySelectorAll('.detail-close')).toHaveLength(0)
  })

  it('does not emit close for embedded detail-root or content mousedown', async () => {
    const owned = mountOwned(
      ResourceLibraryContextContent,
      contentProps(makeGame()),
    )
    const detailContent = requireElement(owned.host, '.detail-content')
    const detailRoot = requireParent(detailContent)

    mouseDown(detailRoot)
    mouseDown(detailContent)
    await settleVue()

    expect(owned.events.close).not.toHaveBeenCalled()
  })

  it('keeps favorite, rating, comment, action, keyboard Tag, and extra-slot behavior', async () => {
    const item = makeGame()
    const onToggleFavorite = vi.fn(async () => {})
    const onUpdateResource = vi.fn(async () => {})
    const owned = mountOwned(
      ResourceLibraryContextContent,
      contentProps(item, { onToggleFavorite, onUpdateResource }),
      {
        extra: () => h('button', {
          type: 'button',
          'data-testid': 'detail-extra-slot',
        }, '额外详情'),
      },
    )

    expect(requireElement(owned.host, '.detail-title').textContent).toContain('合成右栏游戏')
    expect(owned.host.querySelector('[data-testid="detail-extra-slot"]')).not.toBeNull()

    requireElement(owned.host, '.detail-favorite').click()
    requireElement(owned.host, '.fun-rate__star:nth-of-type(4)').click()
    const commentInput = requireTextarea(owned.host, '.fun-rate__comment-input')
    commentInput.value = '合成评论'
    commentInput.dispatchEvent(new Event('input', { bubbles: true }))
    requireElement(owned.host, '.btn-play').click()
    const tag = requireElement(owned.host, '.detail-tag-clickable')
    keyDown(tag, 'Enter', 'Enter')
    keyDown(tag, ' ', 'Space')
    await settleVue()

    expect(onToggleFavorite).toHaveBeenCalledTimes(1)
    expect(onToggleFavorite).toHaveBeenCalledWith(item)
    expect(onUpdateResource).toHaveBeenNthCalledWith(1, 'embedded-game', { rating: 4 })
    expect(onUpdateResource).toHaveBeenNthCalledWith(2, 'embedded-game', { comment: '合成评论' })
    expect(owned.events.action).toHaveBeenCalledTimes(1)
    expect(owned.events.action).toHaveBeenCalledWith('launch', item)
    expect(owned.events.tagClick.mock.calls).toEqual([
      ['右栏标签'],
      ['右栏标签'],
    ])
    expect(owned.events.close).not.toHaveBeenCalled()
  })

  it('shows favorite state only for strict true or 1 and hides it for a non-favoritable container', () => {
    const favoriteScenarios: Array<{ value: boolean | number | string; label: string }> = [
      { value: true, label: '取消收藏' },
      { value: 1, label: '取消收藏' },
      { value: '1', label: '收藏' },
    ]
    for (const scenario of favoriteScenarios) {
      const item = makeGame('favorite-' + String(scenario.value))
      Reflect.set(item.isFavorite, 'value', scenario.value)
      const owned = mountOwned(
        ResourceLibraryContextContent,
        contentProps(item),
      )

      expect(requireElement(owned.host, '.detail-favorite').getAttribute('aria-label')).toBe(scenario.label)
    }

    const folder = makeAudioFolder()
    const ownedFolder = mountOwned(
      ResourceLibraryContextContent,
      contentProps(folder, { detailPanelType: 'audio' }),
    )

    expect(ownedFolder.host.querySelector('.detail-favorite')).toBeNull()
  })
})

describe('standalone DetailPanel remains a closeable modal by default', () => {
  function mountStandalone(): MountedTarget {
    return mountOwned(DetailPanel, {
      visible: true,
      item: makeGame('standalone-game'),
      type: 'game',
      onUpdateResource: vi.fn(async () => {}),
      onToggleFavorite: vi.fn(async () => {}),
    })
  }

  it('renders one real close button and emits close once when it is clicked', () => {
    const owned = mountStandalone()

    expect(owned.host.querySelectorAll('.detail-close')).toHaveLength(1)
    requireElement(owned.host, '.detail-close').click()

    expect(owned.events.close).toHaveBeenCalledTimes(1)
  })

  it('closes once on true overlay mousedown but not on content mousedown', () => {
    const owned = mountStandalone()

    mouseDown(requireElement(owned.host, '.detail-content'))
    expect(owned.events.close).not.toHaveBeenCalled()

    mouseDown(requireElement(owned.host, '.detail-overlay'))
    expect(owned.events.close).toHaveBeenCalledTimes(1)
  })
})
