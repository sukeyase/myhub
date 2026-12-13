#!/usr/bin/env node
'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const path = require('node:path')
const { execFileSync, spawn } = require('node:child_process')
const { parse: parseVueSfc } = require('@vue/compiler-sfc')
const { parse: parseVueTemplate } = require('@vue/compiler-dom')
const ts = require('typescript')
const categoryIconGenerator = require('./generate-category-icons.cjs')

const SOURCE_ROOT = path.resolve(__dirname, '..')
const PROJECT_ROOT = path.resolve(SOURCE_ROOT, '..')
const OWNED_ELECTRON_ROOT = 'C:\\Users\\34036\\Documents\\Codex\\2026-09-07\\grm-electron-isolated-validation-01a07b45'
const OWNED_ELECTRON_EXE = path.join(OWNED_ELECTRON_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const WORKSPACES_ROOT = path.join(PROJECT_ROOT, '.grm-workspaces')
const SAMPLE_SESSION_ROOT = path.join(WORKSPACES_ROOT, 'abd-category-icon-live-r3-20260921')
const RUNNER_ID = 'round23-abd-category-icon-visual-r3'
const RUN_FLAG = '--abd-category-icon-visual'
const COMPILE_ONLY_FLAG = '--compile-only'
const SESSION_ROOT_FLAG = '--session-root'
const APP_ORIGIN = 'http://localhost:5173'
const APP_URL = APP_ORIGIN + '/'
const VITE_PORT = 5173
const CDP_PORT = 49269
const TASK_PORTS = Object.freeze([VITE_PORT, CDP_PORT])
const THEMES = Object.freeze(['a', 'b', 'd'])
const CATEGORY_KEYS = Object.freeze([
  'single-image', 'manga', 'software', 'game', 'video',
  'anime', 'novel', 'website', 'audio', 'other',
])
const STANDARD_LOGICAL_SIZE = 18
const STANDARD_RESOLVED_LOGICAL_SIZE = 18
const MEDIUM_LOGICAL_SIZES = Object.freeze([24, 32, 48])
const HOME_CATEGORY_SELECTOR = 'aside#app-resource-category-panel .grm-desktop-navigation__category-items button.grm-desktop-navigation__category-item[data-view-id] svg.sidebar-theme-icon'
const SIDEBAR_SVG_LIVE_BLOCKER = 'SIDEBAR_SVG_LIVE_EVIDENCE_UNSUPPORTED'
const SIDEBAR_ICON_KEYS = Object.freeze([
  'home', 'archive', 'import', 'search', 'favorites', 'category-center', 'resource-view',
  'recent', 'database', 'messages', 'settings', 'user', 'chevron-right',
  'folder',
])
const CATEGORY_CENTER_SELECTOR = '.category-center-workspace .category-card-icon .adaptive-theme-icon > svg.app-icon'
const CATEGORY_CENTER_ROOT_SELECTOR = '.category-center-workspace'
const CATEGORY_CENTER_MEDIUM_CONSUMER_DEFINITIONS = Object.freeze([
  Object.freeze({
    id: 'CategoryCard',
    component: 'CategoryCard',
    file: 'src/components/category/center/CategoryCard.vue',
    model: 'category',
    logicalSize: 52,
    presentation: 'minimal-or-illustrated',
    selector: '.category-system-gallery .category-card-icon > svg.category-glyph',
    state: 'default-unfiltered-system-category-gallery',
  }),
  Object.freeze({
    id: 'CategoryRow',
    component: 'CategoryRow',
    file: 'src/components/category/center/CategoryRow.vue',
    model: 'category',
    logicalSize: 24,
    presentation: 'minimal-or-illustrated',
    selector: '.category-row-list:not(.category-tree-list) .category-card-icon > svg.category-glyph',
    state: 'custom-category-row-after-real-search-filter',
  }),
  Object.freeze({
    id: 'MyCategoryTreeRow',
    component: 'MyCategoryTreeRow',
    file: 'src/components/category/center/MyCategoryTreeRow.vue',
    model: 'record',
    logicalSize: 24,
    selector: '.category-tree-list .category-tree-row .category-card-icon .adaptive-theme-icon > svg.app-icon',
    state: 'custom-category-tree-after-clearing-search-filter',
  }),
])
const CATEGORY_CENTER_MEDIUM_CONSUMER_IDS = Object.freeze(CATEGORY_CENTER_MEDIUM_CONSUMER_DEFINITIONS.map((item) => item.id))
const HOME_SOURCE_FILES = Object.freeze({
  app: 'src/App.vue',
  navigation: 'src/components/app-shell/AppNavMenu.vue',
  sidebar: 'src/components/app-shell/AppSidebar.vue',
  entry: 'src/main.ts',
  icon: 'src/components/theme-icons/AdaptiveThemeIcon.vue',
  sidebarIcon: 'src/components/theme-icons/SidebarThemeIcon.vue',
  sidebarGeometry: 'src/components/theme-icons/sidebarIconGeometry.ts',
  appIcon: 'src/components/common/AppIcon.vue',
  iconRegistry: 'src/utils/iconRegistry.ts',
  iconData: 'src/assets/icons/icon-data.json',
  iconRuntime: 'src/utils/themeRuntime.ts',
  logicalIconVariant: 'src/composables/useLogicalIconVariant.ts',
  themeAssets: 'src/composables/themeAssets/useThemeAssets.ts',
  categoryGlyph: 'src/components/category/center/CategoryGlyph.vue',
  categoryGlyphMap: 'src/components/category/center/categoryGlyphs.ts',
  categoryArtwork: 'src/components/category/center/CategoryArtwork.vue',
  categoryPage: 'src/pages/CategoryCenterView.vue',
  categoryWorkspace: 'src/components/category/center/CategoryCenterWorkspace.vue',
  router: 'src/router/index.ts',
})
const SOURCE_CONTRACT_FILES = Object.freeze(Array.from(new Set([
  ...Object.values(HOME_SOURCE_FILES),
  ...CATEGORY_CENTER_MEDIUM_CONSUMER_DEFINITIONS.map((definition) => definition.file),
])))

const HISTORICAL_SOURCE_DIGESTS = Object.freeze([
  Object.freeze({ file: 'src/components/theme-icons/AdaptiveThemeIcon.vue', sha256: 'A63374102AC229854A38CF58977FE8875FF1599336081334C4E06978515A1789' }),
  Object.freeze({ file: 'src/composables/themeAssets/useThemeAssets.ts', sha256: '2BC98A107DA723AFE1EFE4A24F71187A88861BDFC41DCB52629B159A2F2B2405' }),
  Object.freeze({ file: 'src/utils/themeRuntime.ts', sha256: 'F646A8805225BEBDA2E73EE78C8770666D0E74549F40024D23BDEB04621D7126' }),
  Object.freeze({ file: 'src/composables/useLogicalIconVariant.ts', sha256: '399F5D924BB62DBC1AB95F557815F9EB689234C279A67FC732AB514170EB0E76' }),
  Object.freeze({ file: 'src/components/app-shell/AppNavMenu.vue', sha256: 'AA348E52185B6FA28D766186588AAD7B0436AA27E4CF58E24C2882040D3F49A4' }),
  Object.freeze({ file: 'src/components/app-shell/AppSidebar.vue', sha256: '5231A2B60B0E6093CDDAB1DEAB6750768EAB46729D1A35C088DAD1E5FB9D3741' }),
  Object.freeze({ file: 'src/components/app-shell/AppUserSummaryCard.vue', sha256: 'CB44FACB4534E3129F9BAEA7DC9368CD2406A22C707227E1344E2A3F6E4D5FA6' }),
  Object.freeze({ file: 'src/App.vue', sha256: '0214050E2FAAB7D85BDD691C5573F6F4091F117C1842DE41D2256452BF414BC4' }),
  Object.freeze({ file: 'src/router/index.ts', sha256: 'AA3F0546617314ED57DFF37680EA27A18E484DB7F6AF8BA0311A84930484D2B4' }),
  Object.freeze({ file: 'src/main.ts', sha256: '65F28C6717DBABF70D242FAEEABD25D81FED6CB541E06BBB4809DDBC2423C43C' }),
  Object.freeze({ file: 'src/pages/SettingsView.vue', sha256: '4831AA76F13C9EB513F2D02E4F8AC3381FCDBE6AB1C741AA6B1B9058A2A85970' }),
  Object.freeze({ file: 'src/components/settings/GeneralSettings.vue', sha256: 'E21CFFF999AFD8670F9E35C6699B5F38ABD05A0507815A36DA8E2DEA63ED0E29' }),
  Object.freeze({ file: 'src/components/settings/SettingSelect.vue', sha256: '88A0A1DBFA61FEEB8D9C64D0C1EE7CF37CFE44A26AF6649FD772D2FB77CB8B0F' }),
  Object.freeze({ file: 'src/components/home/HomeCategoryEntries.vue', sha256: 'D965409CA05E119548E2255201EC167DECA1ED95C26D3BBBB914DE4DFF27BAAC' }),
  Object.freeze({ file: 'src/components/home/HomeTypeChips.vue', sha256: 'F67B6005006304240C997D5892146620ABDE36EB40C2D361B5987905A0434291' }),
  Object.freeze({ file: 'src/pages/CategoryCenterView.vue', sha256: '93161475EAC0608F5749B6B35468112FE87B543372614CB6D153122108EE6FC3' }),
  Object.freeze({ file: 'src/components/category/center/CategoryCenterWorkspace.vue', sha256: '80B49BEB909646381BB98A4F2E72FB8A51D2A307CBD3A6377409EFF195F5231F' }),
  Object.freeze({ file: 'src/components/category/center/CategoryCard.vue', sha256: '6A2F6F7DB78E7C4B0CB9CBFE802469F517D9AD841150FBD0AFC7FEEFC4AE1A92' }),
  Object.freeze({ file: 'src/components/category/center/CategoryRow.vue', sha256: 'FFF3BBE9EA68147EC7EAA3B455EB080B77D0EBE15386227E8B982CC2E0055CFF' }),
  Object.freeze({ file: 'src/components/category/center/MyCategoryTreeRow.vue', sha256: '2CEBD87282F815A2125E7FB6B2E00DCFAD07ECA7EC923DEF08F8B9AC69706BAF' }),
  Object.freeze({ file: 'src/configs/pages/PageConfigLoader.ts', sha256: '559A6DE1EB44C9FF3554061D11D4B386C67425E5013514D9D59111668C37B656' }),
  Object.freeze({ file: 'src/utils/PageConfigManager.ts', sha256: '258DAEBFB07F2E9DE975C1F17781A826FEB8BBCE7D72C2076595C71A4A99CBCF' }),
  Object.freeze({ file: 'src/tests/nav-icon-integration.spec.ts', sha256: '9AD2653AAABF2A4EE3574DA6F736160C56D0A0F9B85D0D78180798719ED51069' }),
  Object.freeze({ file: 'src/tests/ui-framework/theme-icon-scaling.spec.ts', sha256: 'F021D09C8CB3B0A14077E155793FE6B1FD2D63598ADA11FAC4CCA8CF9C5A662E' }),
  Object.freeze({ file: 'configs/pages/pageOrder.json', sha256: 'E189C3A8A174CF49352FFE4445EC5E0A39B3FAB599224AC82E5958F18522769C' }),
  Object.freeze({ file: 'configs/pages/singleImagePage.json', sha256: '05FDD3A82DD28CD094E81512F7DE38F5493F6F42923F1746681B02E525F8E859' }),
  Object.freeze({ file: 'configs/pages/websitePage.json', sha256: 'A9D76A85849DF6DA22623142DE6907A3331518BFFDA301C2593E3A3D510EC307' }),
  Object.freeze({ file: 'configs/pages/imagePage.json', sha256: 'C12E4E4C34B6A888999C71E187B64BCB3B5484436D53490EBD8D2F5B9A6AA105' }),
  Object.freeze({ file: 'configs/pages/softwarePage.json', sha256: '06ED16663D8CC129365F0B522ED09753CF2834DFD7DF8073FB8E63B9019D87C0' }),
  Object.freeze({ file: 'configs/pages/gamePage.json', sha256: '8CEC609934EC82BE9F9423C7BAACBD96DB4A8888C8B2786B314C6B8C353020B2' }),
  Object.freeze({ file: 'configs/pages/videoPage.json', sha256: 'D43612A083B210611D60BB5432930E12CD2CF0DE43ED0C88D741F1B211EF64DE' }),
  Object.freeze({ file: 'configs/pages/animePage.json', sha256: '421F2424E3B4F62A62F7C3E459CCA430B0AF3BEE1AA88711A00BCB78A5EF0F7C' }),
  Object.freeze({ file: 'configs/pages/novelPage.json', sha256: '00EAA14285C7D0BD382CEEB6FC47AC4866BE09CF29A240B03A3E3B3114C1123B' }),
  Object.freeze({ file: 'configs/pages/audioPage.json', sha256: '32D9353668A5BD24D9759D999C952B1C8EB4874AA706F8A3FE910CEC3B56535E' }),
  Object.freeze({ file: 'configs/pages/otherPage.json', sha256: 'A2BA1B44B2780920BF4454901741AD79C4F1D513EAEF16DA8907F75702112565' }),
  Object.freeze({ file: 'package.json', sha256: '2030AEC3CE9CDD99D13CE311F34290FF3D1C08DD0B0AF0E69126869547081CB3' }),
  Object.freeze({ file: 'vite.config.js', sha256: '782EE6D611699BD9AC4E8F6E0F00462A8A313CB9F0B377AD12A272CA58BB6E45' }),
  Object.freeze({ file: 'electron/main.js', sha256: 'D7BDF7DCE4F85CFFD497D85442C99A3B677013AC63DDD661630D44754A60C3E7' }),
  Object.freeze({ file: 'node_modules/electron/package.json', bytes: 586, sha256: 'CD22371165A55D910E43117C5F9274A9F0F3CF13D205F8C489D41EEC6756B833' }),
  Object.freeze({ file: 'node_modules/better-sqlite3/build/Release/better_sqlite3.node', bytes: 1895424, sha256: '2917D991B2A4B56A272E440F15559C0255F53A2ADC777B2F08CD0A29DB38BA64' }),
  Object.freeze({ file: 'node_modules/vite/package.json', bytes: 4893, sha256: 'E9802045CDC313B6DA55EC2E2DD79312074645816089D64F6021F567C10C0A03' }),
])

const SOURCE_RUNTIME_ANCHORS = Object.freeze(HISTORICAL_SOURCE_DIGESTS.filter((anchor) => anchor.file.startsWith('node_modules/')))

// Retained only as historical evidence; production assets use the semantic generator contract below.
const HISTORICAL_ASSET_ANCHORS = Object.freeze([
  Object.freeze({ file: 'public/themes/a/icons/core/single-image.svg', sha256: '74D841342AAB2EDBC716E4F15B747C3BFE11CCBC86936D179DE94050DBF133B9' }),
  Object.freeze({ file: 'public/themes/a/icons/core/manga.svg', sha256: 'CD09346234C068D582ED1023736EBA34037230F9EC15512CB3CC932779650BE8' }),
  Object.freeze({ file: 'public/themes/a/icons/core/software.svg', sha256: '554C82369385AA5B860C401E25F6574042174577DF67B0215D058DBB0FEEF6F5' }),
  Object.freeze({ file: 'public/themes/a/icons/core/game.svg', sha256: '94B037E8660C8D4141FDCBF647F054EC7E22CFA672F54D3742E776AD404D04E6' }),
  Object.freeze({ file: 'public/themes/a/icons/core/video.svg', sha256: '061167A769A18254C11C5555710092FF8C49844BBCF17AA6CA6F8DE10F838FDE' }),
  Object.freeze({ file: 'public/themes/a/icons/core/anime.svg', sha256: '4DF958AA90A132F5BCAB60B2086D5ED68EF7C874DD1C4AB9117CD87279EDECB7' }),
  Object.freeze({ file: 'public/themes/a/icons/core/novel.svg', sha256: '77F2B1A01BC7F8757424A2ADC636400CBDFB5E4CAEACB0AFB6B8F180ECCC9BD6' }),
  Object.freeze({ file: 'public/themes/a/icons/core/website.svg', sha256: '4A9C78D67D32D343FCD503C55C81582638F4A30D4F6CBC7B5645CC8146E2C788' }),
  Object.freeze({ file: 'public/themes/a/icons/core/audio.svg', sha256: '7A9CF219539C503550C7CA48734D3B6F417E65D1DCC0F4CEFB7EAA7A978ADB61' }),
  Object.freeze({ file: 'public/themes/a/icons/core/other.svg', sha256: 'C6D820E52865A43275800B6081C24B138BE4070E206C7ECACA6E864F8802EA6D' }),
  Object.freeze({ file: 'public/themes/b/icons/single-image.svg', sha256: 'EE4CE9BD9AD7EB58044DE9A7F9287F251F9BE343B73F43CF156ADE4216525AA8' }),
  Object.freeze({ file: 'public/themes/b/icons/manga.svg', sha256: '0E38DF89EBE692BF3D37A6E281E669A3BB02FF5BCF27E3FF82BD63E004892C64' }),
  Object.freeze({ file: 'public/themes/b/icons/software.svg', sha256: 'CAE7261F8EEF1FFFA63C3604258781C997D3B2469403E6080D11D4CBD853B38D' }),
  Object.freeze({ file: 'public/themes/b/icons/game.svg', sha256: '64F7FEE09BBA3CD969A7E47F8821411289FD24998405AC22D048F7F322094B71' }),
  Object.freeze({ file: 'public/themes/b/icons/video.svg', sha256: '50D443442DF0F098983AC63CAECE847A4F88D447F62C7F9C3CCC1F153D00C262' }),
  Object.freeze({ file: 'public/themes/b/icons/anime.svg', sha256: '4E2914E95D0C2D2248578D6E68ABAEBDCA1E11F0868A84DC07D7890B98B194B2' }),
  Object.freeze({ file: 'public/themes/b/icons/novel.svg', sha256: 'B05464946BAB6A84C3D698DF8C6BEBE8B446129DD35EA241086429EE6934A6B7' }),
  Object.freeze({ file: 'public/themes/b/icons/website.svg', sha256: '9753CEE0F5CD5D61BF4C80D791913F9A69CE4EE3725809F5B05E5FB0CACD6153' }),
  Object.freeze({ file: 'public/themes/b/icons/audio.svg', sha256: '961DA040EE4DC8A718EF9429B217A9C19346B239AB1FA18B5248E19DD0E3FF60' }),
  Object.freeze({ file: 'public/themes/b/icons/other.svg', sha256: 'A368B275A112F0025D5C4289882100089C4966A4BDC4B662AAD3597C03E42D77' }),
  Object.freeze({ file: 'public/themes/d/icons/compact/single-image.svg', sha256: '8D78C55465759DA3FBFF08CBCFE844E976DFE9230B2E4AD3076E9D72B92B73E7' }),
  Object.freeze({ file: 'public/themes/d/icons/compact/manga.svg', sha256: '6CBED34A25433A9AB1B735FC50CC8884BEC109F777A2E25792D4BE6A286C2D0E' }),
  Object.freeze({ file: 'public/themes/d/icons/compact/software.svg', sha256: 'FBF122D2649B2B98334A4B8D684FB82D0DB548C64D035C1CAB6EBA1E9C776003' }),
  Object.freeze({ file: 'public/themes/d/icons/compact/game.svg', sha256: 'D46B0BBC1E14E7A2C4C4379ACF21B6C37D632CA08C5623B3A5DDF50F8CBDD4BE' }),
  Object.freeze({ file: 'public/themes/d/icons/compact/video.svg', sha256: 'CB9D292263305160504FBF325F04E9C606654C7E12EF0628D509592B186C38ED' }),
  Object.freeze({ file: 'public/themes/d/icons/compact/anime.svg', sha256: '058C94E32A57201B5ED5DBDC431DB095A2926D74B2D6C959877ACD1DD71B7F27' }),
  Object.freeze({ file: 'public/themes/d/icons/compact/novel.svg', sha256: '1F884567A0ABCF1C10FEFBAB7410567D0C571A5E9E73AF05AE08319BF5F8D6D7' }),
  Object.freeze({ file: 'public/themes/d/icons/compact/website.svg', sha256: '1D07E89669765AF14A3F096EA2B8FDCC6CBC4640A9051E836466B080E9BA66CF' }),
  Object.freeze({ file: 'public/themes/d/icons/compact/audio.svg', sha256: 'F4723A08DF3030B7828BA04860C50444A89CB064DA533C71A6BF497C452D752E' }),
  Object.freeze({ file: 'public/themes/d/icons/compact/other.svg', sha256: '5E0CC958FC88A9657B23DBAE699D21CFFBA4406E3B5BFF9F7E8911107571CD62' }),
  Object.freeze({ file: 'public/themes/d/icons/decorated/single-image.svg', sha256: '93401B8ACA72A031764A2F61403FB4CD949FA8721363125AF9A6252B4316409B' }),
  Object.freeze({ file: 'public/themes/d/icons/decorated/manga.svg', sha256: '6AF9150E51E59D751B52CA7BCF6BAD690A11A0B03EA8EABF0BBD0FBF4B878CB3' }),
  Object.freeze({ file: 'public/themes/d/icons/decorated/software.svg', sha256: 'D887CF1087CB1D940BD1C65ACD3B3CDC7D3FCAFA55081DFCE93495273E9ECE43' }),
  Object.freeze({ file: 'public/themes/d/icons/decorated/game.svg', sha256: 'BBCCDB9FA384F5BD0817BCC943AFF85C9F481D9D9EF5E84E18B7768F93DB5E0D' }),
  Object.freeze({ file: 'public/themes/d/icons/decorated/video.svg', sha256: 'EEABE26F5C3610CDE43DDCCDA293296B0B51A2AED45AB8479D62F17EA3C0D522' }),
  Object.freeze({ file: 'public/themes/d/icons/decorated/anime.svg', sha256: '50C209C7145D22D0C6C85FD4EE5F15E37B1C65AF23D0634A4F1192F5DA8D96CD' }),
  Object.freeze({ file: 'public/themes/d/icons/decorated/novel.svg', sha256: '6FB456D5BB57734709B82CE55361E145A2068548A435C4B04165DD8D49AD4124' }),
  Object.freeze({ file: 'public/themes/d/icons/decorated/website.svg', sha256: '232DF4F987A2BFA268E297FCC1E4868E398BF197921809691067352C2F4BDCAC' }),
  Object.freeze({ file: 'public/themes/d/icons/decorated/audio.svg', sha256: '8C7D77E73BF8F4255D1FD78F4DE3D254F736297BAA876924A71B9A4697608EFF' }),
  Object.freeze({ file: 'public/themes/d/icons/decorated/other.svg', sha256: 'D97CE0CE6FD81204F598EDD9360B8A2B06E0F1CD30134DC66EF650E5D9DCEBFE' }),
])

// Compatibility export only; current production qualification never consumes these byte pins.
const ASSET_ANCHORS = HISTORICAL_ASSET_ANCHORS
const CATEGORY_ASSET_FILES = Object.freeze([
  ...CATEGORY_KEYS.map((key) => `public/themes/a/icons/core/${key}.svg`),
  ...CATEGORY_KEYS.map((key) => `public/themes/b/icons/${key}.svg`),
  ...CATEGORY_KEYS.map((key) => `public/themes/d/icons/compact/${key}.svg`),
  ...CATEGORY_KEYS.map((key) => `public/themes/d/icons/decorated/${key}.svg`),
])
const CATEGORY_ASSET_CONTRACT_ID = 'category-icon-generated-svg'
const CATEGORY_ASSET_CONTRACT_VERSION = 1
const CATEGORY_ASSET_VERIFICATION_METHOD = 'generator-read-only-content'
const CATEGORY_ASSET_QUALIFICATIONS = Object.freeze(CATEGORY_ASSET_FILES.map((file) => Object.freeze({
  file,
  contractId: CATEGORY_ASSET_CONTRACT_ID,
  version: CATEGORY_ASSET_CONTRACT_VERSION,
  verificationMethod: CATEGORY_ASSET_VERIFICATION_METHOD,
})))

const ACCEPTED_OWNED_RUNTIME_ANCHORS = Object.freeze([
  Object.freeze({ file: 'node_modules/electron/dist/electron.exe', bytes: 176265728, sha256: 'F1FDB3E045EFF53D860BB757980DD194B392910FC8A9B640BAE912388CDA9C4C' }),
  Object.freeze({ file: 'node_modules/electron/package.json', bytes: 586, sha256: 'CD22371165A55D910E43117C5F9274A9F0F3CF13D205F8C489D41EEC6756B833' }),
])

const REQUIRED_EVIDENCE_FIELDS = Object.freeze([
  'schemaVersion', 'runner', 'cell.theme', 'cell.key', 'cell.route', 'cell.consumer', 'cell.selector', 'cell.logicalSize',
  'cell.requestedLogicalSize', 'cell.resolvedLogicalSize', 'requestedLogicalSize', 'resolvedLogicalSize',
  'theme.dataTheme', 'theme.dataThemePack', 'theme.selectedValue', 'resolver.iconKey', 'resolver.logicalSize', 'resolver.url',
  'image.srcAttribute', 'image.currentSrc', 'image.complete', 'image.naturalWidth', 'image.naturalHeight',
  'image.rect', 'image.computed.width', 'image.computed.height', 'image.computed.objectFit',
  'image.computed.opacity', 'image.computed.filter', 'image.computed.boxShadow', 'image.viewBox', 'image.loaded',
  'host.rect', 'container.rect', 'consumer.rect', 'consumer.selector', 'viewport.innerWidth', 'viewport.innerHeight',
  'viewport.devicePixelRatio', 'inViewport', 'accessibility.alt', 'accessibility.ariaHidden', 'accessibility.role',
  'accessibility.ariaLabel', 'pageProof.origin', 'pageProof.moduleEntry', 'runtime.vitePid', 'runtime.electronPid',
  'runtime.cdpPort', 'screenshot.path', 'screenshot.captureMethod', 'sameStemJson.path',
])

function stableJson(value) {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']'
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + stableJson(value[key])).join(',') + '}'
  }
  const encoded = JSON.stringify(value)
  return encoded === undefined ? 'null' : encoded
}

function pathKey(value, pathApi = path) {
  return pathApi.resolve(value).replace(/[\\/]+$/u, '').toLowerCase()
}

function isStrictDescendant(parent, target, pathApi = path) {
  const relative = pathApi.relative(pathApi.resolve(parent), pathApi.resolve(target))
  return Boolean(relative) && relative !== '..' && !relative.startsWith('..' + pathApi.sep) && !pathApi.isAbsolute(relative)
}

function readSourceFileText(sourceRoot, relativeFile, fsApi = fs, pathApi = path) {
  const resolvedRoot = pathApi.resolve(sourceRoot)
  const resolvedFile = pathApi.resolve(resolvedRoot, relativeFile)
  if (!isStrictDescendant(resolvedRoot, resolvedFile, pathApi)) throw new Error('source file escapes the approved source root')
  assertNoReparsePath(resolvedRoot, { fsApi, pathApi })
  const realRoot = fsApi.realpathSync(resolvedRoot)
  if (pathKey(realRoot, pathApi) !== pathKey(resolvedRoot, pathApi)) throw new Error('source root resolves through an alternate path')
  const inspected = assertNoReparsePath(resolvedFile, { fsApi, pathApi })
  if (!inspected.stat.isFile()) throw new Error('source contract target is not a regular file')
  const realFile = fsApi.realpathSync(resolvedFile)
  if (!isStrictDescendant(realRoot, realFile, pathApi)) throw new Error('source file resolves outside the approved source root')
  const contents = fsApi.readFileSync(resolvedFile, 'utf8')
  if (typeof contents !== 'string') throw new Error('source contract text is unreadable')
  return contents
}

function readCategoryConsumerSourceTexts(sourceRoot = SOURCE_ROOT, fsApi = fs, pathApi = path) {
  const sourceTexts = Object.create(null)
  for (const relativeFile of SOURCE_CONTRACT_FILES) {
    try {
      sourceTexts[relativeFile] = readSourceFileText(sourceRoot, relativeFile, fsApi, pathApi)
    } catch (_) {
      sourceTexts[relativeFile] = null
    }
  }
  return sourceTexts
}

function collectTemplateElements(root, predicate = () => true) {
  const elements = []
  const visit = (node) => {
    if (!node || typeof node !== 'object') return
    if (node.type === 1 && predicate(node)) elements.push(node)
    for (const child of Array.isArray(node.children) ? node.children : []) visit(child)
  }
  visit(root)
  return elements
}

function parseVueSfcAst(sourceText, file) {
  if (typeof sourceText !== 'string') return null
  try {
    const parsed = parseVueSfc(sourceText, { filename: file })
    const scriptBlocks = [parsed.descriptor.scriptSetup, parsed.descriptor.script].filter(Boolean)
    if (parsed.errors.length || !parsed.descriptor.template || scriptBlocks.length !== 1) return null
    const template = parseVueTemplate(parsed.descriptor.template.content)
    if (template.errors?.length) return null
    const script = ts.createSourceFile(file + '.ts', scriptBlocks[0].content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    if (script.parseDiagnostics.length) return null
    return { template, script }
  } catch (_) {
    return null
  }
}

function parseTsSource(sourceText, file) {
  if (typeof sourceText !== 'string') return null
  try {
    const source = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    return source.parseDiagnostics.length ? null : source
  } catch (_) {
    return null
  }
}

function parseTsExpression(expression, file = 'source-contract-expression.ts') {
  if (typeof expression !== 'string' || !expression.trim()) return null
  const source = parseTsSource('const __contractValue = (' + expression + ');', file)
  const statement = source && source.statements[0]
  const declaration = statement && ts.isVariableStatement(statement) && statement.declarationList.declarations[0]
  let value = declaration && declaration.initializer
  if (value && ts.isParenthesizedExpression(value)) value = value.expression
  return value || null
}

function collectTsNodes(root, predicate = () => true) {
  const found = []
  const visit = (node) => {
    if (!node) return
    if (predicate(node)) found.push(node)
    ts.forEachChild(node, visit)
  }
  visit(root)
  return found
}

function isIdentifier(node, name) {
  return Boolean(node && ts.isIdentifier(node) && node.text === name)
}

function isProperty(node, owner, property) {
  return Boolean(node && ts.isPropertyAccessExpression(node) && isIdentifier(node.expression, owner) && node.name.text === property)
}

function isCallNamed(node, name) {
  return Boolean(node && ts.isCallExpression(node) && isIdentifier(node.expression, name))
}

function callNodes(source, name) {
  return collectTsNodes(source, (node) => isCallNamed(node, name))
}

function importNodes(source) {
  return source ? source.statements.filter((statement) => ts.isImportDeclaration(statement)) : []
}

function moduleNameOf(statement) {
  return statement && ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : ''
}

function defaultImportCount(source, localName, moduleSuffix) {
  return importNodes(source).filter((statement) => {
    const clause = statement.importClause
    return clause && clause.name && clause.name.text === localName && moduleNameOf(statement).endsWith(moduleSuffix)
  }).length
}

function namedImportCount(source, importedName, moduleSuffix) {
  return importNodes(source).filter((statement) => {
    const clause = statement.importClause
    const bindings = clause && clause.namedBindings
    if (!bindings || !ts.isNamedImports(bindings) || !moduleNameOf(statement).endsWith(moduleSuffix)) return false
    return bindings.elements.some((element) => (element.propertyName || element.name).text === importedName)
  }).length
}

function typedDefinePropCount(source, propName) {
  const calls = collectTsNodes(source, (node) => isCallNamed(node, 'defineProps'))
  return calls.reduce((count, call) => {
    const type = call.typeArguments && call.typeArguments[0]
    if (!type || !ts.isTypeLiteralNode(type)) return count
    return count + type.members.filter((member) => ts.isPropertySignature(member) && member.name && ts.isIdentifier(member.name) && member.name.text === propName).length
  }, 0)
}

function variableDeclarations(source, name) {
  return collectTsNodes(source, (node) => ts.isVariableDeclaration(node) && isIdentifier(node.name, name))
}

function topLevelVariableDeclarations(source, name) {
  if (!source) return []
  return source.statements.flatMap((statement) => ts.isVariableStatement(statement)
    ? statement.declarationList.declarations.filter((declaration) => isIdentifier(declaration.name, name))
    : [])
}

function functionLocalDeclarations(fn, name) {
  if (!fn?.body || !ts.isBlock(fn.body)) return []
  return fn.body.statements.flatMap((statement) => ts.isVariableStatement(statement)
    ? statement.declarationList.declarations.filter((declaration) => isIdentifier(declaration.name, name))
    : [])
}

function isConstDeclaration(declaration) {
  return Boolean(declaration && ts.isVariableDeclarationList(declaration.parent)
    && (declaration.parent.flags & ts.NodeFlags.Const) !== 0)
}

function unwrapTsExpression(node) {
  let expression = node
  while (expression && (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression)
      || ts.isTypeAssertionExpression(expression) || ts.isSatisfiesExpression(expression))) expression = expression.expression
  return expression
}

