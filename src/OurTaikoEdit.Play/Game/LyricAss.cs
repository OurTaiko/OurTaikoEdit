using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using UnityEngine;

namespace OurTaiko
{
    // ASS (v4.00+) and SSA (v4.00) scripts: [Script Info] for the canvas, [V4+ Styles] /
    // [V4 Styles] and [Events]' Dialogue lines, read by their Format lines. Fonts are the game's
    // (UiFonts), so Fontname, Bold and Encoding are not used.
    public static class LyricAss
    {
        static readonly string[] StyleFormat =
        {
            "Name", "Fontname", "Fontsize", "PrimaryColour", "SecondaryColour", "OutlineColour", "BackColour",
            "Bold", "Italic", "Underline", "StrikeOut", "ScaleX", "ScaleY", "Spacing", "Angle", "BorderStyle",
            "Outline", "Shadow", "Alignment", "MarginL", "MarginR", "MarginV", "Encoding",
        };
        static readonly string[] EventFormat = { "Layer", "Start", "End", "Style", "Name", "MarginL", "MarginR", "MarginV", "Effect", "Text" };

        public static LyricTrack Read(string text)
        {
            var track = new LyricTrack();
            var info = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            var styles = new Dictionary<string, LyricStyle>(StringComparer.OrdinalIgnoreCase);
            var styleRows = new List<string>();
            var events = new List<string>();
            string section = "";
            string[] styleFormat = StyleFormat, eventFormat = EventFormat;
            bool ssa = false;
            foreach (string raw in text.Split('\n'))
            {
                string line = raw.Trim();
                if (line.Length == 0 || line.StartsWith(";")) continue;
                if (line.StartsWith("[") && line.EndsWith("]")) { section = line.ToLowerInvariant(); continue; }
                int colon = line.IndexOf(':');
                if (colon < 0) continue;
                string key = line.Substring(0, colon).Trim(), value = line.Substring(colon + 1).TrimStart();
                switch (section)
                {
                    case "[script info]": info[key] = value.Trim(); break;
                    case "[v4+ styles]": case "[v4 styles]": case "[v4 styles+]":
                        ssa |= section == "[v4 styles]";
                        if (key.Equals("Format", StringComparison.OrdinalIgnoreCase)) styleFormat = Fields(value);
                        else if (key.Equals("Style", StringComparison.OrdinalIgnoreCase)) styleRows.Add(value);
                        break;
                    case "[events]":
                        if (key.Equals("Format", StringComparison.OrdinalIgnoreCase)) eventFormat = Fields(value);
                        else if (key.Equals("Dialogue", StringComparison.OrdinalIgnoreCase)) events.Add(value);
                        break;
                }
            }
            Canvas(info, track);
            int wrapStyle = info.TryGetValue("WrapStyle", out string wrap) && int.TryParse(wrap, out int w) ? w : 0;
            // Without a style the script's lines take ASS's default (Arial 20 on 384 × 288), scaled.
            float unit = track.Height / 288f;
            var fallback = new LyricStyle
            {
                FontSize = 20 * unit, OutlineWidth = 2 * unit, Shadow = 2 * unit,
                MarginL = 10 * unit, MarginR = 10 * unit, MarginV = 10 * unit,
                Primary = new Color32(255, 255, 255, 255), Secondary = new Color32(255, 0, 0, 255),
                Outline = new Color32(0, 0, 0, 255), Back = new Color32(0, 0, 0, 255),
            };
            foreach (string row in styleRows)
            {
                var style = Style(Split(row, styleFormat.Length), styleFormat, fallback, ssa);
                styles[style.Name] = style;
            }
            LyricStyle Named(string name) => styles.TryGetValue(name.Trim().TrimStart('*'), out var s) ? s : null;
            foreach (string row in events)
            {
                string[] values = Split(row, eventFormat.Length);
                string Field(string name)
                {
                    int index = Array.FindIndex(eventFormat, f => f.Equals(name, StringComparison.OrdinalIgnoreCase));
                    return index >= 0 && index < values.Length ? values[index].Trim() : null;
                }
                if (!Time(Field("Start"), out double start) || !Time(Field("End"), out double end) || end <= start) continue;
                var style = Named(Field("Style") ?? "Default") ?? Named("Default") ?? (styles.Count > 0 ? styles.Values.First() : fallback);
                var line = new LyricLine
                {
                    Start = start, End = end, Order = track.Lines.Count, Style = style.Clone(),
                    Layer = int.TryParse(Field("Layer"), out int layer) ? layer : 0,
                    Alignment = style.Alignment,
                    MarginL = Margin(Field("MarginL"), style.MarginL),
                    MarginR = Margin(Field("MarginR"), style.MarginR),
                    MarginV = Margin(Field("MarginV"), style.MarginV),
                    NoWrap = wrapStyle == 2,
                };
                // Text is the last field and may hold commas.
                int textIndex = Array.FindIndex(eventFormat, f => f.Equals("Text", StringComparison.OrdinalIgnoreCase));
                string body = textIndex >= 0 && textIndex < values.Length ? values[textIndex] : "";
                LyricText.Read(line, body, new LyricText.Options { WrapStyle = wrapStyle, Named = Named });
                if (line.Spans.Count > 0) track.Lines.Add(line);
            }
            return track;
        }

