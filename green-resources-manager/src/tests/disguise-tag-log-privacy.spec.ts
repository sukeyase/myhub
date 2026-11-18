import { describe, expect, it, vi } from 'vitest'
import disguiseManager from '../utils/DisguiseManager'

const appearance = vi.hoisted(() => ({
  getAppearance: vi.fn(() => ({ themeId: 'a' })),
  onAppearanceChanged: vi.fn(() => vi.fn()),
}))

vi.mock('../composables/useAppearance', () => ({
  __esModule: true,
  default: appearance,
  useAppearance: () => appearance,
}))

const ORIGINAL_TAG = 'rawTagProbe_6f31b2'
const FIRST_ALIAS = 'aliasResult_A_927cd1'
const SECOND_ALIAS = 'aliasResult_B_41fa77'

type CapturedConsoleCall = {
  method: string
  args: unknown[]
}

function createConsoleRecorder(calls: CapturedConsoleCall[]): Console {
  return new Proxy(console, {
    get(target, property, receiver) {
      const member = Reflect.get(target, property, receiver)
      if (typeof member !== 'function') return member
      return (...args: unknown[]) => {
        calls.push({ method: String(property), args })
      }
    },
  })
}

function serializeCalls(calls: readonly CapturedConsoleCall[]): string {
  return calls
    .map(({ method, args }) => `${method}: ${JSON.stringify(args) ?? ''}`)
    .join('\n')
}

function recordDisclosure(
  stage: string,
  calls: readonly CapturedConsoleCall[],
  disclosures: string[],
): void {
  if (serializeCalls(calls).includes(ORIGINAL_TAG)) disclosures.push(stage)
}

describe('DisguiseManager.getDisguiseTag log privacy', () => {
  it('keeps the original tag out of generation, cache-hit, clear, and regeneration logs', async () => {
    const consoleCalls: CapturedConsoleCall[] = []
    const disclosureStages: string[] = []
    const readDisguiseImages = vi.fn(async () => ({
      success: true,
      images: [],
      texts: [FIRST_ALIAS, SECOND_ALIAS],
    }))

    try {
      vi.stubGlobal('console', createConsoleRecorder(consoleCalls))
      vi.stubGlobal('electronAPI', { readDisguiseImages })
      const random = vi.spyOn(Math, 'random')
        .mockReturnValueOnce(0)
        .mockReturnValueOnce(0.999999)

      disguiseManager.clearCache()
      await disguiseManager.initialize(true)
      const firstCallStart = consoleCalls.length

      const firstAlias = await disguiseManager.getDisguiseTag(ORIGINAL_TAG)
      recordDisclosure('first generation', consoleCalls.slice(firstCallStart), disclosureStages)
      expect(firstAlias).toBe(FIRST_ALIAS)

      const cacheHitStart = consoleCalls.length
      const cachedAlias = await disguiseManager.getDisguiseTag(ORIGINAL_TAG)
      recordDisclosure('cache hit', consoleCalls.slice(cacheHitStart), disclosureStages)
      expect(cachedAlias).toBe(FIRST_ALIAS)
      expect(random).toHaveBeenCalledTimes(1)

      const clearCacheStart = consoleCalls.length
      disguiseManager.clearCache()
      recordDisclosure('clearCache', consoleCalls.slice(clearCacheStart), disclosureStages)

      const regeneratedCallStart = consoleCalls.length
      const regeneratedAlias = await disguiseManager.getDisguiseTag(ORIGINAL_TAG)
      recordDisclosure('generation after clearCache', consoleCalls.slice(regeneratedCallStart), disclosureStages)
      expect(regeneratedAlias).toBe(SECOND_ALIAS)
      expect(random).toHaveBeenCalledTimes(2)

      recordDisclosure('all captured console methods and arguments', consoleCalls, disclosureStages)
      expect(readDisguiseImages).toHaveBeenCalledTimes(1)
      expect(appearance.getAppearance).not.toHaveBeenCalled()
      expect(appearance.onAppearanceChanged).not.toHaveBeenCalled()
      expect(disclosureStages).toEqual([])
    } finally {
      try {
        disguiseManager.clearCache()
      } finally {
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
      }
    }
  })
})
