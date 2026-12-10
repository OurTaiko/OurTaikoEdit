using System.Security.Cryptography;
using System.Text.Json;

namespace OurTaikoEdit.App.Stage;

// The play backdrops, from where OurTaikoPlay publishes them (its Online/StageDownloads says how
// they get there), under the distribution root:
//   stage/bundle/<version>/catalog.json   every set and preset (StageCatalog)
//   stage/otanim/index.json               the .otanim files: each one's name ("header/miku"), where
//                                         it is, its size and SHA-256
//   stage/otanim/<file>                   one file, named with its hash (never changed)
// The game itself reads asset bundles built from these files for each platform; this app reads
// the files. The catalog and the index are read once a launch and kept in the store's folder, so
// a launch that cannot reach the root still knows what it has; a play's own files are downloaded
// there as the play is prepared. Nothing here keeps a play from starting: what cannot be had is
// left out, and with nothing at all the play scene keeps its own picture of a stage.
public sealed class StageStore
{
    public const string Root = "https://distrib.ourtaiko.org/";
    // The catalog that goes with the game's current bundles (its StageLibrary.BundleVersion).
    public const string CatalogPath = "stage/bundle/2/catalog.json", IndexPath = "stage/otanim/index.json", FilesPath = "stage/otanim/";
    // How many files of a play's backdrop are downloaded at once.
    const int Parallel = 4;

    internal sealed record Entry(string File, long Size, string Sha256);
    sealed record Published(StageCatalog Catalog, IReadOnlyDictionary<string, Entry> Files);

    readonly string folder, root;
    readonly HttpClient http;
    readonly object gate = new();
    Task<Published?>? published;

    public StageStore(string folder, HttpClient? http = null, string root = Root)
    {
        this.folder = folder;
        this.root = root.EndsWith('/') ? root : root + "/";
        this.http = http ?? new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
    }

    static readonly Dictionary<string, StageStore> Stores = new();

    // The store in an app data folder: one for the launch, so the root is asked once.
    public static StageStore In(string dataFolder)
    {
        string folder = Path.Combine(dataFolder, "stage");
        lock (Stores) return Stores.TryGetValue(folder, out var store) ? store : Stores[folder] = new StageStore(folder);
    }

    string CatalogFile => Path.Combine(folder, "catalog.json");
    string IndexFile => Path.Combine(folder, "index.json");
    string PathOf(Entry entry) => Path.Combine(folder, "otanim", entry.File.Replace('/', Path.DirectorySeparatorChar));

    // The catalog and the index: asked of the root once a launch, else the ones kept by an
    // earlier launch; null when there are neither.
    Task<Published?> PublishedAsync()
    {
        lock (gate) return published ??= Task.Run(ReadPublishedAsync);
    }

