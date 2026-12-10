using System.Globalization;
using Avalonia;
using Avalonia.Media;
using OurTaiko;
using OurTaikoEdit.App.Theme;
using UnityEngine;
using Color = Avalonia.Media.Color;

namespace OurTaikoEdit.App.Controls;

// A song's lyrics (LyricTrack, from the chart's LYRICS files) over the play stage, on the music's
// clock: OurTaikoPlay's LyricsView, drawn here with Avalonia. Each shown line is one text: its
// spans keep their sizes, italics and colours, karaoke syllables turn from the secondary to the
// primary colour as they are sung (\kf and word times sweep across the syllable), and the line
// takes its place from \pos / \move or its alignment and margins, lines in the same place stacking
// as in ASS. Border and shadow are the line's own; BorderStyle 3 draws a box behind it. The
// track's canvas is scaled onto the stage's 1920 × 1080.
//
// Not drawn, as in the game: other fonts, bold, rotation, clipping, transforms and drawings. Not
// drawn here only: letter spacing (\fsp, a style's Spacing).
public sealed class LyricsLayer
{
    const double StageWidth = 1920, StageHeight = 1080;

    LyricTrack? track;
    double sx = 1, sy = 1;
    readonly List<LyricLine> shown = new();
    readonly Dictionary<LyricLine, Row> rows = new();
    readonly List<LyricLine> gone = new();
    readonly List<Row> stacked = new();
    readonly Dictionary<int, double> taken = new();
    readonly Typeface face = new(Ui.Font, FontStyle.Normal, FontWeight.Medium);

    sealed class Row
    {
        public required LyricLine Line;
        // The text as it is now (each span in the colour it has at this moment), and with every
        // span sung (drawn over a syllable being swept, up to the sweep's edge).
        public required FormattedText Text;
        public FormattedText? Sung;
        // Each span's place in the text, and the colour state it was last given.
        public required (int Start, int Length)[] Ranges;
        public required int[] State;
        // Each span's syllable's left and right, for a sweep.
        public required (double Left, double Right)[] Sweep;
        public Geometry? Outline;
        public double Width, Height, Border, Shadow;
        public bool Boxed;
        public Rect Box;
    }

    // The lines on screen at the last Draw, in drawing order (tests read them).
    public IReadOnlyList<LyricLine> Shown => shown;

    // The lines at a song time (the music's position, seconds), on the stage's canvas.
    public void Draw(DrawingContext ctx, LyricTrack? lyrics, double time)
    {
        if (!ReferenceEquals(lyrics, track))
        {
            rows.Clear();
            shown.Clear();
            track = lyrics;
            if (track != null) { sx = StageWidth / track.Width; sy = StageHeight / track.Height; }
        }
        if (track == null) return;
        track.Shown(time, shown);
        gone.Clear();
        foreach (var line in rows.Keys) if (!shown.Contains(line)) gone.Add(line);
        foreach (var line in gone) rows.Remove(line);
        foreach (var line in shown) if (!rows.ContainsKey(line)) rows[line] = Take(line);

        // Lines placed by \pos or \move go there; the others take their alignment's place, a later
        // line in the same place going above (bottom) or below (top) the ones already there.
        stacked.Clear();
        foreach (var line in shown) stacked.Add(rows[line]);
        stacked.Sort((a, b) => a.Line.Start != b.Line.Start ? a.Line.Start.CompareTo(b.Line.Start) : a.Line.Order.CompareTo(b.Line.Order));
        taken.Clear();
        var places = new Dictionary<Row, Point>();
        foreach (var row in stacked)
        {
            var line = row.Line;
            var position = line.PositionAt(time);
            double x, y;
            if (position.HasValue) { x = position.Value.x * sx; y = position.Value.y * sy; }
            else
            {
                int h = (line.Alignment - 1) % 3, v = (line.Alignment - 1) / 3;
                x = (h == 0 ? line.MarginL : h == 1 ? (line.MarginL + track.Width - line.MarginR) / 2 : track.Width - line.MarginR) * sx;
                taken.TryGetValue(line.Alignment, out double below);
                y = v == 0 ? (track.Height - line.MarginV) * sy - below
                    : v == 1 ? track.Height / 2 * sy
                    : line.MarginV * sy + below;
                if (v != 1) taken[line.Alignment] = below + row.Height;
            }
            places[row] = new Point(x, y);
        }
        foreach (var line in shown)
        {
            var row = rows[line];
            Draw(ctx, row, places[row], time);
        }
    }

