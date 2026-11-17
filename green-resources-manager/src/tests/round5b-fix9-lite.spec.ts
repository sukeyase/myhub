/**
 * Round 5B-Fix 9 Lite — 桌宠“仅显示版本”行为测试。
 *
 * 覆盖：
 *  - 活动总开关默认关闭（PET_ACTIVITY_ENABLED === false）；
 *  - usePetResourceEarnings 关闭时：不调用 getPetResourceCounts、不产生收益、
 *    不修改 coins / lastEarningsTime、不调用 savePetData、不注册收益定时器；
 *  - PetView 挂载后：不调用 getPetResourceCounts / savePetData，活动 UI
 *    （菜单 / 输入 / 对话框 / 调试）不渲染，桌宠角色组件正常渲染；
 *  - AnimatedPetSprite：正常渲染；角色资源失败时显示安全占位；
 *  - 构建产物包含 pet.html 及所需角色资产。
 * 全部使用 mock / jsdom；不访问真实 SaveData / database.db。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { PET_ACTIVITY_ENABLED } from '../config/petActivity'
import { usePetResourceEarnings } from '../composables/pet/usePetResourceEarnings'
import AnimatedPetSprite from '../components/pet/AnimatedPetSprite.vue'

describe('Round 5B-Fix 9 Lite — 活动总开关', () => {
  it('PET_ACTIVITY_ENABLED 默认为关闭（false），唯一事实来源 shared/pet-layout.json', () => {
    expect(PET_ACTIVITY_ENABLED).toBe(false)
    const layout = JSON.parse(readFileSync(join(process.cwd(), 'shared/pet-layout.json'), 'utf8'))
    expect(layout.activityEnabled).toBe(false)
    // petActivity.ts 从共享 JSON 读取，不散落第二份开关数值
    const src = readFileSync(join(process.cwd(), 'src/config/petActivity.ts'), 'utf8')
    expect(src).toContain("import petLayout from '../../shared/pet-layout.json'")
    expect(src).toContain('petLayout.activityEnabled')
  })
})

describe('Round 5B-Fix 9 Lite — usePetResourceEarnings 关闭时纯 no-op', () => {
  const coins = { value: 100 }
  const lastEarningsTime = { value: '2026-01-01T00:00:00.000Z' }
  let savePetData: () => Promise<void>
  let setIntervalSpy: ReturnType<typeof vi.spyOn>
  let getPetResourceCountsSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    savePetData = vi.fn(async () => {}) as unknown as () => Promise<void>
    getPetResourceCountsSpy = vi.fn(async () => ({ ok: true, data: { games: 5, novels: 1, videos: 2, images: 3, audios: 1, total: 12 } }))
    ;(window as any).electronAPI = { getPetResourceCounts: getPetResourceCountsSpy }
    setIntervalSpy = vi.spyOn(window, 'setInterval')
    coins.value = 100
    lastEarningsTime.value = '2026-01-01T00:00:00.000Z'
  })
  afterEach(() => {
    vi.restoreAllMocks()
    delete (window as any).electronAPI
  })

  function mountEarnings() {
    const Wrapper = defineComponent({
      setup() {
        return usePetResourceEarnings(coins, lastEarningsTime, savePetData)
      },
      template: '<div />',
    })
    const w = mount(Wrapper)
    return { w, api: (w.vm as any) }
  }

  it('挂载后不调用 getPetResourceCounts / 不启动收益定时器', async () => {
    const { api } = mountEarnings()
    await flushPromises()
    // PET_ACTIVITY_ENABLED=false → onMounted 直接返回，不注册 setTimeout/setInterval
    expect(getPetResourceCountsSpy).not.toHaveBeenCalled()
    expect(setIntervalSpy).not.toHaveBeenCalled()
    expect(api.countError).toBe(false) // vm 代理已解包 ref
  })

  it('调用 loadResourceCount / generateEarnings / startEarningsTimer 均为 no-op，不产生收益', async () => {
    const { api } = mountEarnings()
    await api.loadResourceCount()
    await api.generateEarnings()
    api.startEarningsTimer()
    await flushPromises()
    expect(getPetResourceCountsSpy).not.toHaveBeenCalled()
    expect(savePetData).not.toHaveBeenCalled()
    expect(coins.value).toBe(100) // coins 不变
    expect(lastEarningsTime.value).toBe('2026-01-01T00:00:00.000Z') // lastEarningsTime 不变
    expect(setIntervalSpy).not.toHaveBeenCalled() // 无收益定时器
  })

  it('即使 lastEarningsTime 为 null，也不设置收益初始时间 / 不保存', async () => {
    lastEarningsTime.value = null
    const { api } = mountEarnings()
    await api.generateEarnings()
    expect(lastEarningsTime.value).toBeNull()
    expect(savePetData).not.toHaveBeenCalled()
  })
})

describe('Round 5B-Fix 9 Lite — PetView 挂载（仅显示）', () => {
  let getPetResourceCountsSpy: ReturnType<typeof vi.fn>
  let savePetDataSpy: ReturnType<typeof vi.fn>
  let getPetDataSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    getPetResourceCountsSpy = vi.fn(async () => ({ ok: true, data: { games: 5, novels: 1, videos: 2, images: 3, audios: 1, total: 12 } }))
    savePetDataSpy = vi.fn(async () => ({ success: true }))
    getPetDataSpy = vi.fn(async () => ({ success: true, affection: 0, affectionLevel: null, affectionExp: null, appetite: 0, sleepiness: 0, libido: 0, coins: 100, lastEarningsTime: null }))
    ;(window as any).electronAPI = {
      getPetData: getPetDataSpy,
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

  it('挂载桌宠时不读取、不写入活动数据，也不渲染活动界面', async () => {
    const PetView = (await import('../components/pet/PetView.vue')).default
    const w = mount(PetView as any)
    await flushPromises()
    // 仅显示：不查询资源统计数据库、不保存
    expect(getPetResourceCountsSpy).not.toHaveBeenCalled()
    expect(getPetDataSpy).not.toHaveBeenCalled()
    expect(savePetDataSpy).not.toHaveBeenCalled()
    // 活动 UI 隐藏
    expect(w.find('.pet-menu').exists()).toBe(false)
    expect(w.find('.pet-input').exists()).toBe(false)
    expect(w.find('.pet-dialog').exists()).toBe(false)
    expect(w.find('#debug-toggle').exists()).toBe(false)
    // 角色组件渲染
    expect(w.find('.animated-pet-sprite').exists()).toBe(true)
    const img = w.find('img.animated-pet-sprite__atlas')
    expect(img.exists()).toBe(true)
    expect(img.attributes('src')).toBe('./imgs/pets/tianai-xing/spritesheet.webp')
    w.unmount()
  })
})

describe('Round 5B-Fix 9 Lite — AnimatedPetSprite 渲染与占位', () => {
  it('正常渲染角色图集', () => {
    const w = mount(AnimatedPetSprite, {
      props: { src: './imgs/pets/tianai-xing/spritesheet.webp', alt: '天爱星桌宠' },
    })
    expect(w.get('img').attributes('src')).toBe('./imgs/pets/tianai-xing/spritesheet.webp')
    expect(w.attributes('aria-label')).toBe('天爱星桌宠')
    w.unmount()
  })

  it('角色图集加载失败 → 回退图；回退也失败 → 安全占位（不崩溃、不白屏）', async () => {
    const w = mount(AnimatedPetSprite, {
      props: { src: './missing-atlas.webp', fallbackSrc: './missing-fallback.png' },
    })
    // 触发主图 @error
    const atlas = w.find('img.animated-pet-sprite__atlas')
    await atlas.trigger('error')
    expect(w.find('img.animated-pet-sprite__fallback').exists()).toBe(true)
    // 触发回退图 @error → 占位
    const fallback = w.find('img.animated-pet-sprite__fallback')
    await fallback.trigger('error')
    expect(w.find('.animated-pet-sprite__placeholder').exists()).toBe(true)
    expect(w.find('.animated-pet-sprite__placeholder-shape').exists()).toBe(true)
    w.unmount()
  })
})

describe('Round 5B-Fix 9 Lite — 构建产物包含 pet.html 与角色资产', () => {
  it('dist 包含 pet.html、pet 资源包与精灵图资产', () => {
    expect(existsSync(join(process.cwd(), 'dist', 'pet.html'))).toBe(true)
    const petHtml = readFileSync(join(process.cwd(), 'dist', 'pet.html'), 'utf8')
    expect(petHtml).toContain('assets/pet-') // pet 构建产物入口
    expect(existsSync(join(process.cwd(), 'dist', 'imgs', 'pets', 'tianai-xing', 'spritesheet.webp'))).toBe(true)
    expect(existsSync(join(process.cwd(), 'dist', 'pet-placeholder.svg'))).toBe(true)
  })
})
