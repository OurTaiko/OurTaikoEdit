using System.Globalization;
using System.Text;
using System.Text.Json;
using OurTaiko;
using OurTaiko.Corpus;
using OurTaikoEdit.Core.Languages;
using OurTaikoEdit.Core.Localization;
using OurTaikoEdit.Tja;

// sh reference/editor/run.sh [scale]: what the C# editor API and the old app's TjaLanguage answer
// about many charts, for the TypeScript to be compared with. Written to reference/out/editor:
// library.jsonl (tests/analysis-reference.test.ts) and language.jsonl
// (tests/language-reference.test.ts), a chart a line, with its text; and the same of the few
// small charts in Golden, which run.sh copies to those tests' golden files.
// `scale` multiplies the generated charts (default 1).
//
// Every answer is a list of strings, one per item, its parts separated by tabs: the tests write
// theirs the same way (analysis-snapshot.ts, language-snapshot.ts), and a difference reads as a line.

int scale = args.Length > 0 ? int.Parse(args[0]) : 1;
string root = AppContext.BaseDirectory;
while (!File.Exists(Path.Combine(root, "reference", "editor", "Program.cs"))) root = Path.GetDirectoryName(root) ?? throw new InvalidOperationException("Not in the repository.");
string output = Path.Combine(root, "reference", "out", "editor");
Directory.CreateDirectory(output);
string[] languages = { "en", "zh", "ja" };
var json = new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

var golden = Cases.Golden().ToList();
var charts = golden.Concat(Cases.Broken()).ToList();
foreach (string file in Directory.GetFiles(Path.Combine(root, "external/TJAParser-TypeScript/tests/cases"), "*.tja").Concat(Directory.GetFiles(Path.Combine(root, "tests/fixtures"), "*.tja")).Order(StringComparer.Ordinal))
    charts.Add((Path.GetFileName(file), new UTF8Encoding(false).GetString(File.ReadAllBytes(file))));
for (int seed = 0; seed < 20 * scale; seed++) charts.Add(($"clean-{seed}", ChartCorpus.Generate(seed, 8 + seed % 8, messy: false, courses: 1 + seed % 3)));
for (int seed = 0; seed < 60 * scale; seed++) charts.Add(($"messy-{seed}", ChartCorpus.Generate(1000 + seed, 6 + seed % 10, messy: true, courses: 1 + seed % 3)));
for (int seed = 0; seed < 220 * scale; seed++)
    charts.Add(($"mutated-{seed}", ChartCorpus.Mutate(ChartCorpus.Generate(2000 + seed % 80, 6, messy: seed % 2 == 1, courses: 1 + seed % 2), seed)));

int crashes = 0;
// How many places of a longer text are asked about, on each of the two counts in Places.
int spread = 14;
Write("library", charts.Prepend((SchemaName, "")).ToList(), Library);
Write("language", charts, Language);
spread = 4;
Write("library-golden", golden.Prepend((SchemaName, "")).ToList(), Library);
Write("language-golden", golden, Language);
Console.WriteLine($"{charts.Count} charts, {crashes} the C# library cannot read, in {output}");

void Write(string name, List<(string Name, string Text)> of, Func<string, int, Dictionary<string, List<string>>> read)
{
    using var file = new StreamWriter(Path.Combine(output, name + ".jsonl"), false, new UTF8Encoding(false));
    for (int i = 0; i < of.Count; i++)
    {
        Dictionary<string, List<string>>? answers = null;
        string? crash = null;
        try { answers = of[i].Name == SchemaName ? Schema() : read(of[i].Text, i); }
        catch (Exception e) { crash = e.GetType().Name; crashes++; }
        file.Write(JsonSerializer.Serialize(new { name = of[i].Name, text = of[i].Text, crash, answers }, json));
        file.Write('\n');
    }
}

// ---- src/tja/analysis.

// Every command, header and kind of diagnostic, for the first line of the file.
Dictionary<string, List<string>> Schema()
{
    var a = new Answers();
    foreach (var k in TjaSchema.Commands.Concat(TjaSchema.Headers))
    {
        a.Add("keywords", k.Name, k.Scope, k.Origin, k.InHash, k.OnError, k.Section, k.SummaryIn("en"), k.SummaryIn("zh"), k.SummaryIn("ja"), TjaHover.Signature(k));
        foreach (var p in k.Parameters) a.Add("parameters", k.Name, p.Name, p.Type, p.Optional, p.Unit, string.Join(" ", p.Values));
    }
    object[] holes = { "{0}", "{1}" };
    foreach (var kind in TjaDiagnosticKind.All)
        a.Add("kinds", kind.Code, kind.Severity, kind.FromParser, kind.Format, TjaMessages.Format(kind, "en", holes), TjaMessages.Format(kind, "zh-cn", holes), TjaMessages.Format(kind, "ja", holes));
    return a.Lists;
}

