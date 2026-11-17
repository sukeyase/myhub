<template>
  <div class="pet-view">
    <!-- Round 5B-Fix 10 Lite：角色在小窗口中水平居中、靠近底部（几何来自 shared/pet-layout.json） -->
    <AnimatedPetSprite
      ref="petImageRef"
      id="pet-image"
      class="pet-image"
      :style="spriteBoxStyle"
      src="./imgs/pets/tianai-xing/spritesheet.webp"
      fallback-src="./pet-placeholder.svg"
      alt="天爱星桌宠"
    />

    <!-- 交互区域（与角色区域几何一致，拖动窗口 + 缩放仍保留；不覆盖整个透明窗口） -->
    <div
      ref="interactionAreaRef"
      id="interaction-area"
      class="interaction-area"
      :style="spriteBoxStyle"
      @pointerdown="interaction.handlePointerDown"
      @pointermove="handlePointerMove"
      @pointerup="handlePointerUp"
      @pointercancel="handlePointerCancel"
      @lostpointercapture="handlePointerCancel"
      @pointerleave="handlePointerLeave"
      @wheel="handleWheel"
    ></div>

    <!-- Round 5B-Fix 9 Lite：活动功能（调试 / 输入 / 对话框 / 菜单）仅显示版本隐藏。
         收益、商店、背包、好感度、规则、状态衰减、资源统计与互动行为推迟到桌面端最后阶段。 -->
    <template v-if="PET_ACTIVITY_ENABLED">
      <div ref="debugOverlayRef" id="debug-overlay" class="debug-overlay" :style="spriteBoxStyle"></div>

      <button
        id="debug-toggle"
        class="debug-toggle-button"
        :class="{ active: debugMode }"
        title="调试模式 (D)"
        @click="toggleDebugMode"
      >
        D
      </button>

      <PetInput @send="handleSendMessage" @menu-click="menu.toggleMenu" />

      <PetDialog :is-visible="dialog.isVisible.value" :text="dialog.text.value" @close="dialog.hideDialog" />

      <PetMenu
        :is-visible="menu.isVisible.value"
        :affection-level="petData.affectionSystem.level.value"
        :affection-exp="petData.affectionSystem.exp.value"
        :affection-exp-required="petData.affectionSystem.expRequired.value"
        :affection-exp-progress="petData.affectionSystem.expProgress.value"
        :affection-total-exp="petData.affectionSystem.getTotalExp()"
        :appetite="petData.appetite.value"
        :sleepiness="petData.sleepiness.value"
        :libido="petData.libido.value"
        :debug-mode="debugMode"
        :debug-info="debugInfo"
        :coins="petData.coins.value"
        :inventory-items="inventory.inventoryItems.value"
        :last-earnings-time="petData.lastEarningsTime.value"
        @buy="handleBuyItem"
        @use="handleUseItem"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { usePetData } from '../../composables/pet/usePetData'
import { usePetInteraction } from '../../composables/pet/usePetInteraction'
import { usePetDialog } from '../../composables/pet/usePetDialog'
import { usePetMenu } from '../../composables/pet/usePetMenu'
import { usePetDebug } from '../../composables/pet/usePetDebug'
import { usePetZoom } from '../../composables/pet/usePetZoom'
import { usePetShop } from '../../composables/pet/usePetShop'
import { usePetInventory } from '../../composables/pet/usePetInventory'
import { usePetResourceEarnings } from '../../composables/pet/usePetResourceEarnings'
import { regionConfig } from '../../composables/pet/usePetRegions'
import { PET_ACTIVITY_ENABLED } from '../../config/petActivity'
import petLayout from '../../../shared/pet-layout.json'
import PetDialog from './PetDialog.vue'
import PetMenu from './PetMenu.vue'
import PetInput from './PetInput.vue'
import AnimatedPetSprite from './AnimatedPetSprite.vue'

// Round 5B-Fix 10 Lite：角色与交互区域几何（唯一事实来源 shared/pet-layout.json）
const spriteBoxStyle = {
  left: `${petLayout.safeMargin}px`,
  bottom: `${petLayout.safeMargin}px`,
  width: `${petLayout.spriteWidth}px`,
  height: `${petLayout.spriteHeight}px`,
}

// Refs
type AnimatedPetSpriteHandle = {
  playIdle: () => void
  playWave: () => void
  playJump: () => void
  playFailure: () => void
  playWaiting: () => void
  playWorking: () => void
  playReview: () => void
  playMovement: (direction: 'left' | 'right') => void
  lookAt: (clientX: number, clientY: number, bounds: DOMRect) => void
  stopLook: () => void
  dispose: () => void
  $el: HTMLElement
}

const petImageRef = ref<AnimatedPetSpriteHandle | null>(null)
const interactionAreaRef = ref<HTMLElement | null>(null)
const debugOverlayRef = ref<HTMLElement | null>(null)

const petElementRef = {
  get value() {
    return petImageRef.value?.$el ?? null
  }
}

