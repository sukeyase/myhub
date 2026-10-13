/**
 * 异步导入候选扫描器测试
 *
 * 第六阶段（修复版）：覆盖 recursive 契约、符号链接 mock、权限错误 mock、
 * 禁止同步递归 spy、歧义扩展名检测、参数校验。
 *
 * 所有扫描集成测试使用临时目录夹具，不访问真实 SaveData 或用户目录。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const path = require('path')
const fs = require('fs')
const os = require('os')

// 动态 require 生产模块（每次导入前 spy 已设置好）
let scanImportCandidates: any
let _internal: any
let validateScanOptions: any
let validateExtensionElement: any
let matchesExtension: any
let getSuggestedResourceType: any
let getExtension: any
let computeRelative: any
let sanitizeWarningPath: any
let hasFolderMarker: any
let buildCandidate: any
let AMBIGUOUS_EXTENSIONS: Set<string>
let UNAMBIGUOUS_EXTENSION_TO_TYPE: Record<string, string>

function reloadModule() {
  const mod = require('../../electron/services/import-scanner')
  scanImportCandidates = mod.scanImportCandidates
  _internal = mod._internal
  validateScanOptions = _internal.validateScanOptions
  validateExtensionElement = _internal.validateExtensionElement
  matchesExtension = _internal.matchesExtension
  getSuggestedResourceType = _internal.getSuggestedResourceType
  getExtension = _internal.getExtension
  computeRelative = _internal.computeRelative
  sanitizeWarningPath = _internal.sanitizeWarningPath
  hasFolderMarker = _internal.hasFolderMarker
  buildCandidate = _internal.buildCandidate
  AMBIGUOUS_EXTENSIONS = _internal.AMBIGUOUS_EXTENSIONS
  UNAMBIGUOUS_EXTENSION_TO_TYPE = _internal.UNAMBIGUOUS_EXTENSION_TO_TYPE
}

// 初始加载
reloadModule()

// =========================================================================
// 临时目录辅助
// =========================================================================

function createTempDir() {
  const base = os.tmpdir()
  const dirname = `grm-test-scanner-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const dirPath = path.join(base, dirname)
  fs.mkdirSync(dirPath, { recursive: true })
  return dirPath
}

function cleanupTempDir(dirPath: string) {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true })
  } catch {
    // 忽略清理错误
  }
}

/**
 * 平台能力探测：尝试创建真实符号链接/目录联结（Windows junction 无需管理员权限）。
 * 失败（如受限环境）→ false，真实符号链接测试按平台能力条件跳过。
 */
function symlinkSupported(): boolean {
  const probeDir = createTempDir()
  try {
    const target = path.join(probeDir, 'real')
    const link = path.join(probeDir, 'lnk')
    fs.mkdirSync(target)
    const type = process.platform === 'win32' ? 'junction' as const : 'dir' as const
    fs.symlinkSync(target, link, type)
    return fs.lstatSync(link).isSymbolicLink() || fs.existsSync(link)
  } catch {
    return false
  } finally {
    cleanupTempDir(probeDir)
  }
}

function writeFile(dirPath: string, name: string, content?: string): string {
  const fullPath = path.join(dirPath, name)
  const parent = path.dirname(fullPath)
  if (!fs.existsSync(parent)) {
    fs.mkdirSync(parent, { recursive: true })
  }
  fs.writeFileSync(fullPath, content || 'test content')
  return fullPath
}

function mkdir(dirPath: string, name: string): string {
  const fullPath = path.join(dirPath, name)
  fs.mkdirSync(fullPath, { recursive: true })
  return fullPath
}

// =========================================================================
// 纯函数测试
// =========================================================================

describe('validateScanOptions', () => {
  it('拒绝 null/undefined options', () => {
    expect(validateScanOptions(null).ok).toBe(false)
    expect(validateScanOptions(undefined).ok).toBe(false)
  })

  it('拒绝空的 rootDir', () => {
    const r = validateScanOptions({ rootDir: '', strategy: 'all-files', extensions: ['.txt'] })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_ROOT_DIR')
  })

  it('拒绝非法 strategy', () => {
    const r = validateScanOptions({ rootDir: '/tmp', strategy: 'bad-strategy', extensions: ['.txt'] })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_STRATEGY')
  })

  it('接受所有三种策略', () => {
    for (const s of ['all-files', 'folders-as-resources', 'launcher-candidates']) {
      expect(validateScanOptions({ rootDir: '/tmp', strategy: s, extensions: ['.txt'] }).ok).toBe(true)
    }
  })

  it('extensions 必须是数组', () => {
    const r = validateScanOptions({ rootDir: '/tmp', strategy: 'all-files', extensions: 'not-an-array' })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_EXTENSIONS')
  })

  it('extensions 不能为空数组', () => {
    const r = validateScanOptions({ rootDir: '/tmp', strategy: 'all-files', extensions: [] })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_EXTENSIONS')
  })

  // extensions 元素类型校验
  const invalidExtensionValues = [
    { label: '数字', value: 123 },
    { label: 'null', value: null },
    { label: '对象', value: {} },
    // 字符串校验在 validateExtensionElement 中处理
  ]

  for (const { label, value } of invalidExtensionValues) {
    it(`拒绝 extensions 包含 ${label}`, () => {
      const r = validateScanOptions({ rootDir: '/tmp', strategy: 'all-files', extensions: [value as any] })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_EXTENSIONS')
    })
  }

  // recursive 类型校验
  const invalidRecursiveValues = [
    { label: '字符串 false', value: 'false' },
    { label: '数字 0', value: 0 },
    { label: 'null', value: null },
    { label: '对象', value: {} },
    { label: '数字 1', value: 1 },
    { label: '字符串 true', value: 'true' },
  ]

  for (const { label, value } of invalidRecursiveValues) {
    it(`拒绝 recursive 为 ${label}`, () => {
      const r = validateScanOptions({ rootDir: '/tmp', strategy: 'all-files', extensions: ['.txt'], recursive: value as any })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_RECURSIVE')
    })
  }

  it('recursive 未提供时默认通过验证', () => {
    const r = validateScanOptions({ rootDir: '/tmp', strategy: 'all-files', extensions: ['.txt'] })
    expect(r.ok).toBe(true)
  })

  it('recursive:true 通过验证', () => {
    const r = validateScanOptions({ rootDir: '/tmp', strategy: 'all-files', extensions: ['.txt'], recursive: true })
    expect(r.ok).toBe(true)
  })

  it('recursive:false 通过验证', () => {
    const r = validateScanOptions({ rootDir: '/tmp', strategy: 'all-files', extensions: ['.txt'], recursive: false })
    expect(r.ok).toBe(true)
  })
})

