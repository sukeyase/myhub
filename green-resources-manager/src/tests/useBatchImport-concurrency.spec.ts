/**
 * ============================================================================
 * useBatchImport 并发锁测试（Issue 2 fix）
 * ============================================================================
 *
 * 验证 importSelected 的真实并发锁：
 * - 两次几乎同时的调用只执行一次 saveData
 * - 第二次调用不插入资源
 * - 锁在所有路径（成功/失败/异常）均释放
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, type Ref } from 'vue'
import { useBatchImport } from '../composables/useBatchImport'

const i18n = {
  scanFailed: 'Scan Failed',
  scanUnavailable: 'Scan unavailable',
  unknownResourceType: 'Unknown resource type',
  noCandidatesFound: 'No candidates found',
  importComplete: 'Import Complete',
  importPartial: 'Import Result',
  importFailed: 'Import Failed',
  successCount: 'Success {count}',
  duplicateCount: 'Duplicate {count}',
  skippedCount: 'Skipped {count}',
  failedCount: 'Failed {count}',
  importError: 'Import error',
  noneSelected: 'None selected',
}

function makeService(itemsRef?: Ref<any[]>) {
  const existingItems = itemsRef || ref<any[]>([])
  const saveData = vi.fn().mockResolvedValue(undefined)
  const notify = { toast: vi.fn() }

  return {
    ...useBatchImport({
      resourceTypeName: 'Game',
      existingItems,
      saveData: saveData as any,
      notify,
      i18n,
    }),
    saveData,
    notify,
    existingItems,
  }
}

describe('useBatchImport concurrency lock', () => {
  let svc: ReturnType<typeof makeService>

  beforeEach(() => {
    svc = makeService()
    // Mock scan to set candidates without Electron
    svc.candidates.value = [
      {
        absolutePath: 'C:\\test\\a.exe',
        relativePath: 'a.exe',
        kind: 'file' as const,
        name: 'a.exe',
        extension: '.exe',
        suggestedResourceType: 'game',
      },
    ]
  })

  it('并发两次调用只执行一次 saveData', async () => {
    // 准备：让 saveData 在第一次调用中暂停
    let resolveSave: () => void = () => {}
    const savePromise = new Promise<void>((r) => { resolveSave = r })
    svc.saveData.mockImplementation(() => savePromise)

    // 第一次调用（不 await，让它进入 saveData 等待）
    const p1 = svc.importSelected(svc.candidates.value, [])
    // 让 p1 进入 importLock
    await new Promise((r) => setTimeout(r, 10))

    // 第二次调用（并发，应被锁阻止）
    const p2 = svc.importSelected(svc.candidates.value, [])

    // 解锁第一次
    resolveSave()
    const [r1, r2] = await Promise.all([p1, p2])

    // 第一次正常完成
    expect(r1?.succeeded).toBe(1)
    // 第二次被锁拒绝，返回 null
    expect(r2).toBeNull()
    // saveData 只被调用一次
    expect(svc.saveData).toHaveBeenCalledTimes(1)
  })

  it('第二次调用不插入额外资源', async () => {
    let resolveSave: () => void = () => {}
    const savePromise = new Promise<void>((r) => { resolveSave = r })
    svc.saveData.mockImplementation(() => savePromise)

    const p1 = svc.importSelected(svc.candidates.value, [])
    await new Promise((r) => setTimeout(r, 10))

    const itemsBeforeP2 = [...svc.existingItems.value]

    const p2 = svc.importSelected(svc.candidates.value, [])
    resolveSave()
    await Promise.all([p1, p2])

    // p2 被锁，不改变数组
    // 第一次调用添加了 1 个资源
    expect(svc.existingItems.value.length).toBe(1)
  })

  it('第一次异常后锁释放，之后可再次导入', async () => {
    // 第一次：saveData 抛异常 → importSelected 返回 summary with failed
    svc.saveData.mockRejectedValue(new Error('fail'))
    const r1 = await svc.importSelected(svc.candidates.value, [])
    // saveData 失败被 executeBatchImport 捕获，返回 failed 摘要
    expect(r1?.failed).toBe(1)

    // 锁应已释放——第二次调用可正常执行
    svc.saveData.mockResolvedValue(undefined)
    const r2 = await svc.importSelected(svc.candidates.value, [])
    // 第二次：数组为空（第一次回滚了），所以成功导入
    expect(r2?.succeeded).toBe(1)
    expect(svc.saveData).toHaveBeenCalledTimes(2)
  })

  it('锁在 success 路径释放', async () => {
    svc.saveData.mockResolvedValue(undefined)

    const r1 = await svc.importSelected(svc.candidates.value, [])
    expect(r1?.succeeded).toBe(1)

    // 第二次应可正常执行
    const r2 = await svc.importSelected(svc.candidates.value, [])
    // 第二次调用中，已存在的路径会被检测为重复
    expect(r2?.duplicate).toBe(1)
    expect(svc.saveData).toHaveBeenCalledTimes(1) // 第一次保存
  })
})

// ============================================================================
// Error sanitization tests (Task 1 — no internal details in toast)
// ============================================================================

describe('Error sanitization', () => {
  it('扫描错误不泄露内部路径到 toast', async () => {
    const notify = { toast: vi.fn() }
    const itemsRef = ref<any[]>([])
    const svc = useBatchImport({
      resourceTypeName: 'Game',
      existingItems: itemsRef,
      saveData: vi.fn().mockResolvedValue(undefined),
      notify,
      i18n: {
        scanFailed: '扫描失败',
        scanUnavailable: '当前环境不支持',
        unknownResourceType: '未知资源类型',
        noCandidatesFound: '没有匹配候选项',
        importComplete: '导入完成',
        importPartial: '导入结果',
        importFailed: '导入失败',
        successCount: '成功{count}个',
        duplicateCount: '重复{count}个',
        skippedCount: '跳过{count}个',
        failedCount: '失败{count}个',
        importError: '导入错误',
        noneSelected: '未选择',
      },
    })

    // Mock scanImportCandidates to return error with internal path
    ;(window as any).electronAPI = {
      scanImportCandidates: vi.fn().mockResolvedValue({
        success: false,
        code: 'SCAN_ERROR',
        message: 'SECRET_INTERNAL_PATH_C:\\Users\\private\\data',
      }),
    }

    await svc.scanCandidates('C:\\test')

    // All toast calls
    const msgs = notify.toast.mock.calls.flat().join(' ')
    // Console would have the internal detail, but toast must not
    expect(msgs).not.toContain('SECRET_INTERNAL_PATH')
    expect(msgs).not.toContain('C:\\Users\\private')
    expect(msgs).toContain('请检查文件夹后重试')
  })

  it('扫描异常不泄露堆栈到 toast', async () => {
    const notify = { toast: vi.fn() }
    const itemsRef = ref<any[]>([])
    const svc = useBatchImport({
      resourceTypeName: 'Game',
      existingItems: itemsRef,
      saveData: vi.fn().mockResolvedValue(undefined),
      notify,
      i18n: {
        scanFailed: '扫描失败',
        scanUnavailable: '当前环境不支持',
        unknownResourceType: '未知资源类型',
        noCandidatesFound: '没有匹配候选项',
        importComplete: '导入完成',
        importPartial: '导入结果',
        importFailed: '导入失败',
        successCount: '成功{count}个',
        duplicateCount: '重复{count}个',
        skippedCount: '跳过{count}个',
        failedCount: '失败{count}个',
        importError: '导入错误',
        noneSelected: '未选择',
      },
    })

    // Mock scanImportCandidates to throw with internal stack
    ;(window as any).electronAPI = {
      scanImportCandidates: vi.fn().mockRejectedValue(
        new Error('ENOENT: no such file, scandir D:\\SECRET_PATH'),
      ),
    }

    await svc.scanCandidates('D:\\SECRET_PATH')

    const msgs = notify.toast.mock.calls.flat().join(' ')
    expect(msgs).not.toContain('SECRET_PATH')
    expect(msgs).not.toContain('ENOENT')
    expect(msgs).toContain('请稍后重试')
  })

  it('导入异常不泄露内部错误到 toast', async () => {
    // executeBatchImport 将 saveData 异常捕获为 failed summary
    // Toast 显示标准化摘要，不泄露内部路径/数据库错误
    const notify = { toast: vi.fn() }
    const itemsRef = ref<any[]>([])
    const saveData = vi.fn().mockRejectedValue(
      new Error('SQLITE_CORRUPT: database disk image is malformed at C:\\Users\\data\\database.db'),
    )
    const svc = useBatchImport({
      resourceTypeName: 'Game',
      existingItems: itemsRef,
      saveData,
      notify,
      i18n: {
        scanFailed: '扫描失败',
        scanUnavailable: '当前环境不支持',
        unknownResourceType: '未知资源类型',
        noCandidatesFound: '没有匹配候选项',
        importComplete: '导入完成',
        importPartial: '导入结果',
        importFailed: '导入失败',
        successCount: '成功{count}个',
        duplicateCount: '重复{count}个',
        skippedCount: '跳过{count}个',
        failedCount: '失败{count}个',
        importError: '导入错误',
        noneSelected: '未选择',
      },
    })

    svc.candidates.value = [{
      absolutePath: 'C:\\test\\a.exe',
      relativePath: 'a.exe',
      kind: 'file' as const,
      name: 'a.exe',
      extension: '.exe',
      suggestedResourceType: 'game',
    }]

    const result = await svc.importSelected(svc.candidates.value, [])

    // saveData 失败被捕获为 failed summary
    expect(result).not.toBeNull()
    expect(result!.failed).toBe(1)

    // Toast 只显示标准化摘要计数，不泄露内部路径/数据库错误
    const msgs = notify.toast.mock.calls.flat().join(' ')
    expect(msgs).not.toContain('SQLITE_CORRUPT')
    expect(msgs).not.toContain('database.db')
    expect(msgs).not.toContain('C:\\Users\\data')
    // summary reason 内部包含标记（供 localizedReason 脱敏使用）
    expect(result!.items[0].reason).toContain('saveFailed:')
  })
})
