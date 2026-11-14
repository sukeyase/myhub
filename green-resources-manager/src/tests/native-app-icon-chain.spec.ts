// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import { inflateSync } from 'node:zlib'

const require = createRequire(import.meta.url)
const { resolveVideoIconPath } = require('../../electron/window/video-window')
const projectFile = (...parts: string[]) => resolve(process.cwd(), ...parts)
const readProjectText = (...parts: string[]) => readFileSync(projectFile(...parts), 'utf8')
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const requiredIconSizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]

const withTemporaryRoot = (callback: (root: string) => void): void => {
  const root = mkdtempSync(join(tmpdir(), 'grm-native-app-icon-chain-'))
  try {
    callback(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

interface DecodedPng {
  width: number
  height: number
  bitDepth: number
  colorType: number
  pixels: Buffer
}

interface IconEntry {
  width: number
  height: number
  planes: number
  bitDepth: number
  byteLength: number
  offset: number
  image: Buffer
}

function decodeRgbaPng(data: Buffer): DecodedPng {
  if (data.length < 33 || !data.subarray(0, 8).equals(pngSignature)) {
    throw new Error('Icon image is not a complete PNG stream')
  }

  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = -1
  const compressed: Buffer[] = []
  let cursor = 8
  let sawEnd = false

  while (cursor + 12 <= data.length) {
    const length = data.readUInt32BE(cursor)
    const type = data.toString('ascii', cursor + 4, cursor + 8)
    const start = cursor + 8
    const end = start + length
    if (end + 4 > data.length) throw new Error('PNG chunk extends beyond the image payload')

    if (type === 'IHDR') {
      if (length !== 13) throw new Error('PNG IHDR length is invalid')
      width = data.readUInt32BE(start)
      height = data.readUInt32BE(start + 4)
      bitDepth = data[start + 8]
      colorType = data[start + 9]
      if (data[start + 12] !== 0) throw new Error('Interlaced PNG entries are outside this icon contract')
    } else if (type === 'IDAT') {
      compressed.push(data.subarray(start, end))
    } else if (type === 'IEND') {
      sawEnd = true
      cursor = end + 4
      break
    }

    cursor = end + 4
  }

  if (!sawEnd || width < 1 || height < 1 || compressed.length === 0) {
    throw new Error('PNG is missing required image chunks')
  }
  if (bitDepth !== 8 || colorType !== 6) {
    throw new Error(`PNG must be 8-bit RGBA; found bitDepth=${bitDepth}, colorType=${colorType}`)
  }

  const bytesPerPixel = 4
  const rowBytes = width * bytesPerPixel
  const raw = inflateSync(Buffer.concat(compressed))
  if (raw.length !== (rowBytes + 1) * height) throw new Error('PNG scanline payload length is invalid')

  const pixels = Buffer.alloc(rowBytes * height)
  const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c
    const pa = Math.abs(p - a)
    const pb = Math.abs(p - b)
    const pc = Math.abs(p - c)
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
  }

  for (let y = 0; y < height; y += 1) {
    const rawRow = y * (rowBytes + 1)
    const filter = raw[rawRow]
    if (filter > 4) throw new Error(`Unsupported PNG filter ${filter}`)
    const row = y * rowBytes
    const previousRow = row - rowBytes

    for (let x = 0; x < rowBytes; x += 1) {
      const left = x >= bytesPerPixel ? pixels[row + x - bytesPerPixel] : 0
      const above = y > 0 ? pixels[previousRow + x] : 0
      const upperLeft = y > 0 && x >= bytesPerPixel ? pixels[previousRow + x - bytesPerPixel] : 0
      let predictor = 0

      if (filter === 1) predictor = left
      else if (filter === 2) predictor = above
      else if (filter === 3) predictor = Math.floor((left + above) / 2)
      else if (filter === 4) predictor = paeth(left, above, upperLeft)

      pixels[row + x] = (raw[rawRow + 1 + x] + predictor) & 0xff
    }
  }

  return { width, height, bitDepth, colorType, pixels }
}

function parseIco(data: Buffer): IconEntry[] {
  if (data.length < 6 || data.readUInt16LE(0) !== 0 || data.readUInt16LE(2) !== 1) {
    throw new Error('ICO directory signature is invalid')
  }

  const count = data.readUInt16LE(4)
  const directoryEnd = 6 + count * 16
  if (count === 0 || directoryEnd > data.length) throw new Error('ICO directory is truncated')

  const entries: IconEntry[] = []
  for (let index = 0; index < count; index += 1) {
    const start = 6 + index * 16
    const widthByte = data[start]
    const heightByte = data[start + 1]
    const width = widthByte === 0 ? 256 : widthByte
    const height = heightByte === 0 ? 256 : heightByte
    const planes = data.readUInt16LE(start + 4)
    const bitDepth = data.readUInt16LE(start + 6)
    const byteLength = data.readUInt32LE(start + 8)
    const offset = data.readUInt32LE(start + 12)
    const end = offset + byteLength

    if (data[start + 3] !== 0 || offset < directoryEnd || end > data.length || end <= offset) {
      throw new Error(`ICO entry ${index} has invalid directory metadata or bounds`)
    }

    entries.push({ width, height, planes, bitDepth, byteLength, offset, image: data.subarray(offset, end) })
  }

  const ranges = entries.map(({ offset, byteLength }) => [offset, offset + byteLength] as const).sort((a, b) => a[0] - b[0])
  for (let index = 1; index < ranges.length; index += 1) {
    if (ranges[index - 1][1] > ranges[index][0]) throw new Error('ICO image payloads overlap')
  }
  return entries
}

function inspectPixels(image: DecodedPng) {
  let alphaMin = 255
  let alphaMax = 0
  let visibleCount = 0
  let legacyYellowCount = 0
  let left = image.width
  let top = image.height
  let right = -1
  let bottom = -1

  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const offset = (y * image.width + x) * 4
      const red = image.pixels[offset]
      const green = image.pixels[offset + 1]
      const blue = image.pixels[offset + 2]
      const alpha = image.pixels[offset + 3]
      alphaMin = Math.min(alphaMin, alpha)
      alphaMax = Math.max(alphaMax, alpha)

      if (alpha === 0) continue
      visibleCount += 1
      if (red >= 160 && green >= 130 && blue <= 110 && red >= green && red - blue >= 70 && green - blue >= 40) {
        legacyYellowCount += 1
      }
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x)
      bottom = Math.max(bottom, y)
    }
  }

  if (visibleCount === 0) throw new Error('Icon image is fully transparent')
  return {
    alphaMin,
    alphaMax,
    visibleCount,
    legacyYellowCount,
    margins: { left, top, right: image.width - right - 1, bottom: image.height - bottom - 1 },
  }
}

