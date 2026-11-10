import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import DetailPanel from '../../components/DetailPanel.vue'
import { Game } from '../../configs/resources/game.ts'
import { Website } from '../../configs/resources/website.ts'
import i18n from '../../locales'

const originalLocale = i18n.global.locale.value
const wrappers: VueWrapper[] = []
const stubs = {
  'fun-rate': { props: ['comment', 'modelValue'], template: '<div class="review-stub">{{ comment }}</div>' },
  'fun-tag': { props: ['text'], template: '<span>{{ text }}</span>' },
}

function mountDetailPanel(item: Website | Game, type: 'website' | 'game') {
  const wrapper = mount(DetailPanel, {
    props: { visible: true, item, type },
    global: { stubs },
  })
  wrappers.push(wrapper)
  return wrapper
}

function hydrateWebsite(resourcePath: string) {
  return Website.fromJSON({
    id: 'website-detail-file-status-fixture',
    resourceType: 'website',
    name: 'Website fixture',
    description: 'Synthetic URL-only resource',
    resourcePath,
    tags: ['fixture'],
    visitedSessions: ['2026-11-02T12:00:00.000Z'],
    addedDate: '2026-11-02',
    rating: 4,
    comment: 'preserve saved fields',
    isFavorite: true,
    fileExists: false,
  })
}

beforeEach(() => {
  i18n.global.locale.value = 'zh-CN'
})

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  i18n.global.locale.value = originalLocale
})

describe('Website detail local file status', () => {
  it.each([
    { scheme: 'HTTP', resourcePath: 'http://fixture.invalid/resource?keep=1' },
    { scheme: 'HTTPS', resourcePath: 'https://fixture.invalid/resource?keep=1' },
  ])('$scheme URLs do not show a local-file error or change saved Website fields', ({ resourcePath }) => {
    const website = hydrateWebsite(resourcePath)
    expect(website.fileExists.value).toBe(false)

    const savedBefore = website.getSaveData()
    expect(savedBefore).toMatchObject({
      id: 'website-detail-file-status-fixture',
      resourceType: 'website',
      name: 'Website fixture',
      description: 'Synthetic URL-only resource',
      resourcePath,
      tags: ['fixture'],
      visitedSessions: ['2026-11-02T12:00:00.000Z'],
      addedDate: '2026-11-02',
      rating: 4,
      comment: 'preserve saved fields',
      isFavorite: true,
    })
    expect(savedBefore).not.toHaveProperty('fileExists')

    const wrapper = mountDetailPanel(website, 'website')
    expect(wrapper.find('.file-error-icon').exists()).toBe(false)
    expect(wrapper.get('.detail-metadata').text()).toContain(resourcePath)
    expect(website.getSaveData()).toEqual(savedBefore)
    expect(website.fileExists.value).toBe(false)
  })

  it('keeps the local-file error for a Game whose local file is missing', () => {
    const game = Game.fromJSON({
      id: 'game-detail-file-status-fixture',
      resourceType: 'game',
      name: 'Game fixture',
      resourcePath: 'C:\\QA\\game.exe',
      fileExists: false,
    })

    const wrapper = mountDetailPanel(game, 'game')
    const error = wrapper.get('.file-error-icon')
    expect(error.attributes('title')).toBe(i18n.global.t('common.detail.localFileMissing'))
  })
})
