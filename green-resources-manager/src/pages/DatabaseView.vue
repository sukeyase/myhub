<template>
  <div class="database-view">
    <div class="database-content">
      <AppPageHeader
        :title="$t('views.database.name')"
        :description="$t('views.database.description')"
        icon="database"
      >
        <template #actions>
          <label class="edit-mode-toggle">
            <FunSwitch v-model="editMode" />
            <span class="edit-mode-label">{{ $t('common.database.enableEditMode') }}</span>
          </label>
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
        <nav class="table-nav">
          <button
            v-for="(table, index) in tables"
            :key="table.tableName"
            type="button"
            class="table-nav-item"
            :class="{ active: activeTable === table.tableName }"
            :data-table-index="index"
            @click="activeTable = table.tableName"
          >
            {{ table.tableName }}
          </button>
        </nav>
        <div v-if="currentTable" class="database-section">
          <h3>表: {{ currentTable.tableName }}</h3>
          <div v-if="currentTable.rows && currentTable.rows.length && Object.keys(currentTable.rows[0] || {}).length > 0" class="table-wrap">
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

const canDeleteRows = computed(() => !!currentTable.value && isResourceTable(currentTable.value.tableName))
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
    if (!confirmed || !currentRowIn(table, row)) return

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
  height: 100%;
  overflow-y: auto;
  background: var(--bg-primary);
}

.database-content {
  width: 100%;
  height: 100%;
  padding: var(--spacing-md);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  overflow: hidden;
}

.edit-mode-toggle {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  cursor: pointer;
  user-select: none;
}

.edit-mode-label {
  color: var(--text-primary);
  font-size: 0.9rem;
  white-space: nowrap;
}

.table-nav {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) var(--spacing-md);
  padding-bottom: var(--spacing-sm);
  border-bottom: 2px solid var(--border-color);
  flex-shrink: 0;
}

.table-nav-item {
  padding: var(--spacing-sm) var(--spacing-lg);
  border: none;
  border-radius: var(--radius-md);
  background: var(--bg-tertiary);
  color: var(--text-secondary);
  font-size: 0.95rem;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.2s, color 0.2s;
}

.table-nav-item:hover {
  background: var(--bg-primary);
  color: var(--text-primary);
}

.table-nav-item.active {
  background: var(--accent-color, #4a90e2);
  color: var(--action-accent-fg);
}

.database-section {
  flex: 1;
  min-height: 0;
  background: var(--bg-secondary);
  border-radius: var(--radius-lg);
  padding: var(--spacing-lg);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border-color);
  overflow: hidden;
}

.database-section h3 {
  font-size: 1.1rem;
  color: var(--text-primary);
  margin: 0 0 var(--spacing-md) 0;
  padding-bottom: var(--spacing-sm);
  border-bottom: 2px solid var(--border-color);
  flex-shrink: 0;
}

.table-wrap {
  overflow: auto;
  flex: 1;
  min-height: 0;
}

.edit-mode-hint {
  padding: var(--spacing-sm) var(--spacing-md);
  margin-bottom: var(--spacing-md);
  background: color-mix(in srgb, var(--accent-color, #4a90e2) 15%, var(--bg-secondary));
  color: var(--text-primary);
  border-radius: var(--radius-md);
  font-size: 0.9rem;
  border-left: 3px solid var(--accent-color, #4a90e2);
  flex-shrink: 0;
}

.database-data-table :deep(.fun-data-table__table) {
  min-width: 36rem;
}

.database-data-table :deep(.fun-data-table__table th) {
  white-space: nowrap;
}

.db-json-cell {
  font-size: 0.85rem;

  /* 单元格的最大高度，防止数据过长 */
  max-height: 800px;
  overflow: auto;
}
</style>
