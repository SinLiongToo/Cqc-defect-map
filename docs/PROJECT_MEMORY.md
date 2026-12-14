# Project memory (shared between AI tools)

Durable facts, decisions and gotchas for this repo. Read before starting; append after
learning something that will still matter next week. One or two lines per entry, ending
`YYYY-MM-DD · <tool>`. Fix or delete entries that turn out wrong.

## Verified facts
- Credit shown in the footer, README and `<meta name="author">`: "Created by Masa Tu,
  2026.1.15". Keep it in builds and offline snapshots. 2026-12-14 · Claude Code
- Libraries: PapaParse 5.4.1 and SheetJS xlsx 0.18.5, loaded from cdnjs on the dev page and
  inlined (`<script data-lib=...>`) in the standalone build. Same versions pinned in
  `package.json`. 2026-12-14 · Claude Code
- "Save as offline HTML" makes a full reusable copy of the tool with the data pre-loaded
  (`window.__CQC_EMBED__`); users can load new files into it offline. 2026-12-14 · Claude Code
- Zonal analysis: rings are equal-area (R·√(k/n)); denominator = usable dies plus excluded
  dies that have defects; sectors are named after notch rotation. 2026-12-14 · Claude Code
- Die background image auto-fit: finds the content box by corner-colour voting, keeps the
  largest connected band (ignores margin captions), maps it onto the die-outline GDS box.
  2026-12-14 · Claude Code

## Decisions
- CSS is inline in `index.html` and `js/app.js` is a named function, because Chrome on
  `file://` blocks `fetch` of sibling files and `cssRules` access; the snapshot copies the
  app via the inline `#appScript` or `cqcDefectMapApp.toString()`. 2026-12-14 · Claude Code
- The standalone build is minified + obfuscated (terser, then javascript-obfuscator;
  control-flow flattening, dead code and self-defending are off for size/speed). The user
  does not want to hand out the source. Obfuscation is not encryption. 2026-12-14 · Claude Code
- `dist/` is tracked in git (commit dd69ac3) so built HTML can be shared from the repo.
  Because the repo is public, this also publishes the obfuscated build. 2026-12-14 · Claude Code

## Gotchas
- Inlined scripts must not contain `</script`: the build escapes it after obfuscation and
  asserts the output is inline-safe. The snapshot escapes `<` and U+2028/U+2029 in its JSON.
  2026-12-14 · Claude Code
- In the build, the favicon regex must match the quoted href (`<link rel="icon" href="...">`);
  a `[^>]*` pattern stops at a `>` inside the SVG data URI and swallows `<style>`.
  2026-12-14 · Claude Code
- A global `input[type="number"]` rule outranks `.calib-input`; use `input.calib-input` or
  toolbar inputs stretch to full width. 2026-12-14 · Claude Code
- Test with Python Playwright (headless Chromium); block all http requests to prove the
  standalone/snapshot files really work offline. 2026-12-14 · Claude Code

## Open items
- README "Versioning" mentions a `ship` skill at `.claude/skills/ship/SKILL.md`, which is not
  in this repo. Either add it or reword the README. 2026-12-14 · Claude Code
- `npm audit` reports known vulnerabilities in xlsx 0.18.5 (the last npm release; newer
  SheetJS builds come from cdn.sheetjs.com). Not changed yet. 2026-12-14 · Claude Code
