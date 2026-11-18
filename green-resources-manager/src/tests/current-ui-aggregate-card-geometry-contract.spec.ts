// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const TOOL_PATH = path.resolve(
  process.cwd(),
  '..',
  'deepseek-tasks',
  'tools',
  'current-ui-geometry-inspect-20261004.cjs',
)
const TOOL_SOURCE = readFileSync(TOOL_PATH, 'utf8')
const toolSourceFile = ts.createSourceFile(
  TOOL_PATH,
  TOOL_SOURCE,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.JS,
)
type SourceFileWithDiagnostics = ts.SourceFile & {
  readonly parseDiagnostics?: readonly ts.Diagnostic[]
}
const toolParseDiagnostics = (toolSourceFile as SourceFileWithDiagnostics).parseDiagnostics
if (!Array.isArray(toolParseDiagnostics) || toolParseDiagnostics.length > 0) {
  throw new Error('The geometry tool source could not be parsed for the approved collector seam')
}

const collectorDeclarations: ts.FunctionDeclaration[] = []
const collectDeclarations = (node: ts.Node): void => {
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'collectGeometrySnapshot') {
    collectorDeclarations.push(node)
  }
  ts.forEachChild(node, collectDeclarations)
}
collectDeclarations(toolSourceFile)
if (collectorDeclarations.length !== 1 || !collectorDeclarations[0]) {
  throw new Error('Expected one actual collector function; found ' + collectorDeclarations.length)
}
const collectorSource = collectorDeclarations[0].getText(toolSourceFile)

const LEGACY_SELECTOR_KEYS = [
  'workspaceRoot',
  'workspaceHeader',
  'workspaceHeaderContent',
  'desktopHeaderContent',
  'workspaceMain',
  'workspaceLeftPanel',
  'workspaceRightPanel',
  'workspaceOverlayBody',
  'workspaceResizeReset',
  'resourceContextPanel',
  'resourceContextHeader',
  'resourceContextContent',
  'recommendationSection',
  'recommendationHeader',
  'recommendationGrid',
  'recommendationCard',
  'recommendationInfo',
  'recommendationTitle',
  'filterSummary',
  'filterTagCandidates',
  'filterTagOption',
  'filterTagName',
  'tagSelectionName',
  'resourceLibraryAggregateScope',
  'resourceLibraryAggregateHeader',
  'resourceLibraryFilters',
  'categoryCenter',
  'categoryCenterWorkspace',
  'categoryCenterHeader',
]

type BoxRect = {
  x: number | null
  y: number | null
  width: number | null
  height: number | null
  top: number | null
  right: number | null
  bottom: number | null
  left: number | null
}

type AggregateGeometry = {
  rect: BoxRect
  clientWidth: number | null
  clientHeight: number | null
  scrollWidth: number | null
  scrollHeight: number | null
  scrollLeft: number | null
  scrollTop: number | null
  computed: Record<string, string>
  visibleBounds: BoxRect
  clipIntersectionHasArea: boolean
  ancestorChain: Array<{
    depth: number
    rect: BoxRect
    computed: Record<string, string>
    clipsX: boolean
    clipsY: boolean
  }>
  ancestorChainTruncated: boolean
}

type NodeGroup<T> = {
  totalMatches: number
  present: boolean
  sampleLimitPerGroup: number
  sampled: number
  truncated: boolean
  samples: T[]
}

type ImageMetadata = {
  complete: boolean
  naturalWidth: number | null
  naturalHeight: number | null
}

type CoverSample = AggregateGeometry & { images: NodeGroup<ImageMetadata> }
type HitTest = {
  supported: boolean
  status: string
  probes: Array<{
    probe: string
    status: string
    hitSelfOrDescendant: boolean | null
  }>
}
type CardSample = AggregateGeometry & {
  cover: NodeGroup<CoverSample>
  title: NodeGroup<AggregateGeometry>
  hitTest: HitTest
}
type ItemSample = AggregateGeometry & {
  index: number
  card: NodeGroup<CardSample>
}
type AggregateCards = {
  status: string
  rootCount: number
  totalMatches: number | null
  present: boolean | null
  sampleLimitPerGroup: number
  sampled: number
  truncated: boolean
  samples: ItemSample[]
  interpretation: {
    geometryStyleHitMetadataOnly: boolean
    pixelVisibilityProven: boolean
    imageDecodeProven: boolean
    compositorRootCauseProven: boolean
  }
}

