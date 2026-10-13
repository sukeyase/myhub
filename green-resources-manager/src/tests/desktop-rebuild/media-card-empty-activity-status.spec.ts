import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia, type Pinia } from 'pinia'
import { defineComponent, h } from 'vue'
import i18n, { setLanguage } from '../../locales'
import MediaCard from '../../components/MediaCard.vue'
import FunCard from '../../fun-ui/data-display/Card/FunCard.vue'
import FunTag from '../../fun-ui/basic/Tag/FunTag.vue'
import { Game } from '../../configs/resources/game'
import { Website } from '../../configs/resources/website'
import { __resetThemeAssetsForTest } from '../../composables/themeAssets/useThemeAssets'

type ActivityResource = Game | Website
type ActivityType = 'game' | 'website'

interface GameOptions {
  playTime?: number
  sessions?: string[]
}

interface CardOptions {
  aggregateReadOnly?: boolean
  isRunning?: boolean
}

interface OwnedHost {
  element: HTMLElement
  parent: Node
  initialChildren: Node[]
  ownedChildren: Node[]
}

interface OwnedMount {
  wrapper: VueWrapper
  externalHost: OwnedHost
  mountContainer: HTMLElement | null
  root: Element
  unmountAttempted: boolean
}

interface EnvironmentSnapshot {
  activePinia: Pinia | undefined
  locale: typeof i18n.global.locale.value
  storedLanguage: string | null
  htmlLanguage: string | null
  electronApiDescriptor: PropertyDescriptor | undefined
  fakeTimersWereActive: boolean
  systemTime: number
}

const ownedHosts: OwnedHost[] = []
const ownedMounts: OwnedMount[] = []
const fixedNow = new Date('2026-10-02T12:34:56.000Z')
const EmptyRenderer = defineComponent({ render: () => h('div') })
const electronApiMocks = {
  getFileIcon: vi.fn(async () => ({ success: false, error: 'Synthetic fixture only' })),
  readFileAsDataUrl: vi.fn(async () => null),
  getFileUrl: vi.fn(async () => ({ success: false, error: 'Synthetic fixture only' })),
  listImageFiles: vi.fn(async () => ({ success: true, files: [] as string[] })),
}
let environmentSnapshot: EnvironmentSnapshot | undefined
let fakeClockStarted = false
let fakeTimerZeroBaselineEstablished = false

function createSyntheticElectronApi(): NonNullable<Window['electronAPI']> {
  return electronApiMocks as unknown as NonNullable<Window['electronAPI']>
}

function createOwnedHost(): OwnedHost {
  const parent = document.body
  const element = document.createElement('div')
  const host: OwnedHost = {
    element,
    parent,
    initialChildren: [],
    ownedChildren: [],
  }
  parent.appendChild(element)
  ownedHosts.push(host)
  return host
}

function captureOwnedHostChildren(host: OwnedHost): void {
  for (const child of Array.from(host.element.childNodes)) {
    if (!host.initialChildren.includes(child) && !host.ownedChildren.includes(child)) {
      host.ownedChildren.push(child)
    }
  }
}

function registerOwnedMount(wrapper: VueWrapper, externalHost: OwnedHost): OwnedMount {
  captureOwnedHostChildren(externalHost)
  const root = wrapper.element
  const mountContainer = root.parentElement
  const ownedMount: OwnedMount = {
    wrapper,
    externalHost,
    mountContainer,
    root,
    unmountAttempted: false,
  }
  ownedMounts.push(ownedMount)

  if (!mountContainer) {
    throw new Error('Vue Test Utils did not place the rendered root in a mount container.')
  }
  if (mountContainer.parentElement !== externalHost.element) {
    throw new Error('The Vue Test Utils mount container is not a direct child of its owned external host.')
  }
  if (!externalHost.ownedChildren.includes(mountContainer)) {
    throw new Error('The Vue Test Utils mount container was not recorded as an owned host child.')
  }
  if (externalHost.element.childNodes.length !== 1) {
    throw new Error('The owned external host contains unexpected direct children after mount.')
  }
  return ownedMount
}

function captureFailure(label: string, action: () => void, failures: string[]): void {
  try {
    action()
  } catch (error) {
    failures.push(label + ': ' + (error instanceof Error ? error.message : String(error)))
  }
}

