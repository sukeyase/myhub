'use strict'

const TASK_ID = '01a0fb54-7d30-7013-b767-343fd5f1eb8b'
const PARENT_THREAD_ID = '01a00a7e-5686-7b00-90fc-1c801458d4b5'
const PROJECT_ROOT = 'C:/Users/34036/Desktop/codex/GreenResourcesManager'
const WORKSPACES_ROOT = PROJECT_ROOT + '/.grm-workspaces'
const WORKSPACE_ROOT = WORKSPACES_ROOT + '/favorites-visual-fixture-20261002-r1'
const APP_SOURCE_ROOT = PROJECT_ROOT + '/.grm-workspaces/category-favorites-visual-20261002'
const APP_ROOT = APP_SOURCE_ROOT + '/app'
const SCRIPT_PATH = PROJECT_ROOT + '/green-resources-manager/scripts/round23-favorites-visual-fixture-20261002.cjs'
const DATA_ROOT = WORKSPACE_ROOT + '/data-root'
const PROFILE_ROOT = WORKSPACE_ROOT + '/chromium-user-data'
const FIXTURE_ROOT = WORKSPACE_ROOT + '/fixture-files'
const SAVE_DATA_ROOT = DATA_ROOT + '/SaveData'
const BACKUP_ROOT = SAVE_DATA_ROOT + '/Backups'
const DATABASE_PATH = SAVE_DATA_ROOT + '/database.db'
const OWNER_MARKER_PATH = WORKSPACE_ROOT + '/.fixture-owner.json'
const MANIFEST_PATH = FIXTURE_ROOT + '/manifest.json'

const REQUIRED_PATH_ARGUMENTS = Object.freeze({
  '--workspace': WORKSPACE_ROOT,
  '--app-root': APP_ROOT,
  '--data-root': DATA_ROOT,
  '--profile-root': PROFILE_ROOT,
  '--fixture-root': FIXTURE_ROOT,
  '--backup-dir': BACKUP_ROOT,
})

const DESCRIPTION = [
  'Favorites visual fixture: description only; no files, modules, database, or Electron are opened.',
  'Future explicit seed uses 42 synthetic resources: games/novel/website, 14 each; 41 distinct tags.',
  'Future writes are restricted to the fixed owned workspace data-root, profile, fixture-files, and owner marker.',
  'The seed uses the production SQLite writer and favorites repository, then verifies favoritesList output.',
  'This mode is not a renderer, GUI, import, or acceptance run.',
].join('\n')

const TYPE_SPECS = Object.freeze([
  Object.freeze({
    canonicalType: 'games',
    pageId: 'games',
    rawType: 'game',
    idPart: 'game',
    localTag: '游戏本地',
  }),
  Object.freeze({
    canonicalType: 'novel',
    pageId: 'novels',
    rawType: 'novel',
    idPart: 'novel',
    localTag: '小说本地',
  }),
  Object.freeze({
    canonicalType: 'website',
    pageId: 'websites',
    rawType: 'website',
    idPart: 'website',
    localTag: '网站本地',
  }),
])

const EXPECTED_TYPE_COUNTS = Object.freeze({
  games: 14,
  novel: 14,
  website: 14,
})

const EXPECTED_SHARED_TAG_COUNTS = Object.freeze({
  '跨类共享': 9,
  '游戏本地': 4,
  '小说本地': 4,
  '网站本地': 4,
  '筛选专题': 2,
  '长标题复核': 1,
})

const EXPECTED_TOTAL = 42
const EXPECTED_DISTINCT_TAGS = 41
const PAGE_SIZE = 40
const SEED_TIMEOUT_MS = 120000