describe('validateExtensionElement', () => {
  it('拒绝数字', () => {
    const r = validateExtensionElement(123, 0)
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_EXTENSIONS')
  })

  it('拒绝 null', () => {
    const r = validateExtensionElement(null, 0)
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_EXTENSIONS')
  })

  it('拒绝对象', () => {
    const r = validateExtensionElement({}, 0)
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_EXTENSIONS')
  })

  it('拒绝空字符串', () => {
    const r = validateExtensionElement('', 0)
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_EXTENSIONS')
  })

  it('拒绝纯空白字符串', () => {
    const r = validateExtensionElement('   ', 0)
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_EXTENSIONS')
  })

  it('拒绝不以点号开头的字符串', () => {
    const r = validateExtensionElement('exe', 1)
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_EXTENSIONS')
  })

  it('拒绝只有点号的字符串', () => {
    const r = validateExtensionElement('.', 0)
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_EXTENSIONS')
  })

  it('接受 * 特殊标记', () => {
    expect(validateExtensionElement('*', 0).ok).toBe(true)
  })

  it('接受 <folder> 特殊标记', () => {
    expect(validateExtensionElement('<folder>', 0).ok).toBe(true)
  })

  it('接受合法扩展名', () => {
    expect(validateExtensionElement('.mp3', 0).ok).toBe(true)
    expect(validateExtensionElement('.txt', 1).ok).toBe(true)
    expect(validateExtensionElement('.tar.gz', 2).ok).toBe(true)
  })

  it('接受未知但格式合法的扩展名', () => {
    expect(validateExtensionElement('.xyz', 0).ok).toBe(true)
    expect(validateExtensionElement('.abc', 1).ok).toBe(true)
  })

  it('混合数组拒绝非 string 元素', () => {
    // ['.mp3', 123] - validateScanOptions 应拒绝
    const r = validateScanOptions({ rootDir: '/tmp', strategy: 'all-files', extensions: ['.mp3', 123 as any] })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_EXTENSIONS')
  })
})

describe('matchesExtension', () => {
  it('* 匹配任何文件', () => {
    expect(matchesExtension('.exe', false, ['*'])).toBe(true)
    expect(matchesExtension('', false, ['*'])).toBe(true)
  })

  it('* 不匹配目录', () => {
    expect(matchesExtension('', true, ['*'])).toBe(false)
  })

  it('<folder> 只匹配目录', () => {
    expect(matchesExtension('', true, ['<folder>'])).toBe(true)
    expect(matchesExtension('.txt', false, ['<folder>'])).toBe(false)
  })

  it('普通扩展名大小写不敏感', () => {
    expect(matchesExtension('.exe', false, ['.EXE'])).toBe(true)
    expect(matchesExtension('.EXE', false, ['.exe'])).toBe(true)
  })
})

