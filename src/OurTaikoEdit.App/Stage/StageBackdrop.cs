using Avalonia;
using OurTaiko;
using SkiaSharp;

namespace OurTaikoEdit.App.Stage;

// One of a backdrop's files, read: the animation and its picture.
public sealed class StageFile
{
    public required Otanim File { get; init; }
    public required SKImage Picture { get; init; }
    SKShader? shader;
    // The picture as what a mesh is filled with.
    public SKShader Shader => shader ??= Picture.ToShader(SKShaderTileMode.Clamp, SKShaderTileMode.Clamp, new SKSamplingOptions(SKFilterMode.Linear));

    // Throws InvalidDataException for bytes that are not an .otanim with a PNG picture.
    public static StageFile Read(byte[] bytes)
    {
        var file = Otanim.Parse(bytes);
        // Decoded as written, not multiplied by its alpha.
        using var decoded = SKBitmap.Decode(file.Texture, Info(file.Texture)) ?? throw new InvalidDataException("its picture is not a PNG");
        // A file whose picture is already multiplied by its alpha is taken as it is written.
        var info = decoded.Info.WithAlphaType(file.Premultiplied ? SKAlphaType.Premul : SKAlphaType.Unpremul);
        var picture = SKImage.FromPixelCopy(info, decoded.GetPixels(), decoded.RowBytes) ?? throw new InvalidDataException("its picture cannot be read");
        // The PNG is not needed again.
        file.Texture = [];
        return new StageFile { File = file, Picture = picture };
    }

    static SKImageInfo Info(byte[] png)
    {
        using var codec = SKCodec.Create(new MemoryStream(png)) ?? throw new InvalidDataException("its picture is not a PNG");
        return new SKImageInfo(codec.Info.Width, codec.Info.Height, SKColorType.Rgba8888, SKAlphaType.Unpremul);
    }
}

// A clip to draw: `Seconds` into it, as see-through as Alpha says and as dark as Shade (1 its own
// colours), fitted into Box (stage pixels) and moved by (Dx, Dy).
public readonly record struct StageDraw(StageFile File, Otanim.Clip Clip, double Seconds, float Alpha, float Shade, Rect Box, float Dx = 0, float Dy = 0);

// What the backdrop follows of the player. Gauge is the soul gauge's fill relative to the clear line.
public readonly record struct StagePlayer(bool Clear, bool GaugeFull, bool MissStreak, double Gauge);

// The play backdrop as OurTaikoPlay draws it (StageView and the views it drives), for the
// one-player play: the header above the lane, the scene below it with its clear state, what a
// drumroll throws across the play area, the dancers, the stand, the crowd of a full gauge and the
// characters a pack's hits bring out. This is the state of it all (which clip, how far in, how
// faded); StageRenderer draws what Draws lists.
//
// Unlike the game's, which loops on the wall clock, it runs on the play's own clock: a paused play
// stands still, and a video's frames are the same however they are drawn (what is random, a
// drumroll's clip and where it is thrown, is drawn from a seed).
public sealed class StageBackdrop
{
    public const string LayerClip = "normal", ClearClip = "clear", TopClip = "top", CrowdClip = "full", ReleaseClip = "release", RigClip = "rig";
    const double StageWidth = 1920, StageHeight = 1080;
    static readonly Rect HeaderBox = new(0, 0, StageWidth, 276), LowerBox = new(0, 540, StageWidth, 540), FullBox = new(0, 0, StageWidth, StageHeight);
    // Seconds a clear clip takes to fade in and out, and a band to darken; how bright it is dark.
    const float Fade = 0.25f, DarkShade = 0.55f;

    public StageSpec Spec { get; }
    readonly Band header, scene, footer, crowd;
    readonly Thrown renda, chibi;
    readonly List<StageFile> members = new();
    readonly StageTroupeSpec? troupeSpec;
    DancerTroupe? troupe;
    Random random = new(Seed);
    double clock, last = double.NaN;
    int tick;
    const int Seed = 20261122;

