// @vitest-environment node
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, writeFileSync, linkSync, symlinkSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const CANARY = 'PRIVATE_CANARY_7429'

it.skipIf(process.platform !== 'win32' || process.arch !== 'x64')('accounts for 100 isolated selections, keeps originals, and invalidates a late managed ingest', async () => {
  const { createPrivateImportService } = require('../../electron/private/private-import.js')
  const { createManagedMedia } = require('../../electron/private/managed-media.js')
  const { createPrivateStore } = require('../../electron/private/library-store.js')
  const parent = mkdtempSync(join(tmpdir(), 'myhub-s03-import-'))
  const root = join(parent, 'protected')
  const sources = join(parent, 'selected')
  mkdirSync(sources)
  const store = createPrivateStore({
    root,
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (value: string) => Buffer.from(value),
      decryptString: (value: Buffer) => value.toString()
    }
  })
  try {
    const password = CANARY + '-password'
    await store.enable({ password, adultConfirmed: true })
    const { libraryId } = await store.unlock({ password })
    let current = true
    const controller = new AbortController()
    const context = { libraryId, generation: 1, signal: controller.signal, assertCurrent() {
      if (!current) throw Object.assign(new Error('PRIVATE_LOCKED'), { code: 'PRIVATE_LOCKED' })
    } }
    const ordinary = Array.from({ length: 94 }, (_, index) => join(sources, `${index}.txt`))
    mkdirSync(join(sources, 'same-name'))
    ordinary[1] = join(sources, 'same-name', '0.txt')
    const long = join(sources, 'x'.repeat(145) + '.txt')
    const damaged = join(sources, 'damaged.txt')
    const linked = join(sources, 'linked.txt')
    const detached = join(sources, 'detached.txt')
    const protectedFile = join(root, 'private.txt')
    for (const file of [...ordinary, long, detached, protectedFile]) writeFileSync(file, CANARY)
    writeFileSync(damaged, '')
    linkSync(protectedFile, linked)
    const selected = [...ordinary, long, protectedFile, damaged, linked, ordinary[0], detached]
    const dialog = { showOpenDialog: vi.fn(async () => ({ filePaths: selected, canceled: false })) }
    const managed = createManagedMedia({ root, store })
    const ingest = vi.spyOn(managed, 'ingest')
    const attached = vi.spyOn(managed, 'markAttached')
    const service = createPrivateImportService({ root, store, managed, dialog })
    const preview = await service.preview(context, { selection: 'files', mode: 'reference', classification: 'unknown' })
    expect(preview.counts).toEqual({ total: 100, added: 0, conflict: 1, skipped: 2, failed: 1, pending: 96 })
    expect(JSON.stringify(preview)).not.toContain(parent)
    rmSync(detached)
    expect(await service.commit(context, { token: preview.token })).toMatchObject({
      counts: { total: 100, added: 0, conflict: 1, skipped: 2, failed: 2, pending: 95 }
    })
    await expect(service.commit(context, { token: preview.token })).rejects.toMatchObject({ code: 'PRIVATE_INVALID_INPUT' })
    expect(service.list(context)).toMatchObject({ total: 95, pending: 95, rows: [] })
    const review = service.list(context, { scope: 'review', page: 0 })
    expect(review.rows.filter((row: { name: string }) => row.name === '0.txt')).toHaveLength(2)
    expect(service.review(context, { token: review.rows[0].token, classification: 'adult' })).toEqual({ reviewed: true })
    expect(() => service.review(context, { token: review.rows[0].token, classification: 'general' }))
      .toThrow('PRIVATE_INVALID_INPUT')
    expect(service.list(context)).toMatchObject({ total: 95, pending: 94, rows: [{ classification: 'adult' }] })

    dialog.showOpenDialog.mockResolvedValueOnce({ filePaths: [sources], canceled: false })
    const directory = await service.preview(context, { selection: 'directory', mode: 'reference', classification: 'unknown' })
    expect(directory.counts).toMatchObject({ total: 97, conflict: 95, skipped: 1, failed: 1 })
    service.cancel(context)
    await expect(service.commit(context, { token: directory.token })).rejects.toMatchObject({ code: 'PRIVATE_INVALID_INPUT' })
    dialog.showOpenDialog.mockResolvedValueOnce({ filePaths: [ordinary[0].toUpperCase()], canceled: false })
    const samePath = await service.preview(context, { selection: 'file', mode: 'reference', classification: 'adult' })
    expect(samePath.counts).toMatchObject({ total: 1, conflict: 1 })

    const copy = join(sources, 'copy.txt')
    writeFileSync(copy, CANARY)
    dialog.showOpenDialog.mockResolvedValueOnce({ filePaths: [copy], canceled: false })
    service.prepare(context)
    const managedPlan = await service.preview(context, { selection: 'file', mode: 'managed', classification: 'general' })
    expect(await service.commit(context, { token: managedPlan.token })).toMatchObject({ counts: { added: 1 } })
    expect(attached).toHaveBeenCalledOnce()
    expect(service.list(context)).toMatchObject({ total: 96, pending: 94 })
    expect(readFileSync(copy, 'utf8')).toBe(CANARY)
    attached.mockClear()
    ingest.mockClear()
    expect(readFileSync(ordinary[0], 'utf8')).toBe(CANARY)
    expect(readFileSync(protectedFile, 'utf8')).toBe(CANARY)
    expect(readFileSync(join(root, 'vault', 'private.db')).includes(Buffer.from(sources))).toBe(false)

    const late = join(sources, 'late.txt')
    writeFileSync(late, CANARY)
    dialog.showOpenDialog.mockResolvedValueOnce({ filePaths: [late], canceled: false })
    let finish!: (entry: { objectId: string, size: number }) => void
    ingest.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const plan = await service.preview(context, { selection: 'file', mode: 'managed', classification: 'general' })
    const confirmation = service.commit(context, { token: plan.token })
    await vi.waitFor(() => expect(ingest).toHaveBeenCalledOnce())
    current = false
    controller.abort()
    service.revoke(context)
    store.close()
    finish({ objectId: CANARY, size: CANARY.length })
    await expect(confirmation).rejects.toMatchObject({ code: 'PRIVATE_LOCKED' })
    expect(attached).not.toHaveBeenCalled()
    await store.unlock({ password })
    const nextContext = { ...context, generation: 2, signal: new AbortController().signal, assertCurrent() {} }
    expect(service.list(nextContext).total).toBe(96)
    const secondDirectory = join(sources, 'second')
    mkdirSync(secondDirectory)
    for (let index = 0; index < 8; index += 1) {
      writeFileSync(join(secondDirectory, `z${index}.txt`), CANARY)
    }
    symlinkSync(root, join(secondDirectory, 'junction'), 'junction')
    dialog.showOpenDialog.mockResolvedValueOnce({ filePaths: [secondDirectory], canceled: false })
    const secondPlan = await service.preview(nextContext, { selection: 'directory', mode: 'reference', classification: 'unknown' })
    expect(secondPlan.counts).toEqual({ total: 9, added: 0, conflict: 0, skipped: 1, failed: 0, pending: 8 })
    await expect(service.commit(context, { token: secondPlan.token })).rejects.toMatchObject({ code: 'PRIVATE_LOCKED' })
    await service.commit(nextContext, { token: secondPlan.token })
    expect(service.list(nextContext, { scope: 'review', page: 0 })).toMatchObject({ hasNext: true, pending: 102 })
    const laterPage = service.list(nextContext, { scope: 'review', page: 1 })
    expect(laterPage.rows).toHaveLength(2)
    expect(service.review(nextContext, { token: laterPage.rows[1].token, classification: 'general' }))
      .toEqual({ reviewed: true })
  } finally {
    store.close()
    rmSync(parent, { recursive: true, force: true })
  }
}, 15000)
