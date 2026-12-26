'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { base, extend } = require('./run.cjs')

const MIB = 1024 * 1024
const TAG_BYTES = 16
const MEDIA_BYTES = MIB + 8192
const PROBE_LIMIT = 512 * MIB
const ARCHIVE_NAME = 'probe-media'

function fixtures(root) {
  const prefix = 'S03_' + path.basename(root).slice(-32) + '_'
  const originals = path.join(root, 'originals')
  const source = suffix => path.join(originals, prefix + suffix)
  return {
    originals,
    prefix,
    reference: source('reference.txt'),
    pending: source('review.txt'),
    media: source('media.mp4'),
    protectedFile: path.join(root, 'private', 'protected.txt'),
    body: prefix + 'content',
  }
}

function seed(root) {
  const files = fixtures(root)
  fs.mkdirSync(files.originals)
  for (const filename of [files.reference, files.pending]) {
    fs.writeFileSync(filename, files.body, { flag: 'wx' })
  }
  const media = Buffer.alloc(MEDIA_BYTES, 0x5b)
  media.write(files.body, MIB - 9)
  fs.writeFileSync(files.media, media, { flag: 'wx' })
  return files
}

function physicalFile(filename) {
  const stat = fs.lstatSync(filename)
  if (!stat.isFile() || stat.nlink !== 1 ||
      fs.realpathSync.native(filename).toLowerCase() !== filename.toLowerCase()) throw new Error()
  return stat
}

function createChecks({ root, click, evaluate, sameFileURL, step, until, verify, visible, BrowserWindow }) {
  let selection
  let files

  function ifSyntheticPicker(caller, options) {
    const expected = selection
    selection = undefined
    verify(expected && caller === expected.win &&
      !caller.isDestroyed() && BrowserWindow.fromWebContents(caller.webContents) === caller &&
      sameFileURL(caller.webContents.getURL(), expected.url) &&
      sameFileURL(caller.webContents.mainFrame.url, expected.url) &&
      options?.title === '选择私密库来源' &&
      Array.isArray(options.properties) && options.properties.join(',') === 'openFile')
    physicalFile(expected.filename)
    return Promise.resolve({ canceled: false, filePaths: [expected.filename] })
  }

  async function expectedRows(win, expected, total, pending) {
    await until(() => evaluate(win, (expected, total, pending) => {
      const rows = [...document.querySelectorAll('#private-import-rows li')]
      return rows.length === expected.length &&
        expected.every(([suffix, annotation]) => rows.some(row => {
          const name = row.querySelector('bdi')?.textContent
          return /^S03_[a-f0-9]{32}_/.test(name ?? '') &&
            name.endsWith('_' + suffix) && row.textContent.includes(annotation)
        })) &&
        document.querySelector('#private-import-totals').textContent === `共 ${total} 项 · 待审 ${pending} 项`
    }, expected, total, pending))
  }

  async function scope(win, value) {
    verify(await evaluate(win, value => {
      const field = document.querySelector('#private-import-scope')
      if (!field || field.disabled) return false
      field.value = value
      field.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    }, value))
  }

  async function importFile(win, url, filename, mode, classification, counts) {
    verify(!selection && [files.reference, files.pending, files.media, files.protectedFile].includes(filename))
    selection = { win, url, filename }
    verify(await evaluate(win, (mode, classification) => {
      const form = document.querySelector('#private-import-form')
      if (!form?.getClientRects().length || [...form.elements].some(field => field.disabled)) return false
      form.elements.selection.value = 'file'
      form.elements.mode.value = mode
      form.elements.classification.value = classification
      form.requestSubmit()
      return true
    }, mode, classification))
    const { added = 0, pending = 0, conflict = 0, skipped = 0 } = counts
    const summary = ` 1 项 · 新增 ${added} · 待审 ${pending} · 冲突 ${conflict} · 跳过 ${skipped} · 失败 0`
    const resultIs = expected => evaluate(win, expected =>
      document.querySelector('#private-import-result').textContent === expected, expected)
    await until(() => resultIs('预计处理' + summary))
    verify(!selection)
    verify(await visible(win, 'private-import-confirm'))
    verify(await click(win, '#private-import-confirm'))
    await until(() => resultIs('已处理' + summary))
  }

  function catalog() {
    return [
      ['reference.txt', '一般 · 仅引用'],
      ['review.txt', '成人 · 仅引用'],
      ['media.mp4', '一般 · 加密副本'],
    ]
  }

  async function exercise(win, url) {
    const reference = catalog()[0]
    await step('IMPORT_READY', async () => {
      await until(() => visible(win, 'private-import'))
      await expectedRows(win, [], 0, 0)
    })
    await step('REFERENCE_COMMIT_UI', async () => {
      await importFile(win, url, files.reference, 'reference', 'general', { added: 1 })
      await expectedRows(win, [reference], 1, 0)
    })
    await step('PENDING_COMMIT_UI', async () => {
      await importFile(win, url, files.pending, 'reference', 'unknown', { pending: 1 })
      await expectedRows(win, [reference], 2, 1)
      await scope(win, 'review')
      await expectedRows(win, [['review.txt', '待审 · 仅引用']], 2, 1)
    })
    await step('PENDING_CONFIRM_UI', async () => {
      verify(await evaluate(win, () => {
        const button = [...document.querySelectorAll('#private-import-rows button')]
          .find(item => item.textContent === '确认成人' && !item.disabled)
        if (!button) return false
        button.click()
        return true
      }))
      await expectedRows(win, [], 2, 0)
      await scope(win, 'catalog')
      await expectedRows(win, catalog().slice(0, 2), 2, 0)
    })
    await step('MANAGED_COMMIT_UI', async () => {
      await importFile(win, url, files.media, 'managed', 'general', { added: 1 })
      await expectedRows(win, catalog(), 3, 0)
    })
    await step('DUPLICATE_UI', async () => {
      await importFile(win, url, files.reference, 'reference', 'general', { conflict: 1 })
      await expectedRows(win, catalog(), 3, 0)
    })
    await step('PROTECTED_PICKER_UI', async () => {
      await importFile(win, url, files.protectedFile, 'reference', 'general', { skipped: 1 })
      await expectedRows(win, catalog(), 3, 0)
    })
  }

  async function backup(win, password) {
    verify(await click(win, '#private-backup-open'))
    await until(() => visible(win, 'private-backup-form'))
    verify(await evaluate(win, (name, password) => {
      const form = document.querySelector('#private-backup-form')
      for (const [field, value] of Object.entries({ operation: 'create', scope: 'managed-media', name, password })) {
        form.elements[field].value = value
        form.elements[field].dispatchEvent(new Event('input', { bubbles: true }))
      }
      form.elements.confirmed.checked = true
      const submit = document.querySelector('#private-backup-submit')
      if (!submit || submit.disabled) return false
      submit.click()
      return true
    }, ARCHIVE_NAME, password))
    await until(() => win.isDestroyed())
  }

  return {
    seed() { files = seed(root) },
    ifSyntheticPicker,
    exercise,
    backup,
    reopen(win) { return expectedRows(win, catalog(), 3, 0) },
  }
}