Dictionary<string, List<string>> Library(string text, int index)
{
    var a = new Answers();
    var doc = new TjaDocument(text);
    foreach (var t in doc.Syntax) a.Add("syntax", t.Kind, S(t.Span), t.Note);
    foreach (var b in doc.Blocks) a.Add("blocks", b.Course, b.Side, b.Line, S(b.StartSpan), S(b.EndSpan));
    foreach (var d in doc.Diagnostics())
    {
        a.Add("diagnostics", d.Code, d.Severity, d.Line, S(d.Span), d.Message, d.MessageIn("en"), d.MessageIn("zh"), d.MessageIn("ja"));
        foreach (string language in languages)
            foreach (var fix in TjaQuickFix.For(doc, d, language)) Action(a, "fixes", fix);
    }
    foreach (var r in TjaFolding.Ranges(doc)) a.Add("folds", r.Kind, r.StartLine, r.EndLine);
    foreach (var h in TjaSummary.Hints(doc, new TextSpan(0, text.Length))) a.Add("hints", h.Offset, h.Label);
    foreach (var s in TjaSummary.Blocks(doc))
        a.Add("summaries", s.Block.Line, s.Hash, s.Duration, Counts(s.Notes), Counts(s.Combo), Counts(s.PeakPerSecond), s.TitleIn("en"), s.TitleIn("zh"), s.TitleIn("ja"));
    foreach (int resolution in new[] { 0, 16, 48 })
        foreach (var e in TjaFormat.Edits(doc, resolution)) a.Add("format", resolution, S(e.Span), e.NewText);
    foreach (var b in doc.Blocks) Analysis(a, doc, b);
    foreach (int offset in Places(doc, index)) At(a, doc, offset);
    return a.Lists;
}

void Analysis(Answers a, TjaDocument doc, TjaDocumentBlock b)
{
    var r = doc.Analyze(b.Course, b.Side);
    a.Add("analyses", b.Course, b.Side, S(r.StartSpan), S(r.EndSpan), r.HasErrors, r.Chart == null ? null : ChartHash.Of(r.Chart));
    foreach (var d in r.Diagnostics) a.Add("blockDiagnostics", d.Code, d.Line, S(d.Span), d.Message);
    if (r.Chart == null) return;
    foreach (string w in r.Chart.Warnings) a.Add("warnings", w);
    foreach (var m in r.Measures)
        a.Add("measures", m.Index, m.PlayedIndex, S(m.Span), m.StartTime, m.EndTime, m.Bpm, m.Length, m.Slots, m.BranchId, m.Route, r.Chart.Bars.IndexOf(m.Bar));
    foreach (var route in Enum.GetValues<BranchRoute>()) a.Add("played", route, string.Join(" ", r.Played(route).Select(m => m.Index)));
    foreach (var n in r.Chart.Notes)
        a.Add("notes", n.Kind, n.Time, n.EndTime, Span(r, n), r.SourceMap.TryGetTailSpan(n, out var tail) ? S(tail) : null);
    foreach (var n in r.Chart.Bars) a.Add("bars", n.Time, Span(r, n));
    void Items(string name, IEnumerable<object> items) { foreach (var item in items) a.Add("items", name, Span(r, item)); }
    Items("branch", r.Chart.Branches); Items("section", r.Chart.Sections); Items("judge", r.Chart.JudgeMoves);
    Items("gogo", r.Chart.Gogos); Items("tempo", r.Chart.Tempos); Items("alpha", r.Chart.LaneAlphas);
    foreach (var route in Enum.GetValues<BranchRoute>())
        foreach (double part in new[] { 0, 0.31, 0.77 })
            a.Add("near", route, part, r.NoteNear(r.Chart.Duration * part, route) is { } near ? r.Chart.Notes.IndexOf(near) : null);
    foreach (string language in languages)
        if (TjaQuickFix.InlineBalloons(doc, b.Course, b.Side, language: language) is { } inline) Action(a, "inline", inline);
}

