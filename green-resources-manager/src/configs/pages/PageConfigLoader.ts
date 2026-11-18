// Read the preload API at use time: this module can be imported before preload
// setup, and the host may replace the API object between isolated sessions.
type PageConfigApi = NonNullable<typeof window.electronAPI>

function getPageConfigApi(): PageConfigApi | undefined {
	if (typeof window === 'undefined') return undefined
	return window.electronAPI as PageConfigApi | undefined
}

function canReadPageConfig(api: PageConfigApi | undefined): api is PageConfigApi {
	return Boolean(api && typeof api.readJsonFile === 'function')
}

export interface PageConfig {
	id: string
	name: string
	icon: string
	description?: string
	settingsKey: string
	defaultPageSize: number
	resourceTypes: string[]
	displayLayoutConfig: {
		minWidth: number
		maxWidth: number
	}
	sortOptions: Array<{
		id: string
		label: string
		field: string
		order: 'asc' | 'desc'
	}>
	emptyStateConfig: {
		icon: string
		title: string
		description: string
		buttonText: string
		buttonAction: string
	}
	toolbarConfig: {
		items: Array<{
			type: string
			label?: string
			action?: string
			icon?: string
			buttonType?: 'primary' | 'secondary'
			placeholder?: string
		}>
		sortOptions?: Array<{
			id: string
			label: string
			field: string
			order: 'asc' | 'desc'
		}>
		pageType?: string
	}
	dialogConfig: {
		addTitle: string
		editTitle: string
		addButtonText: string
		editButtonText: string
		enableEngineAutoDetect?: boolean
		enableScreenshotCover?: boolean
		enableRandomizeThumbnail?: boolean
	}
	filterConfig: Array<{
		key: string
		title: string
		filterType: string
		params: any
		isArray?: boolean
	}>
	showFolderVideosInDetail?: boolean
}

export interface PageConfigMeta {
	config: PageConfig
	order: number
	isHidden?: boolean
	isDefault?: boolean
}

// 定义页面顺序配置文件类型
interface PageOrderConfig {
  fileName: string
  order: number
  isDefault: boolean
  isHidden?: boolean
}

/**
 * R5 v3：静态页面配置的唯一事实来源是 configs/pages/*.json（真实配置）。
 * 主进程 file-utils 的路径语义已修复（开发=项目根/configs，打包=win-unpacked/configs，
 * SaveData 仍基于 cwd），因此这里不再需要内置简化兜底——
 * 上一轮 SYSTEM_PAGE_SEEDS/DEFAULT_SYSTEM_PAGE_CONFIGS 是与真实 JSON 有差异的
 * 第二套事实来源，且会掩盖真实路径/配置错误，已删除。
 * 真实配置缺失或损坏时：记录结构化错误并返回空配置（导航为空 + 控制台报错），
 * 绝不静默替换页面资源类型或工具栏功能。
 */

// 页面配置文件名白名单（防止 fileName 注入任意路径）
const PAGE_FILE_NAME_RE = /^[A-Za-z0-9._-]+\.json$/
const PAGE_READ_BATCH_SIZE = 8

async function loadAllPageConfigs(api: PageConfigApi): Promise<Array<{ meta: PageConfigMeta; fileName: string }>> {
  try {
    // 读取页面顺序配置
    const pageOrderResult = await api.readJsonFile('configs/pages/pageOrder.json')
    if (!pageOrderResult.success || !pageOrderResult.data) {
      throw new Error(pageOrderResult.error || 'pageOrder 缺失')
    }
    if (!Array.isArray(pageOrderResult.data) || pageOrderResult.data.length === 0) {
      throw new Error('pageOrder 数据不是非空数组')
    }
    const pageOrder = pageOrderResult.data as PageOrderConfig[]

    for (const orderConfig of pageOrder) {
      if (typeof orderConfig?.fileName !== 'string' || !PAGE_FILE_NAME_RE.test(orderConfig.fileName)) {
        throw new Error(`pageOrder 中包含非法 fileName: ${String(orderConfig?.fileName)}`)
      }
    }

    const entries: Array<{ meta: PageConfigMeta; fileName: string }> = []
    for (let offset = 0; offset < pageOrder.length; offset += PAGE_READ_BATCH_SIZE) {
      const wave = pageOrder.slice(offset, offset + PAGE_READ_BATCH_SIZE)
      const results = await Promise.all(wave.map(async ({ fileName, order, isDefault, isHidden }) => {
        const result = await api.readJsonFile(`configs/pages/${fileName}`)
        if (!result.success || !result.data) {
          throw new Error(`Failed to load page config ${fileName}: ${result.error}`)
        }
        return { fileName, meta: { config: result.data as PageConfig, order, isDefault, isHidden } }
      }))
      entries.push(...results)
    }
    return entries
  } catch (error) {
    console.error('[PageConfigLoader] 加载真实页面配置失败，不启用简化兜底:', error)
    return []
  }
}

