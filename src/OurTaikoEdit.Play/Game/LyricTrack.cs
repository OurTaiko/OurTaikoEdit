using System;
using System.Collections.Generic;
using UnityEngine;

namespace OurTaiko
{
    // How a span of a karaoke line turns from its secondary colour to its primary one (ASS \k, \kf,
    // \ko; enhanced LRC and WebVTT word times are Fill).
    public enum KaraokeKind { None, Fill, Sweep, Outline }

    // An ASS style, or the one the timed-text formats (LRC, SRT, WebVTT) are drawn in. Sizes and
    // margins are in the track's own pixels (LyricTrack.Width × Height).
    public sealed class LyricStyle
    {
        public string Name = "Default";
        public float FontSize = 56;
        // Primary: the text, and a karaoke syllable once sung; Secondary: a syllable not yet sung;
        // Outline: the border; Back: the shadow, or the box of BorderStyle 3.
        public Color32 Primary = new Color32(255, 255, 255, 255);
        public Color32 Secondary = new Color32(176, 196, 230, 255);
        public Color32 Outline = new Color32(0, 64, 200, 255);
        public Color32 Back = new Color32(0, 0, 0, 128);
        public bool Bold, Italic, Underline, StrikeOut;
        public float ScaleX = 100, ScaleY = 100, Spacing;
        // 1: outline and shadow; 3: an opaque box behind the text.
        public int BorderStyle = 1;
        public float OutlineWidth = 4, Shadow;
        // Numpad alignment: 1–3 bottom, 4–6 middle, 7–9 top; left, centre, right.
        public int Alignment = 2;
        public float MarginL = 40, MarginR = 40, MarginV = 48;

        public LyricStyle Clone() => (LyricStyle)MemberwiseClone();
    }

    // A run of a line drawn the same way, with the karaoke timing of the syllable it belongs to.
    public sealed class LyricSpan
    {
        // The text, with '\n' for a forced line break.
        public string Text = "";
        public Color32 Primary, Secondary;
        public float FontSize, Spacing;
        public bool Italic, Underline, StrikeOut;
        public KaraokeKind Karaoke;
        // The syllable's start and end, seconds after the line's start.
        public double KaraokeStart, KaraokeEnd;
    }

    // One subtitle event: its time, where it goes and its spans. Outline, shadow and box are the
    // line's, from its style and the first override that sets them (a TMP text has one outline).
    public sealed class LyricLine
    {
        // Seconds from the audio's start.
        public double Start, End;
        public int Layer;
        // The order the file wrote it in: the later of two lines in the same place goes above.
        public int Order;
        public LyricStyle Style;
        public int Alignment;
        public float MarginL, MarginR, MarginV;
        // \pos, or \move's start and end (track pixels) with its times (seconds after Start;
        // MoveEnd 0: the whole line).
        public Vector2? Position;
        public Vector2 MoveTo;
        public bool Moves;
        public double MoveStart, MoveEnd;
        // \fad in and out (seconds), or \fade's alphas (0 opaque … 255 clear) and times.
        public double FadeIn, FadeOut;
        public int[] FadeAlphas;
        public double[] FadeTimes;
        // WrapStyle 2 or a timed-text line: no automatic wrapping.
        public bool NoWrap;
        public readonly List<LyricSpan> Spans = new List<LyricSpan>();

        public string Text
        {
            get
            {
                var text = new System.Text.StringBuilder();
                foreach (var span in Spans) text.Append(span.Text);
                return text.ToString();
            }
        }

        public bool IsShownAt(double time) => time >= Start && time < End;

