import { describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { WORKSPACE_PANEL_BOUNDS } from '../../composables/useWorkspacePanels'
import AdaptiveWorkspaceShell from '../../components/ui-shell/AdaptiveWorkspaceShell.vue'

type PanelSide = 'left' | 'right'
type PointerCaptureFixture = {
  setError: unknown | null
  releaseError: unknown | null
  has(target: HTMLElement, pointerId: number): boolean
  lose(target: HTMLElement, pointerId: number): void
  restore(): void
}

function createWindowListenerSpies() {
  return {
    addWindowListener: vi.spyOn(window, 'addEventListener'),
    removeWindowListener: vi.spyOn(window, 'removeEventListener'),
  }
}

function createElementListenerSpies(target: HTMLElement) {
  return {
    addElementListener: vi.spyOn(target, 'addEventListener'),
    removeElementListener: vi.spyOn(target, 'removeEventListener'),
  }
}

type WindowListenerSpies = ReturnType<typeof createWindowListenerSpies>
type ElementListenerSpies = ReturnType<typeof createElementListenerSpies>

type ShellHarness = {
  wrapper: VueWrapper
  leftHandle: HTMLElement
  rightHandle: HTMLElement
  pointerCapture: PointerCaptureFixture
  addWindowListener: WindowListenerSpies['addWindowListener']
  removeWindowListener: WindowListenerSpies['removeWindowListener']
  addLeftListener: ElementListenerSpies['addElementListener']
  removeLeftListener: ElementListenerSpies['removeElementListener']
  vueErrors: unknown[]
  feedWidthUpdate(side: PanelSide): Promise<number>
  feedWidthCancellation(side: PanelSide, width: number): Promise<void>
  unmount(): void
}

function pointerEvent(type: string, pointerId: number, clientX: number): PointerEvent {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperties(event, {
    pointerId: { configurable: true, value: pointerId },
    clientX: { configurable: true, value: clientX },
  })
  return event as PointerEvent
}

function dispatchPointer(target: EventTarget, type: string, pointerId: number, clientX = 100): void {
  target.dispatchEvent(pointerEvent(type, pointerId, clientX))
}

function installPointerCaptureFixture(): PointerCaptureFixture {
  const names = ['setPointerCapture', 'hasPointerCapture', 'releasePointerCapture'] as const
  const originals = new Map<string, PropertyDescriptor | undefined>(
    names.map(name => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)]),
  )
  const captures = new Map<HTMLElement, Set<number>>()
  let setError: unknown | null = null
  let releaseError: unknown | null = null

  Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', {
    configurable: true,
    writable: true,
    value: function (this: HTMLElement, pointerId: number) {
      if (setError !== null) throw setError
      const owned = captures.get(this) ?? new Set<number>()
      owned.add(pointerId)
      captures.set(this, owned)
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', {
    configurable: true,
    writable: true,
    value: function (this: HTMLElement, pointerId: number) {
      return captures.get(this)?.has(pointerId) ?? false
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', {
    configurable: true,
    writable: true,
    value: function (this: HTMLElement, pointerId: number) {
      if (releaseError !== null) throw releaseError
      const owned = captures.get(this)
      if (!owned?.delete(pointerId)) return
      this.dispatchEvent(pointerEvent('lostpointercapture', pointerId, 100))
    },
  })

  return {
    get setError() {
      return setError
    },
    set setError(value: unknown | null) {
      setError = value
    },
    get releaseError() {
      return releaseError
    },
    set releaseError(value: unknown | null) {
      releaseError = value
    },
    has(target, pointerId) {
      return captures.get(target)?.has(pointerId) ?? false
    },
    lose(target, pointerId) {
      if (!captures.get(target)?.delete(pointerId)) return
      target.dispatchEvent(pointerEvent('lostpointercapture', pointerId, 100))
    },
    restore() {
      captures.clear()
      for (const [name, descriptor] of originals) {
        if (descriptor === undefined) {
          delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name]
        } else {
          Object.defineProperty(HTMLElement.prototype, name, descriptor)
        }
      }
    },
  }
}

