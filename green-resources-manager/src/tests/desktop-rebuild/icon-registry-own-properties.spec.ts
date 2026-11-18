import { afterEach, describe, expect, it } from 'vitest'
import { createApp, defineComponent, h, nextTick, reactive } from 'vue'
import AppIcon from '../../components/common/AppIcon.vue'
import {
  ICON_REGISTRY,
  getIconDefinition,
  isIconKey,
  isIconRenderingEnabled,
  resolveIconKey,
  resolveIconSize,
  setIconRenderingEnabled,
} from '../../utils/iconRegistry'

const inheritedNames = ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']
const inheritedInputs = [
  ...inheritedNames,
  ...inheritedNames.map((name) => `icon:${name}`),
]

type IconHarnessState = { name: string; size: string | number }
type OwnedApp = { unmount(): void }

const ownedApps: Array<{ app: OwnedApp; host: HTMLDivElement }> = []
let previousRenderingEnabled: boolean | undefined

function enableRenderingForComponentCase(): void {
  if (previousRenderingEnabled === undefined) {
    previousRenderingEnabled = isIconRenderingEnabled()
  }
  setIconRenderingEnabled(true)
}

function mountOwnedAppIcon(initial: Partial<IconHarnessState> & { name: string }): {
  state: IconHarnessState
  host: HTMLDivElement
} {
  const state = reactive<IconHarnessState>({
    name: initial.name,
    size: initial.size ?? 20,
  })
  const Root = defineComponent({
    name: 'IconRegistryOwnPropertiesTestHost',
    setup() {
      return () => h(AppIcon, { name: state.name, size: state.size })
    },
  })
  const app = createApp(Root)
  const host = document.createElement('div')

  // Record the actual app and owned host before mount so afterEach can clean a
  // partially mounted tree if Vue reports a render error.
  ownedApps.push({ app, host })
  document.body.appendChild(host)

  // A render error reported during initial public mount leaves the App
  // instance available for afterEach to unmount. Restore the caller's handler
  // before rethrowing the original error so later updates use normal handling.
  const originalErrorHandler = app.config.errorHandler
  let didCaptureMountError = false
  let capturedMountError: unknown
  app.config.errorHandler = (error) => {
    if (!didCaptureMountError) {
      didCaptureMountError = true
      capturedMountError = error
    }
  }
  try {
    app.mount(host)
  } finally {
    app.config.errorHandler = originalErrorHandler
  }
  if (didCaptureMountError) throw capturedMountError

  return { state, host }
}

afterEach(() => {
  let cleanupError: unknown
  try {
    while (ownedApps.length > 0) {
      const owned = ownedApps.pop()!
      try {
        owned.app.unmount()
      } catch (error) {
        cleanupError ??= error
      } finally {
        owned.host.remove()
      }
    }
  } finally {
    if (previousRenderingEnabled !== undefined) {
      const previous = previousRenderingEnabled
      previousRenderingEnabled = undefined
      setIconRenderingEnabled(previous)
    }
  }
  if (cleanupError !== undefined) throw cleanupError
})

describe('iconRegistry own-property fallback', () => {
  it('rejects inherited property names and their icon: forms as direct keys', () => {
    for (const input of inheritedInputs) {
      expect(resolveIconKey(input), `inherited icon input ${input}`).toBe('placeholder')
      expect(isIconKey(input), `inherited icon input ${input}`).toBe(false)
    }
  })

  it('returns the actual placeholder definition for inherited property names', () => {
    const placeholder = ICON_REGISTRY.placeholder
    expect(placeholder.nodes.length).toBeGreaterThan(0)

    for (const input of inheritedInputs) {
      expect(getIconDefinition(input), `inherited definition input ${input}`).toBe(placeholder)
    }
  })

  it('falls back to finite default size for inherited size names, including trimmed input', () => {
    const sizeInputs = [
      ...inheritedNames,
      ' toString ',
      ' constructor ',
      ' __proto__ ',
    ]

    for (const input of sizeInputs) {
      const size = resolveIconSize(input)
      expect(Number.isFinite(size), `size for inherited input ${input}`).toBe(true)
      expect(size, `size for inherited input ${input}`).toBe(20)
    }
  })

  it('renders an inherited name as placeholder and updates to a known icon', async () => {
    enableRenderingForComponentCase()
    const { state, host } = mountOwnedAppIcon({ name: 'constructor' })

    const initialSvg = host.querySelector('svg')
    expect(initialSvg).not.toBeNull()
    expect(initialSvg?.getAttribute('data-icon-key')).toBe('placeholder')
    expect(initialSvg?.classList.contains('app-icon--placeholder')).toBe(true)
    expect(initialSvg?.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(initialSvg?.querySelector('circle[cx="12"][cy="12"][r]')).not.toBeNull()
    expect(initialSvg?.textContent).toBe('')
    expect(host.textContent).not.toContain('constructor')
    expect(initialSvg?.querySelector('script, foreignObject, img, text')).toBeNull()

    state.name = 'home'
    await nextTick()

    const updatedSvg = host.querySelector('svg')
    expect(host.querySelectorAll('svg')).toHaveLength(1)
    expect(updatedSvg?.getAttribute('data-icon-key')).toBe('home')
    expect(updatedSvg?.classList.contains('app-icon--home')).toBe(true)
    expect(updatedSvg?.getAttribute('viewBox')).toBe('0 0 24 24')
  })

  it('renders an inherited size as 20 and updates to the xl size', async () => {
    enableRenderingForComponentCase()
    const { state, host } = mountOwnedAppIcon({ name: 'home', size: 'constructor' })

    const initialSvg = host.querySelector('svg')
    expect(initialSvg?.getAttribute('width')).toBe('20')
    expect(initialSvg?.getAttribute('height')).toBe('20')

    state.size = 'xl'
    await nextTick()

    const updatedSvg = host.querySelector('svg')
    expect(updatedSvg?.getAttribute('width')).toBe('24')
    expect(updatedSvg?.getAttribute('height')).toBe('24')
  })

  it('preserves canonical, alias, legacy, and ordinary unknown parsing controls', () => {
    const controls: Array<{ input: string; key: string; direct: boolean }> = [
      { input: 'home', key: 'home', direct: true },
      { input: 'icon:HOME', key: 'home', direct: true },
      { input: 'games', key: 'game', direct: false },
      { input: '游戏', key: 'game', direct: false },
      { input: String.fromCodePoint(0x1F3E0), key: 'home', direct: false },
    ]

    for (const control of controls) {
      expect(resolveIconKey(control.input), `control input ${control.input}`).toBe(control.key)
      expect(isIconKey(control.input), `direct-key control ${control.input}`).toBe(control.direct)
    }

    const unknownInputs = ['../../etc/passwd', '<img src=x onerror=alert(1)>', 'home\u200B']
    for (const input of unknownInputs) {
      expect(resolveIconKey(input), `unknown control input ${input}`).toBe('placeholder')
      expect(isIconKey(input), `unknown control input ${input}`).toBe(false)
    }
  })
})
