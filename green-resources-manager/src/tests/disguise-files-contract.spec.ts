import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import disguiseManager from '../utils/DisguiseManager'

vi.mock('../utils/themeRuntime', () => ({
  resolveCover: (_kind: string, { themeId }: any) => `fallback:${themeId}`,
  themePackForAppearance: () => 'a',
}))
const require = createRequire(import.meta.url)
const dataRoot = require('../../electron/utils/data-root')
const trusted = require('../../electron/utils/trusted-webcontents')
const validation = require('../../electron/utils/validate-sender-frame')
const Module = require('module')
const mediaId = require.resolve('../../electron/ipc/media-handlers')
let root: string
let read: (event?: any) => Promise<any>
let event: any
const originalResources = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
const savedEnv = { temporary: process.env.GRM_TEMP_DATA_ROOT, smoke: process.env.GRM_SMOKE_TEST }
const originalApi = window.electronAPI

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'disguise-contract-资源 # '))
  delete process.env.GRM_TEMP_DATA_ROOT
  delete process.env.GRM_SMOKE_TEST
  dataRoot.configureDataRoot({ platform: 'linux', isPackaged: true, userData: path.join(root, 'user') })
  Object.defineProperty(process, 'resourcesPath', { configurable: true, value: path.join(root, 'install', 'resources') })
  const originalLoad = Module._load
  delete require.cache[mediaId]
  Module._load = function(request: string, ...args: any[]) {
    if (request === 'electron') return { shell: {} }
    return originalLoad.call(this, request, ...args)
  }
  try {
    const handlers = new Map<string, any>()
    require(mediaId).registerIpcHandlers({ handle: (name: string, handler: any) => handlers.set(name, handler) }, {})
    read = handlers.get('read-disguise-images')
  } finally { Module._load = originalLoad }
  const sender = { id: 710, isDestroyed: () => false }
  trusted.registerTrustedWebContents(sender, 'main')
  const page = path.join(root, 'app', 'index.html')
  validation.configureSenderValidation({ isDev: false, indexPath: page })
  event = { sender, senderFrame: { parent: null, url: pathToFileURL(page).href } }
  window.electronAPI = { readDisguiseImages: () => read(event), getAppRootPath: vi.fn(() => { throw new Error('Must not reconstruct URLs') }) } as any
})
afterEach(() => {
  window.electronAPI = originalApi
  trusted.clearTrustedWebContents()
  validation.configureSenderValidation({ isDev: false, indexPath: null })
  dataRoot.configureDataRoot(null)
  if (originalResources) Object.defineProperty(process, 'resourcesPath', originalResources)
  else delete (process as any).resourcesPath
  for (const [key, value] of [['GRM_TEMP_DATA_ROOT', savedEnv.temporary], ['GRM_SMOKE_TEST', savedEnv.smoke]]) {
    if (value === undefined) delete process.env[key!]
    else process.env[key!] = value
  }
  delete require.cache[mediaId]
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
})
function writeImage(directory: string) {
  fs.mkdirSync(directory, { recursive: true })
  const filename = process.platform === 'win32' ? '封面 with spaces #%.png' : '封面 with spaces #?%.png'
  fs.writeFileSync(path.join(directory, filename), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9S8AAAAASUVORK5CYII=', 'base64'))
  return path.join(directory, filename)
}
describe('optional disguise handler to renderer contract', () => {
  it('creates only writable Linux customization when absent and retains cover/text fallback', async () => {
    const result = await read(event)
    expect(result).toMatchObject({ success: true, images: [], imageUrls: [], texts: [], directory: path.join(root, 'user', 'disguise') })
    expect(fs.existsSync(path.join(root, 'install'))).toBe(false)
    await disguiseManager.reload()
    expect(await disguiseManager.getRandomDisguiseImage('private', 'd')).toBe('fallback:d')
    expect(disguiseManager.getDefaultDisguiseTexts()).toContain(await disguiseManager.getRandomDisguiseText())
  })
  it('returns the exact escaped native URL from enumeration through the renderer', async () => {
    const directory = path.join(root, 'user', 'disguise')
    const image = writeImage(directory)
    fs.writeFileSync(path.join(directory, 'disguise.txt'), '\n自定义文字\r\n  second  \n')
    fs.mkdirSync(path.join(directory, 'directory.png'))
    if (process.platform !== 'win32') fs.symlinkSync(image, path.join(directory, 'symlink.png'))
    const result = await read(event)
    expect(result.images).toEqual([path.basename(image)])
    expect(result.texts).toEqual(['自定义文字', 'second'])
    await disguiseManager.reload()
    const url = await disguiseManager.getRandomDisguiseImage('private')
    expect(url).toBe(result.imageUrls[0])
    expect(fileURLToPath(url)).toBe(image)
    expect(new URL(url).hash).toBe('')
    expect(new URL(url).search).toBe('')
    expect(window.electronAPI.getAppRootPath).not.toHaveBeenCalled()
  })
  it('uses an optional installed directory read-only until a user override exists', async () => {
    const bundled = writeImage(path.join(root, 'install', 'disguise'))
    const mkdir = vi.spyOn(fs, 'mkdirSync')
    expect((await read(event)).imageUrls).toEqual([pathToFileURL(bundled).href])
    expect(mkdir).not.toHaveBeenCalled()
    mkdir.mockRestore()
    fs.mkdirSync(path.join(root, 'user', 'disguise'), { recursive: true })
    expect((await read(event)).imageUrls).toEqual([])
  })
  it('keeps temporary/smoke roots isolated and refuses smoke without a temporary root', async () => {
    writeImage(path.join(root, 'install', 'disguise'))
    process.env.GRM_TEMP_DATA_ROOT = path.join(root, 'isolated')
    process.env.GRM_SMOKE_TEST = '1'
    expect(await read(event)).toMatchObject({ success: true, images: [], directory: path.join(root, 'isolated', 'disguise') })
    delete process.env.GRM_TEMP_DATA_ROOT
    expect(await read(event)).toMatchObject({ success: false, images: [] })
  })
  it.each([{ platform: 'win32', isPackaged: true }, { platform: 'linux', isPackaged: false }])('retains cwd customization selection for %j', async runtime => {
    dataRoot.configureDataRoot(runtime)
    vi.spyOn(process, 'cwd').mockReturnValue(root)
    const image = writeImage(path.join(root, 'disguise'))
    expect(await read(event)).toMatchObject({ directory: path.join(root, 'disguise'), imageUrls: [pathToFileURL(image).href] })
  })
  it('does not accept a renderer directory override or an untrusted sender', async () => {
    const result = await (read as any)(event, '/etc')
    expect(result.directory).toBe(path.join(root, 'user', 'disguise'))
    expect(await read({ ...event, sender: { id: 710 } })).toMatchObject({ code: 'UNAUTHORIZED' })
  })
})
