using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using Avalonia;
using Avalonia.Media;
using Avalonia.Media.Imaging;
using Avalonia.Platform;
using Avalonia.Threading;
using OurTaiko;
using OurTaikoEdit.App.Controls;
using OurTaikoEdit.App.Media;
using OurTaikoEdit.App.ViewModels;
using OurTaikoEdit.Audio;
using OurTaikoEdit.Core.Settings;

namespace OurTaikoEdit.App.Export;

// What the export dialog asks for: where the video goes, its size and frames a second, whether
// it starts at the playhead (as "play from here" does) or the beginning, whether the hit sounds
// are heard, the ffmpeg that writes it, how it is encoded: an x264 preset (VideoEncodings), or
// "none" for the frames as they are (an uncompressed MOV), and how many draw the frames at once
// (VideoWorkers; 1: drawn here).
public sealed record CourseBackground(string File, string Ffmpeg, double Offset, double LaneOpacity);

public sealed record VideoExportOptions(string Output, int Width, int Height, int Fps, bool FromPlayhead, bool HitSounds, string Ffmpeg,
    string Encoding = VideoEncodings.Default, int Workers = 1)
{
    // What the video shows (VideoScenes): the app's own play scene, or one a mod added.
    public string Scene { get; init; } = VideoScenes.Play;
    // What that scene is asked, as it reads it ("key=value;key=value"); the play scene takes none.
    public string SceneArgs { get; init; } = "";
    public CourseBackground? Background { get; init; }
    // Rehearsals judge and mix sounds without opening movie decoders or stage assets.
    internal bool DrawMedia { get; init; } = true;
    // The sound's rate in the file, in Hz (0: the song's own).
    public int AudioRate { get; init; }
    // Seconds over which the song fades out at the video's end (0: it stops as the video does).
    public double FadeOut { get; init; }
}

// x264's presets, fastest first, "hardware" (the graphics card's H.264 encoder where ffmpeg can
// use one, else x264's default preset) and "none" (AppSettings.VideoEncodings). Slower presets
// make a smaller file of the same quality.
public static class VideoEncodings
{
    public const string Default = AppSettings.DefaultVideoEncoding, None = AppSettings.NoVideoEncoding, Hardware = AppSettings.HardwareVideoEncoding;
    public static IReadOnlyList<string> All => AppSettings.VideoEncodings;
    public static string Normalize(string? encoding) => All.Contains(encoding) ? encoding! : Default;
    // The file's extension for an encoding: an MP4, or a MOV for frames not encoded.
    public static string Extension(string encoding) => encoding == None ? ".mov" : ".mp4";
}

// What is exported: the chart as the editor has it, and its sounds.
public sealed record VideoExportSource(TaikoChart Chart, string Title, string Subtitle, double Playhead, BranchRoute Route,
    PcmAudio? Song, PcmAudio Don, PcmAudio Ka, double SongVolume, double HitVolume, PcmAudio? BalloonPop = null, PcmAudio? KusudamaPop = null)
{
    // The chart as written, and its block (course), for a drawer that reads it anew (a Web Worker)
    // and for a scene that shows more of the file than this block; null when not known.
    public string? ChartText { get; init; }
    public int ChartBlock { get; init; }
    // The song's length where the song itself is not handed over (a copy of the app drawing
    // frames has no sounds); else the song's own.
    public double SongSeconds { get; init; }
    public double SongLength => Song?.Duration ?? SongSeconds;
    // The chart's lyrics and background movie, as found (null: none).
    public PlayMediaSpec? Media { get; init; }
    // The play backdrop chosen for the video, its files here (null: the stage's own picture).
    public OurTaikoEdit.App.Stage.StageSpec? Stage { get; init; }
}

