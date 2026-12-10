using System.Diagnostics;
using Avalonia;
using Avalonia.Headless.XUnit;
using Avalonia.Media.Imaging;
using OurTaiko;
using OurTaikoEdit.App.Controls;
using OurTaikoEdit.App.Export;
using OurTaikoEdit.App.Media;
using OurTaikoEdit.App.ViewModels;
using OurTaikoEdit.Audio;
using OurTaikoEdit.Tja;

namespace OurTaikoEdit.UiTests;

// The chart's lyric files (LYRICS) and background movie (BGMOVIE) in the play scene and in a video
// of it, as the game shows them.
public class PlayMediaTests : IDisposable
{
    readonly string folder = Path.Combine(Path.GetTempPath(), "ourtaikoedit-media-" + Guid.NewGuid().ToString("N"));

    public PlayMediaTests() => Directory.CreateDirectory(folder);

    public void Dispose()
    {
        try { Directory.Delete(folder, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }

    const string Notes = "BPM:120\nOFFSET:0\nCOURSE:Oni\nLEVEL:8\n#START\n1020300050000000,\n8000100000000000,\n#END\n";
    static TaikoChart Chart() => new TjaLanguage().Analyze(Notes, 0).Chart!;

    static string Shots()
    {
        string shots = Environment.GetEnvironmentVariable("OURTAIKOEDIT_SCREENSHOTS") is { Length: > 0 } dir ? dir : Path.Combine(AppContext.BaseDirectory, "screenshots");
        Directory.CreateDirectory(shots);
        return shots;
    }

    // ---- The lyric files, read as the game reads them (its LyricFileTests have the rest).

    [Fact]
    public void AnLrcLineLastsUntilTheNextAndItsWordTimesSweep()
    {
        var track = LyricFile.Read("[00:01.00]<00:01.00>ha<00:01.50>ru\n[00:03.00]\n[00:04.00]natsu\n", ".lrc")!;
        Assert.Equal(2, track.Lines.Count);
        var first = track.Lines[0];
        Assert.Equal((1.0, 3.0, "haru"), (first.Start, first.End, first.Text));
        Assert.Equal(new[] { (KaraokeKind.Sweep, 0.0, 0.5), (KaraokeKind.Sweep, 0.5, 2.0) }, first.Spans.Select(s => (s.Karaoke, s.KaraokeStart, s.KaraokeEnd)).ToArray());
        Assert.Equal(4.0, track.Lines[1].Start);
        Assert.True(double.IsPositiveInfinity(track.Lines[1].End));
    }

    const string Ass = """
        [Script Info]
        PlayResX: 1280
        PlayResY: 720

        [V4+ Styles]
        Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
        Style: Default,Arial,60,&H0000FFFF,&H00FFFFFF,&H00FF0000,&H80000000,0,0,0,0,100,100,0,0,1,3,2,8,20,20,30,1

        [Events]
        Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
        Dialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,{\k50}ka{\kf100}ra{\k50}oke
        Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\pos(640,600)\fad(200,0)}placed
        """;

    [Fact]
    public void AnAssScriptKeepsItsCanvasStyleKaraokeAndPlace()
    {
        var track = LyricFile.Read(Ass.Replace("        ", ""), ".ass")!;
        Assert.Equal((1280f, 720f), (track.Width, track.Height));
        var line = track.Lines[0];
        Assert.Equal("karaoke", line.Text);
        Assert.Equal(8, line.Alignment);
        Assert.Equal((255, 255, 0), (line.Style.Primary.r, line.Style.Primary.g, line.Style.Primary.b));
        Assert.Equal(new[] { (KaraokeKind.Fill, 0.0, 0.5), (KaraokeKind.Sweep, 0.5, 1.5), (KaraokeKind.Fill, 1.5, 2.0) },
            line.Spans.Select(s => (s.Karaoke, s.KaraokeStart, s.KaraokeEnd)).ToArray());
        var placed = track.Lines[1];
        Assert.Equal(new UnityEngine.Vector2(640, 600), placed.Position);
        Assert.Equal(0.5f, placed.Opacity(1.1), 3);
    }

    // ---- What a chart names, found beside it.

    [Fact]
    public void TheChartsLyricFilesAndMovieAreLookedForBesideIt()
    {
        File.WriteAllText(Path.Combine(folder, "song.lrc"), "[00:01.00]one\n");
        // Shift-JIS, as old lyric files are.
        System.Text.Encoding.RegisterProvider(System.Text.CodePagesEncodingProvider.Instance);
        File.WriteAllBytes(Path.Combine(folder, "uta.srt"), System.Text.Encoding.GetEncoding(932).GetBytes("1\n00:00:02,000 --> 00:00:03,000\nさくら\n"));
        File.WriteAllText(Path.Combine(folder, "movie.mp4"), "");
        string text = "TITLE:Media\nLYRICS:song.lrc, uta.srt, gone.lrc, notes.txt\nBGMOVIE:movie.mp4\nMOVIEOFFSET:-1.5\n" + Notes;
        File.WriteAllText(Path.Combine(folder, "notes.txt"), "");

        var problems = new List<string>();
        var spec = PlayMediaSpec.Read(text, folder, lyrics: true, movie: true, laneAlpha: 0.4, ffmpeg: "/somewhere/ffmpeg", problems);
        Assert.Equal(new[] { ".lrc", ".srt" }, spec.Lyrics.Select(l => l.Extension).ToArray());
        Assert.Contains("さくら", spec.Lyrics[1].Text);
        Assert.Equal(Path.Combine(folder, "movie.mp4"), spec.Movie);
        Assert.Equal(-1.5, spec.MovieOffset);
        // The file that is not there and the one that is not a lyric file are said.
        Assert.Equal(2, problems.Count);
        Assert.Contains("gone.lrc", problems[0]);
        Assert.Contains("notes.txt", problems[1]);

        // Both lyric files play together.
        var opener = PlayMediaSpec.OpenMovie;
        PlayMediaSpec.OpenMovie = (_, _, _) => null;
        try
        {
            using var media = spec.Open(720)!;
            Assert.Equal(new[] { "one", "さくら" }, media.Lyrics!.Lines.Select(l => l.Text).ToArray());
            Assert.Equal(-1.5, media.MovieOffset);
        }
        finally { PlayMediaSpec.OpenMovie = opener; }

        // Turned off in the settings, neither is read; a movie without an ffmpeg is said.
        problems.Clear();
        Assert.True(PlayMediaSpec.Read(text, folder, false, false, 0.4, "/somewhere/ffmpeg", problems).IsEmpty);
        Assert.Empty(problems);
        Assert.Null(PlayMediaSpec.Read(text, folder, false, true, 0.4, null, problems).Movie);
        Assert.Single(problems);
    }

    // ---- The stage.

    // A movie of one colour all through, its frames counted.
    sealed class PlainMovie(byte blue, byte green, byte red) : IMovie
    {
        public bool Failed { get; set; }
        public List<double> Asked { get; } = new();
        public bool Disposed { get; private set; }

        public MovieFrame? FrameAt(double seconds, bool wait)
        {
            Asked.Add(seconds);
            if (seconds < 0) return null;
            var pixels = new byte[16 * 8 * 4];
            for (int i = 0; i < pixels.Length; i += 4) (pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]) = (blue, green, red, 255);
            return new MovieFrame { Width = 16, Height = 8, Pixels = pixels, Index = (long)(seconds * 30) };
        }

        public void Dispose() => Disposed = true;
    }

    sealed class Staged : IDisposable
    {
        public double Now;
        public readonly PlayViewModel Play;
        public readonly PlayStage Stage;
        readonly RenderTargetBitmap target = new(new PixelSize(960, 540));

        public Staged(PlayMedia? media)
        {
            var (play, error) = PlayViewModel.Create(Chart(), "Media", "", null, BranchRoute.Normal, null, 0, false, () => { }, () => Now, media);
            Assert.Null(error);
            Play = play!;
            Play.Auto = true;
            Stage = new PlayStage { DataContext = Play };
            Stage.Measure(new Size(960, 540));
            Stage.Arrange(new Rect(0, 0, 960, 540));
        }

        // The stage drawn at a time of the chart: its pixels (BGRA or RGBA, 960 × 540).
        public byte[] At(double time, string? save = null)
        {
            // The play starts LeadIn before the first note.
            Now = time + PlayViewModel.LeadIn;
            Play.Tick();
            Assert.Equal(time, Play.Time, 6);
            target.Render(Stage);
            var pixels = new byte[960 * 540 * 4];
            unsafe { fixed (byte* p = pixels) target.CopyPixels(new PixelRect(0, 0, 960, 540), (IntPtr)p, pixels.Length, 960 * 4); }
            if (save != null) target.Save(Path.Combine(Shots(), save));
            return pixels;
        }

        public (byte A, byte B, byte C) Pixel(byte[] pixels, int x, int y) => (pixels[(y * 960 + x) * 4], pixels[(y * 960 + x) * 4 + 1], pixels[(y * 960 + x) * 4 + 2]);

        public void Dispose() => target.Dispose();
    }

    static int Differing(byte[] a, byte[] b, int top, int bottom)
    {
        int count = 0;
        for (int y = top; y < bottom; y++)
            for (int x = 0; x < 960; x++)
            {
                int i = (y * 960 + x) * 4;
                if (a[i] != b[i] || a[i + 1] != b[i + 1] || a[i + 2] != b[i + 2]) count++;
            }
        return count;
    }

    [AvaloniaFact]
    public void TheLyricsAreDrawnOverTheStageOnTheSongsClock()
    {
        var track = LyricFile.Read("[00:00.50]<00:00.50>ひらけ<00:01.50>ゴマ\n[00:02.50]\n", ".lrc")!;
        using var with = new Staged(new PlayMedia { Lyrics = track });
        using var without = new Staged(null);

        // Before the line, the stage is as it is without lyrics.
        var before = with.At(0.25);
        Assert.Empty(with.Stage.LyricsShown);
        Assert.Equal(0, Differing(before, without.At(0.25), 0, 540));

        // While it lasts it is at the bottom, and nowhere else.
        var during = with.At(1.0, "play-lyrics.png");
        var plain = without.At(1.0);
        Assert.Equal("ひらけゴマ", Assert.Single(with.Stage.LyricsShown).Text);
        Assert.True(Differing(during, plain, 440, 540) > 500);
        Assert.Equal(0, Differing(during, plain, 0, 400));

        // The sweep goes on: the second word is being sung now, the line's colours have changed.
        var later = with.At(2.0);
        Assert.True(Differing(later, during, 440, 540) > 50);

        // After its end it is gone.
        with.At(2.75);
        Assert.Empty(with.Stage.LyricsShown);
    }

    [AvaloniaFact]
    public void AnAssLineIsDrawnWhereItsStylePutsIt()
    {
        var track = LyricFile.Read(Ass.Replace("        ", ""), ".ass")!;
        using var with = new Staged(new PlayMedia { Lyrics = track });
        using var without = new Staged(null);
        var drawn = with.At(1.5, "play-lyrics-ass.png");
        var plain = without.At(1.5);
        Assert.Equal(2, with.Stage.LyricsShown.Count);
        // Alignment 8: at the top, and \pos(640,600) of 720 puts the other line's top five sixths
        // of the way down.
        Assert.True(Differing(drawn, plain, 15, 90) > 500);
        Assert.True(Differing(drawn, plain, 450, 510) > 500);
        Assert.Equal(0, Differing(drawn, plain, 120, 440));
    }

    [AvaloniaFact]
    public void AMovieTakesTheStageArtsPlaceAndFillsTheHeight()
    {
        // MOVIEOFFSET 1: the movie starts a second into the song.
        var movie = new PlainMovie(blue: 10, green: 200, red: 30);
        using var staged = new Staged(new PlayMedia { Movie = movie, MovieOffset = 1 });

        // Before the movie starts: black where the stage art was.
        var early = staged.At(0.5);
        Assert.False(staged.Stage.MovieShown);
        Assert.Equal(-0.5, movie.Asked[^1], 6);
        Assert.Equal((0, 0, 0), staged.Pixel(early, 30, 480));

        // Then its frames, the height filled (16 × 8 is wider than the stage: its sides are cut).
        var playing = staged.At(1.5, "play-movie.png");
        Assert.True(staged.Stage.MovieShown);
        Assert.Equal(0.5, movie.Asked[^1], 6);
        var (a, b, c) = staged.Pixel(playing, 30, 480);
        Assert.Equal(200, b);
        Assert.Equal((10, 30), (Math.Min(a, c), Math.Max(a, c)));
        // The lane's background lets the movie through.
        var lane = staged.Pixel(playing, 900, 190);
        Assert.True(lane.B > 60, $"lane {lane}");

        // A movie that cannot be played gives the stage art back.
        movie.Failed = true;
        var art = staged.At(1.6);
        Assert.False(staged.Stage.MovieShown);
        Assert.NotEqual(staged.Pixel(playing, 30, 480), staged.Pixel(art, 30, 480));
    }

    [Fact]
    public void GoingBackToTheEditorClosesTheMovie()
    {
        var movie = new PlainMovie(0, 0, 0);
        var (play, _) = PlayViewModel.Create(Chart(), "Media", "", null, BranchRoute.Normal, null, 0, false, () => { }, () => 0, new PlayMedia { Movie = movie });
        play!.Back();
        Assert.True(movie.Disposed);
    }

    // ---- ffmpeg's frames.

    // A movie of a second of red, then a second of blue, 30 frames a second.
    string RedThenBlue(string ffmpeg)
    {
        string file = Path.Combine(folder, "red-blue.mp4");
        var info = new ProcessStartInfo(ffmpeg) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false };
        foreach (string arg in new[]
        {
            "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=64x36:r=30:d=1", "-f", "lavfi", "-i", "color=c=blue:s=64x36:r=30:d=1",
            "-filter_complex", "[0:v][1:v]concat=n=2:v=1[v]", "-map", "[v]", "-pix_fmt", "yuv420p", file,
        }) info.ArgumentList.Add(arg);
        using var process = Process.Start(info)!;
        string error = process.StandardError.ReadToEnd();
        process.WaitForExit();
        Assert.True(process.ExitCode == 0, error);
        return file;
    }

