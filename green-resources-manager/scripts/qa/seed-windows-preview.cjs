'use strict'

const fs = require('node:fs')
const path = require('node:path')

const APP_ROOT = path.resolve(__dirname, '../..')
const WORKTREE_ROOT = path.resolve(APP_ROOT, '..')
const QA_ROOT = path.join(WORKTREE_ROOT, 'qa')
const PROFILE_MARKER = 'windows-preview-fixture.json'

const PNG_FIXTURES = [
  {
    source: path.join(APP_ROOT, 'public', 'themes', 'd', 'category-art', 'single-image-v3.png'),
    filename: 'qa-preview-image-01.png',
  },
  {
    source: path.join(APP_ROOT, 'public', 'themes', 'd', 'category-art', 'novel-v3.png'),
    filename: 'qa-preview-image-02.png',
  },
  {
    source: path.join(APP_ROOT, 'public', 'themes', 'd', 'category-art', 'game-v3.png'),
    filename: 'qa-preview-image-03.png',
  },
  {
    source: path.join(APP_ROOT, 'public', 'themes', 'd', 'category-art', 'video-v3.png'),
    filename: 'qa-preview-image-04.png',
  },
]

function fixtureError(code) {
  const error = new Error(code)
  error.code = code
  return error
}

function validateProfileName(value) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.trim() !== value ||
    value === '.' ||
    value === '..' ||
    path.isAbsolute(value) ||
    path.win32.isAbsolute(value) ||
    /[\\/\s]/u.test(value) ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  ) {
    throw fixtureError('INVALID_PROFILE')
  }
  return value
}

function isDirectChild(parentPath, childPath) {
  const parent = path.resolve(parentPath)
  const child = path.resolve(childPath)
  return path.dirname(child) === parent
}

function resolveProfileTarget(profileValue) {
  const profile = validateProfileName(profileValue)
  const qaRoot = path.resolve(QA_ROOT)
  const profileRoot = path.resolve(qaRoot, profile)
  if (!isDirectChild(qaRoot, profileRoot)) throw fixtureError('INVALID_PROFILE_TARGET')

  const tempDataRoot = path.join(profileRoot, 'temp-data')
  return {
    profile,
    appRoot: APP_ROOT,
    worktreeRoot: WORKTREE_ROOT,
    qaRoot,
    profileRoot,
    fixtureRoot: path.join(profileRoot, 'fixtures'),
    markerPath: path.join(profileRoot, PROFILE_MARKER),
    tempDataRoot,
    databasePath: path.join(tempDataRoot, 'SaveData', 'database.db'),
  }
}

function parseCliArgs(argv) {
  if (!Array.isArray(argv) || argv.length !== 2 || argv[0] !== '--profile') {
    throw fixtureError('INVALID_ARGUMENTS')
  }
  return { profile: validateProfileName(argv[1]) }
}

function lstatIfPresent(fsApi, targetPath) {
  try {
    return fsApi.lstatSync(targetPath)
  } catch (error) {
    if (error && error.code === 'ENOENT') return null
    throw fixtureError('PATH_CHECK_FAILED')
  }
}

function normalizedPathForComparison(value) {
  let normalized = path.resolve(value)
  if (normalized.startsWith('\\\\?\\')) normalized = normalized.slice(4)
  return normalized.replace(/[\\/]+$/u, '').toLowerCase()
}

function assertNoReparseAncestors(targetPath, fsApi) {
  const absoluteTarget = path.resolve(targetPath)
  const parsed = path.parse(absoluteTarget)
  if (!parsed.root) throw fixtureError('UNSAFE_PARENT_PATH')

  let current = parsed.root
  const segments = absoluteTarget.slice(parsed.root.length).split(path.sep).filter(Boolean)
  for (let index = 0; index < segments.length; index += 1) {
    current = path.join(current, segments[index])
    const stat = lstatIfPresent(fsApi, current)
    if (!stat) return
    if (typeof stat.isSymbolicLink === 'function' && stat.isSymbolicLink()) {
      throw fixtureError('UNSAFE_PARENT_PATH')
    }

    if (process.platform === 'win32' && fsApi.realpathSync && typeof fsApi.realpathSync.native === 'function') {
      let realPath
      try {
        realPath = fsApi.realpathSync.native(current)
      } catch (_) {
        throw fixtureError('PATH_CHECK_FAILED')
      }
      if (normalizedPathForComparison(realPath) !== normalizedPathForComparison(current)) {
        throw fixtureError('UNSAFE_PARENT_PATH')
      }
    }

    if (index < segments.length - 1 && !stat.isDirectory()) {
      throw fixtureError('UNSAFE_PARENT_PATH')
    }
  }
}

