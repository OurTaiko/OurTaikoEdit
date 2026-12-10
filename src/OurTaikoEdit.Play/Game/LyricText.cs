using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using UnityEngine;

namespace OurTaiko
{
    // Reads the text of one subtitle line into its spans: ASS override blocks ({\k50\c&H00FFFF&}),
    // and for the timed-text formats also their tags (<i>, <font color>, WebVTT <c.yellow>) and
    // word times (<00:12.50>, which start a karaoke syllable). What a line's single TMP text cannot
    // draw is left out: other fonts, rotation, clipping, transforms (\t), drawings (\p).
    public static class LyricText
    {
        // markup: the timed-text tags; wordTime reads a word time (seconds on the audio's clock,
        // null: not one); named finds an ASS style for \r.
        public sealed class Options
        {
            public bool Markup;
            public int WrapStyle;
            public Func<string, double?> WordTime;
            public Func<string, LyricStyle> Named;
        }

        sealed class State
        {
            public Color32 Primary, Secondary;
            public float FontSize, ScaleY, Spacing;
            public bool Italic, Underline, StrikeOut;

            public void From(LyricStyle style)
            {
                Primary = style.Primary; Secondary = style.Secondary;
                FontSize = style.FontSize; ScaleY = style.ScaleY; Spacing = style.Spacing;
                Italic = style.Italic; Underline = style.Underline; StrikeOut = style.StrikeOut;
            }
        }

        // Fills line.Spans (and the line's own position, fades and border) from text, starting in
        // line.Style.
        public static void Read(LyricLine line, string text, Options options)
        {
            var state = new State();
            state.From(line.Style);
            var syllable = new Syllable();
            bool drawing = false, placed = false, aligned = false, faded = false, wordTimed = false;
            var chunk = new StringBuilder();
            var colors = new Stack<Color32>();
            int italic = 0, underline = 0, strike = 0, rubyText = 0;

            void Flush()
            {
                if (chunk.Length == 0) return;
                if (!drawing && rubyText == 0)
                    line.Spans.Add(new LyricSpan
                    {
                        Text = chunk.ToString(),
                        Primary = state.Primary, Secondary = state.Secondary,
                        FontSize = state.FontSize * state.ScaleY / 100f, Spacing = state.Spacing,
                        Italic = state.Italic || italic > 0, Underline = state.Underline || underline > 0,
                        StrikeOut = state.StrikeOut || strike > 0,
                        Karaoke = syllable.Kind, KaraokeStart = syllable.Start, KaraokeEnd = syllable.End,
                    });
                chunk.Clear();
            }

            // Border, shadow and box are the line's: only overrides before its first text set them.
            bool LineLevel() => line.Spans.Count == 0 && chunk.Length == 0;

            for (int i = 0; i < text.Length; i++)
            {
                char c = text[i];
                if (c == '{')
                {
                    int close = text.IndexOf('}', i + 1);
                    if (close < 0) { chunk.Append(text, i, text.Length - i); break; }
                    string block = text.Substring(i + 1, close - i - 1);
                    i = close;
                    if (block.IndexOf('\\') < 0) continue;
                    bool lineLevel = LineLevel();
                    Flush();
                    foreach (var (name, arg) in Tags(block))
                        Apply(name, arg, line, state, ref syllable, ref drawing, ref placed, ref aligned, ref faded, lineLevel, options);
                    continue;
                }
                if (c == '\\' && i + 1 < text.Length && !options.Markup)
                {
                    char next = text[i + 1];
                    if (next == 'N') { chunk.Append('\n'); i++; continue; }
                    if (next == 'n') { chunk.Append(options.WrapStyle == 2 ? '\n' : ' '); i++; continue; }
                    if (next == 'h') { chunk.Append(' '); i++; continue; }
                }
                if (options.Markup && c == '<')
                {
                    int close = text.IndexOf('>', i + 1);
                    if (close > i)
                    {
                        string tag = text.Substring(i + 1, close - i - 1).Trim();
                        double? time = options.WordTime?.Invoke(tag);
                        if (time.HasValue)
                        {
                            Flush();
                            double at = time.Value - line.Start;
                            foreach (var span in line.Spans) if (double.IsPositiveInfinity(span.KaraokeEnd)) span.KaraokeEnd = at;
                            if (!wordTimed)
                                foreach (var span in line.Spans) { span.Karaoke = KaraokeKind.Sweep; span.KaraokeStart = 0; span.KaraokeEnd = at; }
                            wordTimed = true;
                            syllable.StartAt(at);
                            i = close;
                            continue;
                        }
                        if (Markup(tag, ref italic, ref underline, ref strike, ref rubyText, colors, state, line.Style, Flush))
                        {
                            i = close;
                            continue;
                        }
                    }
                }
                if (options.Markup && c == '&')
                {
                    int semi = text.IndexOf(';', i + 1);
                    if (semi > i && semi - i <= 6)
                    {
                        string entity = text.Substring(i + 1, semi - i - 1);
                        string value = entity switch { "amp" => "&", "lt" => "<", "gt" => ">", "nbsp" => " ", "lrm" => "", "rlm" => "", _ => null };
                        if (value != null) { chunk.Append(value); i = semi; continue; }
                    }
                }
                if (c == '\r') continue;
                chunk.Append(c);
            }
            Flush();
            // A syllable still open runs to the line's end; on a line without one it is sung at once.
            double length = line.End - line.Start;
            foreach (var span in line.Spans)
            {
                if (span.Karaoke == KaraokeKind.None) continue;
                if (double.IsPositiveInfinity(span.KaraokeEnd)) span.KaraokeEnd = double.IsPositiveInfinity(length) ? span.KaraokeStart : length;
            }
            // Trailing breaks and spaces would only move the text off its margin.
            for (int s = line.Spans.Count - 1; s >= 0; s--)
            {
                string trimmed = line.Spans[s].Text.TrimEnd('\n', ' ');
                if (trimmed.Length > 0) { line.Spans[s].Text = trimmed; break; }
                line.Spans.RemoveAt(s);
            }
        }

