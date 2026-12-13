/**
 * 第23阶段 23A-03｜首页资源类型导航映射与溢出菜单 — 定向测试
 *
 * 覆盖（对应任务目标 1～18）：
 *   1. 映射表字段、顺序与布尔位完全符合本任务定义；
 *   2. 每个 resourceTypes 项都属于真实规范身份集合（11 项，无虚构类型）；
 *   3. 每个胶囊的每个 type 单独经 buildSearchLocation 往返包含该项；
 *   4. all 不写 resourceTypes（不向 URL 写空数组）；
 *   5. overflow：resourceTypes 为空、localFilterAllowed=false、searchRouteAllowed=false、
 *      不能成为过滤状态、不能进入搜索 query；
 *   6. mixedPackage：resourceTypes 为空、kind=mediaGroup、searchRouteAllowed=false、
 *      不能进入搜索 query；
 *   7. 默认选中 all；
 *   8. 点击普通类型后更新首页局部选择；
 *   9. 清除过滤恢复 all；
 *   10. 打开/关闭更多菜单不改变当前选择；
 *   11. overflowOnly 项在窄窗策略下可访问，且主胶囊行不换行；
 *   12. 1672px 与 900px 对应的响应式行为（结构一致：overflowOnly 恒在菜单、主行单行）；
 *   12b. ACCEPT-049 修复：菜单与更多控制区不是横向滚动容器后代（DOM 结构门禁）、
 *       滚动区只包裹主类型胶囊、更多控制区与滚动区为兄弟关系（CSS 门禁：
 *       滚动区 overflow-x:auto + nowrap，导航与更多控制区不声明裁切纵向浮层的溢出属性，
 *       菜单 z-index 足以覆盖首页普通内容）；
 *   12c. 菜单逐项真实点击回归：software/audio/website/other 每项点击 emit 正确 selectedId、
 *       菜单关闭、焦点归还触发按钮（不只测首项）；
 *   13. 键盘与 aria 行为（原生 button、aria-haspopup/expanded、role=menu/menuitemradio、
 *       Escape 关闭并归还焦点、外部点击关闭）；
 *   14. 四语言 home.json 新增键树一致且非空；
 *   15. 源码门禁：除 homeTypeChips.ts 外，首页相关文件不得硬编码规范身份字符串；
 *   16. HomeView 仍只有既有页头所有权结构，没有新增 AppPageHeader；
 *   17. 不调用 searchQuery、不修改 SearchView 执行链、不新增 IPC；
 *   18. 既有首页搜索 22 测试与搜索路由测试继续通过（由要求的 vitest 组合执行验证）。
 *
 * 空结果契约：typeEmptyFiltered / typeClearFilter 四语言键齐备；清除过滤动作恢复“全部”，
 * 不得静默回退；本轮不加载最近浏览/收藏/资源包数据层。
 *
 * 全部只访问 mock electronAPI / 内存 i18n / 内存 router，不访问真实 SaveData 或真实 database.db。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  HOME_TYPE_CHIPS,
  HOME_TYPE_ALL_ID,
  HOME_TYPE_OVERFLOW_ID,
  HOME_TYPE_MIXED_PACKAGE_ID,
  findHomeTypeChip,
} from '../config/homeTypeChips'
import type { HomeTypeChipKind } from '../config/homeTypeChips'
import { buildSearchLocation, parseSearchQuery } from '../utils/searchQueryRoute'
import { ICON_KEYS } from '../utils/iconRegistry'
import type { IconKey } from '../utils/iconRegistry'
import HomeTypeChips from '../components/home/HomeTypeChips.vue'
import HomeView from '../pages/HomeView.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import zhCNHome from '../locales/zh-CN/home.json'
import zhTWHome from '../locales/zh-TW/home.json'
import enHome from '../locales/en/home.json'
import jaHome from '../locales/ja/home.json'

const originalLanguage = getCurrentLanguage()

/**
 * 真实规范身份集合：src/utils/searchQueryRoute.ts 的 ALLOWED_RESOURCE_TYPES 实测 11 项
 * （与 mediaResourceIdentity.ts / resource-identity.js 一致；其注释写 10 项属注释偏差，
 * 本门禁按实际 11 项执行）。
 */
const CANONICAL_RESOURCE_TYPES = [
  'games', 'software', 'manga', 'singleImage', 'video', 'videoFolder',
  'novel', 'website', 'audio', 'audioFolder', 'other',
]

const EMOJI_RE =
  /[🌀-🫿☀-➿⌀-⏿⭐⭕❤✂-➰🀀-🀯🂠-🃿🄀-🙏🚀-🛿🤀-🧿🨀-🩯🩰-🫿]/u

