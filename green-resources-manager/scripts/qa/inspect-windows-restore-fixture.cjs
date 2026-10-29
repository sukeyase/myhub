'use strict'

const fs = require('node:fs')
const path = require('node:path')
const seed = require('./seed-windows-preview.cjs')

const PROFILE_PREFIX = 'windows-restore-native'
const MARKER_NAME = 'windows-preview-fixture.json'
const MAX_LABEL_LENGTH = 64
const READ_ONLY_OPTIONS = Object.freeze({ readonly: true, fileMustExist: true })

const PUBLIC_ERROR_CODES = new Set([
  'INVALID_ARGUMENTS',
  'INVALID_PROFILE',
  'UNSUPPORTED_PROFILE',
  'INVALID_LABEL',
  'INVALID_PROFILE_TARGET',
  'UNSAFE_PROFILE_PATH',
  'INVALID_SYNTHETIC_MARKER',
  'DATABASE_NOT_OWNED',
  'INSPECTION_ARTIFACT_EXISTS',
  'DATABASE_OPEN_FAILED',
  'DATABASE_HANDLE_INVALID',
  'DATABASE_INSPECTION_FAILED',
  'DATABASE_CLOSE_FAILED',
  'INSPECTION_ARTIFACT_WRITE_FAILED',
  'DATABASE_QUICK_CHECK_FAILED',
])

function fixtureError(code) {
  const error = new Error(code)
  error.code = code
  return error
}

function throwFixtureError(code) {
  throw fixtureError(code)
}

function normalizePathForComparison(value) {
  let normalized = path.normalize(value)

  if (process.platform === 'win32') {
    normalized = normalized
      .replace(/^\\\\\?\\UNC\\/i, '\\\\')
      .replace(/^\\\\\?\\/, '')
      .toLowerCase()
  }

  const root = path.parse(normalized).root
  while (normalized.length > root.length && normalized.endsWith(path.sep)) {
    normalized = normalized.slice(0, -1)
  }
  return normalized
}

function samePath(left, right) {
  return normalizePathForComparison(left) === normalizePathForComparison(right)
}

function isDirectChild(parentPath, childPath) {
  const parent = path.resolve(parentPath)
  const child = path.resolve(childPath)
  return samePath(path.dirname(child), parent)
}

function validateRequest(profileValue, labelValue, validateProfileName = seed.validateProfileName) {
  let profile
  try {
    profile = validateProfileName(profileValue)
  } catch (_) {
    throwFixtureError('INVALID_PROFILE')
  }

  if (!profile.startsWith(PROFILE_PREFIX)) throwFixtureError('UNSUPPORTED_PROFILE')
  if (
    typeof labelValue !== 'string' ||
    labelValue.length === 0 ||
    labelValue.length > MAX_LABEL_LENGTH ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(labelValue)
  ) {
    throwFixtureError('INVALID_LABEL')
  }

  return { profile, label: labelValue }
}

function parseCliArgs(argv) {
  if (
    !Array.isArray(argv) ||
    argv.length !== 4 ||
    argv[0] !== '--profile' ||
    argv[2] !== '--label'
  ) {
    throwFixtureError('INVALID_ARGUMENTS')
  }
  return validateRequest(argv[1], argv[3])
}

function realpath(fsApi, targetPath) {
  if (!fsApi || typeof fsApi.realpathSync !== 'function') {
    throwFixtureError('UNSAFE_PROFILE_PATH')
  }
  const resolver = typeof fsApi.realpathSync.native === 'function'
    ? fsApi.realpathSync.native
    : fsApi.realpathSync
  return resolver(targetPath)
}

