# LiberNote development

## Prerequisites

- Node.js 22 (see `.nvmrc`; Node.js 20.19 or newer is supported)
- npm 10 or newer
- A current Chromium-based browser
- Safari 16.4 or newer for Safari Web Extension targets
- Full Xcode selected as the active developer directory for Apple project preflight/bootstrap and `xcodebuild`

## First setup

```bash
nvm use
npm ci
npm test
npm run build
```

`npm ci` is the supported clean-install path. The old `node-sass` dependency and the checked-in npm runtime were removed during the 2026 restart.

## Development workflow

Start the extension development build:

```bash
npm run dev
```

Then open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select this repository's `dev` directory. The development background bundle listens for successful recompiles and reloads the active extension tab.

For a production bundle, run:

```bash
npm run build
```

Load the generated `build` directory to smoke-test the production output.

## Build targets

The default `npm run build` target is Chrome; `npm run build:chrome` is an explicit alias. Both write to `build/`. Safari Web Extension builds are platform-specific:

```bash
npm run build:safari:macos  # .output/safari/macos
npm run build:safari:ios    # .output/safari/ios
npm run build:safari        # both Safari resource trees
```

Use `npm run build:installables` for one isolated build of the Chrome unpacked extension/ZIP, unsigned macOS Debug app/ZIP, iOS Simulator Debug app/ZIP, and Personal Team development-signed iOS device IPA under `.output/installables/`. The command derives the Apple Development Team from the existing app and extension provisioning profiles, then synchronizes resources and builds Xcode targets only inside a copied Apple project so Xcode-generated state cannot modify the tracked project.

The device IPA requires a local Apple Development certificate, automatic provisioning, and Developer Mode on the target device. Its development profile is temporary and is not a TestFlight or App Store distribution build.

Safari targets require Safari 16.4 or newer. The Apple project declares macOS 12.0 and iOS/iPadOS 16.4 deployment targets and uses the base bundle identifier `com.chim0.LiberNote`.

## Apple host-app workflow

The Safari resources are embedded in an Apple 宿主 App. The repository tracks the official combined project at `apple/Generated/LiberNote/LiberNote.xcodeproj`; its two extension resource trees are generated and intentionally gitignored. Run the following when working with it:

```bash
npm run build:apple
npm run apple:preflight
npm run apple:customize
npm run test:apple
```

`apple:preflight` checks for the Safari resources and the full Xcode toolchain. `build:apple` rebuilds both Safari resources and synchronizes the ignored resource trees. `apple:customize` reapplies the deterministic project/resource customization. When intentional regeneration is needed, `apple:bootstrap` invokes Apple’s official `safari-web-extension-packager` and **deletes and recreates** `apple/Generated` before adding iOS to the combined project.

`npm run test:apple` validates the repository scaffold. Unsigned generic macOS and iOS `xcodebuild` builds have passed in the current environment, but no signing identity or iOS simulator runtime was available, so this is not evidence of signed device/simulator runtime validation. A physical iOS/iPadOS device requires Apple Developer Program membership and signing; a simulator requires an installed iOS runtime.

If preflight reports that Command Line Tools are selected, install full Xcode and select it locally, for example:

```bash
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
```

The active developer directory must point into the full Xcode app, not only the standalone Command Line Tools.

Safari manifests use `storage`, `tabs`, `alarms`, and `unlimitedStorage`, with website access granted by the user; they do not request the Chrome-only `downloads` permission. Users must enable the extension and grant access to the websites where it should run. The core annotation, notebook, navigation, import, and export behavior is intended for both Safari targets. macOS Safari retains the local Agent sidecar, while iOS Safari hides/disables it. Storage remains local to each browser and does not automatically sync between Chrome, macOS Safari, and iOS Safari.

## Restart baseline scope

The baseline supports:

- element and text-range notes stored in `chrome.storage.local`;
- restoring notes when a page is revisited;
- browsing notes by site and path;
- opening a note's original page;
- exporting and importing a validated JSON backup.

The notebook, popup, and options UI are still preview-quality. Search, tags, cloud sync, and a more robust relocation algorithm remain future work.

## Verification

Before committing, run:

```bash
npm test
npm run build
npm run test:e2e
npm audit --audit-level=low
git diff --check
```

The test suite covers backup validation, the storage boundary, rectangle geometry, and the Manifest V3 permission boundary. The Chromium test locks the original two-layer annotation UI, long-press `e` activation, animated element selection rectangle, and floating editor controls.

## Refactoring boundary

The annotation UX is a compatibility boundary. Refactors may reorganize storage, backup validation, diagnostics, and `sticker` internals, but must not change the selectors, event timing, DOM layers, or SCSS used by `Editor`, `ElementSelector`, and `TextSelector`. Any intentional UX change should be handled as a separate product change with its own acceptance criteria.

## Storage layout

LiberNote currently keeps a small index in `chrome.storage.local`:

- `hostnamelist` lists sites;
- each hostname stores a `pathnamelist`;
- each `hostname + pathname` key stores a `notelist`;
- each note ID points to the note record.

New element notes also store two versioned representations:

- `anchor` combines stable attributes, text, ancestry, sibling context, and a structural path. Its lifecycle resolver follows `pushState`, `replaceState`, hash navigation, and DOM mutations so temporarily missing SPA elements can be rebound when they return.
- `domSnapshot` contains sanitized DOM plus the visual CSS needed to reconstruct the element in an inert notebook iframe. The screenshot remains as a fallback for legacy notes, oversized subtrees, canvas, video, embedded documents, and shadow DOM.

The DOM snapshot is persisted before screenshot generation. A slow or failed screenshot must never prevent the element note from being saved.

Import replaces the complete local store only after the backup's references and note types have been validated.