// Composables（活动开关关闭时，仅保留显示/拖动/缩放所需能力）
const petData = usePetData()
const dialog = usePetDialog()
const menu = usePetMenu()

const interaction = usePetInteraction(petElementRef, regionConfig)

const { debugMode, debugInfo, toggleDebugMode, showClickMarker, updateDebugInfo } = usePetDebug(
  debugOverlayRef,
  petElementRef,
  regionConfig
)

const { handleWheel } = usePetZoom()

// 商店和仓库（使用 petData.coins 作为金币源）—— 仅显示版本保留源码，UI 入口隐藏
const shop = usePetShop(petData.coins)
const inventory = usePetInventory()

// Round 5B-Fix 9 Lite：资源收益系统 —— 活动关闭时不实例化（不加载资源统计、
// 不启动收益定时器、不产生收益、不调用 savePetData）
if (PET_ACTIVITY_ENABLED) {
  usePetResourceEarnings(petData.coins, petData.lastEarningsTime, petData.savePetData)
}

function handlePointerMove(e: PointerEvent) {
  const movement = interaction.handlePointerMove(e)
  if (movement === 'left' || movement === 'right') {
    petImageRef.value?.playMovement(movement)
  } else if (movement === 'idle') {
    petImageRef.value?.playIdle()
  } else if (movement === 'hover') {
    const bounds = interactionAreaRef.value?.getBoundingClientRect()
    if (
      bounds &&
      e.clientX >= bounds.left && e.clientX <= bounds.right &&
      e.clientY >= bounds.top && e.clientY <= bounds.bottom
    ) {
      petImageRef.value?.lookAt(e.clientX, e.clientY, bounds)
    } else {
      petImageRef.value?.stopLook()
    }
  }
}

function handlePointerUp(e: PointerEvent) {
  const release = interaction.handlePointerUp(e)
  if (!release) return
  if (release.type === 'drag') {
    petImageRef.value?.playIdle()
    return
  }

  petImageRef.value?.playWave()
  if (!PET_ACTIVITY_ENABLED) return

  const { clickData } = release
  if (clickData) {
    // 显示点击标记
    showClickMarker(e.clientX, e.clientY, clickData.region.name)

    // 调试模式：显示点击信息
    if (debugMode.value) {
      updateDebugInfo('点击检测', clickData)
    }

    // 增加好感度
    petData.increaseAffection(1)

    // 显示对话框
    if (dialog.isVisible.value) {
      dialog.hideDialog()
      setTimeout(() => {
        dialog.showDialog(clickData.region)
      }, 200)
    } else {
      dialog.showDialog(clickData.region)
    }
  } else {
    // 点击位置不在任何区域内（但确实是点击，不是拖动）
    showClickMarker(e.clientX, e.clientY, '无区域')

    if (debugMode.value) {
      if (petImageRef.value) {
        const imageRect = petImageRef.value.$el.getBoundingClientRect()
        updateDebugInfo('点击位置不在任何区域内', {
          region: { name: '无', x: [0, 0], y: [0, 0], color: '#000000', dialogs: [] },
          relativeX: (e.clientX - imageRect.left) / imageRect.width,
          relativeY: (e.clientY - imageRect.top) / imageRect.height,
          pixelX: e.clientX - imageRect.left,
          pixelY: e.clientY - imageRect.top
        })
      }
    }

    // 增加好感度
    petData.increaseAffection(1)

    // 显示默认对话框
    if (dialog.isVisible.value) {
      dialog.hideDialog()
      setTimeout(() => {
        dialog.showDialog(null)
      }, 200)
    } else {
      dialog.showDialog(null)
    }
  }
}

function handlePointerCancel(e: PointerEvent) {
  if (interaction.cancelPointer(e)) petImageRef.value?.playIdle()
}

function handlePointerLeave() {
  petImageRef.value?.stopLook()
}

function handleWindowInterruption() {
  if (interaction.cancelGesture()) {
    petImageRef.value?.playIdle()
  } else {
    petImageRef.value?.stopLook()
  }
}

function handleVisibilityChange() {
  if (document.hidden) handleWindowInterruption()
}

// 处理发送消息
function handleSendMessage(message: string) {
  if (!PET_ACTIVITY_ENABLED) return
  petImageRef.value?.playWaiting()
  dialog.showMessage(message)
  petData.increaseAffection(1)
}

// 处理购买物品
async function handleBuyItem(item: any) {
  if (!PET_ACTIVITY_ENABLED) return
  const result = shop.buyItem(item)
  if (result.success) {
    petImageRef.value?.playJump()
    // 添加到仓库（传递完整的物品信息）
    inventory.addItem(item, 1)
    // 保存金币变化
    await petData.savePetData()
    // 显示提示
    dialog.showMessage(result.message || `成功购买 ${item.name}`)
  } else {
    petImageRef.value?.playFailure()
    dialog.showMessage(result.message || '购买失败')
  }
}

