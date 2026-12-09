import { describe, expect, it } from 'vitest'
import { computed, ref } from 'vue'
import { usePagination } from '../composables/usePagination'
import { foldRepeatedStillMembers } from '../utils/foldRepeatedStillMembers'

interface FixtureItem {
  id: string
  kind: 'still' | 'gif' | 'album'
  groupId: string | null
}

describe('optional repeated still folding', () => {
  it('keeps the first same-group still, leaves GIFs/albums/ungrouped rows in order, then paginates the folded result', () => {
    const source: FixtureItem[] = [
      { id: 'a-first', kind: 'still', groupId: 'group-a' },
      { id: 'a-second', kind: 'still', groupId: 'group-a' },
      { id: 'a-gif', kind: 'gif', groupId: 'group-a' },
      { id: 'b-first', kind: 'still', groupId: 'group-b' },
      { id: 'a-third', kind: 'still', groupId: 'group-a' },
      { id: 'unlinked', kind: 'still', groupId: null },
      { id: 'album', kind: 'album', groupId: 'group-a' },
    ]
    const enabled = ref(false)
    const filtered = computed(() => enabled.value
      ? foldRepeatedStillMembers(source, item => item.kind === 'still', item => item.groupId)
      : source)
    const page = usePagination(filtered, 3, 'images')

    expect(page.paginatedItems.value.map(item => item.id)).toEqual(['a-first', 'a-second', 'a-gif'])
    enabled.value = true
    expect(filtered.value.map(item => item.id)).toEqual(['a-first', 'a-gif', 'b-first', 'unlinked', 'album'])
    expect(page.totalPages.value).toBe(2)
    expect(page.paginatedItems.value.map(item => item.id)).toEqual(['a-first', 'a-gif', 'b-first'])
    page.currentPage.value = 2
    expect(page.paginatedItems.value.map(item => item.id)).toEqual(['unlinked', 'album'])
  })
})