async function withShell(run: (harness: ShellHarness) => void | Promise<void>): Promise<void> {
  const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  const originalBodyCursor = document.body.style.cursor
  const originalBodyUserSelect = document.body.style.userSelect
  const originalRootFontSize = document.documentElement.style.fontSize
  const pointerCapture = installPointerCaptureFixture()
  const vueErrors: unknown[] = []
  const attachTarget = document.createElement('div')
  document.body.appendChild(attachTarget)
  const matchMedia = (query: string) => {
    const maxWidth = Number(query.match(/max-width:\s*(\d+)px/)?.[1] ?? 0)
    return {
      media: query,
      matches: 1280 <= maxWidth,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList
  }
  vi.stubGlobal('matchMedia', matchMedia)
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: matchMedia })
  document.body.style.cursor = 'help'
  document.body.style.userSelect = 'text'
  document.documentElement.style.fontSize = '16px'

  let wrapper: VueWrapper | null = null
  let mounted = false
  const controlledWidths = { left: 12, right: 16 }
  const processedWidthUpdates: Record<PanelSide, number> = { left: 0, right: 0 }
  const processedWidthCancellations: Record<PanelSide, number> = { left: 0, right: 0 }
  async function applyControlledWidth(side: PanelSide, width: number): Promise<void> {
    if (wrapper === null) throw new Error('Cannot update width props after the shell was unmounted')
    controlledWidths[side] = width
    if (side === 'left') await wrapper.setProps({ leftWidthRem: width })
    else await wrapper.setProps({ rightWidthRem: width })
    await nextTick()
  }
  async function feedWidthUpdate(side: PanelSide): Promise<number> {
    if (wrapper === null) throw new Error('Cannot feed width events after the shell was unmounted')
    const eventName = side === 'left' ? 'update:left-width-rem' : 'update:right-width-rem'
    const events = wrapper.emitted(eventName) ?? []
    const pending = events.slice(processedWidthUpdates[side])
    if (pending.length === 0) throw new Error('Expected a public width update event for the resized panel')
    for (const event of pending) {
      const width = event[0]
      if (typeof width !== 'number') throw new Error('Expected a numeric public width update event')
      controlledWidths[side] = width
    }
    processedWidthUpdates[side] = events.length
    await applyControlledWidth(side, controlledWidths[side])
    return controlledWidths[side]
  }
  async function feedWidthCancellation(side: PanelSide, width: number): Promise<void> {
    if (wrapper === null) throw new Error('Cannot feed width cancellation after the shell was unmounted')
    const eventName = side === 'left' ? cancelEvent('left') : cancelEvent('right')
    const events = wrapper.emitted(eventName) ?? []
    const pending = events.slice(processedWidthCancellations[side])
    if (pending.length === 0) throw new Error('Expected a public width cancellation event for the resized panel')
    processedWidthCancellations[side] = events.length
    await applyControlledWidth(side, width)
  }
  const unmount = () => {
    if (!mounted || wrapper === null) return
    mounted = false
    wrapper.unmount()
  }

  try {
    wrapper = mount(AdaptiveWorkspaceShell, {
      props: {
        leftOpen: true,
        rightOpen: true,
        resizable: true,
        leftWidthRem: 12,
        rightWidthRem: 16,
        leftWidthMinRem: 4,
        rightWidthMinRem: 5,
        leftWidthMaxRem: 28,
        rightWidthMaxRem: 29,
      },
      slots: {
        header: '<h1>Library</h1>',
        left: '<nav>Collections</nav>',
        main: '<article>Resources</article>',
        right: '<section>Details</section>',
      },
      attachTo: attachTarget,
      global: {
        config: {
          errorHandler(error) {
            vueErrors.push(error)
          },
        },
      },
    })
    mounted = true
    await nextTick()

    const leftHandle = wrapper.get('.adaptive-workspace-shell__resize-handle--left').element as HTMLElement
    const rightHandle = wrapper.get('.adaptive-workspace-shell__resize-handle--right').element as HTMLElement
    const windowListenerSpies = createWindowListenerSpies()
    const leftListenerSpies = createElementListenerSpies(leftHandle)
    await run({
      wrapper,
      leftHandle,
      rightHandle,
      pointerCapture,
      addWindowListener: windowListenerSpies.addWindowListener,
      removeWindowListener: windowListenerSpies.removeWindowListener,
      addLeftListener: leftListenerSpies.addElementListener,
      removeLeftListener: leftListenerSpies.removeElementListener,
      vueErrors,
      feedWidthUpdate,
      feedWidthCancellation,
      unmount,
    })
  } finally {
    try {
      unmount()
    } finally {
      attachTarget.remove()
      pointerCapture.restore()
      document.body.style.cursor = originalBodyCursor
      document.body.style.userSelect = originalBodyUserSelect
      document.documentElement.style.fontSize = originalRootFontSize
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
      if (originalMatchMedia === undefined) {
        delete (window as unknown as Record<string, unknown>).matchMedia
      } else {
        Object.defineProperty(window, 'matchMedia', originalMatchMedia)
      }
    }
  }
}

