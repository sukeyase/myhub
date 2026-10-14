<template>
  <div class="global-audio-player" v-show="currentAudio || playlist.length > 0">
    <!-- Keep the singleton media node mounted before the first playback commits. -->
    <!-- 播放器主体 -->
    <div class="player-main" v-if="!isHidden">
      <!-- 音频信息 -->
      <div class="audio-info">
        <div class="audio-thumbnail">
          <img v-if="currentAudio && currentAudio.coverPath"
               :src="getThumbnailUrl(currentAudio.coverPath)"
               :alt="currentAudio.name"
               class="thumbnail-img">
          <div v-else class="thumbnail-icon"><AppIcon name="audio" decorative size="22" /></div>
        </div>
        <div class="audio-details">
          <h4 class="audio-title">{{ currentAudio ? currentAudio.name : '无音频' }}</h4>
          <p class="audio-artist">{{ currentAudio ? (currentAudio.artist || '未知艺术家') : '' }}</p>
        </div>
      </div>

      <!-- 播放控制 -->
      <div class="player-controls">
        <button class="control-btn" @click="previousTrack" :disabled="!canGoPrevious" aria-label="上一首">
          <span class="btn-icon"><AppIcon name="skip-back" decorative size="18" /></span>
        </button>
        <button class="control-btn play-btn" @click="togglePlayPause" :disabled="!currentAudio" :aria-label="isPlaying ? '暂停' : '播放'">
          <span class="btn-icon"><AppIcon :name="isPlaying ? 'pause' : 'play'" decorative size="18" /></span>
        </button>
        <button class="control-btn" @click="nextTrack" :disabled="!canGoNext" aria-label="下一首">
          <span class="btn-icon"><AppIcon name="skip-forward" decorative size="18" /></span>
        </button>
        <button class="control-btn" @click="toggleShuffle" :class="{ active: isShuffled }" :aria-pressed="isShuffled" aria-label="随机播放">
          <span class="btn-icon"><AppIcon name="shuffle" decorative size="16" /></span>
        </button>
        <button class="control-btn" @click="toggleRepeat" :class="{ active: repeatMode !== 'none' }" :aria-label="repeatLabel" :title="repeatLabel">
          <span class="btn-icon"><AppIcon :name="repeatIcon" decorative size="16" /></span>
        </button>
      </div>

      <!-- 进度条 -->
      <div class="progress-section">
        <span class="time-display">{{ formatTime(currentTime) }}</span>
        <div class="progress-bar">
          <input class="range-input" type="range" min="0" :max="seekDuration || 1" step="0.1"
                 :value="currentTime" :disabled="!seekDuration" aria-label="播放进度"
                 :aria-valuetext="`${formatTime(currentTime)} / ${formatTime(seekDuration)}`"
                 @input="seekTo">
          <div class="progress-track">
            <div class="progress-fill" :style="{ width: progressPercentage + '%' }"></div>
            <div class="progress-handle" :style="{ left: progressPercentage + '%' }"></div>
          </div>
        </div>
        <span class="time-display">{{ formatTime(duration) }}</span>
      </div>

      <!-- 音量控制 -->
      <div class="volume-section">
        <button class="control-btn" @click="toggleMute" :aria-label="isMuted ? '取消静音' : '静音'">
          <span class="btn-icon"><AppIcon :name="isMuted ? 'volume-mute' : 'volume'" decorative size="18" /></span>
        </button>
        <div class="volume-bar">
          <input class="range-input" type="range" min="0" max="1" step="0.01"
                 :value="isMuted ? 0 : volume" aria-label="音量"
                 :aria-valuetext="`${Math.round((isMuted ? 0 : volume) * 100)}%`"
                 @input="setVolume">
          <div class="volume-track">
            <div class="volume-fill" :style="{ width: (isMuted ? 0 : volume) * 100 + '%' }"></div>
            <div class="volume-handle" :style="{ left: (isMuted ? 0 : volume) * 100 + '%' }"></div>
          </div>
        </div>
      </div>

      <!-- 播放列表按钮 -->
      <button ref="playlistButton" class="control-btn playlist-btn" @click="togglePlaylist" :class="{ active: showPlaylist }" :aria-expanded="showPlaylist" aria-controls="global-audio-playlist" aria-label="播放列表">
        <span class="btn-icon"><AppIcon name="clipboard" decorative size="16" /></span>
        <span class="playlist-count" v-if="playlist.length > 0">{{ playlist.length }}</span>
      </button>

      <!-- 隐藏按钮 -->
      <button ref="hideButton" class="control-btn hide-btn" @click="hidePlayer" title="隐藏播放器" aria-label="隐藏播放器">
        <span class="btn-icon"><AppIcon name="chevron-down" decorative size="16" /></span>
      </button>
    </div>

    <!-- 播放列表 -->
    <div id="global-audio-playlist" class="playlist-panel" v-if="showPlaylist && !isHidden" @keydown.esc.stop.prevent="closePlaylist">
      <div class="playlist-header">
        <h4>播放列表</h4>
        <button class="btn-close-playlist" @click="closePlaylist" aria-label="关闭"><AppIcon name="close" decorative size="14" /></button>
      </div>
      <div class="playlist-content">
        <div class="playlist-item"
             v-for="(audio, index) in playlist"
             :key="audio.id"
             :class="{
               'current': index === currentIndex,
               'playing': index === currentIndex && isPlaying
             }">
          <button type="button" class="playlist-track" :aria-label="`播放 ${audio.name}`"
                  :aria-current="index === currentIndex ? 'true' : undefined" @click="playTrack(index)">
            <span class="item-thumbnail">
              <img v-if="audio.coverPath"
                   :src="getThumbnailUrl(audio.coverPath)"
                   :alt="audio.name"
                   class="item-thumbnail-img">
              <span v-else class="item-thumbnail-icon"><AppIcon name="audio" decorative size="18" /></span>
            </span>
            <span class="item-info">
              <span class="item-title">{{ audio.name }}</span>
              <span class="item-artist">{{ audio.artist || '未知艺术家' }}</span>
            </span>
            <span class="item-duration">{{ formatDuration(audio.duration) }}</span>
          </button>
          <button class="btn-remove" @click.stop="removeFromPlaylist(index)" title="从播放列表移除" :aria-label="`从播放列表移除 ${audio.name}`">
            <AppIcon name="close" decorative size="14" />
          </button>
        </div>
        <div v-if="playlist.length === 0" class="empty-playlist">
          <p>播放列表为空</p>
        </div>
      </div>
    </div>

    <!-- 隐藏的音频元素 -->
    <audio
      ref="audioElement"
      @loadedmetadata="onLoadedMetadata"
      @timeupdate="onTimeUpdate"
      @ended="onTrackEnded"
      @error="onAudioError"
      @canplay="onCanPlay"
      @waiting="onWaiting"
      @playing="onPlaying"
      @pause="onPause"
    ></audio>

    <!-- 显示按钮（当播放器隐藏时显示） -->
    <button type="button" ref="showButton" class="show-player-btn" v-if="isHidden" @click="showPlayer" aria-label="显示播放器">
      <span class="show-btn-content">
        <span class="show-btn-icon"><AppIcon name="audio" decorative size="18" /></span>
        <span class="show-btn-text" v-if="currentAudio">{{ currentAudio.name }}</span>
        <span class="show-btn-text" v-else>音频播放器</span>
        <span class="show-btn-arrow"><AppIcon name="chevron-up" decorative size="16" /></span>
      </span>
    </button>
  </div>
