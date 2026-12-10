using System.Diagnostics;

namespace OurTaikoEdit.App.Export;

// Where a preview video's frames go to be encoded with its sound into the file asked for.
public abstract class VideoSink
{
    // Before the first frame: the video's size, whether the frames' bytes are RGBA (else BGRA),
    // and the sound (a WAV) to go with them.
    public abstract Task StartAsync(VideoExportOptions options, int width, int height, bool rgba, string audio, CancellationToken cancel);
    // A frame's pixels; the buffer is the caller's again once the next call has returned (two
    // buffers take turns). False when the encoder has stopped: FinishAsync says why.
    public abstract Task<bool> WriteAsync(byte[] pixels, int frame, CancellationToken cancel);
    // After the last frame: the file is written, or this throws VideoExportException.
    public abstract Task FinishAsync(CancellationToken cancel);
    // The export failed or was stopped: everything let go (the file is deleted by the caller).
    public abstract Task AbortAsync();
    // Whether it takes frames already made YUV 4:2:0 (Yuv420), once started: a drawer elsewhere
    // (ProcessFrames) then makes them so, and sends 3/8 of the bytes.
    public virtual bool TakesYuv => false;
    // A frame as YUV 4:2:0, the buffer the caller's again as WriteAsync's is.
    public virtual Task<bool> WriteYuvAsync(byte[] yuv, int frame, CancellationToken cancel) => throw new NotSupportedException();
    // The encoder the frames go to, once started, as a report names it ("libx264", "h264_nvenc"…).
    public virtual string Encoder => "";
    // The encoder's own process, once finished: its processor time and the most memory it held.
    public virtual double CpuSeconds => 0;
    public virtual long PeakBytes => 0;
}

// The desktop: ffmpeg reads the frames through a pipe and the sound from the WAV (H.264 and AAC in
// an MP4, or, not encoded, raw RGB and PCM in a MOV). Frames to be encoded go as YUV 4:2:0, made
// here on every core (Yuv420); ffmpeg would make it on one, and it is 3/8 of the bytes.
public sealed class FfmpegSink : VideoSink
{
    Process? ffmpeg;
    Stream? input;
    Task<string>? errors;
    Task writing = Task.CompletedTask;
    // The frame as YUV (null: the frames go as they are); one buffer, as one frame is written at a time.
    byte[]? yuv;
    int width, height;
    bool rgba;
    string encoder = "";

    public override string Encoder => encoder;
    double cpuSeconds;
    long peakBytes;
    public override double CpuSeconds => cpuSeconds;
    public override long PeakBytes => peakBytes;

    public override async Task StartAsync(VideoExportOptions options, int width, int height, bool rgba, string audio, CancellationToken cancel)
    {
        if (!File.Exists(options.Ffmpeg)) throw new VideoExportException(Core.Localization.Loc.T("VideoNoFfmpeg"));
        string encoding = VideoEncodings.Normalize(options.Encoding);
        bool raw = encoding == VideoEncodings.None;
        // "hardware": the graphics card's encoder where one works, else x264 at its default preset.
        string? hardware = encoding == VideoEncodings.Hardware ? await VideoExporter.HardwareCodecAsync(options.Ffmpeg) : null;
        if (encoding == VideoEncodings.Hardware) encoding = VideoEncodings.Default;
        string codec = raw ? "rawvideo" : hardware ?? await VideoExporter.VideoCodecAsync(options.Ffmpeg);
        encoder = codec;
        this.width = width;
        this.height = height;
        this.rgba = rgba;
        yuv = raw ? null : new byte[Yuv420.Size(width, height)];
        // BT.709 in the video range, as Yuv420 makes it, said of the input and of the file (players
        // take an HD video that says nothing for BT.709 anyway).
        string[] colors = { "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv" };
        var info = new ProcessStartInfo(options.Ffmpeg)
        {
            RedirectStandardInput = true, RedirectStandardError = true, RedirectStandardOutput = true,
            UseShellExecute = false, CreateNoWindow = true,
        };
        foreach (string arg in new[]
        {
            "-hide_banner", "-loglevel", "error", "-y",
            "-f", "rawvideo", "-pix_fmt", raw ? (rgba ? "rgba" : "bgra") : "yuv420p", "-video_size", $"{width}x{height}", "-framerate", options.Fps.ToString(),
        }.Concat(raw ? [] : colors).Concat(new[]
        {
            "-i", "-",
            "-i", audio,
            "-map", "0:v", "-map", "1:a",
        })) info.ArgumentList.Add(arg);
        // Not encoded: QuickTime's uncompressed RGB ("raw ") and 16-bit PCM, which editors read.
        string[] video = raw ? new[] { "-c:v", "rawvideo", "-pix_fmt", "rgb24" }
            : (codec == "libx264" ? new[] { "-c:v", "libx264", "-preset", encoding, "-crf", "18", "-pix_fmt", "yuv420p" }
                : hardware != null ? new[] { "-c:v", codec }.Concat(VideoExporter.HardwareArguments(codec)).Concat(new[] { "-pix_fmt", "yuv420p" }).ToArray()
                : new[] { "-c:v", codec, "-q:v", "2", "-pix_fmt", "yuv420p" }).Concat(colors).ToArray();
        string[] sound = raw ? new[] { "-c:a", "pcm_s16le" } : new[] { "-c:a", "aac", "-b:a", "192k" };
        if (options.AudioRate > 0) sound = sound.Concat(new[] { "-ar", options.AudioRate.ToString(System.Globalization.CultureInfo.InvariantCulture) }).ToArray();
        // Every frame on its own time of a constant rate, whatever the encoder would rather do.
        string[] rate = raw ? Array.Empty<string>() : new[] { "-fps_mode", "cfr", "-r", options.Fps.ToString(System.Globalization.CultureInfo.InvariantCulture) };
        foreach (string arg in video.Concat(rate).Concat(sound).Concat(new[] { "-shortest", "-movflags", "+faststart", options.Output }))
            info.ArgumentList.Add(arg);
        ffmpeg = Process.Start(info) ?? throw new VideoExportException("ffmpeg did not start.");
        errors = ffmpeg.StandardError.ReadToEndAsync();
        _ = ffmpeg.StandardOutput.ReadToEndAsync();
        input = ffmpeg.StandardInput.BaseStream;
    }

