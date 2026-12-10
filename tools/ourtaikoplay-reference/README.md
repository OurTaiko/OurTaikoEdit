# OurTaikoPlay reference

OurTaikoPlay's own judge (`Assets/OurTaiko/Runtime/Core`: `PlaySession` and what it is made of),
compiled straight from a checkout of the game, which is only read. It plays each single-player
course of a chart alone with the game's auto play, advancing it once a frame as the game's play
scene does (`PlayerLane`: `Session.Advance(time, AutoPlay)`), and prints what each ends with as
one JSON line. The chart is read as the game's `SongDefinition` reads it (the course's own block,
single side) with this repository's TJAParser submodule: v0.20.0, which the game pins from
`1fbb6311` on (at `e621a4f7` it pinned v0.19.1; the two differ in the notes `A` and `B`).

With `--against`, the all-courses video's report is checked course by course against it: the notes
of each route, base score, kiwami line, score, 良/可/不可, drumroll hits, combo and max combo, Ad-Lib
and mine hits, soul gauge, clear and the branches taken. A difference is printed as a `DIFF` line
and the exit code is 1; when all are equal the last line is `SAME`. `--against` may be given
more than once: the videos `taiko_video.py export --per-course` makes have a report each
(`render-state/<song>/<Course>/report.json`), and each course is checked against the report that
shows it, on that video's clock.

It is not part of `OurTaikoEdit.slnx`: it needs the game's sources, which are not in this repository.

```powershell
dotnet build tools/ourtaikoplay-reference -c Release -p:OurTaikoPlay=C:/path/to/OurTaikoPlay
```

```powershell
src/OurTaikoEdit.App/bin/Release/net10.0/OurTaikoEdit.exe --export-video song.tja --scene all-courses --dry-run --report song.json
```

```powershell
tools/ourtaikoplay-reference/bin/Release/net10.0/OurTaikoPlayReference.exe song.tja --against song.json
```

```powershell
tools/ourtaikoplay-reference/bin/Release/net10.0/OurTaikoPlayReference.exe song.tja --against out/render-state/song/Easy/report.json --against out/render-state/song/Oni/report.json
```

Options: `--fps N` (the frames it advances on; default 60, and the video's begin and end are taken
from the report), `--route normal|expert|master` (every branch on that route, as the video's
`route=` scene argument; compare with a report made with the same one).

Checked at OurTaikoPlay `e621a4f7eee5651b05a19fab55315fd5a292e5c2`: both acceptance songs (4 and 5
courses, one with branches) and `tests/OurTaikoEdit.UiTests/Fixtures/CourseVideo.tja` on auto and on
each forced route are `SAME`, and the game's results do not change between 30, 60, 144 and 240 frames
a second.

The videos made a course at a time were checked the same way, each course against its own video's
report: both acceptance songs as exported at 1920×1080 and 60 frames a second (9 courses), the
fixture on auto and on each forced route, and the fixture with its big notes written as
hand-holding notes (`A`, `B`). All are `SAME`, against `e621a4f7` and against
`1fbb6311` (the game commit that takes TJAParser v0.20.0).
