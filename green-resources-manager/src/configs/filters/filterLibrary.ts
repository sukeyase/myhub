import type { FilterItem } from '../../types/filter'
import { isFavoritableAndFavorited } from '../../utils/favoriteStatus'
import { isRemoteWebsiteResource } from '../../utils/resourceLocalAvailability'

function getResourceFieldValue(value: any): any {
	if (value && typeof value === 'object' && 'value' in value) {
		return value.value
	}
	return value
}

function isMissingLocalResource(item: any): boolean {
	return getResourceFieldValue(item?.fileExists) === false && !isRemoteWebsiteResource(item)
}

/**
 * Filter 函数库
 * 提供预定义的筛选逻辑，供页面配置通过 filterType 引用
 */

/**
 * 运行状态筛选器参数
 */
export interface RunningStatusParams {
	/** 运行状态的显示名称 */
	runningLabel: string
}

/**
 * 资源字段筛选器参数
 */
export interface ResourceFieldParams {
	/** 资源类型（如 'manga', 'game' 等） */
	resource: string
	/** 字段名（如 'tags', 'author', 'publisher' 等） */
	field: string
}

/**
 * Filter 函数库定义
 * 每个函数接收参数，返回包含 extractFn 和 matchFn 的对象
 */
export const filterLibrary = {
	/**
	 * 资源字段筛选器
	 * 用于从资源的指定字段中提取和筛选数据
	 * 支持数组字段（如 tags）和单个值字段（如 author）
	 */
	resourceField: (params: ResourceFieldParams) => ({
		/**
		 * 从资源字段中提取筛选数据
		 * 使用默认的提取逻辑（在 useResourceFilter 中处理）
		 */
		extractFn: undefined,

		/**
		 * 使用默认的匹配逻辑（在 useResourceFilter 中处理）
		 */
		matchFn: undefined
	}),

	/**
	 * 运行状态筛选器
	 * 用于筛选"正在运行"的资源（如正在游玩的游戏）
	 */
	runningStatus: (params: RunningStatusParams) => ({
		/**
		 * 提取运行状态的统计信息
		 */
		extractFn: (items: any[], additionalData?: any): FilterItem[] => {
			let runningCount = 0

			items.forEach((item: any) => {
				if (additionalData?.isGameRunning && additionalData.isGameRunning(item)) {
					runningCount++
				}
			})

			// 始终返回，即使数量为0，确保筛选器可以显示
			return [
				{
					name: params.runningLabel,
					count: runningCount
				}
			]
		},

		/**
		 * 匹配运行状态的筛选条件
		 */
		matchFn: (item: any, selected: string[], excluded: string[], additionalData?: any): boolean => {
			const isRunning = additionalData?.isGameRunning ? additionalData.isGameRunning(item) : false

			// 检查排除条件
			if (excluded.length > 0) {
				if (excluded.includes(params.runningLabel) && isRunning) {
					return false
				}
			}

			// 检查选中条件
			if (selected.length > 0) {
				return selected.some(sel => {
					if (sel === params.runningLabel) {
						return isRunning
					}
					return false
				})
			}

			return true
		}
	}),

	/**
	 * 收藏筛选器（第12阶段）
	 *
	 * 唯一实现：extractFn/matchFn 均在此，注入方不得另写第二套。
	 * - 只产出一个筛选项；name 即显示值与选择值（FilterItem 真实契约 {name, count}）
	 * - name 经 params.getLabel() 在每次提取时读取当前语言，不捕获创建时字符串
	 * - matchFn 使用存在性语义（selected/excluded 非空即生效），不比较 name 字符串，
	 *   语言切换不破坏匹配正确性
	 * - 容器（audioFolder/videoFolder/animation）恒不计入、恒不匹配
	 */
	favoriteStatus: (params: { getLabel: () => string }) => ({
		extractFn: (items: any[]): FilterItem[] => {
			let favoriteCount = 0
			items.forEach((item: any) => {
				if (isFavoritableAndFavorited(item)) {
					favoriteCount++
				}
			})
			return [
				{
					name: params.getLabel(),
					count: favoriteCount
				}
			]
		},

		matchFn: (item: any, selected: string[], excluded: string[]): boolean => {
			const favorite = isFavoritableAndFavorited(item)
			if (selected.length > 0 && !favorite) {
				return false
			}
			if (excluded.length > 0 && favorite) {
				return false
			}
			return true
		}
	}),

	/**
	 * 丢失资源筛选器
	 * 用于筛选文件不存在的资源
	 */
	missingResources: (params: { missingLabel: string }) => ({
		/**
		 * 提取丢失资源的统计信息
		 */
		extractFn: (items: any[]): FilterItem[] => {
			let missingCount = 0

			items.forEach((item: any) => {
				if (isMissingLocalResource(item)) {
					missingCount++
				}
			})

			return [
				{
					name: params.missingLabel,
					count: missingCount
				}
			]
		},

		/**
		 * 匹配丢失资源的筛选条件
		 */
		matchFn: (item: any, selected: string[], excluded: string[]): boolean => {
			const isMissing = isMissingLocalResource(item)

			// 检查排除条件
			if (excluded.length > 0) {
				if (excluded.includes(params.missingLabel) && isMissing) {
					return false
				}
			}

			// 检查选中条件
			if (selected.length > 0) {
				return selected.some(sel => {
					if (sel === params.missingLabel) {
						return isMissing
					}
					return false
				})
			}

			return true
		}
	})
}

/**
 * Filter 类型名称
 */
export type FilterType = keyof typeof filterLibrary

/**
 * 根据 filterType 和参数获取对应的 filter 函数
 */
export function getFilterFunctions(filterType: FilterType, params: any) {
	const filterFactory = filterLibrary[filterType]
	if (!filterFactory) {
		throw new Error(`未知的 filterType: ${filterType}`)
	}
	return filterFactory(params)
}
