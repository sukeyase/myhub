import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createApp, defineComponent, h, onMounted, onUnmounted, type App, type Plugin } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import FunButton from '../../fun-ui/basic/Button/FunButton.vue'
import ResourceFilterSummary from '../../components/resource-library/ResourceFilterSummary.vue'
import Toolbar from '../../components/Toolbar.vue'
import { createResourceFilterPresentation, type ResourceFilterPresentation } from '../../components/resource-library/resourceFilterPresentation'
import i18n from '../../locales'

const layoutSettings = vi.hoisted(() => ({
  getLayoutSetting: vi.fn(),
  saveLayoutSetting: vi.fn(),
}))

vi.mock('../../utils/SaveManager.ts', () => ({ default: layoutSettings }))

interface FilterItem {
  name: string
  count: number
}

interface FilterGroup {
  key: string
  title: string
  items: FilterItem[]
  selected: string[] | null
  excluded: string[] | null
}

interface SummaryOptions {
  presentation?: ResourceFilterPresentation
  scopeKey?: string
  showTagOptions?: boolean
  isLoading?: boolean
}

const AppIconStub = defineComponent({
  name: 'AppIcon',
  props: { name: { type: String, default: '' } },
  setup(props) {
    return () => h('span', { 'data-icon': props.name, 'aria-hidden': 'true' })
  },
})

interface OwnedMount {
  host: HTMLDivElement
  appCapturePlugin: Plugin
  readonly app?: App
  wrapper?: VueWrapper<any>
  unmountAttempted: boolean
}

interface OwnedScope {
  root: HTMLDivElement
  hostApp?: App
  innerHost?: HTMLElement
  mounts: OwnedMount[]
  presentations: Set<ResourceFilterPresentation>
  externalPromises: Promise<unknown>[]
  settleExternal: Array<() => void>
  cleaned: boolean
}

type DeferredCleanup<T> =
  | { kind: 'resolve'; value: T }
  | { kind: 'reject'; reason: unknown }

interface OwnedDeferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
  readonly settled: boolean
}

const ownedScopes: OwnedScope[] = []
let activeScope: OwnedScope | undefined

function requireActiveScope(): OwnedScope {
  if (!activeScope) throw new Error('No owned component-test scope is active')
  return activeScope
}

function createOwnedScope(): OwnedScope {
  const scope: OwnedScope = {
    root: document.createElement('div'),
    mounts: [],
    presentations: new Set(),
    externalPromises: [],
    settleExternal: [],
    cleaned: false,
  }
  ownedScopes.push(scope)
  activeScope = scope
  document.body.appendChild(scope.root)

  scope.hostApp = createApp(defineComponent({
    setup() {
      return () => h('div', { 'data-testid': 'owned-vtu-host' })
    },
  }))
  scope.hostApp.mount(scope.root)
  const innerHost = scope.root.querySelector<HTMLElement>('[data-testid="owned-vtu-host"]')
  if (!innerHost) throw new Error('Owned Vue host did not render its VTU inner mount point')
  scope.innerHost = innerHost
  return scope
}

function ownPresentation(scope: OwnedScope, presentation: ResourceFilterPresentation): ResourceFilterPresentation {
  scope.presentations.add(presentation)
  return presentation
}

function createOwnedPresentation(
  scope: OwnedScope,
  disguised: boolean,
  getDisguiseTag: (rawName: string) => Promise<unknown>,
): ResourceFilterPresentation {
  return ownPresentation(scope, createResourceFilterPresentation({
    isDisguiseModeEnabled: () => disguised,
    initialScopeKey: 'games',
    getDisguiseTag,
  }))
}

function makePresentation(
  disguised = false,
  getDisguiseTag: (rawName: string) => Promise<unknown> = async (rawName) => `显示：${rawName}`,
): ResourceFilterPresentation {
  return createOwnedPresentation(requireActiveScope(), disguised, getDisguiseTag)
}

