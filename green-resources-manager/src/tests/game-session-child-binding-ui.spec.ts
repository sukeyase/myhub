// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import GameProcessBindingDialog from '../components/GameProcessBindingDialog.vue'
import FunModal from '../fun-ui/feedback/Modal/FunModal.vue'
import type {
  GameSessionBindingCancelInput,
  GameSessionBindingOperationResult,
  GameSessionCandidate,
  GameSessionCandidatesResult,
  GameSessionConfirmedSnapshot,
  GameSessionResourceRef,
  GameSessionSnapshot,
} from '../types/gameSession'

const RESOURCE_REF: GameSessionResourceRef = { resourceType: 'games', resourceId: 'synthetic-game-1' }
const SESSION_ID = 'synthetic-session-1'
const CANDIDATE: GameSessionCandidate = {
  candidateId: 'synthetic-candidate-1',
  pid: 4550,
  displayName: 'HarborStory.exe',
  imagePath: 'C:\\synthetic\\library\\Harbor Story\\HarborStory.exe',
  windowTitle: 'Harbor Story — synthetic fixture',
  startedAt: 1_800_000_000_000,
}

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      views: {
        gameProcessBinding: {
          title: 'Choose the running game process',
          timing: 'Playtime starts after confirmation',
          candidates: 'Available processes',
          candidateCount: '{count} available',
          refresh: 'Refresh',
          loading: 'Reading available processes…',
          empty: 'No selectable process was found. Make sure the game is open, then refresh.',
          unavailable: 'Processes are temporarily unavailable. Refresh and try again.',
          truncated: 'Only some processes are shown. If the game is missing, refresh the list.',
          expired: 'This process list has expired. Refresh and choose again.',
          stale: 'The selected process has exited or changed. Refresh and choose again.',
          alreadyBound: 'This process is already tracked for another resource. Choose another process or refresh.',
          exitFinishing: 'The library is closing and cannot bind a process right now.',
          attemptEnded: 'This tracking attempt has ended.',
          confirming: 'Binding…',
          checkingResult: 'Checking the binding status…',
          previousOperation: 'Checking the status of the previous operation…',
          canceling: 'Discarding this tracking attempt…',
          unconfirmed: 'The binding status could not be confirmed. Reopen this tracking attempt later.',
          cancelFailed: 'This tracking attempt could not be discarded. Try again later.',
          confirm: 'Bind and start tracking',
          later: 'Choose later',
          abandon: 'Discard tracking attempt',
          close: 'Close',
          hint: 'Choose a running game process. Tracking starts after the binding is confirmed.',
          pid: 'PID {pid}',
          windowTitle: 'Window: {title}',
          startedAt: 'Started {date}',
        },
      },
    },
  },
})

function makeConfirmedSnapshot(phase: GameSessionConfirmedSnapshot['phase'] = 'running'): GameSessionConfirmedSnapshot {
  return {
    resourceRef: { ...RESOURCE_REF },
    sessionId: SESSION_ID,
    phase,
    pid: phase === 'untracked' ? null : 4550,
    confirmedAt: 1_800_000_000_100,
    elapsedSeconds: 0,
    accountedSeconds: 0,
    statsStatus: 'saved',
    statsRevision: 3,
    stats: { playTime: 42, playCount: 1, visitedSessions: [SESSION_ID] },
    windowTitles: ['Harbor Story — synthetic fixture'],
    gameName: 'Harbor Story',
    ...(phase === 'untracked' ? { canTerminate: false } : { canTerminate: true }),
  }
}

function makeBindingSnapshot(phase: 'binding-required' | 'binding-closed' = 'binding-required'): GameSessionSnapshot {
  return {
    resourceRef: { ...RESOURCE_REF },
    sessionId: SESSION_ID,
    phase,
    pid: null,
    confirmedAt: null,
    elapsedSeconds: 0,
    accountedSeconds: 0,
    statsStatus: 'not-applicable',
    statsRevision: null,
    stats: null,
    windowTitles: [],
    gameName: 'Harbor Story',
    bindingReason: phase === 'binding-closed' ? 'cancelled' : 'launch-unconfirmed',
  }
}

