'use strict'

const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const contract = require('../preload-semantic-contract.json')

const root = path.resolve(__dirname, '../..')
const sourceExtensions = /\.(?:[cm]?js|[cm]?ts|jsx|tsx|vue|html)$/
const ignored = /^(?:tests?|__tests__|__fixtures__|node_modules|dist)$/
const relative = file => path.relative(root, file).split(path.sep).join('/')
const absolute = file => path.join(root, file)
const strings = values => [...new Set(values)].sort().join(', ') || '—'
const literal = node => node && ts.isStringLiteralLike(node) ? node.text : undefined
const textName = node => node && (ts.isIdentifier(node) ? node.text : literal(node))
const member = node => node && (ts.isPropertyAccessExpression(node) ? node.name.text
  : ts.isElementAccessExpression(node) ? literal(node.argumentExpression) : undefined)
const access = node => node && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
const fn = node => node && ts.isFunctionLike(node)
const variable = node => node && (ts.isVariableDeclaration(node) || ts.isParameter(node))
const location = node => {
  const source = node.getSourceFile()
  return relative(source.fileName) + ':' + (source.getLineAndCharacterOfPosition(node.getStart()).line + 1)
}

function nodes(node) {
  const all = []
  function collect(child) {
    all.push(child)
    ts.forEachChild(child, collect)
  }
  if (node) collect(node)
  return all
}

function files(folder) {
  return fs.readdirSync(folder, { withFileTypes: true })
    .filter(entry => !ignored.test(entry.name) && !entry.name.startsWith('.') && !/\.(?:spec|test|d)\.[^.]+$/.test(entry.name))
    .flatMap(entry => entry.isDirectory() ? files(path.join(folder, entry.name))
      : entry.isFile() && sourceExtensions.test(entry.name) ? [path.join(folder, entry.name)] : [])
    .sort()
}

