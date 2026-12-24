using System.Text.Json.Nodes;
using Avalonia.Controls;
using OurTaiko;
using OurTaikoEdit.App.Controls;
using OurTaikoEdit.App.Export;
using OurTaikoEdit.App.ViewModels;

namespace OurTaikoEdit.Mods.CourseVideo;

// One lane of the board: a course and its play (null: an empty lane of the five).
public sealed class CourseLane
{
    public required SongCourse Course { get; init; }
    public PlayViewModel? Play { get; init; }
    public RecordingPlayer? Player { get; init; }
    public BranchRoute? Forced { get; init; }
    // For drawing its notes, and for finding where they are (CourseShow.Watch).
    public ScrollClockTimeline? Clocks { get; init; }
    public LaneNoteRanges? Ranges { get; init; }

    // What the chart does that a lane among others shows differently from the game's own scene,
    // counted once (Describe): #JPOSSCROLL moves, notes with a vertical SCROLL, notes on the
    // beat-clock scrolls, #SUDDEN notes, notes scrolling backwards or standing.
    public int JudgeMoves, VerticalNotes, BeatScrollNotes, SuddenNotes, BackwardNotes;
    // Found by watching the play (Watch): the notes whose centre left the lane's own band while
    // on screen, and the farthest one was from the lane's middle line, in the game's pixels.
    public readonly HashSet<int> OutOfBand = new();
    public double FarthestOff;
    public bool Watched => JudgeMoves > 0 || VerticalNotes > 0;
}

// How the lanes lie on the 1920×1080 board: each is the game's own lane strip (1920×264: the
// player's panel, then the lane from 498), scaled alike in both directions so that the lanes fit
// beside the info column and above one another, never stretched one way more than the other.
public sealed record BoardLayout(int Lanes, bool Info, double Scale, double Left, double[] Tops, double LanesWidth)
{
    public const double Width = 1920, Height = 1080, InfoWidth = 350, StripWidth = 1920, StripHeight = 264, StripTop = 276;
    public double LaneHeight => StripHeight * Scale;

    public static BoardLayout Of(int lanes, bool info)
    {
        double room = info ? Width - InfoWidth : Width;
        double scale = Math.Min(room / StripWidth, Height / (lanes * StripHeight));
        double height = StripHeight * scale, width = StripWidth * scale;
        // Fewer lanes than fill the board stand apart, the group in the middle.
        double gap = lanes > 1 ? Math.Min(40, (Height - lanes * height) / (lanes + 1)) : 0;
        double top = (Height - lanes * height - (lanes - 1) * gap) / 2;
        return new BoardLayout(lanes, info, scale, (room - width) / 2, Enumerable.Range(0, lanes).Select(i => top + i * (height + gap)).ToArray(), room);
    }
}

// The show of the all-courses scene: every course's play (the app's own PlayViewModel, so the
// game's judge, score, balloons, drumrolls and branches, one of each to a course) run by auto
// play on one clock, the song's. Song time is never shifted to line the courses up: each chart
// keeps its own OFFSET, so a course whose notes start later starts later.
//
// The video starts where the earliest course's own play would (two seconds before its first
// note, and not after the song's start) and ends two seconds after the last course's last note,
// or with the song when that is later (CourseArgs.ToSongEnd): a course that ends early waits,
// finished, for the others.
public sealed class CourseShow : IVideoShow, IDisposable
{
    public CourseBackground? Background { get; }
    public void Dispose() => board?.Dispose();
    public const double LeadIn = PlayViewModel.LeadIn, LeadOut = 2;

    readonly VideoExportSource source;
    readonly CourseArgs args;
    readonly List<string> notes;
    double now;
    CourseBoard? board;

    public IReadOnlyList<CourseLane> Lanes { get; }
    public BoardLayout Layout { get; }
    // The song's title and subtitle in the interface's language (TITLEZH…), else in Japanese,
    // else as written (TITLE); and the Japanese one too when that is not the one shown.
    public string Title { get; }
    public string Subtitle { get; }
    public string OtherTitle { get; }
    public double Begin { get; }
    // The chart time the video ends after, and the song's end (0: no song).
    public double End { get; }
    public double SongLength => source.SongLength;
    // The chart time now, the same for every lane.
    public double Time => Begin + now;
    // The lane whose hit sounds are heard (-1: none).
    public int HitLane { get; } = -1;

