import { describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import appearanceManager from '../../composables/useAppearance'
import { DEFAULT_APPEARANCE } from '../../models/appearance'
import { ICON_KEYS } from '../../utils/iconRegistry'
import { FUTURE_THEME_ICON_KEYS } from '../../utils/themeAssetContract'

const themeRoot = resolve(process.cwd(), 'public/themes')
const allIconKeys = [...ICON_KEYS, ...FUTURE_THEME_ICON_KEYS]

function filesBelow(path: string): string[] {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const full = resolve(path, entry.name)
    return entry.isDirectory() ? filesBelow(full) : [full]
  })
}

const ROOT_ATTRIBUTE_NAMES = [
  'data-theme',
  'data-color-scheme',
  'data-theme-pack',
  'data-density',
  'data-radius',
  'data-shadow',
] as const

const ROOT_STYLE_PROPERTIES = [
  'color-scheme',
  'font-size',
  '--theme-background-image',
  '--theme-character-image',
  '--color-accent',
] as const

const THEME_STORAGE_KEY = 'butter-manager-theme'

function snapshotRoot(root: HTMLElement) {
  return {
    attributes: ROOT_ATTRIBUTE_NAMES.map(name => ({ name, value: root.getAttribute(name) })),
    styles: ROOT_STYLE_PROPERTIES.map(property => ({
      property,
      value: root.style.getPropertyValue(property),
      priority: root.style.getPropertyPriority(property),
    })),
  }
}

function samePropertyDescriptor(left: PropertyDescriptor | undefined, right: PropertyDescriptor | undefined): boolean {
  if (left === undefined || right === undefined) return left === right
  return left.configurable === right.configurable
    && left.enumerable === right.enumerable
    && left.value === right.value
    && left.writable === right.writable
    && left.get === right.get
    && left.set === right.set
}

function formatFailure(error: unknown): string {
  return error instanceof Error ? error.stack || error.message : String(error)
}

