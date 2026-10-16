// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

const main = readFileSync(fileURLToPath(new URL('../../../electron/main.js', import.meta.url)), 'utf8')
const source = readFileSync(fileURLToPath(new URL('../../../electron/services/electron-early-startup.js', import.meta.url)), 'utf8')
function run(platform: string, env: Record<string, string> = {}, gpu = 'NVIDIA', repetitions = 1) {
  const switches: Record<string, string | undefined> = {}
  let probes = 0
  let disabled = false
  const module = { exports: {} as { configureEarlyStartup?: (app: unknown) => void } }
  const app = {
    disableHardwareAcceleration: () => { disabled = true },
    commandLine: { appendSwitch: (key: string, value?: string) => { switches[key] = value } }
  }
  runInNewContext(source, {
    module,
    process: { platform, env },
    console: { log() {} },
    require(name: string) {
      if (name !== 'child_process') throw new Error(name)
      return { spawnSync() { probes++; return { stdout: JSON.stringify([gpu]) } } }
    }
  })
  expect(module.exports.configureEarlyStartup).toBeTypeOf('function')
  for (let i = 0; i < repetitions; i++) expect(module.exports.configureEarlyStartup!(app)).toBeUndefined()
  return { switches, probes, disabled }
}
describe('desktop GPU platform defaults', () => {
  it('uses the exported early-startup service in main and configures only once', () => {
    expect(main).toContain("require('./services/electron-early-startup').configureEarlyStartup(app)")
    expect(main).not.toContain('const disableGpu =')
    expect(run('win32', {}, 'NVIDIA', 2).probes).toBe(1)
  })
  it.each(['linux', 'darwin'])('leaves backend selection native on %s', platform => {
    const result = run(platform)
    expect(result.probes).toBe(0)
    expect(result.switches).not.toHaveProperty('use-angle')
    expect(result.switches).not.toHaveProperty('disable-direct-composition')
    expect(result.switches['disable-features']).not.toContain('Vulkan')
  })
  it('preserves Windows D3D11 and GPU probing', () => {
    const result = run('win32')
    expect(result.switches['use-angle']).toBe('d3d11')
    expect(result.probes).toBe(1)
    expect(result.switches).toHaveProperty('disable-direct-composition')
  })
  it('preserves the Windows AMD profile', () => {
    const result = run('win32', {}, 'AMD Radeon')
    expect(result.switches['disable-features']).toBe('CanvasOopRasterization')
    expect(result.switches).not.toHaveProperty('disable-direct-composition')
  })
  it('honors an explicit backend override on Linux', () => {
    expect(run('linux', { GRM_ANGLE: 'GL' }).switches['use-angle']).toBe('gl')
  })
  it.each(['linux', 'win32'])('preserves opt-in software rendering on %s', platform => {
    const result = run(platform, { GRM_DISABLE_GPU: '1' })
    expect(result.disabled).toBe(true)
    expect(result.probes).toBe(0)
    expect(result.switches).toHaveProperty('disable-gpu')
    expect(result.switches).not.toHaveProperty('use-angle')
  })
})