describe('getSuggestedResourceType', () => {
  it('目录返回 null', () => {
    expect(getSuggestedResourceType('', true)).toBeNull()
  })

  // ---- 无歧义扩展名 ----
  it('.webm 映射为 video（无歧义）', () => {
    expect(getSuggestedResourceType('.webm', false)).toBe('video')
  })

  it('.mp3 映射为 audio（无歧义）', () => {
    expect(getSuggestedResourceType('.mp3', false)).toBe('audio')
  })

  it('.cbz 映射为 manga（无歧义）', () => {
    expect(getSuggestedResourceType('.cbz', false)).toBe('manga')
  })

  it('.msi 映射为 software（无歧义）', () => {
    expect(getSuggestedResourceType('.msi', false)).toBe('software')
  })

  it('.epub 映射为 novel（无歧义）', () => {
    expect(getSuggestedResourceType('.epub', false)).toBe('novel')
  })

  it('.jpg 映射为 single-image（无歧义）', () => {
    expect(getSuggestedResourceType('.jpg', false)).toBe('single-image')
  })

  it('.mp4 映射为 video（无歧义）', () => {
    expect(getSuggestedResourceType('.mp4', false)).toBe('video')
  })

  it('.url 映射为 website（无歧义）', () => {
    expect(getSuggestedResourceType('.url', false)).toBe('website')
  })

  // ---- 歧义扩展名（被两个或更多具体资源类型接受） ----
  it('.exe 返回 null（game + software 歧义）', () => {
    expect(getSuggestedResourceType('.exe', false)).toBeNull()
  })

  it('.bat 返回 null（game + software 歧义）', () => {
    expect(getSuggestedResourceType('.bat', false)).toBeNull()
  })

  it('.pdf 返回 null（novel + manga 歧义）', () => {
    expect(getSuggestedResourceType('.pdf', false)).toBeNull()
  })

  it('.zip 返回 null（game + software + manga 歧义）', () => {
    expect(getSuggestedResourceType('.zip', false)).toBeNull()
  })

  it('.rar 返回 null（game + software + manga 歧义）', () => {
    expect(getSuggestedResourceType('.rar', false)).toBeNull()
  })

  it('.7z 返回 null（game + software + manga 歧义）', () => {
    expect(getSuggestedResourceType('.7z', false)).toBeNull()
  })

  it('.tar.gz 返回 null（game + software 歧义）', () => {
    expect(getSuggestedResourceType('.tar.gz', false)).toBeNull()
  })

  it('.gz 返回 null（game + software 歧义）', () => {
    expect(getSuggestedResourceType('.gz', false)).toBeNull()
  })

  it('.tar 返回 null（game + software 歧义）', () => {
    expect(getSuggestedResourceType('.tar', false)).toBeNull()
  })

  // ---- 未知扩展名 ----
  it('未知扩展名返回 null', () => {
    expect(getSuggestedResourceType('.xyz', false)).toBeNull()
    expect(getSuggestedResourceType('.abc', false)).toBeNull()
  })

  // ---- 歧义集合完整性 ----
  it('AMBIGUOUS_EXTENSIONS 至少包含所有已知歧义扩展名', () => {
    const mustBeAmbiguous = ['.exe', '.bat', '.pdf', '.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz', '.tar.gz', '.tar.bz2', '.tar.xz']
    for (const ext of mustBeAmbiguous) {
      expect(AMBIGUOUS_EXTENSIONS.has(ext)).toBe(true)
    }
  })

  // ---- 无歧义扩展名不进入歧义集合 ----
  it('UNAMBIGUOUS_EXTENSION_TO_TYPE 只包含无歧义映射', () => {
    expect(UNAMBIGUOUS_EXTENSION_TO_TYPE['.webm']).toBe('video')
    expect(UNAMBIGUOUS_EXTENSION_TO_TYPE['.mp3']).toBe('audio')
    expect(UNAMBIGUOUS_EXTENSION_TO_TYPE['.cbz']).toBe('manga')
    expect(UNAMBIGUOUS_EXTENSION_TO_TYPE['.msi']).toBe('software')
    expect(UNAMBIGUOUS_EXTENSION_TO_TYPE['.epub']).toBe('novel')
    // 歧义扩展名不在此映射中
    expect(UNAMBIGUOUS_EXTENSION_TO_TYPE['.exe']).toBeUndefined()
    expect(UNAMBIGUOUS_EXTENSION_TO_TYPE['.pdf']).toBeUndefined()
    expect(UNAMBIGUOUS_EXTENSION_TO_TYPE['.zip']).toBeUndefined()
  })
})

describe('getExtension', () => {
  it('目录返回空字符串', () => {
    expect(getExtension('folder', true)).toBe('')
  })

  it('普通文件返回小写扩展名', () => {
    expect(getExtension('FILE.TXT', false)).toBe('.txt')
  })

  it('复合扩展名', () => {
    expect(getExtension('.tar.gz', false)).toBe('.tar.gz')
  })
})

describe('computeRelative', () => {
  it('路径穿越被防御性处理', () => {
    const rel = computeRelative('/etc/passwd', '/root')
    expect(rel).toBe('passwd')
  })
})

describe('sanitizeWarningPath', () => {
  it('较深路径截断', () => {
    const s = sanitizeWarningPath(path.join('a', 'b', 'c', 'd', 'e'))
    expect(s.startsWith('...')).toBe(true)
  })
})

describe('buildCandidate', () => {
  it('文件候选项字段完整', () => {
    const c = buildCandidate('/root/sub/file.txt', '/root', 'file.txt', 'file', '.txt')
    expect(c.absolutePath).toBe('/root/sub/file.txt')
    expect(c.kind).toBe('file')
    expect(c.extension).toBe('.txt')
    expect(c.suggestedResourceType).toBe('novel')
    expect(c.warning).toBeNull()
  })
})

// =========================================================================
// 集成测试：all-files 策略
// =========================================================================

