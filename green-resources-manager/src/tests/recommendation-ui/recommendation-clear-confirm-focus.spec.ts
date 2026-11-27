import { afterEach, describe, expect, it } from 'vitest'
import { DOMWrapper, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import RecommendationSection from '../../components/recommendation/RecommendationSection.vue'
import i18n from '../../locales'

let wrapper: VueWrapper | undefined
let host: HTMLElement | undefined
let outside: HTMLButtonElement | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  host?.remove()
  outside?.remove()
})

function dialogGet(selector: string) {
  return new DOMWrapper(document.body.querySelector<HTMLElement>(selector)!)
}

function key(key: string, shiftKey = false) {
  const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })
  document.activeElement!.dispatchEvent(event)
  return event
}

function create(layout: 'gallery' | 'context' = 'gallery') {
  outside = document.createElement('button')
  outside.textContent = 'Outside'
  outside.setAttribute('aria-hidden', 'false')
  document.body.append(outside)
  host = document.createElement('main')
  host.style.cssText = 'transform: translateY(0); overflow: hidden; height: 200px'
  host.innerHTML = '<nav inert aria-hidden="false"><button>Existing isolation</button></nav><div class="mount-point"></div>'
  document.body.append(host)
  wrapper = mount(RecommendationSection, {
    attachTo: host.querySelector('.mount-point')!,
    props: { feedbackEnabled: true, layout },
    global: { plugins: [i18n as any] },
  })
  return wrapper
}

async function open(w: VueWrapper) {
  const trigger = w.get<HTMLButtonElement>('.rec-clear')
  trigger.element.focus()
  await trigger.trigger('click')
  await nextTick()
  return trigger.element
}

function expectRestored(w: VueWrapper) {
  expect(outside!.hasAttribute('inert')).toBe(false)
  expect(outside!.getAttribute('aria-hidden')).toBe('false')
  expect(host!.querySelector('nav')!.hasAttribute('inert')).toBe(true)
  expect(host!.querySelector('nav')!.getAttribute('aria-hidden')).toBe('false')
  expect(w.get('.rec-refresh').attributes('inert')).toBeUndefined()
  expect(w.get('.rec-refresh').attributes('aria-hidden')).toBeUndefined()
}

describe('recommendation clear-feedback keyboard modal', () => {
  it.each(['gallery', 'context'] as const)('labels and isolates the %s modal, traps both Tab directions, and restores on Escape', async layout => {
    const w = create(layout)
    const trigger = await open(w)
    const box = dialogGet('.rec-confirm-box')
    const cancel = dialogGet('.rec-confirm-cancel').element
    const confirm = dialogGet('.rec-confirm-ok').element
    expect(box.attributes('role')).toBe('dialog')
    expect(box.attributes('aria-modal')).toBe('true')
    expect(box.attributes('aria-label')).toBe(i18n.global.t('recommendation.clearFeedbackConfirm'))
    expect(box.element.closest('[inert]')).toBeNull()
    expect(document.activeElement).toBe(cancel)
    expect(host!.hasAttribute('inert')).toBe(true)
    expect(dialogGet('.rec-confirm-overlay').element.parentElement).toBe(document.body)
    expect(host!.contains(box.element)).toBe(false)
    expect(dialogGet('.rec-confirm-overlay').attributes('data-layout')).toBe(layout)
    expect(w.get('[data-test="recommendation-empty"]').element.closest('[inert]')).toBe(host)
    expect(host!.getAttribute('aria-hidden')).toBe('true')
    expect(outside!.hasAttribute('inert')).toBe(true)

    expect(key('Tab', true).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(confirm)
    key('Tab')
    expect(document.activeElement).toBe(cancel)
    key('Tab')
    expect(document.activeElement).toBe(confirm)
    outside!.focus()
    expect(document.activeElement).toBe(cancel)

    expect(key('Escape').defaultPrevented).toBe(true)
    await nextTick()
    expect(!!document.body.querySelector('[role="dialog"]')).toBe(false)
    expect(w.emitted('clearFeedback')).toBeUndefined()
    expect(document.activeElement).toBe(trigger)
    expectRestored(w)
    outside!.focus()
    expect(document.activeElement).toBe(outside)
    expect(key('Tab').defaultPrevented).toBe(false)
  })

  it.each(['cancel', 'backdrop'])('%s cancels without clearing, and reopening starts a new working session', async action => {
    const w = create()
    const trigger = await open(w)
    await dialogGet(action === 'cancel' ? '.rec-confirm-cancel' : '.rec-confirm-overlay').trigger('click')
    expect(w.emitted('clearFeedback')).toBeUndefined()
    expect(document.activeElement).toBe(trigger)
    expectRestored(w)
    await open(w)
    const confirm = dialogGet('.rec-confirm-ok').element
    confirm.click()
    confirm.click() // Same-tick duplicate delivery must not emit twice.
    await nextTick()
    expect(w.emitted('clearFeedback')).toEqual([[]])
    expect(!!document.body.querySelector('[role="dialog"]')).toBe(false)
    expectRestored(w)
  })

  it.each(['disabled', 'feedbackEnabled'])('cleans up when %s hides the modal and never resurrects it', async prop => {
    const w = create()
    await open(w)
    await w.setProps({ [prop]: prop === 'disabled' })
    expect(!!document.body.querySelector('[role="dialog"]')).toBe(false)
    expect(w.emitted('clearFeedback')).toBeUndefined()
    expect(outside!.hasAttribute('inert')).toBe(false)
    outside!.focus()
    expect(key('Tab').defaultPrevented).toBe(false)
    await w.setProps({ [prop]: prop !== 'disabled' })
    expect(!!document.body.querySelector('[role="dialog"]')).toBe(false)
    await open(w)
    expect(document.activeElement).toBe(dialogGet('.rec-confirm-cancel').element)
  })

  it('invalidates deferred focus setup on same-tick cancellation and unmount', async () => {
    const w = create()
    const trigger = w.get<HTMLButtonElement>('.rec-clear').element
    trigger.focus()
    trigger.click()
    key('Escape')
    await nextTick()
    expect(!!document.body.querySelector('[role="dialog"]')).toBe(false)
    expectRestored(w)
    trigger.click()
    w.unmount()
    wrapper = undefined
    await nextTick()
    expect(outside!.hasAttribute('inert')).toBe(false)
    outside!.focus()
    expect(document.activeElement).toBe(outside)
    expect(key('Tab').defaultPrevented).toBe(false)
    expect(w.emitted('clearFeedback')).toBeUndefined()
  })

  it('unmount releases an active trap and restores exact preexisting isolation attributes', async () => {
    const w = create()
    await open(w)
    w.unmount()
    wrapper = undefined
    expect(outside!.getAttribute('aria-hidden')).toBe('false')
    expect(outside!.hasAttribute('inert')).toBe(false)
    expect(host!.querySelector('nav')!.hasAttribute('inert')).toBe(true)
    expect(host!.querySelector('nav')!.getAttribute('aria-hidden')).toBe('false')
    outside!.focus()
    expect(document.activeElement).toBe(outside)
    expect(key('Escape').defaultPrevented).toBe(false)
    expect(key('Tab').defaultPrevented).toBe(false)
    expect(w.emitted('clearFeedback')).toBeUndefined()
  })
})
