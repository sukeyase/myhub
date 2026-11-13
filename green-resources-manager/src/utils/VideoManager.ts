import saveManager from './SaveManager'
import type { Video } from '../types/video'

export default class VideoManager {
  private videos: Video[] = []
  private revision = 0

  constructor(private readonly pageId = 'videos') {}

  async loadVideos() {
    const revision = ++this.revision
    try {
      const rows = await saveManager.loadPageData(this.pageId)
      if (revision === this.revision) this.videos = Array.isArray(rows) ? rows : []
    } catch {
      if (revision === this.revision) this.videos = []
    }
  }

  getVideos(): Video[] {
    return this.videos.slice()
  }
}