// A preview video of the chart: the play scene (PlayStage) with auto play, as the play scene
// shows it, drawn frame by frame on the video's own clock rather than the screen's, with the
// song and the hit sounds mixed under it; ffmpeg encodes the two (H.264 and AAC in an MP4).
//
// The play is run twice on the same frame times: once without drawing, for the hit sounds
// (auto play hands them to its player, here one that writes them down), then again drawing each
// frame into the encoder. Both runs see the same clock, so they are the same play.
public static class VideoExporter
{
    // The show of the scene asked for, from its first frame.
    public static IVideoShow Open(VideoExportSource source, VideoExportOptions options)
    {
        var scene = VideoScenes.Find(options.Scene);
        if (scene == null && VideoScenes.Missing is { } load)
        {
            VideoScenes.Missing = null;
            load();
            scene = VideoScenes.Find(options.Scene);
        }
        if (scene == null) throw new VideoExportException($"There is no video scene '{options.Scene}'.");
        return scene.Open(source, options);
    }

    // The show run through without drawing: every frame time of the video, to its last.
    public static (IVideoShow Show, int Frames) RehearseShow(VideoExportSource source, VideoExportOptions options, CancellationToken cancel = default)
    {
        var show = Open(source, options with { DrawMedia = false });
        int frame = 0;
        while (true)
        {
            cancel.ThrowIfCancellationRequested();
            show.Advance((double)frame / options.Fps);
            frame++;
            if (show.Finished) break;
        }
        return (show, frame);
    }

    // The hit sounds of the play, each at the song time it is heard at, and the frames it took.
    public static (List<RecordedHit> Hits, int Frames, double Begin) Rehearse(VideoExportSource source, VideoExportOptions options, CancellationToken cancel = default)
    {
        var (show, frames) = RehearseShow(source, options, cancel);
        return (show.Hits.ToList(), frames, show.Begin);
    }

    // The video's sound: the song from where the video starts, and the hit sounds over it, at the
    // song's rate (48 kHz without a song), in stereo, as long as the video.
    public static PcmAudio Mix(VideoExportSource source, IReadOnlyList<RecordedHit> hits, double begin, double seconds, double fadeOut = 0)
    {
        int rate = source.Song?.SampleRate ?? 48000;
        long frames = (long)Math.Ceiling(seconds * rate);
        var mix = new float[frames * 2];
        if (source.Song is { } song)
        {
            int ch = Math.Max(1, song.Channels);
            long offset = (long)Math.Round(begin * rate);
            float gain = (float)source.SongVolume;
            for (long i = 0; i < frames; i++)
            {
                long at = i + offset;
                if (at < 0) continue;
                if (at >= song.Frames) break;
                float left = song.Samples[at * ch], right = ch > 1 ? song.Samples[at * ch + 1] : left;
                // The song fades out under the video's end (the hit sounds do not).
                float fade = fadeOut > 0 ? (float)Math.Clamp((frames - i) / (fadeOut * rate), 0, 1) : 1;
                mix[i * 2] = left * gain * fade;
                mix[i * 2 + 1] = right * gain * fade;
            }
        }
        var don = Resample(source.Don, rate);
        var ka = Resample(source.Ka, rate);
        float[] none = [];
        var balloon = source.BalloonPop is { } balloonPop ? Resample(balloonPop, rate) : none;
        var kusudama = source.KusudamaPop is { } kusudamaPop ? Resample(kusudamaPop, rate) : none;
        foreach (var hit in hits)
        {
            var sound = hit.Pop switch { PopKind.Balloon => balloon, PopKind.Kusudama => kusudama, _ => hit.Ka ? ka : don };
            // As the player has them: a small note's sound is a little quieter than a big one's.
            float gain = (float)((hit.Big ? 1.0 : 0.7) * source.HitVolume);
            long start = (long)Math.Round((hit.At - begin) * rate);
            for (int k = 0; k < sound.Length; k++)
            {
                long i = start + k;
                if (i < 0) continue;
                if (i >= frames) break;
                mix[i * 2] += sound[k] * gain;
                mix[i * 2 + 1] += sound[k] * gain;
            }
        }
        for (int i = 0; i < mix.Length; i++) mix[i] = Math.Clamp(mix[i], -1f, 1f);
        return new PcmAudio { SampleRate = rate, Channels = 2, Samples = mix };
    }

