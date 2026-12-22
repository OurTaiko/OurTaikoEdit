# Rebuilding OurTaikoEdit in TypeScript: who does what

Read `docs/DESIGN.md`, `src/model/types.ts`, `src/store/types.ts`, `src/platform/types.ts`,
`src/ui/index.tsx` first. The old app (C#, Avalonia) is the reference for behaviour:
`/Users/kirisamevanilla/Repos/OurTaiko/OurTaikoEdit/src` (README.md there lists every feature);
TJAParser (C#) is in `external/TJAParser`. **Read only** there and in every other repository.

- Write only in the folders your brief names. A shared contract (`src/model/types.ts`,
  `src/store/types.ts`, `src/platform/types.ts`, `src/ui`) may be extended when you must: keep it
  compatible, keep it small, and say so in your report. Never undo others' work.
- Several people work in this one working tree. **Do not commit, stash, switch branches, reset or
  run `pnpm add`** (dependencies are installed; ask the lead for another). No pushes anywhere.
- Finish the product, not a demo: port the behaviour with its corner cases and messages. No stubs,
  no TODOs, no swallowed errors, no `any`. If something cannot be done, say so in the report.
- Style: TypeScript strict, no semicolons, single quotes, two spaces, 160 columns, named exports,
  comments in plain English that say why. Interface words go to `src/i18n/parts/<your area>.json`
  (`{key: {en, zh, ja}}`); reuse `src/i18n/strings.json` first.
- Look and feel: a dense, quiet desktop tool. Dark ink and paper, don red only for what acts, ka
  cyan for focus and selection.
- Tests: vitest in `tests/<area>*.test.ts` (OTView's in `external/OTView/tests`). Test what is
  easily broken and hard to see; run only yours while working. `npx tsc --noEmit` must be clean for
  your files at the end.
- The dev server is the lead's, at http://127.0.0.1:5290 (do not start another on that port). A
  page of your own to try things: `dev/<area>.html` + `dev/<area>.tsx`. In the built-in browser
  open your own tab (`tabs_create`) and pass its `tabId` in every call; other people use other
  tabs. Close it when done.
- Fixtures: `tests/fixtures`. Big or many charts: write generators, do not copy commercial charts.
- Report at the end: what is done, how it was checked (commands and results), what is not done,
  and anything changed outside your folders. Short.
