# Examples & Package Smoke Tests

This directory contains standalone end-user examples and pre-release smoke tests that verify the **built and packed** `anylang` NPM tarball (`anylang.tgz`) in a clean-room environment—never against local `src/`.

## Commands

Run from the repository root:

- **Quick tarball/package lint on host (no Docker):**
  ```bash
  npm run build && npm run lint:package
  ```
- **Full clean-room package smoke test (build → pack → `publint` → Docker):**
  ```bash
  npm run test:package
  ```

`scripts/test-package.sh` builds `./dist`, packs it into a fixed `anylang.tgz` archive, validates the archive with `publint` on the host, and mounts **only** `/pkg/anylang.tgz` into a clean Docker container where `examples/smoke/run-all.mjs` installs it and runs every case under `examples/smoke/cases/`.

## Adding a New Smoke Test Case

Create a new subdirectory under `examples/smoke/cases/` (e.g. `04-my-feature/`) containing one of:

- `run.mjs` — executed via `node run.mjs` (for multi-step cases such as bundler + browser tests)
- `index.mjs` — executed via `node index.mjs` (ESM)
- `index.cjs` — executed via `node index.cjs` (CommonJS)

`examples/smoke/run-all.mjs` automatically discovers and executes every case directory in alphabetical order; no registration is required.
