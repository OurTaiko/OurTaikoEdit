using System.Text.Json.Nodes;
using Avalonia.Controls;
using OurTaiko;
using OurTaikoEdit.App.Controls;
using OurTaikoEdit.App.ViewModels;
using OurTaikoEdit.Core.Localization;

namespace OurTaikoEdit.App.Export;

// What a video shows. The app's own is the play of the course being edited (the play scene, as
// PlayStage draws it); a mod adds another by registering it here when it is loaded (a mod that
// draws knows the app itself, not only Core). The exporter does the rest for any of them: the
// frames on the video's own clock, drawn here or by copies of the app, the sound mixed, ffmpeg.
public interface IVideoScene
{
    string Id { get; }
    // As the export dialog names it, in the interface's language.
    string DisplayName { get; }
    // Whether a video of it can start at the playhead (else only at the chart's beginning).
    bool StartsAnywhere { get; }
    // Why this chart cannot be shown this way, for the person; null when it can.
    string? Unavailable(VideoExportSource source);
    // The same for a video asked for with these options: a scene that is asked to show only part
    // of the chart (VideoExportOptions.SceneArgs) need not refuse it for a part it is not shown.
    string? Unavailable(VideoExportSource source, VideoExportOptions options) => Unavailable(source);
    // What goes in a suggested file's name after the song's ("Oni", "all courses").
    string FileTag(VideoExportSource source);
    // The show from its first frame. A chart it cannot show is a VideoExportException.
    IVideoShow Open(VideoExportSource source, VideoExportOptions options);
}

// A scene being shown for one video: run forward on the video's clock, frame by frame. Run twice
// for a video (once not drawn, for its sounds and its length; then drawn), and from any frame on
// by a copy of the app drawing a piece of it, so what it shows depends on the clock alone.
public interface IVideoShow
{
    // What is drawn each frame. Asked for only by what draws, on the UI thread.
    Control Stage { get; }
    // The song time the video's first frame stands at.
    double Begin { get; }
    // The show at this many seconds of the video (never back).
    void Advance(double seconds);
    // Nothing more to show: the frame just advanced to is the video's last.
    bool Finished { get; }
    // The sounds asked for so far, each at the song time it is heard at.
    IReadOnlyList<RecordedHit> Hits { get; }
    // What was shown, for a report beside the video (the play's results). Read when finished.
    JsonObject Describe();
}

// The scenes the app knows, by Id, in the order they were registered; the play scene is always there.
public static class VideoScenes
{
    public const string Play = "play";

    static volatile IReadOnlyList<IVideoScene> scenes = new IVideoScene[] { new PlayScene() };

    public static IReadOnlyList<IVideoScene> All => scenes;

    // What is done once when a scene asked for is not there (a copy of the app drawing frames
    // loads its mods then, not before: most videos are of the app's own scene).
    public static Action? Missing { get; set; }

    public static void Register(IVideoScene scene)
    {
        lock (typeof(VideoScenes))
        {
            var next = scenes.ToList();
            int at = next.FindIndex(s => string.Equals(s.Id, scene.Id, StringComparison.OrdinalIgnoreCase));
            if (at >= 0) next[at] = scene;
            else next.Add(scene);
            scenes = next;
        }
    }

    public static IVideoScene? Find(string? id)
        => scenes.FirstOrDefault(s => string.Equals(s.Id, string.IsNullOrEmpty(id) ? Play : id, StringComparison.OrdinalIgnoreCase));

    // A scene's arguments as it is handed them ("key=value;key=value", VideoExportOptions.SceneArgs).
    public static IReadOnlyDictionary<string, string> Args(string? written)
    {
        var args = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (string part in (written ?? "").Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            int eq = part.IndexOf('=');
            if (eq < 0) args[part] = "";
            else args[part[..eq].Trim()] = part[(eq + 1)..].Trim();
        }
        return args;
    }
}