type Snapshot = {
  schemaVersion: number
  selectors: Array<{ key: string; selector: string }>
  caps: {
    selectorCount: number
    sampleLimitPerSelector: number
    maxSampleEntries: number
    maxAncestorsPerNode: number
    maxOutputBytes: number
  }
  profile: {
    status: string
    rootCount: number
    geometry?: {
      sampleLimitPerSelector: number
      selectors: Array<{ key: string; totalMatches: number; sampled: number }>
    }
    interpretation?: {
      imageMetadataOnly: boolean
      imageDecodeProven: boolean
      fileSelectionProven: boolean
      persistenceReloadProven: boolean
      pixelVisibilityProven: boolean
    }
  }
  aggregateCards: AggregateCards
  interpretation: {
    pixelVisibilityProven: boolean
    textOrUserDataRead: boolean
    domOrViewportMutated: boolean
  }
}

type SavedLayoutState = {
  element: HTMLElement
  styleAttribute: string | null
  rectDescriptor: PropertyDescriptor | undefined
}

type AggregateFixture = {
  root: HTMLElement
  collection: HTMLElement
  resourceCollection: HTMLElement
  itemsContainer: HTMLElement
  items: HTMLElement[]
  cards: HTMLElement[]
  covers: HTMLElement[]
  images: HTMLImageElement[]
  titles: HTMLElement[]
}

const cleanupCallbacks: Array<() => void> = []
let globalLayoutStates: SavedLayoutState[] = []

function runActualCollector(): Snapshot {
  const documentFacade = new Proxy(document, {
    get(target, property) {
      if (property === 'documentElement') return target.documentElement
      if (property === 'querySelectorAll') return target.querySelectorAll.bind(target)
      if (property === 'elementFromPoint') {
        const method = Reflect.get(target, property, target)
        return typeof method === 'function' ? method.bind(target) : method
      }
      throw new Error('The collector used a non-approved document API: ' + String(property))
    },
  })
  const allowedWindowProperties = new Set([
    'innerWidth',
    'innerHeight',
    'devicePixelRatio',
    'visualViewport',
    'getComputedStyle',
  ])
  const windowFacade = new Proxy({
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 1,
    visualViewport: null,
    getComputedStyle: (element: Element) => window.getComputedStyle(element),
  }, {
    get(target, property, receiver) {
      if (!allowedWindowProperties.has(String(property))) {
        throw new Error('The collector used a non-approved window API: ' + String(property))
      }
      return Reflect.get(target, property, receiver)
    },
  })
  const result = runInNewContext('(' + collectorSource + ')()', {
    document: documentFacade,
    window: windowFacade,
  })
  return JSON.parse(JSON.stringify(result)) as Snapshot
}

function setRect(element: Element, left: number, top: number, width: number, height: number): void {
  const rect = {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
  }
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => rect,
  })
}

function saveLayoutState(element: HTMLElement): SavedLayoutState {
  return {
    element,
    styleAttribute: element.getAttribute('style'),
    rectDescriptor: Object.getOwnPropertyDescriptor(element, 'getBoundingClientRect'),
  }
}

function restoreLayoutState(state: SavedLayoutState): void {
  if (state.rectDescriptor) {
    Object.defineProperty(state.element, 'getBoundingClientRect', state.rectDescriptor)
  } else {
    Reflect.deleteProperty(state.element, 'getBoundingClientRect')
  }
  if (state.styleAttribute === null) {
    state.element.removeAttribute('style')
  } else {
    state.element.setAttribute('style', state.styleAttribute)
  }
}

