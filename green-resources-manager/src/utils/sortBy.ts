export interface SortConfig<T> {
  fieldAccessor: (item: T) => any
  order?: 'asc' | 'desc'
  compareFn?: (left: any, right: any) => number
}

function compareValues(left: unknown, right: unknown): number {
  if (typeof left === 'number' && typeof right === 'number') return left - right
  return String(left).localeCompare(String(right))
}

export function sortBy<T>(array: T[], { fieldAccessor, order = 'asc', compareFn = compareValues }: SortConfig<T>): T[] {
  const direction = order === 'desc' ? -1 : 1

  return array.slice().sort((first, second) => {
    const left = fieldAccessor(first)
    const right = fieldAccessor(second)

    // Empty fields always follow populated fields in either sort order.
    if (left == null) return right == null ? 0 : 1
    if (right == null) return -1

    return direction * compareFn(left, right)
  })
}
