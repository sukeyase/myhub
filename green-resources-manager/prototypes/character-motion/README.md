# D theme character motion: isolated 2.5D experiment

Status: custom layered 2.5D prototype; not production-integrated and not a Cubism model.

## Preview

From the application repository, use an already-running Vite server and open `/prototypes/character-motion/`. Alternatively, serve the repository with `python -m http.server 4187 --bind 127.0.0.1` and open `http://127.0.0.1:4187/prototypes/character-motion/`.

Do not open `index.html` directly as a file: browser module security can prevent the script from loading. Static art remains visible in that case. No application APIs, Electron bridge or real user data are used. No dependency install is required. This folder is intentionally not wired into `App.vue`, production styling or Vite build inputs.

## Implemented

- Actual distinct generated RGBA body and head assets, each with transparent surroundings. The existing character-free lake plate is a separate scenery layer.
- Gentle 5.8-second body breathing (±0.2% scale), anchored near feet; independently translated head follows breathing.
- Independent head tilt (±0.65° idle and ±0.6° pointer response), with very small horizontal scale cue. This is a planar yaw illusion, **not actual 3D head rotation**.
- Small damped character-plane parallax; decorative CSS petal foreground uses a separate, greater parallax amplitude. The scenery plate itself stays fixed.
- Low-amplitude light overlay, pause control, layer-debug control, hidden-page requestAnimationFrame cancellation, system reduced-motion handling, passive pointer listeners and pointer-transparent decorative scene.
- Static character fallback until both layer images decode, including decode failure. No whole-integrated-background motion is used.

## Local system-time scene phases

The explicit selector defaults to **Auto · local system time**, with manual Dawn / Day / Dusk / Night choices. Its override is session-only and resets to Auto on reload. Fixed local-clock art-direction windows are:

- Dawn: 05:00–07:59
- Day: 08:00–16:59
- Dusk: 17:00–19:59
- Night: 20:00–04:59

`scene-time.mjs` uses fresh local `Date` getters, never UTC conversion or geolocation. These are fixed display schedules, **not location-based sunrise/sunset**. Automatic mode rechecks every 60 seconds, on window focus, page restore, visibility change and motion pause/resume. Clock and timezone changes are picked up at the next check; a throttled background timer is corrected when returning to the page. Manual selection remains fixed across these checks until Auto is selected again.

Dawn/day/dusk reuse the existing **character-free** `widescreen-background.png`, with dawn/dusk CSS color treatment; night uses the existing **character-free** `widescreen-dark.png`. No integrated-character plate is layered behind the separate character. Light remains a separate gentle CSS layer. This does not create four new painted scenes. No public assets, production source or build outputs were changed.

Motion pause and reduced-motion preference stop motion but do not disable scene-time checking. Thus a paused scene can still update phase, without animation. Static image fallback is preserved. Without JavaScript the static daytime preview remains, and the status explicitly says the phase feature is not loaded. Phase switching currently uses direct plate replacement rather than a crossfade; image loading may briefly expose the base background on the first night selection.

## Not implemented / acceptance gates

- No `.moc3`, `.model3.json`, Cubism SDK or editor rig. Calling this “Live2D complete” would be incorrect.
- No blink. A closed-eye image-generation request was rejected by the image tool's safety filter; no retry or alternative bypass was attempted.
- No mesh deformation, articulated hands, separated bangs or skirt physics. Body remains one planar sprite; head is another sprite. Layer separation is real, but mesh-rig expressiveness is not.
- Generated art is a matching identity interpretation, not guaranteed pixel-identical extraction of the original. The generated head changed scale despite a registration-preservation prompt; CSS compensates to align its neck and body. Root cloud-browser review at 800×545 found a continuous head/neck assembly with no obvious seam; other viewport sizes still need review.
- The character art is still daytime-derived; night applies modest CSS brightness/saturation adjustment, not a separately painted night character. Mobile composition, prolonged animation and native Electron behavior remain unverified. The short cloud-browser interaction pass is recorded below.
- Feet appear slightly ungrounded over the lake foreground in the prototype composition. Ground-plane placement and contact shadow refinement remain pending; no asset or runtime changes were made during the QA-record update.
- The fallback image is separate from the animated assembly and may visibly change when layers first decode. Crossfade and exact static-assembly parity should be considered only after registration is approved.

## Validation

`node --test prototypes/character-motion/motion.test.mjs prototypes/character-motion/scene-time.test.mjs`

