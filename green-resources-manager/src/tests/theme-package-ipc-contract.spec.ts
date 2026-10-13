/**
 * 主题包主进程链路契约测试（第 21 阶段 Round 1 修复版 v2：真实窗口身份信任模型）
 *
 * 进程边界：renderer 不得直接访问 fs/path —— 主进程加载器
 * （electron/services/theme-package-loader.js）+ IPC handler
 * （electron/ipc/theme-package-handlers.js，真实窗口身份 + 主帧身份 + 精确 URL 校验）+ preload API。
 *
 * Round 1 修复后的 sender 信任模型（不再仅依赖 URL / parent / isDestroyed）：
 * - event.sender 必须是主进程窗口创建处登记的**同一个** webContents 对象
 *   （trusted-webcontents 登记表；伪造同 id 的不同对象拒绝）；
 * - senderFrame === sender.mainFrame（严格同一对象；子 frame 拒绝）；
 * - sender / mainFrame / senderFrame 任一缺失或销毁拒绝；
 * - 窗口销毁（unregister）后立即失去权限；
 * - URL 仍需精确应用入口 / dev origin 校验；
 * - 测试中的可信对象必须通过明确登记注入建立，普通对象默认不可信。
 *
 * 覆盖：
 * - 真实窗口身份矩阵（登记通过 / 未登记伪造拒绝 / 同 id 异对象拒绝 / 销毁失权）；
 * - 主帧身份矩阵（mainFrame 缺失 / senderFrame ≠ mainFrame / 子 frame 拒绝）；
 * - 精确入口 / dev origin 矩阵（大小写、错误 URL、HTTP 生产、外域 dev）；
 * - 公开错误码脱敏（绝不泄漏路径）；
 * - 主题根缺失 fail-closed（theme.missing）；
 * - 完整 list/get 契约（临时主题根，禁止真实 SaveData）；
 * - preload / global.d.ts 契约存在。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'

const loader = require('../../electron/services/theme-package-loader')
const { registerIpcHandlers, defaultIsTrustedSender } = require('../../electron/ipc/theme-package-handlers')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
const {
  registerTrustedWebContents,
  unregisterTrustedWebContents,
  clearTrustedWebContents,
} = require('../../electron/utils/trusted-webcontents')
import { createTempDir, type TempDir } from './helpers'

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

const APP_URL = 'file:///C:/app/dist/index.html'

/**
 * 构造并**登记**一个可信 sender（可信身份必须通过明确测试注入建立；
 * 普通对象默认不可信）。mainFrame 与 senderFrame 为同一对象。
 */
function makeTrustedSender(id: number, overrides: { url?: string; destroyed?: boolean; mainFrame?: object | null } = {}): { sender: any; senderFrame: object | null } {
  const mainFrame = overrides.mainFrame === undefined
    ? { url: overrides.url ?? APP_URL, parent: null }
    : overrides.mainFrame
  const sender = {
    id,
    isDestroyed: () => overrides.destroyed === true,
    mainFrame,
  }
  registerTrustedWebContents(sender, 'main')
  return { sender, senderFrame: mainFrame as object | null }
}

let tmp: TempDir
let themesRoot: string

beforeEach(() => {
  tmp = createTempDir()
  themesRoot = tmp.mkdir('SaveData/Themes')
  // 合法主题
  tmp.mkdir('SaveData/Themes/mytheme')
  tmp.writeFile('SaveData/Themes/mytheme/theme.json', JSON.stringify({
    id: 'mytheme', name: 'My Theme', base: 'light',
    background: { source: 'theme', path: 'bg.png' },
  }))
  tmp.writeFile('SaveData/Themes/mytheme/bg.png', PNG_1X1)
  // 损坏主题（应被 list 跳过 / get 返回公开错误码）
  tmp.mkdir('SaveData/Themes/broken')
  tmp.writeFile('SaveData/Themes/broken/theme.json', '{ broken json')
  // 伪造生产配置：应用入口 = C:/app/dist/index.html（Windows 大小写不敏感）
  configureSenderValidation({ isDev: false, indexPath: 'C:/app/dist/index.html' })
  clearTrustedWebContents()
})

afterEach(() => {
  clearTrustedWebContents()
  tmp.cleanup()
})

