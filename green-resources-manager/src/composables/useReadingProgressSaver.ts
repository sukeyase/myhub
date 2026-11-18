/**
 * 第 20 阶段 Round 3 — 阅读进度保存器（v7 §10 五模式分派）
 *
 * - 节流（同一 resource 的连续保存合并到 flush）
 * - 同资源串行（per-resource promise chain）、不同资源并行
 * - flush：立即持久化全部待保存状态
 * - normal-progress 冲突后刷新状态并最多重试一次
 * - explicit-reset / file-change-recovery / explicit-encoding-change 冲突不自动重试
 * - sourceOpId 稳定且幂等（sessionId + resourceId + 自增序号）
 * - 旧异步结果不得覆盖新状态（generation 序号比较）
 * - 卸载前 flush 能力保留给 Round 4 调用
 */
import { ref, shallowRef, type Ref } from 'vue'
import { textReadingService } from '../services/textReadingService'
import type {
  ReadingMode,
  RecoveryAction,
  NovelReadingState,
  ProgressSaveRequest,
} from '../types/textReading'

interface PendingSave {
  resourceId: string
  sessionId: string
  mode: ReadingMode
  patch: Partial<NovelReadingState>
  expectedOldState: NovelReadingState
  recoveryToken?: string
  recoveryAction?: RecoveryAction
  encodingChangeToken?: string
  resumeAnchorId?: number
  seq: number // 调度序号（旧结果不得覆盖新状态）
  timer?: ReturnType<typeof setTimeout>
  flushing: boolean
  /** v3：保存失败标记（保留供重试；新调度合并时清除） */
  failed?: boolean
  failCode?: string
}

/** 节流窗口（ms） */
const THROTTLE_MS = 800

