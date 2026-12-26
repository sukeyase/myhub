// @vitest-environment node
import Database from 'better-sqlite3'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { createContext, runInNewContext, Script } from 'node:vm'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTempDir, type TempDir } from '../helpers/temp-dir'

const require = createRequire(import.meta.url)
const fs = require('node:fs') as typeof import('node:fs')
const ROOT = path.resolve(process.cwd())
const MAIN_PATH = path.join(ROOT, 'electron', 'main.js')
const PRELOAD_PATH = path.join(ROOT, 'electron', 'preload.js')
const MAIN_URL = 'http://localhost:5173/'
const FOLDER_URL = 'http://localhost:5173/#/folder/owned-test'
const PET_URL = 'http://localhost:5173/pet.html'

const CHANNELS = [
  'database-snapshot-create',
  'database-snapshot-inspect',
  'database-snapshot-open-last',
  'database-snapshot-restore',
] as const
type SnapshotChannel = typeof CHANNELS[number]
type SenderRole = 'main' | 'folder' | 'pet'
type SnapshotManifest = {
  format: 'grm-database-snapshot'
  formatVersion: 1
  scope: 'database-only'
  schemaVersion: number
  databaseFile: 'database.db'
  createdAt: string
}
type SnapshotSuccess = { ok: true; manifest: SnapshotManifest }
type SnapshotApi = {
  databaseSnapshotCreate: () => Promise<unknown>
  databaseSnapshotInspect: () => Promise<unknown>
  databaseSnapshotOpenLast: () => Promise<unknown>
  databaseSnapshotRestore: (candidateId?: string) => Promise<unknown>
}
type FakeWebContents = { id: number; isDestroyed: () => boolean }
type FakeWindow = {
  webContents: FakeWebContents
  isDestroyed: () => boolean
  destroy: () => void
}
type InvokeEvent = {
  sender: FakeWebContents
  senderFrame: { parent: object | null; url: string }
}
type DialogSelection = { canceled: boolean; filePaths: string[] }
type RegisteredHandler = (event: InvokeEvent, ...args: unknown[]) => unknown
type CommonJsModule = { exports: Record<string, unknown> }
type CommonJsWrapper = (
  exports: Record<string, unknown>,
  require: (request: string) => unknown,
  module: CommonJsModule,
  filename: string,
  dirname: string,
) => void
type GuardModuleId = 'trusted' | 'validation' | 'gate' | 'observer'
type PrivateGuardGraph = {
  trusted: {
    registerTrustedWebContents: (sender: object, role: string, pageSpec?: { path?: string | null }) => boolean
    unregisterTrustedWebContents: (sender: object) => boolean
  }
  senderValidation: {
    configureSenderValidation: (options: { isDev: boolean; indexPath: string | null; pagesRoot: string | null }) => void
  }
  gate: {
    secureHandle: (
      ipcMain: unknown,
      channel: string,
      handler: (event: unknown, ...args: unknown[]) => unknown,
      options?: Record<string, unknown>,
    ) => void
  }
}
type SnapshotSqliteModule = {
  getExistingDatabasePathForSnapshot: () => string
  __setTestDbPath: (databasePath: string | null) => void
  __resetTestDbPath: () => void
}
type SnapshotSourceModule = {
  createDatabaseSnapshotSourceFactory: (
    dependencies: Record<string, unknown>,
  ) => () => Database.Database
}
type MigrationRunner = {
  runMigrations: (
    database: Database.Database,
    options: { backupDir: string },
  ) => Promise<{ ok: boolean; code?: string }>
}

const GUARD_MODULE_PATHS: Record<GuardModuleId, string> = {
  trusted: path.join(ROOT, 'electron', 'utils', 'trusted-webcontents.js'),
  validation: path.join(ROOT, 'electron', 'utils', 'validate-sender-frame.js'),
  gate: path.join(ROOT, 'electron', 'utils', 'ipc-gate.js'),
  observer: path.join(ROOT, 'electron', 'utils', 'round23-ipc-denial-observer.js'),
}

const snapshotSource = require('../../../electron/services/database-snapshot-source') as SnapshotSourceModule
const sqlite = require('../../../electron/database/sqlite') as SnapshotSqliteModule
const { getLatestVersion } = require('../../../electron/database/migrations') as {
  getLatestVersion: () => number
}
const { runMigrations } = require(
  '../../../electron/database/migrations/migration-runner',
) as MigrationRunner
const backupService = require('../../../electron/services/database-snapshot-backup')
const inspectionService = require('../../../electron/services/database-snapshot-inspection')

let tmp: TempDir
let databases: Database.Database[]
let nextWebContentsId: number
const activeGuardCleanups: Array<() => void> = []

function throwCleanupFailures(errors: readonly unknown[]): void {
  if (errors.length > 0) {
    throw new Error(`Database snapshot main registration cleanup had ${errors.length} failure(s)`)
  }
}

