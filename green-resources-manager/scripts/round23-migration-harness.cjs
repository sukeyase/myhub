#!/usr/bin/env node
'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')
const ROOT = path.resolve(__dirname, '..')
const Database = require('better-sqlite3')
const { runMigrations } = require(path.join(ROOT, 'electron', 'database', 'migrations', 'migration-runner'))
const MIGRATIONS = require(path.join(ROOT, 'electron', 'database', 'migrations', 'index')).MIGRATIONS
const EXPECTED_PHASES = ['migration-chain-full', 'migration-rollback', 'old-db-upgrade']

// ====================================================================
// 每个 phase 的必需检查（成功路径共识）。finalize 计算 missingChecks /
// duplicateChecks；任一缺失或重复即 success=false 与非零退出。
// 注意：phase-completes-no-exception 是异常时追加的失败检查，不入必需清单，
// 成功路径不会出现，避免把它误判为缺失/多余。
// ====================================================================
const REQUIRED_CHECKS_BY_PHASE = {
  'migration-chain-full': ['ok', 'from-0-to-8', 'applied-8', 'user-version-8', 'parentId-column', 'parent-index', 'order-index', 'system-root', 'system-10', 'create-parent-custom', 'child-parentId', 'ancestors-root', 'ancestors-child'],
  'migration-rollback': ['fails', 'user-version-unchanged', 'rows-intact', 'partial-rolled-back'],
  'old-db-upgrade': ['old-only-to-7', 'old-no-parentId', 'old-user-version-7', 'upgrade-to-8', 'upgrade-applied-008', 'upgrade-categories-preserved', 'upgrade-members-preserved', 'old-custom-preserved', 'old-custom-root', 'old-member-preserved', 'upgrade-parentId-column', 'upgrade-parent-index'],
}
const FORMAL_ACCEPT_DIR = path.join(ROOT, '..', 'deepseek-tasks', 'results', '23-category-accept-run')