function expectWindowListenersRemoved(
  harness: ShellHarness,
  eventNames: string[],
): void {
  for (const eventName of eventNames) {
    const registrations = harness.addWindowListener.mock.calls
      .filter(([registeredName]) => registeredName === eventName)
    expect(registrations.length, eventName + ' listener should be registered').toBeGreaterThan(0)
    for (const [registeredName, listener] of registrations) {
      expect(harness.removeWindowListener).toHaveBeenCalledWith(registeredName, listener)
    }
  }
}

function expectLeftLostCaptureListenerRemoved(harness: ShellHarness): void {
  const listener = harness.addLeftListener.mock.calls
    .find(([eventName]) => eventName === 'lostpointercapture')?.[1]
  expect(listener, 'the active separator owns one lost-capture listener').toBeDefined()
  expect(harness.removeLeftListener).toHaveBeenCalledWith('lostpointercapture', listener)
}

function commitEvent(side: PanelSide) {
  return side === 'left' ? 'commit:left-width-rem' : 'commit:right-width-rem'
}

function cancelEvent(side: PanelSide) {
  return side === 'left' ? 'cancel:left-width-rem' : 'cancel:right-width-rem'
}

describe('AdaptiveWorkspaceShell pointer-capture resize ownership', () => {
  it('commits one left resize using client pixels divided by the root rem size', async () => {
    await withShell(harness => {
      dispatchPointer(harness.leftHandle, 'pointerdown', 41, 100)
      dispatchPointer(harness.leftHandle, 'pointermove', 41, 132)
      expect(harness.wrapper.emitted('update:left-width-rem')).toEqual([[14]])

      dispatchPointer(harness.leftHandle, 'pointerup', 41, 132)
      dispatchPointer(harness.leftHandle, 'pointerup', 41, 132)
      expect(harness.wrapper.emitted(commitEvent('left'))).toEqual([[14]])
      expect(harness.wrapper.emitted(cancelEvent('left'))).toBeUndefined()
      expect(document.body.style.cursor).toBe('help')
      expect(document.body.style.userSelect).toBe('text')
      expectWindowListenersRemoved(harness, ['pointermove', 'pointerup', 'pointercancel', 'blur'])
      expectLeftLostCaptureListenerRemoved(harness)
    })
  })

  it('uses the reverse horizontal direction for a right resize at the same root rem size', async () => {
    await withShell(harness => {
      dispatchPointer(harness.rightHandle, 'pointerdown', 42, 100)
      dispatchPointer(harness.rightHandle, 'pointermove', 42, 68)
      expect(harness.wrapper.emitted('update:right-width-rem')).toEqual([[18]])

      dispatchPointer(harness.rightHandle, 'pointerup', 42, 68)
      expect(harness.wrapper.emitted(commitEvent('right'))).toEqual([[18]])
      expect(harness.wrapper.emitted(cancelEvent('right'))).toBeUndefined()
    })
  })

  it('clamps pointer drafts to each panel bound', async () => {
    await withShell(async harness => {
      dispatchPointer(harness.leftHandle, 'pointerdown', 45, 100)
      dispatchPointer(window, 'pointermove', 45, 1000)
      expect(await harness.feedWidthUpdate('left')).toBe(28)
      expect(harness.leftHandle.getAttribute('aria-valuemin')).toBe('4')
      expect(harness.leftHandle.getAttribute('aria-valuemax')).toBe('28')
      expect(harness.leftHandle.getAttribute('aria-valuenow')).toBe('28')
      dispatchPointer(window, 'pointerup', 45, 1000)
      await nextTick()
      expect(harness.leftHandle.getAttribute('aria-valuenow')).toBe('28')
      expect(harness.wrapper.emitted('update:left-width-rem')).toEqual([[28]])
      expect(harness.wrapper.emitted(commitEvent('left'))).toEqual([[28]])
      expect(harness.wrapper.emitted(cancelEvent('left'))).toBeUndefined()

      dispatchPointer(harness.rightHandle, 'pointerdown', 46, 100)
      dispatchPointer(window, 'pointermove', 46, 1000)
      expect(await harness.feedWidthUpdate('right')).toBe(5)
      expect(harness.rightHandle.getAttribute('aria-valuemin')).toBe('5')
      expect(harness.rightHandle.getAttribute('aria-valuemax')).toBe('29')
      expect(harness.rightHandle.getAttribute('aria-valuenow')).toBe('5')
      dispatchPointer(window, 'pointercancel', 46, 1000)
      await harness.feedWidthCancellation('right', 16)
      expect(harness.rightHandle.getAttribute('aria-valuenow')).toBe('16')
      expect(harness.wrapper.emitted('update:right-width-rem')).toEqual([[5]])
      expect(harness.wrapper.emitted(commitEvent('right'))).toBeUndefined()
      expect(harness.wrapper.emitted(cancelEvent('right'))).toEqual([[]])
      expect(harness.wrapper.emitted('resize-start')).toEqual([['left'], ['right']])
    })
  })

  it('ignores pointerup, pointercancel, and lost-capture events owned by another pointer or separator', async () => {
    await withShell(harness => {
      dispatchPointer(harness.leftHandle, 'pointerdown', 51, 100)
      dispatchPointer(harness.leftHandle, 'pointercancel', 52, 100)
      dispatchPointer(harness.leftHandle, 'lostpointercapture', 52, 100)
      dispatchPointer(harness.rightHandle, 'lostpointercapture', 51, 100)
      dispatchPointer(harness.leftHandle, 'pointerup', 52, 100)

      expect(harness.wrapper.emitted(cancelEvent('left'))).toBeUndefined()
      expect(harness.wrapper.emitted(commitEvent('left'))).toBeUndefined()
      expect(harness.pointerCapture.has(harness.leftHandle, 51)).toBe(true)

      dispatchPointer(harness.leftHandle, 'pointerup', 51, 100)
      expect(harness.wrapper.emitted(commitEvent('left'))).toHaveLength(1)
      expect(harness.wrapper.emitted(cancelEvent('left'))).toBeUndefined()
    })
  })

  it('cancels exactly once for the matching pointercancel event', async () => {
    await withShell(harness => {
      dispatchPointer(harness.leftHandle, 'pointerdown', 61, 100)
      dispatchPointer(harness.leftHandle, 'pointermove', 61, 124)
      dispatchPointer(harness.leftHandle, 'pointercancel', 61, 124)
      dispatchPointer(harness.leftHandle, 'pointerup', 61, 124)

      expect(harness.wrapper.emitted(cancelEvent('left'))).toHaveLength(1)
      expect(harness.wrapper.emitted(commitEvent('left'))).toBeUndefined()
      expect(document.body.style.cursor).toBe('help')
      expect(document.body.style.userSelect).toBe('text')
      expectWindowListenersRemoved(harness, ['pointermove', 'pointerup', 'pointercancel', 'blur'])
      expectLeftLostCaptureListenerRemoved(harness)
    })
  })

  it('cancels an unexpectedly lost owner capture and restores the body styles', async () => {
    await withShell(harness => {
      dispatchPointer(harness.leftHandle, 'pointerdown', 71, 100)
      dispatchPointer(harness.leftHandle, 'pointermove', 71, 124)
      harness.pointerCapture.lose(harness.leftHandle, 71)

      expect(harness.wrapper.emitted(cancelEvent('left'))).toHaveLength(1)
      expect(harness.wrapper.emitted(commitEvent('left'))).toBeUndefined()
      expect(harness.pointerCapture.has(harness.leftHandle, 71)).toBe(false)
      expect(document.body.style.cursor).toBe('help')
      expect(document.body.style.userSelect).toBe('text')
      expectWindowListenersRemoved(harness, ['pointermove', 'pointerup', 'pointercancel', 'blur'])
      expectLeftLostCaptureListenerRemoved(harness)
    })
  })

  it('cancels a pointer draft on window blur and removes only its listeners', async () => {
    await withShell(harness => {
      dispatchPointer(harness.leftHandle, 'pointerdown', 81, 100)
      dispatchPointer(harness.leftHandle, 'pointermove', 81, 124)
      window.dispatchEvent(new Event('blur'))

      expect(harness.wrapper.emitted(cancelEvent('left'))).toHaveLength(1)
      expect(harness.wrapper.emitted(commitEvent('left'))).toBeUndefined()
      expect(harness.pointerCapture.has(harness.leftHandle, 81)).toBe(false)
      expect(document.body.style.cursor).toBe('help')
      expect(document.body.style.userSelect).toBe('text')
      expectWindowListenersRemoved(harness, ['pointermove', 'pointerup', 'pointercancel', 'blur'])
      expectLeftLostCaptureListenerRemoved(harness)
    })
  })

  it('cancels the pointer draft on Escape without changing overlay focus behavior', async () => {
    await withShell(harness => {
      dispatchPointer(harness.leftHandle, 'pointerdown', 91, 100)
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))

      expect(harness.wrapper.emitted(cancelEvent('left'))).toHaveLength(1)
      expect(harness.wrapper.emitted(commitEvent('left'))).toBeUndefined()
      expect(document.body.style.cursor).toBe('help')
      expect(document.body.style.userSelect).toBe('text')
      expectWindowListenersRemoved(harness, ['pointermove', 'pointerup', 'pointercancel', 'blur'])
      expectLeftLostCaptureListenerRemoved(harness)
    })
  })

  it('cancels the pointer draft during Vue unmount and removes the owner listeners', async () => {
    await withShell(harness => {
      dispatchPointer(harness.leftHandle, 'pointerdown', 101, 100)
      dispatchPointer(harness.leftHandle, 'pointermove', 101, 124)
      harness.unmount()

      expect(harness.wrapper.emitted(cancelEvent('left'))).toHaveLength(1)
      expect(harness.wrapper.emitted(commitEvent('left'))).toBeUndefined()
      expect(harness.pointerCapture.has(harness.leftHandle, 101)).toBe(false)
      expect(document.body.style.cursor).toBe('help')
      expect(document.body.style.userSelect).toBe('text')
      expectWindowListenersRemoved(harness, ['pointermove', 'pointerup', 'pointercancel', 'blur'])
      expectLeftLostCaptureListenerRemoved(harness)
    })
  })

  it('does not turn a synchronous lost-capture event from release into a second result', async () => {
    await withShell(harness => {
      dispatchPointer(harness.leftHandle, 'pointerdown', 111, 100)
      dispatchPointer(harness.leftHandle, 'pointermove', 111, 124)
      dispatchPointer(harness.leftHandle, 'pointerup', 111, 124)

      expect(harness.wrapper.emitted(commitEvent('left'))).toEqual([[13.5]])
      expect(harness.wrapper.emitted(cancelEvent('left'))).toBeUndefined()
      expectWindowListenersRemoved(harness, ['pointermove', 'pointerup', 'pointercancel', 'blur'])
      expectLeftLostCaptureListenerRemoved(harness)
    })
  })

  it('cancels and cleans up when setPointerCapture throws, while reporting the original error', async () => {
    await withShell(harness => {
      const failure = new Error('capture denied by the host')
      harness.pointerCapture.setError = failure
      dispatchPointer(harness.leftHandle, 'pointerdown', 121, 100)

      expect(harness.vueErrors).toContain(failure)
      expect(harness.wrapper.emitted(cancelEvent('left'))).toHaveLength(1)
      expect(harness.wrapper.emitted(commitEvent('left'))).toBeUndefined()
      expect(document.body.style.cursor).toBe('help')
      expect(document.body.style.userSelect).toBe('text')
      expectWindowListenersRemoved(harness, ['pointermove', 'pointerup', 'pointercancel', 'blur'])
      expectLeftLostCaptureListenerRemoved(harness)
    })
  })

  it('cancels and cleans up when releasePointerCapture throws instead of committing', async () => {
    await withShell(harness => {
      const failure = new Error('capture release failed')
      harness.pointerCapture.releaseError = failure
      dispatchPointer(harness.leftHandle, 'pointerdown', 131, 100)
      dispatchPointer(harness.leftHandle, 'pointermove', 131, 124)

      let observedReleaseError: unknown
      const pointerUpListener = harness.addWindowListener.mock.calls
        .find(([eventName]) => eventName === 'pointerup')?.[1]
      if (typeof pointerUpListener !== 'function') throw new Error('Expected the active window pointerup listener')
      try {
        // Invoke the registered native listener directly; EventTarget reports listener exceptions instead of rethrowing them from dispatchEvent.
        pointerUpListener(pointerEvent('pointerup', 131, 124))
      } catch (error) {
        observedReleaseError = error
      }
      expect(observedReleaseError).toBe(failure)
      expect(harness.wrapper.emitted(cancelEvent('left'))).toHaveLength(1)
      expect(harness.wrapper.emitted(commitEvent('left'))).toBeUndefined()
      expect(document.body.style.cursor).toBe('help')
      expect(document.body.style.userSelect).toBe('text')
      expectWindowListenersRemoved(harness, ['pointermove', 'pointerup', 'pointercancel', 'blur'])
      expectLeftLostCaptureListenerRemoved(harness)
    })
  })

  it('honors keyboard bounds and restores the configured default width', async () => {
    await withShell(async harness => {
      harness.leftHandle.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Home',
      }))
      expect(await harness.feedWidthUpdate('left')).toBe(4)
      expect(harness.leftHandle.getAttribute('aria-valuemin')).toBe('4')
      expect(harness.leftHandle.getAttribute('aria-valuemax')).toBe('28')
      expect(harness.leftHandle.getAttribute('aria-valuenow')).toBe('4')
      harness.leftHandle.dispatchEvent(new KeyboardEvent('keyup', {
        bubbles: true,
        cancelable: true,
        key: 'Home',
      }))
      await nextTick()
      expect(harness.leftHandle.getAttribute('aria-valuenow')).toBe('4')
      expect(harness.wrapper.emitted('update:left-width-rem')).toEqual([[4]])
      expect(harness.wrapper.emitted(commitEvent('left'))).toEqual([[4]])
      expect(harness.wrapper.emitted(cancelEvent('left'))).toBeUndefined()

      harness.rightHandle.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'End',
      }))
      expect(await harness.feedWidthUpdate('right')).toBe(29)
      expect(harness.rightHandle.getAttribute('aria-valuemin')).toBe('5')
      expect(harness.rightHandle.getAttribute('aria-valuemax')).toBe('29')
      expect(harness.rightHandle.getAttribute('aria-valuenow')).toBe('29')
      harness.rightHandle.dispatchEvent(new KeyboardEvent('keyup', {
        bubbles: true,
        cancelable: true,
        key: 'End',
      }))
      await nextTick()
      expect(harness.rightHandle.getAttribute('aria-valuenow')).toBe('29')
      expect(harness.wrapper.emitted('update:right-width-rem')).toEqual([[29]])
      expect(harness.wrapper.emitted(commitEvent('right'))).toEqual([[29]])
      expect(harness.wrapper.emitted(cancelEvent('right'))).toBeUndefined()

      harness.leftHandle.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'ArrowRight',
      }))
      expect(await harness.feedWidthUpdate('left')).toBe(4.5)
      expect(harness.leftHandle.getAttribute('aria-valuenow')).toBe('4.5')
      harness.leftHandle.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Escape',
      }))
      await harness.feedWidthCancellation('left', 4)
      expect(harness.leftHandle.getAttribute('aria-valuenow')).toBe('4')
      expect(harness.wrapper.emitted(cancelEvent('left'))).toEqual([[]])

      await harness.wrapper.get('.adaptive-workspace-shell__resize-reset-space--left .adaptive-workspace-shell__resize-reset').trigger('click')
      expect(await harness.feedWidthUpdate('left')).toBe(WORKSPACE_PANEL_BOUNDS.left.default)
      expect(harness.leftHandle.getAttribute('aria-valuenow')).toBe(String(WORKSPACE_PANEL_BOUNDS.left.default))
      const leftCommits = harness.wrapper.emitted(commitEvent('left'))
      expect(leftCommits).toEqual([[4], [WORKSPACE_PANEL_BOUNDS.left.default]])
      expect(harness.wrapper.emitted('update:left-width-rem')).toEqual([
        [4],
        [4.5],
        [WORKSPACE_PANEL_BOUNDS.left.default],
      ])
      expect(harness.wrapper.emitted('resize-start')).toEqual([
        ['left'],
        ['right'],
        ['left'],
        ['left'],
      ])
    })
  })

  it('settles keyboard resize once whether separator blur or keyup arrives first', async () => {
    await withShell(harness => {
      harness.leftHandle.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'ArrowRight',
      }))
      harness.leftHandle.dispatchEvent(new Event('blur'))
      harness.leftHandle.dispatchEvent(new KeyboardEvent('keyup', {
        bubbles: true,
        cancelable: true,
        key: 'ArrowRight',
      }))
      expect(harness.wrapper.emitted(commitEvent('left'))).toHaveLength(1)
      expect(harness.wrapper.emitted(cancelEvent('left'))).toBeUndefined()

      harness.rightHandle.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'ArrowLeft',
      }))
      harness.rightHandle.dispatchEvent(new KeyboardEvent('keyup', {
        bubbles: true,
        cancelable: true,
        key: 'ArrowLeft',
      }))
      harness.rightHandle.dispatchEvent(new Event('blur'))
      expect(harness.wrapper.emitted(commitEvent('right'))).toHaveLength(1)
      expect(harness.wrapper.emitted(cancelEvent('right'))).toBeUndefined()
    })
  })

  it('cancels an unfinished keyboard draft on window blur before later keyup or separator blur', async () => {
    await withShell(harness => {
      harness.leftHandle.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'ArrowRight',
      }))
      window.dispatchEvent(new Event('blur'))
      harness.leftHandle.dispatchEvent(new Event('blur'))
      harness.leftHandle.dispatchEvent(new KeyboardEvent('keyup', {
        bubbles: true,
        cancelable: true,
        key: 'ArrowRight',
      }))

      expect(harness.wrapper.emitted(cancelEvent('left'))).toHaveLength(1)
      expect(harness.wrapper.emitted(commitEvent('left'))).toBeUndefined()
    })
  })
})

