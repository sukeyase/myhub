import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { App, Plugin } from 'vue'

import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import RecommendationCard from '../../components/recommendation/RecommendationCard.vue'
import type { RecommendationHit } from '../../types/recommendation'

interface HtmlLangSnapshot {
  hadAttribute: boolean
  value: string | null
}

interface OwnedCardFixture {
  host: HTMLDivElement
  previousLanguage: string
  previousStoredLanguage: string | null
  previousHtmlLang: HtmlLangSnapshot
  app?: App
  wrapper?: VueWrapper
  released: boolean
}

interface RecommendationKindCase {
  kind: RecommendationHit['kind']
  title: string
  makeHit: () => RecommendationHit
}

const OWNED_FIXTURES = new Set<OwnedCardFixture>()

function resourceHit(
  entityKey = 'resource::games::selection-a11y',
  name = 'Accessible resource',
  availability: RecommendationHit['availability'] = 'available',
): RecommendationHit {
  return {
    kind: 'resource',
    entityKey,
    pageId: 'games',
    name,
    tags: ['RPG'],
    score: 0.8,
    reasons: [{ code: 'tag-overlap', detail: 'synthetic reason' }],
    availability,
    resourceType: 'games',
    resourceId: entityKey,
    matchedTagCanonicals: ['rpg'],
  }
}

function folderHit(): RecommendationHit {
  return {
    kind: 'folder',
    entityKey: 'folder::selection-a11y',
    pageId: 'games',
    name: 'Accessible folder',
    tags: [],
    score: 0.7,
    reasons: [{ code: 'folder-collapse', detail: 'synthetic reason' }],
    availability: 'available',
    folderId: 'selection-a11y',
    matchedMembers: [
      { resourceType: 'games', resourceId: 'member-1', name: 'Synthetic member', role: 'gallery' },
    ],
  }
}

function mediaGroupHit(): RecommendationHit {
  return {
    kind: 'mediaGroup',
    entityKey: 'group::selection-a11y',
    pageId: 'games',
    name: 'Accessible media group',
    tags: ['Indie'],
    score: 0.6,
    reasons: [{ code: 'group-members', detail: 'synthetic reason' }],
    availability: 'available',
    groupId: 'selection-a11y',
    matchedMembers: [
      { resourceType: 'games', resourceId: 'member-1', name: 'Synthetic member', role: 'main' },
    ],
  }
}

const KIND_CASES: ReadonlyArray<RecommendationKindCase> = [
  { kind: 'resource', title: 'Accessible resource', makeHit: resourceHit },
  { kind: 'folder', title: 'Accessible folder', makeHit: folderHit },
  { kind: 'mediaGroup', title: 'Accessible media group', makeHit: mediaGroupHit },
]

function captureApp(fixture: OwnedCardFixture): Plugin {
  return {
    install(app: App) {
      fixture.app = app
    },
  }
}

