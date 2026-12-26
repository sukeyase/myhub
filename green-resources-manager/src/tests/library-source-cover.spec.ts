import { createRequire } from 'node:module'
import fs from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { trustedEvent } from './helpers/trusted-sender'

const require = createRequire(import.meta.url)
const sources = require('../../electron/services/import-source-token')
const { registerIpcHandlers } = require('../../electron/ipc/file-handlers')
const { clearTrustedWebContents } = require('../../electron/utils/trusted-webcontents')
const validation = require('../../electron/utils/validate-sender-frame')
const fileUtils = require('../../electron/utils/file-utils')

it('restricts cover sources and both cover destinations to the active ordinary profile', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'myhub-session-cover-'))
  const profile = join(fixture, 'profile')
  const blockedTarget = join(profile, 'other', 'covers')
  const blockedSource = join(fixture, 'PRIVATE_CANARY_7429.png')
  const ordinary = join(fixture, 'cover.png')
  const dataUrl = 'data:image/png;base64,Y292ZXI='
  let generation = 1
  const ipc = new Map<string, (...args: any[]) => Promise<any>>()
  sources.setLibrarySessionReader(() => ({ libraryId: 'fixture', generation, databasePath: join(profile, 'database.db') }))
  validation.configureSenderValidation({ isDev: true })
  const owner = trustedEvent()
  try {
    await Promise.all([mkdir(blockedTarget, { recursive: true }), writeFile(ordinary, 'ordinary'), writeFile(blockedSource, 'PRIVATE_CANARY_7429')])
    const rules = [{ path: blockedSource, mode: 'protected' }, { path: blockedTarget, mode: 'protected' }]
    registerIpcHandlers({ handle: (channel: string, handler: (...args: any[]) => Promise<any>) => ipc.set(channel, handler) }, fileUtils, {}, {
      loadSourceRules: async () => rules,
    })
    const copy = ipc.get('save-cover-to-folder')!
    const embedded = ipc.get('save-cover-from-dataurl')!
    expect(await copy(owner, blockedSource, profile, 'videos', 'id')).toMatchObject({ success: false })
    expect(await copy(owner, ordinary, profile, 'other', 'id')).toMatchObject({ success: false })
    expect(await embedded(owner, dataUrl, profile, 'other', 'id')).toMatchObject({ success: false })
    expect(await embedded(owner, dataUrl, fixture, 'videos', 'id')).toMatchObject({ success: false })
    expect(await embedded(owner, dataUrl, profile, '../../other', 'id')).toMatchObject({ success: false })
    expect(await readdir(blockedTarget)).toEqual([])
    const saved = await copy(owner, ordinary, profile, 'videos', 'id')
    expect(saved.success).toBe(true)
    expect(await readFile(join(profile, saved.coverPath), 'utf8')).toBe('ordinary')
    const savedEmbedded = await embedded(owner, dataUrl, profile, 'videos', 'id')
    expect(savedEmbedded.success).toBe(true)
    expect(await readFile(join(profile, savedEmbedded.coverPath), 'utf8')).toBe('cover')

    const nativeMkdir = fs.promises.mkdir
    const interleave = vi.spyOn(fs.promises, 'mkdir').mockImplementationOnce(async (...args) => {
      generation++
      return nativeMkdir(...args)
    })
    try {
      expect(await embedded(owner, dataUrl, profile, 'singleImage', 'new-id')).toMatchObject({ success: false })
      const pendingTarget = join(profile, 'singleImage', 'covers')
      expect(await readdir(pendingTarget)).toEqual([])
    } finally {
      interleave.mockRestore()
    }
  } finally {
    sources.setLibrarySessionReader(null)
    clearTrustedWebContents()
    validation.configureSenderValidation({ isDev: false })
    await rm(fixture, { recursive: true, force: true })
  }
})
