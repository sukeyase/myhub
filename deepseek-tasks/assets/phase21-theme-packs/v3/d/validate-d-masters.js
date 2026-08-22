'use strict'
/**
 * D 主题 V3 候选母版自动验证器。
 *
 * 覆盖（任意一项失败即退出码非 0）：
 *  1. 25 个 SVG 全部存在
 *  2. 6 张最终 PNG 全部存在（4 L3 角色 + 2 L4，排除工作源 *-chroma.png）
 *  3. manifest 列出的每个文件真实存在
 *  4. manifest 不得引用不存在的文件
 *  5. notRuntimeIntegrated 必须为 true
 *  6. status 必须为 master-candidate-complete
 *  7. SVG 危险内容：<script / foreignObject / http(s):// / javascript: / data: /
 *     xlink:href / onload / onclick 等事件处理器
 *  8. 禁止 Emoji 与非必要非 BMP 符号
 *  9. 禁止旧主题固定颜色：#3976cf / #18345d / #7790b3 / #746858
 * 10. viewBox：L0、L1、compact → 0 0 24 24；L2 decorated、character-badge、L3 fallback → 0 0 48 48
 * 11. 5 张透明最终 PNG（4 L3 + L4 empty-library）存在 Alpha 通道且四角透明
 * 12. welcome-hero.png 为不透明宽屏图
 * 13. 最终运行时资产集合排除所有 *-chroma.png
 * 14. 资产目录无 .tmp / .log 或测试产物
 * 15. 验证失败返回非零退出码
 */

const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')

const root = __dirname
const MANIFEST_PATH = path.join(root, 'manifest.json')

const FORBIDDEN_COLORS = ['#3976cf', '#18345d', '#7790b3', '#746858']
const FORBIDDEN_SVG_PATTERN = /<script|foreignObject|https?:\/\/|javascript:|data:|xlink:href|\sonload=|\sonclick=|\son[a-z]+=/i
const EMOJI_PATTERN = /[\u{1F000}-\u{1FAFF}\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{2B50}\u{2B55}\u{231A}\u{231B}\u{23E9}-\u{23F3}\u{23F8}-\u{23FA}\u{25AA}\u{25AB}\u{25B6}\u{25C0}\u{25FB}-\u{25FE}\u{2934}\u{2935}\u{3030}\u{303D}\u{3297}\u{3299}\u{10000}-\u{10FFFF}]/u

const errors = []
const warnings = []

function check(ok, message) {
  if (!ok) errors.push(message)
}

// ============================================================
// PNG 只读解码（仅用于校验，不修改文件）
// ============================================================

function decodePng(file) {
  const buf = fs.readFileSync(file)
  if (buf.length < 24 || buf.subarray(0, 8).toString('latin1') !== '\x89PNG\r\n\x1a\n') {
    throw new Error(`不是有效的 PNG: ${file}`)
  }
  let off = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  const idat = []
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off)
    const type = buf.subarray(off + 4, off + 8).toString('latin1')
    const data = buf.subarray(off + 8, off + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
    off += 12 + len
  }
  return { width, height, bitDepth, colorType, raw: zlib.inflateSync(Buffer.concat(idat)) }
}

function channelsOf(colorType) {
  return { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType] || null
}

function hasAlphaChannel(colorType) {
  return colorType === 4 || colorType === 6
}

function pixelAlpha(decoded, x, y) {
  const { width, height, bitDepth, colorType, raw } = decoded
  const channels = channelsOf(colorType)
  const bytesPerChannel = bitDepth / 8
  const stride = width * channels * bytesPerChannel
  // 逐行反滤波（PNG 5 种滤波）
  const out = Buffer.alloc(height * stride)
  let prev = Buffer.alloc(stride)
  for (let row = 0; row < height; row++) {
    const filter = raw[row * (stride + 1)]
    const scanline = raw.subarray(row * (stride + 1) + 1, (row + 1) * (stride + 1))
    const target = out.subarray(row * stride, (row + 1) * stride)
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? target[i - channels] : 0
      const b = row > 0 ? prev[i] : 0
      const c = i >= channels && row > 0 ? prev[i - channels] : 0
      let v = scanline[i]
      if (filter === 1) v = (v + a) & 0xff
      else if (filter === 2) v = (v + b) & 0xff
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 0xff
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff
      }
      target[i] = v
    }
    prev = target
  }
  const alphaIndex = colorType === 4 ? 1 : colorType === 6 ? 3 : null
  if (alphaIndex === null) return null
  const px = (px, py) => out[(py * stride) + (px * channels * bytesPerChannel) + alphaIndex]
  return px(x, y)
}

function pngCornersAlpha(file) {
  try {
    const decoded = decodePng(file)
    if (!hasAlphaChannel(decoded.colorType)) return null
    const { width, height } = decoded
    return [
      pixelAlpha(decoded, 0, 0),
      pixelAlpha(decoded, width - 1, 0),
      pixelAlpha(decoded, 0, height - 1),
      pixelAlpha(decoded, width - 1, height - 1),
    ]
  } catch (err) {
    return { decodeError: err.message }
  }
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })
}

// ============================================================
// 主体
// ============================================================

