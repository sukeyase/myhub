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

<style scoped lang='scss'>
/* Mixin */
@mixin center() {
  display: flex;
  justify-content: center;
  align-items: center;
}

/* Icon样式 */
[class^="icon-"], [class*=" icon-"] {
  display: inline-block;
  font-style: normal;
  font-weight: normal;
  line-height: 1;
  vertical-align: middle;
}

.icon {
  color: #333;
  font-size: 28px;
  display: inline-block;
}

/* 过渡动画 */
.slide-left-enter, .slide-left-leave-to {
  transform: translate3d(100%, 0, 0);
}
.slide-left-enter-to, .slide-left-leave {
  transform: translate3d(0, 0, 0);
}
.slide-left-enter-active, .slide-left-leave-active {
  transition: all .3s linear;
}

/* CSS Reset - 仅重置 EPUB 阅读器内部元素 */
#read,
#read * {
    margin: 0;
    padding: 0;
    border: 0;
    font-size: 100%;
    font: inherit;
    vertical-align: baseline;
    box-sizing: border-box;
}

#read article,
#read aside,
#read details,
#read figcaption,
#read figure,
#read footer,
#read header,
#read hgroup,
#read menu,
#read nav,
#read section {
    display: block;
}

#read body {
    line-height: 1.6;
}

#read ol,
#read ul {
    list-style: none;
}

#read blockquote,
#read q {
    quotes: none;
}

#read blockquote:before,
#read blockquote:after,
#read q:before,
#read q:after {
    content: '';
    content: none;
}

#read table {
    border-collapse: collapse;
    border-spacing: 0;
}

#read {
    width: 100%;
    height: 100%;
    font-family: 'PingFangSC-Light', 'PingFang SC', 'STHeitiSC-Light', 'Helvetica-Light', 'Arial', 'sans-serif';
}
.ebook{
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: row;
    
    .read-container {
        flex: 1;
        display: flex;
        flex-direction: column;
        overflow: hidden;
    }
    
    .read-wrapper{
        width: 100%;
        flex: 1;
        position: relative;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        min-height: 0;
        
        #read {
            width: 100%;
            height: 100%;
            overflow-y: auto;
            overflow-x: hidden;
            position: relative;
            flex: 1;
        }
    }
    
    // 底部导航
    .reader-footer {
        padding: 15px 20px;
        border-top: 1px solid var(--border-color, #e0e0e0);
        background: var(--bg-tertiary, #f5f5f5);
        flex-shrink: 0;
    }
    
    .reader-navigation {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 20px;
    }
    
    .btn-prev,
    .btn-next {
        background: var(--accent-color, #66c0f4);
        color: white;
        border: none;
        padding: 8px 16px;
        border-radius: 6px;
        cursor: pointer;
        display: flex;
        align-items: center;
        gap: 5px;
        transition: background 0.3s ease;
        font-size: 14px;
        flex-shrink: 0;
        
        &:hover:not(:disabled) {
            background: var(--accent-hover, #4fa8d8);
        }
        
        &:disabled {
            background: var(--bg-secondary, #e0e0e0);
            color: var(--text-tertiary, #999);
            cursor: not-allowed;
            opacity: 0.6;
        }
    }
    
    .progress-section {
        flex: 1;
        display: grid;
        justify-items: center;
        min-width: 0;

        .page-info {
            color: var(--text-secondary);
            font-size: var(--font-size-base);
            font-variant-numeric: tabular-nums;
        }

        .progress-wrapper {
            width: 100%;
            box-sizing: border-box;
            padding-inline: var(--spacing-sm);
        }

        .progress {
            width: 100%;
            min-height: var(--control-min-block-size, 2.75rem);
            margin: 0;
            appearance: none;
            background:
                linear-gradient(var(--color-primary), var(--color-primary)) left center / var(--epub-progress, 0%) 4px no-repeat,
                linear-gradient(var(--border-color-input), var(--border-color-input)) left center / 100% 4px no-repeat;
            border-radius: var(--radius-sm);
            cursor: pointer;

            &:focus-visible {
                outline: 2px solid var(--color-primary);
                outline-offset: 2px;
            }

            @each $thumb in '::-webkit-slider-thumb', '::-moz-range-thumb' {
                &#{ $thumb } {
                    appearance: none;
                    box-sizing: border-box;
                    width: 16px;
                    height: 16px;
                    border: 2px solid var(--action-primary-fg);
                    border-radius: 50%;
                    background: var(--color-primary);
                }
            }

            &:disabled {
                opacity: 0.6;
                cursor: not-allowed;
            }
        }
    }
}
</style>

