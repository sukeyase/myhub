<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import AppButton from '../common/AppButton.vue'
import AppSelect from '../common/AppSelect.vue'
import AppIconButton from '../common/AppIconButton.vue'
import AppSegmentedControl from '../common/AppSegmentedControl.vue'
import type { UnifiedCoverStudioRequest } from '../../composables/useUnifiedCoverStudio'
import type { CoverStudioFocal, CoverStudioOverride, CoverStudioSource } from '../../types/coverStudio'
import { isDisguiseModeEnabled } from '../../utils/disguiseMode'
import { captureCoverFrame, COVER_FRAME_PERCENTAGES, loadCoverVideo } from './coverStudioFrames'

const props = defineProps<{ request: UnifiedCoverStudioRequest }>()
const emit = defineEmits<{ close: [] }>()
const { targetKind, targetType, targetId } = props.request.target
const target = { targetKind, targetType, targetId }
const api = window.electronAPI
const dialog = ref<HTMLDialogElement>()
const canvas = ref<HTMLElement>()
const sources = shallowRef<CoverStudioSource[]>([])
const override = shallowRef<CoverStudioOverride | null>(null)
const selectedMember = shallowRef<CoverStudioSource | null>(null)
const selectedBlob = shallowRef<Blob | null>(null)
const selectedUrl = ref('')
const previewInvalid = ref(false)
const focal = ref<CoverStudioFocal>({ focalX: 50, focalY: 18 })
const tab = ref<'video' | 'content' | 'local'>('local')
const busy = ref(false)
const initializing = ref(true)
const confirmReset = ref(false)
const error = ref('')
const videoError = ref('')
const loadingFrames = ref(false)
const duration = ref(0)
const seekTime = ref(0)
const videoIndex = ref(0)
const frames = shallowRef<{ percent: number; time: number; blob: Blob; url: string }[]>([])
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/bmp', 'image/x-ms-bmp'])
const videos = computed(() => sources.value.filter(source => source.kind === 'video'))
const videoOptions = computed(() => videos.value.map((source, index) => ({ value: index, label: source.name })))
const stills = computed(() => sources.value.filter(source => source.kind !== 'video'))
const showContent = computed(() => target.targetKind !== 'resource' || /album/i.test(target.targetType) || stills.value.length > 0)
const sourceOptions = computed(() => {
  const options: { value: typeof tab.value; label: string }[] = []
  if (videos.value.length) options.push({ value: 'video', label: '视频抽帧' })
  if (showContent.value) options.push({ value: 'content', label: '内容选图' })
  options.push({ value: 'local', label: '本地 / 贴图' })
  return options
})
const preview = computed(() => selectedUrl.value || selectedMember.value?.src ||
  override.value?.coverUrl || props.request.defaultSrc || '')
const position = computed(() => `${focal.value.focalX}% ${focal.value.focalY}%`)
const canSave = computed(() => !initializing.value && !busy.value && !previewInvalid.value && !!(selectedBlob.value || selectedMember.value || preview.value))
const previews = targetKind === 'creator_avatar'
  ? [{ label: '创作者头像', shape: 'round' }]
  : targetKind === 'creator_cover'
    ? [{ label: '创作者代表封面', shape: 'round' }]
    : [
      { label: '小红书竖卡', shape: 'portrait' },
      { label: '组合包横卡', shape: 'wide' },
      { label: '档案圆头像', shape: 'round' },
    ]
let video: HTMLVideoElement | undefined
let videoWork: AbortController | undefined
let disposed = false
let picking = 0
let fromVideo = false

function live() {
  return !disposed && !isDisguiseModeEnabled()
}

function releaseVideo() {
  videoWork?.abort()
  videoWork = undefined
  if (video) {
    video.removeAttribute('src')
    video.load()
    video = undefined
  }
  for (const frame of frames.value) URL.revokeObjectURL(frame.url)
  frames.value = []
  duration.value = 0
  seekTime.value = 0
  loadingFrames.value = false
}

function clearSelection() {
  if (selectedUrl.value) URL.revokeObjectURL(selectedUrl.value)
  selectedUrl.value = ''
  selectedBlob.value = null
  fromVideo = false
  selectedMember.value = null
}

function selectBlob(blob: Blob, videoFrame = false) {
  if (!live() || busy.value) return
  clearSelection()
  selectedUrl.value = URL.createObjectURL(blob)
  selectedBlob.value = blob
  fromVideo = videoFrame
  error.value = ''
}

function selectMember(source: CoverStudioSource) {
  if (!live() || busy.value) return
  clearSelection()
  selectedMember.value = source
  error.value = ''
}

