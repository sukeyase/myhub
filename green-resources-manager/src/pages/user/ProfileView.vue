<template>
  <div class="grm-desktop-profile">
    <div class="grm-desktop-profile__content">
      <div class="grm-desktop-profile__body">
        <section class="grm-desktop-profile__section" aria-labelledby="profile-heading">
          <h2 id="profile-heading" class="grm-desktop-profile__heading">基本信息</h2>
          <p
            v-if="profileLoadState === 'loading'"
            class="grm-desktop-profile__save-feedback grm-desktop-profile__save-status"
            role="status"
            aria-live="polite"
            aria-busy="true"
          >正在加载用户资料，请稍候。</p>
          <div
            v-else-if="profileLoadState === 'error'"
            class="grm-desktop-profile__save-feedback grm-desktop-profile__save-error"
            role="alert"
            aria-live="assertive"
          >
            <span>{{ profileLoadError }}</span>
            <button
              type="button"
              class="grm-desktop-profile__save"
              aria-label="重试加载用户资料"
              @click="loadUserProfile"
            >重试</button>
          </div>
          <div class="grm-desktop-profile__avatar-field" data-avatar-editor>
            <label class="grm-desktop-profile__label" for="avatarFile">头像</label>
            <div class="grm-desktop-profile__avatar-row">
              <div class="grm-desktop-profile__avatar-preview">
                <img
                  v-if="displayedAvatarDataUrl"
                  :src="displayedAvatarDataUrl"
                  alt="用户头像"
                />
                <AppIcon v-else name="user" label="默认头像" size="36" />
              </div>
              <div class="grm-desktop-profile__avatar-controls">
                <input
                  id="avatarFile"
                  class="grm-desktop-profile__avatar-input"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  :disabled="!isProfileReady || isSaving || isProfileExitWriteFrozen"
                  @change="handleAvatarFileChange"
                />
                <div class="grm-desktop-profile__avatar-actions">
                  <button
                    v-if="hasAvatarDraft"
                    type="button"
                    class="grm-desktop-profile__save"
                    aria-label="保存头像"
                    :disabled="!isProfileReady || isSaving || isAvatarProcessing || isProfileExitWriteFrozen"
                    @click="saveAvatarDraft"
                  >保存头像</button>
                  <button
                    v-if="userProfile.avatarDataUrl || hasAvatarDraft"
                    type="button"
                    class="grm-desktop-profile__avatar-reset"
                    aria-label="重置头像"
                    :disabled="!isProfileReady || isSaving || isProfileExitWriteFrozen"
                    @click="resetAvatarDraft"
                  >重置头像</button>
                </div>
                <p
                  v-if="isAvatarProcessing"
                  class="grm-desktop-profile__avatar-feedback grm-desktop-profile__avatar-status"
                  role="status"
                  aria-live="polite"
                  aria-busy="true"
                >正在读取并检查头像，请稍候。</p>
                <p
                  v-else-if="avatarError"
                  class="grm-desktop-profile__avatar-feedback grm-desktop-profile__avatar-error"
                  role="alert"
                  aria-live="assertive"
                >{{ avatarError }}</p>
                <p class="grm-desktop-profile__hint">仅支持不超过 2 MiB 的 PNG、JPEG 或 WebP 图片。</p>
              </div>
            </div>
          </div>
          <div class="grm-desktop-profile__field">
            <label class="grm-desktop-profile__label" for="userName">用户名</label>
            <div class="grm-desktop-profile__control-row">
              <input
                id="userName"
                v-model="profileNameInput"
                type="text"
                placeholder="请输入你的用户名"
                class="grm-desktop-profile__input"
                aria-describedby="userName-hint"
                :disabled="!isProfileReady || isSaving || isProfileExitWriteFrozen"
                @blur="handleNameBlur"
                @keyup.enter="saveUserProfile"
              />
              <button
                v-if="userProfile.name && userProfile.name !== originalName"
                @click="saveUserProfile"
                class="grm-desktop-profile__save"
                :disabled="!isProfileReady || isSaving || isProfileExitWriteFrozen"
                aria-label="保存"
              >
                <span v-if="isSaving">保存中...</span>
                <span v-else><AppIcon name="save" decorative size="18" /></span>
              </button>
            </div>
            <p
              v-if="isSaving"
              class="grm-desktop-profile__save-feedback grm-desktop-profile__save-status"
              role="status"
              aria-live="polite"
              aria-busy="true"
            >正在保存用户资料，请稍候。</p>
            <p
              v-else-if="saveError"
              class="grm-desktop-profile__save-feedback grm-desktop-profile__save-error"
              role="alert"
              aria-live="assertive"
            >{{ saveError }}</p>
            <p id="userName-hint" class="grm-desktop-profile__hint">用户名保存在本机的用户资料中。</p>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<script>
