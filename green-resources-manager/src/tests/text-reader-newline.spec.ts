/**
 * 第 20 阶段 Round 4 — 文本阅读器换行渲染测试（§15 #16）
 *
 * 覆盖：CRLF / LF / CR / 混合换行只生成一次换行；不出现双换行；
 * 连续换行保持原文；跨块 CRLF（真实主进程 chunk-reader 分页）拼接与原文一致、
 * 页面边界不产生双换行；emoji 分页不被截断。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import TextReader from '../components/TextReader.vue'
import { createTempDir, type TempDir } from './helpers/temp-dir'
import readingZhCN from '../locales/zh-CN/reading.json'

const require = createRequire(import.meta.url)
const registry = require('../../electron/services/text-session-registry')
const chunkReader = require('../../electron/services/text-chunk-reader')
const te = require('../../electron/services/text-encoding')

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  messages: { 'zh-CN': { reading: readingZhCN } },
})

interface FakeApi {
  [key: string]: ReturnType<typeof vi.fn> | undefined
}

function makeApi(overrides: Partial<Record<string, ReturnType<typeof vi.fn>>> = {}): FakeApi {
  const api: FakeApi = {
    getNovelReadingState: vi.fn(async () => ({ ok: false, code: 'NOT_FOUND' })),
    createTextSession: vi.fn(async () => ({
      ok: true, sessionId: 's1', detected: 'utf-8', encoding: 'utf-8', confidence: 'high',
      candidates: [], fileInfo: { size: 100 },
    })),
    buildTextIndex: vi.fn(async () => ({ ok: true, totalChars: 1000, lineCount: 10, anchorCount: 10 })),
    readTextChunk: vi.fn(async () => ({
      ok: true, text: '第一页', truncated: true, cursorId: 'c1',
      startAnchorRef: { anchorId: 1, sessionId: 's1' }, endAnchorRef: { anchorId: 2, sessionId: 's1' },
      operationId: 'op1',
    })),
    searchText: vi.fn(async () => ({ ok: true, matches: [], truncated: false })),
    updateNovelReadingState: vi.fn(async () => ({ ok: true })),
    closeTextSession: vi.fn(async () => ({ ok: true })),
    closeTextCursor: vi.fn(async () => ({ ok: true })),
    cancelTextOperation: vi.fn(async () => ({ ok: true })),
    readJsonFile: vi.fn(async () => ({ success: false })),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    ...overrides,
  }
  ;(window as any).electronAPI = api
  return api
}

/** 页面文本 → 预期 <br> 数量与拼接文本 */
function countBreaks(html: string): number {
  return (html.match(/<br[ >]/g) || []).length
}

async function mountReader(api: FakeApi, pageTexts: string[]) {
  let page = 0
  api.readTextChunk!.mockImplementation(async () => {
    const text = pageTexts[Math.min(page, pageTexts.length - 1)]
    page += 1
    return {
      ok: true, text, truncated: true, cursorId: 'c1',
      startAnchorRef: { anchorId: 1, sessionId: 's1' }, endAnchorRef: { anchorId: 2, sessionId: 's1' },
      operationId: 'op1',
    }
  })
  const w = mount(TextReader, {
    props: { resourceRef: { resourceType: 'novel', resourceId: 'n1' }, title: '测试' },
    global: { plugins: [i18n] },
  })
  await flushPromises()
  await new Promise((r) => setTimeout(r, 30))
  await flushPromises()
  return w
}

beforeEach(() => { /* 每用例自建 api */ })
afterEach(() => {
  ;(window as any).electronAPI = undefined
  vi.restoreAllMocks()
})

describe('混合换行只生成一次换行（组件渲染）', () => {
  it('CRLF 只生成一次换行', async () => {
    const api = makeApi()
    const w = await mountReader(api, ['第一行\r\n第二行'])
    const html = w.find('.novel-text').html()
    expect(countBreaks(html)).toBe(1)
    expect(html).not.toContain('\r\n')
    expect(w.text()).toContain('第一行')
    expect(w.text()).toContain('第二行')
  })

  it('LF 与 CR 各生成一次换行', async () => {
    const api = makeApi()
    const w = await mountReader(api, ['a\nb\rc'])
    const html = w.find('.novel-text').html()
    expect(countBreaks(html)).toBe(2)
    expect(w.find('.novel-text').text()).toBe('abc')
  })

  it('混合 CRLF/LF/CR 换行总数正确且无残留控制字符', async () => {
    const api = makeApi()
    const w = await mountReader(api, ['一\r\n二\n三\r四\r\n五'])
    const html = w.find('.novel-text').html()
    // 4 个换行序列（\r\n、\n、\r、\r\n）→ 4 次换行
    expect(countBreaks(html)).toBe(4)
    expect(w.find('.novel-text').text()).toBe('一二三四五')
  })

  it('连续换行保留原文（a\\n\\nb → 两次换行）', async () => {
    const api = makeApi()
    const w = await mountReader(api, ['a\n\nb'])
    const html = w.find('.novel-text').html()
    expect(countBreaks(html)).toBe(2)
  })

  it('空行保留（行间空行不消失）', async () => {
    const api = makeApi()
    const w = await mountReader(api, ['首行\n\n\n末行'])
    const html = w.find('.novel-text').html()
    expect(countBreaks(html)).toBe(3)
  })

  it('emoji 与增补字符分页不被截断（文本完整性）', async () => {
    const api = makeApi()
    const emoji = '前面😀后面🀄中间'
    const w = await mountReader(api, [emoji])
    expect(w.find('.novel-text').text()).toContain('😀')
    expect(w.find('.novel-text').text()).toContain('🀄')
    expect(w.find('.novel-text').text()).toBe(emoji)
  })
})

