/**
 * Phase 14 — T-V9: MediaCard 标签点击（裁决 D6）
 *
 * - tagsClickable=true：鼠标 / Enter / Space 触发 tag-click 恰一次，且绝不触发卡片详情
 * - tagsClickable 缺省：tag 不可交互，卡片点击行为零变化
 * - 伪装模式缓存命中时 emit 原始 tag（契约按真实数据）
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { setLanguage } from '../locales'
import MediaCard from '../components/MediaCard.vue'
import disguiseManager from '../utils/DisguiseManager'

const FUN_TAG_STUB = {
  template: '<span class="fun-tag-stub">{{ text }}</span>',
  props: ['text'],
}

function gameItem() {
  return {
    id: 'g-1',
    name: '测试游戏',
    resourceType: 'game',
    tags: ['RPG', '像素'],
    addedDate: '2026-01-01T00:00:00.000Z',
  }
}

function mountCard(props: Record<string, unknown> = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mount(MediaCard, {
    props: { item: gameItem(), type: 'game', scale: 100, ...props },
    global: {
      plugins: [pinia],
      stubs: {
        'fun-tag': FUN_TAG_STUB,
        'fun-progress': true,
        'fun-rating': true,
      },
    },
    attachTo: document.body,
  })
}

beforeAll(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('MediaCard 标签点击 (T-V9)', () => {
  it('tagsClickable=true：点击 tag → tag-click 恰一次，卡片 click（详情）不触发', async () => {
    const w = mountCard({ tagsClickable: true })
    const clickable = w.findAll('.media-tag-clickable')
    expect(clickable.length).toBe(2)
    await clickable[0].trigger('click')
    expect(w.emitted('tag-click')).toHaveLength(1)
    expect(w.emitted('tag-click')![0]).toEqual(['RPG'])
    expect(w.emitted('click')).toBeUndefined() // 详情未被打开
    w.unmount()
  })

  it('Enter / Space 键盘触发 tag-click；详情不触发', async () => {
    const w = mountCard({ tagsClickable: true })
    const first = w.findAll('.media-tag-clickable')[0]
    expect(first.attributes('role')).toBe('button')
    expect(first.attributes('tabindex')).toBe('0')
    expect(first.attributes('aria-label')).toContain('RPG')
    await first.trigger('keydown.enter')
    await first.trigger('keydown.space')
    expect(w.emitted('tag-click')).toHaveLength(2)
    expect(w.emitted('click')).toBeUndefined()
    w.unmount()
  })

  it('第二个 tag 点击 emit 对应原始值', async () => {
    const w = mountCard({ tagsClickable: true })
    await w.findAll('.media-tag-clickable')[1].trigger('click')
    expect(w.emitted('tag-click')![0]).toEqual(['像素'])
    w.unmount()
  })

  it('tagsClickable 缺省（false）：无可交互 tag 元素，卡片点击行为零变化', async () => {
    const w = mountCard()
    expect(w.findAll('.media-tag-clickable').length).toBe(0)
    expect(w.findAll('.fun-tag-stub').length).toBe(2) // tag 仍正常展示
    await w.find('.media-card, [class*=card]').trigger('click')
    expect(w.emitted('click')).toBeTruthy() // 卡片点击（详情）正常
    expect(w.emitted('tag-click')).toBeUndefined()
    w.unmount()
  })

  it('伪装缓存命中时展示伪装文本、emit 原始 tag（契约按真实数据）', async () => {
    const w = mountCard({ tagsClickable: true })
    // 直接注入伪装态（disguiseModeState + 缓存），模拟已加载的伪装标签
    const vm = w.vm as any
    vm.disguiseModeState = true
    vm.disguiseTagCache = { RPG: '角色扮演伪装', 像素: '像素伪装' }
    await w.vm.$nextTick()
    expect(w.text()).toContain('角色扮演伪装')
    await w.findAll('.media-tag-clickable')[0].trigger('click')
    expect(w.emitted('tag-click')![0]).toEqual(['RPG']) // 原始 tag，而非伪装文本
    w.unmount()
  })

  it('只读资源库摘要在伪装模式下不查询未显示的标签别名', async () => {
    const getDisguiseTag = vi.spyOn(disguiseManager, 'getDisguiseTag').mockResolvedValue('hidden alias')
    const w = mountCard({ resourceLibraryPresentation: true, resourceLibrarySummaryOnly: true })
    ;(w.vm as any).disguiseModeState = true
    await w.vm.$nextTick()
    expect(w.find('.media-tags').exists()).toBe(false)
    expect(getDisguiseTag).not.toHaveBeenCalled()
    w.unmount()
  })

  it('资源库 Tag 交互只发出有效的原始字符串标签', async () => {
    const w = mountCard({
      item: { ...gameItem(), tags: ['', 27, 'ok'] },
      resourceLibraryPresentation: true,
      tagsClickable: true,
    })
    const tags = w.findAll('.media-tag-clickable')
    expect(tags).toHaveLength(3)
    for (const tag of tags) await tag.trigger('click')
    expect(w.emitted('tag-click')).toEqual([['ok']])
    w.unmount()
  })
})