// The app's own scene: the course being edited, played by auto play (PlayStage).
sealed class PlayScene : IVideoScene
{
    public string Id => VideoScenes.Play;
    public string DisplayName => Loc.T("VideoScenePlay");
    public bool StartsAnywhere => true;
    public string FileTag(VideoExportSource source) => source.Chart.Course;

    public string? Unavailable(VideoExportSource source)
    {
        // Checked against the play itself: a course it cannot judge is said at once.
        var (check, error) = PlayViewModel.Create(source.Chart, source.Title, source.Subtitle, null, source.Route, null, 0, false, () => { });
        return check == null ? error ?? "" : null;
    }

    public IVideoShow Open(VideoExportSource source, VideoExportOptions options) => new PlayShow(source, options);
}

// The play for a video: no device, the song "playing" on the video's clock, and the hit sounds
// asked for written down at the song time they would be heard at.
sealed class PlayShow : IVideoShow, IDisposable
{
    readonly PlayViewModel play;
    readonly RecordingPlayer player;
    PlayStage? stage;
    double now;

    public PlayShow(VideoExportSource source, VideoExportOptions options)
    {
        double begin = 0;
        double songLength = source.SongLength > 0 ? source.SongLength : double.MaxValue;
        player = new RecordingPlayer(() => begin + now, songLength);
        var (made, error) = PlayViewModel.Create(source.Chart, source.Title, source.Subtitle, options.FromPlayhead ? source.Playhead : null,
            source.Route, player, latency: 0, options.HitSounds, back: () => { }, seconds: () => now,
            media: options.DrawMedia ? source.Media?.Open(options.Height) : null,
            stage: options.DrawMedia && source.Stage != null ? OurTaikoEdit.App.Stage.StageBackdrop.Load(source.Stage) : null);
        if (made == null) throw new VideoExportException(error ?? "");
        play = made;
        play.MovieWaits = true;
        Begin = begin = play.Time;
        play.Auto = true;
    }

    public Control Stage => stage ??= new PlayStage { DataContext = play };
    public double Begin { get; }
    public bool Finished => play.Finished;
    public IReadOnlyList<RecordedHit> Hits => player.Hits;

    public void Advance(double seconds)
    {
        now = seconds;
        play.Tick();
    }

    public JsonObject Describe() => new() { ["courses"] = new JsonArray(PlayResults.Of(play)) };
    public void Dispose() => play.Media?.Dispose();
}

// A play's results as a report has them: what the judge counted, and the routes it took.
public static class PlayResults
{
    public static JsonObject Of(PlayViewModel play)
    {
        var session = play.Session;
        var routes = new JsonArray();
        foreach (var route in session.BranchHistory) routes.Add(route.ToString());
        return new JsonObject
        {
            ["course"] = play.Chart.Course,
            ["level"] = play.Chart.Level,
            // Every object of the chart (drumrolls and balloons too, every route's), and the notes
            // judged 良/可/不可 on each whole route, Normal, Expert, Master (the game's count).
            ["notes"] = play.Chart.Notes.Count,
            ["routeNotes"] = new JsonArray(ShinuchiScoring.Of(play.Chart).RouteNotes.Select(n => (JsonNode)n).ToArray()),
            ["baseScore"] = session.BaseScore,
            ["kiwami"] = session.KiwamiThreshold,
            ["score"] = session.Score,
            ["good"] = session.Good,
            ["ok"] = session.Ok,
            ["bad"] = session.Bad,
            ["rolls"] = session.Rolls,
            ["maxCombo"] = session.MaxCombo,
            ["combo"] = session.Combo,
            ["adLibGood"] = session.AdLibGood,
            ["adLibOk"] = session.AdLibOk,
            ["minesHit"] = session.MinesHit,
            ["gaugePercent"] = session.GaugePercent,
            ["clear"] = session.IsClear,
            ["branches"] = routes,
            ["forcedRoute"] = session.ForcedBranch?.ToString(),
            ["chartEnd"] = play.Chart.Duration,
        };
    }
}
