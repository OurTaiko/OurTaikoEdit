using System.Text.Json;

namespace OurTaikoEdit.App.Stage;

// One set of a part of the play backdrop: the file <part>/<name>.otanim.
public sealed record StageSet(string Name)
{
    // Drawn at random for charts that name no backdrop ("random": false is a set only a preset uses).
    public bool Pooled { get; init; } = true;
    // A header's clear layers stay in phase with its normal ones.
    public bool SyncClear { get; init; }
    // A drumroll effect's: how far each clip is thrown from its place, (x, y) a clip (one pair
    // serves every clip).
    public IReadOnlyList<(float X, float Y)> Spread { get; init; } = [];
}

// A troupe of dancers: <name>_0 … <name>_<members-1> in the order they come, each one's whole
// timeline in its "rig" clip; or one file, <name>, when it is a movie.
public sealed record StageTroupe(string Name)
{
    public bool Pooled { get; init; } = true;
    public int Members { get; init; } = 5;
    // Rig frames (40 a beat) where the looped dance starts and where the way out starts.
    public int Dance { get; init; } = 80;
    public int Leave { get; init; } = 720;
    public IReadOnlyList<int> LeaveEach { get; init; } = [];
    public bool LeadFirst { get; init; }
    public bool Movie { get; init; }

    public int LeaveAt(int slot) => slot < LeaveEach.Count ? LeaveEach[slot] : Leave;
}

// The backdrop a SCENEPRESET asks for. A part left out (null) is drawn at random like any chart's;
// "-" leaves that part out.
public sealed record StagePack(string Preset)
{
    public const string None = "-";
    public bool SoloOnly { get; init; }
    public string? Chibi { get; init; }
    public string? Header { get; init; }
    public string? Scene { get; init; }
    public string? Clear { get; init; }
    public string? Troupe { get; init; }
    public string? Footer { get; init; }
    public string? Crowd { get; init; }
    public string? Renda { get; init; }
}

// What one play's backdrop is made of, by set name; null where it has none.
public sealed record StageChoice
{
    // The pack it came from, or null when drawn at random.
    public string? Preset { get; init; }
    public string? Header { get; init; }
    public string? Scene { get; init; }
    public string? Clear { get; init; }
    public string? Troupe { get; init; }
    public string? Footer { get; init; }
    public string? Crowd { get; init; }
    public string? Renda { get; init; }
    public string? Chibi { get; init; }
}

// Every backdrop set the game has, and how one is put together for a play: OurTaikoPlay's
// StageCatalog and StageCatalogFile, for the one-player play this app has. A chart whose
// SCENEPRESET names a pack gets that pack; any other chart gets each part drawn at random on its
// own. The catalog is the JSON the game publishes with its backdrops:
//
//   { "version": 1,
//     "presets": { "TOHO": { "header": "toho", "scene": "toho", "footer": "-" } },
//     "sets": { "header": { "common_0": {}, "toho": { "random": false } }, "dancers": { … } } }
public sealed class StageCatalog
{
    public const int Version = 1;
    public const string HeaderFolder = "header", SceneFolder = "scene", ClearFolder = "clear", DancerFolder = "dancers",
        FooterFolder = "footer", CrowdFolder = "crowd", RendaFolder = "renda", ChibiFolder = "chibi";

    public IReadOnlyList<StageSet> Headers { get; private set; } = [];
    public IReadOnlyList<StageSet> Scenes { get; private set; } = [];
    public IReadOnlyList<StageSet> Clears { get; private set; } = [];
    public IReadOnlyList<StageTroupe> Troupes { get; private set; } = [];
    public IReadOnlyList<StageSet> Footers { get; private set; } = [];
    public IReadOnlyList<StageSet> Crowds { get; private set; } = [];
    public IReadOnlyList<StageSet> Rendas { get; private set; } = [];
    public IReadOnlyList<StagePack> Packs { get; private set; } = [];

    public StagePack? Pack(string? preset)
    {
        preset = preset?.Trim();
        if (string.IsNullOrEmpty(preset)) return null;
        return Packs.FirstOrDefault(p => string.Equals(p.Preset, preset, StringComparison.OrdinalIgnoreCase));
    }

