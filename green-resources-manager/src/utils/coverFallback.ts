/**
 * coverFallback — 封面 onerror 有限状态机助手（第 21 阶段 Round 5A · B1 修复）
 *
 * 回退链（每元素有界，禁循环）：
 *   0) 初始 src = 用户封面（既有链路）
 *   1) 用户封面 onerror → 当前主题对应封面（每元素至多一次）
 *   2) 主题封面 onerror → ./cover-placeholder.svg（原创中性占位，固定常量）
 *   3) legacy onerror → 停止（隐藏图片、移除 src、禁用 onerror）  [终态]
 *
 * - 主题候选必须经 isKnownThemeCoverPath 命中冻结索引中的真实 cover 资产：
 *   图标 / 空状态 / 装饰 / 背景 / App mark 即使存在于索引也一律拒绝；
 *   格式安全但文件不存在的 themes/... 路径一律拒绝，直接进入 legacy 回退。
 * - legacy 回退固定为 NEUTRAL_GENERIC_COVER（./cover-placeholder.svg）。为兼容保留的
 *   legacyCoverPath 参数已被忽略：任何自定义值（custom/foo.png、远程 URL、
 *   data/file URL、绝对路径等）都不会成为回退候选。
 * - 每元素状态记录在 data-cover-fallback-step；步数上限 = MAX_COVER_FALLBACK_STEPS。
 * - 当前 src 与候选 URL 相同时跳过该候选（避免重复设置同一失败 URL）。
 * - 只操作 HTMLImageElement（src / dataset / style / onerror），
 *   绝不写回 resource / model / database / playlist / currentAudio。
 */
import { isKnownThemeCoverPath } from './themeAssetIndex'

/** 原创中性占位图（固定常量，不接受任何用户输入覆盖） */
export const NEUTRAL_GENERIC_COVER = './cover-placeholder.svg'

/** 每元素回退步数记录属性 */
export const COVER_FALLBACK_STEP_ATTR = 'data-cover-fallback-step'

/** 回退步数上限（主题封面 → legacy，共 2 步新候选） */
export const MAX_COVER_FALLBACK_STEPS = 2

/** 终态标记（候选耗尽，已隐藏并禁用 onerror） */
const TERMINAL_STEP = 'end'

/** 统一为「无前导斜杠的相对路径」用于比对，兼容相对 / 绝对 / file: 形态 */
function normalizedPath(value: string): string {
  if (!value) return ''
  try {
    const url = new URL(value, 'http://local.invalid/')
    return url.pathname.replace(/^\/+/, '')
  } catch {
    return value.replace(/^\/+/, '')
  }
}

function currentSrcPath(img: HTMLImageElement): string {
  return img.currentSrc || img.getAttribute('src') || img.src || ''
}

function parseStep(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 0
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0
}

/**
 * 封面加载失败的有限状态机助手（可直接作为 img 的 onerror 回调体）。
 *
 * @param img 发生错误的 <img> 元素
 * @param opts.themeCoverPath 当前主题封面相对路径（resolveCover / resolveThemeCover 产出）
 * @param opts.legacyCoverPath 已废弃：被忽略，legacy 回退恒为 NEUTRAL_GENERIC_COVER
 */
export function applyCoverFallback(
  img: HTMLImageElement | null | undefined,
  opts: { themeCoverPath: string; legacyCoverPath?: string },
): void {
  if (!img || typeof img !== 'object') return
  if (img.dataset.coverFallbackStep === TERMINAL_STEP) return

  // 主题候选：只接受冻结索引中真实存在的 cover 资产路径；其余一律拒绝。
  const themeCover = isKnownThemeCoverPath(opts?.themeCoverPath) ? opts.themeCoverPath : ''

  // 有序候选池：主题封面（受信）→ legacy（固定常量）。legacyCoverPath 参数忽略。
  const candidates: string[] = []
  if (themeCover) candidates.push(themeCover)
  candidates.push(NEUTRAL_GENERIC_COVER)

  const current = currentSrcPath(img)
  let step = parseStep(img.dataset.coverFallbackStep)

  // 跳过与当前 src 相同的候选（不重复设置同一失败 URL），步数有界。
  while (step < candidates.length && normalizedPath(current) === normalizedPath(candidates[step])) {
    step += 1
  }

  if (step >= candidates.length || step >= MAX_COVER_FALLBACK_STEPS) {
    // 候选耗尽 / 达到步数上限 → 隐藏并停止，禁止循环。
    img.style.display = 'none'
    img.removeAttribute('src')
    img.onerror = null
    img.dataset.coverFallbackStep = TERMINAL_STEP
    return
  }

  img.src = candidates[step]
  img.dataset.coverFallbackStep = String(step + 1)
}
