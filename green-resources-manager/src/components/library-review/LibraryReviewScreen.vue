<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import AppButton from '../common/AppButton.vue'
import AppSegmentedControl from '../common/AppSegmentedControl.vue'
import LibrarySourceRules from './LibrarySourceRules.vue'
import { changeLibraryReview, type ReviewGroup, type ReviewItem } from '../../composables/useLibraryReview'

const props = defineProps<{ state: 'pending' | 'active' }>()
const group = ref<ReviewGroup>('directory')
const selectedGroup = ref<string>()
const groups = ref<{ label: string; count: number }[]>([])
const items = ref<ReviewItem[]>([])
const page = ref(1)
const total = ref(0)
const loading = ref(false)
const saving = ref(false)
const updatingRules = ref(false)
const locked = computed(() => saving.value || updatingRules.value)
const busy = computed(() => loading.value || locked.value)
const loadFailed = ref(false)
const eligible = computed(() => items.value.filter(item => item.classification === 'general' && !item.confirmed))
let groupPage = 1
const error = ref('')
const chosen = ref<string[]>([])
const confirmOpen = ref(false)
const itemKey = (item: ReviewItem) => JSON.stringify([item.type, item.id])
const groupOptions = computed(() => ([
  { value: 'directory' as const, label: '目录', disabled: locked.value },
  { value: 'type' as const, label: '类型', disabled: locked.value },
  { value: 'batch' as const, label: '导入批次', disabled: locked.value },
]))
const pageCount = computed(() => Math.max(1, Math.min(100000, Math.ceil(total.value / 25))))
let responseVersion = 0

function clearPage() {
  responseVersion++
  chosen.value = []
  confirmOpen.value = false
  error.value = ''
  loadFailed.value = false
  groups.value = []
  items.value = []
  total.value = 0
  loading.value = false
}

async function load(): Promise<void> {
  clearPage()
  const request = responseVersion
  loading.value = true
  try {
    const result = await window.electronAPI?.libraryReviewList?.({
      group: group.value, page: page.value, label: selectedGroup.value,
    })
    if (request !== responseVersion) return
    if (!result?.ok) {
      loadFailed.value = true
      return
    }
    total.value = result.total
    if (page.value > pageCount.value) {
      page.value = pageCount.value
      return load()
    }
    groups.value = result.groups
    items.value = result.items
  } catch {
    if (request === responseVersion) loadFailed.value = true
  } finally {
    if (request === responseVersion) loading.value = false
  }
}

function selectGroup(label?: string) {
  if (locked.value) return
  if (label !== undefined) groupPage = page.value
  selectedGroup.value = label
  page.value = label === undefined ? groupPage : 1
  void load()
}

function changeView(next: ReviewGroup) {
  if (locked.value) return
  group.value = next
  groupPage = 1
  selectGroup()
}

function movePage(offset: number) {
  const next = page.value + offset
  if (busy.value || next < 1 || next > pageCount.value) return
  page.value = next
  void load()
}

function ruleUpdate(pending: boolean) {
  updatingRules.value = pending
  if (pending) clearPage()
  else void load()
}

async function action(state: 'active' | 'skipped' | 'completed') {
  if (busy.value) return
  const request = responseVersion
  saving.value = true
  error.value = ''
  try {
    const result = await changeLibraryReview(state)
    if (request !== responseVersion) return
    if (result?.ok === false && result.code === 'UNCONFIRMED_RECORDS') error.value = '仍有未确认或受保护的记录。你可以继续检查，也可以跳过并保留未隔离状态。'
    else if (!result?.ok) error.value = '无法更新资料库预检状态，请重试。'
  } catch {
    if (request === responseVersion) error.value = '无法更新资料库预检状态，请重试。'
  } finally {
    if (request === responseVersion) saving.value = false
  }
}

async function confirm() {
  if (!confirmOpen.value || busy.value) return
  const request = responseVersion
  const selected = eligible.value.filter(item => chosen.value.includes(itemKey(item)))
    .map(({ id, type }) => ({ id, type }))
  if (!selected.length) return
  saving.value = true
  error.value = ''
  let message = ''
  try {
    const result = await window.electronAPI?.libraryReviewConfirm?.({
      items: selected, acknowledged: true,
    })
    if (!result?.ok) message = '这条记录已变化或当前无法确认为普通内容。'
  } catch {
    message = '无法保存确认，请重试。'
  } finally {
    if (request === responseVersion) {
      saving.value = false
      void load()
      error.value = message
    }
  }
}

watch(() => props.state, state => {
  saving.value = false
  updatingRules.value = false
  if (state === 'active') changeView('directory')
  else clearPage()
}, { immediate: true })
onBeforeUnmount(() => { responseVersion++ })
</script>