async function prepareVideo() {
  releaseVideo()
  videoError.value = ''
  const source = videos.value[videoIndex.value]
  if (!live() || tab.value !== 'video' || !source?.src) return
  const controller = new AbortController()
  const element = document.createElement('video')
  element.crossOrigin = 'anonymous'
  element.muted = true
  element.preload = 'auto'
  video = element
  videoWork = controller
  loadingFrames.value = true
  try {
    await loadCoverVideo(element, source.src, controller.signal)
    duration.value = element.duration
    seekTime.value = element.duration / 2
    for (const percent of COVER_FRAME_PERCENTAGES) {
      const time = element.duration * percent / 100
      const blob = await captureCoverFrame(element, time, controller.signal)
      if (!live() || controller.signal.aborted) return
      frames.value = [...frames.value, { percent, time, blob, url: URL.createObjectURL(blob) }]
    }
  } catch {
    if (live() && !controller.signal.aborted) videoError.value = '视频画面读取失败，可选择其他来源。'
  } finally {
    if (videoWork === controller) loadingFrames.value = false
  }
}

watch(videoIndex, () => {
  if (fromVideo) clearSelection()
}, { flush: 'sync' })

watch([tab, videoIndex, videos], () => {
  void prepareVideo()
}, { flush: 'post' })

async function captureCurrent() {
  const controller = videoWork
  if (!controller || !video || loadingFrames.value || !live()) return
  loadingFrames.value = true
  try {
    const blob = await captureCoverFrame(video, seekTime.value, controller.signal)
    if (!controller.signal.aborted) {
      picking += 1
      selectBlob(blob, true)
    }
  } catch {
    if (live() && !controller.signal.aborted) videoError.value = '截取失败，请移动进度条后重试。'
  } finally {
    if (videoWork === controller) loadingFrames.value = false
  }
}

function chooseTab(next: typeof tab.value) {
  picking += 1
  tab.value = next
}

function selectFrame(frame: typeof frames.value[number]) {
  seekTime.value = frame.time
  selectBlob(frame.blob, true)
}

function acceptFile(blob: Blob) {
  if (!live() || busy.value) return
  if (!imageTypes.has(blob.type) || !blob.size || blob.size > 12 * 1024 * 1024) {
    error.value = '请选择不超过 12 MiB 的 JPEG、PNG、WebP 或 BMP 图片。'
    return
  }
  chooseTab('local')
  selectBlob(blob)
}

async function pickFile() {
  if (!api) return
  const token = ++picking
  try {
    const result = await api.coverStudioPickFile(target)
    if (!live() || token !== picking) return
    if (result.ok === true) acceptFile(new Blob([new Uint8Array(result.bytes)], { type: result.mime }))
    else if (result.code !== 'CANCELLED') error.value = '无法读取所选图片。'
  } catch {
    if (live() && token === picking) error.value = '无法读取所选图片。'
  }
}

watch(preview, () => { previewInvalid.value = false }, { flush: 'sync' })

function previewFailed() {
  previewInvalid.value = true
  error.value = '无法预览当前图片，请选择其他来源。'
}

