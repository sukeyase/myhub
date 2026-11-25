<template>
  <div class="audio-player-engine" :data-edge-dock="isCompact && !mainbarVisible && (currentAudio || playlist.length) ? 'true' : undefined">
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

    <Teleport :to="mainbarReady ? resolvedMainbarTarget : 'body'" :disabled="!isCompact || !mainbarReady">
  <div class="global-audio-player" :class="{ 'global-audio-player--compact': isCompact }" v-show="currentAudio || playlist.length > 0" @keydown.esc.stop.prevent="closeCompact">
    <button v-if="isCompact && (currentAudio || playlist.length)" ref="compactButton" type="button" class="compact-player-trigger"
            :aria-label="`${audioLabel('title')}: ${currentAudio?.name || ''}`" :title="currentAudio?.name || audioLabel('title')"
            aria-haspopup="dialog" :aria-expanded="compactOpen" aria-controls="compact-audio-panel" @click="toggleCompact">
      <span class="compact-player-cover">
      <img v-if="coverSource(currentAudio?.coverPath)" :src="coverSource(currentAudio?.coverPath)" alt="" @error="markCoverFailed(currentAudio?.coverPath)">
      <AppIcon v-else name="audio" decorative size="20" />
      <span v-if="isPlaying" class="compact-playing-dot" aria-hidden="true" />
      </span>
    </button>
    <Teleport :to="overlayReady ? overlayTarget : 'body'" :disabled="!isCompact || !overlayReady">
    <div v-show="!isCompact || (compactOpen && (currentAudio || playlist.length))" :id="isCompact ? 'compact-audio-panel' : undefined"
         :style="isCompact ? panelPosition : undefined" ref="compactPanel" class="player-presentation" :data-layout="isCompact ? 'mainbar' : 'bottom'" :class="{ 'compact-audio-panel': isCompact, 'global-audio-player--compact': isCompact }"
         :role="isCompact ? 'dialog' : undefined" :aria-label="isCompact ? audioLabel('title') : undefined"
         @keydown.esc.stop.prevent="isCompact ? closeCompact() : closePlaylist()">
      <div v-if="isCompact" class="compact-panel-header">
        <span>{{ audioLabel(isPlaying ? 'nowPlaying' : 'currentTrack') }}</span>
        <button ref="compactClose" type="button" class="control-btn" :aria-label="audioLabel('collapse')" :title="audioLabel('collapse')" @click="closeCompact">
          <AppIcon name="close" decorative size="16" />
        </button>
      </div>
    <!-- Keep the singleton media node mounted before the first playback commits. -->
    <!-- 播放器主体 -->
    <div class="player-main" v-if="isCompact || !isHidden">
      <!-- 音频信息 -->
      <div class="audio-info">
        <div class="audio-thumbnail">
          <img v-if="coverSource(currentAudio?.coverPath)"
               :src="coverSource(currentAudio.coverPath)" @error="markCoverFailed(currentAudio.coverPath)"
               alt=""
               class="thumbnail-img">
          <div v-else class="thumbnail-icon"><AppIcon name="audio" decorative size="22" /></div>
        </div>
        <div class="audio-details">
          <h4 class="audio-title" :title="currentAudio?.name">{{ currentAudio ? currentAudio.name : '无音频' }}</h4>
          <p class="audio-artist" :title="currentAudio?.artist">{{ currentAudio ? (currentAudio.artist || '未知艺术家') : '' }}</p>
        </div>
      </div>

      <!-- 播放控制 -->
      <div class="player-controls">
        <button class="control-btn" @click="previousTrack" :disabled="!canGoPrevious" aria-label="上一首" title="上一首">
          <span class="btn-icon"><AppIcon name="skip-back" decorative size="18" /></span>
        </button>
        <button class="control-btn play-btn" @click="togglePlayPause" :disabled="!currentAudio" :aria-label="isPlaying ? '暂停' : '播放'" :title="isPlaying ? '暂停' : '播放'">
          <span class="btn-icon"><AppIcon :name="isPlaying ? 'pause' : 'play'" decorative size="18" /></span>
        </button>
        <button class="control-btn" @click="nextTrack" :disabled="!canGoNext" aria-label="下一首" title="下一首">
          <span class="btn-icon"><AppIcon name="skip-forward" decorative size="18" /></span>
        </button>
        <button class="control-btn" @click="toggleShuffle" :class="{ active: isShuffled }" :aria-pressed="isShuffled" aria-label="随机播放" title="随机播放">
          <span class="btn-icon"><AppIcon name="shuffle" decorative size="16" /></span>
        </button>
        <button class="control-btn repeat-btn" @click="toggleRepeat" :class="{ active: repeatMode !== 'none' }" :aria-label="repeatLabel" :title="repeatLabel">
          <span class="btn-icon"><AppIcon :name="repeatIcon" decorative size="16" /></span>
          <span v-if="repeatMode === 'one'" class="repeat-one" aria-hidden="true">1</span>
        </button>
      </div>

      <!-- 进度条 -->
      <div class="progress-section">
        <span class="time-display">{{ formatTime(currentTime) }}</span>
        <div class="progress-bar">
          <input class="range-input" type="range" min="0" :max="seekDuration || 1" step="0.1"
                 :value="currentTime" :disabled="!seekDuration" aria-label="播放进度"
                 :aria-valuetext="`${formatTime(currentTime)} / ${formatTime(seekDuration)}`"
                 @input="seekTo" @change="saveSeekProgress">
          <div class="progress-track">
            <div class="progress-fill" :style="{ width: progressPercentage + '%' }"></div>
            <div class="progress-handle" :style="{ left: progressPercentage + '%' }"></div>
          </div>
        </div>
        <span class="time-display">{{ formatTime(duration) }}</span>
      </div>

      <!-- 音量控制 -->
      <div class="volume-section">
        <button class="control-btn" @click="toggleMute" :aria-label="isMuted ? '取消静音' : '静音'" :title="isMuted ? '取消静音' : '静音'">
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
      <button v-if="!isCompact" ref="playlistButton" class="control-btn playlist-btn" @click="togglePlaylist" :class="{ active: showPlaylist }" :aria-expanded="showPlaylist" aria-controls="global-audio-playlist" aria-label="播放列表" title="播放列表">
        <span class="btn-icon"><AppIcon name="clipboard" decorative size="16" /></span>
        <span class="playlist-count" v-if="playlist.length > 0">{{ playlist.length }}</span>
      </button>

      <!-- 隐藏按钮 -->
      <button v-if="!isCompact" ref="hideButton" class="control-btn hide-btn" @click="hidePlayer" title="隐藏播放器" aria-label="隐藏播放器">
        <span class="btn-icon"><AppIcon name="chevron-down" decorative size="16" /></span>
      </button>
    </div>

    <!-- 播放列表 -->
    <div id="global-audio-playlist" class="playlist-panel" v-if="isCompact || (showPlaylist && !isHidden)" @keydown.esc.stop.prevent="isCompact ? closeCompact() : closePlaylist()">
      <div class="playlist-header">
        <h4>播放列表</h4>
        <button v-if="!isCompact" class="btn-close-playlist" @click="closePlaylist" aria-label="关闭"><AppIcon name="close" decorative size="14" /></button>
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
              <img v-if="coverSource(audio.coverPath)"
                   :src="coverSource(audio.coverPath)" @error="markCoverFailed(audio.coverPath)"
                   alt=""
                   class="item-thumbnail-img">
              <span v-else class="item-thumbnail-icon"><AppIcon name="audio" decorative size="18" /></span>
            </span>
            <span class="item-info">
              <span class="item-title" :title="audio.name">{{ audio.name }}</span>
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

    <!-- 显示按钮（当播放器隐藏时显示） -->
    <button type="button" ref="showButton" class="show-player-btn" v-if="isHidden && !isCompact" @click="showPlayer" aria-label="显示播放器">
      <span class="show-btn-content">
        <span class="show-btn-icon"><AppIcon name="audio" decorative size="18" /></span>
        <span class="show-btn-text" v-if="currentAudio">{{ currentAudio.name }}</span>
        <span class="show-btn-text" v-else>音频播放器</span>
        <span class="show-btn-arrow"><AppIcon name="chevron-up" decorative size="16" /></span>
      </span>
    </button>
    </div>
    </Teleport>
  </div>
    </Teleport>
  </div>
