import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

function fixture() {
  const source = readFileSync('src/tests/recommendation-performance.spec.ts', 'utf8').replace(/\r\n/g, '\n')
  const start = source.indexOf('/**\n * 约 1ms 异步让出')
  const end = source.indexOf('/**\n * mock 外部文件访问', start)
  if (start < 0 || end < 0) throw new Error('actual delay fixture boundary missing')
  const compiled = ts.transpileModule(source.slice(start, end), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  let now = 0
  const scheduled: Array<() => void> = []
  const delay: () => Promise<void> = runInNewContext(`${compiled}; delayApprox1ms`, {
    performance: { now: () => now }, setImmediate: (callback: () => void) => scheduled.push(callback),
  })
  return { delay, scheduled, tick: async (time: number) => { now = time; const callbacks = scheduled.splice(0); callbacks.forEach(callback => callback()); await Promise.resolve() } }
}

describe('actual performance fixture asynchronous delay', () => {
  it('shares one polling callback without shortening any of 32 access delays', async () => {
    const f = fixture()
    let complete = 0
    const pending = Array.from({ length: 32 }, () => f.delay().then(() => { complete++ }))
    expect(f.scheduled).toHaveLength(1)
    await f.tick(0.89)
    expect(complete).toBe(0)
    expect(f.scheduled).toHaveLength(1)
    await f.tick(0.9)
    await Promise.all(pending)
    expect(complete).toBe(32)
    expect(f.scheduled).toHaveLength(0)
  })

  it('preserves each later request deadline and leaves no scheduled work', async () => {
    const f = fixture()
    let complete = 0
    const first = f.delay().then(() => { complete++ })
    await f.tick(0.5)
    const second = f.delay().then(() => { complete++ })
    await f.tick(0.91)
    await first
    expect(complete).toBe(1)
    await f.tick(1.41)
    await second
    expect(complete).toBe(2)
    expect(f.scheduled).toHaveLength(0)
  })
})
