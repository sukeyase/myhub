# running_game_menu_impl task errors

2026-10-29 Asia/Shanghai; owner `/root/running_game_menu_impl`; parent `01a16425-eb5d-7801-a4df-5d155ae7e774`.

1. A read-only lookup first targeted `src/utils/resourceAvailability.ts`; the imported service is actually `src/services/ResourceAvailabilityService.ts`. The missing-path query made no changes; subsequent source inspection used the imported path.
2. An initial combined GRV patch for splitting target-currentness from runtime-currentness did not match the latest R2 source context. It applied no changes; the implementation was split into narrow patches and re-read in APP/N.
3. The first folder-spec deferred-load fixture did not expose its deferred state to the mocked folder APIs. It was changed to an explicit `deferFolderLoad` setter before authoring further assertions. The spec was not run.
4. Source review found that `RESOURCE_MENU_KEYS` rejected `terminate` before the GRV callback. This dependency was reported to main; main approved the one additional leaf in APP/N and only the `terminate` key was added.

No tests, types, Build, GUI, Electron/native runtime, scripts, downloads, real SaveData/Backups access, or Git writes were performed. No shared queue, CURRENT, INDEX, or error ledger was edited.
