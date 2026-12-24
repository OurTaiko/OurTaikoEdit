using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using OurTaikoEdit.Core.Transcoding;

namespace OurTaikoEdit.App.Media;

// A movie decoded by ffmpeg (the one the app found or downloaded): ffmpeg writes the frames from a
// place of the movie on as raw BGRA pixels to its standard output, a few are kept ready, and the
// play takes the one its clock is at (FrameAt). The frames are on one grid over the whole movie
// (frame k is the time k ÷ the frames a second), so the frame at a time is the same, to within a
// frame of the movie, wherever the decoding started (a video's frames may be drawn apart: ProcessFrames).
// Nothing is decoded while the play stands still (ffmpeg waits on its pipe), and a play that goes
// back, or far ahead, starts ffmpeg again at the new place.
public sealed class FfmpegMovie : IMovie
{
    // Frames a second at most: a play is drawn at the screen's rate, and a video is rarely faster.
    const double MostFps = 60;
    // Frames kept ready ahead of the play.
    const int Ready = 3;
    // A target further ahead than this (seconds) is seeked to rather than decoded up to.
    const double SeekAhead = 2;
    // How long an exported frame is waited for before the last one is kept.
    static readonly TimeSpan Patience = TimeSpan.FromSeconds(20);

    readonly string ffmpeg, file;
    readonly bool strict;
    readonly Task<bool> probed;
    readonly ConcurrentBag<byte[]> spare = new();
    int width, height;
    double fps = 30, length;
    Decoding? decoding;
    MovieFrame? current;
    volatile bool failed, disposed;

    public bool Failed => failed;
    // Why it failed (ffmpeg's last words), for a log or a test.
    public string? Error { get; private set; }
    public int Width => width;
    public int Height => height;
    public double Fps => fps;

    public FfmpegMovie(string ffmpeg, string file, int maxHeight, bool strict = false)
    {
        this.strict = strict;
        this.ffmpeg = ffmpeg; this.file = file;
        probed = Task.Run(() => Probe(Math.Max(2, maxHeight)));
    }

    // The movie's size, rate and length, from what `ffmpeg -i` says of it.
    bool Probe(int maxHeight)
    {
        try
        {
            var info = new ProcessStartInfo(ffmpeg) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
            foreach (string arg in new[] { "-hide_banner", "-nostdin", "-i", file }) info.ArgumentList.Add(arg);
            using var process = Process.Start(info);
            if (process == null) return Fail("ffmpeg did not start.");
            var output = process.StandardOutput.ReadToEndAsync();
            string log = process.StandardError.ReadToEnd();
            output.Wait();
            process.WaitForExit();
            var media = MediaInfo.FromFfmpegLog(log);
            if (media.Video is not { Width: > 0, Height: > 0 } video) return Fail(LastLine(log));
            height = Math.Max(2, Math.Min(video.Height, maxHeight) & ~1);
            width = Math.Max(2, (int)Math.Round(video.Width * (double)height / video.Height) & ~1);
            if (video.Fps is { } rate && rate > 0) fps = Math.Min(rate, MostFps);
            length = double.IsFinite(media.Duration) ? media.Duration : 0;
            return true;
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or IOException or InvalidOperationException) { return Fail(e.Message); }
    }

    bool Fail(string why)
    {
        Error = why;
        failed = true;
        return false;
    }

