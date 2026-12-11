import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref, type App, type PropType } from 'vue'
import AdaptiveWorkspaceShell from '../../components/ui-shell/AdaptiveWorkspaceShell.vue'
import { WORKSPACE_PANEL_BOUNDS } from '../../composables/useWorkspacePanels'
import i18n from '../../locales'

type PanelSide = 'left' | 'right'
type SupportedLocale = 'zh-CN' | 'zh-TW' | 'en' | 'ja'

type WidthResetEvent =
  | { type: 'resize-start'; side: PanelSide }
  | { type: 'update-width'; side: PanelSide; width: number }
  | { type: 'commit-width'; side: PanelSide; width: number }
  | { type: 'cancel-width'; side: PanelSide }
  | { type: 'open-update'; side: PanelSide; open: boolean }

interface ViewportQuery {
  listeners: Set<EventListenerOrEventListenerObject>
}

interface ViewportFixture {
  queries: ViewportQuery[]
  activeListenerCount(): number
}

interface OwnedMount {
  app: App
  root: HTMLDivElement
  events: WidthResetEvent[]
  viewport: ViewportFixture
  mountAttempted: boolean
  released: boolean
}

type HostOptions = Partial<{
  resizable: boolean
  showLeftWidth: boolean
  showRightWidth: boolean
  initialLeftWidth: number
  initialRightWidth: number
  leftLabel: string
  rightLabel: string
}>

const LEFT_LABEL = 'Collections'
const RIGHT_LABEL = 'Details'

const WorkspaceResetHost = defineComponent({
  name: 'WorkspaceWidthResetTestHost',
  props: {
    events: { type: Array as PropType<WidthResetEvent[]>, required: true },
    resizable: { type: Boolean, default: true },
    showLeftWidth: { type: Boolean, default: true },
    showRightWidth: { type: Boolean, default: true },
    initialLeftWidth: { type: Number, default: 14 },
    initialRightWidth: { type: Number, default: 18 },
    leftLabel: { type: String, default: LEFT_LABEL },
    rightLabel: { type: String, default: RIGHT_LABEL },
  },
  setup(props) {
    const leftOpen = ref(true)
    const rightOpen = ref(true)
    const leftWidth = ref(props.initialLeftWidth)
    const rightWidth = ref(props.initialRightWidth)

    return () => h(AdaptiveWorkspaceShell, {
      leftOpen: leftOpen.value,
      rightOpen: rightOpen.value,
      leftLabel: props.leftLabel,
      rightLabel: props.rightLabel,
      resizable: props.resizable,
      leftWidthRem: props.showLeftWidth ? leftWidth.value : undefined,
      rightWidthRem: props.showRightWidth ? rightWidth.value : undefined,
      'onResizeStart': (side: PanelSide) => props.events.push({ type: 'resize-start', side }),
      'onUpdate:left-width-rem': (width: number) => {
        props.events.push({ type: 'update-width', side: 'left', width })
        leftWidth.value = width
      },
      'onUpdate:right-width-rem': (width: number) => {
        props.events.push({ type: 'update-width', side: 'right', width })
        rightWidth.value = width
      },
      'onCommit:left-width-rem': (width: number) => {
        props.events.push({ type: 'commit-width', side: 'left', width })
      },
      'onCommit:right-width-rem': (width: number) => {
        props.events.push({ type: 'commit-width', side: 'right', width })
      },
      'onCancel:left-width-rem': () => props.events.push({ type: 'cancel-width', side: 'left' }),
      'onCancel:right-width-rem': () => props.events.push({ type: 'cancel-width', side: 'right' }),
      'onUpdate:leftOpen': (open: boolean) => {
        props.events.push({ type: 'open-update', side: 'left', open })
        leftOpen.value = open
      },
      'onUpdate:rightOpen': (open: boolean) => {
        props.events.push({ type: 'open-update', side: 'right', open })
        rightOpen.value = open
      },
    }, {
      header: () => h('h1', 'Resources'),
      left: () => h('nav', 'Collections'),
      main: () => h('section', 'Resource list'),
      right: () => h('section', 'Details'),
    })
  },
})

let previousLocale: typeof i18n.global.locale.value = i18n.global.locale.value
let previousDocumentLanguage = ''
let previousSavedLanguage: string | null = null
let previousMatchMedia: PropertyDescriptor | undefined
const ownedMounts: OwnedMount[] = []

function installMatchMedia(width: number): ViewportFixture {
  const queries: ViewportQuery[] = []
  const matchMedia: typeof window.matchMedia = (query) => {
    const maxWidth = Number(query.match(/max-width:\s*(\d+)px/)?.[1] ?? 0)
    const fixture: ViewportQuery = { listeners: new Set() }
    queries.push(fixture)
    return {
      media: query,
      matches: width <= maxWidth,
      onchange: null,
      addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'change') fixture.listeners.add(listener)
      },
      removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'change') fixture.listeners.delete(listener)
      },
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList
  }
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: matchMedia })
  return {
    queries,
    activeListenerCount: () => queries.reduce((total, query) => total + query.listeners.size, 0),
  }
}

