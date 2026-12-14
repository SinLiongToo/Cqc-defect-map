# AGENTS.md — rules for AI coding tools in this repo

This file is the single source of truth for how AI tools (Claude Code, Google Antigravity,
others) work in this repository. `CLAUDE.md` only imports it. Do not create a `GEMINI.md`
with copied rules — duplicates drift apart.

## Before you start
1. Read `docs/PROJECT_MEMORY.md` and use its facts instead of re-deriving them.
2. Check `git log` — the other tool may have pushed changes since you last worked.

## Project in one paragraph
CQC Defect Map: a static, fully client-side wafer / die defect viewer. Plain
`index.html` (CSS inline in `<style id="appStyles">`) + `js/app.js` (one named function
`cqcDefectMapApp()`), no build step for the app itself. Deployed on GitHub Pages from the
`main` branch root. `npm run build` makes an obfuscated, fully offline single-file copy in
`dist/`.

## Rules
- Keep the app build-free: it must keep working by opening `index.html` directly
  (including from `file://`). See the file:// gotchas in the memory file.
- On every user-visible change, bump `APP_VERSION` and `APP_UPDATED` at the top of
  `js/app.js`, update `README.md`, then run `npm run build` so `dist/` matches.
- Commit and push only when the user asks. End commit messages with your tool's
  co-author line.
- The GitHub repo is **public**. Never commit personal data, real customer/fab data,
  credentials, or private notes. Sample data must stay synthetic.
- Talk to the user in Traditional Chinese unless they write in another language.
- After the work, append durable facts, decisions and gotchas to
  `docs/PROJECT_MEMORY.md` (one or two lines each, ending `YYYY-MM-DD · <tool>`), and
  commit that together with the work.