function arrowReturnExpression(node) {
  const arrow = unwrapTsExpression(node)
  if (!arrow || !ts.isArrowFunction(arrow)) return null
  if (!ts.isBlock(arrow.body)) return unwrapTsExpression(arrow.body)
  if (arrow.body.statements.length !== 1 || !ts.isReturnStatement(arrow.body.statements[0])) return null
  return unwrapTsExpression(arrow.body.statements[0].expression)
}

function isZeroArgumentArrowReturning(node, predicate) {
  const arrow = unwrapTsExpression(node)
  return Boolean(arrow && ts.isArrowFunction(arrow) && arrow.parameters.length === 0
    && predicate(arrowReturnExpression(arrow)))
}

function hasParameterNames(fn, names) {
  return Boolean(fn && fn.parameters.length === names.length
    && fn.parameters.every((parameter, index) => isIdentifier(parameter.name, names[index])))
}

function isCallWithArguments(node, name, argumentChecks) {
  const call = unwrapTsExpression(node)
  return Boolean(call && isCallNamed(call, name) && call.arguments.length === argumentChecks.length
    && argumentChecks.every((check, index) => check(call.arguments[index])))
}

function isStringEquality(node, identifier, value) {
  const expression = unwrapTsExpression(node)
  return Boolean(expression && ts.isBinaryExpression(expression)
    && expression.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
    && isIdentifier(expression.left, identifier) && ts.isStringLiteral(expression.right) && expression.right.text === value)
}

function isTemplateWithExpressions(node, head, expressionChecks, tailTexts) {
  const expression = unwrapTsExpression(node)
  return Boolean(expression && ts.isTemplateExpression(expression) && expression.head.text === head
    && expression.templateSpans.length === expressionChecks.length
    && expression.templateSpans.every((span, index) => expressionChecks[index](span.expression)
      && span.literal.text === tailTexts[index]))
}

function staticAttributes(element, name) {
  return (element.props || []).filter((prop) => prop.type === 6 && prop.name === name)
}

function boundAttributes(element, name) {
  return (element.props || []).filter((prop) => prop.type === 7 && prop.name === 'bind' && prop.arg && prop.arg.isStatic !== false && prop.arg.content === name)
}

function classTokens(element) {
  const values = staticAttributes(element, 'class')
  return values.length === 1 && values[0].value ? values[0].value.content.split(/\s+/u).filter(Boolean) : []
}

function hasClass(element, className) {
  return classTokens(element).includes(className)
}

function isWithinTemplateElement(root, target) {
  let found = false
  const visit = (node) => {
    if (!node || found) return
    if (node === target) { found = true; return }
    for (const child of Array.isArray(node.children) ? node.children : []) visit(child)
  }
  visit(root)
  return found
}

function singleBoundExpression(element, name) {
  const matches = boundAttributes(element, name)
  return matches.length === 1 && matches[0].exp ? parseTsExpression(matches[0].exp.content) : null
}

function numericAttribute(element, name) {
  const staticValues = staticAttributes(element, name).map((attribute) => attribute.value && attribute.value.content)
  const boundValues = boundAttributes(element, name).map((attribute) => attribute.exp && attribute.exp.content)
  const values = [...staticValues, ...boundValues]
  if (values.length !== 1 || typeof values[0] !== 'string') return null
  const expression = parseTsExpression(values[0])
  return expression && ts.isNumericLiteral(expression) && Number.isFinite(Number(expression.text)) ? Number(expression.text) : null
}

function isIconKeyResolverExpression(expression, model) {
  if (!isCallNamed(expression, 'resolveIconKey') || expression.arguments.length !== 1) return false
  const value = expression.arguments[0]
  return Boolean(value && ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.BarBarToken
    && isProperty(value.left, model, 'icon') && ts.isStringLiteral(value.right) && value.right.text === '')
}

function isVForResourceChildren(expression) {
  return isVForBinding(expression, 'child', 'resourceChildren')
}

function isVForBinding(expression, alias, sourceName) {
  if (!expression) return false
  const parsed = parseTsExpression(expression, 'source-contract-v-for.ts')
  return Boolean(parsed && ts.isBinaryExpression(parsed) && parsed.operatorToken.kind === ts.SyntaxKind.InKeyword
    && isIdentifier(parsed.left, alias) && isIdentifier(parsed.right, sourceName))
}

function inspectSidebarThemeOwner(sourceTexts) {
  const issues = []
  const file = HOME_SOURCE_FILES.sidebar
  const parsed = parseVueSfcAst(sourceTexts[file], file)
  if (!parsed) return { file, issues: [sourceTexts[file] === null ? 'SIDEBAR_SOURCE_MISSING_OR_UNREADABLE' : 'SIDEBAR_SFC_PARSE_FAILED'] }
  const navComponents = collectTemplateElements(parsed.template, (node) => node.tag === 'AppNavMenu')
  if (navComponents.length !== 1 || defaultImportCount(parsed.script, 'AppNavMenu', 'AppNavMenu.vue') !== 1) issues.push('APP_NAV_MENU_OWNER_MISSING_OR_DUPLICATE')
  if (navComponents.length !== 1 || !isIdentifier(singleBoundExpression(navComponents[0], 'theme-id'), 'themeId')) issues.push('APP_NAV_MENU_THEME_PROVIDER_INVALID')
  if (typedDefinePropCount(parsed.script, 'themeId') !== 1) issues.push('SIDEBAR_THEME_ID_PROP_OWNER_MISSING_OR_DUPLICATE')
  return { file, issues }
}

function inspectAppSidebarOwner(sourceText) {
  const file = HOME_SOURCE_FILES.app
  const parsed = parseVueSfcAst(sourceText, file)
  if (!parsed) return { file, issues: [sourceText === null ? 'APP_SIDEBAR_OWNER_SOURCE_MISSING_OR_UNREADABLE' : 'APP_SIDEBAR_OWNER_SFC_PARSE_FAILED'] }
  const issues = []
  const navigationSlots = collectTemplateElements(parsed.template, (node) => node.tag === 'template'
    && (node.props || []).some((prop) => prop.type === 7 && prop.name === 'slot' && prop.arg && prop.arg.isStatic !== false && prop.arg.content === 'navigation'))
  const sidebars = collectTemplateElements(parsed.template, (node) => node.tag === 'AppSidebar')
  if (navigationSlots.length !== 1 || sidebars.length !== 1 || !isWithinTemplateElement(navigationSlots[0], sidebars[0])) issues.push('APP_SIDEBAR_NAVIGATION_SLOT_OWNER_INVALID')
  if (sidebars.length !== 1 || !isIdentifier(singleBoundExpression(sidebars[0], 'theme-id'), 'themePackId')) issues.push('APP_SIDEBAR_THEME_PROVIDER_INVALID')
  if (defaultImportCount(parsed.script, 'AppSidebar', 'components/app-shell/AppSidebar.vue') !== 1) issues.push('APP_SIDEBAR_IMPORT_MISSING_OR_DUPLICATE')
  const defaultExports = parsed.script.statements.filter((statement) => ts.isExportAssignment(statement) && !statement.isExportEquals)
  const componentMaps = defaultExports.length === 1 && ts.isObjectLiteralExpression(defaultExports[0].expression)
    ? objectProperties(defaultExports[0].expression, 'components') : []
  const registrations = componentMaps.length === 1 && ts.isObjectLiteralExpression(componentMaps[0].initializer)
    ? componentMaps[0].initializer.properties.filter((property) => ts.isShorthandPropertyAssignment(property) && isIdentifier(property.name, 'AppSidebar'))
    : []
  if (registrations.length !== 1) issues.push('APP_SIDEBAR_COMPONENT_REGISTRATION_INVALID')
  return { file, issues }
}

function inspectApplicationEntry(sourceText) {
  const file = HOME_SOURCE_FILES.entry
  const source = parseTsSource(sourceText, file)
  if (!source) return { file, issues: [sourceText === null ? 'APP_ENTRY_SOURCE_MISSING_OR_UNREADABLE' : 'APP_ENTRY_PARSE_FAILED'] }
  const issues = []
  if (defaultImportCount(source, 'App', './App.vue') !== 1 || namedImportCount(source, 'createApp', 'vue') !== 1) issues.push('APP_ENTRY_IMPORT_CONTRACT_INVALID')
  const appOwners = variableDeclarations(source, 'app').filter((declaration) => isCallNamed(declaration.initializer, 'createApp')
    && declaration.initializer.arguments.length === 1 && isIdentifier(declaration.initializer.arguments[0], 'App'))
  const appMounts = collectTsNodes(source, (node) => ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
    && isIdentifier(node.expression.expression, 'app') && node.expression.name.text === 'mount'
    && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === '#app')
  if (appOwners.length !== 1 || appMounts.length !== 1) issues.push('APP_ENTRY_MOUNT_CONTRACT_INVALID')
  return { file, issues }
}

function isExportedFunction(fn) {
  return Boolean(fn && (ts.getModifiers(fn) || []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword))
}

function isLogicalIconSelectionProviderValid(source) {
  if (!source) return false
  const resolveDeclarations = source.statements.filter((statement) => ts.isFunctionDeclaration(statement)
    && statement.name && statement.name.text === 'resolveLogicalIconSelection')
  const resolve = resolveDeclarations.length === 1 && isExportedFunction(resolveDeclarations[0]) ? resolveDeclarations[0] : null
  if (!resolve || !hasParameterNames(resolve, ['themeId', 'requestedSize']) || !ts.isBlock(resolve.body)
      || resolve.body.statements.length !== 3) return false
  const themePackDeclarations = functionLocalDeclarations(resolve, 'themePack')
  const logicalSizeDeclarations = functionLocalDeclarations(resolve, 'logicalSize')
  const themePack = themePackDeclarations[0]
  const logicalSize = logicalSizeDeclarations[0]
  const returns = resolve.body.statements.filter((statement) => ts.isReturnStatement(statement))
  const value = returns.length === 1 && returns[0].expression && unwrapTsExpression(returns[0].expression)
  const properties = value && ts.isObjectLiteralExpression(value) ? value.properties : []
  const variantProperties = objectProperties(value, 'variant')
  const useDeclarations = source.statements.filter((statement) => ts.isFunctionDeclaration(statement)
    && statement.name && statement.name.text === 'useLogicalIconVariant')
  const use = useDeclarations.length === 1 && isExportedFunction(useDeclarations[0]) ? useDeclarations[0] : null
  if (!isConstDeclaration(themePack) || !isCallWithArguments(themePack.initializer, 'normalizeThemePackId', [(arg) => isIdentifier(arg, 'themeId')])
      || !isConstDeclaration(logicalSize) || !isCallWithArguments(logicalSize.initializer, 'normalizeLogicalIconSize', [(arg) => isIdentifier(arg, 'requestedSize')])
      || callNodes(resolve.body, 'normalizeThemePackId').length !== 1
      || callNodes(resolve.body, 'normalizeLogicalIconSize').length !== 1
      || callNodes(resolve.body, 'selectLogicalIconVariant').length !== 1
      || properties.length !== 3
      || properties.filter((property) => ts.isShorthandPropertyAssignment(property) && isIdentifier(property.name, 'themePack')).length !== 1
      || properties.filter((property) => ts.isShorthandPropertyAssignment(property) && isIdentifier(property.name, 'logicalSize')).length !== 1
      || variantProperties.length !== 1
      || !isCallWithArguments(variantProperties[0].initializer, 'selectLogicalIconVariant', [
        (arg) => isIdentifier(arg, 'themePack'), (arg) => isIdentifier(arg, 'logicalSize'),
      ])) return false
  if (!use || !hasParameterNames(use, ['themeId', 'requestedSize']) || !ts.isBlock(use.body) || use.body.statements.length !== 1) return false
  const useReturns = use.body.statements.filter((statement) => ts.isReturnStatement(statement))
  const computed = useReturns.length === 1 && useReturns[0].expression && unwrapTsExpression(useReturns[0].expression)
  const computeArrow = computed && ts.isCallExpression(computed) && isIdentifier(computed.expression, 'computed')
    && computed.arguments.length === 1 ? unwrapTsExpression(computed.arguments[0]) : null
  if (!computeArrow || !ts.isArrowFunction(computeArrow)) return false
  const selectionCall = arrowReturnExpression(computeArrow)
  if (!isCallWithArguments(selectionCall, 'resolveLogicalIconSelection', [
    (arg) => isCallWithArguments(arg, 'readSource', [(value) => isIdentifier(value, 'themeId')]),
    (arg) => isCallWithArguments(arg, 'readSource', [(value) => isIdentifier(value, 'requestedSize')]),
  ]) || callNodes(use.body, 'resolveLogicalIconSelection').length !== 1
      || callNodes(use.body, 'readSource').length !== 2) return false
  const readers = source.statements.filter((statement) => ts.isFunctionDeclaration(statement)
    && statement.name && statement.name.text === 'readSource')
  if (readers.length !== 1 || !hasParameterNames(readers[0], ['source']) || !ts.isBlock(readers[0].body)
      || readers[0].body.statements.length !== 1) return false
  const readReturns = readers[0].body.statements.filter((statement) => ts.isReturnStatement(statement))
  const conditional = readReturns.length === 1 && readReturns[0].expression && unwrapTsExpression(readReturns[0].expression)
  if (!conditional || !ts.isConditionalExpression(conditional)) return false
  const condition = unwrapTsExpression(conditional.condition)
  const invokesSource = unwrapTsExpression(conditional.whenTrue)
  return Boolean(condition && ts.isBinaryExpression(condition)
    && condition.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
    && ts.isTypeOfExpression(condition.left) && isIdentifier(condition.left.expression, 'source')
    && ts.isStringLiteral(condition.right) && condition.right.text === 'function'
    && invokesSource && ts.isCallExpression(invokesSource) && invokesSource.arguments.length === 0
    && isIdentifier(unwrapTsExpression(invokesSource.expression), 'source')
    && isCallWithArguments(conditional.whenFalse, 'unref', [(arg) => isIdentifier(arg, 'source')]))
}

function isRuntimeIconPathExpression(node) {
  const expression = unwrapTsExpression(node)
  if (!expression || !ts.isConditionalExpression(expression) || !isStringEquality(expression.condition, 'themePack', 'a')) return false
  const futurePath = (value) => {
    return isTemplateWithExpressions(value, 'themes/a/icons/', [
      (arg) => {
        const conditional = unwrapTsExpression(arg)
        return Boolean(conditional && ts.isConditionalExpression(conditional)
          && isCallWithArguments(conditional.condition, 'isFutureThemeIconKey', [(key) => isIdentifier(key, 'iconKey')])
          && ts.isStringLiteral(conditional.whenTrue) && conditional.whenTrue.text === 'future'
          && ts.isStringLiteral(conditional.whenFalse) && conditional.whenFalse.text === 'core')
      },
      (arg) => isIdentifier(arg, 'iconKey'),
    ], ['/', '.svg'])
  }
  const rest = unwrapTsExpression(expression.whenFalse)
  if (!rest || !ts.isConditionalExpression(rest) || !isStringEquality(rest.condition, 'themePack', 'b')) return false
  return futurePath(expression.whenTrue)
    && isTemplateWithExpressions(rest.whenTrue, 'themes/b/icons/', [(arg) => isIdentifier(arg, 'iconKey')], ['.svg'])
    && isTemplateWithExpressions(rest.whenFalse, 'themes/d/icons/', [(arg) => isProperty(arg, 'selection', 'variant'), (arg) => isIdentifier(arg, 'iconKey')], ['/', '.svg'])
}

function isRuntimeThemeIconResolverValid(source) {
  if (!source) return false
  const declarations = source.statements.filter((statement) => ts.isFunctionDeclaration(statement)
    && statement.name && statement.name.text === 'resolveRuntimeThemeIcon')
  if (declarations.length !== 1 || !isExportedFunction(declarations[0])) return false
  const resolver = declarations[0]
  if (!hasParameterNames(resolver, ['themeId', 'name', 'requestedSize']) || !ts.isBlock(resolver.body)
      || resolver.body.statements.length !== 5) return false
  const themePackDeclarations = functionLocalDeclarations(resolver, 'themePack')
  const iconKeyDeclarations = functionLocalDeclarations(resolver, 'iconKey')
  const selectionDeclarations = functionLocalDeclarations(resolver, 'selection')
  const pathDeclarations = functionLocalDeclarations(resolver, 'path')
  const themePack = themePackDeclarations[0]
  const iconKey = iconKeyDeclarations[0]
  const selection = selectionDeclarations[0]
  const resolvedPath = pathDeclarations[0]
  const returns = resolver.body.statements.filter((statement) => ts.isReturnStatement(statement))
  const returned = returns.length === 1 && returns[0].expression && unwrapTsExpression(returns[0].expression)
  const properties = returned && ts.isObjectLiteralExpression(returned) ? returned.properties : []
  const urlProperties = objectProperties(returned, 'url')
  return Boolean(isConstDeclaration(themePack) && isCallWithArguments(themePack.initializer, 'themePackForAppearance', [(arg) => isIdentifier(arg, 'themeId')])
    && isConstDeclaration(iconKey) && isCallWithArguments(iconKey.initializer, 'resolveRuntimeIconKey', [(arg) => isIdentifier(arg, 'name')])
    && isConstDeclaration(selection) && isCallWithArguments(selection.initializer, 'resolveLogicalIconSelection', [
      (arg) => isIdentifier(arg, 'themePack'), (arg) => isIdentifier(arg, 'requestedSize'),
    ])
    && isConstDeclaration(resolvedPath) && isRuntimeIconPathExpression(resolvedPath.initializer)
    && callNodes(resolver.body, 'themePackForAppearance').length === 1
    && callNodes(resolver.body, 'resolveRuntimeIconKey').length === 1
    && callNodes(resolver.body, 'resolveLogicalIconSelection').length === 1
    && callNodes(resolver.body, 'appUrl').length === 1
    && properties.length === 4
    && properties.filter((property) => ts.isSpreadAssignment(property) && isIdentifier(property.expression, 'selection')).length === 1
    && properties.filter((property) => ts.isShorthandPropertyAssignment(property) && isIdentifier(property.name, 'iconKey')).length === 1
    && properties.filter((property) => ts.isShorthandPropertyAssignment(property) && isIdentifier(property.name, 'path')).length === 1
    && urlProperties.length === 1 && isCallWithArguments(urlProperties[0].initializer, 'appUrl', [(arg) => isIdentifier(arg, 'path')]))
}

// Qualify the active shared category path, including the trusted VNode boundary.
// This is static source evidence only; it never authorizes live image capture.
function inspectSharedCategoryRenderer(sourceTexts) {
  const issues = []
  const fail = (code, owner) => issues.push({ code, file: HOME_SOURCE_FILES[owner] })
  const registry = parseTsSource(sourceTexts[HOME_SOURCE_FILES.iconRegistry], HOME_SOURCE_FILES.iconRegistry)
  if (!registry) fail('CATEGORY_REGISTRY_SOURCE_INVALID', 'iconRegistry')
  else {
    const owns = (name, expected) => {
      const declarations = topLevelVariableDeclarations(registry, name)
      return declarations.length === 1 && sameExpression(declarations[0].initializer, expected)
    }
    const returnedBy = (name, expected) => {
      const declarations = registry.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name?.text === name)
      const statements = declarations[0]?.body?.statements || []
      return declarations.length === 1 && statements.length === 1 && ts.isReturnStatement(statements[0]) && sameExpression(statements[0].expression, expected)
    }
    if (defaultImportCount(registry, 'iconData', '../assets/icons/icon-data.json') !== 1
        || !owns('RAW_ICONS', '(iconData as { icons: Record<string, IconDefinition> }).icons')
        || !owns('ICON_REGISTRY', 'deepFreeze(Object.fromEntries(Object.entries(RAW_ICONS)) as Record<IconKey, IconDefinition>)')
        || !returnedBy('isCategoryIcon', 'getIconDefinition(key).categoryOptical === true')
        || !returnedBy('categoryIconVariant', "resolveIconSize(size) < 24 ? 'compact' : 'standard'")) fail('CATEGORY_REGISTRY_DATAFLOW_INVALID', 'iconRegistry')
    const selectors = registry.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'getCategoryIconNodes')
    const expected = parseTsSource(`function getCategoryIconNodes(key, size, themed = false) {
      const definition = getIconDefinition(key)
      if (!definition.categoryOptical) return definition.nodes
      const compact = categoryIconVariant(size) === 'compact'
      const select = (nodes: IconSvgNode[]): IconSvgNode[] => nodes
        .filter((node) => !compact || !node.standardOnly)
        .map((node) => ({ tag: node.tag, attrs: { ...node.attrs,
          ...(node.paintRole ? { fill: !compact && themed && node.paintRole === 'accent'
            ? 'var(--color-accent, currentColor)' : 'currentColor' } : {}),
        }, ...(node.children ? { children: select(node.children) } : {}), }))
      return select(definition.nodes)
    }`, 'expected.ts')
    const printer = ts.createPrinter({ removeComments: true })
    const printBody = (node) => node && printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile()).replace(/,\s*([}\)])/gu, '$1').replace(/\s+/gu, ' ')
    if (selectors.length !== 1 || printBody(selectors[0].body) !== printBody(expected.statements[0].body)) fail('CATEGORY_NODE_SELECTION_INVALID', 'iconRegistry')
  }
  let data
  try { data = JSON.parse(sourceTexts[HOME_SOURCE_FILES.iconData]).icons } catch { /* fail closed below */ }
  const safeNode = (node) => node && ['path', 'circle', 'rect', 'ellipse', 'line', 'polyline', 'polygon', 'g'].includes(node.tag)
    && node.attrs && Object.entries(node.attrs).every(([key, value]) => !/^on|href|style|innerHTML/iu.test(key)
      && !/url\(|https?:|data:|<|>/iu.test(String(value)))
    && (!node.children || (Array.isArray(node.children) && node.children.every(safeNode)))
  if (!data || stableJson(Object.keys(data).filter((key) => data[key].categoryOptical).sort()) !== stableJson([...CATEGORY_KEYS].sort())
      || CATEGORY_KEYS.some((key) => !Array.isArray(data[key]?.nodes) || !data[key].nodes.length || !data[key].nodes.every(safeNode))) fail('CATEGORY_DATA_INVENTORY_INVALID', 'iconData')
  const appText = sourceTexts[HOME_SOURCE_FILES.appIcon]
  const appSfc = typeof appText === 'string' ? parseVueSfc(appText) : null
  const appScript = appSfc && !appSfc.errors.length && appSfc.descriptor.script && parseTsSource(appSfc.descriptor.script.content, HOME_SOURCE_FILES.appIcon)
  const app = appScript ? { script: appScript } : null
  if (!app) fail('CATEGORY_RENDERER_SOURCE_INVALID', 'appIcon')
  else {
    const variables = []
    const collect = (node) => { if (ts.isVariableDeclaration(node)) variables.push(node); ts.forEachChild(node, collect) }
    collect(app.script)
    const owns = (name, expected) => {
      const matches = variables.filter((node) => ts.isIdentifier(node.name) && node.name.text === name)
      return matches.length === 1 && sameExpression(matches[0].initializer, expected)
    }
    if (!owns('resolvedKey', 'computed(() => isIconRenderingEnabled() ? resolveIconKey(props.name) : PLACEHOLDER_ICON_KEY)')
        || !owns('def', 'computed<IconDefinition>(() => getIconDefinition(resolvedKey.value))')
        || !owns('iconSize', 'computed<number>(() => resolveIconSize(props.size))')) fail('CATEGORY_VNODE_INPUT_INVALID', 'appIcon')
    const renderCalls = callNodes(app.script, 'h')
    const root = renderCalls.filter((node) => node.arguments[0] && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === 'svg')
    const nodeCalls = renderCalls.filter((node) => sameExpression(node.arguments[0], 'node.tag'))
    if (['getCategoryIconNodes', 'categoryIconVariant', 'resolveIconKey', 'isIconRenderingEnabled'].some((name) => namedImportCount(app.script, name, 'utils/iconRegistry') !== 1)
        || root.length !== 1 || !sameExpression(root[0].arguments[1], 'svgAttrs')
        || !sameExpression(root[0].arguments[2], 'getCategoryIconNodes(resolvedKey.value, renderSize, props.themed).map(nodeToVNode)')
        || nodeCalls.length !== 1 || !sameExpression(nodeCalls[0].arguments[1], '{ ...node.attrs }')
        || !sameExpression(nodeCalls[0].arguments[2], '(node.children ?? []).map(nodeToVNode)')
        || /innerHTML|v-html/u.test(sourceTexts[HOME_SOURCE_FILES.appIcon])) fail('CATEGORY_VNODE_RENDERER_INVALID', 'appIcon')
  }
  return issues
}

function inspectAdaptiveThemeProvider(sourceTexts) {
  const issues = []
  const issueSources = Object.create(null)
  const file = HOME_SOURCE_FILES.icon
  const addIssue = (code, sourceFile = file) => {
    if (!issues.includes(code)) issues.push(code)
    issueSources[code] = sourceFile
  }
  const parsed = parseVueSfcAst(sourceTexts[file], file)
  if (!parsed) return { file, issues: [sourceTexts[file] === null ? 'ICON_PROVIDER_SOURCE_MISSING_OR_UNREADABLE' : 'ICON_PROVIDER_SFC_PARSE_FAILED'], issueSources: { [sourceTexts[file] === null ? 'ICON_PROVIDER_SOURCE_MISSING_OR_UNREADABLE' : 'ICON_PROVIDER_SFC_PARSE_FAILED']: file } }
  if (namedImportCount(parsed.script, 'resolveRuntimeThemeIcon', 'utils/themeRuntime') !== 1) addIssue('ICON_RUNTIME_RESOLVER_IMPORT_MISSING_OR_DUPLICATE')
  if (namedImportCount(parsed.script, 'useLogicalIconVariant', 'composables/useLogicalIconVariant') !== 1) addIssue('ICON_LOGICAL_SELECTION_IMPORT_MISSING_OR_DUPLICATE')
  const assetDeclarations = topLevelVariableDeclarations(parsed.script, 'asset')
  const asset = assetDeclarations.length === 1 && isConstDeclaration(assetDeclarations[0]) ? assetDeclarations[0] : null
  const assetComputed = asset && unwrapTsExpression(asset.initializer)
  const assetArrow = assetComputed && ts.isCallExpression(assetComputed) && isIdentifier(assetComputed.expression, 'computed')
    && assetComputed.arguments.length === 1 ? unwrapTsExpression(assetComputed.arguments[0]) : null
  const assetResolverCall = assetArrow && ts.isArrowFunction(assetArrow) ? arrowReturnExpression(assetArrow) : null
  const resolverCalls = callNodes(parsed.script, 'resolveRuntimeThemeIcon')
  if (resolverCalls.length !== 1 || !isCallWithArguments(assetResolverCall, 'resolveRuntimeThemeIcon', [
    (arg) => isProperty(arg, 'props', 'themeId'), (arg) => isProperty(arg, 'props', 'name'), (arg) => isProperty(arg, 'props', 'size'),
  ]) || resolverCalls[0] !== assetResolverCall) addIssue('ICON_RUNTIME_RESOLVER_PROVIDER_INVALID')
  const selectionDeclarations = topLevelVariableDeclarations(parsed.script, 'selection')
  const selection = selectionDeclarations.length === 1 && isConstDeclaration(selectionDeclarations[0]) ? selectionDeclarations[0] : null
  const selectionCall = selection && unwrapTsExpression(selection.initializer)
  const selectionArgs = selectionCall && isCallNamed(selectionCall, 'useLogicalIconVariant') ? selectionCall.arguments : []
  const selectionInputsValid = selectionArgs.length === 2
    && selectionArgs.every((argument, index) => isZeroArgumentArrowReturning(argument,
      (body) => isProperty(body, 'props', index === 0 ? 'themeId' : 'size')))
  if (!selectionInputsValid || callNodes(parsed.script, 'useLogicalIconVariant').length !== 1) addIssue('ICON_PROVIDER_LOGICAL_SELECTION_INPUT_INVALID')
  const images = collectTemplateElements(parsed.template, (node) => node.tag === 'img' && hasClass(node, 'adaptive-theme-icon__asset'))
  if (images.length !== 1 || !isProperty(singleBoundExpression(images[0], 'src'), 'asset', 'url')) addIssue('ICON_PROVIDER_DOM_ASSET_BINDING_INVALID')
  if (images.length !== 1 || !isProperty(singleBoundExpression(images[0], 'width'), 'selection', 'logicalSize')
      || !isProperty(singleBoundExpression(images[0], 'height'), 'selection', 'logicalSize')) addIssue('ICON_PROVIDER_GEOMETRY_BINDING_INVALID')
  const categoryDeclarations = topLevelVariableDeclarations(parsed.script, 'category')
  const sizeDeclarations = topLevelVariableDeclarations(parsed.script, 'renderSize')
  const categoryNodes = collectTemplateElements(parsed.template, (node) => node.tag === 'AppIcon'
    && (node.props || []).some((prop) => prop.type === 7 && prop.name === 'if' && prop.exp?.content === 'category'))
  const categoryNode = categoryNodes.length === 1 ? categoryNodes[0] : null
  if (defaultImportCount(parsed.script, 'AppIcon', 'common/AppIcon.vue') !== 1
      || ['isCategoryIcon', 'isIconRenderingEnabled', 'resolveIconKey', 'resolveIconSize', 'categoryIconVariant'].some((name) => namedImportCount(parsed.script, name, 'utils/iconRegistry') !== 1)
      || categoryDeclarations.length !== 1 || !sameExpression(categoryDeclarations[0].initializer, 'computed(() => isIconRenderingEnabled() && isCategoryIcon(resolveIconKey(props.name)))')
      || sizeDeclarations.length !== 1 || !sameExpression(sizeDeclarations[0].initializer, 'computed(() => category.value ? resolveIconSize(props.size) : selection.value.logicalSize)')
      || !categoryNode || !isIdentifier(singleBoundExpression(categoryNode, 'name'), 'name')
      || !isIdentifier(singleBoundExpression(categoryNode, 'size'), 'renderSize')
      || !isIdentifier(singleBoundExpression(categoryNode, 'label'), 'accessibleLabel')
      || !isIdentifier(singleBoundExpression(categoryNode, 'decorative'), 'hidden')
      || staticAttributes(categoryNode, 'themed').length !== 1) addIssue('ICON_CATEGORY_DELEGATION_INVALID')
  for (const issue of inspectSharedCategoryRenderer(sourceTexts)) addIssue(issue.code, issue.file)
  const logicalIconVariantSource = parseTsSource(sourceTexts[HOME_SOURCE_FILES.logicalIconVariant], HOME_SOURCE_FILES.logicalIconVariant)
  if (!logicalIconVariantSource) {
    const code = sourceTexts[HOME_SOURCE_FILES.logicalIconVariant] === null ? 'LOGICAL_ICON_VARIANT_SOURCE_MISSING_OR_UNREADABLE' : 'LOGICAL_ICON_VARIANT_SOURCE_PARSE_FAILED'
    addIssue(code, HOME_SOURCE_FILES.logicalIconVariant)
  } else if (!isLogicalIconSelectionProviderValid(logicalIconVariantSource)) {
    addIssue('LOGICAL_ICON_SELECTION_DATAFLOW_INVALID', HOME_SOURCE_FILES.logicalIconVariant)
  }
  const runtimeSource = parseTsSource(sourceTexts[HOME_SOURCE_FILES.iconRuntime], HOME_SOURCE_FILES.iconRuntime)
  if (!runtimeSource) {
    addIssue(sourceTexts[HOME_SOURCE_FILES.iconRuntime] === null ? 'ICON_RUNTIME_SOURCE_MISSING_OR_UNREADABLE' : 'ICON_RUNTIME_PARSE_FAILED', HOME_SOURCE_FILES.iconRuntime)
  } else if (!isRuntimeThemeIconResolverValid(runtimeSource)) addIssue('ICON_RUNTIME_RESOLVER_SEMANTICS_INVALID', HOME_SOURCE_FILES.iconRuntime)
  return { file, issues, issueSources }
}