    public CourseShow(VideoExportSource source, VideoExportOptions options)
    {
        this.source = source;
        Background = options.Background;
        if (source.ChartText == null) throw new VideoExportException(OurTaikoEdit.Core.Localization.Loc.T("CourseVideoNeedsText"));
        args = CourseArgs.Read(options.SceneArgs);
        var (courses, said) = SongCourse.Read(source.ChartText, args);
        notes = said;

        (Title, Subtitle, OtherTitle) = (source.Title, source.Subtitle, "");
        try
        {
            var info = SongInfo.Read(source.ChartText);
            string? Pick(Dictionary<string, string> texts)
            {
                foreach (string key in new[] { OurTaikoEdit.Core.Localization.Loc.Instance.Language, "ja", "origin" })
                    if (texts.TryGetValue(key, out string? text) && !string.IsNullOrWhiteSpace(text)) return text.Trim();
                return null;
            }
            Title = Pick(info.Titles) ?? Title;
            Subtitle = (Pick(info.Subtitles) ?? Subtitle).TrimStart('-', '+').Trim();
            if (info.Titles.TryGetValue("ja", out string? ja) && !string.IsNullOrWhiteSpace(ja) && ja.Trim() != Title) OtherTitle = ja.Trim();
            else if (info.Titles.TryGetValue("origin", out string? origin) && origin.Trim() != Title) OtherTitle = origin.Trim();
        }
        catch (FormatException) { }

        var charts = courses.Where(c => c.Chart != null).Select(c => c.Chart!).ToList();
        Begin = charts.Min(c => Math.Min(0, c.Notes[0].Time - LeadIn));
        End = charts.Max(c => c.Duration) + LeadOut;
        if (args.ToSongEnd && source.SongLength > End) End = source.SongLength;

        if (options.HitSounds && args.Hits != "none")
        {
            HitLane = args.HitsOf is { } course ? courses.FindIndex(c => c.Difficulty == course && c.Chart != null) : courses.FindIndex(c => c.Chart != null);
            if (HitLane < 0) throw new VideoExportException(OurTaikoEdit.Core.Localization.Loc.F("CourseVideoBadArgs", "hits=" + args.Hits, "The song has no such course."));
        }

        double songLength = source.SongLength > 0 ? source.SongLength : double.MaxValue;
        var bounds = new PlayBounds(Begin, End);
        var lanes = new List<CourseLane>();
        for (int i = 0; i < courses.Count; i++)
        {
            var course = courses[i];
            if (course.Chart is not { } chart) { lanes.Add(new CourseLane { Course = course }); continue; }
            var forced = args.RouteFor(course.Difficulty);
            var player = new RecordingPlayer(() => Begin + now, songLength);
            var (play, error) = PlayViewModel.Create(chart, source.Title, source.Subtitle, null, source.Route, player, latency: 0, hitSounds: i == HitLane,
                back: () => { }, seconds: () => now, bounds: bounds with { Forced = forced });
            if (play == null) throw new VideoExportException(OurTaikoEdit.Core.Localization.Loc.F("CourseVideoBadCourse", course.Name, error ?? ""));
            play.Auto = true;
            var lane = new CourseLane
            {
                Course = course, Play = play, Player = player, Forced = forced,
                Clocks = new ScrollClockTimeline(chart), Ranges = new LaneNoteRanges(chart.Notes),
                JudgeMoves = chart.JudgeMoves.Count,
            };
            foreach (var note in chart.Notes)
            {
                if (NoteScroll.ScrollY(note) != 0) lane.VerticalNotes++;
                if (note.ScrollMode != ScrollMode.Normal) lane.BeatScrollNotes++;
                if (!double.IsPositiveInfinity(note.SuddenShow) || !double.IsPositiveInfinity(note.SuddenMove)) lane.SuddenNotes++;
                if (!(NoteScroll.ScrollX(note) > 0)) lane.BackwardNotes++;
            }
            lanes.Add(lane);
        }
        Lanes = lanes;
        Layout = BoardLayout.Of(lanes.Count, args.Info);
    }

    public Control Stage => board ??= new CourseBoard(this);
    public bool Finished => Lanes.All(l => l.Play == null || l.Play.Finished);
    public IReadOnlyList<RecordedHit> Hits => HitLane >= 0 ? Lanes[HitLane].Player!.Hits : Array.Empty<RecordedHit>();

    public void Advance(double seconds)
    {
        now = seconds;
        foreach (var lane in Lanes)
        {
            if (lane.Play is not { } play) continue;
            play.Tick();
            if (lane.Watched && !play.Finished) Watch(lane, play);
        }
    }

    // The game's lane is 264 high about the judge's line; a note's own half height is 96.
    const double BandHalf = BoardLayout.StripHeight / 2, JudgeX = 618, LaneMiddle = BoardLayout.StripTop + BandHalf, JudgeY = 386;

    // Where the notes of a course that moves its judge or scrolls its notes up or down are, each
    // frame: such a note is drawn where it is, over the lanes above or below if it goes there,
    // never left out; which notes went off their own lane, and how far, is said in the report.
    void Watch(CourseLane lane, PlayViewModel play)
    {
        var chart = play.Chart;
        double time = play.Time;
        var shift = JudgeShift.At(chart.JudgeMoves, time);
        double jx = JudgeX + shift.X, jy = JudgeY + shift.Y;
        foreach (int i in lane.Ranges!.BackToFront(time, 300 - jx, BoardLayout.StripWidth - jx + 96))
        {
            var n = chart.Notes[i];
            if (n.IsAdLib || !n.Display || !NoteScroll.Appeared(n, time) || !play.Session.IsShown(n)) continue;
            if (play.Session.Resolved[i] && !play.Session.Missed[i] && !n.IsDrumroll) continue;
            var d = NoteScroll.Distance(n, time, lane.Clocks!, NoteScroll.MeasureWidth);
            double x = jx + d.X, y = jy + d.Y;
            if (x < BoardLayout.StripWidth - 1422 - 96 || x > BoardLayout.StripWidth + 96) continue;
            double off = Math.Abs(y - LaneMiddle);
            if (off > lane.FarthestOff) lane.FarthestOff = off;
            if (off > BandHalf) lane.OutOfBand.Add(i);
        }
    }

