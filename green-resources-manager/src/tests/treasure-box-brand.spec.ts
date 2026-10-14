import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import AppBootOverlay from '../components/app-shell/AppBootOverlay.vue'

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8')
const brand = '藏宝箱'

describe('藏宝箱 public brand', () => {
  it.each(['zh-CN', 'zh-TW', 'en', 'ja'])('%s keeps the product name consistent', locale => {
    const app = JSON.parse(read(`src/locales/${locale}/app.json`))
    expect(app.title).toBe(brand)
    expect(app.appTitle).toBe(brand)
  })

  it('uses the public brand in the document and packaged application', () => {
    const document = new DOMParser().parseFromString(read('index.html'), 'text/html')
    expect(document.title).toBe(brand)
    const manifest = JSON.parse(read('package.json'))
    expect(manifest.build.productName).toBe(brand)
    // Display-name changes must not fork the existing application identity.
    expect(manifest.name).toBe('green-resources-manager')
    expect(manifest.build.appId).toBe('com.example.green-resources-manager')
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