All 14 deterministic motion/time/asset/source-contract checks passed after the scene-time addition: seven existing motion checks and seven new clock boundary, local-Date, override, validation, timer lifecycle, scene-source and runtime-hook checks. Script syntax checks also passed. Separately, the seven scene-time tests were rerun successfully under both `TZ=Asia/Shanghai` and `TZ=America/New_York`; these are supplemental executions of the same tests, not additional unique tests or browser timezone-change acceptance. This is not a full browser or Electron acceptance test. RGBA inspection verifies transparent exterior sample pixels and visible head/body interior pixels. Pure tests do not prove seamless visual composition.

Headless Chromium was attempted with an isolated temporary profile for a 1440×900 screenshot. The sandbox denied socket creation; the approved escalation route then failed during bwrap setup. No screenshot was produced. The root task owns desktop/browser visual review; this worker did not move the mouse or open a foreground window.

### Root cloud-browser QA — 2026-10-15

The root task subsequently verified `http://127.0.0.1:8765/prototypes/character-motion/` in its cloud browser at 800×545 and supplied these results:

- Assembled head/neck appeared continuous, with no obvious seam.
- Pause reset body/head transforms to identity; resume restored independently changing transforms and updated status. One observed body matrix had Y scale approximately 0.9982 while the head matrix showed a separate tilt component approximately 0.0086.
- The layer-debug control visibly separated the actual head and body assets.
- Screenshot: [browser-preview.jpg](qa/browser-preview.jpg).

These observations establish a short browser visual/interaction pass, not full application or native Electron acceptance. Hidden-page suspension, reduced-motion behavior and failed-image fallback retain source-contract coverage only; they were not reported as interactively tested in this browser pass. No blink, actual 3D rotation or Cubism model is claimed.

### Root cloud-browser scene-time QA — 2026-10-15

The root task subsequently reported this exact interaction scope for the clock feature:

- Initial Auto selected Night from the cloud machine's local system time.
- Manual Dusk and manual Night visibly changed the scene.
- Motion remained paused while changing scene phase.
- Returning the selector to Auto restored automatic Night and kept motion paused.
- Screenshot: [character-time-auto-night.jpg](qa/character-time-auto-night.jpg), a byte-identical copy of the root's 800×545 JPEG evidence, stored inside the prototype for a self-contained repository bundle.

This establishes the observed auto/manual and pause-preservation flow. It does **not** establish live midnight/boundary rollover, a real minute-timer wait, timezone changes, or hidden-page/resume behavior in the browser. Those clock scenarios retain deterministic/source-contract coverage as described above. No new runtime or generated-asset changes were made for this evidence update; the prototype is frozen pending further review.

## True Live2D path

Official Cubism documentation describes loading model settings from `.model3.json`, model data from `.moc3`, and textures through the renderer. A layered source art file must first be authored/rigged and exported using suitable tooling; a PNG and CSS cannot substitute for those rig files.

- https://docs.live2d.com/en/cubism-sdk-manual/model-web/
- https://docs.live2d.com/en/cubism-sdk-manual/use-framework-web/

Before integration: obtain an approved character rig or author layered artwork with clean overlap fills, confirm model and SDK licensing, verify the model manifest and texture references, and implement a separately reviewed runtime adapter with reduced-motion/static fallback. No SDK was installed and no license agreement was accepted for this prototype.

## Assets and generation

Built-in image generation was used, without external SDK downloads or CLI/API credentials. All consumed assets are persisted in `assets/`; their original generated versions remain in the workspace generated-images directory.

1. `static-character.png`: reference was the existing `public/themes/d/raster/widescreen-integrated-day-v3.png`; request extracted only the girl, preserving short dark bob, blue eyes, white blouse, blue bow/skirt, socks/shoes and clasped hands on a 1024×1536 genuinely transparent canvas.
2. `body.png`: reference was that generated character; request removed all head/hair above neck, preserved body/clothing/hands/legs/shoes and exact canvas scale/placement, and demanded transparent surroundings.
3. `head.png`: reference was the generated character; request retained only head/hair/face/neck on the same transparent canvas, with no body. The model enlarged the head; manual CSS registration compensates at 60% scale.

The PNGs have nonzero RGB colors under alpha-zero pixels; this is normal and these invisible values must not be mistaken for an opaque black/halo background. Preserve the alpha channel when processing or exporting them.