void At(Answers a, TjaDocument doc, int offset)
{
    a.Add("places", offset);
    var (line, column) = doc.Lines.Position(offset);
    a.Add("positions", offset, line, column, doc.Lines.Offset(line, column), doc.BlockAt(offset)?.Line);
    foreach (string language in languages)
        a.Add("completion", offset, language, string.Join("\n", TjaCompletion.At(doc, offset, language: language).Select(i => $"{i.Kind} {i.Label} {S(i.Replace)} {i.Insert} {i.Detail}")));
    foreach (string language in languages)
        if (TjaHover.At(doc, offset, language: language) is { } h)
            a.Add("hover", offset, language, S(h.Span), h.Markdown, h.Note?.Time, h.Tail, h.Measure?.Index, h.Slot, h.BalloonList, h.BalloonIndex, h.Inline, h.Keyword?.Name);
    if (TjaSignatureHelp.At(doc, offset) is { } s)
        a.Add("signature", offset, s.Keyword.Name, s.Label, string.Join(" ", s.Parameters.Select(p => $"{p.Start}+{p.Length}")), s.Active);
    foreach (var b in doc.Blocks)
    {
        if (!b.Contains(offset)) continue;
        if (doc.Analyze(b.Course, b.Side).StateAt(offset) is { } t)
            a.Add("states", offset, t.Time, t.Beat, t.Bpm, t.MeasureLength, t.ScrollX, t.ScrollY, t.ScrollMode, t.Barline, t.Gogo, t.SuddenShow, t.SuddenMove,
                t.Measure, t.PlayedMeasure, t.Slot, t.Slots, t.BranchId, t.Route, t.OpenRoll, t.BalloonList, t.BalloonIndex, t.NextBalloonHits, t.BalloonListed);
        string language = languages[offset % 3];
        if (TjaRefactor.Split(doc, b.Course, b.Side, offset, language: language) is { } split) Action(a, "split", split);
        if (TjaRefactor.Join(doc, b.Course, b.Side, offset, language: language) is { } join) Action(a, "join", join);
    }
}

void Action(Answers a, string name, TjaCodeAction action)
    => a.Add(name, action.Title, action.Fixes?.Code, string.Join(" ", action.Edits.Select(e => $"{S(e.Span)}={e.NewText}")));

// Every place of a short text, else some spread over it and some at the ends of its commands,
// headers and their values, where there is most to say.
IEnumerable<int> Places(TjaDocument doc, int seed)
{
    int length = doc.Text.Length;
    if (length <= 160) return Enumerable.Range(0, length + 1);
    var random = new Random(seed);
    var places = new SortedSet<int> { 0, length };
    for (int i = 0; i < spread; i++) places.Add(random.Next(length + 1));
    var said = doc.Syntax.Where(t => t.Kind is TjaSyntaxKind.Command or TjaSyntaxKind.Argument or TjaSyntaxKind.HeaderKey or TjaSyntaxKind.HeaderValue).ToList();
    for (int i = 0; i < spread && said.Count > 0; i++)
    {
        var span = said[random.Next(said.Count)].Span;
        places.Add(span.Start + random.Next(span.Length + 1));
    }
    return places;
}

string Span(TjaAnalysis r, object item) => r.SourceMap.TryGetSpan(item, out var span) ? S(span) : "";
static string S(TextSpan span) => $"{span.Start}+{span.Length}";
static string Counts(IReadOnlyDictionary<string, int> counts) => string.Join(" ", counts.Select(c => $"{c.Key}={c.Value}"));

// ---- src/tja/language.ts.

Dictionary<string, List<string>> Language(string text, int index)
{
    var a = new Answers();
    var tja = new TjaLanguage();
    string language = languages[index % 3];
    tja.MessageLanguage = Loc.Instance.Language = language;
    a.Add("language", language);
    int count = Math.Max(1, tja.Analyze(text, 0).Blocks.Count);
    for (int block = 0; block < count; block++) View(a, tja, text, block);
    foreach (var f in tja.Folds(text)) a.Add("folds", f.Kind, f.StartLine, f.EndLine);
    var lines = new TjaSourceText(text);
    foreach (var (from, to) in new[] { (1, lines.LineCount), (lines.LineCount / 3, lines.LineCount / 2) })
        foreach (var h in tja.Hints(text, from, to)) a.Add("hints", from, to, h.Line, h.Column, h.Label);
    if (tja.Format(text) is { } format) Edits(a, "format", format);
    foreach (var s in tja.Summaries(text)) a.Add("summaries", s.Block, s.Text, s.Hash);
    var courses = tja.NewBlockCourses(tja.Analyze(text, 0));
    foreach (var c in courses) a.Add("courses", c.Id, c.Name, c.Level);
    foreach (int offset in Places(new TjaDocument(text), index))
    {
        var (line, column) = lines.Position(offset);
        column++;
        a.Add("places", line, column);
        var complete = tja.Complete(text, line, column);
        a.Add("completion", line, column, complete.Items.Count == 0 ? null : complete.ReplaceColumn, string.Join("\n", complete.Items.Select(i => $"{i.Text} {i.Label} {i.Description}")));
        if (tja.Hover(text, line, column) is { } h) a.Add("hover", line, column, At1(h.Span), h.Markdown);
        if (tja.Signature(text, line, column) is { } s)
            a.Add("signature", line, column, s.Label, string.Join(" ", s.Parameters.Select(p => $"{p.Start}+{p.Length}")), s.Active, s.Summary);
        foreach (var action in tja.Actions(tja.Analyze(text, offset % count), line, column)) Edits(a, "actions", action);
    }
    SongInfo? info = null;
    try { info = SongInfo.Read(text); } catch (FormatException) { }
    a.Add("media", string.Join("|", info?.Lyrics ?? new List<string>()), string.IsNullOrWhiteSpace(info?.Movie) ? null : info!.Movie.Trim(), string.IsNullOrWhiteSpace(info?.Movie) ? null : info!.MovieOffset, string.IsNullOrWhiteSpace(info?.BgImage) ? null : info!.BgImage.Trim(), info?.ScenePreset);
    return a.Lists;
}

