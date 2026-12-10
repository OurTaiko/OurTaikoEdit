using System.Diagnostics;
using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Avalonia.Headless.XUnit;
using OurTaiko;
using OurTaikoEdit.App.Export;
using OurTaikoEdit.App.ViewModels;
using OurTaikoEdit.Audio;
using OurTaikoEdit.Core.Mods;
using OurTaikoEdit.Mods.CourseVideo;
using OurTaikoEdit.Tja;

namespace OurTaikoEdit.UiTests;

// The all-courses video (the course-video mod): every course of a song at once, a lane each, all
// on the song's one clock, each played by the game's own auto play and judge.
public class CourseVideoTests
{
    // Fixtures/CourseVideo.tja: five courses, each using some of what a lane shows (go-go time,
    // tempo changes, DELAY, MEASURE, SCROLL with a vertical part, #JPOSSCROLL, Kadon, Ad-Lib and
    // mines, rolls, balloons and a kusudama, branches with #SECTION and #LEVELHOLD, BM and HB
    // scrolling, a backward SCROLL, #SUDDEN, notes closer together than a frame), each ending at
    // its own time.
    // These fixture edits use LF literals; Git may have checked the file out as CRLF.
    static readonly string Text = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", "CourseVideo.tja")).ReplaceLineEndings("\n");

    // The mod as the app loads it (its words, its scene). Another test may have loaded the copy in
    // the Mods folder first, in a context of its own; the scene these tests cast is this one's.
    static CourseVideoTests()
    {
        ModRegistry.Load(new CourseVideoMod());
        VideoScenes.Register(new CourseScene());
    }

    static PcmAudio Silence(double seconds, int rate = 48000) => new() { SampleRate = rate, Channels = 2, Samples = new float[(int)(seconds * rate) * 2] };

    static VideoExportSource Source(string text, PcmAudio? song = null)
    {
        var chart = new TjaLanguage().Analyze(text, 0).Chart!;
        return new VideoExportSource(chart, "Course Video Test", "", 0, BranchRoute.Normal, song, HitSounds.Don(48000), HitSounds.Ka(48000), 1, 1)
        { ChartText = text, ChartBlock = 0 };
    }

    static VideoExportOptions Options(string args = "", int fps = 60, bool hits = false) =>
        new("", 320, 180, fps, false, hits, "") { Scene = CourseScene.SceneId, SceneArgs = args };

    static CourseShow Show(string text, string args = "", PcmAudio? song = null, int fps = 60, bool hits = false)
        => (CourseShow)VideoExporter.Open(Source(text, song), Options(args, fps, hits));

    // The show run to its end, as the exporter rehearses it.
    static (CourseShow Show, int Frames) Run(string text, string args = "", PcmAudio? song = null, int fps = 60, bool hits = false)
    {
        var (show, frames) = VideoExporter.RehearseShow(Source(text, song), Options(args, fps, hits));
        return ((CourseShow)show, frames);
    }

    // The text without one course's block.
    static string Without(string text, string course)
    {
        var match = Regex.Match(text, $@"COURSE:{course}\r?\n.*?#END\r?\n", RegexOptions.Singleline);
        Assert.True(match.Success);
        return text.Remove(match.Index, match.Length);
    }

    static string[] Courses(CourseShow show) => show.Lanes.Select(l => l.Course.Name).ToArray();

    [Fact]
    public void AutoLongHitTimesMatchEveryThirtyHzRollStrike()
    {
        var (show, _) = Run("TITLE:Roll\nBPM:120\nCOURSE:Oni\nLEVEL:5\n#START\n5008,\n#END\n", hits: true);
        var play = Assert.Single(show.Lanes).Play!;
        Assert.Equal(30, PlaySession.AutoRollRate);
        Assert.Equal(play.Session.Rolls, show.Hits.Count);
        for (int k = 0; k < show.Hits.Count; k++)
        {
            Assert.Equal(play.Session.AutoLongHitTime(0, k), show.Hits[k].At, 8);
            if (k > 0) Assert.Equal(1.0 / 30, show.Hits[k].At - show.Hits[k - 1].At, 8);
        }
    }