// Compare parsed expressions, not source formatting or digest pins.
function sameExpression(node, expected) {
  if (!node) return false
  const printer = ts.createPrinter({ removeComments: true })
  const print = (expression) => printer.printNode(ts.EmitHint.Expression, expression, expression.getSourceFile())
  return print(unwrapTsExpression(node)) === print(unwrapTsExpression(parseTsExpression(expected)))
}

function inspectSidebarGeometry(sourceTexts) {
  const file = HOME_SOURCE_FILES.sidebarGeometry
  const source = parseTsSource(sourceTexts[file], file)
  const issues = []
  const addIssue = (code) => { if (!issues.includes(code)) issues.push(code) }
  if (!source) return { file, issues: [sourceTexts[file] == null ? 'SIDEBAR_GEOMETRY_SOURCE_MISSING_OR_UNREADABLE' : 'SIDEBAR_GEOMETRY_PARSE_FAILED'] }
  const declarations = topLevelVariableDeclarations(source, 'SIDEBAR_ICON_PATHS')
  const initializer = declarations.length === 1 && isConstDeclaration(declarations[0]) ? unwrapTsExpression(declarations[0].initializer) : null
  const frozen = initializer && ts.isCallExpression(initializer) && isProperty(initializer.expression, 'Object', 'freeze') && initializer.arguments.length === 1
  const paths = frozen ? unwrapTsExpression(initializer.arguments[0]) : null
  const properties = paths && ts.isObjectLiteralExpression(paths) ? paths.properties : []
  const keys = properties.map((property) => ts.isPropertyAssignment(property) && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) ? property.name.text : null)
  const pathString = (node) => ts.isStringLiteral(node) && /^[Mm][\d\s.,+\-a-z]+$/iu.test(node.text) && !/https?:|data:|<|>/u.test(node.text)
  if (!frozen || keys.length !== SIDEBAR_ICON_KEYS.length || new Set(keys).size !== keys.length
      || stableJson(keys.slice().sort()) !== stableJson(SIDEBAR_ICON_KEYS.slice().sort())
      || properties.some((property) => !ts.isPropertyAssignment(property) || !ts.isArrayLiteralExpression(property.initializer)
        || !property.initializer.elements.length || !property.initializer.elements.every(pathString))) addIssue('SIDEBAR_GEOMETRY_KEY_PATH_INVENTORY_INVALID')
  const functions = (name) => source.statements.filter((statement) => ts.isFunctionDeclaration(statement) && statement.name?.text === name && isExportedFunction(statement))
  const has = functions('hasSidebarIcon')
  if (has.length !== 1 || !hasParameterNames(has[0], ['key']) || has[0].body?.statements.length !== 1
      || !ts.isReturnStatement(has[0].body.statements[0])
      || !sameExpression(has[0].body.statements[0].expression, 'Object.prototype.hasOwnProperty.call(SIDEBAR_ICON_PATHS, key)')) addIssue('SIDEBAR_GEOMETRY_MEMBERSHIP_OWNER_INVALID')
  const resolvers = functions('sidebarIconPaths')
  const resolver = resolvers.length === 1 ? resolvers[0] : null
  const statements = resolver?.body?.statements || []
  const conditions = ["theme === 'b' && key === 'home'", "theme === 'b' && key === 'folder'"]
  const variantsValid = conditions.every((condition, index) => {
    const branch = statements[index]
    if (!branch || !ts.isIfStatement(branch) || branch.elseStatement || !sameExpression(branch.expression, condition)
        || !ts.isReturnStatement(branch.thenStatement)) return false
    const value = branch.thenStatement.expression
    if (!value || !ts.isArrayLiteralExpression(value) || !value.elements.length) return false
    return value.elements.every((element, elementIndex) => pathString(element)
      || (index === 2 && elementIndex === 0 && ts.isSpreadElement(element) && sameExpression(element.expression, 'SIDEBAR_ICON_PATHS.novel')))
      && (index !== 2 || ts.isSpreadElement(value.elements[0]))
  })
  if (!resolver || !hasParameterNames(resolver, ['key', 'theme']) || statements.length !== 3 || !variantsValid
      || !ts.isReturnStatement(statements[2]) || !sameExpression(statements[2].expression, 'SIDEBAR_ICON_PATHS[key]')) addIssue('SIDEBAR_GEOMETRY_THEME_DATAFLOW_INVALID')
  return { file, issues }
}

function inspectSidebarThemeProvider(sourceTexts) {
  const file = HOME_SOURCE_FILES.sidebarIcon
  const issues = []
  const issueSources = Object.create(null)
  const addIssue = (code, sourceFile = file) => {
    if (!issues.includes(code)) issues.push(code)
    issueSources[code] = sourceFile
  }
  const parsed = parseVueSfcAst(sourceTexts[file], file)
  if (!parsed) return { file, issues: [sourceTexts[file] == null ? 'SIDEBAR_ICON_SOURCE_MISSING_OR_UNREADABLE' : 'SIDEBAR_ICON_SFC_PARSE_FAILED'] }
  const imports = [
    ['computed', 'vue'], ['useLogicalIconVariant', 'composables/useLogicalIconVariant'],
    ['isIconRenderingEnabled', 'utils/iconRegistry'], ['resolveIconKey', 'utils/iconRegistry'], ['PLACEHOLDER_ICON_KEY', 'utils/iconRegistry'],
    ['hasSidebarIcon', './sidebarIconGeometry'], ['sidebarIconPaths', './sidebarIconGeometry'],
  ]
  if (imports.some(([name, suffix]) => namedImportCount(parsed.script, name, suffix) !== 1)
      || defaultImportCount(parsed.script, 'AppIcon', 'common/AppIcon.vue') !== 1) addIssue('SIDEBAR_ICON_IMPORT_OWNER_INVALID')
  const ownedExpression = (name, expected) => {
    const declarations = topLevelVariableDeclarations(parsed.script, name)
    return declarations.length === 1 && isConstDeclaration(declarations[0]) && sameExpression(declarations[0].initializer, expected)
  }
  if (!ownedExpression('selection', 'useLogicalIconVariant(() => props.themeId, () => props.size)')
      || callNodes(parsed.script, 'useLogicalIconVariant').length !== 1) addIssue('SIDEBAR_ICON_LOGICAL_SELECTION_INPUT_INVALID')
  if (!ownedExpression('key', 'computed(() => isIconRenderingEnabled() ? resolveIconKey(props.name) : PLACEHOLDER_ICON_KEY)')) addIssue('SIDEBAR_ICON_KEY_DATAFLOW_INVALID')
  if (!ownedExpression('paths', 'computed(() => hasSidebarIcon(key.value) ? sidebarIconPaths(key.value, selection.value.themePack) : null)')
      || callNodes(parsed.script, 'sidebarIconPaths').length !== 1) addIssue('SIDEBAR_ICON_PATH_DATAFLOW_INVALID')
  if (!ownedExpression('label', 'computed(() => props.ariaLabel || props.label)')
      || !ownedExpression('hidden', 'computed(() => props.decorative || !label.value)')) addIssue('SIDEBAR_ICON_ACCESSIBILITY_DATAFLOW_INVALID')
  for (const prop of ['name', 'size', 'themeId', 'decorative', 'label', 'ariaLabel']) {
    if (typedDefinePropCount(parsed.script, prop) !== 1) addIssue('SIDEBAR_ICON_PROP_OWNER_INVALID')
  }
  const svgs = collectTemplateElements(parsed.template, (node) => node.tag === 'svg')
  const svg = svgs.length === 1 ? svgs[0] : null
  const staticValue = (element, name, expected) => Boolean(element && staticAttributes(element, name).length === 1 && staticAttributes(element, name)[0].value?.content === expected)
  const directive = (element, name, expected) => {
    const directives = (element?.props || []).filter((prop) => prop.type === 7 && prop.name === name)
    return directives.length === 1 && (expected === undefined || sameExpression(parseTsExpression(directives[0].exp?.content || ''), expected))
  }
  if (!svg || !hasClass(svg, 'sidebar-theme-icon') || !staticValue(svg, 'viewBox', '0 0 24 24')
      || !staticValue(svg, 'xmlns', 'http://www.w3.org/2000/svg') || !directive(svg, 'else-if', 'paths')
      || collectTemplateElements(parsed.template, (node) => ['img', 'image', 'use'].includes(node.tag)).length) addIssue('SIDEBAR_ICON_INLINE_SVG_OWNER_INVALID')
  if (!svg || ['width', 'height', 'data-logical-size'].some((name) => !isProperty(singleBoundExpression(svg, name), 'selection', 'logicalSize'))
      || !isProperty(singleBoundExpression(svg, 'data-theme-pack'), 'selection', 'themePack')
      || !isIdentifier(singleBoundExpression(svg, 'data-icon-key'), 'key')) addIssue('SIDEBAR_ICON_GEOMETRY_BINDING_INVALID')
  if (!svg || !staticValue(svg, 'fill', 'none') || !staticValue(svg, 'stroke', 'currentColor')
      || !sameExpression(singleBoundExpression(svg, 'stroke-width'), "selection.themePack === 'b' ? 1.8 : 1.7")) addIssue('SIDEBAR_ICON_THEME_STYLE_BINDING_INVALID')
  if (!svg || !sameExpression(singleBoundExpression(svg, 'aria-hidden'), "hidden ? 'true' : undefined")
      || !sameExpression(singleBoundExpression(svg, 'role'), "hidden ? undefined : 'img'")
      || !sameExpression(singleBoundExpression(svg, 'aria-label'), 'hidden ? undefined : label')) addIssue('SIDEBAR_ICON_ACCESSIBILITY_BINDING_INVALID')
  const paths = collectTemplateElements(parsed.template, (node) => node.tag === 'path')
  if (!svg || paths.length !== 1 || !isWithinTemplateElement(svg, paths[0])
      || !isIdentifier(singleBoundExpression(paths[0], 'd'), 'path')
      || !isIdentifier(singleBoundExpression(paths[0], 'key'), 'index')
      || !(paths[0].props || []).some((prop) => prop.type === 7 && prop.name === 'for' && /^\(\s*path\s*,\s*index\s*\)\s+in\s+paths$/u.test(prop.exp?.content || ''))) addIssue('SIDEBAR_ICON_PATH_DOM_BINDING_INVALID')
  const fallbacks = collectTemplateElements(parsed.template, (node) => node.tag === 'AppIcon' && directive(node, 'else'))
  const fallback = fallbacks.length === 1 ? fallbacks[0] : null
  if (!fallback || !directive(fallback, 'else') || !isIdentifier(singleBoundExpression(fallback, 'name'), 'name')
      || !isProperty(singleBoundExpression(fallback, 'size'), 'selection', 'logicalSize')
      || !isIdentifier(singleBoundExpression(fallback, 'label'), 'label')
      || !isIdentifier(singleBoundExpression(fallback, 'decorative'), 'decorative')) addIssue('SIDEBAR_ICON_FALLBACK_OWNER_INVALID')
  const categories = collectTemplateElements(parsed.template, (node) => node.tag === 'AppIcon' && directive(node, 'if', 'isCategoryIcon(key)'))
  const category = categories.length === 1 ? categories[0] : null
  if (namedImportCount(parsed.script, 'isCategoryIcon', 'utils/iconRegistry') !== 1
      || namedImportCount(parsed.script, 'resolveIconSize', 'utils/iconRegistry') !== 1
      || !category || !hasClass(category, 'sidebar-theme-icon')
      || !isIdentifier(singleBoundExpression(category, 'name'), 'key')
      || !sameExpression(singleBoundExpression(category, 'size'), 'resolveIconSize(size)')
      || !isProperty(singleBoundExpression(category, 'data-theme-pack'), 'selection', 'themePack')
      || !isIdentifier(singleBoundExpression(category, 'label'), 'label')
      || !isIdentifier(singleBoundExpression(category, 'decorative'), 'hidden')) addIssue('SIDEBAR_CATEGORY_DELEGATION_INVALID')
  for (const issue of inspectSharedCategoryRenderer(sourceTexts)) addIssue(issue.code, issue.file)
  const logicalSource = parseTsSource(sourceTexts[HOME_SOURCE_FILES.logicalIconVariant], HOME_SOURCE_FILES.logicalIconVariant)
  if (!logicalSource || !isLogicalIconSelectionProviderValid(logicalSource)) addIssue('LOGICAL_ICON_SELECTION_DATAFLOW_INVALID', HOME_SOURCE_FILES.logicalIconVariant)
  const geometry = inspectSidebarGeometry(sourceTexts)
  for (const issue of geometry.issues) addIssue(issue, geometry.file)
  return { file, issues, issueSources }
}

function inspectThemePackProvider(sourceText) {
  const source = parseTsSource(sourceText, HOME_SOURCE_FILES.themeAssets)
  if (!source) return { issues: [typeof sourceText === 'string' ? 'THEME_PACK_PROVIDER_PARSE_FAILED' : 'THEME_PACK_PROVIDER_SOURCE_MISSING_OR_UNREADABLE'] }
  const providers = source.statements.filter((statement) => ts.isFunctionDeclaration(statement)
    && statement.name && statement.name.text === 'useThemePack'
    && (ts.getModifiers(statement) || []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword))
  const provider = providers.length === 1 ? providers[0] : null
  const valid = Boolean(provider && provider.parameters.length === 0 && provider.body
    && callNodes(provider.body, 'getCurrentScope').length === 1
    && callNodes(provider.body, 'acquireThemeAssets').length === 1
    && callNodes(provider.body, 'onScopeDispose').length === 1
    && collectTsNodes(provider.body, (node) => ts.isReturnStatement(node) && isIdentifier(node.expression, 'themePackReadonly')).length === 1)
  return { issues: valid ? [] : ['THEME_PACK_PROVIDER_OWNER_OR_SEMANTICS_INVALID'] }
}

function objectProperties(object, name) {
  return object && ts.isObjectLiteralExpression(object)
    ? object.properties.filter((property) => ts.isPropertyAssignment(property)
      && property.name && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) && property.name.text === name)
    : []
}

function stringObjectProperty(object, name) {
  const properties = objectProperties(object, name)
  return properties.length === 1 && ts.isStringLiteral(properties[0].initializer) ? properties[0].initializer.text : null
}

function inspectCategoryCenterPageOwner(sourceTexts) {
  const issues = []
  const addIssue = (code) => { if (!issues.includes(code)) issues.push(code) }
  const workspaceFile = HOME_SOURCE_FILES.categoryWorkspace
  const workspace = parseVueSfcAst(sourceTexts[workspaceFile], workspaceFile)
  if (!workspace) addIssue(sourceTexts[workspaceFile] === null ? 'CATEGORY_WORKSPACE_SOURCE_MISSING_OR_UNREADABLE' : 'CATEGORY_WORKSPACE_SFC_PARSE_FAILED')
  else {
    const roots = collectTemplateElements(workspace.template, (node) => node.tag === 'div' && hasClass(node, 'category-center-workspace'))
    const shells = collectTemplateElements(workspace.template, (node) => node.tag === 'AdaptiveWorkspaceShell')
    if (roots.length !== 1 || !isWithinTemplateElement(roots[0], shells[0]) || shells.length !== 1) addIssue('CATEGORY_WORKSPACE_ROOT_OWNER_INVALID')
    if (defaultImportCount(workspace.script, 'AdaptiveWorkspaceShell', 'ui-shell/AdaptiveWorkspaceShell.vue') !== 1) addIssue('CATEGORY_WORKSPACE_SHELL_IMPORT_MISSING_OR_DUPLICATE')
  }

  const pageFile = HOME_SOURCE_FILES.categoryPage
  const page = parseVueSfcAst(sourceTexts[pageFile], pageFile)
  if (!page) addIssue(sourceTexts[pageFile] === null ? 'CATEGORY_PAGE_SOURCE_MISSING_OR_UNREADABLE' : 'CATEGORY_PAGE_SFC_PARSE_FAILED')
  else {
    const workspaces = collectTemplateElements(page.template, (node) => node.tag === 'CategoryCenterWorkspace')
    if (workspaces.length !== 1 || defaultImportCount(page.script, 'CategoryCenterWorkspace', 'center/CategoryCenterWorkspace.vue') !== 1) addIssue('CATEGORY_PAGE_WORKSPACE_OWNER_MISSING_OR_DUPLICATE')
    const definitions = [
      { id: 'CategoryCard', file: 'src/components/category/center/CategoryCard.vue', importSuffix: 'center/CategoryCard.vue', host: 'category-system-gallery', alias: 'cat', source: 'filteredSystem' },
      { id: 'CategoryRow', file: 'src/components/category/center/CategoryRow.vue', importSuffix: 'center/CategoryRow.vue', host: 'category-row-list', alias: 'cat', source: 'filteredCustom' },
      { id: 'MyCategoryTreeRow', file: 'src/components/category/center/MyCategoryTreeRow.vue', importSuffix: 'center/MyCategoryTreeRow.vue', host: 'category-tree-list', alias: 'row', source: 'treeRows' },
    ]
    for (const definition of definitions) {
      const consumers = collectTemplateElements(page.template, (node) => node.tag === definition.id)
      if (consumers.length !== 1 || defaultImportCount(page.script, definition.id, definition.importSuffix) !== 1) addIssue('CATEGORY_PAGE_CONSUMER_OWNER_INVALID:' + definition.id)
      if (consumers.length !== 1) continue
      const consumer = consumers[0]
      const hosts = collectTemplateElements(page.template, (node) => node.tag === 'div' && hasClass(node, definition.host)
        && (definition.id !== 'CategoryRow' || !hasClass(node, 'category-tree-list')))
      if (hosts.length !== 1 || !isWithinTemplateElement(hosts[0], consumer)) addIssue('CATEGORY_PAGE_CONSUMER_HOST_INVALID:' + definition.id)
      // System cards now live in a keyed drag tile. Qualify that exact owner,
      // not an arbitrary ancestor loop that could bind an unrelated record.
      let loopOwner = consumer
      if (definition.id === 'CategoryCard') {
        const tiles = collectTemplateElements(page.template, node => node.tag === 'div' && hasClass(node, 'system-category-tile'))
        const tile = tiles.length === 1 ? tiles[0] : null
        const ownerValid = tile && hosts.length === 1 && (hosts[0].children || []).includes(tile)
          && (tile.children || []).includes(consumer)
          && isProperty(singleBoundExpression(tile, 'key'), definition.alias, 'id')
          && isProperty(singleBoundExpression(tile, 'data-system-category-id'), definition.alias, 'id')
          && isIdentifier(singleBoundExpression(consumer, 'category'), definition.alias)
          && !(consumer.props || []).some(prop => prop.type === 7 && prop.name === 'for')
        if (!ownerValid) addIssue('CATEGORY_PAGE_SYSTEM_TILE_OWNER_INVALID')
        loopOwner = tile
      }
      const loops = (loopOwner?.props || []).filter((prop) => prop.type === 7 && prop.name === 'for')
      if (loops.length !== 1 || !isVForBinding(loops[0]?.exp?.content, definition.alias, definition.source)) addIssue('CATEGORY_PAGE_CONSUMER_LOOP_INVALID:' + definition.id)
    }
  }

  const routerFile = HOME_SOURCE_FILES.router
  const router = parseTsSource(sourceTexts[routerFile], routerFile)
  if (!router) addIssue(sourceTexts[routerFile] === null ? 'CATEGORY_ROUTE_SOURCE_MISSING_OR_UNREADABLE' : 'CATEGORY_ROUTE_SOURCE_PARSE_FAILED')
  else {
    const fixedRoutes = variableDeclarations(router, 'fixedRoutes')
    const routesArray = fixedRoutes.length === 1 && fixedRoutes[0].initializer && ts.isArrayLiteralExpression(fixedRoutes[0].initializer)
      ? fixedRoutes[0].initializer : null
    const categoryRoutes = routesArray ? routesArray.elements.filter((route) => ts.isObjectLiteralExpression(route)
      && stringObjectProperty(route, 'path') === '/category-center') : []
    const route = categoryRoutes.length === 1 ? categoryRoutes[0] : null
    const componentProperties = objectProperties(route, 'component')
    const component = componentProperties.length === 1 ? componentProperties[0].initializer : null
    const importsCategoryPage = Boolean(component && ts.isArrowFunction(component)
      && collectTsNodes(component.body, (node) => ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
        && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === '../pages/CategoryCenterView.vue').length === 1)
    const createAppRouter = router.statements.filter((statement) => ts.isFunctionDeclaration(statement)
      && statement.name && statement.name.text === 'createAppRouter'
      && (ts.getModifiers(statement) || []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword))
    const routerReady = createAppRouter.length === 1 && createAppRouter[0].body
      && callNodes(createAppRouter[0].body, 'createRouter').length === 1
      && callNodes(createAppRouter[0].body, 'createWebHashHistory').length === 1
      && collectTsNodes(createAppRouter[0].body, (node) => isIdentifier(node, 'fixedRoutes')).length === 1
    if (!route || stringObjectProperty(route, 'name') !== 'category-center' || !importsCategoryPage || !routerReady) addIssue('CATEGORY_HASH_ROUTE_OWNER_INVALID')
  }
  return { issues }
}

function inspectPrimaryCategoryNavigation(sourceTexts = readCategoryConsumerSourceTexts()) {
  const issues = []
  const issueSources = Object.create(null)
  const navContract = inspectPrimaryCategoryNavigationSource(sourceTexts)
  for (const issue of navContract.issues) {
    if (!issues.includes(issue)) issues.push(issue)
    issueSources[issue] = navContract.file
  }
  const inspections = [
    inspectAppSidebarOwner(sourceTexts[HOME_SOURCE_FILES.app]),
    inspectSidebarThemeOwner(sourceTexts),
    inspectApplicationEntry(sourceTexts[HOME_SOURCE_FILES.entry]),
    inspectSidebarThemeProvider(sourceTexts),
  ]
  for (const inspection of inspections) {
    for (const issue of inspection.issues) {
      if (!issues.includes(issue)) issues.push(issue)
      if (!issueSources[issue]) issueSources[issue] = inspection.issueSources?.[issue] || inspection.file || navContract.file
    }
  }
  return Object.assign({}, navContract, {
    status: issues.length === 0 ? 'SOURCE_VERIFIED' : 'BLOCKED',
    countPerTheme: CATEGORY_KEYS.length,
    issues,
    issueSources,
    sourceQualification: 'Vue SFC and TypeScript AST; no source digest admission',
  })
}

function inspectPrimaryCategoryNavigationSource(sourceTexts) {
  const issues = []
  const addIssue = (code) => { if (!issues.includes(code)) issues.push(code) }
  const file = HOME_SOURCE_FILES.navigation
  const parsed = parseVueSfcAst(sourceTexts[file], file)
  if (!parsed) {
    addIssue(sourceTexts[file] === null ? 'HOME_NAV_SOURCE_MISSING_OR_UNREADABLE' : 'HOME_NAV_SFC_PARSE_FAILED')
    return { id: 'AppNavMenu', file, selector: null, logicalSize: null, status: 'BLOCKED', issues }
  }
  const iconImports = importNodes(parsed.script).filter((statement) => statement.importClause?.name
    && moduleNameOf(statement).startsWith('.')
    && path.posix.normalize(path.posix.join(path.posix.dirname(file), moduleNameOf(statement))) === HOME_SOURCE_FILES.sidebarIcon)
  const iconLocalName = iconImports.length === 1 ? iconImports[0].importClause.name.text : null
  const panels = collectTemplateElements(parsed.template, (node) => node.tag === 'aside' && staticAttributes(node, 'id').length === 1 && staticAttributes(node, 'id')[0].value?.content === 'app-resource-category-panel')
  const lists = collectTemplateElements(parsed.template, (node) => node.tag === 'ul' && hasClass(node, 'grm-desktop-navigation__category-items'))
  if (panels.length !== 1) addIssue(panels.length ? 'DUPLICATE_HOME_CATEGORY_PANEL' : 'HOME_CATEGORY_PANEL_MISSING')
  if (lists.length !== 1) addIssue(lists.length ? 'DUPLICATE_HOME_CATEGORY_LIST' : 'HOME_CATEGORY_LIST_MISSING')
  if (panels.length === 1 && lists.length === 1 && !isWithinTemplateElement(panels[0], lists[0])) addIssue('HOME_CATEGORY_LIST_OUTSIDE_CATEGORY_PANEL')
  if (panels.length === 1) {
    const panelIf = (panels[0].props || []).filter((prop) => prop.type === 7 && prop.name === 'if')
    if (panelIf.length !== 1 || !isIdentifier(panelIf[0]?.exp && parseTsExpression(panelIf[0].exp.content), 'homeMenuExpanded')) addIssue('HOME_CATEGORY_PANEL_VISIBILITY_OWNER_INVALID')
  }

  let selector = null
  let logicalSize = null
  if (lists.length === 1) {
    const list = lists[0]
    const repeatedItems = collectTemplateElements(list, (node) => node.tag === 'li' && (node.props || []).some((prop) => prop.type === 7 && prop.name === 'for'))
    if (repeatedItems.length !== 1 || !isVForResourceChildren(repeatedItems[0]?.props.find((prop) => prop.type === 7 && prop.name === 'for')?.exp?.content)) addIssue('HOME_CATEGORY_LIST_OWNER_MISSING_OR_INVALID')
    const buttons = collectTemplateElements(list, (node) => node.tag === 'button' && hasClass(node, 'grm-desktop-navigation__category-item'))
    if (buttons.length !== 1) addIssue(buttons.length ? 'DUPLICATE_HOME_CATEGORY_ITEM_OWNER' : 'HOME_CATEGORY_ITEM_OWNER_MISSING')
    if (buttons.length === 1) {
      const button = buttons[0]
      if (repeatedItems.length !== 1 || !isWithinTemplateElement(repeatedItems[0], button)) addIssue('HOME_CATEGORY_ITEM_OUTSIDE_LIST_OWNER')
      if (!isProperty(singleBoundExpression(button, 'data-view-id'), 'child', 'id')) addIssue('HOME_CATEGORY_VIEW_ID_BINDING_INVALID')
      const icons = collectTemplateElements(button, (node) => node.tag === iconLocalName)
      if (icons.length !== 1) addIssue(icons.length ? 'DUPLICATE_HOME_ICON_PROVIDER' : 'HOME_ICON_PROVIDER_MISSING')
      if (icons.length === 1) {
        const icon = icons[0]
        if (!isProperty(singleBoundExpression(icon, 'name'), 'child', 'icon')) addIssue('HOME_ICON_NAME_PROVIDER_INVALID')
        if (!isIdentifier(singleBoundExpression(icon, 'theme-id'), 'themeId')) addIssue('HOME_ICON_THEME_PROVIDER_INVALID')
        logicalSize = numericAttribute(icon, 'size')
        if (logicalSize !== STANDARD_LOGICAL_SIZE) addIssue('HOME_ICON_LOGICAL_SIZE_MISMATCH')
        if (staticAttributes(icon, 'decorative').length !== 1) addIssue('HOME_ICON_DECORATIVE_CONTRACT_MISSING')
      }
      const wrappers = collectTemplateElements(button, (node) => node.tag === 'span' && hasClass(node, 'grm-desktop-navigation__category-icon'))
      if (wrappers.length !== 1 || (icons.length === 1 && !isWithinTemplateElement(wrappers[0], icons[0]))) addIssue('HOME_ICON_WRAPPER_MISSING_OR_DUPLICATE')
    }
    if (panels.length === 1 && buttons.length === 1) {
      const panelId = staticAttributes(panels[0], 'id')[0]?.value?.content
      const listClass = classTokens(list).find((token) => token === 'grm-desktop-navigation__category-items')
      const buttonClass = classTokens(buttons[0]).find((token) => token === 'grm-desktop-navigation__category-item')
      if (panelId && listClass && buttonClass) selector = `aside#${panelId} .${listClass} button.${buttonClass}[data-view-id] svg.sidebar-theme-icon`
      if (selector !== HOME_CATEGORY_SELECTOR) addIssue('HOME_CATEGORY_SELECTOR_CONTRACT_MISMATCH')
    }
  }
  if (iconImports.length !== 1) addIssue('HOME_SIDEBAR_THEME_ICON_IMPORT_MISSING_OR_DUPLICATE')
  if (typedDefinePropCount(parsed.script, 'themeId') !== 1) addIssue('HOME_THEME_ID_PROP_OWNER_MISSING_OR_DUPLICATE')
  const resourceChildrenOwners = variableDeclarations(parsed.script, 'resourceChildren')
  if (resourceChildrenOwners.length !== 1 || !isCallNamed(resourceChildrenOwners[0]?.initializer, 'computed')) addIssue('HOME_CATEGORY_SOURCE_OWNER_MISSING_OR_DUPLICATE')
  return {
    id: 'AppNavMenu', file, selector, logicalSize,
    iconComponent: 'SidebarThemeIcon', iconLocalName, renderKind: 'inline-svg', iconThemeProvider: 'themeId', categoryListOwner: 'resourceChildren',
    status: issues.length === 0 ? 'SOURCE_VERIFIED' : 'BLOCKED', issues,
  }
}

