<!-- Reading appearance presets were adapted from GreenResourcesManager. Modified for myhub. See LICENSE.upstream.txt for the terms. -->
<template>
  <div class="ebook">
      <div class="read-container">
          <div class="read-wrapper">
              <div id="read" ref="readContainer"></div>
          </div>
          <!-- 底部导航 -->
          <div class="reader-footer">
            <div class="reader-navigation">
              <button type="button" class="btn-prev" @click="prevPage" :disabled="!canGoPrevious">
                <AppIcon name="chevron-left" decorative size="14" />
                上一页
              </button>
              <div class="progress-section">
                <span class="page-info" aria-hidden="true">{{ displayedProgress }}%</span>
                <div class="progress-wrapper">
                  <input
                    class="progress"
                    type="range"
                    max="100"
                    min="0"
                    step="1"
                    aria-label="阅读进度"
                    :aria-valuetext="displayedProgress + '%'"
                    :style="{ '--epub-progress': displayedProgress + '%' }"
                    :value="displayedProgress"
                    :disabled="!bookAvailable"
                    @input="onProgressInput($event.currentTarget.valueAsNumber)"
                    @change="onProgressChange($event.currentTarget.valueAsNumber)"
                  />
                </div>
              </div>
              <button type="button" class="btn-next" @click="nextPage" :disabled="!canGoNext">
                下一页
                <AppIcon name="chevron-right" decorative size="14" />
              </button>
            </div>
          </div>
      </div>
        <menu-bar :ifTitleAndMenuShow="true" 
                @getCurrentLocation="getCurrentLocation"
                :fontSizeList = "fontSizeList" 
                :defaultFontSize="defaultFontSize"
                @setFontSize="setFontSize" 
                :themeList="themeList" 
                :defaultTheme="defaultTheme"
                @setTheme = "setTheme" 
                :fontColorList="fontColorList"
                :defaultFontColor="defaultFontColor"
                @setFontColor="setFontColor"
                :bookAvailable = "bookAvailable" 
                @jumpTo="jumpTo"
                ref="menuBar">
        </menu-bar>
  </div>
</template>
<script>
import MenuBar from './MenuBar.vue'
import AppIcon from '../common/AppIcon.vue'
import { localCoverUrl } from '../../utils/localCoverUrl'
import ePub from 'epubjs'
import { toRaw } from 'vue'

function isCurrentLifecycle(component, lifecycle, identity) {
    return Boolean(
        lifecycle &&
        !lifecycle.disposed &&
        component.readerLifecycle === lifecycle &&
        lifecycle.identity === identity
    )
}

function isCurrentOwner(owner) {
    return Boolean(
        owner &&
        isCurrentLifecycle(owner.component, owner.lifecycle, owner.identity) &&
        toRaw(owner.component.book) === owner.book &&
        toRaw(owner.component.rendition) === owner.rendition
    )
}

function captureOwner(component) {
    const lifecycle = component.readerLifecycle
    const book = toRaw(component.book)
    const rendition = toRaw(component.rendition)
    if (!book || !rendition) return null

    const owner = {
        component,
        lifecycle,
        identity: lifecycle && lifecycle.identity,
        book,
        rendition
    }
    return isCurrentOwner(owner) ? owner : null
}

function runRenditionAction(owner, action, onSuccess, errorMessage, onFailure) {
    if (!isCurrentOwner(owner)) return

    let result
    try {
        result = action(owner.rendition)
    } catch (error) {
        if (isCurrentOwner(owner)) {
            if (onFailure) onFailure()
            console.error(errorMessage, error)
        }
        return
    }

    if (!isCurrentOwner(owner)) return

    void Promise.resolve(result)
        .then(() => {
            if (!isCurrentOwner(owner)) return
            if (onSuccess) onSuccess()
        })
        .catch(error => {
            if (isCurrentOwner(owner)) {
                if (onFailure) onFailure()
                console.error(errorMessage, error)
            }
        })
}