function mountWorkspaceHost(options: HostOptions = {}, viewportWidth = 1280): OwnedMount {
  const viewport = installMatchMedia(viewportWidth)
  const root = document.createElement('div')
  document.body.appendChild(root)
  const events: WidthResetEvent[] = []
  let app: App
  try {
    app = createApp(WorkspaceResetHost, { events, ...options })
  } catch (error) {
    root.remove()
    throw error
  }

  const owner: OwnedMount = { app, root, events, viewport, mountAttempted: false, released: false }
  ownedMounts.push(owner)
  owner.mountAttempted = true
  app.mount(root)
  return owner
}

function unmountOwnedHost(owner: OwnedMount): void {
  if (owner.released) return
  owner.released = true
  try {
    if (owner.mountAttempted) owner.app.unmount()
  } finally {
    owner.root.remove()
  }
}

function requireResetButton(owner: OwnedMount, side: PanelSide): HTMLButtonElement {
  const button = owner.root.querySelector<HTMLButtonElement>(
    `.adaptive-workspace-shell__panel--${side} .adaptive-workspace-shell__resize-reset`,
  )
  if (button === null) throw new Error(`Expected the ${side} width reset button`)
  return button
}

beforeEach(() => {
  previousLocale = i18n.global.locale.value
  previousDocumentLanguage = document.documentElement.lang
  previousSavedLanguage = localStorage.getItem('app-language')
  previousMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  i18n.global.locale.value = 'en'
})

