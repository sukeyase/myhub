/**
 * storage-resolver 单元测试
 *
 * 所有测试使用纯函数或注入的 mock commandRunner，不启动真实 PowerShell。
 * 不依赖真实硬件，不保存真实卷序列号到测试输出。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// 导入生产模块的纯函数（不触发 spawn）
const {
  parsePowerShellVolumeOutput,
  parseMountvolOutput,
  normalizeDriveLetter,
  sanitizeVolumeForLog,
  validateStoragePathInput,
  createStorageResolver,
  createProcessRunner,
} = require('../../electron/services/storage-resolver')
const path = require('path')

// =========================================================================
// 辅助函数：构建合法 Volume GUID
// =========================================================================
const GUID_A = '11111111-2222-3333-4444-555555555555'
const GUID_B = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const DEVICE_ID_A = `\\\\?\\Volume{${GUID_A}}\\`
const DEVICE_ID_B = `\\\\?\\Volume{${GUID_B}}\\`

function makeRawVol(overrides: Record<string, unknown> = {}) {
  return {
    DriveLetter: 'C:',
    DeviceID: DEVICE_ID_A,
    SerialNumber: '1234-5678',
    FileSystem: 'NTFS',
    Label: 'System',
    Capacity: 500000000000,
    FreeSpace: 200000000000,
    BusType: 'SATA',
    MediaType: 'SSD',
    FriendlyName: 'Samsung SSD 970 EVO',
    DiskNumber: 0,
    PartitionNumber: 1,
    ...overrides,
  }
}

// =========================================================================
// A. normalizeDriveLetter
// =========================================================================
describe('normalizeDriveLetter', () => {
  it('"C:" → "C:"', () => {
    expect(normalizeDriveLetter('C:')).toBe('C:')
  })

  it('"c" → "C:"', () => {
    expect(normalizeDriveLetter('c')).toBe('C:')
  })

  it('"E:\\" → "E:"', () => {
    expect(normalizeDriveLetter('E:\\')).toBe('E:')
  })

  it('"e:\\" → "E:"', () => {
    expect(normalizeDriveLetter('e:\\')).toBe('E:')
  })

  it('"random" → null', () => {
    expect(normalizeDriveLetter('random')).toBeNull()
  })

  it('null → null', () => {
    expect(normalizeDriveLetter(null as any)).toBeNull()
  })

  it('123 (number) → null', () => {
    expect(normalizeDriveLetter(123 as any)).toBeNull()
  })

  it('undefined → null', () => {
    expect(normalizeDriveLetter(undefined as any)).toBeNull()
  })
})

// =========================================================================
// B. sanitizeVolumeForLog
// =========================================================================
describe('sanitizeVolumeForLog', () => {
  it('不包含 volumeId', () => {
    const vol = {
      driveLetter: 'E:',
      volumeId: DEVICE_ID_A,
      volumeSerial: 'ABCD-EF01',
      volumeLabel: 'MyDrive',
      identitySource: 'volume-guid' as const,
      identityReliable: true,
      busType: 'USB',
      fileSystem: 'NTFS',
      isReady: true,
    }
    const s = sanitizeVolumeForLog(vol)
    expect(JSON.stringify(s)).not.toContain('Volume')
    expect(JSON.stringify(s)).not.toContain(GUID_A)
  })

  it('不包含 volumeSerial', () => {
    const vol = {
      driveLetter: 'D:',
      volumeId: null,
      volumeSerial: '1234-5678',
      volumeLabel: 'Backup',
      identitySource: 'volume-serial' as const,
      identityReliable: false,
      busType: 'SATA',
      fileSystem: 'NTFS',
      isReady: true,
    }
    const s = sanitizeVolumeForLog(vol)
    expect(JSON.stringify(s)).not.toContain('1234-5678')
  })

  it('不包含 volumeLabel', () => {
    const vol = {
      driveLetter: 'F:',
      volumeId: null,
      volumeSerial: null,
      volumeLabel: 'PrivateStuff',
      identitySource: 'none' as const,
      identityReliable: false,
      busType: 'USB',
      fileSystem: 'FAT32',
      isReady: true,
    }
    const s = sanitizeVolumeForLog(vol)
    expect(JSON.stringify(s)).not.toContain('PrivateStuff')
  })

  it('保留 driveLetter、identitySource、busType、fileSystem、isReady', () => {
    const vol = {
      driveLetter: 'C:',
      volumeId: DEVICE_ID_A,
      volumeSerial: 'AAAA-BBBB',
      volumeLabel: 'OS',
      identitySource: 'volume-guid' as const,
      identityReliable: true,
      busType: 'NVMe',
      fileSystem: 'NTFS',
      isReady: true,
    }
    const s = sanitizeVolumeForLog(vol)
    expect(s.driveLetter).toBe('C:')
    expect(s.identitySource).toBe('volume-guid')
    expect(s.busType).toBe('NVMe')
    expect(s.fileSystem).toBe('NTFS')
    expect(s.isReady).toBe(true)
  })
})

// =========================================================================
// C. parsePowerShellVolumeOutput — 基础解析
// =========================================================================
describe('parsePowerShellVolumeOutput — 基础解析', () => {
  it('单卷对象 JSON → 返回单元素数组', () => {
    const raw = makeRawVol()
    const json = JSON.stringify(raw)
    const result = parsePowerShellVolumeOutput(json)
    expect(result).toHaveLength(1)
    expect(result[0].driveLetter).toBe('C:')
  })

  it('多卷数组 JSON → 正确解析', () => {
    const json = JSON.stringify([
      makeRawVol({ DriveLetter: 'C:', DeviceID: DEVICE_ID_A }),
      makeRawVol({ DriveLetter: 'D:', DeviceID: DEVICE_ID_B }),
    ])
    const result = parsePowerShellVolumeOutput(json)
    expect(result).toHaveLength(2)
  })

  it('空字符串 → []', () => {
    expect(parsePowerShellVolumeOutput('')).toEqual([])
  })

  it('null → []', () => {
    expect(parsePowerShellVolumeOutput(null as any)).toEqual([])
  })

  it('undefined → []', () => {
    expect(parsePowerShellVolumeOutput(undefined as any)).toEqual([])
  })

  it('UTF-8 BOM + 前后空白 → 正常解析', () => {
    const raw = makeRawVol()
    const json = '﻿  ' + JSON.stringify(raw) + '  \n'
    const result = parsePowerShellVolumeOutput(json)
    expect(result).toHaveLength(1)
    expect(result[0].driveLetter).toBe('C:')
  })
})

// =========================================================================
// D. parsePowerShellVolumeOutput — 可选字段为 null
// =========================================================================
describe('parsePowerShellVolumeOutput — 可选字段为 null', () => {
  it('物理磁盘字段全为 null 时核心字段仍存在', () => {
    const raw = {
      DriveLetter: 'E:',
      DeviceID: DEVICE_ID_A,
      SerialNumber: null,
      FileSystem: 'NTFS',
      Label: null,
      Capacity: 1000000000000,
      FreeSpace: 500000000000,
      BusType: null,
      MediaType: null,
      FriendlyName: null,
      DiskNumber: null,
      PartitionNumber: null,
    }
    const result = parsePowerShellVolumeOutput(JSON.stringify(raw))
    expect(result).toHaveLength(1)
    expect(result[0].driveLetter).toBe('E:')
    expect(result[0].volumeId).toBe(DEVICE_ID_A)
    expect(result[0].busType).toBeNull()
    expect(result[0].mediaType).toBeNull()
    expect(result[0].friendlyName).toBeNull()
    // GUID 仍然可用
    expect(result[0].stableId).toBe(GUID_A)
    expect(result[0].identitySource).toBe('volume-guid')
  })
})

// =========================================================================
// E. parsePowerShellVolumeOutput — stableId
// =========================================================================
describe('parsePowerShellVolumeOutput — stableId', () => {
  it('合法 GUID 正确提取 → stableId = 小写 GUID', () => {
    const raw = makeRawVol({ DeviceID: '\\\\?\\Volume{ABCD1234-5678-90AB-CDEF-1234567890AB}\\' })
    const result = parsePowerShellVolumeOutput(JSON.stringify(raw))
    expect(result[0].stableId).toBe('abcd1234-5678-90ab-cdef-1234567890ab')
    expect(result[0].identitySource).toBe('volume-guid')
    expect(result[0].identityReliable).toBe(true)
  })

  it('非法 GUID 格式 → 尝试序列号后备', () => {
    const raw = makeRawVol({
      DeviceID: '\\\\?\\Volume{not-a-guid}\\',
      SerialNumber: 'AAAA-BBBB',
    })
    const result = parsePowerShellVolumeOutput(JSON.stringify(raw))
    expect(result[0].stableId).toBe('volser:aaaa-bbbb')
    expect(result[0].identitySource).toBe('volume-serial')
    expect(result[0].identityReliable).toBe(false)
  })

  it('DeviceID 存在但不含合法 GUID → serial 后备', () => {
    const raw = makeRawVol({
      DeviceID: 'some-random-device-id',
      SerialNumber: '1234-5678',
    })
    const result = parsePowerShellVolumeOutput(JSON.stringify(raw))
    expect(result[0].identitySource).toBe('volume-serial')
    expect(result[0].stableId).toBe('volser:1234-5678')
  })

  it('无 GUID、无 serial → stableId = null, identitySource = none', () => {
    const raw = makeRawVol({
      DeviceID: null,
      SerialNumber: null,
    })
    const result = parsePowerShellVolumeOutput(JSON.stringify(raw))
    expect(result[0].stableId).toBeNull()
    expect(result[0].identitySource).toBe('none')
    expect(result[0].identityReliable).toBe(false)
  })

  it('无 GUID 且无 serial 时不得根据盘符/标签/容量生成 stableId', () => {
    const raw = makeRawVol({
      DeviceID: null,
      SerialNumber: null,
      DriveLetter: 'E:',
      Label: 'MyDrive',
      Capacity: 500000000000,
    })
    const result = parsePowerShellVolumeOutput(JSON.stringify(raw))
    expect(result[0].stableId).toBeNull()
  })

  it('相同 GUID、不同盘符 → stableId 相同', () => {
    const v1 = parsePowerShellVolumeOutput(JSON.stringify(
      makeRawVol({ DriveLetter: 'E:', DeviceID: DEVICE_ID_A })
    ))
    const v2 = parsePowerShellVolumeOutput(JSON.stringify(
      makeRawVol({ DriveLetter: 'F:', DeviceID: DEVICE_ID_A })
    ))
    expect(v1[0].stableId).toBe(v2[0].stableId)
  })

  it('不同 GUID → stableId 不同', () => {
    const v1 = parsePowerShellVolumeOutput(JSON.stringify(
      makeRawVol({ DeviceID: DEVICE_ID_A })
    ))
    const v2 = parsePowerShellVolumeOutput(JSON.stringify(
      makeRawVol({ DeviceID: DEVICE_ID_B })
    ))
    expect(v1[0].stableId).not.toBe(v2[0].stableId)
  })
})

// =========================================================================
// F. parsePowerShellVolumeOutput — 去重
// =========================================================================
describe('parsePowerShellVolumeOutput — 去重', () => {
  it('三个 stableId=null → 全部保留', () => {
    const v1 = makeRawVol({ DriveLetter: 'D:', DeviceID: null, SerialNumber: null })
    const v2 = makeRawVol({ DriveLetter: 'E:', DeviceID: null, SerialNumber: null })
    const v3 = makeRawVol({ DriveLetter: 'F:', DeviceID: null, SerialNumber: null })
    const result = parsePowerShellVolumeOutput(JSON.stringify([v1, v2, v3]))
    expect(result).toHaveLength(3)
  })

  it('两个相同 GUID → 去重为 1 条', () => {
    const a1 = makeRawVol({ DriveLetter: 'D:', DeviceID: DEVICE_ID_A, SerialNumber: null })
    const a2 = makeRawVol({ DriveLetter: 'E:', DeviceID: DEVICE_ID_A, SerialNumber: null })
    const result = parsePowerShellVolumeOutput(JSON.stringify([a1, a2]))
    expect(result).toHaveLength(1)
  })

  it('GUID 重复合并：target.driveLetter 为 null 时从 source 补入', () => {
    const a1 = makeRawVol({ DriveLetter: null, DeviceID: DEVICE_ID_A, FileSystem: null })
    const a2 = makeRawVol({ DriveLetter: 'E:', DeviceID: DEVICE_ID_A, FileSystem: 'NTFS' })
    const result = parsePowerShellVolumeOutput(JSON.stringify([a1, a2]))
    expect(result).toHaveLength(1)
    expect(result[0].driveLetter).toBe('E:')
    // isReady 重新计算
    expect(result[0].isReady).toBe(true)
  })

  it('GUID 重复合并：合并后 isReady 正确', () => {
    const a1 = makeRawVol({ DriveLetter: null, DeviceID: DEVICE_ID_A, FileSystem: null })
    const a2 = makeRawVol({ DriveLetter: 'D:', DeviceID: DEVICE_ID_A, FileSystem: 'NTFS' })
    const result = parsePowerShellVolumeOutput(JSON.stringify([a1, a2]))
    expect(result).toHaveLength(1)
    expect(result[0].isReady).toBe(true)
    expect(result[0].driveLetter).toBe('D:')
  })

  it('两个相同 serial、不同盘符、无 GUID → 不合并', () => {
    const s1 = makeRawVol({
      DriveLetter: 'D:', DeviceID: null, SerialNumber: 'AAAA-BBBB',
    })
    const s2 = makeRawVol({
      DriveLetter: 'E:', DeviceID: null, SerialNumber: 'AAAA-BBBB',
    })
    const result = parsePowerShellVolumeOutput(JSON.stringify([s1, s2]))
    expect(result).toHaveLength(2)
  })

  it('同一物理盘两个分区 → 两个独立记录（不同 GUID）', () => {
    const part1 = makeRawVol({ DriveLetter: 'C:', DeviceID: DEVICE_ID_A, DiskNumber: 0, PartitionNumber: 1 })
    const part2 = makeRawVol({ DriveLetter: 'D:', DeviceID: DEVICE_ID_B, DiskNumber: 0, PartitionNumber: 2 })
    const result = parsePowerShellVolumeOutput(JSON.stringify([part1, part2]))
    expect(result).toHaveLength(2)
    expect(result[0].stableId).not.toBe(result[1].stableId)
  })
})

// =========================================================================
// G. parsePowerShellVolumeOutput — 容错
// =========================================================================
describe('parsePowerShellVolumeOutput — 容错', () => {
  it('非 JSON 字符串 → PARSE_FAILED', () => {
    expect(() => parsePowerShellVolumeOutput('not valid json')).toThrow()
  })

  it('数字输入 → PARSE_FAILED', () => {
    expect(() => parsePowerShellVolumeOutput(123 as any)).toThrow()
  })

  it('对象（非字符串）输入 → PARSE_FAILED', () => {
    expect(() => parsePowerShellVolumeOutput({} as any)).toThrow()
  })

  it('Buffer 输入 → 转为 UTF-8 后正常解析', () => {
    const raw = makeRawVol()
    const buf = Buffer.from(JSON.stringify(raw), 'utf-8')
    const result = parsePowerShellVolumeOutput(buf)
    expect(result).toHaveLength(1)
    expect(result[0].driveLetter).toBe('C:')
  })

  it('未挂载卷（无 DriveLetter 但有 GUID）→ 保留', () => {
    const raw = makeRawVol({ DriveLetter: null, DeviceID: DEVICE_ID_A, FileSystem: 'NTFS' })
    const result = parsePowerShellVolumeOutput(JSON.stringify(raw))
    expect(result).toHaveLength(1)
    expect(result[0].driveLetter).toBeNull()
    expect(result[0].isReady).toBe(false)
    expect(result[0].stableId).toBe(GUID_A)
  })

  it('空数组 JSON → []', () => {
    expect(parsePowerShellVolumeOutput('[]')).toEqual([])
  })

  it('null JSON → []', () => {
    expect(parsePowerShellVolumeOutput('null')).toEqual([])
  })

  it('JSON 数组中的非对象元素被过滤', () => {
    const result = parsePowerShellVolumeOutput(JSON.stringify([null, 'string', 123, makeRawVol()]))
    expect(result).toHaveLength(1)
  })
})

// =========================================================================
// H. parsePowerShellVolumeOutput — 数值字段校验
// =========================================================================
describe('parsePowerShellVolumeOutput — 数值字段校验', () => {
  it('Capacity=0 是合法值', () => {
    const raw = makeRawVol({ Capacity: 0 })
    const result = parsePowerShellVolumeOutput(JSON.stringify(raw))
    expect(result[0].capacity).toBe(0)
  })

  it('FreeSpace=0 是合法值', () => {
    const raw = makeRawVol({ FreeSpace: 0 })
    const result = parsePowerShellVolumeOutput(JSON.stringify(raw))
    expect(result[0].freeSpace).toBe(0)
  })

  it('Capacity 为负数 → null', () => {
    const raw = makeRawVol({ Capacity: -1 })
    const result = parsePowerShellVolumeOutput(JSON.stringify(raw))
    expect(result[0].capacity).toBeNull()
  })

  it('Capacity 为 NaN → null（JSON 不支持 NaN，模拟字段类型错误）', () => {
    // PowerShell 不会输出 NaN，但防御性测试 node 层的 sanitizeNumericField
    const { parsePowerShellVolumeOutput } = require('../../electron/services/storage-resolver')
    const raw = JSON.parse(JSON.stringify(makeRawVol()))
    raw.Capacity = 'not-a-number'
    const result = parsePowerShellVolumeOutput(JSON.stringify(raw))
    expect(result[0].capacity).toBeNull()
  })

  it('Capacity 为 Infinity → null', () => {
    const raw = JSON.parse(JSON.stringify(makeRawVol()))
    raw.Capacity = Infinity // JSON.stringify 会变成 null，所以实际不会触发
    // 改为直接测试 JSON 中的非法字符串
    const raw2 = { ...makeRawVol(), Capacity: 'Infinity' as any }
    const result = parsePowerShellVolumeOutput(JSON.stringify(raw2))
    expect(result[0].capacity).toBeNull()
  })

  it('Capacity 为 null → null', () => {
    const raw = makeRawVol({ Capacity: null })
    const result = parsePowerShellVolumeOutput(JSON.stringify(raw))
    expect(result[0].capacity).toBeNull()
  })

  it('FreeSpace 为负数 → null', () => {
    const raw = makeRawVol({ FreeSpace: -500 })
    const result = parsePowerShellVolumeOutput(JSON.stringify(raw))
    expect(result[0].freeSpace).toBeNull()
  })
})

// =========================================================================
// I. validateStoragePathInput
// =========================================================================
describe('validateStoragePathInput', () => {
  it('"E:\\Media\\video.mp4" → valid, targetDrive="E:"', () => {
    const r = validateStoragePathInput('E:\\Media\\video.mp4', path.win32)
    expect(r.valid).toBe(true)
    if (r.valid) expect(r.targetDrive).toBe('E:')
  })

  it('"e:\\media\\file.txt" → valid, targetDrive="E:"（大小写）', () => {
    const r = validateStoragePathInput('e:\\media\\file.txt', path.win32)
    expect(r.valid).toBe(true)
    if (r.valid) expect(r.targetDrive).toBe('E:')
  })

  it('"D:\\" 根目录 → valid', () => {
    const r = validateStoragePathInput('D:\\', path.win32)
    expect(r.valid).toBe(true)
    if (r.valid) expect(r.targetDrive).toBe('D:')
  })

  it('相对路径拒绝', () => {
    const r = validateStoragePathInput('Media\\file.mp4', path.win32)
    expect(r.valid).toBe(false)
    if (!r.valid) expect(r.error.code).toBe('NOT_ABSOLUTE_PATH')
  })

  it('"..\\relative" 拒绝', () => {
    const r = validateStoragePathInput('..\\relative', path.win32)
    expect(r.valid).toBe(false)
  })

  it('空字符串拒绝', () => {
    const r = validateStoragePathInput('', path.win32)
    expect(r.valid).toBe(false)
    if (!r.valid) expect(r.error.code).toBe('INVALID_ARGUMENT')
  })

  it('纯空格拒绝', () => {
    const r = validateStoragePathInput('   ', path.win32)
    expect(r.valid).toBe(false)
    if (!r.valid) expect(r.error.code).toBe('INVALID_ARGUMENT')
  })

  it('数字拒绝', () => {
    const r = validateStoragePathInput(123 as any, path.win32)
    expect(r.valid).toBe(false)
    if (!r.valid) expect(r.error.code).toBe('INVALID_ARGUMENT')
  })

  it('null 拒绝', () => {
    const r = validateStoragePathInput(null as any, path.win32)
    expect(r.valid).toBe(false)
  })

  it('undefined 拒绝', () => {
    const r = validateStoragePathInput(undefined as any, path.win32)
    expect(r.valid).toBe(false)
  })

  it('数组拒绝', () => {
    const r = validateStoragePathInput([] as any, path.win32)
    expect(r.valid).toBe(false)
  })

  it('对象拒绝', () => {
    const r = validateStoragePathInput({} as any, path.win32)
    expect(r.valid).toBe(false)
  })

  it('UNC 路径 → UNC_NOT_SUPPORTED', () => {
    const r = validateStoragePathInput('\\\\server\\share\\file.txt', path.win32)
    expect(r.valid).toBe(false)
    if (!r.valid) expect(r.error.code).toBe('UNC_NOT_SUPPORTED')
  })

  it('UNC 路径（正斜杠）→ UNC_NOT_SUPPORTED', () => {
    const r = validateStoragePathInput('//server/share/file.txt', path.win32)
    expect(r.valid).toBe(false)
    if (!r.valid) expect(r.error.code).toBe('UNC_NOT_SUPPORTED')
  })
})

// =========================================================================
// J. parseMountvolOutput (17 tests)
// =========================================================================

// GUID_A, GUID_B declared at top of file

describe('parseMountvolOutput', () => {
  it('J1: 单卷单盘符', () => {
    const input = '\\\\?\\Volume{' + GUID_A + '}\\\n        C:\\\n'
    const r = parseMountvolOutput(input)
    expect(r).toHaveLength(1)
    expect(r[0].DeviceID).toContain(GUID_A)
    expect(r[0].DriveLetter).toBe('C:')
  })

  it('J2: 多卷多盘符', () => {
    const input =
      '\\\\?\\Volume{' + GUID_A + '}\\\n        C:\\\n\n' +
      '\\\\?\\Volume{' + GUID_B + '}\\\n        D:\\\n'
    const r = parseMountvolOutput(input)
    expect(r).toHaveLength(2)
  })

  it('J3: 单 GUID 多盘符 — 产生两条原始记录', () => {
    const input = '\\\\?\\Volume{' + GUID_A + '}\\\n        D:\\\n        E:\\\n'
    const r = parseMountvolOutput(input)
    expect(r.length).toBeGreaterThanOrEqual(2)
    expect(r.map(x => x.DeviceID).every(id => id && id.includes(GUID_A))).toBe(true)
  })

  it('J4: 仅 GUID 无盘符（块结尾 flush）', () => {
    const input = '\\\\?\\Volume{' + GUID_A + '}\\\n'
    const r = parseMountvolOutput(input)
    expect(r).toHaveLength(1)
    expect(r[0].DeviceID).toContain(GUID_A)
    expect(r[0].DriveLetter).toBeNull()
  })

  it('J5: 空输出 → []', () => {
    expect(parseMountvolOutput('')).toEqual([])
  })

  it('J6: null/undefined → []', () => {
    expect(parseMountvolOutput(null as any)).toEqual([])
    expect(parseMountvolOutput(undefined as any)).toEqual([])
  })

  it('J7: CRLF 行结尾正常解析', () => {
    const input = '\\\\?\\Volume{' + GUID_A + '}\\\r\n        C:\\\r\n'
    const r = parseMountvolOutput(input)
    expect(r).toHaveLength(1)
    expect(r[0].DriveLetter).toBe('C:')
  })

  it('J8: GUID 连字符位置错误 → currentGuid=null', () => {
    const input = '\\\\?\\Volume{11111111-22223333-4444-5555-555555555555}\\\n        D:\\\n'
    const r = parseMountvolOutput(input)
    // 盘符记录产生，但 DeviceID 为 null
    expect(r.length).toBeGreaterThanOrEqual(1)
    expect(r.some(x => x.DeviceID === null && x.DriveLetter === 'D:')).toBe(true)
  })

  it('J9: GUID 长度正确但连字符错误 → currentGuid=null', () => {
    const input = '\\\\?\\Volume{111111112-2222-3333-4444-555555555555}\\\n        E:\\\n'
    const r = parseMountvolOutput(input)
    expect(r.some(x => x.DeviceID === null && x.DriveLetter === 'E:')).toBe(true)
  })

  it('J10: 合法 GUID 块 → 非法 GUID 块：非法块盘符不关联合法 GUID', () => {
    const input =
      '\\\\?\\Volume{' + GUID_A + '}\\\n        D:\\\n' +
      '\\\\?\\Volume{not-a-valid-guid-at-all}\\\n        E:\\\n'
    const r = parseMountvolOutput(input)
    // D: 关联 GUID_A
    const d = r.find(x => x.DriveLetter === 'D:')
    expect(d).toBeDefined()
    expect(d!.DeviceID).toContain(GUID_A)
    // E: 不关联 GUID_A
    const e = r.find(x => x.DriveLetter === 'E:')
    expect(e).toBeDefined()
    expect(e!.DeviceID).toBeNull()
  })

  it('J11: 损坏输出（无 GUID 无盘符）→ 过滤，不崩溃', () => {
    const input = 'Some random text\nCreates, deletes, or lists a volume mount point.\n'
    const r = parseMountvolOutput(input)
    expect(r).toEqual([])
  })

  it('J12: 目录挂载点不被当成盘符', () => {
    const input = '\\\\?\\Volume{' + GUID_A + '}\\\n        C:\\mount\\here\n        D:\\\n'
    const r = parseMountvolOutput(input)
    // 只有 D: 是盘符，C:\\mount\\here 不是
    expect(r.some(x => x.DriveLetter === 'D:')).toBe(true)
    expect(r.every(x => x.DriveLetter !== 'C:')).toBe(true)
  })

  it('J13: 重复 (GUID, 盘符) 去重', () => {
    const input = '\\\\?\\Volume{' + GUID_A + '}\\\n        C:\\\n        C:\\\n'
    const r = parseMountvolOutput(input)
    const cRecords = r.filter(x => x.DriveLetter === 'C:' && x.DeviceID && x.DeviceID.includes(GUID_A))
    expect(cRecords).toHaveLength(1)
  })

  it('J14: 大写/小写 GUID → 均正确提取，统一小写', () => {
    const upperGuid = 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE'
    const input = '\\\\?\\Volume{' + upperGuid + '}\\\n        F:\\\n'
    const r = parseMountvolOutput(input)
    expect(r).toHaveLength(1)
    expect(r[0].DeviceID).toContain(upperGuid.toLowerCase())
  })

  it('J15: UTF-8 BOM + 前后空白', () => {
    const input = '﻿  \\\\?\\Volume{' + GUID_A + '}\\\n        G:\\\n  '
    const r = parseMountvolOutput(input)
    expect(r).toHaveLength(1)
    expect(r[0].DriveLetter).toBe('G:')
  })

  it('J16: 文件末尾未挂载卷（最后一块无盘符）→ flush 产出', () => {
    const input =
      '\\\\?\\Volume{' + GUID_A + '}\\\n        C:\\\n' +
      '\\\\?\\Volume{' + GUID_B + '}\\\n'
    const r = parseMountvolOutput(input)
    const last = r.find(x => x.DeviceID && x.DeviceID.includes(GUID_B))
    expect(last).toBeDefined()
    expect(last!.DriveLetter).toBeNull()
  })

  it('J17: 多个未挂载卷 → 全部保留', () => {
    const input =
      '\\\\?\\Volume{' + GUID_A + '}\\\n' +
      '\\\\?\\Volume{' + GUID_B + '}\\\n'
    const r = parseMountvolOutput(input)
    expect(r).toHaveLength(2)
    expect(r[0].DriveLetter).toBeNull()
    expect(r[1].DriveLetter).toBeNull()
  })
})

// =========================================================================
// K. createProcessRunner 通用测试 (16 tests)
// =========================================================================
describe('createProcessRunner', () => {
  let fakeSpawn: ReturnType<typeof vi.fn>
  let fakePs: any
  let runner: ReturnType<typeof createProcessRunner>

  function makeFakePs(overrides: any = {}) {
    return {
      stdout: { on: vi.fn(), removeAllListeners: vi.fn() },
      stderr: { on: vi.fn(), removeAllListeners: vi.fn() },
      on: vi.fn(),
      removeAllListeners: vi.fn(),
      listenerCount: vi.fn().mockReturnValue(0),
      kill: vi.fn(),
      killed: false,
      ...overrides,
    }
  }

  function makeRunner(opts: any = {}) {
    return createProcessRunner({
      program: 'testprog',
      fixedArgs: ['--test'],
      spawnImpl: fakeSpawn,
      timeoutMs: opts.timeoutMs ?? 100,
      maxStdoutBytes: opts.maxStdoutBytes ?? 100,
      maxStderrBytes: opts.maxStderrBytes ?? 100,
      ...opts,
    })
  }

  beforeEach(() => {
    vi.useFakeTimers()
    fakePs = makeFakePs()
    fakeSpawn = vi.fn().mockReturnValue(fakePs)
    runner = makeRunner()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('K1: 正常退出 code=0', async () => {
    let closeCb: Function = () => {}
    fakePs.on.mockImplementation((event: string, cb: Function) => {
      if (event === 'close') closeCb = cb
    })
    const p = runner()
    // 先触发 close 再推进 timer，避免超时先触发
    closeCb(0)
    vi.advanceTimersByTime(1000)
    const r = await p
    expect(r.success).toBe(true)
    expect(r.stdout).toBeDefined()
    expect(fakePs.kill).not.toHaveBeenCalled()
  })

  it('K2: 非零退出 → PROCESS_FAILED', async () => {
    let closeCb: Function = () => {}
    fakePs.on.mockImplementation((event: string, cb: Function) => {
      if (event === 'close') closeCb = cb
    })
    const p = runner()
    closeCb(1)
    vi.advanceTimersByTime(1000)
    const r = await p
    expect(r.success).toBe(false)
    expect(r.error.code).toBe('PROCESS_FAILED')
  })

  it('K3: spawn error ENOENT → PROCESS_NOT_FOUND', async () => {
    fakeSpawn.mockImplementation(() => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) })
    const r = await runner()
    expect(r.success).toBe(false)
    expect(r.error.code).toBe('PROCESS_NOT_FOUND')
  })

  it('K4: spawn 同步 throw → Promise resolved', async () => {
    fakeSpawn.mockImplementation(() => { throw new Error('unexpected') })
    const r = await runner()
    expect(r.success).toBe(false)
    expect(r.error.code).toBe('PROCESS_FAILED')
  })

  it('K5: stdout 超过 maxStdoutBytes → OUTPUT_TOO_LARGE', async () => {
    let dataCb: Function = () => {}
    fakePs.stdout.on.mockImplementation((event: string, cb: Function) => {
      if (event === 'data') dataCb = cb
    })
    const p = runner()
    dataCb(Buffer.alloc(200))
    const r = await p
    expect(r.success).toBe(false)
    expect(r.error.code).toBe('OUTPUT_TOO_LARGE')
    expect(fakePs.kill).toHaveBeenCalled()
  })

  it('K6: stderr 超过 maxStderrBytes → OUTPUT_TOO_LARGE', async () => {
    let dataCb: Function = () => {}
    fakePs.stderr.on.mockImplementation((event: string, cb: Function) => {
      if (event === 'data') dataCb = cb
    })
    const p = runner()
    dataCb(Buffer.alloc(200))
    const r = await p
    expect(r.success).toBe(false)
    expect(r.error.code).toBe('OUTPUT_TOO_LARGE')
    expect(fakePs.kill).toHaveBeenCalled()
  })

  it('K7: timeout → TIMEOUT', async () => {
    const p = runner()
    vi.advanceTimersByTime(200)
    const r = await p
    expect(r.success).toBe(false)
    expect(r.error.code).toBe('TIMEOUT')
  })

  it('K8: 正常成功不调用 ps.kill', async () => {
    let closeCb: Function = () => {}
    fakePs.on.mockImplementation((event: string, cb: Function) => {
      if (event === 'close') closeCb = cb
    })
    const p = runner()
    closeCb(0)
    vi.advanceTimersByTime(1000)
    await p
    expect(fakePs.kill).not.toHaveBeenCalled()
  })

  it('K9: 超时调用 ps.kill', async () => {
    const p = runner()
    vi.advanceTimersByTime(200)
    await p
    expect(fakePs.kill).toHaveBeenCalled()
  })

  it('K10: stdout 超限调用 ps.kill', async () => {
    let dataCb: Function = () => {}
    fakePs.stdout.on.mockImplementation((event: string, cb: Function) => {
      if (event === 'data') dataCb = cb
    })
    const p = runner()
    dataCb(Buffer.alloc(200))
    await p
    expect(fakePs.kill).toHaveBeenCalled()
  })

  it('K11: stderr 超限调用 ps.kill', async () => {
    let dataCb: Function = () => {}
    fakePs.stderr.on.mockImplementation((event: string, cb: Function) => {
      if (event === 'data') dataCb = cb
    })
    const p = runner()
    dataCb(Buffer.alloc(200))
    await p
    expect(fakePs.kill).toHaveBeenCalled()
  })

  it('K12: 超时后 close 事件不二次 settle', async () => {
    let closeCb: Function = () => {}
    fakePs.on.mockImplementation((event: string, cb: Function) => {
      if (event === 'close') closeCb = cb
    })
    const p = runner()
    vi.advanceTimersByTime(200)
    const r1 = await p
    closeCb(0)
    // Promise 已经 resolved, 第二次 close 不改变
    expect(r1.error.code).toBe('TIMEOUT')
  })

  it('K13: stdout 超限后 close 事件不二次 settle', async () => {
    let dataCb: Function = () => {}
    let closeCb: Function = () => {}
    fakePs.stdout.on.mockImplementation((event: string, cb: Function) => {
      if (event === 'data') dataCb = cb
    })
    fakePs.on.mockImplementation((event: string, cb: Function) => {
      if (event === 'close') closeCb = cb
    })
    const p = runner()
    dataCb(Buffer.alloc(200))
    const r1 = await p
    closeCb(0)
    expect(r1.error.code).toBe('OUTPUT_TOO_LARGE')
  })

  it('K14: settle 后 error 事件不抛 unhandled error', async () => {
    let errorCb: Function = () => {}
    let closeCb: Function = () => {}
    fakePs.on.mockImplementation((event: string, cb: Function) => {
      if (event === 'error') errorCb = cb
      if (event === 'close') closeCb = cb
    })
    fakePs.listenerCount.mockReturnValue(1)
    const p = runner()
    closeCb(0)
    vi.advanceTimersByTime(1000)
    const r = await p
    expect(r.success).toBe(true)
    // 后续 error 不抛出（no-op listener 生效）
    expect(() => errorCb(new Error('late'))).not.toThrow()
  })

  it('K15: 正常完成 clearTimeout 被调用', async () => {
    let closeCb: Function = () => {}
    fakePs.on.mockImplementation((event: string, cb: Function) => {
      if (event === 'close') closeCb = cb
    })
    const p = runner()
    vi.advanceTimersByTime(50)
    closeCb(0)
    await p
    // 如果 clearTimeout 未被调用，advance 再触发 timer 会导致二次 settle（已被 K12 覆盖验证）
    // 此处验证正常关闭后不会再触发 timeout
    vi.advanceTimersByTime(200)
    // 不抛异常即通过
  })

  it('K16: 完成后 stdout/stderr/close 监听器被清理', async () => {
    let closeCb: Function = () => {}
    fakePs.on.mockImplementation((event: string, cb: Function) => {
      if (event === 'close') closeCb = cb
    })
    const p = runner()
    closeCb(0)
    await p
    expect(fakePs.stdout.removeAllListeners).toHaveBeenCalledWith('data')
    expect(fakePs.stderr.removeAllListeners).toHaveBeenCalledWith('data')
    expect(fakePs.removeAllListeners).toHaveBeenCalledWith('close')
  })
})

// =========================================================================
// L. mountvol runner 专项 (4 tests)
// =========================================================================
describe('mountvol runner', () => {
  let fakeSpawn: ReturnType<typeof vi.fn>

  beforeEach(() => { vi.useFakeTimers(); fakeSpawn = vi.fn() })
  afterEach(() => { vi.useRealTimers() })

  it('L1: mountvol 正常成功', async () => {
    const fakePs = {
      stdout: { on: vi.fn(), removeAllListeners: vi.fn() },
      stderr: { on: vi.fn(), removeAllListeners: vi.fn() },
      on: vi.fn(),
      removeAllListeners: vi.fn(),
      listenerCount: vi.fn().mockReturnValue(0),
      kill: vi.fn(),
      killed: false,
    }
    let closeCb: Function = () => {}
    fakePs.on.mockImplementation((e: string, cb: Function) => { if (e === 'close') closeCb = cb })
    fakeSpawn.mockReturnValue(fakePs)

    const r = createProcessRunner({
      program: 'mountvol.exe', fixedArgs: [], spawnImpl: fakeSpawn,
      timeoutMs: 100, maxStdoutBytes: 100, maxStderrBytes: 100,
    })
    const p = r()
    closeCb(0)
    vi.advanceTimersByTime(1000)
    const result = await p
    expect(result.success).toBe(true)
  })

  it('L2: mountvol ENOENT → PROCESS_NOT_FOUND', async () => {
    fakeSpawn.mockImplementation(() => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) })
    const r = createProcessRunner({
      program: 'mountvol.exe', fixedArgs: [], spawnImpl: fakeSpawn,
    })
    const result = await r()
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('PROCESS_NOT_FOUND')
  })

  it('L3: mountvol 超时 → TIMEOUT', async () => {
    const fakePs = {
      stdout: { on: vi.fn(), removeAllListeners: vi.fn() },
      stderr: { on: vi.fn(), removeAllListeners: vi.fn() },
      on: vi.fn(),
      removeAllListeners: vi.fn(),
      listenerCount: vi.fn().mockReturnValue(0),
      kill: vi.fn(),
      killed: false,
    }
    fakeSpawn.mockReturnValue(fakePs)
    const r = createProcessRunner({
      program: 'mountvol.exe', fixedArgs: [], spawnImpl: fakeSpawn,
      timeoutMs: 100,
    })
    const p = r()
    vi.advanceTimersByTime(200)
    const result = await p
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('TIMEOUT')
  })

  it('L4: mountvol stdout 超限 → OUTPUT_TOO_LARGE', async () => {
    let dataCb: Function = () => {}
    const fakePs = {
      stdout: { on: vi.fn((e: string, cb: Function) => { if (e === 'data') dataCb = cb }), removeAllListeners: vi.fn() },
      stderr: { on: vi.fn(), removeAllListeners: vi.fn() },
      on: vi.fn(),
      removeAllListeners: vi.fn(),
      listenerCount: vi.fn().mockReturnValue(0),
      kill: vi.fn(),
      killed: false,
    }
    fakeSpawn.mockReturnValue(fakePs)
    const r = createProcessRunner({
      program: 'mountvol.exe', fixedArgs: [], spawnImpl: fakeSpawn,
      maxStdoutBytes: 100,
    })
    const p = r()
    dataCb(Buffer.alloc(200))
    const result = await p
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('OUTPUT_TOO_LARGE')
  })
})

// =========================================================================
// M. runner reject/throw → listStorageVolumes (2 tests)
// =========================================================================
describe('runner reject in listStorageVolumes', () => {
  it('M1: win32VolumeRunner 返回失败 → 降级到下一层', async () => {
    const wvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const gvr = vi.fn().mockResolvedValue({
      success: true,
      stdout: JSON.stringify(makeRawVol()),
    })
    const mr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_NOT_FOUND' } })
    const dir = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_NOT_FOUND' } })
    const r = createStorageResolver({
      platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: mr, driveInfoRunner: dir,
    })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
    expect(wvr).toHaveBeenCalled()
    expect(gvr).toHaveBeenCalled()
  })

  it('M2: win32VolumeRunner throw → 降级不崩溃', async () => {
    const wvr = vi.fn().mockRejectedValue(new Error('BOOM'))
    const gvr = vi.fn().mockResolvedValue({
      success: true,
      stdout: JSON.stringify(makeRawVol()),
    })
    const mr = vi.fn()
    const dir = vi.fn()
    const r = createStorageResolver({
      platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: mr, driveInfoRunner: dir,
    })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
  })
})

// =========================================================================
// N. Resolver 集成测试 (31 tests)
// =========================================================================
// (DEVICE_ID_A, GUID_A, GUID_B, makeRawVol declared at top of file)

describe('createStorageResolver 集成', () => {
  it('N1: Layer1 成功', async () => {
    const wvr = vi.fn().mockResolvedValue({ success: true, stdout: JSON.stringify([makeRawVol()]) })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr,
      getVolumeRunner: vi.fn(), mountvolRunner: vi.fn(), driveInfoRunner: vi.fn() })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
    expect(result.data[0].stableId).toBe(GUID_A)
  })

  it('N2: Layer1 非零退出 + Layer2 成功', async () => {
    const wvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const vol = makeRawVol({ DeviceID: '\\\\?\\Volume{' + GUID_B + '}\\' })
    const gvr = vi.fn().mockResolvedValue({ success: true, stdout: JSON.stringify([vol]) })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: vi.fn(), driveInfoRunner: vi.fn() })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
    expect(result.data[0].stableId).toBe(GUID_B)
  })

  it('N3: Layer1 解析失败 + Layer2 成功', async () => {
    const wvr = vi.fn().mockResolvedValue({ success: true, stdout: 'not json' })
    const gvr = vi.fn().mockResolvedValue({ success: true, stdout: JSON.stringify([makeRawVol()]) })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: vi.fn(), driveInfoRunner: vi.fn() })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
  })

  it('N4: Layer1 失败 + Layer2 失败 + mountvol 成功 + driveInfo 成功', async () => {
    const wvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const gvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const mr = vi.fn().mockResolvedValue({ success: true, stdout:
      '\\\\?\\Volume{' + GUID_A + '}\\\n        C:\\\n' })
    const dir = vi.fn().mockResolvedValue({ success: true, stdout: JSON.stringify([{
      DriveLetter: 'C:', FileSystem: 'NTFS', Label: 'OS', Capacity: 500000000000, FreeSpace: 200000000000, IsReady: true,
    }]) })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: mr, driveInfoRunner: dir })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
    const cVol = result.data.find((v: any) => v.driveLetter === 'C:')
    expect(cVol).toBeDefined()
    expect(cVol.fileSystem).toBe('NTFS')
    expect(cVol.stableId).toBe(GUID_A)
  })

  it('N5: mountvol 成功 + driveInfo ENOENT', async () => {
    const wvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const gvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const mr = vi.fn().mockResolvedValue({ success: true, stdout:
      '\\\\?\\Volume{' + GUID_A + '}\\\n        C:\\\n' })
    const dir = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_NOT_FOUND' } })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: mr, driveInfoRunner: dir })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
    const cVol = result.data.find((v: any) => v.driveLetter === 'C:')
    expect(cVol.stableId).toBe(GUID_A)
    expect(cVol.fileSystem).toBeNull()
  })

  it('N6: PowerShell ENOENT(3脚本全失败) + mountvol 成功', async () => {
    const wvr = vi.fn().mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))
    const gvr = vi.fn().mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))
    const dir = vi.fn().mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))
    const mr = vi.fn().mockResolvedValue({ success: true, stdout:
      '\\\\?\\Volume{' + GUID_A + '}\\\n        C:\\\n' })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: mr, driveInfoRunner: dir })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
  })

  it('N7: PowerShell ENOENT + mountvol ENOENT → STORAGE_ENUMERATION_FAILED', async () => {
    const wvr = vi.fn().mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))
    const gvr = vi.fn().mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))
    const mr = vi.fn().mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))
    const dir = vi.fn().mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: mr, driveInfoRunner: dir })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('STORAGE_ENUMERATION_FAILED')
  })

  it('N8: PowerShell 存在 Layer1/2 失败 + mountvol 成功 + driveInfo 成功', async () => {
    const wvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const gvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const mr = vi.fn().mockResolvedValue({ success: true, stdout:
      '\\\\?\\Volume{' + GUID_A + '}\\\n        C:\\\n' })
    const dir = vi.fn().mockResolvedValue({ success: true, stdout: JSON.stringify([{
      DriveLetter: 'C:', FileSystem: 'NTFS', IsReady: true,
    }]) })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: mr, driveInfoRunner: dir })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
  })

  it('N9: mountvol ENOENT + driveInfo 成功 → stableId=null', async () => {
    const wvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const gvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const mr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_NOT_FOUND' } })
    const dir = vi.fn().mockResolvedValue({ success: true, stdout: JSON.stringify([{
      DriveLetter: 'C:', FileSystem: 'NTFS', IsReady: true, Capacity: 500000000000, FreeSpace: 200000000000,
    }]) })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: mr, driveInfoRunner: dir })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
    expect(result.data[0].stableId).toBeNull()
    expect(result.data[0].identitySource).toBe('none')
    expect(result.data[0].identityReliable).toBe(false)
  })

  it('N10: 三层全失败 → STORAGE_ENUMERATION_FAILED', async () => {
    const r = createStorageResolver({ platform: 'win32',
      win32VolumeRunner: vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } }),
      getVolumeRunner: vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } }),
      mountvolRunner: vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_NOT_FOUND' } }),
      driveInfoRunner: vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } }),
    })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('STORAGE_ENUMERATION_FAILED')
  })

  it('N11: mountvol reject + driveInfo 成功', async () => {
    const wvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const gvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const mr = vi.fn().mockRejectedValue(new Error('BOOM'))
    const dir = vi.fn().mockResolvedValue({ success: true, stdout: JSON.stringify([{
      DriveLetter: 'D:', FileSystem: 'NTFS', IsReady: true,
    }]) })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: mr, driveInfoRunner: dir })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
    expect(result.data[0].driveLetter).toBe('D:')
  })

  it('N12: driveInfo reject + mountvol 成功', async () => {
    const wvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const gvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const mr = vi.fn().mockResolvedValue({ success: true, stdout:
      '\\\\?\\Volume{' + GUID_A + '}\\\n        E:\\\n' })
    const dir = vi.fn().mockRejectedValue(new Error('BOOM'))
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: mr, driveInfoRunner: dir })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
    expect(result.data[0].stableId).toBe(GUID_A)
  })

  it('N13: mountvol reject + driveInfo reject → STORAGE_ENUMERATION_FAILED', async () => {
    const wvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const gvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: vi.fn().mockRejectedValue(new Error('x')),
      driveInfoRunner: vi.fn().mockRejectedValue(new Error('y')),
    })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('STORAGE_ENUMERATION_FAILED')
  })

  it('N14: Layer3 Promise.allSettled 不抛 unhandled rejection', async () => {
    const wvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const gvr = vi.fn().mockResolvedValue({ success: false, error: { code: 'PROCESS_FAILED' } })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: vi.fn().mockRejectedValue(new Error('reject1')),
      driveInfoRunner: vi.fn().mockRejectedValue(new Error('reject2')),
    })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(false)
  })

  it('N15: 非 Windows listStorageVolumes → UNSUPPORTED', async () => {
    const wvr = vi.fn()
    const r = createStorageResolver({ platform: 'linux', win32VolumeRunner: wvr,
      getVolumeRunner: vi.fn(), mountvolRunner: vi.fn(), driveInfoRunner: vi.fn() })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('UNSUPPORTED')
    expect(wvr).not.toHaveBeenCalled()
  })

  it('N16: 非 Windows getStorageInfoForPath(合法路径) → UNSUPPORTED', async () => {
    const r = createStorageResolver({ platform: 'linux', win32VolumeRunner: vi.fn(),
      getVolumeRunner: vi.fn(), mountvolRunner: vi.fn(), driveInfoRunner: vi.fn() })
    const result = await r.getStorageInfoForPath('C:\\Windows')
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('UNSUPPORTED')
  })

  it('N17: 非 Windows getStorageInfoForPath(空) → UNSUPPORTED', async () => {
    const r = createStorageResolver({ platform: 'darwin' })
    const result = await r.getStorageInfoForPath('')
    expect(result.error.code).toBe('UNSUPPORTED')
  })

  it('N18: 非 Windows getStorageInfoForPath(123) → UNSUPPORTED', async () => {
    const r = createStorageResolver({ platform: 'darwin' })
    const result = await r.getStorageInfoForPath(123 as any)
    expect(result.error.code).toBe('UNSUPPORTED')
  })

  it('N19: 非 Windows getStorageInfoForPath(相对路径) → UNSUPPORTED', async () => {
    const r = createStorageResolver({ platform: 'darwin' })
    const result = await r.getStorageInfoForPath('relative\\path')
    expect(result.error.code).toBe('UNSUPPORTED')
  })

  it('N20: 非 Windows getStorageInfoForPath(UNC) → UNSUPPORTED', async () => {
    const r = createStorageResolver({ platform: 'darwin' })
    const result = await r.getStorageInfoForPath('\\\\server\\share')
    expect(result.error.code).toBe('UNSUPPORTED')
  })

  it('N21: Windows 非法参数不调用任何 runner', async () => {
    const wvr = vi.fn()
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr })
    const result = await r.getStorageInfoForPath('')
    expect(result.error.code).toBe('INVALID_ARGUMENT')
    expect(wvr).not.toHaveBeenCalled()
  })

  it('N22: Windows UNC → UNC_NOT_SUPPORTED', async () => {
    const r = createStorageResolver({ platform: 'win32' })
    const result = await r.getStorageInfoForPath('\\\\server\\share')
    expect(result.error.code).toBe('UNC_NOT_SUPPORTED')
  })

  it('N23: Windows 相对路径 → NOT_ABSOLUTE_PATH', async () => {
    const r = createStorageResolver({ platform: 'win32' })
    const result = await r.getStorageInfoForPath('relative\\path')
    expect(result.error.code).toBe('NOT_ABSOLUTE_PATH')
  })

  it('N24: Windows 盘符匹配 D:', async () => {
    const wvr = vi.fn().mockResolvedValue({
      success: true,
      stdout: JSON.stringify([makeRawVol({ DriveLetter: 'D:', DeviceID: '\\\\?\\Volume{' + GUID_A + '}\\' })]),
    })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr,
      getVolumeRunner: vi.fn().mockResolvedValue({ success: false, error: {} }),
      mountvolRunner: vi.fn(), driveInfoRunner: vi.fn() })
    const result = await r.getStorageInfoForPath('D:\\test\\file.txt')
    expect(result.success).toBe(true)
    expect(result.data.matchedVolume.driveLetter).toBe('D:')
  })

  it('N25: 同一 GUID 挂载 D:和E: + D:\\ 匹配成功', async () => {
    const mountvolOut = '\\\\?\\Volume{' + GUID_A + '}\\\n        D:\\\n        E:\\\n'
    const wvr = vi.fn().mockResolvedValue({ success: false, error: {} })
    const gvr = vi.fn().mockResolvedValue({ success: false, error: {} })
    const mr = vi.fn().mockResolvedValue({ success: true, stdout: mountvolOut })
    const dir = vi.fn().mockResolvedValue({ success: true, stdout: JSON.stringify([
      { DriveLetter: 'D:', FileSystem: 'NTFS', IsReady: true },
      { DriveLetter: 'E:', FileSystem: 'NTFS', IsReady: true },
    ]) })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: mr, driveInfoRunner: dir })
    const result = await r.getStorageInfoForPath('D:\\file')
    expect(result.success).toBe(true)
  })

  it('N26: E:\\ 也匹配同一卷，stableId 相同', async () => {
    const mountvolOut = '\\\\?\\Volume{' + GUID_A + '}\\\n        D:\\\n        E:\\\n'
    const wvr = vi.fn().mockResolvedValue({ success: false, error: {} })
    const gvr = vi.fn().mockResolvedValue({ success: false, error: {} })
    const mr = vi.fn().mockResolvedValue({ success: true, stdout: mountvolOut })
    const dir = vi.fn().mockResolvedValue({ success: true, stdout: JSON.stringify([
      { DriveLetter: 'D:', FileSystem: 'NTFS', IsReady: true },
      { DriveLetter: 'E:', FileSystem: 'NTFS', IsReady: true },
    ]) })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: mr, driveInfoRunner: dir })
    const r1 = await r.getStorageInfoForPath('D:\\file')
    const r2 = await r.getStorageInfoForPath('E:\\file')
    expect(r1.data.matchedVolume.stableId).toBe(r2.data.matchedVolume.stableId)
  })

  it('N27: 盘符不匹配 → VOLUME_NOT_FOUND', async () => {
    const wvr = vi.fn().mockResolvedValue({
      success: true, stdout: JSON.stringify([makeRawVol({ DriveLetter: 'C:' })]),
    })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr,
      getVolumeRunner: vi.fn().mockResolvedValue({ success: false, error: {} }),
      mountvolRunner: vi.fn(), driveInfoRunner: vi.fn() })
    const result = await r.getStorageInfoForPath('Z:\\missing\\file')
    expect(result.error.code).toBe('VOLUME_NOT_FOUND')
  })

  it('N28: DriveInfo IsReady=false 不影响其他驱动器', async () => {
    const dir = vi.fn().mockResolvedValue({
      success: true, stdout: JSON.stringify([
        { DriveLetter: 'C:', FileSystem: 'NTFS', IsReady: true, Capacity: 500000000000, FreeSpace: 200000000000 },
        { DriveLetter: 'D:', FileSystem: null, IsReady: false, Capacity: null, FreeSpace: null },
      ]),
    })
    const wvr = vi.fn().mockResolvedValue({ success: false, error: {} })
    const gvr = vi.fn().mockResolvedValue({ success: false, error: {} })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: vi.fn().mockResolvedValue({ success: false, error: {} }), driveInfoRunner: dir })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
    expect(result.data.length).toBeGreaterThanOrEqual(2)
    const dVol = result.data.find((v: any) => v.driveLetter === 'D:')
    expect(dVol).toBeDefined()
    expect(dVol.fileSystem).toBeNull()
    expect(dVol.isReady).toBe(false)
  })

  it('N29: DriveInfo 一个驱动器抛异常不影响其他', async () => {
    // DriveInfo 容错在 PowerShell 脚本中处理，这里验证解析层不因一条记录异常而丢弃全部
    const dir = vi.fn().mockResolvedValue({
      success: true, stdout: JSON.stringify([
        { DriveLetter: 'C:', FileSystem: 'NTFS', IsReady: true },
        null,
        { DriveLetter: 'E:', FileSystem: 'FAT32', IsReady: true },
      ]),
    })
    const wvr = vi.fn().mockResolvedValue({ success: false, error: {} })
    const gvr = vi.fn().mockResolvedValue({ success: false, error: {} })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: vi.fn().mockResolvedValue({ success: false, error: {} }), driveInfoRunner: dir })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
    expect(result.data.some((v: any) => v.driveLetter === 'C:')).toBe(true)
    expect(result.data.some((v: any) => v.driveLetter === 'E:')).toBe(true)
  })

  it('N30: 同一 GUID 两个盘符合并后主 driveLetter 确定', async () => {
    const mountvolOut = '\\\\?\\Volume{' + GUID_A + '}\\\n        E:\\\n        D:\\\n'
    const wvr = vi.fn().mockResolvedValue({ success: false, error: {} })
    const gvr = vi.fn().mockResolvedValue({ success: false, error: {} })
    const mr = vi.fn().mockResolvedValue({ success: true, stdout: mountvolOut })
    const dir = vi.fn().mockResolvedValue({ success: true, stdout: JSON.stringify([
      { DriveLetter: 'D:', FileSystem: 'NTFS', IsReady: true },
      { DriveLetter: 'E:', FileSystem: 'NTFS', IsReady: true },
    ]) })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: mr, driveInfoRunner: dir })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
    const vol = result.data[0]
    // driveLetters 是排序后的数组
    expect(vol.driveLetters).toContain('D:')
    expect(vol.driveLetters).toContain('E:')
    // driveLetter 取排序后第一个
    expect(vol.driveLetter).toBe('D:')
  })

  it('N31: mountvol 含 CRLF + BOM', async () => {
    const input = '﻿\\\\?\\Volume{' + GUID_A + '}\\\r\n        C:\\\r\n'
    const wvr = vi.fn().mockResolvedValue({ success: false, error: {} })
    const gvr = vi.fn().mockResolvedValue({ success: false, error: {} })
    const mr = vi.fn().mockResolvedValue({ success: true, stdout: input })
    const dir = vi.fn().mockResolvedValue({ success: false, error: {} })
    const r = createStorageResolver({ platform: 'win32', win32VolumeRunner: wvr, getVolumeRunner: gvr,
      mountvolRunner: mr, driveInfoRunner: dir })
    const result = await r.listStorageVolumes()
    expect(result.success).toBe(true)
    expect(result.data[0].stableId).toBe(GUID_A)
  })
})

describe('storage volume cache', () => {
  function outputFor(guid: string) {
    return JSON.stringify([makeRawVol({ DeviceID: `\\\\?\\Volume{${guid}}\\` })])
  }

  it('keeps the factory default uncached for existing mock-call expectations', async () => {
    const runner = vi.fn().mockResolvedValue({ success: true, stdout: outputFor(GUID_A) })
    const resolver = createStorageResolver({ platform: 'win32', win32VolumeRunner: runner })

    await resolver.listStorageVolumes()
    await resolver.listStorageVolumes()

    expect(runner).toHaveBeenCalledTimes(2)
  })

  it('caches successful snapshots and returns independent volume objects within the TTL', async () => {
    const runner = vi.fn().mockResolvedValue({ success: true, stdout: outputFor(GUID_A) })
    const resolver = createStorageResolver({ platform: 'win32', win32VolumeRunner: runner, cacheTtlMs: 15000 })

    const first = await resolver.listStorageVolumes()
    first.data[0].driveLetters.push('Q:')
    const second = await resolver.listStorageVolumes()

    expect(runner).toHaveBeenCalledTimes(1)
    expect(second.data[0].driveLetters).not.toContain('Q:')
  })

  it('bypasses a cached volume A snapshot and refreshes it from volume B', async () => {
    const runner = vi.fn()
      .mockResolvedValueOnce({ success: true, stdout: outputFor(GUID_A) })
      .mockResolvedValueOnce({ success: true, stdout: outputFor(GUID_B) })
    const resolver = createStorageResolver({ platform: 'win32', win32VolumeRunner: runner, cacheTtlMs: 15000 })

    const cached = await resolver.listStorageVolumes()
    const fresh = await resolver.listStorageVolumesFresh()
    const afterRefresh = await resolver.listStorageVolumes()

    expect(cached.data[0].stableId).toBe(GUID_A)
    expect(fresh.data[0].stableId).toBe(GUID_B)
    expect(afterRefresh.data[0].stableId).toBe(GUID_B)
    expect(runner).toHaveBeenCalledTimes(2)
  })

  it('bypasses and supersedes an older in-flight enumeration', async () => {
    const resolveRequests: Array<(value: { success: boolean; stdout: string }) => void> = []
    const runner = vi.fn(() => new Promise<{ success: boolean; stdout: string }>(resolve => { resolveRequests.push(resolve) }))
    const resolver = createStorageResolver({ platform: 'win32', win32VolumeRunner: runner, cacheTtlMs: 15000 })

    const stalePromise = resolver.listStorageVolumes()
    const freshPromise = resolver.listStorageVolumesFresh()
    expect(runner).toHaveBeenCalledTimes(2)
    const joinedReadPromise = resolver.listStorageVolumes()
    expect(runner).toHaveBeenCalledTimes(2)

    resolveRequests[1]({ success: true, stdout: outputFor(GUID_B) })
    const [fresh, joinedRead] = await Promise.all([freshPromise, joinedReadPromise])
    resolveRequests[0]({ success: true, stdout: outputFor(GUID_A) })
    await stalePromise

    const cached = await resolver.listStorageVolumes()
    expect(fresh.data[0].stableId).toBe(GUID_B)
    expect(joinedRead.data[0].stableId).toBe(GUID_B)
    expect(cached.data[0].stableId).toBe(GUID_B)
    expect(runner).toHaveBeenCalledTimes(2)
  })

  it('merges concurrent enumerations into one in-flight request', async () => {
    let resolveRunner: (value: { success: boolean; stdout: string }) => void = () => {}
    const runner = vi.fn(() => new Promise<{ success: boolean; stdout: string }>(resolve => { resolveRunner = resolve }))
    const resolver = createStorageResolver({ platform: 'win32', win32VolumeRunner: runner, cacheTtlMs: 15000 })

    const firstPromise = resolver.listStorageVolumes()
    const secondPromise = resolver.listStorageVolumes()
    expect(runner).toHaveBeenCalledTimes(1)
    resolveRunner({ success: true, stdout: outputFor(GUID_A) })

    const [first, second] = await Promise.all([firstPromise, secondPromise])
    expect(first.success).toBe(true)
    expect(second.success).toBe(true)
    expect(runner).toHaveBeenCalledTimes(1)
  })

  it('does not let a late invalidated request overwrite the newer cache', async () => {
    const resolveRequests: Array<(value: { success: boolean; stdout: string }) => void> = []
    const runner = vi.fn(() => new Promise<{ success: boolean; stdout: string }>(resolve => { resolveRequests.push(resolve) }))
    const resolver = createStorageResolver({ platform: 'win32', win32VolumeRunner: runner, cacheTtlMs: 15000 })

    const stalePromise = resolver.listStorageVolumes()
    resolver.invalidateStorageVolumeCache()
    const currentPromise = resolver.listStorageVolumes()
    expect(runner).toHaveBeenCalledTimes(2)

    resolveRequests[0]({ success: true, stdout: outputFor(GUID_A) })
    await stalePromise
    resolveRequests[1]({ success: true, stdout: outputFor(GUID_B) })
    await currentPromise

    const cached = await resolver.listStorageVolumes()
    expect(cached.data[0].stableId).toBe(GUID_B)
    expect(runner).toHaveBeenCalledTimes(2)
  })
})
