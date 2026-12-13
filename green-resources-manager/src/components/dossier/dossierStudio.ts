import { shallowRef, toRaw } from 'vue'
import type { Dossier, DossierEntity, DossierKind } from '../../types/dossiers'
import { isDisguiseModeEnabled } from '../../utils/disguiseMode'
import { normalizeMediaResourceIdentity } from '../../utils/mediaResourceIdentity'
import i18n from '../../locales'

type StudioFacet = { dimension: 'character' | 'creator' | 'series'; canonical: string; label: string }
export interface DossierStudioRequest {
  entities?: readonly DossierEntity[]
  facet?: StudioFacet
  dossier?: Dossier
  mode?: 'create' | 'attach'
  onSaved?: (id: string) => void
  returnFocus?: () => void
}

export const dossierStudioRequest = shallowRef<DossierStudioRequest | null>(null)
export function canOpenDossierStudio() {
  return !isDisguiseModeEnabled() && Boolean(window.electronAPI?.dossiers)
}
export function openDossierStudio(request: DossierStudioRequest = {}): boolean {
  if (!canOpenDossierStudio() || dossierStudioRequest.value) return false
  dossierStudioRequest.value = request
  return true
}
const resourceTypes = ['games', 'software', 'manga', 'singleImage', 'video', 'novel', 'website', 'audio', 'other', 'videoFolder', 'audioFolder'] as const
export function dossierEntity(type: string | undefined, id: unknown): DossierEntity | undefined {
  const resourceId = typeof id === 'number' && Number.isFinite(id) ? String(id) : id
  if (typeof resourceId !== 'string' || !resourceId.trim()) return
  if (type === 'mediaGroup') return { entityKind: 'media_group', groupId: resourceId }
  const identity = typeof type === 'string' ? normalizeMediaResourceIdentity(type.trim().toLowerCase() === 'websites' ? 'website' : type) : null
  const resourceType = resourceTypes.find(candidate => candidate === identity)
  if (resourceType) return { entityKind: 'resource', resourceType, resourceId }
}
export function openDossierEntity(type: string | undefined, id: unknown) {
  const entity = dossierEntity(type, id)
  if (entity) openDossierStudio({ entities: [entity] })
}
const menuFocus = new WeakMap<object, () => void>()

export function isDossierFocusVisible(element: HTMLElement) {
  return element.isConnected && !element.closest('[hidden], [inert], [aria-hidden="true"]')
    && (element.checkVisibility?.({ checkVisibilityCSS: true }) ?? true)
}

function captureMenuFocus(event: MouseEvent) {
  const source = event.currentTarget instanceof HTMLElement ? event.currentTarget : event.target
  if (!(source instanceof Element)) return
  const card = source.closest<HTMLElement>('[data-quicklook-selectable="true"], [data-myhub-media-card]')
  const workspace = card?.closest<HTMLElement>('.generic-resource-workspace')
  if (!card || !workspace) return
  const opener = event.type === 'click' && source instanceof HTMLButtonElement &&
    source.getAttribute('aria-haspopup') === 'menu' ? source : card
  const key = card.dataset.quicklookKey

  return () => {
    if (!isDossierFocusVisible(workspace)) return
    const ownedByWorkspace = (element: HTMLElement) => element.closest('.generic-resource-workspace') === workspace
    const tryFocus = (element: HTMLElement) => {
      if (!ownedByWorkspace(element) || !isDossierFocusVisible(element)) return false
      element.focus({ preventScroll: true })
      return document.activeElement === element
    }

    if ((!key || card.dataset.quicklookKey === key) && card.contains(opener) && tryFocus(opener)) return
    if (key) {
      const replacement = Array.from(workspace.querySelectorAll<HTMLElement>('[data-quicklook-key]'))
        .find(element => element.dataset.quicklookKey === key && ownedByWorkspace(element) && isDossierFocusVisible(element))
      if (replacement && tryFocus(replacement)) return
    }
    const heading = Array.from(workspace.querySelectorAll<HTMLElement>('h1, h2, [role="heading"]'))
      .find(element => ownedByWorkspace(element) && isDossierFocusVisible(element))
    const fallback = heading ?? workspace
    if (!fallback.hasAttribute('tabindex')) fallback.tabIndex = -1
    tryFocus(fallback)
  }
}

export function studioMenuAction(event?: MouseEvent) {
  const item = { key: 'dossier', icon: 'archive', label: studioText('entry') }
  const restore = event && captureMenuFocus(event)
  if (restore) menuFocus.set(item, restore)
  return item
}

export function getDossierMenuFocus(item: object) {
  return menuFocus.get(toRaw(item))
}