function assertOrdinaryPathChain(targetPath, expectedKind, errorCode, fsApi, requireSingleLink = false) {
  let absolutePath
  try {
    absolutePath = path.resolve(targetPath)
  } catch (_) {
    throwFixtureError(errorCode)
  }

  const parsed = path.parse(absolutePath)
  if (!parsed.root) throwFixtureError(errorCode)

  const segments = absolutePath.slice(parsed.root.length).split(path.sep).filter(Boolean)
  let currentPath = parsed.root
  let finalStat

  const checkPath = (candidatePath, kind, isFinal) => {
    let stat
    try {
      stat = fsApi.lstatSync(candidatePath)
    } catch (_) {
      throwFixtureError(errorCode)
    }

    if (
      !stat ||
      typeof stat.isSymbolicLink !== 'function' ||
      stat.isSymbolicLink() ||
      (kind === 'directory'
        ? typeof stat.isDirectory !== 'function' || !stat.isDirectory()
        : typeof stat.isFile !== 'function' || !stat.isFile())
    ) {
      throwFixtureError(errorCode)
    }

    let canonicalPath
    try {
      canonicalPath = realpath(fsApi, candidatePath)
    } catch (_) {
      throwFixtureError(errorCode)
    }
    if (!samePath(canonicalPath, candidatePath)) throwFixtureError(errorCode)

    if (isFinal && requireSingleLink && stat.nlink !== 1) throwFixtureError(errorCode)
    return stat
  }

  if (segments.length === 0) {
    finalStat = checkPath(currentPath, expectedKind, true)
    return finalStat
  }

  checkPath(currentPath, 'directory', false)

  for (let index = 0; index < segments.length; index += 1) {
    currentPath = path.join(currentPath, segments[index])
    const isFinal = index === segments.length - 1
    const kind = isFinal ? expectedKind : 'directory'
    const stat = checkPath(currentPath, kind, isFinal)
    if (isFinal) finalStat = stat
  }

  return finalStat
}

function resolveExpectedLayout(profile, resolver) {
  let layout
  try {
    layout = resolver(profile)
  } catch (_) {
    throwFixtureError('INVALID_PROFILE_TARGET')
  }

  if (!layout || typeof layout !== 'object' || Array.isArray(layout) || layout.profile !== profile) {
    throwFixtureError('INVALID_PROFILE_TARGET')
  }

  const pathFields = [
    'appRoot',
    'worktreeRoot',
    'qaRoot',
    'profileRoot',
    'tempDataRoot',
    'markerPath',
    'databasePath',
  ]
  for (const field of pathFields) {
    if (
      typeof layout[field] !== 'string' ||
      layout[field].length === 0 ||
      layout[field].includes('\u0000') ||
      !path.isAbsolute(layout[field])
    ) {
      throwFixtureError('INVALID_PROFILE_TARGET')
    }
  }

  const appRoot = path.resolve(layout.appRoot)
  const worktreeRoot = path.resolve(layout.worktreeRoot)
  const qaRoot = path.resolve(layout.qaRoot)
  const profileRoot = path.resolve(layout.profileRoot)
  const tempDataRoot = path.resolve(layout.tempDataRoot)
  const markerPath = path.resolve(layout.markerPath)
  const databasePath = path.resolve(layout.databasePath)

  const expectedWorktreeRoot = path.dirname(appRoot)
  const expectedQaRoot = path.join(worktreeRoot, 'qa')
  const expectedProfileRoot = path.join(qaRoot, profile)
  const expectedTempDataRoot = path.join(profileRoot, 'temp-data')
  const expectedMarkerPath = path.join(profileRoot, MARKER_NAME)
  const expectedDatabasePath = path.join(expectedTempDataRoot, 'SaveData', 'database.db')

  if (
    !samePath(worktreeRoot, expectedWorktreeRoot) ||
    !samePath(qaRoot, expectedQaRoot) ||
    !isDirectChild(qaRoot, profileRoot) ||
    !samePath(profileRoot, expectedProfileRoot) ||
    !samePath(tempDataRoot, expectedTempDataRoot) ||
    !samePath(markerPath, expectedMarkerPath) ||
    !samePath(databasePath, expectedDatabasePath)
  ) {
    throwFixtureError('INVALID_PROFILE_TARGET')
  }

  return {
    appRoot,
    worktreeRoot,
    qaRoot,
    profileRoot,
    tempDataRoot,
    markerPath,
    databasePath,
  }
}

