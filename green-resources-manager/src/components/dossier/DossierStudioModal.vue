<script setup lang="ts">
import AppButton from '../common/AppButton.vue'
import AppSelect from '../common/AppSelect.vue'
import AppSegmentedControl from '../common/AppSegmentedControl.vue'
import { computed, defineComponent, h, inject, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { routerKey } from 'vue-router'
import AppModal from '../common/AppModal.vue'
import type { Dossier, DossierArtworkSource, DossierFailure, DossierInput, DossierRole } from '../../types/dossiers'
import type { FacetResourceItem } from '../../types/facets'
import { canOpenDossierStudio, dossierStudioRequest, isDossierFocusVisible, studioAttributeTemplate, studioText as t, type DossierStudioRequest } from './dossierStudio'
import { useResolvedCoverSource } from '../../composables/useResolvedCoverSource'
import i18n from '../../locales'
import { emitRendererEvent } from '../../services/rendererEventBus'
import { dossierCoverTarget, useDossierArtwork } from './useDossierArtwork'
import { canOpenCoverStudio } from '../../composables/useCoverOverride'
import { openUnifiedCoverStudio, unifiedCoverStudioRequest } from '../../composables/useUnifiedCoverStudio'

const props = defineProps<{ request: DossierStudioRequest }>()
const emit = defineEmits<{ close: []; saved: [id: string] }>()
const mode = ref(props.request.mode ?? 'create')
const controlId = 'dossier-studio-select-' + useId()
const kindId = controlId + '-kind'
const ratingId = controlId + '-rating'
const roleId = controlId + '-role'
const createdId = ref('')
const editing = computed(() => Boolean(createdId.value || (props.request.dossier && props.request.mode !== 'attach')))
const artworkId = computed(() => editing.value ? createdId.value || props.request.dossier?.id : undefined)
const artworkAvailable = canOpenCoverStudio()
let ownedCoverRequest: typeof unifiedCoverStudioRequest.value = null
const entities = computed(() => [...(props.request.entities ?? [])])
const kinds = ['character', 'creator', 'work'] as const
const roles = ['member', 'featured', 'attachment'] as const
const modes = ['create', 'attach'] as const
const ratingOptions = [0, 1, 2, 3, 4, 5].map(value => ({ value, label: String(value) }))
const form = ref<DossierInput>({ title: '', kind: 'character', attributes: studioAttributeTemplate('character') })
const initialRequest = props.request
const hosted = dossierStudioRequest.value === initialRequest
let mounted = true
const isCurrent = () => mounted && canOpenDossierStudio()
  && (!hosted || dossierStudioRequest.value === initialRequest)
const aliases = ref('')
const tags = ref('')
const rulesEnabled = ref(true)
const keyword = ref('')
const candidates = ref<FacetResourceItem[]>([])
const query = ref('')
const limit = 30
const total = ref(0)
const offset = ref(0)
const role = ref<DossierRole>('member')
const layer = ref<HTMLElement>()
let fallbackOpener: HTMLElement | null = null
let returnFocusOnDismiss = false
const router = inject(routerKey, null)
const originRoute = router?.currentRoute.value
const otherDialogsAtOpen = new WeakSet<HTMLElement>()
const modalSelector = 'dialog[open], [aria-modal="true"]'
const focusable = 'button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), textarea:not(:disabled)'
function keydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && !event.defaultPrevented) {
    event.preventDefault()
    event.stopPropagation()
    if (!saving.value) close()
  }
  if (event.key !== 'Tab') return
  const items = Array.from(layer.value?.querySelectorAll<HTMLElement>(focusable) ?? [])
    .filter(item => item.getClientRects().length)
  const first = items[0]
  const last = items[items.length - 1]
  if (!first || !last) return
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}
const matches = ref<Dossier[]>([])
const target = ref(props.request.dossier?.id ?? '')
function close() {
  if (createdId.value) emit('saved', createdId.value)
  else {
    returnFocusOnDismiss = true
    emit('close')
  }
}
const draftLoading = ref(false)
const listLoading = ref(false)
const saving = ref(false)
const draftError = ref(false)
const failure = ref(false)
const saveFailure = ref<DossierFailure['error']>()
const saveErrors = {
  INVALID_INPUT: ['请检查档案字段的内容、长度和数量。', 'Check the dossier fields, lengths, and item counts.', '請檢查檔案欄位的內容、長度和數量。', '档案の入力内容、長さ、項目数を確認してください。'],
  NOT_FOUND: ['档案或所选资源已不存在。', 'The dossier or a selected resource no longer exists.', '檔案或所選資源已不存在。', '档案または選択した素材が見つかりません。'],
  SOURCE_UNAVAILABLE: ['资源库暂时无法访问，请重试。', 'The library is unavailable. Please retry.', '資源庫暫時無法存取，請重試。', 'ライブラリにアクセスできません。もう一度お試しください。'],
  UNAUTHORIZED: ['当前窗口无权保存档案。', 'This window cannot save dossiers.', '目前視窗無權儲存檔案。', 'このウィンドウでは档案を保存できません。'],
  DISGUISE_ACTIVE: ['请退出伪装模式后保存。', 'Exit disguise mode to save.', '請退出偽裝模式後儲存。', '偽装モードを終了してから保存してください。'],
} as const
const saveErrorText = computed(() => {
  const error = saveFailure.value
  if (!error) return ''
  if (error === 'DOSSIERS_UNAVAILABLE') return t('failure')
  const locale = i18n.global.locale.value
  const index = locale === 'en' ? 1 : locale === 'zh-TW' ? 2 : locale === 'ja' ? 3 : 0
  return saveErrors[error]?.[index] ?? t('failure')
})
const slots = ['avatarSource', 'bannerSource'] as const
type ArtworkSlot = typeof slots[number]

