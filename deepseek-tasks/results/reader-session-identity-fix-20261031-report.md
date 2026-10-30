# Reader session identity fix

Date: 2026-10-31 (Asia/Shanghai)  
Task: `/root/reader_session_identity_fix`  
Parent thread: `01a16425-eb5d-7801-a4df-5d155ae7e774`  
Status: implementation stopped; awaiting independent acceptance.

## Scope

Changed only the authorized GRV reader-session declaration and `src/tests/resource-reader-action-contract.spec.ts` in APP and the exact N mirror. No other production or test leaves were edited. Existing dirty work was retained.

## First-failure evidence and root cause

The preserved `terra-combined-oct31-20261031-tests-first.json` records two failures in `resource-reader-action-contract.spec.ts`:

- The explicit EPUB V2 menu flow reached the reader but left `visitedSessions` empty (`:369`). The captured log showed `RESOURCE_SCOPE_CHANGED` from `saveNovelReaderVisit`.
- The PDF page-change flow did not begin its held save (`:418`), so the same-resource reopen and late-ACK assertions were not reached.

In `GenericResourceView.vue`, `novelReaderSession` used deep `ref` while the session object was also retained in closures and `novelReaderSourceSessions`. Vue returns a reactive proxy from the deep ref; strict comparisons against the original session therefore fail. This makes the committed visit and PDF progress current-session checks reject, and the same identity mismatch also affects the EPUB callback and retirement cleanup. The prior combined-gate report reached the same source diagnosis; no fix had yet been applied there.

## Change

Changed the session holder to `shallowRef<NovelReaderSourceSession | null>`, using the existing Vue import. The holder now retains the original session object, so existing `===` checks and `Set` membership use one identity. Current/source/member guards, pending-write handling, and late-ACK checks were left intact.

Extended the authorized reader action contract spec with:

- EPUB location persistence through the actual `EbookReader` `saveLocation` prop, after the visit is recorded.
- Reader exit-owner cleanup after closing a PDF reader, observed through the existing `getPageExitOwners()` surface.

The existing EPUB visit case and PDF progress/reopen/late-ACK case remain unchanged. Existing replacement, unmount, source-scope, and missing-reader-context assertions remain unchanged.

## APP/N synchronization

The APP and N copies of `src/components/GenericResourceView.vue` and `src/tests/resource-reader-action-contract.spec.ts` were compared directly after synchronization; both target pairs were identical. No hash or unrelated synchronization was used.

## Verification boundary

The preserved first run is pre-fix evidence. Per activation, this task did not run tests, TypeScript, Build, GUI, Electron, or native tools. The added assertions and the production change have not been post-fix verified. Terra independent acceptance remains pending; implementation is not an acceptance or integration claim.
