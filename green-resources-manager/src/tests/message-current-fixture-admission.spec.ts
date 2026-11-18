import { createRequire } from 'node:module'
import * as path from 'node:path'
import { runInNewContext } from 'node:vm'
import { URL } from 'node:url'
import { describe, expect, it } from 'vitest'

const requireFromSpec = createRequire(path.resolve(process.cwd(), 'src/tests/message-current-fixture-admission.spec.cjs'))
const DRIVER_PATH = requireFromSpec.resolve('../../scripts/round23-message-center-r4-visual.cjs')
const harness: any = requireFromSpec(DRIVER_PATH)
const runnerFs: any = requireFromSpec('node:fs')
const APP_ROOT = path.resolve(path.dirname(DRIVER_PATH), '..')
const PAGE_SOURCE_PATH = path.resolve(APP_ROOT, 'src/pages/MessageCenterView.vue')
const MODULE_SCRIPT_SELECTOR = 'script[type="module"][src]'
const STORAGE_KEY = 'notificationMessages'
const FIXTURES = harness.FIXTURES

function readCurrentPageSource(): string {
  return runnerFs.readFileSync(PAGE_SOURCE_PATH, 'utf8')
}

function samePath(left: string, right: string): boolean {
  return path.resolve(left).replace(/[\\/]+$/u, '').toLowerCase() ===
    path.resolve(right).replace(/[\\/]+$/u, '').toLowerCase()
}

function isAtOrBelow(parent: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate))
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
}

function fixtureStat(kind: 'directory' | 'file') {
  return {
    isSymbolicLink: () => false,
    isDirectory: () => kind === 'directory',
    isFile: () => kind === 'file',
    attributes: 0,
  }
}

function makeReadOnlyFs(sourceText: string) {
  const calls = { realpath: [] as string[], lstat: [] as string[], reads: [] as string[] }
  const fsApi = {
    realpathSync(candidate: string) {
      const resolved = path.resolve(candidate)
      calls.realpath.push(resolved)
      return resolved
    },
    lstatSync(candidate: string) {
      const resolved = path.resolve(candidate)
      calls.lstat.push(resolved)
      if (samePath(resolved, PAGE_SOURCE_PATH)) return fixtureStat('file')
      if (isAtOrBelow(resolved, PAGE_SOURCE_PATH)) return fixtureStat('directory')
      const error: any = new Error('controlled source fixture path is unavailable')
      error.code = 'ENOENT'
      throw error
    },
    readFileSync(candidate: string, encoding?: string) {
      const resolved = path.resolve(candidate)
      calls.reads.push(resolved)
      if (!samePath(resolved, PAGE_SOURCE_PATH)) throw new Error('source factory attempted an out-of-scope read')
      return encoding === 'utf8' || encoding === 'utf-8' ? sourceText : Buffer.from(sourceText, 'utf8')
    },
  }
  return { fsApi, calls }
}

async function createOwnedProof(sourceText = readCurrentPageSource()) {
  const seam = makeReadOnlyFs(sourceText)
  const handle = harness.createCurrentMessageSourceProof({ fsApi: seam.fsApi, pathApi: path })
  const location = new URL(harness.EXPECTED_APP_ROOT_URL)
  const fetchCalls: Array<{ input: string; cache: string | undefined }> = []
  const queryCalls: string[] = []
  const document = {
    documentElement: { lang: 'zh-CN' },
    querySelectorAll(selector: string) {
      queryCalls.push(selector)
      if (selector !== MODULE_SCRIPT_SELECTOR) return []
      return [{ getAttribute: (name: string) => name === 'src' ? '/src/main.ts' : null }]
    },
  }
  const context: any = {
    URL,
    document,
    location,
    fetch: async (input: string, init?: { cache?: string }) => {
      fetchCalls.push({ input, cache: init?.cache })
      return {
        status: 200,
        text: async () => sourceText,
      }
    },
  }
  const proofExpression = harness.currentPageProofExpression(handle)
  const observation = await runInNewContext(proofExpression, context)
  const proof = harness.assertCurrentOwnedPageProof(observation, handle)
  return { handle, proof, sourceText, seam, location, fetchCalls, queryCalls, proofExpression }
}

function createStorage(initial: Array<[string, string]> = []) {
  const values = new Map<string, string>(initial)
  const calls = {
    get: [] as string[],
    set: [] as Array<{ key: string; value: string }>,
    clear: 0,
    remove: [] as string[],
  }
  const api = {
    getItem(key: string) {
      calls.get.push(key)
      return values.has(key) ? values.get(key) as string : null
    },
    setItem(key: string, value: string) {
      const saved = String(value)
      calls.set.push({ key, value: saved })
      values.set(key, saved)
    },
    clear() {
      calls.clear += 1
      values.clear()
    },
    removeItem(key: string) {
      calls.remove.push(key)
      values.delete(key)
    },
  }
  return {
    api,
    calls,
    read(key: string) {
      return values.has(key) ? values.get(key) as string : null
    },
  }
}

