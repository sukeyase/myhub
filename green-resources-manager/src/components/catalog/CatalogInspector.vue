<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import AppButton from '../common/AppButton.vue'
import {
  catalogKey, catalogStatus, catalogTerms, catalogType,
  type CatalogAction, type CatalogItem, type CatalogRef, type CatalogResult,
  type DuplicateGroup, type Monitor, type Progress, type Relation, type Suggestion,
} from '../../services/catalogClient'
import { isFavoritableResourceType } from '../../utils/favoriteStatus'

const props = defineProps<{
  selected: CatalogItem[]
  busy: boolean
  request: <A extends CatalogAction>(action: A, input?: Record<string, unknown>) => Promise<CatalogResult<A> | undefined>
  refresh: () => Promise<void>
  tagsCommitted: (refs: CatalogRef[]) => Promise<void>
  favorite: (item: CatalogItem) => Promise<void>
}>()

const locks = {
  name: '名称', title: '标题', author: '作者', authors: '作者列表', artist: '艺术家',
  developer: '开发商', developers: '开发商列表', series: '系列', seriesName: '系列名称',
  format: '格式', source: '来源', sourceName: '来源名称', description: '描述', summary: '摘要', tags: '标签',
}
const relationKinds: Record<string, string> = {
  work: '作品', episode: '分集', version: '版本', soundtrack: '原声', game: '游戏',
  dlc: '扩展内容', guide: '攻略', screenshot: '截图',
}
const active = computed(() => props.selected[0])
const selectedRefs = computed(() => props.selected.map(item => item.ref))
const selectedKey = computed(() => selectedRefs.value.map(catalogKey).join('\n'))
const addTags = ref('')
const removeTags = ref('')
const relationKind = ref('work')
const relationTarget = ref('')
const lockField = ref<keyof typeof locks>('tags')
const relations = ref<Relation[] | null>(null)
const suggestions = ref<Suggestion[] | null>(null)
const progress = ref<Progress[] | null>(null)
const monitors = ref<Monitor[] | null>(null)
const health = ref<(CatalogRef & { status: string })[] | null>(null)
const duplicates = ref<DuplicateGroup[] | null>(null)
const candidateRefs = ref<CatalogRef[]>([])
const skipped = ref(0)
const status = ref('')
const scanning = ref(false)
const cancelling = ref(false)

watch(selectedKey, () => {
  relationTarget.value = ''
  relations.value = null
  suggestions.value = null
  health.value = null
  duplicates.value = null
  candidateRefs.value = []
  status.value = ''
})

function label(ref: CatalogRef) {
  return props.selected.find(item => catalogKey(item.ref) === catalogKey(ref))?.name || catalogType(ref.resourceType)
}

async function batchTags() {
  const refs = selectedRefs.value
  const result = await props.request('batchTags', {
    refs, addTags: catalogTerms(addTags.value), removeTags: catalogTerms(removeTags.value),
  })
  if (result?.ok) {
    await props.refresh()
    if (result.changed > 0) await props.tagsCommitted(refs)
    status.value = `已更新 ${result.changed} 项标签。`
  }
}
async function setLock() {
  const item = active.value
  if (!item) return
  const locked = !item.lockedFields.includes(lockField.value)
  const result = await props.request('setLock', { ref: item.ref, field: lockField.value, locked })
  if (result?.ok) {
    item.lockedFields = result.lockedFields
    status.value = locked ? '字段已锁定。' : '字段已解锁。'
  }
}
async function loadRelations() {
  const item = active.value
  if (!item) return
  const result = await props.request('relations', { ref: item.ref })
  if (result?.ok && item === active.value) relations.value = result.items
}
async function editRelation(relation?: Relation) {
  const item = active.value
  const target = relation?.ref ?? props.selected.slice(1).find(entry => catalogKey(entry.ref) === relationTarget.value)?.ref
  if (!item || !target) return
  const [origin, end] = relation?.direction === 'incoming' ? [target, item.ref] : [item.ref, target]
  const result = await props.request(relation ? 'unlink' : 'link', {
    ref: origin, target: end, kind: relation?.kind ?? relationKind.value,
  })
  if (result?.ok) await loadRelations()
}
async function loadSuggestions() {
  const item = active.value
  const result = await props.request('suggestions', item ? { ref: item.ref } : {})
  if (result?.ok && active.value === item) suggestions.value = result.items
}
async function feedback(item: Suggestion, value: 'more' | 'less' | 'reset') {
  const result = await props.request('feedback', { ref: item.ref, value })
  if (result?.ok) {
    await loadSuggestions()
    status.value = '已更新推荐反馈。'
  }
}
async function loadProgress() {
  const result = await props.request('continue')
  if (result?.ok) progress.value = result.items
}
async function loadMonitors() {
  const result = await props.request('monitorStatus')
  if (result?.ok) monitors.value = result.monitors
}
onMounted(loadMonitors)