function createPrivateGuardGraph(): PrivateGuardGraph {
  const context = createContext({
    process: Object.freeze({
      env: Object.freeze({
        NODE_ENV: 'test',
        GRM_SMOKE_TEST: '0',
        GRM_ROUND23_IPC_DENIAL_DIAGNOSTIC: '0',
      }),
    }),
    URL,
  })
  const cache = new Map<GuardModuleId, CommonJsModule>()
  const readOnlyFsBoundary = Object.freeze({
    existsSync() { throw new Error('The denial observer must not access fs in this harness') },
    readFileSync() { throw new Error('The denial observer must not access fs in this harness') },
    writeFileSync() { throw new Error('The denial observer must not access fs in this harness') },
  })
  const externalAdapterBoundary = Object.freeze({
    ADAPTER_ENV: 'GRM_ROUND23_EXTERNAL_IO',
    resolveRound23SmokeExternalState() {
      throw new Error('The external smoke adapter must not execute in this harness')
    },
  })

  const load = (id: GuardModuleId): Record<string, unknown> => {
    const cached = cache.get(id)
    if (cached) return cached.exports

    const filename = GUARD_MODULE_PATHS[id]
    const module: CommonJsModule = { exports: {} }
    cache.set(id, module)
    const source = fs.readFileSync(filename, 'utf8')
    const wrapperSource = `(function (exports, require, module, __filename, __dirname) {\n${source}\n})`
    const wrapper = new Script(wrapperSource, { filename }).runInContext(context) as CommonJsWrapper
    const localRequire = (request: string): unknown => {
      if (id === 'validation') {
        if (request === 'path') return path
        if (request === './trusted-webcontents') return load('trusted')
      } else if (id === 'gate') {
        if (request === './trusted-webcontents') return load('trusted')
        if (request === './validate-sender-frame') return load('validation')
        if (request === './round23-ipc-denial-observer') return load('observer')
        // This harness starts without a registered private-library root.
        if (request === '../private/ordinary-boundary') return Object.freeze({ ordinaryIpcPathCheck: () => null })
      } else if (id === 'observer') {
        if (request === 'fs') return readOnlyFsBoundary
        if (request === 'path') return path
        if (request === './round23-smoke-external-adapter') return externalAdapterBoundary
      }
      throw new Error(`Unexpected require from ${id}: ${request}`)
    }

    wrapper(module.exports, localRequire, module, filename, path.dirname(filename))
    return module.exports
  }

  return {
    trusted: load('trusted') as PrivateGuardGraph['trusted'],
    senderValidation: load('validation') as PrivateGuardGraph['senderValidation'],
    gate: load('gate') as PrivateGuardGraph['gate'],
  }
}

function createOwnedGuardFixture() {
  const graph = createPrivateGuardGraph()
  const ownedSenders = new Set<FakeWebContents>()
  const cleanup = () => {
    const errors: unknown[] = []
    for (const sender of [...ownedSenders]) {
      try {
        if (!graph.trusted.unregisterTrustedWebContents(sender)) {
          throw new Error(`Could not unregister test-owned webContents ${sender.id}`)
        }
        ownedSenders.delete(sender)
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length > 0) throwCleanupFailures(errors)
  }
  activeGuardCleanups.push(cleanup)
  graph.senderValidation.configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })

  return {
    trusted: graph.trusted,
    gate: graph.gate,
    cleanup,
    register(sender: FakeWebContents, role: SenderRole): void {
      if (!graph.trusted.registerTrustedWebContents(sender, role)) {
        throw new Error(`Could not register owned ${role} webContents ${sender.id}`)
      }
      ownedSenders.add(sender)
    },
  }
}

function createWindow(guard: ReturnType<typeof createOwnedGuardFixture>, role: SenderRole = 'main'): FakeWindow {
  let destroyed = false
  const webContents: FakeWebContents = {
    id: nextWebContentsId++,
    isDestroyed: () => destroyed,
  }
  guard.register(webContents, role)
  return {
    webContents,
    isDestroyed: () => destroyed,
    destroy: () => { destroyed = true },
  }
}

function findCalls(root: ts.Node, predicate: (call: ts.CallExpression) => boolean): ts.CallExpression[] {
  const found: ts.CallExpression[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && predicate(node)) found.push(node)
    ts.forEachChild(node, visit)
  }
  visit(root)
  return found
}

function isIdentifierCall(call: ts.CallExpression, identifier: string): boolean {
  return ts.isIdentifier(call.expression) && call.expression.text === identifier
}

function isMemberCall(call: ts.CallExpression, receiver: string, member: string): boolean {
  return ts.isPropertyAccessExpression(call.expression) &&
    ts.isIdentifier(call.expression.expression) &&
    call.expression.expression.text === receiver &&
    call.expression.name.text === member
}

function propertyName(property: ts.ObjectLiteralElementLike): string | null {
  if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property)) return null
  if (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) return property.name.text
  return null
}

function propertyValue(object: ts.ObjectLiteralExpression, name: string): ts.Expression | null {
  const property = object.properties.find((entry) => propertyName(entry) === name)
  return property && ts.isPropertyAssignment(property) ? property.initializer : null
}

function findRequiredBinding(sourceFile: ts.SourceFile, bindingName: string, request: string): ts.VariableDeclaration[] {
  const matches: ts.VariableDeclaration[] = []
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isObjectBindingPattern(declaration.name) || !declaration.initializer ||
          !ts.isCallExpression(declaration.initializer) ||
          !isIdentifierCall(declaration.initializer, 'require') ||
          declaration.initializer.arguments.length !== 1 ||
          !ts.isStringLiteral(declaration.initializer.arguments[0]) ||
          declaration.initializer.arguments[0].text !== request) {
        continue
      }
      if (declaration.name.elements.some((element) =>
        ts.isIdentifier(element.name) && element.name.text === bindingName
      )) matches.push(declaration)
    }
  }
  return matches
}

function containsReturn(node: ts.Node): boolean {
  if (ts.isReturnStatement(node)) return true
  let found = false
  ts.forEachChild(node, (child) => {
    if (!found && containsReturn(child)) found = true
  })
  return found
}

