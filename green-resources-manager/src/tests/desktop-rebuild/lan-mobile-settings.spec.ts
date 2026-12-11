import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import LanMobileSettings from '../../components/settings/LanMobileSettings.vue'
import { emitRendererEvent } from '../../services/rendererEventBus'
import type { LanMobileStatusResult } from '../../types/lanMobile'
import en from '../../locales/en/settings.json'
import ja from '../../locales/ja/settings.json'
import zhCN from '../../locales/zh-CN/settings.json'
import zhTW from '../../locales/zh-TW/settings.json'

const interfaces = [
  { name: 'Wi-Fi', address: '192.168.1.21' },
  { name: 'Ethernet', address: '10.0.0.28' },
]
const fingerprint = '0123456789abcdef'.repeat(4)
const url = 'https://192.168.1.21:8888#sha256=' + fingerprint
const wrappers: VueWrapper[] = []

const offline = (adapters = interfaces): LanMobileStatusResult => ({ ok: true, enabled: false, interfaces: adapters })
const online = (code?: string, codeExpiresAt?: number, connectedDevices = 0): LanMobileStatusResult => (
  { ok: true, enabled: true, interfaces, url, fingerprint, code, codeExpiresAt, connectedDevices }
)

function createApi() {
  return {
    getLanMobileStatus: vi.fn<() => Promise<LanMobileStatusResult>>().mockResolvedValue(offline()),
    startLanMobile: vi.fn<({ address }: { address: string }) => Promise<LanMobileStatusResult>>(),
    stopLanMobile: vi.fn<() => Promise<LanMobileStatusResult>>().mockResolvedValue(offline()),
    renewLanMobileCode: vi.fn<() => Promise<LanMobileStatusResult>>(),
  }
}

function mountPanel(api?: ReturnType<typeof createApi>) {
  vi.stubGlobal('electronAPI', api)
  const i18n = createI18n({ legacy: false, locale: 'en', messages: { en: { settings: en } } })
  const wrapper = mount(LanMobileSettings, { attachTo: document.body, global: { plugins: [i18n] } })
  wrappers.push(wrapper)
  return wrapper
}