describe('A/B/D runtime theme assets', () => {
  it('contains every registered icon in each runtime directory', () => {
    for (const key of allIconKeys) {
      const aGroup = (FUTURE_THEME_ICON_KEYS as readonly string[]).includes(key) ? 'future' : 'core'
      expect(existsSync(resolve(themeRoot, 'a/icons', aGroup, `${key}.svg`)), `A ${key}`).toBe(true)
      expect(existsSync(resolve(themeRoot, 'b/icons', `${key}.svg`)), `B ${key}`).toBe(true)
      expect(existsSync(resolve(themeRoot, 'd/icons/compact', `${key}.svg`)), `D compact ${key}`).toBe(true)
      expect(existsSync(resolve(themeRoot, 'd/icons/decorated', `${key}.svg`)), `D decorated ${key}`).toBe(true)
    }
  })

  it('ships only runtime assets and uses canonical manifest ids', () => {
    for (const theme of ['a', 'b', 'd']) {
      const manifest = JSON.parse(readFileSync(resolve(themeRoot, theme, 'manifest.json'), 'utf8'))
      expect(manifest.id ?? manifest.theme).toBe(theme)
    }
    const forbidden = filesBelow(themeRoot).filter(path =>
      /(?:generate-assets|validate-assets|validation-report|README|(?:scale-)?preview)/i.test(path),
    )
    expect(forbidden).toEqual([])
  })

  it('contains every light/dark runtime background and D character panel', () => {
    for (const theme of ['a', 'b']) {
      expect(existsSync(resolve(themeRoot, `${theme}/raster/widescreen-light.png`))).toBe(true)
      expect(existsSync(resolve(themeRoot, `${theme}/raster/widescreen-dark.png`))).toBe(true)
    }
    for (const file of [
      'widescreen-background.png',
      'widescreen-dark.png',
      'right-character-panel-v2.png',
      'character-panel-night.png',
    ]) {
      expect(existsSync(resolve(themeRoot, 'd/raster', file)), file).toBe(true)
    }
  })

  it('rejects retired light without changing the active A appearance', () => {
    const root = document.documentElement
    const originalRootState = snapshotRoot(root)
    const storage = window.localStorage
    const originalStoredTheme = storage.getItem(THEME_STORAGE_KEY)
    const originalMatchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
    const originalStorageSetItemDescriptor = Object.getOwnPropertyDescriptor(storage, 'setItem')
    const originalStorageRemoveItemDescriptor = Object.getOwnPropertyDescriptor(storage, 'removeItem')
    const activeSystemListeners = new Set<EventListenerOrEventListenerObject>()
    const appearanceEvents: unknown[] = []
    let backgroundEventCount = 0
    let matchMediaCallCount = 0
    let addListenerCallCount = 0
    let removeListenerCallCount = 0
    let matchMediaCleanup: (() => void) | undefined
    let storageSetItemCleanup: (() => void) | undefined
    let storageRemoveItemCleanup: (() => void) | undefined
    let appearanceEventCleanup: (() => void) | undefined
    let backgroundEventCleanup: (() => void) | undefined
    const assertionFailure: { value?: unknown; caught: boolean } = { caught: false }
    const cleanupFailures: string[] = []
    const attemptCleanup = (label: string, action: () => void) => {
      try {
        action()
      } catch (error) {
        cleanupFailures.push(`${label}: ${formatFailure(error)}`)
      }
    }

    const addSystemListener = vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'change') {
        activeSystemListeners.add(listener)
        addListenerCallCount += 1
      }
    })
    const removeSystemListener = vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'change') {
        activeSystemListeners.delete(listener)
        removeListenerCallCount += 1
      }
    })
    const mediaQuery = {
      matches: false,
      media: '(prefers-color-scheme: dark)',
      onchange: null,
      addEventListener: addSystemListener,
      removeEventListener: removeSystemListener,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    } as MediaQueryList
    const backgroundEventListener = () => {
      backgroundEventCount += 1
    }
    const acceptedAppearance = {
      themeId: 'a',
      accent: '',
      density: 'comfortable',
      fontScale: 1,
      radius: 'medium',
      shadow: 'normal',
      background: {
        source: 'none',
        path: '',
        enabled: true,
        fit: 'cover',
        fixed: true,
        blur: 0,
        overlayOpacity: 0.45,
      },
    }

    try {
      appearanceManager.__resetForTest()
      const matchMediaSpy = vi.spyOn(window, 'matchMedia')
      matchMediaCleanup = () => matchMediaSpy.mockRestore()
      matchMediaSpy.mockImplementation(() => {
        matchMediaCallCount += 1
        return mediaQuery
      })
      const storageSetItemSpy = vi.spyOn(storage, 'setItem')
      storageSetItemCleanup = () => storageSetItemSpy.mockRestore()
      const storageRemoveItemSpy = vi.spyOn(storage, 'removeItem')
      storageRemoveItemCleanup = () => storageRemoveItemSpy.mockRestore()
      appearanceEventCleanup = appearanceManager.onAppearanceChanged(detail => appearanceEvents.push(detail))
      window.addEventListener('background-image-changed', backgroundEventListener)
      backgroundEventCleanup = () => window.removeEventListener('background-image-changed', backgroundEventListener)

      expect(appearanceManager.applyAppearance({ ...DEFAULT_APPEARANCE, themeId: 'd' })).toBe(true)
      expect(root.style.getPropertyValue('--theme-background-image'))
        .toContain('/themes/d/raster/widescreen-background.png')
      expect(root.style.getPropertyValue('--theme-character-image'))
        .toContain('/themes/d/raster/right-character-panel-v2.png')

      const [dayModeListener] = [...activeSystemListeners]
      expect(dayModeListener).toBeTypeOf('function')
      if (typeof dayModeListener === 'function') dayModeListener({ matches: true } as MediaQueryListEvent)
      else if (dayModeListener) dayModeListener.handleEvent({ matches: true } as MediaQueryListEvent)
      else throw new Error('D appearance did not register its system color-scheme listener')

      expect(root.style.getPropertyValue('--theme-background-image'))
        .toContain('/themes/d/raster/widescreen-dark.png')
      expect(root.style.getPropertyValue('--theme-character-image'))
        .toContain('/themes/d/raster/character-panel-night.png')

      expect(appearanceManager.applyThemeOnly('a')).toBe(true)
      expect(root.style.getPropertyValue('--theme-character-image')).toBe('')

      expect(appearanceManager.getAppearance()).toEqual(acceptedAppearance)
      expect(appearanceManager.getResolvedTheme()).toBe('light')
      expect(root.getAttribute('data-theme')).toBe('a')
      expect(root.getAttribute('data-color-scheme')).toBe('light')
      expect(root.getAttribute('data-theme-pack')).toBe('a')
      expect(root.getAttribute('data-density')).toBe('comfortable')
      expect(root.getAttribute('data-radius')).toBe('medium')
      expect(root.getAttribute('data-shadow')).toBe('normal')
      expect(root.style.getPropertyValue('color-scheme')).toBe('light')
      expect(root.style.getPropertyValue('font-size')).toBe('16px')
      expect(root.style.getPropertyValue('--theme-background-image'))
        .toContain('/themes/a/raster/widescreen-light.png')
      expect(root.style.getPropertyValue('--theme-character-image')).toBe('')
      expect(root.style.getPropertyValue('--color-accent')).toBe('')
      expect(storage.getItem(THEME_STORAGE_KEY)).toBe('a')
      expect(appearanceEvents).toHaveLength(3)
      expect(backgroundEventCount).toBe(0)
      expect(activeSystemListeners.size).toBe(1)

      const acceptedRootState = snapshotRoot(root)
      const acceptedStoredTheme = storage.getItem(THEME_STORAGE_KEY)
      const acceptedAppearanceEventCount = appearanceEvents.length
      const acceptedBackgroundEventCount = backgroundEventCount
      const acceptedMatchMediaCallCount = matchMediaCallCount
      const acceptedAddListenerCallCount = addListenerCallCount
      const acceptedRemoveListenerCallCount = removeListenerCallCount
      const acceptedSystemListeners = [...activeSystemListeners]
      const acceptedThemeSetCallCount = storageSetItemSpy.mock.calls
        .filter(([key]) => key === THEME_STORAGE_KEY).length
      const acceptedThemeRemoveCallCount = storageRemoveItemSpy.mock.calls
        .filter(([key]) => key === THEME_STORAGE_KEY).length

      expect(appearanceManager.applyThemeOnly('light')).toBe(false)

      expect(appearanceManager.getAppearance()).toEqual(acceptedAppearance)
      expect(appearanceManager.getResolvedTheme()).toBe('light')
      expect(snapshotRoot(root)).toEqual(acceptedRootState)
      expect(storage.getItem(THEME_STORAGE_KEY)).toBe(acceptedStoredTheme)
      expect(appearanceEvents).toHaveLength(acceptedAppearanceEventCount)
      expect(backgroundEventCount).toBe(acceptedBackgroundEventCount)
      expect(matchMediaCallCount).toBe(acceptedMatchMediaCallCount)
      expect(addListenerCallCount).toBe(acceptedAddListenerCallCount)
      expect(removeListenerCallCount).toBe(acceptedRemoveListenerCallCount)
      expect([...activeSystemListeners]).toEqual(acceptedSystemListeners)
      expect(storageSetItemSpy.mock.calls.filter(([key]) => key === THEME_STORAGE_KEY))
        .toHaveLength(acceptedThemeSetCallCount)
      expect(storageRemoveItemSpy.mock.calls.filter(([key]) => key === THEME_STORAGE_KEY))
        .toHaveLength(acceptedThemeRemoveCallCount)
      expect(activeSystemListeners.size).toBe(1)
    } catch (error) {
      assertionFailure.value = error
      assertionFailure.caught = true
    } finally {
      attemptCleanup('dispose the owned appearance listener', () => {
        appearanceManager.dispose()
        if (activeSystemListeners.size !== 0) {
          throw new Error(`expected no active system listeners after dispose; found ${activeSystemListeners.size}`)
        }
      })
      attemptCleanup('reset the owned appearance manager', () => appearanceManager.__resetForTest())
      if (appearanceEventCleanup) {
        attemptCleanup('remove the appearance event observer', appearanceEventCleanup)
      }
      if (backgroundEventCleanup) {
        attemptCleanup('remove the background event observer', backgroundEventCleanup)
      }
      if (matchMediaCleanup) attemptCleanup('restore the matchMedia spy', matchMediaCleanup)
      if (storageSetItemCleanup) attemptCleanup('restore the theme-key setItem spy', storageSetItemCleanup)
      if (storageRemoveItemCleanup) attemptCleanup('restore the theme-key removeItem spy', storageRemoveItemCleanup)
      attemptCleanup('verify the matchMedia descriptor', () => {
        const restoredDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
        if (!samePropertyDescriptor(originalMatchMediaDescriptor, restoredDescriptor)) {
          throw new Error('window.matchMedia descriptor was not restored')
        }
      })
      attemptCleanup('verify the storage setItem descriptor', () => {
        const restoredDescriptor = Object.getOwnPropertyDescriptor(storage, 'setItem')
        if (!samePropertyDescriptor(originalStorageSetItemDescriptor, restoredDescriptor)) {
          throw new Error('window.localStorage.setItem descriptor was not restored')
        }
      })
      attemptCleanup('verify the storage removeItem descriptor', () => {
        const restoredDescriptor = Object.getOwnPropertyDescriptor(storage, 'removeItem')
        if (!samePropertyDescriptor(originalStorageRemoveItemDescriptor, restoredDescriptor)) {
          throw new Error('window.localStorage.removeItem descriptor was not restored')
        }
      })
      for (const { name, value } of originalRootState.attributes) {
        attemptCleanup(`restore root attribute ${name}`, () => {
          if (value === null) root.removeAttribute(name)
          else root.setAttribute(name, value)
        })
      }
      for (const { property, value, priority } of originalRootState.styles) {
        attemptCleanup(`restore root style ${property}`, () => {
          if (value === '') root.style.removeProperty(property)
          else root.style.setProperty(property, value, priority)
        })
      }
      attemptCleanup('restore the appearance theme storage key', () => {
        if (originalStoredTheme === null) storage.removeItem(THEME_STORAGE_KEY)
        else storage.setItem(THEME_STORAGE_KEY, originalStoredTheme)
      })
    }

    if (assertionFailure.caught) {
      if (cleanupFailures.length === 0) throw assertionFailure.value
      throw new Error([
        `Primary assertion failure:\n${formatFailure(assertionFailure.value)}`,
        `Cleanup failures:\n${cleanupFailures.join('\n')}`,
      ].join('\n'))
    }
    if (cleanupFailures.length > 0) throw new Error(`Cleanup failures:\n${cleanupFailures.join('\n')}`)
  })

  it('keeps A/B/D and batch-import labels aligned across all four locales', () => {
    for (const locale of ['en', 'ja', 'zh-CN', 'zh-TW']) {
      const settings = JSON.parse(readFileSync(resolve(process.cwd(), `src/locales/${locale}/settings.json`), 'utf8'))
      const nav = JSON.parse(readFileSync(resolve(process.cwd(), `src/locales/${locale}/nav.json`), 'utf8'))
      for (const theme of ['a', 'b', 'd']) expect(settings.theme[theme]).toBeTypeOf('string')
      expect(nav.batchImport).toBeTypeOf('string')
      expect(nav.batchImport.trim()).not.toBe('')
    }
  })
})
