import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse as parseSfc } from '@vue/compiler-sfc'
import * as ts from 'typescript'
import { describe, expect, it } from 'vitest'

const appRoot = process.cwd()
const projectRoot = resolve(appRoot, '..')
const readAppFile = (path: string): string => readFileSync(resolve(appRoot, path), 'utf8')
const readProjectFile = (path: string): string => readFileSync(resolve(projectRoot, path), 'utf8')
const readAppJson = (path: string): any => JSON.parse(readAppFile(path))

function propertyName(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text
  return undefined
}

function propertyValue(object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  const property = object.properties.find(candidate =>
    ts.isPropertyAssignment(candidate) && propertyName(candidate.name) === name,
  )
  return property && ts.isPropertyAssignment(property) ? property.initializer : undefined
}

function requireObject(expression: ts.Expression | undefined, description: string): ts.ObjectLiteralExpression {
  if (!expression || !ts.isObjectLiteralExpression(expression)) {
    throw new Error(`Expected ${description} to be an object literal`)
  }
  return expression
}

function parseSource(path: string, source: string, kind: ts.ScriptKind): ts.SourceFile {
  const absolutePath = resolve(path)
  const programPath = kind === ts.ScriptKind.TS && /\.vue$/i.test(absolutePath)
    ? absolutePath.replace(/\.vue$/i, '.ts')
    : absolutePath
  const matchesProgramPath = (candidate: string): boolean => {
    const resolvedCandidate = resolve(candidate)
    return ts.sys.useCaseSensitiveFileNames
      ? resolvedCandidate === programPath
      : resolvedCandidate.toLowerCase() === programPath.toLowerCase()
  }
  const options: ts.CompilerOptions = {
    allowJs: kind === ts.ScriptKind.JS,
    module: ts.ModuleKind.ESNext,
    noLib: true,
    noResolve: true,
    target: ts.ScriptTarget.Latest,
  }
  const host = ts.createCompilerHost(options)
  host.fileExists = matchesProgramPath
  host.readFile = candidate => matchesProgramPath(candidate) ? source : undefined
  host.getSourceFile = (candidate, languageVersion) => {
    if (!matchesProgramPath(candidate)) return undefined
    return ts.createSourceFile(candidate, source, languageVersion, true, kind)
  }

  const program = ts.createProgram([programPath], options, host)
  const parsed = program.getSourceFile(programPath)
  if (!parsed) throw new Error(`TypeScript did not load ${programPath}`)

  const diagnostics = program.getSyntacticDiagnostics(parsed)
  if (diagnostics.length > 0) {
    throw new Error(`${path} has a syntax diagnostic: ${ts.flattenDiagnosticMessageText(diagnostics[0].messageText, '\n')}`)
  }
  return parsed
}

function containsCall(source: ts.Node, predicate: (call: ts.CallExpression) => boolean): boolean {
  let found = false
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && predicate(node)) found = true
    if (!found) ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

const manifest = readAppJson('package.json')
const lock = readAppJson('package-lock.json')
const retiredHelpPaths = [
  'vite.config.help.js',
  'help-index.html',
  'src/help-standalone.ts',
  'scripts/post-build-help.js',
]