    Row Take(LyricLine line)
    {
        var style = line.Style;
        double fontSize = Math.Max(1, style.FontSize * sy);
        var spans = line.Spans;
        var ranges = new (int, int)[spans.Count];
        var all = new System.Text.StringBuilder();
        for (int s = 0; s < spans.Count; s++)
        {
            ranges[s] = (all.Length, spans[s].Text.Length);
            all.Append(spans[s].Text);
        }
        string text = all.ToString();
        int h = (line.Alignment - 1) % 3, v = (line.Alignment - 1) / 3;
        bool wraps = !line.NoWrap && !line.Position.HasValue;

        FormattedText Make(bool sung)
        {
            var made = new FormattedText(text, CultureInfo.InvariantCulture, FlowDirection.LeftToRight, face, fontSize, Brushes.White);
            for (int s = 0; s < spans.Count; s++)
            {
                var (start, length) = ranges[s];
                if (length == 0) continue;
                var span = spans[s];
                if (Math.Abs(span.FontSize - style.FontSize) > .01f) made.SetFontSize(Math.Max(1, span.FontSize * sy), start, length);
                if (span.Italic) made.SetFontStyle(FontStyle.Italic, start, length);
                if (span.Underline || span.StrikeOut)
                {
                    var decorations = new TextDecorationCollection();
                    if (span.Underline) decorations.AddRange(TextDecorations.Underline);
                    if (span.StrikeOut) decorations.AddRange(TextDecorations.Strikethrough);
                    made.SetTextDecorations(decorations, start, length);
                }
                if (sung) made.SetForegroundBrush(Brush(span.Primary), start, length);
            }
            return made;
        }

        var now = Make(false);
        double width = wraps ? Math.Max(1, (track!.Width - line.MarginL - line.MarginR) * sx) : Math.Ceiling(now.WidthIncludingTrailingWhitespace) + 2;
        var alignment = h == 0 ? TextAlignment.Left : h == 1 ? TextAlignment.Center : TextAlignment.Right;
        void Fit(FormattedText made) { made.MaxTextWidth = width; made.TextAlignment = alignment; }
        Fit(now);
        bool sweeps = false;
        foreach (var span in spans) sweeps |= span.Karaoke == KaraokeKind.Sweep;
        FormattedText? sungText = null;
        if (sweeps) { sungText = Make(true); Fit(sungText); }

        double k = track!.ScaledBorder ? sy : 1;
        bool boxed = style.BorderStyle == 3;
        var row = new Row
        {
            Line = line, Text = now, Sung = sungText, Ranges = ranges,
            State = Enumerable.Repeat(-1, spans.Count).ToArray(),
            Sweep = new (double, double)[spans.Count],
            Width = width, Height = now.Height,
            Border = boxed ? 0 : style.OutlineWidth * k, Shadow = boxed ? 0 : style.Shadow * k, Boxed = boxed,
        };
        if (row.Border > 0 || row.Shadow > 0 || boxed) row.Outline = now.BuildGeometry(default);
        if (boxed && row.Outline != null) row.Box = row.Outline.Bounds.Inflate(style.OutlineWidth * k);

        // Each span's extent; the spans of one swept syllable share theirs.
        for (int s = 0; s < spans.Count; s++)
        {
            double left = double.PositiveInfinity, right = double.NegativeInfinity;
            if (ranges[s].Item2 > 0 && now.BuildHighlightGeometry(default, ranges[s].Item1, ranges[s].Item2) is { } extent)
            {
                left = extent.Bounds.Left;
                right = extent.Bounds.Right;
            }
            row.Sweep[s] = (left, right);
        }
        for (int s = 0; s < spans.Count; s++)
        {
            if (spans[s].Karaoke != KaraokeKind.Sweep) continue;
            int first = s, last = s;
            while (first > 0 && SameSyllable(spans[first - 1], spans[s])) first--;
            while (last + 1 < spans.Count && SameSyllable(spans[last + 1], spans[s])) last++;
            double left = double.PositiveInfinity, right = double.NegativeInfinity;
            for (int i = first; i <= last; i++) { left = Math.Min(left, row.Sweep[i].Left); right = Math.Max(right, row.Sweep[i].Right); }
            for (int i = first; i <= last; i++) row.Sweep[i] = (left, right);
            s = last;
        }
        return row;
    }

