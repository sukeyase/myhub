// @vitest-environment node
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'

interface ArchiveEntry {
  size?: number
  unpacked?: boolean
  link?: string
}
interface InventoryInput {
  directory: string
  expectedRoot: string
  archive: string
  asar: { statFile: (archive: string, entry: string, followLinks: boolean) => ArchiveEntry | undefined }
}

const require = createRequire(import.meta.url)
const { bindings, catalogAssets, checkWindowsInventory, runtimeFiles } =
  require('../../scripts/roadmap/windows-artifact-inventory.cjs') as {
    bindings: string[]
    catalogAssets: string[]
    runtimeFiles: string[]
    checkWindowsInventory: (input: InventoryInput) => string | null
  }

const fixturePrefix = 'myhub-s04-artifact-inventory-'
const unpacked = 'resources/app.asar.unpacked/'
const runtimeFailure = 'Windows artifact Electron runtime inventory failed'
const nativeFailure = 'Windows artifact native SQLite bindings failed'
const catalogFailure = 'Windows artifact catalog assets failed'
const ordinary = 'node_modules/better-sqlite3/prebuilds/win32-x64.node'
const encrypted = 'node_modules/better-sqlite3-multiple-ciphers/prebuilds/win32-x64.node'

function withFixture(check: (input: InventoryInput, entries: Map<string, ArchiveEntry>) => void) {
  const temporary = realpathSync(tmpdir())
  const directory = mkdtempSync(path.join(temporary, fixturePrefix))
  try {
    for (const entry of [...runtimeFiles, ...bindings.map(binding => unpacked + binding)]) {
      const file = path.join(directory, entry)
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, 'x')
    }
    const archive = path.join(directory, 'resources', 'app.asar')
    const entries = new Map<string, ArchiveEntry>([
      ...bindings.map(binding => [binding, { size: 1, unpacked: true }] as const),
      ...catalogAssets.map(asset => [asset, { size: 1 }] as const),
    ])
    check({
      directory,
      expectedRoot: directory,
      archive,
      asar: {
        statFile(file, entry, followLinks) {
          expect(file).toBe(archive)
          expect(followLinks).toBe(false)
          expect(entry).toBe(path.normalize(entry))
          return entries.get(entry.split(path.sep).join('/'))
        },
      },
    }, entries)
  } finally {
    if (path.dirname(directory) !== temporary || !path.basename(directory).startsWith(fixturePrefix) ||
        realpathSync(directory) !== directory) throw new Error('Unexpected inventory fixture root')
    rmSync(directory, { recursive: true })
  }
}

describe('Windows x64 directory package inventory', () => {
  test('accepts a complete stock inventory', () => {
    withFixture(input => expect(checkWindowsInventory(input)).toBeNull())
  })

  test.each([
    'LICENSES.chromium.html', 'electron_wer.dll', 'vulkan-1.dll', 'vk_swiftshader.dll', 'vk_swiftshader_icd.json',
    'locales/en-US.pak', 'locales/zh-CN.pak', 'locales/de.pak',
  ])('rejects a missing runtime member %s', entry => {
    withFixture(input => {
      rmSync(path.join(input.directory, entry))
      expect(checkWindowsInventory(input)).toBe(runtimeFailure)
    })
  })

  test.each([ordinary, encrypted])('rejects a missing unpacked binding %s', entry => {
    withFixture(input => {
      rmSync(path.join(input.directory, unpacked + entry))
      expect(checkWindowsInventory(input)).toBe(nativeFailure)
    })
  })

  test('rejects a packed binding and a mismatched unpacked size', () => {
    withFixture((input, entries) => {
      entries.set(encrypted, { size: 1 })
      expect(checkWindowsInventory(input)).toBe(nativeFailure)
      entries.set(encrypted, { size: 2, unpacked: true })
      expect(checkWindowsInventory(input)).toBe(nativeFailure)
    })
  })

  test.each([
    'public/html/private-catalog.css', 'public/html/private-catalog.js', 'electron/private/catalog-cover.js',
  ])('rejects a missing or empty catalog file %s', entry => {
    withFixture((input, entries) => {
      entries.delete(entry)
      expect(checkWindowsInventory(input)).toBe(catalogFailure)
      entries.set(entry, { size: 0 })
      expect(checkWindowsInventory(input)).toBe(catalogFailure)
    })
  })
})