function extractActualSnapshotRegistration(mainSource: string): string {
  const sourceFile = ts.createSourceFile(MAIN_PATH, mainSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const diagnostics = (sourceFile as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics
  if (!diagnostics || diagnostics.length > 0) {
    throw new Error('main.js could not be parsed as JavaScript for the snapshot registration seam')
  }

  for (const [binding, request] of [
    ['registerDatabaseSnapshotHandlers', './ipc/database-snapshot-handlers'],
    ['createDatabaseSnapshotSourceFactory', './services/database-snapshot-source'],
  ] as const) {
    const requireCalls = findCalls(sourceFile, (call) =>
      isIdentifierCall(call, 'require') && call.arguments.length === 1 &&
      ts.isStringLiteral(call.arguments[0]) && call.arguments[0].text === request
    )
    if (requireCalls.length !== 1 || findRequiredBinding(sourceFile, binding, request).length !== 1) {
      throw new Error(`Expected one top-level ${binding} require from ${request}; found ${requireCalls.length}`)
    }
  }

  const snapshotControlDeclarations: Array<{
    statement: ts.VariableStatement
    declaration: ts.VariableDeclaration
  }> = []
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === 'databaseSnapshotControl') {
        snapshotControlDeclarations.push({ statement, declaration })
      }
    }
  }
  const snapshotControlDeclaration = snapshotControlDeclarations[0]
  if (snapshotControlDeclarations.length !== 1 || !snapshotControlDeclaration ||
      !(snapshotControlDeclaration.statement.declarationList.flags & ts.NodeFlags.Let) ||
      snapshotControlDeclaration.statement.declarationList.declarations.length !== 1 ||
      !snapshotControlDeclaration.declaration.initializer ||
      snapshotControlDeclaration.declaration.initializer.kind !== ts.SyntaxKind.NullKeyword) {
    throw new Error('Expected one top-level let databaseSnapshotControl = null declaration')
  }

  const registrationCalls = findCalls(sourceFile, (call) =>
    isIdentifierCall(call, 'registerDatabaseSnapshotHandlers')
  )
  if (registrationCalls.length !== 1) {
    throw new Error(`Expected exactly one actual snapshot registration call; found ${registrationCalls.length}`)
  }
  const registration = registrationCalls[0]
  if (!registration) throw new Error('Expected one actual snapshot registration call')
  const assignment = registration.parent
  const registrationStatement = assignment.parent
  const dependencyArgument = registration?.arguments[1]
  if (registration.arguments.length !== 2 ||
      !ts.isBinaryExpression(assignment) || assignment.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
      !ts.isIdentifier(assignment.left) || assignment.left.text !== 'databaseSnapshotControl' ||
      assignment.right !== registration ||
      !ts.isIdentifier(registration.arguments[0]) || registration.arguments[0].text !== 'ipcMain' ||
      !dependencyArgument || !ts.isObjectLiteralExpression(dependencyArgument) ||
      !ts.isExpressionStatement(registrationStatement) || registrationStatement.expression !== assignment) {
    throw new Error('The actual snapshot registration must directly assign its two-argument result to databaseSnapshotControl')
  }

  const dependencyObject = dependencyArgument
  const dependencyNames = dependencyObject.properties.map(propertyName)
  if (dependencyNames.join(',') !== 'dbFactory,getMainWindow,dialog,shell,restoreRequests') {
    throw new Error('The actual Main snapshot registration dependencies changed')
  }
  const dbFactory = propertyValue(dependencyObject, 'dbFactory')
  const sourceDependencyArgument = dbFactory && ts.isCallExpression(dbFactory) ? dbFactory.arguments[0] : null
  if (!dbFactory || !ts.isCallExpression(dbFactory) ||
      !isIdentifierCall(dbFactory, 'createDatabaseSnapshotSourceFactory') ||
      dbFactory.arguments.length !== 1 || !sourceDependencyArgument ||
      !ts.isObjectLiteralExpression(sourceDependencyArgument)) {
    throw new Error('Main must pass the actual strict source factory as dbFactory')
  }
  const sourceDependencies = sourceDependencyArgument
  const sourceDependencyNames = sourceDependencies.properties.map(propertyName)
  if (sourceDependencyNames.join(',') !== 'Database,resolveDatabasePath') {
    throw new Error('The strict Main source factory dependency shape changed')
  }
  const databaseRequire = propertyValue(sourceDependencies, 'Database')
  if (!databaseRequire || !ts.isCallExpression(databaseRequire) ||
      !isIdentifierCall(databaseRequire, 'require') || databaseRequire.arguments.length !== 1 ||
      !ts.isStringLiteral(databaseRequire.arguments[0]) || databaseRequire.arguments[0].text !== 'better-sqlite3') {
    throw new Error('The strict Main source factory must receive better-sqlite3')
  }
  const resolver = propertyValue(sourceDependencies, 'resolveDatabasePath')
  if (!resolver || !ts.isArrowFunction(resolver) || resolver.parameters.length !== 0 ||
      !ts.isCallExpression(resolver.body) ||
      !isMemberCall(resolver.body, 'sqlite', 'getExistingDatabasePathForSnapshot') ||
      resolver.body.arguments.length !== 0) {
    throw new Error('The Main source resolver must remain lazy and call the strict SQLite wrapper')
  }
  const getMainWindow = propertyValue(dependencyObject, 'getMainWindow')
  if (!getMainWindow || !ts.isArrowFunction(getMainWindow) || getMainWindow.parameters.length !== 0 ||
      !ts.isCallExpression(getMainWindow.body) ||
      !isMemberCall(getMainWindow.body, 'mainWindowModule', 'getMainWindow') ||
      getMainWindow.body.arguments.length !== 0) {
    throw new Error('Main must inject the current mainWindowModule getter')
  }
  for (const name of ['dialog', 'shell']) {
    const property = dependencyObject.properties.find((entry) => propertyName(entry) === name)
    if (!property || !ts.isShorthandPropertyAssignment(property)) {
      throw new Error(`Main snapshot dependency ${name} must use the existing Electron object`)
    }
  }

  const statement = registrationStatement
  const whenReadyCalls = findCalls(sourceFile, (call) => {
    if (!ts.isPropertyAccessExpression(call.expression) || call.expression.name.text !== 'then' ||
        !ts.isCallExpression(call.expression.expression)) return false
    const readyCall = call.expression.expression
    return readyCall.arguments.length === 0 && isMemberCall(readyCall, 'app', 'whenReady')
  })
  const whenReadyCall = whenReadyCalls[0]
  const startupArgument = whenReadyCall?.arguments[0]
  if (whenReadyCalls.length !== 1 || !whenReadyCall || !startupArgument ||
      !ts.isArrowFunction(startupArgument)) {
    throw new Error('Expected one app.whenReady().then(async () => { ... }) startup body')
  }
  const startup = startupArgument
  const startupBodyNode = startup.body
  if (!ts.isBlock(startupBodyNode)) {
    throw new Error('Expected one app.whenReady().then(async () => { ... }) startup body')
  }
  const startupBody: ts.Block = startupBodyNode
  if (!startup.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)) {
    throw new Error('The existing app.whenReady callback must remain async')
  }
  const isDatabaseInitialization = (call: ts.CallExpression): boolean =>
    isMemberCall(call, 'sqlite', 'initializeDatabase')
  const windowsInitializationBranches = startupBody.statements.filter(
    (entry): entry is ts.IfStatement => {
      if (!ts.isIfStatement(entry) || !ts.isIdentifier(entry.expression) ||
          entry.expression.text !== 'windowsRestoreEntry' || !entry.elseStatement) return false
      return findCalls(entry.thenStatement, isDatabaseInitialization).length === 1 &&
        findCalls(entry.elseStatement, isDatabaseInitialization).length === 1
    },
  )
  const windowsInitializationBranch = windowsInitializationBranches[0]
  const windowsMigrationCalls = windowsInitializationBranch
    ? findCalls(windowsInitializationBranch.thenStatement, isDatabaseInitialization)
    : []
  const nonWindowsMigrationCalls = windowsInitializationBranch?.elseStatement
    ? findCalls(windowsInitializationBranch.elseStatement, isDatabaseInitialization)
    : []
  const migrationCalls = findCalls(startupBody, isDatabaseInitialization)
  const windowsMigrationCall = windowsMigrationCalls[0]
  const nonWindowsMigrationCall = nonWindowsMigrationCalls[0]
  const windowsOptions = windowsMigrationCall?.arguments[0]
  const windowsOptionsProperties = windowsOptions && ts.isObjectLiteralExpression(windowsOptions)
    ? windowsOptions.properties
    : []
  const windowsOptionsProperty = windowsOptionsProperties[0]
  const windowsPassesDatabaseFactory = windowsOptionsProperties.length === 1 &&
    windowsOptionsProperty !== undefined &&
    ts.isShorthandPropertyAssignment(windowsOptionsProperty) &&
    windowsOptionsProperty.name.text === 'dbFactory'
  if (migrationCalls.length !== 2 || windowsInitializationBranches.length !== 1 ||
      windowsMigrationCalls.length !== 1 || nonWindowsMigrationCalls.length !== 1 ||
      !windowsMigrationCall || windowsMigrationCall.arguments.length !== 1 ||
      !windowsPassesDatabaseFactory || !nonWindowsMigrationCall || nonWindowsMigrationCall.arguments.length !== 0) {
    throw new Error('Expected one Windows dbFactory and one no-argument database initialization in startup branches')
  }

  const failureBranches = startupBody.statements.filter((entry): entry is ts.IfStatement =>
    ts.isIfStatement(entry) && ts.isPrefixUnaryExpression(entry.expression) &&
    entry.expression.operator === ts.SyntaxKind.ExclamationToken &&
    ts.isPropertyAccessExpression(entry.expression.operand) &&
    ts.isIdentifier(entry.expression.operand.expression) &&
    entry.expression.operand.expression.text === 'migrationResult' &&
    entry.expression.operand.name.text === 'ok'
  )
  const failureBranch = failureBranches[0]
  if (failureBranches.length !== 1 || !failureBranch ||
      !containsReturn(failureBranch.thenStatement) ||
      findCalls(failureBranch.thenStatement, (call) => isMemberCall(call, 'app', 'quit')).length !== 1) {
    throw new Error('The failed database initialization branch must quit and return before registration')
  }
  const directCallStatements = (matches: readonly ts.Statement[]): (ts.ExpressionStatement & {
    expression: ts.CallExpression
  })[] => matches.filter(
    (entry): entry is ts.ExpressionStatement & { expression: ts.CallExpression } =>
      ts.isExpressionStatement(entry) && ts.isCallExpression(entry.expression),
  )
  const createWindowStatements = directCallStatements(startupBody.statements).filter((entry) =>
    ts.isIdentifier(entry.expression.expression) && entry.expression.expression.text === 'createWindow' &&
    entry.expression.arguments.length === 0
  )
  const settingsStatements = directCallStatements(startupBody.statements).filter((entry) =>
    isMemberCall(entry.expression, 'settingsHandlers', 'registerIpcHandlers')
  )
  const mediaStatements = directCallStatements(startupBody.statements).filter((entry) =>
    isMemberCall(entry.expression, 'mediaHandlers', 'registerIpcHandlers')
  )
  const createWindowStatement = createWindowStatements[0]
  const settingsStatement = settingsStatements[0]
  const mediaStatement = mediaStatements[0]
  if (!startupBody.statements.includes(statement) || !createWindowStatement || !settingsStatement ||
      !mediaStatement || createWindowStatements.length !== 1 || settingsStatements.length !== 1 ||
      mediaStatements.length !== 1) {
    throw new Error('Snapshot registration must be a direct statement in the successful startup body')
  }
  const position = statement.getStart(sourceFile)
  if (failureBranch.end > position ||
      createWindowStatement.getStart(sourceFile) > position ||
      settingsStatement.getStart(sourceFile) > position ||
      position > mediaStatement.getStart(sourceFile)) {
    throw new Error('Snapshot registration must follow successful window/settings setup and precede media handlers')
  }

  return statement.getText(sourceFile)
}

