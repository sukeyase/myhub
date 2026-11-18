import { createRequire } from 'node:module'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { getFolderSize } = require('../../electron/utils/folder-size') as {
  getFolderSize(path: string): Promise<number>
}

it('counts nested files asynchronously, including when a file selects its containing folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'myhub-folder-size-'))
  try {
    const nested = join(root, '子目录 #100%')
    await mkdir(nested)
    await writeFile(join(root, 'entry.exe'), '123')
    await writeFile(join(nested, 'sample'), '4567')

    expect(await getFolderSize(root)).toBe(7)
    expect(await getFolderSize(join(root, 'entry.exe'))).toBe(7)
    await expect(getFolderSize(join(root, 'missing'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('does not recurse into a junction to an ancestor', async () => {
  const root = await mkdtemp(join(tmpdir(), 'myhub-folder-size-junction-'))
  try {
    const nested = join(root, 'nested')
    await mkdir(nested)
    await writeFile(join(nested, 'data'), '12345')
    await symlink(root, join(nested, 'again'), process.platform === 'win32' ? 'junction' : 'dir')

    expect(await getFolderSize(root)).toBe(5)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