/** 本任务定义的期望映射表（顺序即展示顺序）。 */
const EXPECTED_CHIPS: Record<string, {
  labelKey: string
  iconKey: IconKey
  resourceTypes: readonly string[]
  kind: HomeTypeChipKind
  overflowOnly: boolean
  localFilterAllowed: boolean
  searchRouteAllowed: boolean
}> = {
  all: { labelKey: 'home.typeAll', iconKey: 'resource-view', resourceTypes: [], kind: 'all', overflowOnly: false, localFilterAllowed: true, searchRouteAllowed: true },
  games: { labelKey: 'home.typeGames', iconKey: 'game', resourceTypes: ['games'], kind: 'resourceTypes', overflowOnly: false, localFilterAllowed: true, searchRouteAllowed: true },
  video: { labelKey: 'home.typeVideo', iconKey: 'video', resourceTypes: ['video', 'videoFolder'], kind: 'resourceTypes', overflowOnly: false, localFilterAllowed: true, searchRouteAllowed: true },
  manga: { labelKey: 'home.typeManga', iconKey: 'manga', resourceTypes: ['manga'], kind: 'resourceTypes', overflowOnly: false, localFilterAllowed: true, searchRouteAllowed: true },
  novel: { labelKey: 'home.typeNovel', iconKey: 'novel', resourceTypes: ['novel'], kind: 'resourceTypes', overflowOnly: false, localFilterAllowed: true, searchRouteAllowed: true },
  singleImage: { labelKey: 'home.typeSingleImage', iconKey: 'single-image', resourceTypes: ['singleImage'], kind: 'resourceTypes', overflowOnly: false, localFilterAllowed: true, searchRouteAllowed: true },
  software: { labelKey: 'home.typeSoftware', iconKey: 'software', resourceTypes: ['software'], kind: 'resourceTypes', overflowOnly: true, localFilterAllowed: true, searchRouteAllowed: true },
  audio: { labelKey: 'home.typeAudio', iconKey: 'audio', resourceTypes: ['audio', 'audioFolder'], kind: 'resourceTypes', overflowOnly: true, localFilterAllowed: true, searchRouteAllowed: true },
  website: { labelKey: 'home.typeWebsite', iconKey: 'website', resourceTypes: ['website'], kind: 'resourceTypes', overflowOnly: true, localFilterAllowed: true, searchRouteAllowed: true },
  other: { labelKey: 'home.typeOther', iconKey: 'other', resourceTypes: ['other'], kind: 'resourceTypes', overflowOnly: true, localFilterAllowed: true, searchRouteAllowed: true },
  mixedPackage: { labelKey: 'home.typeMixedPackage', iconKey: 'folder-open', resourceTypes: [], kind: 'mediaGroup', overflowOnly: false, localFilterAllowed: true, searchRouteAllowed: false },
  overflow: { labelKey: 'home.typeMore', iconKey: 'chevron-down', resourceTypes: [], kind: 'overflow', overflowOnly: false, localFilterAllowed: false, searchRouteAllowed: false },
}

const HOME_TYPE_I18N_KEYS = [
  'typeNavLabel', 'typeAll', 'typeGames', 'typeVideo', 'typeManga', 'typeNovel',
  'typeSingleImage', 'typeSoftware', 'typeAudio', 'typeWebsite', 'typeOther',
  'typeMixedPackage', 'typeMore', 'typeCurrent', 'typeSearchInLibrary', 'typeEmptyFiltered', 'typeClearFilter',
]

beforeEach(() => {
  setLanguage('zh-CN')
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1672 })
})

