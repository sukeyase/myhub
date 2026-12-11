import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import ResourceLibraryAggregateDetailProjection from '../components/resource-library/ResourceLibraryAggregateDetailProjection.vue'
import {
  buildHydrationClassMap,
  hydrateRow,
  type ResourceLibraryAggregateItem,
} from '../composables/useResourceLibraryAggregate'
import { ResourceField } from '../configs/resources/base/ResourceField.ts'
import { Game } from '../configs/resources/game'
import { Manga } from '../configs/resources/manga'

const labels = {
  title: 'Resource details',
  type: 'Type',
  page: 'From page',
  tags: 'Tags',
  description: 'Description',
  emptyTitle: 'Choose a resource',
  emptyDescription: 'Select a resource to see its details.',
  noTags: 'No tags',
  noDescription: 'No description',
  untitled: 'Untitled resource',
  tagAction: 'Filter by tag',
}

const wrappers: VueWrapper[] = []
const hosts: HTMLElement[] = []
const hydrationClassMap = buildHydrationClassMap()

function hydrateItem(
  rawType: 'game' | 'manga' | 'singleImage',
  pageId: string,
  row: Record<string, unknown>,
): ResourceLibraryAggregateItem {
  const hydrated = hydrateRow({ ...row, resourceType: rawType }, hydrationClassMap)
  if (hydrated === null) throw new Error(`Expected a valid ${rawType} fixture`)
  return {
    resourceType: hydrated.canonicalType,
    resourceId: hydrated.resourceId,
    pageId,
    resource: hydrated.resource,
  }
}

function gameItem(overrides: Record<string, unknown> = {}): ResourceLibraryAggregateItem {
  return hydrateItem('game', 'games', {
    id: 'game-fixture-1',
    name: 'Moonlit Workshop',
    description: 'A short fixture description.',
    tags: ['RPG'],
    resourcePath: 'fixture-secret-path/resource.exe',
    coverPath: 'fixture-secret-cover.png',
    ...overrides,
  })
}

function mountDetail(
  overrides: Partial<{
    item: ResourceLibraryAggregateItem | null
    typeLabel: string | null
    pageLabel: string | null
    labels: typeof labels
  }> = {},
  attachTo?: HTMLElement,
): VueWrapper {
  const wrapper = mount(ResourceLibraryAggregateDetailProjection, {
    props: {
      item: null,
      typeLabel: '',
      pageLabel: '',
      labels,
      ...overrides,
    },
    attachTo,
  })
  wrappers.push(wrapper)
  return wrapper
}

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  for (const host of hosts.splice(0)) host.remove()
})

