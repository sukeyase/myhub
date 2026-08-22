/**
 * 首页资源类型胶囊单一映射事实来源（第23阶段 23A-03，PLAN-041-v2 §8）。
 *
 * 规则：
 * - 本文件是首页类型导航的**唯一事实来源**。HomeView.vue / HomeTypeChips.vue 等首页文件
 *   只消费本模型，不得再次硬编码规范身份字符串（games / videoFolder / audioFolder 等）；
 *   该约束由 src/tests/round23-home-type-chips.spec.ts 的源码门禁持续验证。
 * - resourceTypes 每一项必须是 searchQueryRoute.ts 的规范身份白名单
 *   （games/software/manga/singleImage/video/videoFolder/novel/website/audio/audioFolder/other，
 *   与 mediaResourceIdentity.ts / resource-identity.js 的 11 项一致）。
 * - "更多"(overflow) 只是界面溢出控制：kind='overflow'、resourceTypes 为空、
 *   localFilterAllowed=false、searchRouteAllowed=false；不得成为过滤值、不得写入 URL。
 * - "混合包"(mixedPackage) 只表示真实资源组/资源包：kind='mediaGroup'、resourceTypes 为空、
 *   searchRouteAllowed=false；点击后只成为首页局部聚焦状态（供后续资源包区域使用），
 *   不伪造 resourceType、不写入搜索 query。
 * - 类型一致性由 round23-home-type-chips.spec.ts 的 buildSearchLocation 往返校验门禁持续验证。
 */
import type { IconKey } from '../utils/iconRegistry'

/** 胶囊语义类别：all=全部；resourceTypes=真实规范身份组合；mediaGroup=资源组/资源包；overflow=纯界面溢出控制 */
export type HomeTypeChipKind = 'all' | 'resourceTypes' | 'mediaGroup' | 'overflow'

export interface HomeTypeChip {
  /** 稳定内部 ID（不作为展示文案，不写入任何 query） */
  readonly id: string
  /** i18n 键（四语言 home.json 齐备且键树一致） */
  readonly labelKey: string
  /** 受信图标注册表键（必须属于现有 IconKey；禁止 Emoji/未注册键） */
  readonly iconKey: IconKey
  /** 真实规范身份数组（每项属于 searchQueryRoute 的 11 项白名单） */
  readonly resourceTypes: readonly string[]
  /** 语义类别 */
  readonly kind: HomeTypeChipKind
  /** 是否只出现在窄窗溢出菜单中 */
  readonly overflowOnly: boolean
  /** 是否允许参与首页局部过滤 */
  readonly localFilterAllowed: boolean
  /** 是否允许写入搜索路由的 resourceTypes */
  readonly searchRouteAllowed: boolean
}

export const HOME_TYPE_ALL_ID = 'all'
export const HOME_TYPE_OVERFLOW_ID = 'overflow'
export const HOME_TYPE_MIXED_PACKAGE_ID = 'mixedPackage'

/** 只读模型构造器：冻结整项与 resourceTypes 数组，防止任何调用方修改。 */
function defineChip(chip: HomeTypeChip): HomeTypeChip {
  return Object.freeze({ ...chip, resourceTypes: Object.freeze([...chip.resourceTypes]) })
}

/** 首页类型胶囊映射（顺序即展示顺序；含 all 起点与 overflow 溢出控制） */
export const HOME_TYPE_CHIPS: readonly HomeTypeChip[] = Object.freeze([
  defineChip({
    id: HOME_TYPE_ALL_ID,
    labelKey: 'home.typeAll',
    iconKey: 'resource-view',
    resourceTypes: [],
    kind: 'all',
    overflowOnly: false,
    localFilterAllowed: true,
    searchRouteAllowed: true,
  }),
  defineChip({
    id: 'games',
    labelKey: 'home.typeGames',
    iconKey: 'game',
    resourceTypes: ['games'],
    kind: 'resourceTypes',
    overflowOnly: false,
    localFilterAllowed: true,
    searchRouteAllowed: true,
  }),
  defineChip({
    id: 'video',
    labelKey: 'home.typeVideo',
    iconKey: 'video',
    resourceTypes: ['video', 'videoFolder'],
    kind: 'resourceTypes',
    overflowOnly: false,
    localFilterAllowed: true,
    searchRouteAllowed: true,
  }),
  defineChip({
    id: 'manga',
    labelKey: 'home.typeManga',
    iconKey: 'manga',
    resourceTypes: ['manga'],
    kind: 'resourceTypes',
    overflowOnly: false,
    localFilterAllowed: true,
    searchRouteAllowed: true,
  }),
  defineChip({
    id: 'novel',
    labelKey: 'home.typeNovel',
    iconKey: 'novel',
    resourceTypes: ['novel'],
    kind: 'resourceTypes',
    overflowOnly: false,
    localFilterAllowed: true,
    searchRouteAllowed: true,
  }),
  defineChip({
    id: 'singleImage',
    labelKey: 'home.typeSingleImage',
    iconKey: 'single-image',
    resourceTypes: ['singleImage'],
    kind: 'resourceTypes',
    overflowOnly: false,
    localFilterAllowed: true,
    searchRouteAllowed: true,
  }),
  defineChip({
    id: 'software',
    labelKey: 'home.typeSoftware',
    iconKey: 'software',
    resourceTypes: ['software'],
    kind: 'resourceTypes',
    overflowOnly: true,
    localFilterAllowed: true,
    searchRouteAllowed: true,
  }),
  defineChip({
    id: 'audio',
    labelKey: 'home.typeAudio',
    iconKey: 'audio',
    resourceTypes: ['audio', 'audioFolder'],
    kind: 'resourceTypes',
    overflowOnly: true,
    localFilterAllowed: true,
    searchRouteAllowed: true,
  }),
  defineChip({
    id: 'website',
    labelKey: 'home.typeWebsite',
    iconKey: 'website',
    resourceTypes: ['website'],
    kind: 'resourceTypes',
    overflowOnly: true,
    localFilterAllowed: true,
    searchRouteAllowed: true,
  }),
  defineChip({
    id: 'other',
    labelKey: 'home.typeOther',
    iconKey: 'other',
    resourceTypes: ['other'],
    kind: 'resourceTypes',
    overflowOnly: true,
    localFilterAllowed: true,
    searchRouteAllowed: true,
  }),
  defineChip({
    id: HOME_TYPE_MIXED_PACKAGE_ID,
    labelKey: 'home.typeMixedPackage',
    iconKey: 'folder-open',
    resourceTypes: [],
    kind: 'mediaGroup',
    overflowOnly: false,
    localFilterAllowed: true,
    searchRouteAllowed: false,
  }),
  defineChip({
    id: HOME_TYPE_OVERFLOW_ID,
    labelKey: 'home.typeMore',
    iconKey: 'chevron-down',
    resourceTypes: [],
    kind: 'overflow',
    overflowOnly: false,
    localFilterAllowed: false,
    searchRouteAllowed: false,
  }),
])

/** 按 id 查找胶囊；未找到返回 null（调用方必须处理，禁止伪造接口）。 */
export function findHomeTypeChip(id: string): HomeTypeChip | null {
  return HOME_TYPE_CHIPS.find((chip) => chip.id === id) ?? null
}