        // PlayResX × PlayResY; libass's rule when one or both are missing.
        static void Canvas(Dictionary<string, string> info, LyricTrack track)
        {
            float x = Resolution(info, "PlayResX"), y = Resolution(info, "PlayResY");
            if (x == 0 && y == 0) { x = 384; y = 288; }
            else if (y == 0) y = x == 1280 ? 1024 : x * 3 / 4;
            else if (x == 0) x = y == 1024 ? 1280 : y * 4 / 3;
            track.Width = x; track.Height = y;
            track.ScaledBorder = !(info.TryGetValue("ScaledBorderAndShadow", out string scaled) && scaled.Trim().Equals("no", StringComparison.OrdinalIgnoreCase));
        }

        static float Resolution(Dictionary<string, string> info, string key)
            => info.TryGetValue(key, out string value) && float.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out float n) && n > 0 ? n : 0;

        static LyricStyle Style(string[] values, string[] format, LyricStyle fallback, bool ssa)
        {
            var style = fallback.Clone();
            for (int i = 0; i < format.Length && i < values.Length; i++)
            {
                string v = values[i].Trim();
                switch (format[i].ToLowerInvariant())
                {
                    case "name": style.Name = v.TrimStart('*'); break;
                    case "fontsize": style.FontSize = Number(v, style.FontSize); break;
                    case "primarycolour": style.Primary = LyricText.StyleColor(v, style.Primary); break;
                    case "secondarycolour": style.Secondary = LyricText.StyleColor(v, style.Secondary); break;
                    case "outlinecolour": case "tertiarycolour": style.Outline = LyricText.StyleColor(v, style.Outline); break;
                    case "backcolour": style.Back = LyricText.StyleColor(v, style.Back); break;
                    case "bold": style.Bold = Number(v, 0) != 0; break;
                    case "italic": style.Italic = Number(v, 0) != 0; break;
                    case "underline": style.Underline = Number(v, 0) != 0; break;
                    case "strikeout": style.StrikeOut = Number(v, 0) != 0; break;
                    case "scalex": style.ScaleX = Number(v, 100); break;
                    case "scaley": style.ScaleY = Number(v, 100); break;
                    case "spacing": style.Spacing = Number(v, 0); break;
                    case "borderstyle": style.BorderStyle = (int)Number(v, 1); break;
                    case "outline": style.OutlineWidth = Math.Max(0, Number(v, style.OutlineWidth)); break;
                    case "shadow": style.Shadow = Math.Max(0, Number(v, style.Shadow)); break;
                    case "alignment":
                        int a = (int)Number(v, 2);
                        style.Alignment = ssa ? LyricText.LegacyAlignment(a) : a;
                        if (style.Alignment < 1 || style.Alignment > 9) style.Alignment = 2;
                        break;
                    case "marginl": style.MarginL = Number(v, style.MarginL); break;
                    case "marginr": style.MarginR = Number(v, style.MarginR); break;
                    case "marginv": style.MarginV = Number(v, style.MarginV); break;
                }
            }
            return style;
        }

        // An event's margin: 0 keeps the style's.
        static float Margin(string value, float style) => float.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out float m) && m != 0 ? m : style;

        static float Number(string value, float fallback) => float.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out float n) ? n : fallback;

        static string[] Fields(string value) => value.Split(',').Select(f => f.Trim()).ToArray();

        // At most count fields: the last takes the rest of the row.
        static string[] Split(string row, int count) => row.Split(new[] { ',' }, Math.Max(1, count));

        // H:MM:SS.CC
        internal static bool Time(string value, out double seconds)
        {
            seconds = 0;
            if (string.IsNullOrEmpty(value)) return false;
            string[] parts = value.Split(':');
            if (parts.Length != 3) return false;
            if (!int.TryParse(parts[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out int h) ||
                !int.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out int m) ||
                !double.TryParse(parts[2], NumberStyles.Float, CultureInfo.InvariantCulture, out double s)) return false;
            seconds = h * 3600 + m * 60 + s;
            return true;
        }
    }
}