    static string LastLine(string log) => log.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).LastOrDefault() ?? "";

    public MovieFrame? FrameAt(double seconds, bool wait)
    {
        if (failed || disposed) return null;
        if (!probed.IsCompleted)
        {
            if (!wait) return null;
            probed.Wait();
        }
        if (!probed.Result || !(seconds >= 0)) return null;
        // Past its end the movie keeps its last frame.
        if (length > 0 && !strict) seconds = Math.Min(seconds, Math.Max(0, length - 1.5 / fps));
        long k = (long)Math.Floor(seconds * fps + 1e-6);
        if (strict && decoding is { Ended: true } && k >= decoding.Head) return null;
        if (decoding == null || k < decoding.Shown || k > decoding.Head + (long)(SeekAhead * fps))
        {
            decoding?.Stop();
            Keep(null);
            decoding = new Decoding(this, k);
        }
        while (decoding.Head <= k && decoding.Take(wait, out var frame))
        {
            Keep(frame);
            decoding.Shown = frame.Index;
        }
        // Strict export uses actual video EOF (the container's audio may be longer).
        if (strict && decoding.Head <= k)
        {
            if (!decoding.Ended && !failed) Fail("Timed out waiting for a background frame.");
            return null;
        }
        return current;
    }

    // The frame shown; the one before it gives its pixels back.
    void Keep(MovieFrame? frame)
    {
        if (current != null) spare.Add(current.Pixels);
        current = frame;
    }

    public void Dispose()
    {
        disposed = true;
        decoding?.Stop();
        decoding = null;
    }

    // One run of ffmpeg from a frame of the movie on.
    sealed class Decoding
    {
        readonly FfmpegMovie movie;
        readonly BlockingCollection<MovieFrame> ready = new(Ready);
        readonly CancellationTokenSource stopped = new();
        readonly Process? process;
        // The frame Take gives next, and the one last given.
        public long Head, Shown;
        public bool Ended => ready.IsCompleted;

        public Decoding(FfmpegMovie movie, long first)
        {
            this.movie = movie;
            Head = Shown = first;
            var info = new ProcessStartInfo(movie.ffmpeg) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
            string rate = movie.fps.ToString("0.###", CultureInfo.InvariantCulture);
            if (movie.strict) info.ArgumentList.Add("-xerror");
            foreach (string arg in new[]
            {
                "-hide_banner", "-loglevel", "error", "-nostdin",
                "-ss", (first / movie.fps).ToString("0.######", CultureInfo.InvariantCulture), "-i", movie.file,
                "-an", "-sn", "-dn",
                "-vf", $"scale={movie.width}:{movie.height}:flags=bilinear,fps={rate}:start_time=0",
                "-pix_fmt", "bgra", "-f", "rawvideo", "pipe:1",
            }) info.ArgumentList.Add(arg);
            try { process = Process.Start(info); }
            catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException) { movie.Fail(e.Message); }
            if (process == null) { ready.CompleteAdding(); return; }
            new Thread(() => Read(first)) { IsBackground = true, Name = "Movie frames" }.Start();
        }

        void Read(long index)
        {
            string said = "";
            bool any = false;
            Task<string>? errors = null;
            try
            {
                errors = process!.StandardError.ReadToEndAsync();
                var pixels = process.StandardOutput.BaseStream;
                int bytes = movie.width * movie.height * 4;
                while (!stopped.IsCancellationRequested)
                {
                    if (!movie.spare.TryTake(out var buffer) || buffer.Length != bytes) buffer = new byte[bytes];
                    pixels.ReadExactly(buffer, 0, bytes);
                    any = true;
                    ready.Add(new MovieFrame { Width = movie.width, Height = movie.height, Pixels = buffer, Index = index++ }, stopped.Token);
                }
                said = errors.Wait(1000) ? errors.Result : "";
            }
            catch (EndOfStreamException)
            {
                if (errors?.Wait(2000) == true) said = errors.Result;
            }
            catch (Exception e) when (e is IOException or OperationCanceledException or ObjectDisposedException or InvalidOperationException) { }
            finally
            {
                // An ffmpeg that gave no frame and says it failed: the movie cannot be played.
                try
                {
                    if ((!any || movie.strict) && !stopped.IsCancellationRequested &&
                        (!process!.WaitForExit(2000) || process.ExitCode != 0)) movie.Fail(LastLine(said));
                    if (!process!.HasExited) process.Kill();
                }
                catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception) { }
                ready.CompleteAdding();
                process!.Dispose();
            }
        }

        // The next frame, when there is one (`wait`: until there is, or the movie has ended).
        public bool Take(bool wait, out MovieFrame frame)
        {
            bool taken;
            try { taken = wait ? ready.TryTake(out frame!, Patience) : ready.TryTake(out frame!); }
            catch (ObjectDisposedException) { frame = null!; return false; }
            if (taken) Head = frame.Index + 1;
            return taken;
        }

        public void Stop()
        {
            stopped.Cancel();
            try { if (process is { HasExited: false }) process.Kill(); }
            catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception) { }
        }
    }
}
