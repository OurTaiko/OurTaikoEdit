using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using Avalonia.Threading;
using OurTaiko;
using OurTaikoEdit.Audio;
using OurTaikoEdit.Core.Ffmpeg;
using OurTaikoEdit.Core.Localization;
using OurTaikoEdit.Core.Mods;
using OurTaikoEdit.Core.Projects;
using OurTaikoEdit.Core.Settings;
using OurTaikoEdit.Tja;

namespace OurTaikoEdit.App.Export;

// A video made without the window, for scripts that make many (tools/taiko_video):
//
//   OurTaikoEdit --export-video <chart.tja> --out <video.mp4> [options]
//   OurTaikoEdit --export-video --info
//
// It is the editor's own export (VideoExporter) of any scene the app or a mod has (VideoScenes),
// with the same frames: the show on the video's own clock, drawn here or by copies of the app.
// What it says goes to standard output as one JSON object a line ("event": "start", "progress",
// "done" or "error"), and what was made to a report file (--report), which the scripts check the
// video against. Ends with 0 when the video (or the dry run) was made, 1 when it was not, 2 when
// the command line was not understood.
//
// Options (each `--name value`; the flags take none):
//   --out file          the video (not for --dry-run)
//   --scene id          what is shown (default "play": the play of one course); --info lists them
//   --scene-args text   what the scene is asked, "key=value;key=value"
//   --course name       the course edited (a COURSE as written, or a block's number from 0)
//   --audio file        the song (default: the chart's WAVE, beside the chart)
//   --no-audio          a chart without a song is made without one (else it is an error)
//   --size WxH --fps N  default 1920x1080, 60
//   --encoding name     "hardware" (default), an x264 preset, or "none"
//   --workers N|auto    how many copies of the app draw the frames (default auto)
//   --audio-rate hz     default 48000
//   --hit-sounds        the hit sounds are heard (which course's is the scene's to say)
//   --song-volume x --hit-volume x   default 1 and the settings' own
//   --fade-out seconds  the song fades out under the video's end
//   --ffmpeg file --report file --language en|zh|ja
//   --dry-run           everything but the frames and the file: the judge run, the report written
//   --draw-only         the frames drawn and thrown away (how fast drawing alone is)
public static class VideoCli
{
    public const string Argument = "--export-video";
    // The interface language of a windowless run and of the copies it starts (which inherit it):
    // it decides the words drawn and which of the Chinese and Japanese fonts comes first.
    public const string LanguageVariable = "OURTAIKOEDIT_LANGUAGE";

    static readonly string[] Flags = { "--no-audio", "--hit-sounds", "--dry-run", "--draw-only", "--info" };
    // --stills t1,t2,…  the frames at these seconds of the video written as PNGs into --stills-dir
    // (named by their frame), and nothing else made.
    static readonly string[] Valued =
    {
        "--out", "--scene", "--scene-args", "--course", "--audio", "--size", "--fps", "--encoding", "--workers", "--audio-rate",
        "--song-volume", "--hit-volume", "--fade-out", "--ffmpeg", "--report", "--language", "--stills", "--stills-dir",
        "--background-file", "--movie-offset", "--lane-opacity",
    };

    // The language a windowless run draws in: the one asked for on the command line or by the
    // run that started this one, else the settings' own.
    public static string Language(string[] args)
    {
        int at = Array.IndexOf(args, "--language");
        string? asked = at >= 0 && at + 1 < args.Length ? args[at + 1] : Environment.GetEnvironmentVariable(LanguageVariable);
        string language = Loc.Languages.Contains(asked) ? asked! : AppSettings.Load(ProjectRegistry.DefaultDataFolder).UiLanguage;
        Environment.SetEnvironmentVariable(LanguageVariable, language);
        return language;
    }

    sealed class Asked
    {
        public string? Chart;
        public readonly Dictionary<string, string> Values = new();
        public readonly HashSet<string> Set = new();
        public string? this[string name] => Values.GetValueOrDefault(name);
        public bool Has(string flag) => Set.Contains(flag);
    }

    sealed class UsageException(string message) : Exception(message);

