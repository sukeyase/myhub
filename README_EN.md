# 藏宝箱 · Treasure Chest

Give your hard-drive collection a home. Put the game in “New Folder (17)”, the comic you left halfway through, and the website you keep meaning to revisit on one searchable Windows shelf.

[简体中文](README.md) · [User guide (Chinese)](green-resources-manager/docs/user-guide.md) · [Acceptance status](green-resources-manager/docs/release-status.md)

- Collect games, comics, images, video, audio, books, apps and websites. Organize them with folders, categories, tags and favorites.
- Browse supported media inside the app or choose an external program per item. Saved comic progress lets you pick up where you left off.
- Remove a catalog record or preview moving a supported local item to the Recycle Bin. Database snapshots cover catalog data. Keep your original media separately.
- Choose from the A, B and D themes, each with its own icons and artwork.

## Current build

**0.7.5** is a Windows x64 development candidate. Backup and restore were exercised in the unpacked app using a synthetic library. Portable launch is blocked in the current checks. Installation and data retention after uninstall are awaiting isolated testing.

The app uses Vue 3, Electron, TypeScript and Vite. See the [application README](green-resources-manager/README.md) for development entry points and [testing layers](green-resources-manager/docs/testing-layers.md) for test scope.

## License and credits

The project’s own code is available under the [MIT License](LICENSE). Third-party components, characters and artwork retain their respective licenses and rights.

- Flash compatibility uses [Ruffle](https://ruffle.rs) under its [own license](green-resources-manager/src/third-party/ruffle-nightly-2025_12_20-windows-x86_64/LICENSE.md).
- The EPUB reader design references [vue-epub-reader](https://github.com/lyh-create/vue-epub-reader).