function assertSyntheticMarker(markerPath, profile, fsApi) {
  const stat = assertOrdinaryPathChain(
    markerPath,
    'file',
    'INVALID_SYNTHETIC_MARKER',
    fsApi,
  )
  if (typeof stat.size !== 'number' || stat.size < 2 || stat.size > 16 * 1024) {
    throwFixtureError('INVALID_SYNTHETIC_MARKER')
  }

  let marker
  try {
    marker = JSON.parse(fsApi.readFileSync(markerPath, 'utf8'))
  } catch (_) {
    throwFixtureError('INVALID_SYNTHETIC_MARKER')
  }

  if (
    !marker ||
    typeof marker !== 'object' ||
    Array.isArray(marker) ||
    marker.kind !== 'synthetic' ||
    marker.schemaVersion !== 1 ||
    marker.profile !== profile
  ) {
    throwFixtureError('INVALID_SYNTHETIC_MARKER')
  }
}

function assertArtifactDoesNotExist(artifactPath, fsApi) {
  try {
    fsApi.lstatSync(artifactPath)
  } catch (error) {
    if (error && error.code === 'ENOENT') return
    throwFixtureError('INSPECTION_ARTIFACT_WRITE_FAILED')
  }
  throwFixtureError('INSPECTION_ARTIFACT_EXISTS')
}

function preflightProfile(profile, label, dependencies) {
  const fsApi = dependencies.fsApi || fs
  const resolver = dependencies.resolveProfileTarget || seed.resolveProfileTarget
  if (typeof resolver !== 'function') throwFixtureError('INVALID_PROFILE_TARGET')

  const layout = resolveExpectedLayout(profile, resolver)
  assertOrdinaryPathChain(layout.appRoot, 'directory', 'UNSAFE_PROFILE_PATH', fsApi)
  assertOrdinaryPathChain(layout.qaRoot, 'directory', 'UNSAFE_PROFILE_PATH', fsApi)
  assertOrdinaryPathChain(layout.profileRoot, 'directory', 'UNSAFE_PROFILE_PATH', fsApi)
  assertSyntheticMarker(layout.markerPath, profile, fsApi)
  assertOrdinaryPathChain(layout.databasePath, 'file', 'DATABASE_NOT_OWNED', fsApi, true)

  const artifactPath = path.join(layout.profileRoot, `inspection-${label}.json`)
  assertArtifactDoesNotExist(artifactPath, fsApi)

  return { fsApi, layout, artifactPath }
}

function quoteIdentifier(identifier) {
  if (typeof identifier !== 'string' || identifier.length === 0 || identifier.includes('\u0000')) {
    throwFixtureError('DATABASE_INSPECTION_FAILED')
  }
  return `"${identifier.replace(/"/g, '""')}"`
}

function normalizeQuickCheckRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throwFixtureError('DATABASE_INSPECTION_FAILED')
  }

  return rows.map((row) => {
    if (typeof row === 'string') return row
    if (row && typeof row === 'object' && typeof row.quick_check === 'string') {
      return row.quick_check
    }
    throwFixtureError('DATABASE_INSPECTION_FAILED')
  })
}

function collectDatabaseChecks(database) {
  const userVersion = database.pragma('user_version', { simple: true })
  if (!Number.isSafeInteger(userVersion) || userVersion < 0) {
    throwFixtureError('DATABASE_INSPECTION_FAILED')
  }

  const quickCheck = normalizeQuickCheckRows(database.pragma('quick_check'))
  const tableRows = database.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
  ).all()
  if (!Array.isArray(tableRows)) throwFixtureError('DATABASE_INSPECTION_FAILED')

  const tableRowCounts = []
  for (const row of tableRows) {
    if (!row || typeof row.name !== 'string') throwFixtureError('DATABASE_INSPECTION_FAILED')
    if (row.name.toLowerCase().startsWith('sqlite_')) continue

    const countRow = database.prepare(
      `SELECT COUNT(*) AS rowCount FROM ${quoteIdentifier(row.name)}`,
    ).get()
    if (!countRow || !Number.isSafeInteger(countRow.rowCount) || countRow.rowCount < 0) {
      throwFixtureError('DATABASE_INSPECTION_FAILED')
    }
    tableRowCounts.push({ name: row.name, rowCount: countRow.rowCount })
  }

  return {
    userVersion,
    quickCheck,
    quickCheckOk: quickCheck.length === 1 && quickCheck[0] === 'ok',
    tableRowCounts,
  }
}