function loadActualSnapshotHandler(privateGate: PrivateGuardGraph['gate']): {
  registerDatabaseSnapshotHandlers: (ipcMain: unknown, dependencies: Record<string, unknown>) => unknown
} {
  const filename = path.join(ROOT, 'electron', 'ipc', 'database-snapshot-handlers.js')
  const source = fs.readFileSync(filename, 'utf8')
  const module: CommonJsModule = { exports: {} }
  const context = createContext({ process, URL })
  const wrapperSource = `(function (exports, require, module, __filename, __dirname) {\n${source}\n})`
  const wrapper = new Script(wrapperSource, { filename }).runInContext(context) as CommonJsWrapper
  const localRequire = (request: string): unknown => {
    if (request === 'node:fs') return fs
    if (request === 'node:path') return path
    if (request === 'node:crypto') return require('node:crypto')
    if (request === '../utils/ipc-gate') return privateGate
    if (request === '../services/database-snapshot-backup') return backupService
    if (request === '../services/database-snapshot-inspection') return inspectionService
    throw new Error(`Unexpected snapshot handler dependency: ${request}`)
  }
  wrapper(module.exports, localRequire, module, filename, path.dirname(filename))
  return module.exports as unknown as {
    registerDatabaseSnapshotHandlers: (ipcMain: unknown, dependencies: Record<string, unknown>) => unknown
  }
}