if (!fs.existsSync(MANIFEST_PATH)) {
  console.error('[validate] FAIL — 缺少 manifest.json')
  process.exit(1)
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'))
const files = walk(root).map(f => path.relative(root, f).split(path.sep).join('/')).sort()

// 1) 25 个 SVG 全部存在
const svgs = files.filter(f => f.endsWith('.svg'))
check(svgs.length === 25, `SVG 数量应为 25，实际 ${svgs.length}`)

// 2) 6 张最终 PNG 全部存在（排除工作源 chroma）
const allPngs = files.filter(f => f.endsWith('.png'))
const chromaPngs = allPngs.filter(f => f.endsWith('-chroma.png'))
const finalPngs = allPngs.filter(f => !f.endsWith('-chroma.png'))
check(finalPngs.length === 6, `最终 PNG 数量应为 6，实际 ${finalPngs.length}（含工作源？${allPngs.length}）`)
for (const f of ['L3/character/game.png', 'L3/character/video.png', 'L3/character/novel.png', 'L3/character/single-image.png', 'L4/empty-library.png', 'L4/welcome-hero.png']) {
  check(files.includes(f), `最终 PNG 缺失: ${f}`)
}

// 3) + 4) manifest 列出的文件真实存在 / 不引用不存在文件
const manifestFiles = [
  ...(manifest.outputs?.svgFiles || []),
  ...(manifest.outputs?.pngCharacter || []),
  ...(manifest.outputs?.narrative || []),
  ...(manifest.workingSources?.chroma || []),
]
for (const f of manifestFiles) {
  check(files.includes(f), `manifest 引用了不存在的文件: ${f}`)
}
check(manifestFiles.length === new Set(manifestFiles).size, 'manifest 存在重复引用')

// 5) notRuntimeIntegrated === true
check(manifest.outputs?.notRuntimeIntegrated === true, 'notRuntimeIntegrated 必须为 true')

// 6) status === master-candidate-complete
check(manifest.status === 'master-candidate-complete', `status 应为 master-candidate-complete，实际 ${manifest.status}`)

// 7) SVG 危险内容（标准 SVG 命名空间不算外部 URL，检查前剥离）
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'
const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink'
for (const f of svgs) {
  const raw = fs.readFileSync(path.join(root, f), 'utf8')
  const stripped = raw.replace(SVG_NAMESPACE, '').replace(XLINK_NAMESPACE, '')
  if (FORBIDDEN_SVG_PATTERN.test(stripped)) {
    errors.push(`SVG 含危险内容: ${f}`)
  }
}

// 8) Emoji / 非必要非 BMP 符号
for (const f of svgs) {
  const raw = fs.readFileSync(path.join(root, f), 'utf8')
  if (EMOJI_PATTERN.test(raw)) errors.push(`SVG 含 Emoji/非 BMP 符号: ${f}`)
}

// 9) 旧主题固定颜色
for (const f of svgs) {
  const raw = fs.readFileSync(path.join(root, f), 'utf8').toLowerCase()
  for (const color of FORBIDDEN_COLORS) {
    if (raw.includes(color)) errors.push(`SVG 含旧主题颜色 ${color}: ${f}`)
  }
}

// 10) viewBox 检查
for (const f of svgs) {
  const raw = fs.readFileSync(path.join(root, f), 'utf8')
  const expected = (f.startsWith('L0/') || f.startsWith('L1/') || f.includes('/compact/'))
    ? '0 0 24 24'
    : '0 0 48 48'
  const actual = raw.match(/viewBox="([^"]+)"/)?.[1]
  check(actual === expected, `viewBox 不符 ${f}: 期望 ${expected}，实际 ${actual}`)
}

// 11) 5 张透明最终 PNG：Alpha 通道 + 四角透明
const transparentPngs = ['L3/character/game.png', 'L3/character/video.png', 'L3/character/novel.png', 'L3/character/single-image.png', 'L4/empty-library.png']
for (const f of transparentPngs) {
  const corners = pngCornersAlpha(path.join(root, f))
  if (corners == null) {
    errors.push(`PNG 无 Alpha 通道: ${f}`)
  } else if (corners.decodeError) {
    errors.push(`PNG 解码失败 ${f}: ${corners.decodeError}`)
  } else if (corners.some(a => a !== 0)) {
    errors.push(`PNG 四角未全部透明 ${f}: alphas=${JSON.stringify(corners)}`)
  }
}

// 12) welcome-hero.png 不透明宽屏图
{
  const f = 'L4/welcome-hero.png'
  const decoded = decodePng(path.join(root, f))
  const opaque = !hasAlphaChannel(decoded.colorType)
  const wide = decoded.width > decoded.height
  check(opaque, `welcome-hero.png 不应有 Alpha 通道（应为不透明）: colorType=${decoded.colorType}`)
  check(wide, `welcome-hero.png 应为宽屏（宽>高）: ${decoded.width}x${decoded.height}`)
}

// 13) 运行时资产集合排除所有 *-chroma.png
const runtimeAssets = [...(manifest.outputs?.pngCharacter || []), ...(manifest.outputs?.narrative || [])]
check(!runtimeAssets.some(f => f.endsWith('-chroma.png')), '运行时资产集合不得包含 *-chroma.png 工作源')
check(chromaPngs.length === 4, `工作源 chroma PNG 应为 4，实际 ${chromaPngs.length}`)
for (const f of chromaPngs) {
  check(files.includes(f), `chroma 工作源缺失: ${f}`)
}

// 14) 无 .tmp / .log / 测试产物
for (const f of files) {
  if (/\.(tmp|log|bak|orig)$/i.test(f) || f.endsWith('~') || /test-artifact/i.test(f)) {
    errors.push(`资产目录存在不应出现的文件: ${f}`)
  }
}

// 汇总
const result = {
  valid: errors.length === 0,
  status: manifest.status,
  notRuntimeIntegrated: manifest.outputs?.notRuntimeIntegrated,
  svg: svgs.length,
  finalPng: finalPngs.length,
  chromaWorkingSource: chromaPngs.length,
  pngFinal: manifest.outputs?.pngFinal,
  warnings,
  errors,
}
console.log(JSON.stringify(result, null, 2))
if (!result.valid) process.exitCode = 1
