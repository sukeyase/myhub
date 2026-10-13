#!/usr/bin/env node
'use strict'

/**
 * Round 23D 局部返工：共享工作区真实浏览器布局回归。
 *
 * 目的：使用真实 Edge Chromium 挂载既有 HomeWorkspaceShell、AdaptiveWorkspaceShell、
 * BaseView、LibraryPageFrame、ResourceLibraryCollection、ResourceContextPanel 与
 * ResourceLibraryFolderTree，验证真实 viewport 下的滚动、fixed 遮罩、受控关闭、焦点
 * 与页面横向边界。
 *
 * 安全边界：临时 Vite 根、浏览器 profile 和合成内容均在系统 Temp；不启动生产 Electron，
 * 不注入 electronAPI，不访问 SaveData/database.db；脚本只清理自己创建且已解析确认的目录。
 */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const WebSocket = require('ws')

const APP_ROOT = path.resolve(__dirname, '..')

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = address && typeof address === 'object' ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

function edgePath() {
  const candidates = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean)
  const found = candidates.find((candidate) => fs.existsSync(candidate))
  if (!found) throw new Error('Microsoft Edge msedge.exe not found')
  return found
}

function fsUrl(filePath) {
  return '/@fs/' + path.resolve(filePath).replaceAll('\\', '/')
}

function writeFixture(fixtureRoot) {
  const vueImport = 'vue'
  const adaptiveImport = fsUrl(path.join(APP_ROOT, 'src/components/ui-shell/AdaptiveWorkspaceShell.vue'))
  const homeImport = fsUrl(path.join(APP_ROOT, 'src/components/home/HomeWorkspaceShell.vue'))
  const frameImport = fsUrl(path.join(APP_ROOT, 'src/components/library-shell/LibraryPageFrame.vue'))
  const baseViewImport = fsUrl(path.join(APP_ROOT, 'src/components/BaseView.vue'))
  const collectionImport = fsUrl(path.join(APP_ROOT, 'src/components/resource-library/ResourceLibraryCollection.vue'))
  const contextImport = fsUrl(path.join(APP_ROOT, 'src/components/library-shell/ResourceContextPanel.vue'))
  const folderTreeImport = fsUrl(path.join(APP_ROOT, 'src/components/resource-library/ResourceLibraryFolderTree.vue'))
  const folderChildrenImport = fsUrl(path.join(APP_ROOT, 'src/components/FolderTreeChildren.vue'))
  const folderCardImport = fsUrl(path.join(APP_ROOT, 'src/components/ExpandableResourceFolderCard.vue'))
  const i18nImport = fsUrl(path.join(APP_ROOT, 'src/locales/index.ts'))
  const mediaCardImport = fsUrl(path.join(APP_ROOT, 'src/components/MediaCard.vue'))
  const funCardImport = fsUrl(path.join(APP_ROOT, 'src/fun-ui/data-display/Card/FunCard.vue'))
  const funTagImport = fsUrl(path.join(APP_ROOT, 'src/fun-ui/basic/Tag/FunTag.vue'))

  const source = [
    `import { createApp, defineComponent, h, ref } from ${JSON.stringify(vueImport)}`,
    `import AdaptiveWorkspaceShell from ${JSON.stringify(adaptiveImport)}`,
    `import HomeWorkspaceShell from ${JSON.stringify(homeImport)}`,
    `import LibraryPageFrame from ${JSON.stringify(frameImport)}`,
    `import BaseView from ${JSON.stringify(baseViewImport)}`,
    `import ResourceLibraryCollection from ${JSON.stringify(collectionImport)}`,
    `import ResourceContextPanel from ${JSON.stringify(contextImport)}`,
    `import ResourceLibraryFolderTree from ${JSON.stringify(folderTreeImport)}`,
    `import FolderTreeChildren from ${JSON.stringify(folderChildrenImport)}`,
    `import ExpandableResourceFolderCard from ${JSON.stringify(folderCardImport)}`,
    `import i18n from ${JSON.stringify(i18nImport)}`,
    `import MediaCard from ${JSON.stringify(mediaCardImport)}`,
    `import FunCard from ${JSON.stringify(funCardImport)}`,
    `import FunTag from ${JSON.stringify(funTagImport)}`,
     'import { createPinia } from "pinia"',
    '',
    'declare global {',
    '  interface Window {',
    '    __round23Layout?: {',
    '      setLibraryPanels: (left: boolean, right: boolean) => void',
    '      setActive: (surface: "home" | "library") => void',
    '      setFolderScene: (mode: "mixed" | "only") => void',
    '      state: () => { homeRightOpen: boolean; libraryLeftOpen: boolean; libraryRightOpen: boolean }',
    '    }',
    '  }',
    '}',
    '',
    'const tokens = `',
    ':root {',
    '  --bg-page: #eaf5ff;',
    '  --bg-sidebar: #d7ebff;',
    '  --bg-card: rgba(255, 255, 255, 0.92);',
    '  --bg-input: rgba(255, 255, 255, 0.84);',
    '  --bg-input-hover: rgba(255, 255, 255, 0.98);',
    '  --bg-overlay: rgba(15, 23, 42, 0.72);',
    '  --text-primary: #17324d;',
    '  --text-secondary: #46637d;',
    '  --text-tertiary: #6f879b;',
    '  --color-primary: #2674c8;',
    '  --color-primary-hover: #155da9;',
    '  --color-primary-soft: rgba(38, 116, 200, 0.14);',
    '  --color-accent: #2c9bd6;',
    '  --accent-color: #2674c8;',
    '  --accent-hover: #155da9;',
    '  --primary-color: #2674c8;',
    '  --bg-secondary: rgba(255, 255, 255, 0.78);',
    '  --bg-tertiary: rgba(38, 116, 200, 0.08);',
    '  --border-color: rgba(49, 104, 150, 0.28);',
    '  --border-color-strong: rgba(38, 116, 200, 0.72);',
    '  --shadow-xs: 0 1px 3px rgba(28, 68, 105, 0.12);',
    '  --shadow-sm: 0 5px 16px rgba(28, 68, 105, 0.14);',
    '  --shadow-md: 0 12px 32px rgba(28, 68, 105, 0.18);',
    '  --shadow-medium: 0 8px 25px rgba(28, 68, 105, 0.18);',
    '  --radius-sm: 0.35rem;',
    '  --radius-md: 0.55rem;',
    '  --radius-lg: 0.8rem;',
    '  --radius-xl: 1.1rem;',
    '  --spacing-xs: 0.35rem;',
    '  --spacing-sm: 0.55rem;',
    '  --spacing-md: 0.8rem;',
    '  --spacing-lg: 1rem;',
    '  --spacing-xl: 1.35rem;',
    '  --spacing-2xl: 1.8rem;',
    '  --font-size-xs: 0.72rem;',
    '  --font-size-sm: 0.84rem;',
    '  --font-size-base: 1rem;',
    '  --font-size-lg: 1.15rem;',
    '  --font-size-xl: 1.45rem;',
    '  --font-weight-medium: 500;',
    '  --font-weight-semibold: 600;',
    '  --font-weight-bold: 700;',
    '  --line-height-tight: 1.2;',
    '  --line-height-base: 1.45;',
    '  --line-height-relaxed: 1.65;',
    '  --duration-fast: 80ms;',
    '  --duration-base: 120ms;',
    '  --transition-fast: 120ms;',
    '  --transition-base: 160ms;',
    '  --ease-out: ease-out;',
    '  --z-modal-backdrop: 1040;',
    '  --z-modal: 1050;',
    '}',
    'html, body, #app { width: 100%; height: 100%; margin: 0; }',
    'html, body { background: var(--bg-page); }',
    'body { font-family: Arial, sans-serif; }',
    '#app { height: 100vh; }',
    '.fixture-root { position: relative; width: 100%; height: 100%; padding: 12px; box-sizing: border-box; }',
    '.fixture-host { position: absolute; inset: 12px; min-width: 0; min-height: 0; }',
    '.fixture-host > .adaptive-workspace-shell { height: 100%; min-height: 0; }',
    '.fixture-home-content { min-width: 0; min-height: 1800px; padding: 1.5rem; box-sizing: border-box; }',
    '.fixture-home-content p, .fixture-right-copy, .fixture-left-copy { min-height: 44px; margin: 0 0 0.7rem; padding: 0.65rem; border: 1px solid var(--border-color); border-radius: var(--radius-md); background: rgba(255,255,255,0.7); }',
    '.fixture-library .library-page-frame { height: 100%; }',
    '.fixture-library .library-page-frame__body, .fixture-library .library-page-frame__main { height: 100%; min-height: 0; }',
    '.fixture-library .library-page-frame__main { display: flex; flex-direction: column; }',
    // These are the existing GenericResourceView.vue:5748-5790 host rules;
    // BaseView and library-shell provide the actual scroll-owner styles.
    '/* Traceable production host contract: GenericResourceView.vue .resource-content. */',
    '.fixture-library .resource-content { flex: 1 1 auto; display: block !important; min-height: auto !important; height: 100%; overflow-y: auto; }',
    '.fixture-library .fixture-left-column { display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: hidden; }',
    '.fixture-library .fixture-left-column .resource-library-folder-tree { flex: 1 1 auto; min-height: 0; overflow-y: auto; }',
    '.fixture-library .fixture-left-column .resource-library-folder-tree__body { min-height: 0; overflow-y: auto; }',
    '.fixture-library .fixture-header-action, .fixture-library .fixture-close { min-width: 44px; min-height: 44px; border: 1px solid var(--border-color); border-radius: var(--radius-md); background: var(--bg-card); color: var(--text-primary); }',
    '.fixture-library .fixture-left-copy { flex: 0 1 45%; min-height: 0; max-height: 45%; overflow-y: auto; }',
    '.fixture-library .fixture-right-copy { min-height: 1800px; }',
    '.fixture-library .resource-library-folder-tree__row { min-height: 36px; }',
    '.fixture-resource { min-height: 220px; padding: 0.8rem; box-sizing: border-box; border: 1px solid var(--border-color); border-radius: var(--radius-lg); background: var(--bg-card); }',
    '`',
    '',
    'const rows = Array.from({ length: 100 }, (_, index) => ({',
    "  kind: 'folder',",
    "  id: 'folder-' + index,",
    "  name: '文件夹层级 ' + String(index + 1),",
    '  depth: 0,',
    '  expanded: false,',
    '  isCurrent: index === 0,',
    '  loading: false,',
    "  folder: { id: 'folder-' + index },",
    '}))',
     'const resources = Array.from({ length: 12 }, (_, index) => ({',
     '  id: index === 11 ? "resource-79" : "resource-" + index,',
    '  name: index === 0 ? "这是一个很长的真实资源标题，用于验证网格列宽不会被内容撑开" : "合成资源 " + String(index + 1),',
    '  resourceType: "game",',
     '  coverPath: index === 1 ? "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" : "file:///missing-cover-" + String(index) + ".png",',
    '  format: "EXE",',
    '  tags: index === 0 ? ["真实标签", "第二个较长标签"] : [],',
     '  fileExists: true,',
     '}))',
    '',
    'const folderRoot = { id: "fixture-folder-root", pageId: "games", resourceType: "other", isFolder: true, name: "真实文件夹入口", description: "D 主题递归浏览器", tags: ["文件夹", "递归"], metadata: { category: "浏览器" }, defaultOpenMode: "expand", parentFolderId: null, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }',
    'const folderChild = { id: "fixture-folder-child", pageId: "games", resourceType: "other", isFolder: true, name: "递归子文件夹", description: "展开后可见", tags: ["子级"], metadata: {}, defaultOpenMode: "expand", parentFolderId: "fixture-folder-root", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }',
    'const folderGrandchild = { id: "fixture-folder-grandchild", pageId: "games", resourceType: "other", isFolder: true, name: "孙级文件夹", description: "递归第三层", tags: [], metadata: {}, defaultOpenMode: "expand", parentFolderId: "fixture-folder-child", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }',
    'const folderLong = { id: "fixture-folder-long", pageId: "games", resourceType: "other", isFolder: true, name: "这是一个很长的文件夹名称，用于验证中央卡片不会挤掉数量和操作指示", description: "仅文件夹场景的长标题与标签", tags: ["长名称", "标签", "仅文件夹"], metadata: { category: "浏览器" }, defaultOpenMode: "expand", parentFolderId: null, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }',
    'const folderChildrenCache = new Map([',
    '  ["__root__", { folders: [folderRoot], resources: [], loadedAt: 1 }],',
    '  ["fixture-folder-root", { folders: [folderChild], resources: [], loadedAt: 2 }],',
    '  ["fixture-folder-child", { folders: [folderGrandchild], resources: [], loadedAt: 3 }],',
    '  ["fixture-folder-grandchild", { folders: [], resources: [], loadedAt: 4 }],',
    '])',
    '',
    'function paragraphs(className: string, prefix: string, count: number) {',
    '  return Array.from({ length: count }, (_, index) => h("p", { class: className, key: prefix + String(index) }, prefix + " " + String(index + 1)))',
    '}',
    '',
    'const Fixture = defineComponent({',
    '  name: "Round23WorkspaceLayoutFixture",',
    '  setup() {',
    '    const homeRightOpen = ref(false)',
    '    const libraryLeftOpen = ref(true)',
    '    const libraryRightOpen = ref(true)',
    '    const activeSurface = ref("home")',
    '    const libraryBooted = ref(false)',
    '    const viewportEpoch = ref(0)',
    '    const cardScene = ref(false)',
    '    const cardActionCount = ref(0)',
    '    const cardClickCount = ref(0)',
    '    const cardSelectedId = ref("")',
    '    const folderExpandedIds = ref(new Set())',
    '    const folderToggleCount = ref(0)',
    '    const folderContextMenuCount = ref(0)',
    '    const folderScene = ref("off")',
    '    const toggleFolder = (folderId) => { const next = new Set(folderExpandedIds.value); if (next.has(folderId)) next.delete(folderId); else next.add(folderId); folderExpandedIds.value = next; folderToggleCount.value += 1 }',
    '    const folderContextMenu = () => { folderContextMenuCount.value += 1 }',
    '    window.__round23Layout = {',
    '      setLibraryPanels(left, right) { libraryLeftOpen.value = left; libraryRightOpen.value = right },',
    '      setActive(surface) { activeSurface.value = surface; if (surface === "library") libraryBooted.value = true },',
    '      setViewportKey() { viewportEpoch.value += 1 },',
      '      setCardScene(enabled) { cardScene.value = enabled },',
    '      setFolderScene(mode) { folderScene.value = mode },',
    '      setFolderState(ids) { folderExpandedIds.value = new Set(ids); folderToggleCount.value = 0; folderContextMenuCount.value = 0 },',
    '      state() { return { homeRightOpen: homeRightOpen.value, libraryLeftOpen: libraryLeftOpen.value, libraryRightOpen: libraryRightOpen.value, cardScene: cardScene.value, cardActionCount: cardActionCount.value, cardClickCount: cardClickCount.value, cardSelectedId: cardSelectedId.value, libraryBooted: libraryBooted.value, folderExpandedIds: Array.from(folderExpandedIds.value), folderToggleCount: folderToggleCount.value, folderContextMenuCount: folderContextMenuCount.value } },',
    '    }',
    '    const resourceItemRenderer = (item) => cardScene.value ? h(MediaCard, { item, type: "game", isElectronEnvironment: false, fileExists: true, scale: 100, isRunning: false, isMultiSelectMode: false, isSelected: false, isDetailSelected: false, tagsClickable: true, resourceLibraryPresentation: true, resourceLibraryMeta: "EXE", "data-resource-id": item.id, onClick: () => { cardClickCount.value += 1; cardSelectedId.value = item.id }, onAction: () => { cardActionCount.value += 1 }, onTagClick: () => undefined }) : h("article", { class: "fixture-resource", "data-resource-id": item.id }, item.name)',
    '    const centralFolderCard = (folder) => h(ExpandableResourceFolderCard, { folder, childCount: folder.id === folderRoot.id ? 1 : 0, scale: 100, isExpanded: folderExpandedIds.value.has(folder.id), resourceLibraryPresentation: true, onClick: () => toggleFolder(folder.id), onContextmenu: folderContextMenu })',
    '    const centralFolderSupplemental = () => {',
    '      const entries = [h("div", { class: "resource-collection__item", role: "listitem" }, [h("div", { class: "fixture-folder-central", "data-folder-id": folderRoot.id }, [centralFolderCard(folderRoot)])])]',
    '      if (folderExpandedIds.value.has(folderRoot.id)) entries.push(h("div", { class: "resource-collection__item", role: "listitem" }, [h("div", { class: "fixture-folder-central__children" }, [h(FolderTreeChildren, { pageId: "games", parentFolderId: folderRoot.id, expandedIds: folderExpandedIds.value, nodeStates: {}, childrenCache: folderChildrenCache, resourceLibraryPresentation: true, onToggle: toggleFolder, onFolderContextmenu: folderContextMenu })])]))',
    '      if (folderScene.value === "only") entries.push(h("div", { class: "resource-collection__item", role: "listitem" }, [h("div", { class: "fixture-folder-central", "data-folder-id": folderLong.id }, [centralFolderCard(folderLong)])]))',
    '      return entries',
    '    }',
    '',
    '    const home = () => h(HomeWorkspaceShell, {',
    '      rightOpen: homeRightOpen.value,',
    '      "onUpdate:rightOpen": (open: boolean) => { homeRightOpen.value = open },',
    '      onClose: () => { homeRightOpen.value = false },',
    '    }, {',
    '      main: () => h("div", { id: "home-long-content", class: "fixture-home-content" }, paragraphs("", "首页长内容", 40)),',
    '      "right-content": () => h("div", { class: "fixture-right-copy" }, paragraphs("", "首页右栏内容", 25)),',
    '    })',
    '',
    '    const library = () => h(AdaptiveWorkspaceShell, {',
    '      id: "library-fixture",',
    '      class: "fixture-library generic-resource-workspace",',
    '      leftOpen: libraryLeftOpen.value,',
    '      rightOpen: libraryRightOpen.value,',
    '      leftLabel: "文件夹树",',
    '      rightLabel: "资源详情",',
    '      "onUpdate:leftOpen": (open: boolean) => { libraryLeftOpen.value = open },',
    '      "onUpdate:rightOpen": (open: boolean) => { libraryRightOpen.value = open },',
      '    }, {',
      '      header: () => h("div", { class: "fixture-library-header" }, [h("h1", "资源库"), h("button", { class: "fixture-header-action", type: "button" }, "标题动作")]),',
      '      left: () => h("div", { id: "library-left-content", class: "fixture-left-column" }, [',
        '        h(ResourceLibraryFolderTree, {',
    '          rows, breadcrumb: [], searchActive: false, searchRows: [], searchLoading: false, searchTruncated: false, searchSkippedInvalid: 0,',
    '          pageLabel: "资源库", ariaLabel: "文件夹树", treeLabel: "文件夹树",',
    '          onSearch: () => undefined, onToggle: () => undefined, onNavigate: () => undefined, onOpenWindow: () => undefined, onContextmenu: () => undefined, onSearchHitClick: () => undefined,',
    '        }),',
    '        h("div", { class: "fixture-left-copy" }, paragraphs("", "左栏附加长内容", 20)),',
    '      ]),',
    '      main: () => h(LibraryPageFrame, { ariaLabel: "资源库页面", categoriesLabel: "类型范围", detailLabel: "资源详情" }, {',
    '        header: () => h("h2", "资源库组合"),',
    '        actions: () => h("button", { class: "fixture-header-action", type: "button" }, "集合动作"),',
    '        search: () => h("input", { id: "library-search", type: "search", "aria-label": "资源搜索", placeholder: "搜索" }),',
    '        categories: () => h("nav", { "aria-label": "类型范围" }, [h("button", { type: "button" }, "全部"), h("button", { type: "button" }, "视频")]),',
    '        default: () => h(BaseView, {',
    '          items: resources, filteredItems: resources, hasVisibleContent: true, folders: [],',
    '          toolbarConfig: { items: [{ type: "search", placeholder: "搜索", action: "search" }], sortOptions: [], pageType: "layout-proof" },',
    '          paginationConfig: { currentPage: 1, totalPages: 1, pageSize: resources.length, totalItems: resources.length, itemType: "资源" },',
    '        }, {',
    '          default: () => h("div", { id: "library-main-scroll", class: "resource-content" }, [h(ResourceLibraryCollection, { items: folderScene.value === "only" ? [] : resources, itemKey: "id", viewMode: "grid", hasVisibleFolders: folderScene.value !== "off", scale: 100, baseWidth: 200, minScaledWidth: 160, singleColumnOnMobile: true }, { item: ({ item }) => resourceItemRenderer(item), supplemental: () => folderScene.value === "off" ? [] : centralFolderSupplemental() })]),',
    '        }),',
    '      }),',
    '      right: () => h(ResourceContextPanel, { title: "资源详情", ariaLabel: "资源详情" }, {',
    '        actions: () => h("button", { id: "library-right-close", class: "fixture-close", type: "button", "aria-label": "关闭资源详情", onClick: () => { libraryRightOpen.value = false } }, "关闭"),',
    '        default: () => h("div", { id: "library-right-content", class: "fixture-right-copy" }, paragraphs("", "右栏长内容", 32)),',
    '      }),',
    '    })',
    '',
    '    return () => h("main", { class: "fixture-root" }, [h("section", { key: "home-" + activeSurface.value + "-" + viewportEpoch.value, id: "home-fixture", class: "fixture-host", style: { display: activeSurface.value === "home" ? "block" : "none" } }, [home()]), libraryBooted.value ? h("section", { key: "library-" + activeSurface.value + "-" + viewportEpoch.value, id: "library-host", class: "fixture-host", style: { display: activeSurface.value === "library" ? "block" : "none" } }, [library()]) : null])',
    '  },',
    '})',
    '',
  'const style = document.createElement("style")',
    'style.textContent = tokens',
    'document.head.appendChild(style)',
  'const app = createApp(Fixture)',
  'app.use(createPinia())',
  'app.use(i18n)',
  'app.component("fun-card", FunCard)',
  'app.component("fun-tag", FunTag)',
    'app.mount("#app")',
  ].join('\n')

  fs.writeFileSync(path.join(fixtureRoot, 'index.html'), '<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Round 23D layout fixture</title></head><body><div id="app"></div><script type="module" src="/main.ts"></script></body></html>', 'utf8')
  fs.writeFileSync(path.join(fixtureRoot, 'main.ts'), source, 'utf8')
}

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    this.events = []
    ws.on('message', (raw) => {
      const message = JSON.parse(raw.toString())
      if (message.method === 'Runtime.exceptionThrown' || message.method === 'Log.entryAdded') this.events.push(message)
      if (!message.id || !this.pending.has(message.id)) return
      const pending = this.pending.get(message.id)
      this.pending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error.message))
      else pending.resolve(message.result)
    })
  }

  static async connect(url) {
    const ws = new WebSocket(url)
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject) })
    return new Cdp(ws)
  }

  send(method, params = {}, timeoutMs = 30000) {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)) }, timeoutMs)
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value) },
        reject: (error) => { clearTimeout(timer); reject(error) },
      })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error('browser evaluate failed: ' + JSON.stringify(result.exceptionDetails))
    return result.result ? result.result.value : undefined
  }

}

