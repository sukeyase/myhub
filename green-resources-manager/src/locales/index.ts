import { createI18n } from 'vue-i18n'
import zhCN from './zh-CN'
import zhTW from './zh-TW'
import en from './en'
import ja from './ja'

const messages = {
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  'en': en,
  'ja': ja
}

export type MessageSchema = typeof zhCN

const detectSystemLanguage = (): string => {
  if (typeof navigator === 'undefined') {
    return 'zh-CN'
  }
  
  const systemLang = navigator.language || (navigator as any).userLanguage || 'zh-CN'
  
  if (systemLang.startsWith('zh-TW')) {
    return 'zh-TW'
  }
  if (systemLang.startsWith('zh-CN') || systemLang.startsWith('zh')) {
    return 'zh-CN'
  }
  if (systemLang.startsWith('ja')) {
    return 'ja'
  }
  if (systemLang.startsWith('en')) {
    return 'en'
  }
  
  return 'zh-CN'
}

const getSavedLanguage = (): string => {
  if (typeof window !== 'undefined') {
    return localStorage.getItem('app-language') || detectSystemLanguage()
  }
  return detectSystemLanguage()
}

// Phase 14 修复轮：移除手写的 I18n/createI18n 泛型标注（新增 categories 命名空间后
// 该显式泛型组合与 createI18n 重载的返回类型不再匹配）。
// 让 createI18n 依据 legacy: false 字面量自行推断组合式 API 实例类型，类型安全且零断言。
const i18n = createI18n({
  legacy: false,
  locale: getSavedLanguage(),
  fallbackLocale: 'zh-CN',
  messages,
  globalInjection: true
})

export default i18n

export const setLanguage = (lang: string): void => {
  if (typeof window !== 'undefined') {
    localStorage.setItem('app-language', lang)
    // Round 5B-Fix 2：四语言切换时同步 html lang（a11y / 浏览器语言相关选择器）
    document.documentElement.lang = lang
  }
  i18n.global.locale.value = lang as any
}

export const getCurrentLanguage = (): string => {
  return i18n.global.locale.value as string
}

export const availableLanguages = [
  { value: 'zh-CN', label: '简体中文' },
  { value: 'zh-TW', label: '繁體中文' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' }
]
