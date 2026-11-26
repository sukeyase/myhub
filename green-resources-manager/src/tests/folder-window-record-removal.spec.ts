import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { computed, defineComponent, ref, toRaw } from 'vue'
import { createScopedResourceSaver } from '../utils/scopedResourceSaver'
import { createPendingWriteExitOwner } from '../composables/createPendingWriteExitOwner'
import { useMyhubResourceWriteScope } from '../components/myhub-resource-view/useMyhubResourceWriteScope'

const text = readFileSync('src/components/MyhubResourceViewSetup.ts', 'utf8')
const source = ts.createSourceFile('MyhubResourceViewSetup.ts', text, ts.ScriptTarget.Latest, true)
const snippets = new Map<string, string>()
const extractedVariables = new Set([
  'enqueueResourceViewWrite',
  'pageWrites',
  'persistPageScope',
  'scopedSaver',
  'saveData',
  'menuRemoveTargets',
])
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && extractedVariables.has(node.name.text)) snippets.set(node.name.text, node.initializer!.getText(source))
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'sameResourceObjectReference') snippets.set('sameResourceObjectReference', node.getText(source))
  if (ts.isPropertyAssignment(node) && node.name.getText(source) === 'onDelete') snippets.set('onDelete', node.initializer.getText(source))
  ts.forEachChild(node, visit)
}
visit(source)
if (snippets.size !== 8) throw new Error('actual GRV deletion seam missing')

const writeScopeOwners: Array<{ unmount(): void }> = []
afterEach(() => {
  for (const owner of writeScopeOwners.splice(0)) owner.unmount()
})

function deferred() { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r }); return { promise, resolve } }
function fixture() {
  const a = { id: 'a', resourceType: 'game', name: 'original', getSaveData() { return { id: this.id, resourceType: this.resourceType, name: this.name } } }
  const b = { ...a, id: 'b' }
  const items = ref([a, b])
  const records = new Map([['a', a.getSaveData()], ['b', b.getSaveData()]])
  const api = {
    sqliteSaveResource: vi.fn(async (_type: string, data: ReturnType<typeof a.getSaveData>) => { records.set(data.id, data); return { ok: true } }),
    sqliteDeleteResource: vi.fn(async (_type: string, id: string) => { records.delete(id); return { ok: true } }),
  }
  const scopeOwner = mount(defineComponent({
    setup() {
      return {
        writeScope: useMyhubResourceWriteScope({
          items,
          isFolderWindow: computed(() => true),
          currentPageId: computed(() => 'games'),
          pageConfigId: () => 'games',
          resourceTypeProp: () => 'Game',
          folderWindowScope: () => ({ folderId: 'folder-fixture', pageId: 'games' }),
          onScopeChanged: () => {},
        }),
      }
    },
    template: '<div />',
  }))
  writeScopeOwners.push(scopeOwner)
  const code = "let resourceViewSaveTail=null; const batchSaveScopeKey=writeScope.batchSaveScopeKey; " + snippets.get('sameResourceObjectReference') + "; const menuRemoveTargets=" + snippets.get('menuRemoveTargets') + "; const captureBatchSaveScope=writeScope.captureBatchSaveScope; const isBatchSaveScopeCurrent=writeScope.isBatchSaveScopeCurrent; const enqueueResourceViewWrite=" + snippets.get('enqueueResourceViewWrite') + "; const scopedSaver=" + snippets.get('scopedSaver') + "; const persistPageScope=" + snippets.get('persistPageScope') + "; const pageWrites=" + snippets.get('pageWrites') + "; const saveData=" + snippets.get('saveData') + "; const onDelete=" + snippets.get('onDelete') + "; ({scopedSaver,onDelete})"
  const compiled = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const runtime: { scopedSaver: ReturnType<typeof createScopedResourceSaver>; onDelete: (id: string) => Promise<void> } = runInNewContext(compiled, {
    createScopedResourceSaver, createPendingWriteExitOwner, toRaw, items, isFolderWindow: { value: true }, resourceType: { value: 'game' }, window: { electronAPI: api },
    writeScope: scopeOwner.vm.writeScope,
    BaseResources: { extractPrimitiveValue: (value: unknown) => value },
  })
  runtime.scopedSaver.initSnapshots(items.value)
  return { ...runtime, items, records, api, a, b }
}

describe('actual folder-window GRV record removal', () => {
  it('removes the persisted record before removing its UI item, without saving the page', async () => {
    const f = fixture()
    await f.onDelete('a')
    expect([...f.records.keys()]).toEqual(['b'])
    expect(f.items.value).toEqual([f.b])
    expect(f.api.sqliteDeleteResource).toHaveBeenCalledExactlyOnceWith('game', 'a')
    expect(f.api.sqliteSaveResource).not.toHaveBeenCalled()
  })

  it('keeps the item and snapshot after an explicit persistence failure', async () => {
    const f = fixture()
    f.api.sqliteDeleteResource.mockResolvedValueOnce({ ok: false })
    await expect(f.onDelete('a')).rejects.toThrow()
    expect(f.items.value).toEqual([f.a, f.b])
    expect(f.records.has('a')).toBe(true)
    expect(f.scopedSaver.getSnapshot('a')).toBeDefined()
    f.a.name = 'retry save'
    await f.scopedSaver.saveDirtyResources(f.items.value)
    expect(f.records.get('a')?.name).toBe('retry save')
  })

  it('waits for a pending save and prevents late stale saves from resurrecting a deleted record', async () => {
    const f = fixture()
    const blocked = deferred()
    f.api.sqliteSaveResource.mockImplementationOnce(async (_type, data) => { await blocked.promise; f.records.set(data.id, data); return { ok: true } })
    f.a.name = 'pending edit'
    const save = f.scopedSaver.saveDirtyResources(f.items.value)
    const removal = f.onDelete('a')
    expect(f.api.sqliteDeleteResource).not.toHaveBeenCalled()
    blocked.resolve()
    await Promise.all([save, removal])
    f.a.name = 'stale edit'
    await f.scopedSaver.saveDirtyResources([f.a])
    expect(f.records.has('a')).toBe(false)
    expect(f.api.sqliteSaveResource).toHaveBeenCalledTimes(1)
    expect(f.scopedSaver.queues.size).toBe(0)
    expect(f.scopedSaver.getSnapshot('a')).toBeUndefined()
  })

  it('does not remove a replacement item while an old deletion is pending', async () => {
    const f = fixture()
    const blocked = deferred()
    f.api.sqliteDeleteResource.mockImplementationOnce(async () => { await blocked.promise; return { ok: true } })
    const removal = f.onDelete('a')
    const replacement = { ...f.a, name: 'new lifecycle' }
    f.items.value = [replacement, f.b]
    blocked.resolve()
    await removal
    expect(f.items.value).toEqual([replacement, f.b])
  })
})