function assertPathInside(parentPath, candidatePath, code = 'UNSAFE_FIXTURE_PATH') {
  const parent = path.resolve(parentPath)
  const candidate = path.resolve(candidatePath)
  const relative = path.relative(parent, candidate)
  if (
    relative === '' ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw fixtureError(code)
  }
}

function createProfileDirectories(layout, fsApi) {
  assertNoReparseAncestors(layout.qaRoot, fsApi)
  const qaStat = lstatIfPresent(fsApi, layout.qaRoot)
  if (qaStat && !qaStat.isDirectory()) throw fixtureError('UNSAFE_PARENT_PATH')

  assertNoReparseAncestors(layout.profileRoot, fsApi)
  if (lstatIfPresent(fsApi, layout.profileRoot)) throw fixtureError('PROFILE_EXISTS')

  if (!qaStat) {
    try {
      fsApi.mkdirSync(layout.qaRoot)
    } catch (error) {
      if (!error || error.code !== 'EEXIST') throw fixtureError('PATH_CREATE_FAILED')
    }
  }

  assertNoReparseAncestors(layout.qaRoot, fsApi)
  const verifiedQaStat = lstatIfPresent(fsApi, layout.qaRoot)
  if (!verifiedQaStat || !verifiedQaStat.isDirectory()) throw fixtureError('UNSAFE_PARENT_PATH')

  assertNoReparseAncestors(layout.profileRoot, fsApi)
  if (lstatIfPresent(fsApi, layout.profileRoot)) throw fixtureError('PROFILE_EXISTS')
  try {
    fsApi.mkdirSync(layout.profileRoot)
  } catch (error) {
    if (error && error.code === 'EEXIST') throw fixtureError('PROFILE_EXISTS')
    throw fixtureError('PATH_CREATE_FAILED')
  }

  assertNoReparseAncestors(layout.profileRoot, fsApi)
  const profileStat = lstatIfPresent(fsApi, layout.profileRoot)
  if (!profileStat || !profileStat.isDirectory()) throw fixtureError('UNSAFE_PROFILE_PATH')

  try {
    fsApi.mkdirSync(layout.fixtureRoot)
    fsApi.mkdirSync(layout.tempDataRoot)
  } catch (_) {
    throw fixtureError('PATH_CREATE_FAILED')
  }
}

