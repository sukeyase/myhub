/**
 * 第 21 阶段 Round 3 v7 — final
 * :memory:/mock only, no real SaveData.
 * 真实 mount / 集成测试，禁止源码正则冒充行为测试。
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import sass from 'sass'
import type { ImportCandidate } from '../types/batch-import'
import type { ResourceFolderData } from '../types/ResourceFolder'
import { Game } from '../configs/resources/game.ts'

import { filterEmoji } from '../utils/filterEmoji'

// ---- Locale ----
import zhCNN from '../locales/zh-CN/nav.json'; import enN from '../locales/en/nav.json'
import jaN from '../locales/ja/nav.json'; import zhTWN from '../locales/zh-TW/nav.json'

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{2B55}\u{2764}\u{2702}-\u{27B0}\u{1F000}-\u{1F02F}\u{1F0A0}-\u{1F0FF}\u{1F100}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}]/u

// ============================================================================
// 1. Locale / Emoji util / SCSS
// ============================================================================
describe('Locale / Emoji / SCSS', () => {
  it('nav.json keys match', () => {
    const b = Object.keys(zhCNN).sort()
    for (const l of [zhTWN, enN, jaN]) expect(Object.keys(l).sort()).toEqual(b)
  })
  it('filterEmoji real shared util', () => {
    expect(filterEmoji('🎮Game')).toBe('Game')
    expect(filterEmoji('📄')).toBe('')
    expect(filterEmoji('')).toBe('')
  })
  it('App target picker close button has no Dingbat/Emoji entity', async () => {
    const fs = await import('node:fs'); const path = await import('node:path')
    const app = fs.readFileSync(path.resolve(process.cwd(), 'src/App.vue'), 'utf8')
    const tpl = app.match(/<template>([\s\S]*)<\/template>/)?.[1] || ''
    // No Dingbat X (✕) or Emoji entities in the batch-import target picker section
    const picker = tpl.slice(tpl.indexOf('selecting-target'), tpl.indexOf('selecting-target') + 1500)
    expect(picker).not.toMatch(/&#x2715;/)
    expect(picker).not.toMatch(/&#x1F[0-9A-F]{2,3};/)
  })
})

describe('SCSS', () => {
  let sidebarCss = ''
  let overlayCss = ''
  beforeAll(async () => {
    const fs = await import('node:fs'); const path = await import('node:path')
    sidebarCss = sass.compileString(fs.readFileSync(path.resolve(process.cwd(), 'src/styles/layout/sidebar.scss'), 'utf8')).css
    // Fix1：批量导入覆盖层布局样式已迁移到全局共享文件（App.vue 与 BatchImportDialog 共同命中）
    overlayCss = sass.compileString(fs.readFileSync(path.resolve(process.cwd(), 'src/styles/components/batch-import-overlay.scss'), 'utf8')).css
  })
  it('nav-menu scroll', () => expect(sidebarCss).toMatch(/\.nav-menu\s*\{[^}]*overflow-y\s*:\s*auto/))
  it('batch-import__x-icon CSS exists in shared overlay stylesheet', () => expect(overlayCss).toMatch(/\.batch-import__x-icon\s*\{/))
  it('batch-import-overlay 布局样式存在于共享文件（fixed 遮罩 / 居中 content）', () => {
    expect(overlayCss).toMatch(/\.batch-import-overlay\s*\{[^}]*position\s*:\s*fixed/)
    expect(overlayCss).toMatch(/\.batch-import-content\s*\{[^}]*width\s*:\s*min\(92vw,\s*680px\)/)
  })
})

// ============================================================================
// 2. Coordinator v7
// ============================================================================
describe('Coordinator v7', () => {
  afterEach(async () => {
    delete (window as any).electronAPI
    const m = await import('../composables/useBatchImportCoordinator')
    m.__resetCoordinatorForTest()
  })

  function mApi(o: Record<string, any> = {}) {
    (window as any).electronAPI = {
      selectFolder: vi.fn().mockResolvedValue({ success: true, path: '/tmp/imp' }),
      scanImportCandidates: vi.fn().mockResolvedValue({ success: true, candidates: [
        { absolutePath: '/tmp/imp/a.exe', relativePath: 'a.exe', kind: 'file' as const, name: 'a.exe', extension: '.exe', suggestedResourceType: null },
        { absolutePath: '/tmp/imp/b.exe', relativePath: 'b.exe', kind: 'file' as const, name: 'b.exe', extension: '.exe', suggestedResourceType: null },
      ], warnings: [] }),
      createStorageBinding: vi.fn().mockResolvedValue({ success: true, data: { binding: { id: 'b1' } } }),
      ...o,
    }
  }
  async function getC() { return (await import('../composables/useBatchImportCoordinator')).useBatchImportCoordinator() }
  function ctx(it: any, sd: any, extra: Record<string, any> = {}) {
    return { pageId: 'games', resourceType: 'Game', existingItems: it, saveData: sd, notify: { toast: vi.fn() }, ...extra }
  }

  // ---- basic chain ----
  it('资源页完整链 scan→confirm→saveData', async () => {
    mApi(); const co = await getC(); const sd = vi.fn().mockResolvedValue(undefined); const it = { value: [] as any[] }
    co.registerPageContext('games', ctx(it, sd))
    await co.openForResourcePage(ctx(it, sd))
    const s = await co.confirm([co.state.candidates[0]], [])
    expect(s?.succeeded).toBe(1); expect(sd).toHaveBeenCalledTimes(1)
  })

  // ---- cleanup 异常安全 ----
  it('cleanup 抛错 → 只一次 + close 不抛 + 可新操作', async () => {
    mApi(); const co = await getC(); let cnt = 0; const it = { value: [] as any[] }
    co.registerPageContext('games', ctx(it, vi.fn().mockResolvedValue(undefined)))
    await co.openForResourcePage({ ...ctx(it, vi.fn().mockResolvedValue(undefined)), onCleanup: () => { cnt++; throw new Error('boom') } })
    await co.confirm([co.state.candidates[0]], [])
    expect(cnt).toBe(1)
    expect(() => co.close()).not.toThrow()  // close 不抛
    expect(cnt).toBe(1)  // 不重复
    // 可新操作
    mApi()
    co.registerPageContext('games', ctx(it, vi.fn().mockResolvedValue(undefined)))
    expect(await co.openForResourcePage(ctx(it, vi.fn().mockResolvedValue(undefined)))).toBe(true)
  })

  it('waiter 超时后 timer 清理（Promise 正常结束，不污染新操作）', async () => {
    vi.useFakeTimers()
    mApi(); const co = await getC(); co.setGlobalNotify({ toast: vi.fn() })
    await co.openFromGlobal([{ id: 'games', name: 'G', icon: '', resourceTypes: ['game'] }])
    const p = co.onTargetPageSelected({ pageId: 'games', navigateTo: vi.fn() })
    // 无 context 注册 → 15s 超时路径执行 failOperation → dispOp（cancelW 清 timer）
    await vi.advanceTimersByTimeAsync(20000)
    const r = await p
    expect(r).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    vi.useRealTimers()
  })

  // ---- onImported 异常 ----
  it('onImported 抛错 → 保留摘要 + 通知 + cleanup + saveData 计数', async () => {
    mApi(); const co = await getC(); let cleanCnt = 0; const it = { value: [] as any[] }
    const notify = { toast: vi.fn() }
    const sd = vi.fn().mockResolvedValue(undefined)
    const onImported = vi.fn().mockRejectedValue(new Error('refresh fail'))
    co.registerPageContext('games', ctx(it, sd, { notify, onImported }))
    await co.openForResourcePage({ ...ctx(it, sd, { notify, onImported }), onCleanup: () => { cleanCnt++ } })
    const s = await co.confirm([co.state.candidates[0]], [])
    // 摘要保留（不错误回滚）
    expect(s?.succeeded).toBe(1)
    expect(sd).toHaveBeenCalledTimes(1)  // 保存已执行
    // 稳定通知
    expect(notify.toast).toHaveBeenCalledWith('warning', '导入完成', '导入已完成，但页面刷新失败')
    expect(co.state.importError).toBe('导入已完成，但页面刷新失败')
    // cleanup 已执行
    expect(cleanCnt).toBe(1)
  })

  // ---- confirm 输入约束 ----
  it('scanError 非空 → confirm null + saveData 0', async () => {
    mApi({ scanImportCandidates: vi.fn().mockResolvedValue({ success: false, code: 'E', message: 'x' }) })
    const co = await getC(); const sd = vi.fn(); const it = { value: [] as any[] }
    co.registerPageContext('games', ctx(it, sd))
    await co.openForResourcePage(ctx(it, sd))
    expect(co.state.scanError).toBeTruthy()
    expect(await co.confirm([], [])).toBeNull()
    expect(sd).toHaveBeenCalledTimes(0)
  })
  it('空选择 → confirm null + saveData 0', async () => {
    mApi(); const co = await getC(); const sd = vi.fn(); const it = { value: [] as any[] }
    co.registerPageContext('games', ctx(it, sd))
    await co.openForResourcePage(ctx(it, sd))
    expect(await co.confirm([], [])).toBeNull()
    expect(sd).toHaveBeenCalledTimes(0)
  })
  it('扫描外候选 → confirm null + saveData 0', async () => {
    mApi(); const co = await getC(); const sd = vi.fn(); const it = { value: [] as any[] }
    co.registerPageContext('games', ctx(it, sd))
    await co.openForResourcePage(ctx(it, sd))
    // 伪造不在扫描候选中的路径
    const fake = { absolutePath: '/tmp/EVIL/out.exe', relativePath: 'out.exe', kind: 'file' as const, name: 'out.exe', extension: '.exe', suggestedResourceType: null }
    expect(await co.confirm([fake], [])).toBeNull()
    expect(sd).toHaveBeenCalledTimes(0)
  })
  it('旧操作候选 → confirm null（当前扫描外）', async () => {
    mApi(); const co = await getC(); const sd = vi.fn(); const it = { value: [] as any[] }
    co.registerPageContext('games', ctx(it, sd))
    await co.openForResourcePage(ctx(it, sd))
    const oldCandidate = co.state.candidates[0]
    co.close()
    // 重新打开，候选不同
    mApi({ scanImportCandidates: vi.fn().mockResolvedValue({ success: true, candidates: [
      { absolutePath: '/tmp/imp2/c.exe', relativePath: 'c.exe', kind: 'file' as const, name: 'c.exe', extension: '.exe', suggestedResourceType: null },
    ], warnings: [] }) })
    co.registerPageContext('games', ctx(it, sd))
    await co.openForResourcePage(ctx(it, sd))
    expect(await co.confirm([oldCandidate], [])).toBeNull()
    expect(sd).toHaveBeenCalledTimes(0)
  })

  // ---- v8: 权威扫描候选 ----
  it('伪造 extension/kind/name 不影响导入（使用权威对象）', async () => {
    mApi(); const co = await getC(); const sd = vi.fn().mockResolvedValue(undefined); const it = { value: [] as any[] }
    co.registerPageContext('games', ctx(it, sd))
    await co.openForResourcePage(ctx(it, sd))
    // 调用者传入与扫描相同的 absolutePath，但伪造字段
    const forged = {
      absolutePath: '/tmp/imp/a.exe',
      relativePath: 'forged.txt', kind: 'folder' as const, name: 'forged.txt', extension: '.txt', suggestedResourceType: 'novel',
    }
    const s = await co.confirm([forged], [])
    expect(s?.succeeded).toBe(1)
    // 实际创建的资源 name 来自权威候选 a.exe（extractResourceName 用真实 name）
    expect(it.value[0].resourcePath?.value ?? it.value[0].resourcePath).toBe('/tmp/imp/a.exe')
    expect(sd).toHaveBeenCalledTimes(1)
  })
  it('重复选择同一候选 → 只导入一次', async () => {
    mApi(); const co = await getC(); const sd = vi.fn().mockResolvedValue(undefined); const it = { value: [] as any[] }
    co.registerPageContext('games', ctx(it, sd))
    await co.openForResourcePage(ctx(it, sd))
    const cand = co.state.candidates[0]
    const s = await co.confirm([cand, cand, cand], [])
    expect(s?.total).toBe(1)  // 去重后只导入 1
    expect(s?.succeeded).toBe(1)
    expect(it.value.length).toBe(1)
    expect(sd).toHaveBeenCalledTimes(1)
  })
  it('传入 executeBatchImport 的候选字段来自扫描结果', async () => {
    mApi(); const co = await getC(); const sd = vi.fn().mockResolvedValue(undefined); const it = { value: [] as any[] }
    co.registerPageContext('games', ctx(it, sd))
    await co.openForResourcePage(ctx(it, sd))
    // 用大写路径（Windows 大小写不敏感）选中
    const forged = { absolutePath: '/TMP/IMP/A.EXE', relativePath: 'x', kind: 'file' as const, name: 'x', extension: '.exe', suggestedResourceType: null }
    const s = await co.confirm([forged], [])
    // normalizePathForComparison 大小写归一 → 匹配权威候选
    expect(s?.succeeded).toBe(1)
    expect(it.value[0].resourcePath?.value ?? it.value[0].resourcePath).toBe('/tmp/imp/a.exe')
  })
  it('大小写/斜杠差异路径仍解析为权威候选', async () => {
    mApi({ scanImportCandidates: vi.fn().mockResolvedValue({ success: true, candidates: [
      { absolutePath: 'C:\\Games\\Zelda\\game.exe', relativePath: 'game.exe', kind: 'file' as const, name: 'game.exe', extension: '.exe', suggestedResourceType: null },
    ], warnings: [] }) })
    const co = await getC(); const sd = vi.fn().mockResolvedValue(undefined); const it = { value: [] as any[] }
    co.registerPageContext('games', ctx(it, sd))
    await co.openForResourcePage(ctx(it, sd))
    const forged = { absolutePath: 'c:/games/zelda/GAME.EXE', relativePath: 'x', kind: 'file' as const, name: 'x', extension: '.exe', suggestedResourceType: null }
    const s = await co.confirm([forged], [])
    expect(s?.succeeded).toBe(1)
    expect(it.value[0].resourcePath?.value ?? it.value[0].resourcePath).toBe('C:\\Games\\Zelda\\game.exe')
  })

  // ---- context 不可变 ----
  it('注册表替换后 confirm 仍用原 context', async () => {
    mApi(); const co = await getC(); const sd1 = vi.fn().mockResolvedValue(undefined); const it1 = { value: [] as any[] }
    co.registerPageContext('games', ctx(it1, sd1))
    await co.openForResourcePage(ctx(it1, sd1))
    co.registerPageContext('games', ctx({ value: [] }, vi.fn()))
    const s = await co.confirm([co.state.candidates[0]], [])
    expect(s?.succeeded).toBe(1); expect(sd1).toHaveBeenCalledTimes(1)
  })

  // ---- navigate errors ----
  it('navigateTo 同步 throw → failOperation 清理 + 可新操作', async () => {
    mApi(); const co = await getC(); co.setGlobalNotify({ toast: vi.fn() })
    await co.openFromGlobal([{ id: 'games', name: 'G', icon: '', resourceTypes: ['game'] }])
    const r = await co.onTargetPageSelected({ pageId: 'games', navigateTo: () => { throw new Error('x') } })
    expect(r).toBe(false)
    expect(co.state.phase).toBe('idle')
    mApi(); co.registerPageContext('games', ctx({ value: [] }, vi.fn().mockResolvedValue(undefined)))
    expect(await co.openForResourcePage(ctx({ value: [] }, vi.fn().mockResolvedValue(undefined)))).toBe(true)
  })
  it('navigateTo async reject → failOperation 清理', async () => {
    mApi(); const co = await getC(); co.setGlobalNotify({ toast: vi.fn() })
    await co.openFromGlobal([{ id: 'games', name: 'G', icon: '', resourceTypes: ['game'] }])
    const r = await co.onTargetPageSelected({ pageId: 'games', navigateTo: () => Promise.reject(new Error('x')) })
    expect(r).toBe(false)
    expect(co.state.phase).toBe('idle')
  })

  // ---- whitelist ----
  it('games+Novel → reject', async () => {
    mApi(); const co = await getC()
    expect(await co.openForResourcePage({ pageId: 'games', resourceType: 'Novel', existingItems: { value: [] }, saveData: vi.fn(), notify: { toast: vi.fn() } })).toBe(false)
  })
  it('register key mismatch → rejected', async () => {
    const { __resetCoordinatorForTest } = await import('../composables/useBatchImportCoordinator')
    __resetCoordinatorForTest(); const co = (await import('../composables/useBatchImportCoordinator')).useBatchImportCoordinator()
    co.registerPageContext('games', { pageId: 'novels', resourceType: 'Novel', existingItems: { value: [] }, saveData: vi.fn(), notify: { toast: vi.fn() } })
    expect(co.getRegisteredContext('games')).toBeUndefined()
  })

  // ---- parentFolderId ----
  it('parentFolderId + getSaveData', async () => {
    mApi(); const co = await getC(); const it = { value: [] as any[] }
    co.registerPageContext('games', ctx(it, vi.fn().mockResolvedValue(undefined)))
    await co.openForResourcePage({ ...ctx(it, vi.fn().mockResolvedValue(undefined)), targetFolderContext: { targetFolderId: 'fid-99' } })
    await co.confirm([co.state.candidates[0]], [])
    expect(it.value.length).toBeGreaterThanOrEqual(1)
    const item = it.value[0]
    const pfid = item.parentFolderId?.value ?? item.parentFolderId
    expect(pfid).toBe('fid-99')
    expect(typeof item.getSaveData).toBe('function')
    expect(item.getSaveData().parentFolderId).toBe('fid-99')
  })

  // ---- v11: folderTags 不可变快照（权威合并进 executeBatchImport） ----
  it('folderTags 从私有快照合并：扫描期间改原数组 + 替换 state 不影响最终标签', async () => {
    let resolveScan: ((v: any) => void) | null = null
    mApi({ scanImportCandidates: vi.fn().mockImplementation(() => new Promise(r => { resolveScan = r })) })
    const co = await getC(); const it = { value: [] as any[] }
    const folderTags = ['原始标签', ' A ']
    co.registerPageContext('games', ctx(it, vi.fn().mockResolvedValue(undefined)))
    const openP = co.openForResourcePage({
      ...ctx(it, vi.fn().mockResolvedValue(undefined)),
      targetFolderContext: { targetFolderId: 'fid-9', syncFolderTags: true, folderTags },
    })
    // 扫描 pending 期间：修改原 folderTags 数组 + 替换 state.targetFolderContext
    await new Promise(r => setTimeout(r, 10))
    folderTags.push('恶意标签')
    co.state.targetFolderContext = { targetFolderId: 'EVIL', syncFolderTags: true, folderTags: ['恶意标签'] }
    resolveScan!({ success: true, candidates: [
      { absolutePath: '/tmp/imp/a.exe', relativePath: 'a.exe', kind: 'file' as const, name: 'a.exe', extension: '.exe', suggestedResourceType: null },
    ], warnings: [] })
    await openP

    const s = await co.confirm([co.state.candidates[0]], ['用户标签', 'A'])
    expect(s?.succeeded).toBe(1)
    const item = it.value[0]
    const tags = Array.isArray(item.tags) ? item.tags : (item.tags?.value ?? [])
    expect(tags).toContain('用户标签')
    expect(tags).toContain('A')
    expect(tags).toContain('原始标签')
    expect(tags).not.toContain('恶意标签')
    expect(tags.filter((t: string) => t === 'A').length).toBe(1) // ' A ' trim 后与 'A' 去重为一次
    // 保存归属仍为原始目标 fid-9（非 EVIL）
    const pfid = item.parentFolderId?.value ?? item.parentFolderId
    expect(pfid).toBe('fid-9')
    // 真实保存数据（getSaveData）同样反映
    if (typeof item.getSaveData === 'function') {
      const sd = item.getSaveData()
      expect(sd.tags).toContain('用户标签')
      expect(sd.tags).not.toContain('恶意标签')
    }
  })

  it('syncFolderTags=false 时不自动合并 folderTags', async () => {
    mApi(); const co = await getC(); const it = { value: [] as any[] }
    co.registerPageContext('games', ctx(it, vi.fn().mockResolvedValue(undefined)))
    await co.openForResourcePage({
      ...ctx(it, vi.fn().mockResolvedValue(undefined)),
      targetFolderContext: { targetFolderId: 'fid-9', syncFolderTags: false, folderTags: ['文件夹标签'] },
    })
    const s = await co.confirm([co.state.candidates[0]], ['用户标签'])
    expect(s?.succeeded).toBe(1)
    const item = it.value[0]
    const tags = Array.isArray(item.tags) ? item.tags : (item.tags?.value ?? [])
    expect(tags).toContain('用户标签')
    expect(tags).not.toContain('文件夹标签')
  })

  // ---- double confirm ----
  it('双击 confirm → 一次 saveData', async () => {
    mApi(); const co = await getC(); const sd = vi.fn().mockResolvedValue(undefined); const it = { value: [] as any[] }
    co.registerPageContext('games', ctx(it, sd))
    await co.openForResourcePage(ctx(it, sd))
    const [r1, r2] = await Promise.all([co.confirm([co.state.candidates[0]], []), co.confirm([co.state.candidates[0]], [])])
    expect([r1, r2].filter(Boolean).length).toBe(1); expect(sd).toHaveBeenCalledTimes(1)
  })
})

// ============================================================================
// 3. BatchImportDialog 真实 mount 行为
// ============================================================================
describe('BatchImportDialog real mount', () => {
  const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: {
    'zh-CN': {
      close: '关闭', cancel: '取消', selectAll: '全选',
      batchImport: { title: '批量导入', noCandidates: '无', searchPlaceholder: '搜索', importing: '导入中', noneSelected: '请选择' },
    },
  } })
  const FUN_BUTTON_STUB = { template: '<button class="fun-btn-stub" :disabled="disabled" @click="$emit(\'click\')"><slot/></button>', props: ['disabled'] }
  const can = (): ImportCandidate => ({ absolutePath: 'C:\\t.exe', relativePath: 't.exe', kind: 'file', name: 't.exe', extension: '.exe', suggestedResourceType: null })

  async function mountD(loading: boolean) {
    const BiD = (await import('../components/BatchImportDialog.vue')).default
    return mount(BiD, {
      global: { plugins: [i18n], stubs: { 'fun-button': FUN_BUTTON_STUB } },
      props: { visible: true, loading, candidates: [can()], rootPath: 'C:\\t', showSummary: false, summary: null },
    })
  }

  it('loading=true → 顶部关闭/取消/Escape/遮罩 均不 emit close', async () => {
    const w = await mountD(true)
    // 顶部关闭按钮
    await w.find('.batch-import__close-btn').trigger('click')
    expect(w.emitted('close')).toBeFalsy()
    // 取消按钮
    await w.get('.batch-import__button--cancel').trigger('click')
    expect(w.emitted('close')).toBeFalsy()
    // Escape
    await w.find('.batch-import-overlay').trigger('keydown', { key: 'Escape' })
    await new Promise(r => setTimeout(r, 10))
    expect(w.emitted('close')).toBeFalsy()
    // 遮罩
    await w.find('.batch-import-overlay').trigger('mousedown')
    await new Promise(r => setTimeout(r, 10))
    expect(w.emitted('close')).toBeFalsy()
    w.unmount()
  })

  it('loading=false → 顶部关闭按钮 emit close', async () => {
    const w = await mountD(false)
    await w.find('.batch-import__close-btn').trigger('click')
    await new Promise(r => setTimeout(r, 10))
    expect(w.emitted('close')).toBeTruthy()
    w.unmount()
  })
  it('loading=false → 取消按钮 emit close', async () => {
    const w = await mountD(false)
    await w.get('.batch-import__button--cancel').trigger('click')
    await new Promise(r => setTimeout(r, 10))
    expect(w.emitted('close')).toBeTruthy()
    w.unmount()
  })
  it('loading=false → Escape emit close', async () => {
    const w = await mountD(false)
    // dialog 的 handleKeydown 绑定在 document 上（Escape 监听）
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await new Promise(r => setTimeout(r, 10))
    expect(w.emitted('close')).toBeTruthy()
    w.unmount()
  })
  it('loading=false → 遮罩 emit close', async () => {
    const w = await mountD(false)
    await w.find('.batch-import-overlay').trigger('mousedown')
    await new Promise(r => setTimeout(r, 10))
    expect(w.emitted('close')).toBeTruthy()
    w.unmount()
  })
})

// ============================================================================
// 4. GenericResourceView 集成：真实注册链 → scan → confirm → saveData
// ============================================================================
describe('GenericResourceView integration', () => {
  beforeAll(async () => {
    // Compile the large SFC before the first interaction test's default 5s budget.
    // mountGRV resets the module registry per fixture, while Vite keeps this transform warm.
    await import('../components/MyhubResourceView.vue')
  })

  function makeGameResource(id: string, name: string): Game {
    const game = new Game()
    game.id.value = id
    game.name.value = name
    return game
  }

  function makeResourceFolder(id: string, name: string): ResourceFolderData {
    return {
      id,
      pageId: 'games',
      resourceType: 'game',
      isFolder: true,
      name,
      description: '',
      tags: [],
      metadata: {},
      defaultOpenMode: 'expand',
      parentFolderId: null,
      createdAt: '',
      updatedAt: '',
    }
  }

  async function mountGRV(opts: {
    resourceType?: string
    omitResourceType?: boolean
    folderWindowScope?: { folderId: string; pageId: string } | null
    extraReadJson?: Record<string, any>
    folderChildrenImpl?: () => Promise<any>
    folderListImpl?: () => Promise<any>
    scanImpl?: () => Promise<any>
  } = {}) {
    const resourceType = opts.resourceType ?? 'Game'
    const pageId = resourceType === 'Audio' ? 'audio' : resourceType === 'SingleImage' ? 'single-image' : 'games'
    const pageFile = resourceType === 'Audio' ? 'audioPage.json' : resourceType === 'SingleImage' ? 'singleImagePage.json' : 'GamePage.json'
    const pageOrderEntry = { fileName: pageFile, order: 1, isDefault: true, isHidden: false }
    // 需要真实 PageConfigLoader 读取配置，GRV 的 registerPageContext 才注册成功
    const readJsonFile = vi.fn(async (filePath: string) => {
      if (filePath === 'configs/pages/pageOrder.json') {
        return { success: true, data: [pageOrderEntry] }
      }
      if (filePath === 'configs/pages/GamePage.json' || filePath === 'configs/pages/singleImagePage.json') {
        return {
          success: true,
          data: {
            id: pageId, name: pageId === 'single-image' ? '单图' : '游戏', icon: '', settingsKey: pageId,
            defaultPageSize: 20, resourceTypes: [resourceType],
            displayLayoutConfig: { minWidth: 150, maxWidth: 400 },
            sortOptions: [], emptyStateConfig: { icon: '', title: '空', description: '空', buttonText: '添加', buttonAction: 'showAddDialog' },
            toolbarConfig: { items: [{ type: 'button', action: 'showAddDialog' }] },
            dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
            filterConfig: [],
          },
        }
      }
      if (filePath === 'configs/pages/audioPage.json') {
        return {
          success: true,
          data: {
            id: 'audio', name: '声音', icon: '', settingsKey: 'audio',
            defaultPageSize: 20, resourceTypes: ['Audio'],
            displayLayoutConfig: { minWidth: 150, maxWidth: 400 },
            sortOptions: [], emptyStateConfig: { icon: '', title: '空', description: '空', buttonText: '添加', buttonAction: 'showAddDialog' },
            toolbarConfig: { items: [{ type: 'button', action: 'showAddDialog' }] },
            dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
            filterConfig: [],
          },
        }
      }
      if (opts.extraReadJson && opts.extraReadJson[filePath]) return { success: true, data: opts.extraReadJson[filePath] }
      return { success: false, error: `not found: ${filePath}` }
    })
    ;(window as any).electronAPI = {
      readJsonFile,
      onMediaGroupsChanged: vi.fn().mockReturnValue(() => {}),
      mediaGroupList: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      writeJsonFile: vi.fn(async () => ({ success: true })),
      folderList: opts.folderListImpl ?? vi.fn(async () => ({ ok: true, data: [{ id: 'existing-1', pageId, resourceType: 'game', name: 'Existing', parentFolderId: null, createdAt: '', updatedAt: '', tags: [] }] })),
      folderChildren: opts.folderChildrenImpl ?? vi.fn(async () => ({ ok: true, data: [] })),
      folderTreeChildren: vi.fn(async () => ({ ok: true, data: [] })),
      folderCreate: vi.fn(async () => ({ ok: true, data: { id: 'nf', pageId, resourceType: 'game', name: 'F', parentFolderId: null, createdAt: '', updatedAt: '', tags: [] } })),
      folderUpdate: vi.fn(async () => ({ ok: true, data: {} })),
      folderDelete: vi.fn(async () => ({ ok: true })),
      folderAssign: vi.fn(async () => ({ ok: true })),
      folderUnassign: vi.fn(async () => ({ ok: true })),
      folderGet: vi.fn(async () => ({ ok: true, data: null })),
      folderSyncTags: vi.fn(async () => ({ ok: true })),
      folderAssignMany: vi.fn(async () => ({ ok: true })),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
      sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
      sqliteSaveResource: vi.fn(async () => ({ ok: true })),
      checkFileExists: vi.fn(async () => ({ exists: true })),
      selectFolder: vi.fn(async () => ({ success: true, path: '/test' })),
      scanImportCandidates: opts.scanImpl ?? vi.fn(async () => ({ success: true, candidates: [
        { absolutePath: '/test/a.exe', relativePath: 'a.exe', kind: 'file' as const, name: 'a.exe', extension: '.exe', suggestedResourceType: null },
      ], warnings: [] })),
      createStorageBinding: vi.fn(async () => ({ success: true, data: { binding: { id: 'b1' } } })),
      getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    }
    // 重置模块让 PageConfigLoader 捕获到新 electronAPI，并重置其单例
    vi.resetModules()
    const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
    ;(PageConfigLoader as unknown as { instance: unknown }).instance = null
    const loader = PageConfigLoader.getInstance()
    await loader.ready()
    expect(loader.getPageConfig(pageId)).toBeTruthy()
    // 重置 coordinator 单例，GRV 挂载时注册进新实例
    const cm = await import('../composables/useBatchImportCoordinator')
    cm.__resetCoordinatorForTest()
    const GRV = (await import('../components/MyhubResourceView.vue')).default
    const pinia = createPinia(); setActivePinia(pinia)
    const i18n2 = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
    const props: { resourceType?: string; folderWindowScope?: { folderId: string; pageId: string } | null } = {}
    if (!opts.omitResourceType) props.resourceType = resourceType
    if (opts.folderWindowScope !== undefined) props.folderWindowScope = opts.folderWindowScope
    const w = mount(GRV, {
      props,
      global: { plugins: [pinia, i18n2], stubs: {
        BaseView: { template: '<div class="base-view-stub"><slot /></div>' },
        FunGrid: { template: '<div class="fun-grid-stub"><slot /></div>' },
        MediaCard: { template: '<div class="media-card-stub" />' },
        ExpandableResourceFolderCard: { template: '<div class="erfc-stub" />' },
        FolderChildrenGrid: { template: '<div class="fcg-stub" />' },
        DetailPanel: { template: '<div />' },
        'fun-pagination': { template: '<div />' },
        'fun-empty-state': { template: '<div />' },
        'fun-context-menu': { template: '<div />' },
        GameToolbar: { template: '<div />' },
        ResourcesEditDialog: { template: '<div />' },
        ResourceFolderEditDialog: { template: '<div />' },
        FolderPickerDialog: { name: 'FolderPickerDialog', emits: ['create-new', 'select', 'close'], template: '<div />' },
        BookmarkImportDialog: { template: '<div />' },
        BatchAddTagDialog: { template: '<div />' },
        BatchDeleteTagDialog: { template: '<div />' },
        BatchDeleteConfirmDialog: { template: '<div />' },
        PathUpdateDialog: { template: '<div />' },
        ScraperUpdateDialog: { template: '<div />' },
        AlbumPagesGrid: { template: '<div />' },
        ComicViewer: { template: '<div />' },
        PdfReader: { template: '<div />' },
        TextReader: { template: '<div />' },
        EbookReader: { template: '<div />' },
        ContentView: { template: '<div />' },
        FolderVideosGrid: { template: '<div />' },
        'fun-button': { template: '<button class="fun-btn-stub" @click="$emit(\'click\')"><slot/></button>' },
      } },
    })
    await new Promise(r => setTimeout(r, 20)); await nextTick()
    return w
  }

  it('picker create handoff cancels back without losing the assignment target or importing', async () => {
    const w = await mountGRV()
    const api = (window as any).electronAPI
    const target = makeGameResource('original', 'Original')
    w.vm.openFolderPickerForResource(target)
    w.findComponent({ name: 'FolderPickerDialog' }).vm.$emit('create-new')
    await nextTick()
    expect(w.vm.showFolderPicker).toBe(false)
    expect(w.vm.showFolderDialog).toBe(true)
    w.vm.closeFolderDialog()
    await nextTick()
    expect(w.vm.showFolderPicker).toBe(true)
    expect(w.vm.showFolderDialog).toBe(false)
    expect(api.folderCreate).not.toHaveBeenCalled()
    expect(api.folderAssign).not.toHaveBeenCalled()
    expect(api.selectFolder).not.toHaveBeenCalled()
    await w.vm.handlePickerSelect('existing-1')
    expect(api.folderAssign).toHaveBeenCalledWith(expect.objectContaining({ resourceId: 'original', folderId: 'existing-1' }))
    w.unmount()
  })

  it('picker create succeeds once, returns to selection and never starts import or assigns implicitly', async () => {
    const w = await mountGRV()
    const api = (window as any).electronAPI
    let finish!: (value: any) => void
    api.folderCreate.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    w.vm.openFolderPickerForResource(makeGameResource('original', 'Original'))
    w.vm.openFolderDialogFromPicker()
    const saving = w.vm.handleFolderConfirm({ name: 'New', syncTagsToNewImports: true })
    expect(w.vm.folderDialogSaving).toBe(true)
    await w.vm.handleFolderConfirm({ name: 'Duplicate' })
    w.vm.closeFolderDialog()
    expect(w.vm.showFolderDialog).toBe(true)
    expect(api.folderCreate).toHaveBeenCalledTimes(1)
    finish({ ok: true, data: { id: 'newfolder', pageId: 'games', resourceType: 'game', name: 'New', parentFolderId: null, tags: [] } })
    await saving
    expect(w.vm.folderDialogSaving).toBe(false)
    expect(w.vm.showFolderPicker).toBe(true)
    expect(w.vm.showFolderDialog).toBe(false)
    expect(api.selectFolder).not.toHaveBeenCalled()
    expect(api.folderAssign).not.toHaveBeenCalled()
    await w.vm.handlePickerSelect('newfolder')
    expect(api.folderAssign).toHaveBeenCalledTimes(1)
    expect(api.folderAssign).toHaveBeenCalledWith(expect.objectContaining({ resourceId: 'original', folderId: 'newfolder' }))
    w.unmount()
  })

  it('failed picker creation preserves editor and target for retry without membership mutation', async () => {
    const w = await mountGRV()
    const api = (window as any).electronAPI
    api.folderCreate.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
    w.vm.openFolderPickerForResource(makeGameResource('original', 'Original'))
    w.vm.openFolderDialogFromPicker()
    await w.vm.handleFolderConfirm({ name: 'New' })
    expect(w.vm.showFolderDialog).toBe(true)
    expect(w.vm.showFolderPicker).toBe(false)
    expect(w.vm.folderDialogSaving).toBe(false)
    expect(api.folderAssign).not.toHaveBeenCalled()
    expect(api.selectFolder).not.toHaveBeenCalled()
    await w.vm.handleFolderConfirm({ name: 'New' })
    expect(api.folderCreate).toHaveBeenCalledTimes(2)
    expect(w.vm.showFolderPicker).toBe(true)
    expect(api.selectFolder).not.toHaveBeenCalled()
    await w.vm.handlePickerSelect('nf')
    expect(api.folderAssign).toHaveBeenCalledWith(expect.objectContaining({ resourceId: 'original', folderId: 'nf' }))
    w.unmount()
  })

  it('nested creation exposes the actual parent name and retains its id; late unmount cannot import', async () => {
    const w = await mountGRV()
    const api = (window as any).electronAPI
    w.vm.openAddFolderDialog('existing-1')
    expect(w.vm.pendingCreateParentFolderName).toBe('Existing')
    let finish!: (value: any) => void
    api.folderCreate.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const saving = w.vm.handleFolderConfirm({ name: 'Child' })
    expect(api.folderCreate).toHaveBeenCalledWith(expect.objectContaining({ folder: expect.objectContaining({ parentFolderId: 'existing-1' }) }))
    w.unmount()
    finish({ ok: true, data: { id: 'newfolder', pageId: 'games', resourceType: 'game', name: 'Child', parentFolderId: 'existing-1', tags: [] } })
    await saving
    expect(api.selectFolder).not.toHaveBeenCalled()
    expect(api.folderAssign).not.toHaveBeenCalled()
  })

  it('picker create discards late presentation even after page scope changes away and back', async () => {
    const w = await mountGRV()
    const api = (window as any).electronAPI
    let finish!: (value: any) => void
    api.folderCreate.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    w.vm.openFolderPickerForResource(makeGameResource('original', 'Original'))
    w.vm.openFolderDialogFromPicker()
    const saving = w.vm.handleFolderConfirm({ name: 'New' })
    await w.setProps({ folderWindowScope: { folderId: 'otherfolder', pageId: 'games' } })
    await w.setProps({ folderWindowScope: null })
    finish({ ok: true, data: { id: 'newfolder', pageId: 'games', resourceType: 'game', name: 'New', parentFolderId: null, tags: [] } })
    await saving
    expect(w.vm.showFolderPicker).toBe(false)
    expect(w.vm.showFolderDialog).toBe(false)
    expect(w.vm.folders.some((folder: any) => folder.id === 'newfolder')).toBe(false)
    expect(api.selectFolder).not.toHaveBeenCalled()
    expect(api.folderAssign).not.toHaveBeenCalled()
    w.unmount()
  })

  it('page exit drains admitted folder creation and rejects new saves until abort', async () => {
    const w = await mountGRV()
    const api = (window as any).electronAPI
    let finish!: (value: any) => void
    api.folderCreate.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    w.vm.openFolderPickerForResource(makeGameResource('original', 'Original'))
    w.vm.openFolderDialogFromPicker()
    const saving = w.vm.handleFolderConfirm({ name: 'New' })
    const owner = w.vm.getPageExitOwners()[0]
    let prepared = false
    const preparing = Promise.resolve(owner.prepareExit('folder-save-exit')).then((result: any) => { prepared = true; return result })
    await Promise.resolve()
    expect(prepared).toBe(false)
    finish({ ok: true, data: { id: 'newfolder', pageId: 'games', resourceType: 'game', name: 'New', parentFolderId: null, tags: [] } })
    await saving
    expect(await preparing).toEqual({ ok: true })
    expect(w.vm.showFolderPicker).toBe(true)
    expect(api.selectFolder).not.toHaveBeenCalled()
    expect(api.folderAssign).not.toHaveBeenCalled()
    await w.vm.handleFolderConfirm({ name: 'Blocked' })
    expect(api.folderCreate).toHaveBeenCalledTimes(1)
    expect(owner.abortExit('folder-save-exit')).toEqual({ ok: true })
    await w.vm.handlePickerSelect('newfolder')
    expect(api.folderAssign).toHaveBeenCalledWith(expect.objectContaining({ resourceId: 'original', folderId: 'newfolder' }))
    w.vm.openAddFolderDialog()
    await w.vm.handleFolderConfirm({ name: 'After abort' })
    expect(api.folderCreate).toHaveBeenCalledTimes(2)
    w.unmount()
  })

  it('edit save captures its target and page exit waits for cover finalization too', async () => {
    const w = await mountGRV()
    const api = (window as any).electronAPI
    const covers = (await import('../utils/CoverManager')).default
    let finishUpdate!: (value: any) => void
    let finishCover!: (value: any) => void
    api.folderUpdate.mockImplementationOnce(() => new Promise(resolve => { finishUpdate = resolve }))
    const finalize = vi.spyOn(covers, 'finalizeFolderCover').mockImplementationOnce(() => new Promise(resolve => { finishCover = resolve }))
    w.vm.openEditFolderDialog(makeResourceFolder('originalfolder', 'Original'))
    const saving = w.vm.handleFolderConfirm({ name: 'Updated', hasStagingCover: true, coverMode: 'custom' })
    w.vm.editingFolder = makeResourceFolder('differentfolder', 'Different')
    const owner = w.vm.getPageExitOwners()[0]
    let prepared = false
    const preparing = Promise.resolve(owner.prepareExit('folder-edit-exit')).then((result: any) => { prepared = true; return result })
    finishUpdate({ ok: true, data: { id: 'originalfolder', name: 'Updated', pageId: 'games', resourceType: 'game' } })
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
    expect(finalize).toHaveBeenCalledWith(expect.objectContaining({ folderId: 'originalfolder' }))
    expect(prepared).toBe(false)
    finishCover({ ok: true })
    await saving
    expect(await preparing).toEqual({ ok: true })
    finalize.mockRestore()
    w.unmount()
  })

  it('edit update completing after scope change cannot finalize cover against a stale target', async () => {
    const w = await mountGRV()
    const api = (window as any).electronAPI
    const covers = (await import('../utils/CoverManager')).default
    const finalize = vi.spyOn(covers, 'finalizeFolderCover')
    let finish!: (value: any) => void
    api.folderUpdate.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    w.vm.openEditFolderDialog(makeResourceFolder('existing-1', 'Original'))
    const saving = w.vm.handleFolderConfirm({ name: 'Updated', hasStagingCover: true, coverMode: 'custom' })
    await w.setProps({ folderWindowScope: { folderId: 'otherfolder', pageId: 'games' } })
    finish({ ok: true, data: { id: 'existing-1', name: 'Updated', pageId: 'games', resourceType: 'game' } })
    await saving
    expect(finalize).not.toHaveBeenCalled()
    expect(w.vm.folders.find((folder: any) => folder.id === 'existing-1')?.name).toBe('Existing')
    expect(api.folderUpdate).toHaveBeenCalledWith(expect.objectContaining({ folderId: 'existing-1' }))
    finalize.mockRestore()
    w.unmount()
  })

  it.each(['retry', 'cancel'])('failed admitted create blocks every exit attempt until actual %s', async resolution => {
    const w = await mountGRV()
    const api = (window as any).electronAPI
    let finish!: (value: any) => void
    api.folderCreate.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    w.vm.openFolderPickerForResource(makeGameResource('original', 'Original'))
    w.vm.openFolderDialogFromPicker()
    const saving = w.vm.handleFolderConfirm({ name: 'New' })
    const owner = w.vm.getPageExitOwners()[0]
    const preparing = owner.prepareExit('failed-folder-1')
    finish({ ok: false, code: 'DATABASE_ERROR' })
    await saving
    expect(await preparing).toEqual({ ok: false, code: 'PAGE_SAVE_FAILED' })
    expect(w.vm.showFolderDialog).toBe(true)
    expect(w.vm.showFolderPicker).toBe(false)
    owner.abortExit('failed-folder-1')
    const pageSaveCount = api.sqliteSavePageResources.mock.calls.length
    expect(await owner.prepareExit('failed-folder-2')).toEqual({ ok: false, code: 'PAGE_SAVE_FAILED' })
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(pageSaveCount)
    expect(api.folderCreate).toHaveBeenCalledTimes(1)
    owner.abortExit('failed-folder-2')
    if (resolution === 'retry') {
      await w.vm.handleFolderConfirm({ name: 'New' })
      expect(api.folderCreate).toHaveBeenCalledTimes(2)
    } else {
      w.vm.closeFolderDialog()
      expect(api.folderCreate).toHaveBeenCalledTimes(1)
    }
    expect(w.vm.showFolderPicker).toBe(true)
    expect(api.folderAssign).not.toHaveBeenCalled()
    expect(api.selectFolder).not.toHaveBeenCalled()
    expect(await owner.prepareExit('failed-folder-3')).toEqual({ ok: true })
    owner.abortExit('failed-folder-3')
    await w.vm.handlePickerSelect('nf')
    expect(api.folderAssign).toHaveBeenCalledWith(expect.objectContaining({ resourceId: 'original' }))
    w.unmount()
  })

  it('failed admitted edit remains blocked until the actual folder update succeeds', async () => {
    const w = await mountGRV()
    const api = (window as any).electronAPI
    let finish!: (value: any) => void
    api.folderUpdate.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    w.vm.openEditFolderDialog(makeResourceFolder('existing-1', 'Existing'))
    const saving = w.vm.handleFolderConfirm({ name: 'Updated' })
    const owner = w.vm.getPageExitOwners()[0]
    const preparing = owner.prepareExit('failed-edit-1')
    finish({ ok: false, code: 'DATABASE_ERROR' })
    await saving
    expect(await preparing).toEqual({ ok: false, code: 'PAGE_SAVE_FAILED' })
    expect(w.vm.showFolderDialog).toBe(true)
    owner.abortExit('failed-edit-1')
    expect(await owner.prepareExit('failed-edit-2')).toEqual({ ok: false, code: 'PAGE_SAVE_FAILED' })
    owner.abortExit('failed-edit-2')
    api.folderUpdate.mockResolvedValueOnce({ ok: true, data: { id: 'existing-1', pageId: 'games', resourceType: 'game', name: 'Updated' } })
    await w.vm.handleFolderConfirm({ name: 'Updated' })
    expect(api.folderUpdate).toHaveBeenCalledTimes(2)
    expect(w.vm.showFolderDialog).toBe(false)
    expect(await owner.prepareExit('failed-edit-3')).toEqual({ ok: true })
    w.unmount()
  })

  it('abandoning a failed add dialog on scope change does not veto the new page exit', async () => {
    const w = await mountGRV()
    const api = (window as any).electronAPI
    api.folderCreate.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
    w.vm.openFolderPickerForResource(makeGameResource('original', 'Original'))
    w.vm.openFolderDialogFromPicker()
    await w.vm.handleFolderConfirm({ name: 'New' })
    const owner = w.vm.getPageExitOwners()[0]
    expect(await owner.prepareExit('abandoned-add-1')).toEqual({ ok: false, code: 'PAGE_SAVE_FAILED' })
    owner.abortExit('abandoned-add-1')
    await w.setProps({ folderWindowScope: { folderId: 'otherfolder', pageId: 'games' } })
    expect(w.vm.showFolderDialog).toBe(false)
    expect(w.vm.showFolderPicker).toBe(false)
    expect(await owner.prepareExit('abandoned-add-2')).toEqual({ ok: true })
    expect(api.folderCreate).toHaveBeenCalledTimes(1)
    expect(api.folderAssign).not.toHaveBeenCalled()
    expect(api.selectFolder).not.toHaveBeenCalled()
    w.unmount()
  })

  async function imageAssignmentFixture() {
    const w = await mountGRV({ resourceType: 'SingleImage' })
    const { SingleImage } = await import('../configs/resources/singleImage')
    const image = new SingleImage()
    image.id.value = 'qa-left-image-2'
    image.name.value = 'QA image'
    image.parentFolderId.value = null
    w.vm.items.push(image)
    await nextTick()
    const api = (window as any).electronAPI
    api.folderAssign.mockImplementation(async (input: any) => {
      // Match the real backend's primitive contract rather than accepting any object.
      if (typeof input.resourceId !== 'string' || typeof input.resourceType !== 'string') return { ok: false, code: 'INVALID_INPUT' }
      return { ok: true }
    })
    w.vm.openFolderPickerForResource(image)
    return { w, image, api }
  }

  it('assigns a real SingleImage using primitive identity and persists its updated parent', async () => {
    const { w, image, api } = await imageAssignmentFixture()
    await w.vm.handlePickerSelect('qaleaf')
    expect(api.folderAssign).toHaveBeenCalledWith({ resourceId: 'qa-left-image-2', resourceType: 'single-image', folderId: 'qaleaf', sourceOpId: expect.any(String) })
    expect(image.parentFolderId.value).toBe('qaleaf')
    expect(api.sqliteSavePageResources).toHaveBeenLastCalledWith('single-image', [expect.objectContaining({ id: 'qa-left-image-2', parentFolderId: 'qaleaf' })])
    expect(w.vm.showFolderPicker).toBe(false)
    expect(api.folderTreeChildren).toHaveBeenCalledWith(expect.objectContaining({ parentFolderId: 'qaleaf' }))
    w.unmount()
  })

  it('keeps failed assignment open for actual retry and blocks exit until resolved', async () => {
    const { w, image, api } = await imageAssignmentFixture()
    api.folderAssign.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
    await w.vm.handlePickerSelect('qaleaf')
    expect(image.parentFolderId.value).toBeNull()
    expect(w.vm.showFolderPicker).toBe(true)
    const owner = w.vm.getPageExitOwners()[0]
    expect(await owner.prepareExit('assign-failure')).toEqual({ ok: false, code: 'PAGE_SAVE_FAILED' })
    owner.abortExit('assign-failure')
    await w.vm.handlePickerSelect('qaleaf')
    expect(api.folderAssign).toHaveBeenCalledTimes(2)
    expect(image.parentFolderId.value).toBe('qaleaf')
    expect(w.vm.showFolderPicker).toBe(false)
    expect(await owner.prepareExit('assign-retried')).toEqual({ ok: true })
    w.unmount()
  })

  it('retains picker target when the subsequent page save fails rather than claiming completion', async () => {
    const { w, image, api } = await imageAssignmentFixture()
    api.sqliteSavePageResources.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
    await w.vm.handlePickerSelect('qaleaf')
    expect(image.parentFolderId.value).toBe('qaleaf')
    expect(w.vm.showFolderPicker).toBe(true)
    await w.vm.handlePickerSelect('qaleaf')
    expect(api.folderAssign).toHaveBeenCalledTimes(2)
    expect(api.sqliteSavePageResources).toHaveBeenLastCalledWith('single-image', [expect.objectContaining({ id: 'qa-left-image-2', parentFolderId: 'qaleaf' })])
    expect(w.vm.showFolderPicker).toBe(false)
    w.unmount()
  })

  it('drains the entire admitted assignment and page save at exit, rejecting double submit', async () => {
    const { w, image, api } = await imageAssignmentFixture()
    let finishAssign!: (result: any) => void
    let finishSave!: (result: any) => void
    api.folderAssign.mockImplementationOnce(() => new Promise(resolve => { finishAssign = resolve }))
    api.sqliteSavePageResources.mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve }))
    const assigning = w.vm.handlePickerSelect('qaleaf')
    await w.vm.handlePickerSelect('otherleaf')
    w.vm.closeFolderPicker()
    expect(w.vm.showFolderPicker).toBe(true)
    expect(api.folderAssign).toHaveBeenCalledTimes(1)
    const owner = w.vm.getPageExitOwners()[0]
    let ready = false
    const preparing = Promise.resolve(owner.prepareExit('assign-exit')).then((result: any) => { ready = true; return result })
    finishAssign({ ok: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(image.parentFolderId.value).toBe('qaleaf')
    expect(api.sqliteSavePageResources).toHaveBeenCalled()
    expect(ready).toBe(false)
    expect(w.vm.showFolderPicker).toBe(true)
    finishSave({ ok: true })
    await assigning
    expect(await preparing).toEqual({ ok: true })
    expect(w.vm.showFolderPicker).toBe(false)
    w.unmount()
  })

  it.each(['navigation', 'unmount'])('does not mutate or persist stale assignment after %s', async ending => {
    const { w, image, api } = await imageAssignmentFixture()
    let finish!: (result: any) => void
    api.folderAssign.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const assigning = w.vm.handlePickerSelect('qaleaf')
    if (ending === 'unmount') w.unmount()
    else await w.setProps({ folderWindowScope: { folderId: 'otherfolder', pageId: 'single-image' } })
    finish({ ok: true })
    await assigning
    expect(image.parentFolderId.value).toBeNull()
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    if (ending !== 'unmount') {
      expect(w.vm.showFolderPicker).toBe(false)
      w.unmount()
    }
  })

  it('abandoned failed assignment clears its own veto even after an earlier folder edit', async () => {
    const { w, image, api } = await imageAssignmentFixture()
    w.vm.closeFolderPicker()
    w.vm.openEditFolderDialog(makeResourceFolder('existing-1', 'Existing'))
    w.vm.closeFolderDialog()
    w.vm.openFolderPickerForResource(image)
    api.folderAssign.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
    await w.vm.handlePickerSelect('qaleaf')
    const owner = w.vm.getPageExitOwners()[0]
    expect(await owner.prepareExit('old-edit-assign-failure')).toEqual({ ok: false, code: 'PAGE_SAVE_FAILED' })
    owner.abortExit('old-edit-assign-failure')
    await w.setProps({ folderWindowScope: { folderId: 'otherfolder', pageId: 'single-image' } })
    expect(w.vm.showFolderPicker).toBe(false)
    expect(await owner.prepareExit('old-edit-new-scope')).toEqual({ ok: true })
    w.unmount()
  })

  it('creating a folder from a failed assignment does not clear the unresolved assignment veto', async () => {
    const { w, api } = await imageAssignmentFixture()
    api.folderAssign.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
    await w.vm.handlePickerSelect('qaleaf')
    w.vm.openFolderDialogFromPicker()
    await w.vm.handleFolderConfirm({ name: 'Another folder' })
    expect(w.vm.showFolderPicker).toBe(true)
    expect(api.folderAssign).toHaveBeenCalledTimes(1)
    expect(api.selectFolder).not.toHaveBeenCalled()
    const owner = w.vm.getPageExitOwners()[0]
    expect(await owner.prepareExit('assign-not-retried')).toEqual({ ok: false, code: 'PAGE_SAVE_FAILED' })
    owner.abortExit('assign-not-retried')
    await w.vm.handlePickerSelect('nf')
    expect(api.folderAssign).toHaveBeenCalledTimes(2)
    expect(await owner.prepareExit('assign-actually-retried')).toEqual({ ok: true })
    w.unmount()
  })

  it('真实 GRV mounted 自动注册 context（测试主体不手工注册）', async () => {
    const w = await mountGRV()
    // mountGRV 内 vi.resetModules() 后需重新 import coordinator 获取同一实例
    const co = (await import('../composables/useBatchImportCoordinator')).useBatchImportCoordinator()
    // GRV mounted 生命周期已注册 games 上下文（不是测试手动注册）
    const registered = co.getRegisteredContext('games')
    expect(registered).toBeDefined()
    expect(registered!.pageId).toBe('games')
    expect(registered!.resourceType).toBe('Game')
    // 卸载后注销
    w.unmount()
    await new Promise(r => setTimeout(r, 10))
    expect(co.getRegisteredContext('games')).toBeUndefined()
  })

  it('真实 GRV 注册链 → 全局入口 scan→confirm→saveData', async () => {
    const w = await mountGRV()
    const co = (await import('../composables/useBatchImportCoordinator')).useBatchImportCoordinator()
    // GRV 已注册 games context
    expect(co.getRegisteredContext('games')).toBeDefined()

    // 全局入口：先选择目标页 → 导航 → (已注册) 立即获得 context → 扫描
    const nav = vi.fn()
    await co.openFromGlobal([{ id: 'games', name: 'Game', icon: '', resourceTypes: ['game'] }])
    const p = co.onTargetPageSelected({ pageId: 'games', navigateTo: nav })
    expect(await p).toBe(true)
    expect(co.state.candidates.length).toBeGreaterThan(0)
    expect(co.state.phase).toBe('selecting-candidates')

    // confirm → 使用 GRV 真实 saveData（sqliteSavePageResources mock）
    const s = await co.confirm([co.state.candidates[0]], [])
    expect(s).not.toBeNull()
    expect((window as any).electronAPI.sqliteSavePageResources).toHaveBeenCalled()
    w.unmount()
  })

  it('新建文件夹确认 → 自动导入 → onImported 用捕获 folderId 刷新 refreshNode + 子计数', async () => {
    const w = await mountGRV()
    const co = (await import('../composables/useBatchImportCoordinator')).useBatchImportCoordinator()
    // spy 真实 folderTree.refreshNode（GRV 返回实例，对象方法可 spy）
    const refreshNodeSpy = vi.spyOn(w.vm.folderTree, 'refreshNode')

    // 触发新建文件夹确认（默认 mode='add'）→ 创建 folder(id='nf') → pendingFolderContext → auto-trigger 导入
    await w.vm.handleFolderConfirm({ name: 'NewFolder', syncTagsToNewImports: true })
    // 等待自动导入扫描完成（selectFolder + scanImportCandidates 异步）
    await new Promise(r => setTimeout(r, 30))
    await nextTick()

    expect(co.state.phase).toBe('selecting-candidates')
    expect(co.state.candidates.length).toBeGreaterThan(0)

    // confirm → onImported → refreshNode(capturedFolderId='nf')
    const s = await co.confirm([co.state.candidates[0]], [])
    expect(s?.succeeded).toBe(1)
    expect(refreshNodeSpy).toHaveBeenCalledTimes(1)
    // 参数必须是创建结果返回的原始 folderId 'nf'
    expect(refreshNodeSpy.mock.calls[0][0]).toBe('nf')
    // onImported 完整执行（无刷新失败错误）→ 子计数刷新 refreshFolderChildCounts 已执行
    expect(co.state.importError).toBe('')
    w.unmount()
  })

  it('文件夹窗口导入刷新：作用域感知，不使用 sqliteGetPageData，items 只含 folderChildren 子资源', async () => {
    const scopedResources = [
      { id: 'r1', resourceType: 'game', name: 'ScopedGame', resourcePath: 'C:\\fw\\r1.exe', tags: [] },
      { id: 'r2', resourceType: 'game', name: 'ScopedGame2', resourcePath: 'C:\\fw\\r2.exe', tags: [] },
    ]
    const folderChildrenMock = vi.fn(async () => ({ ok: true, data: scopedResources }))
    const w = await mountGRV({
      resourceType: 'Game',
      folderWindowScope: { folderId: 'fw-1', pageId: 'games' },
      folderChildrenImpl: folderChildrenMock,
    })
    const co = (await import('../composables/useBatchImportCoordinator')).useBatchImportCoordinator()
    const api = (window as any).electronAPI

    // 确认 GRV 注册了 context
    const registered = co.getRegisteredContext('games')
    expect(registered).toBeDefined()

    // 记录 sqliteGetPageData 调用次数（作用域刷新阶段必须为 0）
    const sqliteCallsBefore = api.sqliteGetPageData.mock.calls.length

    // 资源页入口扫描 → confirm → onImported（folder window 作用域）
    await co.openForResourcePage({
      pageId: 'games', resourceType: 'Game',
      existingItems: registered!.existingItems,
      saveData: registered!.saveData, notify: registered!.notify,
      onImported: registered!.onImported,
    })
    expect(co.state.phase).toBe('selecting-candidates')
    const s = await co.confirm([co.state.candidates[0]], [])
    expect(s?.succeeded).toBe(1)

    // folderChildren 使用正确的 folderId
    const fcCall = (folderChildrenMock.mock.calls[0] as any[])[0]
    expect((fcCall as any).folderId).toBe('fw-1')
    // 作用域刷新阶段 sqliteGetPageData 未被调用
    expect(api.sqliteGetPageData.mock.calls.length).toBe(sqliteCallsBefore)
    // items 只包含 folderChildren 返回的作用域资源
    const itemPaths = registered!.existingItems.value.map((x: any) => x.resourcePath?.value ?? x.resourcePath)
    expect(itemPaths).toContain('C:\\fw\\r1.exe')
    expect(itemPaths).toContain('C:\\fw\\r2.exe')
    expect(itemPaths).not.toContain('C:\\test\\a.exe')
    // loading 恢复 false
    expect(co.state.loading).toBe(false)
    w.unmount()
  })

  it('Audio 页面刷新：文件夹加载使用 folderQueryTypes（audio + audioFolder）', async () => {
    const folderListMock = vi.fn(async () => ({ ok: true, data: [] }))
    const w = await mountGRV({
      resourceType: 'Audio',
      folderListImpl: folderListMock,
      scanImpl: async () => ({ success: true, candidates: [
        { absolutePath: '/test/song.mp3', relativePath: 'song.mp3', kind: 'file' as const, name: 'song.mp3', extension: '.mp3', suggestedResourceType: null },
      ], warnings: [] }),
    })
    const co = (await import('../composables/useBatchImportCoordinator')).useBatchImportCoordinator()
    const registered = co.getRegisteredContext('audio')
    expect(registered).toBeDefined()
    expect(registered!.resourceType).toBe('Audio')

    // 记录 folderList 调用次数（mount 时会先加载一次）
    const before = folderListMock.mock.calls.length

    await co.openForResourcePage({
      pageId: 'audio', resourceType: 'Audio',
      existingItems: registered!.existingItems,
      saveData: registered!.saveData, notify: registered!.notify,
      onImported: registered!.onImported,
    })
    const s = await co.confirm([co.state.candidates[0]], [])
    expect(s?.succeeded).toBe(1)

    // onImported → reloadCurrentView → loadFolders → folderComposable.loadFolders('audio', folderQueryTypes)
    // folderQueryTypes.value === ['audio','audioFolder']（Audio 页面）
    const newCalls = folderListMock.mock.calls.slice(before)
    expect(newCalls.length).toBeGreaterThan(0)
    const lastCall = (newCalls[newCalls.length - 1] as any[])[0]
    expect((lastCall as any).pageId).toBe('audio')
    expect((lastCall as any).resourceType).toEqual(['audio', 'audioFolder'])
    w.unmount()
  })

  it('新建文件夹 ID 异步稳定：扫描期间修改 context，onImported 仍用捕获的 nf', async () => {
    // 真实 deferred 扫描（不固定 sleep），模拟竞态
    let resolveScan: ((v: any) => void) | null = null
    const deferredScan = () => new Promise<any>(r => { resolveScan = r })
    const w = await mountGRV({ scanImpl: deferredScan })
    const co = (await import('../composables/useBatchImportCoordinator')).useBatchImportCoordinator()
    const refreshNodeSpy = vi.spyOn(w.vm.folderTree, 'refreshNode')

    // 触发新建文件夹确认 → createFolder(id='nf') → auto-trigger 扫描（deferred，未完成）
    const confirmP = w.vm.handleFolderConfirm({ name: 'NF', syncTagsToNewImports: true })
    // 等待 createFolder 完成、auto-trigger 扫描已开始
    await new Promise(r => setTimeout(r, 20))
    await nextTick()
    expect(resolveScan).not.toBeNull() // 扫描已在等待 deferred

    // 扫描未完成期间：修改 coordinator 的 targetFolderContext（模拟 pendingFolderContext 变化场景）
    expect(co.state.targetFolderContext?.targetFolderId).toBe('nf')
    co.state.targetFolderContext = { targetFolderId: 'EVIL-CHANGED', syncFolderTags: false, folderTags: [] }
    await confirmP

    // 完成扫描
    resolveScan!({ success: true, candidates: [
      { absolutePath: '/test/a.exe', relativePath: 'a.exe', kind: 'file' as const, name: 'a.exe', extension: '.exe', suggestedResourceType: null },
    ], warnings: [] })
    await new Promise(r => setTimeout(r, 20))
    await nextTick()

    expect(co.state.phase).toBe('selecting-candidates')
    const s = await co.confirm([co.state.candidates[0]], [])
    expect(s?.succeeded).toBe(1)
    // v10：操作级不可变快照——确认读的是快照 'nf'，而非扫描期间被改成 EVIL-CHANGED 的 state.targetFolderContext
    const api = (window as any).electronAPI
    // GRV 保存链：saveData → sqliteSavePageResources(pageId, saveableData)；saveableData[0] 为导入资源的 getSaveData()
    const saveCalls = api.sqliteSavePageResources.mock.calls
    expect(saveCalls.length).toBeGreaterThan(0)
    const savedData = saveCalls[saveCalls.length - 1][1] as any[]
    expect(Array.isArray(savedData)).toBe(true)
    expect(savedData.length).toBeGreaterThan(0)
    const savedItem = savedData[0]
    expect(savedItem.parentFolderId).toBe('nf')
    expect(savedItem.parentFolderId).not.toBe('EVIL-CHANGED')
    // onImported 使用捕获的原始 'nf'，而非后来修改的 context id
    expect(refreshNodeSpy).toHaveBeenCalledTimes(1)
    expect(refreshNodeSpy.mock.calls[0][0]).toBe('nf')
    w.unmount()
  })

  it('文件夹窗口导入归属：保存的资源 parentFolderId === folderWindowScope.folderId，且刷新后 items 只含窗口资源', async () => {
    const scopedResources = [
      { id: 'r1', resourceType: 'game', name: 'ScopedGame', resourcePath: 'C:\\fw\\r1.exe', tags: [] },
    ]
    const folderChildrenMock = vi.fn(async () => ({ ok: true, data: scopedResources }))
    const w = await mountGRV({
      resourceType: 'Game',
      folderWindowScope: { folderId: 'fw-1', pageId: 'games' },
      folderChildrenImpl: folderChildrenMock,
    })
    const co = (await import('../composables/useBatchImportCoordinator')).useBatchImportCoordinator()
    const regCtx = co.getRegisteredContext('games')
    expect(regCtx).toBeDefined()
    // 注册上下文必须携带 folderWindowScope.folderId（clearPendingFolderContext 不丢失）
    expect(regCtx!.targetFolderContext?.targetFolderId).toBe('fw-1')

    // 记录 folderChildren 调用次数（挂载已调用一次）
    const fcCallsAtMount = folderChildrenMock.mock.calls.length

    await co.openForResourcePage({
      pageId: 'games', resourceType: 'Game',
      existingItems: regCtx!.existingItems, saveData: regCtx!.saveData, notify: regCtx!.notify,
      targetFolderContext: regCtx!.targetFolderContext,
      onImported: regCtx!.onImported,
    })
    const s = await co.confirm([co.state.candidates[0]], [])
    expect(s?.succeeded).toBe(1)

    // 文件夹窗口保存链：GRV saveData → scopedSaver → sqliteSaveResource(resourceType, getSaveData())
    const api = (window as any).electronAPI
    const saveResCalls = api.sqliteSaveResource.mock.calls
    expect(saveResCalls.length).toBeGreaterThan(0)
    const savedData = saveResCalls[saveResCalls.length - 1][1] as any
    expect(savedData.parentFolderId).toBe('fw-1')
    expect(savedData.parentFolderId).not.toBeNull()

    // 导入完成后 folderChildren 再次以 fw-1 调用（刷新调用，不止首次挂载）
    expect(folderChildrenMock.mock.calls.length).toBeGreaterThan(fcCallsAtMount)
    const lastFc = (folderChildrenMock.mock.calls[folderChildrenMock.mock.calls.length - 1] as any[])[0]
    expect(lastFc.folderId).toBe('fw-1')

    // 刷新后 items 只含当前文件夹资源（不含导入的 /test/a.exe）
    const itemPaths = regCtx!.existingItems.value.map((x: any) => x.resourcePath?.value ?? x.resourcePath)
    expect(itemPaths).toEqual(expect.arrayContaining(['C:\\fw\\r1.exe']))
    expect(itemPaths).not.toContain('/test/a.exe')
    w.unmount()
  })

  it('普通分类页无目标文件夹导入 → parentFolderId 为 null', async () => {
    const w = await mountGRV({ resourceType: 'Game' })
    const co = (await import('../composables/useBatchImportCoordinator')).useBatchImportCoordinator()
    const regCtx = co.getRegisteredContext('games')
    expect(regCtx).toBeDefined()
    expect(regCtx!.targetFolderContext).toBeNull() // 普通页无显式目标

    await co.openForResourcePage({
      pageId: 'games', resourceType: 'Game',
      existingItems: regCtx!.existingItems, saveData: regCtx!.saveData, notify: regCtx!.notify,
      onImported: regCtx!.onImported,
    })
    const s = await co.confirm([co.state.candidates[0]], [])
    expect(s?.succeeded).toBe(1)
    const api = (window as any).electronAPI
    const saveCalls = api.sqliteSavePageResources.mock.calls
    expect(saveCalls.length).toBeGreaterThan(0)
    const savedData = saveCalls[saveCalls.length - 1][1] as any[]
    expect(Array.isArray(savedData)).toBe(true)
    expect(savedData[0].parentFolderId).toBeNull()
    w.unmount()
  })

  it('普通分类页显式选择目标文件夹 → parentFolderId 使用显式目标', async () => {
    const w = await mountGRV({ resourceType: 'Game' })
    const co = (await import('../composables/useBatchImportCoordinator')).useBatchImportCoordinator()
    const regCtx = co.getRegisteredContext('games')
    expect(regCtx).toBeDefined()

    await co.openForResourcePage({
      pageId: 'games', resourceType: 'Game',
      existingItems: regCtx!.existingItems, saveData: regCtx!.saveData, notify: regCtx!.notify,
      targetFolderContext: { targetFolderId: 'explicit-7', syncFolderTags: false, folderTags: [] },
      onImported: regCtx!.onImported,
    })
    const s = await co.confirm([co.state.candidates[0]], [])
    expect(s?.succeeded).toBe(1)
    const api = (window as any).electronAPI
    const saveCalls = api.sqliteSavePageResources.mock.calls
    expect(saveCalls.length).toBeGreaterThan(0)
    const savedData = saveCalls[saveCalls.length - 1][1] as any[]
    expect(Array.isArray(savedData)).toBe(true)
    expect(savedData[0].parentFolderId).toBe('explicit-7')
    w.unmount()
  })

  it('resourceType 未传时继续使用已注册的 Game 页面', async () => {
    const w = await mountGRV({ omitResourceType: true })
    const api = (window as any).electronAPI
    expect(w.vm.resourceType).toBe('Game')
    expect(w.find('.generic-resource-view').exists()).toBe(true)
    expect(w.find('.generic-resource-view[role="status"]').exists()).toBe(false)
    expect(api.sqliteGetPageData).toHaveBeenCalled()
    w.unmount()
  })

  it('未知和原型继承的 resourceType 显示本地化状态并跳过资源页初始化', async () => {
    for (const resourceType of ['Unregistered', 'constructor']) {
      const w = await mountGRV({ resourceType })
      const api = (window as any).electronAPI
      expect(w.find('.generic-resource-view[role="status"]').text()).toMatch(/不支持的资源类型|Unsupported resource type/)
      expect(api.sqliteGetPageData).not.toHaveBeenCalled()
      expect(api.folderList).not.toHaveBeenCalled()
      expect(() => w.vm.updateFilterData()).not.toThrow()
      expect(() => w.vm.handleFilterEvent('filter-select', { filterKey: 'tags', itemName: 'x' })).not.toThrow()
      expect(w.emitted('filter-data-updated')).toBeUndefined()
      w.unmount()
    }
  })
})

// ============================================================================
// 5. 真实 Router + GenericResourceView 集成测试
// ============================================================================
describe('真实 Router + GenericResourceView 集成（不挂载 App.vue；navigateTo 走真实 router.push）', () => {
  const GRV_STUBS = {
    BaseView: { template: '<div class="base-view-stub"><slot /></div>' },
    FunGrid: { template: '<div class="fun-grid-stub"><slot /></div>' },
    MediaCard: { template: '<div class="media-card-stub" />' },
    ExpandableResourceFolderCard: { template: '<div class="erfc-stub" />' },
    FolderChildrenGrid: { template: '<div class="fcg-stub" />' },
    DetailPanel: { template: '<div />' },
    'fun-pagination': { template: '<div />' },
    'fun-empty-state': { template: '<div />' },
    'fun-context-menu': { template: '<div />' },
    GameToolbar: { template: '<div />' },
    ResourcesEditDialog: { template: '<div />' },
    ResourceFolderEditDialog: { template: '<div />' },
    FolderPickerDialog: { name: 'FolderPickerDialog', emits: ['create-new', 'select', 'close'], template: '<div />' },
    FolderDeleteConfirmDialog: { template: '<div />' },
    BookmarkImportDialog: { template: '<div />' },
    BatchAddTagDialog: { template: '<div />' },
    BatchDeleteTagDialog: { template: '<div />' },
    BatchDeleteConfirmDialog: { template: '<div />' },
    PathUpdateDialog: { template: '<div />' },
    ScraperUpdateDialog: { template: '<div />' },
    MediaGroupDetailPanel: { template: '<div />' },
    GroupCreateDialog: { template: '<div />' },
    GroupMergeConfirmDialog: { template: '<div />' },
    AlbumPagesGrid: { template: '<div />' },
    ComicViewer: { template: '<div />' },
    PdfReader: { template: '<div />' },
    TextReader: { template: '<div />' },
    EbookReader: { template: '<div />' },
    ContentView: { template: '<div />' },
    FolderVideosGrid: { template: '<div />' },
    'fun-button': { template: '<button class="fun-btn-stub" @click="$emit(\'click\')"><slot/></button>' },
  }

  async function setupRouterHost() {
    // electronAPI：GRV 全 API + readJsonFile 供 PageConfigLoader 加载 games 配置
    const readJsonFile = vi.fn(async (filePath: string) => {
      if (filePath === 'configs/pages/pageOrder.json') {
        return { success: true, data: [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }] }
      }
      if (filePath === 'configs/pages/GamePage.json') {
        return { success: true, data: {
          id: 'games', name: '游戏', icon: '', settingsKey: 'games', defaultPageSize: 20, resourceTypes: ['Game'],
          displayLayoutConfig: { minWidth: 150, maxWidth: 400 }, sortOptions: [],
          emptyStateConfig: { icon: '', title: '空', description: '空', buttonText: '添加', buttonAction: 'showAddDialog' },
          toolbarConfig: { items: [{ type: 'button', action: 'showAddDialog' }] },
          dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
          filterConfig: [],
        } }
      }
      return { success: false, error: `nf:${filePath}` }
    })
    ;(window as any).electronAPI = {
      readJsonFile, writeJsonFile: vi.fn(async () => ({ success: true })),
      folderList: vi.fn(async () => ({ ok: true, data: [{ id: 'existing-1', pageId: 'games', resourceType: 'game', name: 'Existing', parentFolderId: null, createdAt: '', updatedAt: '', tags: [] }] })),
      folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
      folderTreeChildren: vi.fn(async () => ({ ok: true, data: [] })),
      folderCreate: vi.fn(async () => ({ ok: true, data: { id: 'nf', pageId: 'games', resourceType: 'game', name: 'F', parentFolderId: null, createdAt: '', updatedAt: '', tags: [] } })),
      folderUpdate: vi.fn(async () => ({ ok: true, data: {} })),
      folderDelete: vi.fn(async () => ({ ok: true })),
      folderAssign: vi.fn(async () => ({ ok: true })),
      folderUnassign: vi.fn(async () => ({ ok: true })),
      folderGet: vi.fn(async () => ({ ok: true, data: null })),
      folderSyncTags: vi.fn(async () => ({ ok: true })),
      folderAssignMany: vi.fn(async () => ({ ok: true })),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
      sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
      checkFileExists: vi.fn(async () => ({ exists: true })),
      selectFolder: vi.fn(async () => ({ success: true, path: '/test' })),
      scanImportCandidates: vi.fn(async () => ({ success: true, candidates: [
        { absolutePath: '/test/a.exe', relativePath: 'a.exe', kind: 'file' as const, name: 'a.exe', extension: '.exe', suggestedResourceType: null },
      ], warnings: [] })),
      createStorageBinding: vi.fn(async () => ({ success: true, data: { binding: { id: 'b1' } } })),
      getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    }
    // 重置模块：PageConfigLoader / GRV / coordinator 共享同一 fresh 实例
    vi.resetModules()
    const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
    ;(PageConfigLoader as unknown as { instance: unknown }).instance = null
    const loader = PageConfigLoader.getInstance()
    await loader.ready()
    expect(loader.getPageConfig('games')).toBeTruthy()
    const cm = await import('../composables/useBatchImportCoordinator')
    cm.__resetCoordinatorForTest()
    const co = cm.useBatchImportCoordinator()

    // 真实 router（memory history）+ 真实 router-view host
    const { createRouter, createMemoryHistory } = await import('vue-router')
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: { template: '<div class="home-stub" />' } },
        { path: '/games', name: 'games', component: () => import('../components/MyhubResourceView.vue') },
      ],
    })
    const { mount } = await import('@vue/test-utils')
    const { default: i18n } = await import('../locales')
    const host = mount({ template: '<div id="app-host"><router-view /></div>' }, {
      global: { plugins: [router, createPinia(), i18n], stubs: GRV_STUBS },
    })
    await router.push({ name: 'home' })
    await nextTick()
    return { router, host, co, api: (window as any).electronAPI }
  }

  it('初始 games context 未注册 → coordinator navigateTo 走真实 router.push → GRV mounted 注册 → scan→confirm→saveData', async () => {
    const { router, host, co, api } = await setupRouterHost()
    // 初始在 home，games 未注册
    expect(co.getRegisteredContext('games')).toBeUndefined()

    // coordinator 全局入口：openFromGlobal → onTargetPageSelected(navigateTo=真实 router.push)。
    // 注：本测试不挂载 App.vue，未验证 App.vue 的 onTargetPageClick 处理函数本身；
    // 此处验证的是真实 Router + 路由后挂载的真实 GenericResourceView 注册链。
    await co.openFromGlobal([{ id: 'games', name: 'Game', icon: '', resourceTypes: ['game'] }])
    const p = co.onTargetPageSelected({
      pageId: 'games',
      // 与 App.navigateTo 同语义：真实 router.push({ name })
      navigateTo: (id: string) => { router.push({ name: id }) },
    })
    // 等待路由导航完成 → GRV mounted → registerPageContext → waiter 唤醒（轮询，避免固定 sleep 时序）
    await router.isReady()
    await vi.waitFor(() => {
      expect(co.getRegisteredContext('games')).toBeDefined()
    }, { timeout: 3000 })

    const ok = await p
    expect(ok).toBe(true)
    expect(co.state.candidates.length).toBeGreaterThan(0)
    expect(co.state.phase).toBe('selecting-candidates')

    // confirm → 真实 saveData（sqliteSavePageResources mock 被调用）
    const s = await co.confirm([co.state.candidates[0]], [])
    expect(s).not.toBeNull()
    expect(api.sqliteSavePageResources).toHaveBeenCalled()
    host.unmount()
  })
})