    static Asked Parse(string[] args)
    {
        var asked = new Asked();
        for (int i = 0; i < args.Length; i++)
        {
            string arg = args[i];
            if (Flags.Contains(arg)) asked.Set.Add(arg);
            else if (Valued.Contains(arg))
            {
                if (i + 1 >= args.Length) throw new UsageException($"{arg} needs a value.");
                asked.Values[arg] = args[++i];
            }
            else if (arg.StartsWith("--")) throw new UsageException($"Unknown option {arg}.");
            else if (asked.Chart == null) asked.Chart = arg;
            else throw new UsageException($"One chart at a time: '{asked.Chart}' and '{arg}'.");
        }
        return asked;
    }

    static readonly object Saying = new();
    static Stream? output;

    // One JSON object a line, in UTF-8 whatever the console's own encoding is.
    static void Say(JsonObject line)
    {
        lock (Saying)
        {
            output ??= Console.OpenStandardOutput();
            try
            {
                output.Write(Encoding.UTF8.GetBytes(line.ToJsonString() + "\n"));
                output.Flush();
            }
            catch (IOException) { }   // nobody listens
        }
    }

    static int Fail(string message, int code, string? report = null, JsonObject? about = null)
    {
        var line = new JsonObject { ["event"] = "error", ["message"] = message };
        Say(line);
        if (report != null)
        {
            var written = about ?? new JsonObject();
            written["ok"] = false;
            written["error"] = message;
            try { File.WriteAllText(report, written.ToJsonString(Indented)); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
        return code;
    }

    static readonly System.Text.Json.JsonSerializerOptions Indented = new() { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    // Avalonia is set up (headless) and the mods are loaded by Program before this.
    public static int Run(string[] args)
    {
        Asked asked;
        try { asked = Parse(args); }
        catch (UsageException e) { return Fail(e.Message, 2); }
        Loc.Instance.Language = Language(args);

        int code = 1;
        using var ended = new CancellationTokenSource();
        using var stop = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) => { e.Cancel = true; stop.Cancel(); };
        // The export awaits on the UI thread (where the frames are drawn): its loop is run here.
        Dispatcher.UIThread.Post(async () =>
        {
            try { code = asked.Has("--info") ? await InfoAsync(asked) : await ExportAsync(asked, stop.Token); }
            catch (UsageException e) { code = Fail(e.Message, 2, asked["--report"]); }
            catch (OperationCanceledException) { code = Fail("Stopped.", 1, asked["--report"]); }
            catch (Exception e) { code = Fail($"{e.GetType().Name}: {e.Message}", 1, asked["--report"]); }
            finally { ended.Cancel(); }
        });
        Dispatcher.UIThread.MainLoop(ended.Token);
        return code;
    }

    static AppSettings Settings() => AppSettings.Load(ProjectRegistry.DefaultDataFolder);

    static string? Ffmpeg(Asked asked, AppSettings settings)
    {
        if (asked["--ffmpeg"] is { } chosen) return VideoExporter.FindFfmpeg(chosen);
        var tools = new FfmpegTools(ProjectRegistry.DefaultDataFolder);
        return VideoExporter.FindFfmpeg(settings.Ffmpeg) ?? VideoExporter.FindFfmpeg(null, tools);
    }

    // What makes the videos, for a script's cache key and its choice of encoder: the versions of
    // the app's parts (each assembly's own identity changes with its code and the art built into
    // it), the mods, the scenes, ffmpeg and the hardware encoder that works here.
    static JsonObject Versions()
    {
        var parts = new JsonObject();
        foreach (var type in new[] { typeof(VideoCli), typeof(PlaySession), typeof(TaikoChart), typeof(TjaLanguage), typeof(PcmAudio), typeof(Loc) })
        {
            var assembly = type.Assembly;
            parts[assembly.GetName().Name ?? ""] = new JsonObject
            {
                ["version"] = assembly.GetName().Version?.ToString() ?? "",
                ["build"] = type.Module.ModuleVersionId.ToString("N"),
            };
        }
        var mods = new JsonArray();
        foreach (var mod in ModRegistry.All)
        {
            if (!mod.Loaded) continue;
            mods.Add(new JsonObject
            {
                ["id"] = mod.Id, ["version"] = mod.Version,
                ["build"] = mod.Mod!.GetType().Module.ModuleVersionId.ToString("N"),
            });
        }
        return new JsonObject { ["app"] = typeof(VideoCli).Assembly.GetName().Version?.ToString() ?? "", ["assemblies"] = parts, ["mods"] = mods };
    }

    static async Task<int> InfoAsync(Asked asked)
    {
        var settings = Settings();
        string? ffmpeg = Ffmpeg(asked, settings);
        var scenes = new JsonArray();
        foreach (var scene in VideoScenes.All) scenes.Add(new JsonObject { ["id"] = scene.Id, ["name"] = scene.DisplayName });
        var encodings = new JsonArray();
        foreach (string encoding in VideoEncodings.All) encodings.Add(encoding);
        var failed = new JsonArray();
        foreach (var mod in ModRegistry.All)
            if (mod.Error != null) failed.Add(new JsonObject { ["id"] = mod.Id, ["error"] = mod.Error });
        var info = new JsonObject
        {
            ["event"] = "info",
            ["versions"] = Versions(),
            ["scenes"] = scenes,
            ["encodings"] = encodings,
            ["ffmpeg"] = ffmpeg,
            ["hardwareEncoder"] = ffmpeg == null ? null : await VideoExporter.HardwareCodecAsync(ffmpeg),
            ["softwareEncoder"] = ffmpeg == null ? null : await VideoExporter.VideoCodecAsync(ffmpeg),
            ["workers"] = VideoWorkers.Auto(1920, 1080),
            ["language"] = Loc.Instance.Language,
            ["modsFailed"] = failed,
        };
        Say(info);
        return 0;
    }

    static double Number(Asked asked, string name, double otherwise, double least, double most)
    {
        if (asked[name] is not { } written) return otherwise;
        if (!double.TryParse(written, NumberStyles.Float, CultureInfo.InvariantCulture, out double value) || !(value >= least && value <= most))
            throw new UsageException($"{name} {written}: a number from {least.ToString(CultureInfo.InvariantCulture)} to {most.ToString(CultureInfo.InvariantCulture)}.");
        return value;
    }

    static async Task<int> ExportAsync(Asked asked, CancellationToken cancel)
    {
        string? report = asked["--report"];
        var whole = Stopwatch.StartNew();
        if (asked.Chart == null) throw new UsageException("Which chart? OurTaikoEdit --export-video <chart.tja> --out <video.mp4>");
        bool dry = asked.Has("--dry-run"), drawOnly = asked.Has("--draw-only");
        string? output = asked["--out"] is { } o ? Path.GetFullPath(o) : null;
        bool stills = asked["--stills"] != null;
        if (stills) dry = true;
        if (output == null && !dry && !drawOnly) throw new UsageException("Where does the video go? --out <video.mp4> (or --dry-run).");

        int width = 1920, height = 1080;
        if (asked["--size"] is { } size)
        {
            var sides = size.ToLowerInvariant().Split('x');
            if (sides.Length != 2 || !int.TryParse(sides[0], out width) || !int.TryParse(sides[1], out height)
                || width < AppSettings.MinVideoSide || height < AppSettings.MinVideoSide || width > AppSettings.MaxVideoSide || height > AppSettings.MaxVideoSide)
                throw new UsageException($"--size {size}: WIDTHxHEIGHT, each side from {AppSettings.MinVideoSide} to {AppSettings.MaxVideoSide}.");
        }
        int fps = (int)Number(asked, "--fps", 60, 1, AppSettings.MaxVideoFps);
        string encoding = asked["--encoding"] ?? VideoEncodings.Hardware;
        if (!VideoEncodings.All.Contains(encoding)) throw new UsageException($"--encoding {encoding}: one of {string.Join(", ", VideoEncodings.All)}.");
        int workers = 0;
        if (asked["--workers"] is { } w && w != "auto" && (!int.TryParse(w, out workers) || workers < 1)) throw new UsageException($"--workers {w}: a number from 1, or auto.");
        workers = VideoWorkers.Resolve(workers, width, height);
        var settings = Settings();

        // ---- The chart and its song.
        var about = new JsonObject { ["chart"] = Path.GetFullPath(asked.Chart), ["output"] = output };
        if (!File.Exists(asked.Chart)) return Fail($"There is no chart '{asked.Chart}'.", 1, report, about);
        string text = ChartFile.Read(asked.Chart).Text;
        var language = new TjaLanguage();
        var first = language.Analyze(text, 0);
        if (first.Blocks.Count == 0) return Fail("The chart has no course (no #START).", 1, report, about);
        int block = 0;
        if (asked["--course"] is { } course)
        {
            block = int.TryParse(course, out int index) ? index
                : first.Blocks.ToList().FindIndex(b => string.Equals(b.Course, course, StringComparison.OrdinalIgnoreCase)
                    && (b.Side == "single" || !first.Blocks.Any(x => x.Side == "single" && string.Equals(x.Course, course, StringComparison.OrdinalIgnoreCase))));
            if (block < 0 || block >= first.Blocks.Count)
                return Fail($"The chart has no course '{course}' (it has {string.Join(", ", first.Blocks.Select(b => b.Course))}).", 1, report, about);
        }
        var analysis = block == 0 ? first : language.Analyze(text, block);
        if (analysis.Chart is not { } chart)
        {
            var errors = analysis.Diagnostics.Where(d => d.Severity == Core.Languages.DiagnosticSeverity.Error).Take(5).Select(d => $"line {d.Source.Line}: {d.Message}");
            return Fail("The chart could not be read. " + string.Join(" ", errors), 1, report, about);
        }

        string? songPath = asked["--audio"] ?? (analysis.Audio is { } wave ? Path.Combine(Path.GetDirectoryName(Path.GetFullPath(asked.Chart)) ?? "", wave) : null);
        PcmAudio? song = null;
        if (songPath != null && File.Exists(songPath))
        {
            try { song = await Task.Run(() => PcmAudio.Decode(songPath), cancel); }
            catch (Exception e) when (e is not OperationCanceledException) { return Fail($"The song '{songPath}' could not be read: {e.Message}", 1, report, about); }
        }
        else if (!asked.Has("--no-audio"))
            return Fail(songPath == null ? "The chart names no song (WAVE:). --no-audio makes the video without one." : $"The song '{songPath}' is missing.", 1, report, about);

        var hits = HitSoundSets.Load(settings.HitSoundSet);
        var pops = PopSounds.Load();
        var source = new VideoExportSource(chart, analysis.Title, chart.Subtitle, 0, BranchRoute.Normal, song, hits.Don, hits.Ka,
            Number(asked, "--song-volume", 1, 0, 4), Number(asked, "--hit-volume", settings.HitVolume, 0, 4), pops.Balloon, pops.Kusudama)
        { ChartText = text, ChartBlock = analysis.Block };
        string? ffmpeg = dry || drawOnly ? "" : Ffmpeg(asked, settings);
        if (ffmpeg == null) return Fail(Loc.T("VideoNoFfmpeg"), 1, report, about);
        var options = new VideoExportOptions(output ?? "", width, height, fps, false, asked.Has("--hit-sounds"), ffmpeg, encoding, workers)
        {
            Scene = asked["--scene"] ?? VideoScenes.Play, SceneArgs = asked["--scene-args"] ?? "",
            AudioRate = (int)Number(asked, "--audio-rate", 48000, 0, 384000), FadeOut = Number(asked, "--fade-out", 0, 0, 60),
        };
        var scene = VideoScenes.Find(options.Scene);
        if (asked["--background-file"] is { } background)
        {
            if (options.Scene != "all-courses") throw new UsageException("--background-file requires --scene all-courses.");
            if (!File.Exists(background)) return Fail($"Background video missing: {background}", 1, report, about);
            string decoder = Ffmpeg(asked, settings) ?? throw new UsageException("Background video requires FFmpeg.");
            var spec = new CourseBackground(Path.GetFullPath(background), decoder,
                Number(asked, "--movie-offset", 0, -86400, 86400), Number(asked, "--lane-opacity", 0.8, 0, 1));
            // Interleaved workers would each decode all the intervening movie frames.
            options = options with { Background = spec, Workers = asked["--workers"] is null or "auto" ? 1 : workers };
            about["background"] = new JsonObject { ["file"] = spec.File, ["offset"] = spec.Offset, ["laneOpacity"] = spec.LaneOpacity };
        }
        // Media and stage assets belong to standard Play only. CourseVideo never asks the store.
        if (options.Scene == VideoScenes.Play && !dry)
        {
            var mediaProblems = new List<string>();
            var media = OurTaikoEdit.App.Media.PlayMediaSpec.Read(text, Path.GetDirectoryName(Path.GetFullPath(asked.Chart))!,
                settings.PlayLyrics, settings.PlayMovie, settings.MovieLaneOpacity / 100.0, Ffmpeg(asked, settings), mediaProblems);
            source = source with { Media = media };
            if (media.Movie == null && settings.PlayStage && settings.DataFolder is { } data)
                source = source with { Stage = await OurTaikoEdit.App.Stage.StageStore.In(data).PrepareAsync(SongInfo.Read(text).ScenePreset, cancel: cancel) };
        }
        if (scene == null) return Fail($"There is no video scene '{options.Scene}' (there are: {string.Join(", ", VideoScenes.All.Select(s => s.Id))}).", 1, report, about);
        if (scene.Unavailable(source, options) is { } why) return Fail(why, 1, report, about);
        double loadSeconds = whole.Elapsed.TotalSeconds;

        about["title"] = analysis.Title;
        about["subtitle"] = chart.Subtitle;
        about["scene"] = options.Scene;
        about["sceneArgs"] = options.SceneArgs;
        about["language"] = Loc.Instance.Language;
        about["hitSounds"] = options.HitSounds;
        about["audio"] = song == null ? null : new JsonObject
        {
            ["path"] = Path.GetFullPath(songPath!), ["sampleRate"] = song.SampleRate, ["channels"] = song.Channels, ["seconds"] = song.Duration,
        };
        about["versions"] = Versions();

        Say(new JsonObject { ["event"] = "start", ["chart"] = about["chart"]!.DeepClone(), ["scene"] = options.Scene, ["width"] = width, ["height"] = height, ["fps"] = fps });

        var made = new VideoExportReport();
        if (stills)
        {
            string folder = Path.GetFullPath(asked["--stills-dir"] ?? ".");
            Directory.CreateDirectory(folder);
            var at = asked["--stills"]!.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(t => double.TryParse(t, NumberStyles.Float, CultureInfo.InvariantCulture, out double v) && v >= 0 ? (int)Math.Round(v * fps)
                    : throw new UsageException($"--stills {t}: seconds of the video.")).Distinct().Order().ToList();
            var written = new JsonArray();
            using (var frames = new VideoFrames(source, options, width & ~1, height & ~1))
                foreach (int frame in at)
                {
                    frames.SkipTo(frame);
                    string file = Path.Combine(folder, $"frame-{frame:000000}.png");
                    using (var png = File.Create(file)) frames.SaveNext(png);
                    written.Add(file);
                }
            about["stills"] = written;
        }
        if (dry)
        {
            var (show, frames) = await Task.Run(() => VideoExporter.RehearseShow(source, options, cancel), cancel);
            (made.Width, made.Height, made.Fps, made.Frames, made.Begin, made.Show) = (width & ~1, height & ~1, fps, frames, show.Begin, show.Describe());
            made.RehearseSeconds = whole.Elapsed.TotalSeconds - loadSeconds;
        }
        else
        {
            if (drawOnly) VideoExporter.CreateSink = () => new NoSink();
            else Directory.CreateDirectory(Path.GetDirectoryName(output!)!);
            var said = Stopwatch.StartNew();
            var progress = new Each(p =>
            {
                if (said.ElapsedMilliseconds < 500 && p.Frame < p.Frames) return;
                said.Restart();
                Say(new JsonObject { ["event"] = "progress", ["frame"] = p.Frame, ["frames"] = p.Frames });
            });
            try { await VideoExporter.ExportAsync(source, options, progress, cancel, made); }
            catch (Exception e) when (e is VideoExportException or IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception or InvalidOperationException)
            {
                return Fail(e.Message, 1, report, Written(about, made, options, whole.Elapsed.TotalSeconds, loadSeconds, dry, drawOnly));
            }
            if (made.FramesWritten != made.Frames)
            {
                if (!drawOnly) try { File.Delete(output!); } catch (IOException) { }
                return Fail($"The encoder took {made.FramesWritten} of the video's {made.Frames} frames.", 1, report,
                    Written(about, made, options, whole.Elapsed.TotalSeconds, loadSeconds, dry, drawOnly));
            }
        }

        var done = Written(about, made, options, whole.Elapsed.TotalSeconds, loadSeconds, dry, drawOnly);
        done["ok"] = true;
        if (report != null) File.WriteAllText(report, done.ToJsonString(Indented));
        Say(new JsonObject
        {
            ["event"] = "done", ["output"] = output, ["frames"] = made.Frames, ["seconds"] = (double)made.Frames / fps,
            ["took"] = whole.Elapsed.TotalSeconds, ["encoder"] = made.Encoder, ["report"] = report,
        });
        return 0;
    }

    static JsonObject Written(JsonObject about, VideoExportReport made, VideoExportOptions options, double total, double load, bool dry, bool drawOnly)
    {
        var report = (JsonObject)about.DeepClone();
        double seconds = made.Fps > 0 ? (double)made.Frames / made.Fps : 0;
        report["mode"] = dry ? "dry-run" : drawOnly ? "draw-only" : "video";
        report["width"] = made.Width;
        report["height"] = made.Height;
        report["fps"] = made.Fps;
        report["frames"] = made.Frames;
        report["framesWritten"] = made.FramesWritten;
        report["seconds"] = seconds;
        report["begin"] = made.Begin;
        report["encoding"] = options.Encoding;
        report["encoder"] = made.Encoder;
        report["audioRate"] = options.AudioRate;
        report["workers"] = made.Workers;
        report["timings"] = new JsonObject
        {
            ["load"] = load, ["rehearse"] = made.RehearseSeconds, ["mix"] = made.MixSeconds, ["encode"] = made.EncodeSeconds, ["total"] = total,
        };
        report["realtime"] = total > 0 ? seconds / total : 0;
        using var self = Process.GetCurrentProcess();
        report["process"] = new JsonObject
        {
            ["cpuSeconds"] = self.TotalProcessorTime.TotalSeconds, ["peakBytes"] = self.PeakWorkingSet64,
            ["workersCpuSeconds"] = made.Workers > 1 ? ProcessFrames.LastCpuSeconds : 0, ["workersPeakBytes"] = made.Workers > 1 ? ProcessFrames.LastPeakBytes : 0,
            ["encoderCpuSeconds"] = made.EncoderCpuSeconds, ["encoderPeakBytes"] = made.EncoderPeakBytes,
            ["processors"] = Environment.ProcessorCount,
        };
        report["show"] = made.Show?.DeepClone();
        return report;
    }

    // Progress said as it is reported, on the thread that reports it.
    sealed class Each(Action<(int Frame, int Frames)> say) : IProgress<(int Frame, int Frames)>
    {
        public void Report((int Frame, int Frames) value) => say(value);
    }

    // The frames taken and thrown away: how fast they are drawn without an encoder.
    sealed class NoSink : VideoSink
    {
        public override string Encoder => "none (frames thrown away)";
        public override Task StartAsync(VideoExportOptions options, int width, int height, bool rgba, string audio, CancellationToken cancel) => Task.CompletedTask;
        public override Task<bool> WriteAsync(byte[] pixels, int frame, CancellationToken cancel) => Task.FromResult(true);
        public override Task FinishAsync(CancellationToken cancel) => Task.CompletedTask;
        public override Task AbortAsync() => Task.CompletedTask;
    }
}
