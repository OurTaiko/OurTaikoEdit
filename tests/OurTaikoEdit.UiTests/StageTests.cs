using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using Avalonia;
using Avalonia.Headless.XUnit;
using Avalonia.Media.Imaging;
using OurTaiko;
using OurTaikoEdit.App.Controls;
using OurTaikoEdit.App.Export;
using OurTaikoEdit.App.Stage;
using OurTaikoEdit.App.ViewModels;
using OurTaikoEdit.Audio;
using OurTaikoEdit.Core.Languages;
using OurTaikoEdit.Tja;
using SkiaSharp;

namespace OurTaikoEdit.UiTests;

// The game's play backdrops (SCENEPRESET): the files read, a play's sets chosen and downloaded,
// what each part does through a play, and the stage drawn. The files here are made by the tests:
// each clip fills its view with one colour, so what is drawn can be told by its pixels.
public class StageTests : IDisposable
{
    readonly string folder = Path.Combine(Path.GetTempPath(), "ourtaikoedit-stage-" + Guid.NewGuid().ToString("N"));

    public StageTests() => Directory.CreateDirectory(folder);

    public void Dispose()
    {
        try { Directory.Delete(folder, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }

    // ---- Writing an .otanim (SPEC.md of the otanim repository).

    sealed record ClipOf(string Name, (byte R, byte G, byte B)[] Frames, float Fps = 10, bool Loop = true, int LoopStart = 0);

    static ClipOf Plain(string name, byte r, byte g, byte b, int frames = 2, bool loop = true) => new(name, Enumerable.Repeat((r, g, b), frames).ToArray(), 10, loop);

    // A file whose every clip draws one part, the whole view (width × height from 0, 0), in the
    // frame's colour.
    static byte[] File(int width, int height, params ClipOf[] clips) => File(width, height, height, clips);

    // The same, the part covering the view's bottom `filled` rows only.
    static byte[] File(int width, int height, int filled, params ClipOf[] clips)
    {
        using var file = new MemoryStream();
        void Chunk(string tag, byte[] payload)
        {
            file.Write(Encoding.ASCII.GetBytes(tag));
            file.Write(BitConverter.GetBytes((uint)payload.Length));
            file.Write(payload);
        }
        static byte[] Deflated(Action<BinaryWriter> write)
        {
            using var raw = new MemoryStream();
            using (var z = new DeflateStream(raw, CompressionLevel.Fastest, leaveOpen: true))
            using (var w = new BinaryWriter(z, Encoding.UTF8, leaveOpen: true)) write(w);
            return raw.ToArray();
        }
        static void Str(BinaryWriter w, string s) { var b = Encoding.UTF8.GetBytes(s); w.Write((ushort)b.Length); w.Write(b); }

        file.Write("OTAN"u8);
        file.Write(BitConverter.GetBytes((ushort)1));
        file.Write(BitConverter.GetBytes((ushort)0));
        using (var info = new MemoryStream())
        using (var w = new BinaryWriter(info))
        {
            w.Write(0f); w.Write(0f); w.Write((float)width); w.Write((float)height);
            w.Write(1f);
            w.Write((ushort)1); w.Write((ushort)clips.Length);
            Str(w, "test");
            w.Flush();
            Chunk("INFO", info.ToArray());
        }
        using (var white = new SKBitmap(2, 2))
        {
            white.Erase(SKColors.White);
            using var png = white.Encode(SKEncodedImageFormat.Png, 100);
            Chunk("TEXR", png.ToArray());
        }
        Chunk("PART", Deflated(w =>
        {
            Str(w, "all"); w.Write((byte)0);
            w.Write((ushort)4); w.Write((ushort)6);
            foreach (ushort uv in new ushort[] { 0, 65535, 65535, 65535, 65535, 0, 0, 0 }) w.Write(uv);
            foreach (ushort i in new ushort[] { 0, 1, 2, 0, 2, 3 }) w.Write(i);
        }));
        foreach (var clip in clips)
            Chunk("CLIP", Deflated(w =>
            {
                Str(w, clip.Name); w.Write(clip.Fps); w.Write((byte)(clip.Loop ? 1 : 0));
                w.Write((uint)clip.Frames.Length); w.Write((uint)clip.LoopStart);
                foreach (var (r, g, b) in clip.Frames)
                {
                    w.Write((ushort)1);
                    w.Write((ushort)0); w.Write((byte)0);
                    w.Write(r); w.Write(g); w.Write(b); w.Write((byte)255);
                    // Bottom left, bottom right, top right, top left (y up).
                    foreach (short p in new short[] { 0, 0, (short)width, 0, (short)width, (short)filled, 0, (short)filled }) w.Write(p);
                }
            }));
        return file.ToArray();
    }

    // A dancer, over the stage's bottom 300 rows: a way in, a dance, a way out.
    static byte[] Dancer(byte shade, int frames = 800) => File(1920, 1080, 300, new ClipOf("rig", Enumerable.Repeat((shade, shade, shade), frames).ToArray(), 40, false));

    // ---- The file.

    [Fact]
    public void AnOtanimFileIsReadAndItsFramesFound()
    {
        var file = Otanim.Parse(File(1920, 276,
            new ClipOf("normal", new[] { ((byte)255, (byte)0, (byte)0), ((byte)0, (byte)255, (byte)0), ((byte)0, (byte)0, (byte)255) }, 10, true, 1),
            Plain("once", 1, 2, 3, frames: 3, loop: false)));
        Assert.Equal((1920f, 276f, "test"), (file.ViewWidth, file.ViewHeight, file.Name));
        Assert.Equal(new[] { "normal", "once" }, file.Clips.Select(c => c.Name).ToArray());
        var part = Assert.Single(file.Parts);
        Assert.Equal((4, 6), (part.Vertices, part.Indices.Length));
        var normal = file.Find("normal")!;
        Assert.Equal((255, 0, 0), (normal.Frames[0][0].R, normal.Frames[0][0].G, normal.Frames[0][0].B));
        Assert.Equal(1920f, normal.Positions[normal.Frames[2][0].Offset + 2]);

        // A loop plays its intro once, then goes back to LoopStart; a one-shot stops on its last frame.
        Otanim.FrameAt(normal, 0.05, out int frame, out int next, out float toward);
        Assert.Equal((0, 1, 0.5f), (frame, next, MathF.Round(toward, 3)));
        Otanim.FrameAt(normal, 0.25, out frame, out next, out _);
        Assert.Equal((2, 1), (frame, next));
        Otanim.FrameAt(normal, 0.35, out frame, out _, out _);
        Assert.Equal(1, frame);
        Otanim.FrameAt(file.Find("once")!, 9, out frame, out next, out toward);
        Assert.Equal((2, -1, 0f), (frame, next, toward));

        Assert.Throws<InvalidDataException>(() => Otanim.Parse(Encoding.ASCII.GetBytes("not an otanim file at all")));
        var cut = File(10, 10, Plain("normal", 1, 1, 1));
        Assert.Throws<InvalidDataException>(() => Otanim.Parse(cut.AsSpan(0, cut.Length - 9).ToArray()));
    }

    // ---- The catalog.

    const string Catalog = """
        {
          "version": 1,
          // What a chart's SCENEPRESET names.
          "presets": {
            "TOHO": { "header": "toho", "scene": "toho", "clear": "toho", "dancers": "toho", "footer": "-", "crowd": "toho", "renda": "toho", "chibi": "toho" },
            "DAN": { "header": "dojo", "scene": "dojo", "clear": "-", "dancers": "-", "footer": "-", "crowd": "-", "renda": "-" },
            "HALF": { "header": "toho" }
          },
          "sets": {
            "header": { "dojo": { "random": false }, "common_0": { "syncClear": true }, "common_1": {}, "toho": { "random": false } },
            "scene": { "dojo": { "random": false }, "common_0": {}, "toho": { "random": false } },
            "clear": { "common_0": {}, "toho": { "random": false } },
            "dancers": {
              "common_0": {},
              "toho": { "random": false, "leadFirst": true, "leave": 400, "leaveEach": [400, 240] },
              "film": { "random": false, "movie": true },
              "trio": { "random": false, "members": 3 }
            },
            "footer": { "common_0": {} },
            "crowd": { "common_0": {}, "toho": { "random": false } },
            "renda": { "common_0": { "spread": [[375, 15]] }, "toho": { "random": false, "spread": [[360, 15], [10, 20]] } },
            "later": { "x": {} }
          },
          "more": true,
        }
        """;

    [Fact]
    public void AChartsPresetNamesItsBackdropAndTheRestIsDrawnAtRandom()
    {
        var catalog = StageCatalog.Read(Catalog);
        // By name, whatever its case; each part as the pack says, "-" for none.
        var toho = catalog.Choose(" toho ", new Random(1));
        Assert.Equal(("TOHO", "toho", "toho", "toho", "toho", null, "toho", "toho", "toho"),
            (toho.Preset, toho.Header, toho.Scene, toho.Clear, toho.Troupe, toho.Footer, toho.Crowd, toho.Renda, toho.Chibi));
        Assert.Equal(new[]
        {
            "header/toho", "renda/toho", "scene/toho", "clear/toho", "dancers/toho_0", "dancers/toho_1", "dancers/toho_2", "dancers/toho_3", "dancers/toho_4",
            "crowd/toho", "chibi/toho",
        }, catalog.Files(toho).ToArray());
        var dan = catalog.Choose("DAN", new Random(1));
        Assert.Equal(("dojo", "dojo", "-", null, null, null), (dan.Header, dan.Scene, dan.Clear, dan.Troupe, dan.Crowd, dan.Renda));

        // No preset, or one the catalog does not have: every part drawn on its own, and only from
        // the sets that may be (never a preset's own).
        var headers = new HashSet<string?>();
        for (int seed = 0; seed < 64; seed++)
            foreach (string? preset in new[] { null, "", "NOWHERE" })
            {
                var drawn = catalog.Choose(preset, new Random(seed));
                Assert.Null(drawn.Preset);
                headers.Add(drawn.Header);
                Assert.Equal(("common_0", "common_0", "common_0", "common_0", "common_0", "common_0", null),
                    (drawn.Scene, drawn.Clear, drawn.Troupe, drawn.Footer, drawn.Crowd, drawn.Renda, drawn.Chibi));
            }
        Assert.Equal(new[] { "common_0", "common_1" }, headers.Order().ToArray());
        // A pack that leaves parts out has them drawn the same way.
        var half = catalog.Choose("HALF", new Random(3));
        Assert.Equal(("HALF", "toho", "common_0", "common_0"), (half.Preset, half.Header, half.Scene, half.Troupe));

        // What the sets say of themselves.
        Assert.True(catalog.Header("common_0")!.SyncClear);
        Assert.Equal(new[] { (360f, 15f), (10f, 20f) }, catalog.Renda("toho")!.Spread.ToArray());
        var troupe = catalog.Troupe("toho")!;
        Assert.Equal((true, 5, 80, 400, 240, 400), (troupe.LeadFirst, troupe.Members, troupe.Dance, troupe.LeaveAt(0), troupe.LeaveAt(1), troupe.LeaveAt(2)));
        Assert.Equal(new[] { "dancers/film" }, catalog.Files(new StageChoice { Troupe = "film" }).ToArray());
        Assert.Equal(3, catalog.Files(new StageChoice { Troupe = "trio" }).Count());

        Assert.Throws<FormatException>(() => StageCatalog.Read("{ \"presets\": {} }"));
        Assert.Throws<FormatException>(() => StageCatalog.Read("{ \"version\": 2 }"));
        Assert.Throws<FormatException>(() => StageCatalog.Read("not json"));
    }

    // ---- The store.

    // The distribution root: what it serves by path, what was asked of it, and whether it answers.
    sealed class Root : HttpMessageHandler
    {
        public readonly Dictionary<string, byte[]> Served = new();
        public readonly List<string> Asked = new();
        public bool Down;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
        {
            string path = request.RequestUri!.AbsolutePath.TrimStart('/');
            lock (Asked) Asked.Add(path);
            if (Down) throw new HttpRequestException("the root is down");
            return Task.FromResult(Served.TryGetValue(path, out var bytes)
                ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(bytes) }
                : new HttpResponseMessage(HttpStatusCode.NotFound));
        }

        // Publishes the catalog and these files ("header/toho" → bytes), each under a name with its hash.
        public void Publish(string catalog, IReadOnlyDictionary<string, byte[]> files)
        {
            Served[StageStore.CatalogPath] = Encoding.UTF8.GetBytes(catalog);
            var listed = new List<string>();
            foreach (var (name, bytes) in files)
            {
                string hash = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant(), file = $"{name}.{hash[..16]}.otanim";
                Served[StageStore.FilesPath + file] = bytes;
                listed.Add($"{{\"name\":\"{name}\",\"file\":\"{file}\",\"size\":{bytes.Length},\"sha256\":\"{hash}\"}}");
            }
            Served[StageStore.IndexPath] = Encoding.UTF8.GetBytes("{\"version\":1,\"files\":[" + string.Join(",", listed) + "]}");
        }
    }

    // TOHO's files, and the random pool's: the header's layers red and its clear green; the scene
    // blue and its clear yellow; and so on, each part a colour of its own.
    static Dictionary<string, byte[]> Published()
    {
        var files = new Dictionary<string, byte[]>
        {
            ["header/toho"] = File(1920, 276, Plain("normal", 200, 0, 0), Plain("clear", 0, 200, 0)),
            ["header/common_0"] = File(1920, 276, Plain("normal", 100, 0, 0)),
            ["header/common_1"] = File(1920, 276, Plain("normal", 100, 0, 0)),
            ["scene/toho"] = File(1920, 540, Plain("normal", 0, 0, 200)),
            ["scene/common_0"] = File(1920, 540, Plain("normal", 0, 0, 100)),
            ["clear/toho"] = File(1920, 540, Plain("clear", 200, 200, 0)),
            ["clear/common_0"] = File(1920, 540, Plain("clear", 100, 100, 0)),
            ["crowd/toho"] = File(1920, 540, Plain("full", 0, 200, 200)),
            ["crowd/common_0"] = File(1920, 540, Plain("full", 0, 100, 100)),
            ["footer/common_0"] = File(1920, 540, Plain("normal", 50, 50, 50)),
            ["renda/toho"] = File(1920, 1080, 300, Plain("a", 200, 0, 200, frames: 5, loop: false), Plain("b", 200, 0, 200, frames: 5, loop: false)),
            ["renda/common_0"] = File(1920, 1080, 300, Plain("a", 100, 0, 100, frames: 5, loop: false)),
            ["chibi/toho"] = File(1920, 276, Plain("good_a", 255, 255, 255, frames: 5, loop: false), Plain("bad_a", 1, 1, 1, frames: 5, loop: false)),
        };
        for (int i = 0; i < 5; i++)
        {
            files["dancers/toho_" + i] = Dancer((byte)(150 + i));
            files["dancers/common_0_" + i] = Dancer((byte)(60 + i));
        }
        return files;
    }

    [Fact]
    public async Task APlaysFilesAreDownloadedOnceAndKeptForALaunchWithoutTheRoot()
    {
        var cancel = TestContext.Current.CancellationToken;
        var root = new Root();
        var published = Published();
        root.Publish(Catalog, published);
        var store = new StageStore(folder, new HttpClient(root), "https://root.test/");

        var spec = await store.PrepareAsync("TOHO", new Random(1), cancel);
        Assert.NotNull(spec);
        Assert.Equal("TOHO", spec.Choice.Preset);
        Assert.Equal(11, spec.Files.Count);
        foreach (var (name, path) in spec.Files) Assert.Equal(published[name], System.IO.File.ReadAllBytes(path));
        // What the sets say goes with the choice.
        Assert.Equal(new[] { 360f, 15f, 10f, 20f }, spec.Spread.ToArray());
        Assert.Equal((true, 400, 240), (spec.Troupe!.LeadFirst, spec.Troupe.LeaveAt(0), spec.Troupe.LeaveAt(1)));
        Assert.Equal(13, root.Asked.Count);

        // Again: nothing is asked of the root, neither the catalog nor a file.
        await store.PrepareAsync("TOHO", new Random(1), cancel);
        Assert.Equal(13, root.Asked.Count);

        // Another launch, the root down: the catalog kept and the files here still make the backdrop;
        // a set whose files were never downloaded has none.
        root.Down = true;
        var offline = new StageStore(folder, new HttpClient(root), "https://root.test/");
        var kept = await offline.PrepareAsync("toho", new Random(1), cancel);
        Assert.Equal(11, kept!.Files.Count);
        Assert.Null(await offline.PrepareAsync("DAN", new Random(1), cancel));

        // Nothing kept and no root: no backdrop at all.
        var nowhere = new StageStore(Path.Combine(folder, "empty"), new HttpClient(root), "https://root.test/");
        Assert.Null(await nowhere.PrepareAsync("TOHO", new Random(1), cancel));
    }

    [Fact]
    public async Task WhatIsYetToComeIsKnownBeforeAndToldAsItComes()
    {
        var cancel = TestContext.Current.CancellationToken;
        var root = new Root();
        var published = Published();
        root.Publish(Catalog, published);
        var store = new StageStore(folder, new HttpClient(root), "https://root.test/");
        var plan = await store.PlanAsync("TOHO", new Random(1));
        long all = StageCatalog.Read(Catalog).Files(plan!.Choice).Sum(name => (long)published[name].Length);
        Assert.Equal(all, plan.MissingBytes);
        // Choosing downloads nothing.
        Assert.Equal(2, root.Asked.Count);

        var told = new List<(long Received, long Expected)>();
        var spec = await store.FetchAsync(plan, new Told(told), cancel);
        Assert.Equal(11, spec!.Files.Count);
        Assert.Equal(all, told.Max(t => t.Received));
        Assert.All(told, t => Assert.Equal(all, t.Expected));

        // Here now: nothing more to come, for this backdrop or another of the same files.
        Assert.Equal(0, (await store.PlanAsync("toho", new Random(2)))!.MissingBytes);
        // Another backdrop's files are yet to come.
        Assert.True((await store.PlanAsync(null, new Random(1)))!.MissingBytes > 0);
    }

    sealed class Told(List<(long, long)> into) : IProgress<(long Received, long Expected)>
    {
        public void Report((long Received, long Expected) value) { lock (into) into.Add(value); }
    }

    // The editor's side: playing a chart downloads its backdrop first, saying how far it is, and
    // the play is entered with it; with it here already nothing is shown; stopping the wait plays
    // on the stage's own picture.
    sealed class Dialogs : IDialogService
    {
        public readonly List<string> Said = new();
        public bool Stop;
        public Task<bool> ProgressAsync(string title, string waiting, Func<int, int, string> describe, Func<IProgress<(int Done, int Total)>, CancellationToken, Task> work)
        {
            Said.Add(title);
            if (Stop) return Task.FromResult(false);
            return Run();
            async Task<bool> Run()
            {
                await work(new Heard(this, describe), default);
                return true;
            }
        }
        sealed class Heard(Dialogs dialogs, Func<int, int, string> describe) : IProgress<(int Done, int Total)>
        {
            public void Report((int Done, int Total) value) { lock (dialogs.Said) dialogs.Said.Add(describe(value.Done, value.Total)); }
        }
        public Task<string?> PickFolderAsync(string title) => Task.FromResult<string?>(null);
        public Task<string?> PickFileAsync(string title, string filterName, params string[] patterns) => Task.FromResult<string?>(null);
        public Task<IReadOnlyList<string>> PickFilesAsync(string title) => Task.FromResult<IReadOnlyList<string>>(Array.Empty<string>());
        public Task OfferAsync(string file) => Task.CompletedTask;
        public Task<NewProjectRequest?> NewProjectAsync(string location) => Task.FromResult<NewProjectRequest?>(null);
        public Task MessageAsync(string title, string message) => Task.CompletedTask;
        public Task<bool> ConfirmAsync(string title, string message, string confirm) => Task.FromResult(true);
        public Task<string?> PromptAsync(string title, string message, string value) => Task.FromResult<string?>(null);
        public Task<string?> BranchConditionAsync(string title, OurTaikoEdit.Core.Languages.IChartLanguage language, string written) => Task.FromResult<string?>(null);
        public Task<NewBlock?> NewBlockAsync(OurTaikoEdit.Core.Languages.IChartLanguage language, IReadOnlyList<BlockCourse> courses, IReadOnlyList<OurTaikoEdit.Core.Languages.ChartBlock> blocks, int current) => Task.FromResult<NewBlock?>(null);
        public Task<SaveChoice> AskSaveAsync(string name) => Task.FromResult(SaveChoice.Discard);
        public Task<bool> SettingsAsync(OurTaikoEdit.Core.Settings.AppSettings settings) => Task.FromResult(false);
        public Task<VideoExportOptions?> ExportVideoAsync(OurTaikoEdit.Core.Settings.AppSettings settings, VideoExportRequest request) => Task.FromResult<VideoExportOptions?>(null);
    }

    [AvaloniaFact]
    public async Task PlayingAChartDownloadsItsBackdropFirstAndEntersWithIt()
    {
        var root = new Root();
        root.Publish(Catalog, Published());
        var store = new StageStore(Path.Combine(folder, "stage"), new HttpClient(root), "https://root.test/");
        var opener = EditorViewModel.OpenStages;
        EditorViewModel.OpenStages = _ => store;
        try
        {
            string project = Path.Combine(folder, "Song");
            Directory.CreateDirectory(project);
            System.IO.File.WriteAllText(Path.Combine(project, "Song.tja"), "TITLE:Song\nSCENEPRESET:toho\n" + Notes);
            var registry = new OurTaikoEdit.Core.Projects.ProjectRegistry(Path.Combine(folder, "data"));
            var settings = OurTaikoEdit.Core.Settings.AppSettings.Load(Path.Combine(folder, "data"));
            var dialogs = new Dialogs();
            PlayViewModel? play = null;
            var editor = new EditorViewModel(registry.OpenFolder(project), dialogs, () => { }, settings, scene => play = scene);

            await editor.PlayFromStartCommand.ExecuteAsync(null);
            Assert.NotNull(play);
            Assert.Equal("TOHO", play.Stage!.Spec.Choice.Preset);
            // The dialog was up, and said how much had come.
            Assert.Equal(OurTaikoEdit.Core.Localization.Loc.T("StageTitle"), dialogs.Said[0]);
            Assert.True(dialogs.Said.Count > 1);
            play.Back();

            // Again: its files are here, nothing is shown.
            dialogs.Said.Clear();
            play = null;
            await editor.PlayFromStartCommand.ExecuteAsync(null);
            Assert.NotNull(play!.Stage);
            Assert.Empty(dialogs.Said);
            play.Back();

            // A chart naming no backdrop gets other sets; the wait stopped, it is played without them.
            string other = Path.Combine(folder, "Other");
            Directory.CreateDirectory(other);
            System.IO.File.WriteAllText(Path.Combine(other, "Other.tja"), "TITLE:Other\n" + Notes);
            editor = new EditorViewModel(registry.OpenFolder(other), dialogs, () => { }, settings, scene => play = scene);
            dialogs.Stop = true;
            play = null;
            await editor.PlayFromStartCommand.ExecuteAsync(null);
            Assert.NotNull(play);
            Assert.Null(play.Stage);
            Assert.Single(dialogs.Said);
            play.Back();

            // Turned off in the settings: no backdrop, and nothing asked.
            settings.PlayStage = false;
            dialogs.Stop = false;
            dialogs.Said.Clear();
            int asked = root.Asked.Count;
            await editor.PlayFromStartCommand.ExecuteAsync(null);
            Assert.Null(play!.Stage);
            Assert.Equal(asked, root.Asked.Count);
        }
        finally { EditorViewModel.OpenStages = opener; }
    }

    [Fact]
    public async Task AFileThatIsNotWhatTheIndexSaysIsLeftOut()
    {
        var root = new Root();
        root.Publish(Catalog, Published());
        // The header's bytes are not the ones listed; the scene's are missing.
        string header = root.Served.Keys.Single(k => k.StartsWith(StageStore.FilesPath + "header/toho."));
        root.Served[header] = root.Served[header].Reverse().ToArray();
        root.Served.Remove(root.Served.Keys.Single(k => k.StartsWith(StageStore.FilesPath + "scene/toho.")));
        var store = new StageStore(folder, new HttpClient(root), "https://root.test/");
        var spec = await store.PrepareAsync("TOHO", new Random(1), TestContext.Current.CancellationToken);
        Assert.Equal(9, spec!.Files.Count);
        Assert.DoesNotContain("header/toho", spec.Files.Keys);
        Assert.DoesNotContain("scene/toho", spec.Files.Keys);
        // The rest still makes a backdrop.
        Assert.NotNull(StageBackdrop.Load(spec));
    }

    // ---- The parts through a play.

    // The spec of a choice of the test catalog, its files written to the test's folder.
    StageSpec Spec(string? preset)
    {
        var catalog = StageCatalog.Read(Catalog);
        var choice = catalog.Choose(preset, new Random(0));
        var published = Published();
        var files = new Dictionary<string, string>();
        foreach (string name in catalog.Files(choice))
        {
            string path = Path.Combine(folder, name.Replace('/', '_') + ".otanim");
            System.IO.File.WriteAllBytes(path, published[name]);
            files[name] = path;
        }
        return StageSpec.Of(catalog, choice, files);
    }

    static List<StageDraw> Draws(StageBackdrop stage)
    {
        var draws = new List<StageDraw>();
        stage.Draws(draws);
        return draws;
    }

    [Fact]
    public void TheHeaderAndTheSceneFollowTheClearLineAndAStreakOfMisses()
    {
        var stage = StageBackdrop.Load(Spec("TOHO"))!;
        var playing = new StagePlayer(Clear: false, GaugeFull: false, MissStreak: false, Gauge: 0);
        stage.Advance(0, 120, playing);
        Assert.Equal((0f, 0f, 1f, 0f), (stage.HeaderClear, stage.SceneClear, stage.HeaderShade, stage.CrowdShown));
        // The header's layers, the scene's, and the troupe's lead hopping in.
        Assert.Equal(new[] { "normal", "normal", "rig" }, Draws(stage).Select(d => d.Clip.Name).ToArray());

        // Over the clear line: the clear clips fade in over a quarter of a second.
        var cleared = playing with { Clear = true, Gauge = 1 };
        stage.Advance(1, 120, playing);
        stage.Advance(1.125, 120, cleared);
        Assert.Equal(0.5f, stage.HeaderClear, 3);
        Assert.Equal(0.5f, stage.SceneClear, 3);
        stage.Advance(1.5, 120, cleared);
        Assert.Equal((1f, 1f), (stage.HeaderClear, stage.SceneClear));
        var names = Draws(stage).Where(d => d.Box.Height < 1080).Select(d => (d.Clip.Name, d.Alpha)).ToArray();
        // The header keeps its layers under its clear; the scene's clear, a file of its own, takes the scene's place.
        Assert.Equal(new[] { ("normal", 1f), ("clear", 1f), ("clear", 1f) }, names);

        // Back under it: they fade out, and the scene is back.
        stage.Advance(1.625, 120, playing);
        Assert.Equal(0.5f, stage.SceneClear, 3);
        Assert.Contains(Draws(stage), d => d.Clip.Name == "normal" && d.Box.Top == 540);
        stage.Advance(2, 120, playing);
        Assert.Equal((0f, 0f), (stage.HeaderClear, stage.SceneClear));

        // A streak of misses darkens the header, as slowly; the scene is not darkened.
        var missing = playing with { MissStreak = true };
        stage.Advance(2.125, 120, missing);
        Assert.Equal(0.775f, stage.HeaderShade, 3);
        stage.Advance(3, 120, missing);
        Assert.Equal(0.55f, stage.HeaderShade, 3);
        var drawn = Draws(stage);
        Assert.Equal(0.55f, drawn.First(d => d.Box.Height == 276).Shade, 3);
        Assert.Equal(1f, drawn.First(d => d.Box.Top == 540).Shade);
        stage.Advance(4, 120, playing);
        Assert.Equal(1f, stage.HeaderShade);

        // A full gauge brings the crowd, in front of everything else of the backdrop.
        stage.Advance(5, 120, cleared with { GaugeFull = true });
        stage.Advance(6, 120, cleared with { GaugeFull = true });
        Assert.Equal(1f, stage.CrowdShown);
        Assert.Equal("full", Draws(stage)[^1].Clip.Name);

        // A play started again starts the backdrop again.
        stage.Restart();
        stage.Advance(0, 120, playing);
        Assert.Equal((0f, 0f, 1f, 0f), (stage.HeaderClear, stage.SceneClear, stage.HeaderShade, stage.CrowdShown));
    }

    [Fact]
    public void TheDancersComeAsTheGaugeFills()
    {
        // The usual troupe: three from the start, the fourth from half a gauge, the fifth at the clear.
        var stage = StageBackdrop.Load(Spec(null))!;
        double time = 0;
        void Run(double seconds, StagePlayer player)
        {
            for (double end = time + seconds; time < end; time += 1 / 60.0) stage.Advance(time, 120, player);
        }
        var player = new StagePlayer(false, false, false, 0);
        Run(2, player);
        Assert.Equal(3, stage.Dancers);
        Run(4, player with { Gauge = 0.5 });
        Assert.Equal(4, stage.Dancers);
        Run(4, player with { Gauge = 1, Clear = true });
        Assert.Equal(5, stage.Dancers);
        // Each is drawn over the whole stage, behind the stand and the crowd.
        var drawn = Draws(stage).Select(d => d.Clip.Name).ToArray();
        Assert.Equal(5, drawn.Count(n => n == "rig"));
        Assert.True(Array.LastIndexOf(drawn, "rig") < Array.LastIndexOf(drawn, "normal"));
        // Losing the gauge sends them off again, down to three.
        Run(8, player);
        Assert.Equal(3, stage.Dancers);

        // A collab troupe's lead comes alone.
        var collab = StageBackdrop.Load(Spec("TOHO"))!;
        time = 0;
        for (; time < 2; time += 1 / 60.0) collab.Advance(time, 120, player);
        Assert.Equal(1, collab.Dancers);
    }

    [Fact]
    public void ADrumrollHitThrowsOneClipAFrameAndAJudgmentBringsACharacter()
    {
        var stage = StageBackdrop.Load(Spec("TOHO"))!;
        var player = new StagePlayer(false, false, false, 0);
        stage.Advance(0, 120, player);
        stage.DrumrollHit();
        stage.DrumrollHit();
        Assert.Equal(1, stage.ThrownOut);
        stage.Advance(0.1, 120, player);
        stage.DrumrollHit();
        Assert.Equal(2, stage.ThrownOut);
        // Each is thrown within its clip's spread (x 360, y 15 for the first clip; 10, 20 for the second).
        foreach (var thrown in Draws(stage).Where(d => d.Clip.Name is "a" or "b"))
        {
            var (x, y) = thrown.Clip.Name == "a" ? (360, 15) : (10, 20);
            Assert.InRange(thrown.Dx, -x, x);
            Assert.InRange(thrown.Dy, -y, y);
        }
        // A clip of 5 frames at 10 a second is over after half a second.
        stage.Advance(0.55, 120, player);
        Assert.Equal(1, stage.ThrownOut);
        stage.Advance(0.7, 120, player);
        Assert.Equal(0, stage.ThrownOut);

        // 良 and 可 bring out a good character, 不可 a bad one; at 240 BPM they are twice as quick.
        stage.Judged(missed: false, 120);
        stage.Judged(missed: true, 240);
        Assert.Equal(2, stage.CharactersOut);
        Assert.Equal(new[] { "good_a", "bad_a" }, Draws(stage).Where(d => d.Clip.Name.Contains('_')).Select(d => d.Clip.Name).ToArray());
        stage.Advance(1.0, 120, player);
        Assert.Equal(1, stage.CharactersOut);

        // The same play again throws the same clips to the same places.
        (string, float, float)[] Throws()
        {
            stage.Restart();
            for (int i = 0; i < 6; i++) { stage.Advance(i * 0.01, 120, player); stage.DrumrollHit(); }
            return Draws(stage).Where(d => d.Clip.Name is "a" or "b").Select(d => (d.Clip.Name, d.Dx, d.Dy)).ToArray();
        }
        var first = Throws();
        Assert.Equal(6, first.Length);
        Assert.Equal(first, Throws());
    }

    // ---- The stage drawn.

    const string Notes = "BPM:120\nOFFSET:0\nCOURSE:Easy\nLEVEL:1\n#START\n1111,\n1111,\n1111,\n1111,\n5000000000000008,\n#END\n";
    static TaikoChart Chart() => new TjaLanguage().Analyze(Notes, 0).Chart!;

    sealed class Staged : IDisposable
    {
        public double Now;
        public readonly PlayViewModel Play;
        public readonly PlayStage Stage;
        readonly RenderTargetBitmap target = new(new PixelSize(960, 540));

        public Staged(StageBackdrop? stage, bool auto = true)
        {
            var (play, error) = PlayViewModel.Create(Chart(), "", "", null, BranchRoute.Normal, null, 0, false, () => { }, () => Now, stage: stage);
            Assert.Null(error);
            Play = play!;
            Play.Auto = auto;
            Stage = new PlayStage { DataContext = Play };
            Stage.Measure(new Size(960, 540));
            Stage.Arrange(new Rect(0, 0, 960, 540));
        }

        public void RunTo(double time)
        {
            while (Play.Time < time - 1e-9 && !Play.Finished) { Now += 1 / 60.0; Play.Tick(); }
        }

        // The colour at a place of the stage (960 × 540), as red, green, blue.
        public (byte R, byte G, byte B) At(int x, int y, string? save = null)
        {
            target.Render(Stage);
            var pixels = new byte[960 * 540 * 4];
            unsafe { fixed (byte* p = pixels) target.CopyPixels(new PixelRect(0, 0, 960, 540), (IntPtr)p, pixels.Length, 960 * 4); }
            if (save != null)
            {
                string shots = Environment.GetEnvironmentVariable("OURTAIKOEDIT_SCREENSHOTS") is { Length: > 0 } dir ? dir : Path.Combine(AppContext.BaseDirectory, "screenshots");
                Directory.CreateDirectory(shots);
                target.Save(Path.Combine(shots, save));
            }
            int i = (y * 960 + x) * 4;
            bool rgba = target.Format == Avalonia.Platform.PixelFormats.Rgba8888;
            return (pixels[rgba ? i : i + 2], pixels[i + 1], pixels[rgba ? i + 2 : i]);
        }

        public void Dispose() => target.Dispose();
    }

    // Places of the stage clear of the play's own art: in the header, and in the scene below the lane.
    const int HeaderX = 500, HeaderY = 60, SceneX = 480, SceneY = 400;

    [AvaloniaFact]
    public void TheBackdropIsDrawnBehindThePlayAndChangesWithIt()
    {
        using var staged = new Staged(StageBackdrop.Load(Spec("HALF")));
        // Before the first note: the header's layers, the scene, and the dancers hopping in over it.
        staged.RunTo(-1.9);
        Assert.Equal((200, 0, 0), staged.At(HeaderX, HeaderY));
        Assert.True(staged.Stage.StageClips >= 2);
        staged.RunTo(-0.5);
        // Three dancers of the usual troupe, the last over the others: its own grey, behind the stand's.
        Assert.Equal(3, staged.Play.Stage!.Dancers);
        Assert.Equal((50, 50, 50), staged.At(SceneX, SceneY));

        // An Easy chart all 良 is over the clear line soon: the header's clear over its layers.
        staged.RunTo(9.5);
        Assert.True(staged.Play.Session.IsClear);
        Assert.Equal((0, 200, 0), staged.At(HeaderX, HeaderY, "play-stage.png"));
        // The drumroll throws its clips, and they are gone a while after it.
        Assert.True(staged.Play.Stage.ThrownOut > 0);
        staged.RunTo(11.5);
        Assert.Equal(0, staged.Play.Stage.ThrownOut);

        // Started again, the backdrop starts again.
        staged.Play.Restart();
        Assert.Equal((200, 0, 0), staged.At(HeaderX, HeaderY));
    }

    [AvaloniaFact]
    public void WithoutABackdropTheStillPictureStandsAndMissesDarkenTheHeader()
    {
        using var staged = new Staged(null);
        staged.RunTo(1);
        Assert.Equal(0, staged.Stage.StageClips);
        Assert.NotEqual((200, 0, 0), staged.At(HeaderX, HeaderY));

        // Six 不可 in a row (nobody plays) darken the header: 200 × 0.55.
        using var missing = new Staged(StageBackdrop.Load(Spec("HALF")), auto: false);
        missing.RunTo(6);
        Assert.Equal(0.55f, missing.Play.Stage!.HeaderShade, 3);
        Assert.Equal((110, 0, 0), missing.At(HeaderX, HeaderY));
    }

    // A video's frames have the backdrop, and a piece of the video drawn on its own (by a copy of
    // the app told of the backdrop) is the same frames as drawn in one go.
    [AvaloniaFact]
    public void AVideosFramesHaveTheBackdropWhereverTheyAreDrawnFrom()
    {
        var spec = Spec("TOHO");
        var source = new VideoExportSource(Chart(), "", "", 0, BranchRoute.Normal, null, HitSounds.Don(48000), HitSounds.Ka(48000), 1, 1)
        {
            ChartText = Notes, ChartBlock = 0, Stage = spec,
        };
        var options = new VideoExportOptions("", 320, 180, 30, false, false, "");
        int frames = VideoExporter.Rehearse(source, options).Frames, size = 320 * 180 * 4;
        var all = new List<byte[]>();
        using (var drawn = new VideoFrames(source, options, 320, 180))
            for (int f = 0; f < frames; f++)
            {
                var pixels = new byte[size];
                unsafe { fixed (byte* p = pixels) drawn.Draw((IntPtr)p, size); }
                all.Add(pixels);
            }
        // The header's red at the start, its clear's green by the end.
        int header = (20 * 320 + 166) * 4;
        Assert.Equal(0, all[0][header + 1]);
        Assert.Equal(200, all[frames - 30][header + 1]);

        var job = new FrameJob(source, options, 320, 180, frames, false, null!, null, default);
        string json = System.Text.Json.JsonSerializer.Serialize(FrameRequest.Of(job)!, FrameJson.Default.FrameRequest);
        var told = System.Text.Json.JsonSerializer.Deserialize(json, FrameJson.Default.FrameRequest)!;
        Assert.Equal(spec.Choice, told.Stage!.Choice);
        // From the start, among the notes, in the drumroll (its clips thrown) and at the end.
        foreach (int first in new[] { 0, frames / 3, frames * 4 / 5, frames - 4 })
        {
            var (piece, error) = told.Open();
            Assert.True(piece != null, error);
            using (piece)
            {
                piece!.SkipTo(first);
                for (int f = first; f < Math.Min(frames, first + 3); f++)
                {
                    var pixels = new byte[size];
                    unsafe { fixed (byte* p = pixels) piece.Draw((IntPtr)p, size); }
                    Assert.True(pixels.AsSpan().SequenceEqual(all[f]), $"frame {f} (a piece from {first}) differs");
                }
            }
        }
    }
}
