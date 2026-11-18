import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import RecommendationSection from '../../components/recommendation/RecommendationSection.vue'
import sectionSource from '../../components/recommendation/RecommendationSection.vue?raw'
import i18n from '../../locales'

const tokens = readFileSync('src/styles/base/tokens.css', 'utf8')
const themes = readFileSync('src/styles/themes/abd.css', 'utf8')
const dark = readFileSync('src/styles/themes/dark.css', 'utf8')

const originalTheme = document.documentElement.getAttribute('data-theme')
let wrapper: VueWrapper | undefined
let host: HTMLElement | undefined
let style: HTMLStyleElement | undefined

afterEach(() => {
  wrapper?.unmount()
  host?.remove()
  style?.remove()
  if (originalTheme === null) document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', originalTheme)
})

// Happy DOM does not load SFC styles. Mount the actual style block with the actual
// theme tokens, rather than asserting source text or duplicating the palette.
function create(theme: string, props: Record<string, unknown>) {
  style = document.createElement('style')
  style.textContent = `${tokens}\n${themes}\n${dark}\n${sectionSource.match(/<style scoped>([\s\S]*?)<\/style>/)![1]}`
  document.head.append(style)
  host = document.createElement('div')
  document.documentElement.dataset.theme = theme
  document.body.append(host)
  wrapper = mount(RecommendationSection, {
    attachTo: host,
    props: { feedbackEnabled: true, ...props },
    global: { plugins: [i18n as any], stubs: { RecommendationCard: true } },
  })
  return wrapper
}

function tokenColor(token: string) {
  const probe = document.createElement('span')
  probe.style.color = `var(${token})`
  host!.append(probe)
  const result = getComputedStyle(probe).color
  probe.remove()
  expect(result).not.toBe('')
  return result
}

function expectColor(w: VueWrapper, selector: string, property: 'color' | 'backgroundColor' | 'borderTopColor', token: string) {
  expect(getComputedStyle(selector.startsWith('.rec-confirm')
    ? document.body.querySelector(selector)! : w.get(selector).element)[property]).toBe(tokenColor(token))
}

describe('gallery recommendation theme surfaces and states', () => {
  it.each(['a', 'b', 'd', 'dark'])('%s follows semantic tokens across loaded, loading, empty, error and confirm states', async theme => {
    const w = create(theme, { hits: [{ entityKey: 'resource::games::1', name: 'Resource' }] })
    expect(w.find('recommendation-card-stub').exists()).toBe(true)
    expectColor(w, '.recommendation-section', 'backgroundColor', '--bg-card')
    expectColor(w, '.rec-title', 'color', '--text-primary')
    expectColor(w, '.rec-refresh', 'backgroundColor', '--color-primary')
    expectColor(w, '.rec-refresh', 'color', '--text-inverse')
    expectColor(w, '.rec-clear', 'color', '--text-secondary')
    expectColor(w, '.rec-clear', 'borderTopColor', '--border-color')
    // Happy DOM cannot force :hover. Apply the real parsed hover declarations to
    // the mounted button and assert resolved colors, then remove the simulation.
    const hover = Array.from(style!.sheet!.cssRules).find(rule =>
      (rule as CSSStyleRule).selectorText === '.rec-clear:hover') as CSSStyleRule
    const clear = w.get<HTMLElement>('.rec-clear').element
    clear.style.cssText = hover.style.cssText
    expectColor(w, '.rec-clear', 'color', '--text-primary')
    expectColor(w, '.rec-clear', 'borderTopColor', '--status-error')
    clear.removeAttribute('style')

    await w.setProps({ hits: [], loading: true, limit: 3 })
    expect(w.findAll('.rec-skeleton')).toHaveLength(3)
    const skeleton = getComputedStyle(w.get('.rec-skeleton').element)
    // Mixed hex/rgba gradient resolution is a native-browser check.
    expect(skeleton.aspectRatio).toBe('4 / 5')

    await w.setProps({ loading: false })
    expect(w.find('[data-test="recommendation-empty"]').exists()).toBe(true)
    expectColor(w, '.rec-state', 'color', '--text-secondary')
    await w.setProps({ errorCode: 'DATABASE_BUSY', error: 'Retry later' })
    expect(w.get('[data-test="recommendation-error"]').text()).toContain('Retry later')
    expectColor(w, '.rec-retry', 'backgroundColor', '--bg-card')
    expectColor(w, '.rec-retry', 'color', '--color-primary')
    await w.get('.rec-retry').trigger('click')
    expect(w.emitted('refresh')).toHaveLength(1)

    await w.get('.rec-clear').trigger('click')
    await nextTick()
    expectColor(w, '.rec-confirm-box', 'backgroundColor', '--bg-card')
    expectColor(w, '.rec-confirm-box p', 'color', '--text-primary')
    expectColor(w, '.rec-confirm-cancel', 'backgroundColor', '--bg-page')
    expectColor(w, '.rec-confirm-ok', 'backgroundColor', '--bg-card')
    expectColor(w, '.rec-confirm-ok', 'borderTopColor', '--status-error')
    expectColor(w, '.rec-confirm-ok', 'color', '--text-primary')
    for (const button of document.body.querySelectorAll('.rec-confirm-actions button')) {
      expect(getComputedStyle(button).minHeight).toBe('44px')
    }
  })

  it('keeps context confirmation styling after escaping a transformed clipping ancestor', async () => {
    const w = create('b', { layout: 'context' })
    host!.style.cssText = 'transform: translateY(-680px); overflow: hidden; height: 200px'
    await w.get('.rec-clear').trigger('click')
    await nextTick()
    const overlay = document.body.querySelector<HTMLElement>('.rec-confirm-overlay')!
    expect(overlay.parentElement).toBe(document.body)
    expect(overlay.dataset.layout).toBe('context')
    expect(getComputedStyle(overlay).position).toBe('fixed')
    expect(getComputedStyle(overlay.querySelector('.rec-confirm-actions')!).flexWrap).toBe('wrap')
    expectColor(w, '.rec-confirm-box', 'backgroundColor', '--bg-card')
    expectColor(w, '.rec-confirm-ok', 'color', '--text-primary')
    expectColor(w, '.rec-confirm-ok', 'borderTopColor', '--status-error')
    for (const button of overlay.querySelectorAll('button')) {
      expect(getComputedStyle(button).minHeight).toBe('44px')
      expect(getComputedStyle(button).whiteSpace).toBe('normal')
    }
  })

})