void View(Answers a, TjaLanguage tja, string text, int block)
{
    var r = tja.Analyze(text, block);
    a.Add("analysis", block, r.Block, r.Title, r.Audio, r.HasErrors, r.StartLine, r.EndLine, r.Chart?.Notes.Count);
    if (block == 0)
    {
        foreach (var b in r.Blocks) a.Add("blocks", b.Index, b.Name, b.Course, b.Side, b.Level, b.StartLine, b.IsBranching);
        foreach (var d in r.Diagnostics) a.Add("diagnostics", d.Code, d.Severity, At1(d.Source), d.Message);
    }
    foreach (var m in r.Measures)
    {
        a.Add("measures", m.Index, m.PlayedIndex, m.BranchId, m.Route, m.Time, m.EndTime, m.Bpm, m.Length, m.Comma.IsEmpty ? null : At1(m.Comma));
        foreach (var s in m.Slots) a.Add("slots", At1(s.Source), s.Token, s.Time, s.Note?.Kind);
    }
    if (r.Chart == null) return;
    foreach (var n in r.Chart.Notes) a.Add("sources", At1(r.SourceOf(n)), r.TailOf(n).IsEmpty ? null : At1(r.TailOf(n)));
    var doc = new TjaDocument(text);
    foreach (var c in r.Commands)
    {
        // Where a branch marker comes before the next slot the old app names the wrong route
        // (language.ts says how): only what is written is compared there.
        bool marked = false;
        int at = doc.Lines.Offset(c.Source.Line, c.Source.Column - 1);
        foreach (var t in doc.Syntax.Where(t => t.Span.Start > at))
        {
            if (t.Kind is TjaSyntaxKind.Note or TjaSyntaxKind.Blank or TjaSyntaxKind.RollEnd or TjaSyntaxKind.Unknown or TjaSyntaxKind.Comma) break;
            if (t.Kind != TjaSyntaxKind.Command) continue;
            string name = doc.Text.Substring(t.Span.Start, t.Span.Length).ToUpperInvariant();
            if (name is "#BRANCHSTART" or "#BRANCHEND" or "#N" or "#E" or "#M") { marked = true; break; }
        }
        if (marked) a.Add("commands", c.Name, c.Value, At1(c.Source));
        else a.Add("commands", c.Name, c.Value, At1(c.Source), c.Time, c.BranchId, c.Route);
    }
    foreach (var b in r.Branches) a.Add("branches", b.Id, b.Start.Value, At1(b.Start.Source), b.Start.Time, b.Time, b.EndTime, b.DecisionTime);
}

static string At1(SourceSpan s) => $"{s.Line}:{s.Column}+{s.Length}";
static void Edits(Answers a, string name, CodeAction action)
    => a.Add(name, action.Title, action.IsQuickFix, string.Join(" ", action.Edits.Select(e => $"{e.Line}:{e.Column}+{e.Length}={e.NewText}")));

partial class Program
{
    const string SchemaName = "(schema)";
}

sealed class Answers
{
    public readonly Dictionary<string, List<string>> Lists = new();

    public void Add(string name, params object?[] parts)
    {
        if (!Lists.TryGetValue(name, out var list)) Lists[name] = list = new List<string>();
        list.Add(string.Join("\t", parts.Select(Text)));
    }

    // Enumerations by number (the TypeScript's are those numbers) but the ones that are words there.
    static string Text(object? part) => part switch
    {
        null => "",
        bool b => b ? "true" : "false",
        double d => d.ToString("R", CultureInfo.InvariantCulture),
        TjaSyntaxKind or TjaFoldingKind => part.ToString()!,
        TjaSeverity or DiagnosticSeverity => part.ToString()!.ToLowerInvariant(),
        TjaOrigin or TjaOnError or TjaValueType => JsonNamingPolicy.CamelCase.ConvertName(part.ToString()!),
        Enum e => Convert.ToInt32(e).ToString(CultureInfo.InvariantCulture),
        IFormattable f => f.ToString(null, CultureInfo.InvariantCulture),
        _ => part.ToString()!,
    };
}
