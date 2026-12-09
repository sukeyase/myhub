<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useServiceSettingsExit } from '../../composables/useServiceSettingsExit'
import { onRendererEvent } from '../../services/rendererEventBus'
import { isDisguiseModeEnabled } from '../../utils/disguiseMode'
import { createLanPairLink, secureLanPairingAddress } from '../../utils/lanPairingLink'
import { pairingQrPath } from '../../utils/lanPairingQr'
import type { LanMobileStatusResult } from '../../types/lanMobile'
import AppButton from '../common/AppButton.vue'
import AppIcon from '../common/AppIcon.vue'
import AppSelect from '../common/AppSelect.vue'

const STATUS_INTERVAL_MS = 3000
const REPLY_TIMEOUT_MS = 8000

type LanStatus = Extract<LanMobileStatusResult, { ok: true }>
type LanCommand = 'start' | 'stop' | 'renew'

const props = defineProps<{ disguiseMode?: boolean }>()
const cachedDisguiseMode = ref(isDisguiseModeEnabled())
const disguiseMode = computed(() => props.disguiseMode || cachedDisguiseMode.value)
const { t, locale } = useI18n()
const api = window.electronAPI
const supported = Boolean(api?.getLanMobileStatus && api.startLanMobile && api.stopLanMobile && api.renewLanMobileCode)
const status = shallowRef<LanStatus>()
const selectedAddress = ref('')
const activeCommand = ref<LanCommand>()
const readingNetwork = ref(false)
const statusFailed = ref(false)
const feedback = ref('')
const error = ref('')
const codeExpired = ref(false)
const toggleControl = ref<InstanceType<typeof AppButton> | null>(null)
const renewControl = ref<InstanceType<typeof AppButton> | null>(null)
let statusReading = false
let refreshAfterRead = false
let statusVersion = 0
let pollTimer: number | undefined
let expiryTimer: number | undefined

const { exitLocked, acceptsServiceInput, runServiceOperation, isServiceOwnerAlive, prepareExit, abortExit, commitExit } =
  useServiceSettingsExit(() => {
    window.clearInterval(pollTimer)
    window.clearTimeout(expiryTimer)
  })
defineExpose({ prepareExit, abortExit, commitExit })

const adapterOptions = computed(() => (status.value?.interfaces ?? []).map(({ name, address }) => ({
  value: address,
  label: t('settings.lanMobile.adapterOption', { name, address }),
})))
const credentialsAvailable = computed(() => !disguiseMode.value && !statusFailed.value && !activeCommand.value)
const securePairingAddress = computed(() => !credentialsAvailable.value ? undefined :
  secureLanPairingAddress(status.value?.url, status.value?.fingerprint))
const readableFingerprint = computed(() => {
  const fingerprint = status.value?.fingerprint
  if (!fingerprint || !/^[a-f0-9]{64}$/i.test(fingerprint)) return undefined
  return fingerprint.toUpperCase().match(/.{2}/g)?.join(':')
})
const stateLabel = computed(() => {
  if (!supported) return 'unavailable'
  if (statusFailed.value) return 'statusUnknown'
  if (status.value) return status.value.enabled ? 'enabled' : 'disabled'
  return 'checking'
})
const timeFormatter = computed(() => new Intl.DateTimeFormat(locale.value, {
  hour: 'numeric', minute: '2-digit', second: '2-digit',
}))
const liveCode = computed(() => {
  const expiresAt = status.value?.codeExpiresAt
  const code = status.value?.code
  if (!credentialsAvailable.value || !status.value?.enabled || !code || !/^[0-9]{6}$/.test(code) ||
      code.length !== 6 || codeExpired.value || !Number.isFinite(expiresAt)) return undefined
  return { code, expires: timeFormatter.value.format(expiresAt) }
})

const pairLink = computed(() => {
  const endpoint = securePairingAddress.value
  const code = liveCode.value?.code
  if (!endpoint || !code) return undefined
  return createLanPairLink(endpoint, code)
})
const qrPath = computed(() => pairLink.value ? pairingQrPath(pairLink.value) : undefined)