function readOnlyDatabaseChecks(databasePath, dependencies) {
  let database
  try {
    if (typeof dependencies.databaseFactory === 'function') {
      database = dependencies.databaseFactory(databasePath, { ...READ_ONLY_OPTIONS })
    } else if (dependencies.databaseFactory !== undefined) {
      throwFixtureError('DATABASE_OPEN_FAILED')
    } else {
      const Database = require('better-sqlite3')
      database = new Database(databasePath, { ...READ_ONLY_OPTIONS })
    }
  } catch (_) {
    throwFixtureError('DATABASE_OPEN_FAILED')
  }

  let result
  let inspectionErrorCode = null
  let closeFailed = false
  try {
    if (!database || typeof database.pragma !== 'function' || typeof database.prepare !== 'function') {
      throwFixtureError('DATABASE_HANDLE_INVALID')
    } else {
      result = collectDatabaseChecks(database)
    }
  } catch (error) {
    inspectionErrorCode = error && typeof error.code === 'string' && PUBLIC_ERROR_CODES.has(error.code)
      ? error.code
      : 'DATABASE_INSPECTION_FAILED'
  } finally {
    try {
      if (!database || typeof database.close !== 'function') {
        closeFailed = true
      } else {
        database.close()
      }
    } catch (_) {
      closeFailed = true
    }
  }

  if (closeFailed) throwFixtureError('DATABASE_CLOSE_FAILED')
  if (inspectionErrorCode) throwFixtureError(inspectionErrorCode)
  return result
}

function writeArtifact(fsApi, artifactPath, artifact) {
  try {
    fsApi.writeFileSync(artifactPath, `${JSON.stringify(artifact, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
    })
  } catch (error) {
    if (error && error.code === 'EEXIST') throwFixtureError('INSPECTION_ARTIFACT_EXISTS')
    throwFixtureError('INSPECTION_ARTIFACT_WRITE_FAILED')
  }
}

function inspectProfile(input, dependencies = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throwFixtureError('INVALID_ARGUMENTS')
  }

  const request = validateRequest(input.profile, input.label)
  const deps = dependencies && typeof dependencies === 'object' && !Array.isArray(dependencies)
    ? dependencies
    : throwFixtureError('INVALID_ARGUMENTS')

  const { fsApi, layout, artifactPath } = preflightProfile(request.profile, request.label, deps)
  const checks = readOnlyDatabaseChecks(layout.databasePath, deps)

  assertOrdinaryPathChain(layout.profileRoot, 'directory', 'UNSAFE_PROFILE_PATH', fsApi)
  assertSyntheticMarker(layout.markerPath, request.profile, fsApi)
  assertOrdinaryPathChain(layout.databasePath, 'file', 'DATABASE_NOT_OWNED', fsApi, true)
  assertArtifactDoesNotExist(artifactPath, fsApi)

  const artifact = {
    schemaVersion: 1,
    profile: request.profile,
    databasePath: layout.databasePath,
    readOnly: { ...READ_ONLY_OPTIONS },
    checkedAt: new Date().toISOString(),
    checks,
  }
  writeArtifact(fsApi, artifactPath, artifact)

  return {
    ok: checks.quickCheckOk,
    code: checks.quickCheckOk ? undefined : 'DATABASE_QUICK_CHECK_FAILED',
    profile: request.profile,
    databasePath: layout.databasePath,
    inspectionPath: artifactPath,
    userVersion: checks.userVersion,
    quickCheckOk: checks.quickCheckOk,
    tableCount: checks.tableRowCounts.length,
  }
}

function main(argv = process.argv.slice(2), dependencies = {}) {
  return inspectProfile(parseCliArgs(argv), dependencies)
}

if (require.main === module) {
  try {
    const result = main()
    if (!result.ok) {
      process.stderr.write(`${JSON.stringify({ ok: false, code: result.code })}\n`)
      process.exitCode = 1
    } else {
      process.stdout.write(`${JSON.stringify(result)}\n`)
    }
  } catch (error) {
    const code = error && typeof error.code === 'string' && PUBLIC_ERROR_CODES.has(error.code)
      ? error.code
      : 'DATABASE_INSPECTION_FAILED'
    process.stderr.write(`${JSON.stringify({ ok: false, code })}\n`)
    process.exitCode = 1
  }
}

module.exports = {
  inspectProfile,
  main,
  parseCliArgs,
}