    StageBackdrop(StageSpec spec, IReadOnlyDictionary<string, StageFile> files)
    {
        Spec = spec;
        var choice = spec.Choice;
        StageFile? File(string part, string? name) => name != null && files.TryGetValue(part + "/" + name, out var file) ? file : null;
        header = new Band(File(StageCatalog.HeaderFolder, choice.Header), null, ClearClip, spec.SyncClear);
        var sceneFile = File(StageCatalog.SceneFolder, choice.Scene);
        scene = choice.Clear == StagePack.None ? new Band(sceneFile, null, null, false)
            : new Band(sceneFile, File(StageCatalog.ClearFolder, choice.Clear), ClearClip, false);
        footer = new Band(File(StageCatalog.FooterFolder, choice.Footer), null, ClearClip, false);
        crowd = new Band(null, File(StageCatalog.CrowdFolder, choice.Crowd), CrowdClip, false);
        renda = new Thrown(File(StageCatalog.RendaFolder, choice.Renda), spec.Spread);
        chibi = new Thrown(File(StageCatalog.ChibiFolder, choice.Chibi), []);
        troupeSpec = spec.Troupe;
        if (troupeSpec != null && choice.Troupe != null)
        {
            if (troupeSpec.Movie) { if (File(StageCatalog.DancerFolder, choice.Troupe) is { } movie) members.Add(movie); }
            else
                for (int i = 0; i < troupeSpec.Members; i++)
                {
                    // They come in order, so a missing one ends the troupe there.
                    if (File(StageCatalog.DancerFolder, choice.Troupe + "_" + i) is not { } member || member.File.Find(RigClip) == null) break;
                    members.Add(member);
                }
        }
        Restart();
    }

    // The backdrop a spec names, its files read from where the spec says they are; null when none
    // of them can be read (a file that cannot be is left out, as the game leaves it).
    public static StageBackdrop? Load(StageSpec spec)
    {
        var files = new Dictionary<string, StageFile>();
        foreach (var (name, path) in spec.Files)
        {
            try { files[name] = StageFile.Read(System.IO.File.ReadAllBytes(path)); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidDataException or ArgumentException or OverflowException) { }
        }
        return files.Count == 0 ? null : new StageBackdrop(spec, files);
    }

    // From the start of a play: nothing thrown, the opening dancers yet to hop in.
    public void Restart()
    {
        clock = 0; last = double.NaN; tick = 0;
        random = new Random(Seed);
        header.Restart(); scene.Restart(); footer.Restart(); crowd.Restart();
        renda.Restart(); chibi.Restart();
        troupe = null;
        if (members.Count == 0 || troupeSpec == null) return;
        var rigs = new DancerRig[members.Count];
        for (int i = 0; i < rigs.Length; i++)
        {
            int frames = members[i].File.Find(RigClip)?.Frames.Length ?? 0;
            // A movie has no way in or out: the whole clip is its dance.
            rigs[i] = troupeSpec.Movie ? new DancerRig(frames, 0, frames) : new DancerRig(frames, troupeSpec.Dance, troupeSpec.LeaveAt(i));
        }
        troupe = new DancerTroupe(rigs, troupeSpec.LeadFirst);
    }

    // The play has come to `time` (chart seconds, never back within a play), where the chart's
    // tempo is `bpm` and the player is doing this.
    public void Advance(double time, double bpm, StagePlayer player)
    {
        double step = double.IsNaN(last) ? 0 : Math.Max(0, time - last);
        last = time;
        clock += step;
        tick++;
        header.Cleared = player.Clear; header.Dark = player.MissStreak;
        scene.Cleared = player.Clear;
        crowd.Cleared = player.GaugeFull; crowd.Bpm = bpm > 0 ? bpm : 120;
        header.Show(clock); scene.Show(clock); footer.Show(clock); crowd.Show(clock);
        renda.Show(clock); chibi.Show(clock);
        if (troupe == null) return;
        troupe.Advance(time, bpm);
        if (!troupeSpec!.Movie) troupe.SetCount(DancerTroupe.CountFor(player.Gauge, player.Clear, troupeSpec.LeadFirst));
    }

    // A drumroll was hit: one of the set's clips is thrown (at most one a frame, as the game counts them).
    public void DrumrollHit() => renda.Hit(clock, tick, random.Next(), 1, random);

    // A note was judged: one of the pack's characters for it comes out.
    public void Judged(bool missed, double bpm) => chibi.Judged(clock, tick, missed, bpm, random);