function parseUi(file) {
  const original = fs.readFileSync(file, 'utf8')
  if (!/\.(vue|html)$/.test(file)) return ts.createSourceFile(file, original, ts.ScriptTarget.Latest, true)
  // Mask markup without shifting source locations. Inline scripts are the only parsed blocks.
  const masked = original.replace(/[^\r\n]/g, ' ').split('')
  for (const match of original.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    const offset = match.index + match[0].indexOf('>') + 1
    for (let index = 0; index < match[1].length; index++) masked[offset + index] = match[1][index]
  }
  return ts.createSourceFile(file, masked.join(''), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
}

function model() {
  const roots = files(absolute('electron')).filter(file => /\.[cm]?js$/.test(file))
  const program = ts.createProgram(roots, { allowJs: true, noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest })
  const checker = program.getTypeChecker()
  const sources = roots.map(file => program.getSourceFile(file))
  function declaration(node) {
    if (!node || !ts.isIdentifier(node)) return undefined
    const symbol = checker.getSymbolAtLocation(node)
    return symbol?.valueDeclaration ?? symbol?.declarations?.[0]
  }

  function value(node, bindings = new Map(), depth = 0) {
    if (!node || depth > 8) return undefined
    const simple = literal(node)
    if (simple !== undefined) return simple
    const decl = declaration(node)
    if (bindings.has(decl)) return bindings.get(decl)
    if (variable(decl)) return value(decl.initializer, bindings, depth + 1)
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const prefix = value(node.left, bindings, depth + 1)
      const suffix = value(node.right, bindings, depth + 1)
      if (typeof prefix === 'string' && typeof suffix === 'string') return prefix + suffix
    }
    if (ts.isTemplateExpression(node)) {
      let result = node.head.text
      for (const span of node.templateSpans) {
        const part = value(span.expression, bindings, depth + 1)
        if (typeof part !== 'string') return undefined
        result += part + span.literal.text
      }
      return result
    }
  }

  function resolveModule(node) {
    const specifier = literal(node.arguments[0])
    if (!specifier?.startsWith('.')) return undefined
    const candidate = path.resolve(path.dirname(node.getSourceFile().fileName), specifier)
    return [candidate, candidate + '.js', path.join(candidate, 'index.js')]
      .map(file => program.getSourceFile(file)?.fileName).find(Boolean)
  }

  function imported(node, bindings = new Map(), depth = 0) {
    if (!node || depth > 10) return undefined
    if (ts.isCallExpression(node)) {
      if (textName(node.expression) === 'require') {
        const file = resolveModule(node)
        return file ? { file, name: '' } : undefined
      }
      const factory = imported(node.expression, bindings, depth + 1)
      return factory && { ...factory, instance: true }
    }
    if (access(node)) {
      const origin = imported(node.expression, bindings, depth + 1)
      const name = member(node) ?? value(node.argumentExpression, bindings)
      return origin && name && { ...origin, name: [origin.name, name].filter(Boolean).join('.') }
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
      const fallback = imported(node.right, bindings, depth + 1)
      return fallback && { ...fallback, conditional: true }
    }
    const decl = declaration(node)
    if (bindings.has(decl)) return imported(bindings.get(decl), bindings, depth + 1)
    if (variable(decl)) return imported(decl.initializer, bindings, depth + 1)
    if (decl && ts.isBindingElement(decl)) {
      const parent = decl.parent.parent
      const origin = imported(parent.initializer, bindings, depth + 1)
      return origin && { ...origin, name: [origin.name, textName(decl.propertyName ?? decl.name)].filter(Boolean).join('.') }
    }
  }

  function functionOf(node) {
    const decl = declaration(node)
    if (fn(node)) return node
    if (fn(decl)) return decl
    if (variable(decl) && fn(decl.initializer)) return decl.initializer
  }

  function loopVariants(call) {
    for (let parent = call.parent; parent; parent = parent.parent) {
      if (fn(parent)) break
      if (!ts.isForOfStatement(parent) || !ts.isVariableDeclarationList(parent.initializer)) continue
      const pattern = parent.initializer.declarations[0]?.name
      if (!pattern) continue
      const expr = parent.expression
      const entries = ts.isCallExpression(expr) && member(expr.expression) === 'entries'
        && textName(expr.expression.expression) === 'Object'
      const collection = entries ? expr.arguments[0] : expr
      const decl = declaration(collection)
      const table = variable(decl) ? decl.initializer : collection
      if (entries && table && ts.isObjectLiteralExpression(table) && ts.isArrayBindingPattern(pattern)) {
        return table.properties.filter(ts.isPropertyAssignment).map(row => [
          row, new Map([[declaration(pattern.elements[0].name), textName(row.name)]]),
          ts.isArrayLiteralExpression(row.initializer) ? row.initializer.elements.filter(fn) : [],
        ])
      }
      if (table && ts.isArrayLiteralExpression(table)) {
        return table.elements.map(row => {
          if (ts.isIdentifier(pattern)) return [row, new Map([[declaration(pattern), literal(row)]]), []]
          if (!ts.isArrayBindingPattern(pattern) || !ts.isArrayLiteralExpression(row)) return [row, new Map(), []]
          return [row, new Map(pattern.elements.filter(ts.isBindingElement).map((part, index) =>
            [declaration(part.name), literal(row.elements[index])])), row.elements.filter(fn)]
        })
      }
    }
    return []
  }

  return { sources, declaration, value, imported, functionOf, loopVariants, program, checker }
}

function owners(node) {
  const names = []
  for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
    if (ts.isPropertyAssignment(ancestor) || ts.isMethodDeclaration(ancestor)) names.unshift(textName(ancestor.name))
  }
  return names.filter(Boolean).join('.')
}

function preloadCalls(source) {
  return nodes(source).filter(ts.isCallExpression).flatMap(call => {
    if (!access(call.expression) || textName(call.expression.expression) !== 'ipcRenderer') return []
    const method = member(call.expression)
    const channel = literal(call.arguments[0])
    if (!channel || !['invoke', 'on', 'once'].includes(method)) return []
    return [{ kind: method === 'invoke' ? 'invoke' : 'event', channel, api: owners(call) || (ts.isBinaryExpression(call.parent.parent) ? member(call.parent.parent.left) : ''), call }]
  })
}