        // The line's opacity at a time (its fades), 0–1.
        public float Opacity(double time)
        {
            double t = time - Start, length = End - Start;
            if (FadeAlphas != null)
            {
                int a;
                if (t < FadeTimes[0]) a = FadeAlphas[0];
                else if (t < FadeTimes[1]) a = Lerp(FadeAlphas[0], FadeAlphas[1], (t - FadeTimes[0]) / (FadeTimes[1] - FadeTimes[0]));
                else if (t < FadeTimes[2]) a = FadeAlphas[1];
                else if (t < FadeTimes[3]) a = Lerp(FadeAlphas[1], FadeAlphas[2], (t - FadeTimes[2]) / (FadeTimes[3] - FadeTimes[2]));
                else a = FadeAlphas[2];
                return 1 - Mathf.Clamp(a, 0, 255) / 255f;
            }
            float opacity = 1;
            if (FadeIn > 0 && t < FadeIn) opacity = (float)(t / FadeIn);
            if (FadeOut > 0 && length - t < FadeOut) opacity = Mathf.Min(opacity, (float)((length - t) / FadeOut));
            return Mathf.Clamp01(opacity);
        }

        static int Lerp(int a, int b, double f) => (int)Math.Round(a + (b - a) * Math.Max(0, Math.Min(1, f)));

        // Where \pos or \move puts the line's anchor at a time (track pixels); null: it is laid out
        // by its alignment and margins.
        public Vector2? PositionAt(double time)
        {
            if (!Position.HasValue || !Moves) return Position;
            double t = time - Start, start = MoveStart, end = MoveEnd > MoveStart ? MoveEnd : End - Start;
            float f = end > start ? Mathf.Clamp01((float)((t - start) / (end - start))) : 1;
            return Vector2.Lerp(Position.Value, MoveTo, f);
        }
    }

    // A song's lyrics: the lines of its LYRICS files on the audio's clock, laid out on a canvas of
    // Width × Height pixels (ASS PlayResX × PlayResY; 1920 × 1080 for the timed-text formats).
    public sealed class LyricTrack
    {
        public float Width = 1920, Height = 1080;
        // ASS ScaledBorderAndShadow: borders and shadows scale with the canvas (always, here, except
        // when a script says no: then they are in screen pixels).
        public bool ScaledBorder = true;
        public readonly List<LyricLine> Lines = new List<LyricLine>();

        public bool IsEmpty => Lines.Count == 0;

        // The lines shown at a time, in drawing order (layer, then file order).
        public void Shown(double time, List<LyricLine> into)
        {
            into.Clear();
            foreach (var line in Lines) if (line.IsShownAt(time)) into.Add(line);
            into.Sort(ByDrawOrder);
        }

        static readonly Comparison<LyricLine> ByDrawOrder = DrawOrder;

        public static int DrawOrder(LyricLine a, LyricLine b)
        {
            int byLayer = a.Layer.CompareTo(b.Layer);
            return byLayer != 0 ? byLayer : a.Order.CompareTo(b.Order);
        }

        // Several files (LYRICS:a,b) are played together on one canvas: the first file's canvas,
        // the others' lines scaled onto it.
        public static LyricTrack Merge(IReadOnlyList<LyricTrack> tracks)
        {
            if (tracks.Count == 1) return tracks[0];
            var merged = new LyricTrack();
            if (tracks.Count == 0) return merged;
            merged.Width = tracks[0].Width; merged.Height = tracks[0].Height; merged.ScaledBorder = tracks[0].ScaledBorder;
            int order = 0;
            foreach (var track in tracks)
            {
                float sx = merged.Width / track.Width, sy = merged.Height / track.Height;
                foreach (var line in track.Lines)
                {
                    if (sx != 1 || sy != 1) Scale(line, sx, sy);
                    line.Order = order++;
                    merged.Lines.Add(line);
                }
            }
            return merged;
        }

        static void Scale(LyricLine line, float sx, float sy)
        {
            var style = line.Style = line.Style.Clone();
            style.FontSize *= sy; style.OutlineWidth *= sy; style.Shadow *= sy; style.Spacing *= sx;
            line.MarginL *= sx; line.MarginR *= sx; line.MarginV *= sy;
            if (line.Position.HasValue) line.Position = Vector2.Scale(line.Position.Value, new Vector2(sx, sy));
            line.MoveTo = Vector2.Scale(line.MoveTo, new Vector2(sx, sy));
            foreach (var span in line.Spans) { span.FontSize *= sy; span.Spacing *= sx; }
        }
    }
}