afterEach(() => {
  setLanguage(originalLanguage)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
}

function mountChips(selectedId: string = HOME_TYPE_ALL_ID) {
  return mount(HomeTypeChips, {
    props: { selectedId },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
}

// ---------------------------------------------------------------------------
// 一、映射模型（唯一事实来源 src/config/homeTypeChips.ts）
// ---------------------------------------------------------------------------

describe('类型胶囊映射模型', () => {
  it('映射表顺序与每项字段完全符合本任务定义（12 项，逐字段断言）', () => {
    expect(HOME_TYPE_CHIPS.map((chip) => chip.id)).toEqual([
      'all', 'games', 'video', 'manga', 'novel', 'singleImage',
      'software', 'audio', 'website', 'other', 'mixedPackage', 'overflow',
    ])
    for (const chip of HOME_TYPE_CHIPS) {
      const expected = EXPECTED_CHIPS[chip.id]
      expect(expected, '缺少期望定义: ' + chip.id).toBeTruthy()
      expect(chip.labelKey).toBe(expected.labelKey)
      expect(chip.iconKey).toBe(expected.iconKey)
      expect(chip.resourceTypes).toEqual(expected.resourceTypes)
      expect(chip.kind).toBe(expected.kind)
      expect(chip.overflowOnly).toBe(expected.overflowOnly)
      expect(chip.localFilterAllowed).toBe(expected.localFilterAllowed)
      expect(chip.searchRouteAllowed).toBe(expected.searchRouteAllowed)
      expect(Object.isFrozen(chip)).toBe(true)
      expect(Object.isFrozen(chip.resourceTypes)).toBe(true)
      expect(ICON_KEYS).toContain(chip.iconKey)
    }
  })

  it('每个 resourceTypes 项都属于真实规范身份集合（11 项，无虚构类型）', () => {
    const canonical = new Set<string>(CANONICAL_RESOURCE_TYPES)
    for (const chip of HOME_TYPE_CHIPS) {
      for (const type of chip.resourceTypes) {
        expect(canonical.has(type)).toBe(true)
      }
    }
    for (const fake of ['anime', 'image', 'book', 'package']) {
      expect(canonical.has(fake)).toBe(false)
      expect(HOME_TYPE_CHIPS.some((chip) => chip.resourceTypes.includes(fake))).toBe(false)
    }
  })

  it('对每个胶囊的每个 type 单独执行 buildSearchLocation 往返包含该项', () => {
    for (const chip of HOME_TYPE_CHIPS) {
      if (chip.kind !== 'resourceTypes') continue
      expect(chip.resourceTypes.length).toBeGreaterThan(0)
      for (const type of chip.resourceTypes) {
        const loc = buildSearchLocation({ resourceTypes: [type] })
        if (typeof loc === 'object' && loc !== null) {
          const q = loc.query ?? {}
          const parsed = parseSearchQuery(q)
          expect(parsed.conditions.resourceTypes).toContain(type)
          expect(parsed.invalidKeys).not.toContain('resourceTypes')
        } else {
          expect.unreachable('非空 resourceTypes 必须产出带 query 的对象路由')
        }
      }
    }
  })

  it('all 不把 resourceTypes 写入 URL（空数组不产出 query）', () => {
    const allChip = findHomeTypeChip(HOME_TYPE_ALL_ID)
    expect(allChip).not.toBeNull()
    if (allChip === null) return
    expect(allChip.resourceTypes).toEqual([])
    const loc = buildSearchLocation({ resourceTypes: [...allChip.resourceTypes] })
    expect(loc).toEqual({ name: 'search' })
    if (typeof loc === 'object' && loc !== null) {
      expect(loc.query).toBeUndefined()
    }
  })

  it('overflow：resourceTypes 为空、禁局部过滤、禁搜索路由、不能进入搜索 query', () => {
    const chip = findHomeTypeChip(HOME_TYPE_OVERFLOW_ID)
    expect(chip).not.toBeNull()
    if (chip === null) return
    expect(chip.resourceTypes).toEqual([])
    expect(chip.kind).toBe('overflow')
    expect(chip.localFilterAllowed).toBe(false)
    expect(chip.searchRouteAllowed).toBe(false)
    const loc = buildSearchLocation({ resourceTypes: [...chip.resourceTypes] })
    expect(loc).toEqual({ name: 'search' })
  })

  it('mixedPackage：resourceTypes 为空、kind=mediaGroup、禁搜索路由、不能进入搜索 query', () => {
    const chip = findHomeTypeChip(HOME_TYPE_MIXED_PACKAGE_ID)
    expect(chip).not.toBeNull()
    if (chip === null) return
    expect(chip.resourceTypes).toEqual([])
    expect(chip.kind).toBe('mediaGroup')
    expect(chip.searchRouteAllowed).toBe(false)
    expect(chip.localFilterAllowed).toBe(true)
    const loc = buildSearchLocation({ resourceTypes: [...chip.resourceTypes] })
    expect(loc).toEqual({ name: 'search' })
  })
})
// ---------------------------------------------------------------------------
// 二、HomeTypeChips 组件行为（局部过滤 + 溢出菜单）
// ---------------------------------------------------------------------------

describe('HomeTypeChips 组件行为', () => {
  it('默认选中 all（aria-pressed=true；其它主行胶囊未选中）', () => {
    const w = mountChips()
    const allChip = w.find('[data-chip-id="all"]')
    expect(allChip.exists()).toBe(true)
    expect(allChip.attributes('aria-pressed')).toBe('true')
    expect(w.get('[data-testid="home-type-chips-current"]').text()).toBe(
      i18n.global.t('home.typeCurrent', { type: zhCNHome.typeAll }),
    )
    for (const id of ['games', 'video', 'manga', 'novel', 'singleImage', 'mixedPackage']) {
      expect(w.find('[data-chip-id="' + id + '"]').attributes('aria-pressed')).toBe('false')
    }
    expect(w.find('[data-chip-id="overflow"]').attributes('aria-haspopup')).toBe('menu')
    expect(w.find('[data-chip-id="overflow"]').attributes('aria-expanded')).toBe('false')
    w.unmount()
  })

  it('点击普通类型更新首页局部选择（仅 emit，不改 URL、不发查询）', async () => {
    const w = mountChips()
    await w.find('[data-chip-id="games"]').trigger('click')
    const emitted = w.emitted('update:selectedId')
    expect(emitted).toBeTruthy()
    expect(emitted[emitted.length - 1]).toEqual(['games'])
    expect(w.emitted('searchRequest')).toBeUndefined()
    w.unmount()
  })

  it('点击“全部”清除局部过滤恢复 all', async () => {
    const w = mountChips('games')
    await w.find('[data-chip-id="all"]').trigger('click')
    const emitted = w.emitted('update:selectedId')
    expect(emitted).toBeTruthy()
    expect(emitted[emitted.length - 1]).toEqual(['all'])
    w.unmount()
  })

  it('打开/关闭更多菜单不改变当前选择（无任何 update:selectedId）', async () => {
    const w = mountChips('games')
    const trigger = w.find('[data-chip-id="overflow"]')
    await trigger.trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="home-type-chips-overflow-menu"]').exists()).toBe(true)
    expect(w.find('[data-chip-id="games"]').attributes('aria-pressed')).toBe('true')
    await trigger.trigger('keydown.esc')
    await flushPromises()
    expect(w.find('[data-testid="home-type-chips-overflow-menu"]').exists()).toBe(false)
    expect(w.find('[data-chip-id="games"]').attributes('aria-pressed')).toBe('true')
    expect(w.emitted('update:selectedId')).toBeUndefined()
    w.unmount()
  })

  it('“更多”触发按钮绝不能成为过滤状态（不 emit 选择、不参与类型比较）', async () => {
    const w = mountChips('games')
    const trigger = w.find('[data-chip-id="overflow"]')
    await trigger.trigger('click')
    await flushPromises()
    await trigger.trigger('click')
    await flushPromises()
    expect(w.emitted('update:selectedId')).toBeUndefined()
    expect(w.find('[data-chip-id="games"]').attributes('aria-pressed')).toBe('true')
    expect(findHomeTypeChip(HOME_TYPE_OVERFLOW_ID).kind).toBe('overflow')
    w.unmount()
  })

  it('混合包点击只成为首页局部聚焦状态（不写 query、不触发搜索、无搜索按钮）', async () => {
    const w = mountChips()
    await w.find('[data-chip-id="mixedPackage"]').trigger('click')
    const emitted = w.emitted('update:selectedId')
    expect(emitted).toBeTruthy()
    expect(emitted[emitted.length - 1]).toEqual(['mixedPackage'])
    expect(w.emitted('searchRequest')).toBeUndefined()
    await w.setProps({ selectedId: HOME_TYPE_MIXED_PACKAGE_ID })
    await flushPromises()
    expect(w.find('[data-testid="home-type-chips-search"]').exists()).toBe(false)
    w.unmount()
  })

  it('真实类型选择后出现“全库搜索”，点击只 emit 规范身份数组', async () => {
    const w = mountChips()
    await w.setProps({ selectedId: 'video' })
    await flushPromises()
    const searchBtn = w.find('[data-testid="home-type-chips-search"]')
    expect(searchBtn.exists()).toBe(true)
    await searchBtn.trigger('click')
    const emitted = w.emitted('searchRequest')
    expect(emitted).toBeTruthy()
    expect(emitted[emitted.length - 1]).toEqual([['video', 'videoFolder']])
    w.unmount()
  })

  it('all / mixedPackage / overflow 选择下不出现“全库搜索”按钮', async () => {
    for (const id of [HOME_TYPE_ALL_ID, HOME_TYPE_MIXED_PACKAGE_ID, HOME_TYPE_OVERFLOW_ID]) {
      const w = mountChips(id)
      await flushPromises()
      expect(w.find('[data-testid="home-type-chips-search"]').exists(), 'id=' + id).toBe(false)
      w.unmount()
    }
  })

  it('键盘与 aria：原生 button、菜单语义、Escape 关闭并归还焦点、外部点击关闭', async () => {
    const w = mountChips()
    const trigger = w.find('[data-chip-id="overflow"]')
    expect(trigger.element.tagName).toBe('BUTTON')
    expect(trigger.attributes('aria-haspopup')).toBe('menu')
    expect(trigger.attributes('aria-expanded')).toBe('false')
    for (const id of ['all', 'games', 'video', 'manga', 'novel', 'singleImage', 'mixedPackage']) {
      expect(w.find('[data-chip-id="' + id + '"]').element.tagName).toBe('BUTTON')
    }
    await trigger.trigger('click')
    await flushPromises()
    expect(trigger.attributes('aria-expanded')).toBe('true')
    const menu = w.find('[role="menu"]')
    expect(menu.exists()).toBe(true)
    const items = w.findAll('[role="menuitemradio"]')
    expect(items.length).toBe(4)
    expect(document.activeElement).toBe(items[0].element)
    expect(trigger.attributes('aria-controls')).toBe(menu.attributes('id'))
    await items[0].trigger('keydown', { key: 'ArrowUp' })
    expect(document.activeElement).toBe(items[3].element)
    await items[3].trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(items[0].element)
    await items[0].trigger('keydown', { key: 'End' })
    expect(document.activeElement).toBe(items[3].element)
    await items[3].trigger('keydown', { key: 'Home' })
    expect(document.activeElement).toBe(items[0].element)
    expect(w.emitted('update:selectedId')).toBeUndefined()
    await items[0].trigger('keydown.esc')
    await flushPromises()
    expect(w.find('[role="menu"]').exists()).toBe(false)
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger.element)
    await trigger.trigger('click')
    await flushPromises()
    expect(w.find('[role="menu"]').exists()).toBe(true)
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await flushPromises()
    expect(w.find('[role="menu"]').exists()).toBe(false)
    w.unmount()
  })

  it('从“更多”菜单选择 overflowOnly 项：更新选择、关闭菜单、触发按钮呈现隐藏选择态', async () => {
    const w = mountChips()
    await w.find('[data-chip-id="overflow"]').trigger('click')
    await flushPromises()
    const software = w.find('[role="menuitemradio"][data-chip-id="software"]')
    expect(software.exists()).toBe(true)
    expect(software.attributes('aria-checked')).toBe('false')
    await software.trigger('click')
    await flushPromises()
    const emitted = w.emitted('update:selectedId')
    expect(emitted).toBeTruthy()
    expect(emitted[emitted.length - 1]).toEqual(['software'])
    // 受控 prop：父组件（HomeView）收到 emit 后回写 selectedId
    await w.setProps({ selectedId: 'software' })
    await flushPromises()
    expect(w.find('[data-testid="home-type-chips-overflow-menu"]').exists()).toBe(false)
    expect(w.find('[data-chip-id="overflow"]').attributes('aria-label')).toContain('软件')
    expect(w.get('[data-testid="home-type-chips-current"]').text()).toBe(
      i18n.global.t('home.typeCurrent', { type: zhCNHome.typeSoftware }),
    )
    const action = w.get<HTMLButtonElement>('[data-testid="home-type-chips-search"]')
    expect(action.text()).toBe(
      i18n.global.t('home.typeSearchInLibrary', { type: zhCNHome.typeSoftware }),
    )
    await w.find('[data-chip-id="overflow"]').trigger('click')
    await flushPromises()
    const selected = w.get('[role="menuitemradio"][data-chip-id="software"]')
    expect(selected.attributes('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(selected.element)
    action.element.focus()
    await flushPromises()
    expect(w.find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(action.element)
    w.unmount()
  })
})
// ---------------------------------------------------------------------------
// 三、响应式 + 溢出菜单结构门禁（ACCEPT-049 修复）
// ---------------------------------------------------------------------------

/** 截取组件源码中某个 CSS 选择器块的文本。 */
function cssBlock(src: string, selector: string, nextSelector: string): string {
  const start = src.indexOf(selector)
  const end = src.indexOf(nextSelector)
  expect(start, '缺少选择器: ' + selector).toBeGreaterThanOrEqual(0)
  expect(end, '缺少后继选择器: ' + nextSelector).toBeGreaterThan(start)
  return src.slice(start, end)
}

describe('溢出菜单结构与 CSS 门禁（ACCEPT-049 修复）', () => {
  it('DOM 结构：滚动区只包裹主类型胶囊；“更多”控制区与其是兄弟关系', () => {
    for (const width of [1672, 900]) {
      setViewportWidth(width)
      const w = mountChips()
      const nav = w.find('[data-testid="home-type-chips"]').element as HTMLElement
      const scroll = w.find('[data-testid="home-type-chips-scroll"]').element as HTMLElement
      const overflow = w.find('[data-testid="home-type-chips-overflow"]').element as HTMLElement
      expect(scroll.parentElement).toBe(nav)
      expect(overflow.parentElement).toBe(nav)
      // 兄弟关系：更多控制区不是滚动区后代，滚动区不是更多控制区后代
      expect(scroll.contains(overflow)).toBe(false)
      expect(overflow.contains(scroll)).toBe(false)
      // 滚动区直接子元素 = 7 个主类型胶囊（不含更多/搜索）
      const scrollIds: Array<string | null> = []
      for (let i = 0; i < scroll.children.length; i++) {
        scrollIds.push(scroll.children[i].getAttribute('data-chip-id'))
      }
      expect(scrollIds).toEqual(['all', 'games', 'video', 'manga', 'novel', 'singleImage', 'mixedPackage'])
      // 更多控制区直接子元素 = 触发按钮（未打开时）
      expect(overflow.children.length).toBe(1)
      expect(overflow.children[0].getAttribute('data-chip-id')).toBe('overflow')
      w.unmount()
    }
  })

  it('DOM 结构：菜单与更多控制区都不是横向滚动容器的后代', async () => {
    for (const width of [1672, 900]) {
      setViewportWidth(width)
      const w = mountChips()
      const scroll = w.find('[data-testid="home-type-chips-scroll"]').element as HTMLElement
      const overflow = w.find('[data-testid="home-type-chips-overflow"]').element as HTMLElement
      await w.find('[data-chip-id="overflow"]').trigger('click')
      await flushPromises()
      const menu = w.find('[data-testid="home-type-chips-overflow-menu"]').element as HTMLElement
      // 菜单和更多控制区都不在 overflow-x:auto 滚动节点内部
      expect(scroll.contains(menu)).toBe(false)
      expect(scroll.contains(overflow)).toBe(false)
      // 菜单的组件内祖先链 = 更多控制区 → 外层导航（两者都不裁切）
      expect(menu.parentElement).toBe(overflow)
      expect(overflow.parentElement?.classList.contains('home-type-chips')).toBe(true)
      w.unmount()
    }
  })

  it('CSS 门禁：主行保持 overflow:clip + flex-wrap:nowrap；导航与更多控制区不裁切菜单', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/home/HomeTypeChips.vue'), 'utf-8')
    // 滚动区块
    const scrollBlock = cssBlock(src, '.home-type-chips__scroll {', '.home-type-chips__chip {')
    expect(scrollBlock).toContain('overflow: clip')
    expect(scrollBlock).toContain('flex-wrap: nowrap')
    expect(scrollBlock).not.toContain('flex-wrap: wrap')
    // 外层导航块：position: relative + z-index（堆叠上下文），不得设置裁切纵向浮层的 overflow
    const navBlock = cssBlock(src, '.home-type-chips {', '.home-type-chips__scroll {')
    expect(navBlock).toContain('position: relative')
    expect(navBlock).toContain('z-index: 5')
    // 外层导航不得声明会裁切纵向浮层的溢出属性
    for (const clipped of ['overflow-x:', 'overflow-y:', 'overflow: auto', 'overflow: hidden', 'overflow: scroll']) {
      expect(navBlock, 'nav 含 ' + clipped).not.toContain(clipped)
    }
    // 更多控制区块：不得声明会裁切纵向浮层的溢出属性
    const overflowBlock = cssBlock(src, '.home-type-chips__overflow {', '.home-type-chips__overflow-trigger--open,')
    expect(overflowBlock).toContain('position: relative')
    for (const clipped of ['overflow-x:', 'overflow-y:', 'overflow: auto', 'overflow: hidden', 'overflow: scroll']) {
      expect(overflowBlock, 'overflow 区含 ' + clipped).not.toContain(clipped)
    }
    // 菜单块：z-index 足够覆盖首页普通内容
    const menuBlock = cssBlock(src, '.home-type-chips__overflow-menu {', '.home-type-chips__overflow-item {')
    expect(menuBlock).toContain('position: absolute')
    expect(menuBlock).toContain('z-index: 30')
  })
})

describe('响应式行为（1672px 与 900px）', () => {
  it('overflowOnly 项恒在“更多”菜单内，主行（滚动区）不含它们（两宽度结构一致）', async () => {
    for (const width of [1672, 900]) {
      setViewportWidth(width)
      const w = mountChips()
      const scroll = w.find('[data-testid="home-type-chips-scroll"]').element as HTMLElement
      const scrollIds: Array<string | null> = []
      for (let i = 0; i < scroll.children.length; i++) {
        scrollIds.push(scroll.children[i].getAttribute('data-chip-id'))
      }
      // 主行（滚动区）只含 7 个主类型胶囊；overflowOnly 项绝不在此
      expect(scrollIds).toEqual(['all', 'games', 'video', 'manga', 'novel', 'singleImage', 'mixedPackage'])
      const trigger = w.find('[data-chip-id="overflow"]')
      expect(trigger.exists()).toBe(true)
      // 触发按钮不在滚动区内（兄弟关系），窄窗无需横向滚动即可访问
      expect(scroll.contains(trigger.element)).toBe(false)
      await trigger.trigger('click')
      await flushPromises()
      const menuItemIds = w.findAll('[role="menuitemradio"]').map((b) => b.attributes('data-chip-id'))
      expect(menuItemIds).toEqual(['software', 'audio', 'website', 'other'])
      w.unmount()
    }
  })

  it('responds to actual chip and rail widths and keeps moved selections keyboard-accessible', async () => {
    const box = (left: number, width: number, top = 0, height = 36) => ({
      x: left, y: top, width, height, left, top, right: left + width, bottom: top + height,
      toJSON: () => ({}),
    })
    let resize: (() => void) | undefined
    const disconnect = vi.fn()
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resize = callback }
      observe() {}
      disconnect = disconnect
    })
    const menuHeight = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(420)
    const w = mountChips('manga')
    try {
      const rail = w.get('[data-testid="home-type-chips-scroll"]').element
      const measure = w.get('.home-type-chips__measure').element
      const more = w.get('[data-chip-id="overflow"]')
      let width = 195
      let chipWidth = 60
      vi.spyOn(rail, 'getBoundingClientRect').mockImplementation(() => box(0, width))
      vi.spyOn(measure, 'getBoundingClientRect').mockImplementation(() => box(0, 500))
      vi.spyOn(more.element, 'getBoundingClientRect').mockImplementation(() => box(200, 60, window.innerHeight - 60))
      Array.from(measure.children).forEach((probe, index) => {
        vi.spyOn(probe, 'getBoundingClientRect').mockImplementation(() => box(index * (chipWidth + 8), chipWidth))
      })
      w.get<HTMLButtonElement>('[data-chip-id="manga"]').element.focus()
      resize?.()
      await flushPromises()
      expect(Array.from(rail.children).map((item) => item.getAttribute('data-chip-id'))).toEqual(['all', 'games'])
      expect(document.activeElement).toBe(more.element)
      expect(more.attributes('aria-label')).toContain(zhCNHome.typeManga)

      await more.trigger('click')
      await flushPromises()
      const menu = w.get('[role="menu"]')
      expect(menu.classes()).toContain('home-type-chips__overflow-menu--above')
      expect(menu.attributes('style')).toContain('max-block-size')
      expect(document.activeElement?.getAttribute('data-chip-id')).toBe('manga')
      expect(w.get('[role="menuitemradio"][data-chip-id="manga"]').attributes('aria-checked')).toBe('true')
      await menu.trigger('keydown', { key: 'End' })
      expect(document.activeElement?.getAttribute('data-chip-id')).toBe('mixedPackage')
      await menu.trigger('keydown', { key: 'Escape' })
      expect(document.activeElement).toBe(more.element)

      chipWidth = 45
      resize?.()
      await flushPromises()
      expect(rail.children).toHaveLength(3)
      width = 500
      resize?.()
      await flushPromises()
      expect(rail.children).toHaveLength(7)
      expect(w.get('[data-chip-id="manga"]').attributes('aria-pressed')).toBe('true')
    } finally {
      w.unmount()
      menuHeight.mockRestore()
      vi.unstubAllGlobals()
    }
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it('limits the menu to intersecting clips and focuses the first option on open', async () => {
    const w = mountChips()
    const outer = document.createElement('div')
    const scrollport = document.createElement('div')
    outer.style.overflowY = 'hidden'
    scrollport.style.overflowY = 'auto'
    document.body.append(outer)
    outer.append(scrollport)
    scrollport.append(w.element)
    const menuHeight = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(420)
    const more = w.get('[data-chip-id="overflow"]')
    try {
      vi.spyOn(outer, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ y: 130, height: 350 }))
      vi.spyOn(outer, 'clientHeight', 'get').mockReturnValue(350)
      vi.spyOn(scrollport, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ y: 160, height: 440 }))
      vi.spyOn(scrollport, 'clientHeight', 'get').mockReturnValue(440)
      vi.spyOn(more.element, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ y: 350, height: 36 }))

      await more.trigger('keydown', { key: 'ArrowDown' })
      await flushPromises()
      const menu = w.get('[role="menu"]')
      expect(menu.classes()).toContain('home-type-chips__overflow-menu--above')
      expect(menu.attributes('style')).toContain('max-block-size: 182px')
      const items = menu.findAll('[role="menuitemradio"]')
      expect(document.activeElement).toBe(items[0].element)
      await menu.trigger('keydown', { key: 'End' })
      expect(document.activeElement).toBe(items[items.length - 1].element)
      await menu.trigger('keydown', { key: 'Home' })
      expect(document.activeElement).toBe(items[0].element)
      await menu.trigger('keydown', { key: 'Escape' })
      expect(document.activeElement).toBe(more.element)
    } finally {
      w.unmount()
      outer.remove()
      menuHeight.mockRestore()
    }
  })

  it('主胶囊行单行不换行：滚动区 nowrap 源码门禁 + 单 flex 行结构（任一宽度）', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/home/HomeTypeChips.vue'), 'utf-8')
    const scrollBlock = cssBlock(src, '.home-type-chips__scroll {', '.home-type-chips__chip {')
    expect(scrollBlock).toContain('flex-wrap: nowrap')
    expect(scrollBlock).not.toContain('flex-wrap: wrap')
    for (const width of [1672, 900]) {
      setViewportWidth(width)
      const w = mountChips()
      const scroll = w.find('[data-testid="home-type-chips-scroll"]').element as HTMLElement
      // 滚动区直接子元素全部是胶囊（单 flex 行；nowrap 下不换行）
      expect(scroll.children.length).toBe(7)
      for (let i = 0; i < scroll.children.length; i++) {
        expect(scroll.children[i].tagName).toBe('BUTTON')
      }
      w.unmount()
    }
  })

  it('900px 下选择类型后“全库搜索”仍可用，且“更多”按钮不因搜索动作消失', async () => {
    setViewportWidth(900)
    const w = mountChips()
    await w.find('[data-chip-id="video"]').trigger('click')
    await w.setProps({ selectedId: 'video' })
    await flushPromises()
    const searchBtn = w.find('[data-testid="home-type-chips-search"]')
    expect(searchBtn.exists()).toBe(true)
    expect(searchBtn.element.tagName).toBe('BUTTON')
    // 全库搜索在范围行，更多触发按钮仍存在且无需滚动
    expect(w.find('[data-chip-id="overflow"]').exists()).toBe(true)
    const scroll = w.find('[data-testid="home-type-chips-scroll"]').element as HTMLElement
    const trigger = w.find('[data-chip-id="overflow"]').element as HTMLElement
    expect(scroll.contains(trigger)).toBe(false)
    w.unmount()
  })

  it('菜单逐项可真实点击选择：software/audio/website/other 每项 emit 正确 selectedId、菜单关闭、焦点归还触发按钮', async () => {
    const ids = ['software', 'audio', 'website', 'other']
    for (const id of ids) {
      const w = mountChips()
      const trigger = w.find('[data-chip-id="overflow"]')
      await trigger.trigger('click')
      await flushPromises()
      const item = w.find('[role="menuitemradio"][data-chip-id="' + id + '"]')
      expect(item.exists(), '缺少菜单项: ' + id).toBe(true)
      await item.trigger('click')
      await flushPromises()
      // emit 正确 selectedId
      const emitted = w.emitted('update:selectedId')
      expect(emitted, id + ' 未 emit').toBeTruthy()
      expect(emitted[emitted.length - 1]).toEqual([id])
      // 菜单关闭
      expect(w.find('[data-testid="home-type-chips-overflow-menu"]').exists(), id + ' 菜单未关闭').toBe(false)
      // 焦点归还“更多”触发按钮
      expect(document.activeElement).toBe(trigger.element)
      w.unmount()
    }
  })
})