<template>
  <main class="library-review" aria-labelledby="library-review-heading">
    <h1 id="library-review-heading">旧库预检</h1>
    <p v-if="state === 'pending'">检测到旧资料库。你可以先预览并分类旧记录，也可以跳过预检。跳过后，旧记录仍处于未隔离状态。</p>
    <p v-else>通过目录、类型或导入批次检查旧记录。只有你主动确认的记录才视为普通内容。</p>
    <p>私密库写入尚未开放，预检期间暂停普通资料库和手机连接。</p>
    <template v-if="state === 'active'">
      <div class="library-review__views">
        <AppSegmentedControl :model-value="group" :options="groupOptions" aria-label="分组方式"
          @update:model-value="changeView" />
        <AppButton v-if="selectedGroup !== undefined" :disabled="locked" @click="selectGroup()">返回分组</AppButton>
      </div>
      <section class="library-review__list" aria-label="本页旧记录" :aria-busy="busy">
        <p v-if="loading || updatingRules" role="status">{{ updatingRules ? '正在更新来源规则…' : '正在读取第 ' + page + ' 页…' }}</p>
        <div v-else-if="loadFailed">
          <p role="alert">无法读取第 {{ page }} 页，请重试。</p>
          <AppButton @click="load">重试本页</AppButton>
        </div>
        <p v-else-if="!total" role="status">{{ selectedGroup === undefined ? '没有旧记录。' : '此分组没有旧记录。' }}</p>
        <ul v-else-if="selectedGroup === undefined">
          <li v-for="entry in groups" :key="entry.label">
            <AppButton :disabled="busy" @click="selectGroup(entry.label)">{{ entry.label }}（{{ entry.count }}）</AppButton>
          </li>
        </ul>
        <template v-else>
          <h2>{{ selectedGroup }}</h2>
          <div class="library-review__views">
            <span role="status">本页待确认 {{ eligible.length }} 项</span>
            <AppButton v-if="eligible.length" :disabled="busy || confirmOpen || chosen.length === eligible.length"
              @click="chosen = eligible.map(itemKey)">全选本页待确认项</AppButton>
            <AppButton v-if="chosen.length" :disabled="busy || confirmOpen" @click="chosen = []">取消选择</AppButton>
          </div>
          <ul>
            <li v-for="item in items" :key="itemKey(item)">
              <label v-if="item.classification === 'general' && !item.confirmed">
                <input v-model="chosen" type="checkbox" :value="itemKey(item)" :disabled="busy || confirmOpen" />
                {{ item.title || '无标题记录' }}
              </label>
              <template v-else>
                <span>{{ item.title || (item.classification === 'protected' ? '受保护记录' : '无标题记录') }}</span>
                <span v-if="item.confirmed">已确认普通</span>
                <span v-else-if="item.classification === 'protected'">待处理</span>
                <span v-else>待核实</span>
              </template>
            </li>
          </ul>
        </template>
        <p v-if="saving" role="status">正在处理…</p>
      </section>
      <div v-if="chosen.length" class="library-review__confirmation">
        <template v-if="confirmOpen">
          <p>确认所选 {{ chosen.length }} 条记录适合在普通资料库中显示？</p>
          <AppButton type="primary" :disabled="busy" @click="confirm">确认为普通内容</AppButton>
          <AppButton :disabled="busy" @click="confirmOpen = false">取消确认</AppButton>
        </template>
        <AppButton v-else :disabled="busy" @click="confirmOpen = true">审阅所选 {{ chosen.length }} 项</AppButton>
      </div>
      <nav v-if="pageCount > 1" aria-label="预检分页">
        <AppButton :disabled="busy || page === 1" @click="movePage(-1)">上一页</AppButton>
        <span>第 {{ page }} / {{ pageCount }} 页</span>
        <AppButton :disabled="busy || page === pageCount" @click="movePage(1)">下一页</AppButton>
      </nav>
      <LibrarySourceRules :disabled="saving" @updating="ruleUpdate" />
    </template>
    <p v-if="error" role="alert">{{ error }}</p>
    <footer>
      <AppButton v-if="state === 'pending'" type="primary" :loading="busy" @click="action('active')">开始预检</AppButton>
      <AppButton v-else type="primary" :disabled="busy" @click="action('completed')">完成预检</AppButton>
      <AppButton :disabled="busy" @click="action('skipped')">跳过并继续使用</AppButton>
    </footer>
  </main>
</template>

<style scoped>
.library-review {
  max-width: 56rem;
  margin: 0 auto;
  padding: 1rem clamp(.8rem, 3vw, 2rem);
  color: var(--text-primary);
}
.library-review h1 { margin-block-start: 0; }
.library-review__list {
  max-block-size: min(30vh, 17rem);
  overflow: auto;
  padding: .5rem .8rem;
  background: var(--bg-card);
  border-radius: var(--radius-md, 10px);
}
.library-review__views { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin-block-end: .5rem; }
.library-review ul { display: grid; gap: .4rem; margin: .4rem 0; padding-inline-start: 1.4rem; }
.library-review li > span { margin-inline-end: .65rem; }
.library-review li, .library-review h2 { overflow-wrap: anywhere; }
.library-review nav, .library-review footer, .library-review__confirmation { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; margin-block: 1rem; }
.library-review input { accent-color: var(--color-primary); }
</style>