function applyInput(input: DossierInput) {
  const attributes = input.attributes?.map(row => ({ ...row })) ?? []
  form.value = { ...input, attributes: attributes.length || editing.value ? attributes : studioAttributeTemplate(input.kind) }
  aliases.value = input.aliases?.join(', ') ?? ''
  tags.value = input.tags?.join(', ') ?? ''
  keyword.value = input.rules?.find(rule => rule.ruleKind === 'keyword')?.keyword ?? ''
}
function combineCandidates(items: FacetResourceItem[]) {
  return Array.from(new Map(items.map(item => [item.resourceType + ':' + item.resourceId, item])).values())
}
function changeKind(value: string) {
  const kind = value as DossierInput['kind']
  const previous = studioAttributeTemplate(form.value.kind)
  const attributes = form.value.attributes ?? []
  form.value.kind = kind
  if (editing.value) return
  const retained = attributes.filter(row => row.value.trim() || !previous.some(slot => slot.label === row.label))
  form.value.attributes = [...retained, ...studioAttributeTemplate(kind).filter(slot => !retained.some(row => row.label === slot.label))]
}
async function loadDraft() {
  draftError.value = false
  const api = window.electronAPI?.dossiers
  if (!api || !canOpenDossierStudio()) return
  const dossier = props.request.dossier
  const facet = props.request.facet
  if (editing.value && dossier) {
    const { kind, title, subtitle, avatarSource, bannerSource, aliases, tags, attributes, bioText, rules, rating, pinned, relatedDossierIds } = dossier
    applyInput({ kind, title, subtitle, avatarSource, bannerSource, aliases, tags, attributes, bioText, rules, rating, pinned, relatedDossierIds })
    const explicit = [dossier.avatarResource, dossier.bannerResource].filter((item): item is FacetResourceItem => Boolean(item))
    candidates.value = combineCandidates(explicit)
    if (!api.resources) return
    draftLoading.value = true
    try {
      const response = await api.resources(dossier.id, { limit: 40 })
      if (!isCurrent()) return
      if (!response.success) {
        draftError.value = true
        return
      }
      candidates.value = combineCandidates([...explicit, ...response.items.filter(item => item.coverPath && item.entityKind !== 'folder')])
    } catch {
      if (isCurrent()) draftError.value = true
    } finally {
      if (isCurrent()) draftLoading.value = false
    }
    return
  }
  if (facet) {
    applyInput({
      kind: facet.dimension === 'series' ? 'work' : facet.dimension,
      title: facet.label,
      rules: [{ ruleKind: 'facet', dimension: facet.dimension, canonical: facet.canonical }],
    })
  }
  if (!entities.value.length) return
  draftLoading.value = true
  try {
    const response = await api.draftFromResources(entities.value)
    if (!isCurrent()) return
    if (!response.success) {
      draftError.value = true
      return
    }
    applyInput(response.draft.input)
    candidates.value = response.draft.candidates
  } catch {
    if (isCurrent()) draftError.value = true
  } finally {
    if (isCurrent()) draftLoading.value = false
  }
}
onMounted(() => {
  const active = document.activeElement
  if (active instanceof HTMLElement && active !== document.body && !active.closest('.fun-context-menu')) {
    fallbackOpener = active
  }
  for (const dialog of document.querySelectorAll<HTMLElement>(modalSelector)) {
    if (!layer.value?.contains(dialog) && isDossierFocusVisible(dialog)) otherDialogsAtOpen.add(dialog)
  }
  layer.value?.querySelector<HTMLElement>(focusable)?.focus()
  void loadDraft()
})
onBeforeUnmount(() => {
  mounted = false
  if (ownedCoverRequest && unifiedCoverStudioRequest.value === ownedCoverRequest) unifiedCoverStudioRequest.value = null
  if (!returnFocusOnDismiss) return
  const active = document.activeElement
  if (active !== document.body && !layer.value?.contains(active)) return
  void nextTick(() => {
    if (dossierStudioRequest.value || router?.currentRoute.value !== originRoute ||
        document.activeElement !== document.body || !canOpenDossierStudio()) return
    const hasNewDialog = Array.from(document.querySelectorAll<HTMLElement>(modalSelector))
      .some(dialog => !otherDialogsAtOpen.has(dialog) && isDossierFocusVisible(dialog))
    if (hasNewDialog) return
    if (initialRequest.returnFocus) initialRequest.returnFocus()
    else if (fallbackOpener && isDossierFocusVisible(fallbackOpener)) fallbackOpener.focus({ preventScroll: true })
  })
})