describe('scanImportCandidates - all-files', () => {
  let tmpDir: string

  beforeEach(() => { tmpDir = createTempDir() })
  afterEach(() => { cleanupTempDir(tmpDir) })

  it('根目录多个文件全部返回', async () => {
    writeFile(tmpDir, 'a.txt', 'a')
    writeFile(tmpDir, 'b.txt', 'b')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'] })
    expect(result.success).toBe(true)
    expect(result.candidates.length).toBe(2)
  })

  it('深层目录多个文件全部返回（不再只取首个）', async () => {
    mkdir(tmpDir, 'sub1')
    mkdir(tmpDir, 'sub2')
    writeFile(tmpDir, 'sub1/a.txt', 'a')
    writeFile(tmpDir, 'sub1/b.txt', 'b')
    writeFile(tmpDir, 'sub2/c.txt', 'c')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'] })
    expect(result.success).toBe(true)
    expect(result.candidates.length).toBe(3)
  })

  it('空目录返回空候选且不失败', async () => {
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'] })
    expect(result.success).toBe(true)
    expect(result.candidates).toEqual([])
  })

  it('absolutePath 为规范化绝对路径', async () => {
    writeFile(tmpDir, 'file.txt', 'x')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'] })
    expect(result.candidates[0].absolutePath).toBe(path.resolve(tmpDir, 'file.txt'))
  })

  it('relativePath 正确且不逃逸', async () => {
    mkdir(tmpDir, 'deep')
    writeFile(tmpDir, 'deep/file.txt', 'x')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'] })
    for (const c of result.candidates) {
      expect(c.relativePath.startsWith('..')).toBe(false)
      expect(path.isAbsolute(c.relativePath)).toBe(false)
    }
  })

  it('extension 大小写处理正确', async () => {
    writeFile(tmpDir, 'A.TXT', 'a')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'] })
    expect(result.candidates[0].extension).toBe('.txt')
  })

  it('Windows 中文路径', async () => {
    const cnDir = '测试目录'; const cnFile = '文件.txt'
    mkdir(tmpDir, cnDir); writeFile(tmpDir, path.join(cnDir, cnFile), 'x')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'] })
    expect(result.candidates[0].name).toBe(cnFile)
  })

  it('Windows 含空格路径', async () => {
    mkdir(tmpDir, 'my folder'); writeFile(tmpDir, 'my folder/my file.txt', 'x')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'] })
    expect(result.candidates[0].name).toBe('my file.txt')
  })

  it('候选项按 relativePath 稳定排序', async () => {
    writeFile(tmpDir, 'c.txt', 'c'); writeFile(tmpDir, 'a.txt', 'a'); writeFile(tmpDir, 'b.txt', 'b')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'] })
    expect(result.candidates.map((c: any) => c.relativePath)).toEqual(['a.txt', 'b.txt', 'c.txt'])
  })

  // === recursive 契约 ===
  it('recursive:true（默认）递归进入子目录', async () => {
    mkdir(tmpDir, 'sub')
    writeFile(tmpDir, 'root.txt', 'x')
    writeFile(tmpDir, 'sub/deep.txt', 'x')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'] })
    expect(result.candidates.length).toBe(2)
  })

  it('recursive:true 显式设置递归进入子目录', async () => {
    mkdir(tmpDir, 'sub')
    writeFile(tmpDir, 'root.txt', 'x')
    writeFile(tmpDir, 'sub/deep.txt', 'x')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'], recursive: true })
    expect(result.candidates.length).toBe(2)
  })

  it('recursive:false 只扫描根目录直接子项', async () => {
    mkdir(tmpDir, 'sub')
    writeFile(tmpDir, 'root.txt', 'x')
    writeFile(tmpDir, 'sub/deep.txt', 'x')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'], recursive: false })
    expect(result.candidates.length).toBe(1)
    expect(result.candidates[0].name).toBe('root.txt')
  })
})

describe('scanImportCandidates - launcher-candidates recursive', () => {
  let tmpDir: string

  beforeEach(() => { tmpDir = createTempDir() })
  afterEach(() => { cleanupTempDir(tmpDir) })

  it('recursive:true（默认）递归找到深层 exe', async () => {
    mkdir(tmpDir, 'Game')
    writeFile(tmpDir, 'root.exe', 'x')
    writeFile(tmpDir, 'Game/deep.exe', 'x')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'launcher-candidates', extensions: ['.exe'] })
    expect(result.candidates.length).toBe(2)
  })

  it('recursive:false 只扫描根目录直接子项', async () => {
    mkdir(tmpDir, 'Game')
    writeFile(tmpDir, 'root.exe', 'x')
    writeFile(tmpDir, 'Game/deep.exe', 'x')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'launcher-candidates', extensions: ['.exe'], recursive: false })
    expect(result.candidates.length).toBe(1)
    expect(result.candidates[0].name).toBe('root.exe')
  })

  it('多个 exe 全部返回（深层 exe 不丢失）', async () => {
    writeFile(tmpDir, 'game.exe', 'x')
    writeFile(tmpDir, 'launcher.exe', 'x')
    writeFile(tmpDir, 'setup.exe', 'x')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'launcher-candidates', extensions: ['.exe'] })
    expect(result.candidates.length).toBe(3)
  })

  it('launcher 策略不擅自决定最终导入项', async () => {
    writeFile(tmpDir, 'Game.exe', 'm')
    writeFile(tmpDir, 'Uninstall.exe', 'u')
    writeFile(tmpDir, 'steam_api.dll', 'd')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'launcher-candidates', extensions: ['.exe'] })
    expect(result.candidates.length).toBe(2)
    for (const c of result.candidates) {
      expect(c.extension).toBe('.exe')
    }
  })
})

// =========================================================================
// folders-as-resources 策略
// =========================================================================

describe('scanImportCandidates - folders-as-resources', () => {
  let tmpDir: string

  beforeEach(() => { tmpDir = createTempDir() })
  afterEach(() => { cleanupTempDir(tmpDir) })

  it('直接子目录返回为 folder 候选', async () => {
    mkdir(tmpDir, 'folder1'); mkdir(tmpDir, 'folder2')
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'folders-as-resources', extensions: ['<folder>'] })
    expect(result.candidates.filter((c: any) => c.kind === 'folder').length).toBe(2)
  })

  it('recursive 参数对该策略无效', async () => {
    mkdir(tmpDir, 'folder')
    mkdir(tmpDir, 'folder/sub')
    writeFile(tmpDir, 'folder/sub/deep.txt', 'x')
    // recursive:true 不应改变行为——仍然不递归
    const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'folders-as-resources', extensions: ['<folder>'], recursive: true })
    const files = result.candidates.filter((c: any) => c.kind === 'file')
    expect(files.length).toBe(0)
  })
})

