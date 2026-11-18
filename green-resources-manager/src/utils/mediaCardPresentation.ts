import { ResourceField } from '../configs/resources/base/ResourceField'
import { BaseResources, type ResourceDisplayTexts } from '../configs/resources/base/ResourcesDataBase'
import {
  formatDateTime,
  formatDuration as formatSeconds,
  formatLastPlayed,
  formatPlayTime,
  formatVideoDuration,
} from './formatters'

export { formatLastPlayed, formatPlayTime }

export type MediaCardItem = object
export type CardText = string | readonly unknown[] | null
export type CardRenderer = (value: unknown, item: MediaCardItem) => unknown

export interface CardValueConfig {
  field: string
  formatter?: string
  render?: CardRenderer
}

export interface CardStatConfig extends CardValueConfig {
  type?: string
  label?: string
  hideWhenEmpty?: boolean
  showRunningStatus?: boolean
}

export interface CardSpecialItemConfig extends CardValueConfig {
  label?: string
  isArray?: boolean
  maxArrayItems?: number
  arrayJoin?: string
}

export interface CardDisplayConfig {
  title?: string
  subtitle?: string
  extra?: string
  tags?: string
  maxTags?: number
  showExeIcon?: boolean
  badge?: CardValueConfig | null
  progress?: { field: string; textField?: string; unit?: string } | null
  stats?: readonly CardStatConfig[]
  specialItems?: readonly CardSpecialItemConfig[]
}

export interface CardStat extends CardStatConfig {
  rawValue: unknown
  value: unknown
  isRunning: boolean
}

export interface CardSpecialItem extends CardSpecialItemConfig {
  rawValue: unknown
  value: string
}

export interface CardRatingStar {
  value: number
  filled: boolean
}

/** Runtime state is supplied by the component that owns the relevant session. */
export interface MediaCardPresentationOptions {
  titleOverride?: string | null
  playTimeOverride?: number
  isRunning?: boolean
  fileExists?: unknown
  resourceType?: string
  now?: number
}

export interface MediaCardPresentation {
  config: CardDisplayConfig | null
  displayTexts: ResourceDisplayTexts
  resourceType: string
  title: string
  subtitle: CardText
  extra: CardText
  description: CardText
  tags: readonly unknown[]
  maxTags: number
  progressValue: number
  progressText: string | null
  stats: CardStat[]
  badge: unknown
  specialItems: CardSpecialItem[]
  rating: number
  ratingBorderClass: string
  ratingStars: CardRatingStar[]
  isFileMissing: boolean
  isArchive: boolean
  showExeIcon: boolean
}

/** A literal record containing a `value` member is still ordinary resource data. */
export function unwrapField<T>(value: T | ResourceField<T>): T | undefined {
  let current: unknown = value
  const visited = new Set<ResourceField<unknown>>()
  while (current instanceof ResourceField) {
    if (visited.has(current)) break
    visited.add(current)
    current = current.value
  }
  return current as T | undefined
}

/** Resolve model fields, dotted object paths, and numeric array positions. */
export function readField(item: unknown, path: string | readonly (string | number)[]): unknown {
  const keys = typeof path === 'string' ? path.split('.') : path
  if (keys.length === 0 || keys.some(key => key === '')) return undefined
  let current = unwrapField(item)
  for (const key of keys) {
    if (current == null) return undefined
    current = unwrapField((current as Record<string | number, unknown>)[key])
  }
  return current
}

type ResourceConstructor = object & {
  getCardDisplayConfig?: () => CardDisplayConfig | null | undefined
  cardDisplayConfig?: CardDisplayConfig | null
  getDisplayTexts?: () => ResourceDisplayTexts | null | undefined
}

function resourceConstructor(item: unknown): ResourceConstructor | null {
  if (item == null) return null
  const constructor = (item as { constructor?: unknown }).constructor
  return constructor !== null && (typeof constructor === 'function' || typeof constructor === 'object')
    ? constructor as ResourceConstructor
    : null
}

