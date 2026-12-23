# Agents

## Rules
- No server calls, no runtime CDN/font fetches — everything bundled and precached. Exception,
  user-initiated only: resource repositories.
- History-mode routing (clean URLs). Deep links rely on SPA fallbacks: `docs/404.html`
  copy of `index.html` (Pages), `try_files` (nginx), Workbox `navigateFallback` (SW).
- Warn before discarding unsaved work; SW update prompts, never auto-reloads.
- Wrap `localStorage` access in try/catch; fall back to defaults.
- No new dependencies (npm packages or Rust crates) without explicit user approval.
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
