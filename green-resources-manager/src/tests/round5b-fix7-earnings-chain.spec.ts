/** 轻量桌宠与现有专用 preload 的隔离契约。 */
import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

describe('Round 5B-Fix 7 — pet-preload 资源计数能力', () => {
  it('pet-preload 与主进程窗口模块均无旧活动通道', () => {
    const src = read('electron/preload/pet-preload.js')
    const main = read('electron/window/pet-window.js')
    const retired = /(?:get|save)-pet-(?:data|affection)|get-pet-(?:games-data|resource-counts)/
    expect(src).not.toMatch(retired)
    expect(main).not.toMatch(retired)
    expect(main).not.toContain('pet-data.json')
    expect(src).not.toMatch(/readJsonFile/)
    expect(src).not.toMatch(/sqlite-/)
  })
})

it('轻量桌宠源码与旧收益模块分离', () => {
  expect(existsSync(join(process.cwd(), 'src/composables/pet/usePetEarnings.ts'))).toBe(false)
  expect(existsSync(join(process.cwd(), 'src/composables/pet/usePetResourceEarnings.ts'))).toBe(false)
  const view = read('src/components/pet/PetView.vue')
  expect(view).not.toMatch(/usePet(?:Resource)?Earnings|getPetResourceCounts|savePetData/)
})