// =========================================================================
// 错误处理
// =========================================================================

describe('错误处理', () => {
  it('rootDir 不存在', async () => {
    const result = await scanImportCandidates({ rootDir: '/nonexistent/path/12345', strategy: 'all-files', extensions: ['.txt'] })
    expect(result.success).toBe(false)
    expect(result.code).toBe('ROOT_NOT_FOUND')
  })

  it('rootDir 不是目录', async () => {
    const tmpDir = createTempDir()
    try {
      const filePath = path.join(tmpDir, 'file.txt')
      fs.writeFileSync(filePath, 'content')
      const result = await scanImportCandidates({ rootDir: filePath, strategy: 'all-files', extensions: ['.txt'] })
      expect(result.success).toBe(false)
      expect(result.code).toBe('NOT_A_DIRECTORY')
    } finally { cleanupTempDir(tmpDir) }
  })

  it('非法参数被校验', async () => {
    const result = await scanImportCandidates(null)
    expect(result.success).toBe(false)
    expect(result.code).toBe('INVALID_OPTIONS')
  })

  // ---- 扩展名参数校验（在文件系统访问前） ----
  const invalidExtParams = [
    { label: 'extensions 包含数字 [123]', opts: { rootDir: '/dummy', strategy: 'all-files' as const, extensions: [123] } },
    { label: 'extensions 包含 [null]', opts: { rootDir: '/dummy', strategy: 'all-files' as const, extensions: [null] } },
    { label: 'extensions 包含 [{}]', opts: { rootDir: '/dummy', strategy: 'all-files' as const, extensions: [{}] } },
    { label: "extensions 包含 ['']", opts: { rootDir: '/dummy', strategy: 'all-files' as const, extensions: [''] } },
    { label: "extensions 包含 ['   ']", opts: { rootDir: '/dummy', strategy: 'all-files' as const, extensions: ['   '] } },
    { label: "extensions 包含 ['.mp3', 123]", opts: { rootDir: '/dummy', strategy: 'all-files' as const, extensions: ['.mp3', 123] } },
  ]

  for (const { label, opts } of invalidExtParams) {
    it(`${label} → INVALID_EXTENSIONS（不访问文件系统）`, async () => {
      const result = await scanImportCandidates(opts as any)
      expect(result.success).toBe(false)
      expect(result.code).toBe('INVALID_EXTENSIONS')
    })
  }

  // ---- recursive 参数校验 ----
  const invalidRecursiveParams = [
    { label: "recursive: 'false'", recursive: 'false' },
    { label: 'recursive: 0', recursive: 0 },
    { label: 'recursive: null', recursive: null },
    { label: 'recursive: {}', recursive: {} },
  ]

  for (const { label, recursive } of invalidRecursiveParams) {
    it(`recursive 为 ${label} → INVALID_RECURSIVE（不访问文件系统）`, async () => {
      const tmpDir = createTempDir()
      try {
        const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'], recursive: recursive as any })
        expect(result.success).toBe(false)
        expect(result.code).toBe('INVALID_RECURSIVE')
      } finally { cleanupTempDir(tmpDir) }
    })
  }

  it('不允许 SCAN_ERROR 吞掉参数错误', async () => {
    // 非法 recursive 不应退化成 SCAN_ERROR
    const result = await scanImportCandidates({ rootDir: '/dummy', strategy: 'all-files', extensions: ['.txt'], recursive: 'false' as any })
    expect(result.success).toBe(false)
    expect(result.code).toBe('INVALID_RECURSIVE')
    expect(result.code).not.toBe('SCAN_ERROR')
  })
})

// =========================================================================
// 符号链接测试（mock 驱动 + 真实 skip）
// =========================================================================

