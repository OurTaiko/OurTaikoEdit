using System.Globalization;
using System.Text;
using OurTaiko;
using OurTaikoEdit.App.Export;
using OurTaikoEdit.Core.Localization;
using OurTaikoEdit.Core.Mods;

namespace OurTaikoEdit.Mods.CourseVideo;

// Adds the "all courses" scene to what a video can show.
public sealed class CourseVideoMod : IMod
{
    public const string Version = "0.1.0";

    public string Id => "course-video";
    public string Name => Loc.T("CourseVideoModName");
    public string Description => Loc.T("CourseVideoModInfo");

    public void Load(IModHost host)
    {
        using var stream = typeof(CourseVideoMod).Assembly.GetManifestResourceStream("OurTaikoEdit.Mods.CourseVideo.Strings.csv")
            ?? throw new InvalidOperationException("Strings.csv is not in the assembly.");
        using var reader = new StreamReader(stream, Encoding.UTF8);
        host.AddStrings(reader);
        VideoScenes.Register(new CourseScene());
    }
}

// What the scene is asked (VideoExportOptions.SceneArgs, "key=value;key=value"):
//
//   courses=edit,oni,hard   only these of the song's courses (default: every one it has)
//   slots=five              five lanes always, an empty one for a course the song has not
//                           (default "existing": a lane for each course it has)
//   hits=top|none|<course>  whose hit sounds are heard when the video has hit sounds (default
//                           "top": the top lane's); none are without them (the song alone)
//   route=auto|normal|expert|master   the route every course's branches are held to (default
//                           "auto": judged, as auto play is in the game)
//   route.<course>=…        the same for one course
//   end=song|chart          the video lasts to the song's end, or only to two seconds after the
//                           last course's last note (default "song"; never shorter than the charts)
//   info=on|off             the column with the song's title beside the lanes (default on)
//
// A course is named edit (or ura), oni, hard, normal or easy.
public sealed class CourseArgs
{
    public HashSet<Difficulty>? Only;
    public bool FiveSlots;
    // "top", "none", or a course.
    public string Hits = "top";
    public Difficulty? HitsOf;
    public BranchRoute? Route;
    public readonly Dictionary<Difficulty, BranchRoute?> RouteOf = new();
    public bool ToSongEnd = true;
    public bool Info = true;

    public BranchRoute? RouteFor(Difficulty course) => RouteOf.TryGetValue(course, out var route) ? route : Route;

    static Difficulty? Course(string name) => name.ToLowerInvariant() switch
    {
        "edit" or "ura" => Difficulty.Ura, "oni" => Difficulty.Oni, "hard" => Difficulty.Hard, "normal" => Difficulty.Normal, "easy" => Difficulty.Easy,
        _ => null,
    };

    const string Courses = "A course is edit, oni, hard, normal or easy.";

    // The arguments as written; what is not understood is said, never passed over.
    public static CourseArgs Read(string? written)
    {
        var args = new CourseArgs();
        foreach (var (key, value) in VideoScenes.Args(written))
        {
            string name = key.ToLowerInvariant(), v = value.ToLowerInvariant();
            VideoExportException Bad(string expects) => new(Loc.F("CourseVideoBadArgs", $"{key}={value}", expects));
            (bool Ok, BranchRoute? Route) AsRoute() => v switch
            {
                "auto" => (true, null), "normal" => (true, BranchRoute.Normal), "expert" => (true, BranchRoute.Expert), "master" => (true, BranchRoute.Master),
                _ => (false, null),
            };
            if (name == "courses")
            {
                args.Only = new HashSet<Difficulty>();
                foreach (string part in v.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                    args.Only.Add(Course(part) ?? throw Bad(Courses));
                if (args.Only.Count == 0) throw Bad(Courses);
            }
            else if (name == "slots")
            {
                if (v is not ("five" or "existing")) throw Bad("slots is five or existing.");
                args.FiveSlots = v == "five";
            }
            else if (name == "hits")
            {
                if (v is "top" or "none") args.Hits = v;
                else { args.HitsOf = Course(v) ?? throw Bad("hits is top, none or a course. " + Courses); args.Hits = v; }
            }
            else if (name == "route")
            {
                var (ok, route) = AsRoute();
                if (!ok) throw Bad("route is auto, normal, expert or master.");
                args.Route = route;
            }
            else if (name.StartsWith("route."))
            {
                var course = Course(name["route.".Length..]) ?? throw Bad(Courses);
                var (ok, route) = AsRoute();
                if (!ok) throw Bad("A route is auto, normal, expert or master.");
                args.RouteOf[course] = route;
            }
            else if (name == "end")
            {
                if (v is not ("song" or "chart")) throw Bad("end is song or chart.");
                args.ToSongEnd = v == "song";
            }
            else if (name == "info")
            {
                if (v is not ("on" or "off")) throw Bad("info is on or off.");
                args.Info = v == "on";
            }
            else throw Bad("It knows courses, slots, hits, route, route.<course>, end and info.");
        }
        return args;
    }
}

// A course of the song as the scene shows it: its chart as the game plays it and the hash of
// what it plays (TJAParser's), or no chart for an empty lane of the five.
public sealed record SongCourse(Difficulty Difficulty, int Level, TaikoChart? Chart, string Hash, IReadOnlyList<string> Warnings)
{
    public string Name => SongInfo.CourseName(Difficulty);
    // As the lanes are stacked: Edit (Ura) at the top, then Oni, Hard, Normal, Easy.
    public static readonly Difficulty[] Order = { Difficulty.Ura, Difficulty.Oni, Difficulty.Hard, Difficulty.Normal, Difficulty.Easy };