    [AvaloniaFact]
    public void CourseVideoIgnoresPlayMediaAndItsWorkerKeepsAllSceneFields()
    {
        var media = new OurTaikoEdit.App.Media.PlayMediaSpec([], "not-a-movie.mp4", 0, "not-ffmpeg", 0.4);
        var source = Source(Text) with { Media = media, SongSeconds = 42 };
        var options = Options("courses=oni;info=off", hits: true);
        var request = FrameRequest.Of(new FrameJob(source, options, 320, 180, 1, false, null!, null, default))! with { Yuv = true, Language = "zh" };
        string json = System.Text.Json.JsonSerializer.Serialize(request, FrameJson.Default.FrameRequest);
        var told = System.Text.Json.JsonSerializer.Deserialize(json, FrameJson.Default.FrameRequest)!;
        Assert.Equal(options.Scene, told.Scene);
        Assert.Equal(options.SceneArgs, told.SceneArgs);
        Assert.Equal(42, told.SongSeconds);
        Assert.Equal("zh", told.Language);
        Assert.True(told.Yuv);
        Assert.Equal(media.Movie, told.Media!.Movie);
        Assert.Equal(media.Ffmpeg, told.Media.Ffmpeg);
        Assert.Equal(media.Lyrics, told.Media.Lyrics);
        var (frames, error) = told.Open();
        Assert.True(frames != null, error);
        using (frames)
        using (var png = new MemoryStream()) frames!.SaveNext(png);
    }

    [Fact]
    public void TheModAddsItsSceneToWhatAVideoShows()
    {
        Assert.NotNull(VideoScenes.Find(VideoScenes.Play));
        var scene = VideoScenes.Find("all-courses");
        Assert.IsType<CourseScene>(scene);
        Assert.False(scene!.StartsAnywhere);
        Assert.Null(scene.Unavailable(Source(Text)));
        Assert.NotNull(scene.Unavailable(Source(Text) with { ChartText = null }));
    }

    [Fact]
    public void TheCoursesAreStackedFromEditToEasy()
    {
        var show = Show(Text);
        Assert.Equal(new[] { "Edit", "Oni", "Hard", "Normal", "Easy" }, Courses(show));
        Assert.All(show.Lanes, l => Assert.NotNull(l.Play));
    }

    // A song shows the courses it has; five slots keep a lane, empty, for one it has not.
    [Fact]
    public void ACourseTheSongHasNotHasNoLaneUnlessFiveSlotsAreAsked()
    {
        string four = Without(Text, "Easy");
        Assert.Equal(new[] { "Edit", "Oni", "Hard", "Normal" }, Courses(Show(four)));
        string three = Without(Without(Text, "Edit"), "Normal");
        Assert.Equal(new[] { "Oni", "Hard", "Easy" }, Courses(Show(three)));

        var five = Show(three, "slots=five");
        Assert.Equal(new[] { "Edit", "Oni", "Hard", "Normal", "Easy" }, Courses(five));
        Assert.Null(five.Lanes[0].Play);
        Assert.Null(five.Lanes[3].Play);
        Assert.Equal(5, five.Layout.Lanes);
        var described = five.Describe();
        Assert.True((bool)described["courses"]![0]!["empty"]!);

        Assert.Equal(new[] { "Oni", "Easy" }, Courses(Show(Text, "courses=oni,easy")));
        // A course with no notes and a two-player chart are not lanes: said, not shown.
        string p1 = Text.Replace("COURSE:Hard\nLEVEL:8\n#START\n", "COURSE:Hard\nLEVEL:8\n#START P1\n");
        var noHard = Show(p1);
        Assert.DoesNotContain("Hard", Courses(noHard));
        Assert.Contains(noHard.Describe()["diagnostics"]!.AsArray(), d => d!.GetValue<string>().StartsWith("Hard: only a two-player chart"));
    }

    // Each lane is the game's lane strip scaled alike both ways, as large as fits both beside the
    // column and above one another (five are as wide as the room and nearly the board's height),
    // the lanes evenly spread about the middle.
    [Fact]
    public void TheLanesKeepTheGamesShape()
    {
        var five = BoardLayout.Of(5, info: true);
        Assert.Equal(Math.Min(1570.0 / 1920, 1080.0 / (5 * 264)), five.Scale, 9);
        Assert.Equal(1570, BoardLayout.StripWidth * five.Scale, 6);
        Assert.InRange(five.LaneHeight * 5, 1060, 1080);
        Assert.Equal(five.Tops[0], 1080 - (five.Tops[4] + five.LaneHeight), 6);
        var four = BoardLayout.Of(4, info: true);
        Assert.Equal((BoardLayout.Width - BoardLayout.InfoWidth) / BoardLayout.StripWidth, four.Scale, 9);
        double gap = four.Tops[1] - four.Tops[0] - four.LaneHeight;
        Assert.True(gap > 0);
        Assert.Equal(four.Tops[0], 1080 - (four.Tops[3] + four.LaneHeight), 6);
        var alone = BoardLayout.Of(1, info: false);
        Assert.Equal(1, alone.Scale, 9);
        Assert.Equal(1080 - 264, 2 * alone.Tops[0], 6);
    }

