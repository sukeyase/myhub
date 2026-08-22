/**
 * Round 22C1 定向测试：游戏运行状态单一所有权。
 *
 * 目标：以 src/stores/game-running.ts 的 Pinia store 为全应用唯一运行注册表，
 * 验证 App.vue 不再创建第二份 runningGames Map / 重复链，并验证 store 作为
 * 唯一所有者的契约（重复登记、重复移除、窗口标题去重、会话时长、晚到异步
 * 会话判别、游戏/软件共享、保存失败、GenericResourceView/MediaCard 消费契约）。
 *
 * 隔离：纯内存 store 单元测试 + App.vue 源码守卫；不挂载真实
 * GenericResourceView/MediaCard、不访问真实 SaveData、不触发 Electron IPC。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { useGameRunningStore } from '../stores/game-running'

describe('Round 22C1 游戏运行状态单一所有权（store 唯一所有者）', () => {
  let nowValue = 1_000_000_000_000

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  function mockNow() {
    vi.spyOn(Date, 'now').mockImplementation(() => nowValue)
  }

  afterEach(() => {
    vi.restoreAllMocks()
    nowValue = 1_000_000_000_000
  })

  it('全应用运行状态唯一来源为 useGameRunningStore（Pinia 单例）', () => {
    const s1 = useGameRunningStore()
    const s2 = useGameRunningStore()
    expect(s1).toBe(s2)
    expect(s1.runningGames).toBe(s2.runningGames)
    // 唯一注册表是 Map，且 getRunningGamesMap 返回同一份 Map（截图不复制新 Map）
    expect(s1.runningGames).toBeInstanceOf(Map)
    expect(s1.getRunningGamesMap()).toBe(s1.runningGames)
  })

  it('同一资源重复登记不会形成重复状态', () => {
    const store = useGameRunningStore()
    store.addRunningGame({ id: 'game-1', pid: 10, windowTitles: [], gameName: 'Game' })
    store.addRunningGame({ id: 'game-1', pid: 11, windowTitles: ['W'], gameName: 'Game' })
    expect(store.runningGames.size).toBe(1)
    expect(store.runningGameIds).toEqual(['game-1'])
  })

  it('会话开始时间与时长计算正确（startTime 稳定不变）', () => {
    const store = useGameRunningStore()
    mockNow()
    store.addRunningGame({ id: 'game-1', pid: 10, windowTitles: [], gameName: 'Game' })
    expect(store.getRunningGame('game-1')?.startTime).toBe(1_000_000_000_000)

    nowValue = 1_000_000_065_000
    expect(store.getSessionDuration('game-1')).toBe(65)
    expect(store.getCurrentPlayTime('game-1', 100)).toBe(165)
    // startTime 作为会话 token 不被时长计算改写
    expect(store.getRunningGame('game-1')?.startTime).toBe(1_000_000_000_000)
  })

  it('移除同一资源两次不会重复计算或保存时长', () => {
    const store = useGameRunningStore()
    mockNow()
    store.addRunningGame({ id: 'game-1', pid: 10, windowTitles: [], gameName: 'Game' })
    nowValue = 1_000_000_030_000
    const first = store.removeRunningGame('game-1')
    expect(first).toBe(30)
    expect(store.isGameRunning('game-1')).toBe(false)
    const second = store.removeRunningGame('game-1')
    expect(second).toBeNull()
    expect(store.runningGames.size).toBe(0)
  })

  it('窗口标题合并去重', () => {
    const store = useGameRunningStore()
    store.addRunningGame({ id: 'game-1', pid: 10, windowTitles: ['A', 'B'], gameName: 'Game' })
    store.updateGameWindowTitles('game-1', ['B', 'C', 'B'])
    expect(store.getRunningGame('game-1')?.windowTitles).toEqual(['A', 'B', 'C'])
  })

  it('旧会话的晚到异步检查结果不能删除同 ID 的新会话（startTime 会话 token）', () => {
    const store = useGameRunningStore()
    mockNow()
    store.addRunningGame({ id: 'game-1', pid: 100, windowTitles: [], gameName: 'Game' })
    const oldStart = store.getRunningGame('game-1')!.startTime

    // 同 ID 重新启动（新会话：pid/startTime 更新）
    nowValue = 1_000_000_060_000
    store.addRunningGame({ id: 'game-1', pid: 200, windowTitles: [], gameName: 'Game' })
    const newStart = store.getRunningGame('game-1')!.startTime
    expect(newStart).toBeGreaterThan(oldStart)
    expect(store.runningGames.size).toBe(1)

    // 旧会话的晚到检查带着旧 token 移除，必须拒绝（不删除新会话）
    expect(store.removeRunningGame('game-1', oldStart)).toBeNull()
    expect(store.isGameRunning('game-1')).toBe(true)
    expect(store.getRunningGame('game-1')?.startTime).toBe(newStart)

    // 只有新会话 token 才能移除
    nowValue = 1_000_000_120_000
    expect(store.removeRunningGame('game-1', newStart)).toBe(60)
    expect(store.isGameRunning('game-1')).toBe(false)
  })

  it('游戏与软件共享同一 store 运行注册表', () => {
    const store = useGameRunningStore()
    store.addRunningGame({ id: 'game-1', pid: 10, windowTitles: [], gameName: 'Game' })
    store.addRunningGame({ id: 'soft-1', pid: 20, windowTitles: [], gameName: 'Software' })
    expect(store.runningGames.size).toBe(2)
    expect(store.isGameRunning('game-1')).toBe(true)
    expect(store.isGameRunning('soft-1')).toBe(true)
    expect(store.runningGameIds).toEqual(['game-1', 'soft-1'])
  })

  it('保存任务失败：队列不卡死、无未处理拒绝、运行状态不变', async () => {
    const store = useGameRunningStore()
    store.addRunningGame({ id: 'game-1', pid: 10, windowTitles: [], gameName: 'Game' })
    let rejectedError: Error | null = null
    let resolved = false

    store.saveQueue.push({
      id: 'task-1',
      execute: () => Promise.reject(new Error('save failed')),
      resolve: () => { resolved = true },
      reject: (error: Error) => { rejectedError = error },
      timestamp: Date.now(),
    })

    await store.processSaveQueue()

    expect(rejectedError?.message).toBe('save failed')
    expect(resolved).toBe(false)
    expect(store.saveQueue.length).toBe(0)
    expect(store.isProcessingQueue).toBe(false)
    expect(store.runningGames.size).toBe(1)
    expect(store.isGameRunning('game-1')).toBe(true)
  })

  it('store 暴露 GenericResourceView/MediaCard 依赖的 Pinia 消费契约', () => {
    const store = useGameRunningStore()
    expect(store.addRunningGame).toBeTypeOf('function')
    expect(store.removeRunningGame).toBeTypeOf('function')
    expect(store.isGameRunning).toBeTypeOf('function')
    expect(store.getRunningGame).toBeTypeOf('function')
    expect(store.getRunningGamesMap).toBeTypeOf('function')
    expect(store.getCurrentPlayTime).toBeTypeOf('function')
    expect(store.getSessionDuration).toBeTypeOf('function')
    expect(store.updateGameWindowTitles).toBeTypeOf('function')
    expect(store.runningGameIds).toBeInstanceOf(Array)
    expect(store.runningGames).toBeInstanceOf(Map)
    expect(store.getRunningGamesMap()).toBe(store.runningGames)
  })
})

describe('Round 22C1 App.vue 不再拥有第二份 runningGames', () => {
  const removedTokens = [
    'runningGames', 'saveQueue', 'isProcessingSaveQueue',
    'statusCheckInterval', 'playtimeUpdateInterval', 'playtimeSaveInterval',
    'addRunningGame', 'removeRunningGame', 'isGameRunning', 'getGameView',
    'updateGamePlayTime', 'saveGamesSafely', 'processSaveQueue',
    'updateRunningGamesWindowTitles', 'checkAllGamesRunningStatus',
    'startPeriodicStatusCheck', 'startPeriodicPlaytimeUpdate',
    'updateRunningGamesPlaytime', 'saveRunningGamesPlaytime',
    'stopPeriodicStatusCheck', 'stopPeriodicPlaytimeUpdate',
  ]

  it('App.vue 源码不再包含第二份 runningGames 容器或重复链标识', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
    for (const token of removedTokens) {
      expect(src).not.toContain(token)
    }
  })
})
