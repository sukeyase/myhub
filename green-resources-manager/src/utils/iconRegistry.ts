/**
 * 图标注册表（第 21 阶段 Round 2A）
 *
 * - 应用内置 SVG 图标（src/assets/icons/*.svg）的唯一受信解析入口。
 * - SVG 图形只允许来自内置注册表（icon-data.json 编译进包）；未知/遗留值统一回退
 *   `placeholder`，绝不把未知字符串原样渲染到界面。
 * - 兼容输入：`icon:<key>`、规范图标键、页面/资源类型别名、legacy Emoji、中文标签、
 *   null/undefined/空串、未知普通字符串、未知 Emoji、Unicode 组合形式。
 * - 只做显示层图标解析，不参与数据库表名/页面 ID/资源类型映射。
 */
import iconData from '../assets/icons/icon-data.json'

// ---------------------------------------------------------------------------
// 类型定义
// ---------------------------------------------------------------------------

export type IconKey =
  | 'placeholder'
  // 应用与导航
  | 'home' | 'search' | 'favorites' | 'category-center' | 'recent'
  | 'resource-view' | 'database' | 'messages' | 'help' | 'changelog'
  | 'user' | 'settings' | 'import'
  | 'panel-left' | 'panel-right'
  // 10 个资源分类
  | 'game' | 'software' | 'manga' | 'single-image' | 'video' | 'anime'
  | 'novel' | 'website' | 'audio' | 'other'
  // 基础操作
  | 'folder' | 'folder-open' | 'plus' | 'minus' | 'edit' | 'trash' | 'eye'
  | 'close' | 'check' | 'more'
  | 'chevron-up' | 'chevron-down' | 'chevron-left' | 'chevron-right'
  | 'refresh' | 'warning' | 'check-circle' | 'x-circle' | 'spinner'
  | 'play' | 'stop' | 'star-filled' | 'star-outline' | 'heart'
  // Round 2B 新增（页面/组件/配置所需语义图标）
  | 'file' | 'palette' | 'puzzle' | 'paw' | 'tag' | 'unlock' | 'link'
  | 'clipboard' | 'pause' | 'skip-back' | 'skip-forward' | 'shuffle' | 'repeat'
  | 'volume' | 'volume-mute' | 'camera' | 'chart' | 'archive' | 'bookmark'
  // Round 2C 新增（脚本级正式图标配置字段所需语义图标）
  | 'trophy' | 'shopping-cart' | 'coins' | 'apple' | 'gift' | 'window' | 'sun'
  // Round 2C 修复轮新增（桌宠商店物品语义图标）
  | 'medicine' | 'save'

export type IconMode = 'stroke' | 'fill' | 'mixed'

/** 单个 SVG 内部节点（render 函数直接构建 VNode，不使用 v-html） */
export interface IconSvgNode {
  tag: string
  attrs: Record<string, string | number>
  children?: IconSvgNode[]
  /** Built-in category detail only; never forwarded to SVG attributes. */
  standardOnly?: boolean
  paintRole?: 'ink' | 'accent'
}

export interface IconDefinition {
  /** Category optical detail shares these nodes at every size. */
  categoryOptical?: boolean
  /** 可访问名（供 aria-label / 辅助技术） */
  aria: string
  mode: IconMode
  nodes: IconSvgNode[]
}

// ---------------------------------------------------------------------------
// 内置注册表（单一事实来源：src/assets/icons/icon-data.json）
// ---------------------------------------------------------------------------

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key])
    }
    Object.freeze(value)
  }
  return value
}

const RAW_ICONS = (iconData as { icons: Record<string, IconDefinition> }).icons

/** 受信图标注册表：只读，调用方不得修改 */
export const ICON_REGISTRY: Readonly<Record<IconKey, IconDefinition>> = deepFreeze(
  Object.fromEntries(Object.entries(RAW_ICONS)) as Record<IconKey, IconDefinition>,
)

/** 全部注册键（按 JSON 定义顺序） */
export const ICON_KEYS: readonly IconKey[] = Object.freeze(Object.keys(ICON_REGISTRY) as IconKey[])

export const PLACEHOLDER_ICON_KEY: IconKey = 'placeholder'

/** 未知/非法输入的统一回退键 */
export const FALLBACK_ICON_KEY: IconKey = 'placeholder'

// ---------------------------------------------------------------------------
// size 解析（安全数字或预定义尺寸，非法值回退默认）
// ---------------------------------------------------------------------------

export const DEFAULT_ICON_SIZE = 20