// 定义保存页面顺序时的类型
interface SavePageOrderItem {
  fileName: string
  order: number
  isDefault: boolean
  isHidden?: boolean
}

export class PageConfigLoader {
	private static instance: PageConfigLoader
	private configs: Map<string, PageConfig> = new Map()
	private orderedConfigs: PageConfigMeta[] = []
	private firstMetaById: Map<string, PageConfigMeta> = new Map()
	private fileOrderMetaById: Map<string, PageConfigMeta> = new Map()
	private readyPromise: Promise<void> | null = null
	private loadGeneration = 0
	private idToFileNameMap: Map<string, string> = new Map()
	private loadingApi: PageConfigApi | undefined
	private configsApi: PageConfigApi | undefined

	private constructor() {
		const api = getPageConfigApi()
		if (canReadPageConfig(api)) {
			this.loadingApi = api
			this.readyPromise = this.loadConfigs(api)
		}
	}

	public static getInstance(): PageConfigLoader {
		if (!PageConfigLoader.instance) {
			PageConfigLoader.instance = new PageConfigLoader()
		}
		return PageConfigLoader.instance
	}

	private loadConfigs(api: PageConfigApi | undefined = getPageConfigApi()): Promise<void> {
		if (!canReadPageConfig(api)) return Promise.resolve()
		const pending = this.readConfigs(api)
		this.readyPromise = pending
		return pending
	}

	private async readConfigs(api: PageConfigApi): Promise<void> {
		this.loadingApi = api
		const generation = ++this.loadGeneration
		const entries = await loadAllPageConfigs(api)
		if (generation !== this.loadGeneration || getPageConfigApi() !== api) return

		const configs = new Map<string, PageConfig>()
		const idToFileNameMap = new Map<string, string>()
		const fileOrderMetaById = new Map<string, PageConfigMeta>()
		for (const { meta, fileName } of entries) {
			const id = meta.config.id
			configs.set(id, meta.config)
			idToFileNameMap.set(id, fileName)
			if (!fileOrderMetaById.has(id)) fileOrderMetaById.set(id, meta)
		}
		const orderedConfigs = entries.map(entry => entry.meta).sort((a, b) => a.order - b.order)
		const firstMetaById = new Map<string, PageConfigMeta>()
		for (const meta of orderedConfigs) {
			if (!firstMetaById.has(meta.config.id)) firstMetaById.set(meta.config.id, meta)
		}
		this.configs = configs
		this.idToFileNameMap = idToFileNameMap
		this.orderedConfigs = orderedConfigs
		this.firstMetaById = firstMetaById
		this.fileOrderMetaById = fileOrderMetaById
		this.configsApi = api
		this.loadingApi = undefined
	}

	/**
	 * 根据页面ID获取配置文件的文件名
	 * @param pageId 页面ID
	 * @returns 配置文件名，如果未找到则返回null
	 */
	public getFileNameByPageId(pageId: string): string | null {
		return this.idToFileNameMap.get(pageId) || null
	}