function makeIpc() {
  const calls: Array<{ channel: string; handler: (e: unknown, ...a: unknown[]) => unknown }> = []
  const ipcMain = { handle: (channel: string, handler: (e: unknown, ...a: unknown[]) => unknown) => calls.push({ channel, handler }) }
  registerIpcHandlers(ipcMain as any, { getThemesRoot: () => themesRoot })
  return calls
}

describe('真实窗口身份信任模型（Round 1 修复）', () => {
  it('普通对象伪造正确生产 URL 且未登记 → 拒绝', async () => {
    const [list] = makeIpc()
    // 无任何登记；纯伪造对象（isDestroyed false、parent null、URL 完全正确）
    const forged = { sender: { id: 999, isDestroyed: () => false }, senderFrame: { url: APP_URL, parent: null } }
    expect(defaultIsTrustedSender(forged)).toBe(false)
    const result = await (list.handler(forged) as Promise<any>)
    expect(result.ok).toBe(false)
    expect(result.error).toBe('theme.invalid')
  })

  it('伪造相同 sender.id 但不是登记的真实 sender 对象 → 拒绝', async () => {
    // 登记真实对象（id=7）
    const trusted = makeTrustedSender(7)
    expect(defaultIsTrustedSender(trusted)).toBe(true)
    // 伪造：相同 id、相同 URL/mainFrame 形态，但是**另一个对象**
    const impostor = {
      sender: { id: 7, isDestroyed: () => false, mainFrame: { url: APP_URL, parent: null } },
      senderFrame: { url: APP_URL, parent: null },
    }
    expect(defaultIsTrustedSender(impostor)).toBe(false)
  })

  it('已登记主窗口 sender（注入建立）→ 通过', async () => {
    const [list] = makeIpc()
    const trusted = makeTrustedSender(1)
    const result = await (list.handler(trusted) as Promise<any>)
    expect(result.ok).toBe(true)
    expect(result.themes).toHaveLength(1)
    expect(result.themes[0].id).toBe('mytheme')
  })

  it('已登记文件夹窗口 sender（注入建立）→ 通过', async () => {
    const [list] = makeIpc()
    // 文件夹窗口同样经 registerTrustedWebContents 登记（id=2 代表文件夹窗口）
    const trusted = makeTrustedSender(2)
    const result = await (list.handler(trusted) as Promise<any>)
    expect(result.ok).toBe(true)
    expect(result.themes).toHaveLength(1)
  })

  it('已登记但 sender 已销毁 → 拒绝', async () => {
    const [list] = makeIpc()
    const destroyed = makeTrustedSender(3, { destroyed: true })
    expect(defaultIsTrustedSender(destroyed)).toBe(false)
    const result = await (list.handler(destroyed) as Promise<any>)
    expect(result.ok).toBe(false)
  })

  it('窗口销毁（unregister）后 → 立即失去权限', async () => {
    const [list] = makeIpc()
    const wc = { id: 5, isDestroyed: () => false, mainFrame: { url: APP_URL, parent: null } }
    registerTrustedWebContents(wc, 'main')
    expect(defaultIsTrustedSender({ sender: wc, senderFrame: wc.mainFrame })).toBe(true)
    unregisterTrustedWebContents(wc)
    expect(defaultIsTrustedSender({ sender: wc, senderFrame: wc.mainFrame })).toBe(false)
    const result = await (list.handler({ sender: wc, senderFrame: wc.mainFrame }) as Promise<any>)
    expect(result.ok).toBe(false)
  })

  it('sender 缺 mainFrame → 拒绝（即使已登记）', async () => {
    const wc = { id: 6, isDestroyed: () => false }
    registerTrustedWebContents(wc, 'main')
    const forged = { sender: wc, senderFrame: { url: APP_URL, parent: null } }
    expect(defaultIsTrustedSender(forged)).toBe(false)
  })

  it('senderFrame 与 sender.mainFrame 不是同一对象 → 拒绝', async () => {
    // 已登记 sender，mainFrame 存在；但事件里 senderFrame 是另一个"看起来一样"的对象
    const wc = { id: 8, isDestroyed: () => false, mainFrame: { url: APP_URL, parent: null } }
    registerTrustedWebContents(wc, 'main')
    const forged = { sender: wc, senderFrame: { url: APP_URL, parent: null } }
    expect(forged.senderFrame === forged.sender.mainFrame).toBe(false)
    expect(defaultIsTrustedSender(forged)).toBe(false)
  })

  it('sender / senderFrame 任一缺失 → 拒绝', async () => {
    const trusted = makeTrustedSender(9)
    expect(defaultIsTrustedSender({ sender: trusted.sender })).toBe(false)
    expect(defaultIsTrustedSender({ senderFrame: trusted.senderFrame })).toBe(false)
    expect(defaultIsTrustedSender({})).toBe(false)
    expect(defaultIsTrustedSender(null)).toBe(false)
    expect(defaultIsTrustedSender(undefined)).toBe(false)
  })
})

