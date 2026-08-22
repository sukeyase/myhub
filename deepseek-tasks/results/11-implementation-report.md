# Phase 11 Implementation Report v6

> **Status**: Fixed
> **Date**: 2026-07-26
> **Platform**: Windows only

## Final Verification

| Item | Result |
|---|---|
| Tests | **1186 passed**, 1 skipped, **0 failed** (49 files) |
| Build | ✓ |
| Phase 11 tsc | **0 errors** |
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` |
| pushurl | `DISABLED` |
| push.default | `nothing` |
| SaveData | 180224 bytes, 2026-07-14 19:55:38 (unchanged) |

## Fix This Round: scopedResourceSaver queue correctness

### Production fix (`src/utils/scopedResourceSaver.ts`)

**Problem**: B queued behind A; A failed → `await prev.chain` threw → B's `saveResource` never called.

**Fix**:
- `enqueueSave` line `if (prev) await prev.chain` → `if (prev) await prev.chain.catch(() => {})`
- Predecessor failure is silently waited out; successor always runs its own `saveResource`.
- A's rejection still propagates to A's caller (via `await entry.chain` in the try/finally).
- B's own failure still rejects B's caller.
- Only successful writes update the snapshot.
- Payload is deep-cloned (`JSON.parse(d.serialized)`) before sending, ensuring stable data immune to in-place mutations after enqueue.

### Tests (`src/tests/folder-window-scoped-view.spec.ts`, 8 tests)

| Test | Coverage |
|---|---|
| A fails → B still runs, B succeeds → snapshot is B | A pending → A rejected → B proceeds, DB order A→B |
| A→B serialized: B finishes last | A succeeds, B succeeds, call order A→B, snapshot is B |
| Payload stable: mutation after enqueue | Modify item in-place while B queued → sent data is original capture |
| Different resources concurrent | r1 and r2 save in parallel |
| initSnapshots no save | 0 calls |
| Unchanged → 0 saves | 0 calls |
| One changed → 1 save | name + parentFolderId verified |
| Save failure → snapshot not updated | DB error, snapshot stays old |