function inspectMinimalCategoryConsumer(definition, parsed, sourceText) {
  const issues = []
  const check = (condition, code) => { if (!condition) issues.push(code) }
  const icons = collectTemplateElements(parsed.template, node => node.tag === 'CategoryGlyph')
  const slots = collectTemplateElements(parsed.template, node => node.tag === 'span' && hasClass(node, 'category-card-icon'))
  const art = collectTemplateElements(parsed.template, node => node.tag === 'CategoryArtwork')
  const size = icons.length === 1 ? numericAttribute(icons[0], 'size') : null
  check(icons.length === 1, 'CATEGORY_GLYPH_NODE_MISSING_OR_DUPLICATE')
  check(size !== null && size >= 24, 'LOGICAL_SIZE_BELOW_MEDIUM_MINIMUM')
  check(size === definition.logicalSize, 'LOGICAL_SIZE_DIFFERS_FROM_R4_CONSUMER')
  const name = icons.length === 1 && singleBoundExpression(icons[0], 'name')
  check(name && ts.isBinaryExpression(name) && name.operatorToken.kind === ts.SyntaxKind.BarBarToken && isProperty(name.left, definition.model, 'icon') && ts.isStringLiteral(name.right) && name.right.text === '', 'ICON_KEY_BINDING_MISSING')
  check(slots.length === 1 && icons.length === 1 && isWithinTemplateElement(slots[0], icons[0]), 'CATEGORY_GLYPH_IDENTITY_SLOT_INVALID')
  check(!slots.some(slot => collectTemplateElements(slot, node => node.tag === 'AppIcon').length), 'APP_ICON_USED_FOR_CATEGORY_IDENTITY')
  const owners = variableDeclarations(parsed.script, 'cardStyle')
  check(owners.length === 1 && isCallNamed(owners[0]?.initializer, 'useCategoryCardStyle') && owners[0].initializer.arguments.length === 0, 'CARD_STYLE_OWNER_MISSING_OR_DUPLICATE')
  check(callNodes(parsed.script, 'useCategoryCardStyle').length === 1 && namedImportCount(parsed.script, 'useCategoryCardStyle', 'composables/useAppearance') === 1, 'CARD_STYLE_IMPORT_OR_OWNER_INVALID')
  check(defaultImportCount(parsed.script, 'CategoryGlyph', 'CategoryGlyph.vue') === 1 && defaultImportCount(parsed.script, 'CategoryArtwork', 'CategoryArtwork.vue') === 1, 'CATEGORY_PRESENTATION_IMPORT_INVALID')
  check(art.length === 1 && isProperty(singleBoundExpression(art[0], 'type'), definition.model, 'id'), 'ILLUSTRATION_TYPE_BINDING_INVALID')
  const conditionalOwners = collectTemplateElements(parsed.template, node => (node.props || []).some(prop => prop.type === 7 && prop.name === 'if' && prop.exp?.content === "cardStyle === 'illustrated' && category.kind === 'system'"))
  check(art.length === 1 && conditionalOwners.some(owner => isWithinTemplateElement(owner, art[0])), 'ILLUSTRATION_BRANCH_NOT_GATED')
  const hasDirective = (node, name, expression) => (node?.props || []).some(prop => prop.type === 7 && prop.name === name && (expression === undefined || prop.exp?.content === expression))
  // A v-else must be the immediate sibling of the verified illustrated branch,
  // not merely an unrelated else somewhere inside the consumer template.
  const exclusiveCardBranch = slots.length === 1 && hasDirective(slots[0], 'else')
    && collectTemplateElements(parsed.template).some(parent => {
      const siblings = (parent.children || []).filter(node => node.type !== 3 && !(node.type === 2 && !node.content.trim()))
      const index = siblings.indexOf(slots[0])
      return index > 0 && conditionalOwners.includes(siblings[index - 1])
        && art.length === 1 && isWithinTemplateElement(siblings[index - 1], art[0])
    })
  const minimalGated = definition.id === 'CategoryCard'
    ? exclusiveCardBranch
    : icons.length === 1 && hasDirective(icons[0], 'else') && art.length === 1 && hasDirective(art[0], 'if', "cardStyle === 'illustrated' && category.kind === 'system'")
  check(minimalGated, 'MINIMAL_BRANCH_NOT_EXCLUSIVE')
  if (definition.id === 'CategoryCard') {
    const imageEntry = conditionalOwners.find(owner => art.length === 1 && isWithinTemplateElement(owner, art[0]))
    const click = (imageEntry?.props || []).find(prop => prop.type === 7 && prop.name === 'on' && prop.arg?.content === 'click')
    check(imageEntry?.tag === 'button' && (imageEntry.props || []).some(prop => prop.type === 6 && prop.name === 'type' && prop.value?.content === 'button')
      && click?.modifiers.some(modifier => modifier === 'stop' || modifier.content === 'stop') && click.exp?.content === "emit('enter')", 'ILLUSTRATION_ENTRY_BUTTON_INVALID')
  }


  const actions = collectTemplateElements(parsed.template, node => node.tag === 'AppIcon').filter(node => !slots.some(slot => isWithinTemplateElement(slot, node)))
  check(actions.length > 0 && defaultImportCount(parsed.script, 'AppIcon', 'common/AppIcon.vue') === 1, 'ACTION_APP_ICON_ISOLATION_NOT_PRESENT')
  return { id: definition.id, component: definition.component, file: definition.file, selector: definition.selector, state: definition.state, expectedLogicalSize: definition.logicalSize, logicalSize: size,
    presentation: definition.presentation, iconComponent: 'CategoryGlyph', iconKeyResolver: 'categoryGlyphKey', themePackProvider: null, presentationProvider: 'useCategoryCardStyle', actionIconComponent: actions.length ? 'AppIcon' : null, actionAppIconCount: actions.length,
    status: issues.length ? 'BLOCKED' : 'SOURCE_VERIFIED', issues }
}

function inspectCategoryConsumerSfc(definition, sourceText) {
  const issues = []
  const addIssue = (code) => { if (!issues.includes(code)) issues.push(code) }
  if (typeof sourceText !== 'string') {
    addIssue('CONSUMER_SOURCE_MISSING')
    return { id: definition.id, component: definition.component, file: definition.file, selector: definition.selector, expectedLogicalSize: definition.logicalSize, logicalSize: null, status: 'BLOCKED', issues }
  }
  const parsed = parseVueSfcAst(sourceText, definition.file)
  if (!parsed) {
    addIssue('CONSUMER_SFC_PARSE_FAILED')
    return { id: definition.id, component: definition.component, file: definition.file, selector: definition.selector, expectedLogicalSize: definition.logicalSize, logicalSize: null, status: 'BLOCKED', issues }
  }
  if (definition.presentation === 'minimal-or-illustrated') return inspectMinimalCategoryConsumer(definition, parsed, sourceText)
  const iconNodes = collectTemplateElements(parsed.template, (node) => node.tag === 'AdaptiveThemeIcon')
  const identitySlots = collectTemplateElements(parsed.template, (node) => node.tag === 'span' && hasClass(node, 'category-card-icon'))
  if (iconNodes.length !== 1) addIssue(iconNodes.length ? 'DUPLICATE_ADAPTIVE_THEME_ICON_NODE' : 'ADAPTIVE_THEME_ICON_NODE_MISSING')
  if (identitySlots.length !== 1) addIssue(identitySlots.length ? 'DUPLICATE_CATEGORY_IDENTITY_SLOT' : 'CATEGORY_IDENTITY_SLOT_MISSING')
  let logicalSize = null
  if (iconNodes.length === 1) {
    const icon = iconNodes[0]
    logicalSize = numericAttribute(icon, 'size')
    if (!isIconKeyResolverExpression(singleBoundExpression(icon, 'name'), definition.model)) addIssue('ICON_KEY_RESOLVER_MISSING')
    if (!isIdentifier(singleBoundExpression(icon, 'theme-id'), 'themePack')) addIssue('THEME_PACK_BINDING_MISSING')
    if (logicalSize === null) addIssue('LOGICAL_SIZE_MISSING')
    else if (logicalSize < 24) addIssue('LOGICAL_SIZE_BELOW_MEDIUM_MINIMUM')
    else if (logicalSize !== definition.logicalSize) addIssue('LOGICAL_SIZE_DIFFERS_FROM_R4_CONSUMER')
  }
  if (identitySlots.length === 1) {
    const identitySlot = identitySlots[0]
    if (collectTemplateElements(identitySlot, (node) => node.tag === 'AdaptiveThemeIcon').length !== 1) addIssue('IDENTITY_SLOT_NOT_BACKED_BY_ONE_ADAPTIVE_THEME_ICON')
    if (collectTemplateElements(identitySlot, (node) => node.tag === 'AppIcon').length > 0) addIssue('APP_ICON_USED_FOR_CATEGORY_IDENTITY')
    if (iconNodes.length === 1 && !isWithinTemplateElement(identitySlot, iconNodes[0])) addIssue('IDENTITY_SLOT_NOT_BACKED_BY_ONE_ADAPTIVE_THEME_ICON')
  }
  const themePackOwners = variableDeclarations(parsed.script, 'themePack')
  if (themePackOwners.length > 1) addIssue('DUPLICATE_THEME_PACK_TOP_LEVEL_DECLARATION')
  if (themePackOwners.length !== 1 || !isCallNamed(themePackOwners[0]?.initializer, 'useThemePack') || themePackOwners[0].initializer.arguments.length !== 0
      || !ts.isVariableDeclarationList(themePackOwners[0].parent) || (themePackOwners[0].parent.flags & ts.NodeFlags.Const) === 0) addIssue('THEME_PACK_OWNER_MISSING')
  if (callNodes(parsed.script, 'useThemePack').length !== 1) addIssue('THEME_PACK_OWNER_NOT_UNIQUE')
  if (defaultImportCount(parsed.script, 'AdaptiveThemeIcon', 'theme-icons/AdaptiveThemeIcon.vue') !== 1) addIssue('ADAPTIVE_THEME_ICON_IMPORT_MISSING_OR_DUPLICATE')
  if (namedImportCount(parsed.script, 'useThemePack', 'composables/themeAssets/useThemeAssets') !== 1) addIssue('THEME_PACK_IMPORT_MISSING_OR_DUPLICATE')
  if (namedImportCount(parsed.script, 'resolveIconKey', 'utils/iconRegistry') !== 1) addIssue('ICON_KEY_RESOLVER_IMPORT_MISSING_OR_DUPLICATE')
  const outsideActionIcons = collectTemplateElements(parsed.template, (node) => node.tag === 'AppIcon')
    .filter((node) => identitySlots.length !== 1 || !isWithinTemplateElement(identitySlots[0], node))
  if (outsideActionIcons.length === 0 || defaultImportCount(parsed.script, 'AppIcon', 'common/AppIcon.vue') !== 1) addIssue('ACTION_APP_ICON_ISOLATION_NOT_PRESENT')
  return {
    id: definition.id, component: definition.component, file: definition.file, selector: definition.selector, state: definition.state,
    expectedLogicalSize: definition.logicalSize, logicalSize,
    iconComponent: iconNodes.length === 1 ? 'AdaptiveThemeIcon' : null,
    iconKeyResolver: 'resolveIconKey', themePackProvider: 'useThemePack',
    actionIconComponent: outsideActionIcons.length ? 'AppIcon' : null, actionAppIconCount: outsideActionIcons.length,
    status: issues.length === 0 ? 'SOURCE_VERIFIED' : 'BLOCKED', issues,
  }
}

function analyzeCategoryCenterConsumerInventory(options = {}) {
  const sourceTexts = options.sourceTexts || readCategoryConsumerSourceTexts(options.sourceRoot || SOURCE_ROOT, options.fsApi || fs, options.pathApi || path)
  const primaryConsumer = inspectPrimaryCategoryNavigation(sourceTexts)
  const consumers = CATEGORY_CENTER_MEDIUM_CONSUMER_DEFINITIONS.map((definition) => inspectCategoryConsumerSfc(definition, sourceTexts[definition.file]))
  const themePackProvider = inspectThemePackProvider(sourceTexts[HOME_SOURCE_FILES.themeAssets])
  const mediumIconProvider = inspectAdaptiveThemeProvider(sourceTexts)
  const categoryPageOwner = inspectCategoryCenterPageOwner(sourceTexts)
  const sourceConsumers = consumers.filter((consumer) => consumer.status === 'SOURCE_VERIFIED')
  const requiredConsumerIds = CATEGORY_CENTER_MEDIUM_CONSUMER_DEFINITIONS.map((definition) => definition.id)
  const currentConsumerIds = sourceConsumers.map((consumer) => consumer.id)
  const blockers = []
  for (const code of primaryConsumer.issues || []) blockers.push({ code, file: primaryConsumer.issueSources?.[code] || primaryConsumer.file })
  for (const code of mediumIconProvider.issues) blockers.push({ code, file: mediumIconProvider.issueSources?.[code] || mediumIconProvider.file })
  for (const code of themePackProvider.issues) blockers.push({ code, file: HOME_SOURCE_FILES.themeAssets })
  for (const code of categoryPageOwner.issues) blockers.push({ code, file: HOME_SOURCE_FILES.categoryPage })
  for (const consumer of consumers) for (const code of consumer.issues) blockers.push({ code, file: consumer.file })
  for (const [file, checks] of [
    [HOME_SOURCE_FILES.categoryGlyph, ['viewBox="0 0 24 24"', 'stroke="currentColor"', 'stroke-width="1.8"', 'categoryGlyphKey(props.name)', 'categoryGlyphPaths(key.value)', ':d="path"']],
    [HOME_SOURCE_FILES.categoryGlyphMap, ['Object.freeze(', 'resolveIconKey(name)', 'Object.prototype.hasOwnProperty.call(CATEGORY_GLYPHS, key)']],
    [HOME_SOURCE_FILES.categoryArtwork, ['resolveCategoryCardArtwork(props.type, theme.value, { matchedOnly: true, icon: props.icon })', 'useThemePack()', ':src="source"', 'loading="lazy"', 'object-fit: contain']],
  ]) {
    const value = sourceTexts[file]
    if (typeof value !== 'string' || !checks.every(check => value.includes(check)) || value.includes('v-html') || (file.endsWith('.vue') && !parseVueSfcAst(value, file))) blockers.push({ code: 'CATEGORY_PRESENTATION_PROVIDER_INVALID', file })
  }
  const uniqueBlockers = blockers.filter((item, index) => blockers.findIndex((candidate) => candidate.code === item.code && candidate.file === item.file) === index)
  const ready = primaryConsumer.status === 'SOURCE_VERIFIED'
    && currentConsumerIds.length === requiredConsumerIds.length
    && stableJson(currentConsumerIds) === stableJson(requiredConsumerIds)
    && uniqueBlockers.length === 0

  return {
    status: ready ? 'SOURCE_INVENTORY_READY_FOR_LATER_LIVE_RUN' : 'BLOCKED_MEDIUM_THEME_CATEGORY_INVENTORY',
    sourceInventoryReady: ready,
    liveAdmissionAllowed: false,
    liveBlockers: [SIDEBAR_SVG_LIVE_BLOCKER],
    liveUiStatus: 'NOT VERIFIED',
    minimumLogicalSize: 24,
    requiredConsumerIds,
    runtimePlanConsumerIds: requiredConsumerIds.slice(),
    primaryConsumer,
    currentThemedCategoryConsumers: [primaryConsumer],
    currentMediumThemedCategoryConsumers: sourceConsumers,
    consumers,
    sourceQualification: {
      method: 'Vue SFC and TypeScript AST; source digests are not qualification evidence',
      status: ready ? 'SEMANTICALLY_VERIFIED' : 'BLOCKED',
      checkedFiles: SOURCE_CONTRACT_FILES.filter((file) => typeof sourceTexts[file] === 'string').length,
      sourceFiles: SOURCE_CONTRACT_FILES.slice(),
    },
    blockers: uniqueBlockers,
    sourceEvidence: SOURCE_CONTRACT_FILES.slice(),
    runtimeProbe: {
      route: '#/category-center',
      rootSelector: CATEGORY_CENTER_ROOT_SELECTOR,
      consumers: CATEGORY_CENTER_MEDIUM_CONSUMER_DEFINITIONS.map((definition) => ({ id: definition.id, selector: definition.selector, logicalSize: definition.logicalSize })),
      sizes: MEDIUM_LOGICAL_SIZES,
      usesProductionPageDom: true,
    },
    policy: 'Only AST-verified category identity slots through AdaptiveThemeIcon and the shared AppIcon registry at 24px or larger qualify for source inventory; AppIcon actions are excluded by slot ownership. Static checks, a CSS resize, or synthetic icon page cannot satisfy live coverage.',
  }
}

function buildCategoryCenterLivePlan(inventory) {
  const consumerIds = CATEGORY_CENTER_MEDIUM_CONSUMER_DEFINITIONS.map((definition) => definition.id)
  const primaryConsumer = inventory.primaryConsumer
  return {
    status: 'BLOCKED_SIDEBAR_SVG_LIVE_EVIDENCE',
    liveBlocker: SIDEBAR_SVG_LIVE_BLOCKER,
    liveUiStatus: 'NOT VERIFIED',
    route: '#/category-center',
    pageSource: 'src/pages/CategoryCenterView.vue',
    rootSelector: CATEGORY_CENTER_ROOT_SELECTOR,
    usesProductionPageDom: true,
    syntheticIconPageAllowed: false,
    homeNavigationConsumer: {
      id: 'AppNavMenu',
      selector: primaryConsumer.selector,
      logicalSize: primaryConsumer.logicalSize,
      requestedLogicalSize: primaryConsumer.logicalSize,
      resolvedLogicalSize: STANDARD_RESOLVED_LOGICAL_SIZE,
      sourceStatus: primaryConsumer.status,
      renderKind: primaryConsumer.renderKind,
    },
    consumerIds,
    consumers: CATEGORY_CENTER_MEDIUM_CONSUMER_DEFINITIONS.map((definition) => {
      const current = inventory.consumers.find((item) => item.id === definition.id)
      return {
        id: definition.id,
        component: definition.component,
        file: definition.file,
        selector: definition.selector,
        logicalSize: definition.logicalSize,
        state: definition.state,
        sourceStatus: current ? current.status : 'BLOCKED',
      }
    }),
    themes: ['a', 'b', 'd'],
    themeSwitch: 'Use the production Settings appearance control and real AppNavMenu route buttons; record the actual theme attributes before capture.',
    viewportWidths: [800, 1100, 1440],
    viewportHeight: 900,
    requestedLogicalSizes: [primaryConsumer.logicalSize, 24, 52],
    actualLogicalSizes: [STANDARD_RESOLVED_LOGICAL_SIZE, 24, 52],
    liveStates: [
      { consumerId: 'CategoryCard', action: 'Open the real Category Center with filters cleared; inspect an actual system card in data-testid=category-system-gallery.' },
      { consumerId: 'CategoryRow', action: 'Create isolated custom categories through the visible CategoryEditDialog; use the real category-search-input to filter a custom result into the flat row list.' },
      { consumerId: 'MyCategoryTreeRow', action: 'Clear the real search filter and inspect the custom tree list produced by the Category Center; do not seed DOM or mount a replacement page.' },
    ],
    assertions: [
      'Home uses source-verified inline SidebarThemeIcon SVG at requested 18px, resolved 18px. The legacy external-image capture path cannot verify it; live admission remains blocked until SVG-specific evidence is implemented.',
      'Treat 24px as the medium-consumer admission boundary; Home request 18px resolves to the current production 18px size, and no medium consumer below 24px qualifies.',
      'A future SVG adapter must record trusted category key, optical variant, paths, computed color, theme pack, visibility intersection and actual viewport geometry; image URL and naturalWidth are not category evidence.',
      'All themes use shared category geometry: 18px is compact currentColor; 24px and 32px are standard with optional semantic theme accent.',
      'Category glyphs have no external image load failure path. Retain controlled image-load failure checks only for non-category AdaptiveThemeIcon consumers.',
      'Verify category action buttons remain excluded by category identity slot selectors; both actions and identities use AppIcon.',
    ],
    interactionRules: [
      'Use actual Electron window bounds and the real Category Center, Settings and navigation controls; record window.innerWidth, window.innerHeight and devicePixelRatio.',
      'Scroll the real page or its actual scroll owner to each consumer before measuring; do not resize CSS, mutate DOM, call private component methods or open a synthetic icon page.',
      'Create all custom-category fixtures only inside the fresh owned session data root; never read, copy or open real SaveData.',
    ],
  }
}

function assertLivePlanAdmission(plan) {
  const inventory = plan && plan.consumerCoverage && plan.consumerCoverage.medium
  const livePlan = plan && plan.categoryCenterLivePlan
  const primaryConsumer = plan && plan.consumerCoverage && plan.consumerCoverage.primaryConsumer
  const sourceTexts = readCategoryConsumerSourceTexts()
  const currentInventory = analyzeCategoryCenterConsumerInventory({ sourceTexts })
  assertPrimaryConsumerContract(primaryConsumer, sourceTexts)
  if (currentInventory.sourceInventoryReady !== true) throw new Error('live admission blocked: current source consumer inventory is not semantically verified')
  if (stableJson(inventory) !== stableJson(currentInventory)) throw new Error('live admission blocked: consumer inventory differs from current semantic source evidence')
  if (!inventory || inventory.status !== 'SOURCE_INVENTORY_READY_FOR_LATER_LIVE_RUN' || inventory.sourceInventoryReady !== true) {
    throw new Error('live admission blocked: real medium category consumer source inventory is not ready')
  }
  const expected = CATEGORY_CENTER_MEDIUM_CONSUMER_IDS
  const current = (inventory.currentMediumThemedCategoryConsumers || []).map((consumer) => consumer.id)
  if (stableJson(current) !== stableJson(expected)) throw new Error('live admission blocked: verified consumer list differs from the required R4 consumer set')
  if (!livePlan || stableJson(livePlan.consumerIds) !== stableJson(expected)) throw new Error('live admission blocked: category consumer inventory and live plan differ')
  if (!livePlan.homeNavigationConsumer || livePlan.homeNavigationConsumer.sourceStatus !== 'SOURCE_VERIFIED'
      || livePlan.homeNavigationConsumer.selector !== primaryConsumer.selector
      || livePlan.homeNavigationConsumer.logicalSize !== primaryConsumer.logicalSize
      || livePlan.homeNavigationConsumer.requestedLogicalSize !== primaryConsumer.logicalSize
      || livePlan.homeNavigationConsumer.resolvedLogicalSize !== STANDARD_RESOLVED_LOGICAL_SIZE) {
    throw new Error('live admission blocked: Home category-list source and live selector differ')
  }
  if (stableJson(livePlan.requestedLogicalSizes) !== stableJson([primaryConsumer.logicalSize, 24, 52])
      || stableJson(livePlan.actualLogicalSizes) !== stableJson([STANDARD_RESOLVED_LOGICAL_SIZE, 24, 52])) {
    throw new Error('live admission blocked: requested and production-resolved icon sizes differ from the current consumer contract')
  }
  const mediumTargets = (plan.runTargets || []).filter((target) => target.kind === 'medium-probe')
  if (mediumTargets.length !== THEMES.length || mediumTargets.some((target) => stableJson(target.consumerIds) !== stableJson(expected))) {
    throw new Error('live admission blocked: category consumer inventory and runtime targets differ')
  }
  throw new Error('live admission blocked: ' + SIDEBAR_SVG_LIVE_BLOCKER + '; legacy image URL evidence cannot certify SidebarThemeIcon inline SVG')
}

function getCurrentMediumConsumerInventory() {
  return analyzeCategoryCenterConsumerInventory()
}

function primaryConsumerProjection(primaryConsumer) {
  if (!primaryConsumer) return null
  return {
    id: primaryConsumer.id,
    file: primaryConsumer.file,
    selector: primaryConsumer.selector,
    logicalSize: primaryConsumer.logicalSize,
    countPerTheme: primaryConsumer.countPerTheme,
    iconComponent: primaryConsumer.iconComponent,
    iconLocalName: primaryConsumer.iconLocalName,
    renderKind: primaryConsumer.renderKind,
    iconThemeProvider: primaryConsumer.iconThemeProvider,
    categoryListOwner: primaryConsumer.categoryListOwner,
    status: primaryConsumer.status,
    issues: primaryConsumer.issues,
  }
}

function assertPrimaryConsumerContract(primaryConsumer, sourceTexts) {
  const currentSourceTexts = sourceTexts || readCategoryConsumerSourceTexts()
  const current = inspectPrimaryCategoryNavigation(currentSourceTexts)
  if (!primaryConsumer || current.status !== 'SOURCE_VERIFIED' || current.logicalSize !== STANDARD_LOGICAL_SIZE
      || current.selector !== HOME_CATEGORY_SELECTOR
      || stableJson(primaryConsumerProjection(primaryConsumer)) !== stableJson(primaryConsumerProjection(current))) {
    throw new Error('Home category matrix requires current AST-verified 18px category-list source evidence')
  }
  return current
}

function makeHomeCell(theme, key, primaryConsumer) {
  return Object.freeze({
    id: theme + '-' + key + '-home-nav-' + primaryConsumer.logicalSize,
    kind: 'category-icon',
    theme,
    key,
    route: '#/',
    consumer: 'home-sidebar-category-list',
    renderKind: 'inline-svg',
    selector: primaryConsumer.selector,
    logicalSize: primaryConsumer.logicalSize,
    requestedLogicalSize: primaryConsumer.logicalSize,
    resolvedLogicalSize: STANDARD_RESOLVED_LOGICAL_SIZE,
  })
}

function buildVisualMatrix(primaryConsumer, sourceTexts) {
  const current = primaryConsumer ? assertPrimaryConsumerContract(primaryConsumer, sourceTexts)
    : inspectPrimaryCategoryNavigation(sourceTexts || readCategoryConsumerSourceTexts())
  if (current.status !== 'SOURCE_VERIFIED') throw new Error('Home category matrix source contract is blocked')
  return THEMES.flatMap((theme) => CATEGORY_KEYS.map((key) => makeHomeCell(theme, key, current)))
}

function validateVisualMatrix(matrix, primaryConsumer, sourceTexts) {
  const expected = buildVisualMatrix(primaryConsumer, sourceTexts)
  if (!Array.isArray(matrix) || matrix.length !== expected.length) throw new Error('visual matrix must contain exactly 30 AST-verified 18px Home category-list cells')
  const seen = new Set()
  for (let index = 0; index < expected.length; index += 1) {
    const actual = matrix[index]
    if (!actual || stableJson(actual) !== stableJson(expected[index])) throw new Error('visual matrix differs from the canonical theme/category order at index ' + index)
    if (seen.has(actual.id)) throw new Error('visual matrix contains a duplicate cell: ' + actual.id)
    seen.add(actual.id)
  }
  return true
}

function buildRunTargets(consumerIds = CATEGORY_CENTER_MEDIUM_CONSUMER_IDS, primaryConsumer, sourceTexts) {
  const current = primaryConsumer ? assertPrimaryConsumerContract(primaryConsumer, sourceTexts)
    : inspectPrimaryCategoryNavigation(sourceTexts || readCategoryConsumerSourceTexts())
  validateVisualMatrix(buildVisualMatrix(current, sourceTexts), current, sourceTexts)
  const plannedConsumerIds = Array.from(consumerIds || [])
  return THEMES.flatMap((theme) => [
    ...CATEGORY_KEYS.map((key) => makeHomeCell(theme, key, current)),
    Object.freeze({
      id: theme + '-category-center-medium-consumer-probe',
      kind: 'medium-probe',
      theme,
      route: '#/category-center',
      consumer: 'category-center-live-dom-medium-probe',
      selector: CATEGORY_CENTER_SELECTOR,
      logicalSizes: MEDIUM_LOGICAL_SIZES,
      consumerIds: Object.freeze(plannedConsumerIds.slice()),
    }),
  ])
}

function createCompilePlan() {
  const sourceTexts = readCategoryConsumerSourceTexts()
  const mediumConsumerInventory = analyzeCategoryCenterConsumerInventory({ sourceTexts })
  const primaryConsumer = mediumConsumerInventory.primaryConsumer
  const categoryCenterLivePlan = buildCategoryCenterLivePlan(mediumConsumerInventory)
  const matrix = buildVisualMatrix(primaryConsumer, sourceTexts)
  const plan = {
    schemaVersion: 2,
    runner: RUNNER_ID,
    enabledByDefault: false,
    activation: { exactFlag: RUN_FLAG, compileOnlyFlag: COMPILE_ONLY_FLAG, sessionRootFlag: SESSION_ROOT_FLAG, sampleSessionRoot: SAMPLE_SESSION_ROOT },
    runtime: {
      kind: 'current-source-electron-dev',
      sourceRoot: SOURCE_ROOT,
      appEntry: 'electron/main.js',
      appPathArgument: SOURCE_ROOT,
      ownedElectronRoot: OWNED_ELECTRON_ROOT,
      ownedElectronExecutable: OWNED_ELECTRON_EXE,
      gpu: 'normal-default',
      smoke: false,
      syncOwnedRuntime: false,
      runtimeThisBatch: 'NOT VERIFIED; only source checks and compile-only are authorized in this batch',
    },
    ports: [
      { role: 'vite', address: '127.0.0.1', port: VITE_PORT, strict: true },
      { role: 'cdp', address: '127.0.0.1', port: CDP_PORT, strict: true },
    ],
    application: { origin: APP_ORIGIN, initialUrl: APP_URL, renderer: 'current-source Vite entry plus window.electronAPI; no file or dist renderer' },
    session: {
      root: SAMPLE_SESSION_ROOT,
      requiredParent: WORKSPACES_ROOT,
      mustBeAbsent: true,
      strictDirectChild: true,
      layout: ['data-root/SaveData', 'profile', 'evidence'],
      realSaveDataAccess: 'forbidden; only the new isolated data-root is passed to Electron',
    },
    matrix,
    runTargets: buildRunTargets(categoryCenterLivePlan.consumerIds, primaryConsumer, sourceTexts),
    categories: CATEGORY_KEYS,
    themes: THEMES,
    consumerCoverage: {
      primaryPage: { route: '#/', description: 'production Home route with ten visible page-config children in AppNavMenu' },
      primaryConsumer: Object.assign({}, primaryConsumer, { countPerTheme: CATEGORY_KEYS.length }),
      medium: mediumConsumerInventory,
      liveUiStatus: 'NOT VERIFIED',
      fullVisualAcceptanceAllowed: false,
      humanReviewRequired: ['semantic recognizability', 'theme personality', 'contrast on actual backgrounds'],
    },
    categoryCenterLivePlan,
    evidence: {
      oneFullRendererViewportPngPerIconCell: true,
      oneSameStemJsonPerPng: true,
      captureMethod: 'CDP Page.captureScreenshot fromSurface=true with no crop or synthetic page',
      requiredFields: REQUIRED_EVIDENCE_FIELDS,
      resolver: 'Category Center and SidebarThemeIcon category identities delegate to the shared trusted AppIcon VNode registry; this legacy image runner cannot qualify their live SVG evidence',
      liveBlocker: SIDEBAR_SVG_LIVE_BLOCKER,
      dTheme: { homeInlineSvg: 'shared compact currentColor geometry at 18px; live evidence blocked', categoryCenter24Or32: 'shared standard geometry with semantic accent; live evidence blocked' },
      automaticHumanVisualPass: false,
    },
    interactions: {
      themeSelection: 'physical CDP mouse and keyboard events on the production Settings select containing a/b/d options',
      routes: 'Legacy image-based navigation is blocked until the current SidebarThemeIcon SVG controls have a verified runtime adapter',
      domMutation: false,
      cssResize: false,
      privateComponentMethods: false,
    },
    anchors: {
      sourceAndConsumer: { method: 'Vue SFC and TypeScript AST semantic qualification', files: SOURCE_CONTRACT_FILES },
      sourceRuntimeDependencies: SOURCE_RUNTIME_ANCHORS,
      productionAssets: CATEGORY_ASSET_QUALIFICATIONS,
      ownedRuntime: ACCEPTED_OWNED_RUNTIME_ANCHORS,
    },
    safety: {
      defaultCall: 'disabled with no filesystem creation, port probe, or process launch',
      compileOnly: 'deterministic Vue SFC and TypeScript AST source-contract plan; no runtime, filesystem writes, port probes, or process launch',
      existingSession: 'refuse; never overwrite or delete prior evidence',
      occupiedPort: 'refuse exact 127.0.0.1 ports; no fallback port',
      firstFailure: 'stop all later target actions; one failure screenshot and sanitized DOM snapshot maximum',
      cleanup: 'recorded run process tree and its isolated data-root/profile only; preserve evidence and unrelated processes',
      localData: 'no real SaveData open, copy, database, app, or IPC read',
    },
  }
  const fingerprint = crypto.createHash('sha256').update(stableJson(plan)).digest('hex').toUpperCase()
  return Object.assign({}, plan, { fingerprint })
}

