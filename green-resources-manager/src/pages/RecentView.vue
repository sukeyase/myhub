<template>
  <div class="recent-view">
    <div class="recent-content">
      <!-- Round 4B：统一共享页头 -->
      <AppPageHeader
        :title="$t('recent.title')"
        :description="$t('recent.description')"
        icon="recent"
      />

      <div class="resources-container">
        <AppStateBlock v-if="isLoading" state="loading" :description="$t('app.loading')" />
        <div v-else-if="recentResources.length > 0" class="resources-grid">
          <ResourceCard
            v-for="resource in recentResources"
            :key="`${resource.type}-${resource.id}`"
            :resource="resource"
            @click="handleResourceClick(resource)"
          />
        </div>
        <AppStateBlock v-else state="empty" :title="$t('recent.noRecent')" illustration-semantic="library" />
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import saveManager from '../utils/SaveManager.ts'
import ResourceCard from '../components/home/ResourceCard.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'

interface UnifiedResource {
  id: string
  type: 'game' | 'image' | 'video' | 'novel' | 'website' | 'audio'
  name: string
  category?: string
  description?: string
  thumbnail?: string
  image?: string
  cover?: string
  lastAccessed?: string | null
  badge?: string
  metadata?: {
    [key: string]: any
  }
}

export default {
  name: 'RecentView',
  components: {
    ResourceCard,
    AppPageHeader,
    AppStateBlock
  },
  data() {
    return {
      recentResources: [] as UnifiedResource[],
      isLoading: false
    }
  },
  methods: {
    navigateTo(viewId: string) {
      this.$router.push({ name: viewId }).catch(err => {
        if (err.name !== 'NavigationDuplicated') {
          console.error('导航失败:', err)
        }
      })
    },
    async loadRecentResources() {
      try {
        this.isLoading = true
        const api = (window as any).electronAPI
        if (!api?.sqliteGetPageData) {
          this.isLoading = false
          return
        }
        const pageIds = ['games', 'images', 'videos', 'anime-series', 'novels', 'websites', 'audio'] as const
        const results = await Promise.all(pageIds.map((id) => api.sqliteGetPageData(id)))
        const [games, images, videos, animeFolders, novels, websites, audios] = results.map((r: any) => (r?.ok ? (r.data ?? []) : []))

        const allResources: UnifiedResource[] = [
          ...games.map((g: any) => this.normalizeGame(g)),
          ...images.map((img: any) => this.normalizeImage(img)),
          ...videos.map((v: any) => this.normalizeVideo(v)),
          ...animeFolders.map((a: any) => this.normalizeAnime(a)),
          ...novels.map((n: any) => this.normalizeNovel(n)),
          ...websites.map((w: any) => this.normalizeWebsite(w)),
          ...audios.map((a: any) => this.normalizeAudio(a))
        ]

        // 获取最近访问的资源（最多50个）
        this.recentResources = this.getRecentResources(allResources, 50)
        
        this.isLoading = false
      } catch (error) {
        console.error('加载最近浏览失败:', error)
        this.isLoading = false
      }
    },
    normalizeGame(game: any): UnifiedResource {
      return {
        id: game.id,
        type: 'game',
        name: game.name,
        category: game.developer || '游戏',
        description: game.description,
        thumbnail: game.coverPath || (game as any).image,
        lastAccessed: game.lastPlayed,
        badge: game.playTime ? undefined : '未通关',
        metadata: {
          developer: game.developer,
          publisher: game.publisher,
          tags: game.tags,
          playTime: game.playTime,
          playCount: game.playCount
        }
      }
    },
    normalizeImage(album: any): UnifiedResource {
      const size = album.folderSize || (album.pagesCount ? album.pagesCount * 1024 * 1024 : 0)
      let badge = undefined
      if (size > 0) {
        const sizeGB = size / (1024 * 1024 * 1024)
        if (sizeGB >= 4) {
          badge = '4K'
        } else {
          badge = this.formatSize(size)
        }
      }
      
      return {
        id: album.id,
        type: 'image',
        name: album.name,
        category: album.author || '高清壁纸',
        description: album.description,
        thumbnail: album.cover,
        lastAccessed: album.lastViewed,
        badge: badge,
        metadata: {
          author: album.author,
          pagesCount: album.pagesCount,
          viewCount: album.viewCount,
          tags: album.tags,
          folderSize: size
        }
      }
    },
    normalizeVideo(video: any): UnifiedResource {
      let badge = undefined
      if (video.fileSize) {
        const sizeGB = video.fileSize / (1024 * 1024 * 1024)
        if (sizeGB >= 4) {
          badge = '4K'
        } else if (sizeGB >= 1) {
          badge = 'HD'
        }
      } else if (video.duration) {
        badge = this.formatDuration(video.duration)
      }
      
      return {
        id: video.id,
        type: 'video',
        name: video.name,
        category: video.series || '冒险视频',
        description: video.description,
        thumbnail: video.thumbnail,
        lastAccessed: video.lastWatched,
        badge: badge,
        metadata: {
          series: video.series,
          duration: video.duration,
          watchCount: video.watchCount,
          tags: video.tags,
          actors: video.actors,
          fileSize: video.fileSize
        }
      }
    },
    normalizeAnime(anime: any): UnifiedResource {
      return {
        id: anime.id,
        type: 'anime',
        name: anime.name,
        category: anime.series || '番剧',
        description: anime.description,
        thumbnail: anime.thumbnail,
        lastAccessed: anime.lastWatched,
        badge: anime.videoCount ? `${anime.videoCount}集` : undefined,
        metadata: {
          series: anime.series,
          tags: anime.tags,
          actors: anime.actors,
          voiceActors: anime.voiceActors
        }
      }
    },
    normalizeNovel(novel: any): UnifiedResource {
      let badge = undefined
      if (novel.volume) {
        badge = novel.volume
      } else if (novel.fileSize) {
        badge = this.formatSize(novel.fileSize)
      }
      
      return {
        id: novel.id,
        type: 'novel',
        name: novel.name,
        category: novel.author || '轻小说',
        description: novel.description,
        thumbnail: novel.coverImage,
        lastAccessed: novel.lastRead,
        badge: badge,
        metadata: {
          author: novel.author,
          genre: novel.genre,
          readProgress: novel.readProgress,
          status: novel.status,
          tags: novel.tags,
          volume: novel.volume,
          fileSize: novel.fileSize
        }
      }
    },
    normalizeWebsite(website: any): UnifiedResource {
      return {
        id: website.id,
        type: 'website',
        name: website.name,
        category: website.tags && website.tags.length > 0 ? website.tags[0] : '网站',
        description: website.description,
        thumbnail: website.favicon || website.icon,
        lastAccessed: website.lastVisited,
        badge: website.isBookmark ? '已收藏' : undefined,
        metadata: {
          url: website.url,
          visitCount: website.visitCount,
          tags: website.tags
        }
      }
    },
    normalizeAudio(audio: any): UnifiedResource {
      const fileSize = audio.fileSize || 0
      return {
        id: audio.id,
        type: 'audio',
        name: audio.name,
        category: audio.album || 'OST音乐',
        description: audio.notes,
        thumbnail: audio.coverPath,
        lastAccessed: audio.lastPlayed,
        badge: fileSize > 0 ? this.formatSize(fileSize) : undefined,
        metadata: {
          artist: audio.artist,
          album: audio.album,
          genre: audio.genre,
          playCount: audio.playCount,
          duration: audio.duration,
          tags: audio.tags,
          fileSize: fileSize
        }
      }
    },
    getRecentResources(resources: UnifiedResource[], count: number): UnifiedResource[] {
      // 过滤出有访问时间的资源并按时间排序
      const withAccessTime = resources
        .filter(r => r.lastAccessed)
        .sort((a, b) => {
          const timeA = new Date(a.lastAccessed!).getTime()
          const timeB = new Date(b.lastAccessed!).getTime()
          return timeB - timeA // 降序，最新的在前
        })
      
      return withAccessTime.slice(0, count)
    },
    handleResourceClick(resource: UnifiedResource) {
      // 导航到对应的资源类型页面
      const viewMap: { [key: string]: string } = {
        'game': 'games',
        'image': 'images',
        'video': 'videos',
        'novel': 'novels',
        'website': 'websites',
        'audio': 'audio'
      }
      
      const viewId = viewMap[resource.type]
      if (viewId) {
        this.navigateTo(viewId)
      }
    },
    formatSize(bytes: number): string {
      if (!bytes || bytes === 0) return ''
      const sizes = ['B', 'KB', 'MB', 'GB']
      const i = Math.floor(Math.log(bytes) / Math.log(1024))
      return Math.round(bytes / Math.pow(1024, i) * 100) / 100 + ' ' + sizes[i]
    },
    formatDuration(seconds?: number): string {
      if (!seconds) return ''
      const hours = Math.floor(seconds / 3600)
      const minutes = Math.floor((seconds % 3600) / 60)
      const secs = seconds % 60
      if (hours > 0) {
        return `${hours}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
      }
      return `${minutes}:${secs.toString().padStart(2, '0')}`
    }
  },
  async mounted() {
    await this.loadRecentResources()
  }
}
</script>

<style scoped>
.recent-view {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.recent-content {
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: clamp(var(--spacing-lg), 2vw, var(--spacing-2xl));
  overflow-y: auto;
  overflow-x: hidden;
  background: transparent;
  --recent-card-min: 16rem;
  --recent-grid-gap: var(--spacing-xl);
}

.resources-container {
  width: 100%;
  min-width: 0;
  background: transparent;
  border: 0;
  border-radius: 0;
  padding: 0;
  box-shadow: none;
}

.resources-grid {
  display: grid;
  width: 100%;
  min-width: 0;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--recent-card-min)), 1fr));
  gap: var(--recent-grid-gap);
}

.resources-grid :deep(.resource-card) {
  width: 100%;
  min-width: 0;
}

.resources-grid :deep(.resource-info) {
  padding: clamp(12px, 1.1vw, 16px);
}

.resources-grid :deep(.resource-title) {
  font-size: var(--font-size-base, 0.875rem);
  line-height: var(--line-height-base, 1.5);
}

.resources-grid :deep(.resource-category),
.resources-grid :deep(.resource-status) {
  font-size: var(--font-size-sm, 0.75rem);
  line-height: var(--line-height-base, 1.5);
}

.resources-grid :deep(.resource-badge) {
  font-size: var(--font-size-sm, 0.75rem);
  line-height: var(--line-height-base, 1.5);
}

.recent-content :deep(.app-page-header__icon) {
  width: clamp(20px, 1.66vw, 24px);
  height: clamp(20px, 1.66vw, 24px);
}

.resources-container :deep(.app-state-block) {
  min-height: clamp(16rem, 38vh, 28rem);
}

.resources-container :deep(.app-state-block__icon) {
  width: clamp(32px, 2.8vw, 40px);
  height: clamp(32px, 2.8vw, 40px);
}

.resources-container :deep(.app-state-block__illustration) {
  width: clamp(96px, 8vw, 120px);
}

:global([data-theme="a"] .recent-view .resources-grid .resource-card) {
  background: color-mix(in srgb, var(--bg-card) 92%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: var(--radius-lg);
}

:global([data-theme="b"] .recent-view .resources-grid .resource-card) {
  background: linear-gradient(
    160deg,
    var(--bg-card) 0%,
    color-mix(in srgb, var(--bg-page) 34%, var(--bg-card)) 100%
  );
  border: 1px solid color-mix(in srgb, var(--color-accent) 20%, var(--border-color));
  border-radius: var(--radius-xl);
}

:global([data-theme="d"] .recent-view .resources-grid .resource-card) {
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--bg-card) 92%, var(--color-primary-soft)),
    var(--bg-card)
  );
  border: 1px solid color-mix(in srgb, var(--color-primary) 22%, var(--border-color));
  border-radius: var(--radius-md) var(--radius-xl) var(--radius-md) var(--radius-xl);
}

@media (max-width: 768px) {
  .recent-content {
    --recent-card-min: 14rem;
    --recent-grid-gap: var(--spacing-sm);
    padding: var(--spacing-lg);
  }

  .resources-container :deep(.app-state-block) {
    min-height: clamp(14rem, 38vh, 24rem);
  }
}

@media (min-width: 769px) and (max-width: 850px) {
  .recent-content {
    --recent-card-min: 14rem;
    --recent-grid-gap: var(--spacing-md);
    padding: var(--spacing-lg);
  }

  .recent-content :deep(.app-page-header__icon) {
    width: 20px;
    height: 20px;
  }

  .resources-container :deep(.app-state-block__icon) {
    width: 32px;
    height: 32px;
  }

  .resources-container :deep(.app-state-block__illustration) {
    width: 96px;
  }
}

@media (min-width: 851px) and (max-width: 1100px) {
  .recent-content {
    --recent-card-min: 15rem;
    --recent-grid-gap: var(--spacing-lg);
    padding: var(--spacing-xl);
  }

  .recent-content :deep(.app-page-header__icon) {
    width: 22px;
    height: 22px;
  }

  .resources-container :deep(.app-state-block__icon) {
    width: 36px;
    height: 36px;
  }

  .resources-container :deep(.app-state-block__illustration) {
    width: 104px;
  }
}
</style>