watch([query, mode], () => { offset.value = 0; matches.value = []; total.value = 0; target.value = '' }, { flush: 'sync' })
watch([query, mode, offset], async ([value, active, start], _, cleanup) => {
  const api = window.electronAPI?.dossiers
  if (!api || !canOpenDossierStudio()) return
  let current = true
  cleanup(() => { current = false })
  listLoading.value = true
  failure.value = false
  try {
    const response = await api.list({ query: value.trim(), offset: start, limit })
    if (!current || !isCurrent()) return
    if (!response.success) {
      failure.value = true
      return
    }
    matches.value = start ? [...matches.value, ...response.items] : response.items
    total.value = response.total
    if (!target.value && active === 'attach') {
      target.value = matches.value.find(item => item.id === props.request.dossier?.id)?.id ?? ''
    }
  } catch {
    if (current && isCurrent()) failure.value = true
  } finally {
    if (current && isCurrent()) listLoading.value = false
  }
}, { immediate: true })

const split = (value: string) => value.split(/[,，、\n]+/u).map(part => part.trim()).filter(Boolean)
function choose(slot: ArtworkSlot, item: FacetResourceItem) {
  form.value[slot] = { resourceType: item.resourceType, resourceId: item.resourceId, cropPosition: '50% 50%' }
}
function sameArtwork(source: DossierArtworkSource | null | undefined, item: FacetResourceItem) {
  return source?.resourceId === item.resourceId && source.resourceType === item.resourceType
}
function focus(slot: ArtworkSlot, axis: number) {
  return parseFloat(form.value[slot]?.cropPosition?.split(' ')[axis] ?? '50')
}
function adjust(slot: ArtworkSlot, axis: number, event: Event) {
  const source = form.value[slot]
  if (!source) return
  const value = (event.target as HTMLInputElement).value
  const position = [focus(slot, 0), focus(slot, 1)].map((current, index) => index === axis ? value : current)
  form.value[slot] = { ...source, cropPosition: position.map(part => part + '%').join(' ') }
}
function coverPath(slot: ArtworkSlot) {
  return candidates.value.find(item => sameArtwork(form.value[slot], item))?.coverPath
}
const StudioThumbnail = defineComponent({
  props: { source: { type: String, required: true } },
  setup(props) {
    const { url, revision } = useResolvedCoverSource(() => props.source)
    const brokenRevision = ref(-1)
    return () => {
      const currentRevision = revision.value
      if (!url.value || brokenRevision.value === currentRevision) return null
      return h('img', {
        key: currentRevision,
        class: 'dossier-studio__thumbnail',
        src: url.value,
        alt: '',
        loading: 'lazy',
        draggable: false,
        onError: () => { brokenRevision.value = currentRevision },
      })
    }
  },
})
const portrait = useDossierArtwork('dossier_avatar', artworkId, () => coverPath('avatarSource'), () => form.value.avatarSource?.cropPosition)
const banner = useDossierArtwork('dossier_banner', artworkId, () => coverPath('bannerSource'), () => form.value.bannerSource?.cropPosition)
const { url: avatarUrl, position: avatarPosition } = portrait
const { url: bannerUrl, position: bannerPosition } = banner
function openArtwork(slot: ArtworkSlot, id: string) {
  if (!isCurrent() || !canOpenCoverStudio()) return
  const isPortrait = slot === 'avatarSource'
  openUnifiedCoverStudio(dossierCoverTarget(isPortrait ? 'dossier_avatar' : 'dossier_banner', id), {
    label: t(isPortrait ? 'changeAvatar' : 'changeBanner'),
    defaultSrc: (isPortrait ? portrait : banner).defaultUrl.value ?? undefined,
  })
  ownedCoverRequest = unifiedCoverStudioRequest.value
}
function changeArtwork(slot: ArtworkSlot) {
  if (!canOpenCoverStudio()) return
  if (artworkId.value) openArtwork(slot, artworkId.value)
  else void save(slot)
}
function selectedRules(): DossierInput['rules'] {
  if (!rulesEnabled.value) return []
  const rules = (form.value.rules ?? []).map(rule => ({ ...rule }))
  const index = rules.findIndex(rule => rule.ruleKind === 'keyword')
  const value = keyword.value.trim()
  if (index >= 0) {
    if (value) rules[index] = { ruleKind: 'keyword', keyword: value }
    else rules.splice(index, 1)
  } else if (value) rules.push({ ruleKind: 'keyword', keyword: value })
  return rules
}
const canSave = computed(() => !saving.value && (mode.value === 'attach'
  ? !listLoading.value && Boolean(target.value && entities.value.length)
  : !draftLoading.value && !draftError.value && Boolean(form.value.title.trim())))
