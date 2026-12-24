using System.Globalization;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Media;
using Avalonia.Media.Imaging;
using OurTaiko;
using OurTaikoEdit.App.Controls;
using OurTaikoEdit.App.Media;
using OurTaikoEdit.App.Export;
using Avalonia.Platform;
using System.Runtime.InteropServices;
using OurTaikoEdit.App.Theme;
using OurTaikoEdit.App.ViewModels;
using OurTaikoEdit.Core.Localization;

namespace OurTaikoEdit.Mods.CourseVideo;

// The board of the all-courses scene, drawn by hand on a 1920×1080 canvas fitted to the control:
// the song's courses one above another, each on the game's own lane strip (the app's PlayStage,
// which is OurTaikoPlay's Play.Single: the same rectangles, sprite frames and timings, in the
// strip's own pixels), the strips scaled alike in both directions (BoardLayout), and beside them
// a column with the song's title, its tempo, the time and the courses.
//
// Of the game's scene each lane keeps: the lane with the route's and go-go time's tints, the bar
// lines, the notes and their text, the judge and its hit effects, go-go time's fire, the player's
// panel with the course's badge, the drum, the combo and the score, 良／可／不可, the drumroll and
// balloon counters, the balloon, the route's label and the level-up and level-down badge. What
// the game draws outside the strip is brought into it, smaller: 良／可／不可 stands on the judge's
// top edge, the drumroll's fan and the balloon's bubble with their counts lie in the panel's lower
// left, the balloon fits the strip's height, the level badge lies over the drum. Left out: the
// soul gauge and the notes flying to it, the judge counter, the stage art, the dancers.
//
// In three passes over all the lanes, so that a note is never hidden by another lane's
// background: what lies under the notes, the notes (not clipped to their lane: a note that a
// vertical SCROLL or #JPOSSCROLL takes off it is drawn where it is), then what lies over them.
public sealed class CourseBoard : Control, IDisposable
{
    const double BoardWidth = BoardLayout.Width, BoardHeight = BoardLayout.Height;
    // The judge's centre and the lane, in the strip's own pixels (PlayStage's).
    const double JudgeX = 618, JudgeY = 386, LaneLeft = 498, LaneTop = BoardLayout.StripTop, LaneHeight = BoardLayout.StripHeight, StripWidth = BoardLayout.StripWidth;

    readonly CourseShow show;
    FfmpegMovie? movie;
    Bitmap? picture;
    long pictureIndex = -1;
    bool showingMovie;
    // The sheets drawn at the video's own pixels (PixelSprites), when the board is drawn off-screen
    // (a video's frames): the board's units to those pixels, and the strip being drawn's while one
    // is. Null on a window, whose pixels the board does not know: the sheets are drawn as they are.
    readonly PixelSprites sprites = new();
    Matrix? boardToPixels, toPixels;
    readonly List<(ChartNote Note, Point At, double Length)> texts = new();
    readonly Typeface heavy = new(Ui.Font, FontStyle.Normal, FontWeight.Black);
    readonly Typeface bold = new(Ui.Font, FontStyle.Normal, FontWeight.Bold);
    readonly Typeface regular = new(Ui.Font);

    static readonly Color PageColor = Color.Parse("#17110F"), ColumnColor = Color.Parse("#241A17");
    static readonly IBrush Page = new SolidColorBrush(PageColor), Column = new SolidColorBrush(ColumnColor);
    static readonly IBrush ColumnEdge = new SolidColorBrush(Color.Parse("#F65040")), Rule = new SolidColorBrush(Color.Parse("#3B2D28"));
    static readonly IBrush Ink = new SolidColorBrush(Color.Parse("#FFF6EA")), Soft = new SolidColorBrush(Color.Parse("#CDBBAE")), Dim = new SolidColorBrush(Color.Parse("#8E7D72"));
    static readonly IBrush Gold = new SolidColorBrush(Color.Parse("#FFC93C")), Track = new SolidColorBrush(Color.Parse("#3B2D28"));
    static readonly IBrush BarLine = new SolidColorBrush(Color.FromArgb(89, 255, 255, 255));
    static readonly IBrush BranchLine = new SolidColorBrush(Color.FromArgb(204, 255, 204, 51));
    static readonly IBrush EmptyShade = new SolidColorBrush(Color.FromArgb(170, 23, 17, 15));
    // The courses' colours, Easy to Ura.
    static readonly IBrush[] CourseBrush =
    {
        new SolidColorBrush(Color.Parse("#E5482C")), new SolidColorBrush(Color.Parse("#6F9A2F")), new SolidColorBrush(Color.Parse("#34718C")),
        new SolidColorBrush(Color.Parse("#D4267D")), new SolidColorBrush(Color.Parse("#7646D2")),
    };

    public CourseBoard(CourseShow show)
    {
        this.show = show;
        ClipToBounds = true;
        // Bilinear, as the play scene: the sheets are drawn near their own size, and the still
        // parts of the board are kept ready at the video's own pixels (Layers).
        RenderOptions.SetBitmapInterpolationMode(this, BitmapInterpolationMode.LowQuality);
    }