</template>

<script>
import { unlockAchievement } from '../utils/achievementUtils'
import AppIcon from './common/AppIcon.vue'
import { formatDuration } from '../utils/formatters'
import { dispatchAudioPlaybackConfirmed } from '../utils/audioPlaybackConfirmation'
import { resolveResourceAvailability } from '../services/ResourceAvailabilityService'
import { getInsertDriveDialogCoordinator } from '../services/InsertDriveDialogCoordinator'
import { getInsertDriveDialog } from '../services/dialogRegistry'

export default {
  name: 'GlobalAudioPlayer',
  components: { AppIcon },
  data() {
    return {
      isPlaying: false,
      isMuted: false,
      currentTime: 0,
      duration: 0,
      volume: 0.7,
      playlist: [],
      currentIndex: -1,
      isShuffled: false,
      repeatMode: 'none',
      showPlaylist: false,
      isHidden: false,
      currentAudio: null,
      listeners: []
    }
  },
  computed: {
    seekDuration() {
      return Number.isFinite(this.duration) && this.duration > 0 ? this.duration : 0
    },
    repeatLabel() {
      return { none: '循环播放：关闭', one: '循环播放：单曲循环', all: '循环播放：列表循环' }[this.repeatMode]
    },
    canGoPrevious() {
      return this.playlist.length > 0 && (this.currentIndex > 0 || this.repeatMode === 'all')
    },
    canGoNext() {
      return this.playlist.length > 0 && (this.currentIndex < this.playlist.length - 1 || this.repeatMode === 'all')
    },
    progressPercentage() {
      return this.duration > 0 ? (this.currentTime / this.duration) * 100 : 0
    },
    repeatIcon() {
      switch (this.repeatMode) {
        case 'one': return 'repeat'
        case 'all': return 'repeat'
        default: return 'repeat'
      }
    }
  },
  methods: {

    /**
     * 共享辅助：处理 DRIVE_NOT_CONNECTED / BINDING_UNRELIABLE 的插盘对话框流程。
     * - NEW → 显示 dialog
     * - SHARED → 等待同一 Promise
     * - BUSY → 立即抛错
     * - RETRY_OK / REBIND_OK → pendingAction 已执行
     */
    async _handleDriveDialog(res, binding, audioItem, resourceKey, doPlay) {
      const c = getInsertDriveDialogCoordinator()
      const op = 'ad_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8)
      const k = resourceKey
      const rb = res.binding || binding
      if (!rb) throw new Error('NO_BINDING')

      const reqResult = c.requestDialog(op, k, rb, async (bo) => {
        const b = bo || rb
        const r2 = await resolveResourceAvailability(b, audioItem.filePath, false)
        if (!r2.success || r2.status !== 'AVAILABLE') throw new Error(r2.status || 'FAIL')
        await doPlay(r2.resolvedPath)
      })

      if (reqResult.disposition === 'NEW') {
        const dialog = getInsertDriveDialog()
        if (!dialog) {
          c.cancel(op)
          throw new Error('DIALOG_UNAVAILABLE')
        }
        dialog.show({
          operationId: op,
          resourceName: audioItem.name || '',
          binding: rb,
          resourceId: audioItem.id || '',
          resourceType: 'audio',
          entryKind: rb.entryKind || 'file',
        })
      } else if (reqResult.disposition === 'BUSY') {
        throw new Error('BUSY')
      }
      // SHARED: 等待同一 Promise

      const result = await reqResult.promise
      if (result.status === 'RETRY_OK' || result.status === 'REBIND_OK') return true
      throw new Error(result.status)
    },

    async playAudio(audio) {
      const oldPlaylist = [...this.playlist]
      const oldIndex = this.currentIndex
      const oldAudio = this.currentAudio
      const existingIndex = oldPlaylist.findIndex(item => item.id === audio.id)
      const candidateIndex = existingIndex === -1 ? oldPlaylist.length : existingIndex
      const binding = audio.storageBinding || null
      const res = await resolveResourceAvailability(binding, audio.filePath, false)
      const doPlay = async (resolvedPath) => {
        await this.playResolvedPath(audio, candidateIndex, resolvedPath)
        if (existingIndex === -1) this.playlist = [...oldPlaylist, audio]
        this.$emit('audio-started', audio)
      }
      if (res.success && res.status === 'AVAILABLE') {
        try { await doPlay(res.resolvedPath) } catch (e) {
          this.playlist = oldPlaylist; this.currentIndex = oldIndex; this.currentAudio = oldAudio
          this.showNotification('play failed', '')
          throw e
        }
        return true
      }
      if (res.status === 'DRIVE_NOT_CONNECTED' || res.status === 'BINDING_UNRELIABLE') {
        try {
          return await this._handleDriveDialog(res, binding, audio, 'audio:' + audio.id, doPlay)
        } catch (e) {
          this.playlist = oldPlaylist; this.currentIndex = oldIndex; this.currentAudio = oldAudio
          throw e
        }
      }
      throw new Error(res.status || 'UNAVAILABLE')
    },

    waitForMediaReady(el, src) {
      return new Promise((resolve, reject) => {
        let settled = false
        let t = null

        const cleanup = () => {
          clearTimeout(t)
          el.removeEventListener('canplay', onOk)
          el.removeEventListener('error', onErr)
        }

        const onOk = () => { if (settled) return; settled = true; cleanup(); resolve() }
        const onErr = () => { if (settled) return; settled = true; cleanup(); reject(new Error('cannot load')) }

        el.addEventListener('canplay', onOk)
        el.addEventListener('error', onErr)

        t = setTimeout(() => { if (!settled) { settled = true; cleanup(); reject(new Error('timeout')) } }, 10000)

        try {
          el.src = src
          if (typeof el.load === 'function') el.load()
        } catch (e) {
          if (!settled) { settled = true; cleanup(); reject(new Error('cannot load')) }
        }
      })
    },

    async playResolvedPath(candidate, candidateIndex, resolvedPath) {
      const audioUrl = await this.getAudioUrl(resolvedPath)
      const oldIndex = this.currentIndex
      const oldAudio = this.currentAudio
      const oldIsPlaying = this.isPlaying
      const realEl = this.$refs.audioElement
      const oldSrc = realEl.src
      const oldTime = realEl.currentTime || 0
      const oldPaused = realEl.paused
      const tempAudio = new Audio()
      try {
        await this.waitForMediaReady(tempAudio, audioUrl)
        realEl.volume = this.isMuted ? 0 : this.volume
        await this.waitForMediaReady(realEl, audioUrl)
        await realEl.play()
      } catch (e) {
        realEl.src = oldSrc
        if (oldSrc && oldSrc !== '') {
          try { await this.waitForMediaReady(realEl, oldSrc) } catch (_) {}
        }
        realEl.currentTime = oldTime
        if (oldPaused) {
          realEl.pause()
        } else {
          try { await realEl.play() } catch (_) {}
        }
        this.currentIndex = oldIndex
        this.currentAudio = oldAudio
        this.isPlaying = oldIsPlaying
        throw new Error('PLAY_FAILED')
      } finally {
        try { tempAudio.pause() } catch (_) {}
        tempAudio.src = ''
        if (typeof tempAudio.load === 'function') { try { tempAudio.load() } catch (_) {} }
      }
      this.currentIndex = candidateIndex
      this.currentAudio = candidate
      this.isPlaying = true
      dispatchAudioPlaybackConfirmed(candidate.activityRequestId || null)
      this.checkNocturneAchievement()
      return true
    },

    async attemptTrackChange(candidateIndex) {
      if (candidateIndex < 0 || candidateIndex >= this.playlist.length) throw new Error('bad index')
      const candidate = this.playlist[candidateIndex]
      const binding = candidate.storageBinding || null
      const res = await resolveResourceAvailability(binding, candidate.filePath, false)
      const doPlay = async (resolvedPath) => {
        await this.playResolvedPath(candidate, candidateIndex, resolvedPath)
      }
      if (res.success && res.status === 'AVAILABLE') {
        return doPlay(res.resolvedPath)
      }
      if (res.status === 'DRIVE_NOT_CONNECTED' || res.status === 'BINDING_UNRELIABLE') {
        return await this._handleDriveDialog(res, binding, candidate, 'audio:' + (candidate.id || candidateIndex), doPlay)
      }
      throw new Error(res.status || 'UNAVAILABLE')
    },

    async loadAndPlay() {
      if (!this.currentAudio) return
      try {
        const cp = this.currentAudio.filePath
        const b = this.currentAudio.storageBinding || null
        const r = await resolveResourceAvailability(b, cp, false)
        const doPlay = async (resolvedPath) => {
          await this.playResolvedPath(this.currentAudio, this.currentIndex >= 0 ? this.currentIndex : 0, resolvedPath)
        }
        if (r.success && r.status === 'AVAILABLE') {
          return doPlay(r.resolvedPath)
        }
        if (r.status === 'DRIVE_NOT_CONNECTED' || r.status === 'BINDING_UNRELIABLE') {
          return await this._handleDriveDialog(r, b, this.currentAudio, 'audio:' + this.currentAudio.id, doPlay)
        }
        throw new Error(r.status || 'UNAVAILABLE')
      } catch (e) {
        console.error('loadAndPlay:', e)
        throw e
      }
    },

    async togglePlayPause() {
      if (!this.currentAudio) return; const el = this.$refs.audioElement; if (!el) return
      try { if (this.isPlaying) el.pause(); else { if (el.src) await el.play(); else await this.loadAndPlay() } } catch (e) { throw e }
    },

    async previousTrack() {
      if (!this.canGoPrevious) return; var i = this.currentIndex - 1
      if (i < 0 && this.repeatMode === 'all') i = this.playlist.length - 1
      if (i >= 0) await this.attemptTrackChange(i)
    },

    async nextTrack() {
      if (!this.canGoNext) return; var i = this.currentIndex + 1
      if (i >= this.playlist.length && this.repeatMode === 'all') i = 0
      if (i < this.playlist.length) await this.attemptTrackChange(i)
    },

    async playTrack(index) {
      if (index < 0 || index >= this.playlist.length) return
      await this.attemptTrackChange(index)
    },

    addToPlaylist(audio) {
      const exists = this.playlist.some(item => item.id === audio.id)
      if (!exists) {
        this.playlist.push(audio)
        console.log('📋 添加到播放列表:', audio.name)
      }
    },

    removeFromPlaylist(index) {
      if (index < 0 || index >= this.playlist.length) return

      const removedAudio = this.playlist[index]
      this.playlist.splice(index, 1)

      if (index < this.currentIndex) {
        this.currentIndex--
      } else if (index === this.currentIndex) {
        if (this.playlist.length > 0) {
          this.currentIndex = Math.min(this.currentIndex, this.playlist.length - 1)
          this.currentAudio = this.playlist[this.currentIndex]
          this.loadAndPlay()
        } else {
          this.currentIndex = -1
          this.currentAudio = null
          this.isPlaying = false
          const audioElement = this.$refs.audioElement
          if (audioElement) {
            audioElement.pause()
            audioElement.src = ''
          }
        }
      }

      console.log('🗑️ 从播放列表移除:', removedAudio.name)
    },

    clearPlaylist() {
      this.playlist = []
      this.currentIndex = -1
      this.currentAudio = null
      this.isPlaying = false
      const audioElement = this.$refs.audioElement
      if (audioElement) {
        audioElement.pause()
        audioElement.src = ''
      }
      console.log('🧹 清空播放列表')
    },

    toggleShuffle() {
      this.isShuffled = !this.isShuffled
      if (this.isShuffled) {
        this.shufflePlaylist()
      }
    },

    shufflePlaylist() {
      const currentAudio = this.currentAudio
      const shuffled = [...this.playlist]

      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
      }

      const currentIndex = shuffled.findIndex(item => item.id === currentAudio.id)
      if (currentIndex > 0) {
        [shuffled[0], shuffled[currentIndex]] = [shuffled[currentIndex], shuffled[0]]
        this.currentIndex = 0
      }

      this.playlist = shuffled
      console.log('🔀 播放列表已随机排序')
    },

    toggleRepeat() {
      const modes = ['none', 'one', 'all']
      const currentModeIndex = modes.indexOf(this.repeatMode)
      this.repeatMode = modes[(currentModeIndex + 1) % modes.length]
      console.log('🔁 重复模式:', this.repeatMode)
    },

    seekTo(event) {
      const audioElement = this.$refs.audioElement
      if (!audioElement || !this.seekDuration) return
      const value = Number(event.target.value)
      if (!Number.isFinite(value)) return
      const newTime = Math.max(0, Math.min(this.seekDuration, value))

      audioElement.currentTime = newTime
      this.currentTime = newTime
    },

    setVolume(event) {
      const value = Number(event.target.value)
      if (!Number.isFinite(value)) return
      this.volume = Math.max(0, Math.min(1, value))
      this.isMuted = false

      const audioElement = this.$refs.audioElement
      if (audioElement) {
        audioElement.volume = this.volume
      }
    },

    toggleMute() {
      this.isMuted = !this.isMuted
      const audioElement = this.$refs.audioElement
      if (audioElement) {
        audioElement.volume = this.isMuted ? 0 : this.volume
      }
    },

    togglePlaylist() {
      this.showPlaylist = !this.showPlaylist
    },

    closePlaylist() {
      this.showPlaylist = false
      this.$nextTick(() => this.$refs.playlistButton?.focus())
    },

    hidePlayer() {
      this.isHidden = true
      this.showPlaylist = false
      this.$nextTick(() => this.$refs.showButton?.focus())
      console.log('🎵 播放器已隐藏')
    },

    showPlayer() {
      this.isHidden = false
      this.$nextTick(() => this.$refs.hideButton?.focus())
      console.log('🎵 播放器已显示')
    },

    onLoadedMetadata() {
      const audioElement = this.$refs.audioElement
      if (audioElement) {
        this.duration = audioElement.duration || 0
        console.log('📊 音频元数据加载完成，时长:', this.formatTime(this.duration))
      }
    },

    onTimeUpdate() {
      const audioElement = this.$refs.audioElement
      if (audioElement) {
        this.currentTime = audioElement.currentTime || 0
      }
    },

    async onTrackEnded() {
      console.log('🏁 音频播放结束')

      if (this.repeatMode === 'one') {
        const audioElement = this.$refs.audioElement
        if (audioElement) {
          audioElement.currentTime = 0
          await audioElement.play()
        }
      } else if (this.repeatMode === 'all' || this.currentIndex < this.playlist.length - 1) {
        await this.nextTrack()
      } else {
        this.isPlaying = false
        this.$emit('playlist-ended')
      }
    },

    onAudioError(event) {
      console.error('❌ 音频播放错误:', event)
      this.isPlaying = false
      this.showNotification('播放错误', `无法播放音频: ${this.currentAudio ? this.currentAudio.name : '未知'}`)
    },

    onCanPlay() {
      console.log('✅ 音频可以播放')
    },

    onWaiting() {
      console.log('⏳ 音频缓冲中...')
    },

    onPlaying() {
      this.isPlaying = true
      console.log('▶️ 音频开始播放')
    },

    onPause() {
      this.isPlaying = false
      console.log('⏸️ 音频暂停')
    },

    async getAudioUrl(filePath) {
      if (!filePath) return ''

      try {
        if (window.electronAPI && window.electronAPI.readFileAsDataUrl) {
          const result = await window.electronAPI.readFileAsDataUrl(filePath)
          if (result.success) {
            return result.dataUrl
          }
        }

        if (window.electronAPI && window.electronAPI.getFileUrl) {
          const result = await window.electronAPI.getFileUrl(filePath)
          if (result.success) {
            return result.url
          }
        }

        return filePath.startsWith('file://') ? filePath : `file://${filePath}`

      } catch (error) {
        console.error('获取音频URL失败:', error)
        return filePath.startsWith('file://') ? filePath : `file://${filePath}`
      }
    },

    getThumbnailUrl(thumbnailPath) {
      if (!thumbnailPath) return ''
      if (window.electronAPI && window.electronAPI.getFileUrl) {
        return window.electronAPI.getFileUrl(thumbnailPath)
      }
      return thumbnailPath.startsWith('file://') ? thumbnailPath : `file://${thumbnailPath}`
    },

    formatTime(seconds) {
      return formatDuration(seconds, '0:00')
    },

    formatDuration(seconds) {
      return this.formatTime(seconds)
    },

    showNotification(title, message) {
      if (window.electronAPI && window.electronAPI.showNotification) {
        window.electronAPI.showNotification(title, message)
      } else if (Notification.permission === 'granted') {
        new Notification(title, { body: message })
      }
    },

    async checkNocturneAchievement() {
      try {
        const now = new Date()
        const currentHour = now.getHours()

        if (currentHour >= 1 && currentHour < 6) {
          console.log('🌙 检测到在半夜1点之后播放音乐，尝试解锁"夜曲"成就')
          await unlockAchievement('nocturne')
        }
      } catch (error) {
        console.error('检查夜曲成就失败:', error)
      }
    }
  },

  mounted() {
    const audioElement = this.$refs.audioElement
    if (audioElement) {
      audioElement.volume = this.volume
    }

    this.listeners = [
      { event: 'global-play-audio', handler: (event) => this.playAudio(event.detail) },
      { event: 'global-add-to-playlist', handler: (event) => this.addToPlaylist(event.detail) },
      { event: 'global-clear-playlist', handler: () => this.clearPlaylist() }
    ]

    this.listeners.forEach(({ event, handler }) => {
      window.addEventListener(event, handler)
    })

    console.log('🎵 全局音频播放器已初始化')
  },

  beforeUnmount() {
    this.listeners.forEach(({ event, handler }) => {
      window.removeEventListener(event, handler)
    })

    const audioElement = this.$refs.audioElement
    if (audioElement) {
      audioElement.pause()
      audioElement.src = ''
    }

    console.log('🎵 全局音频播放器已销毁')
  }
}
</script>