function writeProfileMarker(layout, fsApi) {
  const marker = {
    kind: 'synthetic',
    schemaVersion: 1,
    profile: layout.profile,
    purpose: 'Windows desktop preview and recent-activity fixture',
    createdAt: new Date().toISOString(),
  }
  try {
    fsApi.writeFileSync(layout.markerPath, `${JSON.stringify(marker, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
    })
  } catch (_) {
    throw fixtureError('MARKER_WRITE_FAILED')
  }
}

function copyPngFixtures(layout, fsApi) {
  const themesRoot = path.join(APP_ROOT, 'public', 'themes')
  const copiedPaths = []

  for (const fixture of PNG_FIXTURES) {
    const sourcePath = path.resolve(fixture.source)
    assertPathInside(themesRoot, sourcePath, 'SOURCE_FIXTURE_INVALID')
    assertNoReparseAncestors(sourcePath, fsApi)
    const sourceStat = lstatIfPresent(fsApi, sourcePath)
    if (!sourceStat || !sourceStat.isFile()) throw fixtureError('SOURCE_FIXTURE_INVALID')

    const targetPath = path.join(layout.fixtureRoot, fixture.filename)
    assertPathInside(layout.profileRoot, targetPath)
    try {
      fsApi.copyFileSync(sourcePath, targetPath, fsApi.constants.COPYFILE_EXCL)
    } catch (_) {
      throw fixtureError('FIXTURE_COPY_FAILED')
    }
    copiedPaths.push(targetPath)
  }

  return copiedPaths
}

function writeNovelTextFixtures(layout, fsApi) {
  const entries = [
    {
      id: 'qa-win-preview-novel-01',
      filename: 'qa-preview-novel-01.txt',
      text: 'QA 合成小说样本一。\n这段本地文本仅用于 Windows 预览。\n',
    },
    {
      id: 'qa-win-preview-novel-02',
      filename: 'qa-preview-novel-02.txt',
      text: 'QA 合成小说样本二。\n用于近期活动和宽窄布局检查。\n',
    },
  ]

  return entries.map((entry) => {
    const filePath = path.join(layout.fixtureRoot, entry.filename)
    assertPathInside(layout.profileRoot, filePath)
    try {
      fsApi.writeFileSync(filePath, entry.text, { encoding: 'utf8', flag: 'wx' })
    } catch (_) {
      throw fixtureError('FIXTURE_WRITE_FAILED')
    }
    return { ...entry, filePath }
  })
}

function makeImageResources(copiedPngPaths) {
  const imageSpecs = [
    { id: 'qa-win-preview-image-01', name: 'QA-单图-窄窗与卡片布局', author: 'QA 合成样本' },
    { id: 'qa-win-preview-image-02', name: 'QA-校园花束-媒体卡片宽度', author: 'QA 合成样本' },
    { id: 'qa-win-preview-image-03', name: 'QA-长名称测试-用于桌面宽窄布局及最近浏览卡片标题换行观察完整性', author: 'QA 合成样本' },
    { id: 'qa-win-preview-image-04', name: 'QA-四季拼贴-图片页资源卡片', author: 'QA 合成样本' },
  ]

  return imageSpecs.map((spec, index) => ({
    id: spec.id,
    resourceType: 'singleImage',
    name: spec.name,
    description: 'QA synthetic Windows preview image',
    author: spec.author,
    tags: ['qa-windows-preview', 'qa-synthetic', 'qa-image'],
    resourcePath: copiedPngPaths[index],
    visitedSessions: [new Date().toISOString()],
    addedDate: new Date().toISOString(),
    rating: 0,
    comment: '',
    isFavorite: false,
  }))
}

function makeNovelResources(textFixtures, copiedPngPaths) {
  const novelSpecs = [
    { name: 'QA-短篇小说-布局样本', author: 'QA 合成样本', genre: 'QA 短篇' },
    { name: 'QA-夜色书签-近期活动样本', author: 'QA 合成样本', genre: 'QA 校园' },
  ]

  return novelSpecs.map((spec, index) => ({
    id: textFixtures[index].id,
    resourceType: 'novel',
    name: spec.name,
    description: 'QA synthetic Windows preview novel',
    author: spec.author,
    genre: spec.genre,
    tags: ['qa-windows-preview', 'qa-synthetic', 'qa-novel'],
    resourcePath: textFixtures[index].filePath,
    coverPath: copiedPngPaths[index],
    visitedSessions: [new Date().toISOString()],
    addedDate: new Date().toISOString(),
    publishYear: '2026',
    rating: 0,
    comment: '',
    isFavorite: false,
    readProgress: 0,
    currentPage: 0,
    currentChapter: 0,
    readTime: 0,
  }))
}

function loadBusinessServices() {
  return {
    sqlite: require(path.join(APP_ROOT, 'electron', 'database', 'sqlite.js')),
    activity: require(path.join(APP_ROOT, 'electron', 'database', 'resource-activity.js')),
  }
}

async function withQuietServiceLogs(task) {
  const methods = ['log', 'info', 'warn', 'error', 'debug', 'trace']
  const original = new Map(methods.map((method) => [method, console[method]]))
  for (const method of methods) console[method] = () => {}
  try {
    return await task()
  } finally {
    // addActivity schedules existing maintenance with setImmediate; drain it on success and failure
    // before restoring service logs or the isolated data-root environment.
    await new Promise((resolveImmediate) => setImmediate(resolveImmediate))
    for (const method of methods) console[method] = original.get(method)
  }
}

function resultCode(result, fallback) {
  const code = result && typeof result.code === 'string' ? result.code : ''
  return /^[A-Z0-9_]{1,48}$/.test(code) ? code : fallback
}

function requireSuccessfulResult(result, fallbackCode) {
  if (!result || result.ok !== true) throw fixtureError(resultCode(result, fallbackCode))
  return result
}

function assertResourceReadback(rows, expectedRows, profileRoot, expectedType) {
  if (!Array.isArray(rows) || rows.length !== expectedRows.length) {
    throw fixtureError('RESOURCE_READBACK_MISMATCH')
  }
  const expectedById = new Map(expectedRows.map((row) => [row.id, row]))
  for (const row of rows) {
    const expected = row && expectedById.get(row.id)
    if (
      !row ||
      typeof row.id !== 'string' ||
      !expected ||
      typeof row.name !== 'string' ||
      row.name !== expected.name ||
      row.resourceType !== expectedType ||
      typeof row.resourcePath !== 'string' ||
      !path.isAbsolute(row.resourcePath) ||
      !Array.isArray(row.tags) ||
      !row.tags.every((tag) => typeof tag === 'string' && tag.startsWith('qa-')) ||
      !Array.isArray(row.visitedSessions) ||
      !row.visitedSessions.some((value) => typeof value === 'string' && Number.isFinite(new Date(value).getTime()))
    ) {
      throw fixtureError('RESOURCE_READBACK_MISMATCH')
    }
    expectedById.delete(row.id)
    assertPathInside(profileRoot, row.resourcePath, 'RESOURCE_PATH_OUTSIDE_PROFILE')
    if (expectedType === 'singleImage') {
      if (path.extname(row.resourcePath).toLowerCase() !== '.png') throw fixtureError('RESOURCE_READBACK_MISMATCH')
    } else {
      assertPathInside(profileRoot, row.coverPath, 'COVER_PATH_OUTSIDE_PROFILE')
      if (
        path.extname(row.resourcePath).toLowerCase() !== '.txt' ||
        path.extname(row.coverPath).toLowerCase() !== '.png'
      ) {
        throw fixtureError('RESOURCE_READBACK_MISMATCH')
      }
    }
  }
  if (expectedById.size !== 0) throw fixtureError('RESOURCE_READBACK_MISMATCH')
}

function assertActivityReadback(rows, resources) {
  if (!Array.isArray(rows) || rows.length !== resources.length) {
    throw fixtureError('ACTIVITY_READBACK_MISMATCH')
  }
  const expected = new Map()
  for (const resource of resources) {
    expected.set(resource.id, {
      resourceType: resource.resourceType,
      pageId: resource.resourceType === 'singleImage' ? 'single-image' : 'novels',
      action: resource.resourceType === 'singleImage' ? 'view' : 'read',
    })
  }

  for (const row of rows) {
    const match = row && expected.get(row.resourceId)
    if (
      !match ||
      row.resourceType !== match.resourceType ||
      row.pageId !== match.pageId ||
      row.action !== match.action ||
      typeof row.occurredAt !== 'string' ||
      !Number.isFinite(new Date(row.occurredAt).getTime())
    ) {
      throw fixtureError('ACTIVITY_READBACK_MISMATCH')
    }
    expected.delete(row.resourceId)
  }
  if (expected.size !== 0) throw fixtureError('ACTIVITY_READBACK_MISMATCH')
}

function withIsolatedFixtureEnvironment(layout, task) {
  const keys = ['GRM_TEMP_DATA_ROOT', 'GRM_SMOKE_TEST', 'GRM_ACTIVITY_TEST_DB_PATH', 'VITEST', 'NODE_ENV']
  const previous = new Map(keys.map((key) => [key, process.env[key]]))
  process.env.GRM_TEMP_DATA_ROOT = layout.tempDataRoot
  process.env.GRM_SMOKE_TEST = '1'
  delete process.env.GRM_ACTIVITY_TEST_DB_PATH
  delete process.env.VITEST
  delete process.env.NODE_ENV

  return Promise.resolve()
    .then(task)
    .finally(() => {
      for (const key of keys) {
        const value = previous.get(key)
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    })
}

async function seedProfile(profile, dependencies = {}) {
  const layout = resolveProfileTarget(profile)
  const fsApi = dependencies.fsApi || fs
  const serviceLoader = dependencies.loadBusinessServices || loadBusinessServices

  createProfileDirectories(layout, fsApi)
  writeProfileMarker(layout, fsApi)
  const copiedPngPaths = copyPngFixtures(layout, fsApi)
  const textFixtures = writeNovelTextFixtures(layout, fsApi)
  const imageResources = makeImageResources(copiedPngPaths)
  const novelResources = makeNovelResources(textFixtures, copiedPngPaths)
  const allResources = [...imageResources, ...novelResources]

  return withIsolatedFixtureEnvironment(layout, () => withQuietServiceLogs(async () => {
    const { sqlite, activity } = serviceLoader()
    const sqlitePath = path.resolve(sqlite.getDatabasePath())
    const activityPath = path.resolve(activity.getDatabasePath())
    if (
      normalizedPathForComparison(sqlitePath) !== normalizedPathForComparison(layout.databasePath) ||
      normalizedPathForComparison(activityPath) !== normalizedPathForComparison(layout.databasePath)
    ) {
      throw fixtureError('DATABASE_PATH_OUTSIDE_PROFILE')
    }

    requireSuccessfulResult(await sqlite.initializeDatabase(), 'DATABASE_INITIALIZATION_FAILED')
    requireSuccessfulResult(await sqlite.savePageResources('single-image', imageResources), 'IMAGE_SAVE_FAILED')
    requireSuccessfulResult(await sqlite.savePageResources('novels', novelResources), 'NOVEL_SAVE_FAILED')

    for (const resource of allResources) {
      const pageId = resource.resourceType === 'singleImage' ? 'single-image' : 'novels'
      const action = resource.resourceType === 'singleImage' ? 'view' : 'read'
      const savedActivity = requireSuccessfulResult(activity.addActivity({
        resourceId: resource.id,
        resourceType: resource.resourceType,
        pageId,
        action,
      }), 'ACTIVITY_WRITE_FAILED')
      if (!savedActivity.data || typeof savedActivity.data.id !== 'string' || savedActivity.data.id.length === 0) {
        throw fixtureError('ACTIVITY_WRITE_FAILED')
      }
    }

    const imageReadback = requireSuccessfulResult(await sqlite.getPageData('single-image'), 'IMAGE_READBACK_FAILED')
    const novelReadback = requireSuccessfulResult(await sqlite.getPageData('novels'), 'NOVEL_READBACK_FAILED')
    const activityReadback = requireSuccessfulResult(activity.queryActivities({ limit: 12 }), 'ACTIVITY_READBACK_FAILED')
    assertResourceReadback(imageReadback.data, imageResources, layout.profileRoot, 'singleImage')
    assertResourceReadback(novelReadback.data, novelResources, layout.profileRoot, 'novel')
    assertActivityReadback(activityReadback.data, allResources)

    return {
      ok: true,
      profileRoot: layout.profileRoot,
      databasePath: sqlitePath,
      tempDataRoot: layout.tempDataRoot,
      imageCount: imageReadback.data.length,
      novelCount: novelReadback.data.length,
      activityCount: activityReadback.data.length,
    }
  }))
}

async function main(argv = process.argv.slice(2), dependencies = {}) {
  const { profile } = parseCliArgs(argv)
  return seedProfile(profile, dependencies)
}

if (require.main === module) {
  main()
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result)}\n`)
    })
    .catch((error) => {
      const code = error && typeof error.code === 'string' && /^[A-Z0-9_]{1,48}$/.test(error.code)
        ? error.code
        : 'PREVIEW_FIXTURE_FAILED'
      process.stderr.write(`${JSON.stringify({ ok: false, code })}\n`)
      process.exitCode = 1
    })
}

module.exports = {
  main,
  parseCliArgs,
  resolveProfileTarget,
  validateProfileName,
}
