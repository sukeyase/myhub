// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const script = fileURLToPath(new URL('../../scripts/roadmap/s00-benchmark.cjs', import.meta.url))
const operations = ['coldStartup', 'globalSearch', 'tagFilter'] as const
const metrics = ['durationMs', 'rssBytes', 'heapUsedBytes'] as const

describe('S00 synthetic benchmark', () => {
  it('measures the three production paths and emits only aggregate evidence', () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), 'myhub-s00-smoke-test-'))
    try {
      const result = spawnSync(process.execPath, [script, '--quick'], {
        encoding: 'utf8',
        env: { ...process.env, TEMP: temporaryRoot, TMP: temporaryRoot, TMPDIR: temporaryRoot },
        timeout: 15_000,
        windowsHide: true,
      })
      expect(result.status, result.stderr).toBe(0)
      expect(result.stderr).toBe('')
      expect(result.stdout).not.toMatch(/PRIVATE_CANARY_7429|bench-\d{6}|benchmarkneedle|benchmark-focus/)
      expect(result.stdout).not.toContain(temporaryRoot)
      expect(result.stdout).not.toContain(JSON.stringify(temporaryRoot).slice(1, -1))

      const output = JSON.parse(result.stdout)
      expect(output).toMatchObject({ quick: true, rounds: 2, warmupRounds: 1, percentileMethod: 'nearest-rank' })
      expect(output.datasets).toHaveLength(1)
      const [dataset] = output.datasets
      expect(dataset.resources).toBe(120)
      for (const operation of operations) {
        expect(output.timing[operation]).toEqual(expect.any(String))
        for (const metric of metrics) {
          const { samples, p50, p95 } = dataset[operation][metric]
          expect(samples).toHaveLength(output.rounds)
          expect(samples.every((value: number) => Number.isFinite(value) && value > 0)).toBe(true)
          expect(p50).toBe(Math.min(...samples))
          expect(p95).toBe(Math.max(...samples))
        }
      }
      expect(readdirSync(temporaryRoot)).toEqual([])
    } finally {
      // Leave unexpected entries in place for diagnosis.
      if (readdirSync(temporaryRoot).length === 0) rmdirSync(temporaryRoot)
    }
  }, 20_000)

  it('rejects external fixture overrides without echoing the supplied value', () => {
    const result = spawnSync(process.execPath, [script, '--db=PRIVATE_CANARY_7429'], {
      encoding: 'utf8',
      timeout: 5_000,
      windowsHide: true,
    })
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toMatch(/Usage:/)
    expect(result.stderr).not.toContain('PRIVATE_CANARY_7429')
  })
})
