import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
const nodePath = 'C:\\Program Files\\nodejs\\node.exe'
const serverEntry = path.join(root, 'node_modules', 'chrome-devtools-mcp', 'build', 'src', 'bin', 'chrome-devtools-mcp.js')
const serverArgs = [
  '--browserUrl=http://127.0.0.1:49323',
  '--no-usage-statistics',
  '--no-performance-crux',
]
const projectRoot = path.resolve(root, '..', '..')
const appRoot = path.join(projectRoot, '.grm-workspaces', 'refresh-a7fb42f-20261017', 'green-resources-manager')
const appIndex = path.join(appRoot, 'dist', 'index.html')
const appIndexUrl = pathToFileURL(appIndex).href
const bLightScreenshotDirectory = path.join(projectRoot, '.grm-workspaces', 'refresh-a7fb42f-20261017', 'qa', 'windows-six-resources-20261017', 'evidence', 'b-cohesion-r2')
const novelsOverlayScreenshotPath = path.join(bLightScreenshotDirectory, 'novels-overlay-light-800.png')
const protocolVersion = '2025-11-25'
const endpoint = Object.freeze({ hostname: '127.0.0.1', port: 49323, path: '/json/list' })
const maxDiscoveryBytes = 1024 * 1024
const maxMcpMessageBytes = 16 * 1024 * 1024
const readOnlyToolNames = ['list_pages', 'take_snapshot', 'list_console_messages', 'evaluate_script']
const backgroundProviderStatusToolNames = ['list_pages', 'evaluate_script']
const bThemeToolNames = [...readOnlyToolNames, 'emulate', 'take_screenshot']
const novelsOverlayToolNames = [...bThemeToolNames, 'click', 'press_key']
const filterGlassInlineToolNames = [...readOnlyToolNames, 'take_screenshot']
const filterGlassColorInlineToolNames = [...filterGlassInlineToolNames, 'emulate', 'click']
const filterGlassCompactInlineToolNames = [...filterGlassColorInlineToolNames, 'wait_for']
const fixedZoomInlineToolNames = ['list_pages', 'take_snapshot', 'evaluate_script', 'take_screenshot']
const fixedZoomModeByArgument = Object.freeze({
  '--zoom-100-inline-smoke': Object.freeze({ mode: 'zoom-100-inline-smoke', percent: 100 }),
  '--zoom-125-inline-smoke': Object.freeze({ mode: 'zoom-125-inline-smoke', percent: 125 }),
  '--zoom-150-inline-smoke': Object.freeze({ mode: 'zoom-150-inline-smoke', percent: 150 }),
  '--zoom-200-inline-smoke': Object.freeze({ mode: 'zoom-200-inline-smoke', percent: 200 }),
  '--zoom-200-interaction-inline-smoke': Object.freeze({
    mode: 'zoom-200-interaction-inline-smoke',
    percent: 200,
    interactionWindow: true,
  }),
})
const toolSchemaNames = bThemeToolNames
const readOnlyFunction = [
  '() => {',
  '  const selectors = [',
  '    ".grm-desktop-frame",',
  '    ".grm-desktop-frame__header",',
  '    ".grm-desktop-frame__navigation",',
  '    ".grm-desktop-frame__main",',
  '    ".app-page-header",',
  '    ".app-state-block",',
  '    ".grm-desktop-toolbar",',
  '    ".adaptive-workspace-shell",',
  '    ".home-scene-readable-text",',
  '    ".grm-desktop-home-recent-section",',
  '    ".home-favorite-grid",',
  '    "[data-reading-surface=module]",',
  '    ".search-reading-surface",',
  '    ".favorites-reading-surface",',
  '    ".search-reading-surface .result-actions > .btn:not(.btn-primary)",',
  '    ".generic-resource-workspace",',
  '    ".generic-resource-workspace > .adaptive-workspace-shell__header",',
  '    ".generic-resource-workspace > .adaptive-workspace-shell__main",',
  '    ".generic-resource-workspace > .adaptive-workspace-shell__panel--right[data-workspace-panel=right]",',
  '    ".generic-resource-workspace .grv-right-context-panel.resource-context-panel",',
  '    ".generic-resource-workspace .library-page-frame__categories",',
  '    ".generic-resource-workspace .grm-desktop-toolbar",',
  '    ".generic-resource-workspace .fun-pagination",',
  '    ".message-reading-surface",',
  '    ".message-reading-surface .message-text",',
  '    ".message-reading-surface .message-status-label",',
  '    ".message-reading-surface .filter-container",',
  '    ".user-content",',
  '    ".user-content > .user-nav",',
  '    ".user-content > .user-body",',
  '    ".user-content > .user-body .grm-desktop-profile",',
  '    ".user-content > .user-body .achievement-view",',
  '    ".user-content > .user-body .grm-desktop-statistics",',
  '    ".app-search-field",',
  '    ".app-search-field__input",',
  '    ".fun-button--secondary",',
  '    ".grm-desktop-navigation__content",',
  '    ".grm-desktop-navigation__primary-rail",',
  '    ".grm-desktop-navigation__primary-scroll",',
  '    ".grm-desktop-navigation__category-column",',
  '    ".grm-desktop-navigation__category-header",',
  '    ".grm-desktop-navigation__category-items",',
  '    ".grm-desktop-navigation__category-item",',
  '    ".grm-desktop-navigation__category-footer",',
  '    ".category-dialog-overlay",',
  '    ".category-dialog",',
  '    ".category-dialog-header",',
  '    ".category-field-hint",',
  '    ".category-field-label",',
  '    ".category-btn",',
  '    ".category-btn-primary",',
  '    ".category-field-error",',
  '  ];',
  '  const round = value => Number.isFinite(value) ? Math.round(value * 100) / 100 : null;',
  '  const selectorResults = {};',
  '  for (const selector of selectors) {',
  '    const matches = document.querySelectorAll(selector);',
  '    selectorResults[selector] = {',
  '      totalMatches: matches.length,',
  '      samples: Array.from(matches).slice(0, selector === "[data-reading-surface=module]" ? 8 : 2).map(element => {',
  '        const rect = element.getBoundingClientRect();',
  '        const style = getComputedStyle(element);',
  '        return {',
  '          clientWidth: element.clientWidth,',
  '          scrollWidth: element.scrollWidth,',
  '          clientHeight: element.clientHeight,',
  '          scrollHeight: element.scrollHeight,',
  '          scrollTop: round(element.scrollTop),',
  '          scrollLeft: round(element.scrollLeft),',
  '          rect: {',
  '            x: round(rect.x),',
  '            y: round(rect.y),',
  '            width: round(rect.width),',
  '            height: round(rect.height),',
  '            top: round(rect.top),',
  '            right: round(rect.right),',
  '            bottom: round(rect.bottom),',
  '            left: round(rect.left),',
  '          },',
  '          computed: {',
  '            display: style.display,',
  '            overflowX: style.overflowX,',
  '            overflowY: style.overflowY,',
  '            fontSize: style.fontSize,',
  '            color: style.color,',
  '            backgroundColor: style.backgroundColor,',
  '            boxShadow: style.boxShadow,',
  '            backdropFilter: style.backdropFilter,',
  '            borderRadius: style.borderRadius,',
  '            backgroundImage: style.backgroundImage,',
  '          },',
  '        };',
  '      }),',
  '    };',
  '  }',
  '  const doc = document.documentElement;',
  '  const rootStyle = getComputedStyle(doc);',
  '  const active = document.activeElement;',
  '  return {',
  '    href: location.href,',
  '    viewport: { innerWidth, innerHeight },',
  '    document: {',
  '      clientWidth: doc.clientWidth,',
  '      clientHeight: doc.clientHeight,',
  '      scrollWidth: doc.scrollWidth,',
  '      scrollHeight: doc.scrollHeight,',
  '    },',
  '    documentElement: {',
  '      dataset: {',
  '        theme: doc.dataset.theme ?? null,',
  '        surfaceMaterial: doc.dataset.surfaceMaterial ?? null,',
  '        backgroundSource: doc.dataset.backgroundSource ?? null,',
  '        colorScheme: doc.dataset.colorScheme ?? null,',
  '      },',
  '      cssVariables: {',
  '        "--bg-card": rootStyle.getPropertyValue("--bg-card").trim(),',
  '        "--bg-input": rootStyle.getPropertyValue("--bg-input").trim(),',
  '        "--surface-reading-background": rootStyle.getPropertyValue("--surface-reading-background").trim(),',
  '        "--card-bg": rootStyle.getPropertyValue("--card-bg").trim(),',
  '        "--text-color": rootStyle.getPropertyValue("--text-color").trim(),',
  '      },',
  '    },',
  '    activeElement: active ? {',
  '      tagName: active.tagName,',
  '      className: typeof active.className === "string" ? active.className : null,',
  '      ariaLabel: active.getAttribute("aria-label"),',
  '    } : null,',
  '    selectors: selectorResults,',
  '  };',
  '}',
].join('\n')

const backgroundProviderStatusFunction = [
  'async () => {',
  '  if (!window.electronAPI || typeof window.electronAPI.getBackgroundProviderStatus !== "function") {',
  '    throw new Error("electronAPI.getBackgroundProviderStatus is unavailable; restart the approved APP to load the current preload.");',
  '  }',
  '  return await window.electronAPI.getBackgroundProviderStatus();',
  '}',
].join('\n')

const dInlineGuardFunction = [
  '() => {',
  '  if (location.hash !== "#/messages") return "D_INLINE_GUARD_ROUTE_REJECTED";',
  '  if (document.documentElement.dataset.theme !== "d") return "D_INLINE_GUARD_THEME_REJECTED";',
  '  return "D_INLINE_GUARD_OK";',
  '}',
].join('\n')

const chromeInlineThemeGuardFunction = expectedColorScheme => {
  if (expectedColorScheme !== 'light' && expectedColorScheme !== 'dark') {
    throw codedError('chrome-inline-color-scheme-rejected')
  }
  return [
    '() => {',
    '  const doc = document.documentElement;',
    '  const theme = doc.dataset.theme ?? null;',
    '  const surfaceMaterial = doc.dataset.surfaceMaterial ?? null;',
    '  const prefersLight = matchMedia("(prefers-color-scheme: light)").matches;',
    '  const prefersDark = matchMedia("(prefers-color-scheme: dark)").matches;',
    `  const expectedColorScheme = ${JSON.stringify(expectedColorScheme)};`,
    '  if (location.hash !== "#/novels") return { marker: "CHROME_INLINE_THEME_GUARD_REJECTED", code: "chrome-inline-route-rejected", route: location.hash };',
    '  if (!["a", "b", "d"].includes(theme)) return { marker: "CHROME_INLINE_THEME_GUARD_REJECTED", code: "chrome-inline-theme-rejected", theme };',
    '  if (!["ordinary", "frosted"].includes(surfaceMaterial)) return { marker: "CHROME_INLINE_THEME_GUARD_REJECTED", code: "chrome-inline-material-rejected", surfaceMaterial };',
    '  if (expectedColorScheme === "light" ? (!prefersLight || prefersDark) : (!prefersDark || prefersLight)) return { marker: "CHROME_INLINE_THEME_GUARD_REJECTED", code: "chrome-inline-color-scheme-mismatch", expectedColorScheme, prefersLight, prefersDark };',
    '  return { marker: "CHROME_INLINE_THEME_GUARD_OK", route: location.hash, theme, surfaceMaterial, expectedColorScheme, prefersLight, prefersDark };',
    '}',
  ].join('\n')
}

function fixedZoomPreflightFunction(expectedUrl) {
  const expectedDocumentUrl = new URL(expectedUrl)
  expectedDocumentUrl.hash = ''
  return [
    'async () => {',
    `  const expectedDocumentUrl = ${JSON.stringify(expectedDocumentUrl.href)};`,
    '  const currentDocumentUrl = new URL(location.href);',
    '  currentDocumentUrl.hash = "";',
    '  const doc = document.documentElement;',
    '  const theme = doc.dataset.theme ?? null;',
    '  const surfaceMaterial = doc.dataset.surfaceMaterial ?? null;',
    '  const api = window.electronAPI;',
    '  if (currentDocumentUrl.href !== expectedDocumentUrl) return { marker: "FIXED_ZOOM_REJECTED", code: "approved-document-mismatch" };',
    '  if (location.hash !== "#/novels") return { marker: "FIXED_ZOOM_REJECTED", code: "route-rejected", route: location.hash };',
    '  if (!["a", "b", "d"].includes(theme)) return { marker: "FIXED_ZOOM_REJECTED", code: "theme-rejected", theme };',
    '  if (!["ordinary", "frosted"].includes(surfaceMaterial)) return { marker: "FIXED_ZOOM_REJECTED", code: "material-rejected", surfaceMaterial };',
    '  if (!api || typeof api.getZoomLevel !== "function" || typeof api.setZoomLevel !== "function") return { marker: "FIXED_ZOOM_REJECTED", code: "zoom-api-unavailable" };',
    '  const originalZoomLevel = await api.getZoomLevel();',
    '  if (typeof originalZoomLevel !== "number" || !Number.isFinite(originalZoomLevel)) return { marker: "FIXED_ZOOM_REJECTED", code: "original-level-invalid", originalZoomLevel };',
    '  return { marker: "FIXED_ZOOM_PREFLIGHT_OK", route: location.hash, theme, surfaceMaterial, originalZoomLevel };',
    '}',
  ].join('\n')
}

