import { afterEach, describe, expect, it, vi } from 'vitest'
import saveManager from '../utils/SaveManager'

const originalApi = window.electronAPI
const initialRoot = saveManager.dataDirectory
const ownedRoot = 'QA-SaveManager-file-boundary'
const ownedKeys = ['record.json', 'bad.json', 'Settings/collections.json']
  .map(leaf => ownedRoot + '/' + leaf)

afterEach(() => {
  window.electronAPI = originalApi
  saveManager.setDataDirectory(initialRoot)
  for (const key of ownedKeys) localStorage.removeItem(key)
  vi.restoreAllMocks()
})

describe('SaveManager file persistence boundary', () => {
  it('cleans and detaches a document before sending it, returning the actual write acknowledgement', async () => {
    const write = vi.fn()
      .mockResolvedValueOnce({ success: false })
      .mockRejectedValueOnce(new Error('owned write failure'))
      .mockResolvedValueOnce({ success: true })
    window.electronAPI = { writeJsonFile: write } as unknown as typeof window.electronAPI
    const source = {
      date: new Date('2026-11-18T00:00:00Z'),
      selected: new Set(['a', 'b']),
      counters: new Map([['finished', 2]]),
      ignored: () => 3,
      nested: { label: 'before' },
    }
    const path = ownedKeys[0]
    expect(await saveManager.writeJsonFile(path, source)).toBe(false)
    expect(await saveManager.writeJsonFile(path, source)).toBe(false)
    expect(await saveManager.writeJsonFile(path, source)).toBe(true)
    source.nested.label = 'after'
    expect(write.mock.calls[2]).toEqual([path, {
      date: '2026-11-18T00:00:00.000Z',
      selected: ['a', 'b'],
      counters: { finished: 2 },
      nested: { label: 'before' },
    }])
    const circular: Record<string, unknown> = {}
    circular.self = circular
    expect(await saveManager.writeJsonFile(path, circular)).toBe(false)
    expect(write).toHaveBeenCalledTimes(3)
  })

  it('roundtrips collection envelopes through the browser-only document store', async () => {
    window.electronAPI = undefined
    saveManager.setDataDirectory(ownedRoot)
    const collections = [{ id: 'owned-collection', name: '受控合集', videos: ['v1'] }]
    expect(await saveManager.saveCollections(collections)).toBe(true)
    const saved = JSON.parse(localStorage.getItem(saveManager.filePaths.collections)!)
    expect(saved.collections).toEqual(collections)
    expect(saved.version).toBe(saveManager.version)
    expect(Number.isFinite(Date.parse(saved.timestamp))).toBe(true)
    expect(await saveManager.loadCollections()).toEqual(collections)
    localStorage.setItem(ownedKeys[1], '{bad json')
    expect(await saveManager.readJsonFile(ownedKeys[1])).toBe(null)
    localStorage.setItem(saveManager.filePaths.collections, 'null')
    await expect(saveManager.loadCollections()).rejects.toThrow('Collections data is invalid')
  })

  it('treats only an explicit native missing-file result as an empty collections document', async () => {
    saveManager.setDataDirectory(ownedRoot)
    const readJsonFile = vi.fn()
      .mockResolvedValueOnce({ success: false, error: '文件不存在' })
      .mockResolvedValueOnce({ success: false, error: 'Unexpected token in JSON' })
      .mockResolvedValueOnce({ success: false, error: 'EACCES' })
      .mockResolvedValueOnce({ success: true, data: null })
      .mockResolvedValueOnce({ success: true, data: { collections: [null] } })
      .mockResolvedValueOnce({ success: true, data: { collections: [{ videoIds: 'not-an-array' }] } })
      .mockResolvedValueOnce({ success: true, data: { collections: [{ name: 'Legacy row without videoIds' }] } })
    window.electronAPI = { readJsonFile } as unknown as typeof window.electronAPI

    expect(await saveManager.loadCollections()).toEqual([])
    await expect(saveManager.loadCollections()).rejects.toThrow('Collections read failed')
    await expect(saveManager.loadCollections()).rejects.toThrow('Collections read failed')
    await expect(saveManager.loadCollections()).rejects.toThrow('Collections data is invalid')
    await expect(saveManager.loadCollections()).rejects.toThrow('Collections data is invalid')
    await expect(saveManager.loadCollections()).rejects.toThrow('Collections data is invalid')
    expect(await saveManager.loadCollections()).toEqual([{ name: 'Legacy row without videoIds' }])
    expect(readJsonFile).toHaveBeenCalledTimes(7)
    expect(readJsonFile).toHaveBeenCalledWith(saveManager.filePaths.collections)
  })

  it('uses the current thumbnail directory and skips writes when directory creation fails', async () => {
    saveManager.setDataDirectory(ownedRoot)
    const ensure = vi.fn().mockResolvedValueOnce({ success: false }).mockResolvedValue({ success: true })
    const save = vi.fn().mockResolvedValue({ success: true })
    window.electronAPI = { ensureDirectory: ensure, saveThumbnail: save } as unknown as typeof window.electronAPI
    expect(await saveManager.saveThumbnail('videos', '画面.png', 'data:image/png;base64,AQID')).toBe(null)
    expect(save).not.toHaveBeenCalled()
    const expected = saveManager.thumbnailDirectories.videos + '/画面.png'
    expect(await saveManager.saveThumbnail('videos', '画面.png', 'data:image/png;base64,AQID')).toBe(expected)
    expect(save).toHaveBeenCalledExactlyOnceWith(expected, 'data:image/png;base64,AQID')
  })
})
