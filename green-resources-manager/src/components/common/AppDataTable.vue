<script setup lang="ts">
import { computed, nextTick, shallowRef, toRaw, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import AppInput from './AppInput.vue'
import AppTextarea from './AppTextarea.vue'

defineOptions({ name: 'FunDataTable' })

type TableRow = Record<string, any>
type RowKey = string | number

interface Column {
  key: string
  label?: string
  className?: string
  cellClassName?: string
  formatter?: (value: any, row: TableRow) => string
}

const props = withDefaults(defineProps<{
  data: TableRow[]
  columns?: Column[]
  showActions?: boolean
  showDelete?: boolean
  deleteTitle?: string
  rowKey?: string | ((row: TableRow, index: number) => RowKey)
  defaultFormatter?: (value: any) => string
  editable?: boolean
}>(), {
  data: () => [],
  deleteTitle: '删除此记录',
})

const emit = defineEmits<{
  delete: [row: TableRow, index: number]
  'cell-edit': [row: TableRow, column: string, newValue: string, oldValue: any, index: number]
}>()

interface CellDraft {
  row: TableRow
  column: string
  oldValue: any
  initialText: string
  text: string
}

const draft = shallowRef<CellDraft | null>(null)
watch(() => [props.editable, props.data] as const, ([editable, rows]) => {
  if (draft.value && (!editable || !rows.some(row => toRaw(row) === draft.value?.row))) {
    draft.value = null
  }
})
const visibleColumns = computed<Column[]>(() => props.columns?.length
  ? props.columns
  : Object.keys(props.data[0] ?? {}).map(key => ({ key })))

function keyOf(row: TableRow, index: number): RowKey {
  const key = props.rowKey
  if (typeof key === 'function') return key(row, index)
  if (typeof key === 'string') return row[key] ?? index
  return row.id ?? row.key ?? index
}

function formatCell(row: TableRow, column: Column): string {
  const value = row[column.key]
  if (column.formatter) return column.formatter(value, row)
  if (props.defaultFormatter) return props.defaultFormatter(value)
  if (value == null) return ''
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

function ownsDraft(row: TableRow, column: string) {
  return draft.value?.row === toRaw(row) && draft.value.column === column
}

async function startEdit(event: MouseEvent, row: TableRow, column: Column) {
  if (!props.editable || ownsDraft(row, column.key)) return
  const initialText = formatCell(row, column)
  const editor: CellDraft = {
    row: toRaw(row),
    column: column.key,
    oldValue: row[column.key],
    initialText,
    text: initialText,
  }
  draft.value = editor
  const cell = event.currentTarget as HTMLTableCellElement
  await nextTick()
  if (draft.value !== editor || !props.editable) return
  const field = cell.querySelector<HTMLInputElement | HTMLTextAreaElement>('.fun-data-table__edit-input')
  field?.focus()
  field?.select()
}

function updateDraft(row: TableRow, column: string, text: string) {
  if (ownsDraft(row, column) && draft.value) draft.value.text = text
}

function finishEdit(row: TableRow, column: string, index: number, commit: boolean) {
  const editor = draft.value
  if (!editor || !ownsDraft(row, column)) return
  draft.value = null

  // Clear ownership before the parent opens its confirmation dialog and moves focus.
  if (!commit || !props.editable || toRaw(props.data[index]) !== editor.row || editor.text === editor.initialText) return
  emit('cell-edit', row, column, editor.text, editor.oldValue, index)
}

function confirmWithEnter(event: KeyboardEvent, row: TableRow, column: string, index: number) {
  if (event.isComposing) return
  event.preventDefault()
  finishEdit(row, column, index, true)
}
</script>

<template>
  <div class="fun-data-table">
    <div class="fun-data-table__wrap">
      <table class="fun-data-table__table" :data-editable="editable">
        <thead>
          <tr>
            <th v-for="column in visibleColumns" :key="column.key" scope="col" :class="column.className">
              {{ column.label || column.key }}
            </th>
            <th v-if="showActions" scope="col" class="fun-data-table__action-column">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, index) in data" :key="keyOf(row, index)">
            <td
              v-for="column in visibleColumns"
              :key="column.key"
              class="fun-data-table__cell"
              :class="[column.cellClassName, { 'fun-data-table__cell--editing': editable && ownsDraft(row, column.key) }]"
              @dblclick="startEdit($event, row, column)"
            >
              <template v-if="editable && draft && ownsDraft(row, column.key)">
                <AppTextarea
                  v-if="draft.initialText.includes('\n')"
                  class="fun-data-table__edit-input fun-data-table__edit-textarea"
                  :model-value="draft.text"
                  :aria-label="column.label || column.key"
                  :rows="6"
                  @update:model-value="updateDraft(row, column.key, $event)"
                  @blur="finishEdit(row, column.key, index, true)"
                  @keydown.esc.stop.prevent="finishEdit(row, column.key, index, false)"
                />
                <AppInput
                  v-else
                  class="fun-data-table__edit-input"
                  :model-value="draft.text"
                  :aria-label="column.label || column.key"
                  @update:model-value="updateDraft(row, column.key, $event)"
                  @blur="finishEdit(row, column.key, index, true)"
                  @enter="confirmWithEnter($event, row, column.key, index)"
                  @escape.stop.prevent="finishEdit(row, column.key, index, false)"
                />
              </template>
              <slot v-else-if="$slots.cell" name="cell" :value="row[column.key]" :row="row" :column="column" />
              <slot
                v-else
                :name="'cell-' + column.key"
                :value="row[column.key]"
                :row="row"
                :column="column"
                :editing="ownsDraft(row, column.key)"
              >
                {{ formatCell(row, column) }}
              </slot>
            </td>
            <td v-if="showActions" class="fun-data-table__action-cell">
              <slot name="actions" :row="row" :index="index">
                <button
                  v-if="showDelete"
                  type="button"
                  class="fun-data-table__btn-delete"
                  :title="deleteTitle"
                  :aria-label="deleteTitle"
                  @click="emit('delete', row, index)"
                >
                  <AppIcon name="trash" decorative size="16" />
                </button>
              </slot>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.fun-data-table,
.fun-data-table__wrap {
  width: 100%;
  min-width: 0;
}

.fun-data-table__wrap {
  overflow: auto;
}

.fun-data-table__table {
  width: 100%;
  border-collapse: collapse;
  color: var(--text-primary);
  font-size: var(--font-size-base);
}

.fun-data-table__table :is(th, td) {
  padding: var(--spacing-sm) var(--spacing-md);
  border-block-end: 1px solid var(--border-color);
  text-align: start;
}

.fun-data-table__table th {
  background: var(--bg-tertiary);
  font-weight: 600;
}

.fun-data-table__table tbody tr:hover td {
  background: var(--bg-input-hover);
}

.fun-data-table__cell {
  max-width: 18.75rem;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  font-family: ui-monospace, Consolas, monospace;
}

.fun-data-table__table[data-editable="true"] .fun-data-table__cell {
  cursor: text;
}

.fun-data-table__table[data-editable="true"] .fun-data-table__cell:hover {
  background: color-mix(in srgb, var(--color-primary) 14%, var(--bg-input-hover));
}

.fun-data-table__cell--editing .fun-data-table__edit-input {
  min-width: 9.375rem;
  width: 100%;
  font-family: inherit;
}

.fun-data-table__edit-textarea {
  min-height: 7.5rem;
}

.fun-data-table__table .fun-data-table__action-column,
.fun-data-table__table .fun-data-table__action-cell {
  width: 5rem;
  min-width: 5rem;
  text-align: center;
}

.fun-data-table__btn-delete {
  display: inline-grid;
  place-items: center;
  width: var(--control-min-block-size);
  height: var(--control-min-block-size);
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.fun-data-table__btn-delete:hover {
  background: var(--status-error-soft);
  color: var(--status-error);
}

.fun-data-table__btn-delete:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}
</style>
