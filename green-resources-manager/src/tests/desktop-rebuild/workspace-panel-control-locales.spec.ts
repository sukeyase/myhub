import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref, type App, type PropType } from 'vue'
import AdaptiveWorkspaceShell from '../../components/ui-shell/AdaptiveWorkspaceShell.vue'
import i18n, { setLanguage } from '../../locales'

type SupportedLocale = 'zh-CN' | 'zh-TW' | 'en' | 'ja'
type PanelSide = 'left' | 'right'

interface PanelGoldens {
  label: string
  show: string
  collapse: string
  close: string
  resize: string
  restoreWidth: string
}

interface LocaleGoldens {
  left: PanelGoldens
  right: PanelGoldens
  backdrop: string
  restoreWidthTitle: string
  retry: string
}

/**
 * Fixed public text contracts from the approved design.
 * Keep these expected strings literal; do not derive them with the production translator.
 */
const LOCALE_GOLDENS: Record<SupportedLocale, LocaleGoldens> = {
  'zh-CN': {
    left: {
      label: '导航栏',
      show: '显示导航栏',
      collapse: '收起导航栏',
      close: '关闭导航栏',
      resize: '调整导航栏宽度',
      restoreWidth: '重置导航栏宽度',
    },
    right: {
      label: '详情栏',
      show: '显示详情栏',
      collapse: '收起详情栏',
      close: '关闭详情栏',
      resize: '调整详情栏宽度',
      restoreWidth: '重置详情栏宽度',
    },
    backdrop: '关闭已打开的侧栏',
    restoreWidthTitle: '重置宽度',
    retry: '重试',
  },
  'zh-TW': {
    left: {
      label: '導覽列',
      show: '顯示導覽列',
      collapse: '收合導覽列',
      close: '關閉導覽列',
      resize: '調整導覽列寬度',
      restoreWidth: '重設導覽列寬度',
    },
    right: {
      label: '詳細資料欄',
      show: '顯示詳細資料欄',
      collapse: '收合詳細資料欄',
      close: '關閉詳細資料欄',
      resize: '調整詳細資料欄寬度',
      restoreWidth: '重設詳細資料欄寬度',
    },
    backdrop: '關閉已開啟的側欄',
    restoreWidthTitle: '重設寬度',
    retry: '重試',
  },
  en: {
    left: {
      label: 'Navigation panel',
      show: 'Show Navigation panel',
      collapse: 'Collapse Navigation panel',
      close: 'Close Navigation panel',
      resize: 'Resize Navigation panel',
      restoreWidth: 'Reset Navigation panel width',
    },
    right: {
      label: 'Details panel',
      show: 'Show Details panel',
      collapse: 'Collapse Details panel',
      close: 'Close Details panel',
      resize: 'Resize Details panel',
      restoreWidth: 'Reset Details panel width',
    },
    backdrop: 'Close open panels',
    restoreWidthTitle: 'Reset width',
    retry: 'Retry',
  },
  ja: {
    left: {
      label: 'ナビゲーション',
      show: 'ナビゲーションを表示',
      collapse: 'ナビゲーションを折りたたむ',
      close: 'ナビゲーションを閉じる',
      resize: 'ナビゲーションの幅を調整',
      restoreWidth: 'ナビゲーションの幅をリセット',
    },
    right: {
      label: '詳細',
      show: '詳細を表示',
      collapse: '詳細を折りたたむ',
      close: '詳細を閉じる',
      resize: '詳細の幅を調整',
      restoreWidth: '詳細の幅をリセット',
    },
    backdrop: '開いているサイドバーを閉じる',
    restoreWidthTitle: '幅をリセット',
    retry: '再試行',
  },
}

const localeCases: Array<{
  locale: SupportedLocale
  golden: LocaleGoldens
  labels: { left: string; right: string }
}> = [
  { locale: 'zh-CN', golden: LOCALE_GOLDENS['zh-CN'], labels: { left: '导航栏', right: '详情栏' } },
  { locale: 'zh-TW', golden: LOCALE_GOLDENS['zh-TW'], labels: { left: '導覽列', right: '詳細資料欄' } },
  { locale: 'en', golden: LOCALE_GOLDENS.en, labels: { left: 'Navigation panel', right: 'Details panel' } },
  { locale: 'ja', golden: LOCALE_GOLDENS.ja, labels: { left: 'ナビゲーション', right: '詳細' } },
]

