/**
 * 第 20 阶段 Round 4 — TextReader 组件测试（§15 #15）
 *
 * 覆盖（真实 TextReader 挂载 + 真实 useTextReading + 可控假 electronAPI）：
 * 分块渲染；上一页/下一页；快速翻页旧结果丢弃；编码菜单与 explicit-encoding-change
 * 分派；FILE_CHANGED 恢复选项（recoveryAction reset/keep-percentage）；
 * explicit-reset；搜索与跳转；错误展示；卸载 flush/cancel/close cursor/session；
 * 不接收 resolvedPath/filePath；组件复用 setProps 切换恰好一次 switchResource；
 * close 保存失败后 error 保留。
 * 并发正确性全部用 deferred Promise 显式控制；异步完成用 vi.waitFor 轮询，无固定 sleep。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import TextReader from '../components/TextReader.vue'
import TextEncodingPicker from '../components/TextEncodingPicker.vue'
import readingZhCN from '../locales/zh-CN/reading.json'
import { textBookmarkKey, TEXT_BOOKMARK_LIMIT } from '../utils/textReaderLocal'

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  messages: { 'zh-CN': { reading: readingZhCN } },
})

/** 可控延迟 promise（并发正确性由显式 resolve 驱动） */
function deferred<T = unknown>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function makeState(overrides: Record<string, unknown> = {}) {
  return {
    readProgress: 0, currentPage: 0, currentChapter: 0, readTime: 0,
    totalWords: 0, totalChars: 0, encoding: 'auto', textFileFingerprint: null,
    ...overrides,
  }
}

interface Api {
  [key: string]: ReturnType<typeof vi.fn>
}

function makeApi(): Api {
  return {
    getNovelReadingState: vi.fn(async () => ({ ok: false, code: 'NOT_FOUND' })),
    createTextSession: vi.fn(async () => ({
      ok: true, sessionId: 's1', detected: 'utf-8', encoding: 'utf-8', confidence: 'high',
      candidates: [{ encoding: 'utf-8', score: 90, preview: '预览' }], fileInfo: { size: 100 },
    })),
    buildTextIndex: vi.fn(async () => ({ ok: true, totalChars: 1000, lineCount: 10, anchorCount: 10 })),
    readTextChunk: vi.fn(async () => ({
      ok: true, text: '第一页', truncated: true, cursorId: 'c1',
      startAnchorRef: { anchorId: 1, sessionId: 's1' }, endAnchorRef: { anchorId: 2, sessionId: 's1' },
      operationId: 'op1',
    })),
    searchText: vi.fn(async () => ({ ok: true, matches: [], truncated: false })),
    updateNovelReadingState: vi.fn(async () => ({ ok: true, state: makeState() })),
    closeTextSession: vi.fn(async () => ({ ok: true })),
    closeTextCursor: vi.fn(async () => ({ ok: true })),
    cancelTextOperation: vi.fn(async () => ({ ok: true })),
    readJsonFile: vi.fn(async () => ({ success: false })),
    writeJsonFile: vi.fn(async () => ({ success: true })),
  }
}

function installApi(api: Api) {
  ;(window as any).electronAPI = api
}

/** 等待组件 open 完成（成功或失败都置 loading=false，轮询代替固定 sleep） */
async function waitOpen(w: any): Promise<void> {
  await vi.waitFor(() => {
    expect(w.vm.reading.loading.value).toBe(false)
  })
}

async function mountReader(api: Api) {
  installApi(api)
  const w = mount(TextReader, {
    props: { resourceRef: { resourceType: 'novel', resourceId: 'n1' }, title: '测试小说' },
    global: { plugins: [i18n] },
  })
  await flushPromises()
  await waitOpen(w)
  return w
}

