# LiberNote development

## Toolchain

- Node.js 22 (`.nvmrc`)
- npm 10+
- WXT 0.21.3 / Vite 8
- React 19.2.8
- TypeScript 6.0.2 in strict mode
- Vitest 4 and Playwright 1.62

TypeScript 7.0.2 was evaluated during the migration, but the current stable `typescript-eslint` 8.65 peer range is `<6.1`. The project pins TypeScript 6.0.2 so clean installs do not require forced or legacy peer resolution.

## Setup and development

```bash
nvm use
npm ci
npm run dev
```

WXT owns extension reload and opens a dedicated Chromium profile. For a production smoke test:

```bash
npm run build
```

Load `.output/chrome-mv3` from `chrome://extensions`. The old `dev` and `build` Webpack directories are no longer used.

## Architecture

- `entrypoints/` contains WXT background, content, options, notebook and lazy screenshot entrypoints.
- `src/domain/` owns runtime-validated note and backup types.
- `src/storage/` is the note repository seam. Production uses WXT Storage; tests use the in-memory adapter.
- `src/platform/` owns typed extension messaging and browser capabilities.
- `src/content/` owns DOM anchors, editor state and the Shadow Root React UI.
- `src/main/` owns the local notebook UI.

The background service worker is the only writer. Content and extension pages use typed RPC commands and never access storage directly.

## Storage protocol

`local:libernote/root` contains:

```json
{
  "version": 1,
  "generation": "uuid",
  "ids": ["note-id"]
}
```

Each note is stored under `local:libernote/data/{generation}/notes/{id}`. Creates write the record before adding it to the root. Deletes remove it from the root before cleaning the record.

Imports validate the complete `BackupV1`, stage records in a new generation, and switch the root only after every write succeeds. Initialization removes records that are not reachable from the active root.

Legacy storage is ignored rather than deleted. To test from a clean state, remove the unpacked extension or clear its local storage in DevTools.

## Verification

Fast quality gate:

```bash
npm run check
```

This runs strict type checking, ESLint, Vitest, and a production WXT build. Real Chromium extension coverage runs separately:

```bash
npx playwright install chromium
npm run test:e2e
```

The E2E scenario verifies element notes, text notes, IME editing, colors, refresh restoration, SPA route changes, the notebook, and backup export/import.

Additional useful commands:

```bash
npm run format:check
npm audit --audit-level=low
git diff --check
```

## Current scope

Search, tags, cloud sync, UI redesign and Firefox packaging remain out of scope. The toolbar action intentionally has no popup; the content toolbar opens `main.html` through the background gateway.
