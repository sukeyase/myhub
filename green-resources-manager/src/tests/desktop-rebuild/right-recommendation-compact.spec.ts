import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { createI18n } from 'vue-i18n'

import RecommendationSection from '../../components/recommendation/RecommendationSection.vue'
import type { RecommendationErrorCode, RecommendationHit } from '../../types/recommendation'

type Layout = 'gallery' | 'context'
type SectionRootProps = {
  layout?: Layout
  hits?: RecommendationHit[]
  loading?: boolean
  disabled?: boolean
  error?: string | null
  errorCode?: RecommendationErrorCode | null
  limit?: number
  feedbackEnabled?: boolean
  onRefresh?: () => void
  onSelect?: (hit: RecommendationHit) => void
  onDismiss?: (entityKey: string) => void
  onReduceTag?: (tag: string) => void
  onClearFeedback?: () => void
}

type ActiveFixture = {
  app: App<Element>
  host: HTMLDivElement
  mountAttempted: boolean
}

const activeFixtures = new Set<ActiveFixture>()

const testMessages = {
  en: {
    common: {
      cancel: 'Cancel',
      confirm: 'Confirm',
    },
    recommendation: {
      generalRecommendation: 'Recommendations',
      clearFeedback: 'Clear feedback',
      clearFeedbackConfirm: 'Clear saved recommendation feedback?',
      refresh: 'Refresh recommendations',
      empty: 'No recommendations available.',
      notInterested: 'Not interested',
      reduceTag: 'Reduce tag weight: {tag}',
      driveOffline: 'Drive offline',
      folderSummary: {
        hitsInFolder: '{count} matches',
        expandToSee: 'Show matches',
      },
    },
    search: {
      kinds: {
        folder: 'Folder',
        mediaGroup: 'Media group',
        resource: 'Resource',
      },
    },
    resourceTypes: {
      games: 'Games',
    },
  },
}

function recommendationHit(): RecommendationHit {
  return {
    kind: 'resource',
    entityKey: 'resource::games::candidate-1',
    pageId: 'games',
    name: 'A recommendation with a readable title',
    tags: ['rpg'],
    score: 0.9,
    reasons: [],
    availability: 'available',
    resourceType: 'games',
    resourceId: 'candidate-1',
    matchedTagCanonicals: ['rpg'],
  }
}

function disposeFixture(fixture: ActiveFixture): void {
  activeFixtures.delete(fixture)
  try {
    if (fixture.mountAttempted) fixture.app.unmount()
  } finally {
    fixture.host.remove()
  }
}

function mountSection(props: SectionRootProps = {}): ActiveFixture {
  const host = document.createElement('div')
  const app = createApp(RecommendationSection, props)
  app.use(createI18n({ legacy: false, locale: 'en', messages: testMessages }))
  const fixture: ActiveFixture = { app, host, mountAttempted: false }
  activeFixtures.add(fixture)

  try {
    document.body.appendChild(host)
    fixture.mountAttempted = true
    app.mount(host)
    return fixture
  } catch (mountError) {
    try {
      disposeFixture(fixture)
    } catch (cleanupError) {
      throw new Error('RecommendationSection mount failed: ' + String(mountError) + '; cleanup failed: ' + String(cleanupError))
    }
    throw mountError
  }
}

function requiredElement<T extends Element>(fixture: ActiveFixture, selector: string): T {
  const element = selector.startsWith('.rec-confirm-')
    ? document.body.querySelector<T>(selector) : fixture.host.querySelector<T>(selector)
  if (element === null) throw new Error('Missing expected element: ' + selector)
  return element
}