function parseInvocation(argv) {
  if (argv.length === 0) return { mode: 'default' }
  if (argv.length === 1 && argv[0] === '--describe') return { mode: 'describe' }
  if (argv[0] !== '--seed') {
    return { mode: 'invalid', message: 'use no arguments, --describe, or explicit --seed with every approved path' }
  }

  const values = Object.create(null)
  const remaining = argv.slice(1)
  if (remaining.length === 0 || remaining.length % 2 !== 0) {
    return { mode: 'invalid', message: 'seed mode requires every approved path argument and value' }
  }

  for (let index = 0; index < remaining.length; index += 2) {
    const flag = remaining[index]
    const value = remaining[index + 1]
    if (!Object.prototype.hasOwnProperty.call(REQUIRED_PATH_ARGUMENTS, flag)) {
      return { mode: 'invalid', message: 'seed mode received an unknown argument' }
    }
    if (Object.prototype.hasOwnProperty.call(values, flag)) {
      return { mode: 'invalid', message: 'seed mode received a duplicate path argument' }
    }
    if (typeof value !== 'string' || value === '' || value.startsWith('--')) {
      return { mode: 'invalid', message: 'seed mode received a missing path value' }
    }
    values[flag] = value
  }

  for (const flag of Object.keys(REQUIRED_PATH_ARGUMENTS)) {
    if (!Object.prototype.hasOwnProperty.call(values, flag)) {
      return { mode: 'invalid', message: 'seed mode is missing an approved path argument' }
    }
    if (values[flag] !== REQUIRED_PATH_ARGUMENTS[flag]) {
      return { mode: 'invalid', message: 'seed mode path does not exactly match the reviewed target' }
    }
  }

  return {
    mode: 'seed',
    paths: {
      workspaceRoot: values['--workspace'],
      appRoot: values['--app-root'],
      dataRoot: values['--data-root'],
      profileRoot: values['--profile-root'],
      fixtureRoot: values['--fixture-root'],
      backupRoot: values['--backup-dir'],
    },
  }
}

function exitWithMessage(stream, code, message) {
  stream.write('[favorites-visual-fixture] ' + message + '\n', function onWritten() {
    process.exit(code)
  })
}

function samePath(pathModule, left, right) {
  return pathKey(pathModule, left) === pathKey(pathModule, right)
}

function pathKey(pathModule, value) {
  let text = String(value)
  const extendedPrefix = String.fromCharCode(92, 92, 63, 92)
  if (text.slice(0, 4) === extendedPrefix) text = text.slice(4)
  return pathModule.resolve(text).replace(/[\\/]+$/, '').toLowerCase()
}

function isWithin(pathModule, parent, candidate) {
  const relative = pathModule.relative(parent, candidate)
  if (relative === '') return true
  if (relative === '..' || relative.startsWith('..' + pathModule.sep)) return false
  return !pathModule.isAbsolute(relative)
}

function lstatIfPresent(fs, target) {
  try {
    return fs.lstatSync(target)
  } catch (error) {
    if (error && error.code === 'ENOENT') return null
    throw error
  }
}

function assertNoReparseAncestors(fs, pathModule, target) {
  const absolute = pathModule.resolve(target)
  const parsed = pathModule.parse(absolute)
  const parts = absolute.slice(parsed.root.length).split(/[\\/]+/).filter(Boolean)
  let current = parsed.root
  for (const part of parts) {
    current = pathModule.join(current, part)
    const stat = lstatIfPresent(fs, current)
    if (!stat) break
    if (stat.isSymbolicLink()) {
      throw new Error('a reviewed path ancestor is a symlink or reparse point')
    }
  }
}

function assertExistingRealDirectory(fs, pathModule, target) {
  const absolute = pathModule.resolve(target)
  assertNoReparseAncestors(fs, pathModule, absolute)
  const stat = fs.lstatSync(absolute)
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error('a reviewed root is not a plain directory')
  }
  const real = fs.realpathSync(absolute)
  if (!samePath(pathModule, real, absolute)) {
    throw new Error('a reviewed root resolves to a different path')
  }
  return real
}

function assertAbsent(fs, target) {
  if (lstatIfPresent(fs, target)) {
    throw new Error('the fresh owned workspace or one of its children already exists')
  }
}

function assertChild(pathModule, parent, target) {
  const parentPath = pathModule.resolve(parent)
  const targetPath = pathModule.resolve(target)
  if (!isWithin(pathModule, parentPath, targetPath) || samePath(pathModule, parentPath, targetPath)) {
    throw new Error('a write target is outside its approved owned directory')
  }
  return targetPath
}