    static (bool Red, bool Blue) Colour(MovieFrame? frame)
    {
        Assert.NotNull(frame);
        int i = (frame.Height / 2 * frame.Width + frame.Width / 2) * 4;
        byte blue = frame.Pixels[i], red = frame.Pixels[i + 2];
        return (red > 180 && blue < 80, blue > 180 && red < 80);
    }

    [Fact]
    public void FfmpegGivesTheFrameOfAnyTimeForwardsAndBack()
    {
        string? ffmpeg = VideoExporter.FindFfmpeg(null);
        Assert.SkipWhen(ffmpeg == null, "ffmpeg is not installed");
        using var movie = new FfmpegMovie(ffmpeg!, RedThenBlue(ffmpeg!), maxHeight: 18);
        // Not started yet.
        Assert.Null(movie.FrameAt(-0.5, wait: true));
        Assert.Equal((true, false), Colour(movie.FrameAt(0.2, wait: true)));
        // Half the movie's rows were asked for.
        Assert.Equal((32, 18, 30.0), (movie.Width, movie.Height, movie.Fps));
        Assert.Equal(6, movie.FrameAt(0.2, wait: true)!.Index);
        // On through the change of colour, frame by frame.
        for (int k = 7; k < 50; k++)
        {
            var frame = movie.FrameAt(k / 30.0, wait: true);
            Assert.Equal(k, frame!.Index);
            Assert.Equal(k < 30 ? (true, false) : (false, true), Colour(frame));
        }
        // Back (a play started again), far ahead, and past the end, where the last frame stays.
        Assert.Equal((true, false), Colour(movie.FrameAt(0.5, wait: true)));
        Assert.Equal((false, true), Colour(movie.FrameAt(1.9, wait: true)));
        Assert.Equal((false, true), Colour(movie.FrameAt(30, wait: true)));
        Assert.False(movie.Failed);
    }

