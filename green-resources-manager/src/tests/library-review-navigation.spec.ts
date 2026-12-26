// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, test, vi } from 'vitest'
import i18n from '../locales'
import Screen from '../components/library-review/LibraryReviewScreen.vue'

const groupPage = { ok: true, groups: [{ label: '合成组', count: 26 }], items: [], total: 26 }
const row = { id: 'a', type: 'website', title: '合成记录', classification: 'general', confirmed: false }
const detail = { ok: true, total: 26, groups: [], items: [
  row, { ...row, type: 'game' }, { ...row, id: 'b', confirmed: true },
  { ...row, id: 'c', classification: 'protected' }, { ...row, id: 'd', classification: 'unknown' },
] }
const cleanup: (() => void)[] = []
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail })
  return { promise, resolve, reject }
}

afterEach(() => {
  cleanup.splice(0).forEach(dispose => dispose())
  vi.unstubAllGlobals()
})

async function fixture() {
  const list = vi.fn(async ({ label }: { label?: string; page: number }) => label ? detail : groupPage)
  const confirm = vi.fn(async () => ({ ok: true }))
  const rule = vi.fn(async () => ({ ok: true }))
  const rules = vi.fn(async () => ({ ok: true, rules: [{ mode: 'general', path: '合成目录' }] }))
  vi.stubGlobal('electronAPI', {
    libraryReviewList: list, libraryReviewConfirm: confirm, libraryReviewRules: rules,
    libraryReviewChooseRule: rule, libraryReviewRemoveRule: rule,
  })
  const view = mount(Screen, { props: { state: 'active' }, global: { plugins: [i18n] } })
  cleanup.push(() => view.unmount())
  const button = (label: string) => view.findAll('button').find(b => b.text().includes(label))!
  async function click(label: string) {
    await button(label).trigger('click')
    await flushPromises()
  }
  async function review() {
    await click('合成组')
    await view.get('input').setValue(true)
    await click('审阅所选')
  }
  await flushPromises()
  return { list, confirm, rule, rules, view, button, click, review }
}

test('翻页即移除旧记录，失败后只重试请求页', async () => {
  const { click, view, list, review } = await fixture()
  await review()
  const pending = deferred<typeof detail>()
  list.mockReturnValueOnce(pending.promise)
  await click('下一页')
  expect(view.find('input').exists()).toBe(false)
  pending.reject(Error('fixture'))
  await flushPromises()
  expect(view.text()).not.toContain('合成记录')
  expect(view.text()).not.toContain('没有旧记录')
  expect(view.get('[role=alert]').text()).toContain('无法读取')
  await click('重试本页')
  expect(list).toHaveBeenLastCalledWith({ group: 'directory', label: '合成组', page: 2 })
  expect(view.text()).not.toContain('确认为普通内容')
})

test('返回原分组页，末页消失时收回到有效页', async () => {
  const { click, list, view } = await fixture()
  await click('下一页')
  await click('合成组')
  await click('返回分组')
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }))
  await click('合成组')
  list.mockResolvedValueOnce({ ...detail, items: [], total: 1 }).mockResolvedValueOnce({ ...detail, total: 1 })
  await click('下一页')
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, label: '合成组' }))
  expect(view.text()).toContain('合成记录')
})

test('只批选本页未确认普通项，取消后需重新选择和复核', async () => {
  const { click, view, confirm } = await fixture()
  await click('合成组')
  expect(view.text()).toContain('本页待确认 2 项')
  expect(view.findAll<HTMLInputElement>('input').every(input => !input.element.checked)).toBe(true)
  await click('全选本页')
  await click('取消选择')
  expect(view.text()).not.toContain('审阅所选')
  await click('全选本页')
  await click('审阅所选')
  expect(confirm).not.toHaveBeenCalled()
  await click('确认为普通内容')
  expect(confirm).toHaveBeenCalledExactlyOnceWith({ acknowledged: true, items: [
    { id: 'a', type: 'website' }, { id: 'a', type: 'game' },
  ] })
})

