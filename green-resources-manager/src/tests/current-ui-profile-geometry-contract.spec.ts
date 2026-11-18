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

type SampleGroup<T = Record<string, unknown>> = {
  totalMatches: number
  present: boolean
  sampleLimitPerGroup: number
  sampled: number
  truncated: boolean
  samples: T[]
}

type GeometrySample = {
  rect: { width: number | null }
  visibleBounds: {
    x: number | null
    y: number | null
    width: number | null
    height: number | null
    right: number | null
    bottom: number | null
  }
  ancestorChain: Array<{
    tag: string
    rect: {
      left: number | null
      top: number | null
      right: number | null
      bottom: number | null
    }
    overflowX: string
    overflowY: string
    clipsX: boolean
    clipsY: boolean
  }>
  ancestorChainTruncated: boolean
}

type ProfileGeometryGroup = { key: string } & SampleGroup<GeometrySample>

type Snapshot = {
  schemaVersion: number
  selectors: Array<{ key: string }>
  caps: {
    selectorCount: number
    sampleLimitPerSelector: number
    maxSampleEntries: number
  }
  profile: {
    status: string
    rootCount: number
    geometry?: {
      sampleLimitPerSelector: number
      selectors: ProfileGeometryGroup[]
    }
    load?: {
      status: SampleGroup<{ busy: boolean }>
      alert: SampleGroup<{ present: boolean }>
    }
    avatar?: {
      processingStatus: SampleGroup<{ busy: boolean }>
      alert: SampleGroup<{ present: boolean }>
    }
    controls?: Record<string, SampleGroup<{ disabled: boolean }>>
    previewImages?: SampleGroup<{
      complete: boolean
      naturalWidth: number | null
      naturalHeight: number | null
    }>
    interpretation?: {
      imageMetadataOnly: boolean
      imageDecodeProven: boolean
      fileSelectionProven: boolean
      persistenceReloadProven: boolean
      pixelVisibilityProven: boolean
    }
  }
}

function runActualCollector(): Snapshot {
  const result = runInNewContext('(' + collectorSource + ')()', {
    document,
    window: {
      innerWidth: 1280,
      innerHeight: 800,
      devicePixelRatio: 1,
      visualViewport: null,
      getComputedStyle: (element: Element) => window.getComputedStyle(element),
    },
  })
  return JSON.parse(JSON.stringify(result)) as Snapshot
}

