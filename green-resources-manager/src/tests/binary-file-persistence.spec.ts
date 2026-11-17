// @vitest-environment node
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const files = require('../../electron/utils/file-utils')
let temp: TempDir

beforeEach(() => {
  temp = createTempDir()
  vi.stubEnv('GRM_TEMP_DATA_ROOT', temp.path)
  vi.stubEnv('GRM_SMOKE_TEST', '1')
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  temp.cleanup()
})

function coverFile(relativePath: string) {
  expect(relativePath).not.toContain('\\')
  const relative = path.relative(temp.path, path.resolve(temp.path, 'SaveData', relativePath))
  expect(relative.startsWith('..')).toBe(false)
  expect(path.isAbsolute(relative)).toBe(false)
  return path.join(temp.path, relative)
}

describe('binary files and image persistence in isolated storage', () => {
  it('preserves native byte views and decoded thumbnail bytes without requiring an image signature', async () => {
    const backing = new Uint8Array([99, 0, 255, 10, 13, 42, 88])
    const values = [Buffer.from([0, 255, 1]), backing.subarray(1, 6), new DataView(backing.buffer, 2, 3)]
    for (const [index, value] of values.entries()) {
      const relative = `SaveData/字节 #100%/nested/${index}.bin`
      expect(await files.writeFile(relative, value)).toEqual({ success: true })
      const expected = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
      expect(await fs.promises.readFile(path.join(temp.path, relative))).toEqual(expected)
    }

    const bytes = Buffer.from([0, 255, 128, 13, 10, 32, 65])
    const target = 'SaveData/缩略图 #100%/raw.png'
    expect(await files.saveThumbnail(target, `data:image/png;base64,${bytes.toString('base64')},ignored`))
      .toEqual({ success: true })
    expect(await fs.promises.readFile(path.join(temp.path, target))).toEqual(bytes)
  })

  it('copies source bytes and preserves source extensions, JPEG normalization, and the default extension', async () => {
    const bytes = Buffer.from([0, 255, 128, 66])
    const source = temp.writeFile('source 图片.WEBP', bytes)
    const noExtension = temp.writeFile('source-without-extension', bytes)
    const requests = [
      { operation: () => files.saveCoverToFolder(source, 'SaveData', 'games', '资源 #100%'), extension: '.WEBP' },
      { operation: () => files.saveCoverToFolder(noExtension, 'SaveData', 'games', 'plain'), extension: '.jpg' },
      { operation: () => files.saveCoverFromDataUrl(`data:image/JPEG;base64,${bytes.toString('base64')}`, 'SaveData', 'games', 'jpeg'), extension: '.jpg' },
      { operation: () => files.saveCoverFromDataUrl(`data:application/octet-stream;base64,${bytes.toString('base64')}`, 'SaveData', 'games', 'fallback'), extension: '.jpg' },
    ]

    for (const request of requests) {
      const result = await request.operation()
      expect(result.success).toBe(true)
      expect(result.coverPath.startsWith('games/covers/')).toBe(true)
      expect(path.extname(result.coverPath)).toBe(request.extension)
      expect(await fs.promises.readFile(coverFile(result.coverPath))).toEqual(bytes)
    }
    expect(await fs.promises.readFile(source)).toEqual(bytes)
  })

  it('keeps every same-ID same-timestamp cover and its own bytes during mixed concurrent saves', async () => {
    const timestamp = 1794950400123
    vi.spyOn(Date, 'now').mockReturnValue(timestamp)
    const id = 'shared-id'
    const existingBytes = Buffer.from('existing cover')
    const existing = await files.saveCoverFromDataUrl(
      `data:image/png;base64,${existingBytes.toString('base64')}`, 'SaveData', 'images', id
    )
    expect(existing.success).toBe(true)

    const payloads = Array.from({ length: 10 }, (_, index) => Buffer.from([0, 255, index, index + 20]))
    const sources = payloads.map((bytes, index) => temp.writeFile(`sources/${index}.png`, bytes))
    const results = await Promise.all(payloads.map((bytes, index) => index % 2 === 0
      ? files.saveCoverToFolder(sources[index], 'SaveData', 'images', id)
      : files.saveCoverFromDataUrl(`data:image/png;base64,${bytes.toString('base64')}`, 'SaveData', 'images', id)))

    expect(results.every(result => result.success)).toBe(true)
    expect(new Set([existing.coverPath, ...results.map(result => result.coverPath)]).size).toBe(payloads.length + 1)
    expect(await fs.promises.readFile(coverFile(existing.coverPath))).toEqual(existingBytes)
    for (const [index, result] of results.entries()) {
      expect(result.coverPath.startsWith('images/covers/')).toBe(true)
      expect(result.coverPath).toContain(id)
      expect(result.coverPath).toContain(String(timestamp))
      expect(path.extname(result.coverPath)).toBe('.png')
      expect(await fs.promises.readFile(coverFile(result.coverPath))).toEqual(payloads[index])
    }
    expect(await fs.promises.readdir(path.join(temp.path, 'SaveData', 'images', 'covers'))).toHaveLength(payloads.length + 1)
  })

  it('returns the supported validation errors for missing inputs and data URL payloads', async () => {
    for (const dataUrl of ['', 'plain text', 'data:text/plain;base64,YQ==']) {
      expect(await files.saveThumbnail('SaveData/invalid.png', dataUrl))
        .toEqual({ success: false, error: '无效的 dataURL 格式' })
    }
    for (const dataUrl of ['data:image/png;base64', 'data:image/png;base64,']) {
      expect(await files.saveThumbnail('SaveData/invalid.png', dataUrl))
        .toEqual({ success: false, error: '无法从 dataURL 中提取 base64 数据' })
    }
    expect(await files.saveCoverToFolder('', 'SaveData', 'games', 'id'))
      .toEqual({ success: false, error: '缺少必要参数' })
    expect(await files.saveCoverFromDataUrl('', 'SaveData', 'games', 'id'))
      .toEqual({ success: false, error: '缺少必要参数' })
    expect(await files.saveCoverToFolder(path.join(temp.path, 'missing.png'), 'SaveData', 'games', 'id'))
      .toEqual({ success: false, error: '源图片文件不存在' })
    for (const dataUrl of ['plain text', 'data:image/png;base64,']) {
      expect(await files.saveCoverFromDataUrl(dataUrl, 'SaveData', 'games', 'id'))
        .toEqual({ success: false, error: '无效的 dataURL 格式' })
    }
  })

  it('reports actual filesystem failures and leaves the blocking file intact', async () => {
    const bytes = Buffer.from('unchanged blocker')
    const blocker = temp.writeFile('blocked', bytes)
    const source = temp.writeFile('source.png', 'cover')
    const destination = path.join(blocker, 'file.bin')
    const dataUrl = 'data:image/png;base64,YQ=='
    const results = await Promise.all([
      files.writeFile(destination, Buffer.from('new')),
      files.saveThumbnail(destination, dataUrl),
      files.saveCoverToFolder(source, blocker, 'games', 'id'),
      files.saveCoverFromDataUrl(dataUrl, blocker, 'games', 'id'),
    ])
    for (const result of results) {
      expect(result).toEqual({ success: false, error: expect.any(String) })
      expect(result.error.length).toBeGreaterThan(0)
    }
    expect(await fs.promises.readFile(blocker)).toEqual(bytes)
  })

  it('reports a cover failure when an acknowledged copy or write produces no target', async () => {
    const source = temp.writeFile('source.png', 'cover')
    const copy = vi.spyOn(fs.promises, 'copyFile').mockResolvedValue(undefined)
    expect(await files.saveCoverToFolder(source, 'SaveData', 'games', 'copy'))
      .toEqual({ success: false, error: '封面文件复制失败' })
    copy.mockRestore()

    const write = vi.spyOn(fs.promises, 'writeFile').mockResolvedValue(undefined)
    expect(await files.saveCoverFromDataUrl('data:image/png;base64,YQ==', 'SaveData', 'games', 'inline'))
      .toEqual({ success: false, error: '封面文件保存失败' })
    write.mockRestore()
    expect(await fs.promises.readdir(path.join(temp.path, 'SaveData', 'games', 'covers'))).toEqual([])
  })
})