function fixedZoomSetAndReadFunction(expectedUrl, zoomLevel, phase) {
  if (!Number.isFinite(zoomLevel) || (phase !== 'target' && phase !== 'restore')) {
    throw codedError('fixed-zoom-request-invalid')
  }
  const expectedDocumentUrl = new URL(expectedUrl)
  expectedDocumentUrl.hash = ''
  const marker = phase === 'target' ? 'FIXED_ZOOM_TARGET_OK' : 'FIXED_ZOOM_RESTORE_OK'
  const targetStateChecks = phase === 'target'
    ? [
      '  const doc = document.documentElement;',
      '  const theme = doc.dataset.theme ?? null;',
      '  const surfaceMaterial = doc.dataset.surfaceMaterial ?? null;',
      '  if (location.hash !== "#/novels") return { marker: "FIXED_ZOOM_REJECTED", code: "route-rejected", route: location.hash };',
      '  if (!["a", "b", "d"].includes(theme)) return { marker: "FIXED_ZOOM_REJECTED", code: "theme-rejected", theme };',
      '  if (!["ordinary", "frosted"].includes(surfaceMaterial)) return { marker: "FIXED_ZOOM_REJECTED", code: "material-rejected", surfaceMaterial };',
    ]
    : []
  return [
    'async () => {',
    `  const expectedDocumentUrl = ${JSON.stringify(expectedDocumentUrl.href)};`,
    '  const currentDocumentUrl = new URL(location.href);',
    '  currentDocumentUrl.hash = "";',
    '  const api = window.electronAPI;',
    `  const requestedZoomLevel = ${JSON.stringify(zoomLevel)};`,
    '  if (currentDocumentUrl.href !== expectedDocumentUrl) return { marker: "FIXED_ZOOM_REJECTED", code: "approved-document-mismatch" };',
    ...targetStateChecks,
    '  if (!api || typeof api.getZoomLevel !== "function" || typeof api.setZoomLevel !== "function") return { marker: "FIXED_ZOOM_REJECTED", code: "zoom-api-unavailable" };',
    '  await api.setZoomLevel(requestedZoomLevel);',
    '  const actualZoomLevel = await api.getZoomLevel();',
    '  if (typeof actualZoomLevel !== "number" || !Number.isFinite(actualZoomLevel)) return { marker: "FIXED_ZOOM_REJECTED", code: "readback-level-invalid", requestedZoomLevel, actualZoomLevel };',
    '  const round = value => Number.isFinite(value) ? Math.round(value * 100) / 100 : null;',
    '  const visualViewport = window.visualViewport;',
    `  return { marker: ${JSON.stringify(marker)}, route: location.hash, requestedZoomLevel, actualZoomLevel, actualFactor: Math.pow(1.2, actualZoomLevel), viewport: { innerWidth: window.innerWidth, innerHeight: window.innerHeight, devicePixelRatio: window.devicePixelRatio, visualWidth: visualViewport ? round(visualViewport.width) : null, visualHeight: visualViewport ? round(visualViewport.height) : null, visualScale: visualViewport ? round(visualViewport.scale) : null } };`,
    '}',
  ].join('\n')
}

const readerObservationFunction = [
  '() => {',
  '  const doc = document.documentElement;',
  '  const theme = doc.dataset.theme ?? null;',
  '  if (location.hash !== "#/novels") return { marker: "READER_OBSERVATION_REJECTED", code: "reader-route-rejected" };',
  '  if (!["a", "b", "d"].includes(theme)) return { marker: "READER_OBSERVATION_REJECTED", code: "reader-theme-rejected", theme };',
  '  const round = value => Number.isFinite(value) ? Math.round(value * 100) / 100 : null;',
  '  const isVisible = element => {',
  '    const style = getComputedStyle(element);',
  '    const rect = element.getBoundingClientRect();',
  '    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;',
  '  };',
  '  const overlays = Array.from(document.querySelectorAll(".novel-reader-overlay")).filter(isVisible);',
  '  if (overlays.length !== 1) return { marker: "READER_OBSERVATION_REJECTED", code: "reader-overlay-count-rejected", visibleOverlayCount: overlays.length };',
  '  const overlay = overlays[0];',
  '  const dialogs = Array.from(overlay.querySelectorAll(".novel-reader-content")).filter(isVisible);',
  '  if (dialogs.length !== 1) return { marker: "READER_OBSERVATION_REJECTED", code: "reader-dialog-count-rejected", visibleDialogCount: dialogs.length };',
  '  const dialog = dialogs[0];',
  '  const readers = Array.from(overlay.querySelectorAll(".text-reader")).filter(isVisible);',
  '  if (readers.length !== 1) return { marker: "READER_OBSERVATION_REJECTED", code: "text-reader-count-rejected", visibleReaderCount: readers.length };',
  '  const reader = readers[0];',
  '  const describe = element => {',
  '    if (!element) return null;',
  '    const rect = element.getBoundingClientRect();',
  '    const style = getComputedStyle(element);',
  '    return {',
  '      rect: { x: round(rect.x), y: round(rect.y), width: round(rect.width), height: round(rect.height), top: round(rect.top), right: round(rect.right), bottom: round(rect.bottom), left: round(rect.left) },',
  '      client: { width: element.clientWidth, height: element.clientHeight },',
  '      scroll: { width: element.scrollWidth, height: element.scrollHeight, top: round(element.scrollTop), left: round(element.scrollLeft) },',
  '      computed: { backgroundColor: style.backgroundColor, color: style.color, borderColor: style.borderColor, fontFamily: style.fontFamily, fontSize: style.fontSize, fontWeight: style.fontWeight, lineHeight: style.lineHeight },',
  '    };',
  '  };',
  '  const titleText = element => (element.textContent ?? "").trim().replace(/\\s+/gu, " ").slice(0, 180);',
  '  const visibleOuterTitles = Array.from(overlay.querySelectorAll("h3")).filter(isVisible);',
  '  const visibleReaderTitles = Array.from(reader.querySelectorAll(".reader-title")).filter(isVisible);',
  '  const buttons = Array.from(reader.querySelectorAll("button")).filter(isVisible);',
  '  const app = document.querySelector("#app");',
  '  const active = document.activeElement;',
  '  const bodyText = reader.querySelector(".novel-text")?.textContent ?? "";',
  '  return {',
  '    marker: "READER_OBSERVATION_OK",',
  '    route: location.hash,',
  '    theme,',
  '    colorScheme: { data: doc.dataset.colorScheme ?? null, prefersLight: matchMedia("(prefers-color-scheme: light)").matches, prefersDark: matchMedia("(prefers-color-scheme: dark)").matches },',
  '    viewport: { width: innerWidth, height: innerHeight, devicePixelRatio },',
  '    modal: { role: dialog.getAttribute("role"), ariaModal: dialog.getAttribute("aria-modal"), focusWithinModal: Boolean(active && dialog.contains(active)) },',
  '    background: app ? { inert: app.hasAttribute("inert"), ariaHidden: app.getAttribute("aria-hidden") } : null,',
  '    titles: { outerH3Count: visibleOuterTitles.length, outerH3: visibleOuterTitles.map(titleText), readerTitleCount: visibleReaderTitles.length, readerTitle: visibleReaderTitles.map(titleText) },',
  '    bodyCharacterCount: Array.from(bodyText).length,',
  '    customClassPresent: reader.classList.contains("text-reader--custom"),',
  '    buttonNames: buttons.slice(0, 32).map(button => { const name = button.getAttribute("aria-label") || button.innerText || button.textContent || button.getAttribute("title") || ""; return name.trim().replace(/\\s+/gu, " ").slice(0, 120); }),',
  '    buttonComputed: buttons.slice(0, 32).map(button => { const style = getComputedStyle(button); return { backgroundColor: style.backgroundColor, color: style.color, borderColor: style.borderColor, fontFamily: style.fontFamily, fontSize: style.fontSize, fontWeight: style.fontWeight }; }),',
  '    parts: { overlay: describe(overlay), dialog: describe(dialog), headerTitle: describe(dialog.querySelector(".reader-header h3")), readerAuthor: describe(dialog.querySelector(".reader-author")), reader: describe(reader), readerToolbar: describe(reader.querySelector(".reader-toolbar")), textContent: describe(reader.querySelector(".text-content")), novelText: describe(reader.querySelector(".novel-text")), pageInfo: describe(reader.querySelector(".text-navigation .page-info")), textNavigation: describe(reader.querySelector(".text-navigation")) },',
  '  };',
  '}',
].join('\n')

const filterGlassObservationFunction = [
  '() => {',
  '  const doc = document.documentElement;',
  '  const theme = doc.dataset.theme ?? null;',
  '  if (location.hash !== "#/novels") return { marker: "FILTER_GLASS_OBSERVATION_REJECTED", code: "filter-glass-route-rejected" };',
  '  if (!["a", "b", "d"].includes(theme)) return { marker: "FILTER_GLASS_OBSERVATION_REJECTED", code: "filter-glass-theme-rejected", theme };',
  '  const round = value => Number.isFinite(value) ? Math.round(value * 100) / 100 : null;',
  '  const rectOf = element => {',
  '    if (!element) return null;',
  '    const rect = element.getBoundingClientRect();',
  '    return { x: round(rect.x), y: round(rect.y), width: round(rect.width), height: round(rect.height), top: round(rect.top), right: round(rect.right), bottom: round(rect.bottom), left: round(rect.left) };',
  '  };',
  '  const isVisible = element => {',
  '    const style = getComputedStyle(element);',
  '    const rect = element.getBoundingClientRect();',
  '    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;',
  '  };',
  '  const dimensions = element => ({',
  '    client: { width: element.clientWidth, height: element.clientHeight },',
  '    scroll: { width: element.scrollWidth, height: element.scrollHeight, top: round(element.scrollTop), left: round(element.scrollLeft) },',
  '  });',
  '  const describeSurface = element => {',
  '    if (!element) return null;',
  '    const style = getComputedStyle(element);',
  '    const describePseudo = pseudo => {',
  '      const pseudoStyle = getComputedStyle(element, pseudo);',
  '      return { content: pseudoStyle.content, backgroundColor: pseudoStyle.backgroundColor, backgroundImage: pseudoStyle.backgroundImage, backdropFilter: pseudoStyle.backdropFilter || pseudoStyle.webkitBackdropFilter || "none", position: pseudoStyle.position, pointerEvents: pseudoStyle.pointerEvents, zIndex: pseudoStyle.zIndex, borderRadius: pseudoStyle.borderRadius };',
  '    };',
  '    return {',
  '      rect: rectOf(element),',
  '      background: { color: style.backgroundColor, image: style.backgroundImage },',
  '      backdropFilter: style.backdropFilter || style.webkitBackdropFilter || "none",',
  '      border: { color: style.borderColor, style: style.borderStyle, width: style.borderWidth },',
  '      before: describePseudo("::before"),',
  '      after: describePseudo("::after"),',
  '    };',
  '  };',
  '  const workspaces = Array.from(document.querySelectorAll(".generic-resource-workspace")).filter(isVisible);',
  '  if (workspaces.length !== 1) return { marker: "FILTER_GLASS_OBSERVATION_REJECTED", code: "filter-glass-workspace-count-rejected", visibleWorkspaceCount: workspaces.length };',
  '  const workspace = workspaces[0];',
  '  const sidebars = Array.from(workspace.querySelectorAll(".grm-desktop-filter.filter-sidebar")).filter(isVisible);',
  '  if (sidebars.length !== 1) return { marker: "FILTER_GLASS_OBSERVATION_REJECTED", code: "filter-glass-sidebar-count-rejected", visibleSidebarCount: sidebars.length };',
  '  const sidebar = sidebars[0];',
  '  const rows = Array.from(sidebar.querySelectorAll(".filter-item-row"));',
  '  const rowSamples = rows.slice(0, 8).map((row, index) => {',
  '    const name = row.querySelector(".filter-name");',
  '    const nameStyle = name ? getComputedStyle(name) : null;',
  '    return {',
  '      index,',
  '      visible: isVisible(row),',
  '      nameCharacterCount: name ? Array.from((name.textContent ?? "").trim()).length : null,',
  '      rect: rectOf(row),',
  '      ...dimensions(row),',
  '      name: name ? {',
  '        rect: rectOf(name),',
  '        ...dimensions(name),',
  '        computed: { fontFamily: nameStyle.fontFamily, fontSize: nameStyle.fontSize, fontWeight: nameStyle.fontWeight, lineHeight: nameStyle.lineHeight, writingMode: nameStyle.writingMode, whiteSpace: nameStyle.whiteSpace, overflowWrap: nameStyle.overflowWrap },',
  '      } : null,',
  '      includeRect: rectOf(row.querySelector(".filter-item--include")),',
  '      excludeRect: rectOf(row.querySelector(".filter-item-exclude")),',
  '      actionsRect: rectOf(row.querySelector(".filter-item-actions")),',
  '      infoRect: rectOf(row.querySelector(".filter-item-info")),',
  '    };',
  '  });',
  '  const moreGroups = sidebar.querySelector(".more-filter-groups");',
  '  const moreGroupAncestors = [];',
  '  for (let node = moreGroups ? moreGroups.parentElement : null; node && moreGroupAncestors.length < 6; node = node.parentElement) {',
  '    const style = getComputedStyle(node);',
  '    const rect = node.getBoundingClientRect();',
  '    moreGroupAncestors.push({ depth: moreGroupAncestors.length + 1, tagName: node.tagName, className: typeof node.className === "string" ? node.className : null, width: round(rect.width), clientWidth: node.clientWidth, scrollWidth: node.scrollWidth, overflowX: style.overflowX, overflowY: style.overflowY });',
  '  }',
  '  const describeSurfaceMatches = selector => {',
  '    const matches = Array.from(workspace.querySelectorAll(selector));',
  '    return { matchCount: matches.length, sample: matches.length ? describeSurface(matches[0]) : null };',
  '  };',
  '  return {',
  '    marker: "FILTER_GLASS_OBSERVATION_OK",',
  '    route: location.hash,',
  '    legacyScene: { mountedCount: document.querySelectorAll(".theme-character-scene").length, readyCount: document.querySelectorAll(".theme-character-scene[data-ready=\\"true\\"]").length },',
  '    root: { theme, surfaceMaterial: doc.dataset.surfaceMaterial ?? null, backgroundSource: doc.dataset.backgroundSource ?? null, colorScheme: doc.dataset.colorScheme ?? null, prefersLight: matchMedia("(prefers-color-scheme: light)").matches, prefersDark: matchMedia("(prefers-color-scheme: dark)").matches },',
  '    viewport: { width: innerWidth, height: innerHeight, devicePixelRatio },',
  '    filterSidebar: { totalRowCount: rows.length, rows: rowSamples },',
  '    moreFilterGroups: { exists: Boolean(moreGroups), expanded: moreGroups ? moreGroups.open : null, rect: rectOf(moreGroups), ancestors: moreGroupAncestors },',
  '    surfaces: {',
  '      leftPanel: describeSurfaceMatches(".adaptive-workspace-shell__panel--left[data-workspace-panel=left]"),',
  '      rightPanel: describeSurfaceMatches(".adaptive-workspace-shell__panel--right[data-workspace-panel=right]"),',
  '      main: describeSurfaceMatches(".adaptive-workspace-shell__main"),',
  '      header: describeSurfaceMatches(".adaptive-workspace-shell__header"),',
  '      resourceContextPanel: describeSurfaceMatches(".grv-right-context-panel.resource-context-panel"),',
  '      resourceWorkspace: describeSurface(workspace),',
  '      libraryPageFrame: describeSurfaceMatches(".library-page-frame"),',
  '      leftColumn: describeSurfaceMatches(".grv-left-column"),',
  '    },',
  '  };',
  '}',
].join('\n')