import { ref } from 'vue'
import saveManager from '../../utils/SaveManager.ts'
import AppIcon from '../../components/common/AppIcon.vue'

const MAX_AVATAR_FILE_BYTES = 2 * 1024 * 1024
const MAX_AVATAR_DATA_URL_CHARS = 4 * Math.ceil(MAX_AVATAR_FILE_BYTES / 3) + 64
const AVATAR_DATA_URL_PATTERN = /^data:image\/(png|jpeg|webp);base64,((?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4}))$/

function isValidAvatarDataUrl(value, expectedMime) {
  if (typeof value !== 'string' || value.length > MAX_AVATAR_DATA_URL_CHARS) return false
  const match = AVATAR_DATA_URL_PATTERN.exec(value)
  if (!match) return false
  return !expectedMime || 'image/' + match[1] === expectedMime
}

const profileExitStates = new WeakMap()

function getProfileExitState(profileView) {
  let state = profileExitStates.get(profileView)
  if (!state) {
    state = {
      lease: null,
      retiredAttemptIds: new Set(),
      ended: false,
      pendingWrite: null,
      lastWrite: null,
      writeFrozen: ref(false)
    }
    profileExitStates.set(profileView, state)
  }
  return state
}

function isValidExitAttemptId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id
}

function notifyProfileExitStateChanged(state) {
  state.writeFrozen.value = state.ended || Boolean(state.lease)
}

function canAcceptProfileWrite(profileView) {
  const state = getProfileExitState(profileView)
  return Boolean(
    profileView.isProfileViewActive
    && profileView.isProfileReady
    && !profileView.isSaving
    && !state.ended
    && !state.lease
  )
}

function retireProfileExitLease(state, lease, endProfile = false) {
  lease.status = 'retired'
  lease.cancelled = true
  state.retiredAttemptIds.add(lease.id)
  if (state.lease === lease) state.lease = null
  if (endProfile) state.ended = true
  notifyProfileExitStateChanged(state)
}

function startProfileWrite(profileView, submittedProfile) {
  const state = getProfileExitState(profileView)
  const operation = {
    status: 'pending',
    outcome: null,
    promise: null,
    resolve: null
  }
  operation.promise = new Promise((resolve) => {
    operation.resolve = resolve
  })
  state.pendingWrite = operation
  state.lastWrite = operation

  const settle = (outcome) => {
    if (operation.status !== 'pending') return
    operation.status = outcome.ok ? 'succeeded' : 'failed'
    operation.outcome = outcome
    if (state.pendingWrite === operation) state.pendingWrite = null
    operation.resolve(outcome)
  }

  let saveResult
  try {
    saveResult = saveManager.saveUserProfile(submittedProfile)
  } catch (error) {
    settle({ ok: false, thrown: true, error })
    return operation
  }

  Promise.resolve(saveResult).then(
    (result) => settle({ ok: result === true, thrown: false }),
    (error) => settle({ ok: false, thrown: true, error })
  )
  return operation
}