type ControlEvent =
  | { type: 'panel'; side: PanelSide; open: boolean }
  | { type: 'retry' }
  | { type: 'resize-start'; side: PanelSide }
  | { type: 'resize-update'; side: PanelSide; width: number }
  | { type: 'resize-commit'; side: PanelSide; width: number }

type HostOptions = Partial<{
  initialLeftOpen: boolean
  initialRightOpen: boolean
  overlayCloseRail: boolean
  resizable: boolean
  layoutPressure: boolean
  leftLabel: string
  rightLabel: string
  persistenceError: string
  persistenceRetryLabel: string
  leftWidthRem: number
  rightWidthRem: number
  leftWidthMinRem: number
  rightWidthMinRem: number
  leftWidthMaxRem: number
  rightWidthMaxRem: number
}>

interface AdaptiveWorkspaceShellHarnessProps {
  leftOpen: boolean
  rightOpen: boolean
  idPrefix: string
  overlayCloseRail: boolean
  resizable: boolean
  layoutPressure: boolean
  persistenceError: string
  leftWidthRem?: number
  rightWidthRem?: number
  leftWidthMinRem?: number
  rightWidthMinRem?: number
  leftWidthMaxRem?: number
  rightWidthMaxRem?: number
  leftLabel?: string
  rightLabel?: string
  persistenceRetryLabel?: string
  'onUpdate:leftOpen': (open: boolean) => void
  'onUpdate:rightOpen': (open: boolean) => void
  onResizeStart: (side: PanelSide) => void
  'onUpdate:left-width-rem': (width: number) => void
  'onUpdate:right-width-rem': (width: number) => void
  'onCommit:left-width-rem': (width: number) => void
  'onCommit:right-width-rem': (width: number) => void
  'onRetry:persistence': () => void
}

const WorkspaceControlHost = defineComponent({
  name: 'WorkspacePanelControlLocaleTestHost',
  props: {
    events: { type: Array as PropType<ControlEvent[]>, required: true },
    initialLeftOpen: { type: Boolean, default: true },
    initialRightOpen: { type: Boolean, default: false },
    overlayCloseRail: { type: Boolean, default: false },
    resizable: { type: Boolean, default: false },
    layoutPressure: { type: Boolean, default: false },
    leftLabel: String,
    rightLabel: String,
    persistenceError: { type: String, default: '' },
    persistenceRetryLabel: String,
    leftWidthRem: Number,
    rightWidthRem: Number,
    leftWidthMinRem: Number,
    rightWidthMinRem: Number,
    leftWidthMaxRem: Number,
    rightWidthMaxRem: Number,
  },
  setup(props) {
    const leftOpen = ref(props.initialLeftOpen)
    const rightOpen = ref(props.initialRightOpen)
    const leftWidth = ref(props.leftWidthRem)
    const rightWidth = ref(props.rightWidthRem)

    return () => {
      const shellProps: AdaptiveWorkspaceShellHarnessProps = {
        leftOpen: leftOpen.value,
        rightOpen: rightOpen.value,
        idPrefix: 'workspace-control-locale',
        overlayCloseRail: props.overlayCloseRail,
        resizable: props.resizable,
        layoutPressure: props.layoutPressure,
        persistenceError: props.persistenceError,
        leftWidthRem: leftWidth.value,
        rightWidthRem: rightWidth.value,
        leftWidthMinRem: props.leftWidthMinRem,
        rightWidthMinRem: props.rightWidthMinRem,
        leftWidthMaxRem: props.leftWidthMaxRem,
        rightWidthMaxRem: props.rightWidthMaxRem,
        'onUpdate:leftOpen': (open: boolean) => {
          props.events.push({ type: 'panel', side: 'left', open })
          leftOpen.value = open
        },
        'onUpdate:rightOpen': (open: boolean) => {
          props.events.push({ type: 'panel', side: 'right', open })
          rightOpen.value = open
        },
        onResizeStart: (side: PanelSide) => props.events.push({ type: 'resize-start', side }),
        'onUpdate:left-width-rem': (width: number) => {
          props.events.push({ type: 'resize-update', side: 'left', width })
          leftWidth.value = width
        },
        'onUpdate:right-width-rem': (width: number) => {
          props.events.push({ type: 'resize-update', side: 'right', width })
          rightWidth.value = width
        },
        'onCommit:left-width-rem': (width: number) => {
          props.events.push({ type: 'resize-commit', side: 'left', width })
        },
        'onCommit:right-width-rem': (width: number) => {
          props.events.push({ type: 'resize-commit', side: 'right', width })
        },
        'onRetry:persistence': () => props.events.push({ type: 'retry' }),
      }

      // Omit absent labels so the shell's public fallback contract is exercised.
      if (props.leftLabel !== undefined) shellProps.leftLabel = props.leftLabel
      if (props.rightLabel !== undefined) shellProps.rightLabel = props.rightLabel
      if (props.persistenceRetryLabel !== undefined) {
        shellProps.persistenceRetryLabel = props.persistenceRetryLabel
      }

      return h(AdaptiveWorkspaceShell, shellProps, {
        header: () => h('h1', 'Workspace controls'),
        left: () => h('nav', 'Navigation content'),
        main: () => h('article', 'Main content'),
        right: () => h('section', 'Details content'),
      })
    }
  },
})