function codedError(code, message = code, details = undefined) {
  const error = new Error(message)
  error.code = code
  if (details !== undefined) error.details = details
  return error
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function normalizeWindowsPath(value) {
  return path.win32.normalize(path.win32.resolve(value)).replace(/[\\/]+$/u, '').toLowerCase()
}

function isApprovedAppUrl(value) {
  if (typeof value !== 'string' || !value.startsWith(appIndexUrl)) return false
  let url
  let filePath
  try {
    url = new URL(value)
    if (url.protocol !== 'file:' || url.hostname !== '' || url.username || url.password || url.search) return false
    const suffix = value.slice(appIndexUrl.length)
    if (suffix && !suffix.startsWith('#')) return false
    filePath = fileURLToPath(url)
  } catch {
    return false
  }
  return normalizeWindowsPath(filePath) === normalizeWindowsPath(appIndex)
}

function validateWebSocketAddress(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw codedError('preflight-websocket-invalid')
  }
  if (
    url.protocol !== 'ws:' ||
    url.hostname !== '127.0.0.1' ||
    url.port !== String(endpoint.port) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/devtools\/page\/[A-Za-z0-9_-]+$/u.test(url.pathname)
  ) {
    throw codedError('preflight-websocket-rejected')
  }
  return true
}

function readJsonListOnce() {
  return new Promise((resolve, reject) => {
    let request
    let response
    let timer
    let settled = false
    let receivedBytes = 0
    const chunks = []
    const finish = (error, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) {
        if (response && !response.destroyed) response.destroy()
        if (request && !request.destroyed) request.destroy()
        reject(error)
      } else {
        resolve(value)
      }
    }
    try {
      request = http.get({
        hostname: endpoint.hostname,
        port: endpoint.port,
        method: 'GET',
        path: endpoint.path,
        agent: false,
        headers: { accept: 'application/json' },
      }, incoming => {
        response = incoming
        incoming.on('error', () => finish(codedError('preflight-response-error')))
        if (incoming.statusCode !== 200) {
          finish(codedError('preflight-http-status'))
          return
        }
        incoming.on('data', chunk => {
          receivedBytes += chunk.length
          if (receivedBytes > maxDiscoveryBytes) {
            finish(codedError('preflight-response-too-large'))
            return
          }
          chunks.push(chunk)
        })
        incoming.on('end', () => {
          let parsed
          try {
            parsed = JSON.parse(Buffer.concat(chunks, receivedBytes).toString('utf8'))
          } catch {
            finish(codedError('preflight-invalid-json'))
            return
          }
          finish(null, parsed)
        })
      })
      request.on('error', () => finish(codedError('preflight-request-error')))
      timer = setTimeout(() => finish(codedError('preflight-timeout')), 5000)
    } catch {
      finish(codedError('preflight-request-error'))
    }
  })
}

async function validateOwnedTarget() {
  if (process.platform !== 'win32') throw codedError('unsupported-platform')
  const targets = await readJsonListOnce()
  if (!Array.isArray(targets)) throw codedError('preflight-target-list-invalid')
  const pages = targets.filter(target => isRecord(target) && target.type === 'page')
  if (pages.length !== 1) throw codedError('preflight-page-count', 'Expected exactly one page target', { pageCount: pages.length })
  const target = pages[0]
  if (typeof target.id !== 'string' || !target.id || !isApprovedAppUrl(target.url)) {
    throw codedError('preflight-app-page-rejected')
  }
  validateWebSocketAddress(target.webSocketDebuggerUrl)
  return {
    targetId: target.id,
    url: target.url,
    pageCount: 1,
  }
}

function parseToolPageId(result, expectedUrl) {
  if (!isRecord(result) || result.isError === true || !Array.isArray(result.content)) {
    throw codedError('list-pages-result-invalid')
  }
  const text = result.content
    .filter(item => isRecord(item) && item.type === 'text' && typeof item.text === 'string')
    .map(item => item.text)
    .join('\n')
  const lines = text.split(/\r?\n/u)
  const heading = lines.findIndex(line => line.trim() === '## Pages')
  if (heading < 0) throw codedError('list-pages-section-missing')
  const rows = []
  for (let index = heading + 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.trim().startsWith('## ')) break
    if (/^\s*\d+:\s/u.test(line)) rows.push(line.trim())
  }
  if (rows.length !== 1) throw codedError('mcp-page-count', 'Expected exactly one MCP page row', { pageCount: rows.length })
  const rowMatch = rows[0].match(/^(\d+):\s*(.*)$/u)
  if (!rowMatch) throw codedError('mcp-page-row-invalid')
  const pageId = Number(rowMatch[1])
  if (!Number.isSafeInteger(pageId) || pageId <= 0) throw codedError('mcp-page-id-invalid')
  const urlMatch = rowMatch[2].match(/file:\/\/\/[^\s)]+/iu)
  if (!urlMatch || !isApprovedAppUrl(urlMatch[0]) || urlMatch[0] !== expectedUrl) {
    throw codedError('mcp-app-page-rejected')
  }
  return { pageId, url: urlMatch[0] }
}

function parseNovelsDetailsButtonUid(result) {
  if (!isRecord(result) || result.isError === true || !Array.isArray(result.content)) {
    throw codedError('novels-snapshot-result-invalid')
  }
  const text = result.content
    .filter(item => isRecord(item) && item.type === 'text' && typeof item.text === 'string')
    .map(item => item.text)
    .join('\n')
  const matches = []
  const pattern = /^\s*uid=([A-Za-z0-9_-]+)\s+button\s+"显示资源详情"(?:\s|$)/u
  for (const line of text.split(/\r?\n/u)) {
    const match = line.match(pattern)
    if (match) matches.push(match[1])
  }
  if (matches.length !== 1) {
    throw codedError('novels-details-button-count', 'Expected exactly one snapshot button labeled 显示资源详情', { count: matches.length })
  }
  return matches[0]
}

function filterGlassSnapshotText(result) {
  if (!isRecord(result) || result.isError === true || !Array.isArray(result.content)) {
    throw codedError('filter-glass-snapshot-result-invalid')
  }
  return result.content
    .filter(item => isRecord(item) && item.type === 'text' && typeof item.text === 'string')
    .map(item => item.text)
    .join('\n')
}

function parseFilterGlassShowSidebarButton(result) {
  const text = filterGlassSnapshotText(result)
  const matches = []
  const pattern = /^\s*uid=([A-Za-z0-9_-]+)\s+button\s+"显示筛选"(?:\s+(.*))?$/u
  for (const line of text.split(/\r?\n/u)) {
    const match = line.match(pattern)
    if (match) matches.push({ uid: match[1], expanded: /(?:^|\s)expanded(?:\s|$)/u.test(match[2] || '') })
  }
  if (matches.length > 1) {
    throw codedError('filter-glass-show-sidebar-button-count', 'Expected at most one snapshot button labeled 显示筛选.', { count: matches.length })
  }
  return matches[0] || null
}

function parseFilterGlassMoreGroupsDisclosure(result) {
  const text = filterGlassSnapshotText(result)
  const matches = []
  const pattern = /^\s*uid=([A-Za-z0-9_-]+)\s+DisclosureTriangle\s+"更多筛选"(?:\s+(.*))?$/u
  for (const line of text.split(/\r?\n/u)) {
    const match = line.match(pattern)
    if (match) matches.push({ uid: match[1], expanded: /(?:^|\s)expanded(?:\s|$)/u.test(match[2] || '') })
  }
  if (matches.length > 1) {
    throw codedError('filter-glass-more-groups-count', 'Expected exactly one snapshot DisclosureTriangle labeled 更多筛选.', { count: matches.length })
  }
  return matches[0] || null
}

function getToolMap(tools, requiredNames) {
  if (!Array.isArray(tools)) throw codedError('tools-list-invalid')
  const map = new Map()
  for (const tool of tools) {
    if (isRecord(tool) && typeof tool.name === 'string') map.set(tool.name, tool)
  }
  for (const name of requiredNames) {
    if (!map.has(name)) throw codedError('required-tool-missing', 'Required MCP tool missing: ' + name)
  }
  return map
}

function getObjectSchema(tool) {
  const schema = tool && tool.inputSchema
  if (!isRecord(schema) || schema.type !== 'object' || !isRecord(schema.properties)) {
    throw codedError('tool-schema-invalid', 'Missing object inputSchema for ' + (tool && tool.name))
  }
  const required = Array.isArray(schema.required) ? schema.required : []
  if (!required.every(key => typeof key === 'string')) {
    throw codedError('tool-required-schema-invalid', 'Invalid required list for ' + tool.name)
  }
  return { schema, properties: schema.properties, required }
}

function buildArguments(tool, values, expectedTypes = {}) {
  const { properties, required } = getObjectSchema(tool)
  const args = {}
  for (const [key, value] of Object.entries(values)) {
    const property = properties[key]
    if (!isRecord(property)) throw codedError('tool-input-not-supported', 'Schema does not include ' + key + ' for ' + tool.name)
    const expectedType = expectedTypes[key]
    const typeMatches = expectedType === 'number'
      ? property.type === 'number' || property.type === 'integer'
      : !expectedType || property.type === expectedType
    if (!typeMatches) {
      throw codedError('tool-input-type-mismatch', 'Schema type mismatch for ' + tool.name + '.' + key)
    }
    args[key] = value
  }
  for (const key of required) {
    if (!Object.hasOwn(args, key)) throw codedError('tool-required-input-unknown', 'Required input not supplied for ' + tool.name + ': ' + key)
  }
  return args
}

function pageToolArguments(tool, pageId, extraValues = {}, expectedTypes = {}) {
  const { properties } = getObjectSchema(tool)
  if (!isRecord(properties.pageId) || !['number', 'integer'].includes(properties.pageId.type)) {
    throw codedError('page-id-schema-missing', 'No numeric pageId inputSchema for ' + tool.name)
  }
  return buildArguments(tool, { pageId, ...extraValues }, { pageId: 'number', ...expectedTypes })
}

function schemasFor(tools) {
  const map = new Map(tools.map(tool => [tool.name, tool]))
  const result = {}
  for (const name of toolSchemaNames) {
    const tool = map.get(name)
    if (tool && isRecord(tool.inputSchema)) result[name] = tool.inputSchema
    else result[name] = null
  }
  return result
}

function waitForResponseState(state, messageId, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (state.child.exitCode !== null || state.child.signalCode !== null) {
      reject(codedError('mcp-process-exited', 'MCP server exited before response'))
      return
    }
    const timer = setTimeout(() => {
      state.pending.delete(messageId)
      reject(codedError('mcp-request-timeout'))
    }, timeoutMs)
    state.pending.set(messageId, { resolve, reject, timer })
  })
}

