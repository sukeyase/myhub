// @vitest-environment node
import { createRequire } from 'node:module'
import { expect, test } from 'vitest'

const require = createRequire(import.meta.url)
interface Row {
  scope: string
  kind: string
  api: string
  channel: string
  preload: string
  ui: string
  main: string
  callback: string
  startup: string
  dependencies: string
  gaps: string
}
const { buildIndex, render } = require('../../scripts/roadmap/s00-channels.cjs') as {
  buildIndex: () => { rows: Row[], windowSources: string[][], unresolved: string[] }
  render: (index: ReturnType<typeof buildIndex>) => string
}

test('indexes the current preload contract and separates the restricted windows', () => {
  const index = buildIndex()
  const rows = index.rows
  function group(scope: string, kind: string) {
    return rows.filter(row => row.scope === scope && row.kind === kind)
  }
  expect(group('main/folder', 'invoke')).toHaveLength(309)
  expect(rows.find(row => row.channel === 'catalog:tools')).toMatchObject({
    api: 'catalogTools',
    main: expect.stringMatching(/electron\/ipc\/catalog-handlers\.js:\d+/),
    startup: expect.stringMatching(/electron\/main\.js:\d+/),
  })
  expect(group('main/folder', 'event')).toHaveLength(30)
  expect(group('main/folder', 'invoke').every(row => row.main !== '—')).toBe(true)
  expect(group('video', 'invoke')).toHaveLength(15)
  expect(group('video', 'event')).toHaveLength(1)
  expect(group('pet', 'invoke')).toHaveLength(4)
  expect(index.windowSources.find(([scope]) => scope === 'video')?.slice(1))
    .toEqual(expect.arrayContaining([expect.stringMatching(/^electron\/window\/video-window\.js:\d+$/)]))
  expect(rows.every(row => row.preload !== '—')).toBe(true)
  expect(rows.filter(row => row.kind.endsWith('invoke')).every(row => row.startup !== '—')).toBe(true)
  const review = rows.filter(row => row.channel.startsWith('library-review:'))
  expect(review).toHaveLength(7)
  for (const row of review) {
    expect(row.main).toMatch(/electron\/ipc\/library-review-handlers\.js:\d+/)
    expect(row.startup).toMatch(/electron\/main\.js:\d+/)
  }
  expect(rows.find(row => row.channel === 'video:list-episodes')?.startup)
    .toMatch(/electron\/window\/video-window\.js:\d+ <- electron\/main\.js:\d+/)
  expect(new Set(rows.map(row => [row.scope, row.kind, row.api, row.channel].join(':'))).size).toBe(rows.length)

  const favorite = rows.find(row => row.channel === 'favorite-set')
  expect(favorite?.ui).toMatch(/src\/services\/favoriteService\.ts:\d+ call/)
  expect(favorite?.main).toMatch(/electron\/ipc\/favorites-handlers\.js:\d+/)
  expect(favorite?.startup).toMatch(/electron\/main\.js:\d+/)
  expect(favorite?.dependencies).toContain('electron/database/favorites-repository.js#setFavorite')

  const cover = rows.find(row => row.channel === 'coverStudio:getOverride')
  expect(cover?.main).toMatch(/electron\/ipc\/cover-studio-handlers\.js:\d+, electron\/ipc\/cover-studio-handlers\.js:\d+/)
  expect(cover?.dependencies).toContain('electron/services/custom-cover-service.js#createCustomCoverService.get')

  const tab = rows.find(row => row.channel === 'tab-loaded')
  expect(tab?.main).toContain('forwarded send')
  expect(rows.find(row => row.channel === 'app-ready')).toMatchObject({
    kind: 'extra-event', main: '—', gaps: expect.stringContaining('main site unverified'),
  })

  const rendered = render(index)
  expect(render(buildIndex())).toBe(rendered)
  expect(rendered).not.toMatch(/(?:[A-Za-z]:[\\/]|\/Users\/|[\\]Users[\\]|\.\.[\\/])/)
  const [header, ...data] = rendered.trimEnd().split('\n')
  expect(data).toHaveLength(rows.length)
  expect(data.every(line => line.split('\t').length === header.split('\t').length)).toBe(true)
}, 20_000)
