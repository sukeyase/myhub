/**
 * Round 5B-Fix 10 Lite — 仅显示桌宠渲染布局。
 *
 * 覆盖：
 *  - PetView 使用 100% 窗口尺寸（不再 width:800px）；不存在 left:500px 旧菜单定位；
 *  - 角色与交互区域几何一致且来自 shared/pet-layout.json（唯一事实来源）；
 *  - 角色完整位于窗口范围内（水平居中、靠近底部、不裁切）；
 *  - 活动仍完全关闭：不调用 getPetResourceCounts / savePetData / 收益定时器；
 *  - 构建产物仍包含 pet.html 与桌宠角色资产。
 * 全部使用 mock / jsdom；不访问真实 SaveData。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import petLayout from '../../shared/pet-layout.json'
import { PET_ACTIVITY_ENABLED } from '../config/petActivity'

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

describe('Round 5B-Fix 10 Lite — PetView 源码布局契约', () => {
  const src = read('src/components/pet/PetView.vue')
  it('不再使用旧菜单 width:800px 布局', () => {
    expect(src).not.toContain('width: 800px')
    expect(src).not.toContain('left: 500px')
  })
  it('PetView 铺满当前窗口（width/height 100%）', () => {
    expect(src).toContain('width: 100%')
    expect(src).toContain('height: 100%')
  })
  it('角色/交互区域几何来自 shared/pet-layout.json（spriteBoxStyle）', () => {
    expect(src).toContain("import petLayout from '../../../shared/pet-layout.json'")
    expect(src).toContain('petLayout.safeMargin')
    expect(src).toContain('petLayout.spriteWidth')
    expect(src).toContain('petLayout.spriteHeight')
  })
  it('共享布局配置为唯一事实来源（主进程与渲染进程共用）', () => {
    const petWinSrc = read('electron/window/pet-window.js')
    expect(petWinSrc).toContain("require('../../shared/pet-layout.json')")
    expect(petWinSrc).toContain('petLayout.liteWindowWidth')
    // 渲染进程 petActivity 从同一 JSON 读取 activityEnabled
    const activitySrc = read('src/config/petActivity.ts')
    expect(activitySrc).toContain("import petLayout from '../../shared/pet-layout.json'")
    expect(activitySrc).toContain('petLayout.activityEnabled')
  })
})

describe('Round 5B-Fix 10 Lite — PetView 挂载布局', () => {
  let getPetResourceCountsSpy: ReturnType<typeof vi.fn>
  let savePetDataSpy: ReturnType<typeof vi.fn>
  let setIntervalSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    getPetResourceCountsSpy = vi.fn(async () => ({ ok: true, data: { games: 1, novels: 1, videos: 1, images: 1, audios: 1, total: 5 } }))
    savePetDataSpy = vi.fn(async () => ({ success: true }))
    setIntervalSpy = vi.spyOn(window, 'setInterval')
    ;(window as any).electronAPI = {
      getPetData: vi.fn(async () => ({ success: true, affection: 0, affectionLevel: null, affectionExp: null, appetite: 0, sleepiness: 0, libido: 0, coins: 100, lastEarningsTime: null })),
      getPetResourceCounts: getPetResourceCountsSpy,
      savePetData: savePetDataSpy,
      getPetWindowZoom: vi.fn(async () => ({ success: true, zoomLevel: 0 })),
      getPetWindowPosition: vi.fn(async () => ({ success: true, x: 0, y: 0 })),
      movePetWindow: vi.fn(async () => ({ success: true })),
    }
  })
  afterEach(() => {
    vi.restoreAllMocks()
    delete (window as any).electronAPI
  })

  it('角色与交互区域几何一致，且来自共享配置（水平居中、靠近底部）', async () => {
    const PetView = (await import('../components/pet/PetView.vue')).default
    const w = mount(PetView as any)
    await flushPromises()
    const spriteStyle = (w.find('.pet-image').element as HTMLElement).style
    const interactionStyle = (w.find('.interaction-area').element as HTMLElement).style
    // 与 shared/pet-layout.json 一致
    expect(spriteStyle.left).toBe(`${petLayout.safeMargin}px`)
    expect(spriteStyle.bottom).toBe(`${petLayout.safeMargin}px`)
    expect(spriteStyle.width).toBe(`${petLayout.spriteWidth}px`)
    expect(spriteStyle.height).toBe(`${petLayout.spriteHeight}px`)
    // 交互区域与角色几何一致
    expect(interactionStyle.left).toBe(spriteStyle.left)
    expect(interactionStyle.width).toBe(spriteStyle.width)
    expect(interactionStyle.height).toBe(spriteStyle.height)
    w.unmount()
  })

  it('角色完整位于窗口范围内（不裁切、无横向滚动）', async () => {
    const PetView = (await import('../components/pet/PetView.vue')).default
    const w = mount(PetView as any)
    await flushPromises()
    const sprite = w.find('.pet-image')
    const spriteRect = sprite.element.getBoundingClientRect()
    const rootRect = w.find('.pet-view').element.getBoundingClientRect()
    // 角色右侧不超过窗口右缘；角色底部靠近窗口底部
    expect(spriteRect.right).toBeLessThanOrEqual(rootRect.right + 1)
    expect(spriteRect.left).toBeGreaterThanOrEqual(rootRect.left - 1)
    expect(spriteRect.bottom).toBeLessThanOrEqual(rootRect.bottom + 1)
    expect(spriteRect.top).toBeGreaterThanOrEqual(rootRect.top - 1)
    w.unmount()
  })

  it('活动仍完全关闭：挂载后不查询资源统计、不保存、无收益定时器', async () => {
    expect(PET_ACTIVITY_ENABLED).toBe(false)
    const PetView = (await import('../components/pet/PetView.vue')).default
    const w = mount(PetView as any)
    await flushPromises()
    expect(getPetResourceCountsSpy).not.toHaveBeenCalled()
    expect(savePetDataSpy).not.toHaveBeenCalled()
    expect(setIntervalSpy).not.toHaveBeenCalled()
    // 活动 UI 不渲染
    expect(w.find('.pet-menu').exists()).toBe(false)
    expect(w.find('#debug-toggle').exists()).toBe(false)
    w.unmount()
  })
})

describe('Round 5B-Fix 10 Lite — 构建产物', () => {
  it('dist 仍包含 pet.html 与桌宠角色资产', () => {
    const distRoot = process.env.GRM_QA_DIST_ROOT || join(process.cwd(), 'dist')
    expect(existsSync(join(distRoot, 'pet.html'))).toBe(true)
    const petHtml = readFileSync(join(distRoot, 'pet.html'), 'utf8')
    expect(petHtml).toContain('assets/pet-')
    expect(existsSync(join(distRoot, 'imgs', 'pets', 'tianai-xing', 'spritesheet.webp'))).toBe(true)
    expect(existsSync(join(distRoot, 'pet-placeholder.svg'))).toBe(true)
  })
})
