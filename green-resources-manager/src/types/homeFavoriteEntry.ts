import type { IconKey } from '../utils/iconRegistry'

/** 资源字段形状：要么是裸值，要么是 { value } 包装（ResourceField 的最小结构）。 */
export type MaybeField<T> = T | { value: T }

/** 可收藏叶子资源的展示所需最小字段表面（避免复制完整领域模型造成漂移）。 */
export interface HomeFavoriteResource {
  id?: MaybeField<string>
  resourceType?: MaybeField<string>
  name?: MaybeField<string>
  resourcePath?: MaybeField<string>
  coverPath?: MaybeField<string>
  cover?: MaybeField<string>
  thumbnail?: MaybeField<string>
  coverImage?: MaybeField<string>
  image?: MaybeField<string>
  favicon?: MaybeField<string>
  icon?: MaybeField<string>
  isFavorite?: MaybeField<boolean>
}

/** 首页收藏普通卡展示条目（HomeFavoriteGrid 从 useFavorites 真实水合推导）。 */
export interface HomeFavoriteEntry {
  /** 稳定选择身份键（pageId::canonicalType::resourceId） */
  readonly key: string
  readonly resourceId: string
  readonly canonicalType: string
  readonly pageId: string
  readonly name: string
  readonly cover: string
  readonly format: string
  readonly typeLabelKey: string
  readonly iconKey: IconKey
  /** 真实水合资源实例（仅供 favoriteService.toggleFavorite 使用） */
  readonly resource: HomeFavoriteResource
}