    public StageTroupe? Troupe(string? name) => name == null ? null : Troupes.FirstOrDefault(t => t.Name == name);
    public StageSet? Header(string? name) => name == null ? null : Headers.FirstOrDefault(s => s.Name == name);
    public StageSet? Renda(string? name) => name == null ? null : Rendas.FirstOrDefault(s => s.Name == name);

    // The backdrop of a one-player play of a chart asking for `preset` (its SCENEPRESET; null or a
    // name the catalog does not have asks for nothing). random is the caller's, so a test can say
    // what is drawn.
    public StageChoice Choose(string? preset, Random random)
    {
        var pack = Pack(preset);
        return new StageChoice
        {
            Preset = pack?.Preset,
            Header = Pick(Headers.Select(s => (s.Name, s.Pooled)), pack?.Header, random),
            Renda = Pick(Rendas.Select(s => (s.Name, s.Pooled)), pack?.Renda, random),
            Scene = Pick(Scenes.Select(s => (s.Name, s.Pooled)), pack?.Scene, random),
            // "-" is kept: the scene then has no clear state at all.
            Clear = pack?.Clear?.Trim() == StagePack.None ? StagePack.None : Pick(Clears.Select(s => (s.Name, s.Pooled)), pack?.Clear, random),
            Troupe = Pick(Troupes.Select(s => (s.Name, s.Pooled)), pack?.Troupe, random),
            Footer = Pick(Footers.Select(s => (s.Name, s.Pooled)), pack?.Footer, random),
            Crowd = Pick(Crowds.Select(s => (s.Name, s.Pooled)), pack?.Crowd, random),
            Chibi = string.IsNullOrWhiteSpace(pack?.Chibi) ? null : pack!.Chibi!.Trim(),
        };
    }

    // The files a choice is drawn from, as "<part>/<file name>".
    public IEnumerable<string> Files(StageChoice choice)
    {
        if (!string.IsNullOrEmpty(choice.Header)) yield return HeaderFolder + "/" + choice.Header;
        if (!string.IsNullOrEmpty(choice.Renda)) yield return RendaFolder + "/" + choice.Renda;
        if (!string.IsNullOrEmpty(choice.Scene)) yield return SceneFolder + "/" + choice.Scene;
        if (!string.IsNullOrEmpty(choice.Clear) && choice.Clear != StagePack.None) yield return ClearFolder + "/" + choice.Clear;
        if (Troupe(choice.Troupe) is { } troupe)
        {
            if (troupe.Movie) yield return DancerFolder + "/" + troupe.Name;
            else for (int i = 0; i < troupe.Members; i++) yield return DancerFolder + "/" + troupe.Name + "_" + i;
        }
        if (!string.IsNullOrEmpty(choice.Footer)) yield return FooterFolder + "/" + choice.Footer;
        if (!string.IsNullOrEmpty(choice.Crowd)) yield return CrowdFolder + "/" + choice.Crowd;
        if (!string.IsNullOrEmpty(choice.Chibi)) yield return ChibiFolder + "/" + choice.Chibi;
    }

    // asked is the pack's word for this part: a name, "-" for none, or nothing for any.
    static string? Pick(IEnumerable<(string Name, bool Pooled)> sets, string? asked, Random random)
    {
        asked = asked?.Trim();
        if (asked == StagePack.None) return null;
        var all = sets.ToList();
        if (!string.IsNullOrEmpty(asked) && all.Exists(s => s.Name == asked)) return asked;
        // (A name the catalog does not have: one is drawn at random instead, as the game does.)
        var pool = all.FindAll(s => s.Pooled);
        return pool.Count == 0 ? null : pool[random.Next(pool.Count)].Name;
    }