    protected override void OnDetachedFromVisualTree(VisualTreeAttachmentEventArgs e)
    {
        base.OnDetachedFromVisualTree(e);
        Dispose();
    }

    public void Dispose()
    {
        movie?.Dispose();
        movie = null;
        picture?.Dispose();
        picture = null;
        back?.Dispose(); front?.Dispose();
        back = front = null;
    }

    static readonly Rect Board = new(0, 0, BoardWidth, BoardHeight);
    static readonly Rect Band = new(0, LaneTop, StripWidth, LaneHeight);

    BoardLayout Layout => show.Layout;

    // A lane's strip, in its own pixels, onto the board.
    Matrix Strip(int lane) => Matrix.CreateScale(Layout.Scale, Layout.Scale) * Matrix.CreateTranslation(Layout.Left, Layout.Tops[lane] - LaneTop * Layout.Scale);

    public override void Render(DrawingContext ctx)
    {
        var b = Bounds;
        double s = Math.Min(b.Width / BoardWidth, b.Height / BoardHeight);
        if (!(s > 0)) return;
        // The board on whole pixels, so the layers kept at that size are drawn as they are.
        double device = TopLevel.GetTopLevel(this)?.RenderScaling ?? 1;
        var pixels = new PixelSize(Math.Max(1, (int)Math.Round(BoardWidth * s * device)), Math.Max(1, (int)Math.Round(BoardHeight * s * device)));
        double left = Math.Round((b.Width - pixels.Width / device) / 2 * device) / device, top = Math.Round((b.Height - pixels.Height / device) / 2 * device) / device;
        var fit = Matrix.CreateScale(pixels.Width / device / BoardWidth, pixels.Height / device / BoardHeight) * Matrix.CreateTranslation(left, top);
        // Black round the board where the control is not of its shape (a video's frame is).
        if (left > 0 || top > 0 || pixels.Width / device < b.Width || pixels.Height / device < b.Height) ctx.FillRectangle(Brushes.Black, new Rect(b.Size));
        if (back == null || back.PixelSize != pixels)
        {
            back?.Dispose(); front?.Dispose();
            back = Layer(pixels, BoardWidth, DrawBack, opaque: true);
            // The front is the players' panels only: a picture of the board's left part.
            frontWidth = Math.Min(BoardWidth, Math.Ceiling(Layout.Left + LaneLeft * Layout.Scale + 2));
            front = Layer(new PixelSize(Math.Max(1, (int)Math.Ceiling(pixels.Width * frontWidth / BoardWidth)), pixels.Height), frontWidth, DrawFront, opaque: false);
        }
        boardToPixels = TopLevel.GetTopLevel(this) == null ? fit : null;
        using (ctx.PushTransform(fit))
        using (ctx.PushClip(Board))
            Draw(ctx);
    }

    // ---- What stands still, drawn once into a picture of the board at the video's pixels and
    // then drawn as one image a frame: the page, the column's words and the lanes' backgrounds
    // (back), and the players' panels with the courses' badges (front).
    Bitmap? back, front;
    double frontWidth = BoardWidth;
    Rect FrontRect => new(0, 0, frontWidth, BoardHeight);

    // `width`: how much of the board's width the picture is of. An opaque one (the back) is drawn
    // as a plain copy, without blending each of its pixels.
    static Bitmap Layer(PixelSize pixels, double width, Action<DrawingContext> draw, bool opaque)
    {
        var layer = new RenderTargetBitmap(pixels);
        using (var ctx = layer.CreateDrawingContext())
        using (ctx.PushRenderOptions(new RenderOptions { BitmapInterpolationMode = BitmapInterpolationMode.HighQuality }))
        using (ctx.PushTransform(Matrix.CreateScale(pixels.Width / width, pixels.Height / BoardHeight)))
            draw(ctx);
        if (!opaque) return PlaySprites.Freeze(layer);
        using (layer)
        {
            var size = layer.PixelSize;
            int stride = size.Width * 4, bytes = stride * size.Height;
            IntPtr copy = System.Runtime.InteropServices.Marshal.AllocHGlobal(bytes);
            try
            {
                layer.CopyPixels(new PixelRect(size), copy, bytes, stride);
                return new Bitmap(layer.Format ?? Avalonia.Platform.PixelFormats.Bgra8888, Avalonia.Platform.AlphaFormat.Opaque, copy, size, new Vector(96, 96), stride);
            }
            finally { System.Runtime.InteropServices.Marshal.FreeHGlobal(copy); }
        }
    }

