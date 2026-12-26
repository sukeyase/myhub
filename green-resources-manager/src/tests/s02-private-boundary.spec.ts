// @vitest-environment node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const require = createRequire(import.meta.url)
const boundary = require('../../electron/private/ordinary-boundary')
const { secureHandle } = require('../../electron/utils/ipc-gate')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
const { registerTrustedWebContents, unregisterTrustedWebContents } = require('../../electron/utils/trusted-webcontents')
const { createSourcePathEvaluator } = require('../../electron/services/library-source-policy')
const { createSaveDataBackup } = require('../../electron/services/save-data-backup')
const { createLanMedia } = require('../../electron/lan/lan-media')

let fixture: string
let vault: string
let ordinary: string
let secret: string
let normal: string

beforeEach(() => {
  fixture = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'grm-s02-boundary-')))
  vault = path.join(fixture, 'private')
  ordinary = path.join(fixture, 'ordinary')
  fs.mkdirSync(vault)
  fs.mkdirSync(ordinary)
  secret = path.join(vault, 'sample.mp3')
  normal = path.join(ordinary, 'sample.mp3')
  for (const file of [secret, normal]) fs.writeFileSync(file, 'ID3PRIVATE_CANARY_7429')
})

afterEach(() => {
  boundary.clearPrivateBoundaryForTest()
  fs.rmSync(fixture, { recursive: true, force: true })
})

const install = () => boundary.installPrivateBoundary({ root: vault, ordinaryRoots: [ordinary] })

test('registration rejects overlap in both directions, including canonical aliases', () => {
  const alias = path.join(fixture, 'alias')
  fs.symlinkSync(vault, alias, 'junction')
  for (const root of [fixture, vault, path.join(vault, 'future'), alias]) {
    expect(() => boundary.installPrivateBoundary({ root: vault, ordinaryRoots: [root] })).toThrow()
  }
  install()
  expect(() => boundary.installPrivateBoundary({ root: path.join(fixture, 'other'), ordinaryRoots: [ordinary] })).toThrow()
  expect(boundary.isPrivatePath(secret)).toBe(true)
  expect(boundary.isPrivatePath(normal)).toBe(false)
})

test('protects file URLs, junctions, hard links and missing descendants', () => {
  const alias = path.join(fixture, 'alias')
  fs.symlinkSync(vault, alias, 'junction')
  const hard = path.join(ordinary, 'hard.mp3')
  fs.linkSync(secret, hard)
  install()
  for (const candidate of [pathToFileURL(secret).href, path.join(alias, 'future', 'media'), hard]) {
    expect(boundary.isPrivatePath(candidate)).toBe(true)
  }
  expect(boundary.isPrivatePath(fixture)).toBe(false)
  expect(boundary.isPrivatePath(fixture, { includeAncestors: true })).toBe(true)
  if (process.platform === 'win32') {
    expect(boundary.isPrivatePath(secret.toUpperCase())).toBe(true)
    expect(boundary.isPrivatePath(secret + ':alternate')).toBe(true)
  }
})

test('gate hides protected values and destructive parent paths while retaining sender authorization', async () => {
  install()
  configureSenderValidation({ isDev: true, devOrigin: 'http://localhost:5173' })
  const sender = { id: 7429 }
  registerTrustedWebContents(sender, 'main')
  const event = { sender, senderFrame: { parent: null, url: 'http://localhost:5173/' } }
  const handler = vi.fn(() => 'normal result')
  let invoke!: (event: object, input: unknown) => unknown
  secureHandle({ handle: (_channel: string, fn: typeof invoke) => { invoke = fn } }, 'compress-file', handler)
  try {
    for (const input of [new Map([['target', [pathToFileURL(secret).href]]]), { nested: [{ target: fixture }] }]) {
      expect(await invoke(event, input)).toMatchObject({ code: 'UNAUTHORIZED' })
    }
    expect(await invoke({ ...event, sender: { id: sender.id } }, normal)).toMatchObject({ code: 'UNAUTHORIZED' })
    expect(handler).not.toHaveBeenCalled()
    expect(await invoke(event, { nested: [{ target: normal }] })).toBe('normal result')
  } finally {
    unregisterTrustedWebContents(sender)
  }
})

test('source rules cannot grant ordinary traversal of the vault or aggregation of its parent', async () => {
  install()
  const evaluate = createSourcePathEvaluator([{ path: fixture, mode: 'general' }])
  expect(await evaluate(secret)).toMatchObject({ traversable: false, disposition: 'protected' })
  expect(await evaluate(fixture)).toMatchObject({ allowsAggregate: false })
  expect(await evaluate(normal)).toMatchObject({ disposition: 'general', allowsAggregate: true })
})

test('backup rejects protected source aliases and leaves protected sibling retention entries alone', async () => {
  const alias = path.join(fixture, 'alias')
  const numbered = path.join(fixture, 'ordinary_1')
  fs.mkdirSync(numbered)
  fs.renameSync(vault, path.join(numbered, 'private'))
  vault = path.join(numbered, 'private')
  fs.symlinkSync(vault, alias, 'junction')
  fs.writeFileSync(path.join(numbered, '.grm-backup.json'), JSON.stringify({
    format: 'grm-save-data-backup', version: 1, source: ordinary, number: 1,
  }))
  install()
  const backup = createSaveDataBackup()
  expect(await backup(alias, 1)).toMatchObject({ success: false })
  expect(await backup(fixture, 1)).toMatchObject({ success: false })
  expect(await backup(ordinary, 1)).toMatchObject({ success: true, backupNumber: 2 })
  expect(fs.readFileSync(path.join(vault, 'sample.mp3'), 'utf8')).toBe('ID3PRIVATE_CANARY_7429')
})

