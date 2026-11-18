import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import DesktopFrame from '../../components/desktop-rebuild/DesktopFrame.vue'
import type { DesktopFramePanelMode } from '../../components/desktop-rebuild/desktop-frame.types'

const desktopFramePath = resolve(process.cwd(), 'src', 'components', 'desktop-rebuild', 'DesktopFrame.vue')

const allSlots = {
  titlebar: '<div data-slot="titlebar">Tabs</div>',
  header: '<div data-slot="header">Library</div>',
  notifications: '<div data-slot="notifications">Notifications</div>',
  backdrop: '<div data-slot="backdrop">Backdrop</div>',
  navigation: '<a href="/library">Collections</a>',
  default: '<article data-slot="main-content">Resources</article>',
  context: '<section data-slot="context-content">Details</section>',
  overlays: '<div data-slot="overlay-content">Overlay</div>',
  decoration: '<button type="button" data-slot="decoration-content">Decoration</button>',
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('DesktopFrame', () => {
  it('renders one labeled frame and one focusable main owner by default', () => {
    const wrapper = mount(DesktopFrame, { slots: { default: allSlots.default } })

    expect(wrapper.get('.grm-desktop-frame').attributes('role')).toBe('region')
    expect(wrapper.get('.grm-desktop-frame').attributes('aria-label')).toBe('资源工作区')
    expect(wrapper.findAll('main')).toHaveLength(1)
    expect(wrapper.get('.grm-desktop-frame__main').attributes('tabindex')).toBe('-1')
    expect(wrapper.find('.grm-desktop-frame__navigation').exists()).toBe(false)
    expect(wrapper.find('.grm-desktop-frame__context').exists()).toBe(false)
    expect(wrapper.find('[aria-modal="true"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('projects every supplied slot and keeps docked panels in their semantic columns', () => {
    const wrapper = mount(DesktopFrame, {
      props: { navigationMode: 'docked', contextMode: 'docked', ariaLabel: '媒体收藏馆' },
      slots: allSlots,
    })

    expect(wrapper.get('.grm-desktop-frame').attributes('aria-label')).toBe('媒体收藏馆')
    expect(wrapper.find('[data-slot="titlebar"]').text()).toBe('Tabs')
    expect(wrapper.find('[data-slot="header"]').text()).toBe('Library')
    expect(wrapper.find('[data-slot="notifications"]').text()).toBe('Notifications')
    expect(wrapper.get('.grm-desktop-frame__notifications').element.compareDocumentPosition(wrapper.get('.grm-desktop-frame__workspace').element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(wrapper.find('[data-slot="backdrop"]').text()).toBe('Backdrop')
    expect(wrapper.find('[data-slot="main-content"]').text()).toBe('Resources')
    expect(wrapper.find('[data-slot="overlay-content"]').text()).toBe('Overlay')
    expect(wrapper.find('[data-slot="decoration-content"]').text()).toBe('Decoration')

    const navigation = wrapper.get('.grm-desktop-frame__navigation')
    const context = wrapper.get('.grm-desktop-frame__context')
    expect(navigation.element.tagName).toBe('ASIDE')
    expect(context.element.tagName).toBe('ASIDE')
    expect(navigation.attributes('data-display-mode')).toBe('docked')
    expect(context.attributes('data-display-mode')).toBe('docked')
    expect(navigation.classes()).toContain('grm-desktop-frame__navigation--docked')
    expect(context.classes()).toContain('grm-desktop-frame__context--docked')
    expect(wrapper.get('.grm-desktop-frame__decoration').attributes('aria-hidden')).toBe('true')
    expect(wrapper.get('.grm-desktop-frame__decoration').attributes()).toHaveProperty('inert')
    expect(wrapper.findAll('main')).toHaveLength(1)
    expect(wrapper.find('[aria-modal]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('does not mount supplied panel slots while their modes are hidden', () => {
    const wrapper = mount(DesktopFrame, {
      props: { navigationMode: 'hidden', contextMode: 'hidden' },
      slots: allSlots,
    })

    expect(wrapper.find('.grm-desktop-frame__navigation').exists()).toBe(false)
    expect(wrapper.find('.grm-desktop-frame__context').exists()).toBe(false)
    expect(wrapper.find('[data-slot="titlebar"]').exists()).toBe(true)
    expect(wrapper.find('[data-slot="header"]').exists()).toBe(true)
    expect(wrapper.find('[data-slot="backdrop"]').exists()).toBe(true)
    expect(wrapper.find('[data-slot="main-content"]').exists()).toBe(true)
    expect(wrapper.find('[data-slot="overlay-content"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('updates every slot projection when a real parent changes its slot set', async () => {
    const showOptionalSlots = ref(true)
    const Host = defineComponent({
      setup() {
        return () => {
          const optionalSlots = showOptionalSlots.value
            ? {
                titlebar: () => h('div', { 'data-slot': 'dynamic-titlebar' }, 'Tabs'),
                header: () => h('div', { 'data-slot': 'dynamic-header' }, 'Header'),
                notifications: () => h('div', { 'data-slot': 'dynamic-notifications' }, 'Notifications'),
                backdrop: () => h('div', { 'data-slot': 'dynamic-backdrop' }, 'Backdrop'),
                navigation: () => h('nav', { 'data-slot': 'dynamic-navigation' }, 'Navigation'),
                context: () => h('aside', { 'data-slot': 'dynamic-context' }, 'Context'),
                overlays: () => h('div', { 'data-slot': 'dynamic-overlays' }, 'Overlays'),
              }
            : {}

          return h(
            DesktopFrame,
            { navigationMode: 'docked', contextMode: 'docked' },
            {
              ...optionalSlots,
              default: () => h('article', { 'data-slot': 'dynamic-main' }, 'Main'),
            },
          )
        }
      },
    })
    const wrapper = mount(Host)

    expect(wrapper.find('.grm-desktop-frame__titlebar').exists()).toBe(true)
    expect(wrapper.find('.grm-desktop-frame__header').exists()).toBe(true)
    expect(wrapper.find('.grm-desktop-frame__notifications').exists()).toBe(true)
    expect(wrapper.find('.grm-desktop-frame__backdrop').exists()).toBe(true)
    expect(wrapper.find('.grm-desktop-frame__navigation').exists()).toBe(true)
    expect(wrapper.find('.grm-desktop-frame__context').exists()).toBe(true)
    expect(wrapper.find('.grm-desktop-frame__overlays').exists()).toBe(true)

    showOptionalSlots.value = false
    await nextTick()

    expect(wrapper.find('.grm-desktop-frame__titlebar').exists()).toBe(false)
    expect(wrapper.find('.grm-desktop-frame__header').exists()).toBe(false)
    expect(wrapper.find('.grm-desktop-frame__notifications').exists()).toBe(false)
    expect(wrapper.find('.grm-desktop-frame__backdrop').exists()).toBe(false)
    expect(wrapper.find('.grm-desktop-frame__navigation').exists()).toBe(false)
    expect(wrapper.find('.grm-desktop-frame__context').exists()).toBe(false)
    expect(wrapper.find('.grm-desktop-frame__overlays').exists()).toBe(false)
    expect(wrapper.find('.grm-desktop-frame__main').exists()).toBe(true)
    wrapper.unmount()
  })

  it('projects overlay panels without changing the main owner or claiming modal behavior', () => {
    const wrapper = mount(DesktopFrame, {
      props: { navigationMode: 'overlay', contextMode: 'overlay' },
      slots: allSlots,
    })

    const navigation = wrapper.get('.grm-desktop-frame__navigation')
    const context = wrapper.get('.grm-desktop-frame__context')
    expect(navigation.attributes('data-display-mode')).toBe('overlay')
    expect(context.attributes('data-display-mode')).toBe('overlay')
    expect(navigation.classes()).toContain('grm-desktop-frame__navigation--overlay')
    expect(context.classes()).toContain('grm-desktop-frame__context--overlay')
    expect(wrapper.findAll('main')).toHaveLength(1)
    expect(wrapper.find('[aria-modal]').exists()).toBe(false)
    expect(wrapper.find('[data-slot="overlay-content"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('reacts only to parent mode changes and never creates an internal open state', async () => {
    const wrapper = mount(DesktopFrame, {
      props: { navigationMode: 'hidden', contextMode: 'hidden' },
      slots: { navigation: '<p>Navigation</p>', context: '<p>Context</p>' },
    })

    expect(wrapper.find('.grm-desktop-frame__navigation').exists()).toBe(false)
    await wrapper.setProps({ navigationMode: 'overlay', contextMode: 'docked' })
    expect(wrapper.get('.grm-desktop-frame__navigation').attributes('data-display-mode')).toBe('overlay')
    expect(wrapper.get('.grm-desktop-frame__context').attributes('data-display-mode')).toBe('docked')
    wrapper.unmount()
  })
})

describe('DesktopFrame source contract', () => {
  it('uses the scoped namespaced layout contract and existing semantic tokens', () => {
    const source = readFileSync(desktopFramePath, 'utf8')

    expect(source).toContain('<style scoped>')
    expect(source).toContain('grid-template-rows:')
    expect(source).toContain('grid-template-columns:')
    expect(source).toContain('clamp(220px, 18vw, 280px)')
    expect(source).toContain('clamp(280px, 24vw, 360px)')
    expect(source).toContain('overflow-y: auto')
    expect(source).toContain('overflow-x: hidden')
    expect(source).toContain('pointer-events: none')
    expect(source).toContain('class="grm-desktop-frame__backdrop"')
    expect(source).toContain('class="grm-desktop-frame__overlay-content"')
    expect(source).toContain('class="grm-desktop-frame__notifications"')
    expect(source).toContain('<slot name="notifications" />')
    expect(source).toMatch(/\.grm-desktop-frame__backdrop\s*\{[\s\S]*?z-index:\s*1;/)
    expect(source).toMatch(/\.grm-desktop-frame__navigation,\s*\n\.grm-desktop-frame__context\s*\{[\s\S]*?z-index:\s*2;/)
    expect(source).toMatch(/\.grm-desktop-frame__overlays\s*\{[\s\S]*?z-index:\s*3;[\s\S]*?pointer-events:\s*none;/)
    expect(source).toMatch(/\.grm-desktop-frame__overlay-content\s*\{[\s\S]*?pointer-events:\s*none;/)
    expect(source).toMatch(/\.grm-desktop-frame__overlay-content\s*>\s*:deep\(\*\)\s*\{[\s\S]*?pointer-events:\s*auto;/)
    expect(source).toContain('var(--bg-page)')
    expect(source).toContain('var(--bg-card)')
    expect(source).toContain('var(--border-color)')
    expect(source).toContain('var(--radius-md)')
    expect(source).toContain('var(--font-family-base)')
    expect(source).toContain('inert')
    expect(source).not.toMatch(/\ball\s*:\s*initial/)
    expect(source).not.toMatch(/!important/)
    expect(source).not.toMatch(/\.(?:sidebar|main-content|content-header|btn|card)\b/)
  })

  it('keeps the frame as the percentage-height grid boundary for its parent host', () => {
    const source = readFileSync(desktopFramePath, 'utf8')

    expect(source).toMatch(
      /\.grm-desktop-frame\s*\{[\s\S]*?display:\s*grid;[\s\S]*?height:\s*100%;[\s\S]*?min-height:\s*0;[\s\S]*?overflow:\s*hidden;/,
    )
    expect(source).toMatch(
      /\.grm-desktop-frame__workspace\s*\{[\s\S]*?display:\s*grid;[\s\S]*?min-height:\s*0;[\s\S]*?overflow:\s*hidden;/,
    )
    expect(source).toMatch(
      /\.grm-desktop-frame__notifications\s*\{[\s\S]*?grid-row:\s*4;\s*grid-column:\s*1;\s*align-self:\s*start;[\s\S]*?min-height:\s*0;[\s\S]*?overflow:\s*hidden;/,
    )
    expect(source).toContain('max-height: min(96px, 20vh);')
    expect(source).toMatch(/\.grm-desktop-frame__workspace\s*\{[^}]*grid-row:\s*4;\s*grid-column:\s*1;/)
    expect(source).toMatch(/\.grm-desktop-frame__notifications\s*\{[^}]*z-index:\s*4;[^}]*pointer-events:\s*none;[^}]*background:\s*transparent;/)
    expect(source).toContain('grid-template-rows: auto auto 0 minmax(0, 1fr);')

    expect(source).toMatch(
      /\.grm-desktop-frame__navigation,\s*\n\.grm-desktop-frame__main,\s*\n\.grm-desktop-frame__context\s*\{[\s\S]*?min-height:\s*0;[\s\S]*?overflow:\s*auto;/,
    )
  })

  it('contains no business ownership, persistence, listener, or modal wiring', () => {
    const source = readFileSync(desktopFramePath, 'utf8')
    const forbidden = /\b(?:router|store|IPC|SQLite|SaveData|localStorage|sessionStorage|matchMedia|addEventListener|aria-modal)\b/i

    expect(source).not.toMatch(forbidden)
  })

  it('keeps the panel mode vocabulary closed at the type boundary', () => {
    const modes: DesktopFramePanelMode[] = ['hidden', 'docked', 'overlay']
    expect(modes).toEqual(['hidden', 'docked', 'overlay'])
  })
})
