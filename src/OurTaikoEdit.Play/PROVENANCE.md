# The game's judge

The files in `Game/` are copied from OurTaikoPlay (`Assets/OurTaiko/Runtime/Core`, main
`e621a4f7`, 2026-12-06; before that `0efa6911`, 2026-11-15), GPL-3.0 like OurTaikoEdit; see that
repository's `NOTICE` for its authors. They are the game's pure C# play logic: the judge
(`PlaySession`), the Shinuchi score, the soul gauge and its rules, branch conditions, the kusudama,
the notes' faces and the timing statistics. What each judgment is worth comes, as in the game, from
the parser (`ShinuchiScoring`). The parser here is TJAParser v0.20.0, one release past the v0.19.1
that game commit pins: it reads OpenTaiko's hand-holding notes `A` and `B` as the big notes they
are. The game took v0.20.0 at `1fbb6311` without changing how one player is judged (it added the
two-player look of those notes), and `tools/ourtaikoplay-reference` built against either commit
gives the same results as the videos.

They are as the game has them but for one addition, marked `OurTaikoEdit:` in `PlaySession.cs`:
`AutoLongHitTime`, when auto play makes each hit of a drumroll or balloon, so that the editor can
sound it ahead. To take a newer version, copy the same files again and keep that addition;
`PlaySettings.cs` here stands in for the one thing they read of the game's settings.

`tools/ourtaikoplay-reference` builds the same judge straight from a checkout of the game and plays
every course of a chart with it, to check that what is played here is what the game plays.
