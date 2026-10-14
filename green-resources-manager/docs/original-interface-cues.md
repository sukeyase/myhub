# Source-defined interface cue provenance and behavior

Created 2026-10-14 for the Treasurebox default-asset retirement batch.

## Origin

`src/utils/interfaceCues.ts` contains newly written oscillator scores and envelopes. They are generated directly with browser Web Audio sine oscillators and gain automation. No recording, inherited MP3, uploaded sound, fetched resource, encoded sample, external sound library, or reference imitation is used. The source itself is the reproducible design; no generated binary asset is required. This record describes creation and implementation, not a legal determination about the retired clips.

| Cue | Frequencies | Note duration | Gap | Peak gain |
| --- | --- | --- | --- | --- |
| Logo unlock | 440, 660 Hz | 60 ms | 15 ms | 0.04 |
| Screenshot success | 880 Hz | 45 ms | none | 0.04 |
| Achievement | 440, 550, 660 Hz | 75 ms | 15 ms | 0.04 |

Each note has a 5 ms linear attack and linear release to zero. One score may be active at once; overlapping requests are dropped. Nodes disconnect on completion. Page teardown stops active nodes, disconnects them, and closes the lazily created context. Missing or failed audio APIs are harmless to the successful application action.

If the context is suspended, the utility requests resume and drops that cue. It never replays a queued cue when asynchronous resume finishes, avoiding late audio after the originating owner has gone away. A later invocation can play if the context is running. Playback is best effort; autoplay restrictions are not disabled.

## Retired payloads

Removed only the following source files and corresponding explicit electron-builder file entries:

- `public/unlock.mp3`, SHA-256 `ae8b83eba64c1c4f32645ddb249fe9ac301965dfd40f503ee84eb4dbe228c97e`
- `public/camera.mp3`, SHA-256 `2cfb785eb275971c91c25e9775b1a6ea728be16296feef821541c9dcd99cf77e`
- `public/achievement.mp3`, SHA-256 `85c045d17e860e2ca5549e633cdf4df3e8462f30c099295ec04e9ff86628770b`

The three consumer wrapper methods and screenshot composable export remain. Logo state and `serect_click`, successful screenshot callbacks and cover updates, achievement save confirmation and instance-owned notification timing are unchanged. External `achievementUtils` behavior is unchanged; no extra cue was added there. No user settings were migrated. User audio playback, mute/volume settings, custom paths/assets/labels, native notification semantics, accepted A/B/D themes, Tianai, product marks and license notices are unchanged.

## Validation scope

Focused tests cover exact score/envelope scheduling, bounded overlap, node/page cleanup, absent/throwing APIs, failed/resolved resume without delayed replay, logo state and achievement under audio failure, source/package retirement, screenshot lifecycle and cover saves, and achievement persistence/exit timing. Lifecycle tests now observe the cue interface instead of HTML media playback; their action/persistence/notification assertions remain.

This batch does not claim listening validation, a rebuilt distribution, a verified installer, a full portable aggregate, native Windows validation, or a real application launch. A fresh production build must remove the old copied MP3s from dist before packaging; `dist/**/*` remains a package input. Inspect the fresh bundle/package separately. Mock scheduling tests do not establish audible quality or platform autoplay behavior.