/** 连续翻页序列（保留 cursorId 语义） */
function pageSequence(texts: string[], cursorBase = 'c') {
  let i = 0
  return vi.fn(async (input: Record<string, unknown>) => {
    const text = texts[Math.min(i, texts.length - 1)]
    i += 1
    return {
      ok: true, text, truncated: true,
      cursorId: input.cursorId || `${cursorBase}${i}`,
      startAnchorRef: { anchorId: 100 + i, sessionId: 's1' },
      endAnchorRef: { anchorId: 200 + i, sessionId: 's1' },
      operationId: input.operationId,
    }
  })
}

/** 锚点感知分页（上一页 anchorId 回溯返回对应页） */
function anchoredPages(pages: Array<{ anchorId: number; text: string }>) {
  let seq = 0
  return vi.fn(async (input: Record<string, unknown>) => {
    if (typeof input.anchorId === 'number') {
      const hit = pages.find((p) => p.anchorId === input.anchorId)
      if (hit) {
        return {
          ok: true, text: hit.text, truncated: true,
          cursorId: input.cursorId || `c${hit.anchorId}`,
          startAnchorRef: { anchorId: hit.anchorId, sessionId: 's1' },
          endAnchorRef: { anchorId: hit.anchorId + 1000, sessionId: 's1' },
          operationId: input.operationId,
        }
      }
    }
    const page = pages[Math.min(seq, pages.length - 1)]
    seq += 1
    return {
      ok: true, text: page.text, truncated: true,
      cursorId: input.cursorId || `c${page.anchorId}`,
      startAnchorRef: { anchorId: page.anchorId, sessionId: 's1' },
      endAnchorRef: { anchorId: page.anchorId + 1000, sessionId: 's1' },
      operationId: input.operationId,
    }
  })
}

afterEach(() => {
  ;(window as any).electronAPI = undefined
  vi.restoreAllMocks()
})

describe('TXT 书签存储', () => {
  const key = textBookmarkKey({ resourceType: 'novel', resourceId: 'n1' })
  const position = { charOffset: 10, size: 100, mtimeMs: 12, encoding: 'utf-8' }
  const entry = { label: '旧版书签', position }

  async function openContents(api: Api) {
    const w = await mountReader(api)
    await w.get('button[aria-controls*="contents"]').trigger('click')
    await flushPromises()
    return w
  }

  function bookmarkApi() {
    const api = makeApi()
    api.scanTextChapters = vi.fn(async (options: { bookmarkAnchorId?: number }) =>
      options.bookmarkAnchorId ? { ok: true, savedBookmark: position } : { ok: true, chapters: [] })
    return api
  }

  afterEach(() => localStorage.removeItem(key))

  it('写入拒绝后保留原页书签，等存储恢复后可以重试', async () => {
    const api = bookmarkApi()
    api.readTextChunk = pageSequence(['原页正文', '下一页正文'])
    const w = await openContents(api)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Storage quota exceeded', 'QuotaExceededError')
    })
    await w.get('.reader-contents button').trigger('click')
    await flushPromises()
    expect(w.get('.reader-contents [role="status"]').text()).toContain('无法保存书签')
    expect(w.find('.bookmark-list').exists()).toBe(false)
    expect(localStorage.getItem(key)).toBeNull()
    write.mockRestore()

    await (w.vm as any).reading.nextPage()
    await flushPromises()
    expect(w.get('.novel-text').text()).toContain('下一页正文')
    expect(w.get('.reader-contents button').text()).toBe('重试添加书签')
    await w.get('.reader-contents button').trigger('click')
    await flushPromises()
    expect(w.get('.reader-contents [role="status"]').text()).toBe('已保存当前页书签')
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual([{ label: '原页正文', position }])
    expect(api.scanTextChapters.mock.calls.filter(([options]) => options.bookmarkAnchorId)).toHaveLength(1)
    w.unmount()
  })

  it.each([false, true])('拒绝移除时保留原书签，恢复后可重试（保留其他条目：%s）', async (keepOthers) => {
    const other = { label: '其他书签', position: { ...position, charOffset: 20 } }
    const original = keepOthers ? [entry, other] : [entry]
    localStorage.setItem(key, JSON.stringify(original))
    const w = await openContents(bookmarkApi())
    const write = vi.spyOn(localStorage, keepOthers ? 'setItem' : 'removeItem').mockImplementationOnce(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })
    const remove = () => w.get('button[aria-label="移除书签：旧版书签"]').trigger('click')
    await remove()
    expect(w.get('.reader-contents [role="status"]').text()).toContain('无法移除书签')
    expect(w.get('.bookmark-list').text()).toContain('旧版书签')
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(original)
    write.mockRestore()

    await remove()
    expect(w.get('.reader-contents [role="status"]').text()).toBe('已移除书签')
    expect(w.text()).not.toContain('旧版书签')
    expect(localStorage.getItem(key)).toBe(keepOthers ? JSON.stringify([other]) : null)
    w.unmount()
  })

  it.each([true, false])('保留旧版列表并拒绝重复或超额添加（重复：%s）', async (duplicate) => {
    const original = Array.from({ length: TEXT_BOOKMARK_LIMIT }, (_, index) => ({
      ...entry, position: { ...position, charOffset: duplicate ? index : 100 + index },
    }))
    localStorage.setItem(key, JSON.stringify(original))
    const w = await openContents(bookmarkApi())
    await w.get('.reader-contents button').trigger('click')
    await flushPromises()
    expect(w.get('.reader-contents [role="status"]').text()).toBe(duplicate ? '当前位置已添加书签' : '书签已达 100 条')
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(original)
    w.unmount()
  })
})