function rejectPending(state, error) {
  for (const waiter of state.pending.values()) {
    clearTimeout(waiter.timer)
    waiter.reject(error)
  }
  state.pending.clear()
}

function handleMcpLine(state, line) {
  if (!line.trim()) return
  let message
  try {
    message = JSON.parse(line)
  } catch {
    rejectPending(state, codedError('mcp-stdout-invalid-json'))
    return
  }
  if (!Number.isInteger(message.id)) return
  const waiter = state.pending.get(message.id)
  if (!waiter) return
  state.pending.delete(message.id)
  clearTimeout(waiter.timer)
  if (message.error) waiter.reject(codedError('mcp-rpc-error', message.error.message || 'MCP JSON-RPC error', message.error))
  else waiter.resolve(message.result)
}

function startServer(mode) {
  const workspaceArgs = ['b-light-smoke', 'b-light-compact-smoke', 'b-dark-smoke', 'b-dark-compact-smoke', 'b-novels-overlay-smoke'].includes(mode)
    ? [`--workspace=${bLightScreenshotDirectory}`]
    : []
  const child = spawn(nodePath, [serverEntry, ...serverArgs, ...workspaceArgs], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    env: {
      ...process.env,
      CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1',
    },
  })
  const state = { child, stdoutBuffer: '', stderrBytes: 0, pending: new Map(), nextId: 1 }
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', chunk => {
    state.stdoutBuffer += chunk
    let newline
    while ((newline = state.stdoutBuffer.indexOf('\n')) >= 0) {
      const line = state.stdoutBuffer.slice(0, newline)
      state.stdoutBuffer = state.stdoutBuffer.slice(newline + 1)
      if (Buffer.byteLength(line, 'utf8') > maxMcpMessageBytes) {
        rejectPending(state, codedError('mcp-response-too-large'))
        continue
      }
      handleMcpLine(state, line)
    }
    if (Buffer.byteLength(state.stdoutBuffer, 'utf8') > maxMcpMessageBytes) {
      state.stdoutBuffer = ''
      rejectPending(state, codedError('mcp-response-too-large'))
    }
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', chunk => {
    state.stderrBytes += Buffer.byteLength(chunk, 'utf8')
  })
  child.once('error', error => rejectPending(state, error))
  child.once('exit', (code, signal) => {
    rejectPending(state, codedError('mcp-process-exited', 'MCP server exited (code=' + code + ', signal=' + signal + ')'))
  })
  return state
}

function sendRequest(state, method, params, timeoutMs = 10000) {
  const messageId = state.nextId++
  const response = waitForResponseState(state, messageId, timeoutMs)
  state.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: messageId, method, params }) + '\n')
  return response
}

function sendNotification(state, method, params = {}) {
  state.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
}

async function initializeAndList(state, requiredNames = readOnlyToolNames) {
  const initialized = await sendRequest(state, 'initialize', {
    protocolVersion,
    capabilities: {},
    clientInfo: { name: 'grm-devtools-mcp-smoke', version: '1.1.0' },
  }, 10000)
  sendNotification(state, 'notifications/initialized')
  const listed = await sendRequest(state, 'tools/list', {}, 10000)
  if (!isRecord(listed) || !Array.isArray(listed.tools)) throw codedError('tools-list-invalid')
  const toolMap = getToolMap(listed.tools, requiredNames)
  return {
    initialized,
    listed,
    toolMap,
    tools: listed.tools,
  }
}

async function callTool(state, name, args, calls, timeoutMs = 20000) {
  let result
  try {
    result = await sendRequest(state, 'tools/call', { name, arguments: args }, timeoutMs)
  } catch (error) {
    calls.push({
      name,
      arguments: args,
      rpcError: {
        code: error && error.code ? error.code : 'mcp-call-failed',
        message: error instanceof Error ? error.message : String(error),
      },
    })
    throw error
  }
  const call = { name, arguments: args, result }
  calls.push(call)
  if (result && result.isError === true) {
    const error = codedError('mcp-tool-is-error', 'MCP tool returned isError=true: ' + name, { name })
    throw error
  }
  return result
}

function argumentsForListPages(tool) {
  const { required } = getObjectSchema(tool)
  if (required.length !== 0) throw codedError('list-pages-input-not-empty')
  return {}
}

function argumentsForTakeSnapshot(tool, pageId) {
  const { properties } = getObjectSchema(tool)
  const extras = {}
  const types = {}
  if (Object.hasOwn(properties, 'verbose')) {
    extras.verbose = false
    types.verbose = 'boolean'
  }
  return pageToolArguments(tool, pageId, extras, types)
}

function argumentsForConsoleMessages(tool, pageId) {
  const { properties } = getObjectSchema(tool)
  const extras = {}
  const types = {}
  if (Object.hasOwn(properties, 'pageSize')) {
    extras.pageSize = 20
    types.pageSize = 'number'
  }
  if (Object.hasOwn(properties, 'pageIdx')) {
    extras.pageIdx = 0
    types.pageIdx = 'number'
  }
  return pageToolArguments(tool, pageId, extras, types)
}

function argumentsForFixedEvaluation(tool, pageId) {
  const { properties } = getObjectSchema(tool)
  if (!Object.hasOwn(properties, 'function') || properties.function.type !== 'string') {
    throw codedError('evaluation-function-schema-missing')
  }
  const extras = { function: readOnlyFunction }
  const types = { function: 'string' }
  if (Object.hasOwn(properties, 'waitForStableDom')) {
    extras.waitForStableDom = false
    types.waitForStableDom = 'boolean'
  }
  return pageToolArguments(tool, pageId, extras, types)
}

function argumentsForDInlineGuard(tool, pageId) {
  const { properties } = getObjectSchema(tool)
  if (!Object.hasOwn(properties, 'function') || properties.function.type !== 'string') {
    throw codedError('evaluation-function-schema-missing')
  }
  const extras = { function: dInlineGuardFunction }
  const types = { function: 'string' }
  if (Object.hasOwn(properties, 'waitForStableDom')) {
    extras.waitForStableDom = false
    types.waitForStableDom = 'boolean'
  }
  return pageToolArguments(tool, pageId, extras, types)
}

function argumentsForChromeInlineThemeGuard(tool, pageId, expectedColorScheme) {
  const { properties } = getObjectSchema(tool)
  if (!Object.hasOwn(properties, 'function') || properties.function.type !== 'string') {
    throw codedError('evaluation-function-schema-missing')
  }
  const extras = { function: chromeInlineThemeGuardFunction(expectedColorScheme) }
  const types = { function: 'string' }
  if (Object.hasOwn(properties, 'waitForStableDom')) {
    extras.waitForStableDom = false
    types.waitForStableDom = 'boolean'
  }
  return pageToolArguments(tool, pageId, extras, types)
}

function argumentsForFixedZoomEvaluation(tool, pageId, functionSource) {
  const { properties } = getObjectSchema(tool)
  if (!Object.hasOwn(properties, 'function') || properties.function.type !== 'string') {
    throw codedError('evaluation-function-schema-missing')
  }
  const extras = { function: functionSource }
  const types = { function: 'string' }
  if (Object.hasOwn(properties, 'waitForStableDom')) {
    extras.waitForStableDom = false
    types.waitForStableDom = 'boolean'
  }
  return pageToolArguments(tool, pageId, extras, types)
}

function argumentsForReaderObservation(tool, pageId) {
  const { properties } = getObjectSchema(tool)
  if (!Object.hasOwn(properties, 'function') || properties.function.type !== 'string') {
    throw codedError('evaluation-function-schema-missing')
  }
  const extras = { function: readerObservationFunction }
  const types = { function: 'string' }
  if (Object.hasOwn(properties, 'waitForStableDom')) {
    extras.waitForStableDom = false
    types.waitForStableDom = 'boolean'
  }
  return pageToolArguments(tool, pageId, extras, types)
}

function argumentsForFilterGlassObservation(tool, pageId) {
  const { properties } = getObjectSchema(tool)
  if (!Object.hasOwn(properties, 'function') || properties.function.type !== 'string') {
    throw codedError('evaluation-function-schema-missing')
  }
  const extras = { function: filterGlassObservationFunction }
  const types = { function: 'string' }
  if (Object.hasOwn(properties, 'waitForStableDom')) {
    extras.waitForStableDom = false
    types.waitForStableDom = 'boolean'
  }
  return pageToolArguments(tool, pageId, extras, types)
}

function argumentsForBackgroundProviderStatus(tool, pageId) {
  const { properties } = getObjectSchema(tool)
  if (!isRecord(properties.function) || properties.function.type !== 'string') {
    throw codedError('background-provider-status-function-schema-missing')
  }
  const extras = { function: backgroundProviderStatusFunction }
  const types = { function: 'string' }
  if (Object.hasOwn(properties, 'waitForStableDom')) {
    extras.waitForStableDom = false
    types.waitForStableDom = 'boolean'
  }
  return pageToolArguments(tool, pageId, extras, types)
}

function argumentsForColorScheme(tool, pageId, colorScheme, viewport) {
  const { properties } = getObjectSchema(tool)
  const property = properties.colorScheme
  if (!isRecord(property) || property.type !== 'string' || !Array.isArray(property.enum) || !property.enum.includes(colorScheme)) {
    throw codedError('color-scheme-schema-missing', 'The emulate tool does not support colorScheme=' + colorScheme)
  }
  const extras = { colorScheme }
  const types = { colorScheme: 'string' }
  if (viewport !== undefined) {
    if (!isRecord(properties.viewport) || properties.viewport.type !== 'string') {
      throw codedError('viewport-schema-missing')
    }
    extras.viewport = viewport
    types.viewport = 'string'
  }
  return pageToolArguments(tool, pageId, extras, types)
}

function argumentsForNovelsDetailsClick(tool, pageId, uid) {
  const { properties } = getObjectSchema(tool)
  if (!isRecord(properties.uid) || properties.uid.type !== 'string') {
    throw codedError('click-uid-schema-missing')
  }
  return pageToolArguments(tool, pageId, { uid }, { uid: 'string' })
}

function argumentsForFilterGlassSidebarWait(tool, pageId) {
  const { properties } = getObjectSchema(tool)
  if (!isRecord(properties.text) || properties.text.type !== 'array' || !isRecord(properties.text.items) || properties.text.items.type !== 'string') {
    throw codedError('wait-for-text-schema-missing')
  }
  if (!isRecord(properties.timeout) || !['number', 'integer'].includes(properties.timeout.type)) {
    throw codedError('wait-for-timeout-schema-missing')
  }
  return pageToolArguments(tool, pageId, { text: ['更多筛选'], timeout: 15000 }, { text: 'array', timeout: 'number' })
}

function argumentsForNovelsEscape(tool, pageId) {
  const { properties } = getObjectSchema(tool)
  if (!isRecord(properties.key) || properties.key.type !== 'string') {
    throw codedError('press-key-schema-missing')
  }
  return pageToolArguments(tool, pageId, { key: 'Escape' }, { key: 'string' })
}

function argumentsForBLightScreenshot(tool, pageId, screenshotPath) {
  const { properties } = getObjectSchema(tool)
  if (!isRecord(properties.format) || properties.format.type !== 'string' || !Array.isArray(properties.format.enum) || !properties.format.enum.includes('png')) {
    throw codedError('screenshot-format-schema-missing')
  }
  if (!isRecord(properties.filePath) || properties.filePath.type !== 'string') {
    throw codedError('screenshot-file-path-schema-missing')
  }
  if (!isRecord(properties.fullPage) || properties.fullPage.type !== 'boolean') {
    throw codedError('screenshot-viewport-schema-missing')
  }
  return pageToolArguments(tool, pageId, {
    format: 'png',
    fullPage: false,
    filePath: screenshotPath,
  }, {
    format: 'string',
    fullPage: 'boolean',
    filePath: 'string',
  })
}

function argumentsForDInlineScreenshot(tool, pageId) {
  const { properties, required } = getObjectSchema(tool)
  if (required.includes('filePath')) {
    throw codedError('inline-screenshot-file-path-required', 'MCP requires a filePath, so inline-only capture is unavailable.')
  }
  if (!isRecord(properties.format) || properties.format.type !== 'string' || !Array.isArray(properties.format.enum) || !properties.format.enum.includes('png')) {
    throw codedError('screenshot-format-schema-missing')
  }
  if (!isRecord(properties.fullPage) || properties.fullPage.type !== 'boolean') {
    throw codedError('screenshot-viewport-schema-missing')
  }
  return pageToolArguments(tool, pageId, {
    format: 'png',
    fullPage: false,
  }, {
    format: 'string',
    fullPage: 'boolean',
  })
}

function assertDInlineGuardResult(result) {
  if (!isRecord(result) || result.isError === true || !Array.isArray(result.content)) {
    throw codedError('d-inline-guard-result-invalid')
  }
  const text = result.content
    .filter(item => isRecord(item) && item.type === 'text' && typeof item.text === 'string')
    .map(item => item.text)
    .join('\n')
  if (text.includes('D_INLINE_GUARD_ROUTE_REJECTED')) throw codedError('d-inline-route-rejected')
  if (text.includes('D_INLINE_GUARD_THEME_REJECTED')) throw codedError('d-inline-theme-rejected')
  if (!text.includes('D_INLINE_GUARD_OK')) throw codedError('d-inline-guard-result-unrecognized')
}