/** A runtime getter can select a config; null falls back through static ancestry. */
export function resolveCardConfig(item: unknown): CardDisplayConfig | null {
  const constructor = resourceConstructor(item)
  if (!constructor) return null
  if (typeof constructor.getCardDisplayConfig === 'function') {
    const config = constructor.getCardDisplayConfig.call(constructor)
    if (config != null) return config
  }
  let current: ResourceConstructor | null = constructor
  while (current && current !== Function.prototype && current !== Object.prototype) {
    if (Object.prototype.hasOwnProperty.call(current, 'cardDisplayConfig')) {
      const config = current.cardDisplayConfig
      if (config != null) return config
    }
    current = Object.getPrototypeOf(current) as ResourceConstructor | null
  }
  return null
}

export function resolveDisplayTexts(item: unknown): ResourceDisplayTexts {
  const constructor = resourceConstructor(item)
  if (typeof constructor?.getDisplayTexts === 'function') {
    const texts = constructor.getDisplayTexts.call(constructor)
    if (texts != null) return texts
  }
  return BaseResources.getDisplayTexts()
}

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || value === ''
}

function cardText(value: unknown): CardText {
  if (isEmpty(value)) return null
  if (Array.isArray(value)) return value.length ? value : null
  return String(value)
}

function localMinuteDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function relativeAccess(
  value: unknown,
  texts: ResourceDisplayTexts,
  appendAction: boolean,
  now = Date.now(),
): string {
  if (!value) return texts.neverAccessed
  const date = new Date(value as string)
  const minutes = Math.floor(Math.abs(now - date.getTime()) / 60_000)
  const action = appendAction ? texts.accessAction : ''
  if (minutes < 1) return (appendAction ? '刚刚' : texts.justAccessed) + action
  if (minutes < 60) return `${minutes}分钟前${action}`
  if (minutes < 1440) return `${Math.floor(minutes / 60)}小时前${action}`
  const days = Math.floor(minutes / 1440)
  if (days === 1) return (appendAction ? '昨天' : texts.yesterdayAccessed) + action
  if (days < 7) return `${days}天前${action}`
  if (days < 30) return `${Math.floor(days / 7)}周前${action}`
  return localMinuteDate(date)
}

export function formatReadTime(value: unknown): string {
  return value ? formatPlayTime(value as number) : '未阅读'
}

export function formatViewCount(value: unknown): string {
  return value ? `已浏览 ${String(value)} 次` : '未浏览'
}

export function formatLastRead(value: unknown, texts = BaseResources.getDisplayTexts(), now?: number): string {
  return relativeAccess(value, texts, false, now)
}

export function formatLastViewed(value: unknown, texts = BaseResources.getDisplayTexts(), now?: number): string {
  return relativeAccess(value, texts, true, now)
}

export function formatLastWatched(value: unknown, texts = BaseResources.getDisplayTexts(), now?: number): string {
  return relativeAccess(value, texts, true, now)
}

export function formatAddedDate(value: unknown, now = Date.now()): string {
  if (!value) return ''
  const days = Math.ceil(Math.abs(now - new Date(value as string).getTime()) / 86_400_000)
  if (days === 0) return '今天'
  if (days === 1) return '昨天'
  if (days < 7) return `${days}天前`
  if (days < 30) return `${Math.ceil(days / 7)}周前`
  if (days < 365) return `${Math.ceil(days / 30)}个月前`
  return `${Math.ceil(days / 365)}年前`
}

export function formatWordCount(value: unknown): string {
  if (!value) return '未知字数'
  const count = Number(value)
  if (count < 1000) return `${count} 字`
  if (count < 10_000) return `${(count / 1000).toFixed(1)} 千字`
  if (count < 100_000) return `${(count / 10_000).toFixed(1)} 万字`
  return `${(count / 10_000).toFixed(0)} 万字`
}