export const ICON_SIZE_MAP: Readonly<Record<string, number>> = Object.freeze({
  xs: 14,
  sm: 16,
  md: 18,
  lg: 20,
  xl: 24,
  '2xl': 32,
})

/** Own-property lookup for ordinary registry objects; compatible with ES2020. */
function hasOwnKey(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}

const MIN_ICON_SIZE = 8
const MAX_ICON_SIZE = 64

function clampSize(n: number): number {
  return Math.min(MAX_ICON_SIZE, Math.max(MIN_ICON_SIZE, n))
}

export function resolveIconSize(value: unknown): number {
  if (typeof value === 'number') {
    if (Number.isFinite(value) && value > 0) return clampSize(value)
    return DEFAULT_ICON_SIZE
  }
  if (typeof value === 'string') {
    const s = value.trim()
    if (hasOwnKey(ICON_SIZE_MAP, s)) return ICON_SIZE_MAP[s]
    if (/^\d+(\.\d+)?$/.test(s)) {
      const n = parseFloat(s)
      if (Number.isFinite(n) && n > 0) return clampSize(n)
    }
  }
  return DEFAULT_ICON_SIZE
}

// ---------------------------------------------------------------------------
// 归一化：NFC + 去除变体选择符（U+FE0F / U+FE0E），兼容 Unicode 组合形式
// ---------------------------------------------------------------------------

export function normalizeIconValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  // 仅接受原始 string 与有限 number；其余（数组/对象/Date/函数/Symbol/BigInt 等）
  // 一律回退空串，绝不调用 String()，避免触发调用方自定义 toString/valueOf。
  if (typeof value === 'string') {
    return value.normalize('NFC').replace(/[️︎]/g, '').trim()
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }
  return ''
}

// ---------------------------------------------------------------------------
// legacy Emoji 映射（用码点构造，避免源码出现字面 Emoji）
// ---------------------------------------------------------------------------

function emojiKey(...cps: number[]): string {
  return String.fromCodePoint(...cps)
}

/**
 * [基础码点, 解析结果][]：基础码点不含变体选择符（归一化时已剥离 U+FE0F/U+FE0E）。
 * 覆盖 §18 Emoji 替换清单与本轮接入范围内的旧值。
 * 说明：为避免源码出现字面 Emoji（Round 2A 局部门禁），码点以十六进制书写；
 * 每个条目末尾注释为语义描述（非渲染内容）。
 */
