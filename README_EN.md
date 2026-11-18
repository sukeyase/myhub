# myhub · My Repository

Give your hard-drive collection a home. Put the game in “New Folder (17)”, the comic you left halfway through, and the website you keep meaning to revisit on one searchable Windows shelf.

[简体中文](README.md) · [User guide (Chinese)](green-resources-manager/docs/user-guide.md) · [Acceptance status](green-resources-manager/docs/release-status.md)

- Collect games, comics, images, video, audio, books, apps and websites. Organize them with folders, categories, tags and favorites.
- Browse supported media inside the app or choose an external program per item. Saved comic progress lets you pick up where you left off.
- Remove a catalog record or preview moving a supported local item to the Recycle Bin. Database snapshots cover catalog data. Keep your original media separately.
- Choose from the A, B and D themes, each with its own icons and artwork.

## Current build

**0.1.0** is the first standalone version of myhub and is currently a Windows x64 release candidate. An isolated Windows library was used to verify portable cold starts, database backup and restore in the unpacked app, and data retention after uninstall and reinstall.

The app uses Vue 3, Electron, TypeScript and Vite. See the [application README](green-resources-manager/README.md) for development entry points and [testing layers](green-resources-manager/docs/testing-layers.md) for test scope.

## License and credits

sukeyase maintains myhub. Original myhub code is available under the [MIT License](LICENSE). Third-party components, A/B/D characters and artwork retain their respective licenses and rights. See the [source and asset notices](NOTICE.md).

- Flash compatibility uses [Ruffle](https://ruffle.rs) under its [own license](green-resources-manager/src/third-party/ruffle-nightly-2025_12_20-windows-x86_64/LICENSE.md).
- The EPUB reader design references [vue-epub-reader](https://github.com/lyh-create/vue-epub-reader).

## Development and verification

The default branch contains the current full source. Enter `green-resources-manager` and follow the [application README](green-resources-manager/README.md) for dependencies, startup, tests and Windows builds.

The current Windows portable test layer passed **12,682 tests with 117 skipped and no failures**. TypeScript and the Vue build passed. The separate Windows-native layer passed **112 tests with 3 platform-capability skips**. Portable cold starts, installation, retained synthetic data after uninstall, and reinstall readback were tested. See the [acceptance status](green-resources-manager/docs/release-status.md) for scope and remaining gaps.