function validateCompilePlan(plan) {
  if (!plan || plan.schemaVersion !== 2 || plan.runner !== RUNNER_ID || plan.enabledByDefault !== false) throw new Error('compile plan identity, schema, or default-off contract is invalid')
  if (plan.ports?.map((item) => item.port).join(',') !== TASK_PORTS.join(',')) throw new Error('compile plan does not pin the exact Vite/CDP port pair')
  if (plan.matrix?.length !== 30 || plan.runTargets?.length !== 33) throw new Error('compile plan matrix or medium-probe sequence is incomplete')
  if (stableJson(plan.anchors?.productionAssets) !== stableJson(CATEGORY_ASSET_QUALIFICATIONS)) throw new Error('compile plan production category asset contract differs')
  const sourceTexts = readCategoryConsumerSourceTexts()
  const currentInventory = analyzeCategoryCenterConsumerInventory({ sourceTexts })
  const primaryConsumer = plan.consumerCoverage && plan.consumerCoverage.primaryConsumer
  const plannedMedium = plan.consumerCoverage && plan.consumerCoverage.medium
  if (!plannedMedium) throw new Error('compile plan medium consumer contract is missing')
  assertPrimaryConsumerContract(primaryConsumer, sourceTexts)
  if (stableJson(plannedMedium) !== stableJson(currentInventory)) throw new Error('compile plan medium source evidence differs from the current AST inventory')
  validateVisualMatrix(plan.matrix, primaryConsumer, sourceTexts)
  const requiredConsumerIds = CATEGORY_CENTER_MEDIUM_CONSUMER_IDS
  const medium = plannedMedium
  const livePlan = plan.categoryCenterLivePlan
  if (!medium || stableJson(medium.requiredConsumerIds) !== stableJson(requiredConsumerIds)) throw new Error('compile plan medium consumer contract is incomplete')
  if (stableJson(medium.runtimePlanConsumerIds) !== stableJson(requiredConsumerIds)) throw new Error('compile plan consumer inventory/runtime plan declaration differs')
  if (!livePlan || livePlan.usesProductionPageDom !== true || livePlan.syntheticIconPageAllowed !== false) throw new Error('category-center live plan must stay on the production page DOM')
  if (!livePlan.homeNavigationConsumer || livePlan.homeNavigationConsumer.selector !== primaryConsumer.selector
      || livePlan.homeNavigationConsumer.logicalSize !== primaryConsumer.logicalSize) throw new Error('Home navigation source contract and live plan differ')
  if (stableJson(livePlan.consumerIds) !== stableJson(requiredConsumerIds)) throw new Error('category-center live plan consumers differ from the required R4 set')
  if (stableJson(livePlan.viewportWidths) !== stableJson([800, 1100, 1440])) throw new Error('category-center live plan omits a required real viewport width')
  if (stableJson(livePlan.requestedLogicalSizes) !== stableJson([primaryConsumer.logicalSize, 24, 52])
      || stableJson(livePlan.actualLogicalSizes) !== stableJson([STANDARD_RESOLVED_LOGICAL_SIZE, 24, 52])) {
    throw new Error('category-center live plan omits a required requested or production-resolved icon size')
  }
  const mediumTargets = plan.runTargets.filter((target) => target.kind === 'medium-probe')
  if (mediumTargets.length !== THEMES.length || mediumTargets.some((target) => stableJson(target.consumerIds) !== stableJson(requiredConsumerIds))) {
    throw new Error('compile plan medium consumer inventory/runtime targets differ')
  }
  const copy = Object.assign({}, plan)
  delete copy.fingerprint
  const expected = crypto.createHash('sha256').update(stableJson(copy)).digest('hex').toUpperCase()
  if (plan.fingerprint !== expected) throw new Error('compile plan fingerprint does not match its deterministic contents')
  if (medium.liveAdmissionAllowed !== false || livePlan.liveBlocker !== SIDEBAR_SVG_LIVE_BLOCKER
      || livePlan.status !== 'BLOCKED_SIDEBAR_SVG_LIVE_EVIDENCE' || plan.evidence.liveBlocker !== SIDEBAR_SVG_LIVE_BLOCKER) {
    throw new Error('compile plan must retain the explicit SidebarThemeIcon SVG live-evidence block')
  }
  return true
}

function parseInvocation(argv) {
  const args = Array.from(argv || [], String)
  if (!args.length) return { status: 'disabled', runner: RUNNER_ID, enabledByDefault: false }
  if (args.length === 1 && args[0] === COMPILE_ONLY_FLAG) {
    const plan = createCompilePlan()
    validateCompilePlan(plan)
    return { status: 'compile-only', runner: RUNNER_ID, plan }
  }
  if (args[0] !== RUN_FLAG) return { status: 'refused', runner: RUNNER_ID, reason: 'explicit live-run flag is required' }
  if (args.length !== 3 || args[1] !== SESSION_ROOT_FLAG) return { status: 'refused', runner: RUNNER_ID, reason: 'live mode requires exactly --run-live --session-root <absent direct child>' }
  try {
    const sessionRoot = validateSessionRootRequest(args[2])
    const plan = createCompilePlan()
    validateCompilePlan(plan)
    assertLivePlanAdmission(plan)
    return { status: 'run', runner: RUNNER_ID, sessionRoot, planFingerprint: plan.fingerprint }
  } catch (error) {
    return { status: 'refused', runner: RUNNER_ID, reason: error.message || String(error) }
  }
}

async function dispatchInvocation(argv, dependencies = {}) {
  const parsed = parseInvocation(argv)
  if (parsed.status !== 'run') return parsed
  if (typeof dependencies.run !== 'function') return { status: 'run-authorized-not-dispatched', runner: RUNNER_ID, sessionRoot: parsed.sessionRoot }
  return dependencies.run(parsed)
}

function validateSessionRootRequest(sessionRoot, options = {}) {
  const pathApi = options.pathApi || path
  const projectRoot = pathApi.resolve(options.projectRoot || PROJECT_ROOT)
  const workspaceRoot = pathApi.resolve(options.workspaceRoot || WORKSPACES_ROOT)
  if (typeof sessionRoot !== 'string' || !sessionRoot.trim() || !pathApi.isAbsolute(sessionRoot)) throw new Error('session root must be an absolute path')
  if (sessionRoot.split(/[\\/]+/u).includes('..')) throw new Error('session root cannot contain parent-directory traversal')
  const resolved = pathApi.resolve(sessionRoot)
  const expectedWorkspace = pathApi.join(projectRoot, '.grm-workspaces')
  if (pathKey(workspaceRoot, pathApi) !== pathKey(expectedWorkspace, pathApi)) throw new Error('.grm-workspaces must be a direct child of the project root')
  if (pathKey(pathApi.dirname(resolved), pathApi) !== pathKey(workspaceRoot, pathApi)) throw new Error('session root must be a strict direct child of project .grm-workspaces')
  if (!/^abd-category-icon-live-r3-[a-z0-9][a-z0-9-]{0,47}$/u.test(pathApi.basename(resolved))) throw new Error('session root name must use the abd-category-icon-live-r3- prefix and a safe suffix')
  return resolved
}

function isLinkOrReparsePoint(stat) {
  if (!stat) return false
  if (typeof stat.isSymbolicLink === 'function' && stat.isSymbolicLink()) return true
  if (typeof stat.attributes === 'number' && (stat.attributes & 0x400) !== 0) return true
  if (Array.isArray(stat.attributes) && stat.attributes.some((item) => String(item).toLowerCase() === 'reparsepoint')) return true
  return false
}

function assertPlainDirectoryStat(stat, label) {
  if (!stat || isLinkOrReparsePoint(stat) || typeof stat.isDirectory !== 'function' || !stat.isDirectory()) {
    throw new Error(label + ' must be a plain directory with no link or reparse point')
  }
  return true
}

function readPathChain(target, options = {}) {
  const fsApi = options.fsApi || fs
  const pathApi = options.pathApi || path
  const allowMissingFinal = options.allowMissingFinal === true
  const allowMissingSuffix = options.allowMissingSuffix === true
  const absolute = pathApi.resolve(target)
  const parsed = pathApi.parse(absolute)
  const segments = absolute.slice(parsed.root.length).split(pathApi.sep).filter(Boolean)
  let current = parsed.root
  let currentStat = null
  for (let index = 0; index < segments.length; index += 1) {
    current = pathApi.join(current, segments[index])
    let stat
    try {
      stat = fsApi.lstatSync(current)
    } catch (error) {
      const final = index === segments.length - 1
      if (error && error.code === 'ENOENT' && ((allowMissingFinal && final) || allowMissingSuffix)) {
        return { exists: false, path: absolute, missingPath: current, parent: pathApi.dirname(current) }
      }
      throw new Error('cannot inspect path component ' + current + ': ' + (error && error.message ? error.message : String(error)))
    }
    if (isLinkOrReparsePoint(stat)) throw new Error('path is a symbolic link or reparse point: ' + current)
    if (index < segments.length - 1) assertPlainDirectoryStat(stat, 'path component ' + current)
    currentStat = stat
  }
  if (!segments.length) currentStat = fsApi.lstatSync(parsed.root)
  return { exists: true, path: absolute, stat: currentStat }
}

function assertFreshSessionLocation(sessionRoot, options = {}) {
  const pathApi = options.pathApi || path
  const fsApi = options.fsApi || fs
  const projectRoot = pathApi.resolve(options.projectRoot || PROJECT_ROOT)
  const workspaceRoot = pathApi.resolve(options.workspaceRoot || WORKSPACES_ROOT)
  const resolved = validateSessionRootRequest(sessionRoot, { pathApi, projectRoot, workspaceRoot })
  const project = readPathChain(projectRoot, { fsApi, pathApi })
  assertPlainDirectoryStat(project.stat, 'project root')
  const workspace = readPathChain(workspaceRoot, { fsApi, pathApi, allowMissingSuffix: true })
  if (workspace.exists) assertPlainDirectoryStat(workspace.stat, '.grm-workspaces')
  if (workspace.exists) {
    const candidate = readPathChain(resolved, { fsApi, pathApi, allowMissingFinal: true })
    if (candidate.exists) throw new Error('requested session already exists; reuse or overwrite is refused')
  }
  return { sessionRoot: resolved, workspaceRoot, workspaceRootExists: workspace.exists, exists: false }
}

function assertNoReparsePath(target, options = {}) {
  const result = readPathChain(target, options)
  if (!result.exists) throw new Error('path does not exist: ' + target)
  return result
}

function verifyAnchorSet(root, anchors, options = {}) {
  const fsApi = options.fsApi || fs
  const pathApi = options.pathApi || path
  const realRoot = fsApi.realpathSync(root)
  if (pathKey(realRoot, pathApi) !== pathKey(root, pathApi)) throw new Error('anchor root resolves through a link or alternate path: ' + root)
  assertNoReparsePath(root, { fsApi, pathApi })
  const verified = []
  for (const anchor of anchors) {
    if (!/^[A-F0-9]{64}$/u.test(anchor.sha256)) throw new Error('anchor SHA-256 is malformed: ' + anchor.file)
    const filePath = pathApi.join(root, anchor.file)
    const inspected = assertNoReparsePath(filePath, { fsApi, pathApi })
    if (!inspected.stat.isFile()) throw new Error('anchor is not a regular file: ' + anchor.file)
    const bytes = fsApi.readFileSync(filePath)
    const actual = crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase()
    if (actual !== anchor.sha256) throw new Error('anchor hash mismatch: ' + anchor.file)
    if (anchor.bytes !== undefined && bytes.length !== anchor.bytes) throw new Error('anchor byte count mismatch: ' + anchor.file)
    verified.push({ file: anchor.file, bytes: bytes.length, sha256: actual })
  }
  return verified
}

function verifyCategoryAssetSet(root, options = {}) {
  const fsApi = options.fsApi || fs
  const pathApi = options.pathApi || path
  const resolvedRoot = pathApi.resolve(root)
  const realRoot = fsApi.realpathSync(resolvedRoot)
  if (pathKey(realRoot, pathApi) !== pathKey(resolvedRoot, pathApi)) throw new Error('category asset root resolves through a link or alternate path: ' + root)
  assertNoReparsePath(resolvedRoot, { fsApi, pathApi })

  for (const file of CATEGORY_ASSET_FILES) {
    const filePath = pathApi.join(resolvedRoot, file)
    const inspected = assertNoReparsePath(filePath, { fsApi, pathApi })
    if (!inspected.stat.isFile()) throw new Error('category asset is not a regular file: ' + file)
  }

  const result = categoryIconGenerator.checkCategoryIconFiles(CATEGORY_ASSET_FILES, {
    root: resolvedRoot,
    fsApi,
    pathApi,
  })
  if (!result.ok) throw new Error('category icon generator semantic mismatch: ' + result.mismatches.join(', '))
  return CATEGORY_ASSET_QUALIFICATIONS.map((qualification) => Object.assign({}, qualification))
}

function verifyAcceptedAnchors(options = {}) {
  const sourceRoot = options.sourceRoot || SOURCE_ROOT
  const ownedRoot = options.ownedRoot || OWNED_ELECTRON_ROOT
  const sourceTexts = readCategoryConsumerSourceTexts(sourceRoot, options.fsApi || fs, options.pathApi || path)
  const inventory = analyzeCategoryCenterConsumerInventory({ sourceTexts })
  if (inventory.sourceQualification.status !== 'SEMANTICALLY_VERIFIED' || inventory.liveAdmissionAllowed !== true) {
    throw new Error('accepted source contracts are not semantically verified')
  }
  return {
    sourceRoot,
    ownedRoot,
    source: SOURCE_CONTRACT_FILES.map((file) => ({ file, verifiedBy: 'Vue SFC and TypeScript AST' })),
    sourceQualification: inventory.sourceQualification,
    sourceRuntime: verifyAnchorSet(sourceRoot, SOURCE_RUNTIME_ANCHORS, options),
    assets: verifyCategoryAssetSet(sourceRoot, options),
    ownedRuntime: verifyAnchorSet(ownedRoot, ACCEPTED_OWNED_RUNTIME_ANCHORS, options),
  }
}

function createSessionLayout(sessionRoot, options = {}) {
  const fsApi = options.fsApi || fs
  const pathApi = options.pathApi || path
  const fresh = assertFreshSessionLocation(sessionRoot, options)
  if (!fresh.workspaceRootExists) {
    fsApi.mkdirSync(fresh.workspaceRoot)
    assertPlainDirectoryStat(assertNoReparsePath(fresh.workspaceRoot, { fsApi, pathApi }).stat, '.grm-workspaces')
  }
  assertFreshSessionLocation(fresh.sessionRoot, Object.assign({}, options, { fsApi, pathApi }))
  fsApi.mkdirSync(fresh.sessionRoot)
  const layout = {
    root: fresh.sessionRoot,
    dataRoot: pathApi.join(fresh.sessionRoot, 'data-root'),
    saveData: pathApi.join(fresh.sessionRoot, 'data-root', 'SaveData'),
    profile: pathApi.join(fresh.sessionRoot, 'profile'),
    evidence: pathApi.join(fresh.sessionRoot, 'evidence'),
  }
  for (const directory of [layout.dataRoot, layout.saveData, layout.profile, layout.evidence]) {
    fsApi.mkdirSync(directory)
    assertPlainDirectoryStat(assertNoReparsePath(directory, { fsApi, pathApi }).stat, 'new session directory ' + directory)
  }
  if (fsApi.readdirSync(layout.saveData).length || fsApi.readdirSync(layout.profile).length) throw new Error('isolated SaveData/profile directories must be empty at creation')
  layout.ownerFile = pathApi.join(layout.evidence, 'run-owner.json')
  layout.summaryFile = pathApi.join(layout.evidence, 'summary.json')
  layout.failureFile = pathApi.join(layout.evidence, 'failure.json')
  layout.cleanupFile = pathApi.join(layout.evidence, 'cleanup.json')
  assertIsolatedDataLayout(layout, pathApi)
  return layout
}

function assertIsolatedDataLayout(layout, pathApi = path) {
  if (!layout || !isStrictDescendant(layout.root, layout.dataRoot, pathApi) ||
      pathKey(layout.saveData, pathApi) !== pathKey(pathApi.join(layout.dataRoot, 'SaveData'), pathApi) ||
      !isStrictDescendant(layout.root, layout.profile, pathApi) || !isStrictDescendant(layout.root, layout.evidence, pathApi)) {
    throw new Error('data-root, SaveData, profile, and evidence must stay inside the fresh session root')
  }
  if (pathKey(layout.dataRoot, pathApi) === pathKey(pathApi.join(PROJECT_ROOT, 'SaveData'), pathApi)) {
    throw new Error('real project SaveData cannot be used as an isolated data-root')
  }
  return true
}

function guardRuntimeFlags(argv, env = process.env, platform = process.platform) {
  const args = Array.from(argv || [], String)
  const blocked = args.find((arg) => /(?:^|[-_])smoke(?:$|[-_=])/iu.test(arg) ||
    /^--(?:disable-gpu|disable-gpu-compositing|disable-gpu-rasterization|use-gl|use-angle|headless|no-sandbox|in-process-gpu)(?:=|$)/iu.test(arg))
  if (blocked) throw new Error('smoke or non-normal-GPU launch option is forbidden: ' + blocked)
  const active = /^(?:1|true|yes|on|software|swiftshader|headless|llvmpipe|softpipe|swr|warp)$/iu
  for (const [key, raw] of Object.entries(env || {})) {
    const value = String(raw || '').trim()
    if (/smoke/iu.test(key) && value && active.test(value)) throw new Error('smoke environment override is forbidden: ' + key)
    if (/(?:gpu|angle|opengl|swiftshader|mesa|gallium)/iu.test(key) && value && active.test(value)) throw new Error('non-normal-GPU environment override is forbidden: ' + key)
  }
  if (env.GRM_DEV_SERVER_BIN || env.GRM_ELECTRON_BIN || env.ELECTRON_OVERRIDE_DIST_PATH) throw new Error('custom Vite/Electron executable override is forbidden')
  if (env.NODE_OPTIONS && /--(?:require|import|loader|inspect)(?:=|\s|$)/iu.test(env.NODE_OPTIONS)) throw new Error('NODE_OPTIONS cannot inject code or an inspector')
  if (platform !== 'win32') throw new Error('the approved owned Electron runtime is Windows-only')
  return true
}

function buildLaunchEnvironment(baseEnv, dataRoot) {
  const env = Object.assign({}, baseEnv || {})
  for (const key of Object.keys(env)) {
    if (/smoke|gpu|angle|opengl|swiftshader|mesa|gallium/iu.test(key)) delete env[key]
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.GRM_DEV_SERVER_BIN
  delete env.GRM_ELECTRON_BIN
  delete env.ELECTRON_OVERRIDE_DIST_PATH
  env.NODE_ENV = 'development'
  env.GRM_TEMP_DATA_ROOT = path.resolve(dataRoot)
  return env
}

function buildLaunchContract(layout, options = {}) {
  assertIsolatedDataLayout(layout)
  const env = buildLaunchEnvironment(options.env || process.env, layout.dataRoot)
  const viteScript = path.join(SOURCE_ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
  return {
    mode: 'current-source-electron-dev',
    sourceRoot: SOURCE_ROOT,
    vite: {
      executable: options.nodeExecutable || process.execPath,
      args: [viteScript, '--host', '127.0.0.1', '--port', String(VITE_PORT), '--strictPort', '--clearScreen', 'false'],
      cwd: SOURCE_ROOT,
      expectedListener: { address: '127.0.0.1', port: VITE_PORT },
    },
    electron: {
      executable: OWNED_ELECTRON_EXE,
      args: [SOURCE_ROOT, '--user-data-dir=' + layout.profile, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + CDP_PORT],
      cwd: SOURCE_ROOT,
      expectedListener: { address: '127.0.0.1', port: CDP_PORT },
      appEntry: path.join(SOURCE_ROOT, 'electron', 'main.js'),
      gpu: 'normal-default',
      smoke: false,
    },
    env,
    ports: TASK_PORTS.slice(),
    fallbackPorts: false,
    realSaveData: 'not opened, copied, queried through SQLite, app, or IPC',
  }
}

async function assertPortsAvailable(ports, probe) {
  for (const port of ports) {
    let available = false
    try { available = await probe(port) === true } catch (_) { available = false }
    if (!available) throw new Error('required loopback port is occupied or unavailable; no fallback is allowed: ' + port)
  }
  return true
}

function checkPortAvailable(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => server.close((error) => error ? reject(error) : resolve(true)))
  })
}

function runPowerShell(script, options = {}) {
  const encoded = Buffer.from(String(script), 'utf16le').toString('base64')
  return execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    encoding: 'utf8', windowsHide: true, timeout: options.timeoutMs || 15000, maxBuffer: 8 * 1024 * 1024,
  }).trim()
}

function queryProcessTable() {
  const script = "$ErrorActionPreference='Stop'; Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine,CreationDate | ConvertTo-Json -Depth 3 -Compress"
  const output = runPowerShell(script)
  if (!output) return []
  const parsed = JSON.parse(output)
  return Array.isArray(parsed) ? parsed : [parsed]
}

function queryPortListeners(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid listener port')
  const script = "$ErrorActionPreference='Stop'; $p=" + String(port) + "; $rows=@(Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort,OwningProcess); if($rows.Count -eq 0){'[]'}else{$rows | ConvertTo-Json -Depth 3 -Compress}"
  const output = runPowerShell(script)
  if (!output || output === '[]') return []
  const parsed = JSON.parse(output)
  return Array.isArray(parsed) ? parsed : [parsed]
}

function assertNoListeners(rows, port) {
  if (Array.isArray(rows) && rows.length) throw new Error('required task port is already listened on: ' + port)
  return true
}

function assertListenerMatchesProcess(port, expectedPid) {
  const rows = queryPortListeners(port)
  if (rows.length !== 1 || Number(rows[0].LocalPort) !== port || Number(rows[0].OwningProcess) !== expectedPid ||
      String(rows[0].LocalAddress) !== '127.0.0.1') {
    throw new Error('task port must have exactly one loopback listener owned by its launched process: ' + port)
  }
  return rows[0]
}

function assertNoExistingOwnedRuntimeProcess(rows) {
  const executable = pathKey(OWNED_ELECTRON_EXE)
  const distRoot = pathKey(path.dirname(OWNED_ELECTRON_EXE)) + path.sep.toLowerCase()
  for (const row of rows || []) {
    const image = pathKey(String(row.ExecutablePath || ''))
    if (image === executable || image.startsWith(distRoot)) throw new Error('an existing process from the approved Electron runtime prevents isolated launch')
  }
  return true
}

function normalizeOriginUrl(value) {
  try {
    const url = new URL(String(value))
    return { origin: url.origin, href: url.href, pathname: url.pathname, protocol: url.protocol }
  } catch (_) { return null }
}

function selectUniquePageTarget(targets, expectedOrigin = APP_ORIGIN, port = CDP_PORT) {
  const pages = (Array.isArray(targets) ? targets : []).filter((item) => item && item.type === 'page')
  if (pages.length !== 1) throw new Error('owned Electron must expose exactly one page target')
  const target = pages[0]
  const url = normalizeOriginUrl(target.url)
  if (!url || url.origin !== expectedOrigin || url.protocol !== 'http:') throw new Error('page target is not the current-source Vite application origin')
  const ws = normalizeOriginUrl(target.webSocketDebuggerUrl)
  if (!ws || ws.protocol !== 'ws:' || !['127.0.0.1', 'localhost'].includes(new URL(target.webSocketDebuggerUrl).hostname.toLowerCase()) || Number(new URL(target.webSocketDebuggerUrl).port) !== port) {
    throw new Error('page CDP websocket is outside the exact loopback task port')
  }
  return { id: String(target.id), url: String(target.url), loopbackWebSocketUrl: target.webSocketDebuggerUrl }
}

function assertLivePageProof(proof) {
  if (!proof || proof.ready !== true || proof.electronApi !== true) {
    throw new Error('page proof is not a live current-source Electron renderer')
  }
  const pageUrl = normalizeOriginUrl(proof.href)
  if (!pageUrl || pageUrl.origin !== APP_ORIGIN || pageUrl.protocol !== 'http:' ||
      proof.origin !== pageUrl.origin || proof.protocol !== pageUrl.protocol) {
    throw new Error('page proof href, origin, and protocol do not identify the current-source Vite application')
  }
  let parsedPageUrl
  try { parsedPageUrl = new URL(proof.href) } catch (_) {
    throw new Error('page proof href is not a valid application URL')
  }
  if (typeof proof.hash !== 'string' || proof.hash !== parsedPageUrl.hash) throw new Error('page proof hash does not match its application URL')
  if (proof.distRenderer !== false || pageUrl.pathname.includes('/dist/')) throw new Error('page proof identifies a dist renderer')
  let moduleUrl
  try { moduleUrl = normalizeOriginUrl(new URL(proof.moduleEntry, pageUrl.href).href) } catch (_) { moduleUrl = null }
  if (!moduleUrl || moduleUrl.origin !== APP_ORIGIN || !/^\/src\/main\.ts$/u.test(moduleUrl.pathname)) throw new Error('page proof does not load current-source src/main.ts')
  if (!String(proof.userAgent || '').includes('Electron')) throw new Error('page proof user agent does not identify Electron')
  if (!proof.theme || typeof proof.theme.dataTheme !== 'string' || !proof.theme.dataTheme.trim() ||
      typeof proof.theme.dataThemePack !== 'string' || !proof.theme.dataThemePack.trim()) {
    throw new Error('page proof is missing the current document theme fields')
  }
  return true
}

function getNested(value, keyPath) {
  return String(keyPath).split('.').reduce((current, key) => current && current[key], value)
}

function assertRequiredEvidence(record) {
  for (const field of REQUIRED_EVIDENCE_FIELDS) {
    const value = getNested(record, field)
    if (value === undefined || value === null) throw new Error('evidence record is missing required field: ' + field)
  }
  return true
}

function rectIsValid(rect) {
  return Boolean(rect && ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(Number(rect[key]))) && Number(rect.width) > 0 && Number(rect.height) > 0)
}

function rectContains(outer, inner, tolerance = 1) {
  if (!rectIsValid(outer) || !rectIsValid(inner)) return false
  return Number(inner.x) >= Number(outer.x) - tolerance && Number(inner.y) >= Number(outer.y) - tolerance &&
    Number(inner.x) + Number(inner.width) <= Number(outer.x) + Number(outer.width) + tolerance &&
    Number(inner.y) + Number(inner.height) <= Number(outer.y) + Number(outer.height) + tolerance
}

function closeToLogicalSize(value, logicalSize) {
  const number = Number.parseFloat(String(value))
  return Number.isFinite(number) && Math.abs(number - logicalSize) <= 0.5
}

function assertCellMeasurement(cell, measurement) {
  if (!cell || !measurement) throw new Error('cell or live DOM measurement is missing')
  if (cell.route === '#/' || cell.renderKind === 'inline-svg' || (cell.route === '#/category-center' && CATEGORY_KEYS.includes(cell.key))) throw new Error(SIDEBAR_SVG_LIVE_BLOCKER + ': legacy image measurements cannot certify SidebarThemeIcon inline SVG')
  return assertLegacyImageMeasurement(cell, measurement)
}

// Historical image verifier retained for controlled failure injection only. Live admission
// is independently blocked above for every current category SVG consumer.
function assertLegacyImageMeasurement(cell, measurement) {
  if (!THEMES.includes(cell.theme) || !CATEGORY_KEYS.includes(cell.key)) throw new Error('visual cell theme/category is outside the frozen allowlist')
  const requestedSize = cell.requestedLogicalSize
  const expectedResolvedSize = cell.route === '#/' && requestedSize === STANDARD_LOGICAL_SIZE
    ? STANDARD_RESOLVED_LOGICAL_SIZE
    : cell.route === '#/category-center' && [24, 32].includes(requestedSize) ? requestedSize : null
  if (!Number.isInteger(cell.logicalSize) || !Number.isInteger(requestedSize) || cell.logicalSize !== requestedSize
      || expectedResolvedSize === null || cell.resolvedLogicalSize !== expectedResolvedSize) {
    throw new Error('requested and planned resolved logical sizes must match the current Home 18px to 20px or Category Center 24px/32px consumer')
  }
  if (measurement.routeHash !== cell.route) throw new Error('measurement route does not match the real consumer route')
  if (measurement.theme?.dataTheme !== cell.theme || measurement.theme?.dataThemePack !== cell.theme) throw new Error('root theme attributes do not match selected theme')
  const resolver = measurement.resolver
  if (!resolver || resolver.themePack !== cell.theme || resolver.iconKey !== cell.key) throw new Error('production resolver result does not match the target cell')
  if (measurement.requestedLogicalSize !== requestedSize || measurement.resolvedLogicalSize !== expectedResolvedSize
      || resolver.logicalSize !== expectedResolvedSize) throw new Error('requested and production-normalized logical sizes do not match the source contract')
  if (measurement.host?.dataThemePack !== cell.theme || Number(measurement.host?.dataLogicalSize) !== expectedResolvedSize || measurement.host?.dataIconVariant !== resolver.variant) {
    throw new Error('real AdaptiveThemeIcon host attributes differ from the production resolver')
  }
  const resolvedUrl = normalizeOriginUrl(resolver.url)
  const currentSrc = normalizeOriginUrl(measurement.image?.currentSrc)
  const srcAttribute = normalizeOriginUrl(measurement.image?.srcAttribute)
  if (!resolvedUrl || resolvedUrl.origin !== APP_ORIGIN || !currentSrc || currentSrc.href !== resolvedUrl.href || !srcAttribute || srcAttribute.href !== resolvedUrl.href) {
    throw new Error('real DOM source/currentSrc does not equal the production resolver URL')
  }
  const image = measurement.image
  if (image.complete !== true || image.loaded !== true || Number(image.naturalWidth) <= 0 || Number(image.naturalHeight) <= 0) throw new Error('the live production icon image is not loaded')
  if (image.viewBox !== '0 0 24 24') throw new Error('live SVG viewBox differs from the accepted 24 by 24 contract')
  const size = expectedResolvedSize
  if (!rectIsValid(image.rect) || !rectIsValid(measurement.host.rect) ||
      !closeToLogicalSize(image.rect.width, size) || !closeToLogicalSize(image.rect.height, size) ||
      !closeToLogicalSize(measurement.host.rect.width, size) || !closeToLogicalSize(measurement.host.rect.height, size)) {
    throw new Error('live image/host geometry differs from its logical size or resembles intrinsic 300 by 300 expansion')
  }
  if (!rectContains(measurement.host.rect, image.rect) || !rectContains(measurement.container.rect, measurement.host.rect)) throw new Error('live icon image/host is clipped or escapes its production container')
  const imageStyle = image.computed || {}
  const hostStyle = measurement.host.computed || {}
  if (!closeToLogicalSize(imageStyle.width, size) || !closeToLogicalSize(imageStyle.height, size) ||
      !closeToLogicalSize(hostStyle.width, size) || !closeToLogicalSize(hostStyle.height, size)) throw new Error('computed width/height do not match the actual logical icon size')
  if (String(imageStyle.objectFit) !== 'contain') throw new Error('live theme SVG object-fit is not contain')
  const opacity = Number(imageStyle.opacity)
  if (!Number.isFinite(opacity) || opacity < 0.9 || opacity > 1.01) throw new Error('live icon opacity is unexpectedly reduced')
  if (String(imageStyle.filter) !== 'none' || String(hostStyle.filter) !== 'none') throw new Error('live icon or host has an unexpected filter')
  if (String(imageStyle.boxShadow) !== 'none' || String(hostStyle.boxShadow) !== 'none') throw new Error('live image or icon host has an unexpected shadow')
  if (measurement.inViewport !== true) throw new Error('icon is outside the visible application viewport')
  if (measurement.accessibility?.alt !== '' || measurement.accessibility?.ariaHidden !== 'true' || measurement.accessibility?.role !== null) {
    throw new Error('production category icon no longer has its expected decorative accessibility attributes')
  }
  if (typeof measurement.consumer?.ariaLabel !== 'string' || !measurement.consumer.ariaLabel.trim()) throw new Error('real category navigation button has no accessible name')
  if (cell.theme === 'd' && requestedSize === STANDARD_LOGICAL_SIZE && size === STANDARD_RESOLVED_LOGICAL_SIZE && resolver.variant !== 'compact') throw new Error('D theme request18px to resolved20px icon must use production compact variant')
  if (cell.theme === 'd' && requestedSize >= 24 && resolver.variant !== 'decorated') throw new Error('D theme medium icon must use production decorated variant')
  return true
}