    void DrawBack(DrawingContext ctx)
    {
        ctx.FillRectangle(Page, Board);
        for (int i = 0; i < show.Lanes.Count; i++)
            using (ctx.PushTransform(Strip(i)))
            {
                Image(ctx, "lane/lane_background", LaneLeft, LaneTop, StripWidth - LaneLeft, LaneHeight);
                if (show.Lanes[i].Play == null)
                {
                    // An empty lane of the five: the lane dimmed, and why.
                    ctx.FillRectangle(EmptyShade, new Rect(LaneLeft, LaneTop, StripWidth - LaneLeft, LaneHeight));
                    var words = Words(Loc.T("CourseVideoNoCourse"), bold, 44, Dim);
                    ctx.DrawText(words, new Point(LaneLeft + (StripWidth - LaneLeft - words.Width) / 2, LaneTop + (LaneHeight - words.Height) / 2));
                }
            }
        if (Layout.Info) DrawColumn(ctx);
    }

    // What lies over the notes and under the drum.
    void DrawFront(DrawingContext ctx)
    {
        for (int i = 0; i < show.Lanes.Count; i++)
            using (ctx.PushTransform(Strip(i)))
            {
                var lane = show.Lanes[i];
                Image(ctx, "lane/1p_lane_cover", 0, LaneTop, LaneLeft, LaneHeight);
                Frame(ctx, "lane/lane_difficulty", new Rect(0, 96 * (int)lane.Course.Difficulty, 132, 96), new Rect(29, 346, 132, 96));
                if (lane.Play == null) ctx.FillRectangle(EmptyShade, new Rect(0, LaneTop, LaneLeft, LaneHeight));
                else Image(ctx, "lane/lane_score_cover", 0, 288, 304, 52);
            }
    }

    // ---- The column beside the lanes: the song, then (from the bottom up) the courses, the time
    // and the tempo. The words that stand still are in the back layer; the tempo, the time and
    // its bar are drawn each frame (DrawLive).
    const double ColumnPad = 26, RowHeight = 50, ColumnBottom = 36;
    double ColumnLeft => BoardWidth - BoardLayout.InfoWidth;
    double ListTop => BoardHeight - ColumnBottom - show.Lanes.Count * RowHeight;
    double TimeTop => ListTop - 96;
    double TempoTop => TimeTop - 104;

    FormattedText Words(string text, Typeface face, double size, IBrush brush, double width = 0, int lines = 1)
    {
        var words = new FormattedText(text, CultureInfo.InvariantCulture, FlowDirection.LeftToRight, face, size, brush);
        if (width > 0)
        {
            words.MaxTextWidth = width;
            words.MaxLineCount = lines;
            words.Trimming = TextTrimming.CharacterEllipsis;
        }
        return words;
    }

    void DrawColumn(DrawingContext ctx)
    {
        double x0 = ColumnLeft, x = x0 + ColumnPad, width = BoardLayout.InfoWidth - 2 * ColumnPad;
        ctx.FillRectangle(Column, new Rect(x0, 0, BoardLayout.InfoWidth, BoardHeight));
        ctx.FillRectangle(ColumnEdge, new Rect(x0, 0, 4, BoardHeight));

        double y = 40;
        ctx.DrawText(Words(Loc.T("CourseVideoAutoTag"), bold, 17, Dim), new Point(x, y));
        y += 40;
        // The title as large as lets it be read whole: smaller when it would not fit its lines.
        double room = TempoTop - 28 - y;
        string title = show.Title.Trim(), subtitle = show.Subtitle.TrimStart('-', '+').Trim();
        var name = Words(title, heavy, 42, Ink, width, 4);
        foreach (double size in new[] { 42.0, 36, 30, 26 })
        {
            name = Words(title, heavy, size, Ink, width, 5);
            var whole = Words(title, heavy, size, Ink, width, 40);
            if (whole.Height <= name.Height + 0.5 && name.Height <= room * 0.6) break;
        }
        if (title.Length > 0)
        {
            ctx.DrawText(name, new Point(x, y));
            y += name.Height + 10;
        }
        if (show.OtherTitle.Length > 0)
        {
            var other = Words(show.OtherTitle, bold, 22, Soft, width, 2);
            ctx.DrawText(other, new Point(x, y));
            y += other.Height + 14;
        }
        else y += 6;
        if (subtitle.Length > 0 && TempoTop - 28 - y > 30)
        {
            int lines = Math.Clamp((int)((TempoTop - 28 - y) / 29), 1, 8);
            ctx.DrawText(Words(subtitle, regular, 21, Soft, width, lines), new Point(x, y));
        }

        ctx.FillRectangle(Rule, new Rect(x, TempoTop - 14, width, 2));
        ctx.DrawText(Words("BPM", bold, 17, Dim), new Point(x, TempoTop));
        ctx.FillRectangle(Rule, new Rect(x, ListTop - 14, width, 2));

        for (int i = 0; i < show.Lanes.Count; i++)
        {
            var lane = show.Lanes[i];
            double top = ListTop + i * RowHeight;
            var chip = new Rect(x, top + 7, 112, 36);
            ctx.DrawRectangle(lane.Play == null ? Track : CourseBrush[(int)lane.Course.Difficulty], null, chip, 8, 8);
            var course = Words(SongCourse.Shown(lane.Course.Difficulty), bold, lane.Course.Difficulty == Difficulty.Ura && Loc.Instance.Language != "zh" ? 15 : 19, lane.Play == null ? Dim : Ink);
            ctx.DrawText(course, new Point(chip.X + (chip.Width - course.Width) / 2, chip.Y + (chip.Height - course.Height) / 2));
            if (lane.Play is not { } play)
            {
                ctx.DrawText(Words("—", bold, 22, Dim), new Point(chip.Right + 16, top + 11));
                continue;
            }
            var star = Words("★", bold, 20, Gold);
            ctx.DrawText(star, new Point(chip.Right + 14, top + 25 - star.Height / 2));
            var level = Words(lane.Course.Level.ToString(CultureInfo.InvariantCulture), heavy, 24, Ink);
            ctx.DrawText(level, new Point(chip.Right + 14 + star.Width + 5, top + 25 - level.Height / 2));
            // The notes of the course's fullest route (its largest combo).
            int count = ShinuchiScoring.Of(play.Chart).RouteNotes.Max();
            var notes = Words(Loc.F("CourseVideoNotes", count), regular, 16, Soft);
            ctx.DrawText(notes, new Point(x + width - notes.Width, top + 25 - notes.Height / 2));
        }
    }