function assertChromeInlineThemeGuardResult(result, expectedColorScheme) {
  if (!isRecord(result) || result.isError === true || !Array.isArray(result.content)) {
    throw codedError('chrome-inline-guard-result-invalid')
  }
  const text = result.content
    .filter(item => isRecord(item) && item.type === 'text' && typeof item.text === 'string')
    .map(item => item.text)
    .join('\n')
  if (text.includes('CHROME_INLINE_THEME_GUARD_REJECTED')) {
    const code = text.match(/"code"\s*:\s*"([a-z-]+)"/u)?.[1]
    throw codedError(code || 'chrome-inline-guard-rejected', 'The fixed Chrome inline theme guard rejected the current page state.')
  }
  if (!text.includes('CHROME_INLINE_THEME_GUARD_OK')) throw codedError('chrome-inline-guard-result-unrecognized')

  const route = text.match(/"route"\s*:\s*"(#[^"]*)"/u)?.[1]
  const theme = text.match(/"theme"\s*:\s*"(a|b|d)"/u)?.[1]
  const surfaceMaterial = text.match(/"surfaceMaterial"\s*:\s*"(ordinary|frosted)"/u)?.[1]
  const reportedColorScheme = text.match(/"expectedColorScheme"\s*:\s*"(light|dark)"/u)?.[1]
  const prefersLight = /"prefersLight"\s*:\s*true/u.test(text)
  const prefersDark = /"prefersDark"\s*:\s*true/u.test(text)
  if (route !== '#/novels' || !theme || !surfaceMaterial || reportedColorScheme !== expectedColorScheme) {
    throw codedError('chrome-inline-guard-observation-invalid')
  }
  if (expectedColorScheme === 'light' ? (!prefersLight || prefersDark) : (!prefersDark || prefersLight)) {
    throw codedError('chrome-inline-color-scheme-mismatch', 'The fixed guard did not confirm the requested prefers-color-scheme.')
  }
  return { theme, surfaceMaterial }
}

function parseFixedZoomEvaluationResult(result, expectedMarker) {
  if (!isRecord(result) || result.isError === true || !Array.isArray(result.content)) {
    throw codedError('fixed-zoom-evaluation-result-invalid')
  }
  const text = result.content
    .filter(item => isRecord(item) && item.type === 'text' && typeof item.text === 'string')
    .map(item => item.text)
    .join('\n')
  const jsonBlock = text.match(/```json\s*([\s\S]*?)\s*```/iu)
  if (!jsonBlock) throw codedError('fixed-zoom-evaluation-json-missing')
  let observation
  try {
    observation = JSON.parse(jsonBlock[1])
  } catch {
    throw codedError('fixed-zoom-evaluation-json-invalid')
  }
  if (!isRecord(observation)) throw codedError('fixed-zoom-evaluation-observation-invalid')
  if (observation.marker === 'FIXED_ZOOM_REJECTED') {
    const allowedCodes = new Set([
      'approved-document-mismatch',
      'route-rejected',
      'theme-rejected',
      'material-rejected',
      'zoom-api-unavailable',
      'original-level-invalid',
      'readback-level-invalid',
    ])
    const code = allowedCodes.has(observation.code) ? observation.code : 'page-state-rejected'
    throw codedError('fixed-zoom-' + code, 'The fixed zoom observer rejected the current page or zoom API result.', { observation })
  }
  if (observation.marker !== expectedMarker) throw codedError('fixed-zoom-evaluation-marker-invalid', 'The fixed zoom observer returned an unexpected marker.', { expectedMarker, actualMarker: observation.marker })
  return observation
}

function assertFixedZoomPreflight(observation) {
  if (observation.route !== '#/novels') throw codedError('fixed-zoom-route-rejected')
  if (!['a', 'b', 'd'].includes(observation.theme)) throw codedError('fixed-zoom-theme-rejected')
  if (!['ordinary', 'frosted'].includes(observation.surfaceMaterial)) throw codedError('fixed-zoom-material-rejected')
  if (typeof observation.originalZoomLevel !== 'number' || !Number.isFinite(observation.originalZoomLevel)) {
    throw codedError('fixed-zoom-original-level-invalid')
  }
}

function assertFixedZoomLevelReadback(observation, expectedZoomLevel, phase) {
  const actualZoomLevel = observation.actualZoomLevel
  const actualFactor = observation.actualFactor
  const expectedFactor = Math.pow(1.2, expectedZoomLevel)
  if (typeof actualZoomLevel !== 'number' || !Number.isFinite(actualZoomLevel) || Math.abs(actualZoomLevel - expectedZoomLevel) > 1e-6) {
    throw codedError('fixed-zoom-' + phase + '-readback-mismatch', 'The zoom level readback did not match the fixed requested level.', { expectedZoomLevel, actualZoomLevel })
  }
  if (typeof actualFactor !== 'number' || !Number.isFinite(actualFactor) || Math.abs(actualFactor - expectedFactor) > 1e-6) {
    throw codedError('fixed-zoom-' + phase + '-factor-invalid', 'The recorded zoom factor did not match the readback level.', { expectedFactor, actualFactor, actualZoomLevel })
  }
  if (!isRecord(observation.viewport) || !Number.isFinite(observation.viewport.innerWidth) || !Number.isFinite(observation.viewport.innerHeight) || !Number.isFinite(observation.viewport.devicePixelRatio)) {
    throw codedError('fixed-zoom-' + phase + '-viewport-invalid')
  }
}

function assertReaderObservationResult(result) {
  if (!isRecord(result) || result.isError === true || !Array.isArray(result.content)) {
    throw codedError('reader-observation-result-invalid')
  }
  const text = result.content
    .filter(item => isRecord(item) && item.type === 'text' && typeof item.text === 'string')
    .map(item => item.text)
    .join('\n')
  if (text.includes('READER_OBSERVATION_REJECTED')) {
    const code = text.match(/"code"\s*:\s*"([a-z-]+)"/u)?.[1]
    throw codedError(code || 'reader-observation-rejected', 'The fixed reader observation rejected the current page or reader.')
  }
  if (!text.includes('READER_OBSERVATION_OK')) throw codedError('reader-observation-result-unrecognized')
}

function assertFilterGlassObservationResult(result, expectedColorScheme = null) {
  if (!isRecord(result) || result.isError === true || !Array.isArray(result.content)) {
    throw codedError('filter-glass-observation-result-invalid')
  }
  const text = result.content
    .filter(item => isRecord(item) && item.type === 'text' && typeof item.text === 'string')
    .map(item => item.text)
    .join('\n')
  if (text.includes('FILTER_GLASS_OBSERVATION_REJECTED')) {
    const code = text.match(/"code"\s*:\s*"([a-z-]+)"/u)?.[1]
    throw codedError(code || 'filter-glass-observation-rejected', 'The fixed filter-glass observation rejected the current page or layout.')
  }
  if (!text.includes('FILTER_GLASS_OBSERVATION_OK')) throw codedError('filter-glass-observation-result-unrecognized')
  if (expectedColorScheme === 'dark' && (!/"colorScheme"\s*:\s*"dark"/u.test(text) || !/"prefersDark"\s*:\s*true/u.test(text) || /"prefersLight"\s*:\s*true/u.test(text))) {
    throw codedError('filter-glass-color-scheme-mismatch', 'The fixed observation did not confirm the requested dark preference.')
  }
  if (expectedColorScheme === 'light' && (!/"colorScheme"\s*:\s*"light"/u.test(text) || !/"prefersLight"\s*:\s*true/u.test(text) || /"prefersDark"\s*:\s*true/u.test(text))) {
    throw codedError('filter-glass-color-scheme-mismatch', 'The fixed observation did not confirm the requested light preference.')
  }
}

function isOwnedNativeScreenshotArtifactPath(value) {
  if (typeof value !== 'string' || !value || typeof process.env.LOCALAPPDATA !== 'string' || !process.env.LOCALAPPDATA) return false
  const tempRoot = path.win32.resolve(process.env.LOCALAPPDATA, 'Temp')
  const artifactPath = path.win32.resolve(value)
  const relative = path.win32.relative(tempRoot, artifactPath)
  if (!relative || path.win32.isAbsolute(relative)) return false
  const segments = relative.split(/[\\/]+/u)
  return segments.length === 2 &&
    /^chrome-devtools-mcp-[A-Za-z0-9_-]{1,64}$/iu.test(segments[0]) &&
    segments[1].toLowerCase() === 'screenshot.png'
}

function nativeScreenshotArtifactFromResult(result, expectedColorScheme) {
  if (!Array.isArray(result.content)) return null
  const pattern = /^Took a screenshot[^\r\n]*\r?\nSaved screenshot to (.+[\\/]screenshot\.png)\.(?:\r?\nEmulating color scheme: (light|dark))?$/u
  for (const item of result.content) {
    if (!isRecord(item) || item.type !== 'text' || typeof item.text !== 'string') continue
    const match = item.text.trim().match(pattern)
    if (!match || (expectedColorScheme && match[2] !== expectedColorScheme) || !isOwnedNativeScreenshotArtifactPath(match[1])) continue
    return match[1]
  }
  return null
}

function describeDInlineScreenshotResult(result, expectedColorScheme) {
  if (!isRecord(result) || !Array.isArray(result.content)) {
    throw codedError('d-inline-screenshot-result-invalid')
  }
  const imageBlock = result.content.find(item =>
    isRecord(item) && item.type === 'image' && typeof item.mimeType === 'string' && item.mimeType.startsWith('image/') && typeof item.data === 'string' && item.data.length > 0,
  )
  if (imageBlock) return { transport: 'inline-image', mimeType: imageBlock.mimeType }
  const artifactPath = nativeScreenshotArtifactFromResult(result, expectedColorScheme)
  if (artifactPath) return { transport: 'native-temp-artifact', artifactPath }
  throw codedError('d-inline-screenshot-not-returned', 'MCP returned neither an inline image block nor a recognized native temporary screenshot artifact.')
}

function bLightScreenshotPathForUrl(value) {
  const hash = new URL(value).hash
  if (hash === '' || hash === '#/') return path.join(bLightScreenshotDirectory, 'home-light-r4.png')
  if (hash === '#/search') return path.join(bLightScreenshotDirectory, 'search-light-r3.png')
  if (hash === '#/favorites') return path.join(bLightScreenshotDirectory, 'favorites-light.png')
  if (hash === '#/single-image') return path.join(bLightScreenshotDirectory, 'single-image-light.png')
  if (hash === '#/novels') return path.join(bLightScreenshotDirectory, 'novels-light.png')
  if (hash === '#/messages') return path.join(bLightScreenshotDirectory, 'messages-header-r1-light.png')
  if (hash === '#/users/profile') return path.join(bLightScreenshotDirectory, 'users-profile-header-r1-light.png')
  if (hash === '#/users/achievements') return path.join(bLightScreenshotDirectory, 'users-achievements-header-r1-light.png')
  if (hash === '#/users/statistics') return path.join(bLightScreenshotDirectory, 'users-statistics-header-r1-light.png')
  throw codedError('b-light-route-not-allowed', 'The preflight APP hash is not in the fixed screenshot allowlist.')
}

function bLightCompactScreenshotPathForUrl(value) {
  const basePath = bLightScreenshotPathForUrl(value)
  const baseName = path.basename(basePath, '.png')
  return path.join(bLightScreenshotDirectory, `${baseName}-800.png`)
}

function bDarkScreenshotPathForUrl(value) {
  const hash = new URL(value).hash
  if (hash === '' || hash === '#/') return path.join(bLightScreenshotDirectory, 'home-dark-first.png')
  if (hash === '#/search') return path.join(bLightScreenshotDirectory, 'search-dark-first.png')
  if (hash === '#/favorites') return path.join(bLightScreenshotDirectory, 'favorites-dark-first.png')
  if (hash === '#/messages') return path.join(bLightScreenshotDirectory, 'messages-header-r1-dark.png')
  if (hash === '#/users/profile') return path.join(bLightScreenshotDirectory, 'users-profile-header-r1-dark.png')
  if (hash === '#/users/achievements') return path.join(bLightScreenshotDirectory, 'users-achievements-header-r1-dark.png')
  if (hash === '#/users/statistics') return path.join(bLightScreenshotDirectory, 'users-statistics-header-r1-dark.png')
  throw codedError('b-dark-route-not-allowed', 'The preflight APP hash is not in the fixed dark screenshot allowlist.')
}

function bDarkCompactScreenshotPathForUrl(value) {
  const basePath = bDarkScreenshotPathForUrl(value)
  const baseName = path.basename(basePath, '.png')
  return path.join(bLightScreenshotDirectory, `${baseName}-800.png`)
}

async function assertBLightScreenshotDoesNotExist(screenshotPath) {
  try {
    await fs.lstat(screenshotPath)
  } catch (error) {
    if (error && error.code === 'ENOENT') return
    throw error
  }
  throw codedError('screenshot-already-exists', 'Refusing to overwrite the fixed B light screenshot path.')
}