describe('挂载与分块渲染', () => {
  it('真实组件挂载：分块文本渲染且不整文件加载', async () => {
    const api = makeApi()
    api.readTextChunk = pageSequence(['第一页内容\r\n第二行'])
    const w = await mountReader(api)
    expect(w.find('.novel-text').text()).toContain('第一页内容')
    // 不调用旧整文件读取 API
    expect((api as Record<string, unknown>).readTextFile).toBeUndefined()
    expect(w.find('.text-line').exists()).toBe(true)
  })

  it('组件 props 不含 resolvedPath/filePath（不接收临时路径）', async () => {
    const api = makeApi()
    const w = await mountReader(api)
    const props = w.props()
    expect('filePath' in props).toBe(false)
    expect('resolvedPath' in props).toBe(false)
    expect('resourceRef' in props).toBe(true)
  })
})

describe('上一页与下一页', () => {
  it('下一页复用 cursor 续读；上一页按锚点回溯', async () => {
    const api = makeApi()
    api.readTextChunk = anchoredPages([
      { anchorId: 100, text: '页1' },
      { anchorId: 101, text: '页2' },
      { anchorId: 102, text: '页3' },
    ])
    const w = await mountReader(api)
    expect(w.find('.novel-text').text()).toBe('页1')
    const nextBtn = w.findAll('.btn-nav')[1]
    await nextBtn.trigger('click')
    await vi.waitFor(() => expect(w.find('.novel-text').text()).toBe('页2'))
    // 上一页（[0] 为上一页按钮）
    await w.findAll('.btn-nav')[0].trigger('click')
    await vi.waitFor(() => expect(w.find('.novel-text').text()).toBe('页1'))
    // 读调用含 cursorId 续读与 anchorId 回溯
    const reads = api.readTextChunk.mock.calls.map((c) => c[0] as Record<string, unknown>)
    expect(reads[1].cursorId).toBeTruthy()
    const last = reads[reads.length - 1]
    expect(typeof last.anchorId).toBe('number')
    expect(last.anchorId).toBe(100) // 回溯到第 1 页起点
  })
})

