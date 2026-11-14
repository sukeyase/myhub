import { ResourceField } from './ResourceField.ts'
import { cloneOpenWithJsonValue } from '../../../utils/resourceOpenWithSerialization.ts'

function isResourceRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function copyResourceFieldValue(key: string, input: unknown): unknown {
	if (key === 'openWith') return input === undefined ? undefined : cloneOpenWithJsonValue(input)

	const value = BaseResources.extractPrimitiveValue(input)
	if (key === 'parentFolderId') return typeof value === 'string' && value.trim() ? value : null

	// Detach arrays and plain records received from IPC or a reactive collection row.
	// Their nested values belong to the payload, including a literal key named "value".
	return copyResourceData(value)
}

function copyResourceData(value: unknown, copies = new WeakMap<object, object>()): unknown {
	if (!value || typeof value !== 'object') return value
	const prototype = Object.getPrototypeOf(value)
	if (prototype !== Array.prototype && prototype !== Object.prototype && prototype !== null) return value

	const existing = copies.get(value)
	if (existing) return existing
	const copy = Array.isArray(value) ? [] : Object.create(prototype)
	copies.set(value, copy)
	const descriptors: Record<PropertyKey, PropertyDescriptor> = Object.getOwnPropertyDescriptors(value)
	for (const key of Reflect.ownKeys(descriptors)) {
		const descriptor = descriptors[key]
		// Keep unusual data shapes visible to the field's own validator without invoking getters.
		if ('value' in descriptor) descriptor.value = copyResourceData(descriptor.value, copies)
	}
	return Object.defineProperties(copy, descriptors)
}

/**
 * 资源显示文本配置接口
 */
export interface ResourceDisplayTexts {
	/**
	 * 从未访问的默认文本（当没有访问记录时显示）
	 */
	neverAccessed: string

	/**
	 * 刚刚访问的文本（1分钟内）
	 */
	justAccessed: string

	/**
	 * 访问动作的文本（用于"X分钟前访问"等）
	 */
	accessAction: string

	/**
	 * 昨天访问的文本
	 */
	yesterdayAccessed: string
}

/**
 * 资源基类（抽象类）
 * 定义所有资源类型必须实现的基础字段
 * 子类必须实现或重写这些抽象属性
 */
export abstract class BaseResources {

	/**
	 * 静态方法：获取显示文本配置
	 * 子类可以覆盖此方法来自定义显示文本
	 * 使用静态方法而不是静态字段，支持真正的多态
	 * @returns 显示文本配置
	 */
	static getDisplayTexts(): ResourceDisplayTexts {
		return {
			neverAccessed: '从未访问',
			justAccessed: '刚刚',
			accessAction: '访问',
			yesterdayAccessed: '昨天'
		}
	}

	/**
	 * 静态方法：获取卡片显示配置
	 * 子类可以覆盖此方法来自定义卡片显示
	 * @returns 卡片显示配置
	 */
	static getCardDisplayConfig(): any {
		return null // 默认无配置，子类需要实现
	}

	/**
	 * 静态方法：获取默认图标路径
	 * 子类可以覆盖此方法来自定义默认图标
	 * @returns 默认图标路径
	 */
	static getDefaultIcon(): string {
		return './cover-placeholder.svg'
	}

	/**
	 * 静态方法：获取 action handler 名称
	 * 子类可以覆盖此方法来自定义 action handler
	 * 这个方法返回页面组件中处理资源打开/启动的方法名
	 * @returns action handler 方法名
	 */
	static getActionHandlerName(): string | null {
		// 如果子类定义了 actionConfig，返回其 handlerName
		if ((this as any).actionConfig && (this as any).actionConfig.handlerName) {
			return (this as any).actionConfig.handlerName
		}
		return null
	}