async function prepareBLightScreenshotDestination(screenshotPath) {
  await assertBLightScreenshotDoesNotExist(screenshotPath)
  await fs.mkdir(bLightScreenshotDirectory, { recursive: true })
}

async function runReadOnlyCalls(state, toolMap, expectedUrl, calls) {
  const listPagesArgs = argumentsForListPages(toolMap.get('list_pages'))
  const listedPages = await callTool(state, 'list_pages', listPagesArgs, calls, 20000)
  const page = parseToolPageId(listedPages, expectedUrl)
  const snapshotArgs = argumentsForTakeSnapshot(toolMap.get('take_snapshot'), page.pageId)
  await callTool(state, 'take_snapshot', snapshotArgs, calls, 30000)
  const consoleArgs = argumentsForConsoleMessages(toolMap.get('list_console_messages'), page.pageId)
  await callTool(state, 'list_console_messages', consoleArgs, calls, 20000)
  const evaluationArgs = argumentsForFixedEvaluation(toolMap.get('evaluate_script'), page.pageId)
  await callTool(state, 'evaluate_script', evaluationArgs, calls, 30000)
  return { page }
}

async function runBackgroundProviderStatusCalls(state, toolMap, expectedUrl, calls) {
  const listedPages = await callTool(state, 'list_pages', argumentsForListPages(toolMap.get('list_pages')), calls, 20000)
  const page = parseToolPageId(listedPages, expectedUrl)
  await callTool(state, 'evaluate_script', argumentsForBackgroundProviderStatus(toolMap.get('evaluate_script'), page.pageId), calls, 30000)
  return { page }
}

async function runThemeSmokeCalls(state, toolMap, expectedUrl, screenshotPath, calls, colorScheme = 'light', compact = false) {
  const listedPages = await callTool(state, 'list_pages', argumentsForListPages(toolMap.get('list_pages')), calls, 20000)
  const page = parseToolPageId(listedPages, expectedUrl)
  let operationFailure = null
  let restoreFailure = null
  let restoreRequired = false

  try {
    restoreRequired = true
    await callTool(state, 'emulate', argumentsForColorScheme(toolMap.get('emulate'), page.pageId, colorScheme, compact ? '800x760x1' : undefined), calls, 20000)
    await callTool(state, 'take_snapshot', argumentsForTakeSnapshot(toolMap.get('take_snapshot'), page.pageId), calls, 30000)
    await callTool(state, 'list_console_messages', argumentsForConsoleMessages(toolMap.get('list_console_messages'), page.pageId), calls, 20000)
    await callTool(state, 'evaluate_script', argumentsForFixedEvaluation(toolMap.get('evaluate_script'), page.pageId), calls, 30000)
    await assertBLightScreenshotDoesNotExist(screenshotPath)
    await callTool(state, 'take_screenshot', argumentsForBLightScreenshot(toolMap.get('take_screenshot'), page.pageId, screenshotPath), calls, 30000)
  } catch (error) {
    operationFailure = error
  } finally {
    if (restoreRequired) {
      try {
        await callTool(state, 'emulate', argumentsForColorScheme(toolMap.get('emulate'), page.pageId, 'auto', compact ? '' : undefined), calls, 20000)
      } catch (error) {
        restoreFailure = error
      }
    }
  }

  if (operationFailure) throw operationFailure
  if (restoreFailure) throw restoreFailure
  return { page }
}

async function runDInlineSmokeCalls(state, toolMap, expectedUrl, calls, colorScheme) {
  const listedPages = await callTool(state, 'list_pages', argumentsForListPages(toolMap.get('list_pages')), calls, 20000)
  const page = parseToolPageId(listedPages, expectedUrl)
  if (new URL(page.url).hash !== '#/messages') throw codedError('d-inline-route-rejected')

  let operationFailure = null
  let restoreFailure = null
  let emulationAttempted = false
  let screenshot = null

  try {
    emulationAttempted = true
    await callTool(state, 'emulate', argumentsForColorScheme(toolMap.get('emulate'), page.pageId, colorScheme), calls, 20000)
    await callTool(state, 'take_snapshot', argumentsForTakeSnapshot(toolMap.get('take_snapshot'), page.pageId), calls, 30000)
    await callTool(state, 'list_console_messages', argumentsForConsoleMessages(toolMap.get('list_console_messages'), page.pageId), calls, 20000)
    const guardResult = await callTool(state, 'evaluate_script', argumentsForDInlineGuard(toolMap.get('evaluate_script'), page.pageId), calls, 30000)
    assertDInlineGuardResult(guardResult)
    await callTool(state, 'evaluate_script', argumentsForFixedEvaluation(toolMap.get('evaluate_script'), page.pageId), calls, 30000)
    const screenshotResult = await callTool(state, 'take_screenshot', argumentsForDInlineScreenshot(toolMap.get('take_screenshot'), page.pageId), calls, 30000)
    screenshot = describeDInlineScreenshotResult(screenshotResult, colorScheme)
  } catch (error) {
    operationFailure = error
  } finally {
    if (emulationAttempted) {
      try {
        await callTool(state, 'emulate', argumentsForColorScheme(toolMap.get('emulate'), page.pageId, 'auto', ''), calls, 20000)
      } catch (error) {
        restoreFailure = error
      }
    }
  }

  if (operationFailure) throw operationFailure
  if (restoreFailure) throw restoreFailure
  return { page, screenshot }
}

async function runChromeInlineThemeObservationCalls(state, toolMap, expectedUrl, calls, colorScheme) {
  const listedPages = await callTool(state, 'list_pages', argumentsForListPages(toolMap.get('list_pages')), calls, 20000)
  const page = parseToolPageId(listedPages, expectedUrl)
  if (new URL(page.url).hash !== '#/novels') throw codedError('chrome-inline-route-rejected')

  const snapshotArgs = argumentsForTakeSnapshot(toolMap.get('take_snapshot'), page.pageId)
  const consoleArgs = argumentsForConsoleMessages(toolMap.get('list_console_messages'), page.pageId)
  const guardArgs = argumentsForChromeInlineThemeGuard(toolMap.get('evaluate_script'), page.pageId, colorScheme)
  const observationArgs = argumentsForFixedEvaluation(toolMap.get('evaluate_script'), page.pageId)
  const screenshotArgs = argumentsForDInlineScreenshot(toolMap.get('take_screenshot'), page.pageId)
  let operationFailure = null
  let restoreFailure = null
  let emulationAttempted = false
  let screenshot = null
  let observation = null

  try {
    emulationAttempted = true
    await callTool(state, 'emulate', argumentsForColorScheme(toolMap.get('emulate'), page.pageId, colorScheme), calls, 20000)
    await callTool(state, 'take_snapshot', snapshotArgs, calls, 30000)
    await callTool(state, 'list_console_messages', consoleArgs, calls, 20000)
    const guardResult = await callTool(state, 'evaluate_script', guardArgs, calls, 30000)
    observation = assertChromeInlineThemeGuardResult(guardResult, colorScheme)
    await callTool(state, 'evaluate_script', observationArgs, calls, 30000)
    const screenshotResult = await callTool(state, 'take_screenshot', screenshotArgs, calls, 30000)
    screenshot = describeDInlineScreenshotResult(screenshotResult, colorScheme)
  } catch (error) {
    operationFailure = error
  } finally {
    if (emulationAttempted) {
      try {
        await callTool(state, 'emulate', argumentsForColorScheme(toolMap.get('emulate'), page.pageId, 'auto', ''), calls, 20000)
      } catch (error) {
        restoreFailure = error
      }
    }
  }

  if (operationFailure) {
    if (restoreFailure) {
      const details = isRecord(operationFailure.details) ? operationFailure.details : {}
      operationFailure.details = { ...details, restoreFailure: asFailure('chrome-inline-emulation-restore', restoreFailure) }
    }
    throw operationFailure
  }
  if (restoreFailure) throw restoreFailure
  return { page, screenshot, observation }
}

async function waitForFixedZoomInteractionWindow(pageId, targetFactor) {
  const deadlineAt = Date.now() + 60_000
  const interactionWindow = {
    pageId,
    targetFactor,
    deadline: new Date(deadlineAt).toISOString(),
    windowMs: 60_000,
  }
  const readyLine = JSON.stringify({
    event: 'ready',
    mode: 'zoom-200-interaction-inline-smoke',
    ...interactionWindow,
  }) + '\n'
  await new Promise((resolve, reject) => {
    process.stderr.write(readyLine, error => error ? reject(error) : resolve())
  })
  await new Promise(resolve => setTimeout(resolve, Math.max(0, deadlineAt - Date.now())))
  return interactionWindow
}

async function runFixedZoomInlineObservationCalls(state, toolMap, expectedUrl, calls, percent, interactionWindow = false) {
  const listedPages = await callTool(state, 'list_pages', argumentsForListPages(toolMap.get('list_pages')), calls, 20000)
  const page = parseToolPageId(listedPages, expectedUrl)
  if (new URL(page.url).hash !== '#/novels') throw codedError('fixed-zoom-route-rejected')

  const requestedZoomLevel = Math.log(percent / 100) / Math.log(1.2)
  if (!Number.isFinite(requestedZoomLevel)) throw codedError('fixed-zoom-target-level-invalid')
  const preflightArgs = argumentsForFixedZoomEvaluation(toolMap.get('evaluate_script'), page.pageId, fixedZoomPreflightFunction(expectedUrl))
  const snapshotArgs = argumentsForTakeSnapshot(toolMap.get('take_snapshot'), page.pageId)
  const observationArgs = argumentsForFixedEvaluation(toolMap.get('evaluate_script'), page.pageId)
  const screenshotArgs = argumentsForDInlineScreenshot(toolMap.get('take_screenshot'), page.pageId)
  let preflightObservation = null
  let originalZoomLevel = null
  let originalCaptured = false
  let targetSetAttempted = false
  let targetObservation = null
  let restoreObservation = null
  let operationFailure = null
  let restoreFailure = null
  let screenshot = null
  let interactionWindowObservation = null

  try {
    const preflightResult = await callTool(state, 'evaluate_script', preflightArgs, calls, 30000)
    preflightObservation = parseFixedZoomEvaluationResult(preflightResult, 'FIXED_ZOOM_PREFLIGHT_OK')
    assertFixedZoomPreflight(preflightObservation)
    originalZoomLevel = preflightObservation.originalZoomLevel
    originalCaptured = true

    targetSetAttempted = true
    const targetResult = await callTool(
      state,
      'evaluate_script',
      argumentsForFixedZoomEvaluation(toolMap.get('evaluate_script'), page.pageId, fixedZoomSetAndReadFunction(expectedUrl, requestedZoomLevel, 'target')),
      calls,
      30000,
    )
    targetObservation = parseFixedZoomEvaluationResult(targetResult, 'FIXED_ZOOM_TARGET_OK')
    assertFixedZoomLevelReadback(targetObservation, requestedZoomLevel, 'target')

    if (interactionWindow === true) {
      if (percent !== 200) throw codedError('fixed-zoom-interaction-request-invalid')
      interactionWindowObservation = await waitForFixedZoomInteractionWindow(page.pageId, targetObservation.actualFactor)
    }

    await callTool(state, 'take_snapshot', snapshotArgs, calls, 30000)
    await callTool(state, 'evaluate_script', observationArgs, calls, 30000)
    const screenshotResult = await callTool(state, 'take_screenshot', screenshotArgs, calls, 30000)
    screenshot = describeDInlineScreenshotResult(screenshotResult, null)
  } catch (error) {
    operationFailure = error
  } finally {
    if (originalCaptured) {
      try {
        const restoreResult = await callTool(
          state,
          'evaluate_script',
          argumentsForFixedZoomEvaluation(toolMap.get('evaluate_script'), page.pageId, fixedZoomSetAndReadFunction(expectedUrl, originalZoomLevel, 'restore')),
          calls,
          30000,
        )
        restoreObservation = parseFixedZoomEvaluationResult(restoreResult, 'FIXED_ZOOM_RESTORE_OK')
        assertFixedZoomLevelReadback(restoreObservation, originalZoomLevel, 'restore')
      } catch (error) {
        restoreFailure = error
      }
    }
  }

  const zoomObservation = {
    percent,
    requestedZoomLevel,
    requestedFactor: percent / 100,
    originalZoomLevel,
    theme: preflightObservation ? preflightObservation.theme : null,
    surfaceMaterial: preflightObservation ? preflightObservation.surfaceMaterial : null,
    routeAtPreflight: preflightObservation ? preflightObservation.route : null,
    targetSetAttempted,
    target: targetObservation,
    ...(interactionWindowObservation ? { interactionWindow: interactionWindowObservation } : {}),
    restoration: restoreObservation,
  }
  if (operationFailure) {
    const details = isRecord(operationFailure.details) ? operationFailure.details : {}
    operationFailure.details = {
      ...details,
      zoomObservation,
      ...(restoreFailure ? { restoreFailure: asFailure('fixed-zoom-restoration', restoreFailure) } : {}),
    }
    throw operationFailure
  }
  if (restoreFailure) {
    const details = isRecord(restoreFailure.details) ? restoreFailure.details : {}
    restoreFailure.details = { ...details, zoomObservation }
    throw restoreFailure
  }

  return { page, screenshot, observation: zoomObservation }
}