async function save(openSlot?: ArtworkSlot) {
  const api = window.electronAPI?.dossiers
  if (!api || !canSave.value || !canOpenDossierStudio()) return
  const links = entities.value.map(entity => ({ ...entity, role: role.value }))
  saving.value = true
  saveFailure.value = undefined
  try {
    if (mode.value === 'attach') {
      const id = target.value
      const result = await api.attach(id, links)
      if (!isCurrent()) return
      if (result.success === false) saveFailure.value = result.error
      else emit('saved', id)
      return
    }
    // Each nested value must be plain data before crossing the Electron bridge.
    const input: DossierInput = {
      ...form.value, title: form.value.title.trim(),
      aliases: split(aliases.value), tags: split(tags.value),
      rules: selectedRules(),
      attributes: form.value.attributes?.filter(row => row.label.trim() && row.value.trim()).map(row => ({ ...row })),
      relatedDossierIds: form.value.relatedDossierIds && [...form.value.relatedDossierIds],
      avatarSource: form.value.avatarSource ? { ...form.value.avatarSource } : form.value.avatarSource,
      bannerSource: form.value.bannerSource ? { ...form.value.bannerSource } : form.value.bannerSource,
    }
    const existingId = artworkId.value
    const result = existingId
      ? await api.update(existingId, input)
      : await api.create({ ...input, entities: links })
    if (result.success && !existingId) emitRendererEvent('dossier-created', undefined)
    if (!isCurrent()) return
    if (result.success === false) saveFailure.value = result.error
    else if (openSlot) {
      createdId.value = result.item.id
      openArtwork(openSlot, result.item.id)
    } else emit('saved', result.item.id)
  } catch {
    if (isCurrent()) saveFailure.value = 'DOSSIERS_UNAVAILABLE'
  } finally {
    if (isCurrent()) saving.value = false
  }
}
</script>

