/**
 * useHomeSearchNavigation — 首页搜索入口的关键词清洗、规范路由构造与导航失败处理
 * 的唯一实现（第23阶段 23A-02，PLAN-041-v2 §5.1.2 / §7）。
 *
 * 边界契约：
 * - 提交前执行 trim；trim 后为空时不导航、不产生空 query、不提示错误（由调用方恢复焦点）。
 * - 最大长度 128 个 UTF-16 code units，与 buildSearchLocation 的 128 上限一致；超过时截断，
 *   截断边界切开代理对时退到 127，绝不产生半个代理对。
 * - 只做 trim + 长度截断，不为控制字符/Tag 等内容自造清洗规则（交由 buildSearchLocation 既有契约）。
 * - 规范路由只经 buildSearchLocation({ keyword }) 构造；router.push 实参与该返回值严格相等。
 * - 不借用页面名导航 API，不手写搜索路由目标（只经 buildSearchLocation 构造）。
 * - NavigationDuplicated 类重复导航静默处理；其他拒绝被捕获并记录受控警告，不产生未处理
 *   Promise rejection，不调用 pushHome、不再次导航到 home（由调用方停留首页并保留输入）。
 */
import type { RouteLocationRaw } from 'vue-router'
import { buildSearchLocation } from '../utils/searchQueryRoute'

/** 关键词最大长度（UTF-16 code units），与 buildSearchLocation 的 128 上限一致。 */
export const HOME_SEARCH_KEYWORD_MAX_CODE_UNITS = 128

/** 满足导航所需的最小 router 结构：只声明实际使用的 push。 */
export interface HomeSearchRouter {
  push(to: RouteLocationRaw): Promise<unknown>
}

/** normalizeKeyword 的结果：清洗后的关键词 + 是否发生截断。 */
export interface NormalizedKeyword {
  value: string
  truncated: boolean
}

/** submitKeyword 的结果：区分空关键词 / 成功导航 / 重复导航 / 导航失败。 */
export type HomeSearchSubmitOutcome =
  | { status: 'empty' }
  | { status: 'navigated'; truncated: boolean }
  | { status: 'duplicated'; truncated: boolean }
  | { status: 'failed'; truncated: boolean }

export interface HomeSearchNavigationApi {
  normalizeKeyword(raw: string): NormalizedKeyword
  submitKeyword(raw: string): Promise<HomeSearchSubmitOutcome>
}

interface ErrorWithName {
  name: unknown
}

/** 类型谓词安全读取拒绝值的 name，不依赖类型断言（沿用既有导航模块判例）。 */
function hasNameProperty(err: unknown): err is ErrorWithName {
  return typeof err === 'object' && err !== null && 'name' in err
}

function isNavigationDuplicated(err: unknown): boolean {
  return hasNameProperty(err) && err.name === 'NavigationDuplicated'
}

/** 是否为 UTF-16 高代理项（0xD800–0xDBFF）。 */
function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff
}

export function useHomeSearchNavigation(router: HomeSearchRouter): HomeSearchNavigationApi {
  function normalizeKeyword(raw: string): NormalizedKeyword {
    const trimmed = raw.trim()
    if (trimmed.length === 0) return { value: '', truncated: false }
    if (trimmed.length <= HOME_SEARCH_KEYWORD_MAX_CODE_UNITS) {
      return { value: trimmed, truncated: false }
    }
    // 截断到 128；若第 128 个 code unit 是高代理项，说明截断边界会切开代理对，退到 127。
    const lastKept = trimmed.charCodeAt(HOME_SEARCH_KEYWORD_MAX_CODE_UNITS - 1)
    if (isHighSurrogate(lastKept)) {
      return {
        value: trimmed.slice(0, HOME_SEARCH_KEYWORD_MAX_CODE_UNITS - 1),
        truncated: true,
      }
    }
    return { value: trimmed.slice(0, HOME_SEARCH_KEYWORD_MAX_CODE_UNITS), truncated: true }
  }

  async function submitKeyword(raw: string): Promise<HomeSearchSubmitOutcome> {
    const normalized = normalizeKeyword(raw)
    if (normalized.value.length === 0) return { status: 'empty' }

    const location = buildSearchLocation({ keyword: normalized.value })
    try {
      await router.push(location)
      return { status: 'navigated', truncated: normalized.truncated }
    } catch (err) {
      if (isNavigationDuplicated(err)) {
        return { status: 'duplicated', truncated: normalized.truncated }
      }
      // 受控警告：保留输入、停留当前首页，由调用方处理可见提示；不回退 home、不再导航。
      console.warn('[home-search] 搜索导航失败:', err)
      return { status: 'failed', truncated: normalized.truncated }
    }
  }

  return { normalizeKeyword, submitKeyword }
}