async function runReaderInlineSmokeCalls(state, toolMap, expectedUrl, calls, colorScheme, viewport) {
  const listedPages = await callTool(state, 'list_pages', argumentsForListPages(toolMap.get('list_pages')), calls, 20000)
  const page = parseToolPageId(listedPages, expectedUrl)
  if (new URL(page.url).hash !== '#/novels') throw codedError('reader-route-rejected')

  const emulateArgs = argumentsForColorScheme(toolMap.get('emulate'), page.pageId, colorScheme, viewport)
  const restoreArgs = argumentsForColorScheme(toolMap.get('emulate'), page.pageId, 'auto', '')
  const snapshotArgs = argumentsForTakeSnapshot(toolMap.get('take_snapshot'), page.pageId)
  const consoleArgs = argumentsForConsoleMessages(toolMap.get('list_console_messages'), page.pageId)
  const evaluationArgs = argumentsForReaderObservation(toolMap.get('evaluate_script'), page.pageId)
  const screenshotArgs = argumentsForDInlineScreenshot(toolMap.get('take_screenshot'), page.pageId)
  let operationFailure = null
  let restoreFailure = null
  let emulationAttempted = false
  let screenshot = null

  try {
    emulationAttempted = true
    await callTool(state, 'emulate', emulateArgs, calls, 20000)
    await callTool(state, 'take_snapshot', snapshotArgs, calls, 30000)
    await callTool(state, 'list_console_messages', consoleArgs, calls, 20000)
    const observation = await callTool(state, 'evaluate_script', evaluationArgs, calls, 30000)
    assertReaderObservationResult(observation)
    const screenshotResult = await callTool(state, 'take_screenshot', screenshotArgs, calls, 30000)
    screenshot = describeDInlineScreenshotResult(screenshotResult, colorScheme)
  } catch (error) {
    operationFailure = error
  } finally {
    if (emulationAttempted) {
      try {
        await callTool(state, 'emulate', restoreArgs, calls, 20000)
      } catch (error) {
        restoreFailure = error
      }
    }
  }

  if (operationFailure) {
    if (restoreFailure) {
      const details = isRecord(operationFailure.details) ? operationFailure.details : {}
      operationFailure.details = { ...details, restoreFailure: asFailure('reader-emulation-restore', restoreFailure) }
    }
    throw operationFailure
  }
  if (restoreFailure) throw restoreFailure
  return { page, screenshot }
}

async function runFilterGlassInlineSmokeCalls(state, toolMap, expectedUrl, calls, compact, colorScheme = 'auto', expectedColorScheme = null) {
  const listedPages = await callTool(state, 'list_pages', argumentsForListPages(toolMap.get('list_pages')), calls, 20000)
  const page = parseToolPageId(listedPages, expectedUrl)
  if (new URL(page.url).hash !== '#/novels') throw codedError('filter-glass-route-rejected')

  const snapshotArgs = argumentsForTakeSnapshot(toolMap.get('take_snapshot'), page.pageId)
  const consoleArgs = argumentsForConsoleMessages(toolMap.get('list_console_messages'), page.pageId)
  const evaluationArgs = argumentsForFilterGlassObservation(toolMap.get('evaluate_script'), page.pageId)
  const screenshotArgs = argumentsForDInlineScreenshot(toolMap.get('take_screenshot'), page.pageId)
  let operationFailure = null
  let restoreFailure = null
  let emulationAttempted = false
  let screenshot = null

  try {
    if (compact || colorScheme !== 'auto') {
      const emulateArgs = argumentsForColorScheme(toolMap.get('emulate'), page.pageId, colorScheme, compact ? '800x760x1' : undefined)
      emulationAttempted = true
      await callTool(state, 'emulate', emulateArgs, calls, 20000)
    }
    if (compact) {
      let snapshot = await callTool(state, 'take_snapshot', snapshotArgs, calls, 30000)
      const showSidebarButton = parseFilterGlassShowSidebarButton(snapshot)
      let moreGroups = parseFilterGlassMoreGroupsDisclosure(snapshot)

      if (showSidebarButton && showSidebarButton.expanded) {
        if (!moreGroups) throw codedError('filter-glass-sidebar-expanded-without-more-groups')
      } else if (showSidebarButton) {
        if (moreGroups) throw codedError('filter-glass-sidebar-snapshot-ambiguous')
        await callTool(state, 'click', argumentsForNovelsDetailsClick(toolMap.get('click'), page.pageId, showSidebarButton.uid), calls, 30000)
        await callTool(state, 'wait_for', argumentsForFilterGlassSidebarWait(toolMap.get('wait_for'), page.pageId), calls, 30000)
        snapshot = await callTool(state, 'take_snapshot', snapshotArgs, calls, 30000)
        moreGroups = parseFilterGlassMoreGroupsDisclosure(snapshot)
      } else if (!moreGroups) {
        throw codedError('filter-glass-sidebar-state-unavailable', 'The compact snapshot contains neither the collapsed sidebar toggle nor its visible More filters disclosure.')
      }

      if (!moreGroups) throw codedError('filter-glass-more-groups-unavailable')
      if (!moreGroups.expanded) {
        await callTool(state, 'click', argumentsForNovelsDetailsClick(toolMap.get('click'), page.pageId, moreGroups.uid), calls, 30000)
        snapshot = await callTool(state, 'take_snapshot', snapshotArgs, calls, 30000)
        moreGroups = parseFilterGlassMoreGroupsDisclosure(snapshot)
        if (!moreGroups || !moreGroups.expanded) {
          throw codedError('filter-glass-more-groups-did-not-expand', 'The More filters disclosure did not expand after its single click.')
        }
      }
    } else {
      await callTool(state, 'take_snapshot', snapshotArgs, calls, 30000)
    }
    await callTool(state, 'list_console_messages', consoleArgs, calls, 20000)
    const observation = await callTool(state, 'evaluate_script', evaluationArgs, calls, 30000)
    assertFilterGlassObservationResult(observation, expectedColorScheme)
    const screenshotResult = await callTool(state, 'take_screenshot', screenshotArgs, calls, 30000)
    screenshot = describeDInlineScreenshotResult(screenshotResult, expectedColorScheme)
  } catch (error) {
    operationFailure = error
  } finally {
    if (emulationAttempted) {
      try {
        const restoreArgs = argumentsForColorScheme(toolMap.get('emulate'), page.pageId, 'auto', '')
        await callTool(state, 'emulate', restoreArgs, calls, 20000)
      } catch (error) {
        restoreFailure = error
      }
    }
  }

  if (operationFailure) {
    if (restoreFailure) {
      const details = isRecord(operationFailure.details) ? operationFailure.details : {}
      operationFailure.details = { ...details, restoreFailure: asFailure('filter-glass-emulation-restore', restoreFailure) }
    }
    throw operationFailure
  }
  if (restoreFailure) throw restoreFailure
  return { page, screenshot }
}

async function runNovelsOverlayCalls(state, toolMap, expectedUrl, calls) {
  const listedPages = await callTool(state, 'list_pages', argumentsForListPages(toolMap.get('list_pages')), calls, 20000)
  const page = parseToolPageId(listedPages, expectedUrl)
  let operationFailure = null
  let cleanupFailure = null
  let emulationAttempted = false
  let overlayMayBeOpen = false

  try {
    emulationAttempted = true
    await callTool(state, 'emulate', argumentsForColorScheme(toolMap.get('emulate'), page.pageId, 'light', '800x760x1'), calls, 20000)
    const initialSnapshot = await callTool(state, 'take_snapshot', argumentsForTakeSnapshot(toolMap.get('take_snapshot'), page.pageId), calls, 30000)
    const detailsUid = parseNovelsDetailsButtonUid(initialSnapshot)
    const clickArgs = argumentsForNovelsDetailsClick(toolMap.get('click'), page.pageId, detailsUid)
    overlayMayBeOpen = true
    await callTool(state, 'click', clickArgs, calls, 30000)
    await callTool(state, 'take_snapshot', argumentsForTakeSnapshot(toolMap.get('take_snapshot'), page.pageId), calls, 30000)
    await callTool(state, 'evaluate_script', argumentsForFixedEvaluation(toolMap.get('evaluate_script'), page.pageId), calls, 30000)
    await assertBLightScreenshotDoesNotExist(novelsOverlayScreenshotPath)
    await callTool(state, 'take_screenshot', argumentsForBLightScreenshot(toolMap.get('take_screenshot'), page.pageId, novelsOverlayScreenshotPath), calls, 30000)
  } catch (error) {
    operationFailure = error
  } finally {
    if (overlayMayBeOpen) {
      try {
        await callTool(state, 'press_key', argumentsForNovelsEscape(toolMap.get('press_key'), page.pageId), calls, 20000)
      } catch (error) {
        cleanupFailure = error
      }
      try {
        await callTool(state, 'take_snapshot', argumentsForTakeSnapshot(toolMap.get('take_snapshot'), page.pageId), calls, 30000)
      } catch (error) {
        if (!cleanupFailure) cleanupFailure = error
      }
    }
    if (emulationAttempted) {
      try {
        await callTool(state, 'emulate', argumentsForColorScheme(toolMap.get('emulate'), page.pageId, 'auto', ''), calls, 20000)
      } catch (error) {
        if (!cleanupFailure) cleanupFailure = error
      }
    }
  }

  if (operationFailure) throw operationFailure
  if (cleanupFailure) throw cleanupFailure
  return { page }
}

function currentExitState(child) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return { confirmed: true, exitCode: child.exitCode, signal: child.signalCode, alreadyExited: true }
  }
  return null
}

function waitForExit(child, timeoutMs) {
  const existing = currentExitState(child)
  if (existing) return Promise.resolve(existing)
  return new Promise(resolve => {
    let settled = false
    const finish = (code, signal, timedOut) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.removeListener('exit', onExit)
      if (timedOut) resolve({ confirmed: false, exitCode: child.exitCode, signal: child.signalCode, timedOut: true })
      else resolve({ confirmed: true, exitCode: code, signal, alreadyExited: false })
    }
    const onExit = (code, signal) => finish(code, signal, false)
    const timer = setTimeout(() => finish(null, null, true), timeoutMs)
    child.once('exit', onExit)
  })
}

async function stopServer(state) {
  if (!state) return { serverStarted: false, confirmed: true, terminateSent: false }
  const child = state.child
  if (child.stdin && !child.stdin.destroyed) child.stdin.end()
  const normal = await waitForExit(child, 5000)
  if (normal.confirmed) {
    return {
      serverStarted: true,
      confirmed: true,
      terminateSent: false,
      exitCode: normal.exitCode,
      signal: normal.signal,
    }
  }
  child.kill()
  const terminated = await waitForExit(child, 3000)
  return {
    serverStarted: true,
    confirmed: terminated.confirmed,
    terminateSent: true,
    exitCode: terminated.exitCode,
    signal: terminated.signal,
  }
}

function asFailure(stage, error) {
  return {
    stage,
    code: error && error.code ? error.code : 'runtime-error',
    message: error instanceof Error ? error.message : String(error),
    ...(error && error.details !== undefined ? { details: error.details } : {}),
  }
}

