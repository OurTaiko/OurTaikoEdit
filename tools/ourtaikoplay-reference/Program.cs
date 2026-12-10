using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using OurTaiko;

// Each single-player course of each chart played by OurTaikoPlay's own auto play (its PlaySession,
// compiled from the game's checkout), alone, frame by frame as the game's play scene advances it,
// and what it ends with written as JSON lines. With --against, the all-courses video's report
// (OurTaikoEdit --export-video --report, a dry run is enough) is checked course by course against
// these results; any difference is printed and the exit code is 1. --against may be given more
// than once: the videos of a song's courses made one by one (taiko_video.py export --per-course)
// have a report each, and a course is checked against the report that shows it, on its clock.
static class Program
{
    static readonly string[] Compared =
        { "routeNotes", "baseScore", "kiwami", "score", "good", "ok", "bad", "rolls", "maxCombo", "combo", "adLibGood", "adLibOk", "minesHit", "gaugePercent", "clear", "branches" };

    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        var charts = new List<string>();
        var against = new List<string>();
        double fps = 60;
        BranchRoute? forced = null;
        for (int i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--against": against.Add(args[++i]); break;
                case "--fps": fps = double.Parse(args[++i], CultureInfo.InvariantCulture); break;
                case "--route": forced = Enum.Parse<BranchRoute>(args[++i], true); break;
                default: charts.Add(args[i]); break;
            }
        }
        if (charts.Count == 0)
        {
            Console.Error.WriteLine("usage: OurTaikoPlayReference <chart.tja>... [--fps 60] [--route normal|expert|master] [--against report.json]...");
            return 2;
        }

        var shows = new List<JsonObject>();
        foreach (string file in against)
        {
            JsonObject report = JsonNode.Parse(File.ReadAllText(file))!.AsObject();
            JsonObject shown = report["show"]?.AsObject() ?? report;
            if (shown["courses"] == null)
            {
                Console.Error.WriteLine($"{file} is not a report of the all-courses scene: {report["error"]}");
                return 2;
            }
            shows.Add(shown);
        }
        int differences = 0, compared = 0;
        foreach (string path in charts)
        {
            string text = Read(path);
            var info = SongInfo.Read(text);
            foreach (var difficulty in new[] { Difficulty.Ura, Difficulty.Oni, Difficulty.Hard, Difficulty.Normal, Difficulty.Easy })
            {
                var block = info.Block(difficulty, "single");
                if (block == null || !block.HasNotes) continue;
                // As the game's SongDefinition.ParseBlock: the block's own COURSE and side.
                var chart = TjaParser.Parse(text, block.Course, block.Side);
                // The report that shows this course, and the lane it has there.
                JsonNode theirs = null;
                JsonObject show = shows.Count > 0 ? shows[0] : null;
                foreach (var candidate in shows)
                {
                    var lane = candidate["courses"]!.AsArray().FirstOrDefault(c => (string)c!["difficulty"] == SongInfo.CourseName(difficulty));
                    if (lane == null) continue;
                    theirs = lane; show = candidate;
                    break;
                }
                // The video's clock when it is given (so both play the same frames), else the game's own.
                double? begin = show?["begin"]?.GetValue<double>(), end = show?["end"]?.GetValue<double>();
                var result = Play(chart, forced, fps, begin, end);
                result["chart"] = Path.GetFileName(path);
                result["course"] = SongInfo.CourseName(difficulty);
                result["level"] = block.Level;
                Console.WriteLine(result.ToJsonString());
                if (show == null) continue;

                if (theirs == null)
                {
                    Console.WriteLine($"DIFF {SongInfo.CourseName(difficulty)}: no lane in the video");
                    differences++;
                    continue;
                }
                compared++;
                foreach (string key in Compared)
                {
                    string mine = result[key]?.ToJsonString() ?? "null", video = theirs[key]?.ToJsonString() ?? "null";
                    if (mine == video) continue;
                    Console.WriteLine($"DIFF {SongInfo.CourseName(difficulty)}.{key}: OurTaikoPlay {mine}, video {video}");
                    differences++;
                }
            }
        }
        if (shows.Count > 0)
            Console.WriteLine(differences == 0 ? $"SAME: {compared} course(s), {Compared.Length} results each" : $"DIFFERENT: {differences} difference(s)");
        return differences == 0 ? 0 : 1;
    }

    // The game's play scene advances the session once a frame with its play clock (PlayerLane:
    // Session.Advance(time, AutoPlay)); here the frames are those of the video, begin + k / fps.
    static JsonObject Play(TaikoChart chart, BranchRoute? forced, double fps, double? from, double? to)
    {
        var session = new PlaySession(chart, 0, forced);
        double first = chart.Notes.Count > 0 ? chart.Notes.Min(n => n.Time) : 0;
        double begin = from ?? Math.Min(0, first - 2), end = to ?? chart.Duration + 2;
        long frames = (long)Math.Ceiling((end - begin) * fps);
        for (long k = 0; k <= frames; k++) session.Advance(begin + k / fps, true);
        return new JsonObject
        {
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
            ["branches"] = new JsonArray(session.BranchHistory.Select(b => (JsonNode)b.ToString()).ToArray()),
            ["routeNotes"] = new JsonArray(ShinuchiScoring.Of(chart).RouteNotes.Select(n => (JsonNode)n).ToArray()),
            ["baseScore"] = session.BaseScore,
            ["kiwami"] = session.KiwamiThreshold,
            ["begin"] = begin,
            ["end"] = end,
            ["fps"] = fps,
        };
    }

    // A chart file as the game reads it: UTF-8 (with or without BOM), else Shift-JIS.
    static string Read(string path)
    {
        byte[] bytes = File.ReadAllBytes(path);
        try { return new UTF8Encoding(false, true).GetString(bytes).TrimStart('﻿'); }
        catch (DecoderFallbackException)
        {
            Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
            return Encoding.GetEncoding(932).GetString(bytes);
        }
    }
}