    static string Clock(double seconds)
    {
        int whole = (int)Math.Floor(Math.Max(0, seconds));
        return $"{whole / 60}:{whole % 60:00}";
    }

    void DrawLive(DrawingContext ctx)
    {
        double x = ColumnLeft + ColumnPad, width = BoardLayout.InfoWidth - 2 * ColumnPad;
        // The tempo of the top course now (the courses of a song share their tempo changes).
        if (show.Lanes.FirstOrDefault(l => l.Play != null)?.Play is { } play)
        {
            double bpm = play.Session.BpmAt(play.Time);
            ctx.DrawText(Words(bpm.ToString(Math.Abs(bpm - Math.Round(bpm)) < 0.005 ? "0" : "0.##", CultureInfo.InvariantCulture), heavy, 52, Ink), new Point(x, TempoTop + 20));
        }
        double length = show.End - show.Begin, at = Math.Clamp(show.Time - show.Begin, 0, length);
        ctx.DrawText(Words(Clock(at), heavy, 30, Ink), new Point(x, TimeTop));
        var whole = Words(Clock(length), bold, 20, Dim);
        ctx.DrawText(whole, new Point(x + width - whole.Width, TimeTop + 10));
        ctx.DrawRectangle(Track, null, new Rect(x, TimeTop + 50, width, 8), 4, 4);
        if (length > 0 && at > 0) ctx.DrawRectangle(ColumnEdge, null, new Rect(x, TimeTop + 50, Math.Max(8, width * at / length), 8), 4, 4);
    }

    // ---- A frame.

    // One decoder per board, on the song clock. YUV bands and all lanes reuse this bitmap.
    bool DrawBackground(DrawingContext ctx, CourseBackground spec)
    {
        movie ??= new FfmpegMovie(spec.Ffmpeg, spec.File, back!.PixelSize.Height, strict: true);
        var frame = movie.FrameAt(show.Time - spec.Offset, wait: true);
        if (movie.Failed) throw new VideoExportException($"Background decode failed: {spec.File}: {movie.Error}");
        if (frame == null) return false;
        if (picture == null || frame.Index != pictureIndex)
        {
            picture?.Dispose();
            var pin = GCHandle.Alloc(frame.Pixels, GCHandleType.Pinned);
            try
            {
                picture = new Bitmap(PixelFormats.Bgra8888, AlphaFormat.Opaque, pin.AddrOfPinnedObject(),
                    new PixelSize(frame.Width, frame.Height), new Vector(96, 96), frame.Width * 4);
            }
            finally { pin.Free(); }
            pictureIndex = frame.Index;
        }
        ctx.FillRectangle(Page, Board);
        double scale = Math.Min(Layout.LanesWidth / frame.Width, BoardHeight / frame.Height);
        double width = frame.Width * scale, height = frame.Height * scale;
        ctx.DrawImage(picture, new Rect((Layout.LanesWidth - width) / 2, (BoardHeight - height) / 2, width, height));
        // Reuse the static layer for the column and placeholders only. Notes stay opaque.
        if (Layout.Info)
            using (ctx.PushClip(new Rect(ColumnLeft, 0, BoardLayout.InfoWidth, BoardHeight))) ctx.DrawImage(back!, Board);
        for (int i = 0; i < show.Lanes.Count; i++)
            if (show.Lanes[i].Play == null)
                using (ctx.PushClip(new Rect(Layout.Left, Layout.Tops[i], StripWidth * Layout.Scale, Layout.LaneHeight)))
                    ctx.DrawImage(back!, Board);
        return true;
    }