function applyStatus(nextStatus: LanStatus) {
  status.value = nextStatus
  statusFailed.value = false
  if (!nextStatus.interfaces.some(({ address }) => address === selectedAddress.value)) {
    selectedAddress.value = nextStatus.interfaces.length === 1 ? nextStatus.interfaces[0].address : ''
  }

  window.clearTimeout(expiryTimer)
  const expiresIn = (nextStatus.codeExpiresAt ?? 0) - Date.now()
  codeExpired.value = expiresIn <= 0
  if (expiresIn > 0) expiryTimer = window.setTimeout(() => { codeExpired.value = true }, expiresIn)

  if (nextStatus.enabled && pollTimer === undefined) {
    pollTimer = window.setInterval(() => {
      if (!document.hidden) void readStatus()
    }, STATUS_INTERVAL_MS)
  } else if (!nextStatus.enabled && pollTimer !== undefined) {
    window.clearInterval(pollTimer)
    pollTimer = undefined
  }
}

async function receiveReply(request: Promise<LanMobileStatusResult> | undefined) {
  if (!request) throw new Error('LAN mobile IPC unavailable')
  let timer: number | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error('LAN mobile IPC timed out')), REPLY_TIMEOUT_MS)
  })
  try {
    return await Promise.race([request, deadline])
  } finally {
    window.clearTimeout(timer)
  }
}

async function readStatus(manual = false) {
  if (!supported || !acceptsServiceInput() || activeCommand.value || statusReading) return
  const version = ++statusVersion
  statusReading = true
  readingNetwork.value = manual
  if (manual) {
    error.value = ''
    feedback.value = ''
  }
  try {
    const result = await receiveReply(api?.getLanMobileStatus?.())
    if (!isServiceOwnerAlive() || version !== statusVersion) return
    if (result.ok) applyStatus(result)
    else statusFailed.value = true
  } catch {
    if (isServiceOwnerAlive() && version === statusVersion) statusFailed.value = true
  } finally {
    statusReading = false
    readingNetwork.value = false
    if (refreshAfterRead) {
      refreshAfterRead = false
      void readStatus()
    }
  }
}

function runCommand(command: LanCommand, request: () => Promise<LanMobileStatusResult> | undefined, event: MouseEvent) {
  if (!supported || !acceptsServiceInput() || activeCommand.value || readingNetwork.value) return
  const focusedControl = event.currentTarget === document.activeElement ? document.activeElement : null
  statusVersion++
  activeCommand.value = command
  error.value = ''
  feedback.value = ''
  void runServiceOperation(async () => {
    try {
      const result = await receiveReply(request())
      if (!isServiceOwnerAlive()) return
      if (result.ok === true) {
        applyStatus(result)
      } else {
        statusFailed.value = true
        error.value = result.error === 'INTERFACE_UNAVAILABLE' ? 'adapterUnavailable' : `${command}Failed`
      }
    } catch {
      if (isServiceOwnerAlive()) {
        statusFailed.value = true
        error.value = `${command}Failed`
      }
    } finally {
      activeCommand.value = undefined
      if (statusFailed.value && acceptsServiceInput()) {
        if (statusReading) refreshAfterRead = true
        else void readStatus()
      }
      if (focusedControl) {
        void nextTick(() => {
          if (!acceptsServiceInput()) return
          if (document.activeElement !== document.body && document.activeElement !== focusedControl) return
          const control = command === 'renew' ? renewControl : toggleControl
          control.value?.$el.focus({ preventScroll: true })
        })
      }
    }
  })
}

function startConnection(event: MouseEvent) {
  const address = selectedAddress.value
  if (address) runCommand('start', () => api?.startLanMobile?.({ address }), event)
}

function stopConnection(event: MouseEvent) {
  runCommand('stop', () => api?.stopLanMobile?.(), event)
}

function renewCode(event: MouseEvent) {
  if (statusFailed.value) return
  runCommand('renew', () => api?.renewLanMobileCode?.(), event)
}

