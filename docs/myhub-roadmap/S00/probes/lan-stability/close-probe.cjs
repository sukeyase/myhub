'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')
const { parseTests } = require('./phases.cjs')
const { preflight } = require('./run.cjs')

const activeKey = '__myhubS00CloseObservation'
const knownStages = new Set([234, 235, 250, 251, 252, 253, 254, 255, 256, 257, 259,
  260, 261, 262, 263, 264, 265, 266, 267, 268, 270, 271])
const newlineFor = source => source.includes('\r\n') ? '\r\n' : '\n'

function anchor(source, text, start = 0, end = source.length) {
  const position = source.indexOf(text, start)
  const next = source.indexOf(text, position + 1)
  if (position < start || position + text.length > end || (next >= 0 && next < end)) {
    throw new Error('Unexpected source anchor')
  }
  return position
}

function insertions(source) {
  const edits = []
  return {
    add(offset, text) { edits.push({ offset, text }) },
    finish() {
      let cursor = 0
      let generated = ''
      const spans = []
      for (const edit of edits.sort((left, right) => left.offset - right.offset)) {
        generated += source.slice(cursor, edit.offset)
        spans.push({ offset: generated.length, text: edit.text })
        generated += edit.text
        cursor = edit.offset
      }
      return { generated: generated + source.slice(cursor), spans }
    },
  }
}

function reverse({ generated, spans }) {
  let restored = generated
  for (const { offset, text } of [...spans].reverse()) {
    if (restored.slice(offset, offset + text.length) !== text) throw new Error('Inserted span changed')
    restored = restored.slice(0, offset) + restored.slice(offset + text.length)
  }
  return restored
}

function helpers(nl, typed) {
  return [
    typed ? 'import { appendFileSync as __s00CloseAppend } from "node:fs"'
      : 'const { appendFileSync: __s00CloseAppend } = require("node:fs")',
    'function __s00CloseActive() { return Reflect.get(globalThis, "' + activeKey + '") === true }',
    'function __s00CloseStage(id' + (typed ? ': number' : '') + ') {',
    '  try { __s00CloseAppend(process.env.MYHUB_LAN_CLOSE_OUTPUT' + (typed ? '!' : '') + ', String(id) + "\\n") } catch {}',
    '}',
  ].join(nl)
}

function mark(id, indent, nl) {
  return indent + 'if (__s00CloseActive()) __s00CloseStage(' + id + ')' + nl
}

function instrumentTest(ts, source, useServerCopy) {
  const parsed = parseTests(ts, source)
  const nl = newlineFor(source)
  const edits = insertions(source)
  const lastImport = parsed.source.statements.filter(ts.isImportDeclaration).at(-1)
  if (!lastImport || source.includes(activeKey)) throw new Error('Unexpected frozen imports')
  edits.add(lastImport.end, nl + helpers(nl, true))

  if (useServerCopy) {
    const specifier = "'../../electron/lan/lan-server'"
    const argument = anchor(source, 'nodeRequire(' + specifier + ')') + 'nodeRequire('.length
    // Redirect only the temporary test copy; removing this insertion restores the original import.
    edits.add(argument, 'process.env.MYHUB_LAN_CLOSE_SERVER ?? ')
  }

  const apiStart = anchor(source, 'function api(')
  const apiEnd = parsed.tests[0].body.getStart(parsed.source)
  const instrument = (id, text, indent) => {
    edits.add(anchor(source, indent + text, apiStart, apiEnd), mark(id, indent, nl))
  }
  instrument(250, 'const outgoing = request(', '    ')
  instrument(251, "outgoing.on('error', reject)", '    ')
  instrument(252, 'outgoing.end(json)', '    ')
  edits.add(anchor(source, '    outgoing.end(json)', apiStart, apiEnd) + '    outgoing.end(json)'.length,
    nl + mark(253, '    ', '').trimEnd())
  instrument(254, 'const chunks: Buffer[] = []', '      ')
  instrument(255, 'const bytes = Buffer.concat(chunks)', '        ')
  instrument(256, 'incoming.socket?.destroy()', '        ')
  const resolve = anchor(source, '        resolve(result)', apiStart, apiEnd)
  edits.add(resolve, mark(257, '        ', nl))
  edits.add(resolve + '        resolve(result)'.length, nl + mark(259, '        ', '').trimEnd())

  const closeCase = parsed.tests[20].body
  const start = closeCase.getStart(parsed.source)
  const before = anchor(source, '    const closed = await api(', start, closeCase.end)
  const after = anchor(source, '    expect(closed.body).toEqual({ ok: true })', before, closeCase.end)
  const stop = anchor(source, '    await host.stop()', after, closeCase.end)
  const clear = '    Reflect.deleteProperty(globalThis, "' + activeKey + '")' + nl
  edits.add(before, '    Reflect.set(globalThis, "' + activeKey + '", true)' + nl + mark(234, '    ', nl))
  edits.add(after, mark(235, '    ', nl) + clear)
  edits.add(stop, clear)

  const result = edits.finish()
  parseTests(ts, result.generated)
  return result
}