const LEGACY_EMOJI_PAIRS: ReadonlyArray<readonly [readonly number[], IconKey]> = [
  [[0x1F3E0], 'home'], // 主页（房屋）
  [[0x1F50D], 'search'], // 搜索（放大镜）
  [[0x2B50], 'favorites'], // 收藏（实心星）
  [[0x2606], 'star-outline'], // 未收藏（空心星）
  [[0x2605], 'star-filled'], // 已收藏（实心星）
  [[0x1F5C4], 'database'], // 数据库/本地存档
  [[0x1F5C3], 'category-center'], // 分类（抽屉）
  [[0x1F5C2], 'folder'], // 文件夹
  [[0x1F4C1], 'folder'], // 文件夹
  [[0x1F4C2], 'folder-open'], // 展开文件夹
  [[0x1F4DA], 'novel'], // 书/小说（书堆）
  [[0x1F3AE], 'game'], // 游戏（手柄）
  [[0x1F4BE], 'software'], // 软件/保存（软盘）
  [[0x1F5BC], 'manga'], // 图片/漫画（画框）
  [[0x1F3AC], 'video'], // 视频/电影（场记板）
  [[0x1F39E], 'video'], // 视频/影片（胶片）
  [[0x1F3A6], 'video'], // 视频/电影（电影放映）
  [[0x1F4FA], 'anime'], // 番剧/电视（电视）
  [[0x1F4D6], 'novel'], // 小说/阅读（翻开书）
  [[0x1F310], 'website'], // 网站（地球）
  [[0x1F3B5], 'audio'], // 音频（音符）
  [[0x1F50A], 'audio'], // 音频/音量（高音量）
  [[0x1F4E6], 'other'], // 其它/包（包裹）
  [[0x2699], 'settings'], // 设置（齿轮）
  [[0x1F464], 'user'], // 用户（人像）
  [[0x1F4E2], 'messages'], // 信息中心（喇叭）
  [[0x1F514], 'messages'], // 通知（铃铛）
  [[0x2753], 'help'], // 帮助（问号）
  [[0x1F4CB], 'changelog'], // 更新记录（剪贴板）
  [[0x2764], 'favorites'], // 爱心/收藏
  [[0x2795], 'plus'], // 添加（加号）
  [[0x2796], 'minus'], // 减少（减号）
  [[0x1F4E5], 'import'], // 批量导入（收件箱向下）
  [[0x1F4E4], 'import'], // 导出/导入（发件箱向上）
  [[0x270F], 'edit'], // 编辑（铅笔）
  [[0x270D], 'edit'], // 编辑（手写）
  [[0x1F5D1], 'trash'], // 删除（垃圾桶）
  [[0x1F441], 'eye'], // 查看（眼睛）
  [[0x25B6], 'play'], // 播放（三角）
  [[0x23F9], 'stop'], // 停止（方框）
  [[0x23F3], 'spinner'], // 加载中（沙漏）
  [[0x231B], 'spinner'], // 加载中（时钟）
  [[0x1F504], 'refresh'], // 刷新（旋转箭头）
  [[0x1F501], 'refresh'], // 循环/刷新（循环箭头）
  [[0x2705], 'check-circle'], // 成功（对勾圆）
  [[0x274C], 'x-circle'], // 失败（叉圆）
  [[0x26A0], 'warning'], // 警告（感叹三角）
  [[0x2715], 'close'], // 关闭（乘号）
  [[0x2716], 'close'], // 关闭（粗乘号）
  [[0x2717], 'close'], // 关闭（叉号）
  [[0x2713], 'check'], // 勾选（对勾）
  [[0x2714], 'check'], // 勾选（粗对勾）
  [[0x2191], 'chevron-up'], // 向上箭头
  [[0x25B2], 'chevron-up'], // 向上三角
  [[0x2193], 'chevron-down'], // 向下箭头
  [[0x25BC], 'chevron-down'], // 向下三角
  [[0x2190], 'chevron-left'], // 向左箭头
  [[0x25C0], 'chevron-left'], // 向左三角
  [[0x2192], 'chevron-right'], // 向右箭头
  // ---- Round 2B 新增映射 ----
  [[0x1F4C4], 'file'], // 文件（纸张）
  [[0x1F3A8], 'palette'], // 调色板（个性化）
  [[0x1F9E9], 'puzzle'], // 拼图（插件）
  [[0x1F43E], 'paw'], // 爪印（桌宠）
  [[0x1F3F7], 'tag'], // 标签
  [[0x1F513], 'unlock'], // 解锁
  [[0x1F517], 'link'], // 链接
  [[0x1F4CB], 'clipboard'], // 剪贴板/列表
  [[0x23F8], 'pause'], // 暂停
  [[0x23EE], 'skip-back'], // 上一首
  [[0x23ED], 'skip-forward'], // 下一首
  [[0x1F500], 'shuffle'], // 随机播放
  [[0x1F501], 'repeat'], // 循环播放
  [[0x1F502], 'repeat'], // 单曲循环
  [[0x1F50A], 'volume'], // 音量
  [[0x1F507], 'volume-mute'], // 静音
  [[0x1F4F8], 'camera'], // 截图
  [[0x1F4CA], 'chart'], // 统计图表
  [[0x1F5DC], 'archive'], // 压缩归档
  [[0x1F516], 'bookmark'], // 书签
  // ---- Round 2C 新增映射（脚本级正式图标配置字段） ----
  [[0x1F3C6], 'trophy'], // 成就/奖杯
  [[0x1F6D2], 'shopping-cart'], // 商店（购物车）
  [[0x1F4B0], 'coins'], // 金币/收益
  [[0x1F34E], 'apple'], // 食物/苹果
  [[0x1F381], 'gift'], // 礼物
  [[0x1F48A], 'medicine'], // 药品/药丸
  [[0x1FA9F], 'window'], // 窗口/新窗口
  [[0x2600], 'sun'], // 亮度/日间（太阳）
]

/** 归一化后的 legacy Emoji 到图标键的查找表 */
const LEGACY_EMOJI_MAP: Readonly<Record<string, IconKey>> = Object.freeze(
  Object.fromEntries(LEGACY_EMOJI_PAIRS.map(([cps, key]) => [emojiKey(...cps), key])),
)

// ---------------------------------------------------------------------------
// 资源类型 / 页面 ID 别名（映射到规范分类键）
// ---------------------------------------------------------------------------