<style scoped>
.global-audio-player {
  container: audio-player / inline-size;
  /* Final child of the main-surface flex column: reserve actual footer height. */
  position: relative;
  flex: 0 0 auto;
  width: 100%;
  min-width: 0;
  left: auto;
  right: auto;
}

/* Native controls own pointer and keyboard input; existing tracks retain the visual treatment. */
.range-input {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
.range-input:disabled { cursor: default; }
.progress-bar:has(.range-input:focus-visible),
.volume-bar:has(.range-input:focus-visible),
.global-audio-player button:focus-visible {
  outline: 2px solid var(--accent-color);
  outline-offset: 3px;
}
.playlist-track {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 1;
  min-width: 0;
  padding: 12px 0 12px 16px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.global-audio-player .playlist-track:focus-visible {
  outline-color: currentColor;
  outline-offset: -3px;
}
.item-title, .item-artist { display: block; }
.show-player-btn { font: inherit; }

.player-main {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px 20px;
  gap: 20px;
  max-width: 1400px;
  margin: 0 auto;
}

.audio-info {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  flex: 0 1 200px;
}

.audio-thumbnail {
  width: 40px;
  height: 40px;
  border-radius: 6px;
  overflow: hidden;
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.thumbnail-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.thumbnail-icon {
  font-size: 1.2rem;
  color: white;
}

.audio-details {
  min-width: 0;
  flex: 1;
}

.audio-title {
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--text-primary);
  margin: 0 0 2px 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.audio-artist {
  font-size: 0.8rem;
  color: var(--text-secondary);
  margin: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.player-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.control-btn {
  background: none;
  border: none;
  padding: 8px;
  border-radius: 6px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.2s ease;
  color: var(--text-primary);
  position: relative;
}

.control-btn:hover:not(:disabled) {
  background: var(--bg-tertiary);
  transform: scale(1.05);
}

.control-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.control-btn.active {
  background: var(--accent-color);
  color: white;
}

.play-btn {
  background: var(--accent-color);
  color: white;
  padding: 10px;
}

.play-btn:hover:not(:disabled) {
  background: var(--accent-hover);
}

.btn-icon {
  font-size: 1rem;
  line-height: 1;
}

.progress-section {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 1;
  min-width: 200px;
}

.time-display {
  font-size: 0.8rem;
  color: var(--text-secondary);
  font-family: 'Courier New', monospace;
  min-width: 40px;
  text-align: center;
}

.progress-bar {
  position: relative;
  flex: 1;
  height: 20px;
  display: flex;
  align-items: center;
  cursor: pointer;
}

.progress-track {
  position: relative;
  width: 100%;
  height: 4px;
  background: var(--bg-tertiary);
  border-radius: 2px;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: var(--accent-color);
  border-radius: 2px;
  transition: width 0.1s ease;
}

.progress-handle {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  background: var(--accent-color);
  border-radius: 50%;
  transform: translate(-50%, -50%);
  opacity: 0;
  transition: opacity 0.2s ease;
}

.progress-bar:hover .progress-handle,
.progress-bar:focus-within .progress-handle {
  opacity: 1;
}

.volume-section {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 120px;
  flex-shrink: 0;
}

.volume-bar {
  position: relative;
  flex: 1;
  height: 20px;
  display: flex;
  align-items: center;
  cursor: pointer;
}

.volume-track {
  position: relative;
  width: 100%;
  height: 4px;
  background: var(--bg-tertiary);
  border-radius: 2px;
  overflow: hidden;
}

.volume-fill {
  height: 100%;
  background: var(--accent-color);
  border-radius: 2px;
  transition: width 0.1s ease;
}

.volume-handle {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  background: var(--accent-color);
  border-radius: 50%;
  transform: translate(-50%, -50%);
  opacity: 0;
  transition: opacity 0.2s ease;
}

.volume-bar:hover .volume-handle,
.volume-bar:focus-within .volume-handle {
  opacity: 1;
}

.playlist-btn {
  position: relative;
}

.playlist-count {
  position: absolute;
  top: -2px;
  right: -2px;
  background: var(--accent-color);
  color: white;
  font-size: 0.7rem;
  padding: 2px 4px;
  border-radius: 8px;
  min-width: 16px;
  text-align: center;
  line-height: 1;
}

.hide-btn {
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.2);
}

.hide-btn:hover {
  background: rgba(255, 255, 255, 0.2);
  transform: scale(1.05);
}

.show-player-btn {
  display: block;
  position: relative;
  width: fit-content;
  max-width: calc(100% - 24px);
  margin: 8px auto;
  background: rgba(255, 255, 255, 0.1);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 25px;
  padding: 8px 16px;
  cursor: pointer;
  transition: all 0.3s ease;
  z-index: 1001;
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.1);
}

.show-player-btn:hover {
  background: rgba(255, 255, 255, 0.2);
  transform: scale(1.05);
  box-shadow: 0 6px 25px rgba(0, 0, 0, 0.15);
}

.show-btn-content {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text-primary);
}

.show-btn-icon {
  font-size: 1.2rem;
}

.show-btn-text {
  font-size: 0.9rem;
  font-weight: 500;
  max-width: 200px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.show-btn-arrow {
  font-size: 1rem;
  opacity: 0.7;
}

[data-theme="dark"] .show-player-btn {
  background: rgba(42, 71, 94, 0.3);
  border: 1px solid rgba(255, 255, 255, 0.1);
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);
}

[data-theme="dark"] .show-player-btn:hover {
  background: rgba(42, 71, 94, 0.5);
  box-shadow: 0 6px 25px rgba(0, 0, 0, 0.4);
}

[data-theme="ukiyoe"] .show-player-btn {
  background: rgba(255, 248, 240, 0.2);
  border: 1px solid rgba(211, 47, 47, 0.3);
  box-shadow: 0 4px 20px rgba(211, 47, 47, 0.2);
}

[data-theme="ukiyoe"] .show-player-btn:hover {
  background: rgba(255, 248, 240, 0.3);
  box-shadow: 0 6px 25px rgba(211, 47, 47, 0.3);
}

[data-theme="chinese"] .show-player-btn {
  background: rgba(231, 226, 220, 0.2);
  border: 1px solid rgba(198, 73, 58, 0.3);
  box-shadow: 0 4px 20px rgba(198, 73, 58, 0.2);
}

[data-theme="chinese"] .show-player-btn:hover {
  background: rgba(231, 226, 220, 0.3);
  box-shadow: 0 6px 25px rgba(198, 73, 58, 0.3);
}

[data-theme="forest"] .show-player-btn {
  background: rgba(232, 245, 232, 0.2);
  border: 1px solid rgba(76, 175, 80, 0.3);
  box-shadow: 0 4px 20px rgba(76, 175, 80, 0.2);
}

[data-theme="forest"] .show-player-btn:hover {
  background: rgba(232, 245, 232, 0.3);
  box-shadow: 0 6px 25px rgba(76, 175, 80, 0.3);
}

[data-theme="ocean"] .show-player-btn {
  background: rgba(225, 245, 254, 0.2);
  border: 1px solid rgba(33, 150, 243, 0.3);
  box-shadow: 0 4px 20px rgba(33, 150, 243, 0.2);
}

[data-theme="ocean"] .show-player-btn:hover {
  background: rgba(225, 245, 254, 0.3);
  box-shadow: 0 6px 25px rgba(33, 150, 243, 0.3);
}

.playlist-panel {
  position: absolute;
  bottom: 100%;
  right: 20px;
  width: 350px;
  max-height: 400px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-color);
  border-radius: 8px 8px 0 0;
  box-shadow: 0 -4px 20px var(--shadow-medium);
  overflow: hidden;
}

