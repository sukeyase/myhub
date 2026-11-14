export interface SortConfig<T> {
  /** Read the sort key from each defined item. */
  fieldAccessor: (item: T) => any
  order?: 'asc' | 'desc'
  compareFn?: (left: any, right: any) => number
}

function compareValues(left: unknown, right: unknown): number {
  if (typeof left === 'number' && typeof right === 'number') return left - right
  return String(left).localeCompare(String(right))
}

export function sortBy<T>(array: T[], { fieldAccessor, order = 'asc', compareFn = compareValues }: SortConfig<T>): T[] {
  if (array.length < 2) return array.slice()
  const direction = order === 'desc' ? -1 : 1
  // Leave explicit undefined items and sparse slots to native sort.
  const entries = array.map(item => item === undefined ? undefined : { item, key: fieldAccessor(item) })
  entries.sort((first, second) => {
    const left = first.key
    const right = second.key

    // Empty fields always follow populated fields in either sort order.
    if (left == null) return right == null ? 0 : 1
    if (right == null) return -1

    return direction * compareFn(left, right)
  })
  return entries.map(entry => entry?.item)
}
