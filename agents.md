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
  [file-schema.json](file-schema.json) (JSON Schema) in step with every change to that payload,
  and bump `SKETCH_FILE_VERSION` when a change breaks old files.