afterEach(() => {
  const cleanupErrors: unknown[] = []
  for (const owner of ownedMounts.splice(0).reverse()) {
    try {
      unmountOwnedHost(owner)
    } catch (error) {
      cleanupErrors.push(error)
    }
  }

  const restore = (action: () => void) => {
    try {
      action()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }
  restore(() => { i18n.global.locale.value = previousLocale })
  restore(() => {
    if (localStorage.getItem('app-language') !== previousSavedLanguage) {
      if (previousSavedLanguage === null) localStorage.removeItem('app-language')
      else localStorage.setItem('app-language', previousSavedLanguage)
    }
  })
  restore(() => { document.documentElement.lang = previousDocumentLanguage })
  restore(() => {
    if (previousMatchMedia === undefined) Reflect.deleteProperty(window, 'matchMedia')
    else Object.defineProperty(window, 'matchMedia', previousMatchMedia)
  })
  restore(() => vi.restoreAllMocks())

  if (cleanupErrors.length === 1) throw cleanupErrors[0]
  if (cleanupErrors.length > 1) {
    throw Object.assign(new Error('Workspace width reset host cleanup failed'), { errors: cleanupErrors })
  }
})

describe('AdaptiveWorkspaceShell compact width reset controls', () => {
  it('uses the production locale for both icon-only accessible names and updates while mounted', async () => {
    const owner = mountWorkspaceHost({ leftLabel: LEFT_LABEL, rightLabel: RIGHT_LABEL })
    const messages: Array<{ locale: SupportedLocale; title: string; panel: string }> = [
      { locale: 'zh-CN', title: '重置宽度', panel: '重置{panel}宽度' },
      { locale: 'zh-TW', title: '重設寬度', panel: '重設{panel}寬度' },
      { locale: 'en', title: 'Reset width', panel: 'Reset {panel} width' },
      { locale: 'ja', title: '幅をリセット', panel: '{panel}の幅をリセット' },
    ]

    for (const message of messages) {
      i18n.global.locale.value = message.locale
      await nextTick()
      for (const [side, panel] of [['left', LEFT_LABEL], ['right', RIGHT_LABEL]] as const) {
        const button = requireResetButton(owner, side)
        expect(button.getAttribute('title')).toBe(message.title)
        expect(button.getAttribute('aria-label')).toBe(message.panel.replace('{panel}', panel))
        expect(button.textContent?.trim()).toBe('')
        expect(button.querySelector('svg[aria-hidden="true"][data-icon-key="refresh"]')).not.toBeNull()
      }
    }

    expect(localStorage.getItem('app-language')).toBe(previousSavedLanguage)
    expect(document.documentElement.lang).toBe(previousDocumentLanguage)
  })

  it('resets each side once through its public width events without toggling either panel', async () => {
    const owner = mountWorkspaceHost({ leftLabel: LEFT_LABEL, rightLabel: RIGHT_LABEL })
    const shell = owner.root.querySelector<HTMLElement>('.adaptive-workspace-shell')
    if (shell === null) throw new Error('Expected the real AdaptiveWorkspaceShell host')
    const bubbledEvents: string[] = []
    const recordBubble = (event: Event) => bubbledEvents.push(event.type)
    shell.addEventListener('pointerdown', recordBubble)
    shell.addEventListener('click', recordBubble)

    try {
      const leftButton = requireResetButton(owner, 'left')
      leftButton.focus()
      leftButton.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }))
      leftButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await nextTick()
      expect(owner.events).toEqual([
        { type: 'resize-start', side: 'left' },
        { type: 'update-width', side: 'left', width: WORKSPACE_PANEL_BOUNDS.left.default },
        { type: 'commit-width', side: 'left', width: WORKSPACE_PANEL_BOUNDS.left.default },
      ])
      expect(leftButton.isConnected).toBe(false)
      expect(document.activeElement).toBe(shell.querySelector('.adaptive-workspace-shell__resize-handle--left'))
      expect(shell.querySelector('.adaptive-workspace-shell__panel--left')).not.toBeNull()
      expect(shell.querySelector('.adaptive-workspace-shell__panel--right')).not.toBeNull()

      owner.events.length = 0
      const rightButton = requireResetButton(owner, 'right')
      rightButton.focus()
      rightButton.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }))
      rightButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await nextTick()
      expect(owner.events).toEqual([
        { type: 'resize-start', side: 'right' },
        { type: 'update-width', side: 'right', width: WORKSPACE_PANEL_BOUNDS.right.default },
        { type: 'commit-width', side: 'right', width: WORKSPACE_PANEL_BOUNDS.right.default },
      ])
      expect(rightButton.isConnected).toBe(false)
      expect(document.activeElement).toBe(shell.querySelector('.adaptive-workspace-shell__resize-handle--right'))
      expect(bubbledEvents).toEqual([])
    } finally {
      shell.removeEventListener('pointerdown', recordBubble)
      shell.removeEventListener('click', recordBubble)
    }
  })

  it.each([0, 0.25, 0.26])('applies the width reset threshold at a difference of %s rem', (difference) => {
    const owner = mountWorkspaceHost({
      initialLeftWidth: WORKSPACE_PANEL_BOUNDS.left.default - difference,
      initialRightWidth: WORKSPACE_PANEL_BOUNDS.right.default + difference,
    })
    expect(owner.root.querySelectorAll('.adaptive-workspace-shell__resize-reset')).toHaveLength(difference > 0.25 ? 2 : 0)
  })

  it('only renders reset controls for resizable docked panels with a width value', async () => {
    const nonResizable = mountWorkspaceHost({ resizable: false })
    expect(nonResizable.root.querySelector('.adaptive-workspace-shell__resize-reset')).toBeNull()
    unmountOwnedHost(nonResizable)

    const missingLeftWidth = mountWorkspaceHost({ showLeftWidth: false })
    expect(missingLeftWidth.root.querySelector('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__resize-reset')).toBeNull()
    expect(missingLeftWidth.root.querySelector('.adaptive-workspace-shell__panel--right .adaptive-workspace-shell__resize-reset')).not.toBeNull()
    unmountOwnedHost(missingLeftWidth)

    const tablet = mountWorkspaceHost({}, 1000)
    await nextTick()
    expect(tablet.root.querySelector('.adaptive-workspace-shell')?.getAttribute('data-viewport-mode')).toBe('tablet')
    expect(tablet.root.querySelector('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__resize-reset')).not.toBeNull()
    expect(tablet.root.querySelector('.adaptive-workspace-shell__panel--right.adaptive-workspace-shell__panel--overlay .adaptive-workspace-shell__resize-reset')).toBeNull()
    unmountOwnedHost(tablet)

    const compact = mountWorkspaceHost({}, 700)
    await nextTick()
    expect(compact.root.querySelector('.adaptive-workspace-shell__resize-reset')).toBeNull()
    unmountOwnedHost(compact)
  })

  it('releases its viewport and window listeners when the real Vue host unmounts', async () => {
    const addWindowListener = vi.spyOn(window, 'addEventListener')
    const removeWindowListener = vi.spyOn(window, 'removeEventListener')
    const owner = mountWorkspaceHost()
    await nextTick()
    const registrations = addWindowListener.mock.calls.filter(([type]) => type === 'keydown' || type === 'resize')

    expect(owner.viewport.activeListenerCount()).toBe(2)
    expect(registrations.some(([type]) => type === 'keydown')).toBe(true)
    expect(registrations.some(([type]) => type === 'resize')).toBe(true)

    unmountOwnedHost(owner)

    expect(owner.viewport.activeListenerCount()).toBe(0)
    for (const [type, listener] of registrations) {
      expect(removeWindowListener.mock.calls.some(([removedType, removedListener]) => removedType === type && removedListener === listener)).toBe(true)
    }
  })
})