interface ViewportQuery {
  listeners: Set<EventListenerOrEventListenerObject>
}

interface ViewportFixture {
  queries: ViewportQuery[]
  activeListenerCount(): number
}

interface OwnedMount {
  app: App | null
  root: HTMLDivElement
  events: ControlEvent[]
  viewport: ViewportFixture
  mountAttempted: boolean
  released: boolean
}

let previousLocale: typeof i18n.global.locale.value
let previousDocumentLanguage = ''
let previousSavedLanguage: string | null = null
let previousMatchMedia: PropertyDescriptor | undefined
const ownedMounts: OwnedMount[] = []

function installMatchMedia(width: number): ViewportFixture {
  const queries: ViewportQuery[] = []
  const matchMedia = ((query: string) => {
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
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => true,
    } as unknown as MediaQueryList
  }) as typeof window.matchMedia

  Object.defineProperty(window, 'matchMedia', { configurable: true, value: matchMedia })
  return {
    queries,
    activeListenerCount: () => queries.reduce((total, query) => total + query.listeners.size, 0),
  }
}

function cleanupError(message: string, errors: unknown[]): Error {
  const error = new Error(message) as Error & { errors: unknown[] }
  error.name = 'WorkspacePanelControlCleanupError'
  error.errors = errors
  return error
}

function releaseOwnedMount(owner: OwnedMount): void {
  if (owner.released) return
  owner.released = true

  const errors: unknown[] = []
  try {
    if (owner.mountAttempted && owner.app !== null) owner.app.unmount()
  } catch (error) {
    errors.push(error)
  }
  try {
    owner.root.remove()
  } catch (error) {
    errors.push(error)
  }
  if (owner.viewport.activeListenerCount() !== 0) {
    errors.push(new Error('The mounted shell retained an owned media-query listener'))
  }

  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw cleanupError('Workspace panel control host cleanup failed', errors)
}

function mountWorkspaceHost(options: HostOptions = {}, viewportWidth = 1280): OwnedMount {
  const viewport = installMatchMedia(viewportWidth)
  const root = document.createElement('div')
  document.body.appendChild(root)
  const events: ControlEvent[] = []
  const owner: OwnedMount = {
    app: null,
    root,
    events,
    viewport,
    mountAttempted: false,
    released: false,
  }
  ownedMounts.push(owner)

  try {
    owner.app = createApp(WorkspaceControlHost, { events, ...options })
    owner.mountAttempted = true
    owner.app.mount(root)
    return owner
  } catch (mountError) {
    try {
      releaseOwnedMount(owner)
    } catch (cleanupFailure) {
      const combined = new Error('Workspace panel control host mount and cleanup both failed') as Error & {
        mountError: unknown
        cleanupFailure: unknown
      }
      combined.mountError = mountError
      combined.cleanupFailure = cleanupFailure
      throw combined
    }
    throw mountError
  }
}

function requireElement<T extends Element>(root: ParentNode, selector: string, description: string): T {
  const element = root.querySelector<T>(selector)
  if (element === null) throw new Error('Expected ' + description)
  return element
}