// ---------------------------------------------------------------------------
// 四、i18n 契约（四语言键树一致）
// ---------------------------------------------------------------------------

describe('i18n 契约：类型导航键四语言一致', () => {
  it('home.json 键树四语言完全一致且类型导航键非空', () => {
    const zhKeys = Object.keys(zhCNHome).sort()
    for (const home of [zhCNHome, zhTWHome, enHome, jaHome] as Array<Record<string, unknown>>) {
      expect(Object.keys(home).sort()).toEqual(zhKeys)
      for (const key of HOME_TYPE_I18N_KEYS) {
        expect(home[key], '缺失键: ' + key).toBeTypeOf('string')
        expect((home[key] as string).length).toBeGreaterThan(0)
      }
    }
  })

  it('空结果契约：区域级空状态与清除过滤键齐备（四语言）', () => {
    for (const home of [zhCNHome, zhTWHome, enHome, jaHome] as Array<Record<string, unknown>>) {
      expect((home.typeEmptyFiltered as string).length).toBeGreaterThan(0)
      expect((home.typeClearFilter as string).length).toBeGreaterThan(0)
    }
  })

  it('类型导航 UI 与文案不出现 Emoji', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/home/HomeTypeChips.vue'), 'utf-8')
    expect(EMOJI_RE.test(src)).toBe(false)
    for (const home of [zhCNHome, zhTWHome, enHome, jaHome] as Array<Record<string, unknown>>) {
      for (const key of HOME_TYPE_I18N_KEYS) {
        expect(EMOJI_RE.test(home[key] as string)).toBe(false)
      }
    }
  })
})
// ---------------------------------------------------------------------------
// 五、HomeView 集成（局部选择 + 规范搜索路由）
// ---------------------------------------------------------------------------