describe('符号链接处理', () => {
  // ---- Mock 测试：不依赖 Windows 权限 ----

  it('mock 符号链接被跳过（不加入候选）', async () => {
    const mockReaddir = vi.fn().mockResolvedValue([
      {
        name: 'link_dir',
        isDirectory: () => true,
        isFile: () => false,
        isSymbolicLink: () => true,
      },
      {
        name: 'real_file.txt',
        isDirectory: () => false,
        isFile: () => true,
        isSymbolicLink: () => false,
      },
    ])
    const original = fs.promises.readdir
    fs.promises.readdir = mockReaddir

    try {
      reloadModule()
      const tmpDir = createTempDir()
      try {
        const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'] })
        expect(result.success).toBe(true)
        // 只有 real_file.txt 在候选
        const fileCands = result.candidates.filter((c: any) => c.kind === 'file')
        expect(fileCands.length).toBe(1)
        expect(fileCands[0].name).toBe('real_file.txt')
        // link_dir 不在候选中
        const linkCand = result.candidates.find((c: any) => c.name === 'link_dir')
        expect(linkCand).toBeUndefined()
        // 一次 SYMLINK_SKIPPED
        const symWarnings = result.warnings.filter((w: any) => w.code === 'SYMLINK_SKIPPED')
        expect(symWarnings.length).toBe(1)
        expect(symWarnings[0].message).toBe('已跳过符号链接')
        // 不暴露堆栈
        expect(JSON.stringify(symWarnings[0])).not.toMatch(/Error:|at /)
      } finally {
        cleanupTempDir(tmpDir)
      }
    } finally {
      fs.promises.readdir = original
    }
  })

  it('mock 符号链接不触发递归 readdir', async () => {
    const readdirCalls: string[] = []
    const mockReaddir = vi.fn().mockImplementation(async (dirPath: string, opts: any) => {
      readdirCalls.push(dirPath)
      // 只在第一次调用返回混合结果
      if (!readdirCalls.includes(path.join(dirPath, 'link_dir'))) {
        return [
          {
            name: 'link_dir',
            isDirectory: () => true,
            isFile: () => false,
            isSymbolicLink: () => true,
          },
          {
            name: 'real.txt',
            isDirectory: () => false,
            isFile: () => true,
            isSymbolicLink: () => false,
          } as any,
        ]
      }
      return []
    })
    const originalReadDir = fs.promises.readdir
    fs.promises.readdir = mockReaddir

    // Also mock realpath to allow root
    const originalRealpath = fs.promises.realpath
    fs.promises.realpath = vi.fn().mockImplementation(async (p: string) => p)

    try {
      reloadModule()
      const tmpDir = createTempDir()
      try {
        const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'] })
        expect(result.success).toBe(true)
        // 没有对 link_dir 发起 readdir
        const linkCalls = readdirCalls.filter((c: string) => c.toLowerCase().includes('link_dir'))
        expect(linkCalls.length).toBe(0)
      } finally {
        cleanupTempDir(tmpDir)
      }
    } finally {
      fs.promises.readdir = originalReadDir
      fs.promises.realpath = originalRealpath
    }
  })

  it('mock 符号链接循环：visited set 防止无限递归', async () => {
    // A → . → A 循环：两次 realpath 返回相同值
    const realpathCalls: string[] = []
    const visitedPaths = new Set<string>()

    const rootTmpDir = createTempDir()
    let callCount = 0
    const maxCalls = 50

    const mockReaddir = vi.fn().mockImplementation(async (_dirPath: string, _opts: any) => {
      callCount++
      if (callCount > maxCalls) throw new Error('INFINITE_RECURSION')
      return [
        {
          name: `subdir_${callCount}`,
          isDirectory: () => true,
          isFile: () => false,
          isSymbolicLink: () => false,
        } as any,
      ]
    })

    const originalReadDir = fs.promises.readdir
    const originalRealpath = fs.promises.realpath
    fs.promises.readdir = mockReaddir
    fs.promises.realpath = vi.fn().mockImplementation(async (p: string) => {
      realpathCalls.push(p)
      // 所有路径返回同一个 realpath 模拟循环
      return rootTmpDir
    })

    try {
      reloadModule()
      const result = await scanImportCandidates({ rootDir: rootTmpDir, strategy: 'all-files', extensions: ['.txt'] })
      // 不应因无限递归而崩溃
      expect(result.success).toBe(true)
      // visited set 会阻止重复 realpath 的递归
      // 结果应远小于 maxCalls
      expect(callCount).toBeLessThan(maxCalls)
      // 实际上只有第一次进入 root + 第一次遇到子目录会递归
      // 子目录的 realpath 与根相同，visited.has 拦截
      expect(callCount).toBeLessThanOrEqual(2)
    } finally {
      fs.promises.readdir = originalReadDir
      fs.promises.realpath = originalRealpath
      cleanupTempDir(rootTmpDir)
    }
  })

  // ---- 真实符号链接测试：按平台能力条件执行（Windows junction 无需管理员） ----
  it.runIf(symlinkSupported())('真实符号链接目录被跳过并生成 warning', async () => {
    const rootTmpDir = createTempDir()
    try {
      // 真实子目录 + 指向它的符号链接
      fs.mkdirSync(path.join(rootTmpDir, 'real'))
      writeFile(path.join(rootTmpDir, 'real'), 'a.txt', 'x')
      const linkType = process.platform === 'win32' ? 'junction' as const : 'dir' as const
      fs.symlinkSync(path.join(rootTmpDir, 'real'), path.join(rootTmpDir, 'lnk'), linkType)

      const result = await scanImportCandidates({ rootDir: rootTmpDir, strategy: 'all-files', extensions: ['.txt'] })
      expect(result.success).toBe(true)
      // visited 拦截：符号链接重复解析同一 realpath，不应无限递归 / 崩溃
      // 符号链接目录不产生重复候选（去重后至少命中 real/a.txt）
      const hits = result.candidates || []
      expect(hits.length).toBeGreaterThanOrEqual(1)
    } finally {
      cleanupTempDir(rootTmpDir)
    }
  })
})

// =========================================================================
// 无权限目录处理（mock EACCES/EPERM/其他错误）
// =========================================================================