    void Draw(DrawingContext ctx)
    {
        showingMovie = show.Background is { } spec && DrawBackground(ctx, spec);
        if (!showingMovie)
        {
            if (back != null) ctx.DrawImage(back, Board);
            else DrawBack(ctx);
        }
        // The lanes, clipped to their side of the board (the column is not theirs).
        using (ctx.PushClip(new Rect(0, 0, Layout.LanesWidth, BoardHeight)))
        {
            for (int i = 0; i < show.Lanes.Count; i++)
                if (show.Lanes[i].Play is { } play)
                    using (ctx.PushTransform(Strip(i)))
                    {
                        toPixels = StripToPixels(i);
                        DrawUnder(ctx, play);
                    }
            for (int i = 0; i < show.Lanes.Count; i++)
                if (show.Lanes[i].Play is { } play)
                    using (ctx.PushTransform(Strip(i)))
                    {
                        toPixels = StripToPixels(i);
                        DrawNotes(ctx, show.Lanes[i], play);
                    }
            toPixels = null;
            if (front != null) ctx.DrawImage(front, FrontRect);
            else DrawFront(ctx);
            for (int i = 0; i < show.Lanes.Count; i++)
                if (show.Lanes[i].Play is { } play)
                    using (ctx.PushTransform(Strip(i)))
                    {
                        toPixels = StripToPixels(i);
                        DrawOver(ctx, play);
                    }
            toPixels = null;
        }
        if (Layout.Info) DrawLive(ctx);
    }

    Matrix? StripToPixels(int lane) => boardToPixels is { } board ? Strip(lane) * board : null;

    // The strip's band, grown to where #JPOSSCROLL has taken the judge: what follows the judge is
    // clipped to it, so it stays in its lane and still goes where the judge goes.
    static Rect JudgeBand(double shiftY) => new(0, LaneTop + Math.Min(0, shiftY), StripWidth, LaneHeight + Math.Abs(shiftY));

    // Under the notes: the lane under #LANE_ALPHA with the route's and go-go time's tints, the
    // route's label, the judge, go-go time's fire and the face a 良 or 可 lights.
    void DrawUnder(DrawingContext ctx, PlayViewModel p)
    {
        var session = p.Session;
        var chart = p.Chart;
        double now = p.Time;
        var shift = JudgeShift.At(chart.JudgeMoves, now);
        double jx = JudgeX + shift.X, jy = JudgeY + shift.Y;
        var gogo = session.GogoStateAt(now);
        double laneAlpha = Math.Clamp(session.LaneAlphaAt(now), 0, 1);
        using (ctx.PushClip(Band))
        {
            // (The lane's background is in the back layer: faded, the page shows through it.)
            if (showingMovie)
            {
                laneAlpha *= show.Background!.LaneOpacity;
                Image(ctx, "lane/lane_background", LaneLeft, LaneTop, StripWidth - LaneLeft, LaneHeight, laneAlpha);
            }
            else if (laneAlpha < 1) ctx.FillRectangle(new SolidColorBrush(PageColor, 1 - laneAlpha), new Rect(LaneLeft - 2, LaneTop, StripWidth - LaneLeft + 2, LaneHeight));
            if (chart.Branches.Count > 0 && p.LaneRoute != BranchRoute.Normal)
            {
                string tint = p.LaneRoute == BranchRoute.Expert ? "branch/expert_bg" : "branch/master_bg";
                double shown = Ramp(now - p.LaneRouteAt, 0.1, 0.1665) * laneAlpha;
                if (shown >= 1) Put(ctx, PlaySprites.Faded(tint, 0.5), null, new Rect(LaneLeft, 283, 1422, 200), steady: true);
                else Image(ctx, tint, LaneLeft, 283, 1422, 200, 0.5 * shown);
            }
            if (gogo.Active)
            {
                double h = 195 * Math.Clamp((now - gogo.StartedAt) / 0.133, 0, 1);
                if (laneAlpha >= 1) Put(ctx, PlaySprites.Faded("gogo_time/lane_effect", 0.5), null, new Rect(496, 385.5 - h / 2, 1424, h), steady: h >= 195);
                else Image(ctx, "gogo_time/lane_effect", 496, 385.5 - h / 2, 1424, h, 0.5 * laneAlpha);
            }
            if (chart.Branches.Count > 0)
            {
                // The route's label at the lane's right end.
                double age = now - p.LaneRouteAt;
                string name = p.LaneRoute switch { BranchRoute.Expert => "branch/expert", BranchRoute.Master => "branch/master", _ => "branch/normal" };
                Image(ctx, name, 1606.5, 340.5, 264, 84, double.IsInfinity(age) ? 1 : Ramp(age, 0.1, 0.233));
            }
        }
        using (ctx.PushClip(JudgeBand(shift.Y)))
        {
            Image(ctx, "lane/lane_hit_circle", jx - 108, jy - 108, 216, 216);
            if (gogo.Active)
            {
                // Go-go time's fire at the judge: it bursts in large and settles (cut to the lane).
                double age = now - gogo.StartedAt;
                double scale = age < 0.0667 ? 3.474 : 3.474 + (1.351 - 3.474) * Math.Clamp((age - 0.0667) / (0.333 - 0.0667), 0, 1);
                int frame = (int)Math.Floor(Math.Max(0, age) / 0.0333) % 8;
                double size = 440 * scale;
                Put(ctx, PlaySprites.Faded("gogo_time/fire", 0.699), new Rect(440 * (frame % 4), 440 * (frame / 4), 440, 440), new Rect(jx + 8 - size / 2, jy - 1 - size / 2, size, size));
            }
            double struck = now - p.StruckAt;
            if (p.Struck is Judgment.Good or Judgment.Ok && struck is >= 0 and < 0.35)
                Image(ctx, "hit_effect/hit_effect_" + HitEffect(p), jx - 108, jy - 108, 216, 216,
                    struck < 0.0667 ? 0.5 + 0.5 * struck / 0.0667 : struck < 0.2833 ? 1 : 1 - 0.5 * (struck - 0.2833) / 0.0667);
        }
    }