        // The karaoke syllable the next text belongs to. An ASS \k gives its length; a word time
        // starts the next one and ends the one before.
        struct Syllable
        {
            public KaraokeKind Kind;
            public double Start, End;
            double next;

            public void Advance(KaraokeKind kind, double length)
            {
                Kind = kind;
                Start = next;
                End = next + length;
                next = End;
            }

            // A word time: the syllable runs until the next one (or the line's end).
            public void StartAt(double time)
            {
                Kind = KaraokeKind.Sweep;
                Start = time;
                End = double.PositiveInfinity;
            }
        }

        // The timed-text tags; false for a tag that is not one (it is kept as text).
        static bool Markup(string tag, ref int italic, ref int underline, ref int strike, ref int rubyText,
            Stack<Color32> colors, State state, LyricStyle style, Action flush)
        {
            string lower = tag.ToLowerInvariant();
            bool closing = lower.StartsWith("/");
            string name = closing ? lower.Substring(1).Trim() : lower;
            int space = name.IndexOfAny(new[] { ' ', '.', '\t' });
            string head = space < 0 ? name : name.Substring(0, space);
            switch (head)
            {
                case "b": case "lang": case "v": case "ruby": case "span":
                    return true;
                case "i": flush(); italic += closing ? -1 : 1; italic = Math.Max(0, italic); return true;
                case "u": flush(); underline += closing ? -1 : 1; underline = Math.Max(0, underline); return true;
                case "s": flush(); strike += closing ? -1 : 1; strike = Math.Max(0, strike); return true;
                case "rt": flush(); rubyText += closing ? -1 : 1; rubyText = Math.Max(0, rubyText); return true;
                case "font":
                    flush();
                    if (closing) { if (colors.Count > 0) state.Primary = colors.Pop(); return true; }
                    colors.Push(state.Primary);
                    var color = HtmlColor(Attribute(tag, "color"));
                    if (color.HasValue) state.Primary = color.Value;
                    return true;
                case "c":
                    flush();
                    if (closing) { if (colors.Count > 0) state.Primary = colors.Pop(); return true; }
                    colors.Push(state.Primary);
                    foreach (string cls in name.Split('.'))
                    {
                        var named = HtmlColor(cls);
                        if (named.HasValue) state.Primary = named.Value;
                    }
                    return true;
            }
            return false;
        }

        static string Attribute(string tag, string name)
        {
            int at = tag.IndexOf(name, StringComparison.OrdinalIgnoreCase);
            if (at < 0) return null;
            int eq = tag.IndexOf('=', at);
            if (eq < 0) return null;
            string rest = tag.Substring(eq + 1).Trim();
            if (rest.StartsWith("\"") || rest.StartsWith("'"))
            {
                int end = rest.IndexOf(rest[0], 1);
                return end > 0 ? rest.Substring(1, end - 1) : rest.Substring(1);
            }
            int stop = rest.IndexOf(' ');
            return stop < 0 ? rest : rest.Substring(0, stop);
        }