async function main() {
  const argv = process.argv.slice(2)
  const fixedZoomRequest = argv.length === 1 && Object.hasOwn(fixedZoomModeByArgument, argv[0])
    ? fixedZoomModeByArgument[argv[0]]
    : null
  const mode = argv.length === 0
    ? 'catalog'
    : argv.length === 1 && argv[0] === '--read-only-smoke'
      ? 'read-only-smoke'
      : argv.length === 1 && argv[0] === '--b-light-smoke'
        ? 'b-light-smoke'
        : argv.length === 1 && argv[0] === '--b-light-compact-smoke'
          ? 'b-light-compact-smoke'
          : argv.length === 1 && argv[0] === '--b-dark-smoke'
            ? 'b-dark-smoke'
            : argv.length === 1 && argv[0] === '--b-dark-compact-smoke'
              ? 'b-dark-compact-smoke'
              : argv.length === 1 && argv[0] === '--b-novels-overlay-smoke'
                ? 'b-novels-overlay-smoke'
                : argv.length === 1 && argv[0] === '--background-provider-status-smoke'
                  ? 'background-provider-status-smoke'
              : argv.length === 1 && argv[0] === '--d-light-inline-smoke'
                ? 'd-light-inline-smoke'
                : argv.length === 1 && argv[0] === '--d-dark-inline-smoke'
                  ? 'd-dark-inline-smoke'
                : argv.length === 1 && argv[0] === '--reader-light-wide-smoke'
                  ? 'reader-light-wide-smoke'
                  : argv.length === 1 && argv[0] === '--reader-dark-wide-smoke'
                    ? 'reader-dark-wide-smoke'
                    : argv.length === 1 && argv[0] === '--reader-light-compact-smoke'
                      ? 'reader-light-compact-smoke'
                      : argv.length === 1 && argv[0] === '--reader-dark-compact-smoke'
                        ? 'reader-dark-compact-smoke'
                        : argv.length === 1 && argv[0] === '--filter-glass-inline-smoke'
                          ? 'filter-glass-inline-smoke'
                          : argv.length === 1 && argv[0] === '--filter-glass-compact-inline-smoke'
                            ? 'filter-glass-compact-inline-smoke'
                          : argv.length === 1 && argv[0] === '--filter-glass-dark-inline-smoke'
                            ? 'filter-glass-dark-inline-smoke'
                            : argv.length === 1 && argv[0] === '--filter-glass-dark-compact-inline-smoke'
                              ? 'filter-glass-dark-compact-inline-smoke'
                            : argv.length === 1 && argv[0] === '--filter-glass-light-inline-smoke'
                              ? 'filter-glass-light-inline-smoke'
                              : argv.length === 1 && argv[0] === '--filter-glass-light-compact-inline-smoke'
                                ? 'filter-glass-light-compact-inline-smoke'
                                : argv.length === 1 && argv[0] === '--chrome-light-inline-smoke'
                                  ? 'chrome-light-inline-smoke'
                                  : argv.length === 1 && argv[0] === '--chrome-dark-inline-smoke'
                                    ? 'chrome-dark-inline-smoke'
                                    : fixedZoomRequest
                                      ? fixedZoomRequest.mode
                                      : null
  if (!mode) {
    process.stdout.write(JSON.stringify({ status: 'fail', mode: null, error: { code: 'invalid-arguments', accepted: [[], ['--read-only-smoke'], ['--b-light-smoke'], ['--b-light-compact-smoke'], ['--b-dark-smoke'], ['--b-dark-compact-smoke'], ['--b-novels-overlay-smoke'], ['--background-provider-status-smoke'], ['--d-light-inline-smoke'], ['--d-dark-inline-smoke'], ['--reader-light-wide-smoke'], ['--reader-dark-wide-smoke'], ['--reader-light-compact-smoke'], ['--reader-dark-compact-smoke'], ['--filter-glass-inline-smoke'], ['--filter-glass-compact-inline-smoke'], ['--filter-glass-dark-inline-smoke'], ['--filter-glass-dark-compact-inline-smoke'], ['--filter-glass-light-inline-smoke'], ['--filter-glass-light-compact-inline-smoke'], ['--chrome-light-inline-smoke'], ['--chrome-dark-inline-smoke'], ['--zoom-100-inline-smoke'], ['--zoom-125-inline-smoke'], ['--zoom-150-inline-smoke'], ['--zoom-200-inline-smoke'], ['--zoom-200-interaction-inline-smoke']] } }) + '\n')
    process.exitCode = 2
    return
  }

  let stage = mode === 'catalog' ? 'initialize' : 'preflight'
  let preflight = null
  let state = null
  let cleanup = { serverStarted: false, confirmed: true, terminateSent: false }
  let handshake = null
  let page = null
  let calls = []
  let failure = null
  let toolCount = 0
  let toolNames = []
  let inputSchemas = {}
  let screenshotPath = null
  let screenshotObservation = null
  let chromeInlineObservation = null
  let zoomInlineObservation = null
  const bLightMode = mode === 'b-light-smoke' || mode === 'b-light-compact-smoke'
  const bDarkMode = mode === 'b-dark-smoke' || mode === 'b-dark-compact-smoke'
  const bThemeMode = bLightMode || bDarkMode
  const compactMode = mode === 'b-light-compact-smoke' || mode === 'b-dark-compact-smoke'
  const novelsOverlayMode = mode === 'b-novels-overlay-smoke'
  const backgroundProviderStatusMode = mode === 'background-provider-status-smoke'
  const dInlineMode = mode === 'd-light-inline-smoke' || mode === 'd-dark-inline-smoke'
  const dInlineColorScheme = mode === 'd-dark-inline-smoke' ? 'dark' : 'light'
  const chromeInlineThemeMode = mode === 'chrome-light-inline-smoke' || mode === 'chrome-dark-inline-smoke'
  const chromeInlineColorScheme = mode === 'chrome-dark-inline-smoke' ? 'dark' : 'light'
  const fixedZoomInlineMode = fixedZoomRequest !== null
  const readerInlineMode = mode === 'reader-light-wide-smoke' || mode === 'reader-dark-wide-smoke' || mode === 'reader-light-compact-smoke' || mode === 'reader-dark-compact-smoke'
  const readerInlineColorScheme = mode === 'reader-dark-wide-smoke' || mode === 'reader-dark-compact-smoke' ? 'dark' : 'light'
  const readerInlineCompactMode = mode === 'reader-light-compact-smoke' || mode === 'reader-dark-compact-smoke'
  const readerInlineViewport = readerInlineCompactMode ? '800x760x1' : '1186x760x1'
  const filterGlassInlineMode = mode === 'filter-glass-inline-smoke' || mode === 'filter-glass-compact-inline-smoke' || mode === 'filter-glass-dark-inline-smoke' || mode === 'filter-glass-dark-compact-inline-smoke' || mode === 'filter-glass-light-inline-smoke' || mode === 'filter-glass-light-compact-inline-smoke'
  const filterGlassCompactInlineMode = mode === 'filter-glass-compact-inline-smoke' || mode === 'filter-glass-dark-compact-inline-smoke' || mode === 'filter-glass-light-compact-inline-smoke'
  const filterGlassDarkInlineMode = mode === 'filter-glass-dark-inline-smoke' || mode === 'filter-glass-dark-compact-inline-smoke'
  const filterGlassLightInlineMode = mode === 'filter-glass-light-inline-smoke' || mode === 'filter-glass-light-compact-inline-smoke'
  const filterGlassColorScheme = filterGlassDarkInlineMode ? 'dark' : filterGlassLightInlineMode ? 'light' : 'auto'
  const filterGlassExpectedColorScheme = filterGlassDarkInlineMode ? 'dark' : filterGlassLightInlineMode ? 'light' : null

  try {
    if (mode === 'read-only-smoke' || bThemeMode || novelsOverlayMode || backgroundProviderStatusMode || dInlineMode || chromeInlineThemeMode || readerInlineMode || filterGlassInlineMode || fixedZoomInlineMode) {
      preflight = await validateOwnedTarget()
    }
    if (dInlineMode) {
      stage = 'd-inline-route-preflight'
      if (new URL(preflight.url).hash !== '#/messages') throw codedError('d-inline-route-rejected', 'D inline smoke requires the owned APP #/messages page.')
    }
    if (chromeInlineThemeMode) {
      stage = 'chrome-inline-route-preflight'
      if (new URL(preflight.url).hash !== '#/novels') throw codedError('chrome-inline-route-rejected', 'Chrome inline smoke requires the owned APP #/novels page.')
    }
    if (fixedZoomInlineMode) {
      stage = 'fixed-zoom-route-preflight'
      if (new URL(preflight.url).hash !== '#/novels') throw codedError('fixed-zoom-route-rejected', 'Fixed zoom observation requires the owned APP #/novels page.')
    }
    if (readerInlineMode) {
      stage = 'reader-inline-route-preflight'
      if (new URL(preflight.url).hash !== '#/novels') throw codedError('reader-route-rejected', 'Reader inline smoke requires the owned APP #/novels page.')
    }
    if (filterGlassInlineMode) {
      stage = 'filter-glass-route-preflight'
      if (new URL(preflight.url).hash !== '#/novels') throw codedError('filter-glass-route-rejected', 'Filter-glass inline smoke requires the owned APP #/novels page.')
    }
    if (novelsOverlayMode) {
      stage = 'novels-overlay-preflight'
      if (new URL(preflight.url).hash !== '#/novels') throw codedError('novels-overlay-route-rejected')
      screenshotPath = novelsOverlayScreenshotPath
      await prepareBLightScreenshotDestination(screenshotPath)
    } else if (bThemeMode) {
      stage = 'screenshot-destination'
      screenshotPath = bDarkMode
        ? compactMode ? bDarkCompactScreenshotPathForUrl(preflight.url) : bDarkScreenshotPathForUrl(preflight.url)
        : compactMode ? bLightCompactScreenshotPathForUrl(preflight.url) : bLightScreenshotPathForUrl(preflight.url)
      await prepareBLightScreenshotDestination(screenshotPath)
    }
    stage = 'mcp-server-start'
    state = startServer(mode)
    stage = 'initialize-and-tools-list'
    const requiredToolNames = novelsOverlayMode
      ? novelsOverlayToolNames
      : backgroundProviderStatusMode
        ? backgroundProviderStatusToolNames
          : fixedZoomInlineMode
            ? fixedZoomInlineToolNames
        : chromeInlineThemeMode
          ? bThemeToolNames
        : filterGlassCompactInlineMode
          ? filterGlassCompactInlineToolNames
          : filterGlassDarkInlineMode || filterGlassLightInlineMode
            ? filterGlassColorInlineToolNames
            : filterGlassInlineMode
              ? filterGlassInlineToolNames
              : bThemeMode || dInlineMode || readerInlineMode
                ? bThemeToolNames
                : readOnlyToolNames
    handshake = await initializeAndList(state, requiredToolNames)
    toolCount = handshake.tools.length
    toolNames = handshake.tools.map(tool => tool.name).sort()
    inputSchemas = schemasFor(handshake.tools)

    if (mode === 'read-only-smoke') {
      stage = 'read-only-tool-calls'
      const result = await runReadOnlyCalls(state, handshake.toolMap, preflight.url, calls)
      page = result.page
    }
    if (bThemeMode) {
      stage = bDarkMode ? 'b-dark-tool-calls' : 'b-light-tool-calls'
      const result = await runThemeSmokeCalls(state, handshake.toolMap, preflight.url, screenshotPath, calls, bDarkMode ? 'dark' : 'light', compactMode)
      page = result.page
    }
    if (novelsOverlayMode) {
      stage = 'novels-overlay-tool-calls'
      const result = await runNovelsOverlayCalls(state, handshake.toolMap, preflight.url, calls)
      page = result.page
    }
    if (backgroundProviderStatusMode) {
      stage = 'background-provider-status-tool-calls'
      const result = await runBackgroundProviderStatusCalls(state, handshake.toolMap, preflight.url, calls)
      page = result.page
    }
    if (dInlineMode) {
      stage = 'd-inline-tool-calls'
      const result = await runDInlineSmokeCalls(state, handshake.toolMap, preflight.url, calls, dInlineColorScheme)
      page = result.page
      screenshotObservation = result.screenshot
    }
    if (chromeInlineThemeMode) {
      stage = 'chrome-inline-tool-calls'
      const result = await runChromeInlineThemeObservationCalls(state, handshake.toolMap, preflight.url, calls, chromeInlineColorScheme)
      page = result.page
      screenshotObservation = result.screenshot
      chromeInlineObservation = result.observation
    }
    if (fixedZoomInlineMode) {
      stage = 'fixed-zoom-inline-tool-calls'
      const result = await runFixedZoomInlineObservationCalls(state, handshake.toolMap, preflight.url, calls, fixedZoomRequest.percent, fixedZoomRequest.interactionWindow === true)
      page = result.page
      screenshotObservation = result.screenshot
      zoomInlineObservation = result.observation
    }
    if (readerInlineMode) {
      stage = 'reader-inline-tool-calls'
      const result = await runReaderInlineSmokeCalls(state, handshake.toolMap, preflight.url, calls, readerInlineColorScheme, readerInlineViewport)
      page = result.page
      screenshotObservation = result.screenshot
    }
    if (filterGlassInlineMode) {
      stage = 'filter-glass-inline-tool-calls'
      const result = await runFilterGlassInlineSmokeCalls(state, handshake.toolMap, preflight.url, calls, filterGlassCompactInlineMode, filterGlassColorScheme, filterGlassExpectedColorScheme)
      page = result.page
      screenshotObservation = result.screenshot
    }
  } catch (error) {
    failure = asFailure(stage, error)
  } finally {
    cleanup = await stopServer(state)
  }

  if (!cleanup.confirmed && !failure) {
    failure = { stage: 'cleanup', code: 'mcp-server-exit-unconfirmed', message: 'Owned MCP server did not exit after stdin close or termination.' }
  }

  const output = {
    status: failure ? 'fail' : 'pass',
    mode,
    protocolVersion: handshake && handshake.initialized ? handshake.initialized.protocolVersion : null,
    serverInfo: handshake && handshake.initialized ? handshake.initialized.serverInfo : null,
    preflight,
    page,
    toolCount,
    toolNames,
    inputSchemas,
    calls,
    ...(dInlineMode && screenshotObservation ? { screenshot: screenshotObservation } : {}),
    ...(chromeInlineThemeMode && screenshotObservation ? { screenshot: screenshotObservation } : {}),
    ...(chromeInlineThemeMode && chromeInlineObservation ? { observation: chromeInlineObservation } : {}),
    ...(fixedZoomInlineMode && screenshotObservation ? { screenshot: screenshotObservation } : {}),
    ...(fixedZoomInlineMode && zoomInlineObservation ? { observation: zoomInlineObservation } : {}),
    ...(readerInlineMode && screenshotObservation ? { screenshot: screenshotObservation } : {}),
    ...(filterGlassInlineMode && screenshotObservation ? { screenshot: screenshotObservation } : {}),
    cleanup,
    serverStderrBytes: state ? state.stderrBytes : 0,
    ...(failure ? { error: failure } : {}),
  }
  process.stdout.write(JSON.stringify(output) + '\n')
  if (failure) process.exitCode = 1
}

await main()