async function copyAddress() {
  const address = securePairingAddress.value
  if (!address || !acceptsServiceInput()) return
  feedback.value = ''
  error.value = ''
  try {
    await navigator.clipboard.writeText(address)
    if (acceptsServiceInput() && securePairingAddress.value === address) feedback.value = 'copied'
  } catch {
    if (acceptsServiceInput() && securePairingAddress.value === address) error.value = 'copyFailed'
  }
}

async function copyPairLink() {
  const link = pairLink.value
  if (!link || !acceptsServiceInput() || (status.value?.codeExpiresAt ?? 0) <= Date.now()) return
  feedback.value = ''
  error.value = ''
  try {
    await navigator.clipboard.writeText(link)
    if (acceptsServiceInput() && pairLink.value === link) feedback.value = 'pairLinkCopied'
  } catch {
    if (acceptsServiceInput() && pairLink.value === link) error.value = 'copyFailed'
  }
}

let unsubscribeDisguiseMode: (() => void) | undefined
onMounted(() => {
  unsubscribeDisguiseMode = onRendererEvent('disguise-mode-changed', ({ enabled }) => {
    cachedDisguiseMode.value = enabled
  })
  void readStatus()
})
onBeforeUnmount(() => unsubscribeDisguiseMode?.())
</script>