const isLegacyYellow = (red: number, green: number, blue: number) =>
  red >= 160 && green >= 130 && blue <= 110 && red >= green && red - blue >= 70 && green - blue >= 40

describe('native application icon asset chain', () => {
  it('routes the main window, tray, renderer, favicon, and package config to the new fixed assets', () => {
    const mainWindow = readProjectText('electron', 'window', 'main-window.js')
    const videoWindow = readProjectText('electron', 'window', 'video-window.js')
    const tray = readProjectText('electron', 'tray', 'system-tray.js')
    const app = readProjectText('src', 'App.vue')
    const html = readProjectText('index.html')
    const packageConfig = JSON.parse(readProjectText('package.json')) as {
      build: { files: string[]; win: { icon: string }; mac: { icon: string }; linux: { icon: string } }
    }

    expect(mainWindow).toContain("path.join(__dirname, '../../public/app-icon.ico')")
    expect(mainWindow).toContain("path.join(appPath, 'public', 'app-icon.ico')")
    expect(tray).toContain("path.join(__dirname, '../../public/app-icon.png')")
    expect(app).toContain("return this.themeAppMarkUrl || './app-mark-generic.svg'")
    expect(html).toContain('href="./app-icon.ico"')
    expect(packageConfig.build.files).toContain('public/app-icon.ico')
    expect(packageConfig.build.files).toContain('public/app-icon.png')
    expect(packageConfig.build.files).toContain('public/app-mark-generic.svg')
    expect(packageConfig.build.win.icon).toBe('public/app-icon.ico')
    expect(packageConfig.build.mac.icon).toBe('public/app-icon.png')
    expect(packageConfig.build.linux.icon).toBe('public/app-icon.png')
    for (const asset of ['public/app-icon.ico', 'public/app-icon.png', 'public/app-mark-generic.svg']) {
      expect(packageConfig.build.files).toContain(asset)
      expect(readFileSync(projectFile(asset)).byteLength).toBeGreaterThan(0)
    }
    const retiredNames = [
      ['butter', '-icon', '.ico'],
      ['butter', '-icon', '.png'],
      ['hide', '-icon', '.png'],
      ['butter', '-logo', '.svg'],
      ['butter', '-logo', '.png'],
    ].map((parts) => parts.join(''))
    const scopedSources = [mainWindow, videoWindow, tray, app, html, readProjectText('package.json'), readProjectText('electron', 'ipc', 'system-handlers.js')]
    for (const retiredName of retiredNames) {
      for (const source of scopedSources) expect(source).not.toContain(retiredName)
    }
  })

  it('routes system and tray notifications through the shared generic PNG', () => {
    const systemHandlers = readProjectText('electron', 'ipc', 'system-handlers.js')
    const notificationIconLine = systemHandlers.split(/\r?\n/).find((line) => line.includes('const iconPath = path.join'))
    expect(notificationIconLine).toMatch(/path\.join\(__dirname,\s*['"]\.\.\/\.\.\/public\/app-icon\.png['"]\)/)
    const tray = readProjectText('electron', 'tray', 'system-tray.js')
    expect(tray).toMatch(/const iconPath = path\.join\(__dirname,\s*['"]\.\.\/\.\.\/public\/app-icon\.png['"]\)/)
    const showBalloon = tray.slice(tray.indexOf('function displayBalloon('), tray.indexOf('function registerIpcHandlers('))
    expect(showBalloon).toMatch(/icon:\s*nativeImage\.createFromPath\(iconPath\)/)
  })

  it('classifies the known yellow legacy pixel as disallowed', () => {
    expect(isLegacyYellow(252, 223, 95)).toBe(true)
    expect(isLegacyYellow(91, 138, 147)).toBe(false)
    expect(isLegacyYellow(153, 126, 85)).toBe(false)
  })

  it('provides a transparent 1024 px RGBA renderer fallback with balanced margins', () => {
    const image = decodeRgbaPng(readFileSync(projectFile('public', 'app-icon.png')))
    const facts = inspectPixels(image)
    const minMargin = Math.floor(image.width * 0.08)
    const maxImbalance = Math.ceil(image.width * 0.08)

    expect(image.width).toBe(1024)
    expect(image.height).toBe(1024)
    expect(image.bitDepth).toBe(8)
    expect(image.colorType).toBe(6)
    expect(facts.alphaMin).toBe(0)
    expect(facts.alphaMax).toBe(255)
    expect(facts.margins.left).toBeGreaterThanOrEqual(minMargin)
    expect(facts.margins.top).toBeGreaterThanOrEqual(minMargin)
    expect(facts.margins.right).toBeGreaterThanOrEqual(minMargin)
    expect(facts.margins.bottom).toBeGreaterThanOrEqual(minMargin)
    expect(Math.abs(facts.margins.left - facts.margins.right)).toBeLessThanOrEqual(maxImbalance)
    expect(Math.abs(facts.margins.top - facts.margins.bottom)).toBeLessThanOrEqual(maxImbalance)
  })

  it('contains independent 32-bit RGBA PNG entries for every required Windows size', () => {
    const entries = parseIco(readFileSync(projectFile('public', 'app-icon.ico')))
    const sizes = entries.map(({ width, height }) => `${width}x${height}`).sort()
    const expectedSizes = requiredIconSizes.map((size) => `${size}x${size}`).sort()
    const payloads = new Set(entries.map(({ image }) => image.toString('base64')))

    expect(entries).toHaveLength(requiredIconSizes.length)
    expect(sizes).toEqual(expectedSizes)
    expect(payloads.size).toBe(entries.length)

    for (const entry of entries) {
      const png = decodeRgbaPng(entry.image)
      const facts = inspectPixels(png)
      const minMargin = Math.floor(entry.width * 0.08)
      const maxImbalance = Math.ceil(entry.width * 0.08)

      expect(entry.width).toBe(entry.height)
      expect(entry.planes).toBe(1)
      expect(entry.bitDepth).toBe(32)
      expect(png.width).toBe(entry.width)
      expect(png.height).toBe(entry.height)
      expect(png.bitDepth).toBe(8)
      expect(png.colorType).toBe(6)
      expect(facts.alphaMin).toBe(0)
      expect(facts.alphaMax).toBe(255)
      const margins = facts.margins
      const hasMinimumMargins = Object.values(margins).every((margin) => margin >= minMargin)
      const isBalanced =
        Math.abs(margins.left - margins.right) <= maxImbalance &&
        Math.abs(margins.top - margins.bottom) <= maxImbalance

      if (!hasMinimumMargins || !isBalanced) {
        throw new Error(
          `ICO frame ${entry.width}x${entry.height} alpha margin contract failed: ` +
          `left=${margins.left}px, top=${margins.top}px, right=${margins.right}px, bottom=${margins.bottom}px; ` +
          `expected each margin >=${minMargin}px and opposing imbalance <=${maxImbalance}px`,
        )
      }
    }
  })

  it('rejects the legacy yellow-dominant palette in the fallback and every ICO entry', () => {
    const images = [
      decodeRgbaPng(readFileSync(projectFile('public', 'app-icon.png'))),
      ...parseIco(readFileSync(projectFile('public', 'app-icon.ico'))).map(({ image }) => decodeRgbaPng(image)),
    ]

    for (const image of images) {
      const facts = inspectPixels(image)
      expect(facts.visibleCount).toBeGreaterThan(0)
      expect(facts.legacyYellowCount / facts.visibleCount).toBeLessThan(0.01)
    }
  })
})

describe('video window icon path resolution', () => {
  it('uses public/app-icon.ico in development', () => {
    withTemporaryRoot((root) => {
      const iconPath = join(root, 'public', 'app-icon.ico')
      mkdirSync(join(root, 'public'), { recursive: true })
      writeFileSync(iconPath, 'synthetic-development-icon')

      expect(resolveVideoIconPath(true, root)).toBe(iconPath)
    })
  })

  it('prefers the Vite dist root icon in production when both candidates exist', () => {
    withTemporaryRoot((root) => {
      const distIconPath = join(root, 'dist', 'app-icon.ico')
      const packagedIconPath = join(root, 'public', 'app-icon.ico')
      mkdirSync(join(root, 'dist'), { recursive: true })
      mkdirSync(join(root, 'public'), { recursive: true })
      writeFileSync(distIconPath, 'synthetic-dist-icon')
      writeFileSync(packagedIconPath, 'synthetic-packaged-icon')

      expect(resolveVideoIconPath(false, root)).toBe(distIconPath)
    })
  })

  it('falls back to public/app-icon.ico in production when dist has no icon', () => {
    withTemporaryRoot((root) => {
      const packagedIconPath = join(root, 'public', 'app-icon.ico')
      mkdirSync(join(root, 'public'), { recursive: true })
      writeFileSync(packagedIconPath, 'synthetic-packaged-icon')

      expect(resolveVideoIconPath(false, root)).toBe(packagedIconPath)
    })
  })

  it('returns an empty path when no current icon exists', () => {
    withTemporaryRoot((root) => {
      expect(resolveVideoIconPath(false, root)).toBe('')
    })
  })
})

describe('renderer favicon file URL resolution', () => {
  it('resolves the relative favicon beside the packaged index.html', () => {
    const html = readProjectText('index.html')
    const faviconHref = html.match(/<link\b[^>]*\brel="icon"[^>]*\bhref="([^"]+)"/i)?.[1]
    expect(faviconHref).toBe('./app-icon.ico')
    if (!faviconHref) throw new Error('index.html must declare the relative app icon')

    withTemporaryRoot((root) => {
      const distDirectory = join(root, 'dist')
      const indexPath = join(distDirectory, 'index.html')
      const iconPath = join(distDirectory, 'app-icon.ico')
      mkdirSync(distDirectory, { recursive: true })
      writeFileSync(indexPath, html)
      writeFileSync(iconPath, 'synthetic-renderer-icon')

      const resolvedIconPath = fileURLToPath(new URL(faviconHref, pathToFileURL(indexPath)))
      expect(resolvedIconPath).toBe(iconPath)
      expect(existsSync(resolvedIconPath)).toBe(true)
    })
  })
})
