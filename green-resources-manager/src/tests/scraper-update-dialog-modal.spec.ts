import { toRaw } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ScraperUpdateDialog from '../components/ScraperUpdateDialog.vue'

const first = {
  _id: 1,
  matchType: 'name',
  jsonData: JSON.stringify({
    name: '原书名',
    description: '第一条简介',
    rating: 9,
    pageCount: 0,
    finished: false,
    empty: '',
    ignored: null,
    id: 'row-id',
    resourceType: 'novel',
    resource_type: 'novel',
    resourceFileName: 'original.epub',
    resourceFolderName: 'archive',
  }),
}
const second = {
  _id: 2,
  matchType: 'name+folder',
  jsonData: { resourcePath: 'D:\\books\\other.epub', description: '第二条简介' },
}
const currentItem = { name: { value: '原书名' }, rating: { value: 0 }, description: { value: '' } }
const disposers: Array<() => void> = []

function mountDialog() {
  const opener = document.createElement('button')
  const host = document.createElement('div')
  opener.setAttribute('aria-hidden', 'false')
  document.body.append(opener, host)
  opener.focus()

  const wrapper = mount(ScraperUpdateDialog, {
    attachTo: host,
    props: { matches: [first, second], currentItem },
    global: { mocks: { $t: (key: string) => key === 'common.close' ? '关闭' : key } },
  })
  disposers.push(() => {
    wrapper.unmount()
    host.remove()
    opener.remove()
  })
  return { wrapper, opener }
}

function getDialog() {
  const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-label="刮削补全"]')
  if (!dialog) throw new Error('Missing scraper update dialog')
  return dialog
}

function button(label: string) {
  const candidate = Array.from(getDialog().querySelectorAll('button')).find(
    element => element.textContent?.trim() === label || element.getAttribute('aria-label') === label,
  )
  if (!candidate) throw new Error('Missing button ' + label)
  return candidate
}

function previewEntries() {
  return Array.from(getDialog().querySelectorAll('dl > div')).map(row => [
    row.querySelector('dt')?.textContent,
    row.querySelector('dd')?.textContent,
  ])
}

afterEach(() => {
  disposers.splice(0).reverse().forEach(dispose => dispose())
})

describe('scraper update dialog', () => {
  it('previews only fillable fields and emits the selected original match', async () => {
    const { wrapper } = mountDialog()
    await wrapper.setProps({ visible: true })
    const dialog = getDialog()
    const [firstChoice, secondChoice] = dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]')
    expect(firstChoice.checked).toBe(true)
    expect(dialog.textContent).toContain('同名+同文件夹')
    expect(previewEntries()).toEqual([['description', '第一条简介'], ['pageCount', '0'], ['finished', 'false']])

    secondChoice.click()
    await flushPromises()
    expect(secondChoice.checked).toBe(true)
    expect(firstChoice.checked).toBe(false)
    expect(previewEntries()).toEqual([['resourcePath', 'D:\\books\\other.epub'], ['description', '第二条简介']])
    expect(currentItem.description.value).toBe('')
    button('更新').click()
    expect(wrapper.emitted('confirm')).toEqual([[second]])
    expect(toRaw(wrapper.emitted('confirm')?.[0][0])).toBe(second)
    expect(wrapper.emitted('cancel')).toBeUndefined()

    await wrapper.setProps({ matches: [first, { ...second, _id: 3 }] })
    expect(dialog.querySelector<HTMLInputElement>('input[type="radio"]')?.checked).toBe(true)
    expect(previewEntries()[0]).toEqual(['description', '第一条简介'])
  })

  it('renders the single, empty and unreadable states without enabling an ineffective update', async () => {
    const { wrapper } = mountDialog()
    await wrapper.setProps({ visible: true, matches: [first], currentItem: JSON.parse(first.jsonData) })
    expect(getDialog().textContent).toContain('找到 1 条匹配的刮削数据')
    expect(getDialog().querySelector('input[type="radio"]')).toBeNull()
    expect(getDialog().textContent).toContain('主存档已有完整数据，无需更新')
    expect(button('更新').disabled).toBe(true)

    await wrapper.setProps({ matches: [{ _id: 8, jsonData: 'null' }] })
    expect(getDialog().textContent).toContain('刮削 #8')
    expect(getDialog().textContent).toContain('无法读取这条刮削数据')
    expect(button('更新').disabled).toBe(true)

    await wrapper.setProps({ matches: [] })
    expect(getDialog().textContent).toContain('未找到匹配的刮削数据')
    expect(button('更新').disabled).toBe(true)
    button('更新').click()
    expect(wrapper.emitted('confirm')).toBeUndefined()
  })

  it('starts at the checked radio, contains focus, and restores the opener on Escape dismissal', async () => {
    const { wrapper, opener } = mountDialog()
    await wrapper.setProps({ visible: true })
    await flushPromises()
    const dialog = getDialog()
    const [checked, unchecked] = dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.querySelector('.fun-modal__content')).not.toBeNull()
    expect(document.activeElement).toBe(checked)
    expect([checked.tabIndex, unchecked.tabIndex]).toEqual([0, -1])
    expect(opener.hasAttribute('inert')).toBe(true)
    expect(opener.getAttribute('aria-hidden')).toBe('true')

    checked.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(button('取消'))
    opener.focus()
    expect(dialog.contains(document.activeElement)).toBe(true)

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    expect(document.activeElement?.dispatchEvent(escape)).toBe(false)
    expect(wrapper.emitted('cancel')).toEqual([[]])
    expect(wrapper.emitted('confirm')).toBeUndefined()
    await wrapper.setProps({ visible: false })
    expect(opener.hasAttribute('inert')).toBe(false)
    expect(opener.getAttribute('aria-hidden')).toBe('false')
    expect(document.activeElement).toBe(opener)
  })

  it('retains explicit close, cancel and backdrop press behavior', async () => {
    const { wrapper } = mountDialog()
    await wrapper.setProps({ visible: true })
    const dialog = getDialog()
    const overlay = dialog.querySelector('.fun-modal__overlay')!
    const content = dialog.querySelector('.fun-modal__content')!
    content.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    overlay.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    expect(wrapper.emitted('cancel')).toBeUndefined()

    overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    button('关闭').click()
    button('取消').click()
    expect(wrapper.emitted('cancel')).toEqual([[], [], []])
    expect(wrapper.emitted('confirm')).toBeUndefined()
  })
})
