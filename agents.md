# Agents

## Rules
- No server calls, no runtime CDN/font fetches — everything bundled and precached. Exception,
  user-initiated only: resource repositories.
- History-mode routing (clean URLs). Deep links rely on SPA fallbacks: `docs/404.html`
  copy of `index.html` (Pages), `try_files` (nginx), Workbox `navigateFallback` (SW).
- Warn before discarding unsaved work; SW update prompts, never auto-reloads.
- Wrap `localStorage` access in try/catch; fall back to defaults.
- No new dependencies (npm packages or Rust crates) without explicit user approval.
- Reuse components: extend the dialogs, lists, pickers and controls the app already has rather
  than making a new component for each task or concept. When in doubt about a big flow or
  interface (a new dialog, wizard, panel or way of working), consult the user first.
- Two dialog kinds only, sized by the `--popup-*` and `--wizard-*` variables in `src/style.css`:
  - Popup: changes a few settings (Parameters, Project Settings). All popups share one width
    and one max height, and are as tall as their content.
  - Wizard: a place to do work (Print Layouts, Print PDF, Import Pattern PDF). Takes most of the
    window, up to 1600 × 1200.
- All requirements must be tracked in [requirements.md](requirements.md).
- File format: base is plain SVG per the SVG spec; our amendment is the JSON payload in
  `<metadata id="sketcher-metadata">` (`src/model/io/svgIO.ts`). Keep
  [file-schema.json](file-schema.json) (JSON Schema) in step with every change to that payload.
  When a change breaks old files, bump `SKETCH_FILE_VERSION` and add an upgrade step in
  `src/model/io/fileLoader.ts`, plus a fixture of the new version in `test/fixtures/file-versions/`.
  Fixtures of published versions are frozen: never regenerate or edit one.
- `main` deploys the live site on every push, so it receives only releases, each a major, minor
  or hotfix version bump. Work happens on feature branches. Add each user-facing change to
  `## Unreleased` in `CHANGELOG.md` when it's made.
- Releases follow [scripts/release.md](scripts/release.md). `CHANGELOG.md` is for people sewing,
  not a commit log: features and fixes in plain words, written at release time (work in progress
  may collect under `## Unreleased`). The user picks which lines are `[major]`. `package.json`'s
  version matches the newest released changelog version (a test checks). Update `ROADMAP.md` at
  each release. Both show in the app at Help › Changelog and Help › Roadmap.

## Commands
Host needs only Docker, make, git; the Makefile runs Node and Rust in the `build` image
(`Dockerfile`). Run `make` for the list: `make dev` (`POLL=1` if edits aren't picked up),
`make test`, `make lint`, `make format`, `make build`, `make check`, `make serve`,
`make commit MSG="…"`, `make push` (refuses on `main`), `make release`.
- Port 7000 is the user's dev server: never use it, and never stop or restart a server on it. An
  agent's `make dev` serves on 7001 (the Makefile sees `CLAUDECODE` or `AI_AGENT` and refuses
  `PORT=7000`); if 7001 is taken, use `PORT=7002` and so on.