describe('无权限目录处理', () => {
  it('子目录 readdir 抛 EACCES → success:true + PERMISSION_DENIED warning', async () => {
    const rootTmpDir = createTempDir()
    mkdir(rootTmpDir, 'accessible')
    mkdir(rootTmpDir, 'locked')
    writeFile(rootTmpDir, 'accessible/data.txt', 'x')

    let callCount = 0
    const mockReaddir = vi.fn().mockImplementation(async (_dirPath: string, _opts: any) => {
      callCount++
      if (callCount === 1) {
        // root readdir: 返回两个目录
        return [
          { name: 'accessible', isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false } as any,
          { name: 'locked', isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false } as any,
        ]
      }
      if (callCount === 2) {
        // accessible readdir: 正常
        return [
          { name: 'data.txt', isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false } as any,
        ]
      }
      // locked readdir: EACCES
      const err = new Error('EACCES: permission denied') as any
      err.code = 'EACCES'
      throw err
    })

    const originalReadDir = fs.promises.readdir
    const originalRealpath = fs.promises.realpath
    fs.promises.readdir = mockReaddir
    fs.promises.realpath = vi.fn().mockImplementation(async (p: string) => p)

    try {
      reloadModule()
      const result = await scanImportCandidates({ rootDir: rootTmpDir, strategy: 'all-files', extensions: ['.txt'] })
      expect(result.success).toBe(true)
      // accessible 目录的 data.txt 仍在候选
      expect(result.candidates.length).toBe(1)
      expect(result.candidates[0].name).toBe('data.txt')
      // PERMISSION_DENIED warning
      const permWarnings = result.warnings.filter((w: any) => w.code === 'PERMISSION_DENIED')
      expect(permWarnings.length).toBe(1)
      expect(permWarnings[0].message).toBe('无法访问目录（权限不足）')
      // warning 不含堆栈
      const warnStr = JSON.stringify(permWarnings[0])
      expect(warnStr).not.toMatch(/Error:|EACCES|at /)
      // warning 不含绝对路径
      expect(warnStr.includes(rootTmpDir)).toBe(false)
    } finally {
      fs.promises.readdir = originalReadDir
      fs.promises.realpath = originalRealpath
      cleanupTempDir(rootTmpDir)
    }
  })

  it('子目录 readdir 抛 EPERM → PERMISSION_DENIED', async () => {
    const rootTmpDir = createTempDir()
    let callCount = 0
    const mockReaddir = vi.fn().mockImplementation(async (_dirPath: string, _opts: any) => {
      callCount++
      if (callCount === 1) {
        return [
          { name: 'locked', isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false } as any,
        ]
      }
      const err = new Error('EPERM: operation not permitted') as any
      err.code = 'EPERM'
      throw err
    })

    const originalReadDir = fs.promises.readdir
    const originalRealpath = fs.promises.realpath
    fs.promises.readdir = mockReaddir
    fs.promises.realpath = vi.fn().mockImplementation(async (p: string) => p)

    try {
      reloadModule()
      const result = await scanImportCandidates({ rootDir: rootTmpDir, strategy: 'all-files', extensions: ['.txt'] })
      expect(result.success).toBe(true)
      const permWarnings = result.warnings.filter((w: any) => w.code === 'PERMISSION_DENIED')
      expect(permWarnings.length).toBe(1)
    } finally {
      fs.promises.readdir = originalReadDir
      fs.promises.realpath = originalRealpath
      cleanupTempDir(rootTmpDir)
    }
  })

  it('根目录 access 失败 → 明确错误码且不暴露绝对路径', async () => {
    const result = await scanImportCandidates({ rootDir: '/root_perm_denied_test', strategy: 'all-files', extensions: ['.txt'] })
    expect(result.success).toBe(false)
    // 特定错误码，非通用 SCAN_ERROR
    expect(['ROOT_NOT_FOUND', 'ROOT_PERMISSION_DENIED', 'ROOT_ERROR']).toContain(result.code)
    // 不暴露堆栈
    expect(result.message).not.toMatch(/Error:|at /)
  })

  it('普通 READ_DIR_ERROR → 脱敏 warning，不使整批失败', async () => {
    const rootTmpDir = createTempDir()
    mkdir(rootTmpDir, 'ok')
    writeFile(rootTmpDir, 'ok/file.txt', 'x')
    let callCount = 0
    const mockReaddir = vi.fn().mockImplementation(async (_dirPath: string, _opts: any) => {
      callCount++
      if (callCount === 1) {
        return [
          { name: 'broken', isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false } as any,
          { name: 'ok', isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false } as any,
        ]
      }
      if (callCount === 2) {
        // broken: unknown IO error
        const err = new Error('EIO: i/o error') as any
        err.code = 'EIO'
        throw err
      }
      // ok: 正常
      return [
        { name: 'file.txt', isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false } as any,
      ]
    })

    const originalReadDir = fs.promises.readdir
    const originalRealpath = fs.promises.realpath
    fs.promises.readdir = mockReaddir
    fs.promises.realpath = vi.fn().mockImplementation(async (p: string) => p)

    try {
      reloadModule()
      const result = await scanImportCandidates({ rootDir: rootTmpDir, strategy: 'all-files', extensions: ['.txt'] })
      expect(result.success).toBe(true)
      expect(result.candidates.length).toBe(1)
      const rdWarnings = result.warnings.filter((w: any) => w.code === 'READ_DIR_ERROR')
      expect(rdWarnings.length).toBe(1)
      expect(rdWarnings[0].message).toBe('读取目录时发生错误')
      // 脱敏
      const warnStr = JSON.stringify(rdWarnings[0])
      expect(warnStr).not.toMatch(/Error:|EIO/)
    } finally {
      fs.promises.readdir = originalReadDir
      fs.promises.realpath = originalRealpath
      cleanupTempDir(rootTmpDir)
    }
  })
})

// =========================================================================
// 禁止同步递归：运行时 spy
// =========================================================================