    // A sound as one channel at another rate (linear between samples).
    static float[] Resample(PcmAudio audio, int rate)
    {
        int ch = Math.Max(1, audio.Channels);
        long frames = audio.Frames;
        if (frames == 0) return Array.Empty<float>();
        long length = (long)Math.Ceiling(frames * (double)rate / audio.SampleRate);
        var result = new float[length];
        for (long i = 0; i < length; i++)
        {
            double at = i * (double)audio.SampleRate / rate;
            long a = (long)at;
            double f = at - a;
            float Sample(long n) { if (n >= frames) return 0; float s = 0; for (int c = 0; c < ch; c++) s += audio.Samples[n * ch + c]; return s / ch; }
            result[i] = (float)(Sample(a) * (1 - f) + Sample(a + 1) * f);
        }
        return result;
    }

    // ffmpeg: the one chosen, else the one the app downloaded (with `tools`), else one installed on
    // the system; null when there is none (see FfmpegTools.Find).
    public static string? FindFfmpeg(string? chosen, OurTaikoEdit.Core.Ffmpeg.FfmpegTools? tools = null)
    {
        if (!string.IsNullOrWhiteSpace(chosen)) return File.Exists(chosen.Trim()) ? chosen.Trim() : null;
        return (tools?.Find(null) ?? OurTaikoEdit.Core.Ffmpeg.FfmpegTools.FindOnSystem())?.Ffmpeg;
    }

    // The whole export: the play rehearsed for its sounds, the sound mixed, then every frame drawn
    // and handed to ffmpeg. Progress goes from 0 to 1 with the frames. A cancelled or failed
    // export leaves no video behind.
    public static Task ExportAsync(VideoExportSource source, VideoExportOptions options, IProgress<(int Frame, int Frames)>? progress, CancellationToken cancel)
        => ExportAsync(source, options, progress, cancel, null);

