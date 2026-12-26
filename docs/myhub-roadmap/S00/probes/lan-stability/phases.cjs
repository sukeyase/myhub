'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')
const { preflight } = require('./run.cjs')

const sourceName = 'only-original-21.spec.ts'
const titles = [
  'serves session-opaque folder and media-group collections over pinned TLS',
  'restricts phone actions to granted resource handles and aborts playback on unpair',
  'paired playback sync exposes opaque locators, server progress, stale-write rejection and independent recovery',
]
const stages = [
  [
    [190, /^  const directory = mkdtempSync/],
    [191, /^    const started = await host\.start/],
    [192, /^    const token = \(await api\(address, '\/api\/pair'/],
    [193, /^    const home = await api\(address, '\/api\/home'/],
    [194, /^    await host\.stop\(\)/],
    [195, /^    database\.close\(\)/],
    [196, /^    nextDatabase\.close\(\)/],
    [197, /^    for \(const file of/],
  ],
  [
    [200, /^  const resource =/],
    [201, /^    const initial = await host\.start/],
    [202, /^    const list = await api/],
    [203, /^    await started/],
    [204, /^    expect\(\(await api\(address, '\/api\/unpair'/],
    [205, /^    await aborted/],
    [206, /^    await host\.stop\(\)/],
  ],
  [
    [210, /^  const directory = mkdtempSync/],
    [211, /^  createProfile\(databasePath\)/],
    [212, /^  const service = createMediaPlaybackService/],
    [213, /^    const started = await host\.start/],
    [214, /^    const paired = await api/],
    [215, /^    const token = paired\.body\.token/],
    [216, /^    const begin = await api/],
    [217, /^    activeDatabasePath = nextDatabasePath/],
    [218, /^    await host\.stop\(\)/],
  ],
]
const finalStages = [198, 207, 219]
const playbackRequests = [
  [/\/playback'.*action: 'begin'/s, 220, 221],
  [/\/playback'.*json: sample/s, 222, 223],
  [/^await api\(address, '\/api\/playback'\)$/, 224, 225],
  [/^await api\(address, '\/api\/playback', \{ token \}\)$/, 226, 227],
  [/\/playback'.*action: 'read'/s, 228, 229],
  [/\/api\/cover\/.*coverId/, 230, 231],
  [/\/playback'.*\.\.\.sample, sequence: 0/s, 232, 233],
  [/\/playback'.*action: 'close'/s, 234, 235],
  [/\/playback'.*\.\.\.sample, sequence: 2/s, 236, 237],
  [/\/api\/playback\/resolve\/.*playbackId, \{ token \}/, 238, 239],
  [/\/api\/pair'.*code: newCode/, 240, 241],
  [/\/api\/playback'.*token: independent\.body\.token/, 242, 243],
  [/\/api\/playback\/resolve\/.*playbackId, \{ token: independent\.body\.token \}/, 244, 245],
]
const allowedStages = new Set([
  ...stages.flatMap(group => group.map(([number]) => number)),
  ...finalStages, ...playbackRequests.flatMap(([, before, after]) => [before, after]),
])

function parseTests(ts, sourceText) {
  const source = ts.createSourceFile(sourceName, sourceText, ts.ScriptTarget.Latest, true)
  if (source.parseDiagnostics.length) throw new Error('FROZEN_SOURCE_SYNTAX')
  const tests = source.statements.flatMap(statement => {
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return []
    const { expression: callee, arguments: args } = statement.expression
    const direct = ts.isIdentifier(callee) && callee.text === 'test'
    const guarded = ts.isCallExpression(callee) && ts.isPropertyAccessExpression(callee.expression) &&
      callee.expression.expression.getText(source) === 'test' && callee.expression.name.text === 'skipIf'
    if (!direct && !guarded) return []
    const [title, callback] = args
    if (!title || !ts.isStringLiteral(title) || !callback || !ts.isArrowFunction(callback) ||
        !ts.isBlock(callback.body)) throw new Error('FROZEN_TEST_SHAPE')
    return [{ title: title.text, body: callback.body }]
  })
  if (tests.length !== 21 || !titles.every((title, index) => tests[18 + index].title === title)) {
    throw new Error('FROZEN_GROUP_SHAPE')
  }
  return { source, tests }
}

function addStages(ts, original) {
  const { source, tests } = parseTests(ts, original)
  const newline = original.includes('\r\n') ? '\r\n' : '\n'
  const lastImport = source.statements.filter(ts.isImportDeclaration).at(-1)
  if (!lastImport || original.includes('__s00RecordPhase')) throw new Error('FROZEN_IMPORT_SHAPE')
  const edits = []
  function insert(offset, value) {
    edits.push({ offset, value })
  }
  const setup = [
    'import { appendFileSync as __s00AppendPhase } from "node:fs"',
    'function __s00RecordPhase(phase: number): void {',
    '  try { __s00AppendPhase(process.env.MYHUB_LAN_PHASE_OUTPUT!, String(phase) + "\\n") } catch {}',
    '}',
    'function __s00AfterApi<T>(value: T, phase: number): T {',
    '  __s00RecordPhase(phase)',
    '  return value',
    '}',
  ].join(newline)
  insert(lastImport.end, newline + setup)

  const playbackBounds = new Map()
  for (const [index, anchors] of stages.entries()) {
    const callback = tests[18 + index].body
    const lines = original.slice(callback.getStart(source), callback.end).matchAll(/[^\r\n]+/g)
    const contained = [...lines]
    for (const [stage, anchor] of anchors) {
      const matches = contained.filter(line => anchor.test(line[0]))
      if (matches.length !== 1) throw new Error('FROZEN_STAGE_ANCHOR_' + stage)
      const [line] = matches[0]
      const indentation = /^ */.exec(line)[0]
      const offset = callback.getStart(source) + matches[0].index
      insert(offset, indentation + '__s00RecordPhase(' + stage + ')' + newline)
      if (stage === 216 || stage === 217) playbackBounds.set(stage, offset)
    }
    insert(callback.end - 1, '  __s00RecordPhase(' + finalStages[index] + ')' + newline)
  }
  const awaits = []
  function collectAwait(node) {
    if (ts.isAwaitExpression(node) && ts.isCallExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'api' &&
        node.getStart(source) >= playbackBounds.get(216) && node.end <= playbackBounds.get(217)) {
      awaits.push(node)
    }
    ts.forEachChild(node, collectAwait)
  }
  collectAwait(tests[20].body)
  if (awaits.length !== playbackRequests.length) throw new Error('FROZEN_PLAYBACK_AWAIT_COUNT')
  for (const [index, [pattern, before, after]] of playbackRequests.entries()) {
    const request = awaits[index]
    if (!pattern.test(request.getText(source))) throw new Error('FROZEN_STAGE_ANCHOR_' + before)
    // Surround the original expression so even inline assertions receive the
    // response only after the post-await marker. No new promise or await.
    insert(request.getStart(source), '__s00AfterApi((__s00RecordPhase(' + before + '), ')
    insert(request.end, '), ' + after + ')')
  }
  for (const { offset, value } of edits.sort((left, right) => right.offset - left.offset)) {
    original = original.slice(0, offset) + value + original.slice(offset)
  }
  parseTests(ts, original)
  return original
}

function emit(record) {
  process.stdout.write(JSON.stringify(record) + '\n')
}

function firstInterfaceMatches(application, address) {
  const { createLanMobileHost } = require(path.join(application, 'electron/lan/lan-server.js'))
  const matches = Object.entries(os.networkInterfaces()).filter(([, entries]) => entries.some(entry =>
    !entry.internal && entry.family === 'IPv4' && entry.address === address,
  ))
  const status = createLanMobileHost({ readLibrary: () => null }).status()
  const first = status.interfaces[0]
  return status.ok && !status.enabled && matches.length === 1 &&
    first?.address === address && first.name === matches[0][0]
}

function case19Pattern() {
  // Vitest prefixes the test title with its suite and file names.
  return '(?:^| )' + titles[0] + '$'
}

function classify(child) {
  if (child.error?.code === 'ETIMEDOUT') return 'PROCESS_TIMEOUT'
  if (child.error) return 'SPAWN_FAILURE'
  if (child.status !== null && (child.status >>> 30) === 3) return 'WINDOWS_NATIVE_EXIT'
  if (child.signal) return 'PROCESS_SIGNAL'
  return child.status === 0 ? 'PROCESS_EXIT_OK' : 'NONZERO_EXIT'
}

function readStages(output) {
  return fs.readFileSync(output, 'utf8').split('\n').filter(line => /^\d{3}$/.test(line))
    .map(Number).filter(stage => allowedStages.has(stage))
}

function run(args) {
  const mode = args[0]
  const only19 = args.length === 2 && args[1] === '--case19'
  if (!['--raw', '--stage'].includes(mode) || (args.length !== 1 && !only19)) {
    emit({ status: 'BLOCKED', reason: 'SELECT_RAW_OR_STAGE' })
    return 2
  }
  const env = {
    ...process.env,
    MYHUB_LAN_STABILITY_ADDRESS: process.env.MYHUB_LAN_STABILITY_ADDRESS ?? process.env.MYHUB_S00_LAN_ADDRESS,
  }
  if (env.MYHUB_LAN_STABILITY !== '1' || !preflight(env)) {
    emit({ status: 'BLOCKED', reason: 'APPROVED_OFFLINE_HOST_ONLY_REQUIRED' })
    return 2
  }
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0' ||
      /(?:^|\s)(?:-r\b|--(?:require|import|loader|experimental-loader|inspect)(?:[=\s-]|$))/.test(env.NODE_OPTIONS ?? '')) {
    emit({ status: 'BLOCKED', reason: 'INHERITED_RUNTIME_HOOK_OR_UNSAFE_TLS' })
    return 2
  }

  const application = fs.realpathSync(process.cwd())
  const folder = fs.realpathSync(path.join(application, 'src/tests'))
  if (folder !== path.join(application, 'src/tests')) throw new Error('QA_TEST_DIRECTORY_REDIRECTION')
  const originalFile = path.join(folder, sourceName)
  const testConfig = path.join(application, 'vitest.portable.config.js')
  const vitest = path.join(application, 'node_modules/vitest/vitest.mjs')
  if ([originalFile, testConfig, vitest].some(file => !fs.existsSync(file)) || !fs.lstatSync(originalFile).isFile()) {
    emit({ status: 'BLOCKED', reason: 'QA_OR_FROZEN_TEST_MISSING' })
    return 2
  }

  const ts = createRequire(path.join(application, 'package.json'))('typescript')
  const original = fs.readFileSync(originalFile, 'utf8')
  parseTests(ts, original)
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'myhub-lan-phases-'))
  const fixture = path.join(temp, ['PRIVATE', 'CANARY', '7429'].join('_'))
  fs.mkdirSync(fixture)
  const output = path.join(temp, 'stages.log')
  const resultFile = path.join(temp, 'result.jsonl')
  fs.writeFileSync(output, '', { flag: 'wx' })

  const childEnv = { ...env, TEMP: fixture, TMP: fixture, TMPDIR: fixture, GRM_TEMP_DATA_ROOT: fixture }
  let generated
  try {
    if (mode === '--stage') {
      const annotated = addStages(ts, original)
      const candidate = path.join(folder, path.basename(temp) + '.spec.ts')
      fs.writeFileSync(path.join(temp, 'stage-source.txt'), annotated, { flag: 'wx' })
      fs.writeFileSync(candidate, annotated, { flag: 'wx' })
      generated = candidate
      childEnv.MYHUB_LAN_PHASE_OUTPUT = output
    }
    if (!preflight(env) || !firstInterfaceMatches(application, env.MYHUB_LAN_STABILITY_ADDRESS)) {
      emit({ status: 'BLOCKED', reason: 'PRODUCT_FIRST_INTERFACE_MISMATCH_OR_UNSAFE' })
      return 2
    }
    const testFile = path.relative(application, generated ?? originalFile).split(path.sep).join('/')
    const flags = [vitest, 'run', '--config', testConfig, '--pool=threads', '--maxWorkers=1', testFile]
    if (only19) flags.push('-t', case19Pattern())
    const child = spawnSync(process.execPath, flags, {
      cwd: application, env: childEnv, stdio: 'ignore', timeout: 120_000, windowsHide: true,
    })
    const observed = readStages(output)
    const result = {
      mode: generated ? 'stages' : 'raw', group: only19 ? '19' : '21', status: classify(child),
      exitCode: child.status === null ? null : child.status >>> 0,
      signal: child.signal ?? null,
      stages: generated ? observed : null,
      stageCoverage: generated
        ? (only19 ? observed.includes(198) : finalStages.every(stage => observed.includes(stage))) : null,
    }
    fs.writeFileSync(resultFile, JSON.stringify(result) + '\n', { flag: 'wx' })
    emit(result)
    return child.status === 0 ? (result.stageCoverage === false ? 3 : 0) : 1
  } finally {
    if (generated) fs.unlinkSync(generated)
  }
}

module.exports = { addStages, case19Pattern, classify, parseTests, readStages }
if (require.main === module) {
  try {
    process.exitCode = run(process.argv.slice(2))
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    const reason = /^(?:FROZEN_(?:SOURCE_SYNTAX|TEST_SHAPE|GROUP_SHAPE|IMPORT_SHAPE|PLAYBACK_AWAIT_COUNT|STAGE_ANCHOR_\d{3})|QA_TEST_DIRECTORY_REDIRECTION)$/.test(message)
      ? message : 'LOCAL_PROBE_SETUP_OR_IO'
    emit({ status: 'PROBE_FAILURE', reason })
    process.exitCode = 1
  }
}