function parseArgs(argv) {
  const args = { acceptDir: FORMAL_ACCEPT_DIR, selfTest: null }
  for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a === '--accept-dir' && argv[i + 1]) args.acceptDir = argv[++i]; else if (a.startsWith('--accept-dir=')) args.acceptDir = a.slice('--accept-dir='.length); else if (a === '--self-test-failure-propagation') args.selfTest = true; else if (a === '--help' || a === '-h') { console.log('usage: node scripts/round23-migration-harness.cjs [--accept-dir <dir>] [--self-test-failure-propagation]'); process.exit(0) } }
  if (!path.isAbsolute(args.acceptDir)) args.acceptDir = path.resolve(ROOT, args.acceptDir)
  return args
}
function fileExistsNonEmpty(f) { try { const st = fs.statSync(f); return st.isFile() && st.size > 0 } catch (_) { return false } }
function sqlColumns(db, table) { return db.prepare("PRAGMA table_info('" + table + "')").all().map((c) => c.name) }
function indexSql(db, name) { const r = db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name=?").get(name); return r ? r.sql : null }

function createRecorder(acceptDir, expectedPhases, requiredChecksByPhase) {
  const runId = require('crypto').randomUUID()
  const generatedAt = new Date().toISOString()
  const results = { info: { runId, generatedAt }, phases: [], summary: null }
  function phase(name) { const p = { name, checks: [] }; results.phases.push(p); console.log('[migrate] START phase: ' + name); return { check(id, detail, pass, evidence) { p.checks.push({ id, detail, pass: !!pass, evidence }) }, info(k, v) { p[k] = v } } }
  function finalize() {
    const actualPhases = results.phases.map((p) => p.name)
    let totalChecks = 0, passedChecks = 0, failedChecks = 0; const failedChecksList = []
    for (const p of results.phases) for (const c of p.checks) { totalChecks++; if (c.pass) passedChecks++; else { failedChecks++; failedChecksList.push({ phase: p.name, id: c.id, detail: c.detail, evidence: c.evidence }) } }
    const missingPhases = expectedPhases.filter((name) => !actualPhases.includes(name))
    const missingChecks = {}
    for (const phaseName of Object.keys(requiredChecksByPhase)) { const p = results.phases.find((x) => x.name === phaseName); const present = new Set((p ? p.checks : []).map((c) => c.id)); const m = requiredChecksByPhase[phaseName].filter((id) => !present.has(id)); if (m.length) missingChecks[phaseName] = m }
    const duplicateChecks = {}
    for (const p of results.phases) { const seen = new Set(); const dups = new Set(); for (const c of p.checks) { if (seen.has(c.id)) dups.add(c.id); seen.add(c.id) } if (dups.size) duplicateChecks[p.name] = Array.from(dups) }
    const fatalError = results.info.fatalError || null
    const success = !fatalError && missingPhases.length === 0 && Object.keys(missingChecks).length === 0 && Object.keys(duplicateChecks).length === 0 && totalChecks > 0 && failedChecks === 0
    results.summary = { expectedPhases, actualPhases, totalChecks, passedChecks, failedChecks, failedChecksList, missingPhases, missingChecks, duplicateChecks, fatalError: fatalError || '', success, runId, generatedAt }
    return results.summary
  }
  function save() { fs.mkdirSync(acceptDir, { recursive: true }); const f = path.join(acceptDir, 'migration-results.json'); fs.writeFileSync(f, JSON.stringify(results, null, 2)) }
  return { results, phase, finalize, save, setInfo(k, v) { results.info[k] = v }, runId, generatedAt }
}

function cleanupTemp(root) { try { fs.rmSync(root, { recursive: true, force: true }) } catch (_) {} }

async function main() {
  const args = parseArgs(process.argv.slice(2))

  // self-test：独立 os.tmpdir 临时目录，绝不写入正式 23-category-accept-run；结束清理。
  if (args.selfTest) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-migrate-selftest-'))
    const rec = createRecorder(tmp, ['self-test'], { 'self-test': ['intentional-failure'] })
    rec.setInfo('selfTest', true); rec.setInfo('acceptDir', tmp); rec.setInfo('startedAt', new Date().toISOString())
    const p = rec.phase('self-test')
    p.check('intentional-failure', 'intentional failing check for failure propagation', false, 'self-test evidence')
    const summary = rec.finalize()
    rec.save()
    try { fs.rmSync(tmp, { recursive: true, force: true }) } catch (_) {}
    console.log('[migrate:self-test] summary=', JSON.stringify(summary))
    console.log('[migrate:self-test] expected non-zero exit. success=' + summary.success)
    process.exit(summary.success ? 0 : 2)
  }

  const recorder = createRecorder(args.acceptDir, EXPECTED_PHASES, REQUIRED_CHECKS_BY_PHASE)
  recorder.setInfo('startedAt', new Date().toISOString()); recorder.setInfo('acceptDir', args.acceptDir); recorder.setInfo('ROOT', ROOT); recorder.setInfo('selfTest', false)
  const outDir = args.acceptDir
  fs.mkdirSync(outDir, { recursive: true })

  try {
    // Phase A: full migration chain deep check
    { const p = recorder.phase('migration-chain-full'); const ck = (id, detail, pass, ev) => p.check(id, detail, pass, ev)
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-migrate-'))
      try {
        const dbPath = path.join(tempRoot, 'SaveData', 'database.db'); fs.mkdirSync(path.dirname(dbPath), { recursive: true }); const db = new Database(dbPath)
        const r = await runMigrations(db)
        ck('ok', 'runMigrations ok', r.ok === true, JSON.stringify({ ok: r.ok, code: r.code }))
        ck('from-0-to-8', 'user_version 0->8', r.fromVersion === 0 && r.toVersion === 8, 'from=' + r.fromVersion + ' to=' + r.toVersion)
        ck('applied-8', 'applied 8 migrations', r.appliedMigrations.length === 8, 'applied=' + r.appliedMigrations.length)
        ck('user-version-8', 'PRAGMA user_version=8', db.pragma('user_version', { simple: true }) === 8, 'uv=' + db.pragma('user_version', { simple: true }))
        ck('parentId-column', 'categories.parentId column exists', sqlColumns(db, 'categories').includes('parentId'), 'cols=' + JSON.stringify(sqlColumns(db, 'categories')))
        const idxSql = indexSql(db, 'idx_categories_parent')
        ck('parent-index', 'idx_categories_parent partial index', !!idxSql && /whereparentidisnotnull/i.test(String(idxSql).replace(/\s+/g, '')), 'sql=' + idxSql)
        ck('order-index', 'idx_categories_order exists', !!indexSql(db, 'idx_categories_order'), 'exists=' + !!indexSql(db, 'idx_categories_order'))
        ck('system-root', 'system categories root', db.prepare("SELECT COUNT(*) c FROM categories WHERE kind='system' AND parentId IS NOT NULL").get().c === 0, 'sysNonRoot')
        ck('system-10', '10 system categories', db.prepare("SELECT COUNT(*) c FROM categories WHERE kind='system'").get().c === 10, 'sysCount')
        db.close()
        const repo = require(path.join(ROOT, 'electron', 'database', 'category-repository'))
        repo.__setDbFactory(() => new Database(dbPath))
        const A = repo.createCategory({ displayName: '升级父A', icon: '', parentId: null })
        const B = repo.createCategory({ displayName: '升级子B', icon: '', parentId: A.data.category.id })
        ck('create-parent-custom', 'custom parent A created', A.ok === true, JSON.stringify({ ok: A.ok }))
        ck('child-parentId', 'custom child B parentId=A', B.ok === true && B.data.category.parentId === A.data.category.id, 'B.parentId=' + B.data.category.parentId)
        const gA = repo.getCategory(A.data.category.id)
        ck('ancestors-root', 'root ancestors=[]', gA.ok === true && gA.data.ancestors.length === 0, JSON.stringify(gA.data.ancestors.map((x) => x.displayName)))
        const gB = repo.getCategory(B.data.category.id)
        ck('ancestors-child', 'child ancestors=[父A]', gB.ok === true && gB.data.ancestors.length === 1 && gB.data.ancestors[0].displayName === '升级父A', JSON.stringify(gB.data.ancestors.map((x) => x.displayName)))
        repo.__resetDbFactory()
      } catch (err) { p.info('phaseError', String(err && err.stack || err)); p.check('phase-completes-no-exception', 'Phase A completes without exception', false, String(err && err.message || err)) }
      finally { cleanupTemp(tempRoot) }
      console.log('[migrate] Phase A done')
    }
    // Phase B: rollback
    { const p = recorder.phase('migration-rollback'); const ck = (id, detail, pass, ev) => p.check(id, detail, pass, ev)
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-migrate-'))
      try {
        const dbPath = path.join(tempRoot, 'SaveData', 'database.db'); fs.mkdirSync(path.dirname(dbPath), { recursive: true }); const db = new Database(dbPath)
        const r0 = await runMigrations(db)
        const uvBefore = db.pragma('user_version', { simple: true }); const rowsBefore = db.prepare('SELECT COUNT(*) c FROM categories').get().c
        const fakeV9 = { version: 9, name: 'fake-fail', up(db) { db.prepare("UPDATE categories SET displayName='ROLLBACK_SHOULD_NOT_PERSIST' WHERE kind='system'").run(); throw new Error('simulated failure') } }
        const r9 = await runMigrations(db, { migrations: MIGRATIONS.concat([fakeV9]) })
        const uvAfter = db.pragma('user_version', { simple: true }); const rowsAfter = db.prepare('SELECT COUNT(*) c FROM categories').get().c; const changed = db.prepare("SELECT COUNT(*) c FROM categories WHERE displayName='ROLLBACK_SHOULD_NOT_PERSIST'").get().c
        ck('fails', 'v9 migration fails MIGRATION_FAILED', r9.ok === false && r9.code === 'MIGRATION_FAILED' && r9.failedVersion === 9, JSON.stringify({ ok: r9.ok, code: r9.code, failedVersion: r9.failedVersion }))
        ck('user-version-unchanged', 'user_version stays 8 after rollback', uvAfter === uvBefore && uvBefore === 8, 'before=' + uvBefore + ' after=' + uvAfter)
        ck('rows-intact', 'categories rows unchanged', rowsAfter === rowsBefore, 'before=' + rowsBefore + ' after=' + rowsAfter)
        ck('partial-rolled-back', 'rollback leaves no residue', changed === 0, 'changed=' + changed)
        db.close()
      } catch (err) { p.info('phaseError', String(err && err.stack || err)); p.check('phase-completes-no-exception', 'Phase B completes without exception', false, String(err && err.message || err)) }
      finally { cleanupTemp(tempRoot) }
      console.log('[migrate] Phase B done')
    }
    // Phase C: old DB upgrade
    { const p = recorder.phase('old-db-upgrade'); const ck = (id, detail, pass, ev) => p.check(id, detail, pass, ev)
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-migrate-'))
      try {
        const dbPath = path.join(tempRoot, 'SaveData', 'database.db'); fs.mkdirSync(path.dirname(dbPath), { recursive: true }); const db = new Database(dbPath)
        const old7 = await runMigrations(db, { migrations: MIGRATIONS.slice(0, 7) })
        ck('old-only-to-7', 'old db migrates to v7', old7.ok === true && old7.toVersion === 7, 'to=' + old7.toVersion)
        ck('old-no-parentId', 'old db categories no parentId', !sqlColumns(db, 'categories').includes('parentId'), 'hasParentId=' + sqlColumns(db, 'categories').includes('parentId'))
        ck('old-user-version-7', 'old user_version=7', db.pragma('user_version', { simple: true }) === 7, 'uv')
        const now = new Date().toISOString(); const customId = 'custom-upgrade-test-0001'
        db.prepare("INSERT INTO categories (id, kind, displayName, nameKey, icon, color, description, allowedResourceTypes, sortOrder, isHidden, version, createdAt, updatedAt) VALUES (?, 'custom', ?, ?, '', '', '', '[]', 100, 0, 1, ?, ?)").run(customId, '旧自定义分类', '旧自定义分类', now, now)
        db.prepare("INSERT INTO category_members (categoryId, resourceType, resourceId, addedAt) VALUES (?, ?, ?, ?)").run(customId, 'manga', 'old-member-001', now)
        const memberCountBefore = db.prepare("SELECT COUNT(*) c FROM category_members").get().c; const catCountBefore = db.prepare('SELECT COUNT(*) c FROM categories').get().c
        const up = await runMigrations(db)
        ck('upgrade-to-8', 'old db upgrades to v8', up.ok === true && up.toVersion === 8, 'to=' + up.toVersion)
        ck('upgrade-applied-008', 'upgrade applied 008', up.appliedMigrations.some((m) => m.version === 8), JSON.stringify(up.appliedMigrations.map((m) => m.version)))
        ck('upgrade-categories-preserved', 'categories rows preserved', db.prepare('SELECT COUNT(*) c FROM categories').get().c === catCountBefore, 'before=' + catCountBefore + ' after=' + db.prepare('SELECT COUNT(*) c FROM categories').get().c)
        ck('upgrade-members-preserved', 'members preserved', db.prepare("SELECT COUNT(*) c FROM category_members").get().c === memberCountBefore, 'before=' + memberCountBefore)
        const oldCustom = db.prepare('SELECT * FROM categories WHERE id = ?').get(customId)
        ck('old-custom-preserved', 'old custom category preserved', !!oldCustom && oldCustom.displayName === '旧自定义分类', 'found=' + !!oldCustom)
        ck('old-custom-root', 'old custom parentId=null', !!oldCustom && (oldCustom.parentId === null || oldCustom.parentId === undefined), 'parentId=' + oldCustom.parentId)
        const oldMember = db.prepare('SELECT * FROM category_members WHERE categoryId = ? AND resourceId = ?').get(customId, 'old-member-001')
        ck('old-member-preserved', 'old member preserved', !!oldMember && oldMember.resourceType === 'manga', 'found=' + !!oldMember)
        ck('upgrade-parentId-column', 'upgraded parentId column', sqlColumns(db, 'categories').includes('parentId'), 'has=' + sqlColumns(db, 'categories').includes('parentId'))
        ck('upgrade-parent-index', 'upgraded parent index', !!indexSql(db, 'idx_categories_parent'), 'exists=' + !!indexSql(db, 'idx_categories_parent'))
        db.close()
      } catch (err) { p.info('phaseError', String(err && err.stack || err)); p.check('phase-completes-no-exception', 'Phase C completes without exception', false, String(err && err.message || err)) }
      finally { cleanupTemp(tempRoot) }
      console.log('[migrate] Phase C done')
    }
    recorder.finalize(); recorder.save()
  } catch (err) {
    recorder.setInfo('fatalError', String(err && err.stack || err))
    recorder.finalize(); recorder.save()
  }
  const summary = recorder.results.summary
  console.log('[migrate] RESULT SUMMARY:', JSON.stringify(summary))
  if (summary && summary.success) { console.log('[migrate] PASS'); process.exit(0) }
  else { console.error('[migrate] FAIL'); if (summary) { if (summary.fatalError) console.error('  fatalError: ' + summary.fatalError); if (summary.missingPhases && summary.missingPhases.length) console.error('  missingPhases: ' + summary.missingPhases.join(',')); if (summary.missingChecks && Object.keys(summary.missingChecks).length) console.error('  missingChecks: ' + JSON.stringify(summary.missingChecks)); if (summary.duplicateChecks && Object.keys(summary.duplicateChecks).length) console.error('  duplicateChecks: ' + JSON.stringify(summary.duplicateChecks)); if (summary.failedChecks > 0) console.error('  failedChecks=' + summary.failedChecks + ': ' + (summary.failedChecksList || []).map((c) => c.phase + '/' + c.id).join(', ')) } process.exit(1) }
}

main().catch((e) => { console.error('[migrate] FATAL', e); process.exit(1) })