afterEach(async () => {
  const cleanupErrors: string[] = []
  try {
    for (const fixture of Array.from(activeFixtures)) {
      try {
        disposeFixture(fixture)
      } catch (error) {
        cleanupErrors.push(String(error))
      }
    }
    await nextTick()
  } finally {
    activeFixtures.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
  if (cleanupErrors.length > 0) throw new Error('RecommendationSection fixture cleanup failed: ' + cleanupErrors.join('; '))
})

describe('right recommendation compact presentation', () => {
  /*
   * Approved public seams: RecommendationSection and RecommendationCard props,
   * visible DOM state, and native DOM clicks on the existing public controls.
   * Cases: default gallery; context hit/select/feedback; context loading;
   * context error/retry; context empty; disabled section; clear-feedback cancel
   * and explicit confirmation.
   */

  it('keeps the default gallery layout for existing callers', () => {
    const fixture = mountSection({ hits: [recommendationHit()] })
    expect(requiredElement<HTMLElement>(fixture, '.recommendation-section').getAttribute('data-layout')).toBe('gallery')
    expect(requiredElement<HTMLElement>(fixture, '.recommendation-card').getAttribute('data-layout')).toBe('gallery')
  })

  it('renders context hits and forwards selection and feedback through the existing DOM actions', () => {
    const hit = recommendationHit()
    const onSelect = vi.fn()
    const onDismiss = vi.fn()
    const onReduceTag = vi.fn()
    const fixture = mountSection({
      layout: 'context',
      hits: [hit],
      feedbackEnabled: true,
      onSelect,
      onDismiss,
      onReduceTag,
    })

    expect(requiredElement<HTMLElement>(fixture, '.recommendation-section').getAttribute('data-layout')).toBe('context')
    expect(requiredElement<HTMLElement>(fixture, '.rec-grid').querySelectorAll('.recommendation-card')).toHaveLength(1)
    requiredElement<HTMLElement>(fixture, '.recommendation-card').click()
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenCalledWith(hit)

    const feedbackButtons = fixture.host.querySelectorAll<HTMLButtonElement>('.rc-feedback-btn')
    expect(feedbackButtons).toHaveLength(2)
    feedbackButtons[0].click()
    feedbackButtons[1].click()
    expect(onDismiss).toHaveBeenCalledWith(hit.entityKey)
    expect(onReduceTag).toHaveBeenCalledWith('rpg')
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it('uses the context presentation for loading skeletons while preserving the requested count', () => {
    const fixture = mountSection({ layout: 'context', loading: true, limit: 3 })
    expect(requiredElement<HTMLElement>(fixture, '.recommendation-section').getAttribute('data-layout')).toBe('context')
    expect(requiredElement<HTMLElement>(fixture, '[data-test="recommendation-loading"]').querySelectorAll('.rec-skeleton')).toHaveLength(3)
  })

  it('shows the supplied context error and retries through the existing refresh event', () => {
    const onRefresh = vi.fn()
    const fixture = mountSection({
      layout: 'context',
      error: 'Recommendation service is busy.',
      errorCode: 'DATABASE_BUSY',
      onRefresh,
    })
    expect(requiredElement<HTMLElement>(fixture, '[data-test="recommendation-error"]').textContent).toContain('Recommendation service is busy.')
    requiredElement<HTMLButtonElement>(fixture, '.rec-retry').click()
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })

  it('shows the existing empty state in context mode', () => {
    const fixture = mountSection({ layout: 'context' })
    expect(requiredElement<HTMLElement>(fixture, '[data-test="recommendation-empty"]').textContent).toContain('No recommendations available.')
  })

  it('hides the full section when the recommendation feature is disabled', () => {
    const fixture = mountSection({ layout: 'context', disabled: true, hits: [recommendationHit()] })
    expect(fixture.host.querySelector('.recommendation-section')).toBeNull()
    expect(fixture.host.querySelector('.recommendation-card')).toBeNull()
  })

  it('keeps clear-feedback behind the existing cancel or confirm choice', async () => {
    const onClearFeedback = vi.fn()
    const fixture = mountSection({ layout: 'context', feedbackEnabled: true, onClearFeedback })

    requiredElement<HTMLButtonElement>(fixture, '.rec-clear').click()
    await nextTick()
    expect(document.body.querySelector('.rec-confirm-overlay')).not.toBeNull()
    expect(onClearFeedback).not.toHaveBeenCalled()
    requiredElement<HTMLButtonElement>(fixture, '.rec-confirm-cancel').click()
    await nextTick()
    expect(document.body.querySelector('.rec-confirm-overlay')).toBeNull()
    expect(onClearFeedback).not.toHaveBeenCalled()

    requiredElement<HTMLButtonElement>(fixture, '.rec-clear').click()
    await nextTick()
    requiredElement<HTMLButtonElement>(fixture, '.rec-confirm-ok').click()
    await nextTick()
    expect(document.body.querySelector('.rec-confirm-overlay')).toBeNull()
    expect(onClearFeedback).toHaveBeenCalledTimes(1)
  })
})