function prepareViewportAncestors(): void {
  if (globalLayoutStates.length === 0) {
    globalLayoutStates = [document.body, document.documentElement].map(saveLayoutState)
    for (const element of [document.body, document.documentElement]) {
      element.style.overflowX = 'visible'
      element.style.overflowY = 'visible'
      setRect(element, 0, 0, 1280, 800)
    }
  }
}

function makeAggregateFixture(itemCount = 1, wrapperDepth = 0): AggregateFixture {
  prepareViewportAncestors()
  const root = document.createElement('div')
  root.className = 'resource-library-aggregate-scope'
  setRect(root, 0, 0, 1000, 700)
  root.style.overflowX = 'visible'
  root.style.overflowY = 'visible'

  let parent = root
  for (let depth = 0; depth < wrapperDepth; depth += 1) {
    const wrapper = document.createElement('div')
    wrapper.className = 'aggregate-fixture-wrapper'
    wrapper.style.overflowX = 'visible'
    wrapper.style.overflowY = 'visible'
    setRect(wrapper, 0, 0, 1000, 700)
    parent.appendChild(wrapper)
    parent = wrapper
  }

  const collection = document.createElement('div')
  collection.className = 'resource-library-scope__collection'
  collection.style.overflowX = 'visible'
  collection.style.overflowY = 'visible'
  setRect(collection, 0, 0, 900, 650)
  parent.appendChild(collection)

  const resourceCollection = document.createElement('section')
  resourceCollection.className = 'resource-collection'
  resourceCollection.style.overflowX = 'visible'
  resourceCollection.style.overflowY = 'visible'
  setRect(resourceCollection, 0, 0, 900, 640)
  collection.appendChild(resourceCollection)

  const itemsContainer = document.createElement('div')
  itemsContainer.className = 'resource-collection__items'
  itemsContainer.style.overflowX = 'visible'
  itemsContainer.style.overflowY = 'visible'
  setRect(itemsContainer, 0, 0, 880, 620)
  resourceCollection.appendChild(itemsContainer)

  const items: HTMLElement[] = []
  const cards: HTMLElement[] = []
  const covers: HTMLElement[] = []
  const images: HTMLImageElement[] = []
  const titles: HTMLElement[] = []
  for (let index = 0; index < itemCount; index += 1) {
    const item = document.createElement('div')
    item.className = 'resource-collection__item'
    item.style.overflowX = 'visible'
    item.style.overflowY = 'visible'
    setRect(item, 20 + index * 10, 20, 140, 100)

    const card = document.createElement('div')
    card.className = 'media-card media-card--aggregate-readonly'
    card.setAttribute('data-resource-id', 'PRIVATE_RESOURCE_ID_' + index)
    card.setAttribute('data-resource-type', 'PRIVATE_RESOURCE_TYPE_' + index)
    card.style.overflowX = 'visible'
    card.style.overflowY = 'visible'
    setRect(card, 20 + index * 10, 20, 140, 100)

    const cover = document.createElement('div')
    cover.className = 'media-image'
    cover.style.overflowX = 'visible'
    cover.style.overflowY = 'visible'
    setRect(cover, 20 + index * 10, 20, 140, 70)

    const image = document.createElement('img')
    image.alt = 'PRIVATE_ALT_SENTINEL_' + index
    image.src = 'file:///PRIVATE_COVER_URL_SENTINEL_' + index
    image.style.overflowX = 'visible'
    image.style.overflowY = 'visible'
    setRect(image, 20 + index * 10, 20, 140, 70)
    cover.appendChild(image)

    const title = document.createElement('h3')
    title.className = 'media-title'
    title.textContent = 'PRIVATE_USER_TITLE_SENTINEL_' + index
    title.setAttribute('title', 'PRIVATE_TOOLTIP_SENTINEL_' + index)
    title.style.overflowX = 'visible'
    title.style.overflowY = 'visible'
    setRect(title, 20 + index * 10, 90, 140, 30)

    card.append(cover, title)
    item.appendChild(card)
    itemsContainer.appendChild(item)
    items.push(item)
    cards.push(card)
    covers.push(cover)
    images.push(image)
    titles.push(title)
  }

  document.body.appendChild(root)
  return { root, collection, resourceCollection, itemsContainer, items, cards, covers, images, titles }
}

