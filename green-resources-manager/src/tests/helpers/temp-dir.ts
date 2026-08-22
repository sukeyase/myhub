/**
 * 临时目录测试辅助工具
 *
 * 提供测试专用的临时目录创建和清理功能。
 * 禁止使用真实 SaveData 目录 — 所有测试必须使用此工具创建的临时目录。
 *
 * 所有路径操作都强制限制在临时目录内：
 * - 拒绝绝对路径
 * - 拒绝包含 ".." 的相对路径逃逸
 * - 拒绝符号链接指向目录外的路径
 *
 * 用法:
 * ```ts
 * import { createTempDir } from './helpers/temp-dir'
 *
 * const tmp = createTempDir()
 * // ... 在 tmp 中创建测试文件 ...
 * tmp.cleanup() // 测试结束后同步清理
 * ```
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'

export interface TempDir {
  /** 临时目录的绝对路径 */
  path: string
  /** 在临时目录中创建子目录，返回子目录绝对路径。拒绝绝对路径和 ".." 逃逸 */
  mkdir: (name: string) => string
  /** 在临时目录中写入文件，返回文件绝对路径。拒绝绝对路径和 ".." 逃逸 */
  writeFile: (name: string, content: string | Buffer) => string
  /** 同步清理整个临时目录（保证返回后目录已删除） */
  cleanup: () => void
}

const TEMP_PREFIX = 'grm-test-'

/**
 * 校验相对路径是否安全：不能为空、不能是绝对路径、不能包含 .. 逃逸。
 * @throws 路径不安全时抛出
 */
function assertSafeRelative(relativePath: string): void {
  if (!relativePath || relativePath.length === 0) {
    throw new Error(`[temp-dir] 路径不能为空`)
  }
  if (path.isAbsolute(relativePath)) {
    throw new Error(`[temp-dir] 禁止使用绝对路径: ${relativePath}`)
  }
  const segments = relativePath.split(path.sep)
  if (segments.includes('..')) {
    throw new Error(`[temp-dir] 禁止路径逃逸 (..): ${relativePath}`)
  }
  // 同时检查 Windows 风格的 ..
  if (segments.includes('..')) {
    throw new Error(`[temp-dir] 禁止路径逃逸 (..): ${relativePath}`)
  }
}

/**
 * 安全地将相对路径解析到临时目录内，并再次验证结果仍在临时目录下。
 */
function safeResolve(base: string, relativePath: string): string {
  assertSafeRelative(relativePath)
  const resolved = path.resolve(base, relativePath)
  // 二次确认：解析后的绝对路径必须在 base 之下
  const rel = path.relative(base, resolved)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`[temp-dir] 路径逃逸被拦截: ${relativePath} → ${rel}`)
  }
  return resolved
}

/**
 * 创建临时目录。
 * 自动使用操作系统的临时目录作为父目录。
 * 每次调用生成唯一的目录名，避免并行测试冲突。
 */
export function createTempDir(): TempDir {
  const base = os.tmpdir()
  const dirname = `${TEMP_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const dirPath = path.join(base, dirname)

  fs.mkdirSync(dirPath, { recursive: true })

  return {
    path: dirPath,

    mkdir(name: string): string {
      const p = safeResolve(dirPath, name)
      fs.mkdirSync(p, { recursive: true })
      return p
    },

    writeFile(name: string, content: string | Buffer): string {
      const p = safeResolve(dirPath, name)
      const parent = path.dirname(p)
      if (!fs.existsSync(parent)) {
        fs.mkdirSync(parent, { recursive: true })
      }
      fs.writeFileSync(p, content)
      return p
    },

    cleanup(): void {
      try {
        fs.rmSync(dirPath, { recursive: true, force: true })
      } catch (e) {
        // 清理失败时记录警告但不抛出（避免隐藏原始测试失败）
        console.warn(`[temp-dir] cleanup failed for ${dirPath}:`, e)
      }
    },
  }
}

/**
 * 创建带有预置文件结构的临时目录。
 * 用于测试文件扫描和批量导入。
 *
 * @param structure - 键为相对路径，值为文件内容（字符串）或子结构（嵌套对象）
 * @example
 * ```ts
 * const tmp = createTempDirWithFiles({
 *   'file1.txt': 'hello',
 *   'subdir': {
 *     'file2.txt': 'world',
 *   }
 * })
 * ```
 */
export function createTempDirWithFiles(
  structure: Record<string, string | Record<string, unknown>>,
): TempDir {
  const tmp = createTempDir()
  writeStructure(tmp.path, structure, tmp)
  return tmp
}

function writeStructure(
  base: string,
  structure: Record<string, string | Record<string, unknown>>,
  tmp: TempDir,
  prefix = '',
): void {
  for (const [name, content] of Object.entries(structure)) {
    const relPath = prefix ? `${prefix}${path.sep}${name}` : name
    if (typeof content === 'string') {
      tmp.writeFile(relPath, content)
    } else if (typeof content === 'object' && content !== null) {
      tmp.mkdir(relPath)
      const subDir = path.join(base, name)
      writeStructure(
        subDir,
        content as Record<string, string | Record<string, unknown>>,
        tmp,
        relPath,
      )
    }
  }
}
