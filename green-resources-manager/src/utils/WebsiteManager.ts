import saveManager from './SaveManager.ts'

type FaviconLoadOutcome =
  | { ok: true; url: string }
  | { ok: false; reason: 'invalid-url' | 'aborted' | 'timeout' | 'unavailable' }

type FaviconLoadOptions = {
  refreshGeneration?: string | number
  signal?: AbortSignal
}

const FAVICON_PATHS = [
  '/favicon.ico',
  '/favicon-32x32.png',
  '/favicon-16x16.png',
  '/apple-touch-icon.png',
] as const
const FAVICON_TOTAL_DEADLINE_MS = 8_000

function isHttpUrl(input: string): URL | null {
  try {
    const url = new URL(input)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

function loadImageAndDecode(url: string, timeoutMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject('aborted')
      return
    }
    if (typeof Image === 'undefined') {
      reject('unavailable')
      return
    }

    const image = new Image()
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let onAbort = () => {}
    const cleanup = () => {
      if (timer !== null) clearTimeout(timer)
      image.onload = null
      image.onerror = null
      signal?.removeEventListener('abort', onAbort)
    }
    const finish = (reason?: string) => {
      if (settled) return
      settled = true
      cleanup()
      if (reason) reject(reason)
      else resolve()
    }
    onAbort = () => {
      image.src = ''
      finish('aborted')
    }
    timer = setTimeout(() => {
      image.src = ''
      finish('timeout')
    }, timeoutMs)

    image.referrerPolicy = 'no-referrer'
    image.onload = () => {
      void Promise.resolve().then(async () => {
        if (signal?.aborted) throw 'aborted'
        if (typeof image.decode !== 'function') throw 'unavailable'
        await image.decode()
        if (!(image.naturalWidth > 0 && image.naturalHeight > 0)) throw 'unavailable'
      }).then(() => finish(), error => finish(typeof error === 'string' ? error : 'unavailable'))
    }
    image.onerror = () => finish('unavailable')
    signal?.addEventListener('abort', onAbort, { once: true })
    image.src = url
  })
}

export class WebsiteManager {
  websites: any[]
  pageId: string

  constructor(pageId = 'websites') {
    this.websites = []
    this.pageId = pageId
  }

  // 加载网站数据
  async loadWebsites() {
    try {
      this.websites = await saveManager.loadPageData(this.pageId) || []
      console.log(`加载网站数据(${this.pageId}):`, this.websites.length, '个网站')
      return this.websites
    } catch (error) {
      console.error(`加载网站数据(${this.pageId})失败:`, error)
      this.websites = []
      return []
    }
  }

  // 保存网站数据
  async saveWebsites() {
    try {
      const success = await saveManager.savePageData(this.pageId, this.websites)
      if (success) {
        console.log(`网站数据(${this.pageId})保存成功:`, this.websites.length, '个网站')
      }
      return success
    } catch (error) {
      console.error(`保存网站数据(${this.pageId})失败:`, error)
      return false
    }
  }

  // 添加网站
  async addWebsite(websiteData) {
    try {
      const website = {
        id: Date.now().toString(),
        name: websiteData.name || '',
        url: websiteData.url || '',
        description: websiteData.description || '',
        tags: Array.isArray(websiteData.tags) ? websiteData.tags : [],
        icon: websiteData.icon || '',
        favicon: websiteData.favicon || '',
        visitCount: Number(websiteData.visitCount) || 0,
        lastVisited: websiteData.lastVisited || null,
        firstVisited: websiteData.firstVisited || null,
        addedDate: websiteData.addedDate || new Date().toISOString(),
        rating: Number(websiteData.rating) || 0,
        comment: websiteData.comment || '', // 新增评论字段
        notes: websiteData.notes || '',
        isFavorite: Boolean(websiteData.isFavorite) || false, // 新增收藏字段
        isBookmark: Boolean(websiteData.isBookmark) || false,
        isPrivate: Boolean(websiteData.isPrivate) || false,
        username: websiteData.username || '',
        password: websiteData.password || '',
        loginUrl: websiteData.loginUrl || '',
        status: websiteData.status || 'active', // active, inactive, archived
        language: websiteData.language || '',
        country: websiteData.country || '',
        lastChecked: websiteData.lastChecked || null,
        responseTime: Number(websiteData.responseTime) || 0,
        sslStatus: websiteData.sslStatus || 'unknown' // secure, insecure, unknown
      }

      this.websites.push(website)
      const success = await this.saveWebsites()
      
      if (success) {
        console.log('网站添加成功:', website.name)
        return website
      } else {
        // 如果保存失败，从数组中移除
        this.websites.pop()
        throw new Error('保存网站数据失败')
      }
    } catch (error) {
      console.error('添加网站失败:', error)
      throw error
    }
  }

