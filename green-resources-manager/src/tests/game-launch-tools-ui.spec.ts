import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import GameLaunchToolsSettings from '../components/settings/GameLaunchToolsSettings.vue'
import confirmService from '../utils/ConfirmService'
import type { GameLaunchToolProfile, GameLaunchToolsV1 } from '../types/gameLaunchTools'

type SaveCallback = (
  registry: unknown,
  options?: { replaceInvalidRegistry?: boolean },
) => Promise<boolean | { ok: boolean; reason?: string; code?: string }>
type SaveResult = Awaited<ReturnType<SaveCallback>>

type OwnedDeferred = {
  promise: Promise<unknown>
  resolveFallback(): void
}

const ownedWrappers = new Set<VueWrapper>()
const ownedDeferreds = new Set<OwnedDeferred>()
let previousElectronApiDescriptor: PropertyDescriptor | undefined

function mountTools(registry: unknown, onSave?: SaveCallback): VueWrapper {
  const wrapper = mount(GameLaunchToolsSettings, {
    props: { registry, onSave },
    attachTo: document.body,
  })
  ownedWrappers.add(wrapper)
  return wrapper
}

function mountRawRegistryTools(registry: unknown): VueWrapper {
  const RawRegistryHost = defineComponent({
    setup() {
      return () => h(GameLaunchToolsSettings, { registry })
    },
  })
  const wrapper = mount(RawRegistryHost, { attachTo: document.body })
  ownedWrappers.add(wrapper)
  return wrapper
}

function find<T extends HTMLElement>(selector: string): T {
  const element = document.body.querySelector<T>(selector)
  if (!element) throw new Error('Expected element: ' + selector)
  return element
}

async function click(selector: string): Promise<void> {
  find<HTMLButtonElement>(selector).click()
  await flushPromises()
}

async function setField(testId: string, value: string): Promise<void> {
  const field = find<HTMLInputElement>('[data-testid="' + testId + '"]')
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}

function deferred<T>(fallback: T): { promise: Promise<T>; resolve(value: T): void } {
  let resolvePromise!: (value: T) => void
  let settled = false
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  const resolveOnce = (value: T) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const owned: OwnedDeferred = {
    promise,
    resolveFallback: () => resolveOnce(fallback),
  }
  ownedDeferreds.add(owned)
  void promise.then(() => ownedDeferreds.delete(owned))
  return { promise, resolve: resolveOnce }
}

async function settleOwnedDeferreds(): Promise<void> {
  const pending = Array.from(ownedDeferreds)
  for (const item of pending) item.resolveFallback()
  await Promise.all(pending.map((item) => item.promise))
  await flushPromises()
}

function profile(overrides: Partial<GameLaunchToolProfile> = {}): GameLaunchToolProfile {
  return {
    id: 'tool-primary',
    label: '主工具',
    kind: 'krkr',
    executablePath: ' C:\\Tools\\runner.exe ',
    ...overrides,
  }
}

function registry(profiles: GameLaunchToolProfile[] = [profile()]): GameLaunchToolsV1 {
  return { version: 1, profiles: profiles.map((item) => ({ ...item })) }
}

beforeEach(() => {
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  vi.spyOn(confirmService, 'confirm').mockResolvedValue(false)
})

