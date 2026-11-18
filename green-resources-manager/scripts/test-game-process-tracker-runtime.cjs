'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { performance } = require('node:perf_hooks')
const { openGameProcessTracker } = require('../electron/services/game-process-tracker')

const APP_ROOT = path.resolve(__dirname, '..')
const PROJECT_ROOT = path.resolve(APP_ROOT, '../../..')
const WORKSPACES_ROOT = path.join(PROJECT_ROOT, '.grm-workspaces')
const CASES = new Set(['immediate', 'delayed12', 'delayed28', 'late35', 'same-image', 'release-keeps-game'])
const CASE_BUDGET_MS = 55000
const TARGET_LIFETIME_MS = 6000

const failUnless = (condition, code) => { if (!condition) throw new Error(code) }

function parseArgs(args) {
  if (args.length !== 4 || args[0] !== '--qa-root' || args[2] !== '--case') {
    throw new Error('USAGE: node scripts/test-game-process-tracker-runtime.cjs --qa-root <absolute-owned-path> --case <immediate|delayed12|delayed28|late35|same-image|release-keeps-game>')
  }
  failUnless(path.isAbsolute(args[1]), 'QA_ROOT_MUST_BE_ABSOLUTE')
  failUnless(CASES.has(args[3]), 'UNKNOWN_CASE')
  return { qaRoot: path.resolve(args[1]), caseName: args[3] }
}

function samePath(left, right) {
  const comparable = value => {
    let normalized = path.win32.normalize(value)
    if (normalized.startsWith('\\\\?\\UNC\\')) normalized = '\\\\' + normalized.slice(8)
    else if (normalized.startsWith('\\\\?\\')) normalized = normalized.slice(4)
    return normalized.toLowerCase()
  }
  return comparable(left) === comparable(right)
}

function assertDirectory(filePath) {
  const info = fs.lstatSync(filePath)
  failUnless(info.isDirectory() && !info.isSymbolicLink(), 'OWNED_DIRECTORY_NOT_PLAIN')
  failUnless(samePath(fs.realpathSync.native(filePath), filePath), 'OWNED_DIRECTORY_RESOLVES_THROUGH_ALIAS')
}

function assertFile(filePath) {
  const info = fs.lstatSync(filePath)
  failUnless(info.isFile() && !info.isSymbolicLink(), 'OWNED_FIXTURE_NOT_PLAIN')
}

function assertOwnedRoot(root) {
  failUnless(process.platform === 'win32', 'RUNTIME_GATE_REQUIRES_WINDOWS')
  assertDirectory(PROJECT_ROOT)
  assertDirectory(WORKSPACES_ROOT)
  const name = path.basename(root)
  const allowedName = name === 'qa-process-helper-runtime-20261111-01 中文 空格' ||
    /^qa-process-helper-runtime-[A-Za-z0-9][A-Za-z0-9-]*$/.test(name)
  failUnless(allowedName &&
    samePath(path.dirname(root), WORKSPACES_ROOT), 'QA_ROOT_OUTSIDE_OWNED_PATTERN')
  assertDirectory(root)
}

