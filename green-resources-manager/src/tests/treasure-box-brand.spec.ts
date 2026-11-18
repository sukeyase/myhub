import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import AppBootOverlay from '../components/app-shell/AppBootOverlay.vue'

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8')
const brand = 'myhub（我的仓库）'
const localizedBrands: Record<string, string> = { 'zh-CN': brand, 'zh-TW': 'myhub（我的倉庫）', en: 'myhub (My Repository)', ja: 'myhub（マイリポジトリ）' }

describe('myhub public brand', () => {
  it.each(['zh-CN', 'zh-TW', 'en', 'ja'])('%s keeps the product name consistent', locale => {
    const app = JSON.parse(read(`src/locales/${locale}/app.json`))
    expect(app.title).toBe(localizedBrands[locale])
    expect(app.appTitle).toBe(localizedBrands[locale])
  })

  it('uses the public brand in the document and packaged application', () => {
    const document = new DOMParser().parseFromString(read('index.html'), 'text/html')
    expect(document.title).toBe(brand)
    const manifest = JSON.parse(read('package.json'))
    expect(manifest.build.productName).toBe('myhub')
    expect(manifest.author.name).toBe('myhub')
    expect(manifest.description).toContain(brand)
    expect(manifest.version).toBe('0.1.0')
    expect(manifest.build.appImage.executableArgs).toContain('--class=myhub')
    expect(manifest.build.nsis.artifactName).toBe('${productName}_Setup_${version}.${ext}')
    expect(manifest.build.portable.artifactName).toBe('${productName}_Portable_${version}.${ext}')
    expect(manifest.name).toBe('myhub')
    expect(manifest.build.appId).toBe('io.github.sukeyase.myhub')
    expect(manifest.appUserModelId).toBe(manifest.build.appId)
    const player = new DOMParser().parseFromString(read('public/html/video-player.html'), 'text/html')
    expect(player.title).toContain(brand)
    expect(read('electron/services/screenshot.js')).toContain("path.join(documents, '藏宝箱', 'Screenshots')")
  })

  it('renders the boot default and preserves an explicit custom name', async () => {
    const wrapper = mount(AppBootOverlay, {
      props: { visible: true },
      global: {
        plugins: [createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': { app: { initializing: '初始化' } } } })],
        stubs: { FunLoading: true },
      },
    })
    try {
      expect(wrapper.get('h2').text()).toBe(brand)
      await wrapper.setProps({ appTitle: '我的私人收藏' })
      expect(wrapper.get('h2').text()).toBe('我的私人收藏')
      await wrapper.setProps({ visible: false })
      expect(wrapper.find('[role="status"]').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })
})