function prepareMainHarness() {
  const mainSource = fs.readFileSync(MAIN_PATH, 'utf8')
  const registrationStatement = extractActualSnapshotRegistration(mainSource)
  const guard = createOwnedGuardFixture()
  const handlerModule = loadActualSnapshotHandler(guard.gate)
  const handlers = new Map<string, RegisteredHandler>()
  const ipcMain = {
    handle(channel: string, handler: RegisteredHandler): void {
      if (handlers.has(channel)) throw new Error(`Duplicate snapshot channel registration: ${channel}`)
      handlers.set(channel, handler)
    },
  }
  const dialog = {
    showOpenDialog: vi.fn(async (_owner: FakeWindow, _options: Record<string, unknown>): Promise<DialogSelection> => ({
      canceled: true,
      filePaths: [],
    })),
  }
  const shell = { openPath: vi.fn(async (_directory: string): Promise<string> => '') }
  let currentWindow = createWindow(guard)
  const mainWindowModule = { getMainWindow: vi.fn(() => currentWindow) }
  const constructorCalls: Array<{ databasePath: string; options: Record<string, unknown> | undefined }> = []
  const sourceConnections: Database.Database[] = []
  const observedDatabaseConstructor = function (
    this: unknown,
    databasePath: string,
    options?: Record<string, unknown>,
  ): Database.Database {
    constructorCalls.push({ databasePath, options: options ? { ...options } : undefined })
    const database = new Database(databasePath, options as never)
    databases.push(database)
    sourceConnections.push(database)
    return database
  }
  const sourceFactoryInputs: Array<Record<string, unknown>> = []
  const createSourceFactory = (dependencies: Record<string, unknown>) => {
    sourceFactoryInputs.push(dependencies)
    return snapshotSource.createDatabaseSnapshotSourceFactory(dependencies)
  }
  const requireCalls: string[] = []
  const mainRequire = (request: string): unknown => {
    if (request !== 'better-sqlite3') throw new Error(`Unexpected Main registration require: ${request}`)
    requireCalls.push(request)
    return observedDatabaseConstructor
  }
  const resolvePathSpy = vi.spyOn(sqlite, 'getExistingDatabasePathForSnapshot')
  const syntheticRestoreRequests = require('../../../electron/services/database-restore-ui-request').createSyntheticRestoreRequests({ getContext: () => null, requestExit: () => ({ ok: false }), relaunch: () => undefined })
  const installRegistration = (statement = registrationStatement) => {
    const context = {
      databaseSnapshotControl: null as unknown,
      registerDatabaseSnapshotHandlers: handlerModule.registerDatabaseSnapshotHandlers,
      createDatabaseSnapshotSourceFactory: createSourceFactory,
      require: mainRequire,
      ipcMain,
      sqlite,
      mainWindowModule,
      dialog,
      shell,
      restoreRequests: syntheticRestoreRequests,
    }
    const result = runInNewContext(statement, context)
    return { control: context.databaseSnapshotControl, result }
  }
  const makePreload = (
    sender: FakeWebContents,
    url = MAIN_URL,
    parent: object | null = null,
  ): { api: SnapshotApi; invokeCalls: unknown[][] } => {
    const invokeCalls: unknown[][] = []
    const exposures: Array<{ name: string; value: unknown }> = []
    const ipcRenderer = {
      invoke(...args: unknown[]): Promise<unknown> {
        invokeCalls.push(args)
        const channel = args[0]
        const handler = typeof channel === 'string' ? handlers.get(channel) : undefined
        if (!handler) return Promise.reject(new Error(`No actual Main handler for ${String(channel)}`))
        try {
          return Promise.resolve(handler({ sender, senderFrame: { parent, url } }, ...args.slice(1)))
        } catch (error) {
          return Promise.reject(error)
        }
      },
      on() {},
      removeListener() {},
      removeAllListeners() {},
    }
    const preloadSource = fs.readFileSync(PRELOAD_PATH, 'utf8')
    runInNewContext(preloadSource, {
      require: (request: string): unknown => {
        if (request !== 'electron') throw new Error(`Unexpected preload dependency: ${request}`)
        return {
          contextBridge: {
            exposeInMainWorld(name: string, value: unknown): void { exposures.push({ name, value }) },
          },
          ipcRenderer,
        }
      },
      process: { env: { GRM_SMOKE_TEST: '0', GRM_ROUND23_NATIVE_WINDOW_WITNESS: '0' } },
      window: { addEventListener() {} },
      console: { log() {}, warn() {}, error() {} },
    })
    if (exposures.length !== 1 || exposures[0]?.name !== 'electronAPI' ||
        typeof exposures[0]?.value !== 'object' || exposures[0].value === null) {
      throw new Error('The actual preload did not expose exactly one electronAPI object')
    }
    return { api: exposures[0].value as SnapshotApi, invokeCalls }
  }

  return {
    guard,
    handlers,
    dialog,
    shell,
    mainWindowModule,
    constructorCalls,
    sourceConnections,
    sourceFactoryInputs,
    requireCalls,
    resolvePathSpy,
    installRegistration,
    makePreload,
    currentWindow: () => currentWindow,
    setCurrentWindow(window: FakeWindow): void { currentWindow = window },
    createWindow(role: SenderRole = 'main'): FakeWindow { return createWindow(guard, role) },
  }
}

function trackDatabase(database: Database.Database): Database.Database {
  databases.push(database)
  return database
}

async function createMigratedDatabaseAt(
  databasePath: string,
  backupDirectory: string,
  markerId: string,
): Promise<string> {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true })
  const database = trackDatabase(new Database(databasePath))
  const marker = JSON.stringify({ marker: 'owned database snapshot fixture', id: markerId })
  try {
    const migration = await runMigrations(database, { backupDir: backupDirectory })
    if (!migration.ok) throw new Error(`Owned migration fixture failed: ${String(migration.code)}`)
    database.prepare(
      'INSERT INTO user (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)',
    ).run(markerId, marker, '2026-10-09T10:20:30.000Z', null)
  } finally {
    if (database.open) database.close()
  }
  return marker
}