describe('主帧身份与 URL 精确校验（登记后仍需通过）', () => {
  it('子 frame（senderFrame.parent 非 null，即使与 mainFrame 同对象）→ 拒绝', async () => {
    const [list] = makeIpc()
    const mainFrame = { url: APP_URL, parent: {} } // 顶层帧 parent 必须为 null
    const wc = { id: 10, isDestroyed: () => false, mainFrame }
    registerTrustedWebContents(wc, 'main')
    const subframe = { sender: wc, senderFrame: mainFrame }
    expect(defaultIsTrustedSender(subframe)).toBe(false)
    const result = await (list.handler(subframe) as Promise<any>)
    expect(result.ok).toBe(false)
  })

  it('伪造 file:///C:/evil/index.html（已登记 sender）→ 拒绝（不是任何 file: URL 都可信）', async () => {
    const [list] = makeIpc()
    const evil = makeTrustedSender(11, { url: 'file:///C:/evil/index.html' })
    expect(defaultIsTrustedSender(evil)).toBe(false)
    const result = await (list.handler(evil) as Promise<any>)
    expect(result.ok).toBe(false)
    expect(result.error).toBe('theme.invalid')
  })

  it('生产环境 HTTP URL（已登记）→ 拒绝', async () => {
    const [list] = makeIpc()
    configureSenderValidation({ isDev: false, indexPath: 'C:/app/dist/index.html' })
    const httpProd = makeTrustedSender(12, { url: 'http://localhost:8080/index.html' })
    expect(defaultIsTrustedSender(httpProd)).toBe(false)
    const result = await (list.handler(httpProd) as Promise<any>)
    expect(result.ok).toBe(false)
  })

  it('大小写不同的应用入口（Windows）→ 通过（已登记）', async () => {
    const [list] = makeIpc()
    const trusted = makeTrustedSender(13, { url: 'file:///C:/APP/DIST/INDEX.HTML' })
    const result = await (list.handler(trusted) as Promise<any>)
    expect(result.ok).toBe(true)
  })

  it('dev origin（http://localhost:5173，已登记）→ 通过；外域 http → 拒绝', async () => {
    configureSenderValidation({ isDev: true, indexPath: null })
    const [list] = makeIpc()
    const dev = makeTrustedSender(14, { url: 'http://localhost:5173/index.html' })
    expect(defaultIsTrustedSender(dev)).toBe(true)
    const devResult = await (list.handler(dev) as Promise<any>)
    expect(devResult.ok).toBe(true)

    const evilHttp = makeTrustedSender(15, { url: 'http://evil.example.com/index.html' })
    expect(defaultIsTrustedSender(evilHttp)).toBe(false)
    const evilResult = await (list.handler(evilHttp) as Promise<any>)
    expect(evilResult.ok).toBe(false)
    configureSenderValidation({ isDev: false, indexPath: 'C:/app/dist/index.html' })
  })

  it('错误只返回公开错误码，不泄漏路径/堆栈', async () => {
    const [list, get] = makeIpc()
    // 损坏主题 get → 公开错误码
    const trusted = makeTrustedSender(16)
    const bad = await (get.handler(trusted, 'broken') as Promise<any>)
    expect(bad.ok).toBe(false)
    expect(bad.error).toBe('theme.invalid')
    expect(String(bad.error)).not.toMatch(/[\\/]/)
    expect(String(bad.error)).not.toMatch(/Error|at /i)
    // list 跳过损坏包，错误对象里也没有路径
    const good = await (list.handler(trusted) as Promise<any>)
    expect(good.ok).toBe(true)
    expect(JSON.stringify(good)).not.toMatch(/C:[/\\]|tmp|SaveData/)
  })
})