  // 更新网站
  async updateWebsite(websiteId, updateData) {
    try {
      const index = this.websites.findIndex(website => website.id === websiteId)
      if (index === -1) {
        throw new Error('网站不存在')
      }

      // 更新网站数据
      this.websites[index] = { ...this.websites[index], ...updateData }
      
      const success = await this.saveWebsites()
      if (success) {
        console.log('网站更新成功:', this.websites[index].name)
        return this.websites[index]
      } else {
        throw new Error('保存网站数据失败')
      }
    } catch (error) {
      console.error('更新网站失败:', error)
      throw error
    }
  }

  // 删除网站
  async deleteWebsite(websiteId) {
    try {
      const index = this.websites.findIndex(website => website.id === websiteId)
      if (index === -1) {
        throw new Error('网站不存在')
      }

      const website = this.websites[index]
      this.websites.splice(index, 1)
      
      const success = await this.saveWebsites()
      if (success) {
        console.log('网站删除成功:', website.name)
        return true
      } else {
        // 如果保存失败，恢复网站
        this.websites.splice(index, 0, website)
        throw new Error('保存网站数据失败')
      }
    } catch (error) {
      console.error('删除网站失败:', error)
      throw error
    }
  }

  // 增加访问次数
  async incrementVisitCount(websiteId) {
    try {
      const website = this.websites.find(w => w.id === websiteId)
      if (!website) {
        throw new Error('网站不存在')
      }

      website.visitCount = (website.visitCount || 0) + 1
      website.lastVisited = new Date().toISOString()
      
      if (!website.firstVisited) {
        website.firstVisited = new Date().toISOString()
      }

      const success = await this.saveWebsites()
      if (success) {
        console.log('访问次数更新成功:', website.name, '访问次数:', website.visitCount)
        return website
      } else {
        throw new Error('保存网站数据失败')
      }
    } catch (error) {
      console.error('更新访问次数失败:', error)
      throw error
    }
  }

  // 搜索网站
  searchWebsites(query) {
    if (!query || query.trim() === '') {
      return this.websites
    }

    const lowerQuery = query.toLowerCase()
    return this.websites.filter(website => 
      website.name.toLowerCase().includes(lowerQuery) ||
      website.url.toLowerCase().includes(lowerQuery) ||
      website.description.toLowerCase().includes(lowerQuery) ||
      website.tags.some(tag => tag.toLowerCase().includes(lowerQuery))
    )
  }

  // 按访问次数排序
  sortByVisitCount() {
    return [...this.websites].sort((a, b) => (b.visitCount || 0) - (a.visitCount || 0))
  }

  // 按添加时间排序
  sortByAddedDate() {
    return [...this.websites].sort((a, b) => new Date(b.addedDate).getTime() - new Date(a.addedDate).getTime())
  }

  // 按名称排序
  sortByName() {
    return [...this.websites].sort((a, b) => a.name.localeCompare(b.name))
  }

  // 按最后访问时间排序
  sortByLastVisited() {
    return [...this.websites].sort((a, b) => {
      if (!a.lastVisited && !b.lastVisited) return 0
      if (!a.lastVisited) return 1
      if (!b.lastVisited) return -1
      return new Date(b.lastVisited).getTime() - new Date(a.lastVisited).getTime()
    })
  }

  // 获取统计信息
  getStats() {
    const totalWebsites = this.websites.length
    const totalVisits = this.websites.reduce((sum, website) => sum + (website.visitCount || 0), 0)
    const bookmarks = this.websites.filter(website => website.isBookmark).length
    const privateWebsites = this.websites.filter(website => website.isPrivate).length
    const activeWebsites = this.websites.filter(website => website.status === 'active').length

    return {
      totalWebsites,
      totalVisits,
      bookmarks,
      privateWebsites,
      activeWebsites
    }
  }

  // 验证URL格式
  validateUrl(url) {
    try {
      new URL(url)
      return true
    } catch {
      return false
    }
  }