function createOwnedDeferred<T>(scope: OwnedScope, cleanup: DeferredCleanup<T>): OwnedDeferred<T> {
  let settled = false
  let resolvePromise!: (value: T | PromiseLike<T>) => void
  let rejectPromise!: (reason?: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  const resolve = (value: T): void => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const reject = (reason: unknown): void => {
    if (settled) return
    settled = true
    rejectPromise(reason)
  }

  scope.externalPromises.push(promise)
  scope.settleExternal.push(() => {
    if (cleanup.kind === 'resolve') resolve(cleanup.value)
    else reject(cleanup.reason)
  })

  return {
    promise,
    resolve,
    reject,
    get settled() {
      return settled
    },
  }
}

function mountOwned(
  scope: OwnedScope,
  mountInner: (host: HTMLDivElement, appCapturePlugin: Plugin) => VueWrapper<any>,
): VueWrapper<any> {
  if (!scope.innerHost) throw new Error('Owned VTU inner host is unavailable')
  const host = document.createElement('div')
  scope.innerHost.appendChild(host)
  let capturedApp: App | undefined
  const appCapturePlugin: Plugin = {
    install(app: App) {
      capturedApp = app
    },
  }
  const ownedMount: OwnedMount = {
    host,
    appCapturePlugin,
    unmountAttempted: false,
    get app() {
      return capturedApp
    },
  }
  scope.mounts.push(ownedMount)

  const wrapper = mountInner(host, ownedMount.appCapturePlugin)
  ownedMount.wrapper = wrapper
  return wrapper
}

function cleanupFailure(errors: unknown[]): Error & { cleanupErrors: unknown[] } {
  const error = new Error(`Owned fixture cleanup recorded ${errors.length} error(s)`) as Error & { cleanupErrors: unknown[] }
  error.cleanupErrors = errors
  return error
}

async function cleanupOwnedScope(scope: OwnedScope): Promise<void> {
  if (scope.cleaned) return
  const errors: unknown[] = []

  for (const ownedMount of scope.mounts) {
    let wrapperUnmountFailed = false
    if (ownedMount.wrapper && !ownedMount.unmountAttempted) {
      ownedMount.unmountAttempted = true
      try {
        ownedMount.wrapper.unmount()
      } catch (error) {
        errors.push(error)
        wrapperUnmountFailed = true
      }
    }
    if ((!ownedMount.wrapper || wrapperUnmountFailed) && ownedMount.app) {
      try {
        ownedMount.app.unmount()
      } catch (error) {
        errors.push(error)
      }
    }
  }

  if (scope.hostApp) {
    try {
      scope.hostApp.unmount()
    } catch (error) {
      errors.push(error)
    }
  }

  for (const ownedMount of scope.mounts) {
    try {
      ownedMount.host.remove()
    } catch (error) {
      errors.push(error)
    }
  }
  try {
    scope.root.remove()
  } catch (error) {
    errors.push(error)
  }

  for (const settle of scope.settleExternal.splice(0)) {
    try {
      settle()
    } catch (error) {
      errors.push(error)
    }
  }
  try {
    await Promise.allSettled(scope.externalPromises)
  } catch (error) {
    errors.push(error)
  }
  for (let flush = 0; flush < 2; flush += 1) {
    try {
      await flushPromises()
    } catch (error) {
      errors.push(error)
    }
  }

  for (const presentation of scope.presentations) {
    try {
      presentation.dispose()
    } catch (error) {
      errors.push(error)
    }
  }

  scope.cleaned = true
  const scopeIndex = ownedScopes.indexOf(scope)
  if (scopeIndex >= 0) ownedScopes.splice(scopeIndex, 1)
  if (activeScope === scope) activeScope = ownedScopes[ownedScopes.length - 1]

  if (errors.length > 0) throw cleanupFailure(errors)
}

function tagGroup(
  items: FilterItem[] = [],
  selected: string[] | null = [],
  excluded: string[] | null = [],
): FilterGroup {
  return { key: 'tags', title: '标签筛选', items, selected, excluded }
}

function mountSummary(filters: FilterGroup[], options: SummaryOptions = {}): VueWrapper<any> {
  const scope = requireActiveScope()
  const presentation = ownPresentation(scope, options.presentation ?? makePresentation())
  return mountOwned(scope, (host, appCapturePlugin) => mount(ResourceFilterSummary, {
    attachTo: host,
    props: {
      filters,
      scopeKey: options.scopeKey ?? 'games',
      presentation,
      ...(options.showTagOptions === undefined ? {} : { showTagOptions: options.showTagOptions }),
      ...(options.isLoading === undefined ? {} : { isLoading: options.isLoading }),
    },
    global: { plugins: [appCapturePlugin], stubs: { AppIcon: AppIconStub } },
  }))
}

const textFor = (key: string): string => String(i18n.global.t(key))

function mountToolbar(props: Record<string, unknown> = {}): VueWrapper<any> {
  return mountOwned(requireActiveScope(), (host, appCapturePlugin) => mount(Toolbar, {
    attachTo: host,
    props: {
      items: [],
      sortOptions: [{ id: 'name-asc', label: '按名称升序' }],
      searchQuery: '',
      sortBy: 'name-asc',
      scale: 100,
      pageType: 'games',
      showLayoutControl: true,
      ...props,
    },
    global: {
      plugins: [appCapturePlugin],
      components: { 'fun-button': FunButton },
      stubs: { AppIcon: AppIconStub },
    },
  }))
}

function findUniqueButton(wrapper: VueWrapper<any>, groupSelector: string, exactName: string) {
  const group = wrapper.find(groupSelector)
  expect(group.exists()).toBe(true)
  const matches = group.findAll('button').filter((button) => button.text().trim() === exactName)
  expect(matches).toHaveLength(1)
  const button = matches[0]
  if (!button) throw new Error(`Expected one ${exactName} button in ${groupSelector}`)
  return button
}

beforeEach(() => {
  layoutSettings.getLayoutSetting.mockReset()
  layoutSettings.saveLayoutSetting.mockReset()
  layoutSettings.getLayoutSetting.mockResolvedValue(100)
  layoutSettings.saveLayoutSetting.mockResolvedValue(true)
  createOwnedScope()
})

afterEach(async () => {
  const errors: unknown[] = []
  for (const scope of [...ownedScopes]) {
    try {
      await cleanupOwnedScope(scope)
    } catch (error) {
      errors.push(error)
    }
  }
  activeScope = undefined
  try {
    vi.restoreAllMocks()
  } catch (error) {
    errors.push(error)
  }
  if (errors.length > 0) throw cleanupFailure(errors)
})

describe('desktop rebuild: central resource tags', () => {
  it('keeps the existing summary-only presentation as the default for other consumers', () => {
    const wrapper = mountSummary([tagGroup([{ name: 'available', count: 2 }])])

    expect(wrapper.find('[data-testid="resource-filter-summary-tag-candidates"]').exists()).toBe(false)
    expect(wrapper.find('.resource-filter-summary__empty').exists()).toBe(true)
  })

  it('uses the real tag filter list for include/exclude events and leaves non-tag conditions intact when clearing tags', async () => {
    const wrapper = mountSummary([
      tagGroup(
        [
          { name: 'candidate-rpg', count: 5 },
          { name: 'selected-rpg', count: 2 },
          { name: 'excluded-rpg', count: 1 },
        ],
        ['selected-rpg'],
        ['excluded-rpg'],
      ),
      { key: 'platform', title: '平台', items: [], selected: ['Windows'], excluded: [] },
    ], { showTagOptions: true })

    const candidates = wrapper.find('[data-testid="resource-filter-summary-tag-candidates"]')
    const firstOption = candidates.find('[data-testid="tag-option-0"]')
    expect(firstOption.find('[data-testid="tag-option-include-0"]').element.tagName).toBe('BUTTON')
    expect(firstOption.find('[data-testid="tag-option-include-0"]').attributes('aria-pressed')).toBe('false')
    expect(candidates.find('[data-testid="tag-option-include-1"]').attributes('aria-pressed')).toBe('true')
    expect(candidates.find('[data-testid="tag-option-exclude-2"]').attributes('aria-pressed')).toBe('true')
    expect(candidates.text()).toContain('5')
    expect(candidates.text()).toContain('2')

    await firstOption.find('[data-testid="tag-option-include-0"]').trigger('click')
    expect(wrapper.emitted('filter-select')).toEqual([[{ filterKey: 'tags', itemName: 'candidate-rpg' }]])

    await firstOption.find('[data-testid="tag-option-exclude-0"]').trigger('click')
    expect(wrapper.emitted('filter-exclude')).toEqual([[{ filterKey: 'tags', itemName: 'candidate-rpg' }]])

    await wrapper.find('[data-testid="filter-summary-clear-tags"]').trigger('click')
    expect(wrapper.emitted('filter-clear')).toEqual([['tags']])
    expect(wrapper.text()).toContain('Windows')
    expect(wrapper.findAll('.resource-filter-summary__condition')).toHaveLength(3)
  })

  it('keeps selected and excluded tags removable when their candidates are missing from the current scope', async () => {
    const wrapper = mountSummary([
      tagGroup([{ name: 'visible-tag', count: 3 }], ['missing-selected'], ['missing-excluded']),
      { key: 'platform', title: '平台', items: [], selected: ['Windows'], excluded: [] },
    ], { showTagOptions: true })

    expect(wrapper.text()).toContain('missing-selected')
    expect(wrapper.text()).toContain('missing-excluded')
    expect(wrapper.findAll('.resource-filter-summary__tag-option')).toHaveLength(1)

    await wrapper.find('[data-testid="filter-summary-remove-tags-include-0"]').trigger('click')
    await wrapper.find('[data-testid="filter-summary-remove-tags-exclude-0"]').trigger('click')
    expect(wrapper.emitted('filter-select')).toEqual([[{ filterKey: 'tags', itemName: 'missing-selected' }]])
    expect(wrapper.emitted('filter-exclude')).toEqual([[{ filterKey: 'tags', itemName: 'missing-excluded' }]])

    await wrapper.find('[data-testid="filter-summary-clear-tags"]').trigger('click')
    expect(wrapper.emitted('filter-clear')).toEqual([['tags']])
    expect(wrapper.text()).toContain('Windows')
  })

  it('reflects only incoming selected and excluded props after emitting a candidate action', async () => {
    const items = [{ name: 'parent-controlled-tag', count: 7 }]
    const wrapper = mountSummary([tagGroup(items)], { showTagOptions: true })
    const include = wrapper.find('[data-testid="tag-option-include-0"]')
    const exclude = wrapper.find('[data-testid="tag-option-exclude-0"]')

    expect(include.attributes('aria-pressed')).toBe('false')
    expect(exclude.attributes('aria-pressed')).toBe('false')
    await include.trigger('click')
    expect(wrapper.emitted('filter-select')).toEqual([[{ filterKey: 'tags', itemName: 'parent-controlled-tag' }]])
    expect(include.attributes('aria-pressed')).toBe('false')

    await wrapper.setProps({ filters: [tagGroup(items, ['parent-controlled-tag'], [])] })
    expect(include.attributes('aria-pressed')).toBe('true')
    expect(exclude.attributes('aria-pressed')).toBe('false')

    await wrapper.setProps({ filters: [tagGroup(items, [], ['parent-controlled-tag'])] })
    expect(include.attributes('aria-pressed')).toBe('false')
    expect(exclude.attributes('aria-pressed')).toBe('true')
  })

  it('follows incoming scope candidates and distinguishes loading from an empty tag list', async () => {
    const presentation = makePresentation()
    const wrapper = mountSummary([tagGroup([{ name: 'game-only', count: 1 }])], {
      presentation,
      scopeKey: 'games',
      showTagOptions: true,
    })
    expect(wrapper.text()).toContain('game-only')

    presentation.setScopeKey('novels')
    await wrapper.setProps({
      scopeKey: 'novels',
      filters: [tagGroup([{ name: 'novel-only', count: 4 }])],
    })
    expect(wrapper.text()).toContain('novel-only')
    expect(wrapper.text()).not.toContain('game-only')

    await wrapper.setProps({ filters: [], isLoading: true })
    expect(wrapper.find('.resource-filter-summary__tag-options').attributes('aria-busy')).toBe('true')
    expect(wrapper.find('[data-testid="resource-filter-summary-tags-loading"]').text()).toBe(textFor('search.facet.loading'))
    expect(wrapper.find('[data-testid="resource-filter-summary-tags-empty"]').exists()).toBe(false)

    await wrapper.setProps({ isLoading: false })
    expect(wrapper.find('.resource-filter-summary__tag-options').attributes('aria-busy')).toBeUndefined()
    expect(wrapper.find('[data-testid="resource-filter-summary-tags-empty"]').text()).toBe(textFor('views.resourceLibraryAggregate.emptyTagFacets'))
    expect(wrapper.find('.fun-empty-state').exists()).toBe(false)
  })

  it('uses only display names in candidate and condition text, accessible names, and titles', async () => {
    const rawName = 'private-wire-tag-name'
    const presentation = makePresentation(true, async () => '公开显示名')
    const wrapper = mountSummary([
      tagGroup([{ name: rawName, count: 6 }], [rawName], [rawName]),
    ], { presentation, showTagOptions: true })
    await flushPromises()

    expect(wrapper.text()).toContain('公开显示名')
    expect(wrapper.html()).not.toContain(rawName)
    for (const button of wrapper.findAll('button')) {
      expect(button.attributes('aria-label') ?? '').not.toContain(rawName)
      expect(button.attributes('title') ?? '').not.toContain(rawName)
    }
  })

  it('keeps long tag content available and retains static wrap, focus, target-size, and vertical-scroll declarations', () => {
    const longName = '很长的Tag名称'.repeat(20)
    const wrapper = mountSummary([tagGroup([{ name: longName, count: 12 }])], { showTagOptions: true })
    const include = wrapper.find('[data-testid="tag-option-include-0"]')
    expect(include.text()).toContain(longName)
    expect(include.attributes('title')).toContain(longName)

    const summarySource = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceFilterSummary.vue'), 'utf8')
    const toolbarSource = readFileSync(resolve(process.cwd(), 'src/components/Toolbar.vue'), 'utf8')
    const sharedSearchSource = readFileSync(resolve(process.cwd(), 'src/components/common/AppSearchField.vue'), 'utf8')
    const candidateLayout = summarySource.match(/\.resource-filter-summary__tag-candidates\s*\{([^}]*)\}/s)?.[1] ?? ''
    expect(candidateLayout).not.toBe('')
    expect(candidateLayout).toMatch(/display:\s*grid;/)
    expect(candidateLayout).toMatch(/grid-template-columns:\s*repeat\(auto-fit,\s*minmax\(min\(100%,\s*19rem\),\s*1fr\)\);/)
    expect(candidateLayout).toMatch(/max-height:\s*11rem;/)
    expect(candidateLayout).toMatch(/overflow-x:\s*hidden;/)
    expect(candidateLayout).toMatch(/overflow-y:\s*auto;/)
    expect(summarySource).toMatch(/\.resource-filter-summary__tag-exclude\s*\{(?=[^}]*min-width:\s*4\.5rem;)(?=[^}]*white-space:\s*nowrap;)[^}]*\}/s)
    expect(summarySource).toMatch(/\.resource-filter-summary__tag-name\s*\{[^}]*overflow-wrap:\s*anywhere/s)
    expect(summarySource).toMatch(/resource-filter-summary__tag-(?:include|exclude):focus-visible/)
    expect(summarySource).toContain('min-height: max(2.75rem, 44px);')
    expect(sharedSearchSource).toContain('text-align: start;')
    expect(toolbarSource).toContain("import AppSearchField from './common/AppSearchField.vue'")
    expect(toolbarSource).toContain('<AppSearchField')
    expect(toolbarSource).toMatch(/@media \(width < 960px\)\s*\{\s*@container \(width < 800px\)/)
    expect(toolbarSource).toMatch(/\.grm-desktop-toolbar__group--secondary\s*\{[^}]*flex-basis: 100%;/)
    expect(toolbarSource).toMatch(/\.grm-desktop-toolbar__group\s*\{[^}]*flex-wrap: nowrap;/)
  })
})

