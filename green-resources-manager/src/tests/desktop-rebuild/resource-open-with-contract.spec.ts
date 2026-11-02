// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import {
  createLegacyResourceOpenWithSettings,
  getResourceOpenWithOptions,
  isResourceOpenWithChoice,
  isResourceOpenWithSettingsV1,
  isResourceOpenWithTransportDenial,
  openResourceWith,
  previewResourceOpenWithChoice,
  resolveResourceOpenWithChoice,
} from '../../utils/resourceOpenWith'
import type { ResourceOpenWithDefaults } from '../../types/resourceOpenWith'

const APP_ROOT = path.resolve(process.cwd())
const OPTIONS_REQUEST = { kind: 'singleImage' as const, resourceChoice: null }
const OPEN_REQUEST = { kind: 'video' as const, target: 'C:\\Owned Fixture\\clip.mp4' }

afterEach(() => vi.unstubAllGlobals())

describe('resource open-with contracts', () => {
  it('projects the exact legacy defaults and preserves only the old explicit video external value', () => {
    expect(createLegacyResourceOpenWithSettings('external').defaults).toEqual({
      website: { mode: 'system' },
      singleImage: { mode: 'internal' },
      manga: { mode: 'internal' },
      video: { mode: 'system' },
    })
    expect(createLegacyResourceOpenWithSettings('internal').defaults.video).toEqual({ mode: 'internal' })
    expect(createLegacyResourceOpenWithSettings('EXTERNAL').defaults.video).toEqual({ mode: 'internal' })
  })

  it('validates choice shapes and resolves temporary, resource, then global priority', () => {
    const defaults: ResourceOpenWithDefaults = {
      website: { mode: 'system' },
      singleImage: { mode: 'internal' },
      manga: { mode: 'internal' },
      video: { mode: 'internal' },
    }
    const resourceChoice = { mode: 'system' } as const
    const temporaryChoice = { mode: 'program', programId: 'player' } as const

    expect(isResourceOpenWithChoice({ mode: 'internal' }, 'website')).toBe(false)
    expect(isResourceOpenWithChoice({ mode: 'program', programId: 'player', executablePath: 'C:\\x.exe' }, 'video')).toBe(false)
    expect(isResourceOpenWithChoice(temporaryChoice, 'video')).toBe(true)
    expect(resolveResourceOpenWithChoice('video', defaults)).toEqual({ mode: 'internal' })
    expect(resolveResourceOpenWithChoice('video', defaults, resourceChoice)).toEqual(resourceChoice)
    expect(resolveResourceOpenWithChoice('video', defaults, resourceChoice, temporaryChoice)).toEqual(temporaryChoice)
    expect(previewResourceOpenWithChoice(temporaryChoice, [{ id: 'player', label: 'Player' }]))
      .toEqual({ mode: 'program', programId: 'player', label: 'Player' })
    expect(previewResourceOpenWithChoice(temporaryChoice, [])).toEqual({ mode: 'program', programId: 'player', label: null })
  })

  it('validates only the frozen v1 namespace shape and never normalizes malformed values', () => {
    const settings = {
      version: 1,
      programs: [
        { id: 'image-viewer', label: 'Image Viewer', kind: 'image', executablePath: 'C:\\Tools\\viewer.exe' },
      ],
      defaults: {
        website: { mode: 'system' },
        singleImage: { mode: 'program', programId: 'image-viewer' },
        manga: { mode: 'internal' },
        video: { mode: 'internal' },
      },
    }
    expect(isResourceOpenWithSettingsV1(settings)).toBe(true)
    expect(isResourceOpenWithSettingsV1({ ...settings, version: 2 })).toBe(false)
    expect(isResourceOpenWithSettingsV1({ ...settings, unknown: true })).toBe(false)
    expect(isResourceOpenWithSettingsV1({
      ...settings,
      defaults: { ...settings.defaults, website: { mode: 'internal' } },
    })).toBe(false)
    expect(isResourceOpenWithSettingsV1({
      ...settings,
      programs: [{ ...settings.programs[0], executablePath: 'C:\\Tools\\viewer.cmd' }],
    })).toBe(false)
  })

  it('reports an absent preload API and preserves secureHandle authorization denial without fallback', async () => {
    const missingOptions = await getResourceOpenWithOptions(OPTIONS_REQUEST)
    const missingOpen = await openResourceWith(OPEN_REQUEST)
    expect(missingOptions).toMatchObject({ success: false, code: 'OPEN_WITH_API_UNAVAILABLE' })
    expect(missingOpen).toMatchObject({ success: false, code: 'OPEN_WITH_API_UNAVAILABLE' })

    const denial = { ok: false as const, code: 'UNAUTHORIZED' as const, channel: 'open-resource-with', message: 'denied' }
    vi.stubGlobal('window', {
      electronAPI: {
        getResourceOpenWithOptions: async () => denial,
        openResourceWith: async () => denial,
      },
    })

    const optionsResult = await getResourceOpenWithOptions(OPTIONS_REQUEST)
    const openResult = await openResourceWith(OPEN_REQUEST)
    expect(isResourceOpenWithTransportDenial(optionsResult)).toBe(true)
    expect(optionsResult).toEqual(denial)
    expect(openResult).toEqual(denial)
  })

  it('exposes exactly the two one-request preload methods and records their IPC semantic rows', async () => {
    const preloadPath = path.join(APP_ROOT, 'electron', 'preload.js')
    const manifestPath = path.join(APP_ROOT, 'scripts', 'preload-semantic-contract.json')
    const preloadSource = readFileSync(preloadPath, 'utf8')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      defaultApis: { invokes: unknown[] }
    }
    const calls: unknown[][] = []
    const startupIpcChannels: string[] = []
    const startupDomEvents: string[] = []
    let exposedApi: Record<string, unknown> | null = null
    const ipcRenderer = {
      invoke(...args: unknown[]) {
        calls.push(args)
        return Promise.resolve({ success: true })
      },
      on(channel: string) {
        startupIpcChannels.push(channel)
        return ipcRenderer
      },
      removeListener() {
        return ipcRenderer
      },
    }
    const electron = {
      contextBridge: {
        exposeInMainWorld(name: string, api: Record<string, unknown>) {
          expect(name).toBe('electronAPI')
          exposedApi = api
        },
      },
      ipcRenderer,
    }
    const module = { exports: {} as Record<string, unknown> }

    runInNewContext(preloadSource, {
      module,
      exports: module.exports,
      process: { env: {} },
      window: {
        addEventListener(event: string) {
          startupDomEvents.push(event)
        },
      },
      require(request: string) {
        if (request === 'electron') return electron
        throw new Error('unexpected preload dependency: ' + request)
      },
    }, { filename: preloadPath })

    expect(exposedApi).not.toBeNull()
    const api = exposedApi as Record<string, unknown>
    const getOptions = api.getResourceOpenWithOptions as (request: unknown) => Promise<unknown>
    const openWith = api.openResourceWith as (request: unknown) => Promise<unknown>
    const readArchivePasswords = api.readArchivePasswords as (options?: unknown) => Promise<unknown>
    const optionsRequest = { kind: 'manga', resourceChoice: null }
    const openRequest = { kind: 'website', target: 'https://example.invalid/a?x=1' }
    const archiveOptions = { createIfMissing: false }

    await getOptions(optionsRequest)
    await openWith(openRequest)
    await readArchivePasswords()
    await readArchivePasswords(archiveOptions)
    expect(calls).toEqual([
      ['get-resource-open-with-options', optionsRequest],
      ['open-resource-with', openRequest],
      ['read-archive-passwords', undefined],
      ['read-archive-passwords', archiveOptions],
    ])
    expect(startupIpcChannels).toEqual(['app-ready'])
    expect(startupDomEvents).toEqual(['DOMContentLoaded'])

    const newRows = manifest.defaultApis.invokes.filter(row =>
      Array.isArray(row) && (row[0] === 'getResourceOpenWithOptions' || row[0] === 'openResourceWith')
    )
    expect(newRows).toEqual([
      ['getResourceOpenWithOptions', 'get-resource-open-with-options', 1],
      ['openResourceWith', 'open-resource-with', 1],
    ])
    const archiveRows = manifest.defaultApis.invokes.filter(row =>
      Array.isArray(row) && row[0] === 'readArchivePasswords'
    )
    expect(archiveRows).toEqual([['readArchivePasswords', 'read-archive-passwords', 1]])
  })
})
