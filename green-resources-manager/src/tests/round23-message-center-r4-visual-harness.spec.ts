import { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createHash, webcrypto } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { TextEncoder } from 'node:util'
import { URL } from 'node:url'
import { deflateSync } from 'node:zlib'
import * as path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createRouter, createWebHashHistory, RouterView } from 'vue-router'

const requireFromSpec = createRequire(path.resolve(process.cwd(), 'src/tests/round23-message-center-r4-visual-harness.spec.cjs'))
const harness: any = requireFromSpec('../../scripts/round23-message-center-r4-visual.cjs')
const runnerFs: any = requireFromSpec('fs')

// Synthetic Windows classifier environment only; never native ownership evidence.
afterEach(() => vi.unstubAllEnvs())

function readMessageCenterSource() {
  return readFileSync(path.resolve(process.cwd(), 'src/pages/MessageCenterView.vue'), 'utf8').replace(/\r\n/gu, '\n')
}

async function runProductionPageProof(
  moduleSrcs: string[],
  href = harness.EXPECTED_APP_ROOT_URL,
  responseText?: string,
  responseStatus = 200,
  capturedContext?: { context?: Record<string, any> },
  proofHooks?: {
    afterFetch?: (location: URL) => void | Promise<void>,
    afterText?: (location: URL) => void | Promise<void>,
    afterDigest?: (location: URL) => void | Promise<void>,
  },
) {
  const pageDocument = document.implementation.createHTMLDocument('owned-app-proof')
  const moduleFragment = pageDocument.createDocumentFragment()
  const moduleSelector = 'script[type="module"][src]'
  const proofDocument: any = pageDocument
  pageDocument.documentElement.lang = 'zh-CN'
  for (const moduleSrc of moduleSrcs) {
    const script = pageDocument.createElement('script')
    script.type = 'module'
    script.setAttribute('src', moduleSrc)
    moduleFragment.append(script)
  }
  const querySelector = pageDocument.querySelector.bind(pageDocument)
  const querySelectorAll = pageDocument.querySelectorAll.bind(pageDocument)
  proofDocument.querySelector = (selector: string) => selector === moduleSelector
    ? moduleFragment.querySelector(selector)
    : querySelector(selector)
  proofDocument.querySelectorAll = (selector: string) => selector === moduleSelector
    ? moduleFragment.querySelectorAll(selector)
    : querySelectorAll(selector)
  const pageSource = readFileSync(path.resolve(process.cwd(), 'src/pages/MessageCenterView.vue'), 'utf8')
  const responseBody = responseText === undefined ? 'export default ' + JSON.stringify(pageSource) : responseText
  const pageLocation = new URL(href)
  const cryptoApi = proofHooks?.afterDigest
    ? {
        subtle: {
          digest: async (algorithm: any, data: ArrayBufferView) => {
            const digest = await webcrypto.subtle.digest(algorithm, data)
            await proofHooks.afterDigest?.(pageLocation)
            return digest
          },
        },
      }
    : webcrypto
  const context = {
    document: proofDocument,
    location: pageLocation,
    fetch: async () => {
      await proofHooks?.afterFetch?.(pageLocation)
      return {
        status: responseStatus,
        text: async () => {
          await proofHooks?.afterText?.(pageLocation)
          return responseBody
        },
      }
    },
    crypto: cryptoApi,
    TextEncoder,
    URL,
    Uint8Array,
  }
  if (capturedContext) capturedContext.context = context
  return runInNewContext(harness.pageProofExpression(), context)
}

function captureOwnedPageProofError(info: any) {
  try {
    harness.assertOwnedPageProof(info)
  } catch (error) {
    return error
  }
  return null
}

async function runCurrentProductionPageProof(
  moduleSrcs: string[],
  href = harness.EXPECTED_APP_ROOT_URL,
  responseText?: string,
  responseStatus = 200,
  capturedContext?: { context?: Record<string, any> },
  proofHooks?: {
    afterFetch?: (location: URL) => void | Promise<void>,
    afterText?: (location: URL) => void | Promise<void>,
  },
) {
  const scriptPath = requireFromSpec.resolve('../../scripts/round23-message-center-r4-visual.cjs')
  const source = readFileSync(path.resolve(path.dirname(scriptPath), '../src/pages/MessageCenterView.vue'), 'utf8')
  const handle = harness.createCurrentMessageSourceProof()
  const pageDocument = document.implementation.createHTMLDocument('current-owned-app-proof')
  pageDocument.documentElement.lang = 'zh-CN'
  const moduleFragment = pageDocument.createDocumentFragment()
  for (const moduleSrc of moduleSrcs) {
    const script = pageDocument.createElement('script')
    script.type = 'module'
    script.setAttribute('src', moduleSrc)
    moduleFragment.append(script)
  }
  const moduleSelector = 'script[type="module"][src]'
  const querySelectorAll = pageDocument.querySelectorAll.bind(pageDocument)
  ;(pageDocument as any).querySelectorAll = (selector: string) => selector === moduleSelector
    ? moduleFragment.querySelectorAll(selector)
    : querySelectorAll(selector)
  const pageLocation = new URL(href)
  const context = {
    document: pageDocument, location: pageLocation, URL,
    fetch: async () => {
      await proofHooks?.afterFetch?.(pageLocation)
      return {
        status: responseStatus,
        text: async () => {
          await proofHooks?.afterText?.(pageLocation)
          return responseText === undefined ? 'export default ' + JSON.stringify(source) : responseText
        },
      }
    },
  }
  if (capturedContext) capturedContext.context = context
  const info = await runInNewContext(harness.currentPageProofExpression(handle), context)
  return { info, handle }
}

function captureCurrentPageProofError(current: { info: any; handle: object }): any {
  try { harness.assertCurrentOwnedPageProof(current.info, current.handle) }
  catch (error) { return error }
  return null
}

function makeImportedState() {
  return {
    origin: harness.EXPECTED_ORIGIN,
    hash: '#/messages',
    storageIds: harness.FIXTURES.map((item: any) => item.id),
    unreadIds: harness.FIXTURES.map((item: any) => item.id),
    summaryCount: harness.FIXTURES.length,
    uiUnreadCount: harness.FIXTURES.length,
    visibleCount: harness.FIXTURES.length,
    visibleContents: harness.FIXTURES.map((item: any) => item.content),
    emptyState: false,
  }
}

function makeActionState(marked: boolean) {
  const targetId = harness.FIXTURES[0].id
  return {
    origin: harness.EXPECTED_ORIGIN,
    summaryCount: marked ? 2 : 3,
    uiUnreadCount: marked ? 2 : 3,
    actionCount: marked ? 1 : 0,
    records: harness.FIXTURES.map((item: any) => {
      const targetRead = marked && item.id === targetId
      return {
        id: item.id,
        read: targetRead,
        hasMarkReadButton: !targetRead,
      }
    }),
  }
}

const THEME_SELECTION_VALUES = ['dark', 'ukiyoe', 'chinese', 'forest', 'ocean', 'cream', 'a', 'b', 'd', 'auto']

function installThemeSelectionFixture(options: { mouseHit?: boolean } = {}) {
  document.body.innerHTML = `
    <div class="setting-item">
      <label class="setting-label"><span class="setting-title">主题模式</span></label>
      <div class="setting-control"><select class="setting-select"></select></div>
    </div>
  `
  const select = document.querySelector('select.setting-select') as HTMLSelectElement
  for (const value of THEME_SELECTION_VALUES) {
    const option = document.createElement('option')
    option.value = value
    option.textContent = value
    select.append(option)
  }
  select.value = 'auto'
  Object.defineProperty(select, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ x: 40, y: 20, width: 180, height: 32, top: 20, left: 40, right: 220, bottom: 52 }),
  })
  ;(select as any).scrollIntoView = vi.fn()
  document.body.tabIndex = -1
  const missTarget = document.createElement('div')
  missTarget.className = 'diagnostic-hit-target'
  missTarget.tabIndex = -1
  document.body.append(missTarget)
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: () => options.mouseHit === false ? missTarget : select,
  })
  document.body.focus()
  document.documentElement.setAttribute('data-theme', 'auto')
  document.documentElement.setAttribute('data-theme-pack', 'auto')
  document.documentElement.setAttribute('data-color-scheme', 'light')
  return select
}

function createThemeSelectionCdp(select: HTMLSelectElement, diagnostic: any, options: { mouseHit?: boolean; tabFocusSelect?: boolean; tabFocusSelectAfter?: number } = {}) {
  let nativePickerOpen = false
  let tabSteps = 0
  let pendingIndex = select.selectedIndex
  const mouseHit = options.mouseHit !== false
  const tabFocusSelect = options.tabFocusSelect !== false
  const tabFocusSelectAfter = Number.isInteger(options.tabFocusSelectAfter) ? Math.max(1, options.tabFocusSelectAfter as number) : 1
  const missTarget = document.querySelector('.diagnostic-hit-target') as HTMLElement
  const vmContext = { document }
  diagnostic.keyEvents = []
  const snapshot = (phase: string, key?: string) => {
    const active = document.activeElement
    const value = select.value
    const item = {
      phase,
      key: key || null,
      value,
      activeElement: active ? { tag: active.tagName, className: (active as HTMLElement).className || '' } : null,
      inputCount: diagnostic.events.input,
      changeCount: diagnostic.events.change,
      lastEventValue: diagnostic.events.lastValue,
      dataTheme: document.documentElement.getAttribute('data-theme'),
      dataThemePack: document.documentElement.getAttribute('data-theme-pack'),
    }
    diagnostic.steps.push(item)
    diagnostic.timeoutFinal = item
    return item
  }
  select.addEventListener('input', () => {
    diagnostic.events.input += 1
    diagnostic.events.lastValue = select.value
  })
  select.addEventListener('change', () => {
    diagnostic.events.change += 1
    diagnostic.events.lastValue = select.value
    document.documentElement.setAttribute('data-theme', select.value)
    document.documentElement.setAttribute('data-theme-pack', select.value)
  })
  snapshot('before')
  return {
    evaluate: async (expression: string) => {
      const result = await runInNewContext(expression, vmContext)
      if (result && typeof result === 'object' && 'theme' in result && 'settingValues' in result) {
        diagnostic.timeoutFinal = snapshot('theme-observation')
      }
      return result
    },
    send: async (method: string, params: any) => {
      if (method === 'Input.dispatchMouseEvent') {
        if (params.type === 'mousePressed') {
          nativePickerOpen = mouseHit
          const target = mouseHit ? select : missTarget
          target.focus()
          target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
          snapshot('mouse-pressed')
        } else if (params.type === 'mouseReleased') {
          const target = mouseHit ? select : missTarget
          target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }))
          if (!mouseHit) document.body.focus()
          snapshot('mouse-released')
        }
        return {}
      }
      if (method === 'Input.dispatchKeyEvent') {
        const active = document.activeElement
        diagnostic.keyEvents.push({
          type: params.type,
          key: params.key,
          target: active ? active.tagName : null,
        })
        active?.dispatchEvent(new KeyboardEvent(params.type === 'keyUp' ? 'keyup' : 'keydown', {
          key: params.key,
          code: params.code,
          bubbles: true,
          cancelable: true,
        }))
        if (params.type === 'keyDown' && params.key === 'Tab' && params.modifiers !== 8 && tabFocusSelect) {
          tabSteps += 1
          if (tabSteps >= tabFocusSelectAfter) {
            select.focus()
            nativePickerOpen = true
          }
        }
        // The native picker consumes rawKeyDown. Ordinary keyDown is only a
        // DOM notification in this controlled CDP equivalent and must not
        // mutate the select or synthesize a change event.
        if (params.type === 'rawKeyDown' && nativePickerOpen) {
          if (params.key === 'Home') pendingIndex = 0
          if (params.key === 'ArrowDown') pendingIndex = Math.min(select.options.length - 1, pendingIndex + 1)
          if (params.key === 'Home' || params.key === 'ArrowDown') select.selectedIndex = pendingIndex
          if (params.key === 'Enter') {
            select.selectedIndex = pendingIndex
            select.dispatchEvent(new Event('input', { bubbles: true }))
            select.dispatchEvent(new Event('change', { bubbles: true }))
            nativePickerOpen = false
          }
        }
        if (params.type === 'keyUp') {
          const phase = params.key === 'Home' ? 'home-after'
            : params.key === 'ArrowDown' ? 'arrow-after'
              : params.key === 'Enter' ? 'enter-after' : 'key-after'
          snapshot(phase, params.key)
        }
        return {}
      }
      throw new Error('unexpected controlled CDP method: ' + method)
    },
  }
}

async function sendRawThemeSelection(cdp: any) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 130, y: 36, button: 'left', clickCount: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 130, y: 36, button: 'left', clickCount: 1 })
  await sendRawThemeSelectionKeys(cdp)
}

async function sendRawThemeSelectionKeys(cdp: any) {
  const keys = ['Home', ...Array.from({ length: 6 }, () => 'ArrowDown'), 'Enter']
  for (const key of keys) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode: 0, nativeVirtualKeyCode: 0 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: 0, nativeVirtualKeyCode: 0 })
  }
}

function makeVisualEvidence(cell: any, options: any = {}) {
  const widths = options.widths || [280, 430, 544]
  const listWidth = options.listWidth ?? Math.max(600, cell.viewport.width - 247)
  const focusFixtureId = options.focusFixtureId || harness.FIXTURES[0].id
  const box = (x: number, y: number, width: number, height: number) => ({
    x, y, left: x, top: y, right: x + width, bottom: y + height, width, height,
  })
  const items = harness.FIXTURES.map((fixture: any, index: number) => ({
    id: fixture.id,
    domOrder: index,
    itemRect: box(16, 16 + index * 260, widths[index], [132, 230, 585][index]),
    bubbleRect: box(16, 16 + index * 260, widths[index], [132, 230, 585][index]),
    statusRect: options.missingNode === 'status' ? null : box(24, 24 + index * 260, 72, 22),
    typeRect: box(50, 26 + index * 260, 36, 18),
    timeRect: box(16 + widths[index] - 60, 24 + index * 260, 52, 20),
    titleRect: box(24, 52 + index * 260, widths[index] - 16, 24),
    textRect: box(24, 80 + index * 260, widths[index] - 16, [22, 96, 440][index]),
    actionsRect: box(24, 16 + index * 260 + [132, 230, 585][index] - 44, widths[index] - 16, 36),
    bubbleStyle: {
      marginInlineStart: '0px',
      width: 'fit-content',
      maxWidth: 'min(100%, 544px)',
      alignSelf: 'flex-start',
      boxShadow: options.boxShadow || 'none',
      backgroundColor: 'rgb(255, 255, 255)',
      backgroundImage: 'none',
    },
    text: {
      clientWidth: widths[index] - 32,
      scrollWidth: options.textScrollOverflow ? widths[index] : widths[index] - 32,
      overflowWrap: options.bodyWrap || 'anywhere',
      whiteSpace: 'pre-line',
    },
    scrollOwner: '.message-list',
    scrollOwners: ['.message-list'],
    buttonNames: ['标为已读', '复制消息', '删除消息'],
    buttonRects: [
      box(24, 16 + index * 260 + [132, 230, 585][index] - 40, 76, 34),
      box(
        options.buttonOutside ? 16 + widths[index] + 2 : 108,
        16 + index * 260 + [132, 230, 585][index] - 40,
        76,
        34,
      ),
      box(192, 16 + index * 260 + [132, 230, 585][index] - 40, 76, 34),
    ],
    buttonDisabled: [0, 1, 2].map((buttonIndex) =>
      Boolean(options.disabledButton && options.disabledButton.itemIndex === index && options.disabledButton.buttonIndex === buttonIndex)),
    contrastTargets: CONTRAST_TARGET_KINDS.map((kind) => ({
      fixtureId: fixture.id,
      kind,
      foreground: 'rgb(0, 0, 0)',
      samplePoint: { x: 20, y: 30 + index * 260 },
      textRect: box(24, 30 + index * 260, 8, 12),
      textPoint: { x: 25, y: 36 + index * 260 },
      visible: true,
    })),
    contrastSamples: CONTRAST_TARGET_KINDS.map((kind) => ({
      fixtureId: fixture.id,
      kind,
      foreground: 'rgb(0, 0, 0)',
      background: { r: 255, g: 0, b: 0, a: 255 },
      samplePoint: { x: 20, y: 30 + index * 260 },
      ratio: 5.252,
      threshold: 4.5,
      pass: true,
      source: {
        screenshot: 'contrast-' + fixture.id + '.png',
        screenshotSha256: 'A'.repeat(64),
        captureMode: 'fixture-viewport',
        viewport: { width: cell.viewport.width, height: cell.viewport.height },
        listScrollTop: options.listScrollTop ?? 0,
        listRect: { left: 0, top: 0, right: listWidth, bottom: 640, width: listWidth, height: 640 },
        textRect: box(24, 30 + index * 260, 8, 12),
        textPoint: { x: 25, y: 36 + index * 260 },
        samplePoint: { x: 20, y: 30 + index * 260 },
      },
    })),
    beforePseudo: { content: '""', rect: box(10, 24 + index * 260, 8, 8) },
    afterPseudo: { content: 'none', rect: null },
    forbiddenContentCount: options.forbiddenDescendantCount || 0,
    textCodePoints: harness.codePointCount(fixture.content),
    textLineCount: index === 2 && options.longSingleLine ? 1 : [1, 4, 22][index],
    withinListViewport: cell.point.kind === 'bottom'
      ? index === harness.FIXTURES.length - 1
      : cell.point.kind === 'fixture'
        ? fixture.id === cell.point.fixtureId
        : false,
    focusVisible: cell.point.kind === 'initial' && fixture.id === focusFixtureId && !options.noActionFocus,
    focusOutline: cell.point.kind === 'initial' && fixture.id === focusFixtureId && !options.noActionFocus
      ? { style: 'solid', width: '2px', color: 'rgb(0, 120, 215)' }
      : null,
  }))
  const markReadFocusItem = {
    tag: 'button', className: 'action-btn action-mark-read', accessibleName: '标为已读', fixtureId: focusFixtureId,
    focusVisible: true, outlineStyle: 'solid', outlineWidth: '2px', rect: box(308, 618, 92, 34),
  }
  const focusItem = {
    tag: 'button', className: 'action-btn action-copy', accessibleName: '复制消息', fixtureId: focusFixtureId,
    focusVisible: true, outlineStyle: 'solid', outlineWidth: '2px', rect: box(408, 618, 76, 34),
  }
  const deleteFocusItem = {
    tag: 'button', className: 'action-btn action-delete', accessibleName: '删除消息', fixtureId: focusFixtureId,
    focusVisible: true, outlineStyle: 'solid', outlineWidth: '2px', rect: box(492, 618, 76, 34),
  }
  return {
    fileBase: cell.theme + '-' + cell.viewport.width + '-' + cell.point.id,
    measurement: {
      route: { hash: '#/messages' },
      viewport: {
        innerWidth: cell.viewport.width,
        innerHeight: cell.viewport.height,
        devicePixelRatio: options.devicePixelRatio ?? 1,
      },
      theme: { dataTheme: cell.theme, dataThemePack: cell.theme },
      page: { visible: true },
      list: {
        visible: true,
        rect: box(0, 0, listWidth, 640),
        scrollTop: options.listScrollTop ?? (cell.point.kind === 'initial' ? 0 : 12),
        clientHeight: 640,
        scrollHeight: 1200,
        clientWidth: listWidth,
        scrollWidth: listWidth,
        atBottom: cell.point.kind === 'bottom',
      },
      document: { clientWidth: cell.viewport.width, scrollWidth: cell.viewport.width },
      rootFontSizePx: 16,
      items,
      scrollOwners: ['.message-list'],
      focusTrace: {
        tab: cell.point.id === 'initial'
          ? options.noActionFocus ? Array.from({ length: 12 }, () => ({ className: 'toolbar-button', focusVisible: false, outlineStyle: 'none' })) : [markReadFocusItem, focusItem, deleteFocusItem]
          : [],
        shiftTab: cell.point.id === 'initial' ? [markReadFocusItem] : [],
        returnToAction: cell.point.id === 'initial' && !options.noActionFocus ? deleteFocusItem : null,
      },
    },
  }
}

function makeR36BottomVisualEvidence() {
  const cell = visualCell(800)
  cell.point = { id: 'bottom', kind: 'bottom' }
  const evidence = makeVisualEvidence(cell, { listWidth: 600, listScrollTop: 1177.3334 })
  const byId = Object.fromEntries(evidence.measurement.items.map((item: any) => [item.id, item]))
  const shiftRect = (rect: any, delta: number) => {
    rect.y += delta
    rect.top += delta
    rect.bottom += delta
  }
  const placeItem = (item: any, domOrder: number, top: number, height: number) => {
    const delta = top - item.itemRect.top
    for (const rect of [
      item.itemRect, item.bubbleRect, item.statusRect, item.typeRect, item.timeRect,
      item.titleRect, item.textRect, item.actionsRect, ...item.buttonRects,
      item.beforePseudo.rect,
    ]) shiftRect(rect, delta)
    item.itemRect.height = height
    item.itemRect.bottom = item.itemRect.top + height
    item.bubbleRect.height = height
    item.bubbleRect.bottom = item.bubbleRect.top + height
    item.domOrder = domOrder
  }

  placeItem(byId[harness.FIXTURES[2].id], 0, -770.91, 1206.07)
  placeItem(byId[harness.FIXTURES[1].id], 1, 451.16, 240.06)
  placeItem(byId[harness.FIXTURES[0].id], 2, 707.22, 156.06)
  const longItem = byId[harness.FIXTURES[2].id]
  shiftRect(longItem.actionsRect, 618.4)
  longItem.buttonRects.forEach((rect: any) => shiftRect(rect, 618.4))

  const listRect = evidence.measurement.list.rect
  listRect.y = 374.28
  listRect.top = 374.28
  listRect.height = 489
  listRect.bottom = 863.28
  evidence.measurement.list.scrollTop = 1177.3334
  evidence.measurement.list.clientHeight = 489
  evidence.measurement.list.scrollHeight = 1666
  evidence.measurement.list.atBottom = true
  const fullyInside = (rect: any) =>
    rect.left >= listRect.left - 1 && rect.right <= listRect.right + 1 &&
    rect.top >= listRect.top - 1 && rect.bottom <= listRect.bottom + 1
  for (const item of evidence.measurement.items) {
    item.withinListViewport = fullyInside(item.itemRect) &&
      fullyInside(item.timeRect) && fullyInside(item.actionsRect)
  }
  return { cell, evidence }
}

function visualCell(width = 800): any {
  return {
    theme: 'a',
    viewport: { width, height: 900, deviceScaleFactor: 1, mobile: false },
    point: { id: 'initial', kind: 'initial' },
  }
}

function makeR37TallBubbleReachabilityEvidence() {
  const cell = visualCell(800)
  cell.point = { id: 'long', kind: 'fixture', fixtureId: harness.FIXTURES[2].id }
  const evidence = makeVisualEvidence(cell, { listWidth: 600, listScrollTop: 374.6667 })
  const measurement = evidence.measurement
  const listRect = {
    left: 20.6667, top: 390.4271, right: 777.3334, bottom: 879.3333,
    width: 756.6667, height: 488.9062,
  }
  Object.assign(measurement.list, {
    rect: listRect,
    scrollTop: 374.6667,
    clientHeight: 489,
    scrollHeight: 1666,
    clientWidth: listRect.width,
    scrollWidth: listRect.width,
    atBottom: false,
  })
  const item = measurement.items.find((candidate: any) => candidate.id === harness.FIXTURES[2].id)
  const shift = (rect: any, delta: number) => {
    rect.y += delta
    rect.top += delta
    rect.bottom += delta
  }
  const shiftX = (rect: any, delta: number) => {
    rect.x += delta
    rect.left += delta
    rect.right += delta
  }
  for (const measuredItem of measurement.items) {
    const delta = 40.6667 - measuredItem.itemRect.left
    for (const rect of [
      measuredItem.itemRect, measuredItem.bubbleRect, measuredItem.statusRect, measuredItem.typeRect,
      measuredItem.timeRect, measuredItem.titleRect, measuredItem.textRect, measuredItem.actionsRect,
      ...measuredItem.buttonRects, measuredItem.beforePseudo.rect,
    ]) shiftX(rect, delta)
  }
  const originalTop = item.itemRect.top
  const moveRow = 31.7604 - originalTop
  for (const rect of [
    item.itemRect, item.bubbleRect, item.statusRect, item.typeRect, item.timeRect,
    item.titleRect, item.textRect, item.actionsRect, ...item.buttonRects, item.beforePseudo.rect,
  ]) {
    shift(rect, moveRow)
  }
  item.itemRect.height = 1206.0625
  item.itemRect.bottom = item.itemRect.top + item.itemRect.height
  item.bubbleRect.height = item.itemRect.height
  item.bubbleRect.bottom = item.bubbleRect.top + item.bubbleRect.height
  item.timeRect.top = 50.5938
  item.timeRect.y = item.timeRect.top
  item.timeRect.bottom = item.timeRect.top + item.timeRect.height
  item.titleRect.top = 79.7604
  item.titleRect.y = item.titleRect.top
  item.titleRect.bottom = item.titleRect.top + item.titleRect.height
  item.textRect.top = 108.1563
  item.textRect.y = item.textRect.top
  item.textRect.height = 1071
  item.textRect.bottom = item.textRect.top + item.textRect.height
  const actionDelta = 1191.1563 - item.actionsRect.top
  for (const rect of [item.actionsRect, ...item.buttonRects]) shift(rect, actionDelta)
  item.textLineCount = 89
  item.withinListViewport = false
  for (const sample of item.contrastSamples) {
    sample.source.listRect = Object.assign({}, listRect)
    sample.source.listScrollTop = sample.kind === 'body' ? 374.6667 : 0
  }
  const actionButtonRects = [
    { left: 308.6667, top: 650, right: 400, bottom: 684, width: 91.3333, height: 34 },
    { left: 408, top: 650, right: 484, bottom: 684, width: 76, height: 34 },
    { left: 492, top: 650, right: 568, bottom: 684, width: 76, height: 34 },
  ].map((rect: any) => Object.assign({}, rect, { x: rect.left, y: rect.top }))
  item.tallReachability = {
    fixtureId: item.id,
    capturePointId: cell.point.id,
    rowHeight: item.itemRect.height,
    listHeight: measurement.list.clientHeight,
    actions: {
      fixtureId: item.id,
      visible: true,
      buttonVisible: [true, true, true],
      buttonHitTargets: [true, true, true],
      screenshot: 'a-800x900-long-reachability-r4-r5-long-003-actions.png',
      screenshotSha256: 'C'.repeat(64),
      viewport: { width: cell.viewport.width, height: cell.viewport.height },
      listScrollTop: 900,
      listRect: Object.assign({}, listRect),
      rowRect: { left: 40, top: -200, right: 584, bottom: 1006, width: 544, height: 1206 },
      actionsRect: { left: 57, top: 650, right: 568, bottom: 684, width: 511, height: 34 },
      buttonRects: actionButtonRects,
      buttonNames: ['标为已读', '复制消息', '删除消息'],
      buttonDisabled: [false, false, false],
    },
  }
  return { cell, evidence }
}

const CONTRAST_TARGET_KINDS = ['title', 'body', 'time', 'status-label']

function pngCrc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(name: string, data: Uint8Array) {
  const type = Buffer.from(name, 'ascii')
  const content = Buffer.from(data)
  const chunk = Buffer.alloc(content.length + 12)
  chunk.writeUInt32BE(content.length, 0)
  type.copy(chunk, 4)
  content.copy(chunk, 8)
  chunk.writeUInt32BE(pngCrc32(Buffer.concat([type, content])), content.length + 8)
  return chunk
}