describe('主进程链路真实可调用（主题根注入）', () => {
  it('list：返回已校验脱敏摘要；损坏包跳过', async () => {
    const [list] = makeIpc()
    const result = await (list.handler(makeTrustedSender(20)) as Promise<any>)
    expect(result.ok).toBe(true)
    expect(result.themes).toHaveLength(1)
    expect(result.themes[0]).toEqual({ id: 'mytheme', name: 'My Theme', base: 'light' })
  })

  it('list 不暴露已退役 light 包 ID，同时保留其他 base=light 自定义包', async () => {
    tmp.mkdir('SaveData/Themes/light')
    tmp.writeFile('SaveData/Themes/light/theme.json', JSON.stringify({ id: 'light', name: 'Retired', base: 'light' }))
    const [list] = makeIpc()

    const result = await (list.handler(makeTrustedSender(23)) as Promise<any>)
    expect(result.ok).toBe(true)
    expect(result.themes.map((theme: { id: string }) => theme.id)).toContain('mytheme')
    expect(result.themes.map((theme: { id: string }) => theme.id)).not.toContain('light')
  })

  it('get：返回主题摘要（不包含 resolvedPath 等绝对路径）', async () => {
    const [, get] = makeIpc()
    const result = await (get.handler(makeTrustedSender(21), 'mytheme') as Promise<any>)
    expect(result.ok).toBe(true)
    expect(result.theme.id).toBe('mytheme')
    expect(result.theme.background).toEqual({ source: 'theme', path: 'bg.png' })
    expect(JSON.stringify(result)).not.toContain('resolvedPath')
    expect(JSON.stringify(result)).not.toMatch(/C:[/\\]|tmp/)
  })

  it('get 非法 themeId → theme.invalid', async () => {
    const [, get] = makeIpc()
    for (const badId of ['../evil', 'a b', 'x'.repeat(65), '', null, 42]) {
      const result = await (get.handler(makeTrustedSender(22), badId as any) as Promise<any>)
      expect(result.ok).toBe(false)
      expect(result.error).toBe('theme.invalid')
    }
  })

  it('主题根缺失 → theme.missing（fail-closed，不猜测 SaveData）', async () => {
    const calls: Array<{ channel: string; handler: (e: unknown) => unknown }> = []
    const ipcMain = { handle: (channel: string, handler: (e: unknown) => unknown) => calls.push({ channel, handler }) }
    registerIpcHandlers(ipcMain as any, { getThemesRoot: () => null })
    const result = await (calls[0].handler(makeTrustedSender(23)) as Promise<any>)
    expect(result.ok).toBe(false)
    expect(result.error).toBe('theme.missing')
  })

  it('加载器直接调用：损坏/缺失/越根返回公开错误码（不抛内部异常）', () => {
    // 缺失
    const missing = loader.loadThemePackage(path.join(themesRoot, 'ghost'), { themesRoot })
    expect(missing.ok).toBe(false)
    if (missing.ok === false) expect(missing.error).toBe('theme.missing')
    // 损坏
    const broken = loader.loadThemePackage(path.join(themesRoot, 'broken'), { themesRoot })
    expect(broken.ok).toBe(false)
    if (broken.ok === false) expect(broken.error).toBe('theme.invalid')
    // 相似前缀（Themes-evil 不在根内）
    const evilDir = tmp.mkdir('SaveData/Themes-evil/x')
    tmp.writeFile('SaveData/Themes-evil/x/theme.json', JSON.stringify({ id: 'x', name: 'x', base: 'light' }))
    const evil = loader.loadThemePackage(evilDir, { themesRoot })
    expect(evil.ok).toBe(false)
    if (evil.ok === false) expect(evil.error).toBe('theme.unsafe')
    // fail-closed：缺根抛错
    expect(() => loader.loadThemePackage(path.join(themesRoot, 'mytheme'), { themesRoot: '' })).toThrow()
  })
})