function ensureAbsent(paths) {
  for (const filePath of paths) {
    try { fs.lstatSync(filePath); throw new Error('CASE_OUTPUT_ALREADY_EXISTS') } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
}

function abortError(signal) {
  return signal.reason instanceof Error ? signal.reason : new Error('CASE_ABORTED')
}

function abortable(promise, signal) {
  if (signal.aborted) return Promise.reject(abortError(signal))
  return new Promise((resolve, reject) => {
    let settled = false
    const done = (finish, value) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      finish(value)
    }
    const onAbort = () => done(reject, abortError(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(value => done(resolve, value), error => done(reject, error))
    if (signal.aborted) onAbort()
  })
}

function sleep(ms, signal) {
  if (signal.aborted) return Promise.reject(abortError(signal))
  return new Promise((resolve, reject) => {
    let settled = false
    const done = (finish, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      finish(value)
    }
    const timer = setTimeout(() => done(resolve), ms)
    const onAbort = () => done(reject, abortError(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
  })
}

function waitEvent(tracker, name, signal, timeoutMs) {
  let timer
  let settled = false
  const promise = new Promise((resolve, reject) => {
    const done = (finish, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      tracker.removeListener(name, onEvent)
      tracker.removeListener('protocolError', onError)
      signal.removeEventListener('abort', onAbort)
      finish(value)
    }
    const onEvent = value => done(resolve, value)
    const onError = error => done(reject, error)
    const onAbort = () => done(reject, abortError(signal))
    tracker.on(name, onEvent)
    tracker.on('protocolError', onError)
    signal.addEventListener('abort', onAbort, { once: true })
    timer = setTimeout(() => done(reject, new Error(`EVENT_TIMEOUT_${name}`)), timeoutMs)
    if (signal.aborted) onAbort()
  })
  promise.catch(() => {})
  return promise
}

function fixtureRows(reportPath) {
  let text
  try { text = fs.readFileSync(reportPath, 'utf8') } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  return text.split('--end-fixture-record--\n').slice(0, -1).map(block => {
    const row = Object.create(null)
    for (const line of block.split(/\r?\n/)) {
      const plain = /^(role|pid|childPid)=(.*)$/.exec(line)
      const encoded = /^(cwd-base64|argv-(\d+)-base64)=(.*)$/.exec(line)
      if (plain) row[plain[1]] = plain[2]
      if (encoded && encoded[1] === 'cwd-base64') row.cwd = Buffer.from(encoded[3], 'base64').toString('utf8')
      if (encoded && encoded[2] !== undefined) {
        row.args ||= []
        row.args[Number(encoded[2])] = Buffer.from(encoded[3], 'base64').toString('utf8')
      }
    }
    return row
  })
}

function hasPair(args, flag, value) {
  const index = args.indexOf(flag)
  return index >= 0 && args[index + 1] === value
}

async function waitForFixture(reportPath, rootPid, plan, qaRoot, signal) {
  const end = Date.now() + 12000
  while (Date.now() < end) {
    const rows = fixtureRows(reportPath)
    const root = rows.find(row => row.role === 'root')
    const target = rows.find(row => row.role === 'target')
    if (root && target) {
      const targetPid = Number(root.childPid)
      failUnless(Number(root.pid) === rootPid && Number.isSafeInteger(targetPid) && targetPid > 0 &&
        Number(target.pid) === targetPid && samePath(root.cwd, qaRoot) && samePath(target.cwd, qaRoot) &&
        root.args.includes('--root-spawn-child') && hasPair(root.args, '--delay-ms', String(plan.delayMs)) &&
        hasPair(root.args, '--target-auto-exit-ms', String(plan.lifetimeMs)) &&
        hasPair(root.args, '--target-image-path', plan.targetPath) && hasPair(root.args, '--report-path', reportPath) &&
        target.args.includes('--tracker-fixture-child') &&
        hasPair(target.args, '--target-auto-exit-ms', String(plan.lifetimeMs)) &&
        hasPair(target.args, '--report-path', reportPath), 'OWNED_FIXTURE_REPORT_MISMATCH')
      return { rootPid, targetPid, targetArgs: target.args }
    }
    await sleep(100, signal)
  }
  throw new Error('OWNED_FIXTURE_REPORT_TIMEOUT')
}

async function waitForTargetExitReport(reportPath, target, plan, qaRoot, signal) {
  const end = Date.now() + 10000
  while (Date.now() < end) {
    const exit = fixtureRows(reportPath).find(row => row.role === 'target-exit' && Number(row.pid) === target.targetPid)
    if (exit) {
      failUnless(samePath(exit.cwd, qaRoot) && JSON.stringify(exit.args) === JSON.stringify(target.targetArgs) &&
        exit.args.includes('--tracker-fixture-child') &&
        hasPair(exit.args, '--target-auto-exit-ms', String(plan.lifetimeMs)) &&
        hasPair(exit.args, '--report-path', reportPath), 'OWNED_TARGET_EXIT_REPORT_MISMATCH')
      return
    }
    await sleep(100, signal)
  }
  throw new Error('OWNED_TARGET_EXIT_REPORT_TIMEOUT')
}

function casePlan(name, rootExe, targetExe) {
  const plan = { delayMs: 0, lifetimeMs: TARGET_LIFETIME_MS, targetPath: targetExe, expectedImage: targetExe, manual: false, releaseKeepsGame: false }
  if (name === 'delayed12') plan.delayMs = 12000
  if (name === 'delayed28') plan.delayMs = 28000
  if (name === 'late35') { plan.delayMs = 35000; plan.lifetimeMs = 8000; plan.manual = true }
  if (name === 'same-image') { plan.lifetimeMs = 8000; plan.manual = true; plan.targetPath = rootExe; plan.expectedImage = rootExe }
  if (name === 'release-keeps-game') { plan.lifetimeMs = 6000; plan.releaseKeepsGame = true }
  return plan
}

async function runCase({ qaRoot, caseName }) {
  assertOwnedRoot(qaRoot)
  const rootExe = path.join(qaRoot, 'fixture-root.exe')
  const targetExe = path.join(qaRoot, 'fixture-target.exe')
  assertFile(rootExe)
  assertFile(targetExe)
  const rootInfo = fs.statSync(rootExe)
  const targetInfo = fs.statSync(targetExe)
  if (rootInfo.dev === targetInfo.dev && rootInfo.ino && rootInfo.ino === targetInfo.ino) {
    throw new Error('FIXTURE_IMAGES_MUST_BE_INDEPENDENT_FILES')
  }

  const files = {
    stdout: path.join(qaRoot, `${caseName}.stdout.log`),
    result: path.join(qaRoot, `${caseName}.result.json`),
    fixture: path.join(qaRoot, `${caseName}.fixture.report`)
  }
  ensureAbsent(Object.values(files))
  const logFd = fs.openSync(files.stdout, 'wx')
  const reportFd = fs.openSync(files.fixture, 'wx')
  fs.closeSync(reportFd)

  const facts = []
  const startTime = new Date().toISOString()
  const startClock = performance.now()
  const controller = new AbortController()
  const budgetTimer = setTimeout(() => controller.abort(new Error('CASE_BUDGET_EXCEEDED')), CASE_BUDGET_MS)
  let tracker = null
  let status = 'passed'
  let failure = null
  const record = (event, details = {}) => {
    const fact = { at: new Date().toISOString(), event, ...details }
    facts.push(fact)
    const line = `${JSON.stringify(fact)}\n`
    fs.writeSync(logFd, line)
    process.stdout.write(line)
  }

  try {
    const plan = casePlan(caseName, rootExe, targetExe)
    record('case-start', { case: caseName, qaRoot, delayMs: plan.delayMs, targetLifetimeMs: plan.lifetimeMs })
    tracker = await abortable(openGameProcessTracker({ appRoot: APP_ROOT, isPackaged: false }), controller.signal)
    const discoveryWait = waitEvent(tracker, 'autoDiscoveryComplete', controller.signal, 34000)
    const initStarted = performance.now()
    const init = await abortable(tracker.init({
      mode: 'launch-child', command: rootExe, cwd: qaRoot, expectedImage: plan.expectedImage,
      args: ['--root-spawn-child', '--delay-ms', String(plan.delayMs), '--target-auto-exit-ms', String(plan.lifetimeMs),
        '--target-image-path', plan.targetPath, '--report-path', files.fixture]
    }), controller.signal)
    failUnless(init.mode === 'job' && Number.isSafeInteger(init.rootPid) && init.rootPid > 0, 'OWNED_FIXTURE_ROOT_NOT_JOB_TRACKED')
    record('fixture-root-started', { rootPid: init.rootPid })

    const discovered = await discoveryWait
    let target
    let candidateKey
    if (plan.manual) {
      failUnless(!Object.prototype.hasOwnProperty.call(discovered, 'autoCandidateKey') &&
        typeof discovered.reason === 'string' && discovered.reason.length > 0, 'MANUAL_CASE_DISCOVERY_MISMATCH')
      if (caseName === 'same-image') failUnless(discovered.reason === 'EXPECTED_IMAGE_IS_LAUNCHER', 'SAME_IMAGE_MANUAL_REASON_MISMATCH')
      if (caseName === 'late35') failUnless(discovered.reason === 'NO_UNIQUE_MATCH' &&
        performance.now() - initStarted >= 29000, 'LATE35_DID_NOT_REACH_AUTO_DEADLINE')
      record('manual-selection-ready', { reason: discovered.reason })
      target = await waitForFixture(files.fixture, init.rootPid, plan, qaRoot, controller.signal)
      if (caseName === 'late35' || caseName === 'same-image') {
        const delayStarted = performance.now()
        await sleep(3200, controller.signal)
        const waitedMs = performance.now() - delayStarted
        failUnless(waitedMs >= 3200, 'MANUAL_CONFIRM_DELAY_TOO_SHORT')
        record('manual-target-confirm-delay-complete', { targetPid: target.targetPid, waitedMs: Math.round(waitedMs) })
      }
      const listing = await abortable(tracker.listCandidates(), controller.signal)
      const owned = listing.candidates.filter(row => row.pid === target.targetPid && samePath(row.imagePath, plan.targetPath))
      record('manual-target-filter', { matchingOwnedCandidates: owned.length, truncated: listing.truncated })
      failUnless(owned.length === 1, 'OWNED_TARGET_CANDIDATE_NOT_UNIQUE')
      candidateKey = owned[0].candidateKey
    } else {
      failUnless(/^[0-9a-f]{32}$/.test(discovered.autoCandidateKey || ''), 'AUTO_TARGET_NOT_DISCOVERED')
      target = await waitForFixture(files.fixture, init.rootPid, plan, qaRoot, controller.signal)
      candidateKey = discovered.autoCandidateKey
      record('auto-target-discovered', { targetPid: target.targetPid, imagePath: plan.targetPath })
    }

    const prepared = await abortable(tracker.prepareBind(candidateKey), controller.signal)
    failUnless(prepared.identity.pid === target.targetPid && samePath(prepared.identity.imagePath, plan.targetPath) &&
      prepared.identity.inJob && /^[0-9]{1,20}$/.test(prepared.identity.creationTime), 'PREPARED_BIND_IDENTITY_MISMATCH')
    record('binding-prepared', { pid: prepared.identity.pid, imagePath: prepared.identity.imagePath, inJob: true })
    const exitWait = plan.releaseKeepsGame ? null : waitEvent(tracker, 'exited', controller.signal, 15000)
    const commitStarted = performance.now()
    const committed = await abortable(tracker.commitBind(prepared.bindNonce), controller.signal)
    failUnless(committed.pid === target.targetPid && committed.elapsedSeconds === 0, 'COMMIT_FACT_MISMATCH')
    record('binding-committed', { pid: committed.pid, elapsedSeconds: committed.elapsedSeconds, confirmedAt: committed.confirmedAt })

    const sample = await abortable(tracker.sample(prepared.bindNonce), controller.signal)
    const commitElapsedUpperBound = Math.ceil((performance.now() - commitStarted) / 1000) + 1
    failUnless(sample.live && sample.elapsedSeconds <= commitElapsedUpperBound, 'TARGET_SAMPLE_OR_COMMIT_CLOCK_MISMATCH')
    record('sample-live', { elapsedSeconds: sample.elapsedSeconds, live: true })
    const repeated = await abortable(tracker.commitBind(prepared.bindNonce), controller.signal)
    failUnless(repeated.pid === committed.pid && repeated.elapsedSeconds === 0 && repeated.confirmedAt === committed.confirmedAt,
      'REPEATED_COMMIT_CHANGED_ORIGINAL_FACT')

    if (plan.releaseKeepsGame) {
      const exitBeforeRelease = fixtureRows(files.fixture).some(row =>
        row.role === 'target-exit' && Number(row.pid) === target.targetPid)
      failUnless(!exitBeforeRelease, 'TARGET_NATURALLY_EXITED_BEFORE_RELEASE')
      record('target-exit-marker-absent-before-release', { targetPid: target.targetPid })
      await abortable(tracker.release(), controller.signal)
      const exitImmediatelyAfterRelease = fixtureRows(files.fixture).some(row =>
        row.role === 'target-exit' && Number(row.pid) === target.targetPid)
      failUnless(!exitImmediatelyAfterRelease, 'TARGET_EXIT_MARKER_NOT_ABSENT_AFTER_RELEASE')
      record('helper-released-target-exit-pending', { targetPid: target.targetPid })
      await waitForTargetExitReport(files.fixture, target, plan, qaRoot, controller.signal)
      record('fixture-target-natural-exit-marker', { targetPid: target.targetPid })
    } else {
      const exited = await exitWait
      failUnless(exited.bindNonce === prepared.bindNonce && exited.exitCode === 0 &&
        Number.isSafeInteger(exited.elapsedSeconds), 'EXIT_EVENT_BINDING_MISMATCH')
      record('target-exited', { pid: target.targetPid, elapsedSeconds: exited.elapsedSeconds, exitCode: exited.exitCode })
      const final = await abortable(tracker.sample(prepared.bindNonce), controller.signal)
      const sampleGapStarted = performance.now()
      await sleep(1100, controller.signal)
      const sampleGapMs = performance.now() - sampleGapStarted
      failUnless(sampleGapMs >= 1100, 'TERMINAL_SAMPLE_INTERVAL_TOO_SHORT')
      record('terminal-sample-gap', { waitedMs: Math.round(sampleGapMs) })
      const again = await abortable(tracker.sample(prepared.bindNonce), controller.signal)
      failUnless(!final.live && !again.live && final.elapsedSeconds === exited.elapsedSeconds &&
        again.elapsedSeconds === final.elapsedSeconds, 'EXIT_SAMPLE_TERMINAL_VALUE_CHANGED')
      const postExitCommit = await abortable(tracker.commitBind(prepared.bindNonce), controller.signal)
      failUnless(postExitCommit.pid === committed.pid && postExitCommit.elapsedSeconds === 0 &&
        postExitCommit.confirmedAt === committed.confirmedAt, 'POST_EXIT_COMMIT_CHANGED_ORIGINAL_FACT')
      record('sample-terminal-stable', { elapsedSeconds: final.elapsedSeconds, live: false })
      record('commit-original-zero-stable', { pid: postExitCommit.pid, elapsedSeconds: 0 })
    }
  } catch (error) {
    status = 'failed'
    failure = { code: error.code || null, message: error.message || String(error) }
    if (!controller.signal.aborted) controller.abort(error)
    try { record('case-failed', failure) } catch (_) {}
  } finally {
    clearTimeout(budgetTimer)
    if (!controller.signal.aborted) controller.abort(new Error('CASE_FINISHED'))
    if (tracker) {
      try { await tracker.release() } catch (error) {
        status = 'failed'
        failure ||= { code: error.code || null, message: error.message || String(error) }
      }
    }
  }

  const result = {
    version: 1, case: caseName, status, qaRoot,
    startedAt: startTime, finishedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - startClock), failure, facts
  }
  try { fs.writeFileSync(files.result, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' }) } catch (error) {
    process.stderr.write(`RESULT_WRITE_FAILED: ${error.message}\n`)
    status = 'failed'
  }
  fs.closeSync(logFd)
  return status === 'passed' ? 0 : 1
}

try {
  runCase(parseArgs(process.argv.slice(2))).then(code => { process.exitCode = code }, error => {
    process.stderr.write(`${error.code || error.message || String(error)}\n`)
    process.exitCode = 1
  })
} catch (error) {
  process.stderr.write(`${error.code || error.message || String(error)}\n`)
  process.exitCode = 2
}
