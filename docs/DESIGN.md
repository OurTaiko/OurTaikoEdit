# How it is put together

OurTaikoEdit is a taiko chart editor in TypeScript: Monaco for the code, OTView (PixiJS) for the
lane and the play scene, and TJAParser in TypeScript for everything the editor knows of a chart.
It runs in a browser (on its own, or inside net.ourtaiko.org) and on the desktop (Electron).

## Rules

1. **The text is the only truth.** A change on the timeline becomes text edits, Monaco applies them
   as one undoable change, and the chart is read again. Nothing keeps a second model of the chart.
2. **One reader.** `external/TJAParser-TypeScript` reads charts for the player and for the editor
   (OTView's own submodule of it is not used here: `vite.config.ts` gives both this one); the
   editor's side of TJAParser (diagnostics, completion, formatting …) is `src/tja/analysis`, over what
   that parser notes of where things are written when an editor asks it to (`recording.ts`).
   The C# TJAParser is the reference both are compared with.
3. **One clock.** While playing, the playhead is `player.time`, asked for every frame. Times are
   seconds on the audio's clock everywhere, as `ChartNote.time`.
4. **The last good picture stays** while the text does not parse; the timeline is read-only then
   (`chartIsCurrent`).
5. **OTView only plays back.** It shows and sounds what a session judged and never takes a press.
   Playing by hand is `src/play`: it judges with OTView's rules (`otview/play`, which recorded plays
   need too) and hands the player its session (`player.showPlay`). The Don and the nameplate are
   neither OTView's nor the editor's: net.ourtaiko.org draws them and gives them through `src/embed`
   (`lane/figures.ts`); on the desktop there are none.
6. **Files only through `platform()`**, words only through `t`/`useT`, colours only from
   `styles.css` / `ui/palette.ts`, controls only from `src/ui`.

## Parts

| Folder | What | Exports the others use |
|---|---|---|
| `external/TJAParser-TypeScript` | TJAParser's reading of charts in TypeScript | `tjaparser` |
| `external/OTView/src/play` | the game's judging rules | `otview/play` |
| `external/OTView/src/engine`, `src/ui` | the player | `otview` (`Player`) |
| `src/model` | what the editor knows of a chart (types), text edits, the timeline's grid | `types.ts`, `text.ts`, `grid.ts` |
| `src/tja` | `ChartLanguage` for TJA: `language.ts`, `editing.ts`, over TJAParser's editor API in TypeScript (`analysis/`) | `createTja()` |
| `src/store` | settings, the open chart's store | `createEditor`, `useEditor`, `useEditorStore`, `useSettings` |
| `src/code` | Monaco | `<CodeEditor/>` |
| `src/lane` | the open chart's one player (`laneOf`), lane preview, lyrics, the chart's movie and picture, hit sounds, video export | `<LaneView/>`, `<ExportDialog/>`, `laneOf` |
| `src/play` | playing the chart by hand: presses, the live session, the play scene | `<PlayScene/>` |
| `src/timeline` | the timing timeline and its tools | `<Timeline/>` |
| `src/app` | the scenes, dialogs, projects, new project, settings | |
| `src/embed` | inside net.ourtaiko.org: a chart from its page, its Don and nameplate | |
| `src/platform` | browser and desktop files, ffmpeg, where OurTaiko's published files are (`distribution.ts`) | `platform()` |
| `src/media` | converting audio and video, text encodings | `<TranscodeView/>`, `encoding.ts` |
| `src/importers` | chart from a picture | `importChartImage` |
| `desktop` | Electron's main process and preload | |
