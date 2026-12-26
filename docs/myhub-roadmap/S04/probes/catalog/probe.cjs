'use strict'

const fs = require('node:fs')
const { createRequire } = require('node:module')
const vm = require('node:vm')
const path = require('node:path')
const { extend } = require('../../../S03/probes/import/run.cjs')
const importPath = require.resolve('../../../S03/probes/import/probe.cjs')
const { probeSource: importProbe } = require(importPath)

function importFixtureSource() {
  let code = fs.readFileSync(importPath, 'utf8').replace(/\r\n/g, '\n')
  for (const [anchor, replacement] of [
    ["const ARCHIVE_NAME = 'probe-media'", `const ARCHIVE_NAME = 'probe-media'
const COVER_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4L+cmt+UOAApNAxKAzDJoAAAAAElFTkSuQmCC',
  'base64'
)`],
    ["media: source('media.mp4'),", "media: source('media.mp4'),\n    cover: source('cover.png'),"],
    ['fs.writeFileSync(files.media, media, { flag: \'wx\' })',
      "fs.writeFileSync(files.media, media, { flag: 'wx' })\n  fs.writeFileSync(files.cover, COVER_BYTES, { flag: 'wx' })"],
    ['[files.reference, files.pending, files.media, files.protectedFile]',
      '[files.reference, files.pending, files.media, files.protectedFile, files.cover]'],
    ['reopen(win) { return expectedRows(win, catalog(), 3, 0) },', `async importCover(win, url) {
      await importFile(win, url, files.cover, 'managed', 'general', { added: 1 })
      await expectedRows(win, [...catalog(), ['cover.png', '一般 · 加密副本']], 4, 0)
    },
    reopen(win) { return expectedRows(win, [...catalog(), ['cover.png', '一般 · 加密副本']], 4, 0) },`],
    ['MANAGED_TWO_BLOCK_OBJECT: activeMedia.length === 1 && validMedia(activeMedia[0]),',
      `MANAGED_TWO_BLOCK_OBJECT: activeMedia.filter(validMedia).length === 1,
    MANAGED_COVER_OBJECT: activeMedia.length === 2 &&
      activeMedia.filter(object =>
        /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\\.bin$/.test(object.name) &&
        object.size === COVER_BYTES.length + TAG_BYTES &&
        cleanFile(object.filename, object.size, [COVER_BYTES.subarray(0, 16)])
      ).length === 1,
    COVER_ORIGINAL_PRESERVED: physicalFile(files.cover).size === COVER_BYTES.length &&
      fs.readFileSync(files.cover).equals(COVER_BYTES),`],
  ]) code = extend(code, anchor, replacement)
  return code
}

function loadImportFixture() {
  const fixture = { exports: {} }
  const compile = vm.compileFunction(importFixtureSource(), ['require', 'module'], { filename: importPath })
  compile(createRequire(importPath), fixture)
  return fixture.exports
}

const { createChecks, inspect } = loadImportFixture()

