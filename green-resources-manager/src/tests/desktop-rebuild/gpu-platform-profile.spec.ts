// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

const main = readFileSync(fileURLToPath(new URL('../../../electron/main.js', import.meta.url)), 'utf8')
const source = readFileSync(fileURLToPath(new URL('../../../electron/services/electron-early-startup.js', import.meta.url)), 'utf8')
function run(platform: string, env: Record<string, string> = {}, gpu = 'NVIDIA', repetitions = 1) {
  const switches: Record<string, string | undefined> = {}
  let appended = 0
  let probes = 0
  let disabled = false
  const module = { exports: {} as { configureEarlyStartup?: (app: unknown) => void } }
  const app = {
    disableHardwareAcceleration: () => { disabled = true },
    commandLine: { appendSwitch: (key: string, value?: string) => { appended++; switches[key] = value } }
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
  return { switches, probes, disabled, appended }
}
describe('desktop GPU platform defaults', () => {
  it('uses the exported early-startup service in main and configures only once', () => {
    expect(main).toContain("require('./services/electron-early-startup').configureEarlyStartup(app)")
    expect(main).not.toContain('const disableGpu =')
    const result = run('win32', { GRM_GPU_PROFILE: 'nvidia' }, 'NVIDIA', 2)
    expect(result.probes).toBe(0)
    expect(result.appended).toBe(2)
    expect(result.switches['disable-features']).toBe('CanvasOopRasterization,Vulkan')
  })
  it.each(['linux', 'darwin'])('leaves backend selection native on %s', platform => {
    const result = run(platform)
    expect(result.probes).toBe(0)
    expect(result.switches).not.toHaveProperty('use-angle')
    expect(result.switches).not.toHaveProperty('disable-direct-composition')
    expect(result.switches).toEqual({})
  })
  it('lets Chromium select the ordinary Windows backend without a subprocess', () => {
    const result = run('win32')
    expect(result.switches).toEqual({})
    expect(result.probes).toBe(0)
    expect(result.disabled).toBe(false)
  })
  it('preserves an explicitly selected Windows AMD profile', () => {
    const result = run('win32', { GRM_GPU_PROFILE: 'AMD', GRM_ANGLE: 'D3D11' })
    expect(result.switches['disable-features']).toBe('CanvasOopRasterization')
    expect(result.switches['use-angle']).toBe('d3d11')
    expect(result.switches).not.toHaveProperty('disable-direct-composition')
  })
  it('keeps explicit compatibility profiles on non-Windows platforms free of Windows composition flags', () => {
    const result = run('darwin', { GRM_GPU_PROFILE: 'intel' })
    expect(result.switches).toEqual({ 'disable-features': 'CanvasOopRasterization' })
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
  it('gives the Electron software-rendering override priority over backend/profile requests', () => {
    const result = run('win32', { ELECTRON_DISABLE_GPU: '1', GRM_ANGLE: 'gl', GRM_GPU_PROFILE: 'amd' })
    expect(result.disabled).toBe(true)
    expect(Object.keys(result.switches)).toEqual(['disable-gpu', 'disable-gpu-compositing'])
  })
})