<template>
  <section class="lan-mobile" aria-labelledby="lan-mobile-title" data-testid="lan-mobile-settings">
    <header class="lan-mobile__heading">
      <span class="lan-mobile__mark"><AppIcon name="link" decorative size="24" /></span>
      <div class="lan-mobile__heading-copy">
        <h3 id="lan-mobile-title">{{ t('settings.lanMobile.title') }}</h3>
        <p>{{ t('settings.lanMobile.networkTip') }}</p>
      </div>
      <span class="lan-mobile__state" :class="{ 'lan-mobile__state--enabled': status?.enabled && !statusFailed }" role="status">
        {{ t(`settings.lanMobile.${stateLabel}`) }}
      </span>
    </header>

    <div v-if="status?.enabled" class="lan-mobile__body">
      <p v-if="!disguiseMode">{{ t('settings.lanMobile.pairingSteps') }}</p>
      <div v-if="!disguiseMode" class="lan-mobile__credentials">
        <div class="lan-mobile__credential" role="group" aria-labelledby="lan-mobile-address-label">
          <h4 id="lan-mobile-address-label">{{ t('settings.lanMobile.address') }}</h4>
          <div v-if="securePairingAddress" class="lan-mobile__address-details">
            <code class="lan-mobile__address" data-testid="lan-mobile-address">{{ securePairingAddress }}</code>
            <div v-if="readableFingerprint" class="lan-mobile__fingerprint" data-testid="lan-mobile-fingerprint">
              <span>{{ t('settings.lanMobile.fingerprint') }}</span>
              <code>{{ readableFingerprint }}</code>
            </div>
          </div>
          <p v-else-if="credentialsAvailable" class="lan-mobile__error" data-testid="lan-mobile-address-unavailable">
            {{ t('settings.lanMobile.secureAddressUnavailable') }}
          </p>
          <AppButton
            type="secondary" icon="clipboard" :disabled="exitLocked || !securePairingAddress"
            @click="copyAddress"
          >{{ t('settings.lanMobile.copyAddress') }}</AppButton>
        </div>
        <div class="lan-mobile__credential" role="group" aria-labelledby="lan-mobile-code-label">
          <h4 id="lan-mobile-code-label">{{ t('settings.lanMobile.code') }}</h4>
          <div v-if="liveCode" class="lan-mobile__code-details">
            <code class="lan-mobile__code" data-testid="lan-mobile-code">{{ liveCode.code }}</code>
            <p>{{ t('settings.lanMobile.codeExpires', { time: liveCode.expires }) }}</p>
          </div>
          <p v-else-if="credentialsAvailable">{{ t('settings.lanMobile.noCode') }}</p>
          <AppButton
            ref="renewControl" type="secondary" icon="refresh" :disabled="exitLocked || Boolean(activeCommand)"
            :aria-disabled="statusFailed || undefined"
            @click="renewCode"
          >{{ t(activeCommand === 'renew' ? 'settings.lanMobile.renewing' : 'settings.lanMobile.renewCode') }}</AppButton>
        </div>
      </div>
      <div v-if="pairLink && qrPath" class="lan-mobile__qr">
        <svg viewBox="-4 -4 57 57" role="img" :aria-label="t('settings.lanMobile.pairQrLabel')"
          shape-rendering="crispEdges" data-testid="lan-mobile-pair-qr">
          <rect x="-4" y="-4" width="57" height="57" fill="#fff" />
          <path :d="qrPath" fill="#000" />
        </svg>
        <div class="lan-mobile__qr-actions">
          <p>{{ t('settings.lanMobile.pairQrHint') }}</p>
          <AppButton type="secondary" icon="clipboard" :disabled="exitLocked" @click="copyPairLink">
            {{ t('settings.lanMobile.copyPairLink') }}
          </AppButton>
        </div>
      </div>
      <footer class="lan-mobile__footer">
        <p role="status" data-testid="lan-mobile-device-count">
          {{ t('settings.lanMobile.devices', { count: status.connectedDevices ?? 0 }) }}
        </p>
        <AppButton
          ref="toggleControl" type="secondary" icon="stop" :disabled="exitLocked || Boolean(activeCommand)"
          @click="stopConnection"
        >{{ t(activeCommand === 'stop' ? 'settings.lanMobile.stopping' : 'settings.lanMobile.stop') }}</AppButton>
      </footer>
    </div>

    <div v-else-if="supported" class="lan-mobile__body">
      <div v-if="adapterOptions.length" class="lan-mobile__network">
        <label for="lan-mobile-network">{{ t('settings.lanMobile.adapter') }}</label>
        <AppSelect
          id="lan-mobile-network" v-model="selectedAddress" :options="adapterOptions"
          :placeholder="t('settings.lanMobile.chooseAdapter')"
          :disabled="exitLocked || Boolean(activeCommand) || readingNetwork"
        />
        <p>{{ t('settings.lanMobile.adapterHint') }}</p>
      </div>
      <p v-else-if="status">{{ t('settings.lanMobile.noAdapter') }}</p>
      <div class="lan-mobile__actions">
        <AppButton
          ref="toggleControl" type="primary" icon="link"
          :disabled="!selectedAddress || exitLocked || Boolean(activeCommand) || readingNetwork"
          @click="startConnection"
        >{{ t(activeCommand === 'start' ? 'settings.lanMobile.starting' : 'settings.lanMobile.start') }}</AppButton>
        <AppButton
          type="secondary" icon="refresh"
          :disabled="exitLocked || Boolean(activeCommand) || readingNetwork || (!status && !statusFailed)"
          @click="readStatus(true)"
        >{{ t(readingNetwork ? 'settings.lanMobile.refreshing' : 'settings.lanMobile.refreshNetworks') }}</AppButton>
      </div>
    </div>

    <div v-if="statusFailed || error || feedback" class="lan-mobile__notices">
      <p v-if="statusFailed" class="lan-mobile__error" role="status">{{ t('settings.lanMobile.statusFailed') }}</p>
      <p v-if="error" class="lan-mobile__error" role="alert">{{ t(`settings.lanMobile.${error}`) }}</p>
      <p v-if="feedback && !disguiseMode" role="status">{{ t(`settings.lanMobile.${feedback}`) }}</p>
    </div>
  </section>
</template>

<style scoped>
.lan-mobile {
  container-type: inline-size;
  overflow-wrap: anywhere;
  color: var(--text-primary);
  background: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow-xs);
}

.lan-mobile__heading {
  display: flex;
  flex-wrap: wrap;
  align-items: start;
  gap: .85rem;
  padding: clamp(1rem, 3.2cqi, 1.65rem);
  background: linear-gradient(115deg, var(--color-primary-soft), transparent 80%);
  border-start-start-radius: inherit;
  border-start-end-radius: inherit;
}

.lan-mobile__mark {
  display: grid;
  place-items: center;
  flex: none;
  inline-size: 2.75rem;
  block-size: 2.75rem;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--color-primary);
}