    // The course played on its own (the app's play scene, auto play), on its own clock.
    static PlayViewModel Alone(TaikoChart chart, int fps, BranchRoute? forced = null)
    {
        double now = 0;
        var (play, error) = PlayViewModel.Create(chart, "", "", null, BranchRoute.Normal, null, 0, false, () => { }, () => now,
            bounds: forced == null ? null : new PlayBounds(Forced: forced));
        Assert.Null(error);
        play!.Auto = true;
        for (int k = 0; !play.Finished; k++)
        {
            now = (double)k / fps;
            play.Tick();
        }
        return play;
    }

    static void SameResults(PlayViewModel alone, PlayViewModel lane, string course)
    {
        var a = alone.Session;
        var b = lane.Session;
        Assert.True((a.Score, a.Good, a.Ok, a.Bad, a.Rolls, a.MaxCombo, a.Combo, a.AdLibGood, a.AdLibOk, a.MinesHit, a.GaugePercent, a.IsClear)
            == (b.Score, b.Good, b.Ok, b.Bad, b.Rolls, b.MaxCombo, b.Combo, b.AdLibGood, b.AdLibOk, b.MinesHit, b.GaugePercent, b.IsClear), course);
        Assert.Equal(a.BranchHistory, b.BranchHistory);
        Assert.Equal(a.LongHits, b.LongHits);
        Assert.Equal(a.Missed, b.Missed);
        Assert.Equal(a.Resolved, b.Resolved);
    }

    // Each lane is its course's own play: what its judge counted is what the course played alone
    // counts (score, every judgment, rolls, combo, gauge, the routes taken), whatever the others do,
    // and whether the video runs at 60 or 30 frames a second.
    [Theory]
    [InlineData(60)]
    [InlineData(30)]
    public void EachLaneIsItsCoursesOwnPlay(int fps)
    {
        var (show, _) = Run(Text, fps: fps);
        foreach (var lane in show.Lanes)
        {
            var chart = TjaParser.Parse(Text, lane.Course.Name);
            SameResults(Alone(chart, fps), lane.Play!, lane.Course.Name);
            // Auto play misses nothing it can hit.
            Assert.Equal(0, lane.Play!.Session.Bad);
        }
        // The branching course chose its routes by its own play.
        var oni = show.Lanes.Single(l => l.Course.Name == "Oni").Play!.Session;
        Assert.Equal(3, oni.BranchHistory.Count);
    }

    // The courses share the song's clock: the video starts where the earliest course's play would
    // (two seconds before its first note) and runs to two seconds after the last course's end (or
    // the song's, when later). A course ending early is not cut short, nor does it cut the others.
    [Fact]
    public void TheCoursesShareOneClockFromTheEarliestStartToTheLatestEnd()
    {
        var charts = new[] { "Edit", "Oni", "Hard", "Normal", "Easy" }.Select(c => TjaParser.Parse(Text, c)).ToList();
        double begin = charts.Min(c => Math.Min(0, c.Notes[0].Time - 2)), end = charts.Max(c => c.Duration) + 2;
        Assert.True(charts.Select(c => c.Duration).Distinct().Count() >= 3);

        var show = Show(Text);
        Assert.Equal(begin, show.Begin, 9);
        Assert.Equal(end, show.End, 9);
        int frames = 0;
        for (; ; frames++)
        {
            show.Advance((double)frames / 60);
            foreach (var lane in show.Lanes) Assert.Equal(show.Time, lane.Play!.Time, 9);
            if (show.Finished) break;
            // No lane finishes before the video does.
            Assert.All(show.Lanes, l => Assert.False(l.Play!.Finished));
        }
        Assert.InRange(show.Begin + (double)frames / 60, end, end + 1.0 / 60);

        // A longer song: the video ends with it (end=song), or two seconds after the last note (end=chart).
        Assert.Equal(40, Show(Text, song: Silence(40)).End, 9);
        Assert.Equal(end, Show(Text, "end=chart", Silence(40)).End, 9);
        Assert.Equal(end, Show(Text, song: Silence(5)).End, 9);
    }

    // OFFSET is the chart's own: the courses are not lined up by their first notes.
    [Fact]
    public void EachCourseKeepsItsOffset()
    {
        var show = Show(Text);
        Assert.All(show.Lanes, l => Assert.Equal(0.25, l.Play!.Chart.Notes[0].Time, 9));
        Assert.Equal(-1.75, show.Begin, 9);
        var later = Show(Text.Replace("OFFSET:-0.25", "OFFSET:1.5"));
        Assert.All(later.Lanes, l => Assert.Equal(-1.5, l.Play!.Chart.Notes[0].Time, 9));
        Assert.Equal(-3.5, later.Begin, 9);
        // One course starting later (a rest measure before its notes) starts later on the same clock.
        var rest = Show(Text.Replace("COURSE:Easy\nLEVEL:5\n#START\n", "COURSE:Easy\nLEVEL:5\n#START\n0,\n"));
        var easy = rest.Lanes.Single(l => l.Course.Name == "Easy").Play!;
        Assert.Equal(0.25 + 2, easy.Chart.Notes[0].Time, 9);
        Assert.Equal(-1.75, rest.Begin, 9);
    }