function button(wrapper: VueWrapper, label: string) {
  const match = wrapper.findAll<HTMLButtonElement>('button').find(candidate => candidate.text() === label)
  if (!match) throw new Error(`Missing button: ${label}`)
  return match
}

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => { if (wrapper.exists()) wrapper.unmount() })
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Settings phone connection', () => {
  it('requires an adapter choice, shows one-time credentials, and re-reads linked state only while enabled', async () => {
    vi.useFakeTimers()
    const api = createApi()
    const clipboard = { writeText: vi.fn().mockResolvedValue(undefined) }
    vi.stubGlobal('navigator', { clipboard })
    api.startLanMobile.mockResolvedValue(online('012345', Date.now() + 180_000))
    api.renewLanMobileCode.mockResolvedValue(online('987654', Date.now() + 240_000, 1))
    const wrapper = mountPanel(api)
    await flushPromises()

    expect(api.startLanMobile).not.toHaveBeenCalled()
    expect(button(wrapper, en.lanMobile.start).element.disabled).toBe(true)
    const label = wrapper.get<HTMLLabelElement>('label[for="lan-mobile-network"]')
    const networkTrigger = wrapper.get<HTMLButtonElement>('button[role="combobox"]')
    expect(label.element.control).toBe(networkTrigger.element)
    await vi.advanceTimersByTimeAsync(3000)
    expect(api.getLanMobileStatus).toHaveBeenCalledTimes(1)

    await wrapper.get('select').setValue(interfaces[0].address)
    const start = button(wrapper, en.lanMobile.start)
    start.element.focus()
    await start.trigger('click')
    await flushPromises()
    expect(api.startLanMobile).toHaveBeenCalledWith({ address: interfaces[0].address })
    expect(wrapper.get('[data-testid="lan-mobile-address"]').text()).toBe(url)
    expect(wrapper.get('[data-testid="lan-mobile-fingerprint"]').text()).toContain(
      '01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF',
    )
    expect(wrapper.get('[data-testid="lan-mobile-code"]').text()).toBe('012345')
    expect(wrapper.text()).toContain('Expires at')
    expect(document.activeElement).toBe(button(wrapper, en.lanMobile.stop).element)

    await button(wrapper, en.lanMobile.copyAddress).trigger('click')
    await flushPromises()
    expect(clipboard.writeText).toHaveBeenCalledWith(url)
    expect(wrapper.text()).toContain(en.lanMobile.copied)
    expect(wrapper.get('[data-testid="lan-mobile-pair-qr"] path').attributes('d')).toMatch(/^M[0-9 ]+h1v1h-1z/)
    await button(wrapper, en.lanMobile.copyPairLink).trigger('click')
    await flushPromises()
    expect(clipboard.writeText).toHaveBeenLastCalledWith(`myhub://pair?endpoint=${encodeURIComponent(url)}&code=012345`)
    expect(wrapper.text()).toContain(en.lanMobile.pairLinkCopied)

    api.getLanMobileStatus.mockResolvedValue(online(undefined, undefined, 1))
    await vi.advanceTimersByTimeAsync(3000)
    expect(api.getLanMobileStatus).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="lan-mobile-code"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="lan-mobile-device-count"]').text()).toBe('Paired devices: 1')

    await button(wrapper, en.lanMobile.renewCode).trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="lan-mobile-code"]').text()).toBe('987654')
    await button(wrapper, en.lanMobile.stop).trigger('click')
    await flushPromises()
    expect(api.stopLanMobile).toHaveBeenCalledOnce()
    expect(wrapper.find('[data-testid="lan-mobile-address"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="lan-mobile-pair-qr"]').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(9000)
    expect(api.getLanMobileStatus).toHaveBeenCalledTimes(2)
  })

  it('hides an expired code on time and stops status refresh when leaving the panel', async () => {
    vi.useFakeTimers()
    const api = createApi()
    api.getLanMobileStatus.mockResolvedValue(online('400024', Date.now() + 1000))
    const wrapper = mountPanel(api)
    await flushPromises()

    expect(wrapper.get('[data-testid="lan-mobile-code"]').text()).toBe('400024')
    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.find('[data-testid="lan-mobile-code"]').exists()).toBe(false)
    expect(wrapper.text()).toContain(en.lanMobile.noCode)
    expect(wrapper.find('[data-testid="lan-mobile-pair-qr"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain(en.lanMobile.copyPairLink)

    wrappers.splice(wrappers.indexOf(wrapper), 1)
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(9000)
    expect(api.getLanMobileStatus).toHaveBeenCalledOnce()
    expect(api.stopLanMobile).not.toHaveBeenCalled()
  })

  it.each(['rejects', 'times out'])('withholds the old pairing details when renewal %s', async failure => {
    vi.useFakeTimers()
    const api = createApi()
    let confirmStatus!: (status: LanMobileStatusResult) => void
    api.getLanMobileStatus
      .mockResolvedValueOnce(online('111111', Date.now() + 180_000))
      .mockImplementation(() => new Promise(resolve => { confirmStatus = resolve }))
    if (failure === 'times out') api.renewLanMobileCode.mockImplementation(() => new Promise(() => {}))
    else api.renewLanMobileCode.mockRejectedValue(new Error('IPC disconnected'))
    const wrapper = mountPanel(api)
    await flushPromises()
    expect(wrapper.find('[data-testid="lan-mobile-pair-qr"]').exists()).toBe(true)

    const renew = button(wrapper, en.lanMobile.renewCode)
    renew.element.focus()
    await renew.trigger('click')
    await flushPromises()
    if (failure === 'times out') await vi.advanceTimersByTimeAsync(8000)
    expect(api.getLanMobileStatus).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain(en.lanMobile.renewFailed)
    expect(wrapper.find('[data-testid="lan-mobile-code"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="lan-mobile-pair-qr"]').exists()).toBe(false)
    expect(button(wrapper, en.lanMobile.copyAddress).element.disabled).toBe(true)
    expect(document.activeElement).toBe(renew.element)

    confirmStatus(online('222222', Date.now() + 180_000))
    await flushPromises()
    expect(wrapper.get('[data-testid="lan-mobile-code"]').text()).toBe('222222')
    expect(wrapper.find('[data-testid="lan-mobile-pair-qr"]').exists()).toBe(true)
  })

  it('keeps the stale pairing link hidden while confirming a timed-out stop', async () => {
    vi.useFakeTimers()
    const api = createApi()
    let confirmStop!: (status: LanMobileStatusResult) => void
    api.getLanMobileStatus
      .mockResolvedValueOnce(online('111111', Date.now() + 180_000))
      .mockImplementation(() => new Promise(resolve => { confirmStop = resolve }))
    api.stopLanMobile.mockImplementation(() => new Promise(() => {}))
    const wrapper = mountPanel(api)
    await flushPromises()

    const stop = button(wrapper, en.lanMobile.stop)
    stop.element.focus()
    await stop.trigger('click')
    await vi.advanceTimersByTimeAsync(8000)
    expect(api.getLanMobileStatus).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="lan-mobile-pair-qr"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain(en.lanMobile.copyPairLink)
    expect(wrapper.text()).toContain(en.lanMobile.stopFailed)
    expect(document.activeElement).toBe(stop.element)

    confirmStop(offline())
    await flushPromises()
    expect(wrapper.find('[data-testid="lan-mobile-pair-qr"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="lan-mobile-address"]').exists()).toBe(false)
  })

  it('hides credentials and pairing actions immediately in disguise mode', async () => {
    const api = createApi()
    api.getLanMobileStatus.mockResolvedValue(online('012345', Date.now() + 180_000))
    const wrapper = mountPanel(api)
    await flushPromises()
    expect(wrapper.find('[data-testid="lan-mobile-pair-qr"]').exists()).toBe(true)

    emitRendererEvent('disguise-mode-changed', { enabled: true })
    await flushPromises()
    expect(wrapper.find('[data-testid="lan-mobile-pair-qr"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="lan-mobile-address"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="lan-mobile-code"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain(en.lanMobile.copyPairLink)
    expect(button(wrapper, en.lanMobile.stop).exists()).toBe(true)

    emitRendererEvent('disguise-mode-changed', { enabled: false })
    await flushPromises()
    expect(wrapper.find('[data-testid="lan-mobile-pair-qr"]').exists()).toBe(true)
  })

  it('never presents an old HTTP status as the default copyable pairing address', async () => {
    const api = createApi()
    api.getLanMobileStatus.mockResolvedValue({
      ok: true, enabled: true, interfaces, url: 'http://192.168.1.21:8888',
      code: '123456', codeExpiresAt: Date.now() + 180_000,
    })
    const clipboard = { writeText: vi.fn().mockResolvedValue(undefined) }
    vi.stubGlobal('navigator', { clipboard })
    const wrapper = mountPanel(api)
    await flushPromises()

    expect(wrapper.find('[data-testid="lan-mobile-address"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="lan-mobile-address-unavailable"]').exists()).toBe(true)
    expect(button(wrapper, en.lanMobile.copyAddress).element.disabled).toBe(true)
    await button(wrapper, en.lanMobile.copyAddress).trigger('click')
    expect(clipboard.writeText).not.toHaveBeenCalled()
  })

  it('drops a stale status read after a new code and recovers from a failed stop', async () => {
    vi.useFakeTimers()
    const api = createApi()
    api.getLanMobileStatus.mockResolvedValue(online('212121', Date.now() + 180_000))
    api.renewLanMobileCode.mockResolvedValue(online('454545', Date.now() + 180_000))
    let releaseStatus!: (status: LanMobileStatusResult) => void
    api.getLanMobileStatus.mockImplementationOnce(() => Promise.resolve(online('212121', Date.now() + 180_000)))
    api.getLanMobileStatus.mockImplementationOnce(() => new Promise(resolve => { releaseStatus = resolve }))
    api.stopLanMobile.mockRejectedValueOnce(new Error('private network detail'))
    const wrapper = mountPanel(api)
    await flushPromises()

    await vi.advanceTimersByTimeAsync(3000)
    await button(wrapper, en.lanMobile.renewCode).trigger('click')
    await flushPromises()
    releaseStatus(online('212121', Date.now() + 180_000))
    await flushPromises()
    expect(wrapper.get('[data-testid="lan-mobile-code"]').text()).toBe('454545')

    await button(wrapper, en.lanMobile.stop).trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe(en.lanMobile.stopFailed)
    expect(wrapper.text()).not.toContain('private network detail')
    expect(button(wrapper, en.lanMobile.stop).element.disabled).toBe(false)
    await button(wrapper, en.lanMobile.stop).trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="lan-mobile-address"]').exists()).toBe(false)
  })

  it('shows unavailable state or a retry when it cannot read the bridge', async () => {
    vi.useFakeTimers()
    const unavailable = mountPanel()
    expect(unavailable.text()).toContain(en.lanMobile.unavailable)
    expect(unavailable.find('button').exists()).toBe(false)

    const api = createApi()
    api.getLanMobileStatus.mockImplementationOnce(() => new Promise(() => {}))
    const wrapper = mountPanel(api)
    await vi.advanceTimersByTimeAsync(8000)
    expect(wrapper.text()).toContain(en.lanMobile.statusFailed)
    api.getLanMobileStatus.mockResolvedValue(offline([]))
    await button(wrapper, en.lanMobile.refreshNetworks).trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain(en.lanMobile.noAdapter)
    expect(wrapper.text()).not.toContain(en.lanMobile.statusFailed)
  })

  it('lets Settings drain an accepted connection command before leaving', async () => {
    const api = createApi()
    api.getLanMobileStatus.mockResolvedValue(offline([interfaces[0]]))
    let releaseStart!: (status: LanMobileStatusResult) => void
    api.startLanMobile.mockImplementation(() => new Promise(resolve => { releaseStart = resolve }))
    const wrapper = mountPanel(api)
    await flushPromises()

    await button(wrapper, en.lanMobile.start).trigger('click')
    const pendingExit = wrapper.vm.prepareExit('leave-phone-settings')
    const ready = vi.fn()
    void pendingExit.then(ready)
    await flushPromises()
    expect(ready).not.toHaveBeenCalled()

    releaseStart(online('654321', Date.now() + 1000))
    expect(await pendingExit).toEqual({ ok: true })
    await flushPromises()
    expect(button(wrapper, en.lanMobile.stop).element.disabled).toBe(true)
    expect(wrapper.vm.abortExit('leave-phone-settings')).toEqual({ ok: true })
    await flushPromises()
    expect(button(wrapper, en.lanMobile.stop).element.disabled).toBe(false)
  })

  it('has complete localized strings, including format parameters', () => {
    for (const language of [ja, zhCN, zhTW]) {
      expect(language.categories.lanMobile).toBeTruthy()
      expect(language.descriptions.lanMobile).toBeTruthy()
      expect(Object.keys(language.lanMobile).sort()).toEqual(Object.keys(en.lanMobile).sort())
      for (const key of Object.keys(en.lanMobile) as (keyof typeof en.lanMobile)[]) {
        const placeholders = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort()
        expect(placeholders(language.lanMobile[key])).toEqual(placeholders(en.lanMobile[key]))
      }
    }
  })
})