function catalogChecks({ root, click, evaluate, step, until, verify, visible }) {
  const marker = 'S03_' + path.basename(root).slice(-32) + '_'
  const tag = marker + 'tag'
  const saved = marker + 'filter'
  let previous
  let privateRef
  let incognitoRetained

  async function open(win, expectedCount) {
    await until(() => visible(win, 'private-catalog-open'))
    verify(await click(win, '#private-catalog-open'))
    await until(() => visible(win, 'private-catalog'))
    await count(win, expectedCount)
  }

  function count(win, total) {
    return until(() => evaluate(win, total =>
      document.querySelector('#private-catalog-count').textContent === '共 ' + total + ' 项', total))
  }

  async function form(win, id, fields, confirmation) {
    verify(await evaluate(win, (id, fields, confirmation) => {
      const form = document.getElementById(id)
      const details = form.closest('details')
      if (details) details.open = true
      if (!form.getClientRects().length) return false
      for (const [name, value] of Object.entries(fields)) form.elements.namedItem(name).value = value
      const original = window.confirm
      let confirmed = false
      if (confirmation) window.confirm = message => {
        confirmed = message === confirmation
        return confirmed
      }
      try {
        form.requestSubmit()
      } finally {
        if (confirmation) window.confirm = original
      }
      return !confirmation || confirmed
    }, id, fields, confirmation))
  }

  function onlyReference(win, expected = []) {
    return until(() => evaluate(win, expected => {
      const rows = document.querySelectorAll('#private-catalog-results > li')
      return rows.length === 1 && rows[0].querySelector('strong')?.textContent.endsWith('_reference.txt') &&
        expected.every(text => rows[0].textContent.includes(text))
    }, expected))
  }

  async function savedFilter(win) {
    await until(() => evaluate(win, saved => [...document.querySelectorAll('#private-catalog-saved li > button')]
      .some(button => button.textContent === saved), saved))
    verify(await evaluate(win, saved => {
      const list = document.querySelector('#private-catalog-saved')
      list.closest('details').open = true
      const button = [...list.querySelectorAll('button')].find(item => item.textContent === saved)
      if (!button?.getClientRects().length) return false
      button.click()
      return true
    }, saved))
    await count(win, 1)
    await onlyReference(win, [tag, '已收藏'])
  }

  function blur(win, revealed, decoded = false) {
    return evaluate(win, (revealed, decoded) => {
      const control = document.querySelector('#private-catalog-reveal')
      const cover = document.querySelector('#private-catalog-results img')
      const isDecoded = !decoded || (cover && !cover.hidden && cover.getClientRects().length > 0 &&
        cover.complete && cover.naturalWidth === 2 && cover.naturalHeight === 1 &&
        cover.getAttribute('src')?.startsWith('data:image/jpeg;base64,'))
      return control.getAttribute('aria-pressed') === String(revealed) && cover && isDecoded &&
        getComputedStyle(cover).filter === (revealed ? 'none' : 'blur(12px)')
    }, revealed, decoded)
  }

  async function exercise(win) {
    // Opening a new tools session supersedes the prior session. Verify the bridge
    // first, then let the real catalog UI open and own its own session.
    await step('PRIVATE_CATALOG_BRIDGE', async () => {
      const control = await evaluate(win, async () => {
        const tools = window.privateLibrary.catalogTools
        const session = await tools({ action: 'session' })
        const request = (action, input = {}) => tools({
          action, sessionId: session.sessionId, libraryId: session.libraryId, ...input,
        })
        const result = await request('query', { filters: { keyword: 'reference.txt' }, page: 1, pageSize: 12 })
        const ref = result.items?.[0]?.ref
        if (session.scope !== 'private' || !result.ok || result.total !== 1 || ref?.libraryId !== session.libraryId) return
        const positive = await request('recordProgress', { ref, position: 21, duration: 100 })
        const listed = await request('continue')
        const enabled = await request('incognito', { enabled: true })
        const progress = await request('recordProgress', { ref, position: 74, duration: 100 })
        const feedback = await request('feedback', { ref, value: 'more' })
        const unchanged = await request('continue')
        const disabled = await request('incognito', { enabled: false })
        const baseline = value => value.ok && value.items?.length === 1 && value.items[0].position === 21
        return {
          ref,
          positive: positive.ok && positive.recorded === true && baseline(listed),
          suppressed: enabled.ok && enabled.enabled === true && progress.ok && progress.recorded === false &&
            feedback.ok && feedback.recorded === false && disabled.ok && disabled.enabled === false && baseline(unchanged),
        }
      })
      verify(control?.positive && control.suppressed)
      privateRef = control.ref
    })

    await step('PRIVATE_CATALOG_COVER_UI', async () => {
      await open(win, 4)
      await form(win, 'private-catalog-search', { keyword: 'cover.png' })
      await count(win, 1)
      await until(() => blur(win, false, true))
      verify(await click(win, '#private-catalog-reveal'))
      verify(await blur(win, true, true))
    })
    await step('PRIVATE_CATALOG_QUERY_UI', async () => {
      await form(win, 'private-catalog-search', { keyword: 'reference.txt' })
      await onlyReference(win)
    })
    await step('PRIVATE_CATALOG_TAG_FAVORITE_UI', async () => {
      verify(await click(win, '#private-catalog-results input[type=checkbox]'))
      await form(win, 'private-catalog-tags', { addTags: tag }, '更新已选 1 项的标签？')
      await onlyReference(win, [tag])
      await until(() => evaluate(win, () => document.querySelector('#private-catalog-status').textContent === '更改已保存。'))
      verify(await evaluate(win, () => {
        const favorite = [...document.querySelectorAll('#private-catalog-edit button')]
          .find(button => button.textContent === '收藏' && button.getClientRects().length)
        if (!favorite) return false
        favorite.click()
        return true
      }))
      await onlyReference(win, [tag, '已收藏'])
    })
    await step('PRIVATE_CATALOG_SAVED_FILTER_UI', async () => {
      await form(win, 'private-catalog-search', { keyword: '', includeTags: tag })
      await onlyReference(win, [tag, '已收藏'])
      await until(() => evaluate(win, () => document.querySelector('#private-catalog-status').textContent === ''))
      await form(win, 'private-catalog-save', { name: saved })
      await until(() => evaluate(win, saved => [...document.querySelectorAll('#private-catalog-saved button')]
        .some(button => button.textContent === saved), saved))
      await form(win, 'private-catalog-search', { keyword: 'nonmatch-probe', includeTags: '' })
      await count(win, 0)
      await savedFilter(win)
    })
    await step('PRIVATE_CATALOG_INCOGNITO_UI', async () => {
      verify(await evaluate(win, () => {
        const button = document.querySelector('#private-catalog-incognito')
        button.closest('details').open = true
        button.click()
        return true
      }))
      await until(() => evaluate(win, () =>
        document.querySelector('#private-catalog-incognito').getAttribute('aria-pressed') === 'true' &&
        document.querySelector('#private-catalog-edit .catalog-progress button')?.disabled === true))
    })
    await step('PRIVATE_CATALOG_SESSION_CONTROL', async () => {
      const outcome = await evaluate(win, async () => {
        const tools = window.privateLibrary.catalogTools
        const session = await tools({ action: 'session' })
        if (!session.ok) return
        const request = (handle, action, input = {}) => tools({
          action, sessionId: handle.sessionId, libraryId: handle.libraryId, ...input,
        })
        // Read without changing the flag, immediately after replacing the UI's handle.
        const retained = await request(session, 'incognito')
        const enabled = await request(session, 'incognito', { enabled: true })
        const next = await tools({ action: 'session' })
        if (!next.ok) return
        const retainedAgain = await request(next, 'incognito')
        const replay = await request(session, 'query')
        const rearmed = await request(next, 'incognito', { enabled: true })
        return {
          session: next,
          distinct: session.sessionId !== next.sessionId,
          revoked: replay?.ok === false && replay.code === 'CATALOG_SESSION_ENDED' &&
            Object.keys(replay).sort().join(',') === 'code,ok',
          armed: enabled.ok && enabled.enabled === true && rearmed.ok && rearmed.enabled === true,
          retained: retained.ok && retained.enabled === true && retainedAgain.ok && retainedAgain.enabled === true,
        }
      })
      const session = outcome?.session
      verify(session?.scope === 'private' && session.libraryId === privateRef.libraryId &&
        session.sessionId && outcome.distinct && outcome.revoked && outcome.armed)
      previous = { sessionId: session.sessionId, libraryId: session.libraryId }
      incognitoRetained = outcome.retained
    })
  }

  async function idleSelection(win, minutes) {
    return evaluate(win, minutes => {
      const select = document.querySelector('#private-idle')
      const save = document.querySelector('#private-idle-save')
      return [select, save].every(control => control?.getClientRects().length > 0 && !control.disabled) &&
        select.value === String(minutes)
    }, minutes)
  }

  async function saveIdle(win) {
    await until(() => idleSelection(win, 5))
    verify(await evaluate(win, () => {
      const select = document.querySelector('#private-idle')
      select.value = '15'
      select.dispatchEvent(new Event('change', { bubbles: true }))
      return select.value === '15' && !document.querySelector('#status').textContent.includes('已保存')
    }))
    await commitIdle(win)
    verify(await idleSelection(win, 15))
  }

  async function commitIdle(win) {
    verify(await click(win, '#private-idle-save'))
    await until(() => evaluate(win, () => document.querySelector('#status').textContent.includes('已保存')))
  }

  async function expireIdle(win) {
    let closed
    let started
    await step('PRIVATE_IDLE_ONE_MINUTE_UI', async () => {
      await idleRestored(win)
      verify(await evaluate(win, () => {
        const select = document.querySelector('#private-idle')
        select.value = '1'
        select.dispatchEvent(new Event('change', { bubbles: true }))
        return select.value === '1' && !document.querySelector('#status').textContent.includes('已保存')
      }))
      closed = new Promise(resolve => win.once('closed', () => resolve(performance.now())))
      started = performance.now()
      await commitIdle(win)
      verify(await idleSelection(win, 1))
    })
    await step('PRIVATE_IDLE_CLOSED_60_TO_70_SECONDS', async () => {
      // Observe the main-process event without sending activity or polling the renderer.
      const elapsed = (await closed) - started
      verify(elapsed >= 59_999 && elapsed <= 70_000 && win.isDestroyed())
    })
  }

  async function idleLocked(win, attempt = 1) {
    verify(await evaluate(win, async minutes => {
      const api = window.privateLibrary
      const result = await api.setIdleMinutes(minutes)
      const state = await api.status()
      return result?.ok === false && result.code === 'PRIVATE_LOCKED' &&
        Object.keys(result).sort().join(',') === 'code,ok' &&
        state.ok === true && state.unlocked === false && !('idleMinutes' in state) &&
        ['#private-idle', '#private-idle-save'].every(selector =>
          document.querySelector(selector)?.getClientRects().length === 0)
    }, attempt))
  }

  async function idleRestored(win) {
    await until(() => idleSelection(win, 15))
  }

  async function rejectedWhileLocked(win) {
    verify(await evaluate(win, async previous => {
      const tools = window.privateLibrary.catalogTools
      for (const input of [{ action: 'session' }, { ...previous, action: 'query' }]) {
        const result = await tools(input)
        if (result?.ok !== false || result.code !== 'PRIVATE_LOCKED' ||
            Object.keys(result).sort().join(',') !== 'code,ok') return false
      }
      return document.querySelector('#private-catalog-open').hidden
    }, previous))
  }

  async function reopen(win) {
    verify(await evaluate(win, async previous => {
      const tools = window.privateLibrary.catalogTools
      const current = await tools({ action: 'session' })
      const replay = await tools({ ...previous, action: 'query' })
      const incognito = await tools({ action: 'incognito', sessionId: current.sessionId, libraryId: current.libraryId })
      return incognito.ok && incognito.enabled === false && current.ok && current.libraryId === previous.libraryId && current.sessionId !== previous.sessionId &&
        replay?.ok === false && replay.code === 'CATALOG_SESSION_ENDED' && Object.keys(replay).sort().join(',') === 'code,ok'
    }, previous))
    await open(win, 4)
    verify(await evaluate(win, () =>
      document.querySelector('#private-catalog-incognito').getAttribute('aria-pressed') === 'false'))
    await form(win, 'private-catalog-search', { keyword: 'cover.png' })
    await count(win, 1)
    await until(() => blur(win, false, true))
    await savedFilter(win)
  }

  async function ordinary(win) {
    await step('PUBLIC_CATALOG_OPEN_UI', async () => {
      verify(await evaluate(win, () => { location.hash = '/novels'; return true }))
      const selector = '[data-testid="catalog-open"]'
      await until(() => evaluate(win, selector => document.querySelector(selector)?.getClientRects().length > 0, selector))
      verify(await click(win, selector))
      await until(() => evaluate(win, () => {
        const panel = document.querySelector('[data-testid="catalog-workspace"]')
        return Boolean(panel?.querySelector('[data-testid="catalog-results"][aria-busy="false"]') &&
          panel.textContent.includes('没有符合条件的资源') && !panel.textContent.includes('PRIVATE_CANARY_7429'))
      }))
    })
    await step('PUBLIC_CATALOG_FOREIGN_DENIAL', async () => {
      verify(await evaluate(win, async (foreign, privateSession) => {
        const tools = window.electronAPI.catalogTools
        const session = await tools({ action: 'session' })
        const request = (action, input = {}) => tools({
          action, sessionId: session.sessionId, libraryId: session.libraryId, ...input,
        })
        const query = await request('query')
        const saved = await request('savedFilters')
        const control = await request('saveFilter', { name: 'ordinary-probe-filter', filters: { keyword: 'ordinary-control' } })
        const listed = await request('savedFilters')
        const stored = listed.items?.find(item => item.name === 'ordinary-probe-filter')
        const removed = stored && await request('deleteFilter', { filterId: stored.id })
        const rejected = result => result?.ok === false && typeof result.code === 'string' &&
          Object.keys(result).sort().join(',') === 'code,ok'
        return session.ok && session.scope === 'public' && session.libraryId !== foreign.libraryId &&
          query.ok && query.total === 0 && query.items?.length === 0 && saved.ok && saved.items?.length === 0 &&
          control.ok && listed.ok && stored?.filters?.keyword === 'ordinary-control' && removed?.ok &&
          rejected(await tools({ ...privateSession, action: 'query' })) &&
          rejected(await request('batchTags', { refs: [foreign], addTags: ['ordinary-control'], removeTags: [] })) &&
          rejected(await request('incognito', { enabled: true })) &&
          typeof window.privateLibrary === 'undefined'
      }, privateRef, previous))
    })
  }

  function verifyIncognitoRetention() {
    verify(incognitoRetained === true)
  }

  return { exercise, saveIdle, idleLocked, idleRestored, expireIdle, idleSelection, rejectedWhileLocked, reopen, ordinary, verifyIncognitoRetention }
}

