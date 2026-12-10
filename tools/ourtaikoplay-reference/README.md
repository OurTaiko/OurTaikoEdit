# OurTaikoPlay reference (R1.2)

The reference compiles the real, read-only OurTaikoPlay checkout at
`0ee79c11fd7314ed48873c000b84849d50c213c8`, using TJAParser v0.22.0
(`9a99b37d5701296e96e4dc370d82bea81893a025`). It never substitutes OurTaikoEdit's PlaySession.
AUTO drumrolls use the game's current 30 Hz rule. OurTaikoEdit alone adds AutoLongHitTime to schedule audio;
its schedule must agree with the reference's judged strikes.

```powershell
dotnet build tools/ourtaikoplay-reference -c Release -p:OurTaikoPlay=C:/path/to/OurTaikoPlay
tools/ourtaikoplay-reference/bin/Release/net10.0/OurTaikoPlayReference.exe song.tja --against Easy/report.json --against Oni/report.json
```

Supply all existing courses' reports of the song. For forced branches add the matching
`--route normal`, `--route expert` or `--route master`; omit it for automatic routes.
Each course's routeNotes, baseScore, kiwami, score, good/ok/bad, rolls, combo/maxCombo,
Ad-Lib, mines, gauge, clear and branch history must be SAME. Frame clocks come from the reports.
The R1.2 acceptance report records actual comparisons, files and totals.