function mountProfile(content = ''): HTMLElement {
  const root = document.createElement('div')
  root.className = 'grm-desktop-profile'
  root.innerHTML = [
    '<div class="grm-desktop-profile__content">',
    '<div class="grm-desktop-profile__body">',
    '<section class="grm-desktop-profile__section" aria-labelledby="profile-heading">',
    '<h2 id="profile-heading" class="grm-desktop-profile__heading">PROFILE_TEXT_SENTINEL</h2>',
    content,
    '</section></div></div>',
  ].join('')
  document.body.appendChild(root)
  return root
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

type SavedLayoutState = {
  element: HTMLElement
  styleAttribute: string | null
  rectDescriptor: PropertyDescriptor | undefined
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

function setImageMetadata(
  image: HTMLImageElement,
  metadata: { complete: boolean; naturalWidth: number; naturalHeight: number },
): void {
  for (const [property, value] of Object.entries(metadata)) {
    Object.defineProperty(image, property, { configurable: true, value })
  }
}

function geometryGroup(snapshot: Snapshot, key: string): ProfileGeometryGroup {
  const group = snapshot.profile.geometry?.selectors.find((candidate) => candidate.key === key)
  if (!group) throw new Error('The profile geometry group was not returned: ' + key)
  return group
}

function executeToolInClosedCliVm(args: string[]): Promise<{
  output: string
  exitCode: number | undefined
  requiredModules: string[]
}> {
  let output = ''
  const requiredModules: string[] = []
  const processFixture: {
    argv: string[]
    stdout: { write: (chunk: unknown) => void }
    exitCode: number | undefined
  } = {
    argv: ['node', TOOL_PATH, ...args],
    stdout: { write: (chunk) => { output += String(chunk) } },
    exitCode: undefined,
  }
  const requireFixture = (specifier: string): never => {
    requiredModules.push(specifier)
    throw new Error('External module loading is forbidden in the closed CLI fixture')
  }

  return new Promise((resolve) => {
    runInNewContext(TOOL_SOURCE, {
      process: processFixture,
      require: requireFixture,
    })
    Promise.resolve().then(() => {
      resolve({
        output,
        exitCode: processFixture.exitCode,
        requiredModules,
      })
    })
  })
}

function installPrivacyTripwire(root: Element): void {
  const forbiddenProperties = ['textContent', 'innerText', 'value', 'src', 'currentSrc', 'files']
  const nodes = [root, ...Array.from(root.querySelectorAll('*'))]
  for (const node of nodes) {
    for (const property of forbiddenProperties) {
      Object.defineProperty(node, property, {
        configurable: true,
        get() {
          throw new Error('Privacy tripwire blocked a profile content read: ' + property)
        },
      })
    }
  }
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('actual current UI geometry collector and profile witness', () => {
  it('keeps the CLI default-off and prints only its static description with no arguments', async () => {
    const result = await executeToolInClosedCliVm([])
    expect(result.output).toContain('Default-off, one-shot read-only DOM geometry inspection.')
    expect(result.exitCode).toBeUndefined()
    expect(result.requiredModules).toEqual([])
  })

  it('rejects invalid CLI arguments before loading any external module', async () => {
    const result = await executeToolInClosedCliVm(['--inspect', '--owned-root'])
    expect(JSON.parse(result.output)).toEqual({ ok: false, error: 'invalid-arguments' })
    expect(result.exitCode).toBe(1)
    expect(result.requiredModules).toEqual([])
  })

  it('reports no profile root as absent without implying profile readiness', () => {
    const snapshot = runActualCollector()
    expect(snapshot.profile).toEqual({ status: 'absent', rootCount: 0 })
  })

  it('reports one profile root, bounded geometry, control metadata and the legacy selector contract', () => {
    const root = mountProfile([
      '<div class="grm-desktop-profile__avatar-field"><div class="grm-desktop-profile__avatar-row">',
      '<div class="grm-desktop-profile__avatar-preview"></div>',
      '<div class="grm-desktop-profile__avatar-controls">',
      '<input id="avatarFile" type="file">',
      '<button aria-label="保存头像"></button><button aria-label="重置头像"></button>',
      '</div></div></div>',
      '<div class="grm-desktop-profile__field"><div class="grm-desktop-profile__control-row">',
      '<input id="userName" type="text"><button aria-label="保存"></button>',
      '</div></div>',
    ].join(''))
    setRect(root, 0, 0, 420, 300)
    const content = root.querySelector('.grm-desktop-profile__content')
    if (!content) throw new Error('The controlled profile fixture is missing its content node')
    setRect(content, 8, 12, 400, 280)

    const snapshot = runActualCollector()
    expect(snapshot.schemaVersion).toBe(1)
    expect(snapshot.selectors.map(({ key }) => key)).toEqual(LEGACY_SELECTOR_KEYS)
    expect(snapshot.caps).toMatchObject({
      selectorCount: LEGACY_SELECTOR_KEYS.length,
      sampleLimitPerSelector: 8,
      maxSampleEntries: 80,
    })
    expect(snapshot.profile.status).toBe('present')
    expect(snapshot.profile.rootCount).toBe(1)
    expect(geometryGroup(snapshot, 'root').samples[0]?.rect.width).toBe(420)
    expect(geometryGroup(snapshot, 'content').samples[0]?.rect.width).toBe(400)
    expect(snapshot.profile.controls?.avatarFileInput).toMatchObject({
      totalMatches: 1,
      present: true,
      sampled: 1,
      truncated: false,
      samples: [{ disabled: false }],
    })
    expect(snapshot.profile.controls?.displayNameInput?.samples[0]?.disabled).toBe(false)
    expect(snapshot.profile.controls?.saveAvatarButton?.present).toBe(true)
    expect(snapshot.profile.controls?.resetAvatarButton?.present).toBe(true)
    expect(snapshot.profile.controls?.saveProfileButton?.present).toBe(true)
    expect(snapshot.profile.controls?.retryLoadButton?.present).toBe(false)
  })

  it('reports the loading status busy flag and disabled profile editors', () => {
    mountProfile([
      '<p class="grm-desktop-profile__save-feedback grm-desktop-profile__save-status"',
      ' role="status" aria-busy="true">PRIVATE_LOADING_TEXT</p>',
      '<div class="grm-desktop-profile__avatar-field"><input id="avatarFile" type="file" disabled></div>',
      '<div class="grm-desktop-profile__field"><div class="grm-desktop-profile__control-row">',
      '<input id="userName" type="text" disabled></div></div>',
    ].join(''))

    const snapshot = runActualCollector()
    expect(snapshot.profile.load?.status).toMatchObject({
      totalMatches: 1,
      samples: [{ busy: true }],
    })
    expect(snapshot.profile.controls?.avatarFileInput?.samples[0]?.disabled).toBe(true)
    expect(snapshot.profile.controls?.displayNameInput?.samples[0]?.disabled).toBe(true)
  })

  it('reports a load alert count and the fixed retry control without reading its label', () => {
    mountProfile([
      '<div class="grm-desktop-profile__save-feedback grm-desktop-profile__save-error" role="alert">',
      '<span>PRIVATE_ERROR_TEXT</span><button aria-label="重试加载用户资料"></button></div>',
    ].join(''))

    const snapshot = runActualCollector()
    expect(snapshot.profile.load?.alert.totalMatches).toBe(1)
    expect(snapshot.profile.controls?.retryLoadButton).toMatchObject({
      present: true,
      samples: [{ disabled: false }],
    })
  })

  it('reports avatar processing, error alert and failed-image metadata separately', () => {
    mountProfile([
      '<div class="grm-desktop-profile__avatar-field"><div class="grm-desktop-profile__avatar-row">',
      '<div class="grm-desktop-profile__avatar-preview"><img id="failed-avatar"></div>',
      '<div class="grm-desktop-profile__avatar-controls">',
      '<p class="grm-desktop-profile__avatar-feedback grm-desktop-profile__avatar-status"',
      ' role="status" aria-busy="true">PRIVATE_PROCESSING_TEXT</p>',
      '</div></div></div>',
    ].join(''))
    const processingImage = document.querySelector('img')
    if (!(processingImage instanceof HTMLImageElement)) throw new Error('Expected the controlled avatar image')
    setImageMetadata(processingImage, { complete: false, naturalWidth: 0, naturalHeight: 0 })

    const processingSnapshot = runActualCollector()
    expect(processingSnapshot.profile.avatar?.processingStatus).toMatchObject({
      totalMatches: 1,
      samples: [{ busy: true }],
    })
    expect(processingSnapshot.profile.previewImages?.samples[0]).toEqual({
      complete: false,
      naturalWidth: 0,
      naturalHeight: 0,
    })

    document.body.replaceChildren()
    mountProfile([
      '<div class="grm-desktop-profile__avatar-field"><div class="grm-desktop-profile__avatar-row">',
      '<div class="grm-desktop-profile__avatar-preview"><img id="failed-avatar"></div>',
      '<div class="grm-desktop-profile__avatar-controls">',
      '<p class="grm-desktop-profile__avatar-feedback grm-desktop-profile__avatar-error" role="alert">',
      'PRIVATE_AVATAR_ERROR</p></div></div></div>',
    ].join(''))
    const failedImage = document.querySelector('img')
    if (!(failedImage instanceof HTMLImageElement)) throw new Error('Expected the controlled failed image')
    setImageMetadata(failedImage, { complete: true, naturalWidth: 0, naturalHeight: 0 })

    const failedSnapshot = runActualCollector()
    expect(failedSnapshot.profile.avatar?.alert.totalMatches).toBe(1)
    expect(failedSnapshot.profile.previewImages?.samples[0]).toEqual({
      complete: true,
      naturalWidth: 0,
      naturalHeight: 0,
    })
  })

  it('reports the actual narrow ancestor intersection for profile geometry', () => {
    const root = mountProfile('')
    const content = root.querySelector('.grm-desktop-profile__content')
    const profileBody = root.querySelector('.grm-desktop-profile__body')
    if (!(content instanceof HTMLElement) || !(profileBody instanceof HTMLElement)) {
      throw new Error('The controlled profile fixture is missing HTMLElement geometry nodes')
    }

    const pageBody = document.body
    const documentRoot = document.documentElement
    const savedLayouts = [root, content, profileBody, pageBody, documentRoot].map(saveLayoutState)
    try {
      root.style.overflowX = 'visible'
      root.style.overflowY = 'visible'
      content.style.overflowX = 'hidden'
      content.style.overflowY = 'hidden'
      pageBody.style.overflowX = 'visible'
      pageBody.style.overflowY = 'visible'
      documentRoot.style.overflowX = 'visible'
      documentRoot.style.overflowY = 'visible'

      setRect(root, 0, 0, 260, 200)
      setRect(content, 10, 20, 100, 80)
      setRect(profileBody, 40, 50, 150, 60)
      setRect(pageBody, 0, 0, 300, 220)
      setRect(documentRoot, 0, 0, 320, 240)

      const snapshot = runActualCollector()
      const sample = geometryGroup(snapshot, 'body').samples[0]
      if (!sample) throw new Error('The controlled profile body geometry sample is missing')
      expect(sample.visibleBounds).toMatchObject({
        x: 40,
        y: 50,
        width: 70,
        height: 50,
        right: 110,
        bottom: 100,
      })
      expect(sample.ancestorChain).toHaveLength(4)
      expect(sample.ancestorChain).toMatchObject([
        {
          tag: 'DIV',
          rect: { left: 10, top: 20, right: 110, bottom: 100 },
          overflowX: 'hidden',
          overflowY: 'hidden',
          clipsX: true,
          clipsY: true,
        },
        {
          tag: 'DIV',
          rect: { left: 0, top: 0, right: 260, bottom: 200 },
          overflowX: 'visible',
          overflowY: 'visible',
          clipsX: false,
          clipsY: false,
        },
        {
          tag: 'BODY',
          rect: { left: 0, top: 0, right: 300, bottom: 220 },
          overflowX: 'visible',
          overflowY: 'visible',
          clipsX: false,
          clipsY: false,
        },
        {
          tag: 'HTML',
          rect: { left: 0, top: 0, right: 320, bottom: 240 },
          overflowX: 'visible',
          overflowY: 'visible',
          clipsX: false,
          clipsY: false,
        },
      ])
      expect(sample.ancestorChainTruncated).toBe(false)
    } finally {
      for (const state of savedLayouts.reverse()) restoreLayoutState(state)
    }
  })

  it('caps image metadata samples and labels positive browser dimensions as metadata only', () => {
    const imageMarkup = Array.from({ length: 20 }, () => '<img alt="">').join('')
    mountProfile(
      '<div class="grm-desktop-profile__avatar-field"><div class="grm-desktop-profile__avatar-row">' +
      '<div class="grm-desktop-profile__avatar-preview">' + imageMarkup + '</div></div></div>',
    )
    const images = Array.from(document.querySelectorAll('img'))
    images.forEach((image, index) => {
      setImageMetadata(image, { complete: true, naturalWidth: 32 + index, naturalHeight: 40 + index })
    })

    const snapshot = runActualCollector()
    expect(snapshot.profile.previewImages).toMatchObject({
      totalMatches: 20,
      present: true,
      sampleLimitPerGroup: 16,
      sampled: 16,
      truncated: true,
    })
    expect(snapshot.profile.previewImages?.samples[0]).toEqual({
      complete: true,
      naturalWidth: 32,
      naturalHeight: 40,
    })
    expect(snapshot.profile.interpretation).toEqual({
      imageMetadataOnly: true,
      imageDecodeProven: false,
      fileSelectionProven: false,
      persistenceReloadProven: false,
      pixelVisibilityProven: false,
    })
  })

  it('marks multiple profile roots ambiguous without querying or combining their contents', () => {
    const first = mountProfile('<input id="userName" value="FIRST_PRIVATE_VALUE">')
    const second = mountProfile('<input id="userName" value="SECOND_PRIVATE_VALUE">')
    let nestedQueries = 0
    for (const root of [first, second]) {
      Object.defineProperty(root, 'querySelectorAll', {
        configurable: true,
        value() {
          nestedQueries += 1
          throw new Error('Ambiguous roots must not be inspected')
        },
      })
    }

    const profile = runActualCollector().profile
    expect(profile.status).toBe('ambiguous')
    expect(profile.rootCount).toBe(2)
    expect(nestedQueries).toBe(0)
    expect(profile.geometry).toBeUndefined()
    expect(profile.controls).toBeUndefined()
  })

  it('survives throwing privacy tripwires for page text, input values, image URLs and file lists', () => {
    const root = mountProfile([
      '<div class="grm-desktop-profile__avatar-field"><div class="grm-desktop-profile__avatar-row">',
      '<div class="grm-desktop-profile__avatar-preview"><img></div>',
      '<div class="grm-desktop-profile__avatar-controls"><input id="avatarFile" type="file"',
      ' value="PRIVATE_VALUE_SENTINEL"></div></div></div>',
      '<div class="grm-desktop-profile__field"><div class="grm-desktop-profile__control-row">',
      '<input id="userName" value="PRIVATE_USER_SENTINEL"></div></div>',
      '<p class="grm-desktop-profile__save-feedback grm-desktop-profile__save-status"',
      ' role="status" aria-busy="true">PRIVATE_TEXT_SENTINEL</p>',
    ].join(''))
    installPrivacyTripwire(root)

    const snapshot = runActualCollector()
    const serialized = JSON.stringify(snapshot)
    expect(snapshot.profile.status).toBe('present')
    expect(serialized).not.toContain('PRIVATE_VALUE_SENTINEL')
    expect(serialized).not.toContain('PRIVATE_USER_SENTINEL')
    expect(serialized).not.toContain('PRIVATE_TEXT_SENTINEL')
  })
})
