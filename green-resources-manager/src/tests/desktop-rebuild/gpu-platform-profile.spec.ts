// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

const main = readFileSync(fileURLToPath(new URL('../../../electron/main.js', import.meta.url)), 'utf8')
const start = main.indexOf('const disableGpu =')
const end = main.indexOf('// 是否启用最小化到托盘功能', start)
const source = main.slice(start, end)
function run(platform: string, env: Record<string, string> = {}, gpu = 'NVIDIA') {
  const switches: Record<string, string | undefined> = {}
  let probes = 0
  let disabled = false
  runInNewContext(source, {
    process: { platform, env },
    app: {
      disableHardwareAcceleration: () => { disabled = true },
      commandLine: { appendSwitch: (key: string, value?: string) => { switches[key] = value } }
    },
    console: { log() {} },
    require(name: string) {
      if (name !== 'child_process') throw new Error(name)
      return { spawnSync() { probes++; return { stdout: JSON.stringify([gpu]) } } }
    }
  })
  return { switches, probes, disabled }
}
describe('desktop GPU platform defaults', () => {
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