    public override bool TakesYuv => yuv != null;

    // ffmpeg's processor time and memory, read as it runs (once it has exited they may not be
    // there to read) and at its end.
    int sampled;
    void Sample()
    {
        if (ffmpeg == null) return;
        try { cpuSeconds = Math.Max(cpuSeconds, ffmpeg.TotalProcessorTime.TotalSeconds); }
        catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception or NotSupportedException) { }
        try { peakBytes = Math.Max(peakBytes, ffmpeg.PeakWorkingSet64); }
        catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception or NotSupportedException) { }
    }

    public override async Task<bool> WriteYuvAsync(byte[] frameYuv, int frame, CancellationToken cancel)
    {
        try { await writing; }
        catch (IOException) { return false; }
        writing = input!.WriteAsync(frameYuv, cancel).AsTask();
        if (++sampled % 60 == 0) Sample();
        return true;
    }

    public override async Task<bool> WriteAsync(byte[] pixels, int frame, CancellationToken cancel)
    {
        // The other buffer's write (the frame before) has to have ended before this one starts.
        try { await writing; }
        catch (IOException) { return false; }
        writing = yuv == null ? input!.WriteAsync(pixels, cancel).AsTask() : ConvertAndWriteAsync(pixels, cancel);
        if (++sampled % 60 == 0) Sample();
        return true;
    }

    // Off the thread that draws the frames, which goes on to draw the next one meanwhile.
    async Task ConvertAndWriteAsync(byte[] pixels, CancellationToken cancel)
    {
        await Task.Run(() => Yuv420.Convert(pixels, yuv, width, height, rgba), cancel);
        await input!.WriteAsync(yuv, cancel);
    }

    public override async Task FinishAsync(CancellationToken cancel)
    {
        try { await writing; } catch (IOException) { }
        Sample();
        try { input!.Close(); } catch (IOException) { }
        await ffmpeg!.WaitForExitAsync(cancel);
        Sample();
        if (ffmpeg.ExitCode != 0)
        {
            string said = (await errors!).Trim();
            if (said.Length > 800) said = "…" + said[^800..];
            throw new VideoExportException($"ffmpeg ({ffmpeg.ExitCode}): {said}");
        }
        ffmpeg.Dispose();
    }

    public override async Task AbortAsync()
    {
        if (ffmpeg == null) return;
        try { if (!ffmpeg.HasExited) ffmpeg.Kill(); ffmpeg.WaitForExit(2000); } catch (InvalidOperationException) { }
        // A write still going holds a buffer: it ends once ffmpeg is gone.
        try { await writing; } catch (Exception e) when (e is IOException or OperationCanceledException or ObjectDisposedException) { }
        ffmpeg.Dispose();
    }
}