    static string HitEffect(PlayViewModel p) => (p.Struck == Judgment.Ok ? "ok" : "good") + (p.StruckBig ? "_big" : "");

    // NoteLaneRenderer, as the play scene draws it: only a hit takes a note off the lane; a missed
    // note, a drumroll and a mine left alone scroll on under the player's panel. Later notes under
    // earlier ones, the notes' text over them all.
    void DrawNotes(DrawingContext ctx, CourseLane lane, PlayViewModel p)
    {
        var session = p.Session;
        var chart = p.Chart;
        var clocks = lane.Clocks!;
        double now = p.Time;
        var shift = JudgeShift.At(chart.JudgeMoves, now);
        double jx = JudgeX + shift.X, jy = JudgeY + shift.Y;
        const double travel = NoteScroll.MeasureWidth;
        foreach (var bar in chart.Bars)
        {
            if (!bar.Display || !session.IsShown(bar)) continue;
            var d = NoteScroll.Distance(bar, now, clocks, travel);
            double x = jx + d.X, y = jy + d.Y;
            if (x < 300 || x > StripWidth + 6) continue;
            double w = bar.IsBranchStart ? 6 : 3;
            ctx.FillRectangle(bar.IsBranchStart ? BranchLine : BarLine, new Rect(x - w / 2, y - 96, w, 200));
        }
        int expression = session.NoteExpressionFrame(now);
        int balloon = BalloonShown(p, now) ? p.Balloon : -1;
        texts.Clear();
        Action<IImage, Rect, Rect>? draw = toPixels == null ? null : (image, source, at) => Put(ctx, image, source, at);
        foreach (int i in lane.Ranges!.BackToFront(now, 300 - jx, StripWidth - jx + 96))
        {
            var n = chart.Notes[i];
            if (n.IsAdLib || !n.Display || !NoteScroll.Appeared(n, now) || !session.IsShown(n)) continue;
            bool scrollsOn = n.IsDrumroll || n.IsMine && !session.Exploded[i];
            if (!(scrollsOn || session.Missed[i] || !session.Resolved[i])) continue;
            if (session.KusudamaOf(i) is { Hits: > 0 }) continue;
            var d = NoteScroll.Distance(n, now, clocks, travel);
            double hx = jx + d.X, hy = jy + d.Y;
            if (n.IsBalloon && now >= n.Time) (hx, hy) = (jx, jy);
            if (hx - 96 > StripWidth) continue;
            double length = 0, rise = 0;
            if (n.IsDrumroll)
            {
                var t = NoteScroll.TailDistance(n, now, clocks, travel);
                length = jx + t.X - hx;
                rise = jy + t.Y - hy;
            }
            if (Math.Max(hx, hx + length) < 300) continue;
            var head = new Point(hx, hy);
            if (n.IsDrumroll) LaneView.DrawRoll(ctx, n.Kind == NoteKind.BigRoll, head, length, rise, 1);
            LaneView.DrawNote(ctx, n.Kind, head, 1, balloonTail: balloon != i, expression, draw);
            if (balloon != i && n.Moji >= 0) texts.Add((n, new Point(hx, hy + 123), length));
        }
        foreach (var (n, at, length) in texts) LaneView.DrawMoji(ctx, n, at, length, 1, draw);
    }

