import { createApp } from 'vue'
import './main.scss'
import { createPinia } from 'pinia'
import FunUI from './fun-ui'
import i18n from './locales'
import { readLibraryReview } from './composables/useLibraryReview'
import { applyLibrarySession } from './services/librarySession'

async function initApp() {
  const stopSession = window.electronAPI?.onLibrarySessionChanged?.(applyLibrarySession)
  if (stopSession) window.addEventListener('pagehide', stopSession, { once: true })
  const reviewState = await readLibraryReview()
  if (reviewState !== 'completed' && reviewState !== 'skipped') {
    const { default: LibraryReviewStartup } = await import('./components/library-review/LibraryReviewStartup.vue')
    createApp(LibraryReviewStartup, { state: reviewState }).use(FunUI).use(i18n).mount('#app')
    return
  }
  const [{ default: App }, { createAppRouter }] = await Promise.all([
    import('./App.vue'),
    import('./router'),
  ])
  const router = await createAppRouter()
  const app = createApp(App, { libraryReviewSkipped: reviewState === 'skipped' })
  
  app.use(createPinia())
  app.use(router)
  app.use(FunUI) // 注册 Fun UI 组件库
  app.use(i18n) // 注册国际化插件
  await router.isReady()
  app.mount('#app')
}

initApp()