async function jsonTargets(port) {
  const response = await fetch('http://127.0.0.1:' + String(port) + '/json')
  return response.json()
}

async function waitForTarget(port, getProcessError) {
  for (let index = 0; index < 100; index++) {
    const processError = getProcessError && getProcessError()
    if (processError) throw new Error('Edge spawn failed: ' + processError.message)
    try {
      const targets = await jsonTargets(port)
      const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl)
      if (page) return page
    } catch (_) {
      // Edge is still starting.
    }
    await sleep(100)
  }
  throw new Error('CDP page target not found')
}

async function waitForFixture(cdp) {
  for (let index = 0; index < 100; index++) {
    const ready = await cdp.evaluate('Boolean(window.__round23Layout && document.querySelector("#home-fixture .adaptive-workspace-shell__main"))')
    if (ready) return
    await sleep(100)
  }
  throw new Error('layout fixture did not mount')
}

async function waitForVisibleTarget(cdp, selector) {
  for (let index = 0; index < 100; index++) {
    const visible = await cdp.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none' })()`)
    if (visible) return
    await sleep(50)
  }
  throw new Error('layout target did not become visible: ' + selector)
}

async function wheelToEnd(cdp, selector) {
  let rect = null
  for (let index = 0; index < 100; index++) {
    rect = await cdp.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)})
      if (!el) return null
      const r = el.getBoundingClientRect()
      const left = Math.max(r.left, 0)
      const right = Math.min(r.right, window.innerWidth)
      const top = Math.max(r.top, 0)
      const bottom = Math.min(r.bottom, window.innerHeight)
      const x = left + Math.max(1, right - left) / 2
      const y = top + Math.min(Math.max(1, bottom - top) / 2, 200)
      const hit = document.elementFromPoint(x, y)
      return { x, y, width: r.width, height: r.height, usable: r.width > 0 && r.height > 0 && right > left && bottom > top && (hit === el || el.contains(hit)) }
    })()`)
    if (rect && rect.usable) break
    await sleep(50)
  }
  if (!rect || !rect.usable) {
    const debug = await cdp.evaluate(`(() => { const root = document.querySelector('#library-fixture'); const target = document.querySelector(${JSON.stringify(selector)}); const panel = document.querySelector('#library-fixture .adaptive-workspace-shell__panel--left'); const box = (el) => el ? (() => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, display: getComputedStyle(el).display } })() : null; return { state: window.__round23Layout.state(), target: box(target), panel: box(panel), body: document.body.innerHTML.includes('resource-library-folder-tree') } })()`)
    throw new Error('wheel target unavailable: ' + selector + ' ' + JSON.stringify(debug))
  }
  const deltaY = selector === '#library-main-scroll' ? 900 : 5000
  for (let index = 0; index < 8; index++) {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: rect.x, y: rect.y, deltaX: 0, deltaY })
  }
  return cdp.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; return { clientHeight: el.clientHeight, scrollHeight: el.scrollHeight, scrollTop: el.scrollTop, overflowY: getComputedStyle(el).overflowY } })()`)
}

