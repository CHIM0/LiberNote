# LiberNote development

## Prerequisites

- Node.js 22 (see `.nvmrc`; Node.js 20 or newer is supported)
- npm 10 or newer
- A current Chromium-based browser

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
npm audit --audit-level=low
git diff --check
```

The test suite currently covers backup validation, full-storage replacement, and the Manifest V3 permission boundary. Browser-level annotation tests are the next testing milestone.

## Storage layout

LiberNote currently keeps a small index in `chrome.storage.local`:

- `hostnamelist` lists sites;
- each hostname stores a `pathnamelist`;
- each `hostname + pathname` key stores a `notelist`;
- each note ID points to the note record.

Import replaces the complete local store only after the backup's references and note types have been validated.
