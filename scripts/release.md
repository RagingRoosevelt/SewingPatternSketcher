# Release a new version of Sewing Pattern Sketcher

Work through these steps in order, and stop to ask the user where a step says so.
Adapted from RRQuilts' release process.

1. **Check the state.** `git status` must be clean. Changes reach `main` from a feature branch: if
   the work to release is still on one, merge it (`git checkout main && git merge --no-ff <branch>`,
   asking the user which branch if it's unclear). Then `git checkout -b release/X.Y.Z`.
2. **Find what changed.** The last release is the newest `v*` tag
   (`git describe --tags --abbrev=0 --match 'v*'`; none means everything is new). Read
   `git log <tag>..HEAD` and the current `CHANGELOG.md`.
3. **The version** (major, minor or hotfix) is the user's choice. Ask if it wasn't given.
4. **Write the changelog entry** at the top of `CHANGELOG.md`, under the intro, replacing any
   `## Unreleased` section:

   ```
   ## X.Y.Z (YYYY-MM-DD)

   ### New features
   - ...

   ### Fixes
   - ...

   ### Known issues
   - ...
   ```

   Leave out empty sections. It is for people making patterns, so it lists **features**, not
   commits:
   - Name what someone can now do, or a problem that's gone, in plain words. One line each, most
     important first. An indented `  - ` line adds detail under the line above.
   - Fold all the commits behind one feature into its one line.
   - Leave out small tweaks and polish, internal changes (refactors, tests, tooling, CI), and fixes
     to things that were never released.
   - Mention a file format change only as what it means for users ("older files open and are
     upgraded"; "files saved with this version need X.Y.Z or later to open").
   - **Known issues**: ask the user. Leave the section out if there are none.
   - No em or en dashes, no semicolons joining clauses, no filler.
   - **Major changes**: a line starting `- [major] ` is major. Help lists those first in each
     section (the marker never shows). Mark nothing yourself: the user picks.
5. **Show the user** the entry and wait for their OK or edits. Then ask which lines are major
   (multi-select questions, up to four lines each) and mark the picked ones. Then update
   `ROADMAP.md`: drop what this release delivered, and ask whether the next versions' plans changed.
6. **Set the version**: `package.json` `"version"` to `X.Y.Z`. If the file format version
   (`SKETCH_FILE_VERSION`) is newer than the last release's, its fixture in
   `test/fixtures/file-versions/` is now published: freeze it.
7. **Check and commit** on the release branch: `npm test` (it checks the changelog and
   `package.json` versions match) and `npm run build`, then commit `Release X.Y.Z`.
8. **Bring `main` up to it, tag and push**: `git checkout main && git merge --ff-only release/X.Y.Z`,
   `git tag vX.Y.Z`, `git push origin main vX.Y.Z`. Every release is tagged and the tag pushed. The
   push to `main` deploys the site.