    async Task<Published?> ReadPublishedAsync()
    {
        string? catalog = null, index = null;
        try
        {
            using var cancel = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            var asked = new[] { http.GetStringAsync(root + CatalogPath, cancel.Token), http.GetStringAsync(root + IndexPath, cancel.Token) };
            await Task.WhenAll(asked);
            // Both or neither: a catalog naming files another index lists would find none of them.
            if (Read(asked[0].Result, asked[1].Result) is { } fresh)
            {
                Keep(CatalogFile, asked[0].Result);
                Keep(IndexFile, asked[1].Result);
                return fresh;
            }
        }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException or IOException or NotSupportedException or InvalidOperationException) { }
        try { catalog = File.ReadAllText(CatalogFile); index = File.ReadAllText(IndexFile); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return null; }
        var kept = Read(catalog, index);
        // Nothing kept that can be read: the next play asks the root again.
        if (kept == null) lock (gate) published = null;
        return kept;
    }

    static Published? Read(string catalog, string index)
    {
        try
        {
            var files = new Dictionary<string, Entry>();
            using var document = JsonDocument.Parse(index);
            foreach (var file in document.RootElement.GetProperty("files").EnumerateArray())
            {
                string? name = file.GetProperty("name").GetString(), where = file.GetProperty("file").GetString(), hash = file.GetProperty("sha256").GetString();
                // A file's place is under the files' folder, wherever the index says.
                if (name == null || where == null || hash == null || where.Contains("..") || where.StartsWith('/') || where.Contains('\\') || where.Contains(':')) continue;
                files[name] = new Entry(where, file.GetProperty("size").GetInt64(), hash);
            }
            return files.Count == 0 ? null : new Published(StageCatalog.Read(catalog), files);
        }
        catch (Exception e) when (e is JsonException or FormatException or KeyNotFoundException or InvalidOperationException) { return null; }
    }

    void Keep(string file, string text)
    {
        try
        {
            Directory.CreateDirectory(folder);
            File.WriteAllText(file + ".tmp", text);
            File.Move(file + ".tmp", file, overwrite: true);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    // A play's backdrop, chosen: what it is made of, and how much of it is yet to be downloaded.
    public sealed class Plan
    {
        readonly StageCatalog catalog;
        readonly IReadOnlyList<(string Name, Entry Entry)> files;

        Plan(StageCatalog catalog, StageChoice choice, IReadOnlyList<(string, Entry)> files, long missing)
        {
            this.catalog = catalog; this.files = files;
            Choice = choice; MissingBytes = missing;
        }

        public StageChoice Choice { get; }
        // The bytes of its files that are not on this computer yet (0: all of it is here).
        public long MissingBytes { get; }

        internal static Plan Of(StageCatalog catalog, StageChoice choice, IReadOnlyList<(string, Entry)> files, long missing) => new(catalog, choice, files, missing);
        internal StageCatalog Catalog => catalog;
        internal IReadOnlyList<(string Name, Entry Entry)> Files => files;
    }

    // Chooses the backdrop of a play of a chart asking for `preset` (its SCENEPRESET, or null);
    // null when the backdrops cannot be had at all. random is the caller's, so a test can say what
    // is drawn.
    public async Task<Plan?> PlanAsync(string? preset, Random? random = null)
    {
        if (await PublishedAsync() is not { } all) return null;
        var choice = all.Catalog.Choose(preset, random ?? new Random());
        var files = new List<(string, Entry)>();
        foreach (string name in all.Catalog.Files(choice).Distinct())
            if (all.Files.TryGetValue(name, out var entry)) files.Add((name, entry));
        return Plan.Of(all.Catalog, choice, files, files.Where(f => !IsHere(f.Item2)).Sum(f => f.Item2.Size));
    }

    // Downloads what of a chosen backdrop is not here yet, telling how many of its missing bytes
    // have come (received, expected). null when none of its files can be had; a file that cannot
    // be is left out.
    public async Task<StageSpec?> FetchAsync(Plan plan, IProgress<(long Received, long Expected)>? progress = null, CancellationToken cancel = default)
    {
        var here = new System.Collections.Concurrent.ConcurrentDictionary<string, string>();
        long received = 0;
        void Came(int bytes) => progress?.Report((Interlocked.Add(ref received, bytes), plan.MissingBytes));
        using var slots = new SemaphoreSlim(Parallel);
        await Task.WhenAll(plan.Files.Select(async file =>
        {
            await slots.WaitAsync(cancel);
            try { if (await FetchAsync(file.Entry, Came, cancel) is { } path) here[file.Name] = path; }
            finally { slots.Release(); }
        }));
        cancel.ThrowIfCancellationRequested();
        return here.IsEmpty ? null : StageSpec.Of(plan.Catalog, plan.Choice, new Dictionary<string, string>(here));
    }

    // Chooses and downloads in one go.
    public async Task<StageSpec?> PrepareAsync(string? preset, Random? random = null, CancellationToken cancel = default)
        => await PlanAsync(preset, random) is { } plan ? await FetchAsync(plan, null, cancel) : null;

    // A file is named with its hash, so one that is here with the right size is the one.
    bool IsHere(Entry entry)
    {
        try { return new FileInfo(PathOf(entry)) is { Exists: true } there && there.Length == entry.Size; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return false; }
    }

    // The file on this computer, downloaded if it is not here; null when it cannot be had.
    async Task<string?> FetchAsync(Entry entry, Action<int> came, CancellationToken cancel)
    {
        string path = PathOf(entry);
        try
        {
            if (IsHere(entry)) return path;
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            using var response = await http.GetAsync(root + FilesPath + entry.File, HttpCompletionOption.ResponseHeadersRead, cancel);
            if (!response.IsSuccessStatusCode) return null;
            using var body = await response.Content.ReadAsStreamAsync(cancel);
            using var read = new MemoryStream();
            var buffer = new byte[81920];
            for (int n; (n = await body.ReadAsync(buffer, cancel)) > 0;)
            {
                // No more than the index says: a file that is not the one is not kept anyway.
                if (read.Length + n > entry.Size) return null;
                read.Write(buffer, 0, n);
                came(n);
            }
            byte[] bytes = read.ToArray();
            if (bytes.Length != entry.Size || !Convert.ToHexString(SHA256.HashData(bytes)).Equals(entry.Sha256, StringComparison.OrdinalIgnoreCase)) return null;
            string temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            await File.WriteAllBytesAsync(temp, bytes, cancel);
            File.Move(temp, path, overwrite: true);
            return path;
        }
        catch (Exception e) when (e is HttpRequestException or IOException or UnauthorizedAccessException or NotSupportedException or InvalidOperationException
            || e is OperationCanceledException && !cancel.IsCancellationRequested) { return null; }
    }
}
