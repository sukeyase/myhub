<template>
  <div class="database-view">
    <div class="database-content">
      <AppPageHeader
        :title="$t('views.database.name')"
        :description="$t('views.database.description')"
        icon="database"
      >
        <template #actions>
          <div class="edit-mode-toggle">
            <FunSwitch v-model="editMode" input-id="database-edit-mode" />
            <label for="database-edit-mode" class="edit-mode-label">{{ $t('common.database.enableEditMode') }}</label>
          </div>
        </template>
      </AppPageHeader>

      <!-- 加载/错误态（AppStateBlock） -->
      <AppStateBlock v-if="loading" state="loading" :description="$t('app.loading')" />
      <AppStateBlock
        v-else-if="error"
        state="error"
        :title="error"
        icon="warning"
        illustration-semantic="error"
      />
      <template v-else>
        <nav class="table-nav" aria-label="数据库表">
          <button
            v-for="(table, index) in tables"
            :key="table.tableName"
            type="button"
            class="table-nav-item"
            :class="{ active: activeTable === table.tableName }"
            :aria-pressed="activeTable === table.tableName"
            :data-table-index="index"
            @click="activeTable = table.tableName"
          >
            {{ table.tableName }}
          </button>
        </nav>
        <div v-if="currentTable" class="database-section">
          <h3>表: {{ currentTable.tableName }}</h3>
          <div v-if="currentTable.rows && currentTable.rows.length && Object.keys(currentTable.rows[0] || {}).length > 0" class="table-wrap" tabindex="0" role="region" :aria-label="currentTable.tableName + ' 数据表'">
            <!-- 编辑模式提示 -->
            <div v-if="canEditRows" class="edit-mode-hint">
              双击单元格可编辑。编辑前请备份存档。
            </div>
            <!-- 分页组件 -->
            <FunPagination
              v-if="paginationConfig.totalPages > 1"
              :currentPage="paginationConfig.currentPage"
              :totalPages="paginationConfig.totalPages"
              :pageSize="paginationConfig.pageSize"
              :totalItems="paginationConfig.totalItems"
              itemType="条记录"
              @page-change="handlePageChange"
            />
            <FunDataTable
              :data="paginatedRows"
              class="database-data-table"
              :show-actions="canDeleteRows"
              :show-delete="canDeleteRows"
              :editable="canEditRows"
              delete-title="删除此记录"
              :default-formatter="formatCellValue"
              @delete="handleDeleteRow"
              @cell-edit="handleCellEdit"
            >
              <template #cell="{ value }">
                <VueJsonPretty v-if="jsonCells.has(value)" :data="jsonCells.get(value)" :deep="3" class="db-json-cell" />
                <template v-else>{{ formatCellValue(value) }}</template>
              </template>
            </FunDataTable>
          </div>
          <AppStateBlock v-else state="empty" :title="$t('common.database.emptyTable')" illustration-semantic="library" />
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, computed, watch } from 'vue'
import alertService from '../utils/AlertService.ts'
import confirmService from '../utils/ConfirmService.ts'
import { usePagination } from '../composables/usePagination'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import FunPagination from '../fun-ui/navigation/Pagination/FunPagination.vue'
import FunDataTable from '../fun-ui/basic/DataTable/FunDataTable.vue'
import FunSwitch from '../fun-ui/basic/Switch/FunSwitch.vue'
import VueJsonPretty from 'vue-json-pretty'
import 'vue-json-pretty/lib/styles.css'

type DatabaseRow = Record<string, unknown>
type DatabaseTable = { tableName: string; rows: DatabaseRow[] }
type JsonContainer = Record<string, unknown> | unknown[]

const loading = ref(true)
const error = ref('')
const tables = ref<DatabaseTable[]>([])
const activeTable = ref<string>('')
const editMode = ref(false)
let pendingMutation = false
let disposed = false

// 当前选中的表数据
const currentTable = computed(() =>
  tables.value.find(t => t.tableName === activeTable.value) ?? null
)

// 当前表的行数据（用于分页）
const currentTableRows = computed(() => {
  return currentTable.value?.rows || []
})

// 使用分页 composable
const paginationComposable = usePagination(
  currentTableRows,
  50, // 默认每页显示50条记录
  '条记录'
)

// 分页后的行数据
const paginatedRows = computed(() => {
  return paginationComposable.paginatedItems.value
})

// 分页配置
const paginationConfig = computed(() => {
  return paginationComposable.paginationConfig.value
})

// 处理分页变化
const handlePageChange = (pageNum: number) => {
  paginationComposable.handlePageChange(pageNum)
}

// 监听当前表变化，重置到第一页
watch(activeTable, () => {
  paginationComposable.resetToFirstPage()
})

function isJsonContainer(value: unknown): value is JsonContainer {
  return typeof value === 'object' && value !== null
}

