/**
 * temp-dir 测试
 *
 * 验证临时目录的创建、文件操作、路径安全校验和清理。
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createTempDir, createTempDirWithFiles } from './temp-dir'

describe('createTempDir', () => {
  const dirs: Array<ReturnType<typeof createTempDir>> = []

  afterEach(() => {
    // 确保所有临时目录被清理
    for (const d of dirs.splice(0)) {
      d.cleanup()
    }
  })

  it('创建目录并返回绝对路径', () => {
    const tmp = createTempDir()
    dirs.push(tmp)

    expect(path.isAbsolute(tmp.path)).toBe(true)
    expect(fs.existsSync(tmp.path)).toBe(true)
    expect(fs.statSync(tmp.path).isDirectory()).toBe(true)
  })

  it('每次创建不同的目录', () => {
    const a = createTempDir()
    const b = createTempDir()
    dirs.push(a, b)

    expect(a.path).not.toBe(b.path)
  })

  it('mkdir 在临时目录中创建子目录', () => {
    const tmp = createTempDir()
    dirs.push(tmp)

    const sub = tmp.mkdir('subdir')
    expect(path.isAbsolute(sub)).toBe(true)
    expect(sub.startsWith(tmp.path)).toBe(true)
    expect(fs.existsSync(sub)).toBe(true)
    expect(fs.statSync(sub).isDirectory()).toBe(true)
  })

  it('mkdir 支持多层嵌套', () => {
    const tmp = createTempDir()
    dirs.push(tmp)

    const nested = tmp.mkdir('a/b/c')
    expect(fs.existsSync(nested)).toBe(true)
    expect(nested.endsWith(`a${path.sep}b${path.sep}c`)).toBe(true)
  })

  it('writeFile 写入内容并返回文件路径', () => {
    const tmp = createTempDir()
    dirs.push(tmp)

    const filePath = tmp.writeFile('test.txt', 'hello world')
    expect(path.isAbsolute(filePath)).toBe(true)
    expect(filePath.startsWith(tmp.path)).toBe(true)
    expect(fs.existsSync(filePath)).toBe(true)
    expect(fs.readFileSync(filePath, 'utf-8')).toBe('hello world')
  })

  it('writeFile 支持 Buffer', () => {
    const tmp = createTempDir()
    dirs.push(tmp)

    const buf = Buffer.from([0x48, 0x65, 0x6c, 0x6c, 0x6f])
    const filePath = tmp.writeFile('binary.bin', buf)
    expect(fs.readFileSync(filePath)).toEqual(buf)
  })

  it('writeFile 自动创建父目录', () => {
    const tmp = createTempDir()
    dirs.push(tmp)

    const filePath = tmp.writeFile('deep/nested/file.txt', 'content')
    expect(fs.existsSync(filePath)).toBe(true)
    expect(fs.readFileSync(filePath, 'utf-8')).toBe('content')
  })

  it('cleanup 删除整个临时目录', () => {
    const tmp = createTempDir()
    tmp.writeFile('a.txt', 'a')
    tmp.mkdir('sub')
    tmp.writeFile('sub/b.txt', 'b')

    expect(fs.existsSync(tmp.path)).toBe(true)
    tmp.cleanup()
    expect(fs.existsSync(tmp.path)).toBe(false)
  })

  it('cleanup 可以安全重复调用', () => {
    const tmp = createTempDir()
    tmp.cleanup()
    // 不应抛出异常
    expect(() => tmp.cleanup()).not.toThrow()
  })
})

describe('createTempDir 路径安全', () => {
  it('mkdir 拒绝绝对路径', () => {
    const tmp = createTempDir()
    try {
      expect(() => tmp.mkdir('C:\\windows')).toThrow()
      expect(() => tmp.mkdir('/etc')).toThrow()
    } finally {
      tmp.cleanup()
    }
  })

  it('mkdir 拒绝 .. 路径逃逸', () => {
    const tmp = createTempDir()
    try {
      expect(() => tmp.mkdir('..')).toThrow()
      expect(() => tmp.mkdir('sub/../..')).toThrow()
      expect(() => tmp.mkdir('../escape')).toThrow()
    } finally {
      tmp.cleanup()
    }
  })

  it('writeFile 拒绝绝对路径', () => {
    const tmp = createTempDir()
    try {
      expect(() => tmp.writeFile('C:\\windows\\test.txt', '')).toThrow()
      expect(() => tmp.writeFile('/etc/passwd', '')).toThrow()
    } finally {
      tmp.cleanup()
    }
  })

  it('writeFile 拒绝 .. 路径逃逸', () => {
    const tmp = createTempDir()
    try {
      expect(() => tmp.writeFile('../escape.txt', 'x')).toThrow()
      expect(() => tmp.writeFile('a/../../escape.txt', 'x')).toThrow()
    } finally {
      tmp.cleanup()
    }
  })
})

describe('createTempDir cross-platform path validation', () => {
  const unsafePaths = [
    '/absolute',
    'C:\\windows',
    'C:/windows',
    'C:\\',
    '\\\\server\\share\\file',
    '//server/share/file',
    '\\rooted',
    '..\\escape',
    'nested\\..\\escape',
    'nested/..\\escape',
    'nested\\../escape',
    'nested/../escape',
  ]

  for (const operation of ['mkdir', 'writeFile'] as const) {
    it.each(unsafePaths)(`${operation} rejects %s before mutation`, (input) => {
      const tmp = createTempDir()
      try {
        expect(() => operation === 'mkdir' ? tmp.mkdir(input) : tmp.writeFile(input, 'unsafe')).toThrow()
        expect(fs.readdirSync(tmp.path)).toEqual([])
      } finally {
        tmp.cleanup()
      }
    })
  }

  it('preserves host-native nested writes and cleanup ownership', () => {
    const tmp = createTempDir()
    const other = createTempDir()
    try {
      const sentinel = other.writeFile('sentinel.txt', 'preserve')
      const nested = tmp.mkdir(path.join('safe', 'nested'))
      const file = tmp.writeFile(path.join('safe', 'nested', 'file.txt'), 'content')
      expect(nested).toBe(path.join(tmp.path, 'safe', 'nested'))
      expect(file).toBe(path.join(nested, 'file.txt'))
      expect(fs.readFileSync(file, 'utf8')).toBe('content')
      tmp.cleanup()
      expect(fs.existsSync(tmp.path)).toBe(false)
      expect(fs.readFileSync(sentinel, 'utf8')).toBe('preserve')
    } finally {
      tmp.cleanup()
      other.cleanup()
    }
  })
})

describe('createTempDirWithFiles', () => {
  it('创建预置文件结构', () => {
    const tmp = createTempDirWithFiles({
      'README.md': '# Hello',
      'src': {
        'index.ts': 'export const x = 1',
        'utils': {
          'helper.ts': 'export const y = 2',
        },
      },
    })

    try {
      expect(fs.existsSync(path.join(tmp.path, 'README.md'))).toBe(true)
      expect(fs.readFileSync(path.join(tmp.path, 'README.md'), 'utf-8')).toBe('# Hello')
      expect(fs.existsSync(path.join(tmp.path, 'src', 'index.ts'))).toBe(true)
      expect(fs.existsSync(path.join(tmp.path, 'src', 'utils', 'helper.ts'))).toBe(true)
      expect(fs.statSync(path.join(tmp.path, 'src', 'utils')).isDirectory()).toBe(true)
    } finally {
      tmp.cleanup()
    }
  })
})
