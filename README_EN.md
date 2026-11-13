# myhub · Treasure Chest

**0.1.0** is the first standalone version of Treasure Chest, currently a Windows x64 release candidate. Give the games, comics, media and websites you want to keep a home on one searchable shelf.

[0.1.0 source](https://github.com/sukeyase/myhub/tree/codex/stage-20261111-integration-wip) · [User guide](https://github.com/sukeyase/myhub/blob/codex/stage-20261111-integration-wip/green-resources-manager/docs/user-guide.md) · [Acceptance status](https://github.com/sukeyase/myhub/blob/codex/stage-20261111-integration-wip/green-resources-manager/docs/release-status.md) · [简体中文](README.md)

- Import and organize local media and bookmarks with folders, categories, tags, favorites and library-wide search.
- View supported media, resume comics and choose how to open individual items.
- Configure game launches, track play time and bind game processes automatically or manually.
- Preview moving supported files and directories to the Recycle Bin or remove catalog records. Create, verify and restore catalog database snapshots.
- Choose from the A, B and D themes and enable frosted surfaces.

The current stage passes TypeScript and 40 focused tests covering media-group writes, the creation dialog and the exit protocol. The roundtrip tests use a simulated Electron bridge. Quitting with an in-flight media-group write in the packaged app remains to be tested end to end.

The project’s own code is available under the [MIT License](LICENSE). Third-party components and artwork retain their respective rights.
