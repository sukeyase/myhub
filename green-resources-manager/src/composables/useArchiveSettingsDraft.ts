import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

type Result = { ok: true } | { ok: false; code: string }
type Api = {
  readArchivePasswords?: () => Promise<any>
  writeArchivePasswords?: (passwords: string[]) => Promise<any>
  openFolder?: (path: string) => Promise<any>
  openExternal?: (path: string) => Promise<any>
}
type Translator = (key: string, values?: Record<string, number>) => string
type Feedback = (kind: 'success' | 'error' | 'info', title: string, message: string) => void
const fail = (code: string): Result => ({ ok: false, code })
const validId = (id: unknown): id is string => typeof id === 'string'
  && id.length > 0 && id.length <= 128 && id.trim() === id
// A remounted editor must not read ahead of an outgoing editor's final write.
// Only pending operations are retained, keyed by the native API/store identity.
const tails = new WeakMap<object, Promise<unknown>>()
function enqueue<T>(api: Api, operation: () => Promise<T>): Promise<T> {
  const work = (tails.get(api) || Promise.resolve()).then(operation)
  const tail = work.then(() => undefined, () => undefined)
  tails.set(api, tail)
  void tail.then(() => { if (tails.get(api) === tail) tails.delete(api) })
  return work
}

export function useArchiveSettingsDraft(api: Api, feedback: Feedback, t: Translator) {
  const passwords = ref<string[]>([])
  const passwordFilePath = ref('')
  const revision = ref(0)
  const savedRevision = ref(0)
  const saveCount = ref(0)
  const hasLoaded = ref(false)
  const isLoading = ref(false)
  const loadError = ref(false)
  const exitLocked = ref(false)
  const isSaving = computed(() => saveCount.value > 0)
  const hasChanges = computed(() => revision.value > savedRevision.value)
  let alive = true
  let ended = false
  let acknowledged = 0
  let hydrationGeneration = 0
  let committedId: string | null = null
  const pending = new Set<Promise<Result>>()
  const retired = new Set<string>()
  let signalEnd!: (result: Result) => void
  const endSignal = new Promise<Result>(resolve => { signalEnd = resolve })
  type Lease = { id: string; promise: Promise<Result>; cancel: (r: Result) => void; phase: 'pending' | 'ready' | 'failed' }
  let lease: Lease | null = null
  const acceptsInput = () => alive && !ended && !exitLocked.value
  const report = (kind: 'success' | 'error' | 'info', title: string, message: string) => {
    if (alive && !ended) { try { feedback(kind, title, message) } catch {} }
  }
  function track(work: Promise<Result>) {
    pending.add(work)
    void work.then(() => pending.delete(work), () => pending.delete(work))
    return work
  }
  function editPassword(index: number, value: string) {
    if (!acceptsInput() || !hasLoaded.value || index < 0 || index >= passwords.value.length) return
    passwords.value[index] = value
    revision.value++
  }
  function addPassword() {
    if (!acceptsInput() || !hasLoaded.value) return
    passwords.value.push('')
    revision.value++
  }
  function removePassword(index: number) {
    if (!acceptsInput() || !hasLoaded.value || index < 0 || index >= passwords.value.length) return
    passwords.value.splice(index, 1)
    revision.value++
  }
  function loadPasswords(): Promise<Result> {
    if (!acceptsInput()) return Promise.resolve(fail('EXIT_INPUT_LOCKED'))
    if (isLoading.value) return Promise.resolve(fail('ARCHIVE_READ_PENDING'))
    isLoading.value = true
    loadError.value = false
    const baseline = revision.value
    const generation = ++hydrationGeneration
    return track(enqueue(api, async () => {
      try {
        if (!api.readArchivePasswords) {
          if (alive && !ended) loadError.value = true
          report('error', t('settings.archive.readFailedTitle'), t('settings.archive.readUnavailable'))
          return fail('ARCHIVE_READ_UNAVAILABLE')
        }
        const result = await api.readArchivePasswords()
        if (!result?.success || !Array.isArray(result.passwords)
            || !result.passwords.every((entry: unknown) => typeof entry === 'string')) throw new Error()
        if (alive && !ended) {
          hasLoaded.value = true
          if (typeof result.filePath === 'string') passwordFilePath.value = result.filePath
          if (revision.value === baseline && revision.value === savedRevision.value && generation === hydrationGeneration) passwords.value = [...result.passwords]
        }
        return { ok: true }
      } catch {
        if (alive && !ended) loadError.value = true
        report('error', t('settings.archive.readFailedTitle'), t('settings.archive.readFailed'))
        return fail('ARCHIVE_READ_FAILED')
      } finally {
        if (alive && !ended) isLoading.value = false
      }
    }))
  }
  function persistDraft(): Promise<Result> {
    const snapshotRevision = revision.value
    const snapshot = passwords.value.filter(p => p.trim().length > 0)
    hydrationGeneration++
    if (alive) saveCount.value++
    const work = enqueue(api, async (): Promise<Result> => {
      // Coalesce duplicates only after the earlier write actually succeeded.
      if (snapshotRevision <= acknowledged && snapshotRevision > 0) return { ok: true }
      try {
        if (!api.writeArchivePasswords) return fail('ARCHIVE_WRITE_UNAVAILABLE')
        const result = await api.writeArchivePasswords(snapshot)
        if (result?.success !== true) throw new Error()
        acknowledged = Math.max(acknowledged, snapshotRevision)
        if (alive && !ended) {
          savedRevision.value = acknowledged
          if (revision.value === snapshotRevision) passwords.value = [...snapshot]
          if (typeof result.filePath === 'string') passwordFilePath.value = result.filePath
          report('success', t('common.success'), t('settings.archive.saved', { count: snapshot.length }))
        }
        return { ok: true }
      } catch {
        report('error', t('settings.archive.saveFailedTitle'), t('settings.archive.saveFailed'))
        return fail('ARCHIVE_WRITE_FAILED')
      }
    }).then(result => {
      if (alive && !ended) saveCount.value--
      if (result.ok === false && result.code === 'ARCHIVE_WRITE_UNAVAILABLE') report('error', t('settings.archive.saveFailedTitle'), t('settings.archive.saveUnavailable'))
      return result
    })
    return track(work)
  }
  function savePasswords() {
    if (!acceptsInput()) return Promise.resolve(fail('EXIT_INPUT_LOCKED'))
    // An untouched, not-yet-loaded editor is not an intentional empty replacement.
    if (!hasLoaded.value) return Promise.resolve(fail('ARCHIVE_READ_NOT_READY'))
    // Even an explicit save of an untouched draft creates a persistence obligation.
    if (revision.value <= acknowledged) revision.value++
    return persistDraft()
  }
  function open(kind: 'folder' | 'file'): Promise<Result> {
    if (!acceptsInput()) return Promise.resolve(fail('EXIT_INPUT_LOCKED'))
    return track(enqueue(api, async () => {
      try {
        const opener = kind === 'folder' ? api.openFolder : api.openExternal
        if (!opener) {
          report('error', t('settings.archive.openFailedTitle'), t('settings.archive.openUnavailable'))
          return fail('ARCHIVE_OPEN_UNAVAILABLE')
        }
        let path = passwordFilePath.value
        if (!path && api.readArchivePasswords) {
          const result = await api.readArchivePasswords()
          if (result?.success && typeof result.filePath === 'string') path = result.filePath
        }
        if (kind === 'folder') {
          const slash = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
          path = path ? (slash > 0 ? path.slice(0, slash) : path) : 'SaveData'
        }
        if (!path) throw new Error()
        const result = await opener.call(api, path)
        if (result?.success !== true) throw new Error()
        report('success', t('settings.archive.openedTitle'), kind === 'folder' ? t('settings.archive.folderOpened') : t('settings.archive.fileOpened'))
        return { ok: true }
      } catch {
        report('error', t('settings.archive.openFailedTitle'), t('settings.archive.openFailed'))
        return fail('ARCHIVE_OPEN_FAILED')
      }
    }))
  }
  function prepareExit(id: string): Promise<Result> {
    if (!validId(id)) return Promise.resolve(fail('INVALID_EXIT_ATTEMPT'))
    if (!alive || ended) return Promise.resolve(fail('EXIT_OWNER_ENDED'))
    if (lease) return lease.id === id ? lease.promise : Promise.resolve(fail('EXIT_ATTEMPT_BUSY'))
    if (retired.has(id)) return Promise.resolve(fail('STALE_EXIT_ATTEMPT'))
    exitLocked.value = true
    let cancel!: (r: Result) => void
    const cancelled = new Promise<Result>(resolve => { cancel = resolve })
    const current: Lease = { id, cancel, phase: 'pending', promise: Promise.resolve({ ok: true }) }
    lease = current
    const accepted = [...pending]
    const operation = (async (): Promise<Result> => {
      const results = await Promise.all(accepted)
      if (lease !== current) return fail('STALE_EXIT_ATTEMPT')
      if (!alive || ended) return fail('EXIT_OWNER_ENDED')
      if (results.some(result => result.ok === false && result.code.startsWith('ARCHIVE_WRITE'))) return fail('ARCHIVE_WRITE_FAILED')
      if (revision.value > acknowledged) {
        const result = await persistDraft()
        if (!result.ok) return result
      }
      return { ok: true }
    })()
    current.promise = Promise.race([operation, cancelled, endSignal]).then(result => {
      if (!alive || ended) return fail('EXIT_OWNER_ENDED')
      if (lease !== current) return fail('STALE_EXIT_ATTEMPT')
      current.phase = result.ok ? 'ready' : 'failed'
      return result
    })
    return current.promise
  }
  async function commitExit(id: string): Promise<Result> {
    if (!validId(id)) return fail('INVALID_EXIT_ATTEMPT')
    if (!alive) return fail('EXIT_OWNER_ENDED')
    if (committedId === id) return { ok: true }
    if (ended) return fail('EXIT_OWNER_ENDED')
    if (!lease) return fail(retired.has(id) ? 'STALE_EXIT_ATTEMPT' : 'EXIT_NOT_PREPARED')
    if (lease.id !== id) return fail('EXIT_ATTEMPT_BUSY')
    if (lease.phase !== 'ready') return fail('EXIT_NOT_PREPARED')
    committedId = id
    ended = true
    lease = null
    return { ok: true }
  }
  function abortExit(id: string): Result {
    if (!validId(id)) return fail('INVALID_EXIT_ATTEMPT')
    if (!alive || ended) return fail('EXIT_OWNER_ENDED')
    if (!lease) return fail(retired.has(id) ? 'STALE_EXIT_ATTEMPT' : 'EXIT_NOT_PREPARED')
    if (lease.id !== id) return fail('EXIT_ATTEMPT_BUSY')
    lease.cancel(fail('STALE_EXIT_ATTEMPT'))
    retired.add(id)
    lease = null
    exitLocked.value = false
    return { ok: true }
  }
  onMounted(() => { void loadPasswords() })
  onBeforeUnmount(() => {
    // Ordinary navigation keeps its best-effort flush; committed terminal exits do not write twice.
    if (!ended && revision.value > acknowledged) void persistDraft()
    alive = false
    ended = true
    exitLocked.value = true
    signalEnd(fail('EXIT_OWNER_ENDED'))
    lease = null
    committedId = null
  })
  return { passwords, passwordFilePath, hasChanges, hasLoaded, isLoading, loadError, isSaving, exitLocked,
    editPassword, addPassword, removePassword, loadPasswords, savePasswords,
    openPasswordFolder: () => open('folder'), openPasswordFile: () => open('file'),
    prepareExit, commitExit, abortExit }
}