    // A play does not wait for the movie: nothing until the first frame is decoded, then the
    // frame of the play's time, and nothing more is decoded while the play stands still.
    [Fact]
    public void APlayTakesTheFramesThatAreReady()
    {
        string? ffmpeg = VideoExporter.FindFfmpeg(null);
        Assert.SkipWhen(ffmpeg == null, "ffmpeg is not installed");
        using var movie = new FfmpegMovie(ffmpeg!, RedThenBlue(ffmpeg!), maxHeight: 36);
        var clock = Stopwatch.StartNew();
        MovieFrame? frame = null;
        while (frame == null && clock.Elapsed < TimeSpan.FromSeconds(20))
        {
            frame = movie.FrameAt(1.5, wait: false);
            if (frame == null) Thread.Sleep(5);
        }
        Assert.Equal((false, true), Colour(frame));
        // Standing still: the same frame, however often it is asked for.
        long index = -1;
        for (int i = 0; i < 20; i++)
        {
            Thread.Sleep(5);
            index = movie.FrameAt(1.5, wait: false)!.Index;
        }
        Assert.Equal(45, index);
    }

    [Fact]
    public void AFileThatIsNoMovieFails()
    {
        string? ffmpeg = VideoExporter.FindFfmpeg(null);
        Assert.SkipWhen(ffmpeg == null, "ffmpeg is not installed");
        string file = Path.Combine(folder, "not.mp4");
        File.WriteAllText(file, "not a movie");
        using var movie = new FfmpegMovie(ffmpeg!, file, 720);
        Assert.Null(movie.FrameAt(0, wait: true));
        Assert.True(movie.Failed);
    }