test('LAN checks the stored and the resolved paths without opening a protected media file', async () => {
  install()
  let source = normal
  let resolvedPath = secret
  const db = path.join(ordinary, 'fake.db')
  const media = createLanMedia({
    Database: class {
      prepare() { return { get: () => ({ jsonData: JSON.stringify({ resourceType: 'audio', resourcePath: source }) }) } }
      close() {}
    },
    resolveDatabasePath: () => db,
    resolveMediaPath: async () => ({ success: true, status: 'AVAILABLE', resolvedPath }),
  })
  const ref = { id: 'test', type: 'audio', databasePath: db }
  expect(await media.readMediaKind(ref)).toBeUndefined()
  resolvedPath = normal
  source = secret
  expect(await media.readMediaKind(ref)).toBeUndefined()
  source = normal
  expect(await media.readMediaKind(ref)).toBe('audio')
})
test('ordinary IPC handles search prose, opaque payloads, and a batch of ordinary candidates', async () => {
  install()
  configureSenderValidation({ isDev: true })
  const sender = { id: 7430 }
  registerTrustedWebContents(sender, 'main')
  const event = { sender, senderFrame: { parent: null, url: 'http://localhost:5173/' } }
  function wrap(channel: string) {
    let invoke!: (...args: unknown[]) => unknown
    secureHandle({ handle: (_channel: string, fn: typeof invoke) => { invoke = fn } }, channel, () => 'ordinary')
    return (...args: unknown[]) => invoke(event, ...args)
  }
  const realLstat = fs.promises.lstat
  const inspect = vi.spyOn(fs.promises, 'lstat')
  try {
    const search = wrap('ordinary-search')
    expect(await search('camera/lens', { query: '/an intentionally long search\nsecond line' })).toBe('ordinary')
    expect(await search({ body: 'intro\ndata:image/png;base64,AAAA/ABCD==', query: pathToFileURL(secret).href })).toBe('ordinary')
    expect(inspect).not.toHaveBeenCalled()
    expect(await wrap('write-json-file')(normal, { title: secret, prose: 'camera/lens' })).toBe('ordinary')
    expect(await wrap('check-files-exist')(Array.from({ length: 130 }, (_, index) => path.join(ordinary, 'media-' + index)))).toBe('ordinary')
    if (process.platform === 'win32') {
      const offline = path.parse(fixture).root.toUpperCase() === 'Z:\\' ? 'Y:' : 'Z:'
      inspect.mockImplementation((file, ...rest) => typeof file === 'string' && file.startsWith(offline)
        ? Promise.reject(Object.assign(new Error('fixture offline'), { code: 'ENODEV' }))
        : Reflect.apply(realLstat, fs.promises, [file, ...rest]))
      expect(await wrap('check-files-exist')([offline + '\\unavailable\\movie.mp3'])).toBe('ordinary')
    }
  } finally {
    inspect.mockRestore()
    unregisterTrustedWebContents(sender)
  }
})

test('archive preflight rejects nested links without rejecting ordinary source directories', async () => {
  install()
  configureSenderValidation({ isDev: true })
  const sender = { id: 7431 }
  registerTrustedWebContents(sender, 'main')
  const event = { sender, senderFrame: { parent: null, url: 'http://localhost:5173/' } }
  const handler = vi.fn(() => 'ordinary')
  let invoke!: (...args: unknown[]) => unknown
  secureHandle({ handle: (_channel: string, fn: typeof invoke) => { invoke = fn } }, 'compress-file', handler)
  const archive = path.join(ordinary, 'output.zip')
  try {
    expect(await invoke(event, ordinary, archive)).toBe('ordinary')
    fs.symlinkSync(vault, path.join(ordinary, 'nested'), 'junction')
    expect(await invoke(event, ordinary, archive)).toMatchObject({ code: 'UNAUTHORIZED' })
    expect(handler).toHaveBeenCalledTimes(1)
  } finally {
    unregisterTrustedWebContents(sender)
  }
})
test('a pet sender still needs both channel permission and a safe path', async () => {
  install()
  configureSenderValidation({ isDev: true })
  const sender = { id: 7432 }
  registerTrustedWebContents(sender, 'pet')
  const event = { sender, senderFrame: { parent: null, url: 'http://localhost:5173/pet.html' } }
  const handler = vi.fn(() => 'ordinary')
  let invoke!: (...args: unknown[]) => unknown
  const ipc = { handle: (_channel: string, fn: typeof invoke) => { invoke = fn } }
  try {
    secureHandle(ipc, 'read-text-file', handler)
    expect(await invoke(event, normal)).toMatchObject({ code: 'UNAUTHORIZED' })
    secureHandle(ipc, 'read-text-file', handler, { allowedRoles: ['pet'], deny: () => ({ rejected: true }) })
    expect(await invoke(event, secret)).toEqual({ rejected: true })
    expect(await invoke(event, normal)).toBe('ordinary')
    expect(handler).toHaveBeenCalledTimes(1)
  } finally {
    unregisterTrustedWebContents(sender)
  }
})