async function monitorAction(action: 'monitorStart' | 'rescan' | 'monitorStop', monitorId?: string) {
  scanning.value = action === 'rescan'
  try {
    const result = await props.request(action, monitorId ? { monitorId } : {})
    if (result?.ok) {
      await loadMonitors()
      status.value = catalogStatus(result.status)
    }
  } finally { scanning.value = false }
}
async function inspect(action: 'health' | 'duplicates', confirmContent = false) {
  const refs = confirmContent ? candidateRefs.value : selectedRefs.value
  if (!refs.length) return
  scanning.value = true
  try {
    if (action === 'health') {
      const result = await props.request(action, { refs })
      if (result?.ok) {
        if (result.status === 'complete') {
          health.value = result.items
          await props.refresh()
        }
        status.value = catalogStatus(result.status)
      }
    } else {
      const result = await props.request(action, confirmContent ? { refs, confirmContent: true } : { refs })
      if (result?.ok) {
        if (result.status === 'complete') {
          duplicates.value = result.groups
          candidateRefs.value = confirmContent ? [] : result.groups
            .filter(group => group.status === 'candidate')
            .flatMap(group => group.items)
          skipped.value = result.skipped
        }
        status.value = catalogStatus(result.status)
      }
    }
  } finally { scanning.value = false }
}
async function cancel() {
  cancelling.value = true
  try {
    const result = await props.request('cancelScan')
    if (result?.ok) status.value = '已请求取消。'
  } finally { cancelling.value = false }
}

function progressLabel(item: Progress) {
  return item.duration && item.duration > 0
    ? `${Math.round(item.position / item.duration * 100)}%`
    : '已记录进度'
}
</script>

