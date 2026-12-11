import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AdaptiveWorkspaceShell from '../../components/ui-shell/AdaptiveWorkspaceShell.vue'
import { useWorkspacePanels } from '../../composables/useWorkspacePanels'

type QueryListener = (event: MediaQueryListEvent) => void
const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')

function installMatchMedia(width: number) {
  const listeners = new Map<string, Set<QueryListener>>()
  const removeEventListener = vi.fn((query: string, listener: QueryListener) => listeners.get(query)?.delete(listener))
  const matchMedia = vi.fn((query: string) => {
    const set = listeners.get(query) ?? new Set<QueryListener>()
    listeners.set(query, set)
    const limit = Number(query.match(/max-width:\s*(\d+)px/)?.[1] ?? 0)
    return {
      media: query,
      matches: width <= limit,
      onchange: null,
      addEventListener: (_type: string, listener: QueryListener) => set.add(listener),
      removeEventListener: (_type: string, listener: QueryListener) => removeEventListener(query, listener),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList
  })
  vi.stubGlobal('matchMedia', matchMedia)
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: matchMedia })
  return { matchMedia, removeEventListener }
}

function mountShell(width = 1280, props: { leftOpen?: boolean; rightOpen?: boolean; overlayCloseRail?: boolean } = {}) {
  installMatchMedia(width)
  return mount(AdaptiveWorkspaceShell, {
    props: {
      leftOpen: props.leftOpen ?? true,
      rightOpen: props.rightOpen ?? true,
      overlayCloseRail: props.overlayCloseRail ?? false,
    },
    slots: {
      header: '<h1>Library</h1>',
      left: '<nav>Collections</nav>',
      main: '<article>Resources</article>',
      right: '<section>Details</section>',
    },
  })
}

function mountShellWithSlots({
  left = false,
  right = false,
  width = 1280,
}: { left?: boolean; right?: boolean; width?: number } = {}) {
  installMatchMedia(width)
  const slots: Record<string, string> = {
    header: '<h1>Library</h1>',
    main: '<article>Resources</article>',
  }
  if (left) slots.left = '<nav>Collections</nav>'
  if (right) slots.right = '<section>Details</section>'
  return mount(AdaptiveWorkspaceShell, {
    props: { leftOpen: left, rightOpen: right },
    slots,
  })
}

/** shell 内的 header 旧 toggle 按钮（排除浮层内的新关闭按钮）。 */
function headerToggles(wrapper: ReturnType<typeof mountShell>) {
  return wrapper.findAll('button.adaptive-workspace-shell__toggle')
}

/**
 * 真实持有 leftOpen/rightOpen 的受控父组件：
 * 复现“关闭请求 → 父确认 → 面板移除 → 焦点归还”，以及父组件在关闭事件中开弹窗/立即重开等反例。
 */
const ControlledShellHost = defineComponent({
  name: 'ControlledShellHost',
  components: { AdaptiveWorkspaceShell },
  props: {
    initialLeftOpen: { type: Boolean, default: true },
    initialRightOpen: { type: Boolean, default: false },
    rail: { type: Boolean, default: true },
    openDialogOnClose: { type: Boolean, default: false },
    /** 本次关闭 emit 期间要打开的弹窗类型；两者都是项目真实结构（根节点无 aria-modal）。 */
    closeDialogKind: { type: String as () => 'alert' | 'confirm', default: 'alert' },
    reopenOnClose: { type: Boolean, default: false },
    rightCloseBehavior: { type: String as () => 'accept' | 'reject' | 'reopen', default: 'accept' },
  },
  setup(props) {
    const leftOpen = ref(props.initialLeftOpen)
    const rightOpen = ref(props.initialRightOpen)
    const dialogOpen = ref(false)
    const consumedEscapeCount = ref(0)
    const updateRight = (open: boolean) => {
      if (open) {
        rightOpen.value = true
        return
      }
      if (props.rightCloseBehavior === 'reject') return
      if (props.rightCloseBehavior === 'reopen') {
        rightOpen.value = false
        rightOpen.value = true
        return
      }
      rightOpen.value = false
    }
    const toggles = (event: boolean) => {
      if (props.openDialogOnClose) dialogOpen.value = true
      if (props.reopenOnClose) leftOpen.value = true
      else leftOpen.value = event
    }
    /** 已被内部控件消费的 Escape：记录计数器并阻止默认，行为与生产内层消费者一致。 */
    const consumeEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      consumedEscapeCount.value += 1
      event.preventDefault()
    }
    return { leftOpen, rightOpen, dialogOpen, toggles, updateRight, consumeEscape, consumedEscapeCount }
  },
  template: `
    <div>
      <AdaptiveWorkspaceShell
        :left-open="leftOpen"
        :right-open="rightOpen"
        :overlay-close-rail="rail"
        id-prefix="controlled-panels"
        @update:left-open="toggles"
        @update:right-open="updateRight"
      >
        <template #header><h1>Controlled</h1></template>
        <template #left><nav>Collections</nav></template>
        <template #main><article>Resources</article></template>
        <template #right="{ closePanel }">
          <section>
            Details
            <button type="button" data-testid="right-slot-close" @click="closePanel">close right panel</button>
            <button type="button" data-testid="inner-consumer" @keydown="consumeEscape">inner consumer</button>
          </section>
        </template>
      </AdaptiveWorkspaceShell>
      <div v-if="dialogOpen" :class="closeDialogKind === 'confirm' ? 'fun-confirm-overlay' : 'fun-alert-overlay'">
        <div v-if="closeDialogKind === 'confirm'" class="fun-confirm-content">
          <button type="button" data-testid="host-dialog-cancel">cancel</button>
          <button type="button" data-testid="host-dialog-confirm">confirm</button>
        </div>
        <div v-else class="fun-alert-content" data-testid="host-dialog">
          <button type="button" data-testid="host-dialog-action">alert ok</button>
        </div>
      </div>
    </div>
  `,
})

const shellWrappers: VueWrapper[] = []
const testDomNodes: HTMLElement[] = []
const testStyleNodes: HTMLStyleElement[] = []

function mountControlledHost(props: Record<string, unknown> = {}) {
  const wrapper = mount(ControlledShellHost, { props, attachTo: document.body })
  shellWrappers.push(wrapper)
  return wrapper
}

/**
 * 构造项目真实结构的对话框 DOM（默认无 aria-modal，class 式），
 * 用于覆盖 shell-spec 需要控制的“已有弹窗/关闭期间新弹窗/CSS 隐藏”场景。
 */