test.each(['移除规则', '添加保护目录'])('%s 时立即撤销选择并等待规则刷新', async label => {
  const { view, click, button, review, rules, list } = await fixture()
  await review()
  const pending = deferred<Awaited<ReturnType<typeof rules>>>()
  rules.mockReturnValueOnce(pending.promise)
  await click(label)
  expect(view.text()).not.toContain('确认为普通内容')
  expect(view.text()).not.toContain('合成记录')
  expect(button('完成预检').attributes('disabled')).toBeDefined()
  pending.resolve({ ok: true, rules: [] })
  await flushPromises()
  expect(list).toHaveBeenCalledTimes(3)
  expect(view.text()).not.toContain('审阅所选')
})

test('换组后忽略晚返回，空态与读取失败分离', async () => {
  const { click, view, list } = await fixture()
  const pending = deferred<typeof detail>()
  list.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ ...groupPage, groups: [], total: 0 })
  await click('合成组')
  await click('类型')
  pending.resolve(detail)
  await flushPromises()
  expect(view.text()).toContain('没有旧记录')
  expect(view.find('input').exists()).toBe(false)
})

test('卸载后确认成功不会触发列表重读', async () => {
  const { confirm, list, click, review } = await fixture()
  await review()
  const pending = deferred<{ ok: boolean }>()
  confirm.mockReturnValueOnce(pending.promise)
  await click('确认为普通内容')
  cleanup.pop()!()
  pending.resolve({ ok: true })
  await flushPromises()
  expect(list).toHaveBeenCalledTimes(2)
})

test('规则保存期间撤销旧列表，规则读取失败后可单独重试', async () => {
  const { click, review, view, rules, rule, list } = await fixture()
  await review()
  const pending = deferred<{ ok: boolean }>()
  rule.mockReturnValueOnce(pending.promise)
  rules.mockRejectedValueOnce(Error('fixture'))
  await click('信任普通目录')
  expect(view.text()).not.toContain('合成记录')
  expect(view.text()).not.toContain('合成目录')
  expect(view.text()).not.toContain('确认为普通内容')
  pending.resolve({ ok: true })
  await flushPromises()
  expect(view.text()).toContain('无法读取目录规则')
  expect(view.text()).not.toContain('合成目录')
  expect(list).toHaveBeenCalledTimes(3)
  await click('重试读取规则')
  expect(view.text()).toContain('合成目录')
  expect(view.text()).not.toContain('无法读取目录规则')
})

test('确认失效后刷新分类并撤销授权，禁止重复提交', async () => {
  const { click, review, view, list, confirm, button } = await fixture()
  await review()
  const pending = deferred<{ ok: boolean }>()
  confirm.mockReturnValueOnce(pending.promise)
  list.mockResolvedValueOnce({ ...detail, items: [{ ...row, classification: 'protected' }] })
  await click('确认为普通内容')
  expect(button('移除规则').attributes('disabled')).toBeDefined()
  await click('确认为普通内容')
  pending.resolve({ ok: false })
  await flushPromises()
  expect(confirm).toHaveBeenCalledOnce()
  expect(view.text()).toContain('记录已变化')
  expect(button('确认为普通内容')).toBeUndefined()
  expect(view.find('input').exists()).toBe(false)
})

test('切回提示后丢弃晚返回，重新开始从目录第一页读取', async () => {
  const { click, list, view } = await fixture()
  const pending = deferred<typeof detail>()
  list.mockReturnValueOnce(pending.promise)
  await click('合成组')
  await view.setProps({ state: 'pending' })
  pending.resolve(detail)
  await flushPromises()
  await view.setProps({ state: 'active' })
  await flushPromises()
  expect(list).toHaveBeenLastCalledWith({ group: 'directory', page: 1, label: undefined })
  expect(view.text()).not.toContain('合成记录')
  expect(view.text()).toContain('合成组')
})