async function runInjection(expression: string, location: URL, storage: ReturnType<typeof createStorage>) {
  return await runInNewContext(expression, { URL, location, localStorage: storage.api })
}

function assertInjectionApiExists() {
  expect(typeof harness.currentFixtureInjectionExpression).toBe('function')
}

function expectStorageUntouched(storage: ReturnType<typeof createStorage>) {
  expect(storage.calls).toEqual({ get: [], set: [], clear: 0, remove: [] })
}

function cloneFixedFixtures() {
  return FIXTURES.map((fixture: any) => ({ ...fixture }))
}

describe('Message Center current fixture admission API', () => {
  it('injects the three fixed unread fixtures from a current same-handle page proof exactly once', async () => {
    const owned = await createOwnedProof()
    expect(owned.seam.calls.reads).toEqual([PAGE_SOURCE_PATH])
    expect(owned.fetchCalls).toEqual([{
      input: '/src/pages/MessageCenterView.vue?raw',
      cache: 'no-store',
    }])
    expect(owned.queryCalls).toEqual([MODULE_SCRIPT_SELECTOR])

    assertInjectionApiExists()
    const storage = createStorage()
    const expression = harness.currentFixtureInjectionExpression(owned.proof, owned.handle)
    const result: any = await runInjection(expression, owned.location, storage)
    const serialized = JSON.stringify(FIXTURES)

    expect(result).toMatchObject({
      accepted: true,
      origin: harness.EXPECTED_ORIGIN,
      key: STORAGE_KEY,
      writeCount: 1,
      ids: FIXTURES.map((fixture: any) => fixture.id),
      unreadCount: 3,
    })
    expect(storage.calls.get).toEqual([STORAGE_KEY, STORAGE_KEY])
    expect(storage.calls.set).toEqual([{ key: STORAGE_KEY, value: serialized }])
    expect(JSON.parse(storage.read(STORAGE_KEY) as string)).toEqual(FIXTURES)
    expect(storage.calls.clear).toBe(0)
    expect(storage.calls.remove).toEqual([])
  })

  it('rejects null, legacy, forged, copied, spread, inherited, and accessor proofs before expression or storage access', async () => {
    const owned = await createOwnedProof()
    assertInjectionApiExists()
    const getterReads = { verified: 0 }
    const accessorProof = Object.create(null)
    Object.defineProperty(accessorProof, 'verified', {
      enumerable: true,
      get() {
        getterReads.verified += 1
        throw new Error('proof getter must not execute')
      },
    })
    const legacyProof = Object.freeze({
      verified: true,
      currentSourceVerified: true,
      appRoot: harness.OWNED_APP_ROOT,
      url: harness.EXPECTED_APP_ROOT_URL,
    })
    const forgedProof = Object.freeze({
      verified: true,
      currentSourceVerified: true,
      appRoot: harness.OWNED_APP_ROOT,
      url: harness.EXPECTED_APP_ROOT_URL,
      sourceMatchesCurrent: true,
    })
    const rejectedProofs = [
      { name: 'null', value: null },
      { name: 'legacy proof', value: legacyProof },
      { name: 'forged current-looking proof', value: forgedProof },
      { name: 'copied proof', value: Object.assign(Object.create(null), owned.proof) },
      { name: 'spread proof', value: { ...owned.proof } },
      { name: 'inherited proof', value: Object.create(owned.proof) },
      { name: 'accessor proof', value: accessorProof },
    ]

    for (const item of rejectedProofs) {
      const storage = createStorage()
      expect(() => harness.currentFixtureInjectionExpression(item.value, owned.handle), item.name).toThrow()
      expectStorageUntouched(storage)
    }
    expect(getterReads.verified).toBe(0)
  })

  it('rejects a proof paired with a different same-source handle or a forged handle before storage access', async () => {
    const sourceText = readCurrentPageSource()
    const first = await createOwnedProof(sourceText)
    const second = await createOwnedProof(sourceText)
    expect(first.handle).not.toBe(second.handle)
    expect(first.sourceText).toBe(second.sourceText)
    assertInjectionApiExists()

    const rejectedHandles = [
      { name: 'second genuine handle for the same source', value: second.handle },
      { name: 'spread handle', value: { ...first.handle } },
      { name: 'inherited handle', value: Object.create(first.handle) },
    ]
    for (const item of rejectedHandles) {
      const storage = createStorage()
      expect(() => harness.currentFixtureInjectionExpression(first.proof, item.value), item.name).toThrow()
      expectStorageUntouched(storage)
    }
  })

  it('rejects post-generation URL drift before reading storage and accepts only the canonical app root', async () => {
    assertInjectionApiExists()
    const invalidUrls = [
      { name: 'external origin', href: 'http://example.com/#/' },
      { name: 'non-root path', href: 'http://localhost:5173/subpath#/' },
      { name: 'query string', href: 'http://localhost:5173/?mode=other#/' },
      { name: 'credentials', href: 'http://user:pass@localhost:5173/#/' },
      { name: 'missing canonical hash', href: 'http://localhost:5173/' },
      { name: 'internal route', href: 'http://localhost:5173/#/messages' },
    ]

    for (const item of invalidUrls) {
      const owned = await createOwnedProof()
      const location = new URL(harness.EXPECTED_APP_ROOT_URL)
      const expression = harness.currentFixtureInjectionExpression(owned.proof, owned.handle)
      expect(location.href).toBe(harness.EXPECTED_APP_ROOT_URL)
      location.href = item.href
      const storage = createStorage()
      const result: any = await runInjection(expression, location, storage)

      expect(result.accepted, item.name).toBe(false)
      expectStorageUntouched(storage)
    }

    const canonical = await createOwnedProof()
    const canonicalLocation = new URL(harness.EXPECTED_APP_ROOT_URL)
    const canonicalExpression = harness.currentFixtureInjectionExpression(canonical.proof, canonical.handle)
    const canonicalStorage = createStorage()
    const canonicalResult: any = await runInjection(canonicalExpression, canonicalLocation, canonicalStorage)
    expect(canonicalResult.accepted).toBe(true)
    expect(canonicalStorage.calls.set).toHaveLength(1)
  })

  it('preserves an existing empty or empty-array key and refuses to overwrite after the first successful write', async () => {
    assertInjectionApiExists()
    for (const existingValue of ['', '[]']) {
      const owned = await createOwnedProof()
      const expression = harness.currentFixtureInjectionExpression(owned.proof, owned.handle)
      const storage = createStorage([[STORAGE_KEY, existingValue]])

      await expect(runInjection(expression, owned.location, storage)).rejects.toThrow()
      expect(storage.calls.get).toEqual([STORAGE_KEY])
      expect(storage.calls.set).toEqual([])
      expect(storage.read(STORAGE_KEY)).toBe(existingValue)
      expect(storage.calls.clear).toBe(0)
      expect(storage.calls.remove).toEqual([])
    }

    const owned = await createOwnedProof()
    const expression = harness.currentFixtureInjectionExpression(owned.proof, owned.handle)
    const storage = createStorage()
    const firstResult: any = await runInjection(expression, owned.location, storage)
    expect(firstResult.accepted).toBe(true)
    expect(storage.calls.set).toEqual([{ key: STORAGE_KEY, value: JSON.stringify(FIXTURES) }])
    const firstSavedValue = storage.read(STORAGE_KEY)

    await expect(runInjection(expression, owned.location, storage)).rejects.toThrow()
    expect(storage.calls.get).toEqual([STORAGE_KEY, STORAGE_KEY, STORAGE_KEY])
    expect(storage.calls.set).toHaveLength(1)
    expect(storage.read(STORAGE_KEY)).toBe(firstSavedValue)
    expect(storage.calls.clear).toBe(0)
    expect(storage.calls.remove).toEqual([])
  })

  it('rejects invalid fixed fixture count, schema, IDs, read state, and canonical fields before storage access', async () => {
    const owned = await createOwnedProof()
    assertInjectionApiExists()
    const wrongId = cloneFixedFixtures()
    wrongId[0].id = 'caller-selected-id'
    const readFixture = cloneFixedFixtures()
    readFixture[1].read = true
    const extraField = cloneFixedFixtures()
    extraField[0].unexpected = 'extra'
    const invalidType = cloneFixedFixtures()
    invalidType[0].type = 'warning'
    const nonCanonicalTimestamp = cloneFixedFixtures()
    nonCanonicalTimestamp[0].timestamp = '2026-09-20'
    const invalidContent = cloneFixedFixtures()
    invalidContent[0].content = ''
    const invalidCases = [
      { name: 'wrong fixture count', fixtures: FIXTURES.slice(0, 2) },
      { name: 'wrong fixed ID', fixtures: wrongId },
      { name: 'already-read record', fixtures: readFixture },
      { name: 'extra schema field', fixtures: extraField },
      { name: 'unsupported type', fixtures: invalidType },
      { name: 'non-canonical timestamp', fixtures: nonCanonicalTimestamp },
      { name: 'invalid content length', fixtures: invalidContent },
    ]

    for (const item of invalidCases) {
      const storage = createStorage()
      expect(harness.validateFixtures(item.fixtures).length, item.name).toBeGreaterThan(0)
      expect(() => harness.currentFixtureInjectionExpression(owned.proof, owned.handle, item.fixtures), item.name).toThrow()
      expectStorageUntouched(storage)
    }
  })
})