describe('快速翻页：旧结果丢弃（deferred 驱动）', () => {
  it('快速连续翻页后只显示最新页（旧 operation 取消 + 晚到结果丢弃）', async () => {
    const api = makeApi()
    let calls = 0
    api.readTextChunk = vi.fn(async (input: Record<string, unknown>) => {
      calls += 1
      return {
        ok: true, text: calls === 1 ? '第1页' : '第3页', truncated: true, cursorId: input.cursorId || `c${calls}`,
        startAnchorRef: { anchorId: 100 + calls, sessionId: 's1' }, endAnchorRef: { anchorId: 200 + calls, sessionId: 's1' },
        operationId: input.operationId,
      }
    })
    const w = await mountReader(api)
    const reading: any = w.vm.reading
    // 第一次翻页挂起（deferred 显式控制）
    const slow = deferred<unknown>()
    api.readTextChunk.mockImplementationOnce(() => slow.promise)
    const p1 = reading.nextPage()
    expect(reading.loading.value).toBe(true) // beginNavigation 同步置 loading
    // 第二次翻页立即完成（快速翻页：取消旧 op，立即发起新请求）
    const p2 = reading.nextPage()
    await p2
    expect(w.find('.novel-text').text()).toBe('第3页')
    expect(api.cancelTextOperation).toHaveBeenCalled()
    // 晚到结果显式到达 → 被丢弃，不覆盖
    slow.resolve({
      ok: true, text: '第2页（晚到）', truncated: true, cursorId: 'cx',
      startAnchorRef: { anchorId: 500, sessionId: 's1' }, endAnchorRef: { anchorId: 501, sessionId: 's1' },
      operationId: 'op-old',
    })
    await p1
    await flushPromises()
    expect(w.find('.novel-text').text()).toBe('第3页')
  })
})

describe('编码菜单与 explicit-encoding-change', () => {
  it('编码切换走 explicit-encoding-change（新 sessionId + token）', async () => {
    const api = makeApi()
    api.createTextSession = vi.fn(async (input: Record<string, unknown>) => {
      const enc = (input.encoding as string) || 'utf-8'
      return {
        ok: true, sessionId: enc === 'utf-8' ? 's1' : 's2',
        detected: enc, encoding: enc, confidence: 'high',
        candidates: [], fileInfo: { size: 100 },
        // 持久化编码不同 → 签发 encodingChangeToken
        encodingChangeToken: enc === 'gb18030' ? 'ec-token-1' : undefined,
      }
    })
    const w = await mountReader(api)
    // 打开编码菜单
    const tools = w.findAll('.btn-tool')
    await tools[tools.length - 1].trigger('click')
    expect(w.findComponent(TextEncodingPicker).exists()).toBe(true)
    // 选择 GB18030
    const select = w.find('.picker-select')
    await select.setValue('gb18030')
    await flushPromises()
    // 等待编码切换完成（session 变为 s2）
    await vi.waitFor(() => expect(w.vm.reading.sessionId.value).toBe('s2'))
    // explicit-encoding-change 分派：mode + token + 签发 token 的新 sessionId（问题 2）
    const updates = api.updateNovelReadingState.mock.calls.map((c) => c[0] as Record<string, unknown>)
    const encUpdate = updates.find((u) => u.mode === 'explicit-encoding-change')
    expect(encUpdate).toBeTruthy()
    expect(encUpdate!.encodingChangeToken).toBe('ec-token-1')
    expect(encUpdate!.sessionId).toBe('s2') // token.ownerSessionId = 新 session
    // 成功后旧 session 关闭（closeTextSession 参数 's1'）
    expect(api.closeTextSession).toHaveBeenCalled()
    // 重建后按原百分比重新定位（charOffset 读取）
    const reads = api.readTextChunk.mock.calls
    expect(reads[reads.length - 1][0].charOffset).toBeTypeOf('number')
  })

  it('编码菜单展示当前编码/检测/候选/置信度', async () => {
    const api = makeApi()
    const w = await mountReader(api)
    const tools = w.findAll('.btn-tool')
    await tools[tools.length - 1].trigger('click')
    const picker = w.findComponent(TextEncodingPicker)
    expect(picker.props('currentEncoding')).toBe('utf-8')
    expect(picker.props('detected')).toBe('utf-8')
    expect(picker.props('confidence')).toBe('high')
    expect(picker.props('candidates').length).toBeGreaterThan(0)
    // 白名单编码可见（UTF-8 / UTF-16LE / GB18030 / Big5 / Shift-JIS）
    const options = picker.findAll('option').map((o) => o.attributes('value'))
    expect(options).toContain('utf-8')
    expect(options).toContain('utf-16le')
    expect(options).toContain('utf-16be')
    expect(options).toContain('gb18030')
    expect(options).toContain('big5')
    expect(options).toContain('shift_jis')
  })
})

