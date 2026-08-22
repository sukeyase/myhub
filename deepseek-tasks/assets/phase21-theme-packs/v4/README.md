# Phase 21 ABD character-driven theme assets v4

This directory is a candidate asset pack. It is not connected to the product runtime.

## Theme identities

- `a`: Hiyuki. Crystal archive, frost, restrained red ribbon, black-gold hardware, decisive and elegant.
- `b`: Chizuru Hishiro. Quiet library, search notebook, muted green, navy and cream, black-cat communication motif.
- `d`: Tiara Basori. Student-council order, sky blue, layered bows, hydrangea, earnest/flustered contrast.

## Position is selected by function

- `workspace-background-character-left.png`: library/grid workspace; character remains at the left edge.
- `detail-background-character-right.png`: details and recommendations; character remains at the right edge.
- `welcome-background-character-center-bottom.png`: onboarding and empty library; character remains below the title/action safe area.

All three themes provide all three position roles. A theme is never permanently bound to one side.

## Scale tiers

- L0, 14-20 px: code-native pure symbols only. Never use a face or full character.
- L1, 24-32 px: functional symbol plus one theme motif (frost/ribbon, black-cat tab, blue bow).
- L2, 48-96 px: character object, hand, expression or accessory may appear.
- L3, 256 px and above: use the six files in `<theme>/large/`.
- L4, page background: use the three functional position variants.

The six L3 assets per theme are `import`, `search`, `favorite`, `game`, `books`, and `empty`. The source boards are retained for review and future recropping.

## Runtime rules

- Do not place complete character art below 48 logical pixels.
- Do not scale generated raster icons upward beyond their native dimensions.
- Keep interactive labels and primary controls out of character silhouettes.
- Use `cover` only when the declared safe area remains visible; otherwise use `contain` plus a theme color fill.
- Do not directly ship files under `references/`.
- Do not replace existing runtime assets until visual acceptance is complete.

## Reference policy

Official pages and user-provided character cards determine face, hair, primary costume and identity. Fan art may only supplement pose or clothing ideas and must never override official identity. The generated assets are new compositions; source images are not pasted into the final layout.

