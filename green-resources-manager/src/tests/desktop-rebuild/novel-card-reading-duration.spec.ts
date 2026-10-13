import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia, type Pinia } from 'pinia'
import i18n, { setLanguage } from '../../locales'
import MediaCard from '../../components/MediaCard.vue'
import FunCard from '../../fun-ui/data-display/Card/FunCard.vue'
import FunTag from '../../fun-ui/basic/Tag/FunTag.vue'
import { Novel } from '../../configs/resources/novel'

interface ThemeDomSnapshot {
  attributes: Record<string, string | null>
  styles: Record<string, { value: string; priority: string }>
  storedTheme: string | null
}

interface EnvironmentSnapshot {
  activePinia: Pinia | undefined
  locale: typeof i18n.global.locale.value
  storedLanguage: string | null
  htmlLanguage: string | null
  electronApiDescriptor: PropertyDescriptor | undefined
  theme: ThemeDomSnapshot
}

interface OwnedMount {
  wrapper: VueWrapper
  host: HTMLElement
  hostParent: Node
  hostChildren: Node[]
  mountContainer: HTMLElement
  root: Element
  unmountAttempted: boolean
}

const themeAttributeNames = [
  'data-theme',
  'data-theme-pack',
  'data-color-scheme',
  'data-density',
  'data-radius',
  'data-shadow',
]
const themeStyleNames = [
  '--theme-background-image',
  '--theme-character-image',
  '--color-accent',
  'color-scheme',
  'font-size',
]
const ownedMounts: OwnedMount[] = []
const electronApiMocks = {
  getFileIcon: vi.fn(async () => ({ success: false, error: 'Synthetic fixture only' })),
  readFileAsDataUrl: vi.fn(async () => null),
  getFileUrl: vi.fn(async () => ({ success: false, error: 'Synthetic fixture only' })),
  listImageFiles: vi.fn(async () => ({ success: true, files: [] as string[] })),
}
let environmentSnapshot: EnvironmentSnapshot | undefined

function captureThemeDom(): ThemeDomSnapshot {
  const root = document.documentElement
  return {
    attributes: Object.fromEntries(themeAttributeNames.map(name => [name, root.getAttribute(name)])),
    styles: Object.fromEntries(themeStyleNames.map(name => [name, {
      value: root.style.getPropertyValue(name),
      priority: root.style.getPropertyPriority(name),
    }])),
    storedTheme: localStorage.getItem('butter-manager-theme'),
  }
}

function restoreThemeDom(snapshot: ThemeDomSnapshot): void {
  const root = document.documentElement
  for (const [name, value] of Object.entries(snapshot.attributes)) {
    if (value === null) root.removeAttribute(name)
    else root.setAttribute(name, value)
  }
  for (const [name, style] of Object.entries(snapshot.styles)) {
    if (style.value === '') root.style.removeProperty(name)
    else root.style.setProperty(name, style.value, style.priority)
  }
  if (snapshot.storedTheme === null) localStorage.removeItem('butter-manager-theme')
  else localStorage.setItem('butter-manager-theme', snapshot.storedTheme)
}

function createSyntheticElectronApi(): NonNullable<Window['electronAPI']> {
  return electronApiMocks as unknown as NonNullable<Window['electronAPI']>
}