// 处理使用物品
function handleUseItem(item: any) {
  if (!PET_ACTIVITY_ENABLED) return
  const result = inventory.useItem(item)
  if (result.success && result.effect) {
    petImageRef.value?.playJump()
    // 应用效果
    if (result.effect.affection) {
      // 使用经验值系统增加好感度
      petData.affectionSystem.addExp(result.effect.affection)
      petData.savePetData()
    }
    if (result.effect.appetite) {
      petData.updateAttribute('appetite', petData.appetite.value + result.effect.appetite)
    }
    if (result.effect.sleepiness) {
      petData.updateAttribute('sleepiness', petData.sleepiness.value + result.effect.sleepiness)
    }
    if (result.effect.libido) {
      petData.updateAttribute('libido', petData.libido.value + result.effect.libido)
    }
    // 显示提示
    dialog.showMessage(result.message || `使用了 ${item.name}`)
  } else {
    petImageRef.value?.playFailure()
    dialog.showMessage(result.message || '使用失败')
  }
}

// 快捷键支持（D键切换调试模式）
function handleKeyDown(e: KeyboardEvent) {
  // 如果焦点在输入框，不触发快捷键
  const activeElement = document.activeElement
  if (activeElement && activeElement.tagName === 'INPUT') return

  if (e.key === 'd' || e.key === 'D') {
    e.preventDefault()
    toggleDebugMode()
  }
}

// 菜单内容滚动处理
function setupMenuScroll() {
  const menuContent = document.getElementById('menu-content')
  if (menuContent) {
    menuContent.addEventListener(
      'wheel',
      (e) => {
        const isScrollable = menuContent.scrollHeight > menuContent.clientHeight
        if (isScrollable) {
          e.stopPropagation()
        }
      },
      { passive: true }
    )
  }
}

onMounted(async () => {
  window.addEventListener('blur', handleWindowInterruption)
  window.addEventListener('pagehide', handleWindowInterruption)
  document.addEventListener('visibilitychange', handleVisibilityChange)

  // Round 5B-Fix 9 Lite：加载桌宠数据为只读初始化（不保存、不修改 coins/lastEarningsTime）
  await petData.loadPetData()

  if (PET_ACTIVITY_ENABLED) {
    // 初始化菜单（默认隐藏）
    menu.hideMenu()
    // 设置快捷键
    document.addEventListener('keydown', handleKeyDown)
    // 设置菜单滚动
    setupMenuScroll()
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('blur', handleWindowInterruption)
  window.removeEventListener('pagehide', handleWindowInterruption)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  interaction.cancelGesture()
  document.removeEventListener('keydown', handleKeyDown)
  petImageRef.value?.dispose()
})
</script>

<style scoped>
/* Round 5B-Fix 10 Lite：桌宠铺满当前窗口（100%），不再使用旧菜单 800px 布局 */
.pet-view {
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: transparent;
  cursor: default;
  user-select: none;
  position: relative;
  margin: 0;
  padding: 0;
}

/* 几何（left/bottom/width/height）由 shared/pet-layout.json 内联注入，角色水平居中、靠近底部 */
.interaction-area {
  position: absolute;
  z-index: 2;
  pointer-events: auto;
  touch-action: none;
}

.pet-image {
  position: absolute;
  pointer-events: none;
  user-select: none;
  -webkit-user-drag: none;
  z-index: 1;
}

.debug-overlay {
  position: absolute;
  z-index: 3;
  pointer-events: none;
  display: block;
}

.debug-region {
  position: absolute;
  border: 2px solid;
  background: rgba(255, 255, 255, 0.1);
  pointer-events: none;
}

.debug-region-label {
  position: absolute;
  top: 2px;
  left: 2px;
  background: rgba(0, 0, 0, 0.7);
  color: white;
  padding: 2px 6px;
  font-size: 12px;
  border-radius: 3px;
  font-weight: bold;
}

.debug-click-marker {
  position: absolute;
  font-size: 20px;
  line-height: 1;
  transform: translate(-50%, -50%);
  pointer-events: none;
  animation: debugClickFade 2s ease-out forwards;
  z-index: 10;
  user-select: none;
  display: flex;
  align-items: center;
  justify-content: center;
}

.debug-click-marker::before {
  content: '';
  position: absolute;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #ffffff;
  border: 2px solid #ffffff;
  transform: translate(-50%, -50%);
  left: 50%;
  top: 50%;
  animation: debugClickFadeCircle 2s ease-out forwards;
  z-index: -1;
}

@keyframes debugClickFade {
  0% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(1.5);
  }
}

@keyframes debugClickFadeCircle {
  0% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(2);
  }
}

.debug-toggle-button {
  position: absolute;
  top: 10px;
  right: 10px;
  width: 30px;
  height: 30px;
  background: rgba(74, 144, 226, 0.8);
  border: none;
  border-radius: 50%;
  color: white;
  font-size: 14px;
  cursor: pointer;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  -webkit-app-region: no-drag;
}

.debug-toggle-button:hover {
  background: rgba(74, 144, 226, 1);
}

.debug-toggle-button.active {
  background: rgba(255, 0, 0, 0.8);
}
</style>