function mountInlineDialog(options: {
  className?: string
  visualClass?: string
  withAriaModal?: boolean
  actionTestId?: string
} = {}): HTMLElement {
  const className = options.className ?? 'fun-confirm-overlay'
  const dialog = document.createElement('div')
  dialog.className = className
  dialog.setAttribute('role', 'dialog')
  if (options.withAriaModal) dialog.setAttribute('aria-modal', 'true')
  dialog.setAttribute('data-testid', 'inline-dialog')
  if (options.visualClass !== undefined) {
    const style = document.createElement('style')
    style.textContent = `.${options.visualClass} { display: none; }`
    document.head.appendChild(style)
    testStyleNodes.push(style)
    dialog.classList.add(options.visualClass)
  }
  const action = document.createElement('button')
  action.type = 'button'
  action.setAttribute('data-testid', options.actionTestId ?? 'dialog-action')
  action.textContent = 'confirm'
  dialog.appendChild(action)
  document.body.appendChild(dialog)
  testDomNodes.push(dialog)
  return dialog
}

/** 等一次 ticks：既有 nextTick 回焦与父组件 prop 更新都在同一批微任务后落定。 */
async function settleFocus() {
  await nextTick()
  await nextTick()
}

afterEach(() => {
  for (const wrapper of shellWrappers.splice(0)) wrapper.unmount()
  for (const node of testDomNodes.splice(0)) node.remove()
  for (const style of testStyleNodes.splice(0)) style.remove()
  if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia)
  else Reflect.deleteProperty(window, 'matchMedia')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('AdaptiveWorkspaceShell', () => {
  it('renders header, left, main and right slots', () => {
    const wrapper = mountShell()
    expect(wrapper.text()).toContain('Library')
    expect(wrapper.text()).toContain('Collections')
    expect(wrapper.text()).toContain('Resources')
    expect(wrapper.text()).toContain('Details')
    wrapper.unmount()
  })

  it('groups left and right panel toggles after the header content with state-specific titles', async () => {
    const wrapper = mountShell(1280, { leftOpen: true, rightOpen: false })
    const group = wrapper.get('.adaptive-workspace-shell__toggle-group')
    expect(group.element.previousElementSibling?.classList.contains('adaptive-workspace-shell__header-content')).toBe(true)
    const [left, right] = group.findAll('button')
    expect(left!.classes()).toContain('adaptive-workspace-shell__toggle--left')
    expect(right!.classes()).toContain('adaptive-workspace-shell__toggle--right')
    const toggles = [left!, right!]
    const initialLabels = toggles.map(toggle => toggle.attributes('aria-label'))
    expect(toggles.map(toggle => toggle.attributes('title'))).toEqual(initialLabels)
    const icons = toggles.map(toggle => toggle.get('svg').element)
    expect(icons.map(icon => icon.getAttribute('width'))).toEqual(['18', '18'])
    expect(icons.map(icon => icon.getAttribute('class'))).toEqual([
      'app-icon app-icon--panel-left',
      'app-icon app-icon--panel-right',
    ])

    await wrapper.setProps({ leftOpen: false, rightOpen: true })
    for (const [index, toggle] of toggles.entries()) {
      expect(toggle.get('svg').element).toBe(icons[index])
      expect(toggle.attributes('title')).toBe(toggle.attributes('aria-label'))
      expect(toggle.attributes('title')).not.toBe(initialLabels[index])
    }
    wrapper.unmount()
  })

  it('emits controlled left and right updates independently', async () => {
    const wrapper = mountShell()
    await wrapper.get('.adaptive-workspace-shell__toggle--left').trigger('click')
    expect(wrapper.emitted('update:leftOpen')).toEqual([[false]])
    expect(wrapper.emitted('update:rightOpen')).toBeUndefined()

    await wrapper.get('.adaptive-workspace-shell__toggle--right').trigger('click')
    expect(wrapper.emitted('update:rightOpen')).toEqual([[false]])
    expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
    wrapper.unmount()
  })

  it('reflects controlled prop changes without owning a second state copy', async () => {
    const wrapper = mountShell(1280, { leftOpen: false, rightOpen: true })
    expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    await wrapper.setProps({ leftOpen: true })
    expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
    wrapper.unmount()
  })

  it('uses a right overlay at tablet width and closes it from the backdrop', async () => {
    const wrapper = mountShell(1000, { leftOpen: true, rightOpen: true })
    await nextTick()
    expect(wrapper.attributes('data-viewport-mode')).toBe('tablet')
    expect(wrapper.get('.adaptive-workspace-shell__panel--right').classes()).toContain('adaptive-workspace-shell__panel--overlay')
    expect(wrapper.get('.adaptive-workspace-shell__panel--left').classes()).not.toContain('adaptive-workspace-shell__panel--overlay')
    await wrapper.get('.adaptive-workspace-shell__backdrop').trigger('click')
    expect(wrapper.emitted('update:rightOpen')).toEqual([[false]])
    expect(wrapper.emitted('update:leftOpen')).toBeUndefined()
    wrapper.unmount()
  })

  it('uses overlays for both panels at compact width and Escape closes both', async () => {
    const wrapper = mountShell(700)
    await nextTick()
    expect(wrapper.attributes('data-viewport-mode')).toBe('compact')
    expect(wrapper.findAll('.adaptive-workspace-shell__panel--overlay')).toHaveLength(2)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await nextTick()
    expect(wrapper.emitted('update:leftOpen')).toEqual([[false]])
    expect(wrapper.emitted('update:rightOpen')).toEqual([[false]])
    wrapper.unmount()
  })

  it('opts into an internal overlay close rail without changing default or desktop slot structure', async () => {
    const compact = mountShell(700, { overlayCloseRail: true })
    await nextTick()
    expect(compact.findAll('.adaptive-workspace-shell__overlay-close-row')).toHaveLength(2)
    expect(compact.findAll('.adaptive-workspace-shell__overlay-body')).toHaveLength(2)
    expect(compact.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close').attributes('aria-label')).toBe('Close Navigation panel')
    await compact.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close').trigger('click')
    expect(compact.emitted('update:leftOpen')).toEqual([[false]])
    expect(compact.emitted('update:rightOpen')).toBeUndefined()
    await compact.get('.adaptive-workspace-shell__panel--right .adaptive-workspace-shell__overlay-close').trigger('click')
    expect(compact.emitted('update:rightOpen')).toEqual([[false]])
    compact.unmount()

    const tablet = mountShell(1000, { overlayCloseRail: true })
    await nextTick()
    expect(tablet.find('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close-row').exists()).toBe(false)
    expect(tablet.find('.adaptive-workspace-shell__panel--right .adaptive-workspace-shell__overlay-close-row').exists()).toBe(true)
    await tablet.get('.adaptive-workspace-shell__panel--right .adaptive-workspace-shell__overlay-close').trigger('click')
    expect(tablet.emitted('update:rightOpen')).toEqual([[false]])
    expect(tablet.emitted('update:leftOpen')).toBeUndefined()
    tablet.unmount()

    const desktop = mountShell(1280, { overlayCloseRail: true })
    expect(desktop.findAll('.adaptive-workspace-shell__overlay-close-row')).toHaveLength(0)
    expect(desktop.get('.adaptive-workspace-shell__panel--left nav').element.parentElement).toBe(
      desktop.get('.adaptive-workspace-shell__panel--left').element,
    )
    desktop.unmount()

    const defaultCompact = mountShell(700)
    await nextTick()
    expect(defaultCompact.findAll('.adaptive-workspace-shell__overlay-close-row')).toHaveLength(0)
    expect(defaultCompact.get('.adaptive-workspace-shell__panel--left nav').element.parentElement).toBe(
      defaultCompact.get('.adaptive-workspace-shell__panel--left').element,
    )
    defaultCompact.unmount()
  })

  it('suppresses the old header toggle only while the opted-in overlay is open, restoring it afterwards', async () => {
    // 默认（未 opt-in）：旧 toggle 不受抑制，结构不变
    const defaultShell = mountShell(700)
    await nextTick()
    expect(defaultShell.get('.adaptive-workspace-shell__toggle--left').attributes('hidden')).toBeUndefined()
    expect(defaultShell.get('.adaptive-workspace-shell__toggle--left').attributes('inert')).toBeUndefined()
    expect(defaultShell.get('.adaptive-workspace-shell__toggle--left').attributes('tabindex')).toBeUndefined()
    expect(headerToggles(defaultShell)).toHaveLength(2)
    defaultShell.unmount()

    // opt-in + compact + 左面板打开：旧 toggle 被抑制（hidden/inert），仍只存在一个旧 toggle 元素
    const compact = mountShell(700, { overlayCloseRail: true })
    await nextTick()
    const suppressedToggle = compact.get('.adaptive-workspace-shell__toggle--left')
    expect(suppressedToggle.attributes('hidden')).toBeDefined()
    expect(suppressedToggle.attributes('inert')).toBeDefined()
    expect(headerToggles(compact)).toHaveLength(2)

    // 面板关闭（父 props 更新）：旧 toggle 恢复可用
    await compact.setProps({ leftOpen: false })
    await nextTick()
    const restoredToggle = compact.get('.adaptive-workspace-shell__toggle--left')
    expect(restoredToggle.attributes('hidden')).toBeUndefined()
    expect(restoredToggle.attributes('inert')).toBeUndefined()
    expect(compact.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    // 右侧浮层仍打开，因此只断言左侧的关闭入口已随面板移除
    expect(compact.find('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close').exists()).toBe(false)
    expect(compact.findAll('.adaptive-workspace-shell__panel--right .adaptive-workspace-shell__overlay-close')).toHaveLength(1)
    compact.unmount()

    // opt-in + desktop：完全不启用抑制
    const desktop = mountShell(1280, { overlayCloseRail: true })
    expect(desktop.get('.adaptive-workspace-shell__toggle--left').attributes('hidden')).toBeUndefined()
    expect(desktop.get('.adaptive-workspace-shell__toggle--right').attributes('hidden')).toBeUndefined()
    desktop.unmount()

    // tablet 只抑制右 toggle；未被 opt-in 的消费者在 compact 下也不抑制
    const tablet = mountShell(1000, { overlayCloseRail: true })
    await nextTick()
    expect(tablet.get('.adaptive-workspace-shell__toggle--left').attributes('hidden')).toBeUndefined()
    expect(tablet.get('.adaptive-workspace-shell__toggle--right').attributes('hidden')).toBeDefined()
    tablet.unmount()

    const notOptedIn = mountShell(700)
    await nextTick()
    expect(notOptedIn.get('.adaptive-workspace-shell__toggle--left').attributes('hidden')).toBeUndefined()
    expect(notOptedIn.get('.adaptive-workspace-shell__toggle--right').attributes('hidden')).toBeUndefined()
    notOptedIn.unmount()
  })

  it('does not steal focus from an already active dialog when the close request starts', async () => {
    installMatchMedia(800)
    // 项目真实结构：FunAlert 的 .fun-alert-overlay 无 aria-modal，且其自身不调用 focus
    const alertOverlay = mountInlineDialog({ className: 'fun-alert-overlay', actionTestId: 'alert-action' })
    const alertAction = alertOverlay.querySelector('button') as HTMLButtonElement
    const host = mountControlledHost({ initialLeftOpen: true })
    await nextTick()
    const toggle = host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement
    alertAction.focus()
    expect(document.activeElement).toBe(alertAction)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await settleFocus()

    expect(host.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    expect(document.activeElement).toBe(alertAction)
    expect(document.activeElement).not.toBe(toggle)
  })

  it('does not steal focus when a project Alert appears during the close emit', async () => {
    installMatchMedia(800)
    const focusinRegistrations: EventListenerOrEventListenerObject[] = []
    const originalAddEventListener = document.addEventListener.bind(document)
    const addSpy = vi
      .spyOn(document, 'addEventListener')
      .mockImplementation(
        ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
          if (type === 'focusin') focusinRegistrations.push(listener)
          originalAddEventListener(type, listener, options)
        }) as typeof document.addEventListener,
      )
    try {
      const host = mountControlledHost({ initialLeftOpen: true, openDialogOnClose: true })
      await nextTick()
      // 关闭由浮层内关闭控件真实发起：先真正移焦到该控件，请求才会被注册
      const overlayClose = host.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close')
      ;(overlayClose.element as HTMLButtonElement).focus()
      expect(document.activeElement).toBe(overlayClose.element)
      // 发起前没有任何弹窗：Alert 只能在本同步关闭路径期间出现
      expect(document.querySelector('.fun-alert-overlay')).toBeNull()
      const toggle = host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement
      const focusSpy = vi.spyOn(toggle, 'focus')

      await overlayClose.trigger('click')
      await nextTick()
      const dialogAction = host.get('[data-testid="host-dialog-action"]').element as HTMLButtonElement
      // 请求确已注册（focusin add 的 call-through 证据），不是被 insideShell 提前挡掉
      expect(focusinRegistrations).toHaveLength(1)
      expect(document.activeElement).not.toBe(dialogAction)
      dialogAction.focus()
      expect(document.activeElement).toBe(dialogAction)

      await settleFocus()
      // toggle.focus 从未被调用（不是先被抢焦再手动移回）
      expect(focusSpy).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(dialogAction)
      expect(host.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
      expect(focusinRegistrations).toHaveLength(1)
    } finally {
      addSpy.mockRestore()
    }
  })

  it('does not steal focus when a Confirm dialog appears during the close emit', async () => {
    installMatchMedia(800)
    const focusinRegistrations: EventListenerOrEventListenerObject[] = []
    const originalAddEventListener = document.addEventListener.bind(document)
    const addSpy = vi
      .spyOn(document, 'addEventListener')
      .mockImplementation(
        ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
          if (type === 'focusin') focusinRegistrations.push(listener)
          originalAddEventListener(type, listener, options)
        }) as typeof document.addEventListener,
      )
    try {
      const host = mountControlledHost({
        initialLeftOpen: true,
        openDialogOnClose: true,
        closeDialogKind: 'confirm',
      })
      await nextTick()
      // 发起关闭时不能已经存在 Confirm，否则只会命中 before guard 而不是在途回焦
      expect(document.querySelector('.fun-confirm-overlay')).toBeNull()
      const overlayClose = host.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close')
      ;(overlayClose.element as HTMLButtonElement).focus()
      expect(document.activeElement).toBe(overlayClose.element)
      const toggle = host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement
      const focusSpy = vi.spyOn(toggle, 'focus')

      await overlayClose.trigger('click')
      await nextTick()
      const confirmAction = host.get('[data-testid="host-dialog-confirm"]').element as HTMLButtonElement
      // 请求确已注册（focusin add 的 call-through 证据）
      expect(focusinRegistrations).toHaveLength(1)
      confirmAction.focus()
      expect(document.activeElement).toBe(confirmAction)

      await settleFocus()
      expect(focusSpy).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(confirmAction)
      expect(host.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
      expect(focusinRegistrations).toHaveLength(1)
    } finally {
      addSpy.mockRestore()
    }
  })

  it('does not steal focus from an unrelated control outside the shell', async () => {
    installMatchMedia(800)
    const host = mountControlledHost({ initialLeftOpen: true })
    await nextTick()
    const toggle = host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement
    const outside = document.createElement('button')
    outside.type = 'button'
    outside.textContent = 'outside'
    outside.setAttribute('data-testid', 'outside-target')
    document.body.appendChild(outside)
    testDomNodes.push(outside)
    outside.focus()
    expect(document.activeElement).toBe(outside)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await settleFocus()

    expect(host.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    expect(document.activeElement).toBe(outside)
    expect(document.activeElement).not.toBe(toggle)
  })

  it('does not add a focus side effect for the default consumer (overlayCloseRail=false)', async () => {
    installMatchMedia(800)
    const host = mountControlledHost({ rail: false, initialLeftOpen: true })
    await nextTick()
    const toggle = host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement
    const focusSpy = vi.spyOn(toggle, 'focus')
    // 未 opt-in 时面板不含关闭行，因此用 Escape 关闭
    expect(host.find('.adaptive-workspace-shell__overlay-close-row').exists()).toBe(false)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await settleFocus()

    expect(host.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    expect(focusSpy).not.toHaveBeenCalled()
    expect(document.activeElement).not.toBe(toggle)
  })

  it('keeps ordinary keyboard close returning focus to the panel toggle (positive path)', async () => {
    installMatchMedia(800)
    const host = mountControlledHost({ initialLeftOpen: true })
    await nextTick()
    const toggle = host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement
    // 正常键盘关闭：焦点来源是本次关闭的面板/关闭控件
    const panelClose = host.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close')
    ;(panelClose.element as HTMLButtonElement).focus()
    expect(toggle.hidden).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await settleFocus()

    expect(host.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    expect((host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement).hidden).toBe(false)
    expect(document.activeElement).toBe(toggle)
    expect(document.activeElement).not.toBe(document.body)
  })

  it('returns keyboard focus to the right toggle at tablet width without jumping to the left control', async () => {
    installMatchMedia(1000)
    const host = mountControlledHost({ initialLeftOpen: true, initialRightOpen: true })
    await nextTick()
    expect(host.get('.adaptive-workspace-shell').attributes('data-viewport-mode')).toBe('tablet')

    const rightToggle = host.get('.adaptive-workspace-shell__toggle--right').element as HTMLButtonElement
    const rightClose = host.get('.adaptive-workspace-shell__panel--right .adaptive-workspace-shell__overlay-close')
    ;(rightClose.element as HTMLButtonElement).focus()
    await rightClose.trigger('click')
    await settleFocus()

    expect(host.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    expect((host.get('.adaptive-workspace-shell__toggle--right').element as HTMLButtonElement).hidden).toBe(false)
    expect(document.activeElement).toBe(rightToggle)
    expect(host.get('.adaptive-workspace-shell__panel--left').classes()).not.toContain('adaptive-workspace-shell__panel--overlay')
    expect((host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement).hidden).toBe(false)
  })

  it('returns focus to the right header toggle after an accepted docked slot close', async () => {
    installMatchMedia(1280)
    const host = mountControlledHost({ initialRightOpen: true })
    await settleFocus()
    const shell = host.findComponent(AdaptiveWorkspaceShell)
    expect(shell.attributes('data-viewport-mode')).toBe('desktop')
    expect(host.find('.adaptive-workspace-shell__panel--right').classes()).not.toContain('adaptive-workspace-shell__panel--overlay')

    const toggle = host.get('.adaptive-workspace-shell__toggle--right').element as HTMLButtonElement
    const focusSpy = vi.spyOn(toggle, 'focus')
    const close = host.get('[data-testid="right-slot-close"]')
    ;(close.element as HTMLButtonElement).focus()
    await close.trigger('click')
    await settleFocus()

    expect(shell.emitted('update:rightOpen')).toEqual([[false]])
    expect(host.vm.rightOpen).toBe(false)
    expect(host.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    expect(focusSpy).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(toggle)
  })

  it('does not return docked focus when the controlled parent rejects or immediately reopens the close', async () => {
    installMatchMedia(1280)
    for (const behavior of ['reject', 'reopen'] as const) {
      const host = mountControlledHost({ initialRightOpen: true, rightCloseBehavior: behavior })
      await settleFocus()
      const toggle = host.get('.adaptive-workspace-shell__toggle--right').element as HTMLButtonElement
      const focusSpy = vi.spyOn(toggle, 'focus')
      const close = host.get('[data-testid="right-slot-close"]')
      ;(close.element as HTMLButtonElement).focus()
      await close.trigger('click')
      await settleFocus()

      expect(host.findComponent(AdaptiveWorkspaceShell).emitted('update:rightOpen')).toEqual([[false]])
      expect(host.vm.rightOpen).toBe(true)
      expect(host.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
      expect(focusSpy).not.toHaveBeenCalled()
      expect(document.activeElement).not.toBe(toggle)
    }
  })

  it('respects user focus movement and releases docked close listeners on settlement and unmount', async () => {
    const addedListeners: EventListenerOrEventListenerObject[] = []
    const removedListeners: EventListenerOrEventListenerObject[] = []
    const originalAddEventListener = document.addEventListener.bind(document)
    const originalRemoveEventListener = document.removeEventListener.bind(document)
    const addSpy = vi.spyOn(document, 'addEventListener').mockImplementation(
      ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
        if (type === 'focusin' && (typeof options === 'boolean' ? options : options?.capture === true)) {
          addedListeners.push(listener)
        }
        originalAddEventListener(type, listener, options)
      }) as typeof document.addEventListener,
    )
    const removeSpy = vi.spyOn(document, 'removeEventListener').mockImplementation(
      ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
        if (type === 'focusin' && (typeof options === 'boolean' ? options : options?.capture === true)) {
          removedListeners.push(listener)
        }
        originalRemoveEventListener(type, listener, options)
      }) as typeof document.removeEventListener,
    )
    try {
      installMatchMedia(1280)
      const outside = document.createElement('button')
      outside.type = 'button'
      outside.textContent = 'outside'
      document.body.appendChild(outside)
      testDomNodes.push(outside)

      const movedFocusHost = mountControlledHost({ initialRightOpen: true })
      await settleFocus()
      const movedFocusToggle = movedFocusHost.get('.adaptive-workspace-shell__toggle--right').element as HTMLButtonElement
      const movedFocusSpy = vi.spyOn(movedFocusToggle, 'focus')
      const movedFocusClose = movedFocusHost.get('[data-testid="right-slot-close"]')
      ;(movedFocusClose.element as HTMLButtonElement).focus()
      const movedFocusPending = movedFocusClose.trigger('click')
      expect(addedListeners).toHaveLength(1)
      outside.focus()
      await movedFocusPending
      await settleFocus()

      expect(movedFocusHost.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
      expect(document.activeElement).toBe(outside)
      expect(movedFocusSpy).not.toHaveBeenCalled()
      expect(removedListeners).toEqual(addedListeners)

      const unmountingHost = mountControlledHost({ initialRightOpen: true })
      await settleFocus()
      const unmountToggle = unmountingHost.get('.adaptive-workspace-shell__toggle--right').element as HTMLButtonElement
      const unmountFocusSpy = vi.spyOn(unmountToggle, 'focus')
      const unmountClose = unmountingHost.get('[data-testid="right-slot-close"]')
      ;(unmountClose.element as HTMLButtonElement).focus()
      const unmountPending = unmountClose.trigger('click')
      expect(addedListeners).toHaveLength(2)
      unmountingHost.unmount()
      expect(removedListeners).toEqual(addedListeners)
      await unmountPending
      await settleFocus()

      expect(unmountFocusSpy).not.toHaveBeenCalled()
      expect(removedListeners).toEqual(addedListeners)
      expect(addSpy).toHaveBeenCalled()
      expect(removeSpy).toHaveBeenCalled()
    } finally {
      addSpy.mockRestore()
      removeSpy.mockRestore()
    }
  })

  it('does not restore focus to a toggle whose ancestor is inert or hidden', async () => {
    installMatchMedia(800)
    const host = mountControlledHost({ initialLeftOpen: true })
    await nextTick()
    const toggle = host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement
    const header = host.get('.adaptive-workspace-shell__header').element as HTMLElement
    header.setAttribute('inert', '')
    const focusSpy = vi.spyOn(toggle, 'focus')
    const overlayClose = host.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close')
    ;(overlayClose.element as HTMLButtonElement).focus()

    await overlayClose.trigger('click')
    await settleFocus()

    expect(host.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    expect(focusSpy).not.toHaveBeenCalled()
    header.removeAttribute('inert')
  })

  it('does not restore focus to a hidden toggle (ancestor class display none)', async () => {
    installMatchMedia(800)
    const style = document.createElement('style')
    style.textContent = '.r3-hide-header { display: none; }'
    document.head.appendChild(style)
    testStyleNodes.push(style)
    const host = mountControlledHost({ initialLeftOpen: true })
    await nextTick()
    const toggle = host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement
    const header = host.get('.adaptive-workspace-shell__header').element as HTMLElement
    header.classList.add('r3-hide-header')
    const focusSpy = vi.spyOn(toggle, 'focus')
    const overlayClose = host.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close')
    ;(overlayClose.element as HTMLButtonElement).focus()

    await overlayClose.trigger('click')
    await settleFocus()

    expect(host.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    expect(focusSpy).not.toHaveBeenCalled()
    header.classList.remove('r3-hide-header')
  })

  it('does not restore focus to a hidden toggle (inline display none)', async () => {
    installMatchMedia(800)
    const host = mountControlledHost({ initialLeftOpen: true })
    await nextTick()
    const toggle = host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement
    const focusSpy = vi.spyOn(toggle, 'focus')
    toggle.style.display = 'none'
    const overlayClose = host.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close')
    ;(overlayClose.element as HTMLButtonElement).focus()

    await overlayClose.trigger('click')
    await settleFocus()

    expect(host.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    expect(focusSpy).not.toHaveBeenCalled()
    toggle.style.display = ''
  })

  it('keeps a dialog that becomes hidden from blocking an otherwise valid focus return', async () => {
    installMatchMedia(800)
    // 关闭前存在一个 CSS 隐藏的弹窗 DOM：它不应被当成活动弹窗
    mountInlineDialog({ className: 'fun-alert-overlay', visualClass: 'r3-visually-hidden' })
    const host = mountControlledHost({ initialLeftOpen: true })
    await nextTick()
    const toggle = host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement
    const overlayClose = host.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close')
    ;(overlayClose.element as HTMLButtonElement).focus()

    await overlayClose.trigger('click')
    await settleFocus()

    expect(host.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    expect(document.activeElement).toBe(toggle)
  })

  it('releases the focusin listener on every settlement path without waiting for a user focus', async () => {
    // 只记录自有 document focusin 的 add/remove，并 call-through 保留真实行为（不吞掉无关事件）。
    // 配对必须同时匹配 callback 与 capture。
    const addedListeners: Array<{ listener: EventListenerOrEventListenerObject; capture: boolean }> = []
    const removedListeners: Array<{ listener: EventListenerOrEventListenerObject; capture: boolean }> = []
    const originalAddEventListener = document.addEventListener.bind(document)
    const originalRemoveEventListener = document.removeEventListener.bind(document)
    const captureOf = (options?: boolean | AddEventListenerOptions | EventListenerOptions) =>
      typeof options === 'boolean' ? options : options?.capture === true
    const addSpy = vi
      .spyOn(document, 'addEventListener')
      .mockImplementation(
        ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
          if (type === 'focusin') addedListeners.push({ listener, capture: captureOf(options) })
          originalAddEventListener(type, listener, options)
        }) as typeof document.addEventListener,
      )
    const removeSpy = vi
      .spyOn(document, 'removeEventListener')
      .mockImplementation(
        ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
          if (type !== 'focusin') return
          const capture = captureOf(options)
          for (let index = 0; index < addedListeners.length; index += 1) {
            if (addedListeners[index].listener !== listener) continue
            if (addedListeners[index].capture !== capture) continue
            addedListeners.splice(index, 1)
            removedListeners.push({ listener, capture })
            break
          }
          originalRemoveEventListener(type, listener, options)
        }) as typeof document.removeEventListener,
      )
    installMatchMedia(800)

    /** 关闭控件必须在请求尚未结算时被操作；返回时给调用方留出可断言的同步窗口。 */
    function focusLeftClose(host: ReturnType<typeof mountControlledHost>) {
      const close = host.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close')
      ;(close.element as HTMLButtonElement).focus()
      return close
    }

    try {
      // 1) 成功回焦
      const resolved = mountControlledHost({ initialLeftOpen: true })
      await nextTick()
      await focusLeftClose(resolved).trigger('click')
      await settleFocus()
      expect(resolved.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
      expect(addedListeners).toHaveLength(0)

      // 2) 被新请求取代：第二次请求必须在第一次结算前发出
      const superseded = mountControlledHost({ initialLeftOpen: true, initialRightOpen: true })
      await nextTick()
      const supersededLeft = focusLeftClose(superseded)
      const leftPending = supersededLeft.trigger('click')
      // 操作前确有在途订阅
      expect(addedListeners).toHaveLength(1)
      const rightClose = superseded.get('.adaptive-workspace-shell__panel--right .adaptive-workspace-shell__overlay-close')
      ;(rightClose.element as HTMLButtonElement).focus()
      const rightPending = rightClose.trigger('click')
      // 取代时旧订阅被释放，新请求重新订阅
      expect(addedListeners).toHaveLength(1)
      await leftPending
      await rightPending
      await settleFocus()
      // 取消/取代后归零
      expect(addedListeners).toHaveLength(0)

      // 3) 父组件拒绝关闭并立即重开
      const reopened = mountControlledHost({ initialLeftOpen: true, reopenOnClose: true })
      await nextTick()
      const reopenPending = focusLeftClose(reopened).trigger('click')
      expect(addedListeners).toHaveLength(1)
      await reopenPending
      await settleFocus()
      expect(reopened.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
      expect(addedListeners).toHaveLength(0)

      // 4) 卸载：请求在途时立即卸载，不等结算
      const unmounting = mountControlledHost({ initialLeftOpen: true })
      await nextTick()
      const unmountClose = focusLeftClose(unmounting)
      const unmountPending = unmountClose.trigger('click')
      expect(addedListeners).toHaveLength(1)
      unmounting.unmount()
      expect(addedListeners).toHaveLength(0)
      await unmountPending
      await settleFocus()
      expect(addedListeners).toHaveLength(0)

      // 同 callback 且同 capture 的成对移除
      expect(removedListeners.length).toBeGreaterThan(0)
      for (const removed of removedListeners) expect(removed.capture).toBe(true)
      expect(removeSpy).toHaveBeenCalled()
    } finally {
      addSpy.mockRestore()
      removeSpy.mockRestore()
    }
  })

  it('invalidates a pending focus return when the panel is reopened (no focusin path)', async () => {
    installMatchMedia(800)
    const host = mountControlledHost({ initialLeftOpen: true, reopenOnClose: true })
    await nextTick()
    const toggle = host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement
    const focusSpy = vi.spyOn(toggle, 'focus')
    const overlayClose = host.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close')
    ;(overlayClose.element as HTMLButtonElement).focus()
    expect(document.activeElement).toBe(overlayClose.element)

    await overlayClose.trigger('click')
    await settleFocus()

    // 期间没有任何 focusin，回焦必须靠自身结算失效，而不是等下一次用户 focus
    const panel = host.get('.adaptive-workspace-shell__panel--left')
    expect(panel.classes()).toContain('adaptive-workspace-shell__panel--overlay')
    expect(toggle.hidden).toBe(true)
    expect(focusSpy).not.toHaveBeenCalled()
  })

  it('does not restore focus after unmount (no focusin path)', async () => {
    installMatchMedia(800)
    const host = mountControlledHost({ initialLeftOpen: true })
    await nextTick()
    const toggle = host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement
    const focusSpy = vi.spyOn(toggle, 'focus')
    const overlayClose = host.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close')
    ;(overlayClose.element as HTMLButtonElement).focus()

    // 关闭请求发出后立即卸载（不等待回焦结算），验证卸载会让在途回焦失效
    const pendingTrigger = overlayClose.trigger('click')
    host.unmount()
    await pendingTrigger
    await settleFocus()
    await settleFocus()

    expect(focusSpy).not.toHaveBeenCalled()
  })

  it('does not steal focus back when the user moved focus elsewhere', async () => {
    installMatchMedia(800)
    const host = mountControlledHost({ initialLeftOpen: true })
    await nextTick()
    const overlayClose = host.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close')
    ;(overlayClose.element as HTMLButtonElement).focus()
    const moved = document.createElement('button')
    moved.type = 'button'
    moved.textContent = 'moved'
    moved.setAttribute('data-testid', 'moved-target')
    document.body.appendChild(moved)
    testDomNodes.push(moved)

    await overlayClose.trigger('click')
    moved.focus()
    await settleFocus()

    expect(document.activeElement).toBe(moved)
    expect(document.activeElement).not.toBe(host.get('.adaptive-workspace-shell__toggle--left').element)
  })

  it('supersedes an older request: the old target never gets focus and the new one does', async () => {
    installMatchMedia(800)
    const host = mountControlledHost({ initialLeftOpen: true, initialRightOpen: true })
    await nextTick()
    const leftToggle = host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement
    const rightToggle = host.get('.adaptive-workspace-shell__toggle--right').element as HTMLButtonElement
    const leftSpy = vi.spyOn(leftToggle, 'focus')
    const rightSpy = vi.spyOn(rightToggle, 'focus')

    const leftClose = host.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close')
    const rightClose = host.get('.adaptive-workspace-shell__panel--right .adaptive-workspace-shell__overlay-close')
    ;(leftClose.element as HTMLButtonElement).focus()
    // 两个关闭请求在同一结算前连续发出（中间不 await，避免第一次请求先完成而不再构成取代）
    const leftPending = leftClose.trigger('click')
    ;(rightClose.element as HTMLButtonElement).focus()
    const rightPending = rightClose.trigger('click')
    await leftPending
    await rightPending
    await settleFocus()
    await settleFocus()

    expect(host.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    expect(host.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    // 旧（左）目标不得落焦；新（右）目标正确回焦
    expect(leftSpy).not.toHaveBeenCalled()
    expect(rightSpy).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(rightToggle)
  })

  it('does not close docked desktop panels on Escape', async () => {
    const wrapper = mountShell(1280)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(wrapper.emitted('update:leftOpen')).toBeUndefined()
    expect(wrapper.emitted('update:rightOpen')).toBeUndefined()
    wrapper.unmount()
  })

  // --- Escape 事件所有权（子控件已消费）------------------------------------
  // 真实传播：内层可取消 keydown → 内层 preventDefault → 同一事件继续冒泡到 window 上本组件的监听器。
  it('ignores an Escape already consumed by an inner control: no overlay close, no focus return', async () => {
    installMatchMedia(700)
    // 只统计本批回焦使用的 capture 阶段 focusin 监听器，隔离环境里其它同名监听器
    const focusinRegistrations: EventListenerOrEventListenerObject[] = []
    const originalAddEventListener = document.addEventListener.bind(document)
    const addSpy = vi
      .spyOn(document, 'addEventListener')
      .mockImplementation(
        ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
          const capture = options === true || (typeof options === 'object' && options !== null && options.capture === true)
          if (type === 'focusin' && capture) focusinRegistrations.push(listener)
          originalAddEventListener(type, listener, options)
        }) as typeof document.addEventListener,
      )
    try {
      const host = mountControlledHost({ initialLeftOpen: true, initialRightOpen: true })
      await settleFocus()
      const shell = host.get('.adaptive-workspace-shell')
      // 前提：左右都处于浮层模式且已打开（否则本用例对“误关浮层”不敏感）
      expect(shell.findAll('.adaptive-workspace-shell__panel--overlay')).toHaveLength(2)
      const leftToggle = host.get('.adaptive-workspace-shell__toggle--left').element as HTMLButtonElement
      const inner = host.get('[data-testid="inner-consumer"]').element as HTMLButtonElement
      inner.focus()
      expect(document.activeElement).toBe(inner)

      // inner 自身监听先执行（preventDefault），随后事件继续冒泡到 window 上的 shell 监听器
      await host.get('[data-testid="inner-consumer"]').trigger('keydown', { key: 'Escape' })
      await settleFocus()

      // 已消费的事件不再被 shell 二次处理：不关浮层、不注册回焦、不抢焦
      expect(host.vm.consumedEscapeCount).toBe(1)
      expect(host.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
      expect(host.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
      expect(focusinRegistrations).toHaveLength(0)
      expect(document.activeElement).toBe(inner)
      expect(document.activeElement).not.toBe(leftToggle)
    } finally {
      addSpy.mockRestore()
    }
  })

  it('still closes overlays and returns focus for an Escape that no inner consumer prevented', async () => {
    installMatchMedia(700)
    // 只开右浮层：与既有正向路径一致，回焦目标是右 toggle（左右同开时按既有约定先左后右）
    const host = mountControlledHost({ initialLeftOpen: false, initialRightOpen: true })
    await settleFocus()
    expect(host.findAll('.adaptive-workspace-shell__panel--overlay')).toHaveLength(1)
    const rightToggle = host.get('.adaptive-workspace-shell__toggle--right').element as HTMLButtonElement
    const rightClose = host.get('.adaptive-workspace-shell__panel--right .adaptive-workspace-shell__overlay-close')
    ;(rightClose.element as HTMLButtonElement).focus()
    expect(document.activeElement).toBe(rightClose.element)
    expect(host.vm.consumedEscapeCount).toBe(0)

    // 同一传播路径，但没有任何内层 preventDefault：末端消费者仍按原约定关闭并回焦
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await settleFocus()

    expect(host.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    expect(document.activeElement).toBe(rightToggle)
    expect(host.vm.consumedEscapeCount).toBe(0)
  })

  it('removes media-query and keyboard listeners when unmounted', () => {
    const removeWindowListener = vi.spyOn(window, 'removeEventListener')
    const media = installMatchMedia(700)
    const wrapper = mount(AdaptiveWorkspaceShell, { props: { leftOpen: true, rightOpen: true } })
    wrapper.unmount()
    expect(media.removeEventListener).toHaveBeenCalledTimes(2)
    expect(removeWindowListener).toHaveBeenCalledWith('keydown', expect.any(Function))
  })

  it('keeps panel ids unique across multiple shell instances', () => {
    const first = mountShell()
    const second = mountShell()
    const firstControl = first.get('.adaptive-workspace-shell__toggle--left').attributes('aria-controls')
    const secondControl = second.get('.adaptive-workspace-shell__toggle--left').attributes('aria-controls')
    expect(firstControl).not.toBe(secondControl)
    expect(first.find(`#${firstControl}`).exists()).toBe(true)
    expect(second.find(`#${secondControl}`).exists()).toBe(true)
    first.unmount()
    second.unmount()
  })

  describe('header slot column ownership', () => {
    it('without left or right slot keeps header content and main content reachable', () => {
      const wrapper = mountShellWithSlots()
      expect(wrapper.find('.adaptive-workspace-shell__header-content').text()).toBe('Library')
      expect(wrapper.find('.adaptive-workspace-shell__toggle--left').exists()).toBe(false)
      expect(wrapper.find('.adaptive-workspace-shell__toggle--right').exists()).toBe(false)
      expect(wrapper.find('.adaptive-workspace-shell__main').text()).toContain('Resources')
      wrapper.unmount()
    })

    it('with only left slot keeps the left control in its own contract', async () => {
      const wrapper = mountShellWithSlots({ left: true })
      const leftToggle = wrapper.get('.adaptive-workspace-shell__toggle--left')
      expect(wrapper.find('.adaptive-workspace-shell__toggle--right').exists()).toBe(false)
      await leftToggle.trigger('click')
      expect(wrapper.emitted('update:leftOpen')).toEqual([[false]])
      expect(wrapper.emitted('update:rightOpen')).toBeUndefined()
      wrapper.unmount()
    })

    it('with only right slot keeps the right control in its own contract', async () => {
      const wrapper = mountShellWithSlots({ right: true })
      const rightToggle = wrapper.get('.adaptive-workspace-shell__toggle--right')
      expect(wrapper.find('.adaptive-workspace-shell__toggle--left').exists()).toBe(false)
      await rightToggle.trigger('click')
      expect(wrapper.emitted('update:rightOpen')).toEqual([[false]])
      expect(wrapper.emitted('update:leftOpen')).toBeUndefined()
      wrapper.unmount()
    })

    it('with both slots preserves independent left and right events', async () => {
      const wrapper = mountShellWithSlots({ left: true, right: true })
      await wrapper.get('.adaptive-workspace-shell__toggle--left').trigger('click')
      await wrapper.get('.adaptive-workspace-shell__toggle--right').trigger('click')
      expect(wrapper.emitted('update:leftOpen')).toEqual([[false]])
      expect(wrapper.emitted('update:rightOpen')).toEqual([[false]])
      wrapper.unmount()
    })
  })

  it('declares explicit header columns and keeps only the active overlay close control reachable', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'src', 'styles', 'components', 'adaptive-workspace-shell.scss'),
      'utf-8',
    )
    const header = src.match(/\.adaptive-workspace-shell__header\s*\{[\s\S]*?\n\}/)?.[0] ?? ''
    expect(header).toContain('background: transparent;')
    expect(header).not.toContain('backdrop-filter:')
    expect(src).toMatch(
      /\.adaptive-workspace-shell__header::before\s*\{[\s\S]*?background:\s*var\(--workspace-glass-soft\);[\s\S]*?backdrop-filter:\s*blur\(0\.75rem\);[\s\S]*?pointer-events:\s*none;/,
    )
    expect(src).toMatch(
      /\.adaptive-workspace-shell__header-content\s*\{[\s\S]*?position:\s*relative;[\s\S]*?z-index:\s*1;/,
    )
    expect(src).toMatch(
      /\.adaptive-workspace-shell__toggle\s*\{[\s\S]*?position:\s*relative;[\s\S]*?z-index:\s*1;/,
    )
    expect(header).toContain('grid-template-columns: minmax(0, 1fr) auto;')
    const group = src.match(/\.adaptive-workspace-shell__toggle-group\s*\{[^}]*\}/)?.[0] ?? ''
    expect(group).toContain('gap: 4px;')
    expect(group).not.toContain('z-index:')
    expect(src).toMatch(
      /\.adaptive-workspace-shell--compact\.adaptive-workspace-shell--left-open\s+\.adaptive-workspace-shell__toggle--left,[\s\S]*?\.adaptive-workspace-shell--compact\.adaptive-workspace-shell--right-open\s+\.adaptive-workspace-shell__toggle--right,[\s\S]*?\.adaptive-workspace-shell--tablet\.adaptive-workspace-shell--right-open\s+\.adaptive-workspace-shell__toggle--right\s*\{[\s\S]*?z-index:\s*calc\(var\(--z-modal,\s*1050\)\s*\+\s*1\);/,
    )
    expect(src).toContain('.adaptive-workspace-shell.generic-resource-workspace')
    expect(src).toContain('.adaptive-workspace-shell.category-center-workspace__shell')
    expect(src).toContain('box-shadow: none;')
    expect(src).toContain('box-shadow: var(--shadow-lg);')
    expect(src).toContain('.adaptive-workspace-shell--overlay-close-rail')
    expect(src).toContain('.adaptive-workspace-shell__overlay-close-row')
    expect(src).toContain('.adaptive-workspace-shell__overlay-body')
    expect(src).not.toContain('--workspace-overlay-top')
    expect(header).not.toMatch(
      /\.adaptive-workspace-shell__header\s*\{[\s\S]*?z-index:\s*calc\(var\(--z-modal,\s*1050\)\s*\+\s*1\);/,
    )

    expect(src).toMatch(/\.adaptive-workspace-shell__toggle\[hidden\]\s*\{\s*display: none;/)
    expect(src).toMatch(/\.adaptive-workspace-shell__toggle-group:not\(:has\(\.adaptive-workspace-shell__toggle:not\(\[hidden\]\)\)\)/)
  })

  it('keeps overlay suppression opt-in while observing every host for width pressure', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src', 'components', 'ui-shell', 'AdaptiveWorkspaceShell.vue'),
      'utf-8',
    )
    // 仍只覆盖 opt-in 消费者；未 opt-in / desktop 的默认结构不变（由上面的行为断言保证）
    expect(source).toContain('overlayCloseRail: false')
    expect(source).toContain('PROJECT_MODAL_SELECTOR')
    // 回焦限定于本轮 opt-in 浮层，不能是无条件副作用
    expect(source).toMatch(
      /function requestOverlayClose\(side: OverlaySide\)\s*\{[\s\S]*?if \(!props\.overlayCloseRail[\s\S]*?return/,
    )
    // 不引入全局服务/observer 或第二套焦点管理器
    expect(source).not.toContain('MutationObserver')
    expect(source).not.toContain('IntersectionObserver')
    expect(source).toContain('resizable: false')
    expect(source).toMatch(
      /reportHostWidth\(\)\s*window\.addEventListener\('resize', reportHostWidth\)[\s\S]*?if \(typeof ResizeObserver !== 'undefined' && shellRoot\.value !== null\)/,
    )
    expect(source).not.toContain('requestAnimationFrame')
    expect(source).not.toContain('setTimeout')
  })
})

describe('useWorkspacePanels', () => {
  it('manages independent transient state and does not access persistence APIs', () => {
    const storageGet = vi.spyOn(Storage.prototype, 'getItem')
    const storageSet = vi.spyOn(Storage.prototype, 'setItem')
    const panels = useWorkspacePanels({ leftOpen: false, rightOpen: true })
    panels.toggleLeft()
    panels.toggleRight()
    expect(panels.leftOpen.value).toBe(true)
    expect(panels.rightOpen.value).toBe(false)
    panels.closePanels()
    expect(panels.leftOpen.value).toBe(false)
    expect(panels.rightOpen.value).toBe(false)
    expect(storageGet).not.toHaveBeenCalled()
    expect(storageSet).not.toHaveBeenCalled()
  })
})