    public static string Shown(Difficulty course) => Loc.T(course switch
    {
        Difficulty.Ura => "CourseVideoUra", Difficulty.Oni => "CourseVideoOni", Difficulty.Hard => "CourseVideoHard",
        Difficulty.Normal => "CourseVideoNormal", _ => "CourseVideoEasy",
    });

    // The song's single-player courses that have notes, top lane first; with `args.FiveSlots`
    // all five, those it has not without a chart. What is left out and why is in `notes`. A file
    // or a course that cannot be read is an error, not a lane less.
    public static (List<SongCourse> Courses, List<string> Notes) Read(string text, CourseArgs args)
    {
        List<ChartBlockHash> blocks;
        try { blocks = ChartHash.OfFile(text); }
        catch (FormatException e) { throw new VideoExportException(e.Message); }
        var notes = new List<string>();
        var found = new List<SongCourse>();
        foreach (var course in Order)
        {
            var block = blocks.Find(b => b.Difficulty == course && b.Side == "single");
            if (args.Only != null && !args.Only.Contains(course))
            {
                if (block != null) notes.Add($"{SongInfo.CourseName(course)}: left out as asked (courses=).");
                continue;
            }
            SongCourse? lane = null;
            if (block != null)
            {
                if (!block.Ok) throw new VideoExportException(Loc.F("CourseVideoBadCourse", SongInfo.CourseName(course), block.Error));
                if (block.Chart.Notes.Count == 0) notes.Add($"{SongInfo.CourseName(course)}: it has no notes, so it has no lane.");
                else lane = new SongCourse(course, block.Level, block.Chart, block.Hash, block.Warnings.ToList());
            }
            else if (blocks.Exists(b => b.Difficulty == course))
                notes.Add($"{SongInfo.CourseName(course)}: only a two-player chart (P1/P2), which this scene does not show.");
            if (lane == null && args.FiveSlots) lane = new SongCourse(course, 0, null, "", Array.Empty<string>());
            if (lane != null) found.Add(lane);
        }
        foreach (var block in blocks)
            if ((int)block.Difficulty is < 0 or > 4) notes.Add($"{block.Course}: not one of the five courses, so it has no lane.");
        if (!found.Exists(c => c.Chart != null)) throw new VideoExportException(Loc.T("CourseVideoNoCourses"));
        return (found, notes);
    }
}

// Every course of the song at once: a lane for each, top to bottom Edit (Ura), Oni, Hard, Normal,
// Easy, each played by the game's auto play with its own judge, score, balloons, drumrolls and
// branches, all on the song's one clock (CourseShow), drawn by CourseBoard.
public sealed class CourseScene : IVideoScene
{
    public const string SceneId = "all-courses";

    public string Id => SceneId;
    public string DisplayName => Loc.T("CourseVideoScene");
    // Every course from the song's beginning: the courses do not share a playhead.
    public bool StartsAnywhere => false;
    public string FileTag(VideoExportSource source) => Loc.T("CourseVideoFileTag");

    public string? Unavailable(VideoExportSource source) => Unavailable(source, new VideoExportOptions("", 1920, 1080, 60, false, false, ""));

    // With the courses asked for (courses=): a course that cannot be read is in the way only of a
    // video that shows it, so the others can each have a video of their own.
    public string? Unavailable(VideoExportSource source, VideoExportOptions options)
    {
        if (source.ChartText == null) return Loc.T("CourseVideoNeedsText");
        try { _ = new CourseShow(source, new VideoExportOptions("", 1920, 1080, 60, false, false, "") { SceneArgs = options.SceneArgs }); }
        catch (VideoExportException e) { return e.Message; }
        return null;
    }

    public IVideoShow Open(VideoExportSource source, VideoExportOptions options) => new CourseShow(source, options);

    internal static string Number(double value) => value.ToString("0.###", CultureInfo.InvariantCulture);
}
