using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using UnityEngine;

namespace OurTaiko
{
    // The lyric files a chart names in LYRICS (SongInfo.Lyrics): LRC (with enhanced word times),
    // SRT, WebVTT and ASS/SSA, by extension. Times count from the audio's start, as SongTime does.
    // A lyric file and the extension of the format it is read in: a local file's own, or for an
    // online chart's cached copy (stored under its hash, without one) the format its server gives.
    public sealed class LyricSource
    {
        public readonly string Path, Extension;

        public LyricSource(string path, string extension) { Path = path; Extension = extension; }

        public static LyricSource FromFile(string path) => new LyricSource(path, System.IO.Path.GetExtension(path));
    }

    public static class LyricFile
    {
        public static readonly IReadOnlyList<string> Extensions = new[] { ".lrc", ".srt", ".vtt", ".ass", ".ssa" };

        public static bool IsLyricFile(string path) => Extensions.Contains(Path.GetExtension(path).ToLowerInvariant());

        // The extension of a format named without its dot ("lrc", as a server's resource list gives
        // it); null for one this game does not read.
        public static string FormatExtension(string format)
        {
            string extension = "." + (format ?? "").Trim().TrimStart('.').ToLowerInvariant();
            return Extensions.Contains(extension) ? extension : null;
        }

        // The song's files read and played together; a file that is missing or cannot be read is
        // left out with a warning. null when none gave a line.
        public static LyricTrack Load(IEnumerable<LyricSource> sources)
        {
            var tracks = new List<LyricTrack>();
            foreach (var source in sources)
            {
                string path = source.Path;
                try
                {
                    var track = Read(LocalSongScanner.ReadText(File.ReadAllBytes(path)), source.Extension);
                    if (track == null) Log.Warn("Lyrics", $"{path}: not a lyric file this game reads ({string.Join(", ", Extensions)}).");
                    else if (track.IsEmpty) Log.Warn("Lyrics", $"{path}: no timed lines.");
                    else tracks.Add(track);
                }
                catch (Exception error) when (error is IOException || error is UnauthorizedAccessException || error is FormatException || error is ArgumentException)
                {
                    Log.Warn("Lyrics", $"{path}: {error.Message}");
                }
            }
            return tracks.Count == 0 ? null : LyricTrack.Merge(tracks);
        }

        // The text of a file with this extension; null for an extension that is not a lyric format.
        public static LyricTrack Read(string text, string extension)
        {
            text = (text ?? "").Replace("\r\n", "\n").Replace('\r', '\n').TrimStart('﻿');
            switch ((extension ?? "").ToLowerInvariant())
            {
                case ".lrc": return Lrc(text);
                case ".srt": return Srt(text);
                case ".vtt": return Vtt(text);
                case ".ass": case ".ssa": return LyricAss.Read(text);
                default: return null;
            }
        }

        static readonly Regex LrcTime = new Regex(@"^\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]", RegexOptions.Compiled);
        static readonly Regex LrcWordTime = new Regex(@"^(\d+):(\d{1,2})(?:[.:](\d{1,3}))?$", RegexOptions.Compiled);
        static readonly Regex LrcInlineTime = new Regex(@"\[(\d+:\d{1,2}(?:[.:]\d{1,3})?)\]", RegexOptions.Compiled);
        static readonly Regex LrcOffset = new Regex(@"^\[offset:\s*([+-]?\d+)\s*\]", RegexOptions.Compiled | RegexOptions.IgnoreCase);