afterEach(async () => {
  await settleOwnedDeferreds()
  for (const wrapper of ownedWrappers) wrapper.unmount()
  ownedWrappers.clear()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  if (previousElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  previousElectronApiDescriptor = undefined
})

describe('GameLaunchToolsSettings', () => {
  it('creates and edits detached profiles while keeping the id and path text exact', async () => {
    const onSave = vi.fn<SaveCallback>(async () => true)
    const wrapper = mountTools(registry([profile({ id: 'existing-tool', label: '同名工具' })]), onSave)

    await click('[data-testid=\"launch-tools-add\"]')
    await setField('launch-tool-name', '同名工具')
    const kindSelect = find<HTMLSelectElement>('[data-testid="launch-tool-kind"]')
    const kindTrigger = find<HTMLButtonElement>('button[role="combobox"]')
    const label = find<HTMLLabelElement>('label[for="' + kindTrigger.id + '"]')
    expect(label.control).toBe(kindTrigger)
    kindTrigger.focus()
    for (const key of ['Home', 'ArrowDown', 'Enter']) {
      kindTrigger.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      await nextTick()
    }
    expect(kindSelect.value).toBe('ons')
    await setField('launch-tool-path', ' D:\\Demo Tools\\runner.exe ')
    await click('[data-testid=\"launch-tool-save\"]')

    expect(onSave).toHaveBeenCalledTimes(1)
    const added = onSave.mock.calls[0][0] as GameLaunchToolsV1
    expect(added.profiles).toHaveLength(2)
    const createdId = added.profiles[1].id
    expect(createdId).not.toBe('existing-tool')
    expect(added.profiles[1]).toEqual({
      id: createdId,
      label: '同名工具',
      kind: 'ons',
      executablePath: ' D:\\Demo Tools\\runner.exe ',
    })

    await wrapper.setProps({ registry: added })
    await click('[data-testid=\"launch-tools-edit-' + createdId + '\"]')
    await setField('launch-tool-name', '同名工具')
    await setField('launch-tool-path', ' C:\\Tools with spaces\\updated.exe ')
    await click('[data-testid=\"launch-tool-save\"]')

    expect(onSave).toHaveBeenCalledTimes(2)
    const edited = onSave.mock.calls[1][0] as GameLaunchToolsV1
    expect(edited.profiles[1]).toEqual({
      id: createdId,
      label: '同名工具',
      kind: 'ons',
      executablePath: ' C:\\Tools with spaces\\updated.exe ',
    })
    await wrapper.setProps({ registry: edited })
    expect(wrapper.element.querySelector('[data-profile-id=\"' + createdId + '\"]')?.textContent)
      .toContain(' C:\\Tools with spaces\\updated.exe ')
  })

  it('requires confirmation before removal and preserves the profile when removal is cancelled', async () => {
    const onSave = vi.fn<SaveCallback>(async () => true)
    const confirm = vi.mocked(confirmService.confirm)
    const wrapper = mountTools(registry(), onSave)

    await click('[data-testid=\"launch-tools-edit-tool-primary\"]')
    await click('[data-testid=\"launch-tool-remove\"]')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(onSave).not.toHaveBeenCalled()
    expect(find('[data-testid=\"launch-tools-list\"]').textContent).toContain('主工具')

    confirm.mockResolvedValueOnce(true)
    await click('[data-testid=\"launch-tool-remove\"]')
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledWith(null, {})
  })

  it('shows invalid stored data without treating it as an empty registry and repairs only after confirmation', async () => {
    const onSave = vi.fn<SaveCallback>(async () => true)
    const confirm = vi.mocked(confirmService.confirm)
    const wrapper = mountTools({ version: 4, profiles: [] }, onSave)

    expect(wrapper.text()).toContain('INVALID_GAME_LAUNCH_TOOLS')
    expect(wrapper.find('[data-testid=\"launch-tools-empty\"]').exists()).toBe(false)
    expect(onSave).not.toHaveBeenCalled()

    await click('[data-testid=\"launch-tools-repair\"]')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(onSave).not.toHaveBeenCalled()

    confirm.mockResolvedValueOnce(true)
    await click('[data-testid=\"launch-tools-repair\"]')
    expect(onSave).toHaveBeenCalledWith(null, { replaceInvalidRegistry: true })
  })

  it('rejects accessor-backed registry values without invoking getters', () => {
    let getterCalls = 0
    const accessorProfile: Record<string, unknown> = {
      id: 'accessor-tool',
      kind: 'custom',
      executablePath: 'C:\\tool.exe',
    }
    Object.defineProperty(accessorProfile, 'label', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls++
        return 'hidden label'
      },
    })

    const wrapper = mountRawRegistryTools({ version: 1, profiles: [accessorProfile] })
    expect(wrapper.text()).toContain('INVALID_GAME_LAUNCH_TOOLS')
    expect(getterCalls).toBe(0)
  })

  it('discards an unsaved draft on cancel, Escape, and unmount, and restores focus', async () => {
    const onSave = vi.fn<SaveCallback>(async () => true)
    const wrapper = mountTools(null, onSave)
    const addButton = find<HTMLButtonElement>('[data-testid=\"launch-tools-add\"]')

    await click('[data-testid=\"launch-tools-add\"]')
    await setField('launch-tool-name', '未保存')
    await click('[data-testid=\"launch-tool-cancel\"]')
    await flushPromises()
    expect(onSave).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(addButton)

    await click('[data-testid=\"launch-tools-add\"]')
    await setField('launch-tool-name', 'Escape draft')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(document.body.querySelector('[role=\"dialog\"]')).toBeNull()
    expect(onSave).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(addButton)

    await click('[data-testid=\"launch-tools-add\"]')
    wrapper.unmount()
    ownedWrappers.delete(wrapper)
    await flushPromises()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('leaves paths unchanged on picker cancellation or rejection and ignores a late result from an older editor', async () => {
    const onSave = vi.fn<SaveCallback>(async () => true)
    const picker = vi.fn<() => Promise<string | null>>()
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { selectExecutableFile: picker },
    })
    const wrapper = mountTools(null, onSave)

    await click('[data-testid=\"launch-tools-add\"]')
    await setField('launch-tool-path', ' C:\\before.exe ')
    picker.mockResolvedValueOnce(null)
    await click('[data-testid=\"launch-tool-browse\"]')
    expect(find<HTMLInputElement>('[data-testid=\"launch-tool-path\"]').value).toBe(' C:\\before.exe ')

    picker.mockRejectedValueOnce(new Error('picker failed'))
    await click('[data-testid=\"launch-tool-browse\"]')
    expect(find<HTMLInputElement>('[data-testid=\"launch-tool-path\"]').value).toBe(' C:\\before.exe ')
    expect(find('[role="dialog"]').textContent).toContain('路径没有更改')

    const oldPicker = deferred<string | null>(null)
    picker.mockReturnValueOnce(oldPicker.promise)
    await click('[data-testid=\"launch-tool-browse\"]')
    await click('[data-testid=\"launch-tool-cancel\"]')
    await click('[data-testid=\"launch-tools-add\"]')
    await setField('launch-tool-name', '新草稿')
    await setField('launch-tool-path', ' D:\\new draft.exe ')
    oldPicker.resolve('E:\\late\\old.exe')
    await flushPromises()
    expect(find<HTMLInputElement>('[data-testid=\"launch-tool-path\"]').value).toBe(' D:\\new draft.exe ')
    expect(onSave).not.toHaveBeenCalled()
  })

  it('keeps the draft retryable after false and rejected saves and ignores duplicate submits', async () => {
    const firstPending = deferred<SaveResult>(false)
    const onSave = vi.fn<SaveCallback>()
    onSave
      .mockImplementationOnce(() => firstPending.promise)
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('save rejected'))
      .mockResolvedValueOnce(true)
    const wrapper = mountTools(null, onSave)

    await click('[data-testid=\"launch-tools-add\"]')
    await setField('launch-tool-name', 'Retry tool')
    await setField('launch-tool-path', ' C:\\Retry Path\\tool.exe ')
    find<HTMLButtonElement>('[data-testid=\"launch-tool-save\"]').click()
    await flushPromises()
    find<HTMLButtonElement>('[data-testid=\"launch-tool-save\"]').click()
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(find<HTMLButtonElement>('[data-testid=\"launch-tool-save\"]').disabled).toBe(true)

    await click('[data-testid=\"launch-tool-cancel\"]')
    expect(document.body.querySelector('[role=\"dialog\"]')).toBeNull()
    firstPending.resolve(false)
    await flushPromises()
    await click('[data-testid=\"launch-tools-add\"]')
    expect(find<HTMLInputElement>('[data-testid=\"launch-tool-name\"]').value).toBe('')
    await setField('launch-tool-name', 'Retry tool')
    await setField('launch-tool-path', ' C:\\Retry Path\\tool.exe ')

    await click('[data-testid=\"launch-tool-save\"]')
    expect(onSave).toHaveBeenCalledTimes(2)
    expect(document.body.querySelector('[role=\"dialog\"]')).not.toBeNull()
    await click('[data-testid=\"launch-tool-save\"]')
    expect(onSave).toHaveBeenCalledTimes(3)
    expect(document.body.querySelector('[role=\"dialog\"]')).not.toBeNull()
    await click('[data-testid=\"launch-tool-save\"]')
    expect(onSave).toHaveBeenCalledTimes(4)
    expect(document.body.querySelector('[role=\"dialog\"]')).toBeNull()
  })

  it.each([true, false])('does not let a late %s save result change a newer editor', async (result) => {
    const saveRequest = deferred<SaveResult>(false)
    const onSave = vi.fn<SaveCallback>(() => saveRequest.promise)
    const wrapper = mountTools(null, onSave)

    await click('[data-testid=\"launch-tools-add\"]')
    await setField('launch-tool-name', '旧编辑器')
    await setField('launch-tool-path', ' C:\\Old\\runner.exe ')
    find<HTMLButtonElement>('[data-testid=\"launch-tool-save\"]').click()
    await flushPromises()
    await click('[data-testid=\"launch-tool-cancel\"]')
    expect(document.body.querySelector('[role=\"dialog\"]')).toBeNull()

    expect(find<HTMLButtonElement>('[data-testid=launch-tools-add]').disabled).toBe(true)
    saveRequest.resolve(result)
    await flushPromises()
    await nextTick()
    expect(find<HTMLButtonElement>('[data-testid=launch-tools-add]').disabled).toBe(false)
    await click('[data-testid=\"launch-tools-add\"]')
    await setField('launch-tool-name', '新编辑器')
    await setField('launch-tool-path', ' D:\\New\\runner.exe ')

    expect(document.body.querySelector('[role=\"dialog\"]')).not.toBeNull()
    expect(find<HTMLInputElement>('[data-testid=\"launch-tool-name\"]').value).toBe('新编辑器')
    expect(find<HTMLInputElement>('[data-testid=\"launch-tool-path\"]').value).toBe(' D:\\New\\runner.exe ')
    expect(find('[role=\"dialog\"]').textContent).not.toContain('旧编辑器')
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('traps Tab and Shift+Tab and removes the document Escape listener on close and unmount', async () => {
    const onSave = vi.fn<SaveCallback>(async () => true)
    const removeListener = vi.spyOn(document, 'removeEventListener')
    const wrapper = mountTools(null, onSave)

    await click('[data-testid=\"launch-tools-add\"]')
    const dialog = find<HTMLElement>('[role=\"dialog\"]')
    const name = find<HTMLInputElement>('[data-testid=\"launch-tool-name\"]')
    expect(document.activeElement).toBe(name)

    const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
    const first = buttons[0]
    const last = buttons[buttons.length - 1]
    last.focus()
    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(first)
    first.focus()
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(last)

    await click('[data-testid=\"launch-tool-cancel\"]')
    expect(removeListener).toHaveBeenCalledWith('keydown', expect.any(Function), true)

    await click('[data-testid=\"launch-tools-add\"]')
    wrapper.unmount()
    ownedWrappers.delete(wrapper)
    expect(removeListener).toHaveBeenCalledWith('keydown', expect.any(Function), true)
  })

  it('explains when the save callback is absent and disables editing actions', async () => {
    const wrapper = mountTools(registry())

    expect(wrapper.find('[data-testid=\"launch-tools-save-unavailable\"]').text())
      .toContain('当前不能保存')
    expect(find<HTMLButtonElement>('[data-testid=\"launch-tools-add\"]').disabled).toBe(true)
    expect(find<HTMLButtonElement>('[data-testid=\"launch-tools-edit-tool-primary\"]').disabled).toBe(true)
    expect(document.body.querySelector('[role=\"dialog\"]')).toBeNull()
  })
})
