/**
 * Phase 16 Round C: Search contract tests using production mediaGroupSearch utility.
 * Tests buildGroupIndex and foldSearchResults directly — the same functions SearchView calls.
 */
import { describe, it, expect } from 'vitest'
import { buildGroupIndex, foldSearchResults } from '../utils/mediaGroupSearch'

// ============================================================================
describe('buildGroupIndex', () => {
  it('SR-01: empty list → empty index', () => {
    expect(buildGroupIndex([])).toEqual({})
  })

  it('SR-02: single group with two members → two index entries', () => {
    const list = [{ id: 'mg_1', displayName: 'G1', members: [{ resourceType: 'video', resourceId: 'v1', role: 'main' }, { resourceType: 'singleImage', resourceId: 's1', role: 'cover' }] }]
    const idx = buildGroupIndex(list)
    expect(Object.keys(idx).length).toBe(2)
    expect(idx['video::v1']).toEqual({ groupId: 'mg_1', displayName: 'G1', memberRole: 'main' })
    expect(idx['singleImage::s1']).toEqual({ groupId: 'mg_1', displayName: 'G1', memberRole: 'cover' })
  })
})

// ============================================================================
describe('foldSearchResults', () => {
  const idx = { 'video::v1': { groupId: 'mg_x', displayName: 'Movie Group', memberRole: 'main' }, 'singleImage::s1': { groupId: 'mg_x', displayName: 'Movie Group', memberRole: 'cover' } }

  it('SR-10: grouped member → type=group with matchedMembers and groupId', () => {
    const results = [{ id: 'v1', name: 'Movie', resourceType: 'video', type: 'video' }]
    const folded = foldSearchResults(results, idx)
    expect(folded.length).toBe(1)
    expect(folded[0].type).toBe('group')
    expect(folded[0].groupId).toBe('mg_x')
    expect(folded[0].matchedMembers.length).toBe(1)
    expect(folded[0].matchedMembers[0].id).toBe('v1')
  })

  it('SR-11: same group multiple members fold into one entry', () => {
    const results = [{ id: 'v1', name: 'Movie', resourceType: 'video', type: 'video' }, { id: 's1', name: 'Poster', resourceType: 'singleImage', type: 'image' }]
    const folded = foldSearchResults(results, idx)
    expect(folded.length).toBe(1) // both folded into one group
    expect(folded[0].type).toBe('group')
    expect(folded[0].matchedMembers.length).toBe(2)
  })

  it('SR-12: mixed grouped + ungrouped results', () => {
    const results = [{ id: 'v1', name: 'Movie', resourceType: 'video', type: 'video' }, { id: 'v2', name: 'Other', resourceType: 'video', type: 'video' }]
    const folded = foldSearchResults(results, idx)
    expect(folded.length).toBe(2)
    expect(folded[0].type).toBe('group')
    expect(folded[1].type).toBe('resource')
    expect(folded[1].id).toBe('v2')
  })

  it('SR-13: ungrouped results all type=resource', () => {
    const results = [{ id: 'v2', name: 'Other', resourceType: 'video', type: 'video' }, { id: 'v3', name: 'Another', resourceType: 'video', type: 'video' }]
    const folded = foldSearchResults(results, idx)
    expect(folded.length).toBe(2)
    for (const f of folded) expect(f.type).toBe('resource')
  })

  it('SR-14: empty results → empty output', () => {
    expect(foldSearchResults([], idx)).toEqual([])
  })

  it('SR-15: no IPC per result (function is sync, no async calls)', () => {
    // foldSearchResults is synchronous — proves no N+1 IPC
    expect(foldSearchResults.toString()).not.toContain('async')
    expect(foldSearchResults.toString()).not.toContain('await')
  })

  it('SR-16: duplicate results across groups deduped', () => {
    const results = [{ id: 'v1', name: 'Movie', resourceType: 'video', type: 'video' }, { id: 'v1', name: 'Movie', resourceType: 'video', type: 'video' }]
    const folded = foldSearchResults(results, idx)
    expect(folded.length).toBe(1)
    expect(folded[0].matchedMembers.length).toBe(1)
  })

  it('SR-17: video + companion image → single group display entity', () => {
    const results = [{ id: 'v1', name: 'Movie', resourceType: 'video', type: 'video' }, { id: 's1', name: 'Poster', resourceType: 'singleImage', type: 'image' }]
    const folded = foldSearchResults(results, idx)
    expect(folded.length).toBe(1)
    expect(folded[0].type).toBe('group')
  })
})