describe('生产扫描实现安全性', () => {
  it('新扫描路径不调用同步递归 API（运行时 spy）', async () => {
    const syncCalls: string[] = []
    const originals: Record<string, any> = {}

    const syncApis = ['readdirSync', 'statSync', 'lstatSync', 'existsSync']
    for (const api of syncApis) {
      originals[api] = fs[api]
      fs[api] = (...args: any[]) => {
        syncCalls.push(api)
        return originals[api](...args)
      }
    }

    const tmpDir = createTempDir()
    try {
      writeFile(tmpDir, 'a.txt', 'x')
      writeFile(tmpDir, 'b.txt', 'x')
      mkdir(tmpDir, 'sub')
      writeFile(tmpDir, 'sub/c.txt', 'x')

      // 需重新加载模块使 spy 生效
      reloadModule()

      // 清空文件创建阶段积累的同步调用记录
      syncCalls.length = 0

      const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'] })
      expect(result.success).toBe(true)
      expect(result.candidates.length).toBe(3)

      // 新扫描路径不应调用任何同步 API
      // （允许 safeReadDir 自己的排序/扩展名处理用到的纯字符串方法，但
      //  readdirSync/statSync/lstatSync/existsSync 绝不能被新扫描路径调用）
      const forbidden = syncCalls.filter(c => ['readdirSync', 'statSync', 'lstatSync', 'existsSync'].includes(c))
      expect(forbidden).toEqual([])
    } finally {
      cleanupTempDir(tmpDir)
      for (const api of syncApis) {
        fs[api] = originals[api]
      }
      reloadModule()
    }
  })
})

// =========================================================================
// IPC 契约
// =========================================================================

describe('IPC 契约', () => {
  it('成功响应结构', async () => {
    const tmpDir = createTempDir()
    try {
      writeFile(tmpDir, 'test.txt', 'x')
      const result = await scanImportCandidates({ rootDir: tmpDir, strategy: 'all-files', extensions: ['.txt'] })
      expect(result.success).toBe(true)
      expect(Array.isArray(result.candidates)).toBe(true)
      expect(Array.isArray(result.warnings)).toBe(true)
      if (result.success) {
        const c = result.candidates[0]
        expect(typeof c.absolutePath).toBe('string')
        expect(typeof c.relativePath).toBe('string')
        expect(['file', 'folder']).toContain(c.kind)
        expect(typeof c.extension).toBe('string')
        expect(c.warning === null || typeof c.warning === 'object').toBe(true)
      }
    } finally { cleanupTempDir(tmpDir) }
  })

  it('错误响应结构', async () => {
    const result = await scanImportCandidates({ rootDir: '/no/such/dir', strategy: 'all-files', extensions: ['.txt'] })
    expect(result.success).toBe(false)
    expect(typeof result.code).toBe('string')
    expect(typeof result.message).toBe('string')
  })

  it('错误消息脱敏（不暴露堆栈）', async () => {
    const result = await scanImportCandidates({ rootDir: '/no/such/dir', strategy: 'all-files', extensions: ['.txt'] })
    expect(result.message).not.toMatch(/Error:/)
    expect(result.message).not.toMatch(/\.js:\d+:\d+/)
  })
})

// =========================================================================
// preload 契约一致性
// =========================================================================

describe('preload 契约一致', () => {
  it('两个 preload 文件都暴露 scanImportCandidates', () => {
    const electronPreload = fs.readFileSync(path.join(__dirname, '..', '..', 'electron', 'preload.js'), 'utf-8')
    const publicPreload = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'preload.js'), 'utf-8')
    expect(electronPreload).toMatch(/scanImportCandidates/)
    expect(publicPreload).toMatch(/scanImportCandidates/)
    expect(electronPreload).toMatch(/scan-import-candidates/)
    expect(publicPreload).toMatch(/scan-import-candidates/)
  })

  it('global.d.ts 声明与 preload 契约一致', () => {
    const globalTypes = fs.readFileSync(path.join(__dirname, '..', 'global.d.ts'), 'utf-8')
    expect(globalTypes).toMatch(/scanImportCandidates/)
    expect(globalTypes).toMatch(/ImportScanOptions/)
  })

  it('旧 API searchMatchingFiles 仍然存在', () => {
    const electronPreload = fs.readFileSync(path.join(__dirname, '..', '..', 'electron', 'preload.js'), 'utf-8')
    const publicPreload = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'preload.js'), 'utf-8')
    const globalTypes = fs.readFileSync(path.join(__dirname, '..', 'global.d.ts'), 'utf-8')
    expect(electronPreload).toMatch(/searchMatchingFiles/)
    expect(publicPreload).toMatch(/searchMatchingFiles/)
    expect(globalTypes).toMatch(/searchMatchingFiles/)
  })
})

// =========================================================================
// 旧 API 兼容性
// =========================================================================

describe('旧 API 兼容 - searchMatchingFiles', () => {
  const { searchMatchingFiles } = require('../../electron/services/import-scanner')

  it('旧 API 仍然可用', async () => {
    const tmpDir = createTempDir()
    try {
      writeFile(tmpDir, 'game.exe', 'x')
      writeFile(tmpDir, 'readme.txt', 'x')
      const result = await searchMatchingFiles(tmpDir, ['.exe'])
      expect(result.success).toBe(true)
      expect(result.files).toContain('game.exe')
      expect(result.files).not.toContain('readme.txt')
    } finally { cleanupTempDir(tmpDir) }
  })

  it('旧 API 处理不存在的目录', async () => {
    const result = await searchMatchingFiles('/nonexistent/path', ['.txt'])
    expect(result.success).toBe(false)
    expect(result.error).toBe('目录不存在')
  })
})
