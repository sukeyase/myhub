// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const require = createRequire(import.meta.url)
const validation = require('../../electron/utils/validate-sender-frame')
const trusted = require('../../electron/utils/trusted-webcontents')
const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
const page = '/opt/资源 Manager #1/dist/index.html'
const url = pathToFileURL(page).href
beforeEach(() => {
  Object.defineProperty(process, 'platform', { ...originalPlatform, value: 'linux' })
  trusted.clearTrustedWebContents()
  validation.configureSenderValidation({ isDev: false, indexPath: page })
})
afterEach(() => {
  Object.defineProperty(process, 'platform', originalPlatform)
  trusted.clearTrustedWebContents()
  validation.configureSenderValidation({ isDev: false, indexPath: null, pagesRoot: null })
})
describe('Linux exact local pages', () => {
  it('accepts a POSIX page with encoded Unicode, spaces, # and query/hash', () => {
    expect(validation.sameLocalPath(`${url}?title=hello#/home`, page)).toBe(true)
    expect(validation.sameLocalPath('file:///opt/app/a%3Fb.html', '/opt/app/a?b.html')).toBe(true)
  })
  it('preserves POSIX case and exact page boundaries', () => {
    expect(validation.sameLocalPath(url.replace('index.html', 'INDEX.HTML'), page)).toBe(false)
    expect(validation.sameLocalPath(url.replace('/dist/', '/other/'), page)).toBe(false)
    expect(validation.sameLocalPath(url, 'dist/index.html')).toBe(false)
    expect(validation.sameLocalPath('file:///C:/app/index.html', 'C:\\app\\index.html')).toBe(false)
  })
  it.each([
    'file://localhost/opt/app/index.html', 'file://server/opt/app/index.html',
    'file:////opt/app/index.html', 'file:/opt/app/index.html',
    'file:///opt/app/../app/index.html', 'file:///opt/./app/index.html',
    'file:///opt/app/%2e%2e/app/index.html', 'file:///opt%2fapp/index.html',
    'file:///opt%5capp/index.html', 'file:///opt/app/index%00.html',
    'file:///opt/app/%252e%252e/index.html', 'file:///opt/app/%zz.html',
    'file:///opt/app/index.html\0', 'file:///opt/app/in\ndex.html',
    'file:///opt\\app/index.html', 'https://example.com/opt/app/index.html',
  ])('rejects unsafe URL %s', candidate => {
    expect(validation.sameLocalPath(candidate, '/opt/app/index.html')).toBe(false)
  })
  it('loads video and pet URLs through their real native navigation checks', () => {
    const { buildVideoPageUrl, isAllowedVideoNavigation } = require('../../electron/window/video-window')
    const { isAllowedPetNavigation } = require('../../electron/window/pet-window')
    const video = '/opt/资源 #1/video-player.html'
    const videoUrl = buildVideoPageUrl(video, '/home/user/电影 #1.mp4', '标题?')
    expect(isAllowedVideoNavigation(videoUrl, video)).toBe(true)
    expect(new URL(videoUrl).searchParams.get('path')).toBe('/home/user/电影 #1.mp4')
    expect(isAllowedVideoNavigation(videoUrl.replace('video-player', 'VIDEO-PLAYER'), video)).toBe(false)
    expect(isAllowedPetNavigation(pathToFileURL('/opt/app/pet.html').href, false, '/opt/app/pet.html')).toBe(true)
    expect(isAllowedPetNavigation('file:///opt/app/PET.html', false, '/opt/app/pet.html')).toBe(false)
  })
  it('builds a blank-tab URL without turning path # or ? into navigation suffixes', () => {
    const Module = require('module')
    const originalLoad = Module._load
    const id = require.resolve('../../electron/window/tab-manager')
    delete require.cache[id]
    Module._load = function (request: string, ...args: any[]) {
      if (request === 'electron') return { app: { getAppPath: () => '/opt/资源 #1?' } }
      return originalLoad.call(this, request, ...args)
    }
    try {
      const tabs = require('../../electron/window/tab-manager')
      const manager = tabs.getTabManager(null, false)
      // Both packaged and development-layout candidates come from main process paths.
      expect(tabs.isAllowedTabUrl(pathToFileURL('/opt/资源 #1?/public/html/blank-tab.html').href, false)).toBe(true)
      expect(tabs.isAllowedTabUrl(pathToFileURL('/opt/资源 #1?/html/blank-tab.html').href, false)).toBe(true)
      for (const rejected of [
        'file:///tmp/blank-tab.html', 'file://server/share/blank-tab.html',
        'file://localhost/opt/app/blank-tab.html', 'file:///tmp/%zz/blank-tab.html',
        'file:///opt/app/%2e%2e/blank-tab.html',
        pathToFileURL('/opt/资源 #1?/public/html/BLANK-TAB.HTML').href,
      ]) {
        expect(() => tabs.isAllowedTabUrl(rejected, false)).not.toThrow()
        expect(tabs.isAllowedTabUrl(rejected, false)).toBe(false)
      }
      const blank = new URL(manager.createBlankTarget())
      expect(decodeURIComponent(blank.pathname)).toBe('/opt/资源 #1?/public/html/blank-tab.html')
      expect(blank.hash).toBe('')
      expect(blank.search).toBe('')
      require('../../electron/window/tab-manager').resetTabManager()
    } finally {
      Module._load = originalLoad
      delete require.cache[id]
    }
  })
  it('keeps the Windows parser and native Windows comparison unchanged', () => {
    expect(validation.sameWindowsPath('file:///C:/APP/index.html', 'C:\\app\\index.html')).toBe(true)
    Object.defineProperty(process, 'platform', { ...originalPlatform, value: 'win32' })
    expect(validation.sameLocalPath('file:///C:/APP/index.html', 'C:\\app\\index.html')).toBe(true)
    expect(validation.sameLocalPath(url, page)).toBe(false)
    expect(validation.sameLocalPath('file:///C:/app/../app/index.html', 'C:\\app\\index.html')).toBe(false)
  })
  it('authorizes only the registered sender, top frame and bound page', () => {
    const sender = { id: 999, isDestroyed: () => false }
    trusted.registerTrustedWebContents(sender, 'main')
    const event = { sender, senderFrame: { parent: null, url } }
    expect(validation.validateSenderFrame(event)).toBe(true)
    expect(validation.validateSenderFrame({ ...event, sender: { ...sender } })).toBe(false)
    expect(validation.validateSenderFrame({ ...event, senderFrame: { parent: {}, url } })).toBe(false)
    expect(validation.validateSenderFrame({ ...event, senderFrame: { parent: null, url: url.replace('index.html', 'other.html') } })).toBe(false)
    trusted.unregisterTrustedWebContents(sender)
    expect(validation.validateSenderFrame(event)).toBe(false)
  })
  it('runs an IPC handler for Linux main and blocks forged or wrong-page requests before service work', async () => {
    const { secureHandle } = require('../../electron/utils/ipc-gate')
    const sender = { id: 1000, isDestroyed: () => false }
    trusted.registerTrustedWebContents(sender, 'main')
    let handler: any
    let calls = 0
    secureHandle({ handle: (_channel: string, callback: any) => { handler = callback } },
      'linux-test-read', async () => { calls++; return { success: true, data: [] } })
    const event = { sender, senderFrame: { parent: null, url } }
    expect(await handler(event)).toEqual({ success: true, data: [] })
    for (const rejected of [
      { ...event, sender: { ...sender } },
      { ...event, senderFrame: { parent: {}, url } },
      { ...event, senderFrame: { parent: null, url: url.replace('index.html', 'INDEX.HTML') } },
      { ...event, senderFrame: { parent: null, url: 'file:///C:/app/dist/index.html' } },
    ]) {
      expect((await handler(rejected)).code).toBe('UNAUTHORIZED')
    }
    expect(calls).toBe(1)
  })
  it('keeps folder routing and per-window pet/video page binding', () => {
    expect(validation.isPageAllowedForRole(`${url}#/folder/12`, 'folder')).toBe(true)
    expect(validation.isPageAllowedForRole(`${url}#/settings`, 'folder')).toBe(false)
    for (const role of ['pet', 'video']) {
      const bound = `/opt/app/${role}.html`
      const entry = { role, page: { type: role, path: bound } }
      expect(validation.isPageAllowedForEntry(pathToFileURL(bound).href, entry)).toBe(true)
      expect(validation.isPageAllowedForEntry(url, entry)).toBe(false)
    }
  })
})