        // [mm:ss.xx]text, several leading times for a repeated line; <mm:ss.xx> (or an inline
        // [mm:ss.xx]) inside the text times each word. [offset:+n] shows the lyrics n ms earlier.
        // A line lasts until the next one; an empty one only ends the line before.
        static LyricTrack Lrc(string text)
        {
            var entries = new List<(double time, double first, string text, int order)>();
            double offset = 0;
            int order = 0;
            foreach (string raw in text.Split('\n'))
            {
                string line = raw.Trim();
                var offsetMatch = LrcOffset.Match(line);
                if (offsetMatch.Success) { offset = int.Parse(offsetMatch.Groups[1].Value, CultureInfo.InvariantCulture) / 1000.0; continue; }
                var times = new List<double>();
                Match match;
                while ((match = LrcTime.Match(line)).Success)
                {
                    times.Add(Clock(0, match.Groups[1].Value, match.Groups[2].Value, match.Groups[3].Value));
                    line = line.Substring(match.Length);
                }
                if (times.Count == 0) continue;
                foreach (double time in times) entries.Add((time, times[0], line, order++));
            }
            var track = new LyricTrack();
            entries.Sort((a, b) => a.time != b.time ? a.time.CompareTo(b.time) : a.order.CompareTo(b.order));
            for (int i = 0; i < entries.Count; i++)
            {
                var (time, first, body, _) = entries[i];
                if (body.Trim().Length == 0) continue;
                double end = double.PositiveInfinity;
                for (int j = i + 1; j < entries.Count; j++)
                    if (entries[j].time > time) { end = entries[j].time - offset; break; }
                // A repeated line's word times are written for its first time.
                double shift = time - first - offset;
                AddLine(track, time - offset, end, LrcInlineTime.Replace(body, "<$1>"), tag =>
                {
                    var word = LrcWordTime.Match(tag);
                    return word.Success ? Clock(0, word.Groups[1].Value, word.Groups[2].Value, word.Groups[3].Value) + shift : (double?)null;
                });
            }
            return track;
        }

        static readonly Regex CueTime = new Regex(@"(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?", RegexOptions.Compiled);

        // Numbered cues: 00:00:01,000 --> 00:00:04,000, then the text until a blank line.
        static LyricTrack Srt(string text) => Cues(text, vtt: false);

        // WEBVTT, then cues (an optional id, the times with settings, the text); NOTE, STYLE and
        // REGION blocks are skipped, as are the cue settings. <00:00:01.500> times a word.
        static LyricTrack Vtt(string text) => Cues(text, vtt: true);

        static LyricTrack Cues(string text, bool vtt)
        {
            var track = new LyricTrack();
            foreach (string block in Regex.Split(text, @"\n[ \t]*\n"))
            {
                var lines = block.Split('\n').ToList();
                while (lines.Count > 0 && lines[0].Trim().Length == 0) lines.RemoveAt(0);
                if (lines.Count == 0) continue;
                string head = lines[0].TrimStart();
                if (vtt && (head.StartsWith("WEBVTT") || head.StartsWith("NOTE") || head.StartsWith("STYLE") || head.StartsWith("REGION"))) continue;
                int timing = lines.FindIndex(l => l.Contains("-->"));
                if (timing < 0) continue;
                string[] sides = lines[timing].Split(new[] { "-->" }, StringSplitOptions.None);
                var start = CueTime.Match(sides[0]);
                var end = CueTime.Match(sides[1]);
                if (!start.Success || !end.Success) continue;
                double from = CueClock(start), to = CueClock(end);
                if (to <= from) continue;
                string body = string.Join("\n", lines.Skip(timing + 1));
                AddLine(track, from, to, body, vtt ? tag =>
                {
                    var word = CueTime.Match(tag);
                    return word.Success && word.Length == tag.Length ? CueClock(word) : (double?)null;
                } : (Func<string, double?>)null);
            }
            return track;
        }

        static double CueClock(Match match) => Clock(
            match.Groups[1].Success ? int.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture) : 0,
            match.Groups[2].Value, match.Groups[3].Value, match.Groups[4].Value);

        // A line of a timed-text format, in the default style at the bottom of a 1920 × 1080 canvas.
        static void AddLine(LyricTrack track, double start, double end, string body, Func<string, double?> wordTime)
        {
            var line = new LyricLine { Start = start, End = end, Order = track.Lines.Count, Style = new LyricStyle() };
            line.Alignment = line.Style.Alignment;
            line.MarginL = line.Style.MarginL; line.MarginR = line.Style.MarginR; line.MarginV = line.Style.MarginV;
            LyricText.Read(line, body, new LyricText.Options { Markup = true, WordTime = wordTime });
            if (line.Spans.Count > 0) track.Lines.Add(line);
        }

        // hours, minutes, seconds and a fraction written with 1–3 digits.
        internal static double Clock(int hours, string minutes, string seconds, string fraction)
        {
            double value = hours * 3600 + int.Parse(minutes, CultureInfo.InvariantCulture) * 60 + int.Parse(seconds, CultureInfo.InvariantCulture);
            if (!string.IsNullOrEmpty(fraction)) value += int.Parse(fraction, CultureInfo.InvariantCulture) / Math.Pow(10, fraction.Length);
            return value;
        }
    }
}
