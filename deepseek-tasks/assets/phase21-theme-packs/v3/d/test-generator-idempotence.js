'use strict'
/**
 * D 主题生成器幂等性测试。
 *
 * 流程：
 *   A. 在第一次运行前记录 6 张最终 PNG 的 SHA-256（整个测试期间必须始终不变）。
 *   B. 运行生成器第一次，记录 manifest / 25 个 SVG / 文件清单的 SHA-256 快照。
 *   C. 运行生成器第二次，再次记录全部快照。
 *   D. 断言：
 *      - 两次生成的 manifest 内容一致
 *      - 两次生成的 25 个 SVG 集合与内容一致
 *      - 6 张最终 PNG 在整个测试过程中完全不变（前后对比）
 *      - 文件总数没有漂移
 *      - 没有产生临时文件（.tmp / .log 等）
 *
 * 测试只使用内存哈希核对，不复制、不修改、不删除任何产品数据与 PNG。
 * 任一断言失败返回非零退出码。
 */

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawnSync } = require('node:child_process')

const root = __dirname
const generator = path.join(root, 'generate-d-masters.js')

const FINAL_PNGS = [
  'L3/character/game.png',
  'L3/character/video.png',
  'L3/character/novel.png',
  'L3/character/single-image.png',
  'L4/empty-library.png',
  'L4/welcome-hero.png',
]

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function walk(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })
}

function snapshot() {
  const files = walk(root).map(f => path.relative(root, f).split(path.sep).join('/')).sort()
  const svgHashes = {}
  for (const f of files) {
    if (f.endsWith('.svg')) svgHashes[f] = sha256(path.join(root, f))
  }
  return {
    fileList: files,
    fileCount: files.length,
    manifestHash: sha256(path.join(root, 'manifest.json')),
    manifestContent: fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'),
    svgHashes,
    svgCount: Object.keys(svgHashes).length,
  }
}

function runGenerator() {
  const result = spawnSync(process.execPath, [generator], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return { status: result.status, stderr: String(result.stderr || '') }
}

const failures = []
function assert(ok, message) {
  if (!ok) failures.push(message)
}

// A) 记录 PNG 初始哈希（整个测试期间必须不变）
const pngBefore = {}
for (const f of FINAL_PNGS) {
  pngBefore[f] = sha256(path.join(root, f))
}

// B) 第一次运行
const run1 = runGenerator()
assert(run1.status === 0, `生成器第一次运行退出码非 0: ${run1.status} ${run1.stderr.slice(0, 200)}`)
const state1 = snapshot()

// C) 第二次运行
const run2 = runGenerator()
assert(run2.status === 0, `生成器第二次运行退出码非 0: ${run2.status} ${run2.stderr.slice(0, 200)}`)
const state2 = snapshot()

// D) 断言
// 1) manifest 内容一致
assert(state1.manifestContent === state2.manifestContent, '两次生成的 manifest 内容不一致')
assert(state1.manifestHash === state2.manifestHash, '两次生成的 manifest SHA-256 不一致')

// 2) 25 个 SVG 集合与内容一致
assert(state1.svgCount === 25, `SVG 数量应为 25，实际 ${state1.svgCount}`)
assert(state1.svgCount === state2.svgCount, `两次生成 SVG 数量不一致: ${state1.svgCount} vs ${state2.svgCount}`)
assert(
  JSON.stringify(state1.svgHashes) === JSON.stringify(state2.svgHashes),
  '两次生成的 SVG 集合/内容不一致'
)

// 3) 6 张最终 PNG 在整个过程中完全不变
for (const f of FINAL_PNGS) {
  const after = sha256(path.join(root, f))
  assert(after === pngBefore[f], `PNG 在测试过程中发生变化: ${f}`)
}

// 4) 文件总数没有漂移
assert(state1.fileCount === state2.fileCount, `两次生成文件总数漂移: ${state1.fileCount} vs ${state2.fileCount}`)
assert(
  JSON.stringify(state1.fileList) === JSON.stringify(state2.fileList),
  '两次生成的文件清单不一致'
)

// 5) 没有产生临时文件
for (const f of state2.fileList) {
  assert(!/\.(tmp|log|bak|orig)$/i.test(f) && !f.endsWith('~'), `产生临时文件: ${f}`)
}

const report = {
  valid: failures.length === 0,
  run1Exit: run1.status,
  run2Exit: run2.status,
  svgCount: state1.svgCount,
  fileCountRun1: state1.fileCount,
  fileCountRun2: state2.fileCount,
  manifestHashRun1: state1.manifestHash,
  manifestHashRun2: state2.manifestHash,
  manifestStable: state1.manifestHash === state2.manifestHash,
  svgStable: JSON.stringify(state1.svgHashes) === JSON.stringify(state2.svgHashes),
  pngUnchanged: FINAL_PNGS.every(f => pngBefore[f] === sha256(path.join(root, f))),
  pngBefore,
  failures,
}
console.log(JSON.stringify(report, null, 2))

if (report.valid) {
  console.log('IDEMPOTENCE PASS — 连续两次生成 manifest/SVG 完全一致，6 张 PNG 全程不变')
} else {
  console.error('IDEMPOTENCE FAIL')
}
process.exitCode = report.valid ? 0 : 1