function decodeJsonContainer(value: unknown): JsonContainer | null {
  if (typeof value !== 'string') return isJsonContainer(value) ? value : null
  if (!/^\s*[\[{]/.test(value)) return null
  try {
    const parsed: unknown = JSON.parse(value)
    return isJsonContainer(parsed) ? parsed : null
  } catch {
    return null
  }
}

const jsonCells = computed(() => {
  const cells = new Map<unknown, JsonContainer>()
  for (const row of paginatedRows.value) {
    for (const value of Object.values(row)) {
      if (cells.has(value)) continue
      const decoded = decodeJsonContainer(value)
      if (decoded) cells.set(value, decoded)
    }
  }
  return cells
})

function formatCellValue(value: unknown): string {
  const json = jsonCells.value.get(value) ?? decodeJsonContainer(value)
  return json ? JSON.stringify(json, null, 2) : String(value ?? '')
}

type CellEdit = { value: unknown } | { error: string }

function parseCellEdit(column: string, text: string, previous: unknown): CellEdit {
  if (column === 'jsonData' || isJsonContainer(previous)) {
    const parsed = decodeJsonContainer(text)
    const expectsArray = column !== 'jsonData' && Array.isArray(previous)
    if (!parsed || Array.isArray(parsed) !== expectsArray) {
      return { error: expectsArray ? '请输入有效的 JSON 数组' : '请输入有效的 JSON 对象' }
    }
    return { value: column === 'jsonData' ? text : parsed }
  }
  if (typeof previous === 'number') {
    const number = text.trim() ? Number(text) : NaN
    return Number.isFinite(number) ? { value: number } : { error: '请输入有效的数字' }
  }
  if (typeof previous === 'boolean') {
    const token = text.trim().toLowerCase()
    return token === 'true' || token === 'false'
      ? { value: token === 'true' }
      : { error: '请输入 true 或 false' }
  }
  return { value: previous === null && (text === '' || text === 'null') ? null : text }
}

const loadData = async () => {
  const api = window.electronAPI
  if (!api?.sqliteGetAllTablesData) {
    error.value = '当前环境无法访问 SQLite（请使用 Electron 运行）'
    loading.value = false
    return
  }
  try {
    const result = await api.sqliteGetAllTablesData()
    if (!result?.ok || !Array.isArray(result.tables)) {
      error.value = result?.message || '获取数据失败'
      return
    }

    tables.value = result.tables
    if (!result.tables.some(table => table.tableName === activeTable.value)) {
      activeTable.value = result.tables[0]?.tableName ?? ''
    }
    error.value = ''
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '请求异常'
  } finally {
    loading.value = false
  }
}

function isResourceTable(name: string): boolean {
  // The overview also contains profile rows, achievements and legacy page membership tables.
  return name !== 'achievements' && name !== 'pages' &&
    name !== 'settings' && name !== 'user' && !name.endsWith('_page')
}

const canDeleteRows = computed(() => editMode.value && !!currentTable.value && isResourceTable(currentTable.value.tableName))
const canEditRows = computed(() => {
  const name = currentTable.value?.tableName
  return editMode.value && !!name && (isResourceTable(name) || name === 'settings' || name === 'user')
})

function currentRowIn(table: DatabaseTable, row: DatabaseRow): boolean {
  return !disposed && currentTable.value === table && table.rows.includes(row)
}

const handleCellEdit = async (row: DatabaseRow, column: string, text: string, oldValue: unknown) => {
  const table = currentTable.value
  if (!table || !canEditRows.value || !currentRowIn(table, row) || pendingMutation) return

  if (column === 'id') {
    await alertService.error('记录 ID 用于定位现有记录，无法在数据库页修改')
    return
  }

  const parsed = parseCellEdit(column, text, oldValue)
  if ('error' in parsed) {
    await alertService.error(parsed.error, '格式错误')
    return
  }
  const oldText = formatCellValue(oldValue)
  const newText = formatCellValue(parsed.value)
  if (oldText === newText) return

  const api = window.electronAPI
  if (!api?.sqliteSaveResource) {
    await alertService.error('当前环境无法访问 SQLite 保存功能（请使用 Electron 运行）')
    return
  }

  pendingMutation = true
  try {
    const confirmed = await confirmService.confirm(
      ['确定要保存修改吗？', '', '字段: ' + column, '原值: ' + oldText, '新值: ' + newText].join('\n'),
      '确认保存',
      true,
    )
    if (!confirmed || !canEditRows.value || !currentRowIn(table, row)) return

    const original = table.tableName === 'audio' ? decodeJsonContainer(row.jsonData) : null
    const resourceType = original && 'resourceType' in original &&
      original.resourceType === 'audioFolder' ? 'audioFolder' : table.tableName
    const data: DatabaseRow = JSON.parse(JSON.stringify({ ...row, [column]: parsed.value }))
    const result = await api.sqliteSaveResource(resourceType, data)
    if (result?.ok) {
      await loadData()
      await alertService.success('已成功更新字段 "' + column + '"', '保存成功')
    } else {
      await alertService.error(result?.message || '未知错误', '保存失败')
    }
  } catch (cause) {
    await alertService.error(cause instanceof Error ? cause.message : '未知错误', '保存失败')
  } finally {
    pendingMutation = false
  }
}

const handleDeleteRow = async (row: DatabaseRow) => {
  const table = currentTable.value
  if (!table || !canDeleteRows.value || !currentRowIn(table, row) || pendingMutation) return

  const id = row.id
  if (typeof id !== 'string' || !id) {
    await alertService.error('无法删除：记录缺少 ID')
    return
  }
  const api = window.electronAPI
  if (!api?.sqliteDeleteResource) {
    await alertService.error('当前环境无法访问 SQLite 删除功能（请使用 Electron 运行）')
    return
  }

  const rowName = typeof row.name === 'string' && row.name ? row.name : id
  pendingMutation = true
  try {
    const confirmed = await confirmService.confirm(
      '确定要删除记录 "' + rowName + '" 吗？\n\n此操作不可恢复。',
      '确认删除',
      true,
    )
    if (!confirmed || !canDeleteRows.value || !currentRowIn(table, row)) return

    const result = await api.sqliteDeleteResource(table.tableName, id)
    if (result?.ok) {
      await loadData()
      await alertService.success('已成功删除记录 "' + rowName + '"', '删除成功')
    } else {
      await alertService.error(result?.message || '未知错误', '删除失败')
    }
  } catch (cause) {
    await alertService.error(cause instanceof Error ? cause.message : '未知错误', '删除失败')
  } finally {
    pendingMutation = false
  }
}

onMounted(async () => {
  await loadData()
})

onBeforeUnmount(() => { disposed = true })
</script>

<style scoped>
.database-view {
  display: grid;
  block-size: 100%;
  min-inline-size: 0;
  min-block-size: 0;
  overflow: hidden;
  background: var(--bg-page);
  color: var(--text-primary);
}

.database-content {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  min-inline-size: 0;
  min-block-size: 0;
  box-sizing: border-box;
  padding: var(--spacing-md);
  overflow: hidden;
}

.edit-mode-toggle {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-sm);
  min-block-size: var(--control-min-block-size);
}

.edit-mode-label { font-size: var(--font-size-sm); line-height: var(--line-height-base); cursor: pointer; }

.table-nav {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--spacing-xs);
  min-inline-size: 0;
  padding: var(--spacing-xs);
  overflow-x: auto;
  overscroll-behavior-inline: contain;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-lg);
  background: var(--surface-chrome-background, var(--bg-card));
}