    // Over the notes and the player's panel: the hit's ring, the drum and its flashes, the combo,
    // 良／可／不可, the score, the counters, the level badge and the balloon.
    void DrawOver(DrawingContext ctx, PlayViewModel p)
    {
        var session = p.Session;
        double now = p.Time;
        var shift = JudgeShift.At(p.Chart.JudgeMoves, now);
        double jx = JudgeX + shift.X, jy = JudgeY + shift.Y;
        var judgeBand = JudgeBand(shift.Y);
        double struck = now - p.StruckAt;
        if (p.Struck is Judgment.Good or Judgment.Ok && struck is >= 0 and < 0.2)
        {
            int frame = struck < 0.0545 ? 0 : struck < 0.0727 ? 1 : struck < 0.0909 ? 2 : 3;
            using (ctx.PushClip(judgeBand))
                Frame(ctx, "hit_effect/outer_" + HitEffect(p), new Rect(336 * frame, 0, 336, 336), new Rect(jx - 168, jy - 168, 336, 336),
                    struck < 0.1667 ? 1 : 1 - (struck - 0.1667) / 0.0333);
        }
        using (ctx.PushClip(Band))
        {
            Image(ctx, "lane/drum", 262, 258, 276, 304);
            for (int i = 0; i < 4; i++)
                if (now - p.FlashedAt[i] is >= 0 and < 0.12) Image(ctx, Flashes[i], 262, 258, 276, 304);
            DrawCombo(ctx, session.Combo, now - p.ComboAt);
            // The score, right-aligned, stretched by each hit that adds to it.
            double scoreStretch = p.Struck != Judgment.Bad ? Stretch(now - p.StruckAt) : 0;
            string score = session.Score.ToString(CultureInfo.InvariantCulture);
            for (int i = 0; i < score.Length; i++)
                Frame(ctx, "lane/score_number", new Rect(56 * (score[i] - '0'), 0, 56, 64), new Rect(255 - 30 * score.Length + 30 * i, 281.5 - scoreStretch, 56, 64 + scoreStretch));
            DrawRollCounter(ctx, p, now);
            DrawBalloonCounter(ctx, p, now);
            DrawLevel(ctx, p, now);
        }
        using (ctx.PushClip(judgeBand))
        {
            // 良／可／不可 on the judge's top edge, for a press: it stands a quarter of a second,
            // stretched as it comes (the game's, at seven tenths, above the lane there).
            double said = now - p.JudgedAt;
            if (p.Judged is Judgment.Good or Judgment.Ok or Judgment.Bad && said is >= 0 and < 0.25)
            {
                double h = (80 + Stretch(said)) * JudgeWords;
                Image(ctx, p.Judged == Judgment.Good ? "hit_effect/judge_good" : p.Judged == Judgment.Ok ? "hit_effect/judge_ok" : "hit_effect/judge_bad",
                    jx - 72 * JudgeWords, jy - 52 - h, 144 * JudgeWords, h);
            }
            DrawBalloon(ctx, p, now, jx, shift.Y);
        }
    }

    static readonly string[] Flashes = { "lane/drum_don_l", "lane/drum_don_r", "lane/drum_kat_l", "lane/drum_kat_r" };
    // How large what the game draws outside the strip is drawn inside it.
    const double JudgeWords = 0.7, Fan = 0.5, Bubble = 0.47, BalloonSize = 0.72, LevelBadge = 0.72;

    // ComboView: from 10, white; from 50, silver; from 100, gold. The digits stand on their feet
    // and stretch up at each new one.
    void DrawCombo(DrawingContext ctx, int combo, double age)
    {
        if (combo < 10) return;
        string sheet = combo >= 100 ? "combo/counter_gold" : combo >= 50 ? "combo/counter_100" : "combo/counter";
        string digits = combo.ToString(CultureInfo.InvariantCulture);
        double stretch = Stretch(age);
        for (int i = 0; i < digits.Length; i++)
            Frame(ctx, sheet, new Rect(64 * (digits[i] - '0'), 0, 64, 80), new Rect(401 - 26 * digits.Length + 52 * i - 6, 334 - stretch, 64, 80 + stretch));
        Image(ctx, combo >= 100 ? "combo/combo_100_ja" : "combo/combo_ja", 320, 412, 160, 40);
    }

    // DrumrollCounterView: the fan with the hits so far, two and a half seconds after the last
    // hit; in the panel's lower left (the game's stands above the drum, outside the strip).
    void DrawRollCounter(DrawingContext ctx, PlayViewModel p, double now)
    {
        double age = now - p.RollHitAt;
        if (p.Roll < 0 || !(age >= 0 && age < 2.698)) return;
        double alpha = age < 2.532 ? 1 : 1 - (age - 2.532) / 0.166;
        const double x = 14, y = 414;
        Image(ctx, "drumroll_counter/bubble", x, y, 464 * Fan, 272 * Fan, alpha);
        string digits = p.RollHits.ToString(CultureInfo.InvariantCulture);
        double stretch = Stretch(age);
        for (int i = 0; i < digits.Length; i++)
            Frame(ctx, "drumroll_counter/counter", new Rect(96 * (digits[i] - '0'), 0, 96, 112),
                new Rect(x + (224 - 40 * digits.Length + 80 * i) * Fan, y + (56 - stretch) * Fan, 96 * Fan, (112 + stretch) * Fan), alpha);
    }

    static bool BalloonShown(PlayViewModel p, double now)
    {
        if (p.Balloon < 0) return false;
        var note = p.Chart.Notes[p.Balloon];
        return now >= note.Time && (!p.Session.Resolved[p.Balloon] ? now <= note.EndTime : p.BalloonLeft == 0 && now - p.BalloonPoppedAt < 0.166);
    }

    static double BalloonAlpha(PlayViewModel p, double now) => p.BalloonLeft == 0 ? Math.Clamp(1 - (now - p.BalloonPoppedAt) / 0.166, 0, 1) : 1;