function validatePreflight(fs, pathModule, paths) {
  if (process.platform !== 'win32') throw new Error('seed mode is Windows-only')
  if (!process.versions.electron || process.type !== 'browser') {
    throw new Error('seed mode requires an Electron main process')
  }

  const projectRoot = assertExistingRealDirectory(fs, pathModule, PROJECT_ROOT)
  const workspacesRoot = assertExistingRealDirectory(fs, pathModule, WORKSPACES_ROOT)
  const appSourceRoot = assertExistingRealDirectory(fs, pathModule, APP_SOURCE_ROOT)
  const appRoot = assertExistingRealDirectory(fs, pathModule, APP_ROOT)
  if (!isWithin(pathModule, projectRoot, workspacesRoot) ||
      !isWithin(pathModule, projectRoot, appSourceRoot) ||
      !isWithin(pathModule, appSourceRoot, appRoot)) {
    throw new Error('a reviewed source or workspace root escaped the project')
  }
  if (!samePath(pathModule, pathModule.resolve(process.cwd()), appRoot)) {
    throw new Error('current working directory must be the reviewed S/app root')
  }
  if (!samePath(pathModule, fs.realpathSync(process.cwd()), appRoot)) {
    throw new Error('current working directory resolves outside the reviewed S/app root')
  }

  const invokedScript = process.argv[1] ? pathModule.resolve(process.argv[1]) : ''
  if (!samePath(pathModule, invokedScript, SCRIPT_PATH) ||
      !samePath(pathModule, fs.realpathSync(invokedScript), SCRIPT_PATH)) {
    throw new Error('Electron must launch this exact reviewed seed script')
  }

  const workspaceRoot = pathModule.resolve(paths.workspaceRoot)
  const dataRoot = pathModule.resolve(paths.dataRoot)
  const profileRoot = pathModule.resolve(paths.profileRoot)
  const fixtureRoot = pathModule.resolve(paths.fixtureRoot)
  const backupRoot = pathModule.resolve(paths.backupRoot)
  const saveDataRoot = pathModule.resolve(SAVE_DATA_ROOT)
  const databasePath = pathModule.resolve(DATABASE_PATH)

  if (!samePath(pathModule, workspaceRoot, pathModule.join(workspacesRoot, 'favorites-visual-fixture-20261002-r1')) ||
      !samePath(pathModule, paths.appRoot, APP_ROOT) ||
      !samePath(pathModule, dataRoot, pathModule.join(workspaceRoot, 'data-root')) ||
      !samePath(pathModule, profileRoot, pathModule.join(workspaceRoot, 'chromium-user-data')) ||
      !samePath(pathModule, fixtureRoot, pathModule.join(workspaceRoot, 'fixture-files')) ||
      !samePath(pathModule, backupRoot, pathModule.join(dataRoot, 'SaveData', 'Backups')) ||
      !samePath(pathModule, saveDataRoot, pathModule.join(dataRoot, 'SaveData')) ||
      !samePath(pathModule, databasePath, pathModule.join(saveDataRoot, 'database.db'))) {
    throw new Error('resolved write paths do not match the reviewed fixed layout')
  }

  if (!isWithin(pathModule, workspacesRoot, workspaceRoot) ||
      !isWithin(pathModule, workspaceRoot, dataRoot) ||
      !isWithin(pathModule, workspaceRoot, profileRoot) ||
      !isWithin(pathModule, workspaceRoot, fixtureRoot) ||
      !isWithin(pathModule, dataRoot, backupRoot) ||
      !isWithin(pathModule, dataRoot, databasePath)) {
    throw new Error('a future write path escaped its approved owned root')
  }

  assertAbsent(fs, workspaceRoot)
  return {
    projectRoot,
    workspacesRoot,
    appSourceRoot,
    appRoot,
    workspaceRoot,
    dataRoot,
    profileRoot,
    fixtureRoot,
    saveDataRoot,
    backupRoot,
    databasePath,
  }
}

function makeDirectoryExclusive(fs, pathModule, target, parent) {
  const absolute = assertChild(pathModule, parent, target)
  fs.mkdirSync(absolute, { recursive: false })
  assertNoReparseAncestors(fs, pathModule, absolute)
  if (!samePath(pathModule, fs.realpathSync(absolute), absolute)) {
    throw new Error('a newly created owned directory resolved elsewhere')
  }
  fs.accessSync(absolute, fs.constants.W_OK)
  return absolute
}