function requireButton(root: ParentNode, selector: string, description: string): HTMLButtonElement {
  return requireElement<HTMLButtonElement>(root, selector, description)
}

function clickPublicButton(button: HTMLButtonElement): void {
  button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
}

function expectToggle(
  button: HTMLButtonElement,
  label: string,
  open: boolean,
  controls: string,
): void {
  expect(button.getAttribute('aria-label')).toBe(label)
  expect(button.getAttribute('aria-expanded')).toBe(String(open))
  expect(button.getAttribute('aria-controls')).toBe(controls)
}

beforeEach(() => {
  previousLocale = i18n.global.locale.value
  previousDocumentLanguage = document.documentElement.lang
  previousSavedLanguage = localStorage.getItem('app-language')
  previousMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')
})

afterEach(() => {
  const cleanupErrors: unknown[] = []
  for (const owner of ownedMounts.splice(0).reverse()) {
    try {
      releaseOwnedMount(owner)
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
    if (localStorage.getItem('app-language') === previousSavedLanguage) return
    if (previousSavedLanguage === null) localStorage.removeItem('app-language')
    else localStorage.setItem('app-language', previousSavedLanguage)
  })
  restore(() => { document.documentElement.lang = previousDocumentLanguage })
  restore(() => {
    if (previousMatchMedia === undefined) Reflect.deleteProperty(window, 'matchMedia')
    else Object.defineProperty(window, 'matchMedia', previousMatchMedia)
  })

  if (cleanupErrors.length === 1) throw cleanupErrors[0]
  if (cleanupErrors.length > 1) {
    throw cleanupError('Workspace panel control fixture cleanup failed', cleanupErrors)
  }
})