function captureFailure(label: string, action: () => void, failures: string[]): void {
  try {
    action()
  } catch (error) {
    failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function makeNovel(readTime: number): Novel {
  const item = new Novel()
  item.id.value = 'owned-novel-reading-duration-fixture'
  item.name.value = '合成小说'
  item.readProgress.value = 0
  item.readTime.value = readTime
  return item
}

function mountNovelCard(item: Novel, aggregateReadOnly = false): VueWrapper {
  const pinia = createPinia()
  setActivePinia(pinia)

  const hostParent = document.body
  const host = document.createElement('div')
  hostParent.appendChild(host)
  let wrapper: VueWrapper | undefined

  try {
    wrapper = mount(MediaCard, {
      props: {
        item,
        type: 'novel',
        scale: 100,
        aggregateReadOnly,
        isElectronEnvironment: false,
      },
      global: {
        plugins: [pinia, i18n],
        components: {
          'fun-card': FunCard,
          'fun-tag': FunTag,
        },
      },
      attachTo: host,
    })

    const root = wrapper.element
    const mountContainer = root.parentElement
    const hostChildren = Array.from(host.childNodes)
    if (!mountContainer || mountContainer.parentNode !== host
      || hostChildren.length !== 1 || hostChildren[0] !== mountContainer) {
      throw new Error('The mounted card is not contained by its newly owned host.')
    }

    ownedMounts.push({
      wrapper,
      host,
      hostParent,
      hostChildren,
      mountContainer,
      root,
      unmountAttempted: false,
    })
    return wrapper
  } catch (error) {
    const failures: string[] = []
    if (wrapper) captureFailure('unmount failed Novel card mount', () => wrapper?.unmount(), failures)
    for (const child of [...host.childNodes].reverse()) {
      if (child.parentNode === host) {
        captureFailure('remove failed mount owned child', () => host.removeChild(child), failures)
      }
    }
    if (host.parentNode === hostParent) {
      captureFailure('remove failed mount owned host', () => hostParent.removeChild(host), failures)
    }
    if (failures.length > 0) {
      throw new Error(`${error instanceof Error ? error.message : String(error)}\n${failures.join('\n')}`)
    }
    throw error
  }
}

function visibleStatRows(wrapper: VueWrapper): string[] {
  return wrapper.findAll('.media-stats .stat-item').map(row => row.text().trim())
}

function expectOneVisibleReadingDuration(wrapper: VueWrapper, expected: string): void {
  expect(visibleStatRows(wrapper)).toEqual([expected])
}

beforeEach(() => {
  environmentSnapshot = {
    activePinia: getActivePinia(),
    locale: i18n.global.locale.value,
    storedLanguage: localStorage.getItem('app-language'),
    htmlLanguage: document.documentElement.getAttribute('lang'),
    electronApiDescriptor: Object.getOwnPropertyDescriptor(window, 'electronAPI'),
    theme: captureThemeDom(),
  }
  for (const mock of Object.values(electronApiMocks)) mock.mockClear()
  setLanguage('zh-CN')
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: createSyntheticElectronApi(),
  })
})