function writeExclusive(fs, pathModule, parent, target, content) {
  const absolute = assertChild(pathModule, parent, target)
  const descriptor = fs.openSync(absolute, 'wx')
  try {
    fs.writeFileSync(descriptor, content, { encoding: 'utf8' })
  } finally {
    fs.closeSync(descriptor)
  }
  return absolute
}

function writeJsonExclusive(fs, pathModule, parent, target, value) {
  return writeExclusive(fs, pathModule, parent, target, JSON.stringify(value, null, 2) + '\n')
}

function makeTags(spec, itemNumber, globalNumber) {
  const tags = []
  if (globalNumber <= 35) {
    tags.push('合成标签-' + String(globalNumber).padStart(2, '0'))
  }
  if (itemNumber <= 3) tags.push('跨类共享')
  if (itemNumber <= 4) tags.push(spec.localTag)
  if ((spec.rawType === 'novel' || spec.rawType === 'website') && itemNumber === 1) {
    tags.push('筛选专题')
  }
  if (spec.rawType === 'novel' && itemNumber === 1) tags.push('长标题复核')
  return tags
}

function makeName(spec, itemNumber) {
  if (spec.rawType === 'novel' && itemNumber === 1) {
    return '星河纪事：跨类型组合筛选与完整标签展示的长标题合成样本（仅供隔离视觉核对）'
  }
  if (spec.rawType === 'website' && itemNumber === 1) {
    return '星河目录：合成网站收藏记录'
  }
  const labels = { game: '游戏', novel: '小说', website: '网站' }
  return '合成' + labels[spec.rawType] + '收藏 ' + String(itemNumber).padStart(2, '0')
}

function makeGameResource(id, name, tags, addedDate) {
  return {
    id,
    resourceType: 'game',
    name,
    nickname: '',
    nameZh: '',
    nameEn: '',
    nameJa: '',
    description: '仅供隔离收藏页视觉核对的合成条目。',
    developers: [],
    publisher: '',
    tags,
    engine: '',
    coverPath: '',
    resourcePath: '',
    folderSize: 0,
    playTime: 0,
    playCount: 0,
    visitedSessions: [],
    addedDate,
    rating: 0,
    comment: '',
    isFavorite: false,
    storageBinding: null,
    parentFolderId: null,
  }
}

function makeNovelResource(id, name, tags, resourcePath, addedDate) {
  return {
    id,
    resourceType: 'novel',
    name,
    description: '仅供隔离收藏页视觉核对的合成条目。',
    author: '合成作者',
    genre: '合成',
    tags,
    resourcePath,
    coverPath: '',
    publishYear: '',
    visitedSessions: [],
    addedDate,
    rating: 0,
    comment: '',
    isFavorite: false,
    storageBinding: null,
    parentFolderId: null,
    readProgress: 0,
    currentPage: 0,
    currentChapter: 0,
    readTime: 0,
    totalWords: 0,
    totalChars: 0,
    encoding: 'auto',
    textFileFingerprint: null,
    publisher: '',
    series: '',
    translator: '',
    publishDate: '',
    isbn: '',
    language: '',
    volume: '',
  }
}

function makeWebsiteResource(id, name, tags, addedDate) {
  return {
    id,
    resourceType: 'website',
    name,
    description: '仅供隔离收藏页视觉核对的合成条目。',
    resourcePath: 'https://example.invalid/favorites/' + encodeURIComponent(id),
    tags,
    visitedSessions: [],
    addedDate,
    rating: 0,
    comment: '',
    isFavorite: false,
    storageBinding: null,
    parentFolderId: null,
  }
}