function cleanOwnedHost(host: OwnedHost, failures: string[]): void {
  for (const child of [...host.ownedChildren].reverse()) {
    if (child.parentNode === host.element) {
      captureFailure('remove owned external-host child', () => host.element.removeChild(child), failures)
    } else if (child.parentNode !== null) {
      failures.push('An owned external-host child moved outside its recorded host; it was left in place.')
    }
  }
  if (host.element.childNodes.length !== 0) {
    failures.push('The owned external host still contains untracked children.')
    return
  }
  if (host.element.parentNode === host.parent) {
    captureFailure('remove owned external host', () => host.parent.removeChild(host.element), failures)
  } else if (host.element.parentNode !== null) {
    failures.push('The owned external host moved outside its recorded parent; it was left in place.')
  }
}

function cleanOwnedMount(ownedMount: OwnedMount, failures: string[]): void {
  if (!ownedMount.unmountAttempted) {
    ownedMount.unmountAttempted = true
    captureFailure('unmount owned Vue wrapper', () => ownedMount.wrapper.unmount(), failures)
  }

  if (ownedMount.root.isConnected || ownedMount.root.parentElement === ownedMount.mountContainer) {
    failures.push('The rendered root remains attached after its wrapper unmount.')
  }
  if (ownedMount.mountContainer) {
    if (ownedMount.mountContainer.childNodes.length !== 0) {
      failures.push('The owned Vue Test Utils mount container is not empty after unmount.')
    }
    if (ownedMount.mountContainer.parentNode === ownedMount.externalHost.element) {
      captureFailure(
        'remove owned Vue Test Utils mount container',
        () => ownedMount.externalHost.element.removeChild(ownedMount.mountContainer as HTMLElement),
        failures,
      )
    } else if (ownedMount.mountContainer.parentNode !== null) {
      failures.push('The owned Vue Test Utils mount container moved outside its recorded host; it was left in place.')
    }
  }
  cleanOwnedHost(ownedMount.externalHost, failures)
}

function mountEmptyRendererProbe(): void {
  const externalHost = createOwnedHost()
  let wrapper: VueWrapper | undefined
  try {
    wrapper = mount(EmptyRenderer, { attachTo: externalHost.element })
    const ownedMount = registerOwnedMount(wrapper, externalHost)
    const failures: string[] = []
    cleanOwnedMount(ownedMount, failures)
    if (vi.getTimerCount() !== 0) {
      failures.push('The empty renderer did not return the fake-timer count to zero before the target mount.')
    }
    if (failures.length > 0) {
      throw new Error(failures.join('\n'))
    }
  } catch (error) {
    const failures: string[] = []
    const ownedMount = wrapper && ownedMounts.find((entry) => entry.wrapper === wrapper)
    if (ownedMount && !ownedMount.unmountAttempted) {
      cleanOwnedMount(ownedMount, failures)
    } else if (wrapper && !ownedMount) {
      captureFailure('unmount failed empty-renderer wrapper', () => wrapper?.unmount(), failures)
      captureOwnedHostChildren(externalHost)
      cleanOwnedHost(externalHost, failures)
    } else if (!wrapper) {
      captureOwnedHostChildren(externalHost)
      cleanOwnedHost(externalHost, failures)
    }
    if (failures.length > 0) {
      throw new Error(
        (error instanceof Error ? error.message : String(error)) + '\n' + failures.join('\n'),
      )
    }
    throw error
  }
}

beforeEach(() => {
  environmentSnapshot = {
    activePinia: getActivePinia(),
    locale: i18n.global.locale.value,
    storedLanguage: localStorage.getItem('app-language'),
    htmlLanguage: document.documentElement.getAttribute('lang'),
    electronApiDescriptor: Object.getOwnPropertyDescriptor(window, 'electronAPI'),
    fakeTimersWereActive: vi.isFakeTimers(),
    systemTime: Date.now(),
  }
  fakeClockStarted = false
  fakeTimerZeroBaselineEstablished = false
  for (const mock of Object.values(electronApiMocks)) mock.mockClear()
  setLanguage('zh-CN')
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: createSyntheticElectronApi(),
  })
})

function freezeClock(): string {
  if (!fakeClockStarted) {
    if (!vi.isFakeTimers()) vi.useFakeTimers()
    fakeClockStarted = true
    if (vi.getTimerCount() !== 0) {
      throw new Error('The fake-timer count must be zero before initializing the renderer probe.')
    }
    fakeTimerZeroBaselineEstablished = true
    mountEmptyRendererProbe()
    if (vi.getTimerCount() !== 0) {
      throw new Error('The fake-timer count must be zero before mounting the target card.')
    }
  }
  vi.setSystemTime(fixedNow)
  return fixedNow.toISOString()
}