describe('FILE_CHANGED 恢复选项与 recoveryAction', () => {
  it('SESSION_STALE → 三选恢复对话框；keep-percentage 分派正确', async () => {
    const api = makeApi()
    api.readTextChunk = vi.fn(async (input: Record<string, unknown>) => {
      if (input.anchorId || input.cursorId) {
        return { ok: false, code: 'SESSION_STALE', recoveryToken: 'rt-keep' }
      }
      return {
        ok: true, text: '第一页', truncated: true, cursorId: 'c1',
        startAnchorRef: { anchorId: 1, sessionId: 's1' }, endAnchorRef: { anchorId: 2, sessionId: 's1' },
        operationId: input.operationId,
      }
    })
    const w = await mountReader(api)
    // 触发下一页 → SESSION_STALE
    await w.findAll('.btn-nav')[1].trigger('click')
    await vi.waitFor(() => expect(w.find('.file-changed-dialog').exists()).toBe(true))
    // 恢复对话框出现，含三选项
    const buttons = w.findAll('.btn-recovery').map((b) => b.text())
    expect(buttons).toContain('从头开始')
    expect(buttons).toContain('保持百分比')
    expect(buttons).toContain('取消')
    // 保持百分比 → file-change-recovery + recoveryAction=keep-percentage + recoveryToken
    await w.findAll('.btn-recovery')[1].trigger('click')
    await vi.waitFor(() => {
      const updates = api.updateNovelReadingState.mock.calls.map((c) => c[0] as Record<string, unknown>)
      expect(updates.some((u) => u.mode === 'file-change-recovery')).toBe(true)
    })
    const updates = api.updateNovelReadingState.mock.calls.map((c) => c[0] as Record<string, unknown>)
    const recovery = updates.find((u) => u.mode === 'file-change-recovery')
    expect(recovery!.recoveryAction).toBe('keep-percentage')
    expect(recovery!.recoveryToken).toBe('rt-keep')
  })

  it('从头开始（reset）→ recoveryAction=reset；恢复成功后重建 session', async () => {
    const api = makeApi()
    let stale = false
    api.readTextChunk = vi.fn(async (input: Record<string, unknown>) => {
      if (stale && !input.anchorId) {
        return { ok: false, code: 'SESSION_STALE', recoveryToken: 'rt-reset' }
      }
      return {
        ok: true, text: '页面', truncated: true, cursorId: 'c1',
        startAnchorRef: { anchorId: 1, sessionId: 's1' }, endAnchorRef: { anchorId: 2, sessionId: 's1' },
        operationId: input.operationId,
      }
    })
    api.getNovelReadingState = vi.fn(async () => ({
      ok: true, state: makeState({ readProgress: 30, encoding: 'utf-8', textFileFingerprint: { size: 10, mtimeMs: 1 } }),
    }))
    api.createTextSession = vi.fn(async () => ({
      ok: true, sessionId: 's-new', detected: 'utf-8', encoding: 'utf-8', confidence: 'high', candidates: [], fileInfo: { size: 100 },
    }))
    const w = await mountReader(api)
    stale = true
    // 恢复成功后（updateNovelReadingState ok）→ 重建 session
    api.updateNovelReadingState = vi.fn(async () => ({ ok: true, state: makeState({ readProgress: 0, encoding: 'utf-8' }) }))
    // 触发下一页 → SESSION_STALE → 恢复对话框
    await w.findAll('.btn-nav')[1].trigger('click')
    await vi.waitFor(() => expect(w.find('.file-changed-dialog').exists()).toBe(true))
    await w.findAll('.btn-recovery')[0].trigger('click')
    await vi.waitFor(() => expect(w.vm.reading.sessionId.value).toBe('s-new'))
    const updates = api.updateNovelReadingState.mock.calls.map((c) => c[0] as Record<string, unknown>)
    const recovery = updates.find((u) => u.mode === 'file-change-recovery')
    expect(recovery!.recoveryAction).toBe('reset')
    expect(recovery!.recoveryToken).toBe('rt-reset')
    // 重建 session（createTextSession 再次被调用，新 sessionId）
    expect(api.createTextSession).toHaveBeenCalled()
    expect(w.vm.reading.sessionId.value).toBe('s-new')
  })
})