function buildResources(fs, pathModule, fixtureRoot) {
  const byPage = Object.create(null)
  const all = []
  let globalNumber = 0
  const firstDate = Date.UTC(2026, 9, 1, 0, 0, 0)

  for (const spec of TYPE_SPECS) {
    const pageResources = []
    for (let itemNumber = 1; itemNumber <= 14; itemNumber += 1) {
      globalNumber += 1
      const suffix = String(itemNumber).padStart(2, '0')
      const id = 'favorites-visual-' + spec.idPart + '-' + suffix
      const name = makeName(spec, itemNumber)
      const tags = makeTags(spec, itemNumber, globalNumber)
      const addedDate = new Date(firstDate + globalNumber * 60000).toISOString()
      let resource

      if (spec.rawType === 'game') {
        resource = makeGameResource(id, name, tags, addedDate)
      } else if (spec.rawType === 'website') {
        resource = makeWebsiteResource(id, name, tags, addedDate)
      } else {
        const filename = 'novel-' + suffix + '.txt'
        const filePath = pathModule.join(fixtureRoot, filename)
        assertChild(pathModule, fixtureRoot, filePath)
        writeExclusive(
          fs,
          pathModule,
          fixtureRoot,
          filePath,
          'Synthetic plain-text fixture for ' + id + '.\n',
        )
        resource = makeNovelResource(id, name, tags, filePath, addedDate)
      }

      pageResources.push(resource)
      all.push({
        id,
        name,
        pageId: spec.pageId,
        canonicalType: spec.canonicalType,
        rawType: spec.rawType,
        tags: tags.slice(),
      })
    }
    byPage[spec.pageId] = pageResources
  }

  return { byPage, expectedRows: all }
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(message + ' (expected ' + String(expected) + ', received ' + String(actual) + ')')
  }
}

function arraysEqual(left, right) {
  return Array.isArray(left) &&
    Array.isArray(right) &&
    left.length === right.length &&
    left.every((value, index) => value === right[index])
}

function sortedObjectFromMap(map) {
  const output = Object.create(null)
  for (const key of Array.from(map.keys()).sort()) output[key] = map.get(key)
  return output
}

function expectedTagFrequencies() {
  const expected = Object.create(null)
  for (const [tag, count] of Object.entries(EXPECTED_SHARED_TAG_COUNTS)) expected[tag] = count
  for (let index = 1; index <= 35; index += 1) {
    expected['合成标签-' + String(index).padStart(2, '0')] = 1
  }
  return expected
}

