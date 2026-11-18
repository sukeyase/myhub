import { describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import { serialize, deserialize } from 'node:v8'
import { Novel } from '../configs/resources/novel'

describe('novel native IPC payload', () => {
  it('serializes a reopened reactive novel with fingerprint and storage binding', () => {
    const novel = reactive(new Novel())
    novel.id.value = 'synthetic-reader'
    novel.textFileFingerprint.value = { size: 123, mtimeMs: 456, headHash: 'synthetic' } as any
    novel.storageBinding.value = { rootId: 'synthetic-root', relativePath: 'book.txt' } as any
    novel.visitedSessions.value = ['2026-10-16T00:00:00.000Z']
    const payload = novel.getSaveData()
    expect(deserialize(serialize(payload))).toEqual(payload)
    expect(payload.textFileFingerprint).toEqual({ size: 123, mtimeMs: 456, headHash: 'synthetic' })
  })
})