describe('跨页 CRLF（分页边界不产生双换行）', () => {
  it('上一页以 \\r 结尾、下一页以 \\n 开头 → 只渲染一次换行', async () => {
    const api = makeApi()
    const w = await mountReader(api, ['前半\r', '\n后半'])
    const html = w.find('.novel-text').html()
    expect(countBreaks(html)).toBe(1)
    expect(html).not.toContain('\r\n')
  })

  it('跨页 CRLF 后继续翻页不残留状态', async () => {
    const api = makeApi()
    const w = await mountReader(api, ['页1尾\r', '\n页2头\n页2尾', '页3'])
    // 翻到第 2 页（跨页 CRLF 合并）；[1] = 下一页（右侧）
    await w.findAll('.btn-nav')[1].trigger('click')
    await flushPromises()
    await new Promise((r) => setTimeout(r, 20))
    await flushPromises()
    const html2 = w.find('.novel-text').html()
    expect(countBreaks(html2)).toBe(1)
    // 翻到第 3 页：正常一行
    await w.findAll('.btn-nav')[1].trigger('click')
    await flushPromises()
    await new Promise((r) => setTimeout(r, 20))
    await flushPromises()
    expect(countBreaks(w.find('.novel-text').html())).toBe(0)
    expect(w.find('.novel-text').text()).toBe('页3')
  })
})

describe('真实主进程：跨窗口 CRLF 分页拼接与原文一致', () => {
  let tmp: TempDir

  beforeEach(() => {
    tmp = createTempDir()
    registry.__reset()
  })
  afterEach(() => {
    registry.__reset()
    if (tmp) tmp.cleanup()
  })

  it('CRLF 恰好横跨 128KiB 窗口边界：两页拼接 === 原文（不重不漏）', async () => {
    const WIN = 128 * 1024
    const original = 'a'.repeat(WIN - 1) + '\r\n' + 'b'.repeat(100) + '\r\n尾部'
    const filePath = tmp.writeFile('cross-crlf.txt', original)
    const sess = registry.createTextSession({
      resourceRef: { resourceType: 'novel', resourceId: 'n1' },
      encoding: 'utf-8',
      resolvePath: () => filePath,
    })
    const cursor = registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    const op1 = registry.createOperation(sess.sessionId, 'nl-1', 'read')
    const r1 = await chunkReader.readTextChunk(registry, te, {
      // maxChars 恰等于窗口 code point 数：第一页止于窗口边界（尾部 CR）
      sessionId: sess.sessionId, cursorId: cursor.cursorId, maxChars: WIN, operationId: 'nl-1',
    }).finally(() => registry.completeOperation(sess.sessionId, 'nl-1', op1))
    // 第一页以 \r 结尾（CR 被窗口边界截断）
    expect(r1.text.endsWith('\r')).toBe(true)
    const op2 = registry.createOperation(sess.sessionId, 'nl-2', 'read')
    const r2 = await chunkReader.readTextChunk(registry, te, {
      sessionId: sess.sessionId, cursorId: cursor.cursorId, maxChars: 200000, operationId: 'nl-2',
    }).finally(() => registry.completeOperation(sess.sessionId, 'nl-2', op2))
    expect(r2.text.startsWith('\n')).toBe(true)
    // 拼接与原文一致
    expect(r1.text + r2.text).toBe(original)
    // 渲染两页（组件）：跨页边界只生成一次换行
    const api = makeApi()
    const w = await mountReader(api, [r1.text, r2.text])
    await flushPromises()
    // 第 1 页：'a'*(WIN-1) + 尾部 \r → 1 次换行（该换行即跨页 CRLF 的前半）
    expect(countBreaks(w.find('.novel-text').html())).toBe(1)
    // 翻到第 2 页：开头的 \n 被跨页合并吞掉（否则会多出 1 次换行）
    await w.findAll('.btn-nav')[1].trigger('click')
    await vi.waitFor(() => expect(w.find('.novel-text').text()).toContain('b'))
    const html2 = w.find('.novel-text').html()
    // 'b'*100 + \r\n + 尾部 → 1 次换行（跨页 CRLF 的 \n 未产生双换行）
    expect(countBreaks(html2)).toBe(1)
    expect(html2).not.toContain('\r')
    registry.closeTextSession(sess.sessionId)
  })
})