describe('explicit-reset（从头阅读）', () => {
  it('从头阅读按钮 → explicit-reset + reset=true', async () => {
    const api = makeApi()
    api.getNovelReadingState = vi.fn(async () => ({
      ok: true, state: makeState({ readProgress: 50, encoding: 'utf-8' }),
    }))
    const w = await mountReader(api)
    // 从头阅读按钮（工具栏第 2 个 btn-tool）
    await w.findAll('.btn-tool')[1].trigger('click')
    await vi.waitFor(() => {
      const updates = api.updateNovelReadingState.mock.calls.map((c) => c[0] as Record<string, unknown>)
      expect(updates.some((u) => u.mode === 'explicit-reset')).toBe(true)
    })
    const updates = api.updateNovelReadingState.mock.calls.map((c) => c[0] as Record<string, unknown>)
    const reset = updates.find((u) => u.mode === 'explicit-reset')
    expect(reset!.reset).toBe(true)
    // 重置后从 charOffset 0 重新定位（等待 restart 的读取发生）
    await vi.waitFor(() => {
      const reads = api.readTextChunk.mock.calls
      expect(reads[reads.length - 1][0].charOffset).toBe(0)
    })
  })
})

describe('搜索与跳转', () => {
  it('搜索 → searchText；点击结果 → anchorId 跳转', async () => {
    const api = makeApi()
    api.searchText = vi.fn(async () => ({
      ok: true, matches: [
        { text: '关键词', charOffset: 300, line: 3, column: 1, anchorRef: { anchorId: 42, sessionId: 's1' } },
      ], truncated: false,
    }))
    const w = await mountReader(api)
    // 打开搜索面板并搜索
    await w.findAll('.btn-tool')[0].trigger('click')
    const input = w.find('.search-input')
    await input.setValue('关键词')
    await w.find('.search-input-row .btn-tool').trigger('click')
    await vi.waitFor(() => expect(w.find('.search-result-item').exists()).toBe(true))
    expect(api.searchText).toHaveBeenCalled()
    // 点击结果 → anchorId 跳转
    await w.find('.search-result-item').trigger('click')
    await vi.waitFor(() => {
      const reads = api.readTextChunk.mock.calls
      expect(reads[reads.length - 1][0].anchorId).toBe(42)
    })
  })
})

describe('错误展示', () => {
  it('创建 session 失败（DECODE_FAILED）→ 可理解错误 + 候选编码提示', async () => {
    const api = makeApi()
    api.createTextSession = vi.fn(async () => ({
      ok: false, code: 'DECODE_FAILED', message: 'decode error detail',
    }))
    const w = await mountReader(api)
    expect(w.find('.error-content').exists()).toBe(true)
    // 不暴露原始异常/路径
    expect(w.text()).not.toContain('decode error detail')
    // 展示候选编码选择器（重新选择编码重试）
    expect(w.find('.error-encoding-picker').exists()).toBe(true)
  })

  it('读取失败错误不泄露内部细节', async () => {
    const api = makeApi()
    api.readTextChunk = vi.fn(async () => ({ ok: false, code: 'READ_FAILED', message: 'C:\\secret\\path' }))
    const w = await mountReader(api)
    await w.findAll('.btn-nav')[1].trigger('click')
    await vi.waitFor(() => expect(w.find('.error-content').exists()).toBe(true))
    expect(w.text()).not.toContain('secret')
  })
})