describe('preload / global.d.ts 契约', () => {
  it('electron/preload.js 暴露只读 list/get API', () => {
    const preload = fs.readFileSync(path.resolve(process.cwd(), 'electron/preload.js'), 'utf-8')
    expect(preload).toContain('themePackagesList')
    expect(preload).toContain('themePackagesGet')
    expect(preload).toContain("'themePackages:list'")
    expect(preload).toContain("'themePackages:get'")
  })

  it('public/preload.js 暴露只读 list/get API', () => {
    const preload = fs.readFileSync(path.resolve(process.cwd(), 'public/preload.js'), 'utf-8')
    expect(preload).toContain('themePackagesList')
    expect(preload).toContain('themePackagesGet')
  })

  it('src/global.d.ts 声明契约（含公开错误码枚举）', () => {
    const dts = fs.readFileSync(path.resolve(process.cwd(), 'src/global.d.ts'), 'utf-8')
    expect(dts).toContain('themePackagesList')
    expect(dts).toContain('themePackagesGet')
    expect(dts).toContain('ThemePackagesListResponse')
    expect(dts).toContain("'theme.invalid'")
    expect(dts).toContain("'theme.missing'")
    expect(dts).toContain("'theme.tooLarge'")
    expect(dts).toContain("'theme.unsafe'")
  })

  it('electron/main.js 注册 themePackageHandlers（现有主进程初始化方式）', () => {
    const mainJs = fs.readFileSync(path.resolve(process.cwd(), 'electron/main.js'), 'utf-8')
    expect(mainJs).toContain("require('./ipc/theme-package-handlers')")
    expect(mainJs).toContain('themePackageHandlers.registerIpcHandlers')
    // Round 21A：主题根经 data-root 解析，默认仍为 <cwd>/SaveData/Themes
    expect(mainJs).toContain('getThemesRoot')
    expect(mainJs).toContain('dataRoot.getSaveDataDir()')
    expect(mainJs).toContain("'Themes'")
  })

  it('主窗口/文件夹窗口创建处登记可信 webContents（真实身份来源 + 明确角色 + 绑定页面策略）', () => {
    const mainWindowJs = fs.readFileSync(path.resolve(process.cwd(), 'electron/window/main-window.js'), 'utf-8')
    expect(mainWindowJs).toContain("require('../utils/trusted-webcontents')")
    expect(mainWindowJs).toContain("registerTrustedWebContents(mainWindowTrustedContents, 'main', { type: 'main' })")
    expect(mainWindowJs).toContain('unregisterTrustedWebContents')
    const folderWindowJs = fs.readFileSync(path.resolve(process.cwd(), 'electron/window/folder-window.js'), 'utf-8')
    expect(folderWindowJs).toContain("require('../utils/trusted-webcontents')")
    expect(folderWindowJs).toContain("registerTrustedWebContents(folderTrustedContents, 'folder', { type: 'folder' })")
    expect(folderWindowJs).toContain('unregisterTrustedWebContents')
  })

  it('renderer 客户端 fail-closed：无 preload API 时返回公开错误码', async () => {
    const { listThemePackages, getThemePackage } = await import('../utils/themePackage')
    const before = (window as any).electronAPI
    delete (window as any).electronAPI
    const list = await listThemePackages()
    expect(list.ok).toBe(false)
    if (list.ok === false) expect(list.error).toBe('theme.missing')
    const get = await getThemePackage('mytheme')
    expect(get.ok).toBe(false)
    if (get.ok === false) expect(get.error).toBe('theme.missing')
    if (before !== undefined) (window as any).electronAPI = before
  })

  it('renderer 客户端经 preload 契约取数（脱敏摘要）', async () => {
    const { listThemePackages, getThemePackage, getKnownThemeIds } = await import('../utils/themePackage')
    ;(window as any).electronAPI = {
      themePackagesList: async () => ({ ok: true, themes: [{ id: 'pkg-a', name: 'A', base: 'dark' }] }),
      themePackagesGet: async (id: string) => (id === 'pkg-a'
        ? { ok: true, theme: { id: 'pkg-a', name: 'A', base: 'dark' } }
        : { ok: false, error: 'theme.missing' }),
    }
    const list = await listThemePackages()
    expect(list.ok).toBe(true)
    if (list.ok) expect(list.themes[0].id).toBe('pkg-a')

    const get = await getThemePackage('pkg-a')
    expect(get.ok).toBe(true)
    const miss = await getThemePackage('nope')
    expect(miss.ok).toBe(false)
    if (miss.ok === false) expect(miss.error).toBe('theme.missing')

    const known = await getKnownThemeIds()
    expect(known).toContain('pkg-a')
    expect(known).toContain('auto') // 内置
    delete (window as any).electronAPI
  })
})

// Explicit Windows runtime for these existing drive-letter IPC page fixtures.
// Native Linux allow/deny behavior is covered in linux-local-pages.spec.ts.
const pagePlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => Object.defineProperty(process, 'platform', { ...pagePlatformDescriptor, value: 'win32' }))
afterEach(() => Object.defineProperty(process, 'platform', pagePlatformDescriptor))