<template>
  <aside class="catalog-inspector" aria-label="资源整理操作">
    <section class="catalog-panel">
      <h4>已选 {{ selected.length }} 项</h4>
      <p v-if="!active">勾选资源后可以编辑标签、检查文件或建立关系。</p>
      <p v-else>{{ active.name || catalogType(active.ref.resourceType) }}</p>
      <AppButton v-if="active && isFavoritableResourceType(active.ref.resourceType)" size="sm"
        data-testid="catalog-favorite" :disabled="busy" @click="favorite(active)">
        {{ active.favorite ? '取消收藏' : '收藏' }}
      </AppButton>
    </section>

    <details class="catalog-panel">
      <summary>标签与字段锁</summary>
      <div class="catalog-fields">
        <label>添加标签<input v-model="addTags" placeholder="以逗号分隔" /></label>
        <label>移除标签<input v-model="removeTags" placeholder="以逗号分隔" /></label>
      </div>
      <div class="catalog-controls">
        <AppButton size="sm" data-testid="catalog-batch-tags"
          :disabled="busy || !selected.length || !(catalogTerms(addTags).length || catalogTerms(removeTags).length)"
          @click="batchTags">应用到已选资源</AppButton>
      </div>
      <div v-if="active" class="catalog-controls">
        <label>首项字段
          <select v-model="lockField">
            <option v-for="(name, key) in locks" :key="key" :value="key">{{ name }}</option>
          </select>
        </label>
        <AppButton size="sm" :disabled="busy" @click="setLock">{{ active.lockedFields.includes(lockField) ? '解除锁定' : '锁定' }}</AppButton>
      </div>
    </details>

    <details class="catalog-panel">
      <summary>资源关系</summary>
      <p>以首项为起点，勾选其他资源后可添加关系。</p>
      <div class="catalog-controls">
        <AppButton size="sm" :disabled="busy || !active" @click="loadRelations">读取关系</AppButton>
        <label>关系类型
          <select v-model="relationKind">
            <option v-for="(name, key) in relationKinds" :key="key" :value="key">{{ name }}</option>
          </select>
        </label>
        <label>目标资源
          <select v-model="relationTarget">
            <option value="">选择目标</option>
            <option v-for="item in selected.slice(1)" :key="catalogKey(item.ref)" :value="catalogKey(item.ref)">{{ item.name || catalogType(item.ref.resourceType) }}</option>
          </select>
        </label>
        <AppButton size="sm" :disabled="busy || !relationTarget" @click="editRelation()">添加关系</AppButton>
      </div>
      <p v-if="relations && !relations.length">暂无关联资源。</p>
      <ul v-if="relations?.length">
        <li v-for="item in relations" :key="JSON.stringify([catalogKey(item.ref), item.kind, item.direction])">
          {{ item.name || catalogType(item.ref.resourceType) }} · {{ relationKinds[item.kind] }} · {{ item.direction === 'incoming' ? '指向首项' : '由首项指向' }}
          <AppButton size="sm" :disabled="busy" @click="editRelation(item)">移除关系</AppButton>
        </li>
      </ul>
    </details>

    <details class="catalog-panel">
      <summary>继续进度与推荐</summary>
      <div class="catalog-controls">
        <AppButton size="sm" :disabled="busy" @click="loadProgress">读取进度</AppButton>
        <AppButton size="sm" :disabled="busy" @click="loadSuggestions">{{ active ? '查看首项相关推荐' : '查看资料库推荐' }}</AppButton>
      </div>
      <p v-if="progress && !progress.length">暂无可继续的进度。</p>
      <ul v-if="progress?.length">
        <li v-for="item in progress" :key="catalogKey(item.ref)">{{ item.name || catalogType(item.ref.resourceType) }} · {{ progressLabel(item) }}</li>
      </ul>
      <p v-if="suggestions && !suggestions.length">暂无推荐资源。</p>
      <ul v-if="suggestions?.length">
        <li v-for="item in suggestions" :key="catalogKey(item.ref)">
          <strong>{{ item.name || catalogType(item.ref.resourceType) }}</strong>
          <p>{{ item.reasons.map(reason => reason.detail).filter(Boolean).join('；') || '基于资料库中的相关活动' }}</p>
          <div class="catalog-controls">
            <AppButton size="sm" :disabled="busy" @click="feedback(item, 'more')">多推荐</AppButton>
            <AppButton size="sm" :disabled="busy" @click="feedback(item, 'less')">少推荐</AppButton>
            <AppButton size="sm" :disabled="busy" @click="feedback(item, 'reset')">重置反馈</AppButton>
          </div>
        </li>
      </ul>
    </details>

    <details class="catalog-panel">
      <summary>健康检查与查重</summary>
      <div class="catalog-controls">
        <AppButton size="sm" :disabled="busy || !selected.length" @click="inspect('health')">检查已选文件</AppButton>
        <AppButton size="sm" data-testid="catalog-duplicates" :disabled="busy || !selected.length" @click="inspect('duplicates')">找同尺寸候选</AppButton>
      </div>
      <p v-if="!selected.length">先勾选要检查的资源。</p>
      <p v-if="health && !health.length">没有可检查的文件。</p>
      <ul v-if="health?.length">
        <li v-for="item in health" :key="catalogKey(item)">{{ label(item) }} · {{ catalogStatus(item.status) }}</li>
      </ul>
      <p v-if="duplicates && !duplicates.length">没有找到同组文件。</p>
      <ul v-if="duplicates?.length">
        <li v-for="group in duplicates" :key="group.items.map(catalogKey).join('\n')">
          {{ catalogStatus(group.status) }} · {{ group.items.map(label).join('、') }}
        </li>
      </ul>
      <p v-if="skipped && duplicates">跳过 {{ skipped }} 项。</p>
      <template v-if="candidateRefs.length">
        <p>同尺寸文件仍需比较内容。继续后将由系统窗口再次确认。</p>
        <AppButton size="sm" data-testid="catalog-confirm-duplicates" :disabled="busy" @click="inspect('duplicates', true)">核对候选内容</AppButton>
      </template>
    </details>

    <details class="catalog-panel">
      <summary>目录监视<template v-if="monitors?.length"> · {{ monitors.length }} 个目录</template></summary>
      <p>关闭整理面板后监视仍继续，可在这里停止。</p>
      <div class="catalog-controls">
        <AppButton size="sm" data-testid="catalog-monitor-start" :disabled="busy" @click="monitorAction('monitorStart')">选择目录</AppButton>
        <AppButton size="sm" :disabled="busy" @click="loadMonitors">刷新状态</AppButton>
      </div>
      <p v-if="monitors && !monitors.length">暂无监视中的目录。</p>
      <ul v-if="monitors?.length">
        <li v-for="(monitor, index) in monitors" :key="monitor.monitorId">
          <p>目录 {{ index + 1 }} · {{ catalogStatus(monitor.status) }}</p>
          <p v-if="monitor.counts">文件 {{ monitor.counts.files }} · 新增 {{ monitor.counts.added }} · 变更 {{ monitor.counts.changed }} · 移除 {{ monitor.counts.removed }}</p>
          <div class="catalog-controls">
            <AppButton size="sm" :disabled="busy" @click="monitorAction('rescan', monitor.monitorId)">重扫</AppButton>
            <AppButton size="sm" :disabled="busy" @click="monitorAction('monitorStop', monitor.monitorId)">停止监视</AppButton>
          </div>
        </li>
      </ul>
    </details>
    <AppButton v-if="scanning" size="sm" :disabled="cancelling" @click="cancel">取消当前扫描</AppButton>
    <p role="status" class="catalog-inspector-status">{{ status }}</p>
  </aside>
</template>

<style scoped>
.catalog-inspector { display: grid; align-content: start; gap: var(--spacing-sm); min-width: 0; }
.catalog-inspector h4 { margin: 0 0 var(--spacing-xs); }
.catalog-inspector-status { position: sticky; bottom: 0; background: var(--bg-popover); }
.catalog-inspector-status:empty { display: none; }
</style>