function paste(event: ClipboardEvent) {
  const blob = Array.from(event.clipboardData?.items ?? []).find(item => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile()
  if (blob) { event.preventDefault(); acceptFile(blob) }
}

function drop(event: DragEvent) {
  const blob = event.dataTransfer?.files[0]
  if (blob) acceptFile(blob)
}

function clamp(number: number) {
  return Math.min(100, Math.max(0, Math.round(number)))
}

function setFocal(focalX: number, focalY: number) {
  focal.value = { focalX: clamp(focalX), focalY: clamp(focalY) }
}

function point(event: PointerEvent) {
  const rect = canvas.value?.getBoundingClientRect()
  if (rect?.width && rect.height) setFocal((event.clientX - rect.left) * 100 / rect.width, (event.clientY - rect.top) * 100 / rect.height)
}

function beginPoint(event: PointerEvent) {
  if (event.button !== 0 || !canvas.value) return
  canvas.value.focus()
  canvas.value.setPointerCapture?.(event.pointerId)
  point(event)
}

function movePoint(event: PointerEvent) {
  if (canvas.value?.hasPointerCapture?.(event.pointerId)) point(event)
}

function moveFocal(event: KeyboardEvent) {
  const step = event.shiftKey ? 5 : 1
  const { focalX, focalY } = focal.value
  switch (event.key) {
    case 'ArrowLeft': setFocal(focalX - step, focalY); break
    case 'ArrowRight': setFocal(focalX + step, focalY); break
    case 'ArrowUp': setFocal(focalX, focalY - step); break
    case 'ArrowDown': setFocal(focalX, focalY + step); break
    default: return
  }
  event.preventDefault()
}

async function save() {
  if (!api || !canSave.value || !live()) return
  picking += 1
  busy.value = true
  error.value = ''
  try {
    const member = selectedMember.value
    const blob = selectedBlob.value
    const { focalX, focalY } = focal.value
    const savedFocal = { focalX, focalY }
    let result
    if (blob) {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      if (!live()) return
      result = await api.coverStudioSaveFromBytes(target, bytes, blob.type, savedFocal)
    } else if (member) {
      const { resourceType, resourceId, pageIndex } = member
      result = await api.coverStudioSaveFromMember(target, { resourceType, resourceId, pageIndex }, savedFocal)
    } else {
      result = await api.coverStudioUpdateFocal(target, savedFocal)
    }
    if (!live()) return
    if (result.ok) dismiss(true)
    else error.value = '封面保存失败，请检查来源后重试。'
  } catch {
    if (live()) error.value = '封面保存失败，请重试。'
  } finally {
    busy.value = false
  }
}

async function reset() {
  if (!api || busy.value || !live()) return
  busy.value = true
  try {
    const result = await api.coverStudioResetToDefault(target)
    if (!live()) return
    if (result.ok) dismiss(true)
    else error.value = '恢复默认封面失败，请重试。'
  } catch {
    if (live()) error.value = '恢复默认封面失败，请重试。'
  } finally {
    busy.value = false
    confirmReset.value = false
  }
}

function cleanup() {
  disposed = true
  releaseVideo()
  clearSelection()
  dialog.value?.close?.()
}

function dismiss(force = false) {
  if (busy.value && !force) return
  cleanup()
  emit('close')
}

function disguiseChanged() {
  if (isDisguiseModeEnabled()) dismiss(true)
}

onMounted(async () => {
  dialog.value?.showModal?.()
  window.addEventListener('disguise-mode-changed', disguiseChanged)
  window.addEventListener('storage', disguiseChanged)
  if (!live()) { dismiss(true); return }
  if (!api?.coverStudioGetOverride || !api.coverStudioListSources) {
    error.value = '当前环境无法连接封面工坊。'
    return
  }
  const [current, available] = await Promise.allSettled([
    api.coverStudioGetOverride(target),
    api.coverStudioListSources(target),
  ])
  if (!live()) return
  if (current.status === 'fulfilled' && current.value.ok) {
    override.value = current.value.override
    if (override.value) setFocal(override.value.focalX, override.value.focalY)
  }
  if (available.status === 'fulfilled' && available.value.ok) {
    sources.value = available.value.sources
    const initial = props.request.initialMember
    const member = initial && stills.value.find(source => source.resourceType === initial.resourceType &&
      source.resourceId === initial.resourceId && (initial.pageIndex == null || source.pageIndex === initial.pageIndex))
    if (!selectedBlob.value && !selectedMember.value && picking === 0) {
      if (member) selectMember(member)
      const isVideo = target.targetKind === 'resource' && videos.value.length > 0
      tab.value = isVideo ? 'video' : showContent.value && stills.value.length ? 'content' : 'local'
    }
  }
  initializing.value = false
})

onBeforeUnmount(() => {
  window.removeEventListener('disguise-mode-changed', disguiseChanged)
  window.removeEventListener('storage', disguiseChanged)
  cleanup()
})
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="cover-studio" aria-labelledby="cover-studio-title"
      @keydown.esc.stop @cancel.prevent="confirmReset ? confirmReset = false : dismiss()" @paste="paste">
      <header class="cover-studio__header">
        <div>
          <h2 id="cover-studio-title">统一封面工坊</h2>
          <p v-if="request.label">{{ request.label }}</p>
        </div>
        <AppIconButton class="cover-studio__close" icon="close" label="关闭" :disabled="busy" @click="dismiss()" />
      </header>

      <div class="cover-studio__body">
        <section aria-label="封面来源" class="cover-studio__sources">
          <AppSegmentedControl
            :model-value="tab"
            :options="sourceOptions"
            aria-label="选择封面来源"
            @update:model-value="chooseTab"
          />
          <template v-if="tab === 'video'">
            <div v-if="videoOptions.length > 1" class="cover-studio__label">
              <label for="cover-studio-video-source">视频来源</label>
              <AppSelect id="cover-studio-video-source" :model-value="videoIndex" :options="videoOptions"
                :disabled="busy" @update:model-value="videoIndex = Number($event)" />
            </div>
            <div class="cover-studio__grid" aria-label="视频关键帧">
              <AppButton v-for="frame in frames" :key="frame.percent" class="cover-studio__tile" variant="outline" :disabled="busy"
                :aria-label="'选择 ' + frame.percent + '% 帧'" :aria-pressed="selectedBlob === frame.blob" @click="selectFrame(frame)">
                <img :src="frame.url" alt="" />
                <span>{{ frame.time.toFixed(1) }} 秒</span>
              </AppButton>
            </div>
            <p v-if="videoError" role="status">{{ videoError }}</p>
            <p v-else-if="loadingFrames" role="status">正在提取视频画面…</p>
            <div v-if="duration" class="cover-studio__seek">
              <label for="cover-studio-seek">精准选帧进度条 <output>{{ seekTime.toFixed(1) }} 秒</output></label>
              <input id="cover-studio-seek" v-model.number="seekTime" type="range" min="0" :max="duration" step="any" :disabled="busy" />
              <AppButton variant="soft" :disabled="loadingFrames || busy" @click="captureCurrent">截取当前帧</AppButton>
            </div>
          </template>
          <template v-else-if="tab === 'content'">
            <p v-if="!stills.length" role="status">{{ initializing ? '正在读取内容…' : '当前没有可用的成员图片。' }}</p>
            <div v-else class="cover-studio__grid">
              <AppButton v-for="source in stills" :key="[source.resourceType, source.resourceId, source.pageIndex].join(':')"
                class="cover-studio__tile" variant="outline" :disabled="busy" :aria-pressed="selectedMember === source" @click="selectMember(source)">
                <img :src="source.src" alt="" loading="lazy" />
                <span>{{ source.name }}<template v-if="source.pageIndex != null"> · 第 {{ source.pageIndex + 1 }} 页</template></span>
              </AppButton>
            </div>
          </template>
          <div v-else class="cover-studio__drop" @dragover.prevent @drop.prevent="drop">
            <AppButton variant="soft" :disabled="busy" @click="pickFile">选择本地图片</AppButton>
            <p>也可将图片拖到此处，或按 Ctrl + V 粘贴。</p>
            <small>JPEG、PNG、WebP、BMP · 最大 12 MiB</small>
          </div>
        </section>

        <section class="cover-studio__composition" aria-label="实时构图">
          <h3>构图焦点</h3>
          <div v-if="preview" class="cover-studio__stage">
            <div ref="canvas" class="cover-studio__canvas" tabindex="0" role="group"
              aria-label="构图焦点，使用方向键微调" aria-describedby="cover-studio-position"
              @pointerdown="beginPoint" @pointermove="movePoint" @keydown="moveFocal">
              <img :src="preview" alt="当前封面" draggable="false" @error="previewFailed" />
              <span class="cover-studio__reticle" aria-hidden="true" :style="{ left: focal.focalX + '%', top: focal.focalY + '%' }"></span>
            </div>
          </div>
          <div v-else class="cover-studio__stage cover-studio__stage--empty">选择图片后可调整焦点</div>
          <div class="cover-studio__buttons">
            <AppButton type="tertiary" variant="ghost" :disabled="!preview || busy" @click="setFocal(50, 18)">居中偏上</AppButton>
            <AppButton type="tertiary" variant="ghost" :disabled="!preview || busy" @click="setFocal(50, 50)">正中</AppButton>
            <output id="cover-studio-position">{{ focal.focalX }}% / {{ focal.focalY }}%</output>
          </div>
          <div class="cover-studio__previews" aria-label="场景预览">
            <figure v-for="item in previews" :key="item.shape">
              <div :class="item.shape">
                <img v-if="preview" :src="preview" alt="" :style="{ objectPosition: position }" />
              </div>
              <figcaption>{{ item.label }}</figcaption>
            </figure>
          </div>
        </section>
      </div>

      <p v-if="error" class="cover-studio__error" role="alert">{{ error }}</p>
      <footer v-if="confirmReset" class="cover-studio__footer">
        <span role="status">确定移除自定义封面和焦点，恢复自动封面？</span>
        <AppButton variant="soft" :disabled="busy" @click="confirmReset = false">保留封面</AppButton>
        <AppButton type="danger" variant="solid" :disabled="busy" @click="reset">确认恢复</AppButton>
      </footer>
      <footer v-else class="cover-studio__footer">
        <AppButton type="danger" variant="soft" class="cover-studio__reset" :disabled="!override || busy" @click="confirmReset = true">恢复默认自动封面</AppButton>
        <AppButton variant="soft" :disabled="busy" @click="dismiss()">取消</AppButton>
        <AppButton type="primary" variant="solid" :disabled="!canSave" @click="save">保存封面</AppButton>
      </footer>
    </dialog>
  </Teleport>
</template>

<style scoped src="./unified-cover-studio.css"></style>
