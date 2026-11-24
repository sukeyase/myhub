// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const pathUtils = require('../../electron/utils/path-utils.js')
const { readFileAsDataUrl } = pathUtils
const { registerIpcHandlers } = require('../../electron/ipc/path-handlers.js')
const { registerTrustedWebContents, unregisterTrustedWebContents } = require('../../electron/utils/trusted-webcontents.js')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame.js')
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('local SVG cover data URLs', () => {
  it.each(['svg', 'SVG'])('preserves SVG bytes with an image MIME type for .%s', async (extension) => {
    const root = mkdtempSync(join(tmpdir(), 'grm-svg-cover-'))
    roots.push(root)
    const file = join(root, `原创 几何 #100%.${extension}`)
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><title>原创几何</title><rect width="640" height="400" fill="#6d5bd0"/></svg>'
    writeFileSync(file, svg)

    const result = await readFileAsDataUrl(file)

    expect(result).toBe(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`)
    expect(Buffer.from(result.split(',')[1], 'base64').toString('utf8')).toBe(svg)
  })

  it('retains the null fallback for a missing SVG file', async () => {
    const root = mkdtempSync(join(tmpdir(), 'grm-svg-cover-'))
    roots.push(root)
    await expect(readFileAsDataUrl(join(root, 'missing.svg'))).resolves.toBeNull()
  })

  it('resolves actual relocated SaveData files and preserves trusted IPC envelopes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'grm-path-ipc-'))
    roots.push(root)
    const data = join(root, 'SaveData')
    mkdirSync(data)
    const name = '原创 #100%.SVG'
    const file = join(data, name)
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>'
    writeFileSync(file, svg)
    const directFile = join(root, 'custom cover.PNG')
    writeFileSync(directFile, Buffer.from([0, 255, 1]))
    const pdfFile = join(data, 'owned-fixture.pdf')
    const pdfBytes = Buffer.from('%PDF-1.4 owned fixture')
    writeFileSync(pdfFile, pdfBytes)

    const handlers = new Map<string, (event: unknown, path: string) => Promise<unknown>>()
    registerIpcHandlers({ handle: (name, handler) => handlers.set(name, handler) }, pathUtils)
    const sender = { id: 9178, isDestroyed: () => false }
    registerTrustedWebContents(sender, 'main')
    const wasDev = process.env.NODE_ENV === 'development' || !!process.env.VITE_DEV_SERVER_URL
    configureSenderValidation({ isDev: true })
    vi.stubEnv('GRM_TEMP_DATA_ROOT', root)
    try {
      const event = { sender, senderFrame: { parent: null, url: 'http://localhost:5173/' } }
      const fileUrl = handlers.get('get-file-url')!
      const dataUrl = handlers.get('read-file-as-data-url')!
      const pdfBuffer = handlers.get('read-pdf-file-bytes')!
      const stored = 'SaveData/' + name
      const missing = 'SaveData/missing.svg'
      await expect(fileUrl(event, stored)).resolves.toEqual({ success: true, url: pathToFileURL(file).href })
      await expect(fileUrl(event, missing)).resolves.toEqual({ success: false, error: '文件不存在' })
      await expect(fileUrl(event, '')).resolves.toEqual({ success: false, error: '文件路径为空' })
      await expect(dataUrl(event, stored)).resolves.toBe('data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'))
      await expect(dataUrl(event, directFile)).resolves.toBe('data:image/png;base64,AP8B')
      await expect(dataUrl(event, missing)).resolves.toBeNull()
      await expect(pdfBuffer(event, 'SaveData/owned-fixture.pdf')).resolves.toEqual(pdfBytes.buffer.slice(
        pdfBytes.byteOffset,
        pdfBytes.byteOffset + pdfBytes.byteLength,
      ))
      await expect(pdfBuffer(event, directFile)).resolves.toBeNull()
      await expect(pdfBuffer(event, 'SaveData/missing.pdf')).resolves.toBeNull()
    } finally {
      unregisterTrustedWebContents(sender)
      configureSenderValidation({ isDev: wasDev })
      vi.unstubAllEnvs()
    }
  })
})