describe('AdaptiveWorkspaceShell all-host width observation', () => {
  it('observes fixed and resizable hosts and disconnects each owner independently', async () => {
    const observers: Array<{
      observe: ReturnType<typeof vi.fn>
      disconnect: ReturnType<typeof vi.fn>
    }> = []
    class TestResizeObserver {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()

      constructor(_callback: ResizeObserverCallback) {
        observers.push(this)
      }
    }
    vi.stubGlobal('ResizeObserver', TestResizeObserver)
    const addWindowListener = vi.spyOn(window, 'addEventListener')
    const removeWindowListener = vi.spyOn(window, 'removeEventListener')
    const attachTarget = document.createElement('div')
    document.body.appendChild(attachTarget)
    let wrapper: VueWrapper | null = null
    const unmount = () => {
      const current = wrapper
      wrapper = null
      current?.unmount()
    }

    try {
      wrapper = mount(AdaptiveWorkspaceShell, {
        props: { leftOpen: true, rightOpen: false },
        slots: { left: '<nav>Collections</nav>', main: '<article>Resources</article>' },
        attachTo: attachTarget,
      })
      await nextTick()
      const defaultRoot = wrapper.get('.adaptive-workspace-shell')
      expect(defaultRoot.attributes('data-resizable')).toBeUndefined()
      expect(defaultRoot.find('.adaptive-workspace-shell__resize-handle').exists()).toBe(false)
      expect(observers).toHaveLength(1)
      expect(observers[0].observe).toHaveBeenCalledWith(defaultRoot.element)
      const fixedRegistrations = addWindowListener.mock.calls.filter(([name]) => name === 'resize')
      expect(fixedRegistrations).toHaveLength(1)
      Object.defineProperty(defaultRoot.element, 'clientWidth', { configurable: true, value: 640 })
      window.dispatchEvent(new Event('resize'))
      expect(wrapper.emitted('update:host-width')).toEqual([[640]])
      expect(wrapper.emitted('update:left-width-rem')).toBeUndefined()
      unmount()
      expect(observers[0].disconnect).toHaveBeenCalledTimes(1)
      expect(removeWindowListener).toHaveBeenCalledWith('resize', fixedRegistrations[0][1])

      wrapper = mount(AdaptiveWorkspaceShell, {
        props: { leftOpen: true, rightOpen: false, resizable: true, leftWidthRem: 12 },
        slots: { left: '<nav>Collections</nav>', main: '<article>Resources</article>' },
        attachTo: attachTarget,
      })
      await nextTick()
      const optedInRoot = wrapper.get('.adaptive-workspace-shell')
      expect(optedInRoot.attributes('data-resizable')).toBe('true')
      expect(observers).toHaveLength(2)
      expect(observers[1].observe).toHaveBeenCalledWith(optedInRoot.element)
      const registrations = addWindowListener.mock.calls.filter(([name]) => name === 'resize')
      expect(registrations).toHaveLength(2)
      const resizeRegistration = registrations[1]
      expect(resizeRegistration[1]).not.toBe(fixedRegistrations[0][1])
      Object.defineProperty(optedInRoot.element, 'clientWidth', { configurable: true, value: 960 })
      window.dispatchEvent(new Event('resize'))
      expect(wrapper.emitted('update:host-width')).toEqual([[960]])
      expect(resizeRegistration).toBeDefined()

      unmount()
      expect(observers[0].disconnect).toHaveBeenCalledTimes(1)
      expect(observers[1].disconnect).toHaveBeenCalledTimes(1)
      expect(removeWindowListener).toHaveBeenCalledWith(resizeRegistration?.[0], resizeRegistration?.[1])
    } finally {
      try {
        unmount()
      } finally {
        attachTarget.remove()
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
      }
    }
  })
})

