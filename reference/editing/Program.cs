using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using OurTaiko;
using OurTaikoEdit.Core.Languages;
using OurTaikoEdit.Core.Localization;
using OurTaikoEdit.Tja;

// Random charts and timeline edits, done by the old app's C#: `dotnet run -- <seed> <count> <file>`
// writes one line of JSON an edit, with the text it was done to (left out when it is the text the
// line before ended with), and the text or the message that came of it. tests/editing.test.ts does
// the same edits in TypeScript and expects the same.

int seed = int.Parse(args[0]), count = int.Parse(args[1]);
var random = new Random(seed);
var tja = new TjaLanguage();
Loc.Instance.Language = "en";
var json = new JsonSerializerOptions { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
using var output = new StreamWriter(args[2], false, new UTF8Encoding(false));

NoteKind[] shortKinds = { NoteKind.Don, NoteKind.Ka, NoteKind.BigDon, NoteKind.BigKa, NoteKind.Mine, NoteKind.AdLib, NoteKind.Kadon };
NoteKind[] longKinds = { NoteKind.Roll, NoteKind.BigRoll, NoteKind.Balloon, NoteKind.Kusudama };
int[] divisions = { 4, 8, 12, 16, 24, 32, 48, 64, 96, 192 };

T Pick<T>(IReadOnlyList<T> from) => from[random.Next(from.Count)];
bool Chance(double p) => random.NextDouble() < p;

string? last = null, text = null;
int chain = 0;
for (int written = 0; written < count;)
{
    if (text == null || chain++ > 12 || text.Length > 6000) { text = MakeChart(); chain = 0; }
    int blocks = tja.Analyze(text, 0).Blocks.Count;
    int block = blocks == 0 ? 0 : random.Next(blocks);
    var analysis = tja.Analyze(text, block);
    // A chart with errors takes no edits: seldom worth a line.
    if (analysis.HasErrors && !Chance(0.05)) { text = null; continue; }
    var (op, result) = Edit(analysis);
    if (op == null) { text = null; continue; }
    string? after = result is { Ok: true } ? TextEdits.Apply(text, result.Edits) : null;
    output.WriteLine(JsonSerializer.Serialize(new { text = text == last ? null : text, block, op, after = after == text ? "" : after, error = result?.Error }, json));
    written++;
    last = text;
    if (after != null) last = text = after;
}
return 0;

// ---- Edits.

(object? Op, EditResult? Result) Edit(ChartAnalysis a)
{
    var editing = tja.Editing;
    if (a.Measures.Count == 0) return (null, null);
    switch (random.Next(20))
    {
        case 0: case 1: case 2: case 3: case 4: case 5: case 6:
        {
            var remove = Chance(0.3) ? Some(a) : new List<int>();
            var place = new List<(NotePlacement, object)>();
            for (int n = remove.Count > 0 && Chance(0.5) ? 0 : random.Next(1, 5); n > 0; n--)
            {
                bool isLong = Chance(0.35), partner = Chance(0.2);
                var kind = isLong ? Pick(longKinds) : Pick(shortKinds);
                var at = Place(a);
                GridPosition? end = isLong && !Chance(0.03) ? Place(a, at.Measure) : null;
                place.Add((new NotePlacement(at, kind, end, partner), new { at = Json(a, at), kind = (int)kind, end = end is { } e ? Json(a, e) : null, partner }));
            }
            return (new { name = "edit", remove, place = place.Select(p => p.Item2) },
                editing.Edit(a, remove.Select(i => a.Chart!.Notes[i]).ToList(), place.Select(p => p.Item1).ToList()));
        }
        case 7: case 8: case 9: case 10:
        {
            // Notes moved by grid steps, as the editor does it.
            var notes = Some(a);
            int division = Pick(divisions), steps = random.Next(-division, division + 1);
            var row = (BranchRoute)random.Next(3);
            var op = new { name = "move", notes, division, steps, row = (int)row };
            var places = new List<NotePlacement>();
            foreach (int i in notes)
            {
                var n = a.Chart!.Notes[i];
                var grid = new MeasureGrid(a, n.BranchId >= 0 ? n.Route : row, division);
                double beats = steps * 4.0 / division;
                if (grid.BeatOf(n) is not { } beat || grid.At(beat + beats) is not { } at) return (op, null);
                GridPosition? end = null;
                if (n.IsLong)
                {
                    if (grid.BeatOf(n, tail: true) is not { } tail || grid.At(tail + beats) is not { } e) return (op, null);
                    end = e;
                }
                places.Add(new NotePlacement(at, n.Kind, end, n.Partner));
            }
            return (op, editing.Edit(a, notes.Select(i => a.Chart!.Notes[i]).ToList(), places));
        }
        case 11: case 12: case 13:
        {
            var at = Inside(Place(a));
            var kind = Pick(Enum.GetValues<ChartEventKind>());
            if (kind == ChartEventKind.Measure && Chance(0.7)) at = at with { Step = 0 };
            string? value = kind switch
            {
                ChartEventKind.Tempo => Pick(new[] { "60", "180", " 204.5 ", "" }), ChartEventKind.Scroll => Pick(new[] { "0.5", "2", "1+2i" }),
                ChartEventKind.Measure => Pick(new[] { "3/4", "4/4", "5/8" }), ChartEventKind.Delay => Pick(new[] { "0.25", "-0.05" }), _ => null,
            };
            return (new { name = "insertEvent", at = Json(a, at), kind = char.ToLowerInvariant(kind.ToString()[0]) + kind.ToString()[1..], value }, editing.InsertEvent(a, at, kind, value));
        }
        case 14:
        {
            if (a.Commands.Count == 0) goto case 11;
            int i = random.Next(a.Commands.Count);
            if (Chance(0.4)) return (new { name = "removeCommand", command = i }, editing.RemoveCommand(a, a.Commands[i]));
            string value = Pick(new[] { "150", " 2 ", "3/4", "0.1" });
            return (new { name = "changeCommand", command = i, value }, editing.ChangeCommand(a, a.Commands[i], value));
        }
        case 15:
        {
            if (a.Commands.Count == 0) goto case 11;
            int i = random.Next(a.Commands.Count);
            var to = Inside(Place(a));
            if (Chance(0.4)) to = to with { Step = 0 };
            return (new { name = "moveCommand", command = i, to = Json(a, to) }, editing.MoveCommand(a, a.Commands[i], to));
        }
        case 16:
        {
            int m = random.Next(a.Measures.Count);
            string condition = Pick(new[] { "p,60,85", " r,1,2 ", "s,1000,2000" });
            return (new { name = "insertBranch", measure = m, condition }, editing.InsertBranch(a, a.Measures[m], condition));
        }
        case 17:
        {
            if (a.Branches.Count == 0) goto case 16;
            int b = random.Next(a.Branches.Count);
            var keep = (BranchRoute)random.Next(3);
            return (new { name = "removeBranch", branch = b, keep = (int)keep }, editing.RemoveBranch(a, a.Branches[b], keep));
        }
        case 18:
        {
            if (Chance(0.3))
            {
                string file = Pick(new[] { "song.ogg", "a b.mp3" });
                return (new { name = "setAudio", file }, editing.SetAudio(a, file));
            }
            double time = Math.Round(random.NextDouble() * 10 - 2, 4);
            return (new { name = "moveStart", time }, editing.MoveStart(a, time));
        }
        default:
        {
            string course = Pick(new[] { "Easy", "Normal", "Hard", "Oni", "Edit", "4", "Tower" });
            int level = random.Next(0, 13), from = random.Next(-1, a.Blocks.Count);
            bool tempo = Chance(0.7), branches = Chance(0.5), gogo = Chance(0.5);
            ImportedBlock? imported = null;
            if (Chance(0.15)) imported = new ImportedBlock(Pick(new[] { 120, 187.5 }), Chance(0.5) ? new int?[] { 3, null, 7 } : Array.Empty<int?>(), Chance(0.8) ? new[] { "1000,", "7008,", "7008," } : new[] { "#BPMCHANGE x", "1," });
            return (new
            {
                name = "insertBlock",
                block = new { course, level, from, tempo, branches, gogo, imported = imported == null ? null : new { bpm = imported.Bpm, balloonHits = imported.BalloonHits.Select(h => h ?? -1), body = imported.Body } },
            }, editing.InsertBlock(a, new NewBlock(course, level, from, tempo, branches, gogo, imported)));
        }
    }
}

List<int> Some(ChartAnalysis a)
{
    int notes = a.Chart?.Notes.Count ?? 0;
    if (notes == 0) return new List<int>();
    int from = random.Next(notes), some = random.Next(1, 7);
    return Enumerable.Range(from, Math.Min(some, notes - from)).Where(_ => some == 1 || Chance(0.8)).ToList();
}

// A place on the grid; near a measure when there is one to be near.
GridPosition Place(ChartAnalysis a, MeasureView? near = null)
{
    int index = near == null ? random.Next(a.Measures.Count) : Math.Clamp(near.Index + Pick(new[] { 0, 0, 0, 1, 1, 2, -1 }), 0, a.Measures.Count - 1);
    var m = a.Measures[index];
    int steps = Math.Max(1, (int)Math.Round(Pick(divisions) * m.Length));
    int step = random.Next(steps);
    if (Chance(0.02)) step = steps;
    // Often a slot that is written.
    if (m.Slots.Count > 0 && Chance(0.4)) (step, steps) = (random.Next(m.Slots.Count), m.Slots.Count);
    return new GridPosition(m, step, steps, (BranchRoute)random.Next(3));
}

// The old app does not look for a command written past its measure.
GridPosition Inside(GridPosition at) => at with { Step = Math.Min(at.Step, at.Steps - 1) };

object Json(ChartAnalysis a, GridPosition at) => new { measure = at.Measure.Index, step = at.Step, steps = at.Steps, route = (int)at.Route };

// ---- Charts.

string MakeChart()
{
    var s = new StringBuilder();
    void Line(string line) => s.Append(line).Append('\n');
    if (Chance(0.8)) Line("TITLE:Random");
    if (Chance(0.8)) Line("BPM:" + Pick(new[] { "120", "170", "204.5", "60" }) + (Chance(0.1) ? " // tempo" : ""));
    if (Chance(0.5)) Line("WAVE:old.ogg");
    if (Chance(0.6)) Line("OFFSET:" + Pick(new[] { "-1", "0", "-1.234", "0.5 // was", "x" }));
    if (Chance(0.3)) Line("BALLOON:" + Counts());
    if (Chance(0.1)) Line("BALLOONEXP:" + Counts());
    var courses = new[] { "Easy", "Normal", "Hard", "Oni", "Edit" }.OrderBy(_ => random.Next()).Take(Chance(0.6) ? 1 : 2).ToList();
    foreach (string course in courses)
    {
        if (Chance(0.4)) Line("");
        Line("COURSE:" + course);
        Line("LEVEL:" + random.Next(1, 11));
        if (Chance(0.6)) Line(Pick(new[] { "BALLOON:", "BALLOONNOR: " }) + Counts() + (Chance(0.2) ? " // hits" : ""));
        if (Chance(0.3)) Line("BALLOONEXP:" + Counts());
        if (Chance(0.3)) Line("BALLOONMAS:" + Counts());
        Line(Chance(0.05) ? "#START P1" : "#START");
        for (int parts = random.Next(1, 4); parts > 0; parts--)
        {
            Measures(random.Next(1, 4));
            if (!Chance(0.4)) continue;
            Line("#BRANCHSTART " + Pick(new[] { "p,60,85", "r,1,2", "s 100,200", "p, 0, 100" }));
            int length = random.Next(1, 3);
            foreach (string route in new[] { "#N", "#E", "#M" }.OrderBy(_ => Chance(0.8) ? 0 : 1).Where(_ => Chance(0.85)).ToList()) { Line(Chance(0.1) ? route.ToLowerInvariant() : route); Measures(length); }
            if (Chance(0.85)) Line("#BRANCHEND");
        }
        if (Chance(0.05)) Line("1010");
        Line("#END");
    }
    string text = s.ToString();
    if (Chance(0.1)) text = text.TrimEnd('\n');
    return Chance(0.2) ? text.Replace("\n", "\r\n") : text;

    string Counts() => string.Join(",", Enumerable.Range(0, random.Next(0, 5)).Select(_ => random.Next(1, 40))) + Pick(new[] { "", "", "", "", ",", ",x" });

    void Measures(int n)
    {
        for (; n > 0; n--)
        {
            if (Chance(0.25)) Command();
            if (Chance(0.1)) { Line(Chance(0.8) ? "," : " , // rest"); continue; }
            int slots = Pick(new[] { 1, 2, 3, 4, 4, 8, 8, 12, 16, 16, 24, 5, 48 });
            var line = new StringBuilder(Chance(0.05) ? "  " : "");
            for (int i = 0; i < slots; i++)
            {
                if (i > 0 && Chance(0.03)) { Line(line.ToString()); line.Clear(); if (Chance(0.7)) Command(); }
                if (Chance(0.02)) line.Append(' ');
                char c = Pick("0000000112212341200AB57967CFG".ToCharArray());
                // A long note's end, mostly further on in its measure.
                if (c is '5' or '6' or '7' or '9' && i + 1 < slots && Chance(0.9))
                {
                    int length = random.Next(1, slots - i);
                    line.Append(c).Append(c is '7' or '9' && Chance(0.1) ? "[12]" : "").Append('0', length - 1).Append('8');
                    i += length;
                    continue;
                }
                line.Append(Chance(0.01) ? '8' : c);
            }
            line.Append(',');
            if (Chance(0.05)) line.Append(" // text");
            if (Chance(0.07)) { s.Append(line); continue; }
            Line(line.ToString());
        }
    }

    void Command()
    {
        if (s.Length > 0 && s[^1] != '\n') Line("");
        Line(Pick(new[] { "#BPMCHANGE 180", "#BPMCHANGE 95.5", "#SCROLL 2", "#SCROLL 0.5 // slow", "#GOGOSTART", "#GOGOEND", "#MEASURE 3/4", "#MEASURE 4/4", "#DELAY 0.1", "#BARLINEOFF", "#BARLINEON", "#SECTION", "#scroll 1.5" }));
    }
}