    // The same, saying in `report` what was made and how long each part took.
    public static async Task ExportAsync(VideoExportSource source, VideoExportOptions options, IProgress<(int Frame, int Frames)>? progress, CancellationToken cancel,
        VideoExportReport? report)
    {
        int width = options.Width & ~1, height = options.Height & ~1;
        if (width <= 0 || height <= 0 || options.Fps <= 0) throw new VideoExportException("Bad size or frame rate.");

        // Not slowed by macOS while the person looks at another window (BusyActivity).
        using var busy = BusyActivity.Begin("Exporting a video");
        var watch = Stopwatch.StartNew();
        var (show, frames) = await Task.Run(() => RehearseShow(source, options, cancel), cancel);
        double begin = show.Begin;
        if (report != null)
        {
            (report.Width, report.Height, report.Fps, report.Frames, report.Begin) = (width, height, options.Fps, frames, begin);
            report.Show = show.Describe();
            report.RehearseSeconds = watch.Elapsed.TotalSeconds;
        }
        watch.Restart();
        string audio = Path.Combine(Path.GetTempPath(), $"ourtaikoedit-video-{Guid.NewGuid():N}.wav");
        try
        {
            await Task.Run(() => File.WriteAllBytes(audio, Mix(source, show.Hits, begin, (double)frames / options.Fps, options.FadeOut).ToWav()), cancel);
            if (report != null) report.MixSeconds = watch.Elapsed.TotalSeconds;
            watch.Restart();
            await EncodeAsync(source, options, width, height, frames, audio, progress, cancel, report);
            if (report != null) report.EncodeSeconds = watch.Elapsed.TotalSeconds;
        }
        finally
        {
            try { File.Delete(audio); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
    }

    // Where the frames go: ffmpeg on the desktop; a browser's own encoder there (set by its host).
    public static Func<VideoSink> CreateSink { get; set; } = () => new FfmpegSink();

    // Frames drawn elsewhere (a browser's Web Workers) and handed to the sink there: true when they
    // were (all of them, in order), false to draw them here. Set by the host.
    public static Func<FrameJob, Task<bool>>? DrawElsewhere { get; set; }


    static async Task EncodeAsync(VideoExportSource source, VideoExportOptions options, int width, int height, int frames, string audio,
        IProgress<(int Frame, int Frames)>? progress, CancellationToken cancel, VideoExportReport? report)
    {
        using var drawn = new VideoFrames(source, options, width, height);
        bool rgba = drawn.Rgba;
        var sink = CreateSink();
        // Every frame the sink took, in order: the video has them all or the export fails.
        int taken = 0;
        var counted = new Counted(done => { taken = done; progress?.Report((done, frames)); });
        await sink.StartAsync(options, width, height, rgba, audio, cancel);
        if (report != null) report.Encoder = sink.Encoder;
        if (DrawElsewhere is { } elsewhere)
        {
            bool drawnThere;
            try { drawnThere = await elsewhere(new FrameJob(source, options, width, height, frames, rgba, sink, counted, cancel)); }
            catch { await sink.AbortAsync(); try { File.Delete(options.Output); } catch (IOException) { } catch (UnauthorizedAccessException) { } throw; }
            if (drawnThere)
            {
                await sink.FinishAsync(cancel);
                if (report != null) (report.Workers, report.FramesWritten, report.EncoderCpuSeconds, report.EncoderPeakBytes) = (options.Workers, taken, sink.CpuSeconds, sink.PeakBytes);
                return;
            }
        }
        if (report != null) report.Workers = 1;
        int stride = width * 4;
        // Two frames' pixels: one is drawn while the sink takes the other (ffmpeg reads it through
        // its pipe only so fast, and drawing waiting for that was a quarter of the time).
        var pixels = new[] { new byte[stride * height], new byte[stride * height] };
        var pinned = pixels.Select(b => GCHandle.Alloc(b, GCHandleType.Pinned)).ToArray();
        var sinceAnswered = Stopwatch.StartNew();
        bool done = false;
        try
        {
            for (int frame = 0; frame < frames; frame++)
            {
                cancel.ThrowIfCancellationRequested();
                int b = frame % 2;
                drawn.Draw(pinned[b].AddrOfPinnedObject(), pixels[b].Length);
                // False: the encoder stopped (what it says is told by FinishAsync).
                if (!await sink.WriteAsync(pixels[b], frame, cancel)) break;
                counted.Report((frame + 1, frames));
                // The window is answered between frames (the frames are drawn on its thread),
                // about once a screen frame.
                if (sinceAnswered.ElapsedMilliseconds >= 15)
                {
                    await Dispatcher.UIThread.InvokeAsync(() => { }, DispatcherPriority.Background);
                    sinceAnswered.Restart();
                }
            }
            await sink.FinishAsync(cancel);
            done = true;
            if (report != null) (report.FramesWritten, report.EncoderCpuSeconds, report.EncoderPeakBytes) = (taken, sink.CpuSeconds, sink.PeakBytes);
        }
        finally
        {
            if (!done)
            {
                await sink.AbortAsync();
                try { File.Delete(options.Output); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            }
            foreach (var handle in pinned) handle.Free();
        }
    }

    // Frames as the sink takes them, counted here as they are reported (not posted to a thread).
    sealed class Counted(Action<int> done) : IProgress<(int Frame, int Frames)>
    {
        public void Report((int Frame, int Frames) value) => done(value.Frame);
    }

    // H.264 (libx264) where the ffmpeg has it, else MPEG-4 part 2, which every build has.
    internal static async Task<string> VideoCodecAsync(string ffmpeg)
    {
        string? list = await EncodersAsync(ffmpeg);
        return list == null || list.Contains(" libx264 ") ? "libx264" : "mpeg4";
    }

    // What `ffmpeg -encoders` lists, or null when ffmpeg could not be asked.
    static async Task<string?> EncodersAsync(string ffmpeg)
    {
        try
        {
            var info = new ProcessStartInfo(ffmpeg) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
            info.ArgumentList.Add("-hide_banner");
            info.ArgumentList.Add("-encoders");
            using var process = Process.Start(info);
            if (process == null) return null;
            var error = process.StandardError.ReadToEndAsync();
            string list = await process.StandardOutput.ReadToEndAsync();
            await error;
            await process.WaitForExitAsync();
            return list;
        }
        catch (System.ComponentModel.Win32Exception) { return null; }
    }

    // The graphics cards' H.264 encoders ffmpeg may have, in the order they are tried, each with
    // how it is asked for a quality near x264's CRF 18 at a constant quality (no bitrate target).
    static readonly (string Codec, string[] Arguments)[] HardwareCodecs =
    {
        ("h264_nvenc", new[] { "-preset", "p4", "-tune", "hq", "-rc", "vbr", "-cq", "18", "-b:v", "0" }),
        ("h264_videotoolbox", new[] { "-q:v", "65" }),
        ("h264_amf", new[] { "-quality", "quality", "-rc", "cqp", "-qp_i", "18", "-qp_p", "20", "-qp_b", "22" }),
        ("h264_qsv", new[] { "-global_quality", "20" }),
    };

    internal static string[] HardwareArguments(string codec)
        => Array.Find(HardwareCodecs, c => c.Codec == codec).Arguments ?? Array.Empty<string>();

    static readonly Dictionary<string, string?> hardwareOf = new();

    // The first hardware H.264 encoder this ffmpeg has that works on this computer (a few frames
    // are encoded with it: being listed says only that ffmpeg was built with it), or null. Found
    // once for an ffmpeg.
    public static async Task<string?> HardwareCodecAsync(string ffmpeg)
    {
        lock (hardwareOf) if (hardwareOf.TryGetValue(ffmpeg, out string? known)) return known;
        string? found = null;
        string list = await EncodersAsync(ffmpeg) ?? "";
        foreach (var (codec, arguments) in HardwareCodecs)
        {
            if (!list.Contains($" {codec} ")) continue;
            if (await EncodesAsync(ffmpeg, codec, arguments)) { found = codec; break; }
        }
        lock (hardwareOf) hardwareOf[ffmpeg] = found;
        return found;
    }

    static async Task<bool> EncodesAsync(string ffmpeg, string codec, string[] arguments)
    {
        try
        {
            var info = new ProcessStartInfo(ffmpeg) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
            foreach (string arg in new[] { "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=gray:size=640x360:rate=30", "-frames:v", "5",
                         "-c:v", codec }.Concat(arguments).Concat(new[] { "-pix_fmt", "yuv420p", "-f", "null", "-" }))
                info.ArgumentList.Add(arg);
            using var process = Process.Start(info);
            if (process == null) return false;
            var error = process.StandardError.ReadToEndAsync();
            await process.StandardOutput.ReadToEndAsync();
            await error;
            using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(20));
            try { await process.WaitForExitAsync(limit.Token); }
            catch (OperationCanceledException) { try { process.Kill(); } catch (InvalidOperationException) { } return false; }
            return process.ExitCode == 0;
        }
        catch (System.ComponentModel.Win32Exception) { return false; }
    }
}

public sealed class VideoExportException(string message) : Exception(message);

// The frames of a video for a drawer elsewhere (VideoExporter.DrawElsewhere): what to draw, the
// sink, started, that they go to, and whether it takes them as RGBA (else BGRA).
public sealed record FrameJob(VideoExportSource Source, VideoExportOptions Options, int Width, int Height, int Frames, bool Rgba, VideoSink Sink,
    IProgress<(int Frame, int Frames)>? Progress, CancellationToken Cancel);

// The video's frames, drawn one after another from any frame on: the play is run up to that frame
// without drawing (its state is the play's alone, and running it costs next to nothing), so pieces
// of the video can be drawn apart (each in a Web Worker of its own, in a browser) and be the same
// frames as drawn in one go. On the UI thread (Avalonia draws there).
public sealed class VideoFrames : IDisposable
{
    readonly IVideoShow show;
    readonly Avalonia.Controls.Control stage;
    readonly RenderTargetBitmap target;
    readonly int fps, width, height;

    public VideoFrames(VideoExportSource source, VideoExportOptions options, int width, int height)
    {
        show = VideoExporter.Open(source, options);
        (fps, this.width, this.height) = (options.Fps, width, height);
        stage = show.Stage;
        var size = new Size(width, height);
        stage.Measure(size);
        stage.Arrange(new Rect(size));
        target = new RenderTargetBitmap(new PixelSize(width, height));
    }

    // Whether the pixels are RGBA (else BGRA).
    public bool Rgba => target.Format == PixelFormats.Rgba8888;
    // The frame Draw draws next.
    public int Next { get; private set; }

    void Advance()
    {
        show.Advance((double)Next / fps);
        Next++;
    }

    // The play run on to `frame` (not back), nothing drawn.
    public void SkipTo(int frame)
    {
        while (Next < frame) Advance();
    }

    // The next frame drawn into `pixels` (width × height × 4 bytes).
    public void Draw(IntPtr pixels, int length)
    {
        Advance();
        target.Render(stage);
        target.CopyPixels(new PixelRect(0, 0, width, height), pixels, length, width * 4);
    }

    // ---- The next frame as YUV 4:2:0, drawn a band of rows at a time ----
    // A frame is 8 MB of pixels: drawn whole, it is out of the cache by the time it is copied and
    // made YUV, and several copies drawing at once (ProcessFrames) wait on the memory more than they
    // draw (each draws 4× slower with four of them). A band of about BandBytes stays in the cache
    // from drawing to YUV. Each band is drawn where it is in the frame, the rest cut off: moved up
    // instead, the edges of shapes may round to other pixels. And with Margin rows more above and
    // below, which are not kept: Skia draws a scaled picture that the cut goes through from only
    // the part inside, so the pixels right by the cut may differ. The frame is the same bytes as
    // drawn whole (CourseVideoTests).
    public const int BandBytes = 1_400_000, Margin = 4;
    // The rows of a band (even), 0: as many as BandBytes holds. Tests choose others.
    public static int BandRows { get; set; }
    int bandRows;
    byte[]? bandPixels;
    GCHandle bandPinned;

    // How RenderTargetBitmap.Render draws a control into a drawing context (Avalonia's own, not
    // public), here into one cut to a band: null if this Avalonia has no such thing, and then a
    // frame is drawn whole.
    static readonly Action<DrawingContext, Visual>? RenderInto = FindRenderInto();

    [System.Diagnostics.CodeAnalysis.UnconditionalSuppressMessage("Trimming", "IL2026", Justification = "The app is not trimmed; without it frames are drawn whole.")]
    [System.Diagnostics.CodeAnalysis.UnconditionalSuppressMessage("Trimming", "IL2075", Justification = "The app is not trimmed; without it frames are drawn whole.")]
    static Action<DrawingContext, Visual>? FindRenderInto()
    {
        try
        {
            var method = typeof(RenderTargetBitmap).Assembly.GetType("Avalonia.Rendering.ImmediateRenderer")?
                .GetMethod("Render", BindingFlags.Public | BindingFlags.Static, [typeof(DrawingContext), typeof(Visual)]);
            return method?.CreateDelegate<Action<DrawingContext, Visual>>();
        }
        catch (Exception e) when (e is ArgumentException or AmbiguousMatchException or MissingMethodException) { return null; }
    }

    public void DrawYuv(byte[] yuv)
    {
        if (bandPixels == null)
        {
            int rows = BandRows > 0 ? BandRows : BandBytes / (width * 4);
            bandRows = RenderInto == null ? height : Math.Min(height, Math.Max(2, rows & ~1));
            bandPixels = new byte[width * bandRows * 4];
            bandPinned = GCHandle.Alloc(bandPixels, GCHandleType.Pinned);
        }
        Advance();
        for (int top = 0; top < height; top += bandRows)
        {
            int these = Math.Min(bandRows, height - top);
            if (bandRows == height) target.Render(stage);
            else
            {
                var cut = new Rect(0, top - Margin, width, these + 2 * Margin);
                using var ctx = target.CreateDrawingContext(false);
                using (ctx.PushClip(cut))
                {
                    // What the band had (the frame before) gone: black, the same colour as the clear
                    // a whole frame starts from once its alpha, which YUV does not keep, is left out.
                    ctx.FillRectangle(Brushes.Black, cut);
                    RenderInto!(ctx, stage);
                }
            }
            target.CopyPixels(new PixelRect(0, top, width, these), bandPinned.AddrOfPinnedObject(), width * these * 4, width * 4);
            Yuv420.ConvertRows(bandPixels, yuv, width, height, top, these, Rgba);
        }
    }

    // The next frame drawn and written as a PNG (a still of the video).
    public void SaveNext(Stream png)
    {
        Advance();
        target.Render(stage);
        target.Save(png);
    }

    public void Dispose()
    {
        if (bandPinned.IsAllocated) bandPinned.Free();
        target.Dispose();
        (show as IDisposable)?.Dispose();
    }
}

// What an export made and how long its parts took, for a report beside the video (the command
// line's, VideoCli): filled in as the export goes.
public sealed class VideoExportReport
{
    public int Width, Height, Fps;
    // The frames the video should have, and those the encoder took (the same, or the export failed).
    public int Frames, FramesWritten;
    // The song time of the first frame.
    public double Begin;
    // The encoder ffmpeg was asked for ("h264_nvenc", "libx264"…).
    public string Encoder = "";
    // How many drew the frames (1: this process).
    public int Workers;
    // The encoder's process once it ended: the processor time it took and the most memory it held
    // (0 where there is no such process).
    public double EncoderCpuSeconds;
    public long EncoderPeakBytes;
    // The show run without drawing (the judge), the sound mixed, the frames drawn and encoded.
    public double RehearseSeconds, MixSeconds, EncodeSeconds;
    // What the scene says it showed (IVideoShow.Describe).
    public System.Text.Json.Nodes.JsonObject? Show;
}

// A hit sound of the play, at the song time it is heard at; a pop is a balloon popping or a
// kusudama breaking (at the volume of a big note).
public readonly record struct RecordedHit(double At, bool Ka, bool Big, PopKind Pop = PopKind.None);

public enum PopKind { None, Balloon, Kusudama }

// The play's player for a video: no device; the song "plays" on the video's clock, and the hit
// sounds asked for are written down at the song time they would be heard at.
public sealed class RecordingPlayer(Func<double> clock, double duration) : IAudioPlayer
{
    public List<RecordedHit> Hits { get; } = new();
    public double Duration => duration;
    public bool IsPlaying { get; private set; }
    public double Position => clock();
    public float Volume { get; set; } = 1;
    public float HitVolume { get; set; } = 1;
    public double OutputLatency => 0;
    public void Play() => IsPlaying = true;
    public void Pause() => IsPlaying = false;
    public void Seek(double seconds) { }
    public void PlayHit(bool ka, bool big) => Hits.Add(new RecordedHit(clock(), ka, big));
    public void PlayHitAt(double songTime, bool ka, bool big) => Hits.Add(new RecordedHit(songTime, ka, big));
    public void PlayPop(bool kusudama) => Hits.Add(new RecordedHit(clock(), false, true, kusudama ? PopKind.Kusudama : PopKind.Balloon));
    public void PlayPopAt(double songTime, bool kusudama) => Hits.Add(new RecordedHit(songTime, false, true, kusudama ? PopKind.Kusudama : PopKind.Balloon));
    public void CancelHits() { }
    public void SetHitSounds(PcmAudio don, PcmAudio ka) { }
    public void Dispose() { }
}