function verifyFavoritesList(result, expectedRows) {
  if (!result || result.ok !== true || !result.data) {
    throw new Error('favorites repository listFavorites did not return a successful result')
  }

  const data = result.data
  const rows = data.items
  if (!Array.isArray(rows)) throw new Error('favorites repository returned no items array')
  assertEqual(data.total, EXPECTED_TOTAL, 'favorites repository total')
  assertEqual(rows.length, EXPECTED_TOTAL, 'favorites repository item count')
  assertEqual(data.truncated, false, 'favorites repository truncation')
  assertEqual(data.skippedOrphans, 0, 'favorites repository orphan count')
  assertEqual(data.skippedInvalidRows, 0, 'favorites repository invalid row count')
  assertEqual((data.skippedPageIds || []).length, 0, 'favorites repository missing page count')

  const expectedById = new Map(expectedRows.map((row) => [row.id, row]))
  const actualById = new Map()
  const typeCounts = new Map()
  const pageCounts = new Map()
  const tagCounts = new Map()

  for (const row of rows) {
    const id = String(row && row.id)
    const expected = expectedById.get(id)
    if (!expected) throw new Error('favorites repository returned an unexpected id')
    if (actualById.has(id)) throw new Error('favorites repository returned a duplicate id')
    if (row.pageId !== expected.pageId || row.resourceType !== expected.canonicalType) {
      throw new Error('favorites repository returned a mismatched page or canonical type')
    }

    const jsonData = row.jsonData
    if (!jsonData || typeof jsonData !== 'object' || Array.isArray(jsonData)) {
      throw new Error('favorites repository returned invalid resource JSON')
    }
    if (jsonData.id !== id || jsonData.resourceType !== expected.rawType || jsonData.isFavorite !== true) {
      throw new Error('favorites repository returned mismatched resource identity or favorite state')
    }
    if (jsonData.name !== expected.name || !arraysEqual(jsonData.tags, expected.tags)) {
      throw new Error('favorites repository did not preserve the resource name or full Tag list')
    }

    actualById.set(id, row)
    typeCounts.set(row.resourceType, (typeCounts.get(row.resourceType) || 0) + 1)
    pageCounts.set(row.pageId, (pageCounts.get(row.pageId) || 0) + 1)
    for (const tag of jsonData.tags) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1)
  }

  for (const [type, expectedCount] of Object.entries(EXPECTED_TYPE_COUNTS)) {
    assertEqual(typeCounts.get(type) || 0, expectedCount, 'canonical type count for ' + type)
  }
  for (const spec of TYPE_SPECS) {
    assertEqual(pageCounts.get(spec.pageId) || 0, 14, 'page resource count for ' + spec.pageId)
  }
  assertEqual(tagCounts.size, EXPECTED_DISTINCT_TAGS, 'distinct Tag count')

  const expectedFrequencies = expectedTagFrequencies()
  const actualFrequencies = sortedObjectFromMap(tagCounts)
  const expectedKeys = Object.keys(expectedFrequencies).sort()
  const actualKeys = Object.keys(actualFrequencies)
  if (!arraysEqual(actualKeys, expectedKeys)) throw new Error('the complete Tag vocabulary did not survive persistence')
  for (const tag of expectedKeys) {
    assertEqual(actualFrequencies[tag], expectedFrequencies[tag], 'Tag frequency for ' + tag)
  }

  const untaggedId = 'favorites-visual-website-14'
  const untagged = actualById.get(untaggedId)
  if (!untagged || !arraysEqual(untagged.jsonData.tags, [])) {
    throw new Error('the untagged website fixture did not survive persistence')
  }

  const actualRows = Array.from(actualById.values())
  const typeOrCount = actualRows.filter((row) =>
    row.resourceType === 'games' || row.resourceType === 'novel'
  ).length
  const starNameRows = actualRows.filter((row) => String(row.jsonData.name).includes('星河'))
  const compoundRows = actualRows.filter((row) => {
    const tags = row.jsonData.tags
    return String(row.jsonData.name).includes('星河') &&
      (row.resourceType === 'novel' || row.resourceType === 'website') &&
      tags.includes('跨类共享') &&
      tags.includes('筛选专题')
  })
  const compoundWithLongTitleTag = compoundRows.filter((row) =>
    row.jsonData.tags.includes('长标题复核')
  )
  assertEqual(starNameRows.length, 2, 'unique name query match count')
  assertEqual(typeOrCount, 28, 'games OR novel count')
  assertEqual(compoundRows.length, 2, 'name AND type OR AND two Tags count')
  assertEqual(compoundWithLongTitleTag.length, 1, 'additional long-title Tag intersection count')
  assertEqual(rows.length, 40 + 2, 'unfiltered page-size split')

  const idsByType = Object.create(null)
  for (const spec of TYPE_SPECS) {
    idsByType[spec.canonicalType] = Array.from(actualById.values())
      .filter((row) => row.resourceType === spec.canonicalType)
      .map((row) => String(row.id))
      .sort()
  }

  return {
    total: data.total,
    truncated: data.truncated,
    skippedOrphans: data.skippedOrphans,
    skippedInvalidRows: data.skippedInvalidRows,
    skippedPageIds: data.skippedPageIds || [],
    typeCounts: {
      games: typeCounts.get('games') || 0,
      novel: typeCounts.get('novel') || 0,
      website: typeCounts.get('website') || 0,
    },
    pageCounts: {
      games: pageCounts.get('games') || 0,
      novels: pageCounts.get('novels') || 0,
      websites: pageCounts.get('websites') || 0,
    },
    distinctTagCount: tagCounts.size,
    tagFrequencies: actualFrequencies,
    idsByType,
    visualPlanCardinalities: {
      allRows: rows.length,
      firstPage: PAGE_SIZE,
      secondPage: rows.length - PAGE_SIZE,
      gamesOrNovel: typeOrCount,
      starNameMatches: starNameRows.length,
      nameTypeAndTwoTags: compoundRows.length,
      addLongTitleTag: compoundWithLongTitleTag.length,
      removeLongTitleTag: compoundRows.length,
      clearFilters: rows.length,
    },
  }
}

