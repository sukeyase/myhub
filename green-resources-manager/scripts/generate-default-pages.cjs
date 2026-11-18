const { deepStrictEqual } = require('node:assert')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { SYSTEM_CATEGORY_SEED } = require('../electron/database/category-ids')

// The generated JSON stays external to the application archive so the existing
// page editor can load and save individual files in an installation.
const names = ['name', '名称排序', false]
const added = ['addedDate', '添加时间']
const author = ['author', '作者排序', false]

const profiles = {
  games: {
    file: 'GamePage.json', settingsKey: 'game', resourceTypes: ['Game'], pageSize: 8, minWidth: 80,
    emptyHint: '选择游戏文件，或把现有游戏拖进库里。',
    sorts: [names, ['lastPlayed', '最后游玩时间', false], ['playTime', '游戏时长'], ['addedDate', '添加时间', false]],
    extraFilters: [
      ['developers', '开发商', 'developers', true],
      ['publishers', '发行商', 'publisher', false],
      ['engines', '引擎', 'engine', false],
    ],
    runningFilter: true,
    dialogFeatures: { enableEngineAutoDetect: true, enableScreenshotCover: true },
  },
  software: {
    file: 'softwarePage.json', settingsKey: 'software', resourceTypes: ['Software'], pageSize: 2, minWidth: 80,
    emptyHint: '选择一个程序或压缩包，加入你的软件收藏。',
    sorts: [names, ['lastPlayed', '最后运行时间', false], ['playTime', '运行时长'], added],
    extraFilters: [['developers', '开发商', 'developers', true]],
  },
  images: {
    file: 'ImagePage.json', settingsKey: 'image', resourceTypes: ['Image', 'Manga'], pageSize: 8,
    emptyHint: '添加漫画目录或 CBZ 文件，开始整理阅读收藏。',
    sorts: [names, ['pagesCount', '页数'], added, ['lastViewed', '最后查看'], author, ['viewCount', '查看次数']],
    filterResource: 'manga',
    extraFilters: [['authors', '作者', 'author', false]],
  },
  'single-image': {
    file: 'singleImagePage.json', settingsKey: 'singleImage', resourceTypes: ['SingleImage'], maxWidth: 500,
    emptyHint: '选一张图片，建立第一条单图收藏。',
    extraFilters: [['author', '作者', 'author', false]],
  },
  videos: {
    file: 'videoPage.json', settingsKey: 'video', resourceTypes: ['Video'], actionName: '视频',
    emptyHint: '添加一个本地视频，开始建立影片收藏。',
    extraFilters: [['actors', '演员', 'actors', true], ['series', '系列', 'series', false]],
    dialogFeatures: { editButtonText: '保存', enableRandomizeThumbnail: true },
  },
  'anime-series': {
    file: 'animePage.json', settingsKey: 'anime', resourceTypes: ['Anime'],
    emptyHint: '加入一个剧集目录，在详情中查看分集。',
    extraFilters: [
      ['actors', '演员', 'actors', true],
      ['series', '系列', 'series', false],
      ['voiceActors', '声优', 'voiceActors', true],
      ['productionTeam', '制作组', 'productionTeam', true],
    ],
    showFolderVideosInDetail: true,
  },
  novels: {
    file: 'novelPage.json', settingsKey: 'novel', resourceTypes: ['Novel'], pageSize: 8,
    emptyHint: '加入一本本地读物，稍后可以接着读。',
    sorts: [names, author, ['readProgress', '阅读进度'], added, ['lastRead', '最后阅读']],
    extraFilters: [['authors', '作者', 'author', false]],
  },
  websites: {
    file: 'websitePage.json', settingsKey: 'website', resourceTypes: ['Website'],
    emptyHint: '粘贴一个网址，或从浏览器导入已有书签。',
    bookmarks: true,
  },
  audio: {
    file: 'audioPage.json', settingsKey: 'audio', resourceTypes: ['Audio'], actionName: '音频',
    emptyHint: '加入音频文件，开始整理声音收藏。',
    extraFilters: [['artist', '艺术家', 'artist', false], ['actors', '演员', 'actors', true]],
  },
  other: {
    file: 'otherPage.json', settingsKey: 'other', resourceTypes: ['Other'], actionName: '资源',
    emptyHint: '选择一个文件或文件夹，先把它收进仓库。',
    extraFilters: [['category', '分类', 'category', false]],
  },
}

