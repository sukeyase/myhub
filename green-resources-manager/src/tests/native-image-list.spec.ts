import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const AdmZip = require('adm-zip')
const handlersPath = require.resolve('../../electron/ipc/file-handlers')
const requireFromHandler = createRequire(handlersPath)

it('lists real directory and CBZ images in numeric order while omitting other entries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'myhub-image-list-'))
  try {
    const handlers = new Map<string, (event: object, path: string) => Promise<unknown>>()
    const module = { exports: { registerIpcHandlers: (_ipc: object, _files: object) => {} } }
    runInNewContext(readFileSync(handlersPath, 'utf8'), {
      module, console,
      require: (name: string) => {
        if (name === 'electron') return { shell: {} }
        if (name === '../utils/ipc-gate') return {
          secureHandle: (_ipc: object, channel: string, callback: (event: object, path: string) => Promise<unknown>) => handlers.set(channel, callback),
        }
        return requireFromHandler(name)
      },
    })
    module.exports.registerIpcHandlers({}, {})

    await writeFile(join(root, '1.txt'), 'not an image')
    await writeFile(join(root, '10.jpg'), 'first image fixture')
    await writeFile(join(root, '2.PNG'), 'second image fixture')
    await mkdir(join(root, '3.jpg'))
    const zip = new AdmZip()
    zip.addFile('chapter/10.jpg', Buffer.from('first image fixture'))
    zip.addFile('chapter/2.PNG', Buffer.from('second image fixture'))
    zip.addFile('chapter/1.txt', Buffer.from('not an image'))
    const archive = join(root, '漫画 #100%.cbz')
    zip.writeZip(archive)

    expect(await handlers.get('list-image-files')!({}, root)).toEqual({
      success: true, files: [join(root, '2.PNG'), join(root, '10.jpg')],
    })
    expect(await handlers.get('list-image-files-in-archive')!({}, archive)).toEqual({
      success: true, files: ['chapter/2.PNG', 'chapter/10.jpg'],
    })
    expect(await handlers.get('list-image-files-in-archive')!({}, join(root, 'missing.zip'))).toEqual({
      success: false, error: '压缩包不存在',
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