function makeGame(options: GameOptions = {}): Game {
  const item = new Game()
  item.id.value = 'owned-game-activity-fixture'
  item.name.value = '合成游戏'
  item.coverPath.value = 'owned-game-cover.png'
  item.playTime.value = options.playTime ?? 0
  item.visitedSessions.value = [...(options.sessions ?? [])]
  return item
}

function makeWebsite(sessions: string[] = []): Website {
  const item = new Website()
  item.id.value = 'owned-website-activity-fixture'
  item.name.value = '合成网站'
  item.visitedSessions.value = [...sessions]
  return item
}

function mountCard(
  item: ActivityResource,
  type: ActivityType,
  options: CardOptions = {},
): VueWrapper {
  const pinia = createPinia()
  setActivePinia(pinia)
  const externalHost = createOwnedHost()
  let wrapper: VueWrapper | undefined
  try {
    wrapper = mount(MediaCard, {
      props: { item, type, scale: 100, ...options, isElectronEnvironment: false },
      global: {
        plugins: [pinia, i18n],
        components: {
          'fun-card': FunCard,
          'fun-tag': FunTag,
        },
      },
      attachTo: externalHost.element,
    })
    registerOwnedMount(wrapper, externalHost)
    return wrapper
  } catch (error) {
    const failures: string[] = []
    const ownedMount = wrapper && ownedMounts.find((entry) => entry.wrapper === wrapper)
    if (ownedMount && !ownedMount.unmountAttempted) {
      cleanOwnedMount(ownedMount, failures)
    } else if (wrapper && !ownedMount) {
      captureFailure('unmount failed target wrapper', () => wrapper?.unmount(), failures)
      captureOwnedHostChildren(externalHost)
      cleanOwnedHost(externalHost, failures)
    } else if (!wrapper) {
      captureOwnedHostChildren(externalHost)
      cleanOwnedHost(externalHost, failures)
    }
    if (failures.length > 0) {
      throw new Error((error instanceof Error ? error.message : String(error)) + '\n' + failures.join('\n'))
    }
    throw error
  }
}

function visibleStatRows(wrapper: VueWrapper): string[] {
  return wrapper.findAll('.media-stats .stat-item')
    .map((row) => row.text().replace(/\s+/g, ' ').trim())
}

function emptyGameStatusRows(wrapper: VueWrapper): string[] {
  return visibleStatRows(wrapper)
    .filter((text) => text.includes('未游玩') || text.includes('从未游玩'))
}

function emptyWebsiteStatusRows(wrapper: VueWrapper): string[] {
  return visibleStatRows(wrapper)
    .filter((text) => text.includes('未浏览') || text.includes('从未访问'))
}

afterEach(() => {
  const failures: string[] = []
  try {
    for (const ownedMount of [...ownedMounts].reverse()) {
      captureFailure('clean owned Vue mount', () => cleanOwnedMount(ownedMount, failures), failures)
    }
    for (const host of [...ownedHosts].reverse()) {
      if (host.element.parentNode !== null) {
        captureFailure('clean remaining owned external host', () => cleanOwnedHost(host, failures), failures)
      }
    }
    captureFailure(
      'verify fake-timer zero baseline after unmount',
      () => {
        if (fakeTimerZeroBaselineEstablished && vi.isFakeTimers() && vi.getTimerCount() !== 0) {
          throw new Error('The target component did not return the fake-timer count to its zero baseline after real unmount.')
        }
      },
      failures,
    )
    for (const [name, mock] of Object.entries(electronApiMocks)) {
      if (mock.mock.calls.length !== 0) {
        failures.push('The synthetic Electron API method ' + name + ' was called despite the explicit web-environment prop.')
      }
    }
  } finally {
    captureFailure('reset owned theme assets', () => __resetThemeAssetsForTest(), failures)
    if (environmentSnapshot) {
      const snapshot = environmentSnapshot
      const electronApiDescriptor = snapshot.electronApiDescriptor
      if (electronApiDescriptor) {
        captureFailure(
          'restore Electron API property descriptor',
          () => Object.defineProperty(window, 'electronAPI', electronApiDescriptor),
          failures,
        )
      } else {
        captureFailure(
          'remove owned Electron API property',
          () => {
            delete (window as Window & { electronAPI?: Window['electronAPI'] }).electronAPI
          },
          failures,
        )
      }
      captureFailure(
        'restore active locale',
        () => {
          i18n.global.locale.value = snapshot.locale
        },
        failures,
      )
      captureFailure(
        'restore document language attribute',
        () => {
          if (snapshot.htmlLanguage === null) {
            document.documentElement.removeAttribute('lang')
          } else {
            document.documentElement.setAttribute('lang', snapshot.htmlLanguage)
          }
        },
        failures,
      )
      captureFailure(
        'restore stored language preference',
        () => {
          if (snapshot.storedLanguage === null) {
            localStorage.removeItem('app-language')
          } else {
            localStorage.setItem('app-language', snapshot.storedLanguage)
          }
        },
        failures,
      )
      captureFailure('restore active Pinia', () => setActivePinia(snapshot.activePinia), failures)
      if (fakeClockStarted) {
        if (snapshot.fakeTimersWereActive) {
          captureFailure(
            'restore prior fake-clock time',
            () => vi.setSystemTime(snapshot.systemTime),
            failures,
          )
        } else if (vi.isFakeTimers()) {
          captureFailure('restore real timers', () => vi.useRealTimers(), failures)
        }
      }
    }
    for (const [name, mock] of Object.entries(electronApiMocks)) {
      captureFailure('clear owned ' + name + ' mock', () => mock.mockClear(), failures)
    }
    ownedMounts.length = 0
    ownedHosts.length = 0
    environmentSnapshot = undefined
    fakeClockStarted = false
    fakeTimerZeroBaselineEstablished = false
  }
  if (failures.length > 0) {
    throw new Error(failures.join('\n'))
  }
})