export function useReadingProgressSaver(deps: { service?: typeof textReadingService } = {}) {
  const service = deps.service || textReadingService

  /** 每资源待保存状态（同资源合并 patch） */
  const pendingByResource = new Map<string, PendingSave>()
  /** 每资源串行链 */
  const chains = new Map<string, Promise<unknown>>()
  /** 同资源并发 flush 共享的完整排空结果。 */
  const activeFlushes = new Map<string, Promise<{ ok: boolean; code?: string }>>()
  /** 全局序号（决定新旧） */
  let globalSeq = 0
  /** 当前已知状态快照（用于 expectedOldState） */
  const knownState = shallowRef<Record<string, NovelReadingState>>({})
  /** 串行状态下最后一次结果 */
  const lastResult = ref<{ ok: boolean; code?: string; resourceId?: string } | null>(null)

  function seq() {
    globalSeq += 1
    return globalSeq
  }

  /** 记录状态快照（如 IPC getNovelReadingState 返回） */
  function setKnownState(resourceId: string, state: NovelReadingState) {
    const next = { ...knownState.value, [resourceId]: state }
    knownState.value = next
  }

  function getKnownState(resourceId: string): NovelReadingState | undefined {
    return knownState.value[resourceId]
  }

  /** 合并 patch 到 pending（同资源同 mode 合并数值字段，取新值） */
  function mergePatch(pending: PendingSave, patch: Partial<NovelReadingState>) {
    for (const key of Object.keys(patch) as Array<keyof NovelReadingState>) {
      const value = (patch as Record<string, unknown>)[key]
      if (typeof value === 'number') {
        ;(pending.patch as Record<string, unknown>)[key] = value
      }
    }
  }

  /** 调度保存（节流 + 同资源串行） */
  function scheduleSave(request: ProgressSaveRequest) {
    const { resourceId, sessionId, mode, patch } = request
    const seqNo = seq()
    const existing = pendingByResource.get(resourceId)

    if (existing && !existing.flushing) {
      // 节流窗口内：合并 patch 并刷新模式/ token（以最新一次为准）
      mergePatch(existing, patch as Partial<NovelReadingState>)
      existing.mode = mode
      existing.sessionId = sessionId
      if (request.recoveryToken !== undefined) existing.recoveryToken = request.recoveryToken
      if (request.recoveryAction !== undefined) existing.recoveryAction = request.recoveryAction
      if (request.encodingChangeToken !== undefined) existing.encodingChangeToken = request.encodingChangeToken
      existing.resumeAnchorId = request.resumeAnchorId
      existing.seq = seqNo
      // v3：新调度 = 重试机会，清除失败标记
      if (existing.failed) {
        existing.failed = false
        existing.failCode = undefined
      }
      if (existing.timer) clearTimeout(existing.timer)
      existing.timer = setTimeout(() => {
        void flushResource(resourceId)
      }, THROTTLE_MS)
      return
    }

    const pending: PendingSave = {
      resourceId,
      sessionId,
      mode,
      patch: { ...patch },
      expectedOldState: getKnownState(resourceId) || emptyState(),
      recoveryToken: request.recoveryToken,
      recoveryAction: request.recoveryAction,
      encodingChangeToken: request.encodingChangeToken,
      resumeAnchorId: request.resumeAnchorId,
      seq: seqNo,
      flushing: false,
    }
    pendingByResource.set(resourceId, pending)
    pending.timer = setTimeout(() => {
      void flushResource(resourceId)
    }, THROTTLE_MS)
  }

  function emptyState(): NovelReadingState {
    return {
      readProgress: 0,
      currentPage: 0,
      currentChapter: 0,
      readTime: 0,
      totalWords: 0,
      totalChars: 0,
      encoding: 'auto',
      textFileFingerprint: null,
    }
  }

  /** 同资源串行执行（不同资源并行） */
  function chainFor(resourceId: string, fn: () => Promise<unknown>): Promise<unknown> {
    const prev = chains.get(resourceId) || Promise.resolve()
    const next = prev.then(fn, fn)
    chains.set(resourceId, next.catch(() => undefined))
    return next
  }

  /**
   * 等待同资源当前在途 chain 完成（不吞错给调用方）。
   * settle 后移除该 chain 条目——否则 flushAll 的「chains 空」退出检查永不满足（死循环）。
   */
  function awaitChain(resourceId: string): Promise<void> {
    const tail = chains.get(resourceId)
    if (!tail) return Promise.resolve()
    return tail.then(
      () => {
        if (chains.get(resourceId) === tail) chains.delete(resourceId)
      },
      () => {
        if (chains.get(resourceId) === tail) chains.delete(resourceId)
      }
    )
  }

  /**
   * 立即持久化某资源全部待保存状态（v3 修复）：
   * - 循环直到该资源既无 pending 也无在途保存（等待在途与期间追加的新调度）
   * - 返回本次 flush 的结构化结果 `{ ok, code? }`（不复用历史 lastResult）
   * - 同资源并发 flush 共享完整排空结果，并返回最后保留操作的结果
   * - 保存失败：pending 保留并标记 failed；显式新调度可发起后续重试
   * - 已标记 failed 的 pending 不自动重试，空 flush 不读取历史结果
   */
  function flushResource(resourceId: string): Promise<{ ok: boolean; code?: string }> {
    const active = activeFlushes.get(resourceId)
    if (active) {
      return active.then((result) => {
        const pending = pendingByResource.get(resourceId)
        if (pending && !pending.failed) return flushResource(resourceId)
        if (pending?.failed) return { ok: false, code: pending.failCode || 'SAVE_FAILED' }
        return result
      })
    }

    let flight!: Promise<{ ok: boolean; code?: string }>
    flight = drainResource(resourceId)
      .catch(() => {
        const failure = { ok: false, code: 'SAVE_FAILED' }
        const pending = pendingByResource.get(resourceId)
        if (pending) {
          pending.failed = true
          pending.failCode = failure.code
        }
        lastResult.value = { ...failure, resourceId }
        return failure
      })
      .finally(() => {
        if (activeFlushes.get(resourceId) === flight) activeFlushes.delete(resourceId)
      })
    activeFlushes.set(resourceId, flight)
    return flight
  }

  async function drainResource(resourceId: string): Promise<{ ok: boolean; code?: string }> {
    let outcome: { ok: boolean; code?: string } = { ok: true }
    for (;;) {
      const pending = pendingByResource.get(resourceId)
      if (!pending) {
        // 无待保存：等待在途 chain 结束后再确认（期间可能产生新调度）
        await awaitChain(resourceId)
        if (!pendingByResource.has(resourceId)) return outcome
        continue
      }
      if (pending.failed) {
        // 已失败的 pending：保留（供重试），不再重试；等待在途 chain 后返回失败
        await awaitChain(resourceId)
        const current = pendingByResource.get(resourceId)
        if (!current) return outcome
        if (current !== pending || !current.failed) continue
        return { ok: false, code: current.failCode || 'SAVE_FAILED' }
      }
      if (pending.flushing) {
        // 在途保存：等待其完成（其 finally 会清 pending 或保留新调度）
        await awaitChain(resourceId)
        continue
      }
      pending.flushing = true
      if (pending.timer) clearTimeout(pending.timer)

      try {
        await chainFor(resourceId, async () => {
          // chain 串行执行天然保证顺序，并发 saveNow 的每个调度都必须完成自己的保存。
          // 仅当 pending 已被外部清理（如 close 后放弃）时跳过。
          if (!pendingByResource.get(resourceId)) return
          try {
            const result = await service.updateNovelReadingState({
              resourceId,
              sessionId: pending.sessionId,
              mode: pending.mode,
              patch: pending.patch,
              expectedOldState: pending.expectedOldState,
              sourceOpId: `progress-${pending.sessionId}-${resourceId}-${pending.seq}`,
              reset: pending.mode === 'explicit-reset' ? true : undefined,
              recoveryToken: pending.recoveryToken,
              recoveryAction: pending.recoveryAction,
              encodingChangeToken: pending.encodingChangeToken,
              ...(pending.resumeAnchorId !== undefined ? { resumeAnchorId: pending.resumeAnchorId } : {}),
            })
            if (!result.ok) {
              lastResult.value = { ok: false, code: result.code, resourceId }
              // normal-progress 冲突：刷新状态并最多重试一次
              if (pending.mode === 'normal-progress' && result.code === 'READING_STATE_CONFLICT') {
                const fresh = await service.getNovelReadingState(resourceId)
                if (fresh.ok && fresh.state) {
                  setKnownState(resourceId, fresh.state)
                  const retry = await service.updateNovelReadingState({
                    resourceId,
                    sessionId: pending.sessionId,
                    mode: 'normal-progress',
                    patch: pending.patch,
                    expectedOldState: fresh.state,
                    sourceOpId: `progress-${pending.sessionId}-${resourceId}-${pending.seq}-retry`,
                    ...(pending.resumeAnchorId !== undefined ? { resumeAnchorId: pending.resumeAnchorId } : {}),
                  })
                  if (retry.ok && retry.state) {
                    setKnownState(resourceId, retry.state)
                    lastResult.value = { ok: true, resourceId }
                    outcome = { ok: true }
                    return
                  }
                  lastResult.value = { ok: false, code: retry.code, resourceId }
                }
              } else if (result.ok === false && result.state) {
                setKnownState(resourceId, result.state)
              }
              outcome = { ok: false, code: result.code || 'SAVE_FAILED' }
              // v4：仅当 pending 仍是 map 当前项时标记失败（保留供重试）。
              // 被新调度替换的旧 pending：不标记——替换者会再次尝试保存，
              // 最终结果由最后保留在 map 的 pending 决定（P1 失败 + P2 成功 = 重试成功）。
              if (pendingByResource.get(resourceId) === pending) {
                pending.failed = true
                pending.failCode = result.code || 'SAVE_FAILED'
              }
            } else {
              lastResult.value = { ok: true, resourceId }
              if (result.state) setKnownState(resourceId, result.state)
              outcome = { ok: true }
            }
          } catch {
            const failure = { ok: false, code: 'SAVE_FAILED' }
            lastResult.value = { ...failure, resourceId }
            outcome = failure
            if (pendingByResource.get(resourceId) === pending) {
              pending.failed = true
              pending.failCode = failure.code
            }
          }
        })
      } finally {
        // 成功 → 清除；失败 → 保留（failed 标记，供重试或 close 显式放弃）
        if (pendingByResource.get(resourceId) === pending && !pending.failed) {
          pendingByResource.delete(resourceId)
        }
        pending.flushing = false
      }
    }
  }

  /** flush 全部（卸载前调用）：等待全部资源的在途保存与追加新保存；返回本次 flush 结构化结果 */
  async function flushAll(): Promise<{ ok: boolean; code?: string }> {
    let outcome: { ok: boolean; code?: string } = { ok: true }
    for (;;) {
      // 已失败的 pending（保留供重试）：报告失败，不重试（避免死循环）
      const failed = [...pendingByResource.values()].find((p) => p.failed)
      if (failed) {
        outcome = { ok: false, code: failed.failCode || 'SAVE_FAILED' }
        const inFlight = [...activeFlushes.values(), ...chains.values()]
        if (inFlight.length === 0) return outcome
        await Promise.all(inFlight.map((task) => task.then(() => undefined, () => undefined)))
        continue
      }
      const resources = [...pendingByResource.keys()]
      if (resources.length === 0) {
        const inFlight = [...activeFlushes.values(), ...chains.values()]
        if (inFlight.length === 0) return outcome
        await Promise.all(inFlight.map((task) => task.then(() => undefined, () => undefined)))
        continue
      }
      const results = await Promise.all(
        resources.map((rid) =>
          flushResource(rid).then(
            (result) => result,
            () => ({ ok: false, code: 'SAVE_FAILED' })
          )
        )
      )
      for (const r of results) {
        if (!r.ok && outcome.ok) outcome = r
      }
    }
  }

  /** A new explicit close attempt may retry a retained failure once, with the
   * same idempotency key. Background flushes never clear this failure marker. */
  function retryFailed(resourceId: string): void {
    const pending = pendingByResource.get(resourceId)
    if (pending?.failed && !pending.flushing) {
      pending.failed = false
      pending.failCode = undefined
    }
  }

  /** v3：显式放弃某资源已失败的 pending（close 路径：资源关闭后失败进度无法再保存） */
  function discardFailed(resourceId: string): void {
    const pending = pendingByResource.get(resourceId)
    if (pending && pending.failed) {
      if (pending.timer) clearTimeout(pending.timer)
      pendingByResource.delete(resourceId)
    }
  }

  /** 立即保存（v3：可 await，返回本次保存的结构化结果） */
  async function saveNow(request: ProgressSaveRequest): Promise<{ ok: boolean; code?: string }> {
    scheduleSave(request)
    return flushResource(request.resourceId)
  }

  return {
    scheduleSave,
    saveNow,
    flushAll,
    flushResource,
    discardFailed,
    retryFailed,
    setKnownState,
    getKnownState,
    knownState,
    lastResult,
  }
}