describe('组件复用：resourceRef 切换（问题 4）', () => {
  it('setProps n1→n2 恰好一次 switchResource；重复 setProps 同资源不重复', async () => {
    const api = makeApi()
    api.readTextChunk = pageSequence(['n1页', 'n2页'])
    const w = await mountReader(api)
    expect(api.createTextSession).toHaveBeenCalledTimes(1) // 初始 open 1 次
    // 切换资源 n1 → n2
    await w.setProps({ resourceRef: { resourceType: 'novel', resourceId: 'n2' } })
    await flushPromises()
    // 恰好一次 switchResource：createTextSession 第 2 次、且 resourceId=n2
    await vi.waitFor(() => expect(api.createTextSession).toHaveBeenCalledTimes(2))
    const calls = api.createTextSession.mock.calls.map((c) => c[0] as Record<string, unknown>)
    expect(calls[1].resourceRef).toEqual({ resourceType: 'novel', resourceId: 'n2' })
    // switch 关闭旧 session 恰好 1 次
    await vi.waitFor(() => expect(api.closeTextSession).toHaveBeenCalledTimes(1))
    // 重复 setProps 相同资源（不同对象引用）→ 不触发额外 switch
    await w.setProps({ resourceRef: { resourceType: 'novel', resourceId: 'n2' } })
    await flushPromises()
    await Promise.resolve()
    expect(api.createTextSession).toHaveBeenCalledTimes(2)
    expect(api.closeTextSession).toHaveBeenCalledTimes(1)
    // 再次切换 n2 → n1 会再次 switch
    await w.setProps({ resourceRef: { resourceType: 'novel', resourceId: 'n1' } })
    await flushPromises()
    await vi.waitFor(() => expect(api.createTextSession).toHaveBeenCalledTimes(3))
    // 等待 switch 完全结束再卸载，避免异步在 afterEach 清空 electronAPI 后继续调用
    await vi.waitFor(() => expect(w.vm.reading.loading.value).toBe(false))
    await w.unmount()
    await flushPromises()
  })
})