<template>
  <Teleport to="body">
  <div ref="layer" class="dossier-studio-layer" @keydown="keydown">
  <AppModal :model-value="true" :title="t(editing ? 'edit' : 'studio')" max-width="58rem"
    :close-label="i18n.global.t('common.close')" :close-disabled="saving" @update:model-value="close">
    <div role="dialog" aria-modal="true" :aria-label="t('studio')" class="dossier-studio">
      <AppSegmentedControl v-if="!editing && entities.length" :model-value="mode"
        :options="modes.map(value => ({ value, label: t(value), disabled: saving }))"
        :aria-label="t('studio')" pressed @update:model-value="mode = $event; failure = false; saveFailure = undefined" />
      <label v-if="entities.length" :for="roleId">{{ t('role') }}
        <AppSelect :id="roleId" :model-value="role" :disabled="saving"
          :options="roles.map(value => ({ value, label: t(value) }))"
          @update:model-value="role = $event as DossierRole" />
      </label>
      <p v-if="saveErrorText" role="alert">{{ saveErrorText }}</p>
      <p v-else-if="failure || (draftError && mode === 'create')" role="alert">{{ t('failure') }}
        <button v-if="draftError && mode === 'create'" type="button" @click="loadDraft">{{ i18n.global.t('categories.discovery.retry') }}</button>
      </p>
      <div v-if="mode === 'attach'" class="dossier-studio__fields">
        <label>{{ t('search') }}<input v-model="query" type="search" :disabled="saving" /></label>
        <p v-if="listLoading" role="status">{{ t('loading') }}</p>
        <p v-else-if="!matches.length && !failure">{{ t('empty') }}</p>
        <label v-for="dossier in matches" :key="dossier.id" class="dossier-studio__choice">
          <input v-model="target" type="radio" name="dossier-target" :value="dossier.id" :disabled="saving" />
          <span>{{ dossier.title }} <small v-if="dossier.subtitle">{{ dossier.subtitle }}</small></span>
        </label>
        <button v-if="matches.length < total" type="button" :disabled="listLoading || saving" @click="offset += limit">{{ t('more') }}</button>
      </div>
      <p v-else-if="draftLoading" role="status">{{ t('loading') }}</p>
      <div v-else-if="!draftError" class="dossier-studio__layout">
        <section class="dossier-studio__art">
          <div class="dossier-studio__preview">
            <img v-if="bannerUrl" :src="bannerUrl" alt="" :style="{ objectPosition: bannerPosition }" />
            <div class="dossier-studio__portrait">
              <img v-if="avatarUrl" :src="avatarUrl" alt="" :style="{ objectPosition: avatarPosition }" />
              <span v-else>{{ form.title.trim().slice(0, 1) }}</span>
            </div>
            <strong>{{ form.title || t(form.kind) }}</strong>
            <small v-if="form.subtitle">{{ form.subtitle }}</small>
          </div>
          <fieldset v-for="slot in slots" v-show="artworkAvailable || candidates.length || form[slot]" :key="slot" :disabled="saving">
            <legend>{{ t(slot === 'avatarSource' ? 'avatar' : 'banner') }}</legend>
            <button v-if="artworkAvailable" type="button" :disabled="!artworkId && !canSave" @click="changeArtwork(slot)">
              {{ t(slot === 'avatarSource' ? (artworkId ? 'changeAvatar' : 'saveAndChangeAvatar') : (artworkId ? 'changeBanner' : 'saveAndChangeBanner')) }}
            </button>
            <div class="dossier-studio__options">
              <button v-for="item in candidates" :key="item.resourceType + ':' + item.resourceId" type="button"
                :aria-pressed="sameArtwork(form[slot], item)" @click="choose(slot, item)">
                <StudioThumbnail v-if="item.coverPath" :source="item.coverPath" />
                <span>{{ item.name }}</span>
              </button>
            </div>
            <label v-if="form[slot]">{{ t('focusX') }}<input type="range" :value="focus(slot, 0)" @input="adjust(slot, 0, $event)" /></label>
            <label v-if="form[slot]">{{ t('focusY') }}<input type="range" :value="focus(slot, 1)" @input="adjust(slot, 1, $event)" /></label>
          </fieldset>
        </section>
        <form id="dossier-studio-form" class="dossier-studio__fields" @submit.prevent="save()">
          <fieldset :disabled="saving">
            <label :for="kindId">{{ t('type') }}
              <AppSelect :id="kindId" :model-value="form.kind" :disabled="saving"
                :options="kinds.map(value => ({ value, label: t(value) }))" @update:model-value="changeKind" />
            </label>
            <label>{{ t('title') }}<input v-model="form.title" required /></label>
            <label>{{ t('subtitle') }}<input v-model="form.subtitle" /></label>
            <label>{{ t('aliases') }}<textarea v-model="aliases" rows="2" /></label>
            <label>{{ t('tags') }}<textarea v-model="tags" rows="2" /></label>
            <label>{{ t('bio') }}<textarea v-model="form.bioText" rows="4" /></label>
            <fieldset>
              <legend>{{ t('attributes') }}</legend>
              <div v-for="(row, index) in form.attributes" :key="index" class="dossier-studio__attribute">
                <input v-model="row.label" :aria-label="t('label')" :placeholder="t('label')" />
                <input v-model="row.value" :aria-label="t('value')" :placeholder="t('value')" />
                <button type="button" @click="form.attributes?.splice(index, 1)">{{ t('remove') }}</button>
              </div>
              <AppButton variant="soft" :disabled="saving" @click="form.attributes?.push({ label: '', value: '' })">{{ t('add') }}</AppButton>
            </fieldset>
            <label :for="ratingId">{{ t('rating') }}
              <AppSelect :id="ratingId" :model-value="form.rating ?? 0" :options="ratingOptions"
                :disabled="saving" @update:model-value="form.rating = Number($event)" />
            </label>
            <fieldset>
              <legend>{{ t('related') }}</legend>
              <label>{{ t('search') }}<input v-model="query" type="search" /></label>
              <label v-for="dossier in matches.filter(item => item.id !== request.dossier?.id)" :key="dossier.id" class="dossier-studio__choice">
                <input type="checkbox" :checked="form.relatedDossierIds?.includes(dossier.id)"
                  @change="form.relatedDossierIds = ($event.target as HTMLInputElement).checked
                    ? [...(form.relatedDossierIds ?? []), dossier.id]
                    : form.relatedDossierIds?.filter(id => id !== dossier.id)" />
                {{ dossier.title }}
              </label>
              <button v-if="matches.length < total" type="button" :disabled="listLoading" @click="offset += limit">{{ t('more') }}</button>
            </fieldset>
            <label class="dossier-studio__choice"><input v-model="rulesEnabled" type="checkbox" />{{ t('auto') }}</label>
            <label v-if="rulesEnabled">{{ t('keyword') }}<input v-model="keyword" maxlength="200" /></label>
          </fieldset>
        </form>
      </div>
    </div>
    <template #footer>
      <AppButton variant="soft" :disabled="saving" @click="close">{{ i18n.global.t('common.cancel') }}</AppButton>
      <AppButton class="dossier-studio__submit" type="primary" variant="solid" :disabled="!canSave" @click="save()">{{ t(mode === 'attach' ? 'attach' : 'save') }}</AppButton>
    </template>
  </AppModal>
  </div>
  </Teleport>