const RESOURCE_ALIASES: Readonly<Record<string, IconKey>> = Object.freeze({
  games: 'game',
  game: 'game',
  gaming: 'game',
  images: 'manga',
  image: 'manga',
  comic: 'manga',
  comics: 'manga',
  singleimage: 'single-image',
  'single-image': 'single-image',
  picture: 'single-image',
  photo: 'single-image',
  soft: 'software',
  software: 'software',
  app: 'software',
  apps: 'software',
  movie: 'video',
  movies: 'video',
  video: 'video',
  videos: 'video',
  film: 'video',
  films: 'video',
  animation: 'anime',
  anime: 'anime',
  'anime-series': 'anime',
  tv: 'anime',
  series: 'anime',
  novel: 'novel',
  novels: 'novel',
  book: 'novel',
  books: 'novel',
  web: 'website',
  website: 'website',
  websites: 'website',
  url: 'website',
  audio: 'audio',
  music: 'audio',
  sound: 'audio',
  voice: 'audio',
  other: 'other',
  others: 'other',
  misc: 'other',
  miscellaneous: 'other',
})

// ---------------------------------------------------------------------------
// 中文标签别名（本轮接入范围内的旧值）
// ---------------------------------------------------------------------------

const TEXT_ALIASES: Readonly<Record<string, IconKey>> = Object.freeze({
  主页: 'home',
  首页: 'home',
  主界面: 'home',
  搜索: 'search',
  查找: 'search',
  收藏: 'favorites',
  收藏中心: 'favorites',
  收藏夹: 'favorites',
  分类: 'category-center',
  分类中心: 'category-center',
  文件夹: 'folder',
  目录: 'folder',
  最近: 'recent',
  最近使用: 'recent',
  最近浏览: 'recent',
  资源视图: 'resource-view',
  数据库: 'database',
  本地存档: 'database',
  存档: 'database',
  消息: 'messages',
  信息中心: 'messages',
  通知: 'messages',
  帮助: 'help',
  更新记录: 'changelog',
  版本记录: 'changelog',
  版本历史: 'changelog',
  用户: 'user',
  设置: 'settings',
  偏好: 'settings',
  批量导入: 'import',
  导入: 'import',
  游戏: 'game',
  游戏库: 'game',
  软件: 'software',
  应用: 'software',
  漫画: 'manga',
  图片: 'manga',
  图库: 'manga',
  单图: 'single-image',
  单张图片: 'single-image',
  视频: 'video',
  电影: 'video',
  影片: 'video',
  番剧: 'anime',
  动画: 'anime',
  剧集: 'anime',
  小说: 'novel',
  书籍: 'novel',
  书: 'novel',
  网站: 'website',
  网页: 'website',
  音频: 'audio',
  声音: 'audio',
  音乐: 'audio',
  其它: 'other',
  其他: 'other',
  添加: 'plus',
  新增: 'plus',
  增加: 'plus',
  编辑: 'edit',
  修改: 'edit',
  删除: 'trash',
  移除: 'trash',
  查看: 'eye',
  详情: 'eye',
  预览: 'eye',
  关闭: 'close',
  取消: 'close',
  退出: 'close',
  勾选: 'check',
  选中: 'check',
  确认: 'check',
  刷新: 'refresh',
  重新加载: 'refresh',
  警告: 'warning',
  提示: 'warning',
  成功: 'check-circle',
  完成: 'check-circle',
  失败: 'x-circle',
  错误: 'x-circle',
  播放: 'play',
  开始: 'play',
  停止: 'stop',
  结束: 'stop',
  上移: 'chevron-up',
  向上: 'chevron-up',
  下移: 'chevron-down',
  向下: 'chevron-down',
  左移: 'chevron-left',
  向左: 'chevron-left',
  右移: 'chevron-right',
  向右: 'chevron-right',
  加载中: 'spinner',
  加载: 'spinner',
  展开: 'folder-open',
  文件: 'file',
  文档: 'file',
  个性化: 'palette',
  外观: 'palette',
  页面管理: 'puzzle',
  插件: 'puzzle',
  桌宠: 'paw',
  宠物: 'paw',
  标签: 'tag',
  解除: 'unlock',
  解锁: 'unlock',
  链接: 'link',
  网址: 'link',
  剪贴板: 'clipboard',
  列表: 'clipboard',
  暂停: 'pause',
  上一首: 'skip-back',
  上一曲: 'skip-back',
  下一首: 'skip-forward',
  下一曲: 'skip-forward',
  随机: 'shuffle',
  循环: 'repeat',
  单曲循环: 'repeat',
  音量: 'volume',
  静音: 'volume-mute',
  截图: 'camera',
  统计: 'chart',
  图表: 'chart',
  压缩: 'archive',
  归档: 'archive',
  书签: 'bookmark',
  成就: 'trophy',
  奖杯: 'trophy',
  商店: 'shopping-cart',
  购物车: 'shopping-cart',
  金币: 'coins',
  收益: 'coins',
  食物: 'apple',
  苹果: 'apple',
  礼物: 'gift',
  药品: 'medicine',
  药丸: 'medicine',
  安眠药: 'medicine',
  新窗口: 'window',
  窗口: 'window',
  亮度: 'sun',
  日间: 'sun',
  太阳: 'sun',
})