    // A catalog read from its text. Throws FormatException for a file that is not one. Keys this
    // app does not know are passed over (a later game may write more).
    public static StageCatalog Read(string json)
    {
        JsonDocument document;
        try { document = JsonDocument.Parse(json, new JsonDocumentOptions { CommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true }); }
        catch (JsonException e) { throw new FormatException("it is not JSON: " + e.Message); }
        using (document)
        {
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("version", out var v) || !v.TryGetInt32(out int version))
                throw new FormatException("\"version\" is missing");
            if (version < 1 || version > Version) throw new FormatException($"\"version\" is {version}; this app reads up to {Version}");
            var catalog = new StageCatalog();
            if (root.TryGetProperty("sets", out var sets) && sets.ValueKind == JsonValueKind.Object)
            {
                List<StageSet> Sets(string part) => sets.TryGetProperty(part, out var listed) && listed.ValueKind == JsonValueKind.Object
                    ? listed.EnumerateObject().Select(Set).ToList() : new();
                catalog.Headers = Sets(HeaderFolder);
                catalog.Scenes = Sets(SceneFolder);
                catalog.Clears = Sets(ClearFolder);
                catalog.Footers = Sets(FooterFolder);
                catalog.Crowds = Sets(CrowdFolder);
                catalog.Rendas = Sets(RendaFolder);
                if (sets.TryGetProperty(DancerFolder, out var troupes) && troupes.ValueKind == JsonValueKind.Object)
                    catalog.Troupes = troupes.EnumerateObject().Select(Troupe).ToList();
            }
            if (root.TryGetProperty("presets", out var presets) && presets.ValueKind == JsonValueKind.Object)
                catalog.Packs = presets.EnumerateObject().Select(Pack).ToList();
            return catalog;
        }
    }

    static bool Flag(JsonElement e, string name, bool fallback)
        => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind is JsonValueKind.True or JsonValueKind.False ? v.GetBoolean() : fallback;

    static int Whole(JsonElement e, string name, int fallback)
        => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.TryGetInt32(out int n) ? n : fallback;

    static string? Word(JsonElement e, string name)
        => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString()?.Trim() : null;

    static StageSet Set(JsonProperty p)
    {
        var spread = new List<(float, float)>();
        if (p.Value.ValueKind == JsonValueKind.Object && p.Value.TryGetProperty("spread", out var pairs) && pairs.ValueKind == JsonValueKind.Array)
            foreach (var pair in pairs.EnumerateArray())
                if (pair.ValueKind == JsonValueKind.Array && pair.GetArrayLength() == 2 && pair[0].TryGetSingle(out float x) && pair[1].TryGetSingle(out float y))
                    spread.Add((x, y));
        return new StageSet(p.Name) { Pooled = Flag(p.Value, "random", true), SyncClear = Flag(p.Value, "syncClear", false), Spread = spread };
    }

    static StageTroupe Troupe(JsonProperty p)
    {
        var each = new List<int>();
        if (p.Value.ValueKind == JsonValueKind.Object && p.Value.TryGetProperty("leaveEach", out var frames) && frames.ValueKind == JsonValueKind.Array)
            foreach (var frame in frames.EnumerateArray())
                if (frame.TryGetInt32(out int n)) each.Add(n);
        return new StageTroupe(p.Name)
        {
            Pooled = Flag(p.Value, "random", true), Movie = Flag(p.Value, "movie", false), LeadFirst = Flag(p.Value, "leadFirst", false),
            Members = Math.Clamp(Whole(p.Value, "members", 5), 1, 5), Dance = Math.Max(0, Whole(p.Value, "dance", 80)),
            Leave = Math.Max(1, Whole(p.Value, "leave", 720)), LeaveEach = each,
        };
    }

    static StagePack Pack(JsonProperty p) => new(p.Name.Trim())
    {
        SoloOnly = Flag(p.Value, "soloOnly", false), Chibi = Word(p.Value, ChibiFolder),
        Header = Word(p.Value, HeaderFolder), Scene = Word(p.Value, SceneFolder), Clear = Word(p.Value, ClearFolder),
        Troupe = Word(p.Value, DancerFolder), Footer = Word(p.Value, FooterFolder), Crowd = Word(p.Value, CrowdFolder), Renda = Word(p.Value, RendaFolder),
    };
}