describe('ResourceLibraryAggregateDetailProjection', () => {
  it('shows only the caller-provided selection guidance when no resource is selected', () => {
    const wrapper = mountDetail()

    expect(wrapper.find('[data-testid="aggregate-detail-empty"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="aggregate-detail-item"]').exists()).toBe(false)
    expect(wrapper.text()).toContain(labels.emptyTitle)
    expect(wrapper.text()).toContain(labels.emptyDescription)
    expect(wrapper.text()).not.toContain('Loading')
  })

  it('renders complete name and multiline description as text without exposing paths or IDs', () => {
    const name = '<img src=x onerror="run()"> — ' + 'Complete resource name '.repeat(14) + 'END'
    const description = [
      'First line — ' + 'long description text '.repeat(24),
      '<script>run()</script> — middle paragraph ' + 'resource detail '.repeat(24),
      'Final paragraph — ' + 'complete description '.repeat(24) + 'END',
    ].join('\n')
    const item = gameItem({ id: 'private-resource-id', name, description })
    const wrapper = mountDetail({ item, typeLabel: 'Game', pageLabel: 'Games page' })

    expect(item.resource).toBeInstanceOf(Game)
    expect(name.length).toBeGreaterThan(300)
    expect(description.split('\n')).toHaveLength(3)
    expect(wrapper.get('[data-testid="resource-name"]').text()).toBe(name)
    expect(wrapper.get('[data-testid="resource-description"]').element.textContent).toBe(description)
    const nameRegion = wrapper.get('[data-testid="resource-name"]')
    const descriptionRegion = wrapper.get('[data-testid="resource-description"]')
    expect(nameRegion.find('img').exists()).toBe(false)
    expect(descriptionRegion.find('script').exists()).toBe(false)
    expect(wrapper.text()).toContain('Game')
    expect(wrapper.text()).toContain('Games page')
    expect(wrapper.text()).not.toContain('private-resource-id')
    expect(wrapper.text()).not.toContain(item.pageId)
    expect(wrapper.text()).not.toContain(item.resourceType)
    expect(wrapper.text()).not.toContain(item.resourceId)
    expect(wrapper.text()).not.toContain('fixture-secret-path')
    expect(wrapper.text()).not.toContain('fixture-secret-cover')
  })

  it('does not use a storage-bound single image original as a direct cover URL', () => {
    const path = 'X:/synthetic-aggregate-fixture/photo.png'
    const item = hydrateItem('singleImage', 'single-image', {
      id: 'bound-image', name: 'Bound image', resourcePath: path,
    })
    item.resource.storageBinding.value = { driveId: 'synthetic-volume' }
    const wrapper = mountDetail({ item })
    expect(wrapper.get('img').attributes('src')).not.toContain('synthetic-aggregate-fixture')
  })

  it('uses the untitled label and drops invalid or canonical-duplicate tags', () => {
    const item = gameItem({
      name: '',
      description: '  ',
      tags: [' RPG ', 'rpg', 'bad\u0000tag', '   ', 42],
    })
    const wrapper = mountDetail({ item, typeLabel: 'Game' })

    expect(wrapper.get('[data-testid="resource-name"]').text()).toBe(labels.untitled)
    expect(wrapper.get('[data-testid="resource-description"]').text()).toBe(labels.noDescription)
    expect(wrapper.findAll('[data-testid="resource-tag"]').map((tag) => tag.text())).toEqual(['RPG'])
    expect(wrapper.find('[data-testid="resource-no-tags"]').exists()).toBe(false)
    expect(item.resource.name).toBeInstanceOf(ResourceField)
    expect(item.resource.description).toBeInstanceOf(ResourceField)
    expect(item.resource.tags).toBeInstanceOf(ResourceField)
  })

  it('shows the supplied empty labels when description and usable tags are absent', () => {
    const item = gameItem({ name: '', description: '', tags: ['bad\u0000tag', '   ', 42] })
    const wrapper = mountDetail({ item })

    expect(wrapper.get('[data-testid="resource-name"]').text()).toBe(labels.untitled)
    expect(wrapper.get('[data-testid="resource-description"]').text()).toBe(labels.noDescription)
    expect(wrapper.get('[data-testid="resource-no-tags"]').text()).toBe(labels.noTags)
    expect(wrapper.findAll('[data-testid="resource-tag"]')).toHaveLength(0)
  })

  it('omits an empty type label and a page label equal to the type label', () => {
    const item = gameItem()
    const sameLabels = mountDetail({ item, typeLabel: 'Games', pageLabel: ' Games ' })
    const pageOnly = mountDetail({ item, typeLabel: '', pageLabel: 'Games page' })

    expect(sameLabels.find('[data-testid="resource-type-label"]').exists()).toBe(true)
    expect(sameLabels.find('[data-testid="resource-page-label"]').exists()).toBe(false)
    expect(pageOnly.find('[data-testid="resource-type-label"]').exists()).toBe(false)
    expect(pageOnly.get('[data-testid="resource-page-label"]').text()).toContain('Games page')
  })

  it('updates when the selected item changes type with the same ID and emits one read-only tag event per activation', async () => {
    const game = gameItem({ id: 'shared-id', name: 'Game selection', tags: ['Game tag'] })
    const manga = hydrateItem('manga', 'images', {
      id: 'shared-id',
      name: 'Manga selection',
      description: 'Manga details',
      tags: ['Manga tag'],
      resourcePath: 'fixture-secret-path/book.zip',
    })
    const savedBefore = game.resource.getSaveData()
    const mangaSavedBefore = manga.resource.getSaveData()
    const host = document.createElement('div')
    let parentClickCount = 0
    let parentKeyboardEventCount = 0
    host.addEventListener('click', () => { parentClickCount += 1 })
    host.addEventListener('keydown', () => { parentKeyboardEventCount += 1 })
    host.addEventListener('keyup', () => { parentKeyboardEventCount += 1 })
    document.body.appendChild(host)
    hosts.push(host)

    const wrapper = mountDetail({ item: game, typeLabel: 'Game' }, host)
    expect(game.resource).toBeInstanceOf(Game)
    expect(wrapper.get('[data-testid="resource-name"]').text()).toBe('Game selection')
    await wrapper.setProps({ item: manga, typeLabel: 'Manga', pageLabel: 'Reading' })
    expect(manga.resource).toBeInstanceOf(Manga)
    expect(wrapper.get('[data-testid="resource-name"]').text()).toBe('Manga selection')
    expect(wrapper.findAll('[data-testid="resource-tag"]').map((tag) => tag.text())).toEqual(['Manga tag'])
    expect(wrapper.text()).not.toContain('shared-id')
    expect(wrapper.text()).not.toContain('fixture-secret-path')

    const tag = wrapper.get('[data-testid="resource-tag"]')
    expect(tag.attributes('aria-label')).toBe('Filter by tag Manga tag')
    await tag.trigger('click')
    expect(wrapper.emitted('tag-click')).toEqual([['Manga tag']])
    expect(parentClickCount).toBe(0)

    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    tag.element.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(true)
    expect(wrapper.emitted('tag-click')).toEqual([['Manga tag'], ['Manga tag']])

    const spaceDown = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
    tag.element.dispatchEvent(spaceDown)
    expect(spaceDown.defaultPrevented).toBe(true)
    expect(wrapper.emitted('tag-click')).toHaveLength(2)
    const spaceUp = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true })
    tag.element.dispatchEvent(spaceUp)
    expect(spaceUp.defaultPrevented).toBe(true)
    expect(wrapper.emitted('tag-click')).toEqual([
      ['Manga tag'],
      ['Manga tag'],
      ['Manga tag'],
    ])
    expect(parentClickCount).toBe(0)
    expect(parentKeyboardEventCount).toBe(0)
    expect(Object.keys(wrapper.emitted())).toEqual(['tag-click'])
    expect(game.resource.getSaveData()).toEqual(savedBefore)
    expect(manga.resource.getSaveData()).toEqual(mangaSavedBefore)
  })
})