function assertLiveCaptureRecord(record) {
  if (record?.cell?.route === '#/' || record?.cell?.renderKind === 'inline-svg' || (record?.cell?.route === '#/category-center' && CATEGORY_KEYS.includes(record?.cell?.key))) throw new Error(SIDEBAR_SVG_LIVE_BLOCKER + ': legacy capture records cannot certify SidebarThemeIcon inline SVG')
  assertRequiredEvidence(record)
  assertPageTargetProof(record.pageProof)
  if (!Number.isInteger(record.runtime.vitePid) || record.runtime.vitePid <= 0 || !Number.isInteger(record.runtime.electronPid) || record.runtime.electronPid <= 0 || record.runtime.cdpPort !== CDP_PORT) {
    throw new Error('capture lacks owned live process and CDP provenance')
  }
  const screenshotPath = String(record.screenshot.path)
  const jsonPath = String(record.sameStemJson.path)
  if (path.posix.basename(screenshotPath).replace(/\.png$/iu, '') !== path.posix.basename(jsonPath).replace(/\.json$/iu, '') ||
      !/\.png$/iu.test(screenshotPath) || !/\.json$/iu.test(jsonPath)) throw new Error('each live icon screenshot must have a same-stem JSON record')
  if (record.screenshot.captureMethod !== 'CDP Page.captureScreenshot fromSurface=true') throw new Error('screenshot is not proven as a live Electron viewport capture')
  return true
}

function validateEvidencePairNames(screenshotPath, jsonPath) {
  const png = path.basename(String(screenshotPath))
  const json = path.basename(String(jsonPath))
  if (!/\.png$/iu.test(png) || !/\.json$/iu.test(json) || png.replace(/\.png$/iu, '') !== json.replace(/\.json$/iu, '')) {
    throw new Error('PNG and JSON evidence names must share one exact stem')
  }
  return true
}

function classifyLiveCoverage(categoryCaptures, mediumCaptures) {
  const byTheme = Object.fromEntries(THEMES.map((theme) => [theme, (mediumCaptures || []).some((cell) => cell.theme === theme)]))
  const categoryRequestComplete = Array.isArray(categoryCaptures) && categoryCaptures.length === 30
    && new Set(categoryCaptures.map((cell) => cell.id)).size === 30
    && categoryCaptures.every((cell) => cell.logicalSize === STANDARD_LOGICAL_SIZE && cell.requestedLogicalSize === STANDARD_LOGICAL_SIZE)
  const categoryResolvedComplete = categoryRequestComplete
    && categoryCaptures.every((cell) => cell.resolvedLogicalSize === STANDARD_RESOLVED_LOGICAL_SIZE)
  const categoryComplete = categoryRequestComplete && categoryResolvedComplete
  const mediumComplete = THEMES.every((theme) => byTheme[theme])
  return {
    homeRequest18pxComplete: categoryRequestComplete,
    homeResolved18pxComplete: categoryResolvedComplete,
    mediumByTheme: byTheme,
    mediumComplete,
    machineEvidenceStatus: categoryComplete && mediumComplete ? 'NOT_PASS_UNSUPPORTED_SIDEBAR_SVG_EVIDENCE' : 'NOT_PASS_INCOMPLETE_MEDIUM_CONSUMER_COVERAGE',
    liveBlocker: SIDEBAR_SVG_LIVE_BLOCKER,
    humanVisualVerdict: 'NOT_AUTOMATED',
  }
}

function runVisualSequence(targets, runTarget, onFirstFailure = async () => {}) {
  const completed = []
  return (async () => {
    for (const target of targets) {
      try {
        const result = await runTarget(target)
        completed.push({ id: target.id, kind: target.kind, result })
      } catch (error) {
        const failure = { id: target.id, kind: target.kind, message: error && error.message ? error.message : String(error) }
        try { await onFirstFailure(target, error) } catch (recordError) { failure.recordError = recordError.message || String(recordError) }
        return { status: 'failed-first-target', completed, failure }
      }
    }
    return { status: 'complete', completed }
  })()
}

async function runWithFailureBoundary(operations) {
  const state = { failed: null, failureEvidenceAttempted: false, finalized: false, cleaned: false, failureEvidence: null, finalizationError: null, cleanupError: null }
  let value
  try {
    value = await operations.runActions()
  } catch (error) {
    state.failed = error
    if (typeof operations.stopTargetActions === 'function') {
      try { await operations.stopTargetActions(error) } catch (_) {}
    }
    if (!state.failureEvidenceAttempted) {
      state.failureEvidenceAttempted = true
      try { state.failureEvidence = await operations.captureFailureEvidence(error) } catch (captureError) { state.failureEvidence = { error: captureError.message || String(captureError) } }
    }
  } finally {
    if (!state.finalized) {
      state.finalized = true
      try { await operations.finalize({ error: state.failed, value, failureEvidence: state.failureEvidence }) } catch (error) { state.finalizationError = error.message || String(error) }
    }
    if (!state.cleaned) {
      state.cleaned = true
      try {
        const cleanupResult = await operations.cleanup({ error: state.failed, value })
        state.cleanupError = summarizeCleanupResult(cleanupResult)
      } catch (error) { state.cleanupError = error.message || String(error) }
    }
  }
  return {
    status: state.failed || state.finalizationError || state.cleanupError ? 'failed' : 'completed',
    value,
    failure: state.failed ? { message: state.failed.message || String(state.failed) } : null,
    failureEvidence: state.failureEvidence,
    finalizationError: state.finalizationError,
    cleanupError: state.cleanupError,
    finalizationCount: state.finalized ? 1 : 0,
    cleanupCount: state.cleaned ? 1 : 0,
  }
}

function summarizeCleanupResult(cleanup) {
  if (!cleanup || typeof cleanup !== 'object') return null
  const issues = new Set()
  if (cleanup.processError) issues.add('process-error')
  if (cleanup.connectionError) issues.add('cdp-close-error')

  for (const port of TASK_PORTS) {
    const result = cleanup.ports && cleanup.ports[port]
    if (!result || result.status === 'unverified') issues.add('port-unverified')
    else if (result.status === 'still-listening') issues.add('port-still-listening')
    else if (result.status !== 'released') issues.add('port-unverified')
  }

  if (Object.prototype.hasOwnProperty.call(cleanup, 'scratch') && !Array.isArray(cleanup.scratch)) issues.add('scratch-unverified')
  if (Array.isArray(cleanup.scratch)) {
    for (const item of cleanup.scratch) {
      if (!item) { issues.add('scratch-unverified'); continue }
      if (item.status === 'removed-owned-isolated-scratch' || item.status === 'already-absent') continue
      if (item.error || String(item.status || '').startsWith('preserved')) issues.add('scratch-refused')
      else issues.add('scratch-unverified')
    }
  }

  return issues.size ? 'cleanup incomplete: ' + Array.from(issues).join(', ') : null
}

function pathExists(filePath, fsApi = fs) {
  try { fsApi.lstatSync(filePath); return true } catch (error) { if (error && error.code === 'ENOENT') return false; throw error }
}

function writeNewBuffer(filePath, bytes, evidenceRoot) {
  if (!isStrictDescendant(evidenceRoot, filePath) || pathExists(filePath)) throw new Error('evidence destination must be a new file inside the fresh evidence directory')
  assertNoReparsePath(evidenceRoot)
  const fd = fs.openSync(filePath, 'wx')
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  return filePath
}

function writeNewJson(filePath, value, evidenceRoot) {
  const body = Buffer.from(JSON.stringify(value, null, 2) + '\n', 'utf8')
  return writeNewBuffer(filePath, body, evidenceRoot)
}

function pngDimensions(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24 || buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('CDP returned an invalid PNG')
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

function makeCaptureNames(cell) {
  const stem = String(cell.id)
  if (!/^[a-z0-9-]+$/iu.test(stem)) throw new Error('cell id is not a safe evidence filename')
  return { png: stem + '.png', json: stem + '.json' }
}

function httpGet(port, requestPath, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: '127.0.0.1', port, path: requestPath, timeout: timeoutMs }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        if (response.statusCode < 200 || response.statusCode >= 300) return reject(new Error('loopback HTTP returned status ' + response.statusCode))
        resolve(body)
      })
    })
    request.once('timeout', () => request.destroy(new Error('loopback HTTP request timed out')))
    request.once('error', reject)
  })
}