function normalizeAccessibleText(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

/** The card's button name can come from a label relation or from its visible title text. */
function accessibleName(button: HTMLButtonElement): string {
  const labelledBy = button.getAttribute('aria-labelledby')
  if (labelledBy) {
    const referencedText = labelledBy
      .split(/\s+/)
      .map((id) => button.ownerDocument.getElementById(id)?.textContent || '')
      .join(' ')
    const name = normalizeAccessibleText(referencedText)
    if (name) return name
  }

  const ariaLabel = button.getAttribute('aria-label')
  if (ariaLabel) return normalizeAccessibleText(ariaLabel)

  const contentName = normalizeAccessibleText(button.textContent || '')
  return contentName || normalizeAccessibleText(button.getAttribute('title') || '')
}

function primarySelectionButtons(host: HTMLElement, title: string): HTMLButtonElement[] {
  return Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
    .filter((button) => accessibleName(button) === title)
}

function requirePrimarySelectionButton(host: HTMLElement, title: string): HTMLButtonElement {
  const matches = primarySelectionButtons(host, title)
  expect(matches, `expected one native selection button named "${title}"`).toHaveLength(1)
  const button = matches[0]
  if (!button) throw new Error(`Missing native selection button named "${title}"`)
  expect(button.tagName).toBe('BUTTON')
  expect(button.getAttribute('type')).toBe('button')
  return button
}

function expectSelectedPayload(payload: unknown, expectedHit: RecommendationHit): void {
  expect(payload).toStrictEqual(expectedHit)
  expect(payload).toMatchObject({ entityKey: expectedHit.entityKey })
}

function requireWrapper(fixture: OwnedCardFixture): VueWrapper {
  if (!fixture.wrapper) throw new Error('Expected the owned RecommendationCard wrapper to be mounted')
  return fixture.wrapper
}

function snapshotHtmlLang(): HtmlLangSnapshot {
  return {
    hadAttribute: document.documentElement.hasAttribute('lang'),
    value: document.documentElement.getAttribute('lang'),
  }
}

function restoreHtmlLang(snapshot: HtmlLangSnapshot): void {
  if (snapshot.hadAttribute) document.documentElement.setAttribute('lang', snapshot.value ?? '')
  else document.documentElement.removeAttribute('lang')
}

async function releaseFixture(fixture: OwnedCardFixture): Promise<void> {
  if (fixture.released) return
  fixture.released = true
  const cleanupErrors: string[] = []

  try {
    if (fixture.wrapper) fixture.wrapper.unmount()
    else fixture.app?.unmount()
  } catch (error) {
    cleanupErrors.push(`unmount: ${String(error)}`)
    if (fixture.wrapper && fixture.app) {
      try {
        fixture.app.unmount()
      } catch (fallbackError) {
        cleanupErrors.push(`captured-app fallback unmount: ${String(fallbackError)}`)
      }
    }
  }

  try {
    await flushPromises()
  } catch (error) {
    cleanupErrors.push(`drain Vue work: ${String(error)}`)
  }

  try {
    setLanguage(fixture.previousLanguage)
  } catch (error) {
    cleanupErrors.push(`restore locale: ${String(error)}`)
  }
  try {
    if (fixture.previousStoredLanguage === null) localStorage.removeItem('app-language')
    else localStorage.setItem('app-language', fixture.previousStoredLanguage)
  } catch (error) {
    cleanupErrors.push(`restore app-language storage: ${String(error)}`)
  }
  try {
    restoreHtmlLang(fixture.previousHtmlLang)
  } catch (error) {
    cleanupErrors.push(`restore html lang: ${String(error)}`)
  }
  try {
    fixture.host.remove()
  } catch (error) {
    cleanupErrors.push(`remove owned host: ${String(error)}`)
  }
  OWNED_FIXTURES.delete(fixture)

  if (cleanupErrors.length > 0) {
    throw new Error(`RecommendationCard fixture cleanup failed: ${cleanupErrors.join('; ')}`)
  }
}

async function mountCard(
  hit: RecommendationHit,
  feedbackEnabled = true,
): Promise<OwnedCardFixture> {
  const fixture: OwnedCardFixture = {
    host: document.createElement('div'),
    previousLanguage: getCurrentLanguage(),
    previousStoredLanguage: localStorage.getItem('app-language'),
    previousHtmlLang: snapshotHtmlLang(),
    released: false,
  }

  // Register before attach/mount so a synchronous failure still owns a removable host and app.
  OWNED_FIXTURES.add(fixture)
  try {
    document.body.appendChild(fixture.host)
    setLanguage('zh-CN')
    fixture.wrapper = mount(RecommendationCard, {
      attachTo: fixture.host,
      global: { plugins: [captureApp(fixture), i18n] },
      props: { hit, feedbackEnabled },
    })
    return fixture
  } catch (mountError) {
    let cleanupError: unknown
    try {
      await releaseFixture(fixture)
    } catch (error) {
      cleanupError = error
    }
    if (cleanupError !== undefined) {
      throw new Error(`RecommendationCard mount failed: ${String(mountError)}; cleanup also failed: ${String(cleanupError)}`)
    }
    throw mountError
  }
}

afterEach(async () => {
  const cleanupErrors: string[] = []
  for (const fixture of [...OWNED_FIXTURES]) {
    try {
      await releaseFixture(fixture)
    } catch (error) {
      cleanupErrors.push(String(error))
    }
  }
  if (cleanupErrors.length > 0) {
    throw new Error(`RecommendationCard test cleanup failed: ${cleanupErrors.join('; ')}`)
  }
})

describe('RecommendationCard public selection accessibility', () => {
  for (const { kind, title, makeHit } of KIND_CASES) {
    it(`${kind} hit exposes one named native selection button outside secondary actions`, async () => {
      const fixture = await mountCard(makeHit())
      const primary = requirePrimarySelectionButton(fixture.host, title)

      expect(primary.tabIndex).toBe(0)
      expect(primary.querySelector('button')).toBeNull()
      for (const secondary of fixture.host.querySelectorAll<HTMLButtonElement>('.rc-feedback-btn, .rfs-expand')) {
        expect(primary.contains(secondary)).toBe(false)
      }
    })

    it(`${kind} selection button emits the current hit once when clicked`, async () => {
      const hit = makeHit()
      const fixture = await mountCard(hit)
      const primary = requirePrimarySelectionButton(fixture.host, title)

      primary.click()

      const emitted = requireWrapper(fixture).emitted('select')
      expect(emitted).toHaveLength(1)
      expectSelectedPayload(emitted?.[0]?.[0], hit)
    })
  }

  it('moves real DOM focus to the primary selection button', async () => {
    const fixture = await mountCard(resourceHit())
    const primary = requirePrimarySelectionButton(fixture.host, 'Accessible resource')

    primary.focus()

    expect(document.activeElement).toBe(primary)
  })

  it('renames the primary button and selects the latest hit after the card input changes', async () => {
    const firstHit = resourceHit('resource::games::old', 'Old card title')
    const latestHit = resourceHit('resource::games::new', 'Latest card title')
    const fixture = await mountCard(firstHit)
    const wrapper = requireWrapper(fixture)

    requirePrimarySelectionButton(fixture.host, 'Old card title')
    await wrapper.setProps({ hit: latestHit })

    expect(primarySelectionButtons(fixture.host, 'Old card title')).toHaveLength(0)
    const primary = requirePrimarySelectionButton(fixture.host, 'Latest card title')
    primary.click()

    const emitted = wrapper.emitted('select')
    expect(emitted).toHaveLength(1)
    expectSelectedPayload(emitted?.[0]?.[0], latestHit)
  })

  it('keeps selecting from the non-button card surface', async () => {
    const hit = resourceHit()
    const fixture = await mountCard(hit)
    const cardSurface = fixture.host.querySelector<HTMLElement>('.recommendation-card .rc-cover')
    expect(cardSurface).not.toBeNull()
    if (!cardSurface) throw new Error('Expected the visible card surface')

    cardSurface.click()

    const emitted = requireWrapper(fixture).emitted('select')
    expect(emitted).toHaveLength(1)
    expectSelectedPayload(emitted?.[0]?.[0], hit)
  })

  it('keeps dismiss feedback independent from primary selection', async () => {
    const hit = resourceHit()
    const fixture = await mountCard(hit, true)
    const dismiss = fixture.host.querySelector<HTMLButtonElement>('.rc-feedback-btn')
    expect(dismiss).not.toBeNull()
    if (!dismiss) throw new Error('Expected the dismiss feedback button')

    dismiss.click()

    const wrapper = requireWrapper(fixture)
    expect(wrapper.emitted('dismiss')).toEqual([[hit.entityKey]])
    expect(wrapper.emitted('select') ?? []).toHaveLength(0)
    expect(wrapper.emitted('reduceTag')).toBeUndefined()
  })

  it('keeps reduce-tag feedback independent from primary selection', async () => {
    const fixture = await mountCard(resourceHit(), true)
    const feedback = fixture.host.querySelectorAll<HTMLButtonElement>('.rc-feedback-btn')
    expect(feedback).toHaveLength(2)
    const reduceTag = feedback[1]
    if (!reduceTag) throw new Error('Expected the reduce-tag feedback button')

    reduceTag.click()

    const wrapper = requireWrapper(fixture)
    expect(wrapper.emitted('reduceTag')).toEqual([['RPG']])
    expect(wrapper.emitted('select') ?? []).toHaveLength(0)
    expect(wrapper.emitted('dismiss')).toBeUndefined()
  })

  it('expands the real folder summary without selecting the folder', async () => {
    const fixture = await mountCard(folderHit())
    const expand = fixture.host.querySelector<HTMLButtonElement>('.rfs-expand')
    expect(expand).not.toBeNull()
    if (!expand) throw new Error('Expected the real folder-summary expand button')

    expand.click()
    await flushPromises()

    expect(fixture.host.querySelector('.rfs-members')).not.toBeNull()
    expect(requireWrapper(fixture).emitted('select') ?? []).toHaveLength(0)
  })

  it('keeps an offline resource visible and selectable through the primary button', async () => {
    const hit = resourceHit('resource::games::offline', 'Offline resource', 'drive-offline')
    const fixture = await mountCard(hit)
    expect(fixture.host.querySelector('.rc-offline')).not.toBeNull()

    requirePrimarySelectionButton(fixture.host, 'Offline resource').click()

    const emitted = requireWrapper(fixture).emitted('select')
    expect(emitted).toHaveLength(1)
    expectSelectedPayload(emitted?.[0]?.[0], hit)
  })
})
