/**
 * Round 5B-Fix 7 — 桌宠资源收益链路契约（源码 + 依赖）。
 *
 * 验证：
 *  - PetMenuEarnings.vue / usePetResourceEarnings.ts 不再 import SaveManager；
 *  - 两者改用专用只读聚合接口 window.electronAPI.getPetResourceCounts；
 *  - 废弃 usePetEarnings.ts 已删除（无残留引用）；
 *  - 收益文件不再输出每秒/调试 console.log，收益日志不含 Emoji；
 *  - pet-preload 暴露 getPetResourceCounts（而非 getPetGamesData / readJsonFile）。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

describe('Round 5B-Fix 7 — 收益链路移除 SaveManager 依赖', () => {
  it('PetMenuEarnings.vue 不再 import SaveManager，改用 getPetResourceCounts', () => {
    const src = read('src/components/pet/PetMenuEarnings.vue')
    expect(src).not.toMatch(/from\s+['"]\.\.\/\.\.\/utils\/SaveManager['"]/)
    expect(src).not.toContain('saveManager.')
    expect(src).not.toContain('loadGames')
    expect(src).toContain('getPetResourceCounts')
  })
  it('usePetResourceEarnings.ts 不再 import SaveManager，改用 getPetResourceCounts', () => {
    const src = read('src/composables/pet/usePetResourceEarnings.ts')
    expect(src).not.toMatch(/from\s+['"]\.\.\/\.\.\/utils\/SaveManager['"]/)
    expect(src).not.toContain('saveManager.')
    expect(src).not.toContain('loadGames')
    expect(src).toContain('getPetResourceCounts')
  })
  it('Round 5B-Fix 8：usePetResourceEarnings.ts 有独立 countError 且失败不覆盖计数', () => {
    const src = read('src/composables/pet/usePetResourceEarnings.ts')
    expect(src).toContain('const countError = ref(false)')
    expect(src).toContain('countError.value = true')
    // 失败分支不把计数清 0（只在成功分支赋值计数）
    expect(src).toMatch(/if \(result && result\.ok && result\.data\) \{/)
    expect(src).not.toMatch(/countError\.value = true[\s\S]{0,80}gameCount\.value = 0/)
  })
  it('Round 5B-Fix 8：PetMenuEarnings.vue 有错误提示 + 重试按钮 + 四语言文案（无 Emoji）', () => {
    const src = read('src/components/pet/PetMenuEarnings.vue')
    expect(src).toContain('countError')
    expect(src).toContain('earnings-retry-btn')
    expect(src).toContain('retryLoad')
    // 四语言
    expect(src).toContain('zh-CN')
    expect(src).toContain('zh-TW')
    expect(src).toContain('en')
    expect(src).toContain('ja')
    expect(src).not.toMatch(/💰/)
  })
  it('废弃 usePetEarnings.ts 已删除，轻量桌宠不加载收益逻辑', () => {
    expect(existsSync(join(process.cwd(), 'src/composables/pet/usePetEarnings.ts'))).toBe(false)
    const view = read('src/components/pet/PetView.vue')
    expect(view).not.toContain('usePetEarnings')
    expect(view).not.toContain('usePetResourceEarnings')
  })
})

describe('Round 5B-Fix 7 — 收益调试输出清理', () => {
  it('PetMenuEarnings.vue 无每秒 console.log / watch 调试日志 / Emoji 收益日志', () => {
    const src = read('src/components/pet/PetMenuEarnings.vue')
    expect(src).not.toMatch(/console\.(log|debug)\s*\(/)
    expect(src).not.toMatch(/💰/)
  })
  it('usePetResourceEarnings.ts 无收益 Emoji 日志 / 每秒日志', () => {
    const src = read('src/composables/pet/usePetResourceEarnings.ts')
    expect(src).not.toMatch(/console\.(log|debug)\s*\(/)
    expect(src).not.toMatch(/💰/)
  })
})

describe('Round 5B-Fix 7 — pet-preload 资源计数能力', () => {
  it('pet-preload 暴露 getPetResourceCounts，不暴露 getPetGamesData / readJsonFile / sqlite', () => {
    const src = read('electron/preload/pet-preload.js')
    expect(src).toContain("getPetResourceCounts: () => ipcRenderer.invoke('get-pet-resource-counts')")
    expect(src).not.toContain('get-pet-games-data')
    expect(src).not.toMatch(/readJsonFile/)
    expect(src).not.toMatch(/sqlite-/)
  })
})