async function waitFor(predicate, options = {}) {
  const timeoutMs = options.timeoutMs || 30000
  const intervalMs = options.intervalMs || 250
  const started = Date.now()
  let lastError = null
  while (Date.now() - started < timeoutMs) {
    try {
      const result = await predicate()
      if (result) return result
    } catch (error) { lastError = error }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  throw new Error((options.message || 'runtime wait timed out') + (lastError ? ': ' + lastError.message : ''))
}

async function waitForJsonEndpoint(port, endpoint, options = {}) {
  return waitFor(async () => {
    try { return JSON.parse(await httpGet(port, endpoint, 2000)) } catch (_) { return false }
  }, { timeoutMs: options.timeoutMs || 30000, intervalMs: 200, message: 'loopback endpoint not ready: ' + endpoint })
}

const MAX_RUNTIME_EXCEPTION_MESSAGE_LENGTH = 4096

function formatRuntimeEvaluationException(details) {
  const exception = details && details.exception && typeof details.exception === 'object' ? details.exception : {}
  const description = typeof exception.description === 'string' ? exception.description : ''
  const firstLine = description.split(/\r?\n/u, 1)[0]
  const namePrefix = firstLine.match(/^([A-Za-z_$][A-Za-z0-9_$]*):(?:\s|$)/u)
  const safeName = (value) => /^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(String(value || '')) ? String(value) : 'Error'
  const exceptionName = safeName(namePrefix ? namePrefix[1] : exception.className)
  const exceptionClass = safeName(exception.className || exceptionName)
  const rawMessage = typeof exception.value === 'string'
    ? exception.value
    : namePrefix ? firstLine.slice(namePrefix[0].length) : firstLine
  let message = null
  let messageStatus = 'omitted-over-limit'
  if (rawMessage.length <= MAX_RUNTIME_EXCEPTION_MESSAGE_LENGTH) {
    message = rawMessage
      .replace(/(?:file|https?):\/\/[^\s"'<>]+/giu, '[redacted-url]')
      .replace(/(['"])(?:[A-Za-z]:[\\/]|\\\\)[^'"\r\n]*\1/gu, '$1[redacted-path]$1')
      .replace(/\b[A-Za-z]:[\\/][^\s"'<>]+/gu, '[redacted-path]')
      .replace(/(^|[\s("' ])\/(?:Users|home|private|tmp|var|mnt|workspace|workspaces)\/[^\s"'<>]+/giu, '$1[redacted-path]')
    messageStatus = message === rawMessage ? 'complete' : 'redacted'
  }
  const frames = details && details.stackTrace && Array.isArray(details.stackTrace.callFrames) ? details.stackTrace.callFrames : []
  const frame = frames[0]
  let callFrame = null
  if (frame && typeof frame === 'object') {
    const rawFunctionName = typeof frame.functionName === 'string' ? frame.functionName : ''
    const functionName = rawFunctionName.length <= 160 && !(/[\\/]|:\/\//u.test(rawFunctionName)) ? rawFunctionName : '[redacted]'
    callFrame = {
      functionName,
      lineNumber: Number.isInteger(frame.lineNumber) && frame.lineNumber >= 0 ? frame.lineNumber + 1 : null,
      columnNumber: Number.isInteger(frame.columnNumber) && frame.columnNumber >= 0 ? frame.columnNumber + 1 : null,
    }
  }
  return { exceptionClass, exceptionName, message, messageStatus, callFrame }
}

class CdpClient {
  constructor(socket) {
    this.socket = socket
    this.nextId = 0
    this.pending = new Map()
    this.socket.on('message', (raw) => {
      let message
      try { message = JSON.parse(raw.toString()) } catch (_) { return }
      const pending = message && this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      clearTimeout(pending.timer)
      if (message.error) pending.reject(new Error(message.error.message || 'CDP command failed'))
      else pending.resolve(message.result || {})
    })
    this.socket.on('error', (error) => {
      for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error) }
      this.pending.clear()
    })
  }

  static async connect(loopbackUrl, timeoutMs = 10000) {
    const address = new URL(loopbackUrl)
    if (address.protocol !== 'ws:' || !['127.0.0.1', 'localhost'].includes(address.hostname.toLowerCase()) || Number(address.port) !== CDP_PORT) throw new Error('CDP websocket is outside the fixed loopback endpoint')
    const WebSocket = require('ws')
    const socket = new WebSocket(loopbackUrl, { handshakeTimeout: Math.max(1, timeoutMs) })
    try {
      await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
    } catch (error) {
      try { socket.terminate() } catch (_) {}
      throw error
    }
    return new CdpClient(socket)
  }

  send(method, params = {}, timeoutMs = 20000) {
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('CDP command timed out: ' + method)) }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.socket.send(JSON.stringify({ id, method, params }), (error) => {
        if (error && this.pending.has(id)) { clearTimeout(timer); this.pending.delete(id); reject(error) }
      })
    })
  }

  async evaluate(expression, timeoutMs = 20000) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: false }, timeoutMs)
    if (result.exceptionDetails) {
      const diagnostic = formatRuntimeEvaluationException(result.exceptionDetails)
      const error = new Error('page evaluation failed: ' + stableJson(diagnostic))
      error.name = 'RuntimeEvaluationError'
      error.code = 'GRM_CDP_RUNTIME_EVALUATION_EXCEPTION'
      error.diagnostic = diagnostic
      throw error
    }
    return result.result ? result.result.value : undefined
  }

  close() { if (this.socket && this.socket.readyState < 2) this.socket.close() }
}

function evaluateFunction(fn, ...args) {
  return '(' + fn.toString() + ')(' + args.map((item) => JSON.stringify(item)).join(',') + ')'
}

function browserPageProof(environment, expectedOrigin) {
  const notReady = (reason) => ({ ready: false, reason })
  if (!environment || typeof environment !== 'object') return notReady('page-context-unavailable')
  let documentElement
  try {
    if (!environment.document) return notReady('document-element-unavailable')
    documentElement = environment.document.documentElement
  } catch (_) { return notReady('document-element-unavailable') }
  if (!documentElement) return notReady('document-element-unavailable')
  let moduleEntry
  try {
    const module = environment.document.querySelector('script[type="module"][src]')
    moduleEntry = module ? module.getAttribute('src') : null
  } catch (_) { return notReady('module-entry-unavailable') }
  if (typeof moduleEntry !== 'string' || !moduleEntry.trim()) return notReady('module-entry-unavailable')
  let href
  let origin
  let protocol
  let pathname
  let hash
  let electronApiValue
  let userAgent
  let innerWidth
  let innerHeight
  let devicePixelRatio
  try {
    href = environment.location && environment.location.href
    origin = environment.location && environment.location.origin
    protocol = environment.location && environment.location.protocol
    pathname = environment.location && environment.location.pathname
    hash = environment.location && environment.location.hash
    electronApiValue = environment.window && environment.window.electronAPI
    userAgent = environment.navigator && environment.navigator.userAgent
    innerWidth = environment.innerWidth
    innerHeight = environment.innerHeight
    devicePixelRatio = environment.devicePixelRatio
  } catch (_) { return notReady('page-proof-fields-unavailable') }
  if (electronApiValue === undefined || electronApiValue === null) return notReady('electron-api-unavailable')
  if (typeof href !== 'string' || !href || typeof origin !== 'string' || typeof protocol !== 'string' ||
      typeof pathname !== 'string' || typeof hash !== 'string' || typeof userAgent !== 'string' || !userAgent) {
    return notReady('page-proof-fields-unavailable')
  }
  let theme
  try {
    theme = {
      dataTheme: documentElement.getAttribute('data-theme'),
      dataThemePack: documentElement.getAttribute('data-theme-pack'),
    }
  } catch (_) { return notReady('theme-fields-unavailable') }
  if (typeof theme.dataTheme !== 'string' || !theme.dataTheme.trim() ||
      typeof theme.dataThemePack !== 'string' || !theme.dataThemePack.trim()) {
    return notReady('theme-fields-unavailable')
  }
  if (![innerWidth, innerHeight, devicePixelRatio].every(Number.isFinite) || devicePixelRatio <= 0) {
    return notReady('viewport-unavailable')
  }
  let pageUrl
  let moduleUrl
  try {
    pageUrl = new URL(href)
    moduleUrl = new URL(moduleEntry, pageUrl.href)
  } catch (_) { return notReady('renderer-identity-unavailable') }
  const distRenderer = protocol === 'file:' || pageUrl.pathname.includes('/dist/')
  if (!expectedOrigin || pageUrl.origin !== expectedOrigin || origin !== pageUrl.origin ||
      protocol !== 'http:' || pageUrl.protocol !== protocol || pageUrl.pathname !== pathname || pageUrl.hash !== hash ||
      distRenderer || moduleUrl.origin !== expectedOrigin || moduleUrl.pathname !== '/src/main.ts' ||
      !Boolean(electronApiValue) || !userAgent.includes('Electron')) {
    return notReady('renderer-identity-unavailable')
  }
  return {
    ready: true,
    reason: null,
    href,
    origin,
    protocol,
    hash,
    moduleEntry,
    electronApi: Boolean(electronApiValue),
    distRenderer,
    userAgent,
    viewport: { innerWidth, innerHeight, devicePixelRatio },
    theme,
  }
}

function browserPageProofObservation(environment, expectedOrigin, browserProof) {
  const proof = browserProof(environment, expectedOrigin)
  const observation = {
    readyState: null,
    documentElementPresent: false,
    electronApi: false,
    mainModuleLoaded: false,
    actualOrigin: null,
    actualPathname: null,
    originMatches: false,
    protocolMatches: false,
    pathnameMatches: false,
  }
  if (!environment || typeof environment !== 'object') return { proof, observation }

  let documentRef
  try {
    documentRef = environment.document
    const readyState = documentRef && documentRef.readyState
    observation.readyState = ['loading', 'interactive', 'complete'].includes(readyState) ? readyState : null
    observation.documentElementPresent = Boolean(documentRef && documentRef.documentElement)
  } catch (_) {}

  let href
  let origin
  let protocol
  let pathname
  let hash
  try {
    const location = environment.location
    href = location && location.href
    origin = location && location.origin
    protocol = location && location.protocol
    pathname = location && location.pathname
    hash = location && location.hash
    if (typeof href === 'string') {
      const parsed = new URL(href)
      observation.actualOrigin = parsed.origin
      observation.actualPathname = parsed.pathname
      observation.originMatches = parsed.origin === expectedOrigin && origin === parsed.origin
      observation.protocolMatches = parsed.protocol === 'http:' && protocol === parsed.protocol
      observation.pathnameMatches = parsed.pathname === pathname && parsed.hash === hash
    }
  } catch (_) {}

  try {
    const windowRef = environment.window
    observation.electronApi = Boolean(windowRef && windowRef.electronAPI)
  } catch (_) {}

  try {
    const module = documentRef && documentRef.querySelector('script[type="module"][src]')
    const moduleEntry = module && module.getAttribute('src')
    if (typeof moduleEntry === 'string' && typeof href === 'string') {
      const moduleUrl = new URL(moduleEntry, href)
      observation.mainModuleLoaded = moduleUrl.origin === expectedOrigin && moduleUrl.pathname === '/src/main.ts'
    }
  } catch (_) {}

  return { proof, observation }
}

function browserPageProofObservationExpression(expectedOrigin = APP_ORIGIN) {
  return '(' + browserPageProofObservation.toString() + ')(globalThis,' + JSON.stringify(expectedOrigin) + ',(' + browserPageProof.toString() + '))'
}

function safeDiagnosticName(value) {
  const name = String(value || 'Error')
  return /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/u.test(name) ? name : 'Error'
}

function sanitizeDiagnosticMessage(value) {
  if (typeof value !== 'string') return null
  const firstLine = value.split(/\r?\n/u, 1)[0]
  if (firstLine.length > 1024) return null
  const safe = firstLine
    .replace(/(?:file|https?):\/\/[^\s"'<>]+/giu, '[redacted-url]')
    .replace(/[?&][^\s&"'<>]*/gu, '[redacted-query]')
    .replace(/(['"])(?:[A-Za-z]:[\\/]|\\\\)[^'"\r\n]*\1/gu, '$1[redacted-path]$1')
    .replace(/\b[A-Za-z]:[\\/][^\s"'<>]+/gu, '[redacted-path]')
    .replace(/(^|[\s("' ])\/(?:Users|home|private|tmp|var|mnt|workspace|workspaces)\/[^\s"'<>]+/giu, '$1[redacted-path]')
  return safe.length <= 512 ? safe : null
}

function safePageAddress(value) {
  try {
    const parsed = new URL(String(value))
    return { origin: parsed.origin, pathname: parsed.pathname }
  } catch (_) { return { origin: null, pathname: null } }
}

function safeDiagnosticOrigin(value) {
  if (value === 'null') return 'null'
  return value ? safePageAddress(value).origin : null
}

function safeDiagnosticPathname(value) {
  if (typeof value !== 'string' || !value) return null
  if (!value.startsWith('/') && /^[A-Za-z0-9._~-]{1,128}$/u.test(value)) return value
  try {
    const normalized = value.startsWith('/') ? value : '/' + value
    return new URL(normalized, 'http://diagnostic.invalid').pathname
  } catch (_) { return null }
}

function targetTypeSummary(targets) {
  const allowed = new Set(['page', 'browser', 'background_page', 'service_worker', 'shared_worker', 'worker', 'other'])
  const types = new Set()
  for (const target of Array.isArray(targets) ? targets : []) {
    const raw = target && typeof target.type === 'string' ? target.type.toLowerCase() : 'other'
    types.add(allowed.has(raw) ? raw : 'other')
  }
  return Array.from(types).sort().slice(0, 8)
}

function classifyBrowserPageProof(result) {
  const proof = result && result.proof && typeof result.proof === 'object' ? result.proof : {}
  const observation = result && result.observation && typeof result.observation === 'object' ? result.observation : {}
  if (!observation.documentElementPresent || proof.reason === 'document-element-unavailable' || proof.reason === 'page-context-unavailable') {
    return { category: 'document-not-ready', message: 'renderer document is not ready' }
  }
  if (proof.reason === 'renderer-identity-unavailable' &&
      (!observation.originMatches || !observation.protocolMatches || !observation.pathnameMatches)) {
    return { category: 'renderer-identity-mismatch', message: 'renderer href, origin, pathname, or protocol did not match the expected current-source page' }
  }
  if (!observation.electronApi || proof.reason === 'electron-api-unavailable') {
    return { category: 'electron-api-missing', message: 'window.electronAPI is unavailable' }
  }
  if (!observation.mainModuleLoaded || proof.reason === 'module-entry-unavailable') {
    return { category: 'main-module-not-loaded', message: 'current-source src/main.ts is not loaded' }
  }
  if (proof.reason === 'renderer-identity-unavailable') {
    return { category: 'strict-proof-mismatch', message: 'renderer failed another strict identity field' }
  }
  if (proof.reason === 'theme-fields-unavailable') return { category: 'strict-proof-mismatch', message: 'renderer theme proof fields are unavailable' }
  if (proof.reason === 'viewport-unavailable') return { category: 'strict-proof-mismatch', message: 'renderer viewport proof fields are unavailable' }
  if (proof.reason || proof.ready !== true) return { category: 'strict-proof-mismatch', message: 'renderer did not satisfy the strict page proof' }
  return { category: 'strict-proof-mismatch', message: 'renderer did not satisfy the strict page proof' }
}

const RENDERER_PROOF_ERROR_MESSAGES = Object.freeze({
  'no-page-target-candidate': 'CDP exposed no page target',
  'strict-proof-mismatch': 'renderer did not satisfy the strict page proof',
  'renderer-identity-mismatch': 'renderer identity did not match the fixed current-source page',
  'cdp-target-discovery-error': 'CDP target discovery failed',
  'cdp-connection-error': 'CDP connection failed',
  'cdp-evaluation-error': 'renderer proof evaluation failed',
  'cdp-enable-error': 'CDP runtime and page enable failed',
  'cdp-close-error': 'temporary CDP connection cleanup failed',
  'document-not-ready': 'renderer document is not ready',
  'electron-api-missing': 'window.electronAPI is unavailable',
  'main-module-not-loaded': 'current-source src/main.ts is not loaded',
})

const RENDERER_CANDIDATE_STAGES = new Set([
  'page-target-selection', 'cdp-connection', 'cdp-enable', 'renderer-proof', 'strict-proof', 'connection-cleanup', 'verified',
])

function rendererProofDiagnosticMessage(category) {
  return RENDERER_PROOF_ERROR_MESSAGES[category] || 'renderer proof did not pass'
}

function makeRendererCandidateObservation(target, input = {}) {
  let address = null
  try { address = new URL(String(target && target.url || '')) } catch (_) {}
  const protocol = address && ['http:', 'https:', 'file:', 'ws:', 'wss:', 'about:'].includes(address.protocol)
    ? address.protocol
    : address ? 'other:' : null
  const category = Object.prototype.hasOwnProperty.call(RENDERER_PROOF_ERROR_MESSAGES, input.errorCategory)
    ? input.errorCategory
    : null
  return {
    type: target && target.type === 'page' ? 'page' : 'other',
    protocol,
    origin: address ? (address.origin === APP_ORIGIN ? APP_ORIGIN : address.origin === 'null' ? 'null' : '[redacted-origin]') : null,
    pathname: address ? (address.origin === APP_ORIGIN && address.pathname === '/' ? '/' : '[redacted-path]') : null,
    stage: RENDERER_CANDIDATE_STAGES.has(input.stage) ? input.stage : 'page-target-selection',
    proofPassed: input.proofPassed === true,
    errorCategory: category,
    errorName: category ? safeDiagnosticName(input.errorName || 'RendererProofError') : null,
    errorMessage: category ? rendererProofDiagnosticMessage(category) : null,
  }
}

function makeRendererProofObservation(input) {
  const targets = Array.isArray(input.targets) ? input.targets : null
  const pages = targets ? targets.filter((target) => target && target.type === 'page') : null
  const browserObservation = input.browserObservation && typeof input.browserObservation === 'object' ? input.browserObservation : {}
  const targetAddress = input.pageTargetUrl ? safePageAddress(input.pageTargetUrl) : { origin: null, pathname: null }
  const proofAddress = browserObservation.actualOrigin || browserObservation.actualPathname
    ? { origin: browserObservation.actualOrigin || null, pathname: browserObservation.actualPathname || null }
    : targetAddress
  const error = input.error && typeof input.error === 'object' ? input.error : null
  const errorName = input.errorName || (error && error.diagnostic && error.diagnostic.exceptionName) || (error && error.name) || 'RendererProofError'
  const category = Object.prototype.hasOwnProperty.call(RENDERER_PROOF_ERROR_MESSAGES, input.errorCategory) ? input.errorCategory : null
  const actualOrigin = safeDiagnosticOrigin(proofAddress.origin)
  const actualPathname = safeDiagnosticPathname(proofAddress.pathname)
  return {
    phase: input.phase || 'renderer-proof',
    errorCategory: category,
    errorName: category ? safeDiagnosticName(errorName) : null,
    errorMessage: category ? rendererProofDiagnosticMessage(category) : null,
    candidateCount: targets ? targets.length : null,
    candidateTypes: targetTypeSummary(targets || []),
    pageCandidateCount: pages ? pages.length : null,
    strictProofPassCount: Number.isInteger(input.strictProofPassCount) ? Math.max(0, input.strictProofPassCount) : 0,
    candidates: Array.isArray(input.candidates)
      ? input.candidates.slice(0, 8).map((candidate) => makeRendererCandidateObservation(candidate.target, candidate))
      : [],
    expectedOrigin: APP_ORIGIN,
    expectedPathname: new URL(APP_URL).pathname,
    actualOrigin: actualOrigin === APP_ORIGIN || actualOrigin === 'null' ? actualOrigin : actualOrigin ? '[redacted-origin]' : null,
    actualPathname: actualPathname === '/' ? '/' : actualPathname ? '[redacted-path]' : null,
    readyState: ['loading', 'interactive', 'complete'].includes(browserObservation.readyState) ? browserObservation.readyState : null,
    documentElementPresent: typeof browserObservation.documentElementPresent === 'boolean' ? browserObservation.documentElementPresent : null,
    electronApi: typeof browserObservation.electronApi === 'boolean' ? browserObservation.electronApi : false,
    mainModuleLoaded: typeof browserObservation.mainModuleLoaded === 'boolean' ? browserObservation.mainModuleLoaded : false,
    observedAt: input.observedAt,
    attemptCount: input.attemptCount,
  }
}

function browserNavigationTargetInfo(iconKey, selector, requestedLogicalSize) {
  return (async function () {
    const { resolveRuntimeThemeIcon } = await import('/src/utils/themeRuntime.ts')
    const theme = document.documentElement.getAttribute('data-theme-pack')
    if (!['a', 'b', 'd'].includes(theme)) throw new Error('current root has no supported theme pack')
    const resolved = resolveRuntimeThemeIcon(theme, iconKey, requestedLogicalSize)
    const normalize = (value) => { try { return new URL(value, location.href).href } catch (_) { return '' } }
    const buttons = Array.from(document.querySelectorAll(selector)).filter((button) => {
      return Array.from(button.querySelectorAll('img.adaptive-theme-icon__asset')).some((img) => normalize(img.currentSrc || img.getAttribute('src')) === resolved.url)
    })
    if (buttons.length !== 1) throw new Error('production navigation button for resolver icon ' + iconKey + ' must be unique')
    const rect = buttons[0].getBoundingClientRect()
    return {
      iconKey, theme, requestedLogicalSize, resolvedLogicalSize: resolved.logicalSize, resolved,
      selector,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      visible: rect.width > 0 && rect.height > 0,
      ariaLabel: buttons[0].getAttribute('aria-label') || '',
      routeHash: location.hash,
    }
  })()
}

function browserThemeSelectorInfo() {
  const candidates = Array.from(document.querySelectorAll('.setting-item select.setting-select')).filter((select) => {
    const values = Array.from(select.options).map((option) => option.value)
    return ['a', 'b', 'd'].every((theme) => values.includes(theme))
  })
  if (candidates.length !== 1) throw new Error('production Settings must expose exactly one select containing A/B/D theme values')
  const select = candidates[0]
  select.scrollIntoView({ block: 'center', inline: 'nearest' })
  const rect = select.getBoundingClientRect()
  return {
    selector: '.setting-item select.setting-select',
    values: Array.from(select.options).map((option) => option.value),
    selectedValue: select.value,
    selectedIndexes: Object.fromEntries(['a', 'b', 'd'].map((theme) => [theme, Array.from(select.options).findIndex((option) => option.value === theme)])),
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
  }
}

function browserThemeProof(theme) {
  const candidates = Array.from(document.querySelectorAll('.setting-item select.setting-select')).filter((select) => {
    const values = Array.from(select.options).map((option) => option.value)
    return ['a', 'b', 'd'].every((value) => values.includes(value))
  })
  return {
    routeHash: location.hash,
    selectedValue: candidates.length === 1 ? candidates[0].value : null,
    dataTheme: document.documentElement.getAttribute('data-theme'),
    dataThemePack: document.documentElement.getAttribute('data-theme-pack'),
    expected: theme,
  }
}

function browserCategoryMenuInfo() {
  const nav = document.querySelector('nav#app-primary-navigation')
  const rows = nav ? Array.from(nav.querySelectorAll('.grm-desktop-navigation__submenu-item button.grm-desktop-navigation__item--child')) : []
  const arrow = nav && nav.querySelector('.grm-desktop-navigation__arrow')
  let arrowRect = null
  if (arrow) {
    const rect = arrow.getBoundingClientRect()
    arrowRect = { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  }
  return { categoryButtonCount: rows.length, arrowRect, routeHash: location.hash }
}

function browserMeasureCategoryIcon(theme, iconKey, requestedSize, selector, consumerName) {
  return (async function () {
    const { resolveRuntimeThemeIcon } = await import('/src/utils/themeRuntime.ts')
    const resolver = resolveRuntimeThemeIcon(theme, iconKey, requestedSize)
    const normalize = (value) => { try { return new URL(value, location.href).href } catch (_) { return '' } }
    const matches = Array.from(document.querySelectorAll(selector)).filter((img) => normalize(img.currentSrc || img.getAttribute('src')) === resolver.url)
    if (matches.length !== 1) throw new Error('real consumer must contain exactly one image matching the production resolver for ' + iconKey)
    const img = matches[0]
    const host = img.closest('.adaptive-theme-icon')
    const item = img.closest('button')
    const container = img.closest('.grm-desktop-navigation__icon') || (host && host.parentElement)
    if (!host || !item || !container) throw new Error('real production icon host, consumer button, or visual container is missing')
    img.scrollIntoView({ block: 'center', inline: 'nearest' })
    await new Promise((resolve) => requestAnimationFrame(() => resolve()))
    const rect = (element) => {
      const value = element.getBoundingClientRect()
      return { x: value.x, y: value.y, width: value.width, height: value.height, top: value.top, right: value.right, bottom: value.bottom, left: value.left }
    }
    const style = (element) => {
      const value = getComputedStyle(element)
      return { width: value.width, height: value.height, objectFit: value.objectFit, opacity: value.opacity, filter: value.filter, boxShadow: value.boxShadow }
    }
    let viewBox = null
    const sourceUrl = normalize(img.currentSrc || img.getAttribute('src'))
    if (sourceUrl && new URL(sourceUrl).origin === location.origin) {
      const response = await fetch(sourceUrl, { cache: 'force-cache' })
      if (response.ok) {
        const text = await response.text()
        const documentNode = new DOMParser().parseFromString(text, 'image/svg+xml')
        if (!documentNode.querySelector('parsererror')) viewBox = documentNode.documentElement.getAttribute('viewBox')
      }
    }
    const imageRect = rect(img)
    const hostRect = rect(host)
    const viewport = { innerWidth, innerHeight, devicePixelRatio }
    return {
      routeHash: location.hash,
      href: location.href,
      requestedLogicalSize: requestedSize,
      resolvedLogicalSize: resolver.logicalSize,
      theme: {
        themeId: theme,
        dataTheme: document.documentElement.getAttribute('data-theme'),
        dataThemePack: document.documentElement.getAttribute('data-theme-pack'),
      },
      resolver,
      consumer: {
        name: consumerName,
        selector,
        ariaLabel: item.getAttribute('aria-label') || '',
        title: item.getAttribute('title') || '',
        rect: rect(item),
        boxShadow: getComputedStyle(item).boxShadow,
      },
      image: {
        srcAttribute: img.getAttribute('src') || '',
        currentSrc: img.currentSrc || '',
        complete: img.complete,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        rect: imageRect,
        computed: style(img),
        viewBox,
        loaded: img.complete && img.naturalWidth > 0 && img.naturalHeight > 0,
      },
      host: {
        dataThemePack: host.getAttribute('data-theme-pack'),
        dataLogicalSize: host.getAttribute('data-logical-size'),
        dataIconVariant: host.getAttribute('data-icon-variant'),
        rect: hostRect,
        computed: style(host),
      },
      container: { rect: rect(container), computed: style(container) },
      accessibility: {
        alt: img.getAttribute('alt'),
        ariaHidden: img.getAttribute('aria-hidden'),
        role: img.getAttribute('role'),
        ariaLabel: item.getAttribute('aria-label') || '',
        decorative: img.getAttribute('alt') === '' && img.getAttribute('aria-hidden') === 'true',
      },
      viewport,
      inViewport: hostRect.right > 0 && hostRect.bottom > 0 && hostRect.left < innerWidth && hostRect.top < innerHeight,
    }
  })()
}

function browserProbeMediumConsumers(theme, keys, logicalSizes, rootSelector, imageSelector) {
  return (async function () {
    const { resolveRuntimeThemeIcon } = await import('/src/utils/themeRuntime.ts')
    if (location.hash !== '#/category-center') throw new Error('medium probe did not reach the production Category Center route')
    const root = document.querySelector(rootSelector)
    if (!root) throw new Error('production Category Center consumer root is missing')
    const images = Array.from(root.querySelectorAll(imageSelector))
    const normalize = (value) => { try { return new URL(value, location.href).href } catch (_) { return '' } }
    const candidates = []
    for (const key of keys) {
      for (const size of logicalSizes) {
        const resolved = resolveRuntimeThemeIcon(theme, key, size)
        const matches = images.filter((img) => normalize(img.currentSrc || img.getAttribute('src')) === resolved.url)
        if (matches.length > 1) throw new Error('medium themed category consumer is not unique for ' + key + ' at ' + size + 'px')
        if (matches.length === 1) {
          const host = matches[0].closest('.adaptive-theme-icon')
          const hostLogicalSize = host && host.getAttribute('data-logical-size')
          if (host && Number(hostLogicalSize) === resolved.logicalSize) {
            candidates.push({ key, logicalSize: resolved.logicalSize, requestedLogicalSize: size, resolvedLogicalSize: resolved.logicalSize, selector: rootSelector + ' ' + imageSelector, resolver: resolved, hostLogicalSize, hostVariant: host.getAttribute('data-icon-variant') })
          }
        }
      }
    }
    return {
      routeHash: location.hash,
      theme,
      dataTheme: document.documentElement.getAttribute('data-theme'),
      dataThemePack: document.documentElement.getAttribute('data-theme-pack'),
      rootSelector,
      imageSelector,
      actualAdaptiveImageCount: images.length,
      candidateLogicalSizes: logicalSizes,
      candidates,
      status: candidates.length ? 'REAL_MEDIUM_CONSUMER_FOUND' : 'NO_REAL_MEDIUM_CATEGORY_CONSUMER',
    }
  })()
}

function browserSanitizedDomSnapshot() {
  const summarize = (selector) => Array.from(document.querySelectorAll(selector)).slice(0, 20).map((element) => {
    const host = element.closest('.adaptive-theme-icon') || element
    const src = element.currentSrc || element.getAttribute('src') || ''
    let localPath = ''
    try {
      const url = new URL(src, location.href)
      localPath = url.origin === location.origin ? url.pathname : '[external-redacted]'
    } catch (_) { localPath = '[invalid-redacted]' }
    return {
      tag: element.tagName.toLowerCase(),
      className: String(element.className || '').slice(0, 120),
      localPath,
      themePack: host.getAttribute('data-theme-pack'),
      logicalSize: host.getAttribute('data-logical-size'),
      variant: host.getAttribute('data-icon-variant'),
      alt: element.getAttribute('alt'),
      ariaHidden: element.getAttribute('aria-hidden'),
      parentHasAccessibleName: Boolean(element.closest('button') && element.closest('button').getAttribute('aria-label')),
    }
  })
  return {
    routeHash: location.hash,
    origin: location.origin,
    theme: {
      dataTheme: document.documentElement.getAttribute('data-theme'),
      dataThemePack: document.documentElement.getAttribute('data-theme-pack'),
    },
    navigationCategoryImages: summarize(HOME_CATEGORY_SELECTOR),
    categoryCenterImages: summarize(CATEGORY_CENTER_SELECTOR),
    settingsThemeSelectCount: Array.from(document.querySelectorAll('.setting-item select.setting-select')).filter((select) => ['a', 'b', 'd'].every((value) => Array.from(select.options).some((option) => option.value === value))).length,
    textContent: 'omitted',
    inputValues: 'omitted',
  }
}

async function dispatchMouseClick(state, rect) {
  if (!rect || rect.width < 1 || rect.height < 1) throw new Error('production control has no usable visible hit target')
  const x = rect.x + rect.width / 2
  const y = rect.y + rect.height / 2
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
}

async function dispatchKey(state, key) {
  const keys = {
    Home: { keyCode: 36 }, ArrowDown: { keyCode: 40 }, Enter: { keyCode: 13 },
  }
  const metadata = keys[key]
  if (!metadata) throw new Error('unsupported production UI key: ' + key)
  const params = { key, code: key, windowsVirtualKeyCode: metadata.keyCode, nativeVirtualKeyCode: metadata.keyCode }
  await state.cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown' }, params))
  await state.cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, params))
}

async function navigateByProductionIcon(state, iconKey, selector, expectedHash, requestedLogicalSize) {
  const info = await state.cdp.evaluate(evaluateFunction(browserNavigationTargetInfo, iconKey, selector, requestedLogicalSize))
  if (!info || !info.visible || info.rect.width < 1 || info.rect.height < 1) throw new Error('real production navigation target is not visible: ' + iconKey)
  await dispatchMouseClick(state, info.rect)
  await waitFor(async () => {
    const hash = await state.cdp.evaluate('location.hash')
    return hash === expectedHash ? true : false
  }, { timeoutMs: 12000, intervalMs: 200, message: 'production navigation did not reach ' + expectedHash })
  return info
}

async function openProductionSettings(state) {
  const hash = await state.cdp.evaluate('location.hash')
  if (hash !== '#/settings') await navigateByProductionIcon(state, 'settings', '#app-primary-navigation .grm-desktop-user-summary__item', '#/settings', STANDARD_LOGICAL_SIZE)
  await waitFor(async () => {
    const info = await state.cdp.evaluate(evaluateFunction(browserThemeSelectorInfo))
    return info && info.values.includes('a') && info.values.includes('b') && info.values.includes('d') ? info : false
  }, { timeoutMs: 12000, intervalMs: 200, message: 'production Settings theme selector did not appear' })
}

async function selectThemeThroughProductionSettings(state, theme) {
  if (!THEMES.includes(theme)) throw new Error('theme is outside the A/B/D allowlist')
  await openProductionSettings(state)
  const info = await state.cdp.evaluate(evaluateFunction(browserThemeSelectorInfo))
  const index = info && info.selectedIndexes ? info.selectedIndexes[theme] : -1
  if (!Number.isInteger(index) || index < 0 || !info.values.includes(theme)) throw new Error('production theme select lacks the requested A/B/D option')
  await dispatchMouseClick(state, info.rect)
  await dispatchKey(state, 'Home')
  for (let step = 0; step < index; step += 1) await dispatchKey(state, 'ArrowDown')
  await dispatchKey(state, 'Enter')
  const proof = await waitFor(async () => {
    const value = await state.cdp.evaluate(evaluateFunction(browserThemeProof, theme))
    return value && value.selectedValue === theme && value.dataTheme === theme && value.dataThemePack === theme ? value : false
  }, { timeoutMs: 12000, intervalMs: 200, message: 'production Settings interaction did not apply the selected A/B/D theme' })
  return Object.assign({}, proof, {
    interaction: 'CDP Input.dispatchMouseEvent and Input.dispatchKeyEvent on production select.setting-select',
    selector: info.selector,
    optionIndex: index,
  })
}

async function ensureHomeCategoryMenu(state) {
  const info = await state.cdp.evaluate(evaluateFunction(browserCategoryMenuInfo))
  if (info.categoryButtonCount === CATEGORY_KEYS.length) return info
  if (!info.arrowRect || info.arrowRect.width < 1 || info.arrowRect.height < 1) throw new Error('production Home category submenu is not expanded and has no visible toggle')
  await dispatchMouseClick(state, info.arrowRect)
  return waitFor(async () => {
    const value = await state.cdp.evaluate(evaluateFunction(browserCategoryMenuInfo))
    return value.categoryButtonCount === CATEGORY_KEYS.length ? value : false
  }, { timeoutMs: 10000, intervalMs: 200, message: 'production Home submenu did not expose all ten category consumers' })
}

function assertPageTargetProof(proof) {
  assertLivePageProof(proof)
  if (!proof.viewport || !Number.isFinite(proof.viewport.innerWidth) || !Number.isFinite(proof.viewport.innerHeight) ||
      !Number.isFinite(proof.viewport.devicePixelRatio) || proof.viewport.devicePixelRatio <= 0) {
    throw new Error('live renderer viewport proof is incomplete')
  }
  return true
}

function processIdentity(row) {
  return {
    pid: Number(row.ProcessId),
    parentPid: Number(row.ParentProcessId),
    executablePath: String(row.ExecutablePath || ''),
    commandLine: String(row.CommandLine || ''),
    creationDate: String(row.CreationDate || ''),
    owned: true,
  }
}

const MAX_OWNED_CONHOST_CREATION_DELTA_MS = 15000

function processCreationTime(value) {
  const raw = String(value || '')
  const dmtf = raw.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\.(\d{6})([+-])(\d{3})$/u)
  if (dmtf) {
    const [, year, month, day, hour, minute, second, microseconds, sign, offsetText] = dmtf
    const milliseconds = Number(microseconds.slice(0, 3))
    const localUtc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second), milliseconds)
    const offsetMinutes = Number(offsetText) * (sign === '+' ? 1 : -1)
    const utc = localUtc - offsetMinutes * 60000
    return Number.isFinite(utc) ? utc : null
  }
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : null
}

function processRowMatchesIdentity(row, identity) {
  if (!row || !identity || (identity.owned !== undefined && identity.owned !== true)) return false
  return Number(row.ProcessId ?? row.pid) === Number(identity.pid ?? identity.ProcessId) &&
    Number(row.ParentProcessId ?? row.parentPid) === Number(identity.parentPid ?? identity.ParentProcessId) &&
    String(row.ExecutablePath ?? row.executablePath ?? '').toLowerCase() === String(identity.executablePath ?? identity.ExecutablePath ?? '').toLowerCase() &&
    String(row.CommandLine ?? row.commandLine ?? '') === String(identity.commandLine ?? identity.CommandLine ?? '') &&
    String(row.CreationDate ?? row.creationDate ?? '') === String(identity.creationDate ?? identity.CreationDate ?? '')
}

function assertOwnedConsoleHostDescendant(candidate, liveProcesses, registeredRoots, options = {}) {
  const rows = Array.isArray(liveProcesses) ? liveProcesses : []
  const pid = Number(candidate && (candidate.ProcessId ?? candidate.pid))
  const matches = rows.filter((row) => Number(row.ProcessId ?? row.pid) === pid)
  if (!Number.isInteger(pid) || matches.length !== 1 || !processRowMatchesIdentity(matches[0], candidate)) {
    throw new Error('owned console host process identity is missing or ambiguous')
  }
  const actual = matches[0]
  const systemRoot = String(options.systemRoot || process.env.SystemRoot || process.env.WINDIR || '')
  if (!systemRoot || !path.win32.isAbsolute(systemRoot)) throw new Error('owned console host system path is unavailable')
  const expectedPath = path.win32.join(systemRoot, 'System32', 'conhost.exe')
  if (pathKey(actual.ExecutablePath || '', path.win32) !== pathKey(expectedPath, path.win32)) throw new Error('console host executable is outside the exact System32 path')

  const roots = Array.isArray(registeredRoots) ? registeredRoots : Object.values(registeredRoots || {})
  const rootsByPid = new Map(roots.filter((root) => root && Number.isInteger(Number(root.pid))).map((root) => [Number(root.pid), root]))
  const byPid = new Map()
  for (const row of rows) {
    const rowPid = Number(row.ProcessId ?? row.pid)
    if (!Number.isInteger(rowPid) || byPid.has(rowPid)) throw new Error('console host parent chain contains ambiguous process identities')
    byPid.set(rowPid, row)
  }

  const chain = []
  const seen = new Set()
  let current = actual
  let rootRow = null
  let rootIdentity = null
  while (current) {
    const currentPid = Number(current.ProcessId ?? current.pid)
    if (seen.has(currentPid)) throw new Error('console host parent chain contains a cycle')
    seen.add(currentPid)
    chain.push(current)
    const expectedRoot = rootsByPid.get(currentPid)
    if (expectedRoot) {
      if (!processRowMatchesIdentity(current, expectedRoot)) throw new Error('console host registered root identity changed')
      rootRow = current
      rootIdentity = expectedRoot
      break
    }
    const parentPid = Number(current.ParentProcessId ?? current.parentPid)
    if (!Number.isInteger(parentPid) || parentPid < 0) throw new Error('console host parent chain is broken before a registered root')
    if (parentPid === 0) break
    const parentRows = rows.filter((row) => Number(row.ProcessId ?? row.pid) === parentPid)
    if (parentRows.length !== 1) throw new Error('console host parent chain is broken before a registered root')
    const childTime = processCreationTime(current.CreationDate ?? current.creationDate)
    const parentTime = processCreationTime(parentRows[0].CreationDate ?? parentRows[0].creationDate)
    if (childTime === null || parentTime === null || childTime < parentTime) {
      throw new Error('console host parent chain has unknown or reversed creation times')
    }
    current = parentRows[0]
  }
  if (!rootRow || !rootIdentity || Number(rootRow.ProcessId ?? rootRow.pid) === pid) {
    throw new Error('console host has no registered runner-root ancestor')
  }

  const rootTime = processCreationTime(rootRow.CreationDate ?? rootRow.creationDate)
  const hostTime = processCreationTime(actual.CreationDate ?? actual.creationDate)
  const creationDelta = rootTime === null || hostTime === null ? null : hostTime - rootTime
  const maxDelta = Number.isFinite(options.maxCreationDeltaMs) ? options.maxCreationDeltaMs : MAX_OWNED_CONHOST_CREATION_DELTA_MS
  if (creationDelta === null || creationDelta < 0 || creationDelta > maxDelta) {
    throw new Error('console host creation time is outside the registered root creation window')
  }
  return { rootPid: Number(rootIdentity.pid), creationDeltaMs: creationDelta }
}

function collectProcessTree(snapshot, rootPids) {
  const rows = Array.isArray(snapshot) ? snapshot : []
  const byParent = new Map()
  for (const row of rows) {
    const parent = Number(row.ParentProcessId)
    if (!byParent.has(parent)) byParent.set(parent, [])
    byParent.get(parent).push(row)
  }
  const selected = new Map()
  const queue = Array.from(rootPids || [], Number)
  while (queue.length) {
    const pid = queue.shift()
    if (selected.has(pid)) continue
    const row = rows.find((item) => Number(item.ProcessId) === pid)
    if (!row) continue
    selected.set(pid, row)
    for (const child of byParent.get(pid) || []) queue.push(Number(child.ProcessId))
  }
  return Array.from(selected.values())
}

function processDepth(row, rows) {
  const byPid = new Map((rows || []).map((item) => [Number(item.ProcessId ?? item.pid), item]))
  let depth = 0
  let current = row
  const seen = new Set()
  while (current && Number(current.ParentProcessId ?? current.parentPid) > 0 && !seen.has(Number(current.ProcessId ?? current.pid))) {
    seen.add(Number(current.ProcessId ?? current.pid))
    current = byPid.get(Number(current.ParentProcessId ?? current.parentPid))
    if (current) depth += 1
  }
  return depth
}

function ownedConsoleHostRejectionCategory(error) {
  const message = String(error && error.message || '')
  if (/system path|System32 path|executable is outside/iu.test(message)) return 'path'
  if (/creation time|creation window/iu.test(message)) return 'time-window'
  if (/identity|ambiguous process/iu.test(message)) return 'identity'
  if (/parent chain/iu.test(message)) return 'parent-chain'
  if (/no registered runner-root ancestor/iu.test(message)) return 'root'
  return 'identity'
}

function assertOwnedCleanupCandidates(recordedProcesses, liveProcesses, candidatePids) {
  const recorded = new Map((recordedProcesses || []).map((item) => [Number(item.pid), item]))
  const live = new Map((liveProcesses || []).map((item) => [Number(item.ProcessId ?? item.pid), item]))
  const candidates = Array.from(new Set(Array.from(candidatePids || [], Number)))
  for (const pid of candidates) {
    const expected = recorded.get(pid)
    const actual = live.get(pid)
    if (!expected || !actual) throw new Error('cleanup PID is not both recorded and currently live: ' + pid)
    if (String(actual.ExecutablePath ?? actual.executablePath ?? '').toLowerCase() !== expected.executablePath.toLowerCase() ||
        String(actual.CommandLine ?? actual.commandLine ?? '') !== expected.commandLine ||
        Number(actual.ParentProcessId ?? actual.parentPid) !== expected.parentPid ||
        String(actual.CreationDate ?? actual.creationDate ?? '') !== expected.creationDate || expected.owned !== true) {
      throw new Error('cleanup process identity changed; termination is refused: ' + pid)
    }
  }
  return candidates
}

function assertOwnedProcessRoots(state, rows) {
  const vite = (rows || []).find((row) => Number(row.ProcessId) === state.children.vite.pid)
  const electron = (rows || []).find((row) => Number(row.ProcessId) === state.children.electron.pid)
  const viteScript = path.join(SOURCE_ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
  if (!vite || pathKey(vite.ExecutablePath || '') !== pathKey(state.launchContract.vite.executable) ||
      !String(vite.CommandLine || '').toLowerCase().includes(pathKey(viteScript)) ||
      !String(vite.CommandLine || '').includes('--strictPort') || !String(vite.CommandLine || '').includes(String(VITE_PORT))) {
    throw new Error('Vite listener process identity does not match the exact current-source strict-port launch')
  }
  if (!electron || pathKey(electron.ExecutablePath || '') !== pathKey(OWNED_ELECTRON_EXE) ||
      !String(electron.CommandLine || '').toLowerCase().includes(pathKey(SOURCE_ROOT)) ||
      !String(electron.CommandLine || '').toLowerCase().includes(pathKey(state.layout.profile)) ||
      !String(electron.CommandLine || '').includes(String(CDP_PORT))) {
    throw new Error('Electron process identity does not match the owned runtime/current-source app/profile/CDP launch')
  }
  return { vite: processIdentity(vite), electron: processIdentity(electron) }
}

function recordOwnedProcessTree(state, rows, registeredRoots = state.processRoots, options = {}) {
  const roots = [state.children.vite.pid, state.children.electron.pid]
  const selected = collectProcessTree(rows, roots)
  const viteRoot = state.children.vite.pid
  const electronRoot = state.children.electron.pid
  const distPrefix = pathKey(path.dirname(OWNED_ELECTRON_EXE)) + path.sep.toLowerCase()
  const rootRecords = registeredRoots || assertOwnedProcessRoots(state, rows)
  const rootByPid = new Map(Object.entries(rootRecords).map(([role, identity]) => [Number(identity.pid), { role, identity }]))
  for (const row of selected) {
    const pid = Number(row.ProcessId)
    if (pid === viteRoot || pid === electronRoot) continue
    const hostOwner = assertOwnedConsoleHostDescendant
    let owner = null
    for (const [rootPid, value] of rootByPid) {
      if (collectProcessTree(rows, [rootPid]).some((item) => Number(item.ProcessId) === pid)) {
        owner = value
        break
      }
    }
    const executable = pathKey(row.ExecutablePath || '')
    const isAllowedNodeChild = owner && owner.role === 'vite' && executable === pathKey(state.launchContract.vite.executable)
    const isAllowedElectronChild = owner && owner.role === 'electron' && executable.startsWith(distPrefix)
    if (!owner || (!isAllowedNodeChild && !isAllowedElectronChild)) {
      const isConsoleHost = path.win32.basename(String(row.ExecutablePath || '')).toLowerCase() === 'conhost.exe'
      if (isConsoleHost) {
        try { hostOwner(row, rows, rootRecords, options) } catch (error) {
          throw new Error('owned console host rejected: ' + ownedConsoleHostRejectionCategory(error))
        }
      } else {
        throw new Error('unexpected descendant process under owned visual runner: ' + pid)
      }
    }
  }
  state.recordedProcesses = selected.map(processIdentity)
  return state.recordedProcesses
}

function quotePowerShell(value) {
  return "'" + String(value).replace(/'/gu, "''") + "'"
}

function terminateRecordedTree(records, rootPid) {
  const root = (records || []).find((item) => Number(item.pid) === Number(rootPid))
  if (!root) return { status: 'already-exited', pid: Number(rootPid) }
  const ordered = records.slice().sort((left, right) => Number(right.depth || 0) - Number(left.depth || 0))
  const expectedJson = Buffer.from(JSON.stringify(ordered), 'utf16le').toString('base64')
  const script = [
    "$ErrorActionPreference='Stop'",
    "$expected=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('" + expectedJson + "')) | ConvertFrom-Json",
    'foreach($e in $expected){',
    '  $p=Get-CimInstance Win32_Process -Filter ("ProcessId = {0}" -f $e.pid) -ErrorAction SilentlyContinue',
    '  if($null -eq $p){continue}',
    '  if([int]$p.ParentProcessId -ne [int]$e.parentPid -or [string]$p.ExecutablePath -cne [string]$e.executablePath -or [string]$p.CommandLine -cne [string]$e.commandLine -or [string]$p.CreationDate -cne [string]$e.creationDate){throw "process identity changed; refusing cleanup PID $($e.pid)"}',
    '  Stop-Process -Id ([int]$e.pid) -Force -ErrorAction Stop',
  '}',
  ].join('\n')
  runPowerShell(script, { timeoutMs: 15000 })
  return { status: 'terminated-recorded-identities', pid: Number(rootPid), count: ordered.length }
}

function removeOwnedScratchTree(target, layout, fsApi = fs, pathApi = path) {
  const allowed = [layout.dataRoot, layout.profile].some((candidate) => pathKey(candidate, pathApi) === pathKey(target, pathApi))
  if (!allowed || !isStrictDescendant(layout.root, target, pathApi)) throw new Error('scratch cleanup target is not one of the recorded isolated paths')
  const initial = readPathChain(target, { fsApi, pathApi, allowMissingFinal: true })
  if (!initial.exists) return { status: 'already-absent', path: path.basename(target) }
  function removeNode(current) {
    const stat = fsApi.lstatSync(current)
    if (isLinkOrReparsePoint(stat)) throw new Error('scratch cleanup refuses a link or reparse point: ' + current)
    if (stat.isDirectory()) {
      for (const name of fsApi.readdirSync(current)) removeNode(pathApi.join(current, name))
      fsApi.rmdirSync(current)
    } else if (stat.isFile()) {
      fsApi.unlinkSync(current)
    } else {
      throw new Error('scratch cleanup refuses a non-file object: ' + current)
    }
  }
  removeNode(target)
  return { status: 'removed-owned-isolated-scratch', path: path.basename(target) }
}

function startChild(state, role, contract) {
  const child = spawn(contract.executable, contract.args, {
    cwd: contract.cwd,
    env: state.launchContract.env,
    stdio: 'ignore',
    windowsHide: true,
  })
  const entry = { child, pid: child.pid || null, exitCode: null, signalCode: null, error: null }
  state.children[role] = entry
  child.once('error', (error) => { entry.error = error.message })
  child.once('exit', (code, signal) => { entry.exitCode = code; entry.signalCode = signal })
  if (!Number.isInteger(child.pid) || child.pid <= 0) throw new Error(role + ' process did not return an owned PID')
  return entry
}

async function captureCell(state, cell, measurement) {
  assertCellMeasurement(cell, measurement)
  const screenshotResult = await state.cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false })
  const png = Buffer.from(screenshotResult.data || '', 'base64')
  const pixels = pngDimensions(png)
  if (pixels.width < measurement.viewport.innerWidth || pixels.height < measurement.viewport.innerHeight) throw new Error('CDP PNG does not cover the full application renderer viewport')
  const names = makeCaptureNames(cell)
  validateEvidencePairNames(names.png, names.json)
  const screenshotPath = path.join(state.layout.evidence, names.png)
  const jsonPath = path.join(state.layout.evidence, names.json)
  const runtime = {
    sourceRoot: SOURCE_ROOT,
    ownedElectronExecutable: OWNED_ELECTRON_EXE,
    vitePid: state.children.vite.pid,
    electronPid: state.children.electron.pid,
    cdpPort: CDP_PORT,
    targetId: state.pageTarget.id,
  }
  const selection = state.themeProofs.get(cell.theme)
  const record = {
    schemaVersion: 1,
    runner: RUNNER_ID,
    cell: Object.assign({}, cell),
    theme: {
      dataTheme: measurement.theme.dataTheme,
      dataThemePack: measurement.theme.dataThemePack,
      selectedValue: selection && selection.selectedValue,
      selectionProof: selection,
    },
    resolver: measurement.resolver,
    requestedLogicalSize: measurement.requestedLogicalSize,
    resolvedLogicalSize: measurement.resolvedLogicalSize,
    image: measurement.image,
    host: measurement.host,
    container: measurement.container,
    consumer: measurement.consumer,
    viewport: measurement.viewport,
    accessibility: measurement.accessibility,
    inViewport: measurement.inViewport,
    pageProof: state.pageProof,
    runtime,
    screenshot: {
      path: names.png,
      captureMethod: 'CDP Page.captureScreenshot fromSurface=true',
      pixelWidth: pixels.width,
      pixelHeight: pixels.height,
      sha256: crypto.createHash('sha256').update(png).digest('hex').toUpperCase(),
    },
    sameStemJson: { path: names.json },
    humanVisualReview: 'REQUIRED; machine checks do not decide icon semantics, theme personality, or background contrast',
    capturedAt: new Date().toISOString(),
  }
  assertLiveCaptureRecord(record)
  writeNewBuffer(screenshotPath, png, state.layout.evidence)
  writeNewJson(jsonPath, record, state.layout.evidence)
  state.captures.push({ id: cell.id, theme: cell.theme, key: cell.key, logicalSize: cell.logicalSize, requestedLogicalSize: cell.requestedLogicalSize, resolvedLogicalSize: cell.resolvedLogicalSize, png: names.png, json: names.json, resolverVariant: measurement.resolver.variant })
  return { png: names.png, json: names.json, pixels }
}

async function captureFailureEvidence(state, error) {
  if (state.failureEvidenceAttempted) throw new Error('failure evidence is limited to one attempt')
  state.failureEvidenceAttempted = true
  if (!state.layout || !state.cdp || !state.pageVerified) {
    return {
      screenshot: null,
      dom: null,
      reason: 'renderer-proof-not-verified',
      rendererProofObservation: state.lastPageProofObservation || null,
    }
  }
  const result = { screenshot: null, dom: null, error: sanitizeDiagnosticMessage(error && error.message ? error.message : String(error)) }
  try {
    const capture = await state.cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }, 10000)
    const bytes = Buffer.from(capture.data || '', 'base64')
    const pixels = pngDimensions(bytes)
    const name = 'failure.png'
    writeNewBuffer(path.join(state.layout.evidence, name), bytes, state.layout.evidence)
    result.screenshot = { path: name, pixelWidth: pixels.width, pixelHeight: pixels.height, sha256: crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase() }
  } catch (captureError) { result.screenshotError = captureError.message || String(captureError) }
  try {
    const snapshot = await state.cdp.evaluate(evaluateFunction(browserSanitizedDomSnapshot), 10000)
    writeNewJson(path.join(state.layout.evidence, 'failure-dom.json'), snapshot, state.layout.evidence)
    result.dom = { path: 'failure-dom.json', textContent: 'omitted', inputValues: 'omitted' }
  } catch (domError) { result.domError = domError.message || String(domError) }
  return result
}

function selectPageTargetConnectionCandidate(target, port = CDP_PORT) {
  if (!target || target.type !== 'page' || typeof target.id !== 'string' || !target.id) {
    throw new Error('page target identity is unavailable')
  }
  let endpoint = null
  try { endpoint = new URL(String(target.webSocketDebuggerUrl)) } catch (_) {}
  if (!endpoint || endpoint.protocol !== 'ws:' || !['127.0.0.1', 'localhost'].includes(endpoint.hostname.toLowerCase()) || Number(endpoint.port) !== port) {
    throw new Error('page CDP websocket is outside the exact loopback task port')
  }
  return {
    id: target.id,
    url: typeof target.url === 'string' ? target.url : '',
    loopbackWebSocketUrl: target.webSocketDebuggerUrl,
  }
}

function classifyPageTargetSelection(target) {
  try {
    selectPageTargetConnectionCandidate(target)
    return null
  } catch (_) {
    return { category: 'strict-proof-mismatch', message: 'page candidate did not satisfy the fixed loopback CDP endpoint contract' }
  }
}

function closeCdpConnection(cdp) {
  if (!cdp) return null
  if (typeof cdp.close !== 'function') return new Error('CDP connection has no close method')
  try { cdp.close(); return null } catch (error) { return error }
}

async function waitForRendererProof(state, dependencies = {}, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? Math.max(0, options.timeoutMs) : 30000
  const intervalMs = Number.isFinite(options.intervalMs) ? Math.max(0, options.intervalMs) : 250
  const now = dependencies.now || Date.now
  const pause = dependencies.wait || ((delayMs) => new Promise((resolve) => setTimeout(resolve, delayMs)))
  const getTargets = dependencies.getTargets || (async (remainingMs) => JSON.parse(await httpGet(CDP_PORT, '/json/list', Math.max(1, Math.min(2000, remainingMs)))))
  const connect = dependencies.connect || ((target, remainingMs) => CdpClient.connect(target.loopbackWebSocketUrl, remainingMs))
  const enable = dependencies.enable || (async (cdp, remainingMs) => {
    await cdp.send('Runtime.enable', {}, remainingMs)
    await cdp.send('Page.enable', {}, remainingMs)
  })
  const evaluate = dependencies.evaluate || ((cdp, _target, remainingMs) => cdp.evaluate(browserPageProofObservationExpression(), remainingMs))
  const startedAt = now()
  let attempts = 0

  while (attempts === 0 || now() - startedAt < timeoutMs) {
    attempts += 1
    const observedAtMs = now()
    const observedAt = new Date(observedAtMs).toISOString()
    const remainingMs = () => Math.max(1, startedAt + timeoutMs - now())
    let targets = null
    let pageTargets = []
    let phase = 'page-target-discovery'
    let errorCategory = null
    let errorName = null
    let classification = null
    let error = null
    let pageTargetUrl = null
    let result = null
    let proof = null
    let browserObservation = {}
    let completedCandidate = null
    let lastCandidateFailure = null
    let strictProofPassCount = 0
    const candidateInputs = []
    const temporaryConnections = []
    const closeFailures = []

    try {
      targets = await getTargets(remainingMs())
      if (!Array.isArray(targets)) throw new TypeError('CDP target list is not an array')
      pageTargets = targets.filter((target) => target && target.type === 'page')
      if (!pageTargets.length) {
        classification = { category: 'no-page-target-candidate', message: 'CDP exposed no page target' }
      } else {
        let candidateScanComplete = true
        for (let candidateIndex = 0; candidateIndex < pageTargets.length; candidateIndex += 1) {
          if (timeoutMs > 0 && now() >= startedAt + timeoutMs) {
            candidateScanComplete = false
            const candidate = pageTargets[candidateIndex]
            candidateInputs.push({
              target: candidate,
              stage: 'page-target-selection',
              proofPassed: false,
              errorCategory: 'cdp-target-discovery-error',
              errorName: 'RendererProofTimeoutError',
            })
            error = Object.assign(new Error('renderer proof candidate scan timed out'), { name: 'RendererProofTimeoutError' })
            errorCategory = 'cdp-target-discovery-error'
            errorName = error.name
            classification = { category: errorCategory, message: 'CDP target discovery failed' }
            phase = 'page-target-discovery'
            break
          }
          const candidate = pageTargets[candidateIndex]
          let candidateStage = 'page-target-selection'
          let candidateClassification = null
          let candidateCdp = null
          let candidateResult = null
          let candidateProof = null
          let candidateBrowserObservation = {}
          let candidateTargetInfo = null
          let candidateError = null
          let candidateErrorCategory = null
          let candidateErrorName = null
          let proofPassed = false
          try {
            candidateClassification = classifyPageTargetSelection(candidate)
            if (candidateClassification) {
              candidateErrorCategory = candidateClassification.category
            } else {
              candidateTargetInfo = selectPageTargetConnectionCandidate(candidate)
              candidateStage = 'cdp-connection'
              candidateCdp = await connect(candidateTargetInfo, remainingMs())
              if (candidateCdp) temporaryConnections.push({ cdp: candidateCdp, candidateIndex: candidateInputs.length })
              if (!candidateCdp) throw new Error('CDP connection was unavailable')
              if (typeof candidateCdp.close !== 'function') throw new TypeError('CDP connection cannot be closed')
              candidateStage = 'cdp-enable'
              await enable(candidateCdp, remainingMs())
              candidateStage = 'renderer-proof'
              candidateResult = await evaluate(candidateCdp, candidateTargetInfo, remainingMs())
              candidateProof = candidateResult && candidateResult.proof && typeof candidateResult.proof === 'object' ? candidateResult.proof : candidateResult
              candidateBrowserObservation = candidateResult && candidateResult.observation && typeof candidateResult.observation === 'object' ? candidateResult.observation : {}
              candidateStage = 'strict-proof'
              if (candidateProof && candidateProof.ready === true) {
                try {
                  assertPageTargetProof(candidateProof)
                  proofPassed = true
                } catch (proofError) {
                  candidateError = proofError
                  candidateErrorCategory = 'strict-proof-mismatch'
                  candidateErrorName = proofError && proofError.name
                }
              } else {
                candidateClassification = classifyBrowserPageProof({ proof: candidateProof, observation: candidateBrowserObservation })
                candidateErrorCategory = candidateClassification.category
              }
            }
          } catch (caught) {
            candidateError = caught
            candidateErrorName = caught && caught.diagnostic
              ? caught.diagnostic.exceptionName || caught.diagnostic.exceptionClass || caught.name
              : caught && caught.name
            if (candidateStage === 'cdp-connection' || candidateStage === 'cdp-enable' || candidateStage === 'renderer-proof') {
              candidateScanComplete = false
            }
            if (!candidateErrorCategory) {
              candidateErrorCategory = candidateStage === 'cdp-connection'
                ? 'cdp-connection-error'
                : candidateStage === 'cdp-enable' ? 'cdp-enable-error'
                  : candidateStage === 'renderer-proof' ? 'cdp-evaluation-error' : 'strict-proof-mismatch'
            }
          }

          if (proofPassed) {
            strictProofPassCount += 1
            const candidateRecord = {
              target: candidate,
              targetInfo: candidateTargetInfo,
              cdp: candidateCdp,
              proof: candidateProof,
              result: candidateResult,
              browserObservation: candidateBrowserObservation,
              candidateIndex: candidateInputs.length,
            }
            candidateInputs.push({
              target: candidate,
              stage: 'verified',
              proofPassed: true,
              errorCategory: null,
              errorName: null,
            })
            completedCandidate = strictProofPassCount === 1 ? candidateRecord : null
          } else {
            const failure = {
              target: candidate,
              phase: candidateStage,
              classification: candidateClassification,
              error: candidateError,
              errorCategory: candidateErrorCategory || candidateClassification?.category || 'strict-proof-mismatch',
              errorName: candidateErrorName,
              result: candidateResult,
            }
            lastCandidateFailure = failure
            candidateInputs.push({
              target: candidate,
              stage: candidateStage,
              proofPassed: false,
              errorCategory: failure.errorCategory,
              errorName: failure.errorName || 'RendererProofError',
            })
          }
        }
        if (!candidateScanComplete) completedCandidate = null
        else if (strictProofPassCount !== 1) completedCandidate = null
      }
    } catch (caught) {
      completedCandidate = null
      error = caught
      errorCategory = 'cdp-target-discovery-error'
      errorName = caught && caught.name
      classification = { category: errorCategory, message: 'CDP target discovery failed' }
    } finally {
      for (const entry of temporaryConnections) {
        if (completedCandidate && entry.cdp === completedCandidate.cdp) continue
        const closeError = closeCdpConnection(entry.cdp)
        if (closeError) {
          closeFailures.push(closeError)
          const candidate = candidateInputs[entry.candidateIndex]
          if (candidate) {
            candidate.stage = 'connection-cleanup'
            candidate.errorCategory = 'cdp-close-error'
            candidate.errorName = 'CdpCloseError'
          }
        }
      }
    }

    if (closeFailures.length) {
      if (completedCandidate) closeCdpConnection(completedCandidate.cdp)
      completedCandidate = null
      classification = { category: 'cdp-close-error', message: 'temporary CDP connection cleanup failed' }
      errorCategory = classification.category
      errorName = 'CdpCloseError'
      phase = 'connection-cleanup'
    } else if (errorCategory === 'cdp-target-discovery-error' && error) {
      classification = { category: errorCategory, message: 'CDP target discovery failed' }
    } else if (completedCandidate) {
      phase = 'renderer-proof'
      pageTargetUrl = typeof completedCandidate.target.url === 'string' ? completedCandidate.target.url : null
      result = completedCandidate.result
      proof = completedCandidate.proof
      browserObservation = completedCandidate.browserObservation
      errorCategory = null
      errorName = null
      error = null
      classification = null
    } else if (strictProofPassCount > 1) {
      phase = 'strict-proof'
      classification = { category: 'strict-proof-mismatch', message: 'multiple page candidates passed the strict renderer proof' }
      errorCategory = classification.category
      errorName = 'RendererProofError'
      error = null
    } else if (lastCandidateFailure) {
      phase = lastCandidateFailure.phase
      pageTargetUrl = typeof lastCandidateFailure.target.url === 'string' ? lastCandidateFailure.target.url : null
      result = lastCandidateFailure.result
      proof = result && result.proof && typeof result.proof === 'object' ? result.proof : result
      browserObservation = result && result.observation && typeof result.observation === 'object' ? result.observation : {}
      classification = lastCandidateFailure.classification
      error = lastCandidateFailure.error
      errorCategory = lastCandidateFailure.errorCategory
      errorName = lastCandidateFailure.errorName
    }

    if (classification && !errorCategory) {
      errorCategory = classification.category
      errorName = errorName || 'RendererProofError'
    }
    try {
      state.lastPageProofObservation = makeRendererProofObservation({
        phase,
        errorCategory: completedCandidate ? null : errorCategory,
        errorName,
        error,
        classification,
        targets,
        pageTargetUrl,
        proof,
        browserObservation,
        observedAt,
        attemptCount: attempts,
        strictProofPassCount,
        candidates: candidateInputs,
      })
    } catch (observationError) {
      if (completedCandidate) closeCdpConnection(completedCandidate.cdp)
      throw observationError
    }

    if (completedCandidate) {
      state.cdp = completedCandidate.cdp
      state.pageTarget = completedCandidate.targetInfo
      state.cdpReady = true
      state.pageProof = completedCandidate.proof
      state.pageVerified = true
      return completedCandidate.proof
    }
    if (now() - startedAt >= timeoutMs) break
    await pause(Math.min(intervalMs, Math.max(0, startedAt + timeoutMs - now())))
  }

  const timeout = new Error('current-source Electron renderer proof did not pass')
  timeout.name = 'RendererProofTimeoutError'
  timeout.code = 'GRM_RENDERER_PROOF_TIMEOUT'
  throw timeout
}

async function waitForOwnedLaunch(state) {
  await waitFor(async () => {
    if (state.children.vite.error || state.children.electron?.error) throw new Error(state.children.vite.error || state.children.electron.error)
    if (state.children.vite.exitCode !== null) throw new Error('Vite exited before becoming ready: ' + state.children.vite.exitCode)
    const page = await httpGet(VITE_PORT, '/', 2000).catch(() => '')
    return page.includes('<html') ? true : false
  }, { timeoutMs: 30000, intervalMs: 250, message: 'current-source Vite root did not become ready' })
  await waitForJsonEndpoint(CDP_PORT, '/json/version', { timeoutMs: 30000 })
  await waitFor(() => state.children.electron.error ? Promise.reject(new Error(state.children.electron.error)) : state.children.electron.exitCode === null ? Promise.resolve(true) : Promise.reject(new Error('Electron exited before exposing CDP')), { timeoutMs: 10000, intervalMs: 200, message: 'owned Electron did not remain active' })
  return true
}

async function connectOwnedPage(state) {
  const proof = await waitForRendererProof(state)
  const processRows = queryProcessTable()
  state.processRoots = assertOwnedProcessRoots(state, processRows)
  recordOwnedProcessTree(state, processRows, state.processRoots)
  assertListenerMatchesProcess(VITE_PORT, state.children.vite.pid)
  assertListenerMatchesProcess(CDP_PORT, state.children.electron.pid)
  return proof
}

async function captureMediumProbe(state, theme) {
  const probe = await state.cdp.evaluate(evaluateFunction(browserProbeMediumConsumers, theme, CATEGORY_KEYS, MEDIUM_LOGICAL_SIZES, CATEGORY_CENTER_ROOT_SELECTOR, 'img.adaptive-theme-icon__asset'))
  if (!probe || probe.theme !== theme || probe.dataTheme !== theme || probe.dataThemePack !== theme || probe.routeHash !== '#/category-center') throw new Error('medium consumer probe does not match the actual production route/theme')
  const name = 'medium-probe-' + theme + '.json'
  writeNewJson(path.join(state.layout.evidence, name), probe, state.layout.evidence)
  state.mediumProbes.push({ theme, status: probe.status, candidateCount: probe.candidates.length, json: name })
  for (const candidate of probe.candidates) {
    if (!CATEGORY_KEYS.includes(candidate.key) || !MEDIUM_LOGICAL_SIZES.includes(candidate.requestedLogicalSize)
        || !MEDIUM_LOGICAL_SIZES.includes(candidate.logicalSize) || candidate.resolvedLogicalSize !== candidate.logicalSize) {
      throw new Error('medium probe returned an unsupported category key or requested/resolved logical size')
    }
    const cell = Object.freeze({
      id: theme + '-' + candidate.key + '-category-center-' + candidate.requestedLogicalSize,
      kind: 'category-icon-medium',
      theme,
      key: candidate.key,
      route: '#/category-center',
      consumer: 'category-center-real-themed-category-icon',
      selector: candidate.selector,
      logicalSize: candidate.logicalSize,
      requestedLogicalSize: candidate.requestedLogicalSize,
      resolvedLogicalSize: candidate.resolvedLogicalSize,
    })
    const measurement = await state.cdp.evaluate(evaluateFunction(browserMeasureCategoryIcon, theme, candidate.key, candidate.requestedLogicalSize, candidate.selector, cell.consumer))
    await captureCell(state, cell, measurement)
    state.mediumCaptures.push({ id: cell.id, theme, key: cell.key, logicalSize: cell.logicalSize, requestedLogicalSize: cell.requestedLogicalSize, resolvedLogicalSize: cell.resolvedLogicalSize })
  }
  return probe
}

function createRuntimeState(invocation) {
  return {
    invocation,
    layout: null,
    launchContract: null,
    children: {},
    recordedProcesses: [],
    processRoots: null,
    cdp: null,
    pageTarget: null,
    pageProof: null,
    pageVerified: false,
    cdpReady: false,
    lastPageProofObservation: null,
    currentTheme: null,
    themeProofs: new Map(),
    captures: [],
    mediumCaptures: [],
    mediumProbes: [],
    sequence: null,
    firstTargetFailure: null,
    failureEvidenceAttempted: false,
    anchors: null,
    finalSummary: null,
  }
}

async function runTarget(state, target) {
  if (target.kind === 'category-icon') {
    if (state.currentTheme !== target.theme) {
      const proof = await selectThemeThroughProductionSettings(state, target.theme)
      state.themeProofs.set(target.theme, proof)
      state.currentTheme = target.theme
      await navigateByProductionIcon(state, 'home', 'button.grm-desktop-navigation__item-content', '#/', STANDARD_LOGICAL_SIZE)
      await ensureHomeCategoryMenu(state)
    }
    const measurement = await state.cdp.evaluate(evaluateFunction(browserMeasureCategoryIcon, target.theme, target.key, target.requestedLogicalSize, target.selector, target.consumer))
    return captureCell(state, target, measurement)
  }
  if (target.kind === 'medium-probe') {
    await navigateByProductionIcon(state, 'category-center', 'button.grm-desktop-navigation__item', '#/category-center', STANDARD_LOGICAL_SIZE)
    return captureMediumProbe(state, target.theme)
  }
  throw new Error('unknown visual run target kind: ' + target.kind)
}

function summarizeRun(state) {
  const classification = classifyLiveCoverage(
    state.captures.filter((cell) => cell.logicalSize === STANDARD_LOGICAL_SIZE && cell.id.endsWith('-home-nav-' + STANDARD_LOGICAL_SIZE)),
    state.mediumCaptures,
  )
  return {
    schemaVersion: 1,
    runner: RUNNER_ID,
    status: classification.machineEvidenceStatus,
    overallAcceptance: classification.machineEvidenceStatus === 'CAPTURED_PENDING_HUMAN_VISUAL_REVIEW' ? 'PENDING_HUMAN_VISUAL_REVIEW' : 'NOT_PASS_MEDIUM_CONSUMER_COVERAGE',
    sourceRoot: SOURCE_ROOT,
    sessionRoot: state.layout.root,
    ports: TASK_PORTS,
    livePage: state.pageProof,
    processRoots: state.processRoots,
    verifiedAnchorCounts: {
      sourceConsumersAndRuntime: state.anchors.source.length + state.anchors.sourceRuntime.length,
      productionAssets: state.anchors.assets.length,
      ownedElectronRuntime: state.anchors.ownedRuntime.length,
    },
    categoryCellCount: state.captures.filter((cell) => cell.logicalSize === STANDARD_LOGICAL_SIZE && cell.id.endsWith('-home-nav-' + STANDARD_LOGICAL_SIZE)).length,
    mediumCaptures: state.mediumCaptures,
    mediumProbes: state.mediumProbes,
    coverage: classification,
    captures: state.captures,
    humanVisualReview: ['semantic recognizability', 'theme personality', 'contrast on actual backgrounds'],
    realSaveDataAccess: 'none',
  }
}

function treeRowsForCleanup(state) {
  const rows = queryProcessTable()
  const roots = [state.children.vite?.pid, state.children.electron?.pid].filter(Number.isInteger)
  const tree = collectProcessTree(rows, roots)
  if (!tree.length) return { rows, records: [] }
  const rootProof = assertOwnedProcessRoots(state, rows)
  const recorded = recordOwnedProcessTree(state, rows, rootProof)
  const depths = new Map(tree.map((row) => [Number(row.ProcessId), processDepth(row, rows)]))
  const records = recorded.map((item) => Object.assign({}, item, { depth: depths.get(item.pid) || 0 }))
  assertOwnedCleanupCandidates(records, rows, tree.map((row) => Number(row.ProcessId)))
  state.processRoots = rootProof
  return { rows, records }
}

async function cleanupRuntime(state) {
  const cleanup = { processTrees: [], ports: {}, scratch: [], evidencePreserved: true }
  if (state.cdp) {
    const closeError = closeCdpConnection(state.cdp)
    state.cdp = null
    if (closeError) cleanup.connectionError = 'selected-page-cdp-close-error'
  }
  try {
    const snapshot = treeRowsForCleanup(state)
    const roots = [state.children.vite?.pid, state.children.electron?.pid].filter(Number.isInteger)
    for (const pid of roots) {
      const records = snapshot.records.filter((item) => item.pid === pid || collectProcessTree(snapshot.rows, [pid]).some((row) => Number(row.ProcessId) === item.pid))
      if (!records.some((item) => item.pid === pid)) { cleanup.processTrees.push({ pid, status: 'already-exited' }); continue }
      cleanup.processTrees.push(terminateRecordedTree(records, pid))
    }
  } catch (error) { cleanup.processError = error.message || String(error) }
  for (const port of TASK_PORTS) {
    try {
      const listeners = queryPortListeners(port)
      cleanup.ports[port] = listeners.length ? { status: 'still-listening', listeners } : { status: 'released' }
    } catch (error) { cleanup.ports[port] = { status: 'unverified', error: error.message || String(error) } }
  }
  const allPortsReleased = Object.values(cleanup.ports).every((item) => item.status === 'released')
  const rootsStillLive = Object.keys(state.children).some((role) => {
    const entry = state.children[role]
    return entry && entry.pid && queryProcessTable().some((row) => Number(row.ProcessId) === entry.pid)
  })
  if (state.layout && allPortsReleased && !rootsStillLive) {
    for (const target of [state.layout.dataRoot, state.layout.profile]) {
      try { cleanup.scratch.push(removeOwnedScratchTree(target, state.layout)) } catch (error) { cleanup.scratch.push({ status: 'preserved-after-cleanup-refusal', path: path.basename(target), error: error.message || String(error) }) }
    }
  } else if (state.layout) {
    cleanup.scratch = [{ status: 'preserved-because-owned-runtime-or-task-port-remains' }]
  }
  if (state.layout && !pathExists(state.layout.cleanupFile)) writeNewJson(state.layout.cleanupFile, cleanup, state.layout.evidence)
  return cleanup
}

async function executeLive(invocation) {
  guardRuntimeFlags([RUN_FLAG], process.env)
  const state = createRuntimeState(invocation)
  const outcome = await runWithFailureBoundary({
    runActions: async () => {
      state.anchors = verifyAcceptedAnchors()
      const fresh = assertFreshSessionLocation(invocation.sessionRoot)
      await assertPortsAvailable(TASK_PORTS, checkPortAvailable)
      assertNoExistingOwnedRuntimeProcess(queryProcessTable())
      for (const port of TASK_PORTS) assertNoListeners(queryPortListeners(port), port)
      state.layout = createSessionLayout(fresh.sessionRoot)
      assertIsolatedDataLayout(state.layout)
      state.launchContract = buildLaunchContract(state.layout)
      guardRuntimeFlags(state.launchContract.vite.args.concat(state.launchContract.electron.args), process.env)
      writeNewJson(state.layout.ownerFile, {
        schemaVersion: 1,
        runner: RUNNER_ID,
        sessionRoot: state.layout.root,
        sourceRoot: SOURCE_ROOT,
        approvedOwnedElectronRoot: OWNED_ELECTRON_ROOT,
        ports: TASK_PORTS,
        normalGpu: true,
        smoke: false,
        dataRoot: state.layout.dataRoot,
        saveData: state.layout.saveData,
        profile: state.layout.profile,
        evidence: state.layout.evidence,
        processRoots: 'recorded after launch and before target interactions',
      }, state.layout.evidence)
      startChild(state, 'vite', state.launchContract.vite)
      await waitFor(async () => state.children.vite.error ? false : httpGet(VITE_PORT, '/', 2000).then((html) => html.includes('<html')).catch(() => false), {
        timeoutMs: 30000, intervalMs: 250, message: 'strict-port current-source Vite did not become ready',
      })
      assertListenerMatchesProcess(VITE_PORT, state.children.vite.pid)
      assertNoListeners(queryPortListeners(CDP_PORT), CDP_PORT)
      startChild(state, 'electron', state.launchContract.electron)
      await waitForOwnedLaunch(state)
      await connectOwnedPage(state)
      const owner = {
        schemaVersion: 1,
        runner: RUNNER_ID,
        status: 'LIVE_PROCESS_IDENTITIES_VERIFIED',
        sessionRoot: state.layout.root,
        sourceRoot: SOURCE_ROOT,
        ports: TASK_PORTS,
        processRoots: state.processRoots,
        ownedProcessTree: state.recordedProcesses,
        pageTargetId: state.pageTarget.id,
        pageProof: state.pageProof,
        normalGpu: true,
        noRealSaveDataAccess: true,
      }
      writeNewJson(path.join(state.layout.evidence, 'process-identities.json'), owner, state.layout.evidence)
      const sequence = await runVisualSequence(buildRunTargets(), (target) => runTarget(state, target), async (target, error) => {
        state.firstTargetFailure = { id: target.id, kind: target.kind, message: error.message || String(error) }
      })
      state.sequence = sequence
      if (sequence.status !== 'complete') throw new Error('first visual target failed: ' + sequence.failure.id + ': ' + sequence.failure.message)
      state.finalSummary = summarizeRun(state)
      return state.finalSummary
    },
    stopTargetActions: async () => { state.targetActionsStopped = true },
    captureFailureEvidence: (error) => captureFailureEvidence(state, error),
    finalize: async ({ error, value, failureEvidence }) => {
      if (!state.layout) return
      if (error) {
        const failure = {
          schemaVersion: 1,
          runner: RUNNER_ID,
          status: 'FAILED_FIRST_MISMATCH',
          firstTargetFailure: state.firstTargetFailure,
          error: error.message || String(error),
          stopLaterTargetActions: true,
          completedCaptures: state.captures,
          failureEvidence,
          processRoots: state.processRoots,
          ports: TASK_PORTS,
        }
        if (!pathExists(state.layout.failureFile)) writeNewJson(state.layout.failureFile, failure, state.layout.evidence)
      } else {
        state.finalSummary = value || summarizeRun(state)
        if (!pathExists(state.layout.summaryFile)) writeNewJson(state.layout.summaryFile, state.finalSummary, state.layout.evidence)
      }
    },
    cleanup: async () => cleanupRuntime(state),
  })
  return Object.assign({}, outcome, { runner: RUNNER_ID, sessionRoot: invocation.sessionRoot, summary: state.finalSummary, firstTargetFailure: state.firstTargetFailure })
}

async function main(argv = process.argv.slice(2)) {
  const parsed = parseInvocation(argv)
  if (parsed.status === 'disabled' || parsed.status === 'compile-only') {
    process.stdout.write(JSON.stringify(parsed) + '\n')
    return 0
  }
  if (parsed.status !== 'run') {
    process.stderr.write(JSON.stringify(parsed) + '\n')
    return 2
  }
  try {
    const result = await executeLive(parsed)
    process.stdout.write(JSON.stringify(result) + '\n')
    if (result.status === 'failed') return 1
    return result.summary?.overallAcceptance === 'PENDING_HUMAN_VISUAL_REVIEW' ? 0 : 3
  } catch (error) {
    process.stderr.write(JSON.stringify({ status: 'failed', runner: RUNNER_ID, error: error.message || String(error) }) + '\n')
    return 1
  }
}

module.exports = {
  RUNNER_ID, RUN_FLAG, COMPILE_ONLY_FLAG, SESSION_ROOT_FLAG, SOURCE_ROOT, PROJECT_ROOT,
  OWNED_ELECTRON_ROOT, OWNED_ELECTRON_EXE, WORKSPACES_ROOT, SAMPLE_SESSION_ROOT,
  APP_ORIGIN, APP_URL, VITE_PORT, CDP_PORT, TASK_PORTS, THEMES, CATEGORY_KEYS,
  STANDARD_LOGICAL_SIZE, MEDIUM_LOGICAL_SIZES, HOME_CATEGORY_SELECTOR, CATEGORY_CENTER_SELECTOR,
  assertLegacyImageMeasurement,
  CATEGORY_CENTER_ROOT_SELECTOR, HISTORICAL_SOURCE_DIGESTS, SOURCE_RUNTIME_ANCHORS,
  HISTORICAL_ASSET_ANCHORS, ASSET_ANCHORS, CATEGORY_ASSET_FILES, CATEGORY_ASSET_QUALIFICATIONS,
  CATEGORY_ASSET_CONTRACT_ID, CATEGORY_ASSET_CONTRACT_VERSION, CATEGORY_ASSET_VERIFICATION_METHOD,
  ACCEPTED_OWNED_RUNTIME_ANCHORS,
  REQUIRED_EVIDENCE_FIELDS, CATEGORY_CENTER_MEDIUM_CONSUMER_DEFINITIONS, CATEGORY_CENTER_MEDIUM_CONSUMER_IDS,
  HOME_SOURCE_FILES, SOURCE_CONTRACT_FILES, getCurrentMediumConsumerInventory, readSourceFileText, readCategoryConsumerSourceTexts,
  inspectPrimaryCategoryNavigation, inspectCategoryConsumerSfc, analyzeCategoryCenterConsumerInventory,
  buildCategoryCenterLivePlan, assertLivePlanAdmission,
  stableJson, pathKey, isStrictDescendant, makeHomeCell, buildVisualMatrix, validateVisualMatrix,
  buildRunTargets, createCompilePlan, validateCompilePlan, parseInvocation, dispatchInvocation,
  validateSessionRootRequest, isLinkOrReparsePoint, assertPlainDirectoryStat, readPathChain,
  assertFreshSessionLocation, assertNoReparsePath, verifyAnchorSet, verifyCategoryAssetSet, verifyAcceptedAnchors,
  createSessionLayout, assertIsolatedDataLayout, guardRuntimeFlags, buildLaunchEnvironment,
  buildLaunchContract, assertPortsAvailable, assertNoListeners, assertNoExistingOwnedRuntimeProcess,
  selectUniquePageTarget, assertLivePageProof, assertPageTargetProof, browserPageProof, formatRuntimeEvaluationException,
  browserPageProofObservation, browserPageProofObservationExpression, classifyBrowserPageProof, makeRendererProofObservation, sanitizeDiagnosticMessage,
  assertRequiredEvidence, assertCellMeasurement,
  assertLiveCaptureRecord, validateEvidencePairNames, classifyLiveCoverage, runVisualSequence,
  runWithFailureBoundary, captureFailureEvidence, waitForRendererProof, processIdentity, collectProcessTree, processDepth,
  assertOwnedCleanupCandidates, assertOwnedConsoleHostDescendant, recordOwnedProcessTree,
  removeOwnedScratchTree, pngDimensions, makeCaptureNames, evaluateFunction,
}

Object.defineProperty(module.exports, 'CURRENT_MEDIUM_CONSUMER_INVENTORY', {
  configurable: false,
  enumerable: true,
  get: getCurrentMediumConsumerInventory,
})

if (require.main === module) {
  main().then((code) => { process.exitCode = code }).catch((error) => {
    process.stderr.write(JSON.stringify({ status: 'failed', runner: RUNNER_ID, error: error.message || String(error) }) + '\n')
    process.exitCode = 1
  })
}