	/**
	 * 静态方法：返回可被刮削的字段名列表（从存档导入刮削库时只保存这些字段）
	 * 子类应重写此方法，返回如 name、description、tags、resourcePath、coverPath 等
	 * @returns 字段名数组，不包含 id
	 */
	static getScrapableFieldKeys(): string[] {
		return []
	}

	//内部字段

	// 资源唯一标识符
	id: ResourceField<string> = new ResourceField<string>({
		saveable: true
	})

	/**
	 * 是否存在文件
	 */
	fileExists: ResourceField<boolean> = new ResourceField<boolean>({
		saveable: false
	})

	/**
	 * 添加日期
	 */
	addedDate: ResourceField<string> = new ResourceField<string>({
		saveable: true
	})

	/**
	 * 评分
	 */
	rating: ResourceField<number> = new ResourceField<number>({
		saveable: true
	})

	/**
	 * 评论
	 */
	comment: ResourceField<string> = new ResourceField<string>({
		saveable: true
	})

	/**
	 * 是否为收藏
	 */
	isFavorite: ResourceField<boolean> = new ResourceField<boolean>({
		saveable: true
	})


	/**
	 * 是否为压缩包文件
	 */
	isArchive: ResourceField<boolean> = new ResourceField<boolean>({
			saveable: false
		})

	storageBinding: ResourceField<any> = new ResourceField<any>({
		saveable: true,
		defaultValue: null
	})

	/**
	 * 父文件夹 ID。
	 * 无 editType — 不出现在普通资源编辑表单中。
	 * 缺失 / null / 空字符串 / 非字符串归一为 null。
	 */
	parentFolderId: ResourceField<string | null> = new ResourceField<string | null>({
		saveable: true,
		defaultValue: null
	})



    //子类必须实现的字段
	abstract tags: ResourceField<string[]> // 资源标签
	abstract name: ResourceField<string> // 资源名称
	abstract description: ResourceField<string> // 资源描述
	abstract resourcePath: ResourceField<string> // 资源路径

	abstract resourceType: ResourceField<string> // 资源类型

	/**
	 * 获取可保存的数据（纯 JSON 对象）
	 * 子类必须实现此方法，返回可直接序列化的纯数据对象
	 * @returns {any} 可保存的纯 JSON 对象
	 */
	abstract getSaveData(): any

	/**
	 * 生成唯一的资源ID
	 * @returns {string} 资源ID
	 */
	protected generateId(): string {
		return crypto.randomUUID()
	}

	/** Collect the resource fields into a detached record for callers using the generic serializer. */
	protected extractSaveableFields(): Record<string, unknown> {
		return BaseResources.getSaveableData(this)
	}

	constructor() {
		this.id.value = this.generateId()
	}

	/** Read actual fields and legacy value wrappers. Arrays are data rather than wrappers. */
	static extractPrimitiveValue(value: any): any {
		if (value && typeof value === 'object' && !Array.isArray(value) && 'value' in value) {
			return BaseResources.extractPrimitiveValue(value.value)
		}
		return value
	}

	static getSaveableData(instance: BaseResources): Record<string, unknown> {
		const data: Record<string, unknown> = {}
		for (const [key, field] of Object.entries(instance)) {
			if (!(field instanceof ResourceField) || !field.saveable) continue
			const value = field.value === undefined ? field.defaultValue : field.value
			data[key] = copyResourceFieldValue(key, value)
		}
		return data
	}

	static fromJSON<T extends BaseResources>(this: new () => T, jsonData: unknown): T {
		const instance = new this()
		if (!isResourceRecord(jsonData)) return instance

		for (const [key, field] of Object.entries(instance)) {
			if (!(field instanceof ResourceField)) continue
			const property = Object.getOwnPropertyDescriptor(jsonData, key)
			const stored = property?.value
			if (stored === undefined || stored === null) continue
			const value = copyResourceFieldValue(key, stored)
			if (key === 'id' && (value === undefined || value === null || value === '')) continue
			field.value = value
		}
		return instance
	}
}
