/**
 * 第23阶段 23A-02｜首页搜索入口与规范搜索路由接线 — 定向测试
 *
 * 覆盖（对应任务目标 1～22）：
 *   1. 前后空白 trim；2/3. 纯空白不导航且不产生空 query（router.push 0 次）；
 *   4. 有效中文关键词生成规范搜索路由；5. 日文与 Unicode 关键词保持完整；
 *   6. 128 个 UTF-16 code units 正常导航；7. 129 个普通字符截断到 128；
 *   8. 第 128 位处于代理对中间时退到 127，不产生半代理对；
 *   9. router.push 实参与 buildSearchLocation 返回对象严格相等；
 *   10. 不使用 navigateTo('search')；11. 首页 searchQuery IPC 调用 0 次；
 *   12. 不导入 useGlobalSearch；13. 重复导航错误静默处理，不附加随机参数；
 *   14. 普通导航拒绝被捕获，输入保留且不回退 home；15. 不产生未处理 Promise rejection；
 *   16. HomeView 集成后页面仍恰好一个 AppPageHeader；17. HomeWorkspaceShell header 所有权不变；
 *   18. Enter 和提交按钮走同一提交路径；19. 空输入提交后焦点语义正确；
 *   20. 四语言键树一致；21. 新增源码零 any/as any/unknown as X/@ts-ignore/@ts-nocheck；
 *   22. 不出现 Emoji 正式图标。
 *
 * 全部只访问 mock router / 内存 i18n / mock electronAPI，不访问真实 SaveData 或真实 database.db。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { RouteLocationRaw } from 'vue-router'

import { useHomeSearchNavigation, HOME_SEARCH_KEYWORD_MAX_CODE_UNITS } from '../composables/useHomeSearchNavigation'
import { buildSearchLocation } from '../utils/searchQueryRoute'
import AppSearchField from '../components/common/AppSearchField.vue'
import HomeSearchBar from '../components/home/HomeSearchBar.vue'
import HomeView from '../pages/HomeView.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import zhCNHome from '../locales/zh-CN/home.json'
import zhTWHome from '../locales/zh-TW/home.json'
import enHome from '../locales/en/home.json'
import jaHome from '../locales/ja/home.json'

const originalLanguage = getCurrentLanguage()

const EMOJI_RE =
  /[🌀-🫿☀-➿⌀-⏿⭐⭕❤✂-➰🀀-🀯🂠-🃿🄀-🙏🚀-🛿🤀-🧿🨀-🩯🩰-🫿]/u

function makePush() {
  return vi.fn(async (_to: RouteLocationRaw): Promise<unknown> => undefined)
}

beforeEach(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  setLanguage(originalLanguage)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// 一、useHomeSearchNavigation：关键词清洗 + 规范路由构造 + 导航失败处理（纯单元）
// ---------------------------------------------------------------------------

describe('useHomeSearchNavigation 关键词清洗与规范路由', () => {
  it('前后空白被 trim', () => {
    const api = useHomeSearchNavigation({ push: makePush() })
    expect(api.normalizeKeyword('  塞尔达  ').value).toBe('塞尔达')
    expect(api.normalizeKeyword('\t 塞尔达 \n').value).toBe('塞尔达')
    expect(api.normalizeKeyword('  ').value).toBe('')
  })

  it('纯空白不导航，router.push 0 次', async () => {
    const push = makePush()
    const api = useHomeSearchNavigation({ push })
    const outcome = await api.submitKeyword('   \t  ')
    expect(outcome).toEqual({ status: 'empty' })
    expect(push).not.toHaveBeenCalled()
  })

  it('纯空白不产生空 query', async () => {
    const push = makePush()
    const api = useHomeSearchNavigation({ push })
    expect(api.normalizeKeyword('   ')).toEqual({ value: '', truncated: false })
    await api.submitKeyword('   ')
    // 不导航，因此不产生任何（空）query
    expect(push).not.toHaveBeenCalled()
  })

  it('有效中文关键词生成规范搜索路由', async () => {
    const push = makePush()
    const api = useHomeSearchNavigation({ push })
    const outcome = await api.submitKeyword('塞尔达')
    expect(outcome).toEqual({ status: 'navigated', truncated: false })
    expect(push).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith({ name: 'search', query: { keyword: '塞尔达' } })
  })

  it('日文和 Unicode 关键词保持完整', async () => {
    const push = makePush()
    const api = useHomeSearchNavigation({ push })
    const japanese = '日本語カフェ'
    await api.submitKeyword(japanese)
    expect(push).toHaveBeenCalledWith({ name: 'search', query: { keyword: japanese } })
    // 含代理对（非 Emoji 扩展汉字 U+20000）的 Unicode 关键词保持完整
    const push2 = makePush()
    const api2 = useHomeSearchNavigation({ push: push2 })
    const astral = '音楽' + '\u{20000}'
    await api2.submitKeyword(astral)
    expect(push2).toHaveBeenCalledWith({ name: 'search', query: { keyword: astral } })
  })

  it('128 个 UTF-16 code units 正常导航', async () => {
    const push = makePush()
    const api = useHomeSearchNavigation({ push })
    const kw = 'a'.repeat(128)
    const outcome = await api.submitKeyword(kw)
    expect(outcome).toEqual({ status: 'navigated', truncated: false })
    expect(push).toHaveBeenCalledWith({ name: 'search', query: { keyword: kw } })
  })

  it('129 个普通字符截断到 128', () => {
    const api = useHomeSearchNavigation({ push: makePush() })
    const norm = api.normalizeKeyword('a'.repeat(129))
    expect(norm.value).toBe('a'.repeat(128))
    expect(norm.value.length).toBe(128)
    expect(norm.truncated).toBe(true)
  })

  it('第 128 位处于代理对中间时退到 127，不产生半代理对', () => {
    const api = useHomeSearchNavigation({ push: makePush() })
    const prefix = 'a'.repeat(127) // 索引 0..126
    const pair = '\uD83D\uDE00' // 代理对跨索引 127（高）与 128（低）
    const input = prefix + pair + 'b' // 长度 130
    const norm = api.normalizeKeyword(input)
    expect(norm.value.length).toBe(127)
    expect(norm.value).toBe(prefix)
    expect(norm.truncated).toBe(true)
    // 不产生半个代理对：最后一个 code unit 不是高代理项
    const last = norm.value.charCodeAt(norm.value.length - 1)
    expect(last >= 0xd800 && last <= 0xdbff).toBe(false)
  })

  it('router.push 实参与 buildSearchLocation 返回对象严格相等（无附加参数）', async () => {
    const push = makePush()
    const api = useHomeSearchNavigation({ push })
    await api.submitKeyword('塞尔达')
    expect(push).toHaveBeenCalledTimes(1)
    expect(push.mock.calls[0][0]).toEqual(buildSearchLocation({ keyword: '塞尔达' }))
    // 无时间戳/随机数等附加字段
    expect(push.mock.calls[0][0]).toEqual({ name: 'search', query: { keyword: '塞尔达' } })
  })

  it('重复导航错误静默处理，不附加随机参数', async () => {
    const dupErr = new Error('duplicated navigation')
    dupErr.name = 'NavigationDuplicated'
    const push = vi.fn(async (_to: RouteLocationRaw): Promise<unknown> => { throw dupErr })
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const api = useHomeSearchNavigation({ push })
    const outcome = await api.submitKeyword('塞尔达')
    expect(outcome).toEqual({ status: 'duplicated', truncated: false })
    expect(push).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith({ name: 'search', query: { keyword: '塞尔达' } })
    // 重复导航静默：无受控警告、无附加参数
    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('普通导航拒绝被捕获，停留首页且不回退 home', async () => {
    const push = vi.fn(async (_to: RouteLocationRaw): Promise<unknown> => { throw new Error('boom') })
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const api = useHomeSearchNavigation({ push })
    const outcome = await api.submitKeyword('塞尔达')
    expect(outcome).toEqual({ status: 'failed', truncated: false })
    // 只尝试一次导航，且实参是搜索路由而非 {name:'home'}；失败后不再导航回 home
    expect(push).toHaveBeenCalledTimes(1)
    expect(push.mock.calls[0][0]).toEqual({ name: 'search', query: { keyword: '塞尔达' } })
    expect(warnSpy).toHaveBeenCalledTimes(1)
  })

  it('不产生未处理 Promise rejection（拒绝被捕获为 failed 结果）', async () => {
    const push = vi.fn(async (_to: RouteLocationRaw): Promise<unknown> => { throw new Error('boom') })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const api = useHomeSearchNavigation({ push })
    await expect(api.submitKeyword('x')).resolves.toEqual({ status: 'failed', truncated: false })
  })
})

// ---------------------------------------------------------------------------
// 二、禁止行为源码门禁（不复制执行链 / 不手写路由 / 不接触 IPC）
// ---------------------------------------------------------------------------

describe('禁止行为源码门禁', () => {
  it('不使用 navigateTo("search")，不手写搜索路由', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/composables/useHomeSearchNavigation.ts'), 'utf-8')
    expect(src).not.toContain('useNavigation')
    expect(src).not.toContain('navigateTo')
    expect(src).not.toContain("name: 'search'")
    expect(src).toContain('buildSearchLocation')
    // 实参与 buildSearchLocation 返回值同一引用：const location = ... 后直接 push(location)
    expect(src).toContain('const location = buildSearchLocation')
    expect(src).toContain('router.push(location)')
  })

  it('不导入 useGlobalSearch，不复制 SearchView 执行链', () => {
    for (const rel of ['src/composables/useHomeSearchNavigation.ts', 'src/components/home/HomeSearchBar.vue']) {
      const src = readFileSync(resolve(process.cwd(), rel), 'utf-8')
      expect(src).not.toContain('useGlobalSearch')
      expect(src).not.toContain('parseSearchQuery')
      expect(src).not.toContain('applyConditions')
      expect(src).not.toContain('electronAPI')
    }
  })

  it('新增源码零类型逃逸（六类禁用模式均为零）', () => {
    const join = (head: string, tail: string) => head + tail
    const forbidden = [
      join('any', '[]'),
      join(':', ' any'),
      join('as ', 'any'),
      join('unknown ', 'as'),
      join('@ts-', 'ignore'),
      join('@ts-', 'nocheck'),
    ]
    const files = [
      'src/composables/useHomeSearchNavigation.ts',
      'src/components/home/HomeSearchBar.vue',
    ]
    for (const rel of files) {
      const src = readFileSync(resolve(process.cwd(), rel), 'utf-8')
      expect(forbidden.filter((n) => src.includes(n))).toEqual([])
    }
    // HomeView.vue 仅校验本轮新增的搜索方法区块（既有文件含历史 any，不整文件扫描）
    const home = readFileSync(resolve(process.cwd(), 'src/pages/HomeView.vue'), 'utf-8')
    const start = home.indexOf('async handleSearchSubmit')
    const end = home.indexOf('openBatchImport()')
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    expect(forbidden.filter((n) => home.slice(start, end).includes(n))).toEqual([])
    // 本测试文件自身代码区段
    const selfSource = readFileSync(resolve(process.cwd(), 'src/tests/round23-home-search-route.spec.ts'), 'utf-8')
    const codeStart = selfSource.indexOf('import {')
    expect(codeStart).toBeGreaterThanOrEqual(0)
    expect(forbidden.filter((n) => selfSource.slice(codeStart).includes(n))).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// 三、HomeView 集成 + HomeSearchBar 组件
// ---------------------------------------------------------------------------

function installElectronApi() {
  const api = {
    sqliteGetPageData: async () => ({ ok: true, data: [] }),
    recommendQuery: async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }),
    searchQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } })),
  }
  vi.stubGlobal('electronAPI', api)
  return api
}

function makeHomeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div class="stub-home" />' } },
      { path: '/search', name: 'search', component: { template: '<div class="stub-search" />' } },
    ],
  })
}

async function mountHome() {
  installElectronApi()
  const router = makeHomeRouter()
  await router.push({ name: 'home' })
  await router.isReady()
  const w = mount(HomeView, {
    global: {
      plugins: [router, i18n],
      stubs: { RecommendationSection: { template: '<div class="stub-recommendations" />' } },
    },
    attachTo: document.body,
  })
  await flushPromises()
  return { w, router }
}

describe('HomeView 集成与 HomeSearchBar', () => {
  it('首页 searchQuery IPC 调用 0 次（只构造路由，不执行搜索）', async () => {
    const api = installElectronApi()
    const router = makeHomeRouter()
    await router.push({ name: 'home' })
    await router.isReady()
    const w = mount(HomeView, {
      global: {
        plugins: [router, i18n],
        stubs: { RecommendationSection: { template: '<div class="stub-recommendations" />' } },
      },
      attachTo: document.body,
    })
    await flushPromises()
    await w.find('.home-search-bar__input').setValue('塞尔达')
    await w.find('.home-search-bar__submit').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
    expect(api.searchQuery).not.toHaveBeenCalled()
    w.unmount()
  })

  it('HomeView 集成后页面仍恰好一个 AppPageHeader', async () => {
    const { w } = await mountHome()
    expect(w.findAllComponents(AppPageHeader).length).toBe(1)
    expect(w.findAll('.app-page-header__title').length).toBe(1)
    w.unmount()
  })

  it('HomeWorkspaceShell header 所有权不变', () => {
    const shell = readFileSync(resolve(process.cwd(), 'src/components/home/HomeWorkspaceShell.vue'), 'utf-8')
    expect(shell).toContain('AppPageHeader')
    expect(shell).toContain('template #header')
    const home = readFileSync(resolve(process.cwd(), 'src/pages/HomeView.vue'), 'utf-8')
    // HomeView 不直接渲染 AppPageHeader（页头唯一所有者是 HomeWorkspaceShell 的 #header）
    expect(home).not.toContain('AppPageHeader')
  })

  it('Enter 和提交按钮走同一提交路径', async () => {
    const { w, router } = await mountHome()
    const input = w.find('.home-search-bar__input')
    const button = w.find('.home-search-bar__submit')
    await w.get('[data-chip-id="video"]').trigger('click')
    expect(w.get('[data-testid="home-type-chips-current"]').text()).toContain(zhCNHome.typeVideo)
    // 关键词入口仍搜索全库，保留独立的类型搜索动作。
    await input.setValue('塞尔达')
    await input.trigger('keydown.enter')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
    expect(router.currentRoute.value.query).toEqual({ keyword: '塞尔达' })
    // 回到首页后，提交按钮走同一路径
    await router.push({ name: 'home' })
    await flushPromises()
    await button.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
    expect(router.currentRoute.value.query).toEqual({ keyword: '塞尔达' })
    w.unmount()
  })

  it('空输入提交后焦点语义正确（不导航且输入框恢复焦点）', async () => {
    const { w, router } = await mountHome()
    const input = w.find('.home-search-bar__input')
    await input.trigger('keydown.enter')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('home')
    expect(document.activeElement).toBe(input.element)
    w.unmount()
  })

  it('HomeSearchBar uses the shared field with native maxLength and keeps its submit and hint', () => {
    const hint = 'Type a name to search'
    const w = mount(HomeSearchBar, {
      props: { maxLength: HOME_SEARCH_KEYWORD_MAX_CODE_UNITS, hint },
      global: { plugins: [i18n] },
    })
    try {
      const field = w.getComponent(AppSearchField)
      const input = w.get<HTMLInputElement>('.home-search-bar__input')
      const form = w.get('form[role="search"]')
      const label = form.get<HTMLLabelElement>('.home-search-bar__label')

      expect(label.element.htmlFor).toBe(input.element.id)
      expect(label.text()).toBe(i18n.global.t('home.searchInputLabel'))
      expect(field.props('type')).toBe('text')
      expect(field.props('inputClass')).toBe('home-search-bar__input')
      expect(field.props('maxLength')).toBe(HOME_SEARCH_KEYWORD_MAX_CODE_UNITS)
      expect(field.props('showClear')).toBe(false)
      expect(input.element.maxLength).toBe(HOME_SEARCH_KEYWORD_MAX_CODE_UNITS)
      expect(input.attributes('placeholder')).toBe(i18n.global.t('home.searchPlaceholder'))
      expect(input.attributes('aria-label')).toBe(i18n.global.t('home.searchInputLabel'))
      expect(field.find('.app-search-field__clear').exists()).toBe(false)
      expect(w.find('.home-search-bar__icon').exists()).toBe(false)
      expect(w.get('.home-search-bar__submit').attributes('type')).toBe('submit')
      expect(form.get('.home-search-bar__key').text()).toBe('Enter')
      expect(w.find('.home-search-bar__hint').text()).toBe(hint)

      const source = readFileSync(resolve(process.cwd(), 'src/components/home/HomeSearchBar.vue'), 'utf-8')
      expect(source).toContain(':model-value="keyword"')
      expect(source).toContain('@input="onInput"')
      expect(source).toContain('@keydown.enter="submitFromKeyboard"')
      expect(source).not.toContain('@update:modelValue')
    } finally {
      w.unmount()
    }
  })

  it('raw shared input updates the same keyword submitted by Enter', async () => {
    const w = mount(HomeSearchBar, {
      props: { maxLength: HOME_SEARCH_KEYWORD_MAX_CODE_UNITS },
      global: { plugins: [i18n] },
      attachTo: document.body,
    })
    try {
      const field = w.getComponent(AppSearchField)
      const input = w.get<HTMLInputElement>('.home-search-bar__input')

      await input.setValue('塞尔达')
      expect(field.emitted('input')).toHaveLength(1)
      expect(w.emitted('submit')).toBeUndefined()

      w.vm.focusInput()
      expect(document.activeElement).toBe(input.element)

      await input.trigger('keydown.enter')
      expect(w.emitted('submit')).toEqual([['塞尔达']])
    } finally {
      try {
        w.unmount()
      } finally {
        w.element.remove()
      }
    }
  })

  it('Enter commits an IME candidate before it can submit the keyword', async () => {
    const { w, router } = await mountHome()
    try {
      const input = w.get<HTMLInputElement>('.home-search-bar__input')

      input.element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      input.element.value = '日本語'
      input.element.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        data: '日本語',
        inputType: 'insertCompositionText',
        isComposing: true,
      }))
      await input.trigger('keydown', { key: 'Enter', isComposing: true })
      await input.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('home')

      input.element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '日本語' }))
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('home')

      await input.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('search')
      expect(router.currentRoute.value.query).toEqual({ keyword: '日本語' })
    } finally {
      try {
        w.unmount()
      } finally {
        w.element.remove()
      }
    }
  })

  it('programmatic overlength input still uses the UTF-16 route boundary', async () => {
    const { w, router } = await mountHome()
    try {
      const input = w.get<HTMLInputElement>('.home-search-bar__input')
      const keyword = 'a'.repeat(HOME_SEARCH_KEYWORD_MAX_CODE_UNITS - 1) + '\u{20000}'

      expect(keyword.length).toBe(HOME_SEARCH_KEYWORD_MAX_CODE_UNITS + 1)
      await input.setValue(keyword)
      expect(input.element.value).toBe(keyword)
      await input.trigger('keydown.enter')
      await flushPromises()

      expect(router.currentRoute.value.name).toBe('search')
      expect(router.currentRoute.value.query).toEqual({ keyword: 'a'.repeat(HOME_SEARCH_KEYWORD_MAX_CODE_UNITS - 1) })
    } finally {
      try {
        w.unmount()
      } finally {
        w.element.remove()
      }
    }
  })

  it('搜索入口使用 AppIcon，不出现 Emoji 正式图标', async () => {
    const w = mount(HomeSearchBar, {
      props: { maxLength: HOME_SEARCH_KEYWORD_MAX_CODE_UNITS },
      global: { plugins: [i18n] },
    })
    const icon = w.find('svg.app-icon')
    expect(icon.exists()).toBe(true)
    expect(icon.attributes('data-icon-key')).toBe('search')
    expect(EMOJI_RE.test(w.html())).toBe(false)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 四、i18n 契约：新增键四语言一致且非空
// ---------------------------------------------------------------------------

describe('i18n 契约：home.search* 四语言一致', () => {
  it('home.json 键树四语言完全一致且新增五键非空', () => {
    const zhKeys = Object.keys(zhCNHome).sort()
    for (const home of [zhCNHome, zhTWHome, enHome, jaHome] as Array<Record<string, unknown>>) {
      expect(Object.keys(home).sort()).toEqual(zhKeys)
      for (const key of ['searchInputLabel', 'searchPlaceholder', 'searchSubmit', 'searchLengthLimit', 'searchNavigationFailed']) {
        expect(home[key]).toBeTypeOf('string')
        expect((home[key] as string).length).toBeGreaterThan(0)
      }
    }
  })
})
