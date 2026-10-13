<template>
  <div class="menu-earnings">
    <div class="earnings-header">
      <h3 class="earnings-title">收益</h3>
      <p class="earnings-subtitle">资源收益统计</p>
    </div>
    
    <!-- Round 5B-Fix 8：统计失败独立状态（不覆盖已有计数），显示脱敏文案 + 重试 -->
    <div v-if="countError" class="earnings-error">
      <span class="earnings-error-text">{{ countErrorCopy.message }}</span>
      <button type="button" class="earnings-retry-btn" :disabled="isLoading" @click="retryLoad">
        {{ countErrorCopy.retry }}
      </button>
    </div>

    <!-- 收益内容区域 -->
    <div class="earnings-content">
      <div class="earnings-section">
        <div class="earnings-blocks">
          <EarningsResourceItem
            icon="game"
            label="游戏数量"
            :count="gameCount"
            :is-loading="isLoading"
            :last-earnings-time="props.lastEarningsTime ?? null"
            :current-time="currentTime"
            :hourly-earnings="gameHourlyEarnings"
          />
          
          <EarningsResourceItem
            icon="novel"
            label="小说数量"
            :count="novelCount"
            :is-loading="isLoading"
            :last-earnings-time="props.lastEarningsTime ?? null"
            :current-time="currentTime"
            :hourly-earnings="novelHourlyEarnings"
          />
          
          <EarningsResourceItem
            icon="video"
            label="视频数量"
            :count="videoCount"
            :is-loading="isLoading"
            :last-earnings-time="props.lastEarningsTime ?? null"
            :current-time="currentTime"
            :hourly-earnings="videoHourlyEarnings"
          />
          
          <EarningsResourceItem
            icon="manga"
            label="图片数量"
            :count="imageCount"
            :is-loading="isLoading"
            :last-earnings-time="props.lastEarningsTime ?? null"
            :current-time="currentTime"
            :hourly-earnings="imageHourlyEarnings"
          />
          
          <EarningsResourceItem
            icon="audio"
            label="音频数量"
            :count="audioCount"
            :is-loading="isLoading"
            :last-earnings-time="props.lastEarningsTime ?? null"
            :current-time="currentTime"
            :hourly-earnings="audioHourlyEarnings"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import EarningsResourceItem from './EarningsResourceItem.vue'

const props = defineProps<{
  lastEarningsTime?: string | null
}>()

// 资源数量
const gameCount = ref(0)
const novelCount = ref(0)
const videoCount = ref(0)
const imageCount = ref(0)
const audioCount = ref(0)
const isLoading = ref(false)
// Round 5B-Fix 8：统计失败独立状态（不得把已有计数覆盖成 0）
const countError = ref(false)
const currentTime = ref(Date.now())
let updateTimer: number | null = null

// 四语言文案（桌宠窗口未接入 vue-i18n，使用内联映射；不使用 Emoji）
const COUNT_ERROR_COPY: Record<string, { message: string; retry: string }> = {
  'zh-CN': { message: '资源统计暂不可用', retry: '重试' },
  'zh-TW': { message: '資源統計暫不可用', retry: '重試' },
  en: { message: 'Resource stats unavailable', retry: 'Retry' },
  ja: { message: 'リソース統計は利用できません', retry: '再試行' },
}
function resolveCountErrorCopy(): { message: string; retry: string } {
  const lang = (navigator.language || 'zh-CN').toLowerCase()
  if (lang.startsWith('zh-tw')) return COUNT_ERROR_COPY['zh-TW']
  if (lang.startsWith('zh')) return COUNT_ERROR_COPY['zh-CN']
  if (lang.startsWith('ja')) return COUNT_ERROR_COPY.ja
  return COUNT_ERROR_COPY.en
}
const countErrorCopy = ref(resolveCountErrorCopy())

// 使用 prop 的 lastEarningsTime
// 注意：lastEarningsTime 应该由收益系统管理，这里直接使用 prop 的值

// 总资源数量（用于收益计算系统，不在本组件中显示）
const totalResourceCount = computed(() => gameCount.value + novelCount.value + videoCount.value + imageCount.value + audioCount.value)

// 各资源的每小时收益（目前等于资源数量，后续可扩展计算逻辑）
const gameHourlyEarnings = computed(() => gameCount.value)
const novelHourlyEarnings = computed(() => novelCount.value)
const videoHourlyEarnings = computed(() => videoCount.value)
const imageHourlyEarnings = computed(() => imageCount.value)
const audioHourlyEarnings = computed(() => audioCount.value)

// 加载数据（Round 5B-Fix 7：专用只读聚合接口 getPetResourceCounts，SQLite 真实计数）
// Round 5B-Fix 8：统计失败只标记独立错误状态，不得把已有正确计数覆盖成 0。
async function loadData() {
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
      countError.value = true
    }
  } catch {
    countError.value = true
  } finally {
    isLoading.value = false
  }
}

// Round 5B-Fix 8：重试按钮再次真实调用 getPetResourceCounts
async function retryLoad() {
  await loadData()
}

// 更新当前时间（每秒更新一次，仅更新数值，不输出日志）
function updateCurrentTime() {
  currentTime.value = Date.now()
}

// 组件挂载时加载数据并启动定时器
onMounted(() => {
  loadData()
  // 每秒更新一次时间，用于实时显示剩余时间和进度
  updateTimer = window.setInterval(() => {
    updateCurrentTime()
  }, 1000)
})

// 组件卸载时清理定时器
onUnmounted(() => {
  if (updateTimer !== null) {
    clearInterval(updateTimer)
    updateTimer = null
  }
})
</script>

<style scoped>
.menu-earnings {
  padding: 10px 0;
}

.earnings-header {
  margin-bottom: 20px;
  padding-bottom: 15px;
  border-bottom: 1px solid #e0e0e0;
}

.earnings-title {
  font-size: 18px;
  font-weight: bold;
  color: #333;
  margin: 0 0 5px 0;
}

.earnings-subtitle {
  font-size: 12px;
  color: #999;
  margin: 0;
}

.earnings-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 20px;
  background: #fff7ed;
  border-bottom: 1px solid #fde0c4;
  font-size: 13px;
  color: #b45309;
}

.earnings-error-text {
  flex: 1;
}

.earnings-retry-btn {
  flex-shrink: 0;
  padding: 4px 14px;
  border: 1px solid #d97706;
  border-radius: 6px;
  background: #fff;
  color: #b45309;
  font-size: 13px;
  cursor: pointer;
}

.earnings-retry-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.earnings-content {
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0;
}

.earnings-section {
  display: flex;
  flex-direction: column;
  gap: 0;
}

.earnings-blocks {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
</style>