describe('Game and Website empty activity status in MediaCard', () => {
  it('renders one empty-activity row for a real Game model', () => {
    const wrapper = mountCard(makeGame(), 'game')

    expect(emptyGameStatusRows(wrapper)).toHaveLength(1)
  })

  it('renders one empty-activity row for a real Website model', () => {
    const wrapper = mountCard(makeWebsite(), 'website')

    expect(emptyWebsiteStatusRows(wrapper)).toHaveLength(1)
  })

  it('keeps a Game play-time value and latest played session visible', () => {
    const lastPlayed = freezeClock()
    const item = makeGame({ playTime: 3723, sessions: [lastPlayed] })
    const wrapper = mountCard(item, 'game')

    expect(visibleStatRows(wrapper)).toEqual([
      '总时长:1小时 2分钟 3秒',
      '刚刚',
    ])
    expect(item.lastPlayed).toBe(lastPlayed)
  })

  it('keeps a Website visit count and latest visit visible', () => {
    const lastVisited = freezeClock()
    const item = makeWebsite([
      '2026-10-01T12:34:56.000Z',
      lastVisited,
    ])
    const wrapper = mountCard(item, 'website')

    expect(visibleStatRows(wrapper)).toEqual([
      '访问已浏览 2 次',
      '刚刚',
    ])
    expect(item.visitCount).toBe(2)
    expect(item.lastVisited).toBe(lastVisited)
  })

  it('keeps empty to recorded to empty prop transitions current for both resource types', async () => {
    const lastActivity = freezeClock()
    const game = mountCard(makeGame(), 'game')
    const website = mountCard(makeWebsite(), 'website')

    expect(emptyGameStatusRows(game)).toHaveLength(1)
    await game.setProps({
      item: makeGame({ playTime: 3723, sessions: [lastActivity] }),
    })
    expect(visibleStatRows(game)).toEqual([
      '总时长:1小时 2分钟 3秒',
      '刚刚',
    ])
    await game.setProps({ item: makeGame() })
    expect(emptyGameStatusRows(game)).toHaveLength(1)

    expect(emptyWebsiteStatusRows(website)).toHaveLength(1)
    await website.setProps({
      item: makeWebsite([
        '2026-10-01T12:34:56.000Z',
        lastActivity,
      ]),
    })
    expect(visibleStatRows(website)).toEqual([
      '访问已浏览 2 次',
      '刚刚',
    ])
    await website.setProps({ item: makeWebsite() })
    expect(emptyWebsiteStatusRows(website)).toHaveLength(1)
  })

  it('keeps the public running status visible while empty play history is present', () => {
    freezeClock()
    const wrapper = mountCard(makeGame(), 'game', { isRunning: true })
    const rows = visibleStatRows(wrapper)

    expect(rows).toContain('运行中')
    expect(rows).toContain('总时长:未游玩')
  })

  it('keeps aggregate-read-only cards free of ordinary activity rows', () => {
    const wrapper = mountCard(
      makeGame({ playTime: 3723, sessions: ['2026-10-01T12:34:56.000Z'] }),
      'game',
      { aggregateReadOnly: true },
    )

    expect(wrapper.findAll('.media-stats .stat-item')).toHaveLength(0)
  })
})
