import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import BatchImportDialog from '../components/BatchImportDialog.vue'

const candidates = ['one', 'two'].map(name => ({ absolutePath: `/qa/${name}.exe`, relativePath: `${name}.exe`, kind: 'file' as const, name, extension: '.exe', suggestedResourceType: 'game' }))
let wrapper: VueWrapper | undefined
const extras: HTMLElement[] = []
afterEach(() => { wrapper?.unmount(); wrapper = undefined; extras.splice(0).forEach(el => el.remove()) })
async function setup() {
  wrapper = mount(BatchImportDialog, { attachTo: document.body, props: { visible: true, candidates }, global: { plugins: [createI18n({ legacy: false, locale: 'en', messages: { en: {} }, missingWarn: false, fallbackWarn: false })] } })
  await wrapper.findAll('.batch-import__file-item .batch-import__checkbox')[1].setValue(false)
  return wrapper
}
function shortcut(target: Element, modifier: 'ctrlKey' | 'metaKey' = 'ctrlKey') {
  const event = new KeyboardEvent('keydown', { key: 'a', [modifier]: true, bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}
function selected() { return wrapper!.findAll<HTMLInputElement>('.batch-import__file-item .batch-import__checkbox').map(box => box.element.checked) }

describe('batch import select-all is scoped to candidate selection', () => {
  for (const modifier of ['ctrlKey', 'metaKey'] as const) {
    it(`${modifier} preserves search text editing and excluded candidates`, async () => {
      const w = await setup()
      const event = shortcut(w.get('.batch-import__search-input').element, modifier)
      await nextTick()
      expect(event.defaultPrevented).toBe(false)
      expect(selected()).toEqual([true, false])
    })
    it(`${modifier} on candidate checkbox selects all`, async () => {
      const w = await setup()
      expect(shortcut(w.get('.batch-import__file-item .batch-import__checkbox').element, modifier).defaultPrevented).toBe(true)
      await nextTick()
      expect(selected()).toEqual([true, true])
    })
    it(`${modifier} in metadata preserves subset through confirmation`, async () => {
      const w = await setup()
      ;(w.vm as any).goMetadata()
      await nextTick()
      expect(shortcut(w.get('.batch-import__tag-input').element, modifier).defaultPrevented).toBe(false)
      ;(w.vm as any).goConfirm()
      await nextTick()
      await w.get('.batch-import__button--confirm').trigger('click')
      expect(w.emitted('confirm')?.[0]?.[0]).toEqual([candidates[0]])
    })
  }
  for (const html of ['<textarea></textarea>', '<div contenteditable="true"><span>edit</span></div>', '<div role="dialog"><button>nested</button></div>']) {
    it(`does not steal editing or nested modal events: ${html}`, async () => {
      const w = await setup()
      const holder = document.createElement('div'); holder.innerHTML = html
      w.get('.batch-import__candidate-list').element.append(holder); extras.push(holder)
      expect(shortcut(holder.querySelector('span,button,textarea')!).defaultPrevented).toBe(false)
      await nextTick()
      expect(selected()).toEqual([true, false])
    })
  }
  it('does not intercept other dialogs, header, hidden or busy candidates', async () => {
    const w = await setup()
    const external = document.createElement('button'); document.body.append(external); extras.push(external)
    expect(shortcut(external).defaultPrevented).toBe(false)
    expect(shortcut(w.get('.batch-import__close-btn').element).defaultPrevented).toBe(false)
    const oldCheckbox = w.get('.batch-import__file-item .batch-import__checkbox').element
    await w.setProps({ loading: true })
    expect(shortcut(oldCheckbox).defaultPrevented).toBe(false)
    await w.setProps({ loading: false })
    expect(selected()).toEqual([true, false])
    await w.setProps({ visible: false })
    expect(shortcut(external).defaultPrevented).toBe(false)
  })
})