    // How much of the header's and the scene's clear state shows, how dark the header is, how many
    // drumroll clips are out and how many dancers are on stage (tests).
    public float HeaderClear => header.ClearAlpha;
    public float SceneClear => scene.ClearAlpha;
    public float HeaderShade => header.Shade;
    public float CrowdShown => crowd.ClearAlpha;
    public int ThrownOut => renda.Out;
    public int CharactersOut => chibi.Out;
    public int Dancers
    {
        get
        {
            if (troupe == null) return 0;
            if (troupeSpec!.Movie) return 1;
            int on = 0;
            for (int i = 0; i < troupe.Slots; i++) if (troupe.FrameOf(i) >= 0) on++;
            return on;
        }
    }

    // What is drawn now, back to front: the header with its characters, the scene, the drumroll's
    // clips, the dancers, the stand, the crowd.
    public void Draws(List<StageDraw> into)
    {
        header.Emit(into, HeaderBox);
        chibi.Emit(into, HeaderBox);
        scene.Emit(into, LowerBox);
        renda.Emit(into, FullBox);
        if (troupe != null)
        {
            if (troupeSpec!.Movie)
            {
                var rig = members[0].File.Find(RigClip);
                if (rig != null && rig.Frames.Length > 0) into.Add(Rig(members[0], rig, (int)(troupe.Frame % rig.Frames.Length)));
            }
            else
                for (int i = 0; i < troupe.Slots; i++)
                {
                    int frame = troupe.FrameOf(i);
                    if (frame >= 0) into.Add(Rig(members[i], members[i].File.Find(RigClip)!, frame));
                }
        }
        footer.Emit(into, LowerBox);
        crowd.Emit(into, LowerBox);
    }

    // Mid-frame, clear of rounding. A rig's frames are pictures, each on a part of its own, so
    // none is eased into the next.
    static StageDraw Rig(StageFile file, Otanim.Clip rig, int frame)
        => new(file, rig, (Math.Clamp(frame, 0, rig.Frames.Length - 1) + 0.5) / DancerTroupe.BeatFrames, 1, 1, FullBox);

    // One band (StageBandView): its layers (the clips named normal, and normal_*) loop; while
    // Cleared its clear clips play over them from their start until Cleared goes, each change a
    // fade. A crowd's file may have a way out ("release"): then it comes and goes on the beat.
    sealed class Band
    {
        readonly StageFile? file, clearFile;
        readonly List<Otanim.Clip> layers = new(), overlays = new(), foreground = new();
        readonly bool replaceNormal, syncClear;
        readonly Otanim.Clip? release;
        bool crowdWasFull;
        double crowdBeats, started = double.NaN, clearStarted = double.NaN, shownAt;

        public bool Cleared, Dark;
        public double Bpm = 120;
        public float ClearAlpha { get; private set; }
        public float Shade { get; private set; } = 1;

        public Band(StageFile? file, StageFile? clearFile, string? clearClip, bool syncClear)
        {
            this.file = file;
            this.clearFile = clearFile ?? file;
            this.syncClear = syncClear;
            replaceNormal = file != null && clearFile != null;
            release = clearClip == CrowdClip ? clearFile?.File.Find(ReleaseClip) : null;
            Add(file, LayerClip, layers);
            Add(this.clearFile, clearClip, overlays);
            Add(file, TopClip, foreground);
        }

        static void Add(StageFile? from, string? prefix, List<Otanim.Clip> to)
        {
            if (from == null || prefix == null) return;
            foreach (var clip in from.File.Clips)
                if (clip.Name == prefix || clip.Name.StartsWith(prefix + "_", StringComparison.Ordinal)) to.Add(clip);
        }

        public void Restart()
        {
            started = clearStarted = double.NaN;
            ClearAlpha = 0; Shade = 1;
            crowdWasFull = false; crowdBeats = 0;
            Cleared = Dark = false;
        }

        double Seconds => double.IsNaN(started) ? 0 : shownAt - started;
        double ClearSeconds => double.IsNaN(clearStarted) ? 0 : shownAt - clearStarted;

