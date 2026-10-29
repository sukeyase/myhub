// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { copyFiles, getFileMatchers } = require('app-builder-lib/out/fileMatcher.js') as {
  copyFiles: (matchers: unknown[], transformer: unknown, isUseHardLink: boolean) => Promise<void>
  getFileMatchers: (config: unknown, name: string, destination: string, options: unknown) => unknown[]
}

const packageJson = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8')) as {
  build?: { extraFiles?: Array<{ from?: string; to?: string; filter?: string | string[] }> }
}

function getConfigsEntry(): { from: string; to: string; filter?: string | string[] } {
  const entry = packageJson.build?.extraFiles?.find(({ from, to }) => from === 'configs' && to === 'configs')
  expect(entry).toBeTruthy()
  return entry as { from: string; to: string; filter?: string | string[] }
}

function getThirdPartyEntry(): { from: string; to: string; filter?: string | string[] } {
  const entry = packageJson.build?.extraFiles?.find(({ from, to }) => from === 'src/third-party' && to === 'third-party')
  expect(entry).toBeTruthy()
  return entry as { from: string; to: string; filter?: string | string[] }
}

function getApplicationLicenseEntry(): { from: string; to: string; filter?: string | string[] } {
  const entry = packageJson.build?.extraFiles?.find(({ from, to }) => from === '../LICENSE' && to === 'LICENSE.application.txt')
  expect(entry).toBeTruthy()
  return entry as { from: string; to: string; filter?: string | string[] }
}

async function listFiles(root: string, current = root): Promise<string[]> {
  const entries = await readdir(current, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const absolute = path.join(current, entry.name)
    if (entry.isDirectory()) {
      files.push(...await listFiles(root, absolute))
    } else {
      files.push(path.relative(root, absolute).replace(/\\/g, '/'))
    }
  }
  return files
}

async function makeFixture(options: {
  onRootCreated?: (root: string) => void
  failAfterFormal?: boolean
  removeRoot?: (root: string) => Promise<void>
} = {}): Promise<{ root: string; destination: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'grm-packaging-config-filter-'))
  try {
    options.onRootCreated?.(root)
    await mkdir(path.join(root, 'configs', 'pages', 'nested'), { recursive: true })
    await writeFile(path.join(root, 'configs', 'pages', 'formal.json'), '{}')
    if (options.failAfterFormal) {
      throw new Error('controlled fixture initialization failure')
    }
    await writeFile(path.join(root, 'configs', 'pages', 'regular.json'), '{}')
    await writeFile(path.join(root, 'configs', 'pages', 'contains.backup.json'), '{}')
    await writeFile(path.join(root, 'configs', 'pages', 'legacy.backup'), '{}')
    await writeFile(path.join(root, 'configs', 'pages', 'legacy.json.backup.2026-04-02T09-43-11-189Z'), '{}')
    await writeFile(path.join(root, 'configs', 'pages', 'nested', 'nested.backup.2026-04-02T09-43-11-189Z'), '{}')
    await writeFile(path.join(root, 'configs', 'pages', 'nested', 'other.txt'), '{}')
    const destination = path.join(root, 'out')
    return { root, destination }
  } catch (error) {
    try {
      await (options.removeRoot ?? ((rootPath: string) => rm(rootPath, { recursive: true, force: true })))(root)
    } catch (cleanupError) {
      const combined = new Error('fixture initialization and cleanup failed') as Error & {
        initializationError: unknown
        cleanupError: unknown
      }
      combined.initializationError = error
      combined.cleanupError = cleanupError
      throw combined
    }
    throw error
  }
}

function createMatcher(root: string, entry: { from: string; to: string; filter?: string | string[] }): {
  createFilter: () => (file: string, fileStat: { isDirectory: () => boolean }) => boolean
} {
  const [matcher] = getFileMatchers(
    { extraFiles: [{ ...entry, from: 'configs', to: 'configs' }] },
    'extraFiles',
    path.join(root, 'unused-destination'),
    { defaultSrc: root, globalOutDir: path.join(root, 'unused-out'), customBuildOptions: {}, macroExpander: (value: string) => value },
  ) as Array<{ createFilter: () => (file: string, fileStat: { isDirectory: () => boolean }) => boolean }>
  return matcher
}