    // BalloonCounterView's bubble with the hits left, where the drumroll's fan lies.
    void DrawBalloonCounter(DrawingContext ctx, PlayViewModel p, double now)
    {
        if (!BalloonShown(p, now)) return;
        double alpha = BalloonAlpha(p, now);
        const double x = 64, y = 418;
        Image(ctx, "balloon/bubble", x, y, 280 * Bubble, 256 * Bubble, alpha);
        string digits = p.BalloonLeft.ToString(CultureInfo.InvariantCulture);
        double stretch = Stretch(now - p.BalloonHitAt) * 90 / 112;
        for (int i = 0; i < digits.Length; i++)
            Frame(ctx, "drumroll_counter/counter", new Rect(96 * (digits[i] - '0'), 0, 96, 112),
                new Rect(x + (134 - 32 * digits.Length + 64 * i) * Bubble, y + (73 - stretch) * Bubble, 77 * Bubble, (90 + stretch) * Bubble), alpha);
    }

    // BalloonCounterView's balloon swelling beside the judge, as high as the strip.
    void DrawBalloon(DrawingContext ctx, PlayViewModel p, double now, double jx, double dy)
    {
        if (!BalloonShown(p, now)) return;
        var note = p.Chart.Notes[p.Balloon];
        bool popped = p.BalloonLeft == 0;
        int total = Math.Max(1, p.Session.KusudamaOf(p.Balloon)?.Required ?? note.BalloonHits);
        int[] swelling = { 0, 2, 3, 4, 5, 6 };
        int frame = popped ? 7 : swelling[Math.Min(5, (total - p.BalloonLeft) * 6 / total)];
        double w = 384 * BalloonSize, h = 360 * BalloonSize;
        Frame(ctx, "balloon/pop", new Rect(384 * (frame % 3), 360 * (frame / 3), 384, 360),
            new Rect(jx + 27 * BalloonSize, LaneTop + (LaneHeight - h) / 2 + dy, w, h), BalloonAlpha(p, now));
    }

    // The level-up or level-down badge of a route change, over the drum.
    void DrawLevel(DrawingContext ctx, PlayViewModel p, double now)
    {
        if (p.Chart.Branches.Count == 0) return;
        double age = now - p.LaneRouteAt;
        if (!(age >= 0 && age < 1.392)) return;
        double scale = (age < 0.116 ? 1 + 0.2 * age / 0.116 : age < 0.232 ? 1.2 - 0.2 * (age - 0.116) / 0.116 : 1) * LevelBadge;
        double alpha = age < 0.116 ? age / 0.116 : age < 1.276 ? 1 : 1 - (age - 1.276) / 0.116;
        Image(ctx, p.LaneRoute > p.LaneRouteBefore ? "branch/level_up" : "branch/level_down", 400 - 132 * scale, 314 - 42 * scale, 264 * scale, 84 * scale, alpha);
    }

    // TextStretch.anim: how many pixels taller a counter stands, by the time since it changed.
    static double Stretch(double seconds)
    {
        double ms = seconds * 1000;
        if (!(ms >= 0) || ms >= 166) return 0;
        if (ms < 50) return 2 + 0.2 * ms;
        return 10 - 2 * Math.Floor((ms - 50) / 16.6);
    }

    // 0 before `from`, 1 after `to` (seconds), linear between.
    static double Ramp(double age, double from, double to) => double.IsNaN(age) ? 1 : Math.Clamp((age - from) / (to - from), 0, 1);

    void Image(DrawingContext ctx, string name, double x, double y, double w, double h, double opacity = 1)
    {
        if (opacity <= 0 || w <= 0 || h <= 0) return;
        var bitmap = PlaySprites.Get(name);
        // (An opacity is an off-screen layer as large as what may be drawn: the clip keeps it small.)
        using (opacity < 1 ? ctx.PushClip(new Rect(x, y, w, h)) : default)
        using (opacity < 1 ? ctx.PushOpacity(opacity) : default)
            Put(ctx, bitmap, new Rect(bitmap.Size), new Rect(x, y, w, h));
    }

    // A frame of a sheet, its rectangle measured from the sheet's top left.
    void Frame(DrawingContext ctx, string name, Rect source, Rect at, double opacity = 1)
    {
        if (opacity <= 0 || at.Width <= 0 || at.Height <= 0) return;
        using (opacity < 1 ? ctx.PushClip(at) : default)
        using (opacity < 1 ? ctx.PushOpacity(opacity) : default)
            Put(ctx, PlaySprites.Get(name), source, at);
    }

    // A sheet (`source` of it, or all of it) drawn into `at`: at the video's own pixels where the
    // board knows them (PixelSprites), else as it is. `steady`: a large one shown at this size
    // for long (PixelSprites keeps only small ones otherwise).
    void Put(DrawingContext ctx, IImage image, Rect? source, Rect at, bool steady = false)
    {
        var from = source ?? new Rect(image.Size);
        if (toPixels is { } pixels && sprites.Draw(ctx, pixels, image, from, at, steady)) return;
        ctx.DrawImage(image, from, at);
    }
}