function overrideOwnProperty(target: object, property: PropertyKey, value: unknown): void {
  const descriptor = Object.getOwnPropertyDescriptor(target, property)
  Object.defineProperty(target, property, {
    configurable: true,
    writable: true,
    value,
  })
  cleanupCallbacks.push(() => {
    if (descriptor) Object.defineProperty(target, property, descriptor)
    else Reflect.deleteProperty(target, property)
  })
}

function setImageMetadata(
  image: HTMLImageElement,
  metadata: ImageMetadata,
): void {
  for (const [property, value] of Object.entries(metadata)) {
    Object.defineProperty(image, property, { configurable: true, value })
  }
}

function geometryForItem(snapshot: Snapshot, index: number): ItemSample {
  const sample = snapshot.aggregateCards.samples.find((candidate) => candidate.index === index)
  if (!sample) throw new Error('The aggregate-card item sample was not returned: ' + index)
  return sample
}

function installPrivacyTripwires(root: HTMLElement): void {
  const forbiddenProperties = [
    'textContent',
    'innerText',
    'value',
    'src',
    'currentSrc',
    'files',
    'dataset',
    'title',
    'alt',
    'href',
    'baseURI',
  ]
  const forbiddenAttributes = new Set([
    'data-resource-id',
    'data-resource-type',
    'alt',
    'title',
    'src',
    'href',
  ])
  const nodes = [root, ...Array.from(root.querySelectorAll('*'))]
  for (const node of nodes) {
    for (const property of forbiddenProperties) {
      Object.defineProperty(node, property, {
        configurable: true,
        get() {
          throw new Error('Privacy tripwire blocked a page-content read: ' + property)
        },
      })
    }
    const originalGetAttribute = node.getAttribute.bind(node)
    Object.defineProperty(node, 'getAttribute', {
      configurable: true,
      value(name: string) {
        if (forbiddenAttributes.has(name.toLowerCase())) {
          throw new Error('Privacy tripwire blocked an attribute read: ' + name)
        }
        return originalGetAttribute(name)
      },
    })
  }
}

afterEach(() => {
  for (const cleanup of cleanupCallbacks.reverse()) cleanup()
  cleanupCallbacks.length = 0
  for (const state of globalLayoutStates.reverse()) restoreLayoutState(state)
  globalLayoutStates = []
  document.body.replaceChildren()
})