describe('desktop rebuild: compact resource toolbar', () => {
  it('keeps add/custom actions primary while rendering modes secondary and preserving search/sort/multi-select/scale events', async () => {
    const items = [
      { type: 'button', action: 'add-item', label: '添加资源', buttonType: 'primary' },
      { type: 'button', action: 'custom-import', label: '导入书签', buttonType: 'primary' },
      { type: 'search', action: 'search', placeholder: '搜索资源' },
      { type: 'button', action: 'toggleGridList', label: '列表', buttonType: 'secondary' },
      { type: 'button', action: 'toggleViewMode', label: '媒体组', buttonType: 'secondary' },
      { type: 'button', action: 'showGroupCreateDialog', label: '创建媒体组' },
      { type: 'multi-select' },
      { type: 'layout' },
      { type: 'sort' },
    ]
    const wrapper = mountToolbar({ items })
    await flushPromises()

    expect(wrapper.find('[role="toolbar"] .grm-desktop-toolbar__grid').exists()).toBe(true)
    expect(wrapper.find('.grm-desktop-toolbar__group--search .grm-desktop-toolbar__search-icon').exists()).toBe(true)

    const addButton = findUniqueButton(wrapper, '.grm-desktop-toolbar__group--primary', '添加资源')
    const customImportButton = findUniqueButton(wrapper, '.grm-desktop-toolbar__group--primary', '导入书签')
    const gridModeButton = findUniqueButton(wrapper, '.grm-desktop-toolbar__group--primary', '列表')
    const groupModeButton = findUniqueButton(wrapper, '.grm-desktop-toolbar__group--primary', '媒体组')
    const createGroupButton = findUniqueButton(wrapper, '.grm-desktop-toolbar__group--primary', '创建媒体组')

    expect(addButton.classes()).toContain('fun-button--primary')
    expect(customImportButton.classes()).toContain('fun-button--primary')
    expect(gridModeButton.classes()).toContain('fun-button--secondary')
    expect(groupModeButton.classes()).toContain('fun-button--secondary')
    expect(createGroupButton.classes()).toContain('fun-button--primary')

    await addButton.trigger('click')
    expect(wrapper.emitted('add-item')).toEqual([[]])
    await customImportButton.trigger('click')
    expect(wrapper.emitted('import-bookmark')).toBeUndefined()
    await gridModeButton.trigger('click')
    await groupModeButton.trigger('click')
    await createGroupButton.trigger('click')
    expect(wrapper.emitted('button-click')).toEqual([
      [items[0]],
      [items[1]],
      [items[3]],
      [items[4]],
      [items[5]],
    ])

    await wrapper.find<HTMLInputElement>('.grm-desktop-toolbar__search-input').setValue('alpha')
    expect(wrapper.emitted('update:searchQuery')).toEqual([['alpha']])
    expect(wrapper.emitted('search')).toHaveLength(1)
    await wrapper.find<HTMLSelectElement>('select.grm-desktop-toolbar__sort').setValue('name-asc')
    expect(wrapper.emitted('update:sortBy')).toEqual([['name-asc']])
    expect(wrapper.emitted('sort-changed')).toEqual([[{ pageType: 'games', sortBy: 'name-asc' }]])

    const multiSelect = wrapper.find('.grm-desktop-toolbar__action--multi-select')
    expect(multiSelect.classes()).toContain('fun-button--secondary')
    expect(multiSelect.attributes('aria-pressed')).toBe('false')
    await multiSelect.trigger('click')
    expect(wrapper.emitted('toggle-multi-select')).toHaveLength(1)

    const scale = wrapper.find<HTMLInputElement>('.layout-control .scale-slider')
    await scale.setValue('125')
    expect(wrapper.emitted('update:scale')).toEqual([[125]])
    await flushPromises()
    expect(layoutSettings.saveLayoutSetting).toHaveBeenCalledTimes(1)
    expect(layoutSettings.saveLayoutSetting).toHaveBeenCalledWith('games', 125)
    expect(wrapper.emitted('layout-changed')).toEqual([[{ pageType: 'games', scale: 125 }]])
  })

  it('owns rejected layout reads and writes without leaking external persistence calls', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    layoutSettings.getLayoutSetting.mockRejectedValueOnce(new Error('read failed'))
    layoutSettings.saveLayoutSetting.mockRejectedValueOnce(new Error('write failed'))
    const wrapper = mountToolbar({ items: [{ type: 'layout' }] })
    await flushPromises()

    const scale = wrapper.find<HTMLInputElement>('.layout-control .scale-slider')
    await scale.setValue('115')
    await flushPromises()

    expect(layoutSettings.getLayoutSetting).toHaveBeenCalledWith('games')
    expect(layoutSettings.saveLayoutSetting).toHaveBeenCalledTimes(1)
    expect(layoutSettings.saveLayoutSetting).toHaveBeenCalledWith('games', 115)
    expect(wrapper.emitted('layout-changed')).toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(2)
  })

  it('drains held layout and disguise requests and continues owned cleanup after an unmount error', async () => {
    const scope = requireActiveScope()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const heldRead = createOwnedDeferred<number>(scope, { kind: 'resolve', value: 100 })
    layoutSettings.getLayoutSetting.mockImplementationOnce(() => heldRead.promise)
    const readToolbar = mountToolbar({ items: [{ type: 'layout' }] })
    const writeToolbar = mountToolbar({ items: [{ type: 'layout' }] })
    await flushPromises()

    const writeError = new Error('owned layout write rejected during cleanup')
    const heldWrite = createOwnedDeferred<void>(scope, { kind: 'reject', reason: writeError })
    layoutSettings.saveLayoutSetting.mockImplementationOnce(() => heldWrite.promise)
    const scale = writeToolbar.find<HTMLInputElement>('.layout-control .scale-slider')
    await scale.setValue('125')

    const disguiseError = new Error('owned disguise lookup rejected during cleanup')
    const heldDisguise = createOwnedDeferred<unknown>(scope, { kind: 'reject', reason: disguiseError })
    const presentation = makePresentation(true, () => heldDisguise.promise)
    const originalDispose = presentation.dispose.bind(presentation)
    const disposeError = new Error('owned presentation dispose reported a cleanup failure')
    let disguiseSettledAtDispose = false
    const dispose = vi.spyOn(presentation, 'dispose').mockImplementation(() => {
      disguiseSettledAtDispose = heldDisguise.settled
      originalDispose()
      throw disposeError
    })
    const summary = mountSummary(
      [tagGroup([{ name: 'pending-private-tag', count: 3 }])],
      { presentation, showTagOptions: true },
    )
    const nextPresentation = makePresentation()
    const nextDispose = vi.spyOn(nextPresentation, 'dispose')
    expect(heldRead.settled).toBe(false)
    expect(heldWrite.settled).toBe(false)
    expect(heldDisguise.settled).toBe(false)
    expect(layoutSettings.getLayoutSetting).toHaveBeenCalledTimes(2)
    expect(layoutSettings.saveLayoutSetting).toHaveBeenCalledTimes(1)
    expect(layoutSettings.saveLayoutSetting).toHaveBeenCalledWith('games', 125)
    const readToolbarMount = scope.mounts[0]
    if (!readToolbarMount) throw new Error('Owned read-toolbar VTU mount was not registered')
    const readToolbarApp = readToolbarMount.app
    if (!readToolbarApp) throw new Error('VTU did not install the app-capture plugin for the read toolbar')
    const publicAppUnmount = vi.spyOn(readToolbarApp, 'unmount')

    const unmountError = new Error('owned VTU unmount reported a cleanup failure')
    vi.spyOn(readToolbar, 'unmount').mockImplementation(() => {
      throw unmountError
    })

    let cleanupError: unknown
    try {
      await cleanupOwnedScope(scope)
    } catch (error) {
      cleanupError = error
    }

    expect(cleanupError).toBeInstanceOf(Error)
    const cleanupErrors = (cleanupError as Error & { cleanupErrors: unknown[] }).cleanupErrors
    expect(cleanupErrors).toContain(unmountError)
    expect(cleanupErrors).toContain(disposeError)
    expect(heldRead.settled).toBe(true)
    expect(heldWrite.settled).toBe(true)
    expect(heldDisguise.settled).toBe(true)
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(nextDispose).toHaveBeenCalledTimes(1)
    expect(publicAppUnmount).toHaveBeenCalledTimes(1)
    expect(disguiseSettledAtDispose).toBe(true)
    expect(warn).toHaveBeenCalledWith('保存布局缩放失败:', writeError)
    expect(readToolbar.element.isConnected).toBe(false)
    expect(writeToolbar.element.isConnected).toBe(false)
    expect(summary.element.isConnected).toBe(false)
  })

  it('closes only its registered host and settles owned disguise work when an inner mount throws', async () => {
    const failedScope = requireActiveScope()
    const siblingScope = createOwnedScope()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const heldDisguise = createOwnedDeferred<unknown>(failedScope, {
      kind: 'reject',
      reason: new Error('owned disguise lookup rejected after mount failure'),
    })
    const presentation = createOwnedPresentation(failedScope, true, () => heldDisguise.promise)
    const dispose = vi.spyOn(presentation, 'dispose')
    presentation.displayName('pending-private-tag')
    const mountError = new Error('owned VTU inner mount failed')
    let observedMountError: unknown
    let unmountedHookCalled = false
    const partialMountComponent = defineComponent({
      setup() {
        onMounted(() => {
          throw mountError
        })
        onUnmounted(() => {
          unmountedHookCalled = true
        })
        return () => h('div', 'partial mount')
      },
    })

    try {
      mountOwned(failedScope, (host, appCapturePlugin) => mount(partialMountComponent, {
        attachTo: host,
        global: { plugins: [appCapturePlugin] },
      }))
    } catch (error) {
      observedMountError = error
    }

    expect(observedMountError).toBe(mountError)
    expect(failedScope.mounts).toHaveLength(1)
    const partialMount = failedScope.mounts[0]
    if (!partialMount) throw new Error('Owned partial VTU mount was not registered')
    expect(partialMount.app).toBeDefined()
    expect(partialMount.wrapper).toBeUndefined()
    const partialVtuApp = partialMount.app
    if (!partialVtuApp) throw new Error('VTU app was not captured before its mount error')
    const partialAppUnmount = vi.spyOn(partialVtuApp, 'unmount')
    expect(heldDisguise.settled).toBe(false)
    await cleanupOwnedScope(failedScope)
    expect(failedScope.root.isConnected).toBe(false)
    expect(partialMount.host.isConnected).toBe(false)
    expect(partialAppUnmount).toHaveBeenCalledTimes(1)
    expect(unmountedHookCalled).toBe(true)
    expect(siblingScope.root.isConnected).toBe(true)
    expect(heldDisguise.settled).toBe(true)
    expect(dispose).toHaveBeenCalledTimes(1)

    await cleanupOwnedScope(siblingScope)
    expect(siblingScope.root.isConnected).toBe(false)
  })
})
