import { describe, expect, it, vi } from 'vitest'

const APP_LANGUAGE_KEY = 'app-language'

type LocaleModule = typeof import('../../locales')
type LocaleI18nInstance = LocaleModule['default']

interface LocaleBootstrapFixture {
  setNavigatorLanguage(language: string): void
  setSavedLanguage(language: string | null): void
  importFreshLocale(): Promise<LocaleModule>
}

interface FixtureFailure {
  stage: string
  error: unknown
}

class LocaleBootstrapFixtureFailure extends Error {
  readonly firstFailure: unknown
  readonly laterFailures: readonly FixtureFailure[]

  constructor(failures: readonly FixtureFailure[]) {
    super(`Locale bootstrap fixture had multiple failures; first stage: ${failures[0].stage}`)
    this.name = 'LocaleBootstrapFixtureFailure'
    this.firstFailure = failures[0].error
    this.laterFailures = failures.slice(1)
  }
}

async function withLocaleBootstrapFixture(run: (fixture: LocaleBootstrapFixture) => Promise<void>): Promise<void> {
  const originalNavigatorLanguage = Object.getOwnPropertyDescriptor(navigator, 'language')
  const originalSavedLanguage = localStorage.getItem(APP_LANGUAGE_KEY)
  const createdI18nInstances: LocaleI18nInstance[] = []
  const failures: FixtureFailure[] = []

  const attempt = (stage: string, operation: () => void): void => {
    try {
      operation()
    } catch (error) {
      failures.push({ stage, error })
    }
  }

  const fixture: LocaleBootstrapFixture = {
    setNavigatorLanguage(language) {
      const currentOwnDescriptor = Object.getOwnPropertyDescriptor(navigator, 'language')
      if (currentOwnDescriptor && currentOwnDescriptor.configurable !== true) {
        throw new Error('Cannot safely override the own navigator.language descriptor in happy-dom')
      }

      Object.defineProperty(navigator, 'language', {
        configurable: true,
        enumerable: currentOwnDescriptor?.enumerable ?? true,
        value: language,
        writable: false,
      })
    },
    setSavedLanguage(language) {
      if (language === null) localStorage.removeItem(APP_LANGUAGE_KEY)
      else localStorage.setItem(APP_LANGUAGE_KEY, language)
    },
    async importFreshLocale() {
      vi.resetModules()
      const localeModule = await import('../../locales')
      createdI18nInstances.push(localeModule.default)
      return localeModule
    },
  }

  try {
    await run(fixture)
  } catch (error) {
    failures.push({ stage: 'test body', error })
  }

  for (const [index, instance] of createdI18nInstances.entries()) {
    attempt(`dispose i18n instance ${index + 1}`, () => instance.dispose())
  }

  attempt('restore navigator.language own descriptor', () => {
    if (originalNavigatorLanguage === undefined) {
      if (!Reflect.deleteProperty(navigator, 'language')) {
        throw new Error('Could not remove the temporary own navigator.language property')
      }
    } else {
      Object.defineProperty(navigator, 'language', originalNavigatorLanguage)
    }
  })

  attempt('restore app-language storage key', () => {
    if (originalSavedLanguage === null) localStorage.removeItem(APP_LANGUAGE_KEY)
    else localStorage.setItem(APP_LANGUAGE_KEY, originalSavedLanguage)
  })

  attempt('reset imported modules', () => vi.resetModules())

  if (failures.length === 1) throw failures[0].error
  if (failures.length > 1) throw new LocaleBootstrapFixtureFailure(failures)
}

function expectInitialLanguage(locale: LocaleModule, expected: string): void {
  expect(locale.default.global.locale.value).toBe(expected)
  expect(locale.getCurrentLanguage()).toBe(expected)
}

describe('system language bootstrap public contract', () => {
  it('initializes to zh-TW from navigator.language when app-language is absent', async () => {
    await withLocaleBootstrapFixture(async (fixture) => {
      fixture.setNavigatorLanguage('zh-TW')
      fixture.setSavedLanguage(null)

      const locale = await fixture.importFreshLocale()
      expectInitialLanguage(locale, 'zh-TW')
    })
  })

  it('initializes to zh-CN from navigator.language when app-language is absent', async () => {
    await withLocaleBootstrapFixture(async (fixture) => {
      fixture.setNavigatorLanguage('zh-CN')
      fixture.setSavedLanguage(null)

      const locale = await fixture.importFreshLocale()
      expectInitialLanguage(locale, 'zh-CN')
    })
  })

  it('initializes English and Japanese from their system-language control cases', async () => {
    await withLocaleBootstrapFixture(async (fixture) => {
      const controls = [
        { systemLanguage: 'en-US', expected: 'en' },
        { systemLanguage: 'ja-JP', expected: 'ja' },
      ] as const

      for (const control of controls) {
        fixture.setNavigatorLanguage(control.systemLanguage)
        fixture.setSavedLanguage(null)

        const locale = await fixture.importFreshLocale()
        expectInitialLanguage(locale, control.expected)
      }
    })
  })

  it('keeps the saved language ahead of the system language at initialization', async () => {
    await withLocaleBootstrapFixture(async (fixture) => {
      fixture.setNavigatorLanguage('zh-TW')
      fixture.setSavedLanguage('ja')

      const locale = await fixture.importFreshLocale()
      expectInitialLanguage(locale, 'ja')
    })
  })
})