        // #rrggbb, #rgb or a colour name (WebVTT's classes among them).
        public static Color32? HtmlColor(string value)
        {
            if (string.IsNullOrWhiteSpace(value)) return null;
            value = value.Trim();
            switch (value.ToLowerInvariant())
            {
                case "white": return new Color32(255, 255, 255, 255);
                case "lime": return new Color32(0, 255, 0, 255);
                case "cyan": return new Color32(0, 255, 255, 255);
                case "red": return new Color32(255, 0, 0, 255);
                case "yellow": return new Color32(255, 255, 0, 255);
                case "magenta": return new Color32(255, 0, 255, 255);
                case "blue": return new Color32(0, 0, 255, 255);
                case "black": return new Color32(0, 0, 0, 255);
            }
            return ColorUtility.TryParseHtmlString(value.StartsWith("#") ? value : "#" + value, out var color) ? (Color32)color : (Color32?)null;
        }

        // An override block's tags in order: \k50 → ("k", "50"), \pos(1,2) → ("pos", "1,2").
        internal static IEnumerable<(string name, string arg)> Tags(string block)
        {
            int i = block.IndexOf('\\');
            while (i >= 0 && i < block.Length)
            {
                i++;
                int start = i;
                string name;
                if (i < block.Length && char.IsDigit(block[i]))
                {
                    i++;
                    if (i < block.Length && char.IsLetter(block[i])) i++;
                    name = block.Substring(start, i - start);
                }
                else
                {
                    while (i < block.Length && char.IsLetter(block[i])) i++;
                    name = block.Substring(start, i - start);
                    // \fnArial and \rStyle carry their argument in letters.
                    if (name.StartsWith("fn") && name.Length > 2) { i = start + 2; name = "fn"; }
                    else if (name.StartsWith("r") && name.Length > 1) { i = start + 1; name = "r"; }
                }
                int argStart = i;
                int end;
                if (i < block.Length && block[i] == '(')
                {
                    int depth = 0;
                    end = i;
                    for (; end < block.Length; end++)
                    {
                        if (block[end] == '(') depth++;
                        else if (block[end] == ')' && --depth == 0) { end++; break; }
                    }
                }
                else
                {
                    end = block.IndexOf('\\', i);
                    if (end < 0) end = block.Length;
                }
                string arg = block.Substring(argStart, Math.Min(end, block.Length) - argStart).Trim();
                if (arg.StartsWith("(")) arg = arg.Trim('(', ')');
                if (name.Length > 0) yield return (name, arg);
                i = end < block.Length ? block.IndexOf('\\', end) : -1;
            }
        }

        static void Apply(string name, string arg, LyricLine line, State state, ref Syllable syllable, ref bool drawing,
            ref bool placed, ref bool aligned, ref bool faded, bool lineLevel, Options options)
        {
            var style = line.Style;
            switch (name)
            {
                case "c": case "1c": if (Color(arg, out var c1)) state.Primary = WithAlpha(c1, state.Primary.a); break;
                case "2c": if (Color(arg, out var c2)) state.Secondary = WithAlpha(c2, state.Secondary.a); break;
                case "3c": if (lineLevel && Color(arg, out var c3)) style.Outline = WithAlpha(c3, style.Outline.a); break;
                case "4c": if (lineLevel && Color(arg, out var c4)) style.Back = WithAlpha(c4, style.Back.a); break;
                case "alpha":
                    if (Alpha(arg, out byte all))
                    {
                        state.Primary.a = all; state.Secondary.a = all;
                        if (lineLevel) { style.Outline.a = all; style.Back.a = all; }
                    }
                    break;
                case "1a": if (Alpha(arg, out byte a1)) state.Primary.a = a1; break;
                case "2a": if (Alpha(arg, out byte a2)) state.Secondary.a = a2; break;
                case "3a": if (lineLevel && Alpha(arg, out byte a3)) style.Outline.a = a3; break;
                case "4a": if (lineLevel && Alpha(arg, out byte a4)) style.Back.a = a4; break;
                case "i": state.Italic = Flag(arg, line.Style.Italic); break;
                case "u": state.Underline = Flag(arg, line.Style.Underline); break;
                case "s": state.StrikeOut = Flag(arg, line.Style.StrikeOut); break;
                case "fs":
                    if (arg.StartsWith("+") || arg.StartsWith("-"))
                    {
                        if (Number(arg, out float delta)) state.FontSize = Math.Max(1, state.FontSize * (1 + delta / 10f));
                    }
                    else if (Number(arg, out float size) && size > 0) state.FontSize = size;
                    else state.FontSize = line.Style.FontSize;
                    break;
                case "fscy": state.ScaleY = Number(arg, out float sy) ? sy : line.Style.ScaleY; break;
                case "fscx": if (lineLevel) style.ScaleX = Number(arg, out float sx) ? sx : style.ScaleX; break;
                case "fsp": state.Spacing = Number(arg, out float sp) ? sp : line.Style.Spacing; break;
                case "bord": if (lineLevel && Number(arg, out float bord)) style.OutlineWidth = Math.Max(0, bord); break;
                case "shad": if (lineLevel && Number(arg, out float shad)) style.Shadow = Math.Max(0, shad); break;
                case "an":
                    if (!aligned && int.TryParse(arg, out int an) && an >= 1 && an <= 9) { line.Alignment = an; aligned = true; }
                    break;
                case "a":
                    if (!aligned && int.TryParse(arg, out int legacy)) { int converted = LegacyAlignment(legacy); if (converted > 0) { line.Alignment = converted; aligned = true; } }
                    break;
                case "pos":
                    if (!placed && Numbers(arg, out var pos) && pos.Length >= 2) { line.Position = new Vector2(pos[0], pos[1]); placed = true; }
                    break;
                case "move":
                    if (!placed && Numbers(arg, out var move) && move.Length >= 4)
                    {
                        line.Position = new Vector2(move[0], move[1]);
                        line.MoveTo = new Vector2(move[2], move[3]);
                        line.Moves = true;
                        if (move.Length >= 6) { line.MoveStart = move[4] / 1000.0; line.MoveEnd = move[5] / 1000.0; }
                        placed = true;
                    }
                    break;
                case "fad":
                    if (!faded && Numbers(arg, out var fad) && fad.Length >= 2) { line.FadeIn = fad[0] / 1000.0; line.FadeOut = fad[1] / 1000.0; faded = true; }
                    break;
                case "fade":
                    if (!faded && Numbers(arg, out var fade) && fade.Length >= 7)
                    {
                        line.FadeAlphas = new[] { (int)fade[0], (int)fade[1], (int)fade[2] };
                        line.FadeTimes = new[] { fade[3] / 1000.0, fade[4] / 1000.0, fade[5] / 1000.0, fade[6] / 1000.0 };
                        faded = true;
                    }
                    break;
                case "k": case "K": case "kf": case "ko":
                    if (Number(arg, out float centiseconds))
                    {
                        var kind = name == "k" ? KaraokeKind.Fill : name == "ko" ? KaraokeKind.Outline : KaraokeKind.Sweep;
                        syllable.Advance(kind, Math.Max(0, centiseconds) / 100.0);
                    }
                    break;
                case "r":
                    var reset = string.IsNullOrEmpty(arg) ? null : options.Named?.Invoke(arg);
                    state.From(reset ?? line.Style);
                    break;
                case "p": drawing = int.TryParse(arg, out int scale) && scale > 0; break;
            }
        }

