import { createRequire } from 'node:module'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const api = require('../../electron/utils/file-utils')

it('reports the actual bytes of a local UTF-8 file and rejects a file as a directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'myhub-fs-ops-'))
  try {
    const directory = join(root, '测试 dir')
    const path = join(directory, '样本 #100%.txt')
    expect(await api.ensureDirectory(directory)).toEqual({ success: true })
    const content = '中文 abc\n'
    await writeFile(path, content)
    expect(await api.listFiles(directory)).toEqual({ success: true, files: ['样本 #100%.txt'] })
    expect(await api.getFileStats(path)).toMatchObject({ success: true, isFile: true, size: Buffer.byteLength(content) })
    expect(await api.readTextFile(path)).toMatchObject({
      success: true, content, fileSize: Buffer.byteLength(content), wordCount: 5, encoding: 'utf-8',
    })
    expect(await api.ensureDirectory(path)).toMatchObject({ success: false })
    expect(await api.getFileStats(join(root, 'missing.txt'))).toEqual({ success: false, error: '文件不存在' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