const translations = {
  entry: ['制作档案 / 归入档案','Create or add to dossier','製作檔案 / 歸入檔案','档案を作成・追加'],
  entryCompact: ['制作档案','Dossier','製作檔案','档案作成'],
  group: ['以此包制作档案','Create dossier from this group','以此包製作檔案','このパックから档案を作成'],
  facet: ['生成专属档案 / 打开档案','Create or open dossier','生成專屬檔案 / 開啟檔案','専用档案を作成・開く'],
  studio: ['档案制作工坊','Dossier Studio','檔案製作工坊','档案制作スタジオ'],
  create: ['新建专属档案','Create dossier','新建專屬檔案','档案を新規作成'],
  edit: ['编辑档案','Edit dossier','編輯檔案','档案を編集'],
  attach: ['归入已有档案','Add to existing dossier','歸入已有檔案','既存の档案に追加'],
  search: ['搜索名称或别名','Search names and aliases','搜尋名稱或別名','名前や別名を検索'],
  empty: ['没有匹配的档案','No matching dossiers','沒有符合的檔案','一致する档案が見つかりません'],
  title: ['主名称','Name','主名稱','名前'],
  subtitle: ['副标题','Subtitle','副標題','副題'],
  aliases: ['别名（逗号或换行分隔）','Aliases (comma or line separated)','別名（逗號或換行分隔）','別名（コンマまたは改行区切り）'],
  tags: ['标签（逗号或换行分隔）','Tags (comma or line separated)','標籤（逗號或換行分隔）','タグ（コンマまたは改行区切り）'],
  bio: ['设定与鉴赏手记','Profile and private notes','設定與鑑賞手記','設定と鑑賞ノート'],
  attributes: ['设定资料','Attributes','設定資料','設定資料'],
  label: ['属性名','Label','屬性名','項目名'],
  value: ['属性值','Value','屬性值','値'],
  add: ['新增属性','Add attribute','新增屬性','項目を追加'],
  remove: ['移除属性','Remove attribute','移除屬性','項目を削除'],
  auto: ['自动收录匹配的后续资源','Automatically collect matching resources','自動收錄符合的後續資源','今後の一致する素材を自動収録'],
  avatar: ['主立绘','Portrait','主立繪','立ち絵'],
  banner: ['横幅','Banner','橫幅','バナー'],
  changeAvatar: ['更换立绘','Change portrait','更換立繪','立ち絵を変更'],
  changeBanner: ['更换横幅','Change banner','更換橫幅','バナーを変更'],
  saveAndChangeAvatar: ['保存档案并更换立绘','Save dossier and change portrait','儲存檔案並更換立繪','保存して立ち絵を変更'],
  saveAndChangeBanner: ['保存档案并更换横幅','Save dossier and change banner','儲存檔案並更換橫幅','保存してバナーを変更'],
  focusX: ['水平焦点','Horizontal focus','水平焦點','水平の焦点'],
  focusY: ['垂直焦点','Vertical focus','垂直焦點','垂直の焦点'],
  type: ['档案类型','Dossier type','檔案類型','档案の種類'],
  character: ['主角','Character','主角','キャラクター'],
  creator: ['创作者','Creator','創作者','クリエイター'],
  work: ['作品','Work','作品','作品'],
  save: ['保存档案','Save dossier','儲存檔案','档案を保存'],
  failure: ['操作失败，请重试。','The operation failed. Please retry.','操作失敗，請重試。','操作に失敗しました。もう一度お試しください。'],
  keyword: ['自动收录关键词','Automatic matching keyword','自動收錄關鍵詞','自動収録キーワード'],
  more: ['加载更多','Load more','載入更多','さらに読み込む'],
  rating: ['星级','Rating','星級','評価'],
  related: ['关联档案','Related dossiers','關聯檔案','関連档案'],
  role: ['资源收录方式','Resource role','資源收錄方式','素材の収録方法'],
  member: ['常规收录','Member','一般收錄','通常収録'],
  featured: ['精选代表作','Featured','精選代表作','代表作'],
  attachment: ['攻略 / 附件','Attachment','攻略 / 附件','攻略・添付'],
  originalWork: ['原作','Original work','原作','原作'],
  affiliation: ['所属','Affiliation','所屬','所属'],
  specialty: ['创作领域','Specialty','創作領域','活動分野'],
  creditedCreator: ['作者','Creator','作者','作者'],
  releaseYear: ['发行年份','Release year','發行年份','公開年'],
  medium: ['载体','Medium','載體','媒体'],
  loading: ['正在加载','Loading','正在載入','読み込み中'],
} as const

export function studioText(key: keyof typeof translations): string {
  const locale = i18n.global.locale.value
  const index = locale === 'en' ? 1 : locale === 'zh-TW' ? 2 : locale === 'ja' ? 3 : 0
  return translations[key][index]
}

const attributeTemplates = {
  character: ['originalWork', 'affiliation'],
  creator: ['specialty', 'affiliation'],
  work: ['creditedCreator', 'releaseYear', 'medium'],
} as const

export function studioAttributeTemplate(kind: DossierKind) {
  return attributeTemplates[kind].map(key => ({ label: studioText(key), value: '' }))
}