function installElectronApi() {
  const api = {
    sqliteGetPageData: async () => ({ ok: true, data: [] }),
    recommendQuery: async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }),
    searchQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } })),
  }
  vi.stubGlobal('electronAPI', api)
  return api
}

function makeHomeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div class="stub-home" />' } },
      { path: '/search', name: 'search', component: { template: '<div class="stub-search" />' } },
    ],
  })
}

async function mountHome() {
  installElectronApi()
  const router = makeHomeRouter()
  await router.push({ name: 'home' })
  await router.isReady()
  const w = mount(HomeView, {
    global: {
      plugins: [router, i18n],
      stubs: { RecommendationSection: { template: '<div class="stub-recommendations" />' } },
    },
    attachTo: document.body,
  })
  await flushPromises()
  return { w, router }
}

describe('HomeView 集成', () => {
  it('类型导航渲染在搜索框下方；默认选中 all；点击类型只更新局部状态不导航', async () => {
    const api = installElectronApi()
    const router = makeHomeRouter()
    await router.push({ name: 'home' })
    await router.isReady()
    const w = mount(HomeView, {
      global: {
        plugins: [router, i18n],
        stubs: { RecommendationSection: { template: '<div class="stub-recommendations" />' } },
      },
    })
    await flushPromises()
    expect(w.find('[data-testid="home-type-chips"]').exists()).toBe(true)
    expect(w.find('[data-chip-id="all"]').attributes('aria-pressed')).toBe('true')
    const surface = w.get('[data-testid="home-search-type-surface"]')
    const searchEl = surface.find('.home-search-bar')
    const chipsEl = surface.find('[data-testid="home-type-chips"]')
    expect(searchEl.exists()).toBe(true)
    // chips 元素位于搜索框之后（compareDocumentPosition 返回 searchEl 相对 chipsEl 的位置）
    const position = chipsEl.element.compareDocumentPosition(searchEl.element)
    expect(position & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    await w.find('[data-chip-id="games"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('home')
    expect(w.find('[data-chip-id="games"]').attributes('aria-pressed')).toBe('true')
    expect(api.searchQuery).not.toHaveBeenCalled()
    w.unmount()
  })

  it('点击“全库搜索”经 buildSearchLocation 规范路由导航（不手写路由、searchQuery 0 次）', async () => {
    const api = installElectronApi()
    const router = makeHomeRouter()
    await router.push({ name: 'home' })
    await router.isReady()
    const w = mount(HomeView, {
      global: {
        plugins: [router, i18n],
        stubs: { RecommendationSection: { template: '<div class="stub-recommendations" />' } },
      },
    })
    await flushPromises()
    await w.find('[data-chip-id="video"]').trigger('click')
    await flushPromises()
    const searchBtn = w.find('[data-testid="home-type-chips-search"]')
    expect(searchBtn.exists()).toBe(true)
    await searchBtn.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
    expect(router.currentRoute.value.query.resourceTypes).toEqual(['video', 'videoFolder'])
    expect(api.searchQuery).not.toHaveBeenCalled()
    w.unmount()
  })

  it('HomeView 清除过滤恢复“全部”（局部选择回到 all）', async () => {
    const { w } = await mountHome()
    await w.find('[data-chip-id="manga"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-chip-id="manga"]').attributes('aria-pressed')).toBe('true')
    await w.find('[data-chip-id="all"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-chip-id="all"]').attributes('aria-pressed')).toBe('true')
    expect(w.find('[data-chip-id="manga"]').attributes('aria-pressed')).toBe('false')
    w.unmount()
  })

  it('HomeView 集成后仍恰好一个 AppPageHeader（不新增页头）', async () => {
    const { w } = await mountHome()
    expect(w.findAllComponents(AppPageHeader).length).toBe(1)
    expect(w.findAll('.app-page-header__title').length).toBe(1)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 六、源码门禁
// ---------------------------------------------------------------------------

describe('源码门禁', () => {
  it('除 homeTypeChips.ts 外，首页相关文件不得硬编码规范身份字符串', () => {
    const canonical = CANONICAL_RESOURCE_TYPES
    const config = readFileSync(resolve(process.cwd(), 'src/config/homeTypeChips.ts'), 'utf-8')
    for (const type of canonical) {
      expect(config, 'homeTypeChips.ts 缺少 ' + type).toContain("'" + type + "'")
    }
    const comp = readFileSync(resolve(process.cwd(), 'src/components/home/HomeTypeChips.vue'), 'utf-8')
    for (const type of canonical) {
      expect(comp, 'HomeTypeChips.vue 含 ' + type).not.toContain(type)
    }
    const home = readFileSync(resolve(process.cwd(), 'src/pages/HomeView.vue'), 'utf-8')
    // 方法区定位：模板中的引用是 @update:selected-id="handleHomeTypeSelect"（无参数签名），
    // 方法定义带 "(id: string)"，用该签名精确定位方法区起点
    const methodsStart = home.indexOf('handleHomeTypeSelect(id: string)')
    // focusHomeSearch() 在 handleSearchSubmit 中也被调用，必须从 methodsStart 之后定位方法定义
    const methodsEnd = home.indexOf('focusHomeSearch()', methodsStart)
    expect(methodsStart).toBeGreaterThanOrEqual(0)
    expect(methodsEnd).toBeGreaterThan(methodsStart)
    for (const type of canonical) {
      expect(home.slice(methodsStart, methodsEnd), 'HomeView 新方法区含 ' + type).not.toContain(type)
    }
    // Scan the type-navigation component itself, independent of adjacent section order or comments.
    const tmplStart = home.indexOf('<HomeTypeChips')
    const tmplClose = home.indexOf('/>', tmplStart)
    expect(tmplStart).toBeGreaterThanOrEqual(0)
    expect(tmplClose).toBeGreaterThan(tmplStart)
    const tmplEnd = tmplClose + '/>'.length
    for (const type of canonical) {
      expect(home.slice(tmplStart, tmplEnd), 'HomeView 新模板区含 ' + type).not.toContain(type)
    }
  })

  it('HomeTypeChips 只消费映射模型，不接触数据层/搜索执行链/IPC', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/home/HomeTypeChips.vue'), 'utf-8')
    expect(src).toContain("from '../../config/homeTypeChips'")
    for (const forbidden of ['searchQueryRoute', 'useGlobalSearch', 'parseSearchQuery', 'sqlite', 'favorite', 'mediaGroupList', 'activity', 'electronAPI', 'invoke(', 'ipcRenderer']) {
      expect(src, 'HomeTypeChips.vue 含 ' + forbidden).not.toContain(forbidden)
    }
  })

  it('HomeView 新方法区不调用 searchQuery / 不新增 IPC', () => {
    const home = readFileSync(resolve(process.cwd(), 'src/pages/HomeView.vue'), 'utf-8')
    const start = home.indexOf('handleHomeTypeSelect(id: string)')
    const end = home.indexOf('focusHomeSearch()', start)
    for (const forbidden of ['searchQuery', 'electronAPI', 'invoke(', 'ipcRenderer', 'useGlobalSearch']) {
      expect(home.slice(start, end), 'HomeView 新方法区含 ' + forbidden).not.toContain(forbidden)
    }
  })

  it('HomeView 仍只有既有页头所有权结构，不新增 AppPageHeader', () => {
    const home = readFileSync(resolve(process.cwd(), 'src/pages/HomeView.vue'), 'utf-8')
    expect(home).not.toContain('AppPageHeader')
    const shell = readFileSync(resolve(process.cwd(), 'src/components/home/HomeWorkspaceShell.vue'), 'utf-8')
    expect(shell).toContain('AppPageHeader')
    expect(shell).toContain('template #header')
  })

  it('新增源码零类型逃逸（六类禁用模式均为零）', () => {
    const join = (head: string, tail: string) => head + tail
    const forbidden = [
      join('any', '[]'),
      join(':', ' any'),
      join('as ', 'any'),
      join('unknown ', 'as'),
      join('@ts-', 'ignore'),
      join('@ts-', 'nocheck'),
    ]
    for (const rel of ['src/config/homeTypeChips.ts', 'src/components/home/HomeTypeChips.vue']) {
      const src = readFileSync(resolve(process.cwd(), rel), 'utf-8')
      expect(forbidden.filter((needle) => src.includes(needle))).toEqual([])
    }
    const home = readFileSync(resolve(process.cwd(), 'src/pages/HomeView.vue'), 'utf-8')
    const start = home.indexOf('handleHomeTypeSelect(id: string)')
    const end = home.indexOf('focusHomeSearch()', start)
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    expect(forbidden.filter((needle) => home.slice(start, end).includes(needle))).toEqual([])
    const selfSource = readFileSync(resolve(process.cwd(), 'src/tests/round23-home-type-chips.spec.ts'), 'utf-8')
    const codeStart = selfSource.indexOf('import {')
    expect(codeStart).toBeGreaterThanOrEqual(0)
    expect(forbidden.filter((needle) => selfSource.slice(codeStart).includes(needle))).toEqual([])
  })
})