export default {
  name: 'ProfileView',
  components: { AppIcon },
  data() {
    return {
      userProfile: {
        name: ''
      },
      originalName: '',
      isSaving: false,
      saveError: '',
      profileLoadState: 'loading',
      profileLoadError: '',
      isProfileLoadInFlight: false,
      isProfileViewActive: true,
      avatarDraftState: 'unchanged',
      avatarDraftDataUrl: '',
      avatarError: '',
      isAvatarProcessing: false,
      avatarSelectionVersion: 0,
      pendingAvatarReader: null,
      pendingAvatarImage: null
    }
  },
  computed: {
    profileNameInput: {
      get() {
        return this.userProfile.name
      },
      set(value) {
        if (!canAcceptProfileWrite(this)) return
        this.userProfile.name = value
      }
    },
    isProfileExitWriteFrozen() {
      const state = getProfileExitState(this)
      return !this.isProfileViewActive || state.writeFrozen.value
    },
    isProfileReady() {
      return this.profileLoadState === 'ready'
    },
    displayedAvatarDataUrl() {
      if (this.avatarDraftState === 'reset') return ''
      if (this.avatarDraftState === 'selected') return this.avatarDraftDataUrl
      return this.userProfile.avatarDataUrl || ''
    },
    hasAvatarDraft() {
      return this.avatarDraftState !== 'unchanged'
    }
  },
  methods: {
    prepareExit(id) {
      if (!isValidExitAttemptId(id)) {
        return Promise.resolve({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      }

      const state = getProfileExitState(this)
      if (state.retiredAttemptIds.has(id)) {
        return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      }
      if (!this.isProfileViewActive || state.ended) {
        return Promise.resolve({ ok: false, code: 'EXIT_PROFILE_ENDED' })
      }

      if (state.lease) {
        if (state.lease.id === id) return state.lease.preparePromise
        return Promise.resolve({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      }

      if (state.lastWrite?.status === 'failed') {
        state.retiredAttemptIds.add(id)
        notifyProfileExitStateChanged(state)
        return Promise.resolve({ ok: false, code: 'SAVE_FAILED' })
      }

      const lease = {
        id,
        status: 'preparing',
        cancelled: false,
        write: state.pendingWrite,
        preparePromise: null,
        commitPromise: null
      }
      state.lease = lease

      if (!lease.write) {
        lease.status = 'ready'
        lease.preparePromise = Promise.resolve({ ok: true })
        notifyProfileExitStateChanged(state)
        return lease.preparePromise
      }

      lease.preparePromise = lease.write.promise.then((outcome) => {
        if (state.lease !== lease || lease.cancelled || !this.isProfileViewActive) {
          return { ok: false, code: 'EXIT_PREPARE_CANCELLED' }
        }
        if (!outcome.ok) {
          retireProfileExitLease(state, lease)
          return { ok: false, code: 'SAVE_FAILED' }
        }
        lease.status = 'ready'
        notifyProfileExitStateChanged(state)
        return { ok: true }
      })
      notifyProfileExitStateChanged(state)
      return lease.preparePromise
    },
    abortExit(id) {
      if (!isValidExitAttemptId(id)) {
        return { ok: false, code: 'INVALID_EXIT_ATTEMPT' }
      }

      const state = getProfileExitState(this)
      if (state.retiredAttemptIds.has(id)) {
        return { ok: false, code: 'STALE_EXIT_ATTEMPT' }
      }
      const lease = state.lease
      if (!lease || lease.id !== id) {
        return { ok: false, code: 'STALE_EXIT_ATTEMPT' }
      }
      if (lease.status === 'committing') {
        return { ok: false, code: 'EXIT_COMMIT_IN_PROGRESS' }
      }

      retireProfileExitLease(state, lease)
      return { ok: true }
    },
    commitExit(id) {
      if (!isValidExitAttemptId(id)) {
        return Promise.resolve({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      }

      const state = getProfileExitState(this)
      if (state.retiredAttemptIds.has(id)) {
        return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      }
      const lease = state.lease
      if (!lease || lease.id !== id) {
        return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      }
      if (lease.status === 'preparing') {
        return Promise.resolve({ ok: false, code: 'EXIT_NOT_PREPARED' })
      }
      if (lease.status === 'committing') return lease.commitPromise
      if (lease.status !== 'ready') {
        return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      }

      lease.status = 'committing'
      lease.commitPromise = Promise.resolve().then(() => {
        if (state.lease !== lease || !this.isProfileViewActive || state.ended) {
          return { ok: false, code: 'EXIT_PROFILE_ENDED' }
        }
        retireProfileExitLease(state, lease, true)
        return { ok: true }
      })
      return lease.commitPromise
    },
    handleNameBlur(event) {
      if (!canAcceptProfileWrite(this)) return
      const avatarEditor = this.$el?.querySelector('[data-avatar-editor]')
      if (event.relatedTarget && avatarEditor?.contains(event.relatedTarget)) return
      this.saveUserProfile()
    },
    clearAvatarReader(reader) {
      if (!reader) return
      reader.onload = null
      reader.onerror = null
      reader.onabort = null
      reader.onloadend = null
      if (this.pendingAvatarReader === reader) this.pendingAvatarReader = null
    },
    clearAvatarImage(image) {
      if (!image) return
      image.onload = null
      image.onerror = null
      if (this.pendingAvatarImage === image) this.pendingAvatarImage = null
    },
    invalidateAvatarJobs() {
      const reader = this.pendingAvatarReader
      this.pendingAvatarReader = null
      if (reader) {
        this.clearAvatarReader(reader)
        if (reader.readyState === FileReader.LOADING) {
          try {
            reader.abort()
          } catch {
            // The generation guard remains authoritative if a browser cannot abort here.
          }
        }
      }

      const image = this.pendingAvatarImage
      this.pendingAvatarImage = null
      this.clearAvatarImage(image)
    },
    failAvatarJob(version, message) {
      if (!this.isProfileViewActive || version !== this.avatarSelectionVersion) return
      this.invalidateAvatarJobs()
      this.isAvatarProcessing = false
      this.avatarError = message
    },
    handleAvatarFileChange(event) {
      if (!canAcceptProfileWrite(this)) return
      const input = event?.target
      const file = input?.files?.[0]
      if (!file) return
      input.value = ''
      const version = this.avatarSelectionVersion + 1
      this.avatarSelectionVersion = version
      this.invalidateAvatarJobs()
      this.isAvatarProcessing = false
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        this.avatarError = '请选择 PNG、JPEG 或 WebP 图片。'
        return
      }
      if (!Number.isFinite(file.size) || file.size <= 0 || file.size > MAX_AVATAR_FILE_BYTES) {
        this.avatarError = '头像文件不能为空，且大小不能超过 2 MiB。'
        return
      }

      this.avatarError = ''
      this.isAvatarProcessing = true

      let reader
      try {
        reader = new FileReader()
      } catch {
        this.failAvatarJob(version, '无法读取所选头像，请重试。')
        return
      }
      this.pendingAvatarReader = reader
      reader.onload = () => {
        if (!this.isProfileViewActive || version !== this.avatarSelectionVersion) return
        this.clearAvatarReader(reader)
        const dataUrl = reader.result
        if (!isValidAvatarDataUrl(dataUrl, file.type)) {
          this.failAvatarJob(version, '头像读取结果无效或过大，请选择其他图片。')
          return
        }

        let image
        try {
          image = new Image()
        } catch {
          this.failAvatarJob(version, '无法检查头像图片，请重新选择。')
          return
        }
        this.pendingAvatarImage = image
        image.onload = () => {
          if (!this.isProfileViewActive || version !== this.avatarSelectionVersion) return
          const decoded = image.naturalWidth > 0 && image.naturalHeight > 0
          this.clearAvatarImage(image)
          this.isAvatarProcessing = false
          if (!decoded) {
            this.avatarError = '无法解码这张头像图片，请选择其他图片。'
            return
          }
          this.avatarDraftDataUrl = dataUrl
          this.avatarDraftState = 'selected'
          this.avatarError = ''
        }
        image.onerror = () => this.failAvatarJob(version, '无法解码这张头像图片，请选择其他图片。')
        try {
          image.src = dataUrl
        } catch {
          this.failAvatarJob(version, '无法检查头像图片，请重新选择。')
        }
      }
      reader.onerror = () => this.failAvatarJob(version, '读取头像失败，请重试。')
      reader.onabort = () => this.failAvatarJob(version, '读取头像已中断，请重试。')
      try {
        reader.readAsDataURL(file)
      } catch {
        this.failAvatarJob(version, '读取头像失败，请重试。')
      }
    },
    resetAvatarDraft() {
      if (!canAcceptProfileWrite(this)) return
      this.avatarSelectionVersion += 1
      this.invalidateAvatarJobs()
      this.isAvatarProcessing = false
      this.avatarError = ''
      this.avatarDraftDataUrl = ''
      this.avatarDraftState = this.userProfile.avatarDataUrl ? 'reset' : 'unchanged'
    },
    async saveAvatarDraft() {
      if (
        !canAcceptProfileWrite(this)
        || this.isAvatarProcessing
        || !this.hasAvatarDraft
      ) return

      const submittedProfile = { ...this.userProfile }
      if (this.avatarDraftState === 'selected') {
        submittedProfile.avatarDataUrl = this.avatarDraftDataUrl
      } else {
        delete submittedProfile.avatarDataUrl
      }
      const confirmedAvatar = this.userProfile.avatarDataUrl || ''
      const submittedAvatar = submittedProfile.avatarDataUrl || ''
      if (submittedProfile.name === this.originalName && submittedAvatar === confirmedAvatar) {
        this.avatarDraftState = 'unchanged'
        this.avatarDraftDataUrl = ''
        this.avatarError = ''
        return
      }

      this.isSaving = true
      this.saveError = ''
      this.avatarError = ''
      try {
        const operation = startProfileWrite(this, submittedProfile)
        const outcome = await operation.promise
        if (!this.isProfileViewActive) return
        if (outcome.ok) {
          this.userProfile = submittedProfile
          this.originalName = submittedProfile.name
          this.avatarDraftState = 'unchanged'
          this.avatarDraftDataUrl = ''
        } else {
          this.avatarError = '头像保存失败，请重试。'
          if (outcome.thrown) console.error('保存头像失败:', outcome.error)
        }
      } catch (error) {
        if (!this.isProfileViewActive) return
        this.avatarError = '头像保存失败，请重试。'
        console.error('保存头像失败:', error)
      } finally {
        if (this.isProfileViewActive) this.isSaving = false
      }
    },
    async loadUserProfile() {
      if (
        !this.isProfileViewActive
        || this.isProfileLoadInFlight
        || this.profileLoadState === 'ready'
      ) return

      this.isProfileLoadInFlight = true
      this.profileLoadState = 'loading'
      this.profileLoadError = ''
      try {
        console.log('加载用户资料...')
        const profile = await saveManager.loadUserProfile({ requireTrustedRead: true })
        if (!this.isProfileViewActive) return
        const requiredProfileFields = ['name', 'joinDate', 'loginHistory', 'checkInDays', 'totalUsageTime']
        if (
          !profile
          || typeof profile !== 'object'
          || Array.isArray(profile)
          || !requiredProfileFields.every((field) => Object.prototype.hasOwnProperty.call(profile, field))
        ) {
          throw new Error('用户资料读取结果无效')
        }
        this.userProfile = { ...this.userProfile, ...profile, name: profile.name || '' }
        this.originalName = this.userProfile.name
        this.profileLoadState = 'ready'
        console.log('用户资料加载成功:', this.userProfile)
      } catch (error) {
        if (!this.isProfileViewActive) return
        this.profileLoadState = 'error'
        this.profileLoadError = '用户资料加载失败，请重试。'
        console.error('加载用户资料失败:', error)
      } finally {
        if (this.isProfileViewActive) this.isProfileLoadInFlight = false
      }
    },
    async saveUserProfile() {
      if (!canAcceptProfileWrite(this)) return

      const submittedProfile = { ...this.userProfile }
      const submittedName = submittedProfile.name
      if (submittedName === this.originalName) return

      this.isSaving = true
      this.saveError = ''
      try {
        console.log('保存用户资料...')

        const operation = startProfileWrite(this, submittedProfile)
        const outcome = await operation.promise
        if (!this.isProfileViewActive) return
        if (outcome.ok) {
          this.originalName = submittedName
          console.log('用户资料保存成功')
        } else {
          this.saveError = '用户资料保存失败，请重试。'
          if (outcome.thrown) {
            console.error('保存用户资料失败:', outcome.error)
          } else {
            console.error('用户资料保存失败')
          }
        }
      } catch (error) {
        if (!this.isProfileViewActive) return
        this.saveError = '用户资料保存失败，请重试。'
        console.error('保存用户资料失败:', error)
      } finally {
        if (this.isProfileViewActive) this.isSaving = false
      }
    },
  },
  async mounted() {
    console.log('用户资料页面已加载')
    await this.loadUserProfile()
  },
  beforeUnmount() {
    this.isProfileViewActive = false
    const exitState = profileExitStates.get(this)
    if (exitState) {
      if (exitState.lease) {
        retireProfileExitLease(exitState, exitState.lease, true)
      } else {
        exitState.ended = true
        notifyProfileExitStateChanged(exitState)
      }
    }
    this.avatarSelectionVersion += 1
    this.invalidateAvatarJobs()
  }
}
</script>

<style scoped>
.grm-desktop-profile,
.grm-desktop-profile__content,
.grm-desktop-profile__body {
  width: 100%;
  min-width: 0;
}

.grm-desktop-profile__section {
  position: relative;
  width: 100%;
  max-width: 32rem;
  box-sizing: border-box;
  margin: 0;
  padding: 18px 20px;
  border: 1px solid var(--border-color);
  border-radius: 12px;
  background: color-mix(in srgb, var(--bg-secondary) 78%, transparent);
}

.grm-desktop-profile__heading {
  margin: 0 0 16px;
  padding: 0 0 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  font-size: var(--font-size-md);
  line-height: 1.35;
  font-weight: 600;
  color: var(--text-primary);
}

:root[data-theme="a"]:lang(zh-CN) .user-view h2.grm-desktop-profile__heading,
:root[data-theme="b"]:lang(zh-CN) .user-view h2.grm-desktop-profile__heading,
:root[data-theme="d"]:lang(zh-CN) .user-view h2.grm-desktop-profile__heading {
  line-height: 1.35;
}

.grm-desktop-profile__field,
.grm-desktop-profile__avatar-field,
.grm-desktop-profile__avatar-controls,
.grm-desktop-profile__avatar-input,
.grm-desktop-profile__control-row,
.grm-desktop-profile__input,
.grm-desktop-profile__hint {
  min-width: 0;
}

.grm-desktop-profile__avatar-field {
  margin: 0 0 18px;
  padding-bottom: 18px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 72%, transparent);
}

.grm-desktop-profile__avatar-row {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 14px 16px;
  min-width: 0;
}

.grm-desktop-profile__avatar-preview {
  display: flex;
  flex: 0 0 4.5rem;
  align-items: center;
  justify-content: center;
  width: 4.5rem;
  height: 4.5rem;
  box-sizing: border-box;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background: var(--bg-primary);
}

.grm-desktop-profile__avatar-preview img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.grm-desktop-profile__avatar-controls {
  flex: 1 1 14rem;
  min-width: 0;
}

.grm-desktop-profile__avatar-input {
  display: block;
  width: 100%;
  min-height: 44px;
  box-sizing: border-box;
  padding: 0 8px 0 0;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-primary);
  color: var(--text-primary);
  font: inherit;
  font-size: var(--font-size-base);
  font-weight: 400;
  line-height: var(--line-height-base);
}

.grm-desktop-profile__avatar-input::file-selector-button {
  min-height: 44px;
  margin-inline-end: 10px;
  padding: 0 12px;
  border: 0;
  border-inline-end: 1px solid var(--border-color);
  border-radius: 7px 0 0 7px;
  background: var(--bg-hover);
  color: var(--text-primary);
  font: inherit;
  font-size: var(--font-size-base);
  font-weight: 400;
  line-height: var(--line-height-base);
  cursor: pointer;
  transition: background-color 160ms ease, color 160ms ease;
}

.grm-desktop-profile__avatar-input:not(:disabled)::file-selector-button:hover {
  background: var(--color-primary-soft, var(--bg-hover));
  color: var(--color-primary, var(--text-primary));
}

.grm-desktop-profile__avatar-input:disabled::file-selector-button {
  opacity: 0.68;
  cursor: not-allowed;
}

.grm-desktop-profile__avatar-input:focus-visible,
.grm-desktop-profile__avatar-reset:focus-visible {
  outline: 2px solid var(--color-primary, var(--accent-color));
  outline-offset: 2px;
}

.grm-desktop-profile__avatar-input:disabled {
  opacity: 0.68;
  cursor: not-allowed;
}

.grm-desktop-profile__avatar-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

.grm-desktop-profile__avatar-reset {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  box-sizing: border-box;
  padding: 0 14px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-primary);
  color: var(--text-primary);
  font: inherit;
  font-size: var(--font-size-base);
  font-weight: 400;
  line-height: var(--line-height-base);
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 160ms ease, border-color 160ms ease;
}

.grm-desktop-profile__avatar-reset:hover:not(:disabled) {
  border-color: var(--color-primary, var(--accent-color));
  background: var(--bg-hover);
}

.grm-desktop-profile__avatar-reset:disabled {
  opacity: 0.68;
  cursor: not-allowed;
}

.grm-desktop-profile__avatar-feedback {
  max-width: 100%;
  margin: 8px 0 0;
  font-size: var(--font-size-base);
  font-weight: 400;
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.grm-desktop-profile__avatar-status {
  color: var(--text-secondary);
}

.grm-desktop-profile__avatar-error {
  color: var(--color-danger, var(--text-primary));
}

.grm-desktop-profile__label {
  display: block;
  margin: 0 0 6px;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  font-weight: 500;
  color: var(--text-primary);
}

.grm-desktop-profile__control-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.grm-desktop-profile__input {
  flex: 1 1 14rem;
  min-height: 44px;
  box-sizing: border-box;
  padding: 8px 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-primary);
  color: var(--text-primary);
  font: inherit;
  font-size: var(--font-size-base);
  font-weight: 400;
  line-height: var(--line-height-base);
  transition: border-color 160ms ease, background-color 160ms ease;
}

.grm-desktop-profile__input:focus {
  outline: none;
  border-color: var(--color-primary, var(--accent-color));
}

.grm-desktop-profile__input:focus-visible,
.grm-desktop-profile__save:focus-visible {
  outline: 2px solid var(--color-primary, var(--accent-color));
  outline-offset: 2px;
}

.grm-desktop-profile__save {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  box-sizing: border-box;
  padding: 0 14px;
  border: 1px solid var(--color-primary, var(--accent-color));
  border-radius: 8px;
  background: var(--color-primary, var(--accent-color));
  color: var(--text-inverse, #fff);
  font: inherit;
  font-size: var(--font-size-base);
  font-weight: 600;
  line-height: var(--line-height-base);
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 160ms ease, border-color 160ms ease;
}

.grm-desktop-profile__save:hover:not(:disabled) {
  border-color: var(--color-primary-hover, var(--color-primary, var(--accent-color)));
  background: var(--color-primary-hover, var(--color-primary, var(--accent-color)));
}

.grm-desktop-profile__save:disabled {
  opacity: 0.68;
  cursor: not-allowed;
}

.grm-desktop-profile__hint {
  max-width: 100%;
  margin: 8px 0 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: 400;
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.grm-desktop-profile__save-feedback {
  max-width: 100%;
  margin: 8px 0 0;
  font-size: var(--font-size-base);
  font-weight: 400;
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.grm-desktop-profile__save-status {
  color: var(--text-secondary);
}

.grm-desktop-profile__save-error {
  color: var(--color-danger, var(--text-primary));
}

:global([data-theme="a"] .grm-desktop-profile .grm-desktop-profile__section) {
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-card) 82%, transparent);
}

/* Keep the full B/module/page path together; a partial :global() drops its trailing selector here. */
:global(:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__section),
:global(:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__section) {
  border: 0;
  border-radius: 0;
  background: transparent;
}

:global(:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__heading),
:global(:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__heading) {
  color: var(--text-primary);
}

:global(:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__avatar-input),
:global(:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__input),
:global(:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__avatar-input),
:global(:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__input) {
  border-radius: 10px;
  background: var(--bg-input, var(--bg-primary));
}

:global(:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__avatar-input::file-selector-button),
:global(:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__avatar-input::file-selector-button) {
  border-radius: 9px 0 0 9px;
  background: var(--bg-input-hover, var(--bg-hover));
}

:global(:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__avatar-reset),
:global(:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__avatar-reset) {
  border-radius: 10px;
  background: var(--bg-input, var(--bg-primary));
}

:global([data-theme="d"] .grm-desktop-profile .grm-desktop-profile__section) {
  border-top: 2px solid color-mix(in srgb, var(--color-primary) 42%, var(--border-color));
  background: color-mix(in srgb, var(--bg-card) 88%, var(--bg-primary));
}

:global([data-theme="d"] .grm-desktop-profile .grm-desktop-profile__avatar-input) {
  border-color: color-mix(in srgb, var(--color-primary) 28%, var(--border-color));
  border-radius: 6px;
  background: var(--bg-primary);
}

:global([data-theme="d"] .grm-desktop-profile .grm-desktop-profile__avatar-input::file-selector-button) {
  border-inline-end-color: color-mix(in srgb, var(--color-primary) 28%, var(--border-color));
  border-radius: 5px 0 0 5px;
  background: color-mix(in srgb, var(--color-primary-soft, var(--bg-hover)) 72%, var(--bg-card));
}

:global([data-theme="d"] .grm-desktop-profile .grm-desktop-profile__avatar-reset) {
  border-radius: 6px;
}

:global([data-theme="d"] .grm-desktop-profile .grm-desktop-profile__section::after) {
  content: '';
  position: absolute;
  top: 13px;
  right: 15px;
  width: 7px;
  height: 11px;
  border-radius: 80% 0 80% 0;
  background: color-mix(in srgb, var(--color-accent) 62%, var(--bg-card));
  opacity: 0.68;
  transform: rotate(34deg);
  box-shadow: -5px 4px 0 -2px color-mix(in srgb, var(--color-primary) 52%, var(--bg-card));
  pointer-events: none;
}

:global(:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__save),
:global(:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__save) {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
  color: var(--action-primary-fg);
}

:global(:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__save:hover:not(:disabled)),
:global(:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__save:focus:not(:disabled)),
:global(:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__save:active:not(:disabled)),
:global(:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__save:hover:not(:disabled)),
:global(:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__save:focus:not(:disabled)),
:global(:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__save:active:not(:disabled)) {
  border-color: var(--color-primary-active);
  background: var(--color-primary-active);
}

:global([data-theme="d"] .grm-desktop-profile .grm-desktop-profile__save) {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
}

:global([data-theme="d"] .grm-desktop-profile .grm-desktop-profile__save:hover:not(:disabled)),
:global([data-theme="d"] .grm-desktop-profile .grm-desktop-profile__save:focus:not(:disabled)),
:global([data-theme="d"] .grm-desktop-profile .grm-desktop-profile__save:active:not(:disabled)) {
  border-color: var(--color-primary-active);
  background: var(--color-primary-active);
}

@media (prefers-reduced-motion: reduce) {
  .grm-desktop-profile__avatar-input::file-selector-button,
  .grm-desktop-profile__input,
  .grm-desktop-profile__avatar-reset,
  .grm-desktop-profile__save {
    transition: none;
  }
}
</style>
