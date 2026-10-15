# Active versioned theme backgrounds

A and B now use `raster/widescreen-character-{day,night}-v5.png`, correcting the character-free v3 scenery candidates. A depicts 绯雪 (Hiyuki); B depicts 日代千鹤 (Chizuru Hishiro). D retains `raster/widescreen-integrated-{day,night}-v3.png`. Each pack's `activeBackgrounds` manifest entry declares the active pair independently of the ordinary/frosted surface preference.

All four A/B files were present and individually visually checked by the artwork worker before activation. They are flattened RGB PNGs, 1672×941, not animation layers. Exact generation records are kept separately in `theme-background-v5-generation.json`.

## Reference provenance

Canonical identities and visual references were audited from sukeyase/resourcemanage commit `50d4109688d3442aa4791fc2b1d7047f2b4b8fca`, directory `deepseek-tasks/assets/phase21-theme-packs/v4`. The local audit staging directory is `theme-canonical-audit-20261015`; its AUDIT.md records source verification and caveats. The v4 pack was a candidate pack, not a previously runtime-approved design. Its approved concept references support identity matching; they do not imply the entire candidate pack had production acceptance.

The active scenes include their characters. `resolveRuntimeCharacterPanel` returns null, so appearance application and system light/dark changes clear the old separate portrait CSS property. All pre-existing baseline backgrounds and portrait PNGs remain physically present and indexed. The four unpublished character-free A/B v3 drafts were moved out of the app to `WORK/evidence/character-readability-20261015/retired-v3-candidates/{a,b}/`. Its archive-manifest.json records byte counts and SHA-256 verification; they are archived drafts, excluded from runtime indexes/manifests and packaging. D's historical preferred portrait fields document retained assets rather than the active composition.

## Runtime boundaries and visual review

The runtime does not change background source, custom wallpaper path, enabled state, or user opacity. Existing appearance ownership decides whether theme, user, or no background is shown. Character safe areas are handled by layout independently of popup-only glass.

Approximate artwork bounds: A flowing sleeves x72–94%, torso80–89%, y36–91%; B x80–87%, y32–85%; D x78–86%, y37–90%. Native review must check these zones at available window widths. A flattened image cannot independently reposition its character without also cropping the scene.

Inventory is exact: A146, B147, D270 files, total563 (including eight separately opt-in category illustrations and two experimental D motion layers). Tests verify indexed paths, PNG signatures/dimensions, lighting variants, canonical identity metadata, retained old artwork, no duplicate portrait, and user/none background semantics. Native visual acceptance is separate from these automated contracts.
