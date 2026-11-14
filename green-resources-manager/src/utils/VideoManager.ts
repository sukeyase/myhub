import type { Video } from '../types/video'

export default class VideoManager {
  private videos: Video[] = []
  private revision = 0

  constructor(private readonly pageId = 'videos') {}

  async loadVideos() {
    const revision = ++this.revision
    const api = window.electronAPI
    try {
      const response = await api?.sqliteGetPageData?.(this.pageId)
      if (revision !== this.revision) return
      const rows = response?.ok && Array.isArray(response.data) ? response.data : []
      this.videos = rows.flatMap(row => {
        if (!row || typeof row.id !== 'string' || !row.id) return []
        const filePath = row.resourcePath || row.filePath
        return [{
          ...row,
          id: row.id,
          name: typeof row.name === 'string' ? row.name : '',
          filePath: typeof filePath === 'string' ? filePath : '',
        }]
      })
    } catch {
      if (revision === this.revision) this.videos = []
    }
  }

  getVideos(): Video[] {
    return this.videos.slice()
  }
}