function walk(root, consume) {
  if (!fs.lstatSync(root).isDirectory() ||
      fs.realpathSync.native(root).toLowerCase() !== root.toLowerCase()) throw new Error()
  for (const name of fs.readdirSync(root)) {
    const filename = path.join(root, name)
    if (fs.lstatSync(filename).isDirectory()) walk(filename, consume)
    else consume(filename, physicalFile(filename))
  }
}

function cleanFile(filename, size, markers) {
  if (size > PROBE_LIMIT) throw new Error()
  const fd = fs.openSync(filename, 'r')
  const overlap = Math.max(...markers.map(marker => marker.length)) - 1
  const chunk = Buffer.alloc(MIB + overlap)
  let kept = 0
  try {
    for (let read; (read = fs.readSync(fd, chunk, kept, MIB, null)) > 0;) {
      const window = chunk.subarray(0, kept + read)
      if (markers.some(marker => window.includes(marker))) return false
      kept = Math.min(overlap, window.length)
      window.copy(chunk, 0, window.length - kept)
    }
    return true
  } finally {
    fs.closeSync(fd)
  }
}

function inspect(root, output, backup) {
  const files = fixtures(root)
  const markers = ['utf8', 'utf16le'].map(encoding => Buffer.from(files.prefix, encoding))
  const sqliteHeader = Buffer.from('SQLite format 3\0')
  const mediaObjects = []
  let privateDatabase = false
  let ordinaryDatabase = false
  const clean = name => {
    let ok = true
    walk(path.join(root, name), (filename, stat) => {
      if (name === 'private' && path.basename(filename) === 'private.db') {
        privateDatabase = true
        if (!cleanFile(filename, stat.size, [sqliteHeader])) ok = false
      }
      if (name === 'ordinary' && path.basename(filename) === 'database.db') ordinaryDatabase = true
      if (name === 'private' && path.basename(path.dirname(filename)) === 'media') {
        mediaObjects.push({ filename, name: path.basename(filename), size: stat.size })
      }
      if (!cleanFile(filename, stat.size, markers) ||
          path.basename(filename).toLowerCase().includes(files.prefix.toLowerCase())) ok = false
    })
    return ok
  }
  const privateRoot = path.join(root, 'private')
  const privateClear = clean('private')
  const validMedia = object =>
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.bin$/.test(object.name) &&
    object.size === MEDIA_BYTES + 2 * TAG_BYTES
  const activeMedia = mediaObjects.filter(object => path.dirname(path.dirname(object.filename)) === path.join(privateRoot, 'vault'))
  const stages = {
    PRIVATE_CIPHERTEXT_CLEAR: privateClear && privateDatabase,
    ORDINARY_DATABASE_CLEAR: clean('ordinary') && ordinaryDatabase,
    RENDERER_DISK_CLEAR: clean('browser') && clean('profile'),
    MANAGED_TWO_BLOCK_OBJECT: activeMedia.length === 1 && validMedia(activeMedia[0]),
    ORIGINALS_PRESERVED: [files.reference, files.pending, files.media].every(filename =>
      physicalFile(filename).size === (filename === files.media ? MEDIA_BYTES : Buffer.byteLength(files.body)) &&
      !cleanFile(filename, fs.statSync(filename).size, [Buffer.from(files.body)])),
  }
  if (backup) {
    const archive = path.join(privateRoot, 'archives', ARCHIVE_NAME)
    const archived = mediaObjects.filter(object => path.dirname(path.dirname(object.filename)) === archive)
    stages.BACKUP_CIPHERTEXT_ARCHIVE = privateClear && archived.length === 1 && validMedia(archived[0]) &&
      archived[0].name === activeMedia[0]?.name && fs.existsSync(path.join(archive, 'private.db')) &&
      fs.existsSync(path.join(archive, 'manifest.json'))
  }
  for (const [stage, ok] of Object.entries(stages)) output(stage, ok)
  return Object.values(stages).every(Boolean)
}