describe('project file cleanup build contract', () => {
  it('keeps package and lock root declarations aligned after removing unused direct dependencies', () => {
    const lockRoot = lock.packages['']

    expect(lockRoot.dependencies).toEqual(manifest.dependencies)
    expect(lockRoot.devDependencies).toEqual(manifest.devDependencies)
    expect(manifest.scripts).not.toHaveProperty('build-help')

    for (const dependency of ['prismjs', 'prism-themes']) {
      expect(manifest.dependencies).not.toHaveProperty(dependency)
    }
    for (const dependency of ['concurrently', 'cross-env', 'wait-on']) {
      expect(manifest.devDependencies).not.toHaveProperty(dependency)
    }
  })

  it('keeps retired standalone help sources out of the current source distribution and builds', () => {
    const archiveRoot = resolve(
      projectRoot,
      'deepseek-tasks/archive/project-file-optimization-20261002/retired-runtime/green-resources-manager',
    )

    for (const relativePath of retiredHelpPaths) {
      expect(existsSync(resolve(appRoot, relativePath)), `${relativePath} should leave the runtime source tree`).toBe(false)
      expect(existsSync(resolve(archiveRoot, relativePath)), `${relativePath} should leave the current source archive`).toBe(false)
    }
    // Recovery copies live outside this source distribution; its historical record remains.
    const archiveReadme = resolve(projectRoot, 'deepseek-tasks/archive/project-file-optimization-20261002/README.md')
    const exportedArchiveReadme = process.env.GRM_QA_ARCHIVE_README
    const retainedArchiveReadme = existsSync(archiveReadme) ? archiveReadme : exportedArchiveReadme ?? archiveReadme
    expect(readFileSync(retainedArchiveReadme, 'utf8').trim().length).toBeGreaterThan(0)
    expect(readProjectFile('README.md')).not.toContain('./help-site/index.html')
    expect(readProjectFile('README_EN.md')).not.toContain('./help-site/index.html')
    expect(readProjectFile('README.md')).toContain('(green-resources-manager/docs/user-guide.md)')
    expect(readProjectFile('README_EN.md')).toContain('(green-resources-manager/docs/user-guide.md)')
  })

  it('removes only stale package payload entries and preserves active app identity and assets', () => {
    const build = manifest.build
    const files = build.files as string[]

    expect(manifest.main).toBe('electron/bootstrap.js')
    expect(manifest.name).toBe('myhub')
    expect(lock.name).toBe(manifest.name)
    expect(lock.packages[''].name).toBe(manifest.name)
    expect(manifest.version).toBe('0.1.0')
    expect(manifest.author).toEqual({ name: 'myhub' })
    expect(build.appId).toBe('io.github.sukeyase.myhub')
    expect(build.nsis.guid).toBeUndefined()
    expect(build.productName).toBe('myhub')
    expect(build.copyright).toBe('Copyright (c) 2026 sukeyase')
    expect(build.extraFiles).not.toContainEqual({ from: '../LICENSE.upstream.txt', to: 'LICENSE.upstream.txt' })
    expect(build.extraFiles).toEqual(expect.arrayContaining([
      { from: '../LICENSE', to: 'LICENSE.application.txt' },
      { from: '../NOTICE.md', to: 'NOTICE.md' },
      expect.objectContaining({ from: 'src/third-party', to: 'third-party' }),
    ]))
    expect(files).not.toContain('public/imgs/**/*')
    expect(files).not.toContain('public/pdf.worker.min.mjs')
    expect(files).toEqual(expect.arrayContaining([
      'dist/**/*',
      'electron/**/*',
      'public/app-icon.ico',
      'public/app-icon.png',
      'public/app-mark-generic.svg',
      'public/cover-placeholder.svg',
      'public/pet-placeholder.svg',
      'public/html/**/*',
      'node_modules/**/*',
    ]))

    const funUi = readAppFile('src/fun-ui/index.ts')
    expect(existsSync(resolve(appRoot, 'public/imgs/名片 - 正面.png'))).toBe(false)
    expect(existsSync(resolve(appRoot, 'public/imgs/名片 - 背面.png'))).toBe(false)
    expect(funUi).not.toContain("import FunBusinessCard from './data-display/BusinessCard/FunBusinessCard.vue'")
    expect(funUi).not.toContain("app.component('fun-business-card', FunBusinessCard)")

    expect(build.asarUnpack).toContain('node_modules/7zip-bin/**/*')
    expect(build.asarUnpack).toContain('node_modules/better-sqlite3-multiple-ciphers/prebuilds/*.node')
    expect(build.win.icon).toBe('public/app-icon.ico')
    expect(build.mac.icon).toBe('public/app-icon.png')

    const configsExtraFile = build.extraFiles.find((entry: { from: string }) => entry.from === 'configs')
    expect(configsExtraFile).toBeDefined()
    if (!configsExtraFile) throw new Error('The configs extraFiles entry is missing')
    expect(configsExtraFile.filter).toEqual(expect.arrayContaining(['!**/*.backup', '!**/*.backup.*']))
  })

  it('parses the live Vite config and keeps the application entries and remaining vendor chunks', () => {
    const vitePath = resolve(appRoot, 'vite.config.js')
    const viteSource = readAppFile('vite.config.js')
    const viteAst = parseSource(vitePath, viteSource, ts.ScriptKind.JS)
    const exported = viteAst.statements.find(ts.isExportAssignment)

    if (!exported || !ts.isCallExpression(exported.expression)) throw new Error('Vite config must export defineConfig(...)')

    const config = requireObject(exported.expression.arguments[0], 'Vite config')
    const build = requireObject(propertyValue(config, 'build'), 'Vite build config')
    const rollup = requireObject(propertyValue(build, 'rollupOptions'), 'Rollup options')
    const input = requireObject(propertyValue(rollup, 'input'), 'Rollup inputs')
    const output = requireObject(propertyValue(rollup, 'output'), 'Rollup output')
    const chunks = requireObject(propertyValue(output, 'manualChunks'), 'manual chunks')
    const publicDir = propertyValue(config, 'publicDir')
    const outDir = propertyValue(build, 'outDir')

    expect(publicDir && ts.isStringLiteral(publicDir) ? publicDir.text : undefined).toBe('public')
    expect(outDir && ts.isStringLiteral(outDir) ? outDir.text : undefined).toBe('dist')
    expect(input.properties.map(item => ts.isPropertyAssignment(item) ? propertyName(item.name) : undefined).sort()).toEqual([
      'main',
      'pet',
      'video-player',
    ])
    expect(chunks.properties.map(item => ts.isPropertyAssignment(item) ? propertyName(item.name) : undefined).sort()).toEqual([
      'epub-vendor',
      'pdf-vendor',
      'ui-vendor',
      'vue-vendor',
    ])
  })

  it('keeps the Vue renderer, guarded Electron bootstrap, main readiness, and installed core dependencies', () => {
    const rendererPath = resolve(appRoot, 'src/main.ts')
    const renderer = parseSource(rendererPath, readAppFile('src/main.ts'), ts.ScriptKind.TS)
    const rendererImports = renderer.statements
      .filter(ts.isImportDeclaration)
      .map(statement => ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : '')

    const ordinaryModules = ['./App.vue', './router']
    expect(rendererImports.filter(specifier => ordinaryModules.includes(specifier))).toEqual([])
    const init = renderer.statements.find(statement =>
      ts.isFunctionDeclaration(statement) && statement.name?.text === 'initApp',
    )
    if (!init || !ts.isFunctionDeclaration(init) || !init.body) throw new Error('Renderer initialization is missing')
    const steps = [...init.body.statements]
    const gate = steps.find(statement =>
      ts.isIfStatement(statement) &&
      statement.expression.getText(renderer) === "reviewState !== 'completed' && reviewState !== 'skipped'",
    )
    if (!gate || !ts.isIfStatement(gate) || !ts.isBlock(gate.thenStatement)) {
      throw new Error('Renderer must check the completed or skipped review state')
    }
    const gateIndex = steps.indexOf(gate)
    const reviewSteps = gate.thenStatement.statements
    expect(reviewSteps[reviewSteps.length - 1]?.kind).toBe(ts.SyntaxKind.ReturnStatement)
    const reviewState = steps.slice(0, gateIndex).filter(ts.isVariableStatement)
      .flatMap(statement => [...statement.declarationList.declarations])
      .find(declaration => ts.isIdentifier(declaration.name) && declaration.name.text === 'reviewState')
    const reviewLookup = reviewState?.initializer
    if (!reviewLookup || !ts.isAwaitExpression(reviewLookup) || !ts.isCallExpression(reviewLookup.expression)) {
      throw new Error('Renderer must await the library review state before the admission check')
    }
    expect(reviewLookup.expression.expression.getText(renderer)).toBe('readLibraryReview')

    const isImportOf = (call: ts.CallExpression, specifier: string) =>
      call.expression.kind === ts.SyntaxKind.ImportKeyword &&
      call.arguments.length === 1 && ts.isStringLiteral(call.arguments[0]) && call.arguments[0].text === specifier
    for (const specifier of ordinaryModules) {
      const isModuleImport = (call: ts.CallExpression) => isImportOf(call, specifier)
      expect(renderer.statements.some(statement => statement !== init && containsCall(statement, isModuleImport))).toBe(false)
      expect(steps.slice(0, gateIndex + 1).some(statement => containsCall(statement, isModuleImport))).toBe(false)
      expect(steps.slice(gateIndex + 1).some(statement => containsCall(statement, isModuleImport))).toBe(true)
    }
    const ordinaryStartup = (predicate: (call: ts.CallExpression) => boolean) =>
      steps.slice(gateIndex + 1).some(statement => containsCall(statement, predicate))
    expect(ordinaryStartup(call =>
      ts.isIdentifier(call.expression) && call.expression.text === 'createApp' &&
      call.arguments[0] && ts.isIdentifier(call.arguments[0]) && call.arguments[0].text === 'App',
    )).toBe(true)
    expect(ordinaryStartup(call =>
      ts.isIdentifier(call.expression) && call.expression.text === 'createAppRouter',
    )).toBe(true)
    expect(ordinaryStartup(call =>
      ts.isPropertyAccessExpression(call.expression) && call.expression.getText(renderer) === 'app.use' &&
      call.arguments[0]?.getText(renderer) === 'router',
    )).toBe(true)
    expect(ordinaryStartup(call =>
      ts.isPropertyAccessExpression(call.expression) && call.expression.getText(renderer) === 'app.mount' &&
      call.arguments[0] && ts.isStringLiteral(call.arguments[0]) && call.arguments[0].text === '#app',
    )).toBe(true)

    const bootstrapPath = resolve(appRoot, manifest.main)
    const bootstrapSource = readAppFile(manifest.main)
    const bootstrapAst = parseSource(bootstrapPath, bootstrapSource, ts.ScriptKind.JS)
    expect(containsCall(bootstrapAst, call =>
      ts.isIdentifier(call.expression) && call.expression.text === 'parseDatabaseRestoreLaunchRequest' &&
      call.arguments[0] && ts.isPropertyAccessExpression(call.arguments[0]) &&
      ts.isIdentifier(call.arguments[0].expression) && call.arguments[0].expression.text === 'process' &&
      call.arguments[0].name.text === 'argv',
    )).toBe(true)

    const invalidBranch = bootstrapAst.statements.find(ts.isIfStatement)
    if (!invalidBranch || !invalidBranch.elseStatement || !ts.isIfStatement(invalidBranch.elseStatement)) {
      throw new Error('Electron bootstrap must reject invalid requests before profile admission')
    }
    const ownedBranch = invalidBranch.elseStatement
    if (!ownedBranch.elseStatement || !ts.isIfStatement(ownedBranch.elseStatement)) {
      throw new Error('Electron bootstrap must separate owned admission from Windows startup')
    }
    const windowsBranch = ownedBranch.elseStatement
    if (!windowsBranch.elseStatement || !ts.isIfStatement(windowsBranch.elseStatement)) {
      throw new Error('Electron bootstrap must delegate Windows startup before ordinary startup')
    }
    const normalBranch = windowsBranch.elseStatement
    const unsupportedBranch = normalBranch.elseStatement
    if (!unsupportedBranch) throw new Error('Electron bootstrap must reject unadmitted restore requests')

    const comparesRequestField = (expression: ts.Expression, field: string, expected: string | boolean, operator: ts.SyntaxKind): boolean => {
      if (
        !ts.isBinaryExpression(expression) || expression.operatorToken.kind !== operator ||
        !ts.isPropertyAccessExpression(expression.left) ||
        !ts.isIdentifier(expression.left.expression) ||
        expression.left.expression.text !== 'launchRequest' || expression.left.name.text !== field
      ) return false
      if (typeof expected === 'boolean') return expression.right.kind === (expected ? ts.SyntaxKind.TrueKeyword : ts.SyntaxKind.FalseKeyword)
      return ts.isStringLiteral(expression.right) && expression.right.text === expected
    }
    const hasCallIn = (node: ts.Node, predicate: (call: ts.CallExpression) => boolean): boolean => {
      let found = false
      const visit = (candidate: ts.Node): void => {
        if (ts.isCallExpression(candidate) && predicate(candidate)) found = true
        if (!found) ts.forEachChild(candidate, visit)
      }
      visit(node)
      return found
    }
    const isMainRequire = (call: ts.CallExpression): boolean => {
      const argument = call.arguments[0]
      return ts.isIdentifier(call.expression) && call.expression.text === 'require' &&
        argument !== undefined && ts.isStringLiteral(argument) && argument.text === './main'
    }
    const appExitWithCode = (code: number) => (call: ts.CallExpression): boolean => {
      const argument = call.arguments[0]
      if (!ts.isPropertyAccessExpression(call.expression) || call.expression.name.text !== 'exit' ||
        !argument || !ts.isNumericLiteral(argument) || argument.text !== String(code)) return false
      const receiver = call.expression.expression
      if (ts.isIdentifier(receiver)) return receiver.text === 'app'
      return ts.isPropertyAccessExpression(receiver) && receiver.name.text === 'app' &&
        ts.isCallExpression(receiver.expression) && ts.isIdentifier(receiver.expression.expression) &&
        receiver.expression.expression.text === 'require' && receiver.expression.arguments.length === 1 &&
        ts.isStringLiteral(receiver.expression.arguments[0]) && receiver.expression.arguments[0].text === 'electron'
    }
    const ownedCall = (call: ts.CallExpression, method: string): boolean =>
      ts.isPropertyAccessExpression(call.expression) && ts.isIdentifier(call.expression.expression) &&
      call.expression.expression.text === 'ownedStartup' && call.expression.name.text === method
    const comparesIdentifier = (expression: ts.Expression, identifier: string, expected: string, operator: ts.SyntaxKind): boolean =>
      ts.isBinaryExpression(expression) && expression.operatorToken.kind === operator &&
      ts.isIdentifier(expression.left) && expression.left.text === identifier &&
      ts.isStringLiteral(expression.right) && expression.right.text === expected
    const isWindowsEntryRequire = (call: ts.CallExpression): boolean =>
      ts.isIdentifier(call.expression) && call.expression.text === 'require' &&
      call.arguments.length === 1 && ts.isStringLiteral(call.arguments[0]) &&
      call.arguments[0].text === './services/database-restore-windows-entry'

    expect(comparesRequestField(invalidBranch.expression, 'ok', true, ts.SyntaxKind.ExclamationEqualsEqualsToken)).toBe(true)
    expect(hasCallIn(invalidBranch.thenStatement, appExitWithCode(64))).toBe(true)
    expect(hasCallIn(invalidBranch.thenStatement, isMainRequire)).toBe(false)
    if (!ts.isBinaryExpression(ownedBranch.expression) ||
      ownedBranch.expression.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) {
      throw new Error('Linux owned admission must require both platform and owned-profile selection')
    }
    expect(comparesIdentifier(ownedBranch.expression.left, 'platform', 'linux', ts.SyntaxKind.EqualsEqualsEqualsToken)).toBe(true)
    expect(ts.isCallExpression(ownedBranch.expression.right) && ownedCall(ownedBranch.expression.right, 'isOwnedProfileSelected')).toBe(true)
    expect(comparesIdentifier(windowsBranch.expression, 'platform', 'win32', ts.SyntaxKind.EqualsEqualsEqualsToken)).toBe(true)
    expect(comparesRequestField(normalBranch.expression, 'mode', 'normal', ts.SyntaxKind.EqualsEqualsEqualsToken)).toBe(true)
    expect(hasCallIn(normalBranch.thenStatement, isMainRequire)).toBe(true)
    expect(hasCallIn(unsupportedBranch, appExitWithCode(78))).toBe(true)
    expect(hasCallIn(unsupportedBranch, isMainRequire)).toBe(false)

    const windowsEntryRequires: ts.CallExpression[] = []
    const collectWindowsEntryRequires = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && isWindowsEntryRequire(node)) windowsEntryRequires.push(node)
      ts.forEachChild(node, collectWindowsEntryRequires)
    }
    collectWindowsEntryRequires(bootstrapAst)
    expect(windowsEntryRequires).toHaveLength(1)
    expect(hasCallIn(windowsBranch.thenStatement, isWindowsEntryRequire)).toBe(true)

    const windowsStartCalls: ts.CallExpression[] = []
    const collectWindowsStartCalls = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'windowsRestoreEntry' &&
        node.expression.name.text === 'startWindowsProfile') windowsStartCalls.push(node)
      ts.forEachChild(node, collectWindowsStartCalls)
    }
    collectWindowsStartCalls(windowsBranch.thenStatement)
    expect(windowsStartCalls).toHaveLength(1)
    const windowsStart = windowsStartCalls[0]
    if (!windowsStart) throw new Error('Windows entry startup call is missing')
    expect(windowsStart.arguments).toHaveLength(3)
    expect(windowsStart.arguments.slice(0, 2).map(argument => argument.getText(bootstrapAst))).toEqual(['app', 'launchRequest'])
    const windowsOptions = windowsStart.arguments[2]
    if (!windowsOptions || !ts.isObjectLiteralExpression(windowsOptions)) {
      throw new Error('Windows startup must receive the entry options object')
    }
    expect(windowsOptions.properties.filter(property =>
      ts.isPropertyAssignment(property) && propertyName(property.name) === 'loadMain',
    )).toHaveLength(1)
    const loadMain = propertyValue(windowsOptions, 'loadMain')
    if (!loadMain || !ts.isArrowFunction(loadMain) || loadMain.parameters.length !== 0 ||
      !ts.isCallExpression(loadMain.body) || !isMainRequire(loadMain.body)) {
      throw new Error('Windows main loading must be delegated through the entry loadMain callback')
    }

    if (!ts.isBlock(ownedBranch.thenStatement)) throw new Error('Owned startup must use a guarded block')
    const ownedCalls: ts.CallExpression[] = []
    const collectCalls = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) ownedCalls.push(node)
      ts.forEachChild(node, collectCalls)
    }
    collectCalls(ownedBranch.thenStatement)
    const admission = ownedCalls.find(call => ownedCall(call, 'startOwnedProfile'))
    if (!admission) throw new Error('Owned startup must explicitly request admission')
    expect(admission.arguments.map(argument => argument.getText(bootstrapAst))).toEqual(['app', 'launchRequest'])
    const admissionThen = admission.parent.parent
    if (!ts.isCallExpression(admissionThen) || !ts.isPropertyAccessExpression(admissionThen.expression) ||
      admissionThen.expression.name.text !== 'then' || admissionThen.expression.expression !== admission) {
      throw new Error('Owned main load must await the admission promise')
    }
    const admittedCallback = admissionThen.arguments[0]
    if (!admittedCallback || !ts.isArrowFunction(admittedCallback) || !ts.isBlock(admittedCallback.body)) {
      throw new Error('Admission must have an explicit guarded completion callback')
    }
    expect(admittedCallback.parameters.map(parameter => parameter.name.getText(bootstrapAst))).toEqual(['admitted'])
    expect(admittedCallback.body.statements).toHaveLength(1)
    const admittedGuard = admittedCallback.body.statements[0]
    if (!ts.isIfStatement(admittedGuard)) throw new Error('Main requires a positive admitted guard')
    expect(admittedGuard.expression.getText(bootstrapAst)).toBe('admitted')
    expect(admittedGuard.elseStatement).toBeUndefined()
    expect(hasCallIn(admittedGuard.thenStatement, isMainRequire)).toBe(true)

    const gpuCall = ownedCalls.find(call => ts.isPropertyAccessExpression(call.expression) &&
      call.expression.name.text === 'configureEarlyStartup')
    if (!gpuCall) throw new Error('GPU setup must run before owned admission')
    expect(gpuCall.expression.getText(bootstrapAst)).toBe("require('./services/electron-early-startup').configureEarlyStartup")
    expect(gpuCall.arguments.map(argument => argument.getText(bootstrapAst))).toEqual(['app'])
    expect(gpuCall.getStart(bootstrapAst)).toBeLessThan(admission.getStart(bootstrapAst))
    expect(ts.isExpressionStatement(gpuCall.parent) && gpuCall.parent.parent === ownedBranch.thenStatement).toBe(true)

    const mainRequireCalls: ts.CallExpression[] = []
    const collectMainRequires = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && isMainRequire(node)) mainRequireCalls.push(node)
      ts.forEachChild(node, collectMainRequires)
    }
    collectMainRequires(bootstrapAst)
    expect(mainRequireCalls).toHaveLength(3)
    expect(mainRequireCalls.every(call =>
      (call.getStart(bootstrapAst) >= admittedGuard.thenStatement.getStart(bootstrapAst) && call.end <= admittedGuard.thenStatement.end) ||
      (call.getStart(bootstrapAst) >= windowsBranch.thenStatement.getStart(bootstrapAst) && call.end <= windowsBranch.thenStatement.end) ||
      (call.getStart(bootstrapAst) >= normalBranch.thenStatement.getStart(bootstrapAst) && call.end <= normalBranch.thenStatement.end),
    )).toBe(true)
    expect(mainRequireCalls).toContain(loadMain.body)

    const electronPath = resolve(appRoot, 'electron/main.js')
    const electronSource = readAppFile('electron/main.js')
    const electronAst = parseSource(electronPath, electronSource, ts.ScriptKind.JS)
    expect(containsCall(electronAst, call =>
      ts.isIdentifier(call.expression) && call.expression.text === 'require' &&
      call.arguments[0] && ts.isStringLiteral(call.arguments[0]) && call.arguments[0].text === 'electron',
    )).toBe(true)
    expect(containsCall(electronAst, call =>
      ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === 'whenReady' &&
      ts.isIdentifier(call.expression.expression) && call.expression.expression.text === 'app',
    )).toBe(true)

    expect(manifest.dependencies).toEqual(expect.objectContaining({
      'better-sqlite3': expect.any(String),
      'better-sqlite3-multiple-ciphers': expect.any(String),
      epubjs: expect.any(String),
      'pdfjs-dist': expect.any(String),
      vue: expect.any(String),
    }))
    expect(manifest.devDependencies).toEqual(expect.objectContaining({ electron: expect.any(String) }))
  })

  it('keeps PdfReader on the worker shipped by the matching pdfjs-dist package', () => {
    const pdfReaderPath = resolve(appRoot, 'src/components/PdfReader.vue')
    const pdfReader = parseSfc(readAppFile('src/components/PdfReader.vue'), { filename: pdfReaderPath })

    expect(pdfReader.errors).toEqual([])
    expect(pdfReader.descriptor.script?.lang).toBe('ts')
    const script = pdfReader.descriptor.script?.content ?? ''
    const scriptAst = parseSource(pdfReaderPath, script, ts.ScriptKind.TS)
    const workerImport = scriptAst.statements.find(statement =>
      ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === 'pdfjs-dist/build/pdf.worker.min.mjs?url',
    )

    let configuresImportedWorker = false
    const visit = (node: ts.Node): void => {
      if (
        ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        node.left.getText(scriptAst) === 'pdfjsLib.GlobalWorkerOptions.workerSrc' &&
        node.right.getText(scriptAst) === 'pdfWorkerUrl'
      ) configuresImportedWorker = true
      if (!configuresImportedWorker) ts.forEachChild(node, visit)
    }
    visit(scriptAst)

    expect(workerImport).toBeDefined()
    expect(configuresImportedWorker).toBe(true)
  })
})
