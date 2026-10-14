import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import AnimatedPetSprite from '../components/pet/AnimatedPetSprite.vue'
import { usePetSpriteAnimator } from '../composables/pet/usePetSpriteAnimator'

describe('天爱星桌宠动画渲染', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('使用内置的同源动画图集且保留无障碍名称', () => {
    const wrapper = mount(AnimatedPetSprite, {
      props: {
        src: './imgs/pets/tianai-xing/spritesheet.webp',
        alt: '天爱星桌宠'
      }
    })

    expect(wrapper.get('img').attributes('src')).toBe('./imgs/pets/tianai-xing/spritesheet.webp')
    expect(wrapper.attributes('aria-label')).toBe('天爱星桌宠')
    expect(wrapper.attributes('data-animation-state')).toBe('idle')
    wrapper.unmount()
  })

  it('按 v2 图集的帧时长播放闲置动画', () => {
    const animator = usePetSpriteAnimator()
    expect(animator.row.value).toBe(0)
    expect(animator.frame.value).toBe(0)

    vi.advanceTimersByTime(280)
    expect(animator.frame.value).toBe(1)
    expect(animator.atlasTransform.value).toContain('-12.5%')
    animator.dispose()
  })

  it('点击挥手只播放一次并自动回到闲置', () => {
    const animator = usePetSpriteAnimator()
    animator.playWave()
    expect(animator.state.value).toBe('waving')
    expect(animator.row.value).toBe(3)

    vi.advanceTimersByTime(1000)
    expect(animator.state.value).toBe('idle')
    animator.dispose()
  })

  it('拖动方向分别使用左右移动行', () => {
    const animator = usePetSpriteAnimator()
    animator.playMovement('left')
    expect(animator.row.value).toBe(2)
    animator.playMovement('right')
    expect(animator.row.value).toBe(1)
    animator.dispose()
  })

  it('指针环绕角色时使用两行十六方向注视帧', () => {
    const animator = usePetSpriteAnimator()
    const bounds = { left: 0, top: 0, width: 200, height: 200 } as DOMRect

    animator.lookAt(100, -50, bounds)
    expect(animator.state.value).toBe('look')
    expect(animator.row.value).toBe(9)
    expect(animator.frame.value).toBe(0)

    animator.lookAt(100, 250, bounds)
    expect(animator.row.value).toBe(10)
    expect(animator.frame.value).toBe(0)

    animator.lookAt(-100, 68, bounds)
    expect(animator.row.value).toBe(10)
    expect(animator.frame.value).toBe(4)
    animator.dispose()
  })

  it('资源加载失败时回退到旧桌宠图片', async () => {
    const wrapper = mount(AnimatedPetSprite, {
      props: { src: './missing.webp', fallbackSrc: './pet-placeholder.svg' }
    })
    await wrapper.get('img').trigger('error')
    expect(wrapper.get('img').attributes('src')).toBe('./pet-placeholder.svg')
    wrapper.unmount()
  })
})