function makeCandidateList(
  selectionId = 'synthetic-selection-1',
  deadline = Date.now() + 60_000,
  candidate = CANDIDATE,
): GameSessionCandidatesResult {
  return {
    success: true,
    selectionId,
    expiresAt: deadline,
    candidates: [candidate],
    truncated: false,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

function makeBridge() {
  let listCount = 0
  const bridge = {
    listGameSessionCandidates: vi.fn(async () => makeCandidateList('synthetic-selection-' + (++listCount))),
    bindGameSessionCandidate: vi.fn(async (): Promise<GameSessionBindingOperationResult> => ({
      success: true,
      session: makeConfirmedSnapshot('running'),
    })),
    cancelGameSessionBinding: vi.fn(async (input: GameSessionBindingCancelInput): Promise<GameSessionBindingOperationResult> => ({
      success: true,
      session: makeBindingSnapshot(input.scope === 'attempt' ? 'binding-closed' : 'binding-required'),
    })),
    syncGameSessions: vi.fn(async () => ({ success: true as const, sessions: [makeBindingSnapshot()] })),
    launchGameSession: vi.fn(),
  }
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: bridge as unknown as Window['electronAPI'],
  })
  return bridge
}

const mounted: Array<{ unmount: () => void }> = []
const mountRoots: HTMLElement[] = []
let originalApiDescriptor: PropertyDescriptor | undefined

beforeEach(() => {
  originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  for (const root of mountRoots.splice(0)) root.remove()
  if (originalApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', originalApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  vi.restoreAllMocks()
})

function mountDialog(overrides: Record<string, unknown> = {}) {
  const root = document.createElement('div')
  document.body.appendChild(root)
  mountRoots.push(root)
  const wrapper = mount(GameProcessBindingDialog, {
    attachTo: root,
    props: {
      modelValue: true,
      resourceRef: { ...RESOURCE_REF },
      sessionId: SESSION_ID,
      resourceName: 'Harbor Story',
      ...overrides,
    },
    global: { plugins: [i18n] },
  })
  mounted.push(wrapper)
  return wrapper
}

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await flushPromises()
  await nextTick()
}

function dialogElement(): HTMLElement | null {
  return document.body.querySelector('.game-process-binding-dialog-host')
}

function requireDialog(): HTMLElement {
  const dialog = dialogElement()
  if (!dialog) throw new Error('Expected the teleported process picker dialog')
  return dialog
}