async function copyWithEntry(
  root: string,
  destination: string,
  entry: { from: string; to: string; filter?: string | string[] },
): Promise<void> {
  const matchers = getFileMatchers(
    { extraFiles: [entry] },
    'extraFiles',
    destination,
    { defaultSrc: root, globalOutDir: path.join(root, 'unused-out'), customBuildOptions: {}, macroExpander: (value: string) => value },
  )
  await copyFiles(matchers, null, false)
}

describe('打包配置：应用根许可证 extraFiles', () => {
  it('将父根 LICENSE 正文原样复制到包根文件', async () => {
    const entry = getApplicationLicenseEntry()
    expect(entry).toEqual({ from: '../LICENSE', to: 'LICENSE.application.txt' })

    const parentLicenseBody = await readFile(new URL('../../../LICENSE', import.meta.url))
    expect(parentLicenseBody.length).toBeGreaterThan(0)
    expect(parentLicenseBody.includes(Buffer.from('Copyright (c) 2026 sukeyase'))).toBe(true)

    const root = await mkdtemp(path.join(os.tmpdir(), 'grm-application-license-'))
    const sourceRoot = path.join(root, 'project-root')
    const appRoot = path.join(sourceRoot, 'app')
    const destination = path.join(root, 'package')
    const fixtureLicense = path.join(sourceRoot, 'LICENSE')

    try {
      await mkdir(appRoot, { recursive: true })
      await writeFile(fixtureLicense, parentLicenseBody)
      await copyWithEntry(appRoot, destination, entry)

      const copiedLicense = await readFile(path.join(destination, entry.to))
      expect(copiedLicense.equals(parentLicenseBody)).toBe(true)
      expect(copiedLicense.equals(await readFile(fixtureLicense))).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('打包配置：third-party extraFiles 精确排除 Ruffle 安装包', () => {
  it('只排除目标 setup.msi，并保留 Ruffle 运行文件与其他第三方资源', async () => {
    const entry = getThirdPartyEntry()
    const root = await mkdtemp(path.join(os.tmpdir(), 'grm-packaging-ruffle-filter-'))
    const destination = path.join(root, 'out')
    const fixtureFiles = [
      ['ruffle-nightly-2025_12_20-windows-x86_64/ruffle.exe', 'synthetic executable'],
      ['ruffle-nightly-2025_12_20-windows-x86_64/README.md', 'synthetic readme'],
      ['ruffle-nightly-2025_12_20-windows-x86_64/LICENSE', 'synthetic license'],
      ['ruffle-nightly-2025_12_20-windows-x86_64/setup.msi', 'synthetic installer'],
      ['ruffle-nightly-2025_12_20-windows-x86_64/future-resource.bin', 'synthetic future file'],
      ['other-runtime/setup.msi', 'synthetic other installer'],
    ] as const

    try {
      for (const [relative, content] of fixtureFiles) {
        const source = path.join(root, entry.from, ...relative.split('/'))
        await mkdir(path.dirname(source), { recursive: true })
        await writeFile(source, content)
      }

      await copyWithEntry(root, destination, entry)

      const copiedRoot = path.join(destination, entry.to)
      const copiedFiles = await listFiles(copiedRoot)
      expect(copiedFiles.sort()).toEqual([
        'other-runtime/setup.msi',
        'ruffle-nightly-2025_12_20-windows-x86_64/LICENSE',
        'ruffle-nightly-2025_12_20-windows-x86_64/README.md',
        'ruffle-nightly-2025_12_20-windows-x86_64/future-resource.bin',
        'ruffle-nightly-2025_12_20-windows-x86_64/ruffle.exe',
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('打包配置：configs extraFiles 排除历史备份', () => {
  it('实际 package.json 过滤规则保留正式/非备份资源并排除根与嵌套备份', async () => {
    const entry = getConfigsEntry()
    const fixture = await makeFixture()
    try {
      const sourceRoot = path.join(fixture.root, 'configs')
      const fixtureFiles = await listFiles(sourceRoot)
      const backupFiles = fixtureFiles.filter((relative) => /\.backup(?:\.|$)/.test(path.posix.basename(relative)))
      // Backup coverage must not depend on historical artifacts in the checkout.
      expect(backupFiles.length).toBeGreaterThan(0)
      const filter = createMatcher(fixture.root, entry).createFilter()
      for (const relative of backupFiles) {
        const absolute = path.join(sourceRoot, relative)
        expect(filter(absolute, await stat(absolute))).toBe(false)
      }
      await copyWithEntry(fixture.root, fixture.destination, entry)
      for (const relative of backupFiles) {
        expect(existsSync(path.join(fixture.destination, 'configs', relative))).toBe(false)
      }
      const copied = path.join(fixture.destination, 'configs', 'pages')
      expect(existsSync(path.join(copied, 'formal.json'))).toBe(true)
      expect(existsSync(path.join(copied, 'regular.json'))).toBe(true)
      expect(existsSync(path.join(copied, 'nested', 'other.txt'))).toBe(true)
      expect(existsSync(path.join(copied, 'contains.backup.json'))).toBe(false)
      expect(existsSync(path.join(copied, 'legacy.backup'))).toBe(false)
      expect(existsSync(path.join(copied, 'legacy.json.backup.2026-04-02T09-43-11-189Z'))).toBe(false)
      expect(existsSync(path.join(copied, 'nested', 'nested.backup.2026-04-02T09-43-11-189Z'))).toBe(false)
    } finally {
      await rm(fixture.root, { recursive: true, force: true })
    }
  })

  it('夹具初始化失败时清理已创建的临时根目录并保留原异常', async () => {
    let root: string | undefined
    try {
      await expect(makeFixture({ onRootCreated: (createdRoot) => { root = createdRoot }, failAfterFormal: true }))
        .rejects.toThrow('controlled fixture initialization failure')
      expect(root).toBeDefined()
      expect(existsSync(root as string)).toBe(false)
    } finally {
      if (root !== undefined && existsSync(root)) {
        await rm(root, { recursive: true, force: true })
      }
    }
  })

  it('清理失败时同时保留初始化异常和清理异常', async () => {
    let root: string | undefined
    const cleanupError = new Error('controlled cleanup failure')
    let thrown: unknown
    try {
      try {
        await makeFixture({
          onRootCreated: (createdRoot) => { root = createdRoot },
          failAfterFormal: true,
          removeRoot: async () => { throw cleanupError },
        })
      } catch (error) {
        thrown = error
      }
      expect(thrown).toMatchObject({
        message: 'fixture initialization and cleanup failed',
        initializationError: expect.objectContaining({ message: 'controlled fixture initialization failure' }),
        cleanupError,
      })
    } finally {
      if (root !== undefined && existsSync(root)) {
        await rm(root, { recursive: true, force: true })
      }
    }
  })

  it('实际项目 configs 的全部正式文件保留且全部历史备份排除', async () => {
    const entry = getConfigsEntry()
    const sourceRoot = path.resolve(process.cwd(), 'configs')
    const sourceFiles = await listFiles(sourceRoot)
    const backupFiles = sourceFiles.filter((relative) => /\.backup(?:\.|$)/.test(path.posix.basename(relative)))
    const regularFiles = sourceFiles.filter((relative) => !backupFiles.includes(relative))
    expect(regularFiles.length).toBeGreaterThan(0)
    const matcher = createMatcher(process.cwd(), entry)
    const filter = matcher.createFilter()
    for (const relative of regularFiles) {
      const absolute = path.join(sourceRoot, relative)
      expect(filter(absolute, await stat(absolute))).toBe(true)
    }
    for (const relative of backupFiles) {
      const absolute = path.join(sourceRoot, relative)
      expect(filter(absolute, await stat(absolute))).toBe(false)
    }
  })

  it('修复前没有 filter 时会复制历史备份，证明测试确实覆盖配置行为', async () => {
    const entry = getConfigsEntry()
    const fixture = await makeFixture()
    try {
      const preFixEntry = { from: entry.from, to: entry.to }
      await copyWithEntry(fixture.root, fixture.destination, preFixEntry)
      const copied = path.join(fixture.destination, 'configs', 'pages')
      expect(existsSync(path.join(copied, 'legacy.backup'))).toBe(true)
      expect(existsSync(path.join(copied, 'legacy.json.backup.2026-04-02T09-43-11-189Z'))).toBe(true)
      expect(existsSync(path.join(copied, 'nested', 'nested.backup.2026-04-02T09-43-11-189Z'))).toBe(true)
    } finally {
      await rm(fixture.root, { recursive: true, force: true })
    }
  })
})
