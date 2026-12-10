# The game's judge and lyric files

The files in `Game/` are copied from OurTaikoPlay (`Assets/OurTaiko/Runtime/Core`, main
`0ee79c11`, 2026-12-09), GPL-3.0 like OurTaikoEdit; see that repository's `NOTICE` for its
authors. They are the game's pure C# play logic: the judge (`PlaySession`), the running Shinuchi
score (what each hit is worth is TJAParser's `ShinuchiScoring`), the soul gauge and its rules,
branch conditions, the kusudama, the notes' faces, the timing statistics and the backdrop's
dancers (`DancerTroupe`); and how it reads a
chart's lyric files (`LyricFile`, `LyricAss`, `LyricText`, `LyricTrack`: LRC, SRT, WebVTT, ASS/SSA).
To take a newer version, copy the same files again (`cmp` each against the game's to see which
changed). Three files here stand in for what they use of the rest of the game and of Unity:

- `PlaySettings.cs`: the one thing `PlaySession` reads of the game's settings;
- `GameStandIns.cs`: the game's `Log.Warn` and `LocalSongScanner.ReadText` (the lyric files);
- `Unity.cs`: `UnityEngine`'s `Color32`, `Color`, `Vector2`, `Mathf` and `ColorUtility`, as far
  as the lyric files use them.

The parser is TJAParser v0.22.0 (`9a99b37d`). OurTaikoEdit retains one marked extension in PlaySession: `AutoLongHitTime(int i, int k)`, to schedule AUTO hit sounds ahead. It uses the current `AutoLongRate`, including 30 Hz drumrolls. All other judge sources are compared with the real OurTaikoPlay checkout; `tools/ourtaikoplay-reference` compiles that checkout directly.