    // A video of the play has the movie's frame of each of its own frames and the lyrics, drawn here
    // or by a copy of the app told of them (FrameRequest).
    [AvaloniaFact]
    public void AVideosFramesHaveTheMovieAndTheLyrics()
    {
        string? ffmpeg = VideoExporter.FindFfmpeg(null);
        Assert.SkipWhen(ffmpeg == null, "ffmpeg is not installed");
        var media = new PlayMediaSpec(new[] { new LyricFileText(".lrc", "[00:00.00]うた\n[00:05.00]\n") }, RedThenBlue(ffmpeg!), 0, ffmpeg, 0.4);
        var source = new VideoExportSource(Chart(), "Media", "", 0, BranchRoute.Normal, null, HitSounds.Don(48000), HitSounds.Ka(48000), 1, 1)
        {
            ChartText = Notes, ChartBlock = 0, Media = media,
        };
        var options = new VideoExportOptions("", 320, 180, 30, false, false, "");
        // What a copy is told survives the trip as JSON.
        var job = new FrameJob(source, options, 320, 180, 1, false, null!, null, default);
        string json = System.Text.Json.JsonSerializer.Serialize(FrameRequest.Of(job)!, FrameJson.Default.FrameRequest);
        var told = System.Text.Json.JsonSerializer.Deserialize(json, FrameJson.Default.FrameRequest)!;
        Assert.Equal(media.Movie, told.Media!.Movie);
        Assert.Equal("[00:00.00]うた\n[00:05.00]\n", told.Media.Lyrics[0].Text);

        var (frames, error) = told.Open();
        Assert.True(frames != null, error);
        using (frames)
        {
            int size = 320 * 180 * 4;
            var pixels = new byte[size];
            (byte, byte, byte) Corner() => (pixels[(170 * 320 + 4) * 4], pixels[(170 * 320 + 4) * 4 + 1], pixels[(170 * 320 + 4) * 4 + 2]);
            unsafe
            {
                fixed (byte* p = pixels)
                {
                    // The video starts 2 s before the first note, the movie with the song: black first.
                    frames!.Draw((IntPtr)p, size);
                    Assert.Equal((0, 0, 0), Corner());
                    // Half a second into the song the movie is red, a second later blue.
                    frames.SkipTo(75);
                    frames.Draw((IntPtr)p, size);
                    var red = Corner();
                    Assert.True(Math.Max(red.Item1, red.Item3) > 180 && Math.Min(red.Item1, red.Item3) < 80, $"red {red}");
                    frames.SkipTo(105);
                    frames.Draw((IntPtr)p, size);
                    var blue = Corner();
                    Assert.True(Math.Max(blue.Item1, blue.Item3) > 180 && Math.Min(blue.Item1, blue.Item3) < 80, $"blue {blue}");
                    Assert.NotEqual(red, blue);
                }
            }
        }
    }
}