        public void Show(double now)
        {
            if (double.IsNaN(started)) started = shownAt = now;
            double step = now - shownAt;
            shownAt = now;
            float change = (float)(step / Fade);
            float wanted = Dark ? DarkShade : 1, most = change * (1 - DarkShade);
            Shade = Math.Abs(wanted - Shade) <= most ? wanted : Shade + Math.Sign(wanted - Shade) * most;
            if (release != null)
            {
                if (Cleared != crowdWasFull) crowdBeats = 0;
                else crowdBeats += Math.Max(0, step) * Bpm / 60;
                if (Cleared && !crowdWasFull) clearStarted = now;
                bool visible = Cleared || (!double.IsNaN(clearStarted) && crowdBeats <= release.Duration);
                if (!visible) clearStarted = double.NaN;
                ClearAlpha = visible ? 1 : 0;
                crowdWasFull = Cleared;
                return;
            }
            if (overlays.Count == 0) return;
            ClearAlpha = Math.Clamp(ClearAlpha + (Cleared ? change : -change), 0, 1);
            if (Cleared && double.IsNaN(clearStarted)) clearStarted = now;
            // Faded out: the next clear starts the clip over.
            if (!Cleared && ClearAlpha <= 0) clearStarted = double.NaN;
        }

        public void Emit(List<StageDraw> into, Rect box)
        {
            if (release != null)
            {
                if (ClearAlpha > 0 && overlays.Count > 0) into.Add(new StageDraw(clearFile!, Cleared ? overlays[0] : release, crowdBeats, ClearAlpha, Shade, box));
                return;
            }
            if (file != null && !(replaceNormal && ClearAlpha >= 1))
                foreach (var clip in layers) into.Add(new StageDraw(file, clip, Seconds, 1, Shade, box));
            if (clearFile != null && !double.IsNaN(clearStarted) && ClearAlpha > 0)
                foreach (var clip in overlays) into.Add(new StageDraw(clearFile, clip, syncClear ? Seconds : ClearSeconds, ClearAlpha, Shade, box));
            if (file != null)
                foreach (var clip in foreground) into.Add(new StageDraw(file, clip, Seconds, 1, Shade, box));
        }
    }

    // Clips played once each, however many are out (StageRendaView): what a drumroll throws across
    // the play area, and the characters hits bring out (clips good_* and bad_*).
    sealed class Thrown
    {
        readonly StageFile? file;
        readonly IReadOnlyList<float> spread;
        readonly int[] good, bad;
        readonly List<(Otanim.Clip Clip, double Started, double Rate, float Dx, float Dy)> playing = new();
        int lastTick = -1;
        double shownAt;

        public int Out => playing.Count;

        public Thrown(StageFile? file, IReadOnlyList<float> spread)
        {
            this.file = file;
            this.spread = spread;
            var positive = new List<int>();
            var negative = new List<int>();
            for (int i = 0; file != null && i < file.File.Clips.Length; i++)
            {
                string label = file.File.Clips[i].Name;
                if (label.StartsWith("good_", StringComparison.Ordinal)) positive.Add(i);
                if (label.StartsWith("bad_", StringComparison.Ordinal)) negative.Add(i);
            }
            good = positive.ToArray(); bad = negative.ToArray();
        }

        public void Restart()
        {
            playing.Clear();
            lastTick = -1;
        }

        public void Judged(double now, int tick, bool missed, double bpm, Random random)
        {
            var options = missed ? bad : good;
            if (options.Length == 0) return;
            Hit(now, -1, options[random.Next(options.Length)], bpm > 0 ? bpm / 120 : 1, random);
        }

        // pick says which of the file's clips this hit plays; tick: at most one a frame (-1: any number).
        public void Hit(double now, int tick, int pick, double rate, Random random)
        {
            if (file == null || file.File.Clips.Length == 0) return;
            if (tick >= 0)
            {
                if (tick == lastTick) return;
                lastTick = tick;
            }
            var clips = file.File.Clips;
            int index = pick % clips.Length, pairs = spread.Count / 2;
            float rangeX = pairs > 0 ? spread[index % pairs * 2] : 0, rangeY = pairs > 0 ? spread[index % pairs * 2 + 1] : 0;
            // x to the right, y up, as the game's layout has them.
            float dx = (float)((random.NextDouble() * 2 - 1) * rangeX), dy = (float)((random.NextDouble() * 2 - 1) * rangeY);
            // The newest is drawn over the others.
            playing.Add((clips[index], now, rate, dx, -dy));
        }

        public void Show(double now)
        {
            shownAt = now;
            playing.RemoveAll(p => (now - p.Started) * p.Rate > p.Clip.Frames.Length / p.Clip.Fps);
        }

        public void Emit(List<StageDraw> into, Rect box)
        {
            foreach (var p in playing) into.Add(new StageDraw(file!, p.Clip, (shownAt - p.Started) * p.Rate, 1, 1, box, p.Dx, p.Dy));
        }
    }
}
