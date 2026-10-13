/**
 * 桌宠资源收益管理 Composable
 * 负责计算资源收益，每隔1小时产生金币。
 *
 * Round 5B-Fix 7：资源数量来自桌宠最小 preload 的专用只读聚合接口
 * getPetResourceCounts（主进程 SQLite 资源表真实计数），不再依赖 SaveManager
 * （pet 窗口最小 preload 不暴露 readJsonFile，SaveManager 会降级到 localStorage
 * 导致数量错误地显示为 0）。
 *
 * Round 5B-Fix 9 Lite：活动总开关 PET_ACTIVITY_ENABLED=false 时本 composable 为
 * 纯 no-op —— 不加载资源统计、不启动收益定时器、不产生收益、不修改 coins /
 * lastEarningsTime、不调用 savePetData。即使被误调用也绝不注册定时器。
 */

import { ref, computed, onMounted, onUnmounted } from 'vue'
import { PET_ACTIVITY_ENABLED } from '../../config/petActivity'

const EARNINGS_INTERVAL_MS = 60 * 60 * 1000 // 1小时（毫秒）

export function usePetResourceEarnings(
  coins: { value: number },
  lastEarningsTime: { value: string | null },
  savePetData: () => Promise<void>
) {
  const gameCount = ref(0)
  const novelCount = ref(0)
  const videoCount = ref(0)
  const imageCount = ref(0)
  const audioCount = ref(0)
  const isLoading = ref(false)
  // Round 5B-Fix 8：独立错误状态 —— 加载失败不得把已有正确计数覆盖成 0；
  // 菜单据此显示“资源统计暂不可用”+ 重试。
  const countError = ref(false)
  let earningsTimer: number | null = null

  // 总资源数量（游戏 + 小说 + 视频 + 图片 + 音频）
  const totalResourceCount = computed(() => gameCount.value + novelCount.value + videoCount.value + imageCount.value + audioCount.value)

  // 每小时收益（等于资源数量）
  const hourlyEarnings = computed(() => totalResourceCount.value)

  // 加载资源数量（专用只读聚合接口，主进程 SQLite 真实计数）
  async function loadResourceCount() {
    if (!PET_ACTIVITY_ENABLED) return // Round 5B-Fix 9 Lite：仅显示版本不查询资源统计数据库
    if (!window.electronAPI || !window.electronAPI.getPetResourceCounts) {
      countError.value = true
      return
    }
    isLoading.value = true
    try {
      const result = await window.electronAPI.getPetResourceCounts()
      if (result && result.ok && result.data) {
        gameCount.value = result.data.games ?? 0
        novelCount.value = result.data.novels ?? 0
        videoCount.value = result.data.videos ?? 0
        imageCount.value = result.data.images ?? 0
        audioCount.value = result.data.audios ?? 0
        countError.value = false
      } else {
        // 统计失败：不得覆盖已有计数为 0，只标记错误状态
        countError.value = true
      }
    } catch {
      countError.value = true
    } finally {
      isLoading.value = false
    }
  }

  // Round 5B-Fix 8：重试入口（再次真实调用 getPetResourceCounts）
  function retry() {
    if (!PET_ACTIVITY_ENABLED) return
    return loadResourceCount()
  }

  // 计算应该产生的收益
  function calculateEarnings(): number {
    if (!lastEarningsTime.value) {
      // 如果没有上次收益时间，返回0（首次运行时不会立即产生收益）
      return 0
    }

    const now = Date.now()
    const lastTime = new Date(lastEarningsTime.value).getTime()
    const timeDiff = now - lastTime

    if (timeDiff >= EARNINGS_INTERVAL_MS) {
      // 计算应该产生的收益周期数（向下取整）
      const cycles = Math.floor(timeDiff / EARNINGS_INTERVAL_MS)
      return cycles * totalResourceCount.value
    }

    return 0
  }

  // 产生收益
  async function generateEarnings() {
    if (!PET_ACTIVITY_ENABLED) return // Round 5B-Fix 9 Lite：绝不产生收益 / 修改 coins / lastEarningsTime / savePetData
    await loadResourceCount() // 确保资源数量是最新的

    if (!lastEarningsTime.value) {
      // 首次运行，设置当前时间为初始时间，不产生收益
      lastEarningsTime.value = new Date().toISOString()
      await savePetData()
      return
    }

    const earnings = calculateEarnings()
    if (earnings > 0) {
      const cycles = Math.floor((Date.now() - new Date(lastEarningsTime.value).getTime()) / EARNINGS_INTERVAL_MS)
      coins.value += earnings
      lastEarningsTime.value = new Date().toISOString()
      await savePetData()
    }
  }

  // 启动定时检查收益
  function startEarningsTimer() {
    if (!PET_ACTIVITY_ENABLED) return // Round 5B-Fix 9 Lite：仅显示版本不得注册活动定时器
    // 先立即检查一次
    generateEarnings()

    // 然后每隔1小时检查一次
    earningsTimer = window.setInterval(() => {
      generateEarnings()
    }, EARNINGS_INTERVAL_MS)
  }

  // 停止定时检查
  function stopEarningsTimer() {
    if (earningsTimer !== null) {
      clearInterval(earningsTimer)
      earningsTimer = null
    }
  }

  // 组件挂载时启动（延迟一点，确保数据已加载）
  onMounted(() => {
    if (!PET_ACTIVITY_ENABLED) return // Round 5B-Fix 9 Lite：不注册任何定时器
    // 延迟启动，确保 petData 已经加载完成
    setTimeout(() => {
      loadResourceCount()
      startEarningsTimer()
    }, 100)
  })

  // 组件卸载时清理
  onUnmounted(() => {
    stopEarningsTimer()
  })

  return {
    gameCount,
    totalResourceCount,
    hourlyEarnings,
    isLoading,
    countError,
    loadResourceCount,
    retry,
    generateEarnings,
    startEarningsTimer,
    stopEarningsTimer
  }
}
