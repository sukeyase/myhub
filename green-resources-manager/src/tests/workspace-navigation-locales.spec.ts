import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'
import enApp from '../locales/en/app.json'
import jaApp from '../locales/ja/app.json'
import zhCNApp from '../locales/zh-CN/app.json'
import zhTWApp from '../locales/zh-TW/app.json'

const localeMessages = {
  'zh-CN': { app: zhCNApp },
  'zh-TW': { app: zhTWApp },
  en: { app: enApp },
  ja: { app: jaApp },
}

type LocaleCode = keyof typeof localeMessages
const navigationKeys = ['backToStart', 'failed', 'opening'] as const
type NavigationKey = typeof navigationKeys[number]

const expectedNavigationMessages: Record<LocaleCode, Record<NavigationKey, string>> = {
  'zh-CN': {
    backToStart: '返回起始页',
    opening: '正在打开…',
    failed: '无法打开，请重试。',
  },
  'zh-TW': {
    backToStart: '返回起始頁',
    opening: '正在開啟…',
    failed: '無法開啟，請重試。',
  },
  en: {
    backToStart: 'Back to start page',
    opening: 'Opening…',
    failed: 'Could not open. Please try again.',
  },
  ja: {
    backToStart: 'スタートページに戻る',
    opening: '開いています…',
    failed: '開けませんでした。もう一度お試しください。',
  },
}

const localeApps = [
  { locale: 'zh-CN', app: zhCNApp },
  { locale: 'zh-TW', app: zhTWApp },
  { locale: 'en', app: enApp },
  { locale: 'ja', app: jaApp },
] as const

function createOwnedI18n(locale: LocaleCode) {
  return createI18n({
    legacy: false,
    locale,
    messages: localeMessages,
  })
}

type OwnedI18n = ReturnType<typeof createOwnedI18n>

function withOwnedI18n<T>(locale: LocaleCode, exercise: (instance: OwnedI18n) => T): T {
  const instance = createOwnedI18n(locale)
  try {
    return exercise(instance)
  } finally {
    instance.dispose()
  }
}

describe('workspaceNavigation four-locale message contract', () => {
  it('contains exactly three nonempty strings without interpolation in every real locale', () => {
    const expectedKeys = [...navigationKeys].sort()

    for (const { locale, app } of localeApps) {
      const namespace = app.workspaceNavigation
      expect(Object.keys(namespace).sort(), `${locale} workspaceNavigation keys`).toEqual(expectedKeys)
      expect(Object.keys(namespace), `${locale} workspaceNavigation key count`).toHaveLength(3)

      for (const [key, value] of Object.entries(namespace)) {
        expect(value, `${locale} workspaceNavigation.${key}`).toBeTypeOf('string')
        expect(value.trim(), `${locale} workspaceNavigation.${key} must be nonempty`).not.toBe('')
        expect(value, `${locale} workspaceNavigation.${key} must not interpolate`).not.toMatch(/\{[^}]+\}/)
      }
    }
  })
})

describe('workspaceNavigation translates through real vue-i18n messages', () => {
  for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
    it(`${locale} returns the three approved literal messages without fallback`, () => {
      withOwnedI18n(locale, (instance) => {
        for (const key of navigationKeys) {
          const translated = instance.global.t(`app.workspaceNavigation.${key}`)
          expect(translated, `${locale} ${key}`).toBe(expectedNavigationMessages[locale][key])
          expect(translated, `${locale} ${key} must not expose a raw key`).not.toMatch(/^app\.workspaceNavigation\./)
          if (locale !== 'en') {
            expect(translated, `${locale} ${key} must not use English fallback`)
              .not.toBe(expectedNavigationMessages.en[key])
          }
        }
      })
    })
  }

  it('returns the active locale message after switching the real i18n locale', () => {
    withOwnedI18n('en', (instance) => {
      const key = 'backToStart'
      const messageKey = `app.workspaceNavigation.${key}`

      expect(instance.global.t(messageKey)).toBe(expectedNavigationMessages.en[key])
      instance.global.locale.value = 'ja'
      expect(instance.global.t(messageKey)).toBe(expectedNavigationMessages.ja[key])
    })
  })
})