// ---------------------------------------------------------------------------
// 渲染开关（Round 2A：轻量图标渲染开关，默认启用；关闭时回退 placeholder，绝不回退 Emoji）
// ---------------------------------------------------------------------------

let iconRenderingEnabled = true

/** 关闭时 AppIcon 一律渲染 placeholder（非 Emoji 安全回退），用于紧急一键恢复旧行为 */
export function setIconRenderingEnabled(enabled: boolean): void {
  iconRenderingEnabled = !!enabled
}

export function isIconRenderingEnabled(): boolean {
  return iconRenderingEnabled
}

// ---------------------------------------------------------------------------
// 解析入口
// ---------------------------------------------------------------------------

/**
 * 将任意配置图标值解析为受信图标键。
 * 未知值（含未知 Emoji、未知普通字符串、空值）统一返回 `placeholder`，
 * 绝不输出原字符串；任何情况都不会修改调用方配置或污染注册表。
 */
export function resolveIconKey(value: unknown): IconKey {
  let s = normalizeIconValue(value)
  if (!s) return FALLBACK_ICON_KEY
  // icon:<key> 前缀
  if (s.startsWith('icon:')) {
    s = s.slice('icon:'.length).trim()
    if (!s) return FALLBACK_ICON_KEY
  }
  // 规范图标键（直接命中）
  if (hasOwnKey(ICON_REGISTRY, s)) return s as IconKey
  const lower = s.toLowerCase()
  if (hasOwnKey(ICON_REGISTRY, lower)) return lower as IconKey
  // legacy Emoji（含变体选择符的输入已在 normalize 中剥离）
  if (hasOwnKey(LEGACY_EMOJI_MAP, lower)) return LEGACY_EMOJI_MAP[lower]
  // 资源类型 / 页面 ID 别名
  const alias = hasOwnKey(RESOURCE_ALIASES, lower) ? RESOURCE_ALIASES[lower] : undefined
  if (alias) return alias
  // 中文标签别名
  const text = hasOwnKey(TEXT_ALIASES, lower) ? TEXT_ALIASES[lower] : undefined
  if (text) return text
  return FALLBACK_ICON_KEY
}

/** 该值是否直接命中共一个规范图标键（`icon:<key>` / 大小写不敏感） */
export function isIconKey(value: unknown): boolean {
  if (typeof value !== 'string') return false
  let s = normalizeIconValue(value)
  if (!s) return false
  if (s.startsWith('icon:')) {
    s = s.slice('icon:'.length).trim()
    if (!s) return false
  }
  return hasOwnKey(ICON_REGISTRY, s) || hasOwnKey(ICON_REGISTRY, s.toLowerCase())
}

/** 只读图标定义查询；未知键回退 placeholder 定义 */
export function getIconDefinition(key: IconKey | string): IconDefinition {
  const resolved = resolveIconKey(key)
  return hasOwnKey(ICON_REGISTRY, resolved)
    ? ICON_REGISTRY[resolved]
    : ICON_REGISTRY[PLACEHOLDER_ICON_KEY]
}

/** 注册表可迭代顺序（供测试/调试） */
export function listIconKeys(): IconKey[] {
  return [...ICON_KEYS]
}

/** Category geometry stays in the existing immutable registry, not a second path table. */
export function isCategoryIcon(key: IconKey | string): boolean {
  return getIconDefinition(key).categoryOptical === true
}

/** Keep 22px detail icons compact; do not snap them to the 24px logical asset grid. */
export function categoryIconVariant(size: unknown): 'compact' | 'standard' {
  return resolveIconSize(size) < 24 ? 'compact' : 'standard'
}

export function getCategoryIconNodes(key: IconKey | string, size: unknown, themed = false): IconSvgNode[] {
  const definition = getIconDefinition(key)
  if (!definition.categoryOptical) return definition.nodes
  const compact = categoryIconVariant(size) === 'compact'
  const select = (nodes: IconSvgNode[]): IconSvgNode[] => nodes
    .filter((node) => !compact || !node.standardOnly)
    .map((node) => ({
      tag: node.tag,
      attrs: {
        ...node.attrs,
        ...(node.paintRole ? { fill: !compact && themed && node.paintRole === 'accent'
          ? 'var(--color-accent, currentColor)' : 'currentColor' } : {}),
      },
      ...(node.children ? { children: select(node.children) } : {}),
    }))
  return select(definition.nodes)
}