function writeFixtureManifest(fs, pathModule, paths, verification, initialization) {
  const manifest = {
    schemaVersion: 1,
    fixtureKind: 'favorites-visual-synthetic',
    taskId: TASK_ID,
    sourceThreadId: TASK_ID,
    parentThreadId: PARENT_THREAD_ID,
    generatedAt: new Date().toISOString(),
    processId: process.pid,
    runtime: {
      electron: process.versions.electron || '',
      node: process.versions.node || '',
      modulesAbi: process.versions.modules || '',
    },
    roots: {
      workspace: paths.workspaceRoot,
      appSource: paths.appRoot,
      dataRoot: paths.dataRoot,
      profileRoot: paths.profileRoot,
      fixtureRoot: paths.fixtureRoot,
      databasePath: paths.databasePath,
      backupRoot: paths.backupRoot,
    },
    initialization: {
      fromVersion: initialization.fromVersion,
      toVersion: initialization.toVersion,
      appliedMigrations: initialization.appliedMigrations || [],
      backupPath: initialization.backupPath || null,
    },
    resourceRows: verification,
    rendererHydrationVerified: false,
    guiAcceptanceVerified: false,
  }
  const manifestPath = assertChild(pathModule, paths.fixtureRoot, MANIFEST_PATH)
  writeJsonExclusive(fs, pathModule, paths.fixtureRoot, manifestPath, manifest)
  return manifestPath
}