function instrumentServer(source) {
  const nl = newlineFor(source)
  const edits = insertions(source)
  const importLine = "const https = require('node:https')"
  if (source.includes(activeKey)) throw new Error('Unexpected server imports')
  edits.add(anchor(source, importLine) + importLine.length, nl + helpers(nl, false))
  const handleStart = anchor(source, '  async function handle(state, request, response) {')
  const playbackStart = anchor(source, '    if (playbackResourceId) {')
  const playbackEnd = anchor(source, '    if (collectionsRoute) {', playbackStart)
  const sendStart = anchor(source, 'function sendBody(')
  const sendEnd = anchor(source, 'function send(response, status, data) {', sendStart)
  const closeStart = anchor(source, "      if (data.action === 'close') {", playbackStart, playbackEnd)
  const closeService = '        const closed = playbackService.close({ lease: data.lease }, token)'
  const bodyReader = '      const body = await readJsonBody(request)'
  const endResponse = '  response.end(body)'
  function before(id, text, indent, start, end) {
    edits.add(anchor(source, indent + text, start, end), mark(id, indent, nl))
  }
  function after(id, line, indent, start, end) {
    edits.add(anchor(source, line, start, end) + line.length, nl + mark(id, indent, '').trimEnd())
  }

  before(260, 'void handle(state, request, response).catch(() => {', '        ')
  before(261, 'const address = request.socket.remoteAddress', '    ', handleStart, playbackStart)
  before(262, 'const body = await readJsonBody(request)', '      ', playbackStart, closeStart)
  after(263, bodyReader, '      ', playbackStart, closeStart)
  before(264, "if (!hasExactJsonKeys(data, ['action', 'lease']))", '        ', closeStart, playbackEnd)
  before(265, 'const closed = playbackService.close(', '        ', closeStart, playbackEnd)
  after(266, closeService, '        ', closeStart, playbackEnd)
  before(267, 'return send(response, 200, { ok: true })', '        ', closeStart, playbackEnd)
  before(268, 'response.writeHead(status, {', '  ', sendStart, sendEnd)
  before(270, 'response.end(body)', '  ', sendStart, sendEnd)
  after(271, endResponse, '  ', sendStart, sendEnd)
  return edits.finish()
}

function firstInterfaceMatches(application, address) {
  const { createLanMobileHost } = require(path.join(application, 'electron/lan/lan-server.js'))
  const matches = Object.entries(os.networkInterfaces()).filter(([, interfaces]) =>
    interfaces.some(entry => !entry.internal && entry.family === 'IPv4' && entry.address === address),
  )
  const status = createLanMobileHost({ readLibrary: () => null }).status()
  const first = status.interfaces[0]
  return status.ok && !status.enabled && matches.length === 1 &&
    first?.address === address && first.name === matches[0][0]
}

function quietStages(file) {
  return fs.readFileSync(file, 'utf8').split('\n')
    .filter(line => /^\d{3}$/.test(line) && knownStages.has(Number(line)))
}

