import { createRequire } from 'node:module'
import fs from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const runner = require('../../scripts/round23-electron-accept.cjs')
const projectRoot = resolve(__dirname, '../..')
const entry = resolve(projectRoot, 'src/main.ts')
const source = fs.readFileSync(entry, 'utf8')

function replaceExactlyOnce(before: string, after: string) {
  expect(source.split(before)).toHaveLength(2)
  return source.replace(before, after)
}

function verifyMain(mainSource: string) {
  return runner.verifyBatchImportR8Anchors({
    root: projectRoot,
    runnerPath: resolve(projectRoot, 'scripts/round23-electron-accept.cjs'),
    fsImpl: {
      ...fs,
      readFileSync(file: fs.PathLike, options: BufferEncoding) {
        return file === entry ? mainSource : fs.readFileSync(file, options)
      },
    },
  })
}

it('qualifies the guarded ordinary renderer entry and rejects eager ordinary imports', () => {
  expect(verifyMain(source).sourceEvidence.entry.main.initCallCount).toBe(1)
  expect(() => verifyMain("import './router'\n" + source)).toThrow('R8 main entry imports must bind')
  expect(() => verifyMain(replaceExactlyOnce(
    '  const reviewState = await readLibraryReview()',
    "  void import('./App.vue')\n  const reviewState = await readLibraryReview()",
  ))).toThrow('R8 main entry imports must bind')
})

it('rejects pending review opening the ordinary app or binding the wrong review role', () => {
  expect(() => verifyMain(replaceExactlyOnce("reviewState !== 'completed'", "reviewState !== 'pending'"))).toThrow('R8 main entry imports must bind')
  expect(() => verifyMain(replaceExactlyOnce('createApp(LibraryReviewStartup,', 'createApp(App,'))).toThrow('R8 main entry imports must bind')
  expect(() => verifyMain(replaceExactlyOnce('onLibrarySessionChanged?.(applyLibrarySession)', 'onLibrarySessionChanged?.(readLibraryReview)'))).toThrow('R8 main entry imports must bind')
})