export function formatFolderSize(value: unknown): string {
  if (!value) return '未知大小'
  const bytes = Number(value)
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.max(0, Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1))
  const size = bytes / 1024 ** index
  return `${Number.isInteger(size) ? size : size.toFixed(1)} ${units[index]}`
}

/** Video stores minutes; audio stores seconds. */
export function formatDuration(value: unknown): string {
  return formatVideoDuration(value as number | null | undefined)
}

export function formatAudioDuration(value: unknown): string {
  return formatSeconds(value as number | null | undefined)
}

function formatLastPlayedAt(value: unknown, texts: ResourceDisplayTexts, now?: number): string {
  if (now === undefined) return formatLastPlayed(value as string | null | undefined, texts)
  if (!value) return texts.neverAccessed
  const date = new Date(value as string)
  if (Number.isNaN(date.getTime())) return '未知'
  const minutes = Math.floor(Math.abs(now - date.getTime()) / 60_000)
  if (minutes < 1) return texts.justAccessed
  if (minutes < 60) return `${minutes}分钟前`
  if (minutes < 1440) return `${Math.floor(minutes / 60)}小时前`
  const days = Math.floor(minutes / 1440)
  if (days === 1) return texts.yesterdayAccessed
  if (days < 7) return `${days}天前`
  if (days < 30) return `${Math.floor(days / 7)}周前`
  return formatDateTime(date)
}

/** Unknown names retain the raw string, including intentionally unsupported names. */
export function formatCardValue(
  formatter: string | undefined,
  value: unknown,
  texts = BaseResources.getDisplayTexts(),
  now?: number,
): string {
  switch (formatter) {
    case 'formatPlayTime': return formatPlayTime(value as number | null | undefined)
    case 'formatLastPlayed': return formatLastPlayedAt(value, texts, now)
    case 'formatReadTime': return formatReadTime(value)
    case 'formatViewCount': return formatViewCount(value)
    case 'formatLastRead': return formatLastRead(value, texts, now)
    case 'formatLastViewed': return formatLastViewed(value, texts, now)
    case 'formatLastWatched': return formatLastWatched(value, texts, now)
    case 'formatAddedDate': return formatAddedDate(value, now)
    case 'formatWordCount': return formatWordCount(value)
    case 'formatFolderSize': return formatFolderSize(value)
    case 'formatDuration': return formatDuration(value)
    case 'formatAudioDuration': return formatAudioDuration(value)
    default: return value == null ? '' : String(value)
  }
}

const CARD_FORMATTERS = new Set([
  'formatPlayTime', 'formatLastPlayed', 'formatReadTime', 'formatViewCount', 'formatLastRead',
  'formatLastViewed', 'formatLastWatched', 'formatAddedDate', 'formatWordCount', 'formatFolderSize',
  'formatDuration', 'formatAudioDuration',
])

function cardResourceType(item: unknown, fallback?: string): string {
  return String(readField(item, 'resourceType') || fallback || '')
}

const LOCAL_RESOURCE_TYPES = new Set(['game', 'audio', 'image', 'singleimage', 'novel', 'video', 'folder', 'anime'])

export function isCardFileMissing(item: unknown, fileExists?: unknown, resourceType?: string): boolean {
  if (!LOCAL_RESOURCE_TYPES.has(resourceType || cardResourceType(item))) return false
  const itemFileExists = readField(item, 'fileExists')
  return (itemFileExists === undefined ? fileExists : itemFileExists) === false
}

export function isArchiveResource(item: unknown, resourceType?: string): boolean {
  const type = resourceType || cardResourceType(item)
  if (type !== 'game' && type !== 'image') return false
  if (readField(item, 'isArchive')) return true
  const path = readField(item, type === 'game' ? 'resourcePath' : 'folderPath')
  return typeof path === 'string' && /\.(?:zip|rar|7z|tar|gz|bz2|xz)$/i.test(path)
}