async function runElectronSeed(paths) {
  let fs
  let pathModule
  let electronApp
  let timer = null
  let exitCode = 1
  let phase = 'preflight'

  try {
    fs = require('node:fs')
    pathModule = require('node:path')
    electronApp = require('electron').app
    if (!electronApp || typeof electronApp.isReady !== 'function' || typeof electronApp.exit !== 'function') {
      throw new Error('Electron main app interface is unavailable')
    }
    if (electronApp.isReady()) {
      throw new Error('seed mode must start before Electron app readiness')
    }

    const roots = validatePreflight(fs, pathModule, paths)
    const rootParent = pathModule.dirname(roots.workspaceRoot)
    if (!samePath(pathModule, rootParent, roots.workspacesRoot)) {
      throw new Error('workspace parent did not match the reviewed .grm-workspaces directory')
    }

    phase = 'owned workspace creation'
    fs.mkdirSync(roots.workspaceRoot, { recursive: false })
    assertNoReparseAncestors(fs, pathModule, roots.workspaceRoot)
    if (!samePath(pathModule, fs.realpathSync(roots.workspaceRoot), roots.workspaceRoot)) {
      throw new Error('new workspace resolved outside the fixed target')
    }
    writeJsonExclusive(fs, pathModule, roots.workspaceRoot, OWNER_MARKER_PATH, {
      taskId: TASK_ID,
      sourceThreadId: TASK_ID,
      parentThreadId: PARENT_THREAD_ID,
      processId: process.pid,
      createdAt: new Date().toISOString(),
      workspace: roots.workspaceRoot,
      status: 'owned-synthetic-favorites-fixture',
    })

    makeDirectoryExclusive(fs, pathModule, roots.dataRoot, roots.workspaceRoot)
    makeDirectoryExclusive(fs, pathModule, roots.profileRoot, roots.workspaceRoot)
    makeDirectoryExclusive(fs, pathModule, roots.fixtureRoot, roots.workspaceRoot)
    makeDirectoryExclusive(fs, pathModule, roots.saveDataRoot, roots.dataRoot)
    makeDirectoryExclusive(fs, pathModule, roots.backupRoot, roots.dataRoot)
    fs.accessSync(roots.dataRoot, fs.constants.W_OK)
    fs.accessSync(roots.saveDataRoot, fs.constants.W_OK)
    fs.accessSync(roots.backupRoot, fs.constants.W_OK)
    fs.accessSync(roots.profileRoot, fs.constants.W_OK)
    fs.accessSync(roots.fixtureRoot, fs.constants.W_OK)

    electronApp.setPath('userData', roots.profileRoot)
    electronApp.setPath('sessionData', roots.profileRoot)

    process.env.GRM_TEMP_DATA_ROOT = roots.dataRoot
    process.env.GRM_SMOKE_TEST = '1'

    timer = setTimeout(function onSeedTimeout() {
      process.stderr.write(
        '[favorites-visual-fixture] timeout pid=' + process.pid +
        ' workspace=' + roots.workspaceRoot + '\n',
      )
      electronApp.exit(1)
    }, SEED_TIMEOUT_MS)

    phase = 'Electron readiness'
    await electronApp.whenReady()

    phase = 'production source loading'
    const sqlite = require(pathModule.join(roots.appRoot, 'electron', 'database', 'sqlite.js'))
    const favoritesRepository = require(pathModule.join(
      roots.appRoot,
      'electron',
      'database',
      'favorites-repository.js',
    ))

    phase = 'database path validation'
    const actualDatabasePath = sqlite.getDatabasePath()
    if (!samePath(pathModule, actualDatabasePath, roots.databasePath)) {
      throw new Error('production SQLite path did not resolve to the reviewed isolated database')
    }

    phase = 'production migrations'
    const initialization = await sqlite.initializeDatabase({ backupDir: roots.backupRoot })
    if (!initialization || initialization.ok !== true) {
      throw new Error('production database initialization or migration failed')
    }

    phase = 'synthetic resource construction'
    const fixture = buildResources(fs, pathModule, roots.fixtureRoot)
    for (const spec of TYPE_SPECS) {
      const resources = fixture.byPage[spec.pageId]
      assertEqual(resources.length, 14, 'planned resource count for ' + spec.pageId)
      const saveResult = await sqlite.savePageResources(spec.pageId, resources)
      if (!saveResult || saveResult.ok !== true) {
        throw new Error('production savePageResources failed for ' + spec.pageId)
      }
    }

    phase = 'authoritative favorite state'
    let favoriteSetCount = 0
    for (const row of fixture.expectedRows) {
      const favoriteResult = favoritesRepository.setFavorite({
        resourceType: row.rawType,
        resourceId: row.id,
        isFavorite: true,
      })
      if (!favoriteResult || favoriteResult.ok !== true) {
        throw new Error('production setFavorite rejected a synthetic resource')
      }
      favoriteSetCount += 1
    }
    assertEqual(favoriteSetCount, EXPECTED_TOTAL, 'authoritative favorite update count')

    phase = 'production favorite list verification'
    const pageIds = TYPE_SPECS.map((spec) => spec.pageId)
    const listResult = favoritesRepository.listFavorites({ pageIds })
    const verification = verifyFavoritesList(listResult, fixture.expectedRows)

    phase = 'owned manifest write'
    const manifestPath = writeFixtureManifest(
      fs,
      pathModule,
      roots,
      verification,
      initialization,
    )
    process.stdout.write(
      '[favorites-visual-fixture] seed complete pid=' + process.pid +
      ' rows=' + String(verification.total) +
      ' types=14/14/14 tags=' + String(verification.distinctTagCount) +
      ' manifest=' + manifestPath + '\n',
    )
    exitCode = 0
  } catch (error) {
    const message = error && typeof error.message === 'string'
      ? error.message.replace(/[\r\n]+/g, ' ').slice(0, 500)
      : 'unknown failure'
    process.stderr.write(
      '[favorites-visual-fixture] failed phase=' + phase +
      ' pid=' + process.pid +
      ' workspace=' + WORKSPACE_ROOT +
      ' error=' + message + '\n',
    )
    exitCode = 1
  } finally {
    if (timer) clearTimeout(timer)
    if (electronApp) {
      try {
        electronApp.exit(exitCode)
      } catch (_) {
        process.exitCode = exitCode
      }
    } else {
      process.exitCode = exitCode
    }
  }
}

const invocation = parseInvocation(process.argv.slice(2))
if (invocation.mode === 'default') {
  process.exit(0)
} else if (invocation.mode === 'describe') {
  process.stdout.write(DESCRIPTION + '\n', function onDescriptionWritten() {
    process.exit(0)
  })
} else if (invocation.mode === 'invalid') {
  exitWithMessage(process.stderr, 2, 'refused: ' + invocation.message)
} else if (process.platform !== 'win32' ||
    !process.versions.electron ||
    process.type !== 'browser') {
  exitWithMessage(process.stderr, 2, 'refused: explicit seed requires the reviewed Windows Electron main process')
} else {
  runElectronSeed(invocation.paths)
}