    // The hit sounds of one course (the top lane's, or one named), or none: the song alone.
    [Fact]
    public void TheHitSoundsAreOneCoursesOrNone()
    {
        Assert.Empty(Run(Text).Show.Hits);
        Assert.Empty(Run(Text, "hits=none", hits: true).Show.Hits);
        var top = Run(Text, hits: true).Show;
        Assert.Equal(0, top.HitLane);
        var hard = Run(Text, "hits=hard", hits: true).Show;
        Assert.Equal("Hard", hard.Lanes[hard.HitLane].Course.Name);
        // Hard has 48 notes, none long: a sound each, at its note's time.
        var notes = hard.Lanes[hard.HitLane].Play!.Chart.Notes;
        Assert.Equal(notes.Count, hard.Hits.Count);
        Assert.Equal(notes.Select(n => n.Time).Order(), hard.Hits.Select(h => h.At).Order(), new Near(1e-9));
        Assert.Throws<VideoExportException>(() => Show(Without(Text, "Easy"), "hits=easy", hits: true));
    }

    sealed class Near(double within) : IEqualityComparer<double>
    {
        public bool Equals(double a, double b) => Math.Abs(a - b) <= within;
        public int GetHashCode(double value) => 0;
    }

    // Branches are judged as auto play judges them, unless a route is asked for: for every course,
    // or for one.
    [Fact]
    public void ARouteAskedForHoldsEveryBranch()
    {
        static IReadOnlyList<BranchRoute> Routes(CourseShow show) => show.Lanes.Single(l => l.Course.Name == "Oni").Play!.Session.BranchHistory;
        Assert.Equal(new[] { BranchRoute.Master, BranchRoute.Master, BranchRoute.Master }, Routes(Run(Text).Show));
        var normal = Run(Text, "route=normal").Show;
        Assert.All(Routes(normal), r => Assert.Equal(BranchRoute.Normal, r));
        var oni = TjaParser.Parse(Text, "Oni");
        SameResults(Alone(oni, 60, BranchRoute.Normal), normal.Lanes.Single(l => l.Course.Name == "Oni").Play!, "Oni on Normal");
        Assert.All(Routes(Run(Text, "route=normal;route.oni=expert").Show), r => Assert.Equal(BranchRoute.Expert, r));
        var described = Run(Text, "route.oni=expert").Show.Describe();
        Assert.Equal("Expert", described["courses"]![1]!["route"]!.GetValue<string>());
        Assert.Equal("auto", described["courses"]![0]!["route"]!.GetValue<string>());
    }

    // What a lane shows otherwise than the game's own scene is said, with how far it went: a judge
    // moved by #JPOSSCROLL, notes with a vertical SCROLL that leave their lane (drawn over the
    // neighbouring lanes, never left out), beat-clock and backward scrolling, #SUDDEN.
    [Fact]
    public void WhatALaneShowsDifferentlyIsSaid()
    {
        var (show, _) = Run(Text);
        var described = show.Describe();
        JsonArray Codes(string course) => described["courses"]!.AsArray().Single(c => c!["difficulty"]!.GetValue<string>() == course)!["diagnostics"]!.AsArray();
        static bool Has(JsonArray said, string code) => said.Any(d => d!["code"]!.GetValue<string>() == code);
        var edit = Codes("Edit");
        Assert.True(Has(edit, "JPOSSCROLL"));
        Assert.True(Has(edit, "VERTICAL_SCROLL"));
        Assert.True(Has(edit, "OUT_OF_LANE"));
        Assert.True(described["courses"]![0]!["outOfLaneNotes"]!.GetValue<int>() > 0);
        var hard = Codes("Hard");
        Assert.True(Has(hard, "BEAT_SCROLL"));
        Assert.True(Has(hard, "SUDDEN"));
        Assert.True(Has(hard, "BACKWARD_SCROLL"));
        Assert.Empty(Codes("Normal"));
        // Every note a lane has is judged or passed by: none is dropped.
        foreach (var lane in show.Lanes)
        {
            var session = lane.Play!.Session;
            for (int i = 0; i < lane.Play.Chart.Notes.Count; i++)
                if (session.IsActive(lane.Play.Chart.Notes[i])) Assert.True(session.Resolved[i], $"{lane.Course.Name} note {i}");
        }
    }