.playlist-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-color);
  background: var(--bg-tertiary);
}

.playlist-header h4 {
  margin: 0;
  font-size: 0.9rem;
  color: var(--text-primary);
}

.btn-close-playlist {
  background: none;
  border: none;
  font-size: 1.2rem;
  cursor: pointer;
  color: var(--text-secondary);
  padding: 4px;
  border-radius: 4px;
  transition: all 0.2s ease;
}

.btn-close-playlist:hover {
  background: var(--bg-secondary);
  color: var(--text-primary);
}

.playlist-content {
  max-height: 300px;
  overflow-y: auto;
}

.playlist-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 16px 0 0;
  transition: all 0.2s ease;
  border-bottom: 1px solid var(--border-color);
}

.playlist-item:hover {
  background: var(--bg-tertiary);
}

.playlist-item.current {
  background: var(--accent-color);
  color: white;
}

.playlist-item.playing {
  background: var(--accent-hover);
  color: white;
}

.item-thumbnail {
  width: 32px;
  height: 32px;
  border-radius: 4px;
  overflow: hidden;
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.item-thumbnail-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.item-thumbnail-icon {
  font-size: 0.9rem;
  color: white;
}

.item-info {
  flex: 1;
  min-width: 0;
}

.item-title {
  font-size: 0.85rem;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.item-artist {
  font-size: 0.75rem;
  opacity: 0.8;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.item-duration {
  font-size: 0.75rem;
  font-family: 'Courier New', monospace;
  opacity: 0.8;
  flex-shrink: 0;
}

.btn-remove {
  background: none;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
  padding: 4px;
  border-radius: 4px;
  font-size: 1rem;
  line-height: 1;
  transition: all 0.2s ease;
  opacity: 0;
}

.playlist-item:hover .btn-remove,
.playlist-item:focus-within .btn-remove {
  opacity: 1;
}

.btn-remove:hover {
  background: var(--bg-secondary);
  color: var(--text-primary);
}

.playlist-item.current .btn-remove,
.playlist-item.playing .btn-remove {
  color: white;
  opacity: 0.8;
}

.playlist-item.current .btn-remove:hover,
.playlist-item.playing .btn-remove:hover {
  background: rgba(255, 255, 255, 0.2);
}

.empty-playlist {
  padding: 40px 20px;
  text-align: center;
  color: var(--text-secondary);
}

.empty-playlist p {
  margin: 0;
  font-size: 0.9rem;
}

/* Respond to usable player width, including docked/collapsed navigation. */
@container audio-player (max-width: 1000px) {
  .player-main {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto auto;
    grid-template-areas: "info controls playlist hide" "progress progress volume volume";
    gap: 12px;
    padding: 12px 16px;
  }
  .audio-info { grid-area: info; min-width: 0; }
  .player-controls { grid-area: controls; }
  .progress-section { grid-area: progress; min-width: 0; }
  .progress-bar { min-width: 60px; }
  .volume-section { grid-area: volume; min-width: 120px; }
  .volume-bar { min-width: 60px; }
  .playlist-btn { grid-area: playlist; }
  .hide-btn { grid-area: hide; }
  .playlist-panel { right: 12px; max-width: calc(100% - 24px); }
}

@container audio-player (max-width: 600px) {
  .player-main {
    grid-template-areas: "info info playlist hide" "controls controls volume volume" "progress progress progress progress";
  }
}

@container audio-player (max-width: 420px) {
  .player-main {
    grid-template-areas: "info info playlist hide" "controls controls controls controls" "progress progress progress progress" "volume volume volume volume";
  }
  .player-controls { justify-content: center; }
  .volume-section { width: 120px; justify-self: end; }
}
</style>