describe('AdaptiveWorkspaceShell public control locale contracts', () => {
  it.each(localeCases)(
    '$locale updates both controlled header toggles through public props and events',
    async ({ locale, golden, labels }) => {
      setLanguage(locale)
      const owner = mountWorkspaceHost({
        initialLeftOpen: true,
        initialRightOpen: false,
        leftLabel: labels.left,
        rightLabel: labels.right,
      })
      const leftToggle = requireButton(owner.root, '.adaptive-workspace-shell__toggle--left', 'left header toggle')
      const rightToggle = requireButton(owner.root, '.adaptive-workspace-shell__toggle--right', 'right header toggle')
      const leftId = 'workspace-control-locale-left-panel'
      const rightId = 'workspace-control-locale-right-panel'

      expectToggle(leftToggle, golden.left.collapse, true, leftId)
      expectToggle(rightToggle, golden.right.show, false, rightId)
      expect(requireElement<HTMLElement>(owner.root, '#' + leftId, 'the controlled left panel').getAttribute('aria-label'))
        .toBe(golden.left.label)
      expect(owner.root.querySelector('#' + rightId)).toBeNull()

      clickPublicButton(leftToggle)
      await nextTick()
      expectToggle(leftToggle, golden.left.show, false, leftId)
      expectToggle(rightToggle, golden.right.show, false, rightId)

      clickPublicButton(rightToggle)
      await nextTick()
      expectToggle(leftToggle, golden.left.show, false, leftId)
      expectToggle(rightToggle, golden.right.collapse, true, rightId)
      expect(requireElement<HTMLElement>(owner.root, '#' + rightId, 'the controlled right panel').getAttribute('aria-label'))
        .toBe(golden.right.label)

      clickPublicButton(leftToggle)
      await nextTick()
      clickPublicButton(rightToggle)
      await nextTick()
      expectToggle(leftToggle, golden.left.collapse, true, leftId)
      expectToggle(rightToggle, golden.right.show, false, rightId)
      expect(owner.events).toEqual([
        { type: 'panel', side: 'left', open: false },
        { type: 'panel', side: 'right', open: true },
        { type: 'panel', side: 'left', open: true },
        { type: 'panel', side: 'right', open: false },
      ])
    },
  )

  it.each(localeCases)(
    '$locale localizes both overlay close controls and the backdrop without changing side ownership',
    async ({ locale, golden }) => {
      setLanguage(locale)
      const owner = mountWorkspaceHost({
        initialLeftOpen: true,
        initialRightOpen: true,
        overlayCloseRail: true,
      }, 700)
      await nextTick()
      const leftClose = requireButton(
        owner.root,
        '.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close',
        'left overlay close button',
      )
      const rightClose = requireButton(
        owner.root,
        '.adaptive-workspace-shell__panel--right .adaptive-workspace-shell__overlay-close',
        'right overlay close button',
      )
      const backdrop = requireButton(owner.root, '.adaptive-workspace-shell__backdrop', 'overlay backdrop')

      expect(leftClose.getAttribute('aria-label')).toBe(golden.left.close)
      expect(leftClose.getAttribute('title')).toBe(golden.left.close)
      expect(rightClose.getAttribute('aria-label')).toBe(golden.right.close)
      expect(rightClose.getAttribute('title')).toBe(golden.right.close)
      expect(backdrop.getAttribute('aria-label')).toBe(golden.backdrop)

      clickPublicButton(leftClose)
      await nextTick()
      expect(owner.root.querySelector('.adaptive-workspace-shell__panel--left')).toBeNull()
      expect(owner.root.querySelector('.adaptive-workspace-shell__panel--right')).not.toBeNull()
      expect(owner.events).toEqual([{ type: 'panel', side: 'left', open: false }])

      const remainingBackdrop = requireButton(
        owner.root,
        '.adaptive-workspace-shell__backdrop',
        'backdrop for the remaining right panel',
      )
      expect(remainingBackdrop.getAttribute('aria-label')).toBe(golden.backdrop)
      clickPublicButton(remainingBackdrop)
      await nextTick()
      expect(owner.root.querySelector('.adaptive-workspace-shell__panel--right')).toBeNull()
      expect(owner.root.querySelector('.adaptive-workspace-shell__backdrop')).toBeNull()
      expect(owner.events).toEqual([
        { type: 'panel', side: 'left', open: false },
        { type: 'panel', side: 'right', open: false },
      ])
    },
  )

  it('updates the same mounted public controls from Simplified Chinese to English to Japanese', async () => {
    setLanguage('zh-CN')
    const owner = mountWorkspaceHost({ initialLeftOpen: true, initialRightOpen: false })
    const leftToggle = requireButton(owner.root, '.adaptive-workspace-shell__toggle--left', 'left header toggle')
    const rightToggle = requireButton(owner.root, '.adaptive-workspace-shell__toggle--right', 'right header toggle')

    expect(leftToggle.getAttribute('aria-label')).toBe('收起导航栏')
    expect(rightToggle.getAttribute('aria-label')).toBe('显示详情栏')

    setLanguage('en')
    await nextTick()
    expect(requireButton(owner.root, '.adaptive-workspace-shell__toggle--left', 'same left header toggle')).toBe(leftToggle)
    expect(leftToggle.getAttribute('aria-label')).toBe('Collapse Navigation panel')
    expect(rightToggle.getAttribute('aria-label')).toBe('Show Details panel')

    setLanguage('ja')
    await nextTick()
    expect(requireButton(owner.root, '.adaptive-workspace-shell__toggle--left', 'same left header toggle')).toBe(leftToggle)
    expect(leftToggle.getAttribute('aria-label')).toBe('ナビゲーションを折りたたむ')
    expect(rightToggle.getAttribute('aria-label')).toBe('詳細を表示')
  })

  it('keeps docked separator names and values while preserving both existing reset event contracts', async () => {
    setLanguage('zh-CN')
    const golden = LOCALE_GOLDENS['zh-CN']
    const owner = mountWorkspaceHost({
      resizable: true,
      initialLeftOpen: true,
      initialRightOpen: true,
      leftWidthRem: 18,
      rightWidthRem: 22,
      leftWidthMinRem: 12,
      leftWidthMaxRem: 30,
      rightWidthMinRem: 16,
      rightWidthMaxRem: 35,
    })
    const leftPanel = requireElement<HTMLElement>(owner.root, '.adaptive-workspace-shell__panel--left', 'docked left panel')
    const rightPanel = requireElement<HTMLElement>(owner.root, '.adaptive-workspace-shell__panel--right', 'docked right panel')
    const leftSeparator = requireElement<HTMLElement>(owner.root, '[data-workspace-panel="left"] [role="separator"]', 'left resize separator')
    const rightSeparator = requireElement<HTMLElement>(owner.root, '[data-workspace-panel="right"] [role="separator"]', 'right resize separator')

    expect(leftSeparator.getAttribute('aria-label')).toBe(golden.left.resize)
    expect(leftSeparator.getAttribute('aria-orientation')).toBe('vertical')
    expect(leftSeparator.getAttribute('aria-valuemin')).toBe('12')
    expect(leftSeparator.getAttribute('aria-valuemax')).toBe('30')
    expect(leftSeparator.getAttribute('aria-valuenow')).toBe('18')
    expect(rightSeparator.getAttribute('aria-label')).toBe(golden.right.resize)
    expect(rightSeparator.getAttribute('aria-orientation')).toBe('vertical')
    expect(rightSeparator.getAttribute('aria-valuemin')).toBe('16')
    expect(rightSeparator.getAttribute('aria-valuemax')).toBe('35')
    expect(rightSeparator.getAttribute('aria-valuenow')).toBe('22')

    const leftReset = requireButton(owner.root, '.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__resize-reset', 'left width reset')
    const rightReset = requireButton(owner.root, '.adaptive-workspace-shell__panel--right .adaptive-workspace-shell__resize-reset', 'right width reset')
    expect(leftReset.getAttribute('aria-label')).toBe(golden.left.restoreWidth)
    expect(rightReset.getAttribute('aria-label')).toBe(golden.right.restoreWidth)
    expect(leftReset.getAttribute('title')).toBe(golden.restoreWidthTitle)
    expect(rightReset.getAttribute('title')).toBe(golden.restoreWidthTitle)

    clickPublicButton(leftReset)
    await nextTick()
    expect(leftSeparator.getAttribute('aria-valuenow')).toBe('17.5')
    expect(rightSeparator.getAttribute('aria-valuenow')).toBe('22')
    expect(owner.root.querySelector('.adaptive-workspace-shell__panel--left')).not.toBeNull()
    expect(owner.root.querySelector('.adaptive-workspace-shell__panel--right')).not.toBeNull()
    expect(owner.events).toEqual([
      { type: 'resize-start', side: 'left' },
      { type: 'resize-update', side: 'left', width: 17.5 },
      { type: 'resize-commit', side: 'left', width: 17.5 },
    ])

    owner.events.length = 0
    clickPublicButton(rightReset)
    await nextTick()
    expect(rightSeparator.getAttribute('aria-valuenow')).toBe('20')
    expect(owner.root.querySelector('.adaptive-workspace-shell__panel--left')).toBe(leftPanel)
    expect(owner.root.querySelector('.adaptive-workspace-shell__panel--right')).toBe(rightPanel)
    expect(owner.events).toEqual([
      { type: 'resize-start', side: 'right' },
      { type: 'resize-update', side: 'right', width: 20 },
      { type: 'resize-commit', side: 'right', width: 20 },
    ])
  })

  it('uses the production retry fallback in all four locales without replacing the mounted host', async () => {
    setLanguage('zh-CN')
    const owner = mountWorkspaceHost({
      resizable: true,
      initialLeftOpen: true,
      initialRightOpen: false,
      persistenceError: 'Width could not be saved',
    })
    const leftToggle = requireButton(owner.root, '.adaptive-workspace-shell__toggle--left', 'left header toggle')
    const rightToggle = requireButton(owner.root, '.adaptive-workspace-shell__toggle--right', 'right header toggle')
    const retry = requireButton(
      owner.root,
      '.adaptive-workspace-shell__persistence-retry',
      'persistence retry button',
    )
    const status = requireElement<HTMLElement>(
      owner.root,
      '.adaptive-workspace-shell__persistence-error [role="status"]',
      'persistence status',
    )

    for (const { locale, golden } of localeCases) {
      if (locale !== 'zh-CN') {
        setLanguage(locale)
        await nextTick()
      }
      expect(leftToggle.getAttribute('aria-label')).toBe(golden.left.collapse)
      expect(rightToggle.getAttribute('aria-label')).toBe(golden.right.show)
      expect(requireElement<HTMLElement>(
        owner.root,
        '.adaptive-workspace-shell__panel--left',
        'left panel with its fallback label',
      ).getAttribute('aria-label')).toBe(golden.left.label)
      clickPublicButton(rightToggle)
      await nextTick()
      expect(rightToggle.getAttribute('aria-label')).toBe(golden.right.collapse)
      expect(requireElement<HTMLElement>(
        owner.root,
        '.adaptive-workspace-shell__panel--right',
        'right panel with its fallback label',
      ).getAttribute('aria-label')).toBe(golden.right.label)
      clickPublicButton(rightToggle)
      await nextTick()
      expect(rightToggle.getAttribute('aria-label')).toBe(golden.right.show)
      owner.events.length = 0

      expect(status.textContent).toBe('Width could not be saved')
      expect(retry.getAttribute('aria-label')).toBe(golden.retry)
      expect(retry.textContent?.trim()).toBe(golden.retry)
      clickPublicButton(retry)
      await nextTick()
      expect(owner.events).toEqual([{ type: 'retry' }])
      owner.events.length = 0
    }
  })

  it('preserves explicitly supplied panel and retry labels while localizing their surrounding controls', async () => {
    setLanguage('zh-CN')
    const options: HostOptions = {
      initialLeftOpen: true,
      initialRightOpen: true,
      resizable: true,
      leftLabel: 'Collections',
      rightLabel: '资源详情',
      persistenceError: 'Width could not be saved',
      persistenceRetryLabel: 'Try again',
      leftWidthRem: 18,
      rightWidthRem: 22,
    }
    const desktop = mountWorkspaceHost(options)
    const leftToggle = requireButton(desktop.root, '.adaptive-workspace-shell__toggle--left', 'left header toggle')
    const rightToggle = requireButton(desktop.root, '.adaptive-workspace-shell__toggle--right', 'right header toggle')

    expect(leftToggle.getAttribute('aria-label')).toBe('收起Collections')
    expect(rightToggle.getAttribute('aria-label')).toBe('收起资源详情')
    expect(requireElement<HTMLElement>(desktop.root, '.adaptive-workspace-shell__panel--left', 'left panel')
      .getAttribute('aria-label')).toBe('Collections')
    expect(requireElement<HTMLElement>(desktop.root, '.adaptive-workspace-shell__panel--right', 'right panel')
      .getAttribute('aria-label')).toBe('资源详情')
    expect(requireElement<HTMLElement>(desktop.root, '[data-workspace-panel="left"] [role="separator"]', 'left separator')
      .getAttribute('aria-label')).toBe('调整Collections宽度')
    expect(requireElement<HTMLElement>(desktop.root, '[data-workspace-panel="right"] [role="separator"]', 'right separator')
      .getAttribute('aria-label')).toBe('调整资源详情宽度')
    expect(requireButton(desktop.root, '.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__resize-reset', 'left reset')
      .getAttribute('aria-label')).toBe('重置Collections宽度')
    expect(requireButton(desktop.root, '.adaptive-workspace-shell__panel--right .adaptive-workspace-shell__resize-reset', 'right reset')
      .getAttribute('aria-label')).toBe('重置资源详情宽度')

    const retry = requireButton(desktop.root, '.adaptive-workspace-shell__persistence-retry', 'custom retry')
    expect(retry.getAttribute('aria-label')).toBe('Try again')
    expect(retry.textContent?.trim()).toBe('Try again')
    clickPublicButton(retry)
    await nextTick()
    expect(desktop.events).toEqual([{ type: 'retry' }])
    releaseOwnedMount(desktop)

    const compact = mountWorkspaceHost({ ...options, overlayCloseRail: true }, 700)
    await nextTick()
    const leftClose = requireButton(
      compact.root,
      '.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close',
      'custom left overlay close',
    )
    const rightClose = requireButton(
      compact.root,
      '.adaptive-workspace-shell__panel--right .adaptive-workspace-shell__overlay-close',
      'custom right overlay close',
    )
    const backdrop = requireButton(compact.root, '.adaptive-workspace-shell__backdrop', 'localized backdrop')
    expect(leftClose.getAttribute('aria-label')).toBe('关闭Collections')
    expect(leftClose.getAttribute('title')).toBe('关闭Collections')
    expect(rightClose.getAttribute('aria-label')).toBe('关闭资源详情')
    expect(rightClose.getAttribute('title')).toBe('关闭资源详情')
    expect(backdrop.getAttribute('aria-label')).toBe('关闭已打开的侧栏')
  })
})