function registrar(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (fn(parent) && /^register/.test(textName(parent.name) ?? '')) return parent
  }
}

function registry(project) {
  const result = []
  const unresolved = []
  for (const source of project.sources) {
    for (const call of nodes(source).filter(ts.isCallExpression)) {
      const callee = call.expression
      const directGate = textName(callee) === 'secureHandle' && project.imported(callee)?.file.endsWith('ipc-gate.js')
      const directIpc = member(callee) === 'handle' && textName(callee.expression) === 'ipcMain'
      const wrapper = project.functionOf(callee)
      const gatedCall = wrapper && nodes(wrapper.body).find(candidate =>
        ts.isCallExpression(candidate) && textName(candidate.expression) === 'secureHandle' &&
        project.imported(candidate.expression)?.file.endsWith('ipc-gate.js') &&
        wrapper.parameters.some(parameter => parameter === project.declaration(candidate.arguments[1])),
      )
      if (!directGate && !directIpc && !gatedCall) continue
      const channelIndex = directGate ? 1 : gatedCall
        ? wrapper.parameters.indexOf(project.declaration(gatedCall.arguments[1])) : 0
      const callbackIndex = gatedCall ? wrapper.parameters.findIndex(parameter =>
        /^(?:handler|operation|callback)$/.test(textName(parameter.name) ?? ''),
      ) : directGate ? 2 : 1
      const callback = call.arguments[callbackIndex]
      const fallback = gatedCall ? gatedCall.arguments[2] : undefined
      const base = project.value(call.arguments[channelIndex])
      const variants = base ? [[call, new Map(), []]] : project.loopVariants(call)
      if (!base && !variants.length) {
        if (!registrar(call) || !fn(call.arguments[2])) continue
        unresolved.push(location(call))
      }
      for (const [row, bindings, operations] of variants) {
        const channel = base ?? project.value(call.arguments[channelIndex], bindings)
        if (!channel) continue
        result.push({
          channel, call, row,
          wrapper: gatedCall,
          callbacks: [project.functionOf(callback) ?? (callback && !literal(callback) ? callback : undefined), fallback, ...operations].filter(Boolean),
          owner: registrar(call),
        })
      }
    }
  }
  const resolvedWrappers = new Set(result.flatMap(item => item.wrapper ? [location(item.wrapper)] : []))
  return { result, unresolved: unresolved.filter(site => !resolvedWrappers.has(site)) }
}

function dependencyLinks(project, callbacks, bindings) {
  const links = []
  let dynamic = false
  const visited = new Set()
  function inspect(callback, depth) {
    if (visited.has(callback) || depth > 2) return
    visited.add(callback)
    for (const node of nodes(callback)) {
      if (access(node) && ts.isElementAccessExpression(node) && literal(node.argumentExpression) === undefined) dynamic = true
      if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) continue
      const origin = project.imported(node.expression, bindings)
      if (origin && /(?:^|\/)(?:services|database|lan)\//.test(relative(origin.file))) {
        links.push(location(node) + ' -> ' + relative(origin.file) + (origin.name ? '#' + origin.name.replace(/[^\w$.]/g, '') : '') + (origin.conditional ? ' default' : ''))
      }
      const local = project.functionOf(node.expression)
      if (local) inspect(local.body, depth + 1)
    }
  }
  for (const callback of callbacks) {
    const origin = project.imported(callback, bindings)
    if (origin && /(?:^|\/)(?:services|database|lan)\//.test(relative(origin.file))) {
      links.push(location(callback) + ' -> ' + relative(origin.file))
    }
    inspect(callback, 0)
  }
  return { links, dynamic }
}

