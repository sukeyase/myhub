import type { AchievementState } from '../config/achievementCatalogue'

export interface AchievementMetrics {
  imageCount: number
  gameCount: number
  videoCount: number
  totalGameTime: number
}

interface PageReply { ok?: boolean; data?: unknown }
interface SavedReply { unlockedAchievements?: Map<string, boolean> }

const collectionPages = ['images', 'games', 'videos', 'anime-series'] as const

function resourceRows(reply: PageReply | undefined): unknown[] {
  return reply?.ok === true && Array.isArray(reply.data) ? reply.data : []
}

export async function readAchievementSnapshot(
  readPage: (pageId: string) => Promise<PageReply | undefined>,
  readSaved: () => Promise<SavedReply>,
): Promise<AchievementMetrics & { saved: Map<string, boolean> }> {
  const [collections, persisted] = await Promise.all([
    Promise.all(collectionPages.map(page => readPage(page))).then(replies => replies.map(resourceRows)),
    readSaved(),
  ])
  const [images, games, videos, anime] = collections
  const totalGameTime = games.reduce<number>((seconds, row) => {
    const duration = row && typeof row === 'object' ? (row as { playTime?: unknown }).playTime : undefined
    return typeof duration === 'number' && Number.isFinite(duration) && duration > 0
      ? seconds + duration : seconds
  }, 0)
  return {
    imageCount: images.length,
    gameCount: games.length,
    videoCount: videos.length + anime.length,
    totalGameTime,
    saved: persisted.unlockedAchievements instanceof Map ? new Map(persisted.unlockedAchievements) : new Map(),
  }
}

export function projectAchievementProgress(
  catalogue: readonly AchievementState[],
  metrics: AchievementMetrics,
  saved: ReadonlyMap<string, boolean>,
): AchievementState[] {
  const measures: Record<string, number> = {
    imageCollector: metrics.imageCount,
    gameCollector: metrics.gameCount,
    videoCollector: metrics.videoCount,
    gameTime: Math.floor(metrics.totalGameTime / 3600),
  }
  return catalogue.map(entry => {
    const current = entry.kind === 'progress' ? (measures[entry.group] ?? 0) : null
    return {
      ...entry,
      current,
      unlocked: saved.get(entry.id) === true || (current !== null && current >= (entry.target ?? 0)),
    }
  })
}

export function planAchievementPersistence(
  achievements: readonly AchievementState[],
  saved: ReadonlyMap<string, boolean>,
) {
  return {
    changes: new Map(achievements.map(entry => [entry.id, entry.unlocked] as const)),
    newlyUnlocked: achievements.filter(entry => entry.unlocked && saved.get(entry.id) !== true),
  }
}