export function isExeIconEligible(item: unknown, config = resolveCardConfig(item)): boolean {
  const path = readField(item, 'resourcePath')
  return Boolean(config?.showExeIcon && typeof path === 'string' && /\.exe$/i.test(path))
}

export function projectMediaCard(
  item: MediaCardItem,
  options: MediaCardPresentationOptions = {},
): MediaCardPresentation {
  const config = resolveCardConfig(item)
  const displayTexts = resolveDisplayTexts(item)
  const resourceType = cardResourceType(item, options.resourceType)
  const title = options.titleOverride ?? String(readField(item, config?.title || 'name') ?? '')
  const subtitle = config?.subtitle ? cardText(readField(item, config.subtitle)) : null
  const extra = config?.extra ? cardText(readField(item, config.extra)) : null
  const description = config?.subtitle === 'description' || config?.extra === 'description'
    ? null
    : cardText(readField(item, 'description'))
  const tagValues = readField(item, config?.tags || 'tags')
  const progressValue = config?.progress ? Number(readField(item, config.progress.field) ?? 0) : 0
  const progressLabel = config?.progress?.textField ? readField(item, config.progress.textField) : undefined
  const progressText = config?.progress?.textField
    ? progressLabel ? String(progressLabel) : `${progressValue}${config.progress.unit || '%'}`
    : null

  const stats: CardStat[] = []
  for (const stat of config?.stats || []) {
    let rawValue = readField(item, stat.field)
    if (stat.field === 'playTime' && (resourceType === 'game' || resourceType === 'software') && options.playTimeOverride !== undefined) {
      rawValue = options.playTimeOverride
    }
    const isRunning = Boolean(options.isRunning && stat.showRunningStatus)
    if (stat.hideWhenEmpty && isEmpty(rawValue) && !isRunning) continue
    const value = stat.render
      ? stat.render(rawValue, item)
      : stat.formatter && CARD_FORMATTERS.has(stat.formatter)
        ? formatCardValue(stat.formatter, rawValue, displayTexts, options.now)
        : String(rawValue || '')
    if (!isEmpty(value) || isRunning) stats.push({ ...stat, rawValue, value, isRunning })
  }

  let badge: unknown = ''
  if (config?.badge) {
    const badgeConfig = config.badge
    const value = readField(item, badgeConfig.field)
    badge = badgeConfig.render
      ? badgeConfig.render(value, item)
      : badgeConfig.formatter ? formatCardValue(badgeConfig.formatter, value, displayTexts, options.now) : value == null ? '' : String(value)
  }

  const specialItems: CardSpecialItem[] = []
  for (const special of config?.specialItems || []) {
    const rawValue = readField(item, special.field)
    let value: string
    if (special.isArray) {
      if (!Array.isArray(rawValue) || rawValue.length === 0) continue
      const maximum = special.maxArrayItems || 2
      value = rawValue.slice(0, maximum).join(special.arrayJoin || ', ')
      if (rawValue.length > maximum) value += `等${rawValue.length}人`
    } else {
      if (!rawValue) continue
      value = String(rawValue || '')
    }
    specialItems.push({ ...special, rawValue, value })
  }

  const rating = Number(readField(item, 'rating') ?? 0)
  return {
    config,
    displayTexts,
    resourceType,
    title,
    subtitle,
    extra,
    description,
    tags: Array.isArray(tagValues) ? tagValues : [],
    maxTags: config?.maxTags || 3,
    progressValue,
    progressText,
    stats,
    badge,
    specialItems,
    rating,
    ratingBorderClass: rating >= 1 && rating <= 5 ? `rating-border-${rating}` : '',
    ratingStars: Array.from({ length: 5 }, (_, index) => ({ value: index + 1, filled: index + 1 <= rating })),
    isFileMissing: isCardFileMissing(item, options.fileExists, options.resourceType),
    isArchive: isArchiveResource(item, options.resourceType),
    showExeIcon: isExeIconEligible(item, config),
  }
}