async function physicalClick(cdp, selector, options = {}) {
  const result = await cdp.evaluate(`(() => {
    const target = document.querySelector(${JSON.stringify(selector)})
    if (!target) return null
    const bodyMode = ${JSON.stringify(Boolean(options.body))}
    const rect = target.getBoundingClientRect()
    const ratios = ${JSON.stringify(options.body ? [0.22, 0.34, 0.48, 0.62, 0.78] : [0.5])}
    for (const ratio of ratios) {
      const x = rect.left + rect.width / 2
      const y = rect.top + rect.height * ratio
      const hit = document.elementFromPoint(x, y)
      const inside = hit === target || target.contains(hit)
      const button = Boolean(hit && hit.closest('button'))
      const tag = Boolean(hit && hit.closest('.media-tag-clickable'))
      const actionOverlay = Boolean(hit && hit.closest('.media-overlay'))
      const hitRect = hit && hit.getBoundingClientRect()
      if (inside && (!bodyMode || (!button && !tag && !actionOverlay))) {
        return {
          selector: ${JSON.stringify(selector)},
          point: { x, y },
          targetRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          hit: { tagName: hit.tagName, className: typeof hit.className === 'string' ? hit.className : '', id: hit.id || '' },
          hitRect: hitRect ? { x: hitRect.x, y: hitRect.y, width: hitRect.width, height: hitRect.height } : null,
          elementsAtPoint: document.elementsFromPoint(x, y).slice(0, 6).map((element) => ({ tagName: element.tagName, className: typeof element.className === 'string' ? element.className : '', id: element.id || '' })),
        }
      }
    }
    return { selector: ${JSON.stringify(selector)}, targetRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, error: 'visible point is covered or outside target' }
  })()`)
  if (!result || result.error) throw new Error('physical click target unavailable: ' + selector + ' ' + JSON.stringify(result))
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: result.point.x, y: result.point.y, button: 'none' })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x: result.point.x, y: result.point.y })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: result.point.x, y: result.point.y })
  await sleep(60)
  return result
}