    // A chart's notes closer together than a frame are each judged, in order, in the frame they
    // fall in: Easy's 64ths at 300 BPM are 80 a second.
    [Fact]
    public void NotesCloserThanAFrameAreEachJudged()
    {
        var easy = Run(Text, "courses=easy", fps: 24).Show.Lanes[0].Play!;
        Assert.Equal(easy.Chart.Notes.Count, easy.Session.Good);
        Assert.Equal(easy.Chart.Notes.Count, easy.Session.MaxCombo);
    }

    // OpenTaiko's hand-holding notes (A and B, read since TJAParser 0.20) are a big don and a big
    // ka that know they have a partner: a lane judges, scores and draws them as 3 and 4, and the
    // course's hash is the one it has written with 3 and 4.
    [AvaloniaFact]
    public void HandHoldingNotesArePlayedAndDrawnAsBigNotes()
    {
        string held = Text.Replace("3040304030403040,", "A0B0A0B0A0B0A0B0,");
        Assert.NotEqual(Text, held);
        var (plain, plainFrames) = Run(Text, "courses=normal", fps: 30);
        var (hands, handFrames) = Run(held, "courses=normal", fps: 30);
        var notes = hands.Lanes[0].Play!.Chart.Notes;
        var partners = notes.Where(n => n.Partner).ToList();
        Assert.Equal(8, partners.Count);
        Assert.Equal(new[] { NoteKind.BigDon, NoteKind.BigKa }, partners.Take(2).Select(n => n.Kind));
        Assert.DoesNotContain(plain.Lanes[0].Play!.Chart.Notes, n => n.Partner);
        Assert.Equal(plain.Lanes[0].Course.Hash, hands.Lanes[0].Course.Hash);
        SameResults(plain.Lanes[0].Play!, hands.Lanes[0].Play!, "Normal");
        Assert.Equal(0, hands.Lanes[0].Play!.Session.Bad);
        Assert.Equal(notes.Count(n => !n.IsLong), hands.Lanes[0].Play!.Session.Good);
        Assert.DoesNotContain(hands.Describe()["courses"]![0]!["diagnostics"]!.AsArray(), d => (string)d!["code"]! == "PARSER");

        // Every frame of the lane is the frame of the same chart written with 3 and 4.
        Assert.Equal(plainFrames, handFrames);
        var options = Options("courses=normal;info=off", fps: 30);
        var a = AllFrames(Source(Text), options, plainFrames);
        var b = AllFrames(Source(held), options, handFrames);
        for (int f = 0; f < plainFrames; f++) Assert.True(a[f].AsSpan().SequenceEqual(b[f]), $"frame {f} differs");
        Assert.Contains(a[plainFrames / 2], v => v != 0);
    }

    [Theory]
    [InlineData("courses=extreme")]
    [InlineData("slots=four")]
    [InlineData("hits=everyone")]
    [InlineData("route=sideways")]
    [InlineData("colour=red")]
    [InlineData("end=never")]
    public void WhatTheSceneIsAskedAndDoesNotKnowIsAnError(string args)
        => Assert.Throws<VideoExportException>(() => CourseArgs.Read(args));

    [Fact]
    public void AChartItCannotShowIsSaid()
    {
        var scene = VideoScenes.Find(CourseScene.SceneId)!;
        // No single-player course with notes.
        string empty = "TITLE:x\nBPM:120\nCOURSE:Oni\nLEVEL:1\n#START\n0,\n#END\n";
        Assert.NotNull(scene.Unavailable(Source(Text) with { ChartText = empty }));
        // A course the file cannot have.
        string tower = "TITLE:x\nBPM:120\nCOURSE:Tower\nLEVEL:1\n#START\n1,\n#END\n";
        Assert.NotNull(scene.Unavailable(Source(Text) with { ChartText = tower }));
        // A course that cannot be read is an error, not a lane less (D is no note; A and B are
        // since TJAParser 0.20).
        string broken = Text.Replace("3040304030403040,", "30403040304D3040,");
        Assert.Contains("Normal", scene.Unavailable(Source(Text) with { ChartText = broken }));
        // It is in the way only of a video that shows it: the other courses can each be shown.
        Assert.Contains("Normal", scene.Unavailable(Source(Text) with { ChartText = broken }, Options("courses=normal,oni")));
        Assert.Null(scene.Unavailable(Source(Text) with { ChartText = broken }, Options("courses=oni")));
        Assert.Equal(new[] { "Edit", "Easy" }, Courses(Show(broken, "courses=edit,easy")));
        Assert.NotNull(scene.Unavailable(Source(Text), Options("courses=nothing")));
    }

