import { createRequire } from 'node:module'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { readJsonFile, writeJsonFile } = require('../../electron/utils/file-utils')

it('commits queued writes in order and retains the previous JSON in exclusive backups', async () => {
  const root = await mkdtemp(join(tmpdir(), 'myhub-json-commit-'))
  try {
    const target = join(root, '合成 #100%.json')
    const legacyStage = target + '.tmp'
    await writeFile(legacyStage, 'Existing out-of-band file')
    await writeFile(target, '{"value":"old"}')

    const responses = await Promise.all([
      writeJsonFile(target, '{'),
      writeJsonFile(target, { value: 'first' }),
      writeJsonFile(target, '{"value":"second"}'),
    ])

    expect(responses).toEqual([
      expect.objectContaining({ success: false }),
      { success: true },
      { success: true },
    ])
    expect(await readJsonFile(target)).toEqual({ success: true, data: { value: 'second' } })
    expect(await readFile(legacyStage, 'utf8')).toBe('Existing out-of-band file')
    const entries = await readdir(root)
    expect(entries.filter(name => name.startsWith('.json-write-'))).toEqual([])
    const backups = await Promise.all(entries
      .filter(name => name.includes('.backup.'))
      .map(name => readFile(join(root, name), 'utf8')))
    expect(backups.map(bytes => JSON.parse(bytes).value).sort()).toEqual(['first', 'old'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