.table-nav-item {
  flex: none;
  min-block-size: var(--control-min-block-size);
  padding: var(--control-padding-block) var(--control-padding-inline);
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: var(--control-font-size);
  line-height: var(--control-line-height);
  white-space: nowrap;
  cursor: pointer;
}

.table-nav-item:hover { background: var(--action-secondary-hover); color: var(--text-primary); }
.table-nav-item.active { border-color: var(--color-primary); background: var(--color-primary-soft); color: var(--text-primary); }
.table-nav-item:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }

.database-section {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  gap: var(--spacing-md);
  min-inline-size: 0;
  min-block-size: 0;
  padding: var(--spacing-md);
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-lg);
  background: var(--bg-card);
  overflow: hidden;
}

.database-section h3 {
  flex: none;
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.table-wrap {
  flex: 1 1 auto;
  min-inline-size: 0;
  min-block-size: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}

.table-wrap:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }

.edit-mode-hint {
  margin-block-end: var(--spacing-md);
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--status-info-soft);
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

/* The named native region owns table scrolling, including wide column sets. */
.database-data-table :deep(.fun-data-table__wrap) { overflow: visible; }
.database-data-table :deep(.fun-data-table__table) { min-inline-size: 36rem; }
.database-data-table :deep(.fun-data-table__table th) { white-space: nowrap; }

.db-json-cell {
  max-block-size: 50rem;
  overflow: auto;
  color: var(--text-primary);
  font-size: var(--font-size-sm);
}

.db-json-cell :deep(.vjs-value-string) {
  color: var(--text-primary);
  color: color-mix(in srgb, var(--color-primary) 38%, var(--text-primary));
}

.db-json-cell :deep(.vjs-value-boolean),
.db-json-cell :deep(.vjs-value-number) {
  color: var(--text-primary);
  color: color-mix(in srgb, var(--status-info) 34%, var(--text-primary));
}

.db-json-cell :deep(.vjs-value-null),
.db-json-cell :deep(.vjs-value-undefined),
.db-json-cell :deep(.vjs-comment) {
  color: var(--text-primary);
  color: color-mix(in srgb, var(--text-secondary) 65%, var(--text-primary));
}

.db-json-cell :deep(.vjs-tree-node:is(:hover, .is-highlight)),
.db-json-cell :deep(.vjs-tree-node-actions) {
  background: var(--bg-popover);
}

.db-json-cell :deep(.vjs-tree-brackets:hover),
.db-json-cell :deep(.vjs-carets:hover),
.db-json-cell :deep(.vjs-tree-node-actions-item:hover) {
  color: var(--text-primary);
}
</style>