describe('actual current UI aggregate-card geometry collector contract', () => {
  it('keeps the legacy CLI default-off and rejects unapproved arguments before module loading', async () => {
    async function executeCli(args: string[]): Promise<{
      output: string
      exitCode: number | undefined
      requiredModules: string[]
    }> {
      let output = ''
      const requiredModules: string[] = []
      const processFixture = {
        argv: ['node', TOOL_PATH, ...args],
        stdout: { write: (chunk: unknown) => { output += String(chunk) } },
        exitCode: undefined as number | undefined,
      }
      const requireFixture = (specifier: string): never => {
        requiredModules.push(specifier)
        throw new Error('External module loading is forbidden in the closed CLI fixture')
      }
      runInNewContext(TOOL_SOURCE, { process: processFixture, require: requireFixture })
      await Promise.resolve()
      return { output, exitCode: processFixture.exitCode, requiredModules }
    }

    const defaultResult = await executeCli([])
    expect(defaultResult.output).toContain('Default-off, one-shot read-only DOM geometry inspection.')
    expect(defaultResult.output).toContain('pixel visibility is not proven.')
    expect(defaultResult.exitCode).toBeUndefined()
    expect(defaultResult.requiredModules).toEqual([])

    const describeResult = await executeCli(['--describe'])
    expect(describeResult.output).toBe(defaultResult.output)
    expect(describeResult.exitCode).toBeUndefined()
    expect(describeResult.requiredModules).toEqual([])

    const invalidResult = await executeCli(['--aggregate-cards'])
    expect(JSON.parse(invalidResult.output)).toEqual({ ok: false, error: 'invalid-arguments' })
    expect(invalidResult.exitCode).toBe(1)
    expect(invalidResult.requiredModules).toEqual([])
  })

  it('reports an absent aggregate root without returning card samples', () => {
    const snapshot = runActualCollector()
    const aggregateCards = snapshot.aggregateCards
    expect(aggregateCards).toMatchObject({
      status: 'absent',
      rootCount: 0,
      totalMatches: 0,
      present: false,
      sampleLimitPerGroup: 16,
      sampled: 0,
      truncated: false,
      samples: [],
    })
  })

  it('marks multiple roots ambiguous without querying any root descendants', () => {
    const first = makeAggregateFixture().root
    const second = makeAggregateFixture().root
    let descendantQueries = 0
    for (const root of [first, second]) {
      Object.defineProperty(root, 'querySelectorAll', {
        configurable: true,
        value() {
          descendantQueries += 1
          throw new Error('Ambiguous roots must not be inspected')
        },
      })
    }

    const aggregateCards = runActualCollector().aggregateCards
    expect(aggregateCards).toMatchObject({
      status: 'ambiguous',
      rootCount: 2,
      totalMatches: null,
      present: null,
      sampled: 0,
      samples: [],
    })
    expect(descendantQueries).toBe(0)
  })

  it('samples the first sixteen real items including ordinal nine and reports missing fixed slots', () => {
    const fixture = makeAggregateFixture(20)
    fixture.items.forEach((item, index) => setRect(item, index === 8 ? 777 : 30 + index * 12, 24, 140, 100))
    fixture.cards[0]?.remove()
    fixture.covers[1]?.remove()
    fixture.titles[1]?.remove()

    const snapshot = runActualCollector()
    const aggregateCards = snapshot.aggregateCards
    expect(aggregateCards).toMatchObject({
      status: 'present',
      rootCount: 1,
      totalMatches: 20,
      present: true,
      sampleLimitPerGroup: 16,
      sampled: 16,
      truncated: true,
    })
    expect(aggregateCards.samples.map(({ index }) => index)).toEqual(
      Array.from({ length: 16 }, (_, index) => index),
    )
    expect(geometryForItem(snapshot, 8).rect.left).toBe(777)
    expect(aggregateCards.samples[0]?.card).toMatchObject({
      totalMatches: 0,
      present: false,
      sampled: 0,
      truncated: false,
    })
    expect(aggregateCards.samples[1]?.card.samples[0]?.cover).toMatchObject({
      totalMatches: 0,
      present: false,
      sampled: 0,
    })
    expect(aggregateCards.samples[1]?.card.samples[0]?.title).toMatchObject({
      totalMatches: 0,
      present: false,
      sampled: 0,
    })
    expect(aggregateCards.samples[2]?.card.samples[0]?.cover).toMatchObject({
      totalMatches: 1,
      present: true,
      sampleLimitPerGroup: 1,
      sampled: 1,
      truncated: false,
    })
    const item = aggregateCards.samples[2]
    const card = item?.card.samples[0]
    const cover = card?.cover.samples[0]
    const title = card?.title.samples[0]
    if (!item || !card || !cover || !title) {
      throw new Error('The controlled item, card, cover and title geometry samples are required')
    }
    for (const geometry of [item, card, cover, title]) {
      expect(geometry.rect.width).toBeTypeOf('number')
      expect(geometry.visibleBounds.width).toBeTypeOf('number')
      expect(geometry.visibleBounds.height).toBeTypeOf('number')
      expect(geometry.ancestorChain.length).toBeLessThanOrEqual(8)
      expect(geometry).toHaveProperty('clientWidth')
      expect(geometry).toHaveProperty('scrollWidth')
      expect(geometry).toHaveProperty('scrollLeft')
    }
  })

  it('reports item clipping and exactly eight sampled ancestors with truncation metadata', () => {
    const fixture = makeAggregateFixture(1, 5)
    fixture.itemsContainer.style.overflowX = 'hidden'
    fixture.itemsContainer.style.overflowY = 'hidden'
    setRect(fixture.itemsContainer, 10, 20, 100, 80)
    setRect(fixture.items[0] as HTMLElement, 40, 50, 150, 60)
    const item = fixture.items[0] as HTMLElement
    item.scrollLeft = 7
    item.scrollTop = 9

    const sample = geometryForItem(runActualCollector(), 0)
    expect(sample.visibleBounds).toMatchObject({
      x: 40,
      y: 50,
      width: 70,
      height: 50,
      right: 110,
      bottom: 100,
    })
    expect(sample).toMatchObject({ scrollLeft: 7, scrollTop: 9 })
    expect(sample.ancestorChain).toHaveLength(8)
    expect(sample.ancestorChain[0]).toMatchObject({
      depth: 1,
      clipsX: true,
      clipsY: true,
      computed: { overflowX: 'hidden', overflowY: 'hidden' },
    })
    expect(sample.ancestorChainTruncated).toBe(true)
  })

  it('reads the fixed paint-style fields and redacts clip-path URLs', () => {
    const fixture = makeAggregateFixture()
    const card = fixture.cards[0] as HTMLElement
    for (const [property, value] of Object.entries({
      display: 'grid',
      visibility: 'hidden',
      opacity: '0.25',
      'content-visibility': 'hidden',
      contain: 'layout',
      'clip-path': 'url(#PRIVATE_PAINT_URL_SENTINEL)',
      transform: 'translateX(2px)',
      'z-index': '7',
      'animation-name': 'witness-pulse',
      'animation-duration': '2s',
      'animation-delay': '1s',
      'animation-fill-mode': 'both',
      width: '180px',
      'min-width': '120px',
      'max-width': '220px',
      'overflow-x': 'hidden',
      'overflow-y': 'auto',
    })) {
      card.style.setProperty(property, value)
    }

    const snapshot = runActualCollector()
    const cardSample = snapshot.aggregateCards.samples[0]?.card.samples[0]
    if (!cardSample) throw new Error('The controlled aggregate card geometry sample is missing')
    expect(cardSample.computed).toMatchObject({
      display: 'grid',
      visibility: 'hidden',
      opacity: '0.25',
      contentVisibility: 'hidden',
      contain: 'layout',
      clipPath: 'url([redacted])',
      transform: 'translateX(2px)',
      zIndex: '7',
      animationName: 'witness-pulse',
      animationDuration: '2s',
      animationDelay: '1s',
      animationFillMode: 'both',
      width: '180px',
      minWidth: '120px',
      maxWidth: '220px',
      overflowX: 'hidden',
      overflowY: 'auto',
    })
    expect(JSON.stringify(snapshot)).not.toContain('PRIVATE_PAINT_URL_SENTINEL')
    expect(snapshot.aggregateCards.interpretation).toEqual({
      geometryStyleHitMetadataOnly: true,
      pixelVisibilityProven: false,
      imageDecodeProven: false,
      compositorRootCauseProven: false,
    })
  })

  it('returns only complete and natural dimensions for positive and zero-sized image metadata', () => {
    const fixture = makeAggregateFixture(2)
    setImageMetadata(fixture.images[0] as HTMLImageElement, {
      complete: true,
      naturalWidth: 64,
      naturalHeight: 48,
    })
    setImageMetadata(fixture.images[1] as HTMLImageElement, {
      complete: true,
      naturalWidth: 0,
      naturalHeight: 0,
    })

    const snapshot = runActualCollector()
    const positiveImage = snapshot.aggregateCards.samples[0]?.card.samples[0]?.cover.samples[0]?.images
    const zeroImage = snapshot.aggregateCards.samples[1]?.card.samples[0]?.cover.samples[0]?.images
    expect(positiveImage?.samples[0]).toEqual({ complete: true, naturalWidth: 64, naturalHeight: 48 })
    expect(zeroImage?.samples[0]).toEqual({ complete: true, naturalWidth: 0, naturalHeight: 0 })
    expect(Object.keys(positiveImage?.samples[0] ?? {}).sort()).toEqual([
      'complete',
      'naturalHeight',
      'naturalWidth',
    ])
    expect(snapshot.aggregateCards.interpretation.imageDecodeProven).toBe(false)
  })

  it('reports hit metadata for descendant and outside nodes without returning hit identity', () => {
    const fixture = makeAggregateFixture()
    const outside = document.createElement('div')
    document.body.appendChild(outside)
    let hit: Element = fixture.titles[0] as HTMLElement
    const probePoints: Array<[number, number]> = []
    overrideOwnProperty(document, 'elementFromPoint', (x: number, y: number) => {
      probePoints.push([x, y])
      return hit
    })

    const descendantSnapshot = runActualCollector()
    const descendantHitTest = descendantSnapshot.aggregateCards.samples[0]?.card.samples[0]?.hitTest
    expect(descendantHitTest).toMatchObject({ supported: true, status: 'measured' })
    expect(descendantHitTest?.probes).toEqual([
      { probe: 'center', status: 'measured', hitSelfOrDescendant: true },
      { probe: 'top-middle', status: 'measured', hitSelfOrDescendant: true },
      { probe: 'bottom-middle', status: 'measured', hitSelfOrDescendant: true },
    ])
    expect(probePoints).toEqual([
      [90, 70],
      [90, 45],
      [90, 95],
    ])

    hit = outside
    const outsideSnapshot = runActualCollector()
    const outsideHitTest = outsideSnapshot.aggregateCards.samples[0]?.card.samples[0]?.hitTest
    expect(outsideHitTest?.probes).toEqual([
      { probe: 'center', status: 'measured', hitSelfOrDescendant: false },
      { probe: 'top-middle', status: 'measured', hitSelfOrDescendant: false },
      { probe: 'bottom-middle', status: 'measured', hitSelfOrDescendant: false },
    ])
    expect(JSON.stringify(outsideSnapshot.aggregateCards)).not.toContain('outside')
  })

  it('keeps unsupported, throwing and zero-area hit probes explicitly unknown', () => {
    const fixture = makeAggregateFixture()
    overrideOwnProperty(document, 'elementFromPoint', undefined)
    const unsupportedSnapshot = runActualCollector()
    expect(unsupportedSnapshot.aggregateCards.samples[0]?.card.samples[0]?.hitTest).toEqual({
      supported: false,
      status: 'unsupported',
      probes: [],
    })

    overrideOwnProperty(document, 'elementFromPoint', () => null)
    const noElementSnapshot = runActualCollector()
    expect(noElementSnapshot.aggregateCards.samples[0]?.card.samples[0]?.hitTest).toMatchObject({
      supported: true,
      status: 'partial-or-unknown',
      probes: [
        { status: 'unknown-no-element', hitSelfOrDescendant: null },
        { status: 'unknown-no-element', hitSelfOrDescendant: null },
        { status: 'unknown-no-element', hitSelfOrDescendant: null },
      ],
    })

    overrideOwnProperty(document, 'elementFromPoint', () => {
      throw new Error('The controlled read-only hit probe failed')
    })
    const throwingSnapshot = runActualCollector()
    expect(throwingSnapshot.aggregateCards.samples[0]?.card.samples[0]?.hitTest).toMatchObject({
      supported: true,
      status: 'partial-or-unknown',
      probes: [
        { status: 'unknown-error', hitSelfOrDescendant: null },
        { status: 'unknown-error', hitSelfOrDescendant: null },
        { status: 'unknown-error', hitSelfOrDescendant: null },
      ],
    })

    setRect(fixture.cards[0] as HTMLElement, 10, 10, 0, 0)
    let zeroAreaProbeCalls = 0
    overrideOwnProperty(document, 'elementFromPoint', () => {
      zeroAreaProbeCalls += 1
      return fixture.cards[0]
    })
    const zeroAreaSnapshot = runActualCollector()
    expect(zeroAreaSnapshot.aggregateCards.samples[0]?.card.samples[0]?.hitTest).toEqual({
      supported: true,
      status: 'unknown-no-visible-area',
      probes: [],
    })
    expect(zeroAreaProbeCalls).toBe(0)
  })

  it('does not read private text, title, image URL or resource identity and never serializes their sentinels', () => {
    const fixture = makeAggregateFixture()
    installPrivacyTripwires(fixture.root)

    const snapshot = runActualCollector()
    const serialized = JSON.stringify(snapshot)
    expect(snapshot.aggregateCards.status).toBe('present')
    expect(serialized).not.toContain('PRIVATE_')
    expect(serialized).not.toContain('file:///')
    expect(serialized).not.toContain('data-resource-id')
    expect(serialized).not.toContain('data-resource-type')
  })

  it('leaves DOM, scroll and focus unchanged and exposes no app, timer or network API to the collector', () => {
    const fixture = makeAggregateFixture()
    fixture.root.tabIndex = 0
    fixture.root.focus()
    fixture.root.scrollLeft = 11
    fixture.root.scrollTop = 17
    fixture.items[0]!.scrollLeft = 5
    fixture.items[0]!.scrollTop = 8
    const before = {
      bodyHtml: document.body.innerHTML,
      rootScrollLeft: fixture.root.scrollLeft,
      rootScrollTop: fixture.root.scrollTop,
      itemScrollLeft: fixture.items[0]!.scrollLeft,
      itemScrollTop: fixture.items[0]!.scrollTop,
      activeElement: document.activeElement,
    }

    const snapshot = runActualCollector()
    expect(snapshot.interpretation).toMatchObject({
      pixelVisibilityProven: false,
      textOrUserDataRead: false,
      domOrViewportMutated: false,
    })
    expect(document.body.innerHTML).toBe(before.bodyHtml)
    expect(fixture.root.scrollLeft).toBe(before.rootScrollLeft)
    expect(fixture.root.scrollTop).toBe(before.rootScrollTop)
    expect(fixture.items[0]!.scrollLeft).toBe(before.itemScrollLeft)
    expect(fixture.items[0]!.scrollTop).toBe(before.itemScrollTop)
    expect(document.activeElement).toBe(before.activeElement)
  })

  it('preserves the legacy 29-selector, cap and profile metadata contracts', () => {
    const fixture = makeAggregateFixture()
    const profileRoot = document.createElement('div')
    profileRoot.className = 'grm-desktop-profile'
    setRect(profileRoot, 0, 0, 420, 300)
    document.body.appendChild(profileRoot)

    const snapshot = runActualCollector()
    expect(snapshot.schemaVersion).toBe(1)
    expect(snapshot.selectors.map(({ key }) => key)).toEqual(LEGACY_SELECTOR_KEYS)
    expect(snapshot.caps).toMatchObject({
      selectorCount: 29,
      sampleLimitPerSelector: 8,
      maxSampleEntries: 80,
      maxAncestorsPerNode: 8,
      maxOutputBytes: 4 * 1024 * 1024,
    })
    expect(snapshot.profile.status).toBe('present')
    expect(snapshot.profile.rootCount).toBe(1)
    expect(snapshot.profile.geometry?.sampleLimitPerSelector).toBe(16)
    expect(snapshot.profile.interpretation).toEqual({
      imageMetadataOnly: true,
      imageDecodeProven: false,
      fileSelectionProven: false,
      persistenceReloadProven: false,
      pixelVisibilityProven: false,
    })
    expect(snapshot.aggregateCards.samples).toHaveLength(1)
    expect(fixture.items).toHaveLength(1)
  })
})