        static Color32 WithAlpha(Color32 color, byte alpha) { color.a = alpha; return color; }

        static bool Flag(string arg, bool fallback) => int.TryParse(arg, out int value) ? value != 0 : fallback;

        // SSA's \a: 1–3 bottom, +4 top, +8 middle.
        public static int LegacyAlignment(int a)
        {
            if (a >= 1 && a <= 3) return a;
            if (a >= 5 && a <= 7) return a + 2;
            if (a >= 9 && a <= 11) return a - 5;
            return 0;
        }

        static bool Number(string arg, out float value)
            => float.TryParse(arg.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out value);

        static bool Numbers(string arg, out float[] values)
        {
            string[] parts = arg.Split(',');
            values = new float[parts.Length];
            for (int i = 0; i < parts.Length; i++)
                if (!Number(parts[i], out values[i])) return false;
            return true;
        }

        // &HBBGGRR& (an override's colour): the alpha is left to the caller.
        static bool Color(string arg, out Color32 color)
        {
            color = default;
            if (!AssNumber(arg, out uint value)) return false;
            color = new Color32((byte)value, (byte)(value >> 8), (byte)(value >> 16), 255);
            return true;
        }

        // &HAA&: ASS alpha counts transparency.
        static bool Alpha(string arg, out byte alpha)
        {
            alpha = 255;
            if (!AssNumber(arg, out uint value)) return false;
            alpha = (byte)(255 - (value & 0xFF));
            return true;
        }

        // &H…& hexadecimal, or a decimal number as SSA styles write colours.
        public static bool AssNumber(string arg, out uint value)
        {
            value = 0;
            string s = arg.Trim().Trim('&');
            if (s.StartsWith("H", StringComparison.OrdinalIgnoreCase))
                return uint.TryParse(s.Substring(1).Trim('&'), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out value);
            if (long.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out long number)) { value = unchecked((uint)number); return true; }
            return false;
        }

        // A style's colour, &HAABBGGRR with the alpha counting transparency.
        public static Color32 StyleColor(string arg, Color32 fallback)
        {
            if (!AssNumber(arg, out uint value)) return fallback;
            return new Color32((byte)value, (byte)(value >> 8), (byte)(value >> 16), (byte)(255 - (value >> 24)));
        }
    }
}