.lan-mobile__heading-copy { flex: 1 1 13rem; min-width: 0; }
.lan-mobile h3 { margin: 0 0 .3rem; font-size: clamp(1.02rem, 2.2cqi, 1.25rem); line-height: 1.35; }
.lan-mobile h4 { margin: 0; font-size: .9rem; line-height: 1.4; }
.lan-mobile p { margin: 0; color: var(--text-secondary); font-size: .875rem; line-height: 1.55; }

.lan-mobile__state {
  display: inline-flex;
  align-items: center;
  gap: .45rem;
  padding: .3rem .7rem;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-pill);
  background: var(--bg-card);
  color: var(--text-primary);
  font-size: .8rem;
  font-weight: 600;
}

.lan-mobile__state::before {
  content: '';
  flex: none;
  inline-size: .44rem;
  block-size: .44rem;
  border-radius: 50%;
  background: var(--text-secondary);
}

.lan-mobile__state--enabled {
  background: color-mix(in srgb, var(--status-success) 12%, var(--bg-card));
  border-color: color-mix(in srgb, var(--status-success) 36%, var(--border-color));
}

.lan-mobile__state--enabled::before { background: var(--status-success); }

.lan-mobile__body {
  display: grid;
  gap: 1rem;
  padding: clamp(1rem, 3.2cqi, 1.65rem);
  border-block-start: 1px solid var(--border-color);
}

.lan-mobile__network {
  display: grid;
  gap: .45rem;
  inline-size: min(100%, 27rem);
  min-width: 0;
}

.lan-mobile__network label { font-size: .9rem; font-weight: 650; }

.lan-mobile__credentials {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: .85rem;
}

.lan-mobile__credential {
  display: grid;
  grid-template-rows: auto 1fr auto;
  justify-items: start;
  align-items: start;
  min-width: 0;
  gap: .9rem;
  padding: clamp(.85rem, 2.5cqi, 1.2rem);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--bg-input) 55%, var(--bg-card));
}

.lan-mobile__address, .lan-mobile__code {
  user-select: text;
  color: var(--text-primary);
  font-family: ui-monospace, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.lan-mobile__address-details { display: grid; gap: .65rem; min-width: 0; }
.lan-mobile__address { max-width: 100%; font-size: clamp(.9rem, 2.5cqi, 1.12rem); }
.lan-mobile__fingerprint { display: grid; gap: .3rem; min-width: 0; color: var(--text-secondary); font-size: .78rem; }
.lan-mobile__fingerprint code { overflow-wrap: anywhere; color: var(--text-primary); font: 600 .78rem/1.55 ui-monospace, Consolas, monospace; }
.lan-mobile__code { font-size: clamp(1.55rem, 4.3cqi, 2.1rem); line-height: 1.05; letter-spacing: .08em; }
.lan-mobile__code-details { display: grid; gap: .42rem; }

.lan-mobile__qr {
  display: flex;
  flex-wrap: wrap;
  column-gap: 1rem;
  row-gap: .65rem;
  align-items: center;
}
.lan-mobile__qr svg { display: block; inline-size: min(100%, 228px); aspect-ratio: 1; }
.lan-mobile__qr-actions { flex: 1 1 12rem; display: grid; gap: .65rem; justify-items: start; }

.lan-mobile__actions, .lan-mobile__footer { display: flex; flex-wrap: wrap; align-items: center; gap: .65rem; }
.lan-mobile__footer { justify-content: space-between; }
.lan-mobile :deep(.fun-button) { min-height: max(2.75rem, var(--control-min-block-size)); white-space: normal; }

.lan-mobile__notices {
  display: grid;
  gap: .35rem;
  padding: .75rem clamp(1rem, 3.2cqi, 1.65rem);
  border-block-start: 1px solid var(--border-color);
}

.lan-mobile p.lan-mobile__error { color: var(--text-primary); border-inline-start: 2px solid var(--status-error); padding-inline-start: .55rem; }

@container (max-width: 31rem) {
  .lan-mobile__credentials { grid-template-columns: minmax(0, 1fr); }
}
</style>