    // A long chart (ten minutes, 2400 notes a course: eight a measure) is run through quickly and judged whole.
    [Fact]
    public void ALongChartIsJudgedWhole()
    {
        string measures = string.Concat(Enumerable.Repeat("1010201010102010,\n", 300));
        string text = "TITLE:Long\nBPM:120\nOFFSET:0\n" + string.Concat(new[] { "Oni", "Hard" }.Select(c => $"COURSE:{c}\nLEVEL:5\n#START\n{measures}#END\n"));
        var watch = Stopwatch.StartNew();
        var (show, frames) = Run(text);
        Assert.InRange(watch.Elapsed.TotalSeconds, 0, 30);
        Assert.True(frames > 600 * 60);
        Assert.All(show.Lanes, l => Assert.Equal(2400, l.Play!.Session.Good));
    }

    // ---- Frames.

    static List<byte[]> AllFrames(VideoExportSource source, VideoExportOptions options, int frames)
    {
        int size = options.Width * options.Height * 4;
        var all = new List<byte[]>();
        using var drawn = new VideoFrames(source, options, options.Width, options.Height);
        for (int f = 0; f < frames; f++)
        {
            var pixels = new byte[size];
            unsafe { fixed (byte* p = pixels) drawn.Draw((IntPtr)p, size); }
            all.Add(pixels);
        }
        return all;
    }

    // A piece of the video drawn on its own (the show run up to it, not drawn) is the same frames
    // as drawn in one go: the frames depend on the video's clock alone.
    [AvaloniaFact]
    public void FramesDrawnFromAnyFrameOnAreTheFramesDrawnInOneGo()
    {
        var source = Source(Text);
        var options = Options(fps: 30);
        int frames = VideoExporter.RehearseShow(source, options).Frames;
        var all = AllFrames(source, options, frames);
        Assert.Contains(all[frames / 2], v => v != 0);
        Assert.False(all[frames / 3].AsSpan().SequenceEqual(all[frames / 2]));
        int size = options.Width * options.Height * 4;
        for (int first = 0; first < frames; first += Math.Max(1, frames / 23))
        {
            using var piece = new VideoFrames(source, options, options.Width, options.Height);
            piece.SkipTo(first);
            for (int f = first; f < Math.Min(frames, first + 2); f++)
            {
                var pixels = new byte[size];
                unsafe { fixed (byte* p = pixels) piece.Draw((IntPtr)p, size); }
                Assert.True(pixels.AsSpan().SequenceEqual(all[f]), $"frame {f} (a piece from {first}) differs");
            }
        }
    }