function destroyBookSafely(book, errorMessage) {
    if (!book || typeof book.destroy !== 'function') return

    try {
        const result = book.destroy()
        if (result && typeof result.then === 'function') {
            void Promise.resolve(result).catch(error => console.error(errorMessage, error))
        }
    } catch (error) {
        console.error(errorMessage, error)
    }
}

export default {
    components:{
        MenuBar,
        AppIcon
    },
    props: {
        initialLocation: { type: String, default: '' },
        saveLocation: { type: Function, default: null },
        filePath: {
            type: String,
            required: true
        }
    },
    emits: ['close', 'reader-escape', 'navigation-updated', 'rendition-ready'],
    data(){
        return{
            fontSizeList:[
                {
                    fontSize:12
                },
                {
                    fontSize:14
                },
                {
                    fontSize:16
                },
                {
                    fontSize:18
                },
                {
                    fontSize:20
                },
                {
                    fontSize:22
                },
                {
                    fontSize:24
                }
            ],
            defaultFontSize:16,
            themeList:[{
                name:'默认',
                style:{
                    body:{
                        'color':'#000',
                        'background':'#fff'
                    }
                }
            },{
                name:'护眼绿',
                style:{
                    body:{
                        'color':'#000',
                        'background':'#ceeaba'
                    }
                }
            },{
                name:'夜间模式',
                style:{
                    body:{
                        'color':'#fff',
                        'background':'#000'
                    }
                }
            },{
                name:'米黄色',
                style:{
                    body:{
                        'color':'#000',
                        'background': 'rgb(238, 232, 170)'
                    }
                }
            },{
                name:'浅蓝色',
                style:{
                    body:{
                        'color':'#000',
                        'background':'#e6f3ff'
                    }
                }
            },{
                name:'浅灰色',
                style:{
                    body:{
                        'color':'#000',
                        'background':'#f5f5f5'
                    }
                }
            },{
                name:'深灰色',
                style:{
                    body:{
                        'color':'#fff',
                        'background':'#2d2d2d'
                    }
                }
            },{
                name:'羊皮纸',
                style:{
                    body:{
                        'color':'#000',
                        'background':'#f4e4bc'
                    }
                }
            },{
                name:'淡紫色',
                style:{
                    body:{
                        'color':'#000',
                        'background':'#f0e6ff'
                    }
                }
            },{
                name:'淡粉色',
                style:{
                    body:{
                        'color':'#000',
                        'background':'#ffe6f0'
                    }
                }
            }],
            defaultTheme: 0,
            fontColorList:[
                {
                    name: '黑色',
                    color: '#000000'
                },
                {
                    name: '深灰',
                    color: '#333333'
                },
                {
                    name: '灰色',
                    color: '#666666'
                },
                {
                    name: '浅灰',
                    color: '#999999'
                },
                {
                    name: '深蓝',
                    color: '#1e3a8a'
                },
                {
                    name: '蓝色',
                    color: '#3b82f6'
                },
                {
                    name: '深绿',
                    color: '#166534'
                },
                {
                    name: '绿色',
                    color: '#22c55e'
                },
                {
                    name: '深红',
                    color: '#991b1b'
                },
                {
                    name: '红色',
                    color: '#ef4444'
                },
                {
                    name: '深棕',
                    color: '#78350f'
                },
                {
                    name: '棕色',
                    color: '#d97706'
                }
            ],
            defaultFontColor: '#000000',
            bookAvailable :false,
            navigation: null,
            progress: 0,
            progressDraft: null,
            progressRevision: 0,
            pagePosition: null,
            book: null,
            rendition: null,
            themes: null,
            locations: null,
            readerLifecycle: {
                disposed: false,
                identity: null
            }
        }
    },
    computed: {
        displayedProgress() {
            return this.progressDraft ?? this.progress
        },
        canGoPrevious() {
            return this.pagePosition !== null && !this.pagePosition.atStart
        },
        canGoNext() {
            return this.pagePosition !== null && !this.pagePosition.atEnd
        }
    },
    methods:{
        persistLocation(owner = captureOwner(this)) {
            if (!isCurrentOwner(owner) || !owner.lifecycle.displayReady || !this.saveLocation) return Promise.resolve()
            const cfi = owner.rendition.currentLocation()?.start?.cfi
            if (typeof cfi !== 'string' || !cfi.startsWith('epubcfi(') || cfi.length > 10000) return Promise.resolve()
            const lifecycle = owner.lifecycle
            if (lifecycle.pendingCfi === cfi && lifecycle.pendingSave) return lifecycle.pendingSave
            if (!lifecycle.pendingSave && lifecycle.savedCfi === cfi) return Promise.resolve()
            const save = this.saveLocation
            // Register the existing resource owner's pending write synchronously,
            // so app-exit preparation cannot race a deferred save callback.
            let result
            try { result = save(cfi) } catch (error) { result = Promise.reject(error) }
            const pending = Promise.resolve(result).then(() => {
                lifecycle.savedCfi = cfi
            })
            lifecycle.pendingSave = pending
            lifecycle.pendingCfi = cfi
            void pending.then(() => {
                if (lifecycle.pendingSave === pending) lifecycle.pendingSave = null
            }, () => {
                if (lifecycle.pendingSave === pending) lifecycle.pendingSave = null
            })
            // Auto-save failures remain visible/retryable at explicit close.
            void pending.catch(error => console.error('保存 EPUB 阅读位置失败:', error))
            return pending
        },
        flushLocation() {
            return this.persistLocation()
        },
        handleClose() {
            this.$emit('close')
        },
        getCurrentLocation(){
            const owner = captureOwner(this)
            if (owner && this.bookAvailable) this.showProgress(owner)
        },
        // Pagination follows the rendered location. The full-book index only serves percentages.
        showProgress(owner = captureOwner(this), reportedLocation) {
            if (!isCurrentOwner(owner)) return

            try {
                const currentLocation = reportedLocation ?? owner.rendition.currentLocation()
                if (!isCurrentOwner(owner) || !currentLocation?.start?.cfi) return

                this.pagePosition = { atStart: currentLocation.atStart === true, atEnd: currentLocation.atEnd === true }
                const locations = owner.book.locations
                if (!this.bookAvailable || !this.locations || !locations) return
                const percentage = locations.percentageFromCfi(currentLocation.start.cfi)
                if (!isCurrentOwner(owner)) return

                if (!Number.isFinite(percentage)) return
                this.progress = Math.max(0, Math.min(100, Math.round(percentage * 100)))
                void this.persistLocation(owner)
            } catch (error) {
                if (isCurrentOwner(owner)) console.error('更新 EPUB 阅读进度失败:', error)
            }
        },
        // Chapter links use the rendition. Generated locations are only needed for percentage jumps.
        jumpTo(href){
            const owner = captureOwner(this)
            if (owner) {
                runRenditionAction(
                    owner,
                    rendition => rendition.display(href),
                    () => this.showProgress(owner),
                    '加载 EPUB 位置失败:'
                )
            }
            // 隐藏菜单栏弹出的设置栏
            this.dismissSettings()
        },
        dismissSettings() {
            return this.$refs.menuBar?.hideSetting?.() === true
        },
        onProgressInput(percent) {
            if (!this.bookAvailable || !Number.isFinite(percent)) return
            this.progressRevision += 1
            this.progressDraft = percent
        },
        onProgressChange(percent) {
            const owner = captureOwner(this)
            if (!owner || !this.bookAvailable || !this.locations || !Number.isFinite(percent) || percent < 0 || percent > 100) return

            const revision = ++this.progressRevision
            this.progressDraft = percent
            const finish = () => {
                if (this.progressRevision === revision) this.progressDraft = null
            }
            try {
                const location = percent > 0 ? owner.book.locations.cfiFromPercentage(percent / 100) : 0
                runRenditionAction(owner, rendition => rendition.display(location), () => {
                    this.showProgress(owner)
                    finish()
                }, '跳转 EPUB 进度失败:', finish)
            } catch (error) {
                if (isCurrentOwner(owner)) {
                    finish()
                    console.error('跳转 EPUB 进度失败:', error)
                }
            }
        },
        setTheme(index){
            if (this.readerLifecycle.disposed || !this.themes || !this.themeList[index]) return
            const lifecycle = this.readerLifecycle
            const identity = lifecycle.identity
            this.themes.select(this.themeList[index].name)
            if (!isCurrentLifecycle(this, lifecycle, identity)) return
            this.defaultTheme = index
        },
        registerTheme(){
            if (this.readerLifecycle.disposed || !this.themes) return
            const lifecycle = this.readerLifecycle
            const identity = lifecycle.identity
            this.themeList.forEach(theme=>{
                if (!isCurrentLifecycle(this, lifecycle, identity) || !this.themes) return
                this.themes.register(theme.name,theme.style)
            })
        },
        setFontSize(fontSize){
            if (this.readerLifecycle.disposed) return
            this.defaultFontSize = fontSize
            if(this.themes){
                this.themes.fontSize(fontSize + 'px')
            }
        },
        setFontColor(color){
            if (this.readerLifecycle.disposed) return
            this.defaultFontColor = color
            if(this.themes){
                this.themes.override({
                    body: {
                        color: color + ' !important'
                    }
                })
            }
        },
        prevPage(){
            // Rendition.prev
            const owner = captureOwner(this)
            if (!owner) return
            runRenditionAction(owner, rendition => rendition.prev(), () => this.showProgress(owner), 'EPUB 上一页失败:')
        },
        nextPage(){
            // Rendition.next
            const owner = captureOwner(this)
            if (!owner) return
            runRenditionAction(owner, rendition => rendition.next(), () => this.showProgress(owner), 'EPUB 下一页失败:')
        },
        // 电子书的解析和渲染
        async showEpub(){
            const lifecycle = this.readerLifecycle
            if (!lifecycle || lifecycle.disposed || lifecycle.identity !== null) return

            const identity = Symbol('epub-reader-initialization')
            lifecycle.identity = identity
            let book = null

            try {
                const epubUrl = localCoverUrl(this.filePath)
                if (!epubUrl) throw new Error('无法打开 EPUB 文件路径')

                // 等待 DOM 渲染完成
                await this.$nextTick()
                if (!isCurrentLifecycle(this, lifecycle, identity)) return
                
                // 生成book,Rendition,
                book = new ePub(epubUrl)
                if (!isCurrentLifecycle(this, lifecycle, identity)) {
                    destroyBookSafely(book, '初始化 EPUB 阅读器失败:')
                    return
                }
                this.book = book

                // 使用本组件容器的实际尺寸和Element身份
                const container = this.$refs.readContainer
                if (!container) throw new Error('EPUB 阅读器容器尚未挂载')
                const containerWidth = container.clientWidth > 0 ? container.clientWidth : (container.offsetWidth || window.innerWidth)
                const containerHeight = container.clientHeight > 0 ? container.clientHeight : (container.offsetHeight || window.innerHeight)
                const rendition = book.renderTo(container, {
                    width: containerWidth,
                    height: containerHeight
                })
                if (!isCurrentLifecycle(this, lifecycle, identity) || toRaw(this.book) !== book) return
                if (!rendition) throw new Error('epubjs 未返回 Rendition 实例')
                this.rendition = rendition

                const owner = captureOwner(this)
                if (!owner) return

                // Capture this instance's target; stale continuations must never affect a new book.
                const initialLocation = typeof this.initialLocation === 'string' &&
                    this.initialLocation.startsWith('epubcfi(') && this.initialLocation.length <= 10000
                    ? this.initialLocation : '' 
                if (typeof rendition.on === 'function') {
                    rendition.on('rendered', (_section, view) => {
                        if (isCurrentOwner(owner) && view?.iframe && container.contains(view.iframe)) {
                            view.iframe.tabIndex = 0
                        }
                    })
                    rendition.on('keydown', event => {
                        if (isCurrentOwner(owner) && event.key === 'Escape') this.$emit('reader-escape', event)
                    })
                    rendition.on('relocated', location => {
                        if (!isCurrentOwner(owner) || !lifecycle.displayReady) return
                        this.showProgress(owner, location)
                        void this.persistLocation(owner)
                    })
                }
                const displayInitial = async () => {
                    try {
                        await rendition.display(initialLocation || undefined)
                    } catch (error) {
                        if (!isCurrentOwner(owner)) return
                        if (!initialLocation) throw error
                        // A removed/replaced chapter or invalid saved CFI falls back to the beginning.
                        await rendition.display()
                    }
                    if (!isCurrentOwner(owner)) return
                    lifecycle.displayReady = true
                    this.showProgress(owner)
                    void this.persistLocation(owner)
                }
                const initialDisplay = displayInitial()
                void initialDisplay.catch(error => {
                    if (isCurrentOwner(owner)) console.error('加载 EPUB 失败:', error)
                })

                // 获取Theme对象
                this.themes = rendition.themes
                // 设置默认字体
                this.setFontSize(this.defaultFontSize)
                // this.themes.register(name,styles)
                this.registerTheme()
                // this.themes.select(name)
                this.setTheme(this.defaultTheme)
                // 设置默认字体颜色
                this.setFontColor(this.defaultFontColor)

                if (!isCurrentOwner(owner)) return

                // 获取locations对象 epubjs的钩子函数实现
                let navigation = null
                let locations = null
                void Promise.resolve(book.ready).then(() => {
                    if (!isCurrentOwner(owner)) return

                    navigation = book.navigation
                    this.navigation = navigation
                    // 向父组件发送navigation数据
                    this.$emit('navigation-updated', navigation)
                    if (!isCurrentOwner(owner)) return

                    locations = book.locations
                    if (!locations || typeof locations.generate !== 'function') return
                    return locations.generate()
                }).then(() => {
                    if (!isCurrentOwner(owner) || !locations) return

                    this.locations = locations
                    this.bookAvailable = true
                    if (initialLocation) {
                        void initialDisplay.then(() => {
                            if (isCurrentOwner(owner)) this.showProgress(owner)
                        }).catch(() => {})
                    }
                    // 再次发送navigation数据，确保父组件收到
                    this.$emit('navigation-updated', navigation)
                    if (!isCurrentOwner(owner)) return

                    // 发送rendition就绪事件
                    this.$emit('rendition-ready', rendition)
                }).catch(error => {
                    if (isCurrentOwner(owner)) console.error('加载 EPUB 失败:', error)
                })
            } catch (error) {
                if (!isCurrentLifecycle(this, lifecycle, identity)) return

                const ownedBook = toRaw(this.book) === book ? book : null
                this.book = null
                this.rendition = null
                this.themes = null
                this.locations = null
                this.pagePosition = null
                this.navigation = null
                this.bookAvailable = false
                if (ownedBook) destroyBookSafely(ownedBook, '清理 EPUB 阅读器失败:')
                console.error('初始化 EPUB 阅读器失败:', error)
            }
        }
    },
    mounted(){
        this.showEpub()
    },
    beforeUnmount() {
        const lifecycle = this.readerLifecycle
        if (!lifecycle || lifecycle.disposed) return

        // 先使所有异步续段失效，再由Book释放其拥有的Rendition。
        lifecycle.disposed = true
        lifecycle.identity = null

        const book = toRaw(this.book)
        this.book = null
        this.rendition = null
        this.themes = null
        this.locations = null
        this.pagePosition = null
        this.navigation = null
        this.bookAvailable = false

        destroyBookSafely(book, '清理 EPUB 阅读器失败:')
    }
}
</script>

