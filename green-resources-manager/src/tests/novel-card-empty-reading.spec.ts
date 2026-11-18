import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import i18n, { setLanguage } from '../locales'
import MediaCard from '../components/MediaCard.vue'
import FunCard from '../fun-ui/data-display/Card/FunCard.vue'
import FunTag from '../fun-ui/basic/Tag/FunTag.vue'
import { Novel } from '../configs/resources/novel'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'

const mounted: VueWrapper[] = []

function makeEmptyNovel(): Novel {
  const item = new Novel()
  item.id.value = 'owned-novel-fixture'
  item.name.value = '合成小说'
  item.readProgress.value = 0
  item.readTime.value = 0
  return item
}

function mountNovelCard(item: Novel): VueWrapper {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(MediaCard, {
    props: { item, type: 'novel', scale: 100 },
    global: {
      plugins: [pinia, i18n],
      components: {
        'fun-card': FunCard,
        'fun-tag': FunTag,
      },
    },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  __resetThemeAssetsForTest()
  setLanguage('zh-CN')
  document.body.innerHTML = ''
})

describe('novel card empty reading status', () => {
  it('renders one empty-reading status and leaves synthetic reading progress unchanged', () => {
    const item = makeEmptyNovel()
    const wrapper = mountNovelCard(item)
    const emptyReadingStatuses = wrapper.findAll('.media-stats .stat-item')
      .map((status) => status.text().trim())
      .filter((text) => text === '未阅读' || text === '从未阅读')

    expect(emptyReadingStatuses).toHaveLength(1)
    expect(item.readProgress.value).toBe(0)
    expect(item.readTime.value).toBe(0)
    expect(item.lastRead).toBeNull()
  })

  it('keeps the detail last-read row bound to a novel with reading history', () => {
    const lastRead = '2026-09-29T12:00:00.000Z'
    const item = new Novel()
    item.visitedSessions.value = [lastRead]
    const detailLastRead = Novel.detailPanelConfig.dataRecords.find((record) => record.field === 'lastRead')

    expect(detailLastRead).toMatchObject({
      field: 'lastRead',
      label: '最后阅读',
      formatter: 'formatLastPlayed',
    })
    expect(item.lastRead).toBe(lastRead)
  })
})