    static bool SameSyllable(LyricSpan a, LyricSpan b)
        => a.Karaoke == b.Karaoke && a.KaraokeStart == b.KaraokeStart && a.KaraokeEnd == b.KaraokeEnd;

    // A span's colour state at t (seconds into the line): 0 not sung, 1 sung, 2 being swept.
    static int StateOf(LyricSpan span, double t)
    {
        switch (span.Karaoke)
        {
            case KaraokeKind.None: return 1;
            case KaraokeKind.Sweep:
                if (t >= span.KaraokeEnd) return 1;
                return t < span.KaraokeStart ? 0 : 2;
            default: return t >= span.KaraokeStart ? 1 : 0;
        }
    }

    void Draw(DrawingContext ctx, Row row, Point anchor, double time)
    {
        var line = row.Line;
        var style = line.Style;
        double opacity = line.Opacity(time);
        if (opacity <= 0) return;
        double t = time - line.Start;
        var spans = line.Spans;
        for (int s = 0; s < spans.Count; s++)
        {
            int state = StateOf(spans[s], t);
            if (state == row.State[s]) continue;
            row.State[s] = state;
            if (row.Ranges[s].Length > 0)
                row.Text.SetForegroundBrush(Brush(state == 1 ? spans[s].Primary : spans[s].Secondary), row.Ranges[s].Start, row.Ranges[s].Length);
        }

        // The line's box, its anchor at the place given: left, centre or right; bottom, middle or top.
        int h = (line.Alignment - 1) % 3, v = (line.Alignment - 1) / 3;
        var origin = new Point(-row.Width * h / 2, v == 0 ? -row.Height : v == 1 ? -row.Height / 2 : 0);
        double stretch = style.ScaleY > 0 ? style.ScaleX / style.ScaleY : 1;
        var place = Matrix.CreateTranslation(origin) * Matrix.CreateScale(stretch, 1) * Matrix.CreateTranslation(anchor);
        var bounds = new Rect(-row.Border - 2, -row.Border - 2, row.Width + 2 * row.Border + row.Shadow + 4, row.Height + 2 * row.Border + row.Shadow + 4);
        using (ctx.PushTransform(place))
        using (opacity < 1 ? ctx.PushClip(row.Boxed ? bounds.Union(row.Box) : bounds) : default)
        using (opacity < 1 ? ctx.PushOpacity(opacity) : default)
        {
            if (row.Boxed) ctx.FillRectangle(Brush(style.Outline), row.Box);
            if (row.Outline != null && row.Shadow > 0)
                using (ctx.PushTransform(Matrix.CreateTranslation(row.Shadow, row.Shadow)))
                {
                    var back = Brush(style.Back);
                    ctx.DrawGeometry(back, row.Border > 0 ? new Pen(back, row.Border * 2) { LineJoin = PenLineJoin.Round } : null, row.Outline);
                }
            if (row.Outline != null && row.Border > 0)
                ctx.DrawGeometry(null, new Pen(Brush(style.Outline), row.Border * 2) { LineJoin = PenLineJoin.Round }, row.Outline);
            ctx.DrawText(row.Text, default);
            if (row.Sung == null) return;
            for (int s = 0; s < spans.Count; s++)
            {
                if (row.State[s] != 2) continue;
                var span = spans[s];
                var (left, right) = row.Sweep[s];
                if (!(right > left)) continue;
                double edge = left + (right - left) * Math.Clamp((t - span.KaraokeStart) / (span.KaraokeEnd - span.KaraokeStart), 0, 1);
                using (ctx.PushClip(new Rect(left, 0, edge - left, row.Height)))
                    ctx.DrawText(row.Sung, default);
                // The spans of one syllable share the sweep: it is drawn once.
                while (s + 1 < spans.Count && SameSyllable(spans[s + 1], span)) s++;
            }
        }
    }

    readonly Dictionary<uint, IBrush> brushes = new();

    IBrush Brush(Color32 c)
    {
        uint key = (uint)(c.a << 24 | c.r << 16 | c.g << 8 | c.b);
        if (!brushes.TryGetValue(key, out var brush)) brushes[key] = brush = new SolidColorBrush(Color.FromArgb(c.a, c.r, c.g, c.b)).ToImmutable();
        return brush;
    }
}