  // 获取网站域名
  getDomain(url) {
    try {
      const urlObj = new URL(url)
      return urlObj.hostname
    } catch {
      return ''
    }
  }

  // 获取网站图标URL - 多种策略
  getFaviconUrl(url, refreshGeneration?: string | number) {
    try {
      const urlObj = isHttpUrl(url)
      if (!urlObj) return []
      const generation = refreshGeneration === undefined ? '' : String(refreshGeneration).slice(0, 24)
      return FAVICON_PATHS.map(path => {
        const candidate = new URL(path, urlObj.origin)
        if (generation) candidate.searchParams.set('__grm_favicon_refresh', generation)
        return candidate.toString()
      })
    } catch {
      return []
    }
  }

  async loadBestFaviconUrl(url: string, options: FaviconLoadOptions = {}): Promise<FaviconLoadOutcome> {
    if (!isHttpUrl(url)) return { ok: false, reason: 'invalid-url' }
    const faviconUrls = this.getFaviconUrl(url, options.refreshGeneration)
    if (faviconUrls.length === 0) return { ok: false, reason: 'invalid-url' }

    const deadline = Date.now() + FAVICON_TOTAL_DEADLINE_MS
    for (const candidate of faviconUrls) {
      if (options.signal?.aborted) return { ok: false, reason: 'aborted' }
      const remaining = deadline - Date.now()
      if (remaining <= 0) return { ok: false, reason: 'timeout' }
      try {
        await loadImageAndDecode(candidate, remaining, options.signal)
        if (options.signal?.aborted) return { ok: false, reason: 'aborted' }
        if (Date.now() >= deadline) return { ok: false, reason: 'timeout' }
        return { ok: true, url: candidate }
      } catch (error) {
        if (error === 'aborted' || options.signal?.aborted) return { ok: false, reason: 'aborted' }
        if (error === 'timeout' || Date.now() >= deadline) return { ok: false, reason: 'timeout' }
      }
    }
    return { ok: false, reason: Date.now() >= deadline ? 'timeout' : 'unavailable' }
  }

  // 保持既有调用形状，但只在图片实际加载并解码后返回候选。
  async getBestFaviconUrl(url: string): Promise<string | null> {
    const result = await this.loadBestFaviconUrl(url)
    return result.ok ? result.url : null
  }

  // 使用浏览器图片解码验证指定图标，不用 HEAD 或 opaque fetch。
  async validateFaviconUrl(faviconUrl: string): Promise<boolean> {
    if (!isHttpUrl(faviconUrl)) return false
    try {
      await loadImageAndDecode(faviconUrl, FAVICON_TOTAL_DEADLINE_MS)
      return true
    } catch {
      return false
    }
  }

  // 检查网站状态
  async checkWebsiteStatus(url) {
    try {
      // 使用 AbortController 实现超时
      const controller = new AbortController()
      const signal = controller.signal
      const timeoutId = setTimeout(() => controller.abort(), 5000)

      const startTime = Date.now()
      const response = await fetch(url, { 
        method: 'HEAD',
        mode: 'no-cors',
        signal
      })
      const responseTime = Date.now() - startTime
      clearTimeout(timeoutId)

      return {
        status: 'active',
        responseTime,
        sslStatus: url.startsWith('https:') ? 'secure' : 'insecure',
        lastChecked: new Date().toISOString()
      }
    } catch (error) {
      return {
        status: 'inactive',
        responseTime: 0,
        sslStatus: 'unknown',
        lastChecked: new Date().toISOString(),
        error: error.message
      }
    }
  }

  // 导出网站数据
  exportWebsites() {
    return {
      websites: this.websites,
      exportDate: new Date().toISOString(),
      version: '1.0.0'
    }
  }

  // 导入网站数据
  async importWebsites(data) {
    try {
      if (data.websites && Array.isArray(data.websites)) {
        this.websites = [...this.websites, ...data.websites]
        const success = await this.saveWebsites()
        if (success) {
          console.log('网站数据导入成功:', data.websites.length, '个网站')
          return true
        } else {
          throw new Error('保存导入数据失败')
        }
      } else {
        throw new Error('无效的导入数据格式')
      }
    } catch (error) {
      console.error('导入网站数据失败:', error)
      throw error
    }
  }
}

export default new WebsiteManager()
