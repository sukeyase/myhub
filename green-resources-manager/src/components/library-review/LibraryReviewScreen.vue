<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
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
const busy = ref(false)
const error = ref('')
const chosen = ref<string[]>([])
const confirmOpen = ref(false)
const itemKey = (item: ReviewItem) => JSON.stringify([item.type, item.id])
const groupOptions = computed(() => ([
  { value: 'directory' as const, label: '目录', disabled: busy.value },
  { value: 'type' as const, label: '类型', disabled: busy.value },
  { value: 'batch' as const, label: '导入批次', disabled: busy.value },
]))
const pageCount = computed(() => Math.max(1, Math.ceil(total.value / 25)))
let responseVersion = 0

async function load() {
  const request = ++responseVersion
  error.value = ''
  busy.value = true
  try {
    const result = await window.electronAPI?.libraryReviewList?.({
      group: group.value, page: page.value, label: selectedGroup.value,
    })
    if (request !== responseVersion) return
    if (!result?.ok) {
      error.value = '无法读取本页，请重试。'
      return
    }
    groups.value = result.groups
    items.value = result.items
    total.value = result.total
  } catch {
    if (request === responseVersion) error.value = '无法读取本页，请重试。'
  } finally {
    if (request === responseVersion) busy.value = false
  }
}

function selectGroup(label?: string) {
  chosen.value = []
  confirmOpen.value = false
  selectedGroup.value = label
  page.value = 1
  void load()
}

function movePage(offset: number) {
  chosen.value = []
  confirmOpen.value = false
  page.value += offset
  void load()
}

async function action(state: 'active' | 'skipped' | 'completed') {
  busy.value = true
  error.value = ''
  try {
    const result = await changeLibraryReview(state)
    if (result?.ok === false && result.code === 'UNCONFIRMED_RECORDS') error.value = '仍有未确认或受保护的记录。你可以继续检查，也可以跳过并保留未隔离状态。'
    else if (!result?.ok) error.value = '无法更新资料库预检状态，请重试。'
  } catch {
    error.value = '无法更新资料库预检状态，请重试。'
  } finally {
    busy.value = false
  }
}

async function confirm() {
  const selected = items.value.filter(item => chosen.value.includes(itemKey(item)))
    .map(({ id, type }) => ({ id, type }))
  if (!selected.length) return
  busy.value = true
  error.value = ''
  try {
    const result = await window.electronAPI?.libraryReviewConfirm?.({
      items: selected, acknowledged: true,
    })
    if (result?.ok) {
      chosen.value = []
      confirmOpen.value = false
      await load()
    } else error.value = '这条记录已变化或当前无法确认为普通内容。'
  } catch {
    error.value = '无法保存确认，请重试。'
  } finally {
    busy.value = false
  }
}

onMounted(() => { if (props.state === 'active') void load() })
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
          @update:model-value="group = $event; selectGroup()" />
        <AppButton v-if="selectedGroup !== undefined" :disabled="busy" @click="selectGroup()">返回分组</AppButton>
      </div>
      <section class="library-review__list" aria-label="本页旧记录" :aria-busy="busy">
        <ul v-if="selectedGroup === undefined">
          <li v-for="entry in groups" :key="entry.label">
            <AppButton :disabled="busy" @click="selectGroup(entry.label)">{{ entry.label }}（{{ entry.count }}）</AppButton>
          </li>
        </ul>
        <template v-else>
          <h2>{{ selectedGroup }}</h2>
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
        <p v-if="busy" role="status">正在处理…</p>
        <p v-else-if="total === 0">此分组没有旧记录。</p>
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
      <LibrarySourceRules @changed="selectGroup()" />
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
