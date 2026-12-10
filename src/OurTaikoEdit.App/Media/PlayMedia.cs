using OurTaiko;
using OurTaikoEdit.Core.Localization;

namespace OurTaikoEdit.App.Media;

// A frame of a movie: BGRA pixels, top row first. Its pixels are the movie's own to use again
// after the next frame is asked for.
public sealed class MovieFrame
{
    public required int Width { get; init; }
    public required int Height { get; init; }
    public required byte[] Pixels { get; init; }
    // The frame's place in the movie (its time × the frames a second).
    public long Index { get; set; }
}

// A chart's background movie (BGMOVIE), asked for frame by frame on the play's clock.
public interface IMovie : IDisposable
{
    // The movie cannot be played (the stage art is shown instead).
    bool Failed { get; }
    // The frame at a time of the movie (seconds), or null when there is none to show: before it
    // starts, or not decoded yet. After its end the last frame stays. `wait`: for a video being
    // exported, the frame is waited for.
    MovieFrame? FrameAt(double seconds, bool wait);
}

// What plays with a chart in the play scene: its lyrics and its background movie, as the game
// shows them.
public sealed class PlayMedia : IDisposable
{
    public LyricTrack? Lyrics { get; init; }
    public IMovie? Movie { get; init; }
    // MOVIEOFFSET: how many seconds after the music starts the movie does.
    public double MovieOffset { get; init; }
    // The lanes' backgrounds' opacity over a movie.
    public double MovieLaneAlpha { get; init; } = PlayMediaSpec.DefaultMovieLaneAlpha;

    public void Dispose() => Movie?.Dispose();
}

// A lyric file as read: its format's extension (".lrc") and its text.
public sealed record LyricFileText(string Extension, string Text);

// A chart's lyric files and movie as they are found, before anything is opened: what a play scene
// is given, and what a copy of the app drawing a video's frames is told (so it is plain data: the
// lyric files' text rather than their paths, for a Web Worker without the project's files).
public sealed record PlayMediaSpec(IReadOnlyList<LyricFileText> Lyrics, string? Movie, double MovieOffset, string? Ffmpeg, double MovieLaneAlpha)
{
    // The game's default (its Settings > Display, 40 %; OpenTaiko's BGAlpha).
    public const double DefaultMovieLaneAlpha = 0.4;

    public static readonly PlayMediaSpec None = new(Array.Empty<LyricFileText>(), null, 0, null, DefaultMovieLaneAlpha);

    // How a movie is opened: (ffmpeg, file, the most rows of pixels wanted). Null where there is
    // no ffmpeg to run (a browser).
    public static Func<string, string, int, IMovie?>? OpenMovie { get; set; } =
        OperatingSystem.IsBrowser() ? null : (ffmpeg, file, maxHeight) => new FfmpegMovie(ffmpeg, file, maxHeight);

    public bool IsEmpty => Lyrics.Count == 0 && Movie == null;

    // What a chart's headers name (LYRICS or LYRICFILE, BGMOVIE, MOVIEOFFSET), looked for beside
    // the chart. `problems`: what was named but cannot be used, to tell the person.
    public static PlayMediaSpec Read(string chartText, string folder, bool lyrics, bool movie, double laneAlpha, string? ffmpeg, List<string> problems)
    {
        var info = SongInfo.Read(chartText);
        var texts = new List<LyricFileText>();
        if (lyrics)
            foreach (string name in info.Lyrics)
            {
                string? path = Beside(folder, name);
                if (path == null) { problems.Add(Loc.F("MediaNotFound", name)); continue; }
                if (!LyricFile.IsLyricFile(path)) { problems.Add(Loc.F("LyricsUnknownFormat", name, string.Join(", ", LyricFile.Extensions))); continue; }
                try { texts.Add(new LyricFileText(Path.GetExtension(path).ToLowerInvariant(), LocalSongScanner.ReadText(File.ReadAllBytes(path)))); }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException) { problems.Add($"{name}: {e.Message}"); }
            }
        string? film = null;
        if (movie && !string.IsNullOrWhiteSpace(info.Movie))
        {
            film = Beside(folder, info.Movie);
            if (film == null) problems.Add(Loc.F("MediaNotFound", info.Movie));
            else if (OpenMovie == null) { film = null; problems.Add(Loc.T("MovieNotHere")); }
            else if (ffmpeg == null) { film = null; problems.Add(Loc.T("MovieNeedsFfmpeg")); }
        }
        return new PlayMediaSpec(texts, film, info.MovieOffset, film == null ? null : ffmpeg, Math.Clamp(laneAlpha, 0, 1));
    }

    // A file a chart names, beside the chart (a TJA writes its files' names with either slash).
    static string? Beside(string folder, string name)
    {
        try
        {
            string path = Path.GetFullPath(Path.Combine(folder, name.Trim().Replace('\\', Path.DirectorySeparatorChar)));
            return File.Exists(path) ? path : null;
        }
        catch (Exception e) when (e is ArgumentException or NotSupportedException or PathTooLongException) { return null; }
    }

    // The lyrics read anew (LyricTrack.Merge changes the lines it is given) and the movie opened;
    // null when the chart has neither. `maxHeight`: the most rows of pixels a movie frame is
    // wanted at.
    public PlayMedia? Open(int maxHeight)
    {
        var tracks = new List<LyricTrack>();
        foreach (var file in Lyrics)
            if (LyricFile.Read(file.Text, file.Extension) is { IsEmpty: false } track) tracks.Add(track);
        var lyrics = tracks.Count == 0 ? null : LyricTrack.Merge(tracks);
        var movie = Movie != null && Ffmpeg != null ? OpenMovie?.Invoke(Ffmpeg, Movie, maxHeight) : null;
        if (lyrics == null && movie == null) return null;
        return new PlayMedia { Lyrics = lyrics, Movie = movie, MovieOffset = MovieOffset, MovieLaneAlpha = MovieLaneAlpha };
    }
}