function uiModel() {
  const filesByName = new Map([...files(absolute('src')), absolute('public/html/video-player.html')]
    .map(file => [relative(file), parseUi(file)]))
  const options = { allowJs: true, allowNonTsExtensions: true, noResolve: true, noLib: true, types: [] }
  const compilerHost = ts.createCompilerHost(options)
  compilerHost.getSourceFile = file => filesByName.get(relative(file))
  const program = ts.createProgram([...filesByName.values()].map(source => source.fileName), options, compilerHost)
  const checker = program.getTypeChecker()
  const petFiles = new Set()
  function visitPet(file) {
    const source = filesByName.get(file)
    if (!source || petFiles.has(file)) return
    petFiles.add(file)
    for (const item of source.statements.filter(ts.isImportDeclaration)) {
      const target = literal(item.moduleSpecifier)
      if (target?.startsWith('.')) {
        const base = path.posix.resolve('/', path.posix.dirname(file), target).slice(1)
        for (const candidate of [base, base + '.ts', base + '.js', base + '.vue']) visitPet(candidate)
      }
    }
  }
  visitPet('src/pet-main.ts')

  function bridge(node, depth = 0) {
    if (!node || depth > 6) return false
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) ||
        ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node)) return bridge(node.expression, depth + 1)
    if (member(node) === 'electronAPI') {
      let receiver = node.expression
      while (ts.isParenthesizedExpression(receiver) || ts.isAsExpression(receiver) ||
          ts.isTypeAssertionExpression(receiver) || ts.isNonNullExpression(receiver)) receiver = receiver.expression
      return ['window', 'globalThis', 'self'].includes(textName(receiver)) &&
        !checker.getSymbolAtLocation(receiver)?.declarations?.length
    }
    if (!ts.isIdentifier(node)) return false
    const symbol = checker.getSymbolAtLocation(node)
    const declaration = symbol?.valueDeclaration ?? symbol?.declarations?.[0]
    return ts.isVariableDeclaration(declaration ?? node) && ts.isVariableDeclarationList(declaration.parent) &&
      Boolean(declaration.parent.flags & ts.NodeFlags.Const) && bridge(declaration.initializer, depth + 1)
  }

  const properties = new Map()
  for (const [file, source] of filesByName) {
    for (const node of nodes(source).filter(access)) {
      const key = member(node)
      if (!key) continue
      const refs = properties.get(key) ?? []
      refs.push({ file, node, pet: petFiles.has(file) })
      properties.set(key, refs)
    }
  }

  return function references(api, scope) {
    const confirmed = []
    const candidates = []
    const names = api.split('.')
    for (const { file, node, pet } of properties.get(names.at(-1)) ?? []) {
      if (scope === 'video' ? file !== 'public/html/video-player.html' : scope === 'pet' ? !pet : !file.startsWith('src/')) continue
      let receiver = node
      let remaining = names.length
      while (remaining > 0 && member(receiver) === names[remaining - 1]) {
        receiver = receiver.expression
        remaining--
      }
      if (remaining) continue
      const isCall = ts.isCallExpression(node.parent) && node.parent.expression === node
      if (bridge(receiver)) confirmed.push(location(node) + (isCall ? ' call' : ' reference'))
      else if (isCall || ts.isVariableDeclaration(node.parent)) candidates.push(location(node))
    }
    return { bridge: confirmed, candidate: candidates }
  }
}
function emitters(project, channels) {
  const emissions = new Map()
  for (const source of project.sources) {
    for (const call of nodes(source).filter(ts.isCallExpression)) {
      const send = member(call.expression) === 'send'
      const channel = project.value(call.arguments[0])
      if (!send || !channels.has(channel)) continue
      const receiver = call.expression.expression
      const owner = registrar(call)
      let callback = call.parent
      while (callback && !fn(callback)) callback = callback.parent
      let classOwner = call.parent
      while (classOwner && !ts.isClassLike(classOwner)) classOwner = classOwner.parent
      const forwarder = receiver.kind === ts.SyntaxKind.ThisKeyword
        && classOwner?.members.find(method => ts.isMethodDeclaration(method) && textName(method.name) === 'send')
      const forwarded = forwarder && nodes(forwarder.body).find(target =>
        ts.isCallExpression(target) && member(target.expression) === 'send' &&
        project.declaration(target.arguments[0]) === forwarder.parameters[0],
      )
      const direct = member(receiver) === 'webContents'
      const list = emissions.get(channel) ?? []
      list.push({
        call, owner, callback,
        sites: [location(call) + (direct ? ' webContents.send' : forwarded ? ' local send wrapper' : ' send receiver unresolved'),
          ...(forwarded ? [location(forwarded) + ' forwarded send'] : [])],
      })
      emissions.set(channel, list)
    }
  }
  return emissions
}
function buildIndex() {
  const project = model()
  const registryIndex = registry(project)
  const startup = project.program.getSourceFile(absolute('electron/main.js'))
  function registrationBindings(owner, call) {
    const bindings = new Map()
    if (!owner || !call) return bindings
    owner.parameters.forEach((parameter, index) => {
      const argument = call.arguments[index]
      if (ts.isIdentifier(parameter.name) && argument) bindings.set(parameter, argument)
      if (ts.isObjectBindingPattern(parameter.name) && argument && ts.isObjectLiteralExpression(argument)) {
        for (const item of parameter.name.elements) {
          if (item.dotDotDotToken) continue
          const key = textName(item.propertyName ?? item.name)
          const property = argument.properties.find(member => textName(member.name) === key)
          if (property && ts.isPropertyAssignment(property)) bindings.set(item, property.initializer)
          if (property && ts.isShorthandPropertyAssignment(property)) {
            const declaration = project.checker.getShorthandAssignmentValueSymbol(property)?.declarations?.[0]
            if (declaration?.initializer) bindings.set(item, declaration.initializer)
          }
        }
      }
    })
    return bindings
  }
  const registrarCalls = project.sources.flatMap(source =>
    nodes(source).filter(ts.isCallExpression)
      .filter(call => call.arguments.some(argument => textName(argument) === 'ipcMain'))
      .map(call => ({ call, origin: project.imported(call.expression), target: project.functionOf(call.expression) })),
  )
  function startupRoutes(owner, visited = new Set()) {
    if (!owner || visited.has(owner) || visited.size >= 4) return []
    const nextVisited = new Set([...visited, owner])
    return registrarCalls.flatMap(({ call, origin, target }) => {
      if (target !== owner && (origin?.file !== owner.getSourceFile().fileName || origin.name !== textName(owner.name))) return []
      if (call.getSourceFile() === startup) return [[call]]
      return startupRoutes(registrar(call), nextVisited).map(route => [call, ...route])
    })
  }
  const uiReferences = uiModel()
  const groups = [
    ['main/folder', 'electron/preload.js', ['electron/window/main-window.js', 'electron/window/folder-window.js', 'electron/utils/resolve-preload-path.js', 'index.html']],
    ['video', 'electron/preload/video-preload.js', ['electron/window/video-window.js']],
    ['pet', 'electron/preload/pet-preload.js', ['electron/window/pet-window.js', 'pet.html']],
  ]
  const channels = new Set(groups.flatMap(([, file]) => preloadCalls(project.program.getSourceFile(absolute(file))).map(row => row.channel)))
  const sends = emitters(project, channels)
  const rows = []
  const windowSources = []
  for (const [scope, file, windowFiles] of groups) {
    const source = project.program.getSourceFile(absolute(file))
    const calls = preloadCalls(source)
    windowSources.push([scope, ...windowFiles.flatMap(windowFile => {
      const owner = project.program.getSourceFile(absolute(windowFile))
      if (!owner && windowFile.endsWith('.html')) {
        const lines = fs.readFileSync(absolute(windowFile), 'utf8').split(/\r?\n/)
        return lines.flatMap((line, index) => /<script\b[^>]+\bsrc=/.test(line) ? [windowFile + ':' + (index + 1)] : [])
      }
      return nodes(owner).filter(node =>
        (ts.isPropertyAssignment(node) && textName(node.name) === 'preload') ||
        (ts.isCallExpression(node) && /^(?:resolvePreloadPath|loadFile|loadURL)$/.test(member(node.expression) ?? textName(node.expression) ?? '')) ||
        (ts.isStringLiteral(node) && /^(?:preload\.js|video-preload\.js|pet-preload\.js)$/.test(node.text)),
      ).map(location)
    })])
    const entries = scope === 'main/folder' ? [
      ...contract.defaultApis.invokes.map(([api, channel]) => ({ kind: 'invoke', api, channel })),
      ...contract.defaultApis.events.map(([api, channel]) => ({ kind: 'event', api, channel })),
    ] : []
    for (const found of calls) {
      if (entries.some(entry => entry.kind === found.kind && entry.api === found.api && entry.channel === found.channel)) continue
      entries.push({ ...found, kind: scope === 'main/folder' ? 'extra-' + found.kind : found.kind })
    }
    for (const entry of entries) {
      const kind = entry.kind.replace(/^extra-/, '')
      const matches = calls.filter(found => found.kind === kind && found.api === entry.api && found.channel === entry.channel)
      const registrations = kind === 'invoke' ? registryIndex.result.filter(item => item.channel === entry.channel) : []
      const uiPoints = uiReferences(entry.kind.startsWith('extra-') ? '' : entry.api, scope)
      const eventSites = kind === 'event' ? sends.get(entry.channel) ?? [] : []
      const main = kind === 'event' ? eventSites.flatMap(item => item.sites) : registrations.flatMap(item =>
        [location(item.call), location(item.row), ...(item.wrapper ? [location(item.wrapper) + ' gate'] : [])])
      const startupPoints = []
      const dependencyResults = [...registrations, ...eventSites].flatMap(item => {
        const routes = startupRoutes(item.owner)
        if (item.call.getSourceFile() === startup) startupPoints.push(location(item.call) + ' inline')
        const inputs = item.callbacks ?? [item.callback].filter(Boolean)
        if (!routes.length) return [dependencyLinks(project, inputs, new Map())]
        return routes.map(route => {
          startupPoints.push(route.map(location).join(' <- '))
          return dependencyLinks(project, inputs, registrationBindings(item.owner, route[0]))
        })
      })
      const callbacks = [...registrations.flatMap(item => item.callbacks), ...eventSites.flatMap(item => item.callback ?? [])]
      const dependencies = {
        links: dependencyResults.flatMap(result => result.links),
        dynamic: dependencyResults.some(result => result.dynamic),
      }
      const gaps = [
        !matches.length && 'preload mismatch',
        !uiPoints.bridge.length && 'direct UI use unverified',
        !main.length && 'main site unverified',
        kind === 'event' && !main.some(site => site.endsWith('webContents.send')) && 'sender unverified',
        kind === 'invoke' && main.length && !startupPoints.length && 'startup path unverified',
        kind === 'invoke' && (!dependencies.links.length || dependencies.dynamic) && 'downstream chain incomplete',
      ].filter(Boolean)
      rows.push({
        scope, kind: entry.kind, api: entry.api || '(preload internal)', channel: entry.channel,
        preload: strings(matches.map(item => location(item.call))), ui: strings(uiPoints.bridge),
        uiCandidates: strings(uiPoints.candidate), main: strings(main), callback: strings(callbacks.map(location)),
        startup: strings(startupPoints), dependencies: strings(dependencies.links), gaps: strings(gaps),
      })
    }
  }
  return { rows, windowSources, unresolved: registryIndex.unresolved }
}

function render(index) {
  const header = ['scope', 'kind', 'api', 'channel', 'preload', 'ui', 'uiCandidates', 'main', 'callback', 'startup', 'dependencies', 'gaps']
  return [header.join('\t'), ...index.rows.map(row => header.map(key => row[key]).join('\t'))].join('\n') + '\n'
}

module.exports = { buildIndex, render }
if (require.main === module) {
  try {
    const index = buildIndex()
    if (process.argv[2] === '--windows') {
      for (const [scope, ...locations] of index.windowSources) process.stdout.write(scope + '\t' + strings(locations) + '\n')
    } else if (process.argv[2] === '--unresolved') {
      process.stdout.write(strings(index.unresolved) + '\n')
    } else {
      process.stdout.write(render(index))
    }
  } catch {
    process.stderr.write('S00 channel index could not read or parse the expected source tree.\n')
    process.exitCode = 1
  }
}