<style scoped>
/* Give epubjs a stable measured viewport; preferences still own book typography. */
.ebook {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  container: epub-reader / size;
  background: var(--bg-primary);
  color: var(--text-primary);
  font-family: var(--font-family-base);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
}
.read-container { display: flex; flex-direction: column; flex: 1 1 auto; width: 100%; min-width: 0; min-height: 0; overflow: hidden; }
.read-wrapper { position: relative; flex: 1 1 auto; min-width: 0; min-height: 0; overflow: hidden; }
#read { position: absolute; inset: 0; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; }
#read :deep(.epub-container) { max-width: 100%; overscroll-behavior: contain; }
#read :deep(iframe) { display: block; border: 0; }
.reader-footer { display: flex; justify-content: center; flex: 0 0 auto; min-width: 0; padding: 8px 12px 4px; border-top: 1px solid var(--surface-border-color, var(--border-color)); background: var(--surface-chrome-background, var(--bg-secondary)); }
.reader-navigation { display: flex; align-items: center; justify-content: center; gap: 8px; width: min(760px, 100%); min-width: 0; }
.btn-prev, .btn-next { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; gap: 6px; min-width: 84px; min-height: 40px; padding: 8px 10px; border: 1px solid var(--action-secondary-border, var(--border-color)); border-radius: var(--radius-md); background: var(--action-secondary-bg, var(--bg-primary)); color: var(--text-primary); font-family: inherit; font-size: var(--control-font-size, var(--font-size-base)); font-weight: var(--control-action-font-weight, 500); line-height: var(--control-line-height, 1.5); cursor: pointer; }
.btn-prev:hover:not(:disabled), .btn-next:hover:not(:disabled) { background: var(--action-secondary-hover, var(--bg-secondary)); }
.btn-prev:disabled, .btn-next:disabled { color: var(--text-disabled); background: transparent; cursor: default; }
.btn-prev:focus-visible, .btn-next:focus-visible, .progress:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 3px; }
.progress-section { display: flex; align-items: center; flex: 1 1 auto; gap: 6px; min-width: 0; }
.page-info { flex: 0 0 auto; min-width: 3em; color: var(--text-secondary); font-size: var(--font-size-sm); font-variant-numeric: tabular-nums; text-align: end; }
.progress-wrapper { display: flex; align-items: center; flex: 1 1 auto; min-width: 48px; min-height: 32px; }
.progress { width: 100%; min-width: 0; height: 6px; margin: 0; border: 0; border-radius: 100px; appearance: none; -webkit-appearance: none; background: linear-gradient(to right, var(--color-primary) 0 var(--epub-progress, 0%), var(--border-color-strong, var(--border-color)) var(--epub-progress, 0%) 100%); color: var(--color-primary); cursor: pointer; }
.progress::-webkit-slider-thumb { width: 16px; height: 16px; border: 2px solid var(--bg-card); border-radius: 50%; appearance: none; -webkit-appearance: none; background: var(--color-primary); box-shadow: 0 0 0 1px var(--color-primary); }
.progress::-moz-range-thumb { width: 12px; height: 12px; border: 2px solid var(--bg-card); border-radius: 50%; background: var(--color-primary); box-shadow: 0 0 0 1px var(--color-primary); }
.progress:disabled { background: var(--border-color); cursor: default; }
.progress:disabled::-webkit-slider-thumb { background: var(--text-disabled); box-shadow: none; }
.progress:disabled::-moz-range-thumb { background: var(--text-disabled); box-shadow: none; }
.ebook > :deep(.epub-reader-settings) { flex: 0 0 auto; width: 100%; min-width: 0; }
@container epub-reader (max-width: 21rem) {
  .reader-footer { padding-inline: 10px; }
  .reader-navigation { flex-wrap: wrap; gap: 8px 12px; }
  .progress-section { order: 3; flex-basis: 100%; }
  .btn-prev, .btn-next { flex: 1 1 auto; }
}
</style>