</template>

<script>
import { unlockAchievement } from '../utils/achievementUtils'
import AppIcon from './common/AppIcon.vue'
import i18n from '../locales'
import { localCoverUrl } from '../utils/localCoverUrl'
import { positionAudioPanel } from '../utils/audioPlayerPosition'
import saveManager from '../utils/SaveManager'
import { formatDuration } from '../utils/formatters'
import { dispatchAudioPlaybackConfirmed } from '../utils/audioPlaybackConfirmation'
import { resolveResourceAvailability } from '../services/ResourceAvailabilityService'
import { getInsertDriveDialogCoordinator } from '../services/InsertDriveDialogCoordinator'
import { getInsertDriveDialog } from '../services/dialogRegistry'

export default {
  name: 'GlobalAudioPlayer',
  components: { AppIcon },
  props: { mainbarTarget: { type: String, default: '' }, fallbackTarget: { type: String, default: '' }, mainbarVisible: { type: Boolean, default: true }, overlayTarget: { type: String, default: '' } },
  data() {
    return {
      playerLayout: 'mainbar',
      overlayReady: false,
      mainbarReady: false,
      resolvedMainbarTarget: '',
      panelPosition: {},
      compactOpen: false,
      failedCovers: {},
      layoutRevision: 0,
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
      playbackActivationPending: false,
      playbackActivationPlayingObserved: false,
      playbackActivationPlayingObservedSource: '',
      playbackSequence: 0,
      acceptedPlayback: 0,
      mediaCommitTail: Promise.resolve(),
      playbackProgressSession: null,
      playbackProgressRead: null,
      playbackProgressOwnerGeneration: 0,
      playbackProgressOwner: null,
      playbackProgressStartingOwner: null,
      playbackProgressPendingOwner: null,
      playbackProgressTerminalOwners: [],
      playbackReset: 0,
      listeners: []
    }
  },
  computed: {
    isCompact() { return this.playerLayout !== 'bottom' && !!this.mainbarTarget },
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
  watch: {
    mainbarVisible() { this.relocateCompactEntry() },
    mainbarTarget() { this.relocateCompactEntry() },
    fallbackTarget() { this.relocateCompactEntry() },
    isCompact() { this.compactOpen = false; this.isHidden = false; this.showPlaylist = false },
    currentAudio() { if (!this.currentAudio && !this.playlist.length) this.closeCompact() }
  },
  methods: {
    relocateCompactEntry() {
      const hadFocus = this.$refs.compactButton === document.activeElement || this.$refs.compactPanel?.contains(document.activeElement)
      this.closeCompact(false)
      this.mainbarReady = false
      this.$nextTick(() => {
        if (!this._layoutAlive) return
        const target = this.mainbarVisible ? this.mainbarTarget : this.fallbackTarget
        this.resolvedMainbarTarget = target && document.querySelector(target) ? target : this.fallbackTarget
        this.mainbarReady = !!this.resolvedMainbarTarget && !!document.querySelector(this.resolvedMainbarTarget)
        if (hadFocus) this.$nextTick(() => this.$refs.compactButton?.focus())
      })
    },
    positionCompact() {
      if (!this.compactOpen || !this.isCompact || !this.$refs.compactButton || !this.$refs.compactPanel) return
      const viewport = window.visualViewport
      this.panelPosition = positionAudioPanel(this.$refs.compactButton.getBoundingClientRect(), this.$refs.compactPanel.getBoundingClientRect(), {
        width: viewport?.width || window.innerWidth,
        height: viewport?.height || window.innerHeight,
        left: viewport?.offsetLeft || 0,
        top: viewport?.offsetTop || 0,
      })
    },
    audioLabel(key) { return i18n.global.t(`settings.audioPlayer.${key}`) },
    coverSource(path) { return path && !this.failedCovers[path] ? localCoverUrl(path) : '' },
    markCoverFailed(path) { if (path) this.failedCovers[path] = true },
    toggleCompact() {
      if (this.compactOpen) return this.closeCompact()
      this.compactOpen = true
      this.$nextTick(() => { this.positionCompact(); this.$refs.compactClose?.focus() })
    },
    closeCompact(restoreFocus = true) {
      if (!this.compactOpen) return
      this.compactOpen = false
      if (restoreFocus) this.$nextTick(() => this.$refs.compactButton?.focus())
    },
    onOutsidePointer(event) {
      if (this.compactOpen && !this.$refs.compactPanel?.contains(event.target) && !this.$refs.compactButton?.contains(event.target)) this.closeCompact(false)
    },
    onOutsideFocus(event) {
      if (this.compactOpen && !this.$refs.compactPanel?.contains(event.target) && !this.$refs.compactButton?.contains(event.target)) this.closeCompact(false)
    },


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
        if (await doPlay(r2.resolvedPath) === false) throw new Error('PLAY_SUPERSEDED')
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
      const sequence = ++this.playbackSequence
      const binding = audio.storageBinding || null
      const res = await resolveResourceAvailability(binding, audio.filePath, false)
      if (sequence < this.acceptedPlayback) return false

      const doPlay = resolvedPath => this.playResolvedPath(audio, -1, resolvedPath, sequence, true)
      if (res.success && res.status === 'AVAILABLE') {
        try {
          return await doPlay(res.resolvedPath)
        } catch (e) {
          if (sequence === this.acceptedPlayback) this.showNotification('play failed', '')
          throw e
        }
      }
      if (res.status === 'DRIVE_NOT_CONNECTED' || res.status === 'BINDING_UNRELIABLE') {
        return this._handleDriveDialog(res, binding, audio, 'audio:' + audio.id, doPlay)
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

    async playResolvedPath(candidate, candidateIndex, resolvedPath, sequence = ++this.playbackSequence, addToQueue = false, requireQueueMembership = false) {
      if (sequence < this.acceptedPlayback) return false
      this.acceptedPlayback = sequence

      const tempAudio = new Audio()
      let audioUrl
      try {
        audioUrl = await this.getAudioUrl(resolvedPath)
        if (sequence !== this.acceptedPlayback) return false
        await this.waitForMediaReady(tempAudio, audioUrl)
      } catch {
        if (sequence !== this.acceptedPlayback) return false
        throw new Error('PLAY_FAILED')
      } finally {
        try { tempAudio.pause() } catch (_) {}
        tempAudio.src = ''
        if (typeof tempAudio.load === 'function') { try { tempAudio.load() } catch (_) {} }
      }

      // Only one transaction can switch or restore the actual media element.
      const commit = this.mediaCommitTail.then(() => {
        if (sequence !== this.acceptedPlayback) return false
        return this.commitAudioSource(candidate, candidateIndex, audioUrl, sequence, addToQueue, requireQueueMembership)
      })
      this.mediaCommitTail = commit.catch(() => {})
      return commit
    },

    async readAudioPlaybackProgress(audio) {
      const resourceId = typeof audio?.id === 'string' ? audio.id.trim() : ''
      const api = window.electronAPI
      if (!resourceId || typeof api?.readPlayback !== 'function') return null

      let timer
      const timeout = Symbol('playback-progress-timeout')
      let request
      try {
        request = Promise.resolve(api.readPlayback({ resourceType: 'audio', resourceId }))
      } catch {
        return null
      }
      const result = await Promise.race([
        request.catch(() => null),
        new Promise(resolve => { timer = window.setTimeout(() => resolve(timeout), 900) }),
      ])
      window.clearTimeout(timer)

      if (result === timeout || !result?.ok) return null

      const candidateProgress = result.progress
      return candidateProgress &&
        Number.isFinite(candidateProgress.positionMs) && candidateProgress.positionMs >= 0 &&
        Number.isFinite(candidateProgress.durationMs) && candidateProgress.durationMs >= 0 &&
        typeof candidateProgress.completed === 'boolean'
        ? candidateProgress
        : null
    },

    async beginAudioPlaybackProgress(resourceId, progress = null, ownerGeneration = 0) {
      const api = window.electronAPI
      if (!resourceId || typeof api?.beginPlayback !== 'function') return null

      let request
      try {
        request = Promise.resolve(api.beginPlayback({ resourceType: 'audio', resourceId }))
      } catch {
        return null
      }
      const result = await request.catch(() => null)
      if (!result?.ok || typeof result.lease !== 'string' || !result.lease) return null

      return {
        resourceId,
        ownerGeneration,
        lease: result.lease,
        sequence: 0,
        lastWriteAtMs: Date.now(),
        lastPositionMs: progress?.positionMs ?? 0,
        lastDurationMs: progress?.durationMs ?? 0,
        completed: false,
        closed: false,
        tail: Promise.resolve(),
        progress,
      }
    },

    isPlaybackProgressOwnerCurrent(owner) {
      const media = this.$refs.audioElement
      return Boolean(owner && this.playbackProgressOwner?.generation === owner.generation &&
        this.playbackProgressOwner?.resourceId === owner.resourceId &&
        this.playbackProgressOwner?.source === owner.source &&
        this.currentAudio?.id === owner.resourceId && media?.src === owner.source)
    },

    queuePlaybackProgressPendingOwner(owner) {
      const existing = this.playbackProgressPendingOwner
      if (existing && existing.generation !== owner.generation && existing.terminalDisposition &&
          !this.playbackProgressTerminalOwners.some(candidate => candidate.generation === existing.generation)) {
        this.playbackProgressTerminalOwners.push(existing)
      }
      this.playbackProgressPendingOwner = owner
    },

    async activateAudioPlaybackProgress(owner) {
      if (!owner || this.playbackProgressSession?.ownerGeneration === owner.generation) return
      if (!this.isPlaybackProgressOwnerCurrent(owner) && !owner.terminalDisposition) return
      if (owner.terminalDisposition) {
        this.playbackProgressTerminalOwners = this.playbackProgressTerminalOwners
          .filter(candidate => candidate.generation !== owner.generation)
      }
      if (this.playbackProgressStartingOwner) {
        if (this.playbackProgressStartingOwner.generation !== owner.generation) {
          this.queuePlaybackProgressPendingOwner(owner)
        }
        return
      }
      this.playbackProgressStartingOwner = owner
      try {
        const session = await this.beginAudioPlaybackProgress(owner.resourceId, owner.progress, owner.generation)
        if (!session) return
        const terminal = owner.terminalDisposition
        if (terminal?.kind === 'error') {
          this.retirePlaybackProgressOwner(owner)
          await this.closeOrphanPlaybackLease({ ok: true, lease: session.lease })
          return
        }
        if (terminal?.kind === 'ended') {
          this.retirePlaybackProgressOwner(owner)
          await this.finishPlaybackProgressSession(session, 0, terminal.durationSeconds, true)
          return
        }
        if (!this._layoutAlive || !this.isPlaybackProgressOwnerCurrent(owner)) {
          await this.closeOrphanPlaybackLease({ ok: true, lease: session.lease })
          return
        }
        this.playbackProgressSession = session
        this.playbackProgressRead = null
        // First checkpoint is captured only after the native `playing` event
        // and lease acceptance, so failed or metadata-only opens never write.
        void this.persistCurrentPlaybackProgress(true, false)
      } finally {
        if (this.playbackProgressStartingOwner?.generation === owner.generation) {
          this.playbackProgressStartingOwner = null
        }
        const terminalOwner = this.playbackProgressTerminalOwners.shift()
        if (terminalOwner) {
          void this.activateAudioPlaybackProgress(terminalOwner)
          return
        }
        const pendingOwner = this.playbackProgressPendingOwner
        if (pendingOwner) {
          this.playbackProgressPendingOwner = null
          if (this.isPlaybackProgressOwnerCurrent(pendingOwner)) void this.activateAudioPlaybackProgress(pendingOwner)
        }
      }
    },

    retirePlaybackProgressOwner(owner) {
      if (this.playbackProgressOwner?.generation !== owner?.generation) return
      this.playbackProgressOwnerGeneration += 1
      this.playbackProgressOwner = null
      this.playbackProgressRead = null
      this.playbackProgressTerminalOwners = this.playbackProgressTerminalOwners
        .filter(candidate => candidate.generation !== owner.generation)
      if (this.playbackProgressPendingOwner?.generation === owner.generation) this.playbackProgressPendingOwner = null
    },

    closeOrphanPlaybackLease(result) {
      const api = window.electronAPI
      if (!result?.ok || typeof result.lease !== 'string' || !result.lease || typeof api?.closePlayback !== 'function') return Promise.resolve()
      return Promise.resolve(api.closePlayback({ lease: result.lease })).catch(() => {})
    },

    resumePositionSeconds(session, media, override) {
      const progress = override ?? session?.progress
      if (!progress || progress.completed || progress.positionMs <= 0) return 0
      const durationMs = Number.isFinite(media?.duration) && media.duration > 0
        ? Math.round(media.duration * 1000)
        : progress.durationMs
      if (durationMs <= 0 || progress.positionMs > durationMs) return 0
      return Math.min(progress.positionMs, durationMs) / 1000
    },

    enqueuePlaybackProgressUpdate(session, positionMs, durationMs, completed) {
      const updatePlayback = window.electronAPI?.updatePlayback
      if (session.closed || typeof updatePlayback !== 'function') return Promise.resolve()
      const payload = {
        lease: session.lease,
        sequence: ++session.sequence,
        positionMs,
        durationMs,
        completed,
      }
      session.lastPositionMs = positionMs
      session.lastWriteAtMs = Date.now()
      session.completed = completed
      const pending = session.tail.catch(() => {}).then(() => updatePlayback(payload)).catch(() => {})
      session.tail = pending
      return pending
    },

    persistCurrentPlaybackProgress(force = false, completed = false, positionSeconds) {
      const session = this.playbackProgressSession
      const audioElement = this.$refs.audioElement
      if (!session || session.closed || !audioElement || this.currentAudio?.id !== session.resourceId ||
          this.playbackProgressOwner?.generation !== session.ownerGeneration) return Promise.resolve()
      const rawPosition = positionSeconds === undefined ? audioElement.currentTime : positionSeconds
      if (!completed && (!Number.isFinite(rawPosition) || rawPosition < 0)) return Promise.resolve()
      const positionMs = completed ? 0 : Math.max(0, Math.round(rawPosition * 1000))
      const nativeDuration = Number.isFinite(audioElement.duration) && audioElement.duration > 0
        ? Math.round(audioElement.duration * 1000)
        : Number.isFinite(this.duration) && this.duration > 0 ? Math.round(this.duration * 1000) : session.lastDurationMs
      const durationMs = Math.max(0, nativeDuration || 0)
      if (!durationMs || positionMs > durationMs) return Promise.resolve()
      const now = Date.now()
      if (!force && (now - session.lastWriteAtMs < 10_000 || positionMs === session.lastPositionMs)) return Promise.resolve()
      return this.enqueuePlaybackProgressUpdate(session, positionMs, durationMs, completed)
    },

    async flushPlaybackProgressForExit(waitMs = 400) {
      const session = this.playbackProgressSession
      if (!session || session.closed) return true
      void this.persistCurrentPlaybackProgress(true)
      const tail = session.tail
      let timer
      const timeout = new Promise(resolve => {
        timer = window.setTimeout(() => resolve(false), Math.max(0, waitMs))
      })
      const flushed = await Promise.race([tail.then(() => true, () => true), timeout])
      window.clearTimeout(timer)
      return flushed
    },

    finishPlaybackProgressSession(session, positionSeconds, durationSeconds, completed = false, options = {}) {
      if (!session || session.closed) return session?.tail ?? Promise.resolve()
      const finalCompleted = completed || session.completed
      const hasPosition = Number.isFinite(positionSeconds) && positionSeconds >= 0
      const finalPositionSeconds = finalCompleted ? 0 : positionSeconds
      const finalDurationMs = Number.isFinite(durationSeconds) && durationSeconds > 0
        ? Math.round(durationSeconds * 1000)
        : session.lastDurationMs || session.progress?.durationMs || 0
      const shouldPreserveCheckpoint = options.preserveLastOnInvalidPosition && (!hasPosition || positionSeconds === 0)
      if (!session.completed && !shouldPreserveCheckpoint && hasPosition && finalDurationMs > 0) {
        const positionMs = finalCompleted ? 0 : Math.round(finalPositionSeconds * 1000)
        if (positionMs <= finalDurationMs) {
          session.lastDurationMs = finalDurationMs
          void this.enqueuePlaybackProgressUpdate(session, positionMs, finalDurationMs, finalCompleted)
        }
      }
      session.closed = true
      const closePlayback = window.electronAPI?.closePlayback
      if (typeof closePlayback === 'function') {
        const pending = session.tail.catch(() => {}).then(() => closePlayback({ lease: session.lease })).catch(() => {})
        session.tail = pending
      }
      return session.tail
    },

    closeUnacceptedPlaybackProgressSession(session) {
      if (!session || session.closed) return Promise.resolve()
      // The candidate never became active, so close its lease without writing
      // a fabricated zero position or duration.
      session.completed = true
      return this.finishPlaybackProgressSession(session, NaN, NaN, false)
    },

    restorePreviousPlaybackProgress(audio, oldSrc, reset) {
      if (!oldSrc || !audio || reset !== this.playbackReset) return
      // The restored source keeps its in-memory position; a new lease is only
      // acquired if native playback emits `playing` after restoration.
    },

    async commitAudioSource(candidate, candidateIndex, audioUrl, sequence, addToQueue, requireQueueMembership = false) {
      const reset = this.playbackReset
      const oldIsPlaying = this.isPlaying
      const realEl = this.$refs.audioElement
      const oldSrc = realEl.src
      const oldTime = realEl.currentTime || 0
      const oldDuration = Number.isFinite(realEl.duration) && realEl.duration > 0 ? realEl.duration : this.duration
      const oldPaused = realEl.paused
      const oldCurrentAudio = this.currentAudio
      const oldProgressSession = this.playbackProgressSession
      const oldProgressOwner = this.playbackProgressOwner
      const sameResourceResume = oldProgressSession && oldCurrentAudio &&
        typeof candidate?.id === 'string' && candidate.id === oldProgressSession.resourceId
        ? { positionMs: oldProgressSession.completed ? 0 : Math.max(0, Math.round(oldTime * 1000)), durationMs: Math.max(0, Math.round(oldDuration * 1000)), completed: oldProgressSession.completed }
        : null
      let candidateProgress = null
      const isCurrent = () => sequence === this.acceptedPlayback &&
        (addToQueue || !requireQueueMembership || this.playlist[candidateIndex] === candidate)
      try {
        if (!isCurrent()) return false
        this.playbackProgressOwnerGeneration += 1
        this.playbackProgressOwner = null
        this.playbackProgressRead = null
        this.playbackActivationPending = true
        this.playbackActivationPlayingObserved = false
        this.playbackActivationPlayingObservedSource = ''
        this.playbackProgressSession = null
        if (oldProgressSession) {
          void this.finishPlaybackProgressSession(oldProgressSession, oldTime, oldDuration, oldProgressSession.completed)
        }
        realEl.volume = this.isMuted ? 0 : this.volume
        await this.waitForMediaReady(realEl, audioUrl)
        if (!isCurrent()) {
          await this.restoreAudioSource(realEl, oldSrc, oldTime, oldPaused, oldIsPlaying, reset)
          this.restorePlaybackProgressOwner(oldCurrentAudio, oldSrc, oldProgressOwner)
          this.playbackActivationPending = false
          this.startObservedRestoredPlayback()
          return false
        }

        candidateProgress = await this.readAudioPlaybackProgress(candidate)
        if (!isCurrent()) {
          await this.restoreAudioSource(realEl, oldSrc, oldTime, oldPaused, oldIsPlaying, reset)
          this.restorePlaybackProgressOwner(oldCurrentAudio, oldSrc, oldProgressOwner)
          this.playbackActivationPending = false
          this.startObservedRestoredPlayback()
          return false
        }
        const resumePosition = this.resumePositionSeconds({ progress: candidateProgress }, realEl, sameResourceResume)
        if (resumePosition > 0) {
          try { realEl.currentTime = resumePosition } catch { /* A missing seek point does not prevent playback. */ }
        }
        await realEl.play()
        if (!isCurrent()) {
          await this.restoreAudioSource(realEl, oldSrc, oldTime, oldPaused, oldIsPlaying, reset)
          this.restorePlaybackProgressOwner(oldCurrentAudio, oldSrc, oldProgressOwner)
          this.playbackActivationPending = false
          this.startObservedRestoredPlayback()
          return false
        }
      } catch {
        this.playbackProgressSession = null
        await this.restoreAudioSource(realEl, oldSrc, oldTime, oldPaused, oldIsPlaying, reset)
        this.restorePlaybackProgressOwner(oldCurrentAudio, oldSrc, oldProgressOwner)
        this.playbackActivationPending = false
        this.startObservedRestoredPlayback()
        if (!isCurrent()) return false
        throw new Error('PLAY_FAILED')
      }

      const queueIndex = this.playlist.findIndex(item => item.id === candidate.id)
      if (addToQueue && queueIndex === -1) {
        this.currentIndex = this.playlist.length
        this.playlist.push(candidate)
      } else {
        this.currentIndex = queueIndex === -1 ? candidateIndex : queueIndex
      }
      this.currentAudio = candidate
      const resourceId = typeof candidate?.id === 'string' ? candidate.id.trim() : ''
      const owner = resourceId ? {
        resourceId,
        source: realEl.src,
        generation: this.playbackProgressOwnerGeneration,
        progress: candidateProgress,
        terminalDisposition: null,
      } : null
      this.playbackProgressOwner = owner
      this.playbackProgressRead = owner
      this.playbackActivationPending = false
      this.isPlaying = true
      if (this.playbackActivationPlayingObserved && this.playbackActivationPlayingObservedSource === realEl.src && owner) {
        void this.activateAudioPlaybackProgress(owner)
      }
      this.playbackActivationPlayingObserved = false
      this.playbackActivationPlayingObservedSource = ''
      dispatchAudioPlaybackConfirmed(candidate.activityRequestId || null)
      this.checkNocturneAchievement()
      if (addToQueue) this.$emit('audio-started', candidate)
      return true
    },

    startObservedRestoredPlayback() {
      const observed = this.playbackActivationPlayingObserved
      const observedSource = this.playbackActivationPlayingObservedSource
      this.playbackActivationPlayingObserved = false
      this.playbackActivationPlayingObservedSource = ''
      const media = this.$refs.audioElement
      const owner = this.playbackProgressOwner
      if (observed && owner && observedSource === owner.source && media?.src === owner.source && !media.paused) {
        void this.activateAudioPlaybackProgress(owner)
      }
    },

    restorePlaybackProgressOwner(audio, source, previousOwner) {
      const resourceId = typeof audio?.id === 'string' ? audio.id.trim() : ''
      if (!resourceId || !source || this.currentAudio?.id !== resourceId || this.$refs.audioElement?.src !== source) {
        this.playbackProgressOwner = null
        this.playbackProgressRead = null
        return
      }
      const owner = {
        resourceId,
        source,
        generation: ++this.playbackProgressOwnerGeneration,
        progress: previousOwner?.resourceId === resourceId ? previousOwner.progress : null,
        terminalDisposition: null,
      }
      this.playbackProgressOwner = owner
      this.playbackProgressRead = owner
    },

    createFreshPlaybackProgressOwner(resourceId, source) {
      const owner = {
        resourceId,
        source,
        generation: ++this.playbackProgressOwnerGeneration,
        progress: null,
        terminalDisposition: null,
      }
      this.playbackProgressOwner = owner
      this.playbackProgressRead = owner
      return owner
    },

    async restoreAudioSource(realEl, oldSrc, oldTime, oldPaused, oldIsPlaying, reset) {
      if (reset !== this.playbackReset) return
      if (oldSrc) {
        try { await this.waitForMediaReady(realEl, oldSrc) } catch (_) {}
      } else {
        realEl.src = oldSrc
      }
      if (reset !== this.playbackReset) return
      realEl.currentTime = oldTime
      if (oldPaused) realEl.pause()
      else { try { await realEl.play() } catch (_) {} }
      if (reset === this.playbackReset) this.isPlaying = oldIsPlaying
    },

    async playQueuedTrack(candidate, candidateIndex, resourceKey) {
      const sequence = ++this.playbackSequence
      const requireQueueMembership = this.playlist[candidateIndex] === candidate
      const binding = candidate.storageBinding || null
      const res = await resolveResourceAvailability(binding, candidate.filePath, false)
      if (sequence < this.acceptedPlayback) return false
      const doPlay = resolvedPath => this.playResolvedPath(candidate, candidateIndex, resolvedPath, sequence, false, requireQueueMembership)
      if (res.success && res.status === 'AVAILABLE') {
        if (await doPlay(res.resolvedPath) === false) return false
        return
      }
      if (res.status === 'DRIVE_NOT_CONNECTED' || res.status === 'BINDING_UNRELIABLE') {
        return this._handleDriveDialog(res, binding, candidate, resourceKey, doPlay)
      }
      throw new Error(res.status || 'UNAVAILABLE')
    },

    async attemptTrackChange(candidateIndex) {
      if (candidateIndex < 0 || candidateIndex >= this.playlist.length) throw new Error('bad index')
      const candidate = this.playlist[candidateIndex]
      return this.playQueuedTrack(candidate, candidateIndex, 'audio:' + (candidate.id || candidateIndex))
    },

    async loadAndPlay() {
      const candidate = this.currentAudio
      if (!candidate) return
      return this.playQueuedTrack(candidate, Math.max(0, this.currentIndex), 'audio:' + candidate.id)
    },

    async togglePlayPause() {
      const audioElement = this.$refs.audioElement
      if (!this.currentAudio || !audioElement) return

      try {
        if (this.isPlaying) audioElement.pause()
        else if (audioElement.src) await audioElement.play()
        else await this.loadAndPlay()
      } catch (_) {
        // Media events own playback state; failed play requests are contained here.
      }
    },

    async previousTrack() {
      if (!this.canGoPrevious) return
      let index = this.currentIndex - 1
      if (index < 0 && this.repeatMode === 'all') index = this.playlist.length - 1
      if (index < 0 || index >= this.playlist.length) return

      try {
        await this.attemptTrackChange(index)
      } catch (_) {
        // The existing playback transaction restores the prior source on failure.
      }
    },

    async nextTrack() {
      if (!this.canGoNext) return
      let index = this.currentIndex + 1
      if (index >= this.playlist.length && this.repeatMode === 'all') index = 0
      if (index < 0 || index >= this.playlist.length) return

      try {
        await this.attemptTrackChange(index)
      } catch (_) {
        // The existing playback transaction restores the prior source on failure.
      }
    },

    async playTrack(index) {
      if (!Number.isInteger(index) || index < 0 || index >= this.playlist.length) return
      try {
        await this.attemptTrackChange(index)
      } catch (_) {
        // The existing playback transaction restores the prior source on failure.
      }
    },

    addToPlaylist(audio) {
      if (!audio || this.playlist.some(item => item.id === audio.id)) return
      this.playlist.push(audio)
    },

    async removeFromPlaylist(index) {
      if (!Number.isInteger(index) || index < 0 || index >= this.playlist.length) return

      const list = this.playlist
      const removedAudio = list[index]
      const oldCurrentAudio = this.currentAudio
      const removesCurrent = removedAudio === oldCurrentAudio

      if (!removesCurrent) {
        list.splice(index, 1)
        const currentIndex = oldCurrentAudio ? list.indexOf(oldCurrentAudio) : -1
        if (currentIndex >= 0) this.currentIndex = currentIndex
        else if (index < this.currentIndex) this.currentIndex -= 1
        if (list.length === 0) this.clearPlaylist()
        return
      }

      if (list.length === 1) {
        this.clearPlaylist()
        return
      }

      const replacementIndex = index < list.length - 1 ? index + 1 : index - 1
      const replacement = list[replacementIndex]
      let accepted = false
      try {
        accepted = (await this.attemptTrackChange(replacementIndex)) !== false
      } catch (_) {
        accepted = false
      }

      if (!accepted || this.playlist !== list || list[index] !== removedAudio ||
          list[replacementIndex] !== replacement || this.currentAudio !== replacement) return

      list.splice(index, 1)
      this.currentIndex = list.indexOf(replacement)
    },

    clearPlaylist() {
      const progressSession = this.playbackProgressSession
      this.playbackProgressSession = null
      if (progressSession) {
        const audioElement = this.$refs.audioElement
        void this.finishPlaybackProgressSession(
          progressSession,
          audioElement?.currentTime ?? this.currentTime,
          audioElement?.duration ?? this.duration,
          progressSession.completed,
        )
      }
      this.invalidatePlayback()
      this.playlist = []
      this.currentIndex = -1
      this.currentAudio = null
      this.isPlaying = false
      const audioElement = this.$refs.audioElement
      if (audioElement) {
        try {
          audioElement.pause()
          audioElement.removeAttribute('src')
          if (typeof audioElement.load === 'function') audioElement.load()
        } catch (_) {
          // Queue clearing remains complete even if the browser rejects a media reset.
        }
      }
    },

    invalidatePlayback() {
      this.acceptedPlayback = ++this.playbackSequence
      this.playbackReset++
    },

    toggleShuffle() {
      this.isShuffled = !this.isShuffled
      if (this.isShuffled) {
        this.shufflePlaylist()
      }
    },

    shufflePlaylist() {
      const currentAudio = this.currentAudio
      const shuffled = this.playlist.slice()

      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
      }

      if (currentAudio) {
        const currentPosition = shuffled.indexOf(currentAudio)
        if (currentPosition > 0) {
          [shuffled[0], shuffled[currentPosition]] = [shuffled[currentPosition], shuffled[0]]
        }
        if (currentPosition >= 0) this.currentIndex = 0
      }

      this.playlist = shuffled
    },

    toggleRepeat() {
      this.repeatMode = this.repeatMode === 'none' ? 'one'
        : this.repeatMode === 'one' ? 'all' : 'none'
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

    saveSeekProgress() {
      void this.persistCurrentPlaybackProgress(true)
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
        void this.persistCurrentPlaybackProgress()
      }
    },

    async onTrackEnded() {
      if (!this.currentAudio) return

      const audioElement = this.$refs.audioElement
      const durationSeconds = audioElement?.duration ?? this.duration
      const owner = this.playbackProgressOwner
      const startingOwner = this.playbackProgressStartingOwner
      const pendingOwner = this.playbackProgressPendingOwner
      const progressStartOutstanding = startingOwner?.generation === owner?.generation || pendingOwner?.generation === owner?.generation
      if (!this.playbackProgressSession && owner && progressStartOutstanding) {
        owner.terminalDisposition = { kind: 'ended', durationSeconds }
      }
      if (audioElement) audioElement.currentTime = 0
      this.currentTime = 0
      const repeatsCurrent = this.repeatMode === 'one' || (this.repeatMode === 'all' && this.playlist.length === 1)
      if (repeatsCurrent) {
        void this.persistCurrentPlaybackProgress(true, true, 0)
      } else {
        const session = this.playbackProgressSession
        this.playbackProgressSession = null
        if (session) void this.finishPlaybackProgressSession(session, 0, audioElement?.duration ?? this.duration, true)
      }

      if (this.repeatMode === 'one') {
        if (audioElement) {
          try {
            await audioElement.play()
          } catch (_) {
            // A rejected replay request must not escape the ended event handler.
          }
        }
      } else if (this.repeatMode === 'all' || this.currentIndex < this.playlist.length - 1) {
        try {
          await this.nextTrack()
        } catch (_) {
          // Track-change failures are contained by the existing playback transaction.
        }
      } else {
        this.isPlaying = false
        this.$emit('playlist-ended')
      }
    },

    onAudioError(event) {
      console.error('❌ 音频播放错误:', event)
      this.isPlaying = false
      const session = this.playbackProgressSession
      const owner = this.playbackProgressOwner
      const startingOwner = this.playbackProgressStartingOwner
      const pendingOwner = this.playbackProgressPendingOwner
      const progressStartOutstanding = startingOwner?.generation === owner?.generation || pendingOwner?.generation === owner?.generation
      if (owner && progressStartOutstanding && !session) {
        owner.terminalDisposition = { kind: 'error' }
      } else if (owner) {
        if (session?.ownerGeneration === owner.generation) owner.terminalDisposition = { kind: 'error' }
        this.retirePlaybackProgressOwner(owner)
      }
      this.playbackProgressSession = null
      if (session) {
        const audioElement = this.$refs.audioElement
        void this.finishPlaybackProgressSession(
          session,
          audioElement?.currentTime ?? this.currentTime,
          audioElement?.duration ?? this.duration,
          false,
          { preserveLastOnInvalidPosition: true },
        )
      }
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
      if (this.playbackActivationPending) {
        this.playbackActivationPlayingObserved = true
        this.playbackActivationPlayingObservedSource = this.$refs.audioElement?.src || ''
        return
      }
      const session = this.playbackProgressSession
      if (session?.completed) {
        void this.persistCurrentPlaybackProgress(true, false)
        return
      }
      const audioElement = this.$refs.audioElement
      const resourceId = typeof this.currentAudio?.id === 'string' ? this.currentAudio.id.trim() : ''
      if (!session && resourceId && audioElement?.src) {
        let owner = this.playbackProgressOwner
        if (owner?.terminalDisposition) {
          if (this.playbackProgressPendingOwner?.generation === owner.generation &&
              !this.playbackProgressTerminalOwners.some(candidate => candidate.generation === owner.generation)) {
            this.playbackProgressTerminalOwners.push(owner)
          }
          owner = this.createFreshPlaybackProgressOwner(resourceId, audioElement.src)
          if (this.playbackProgressStartingOwner) this.queuePlaybackProgressPendingOwner(owner)
          else void this.activateAudioPlaybackProgress(owner).catch(() => {})
          return
        }
        if (!owner || owner.resourceId !== resourceId || owner.source !== audioElement.src) {
          owner = this.createFreshPlaybackProgressOwner(resourceId, audioElement.src)
        }
        void this.activateAudioPlaybackProgress(owner).catch(() => {})
      }
    },

    onPause() {
      this.isPlaying = false
      if (!this.$refs.audioElement?.error) void this.persistCurrentPlaybackProgress(true)
      console.log('⏸️ 音频暂停')
    },

    onWindowPageHide() {
      const session = this.playbackProgressSession
      if (!session) return
      this.playbackProgressSession = null
      const audioElement = this.$refs.audioElement
      void this.finishPlaybackProgressSession(
        session,
        audioElement?.currentTime ?? this.currentTime,
        audioElement?.duration ?? this.duration,
        session.completed,
      )
    },

    async getAudioUrl(filePath) {
      if (!filePath) return ''

      const electron = window.electronAPI
      // The HTTP development window cannot load local file URLs.
      const needsDataUrl = /^https?:$/.test(window.location.protocol) && electron?.readFileAsDataUrl
      try {
        if (!needsDataUrl && electron?.getFileUrl) {
          const result = await electron.getFileUrl(filePath)
          if (result?.success && result.url) return result.url
        }
      } catch (error) {
        console.error('获取音频URL失败:', error)
      }

      if (electron?.readFileAsDataUrl) {
        try {
          const dataUrl = await electron.readFileAsDataUrl(filePath)
          if (dataUrl) return dataUrl
        } catch (error) {
          console.error('读取音频失败:', error)
        }
      }
      return localCoverUrl(filePath)
    },

    getThumbnailUrl(thumbnailPath) {
      return localCoverUrl(thumbnailPath)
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
        const currentHour = new Date().getHours()
        if (currentHour >= 1 && currentHour < 6) {
          await unlockAchievement('nocturne')
        }
      } catch (_) {
        // Achievement storage failures do not escape the playback flow.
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
      { event: 'global-clear-playlist', handler: () => this.clearPlaylist() },
      { event: 'audio-player-layout-changed', handler: (event) => { this.layoutRevision++; this.playerLayout = event.detail === 'bottom' ? 'bottom' : 'mainbar' } }
    ]

    this.listeners.forEach(({ event, handler }) => {
      window.addEventListener(event, handler)
    })

    this._layoutAlive = true
    this.$nextTick(() => {
      if (!this._layoutAlive) return
      this.relocateCompactEntry()
      this.overlayReady = !!this.overlayTarget && !!document.querySelector(this.overlayTarget)
    })
    const revision = this.layoutRevision
    saveManager.loadSettings().then(settings => {
      if (this._layoutAlive && revision === this.layoutRevision) this.playerLayout = settings?.audioPlayerLayout === 'bottom' ? 'bottom' : 'mainbar'
    }).catch(() => {})
    window.addEventListener('resize', this.positionCompact)
    window.visualViewport?.addEventListener('resize', this.positionCompact)
    window.visualViewport?.addEventListener('scroll', this.positionCompact)
    if (typeof ResizeObserver !== 'undefined') {
      this._panelObserver = new ResizeObserver(() => this.positionCompact())
      this._panelObserver.observe(this.$refs.compactPanel)
    }
    document.addEventListener('pointerdown', this.onOutsidePointer)
    document.addEventListener('focusin', this.onOutsideFocus)
    window.addEventListener('pagehide', this.onWindowPageHide)
    console.log('🎵 全局音频播放器已初始化')
  },

  beforeUnmount() {
    this.onWindowPageHide()
    this.invalidatePlayback()
    this._layoutAlive = false
    window.removeEventListener('resize', this.positionCompact)
    window.visualViewport?.removeEventListener('resize', this.positionCompact)
    window.visualViewport?.removeEventListener('scroll', this.positionCompact)
    this._panelObserver?.disconnect()
    document.removeEventListener('pointerdown', this.onOutsidePointer)
    document.removeEventListener('focusin', this.onOutsideFocus)
    window.removeEventListener('pagehide', this.onWindowPageHide)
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
/* One playback surface; available inline size determines control placement. */
.audio-player-engine > audio { display: none; }
.global-audio-player {
  position: relative;
  flex: 0 0 auto;
  width: 100%;
  left: auto;
  right: auto;
  min-width: 0;
  container: audio-player / inline-size;
  color: var(--text-primary);
  background: var(--surface-content-background, var(--bg-secondary));
  border-top: 1px solid var(--surface-border-color, var(--border-color));
  font-family: var(--font-family-base);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
}
.player-presentation { min-width: 0; }
.player-main {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 8px 16px;
}
.audio-info {
  grid-area: info;
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 0 1 230px;
  min-width: 0;
}
.audio-thumbnail {
  display: grid;
  place-items: center;
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  overflow: hidden;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-lg);
  background: var(--action-secondary-bg, var(--bg-secondary));
  color: var(--color-primary);
}
.thumbnail-img { width: 100%; height: 100%; object-fit: cover; }
.thumbnail-icon { display: grid; place-items: center; width: 100%; height: 100%; }
.audio-details { flex: 1 1 auto; min-width: 0; }
.audio-title { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-primary); font-size: var(--font-size-base); font-weight: var(--font-weight-semibold); line-height: 1.4; }
.audio-artist { margin: 3px 0 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-secondary); font-size: var(--font-size-sm); line-height: 1.4; }
.player-controls {
  grid-area: controls;
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 4px;
}
.control-btn, .btn-close-playlist, .btn-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  cursor: pointer;
  transition: color var(--duration-fast, 120ms) ease, background-color var(--duration-fast, 120ms) ease, border-color var(--duration-fast, 120ms) ease;
}
.control-btn:hover:not(:disabled), .btn-close-playlist:hover, .btn-remove:hover { color: var(--text-primary); background: var(--action-secondary-bg, var(--bg-secondary)); border-color: var(--action-secondary-border, var(--border-color)); }
.control-btn:disabled { color: var(--text-disabled); cursor: default; }
.control-btn.active {
  color: var(--color-primary);
  background: var(--action-secondary-bg, var(--bg-secondary));
  border-color: var(--action-secondary-border, var(--border-color));
}
.play-btn {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--accent-color);
  color: var(--action-accent-fg, var(--text-inverse));
}
.play-btn:hover:not(:disabled) {
  border-color: transparent;
  background: var(--accent-hover, var(--action-secondary-hover));
  color: var(--action-accent-fg, var(--text-inverse));
}
.play-btn:disabled {
  background: var(--action-secondary-bg, var(--bg-secondary));
  color: var(--text-disabled);
}
.repeat-btn { position: relative; }
.repeat-one {
  position: absolute;
  inset-inline-end: 4px;
  inset-block-end: 3px;
  padding-inline: 2px;
  border-radius: var(--radius-sm);
  background: var(--action-secondary-bg, var(--bg-card));
  color: var(--color-primary);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1;
}
.btn-icon { display: inline-flex; align-items: center; justify-content: center; }
.progress-section { grid-area: progress; display: flex; flex: 1 1 240px; align-items: center; gap: 9px; min-width: 0; }
.time-display {
  flex: 0 0 auto;
  min-width: 3.25em;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-variant-numeric: tabular-nums;
  text-align: center;
}
.time-display:first-child { color: var(--text-primary); }
.progress-bar { position: relative; display: flex; align-items: center; flex: 1 1 auto; min-width: 60px; height: 32px; }
.volume-section { grid-area: volume; display: flex; flex: 0 0 116px; align-items: center; gap: 4px; min-width: 0; }
.volume-bar { position: relative; display: flex; align-items: center; flex: 1 1 auto; min-width: 60px; height: 32px; }
.progress-track, .volume-track { position: relative; width: 100%; height: 5px; border-radius: 100px; background: var(--border-color-strong, var(--border-color)); pointer-events: none; }
.progress-fill { height: 100%; border-radius: inherit; background: var(--audio-player-control-color, var(--accent-color)); }
.volume-fill { height: 100%; border-radius: inherit; background: var(--audio-player-control-color, var(--accent-color)); }
.progress-handle { position: absolute; top: 50%; width: 12px; height: 12px; border-radius: 50%; transform: translate(-50%, -50%); background: var(--audio-player-control-color, var(--accent-color)); }
.volume-handle { position: absolute; top: 50%; width: 12px; height: 12px; border-radius: 50%; transform: translate(-50%, -50%); background: var(--audio-player-control-color, var(--accent-color)); }
.range-input { position: absolute; z-index: 1; inset: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; opacity: 0; }
.range-input:disabled { cursor: default; }
.progress-bar:has(.range-input:disabled) .progress-track { background: var(--border-color); }
.progress-bar:has(.range-input:focus-visible), .volume-bar:has(.range-input:focus-visible), button:focus-visible { outline: 2px solid var(--audio-player-control-color, var(--accent-color)); outline-offset: 3px; }
.playlist-btn { grid-area: playlist; position: relative; }
.hide-btn { grid-area: hide; }
.playlist-count { position: absolute; top: -3px; right: -3px; display: grid; place-items: center; min-width: 17px; height: 17px; padding-inline: 3px; border-radius: 100px; background: var(--color-primary); color: var(--action-primary-fg, var(--text-inverse)); font-size: var(--font-size-xs); font-variant-numeric: tabular-nums; }
.playlist-panel {
  position: absolute;
  right: 12px;
  bottom: 100%;
  z-index: 10;
  display: flex;
  flex-direction: column;
  width: 360px;
  max-width: calc(100% - 24px);
  max-height: min(360px, 50dvh);
  overflow: hidden;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-xl);
  background: var(--surface-popover-background, var(--bg-card, var(--bg-secondary)));
  box-shadow: var(--surface-sheet-shadow, var(--shadow-md));
}
.playlist-header { display: flex; align-items: center; justify-content: space-between; flex: 0 0 auto; gap: 12px; padding: 8px 12px; border-bottom: 1px solid var(--surface-border-color, var(--border-color)); }
.playlist-header h4 { margin: 0; font-size: var(--font-size-base); font-weight: var(--font-weight-semibold); }
.playlist-content {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  padding: 6px 9px 9px;
}
.playlist-item { display: flex; align-items: center; flex: 0 0 auto; min-width: 0; border-radius: var(--radius-md); border: 1px solid transparent; }
.playlist-item:hover { background: var(--action-secondary-bg, var(--bg-secondary)); }
.playlist-item.current {
  border-color: var(--action-secondary-border, var(--border-color));
  background: var(--action-secondary-bg, var(--bg-secondary));
  box-shadow: inset 2px 0 var(--color-primary);
}
.playlist-item.current .item-title { font-weight: var(--font-weight-semibold); }
.playlist-track { display: flex; align-items: center; gap: 9px; flex: 1 1 auto; width: 0; min-width: 0; min-height: 54px; padding: 6px; border: 0; border-radius: inherit; background: transparent; color: var(--text-primary); font: inherit; text-align: start; cursor: pointer; }
.item-thumbnail { display: grid; place-items: center; flex: 0 0 36px; width: 36px; height: 36px; border-radius: var(--radius-sm); overflow: hidden; background: var(--bg-secondary); color: var(--color-primary); }
.item-thumbnail-img { width: 100%; height: 100%; object-fit: cover; }
.item-thumbnail-icon { display: inline-flex; }
.item-info { display: flex; flex-direction: column; gap: 2px; flex: 1 1 auto; min-width: 0; }
.item-title, .item-artist { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item-title { color: var(--text-primary); font-size: var(--font-size-base); font-weight: var(--font-weight-medium); }
.item-artist, .item-duration { color: var(--text-secondary); font-size: var(--font-size-sm); }
.item-duration { flex: 0 0 auto; font-variant-numeric: tabular-nums; }
.btn-remove { margin-inline-end: 3px; }
.btn-remove:hover { color: var(--status-error); }
.empty-playlist { padding: 26px 12px; color: var(--text-secondary); text-align: center; }
.empty-playlist p { margin: 0; }
.show-player-btn { position: relative; display: flex; max-width: calc(100% - 24px); margin: 8px auto; padding: 8px 14px; border: 1px solid var(--surface-border-color, var(--border-color)); border-radius: var(--radius-lg); background: var(--surface-popover-background, var(--bg-secondary)); color: var(--text-primary); font: inherit; cursor: pointer; }
.show-btn-content { display: flex; align-items: center; gap: 10px; min-width: 0; }
.show-btn-icon, .show-btn-arrow { display: inline-flex; flex: 0 0 auto; color: var(--color-primary); }
.show-btn-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.global-audio-player.global-audio-player--compact { width: auto; border: 0; background: transparent; container: none; }
.compact-player-trigger {
  position: relative;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 3px;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-lg);
  background: var(--surface-card-background, var(--bg-secondary));
  color: var(--color-primary);
  cursor: pointer;
}
.compact-player-trigger:is(:hover, [aria-expanded="true"]) {
  border-color: var(--color-primary);
  background: var(--action-secondary-bg, var(--bg-secondary));
}
.compact-player-cover { position: relative; display: grid; place-items: center; width: 100%; height: 100%; border-radius: var(--radius-sm); }
.compact-player-cover > img { width: 100%; height: 100%; border-radius: inherit; object-fit: cover; }
.compact-playing-dot { position: absolute; inset-inline-end: -2px; inset-block-end: -2px; width: 10px; height: 10px; border: 2px solid var(--bg-card); border-radius: 50%; background: var(--color-primary); }
.compact-audio-panel {
  position: fixed;
  z-index: 450;
  display: flex;
  flex-direction: column;
  width: min(360px, calc(100dvw - 24px));
  min-width: 0;
  max-height: calc(100dvh - 24px);
  overflow: hidden;
  container: compact-audio / inline-size;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-xl);
  background: var(--surface-popover-background, var(--bg-card, var(--bg-secondary)));
  color: var(--text-primary);
  box-shadow: var(--surface-sheet-shadow, var(--shadow-lg));
  font-family: var(--font-family-base);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
}
.compact-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 auto;
  gap: 8px;
  padding: 6px 10px 0 14px;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
}
.compact-audio-panel .player-main {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas: "info info" "controls controls" "progress volume";
  flex: 0 0 auto;
  gap: 7px 12px;
  padding: 5px 14px 10px;
}
.compact-audio-panel .audio-info { width: 100%; }
.compact-audio-panel .audio-thumbnail { flex-basis: 58px; width: 58px; height: 58px; }
.compact-audio-panel .audio-title {
  font-family: var(--font-family-display, var(--font-family-base));
  font-size: var(--font-size-lg);
}
.compact-audio-panel .play-btn { width: 44px; height: 44px; }
.compact-audio-panel .volume-section { justify-self: center; width: 105px; }
.compact-audio-panel .playlist-panel {
  position: relative;
  right: auto;
  bottom: auto;
  z-index: auto;
  flex: 1 1 auto;
  width: 100%;
  max-width: 100%;
  max-height: 216px;
  min-height: 0;
  border: 0;
  border-top: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
.compact-audio-panel .playlist-header { padding: 9px 14px 3px; border: 0; }
@container compact-audio (max-width: 308px) {
  .compact-audio-panel .player-main {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: "info" "controls" "progress" "volume";
  }
}
@media (max-height: 410px) {
  .compact-audio-panel { overflow: auto; }
  .compact-audio-panel .playlist-panel { flex: 0 0 auto; }
}
:global(:is([data-theme="a"], [data-theme="b"], [data-theme="d"]) .global-audio-player),
:global(:is([data-theme="a"], [data-theme="b"], [data-theme="d"]) .compact-audio-panel) { --audio-player-control-color: var(--color-primary); }
@container audio-player (max-width: 1000px) {
  .player-main { display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto; grid-template-areas: "info controls playlist hide" "progress volume playlist hide"; column-gap: 10px; row-gap: 4px; }
}
@container audio-player (max-width: 640px) {
  .player-main { grid-template-areas: "info info playlist hide" "controls volume playlist hide" "progress progress progress progress"; }
}
@container audio-player (max-width: 420px) {
  .player-main { grid-template-areas: "info info playlist hide" "controls controls controls controls" "progress progress progress progress" "volume volume volume volume"; padding-inline: 10px; }
  .volume-section { justify-self: center; width: 140px; }
}
@media (prefers-reduced-motion: reduce) {
  .control-btn, .btn-close-playlist, .btn-remove { transition: none; }
}
</style><style>
/* Glass belongs to the popup plane, leaving its text and queue rows crisp. */
:root[data-surface-material="frosted"] .compact-audio-panel,
:root[data-surface-material="frosted"] .global-audio-player > .player-presentation > .playlist-panel {
  background: var(--surface-popover-background, var(--bg-card, var(--bg-secondary)));
  background-image: var(--surface-sheet-highlight);
  border-color: var(--surface-border-color);
  backdrop-filter: var(--surface-sheet-filter);
  -webkit-backdrop-filter: var(--surface-sheet-filter);
  box-shadow: var(--surface-sheet-shadow);
}
:root[data-surface-material="frosted"] .compact-audio-panel :is(.player-main, .playlist-panel, .playlist-header) {
  background: transparent;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}
:root[data-surface-material="frosted"] .global-audio-player .show-player-btn {
  background: var(--surface-popover-background, var(--bg-card, var(--bg-secondary)));
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}
</style>
