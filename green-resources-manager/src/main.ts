import { createApp } from 'vue'
import App from './App.vue'
import './main.scss'
import { createAppRouter } from './router'
import { createPinia } from 'pinia'
import FunUI from './fun-ui'
import i18n from './locales'

async function initApp() {
  const router = await createAppRouter()
  const app = createApp(App)
  
  app.use(createPinia())
  app.use(router)
  app.use(FunUI) // 注册 Fun UI 组件库
  app.use(i18n) // 注册国际化插件
  await router.isReady()
  app.mount('#app')
}

initApp()
