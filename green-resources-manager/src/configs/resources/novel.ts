import {
	FormField_Text,
	FormField_Textarea,
	FormField_Tags,
	FormField_Number,
	FormField_SelectFile,
	FormField_SelectGameCover,
	FormField as FormFieldType,
	FormField
} from './base/FormField.ts'
import { BaseResources } from './base/ResourcesDataBase.ts'
import { ResourceField } from './base/ResourceField.ts'
import { NOVEL_IMPORT_EXTENSIONS } from '../../constants/novelExtensions'

/** 导入文件选择器扩展名（无点号，与 NOVEL_IMPORT_EXTENSIONS 同源） */
const NOVEL_IMPORT_FILTER_EXTENSIONS = NOVEL_IMPORT_EXTENSIONS.map((ext) => ext.slice(1))

/**
 * 小说类
 */
export class Novel extends BaseResources {

	// 接受的文件扩展名（与 constants/novelExtensions 单一来源一致，v7 §十二）
	static acceptedExtensions = [...NOVEL_IMPORT_EXTENSIONS]

	resourceType: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		defaultValue: 'novel'
	})

	name: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_Text('小说名称', false)
	})

	description: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_Textarea('小说简介', false)
	})

	author: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_Text('作者', false)
	})

	genre: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_Text('类型', false)
	})

	tags: ResourceField<string[]> = new ResourceField<string[]>({
		saveable: true,
		editType: new FormField_Tags('小说标签', false)
	})

	resourcePath: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_SelectFile('小说文件', [
			{ name: '小说文件', extensions: NOVEL_IMPORT_FILTER_EXTENSIONS },
		], true)
	})

	coverPath: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_SelectGameCover('封面图片', false)
	})

	publishYear: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_Text('出版年份', false)
	})

	visitedSessions: ResourceField<string[]> = new ResourceField<string[]>({
		saveable: true,
		defaultValue: []
	})

	/** EPUB CFI, stored in the existing resource JSON; independent of TXT's authoritative state. */
	epubLocation: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		defaultValue: ''
	})

	// ========== 第 20 阶段：阅读状态字段（8 项） ==========

	/** 阅读进度 0-100（百分比） */
	readProgress: ResourceField<number> = new ResourceField<number>({
		saveable: true,
		defaultValue: 0
	})

	/** 当前页 */
	currentPage: ResourceField<number> = new ResourceField<number>({
		saveable: true,
		defaultValue: 0
	})

	/** 当前章节 */
	currentChapter: ResourceField<number> = new ResourceField<number>({
		saveable: true,
		defaultValue: 0
	})

	/** 累计阅读时间（秒） */
	readTime: ResourceField<number> = new ResourceField<number>({
		saveable: true,
		defaultValue: 0
	})

	/** 总字数 */
	totalWords: ResourceField<number> = new ResourceField<number>({
		saveable: true,
		defaultValue: 0
	})

	/** 总字符数（code points） */
	totalChars: ResourceField<number> = new ResourceField<number>({
		saveable: true,
		defaultValue: 0
	})

	/** 阅读编码（Round 1 支持值或 auto） */
	encoding: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		defaultValue: 'auto'
	})

	/** 文本文件指纹（{size, mtimeMs} 或 null） */
	textFileFingerprint: ResourceField<{ size: number; mtimeMs: number } | null> = new ResourceField<{ size: number; mtimeMs: number } | null>({
		saveable: true,
		defaultValue: null
	})

	// ========== 第 20 阶段：书籍元数据字段（7 项，可编辑） ==========

	/** 出版社 */
	publisher: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_Text('出版社', false)
	})

	/** 丛书 */
	series: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_Text('丛书', false)
	})

	/** 译者 */
	translator: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_Text('译者', false)
	})

	/** 出版日期 */
	publishDate: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_Text('出版日期', false)
	})

	/** ISBN */
	isbn: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_Text('ISBN', false)
	})

	/** 语言 */
	language: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_Text('语言', false)
	})

	/** 卷号 */
	volume: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_Text('卷号', false)
	})

	get lastRead(): string | null {
		const arr = this.visitedSessions.value
		return Array.isArray(arr) && arr.length > 0 ? arr[arr.length - 1] : null
	}

	/** 可被刮削的字段（导入刮削库时只保存这些） */
	static getScrapableFieldKeys(): string[] {
		return ['resourceType', 'name', 'description', 'author', 'genre', 'tags', 'resourcePath', 'coverPath', 'publishYear']
	}

	/**
	 * 获取可保存的数据（纯 JSON 对象）
	 * @returns {any} 可保存的纯 JSON 对象
	 */
	getSaveData(): any {
		const data = {
			id: this.id.value || this.id.defaultValue || '',
			resourceType: this.resourceType.value || this.resourceType.defaultValue || 'novel',
			name: this.name.value || '',
			description: this.description.value || '',
			author: this.author.value || '',
			genre: this.genre.value || '',
			tags: Array.isArray(this.tags.value) ? [...this.tags.value] : [],
			resourcePath: this.resourcePath.value || '',
			coverPath: this.coverPath.value || '',
			publishYear: this.publishYear.value || '',
			visitedSessions: Array.isArray(this.visitedSessions.value) ? [...this.visitedSessions.value] : [],
			addedDate: this.addedDate.value || '',
			rating: this.rating.value || 0,
			comment: this.comment.value || '',
			isFavorite: this.isFavorite.value || false,
			storageBinding: this.storageBinding.value ?? null,
			parentFolderId: this.parentFolderId.value ?? null,
			// 第 20 阶段：阅读状态字段（saveable，但无 editType 不进表单）
			epubLocation: this.epubLocation.value || '',
			readProgress: this.readProgress.value ?? 0,
			currentPage: this.currentPage.value ?? 0,
			currentChapter: this.currentChapter.value ?? 0,
			readTime: this.readTime.value ?? 0,
			totalWords: this.totalWords.value ?? 0,
			totalChars: this.totalChars.value ?? 0,
			encoding: this.encoding.value ?? 'auto',
			textFileFingerprint: this.textFileFingerprint.value ?? null,
			// 第 20 阶段：书籍元数据字段
			publisher: this.publisher.value || '',
			series: this.series.value || '',
			translator: this.translator.value || '',
			publishDate: this.publishDate.value || '',
			isbn: this.isbn.value || '',
			language: this.language.value || '',
			volume: this.volume.value || '',
		}
		// Nested fingerprint/storage objects can be Vue proxies after loading a page.
		// Return the promised JSON snapshot, safe for Electron structured cloning.
		return JSON.parse(JSON.stringify(data))
	}

	// 静态配置：编辑对话框配置
	static editDialogConfig = {
		addTitle: '添加小说',
		editTitle: '编辑小说',
	}

	// 静态配置：右键菜单项
	static contextMenuItems = [
		{ key: 'detail', icon: 'icon:eye', label: '查看详情' },
		{ key: 'read', icon: 'icon:novel', label: '开始阅读' },
		{ key: 'read-v2', icon: 'icon:novel', label: '使用 EPUB 阅读器 V2' },
		{ key: 'folder', icon: 'icon:folder', label: '打开文件夹' },
		{ key: 'edit', icon: 'icon:edit', label: '编辑信息' },
		{ key: 'remove', icon: 'icon:trash', label: '删除小说' }
	]

	// 静态配置：启动方式配置
	static actionConfig = {
		key: 'read',
		icon: 'icon:novel',
		label: '开始阅读',
		handlerName: 'openNovelReader' // 组件中对应的方法名
	}

	// 静态方法：获取显示文本配置（支持多态）
	static getDisplayTexts() {
		return {
			neverAccessed: '从未阅读',
			justAccessed: '刚刚',
			accessAction: '阅读',
			yesterdayAccessed: '昨天'
		}
	}

	// 静态方法：获取默认图标路径
	static getDefaultIcon() {
		return './cover-placeholder.svg'
	}

	// 静态配置：卡片显示配置
	static cardDisplayConfig = {
		title: 'name', // 标题：使用 name 字段
		subtitle: 'description', // 副标题：作者字段
		extra: 'genre', // 额外信息：类型字段
		tags: 'tags', // 标签字段
		maxTags: 3, // 最多显示 3 个标签
		badge: {
			field: 'totalWords',
			formatter: 'formatWordCount'
		},
		progress: {
			field: 'readProgress', // 进度值字段
			unit: '%' // 单位
		},
		stats: [
			{
				type: 'text' as const,
				field: 'readProgress',
				label: '',
				formatter: 'formatReadProgress'
			},
			{
				type: 'time' as const,
				field: 'readTime',
				label: '',
				formatter: 'formatReadTime'
			},
		]
	}

	// 静态配置：详情页显示配置
	static detailPanelConfig = {
		title: {
			field: 'name',
			formatter: undefined
		},
		objectiveInfo: [
			{
				field: 'author',
				label: '作者',
				formatter: undefined
			},
			{
				field: 'genre',
				label: '类型',
				formatter: undefined
			},
			// 第 20 阶段：书籍元数据字段（DetailPanel 只渲染有值字段，空值自动隐藏）
			{
				field: 'publisher',
				label: '出版社',
				formatter: undefined
			},
			{
				field: 'series',
				label: '丛书',
				formatter: undefined
			},
			{
				field: 'translator',
				label: '译者',
				formatter: undefined
			},
			{
				field: 'publishDate',
				label: '出版日期',
				formatter: undefined
			},
			{
				field: 'isbn',
				label: 'ISBN',
				formatter: undefined
			},
			{
				field: 'language',
				label: '语言',
				formatter: undefined
			},
			{
				field: 'volume',
				label: '卷号',
				formatter: undefined
			},
			{
				field: 'publishYear',
				label: '出版年份',
				formatter: undefined
			},
			{
				field: 'resourcePath',
				label: '小说路径',
				formatter: undefined
			}
		],
		dataRecords: [
			{
				field: 'readProgress',
				label: '阅读进度',
				formatter: undefined,
				defaultValue: '0%'
			},
			{
				field: 'readTime',
				label: '阅读时长',
				formatter: 'formatPlayTime',
				defaultValue: '0 分钟'
			},
			{
				field: 'lastRead',
				label: '最后阅读',
				formatter: 'formatLastPlayed',
				defaultValue: '从未阅读'
			},
			{
				field: 'addedDate',
				label: '添加时间',
				formatter: 'formatDate',
				defaultValue: '未知'
			}
		],
		actions: [
			{
				key: 'read',
				icon: 'icon:novel',
				label: '开始阅读',
				class: 'btn-play'
			},
			{
				key: 'folder',
				icon: 'icon:folder',
				label: '打开文件夹',
				class: 'btn-open-folder'
			},
			{
				key: 'edit',
				icon: 'icon:edit',
				label: '编辑信息',
				class: 'btn-edit'
			},
			{
				key: 'remove',
				icon: 'icon:trash',
				label: '删除小说',
				class: 'btn-remove'
			}
		]
	}
}