async function physicalContextMenu(cdp, selector) {
  const point = await cdp.evaluate(`(() => { const target = document.querySelector(${JSON.stringify(selector)}); if (!target) return null; const r = target.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  if (!point) throw new Error('physical context-menu target unavailable: ' + selector)
  const dispatch = (params) => cdp.send('Input.dispatchMouseEvent', params, 1000).catch((error) => {
    if (!String(error && error.message).includes('CDP timeout')) throw error
    return { timeout: true }
  })
  await dispatch({ type: 'mouseMoved', x: point.x, y: point.y, button: 'none' })
  await dispatch({ type: 'mousePressed', button: 'right', buttons: 2, clickCount: 1, x: point.x, y: point.y })
  await dispatch({ type: 'mouseReleased', button: 'right', buttons: 0, clickCount: 1, x: point.x, y: point.y })
  await sleep(120)
  return point
}

async function readFolderLastReachability(cdp, selector) {
  return cdp.evaluate(`(() => {
    const content = document.querySelector('#library-main-scroll')
    const last = content && content.querySelector(${JSON.stringify(selector)})
    if (!content || !last) return { content: null, last: null, lastVisibleInContent: false, ancestorsWithinBounds: false }
    const clipValues = new Set(['hidden', 'clip', 'auto', 'scroll'])
    const contentRect = content.getBoundingClientRect()
    const lastRect = last.getBoundingClientRect()
    const clippingAncestors = []
    for (let node = last; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      const rect = node.getBoundingClientRect()
      const clipsX = clipValues.has(style.overflowX)
      const clipsY = clipValues.has(style.overflowY)
      clippingAncestors.push({ id: node.id, className: typeof node.className === 'string' ? node.className : '', overflowX: style.overflowX, overflowY: style.overflowY, outsideX: clipsX && (lastRect.left < rect.left - 1 || lastRect.right > rect.right + 1), outsideY: clipsY && (lastRect.top < rect.top - 1 || lastRect.bottom > rect.bottom + 1) })
    }
    return {
      content: { x: Math.round(contentRect.x), y: Math.round(contentRect.y), width: Math.round(contentRect.width), height: Math.round(contentRect.height) },
      last: { x: Math.round(lastRect.x), y: Math.round(lastRect.y), width: Math.round(lastRect.width), height: Math.round(lastRect.height) },
      lastVisibleInContent: lastRect.top >= contentRect.top - 1 && lastRect.bottom <= contentRect.bottom + 1 && lastRect.left >= contentRect.left - 1 && lastRect.right <= contentRect.right + 1,
      clippingAncestors,
      ancestorsWithinBounds: clippingAncestors.every((item) => !item.outsideX && !item.outsideY),
    }
  })()`)
}

async function readCardLastReachability(cdp) {
  return cdp.evaluate(`(() => {
    const content = document.querySelector('#library-main-scroll')
    const last = content && content.querySelector('[data-resource-id="resource-79"]')
    if (!content || !last) return { content: null, last: null, lastVisibleInContent: false, clippingAncestors: [], ancestorsWithinBounds: false }
    const clipValues = new Set(['hidden', 'clip', 'auto', 'scroll'])
    const contentRect = content.getBoundingClientRect()
    const lastRect = last.getBoundingClientRect()
    const clippingAncestors = []
    for (let node = last; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      const rect = node.getBoundingClientRect()
      const clipsX = clipValues.has(style.overflowX)
      const clipsY = clipValues.has(style.overflowY)
      clippingAncestors.push({
        id: node.id,
        className: typeof node.className === 'string' ? node.className : '',
        overflowX: style.overflowX,
        overflowY: style.overflowY,
        rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
        outsideX: clipsX && (lastRect.left < rect.left - 1 || lastRect.right > rect.right + 1),
        outsideY: clipsY && (lastRect.top < rect.top - 1 || lastRect.bottom > rect.bottom + 1),
      })
    }
    return {
      content: { x: Math.round(contentRect.x), y: Math.round(contentRect.y), width: Math.round(contentRect.width), height: Math.round(contentRect.height) },
      last: { id: last.getAttribute('data-resource-id'), x: Math.round(lastRect.x), y: Math.round(lastRect.y), width: Math.round(lastRect.width), height: Math.round(lastRect.height) },
      lastVisibleInContent: lastRect.top >= contentRect.top - 1 && lastRect.bottom <= contentRect.bottom + 1 && lastRect.left >= contentRect.left - 1 && lastRect.right <= contentRect.right + 1,
      clippingAncestors,
      ancestorsWithinBounds: clippingAncestors.every((item) => !item.outsideX && !item.outsideY),
    }
  })()`)
}

async function dispatchKey(cdp, key, code, windowsVirtualKeyCode) {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode })
}

async function tabToSelector(cdp, selector) {
  for (let index = 1; index <= 240; index++) {
    await dispatchKey(cdp, 'Tab', 'Tab', 9)
    await sleep(12)
    const active = await cdp.evaluate(`(() => { const el = document.activeElement; const target = document.querySelector(${JSON.stringify(selector)}); if (!el || !target) return null; return { matches: el === target, tag: el.tagName, className: typeof el.className === 'string' ? el.className : '', ariaLabel: el.getAttribute('aria-label'), focusVisible: el.matches(':focus-visible'), visible: (() => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight })() } })()`)
    if (active && active.matches) return { steps: index, active }
  }
  throw new Error('actual Tab did not reach ' + selector)
}

async function setViewport(cdp, width, fixtureUrl) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false })
  await sleep(120)
  await cdp.evaluate('window.scrollTo(0, 0)')
}

function assert(condition, message, evidence) {
  if (!condition) throw new Error(message + (evidence ? ' ' + JSON.stringify(evidence) : ''))
}

function folderOnlyGeometryExpression(longSelector) {
  return `(() => {
    const content = document.querySelector('#library-main-scroll')
    const long = content && content.querySelector(${JSON.stringify(longSelector)})
    const title = long && long.querySelector('.folder-card-name')
    const tags = long && long.querySelector('.folder-card-tags')
    const tagItems = long ? [...long.querySelectorAll('.folder-tag')] : []
    const count = long && long.querySelector('.folder-card-count')
    const indicator = long && long.querySelector('.folder-card-expand-indicator, .folder-card-collapse-indicator')
    const contentRect = content && content.getBoundingClientRect()
    const cardRect = long && long.getBoundingClientRect()
    const round = (value) => Math.round(value * 100) / 100
    const rect = (element) => {
      if (!element) return null
      const value = element.getBoundingClientRect()
      return { x: round(value.x), y: round(value.y), left: round(value.left), top: round(value.top), right: round(value.right), bottom: round(value.bottom), width: round(value.width), height: round(value.height) }
    }
    const rawRect = (element) => {
      if (!element) return null
      const value = element.getBoundingClientRect()
      return { left: value.left, top: value.top, right: value.right, bottom: value.bottom, width: value.width, height: value.height }
    }
    const area = (value) => Boolean(value && value.width > 0 && value.height > 0)
    const styleVisible = (element) => {
      if (!element) return false
      const style = getComputedStyle(element)
      return style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse' && Number(style.opacity) !== 0
    }
    const within = (inner, outer, allowance = 1) => Boolean(inner && outer && inner.left >= outer.left - allowance && inner.right <= outer.right + allowance && inner.top >= outer.top - allowance && inner.bottom <= outer.bottom + allowance)
    const box = (element) => {
      const value = rect(element)
      if (!value) return null
      const style = getComputedStyle(element)
      return { rect: value, visible: area(value) && styleVisible(element), text: element.textContent.trim(), display: style.display, visibility: style.visibility, opacity: style.opacity, overflowX: style.overflowX, overflowY: style.overflowY, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, clientHeight: element.clientHeight, scrollHeight: element.scrollHeight }
    }
    const contentBoxRect = (element) => {
      const value = rawRect(element)
      if (!value) return null
      const style = getComputedStyle(element)
      const left = value.left + parseFloat(style.borderLeftWidth || '0') + parseFloat(style.paddingLeft || '0')
      const right = value.right - parseFloat(style.borderRightWidth || '0') - parseFloat(style.paddingRight || '0')
      const top = value.top + parseFloat(style.borderTopWidth || '0') + parseFloat(style.paddingTop || '0')
      const bottom = value.bottom - parseFloat(style.borderBottomWidth || '0') - parseFloat(style.paddingBottom || '0')
      return { left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }
    }
    const selectorFor = (element) => {
      if (!element) return null
      if (element.id) return '#' + element.id
      const classes = typeof element.className === 'string' ? element.className.trim().split(/\\s+/).filter(Boolean) : []
      return element.tagName.toLowerCase() + (classes.length ? '.' + classes.join('.') : '')
    }
    const union = (rects) => {
      if (!rects.length) return null
      const left = Math.min(...rects.map((value) => value.left))
      const top = Math.min(...rects.map((value) => value.top))
      const right = Math.max(...rects.map((value) => value.right))
      const bottom = Math.max(...rects.map((value) => value.bottom))
      return { left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }
    }
    const intersect = (first, second) => {
      if (!first || !second) return null
      const left = Math.max(first.left, second.left)
      const top = Math.max(first.top, second.top)
      const right = Math.min(first.right, second.right)
      const bottom = Math.min(first.bottom, second.bottom)
      if (right <= left || bottom <= top) return null
      return { left, top, right, bottom, width: right - left, height: bottom - top }
    }
    const clipAxis = (current, boundary, clipsX, clipsY) => ({
      left: clipsX ? Math.max(current.left, boundary.left) : current.left,
      top: clipsY ? Math.max(current.top, boundary.top) : current.top,
      right: clipsX ? Math.min(current.right, boundary.right) : current.right,
      bottom: clipsY ? Math.min(current.bottom, boundary.bottom) : current.bottom,
    })
    const clipValues = new Set(['hidden', 'clip', 'auto', 'scroll'])
    const textGeometry = (element, selector) => {
      if (!element) return null
      const elementStyle = getComputedStyle(element)
      const range = document.createRange()
      range.selectNodeContents(element)
      const textRects = [...range.getClientRects()].map((value) => ({ left: value.left, top: value.top, right: value.right, bottom: value.bottom, width: value.width, height: value.height }))
      const viewport = { x: 0, y: 0, left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight, width: window.innerWidth, height: window.innerHeight }
      let clip = viewport
      let visibleByAncestors = true
      const ancestors = []
      for (let node = element; node; node = node.parentElement) {
        const nodeRect = rawRect(node)
        const nodeStyle = getComputedStyle(node)
        const clipsX = clipValues.has(nodeStyle.overflowX)
        const clipsY = clipValues.has(nodeStyle.overflowY)
        const styleIsVisible = nodeStyle.display !== 'none' && nodeStyle.visibility !== 'hidden' && nodeStyle.visibility !== 'collapse' && Number(nodeStyle.opacity) !== 0
        if (!styleIsVisible || !area(nodeRect)) visibleByAncestors = false
        ancestors.push({ selector: selectorFor(node), tagName: node.tagName, id: node.id, className: typeof node.className === 'string' ? node.className : '', rect: rect(node), display: nodeStyle.display, visibility: nodeStyle.visibility, opacity: nodeStyle.opacity, overflowX: nodeStyle.overflowX, overflowY: nodeStyle.overflowY, clipsX, clipsY, isOwnTextElement: node === element })
        if (clipsX || clipsY || node === element) {
          clip = clipAxis(clip, nodeRect, clipsX, clipsY)
        }
      }
      ancestors.push({ selector: 'viewport', rect: rect({ getBoundingClientRect: () => viewport }), display: 'block', visibility: 'visible', opacity: '1', overflowX: 'hidden', overflowY: 'hidden', clipsX: true, clipsY: true, isViewport: true })
      const visibleRects = visibleByAncestors ? textRects.map((value) => intersect(value, clip)).filter(Boolean) : []
      const visibleArea = visibleRects.reduce((total, value) => total + value.width * value.height, 0)
      const textRect = union(textRects)
      const visibleRect = union(visibleRects)
      return {
        selector,
        rawText: element.textContent,
        text: element.textContent.trim(),
        element: { rect: rect(element), display: elementStyle.display, visibility: elementStyle.visibility, opacity: elementStyle.opacity, overflowX: elementStyle.overflowX, overflowY: elementStyle.overflowY, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, clientHeight: element.clientHeight, scrollHeight: element.scrollHeight },
        textRects: textRects.map((value) => ({ x: round(value.left), y: round(value.top), left: round(value.left), top: round(value.top), right: round(value.right), bottom: round(value.bottom), width: round(value.width), height: round(value.height) })),
        textRect: textRect && { x: round(textRect.left), y: round(textRect.top), left: round(textRect.left), top: round(textRect.top), right: round(textRect.right), bottom: round(textRect.bottom), width: round(textRect.width), height: round(textRect.height) },
        visibleRect: visibleRect && { x: round(visibleRect.left), y: round(visibleRect.top), left: round(visibleRect.left), top: round(visibleRect.top), right: round(visibleRect.right), bottom: round(visibleRect.bottom), width: round(visibleRect.width), height: round(visibleRect.height) },
        visibleArea: round(visibleArea),
        visible: visibleByAncestors && visibleArea > 0,
        clippingRect: { x: round(clip.left), y: round(clip.top), left: round(clip.left), top: round(clip.top), right: round(clip.right), bottom: round(clip.bottom), width: round(Math.max(0, clip.right - clip.left)), height: round(Math.max(0, clip.bottom - clip.top)) },
        ancestors,
        judgement: { actualTextVisible: visibleByAncestors && visibleArea > 0, ancestorStylesVisible: visibleByAncestors, rangeRectCount: textRects.length, clippedVisibleArea: round(visibleArea), reason: visibleByAncestors && visibleArea > 0 ? 'actual Range text intersects every clipping ancestor and viewport' : 'actual Range text has no visible intersection after ancestor visibility/clipping' },
      }
    }
    const textWithBox = (element, selector, extra = {}) => element ? { ...box(element), ...extra, actualText: textGeometry(element, selector) } : null
    const titleTextSelector = ${JSON.stringify(longSelector + ' .folder-card-name')}
    const tagsTextSelector = ${JSON.stringify(longSelector + ' .folder-card-tags')}
    const countTextSelector = ${JSON.stringify(longSelector + ' .folder-card-count')}
    const elements = {
      title: textWithBox(title, titleTextSelector, { textOverflow: title && getComputedStyle(title).textOverflow, whiteSpace: title && getComputedStyle(title).whiteSpace }),
      tags: textWithBox(tags, tagsTextSelector),
      tagItems: tagItems.map((item, index) => textWithBox(item, ${JSON.stringify(longSelector + ' .folder-card-tags .folder-tag:nth-of-type(')} + String(index + 1) + ')')),
      count: textWithBox(count, countTextSelector, { messageKey: 'common.folders.tree.childCount', expectedChildCount: 0 }),
      indicator: box(indicator),
    }
    const overlapTargets = [
      { name: 'title', value: contentBoxRect(title) },
      { name: 'tags', value: rawRect(tags) },
      { name: 'count', value: rawRect(count) },
      { name: 'indicator', value: rawRect(indicator) },
    ]
    const overlaps = []
    for (let index = 0; index < overlapTargets.length; index++) {
      for (let nextIndex = index + 1; nextIndex < overlapTargets.length; nextIndex++) {
        const first = overlapTargets[index]
        const second = overlapTargets[nextIndex]
        const overlapWidth = Math.max(0, Math.min(first.value ? first.value.right : 0, second.value ? second.value.right : 0) - Math.max(first.value ? first.value.left : 0, second.value ? second.value.left : 0))
        const overlapHeight = Math.max(0, Math.min(first.value ? first.value.bottom : 0, second.value ? second.value.bottom : 0) - Math.max(first.value ? first.value.top : 0, second.value ? second.value.top : 0))
        overlaps.push({ first: first.name, second: second.name, area: round(overlapWidth * overlapHeight) })
      }
    }
    const clippingAncestors = []
    for (let node = long; node; node = node.parentElement) {
      const nodeRect = rawRect(node)
      const nodeStyle = getComputedStyle(node)
      const clipsX = clipValues.has(nodeStyle.overflowX)
      const clipsY = clipValues.has(nodeStyle.overflowY)
      if (clipsX || clipsY) clippingAncestors.push({ selector: selectorFor(node), tagName: node.tagName, id: node.id, className: typeof node.className === 'string' ? node.className : '', overflowX: nodeStyle.overflowX, overflowY: nodeStyle.overflowY, rect: rect(node), clipsX, clipsY, outsideX: clipsX && (cardRect.left < nodeRect.left - 1 || cardRect.right > nodeRect.right + 1), outsideY: clipsY && (cardRect.top < nodeRect.top - 1 || cardRect.bottom > nodeRect.bottom + 1) })
    }
    return {
      resourceCount: content && content.querySelectorAll('.fixture-resource').length,
      folderCount: content && content.querySelectorAll('.folder-card--resource-library').length,
      longName: title && title.textContent.trim(),
      longTags: tagItems.length,
      longGeometry: {
        selector: ${JSON.stringify(longSelector)},
        viewport: { width: window.innerWidth, height: window.innerHeight },
        card: { ...box(long), rect: rect(long), clientWidth: long && long.clientWidth, scrollWidth: long && long.scrollWidth, clientHeight: long && long.clientHeight, scrollHeight: long && long.scrollHeight },
        scroll: { ...box(content), rect: rect(content), scrollTop: content && content.scrollTop, scrollHeight: content && content.scrollHeight, clientHeight: content && content.clientHeight, scrollWidth: content && content.scrollWidth, clientWidth: content && content.clientWidth },
        elements,
        withinCard: {
          titleContainer: within(rawRect(title), cardRect),
          titleText: within(elements.title && elements.title.actualText && elements.title.actualText.visibleRect, cardRect),
          tags: within(rawRect(tags), cardRect),
          tagItems: elements.tagItems.map((item) => within(item && item.actualText && item.actualText.visibleRect, cardRect)),
          count: within(elements.count && elements.count.actualText && elements.count.actualText.visibleRect, cardRect),
          indicator: within(rawRect(indicator), cardRect),
        },
        overlaps,
        clippingAncestors,
        page: { documentScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth },
      },
    }
  })()`
}

function assertLongFolderTextGeometry(folderOnly, width, longSelector) {
  const longGeometry = folderOnly.longGeometry
  assert(longGeometry && longGeometry.selector === longSelector && longGeometry.viewport.width === width, 'long folder geometry did not identify the expected selector and viewport at ' + String(width), longGeometry)
  const geometryElements = longGeometry.elements
  assert(longGeometry.card && longGeometry.card.visible && longGeometry.card.rect.width > 0 && longGeometry.card.rect.height > 0 && longGeometry.card.overflowX === 'hidden', 'long folder card is not a measurable clipped card at ' + String(width), longGeometry)
  const titleText = geometryElements.title && geometryElements.title.actualText
  assert(geometryElements.title && geometryElements.title.visible && titleText && titleText.selector === longSelector + ' .folder-card-name' && titleText.visible && titleText.visibleArea > 0 && titleText.visibleRect && titleText.text === folderOnly.longName, 'long folder title has no measurable visible actual text region at ' + String(width), geometryElements.title)
  assert(geometryElements.tags && geometryElements.tags.visible && geometryElements.tags.rect.width > 0 && geometryElements.tags.rect.height > 0 && geometryElements.tagItems.length >= 3 && geometryElements.tagItems.every((item) => item && item.visible && item.actualText && item.actualText.visible && item.actualText.visibleArea > 0 && item.actualText.visibleRect && item.actualText.text), 'long folder tags do not all have measurable visible actual text at ' + String(width), geometryElements)
  const countText = geometryElements.count && geometryElements.count.actualText
  assert(geometryElements.count && geometryElements.count.visible && geometryElements.count.text && geometryElements.count.rect.width > 0 && geometryElements.count.rect.height > 0 && countText && countText.selector === longSelector + ' .folder-card-count' && countText.visible && countText.visibleArea > 0 && countText.visibleRect && countText.text && countText.text !== geometryElements.count.messageKey && !countText.text.includes(geometryElements.count.messageKey) && countText.text.includes(String(geometryElements.count.expectedChildCount)), 'long folder child count has no real visible i18n text or mismatched childCount at ' + String(width), geometryElements.count)
  assert(geometryElements.indicator && geometryElements.indicator.visible && geometryElements.indicator.rect.width > 0 && geometryElements.indicator.rect.height > 0 && geometryElements.indicator.text === '', 'long folder expand indicator is not measurable and visible at ' + String(width), geometryElements.indicator)
  assert(Object.values(longGeometry.withinCard).every((value) => Array.isArray(value) ? value.every(Boolean) : value), 'long folder title/tags/count/indicator escape the card at ' + String(width), longGeometry.withinCard)
  assert(longGeometry.overlaps.every((item) => item.area <= 1), 'long folder title/tags/count/indicator overlap internally at ' + String(width), longGeometry.overlaps)
  assert(longGeometry.scroll && longGeometry.scroll.rect.width > 0 && longGeometry.scroll.rect.height > 0 && longGeometry.scroll.scrollWidth <= longGeometry.scroll.clientWidth + 1 && longGeometry.page.documentScrollWidth <= width + 1 && longGeometry.page.bodyScrollWidth <= width + 1, 'long folder scene has horizontal clipping/overflow at ' + String(width), longGeometry)
  assert(longGeometry.clippingAncestors.length > 0 && longGeometry.clippingAncestors.every((item) => !item.outsideX && !item.outsideY), 'long folder card escapes a clipping ancestor at ' + String(width), longGeometry.clippingAncestors)
  return longGeometry
}

async function runTextVisibilityNegativeChecks(cdp, longSelector, width) {
  const probes = [
    {
      name: 'title-completely-offscreen',
      apply: `(() => { const target = document.querySelector(${JSON.stringify(longSelector + ' .folder-card-name')}); if (!target) throw new Error('title probe target missing'); target.style.setProperty('text-indent', '-10000px'); return true })()`,
      restore: `(() => { const target = document.querySelector(${JSON.stringify(longSelector + ' .folder-card-name')}); if (target) target.style.removeProperty('text-indent'); return true })()`,
    },
    {
      name: 'inner-tags-clipping-zero',
      apply: `(() => { const target = document.querySelector(${JSON.stringify(longSelector + ' .folder-card-tags')}); if (!target) throw new Error('tags probe target missing'); target.style.setProperty('width', '0px'); target.style.setProperty('min-width', '0px'); target.style.setProperty('max-width', '0px'); target.style.setProperty('overflow', 'hidden'); return true })()`,
      restore: `(() => { const target = document.querySelector(${JSON.stringify(longSelector + ' .folder-card-tags')}); if (target) { target.style.removeProperty('width'); target.style.removeProperty('min-width'); target.style.removeProperty('max-width'); target.style.removeProperty('overflow') }; return true })()`,
    },
  ]
  const results = []
  for (const probe of probes) {
    let rejection = null
    let probeGeometry = null
    try {
      await cdp.evaluate(probe.apply)
      const probeFolder = await cdp.evaluate(folderOnlyGeometryExpression(longSelector))
      probeGeometry = probeFolder.longGeometry
      try {
        assertLongFolderTextGeometry(probeFolder, width, longSelector)
      } catch (error) {
        rejection = error
      }
    } finally {
      await cdp.evaluate(probe.restore)
    }
    assert(rejection, 'controlled text visibility probe was not rejected by the production geometry gate: ' + probe.name, probeGeometry)
    results.push({ name: probe.name, rejectedBy: rejection.message, titleVisibleArea: probeGeometry.elements.title.actualText.visibleArea, tagVisibleAreas: probeGeometry.elements.tagItems.map((item) => item.actualText.visibleArea), countVisibleArea: probeGeometry.elements.count.actualText.visibleArea })
  }
  console.log('[round23-layout] TEXT_VISIBILITY_NEGATIVE_PASS ' + JSON.stringify({ width, results }))
  throw new Error('controlled text visibility negative validation expected failure: ' + JSON.stringify(results.map((item) => ({ name: item.name, rejectedBy: item.rejectedBy }))))
}

function waitForChildClose(child, label, timeoutMs = 5000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve({ code: child ? child.exitCode : null, signal: child ? child.signalCode : null })
  }
  return new Promise((resolve, reject) => {
    let timer
    const cleanup = () => {
      clearTimeout(timer)
      child.removeListener('close', onClose)
      child.removeListener('error', onError)
    }
    const onClose = (code, signal) => {
      cleanup()
      resolve({ code, signal })
    }
    const onError = (error) => {
      cleanup()
      reject(new Error(label + ' emitted error: ' + error.message))
    }
    child.once('close', onClose)
    child.once('error', onError)
    timer = setTimeout(() => {
      cleanup()
      reject(new Error(label + ' did not close within ' + String(timeoutMs) + 'ms'))
    }, timeoutMs)
  })
}

function runTaskkill(pid, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let output = ''
    let timer
    const finish = (callback) => {
      clearTimeout(timer)
      callback()
    }
    killer.stdout.on('data', (data) => { output += data.toString() })
    killer.stderr.on('data', (data) => { output += data.toString() })
    killer.once('error', (error) => finish(() => reject(new Error('taskkill spawn failed: ' + error.message))))
    killer.once('close', (code, signal) => finish(() => {
      if (code !== 0) {
        reject(new Error('taskkill exited ' + String(code) + (signal ? ' signal=' + signal : '') + (output ? ': ' + output.trim() : '')))
        return
      }
      resolve({ code, signal, output: output.trim() })
    }))
    timer = setTimeout(() => {
      try { killer.kill() } catch (error) { reject(new Error('taskkill timeout and kill failed: ' + error.message)); return }
      reject(new Error('taskkill did not close within ' + String(timeoutMs) + 'ms'))
    }, timeoutMs)
  })
}

async function stopChild(child, label) {
  if (!child) return { code: null, signal: null, alreadyClosed: true }
  let terminateError = null
  if (child.exitCode === null && child.signalCode === null) {
    try {
      await runTaskkill(child.pid)
    } catch (error) {
      terminateError = error
    }
  }
  let closeResult
  try {
    closeResult = await waitForChildClose(child, label)
  } catch (error) {
    throw new Error(label + ' close failed: ' + error.message + (terminateError ? '; terminate failed: ' + terminateError.message : ''))
  }
  if (terminateError && child.exitCode === null && child.signalCode === null) {
    throw new Error(label + ' terminate failed: ' + terminateError.message)
  }
  return { ...closeResult, terminateError: terminateError ? terminateError.message : null }
}

async function closeWebSocket(ws, label) {
  if (!ws || ws.readyState === WebSocket.CLOSED) return
  await new Promise((resolve, reject) => {
    let timer
    const onClose = () => {
      clearTimeout(timer)
      resolve()
    }
    const onError = (error) => {
      clearTimeout(timer)
      reject(new Error(label + ' close failed: ' + error.message))
    }
    ws.once('close', onClose)
    ws.once('error', onError)
    try {
      ws.close()
    } catch (error) {
      clearTimeout(timer)
      ws.removeListener('close', onClose)
      ws.removeListener('error', onError)
      reject(new Error(label + ' close threw: ' + error.message))
      return
    }
    timer = setTimeout(() => {
      ws.removeListener('close', onClose)
      ws.removeListener('error', onError)
      reject(new Error(label + ' did not close within 3000ms'))
    }, 3000)
  })
}

function ownedTempPath(dir, expectedPrefix) {
  const tempRoot = path.resolve(os.tmpdir())
  const resolved = path.resolve(dir)
  const name = path.basename(resolved)
  if (resolved === tempRoot || !resolved.startsWith(tempRoot + path.sep) || !name.startsWith(expectedPrefix)) {
    throw new Error('refusing non-owned temp path: ' + resolved)
  }
  return resolved
}

async function cleanupOwnedTempDir(dir, expectedPrefix, label) {
  const resolved = ownedTempPath(dir, expectedPrefix)
  let lastError = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      if (fs.existsSync(resolved)) fs.rmSync(resolved, { recursive: true, force: false })
      const existsAfter = fs.existsSync(resolved)
      if (!existsAfter) {
        if (process.env.ROUND23_LAYOUT_CLEANUP_SELF_TEST === '1' && label === 'browser profile') {
          return { ok: false, path: resolved, existsAfter: false, attempts: attempt, error: 'injected cleanup failure after removal' }
        }
        return { ok: true, path: resolved, existsAfter: false, attempts: attempt }
      }
      lastError = new Error('path still exists after rmSync')
    } catch (error) {
      lastError = error
    }
    if (attempt < 3) await sleep(attempt * 150)
  }
  return { ok: false, path: resolved, existsAfter: fs.existsSync(resolved), attempts: 3, error: lastError ? lastError.message : 'unknown cleanup error' }
}

async function main() {
  let fixtureRoot
  let browserRoot
  let viteServer
  let edge
  let cdp
  let edgeOutput = ''
  let edgeSpawnError = null
  const evidence = []
  const ownedDirs = []
  const cleanupFailures = []
  let runError = null
  try {
    fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-round23-layout-'))
    ownedDirs.push({ path: fixtureRoot, prefix: 'grm-round23-layout-', label: 'fixture root' })
    browserRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-round23-edge-'))
    ownedDirs.push({ path: browserRoot, prefix: 'grm-round23-edge-', label: 'browser profile' })
    writeFixture(fixtureRoot)
    const [{ createServer }, { default: vuePlugin }] = await Promise.all([import('vite'), import('@vitejs/plugin-vue')])
    const vitePort = await freePort()
    viteServer = await createServer({
      root: fixtureRoot,
      configFile: false,
      plugins: [vuePlugin()],
       resolve: { alias: { vue: path.join(APP_ROOT, 'node_modules/vue'), pinia: path.join(APP_ROOT, 'node_modules/pinia'), '@resources': path.join(APP_ROOT, 'src/configs/resources') } },
      server: { host: '127.0.0.1', port: vitePort, strictPort: true, fs: { allow: [fixtureRoot, APP_ROOT] } },
      logLevel: 'error',
    })
    await viteServer.listen()
    const fixtureUrl = 'http://127.0.0.1:' + String(vitePort) + '/'

    const cdpPort = await freePort()
    const edgeExecutable = edgePath()
    edge = spawn(edgeExecutable, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--window-size=800,900',
      '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + String(cdpPort),
      '--user-data-dir=' + browserRoot, fixtureUrl,
    ], { cwd: APP_ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    edge.stdout.on('data', (data) => { edgeOutput += data.toString() })
    edge.stderr.on('data', (data) => { edgeOutput += data.toString() })
    edge.on('error', (error) => { edgeSpawnError = error })

    const target = await waitForTarget(cdpPort, () => {
      if (edgeSpawnError) return edgeSpawnError
      if (edge.exitCode !== null || edge.signalCode !== null) return new Error('Edge exited before CDP page target: code=' + String(edge.exitCode) + ' signal=' + String(edge.signalCode))
      return null
    })
    if (edgeSpawnError) throw new Error('Edge spawn failed for ' + edgeExecutable + ': ' + edgeSpawnError.message + '\n' + edgeOutput)
    cdp = await Cdp.connect(target.webSocketDebuggerUrl)
    await cdp.send('Runtime.enable')
    await cdp.send('Page.enable')
    await waitForFixture(cdp)

    for (const width of [800, 1100, 1440]) {
      await setViewport(cdp, width, fixtureUrl)
      await cdp.evaluate('window.__round23Layout.setActive("home")')
      await cdp.evaluate('window.__round23Layout.setLibraryPanels(false, false)')
      await sleep(100)
      const reset = await cdp.evaluate('(() => { const home = document.querySelector("#home-fixture .adaptive-workspace-shell__main"); home.scrollTop = 0; return { homeScrollTop: home.scrollTop } })()')
      assert(reset.homeScrollTop === 0, 'home scroll owner did not reset to zero at ' + String(width), reset)
      const homeBefore = await cdp.evaluate('(() => { const el = document.querySelector("#home-fixture .adaptive-workspace-shell__main"); return { clientHeight: el.clientHeight, scrollHeight: el.scrollHeight, scrollTop: el.scrollTop, overflowY: getComputedStyle(el).overflowY } })()')
      const homeAfter = await wheelToEnd(cdp, '#home-fixture .adaptive-workspace-shell__main')
      await cdp.evaluate('window.__round23Layout.setActive("library")')
      await waitForVisibleTarget(cdp, '#library-main-scroll')
      const centralReset = await cdp.evaluate('(() => { const el = document.querySelector("#library-main-scroll"); el.scrollTop = 0; return { centralScrollTop: el.scrollTop } })()')
      assert(centralReset.centralScrollTop === 0, 'central collection did not reset to zero after becoming visible at ' + String(width), centralReset)
      const centralBefore = await cdp.evaluate('(() => { const el = document.querySelector("#library-main-scroll"); return { clientHeight: el.clientHeight, scrollHeight: el.scrollHeight, scrollTop: el.scrollTop, overflowY: getComputedStyle(el).overflowY } })()')
      const centralAfter = await wheelToEnd(cdp, '#library-main-scroll')
      const centralVisibility = await cdp.evaluate(`(() => {
        const content = document.querySelector('#library-main-scroll')
        const last = content && content.querySelector('[data-resource-id="resource-79"]')
        const clipValues = new Set(['hidden', 'clip', 'auto', 'scroll'])
        const contentRect = content.getBoundingClientRect()
        const lastRect = last.getBoundingClientRect()
        const clippingAncestors = []
        for (let node = last; node; node = node.parentElement) {
          const style = getComputedStyle(node)
          const rect = node.getBoundingClientRect()
          const clipsX = clipValues.has(style.overflowX)
          const clipsY = clipValues.has(style.overflowY)
          clippingAncestors.push({
            id: node.id,
            className: typeof node.className === 'string' ? node.className : '',
            overflowX: style.overflowX,
            overflowY: style.overflowY,
            rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
            outsideX: clipsX && (lastRect.left < rect.left - 1 || lastRect.right > rect.right + 1),
            outsideY: clipsY && (lastRect.top < rect.top - 1 || lastRect.bottom > rect.bottom + 1),
          })
        }
        return {
          content: { x: Math.round(contentRect.x), y: Math.round(contentRect.y), width: Math.round(contentRect.width), height: Math.round(contentRect.height) },
          last: { id: last.getAttribute('data-resource-id'), x: Math.round(lastRect.x), y: Math.round(lastRect.y), width: Math.round(lastRect.width), height: Math.round(lastRect.height) },
          lastVisibleInContent: lastRect.top >= contentRect.top - 1 && lastRect.bottom <= contentRect.bottom + 1 && lastRect.left >= contentRect.left - 1 && lastRect.right <= contentRect.right + 1,
          clippingAncestors,
          ancestorsWithinBounds: clippingAncestors.every((item) => !item.outsideX && !item.outsideY),
        }
      })()`)
      const page = await cdp.evaluate('(() => { const root = document.querySelector(".fixture-root"); const content = document.querySelector("#library-main-scroll"); const r = content.getBoundingClientRect(); return { innerWidth: window.innerWidth, innerHeight: window.innerHeight, documentScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth, htmlOverflowX: getComputedStyle(document.documentElement).overflowX, bodyOverflowX: getComputedStyle(document.body).overflowX, fixtureRootOverflowX: getComputedStyle(root).overflowX, contentBoundary: { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) } } })()')
      assert(homeBefore.scrollHeight > homeBefore.clientHeight, 'home main is not long enough to scroll at ' + String(width), homeBefore)
      assert(homeBefore.scrollTop === 0, 'home main was not at zero before wheel at ' + String(width), homeBefore)
      assert(homeBefore.overflowY === 'auto', 'home main does not use shared scroll owner at ' + String(width), homeBefore)
      assert(homeAfter.scrollTop >= homeAfter.scrollHeight - homeAfter.clientHeight - 2, 'home wheel did not reach end at ' + String(width), homeAfter)
      assert(centralBefore.scrollHeight > centralBefore.clientHeight, 'central collection is not long enough to scroll at ' + String(width), centralBefore)
      assert(centralBefore.scrollTop === 0, 'central collection was not at zero before wheel at ' + String(width), centralBefore)
      assert(centralBefore.overflowY === 'auto', 'central collection does not use resource-content scroll owner at ' + String(width), centralBefore)
      assert(centralAfter.scrollTop >= centralAfter.scrollHeight - centralAfter.clientHeight - 2, 'central collection wheel did not reach end at ' + String(width), { centralBefore, centralAfter, centralVisibility })
      assert(centralVisibility.last.id === 'resource-79' && centralVisibility.lastVisibleInContent && centralVisibility.ancestorsWithinBounds, 'central collection last item is not visibly reachable at ' + String(width), centralVisibility)
      assert(page.htmlOverflowX !== 'hidden' && page.bodyOverflowX !== 'hidden' && page.fixtureRootOverflowX !== 'hidden', 'horizontal overflow is being hidden by the fixture at ' + String(width), page)
      assert(page.documentScrollWidth <= page.innerWidth && page.bodyScrollWidth <= page.innerWidth, 'page horizontal overflow at ' + String(width), page)
      evidence.push({ width, home: { before: homeBefore, after: homeAfter }, central: { before: centralBefore, after: centralAfter, visibility: centralVisibility }, panelsClosed: true, page })
    }

    const resourceCardEvidence = []
    for (const width of [767, 768, 800, 1100, 1440]) {
      await setViewport(cdp, width, fixtureUrl)
      await cdp.evaluate('window.__round23Layout.setActive("library"); window.__round23Layout.setCardScene(true); window.__round23Layout.setLibraryPanels(false, false)')
      await waitForVisibleTarget(cdp, '#library-main-scroll')
      await sleep(120)
      const cardReset = await cdp.evaluate('(() => { const el = document.querySelector("#library-main-scroll"); el.scrollTop = 0; return { scrollTop: el.scrollTop } })()')
      assert(cardReset.scrollTop === 0, 'real MediaCard collection did not reset to zero at ' + String(width), cardReset)
      const cardMetrics = await cdp.evaluate(`(() => {
        const content = document.querySelector('#library-main-scroll')
        const cards = [...document.querySelectorAll('#library-main-scroll .media-card--resource-library')]
        const first = cards[0]
        const title = first && first.querySelector('.media-title')
        const items = document.querySelector('#library-main-scroll .resource-collection__items')
        const cardRect = first && first.getBoundingClientRect()
        return {
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          cardCount: cards.length,
          buttonCount: document.querySelectorAll('#library-main-scroll .media-card--resource-library button.resource-library-action').length,
          first: first && { right: Math.round(cardRect.right), width: Math.round(cardRect.width), height: Math.round(cardRect.height), scrollWidth: first.scrollWidth, clientWidth: first.clientWidth },
          title: title && { clientWidth: title.clientWidth, scrollWidth: title.scrollWidth, overflow: getComputedStyle(title).overflow, textOverflow: getComputedStyle(title).textOverflow },
          gridTemplateColumns: items && getComputedStyle(items).gridTemplateColumns,
          content: content && { clientWidth: content.clientWidth, scrollWidth: content.scrollWidth, overflowX: getComputedStyle(content).overflowX },
          page: { documentScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth },
        }
      })()`)
      assert(cardMetrics.cardCount === 12 && cardMetrics.buttonCount === 12, 'resource card/button count mismatch at ' + String(width), cardMetrics)
      assert(cardMetrics.first && cardMetrics.first.width > 0 && cardMetrics.first.right <= cardMetrics.innerWidth + 1 && cardMetrics.first.scrollWidth <= cardMetrics.first.clientWidth + 1, 'resource card exceeds viewport at ' + String(width), cardMetrics)
      assert(cardMetrics.title && cardMetrics.title.clientWidth > 0 && cardMetrics.title.overflow === 'hidden' && cardMetrics.title.textOverflow === 'ellipsis', 'long resource title is not clipped at ' + String(width), cardMetrics)
      assert(cardMetrics.content && cardMetrics.content.scrollWidth <= cardMetrics.content.clientWidth + 1 && cardMetrics.page.documentScrollWidth <= cardMetrics.innerWidth && cardMetrics.page.bodyScrollWidth <= cardMetrics.innerWidth, 'resource card layout horizontally overflows at ' + String(width), cardMetrics)

      let cardCentral = null
      if (width >= 800) {
        const cardCentralBefore = await cdp.evaluate('(() => { const el = document.querySelector("#library-main-scroll"); return { clientHeight: el.clientHeight, scrollHeight: el.scrollHeight, scrollTop: el.scrollTop, overflowY: getComputedStyle(el).overflowY } })()')
        const cardCentralAfter = await wheelToEnd(cdp, '#library-main-scroll')
        const cardCentralVisibility = await readCardLastReachability(cdp)
        assert(cardCentralBefore.scrollHeight > cardCentralBefore.clientHeight && cardCentralBefore.scrollTop === 0 && cardCentralBefore.overflowY === 'auto', 'real MediaCard collection is not a measurable scroll owner at ' + String(width), cardCentralBefore)
        assert(cardCentralAfter.scrollTop >= cardCentralAfter.scrollHeight - cardCentralAfter.clientHeight - 2, 'real MediaCard collection wheel did not reach end at ' + String(width), { cardCentralBefore, cardCentralAfter })
        assert(cardCentralVisibility.last && cardCentralVisibility.last.id === 'resource-79' && cardCentralVisibility.lastVisibleInContent && cardCentralVisibility.ancestorsWithinBounds, 'real MediaCard last item is not visibly reachable at ' + String(width), cardCentralVisibility)
        cardCentral = { before: cardCentralBefore, after: cardCentralAfter, visibility: cardCentralVisibility }
        const cardTopAfterScroll = await cdp.evaluate('(() => { const el = document.querySelector("#library-main-scroll"); el.scrollTop = 0; return el.scrollTop })()')
        assert(cardTopAfterScroll === 0, 'real MediaCard collection did not return to zero before pointer input at ' + String(width), { cardTopAfterScroll })
      }

      const firstCard = await cdp.evaluate(`(() => { const el = document.querySelector('#library-main-scroll .media-card--resource-library[data-resource-id="resource-0"]'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * 0.68 } })()`)
      assert(firstCard && firstCard.x > 0 && firstCard.y > 0, 'long-title resource card is not clickable at ' + String(width), firstCard)
      const beforeClick = await cdp.evaluate('window.__round23Layout.state()')
      const physicalCard = await physicalClick(cdp, '#library-main-scroll .media-card--resource-library[data-resource-id="resource-0"]', { body: true })
      const afterClick = await cdp.evaluate('window.__round23Layout.state()')
      assert(afterClick.cardClickCount === beforeClick.cardClickCount + 1 && afterClick.cardSelectedId === 'resource-0' && afterClick.cardActionCount === beforeClick.cardActionCount, 'resource card primary click/action separation failed at ' + String(width), { beforeClick, afterClick })

      const perWidth = { metrics: cardMetrics, central: cardCentral, click: { before: beforeClick, after: afterClick, physical: physicalCard } }
      if (width === 1100) {
        const actionSelector = '#library-main-scroll .media-card--resource-library[data-resource-id="resource-0"] button.resource-library-action'
        const beforePhysicalAction = await cdp.evaluate('window.__round23Layout.state()')
        const physicalAction = await physicalClick(cdp, actionSelector)
        const afterPhysicalAction = await cdp.evaluate('window.__round23Layout.state()')
        assert(afterPhysicalAction.cardActionCount === beforePhysicalAction.cardActionCount + 1 && afterPhysicalAction.cardClickCount === beforePhysicalAction.cardClickCount, 'physical action button click duplicated or changed card click', { beforePhysicalAction, afterPhysicalAction, physicalAction })
        await cdp.evaluate('document.activeElement && document.activeElement.blur()')
        const tabResult = await tabToSelector(cdp, actionSelector)
        const beforeEnter = afterPhysicalAction
        await dispatchKey(cdp, 'Enter', 'Enter', 13)
        await sleep(40)
        const afterEnter = await cdp.evaluate('window.__round23Layout.state()')
        await dispatchKey(cdp, ' ', 'Space', 32)
        await sleep(40)
        const afterSpace = await cdp.evaluate('window.__round23Layout.state()')
        assert(tabResult.active.focusVisible && tabResult.active.visible, 'actual Tab did not visibly focus resource action', tabResult)
        assert(afterEnter.cardActionCount === beforeEnter.cardActionCount + 1 && afterEnter.cardClickCount === beforeEnter.cardClickCount, 'Enter duplicated or changed card click at action button', { beforeEnter, afterEnter })
        assert(afterSpace.cardActionCount === afterEnter.cardActionCount + 1 && afterSpace.cardClickCount === afterEnter.cardClickCount, 'Space duplicated or changed card click at action button', { afterEnter, afterSpace })
        const coverSelector = '#library-main-scroll .media-card--resource-library[data-resource-id="resource-1"]'
        const coverInitial = await cdp.evaluate(`(() => { const card = document.querySelector(${JSON.stringify(coverSelector)}); const img = card && card.querySelector('img'); return { src: img && img.getAttribute('src'), step: img && img.dataset.coverFallbackStep, display: img && getComputedStyle(img).display, placeholder: Boolean(card && card.querySelector('.resource-library-cover-fallback')) } })()`)
        const coverSteps = []
        for (let step = 1; step <= 3; step++) {
          await cdp.evaluate(`(() => { const card = document.querySelector(${JSON.stringify(coverSelector)}); const img = card && card.querySelector('img'); if (!img) throw new Error('cover image not found at fallback step ${step}'); img.dispatchEvent(new Event('error')) })()`)
          coverSteps.push(await cdp.evaluate(`(() => { const card = document.querySelector(${JSON.stringify(coverSelector)}); const img = card && card.querySelector('img'); return { src: img && img.getAttribute('src'), step: img && img.dataset.coverFallbackStep, display: img && getComputedStyle(img).display, placeholder: Boolean(card && card.querySelector('.resource-library-cover-fallback')) } })()`))
        }
        await sleep(80)
        const coverTerminal = await cdp.evaluate(`(() => { const card = document.querySelector(${JSON.stringify(coverSelector)}); const img = card && card.querySelector('img'); const fallback = card && card.querySelector('.resource-library-cover-fallback'); return { src: img && img.getAttribute('src'), step: img && img.dataset.coverFallbackStep, display: img && getComputedStyle(img).display, placeholder: Boolean(fallback), placeholderText: fallback && fallback.textContent.trim() } })()`)
        assert(coverTerminal.step === 'end' && coverTerminal.src === null && coverTerminal.display === 'none' && coverTerminal.placeholder && coverTerminal.placeholderText, 'cover fallback did not reach terminal placeholder', { coverInitial, coverSteps, coverTerminal })
        await cdp.evaluate('window.dispatchEvent(new CustomEvent("appearance-changed", { detail: { themeId: "d" } }))')
        await sleep(80)
        const coverAfterTheme = await cdp.evaluate(`(() => { const card = document.querySelector(${JSON.stringify(coverSelector)}); const img = card && card.querySelector('img'); return { src: img && img.getAttribute('src'), step: img && img.dataset.coverFallbackStep, display: img && getComputedStyle(img).display, placeholder: Boolean(card && card.querySelector('.resource-library-cover-fallback')) } })()`)
        assert(coverAfterTheme.placeholder === false && coverAfterTheme.display !== 'none' && coverAfterTheme.step === undefined, 'cover fallback did not reset after theme change', { coverTerminal, coverAfterTheme })
        perWidth.keyboard = { physicalAction, tab: tabResult, beforeEnter, afterEnter, afterSpace }
        perWidth.cover = { initial: coverInitial, terminal: coverTerminal, afterTheme: coverAfterTheme }
      }
      resourceCardEvidence.push({ width, ...perWidth })
    }
    evidence.push({ resourceCards: resourceCardEvidence })

    const folderCardEvidence = []
    for (const width of [800, 1100, 1440]) {
      await setViewport(cdp, width, fixtureUrl)
      await cdp.evaluate('window.__round23Layout.setActive("library"); window.__round23Layout.setCardScene(false); window.__round23Layout.setFolderScene("mixed"); window.__round23Layout.setLibraryPanels(false, false); window.__round23Layout.setFolderState([])')
      const rootSelector = '#library-main-scroll .fixture-folder-central[data-folder-id="fixture-folder-root"] .folder-card--resource-library'
      await waitForVisibleTarget(cdp, rootSelector)
      await sleep(120)
      const collapsed = await cdp.evaluate(`(() => {
        const content = document.querySelector('#library-main-scroll')
        const collection = content && content.querySelector('.resource-collection')
        const list = collection && collection.querySelector('.resource-collection__items')
        const directItems = list ? [...list.children] : []
        const card = content && content.querySelector('[data-folder-id="fixture-folder-root"] .folder-card--resource-library')
        const rect = card && card.getBoundingClientRect()
        const resourceIndex = directItems.findIndex((item) => item.querySelector('.fixture-resource'))
        const folderIndex = directItems.findIndex((item) => item.querySelector('[data-folder-id="fixture-folder-root"]'))
        const structure = { content: Boolean(content), collection: Boolean(collection), base: Boolean(collection && collection.closest('.base-view')), frame: Boolean(collection && collection.closest('.library-page-frame')), main: Boolean(collection && collection.closest('.adaptive-workspace-shell__main')) }
        return { ...structure, resourceCount: content && content.querySelectorAll('.fixture-resource').length, folderCount: content && content.querySelectorAll('.folder-card--resource-library').length, resourceIndex, folderIndex, rootExpanded: card && card.getAttribute('aria-expanded'), glyph: Boolean(card && card.querySelector('[data-folder-glyph="true"]')), name: card && card.querySelector('.folder-card-name') && card.querySelector('.folder-card-name').textContent.trim(), rect: rect && { right: Math.round(rect.right), width: Math.round(rect.width), height: Math.round(rect.height) }, page: { documentScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth } }
      })()`)
      assert(collapsed.content && collapsed.collection && collapsed.base && collapsed.frame && collapsed.main && collapsed.resourceCount === 12 && collapsed.folderCount === 1 && collapsed.resourceIndex >= 0 && collapsed.folderIndex > collapsed.resourceIndex && collapsed.rootExpanded === 'false' && collapsed.glyph && collapsed.name === '真实文件夹入口', 'central D folder collection structure failed at ' + String(width), collapsed)
      assert(collapsed.rect && collapsed.rect.width > 0 && collapsed.rect.right <= width + 1 && collapsed.page.documentScrollWidth <= width + 1 && collapsed.page.bodyScrollWidth <= width + 1, 'central D folder card horizontally overflows at ' + String(width), collapsed)

      await cdp.evaluate('window.__round23Layout.setFolderScene("only"); window.__round23Layout.setFolderState([])')
      await waitForVisibleTarget(cdp, rootSelector)
      const longSelector = '#library-main-scroll .fixture-folder-central[data-folder-id="fixture-folder-long"] .folder-card--resource-library'
      await waitForVisibleTarget(cdp, longSelector)
      const folderOnly = await cdp.evaluate(folderOnlyGeometryExpression(longSelector))
      assert(folderOnly.resourceCount === 0 && folderOnly.folderCount === 2 && folderOnly.longName && folderOnly.longName.length > 20 && folderOnly.longTags >= 3, 'folder-only central scene did not preserve long-name/tag folder content at ' + String(width), folderOnly)
      assertLongFolderTextGeometry(folderOnly, width, longSelector)
      if (process.env.ROUND23_LAYOUT_TEXT_VISIBILITY_SELF_TEST === '1' && width === 800) {
        await runTextVisibilityNegativeChecks(cdp, longSelector, width)
      }
      await cdp.evaluate('document.activeElement && document.activeElement.blur()')
      const longTab = await tabToSelector(cdp, longSelector)
      const longFocus = await cdp.evaluate(`(() => {
        const content = document.querySelector('#library-main-scroll')
        const card = document.querySelector(${JSON.stringify(longSelector)})
        if (!content || !card) return { selector: ${JSON.stringify(longSelector)}, active: false, focusVisible: false, visible: false, card: null, outline: null, content: null, clippingAncestors: [], outlineWithinContent: false, outlineAncestorsWithinBounds: false }
        const round = (value) => Math.round(value * 100) / 100
        const rawRect = (element) => element.getBoundingClientRect()
        const rect = (element) => { const value = rawRect(element); return { x: round(value.x), y: round(value.y), left: round(value.left), top: round(value.top), right: round(value.right), bottom: round(value.bottom), width: round(value.width), height: round(value.height) } }
        const cardRect = rawRect(card)
        const contentRect = rawRect(content)
        const style = getComputedStyle(card)
        const outlineWidth = parseFloat(style.outlineWidth || '0') || 0
        const outlineOffset = parseFloat(style.outlineOffset || '0') || 0
        const outlineRect = { left: cardRect.left - outlineWidth - outlineOffset, right: cardRect.right + outlineWidth + outlineOffset, top: cardRect.top - outlineWidth - outlineOffset, bottom: cardRect.bottom + outlineWidth + outlineOffset, width: cardRect.width + 2 * (outlineWidth + outlineOffset), height: cardRect.height + 2 * (outlineWidth + outlineOffset) }
        const clipValues = new Set(['hidden', 'clip', 'auto', 'scroll'])
        const clippingAncestors = []
        for (let node = card.parentElement; node; node = node.parentElement) {
          const nodeRect = rawRect(node)
          const nodeStyle = getComputedStyle(node)
          const clipsX = clipValues.has(nodeStyle.overflowX)
          const clipsY = clipValues.has(nodeStyle.overflowY)
          if (clipsX || clipsY) clippingAncestors.push({ tagName: node.tagName, id: node.id, className: typeof node.className === 'string' ? node.className : '', overflowX: nodeStyle.overflowX, overflowY: nodeStyle.overflowY, rect: rect(node), clipsX, clipsY, outsideX: clipsX && (outlineRect.left < nodeRect.left - 1 || outlineRect.right > nodeRect.right + 1), outsideY: clipsY && (outlineRect.top < nodeRect.top - 1 || outlineRect.bottom > nodeRect.bottom + 1) })
        }
        return { selector: ${JSON.stringify(longSelector)}, active: document.activeElement === card, focusVisible: card.matches(':focus-visible'), visible: cardRect.width > 0 && cardRect.height > 0 && cardRect.top >= 0 && cardRect.bottom <= window.innerHeight, card: rect(card), outline: { rect: { x: round(outlineRect.left), y: round(outlineRect.top), left: round(outlineRect.left), top: round(outlineRect.top), right: round(outlineRect.right), bottom: round(outlineRect.bottom), width: round(outlineRect.width), height: round(outlineRect.height) }, style: style.outlineStyle, width: outlineWidth, offset: outlineOffset, color: style.outlineColor }, content: rect(content), outlineWithinContent: outlineRect.left >= contentRect.left - 1 && outlineRect.right <= contentRect.right + 1 && outlineRect.top >= contentRect.top - 1 && outlineRect.bottom <= contentRect.bottom + 1, clippingAncestors, outlineAncestorsWithinBounds: clippingAncestors.every((item) => !item.outsideX && !item.outsideY) }
      })()`)
      folderOnly.longFocus = { tab: longTab, ...longFocus }
      assert(longTab.active && longTab.active.focusVisible && longTab.active.visible && longFocus.active && longFocus.focusVisible && longFocus.outline && longFocus.outline.style !== 'none' && longFocus.outline.width > 0 && longFocus.outline.rect.width > 0 && longFocus.outline.rect.height > 0 && longFocus.outlineWithinContent && longFocus.outlineAncestorsWithinBounds, 'actual Tab did not produce a geometrically visible focus outline for the long folder at ' + String(width), folderOnly.longFocus)
      await cdp.evaluate('window.__round23Layout.setFolderScene("mixed"); window.__round23Layout.setFolderState([])')
      await waitForVisibleTarget(cdp, rootSelector)

      const centralBefore = await cdp.evaluate('(() => { const el = document.querySelector("#library-main-scroll"); return { clientHeight: el.clientHeight, scrollHeight: el.scrollHeight, scrollTop: el.scrollTop, overflowY: getComputedStyle(el).overflowY } })()')
      const centralAfterWheel = await wheelToEnd(cdp, '#library-main-scroll')
      const centralLast = await readFolderLastReachability(cdp, rootSelector)
      assert(centralBefore.scrollHeight > centralBefore.clientHeight && centralBefore.scrollTop === 0 && centralBefore.overflowY === 'auto', 'central folder collection is not a measurable scroll owner at ' + String(width), centralBefore)
      assert(centralAfterWheel.scrollTop >= centralAfterWheel.scrollHeight - centralAfterWheel.clientHeight - 2 && centralLast.lastVisibleInContent && centralLast.ancestorsWithinBounds, 'central wheel did not visibly reach the last folder item at ' + String(width), { centralBefore, centralAfterWheel, centralLast })

      const rootClick = await physicalClick(cdp, rootSelector, { body: true })
      const childSelector = '#library-main-scroll [data-folder-id="fixture-folder-child"] .folder-card--resource-library'
      await waitForVisibleTarget(cdp, childSelector)
      await cdp.evaluate(`document.querySelector(${JSON.stringify(childSelector)}).scrollIntoView({ block: 'center' })`)
      const afterRootExpand = await cdp.evaluate(`(() => { const content = document.querySelector('#library-main-scroll'); const card = content.querySelector('[data-folder-id="fixture-folder-root"] .folder-card--resource-library'); return { cardCount: content.querySelectorAll('.folder-card--resource-library').length, rootExpanded: card.getAttribute('aria-expanded'), state: window.__round23Layout.state() } })()`)
      assert(afterRootExpand.cardCount === 2 && afterRootExpand.rootExpanded === 'true' && afterRootExpand.state.folderToggleCount === 1 && afterRootExpand.state.folderExpandedIds.includes('fixture-folder-root'), 'root folder did not expand exactly once at ' + String(width), { rootClick, afterRootExpand })

      const childClick = await physicalClick(cdp, childSelector, { body: true })
      const grandchildSelector = '#library-main-scroll [data-folder-id="fixture-folder-grandchild"] .folder-card--resource-library'
      await waitForVisibleTarget(cdp, grandchildSelector)
      await cdp.evaluate(`document.querySelector(${JSON.stringify(grandchildSelector)}).scrollIntoView({ block: 'center' })`)
      const afterChildExpand = await cdp.evaluate(`(() => { const content = document.querySelector('#library-main-scroll'); const card = content.querySelector('[data-folder-id="fixture-folder-child"] .folder-card--resource-library'); return { cardCount: content.querySelectorAll('.folder-card--resource-library').length, childExpanded: card.getAttribute('aria-expanded'), state: window.__round23Layout.state() } })()`)
      assert(afterChildExpand.cardCount === 3 && afterChildExpand.childExpanded === 'true' && afterChildExpand.state.folderToggleCount === 2 && afterChildExpand.state.folderExpandedIds.includes('fixture-folder-child'), 'recursive child folder did not expand exactly once at ' + String(width), { childClick, afterChildExpand })

      const beforeContext = await cdp.evaluate('window.__round23Layout.state()')
      await physicalContextMenu(cdp, grandchildSelector)
      const afterContext = await cdp.evaluate('window.__round23Layout.state()')
      assert(afterContext.folderContextMenuCount === beforeContext.folderContextMenuCount + 1 && afterContext.folderToggleCount === beforeContext.folderToggleCount && afterContext.folderExpandedIds.length === beforeContext.folderExpandedIds.length, 'folder context menu changed expansion state at ' + String(width), { beforeContext, afterContext })

      await cdp.evaluate('document.activeElement && document.activeElement.blur()')
      const tabResult = await tabToSelector(cdp, rootSelector)
      assert(tabResult.active.focusVisible && tabResult.active.visible, 'actual Tab did not visibly focus the central root folder at ' + String(width), tabResult)
      await dispatchKey(cdp, 'Enter', 'Enter', 13)
      await sleep(60)
      const afterEnter = await cdp.evaluate('window.__round23Layout.state()')
      assert(afterEnter.folderToggleCount === beforeContext.folderToggleCount + 1 && !afterEnter.folderExpandedIds.includes('fixture-folder-root'), 'folder Enter did not toggle root exactly once at ' + String(width), { beforeContext, afterEnter })
      await dispatchKey(cdp, ' ', 'Space', 32)
      await sleep(60)
      const afterSpace = await cdp.evaluate('window.__round23Layout.state()')
      assert(afterSpace.folderToggleCount === afterEnter.folderToggleCount + 1 && afterSpace.folderExpandedIds.includes('fixture-folder-root'), 'folder Space did not toggle root exactly once at ' + String(width), { afterEnter, afterSpace })
      folderCardEvidence.push({ width, collapsed, folderOnly, central: { before: centralBefore, afterWheel: centralAfterWheel, last: centralLast }, afterRootExpand, afterChildExpand, context: { before: beforeContext, after: afterContext }, keyboard: { tab: tabResult, afterEnter, afterSpace } })
    }
    evidence.push({ folderCards: folderCardEvidence })

    await cdp.evaluate('window.__round23Layout.setCardScene(false)')
    await sleep(600)
    for (const width of [800, 1100, 1440]) {
      await setViewport(cdp, width, fixtureUrl)
      await cdp.evaluate('window.__round23Layout.setViewportKey()')
      await waitForVisibleTarget(cdp, '#library-fixture')
      await sleep(120)
      await cdp.evaluate('window.__round23Layout.setActive("library")')
      await cdp.evaluate('window.__round23Layout.setLibraryPanels(true, true)')
      await sleep(120)
      const layout = await cdp.evaluate(`(() => {
        const root = document.querySelector('#library-fixture')
        const main = root.querySelector('.adaptive-workspace-shell__main')
        const backdrop = root.querySelector('.adaptive-workspace-shell__backdrop')
        const left = root.querySelector('.adaptive-workspace-shell__panel--left')
        const right = root.querySelector('.adaptive-workspace-shell__panel--right')
        const tree = root.querySelector('.resource-library-folder-tree__body')
        const viewport = { width: window.innerWidth, height: window.innerHeight }
        const box = (el) => el ? (() => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } })() : null
         return { viewport, mode: root.getAttribute('data-viewport-mode'), fixtureState: window.__round23Layout.state(), overlayCount: root.querySelectorAll('.adaptive-workspace-shell__panel--overlay').length, mainOverflowY: getComputedStyle(main).overflowY, backdrop: box(backdrop), left: box(left), right: box(right), tree: box(tree), page: { documentScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth } }
      })()`)
      assert(layout.page.documentScrollWidth <= layout.viewport.width && layout.page.bodyScrollWidth <= layout.viewport.width, 'library page horizontal overflow at ' + String(width), layout)
      if (width >= 1440) {
        assert(layout.mode === 'desktop' && layout.overlayCount === 0 && layout.backdrop === null, '1440 library panels are not inline', layout)
      } else {
        assert(layout.mode === (width <= 800 ? 'compact' : 'tablet'), 'responsive mode mismatch at ' + String(width), layout)
        assert(layout.overlayCount === (width <= 800 ? 2 : 1), 'overlay count mismatch at ' + String(width), layout)
      }
      evidence.push({ width, library: layout })
    }

    for (const width of [1101, 1439]) {
      await setViewport(cdp, width, fixtureUrl)
      await cdp.evaluate('window.__round23Layout.setActive("library")')
      await cdp.evaluate('window.__round23Layout.setLibraryPanels(true, true)')
      await sleep(120)
       const boundary = await cdp.evaluate('(() => { const root = document.querySelector("#library-fixture"); const l = root.querySelector(".adaptive-workspace-shell__panel--left").getBoundingClientRect(); const r = root.querySelector(".adaptive-workspace-shell__panel--right").getBoundingClientRect(); const c = document.querySelector("#library-main-scroll"); return { innerWidth: window.innerWidth, mode: root.getAttribute("data-viewport-mode"), leftWidth: Math.round(l.width), rightWidth: Math.round(r.width), centralClientHeight: c.clientHeight, centralScrollHeight: c.scrollHeight, centralOverflowY: getComputedStyle(c).overflowY, horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth, htmlOverflowX: getComputedStyle(document.documentElement).overflowX, bodyOverflowX: getComputedStyle(document.body).overflowX } })()')
       assert(boundary.mode === 'desktop', '1101/1439 boundary unexpectedly left desktop mode', boundary)
       assert(boundary.horizontalOverflow === false, '1101/1439 boundary horizontally overflows', boundary)
       assert(boundary.centralClientHeight > 0 && boundary.centralScrollHeight > boundary.centralClientHeight && boundary.centralOverflowY === 'auto', 'central collection boundary is not measurable at ' + String(width), boundary)
       assert(boundary.htmlOverflowX !== 'hidden' && boundary.bodyOverflowX !== 'hidden', 'boundary hides horizontal overflow at ' + String(width), boundary)
      evidence.push({ width, boundary })
    }

    for (const width of [800, 1100, 1440]) {
      await setViewport(cdp, width, fixtureUrl)
      await cdp.evaluate('window.__round23Layout.setActive("library")')
      await cdp.evaluate('window.__round23Layout.setLibraryPanels(true, false)')
      await sleep(100)
      const leftBefore = await cdp.evaluate('(() => { const el = document.querySelector("#library-fixture .resource-library-folder-tree__body"); return { clientHeight: el.clientHeight, scrollHeight: el.scrollHeight, scrollTop: el.scrollTop, overflowY: getComputedStyle(el).overflowY } })()')
      const leftAfter = await wheelToEnd(cdp, '#library-fixture .resource-library-folder-tree__body')
      await cdp.evaluate('window.__round23Layout.setLibraryPanels(false, true)')
      await sleep(100)
      const rightBefore = await cdp.evaluate('(() => { const el = document.querySelector("#library-fixture .adaptive-workspace-shell__panel--right"); return { clientHeight: el.clientHeight, scrollHeight: el.scrollHeight, scrollTop: el.scrollTop, overflowY: getComputedStyle(el).overflowY } })()')
      const rightAfter = await wheelToEnd(cdp, '#library-fixture .adaptive-workspace-shell__panel--right')
      assert(leftBefore.scrollHeight > leftBefore.clientHeight && leftAfter.scrollTop >= leftAfter.scrollHeight - leftAfter.clientHeight - 2, 'long left panel is not reachable at ' + String(width), { leftBefore, leftAfter })
      assert(rightBefore.scrollHeight > rightBefore.clientHeight && rightAfter.scrollTop >= rightAfter.scrollHeight - rightAfter.clientHeight - 2, 'long right panel is not reachable at ' + String(width), { rightBefore, rightAfter })
      evidence.push({ width, columns: { leftBefore, leftAfter, rightBefore, rightAfter } })
    }

    for (const width of [1100, 800]) {
      await setViewport(cdp, width, fixtureUrl)
      await cdp.evaluate('window.__round23Layout.setActive("library")')
      await cdp.evaluate('window.__round23Layout.setLibraryPanels(true, true)')
      await sleep(120)
      await waitForVisibleTarget(cdp, '#library-fixture .adaptive-workspace-shell__backdrop')
      const overlay = await cdp.evaluate('(() => { const el = document.querySelector("#library-fixture .adaptive-workspace-shell__backdrop"); const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, innerWidth: window.innerWidth, innerHeight: window.innerHeight } })()')
      assert(Math.abs(overlay.x) < 1 && Math.abs(overlay.y) < 1 && Math.abs(overlay.width - overlay.innerWidth) < 1 && Math.abs(overlay.height - overlay.innerHeight) < 1, 'window-level backdrop geometry failed at ' + String(width), overlay)

      await cdp.evaluate('document.querySelector("#library-fixture .adaptive-workspace-shell__backdrop").click()')
      await sleep(80)
      const afterBackdrop = await cdp.evaluate('window.__round23Layout.state()')
      const backdropCloses = width <= 800
        ? afterBackdrop.libraryLeftOpen === false && afterBackdrop.libraryRightOpen === false
        : afterBackdrop.libraryLeftOpen === true && afterBackdrop.libraryRightOpen === false
      assert(backdropCloses, 'backdrop did not close the overlay panel(s) at ' + String(width), afterBackdrop)

      await cdp.evaluate('document.querySelector("#library-fixture .adaptive-workspace-shell__toggle--right").click()')
      await sleep(80)
      const afterButton = await cdp.evaluate('window.__round23Layout.state()')
      assert(afterButton.libraryRightOpen === true && afterButton.libraryLeftOpen === (width > 800), 'right button did not reopen controlled panel at ' + String(width), afterButton)
      await cdp.evaluate('document.querySelector("#library-right-close").click()')
      await sleep(80)
      const afterCloseButton = await cdp.evaluate('window.__round23Layout.state()')
      assert(afterCloseButton.libraryRightOpen === false && (width <= 800 || afterCloseButton.libraryLeftOpen === true), 'right close button did not update controlled state at ' + String(width), afterCloseButton)

      await cdp.evaluate('window.__round23Layout.setLibraryPanels(true, true)')
      await sleep(80)
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
      await sleep(80)
      const afterEscape = await cdp.evaluate('window.__round23Layout.state()')
      const escapeCloses = width <= 800
        ? afterEscape.libraryLeftOpen === false && afterEscape.libraryRightOpen === false
        : afterEscape.libraryLeftOpen === true && afterEscape.libraryRightOpen === false
      assert(escapeCloses, 'Escape did not close the overlay panel(s) at ' + String(width), afterEscape)
      evidence.push({ width, overlay, closeStates: { afterBackdrop, afterButton, afterCloseButton, afterEscape } })
    }

    await setViewport(cdp, 1100, fixtureUrl)
    await cdp.evaluate('window.__round23Layout.setActive("library")')
    await cdp.evaluate('window.__round23Layout.setLibraryPanels(false, false); document.body.setAttribute("tabindex", "-1"); document.body.focus()')
    await sleep(80)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 })
    await sleep(50)
    const focus = await cdp.evaluate('(() => { const el = document.activeElement; if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { tag: el.tagName, className: el.className, ariaLabel: el.getAttribute("aria-label"), focusVisible: el.matches(":focus-visible"), outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth, boxShadow: cs.boxShadow, visible: r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight } })()')
    assert(focus && focus.focusVisible && focus.visible && (focus.outlineStyle !== 'none' || focus.boxShadow !== 'none'), 'keyboard focus is not visibly styled', focus)
    evidence.push({ focus })

    const pageErrors = cdp.events.filter((event) => event.method === 'Runtime.exceptionThrown').length
    assert(pageErrors === 0, 'browser page reported uncaught exceptions', { pageErrors })
    evidence.push({ pageErrors })
  } catch (error) {
    runError = error
  } finally {
    if (cdp && cdp.ws) {
      try {
        await closeWebSocket(cdp.ws, 'CDP websocket')
      } catch (error) {
        cleanupFailures.push({ path: 'CDP websocket', existsAfter: null, attempts: 1, error: error.message })
      }
    }
    if (edge) {
      try {
        await stopChild(edge, 'Edge process')
      } catch (error) {
        cleanupFailures.push({ path: edge.pid ? 'Edge pid ' + String(edge.pid) : 'Edge process', existsAfter: null, attempts: 1, error: error.message })
      }
    }
    if (viteServer) {
      try {
        await Promise.race([
          viteServer.close(),
          sleep(5000).then(() => { throw new Error('Vite server did not close within 5000ms') }),
        ])
      } catch (error) {
        cleanupFailures.push({ path: 'Vite server', existsAfter: null, attempts: 1, error: error.message })
      }
    }
    for (const owned of ownedDirs) {
      try {
        const result = await cleanupOwnedTempDir(owned.path, owned.prefix, owned.label)
        if (!result.ok) cleanupFailures.push(result)
      } catch (error) {
        cleanupFailures.push({ path: path.resolve(owned.path), existsAfter: fs.existsSync(path.resolve(owned.path)), attempts: 1, error: error.message })
      }
    }
  }

  if (runError) {
    const controlledNegative = process.env.ROUND23_LAYOUT_TEXT_VISIBILITY_SELF_TEST === '1' && runError && runError.message && runError.message.startsWith('controlled text visibility negative validation expected failure:')
    console.error('[round23-layout] ' + (controlledNegative ? 'EXPECTED_CONTROLLED_FAILURE ' : 'FAIL ') + (runError && runError.stack ? runError.stack : String(runError)))
    if (edgeOutput) console.error('[round23-layout] edgeOutput=' + edgeOutput.trim())
  }
  if (cleanupFailures.length > 0) {
    console.error('[round23-layout] CLEANUP_FAIL ' + JSON.stringify(cleanupFailures))
  }
  if (runError || cleanupFailures.length > 0) {
    if (!runError && cleanupFailures.length > 0) console.error('[round23-layout] FAIL cleanup incomplete; PASS withheld')
    process.exitCode = 1
    return
  }

  console.log('[round23-layout] PASS')
  for (const item of evidence) console.log('[round23-layout] ' + JSON.stringify(item))
  console.log('[round23-layout] pageErrors=0; fixture uses memory-only rows; production electronAPI absent; SaveData untouched; owned temp dirs verified absent: ' + JSON.stringify(ownedDirs.map((owned) => path.resolve(owned.path))))
}

main().catch((error) => {
  console.error('[round23-layout] FAIL ' + (error && error.stack ? error.stack : String(error)))
  process.exitCode = 1
})