</template>

<style scoped>
.dossier-studio-layer :deep(.fun-modal__overlay) { z-index: 3200; }
/* The lists are teleported to body and must sit above this overlay. */
:global(.fun-select__popup[aria-labelledby^="dossier-studio-select-"]) { z-index: 3201; }
.dossier-studio { display: grid; gap: 14px; }
.dossier-studio__layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr); gap: 20px; }
.dossier-studio__options button { display: flex; gap: 6px; align-items: center; }
.dossier-studio__thumbnail { width: 30px; height: 38px; flex: none; object-fit: cover; }
.dossier-studio__options { display: flex; flex-wrap: wrap; gap: 6px; }
.dossier-studio__preview { position: relative; isolation: isolate; display: grid; justify-items: center; gap: 8px; padding: 16px; border-radius: var(--radius-lg); background: var(--color-primary-soft); text-align: center; overflow: hidden; }
.dossier-studio__preview > img { position: absolute; inset: 0; z-index: -2; width: 100%; height: 100%; object-fit: cover; }
.dossier-studio__preview::before { content: ''; position: absolute; inset: 0; z-index: -1; background: linear-gradient(transparent, var(--bg-popover) 90%); }
.dossier-studio__portrait { width: min(70%, 160px); aspect-ratio: 3 / 4; display: grid; place-items: center; border: 1px solid var(--border-color); border-radius: var(--radius-md); overflow: hidden; background: var(--bg-popover); color: var(--color-primary); font-size: var(--font-size-2xl); }
.dossier-studio__portrait img { width: 100%; height: 100%; object-fit: cover; }
.dossier-studio fieldset { min-width: 0; border: 0; padding: 0; margin: 8px 0; }
.dossier-studio__fields, .dossier-studio__fields > fieldset { display: grid; gap: 10px; }
.dossier-studio label { display: grid; gap: 4px; }
.dossier-studio .dossier-studio__choice { display: flex; align-items: center; gap: 8px; }
.dossier-studio__choice > input[type="radio"] { flex-shrink: 0; }
.dossier-studio__choice > span { min-inline-size: 0; overflow-wrap: anywhere; }
.dossier-studio__attribute { display: grid; grid-template-columns: 1fr 1fr auto; gap: 5px; margin-bottom: 5px; }
/* Native fields and the remaining bespoke artwork and form buttons. */
.dossier-studio :is(input, textarea, button:not([class])) { min-width: 0; color: inherit; background: var(--bg-popover); border: 1px solid var(--border-color); border-radius: var(--radius-sm); padding: 6px 8px; font: inherit; }
.dossier-studio__options [aria-pressed="true"] { background: var(--color-primary); color: var(--action-primary-fg, var(--text-inverse)); }
.dossier-studio :is(input, textarea, button:not([class])):focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
@media (max-width: 640px) { .dossier-studio__layout { grid-template-columns: 1fr; } }
</style>