function probeSource() {
  let code = fs.readFileSync(path.join(base, 'probe.cjs'), 'utf8').replace(/\r\n/g, '\n')
  for (const [anchor, replacement] of [
    ["let stage = 'OWNERSHIP'", `let stage = 'OWNERSHIP'
const importChecks = require('./probe.cjs').createChecks({
  root, click, evaluate, sameFileURL, step, until, verify, visible, BrowserWindow
})`],
    ['return names.includes(name) ? deny : electron[api][name]', `if (api === 'dialog' && name === 'showOpenDialog') return importChecks.ifSyntheticPicker
        return names.includes(name) ? deny : electron[api][name]`],
    ["await step('HOST_BOOTSTRAP', () => {", "await step('HOST_BOOTSTRAP', () => {\n    importChecks.seed()"],
    ["await step('HOST_UNLOCKED_ISOLATION', contentIsolated)", `await step('HOST_UNLOCKED_ISOLATION', contentIsolated)
  await importChecks.exercise(privateWin, wiring.url)`],
    ["  await step('HOST_DISGUISE_LOCK', async () => {", `  await step('IMPORT_REOPENED_LIST', async () => {
    await importChecks.reopen(privateWin)
    await contentIsolated()
  })
  await step('HOST_DISGUISE_LOCK', async () => {`],
    ["['SOLO', 'COLD', 'HOST'].includes(phase)", "phase === 'HOST'"],
    ["}\n\nasync function main() {", `
  if (process.env.S03_IMPORT_BACKUP === '1') {
    const old = await open('unlock')
    await unlock(old, password)
    await step('BACKUP_CREATE_UI', () => importChecks.backup(old, password))
    let next
    await step('BACKUP_LOCKED_WINDOW', async () => {
      next = await findPrivate(wiring.url, 'unlock')
      verify(next !== old)
      await verifyPrivateBridge(next)
      await until(() => evaluate(next, async () =>
        document.querySelector('#status').textContent === '已制备加密备份。私密库已锁定。' &&
        (await window.privateLibrary.status()).unlocked === false))
    })
    await unlock(next, password)
    await step('BACKUP_REOPENED_LIST', async () => {
      await importChecks.reopen(next)
      verify(await evaluate(win, async () => (await window.electronAPI.privateLibraryLock()).ok === true))
      await until(() => next.isDestroyed())
      await contentIsolated()
    })
  }
}

async function main() {`],
    ['}, 55_000)', "}, process.env.S03_IMPORT_BACKUP === '1' ? 97_000 : 55_000)"],
  ]) code = extend(code, anchor, replacement)
  return code
}

module.exports = { createChecks, inspect, probeSource }
if (process.versions.electron && process.env.S03_IMPORT_PROBE === '1') {
  try {
    module._compile(probeSource(), __filename)
  } catch {
    require('electron').app.exit(1)
  }
}