function makeSorts(definitions) {
  return definitions.flatMap(([field, title, explicitDirection = true]) => [
    { id: `${field}-asc`, field, order: 'asc', label: `按${title}${explicitDirection ? '（升序）' : ''}` },
    { id: `${field}-desc`, field, order: 'desc', label: `按${title}（降序）` },
  ])
}

function makeToolbar(name, bookmarks) {
  const items = [
    { type: 'button', action: 'showAddDialog', label: `添加${name}`, icon: 'icon:plus', buttonType: 'primary' },
  ]
  if (bookmarks) {
    items.push({ type: 'button', action: 'showBookmarkImportDialog', label: '导入书签', icon: 'icon:bookmark' })
  }
  items.push(
    { type: 'button', action: 'showBatchImportDialog', label: '批量导入本地资源', icon: 'icon:import' },
    { type: 'search', action: 'filterBySearch', placeholder: `搜索${name}...` },
    ...['multi-select', 'layout', 'sort'].map(type => ({ type })),
  )
  return { items }
}

function makeFilters(profile) {
  const resource = profile.filterResource ?? profile.settingsKey
  const fields = [['tags', '标签', 'tags', true], ...(profile.extraFilters ?? [])]
  const filters = [
    { key: 'missing-resources', title: '丢失的资源', filterType: 'missingResources', params: { missingLabel: '丢失的资源' } },
    ...fields.map(([key, title, field, isArray]) => ({
      key, title: `${title}筛选`, filterType: 'resourceField', params: { resource, field }, isArray,
    })),
  ]
  if (profile.runningFilter) {
    filters.push({ key: 'others', title: '其他筛选', filterType: 'runningStatus', params: { runningLabel: '正在游玩' } })
  }
  return filters
}

function buildDefaultPages() {
  return SYSTEM_CATEGORY_SEED.map(({ id, displayName, icon, description }) => {
    const profile = profiles[id]
    const actionName = profile.actionName ?? displayName
    return {
      fileName: profile.file,
      config: {
        id,
        name: displayName,
        description,
        icon,
        settingsKey: profile.settingsKey,
        resourceTypes: profile.resourceTypes.slice(),
        defaultPageSize: profile.pageSize ?? 20,
        displayLayoutConfig: { minWidth: profile.minWidth ?? 150, maxWidth: profile.maxWidth ?? 400 },
        toolbarConfig: makeToolbar(actionName, profile.bookmarks),
        sortOptions: makeSorts(profile.sorts ?? [names, added]),
        filterConfig: makeFilters(profile),
        emptyStateConfig: {
          icon,
          title: `还没有收藏${displayName}`,
          description: profile.emptyHint,
          buttonAction: 'showAddDialog',
          buttonText: `添加${actionName}`,
        },
        dialogConfig: {
          addTitle: `添加${actionName}`,
          editTitle: `编辑${actionName}`,
          addButtonText: `添加${actionName}`,
          editButtonText: '保存修改',
          ...profile.dialogFeatures,
        },
        ...(profile.showFolderVideosInDetail && { showFolderVideosInDetail: true }),
      },
    }
  })
}

if (require.main === module) {
  const mode = process.argv[2] ?? '--check'
  if (mode !== '--check' && mode !== '--write') {
    console.error('Usage: node scripts/generate-default-pages.cjs [--check | --write]')
    process.exitCode = 1
  } else {
    const directory = join(__dirname, '..', 'configs', 'pages')
    for (const { fileName, config } of buildDefaultPages()) {
      const file = join(directory, fileName)
      if (mode === '--write') {
        writeFileSync(file, JSON.stringify(config, null, 2) + '\n', 'utf8')
      } else {
        try {
          deepStrictEqual(JSON.parse(readFileSync(file, 'utf8')), config)
        } catch {
          console.error(`Packaged page defaults differ from their source profile: ${fileName}`)
          process.exitCode = 1
        }
      }
    }
  }
}

module.exports = { buildDefaultPages }