describe('GameProcessBindingDialog', () => {
  it('opens with one explicit list request and no default process selection', async () => {
    const bridge = makeBridge()
    const wrapper = mountDialog()
    await settle()

    expect(bridge.listGameSessionCandidates).toHaveBeenCalledTimes(1)
    expect(bridge.listGameSessionCandidates).toHaveBeenCalledWith({ resourceRef: RESOURCE_REF, sessionId: SESSION_ID })
    expect(requireDialog().textContent).toContain('Harbor Story')
    expect(requireDialog().textContent).toContain(CANDIDATE.imagePath)
    const radio = requireDialog().querySelector<HTMLInputElement>('input[type="radio"]')
    expect(radio?.checked).toBe(false)
    expect(requireDialog().querySelector<HTMLButtonElement>('.game-process-binding-dialog__confirm')?.disabled).toBe(true)
    expect(bridge.launchGameSession).not.toHaveBeenCalled()
  })

  it('gives each mounted picker its own radio name and ARIA references', async () => {
    makeBridge()
    const first = mountDialog({ sessionId: 'synthetic-session-a', resourceName: 'Harbor Story A' })
    await settle()
    const firstDialog = requireDialog()
    const firstRadioName = firstDialog.querySelector<HTMLInputElement>('input[type="radio"]')?.name
    const firstDescriptionId = firstDialog.getAttribute('aria-describedby')
    const firstListLabelId = firstDialog.querySelector('.game-process-binding-dialog__candidates')?.getAttribute('aria-labelledby')

    firstDialog.querySelector<HTMLButtonElement>('.game-process-binding-dialog__later')?.click()
    await settle()
    await first.setProps({ modelValue: false })
    await settle()

    mountDialog({
      sessionId: 'synthetic-session-b',
      resourceRef: { resourceType: 'games', resourceId: 'synthetic-game-2' },
      resourceName: 'Harbor Story B',
    })
    await settle()

    const dialogs = Array.from(document.body.querySelectorAll<HTMLElement>('.game-process-binding-dialog-host'))
    expect(dialogs).toHaveLength(1)
    const secondDialog = dialogs[0]
    const secondRadioName = secondDialog.querySelector<HTMLInputElement>('input[type="radio"]')?.name
    const secondDescriptionId = secondDialog.getAttribute('aria-describedby')
    const secondListLabelId = secondDialog.querySelector('.game-process-binding-dialog__candidates')?.getAttribute('aria-labelledby')
    expect(secondRadioName).not.toBe(firstRadioName)
    expect(secondDescriptionId).not.toBe(firstDescriptionId)
    expect(secondListLabelId).not.toBe(firstListLabelId)
    expect(secondDialog.querySelector('.game-process-binding-dialog__hint')?.id).toBe(secondDescriptionId)
    expect(secondDialog.querySelector('.game-process-binding-dialog__list-title')?.id).toBe(secondListLabelId)
  })

  it('uses a connected returnFocusTarget when the remembered opener was removed', async () => {
    makeBridge()
    const opener = document.createElement('button')
    const fallback = document.createElement('button')
    document.body.append(opener, fallback)
    opener.focus()
    const wrapper = mountDialog({ returnFocusTarget: null })
    await settle()

    opener.remove()
    await wrapper.setProps({ returnFocusTarget: fallback })
    requireDialog().querySelector<HTMLButtonElement>('.game-process-binding-dialog__later')?.click()
    await settle()

    expect(document.activeElement).toBe(fallback)
    fallback.remove()
  })

  it('restores the default opener once when the real parent v-model returns false', async () => {
    makeBridge()
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const root = document.createElement('div')
    document.body.appendChild(root)
    mountRoots.push(root)
    const visible = ref(true)
    const ParentHarness = defineComponent({
      setup() {
        return () => h(GameProcessBindingDialog, {
          modelValue: visible.value,
          resourceRef: { ...RESOURCE_REF },
          sessionId: SESSION_ID,
          resourceName: 'Harbor Story',
          'onUpdate:modelValue': (value: boolean) => { visible.value = value },
        })
      },
    })
    const wrapper = mount(ParentHarness, { attachTo: root, global: { plugins: [i18n] } })
    mounted.push(wrapper)
    await settle()

    requireDialog().querySelector<HTMLButtonElement>('.game-process-binding-dialog__later')?.click()
    await settle()

    expect(visible.value).toBe(false)
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('does not restore the old opener over a newly opened same-page dialog', async () => {
    makeBridge()
    mountDialog({ sessionId: 'closing-session' })
    await settle()
    requireDialog().querySelector<HTMLButtonElement>('.game-process-binding-dialog__later')?.click()

    mountDialog({
      sessionId: 'new-session',
      resourceRef: { resourceType: 'games', resourceId: 'new-synthetic-game' },
      resourceName: 'New Harbor Story',
    })
    await settle()

    const dialogs = Array.from(document.body.querySelectorAll<HTMLElement>('.game-process-binding-dialog-host'))
    expect(dialogs).toHaveLength(1)
    expect(document.activeElement).toBe(dialogs[0])
  })

  it('revokes a late list result for the original resource after the dialog closes', async () => {
    const bridge = makeBridge()
    const listResult = deferred<GameSessionCandidatesResult>()
    bridge.listGameSessionCandidates.mockReturnValue(listResult.promise)
    const wrapper = mountDialog()
    await settle()

    requireDialog().querySelector<HTMLButtonElement>('.game-process-binding-dialog__later')?.click()
    await settle()
    expect(wrapper.emitted('cancel')).toEqual([['later']])
    expect(dialogElement()).toBeNull()

    listResult.resolve(makeCandidateList('late-selection'))
    await settle()
    expect(bridge.cancelGameSessionBinding).toHaveBeenCalledWith({
      resourceRef: RESOURCE_REF,
      sessionId: SESSION_ID,
      scope: 'selection',
      selectionId: 'late-selection',
    })
    expect(dialogElement()).toBeNull()
    expect(wrapper.emitted('bound')).toBeUndefined()
    expect(wrapper.emitted('cancel')).toEqual([['later']])
  })

  it('emits one cancel intent and revokes the existing selection once', async () => {
    const bridge = makeBridge()
    const wrapper = mountDialog()
    await settle()

    requireDialog().querySelector<HTMLButtonElement>('.game-process-binding-dialog__later')?.click()
    await settle()

    expect(wrapper.emitted('cancel')).toEqual([['later']])
    expect(bridge.cancelGameSessionBinding).toHaveBeenCalledTimes(1)
    expect(bridge.cancelGameSessionBinding).toHaveBeenCalledWith({
      resourceRef: RESOURCE_REF,
      sessionId: SESSION_ID,
      scope: 'selection',
      selectionId: 'synthetic-selection-1',
    })
    expect(dialogElement()).toBeNull()
  })

  it('does not reopen on a resource change and revokes a late token against its original resource', async () => {
    const bridge = makeBridge()
    const listResult = deferred<GameSessionCandidatesResult>()
    bridge.listGameSessionCandidates.mockReturnValue(listResult.promise)
    const wrapper = mountDialog()
    await settle()

    await wrapper.setProps({ resourceRef: { resourceType: 'games', resourceId: 'different-synthetic-game' } })
    await settle()
    expect(dialogElement()).toBeNull()

    listResult.resolve(makeCandidateList('old-resource-selection'))
    await settle()
    expect(bridge.cancelGameSessionBinding).toHaveBeenCalledWith({
      resourceRef: RESOURCE_REF,
      sessionId: SESSION_ID,
      scope: 'selection',
      selectionId: 'old-resource-selection',
    })
    expect(bridge.listGameSessionCandidates).toHaveBeenCalledTimes(1)
    expect(dialogElement()).toBeNull()
    expect(wrapper.emitted('bound')).toBeUndefined()
  })

  it('uses expiresAt to lock the old snapshot and refreshes without reselecting', async () => {
    const now = 50_000
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const bridge = makeBridge()
    bridge.listGameSessionCandidates
      .mockResolvedValueOnce(makeCandidateList('expired-selection', now - 1))
      .mockResolvedValueOnce(makeCandidateList('fresh-selection', now + 30_000, {
        ...CANDIDATE,
        candidateId: 'synthetic-candidate-2',
      }))
    const wrapper = mountDialog()
    await settle()

    expect(requireDialog().textContent).toContain('This process list has expired')
    expect(requireDialog().querySelector<HTMLInputElement>('input[type="radio"]')?.disabled).toBe(true)
    expect(requireDialog().querySelector<HTMLButtonElement>('.game-process-binding-dialog__confirm')?.disabled).toBe(true)

    requireDialog().querySelector<HTMLButtonElement>('.game-process-binding-dialog__refresh')?.click()
    await settle()
    const refreshedRadio = requireDialog().querySelector<HTMLInputElement>('input[type="radio"]')
    expect(bridge.listGameSessionCandidates).toHaveBeenCalledTimes(2)
    expect(refreshedRadio?.value).toBe('synthetic-candidate-2')
    expect(refreshedRadio?.checked).toBe(false)
    expect(requireDialog().querySelector<HTMLButtonElement>('.game-process-binding-dialog__confirm')?.disabled).toBe(true)
    expect(wrapper.emitted('bound')).toBeUndefined()
  })

  it('moves focus from an expiring radio to the readable list only when the radio had focus', async () => {
    const now = 80_000
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const deadlineCallbacks: Array<() => void> = []
    const originalSetTimeout = globalThis.setTimeout.bind(globalThis)
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((handler, timeout, ...args) => {
      if (typeof handler === 'function' && Number(timeout) > 1_000) {
        deadlineCallbacks.push(() => handler(...args))
        return 987 as unknown as ReturnType<typeof setTimeout>
      }
      return originalSetTimeout(handler, timeout, ...args)
    })
    const bridge = makeBridge()
    bridge.listGameSessionCandidates.mockResolvedValue(makeCandidateList('focus-expiry', now + 5_000))
    mountDialog()
    await settle()

    const dialog = requireDialog()
    const radio = dialog.querySelector<HTMLInputElement>('input[type="radio"]')
    const candidateList = dialog.querySelector<HTMLElement>('.game-process-binding-dialog__candidates')
    if (!radio || !candidateList) throw new Error('Expected the candidate radio and readable list')
    radio.focus()
    expect(document.activeElement).toBe(radio)
    vi.spyOn(Date, 'now').mockReturnValue(now + 5_001)
    deadlineCallbacks[0]?.()
    await settle()

    expect(radio.disabled).toBe(true)
    expect(candidateList.tabIndex).toBe(0)
    expect(document.activeElement).toBe(candidateList)
  })

  it('does not let one picker expiry take focus from another picker confirmation button', async () => {
    const now = 120_000
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const deadlineCallbacks: Array<() => void> = []
    const originalSetTimeout = globalThis.setTimeout.bind(globalThis)
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((handler, timeout, ...args) => {
      if (typeof handler === 'function' && Number(timeout) > 1_000) {
        deadlineCallbacks.push(() => handler(...args))
        return 654 as unknown as ReturnType<typeof setTimeout>
      }
      return originalSetTimeout(handler, timeout, ...args)
    })
    const bridge = makeBridge()
    bridge.listGameSessionCandidates.mockResolvedValue(makeCandidateList('first-expiry', now + 5_000))
    mountDialog({ sessionId: 'first-session' })
    await settle()

    const ownDialog = requireDialog()
    const otherModal = document.createElement('div')
    otherModal.setAttribute('role', 'dialog')
    otherModal.setAttribute('aria-modal', 'true')
    const otherConfirm = document.createElement('button')
    otherConfirm.className = 'game-process-binding-dialog__confirm'
    otherModal.appendChild(otherConfirm)
    document.body.appendChild(otherModal)
    const activeElementDescriptor = Object.getOwnPropertyDescriptor(document, 'activeElement')
    const ownDialogFocus = vi.spyOn(ownDialog, 'focus')
    Object.defineProperty(document, 'activeElement', { configurable: true, get: () => otherConfirm })
    try {
      vi.spyOn(Date, 'now').mockReturnValue(now + 5_001)
      deadlineCallbacks[0]?.()
      await settle()

      expect(ownDialogFocus).not.toHaveBeenCalled()
    } finally {
      if (activeElementDescriptor) Object.defineProperty(document, 'activeElement', activeElementDescriptor)
      else Reflect.deleteProperty(document, 'activeElement')
      otherModal.remove()
    }
  })

  it('locks every write and close path during one bind, then emits an immediately ended confirmed session', async () => {
    const bridge = makeBridge()
    const bindResult = deferred<GameSessionBindingOperationResult>()
    bridge.bindGameSessionCandidate.mockReturnValue(bindResult.promise)
    const wrapper = mountDialog()
    await settle()

    const dialog = requireDialog()
    const radio = dialog.querySelector<HTMLInputElement>('input[type="radio"]')
    if (!radio) throw new Error('Expected a process candidate radio')
    radio.checked = true
    radio.dispatchEvent(new Event('change', { bubbles: true }))
    await settle()
    const confirmButton = dialog.querySelector<HTMLButtonElement>('.game-process-binding-dialog__confirm')
    if (!confirmButton) throw new Error('Expected the process binding button')
    expect(confirmButton.disabled).toBe(false)
    confirmButton.focus()
    confirmButton.click()
    await settle()

    expect(bridge.bindGameSessionCandidate).toHaveBeenCalledTimes(1)
    expect(bridge.bindGameSessionCandidate).toHaveBeenCalledWith({
      resourceRef: RESOURCE_REF,
      sessionId: SESSION_ID,
      selectionId: 'synthetic-selection-1',
      candidateId: CANDIDATE.candidateId,
    })
    expect(dialog.querySelector<HTMLButtonElement>('.game-process-binding-dialog__refresh')?.disabled).toBe(true)
    expect(dialog.querySelector<HTMLButtonElement>('.game-process-binding-dialog__later')?.disabled).toBe(true)
    expect(dialog.querySelector<HTMLButtonElement>('.game-process-binding-dialog__abandon')?.disabled).toBe(true)
    expect(dialog.querySelector<HTMLButtonElement>('.fun-modal__close')?.disabled).toBe(true)
    expect(document.activeElement).toBe(dialog)
    expect(bridge.cancelGameSessionBinding).not.toHaveBeenCalled()
    dialog.querySelector('.fun-modal__overlay')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await settle()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    dialog.dispatchEvent(escape)
    await settle()
    expect(escape.defaultPrevented).toBe(true)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('cancel')).toBeUndefined()

    const ended = makeConfirmedSnapshot('ended')
    bindResult.resolve({ success: true, session: ended })
    await settle()
    expect(wrapper.emitted('session')?.[0]?.[0]).toMatchObject({ phase: 'ended', confirmedAt: ended.confirmedAt })
    expect(wrapper.emitted('bound')?.[0]?.[0]).toMatchObject({ phase: 'ended' })
    expect(bridge.syncGameSessions).not.toHaveBeenCalled()
    expect(dialogElement()).toBeNull()
  })

  it('moves focus to the dialog host while abandon disables its focused action', async () => {
    const bridge = makeBridge()
    const cancelResult = deferred<GameSessionBindingOperationResult>()
    bridge.cancelGameSessionBinding.mockReturnValue(cancelResult.promise)
    mountDialog()
    await settle()

    const dialog = requireDialog()
    const abandonButton = dialog.querySelector<HTMLButtonElement>('.game-process-binding-dialog__abandon')
    if (!abandonButton) throw new Error('Expected the abandon tracking button')
    abandonButton.focus()
    abandonButton.click()
    await settle()

    expect(document.activeElement).toBe(dialog)
    expect(dialog.querySelector<HTMLButtonElement>('.fun-modal__close')?.disabled).toBe(true)
    expect(dialog.querySelector<HTMLButtonElement>('.game-process-binding-dialog__later')?.disabled).toBe(true)
    expect(bridge.cancelGameSessionBinding).toHaveBeenCalledTimes(1)

    cancelResult.resolve({ success: true, session: makeBindingSnapshot('binding-closed') })
    await settle()
    expect(dialogElement()).toBeNull()
  })

  it('does one exact-target sync after BINDING_BUSY and does not retry bind', async () => {
    const bridge = makeBridge()
    const untracked = makeConfirmedSnapshot('untracked')
    bridge.bindGameSessionCandidate.mockResolvedValue({ success: false, error: 'BINDING_BUSY' })
    bridge.syncGameSessions.mockResolvedValue({ success: true, sessions: [untracked] })
    const wrapper = mountDialog()
    await settle()

    const dialog = requireDialog()
    const radio = dialog.querySelector<HTMLInputElement>('input[type="radio"]')
    if (!radio) throw new Error('Expected a process candidate radio')
    radio.checked = true
    radio.dispatchEvent(new Event('change', { bubbles: true }))
    await settle()
    const confirmButton = dialog.querySelector<HTMLButtonElement>('.game-process-binding-dialog__confirm')
    if (!confirmButton) throw new Error('Expected the process binding button')
    expect(confirmButton.disabled).toBe(false)
    confirmButton.click()
    await settle()

    expect(bridge.bindGameSessionCandidate).toHaveBeenCalledTimes(1)
    expect(bridge.syncGameSessions).toHaveBeenCalledTimes(1)
    expect(bridge.syncGameSessions).toHaveBeenCalledWith({
      targets: [{ resourceRef: RESOURCE_REF, sessionId: SESSION_ID }],
    })
    expect(wrapper.emitted('bound')?.[0]?.[0]).toMatchObject({ phase: 'untracked', canTerminate: false })
    expect(dialogElement()).toBeNull()
  })

  it('emits one confirmed snapshot when abandoning races with a bound session', async () => {
    const bridge = makeBridge()
    const confirmed = makeConfirmedSnapshot('running')
    bridge.cancelGameSessionBinding.mockResolvedValue({ success: true, session: confirmed })
    const wrapper = mountDialog()
    await settle()

    requireDialog().querySelector<HTMLButtonElement>('.game-process-binding-dialog__abandon')?.click()
    await settle()

    expect(bridge.cancelGameSessionBinding).toHaveBeenCalledWith({
      resourceRef: RESOURCE_REF,
      sessionId: SESSION_ID,
      scope: 'attempt',
    })
    expect(wrapper.emitted('session')).toHaveLength(1)
    expect(wrapper.emitted('bound')).toHaveLength(1)
    expect(wrapper.emitted('bound')?.[0]?.[0]).toMatchObject({ phase: 'running', confirmedAt: confirmed.confirmedAt })
    expect(dialogElement()).toBeNull()
  })

  it('maps PROCESS_SCOPE_UNAVAILABLE to a generic retry message without a permission claim', async () => {
    const bridge = makeBridge()
    bridge.listGameSessionCandidates.mockResolvedValue({ success: false, error: 'PROCESS_SCOPE_UNAVAILABLE' })
    mountDialog()
    await settle()

    const text = requireDialog().textContent ?? ''
    expect(text).toContain('Processes are temporarily unavailable')
    expect(text.toLowerCase()).not.toContain('permission')
    expect(text.toLowerCase()).not.toContain('elevat')
  })

  it('keeps FunModal closable by default when the new guard prop is omitted', async () => {
    const wrapper = mount(FunModal, { props: { modelValue: true, title: 'A default modal' } })
    mounted.push(wrapper)

    await wrapper.get('.fun-modal__close').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
  })
})
