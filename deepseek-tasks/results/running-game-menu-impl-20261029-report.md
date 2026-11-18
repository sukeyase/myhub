# Running executable menus and inline folder expansion

2026-10-29 Asia/Shanghai; owner `/root/running_game_menu_impl`; parent `01a16425-eb5d-7801-a4df-5d155ae7e774`.

Status: `IMPLEMENTED_SOURCE_ONLY`; stopWrites is true. The work follows the activated running-game menu design and the folder-menu inline-expansion design. It does not establish test, type, build, Electron, or GUI acceptance.

## Changed scope

The same eight authorized leaves were updated in APP and N:

- `src/components/GenericResourceView.vue`
- `src/composables/useResourceLibraryActions.ts` — only added `terminate` to the existing resource-menu allowlist, as approved by main after the missing key was confirmed.
- `src/locales/{zh-CN,zh-TW,en,ja}/common.json` — added only `common.executableMenu.forceStopGame`, `forceStopSoftware`, `stateChangedTitle`, and `stateChangedBody`.
- New `src/tests/desktop-rebuild/running-resource-context-menu.spec.ts`.
- New `src/tests/desktop-rebuild/folder-menu-expand-inline.spec.ts`.

APP and N contain identical text for all eight leaves. The only GRV additions sit alongside the current post-R2 source; R2 changes and existing dirty content remain present. No `ResourceActionHandlers`, `BaseView`, `useResourceContextMenu`, folder owner/composable, Electron, preload, native, tool, or dist files were changed.

## Behavior implemented

For registered Game and Software resources whose class uses `launchExecutable`, GRV now builds each card's menu from its own cloned menu items and current runtime record. A running Game shows one `terminate` / `icon:stop` entry with the game force-quit copy and hides locale launch. A running Software shows the software force-quit entry. Non-running launch and locale menu items keep their original keys and handlers; other resource classes keep their current menus. Static configuration objects are not changed, and favorites remain after the primary action.

Each projected launch, locale, or terminate leaf keeps a private snapshot of its original resource/menu scope and the existing `pid/startTime`, when running. The click still passes the existing BaseView snapshot check and `useResourceLibraryActions` current-instance check. GRV then rejects stale targets and runtime changes. A menu-only launch passes its snapshot through the existing path-resolution guard; when its run state changes, it reports the translated state-change message without opening the termination dialog. The ordinary card/detail path retains its existing running confirmation behavior.

Menu terminate opens the existing confirmation for its captured resource. Confirmation rechecks the same resource/scope and runtime `pid/startTime`; a missing or changed target closes that confirmation without calling `terminateGame`. Confirmation cleanup is scoped to its menu snapshot so an older completion does not clear a newer menu target. This is a frontend snapshot guard; it does not claim atomic native process identity or resolve PID reuse/wrapper-child ownership.

The folder menu now uses the visible `folderTree` owner: a collapsed target goes through `handleFolderRecToggle`; an already expanded target is a no-op. The explicit current-page command therefore stays inline for a folder whose default click mode is window, while ordinary card clicks retain their existing window behavior. The folder slot hydration, children cache, saver, workspace schema, and old inline expansion paths were not rewritten.

## Authored source coverage

The running-resource spec uses the real GenericResourceView, BaseView, MediaCard, FunContextMenu, and resource-library adapter entry. It covers Game/Software projections, non-launch same-ID controls, launch/locale routing, normal card behavior, duplicate leaf rejection, state changes before click and during deferred path resolution, same-ID replacement, confirmation cancellation, stale `pid/startTime`, and an older termination completion leaving a newer target open. It also checks that all four locale dictionaries contain strings for the new keys.

The folder spec uses a real expandable folder card/menu and tree slot. It covers visible Novel hydration after expansion, deferred and repeated expansion, a nested folder, window-default versus explicit inline behavior, same-ID stale folder rejection after page invalidation/list reload, and the existing child-read error presentation without synthetic children or retries.

## Verification boundary

No tests, TypeScript checks, Build, GUI, Electron/native runtime, or scripts were run, per activation. Both specs are authored but unexecuted. Terra/main independent checks and real GUI behavior remain `NOT VERIFIED`. The Terra menu and folder observations in the designs remain parent-provided evidence; they were not reproduced here.