    // A frame drawn a band of rows at a time and made YUV band by band (as the copies of the app
    // drawing a video do) is the frame drawn whole and made YUV.
    [AvaloniaFact]
    public void AFrameDrawnInBandsIsTheFrameDrawnWhole()
    {
        var source = Source(Text);
        var options = Options(fps: 30) with { Width = 1920, Height = 1080 };
        int frames = VideoExporter.RehearseShow(source, options).Frames;
        int size = options.Width * options.Height * 4, kept = VideoFrames.BandRows;
        var whole = new List<byte[]>();
        using (var drawn = new VideoFrames(source, options, options.Width, options.Height))
            for (int f = 0; f < frames; f++)
            {
                var pixels = new byte[size];
                unsafe { fixed (byte* p = pixels) drawn.Draw((IntPtr)p, size); }
                var yuv = new byte[Yuv420.Size(options.Width, options.Height)];
                Yuv420.Convert(pixels, yuv, options.Width, options.Height, drawn.Rgba);
                whole.Add(yuv);
            }
        Assert.Contains(whole[frames / 2], v => v != 16);
        var wrong = new List<string>();
        try
        {
            // The bands a video is drawn in (every frame), others that cut the lanes elsewhere, and
            // two rows (all the band is next to its cuts); each leaves a short band at the bottom.
            foreach (int rows in new[] { 0, 100, 2 })
            {
                VideoFrames.BandRows = rows;
                using var banded = new VideoFrames(source, options, options.Width, options.Height);
                for (int f = 0; f < frames; f += rows == 0 ? 1 : 7)
                {
                    banded.SkipTo(f);
                    var yuv = new byte[Yuv420.Size(options.Width, options.Height)];
                    banded.DrawYuv(yuv);
                    if (!yuv.AsSpan().SequenceEqual(whole[f]) && wrong.Count(w => w.StartsWith($"{rows}:")) < 4)
                        wrong.Add($"{rows}: frame {f}: {Differences(yuv, whole[f], options.Width, options.Height)}");
                }
            }
        }
        finally { VideoFrames.BandRows = kept; }
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    // Where two frames' luma differs: how many samples, the rows and columns, the most it differs by.
    static string Differences(byte[] a, byte[] b, int width, int height)
    {
        int count = 0, most = 0, top = int.MaxValue, bottom = -1, left = int.MaxValue, right = -1;
        for (int i = 0; i < width * height; i++)
        {
            int d = Math.Abs(a[i] - b[i]);
            if (d == 0) continue;
            count++;
            most = Math.Max(most, d);
            (top, bottom) = (Math.Min(top, i / width), Math.Max(bottom, i / width));
            (left, right) = (Math.Min(left, i % width), Math.Max(right, i % width));
        }
        int chroma = 0;
        for (int i = width * height; i < a.Length; i++) if (a[i] != b[i]) chroma++;
        return $"{count} luma samples (rows {top}–{bottom}, columns {left}–{right}, by up to {most}), {chroma} chroma";
    }

    sealed class KeptYuv : VideoSink
    {
        public List<byte[]> Frames { get; } = new();
        public override bool TakesYuv => true;
        public override Task StartAsync(VideoExportOptions options, int width, int height, bool rgba, string audio, CancellationToken cancel) => Task.CompletedTask;
        public override Task<bool> WriteAsync(byte[] pixels, int frame, CancellationToken cancel) => throw new InvalidOperationException("YUV was asked for");
        public override Task<bool> WriteYuvAsync(byte[] yuv, int frame, CancellationToken cancel)
        {
            Assert.Equal(Frames.Count, frame);
            Frames.Add(yuv.ToArray());
            return Task.FromResult(true);
        }
        public override Task FinishAsync(CancellationToken cancel) => Task.CompletedTask;
        public override Task AbortAsync() => Task.CompletedTask;
    }

    // Copies of the app draw the scene (they load the mod for it) and make its frames YUV for an
    // encoder that takes them so: the frames drawn here, made YUV here, in order, none missing.
    [AvaloniaFact]
    public async Task FramesDrawnByCopiesOfTheAppAreTheFramesDrawnHere()
    {
        var source = Source(Text, Silence(3)) with { };
        var options = Options(fps: 10) with { Workers = 3 };
        int frames = VideoExporter.RehearseShow(source, options).Frames;
        var here = AllFrames(source, options, frames);
        bool rgba;
        using (var probe = new VideoFrames(source, options, options.Width, options.Height)) rgba = probe.Rgba;
        var command = ProcessFrames.Command;
        ProcessFrames.Command = () => new ProcessStartInfo(Path.Combine(AppContext.BaseDirectory, OperatingSystem.IsWindows() ? "OurTaikoEdit.exe" : "OurTaikoEdit"));
        try
        {
            var sink = new KeptYuv();
            Assert.True(await ProcessFrames.RunAsync(new FrameJob(source, options, options.Width, options.Height, frames, rgba, sink, null, CancellationToken.None)));
            Assert.Equal(frames, sink.Frames.Count);
            var yuv = new byte[Yuv420.Size(options.Width, options.Height)];
            for (int f = 0; f < frames; f++)
            {
                Yuv420.Convert(here[f], yuv, options.Width, options.Height, rgba);
                Assert.True(sink.Frames[f].AsSpan().SequenceEqual(yuv), $"frame {f} differs");
            }
        }
        finally { ProcessFrames.Command = command; }
    }

    // ---- The command line, as a batch script runs it.

    static (int Code, List<JsonObject> Lines) Cli(params string[] args)
    {
        var info = new ProcessStartInfo(Path.Combine(AppContext.BaseDirectory, OperatingSystem.IsWindows() ? "OurTaikoEdit.exe" : "OurTaikoEdit"))
        { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false };
        info.ArgumentList.Add(VideoCli.Argument);
        foreach (string a in args) info.ArgumentList.Add(a);
        using var process = Process.Start(info)!;
        var errors = process.StandardError.ReadToEndAsync();
        var lines = new List<JsonObject>();
        while (process.StandardOutput.ReadLine() is { } line)
            if (line.Length > 0) lines.Add(JsonNode.Parse(line)!.AsObject());
        process.WaitForExit();
        _ = errors.Result;
        return (process.ExitCode, lines);
    }

    [Fact]
    public void TheCommandLineSaysWhatItHasAndRefusesWhatItCannotMake()
    {
        var (code, lines) = Cli("--info");
        Assert.Equal(0, code);
        Assert.Contains(lines[0]["scenes"]!.AsArray(), s => s!["id"]!.GetValue<string>() == "all-courses");
        Assert.Contains(lines[0]["versions"]!["mods"]!.AsArray(), m => m!["id"]!.GetValue<string>() == "course-video");

        string chart = Path.Combine(AppContext.BaseDirectory, "Fixtures", "CourseVideo.tja");
        // The chart names a song that is not there.
        (code, lines) = Cli(chart, "--scene", "all-courses", "--dry-run");
        Assert.Equal(1, code);
        Assert.Contains("CourseVideo.wav", lines[^1]["message"]!.GetValue<string>());
        // An option it does not know, a scene argument it does not know.
        Assert.Equal(2, Cli(chart, "--colour", "red").Code);
        (code, lines) = Cli(chart, "--scene", "all-courses", "--scene-args", "colour=red", "--no-audio", "--dry-run");
        Assert.Equal(1, code);
        Assert.Contains("colour=red", lines[^1]["message"]!.GetValue<string>());
        // Not a chart.
        string folder = Path.Combine(Path.GetTempPath(), "ourtaikoedit-cli-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(folder);
        try
        {
            string junk = Path.Combine(folder, "junk.tja");
            File.WriteAllText(junk, "this is not a chart");
            Assert.Equal(1, Cli(junk, "--scene", "all-courses", "--no-audio", "--dry-run").Code);
        }
        finally { Directory.Delete(folder, true); }
    }

    // A video made from the command line: every frame there, at the rate asked, as long as its
    // sound, and its report saying what each course's judge counted.
    [Fact]
    public void TheCommandLineMakesTheVideoAndItsReport()
    {
        string? ffmpeg = VideoExporter.FindFfmpeg(null);
        Assert.SkipWhen(ffmpeg == null, "ffmpeg is not installed");
        string probe = Path.Combine(Path.GetDirectoryName(ffmpeg!)!, OperatingSystem.IsWindows() ? "ffprobe.exe" : "ffprobe");
        Assert.SkipWhen(!File.Exists(probe), "ffprobe is not installed");
        string folder = Path.Combine(Path.GetTempPath(), "ourtaikoedit-cli-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(folder);
        try
        {
            string chart = Path.Combine(AppContext.BaseDirectory, "Fixtures", "CourseVideo.tja");
            string video = Path.Combine(folder, "all.mp4"), report = Path.Combine(folder, "report.json");
            var (code, lines) = Cli(chart, "--scene", "all-courses", "--no-audio", "--size", "640x360", "--fps", "30", "--encoding", "ultrafast",
                "--workers", "2", "--ffmpeg", ffmpeg!, "--out", video, "--report", report);
            Assert.True(code == 0, string.Join("\n", lines.Select(l => l.ToJsonString())));
            Assert.Equal("done", lines[^1]["event"]!.GetValue<string>());
            var made = JsonNode.Parse(File.ReadAllText(report))!.AsObject();
            Assert.True(made["ok"]!.GetValue<bool>());
            int frames = made["frames"]!.GetValue<int>();
            Assert.Equal(frames, made["framesWritten"]!.GetValue<int>());
            Assert.Equal(5, made["show"]!["courses"]!.AsArray().Count);
            Assert.Equal(2, made["workers"]!.GetValue<int>());

            var info = new ProcessStartInfo(probe) { RedirectStandardOutput = true, UseShellExecute = false };
            foreach (string arg in new[] { "-v", "error", "-count_packets", "-show_entries", "stream=codec_name,codec_type,width,height,r_frame_rate,avg_frame_rate,nb_read_packets,sample_rate,duration", "-of", "json", video })
                info.ArgumentList.Add(arg);
            using var process = Process.Start(info)!;
            var streams = JsonNode.Parse(process.StandardOutput.ReadToEnd())!["streams"]!.AsArray();
            process.WaitForExit();
            var v = streams.Single(s => s!["codec_type"]!.GetValue<string>() == "video")!;
            var a = streams.Single(s => s!["codec_type"]!.GetValue<string>() == "audio")!;
            Assert.Equal("h264", v["codec_name"]!.GetValue<string>());
            Assert.Equal(640, v["width"]!.GetValue<int>());
            Assert.Equal("30/1", v["r_frame_rate"]!.GetValue<string>());
            Assert.Equal("30/1", v["avg_frame_rate"]!.GetValue<string>());
            Assert.Equal(frames, int.Parse(v["nb_read_packets"]!.GetValue<string>(), CultureInfo.InvariantCulture));
            Assert.Equal("aac", a["codec_name"]!.GetValue<string>());
            Assert.Equal("48000", a["sample_rate"]!.GetValue<string>());
            double audio = double.Parse(a["duration"]!.GetValue<string>(), CultureInfo.InvariantCulture);
            Assert.InRange(audio, (double)frames / 30 - 1.0 / 30, (double)frames / 30 + 1.0 / 30 + 1024.0 / 48000);
        }
        finally { Directory.Delete(folder, true); }
    }
}