	/**
	 * 保存页面顺序和可见性
	 * @param pageIds 按新顺序排列的页面ID数组
	 * @param hiddenPageIds 隐藏页面的ID数组
	 */
	public async savePageOrder(pageIds: string[], hiddenPageIds: string[] = []): Promise<boolean> {
		try {
			const api = getPageConfigApi()
			if (!api || typeof api.writeJsonFile !== 'function') {
				throw new Error('Page configuration write API unavailable')
			}
			await this.ready()
			if (getPageConfigApi() !== api) {
				throw new Error('Page configuration API changed before order save')
			}

			// 创建新的页面顺序配置
			const newPageOrder: SavePageOrderItem[] = pageIds.map((pageId, index) => {
				const fileName = this.idToFileNameMap.get(pageId)
				if (!fileName) {
					throw new Error(`Could not find file name for page ID: ${pageId}`)
				}
				const metaConfig = this.fileOrderMetaById.get(pageId)
				return {
					fileName,
					order: index + 1,
					isDefault: metaConfig?.isDefault !== false,
					isHidden: hiddenPageIds.includes(pageId)
				}
			})

			// 写入pageOrder.json文件
			const result = await api.writeJsonFile('configs/pages/pageOrder.json', newPageOrder)
			if (!result.success) {
				throw new Error(`Failed to save page order: ${result.error}`)
			}

			// 重新加载配置
			if (getPageConfigApi() === api) {
				this.loadingApi = api
				this.readyPromise = this.loadConfigs(api)
				await this.readyPromise
			}

			console.log('[PageConfigLoader] Page order saved successfully')
			return true
		} catch (error) {
			console.error('[PageConfigLoader] Failed to save page order:', error)
			return false
		}
	}

	public getPageConfig(id: string): PageConfig | undefined {
		return this.configs.get(id)
	}

	public getAllPageConfigs(): PageConfigMeta[] {
		return this.orderedConfigs.slice()
	}

	public getPageMeta(id: string): PageConfigMeta | undefined {
		return this.firstMetaById.get(id)
	}

	public getVisiblePageConfigs(): PageConfigMeta[] {
		return this.orderedConfigs.filter(meta => !meta.isHidden)
	}

	public getDefaultPageConfigs(): PageConfigMeta[] {
		return this.orderedConfigs.filter(meta => meta.isDefault)
	}

	public hasPage(id: string): boolean {
		return this.configs.has(id)
	}

	/**
	 * 等待配置加载完成
	 */
	public async ready(): Promise<void> {
		const api = getPageConfigApi()
		if (!canReadPageConfig(api)) return

		// A completed configuration snapshot remains usable if another host API
		// facade replaces preload. ready() waits for initialization; explicit
		// loadConfigs() and order saves are the existing refresh entry points.
		if (this.configsApi && !this.loadingApi && (this.configs.size > 0 || this.configsApi === api)) return
		if (this.loadingApi !== api || !this.readyPromise) {
			this.readyPromise = this.loadConfigs(api)
		}
		const pending = this.readyPromise
		if (pending) await pending
		if (getPageConfigApi() !== api) await this.ready()
	}

	public getEmptyStateConfig(id: string) {
		const config = this.getPageConfig(id)
		return config?.emptyStateConfig
	}

	public getToolbarConfig(id: string) {
		const config = this.getPageConfig(id)
		if (!config) return null

		return {
			...config.toolbarConfig,
			sortOptions: config.sortOptions,
			pageType: config.id
		}
	}

	public getDialogConfig(id: string) {
		const config = this.getPageConfig(id)
		return config?.dialogConfig
	}

	public getFilterConfig(id: string) {
		const config = this.getPageConfig(id)
		return config?.filterConfig
	}

	public getSortOptions(id: string) {
		const config = this.getPageConfig(id)
		return config?.sortOptions
	}

	public getResourceTypes(id: string) {
		const config = this.getPageConfig(id)
		return config?.resourceTypes
	}

	public getDisplayLayoutConfig(id: string) {
		const config = this.getPageConfig(id)
		return config?.displayLayoutConfig
	}

	public getDefaultPageSize(id: string) {
		const config = this.getPageConfig(id)
		return config?.defaultPageSize
	}

	public getSettingsKey(id: string) {
		const config = this.getPageConfig(id)
		return config?.settingsKey
	}

	public getShowFolderVideosInDetail(id: string): boolean {
		const config = this.getPageConfig(id)
		return config?.showFolderVideosInDetail || false
	}
}

export const pageConfigLoader = PageConfigLoader.getInstance()

/**
 * 根据 ID 获取页面配置
 */
export function getPageConfigById(id: string): PageConfigMeta | undefined {
	return pageConfigLoader.getPageMeta(id)
}

/**
 * 获取所有可见页面配置
 */
export function getVisiblePageConfigs(): PageConfigMeta[] {
	return pageConfigLoader.getVisiblePageConfigs()
}

/**
 * 获取所有页面配置（包括隐藏的）
 */
export function getAllPageConfigs(): PageConfigMeta[] {
	return pageConfigLoader.getAllPageConfigs()
}
