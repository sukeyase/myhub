import {
	FormField_Text,
	FormField_Textarea,
	FormField_Tags,
	FormField as FormFieldType,
	FormField
} from './base/FormField.ts'
import { BaseResources } from './base/ResourcesDataBase.ts'
import { ResourceField } from './base/ResourceField.ts'
import type { ResourceOpenWithChoice } from '../../types/resourceOpenWith'
import { cloneOpenWithJsonValue } from '../../utils/resourceOpenWithSerialization'

/**
 * 网站类
 */
export class Website extends BaseResources {

	// 接受的文件扩展名（主要是网站快捷方式）
	static acceptedExtensions = [
		'.url',     // Windows 网站快捷方式
		'.webloc',  // macOS 网站快捷方式
		'.html', '.htm'  // HTML 文件
	]

	resourceType: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		defaultValue: 'website'
	})

	name: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_Text('网站名称', false)
	})

	description: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_Textarea('网站描述', false)
	})

	resourcePath: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		editType: new FormField_Text('网站URL', true)
	})

	// 被动显示元数据：保存已刷新的站点图标与既有自选封面。
	favicon: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		defaultValue: ''
	})

	coverPath: ResourceField<string> = new ResourceField<string>({
		saveable: true,
		defaultValue: ''
	})

	openWith: ResourceField<ResourceOpenWithChoice | null> = new ResourceField<ResourceOpenWithChoice | null>({
		saveable: true,
		defaultValue: null
	})

	tags: ResourceField<string[]> = new ResourceField<string[]>({
		saveable: true,
		editType: new FormField_Tags('网站标签', false)
	})

	visitedSessions: ResourceField<string[]> = new ResourceField<string[]>({
		saveable: true,
		defaultValue: []
	})

	get lastVisited(): string | null {
		const arr = this.visitedSessions.value
		return Array.isArray(arr) && arr.length > 0 ? arr[arr.length - 1] : null
	}

	get visitCount(): number {
		const arr = this.visitedSessions.value
		return Array.isArray(arr) ? arr.length : 0
	}

	/** 可被刮削的字段（导入刮削库时只保存这些） */
	static getScrapableFieldKeys(): string[] {
		return ['resourceType', 'name', 'description', 'resourcePath', 'tags']
	}

	/**
	 * 获取可保存的数据（纯 JSON 对象）
	 * @returns {any} 可保存的纯 JSON 对象
	 */
	getSaveData(): any {
		return {
			id: this.id.value || this.id.defaultValue || '',
			resourceType: this.resourceType.value || this.resourceType.defaultValue || 'website',
			name: this.name.value || '',
			description: this.description.value || '',
			resourcePath: this.resourcePath.value || '',
			favicon: this.favicon.value || '',
			coverPath: this.coverPath.value || '',
			openWith: cloneOpenWithJsonValue(this.openWith.value),
			tags: Array.isArray(this.tags.value) ? [...this.tags.value] : [],
			visitedSessions: Array.isArray(this.visitedSessions.value) ? [...this.visitedSessions.value] : [],
			addedDate: this.addedDate.value || '',
			rating: this.rating.value || 0,
			comment: this.comment.value || '',
			isFavorite: this.isFavorite.value || false,
			storageBinding: this.storageBinding.value ?? null,
			parentFolderId: this.parentFolderId.value ?? null,
		}
	}

	// 静态配置：编辑对话框配置
	static editDialogConfig = {
		addTitle: '添加网站',
		editTitle: '编辑网站',
	}

	// 静态配置：右键菜单项
	static contextMenuItems = [
		{ key: 'detail', icon: 'icon:eye', label: '查看详情' },
		{ key: 'visit', icon: 'icon:link', label: '访问网站' },
		{ key: 'refresh-favicon', icon: 'icon:refresh', label: '刷新图标' },
		{ key: 'edit', icon: 'icon:edit', label: '编辑信息' },
		{ key: 'delete', icon: 'icon:trash', label: '删除网站' }
	]

	// 静态配置：启动方式配置
	static actionConfig = {
		key: 'visit',
		icon: 'icon:website',
		label: '访问网站',
		handlerName: 'openWebsite' // 组件中对应的方法名
	}

	// 静态方法：获取显示文本配置（支持多态）
	static getDisplayTexts() {
		return {
			neverAccessed: '从未访问',
			justAccessed: '刚刚',
			accessAction: '访问',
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
		subtitle: 'description', // 副标题：描述字段
		tags: 'tags', // 标签字段
		maxTags: 3, // 最多显示 3 个标签
		badge: {
			field: 'visitCount',
			render: (value: any) => {
				const count = value || 0
				return count > 0 ? `${count} 次访问` : ''
			}
		},
		stats: [
			{
				type: 'count' as const,
				field: 'visitCount',
				label: '访问',
				formatter: 'formatViewCount'
			},
			{
				type: 'date' as const,
				field: 'lastVisited',
				label: '',
				formatter: 'formatLastPlayed',
				hideWhenEmpty: true
			}
		]
	}

	// 静态配置：详情页显示配置
	static detailPanelConfig = {
		checkFileExists: false,
		title: {
			field: 'name',
			formatter: undefined
		},
		objectiveInfo: [
			{
				field: 'resourcePath',
				label: '网站URL',
				formatter: undefined
			}
		],
		dataRecords: [
			{
				field: 'visitCount',
				label: '访问次数',
				formatter: undefined,
				defaultValue: '0 次'
			},
			{
				field: 'lastVisited',
				label: '最后访问',
				formatter: 'formatLastPlayed',
				defaultValue: '从未访问'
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
				key: 'visit',
				icon: 'icon:link',
				label: '访问网站',
				class: 'btn-play'
			},
			{
				key: 'edit',
				icon: 'icon:edit',
				label: '编辑信息',
				class: 'btn-edit'
			},
			{
				key: 'delete',
				icon: 'icon:trash',
				label: '删除网站',
				class: 'btn-remove'
			}
		]
	}
}
