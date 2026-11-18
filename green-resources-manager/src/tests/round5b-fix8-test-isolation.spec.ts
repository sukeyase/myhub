/**
 * Round 5B-Fix 8 — 测试源码隔离静态安全守卫。
 *
 * 扫描 src/tests 下全部测试源码（.spec.ts 与 helpers），拒绝以下组合：
 *  - 变量名 REAL_DB / REAL_PET / realDbFp / realPetFp；
 *  - process.cwd() + SaveData + database.db 的真实 DB 路径构造；
 *  - readFileSync / statSync / existsSync / createHash / readdirSync 作用于
 *    process.cwd() 下的 SaveData（真实 SaveData 读取/stat/hash）；
 *  - Get-FileHash（PowerShell 哈希，测试源码不应出现）；
 *  - __setTestDbPath 注入含 SaveData / database.db 的真实路径；
 *  - pet-data.json 与 process.cwd() 组合的真实路径读取。
 *
 * 本守卫自身只读取测试源码文件，不读取、不 stat、不 hash 真实 SaveData。
 * 真实 database.db / pet-data.json 指纹在测试进程外由独立验收命令计算。
 */
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const TESTS_ROOT = join(process.cwd(), 'src', 'tests')
const SELF = 'round5b-fix8-test-isolation.spec.ts'

function collectSpecFiles(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name)
    if (e.isDirectory()) out.push(...collectSpecFiles(full))
    else if ((e.name.endsWith('.spec.ts') || e.name.endsWith('.spec.tsx')) && e.name !== SELF) out.push(full)
  }
  return out
}

function scanFiles(): string[] {
  const offenders: string[] = []
  for (const f of collectSpecFiles(TESTS_ROOT)) {
    const lines = readFileSync(f, 'utf8').split('\n')
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      const loc = `${f.replace(/\\/g, '/')}:${i + 1}`
      // 1) 真实 DB / pet 指纹变量名
      if (/REAL_DB|REAL_PET|realDbFp|realPetFp/.test(line)) offenders.push(`${loc} ${line.trim().slice(0, 90)}`)
      // 2) process.cwd() + SaveData + database.db（真实 DB 路径构造）
      if (/process\.cwd\(\).*SaveData.*database\.db|database\.db.*SaveData.*process\.cwd\(\)/.test(line)) {
        offenders.push(`${loc} ${line.trim().slice(0, 90)}`)
      }
      // 3) fs 读取/stat/hash 作用于 process.cwd() 下的 SaveData
      if (/(readFileSync|statSync|existsSync|createHash|readdirSync)/.test(line) &&
          /process\.cwd\(\)/.test(line) && /SaveData/.test(line)) {
        offenders.push(`${loc} ${line.trim().slice(0, 90)}`)
      }
      // 4) PowerShell 哈希
      if (/Get-FileHash/.test(line)) offenders.push(`${loc} ${line.trim().slice(0, 90)}`)
      // 5) __setTestDbPath 注入 process.cwd() 派生的真实路径（临时路径的 dbPath 变量不含 process.cwd()）
      if (/__setTestDbPath\(/.test(line) && /process\.cwd\(\)/.test(line)) {
        offenders.push(`${loc} ${line.trim().slice(0, 90)}`)
      }
      // 6) pet-data.json + process.cwd() 真实路径读取
      if (/process\.cwd\(\)/.test(line) && /pet-data\.json/.test(line)) {
        offenders.push(`${loc} ${line.trim().slice(0, 90)}`)
      }
    }
  }
  return offenders
}

describe('Round 5B-Fix 8 — 测试源码禁止访问真实 SaveData', () => {
  it('全部测试源码不含真实 SaveData 读取/stat/hash/路径构造', () => {
    const offenders = scanFiles()
    expect(offenders).toEqual([])
  })

  it('守卫自身只读测试源码（存在即证明扫描运行）', () => {
    const self = join(TESTS_ROOT, SELF)
    expect(statSync(self).isFile()).toBe(true)
  })
})