function readOwnedMarker(databasePath: string, markerId: string): { schemaVersion: number; jsonData: string | undefined } {
  const database = trackDatabase(new Database(databasePath, { readonly: true, fileMustExist: true }))
  try {
    const row = database.prepare('SELECT jsonData FROM user WHERE id = ?').get(markerId) as
      | { jsonData: string }
      | undefined
    return {
      schemaVersion: database.pragma('user_version', { simple: true }) as number,
      jsonData: row?.jsonData,
    }
  } finally {
    if (database.open) database.close()
  }
}

function expectSnapshotSuccess(result: unknown): SnapshotSuccess {
  expect(result).toMatchObject({
    ok: true,
    manifest: {
      format: 'grm-database-snapshot',
      formatVersion: 1,
      scope: 'database-only',
      schemaVersion: getLatestVersion(),
      databaseFile: 'database.db',
    },
  })
  return result as SnapshotSuccess
}

function collectStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(collectStrings)
  if (typeof value === 'object' && value !== null) {
    return Object.values(value as Record<string, unknown>).flatMap(collectStrings)
  }
  return []
}

function expectNoPathLeak(value: unknown, paths: readonly string[]): void {
  const publicStrings = collectStrings(value)
  for (const privatePath of paths) {
    expect(publicStrings.some((publicValue) => publicValue.includes(privatePath))).toBe(false)
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => {
  tmp = createTempDir()
  databases = []
  nextWebContentsId = 90000
  vi.stubEnv('VITEST', 'true')
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('GRM_SMOKE_TEST', '0')
  vi.stubEnv('GRM_ROUND23_IPC_DENIAL_DIAGNOSTIC', '0')
  vi.stubEnv('GRM_TEMP_DATA_ROOT', '')
  sqlite.__resetTestDbPath()
})

afterEach(() => {
  const errors: unknown[] = []
  for (const cleanup of [...activeGuardCleanups].reverse()) {
    try {
      cleanup()
      const index = activeGuardCleanups.lastIndexOf(cleanup)
      if (index >= 0) activeGuardCleanups.splice(index, 1)
    } catch (error) {
      errors.push(error)
    }
  }
  for (const database of databases) {
    try {
      if (database.open) database.close()
    } catch (error) {
      errors.push(error)
    }
  }
  try { sqlite.__resetTestDbPath() } catch (error) { errors.push(error) }
  try { vi.restoreAllMocks() } catch (error) { errors.push(error) }
  try { vi.unstubAllEnvs() } catch (error) { errors.push(error) }
  try { tmp.cleanup() } catch (error) { errors.push(error) }
  throwCleanupFailures(errors)
})

describe('database snapshot Main registration', () => {
  it('extracts and executes the one real successful-startup registration statement without opening its source', () => {
    const mainSource = fs.readFileSync(MAIN_PATH, 'utf8')
    const registration = extractActualSnapshotRegistration(mainSource)
    const controlledWithoutRegistration = mainSource.replace(registration, '')
    expect(controlledWithoutRegistration).not.toBe(mainSource)
    expect(() => extractActualSnapshotRegistration(controlledWithoutRegistration)).toThrow(/exactly one actual snapshot registration/)

    const harness = prepareMainHarness()
    const fileSystemSpies = [
      vi.spyOn(fs, 'mkdirSync'),
      vi.spyOn(fs, 'writeFileSync'),
      vi.spyOn(fs, 'openSync'),
      vi.spyOn(fs, 'readFileSync'),
      vi.spyOn(fs, 'readdirSync'),
      vi.spyOn(fs, 'statSync'),
      vi.spyOn(fs, 'lstatSync'),
    ]
    let fileSystemCallCounts: number[] = []
    try {
      const registrationExecution = harness.installRegistration(registration)
      expect(registrationExecution.control).toBe(registrationExecution.result)
    } finally {
      fileSystemCallCounts = fileSystemSpies.map((spy) => spy.mock.calls.length)
      for (const spy of fileSystemSpies) spy.mockRestore()
    }

    expect([...harness.handlers.keys()].sort()).toEqual([...CHANNELS].sort())
    expect(harness.requireCalls).toEqual(['better-sqlite3'])
    expect(harness.sourceFactoryInputs).toHaveLength(1)
    expect(harness.resolvePathSpy).not.toHaveBeenCalled()
    expect(harness.constructorCalls).toEqual([])
    expect(harness.dialog.showOpenDialog).not.toHaveBeenCalled()
    expect(harness.shell.openPath).not.toHaveBeenCalled()
    expect(harness.mainWindowModule.getMainWindow).not.toHaveBeenCalled()
    expect(fileSystemCallCounts).toEqual(fileSystemSpies.map(() => 0))
    // This executes the extracted registration statement only, not the Electron startup or GUI.
  })

  it('roundtrips the actual preload APIs through Main, strict SQLite, online backup, and read-only inspection', async () => {
    const sourceDirectory = tmp.mkdir('owned-source')
    const sourcePath = path.join(sourceDirectory, 'database.db')
    const migrationBackups = tmp.mkdir('owned-migration-backups')
    const markerId = 'snapshot-main-registration-marker'
    const marker = await createMigratedDatabaseAt(sourcePath, migrationBackups, markerId)
    sqlite.__setTestDbPath(sourcePath)

    const harness = prepareMainHarness()
    harness.installRegistration()
    const api = harness.makePreload(harness.currentWindow().webContents)
    const outputParent = tmp.mkdir('snapshot-output')
    harness.dialog.showOpenDialog
      .mockResolvedValueOnce({ canceled: false, filePaths: [outputParent] })
      .mockResolvedValueOnce({ canceled: false, filePaths: [outputParent] })

    const firstResult = await api.api.databaseSnapshotCreate()
    const first = expectSnapshotSuccess(firstResult)
    const firstDirectoryName = fs.readdirSync(outputParent).find((name) => name.startsWith('snapshot-'))
    expect(firstDirectoryName).toBeTypeOf('string')
    const firstSnapshotPath = path.join(outputParent, firstDirectoryName as string)

    const secondResult = await api.api.databaseSnapshotCreate()
    const second = expectSnapshotSuccess(secondResult)
    const snapshotDirectories = fs.readdirSync(outputParent).filter((name) => name.startsWith('snapshot-'))
    expect(snapshotDirectories).toHaveLength(2)
    const secondDirectoryName = snapshotDirectories.find((name) => name !== firstDirectoryName)
    expect(secondDirectoryName).toBeTypeOf('string')
    const secondSnapshotPath = path.join(outputParent, secondDirectoryName as string)

    const openLastResult = await api.api.databaseSnapshotOpenLast()
    expect(openLastResult).toEqual({ ok: true })
    expect(harness.shell.openPath).toHaveBeenCalledTimes(1)
    expect(harness.shell.openPath).toHaveBeenCalledWith(fs.realpathSync.native(secondSnapshotPath))

    harness.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [secondSnapshotPath] })
    const inspectResult = await api.api.databaseSnapshotInspect()
    expect(inspectResult).toEqual({
      ok: true,
      manifest: second.manifest,
      verification: 'database-only',
      restoreReady: false,
      restoreOffer: { state: 'unavailable', code: 'RESTORE_NOT_READY' },
    })
    expect(first.manifest.schemaVersion).toBe(getLatestVersion())
    expect(second.manifest.schemaVersion).toBe(getLatestVersion())
    expect(harness.constructorCalls).toEqual([
      { databasePath: sourcePath, options: { readonly: true, fileMustExist: true } },
      { databasePath: sourcePath, options: { readonly: true, fileMustExist: true } },
    ])
    expect(harness.sourceConnections).toHaveLength(2)
    expect(harness.sourceConnections.every((database) => database.open === false)).toBe(true)
    expect(harness.resolvePathSpy).toHaveBeenCalledTimes(2)
    expect(harness.sourceFactoryInputs).toHaveLength(1)
    expect(readOwnedMarker(sourcePath, markerId)).toEqual({ schemaVersion: getLatestVersion(), jsonData: marker })
    for (const snapshotPath of [firstSnapshotPath, secondSnapshotPath]) {
      expect(readOwnedMarker(path.join(snapshotPath, 'database.db'), markerId)).toEqual({
        schemaVersion: getLatestVersion(),
        jsonData: marker,
      })
      expect(fs.readdirSync(snapshotPath).sort()).toEqual(['database.db', 'manifest.json'])
    }
    expect(api.invokeCalls).toEqual([
      ['database-snapshot-create'],
      ['database-snapshot-create'],
      ['database-snapshot-open-last'],
      ['database-snapshot-inspect'],
    ])
    expectNoPathLeak([firstResult, secondResult, openLastResult, inspectResult], [
      sourcePath,
      outputParent,
      secondSnapshotPath,
    ])
    // Native dialog and shell are controlled; the actual source, migrations, backup, and inspection run in owned temp data.
  })

  it('returns cancellation and dialog errors, releases pending work, and has no last-success shell target', async () => {
    const harness = prepareMainHarness()
    harness.installRegistration()
    const api = harness.makePreload(harness.currentWindow().webContents)
    const outputParent = tmp.mkdir('empty-output')
    const privateDialogDetail = 'owned dialog failure detail'
    harness.dialog.showOpenDialog
      .mockResolvedValueOnce({ canceled: true, filePaths: [] })
      .mockResolvedValueOnce({ canceled: true, filePaths: [] })
      .mockResolvedValueOnce({ canceled: true, filePaths: [] })
      .mockRejectedValueOnce(new Error(privateDialogDetail))
      .mockRejectedValueOnce(new Error(privateDialogDetail))

    const results: unknown[] = []
    const sourceReadSpy = vi.spyOn(fs, 'readFileSync')
    const sourceOpenSpy = vi.spyOn(fs, 'openSync')
    let sourceReadCount = 0
    let sourceOpenCount = 0
    try {
      results.push(await api.api.databaseSnapshotCreate())
      results.push(await api.api.databaseSnapshotCreate())
      results.push(await api.api.databaseSnapshotInspect())
      results.push(await api.api.databaseSnapshotInspect())
      results.push(await api.api.databaseSnapshotCreate())
      results.push(await api.api.databaseSnapshotOpenLast())
    } finally {
      sourceReadCount = sourceReadSpy.mock.calls.length
      sourceOpenCount = sourceOpenSpy.mock.calls.length
      sourceReadSpy.mockRestore()
      sourceOpenSpy.mockRestore()
    }
    expect(results).toEqual([
      { ok: false, code: 'CANCELED' },
      { ok: false, code: 'CANCELED' },
      { ok: false, code: 'CANCELED' },
      { ok: false, code: 'INSPECTION_FAILED' },
      { ok: false, code: 'BACKUP_FAILED' },
      { ok: false, code: 'NOT_AVAILABLE' },
    ])
    expect(harness.dialog.showOpenDialog).toHaveBeenCalledTimes(5)
    expect(harness.resolvePathSpy).not.toHaveBeenCalled()
    expect(harness.constructorCalls).toEqual([])
    expect(harness.shell.openPath).not.toHaveBeenCalled()
    expect(fs.readdirSync(outputParent)).toEqual([])
    expect(JSON.stringify(results)).not.toContain(privateDialogDetail)
    expect(sourceReadCount).toBe(0)
    expect(sourceOpenCount).toBe(0)
    expect(api.invokeCalls).toEqual([
      ['database-snapshot-create'],
      ['database-snapshot-create'],
      ['database-snapshot-inspect'],
      ['database-snapshot-inspect'],
      ['database-snapshot-create'],
      ['database-snapshot-open-last'],
    ])
  })

  it('fails closed for a missing or invalid injected source without using a valid owned temp-root fallback', async () => {
    const tempDataRoot = tmp.mkdir('valid-owned-temp-root')
    const fallbackPath = path.join(tempDataRoot, 'SaveData', 'database.db')
    const fallbackBackups = tmp.mkdir('fallback-migration-backups')
    const fallbackMarkerId = 'fallback-must-not-open'
    const fallbackMarker = await createMigratedDatabaseAt(fallbackPath, fallbackBackups, fallbackMarkerId)
    const outputParent = tmp.mkdir('blocked-snapshot-output')
    const sentinelPath = tmp.writeFile('blocked-snapshot-output/sentinel.txt', 'preserve owned sentinel')
    vi.stubEnv('GRM_TEMP_DATA_ROOT', tempDataRoot)
    sqlite.__resetTestDbPath()

    const harness = prepareMainHarness()
    harness.installRegistration()
    const api = harness.makePreload(harness.currentWindow().webContents)
    harness.dialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [outputParent] })

    const sourceReadSpy = vi.spyOn(fs, 'readFileSync')
    const sourceOpenSpy = vi.spyOn(fs, 'openSync')
    let sourceReadCount = 0
    let sourceOpenCount = 0
    let withoutInjection: unknown
    let missingInjection: unknown
    let invalidInjection: unknown
    try {
      withoutInjection = await api.api.databaseSnapshotCreate()
      sqlite.__setTestDbPath(path.join(tmp.path, 'missing-injected-source.db'))
      missingInjection = await api.api.databaseSnapshotCreate()
      sqlite.__setTestDbPath(tmp.path)
      invalidInjection = await api.api.databaseSnapshotCreate()
    } finally {
      sourceReadCount = sourceReadSpy.mock.calls.length
      sourceOpenCount = sourceOpenSpy.mock.calls.length
      sourceReadSpy.mockRestore()
      sourceOpenSpy.mockRestore()
    }

    expect([withoutInjection, missingInjection, invalidInjection]).toEqual([
      { ok: false, code: 'SOURCE_UNAVAILABLE' },
      { ok: false, code: 'SOURCE_UNAVAILABLE' },
      { ok: false, code: 'SOURCE_UNAVAILABLE' },
    ])
    expect(harness.resolvePathSpy).toHaveBeenCalledTimes(3)
    expect(harness.constructorCalls).toEqual([])
    expect(harness.sourceConnections).toEqual([])
    expect(sourceReadCount).toBe(0)
    expect(sourceOpenCount).toBe(0)
    expect(fs.readdirSync(outputParent).sort()).toEqual(['sentinel.txt'])
    expect(fs.readFileSync(sentinelPath, 'utf8')).toBe('preserve owned sentinel')
    expect(readOwnedMarker(fallbackPath, fallbackMarkerId)).toEqual({
      schemaVersion: getLatestVersion(),
      jsonData: fallbackMarker,
    })
    expect(harness.shell.openPath).not.toHaveBeenCalled()
    expectNoPathLeak([withoutInjection, missingInjection, invalidInjection], [fallbackPath])
  })

  it('rejects unregistered, forged, child, wrong-page, folder, and pet senders on every snapshot channel', async () => {
    const harness = prepareMainHarness()
    harness.installRegistration()
    const mainWindow = harness.currentWindow()
    const folderWindow = harness.createWindow('folder')
    const petWindow = harness.createWindow('pet')
    const unregistered = { id: nextWebContentsId++, isDestroyed: () => false }
    const forged = { id: mainWindow.webContents.id, isDestroyed: () => false }
    const candidates: Array<{ label: string; sender: FakeWebContents; url: string; parent: object | null }> = [
      { label: 'unregistered', sender: unregistered, url: MAIN_URL, parent: null },
      { label: 'same-id forged', sender: forged, url: MAIN_URL, parent: null },
      { label: 'child frame', sender: mainWindow.webContents, url: MAIN_URL, parent: { id: 'owned-child' } },
      { label: 'wrong URL', sender: mainWindow.webContents, url: PET_URL, parent: null },
      { label: 'folder role', sender: folderWindow.webContents, url: FOLDER_URL, parent: null },
      { label: 'pet role', sender: petWindow.webContents, url: PET_URL, parent: null },
    ]
    for (const candidate of candidates) {
      const preload = harness.makePreload(candidate.sender, candidate.url, candidate.parent)
      const apiByChannel: Record<SnapshotChannel, () => Promise<unknown>> = {
        'database-snapshot-create': preload.api.databaseSnapshotCreate,
        'database-snapshot-inspect': preload.api.databaseSnapshotInspect,
        'database-snapshot-open-last': preload.api.databaseSnapshotOpenLast,
        'database-snapshot-restore': preload.api.databaseSnapshotRestore,
      }
      for (const channel of CHANNELS) {
        await expect(apiByChannel[channel]()).resolves.toEqual({ ok: false, code: 'UNAUTHORIZED' })
      }
      expect(preload.invokeCalls).toEqual(CHANNELS.map((channel) => channel === 'database-snapshot-restore' ? [channel, undefined] : [channel]))
    }

    expect(harness.dialog.showOpenDialog).not.toHaveBeenCalled()
    expect(harness.resolvePathSpy).not.toHaveBeenCalled()
    expect(harness.constructorCalls).toEqual([])
    expect(harness.shell.openPath).not.toHaveBeenCalled()
  })

  it('uses the current Main window after a held native dialog and rejects the replaced sender', async () => {
    const harness = prepareMainHarness()
    harness.installRegistration()
    const oldWindow = harness.currentWindow()
    const newWindow = harness.createWindow('main')
    const oldApi = harness.makePreload(oldWindow.webContents)
    const newApi = harness.makePreload(newWindow.webContents)
    const selectedParent = tmp.mkdir('held-dialog-parent')
    const heldDialog = deferred<DialogSelection>()
    harness.dialog.showOpenDialog.mockReturnValueOnce(heldDialog.promise)

    const oldCreate = oldApi.api.databaseSnapshotCreate()
    try {
      expect(harness.dialog.showOpenDialog).toHaveBeenCalledWith(oldWindow, expect.any(Object))
      harness.setCurrentWindow(newWindow)
      heldDialog.resolve({ canceled: false, filePaths: [selectedParent] })
      await expect(oldCreate).resolves.toEqual({ ok: false, code: 'UNAUTHORIZED' })

      harness.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
      await expect(newApi.api.databaseSnapshotCreate()).resolves.toEqual({ ok: false, code: 'CANCELED' })
      expect(harness.dialog.showOpenDialog).toHaveBeenLastCalledWith(newWindow, expect.any(Object))
      expect(harness.resolvePathSpy).not.toHaveBeenCalled()
      expect(harness.constructorCalls).toEqual([])
      expect(harness.shell.openPath).not.toHaveBeenCalled()
      expect(fs.readdirSync(selectedParent)).toEqual([])
    } finally {
      heldDialog.resolve({ canceled: true, filePaths: [] })
      await oldCreate.catch(() => undefined)
    }
  })
})