afterEach(() => {
  const failures: string[] = []

  for (const ownedMount of [...ownedMounts].reverse()) {
    if (!ownedMount.unmountAttempted) {
      ownedMount.unmountAttempted = true
      captureFailure('unmount owned Novel card', () => ownedMount.wrapper.unmount(), failures)
    }
    if (ownedMount.root.isConnected) failures.push('The Novel card root remains attached after unmount.')
    if (ownedMount.mountContainer.childNodes.length !== 0) {
      failures.push('The owned Vue Test Utils container still has children after unmount.')
    }
    for (const child of [...ownedMount.hostChildren].reverse()) {
      if (child.parentNode === ownedMount.host) {
        captureFailure('remove owned Vue Test Utils container', () => ownedMount.host.removeChild(child), failures)
      } else if (child.parentNode !== null) {
        failures.push('An owned mount child moved outside its recorded host; it was left in place.')
      }
    }
    if (ownedMount.host.childNodes.length !== 0) {
      failures.push('The owned Novel card host contains an untracked child; it was left in place.')
    }
    if (ownedMount.host.parentNode === ownedMount.hostParent) {
      captureFailure('remove owned Novel card host', () => ownedMount.hostParent.removeChild(ownedMount.host), failures)
    } else if (ownedMount.host.parentNode !== null) {
      failures.push('The owned Novel card host moved outside its recorded parent; it was left in place.')
    }
  }
  ownedMounts.length = 0

  for (const [name, mock] of Object.entries(electronApiMocks)) {
    if (mock.mock.calls.length !== 0) {
      failures.push(`Synthetic Electron API method ${name} was called with isElectronEnvironment=false.`)
    }
    captureFailure(`clear owned ${name} mock`, () => mock.mockClear(), failures)
  }

  if (environmentSnapshot) {
    const snapshot = environmentSnapshot
    if (snapshot.electronApiDescriptor) {
      captureFailure(
        'restore Electron API property descriptor',
        () => Object.defineProperty(window, 'electronAPI', snapshot.electronApiDescriptor),
        failures,
      )
    } else {
      captureFailure('remove owned Electron API property', () => {
        delete (window as Window & { electronAPI?: Window['electronAPI'] }).electronAPI
      }, failures)
    }
    captureFailure('restore active locale', () => {
      i18n.global.locale.value = snapshot.locale
    }, failures)
    captureFailure('restore document language', () => {
      if (snapshot.htmlLanguage === null) document.documentElement.removeAttribute('lang')
      else document.documentElement.setAttribute('lang', snapshot.htmlLanguage)
    }, failures)
    captureFailure('restore stored language preference', () => {
      if (snapshot.storedLanguage === null) localStorage.removeItem('app-language')
      else localStorage.setItem('app-language', snapshot.storedLanguage)
    }, failures)
    captureFailure('restore theme DOM and preference', () => restoreThemeDom(snapshot.theme), failures)
    captureFailure('restore active Pinia', () => setActivePinia(snapshot.activePinia), failures)
  }
  environmentSnapshot = undefined

  if (failures.length > 0) throw new Error(failures.join('\n'))
})

describe('Novel card reading duration through the public MediaCard DOM', () => {
  it('renders one empty-reading status when readTime is zero', () => {
    const item = makeNovel(0)
    const wrapper = mountNovelCard(item)

    expectOneVisibleReadingDuration(wrapper, '未阅读')
    expect(item.readProgress.value).toBe(0)
    expect(item.readTime.value).toBe(0)
  })

  it('formats 59 seconds as 59 seconds', () => {
    const item = makeNovel(59)
    const wrapper = mountNovelCard(item)

    expectOneVisibleReadingDuration(wrapper, '59秒')
    expect(item.readTime.value).toBe(59)
  })

  it('formats 60 seconds as one minute and zero seconds', () => {
    const item = makeNovel(60)
    const wrapper = mountNovelCard(item)

    expectOneVisibleReadingDuration(wrapper, '1分钟 0秒')
    expect(item.readTime.value).toBe(60)
  })

  it('formats 3600 seconds as one hour, zero minutes, and zero seconds', () => {
    const item = makeNovel(3600)
    const wrapper = mountNovelCard(item)

    expectOneVisibleReadingDuration(wrapper, '1小时 0分钟 0秒')
    expect(item.readTime.value).toBe(3600)
  })

  it('updates the visible duration across public item prop changes without rewriting readTime', async () => {
    let item = makeNovel(0)
    const wrapper = mountNovelCard(item)
    expectOneVisibleReadingDuration(wrapper, '未阅读')

    const transitions = [
      [60, '1分钟 0秒'],
      [3600, '1小时 0分钟 0秒'],
      [0, '未阅读'],
    ] as const
    for (const [seconds, expected] of transitions) {
      item = makeNovel(seconds)
      await wrapper.setProps({ item })
      expectOneVisibleReadingDuration(wrapper, expected)
      expect(item.readTime.value).toBe(seconds)
    }
  })

  it('omits ordinary reading statistics in aggregate-read-only mode', () => {
    const item = makeNovel(3600)
    const wrapper = mountNovelCard(item, true)

    expect(wrapper.findAll('.media-stats .stat-item')).toHaveLength(0)
    expect(item.readTime.value).toBe(3600)
  })
})