function run(args) {
  const useServer = args.length === 1 && args[0] === '--server'
  if (args.length && !useServer) return 2
  const env = {
    ...process.env,
    MYHUB_LAN_STABILITY_ADDRESS: process.env.MYHUB_LAN_STABILITY_ADDRESS ?? process.env.MYHUB_S00_LAN_ADDRESS,
  }
  if (env.MYHUB_LAN_STABILITY !== '1' || !preflight(env) || env.NODE_TLS_REJECT_UNAUTHORIZED === '0' ||
      /(?:^|\s)(?:-r\b|--(?:require|import|loader|experimental-loader|inspect)(?:[=\s-]|$))/.test(env.NODE_OPTIONS ?? '')) return 2

  const application = fs.realpathSync(process.cwd())
  const authorApplication = path.resolve(__dirname, '../../../../../green-resources-manager')
  if (application.toLowerCase() === authorApplication.toLowerCase()) return 2
  const testFolder = path.join(application, 'src/tests')
  const serverFolder = path.join(application, 'electron/lan')
  if ([testFolder, serverFolder].some(folder => fs.realpathSync(folder) !== folder)) return 2
  const frozenFile = path.join(testFolder, 'only-original-21.spec.ts')
  const serverFile = path.join(serverFolder, 'lan-server.js')
  if (![frozenFile, serverFile].every(file => fs.lstatSync(file, { throwIfNoEntry: false })?.isFile())) return 2

  const ts = createRequire(path.join(application, 'package.json'))('typescript')
  const frozen = fs.readFileSync(frozenFile, 'utf8')
  const testEdit = instrumentTest(ts, frozen, useServer)
  if (reverse(testEdit) !== frozen) return 1
  const server = useServer ? fs.readFileSync(serverFile, 'utf8') : undefined
  const serverEdit = useServer ? instrumentServer(server) : undefined
  if (useServer && reverse(serverEdit) !== server) return 1

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'myhub-lan-close-'))
  const fixture = path.join(temp, ['PRIVATE', 'CANARY', '7429'].join('_'))
  const output = path.join(temp, 'stages.log')
  fs.mkdirSync(fixture)
  fs.writeFileSync(output, '', { flag: 'wx' })
  const childEnv = {
    ...env, TEMP: fixture, TMP: fixture, TMPDIR: fixture, GRM_TEMP_DATA_ROOT: fixture, MYHUB_LAN_CLOSE_OUTPUT: output,
  }
  delete childEnv.MYHUB_LAN_CLOSE_SERVER
  const generated = []
  function createTemporaryFile(folder, extension, contents) {
    const target = path.join(folder, path.basename(temp) + extension)
    fs.writeFileSync(target, contents, { flag: 'wx' })
    generated.push(target)
    return target
  }

  let exitCode = 1
  try {
    if (!preflight(env) || !firstInterfaceMatches(application, env.MYHUB_LAN_STABILITY_ADDRESS)) return 2
    if (serverEdit) childEnv.MYHUB_LAN_CLOSE_SERVER = createTemporaryFile(serverFolder, '.cjs', serverEdit.generated)
    const testFile = createTemporaryFile(testFolder, '.spec.ts', testEdit.generated)
    const relative = path.relative(application, testFile).split(path.sep).join('/')
    const child = spawnSync(process.execPath, [
      path.join(application, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'vitest.portable.config.js',
      '--pool=threads', '--maxWorkers=1', relative,
    ], { cwd: application, env: childEnv, stdio: 'ignore', timeout: 120_000, windowsHide: true })
    const stages = quietStages(output)
    if (stages.length) process.stdout.write(stages.join('\n') + '\n')
    exitCode = child.status ?? (child.error?.code === 'ETIMEDOUT' ? 124 : 1)
    if (exitCode === 0 && !(stages.includes('234') && stages.includes('235'))) exitCode = 3
  } finally {
    for (const file of generated) {
      try { fs.unlinkSync(file) } catch { if (exitCode === 0) exitCode = 1 }
    }
  }
  return exitCode
}

module.exports = { instrumentTest, instrumentServer, quietStages, reverse }
if (require.main === module) {
  try {
    process.exitCode = run(process.argv.slice(2))
  } catch {
    process.exitCode = 1
  }
}