function probeSource() {
  let code = importProbe()
  for (const [anchor, replacement] of [
    ["let stage = 'OWNERSHIP'", `let stage = 'OWNERSHIP'
const catalog = require('./probe.cjs').catalogChecks({ root, click, evaluate, step, until, verify, visible })`],
    ['await importChecks.exercise(privateWin, wiring.url)', `await step('PRIVATE_IDLE_SAVE_UI', () => catalog.saveIdle(privateWin))
  await importChecks.exercise(privateWin, wiring.url)
  await step('MANAGED_COVER_IMPORT_UI', () => importChecks.importCover(privateWin, wiring.url))
  await catalog.exercise(privateWin)
  await catalog.ordinary(win)`],
    ["await step('HOST_REOPEN_LOCKED', async () => { privateWin = await open('unlock') })",
      `await step('HOST_REOPEN_LOCKED', async () => {
    privateWin = await open('unlock')
    await catalog.rejectedWhileLocked(privateWin)
  })
  await step('PRIVATE_IDLE_LOCKED', () => catalog.idleLocked(privateWin))`],
    ["await step('IMPORT_REOPENED_LIST', async () => {", `await step('PRIVATE_IDLE_REOPEN_UI', () => catalog.idleRestored(privateWin))
  await step('PRIVATE_CATALOG_REOPEN_UI', () => catalog.reopen(privateWin))
  await step('PRIVATE_CATALOG_LOCK_UI', async () => {
    verify(await visible(privateWin, 'lock'))
    verify(await click(privateWin, '#lock'))
    await until(() => privateWin.isDestroyed())
    await contentIsolated()
    privateWin = await open('unlock')
    await catalog.rejectedWhileLocked(privateWin)
  })
  await step('PRIVATE_IDLE_RELOCKED', () => catalog.idleLocked(privateWin))
  await unlock(privateWin, password)
  await step('PRIVATE_IDLE_RESTORED_UI', () => catalog.idleRestored(privateWin))
  await step('IMPORT_REOPENED_LIST', async () => {`],
    ["}\n\nasync function main() {", `  await step('PRIVATE_CATALOG_INCOGNITO_REFRESH', catalog.verifyIncognitoRetention)
  if (process.env.S04_IDLE_EXPIRY === '1') {
    watchdog.refresh()
    await step('PRIVATE_IDLE_EXPIRY_OPEN', async () => { privateWin = await open('unlock') })
    await unlock(privateWin, password)
    await catalog.expireIdle(privateWin)
    await step('PRIVATE_IDLE_EXPIRED_LOCKED', async () => {
      await contentIsolated()
      privateWin = await open('unlock')
      await catalog.idleLocked(privateWin, 15)
      await catalog.rejectedWhileLocked(privateWin)
    })
    await unlock(privateWin, password)
    await step('PRIVATE_IDLE_ONE_MINUTE_RESTORED', async () => {
      await until(() => catalog.idleSelection(privateWin, 1))
      verify(await click(privateWin, '#lock'))
      await until(() => privateWin.isDestroyed())
      await contentIsolated()
    })
  }
}

async function main() {`],
    ["process.env.S03_IMPORT_BACKUP === '1' ? 97_000 : 55_000", '95_000'],
  ]) code = extend(code, anchor, replacement)
  return code
}

module.exports = { catalogChecks, createChecks, importFixtureSource, inspect, probeSource }
if (process.versions.electron && process.env.S04_CATALOG_PROBE === '1') {
  try {
    module._compile(probeSource(), __filename)
  } catch {
    require('electron').app.exit(1)
  }
}
