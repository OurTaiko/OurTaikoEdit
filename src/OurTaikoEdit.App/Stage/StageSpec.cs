namespace OurTaikoEdit.App.Stage;

// A troupe's rules, as the catalog has them (StageTroupe).
public sealed record StageTroupeSpec(int Members, int Dance, int Leave, IReadOnlyList<int> LeaveEach, bool LeadFirst, bool Movie)
{
    public int LeaveAt(int slot) => slot < LeaveEach.Count ? LeaveEach[slot] : Leave;
}

// One play's backdrop, chosen and with its files here: what a play scene is given, and what a copy
// of the app drawing a video's frames is told (plain data). Files: "<part>/<file name>" to the
// path of the .otanim on this computer. Spread: a drumroll effect's x, y pairs.
public sealed record StageSpec(StageChoice Choice, IReadOnlyDictionary<string, string> Files, bool SyncClear, IReadOnlyList<float> Spread, StageTroupeSpec? Troupe)
{
    public static StageSpec Of(StageCatalog catalog, StageChoice choice, IReadOnlyDictionary<string, string> files)
    {
        var spread = new List<float>();
        foreach (var (x, y) in catalog.Renda(choice.Renda)?.Spread ?? []) { spread.Add(x); spread.Add(y); }
        var troupe = catalog.Troupe(choice.Troupe);
        return new StageSpec(choice, files, catalog.Header(choice.Header)?.SyncClear ?? false, spread,
            troupe == null ? null : new StageTroupeSpec(troupe.Members, troupe.Dance, troupe.Leave, troupe.LeaveEach.ToList(), troupe.LeadFirst, troupe.Movie));
    }
}