function makeOnePixelPng(rgba: [number, number, number, number]) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const header = Buffer.alloc(13)
  header.writeUInt32BE(1, 0)
  header.writeUInt32BE(1, 4)
  header[8] = 8
  header[9] = 6
  const scanline = Buffer.from([0, ...rgba])
  return Buffer.concat([
    signature,
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(scanline)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function makeSolidPng(width: number, height: number, rgba: [number, number, number, number]) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const row = Buffer.alloc(1 + width * 4)
  for (let x = 0; x < width; x += 1) {
    for (let channel = 0; channel < 4; channel += 1) row[1 + x * 4 + channel] = rgba[channel]
  }
  const scanlines = Buffer.alloc(row.length * height)
  for (let y = 0; y < height; y += 1) row.copy(scanlines, y * row.length)
  return Buffer.concat([
    signature,
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(scanlines)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function makeContrastMeasurement(overrides: any = {}) {
  return {
    items: harness.FIXTURES.map((fixture: any) => ({
      id: fixture.id,
      contrastTargets: CONTRAST_TARGET_KINDS
        .filter((kind) => !(overrides.missingKinds || []).includes(fixture.id + ':' + kind))
        .map((kind) => ({
          fixtureId: fixture.id,
          kind,
          foreground: 'rgb(0, 0, 0)',
          samplePoint: { x: 0, y: 0 },
          textRect: { left: 0, top: 0, right: 1, bottom: 1, width: 1, height: 1 },
          textPoint: { x: 0, y: 0 },
          visible: true,
          ...(overrides.targets || {})[fixture.id + ':' + kind],
        })),
    })),
  }
}

function makeContrastSource(screenshot = 'contrast-fixture.png') {
  return {
    screenshot,
    screenshotSha256: 'A'.repeat(64),
    captureMode: 'contrast-fixture',
    viewport: { width: 1, height: 1 },
    listScrollTop: 0,
    listRect: { left: 0, top: 0, right: 1, bottom: 1, width: 1, height: 1 },
  }
}

function rootReadinessState(overrides: any = {}) {
  return {
    readyState: 'complete',
    href: harness.EXPECTED_APP_ROOT_URL,
    origin: harness.EXPECTED_ORIGIN,
    pathname: '/',
    search: '',
    hash: '#/',
    bootOverlayPresent: false,
    mainSurfacePresent: true,
    mainSurfaceVisible: true,
    ...overrides,
  }
}

function makePreProofPageContext(href: string, readyState = 'complete') {
  let currentHref = href
  const routeNavigations: string[] = []
  const location: any = {}
  for (const field of ['href', 'origin', 'pathname', 'search'] as const) {
    Object.defineProperty(location, field, {
      enumerable: true,
      get: () => field === 'href' ? currentHref : new URL(currentHref)[field],
    })
  }
  Object.defineProperty(location, 'hash', {
    enumerable: true,
    get: () => new URL(currentHref).hash,
    set: (value: string) => {
      const next = new URL(currentHref)
      next.hash = value
      currentHref = next.href
    },
  })
  const history = {
    state: { route: 'owned-app-state' },
    replaceState: vi.fn((_state: any, _title: string, nextUrl: string) => {
      currentHref = new URL(nextUrl, currentHref).href
    }),
  }
  class FakePopStateEvent {
    type: string
    state: unknown
    constructor(type: string, init: { state?: unknown }) {
      this.type = type
      this.state = init.state
    }
  }
  const window = {
    history,
    PopStateEvent: FakePopStateEvent,
    dispatchEvent: vi.fn((event: FakePopStateEvent) => {
      if (event.type === 'popstate') routeNavigations.push(location.hash)
      return true
    }),
  }
  return { document: { readyState }, location, history, window, routeNavigations }
}

function makeBrowserReadinessContext(options: {
  href: string
  readyState?: string
  bootOverlayPresent: boolean
  mainSurfacePresent: boolean
  mainSurfaceVisible: boolean
}) {
  const mainSurface = options.mainSurfacePresent
    ? {
        hidden: !options.mainSurfaceVisible,
        getBoundingClientRect: () => ({
          width: options.mainSurfaceVisible ? 1280 : 0,
          height: options.mainSurfaceVisible ? 800 : 0,
        }),
        getClientRects: () => options.mainSurfaceVisible ? [{}] : [],
      }
    : null
  const bootOverlay = options.bootOverlayPresent ? {} : null
  return {
    document: {
      readyState: options.readyState ?? 'complete',
      querySelector: (selector: string) => selector === '.grm-desktop-boot-overlay'
        ? bootOverlay
        : selector === '.grm-desktop-frame__main-surface'
          ? mainSurface
          : null,
    },
    location: new URL(options.href),
    getComputedStyle: (element: any) => ({
      display: element === mainSurface && !options.mainSurfaceVisible ? 'none' : 'flex',
      visibility: 'visible',
      opacity: '1',
    }),
  }
}

function timeoutAfterReadinessPolls(pollCount: number) {
  return vi.fn(async (predicate: () => Promise<unknown>, options: any) => {
    let lastError: any = null
    for (let attempt = 0; attempt < pollCount; attempt += 1) {
      try {
        const result = await predicate()
        if (result) return result
      } catch (error) {
        lastError = error
      }
    }
    const timeoutError: any = new Error(options.message)
    if (lastError) timeoutError.cause = lastError
    throw timeoutError
  })
}

function timeoutAfterOneReadinessPoll() {
  return timeoutAfterReadinessPolls(1)
}

function fakePathFs(
  sessionState: 'absent' | 'present' | 'session-link' | 'workspace-link',
  candidateRoot = harness.EXAMPLE_SESSION_ROOT,
) {
  const winPath = path.win32
  const sessionRoot = winPath.resolve(candidateRoot).toLowerCase()
  const workspaceRoot = winPath.resolve(harness.WORKSPACES_ROOT).toLowerCase()
  return {
    lstatSync(value: string) {
      const normalized = winPath.resolve(value).toLowerCase()
      if (normalized === sessionRoot && sessionState === 'absent') {
        const missing: any = new Error('missing')
        missing.code = 'ENOENT'
        throw missing
      }
      const link = (normalized === sessionRoot && sessionState === 'session-link') ||
        (normalized === workspaceRoot && sessionState === 'workspace-link')
      if (normalized === sessionRoot && sessionState === 'present') {
        return { isSymbolicLink: () => false, isDirectory: () => true, isFile: () => false }
      }
      return { isSymbolicLink: () => link, isDirectory: () => true, isFile: () => false }
    },
  }
}

function ownedProcessSnapshot() {
  const appRoot = harness.OWNED_APP_ROOT
  const nodeExe = 'C:\\Program Files\\nodejs\\node.exe'
  const tempData = path.win32.join(harness.EXAMPLE_SESSION_ROOT, 'data-root')
  const profile = path.win32.join(harness.EXAMPLE_SESSION_ROOT, 'chromium-user-data')
  const launcher = path.win32.join(appRoot, 'scripts', 'electron-dev.cjs')
  const vite = path.win32.join(appRoot, 'node_modules', 'vite', 'bin', 'vite.js')
  const electron = path.win32.join(appRoot, 'node_modules', 'electron', 'dist', 'electron.exe')
  return {
    owner: {
      launcherPid: 100,
      nodeExecutable: nodeExe,
      launcherPath: launcher,
      tempDataRoot: tempData,
      appRoot,
      chromiumProfile: profile,
    },
    processes: [
      {
        ProcessId: 100,
        ParentProcessId: 1,
        Name: 'node.exe',
        ExecutablePath: nodeExe,
        CommandLine: '"' + nodeExe + '" "' + launcher + '" --temp-data "' + tempData + '" --port 5173',
      },
      {
        ProcessId: 101,
        ParentProcessId: 100,
        Name: 'node.exe',
        ExecutablePath: nodeExe,
        CommandLine: '"' + nodeExe + '" "' + vite + '"',
      },
      {
        ProcessId: 102,
        ParentProcessId: 100,
        Name: 'electron.exe',
        ExecutablePath: electron,
        CommandLine: '"' + electron + '" "' + appRoot + '" --user-data-dir=' + profile + ' --remote-debugging-port=49267',
        CreationDate: '2026-09-21T05:15:40.000Z',
      },
      {
        ProcessId: 103,
        ParentProcessId: 102,
        Name: 'electron.exe',
        ExecutablePath: electron,
        CommandLine: '"' + electron + '" --type=renderer',
        CreationDate: '2026-09-21T05:15:41.000Z',
      },
    ],
  }
}

function r14OwnedProcessSnapshot() {
  const appRoot = harness.OWNED_APP_ROOT
  const sessionRoot = harness.EXAMPLE_SESSION_ROOT
  const nodeExe = 'C:\\Program Files\\nodejs\\node.exe'
  const launcher = path.win32.join(appRoot, 'scripts', 'electron-dev.cjs')
  const vite = path.win32.join(appRoot, 'node_modules', 'vite', 'bin', 'vite.js')
  const esbuild = path.win32.join(appRoot, 'node_modules', '@esbuild', 'win32-x64', 'esbuild.exe')
  const electron = path.win32.join(appRoot, 'node_modules', 'electron', 'dist', 'electron.exe')
  const tempData = path.win32.join(sessionRoot, 'data-root')
  const profile = path.win32.join(sessionRoot, 'chromium-user-data')
  const consoleHost = path.win32.join(String(process.env.SystemRoot || 'C:\\Windows'), 'System32', 'conhost.exe')
  const owner = {
    launcherPid: 46516,
    nodeExecutable: nodeExe,
    launcherPath: launcher,
    tempDataRoot: tempData,
    appRoot,
    chromiumProfile: profile,
  }
  const row = (ProcessId: number, ParentProcessId: number, Name: string, ExecutablePath: string, CommandLine: string) => ({
    ProcessId,
    ParentProcessId,
    Name,
    ExecutablePath,
    CommandLine,
    CreationDate: '2026-09-20T23:32:50.811Z',
  })
  const launcherProcess = row(
    46516,
    13264,
    'node.exe',
    nodeExe,
    '"' + nodeExe + '" "' + launcher + '" --temp-data "' + tempData + '" --port 5173 --user-data-dir=' + profile,
  )
  const consoleHostProcess = row(73080, 46516, 'conhost.exe', consoleHost, consoleHost + ' 0x4')
  const viteProcess = row(28748, 46516, 'node.exe', nodeExe, '"' + nodeExe + '" "' + vite + '"')
  const esbuildProcess = row(39828, 28748, 'esbuild.exe', esbuild, '"' + esbuild + '" --service=0.21.5 --ping')
  const electronMainCommandLine = '"' + electron + '" "' + appRoot + '" --user-data-dir=' + profile + ' --remote-debugging-port=49267'
  const electronMain = row(25168, 46516, 'electron.exe', electron, electronMainCommandLine)
  const electronChildren = [
    row(61640, 25168, 'electron.exe', electron, '"' + electron + '" --type=gpu-process'),
    row(68496, 25168, 'electron.exe', electron, '"' + electron + '" --type=utility'),
    row(40108, 25168, 'electron.exe', electron, electronMainCommandLine + ' --type=renderer'),
    row(72084, 25168, 'electron.exe', electron, electronMainCommandLine + ' --type=renderer'),
  ]
  const baseProcesses = [launcherProcess, consoleHostProcess, viteProcess, esbuildProcess]
  return {
    owner,
    sessionRoot,
    profile,
    launcherProcess,
    consoleHostProcess,
    viteProcess,
    esbuildProcess,
    electronMain,
    electronChildren,
    baseProcesses,
    processes: baseProcesses.concat([electronMain], electronChildren),
  }
}

describe('Message Center R4 R21 source-anchored visual harness', () => {
  it('records the absent preimage and validates activation without filesystem access', async () => {
    expect(harness.PREIMAGE_ABSENT_PATHS).toEqual([
      'green-resources-manager/scripts/round23-message-center-r4-visual.cjs',
      'green-resources-manager/src/tests/round23-message-center-r4-visual-harness.spec.ts',
    ])
    const activation = await harness.dispatchInvocation([
      harness.RUN_FLAG,
      harness.SESSION_ROOT_FLAG,
      harness.EXAMPLE_SESSION_ROOT,
    ])
    expect(activation.status).toBe('activation-validated')
    expect(activation.sessionRoot).toBe(harness.EXAMPLE_SESSION_ROOT)
  })

  it('keeps the no-flag path disabled and performs no launch, write, CDP, storage or cleanup operation', async () => {
    const sideEffects = {
      launch: vi.fn(),
      write: vi.fn(),
      cdp: vi.fn(),
      localStorage: vi.fn(),
      cleanup: vi.fn(),
    }
    const result = await harness.dispatchInvocation([], {
      run: sideEffects.launch,
      write: sideEffects.write,
      cdp: sideEffects.cdp,
      localStorage: sideEffects.localStorage,
      cleanup: sideEffects.cleanup,
    })
    expect(result).toMatchObject({ status: 'disabled', enabledByDefault: false, sideEffects: [] })
    for (const operation of Object.values(sideEffects)) expect(operation).not.toHaveBeenCalled()
  })

  it('returns a stable, side-effect-free compile plan and fingerprints all nine cells', () => {
    const first = harness.parseInvocation([harness.COMPILE_ONLY_FLAG])
    const second = harness.parseInvocation([harness.COMPILE_ONLY_FLAG])
    expect(first.status).toBe('compile-only')
    expect(first.plan.fingerprint).toMatch(/^[A-F0-9]{64}$/)
    expect(first.plan.fingerprint).toBe(second.plan.fingerprint)
    expect(first.plan.enabledByDefault).toBe(false)
    expect(first.plan.status).toBe('SOURCE_PLAN_READY_FOR_LATER_LIVE_RUN')
    expect(first.plan.liveUiStatus).toBe('LIVE UI NOT VERIFIED')
    expect(first.plan.humanVisualReview).toBe('PENDING')
    expect(first.plan.currentBatchRuntime).toContain('LIVE UI NOT VERIFIED')
    expect(first.plan.sessionLayout.root).toBe(harness.EXAMPLE_SESSION_ROOT)
    expect(first.plan.matrix).toHaveLength(9)
    expect(first.plan.matrix.map((cell: any) => cell.theme + ':' + cell.viewport.width)).toEqual([
      'a:800', 'a:1100', 'a:1440', 'b:800', 'b:1100', 'b:1440', 'd:800', 'd:1100', 'd:1440',
    ])
    expect(first.plan.fixtureCoverage.keyboardFocusTargets).toEqual([
      harness.SELECTORS.markRead,
      harness.SELECTORS.copy,
      harness.SELECTORS.delete,
    ])
    expect(first.plan.scalePolicy).toMatchObject({
      minimumDevicePixelRatio: 1,
      requestedDeviceScaleFactor: 1,
      evidenceField: 'viewport.devicePixelRatio',
    })
    expect(first.plan.sourceInventory).toMatchObject({
      pageFile: 'src/pages/MessageCenterView.vue',
      focusedLayoutSpec: 'src/tests/message-center-bubble-layout.spec.ts',
      contract: 'R20_SINGLE_SIDED_CONTENT_WIDTH_BUBBLE',
      staticOnly: true,
      requiredMarkReadVisibility: 'unread-only',
    })
    expect(first.plan.liveInteractionPlan.fixtureIds).toEqual(harness.FIXTURES.map((item: any) => item.id))
    expect(first.plan.liveInteractionPlan.actions.map((item: any) => item.id)).toEqual([
      'copy-fixed-fixture',
      'delete-cancel-fixed-fixture',
      'delete-confirm-fixed-fixture',
      'mark-read-fixed-fixture',
    ])
    expect(first.plan.liveInteractionPlan.status).toBe('PLANNED_NOT_RUN')
    expect(first.plan.liveInteractionPlan.actions.every((item: any) => item.scope === 'fixed-fixture-only')).toBe(true)
    expect(first.plan.liveInteractionPlan.actions[0].expectedClipboard).toContain('formatTime(timestamp)')
    expect(first.plan.liveInteractionPlan.actions[1].expectedRemainingFixtureIds).toEqual(harness.FIXTURES.map((item: any) => item.id))
    expect(first.plan.liveInteractionPlan.actions[2].expectedRemainingFixtureIds).toEqual([
      harness.FIXTURES[0].id,
      harness.FIXTURES[1].id,
    ])
    expect(first.plan.liveInteractionPlan.actions[3]).toMatchObject({
      action: 'mark-read',
      fixtureId: harness.FIXTURES[0].id,
      status: 'PLANNED_NOT_RUN',
      expectedRead: true,
      expectedRemainingFixtureIds: harness.FIXTURES.map((item: any) => item.id),
    })
    expect(first.plan.liveInteractionPlan.markRead).toMatchObject({
      status: 'PLANNED_NOT_RUN',
      sourceAvailability: 'PRESENT_FOR_UNREAD_ONLY',
      fixtureId: harness.FIXTURES[0].id,
      onMissing: 'FAIL_CLOSED',
      targetSizeContract: {
        minWidthPx: 76,
        minHeightPx: 34,
        minVisibleWidthRatio: 0.8,
        minVisibleHeightRatio: 0.8,
      },
    })
  })

  it('qualifies the current production page with a private source handle while retaining historical anchor inventory', async () => {
    const current = await runCurrentProductionPageProof(['/src/main.ts'])
    expect(harness.assertMessageCenterSourceInventory(readMessageCenterSource())).toMatchObject({ valid: true, staticOnly: true })
    expect(Object.isFrozen(current.handle)).toBe(true)
    expect(Object.keys(current.handle)).toEqual([])
    expect(harness.assertCurrentOwnedPageProof(current.info, current.handle)).toMatchObject({ verified: true, currentSourceVerified: true })
    expect(() => harness.assertCurrentOwnedPageProof(current.info, harness.createCurrentMessageSourceProof())).toThrow(/different source handle/u)
    expect(harness.SOURCE_ANCHORS).toContainEqual({
      file: 'src/pages/MessageCenterView.vue',
      sha256: '9D3DF5168BCE2356AB0BDAE0002D8F51BD938DF1C3EA627A119064CD334176CD',
    })
    expect(harness.SOURCE_ANCHORS).toContainEqual({
      file: 'src/tests/message-center-bubble-layout.spec.ts',
      sha256: 'C377FA561E84C444F6452BBB68E3FBD98E0A7A9652C52EEEA5A7C894ACC59BEF',
    })
    expect(harness.SOURCE_ANCHORS).toHaveLength(13)
  })

  it('accepts the source inventory for a static unread-only mark-read control, not visual proof', () => {
    const inventory = harness.assertMessageCenterSourceInventory(readMessageCenterSource())
    expect(inventory).toMatchObject({
      valid: true,
      staticOnly: true,
      markReadControlPresent: true,
      markReadVisibleOnlyWhenUnread: true,
      selectors: {
        list: '.message-list',
        item: '.message-list > .message-item',
        bubble: '.message-item',
        actions: '.message-actions',
        markRead: '.action-mark-read',
      },
    })
    expect(inventory.checks).toContain('unread-only mark-read control')
    expect(inventory.checks).toContain('measured live geometry remains required')
  })

  it('rejects a missing mark-read action or one without the unread guard', () => {
    const source = readMessageCenterSource()
    const replaceUniqueLiteral = (before: string, after: string) => {
      const start = source.indexOf(before)
      expect(start).toBeGreaterThanOrEqual(0)
      expect(source.indexOf(before, start + before.length)).toBe(-1)
      const changed = source.slice(0, start) + after + source.slice(start + before.length)
      expect(changed).not.toBe(source)
      expect(changed.slice(0, start)).toBe(source.slice(0, start))
      expect(changed.slice(start + after.length)).toBe(source.slice(start + before.length))
      return changed
    }
    const missingAction = replaceUniqueLiteral(
      'class="action-btn action-mark-read"',
      'class="action-btn action-mark-read-removed"',
    )

    const markReadButtons = Array.from(source.matchAll(
      /<button\b(?=[^>]*\bclass="action-btn action-mark-read")[^>]*>/gu,
    ))
    expect(markReadButtons).toHaveLength(1)
    const markReadButton = markReadButtons[0]
    if (!markReadButton || markReadButton.index === undefined) throw new Error('expected unique mark-read button index')
    const guardedAttributes = Array.from(markReadButton[0].matchAll(/\bv-if="!message\.read"/gu))
    expect(guardedAttributes).toHaveLength(1)
    const unguardedButton = markReadButton[0].replace(/\s+v-if="!message\.read"/u, '')
    expect(unguardedButton).not.toBe(markReadButton[0])
    expect(unguardedButton).toContain('class="action-btn action-mark-read"')
    expect(unguardedButton).not.toContain('v-if="!message.read"')
    const buttonStart = markReadButton.index
    const buttonEnd = buttonStart + markReadButton[0].length
    const unguardedAction = source.slice(0, buttonStart) + unguardedButton + source.slice(buttonEnd)
    expect(unguardedAction).not.toBe(source)
    expect(unguardedAction.slice(0, buttonStart)).toBe(source.slice(0, buttonStart))
    expect(unguardedAction.slice(buttonStart + unguardedButton.length)).toBe(source.slice(buttonEnd))

    expect(() => harness.assertMessageCenterSourceInventory(missingAction)).toThrow(/mark-read action/u)
    expect(() => harness.assertMessageCenterSourceInventory(unguardedAction)).toThrow(/only for unread/u)
  })

  it('rejects a full-width or over-34rem bubble in the static source inventory', () => {
    const source = readMessageCenterSource()
    const fullWidth = source.replace(/(\.message-item \{[\s\S]*?\bwidth:\s*)fit-content;/u, (_match: string, prefix: string) => prefix + '100%')
    const tooWide = source.replace('min(100%, 34rem)', 'min(100%, 40rem)')
    expect(() => harness.assertMessageCenterSourceInventory(fullWidth)).toThrow(/width must be fit-content/u)
    expect(() => harness.assertMessageCenterSourceInventory(tooWide)).toThrow(/maximum must not exceed 34rem/u)
  })

  it('rejects source layouts that omit long wrapping, focus-visible or contain a chat composer', () => {
    const source = readMessageCenterSource()
    const bodyDoesNotWrap = source.replace(/(\.message-text \{[\s\S]*?\boverflow-wrap:\s*)anywhere;/u, (_match: string, prefix: string) => prefix + 'normal;')
    const composerInList = source.replace('<div class="message-actions">', '<textarea></textarea><div class="message-actions">')
    const itemHasShadow = source.replace(/(\.message-item \{\n)/u, '$1  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2);\n')
    expect(() => harness.assertMessageCenterSourceInventory(bodyDoesNotWrap)).toThrow(/title and body must wrap anywhere/u)
    expect(() => harness.assertMessageCenterSourceInventory(composerInList)).toThrow(/chat composer or avatar/u)
    expect(() => harness.assertMessageCenterSourceInventory(itemHasShadow)).toThrow(/message bubble may not use a box shadow/u)
  })

  it('accepts valid direct-child names and rejects invalid session roots', () => {
    const options = {
      pathApi: path.win32,
      projectRoot: harness.PROJECT_ROOT,
      workspaceRoot: harness.WORKSPACES_ROOT,
    }
    const validRoots = [
      path.win32.join(harness.WORKSPACES_ROOT, 'message-center-runtime-20260921-r10'),
      path.win32.join(harness.WORKSPACES_ROOT, 'message-center-runtime-20240229-r1'),
    ]
    for (const sessionRoot of validRoots) {
      expect(harness.validateSessionRootRequest(sessionRoot, options)).toBe(sessionRoot)
    }

    const invalidRoots = [
      harness.WORKSPACES_ROOT,
      path.win32.join(validRoots[0], 'nested'),
      path.win32.join(harness.WORKSPACES_ROOT, '..', 'outside-project', '.grm-workspaces', 'message-center-runtime-20260921-r10'),
      'C:\\outside\\session',
      'message-center-runtime-20260921-r10',
      path.win32.join(harness.WORKSPACES_ROOT, 'message-center-runtime-extra-20260921-r10'),
      path.win32.join(harness.WORKSPACES_ROOT, 'message-center-runtime-20260921-r10-backup'),
      path.win32.join(harness.WORKSPACES_ROOT, 'message-center-runtime-20260921-r10\n'),
      path.win32.join(harness.WORKSPACES_ROOT, 'message-center-runtime-20260229-r1'),
      path.win32.join(harness.WORKSPACES_ROOT, 'message-center-runtime-20260921-r0'),
      path.win32.join(harness.WORKSPACES_ROOT, 'message-center-runtime-20260921-r'),
    ]
    for (const sessionRoot of invalidRoots) {
      expect(() => harness.validateSessionRootRequest(sessionRoot, options)).toThrow()
    }

    const outsideWorkspace = path.win32.join(harness.PROJECT_ROOT, '..', 'outside-project', '.grm-workspaces')
    const outsideWorkspaceCandidate = path.win32.join(outsideWorkspace, 'message-center-runtime-20260921-r10')
    expect(() => harness.validateSessionRootRequest(outsideWorkspaceCandidate, {
      ...options,
      workspaceRoot: outsideWorkspace,
    })).toThrow(/outside the project root/u)
  })

  it('accepts the requested R10 fresh direct-child path in the pure invocation parser', () => {
    const r10SessionRoot = path.win32.join(harness.WORKSPACES_ROOT, 'message-center-runtime-20260921-r10')
    const parsed = harness.parseInvocation([
      harness.RUN_FLAG,
      harness.SESSION_ROOT_FLAG,
      r10SessionRoot,
    ], {
      pathApi: path.win32,
      projectRoot: harness.PROJECT_ROOT,
      workspaceRoot: harness.WORKSPACES_ROOT,
    })

    expect(parsed).toMatchObject({ status: 'run', sessionRoot: r10SessionRoot })
  })

  it('rejects links, reparse points and a reused session root before creating it', () => {
    expect(() => harness.assertSafePathStat({ isSymbolicLink: () => true }, 'link')).toThrow(/link or reparse/u)
    expect(() => harness.assertSafePathStat({ isSymbolicLink: () => false, attributes: 0x400 }, 'junction')).toThrow(/link or reparse/u)

    const r10SessionRoot = path.win32.join(harness.WORKSPACES_ROOT, 'message-center-runtime-20260921-r10')
    const common = {
      pathApi: path.win32,
      projectRoot: harness.PROJECT_ROOT,
      workspaceRoot: harness.WORKSPACES_ROOT,
    }
    expect(harness.assertFreshSessionLocation(r10SessionRoot, {
      ...common,
      fsApi: fakePathFs('absent', r10SessionRoot),
    }).exists).toBe(false)
    expect(() => harness.assertFreshSessionLocation(r10SessionRoot, {
      ...common,
      fsApi: fakePathFs('session-link', r10SessionRoot),
    })).toThrow(/link or reparse/u)
    expect(() => harness.assertFreshSessionLocation(r10SessionRoot, {
      ...common,
      fsApi: fakePathFs('workspace-link', r10SessionRoot),
    })).toThrow(/link or reparse/u)
    expect(() => harness.assertFreshSessionLocation(r10SessionRoot, {
      ...common,
      fsApi: fakePathFs('present', r10SessionRoot),
    })).toThrow(/already exists/u)
  })

  it('stops at an occupied port and rejects smoke or software-rendering overrides', async () => {
    const checked: number[] = []
    await expect(harness.assertPortsAvailable([5173, 49267], async (port: number) => {
      checked.push(port)
      return port !== 49267
    })).rejects.toThrow(/49267/u)
    expect(checked).toEqual([5173, 49267])
    expect(() => harness.guardRuntimeFlags([harness.RUN_FLAG], { GRM_SMOKE_TEST: '1' })).toThrow(/smoke/u)
    expect(() => harness.guardRuntimeFlags(['--disable-gpu'], {})).toThrow(/GPU/u)
    expect(() => harness.guardRuntimeFlags([harness.RUN_FLAG], { LIBGL_ALWAYS_SOFTWARE: '1' })).toThrow(/GPU/u)
  })

  it('connects only one page target at the expected URL and loopback CDP endpoint', () => {
    const target = {
      type: 'page',
      url: harness.EXPECTED_PAGE_URL,
      webSocketDebuggerUrl: 'ws://localhost:49267/devtools/page/owned',
    }
    expect(harness.selectUniquePageTarget([target]).loopbackWebSocketUrl).toBe('ws://127.0.0.1:49267/devtools/page/owned')
    expect(harness.selectUniquePageTarget([{ ...target, url: harness.EXPECTED_APP_ROOT_URL }]).url).toBe(harness.EXPECTED_APP_ROOT_URL)
    expect(harness.selectUniquePageTarget([{ ...target, url: harness.EXPECTED_PAGE_URL + '#/games' }]).url).toBe(harness.EXPECTED_PAGE_URL + '#/games')
    expect(() => harness.selectUniquePageTarget([target, { ...target }])).toThrow(/exactly one/u)
    expect(() => harness.selectUniquePageTarget([{ ...target, url: 'http://localhost:5173/other' }])).toThrow(/expected application root/u)
    expect(() => harness.selectUniquePageTarget([{ ...target, url: harness.EXPECTED_PAGE_URL + '?private=1' }])).toThrow(/expected application root/u)
    expect(() => harness.selectUniquePageTarget([{ ...target, url: 'http://alice:password@localhost:5173/' }])).toThrow(/expected application root/u)
    expect(() => harness.selectUniquePageTarget([{ ...target, url: harness.EXPECTED_PAGE_URL + '#/unapproved' }])).toThrow(/expected application root/u)
    expect(() => harness.selectUniquePageTarget([{ ...target, webSocketDebuggerUrl: 'ws://example.com:49267/devtools/page/x' }])).toThrow(/loopback/u)
    expect(() => harness.selectUniquePageTarget([{ ...target, webSocketDebuggerUrl: 'ws://127.0.0.1:49266/devtools/page/x' }])).toThrow(/loopback/u)
  })

  it('normalizes an approved startup route to canonical #/ before exact-root proof and fixture preparation', async () => {
    const timeline: string[] = []
    let observation = rootReadinessState({
      href: harness.EXPECTED_PAGE_URL + '#/games',
      hash: '#/games',
    })
    const evaluate = vi.fn(async () => {
      timeline.push('observe:' + observation.hash)
      return { ...observation }
    })
    const normalizeToRoot = vi.fn(async ({ observation: before, timeoutMs }: any) => {
      timeline.push('normalize:' + before.hash)
      expect(timeoutMs).toBeGreaterThan(0)
      observation = rootReadinessState()
      return { normalized: true, href: harness.EXPECTED_APP_ROOT_URL }
    })
    const wait = vi.fn(async (predicate: () => Promise<unknown>, options: any) => {
      expect(options.timeoutMs).toBe(15000)
      expect(options.intervalMs).toBe(250)
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const result = await predicate()
        if (result) return result
      }
      throw new Error(options.message)
    })
    const readTargets = vi.fn().mockResolvedValue([
      { type: 'page', url: harness.EXPECTED_PAGE_URL },
    ])

    let readiness: any = null
    let readinessError: any = null
    try {
      readiness = await harness.waitForOwnedPageReadiness({ evaluate, normalizeToRoot, readTargets, wait })
    } catch (error) {
      readinessError = error
    }

    if (readiness) {
      timeline.push('ready-root')
      const current = await runCurrentProductionPageProof(['/src/main.ts'], readiness.href)
      const proof = harness.assertCurrentOwnedPageProof(current.info, current.handle)
      timeline.push('proof')
      const expression = harness.currentFixtureInjectionExpression(proof, current.handle)
      expect(expression.match(/localStorage\.setItem\(/gu)).toHaveLength(1)
      timeline.push('fixture')
    }

    expect(timeline).toEqual([
      'observe:#/games',
      'normalize:#/games',
      'observe:#/',
      'observe:#/',
      'ready-root',
      'proof',
      'fixture',
    ])
    expect(readinessError).toBeNull()
    expect(readiness.href).toBe(harness.EXPECTED_APP_ROOT_URL)
    expect(normalizeToRoot).toHaveBeenCalledTimes(1)
    expect(evaluate).toHaveBeenCalledTimes(3)
  })

  it('does not report application readiness while the boot overlay or hidden/missing main surface remains', async () => {
    const cases = [
      { bootOverlayPresent: true, mainSurfacePresent: true, mainSurfaceVisible: false, appReadiness: 'boot_overlay_present' },
      { bootOverlayPresent: false, mainSurfacePresent: false, mainSurfaceVisible: false, appReadiness: 'main_surface_missing' },
      { bootOverlayPresent: false, mainSurfacePresent: true, mainSurfaceVisible: false, appReadiness: 'main_surface_hidden' },
    ]

    for (const appState of cases) {
      const evaluate = vi.fn((expression: string) => runInNewContext(expression, makeBrowserReadinessContext({
        href: harness.EXPECTED_PAGE_URL,
        ...appState,
      })))
      const outcome = await harness.waitForOwnedPageReadiness({
        evaluate,
        readTargets: vi.fn().mockResolvedValue([]),
        wait: timeoutAfterReadinessPolls(1),
      }).then((value: any) => ({ value }), (error: any) => ({ error }))

      expect(outcome).toMatchObject({ error: expect.any(Error) })
      expect((outcome as any).error.message).toBe('owned app root URL did not become ready')
      expect((outcome as any).error.pageReadinessDiagnostic.observation.appReadiness).toBe(appState.appReadiness)
    }
  })

  it('keeps #/ canonical through production normalization, page proof, and pre-fixture injection', async () => {
    const canonicalAppRootUrl = harness.EXPECTED_PAGE_URL + '#/'
    const normalizationContext = makePreProofPageContext(canonicalAppRootUrl)
    const normalization = await runInNewContext(
      harness.preProofRootNormalizationExpression(),
      { ...normalizationContext, URL },
    )
    const emptyDocumentRootProof = await runCurrentProductionPageProof(['/src/main.ts'], harness.EXPECTED_PAGE_URL)
    const emptyDocumentRootProofError = captureCurrentPageProofError(emptyDocumentRootProof)
    let reboundInjection: any = null
    if (emptyDocumentRootProofError === null) {
      const proof = harness.assertCurrentOwnedPageProof(emptyDocumentRootProof.info, emptyDocumentRootProof.handle)
      normalizationContext.location.hash = '/'
      const localStorage = { getItem: vi.fn(() => null), setItem: vi.fn() }
      reboundInjection = await runInNewContext(harness.currentFixtureInjectionExpression(proof, emptyDocumentRootProof.handle), {
        location: normalizationContext.location,
        localStorage,
        URL,
      })
    }

    const canonicalProofResult = await runCurrentProductionPageProof(['/src/main.ts'], canonicalAppRootUrl)
    const canonicalProofError = captureCurrentPageProofError(canonicalProofResult)
    let canonicalInjectionAccepted = false
    if (canonicalProofError === null) {
      const proof = harness.assertCurrentOwnedPageProof(canonicalProofResult.info, canonicalProofResult.handle)
      const fixtureContext = makePreProofPageContext(canonicalAppRootUrl)
      const localStorage = { getItem: vi.fn(() => null), setItem: vi.fn() }
      const injection = await runInNewContext(harness.currentFixtureInjectionExpression(proof, canonicalProofResult.handle), {
        location: fixtureContext.location,
        localStorage,
        URL,
      })
      canonicalInjectionAccepted = injection.accepted === true
    }

    expect({
      normalizedHref: normalization.href,
      historyRewriteCount: normalizationContext.history.replaceState.mock.calls.length,
      routerHash: normalizationContext.location.hash,
      emptyDocumentRootProofAccepted: emptyDocumentRootProofError === null,
      reboundInjectionAccepted: reboundInjection ? reboundInjection.accepted : null,
      canonicalProofAccepted: canonicalProofError === null,
      canonicalInjectionAccepted,
    }).toEqual({
      normalizedHref: canonicalAppRootUrl,
      historyRewriteCount: 0,
      routerHash: '#/',
      emptyDocumentRootProofAccepted: false,
      reboundInjectionAccepted: null,
      canonicalProofAccepted: true,
      canonicalInjectionAccepted: true,
    })
  })

  it('rejects fixture injection on every noncanonical page identity, including approved internal hashes', async () => {
    const current = await runCurrentProductionPageProof(['/src/main.ts'], harness.EXPECTED_APP_ROOT_URL)
    const proof = harness.assertCurrentOwnedPageProof(current.info, current.handle)
    const expression = harness.currentFixtureInjectionExpression(proof, current.handle)
    const rejectedHrefs = [
      'https://unapproved.example/#/',
      harness.EXPECTED_ORIGIN + '/?private=query',
      'http://alice:password@localhost:5173/#/',
      harness.EXPECTED_ORIGIN + '/not-root#/',
      harness.EXPECTED_PAGE_URL + '#/messages',
    ]
    const diagnostics: any[] = []

    for (const href of rejectedHrefs) {
      const pageContext = makePreProofPageContext(href)
      const localStorage = { getItem: vi.fn(() => null), setItem: vi.fn() }
      const injection = await runInNewContext(expression, {
        location: pageContext.location,
        localStorage,
        URL,
      })
      expect(injection).toMatchObject({ accepted: false })
      expect(localStorage.getItem).not.toHaveBeenCalled()
      expect(localStorage.setItem).not.toHaveBeenCalled()
      diagnostics.push(harness.createPageUrlDiagnostic({
        pageUrlDiagnostic: proof.pageUrlDiagnostic,
        pageLocationAtInjection: new URL(href),
      }))
    }

    expect(JSON.stringify(diagnostics)).not.toMatch(/unapproved\.example|private=query|alice|password|not-root|#\/messages/iu)
    expect(diagnostics[4].beforeFixtureInjection).toMatchObject({
      matchesExpectedRoot: false,
      origin: 'approved',
      pathname: 'root',
      hash: 'approved_internal',
    })
  })

  it('reproduces readiness-to-proof URL drift across the current served-source text await boundary', async () => {
    const readinessTimeline: string[] = []
    const readiness = await harness.waitForOwnedPageReadiness({
      evaluate: vi.fn(async () => {
        readinessTimeline.push('readiness-root')
        return rootReadinessState()
      }),
      wait: async (predicate: () => Promise<unknown>, options: any) => {
        expect(options.timeoutMs).toBe(15000)
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const result = await predicate()
          if (result) return result
        }
        throw new Error(options.message)
      },
      readTargets: vi.fn(),
    })
    const proofTimeline: string[] = []
    const current = await runCurrentProductionPageProof(
      ['/src/main.ts'], readiness.href,
      readFileSync(path.resolve(process.cwd(), 'src/pages/MessageCenterView.vue'), 'utf8'),
      200, undefined,
      { afterText: async (location) => {
        await Promise.resolve()
        proofTimeline.push('source-text-complete')
        location.hash = '#/messages'
      } },
    )
    const proof = current.info
    const rootError = captureCurrentPageProofError(current)

    expect(readiness.href).toBe(harness.EXPECTED_APP_ROOT_URL)
    expect(readinessTimeline).toEqual(['readiness-root', 'readiness-root'])
    expect(proofTimeline).toEqual(['source-text-complete'])
    expect(proof.url).toBe(harness.EXPECTED_APP_ROOT_URL)
    expect(rootError).toBeInstanceOf(Error)
    expect(rootError.message).toBe('current Message Center page URL did not remain at the approved application root')
    expect(rootError.pageUrlDiagnostic).toMatchObject({
      expectedRootUrl: harness.EXPECTED_APP_ROOT_URL,
      proofStart: { matchesExpectedRoot: true, origin: 'approved', pathname: 'root', hash: 'canonical_root', query: 'empty' },
      proofEnd: { matchesExpectedRoot: false, origin: 'approved', pathname: 'root', hash: 'approved_internal', query: 'empty' },
    })
    const driftFailureState = {
      owner: { runNonce: 'fixture-only' }, pageVerified: false, fixtureInjected: false,
      successScreenshots: [], actionLedger: [], failureScreenshotAttempted: false,
    }
    const driftFailureRecord = harness.createFailureRecord(driftFailureState, rootError, [])
    const driftFailureOutput = harness.createFailureOutput(rootError)
    expect(driftFailureRecord.pageUrlDiagnostic).toEqual(rootError.pageUrlDiagnostic)
    expect(driftFailureOutput.pageUrlDiagnostic).toEqual(rootError.pageUrlDiagnostic)

    const stableCapture: { context?: Record<string, any> } = {}
    const stableCurrent = await runCurrentProductionPageProof(
      ['/src/main.ts'], readiness.href,
      readFileSync(path.resolve(process.cwd(), 'src/pages/MessageCenterView.vue'), 'utf8'),
      200, stableCapture,
    )
    const stableProof = harness.assertCurrentOwnedPageProof(stableCurrent.info, stableCurrent.handle)
    const localStorage = { getItem: vi.fn(() => null), setItem: vi.fn() }
    stableCapture.context!.location.hash = '#/messages'
    const injection = await runInNewContext(harness.currentFixtureInjectionExpression(stableProof, stableCurrent.handle), {
      location: stableCapture.context?.location,
      localStorage,
      URL,
    })
    expect(injection).toMatchObject({ accepted: false })
    expect(localStorage.getItem).not.toHaveBeenCalled()
    expect(localStorage.setItem).not.toHaveBeenCalled()

    const injectionError: any = new Error('live page URL changed before isolated fixture injection')
    injectionError.pageUrlDiagnostic = harness.createPageUrlDiagnostic({
      pageUrlDiagnostic: stableProof.pageUrlDiagnostic,
      pageLocationAtInjection: injection.pageLocationAtInjection,
    })
    const failureState = {
      owner: { runNonce: 'fixture-only' }, pageVerified: true, fixtureInjected: false,
      successScreenshots: [], actionLedger: [], failureScreenshotAttempted: false,
    }
    const failureRecord = harness.createFailureRecord(failureState, injectionError, [])
    const failureOutput = harness.createFailureOutput(injectionError)
    expect(failureRecord.pageUrlDiagnostic).toMatchObject({
      proofStart: { matchesExpectedRoot: true },
      proofEnd: { matchesExpectedRoot: true },
      beforeFixtureInjection: { matchesExpectedRoot: false, hash: 'approved_internal' },
    })
    expect(failureOutput.pageUrlDiagnostic).toEqual(failureRecord.pageUrlDiagnostic)
    expect(JSON.stringify({ driftFailureRecord, driftFailureOutput, failureRecord, failureOutput }))
      .not.toMatch(/#\/messages|token|secret|password/iu)
  })

  it('rejects non-root page identities and persists only bounded URL classifications', async () => {
    const source = readFileSync(path.resolve(process.cwd(), 'src/pages/MessageCenterView.vue'), 'utf8')
    const invalidPages = [
      { href: 'https://unapproved.example/', expected: { origin: 'other', pathname: 'root', hash: 'empty', query: 'empty', credentials: 'absent' } },
      { href: 'http://localhost:5173/private/private-path', expected: { origin: 'approved', pathname: 'other', hash: 'empty', query: 'empty' } },
      { href: 'http://alice:password@localhost:5173/', expected: { origin: 'approved', pathname: 'root', hash: 'empty', query: 'empty', credentials: 'present' } },
      { href: 'http://localhost:5173/?query-secret', expected: { origin: 'approved', pathname: 'root', hash: 'empty', query: 'present' } },
      { href: 'http://localhost:5173/#/unapproved-route-secret', expected: { origin: 'approved', pathname: 'root', hash: 'other', query: 'empty' } },
    ]
    const state = {
      owner: { runNonce: 'fixture-only' }, pageVerified: false, fixtureInjected: false,
      successScreenshots: [], actionLedger: [], failureScreenshotAttempted: false,
    }

    for (const item of invalidPages) {
      const proof = await runProductionPageProof(['/src/main.ts'], item.href, source)
      const error: any = captureOwnedPageProofError(proof)
      expect(error).toBeInstanceOf(Error)
      expect(error.message).toBe('live page URL does not match the approved application root')
      const record = harness.createFailureRecord(state, error, [])
      const output = harness.createFailureOutput(error)
      expect(record.pageUrlDiagnostic).toMatchObject({
        expectedRootUrl: harness.EXPECTED_APP_ROOT_URL,
        proofStart: { matchesExpectedRoot: false, ...item.expected },
      })
      expect(output.pageUrlDiagnostic).toEqual(record.pageUrlDiagnostic)
      expect(JSON.stringify({ record, output })).not.toMatch(/unapproved\.example|private-path|alice|password|query-secret|unapproved-route-secret/iu)
    }
  })

  it('selects one application module from the production page DOM and records bounded redacted candidates', async () => {
    const uniqueCurrent = await runCurrentProductionPageProof([
      '/@vite/client?token=vite-secret#vite-fragment',
      '/src/main.ts?token=entry-secret#entry-fragment',
    ])
    const uniqueEntry = uniqueCurrent.info
    expect(uniqueEntry.moduleSrc).toBe('/src/main.ts')
    expect(uniqueEntry.moduleEntryCount).toBe(1)
    expect(harness.assertCurrentOwnedPageProof(uniqueEntry, uniqueCurrent.handle)).toMatchObject({ verified: true, moduleSrc: '/src/main.ts' })
    expect(uniqueEntry.moduleCandidates).toEqual(['/@vite/client', '/src/main.ts'])
    const candidateGetter = vi.fn(() => { throw new Error('diagnostic getter must not run') })
    const accessorCandidates: string[] = []
    Object.defineProperty(accessorCandidates, '0', { get: candidateGetter })
    const safeDiagnosticProof = harness.assertCurrentOwnedPageProof({ ...uniqueEntry, moduleCandidates: accessorCandidates }, uniqueCurrent.handle)
    expect(safeDiagnosticProof.moduleCandidates).toEqual(['/[other]'])
    expect(candidateGetter).not.toHaveBeenCalled()

    const noEntry = await runCurrentProductionPageProof([
      '/@vite/client?token=diagnostic-secret#private-fragment',
      'C:\\Users\\Private User\\bundle.js?token=drive-secret#hidden',
      'http://alice:password@localhost:5173/private.js?token=absolute-secret',
      ...Array.from({ length: 8 }, (_unused, index) => '/private/user-' + index + '/chunk.js?token=path-secret'),
    ])
    const noEntryError: any = captureCurrentPageProofError(noEntry)
    expect(noEntryError).toBeInstanceOf(Error)
    expect(noEntryError.message).toBe('current Message Center page must contain one approved application module')
    expect(noEntryError.pageProofDiagnostic.moduleCandidates).toContain('/@vite/client')

    const failureRecord = harness.createFailureRecord({
      owner: { runNonce: 'fixture-only' },
      pageVerified: false,
      fixtureInjected: false,
      successScreenshots: [],
      actionLedger: [],
      failureScreenshotAttempted: false,
    }, noEntryError)
    expect(failureRecord.pageProofDiagnostic.moduleCandidateCount).toBe(11)
    expect(failureRecord.pageProofDiagnostic.moduleEntryCount).toBe(0)
    expect(failureRecord.pageProofDiagnostic.moduleCandidates).toHaveLength(8)
    expect(failureRecord.pageProofDiagnostic.moduleCandidatesTruncated).toBe(true)
    expect(JSON.stringify(failureRecord.pageProofDiagnostic)).not.toMatch(/token|secret|fragment|alice|password|Users|drive|private|user-/iu)

    const duplicateEntries = await runCurrentProductionPageProof(['/src/main.ts', '/src/main.ts?cache=2'])
    const duplicateError: any = captureCurrentPageProofError(duplicateEntries)
    expect(duplicateError).toBeInstanceOf(Error)
    expect(duplicateError.message).toBe('current Message Center page must contain one approved application module')
    expect(duplicateError.pageProofDiagnostic.moduleEntryCount).toBe(2)
  })

  it('matches the served raw body to the current source and accepts one wrapped JSON string without executing its legal tail', async () => {
    const source = readFileSync(path.resolve(process.cwd(), 'src/pages/MessageCenterView.vue'), 'utf8')
    const rawCurrent = await runCurrentProductionPageProof(['/src/main.ts'], harness.EXPECTED_APP_ROOT_URL, source)
    const rawProof = rawCurrent.info
    expect(rawProof).toMatchObject({
      sourceStatus: 200,
      sourceParseStatus: 'raw_source_match',
      sourceResponseLength: source.length,
      sourceMatchesCurrent: true,
    })
    expect(harness.assertCurrentOwnedPageProof(rawProof, rawCurrent.handle)).toMatchObject({ verified: true, currentSourceVerified: true })

    const wrapped = 'export default ' + JSON.stringify(source)
    const wrappedCurrent = await runCurrentProductionPageProof(['/src/main.ts'], harness.EXPECTED_APP_ROOT_URL, wrapped)
    const wrappedProof = wrappedCurrent.info
    expect(wrappedProof.sourceParseStatus).toBe('vite_export_string')
    expect(harness.assertCurrentOwnedPageProof(wrappedProof, wrappedCurrent.handle).verified).toBe(true)

    const capture: { context?: Record<string, any> } = {}
    const legalTail = wrapped + ';\n;globalThis.__sourceProofTailExecuted = true;'
    const tailCurrent = await runCurrentProductionPageProof(['/src/main.ts'], harness.EXPECTED_APP_ROOT_URL, legalTail, 200, capture)
    const tailProof = tailCurrent.info
    expect(tailProof.sourceParseStatus).toBe('vite_export_string')
    expect(tailProof.sourceMatchesCurrent).toBe(true)
    expect(capture.context?.__sourceProofTailExecuted).toBeUndefined()
    expect(harness.assertCurrentOwnedPageProof(tailProof, tailCurrent.handle).verified).toBe(true)
    const different = await runCurrentProductionPageProof(['/src/main.ts'], harness.EXPECTED_APP_ROOT_URL, 'export default ' + JSON.stringify('different source'))
    expect(captureCurrentPageProofError(different)).toBeInstanceOf(Error)
  })

  it('fails closed for missing, repeated, non-string, truncated, invalid and non-200 source responses', async () => {
    const source = readFileSync(path.resolve(process.cwd(), 'src/pages/MessageCenterView.vue'), 'utf8')
    const cases = [
      { body: '/* source response has no wrapper */', status: 200, parseStatus: 'marker_missing' },
      { body: 'export default ' + JSON.stringify(source) + '; export default ' + JSON.stringify(source), status: 200, parseStatus: 'ambiguous_export' },
      { body: 'export default {}', status: 200, parseStatus: 'non_string_export' },
      { body: 'export default "unterminated', status: 200, parseStatus: 'truncated_json' },
      { body: 'export default "bad\\q"', status: 200, parseStatus: 'invalid_json' },
      { body: source, status: 503, parseStatus: 'http_error' },
    ]

    for (const item of cases) {
      const proof = await runProductionPageProof(['/src/main.ts'], harness.EXPECTED_APP_ROOT_URL, item.body, item.status)
      expect(proof.sourceParseStatus).toBe(item.parseStatus)
      expect(proof.messageCenterSourceSha256).toBe('')
      expect(captureOwnedPageProofError(proof)).toBeInstanceOf(Error)
    }
  })

  it('persists only bounded source proof fields and redacts invalid diagnostic input', async () => {
    const mismatchedProof = await runProductionPageProof(
      ['/src/main.ts'], harness.EXPECTED_APP_ROOT_URL, 'export default "different source"',
    )
    const sourceError: any = captureOwnedPageProofError(mismatchedProof)
    expect(sourceError).toBeInstanceOf(Error)
    const state = {
      owner: { runNonce: 'fixture-only' },
      pageVerified: false,
      fixtureInjected: false,
      failureScreenshotAttempted: false,
      successScreenshots: [],
      actionLedger: [],
    }
    const record = harness.createFailureRecord(state, sourceError, [])
    const output = harness.createFailureOutput(sourceError)
    expect(record).toMatchObject({
      sourceStatus: 200,
      sourceParseStatus: 'vite_export_string',
      sourceResponseLength: mismatchedProof.sourceResponseLength,
      sourceResponseSha256: mismatchedProof.sourceResponseSha256,
      messageCenterSourceSha256: mismatchedProof.messageCenterSourceSha256,
    })
    expect(output).toMatchObject({
      sourceStatus: 200,
      sourceParseStatus: 'vite_export_string',
      sourceResponseSha256: mismatchedProof.sourceResponseSha256,
      messageCenterSourceSha256: mismatchedProof.messageCenterSourceSha256,
    })
    expect(Number.isSafeInteger(record.sourceResponseLength)).toBe(true)
    expect(record.sourceResponseLength).toBeGreaterThanOrEqual(0)
    expect(JSON.stringify(record)).not.toMatch(/different source|responseText|Users|token|password|secret/iu)

    const baseDiagnostic = {
      sourceStatus: 200,
      sourceParseStatus: 'raw_sha_match',
      sourceResponseLength: 0,
      sourceResponseSha256: 'A'.repeat(64),
      messageCenterSourceSha256: 'B'.repeat(64),
    }
    for (const boundary of [0, 1, Number.MAX_SAFE_INTEGER]) {
      expect(harness.createPageProofSourceDiagnostic({ ...baseDiagnostic, sourceResponseLength: boundary }).sourceResponseLength).toBe(boundary)
    }
    for (const invalidLength of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      expect(harness.createPageProofSourceDiagnostic({ ...baseDiagnostic, sourceResponseLength: invalidLength }).sourceResponseLength).toBe(0)
    }
    const sanitized = harness.createPageProofSourceDiagnostic({
      sourceStatus: '200',
      sourceParseStatus: 'token=private-secret',
      sourceResponseLength: -1,
      sourceResponseSha256: 'C:\\Users\\Private\\response?token=hidden',
      messageCenterSourceSha256: 'https://alice:password@example.test/private',
      responseText: 'private-page-source',
    })
    expect(sanitized).toEqual({
      sourceStatus: null,
      sourceParseStatus: 'response_error',
      sourceResponseLength: 0,
      sourceResponseSha256: '',
      messageCenterSourceSha256: '',
    })
    expect(JSON.stringify(sanitized)).not.toMatch(/Users|private|token|password|secret|alice|responseText/iu)
  })

  it('navigates only a complete allowlisted app hash to canonical #/ without history rewriting', () => {
    const context = makePreProofPageContext(harness.EXPECTED_PAGE_URL + '#/games')
    const result = harness.browserNormalizePreProofPageRoot(
      harness.EXPECTED_ORIGIN,
      harness.EXPECTED_PAGE_URL,
      harness.EXPECTED_APP_ROOT_URL,
      harness.PRE_PROOF_ALLOWED_APP_HASHES,
      context,
    )

      expect(result).toEqual({ normalized: true, href: harness.EXPECTED_APP_ROOT_URL })
      expect(context.history.replaceState).not.toHaveBeenCalled()
      expect(context.location.hash).toBe('#/')
      expect(context.routeNavigations).toEqual(['#/'])
      expect(context.window.dispatchEvent).toHaveBeenCalledTimes(1)

    const rejectedHrefs = [
      'https://example.test/#/games',
      harness.EXPECTED_ORIGIN + '/not-root#/games',
      harness.EXPECTED_PAGE_URL + '#/not-a-route',
      harness.EXPECTED_PAGE_URL + '?unexpected=1#/games',
      'http://alice:password@localhost:5173/#/games',
    ]
    for (const href of rejectedHrefs) {
      const rejected = makePreProofPageContext(href)
      const rejectedResult = harness.browserNormalizePreProofPageRoot(
        harness.EXPECTED_ORIGIN,
        harness.EXPECTED_PAGE_URL,
        harness.EXPECTED_APP_ROOT_URL,
        harness.PRE_PROOF_ALLOWED_APP_HASHES,
        rejected,
      )
      expect(rejectedResult).toEqual({ normalized: false, href })
      expect(rejected.history.replaceState).not.toHaveBeenCalled()
      expect(rejected.routeNavigations).toEqual([])
    }

    const incomplete = makePreProofPageContext(harness.EXPECTED_PAGE_URL + '#/games', 'interactive')
    expect(harness.browserNormalizePreProofPageRoot(
      harness.EXPECTED_ORIGIN,
      harness.EXPECTED_PAGE_URL,
      harness.EXPECTED_APP_ROOT_URL,
      harness.PRE_PROOF_ALLOWED_APP_HASHES,
      incomplete,
    )).toMatchObject({ normalized: false })
    expect(incomplete.history.replaceState).not.toHaveBeenCalled()
    expect(incomplete.routeNavigations).toEqual([])
  })

  it('does not normalize an external origin, wrong pathname, or unsupported app hash', async () => {
    const observations = [
      {
        page: rootReadinessState({
          href: 'https://example.test/#/games',
          origin: 'https://example.test',
          pathname: '/',
          hash: '#/games',
        }),
        expected: { origin: 'other', pathname: 'root', hash: 'approved_internal' },
      },
      {
        page: rootReadinessState({
          href: harness.EXPECTED_ORIGIN + '/not-root#/games',
          pathname: '/not-root',
          hash: '#/games',
        }),
        expected: { origin: 'approved', pathname: 'other', hash: 'approved_internal' },
      },
      {
        page: rootReadinessState({
          href: harness.EXPECTED_PAGE_URL + '#/not-a-route',
          hash: '#/not-a-route',
        }),
        expected: { origin: 'approved', pathname: 'root', hash: 'other' },
      },
    ]

    for (const { page: observation, expected } of observations) {
      const normalizeToRoot = vi.fn()
      const error: any = await harness.waitForOwnedPageReadiness({
        evaluate: vi.fn().mockResolvedValue(observation),
        normalizeToRoot,
        readTargets: vi.fn().mockResolvedValue([{ type: 'page', url: observation.href }]),
        wait: timeoutAfterOneReadinessPoll(),
      }).catch((caught: any) => caught)

      expect(normalizeToRoot).not.toHaveBeenCalled()
      expect(error.message).toBe('owned app root URL did not become ready')
      expect(error.pageReadinessDiagnostic.observation).toMatchObject({
        ...expected,
        appReadiness: 'ready',
        evaluationSucceeded: true,
      })
    }
  })

  it('fails closed after a rejected normalization and records the final route observation', async () => {
    const observations = [
      rootReadinessState({ href: harness.EXPECTED_PAGE_URL + '#/games', hash: '#/games' }),
      rootReadinessState({ href: harness.EXPECTED_PAGE_URL + '#/messages', hash: '#/messages' }),
    ]
    let observationIndex = 0
    const evaluate = vi.fn(async () => observations[Math.min(observationIndex++, observations.length - 1)])
    const normalizeToRoot = vi.fn().mockResolvedValue({
      normalized: false,
      href: harness.EXPECTED_PAGE_URL + '#/games',
    })
    const error: any = await harness.waitForOwnedPageReadiness({
      evaluate,
      normalizeToRoot,
      readTargets: vi.fn().mockResolvedValue([{ type: 'page', url: harness.EXPECTED_PAGE_URL }]),
      wait: timeoutAfterReadinessPolls(2),
    }).catch((caught: any) => caught)

    expect(error.message).toBe('owned app root URL did not become ready')
    expect(normalizeToRoot).toHaveBeenCalledTimes(1)
    expect(evaluate).toHaveBeenCalledTimes(2)
    expect(error.pageReadinessDiagnostic.observation).toMatchObject({
      readyState: 'complete',
      matchesExpectedRoot: false,
      origin: 'approved',
      pathname: 'root',
      hash: 'approved_internal',
      query: 'empty',
      credentials: 'absent',
      appReadiness: 'ready',
      evaluationSucceeded: true,
    })
  })

  it('fails closed when the startup route returns before exact-root readiness and reports that final hash', async () => {
    const observations = [
      rootReadinessState({ href: harness.EXPECTED_PAGE_URL + '#/games', hash: '#/games' }),
      rootReadinessState({ href: harness.EXPECTED_PAGE_URL + '#/games', hash: '#/games' }),
      rootReadinessState({ href: harness.EXPECTED_PAGE_URL + '#/games', hash: '#/games' }),
    ]
    let observationIndex = 0
    const evaluate = vi.fn(async () => observations[Math.min(observationIndex++, observations.length - 1)])
    const normalizeToRoot = vi.fn().mockResolvedValue({ normalized: true, href: harness.EXPECTED_APP_ROOT_URL })
    const proofOrFixture = vi.fn()
    const error: any = await harness.waitForOwnedPageReadiness({
      evaluate,
      normalizeToRoot,
      readTargets: vi.fn().mockResolvedValue([{ type: 'page', url: harness.EXPECTED_PAGE_URL }]),
      wait: timeoutAfterReadinessPolls(3),
    }).then((readiness: any) => {
      proofOrFixture(readiness)
      return null
    }).catch((caught: any) => caught)

    expect(error.message).toBe('owned app root URL did not become ready')
    expect(normalizeToRoot).toHaveBeenCalledTimes(1)
    expect(evaluate).toHaveBeenCalledTimes(3)
    expect(proofOrFixture).not.toHaveBeenCalled()
    expect(error.pageReadinessDiagnostic.observation).toMatchObject({
      readyState: 'complete',
      matchesExpectedRoot: false,
      origin: 'approved',
      pathname: 'root',
      hash: 'approved_internal',
      query: 'empty',
      credentials: 'absent',
      appReadiness: 'ready',
      evaluationSucceeded: true,
    })
  })

  it('preserves the last page observation on the original root-readiness timeout', async () => {
    const firstObservation = rootReadinessState({ readyState: 'loading' })
    const observation = rootReadinessState({
      readyState: 'interactive',
      href: harness.EXPECTED_PAGE_URL + '#/messages',
      hash: '#/messages',
    })
    const originalError = new Error('owned app root URL did not become ready')
    const evaluate = vi.fn().mockResolvedValueOnce(firstObservation).mockResolvedValueOnce(observation)
    const readTargets = vi.fn().mockResolvedValue([
      { type: 'page', url: observation.href, webSocketDebuggerUrl: 'ws://127.0.0.1:49267/devtools/page/owned' },
    ])
    const wait = vi.fn(async (predicate: () => Promise<unknown>, options: any) => {
      expect(options.timeoutMs).toBe(15000)
      expect(options.intervalMs).toBe(250)
      expect(options.message).toBe('owned app root URL did not become ready')
      await predicate()
      await predicate()
      throw originalError
    })

    let caught: any
    try {
      await harness.waitForOwnedPageReadiness({ evaluate, readTargets, wait })
    } catch (error) {
      caught = error
    }

    expect(caught).toBe(originalError)
    expect(caught.pageReadinessDiagnostic).toMatchObject({
      observation: {
        readyState: 'interactive',
        matchesExpectedRoot: false,
        origin: 'approved',
        pathname: 'root',
        hash: 'approved_internal',
        query: 'empty',
        credentials: 'absent',
        appReadiness: 'ready',
        evaluationSucceeded: true,
      },
      pageTargets: [
        { type: 'page', location: { origin: 'approved', pathname: 'root', hash: 'approved_internal' } },
      ],
    })
    expect(evaluate).toHaveBeenCalledTimes(2)
    expect(readTargets).toHaveBeenCalledTimes(1)
  })

  it('records the exact-root loading state when readiness times out', async () => {
    const observation = rootReadinessState({ readyState: 'loading' })
    const error: any = await harness.waitForOwnedPageReadiness({
      evaluate: vi.fn().mockResolvedValue(observation),
      readTargets: vi.fn().mockResolvedValue([{ type: 'page', url: harness.EXPECTED_PAGE_URL }]),
      wait: timeoutAfterOneReadinessPoll(),
    }).catch((caught: any) => caught)

    expect(error.message).toBe('owned app root URL did not become ready')
    expect(error.pageReadinessDiagnostic.observation).toMatchObject({
      readyState: 'loading',
      matchesExpectedRoot: true,
      origin: 'approved',
      pathname: 'root',
      hash: 'canonical_root',
      query: 'empty',
      credentials: 'absent',
      appReadiness: 'ready',
      evaluationSucceeded: true,
    })
  })

  it('does not accept the exact root URL until document.readyState is complete', async () => {
    const observation = rootReadinessState({ readyState: 'interactive' })
    const error: any = await harness.waitForOwnedPageReadiness({
      evaluate: vi.fn().mockResolvedValue(observation),
      readTargets: vi.fn().mockResolvedValue([{ type: 'page', url: harness.EXPECTED_PAGE_URL }]),
      wait: timeoutAfterOneReadinessPoll(),
    }).catch((caught: any) => caught)

    expect(error.message).toBe('owned app root URL did not become ready')
    expect(error.pageReadinessDiagnostic.observation).toMatchObject({
      readyState: 'interactive',
      matchesExpectedRoot: true,
      hash: 'canonical_root',
      evaluationSucceeded: true,
    })
  })

  it('keeps a complete wrong URL or route hash outside the success predicate', async () => {
    const wrongStates = [
      {
        page: rootReadinessState({ href: harness.EXPECTED_ORIGIN + '/not-root', pathname: '/not-root' }),
        expected: { pathname: 'other', hash: 'empty' },
      },
      {
        page: rootReadinessState({ href: harness.EXPECTED_PAGE_URL + '#/messages', hash: '#/messages' }),
        expected: { pathname: 'root', hash: 'approved_internal' },
      },
    ]

    for (const { page: observation, expected } of wrongStates) {
      const error: any = await harness.waitForOwnedPageReadiness({
        evaluate: vi.fn().mockResolvedValue(observation),
        readTargets: vi.fn().mockResolvedValue([{ type: 'page', url: observation.href }]),
        wait: timeoutAfterOneReadinessPoll(),
      }).catch((caught: any) => caught)
      expect(error.message).toBe('owned app root URL did not become ready')
      expect(error.pageReadinessDiagnostic.observation).toMatchObject({
        readyState: 'complete',
        ...expected,
        appReadiness: 'ready',
        evaluationSucceeded: true,
      })
    }
  })

  it('records a failed page evaluation without replacing the readiness timeout', async () => {
    const evaluationError = new Error('execution context was destroyed')
    const error: any = await harness.waitForOwnedPageReadiness({
      evaluate: vi.fn().mockRejectedValue(evaluationError),
      readTargets: vi.fn().mockResolvedValue([{ type: 'page', url: harness.EXPECTED_PAGE_URL }]),
      wait: timeoutAfterOneReadinessPoll(),
    }).catch((caught: any) => caught)

    expect(error.message).toBe('owned app root URL did not become ready')
    expect(error.cause).toBe(evaluationError)
    expect(error.pageReadinessDiagnostic.observation).toEqual({
      readyState: 'unavailable',
      matchesExpectedRoot: false,
      origin: 'unavailable',
      pathname: 'unavailable',
      hash: 'unavailable',
      query: 'unavailable',
      credentials: 'unavailable',
      hrefLength: 0,
      appReadiness: 'unavailable',
      evaluationSucceeded: false,
    })
  })

  it('caps page targets and persists only finite URL categories, without private paths', async () => {
    const targets = Array.from({ length: 11 }, (_, index) => ({
      type: 'page',
      url: index === 0
        ? 'https://user:password@example.test/private?token=secret#/sensitive'
        : 'https://example.test/' + String(index) + '/' + 'x'.repeat(400) + '?token=secret',
      webSocketDebuggerUrl: 'ws://127.0.0.1:49267/devtools/page/private',
    }))
    targets.push({ type: 'service_worker', url: 'https://example.test/worker?token=secret', webSocketDebuggerUrl: 'ws://secret' })
    const error: any = await harness.waitForOwnedPageReadiness({
      evaluate: vi.fn().mockResolvedValue(rootReadinessState({ hash: '#/messages', href: harness.EXPECTED_PAGE_URL + '#/messages' })),
      readTargets: vi.fn().mockResolvedValue(targets),
      wait: timeoutAfterOneReadinessPoll(),
    }).catch((caught: any) => caught)
    const diagnostic = error.pageReadinessDiagnostic

    expect(diagnostic.pageTargets).toHaveLength(8)
    expect(diagnostic.pageTargetsTruncated).toBe(true)
    expect(diagnostic.pageTargets[0]).toMatchObject({
      type: 'page',
      location: { origin: 'other', pathname: 'other', hash: 'other', query: 'present', credentials: 'present' },
    })
    expect(diagnostic.pageTargets.every((target: any) => Object.keys(target).sort().join(',') === 'location,type')).toBe(true)
    expect(diagnostic.pageTargets.every((target: any) => ['approved', 'other', 'invalid', 'unavailable'].includes(target.location.origin) &&
      ['root', 'other', 'invalid', 'unavailable'].includes(target.location.pathname))).toBe(true)
    expect(JSON.stringify(diagnostic.pageTargets)).not.toMatch(/user|password|secret|sensitive|service_worker/u)
    expect(JSON.stringify(diagnostic.pageTargets)).not.toContain('/private')
  })

  it('records a bounded diagnostic error when the CDP target snapshot fails', async () => {
    const targetError = new Error('request failed https://user:password@example.test/json?token=secret#fragment')
    const error: any = await harness.waitForOwnedPageReadiness({
      evaluate: vi.fn().mockResolvedValue(rootReadinessState({ readyState: 'loading' })),
      readTargets: vi.fn().mockRejectedValue(targetError),
      wait: timeoutAfterOneReadinessPoll(),
    }).catch((caught: any) => caught)

    expect(error.message).toBe('owned app root URL did not become ready')
    expect(error.pageReadinessDiagnostic).toMatchObject({
      pageTargets: [],
      pageTargetsTruncated: false,
    })
    expect(error.pageReadinessDiagnostic.diagnosticError).toBe('CDP page target capture failed')
    expect(error.pageReadinessDiagnostic.diagnosticError.length).toBeLessThanOrEqual(160)
    expect(error.pageReadinessDiagnostic.diagnosticError).not.toMatch(/user|password|secret|fragment|private|example\.test/iu)
  })

  it('preserves the diagnostic in the failure record, runner result, and original thrown error', async () => {
    const diagnostic = {
      observation: {
        readyState: 'loading', matchesExpectedRoot: true, origin: 'approved', pathname: 'root',
        hash: 'canonical_root', query: 'empty', credentials: 'absent', hrefLength: harness.EXPECTED_APP_ROOT_URL.length,
        appReadiness: 'boot_overlay_present', evaluationSucceeded: true,
      },
      pageTargets: [{
        type: 'page',
        location: { matchesExpectedRoot: true, origin: 'approved', pathname: 'root', hash: 'canonical_root', query: 'empty', credentials: 'absent', hrefLength: harness.EXPECTED_APP_ROOT_URL.length },
      }],
      pageTargetsTruncated: false,
    }
    const originalError: any = new Error('owned app root URL did not become ready')
    originalError.pageReadinessDiagnostic = diagnostic
    const state = {
      owner: { runNonce: 'stub-run-nonce' },
      pageVerified: false,
      fixtureInjected: false,
      failureScreenshotAttempted: false,
      successScreenshots: [],
      actionLedger: [],
    }
    const record = harness.createFailureRecord(state, originalError, [])
    const output = JSON.parse(JSON.stringify(harness.createFailureOutput(originalError)))
    let persistedError: any = null

    expect(record.error).toBe(originalError.message)
    expect(record.pageReadinessDiagnostic).toBe(diagnostic)
    expect(output).toMatchObject({
      error: originalError.message,
      pageReadinessDiagnostic: diagnostic,
    })
    await expect(harness.runWithFailureBoundary({
      runActions: async () => { throw originalError },
      canCaptureFailureScreenshot: false,
      captureFailureScreenshot: async () => {},
      writeFailureJson: async (error: any) => { persistedError = error },
      cleanup: async () => ({ status: 'cleaned' }),
    })).rejects.toBe(originalError)
    expect(persistedError).toBe(originalError)
    expect(persistedError.pageReadinessDiagnostic).toBe(diagnostic)
  })

  it('requires consecutive app-ready canonical-root observations and skips failure target capture', async () => {
    const observation = rootReadinessState()
    const evaluate = vi.fn().mockResolvedValue(observation)
    const normalizeToRoot = vi.fn()
    const readTargets = vi.fn()
    const wait = vi.fn(async (predicate: () => Promise<unknown>, options: any) => {
      expect(options.timeoutMs).toBe(15000)
      expect(options.intervalMs).toBe(250)
      expect(await predicate()).toBe(false)
      return predicate()
    })
    const result = await harness.waitForOwnedPageReadiness({ evaluate, normalizeToRoot, readTargets, wait })

    expect(result).toEqual(observation)
    expect(evaluate).toHaveBeenCalledTimes(2)
    expect(normalizeToRoot).not.toHaveBeenCalled()
    expect(readTargets).not.toHaveBeenCalled()
  })

  it('holds the first route dispatch until reload app readiness is canonical and stable', async () => {
    const timeline: string[] = []
    const readinessStates = [
      rootReadinessState({ bootOverlayPresent: true, mainSurfaceVisible: false }),
      rootReadinessState(),
      rootReadinessState(),
    ]
    let readinessIndex = 0
    let readinessGateCalls = 0
    let routeCalls = 0
    let firstRoute = true
    let documentReadyState = 'loading'
    let appState = readinessStates[0]
    let marked = false

    const waitForReloadedReadiness = async () => {
      readinessGateCalls += 1
      const evaluate = vi.fn(async () => ({ ...readinessStates[readinessIndex] }))
      const wait = vi.fn(async (predicate: () => Promise<unknown>, options: any) => {
        expect(options.timeoutMs).toBe(15000)
        expect(options.intervalMs).toBe(250)
        for (let index = 0; index < readinessStates.length; index += 1) {
          readinessIndex = index
          const result = await predicate()
          if (result) {
            appState = result as any
            return result
          }
          expect(routeCalls).toBe(0)
        }
        throw new Error(options.message)
      })
      const result = await harness.waitForOwnedPageReadiness({
        evaluate,
        readTargets: vi.fn().mockResolvedValue([]),
        wait,
      })
      timeline.push('readiness-ready')
      expect(evaluate).toHaveBeenCalledTimes(3)
      return result
    }

    const ops = {
      verifyOwnedPage: async () => { timeline.push('verify-page'); return { verified: true } },
      injectFixtures: async () => { timeline.push('inject') },
      reloadPage: async () => {
        documentReadyState = 'complete'
        appState = readinessStates[0]
        timeline.push('reload-document-complete')
      },
      waitForReloadedReadiness,
      routeToMessages: async () => {
        routeCalls += 1
        if (firstRoute && documentReadyState === 'complete' &&
            (appState.bootOverlayPresent || appState.mainSurfaceVisible !== true)) {
          appState = rootReadinessState({ hash: '#/' })
          timeline.push('startup-restore-home')
          throw new Error('route dispatched before reload app readiness')
        }
        firstRoute = false
        timeline.push('route-ready')
      },
      readFixtureState: async () => makeImportedState(),
      openSettings: async () => {},
      selectThemeThroughSettings: async () => {},
      verifyTheme: async () => {},
      setViewport: async () => {},
      positionList: async (point: any) => ({
        scrollTop: point.kind === 'initial' ? 0 : 12,
        clientHeight: 640,
        scrollHeight: 1200,
      }),
      captureCell: async (cell: any) => makeVisualEvidence(cell),
      captureActionState: async () => {},
      readActionState: async () => makeActionState(marked),
      markReadOnce: async () => { marked = true },
      verifyActionLedger: async () => {},
    }

    const result = await harness.runVisualSequence(ops)

    expect(timeline.slice(0, 5)).toEqual([
      'verify-page', 'inject', 'reload-document-complete', 'readiness-ready', 'route-ready',
    ])
    expect(readinessGateCalls).toBe(1)
    expect(routeCalls).toBe(4)
    expect(result.matrixCells).toBe(9)
  })

  it('fails closed after reload when stable canonical app readiness never arrives', async () => {
    const timeline: string[] = []
    let routeCalls = 0
    const ops = {
      verifyOwnedPage: async () => { timeline.push('verify-page'); return { verified: true } },
      injectFixtures: async () => { timeline.push('inject') },
      reloadPage: async () => { timeline.push('reload-document-complete') },
      waitForReloadedReadiness: async () => {
        await harness.waitForOwnedPageReadiness({
          evaluate: vi.fn(async () => rootReadinessState({ bootOverlayPresent: true, mainSurfaceVisible: false })),
          readTargets: vi.fn().mockResolvedValue([]),
          wait: timeoutAfterReadinessPolls(2),
        })
      },
      routeToMessages: async () => {
        routeCalls += 1
        throw new Error('route dispatched before reload app readiness')
      },
    }

    await expect(harness.runVisualSequence(ops)).rejects.toThrow('owned app root URL did not become ready')
    expect(routeCalls).toBe(0)
    expect(timeline).toEqual(['verify-page', 'inject', 'reload-document-complete'])
  })

  it('validates the fixed NotificationStore schema and Unicode length boundaries', () => {
    expect(harness.validateFixtures(harness.FIXTURES)).toEqual([])
    const [short, medium, long] = harness.FIXTURES
    expect(harness.codePointCount(short.content)).toBeLessThanOrEqual(20)
    expect(harness.codePointCount(medium.content)).toBeGreaterThanOrEqual(120)
    expect(harness.codePointCount(medium.content)).toBeLessThanOrEqual(240)
    expect(harness.codePointCount(long.content)).toBeGreaterThanOrEqual(700)
    expect(long.content).toContain('D:\\Resources\\Message Center\\2026\\通知中心.txt')
    expect(long.content).toContain('R'.repeat(160))
    expect(long.read).toBe(false)
    expect(Object.keys(short).sort()).toEqual(['content', 'id', 'read', 'timestamp', 'title', 'type'])
    expect(() => harness.assertValidFixtures([{ ...short, extra: true }, medium, long])).toThrow(/schema mismatch/u)
  })

  it('allows one notificationMessages injection only after page proof and verifies exact imported IDs and counts', async () => {
    const current = await runCurrentProductionPageProof(['/src/main.ts'])
    const proof = harness.assertCurrentOwnedPageProof(current.info, current.handle)
    const expression = harness.currentFixtureInjectionExpression(proof, current.handle)
    expect(expression.match(/localStorage\.setItem\(/gu)).toHaveLength(1)
    expect(expression).toContain('notificationMessages')
    expect(expression).not.toMatch(/localStorage\.(?:clear|removeItem)\(/u)
    expect(expression).not.toMatch(/innerHTML|insertAdjacentHTML/u)
    expect(() => harness.currentFixtureInjectionExpression(null, current.handle)).toThrow(/fixture proof.*not registered/u)
    let stored: string | null = null
    const localStorage = {
      getItem: vi.fn(() => stored),
      setItem: vi.fn((_key: string, value: string) => { stored = value }),
    }
    const injection = await runInNewContext(expression, { location: new URL(harness.EXPECTED_APP_ROOT_URL), localStorage, URL })
    expect(injection).toMatchObject({ accepted: true, origin: harness.EXPECTED_ORIGIN, writeCount: 1, unreadCount: 3 })
    expect(localStorage.getItem).toHaveBeenCalledTimes(2)
    expect(localStorage.setItem).toHaveBeenCalledTimes(1)
    expect(localStorage.setItem.mock.calls[0][0]).toBe('notificationMessages')
    expect(JSON.parse(stored!).map((item: any) => item.id)).toEqual(harness.FIXTURES.map((item: any) => item.id))
    const existing = stored
    await expect(runInNewContext(expression, { location: new URL(harness.EXPECTED_APP_ROOT_URL), localStorage, URL })).rejects.toThrow('already has notificationMessages')
    expect(stored).toBe(existing)
    expect(localStorage.setItem).toHaveBeenCalledTimes(1)
    expect(harness.assertImportedFixtureState(makeImportedState())).toMatchObject({ unreadCount: 3 })
    expect(() => harness.assertImportedFixtureState({ ...makeImportedState(), visibleCount: 2 })).toThrow(/visible message count mismatch/u)
    expect(() => harness.assertImportedFixtureState({ ...makeImportedState(), origin: 'http://example.com' })).toThrow(/origin mismatch/u)
    expect(() => harness.assertImportedFixtureState({ ...makeImportedState(), hash: '#/settings' })).toThrow(/route is not the Message Center/u)
  })

  it('contains the real Settings selector, nine visual cells and required geometry, focus and contrast fields', () => {
    const matrix = harness.buildVisualMatrix()
    expect(matrix).toHaveLength(9)
    expect(harness.SELECTORS.page).toBe('.message-center-view')
    expect(harness.SELECTORS.list).toBe('.message-list')
    expect(harness.SELECTORS.item).toBe('.message-list > .message-item')
    expect(harness.SELECTORS.bubble).toBe('.message-item')
    expect(harness.SELECTORS.themeSelect).toBe('.setting-item select.setting-select')
    expect(harness.REQUIRED_EVIDENCE_FIELDS).toContain('items[].bubbleRect')
    expect(harness.REQUIRED_EVIDENCE_FIELDS).toContain('items[].statusRect')
    expect(harness.REQUIRED_EVIDENCE_FIELDS).toContain('items[].forbiddenContentCount')
    expect(harness.REQUIRED_EVIDENCE_FIELDS).toContain('rootFontSizePx')
    expect(harness.REQUIRED_EVIDENCE_FIELDS).toContain('items[].scrollOwner')
    expect(harness.REQUIRED_EVIDENCE_FIELDS).toContain('items[].domOrder')
    expect(harness.REQUIRED_EVIDENCE_FIELDS).toContain('items[].contrastSamples')
    expect(harness.REQUIRED_EVIDENCE_FIELDS).toContain('items[].focusOutline')
    expect(harness.REQUIRED_EVIDENCE_FIELDS).toContain('focusTrace.tab[].fixtureId')
    expect(harness.FORBIDDEN_ACTIONS).toEqual([
      'copy-nonfixture', 'delete-nonfixture', 'clear-all', 'mark-all-read', 'mutate-nonfixture', 'access-real-SaveData',
    ])
    const args = harness.launcherArguments({
      tempData: path.win32.join(harness.EXAMPLE_SESSION_ROOT, 'data-root'),
      chromiumProfile: path.win32.join(harness.EXAMPLE_SESSION_ROOT, 'chromium-user-data'),
    })
    expect(args).toContain('--temp-data')
    expect(args).toContain('--port')
    expect(args).toContain('--user-data-dir=' + path.win32.join(harness.EXAMPLE_SESSION_ROOT, 'chromium-user-data'))
    expect(args).toContain('--remote-debugging-port=49267')
    expect(args.some((arg: string) => /smoke|disable-gpu|swiftshader/u.test(arg))).toBe(false)
  })

  it('selects the actual DOM-last row when bottom measurements follow fixture order', () => {
    const { cell, evidence } = makeR36BottomVisualEvidence()
    const items = evidence.measurement.items
    expect(items.map((item: any) => item.id)).toEqual(harness.FIXTURES.map((fixture: any) => fixture.id))
    expect(items.map((item: any) => item.domOrder)).toEqual([2, 1, 0])
    expect(evidence.measurement.list.atBottom).toBe(true)
    expect(items[0].withinListViewport).toBe(true)
    expect(items[1].withinListViewport).toBe(true)
    expect(items[2].withinListViewport).toBe(false)
    expect(harness.assertVisualEvidence(evidence, cell)).toBe(true)
  })

  it('accepts the r37 1206px long fixture when its visible text and action segments are proven separately', () => {
    const { cell, evidence } = makeR37TallBubbleReachabilityEvidence()
    const longItem = evidence.measurement.items.find((item: any) => item.id === harness.FIXTURES[2].id)
    expect(longItem.itemRect.height).toBeCloseTo(1206.06, 1)
    expect(evidence.measurement.list.clientHeight).toBe(489)
    expect(longItem.withinListViewport).toBe(false)
    expect(harness.assertVisualEvidence(evidence, cell)).toBe(true)
  })

  it('rejects a tall fixture when its segment evidence is missing or attributed to another fixture', () => {
    const missing = makeR37TallBubbleReachabilityEvidence()
    const longItem = missing.evidence.measurement.items.find((item: any) => item.id === harness.FIXTURES[2].id)
    delete longItem.tallReachability
    expect(() => harness.assertVisualEvidence(missing.evidence, missing.cell)).toThrow(/tall message reachability evidence is incomplete/u)

    const mismatched = makeR37TallBubbleReachabilityEvidence()
    const mismatchedItem = mismatched.evidence.measurement.items.find((item: any) => item.id === harness.FIXTURES[2].id)
    mismatchedItem.tallReachability.actions.fixtureId = harness.FIXTURES[1].id
    expect(() => harness.assertVisualEvidence(mismatched.evidence, mismatched.cell)).toThrow(/tall message action segment is not fully reachable and visible/u)
  })

  it('rejects tall action segments that are clipped or covered at the button hit target', () => {
    const clipped = makeR37TallBubbleReachabilityEvidence()
    const clippedActions = clipped.evidence.measurement.items[2].tallReachability.actions
    clippedActions.buttonRects[0].top = clippedActions.listRect.bottom + 4
    clippedActions.buttonRects[0].y = clippedActions.buttonRects[0].top
    clippedActions.buttonRects[0].bottom = clippedActions.buttonRects[0].top + clippedActions.buttonRects[0].height
    expect(() => harness.assertVisualEvidence(clipped.evidence, clipped.cell)).toThrow(/tall message action segment is not fully reachable and visible/u)

    const covered = makeR37TallBubbleReachabilityEvidence()
    covered.evidence.measurement.items[2].tallReachability.actions.buttonHitTargets[1] = false
    expect(() => harness.assertVisualEvidence(covered.evidence, covered.cell)).toThrow(/tall message action segment is not fully reachable and visible/u)
  })

  it('keeps the original geometry gate for a low-height long fixture and refuses an unscrollable list', () => {
    const fits = makeR37TallBubbleReachabilityEvidence()
    const item = fits.evidence.measurement.items[2]
    const shift = (rect: any, delta: number) => {
      rect.y += delta
      rect.top += delta
      rect.bottom += delta
    }
    for (const rect of [item.itemRect, item.bubbleRect, item.statusRect, item.typeRect, item.timeRect,
      item.titleRect, item.textRect, item.actionsRect, ...item.buttonRects, item.beforePseudo.rect]) shift(rect, 200)
    delete item.tallReachability
    fits.cell.viewport.height = 1600
    fits.evidence.measurement.viewport.innerHeight = 1600
    fits.evidence.measurement.list.rect = {
      x: 20.6667, y: 150, left: 20.6667, top: 150, right: 777.3334, bottom: 1450,
      width: 756.6667, height: 1300,
    }
    fits.evidence.measurement.list.clientHeight = 1300
    fits.evidence.measurement.list.scrollHeight = 1800
    fits.evidence.measurement.list.scrollTop = 0
    fits.evidence.measurement.list.atBottom = false
    item.withinListViewport = true
    for (const measuredItem of fits.evidence.measurement.items) {
      for (const sample of measuredItem.contrastSamples) {
        sample.source.viewport.height = 1600
        if (measuredItem.id === item.id) sample.source.listRect = Object.assign({}, fits.evidence.measurement.list.rect)
      }
    }
    expect(harness.assertVisualEvidence(fits.evidence, fits.cell)).toBe(true)

    const unscrollable = makeR37TallBubbleReachabilityEvidence()
    unscrollable.evidence.measurement.list.scrollHeight = unscrollable.evidence.measurement.list.clientHeight
    expect(() => harness.assertVisualEvidence(unscrollable.evidence, unscrollable.cell)).toThrow(/message list is not vertically scrollable/u)
  })

  it('rejects a bottom DOM-last row that is outside the list viewport', () => {
    const { cell, evidence } = makeR36BottomVisualEvidence()
    const shortItem = evidence.measurement.items[0]
    const delta = 200
    for (const rect of [
      shortItem.itemRect, shortItem.bubbleRect, shortItem.statusRect, shortItem.typeRect,
      shortItem.timeRect, shortItem.titleRect, shortItem.textRect, shortItem.actionsRect,
      ...shortItem.buttonRects, shortItem.beforePseudo.rect,
    ]) {
      rect.y += delta
      rect.top += delta
      rect.bottom += delta
    }
    shortItem.withinListViewport = false
    expect(() => harness.assertVisualEvidence(evidence, cell)).toThrow('target message geometry is outside the list viewport')
  })

  it('rejects a bottom capture whose list is not at the measured end', () => {
    const { cell, evidence } = makeR36BottomVisualEvidence()
    evidence.measurement.list.atBottom = false
    expect(() => harness.assertVisualEvidence(evidence, cell)).toThrow('bottom state predicate failed')
  })

  it('rejects missing or duplicate DOM-order identity for the bottom target', () => {
    const missing = makeR36BottomVisualEvidence()
    delete missing.evidence.measurement.items[0].domOrder
    expect(() => harness.assertVisualEvidence(missing.evidence, missing.cell)).toThrow(/bottom target DOM order is missing or ambiguous/u)

    const duplicate = makeR36BottomVisualEvidence()
    duplicate.evidence.measurement.items[0].domOrder = 1
    expect(() => harness.assertVisualEvidence(duplicate.evidence, duplicate.cell)).toThrow(/bottom target DOM order is missing or ambiguous/u)
  })

  it('rejects overlapping row geometry that makes bottom DOM order ambiguous', () => {
    const { cell, evidence } = makeR36BottomVisualEvidence()
    const mediumItem = evidence.measurement.items[1]
    const shortItem = evidence.measurement.items[0]
    const delta = mediumItem.itemRect.bottom - shortItem.itemRect.top - 2
    for (const rect of [
      shortItem.itemRect, shortItem.bubbleRect, shortItem.statusRect, shortItem.typeRect,
      shortItem.timeRect, shortItem.titleRect, shortItem.textRect, shortItem.actionsRect,
      ...shortItem.buttonRects, shortItem.beforePseudo.rect,
    ]) {
      rect.y += delta
      rect.top += delta
      rect.bottom += delta
    }
    expect(() => harness.assertVisualEvidence(evidence, cell)).toThrow(/bottom target DOM row geometry overlaps or contradicts DOM order/u)
  })

  it('accepts content-sized R20 bubbles that share the 34rem maximum', () => {
    const cell = visualCell(800)
    const evidence = makeVisualEvidence(cell, { widths: [280, 430, 544], listWidth: 600 })
    expect(harness.assertVisualEvidence(evidence, cell)).toBe(true)
  })

  it('allows a one-pixel medium-to-long measurement difference at the 34rem maximum', () => {
    const cell = visualCell(800)
    const evidence = makeVisualEvidence(cell, { widths: [280, 430, 543], listWidth: 600 })
    expect(harness.assertVisualEvidence(evidence, cell)).toBe(true)
  })

  it('rejects a full-row short bubble that did not adapt below content-heavy bubbles', () => {
    const cell = visualCell(800)
    const evidence = makeVisualEvidence(cell, { widths: [430, 430, 430], listWidth: 700 })
    expect(() => harness.assertVisualEvidence(evidence, cell)).toThrow(/short bubble must be materially narrower than medium and long/u)
  })

  it('rejects a long bubble materially narrower than the medium bubble', () => {
    const cell = visualCell(800)
    const evidence = makeVisualEvidence(cell, { widths: [280, 430, 428], listWidth: 700 })
    expect(() => harness.assertVisualEvidence(evidence, cell)).toThrow(/long bubble is materially narrower than medium/u)
  })

  it('rejects a bubble outside the live list width', () => {
    const cell = visualCell(800)
    const evidence = makeVisualEvidence(cell, { widths: [280, 430, 544], listWidth: 520 })
    expect(() => harness.assertVisualEvidence(evidence, cell)).toThrow(/outside the live list/u)
  })

  it('rejects a bubble wider than the live 34rem maximum', () => {
    const cell = visualCell(800)
    const evidence = makeVisualEvidence(cell, { widths: [280, 430, 546], listWidth: 700 })
    expect(() => harness.assertVisualEvidence(evidence, cell)).toThrow(/34rem maximum/u)
  })

  it('rejects every disabled action button in the measured evidence', () => {
    const cell = visualCell(1100)
    const evidence = makeVisualEvidence(cell, {
      widths: [280, 430, 544],
      listWidth: 900,
      disabledButton: { itemIndex: 1, buttonIndex: 1 },
    })
    expect(() => harness.assertVisualEvidence(evidence, cell)).toThrow(/every action button must be enabled/u)
  })

  it('rejects action buttons clipped outside the content bubble', () => {
    const cell = visualCell(800)
    expect(() => harness.assertVisualEvidence(makeVisualEvidence(cell, { buttonOutside: true }), cell)).toThrow(/action button is clipped by the message bubble/u)
  })

  it('rejects horizontal long-text overflow or a long fixture that does not wrap', () => {
    const cell = visualCell(800)
    expect(() => harness.assertVisualEvidence(makeVisualEvidence(cell, { textScrollOverflow: true }), cell)).toThrow(/message text overflows horizontally/u)
    expect(() => harness.assertVisualEvidence(makeVisualEvidence(cell, { longSingleLine: true }), cell)).toThrow(/long message must wrap across multiple lines/u)
  })

  it('rejects missing status geometry, message shadows and forbidden composer descendants', () => {
    const cell = visualCell(800)
    expect(() => harness.assertVisualEvidence(makeVisualEvidence(cell, { missingNode: 'status' }), cell)).toThrow(/required message geometry is incomplete/u)
    expect(() => harness.assertVisualEvidence(makeVisualEvidence(cell, { boxShadow: '0px 4px 16px rgba(0, 0, 0, 0.2)' }), cell)).toThrow(/message bubble has a box shadow/u)
    expect(() => harness.assertVisualEvidence(makeVisualEvidence(cell, { forbiddenDescendantCount: 1 }), cell)).toThrow(/chat composer or avatar/u)
  })

  it('requires a visible focus ring on a message action and records at least 1x scale', () => {
    const cell = visualCell(800)
    expect(harness.assertVisualEvidence(makeVisualEvidence(cell, { devicePixelRatio: 1.25 }), cell)).toBe(true)
    expect(() => harness.assertVisualEvidence(makeVisualEvidence(cell, { devicePixelRatio: 0.75 }), cell)).toThrow(/scale is below 1x/u)
    expect(() => harness.assertVisualEvidence(makeVisualEvidence(cell, { noActionFocus: true }), cell)).toThrow(/keyboard focus evidence/u)
  })

  it('accepts keyboard focus evidence for the actually focused long fixture row', () => {
    const cell = visualCell(800)
    const evidence = makeVisualEvidence(cell, { focusFixtureId: harness.FIXTURES[2].id })
    expect(harness.assertVisualEvidence(evidence, cell)).toBe(true)
  })

  it('captures the fixture identity from the focused row in the generated browser expression', () => {
    const fixture = harness.FIXTURES[2]
    const messageText = { textContent: fixture.content }
    const row = { querySelector: (selector: string) => selector === '.message-text' ? messageText : null }
    const activeElement = {
      tagName: 'BUTTON',
      id: '',
      className: 'action-btn action-delete',
      innerText: '删除消息',
      getAttribute: (name: string) => name === 'aria-label' ? '删除消息' : null,
      closest: (selector: string) => selector === '.message-item' ? row : null,
      getBoundingClientRect: () => ({ x: 492, y: 618, width: 76, height: 34 }),
      matches: (selector: string) => selector === ':focus-visible',
    }
    const context = {
      document: { activeElement, getElementById: () => null },
      getComputedStyle: () => ({
        outlineStyle: 'solid', outlineWidth: '2px', outlineColor: 'rgb(120, 169, 235)', outlineOffset: '2px',
      }),
    }
    const expression = harness.focusSnapshotExpression()
    const snapshot = runInNewContext(expression, context)
    expect(snapshot).toMatchObject({
      tag: 'button', accessibleName: '删除消息', fixtureId: fixture.id, focusVisible: true,
      outlineStyle: 'solid', outlineWidth: '2px', rect: { x: 492, y: 618, width: 76, height: 34 },
    })

    messageText.textContent = 'unmapped controlled message'
    expect(runInNewContext(expression, context).fixtureId).toBeNull()
  })

  it('rejects action focus evidence attributed to a different message row', () => {
    const cell = visualCell(800)
    const evidence = makeVisualEvidence(cell, { focusFixtureId: harness.FIXTURES[2].id })
    ;(evidence.measurement.focusTrace.tab[0] as any).fixtureId = harness.FIXTURES[0].id
    expect(() => harness.assertVisualEvidence(evidence, cell)).toThrow(/keyboard focus evidence/u)
  })

  it('rejects focus snapshots whose accessible action name does not match the button class', () => {
    const cell = visualCell(800)
    const evidence = makeVisualEvidence(cell, { focusFixtureId: harness.FIXTURES[2].id })
    ;(evidence.measurement.focusTrace.tab[1] as any).className = 'action-btn action-delete'
    expect(() => harness.assertVisualEvidence(evidence, cell)).toThrow(/keyboard focus evidence/u)
  })

  it('rejects action focus snapshots whose geometry is outside the viewport', () => {
    const cell = visualCell(800)
    const evidence = makeVisualEvidence(cell, { focusFixtureId: harness.FIXTURES[2].id })
    ;(evidence.measurement.focusTrace.tab[1] as any).rect.y = cell.viewport.height - 20
    expect(() => harness.assertVisualEvidence(evidence, cell)).toThrow(/keyboard focus evidence/u)
  })

  it('rejects action focus snapshots with a zero-width outline', () => {
    const cell = visualCell(800)
    const evidence = makeVisualEvidence(cell, { focusFixtureId: harness.FIXTURES[2].id })
    ;(evidence.measurement.focusTrace.tab[2] as any).outlineWidth = '0px'
    expect(() => harness.assertVisualEvidence(evidence, cell)).toThrow(/keyboard focus evidence/u)
  })

  it('rejects non-finite or non-positive bubble widths', () => {
    const cell = visualCell(800)
    for (const width of [0, Number.NaN, Number.POSITIVE_INFINITY]) {
      const evidence = makeVisualEvidence(cell, { widths: [280, width, 430], listWidth: 700 })
      expect(() => harness.assertVisualEvidence(evidence, cell)).toThrow(/finite and positive/u)
    }
  })

  it('runs nine theme/viewport cells and performs one mark-read after fixture verification', async () => {
    const timeline: string[] = []
    const initialCaptureScrollTops: number[] = []
    let listScrollTop = 0
    let marked = false
    const ops = {
      verifyOwnedPage: async () => { timeline.push('verify-page'); return { verified: true } },
      injectFixtures: async () => { timeline.push('inject') },
      reloadPage: async () => { timeline.push('reload') },
      waitForReloadedReadiness: async () => { timeline.push('wait-readiness') },
      routeToMessages: async () => { timeline.push('messages') },
      readFixtureState: async () => { timeline.push('read-fixtures'); return makeImportedState() },
      openSettings: async () => { timeline.push('settings') },
      selectThemeThroughSettings: async (theme: string) => { timeline.push('select-theme-' + theme) },
      verifyTheme: async (theme: string) => { timeline.push('verify-theme-' + theme) },
      setViewport: async (viewport: any) => { timeline.push('viewport-' + viewport.width) },
      positionList: async (point: any) => {
        timeline.push('position-' + point.id)
        listScrollTop = point.kind === 'initial' ? 0 : 12
        return { scrollTop: listScrollTop, clientHeight: 640, scrollHeight: 1200 }
      },
      captureFocusForFirstCell: async (cell: any) => {
        if (cell.point.id !== 'initial') return { tab: [], shiftTab: [] }
        timeline.push('focus-trace-after-position')
        listScrollTop = 936
        return { tab: [{ accessibleName: '标为已读' }], shiftTab: [{ tag: 'button' }] }
      },
      captureCell: async (cell: any, focusTrace: any) => {
        if (cell.point.id === 'initial' && !focusTrace) {
          timeline.push('legacy-focus-inside-capture')
          listScrollTop = 936
        }
        timeline.push('capture-' + cell.theme + '-' + cell.viewport.width + '-' + cell.point.id)
        if (cell.point.id === 'initial') initialCaptureScrollTops.push(listScrollTop)
        return makeVisualEvidence(cell, { listScrollTop })
      },
      captureActionState: async (phase: string) => { timeline.push('action-state-' + phase) },
      readActionState: async () => { timeline.push(marked ? 'read-after' : 'read-before'); return makeActionState(marked) },
      markReadOnce: async (fixture: any) => {
        timeline.push('mark-read-' + fixture.id)
        marked = true
      },
      verifyActionLedger: async () => { timeline.push('verify-action-ledger') },
    }
    const result = await harness.runVisualSequence(ops)
    expect(timeline.slice(0, 6)).toEqual(['verify-page', 'inject', 'reload', 'wait-readiness', 'messages', 'read-fixtures'])
    const focusIndex = timeline.indexOf('focus-trace-after-position')
    expect(timeline.slice(focusIndex - 1, focusIndex + 3)).toEqual([
      'position-initial', 'focus-trace-after-position', 'position-initial', 'capture-a-800-initial',
    ])
    expect(initialCaptureScrollTops).toHaveLength(9)
    expect(initialCaptureScrollTops.every((scrollTop) => scrollTop === 0)).toBe(true)
    expect(result.matrixCells).toBe(9)
    expect(result.snapshots).toHaveLength(45)
    expect(timeline.filter((item) => item.startsWith('capture-'))).toHaveLength(45)
    expect(timeline.filter((item) => item.startsWith('mark-read-'))).toEqual(['mark-read-r4-r5-short-001'])
    expect(timeline[timeline.length - 1]).toBe('verify-action-ledger')
    expect(result.forbiddenActions.every((item: any) => item.count === 0)).toBe(true)
  })

  it('stops on the first failure, writes one failure screenshot and JSON before cleanup', async () => {
    const order: string[] = []
    let screenshots = 0
    let jsonWrites = 0
    const failure = new Error('owned page proof failed')
    await expect(harness.runWithFailureBoundary({
      runActions: async () => {
        order.push('verify-page')
        throw failure
      },
      canCaptureFailureScreenshot: true,
      captureFailureScreenshot: async () => {
        screenshots += 1
        order.push('failure-screenshot')
        throw new Error('single screenshot attempt failed')
      },
      writeFailureJson: async () => {
        jsonWrites += 1
        order.push('failure-json')
      },
      cleanup: async () => { order.push('cleanup'); return { status: 'cleaned' } },
    })).rejects.toThrow('owned page proof failed')
    expect(order).toEqual(['verify-page', 'failure-screenshot', 'failure-json', 'cleanup'])
    expect(screenshots).toBe(1)
    expect(jsonWrites).toBe(1)
  })

  it('does not retry a failed screenshot and still records failure before cleanup', async () => {
    const order: string[] = []
    const screenshotError: any = new Error('CDP screenshot failed')
    screenshotError.noScreenshotRetry = true
    let screenshots = 0
    await expect(harness.runWithFailureBoundary({
      runActions: async () => { throw screenshotError },
      canCaptureFailureScreenshot: true,
      captureFailureScreenshot: async () => { screenshots += 1; order.push('screenshot') },
      writeFailureJson: async () => { order.push('failure-json') },
      cleanup: async () => { order.push('cleanup') },
    })).rejects.toThrow('CDP screenshot failed')
    expect(screenshots).toBe(0)
    expect(order).toEqual(['failure-json', 'cleanup'])
  })

  it('records expected and actual viewport fields when the real CDP helper reads back a mismatch', async () => {
    const viewport = { width: 800, height: 900, deviceScaleFactor: 1, mobile: false }
    const cdp = {
      send: vi.fn(async () => ({})),
      evaluate: vi.fn(async () => ({ width: 801, height: 900, deviceScaleFactor: 1 })),
    }
    const state = { cdp }
    let error: any = null
    try {
      await harness.setViewport(state, viewport)
    } catch (caught) {
      error = caught
    }

    expect(error?.message).toBe('viewport did not read back exactly')
    expect(error?.viewportReadbackDiagnostic).toEqual({
      schemaVersion: 1,
      kind: 'field-mismatch',
      expected: { width: 800, height: 900, deviceScaleFactor: 1 },
      actual: { width: 801, height: 900, deviceScaleFactor: 1 },
      mismatchedFields: ['width'],
    })
    expect(cdp.send).toHaveBeenCalledWith('Emulation.setDeviceMetricsOverride', viewport)
    expect(harness.createFailureOutput(error).viewportReadbackDiagnostic).toEqual(error.viewportReadbackDiagnostic)
    const record = harness.createFailureRecord({
      owner: { runNonce: 'owned-test-nonce' }, pageVerified: false, fixtureInjected: false,
      failureScreenshotAttempted: false, successScreenshots: [], actionLedger: [],
    }, error)
    expect(JSON.stringify(record)).toContain('"viewportReadbackDiagnostic"')
    expect(record.viewportReadbackDiagnostic).toEqual(error.viewportReadbackDiagnostic)
  })

  it('accepts the bounded Chromium DPR readback drift recorded by r32 without rounding it', async () => {
    const viewport = { width: 800, height: 900, deviceScaleFactor: 1, mobile: false }
    const actual = { width: 800, height: 900, deviceScaleFactor: 1.0000000298023224 }
    const cdp = {
      send: vi.fn(async () => ({})),
      evaluate: vi.fn(async () => actual),
    }

    await expect(harness.setViewport({ cdp }, viewport)).resolves.toBe(actual)
    expect(cdp.send).toHaveBeenCalledTimes(1)
    expect(cdp.send).toHaveBeenCalledWith('Emulation.setDeviceMetricsOverride', viewport)

    const boundaryActual = { width: 800, height: 900, deviceScaleFactor: 1.000001 }
    const boundaryCdp = {
      send: vi.fn(async () => ({})),
      evaluate: vi.fn(async () => boundaryActual),
    }
    await expect(harness.setViewport({ cdp: boundaryCdp }, viewport)).resolves.toBe(boundaryActual)
  })

  it('keeps width and height exact and rejects DPR readbacks outside the finite tolerance', async () => {
    const viewport = { width: 800, height: 900, deviceScaleFactor: 1, mobile: false }
    const exactActual = { width: 800, height: 900, deviceScaleFactor: 1 }
    const exactCdp = {
      send: vi.fn(async () => ({})),
      evaluate: vi.fn(async () => exactActual),
    }
    await expect(harness.setViewport({ cdp: exactCdp }, viewport)).resolves.toBe(exactActual)
    expect(exactCdp.send).toHaveBeenCalledTimes(1)
    expect(exactCdp.send).toHaveBeenCalledWith('Emulation.setDeviceMetricsOverride', viewport)

    const cases = [
      { field: 'width', actual: { width: 801, height: 900, deviceScaleFactor: 1 } },
      { field: 'height', actual: { width: 800, height: 899, deviceScaleFactor: 1 } },
      { field: 'deviceScaleFactor', actual: { width: 800, height: 900, deviceScaleFactor: 0.99 } },
      { field: 'deviceScaleFactor', actual: { width: 800, height: 900, deviceScaleFactor: 1.001 } },
      { field: 'deviceScaleFactor', actual: { width: 800, height: 900, deviceScaleFactor: 1.25 } },
      { field: 'deviceScaleFactor', actual: { width: 800, height: 900, deviceScaleFactor: 1.000002 } },
    ]
    for (const item of cases) {
      const cdp = { send: vi.fn(async () => ({})), evaluate: vi.fn(async () => item.actual) }
      let error: any = null
      try {
        await harness.setViewport({ cdp }, viewport)
      } catch (caught) {
        error = caught
      }
      expect(error?.message, 'mismatch field=' + item.field).toBe('viewport did not read back exactly')
      expect(error?.viewportReadbackDiagnostic, 'mismatch field=' + item.field).toMatchObject({
        kind: 'field-mismatch',
        expected: { width: 800, height: 900, deviceScaleFactor: 1 },
        actual: item.actual,
        mismatchedFields: [item.field],
      })
    }
  })

  it('fails closed and emits JSON-safe fields for missing or abnormal viewport values', async () => {
    const viewport = { width: 800, height: 900, deviceScaleFactor: 1, mobile: false }
    const malformedReadbacks: Array<{
      actual: any
      expectedActual: { width: number | null; height: number | null; deviceScaleFactor: number | null }
      expectedMismatchedFields: string[]
    }> = [
      { actual: { width: 800, height: 900 }, expectedActual: { width: 800, height: 900, deviceScaleFactor: null }, expectedMismatchedFields: ['deviceScaleFactor'] },
      { actual: { width: Number.NaN, height: 'private-path', deviceScaleFactor: Number.POSITIVE_INFINITY }, expectedActual: { width: null, height: null, deviceScaleFactor: null }, expectedMismatchedFields: ['width', 'height', 'deviceScaleFactor'] },
      { actual: null, expectedActual: { width: null, height: null, deviceScaleFactor: null }, expectedMismatchedFields: ['width', 'height', 'deviceScaleFactor'] },
      {
        actual: { width: 800, height: 900, get deviceScaleFactor() { throw new Error('private-path') } },
        expectedActual: { width: 800, height: 900, deviceScaleFactor: null },
        expectedMismatchedFields: ['deviceScaleFactor'],
      },
    ]

    for (const item of malformedReadbacks) {
      const cdp = { send: vi.fn(async () => ({})), evaluate: vi.fn(async () => item.actual) }
      let error: any = null
      try {
        await harness.setViewport({ cdp }, viewport)
      } catch (caught) {
        error = caught
      }
      expect(error?.message).toBe('viewport did not read back exactly')
      expect(error?.viewportReadbackDiagnostic).toMatchObject({
        schemaVersion: 1,
        kind: 'field-mismatch',
        expected: { width: 800, height: 900, deviceScaleFactor: 1 },
        actual: item.expectedActual,
        mismatchedFields: item.expectedMismatchedFields,
      })
      const serialized = JSON.stringify(error.viewportReadbackDiagnostic)
      expect(JSON.parse(serialized)).toEqual(error.viewportReadbackDiagnostic)
      expect(serialized).not.toContain('private-path')
    }
  })

  it('distinguishes a failed viewport read from a field mismatch in both failure outputs', async () => {
    const viewport = { width: 800, height: 900, deviceScaleFactor: 1, mobile: false }
    const cdp = {
      send: vi.fn(async () => ({})),
      evaluate: vi.fn(async () => { throw new Error('private-path read failure') }),
    }
    let error: any = null
    try {
      await harness.setViewport({ cdp }, viewport)
    } catch (caught) {
      error = caught
    }

    const expectedDiagnostic = {
      schemaVersion: 1,
      kind: 'read-failure',
      expected: { width: 800, height: 900, deviceScaleFactor: 1 },
      actual: { width: null, height: null, deviceScaleFactor: null },
      mismatchedFields: [],
    }
    expect(error?.message).toBe('viewport readback failed')
    expect(error?.viewportReadbackDiagnostic).toEqual(expectedDiagnostic)
    const output = harness.createFailureOutput(error)
    const record = harness.createFailureRecord({
      owner: { runNonce: 'owned-test-nonce' }, pageVerified: false, fixtureInjected: false,
      failureScreenshotAttempted: false, successScreenshots: [], actionLedger: [],
    }, error)
    expect(output.viewportReadbackDiagnostic).toEqual(expectedDiagnostic)
    expect(record.viewportReadbackDiagnostic).toEqual(expectedDiagnostic)
    expect(JSON.stringify({ output, record })).not.toContain('private-path')
  })

  it('executes the real Settings theme helper through a controlled physical select path', async () => {
    const select = installThemeSelectionFixture()
    const diagnostic: any = { events: { input: 0, change: 0, lastValue: null }, steps: [], timeoutFinal: null }
    const state = { cdp: createThemeSelectionCdp(select, diagnostic), actionLedger: [] as any[] }
    let error: any = null
    try {
      await harness.selectThemeThroughSettings(state, 'a')
    } catch (caught) {
      error = caught
    }

    const positiveSelect = installThemeSelectionFixture()
    const positiveDiagnostic: any = { events: { input: 0, change: 0, lastValue: null }, steps: [], timeoutFinal: null }
    const positiveCdp = createThemeSelectionCdp(positiveSelect, positiveDiagnostic)
    await sendRawThemeSelection(positiveCdp)

    expect(error?.message, 'physical theme-select diagnostic=' + JSON.stringify({
      actions: state.actionLedger,
      events: diagnostic.events,
      keyEvents: diagnostic.keyEvents,
      steps: diagnostic.steps.slice(0, 16),
      timeoutFinal: diagnostic.timeoutFinal,
      rawKeyControl: {
        value: positiveSelect.value,
        events: positiveDiagnostic.events,
        dataTheme: document.documentElement.getAttribute('data-theme'),
        dataThemePack: document.documentElement.getAttribute('data-theme-pack'),
      },
    })).toBeUndefined()
    expect(select.value).toBe('a')
    expect(diagnostic.events).toMatchObject({ input: 1, change: 1, lastValue: 'a' })
    expect(document.documentElement.getAttribute('data-theme')).toBe('a')
    expect(document.documentElement.getAttribute('data-theme-pack')).toBe('a')
  }, 15000)

  it('uses bounded physical Tab focus before selecting when the Settings theme mouse hit misses', async () => {
    const select = installThemeSelectionFixture({ mouseHit: false })
    const diagnostic: any = { events: { input: 0, change: 0, lastValue: null }, steps: [], timeoutFinal: null }
    const state: {
      cdp: ReturnType<typeof createThemeSelectionCdp>
      actionLedger: Array<Record<string, unknown>>
      themeSelectionDiagnostic: {
        mousePressedTarget?: string
        mouseReleasedTarget?: string
        focusControl?: {
          selectFocused: boolean
          tab: Array<{ activeElement: { tag: string; className: string } }>
        }
        timeoutFinal?: unknown
      }
    } = {
      cdp: createThemeSelectionCdp(select, diagnostic, { mouseHit: false, tabFocusSelectAfter: 2 }),
      actionLedger: [],
      themeSelectionDiagnostic: {},
    }

    let error: any = null
    try {
      await harness.selectThemeThroughSettings(state, 'a')
    } catch (caught) {
      error = caught
    }

    expect(error?.message, 'missed-hit Tab fallback diagnostic=' + JSON.stringify({
      error: error?.message || null,
      actions: state.actionLedger,
      events: diagnostic.events,
      keyEvents: diagnostic.keyEvents,
      focusControl: state.themeSelectionDiagnostic?.focusControl,
      timeoutFinal: state.themeSelectionDiagnostic?.timeoutFinal,
    })).toBeUndefined()
    expect(state.themeSelectionDiagnostic.mousePressedTarget).toBe('OTHER')
    expect(state.themeSelectionDiagnostic.mouseReleasedTarget).toBe('OTHER')
    expect(state.themeSelectionDiagnostic.focusControl).toMatchObject({ selectFocused: true })
    expect(state.themeSelectionDiagnostic.focusControl.tab).toHaveLength(2)
    expect(state.themeSelectionDiagnostic.focusControl.tab[0].activeElement).not.toMatchObject({ tag: 'SELECT', className: 'setting-select' })
    expect(state.themeSelectionDiagnostic.focusControl.tab[1].activeElement).toMatchObject({ tag: 'SELECT', className: 'setting-select' })
    expect(select.value).toBe('a')
    expect(diagnostic.events).toMatchObject({ input: 1, change: 1, lastValue: 'a' })
    expect(document.documentElement.getAttribute('data-theme')).toBe('a')
    expect(document.documentElement.getAttribute('data-theme-pack')).toBe('a')
  }, 15000)

  it('fails closed without sending selection keys when bounded Tab controls cannot focus the select', async () => {
    const select = installThemeSelectionFixture({ mouseHit: false })
    const diagnostic: any = { events: { input: 0, change: 0, lastValue: null }, steps: [], timeoutFinal: null }
    const state = {
      cdp: createThemeSelectionCdp(select, diagnostic, { mouseHit: false, tabFocusSelect: false }),
      actionLedger: [] as any[],
    }
    let error: any = null
    try {
      await harness.selectThemeThroughSettings(state, 'a')
    } catch (caught) {
      error = caught
    }

    expect(error?.message).toBe('Settings theme selector did not receive focus through bounded Tab fallback')
    expect(error?.themeSelectionDiagnostic).toMatchObject({
      selectRect: { x: 40, y: 20, width: 180, height: 32 },
      selectCenter: { x: 130, y: 36 },
      elementFromPoint: 'OTHER',
      mousePressedTarget: 'OTHER',
      mouseReleasedTarget: 'OTHER',
      lastKeyReceiver: 'BODY',
    })
    expect(error.themeSelectionDiagnostic.timeoutFinal).toMatchObject({
      value: 'auto', inputCount: 0, changeCount: 0, dataTheme: 'auto', dataThemePack: 'auto',
    })
    expect(error.themeSelectionDiagnostic.steps).toEqual(expect.arrayContaining([
      expect.objectContaining({ phase: 'mouse-pressed', activeElement: { tag: 'OTHER', className: '' }, elementFromPoint: 'OTHER' }),
      expect.objectContaining({ phase: 'mouse-released', activeElement: { tag: 'BODY', className: '' } }),
    ]))
    expect(error.themeSelectionDiagnostic.eventTrace).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'mousedown', target: 'OTHER' }),
      expect.objectContaining({ type: 'mouseup', target: 'OTHER' }),
      expect.objectContaining({ type: 'keydown', key: 'Tab', target: 'BODY' }),
    ]))

    const focusControl = error.themeSelectionDiagnostic.focusControl
    expect(focusControl.selectFocused).toBe(false)
    expect(focusControl.tab).toHaveLength(12)
    expect(focusControl.shiftTab).toHaveLength(2)
    expect(diagnostic.keyEvents.filter((event: any) => event.type === 'rawKeyDown')).toHaveLength(0)
    expect(state.actionLedger).toEqual([])
    expect(select.value).toBe('auto')
    expect(diagnostic.events).toMatchObject({ input: 0, change: 0 })
    expect(document.documentElement.getAttribute('data-theme')).toBe('auto')
    expect(document.documentElement.getAttribute('data-theme-pack')).toBe('auto')
  }, 15000)

  it('persists bounded theme-selection diagnostics and fails closed on unknown fields', () => {
    const unsafeError: any = new Error('Settings UI did not apply theme a')
    unsafeError.themeSelectionDiagnostic = {
      targetTheme: 'a',
      optionValues: [...THEME_SELECTION_VALUES, 'secret-user-value'],
      targetIndex: 6,
      selectRect: { x: 'secret-user-value', y: 1, width: 0, height: 2 },
      selectCenter: { x: Number.NaN, y: Number.POSITIVE_INFINITY },
      elementFromPoint: 'secret-user-value',
      mousePressedTarget: 'secret-user-value',
      mouseReleasedTarget: 'secret-user-value',
      lastKeyReceiver: 'secret-user-value',
      keyReceiverCount: 1000,
      eventTrace: [{ type: 'secret-user-value', key: 'secret-user-value', target: 'secret-user-value' }],
      focusControl: {
        tab: [{ activeElement: { tag: 'DIV', className: 'secret-user-class' } }],
        shiftTab: 'secret-user-value',
        selectFocused: 'yes',
        observationErrors: 100,
        eventTrace: [{ type: 'secret-user-value', key: 'secret-user-value', target: 'secret-user-value' }],
      },
      steps: Array.from({ length: 20 }, (_, index) => index === 0 ? {} : {
        phase: 'timeout-final',
        key: 'Enter',
        value: 'secret-user-value',
        activeElement: { tag: 'DIV', className: 'secret-user-class' },
        inputCount: -1,
        changeCount: 1000,
        lastEventValue: 'secret-user-value',
        dataTheme: 'secret-user-value',
        dataThemePack: 'secret-user-value',
      }),
      timeoutFinal: {},
      observationErrors: 100,
    }
    const state = {
      owner: { runNonce: 'fixture-run' },
      pageVerified: true,
      fixtureInjected: true,
      failureScreenshotAttempted: false,
      successScreenshots: [],
      actionLedger: [],
    }

    const record = harness.createFailureRecord(state, unsafeError, [])
    const output = harness.createFailureOutput(unsafeError)
    const diagnostic = record.themeSelectionDiagnostic

    expect(diagnostic.targetTheme).toBe('a')
    expect(diagnostic.optionValues).toEqual(THEME_SELECTION_VALUES)
    expect(diagnostic.selectRect).toBeNull()
    expect(diagnostic.selectCenter).toBeNull()
    expect(diagnostic.elementFromPoint).toBe('UNAVAILABLE')
    expect(diagnostic.mousePressedTarget).toBe('UNAVAILABLE')
    expect(diagnostic.mouseReleasedTarget).toBe('UNAVAILABLE')
    expect(diagnostic.lastKeyReceiver).toBe('UNAVAILABLE')
    expect(diagnostic.keyReceiverCount).toBe(32)
    expect(diagnostic.eventTrace).toEqual([{ type: 'unavailable', key: null, target: 'UNAVAILABLE' }])
    expect(diagnostic.focusControl).toMatchObject({
      selectFocused: false,
      observationErrors: 9,
      tab: [expect.objectContaining({ activeElement: { tag: 'OTHER', className: '' } })],
      shiftTab: [],
      eventTrace: [{ type: 'unavailable', key: null, target: 'UNAVAILABLE' }],
    })
    expect(diagnostic.steps).toHaveLength(16)
    expect(diagnostic.steps[0]).toEqual({
      phase: 'unknown', key: null, value: 'unavailable',
      selectRect: null,
      selectCenter: null,
      elementFromPoint: 'UNAVAILABLE',
      selectFocused: false,
      activeElement: { tag: 'OTHER', className: '' },
      mousePressedTarget: 'UNAVAILABLE',
      mouseReleasedTarget: 'UNAVAILABLE',
      lastKeyReceiver: 'UNAVAILABLE',
      keyReceiverCount: 0,
      inputCount: 0, changeCount: 0, lastEventValue: 'unavailable',
      dataTheme: 'unavailable', dataThemePack: 'unavailable',
    })
    expect(diagnostic.timeoutFinal.value).toBe('unavailable')
    expect(diagnostic.timeoutFinal.activeElement).toEqual({ tag: 'OTHER', className: '' })
    expect(diagnostic.observationErrors).toBe(9)
    expect(output.themeSelectionDiagnostic).toEqual(diagnostic)
    expect(JSON.stringify(diagnostic)).not.toContain('secret-user-value')
    expect(JSON.stringify(diagnostic)).not.toContain('secret-user-class')
  })

  it('classifies the exact launcher-child SystemRoot console host into owned cleanup proof', () => {
    vi.stubEnv('SystemRoot', 'C:\\Windows')
    const sample = ownedProcessSnapshot()
    const systemRoot = process.env.SystemRoot
    expect(systemRoot).toBeTruthy()
    const consoleHostPath = path.win32.join(systemRoot as string, 'System32', 'conhost.exe')
    const consoleHost = {
      ProcessId: 104,
      ParentProcessId: sample.owner.launcherPid,
      Name: 'conhost.exe',
      ExecutablePath: consoleHostPath,
      CommandLine: consoleHostPath + ' 0x4',
      CreationDate: '2026-09-21T05:15:41.000Z',
    }
    const proof = harness.proveOwnedProcessTree(
      sample.processes.concat([consoleHost]),
      sample.owner,
      { requireVite: true, requireElectron: true },
    )
    expect(proof.pids).toEqual([100, 101, 102, 103, 104])
    expect(proof.consoleHosts).toEqual([consoleHost])
  })

  it('classifies only the exact direct Vite esbuild service helper regardless of process order', () => {
    const sample = ownedProcessSnapshot()
    const esbuildPath = path.win32.join(sample.owner.appRoot, 'node_modules', '@esbuild', 'win32-x64', 'esbuild.exe')
    const esbuild = {
      ProcessId: 104,
      ParentProcessId: 101,
      Name: 'esbuild.exe',
      ExecutablePath: esbuildPath,
      CommandLine: '"' + esbuildPath + '" --service=0.21.5 --ping',
      CreationDate: '2026-09-21T05:15:40.000Z',
    }
    const helperBeforeVite = [sample.processes[0], esbuild, ...sample.processes.slice(1)]
    const proof = harness.proveOwnedProcessTree(
      helperBeforeVite,
      sample.owner,
      { requireVite: true, requireElectron: true },
    )

    expect(proof.esbuildHelpers).toEqual([esbuild])
    expect(proof.pids).toEqual(expect.arrayContaining([100, 101, 102, 103, 104]))
    expect(proof.pids).toHaveLength(5)
  })

  it('rejects esbuild lookalikes, incomplete identity, malformed service commands, and nested helpers', () => {
    const sample = ownedProcessSnapshot()
    const esbuildPath = path.win32.join(sample.owner.appRoot, 'node_modules', '@esbuild', 'win32-x64', 'esbuild.exe')
    const esbuild = {
      ProcessId: 104,
      ParentProcessId: 101,
      Name: 'esbuild.exe',
      ExecutablePath: esbuildPath,
      CommandLine: '"' + esbuildPath + '" --service=0.21.5 --ping',
      CreationDate: '2026-09-21T05:15:40.000Z',
    }
    const outsidePath = 'C:\\outside\\node_modules\\@esbuild\\win32-x64\\esbuild.exe'
    const wrongPackagePath = path.win32.join(sample.owner.appRoot, 'node_modules', 'esbuild', 'bin', 'esbuild.exe')
    const missingExecutablePath: any = { ...esbuild }
    const missingCommandLine: any = { ...esbuild }
    const missingCreationDate: any = { ...esbuild }
    delete missingExecutablePath.ExecutablePath
    delete missingCommandLine.CommandLine
    delete missingCreationDate.CreationDate

    const invalidHelpers = [
      { ...esbuild, ExecutablePath: outsidePath, CommandLine: '"' + outsidePath + '" --service=0.21.5 --ping' },
      { ...esbuild, ExecutablePath: wrongPackagePath, CommandLine: '"' + wrongPackagePath + '" --service=0.21.5 --ping' },
      { ...esbuild, ParentProcessId: sample.owner.launcherPid },
      missingExecutablePath,
      missingCommandLine,
      missingCreationDate,
      { ...esbuild, CommandLine: '"' + esbuildPath + '" --service=0.21.5 --version' },
    ]
    for (const invalidHelper of invalidHelpers) {
      expect(() => harness.proveOwnedProcessTree(
        sample.processes.concat([invalidHelper]),
        sample.owner,
        { requireVite: true, requireElectron: true },
      )).toThrow(/unexpected process identity/u)
    }

    const nestedParent = {
      ProcessId: 105,
      ParentProcessId: 101,
      Name: 'node.exe',
      ExecutablePath: sample.owner.nodeExecutable,
      CommandLine: '"' + sample.owner.nodeExecutable + '" nested-worker.js',
    }
    expect(() => harness.proveOwnedProcessTree(
      [sample.processes[0], { ...esbuild, ParentProcessId: nestedParent.ProcessId }, ...sample.processes.slice(1), nestedParent],
      sample.owner,
      { requireVite: true, requireElectron: true },
    )).toThrow(/unexpected process identity/u)

    expect(() => harness.proveOwnedProcessTree(
      sample.processes.concat([esbuild, { ...esbuild, ProcessId: 105 }]),
      sample.owner,
      { requireVite: true, requireElectron: true },
    )).toThrow(/ambiguous esbuild helper process identity/u)
  })

  it('proves the R14 nine-process tree identically with Electron children before or after main', () => {
    vi.stubEnv('SystemRoot', 'C:\\Windows')
    const sample = r14OwnedProcessSnapshot()
    const childrenBeforeMain = sample.baseProcesses.concat(sample.electronChildren, [sample.electronMain])
    const childrenAfterMain = sample.baseProcesses.concat([sample.electronMain], sample.electronChildren)
    const proofBeforeMain = harness.proveOwnedProcessTree(
      childrenBeforeMain,
      sample.owner,
      { requireVite: true, requireElectron: true },
    )
    const proofAfterMain = harness.proveOwnedProcessTree(
      childrenAfterMain,
      sample.owner,
      { requireVite: true, requireElectron: true },
    )

    expect(proofBeforeMain).toEqual(proofAfterMain)
    expect(proofBeforeMain.electronMain).toEqual([sample.electronMain])
    expect(proofBeforeMain.electronChildren).toEqual([...sample.electronChildren].sort((left, right) => left.ProcessId - right.ProcessId))
    expect(proofBeforeMain.esbuildHelpers).toEqual([sample.esbuildProcess])
    expect(proofBeforeMain.consoleHosts).toEqual([sample.consoleHostProcess])
    expect(proofBeforeMain.pids).toHaveLength(9)
    expect([...proofBeforeMain.pids].sort((left: number, right: number) => left - right)).toEqual(
      [46516, 73080, 28748, 39828, 25168, 61640, 68496, 40108, 72084].sort((left, right) => left - right),
    )
  })

  it('requires a direct untyped Electron main with complete owned app, profile, port, and process identity', () => {
    vi.stubEnv('SystemRoot', 'C:\\Windows')
    const sample = r14OwnedProcessSnapshot()
    const wrongProfile = path.win32.join(sample.sessionRoot, 'wrong-profile')
    const wrongAppRoot = path.win32.join(sample.sessionRoot, 'wrong-app')
    const outsideElectron = 'C:\\outside\\electron.exe'
    const invalidMains: any[] = [
      { ...sample.electronMain, ParentProcessId: sample.viteProcess.ProcessId },
      { ...sample.electronMain, CommandLine: sample.electronMain.CommandLine + ' --type=renderer' },
      { ...sample.electronMain, ExecutablePath: outsideElectron },
      { ...sample.electronMain, CommandLine: sample.electronMain.CommandLine.replace(sample.profile, wrongProfile) },
      { ...sample.electronMain, CommandLine: sample.electronMain.CommandLine.replace(sample.profile, sample.profile + '-stale') },
      { ...sample.electronMain, CommandLine: sample.electronMain.CommandLine.replace('--remote-debugging-port=49267', '--remote-debugging-port=49268') },
      { ...sample.electronMain, CommandLine: sample.electronMain.CommandLine.replace('"' + sample.owner.appRoot + '"', '"' + wrongAppRoot + '"') },
      { ...sample.electronMain, Name: 'not-electron.exe' },
    ]
    const missingCreationDate: any = { ...sample.electronMain }
    const missingExecutablePath: any = { ...sample.electronMain }
    const missingCommandLine: any = { ...sample.electronMain }
    delete missingCreationDate.CreationDate
    delete missingExecutablePath.ExecutablePath
    delete missingCommandLine.CommandLine
    invalidMains.push(missingCreationDate, missingExecutablePath, missingCommandLine)

    for (const invalidMain of invalidMains) {
      expect(() => harness.proveOwnedProcessTree(
        sample.baseProcesses.concat([invalidMain], sample.electronChildren),
        sample.owner,
        { requireVite: true, requireElectron: true },
      )).toThrow(/unexpected process identity|owned Electron main process is missing/u)
    }

    const secondMain = { ...sample.electronMain, ProcessId: 25169 }
    expect(() => harness.proveOwnedProcessTree(
      sample.baseProcesses.concat([sample.electronMain, secondMain], sample.electronChildren),
      sample.owner,
      { requireVite: true, requireElectron: true },
    )).toThrow(/ambiguous Vite or Electron process identity/u)
  })

  it('rejects orphaned, external, or incomplete Electron descendants', () => {
    vi.stubEnv('SystemRoot', 'C:\\Windows')
    const sample = r14OwnedProcessSnapshot()
    const orphanedChild = { ...sample.electronChildren[0], ParentProcessId: sample.owner.launcherPid }
    const externalChild = {
      ...sample.electronChildren[2],
      ExecutablePath: 'C:\\outside\\electron.exe',
      CommandLine: '"C:\\outside\\electron.exe" --type=renderer',
    }
    const electronDist = path.win32.join(sample.owner.appRoot, 'node_modules', 'electron', 'dist')
    const electronDistDirectory = { ...sample.electronChildren[1], Name: 'dist', ExecutablePath: electronDist }
    const missingChildCreationDate: any = { ...sample.electronChildren[1] }
    const missingChildCommandLine: any = { ...sample.electronChildren[1] }
    const mismatchedChildName = { ...sample.electronChildren[1], Name: 'other.exe' }
    delete missingChildCreationDate.CreationDate
    delete missingChildCommandLine.CommandLine

    for (const invalidChild of [orphanedChild, externalChild, electronDistDirectory, missingChildCreationDate, missingChildCommandLine, mismatchedChildName]) {
      expect(() => harness.proveOwnedProcessTree(
        sample.baseProcesses.concat([sample.electronMain, invalidChild]),
        sample.owner,
        { requireVite: true, requireElectron: true },
      )).toThrow(/unexpected process identity/u)
    }
  })

  it('proves only the launcher tree and exact Vite/Electron identities as owned cleanup PIDs', () => {
    const sample = ownedProcessSnapshot()
    const proof = harness.proveOwnedProcessTree(sample.processes, sample.owner, { requireVite: true, requireElectron: true })
    expect(proof.pids).toEqual([100, 101, 102, 103])
    const unexpected = sample.processes.concat([{
      ProcessId: 104,
      ParentProcessId: 100,
      Name: 'other.exe',
      ExecutablePath: 'C:\\Windows\\System32\\other.exe',
      CommandLine: 'other.exe',
    }])
    expect(() => harness.proveOwnedProcessTree(unexpected, sample.owner, { requireVite: true, requireElectron: true })).toThrow(/unexpected process identity/u)
  })

  it.each([undefined, '', 'relative-windows-root'])('refuses console-host identity with absent or invalid SystemRoot %s', (systemRoot) => {
    vi.stubEnv('SystemRoot', 'C:\\Windows')
    const sample = r14OwnedProcessSnapshot()
    // Positive control ensures failure below is attributable to the environment.
    expect(harness.proveOwnedProcessTree(sample.baseProcesses.concat([sample.electronMain], sample.electronChildren),
      sample.owner, { requireVite: true, requireElectron: true }).pids).toHaveLength(9)
    vi.stubEnv('SystemRoot', systemRoot)
    expect(() => harness.proveOwnedProcessTree(sample.baseProcesses.concat([sample.electronMain], sample.electronChildren),
      sample.owner, { requireVite: true, requireElectron: true })).toThrow(/unexpected process identity/u)
  })

  it('rejects console-host lookalikes, nested hosts, and missing cleanup identity', () => {
    vi.stubEnv('SystemRoot', 'C:\\Windows')
    const sample = ownedProcessSnapshot()
    const systemRoot = process.env.SystemRoot
    expect(systemRoot).toBeTruthy()
    const consoleHostPath = path.win32.join(systemRoot as string, 'System32', 'conhost.exe')
    const consoleHost = {
      ProcessId: 104,
      ParentProcessId: sample.owner.launcherPid,
      Name: 'conhost.exe',
      ExecutablePath: consoleHostPath,
      CommandLine: consoleHostPath + ' 0x4',
      CreationDate: '2026-09-21T05:15:41.000Z',
    }
    const invalidHosts = [
      { ...consoleHost, ExecutablePath: path.win32.join(systemRoot as string, 'Temp', 'conhost.exe') },
      { ...consoleHost, ParentProcessId: 101 },
      { ...consoleHost, CreationDate: '' },
      { ...consoleHost, CommandLine: '' },
    ]
    for (const invalidHost of invalidHosts) {
      expect(() => harness.proveOwnedProcessTree(
        sample.processes.concat([invalidHost]),
        sample.owner,
        { requireVite: true, requireElectron: true },
      )).toThrow(/unexpected process identity/u)
    }
  })

  it('rejects changed launcher identity and additional Vite or Electron roots', () => {
    const sample = ownedProcessSnapshot()
    expect(() => harness.proveOwnedProcessTree(
      sample.processes,
      { ...sample.owner, launcherPid: 999 },
      { requireVite: true, requireElectron: true },
    )).toThrow(/owned launcher PID is absent/u)

    const changedExecutable = sample.processes.map((item: any) =>
      item.ProcessId === sample.owner.launcherPid
        ? { ...item, ExecutablePath: path.win32.join(sample.owner.appRoot, 'node.exe') }
        : item)
    expect(() => harness.proveOwnedProcessTree(
      changedExecutable,
      sample.owner,
      { requireVite: true, requireElectron: true },
    )).toThrow(/launcher executable identity mismatch/u)

    const changedCommandLine = sample.processes.map((item: any) =>
      item.ProcessId === sample.owner.launcherPid
        ? { ...item, CommandLine: item.CommandLine.replace('--port 5173', '--port 5174') }
        : item)
    expect(() => harness.proveOwnedProcessTree(
      changedCommandLine,
      sample.owner,
      { requireVite: true, requireElectron: true },
    )).toThrow(/launcher command line does not match/u)

    for (const extraRoot of [
      { ...sample.processes[1], ProcessId: 104 },
      { ...sample.processes[2], ProcessId: 105 },
    ]) {
      expect(() => harness.proveOwnedProcessTree(
        sample.processes.concat([extraRoot]),
        sample.owner,
        { requireVite: true, requireElectron: true },
      )).toThrow(/ambiguous Vite or Electron process identity/u)
    }
  })

  it('checks decoded screenshot pixels and calculates WCAG text contrast', () => {
    const pngBytes = Buffer.from([
      137, 80, 78, 71, 13, 10, 26, 10,
      0, 0, 0, 13, 73, 72, 68, 82,
      0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0,
      31, 21, 196, 137,
      0, 0, 0, 13, 73, 68, 65, 84,
      8, 29, 99, 248, 207, 192, 240, 31, 0, 5, 0, 1, 255,
      137, 153, 61, 29,
      0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ])
    const image = harness.decodePngRgba(pngBytes)
    expect(image.width).toBe(1)
    expect(image.height).toBe(1)
    const red = harness.samplePngPixel(image, 0, 0)
    expect(red).toMatchObject({ r: 255, g: 0, b: 0, a: 255 })
    const black = harness.parseCssRgb('rgb(0, 0, 0)')
    expect(harness.contrastRatio(black, red)).toBeCloseTo(5.252, 3)
  })

  it('executes the serialized contrast scroll expression against a no-I/O fixture', async () => {
    const fixture = harness.FIXTURES[0]
    const text = { textContent: fixture.content }
    const target = {}
    const row = {
      querySelector: vi.fn((selector: string) => selector === '.message-text' ? text : (selector === '.message-title' ? target : null)),
    }
    const list = {
      scrollTop: 100,
      clientHeight: 100,
      scrollHeight: 400,
      getBoundingClientRect: () => ({ top: 100 }),
      querySelectorAll: () => [row],
    }
    let animationFrames = 0
    const document = {
      querySelector: (selector: string) => selector === '.message-list' ? list : null,
      createRange: () => ({
        selectNodeContents: vi.fn(),
        getClientRects: () => [{ top: 270, bottom: 290, left: 24, right: 150, width: 126, height: 20 }],
      }),
    }
    const position = await runInNewContext(
      harness.contrastTargetPositionExpression(fixture, 'title'),
      { document, requestAnimationFrame: (callback: () => void) => { animationFrames += 1; callback() } },
    )
    expect(position).toMatchObject({ scrollTop: 230, clientHeight: 100, scrollHeight: 400 })
    expect(animationFrames).toBe(2)
    expect(row.querySelector).toHaveBeenCalledWith('.message-title')
    expect(() => new Function(harness.measureExpression({ tab: [], shiftTab: [] }))).not.toThrow()
  })

  it('positions the exact tall fixture action area and restores the requested list scroll position', async () => {
    const fixture = harness.FIXTURES[2]
    const baselineScrollTop = 374.6667
    let listScrollTop = baselineScrollTop
    const rect = (left: number, top: number, width: number, height: number) => ({
      x: left, y: top, left, top, right: left + width, bottom: top + height, width, height,
    })
    const actions = {
      getBoundingClientRect: () => rect(57, 1191.1563 - (listScrollTop - baselineScrollTop), 511, 34),
    }
    const text = { textContent: fixture.content }
    const row = {
      querySelector: (selector: string) => selector === '.message-text' ? text
        : selector === '.message-actions' ? actions
          : null,
    }
    const list: any = {
      clientHeight: 489,
      scrollHeight: 1666,
      getBoundingClientRect: () => rect(20, 390, 757, 489),
      querySelectorAll: () => [row],
    }
    Object.defineProperty(list, 'scrollTop', {
      get: () => listScrollTop,
      set: (value) => { listScrollTop = value },
      configurable: true,
    })
    const context = {
      document: { querySelector: (selector: string) => selector === '.message-list' ? list : null },
      requestAnimationFrame: (callback: (time: number) => void) => { callback(0); return 1 },
    }
    const result = await runInNewContext(harness.fixtureActionsPositionExpression(fixture), context)
    expect(result).toMatchObject({ fixtureId: fixture.id, rowMatches: 1, beforeScrollTop: baselineScrollTop,
      clientHeight: 489, scrollHeight: 1666 })
    expect(result.scrollTop).toBeGreaterThan(baselineScrollTop)
    const restored = await runInNewContext(harness.restoreMessageListScrollExpression(baselineScrollTop), context)
    expect(restored.scrollTop).toBe(baselineScrollTop)
  })

  it('captures only a measured tall action segment and restores the original scroll through the controlled CDP seam', async () => {
    const { cell, evidence } = makeR37TallBubbleReachabilityEvidence()
    const fixture = harness.FIXTURES[2]
    const originalMeasurement = evidence.measurement
    const originalItem = originalMeasurement.items.find((item: any) => item.id === fixture.id)
    const actionMeasurement = JSON.parse(JSON.stringify(originalMeasurement))
    const actionItem = actionMeasurement.items.find((item: any) => item.id === fixture.id)
    const expectedAction = originalItem.tallReachability.actions
    actionMeasurement.list.scrollTop = 900
    Object.assign(actionItem, {
      itemRect: Object.assign({}, expectedAction.rowRect),
      actionsRect: Object.assign({}, expectedAction.actionsRect),
      buttonRects: expectedAction.buttonRects.map((rect: any) => Object.assign({}, rect)),
      buttonNames: expectedAction.buttonNames.slice(),
      buttonDisabled: expectedAction.buttonDisabled.slice(),
      buttonVisible: expectedAction.buttonVisible.slice(),
      buttonHitTargets: expectedAction.buttonHitTargets.slice(),
    })
    const positionExpression = harness.fixtureActionsPositionExpression(fixture)
    const measurementExpression = harness.measureExpression({ tab: [], shiftTab: [] })
    const restoreExpression = harness.restoreMessageListScrollExpression(originalMeasurement.list.scrollTop)
    const screenshot = makeSolidPng(cell.viewport.width, cell.viewport.height, [255, 255, 255, 255])
    const evaluate = vi.fn(async (expression: string) => {
      if (expression === positionExpression) return {
        fixtureId: fixture.id, rowMatches: 1,
        beforeScrollTop: originalMeasurement.list.scrollTop,
        scrollTop: actionMeasurement.list.scrollTop,
        clientHeight: actionMeasurement.list.clientHeight,
        scrollHeight: actionMeasurement.list.scrollHeight,
      }
      if (expression === measurementExpression) return actionMeasurement
      if (expression === restoreExpression) return { scrollTop: originalMeasurement.list.scrollTop }
      throw new Error('unexpected controlled CDP expression')
    })
    const state: any = {
      cdp: {
        evaluate,
        send: vi.fn(async (method: string) => {
          if (method !== 'Page.captureScreenshot') throw new Error('unexpected controlled CDP command')
          return { data: screenshot.toString('base64') }
        }),
      },
      layout: { evidence: 'memory-only-tall-action-capture' },
      capturedKeys: new Set<string>(),
      successScreenshots: [],
    }
    const writerSpy = vi.spyOn(runnerFs, 'writeFileSync').mockImplementation(() => undefined)
    try {
      const result = await harness.captureTallFixtureActionsEvidence(state, cell, fixture, originalMeasurement)
      expect(result).toMatchObject({ fixtureId: fixture.id, visible: true,
        viewport: { width: cell.viewport.width, height: cell.viewport.height },
        listScrollTop: actionMeasurement.list.scrollTop,
        buttonNames: ['标为已读', '复制消息', '删除消息'],
        buttonVisible: [true, true, true], buttonHitTargets: [true, true, true],
      })
      expect(result.screenshotSha256).toMatch(/^[A-F0-9]{64}$/u)
      expect(state.successScreenshots).toEqual([result.screenshot])
      expect(writerSpy).toHaveBeenCalledTimes(1)
      expect(evaluate).toHaveBeenCalledWith(restoreExpression, 20000)
    } finally {
      writerSpy.mockRestore()
    }
  })

  it('runs supplemental contrast positioning, remeasurement, PNG sampling, source binding, and scroll restoration', async () => {
    const focusTrace = { tab: [], shiftTab: [] }
    const cell = visualCell(800)
    const png = makeSolidPng(cell.viewport.width, cell.viewport.height, [255, 255, 255, 255])
    const positionedTargets = new Set<string>()
    const positionEvents: Array<{ fixtureId: string, kind: string }> = []
    const measurementEvents: Array<{ fixtureId: string, scrollTop: number }> = []
    const titleVisibilityEvents: Array<{ fixtureId: string, visible: boolean }> = []
    const screenshotEvents: string[] = []
    const writes: string[] = []
    let currentFixtureId = ''
    let screenshotTarget: { fixtureId: string, kind: string } | null = null
    const list: any = {
      scrollTop: 0,
      clientHeight: cell.viewport.height,
      scrollHeight: cell.viewport.height * 2,
      getBoundingClientRect: () => ({ top: 0, left: 0, right: cell.viewport.width, bottom: cell.viewport.height,
        width: cell.viewport.width, height: cell.viewport.height }),
      querySelectorAll: () => rows,
    }
    const rows = harness.FIXTURES.map((fixture: any, index: number) => ({
      querySelector: (selector: string) => {
        const textBySelector: Record<string, string> = {
          '.message-text': fixture.content,
          '.message-title': fixture.title,
          'time.message-time': fixture.timestamp,
          '.message-status-label': '未读',
        }
        return Object.prototype.hasOwnProperty.call(textBySelector, selector)
          ? { textContent: textBySelector[selector], fixtureId: fixture.id, kind: selector === '.message-title' ? 'title'
            : selector === '.message-text' ? 'body' : selector === 'time.message-time' ? 'time' : 'status-label' }
          : null
      },
      scrollIntoView: () => {
        currentFixtureId = fixture.id
        list.scrollTop = 100 + index * 100
      },
    }))
    const document = {
      querySelector: (selector: string) => selector === '.message-list' ? list : null,
      createRange: () => {
        let selected: any = null
        return {
          selectNodeContents: (element: any) => { selected = element },
          getClientRects: () => [{ top: 1100, bottom: 1120, left: 10, right: 190, width: 180, height: 20, fixtureId: selected?.fixtureId }],
        }
      },
    }
    const vmContext = { document, requestAnimationFrame: (callback: (time: number) => void) => { callback(0); return 1 } }
    const state: any = {
      cdp: {
        evaluate: vi.fn(async (expression: string) => {
          if (expression === harness.measureExpression(focusTrace)) {
            const fixture = harness.FIXTURES.find((candidate: any) => candidate.id === currentFixtureId)
            if (!fixture) throw new Error('fixture was not positioned before the controlled measurement')
            measurementEvents.push({ fixtureId: fixture.id, scrollTop: list.scrollTop })
            const item = {
              id: fixture.id,
              contrastTargets: CONTRAST_TARGET_KINDS.map((kind: string, index: number) => {
                const visible = !(fixture.id === harness.FIXTURES[0].id && kind === 'title' && !positionedTargets.has(fixture.id + ':' + kind))
                if (kind === 'title') titleVisibilityEvents.push({ fixtureId: fixture.id, visible })
                const top = kind === 'title' && visible && positionedTargets.has(fixture.id + ':' + kind) ? 420 : 240 + index * 24
                return {
                  fixtureId: fixture.id,
                  kind,
                  foreground: 'rgb(0, 0, 0)',
                  samplePoint: { x: 20 + index, y: 400 + index },
                  textRect: { left: 24, top, right: 220, bottom: top + 20, width: 196, height: 20 },
                  textPoint: { x: 30, y: top + 10 },
                  visible,
                }
              }),
            }
            return { list: {
              scrollTop: list.scrollTop, clientHeight: list.clientHeight, scrollHeight: list.scrollHeight,
              rect: { left: 0, top: 0, right: cell.viewport.width, bottom: cell.viewport.height,
                width: cell.viewport.width, height: cell.viewport.height },
            }, items: [item] }
          }
          for (const fixture of harness.FIXTURES) {
            for (const kind of CONTRAST_TARGET_KINDS) {
              if (expression !== harness.contrastTargetPositionExpression(fixture, kind)) continue
              positionEvents.push({ fixtureId: fixture.id, kind })
              const result = await runInNewContext(expression, vmContext)
              positionedTargets.add(fixture.id + ':' + kind)
              screenshotTarget = { fixtureId: fixture.id, kind }
              return result
            }
          }
          return runInNewContext(expression, vmContext)
        }),
        send: vi.fn(async (method: string) => {
          if (method !== 'Page.captureScreenshot') throw new Error('unexpected CDP send in the controlled capture')
          screenshotEvents.push(screenshotTarget
            ? screenshotTarget.fixtureId + ':' + screenshotTarget.kind + ':' + list.scrollTop
            : currentFixtureId + ':visible')
          screenshotTarget = null
          return { data: png.toString('base64') }
        }),
      },
      layout: { evidence: 'memory-only-contrast-capture' },
      capturedKeys: new Set<string>(),
      successScreenshots: [],
    }
    const writerSpy = vi.spyOn(runnerFs, 'writeFileSync').mockImplementation((filePath: string) => { writes.push(filePath) })
    try {
      const result = await harness.captureContrastEvidenceForCell(state, cell, focusTrace, { list: { scrollTop: 0 } })
      const titleSample = result.contrast.find((sample: any) => sample.fixtureId === harness.FIXTURES[0].id && sample.kind === 'title')
      const titleScreenshot = result.screenshots.find((shot: any) => shot.fixtureId === harness.FIXTURES[0].id && shot.kinds.includes('title'))
      expect(positionEvents).toEqual([{ fixtureId: harness.FIXTURES[0].id, kind: 'title' }])
      expect(measurementEvents.filter((event) => event.fixtureId === harness.FIXTURES[0].id)).toHaveLength(2)
      const firstFixtureMeasurements = measurementEvents.filter((event) => event.fixtureId === harness.FIXTURES[0].id)
      expect(titleVisibilityEvents.filter((event) => event.fixtureId === harness.FIXTURES[0].id).map((event) => event.visible)).toEqual([false, true])
      expect(firstFixtureMeasurements[1].scrollTop).toBeGreaterThan(firstFixtureMeasurements[0].scrollTop)
      expect(screenshotEvents).toContain(harness.FIXTURES[0].id + ':title:' + firstFixtureMeasurements[1].scrollTop)
      expect(titleScreenshot).toBeDefined()
      expect(titleSample).toBeDefined()
      expect(titleSample).toMatchObject({ threshold: 4.5, pass: true, source: {
        captureMode: 'text-target-viewport', screenshot: titleScreenshot.file, screenshotSha256: titleScreenshot.sha256,
        viewport: { width: cell.viewport.width, height: cell.viewport.height },
        listScrollTop: firstFixtureMeasurements[1].scrollTop,
      } })
      expect(result.contrast).toHaveLength(12)
      expect(list.scrollTop).toBe(0)
      expect(writes).toHaveLength(result.screenshots.length)
      expect(writerSpy).toHaveBeenCalledTimes(result.screenshots.length)
    } finally {
      writerSpy.mockRestore()
    }
  })

  it('samples all twelve nested item targets and records the screenshot source for each sample', () => {
    const samples = harness.sampleContrastEvidence(
      makeContrastMeasurement(),
      makeOnePixelPng([255, 0, 0, 255]),
      { width: 1, height: 1 },
      makeContrastSource(),
    )
    expect(samples).toHaveLength(12)
    expect(samples.map((sample: any) => sample.fixtureId + ':' + sample.kind).sort()).toEqual(
      harness.FIXTURES.flatMap((fixture: any) => CONTRAST_TARGET_KINDS.map((kind) => fixture.id + ':' + kind)).sort(),
    )
    expect(samples.every((sample: any) => sample.source.screenshot === 'contrast-fixture.png' &&
      /^[A-F0-9]{64}$/u.test(sample.source.screenshotSha256) && sample.threshold === 4.5 && sample.pass === true)).toBe(true)
  })

  it('rejects a missing nested text target instead of treating it as empty or passing evidence', () => {
    const measurement = makeContrastMeasurement()
    measurement.items[1].contrastTargets = []
    expect(() => harness.sampleContrastEvidence(
      measurement,
      makeOnePixelPng([255, 0, 0, 255]),
      { width: 1, height: 1 },
      makeContrastSource(),
    )).toThrow(/contrast target/u)
  })

  it('keeps the 4.5:1 threshold and rejects a real below-threshold sample in visual evidence', () => {
    const measurement = makeContrastMeasurement()
    const item = measurement.items[0]
    for (const target of item.contrastTargets) target.foreground = 'rgb(255, 0, 0)'
    const samples = harness.sampleContrastEvidence(
      { items: [item] },
      makeOnePixelPng([255, 0, 0, 255]),
      { width: 1, height: 1 },
      makeContrastSource('low-contrast.png'),
    )
    expect(samples).toHaveLength(4)
    expect(samples.every((sample: any) => sample.ratio === 1 && sample.threshold === 4.5 && sample.pass === false)).toBe(true)
    const evidence = makeVisualEvidence(visualCell())
    evidence.measurement.items[0].contrastSamples = samples
    expect(() => harness.assertVisualEvidence(evidence, visualCell())).toThrow(/contrast evidence is incomplete or below 4\.5:1/u)
  })

  it('rejects offscreen, out-of-bounds, transparent, unparsable, and wrong-size contrast evidence', () => {
    const png = makeOnePixelPng([255, 0, 0, 255])
    const measurement = makeContrastMeasurement()
    const firstItem = measurement.items[0]
    firstItem.contrastTargets[0].samplePoint.x = 1
    expect(() => harness.sampleContrastEvidence(
      { items: [firstItem] }, png, { width: 1, height: 1 }, makeContrastSource(),
    )).toThrow(/outside the screenshot/u)

    firstItem.contrastTargets[0].samplePoint.x = 0
    firstItem.contrastTargets[0].visible = false
    expect(() => harness.sampleContrastEvidence(
      { items: [firstItem] }, png, { width: 1, height: 1 }, makeContrastSource(),
    )).toThrow(/not fully visible/u)

    firstItem.contrastTargets[0].visible = true
    firstItem.contrastTargets[0].foreground = 'rgba(0, 0, 0, 0)'
    expect(() => harness.sampleContrastEvidence(
      { items: [firstItem] }, png, { width: 1, height: 1 }, makeContrastSource(),
    )).toThrow(/opaque foreground/u)

    firstItem.contrastTargets[0].foreground = 'color(display-p3 0 0 0)'
    expect(() => harness.sampleContrastEvidence(
      { items: [firstItem] }, png, { width: 1, height: 1 }, makeContrastSource(),
    )).toThrow(/opaque foreground/u)

    firstItem.contrastTargets[0].foreground = 'rgb(0, 0, 0)'
    expect(() => harness.sampleContrastEvidence(
      { items: [firstItem] }, makeOnePixelPng([255, 0, 0, 0]), { width: 1, height: 1 }, makeContrastSource(),
    )).toThrow(/not opaque/u)
    expect(() => harness.sampleContrastEvidence(
      { items: [firstItem] }, png, { width: 2, height: 1 }, makeContrastSource(),
    )).toThrow(/do not match/u)
  })
})

function createControlledMarkReadTarget(options: any = {}) {
  const fixture = harness.FIXTURES[0]
  const timeline: string[] = []
  const listBounds = { left: 40, top: 100, right: 440, bottom: 300, width: 400, height: 200 }
  const viewport = { width: 800, height: 600 }
  const targetDocumentTop = Number.isFinite(options.targetDocumentTop) ? options.targetDocumentTop : 20
  const buttonWidth = Number.isFinite(options.buttonWidth) ? options.buttonWidth : 80
  const buttonHeight = Number.isFinite(options.buttonHeight) ? options.buttonHeight : 36
  let currentScrollTop = Number.isFinite(options.initialScrollTop) ? options.initialScrollTop : 650
  let currentScrollLeft = 0
  let markedRead = false
  let pressedTarget = false
  let clickCount = 0

  const rect = (left: number, top: number, width: number, height: number) => ({
    x: left, y: top, left, top, right: left + width, bottom: top + height, width, height,
  })
  const buttonRect = () => rect(100 - currentScrollLeft, listBounds.top + targetDocumentTop - currentScrollTop, buttonWidth, buttonHeight)
  const rowRect = () => rect(60 - currentScrollLeft, listBounds.top + targetDocumentTop - currentScrollTop - 48, 360, 112)
  const text = { textContent: fixture.content }
  const button: any = {
    disabled: false,
    getClientRects: () => [buttonRect()],
    getBoundingClientRect: buttonRect,
    contains: (candidate: any) => candidate === button,
    getAttribute: () => null,
  }
  const row: any = {
    getClientRects: () => [rowRect()],
    getBoundingClientRect: rowRect,
    querySelector: (selector: string) => selector === '.message-text' ? text
      : selector === '.action-mark-read' ? button : null,
  }
  const list: any = {
    clientHeight: 200,
    scrollHeight: 1200,
    clientWidth: 400,
    scrollWidth: 400,
    getBoundingClientRect: () => listBounds,
    querySelectorAll: () => [row],
  }
  Object.defineProperties(list, {
    scrollTop: {
      configurable: true,
      get: () => currentScrollTop,
      set: (value: number) => {
        if (options.recordScroll !== false) timeline.push('list-scroll')
        if (options.allowScroll !== false) currentScrollTop = Math.min(1000, Math.max(0, Number(value)))
      },
    },
    scrollLeft: {
      configurable: true,
      get: () => currentScrollLeft,
      set: (value: number) => {
        if (options.recordScroll !== false) timeline.push('list-scroll')
        if (options.allowScroll !== false) currentScrollLeft = Math.min(0, Math.max(0, Number(value)))
      },
    },
  })
  const root: any = {
    querySelector: (selector: string) => selector === '.message-list' ? list : null,
    querySelectorAll: (selector: string) => selector === '.message-list > .message-item' ? [row] : [],
  }
  const overlay = { tagName: 'DIV', className: 'blocking-overlay' }
  const hitTest = (x: number, y: number) => {
    timeline.push('hit-test')
    const bounds = buttonRect()
    const inViewport = x >= 0 && x < viewport.width && y >= 0 && y < viewport.height
    const inButton = x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom
    return options.covered !== true && inViewport && inButton ? button : overlay
  }
  const document: any = {
    querySelector: (selector: string) => selector === '.message-center-view' ? root : null,
    elementFromPoint: hitTest,
  }
  const vmContext = {
    document,
    window: { innerWidth: viewport.width, innerHeight: viewport.height },
    requestAnimationFrame: (callback: (time: number) => void) => {
      timeline.push('raf')
      callback(0)
      return timeline.length
    },
  }
  const state: any = { actionLedger: [], markReadTargetDiagnostic: null }
  const send = vi.fn(async (method: string, params: any) => {
    if (method !== 'Input.dispatchMouseEvent') throw new Error('unexpected controlled CDP method: ' + method)
    timeline.push('cdp:' + params.type)
    if (params.type === 'mousePressed') pressedTarget = button.contains(hitTest(params.x, params.y))
    if (params.type === 'mouseReleased') {
      const releaseHit = hitTest(params.x, params.y)
      if (pressedTarget && button.contains(releaseHit)) {
        markedRead = true
        clickCount += 1
        timeline.push('button-click')
      }
      pressedTarget = false
    }
    return {}
  })
  state.cdp = {
    evaluate: async (expression: string) => {
      if (/function browserMarkReadTarget/u.test(expression)) {
        timeline.push('target-evaluate')
        return await runInNewContext(expression, vmContext)
      }
      timeline.push('read-action-state')
      return markedRead ? { summaryCount: 2, uiUnreadCount: 2 } : { summaryCount: 3, uiUnreadCount: 3 }
    },
    send,
  }
  return {
    fixture,
    state,
    list,
    row,
    button,
    timeline,
    send,
    listBounds,
    initialButtonRect: buttonRect(),
    get scrollTop() { return currentScrollTop },
    get clickCount() { return clickCount },
    get markedRead() { return markedRead },
  }
}

async function runControlledMarkReadAttempt(state: any) {
  vi.useFakeTimers()
  try {
    const pending = harness.clickMarkReadOnce(state, harness.FIXTURES[0]).then(
      () => ({ error: null }),
      (error: Error) => ({ error }),
    )
    await vi.advanceTimersByTimeAsync(8000)
    return await pending
  } finally {
    vi.useRealTimers()
  }
}

function createControlledMarkReadSequenceOps(controlled: any) {
  const timeline = controlled.timeline
  return {
    verifyOwnedPage: async () => { timeline.push('verify-page'); return { verified: true } },
    injectFixtures: async () => { timeline.push('inject-fixtures') },
    reloadPage: async () => { timeline.push('reload') },
    waitForReloadedReadiness: async () => { timeline.push('wait-readiness') },
    routeToMessages: async () => { timeline.push('messages') },
    readFixtureState: async () => { timeline.push('read-fixtures'); return makeImportedState() },
    openSettings: async () => { timeline.push('settings') },
    selectThemeThroughSettings: async (theme: string) => { timeline.push('select-theme-' + theme) },
    verifyTheme: async (theme: string) => { timeline.push('verify-theme-' + theme) },
    setViewport: async (viewport: any) => { timeline.push('viewport-' + viewport.width) },
    positionList: async (point: any) => {
      const scrollTop = point.kind === 'initial' ? 0 : point.id === 'long' ? 500 : 12
      controlled.list.scrollTop = scrollTop
      timeline.push('position-' + point.id)
      return { scrollTop, clientHeight: controlled.list.clientHeight, scrollHeight: controlled.list.scrollHeight }
    },
    captureFocusForFirstCell: async (cell: any) => {
      if (cell.point.id !== 'initial') return { tab: [], shiftTab: [] }
      timeline.push('focus-trace-after-position')
      controlled.list.scrollTop = 936
      return { tab: [{ accessibleName: '标为已读' }], shiftTab: [{ tag: 'button' }] }
    },
    captureCell: async (cell: any) => {
      timeline.push('capture-' + cell.theme + '-' + cell.viewport.width + '-' + cell.point.id)
      const evidenceScrollTop = cell.point.kind === 'initial' ? 0 : cell.point.id === 'long' ? 500 : 12
      return makeVisualEvidence(cell, { listScrollTop: evidenceScrollTop })
    },
    captureActionState: async (phase: string) => { timeline.push('action-state-' + phase) },
    readActionState: async () => {
      timeline.push(controlled.markedRead ? 'read-after' : 'read-before')
      return makeActionState(controlled.markedRead)
    },
    markReadOnce: async (fixture: any) => {
      timeline.push('mark-read-' + fixture.id)
      await harness.clickMarkReadOnce(controlled.state, fixture)
    },
    verifyActionLedger: async () => {
      timeline.push('verify-action-ledger')
      expect(controlled.state.actionLedger.filter((item: any) => item.action === 'mark-read')).toHaveLength(1)
    },
  }
}

async function runControlledMarkReadSequence(ops: any) {
  vi.useFakeTimers()
  try {
    const pending = harness.runVisualSequence(ops).then(
      (result: any) => ({ result, error: null }),
      (error: Error) => ({ result: null, error }),
    )
    await vi.advanceTimersByTimeAsync(8000)
    return await pending
  } finally {
    vi.useRealTimers()
  }
}

describe('Message Center physical mark-read target admission', () => {
  it('allows the r41 0.615px bottom clip when visible area and a real hit are sufficient', async () => {
    const controlled = createControlledMarkReadTarget({
      initialScrollTop: 650,
      targetDocumentTop: 1166.615,
      buttonWidth: 91.333,
      buttonHeight: 34,
    })

    const attempt = await runControlledMarkReadAttempt(controlled.state)

    expect(attempt.error).toBeNull()
    expect(controlled.markedRead).toBe(true)
    expect(controlled.clickCount).toBe(1)
    expect(controlled.state.actionLedger).toEqual([{ action: 'mark-read', id: controlled.fixture.id }])
    expect(controlled.state.markReadTargetDiagnostic.withinVisibleIntersection).toBe(false)
    expect(controlled.state.markReadTargetDiagnostic.buttonRect.width).toBeCloseTo(91.333, 3)
    expect(controlled.state.markReadTargetDiagnostic.buttonRect.height).toBe(34)
    expect(controlled.state.markReadTargetDiagnostic.buttonRect.bottom - controlled.state.markReadTargetDiagnostic.intersectionRect.bottom).toBeCloseTo(0.615, 3)
    expect(controlled.state.markReadTargetDiagnostic.visibleButtonRect.height).toBeCloseTo(33.385, 3)
    expect(controlled.state.markReadTargetDiagnostic.visibleWidthRatio).toBeCloseTo(1, 5)
    expect(controlled.state.markReadTargetDiagnostic.visibleHeightRatio).toBeCloseTo(33.385 / 34, 5)
    expect(controlled.state.markReadTargetDiagnostic.sufficientVisibleArea).toBe(true)
    expect(controlled.state.markReadTargetDiagnostic.hitSamples).toHaveLength(5)
    expect(controlled.state.markReadTargetDiagnostic.targetHit).toBe(true)
    expect(controlled.state.markReadTargetDiagnostic.chosenPoint).toEqual({
      x: controlled.state.markReadTargetDiagnostic.x,
      y: controlled.state.markReadTargetDiagnostic.y,
    })
    expect(controlled.send.mock.calls.filter(([, params]: any[]) => params.type === 'mouseMoved')).toHaveLength(1)
    expect(controlled.send.mock.calls.filter(([, params]: any[]) => params.type === 'mousePressed')).toHaveLength(1)
    expect(controlled.send.mock.calls.filter(([, params]: any[]) => params.type === 'mouseReleased')).toHaveLength(1)
  })

  it('rejects a 26-percent bottom clip even when the center point still hits', async () => {
    const controlled = createControlledMarkReadTarget({
      initialScrollTop: 650,
      targetDocumentTop: 1175,
      buttonWidth: 91.333,
      buttonHeight: 34,
    })

    const attempt = await runControlledMarkReadAttempt(controlled.state)

    expect(attempt.error?.message).toMatch(/not physically clickable/u)
    expect(controlled.state.actionLedger).toEqual([])
    expect(controlled.send).not.toHaveBeenCalled()
    expect(controlled.clickCount).toBe(0)
    const diagnostic = controlled.state.markReadTargetDiagnostic
    expect(diagnostic.buttonRect.bottom - diagnostic.intersectionRect.bottom).toBeGreaterThan(diagnostic.buttonRect.height * 0.25)
    expect(diagnostic.visibleButtonRect.height).toBe(25)
    expect(diagnostic.visibleWidthRatio).toBeCloseTo(1, 5)
    expect(diagnostic.visibleHeightRatio).toBeCloseTo(25 / 34, 5)
    expect(diagnostic.sufficientVisibleArea).toBe(false)
    expect(diagnostic.hitSamples[0]).toMatchObject({ targetHit: true, inVisibleIntersection: true })
    expect(diagnostic.targetHit).toBe(true)
    expect(diagnostic.hitSamples).toHaveLength(5)
    expect(diagnostic.chosenPoint).toEqual({ x: diagnostic.x, y: diagnostic.y })
    expect(JSON.stringify(diagnostic)).not.toContain(controlled.fixture.content)
  })

  it('runs the r40 order: last long sample leaves short offscreen, then repositions and clicks once', async () => {
    const controlled = createControlledMarkReadTarget({ initialScrollTop: 0, recordScroll: false })
    const result = await runControlledMarkReadSequence(createControlledMarkReadSequenceOps(controlled))

    expect(result.error).toBeNull()
    expect(result.result.status).toBe('visual-evidence-captured')
    expect(result.result.matrixCells).toBe(9)
    expect(result.result.snapshots).toHaveLength(45)
    expect(controlled.state.markReadTargetDiagnostic).toMatchObject({
      fixtureId: controlled.fixture.id,
      scrollBefore: { top: 500 },
      scrollAfter: { top: 20 },
      stable: true,
      withinVisibleIntersection: true,
      targetHit: true,
    })
    expect(controlled.clickCount).toBe(1)
    expect(controlled.state.actionLedger).toEqual([{ action: 'mark-read', id: controlled.fixture.id }])
    const lastLongSample = controlled.timeline.indexOf('capture-d-1440-long')
    const beforeState = controlled.timeline.indexOf('action-state-before')
    const markRead = controlled.timeline.indexOf('mark-read-' + controlled.fixture.id)
    const click = controlled.timeline.indexOf('cdp:mouseMoved')
    expect(lastLongSample).toBeGreaterThanOrEqual(0)
    expect(lastLongSample).toBeLessThan(beforeState)
    expect(beforeState).toBeLessThan(markRead)
    expect(markRead).toBeLessThan(click)
  })

  it('scrolls the exact short fixture back into view after the last long sample, then clicks once', async () => {
    const controlled = createControlledMarkReadTarget()
    controlled.timeline.push('last-long-message-sample')
    expect(controlled.row.getClientRects()).toHaveLength(1)
    expect(controlled.button.getClientRects()).toHaveLength(1)
    expect(controlled.initialButtonRect.top).toBeLessThan(controlled.listBounds.top)

    const attempt = await runControlledMarkReadAttempt(controlled.state)

    expect(attempt.error).toBeNull()
    expect(controlled.scrollTop).toBe(20)
    expect(controlled.clickCount).toBe(1)
    expect(controlled.state.actionLedger).toEqual([{ action: 'mark-read', id: controlled.fixture.id }])
    expect(controlled.state.markReadTargetDiagnostic).toMatchObject({
      fixtureId: controlled.fixture.id,
      stable: true,
      withinVisibleIntersection: true,
      targetHit: true,
    })
    const diagnostic = controlled.state.markReadTargetDiagnostic
    expect(diagnostic.buttonRect.width).toBeGreaterThan(0)
    expect(diagnostic.buttonRect.height).toBeGreaterThan(0)
    expect(diagnostic.buttonRect.left).toBeGreaterThanOrEqual(diagnostic.intersectionRect.left)
    expect(diagnostic.buttonRect.right).toBeLessThanOrEqual(diagnostic.intersectionRect.right)
    expect(diagnostic.buttonRect.top).toBeGreaterThanOrEqual(diagnostic.intersectionRect.top)
    expect(diagnostic.buttonRect.bottom).toBeLessThanOrEqual(diagnostic.intersectionRect.bottom)
    expect(diagnostic.hitSamples.some((sample: any) => sample.targetHit)).toBe(true)
    expect(controlled.send.mock.calls.filter(([, params]: any[]) => params.type === 'mousePressed')).toHaveLength(1)
    expect(controlled.send.mock.calls.filter(([, params]: any[]) => params.type === 'mouseReleased')).toHaveLength(1)
    const clickStart = controlled.timeline.indexOf('cdp:mouseMoved')
    const scroll = controlled.timeline.indexOf('list-scroll')
    const hitBeforeClick = controlled.timeline.slice(0, clickStart).lastIndexOf('hit-test')
    expect(scroll).toBeGreaterThanOrEqual(0)
    expect(scroll).toBeLessThan(clickStart)
    expect(hitBeforeClick).toBeGreaterThan(scroll)
  })

  it('rejects nonzero layout rects that remain outside the list viewport without CDP input', async () => {
    const controlled = createControlledMarkReadTarget({ allowScroll: false })
    expect(controlled.row.getClientRects()).toHaveLength(1)
    expect(controlled.button.getClientRects()).toHaveLength(1)
    expect(controlled.initialButtonRect.bottom).toBeLessThan(controlled.listBounds.top)

    const attempt = await runControlledMarkReadAttempt(controlled.state)

    expect(attempt.error?.message).toMatch(/not physically clickable/u)
    expect(controlled.state.actionLedger).toEqual([])
    expect(controlled.send).not.toHaveBeenCalled()
    expect(controlled.state.markReadTargetDiagnostic).toMatchObject({
      rowVisible: true,
      buttonVisible: true,
      withinVisibleIntersection: false,
      targetHit: false,
    })
  })

  it('rejects an in-view button covered at every sample point without CDP input', async () => {
    const controlled = createControlledMarkReadTarget({ covered: true, initialScrollTop: 20 })

    const attempt = await runControlledMarkReadAttempt(controlled.state)

    expect(attempt.error?.message).toMatch(/not physically clickable/u)
    expect(controlled.state.actionLedger).toEqual([])
    expect(controlled.send).not.toHaveBeenCalled()
    expect(controlled.state.markReadTargetDiagnostic).toMatchObject({
      withinVisibleIntersection: true,
      targetHit: false,
    })
    expect(controlled.state.markReadTargetDiagnostic.hitSamples.every((sample: any) => !sample.targetHit)).toBe(true)
  })
})

describe('Message Center route readiness', () => {
  const createVisibleView = (className: string) => ({
    render: () => h('div', {
      class: className,
      ref: (element: HTMLElement | null) => {
        if (!element) return
        Object.defineProperty(element, 'getBoundingClientRect', {
          configurable: true,
          value: () => ({ width: 900, height: 700, top: 0, left: 0, right: 900, bottom: 700 }),
        })
        Object.defineProperty(element, 'getClientRects', { configurable: true, value: () => [{}] })
      },
    }),
  })

  const createDispatchFixture = async (options: {
    blockHashWrite?: boolean,
    keepHomeForMessages?: boolean,
    bootOverlayDuringNavigation?: boolean,
    afterDispatchReturn?: () => void,
  } = {}) => {
    const originalHref = window.location.href
    const originalHistoryState = window.history.state
    window.history.replaceState(null, '', window.location.pathname + '#/')

    const mainSurface = document.createElement('div')
    mainSurface.className = 'grm-desktop-frame__main-surface'
    mainSurface.style.display = 'block'
    mainSurface.style.visibility = 'visible'
    mainSurface.style.opacity = '1'
    Object.defineProperty(mainSurface, 'getBoundingClientRect', {
      value: () => ({ width: 900, height: 700, top: 0, left: 0, right: 900, bottom: 700 }),
    })
    Object.defineProperty(mainSurface, 'getClientRects', { value: () => [{}] })
    const routeHost = document.createElement('div')
    mainSurface.append(routeHost)
    const bootOverlay = options.bootOverlayDuringNavigation ? document.createElement('div') : null
    if (bootOverlay) {
      bootOverlay.className = 'grm-desktop-boot-overlay'
      mainSurface.append(bootOverlay)
    }
    document.body.append(mainSurface)

    const routeEvents: string[] = []
    const homeView = createVisibleView('home-view')
    const router = createRouter({
      history: createWebHashHistory(),
      routes: [
        { path: '/', name: 'home', component: homeView },
        {
          path: '/messages',
          name: 'messages',
          component: options.keepHomeForMessages ? homeView : createVisibleView('message-center-view'),
        },
        { path: '/settings', name: 'settings', component: createVisibleView('settings-content') },
      ],
    })
    router.afterEach((to) => {
      if (to.name && to.name !== 'home') {
        window.dispatchEvent(new CustomEvent('route-changed', { detail: { routeName: to.name } }))
      }
    })
    const onRouteChanged = (event: Event) => {
      routeEvents.push(String((event as CustomEvent).detail?.routeName ?? 'other'))
    }
    window.addEventListener('route-changed', onRouteChanged)
    const app = createApp({ render: () => h(RouterView) })
    app.use(router)
    app.mount(routeHost)

    const dispatchReceipt: any = {
      attempted: false,
      returnedHashClass: 'unavailable',
      exactTargetAtReturn: false,
      firstObservedHashClass: 'unavailable',
    }
    const classifyHash = (value: unknown) => value === '#/messages'
      ? 'target'
      : value === '#/' ? 'canonical_root' : typeof value === 'string' ? 'other' : 'unavailable'
    const cdp = {
      evaluate: async (expression: string) => {
        const isRouteExpression = expression.includes('location.hash = hash')
        let routeLocation: Location | object = window.location
        if (options.blockHashWrite && isRouteExpression) {
          routeLocation = new Proxy(window.location, {
            get: (target, property) => {
              const value = Reflect.get(target, property, target)
              return typeof value === 'function' ? value.bind(target) : value
            },
            set: (target, property, value) => property === 'hash'
              ? true
              : Reflect.set(target, property, value, target),
          })
        }
        const result = await runInNewContext(expression, {
          window,
          document,
          location: routeLocation,
          history: window.history,
          URL,
          PopStateEvent: window.PopStateEvent,
          CustomEvent: window.CustomEvent,
          requestAnimationFrame: window.requestAnimationFrame.bind(window),
          getComputedStyle: window.getComputedStyle.bind(window),
          MutationObserver,
          performance,
        })
        if (isRouteExpression) {
          dispatchReceipt.attempted = true
          dispatchReceipt.returnedHashClass = classifyHash(result && result.hash)
          dispatchReceipt.exactTargetAtReturn = result && result.hash === '#/messages'
          options.afterDispatchReturn?.()
        } else if (expression.includes('"snapshot"') && dispatchReceipt.firstObservedHashClass === 'unavailable') {
          dispatchReceipt.firstObservedHashClass = classifyHash(window.location.hash)
        }
        return result
      },
    }
    const stopAfterOneObservation = async (predicate: () => Promise<unknown>, waitOptions: any) => {
      const result = await predicate()
      if (result) return result
      throw new Error(waitOptions.message)
    }
    await router.isReady()
    await nextTick()

    return {
      app,
      cdp,
      dispatchReceipt,
      routeEvents,
      routeHost,
      bootOverlay,
      stopAfterOneObservation,
      dispose: () => {
        app.unmount()
        window.removeEventListener('route-changed', onRouteChanged)
        mainSurface.remove()
        window.history.replaceState(originalHistoryState, '', originalHref)
      },
    }
  }

  it('navigates through Vue Router hash history and waits for the messages component', async () => {
    const originalHref = window.location.href
    const originalHistoryState = window.history.state
    window.history.replaceState(null, '', window.location.pathname + '#/')
    const nativeEventOrder: string[] = []
    const popStateBeforeDispatchReturn: string[] = []
    const nonHomeRouteChanges: string[] = []
    let routeExpressionReturned = false
    const onPopState = () => {
      nativeEventOrder.push('popstate')
      if (!routeExpressionReturned) popStateBeforeDispatchReturn.push('popstate')
    }
    const onHashChange = () => nativeEventOrder.push('hashchange')
    window.addEventListener('popstate', onPopState)
    window.addEventListener('hashchange', onHashChange)

    const mainSurface = document.createElement('div')
    mainSurface.className = 'grm-desktop-frame__main-surface'
    mainSurface.style.display = 'block'
    mainSurface.style.visibility = 'visible'
    mainSurface.style.opacity = '1'
    Object.defineProperty(mainSurface, 'getBoundingClientRect', {
      value: () => ({ width: 900, height: 700, top: 0, left: 0, right: 900, bottom: 700 }),
    })
    Object.defineProperty(mainSurface, 'getClientRects', { value: () => [{}] })
    const routeHost = document.createElement('div')
    mainSurface.append(routeHost)
    document.body.append(mainSurface)

    const router = createRouter({
      history: createWebHashHistory(),
      routes: [
        { path: '/', name: 'home', component: createVisibleView('home-view') },
        {
          path: '/messages',
          name: 'messages',
          component: async () => createVisibleView('message-center-view'),
        },
        {
          path: '/settings',
          name: 'settings',
          component: async () => createVisibleView('settings-content'),
        },
      ],
    })
    router.afterEach((to) => {
      if (to.name && to.name !== 'home') {
        nonHomeRouteChanges.push(String(to.name))
        window.dispatchEvent(new CustomEvent('route-changed', { detail: { routeName: to.name } }))
      }
    })
    const app = createApp({ render: () => h(RouterView) })
    app.use(router)
    app.mount(routeHost)

    const cdp = {
      evaluate: async (expression: string) => {
        const result = await runInNewContext(expression, {
          window,
          document,
          location: window.location,
          history: window.history,
          URL,
          PopStateEvent: window.PopStateEvent,
          CustomEvent: window.CustomEvent,
          requestAnimationFrame: window.requestAnimationFrame.bind(window),
          getComputedStyle: window.getComputedStyle.bind(window),
          MutationObserver,
          performance,
        })
        if (expression.includes('location.hash = hash')) routeExpressionReturned = true
        return result
      },
    }
    const waitOptions: any[] = []
    const waitForOneReadinessObservation = async (predicate: () => Promise<unknown>, options: any) => {
      waitOptions.push(options)
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const result = await predicate()
        if (result) return result
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      throw new Error(options.message)
    }

    try {
      await router.isReady()
      await nextTick()
      let navigationError: unknown
      let navigationResult: any
      try {
        navigationResult = await harness.navigateToHash({ cdp }, '#/messages', waitForOneReadinessObservation)
      } catch (error) {
        navigationError = error
      }

      expect(navigationError).toBeUndefined()
      expect(waitOptions).toEqual([{
        timeoutMs: 15000,
        intervalMs: 200,
        message: 'route did not become ready: #/messages',
      }])
      expect(router.currentRoute.value).toMatchObject({ name: 'messages', path: '/messages' })
      expect(document.querySelector('.message-center-view')).not.toBeNull()
      expect(nativeEventOrder).toContain('popstate')
      expect(popStateBeforeDispatchReturn).toEqual(['popstate'])
      expect(nonHomeRouteChanges).toEqual(['messages'])
      expect(window.location.hash).toBe('#/messages')
      expect(navigationResult.routeDispatch).toEqual({
        attempted: true,
        returnedHashClass: 'target',
        exactTargetAtReturn: true,
        firstObservedHashClass: 'target',
      })
    } finally {
      app.unmount()
      window.removeEventListener('popstate', onPopState)
      window.removeEventListener('hashchange', onHashChange)
      mainSurface.remove()
      window.history.replaceState(originalHistoryState, '', originalHref)
    }
  })

  it('does not treat a route event as a RouterView DOM commit while the homepage remains visible', async () => {
    const originalHref = window.location.href
    const originalHistoryState = window.history.state
    window.history.replaceState(null, '', window.location.pathname + '#/')

    const mainSurface = document.createElement('div')
    mainSurface.className = 'grm-desktop-frame__main-surface'
    mainSurface.style.display = 'block'
    mainSurface.style.visibility = 'visible'
    mainSurface.style.opacity = '1'
    Object.defineProperty(mainSurface, 'getBoundingClientRect', {
      value: () => ({ width: 900, height: 700, top: 0, left: 0, right: 900, bottom: 700 }),
    })
    Object.defineProperty(mainSurface, 'getClientRects', { value: () => [{}] })
    const routeHost = document.createElement('div')
    mainSurface.append(routeHost)
    document.body.append(mainSurface)

    const homeView = createVisibleView('home-view')
    const router = createRouter({
      history: createWebHashHistory(),
      routes: [
        { path: '/', name: 'home', component: homeView },
        // Keep RouterView on the homepage to reproduce an afterEach event without a target-page DOM commit.
        { path: '/messages', name: 'messages', component: homeView },
      ],
    })
    router.afterEach((to) => {
      if (to.name && to.name !== 'home') {
        window.dispatchEvent(new CustomEvent('route-changed', { detail: { routeName: to.name } }))
      }
    })
    const routeEvents: string[] = []
    const onRouteChanged = (event: Event) => {
      routeEvents.push(String((event as CustomEvent).detail?.routeName ?? 'other'))
    }
    window.addEventListener('route-changed', onRouteChanged)
    const app = createApp({ render: () => h(RouterView) })
    app.use(router)
    app.mount(routeHost)

    const cdp = {
      evaluate: (expression: string) => runInNewContext(expression, {
        window,
        document,
        location: window.location,
        history: window.history,
        URL,
        PopStateEvent: window.PopStateEvent,
        CustomEvent: window.CustomEvent,
        requestAnimationFrame: window.requestAnimationFrame.bind(window),
        getComputedStyle: window.getComputedStyle.bind(window),
      }),
    }
    const stopAfterFirstObservation = async (predicate: () => Promise<unknown>, options: any) => {
      const result = await predicate()
      if (result) return result
      throw new Error(options.message)
    }

    try {
      await router.isReady()
      await nextTick()
      let navigationError: any
      try {
        await harness.navigateToHash({ cdp }, '#/messages', stopAfterFirstObservation)
      } catch (error) {
        navigationError = error
      }

      expect(window.location.hash).toBe('#/messages')
      expect(routeEvents).toEqual(['messages'])
      expect(router.currentRoute.value).toMatchObject({ name: 'messages', path: '/messages' })
      expect(document.querySelector('.home-view')).not.toBeNull()
      expect(document.querySelector('.message-center-view')).toBeNull()
      expect(navigationError?.routeReadinessDiagnostic).toMatchObject({
        exactTargetHash: true,
        routeEventObserved: true,
        routeEventName: 'messages',
        routeEventPath: '/messages',
        targetSelectorPresent: false,
        visiblePageIdentity: 'home',
        domCommitted: false,
        failureKind: 'route_event_only',
      })
      expect(navigationError?.routeReadinessDiagnostic.routeToDomTimeline).toEqual(expect.arrayContaining([
        expect.objectContaining({ stage: 'dispatch-return' }),
        expect.objectContaining({ stage: 'first-observation' }),
        expect.objectContaining({ stage: 'final-timeout' }),
      ]))
    } finally {
      app.unmount()
      window.removeEventListener('route-changed', onRouteChanged)
      mainSurface.remove()
      window.history.replaceState(originalHistoryState, '', originalHref)
    }
  })

  it('records a bounded route-to-DOM timeline across dispatch, loading, route event, and commit', async () => {
    const fixture = await createDispatchFixture({ keepHomeForMessages: true, bootOverlayDuringNavigation: true })
    let navigationError: any
    let navigationResult: any
    const waitForControlledCommit = async (predicate: () => Promise<unknown>, waitOptions: any) => {
      const initial = await predicate()
      if (initial) return initial
      fixture.bootOverlay?.remove()
      const messageRoot = document.createElement('div')
      messageRoot.className = 'message-center-view'
      messageRoot.style.display = 'block'
      messageRoot.style.visibility = 'visible'
      messageRoot.style.opacity = '1'
      Object.defineProperty(messageRoot, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({ width: 900, height: 700, top: 0, left: 0, right: 900, bottom: 700 }),
      })
      Object.defineProperty(messageRoot, 'getClientRects', { configurable: true, value: () => [{}] })
      fixture.routeHost.replaceChildren(messageRoot)
      await new Promise((resolve) => setTimeout(resolve, 0))
      const committed = await predicate()
      if (committed) return committed
      throw new Error(waitOptions.message)
    }

    try {
      navigationResult = await harness.navigateToHash({ cdp: fixture.cdp }, '#/messages', waitForControlledCommit)
    } catch (error) {
      navigationError = error
    }

    try {
      expect(navigationError).toBeUndefined()
      expect(navigationResult.failureKind).toBe('ready')
      const timeline = navigationResult.routeToDomTimeline
      expect(timeline.length).toBeGreaterThanOrEqual(4)
      expect(timeline.length).toBeLessThanOrEqual(harness.ROUTE_TO_DOM_TIMELINE_MAX_ENTRIES)
      expect(timeline.map((entry: any) => entry.stage)).toEqual(expect.arrayContaining([
        'dispatch-return', 'first-observation', 'route-event', 'final-success',
      ]))
      const first = timeline.find((entry: any) => entry.stage === 'first-observation')
      expect(first).toMatchObject({
        hashClass: 'target',
        routeEventName: 'messages',
        routeEventObserved: true,
        homeRootCount: 1,
        messageRootCount: 0,
        loading: true,
        bootOverlayPresent: true,
        visiblePageIdentity: 'home',
        domCommitted: false,
      })
      const final = timeline.find((entry: any) => entry.stage === 'final-success')
      expect(final).toMatchObject({
        hashClass: 'target',
        routeEventName: 'messages',
        messageRootCount: 1,
        loading: false,
        bootOverlayPresent: false,
        visiblePageIdentity: 'messages',
        domCommitted: true,
      })
      for (const entry of timeline) {
        expect(Object.keys(entry).sort()).toEqual([
          'atMs', 'bootOverlayPresent', 'domCommitted', 'hashClass', 'homeRootCount',
          'loading', 'messageRootCount', 'readyState', 'routeEventName',
          'routeEventObserved', 'stage', 'visiblePageIdentity',
        ].sort())
        expect(entry.atMs).toBeGreaterThanOrEqual(0)
      }
    } finally {
      fixture.dispose()
    }
  })

  it('classifies a target hash that is restored to the canonical root before the first observation', async () => {
    const fixture = await createDispatchFixture({
      afterDispatchReturn: () => window.history.replaceState(null, '', window.location.pathname + '#/'),
    })
    let navigationError: any
    try {
      await harness.navigateToHash({ cdp: fixture.cdp }, '#/messages', fixture.stopAfterOneObservation)
    } catch (error) {
      navigationError = error
    }

    try {
      expect(fixture.dispatchReceipt).toEqual({
        attempted: true,
        returnedHashClass: 'target',
        exactTargetAtReturn: true,
        firstObservedHashClass: 'canonical_root',
      })
      expect(navigationError?.routeReadinessDiagnostic).toMatchObject({
        hashState: 'unchanged',
        targetSelectorPresent: true,
        visiblePageIdentity: 'messages',
        domCommitted: true,
        failureKind: 'hash_write_reverted',
        routeDispatch: fixture.dispatchReceipt,
      })
    } finally {
      fixture.dispose()
    }
  })

  it('classifies the route expression returning the canonical root when its hash write is not applied', async () => {
    const fixture = await createDispatchFixture({ blockHashWrite: true })
    let navigationError: any
    try {
      await harness.navigateToHash({ cdp: fixture.cdp }, '#/messages', fixture.stopAfterOneObservation)
    } catch (error) {
      navigationError = error
    }

    try {
      expect(fixture.dispatchReceipt).toEqual({
        attempted: true,
        returnedHashClass: 'canonical_root',
        exactTargetAtReturn: false,
        firstObservedHashClass: 'canonical_root',
      })
      expect(fixture.routeEvents).toEqual([])
      expect(navigationError?.routeReadinessDiagnostic).toMatchObject({
        hashState: 'unchanged',
        visiblePageIdentity: 'home',
        domCommitted: false,
        failureKind: 'hash_write_not_applied',
        routeDispatch: fixture.dispatchReceipt,
      })
    } finally {
      fixture.dispose()
    }
  })

  it('keeps route event observation separate from the committed RouterView page', async () => {
    const fixture = await createDispatchFixture({ keepHomeForMessages: true })
    let navigationError: any
    try {
      await harness.navigateToHash({ cdp: fixture.cdp }, '#/messages', fixture.stopAfterOneObservation)
    } catch (error) {
      navigationError = error
    }

    try {
      expect(fixture.routeEvents).toEqual(['messages'])
      expect(navigationError?.routeReadinessDiagnostic).toMatchObject({
        routeEventObserved: true,
        targetSelectorPresent: false,
        visiblePageIdentity: 'home',
        domCommitted: false,
        failureKind: 'route_event_only',
      })
    } finally {
      fixture.dispose()
    }
  })

  it('keeps existing dispatch classification ahead of the route-to-DOM timeline', async () => {
    const cases = [
      {
        options: { afterDispatchReturn: () => window.history.replaceState(null, '', window.location.pathname + '#/') },
        failureKind: 'hash_write_reverted',
        hashClass: 'canonical_root',
      },
      {
        options: { blockHashWrite: true },
        failureKind: 'hash_write_not_applied',
        hashClass: 'canonical_root',
      },
    ]

    for (const item of cases) {
      const fixture = await createDispatchFixture(item.options)
      let navigationError: any
      try {
        await harness.navigateToHash({ cdp: fixture.cdp }, '#/messages', fixture.stopAfterOneObservation)
      } catch (error) {
        navigationError = error
      }

      try {
        const diagnostic = navigationError?.routeReadinessDiagnostic
        expect(diagnostic).toMatchObject({ failureKind: item.failureKind, hashState: 'unchanged' })
        expect(diagnostic.routeToDomTimeline).toEqual(expect.arrayContaining([
          expect.objectContaining({ stage: 'dispatch-return', hashClass: item.hashClass }),
          expect.objectContaining({ stage: 'first-observation' }),
          expect.objectContaining({ stage: 'final-timeout' }),
        ]))
        expect(diagnostic.routeToDomTimeline.length).toBeLessThanOrEqual(harness.ROUTE_TO_DOM_TIMELINE_MAX_ENTRIES)
      } finally {
        fixture.dispose()
      }
    }
  })

  it('classifies route readiness failures without retaining unbounded route or location text', () => {
    const readySnapshot: any = {
      observerAvailable: true,
      target: 'messages',
      pageLocation: { origin: 'approved', pathname: 'root', hash: 'approved_internal', query: 'empty', credentials: 'absent', hrefLength: 40 },
      hashState: 'target',
      exactTargetHash: true,
      readyState: 'complete',
      app: { bootOverlayPresent: false, mainSurfacePresent: true, mainSurfaceVisible: true },
      routeEventName: 'messages',
      routeEventPath: '/messages',
      routeEventObserved: true,
      targetSelectorPresent: true,
      visiblePageIdentity: 'messages',
      domCommitted: true,
      runtimeErrorCategories: [],
      runtimeErrorsTruncated: false,
    }
    const cases = [
      {
        snapshot: { ...readySnapshot, hashState: 'unchanged', exactTargetHash: false, routeEventName: 'unavailable', routeEventPath: 'unavailable', routeEventObserved: false, targetSelectorPresent: false, visiblePageIdentity: 'home', domCommitted: false },
        expected: 'hash_unchanged',
      },
      {
        snapshot: { ...readySnapshot, routeEventName: 'unavailable', routeEventPath: 'unavailable', routeEventObserved: false, targetSelectorPresent: false, visiblePageIdentity: 'home', domCommitted: false },
        expected: 'homepage_still_visible',
      },
      {
        snapshot: { ...readySnapshot, routeEventName: 'unavailable', routeEventPath: 'unavailable', routeEventObserved: false, targetSelectorPresent: false, visiblePageIdentity: 'none', domCommitted: false, runtimeErrorCategories: ['dynamic_import_failed'] },
        expected: 'component_load_or_render_error',
      },
      {
        snapshot: { ...readySnapshot, routeEventName: 'unavailable', routeEventPath: 'unavailable', routeEventObserved: false, targetSelectorPresent: false, visiblePageIdentity: 'none', domCommitted: false },
        expected: 'selector_missing',
      },
      {
        snapshot: { ...readySnapshot, routeEventObserved: true, targetSelectorPresent: false, visiblePageIdentity: 'other', domCommitted: true },
        expected: 'route_event_only',
      },
      {
        snapshot: { ...readySnapshot, routeEventName: 'unavailable', routeEventPath: 'unavailable', routeEventObserved: false, targetSelectorPresent: true, visiblePageIdentity: 'home', domCommitted: false },
        expected: 'homepage_still_visible',
      },
      {
        snapshot: { ...readySnapshot, targetSelectorPresent: true, visiblePageIdentity: 'home', domCommitted: false },
        expected: 'route_event_only',
      },
      {
        snapshot: { ...readySnapshot, app: { ...readySnapshot.app, bootOverlayPresent: true } },
        expected: 'app_not_ready',
      },
      {
        snapshot: { ...readySnapshot, readyState: 'interactive' },
        expected: 'document_not_complete',
      },
    ]

    for (const item of cases) {
      const diagnostic = harness.createRouteReadinessDiagnostic(item.snapshot, '#/messages')
      expect(diagnostic.failureKind).toBe(item.expected)
      expect(diagnostic.domCommitted).toBe(
        diagnostic.targetSelectorPresent && diagnostic.visiblePageIdentity === diagnostic.target,
      )
      expect(['home', 'messages', 'settings', 'other', 'none']).toContain(diagnostic.visiblePageIdentity)
    }
    expect(harness.createRouteReadinessDiagnostic(readySnapshot, '#/messages').failureKind).toBe('ready')

    const unsafe = harness.createRouteReadinessDiagnostic({
      ...readySnapshot,
      routeEventName: 'https://alice:password@example.test/private?token=secret',
      routeEventPath: 'C:\\Users\\Private?credential=hidden',
      visiblePageIdentity: 'https://alice:password@example.test/private?token=secret',
      pageLocation: { origin: 'https://alice:password@example.test', pathname: '/private', hash: '#/private?token=secret', query: 'token=secret', credentials: 'alice:password', hrefLength: 99 },
      runtimeErrorCategories: ['console_error', 'https://example.test/private?token=secret'],
    }, '#/messages', undefined, {
      attempted: true,
      returnedHashClass: 'https://alice:password@example.test/private?token=secret',
      exactTargetAtReturn: true,
      firstObservedHashClass: '#/private?credential=hidden',
    })
    expect(unsafe.routeEventName).toBe('unavailable')
    expect(unsafe.routeEventPath).toBe('unavailable')
    expect(unsafe.visiblePageIdentity).toBe('none')
    expect(unsafe.pageLocation).toMatchObject({ origin: 'unavailable', pathname: 'unavailable', hash: 'unavailable', query: 'unavailable', credentials: 'unavailable' })
    expect(unsafe.runtimeErrorCategories).toEqual(['console_error'])
    expect(unsafe.routeDispatch).toEqual({
      attempted: true,
      returnedHashClass: 'unavailable',
      exactTargetAtReturn: false,
      firstObservedHashClass: 'unavailable',
    })
    const collectStringValues = (value: any): string[] => {
      if (typeof value === 'string') return [value]
      if (Array.isArray(value)) return value.flatMap(collectStringValues)
      if (value && typeof value === 'object') return Object.values(value).flatMap(collectStringValues)
      return []
    }
    expect(collectStringValues(unsafe).join('\n')).not.toMatch(/alice|password|private|token|secret|credential|example\.test/iu)
  })

  it('captures only bounded Runtime error categories and detaches its CDP listener', () => {
    const socket = new EventEmitter()
    const collector = harness.createRouteRuntimeErrorCollector(socket)
    const send = (method: string, params: any) => socket.emit('message', Buffer.from(JSON.stringify({ method, params })))
    send('Runtime.exceptionThrown', {
      exceptionDetails: {
        text: 'Uncaught (in promise)',
        exception: { description: 'Failed to fetch dynamically imported module: https://alice:secret@example.test/chunk.js?token=private' },
      },
    })
    send('Runtime.consoleAPICalled', {
      type: 'error',
      args: [{ description: 'console failure for https://example.test/private?secret=1' }],
    })
    collector.record('unhandled_rejection')
    collector.record('observation_failed')
    collector.record('runtime_exception')

    expect(collector.snapshot()).toEqual({
      categories: ['dynamic_import_failed', 'console_error', 'unhandled_rejection', 'observation_failed'],
      truncated: true,
    })
    expect(JSON.stringify(collector.snapshot())).not.toMatch(/alice|secret|private|token|example\.test|chunk\.js/iu)
    collector.dispose()
    send('Runtime.exceptionThrown', { exceptionDetails: { text: 'after dispose' } })
    expect(collector.snapshot().categories).toEqual(['dynamic_import_failed', 'console_error', 'unhandled_rejection', 'observation_failed'])
  })

  it('normalizes the route-to-DOM timeline to 16 safe fields and preserves it in failures', () => {
    const rawTimeline = Array.from({ length: 20 }, (_, index) => ({
      atMs: index,
      stage: index === 0 ? 'dispatch-return' : index === 1 ? 'first-observation' : index === 19 ? 'final-timeout' : 'state-change',
      hashClass: 'target',
      routeEventName: index === 2 ? 'https://alice:password@example.test/private?token=secret' : 'messages',
      routeEventObserved: true,
      homeRootCount: 0,
      messageRootCount: 1,
      loading: false,
      bootOverlayPresent: false,
      readyState: 'complete',
      visiblePageIdentity: 'messages',
      domCommitted: true,
      unsafe: 'C:\\Users\\Private?credential=hidden',
    }))
    const routeDiagnostic = harness.createRouteReadinessDiagnostic({
      observerAvailable: true,
      target: 'messages',
      pageLocation: { origin: 'approved', pathname: 'root', hash: 'approved_internal', query: 'empty', credentials: 'absent', hrefLength: 40 },
      hashState: 'target',
      exactTargetHash: true,
      readyState: 'complete',
      app: { bootOverlayPresent: false, mainSurfacePresent: true, mainSurfaceVisible: true },
      routeEventName: 'messages',
      routeEventPath: '/messages',
      routeEventObserved: true,
      targetSelectorPresent: false,
      visiblePageIdentity: 'home',
      domCommitted: false,
      runtimeErrorCategories: [],
      routeToDomTimeline: rawTimeline,
    }, '#/messages')
    expect(routeDiagnostic.routeToDomTimeline).toHaveLength(16)
    expect(routeDiagnostic.routeToDomTimelineTruncated).toBe(true)
    expect(routeDiagnostic.routeToDomTimeline[2].routeEventName).toBe('unavailable')
    expect(JSON.stringify(routeDiagnostic)).not.toMatch(/alice|password|private|token|secret|example\.test/iu)
    expect(Object.keys(routeDiagnostic.routeToDomTimeline[0]).sort()).toEqual([
      'atMs', 'bootOverlayPresent', 'domCommitted', 'hashClass', 'homeRootCount',
      'loading', 'messageRootCount', 'readyState', 'routeEventName',
      'routeEventObserved', 'stage', 'visiblePageIdentity',
    ].sort())

    const error: any = new Error('route did not become ready: #/messages')
    error.routeReadinessDiagnostic = routeDiagnostic
    const state = {
      owner: { runNonce: 'stub-run-nonce' },
      pageVerified: false,
      fixtureInjected: false,
      failureScreenshotAttempted: false,
      successScreenshots: [],
      actionLedger: [],
    }
    const record = harness.createFailureRecord(state, error, [])
    const output = JSON.parse(JSON.stringify(harness.createFailureOutput(error)))
    expect(record.routeReadinessDiagnostic.routeToDomTimeline).toEqual(output.routeReadinessDiagnostic.routeToDomTimeline)
    expect(record.routeReadinessDiagnostic.routeToDomTimelineTruncated).toBe(true)
  })

  it('persists the sanitized route diagnostic in both failure outputs', () => {
    const dispatchReceipt = {
      attempted: true,
      returnedHashClass: 'target',
      exactTargetAtReturn: true,
      firstObservedHashClass: 'canonical_root',
    }
    const routeDiagnostic = harness.createRouteReadinessDiagnostic({
      observerAvailable: true,
      target: 'messages',
      pageLocation: { origin: 'approved', pathname: 'root', hash: 'approved_internal', query: 'empty', credentials: 'absent', hrefLength: 40 },
      hashState: 'target',
      exactTargetHash: true,
      readyState: 'complete',
      app: { bootOverlayPresent: false, mainSurfacePresent: true, mainSurfaceVisible: true },
      routeEventName: 'messages',
      routeEventPath: '/messages',
      routeEventObserved: true,
      targetSelectorPresent: true,
      visiblePageIdentity: 'messages',
      domCommitted: true,
      runtimeErrorCategories: [],
    }, '#/messages', undefined, dispatchReceipt)
    const error: any = new Error('route did not become ready: #/messages')
    error.routeReadinessDiagnostic = routeDiagnostic
    const state = {
      owner: { runNonce: 'stub-run-nonce' },
      pageVerified: false,
      fixtureInjected: false,
      failureScreenshotAttempted: false,
      successScreenshots: [],
      actionLedger: [],
    }

    const record = harness.createFailureRecord(state, error, [])
    const output = JSON.parse(JSON.stringify(harness.createFailureOutput(error)))
    expect(record.routeReadinessDiagnostic).toMatchObject({
      failureKind: 'hash_write_reverted',
      exactTargetHash: true,
      routeEventName: 'messages',
      routeEventPath: '/messages',
      routeEventObserved: true,
      targetSelectorPresent: true,
      visiblePageIdentity: 'messages',
      domCommitted: true,
      routeDispatch: dispatchReceipt,
    })
    expect(output.routeReadinessDiagnostic).toEqual(record.routeReadinessDiagnostic)
  })

  it('keeps route-event-only compatibility for missing and invalid dispatch receipts', () => {
    const snapshot = {
      observerAvailable: true,
      target: 'messages',
      pageLocation: { origin: 'approved', pathname: 'root', hash: 'approved_internal', query: 'empty', credentials: 'absent', hrefLength: 40 },
      hashState: 'target',
      exactTargetHash: true,
      readyState: 'complete',
      app: { bootOverlayPresent: false, mainSurfacePresent: true, mainSurfaceVisible: true },
      routeEventName: 'messages',
      routeEventPath: '/messages',
      routeEventObserved: true,
      targetSelectorPresent: false,
      visiblePageIdentity: 'home',
      domCommitted: false,
      runtimeErrorCategories: [],
    }
    const expectedDispatch = {
      attempted: false,
      returnedHashClass: 'unavailable',
      exactTargetAtReturn: false,
      firstObservedHashClass: 'unavailable',
    }
    const invalidDispatch = {
      attempted: 'yes',
      returnedHashClass: 'https://alice:password@example.test/private?token=secret',
      exactTargetAtReturn: true,
      firstObservedHashClass: '#/private?credential=hidden',
    }
    const collectStringValues = (value: any): string[] => {
      if (typeof value === 'string') return [value]
      if (Array.isArray(value)) return value.flatMap(collectStringValues)
      if (value && typeof value === 'object') return Object.values(value).flatMap(collectStringValues)
      return []
    }
    const state = {
      owner: { runNonce: 'stub-run-nonce' },
      pageVerified: false,
      fixtureInjected: false,
      failureScreenshotAttempted: false,
      successScreenshots: [],
      actionLedger: [],
    }

    for (const routeDispatch of [undefined, invalidDispatch]) {
      const routeDiagnostic = harness.createRouteReadinessDiagnostic(snapshot, '#/messages', undefined, routeDispatch)
      const error: any = new Error('route did not become ready: #/messages')
      error.routeReadinessDiagnostic = routeDiagnostic
      const record = harness.createFailureRecord(state, error, [])
      const output = JSON.parse(JSON.stringify(harness.createFailureOutput(error)))

      expect(routeDiagnostic.routeDispatch).toEqual(expectedDispatch)
      expect(record.routeReadinessDiagnostic).toMatchObject({ failureKind: 'route_event_only', routeDispatch: expectedDispatch })
      expect(output.routeReadinessDiagnostic).toEqual(record.routeReadinessDiagnostic)
      expect(collectStringValues({ record, output }).join('\n')).not.toMatch(/alice|password|private|token|secret|credential|example\.test/iu)
    }
  })
})