describe('卸载清理', () => {
  it('does not create an orphan text session when settings resolve after the reader closes', async () => {
    const api = makeApi()
    const settings = deferred<{ ok: true; settings: Record<string, unknown> }>()
    api.sqliteGetSettings = vi.fn(() => settings.promise)
    installApi(api)
    const reader = mount(TextReader, {
      props: { resourceRef: { resourceType: 'novel', resourceId: 'n1' }, title: '测试小说' },
      global: { plugins: [i18n] },
    })

    await vi.waitFor(() => expect(api.sqliteGetSettings).toHaveBeenCalledOnce())
    expect(api.createTextSession).not.toHaveBeenCalled()
    reader.unmount()
    settings.resolve({ ok: true, settings: {} })
    await flushPromises()

    expect(api.createTextSession).not.toHaveBeenCalled()
  })

  it('卸载时 flush + cancel + close cursor + close session', async () => {
    const api = makeApi()
    api.readTextChunk = pageSequence(['页1'])
    const w = await mountReader(api)
    // 触发一次进度保存（翻页）
    await (w.vm as any).reading.nextPage()
    await vi.waitFor(() => expect(api.updateNovelReadingState.mock.calls.length).toBeGreaterThan(0))
    w.unmount()
    await vi.waitFor(() => expect(api.closeTextCursor).toHaveBeenCalled())
    // close cursor + close session + cancel operation
    expect(api.closeTextSession).toHaveBeenCalled()
    expect(api.cancelTextOperation).toHaveBeenCalled()
  })

  it('n1→n2 首次 SAVE_FAILED；随后再次请求 n2 真实执行第二次切换（v4 重试）', async () => {
    const api = makeApi()
    let failSaves = true
    api.updateNovelReadingState = vi.fn(async () => {
      if (failSaves) return { ok: false, code: 'SAVE_FAILED' }
      return { ok: true, state: makeState() }
    })
    const w = await mountReader(api)
    // 首次切 n2 → 旧资源 flush 失败 → 中止
    await w.setProps({ resourceRef: { resourceType: 'novel', resourceId: 'n2' } })
    await vi.waitFor(() => expect(api.closeTextSession.mock.calls.length).toBeGreaterThan(0))
    await flushPromises()
    const sessionsAfterFirstFail = api.createTextSession.mock.calls.length
    expect((w.vm as any).reading.error.value?.code).toBe('SAVE_FAILED')
    expect((w.vm as any).reading.sessionId.value).toBeNull()
    // 保存恢复成功后，再次请求同一 n2 → 必须真实执行第二次切换
    failSaves = false
    await w.setProps({ resourceRef: { resourceType: 'novel', resourceId: 'n2' } })
    await vi.waitFor(() => expect(api.createTextSession.mock.calls.length).toBeGreaterThan(sessionsAfterFirstFail))
    await flushPromises()
    expect((w.vm as any).reading.sessionId.value).toBe('s1') // 新 session 已打开
    expect((w.vm as any).reading.error.value).toBeNull() // 真正成功 → 错误清除
  })

  it('旧资源 flush SAVE_FAILED → 切换中止：不打开新资源、不清除错误、无 unhandled（问题三）', async () => {
    const api = makeApi()
    const w = await mountReader(api)
    // Fail progress writes after successful initialization, not bootstrap.
    api.updateNovelReadingState = vi.fn(async () => ({ ok: false, code: 'SAVE_FAILED' }))
    // 触发一次进度保存（翻页）→ 全部失败
    await (w.vm as any).reading.nextPage()
    await vi.waitFor(() => expect(api.updateNovelReadingState.mock.calls.length).toBeGreaterThan(0))
    const beforeSessions = api.createTextSession.mock.calls.length
    // 切换资源 → 旧资源 flush 失败 → 中止切换
    await w.setProps({ resourceRef: { resourceType: 'novel', resourceId: 'n2' } })
    // 等待切换尝试完成（close 已执行）
    await vi.waitFor(() => expect(api.closeTextSession.mock.calls.length).toBeGreaterThan(0))
    await flushPromises()
    // 不打开新资源（createTextSession 数量不变）
    expect(api.createTextSession.mock.calls.length).toBe(beforeSessions)
    // 错误保留（未被新 open 清除）
    expect((w.vm as any).reading.error.value?.code).toBe('SAVE_FAILED')
    // 中止切换：旧 session 已关闭（close 语义）且未创建新 session（未切换到 n2）
    expect((w.vm as any).reading.sessionId.value).toBeNull()
  })

  it('卸载时保存失败：error 保留（close 后不被 error.value=null 清除，问题 5）', async () => {
    const api = makeApi()
    const w = await mountReader(api)
    // Fail progress writes after successful initialization, not bootstrap.
    api.updateNovelReadingState = vi.fn(async () => ({ ok: false, code: 'SAVE_FAILED' }))
    // 触发进度保存（翻页）
    await (w.vm as any).reading.nextPage()
    await vi.waitFor(() => expect(api.updateNovelReadingState.mock.calls.length).toBeGreaterThan(0))
    w.unmount()
    // close 完成：flush 失败 → error 保留（SAVE_FAILED）
    await vi.waitFor(() => expect((w.vm as any).reading.error.value).toBeTruthy())
    expect((w.vm as any).reading.error.value.code).toBe('SAVE_FAILED')
    // close 路径已关闭 session/cursor
    expect(api.closeTextSession).toHaveBeenCalled()
    expect(api.closeTextCursor).toHaveBeenCalled()
  })
})