    // What was shown: the lanes and what each course's judge counted, for the report beside the
    // video, and everything about the charts that the lanes show differently from the game's
    // own scene (nothing of that is passed over in silence).
    public JsonObject Describe()
    {
        var courses = new JsonArray();
        var all = new JsonArray();
        foreach (string note in notes) all.Add(note);
        for (int i = 0; i < Lanes.Count; i++)
        {
            var lane = Lanes[i];
            if (lane.Play is not { } play)
            {
                courses.Add(new JsonObject { ["lane"] = i, ["difficulty"] = lane.Course.Name, ["empty"] = true });
                continue;
            }
            var results = PlayResults.Of(play);
            results["lane"] = i;
            results["difficulty"] = lane.Course.Name;
            results["hash"] = lane.Course.Hash;
            results["branching"] = play.Chart.Branches.Count > 0;
            results["route"] = lane.Forced?.ToString() ?? "auto";
            results["firstNote"] = play.Chart.Notes[0].Time;
            results["hitSounds"] = i == HitLane;
            results["title"] = Title;
            var said = new JsonArray();
            void Say(string code, string message)
            {
                said.Add(new JsonObject { ["code"] = code, ["message"] = message });
                all.Add($"{lane.Course.Name}: {message}");
            }
            foreach (string warning in lane.Course.Warnings) Say("PARSER", warning);
            if (lane.JudgeMoves > 0)
                Say("JPOSSCROLL", $"#JPOSSCROLL moves the judge {lane.JudgeMoves} time(s); the judge, the notes and the hit effects move with it inside the lane as in the game.");
            if (lane.VerticalNotes > 0)
                Say("VERTICAL_SCROLL", $"{lane.VerticalNotes} note(s) scroll with a vertical part (complex SCROLL); each is drawn where it is, not clipped to its lane.");
            if (lane.Watched)
            {
                string far = CourseScene.Number(lane.FarthestOff);
                if (lane.OutOfBand.Count > 0)
                    Say("OUT_OF_LANE", $"{lane.OutOfBand.Count} note(s) left this lane's own band while on screen (farthest {far} px of the game's 132 from its middle): they are drawn over the neighbouring lanes, none is left out.");
                else Say("IN_LANE", $"every note stayed within this lane's own band (farthest {far} px of the game's 132 from its middle).");
            }
            if (lane.BeatScrollNotes > 0) Say("BEAT_SCROLL", $"{lane.BeatScrollNotes} note(s) scroll by the beat clock (#BMSCROLL / #HBSCROLL), as in the game.");
            if (lane.SuddenNotes > 0) Say("SUDDEN", $"{lane.SuddenNotes} note(s) are under #SUDDEN, as in the game.");
            if (lane.BackwardNotes > 0) Say("BACKWARD_SCROLL", $"{lane.BackwardNotes} note(s) scroll backwards or stand still (SCROLL ≤ 0), as in the game.");
            if (play.Chart.Branches.Exists(b => !b.HasAllRoutes) && lane.Forced == null)
                Say("BRANCH_ROUTES", $"a branch is written without all three routes, so it is not judged: the course is played on the {source.Route} route (as the app's own play does).");
            results["diagnostics"] = said;
            results["outOfLaneNotes"] = lane.OutOfBand.Count;
            courses.Add(results);
        }
        var tops = new JsonArray();
        foreach (double top in Layout.Tops) tops.Add(top);
        return new JsonObject
        {
            ["scene"] = CourseScene.SceneId,
            ["renderer"] = "course-video " + CourseVideoMod.Version,
            ["layout"] = new JsonObject
            {
                ["board"] = "1920x1080", ["lanes"] = Layout.Lanes, ["laneScale"] = Layout.Scale, ["laneHeight"] = Layout.LaneHeight,
                ["left"] = Layout.Left, ["tops"] = tops, ["info"] = Layout.Info, ["order"] = "Edit, Oni, Hard, Normal, Easy",
            },
            ["begin"] = Begin,
            ["end"] = End,
            ["endsWith"] = args.ToSongEnd && source.SongLength >= End ? "song" : "chart",
            ["songSeconds"] = source.SongLength,
            ["hitSoundsOf"] = HitLane >= 0 ? Lanes[HitLane].Course.Name : null,
            ["courses"] = courses,
            ["diagnostics"] = all,
        };
    }
}
