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
// these results; any difference is printed and the exit code is 1.
static class Program
{
    static readonly string[] Compared =
        { "routeNotes", "baseScore", "kiwami", "score", "good", "ok", "bad", "rolls", "maxCombo", "combo", "adLibGood", "adLibOk", "minesHit", "gaugePercent", "clear", "branches" };

    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        var charts = new List<string>();
        string against = null;
        double fps = 60;
        BranchRoute? forced = null;
        for (int i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--against": against = args[++i]; break;
                case "--fps": fps = double.Parse(args[++i], CultureInfo.InvariantCulture); break;
                case "--route": forced = Enum.Parse<BranchRoute>(args[++i], true); break;
                default: charts.Add(args[i]); break;
            }
        }
        if (charts.Count == 0)
        {
            Console.Error.WriteLine("usage: OurTaikoPlayReference <chart.tja>... [--fps 60] [--route normal|expert|master] [--against report.json]");
            return 2;
        }

        JsonObject report = against == null ? null : JsonNode.Parse(File.ReadAllText(against))!.AsObject();
        JsonObject show = report?["show"]?.AsObject() ?? report;
        if (show != null && show["courses"] == null)
        {
            Console.Error.WriteLine($"{against} is not a report of the all-courses scene: {report?["error"]}");
            return 2;
        }
        int differences = 0, compared = 0;
        foreach (string path in charts)
        {
            string text = Read(path);
            var info = SongInfo.Read(text);
            // The video's clock when it is given (so both play the same frames), else the game's own.
            double? begin = show?["begin"]?.GetValue<double>(), end = show?["end"]?.GetValue<double>();
            foreach (var difficulty in new[] { Difficulty.Ura, Difficulty.Oni, Difficulty.Hard, Difficulty.Normal, Difficulty.Easy })
            {
                var block = info.Block(difficulty, "single");
                if (block == null || !block.HasNotes) continue;
                // As the game's SongDefinition.ParseBlock: the block's own COURSE and side.
                var chart = TjaParser.Parse(text, block.Course, block.Side);
                var result = Play(chart, forced, fps, begin, end);
                result["chart"] = Path.GetFileName(path);
                result["course"] = SongInfo.CourseName(difficulty);
                result["level"] = block.Level;
                Console.WriteLine(result.ToJsonString());
                if (show == null) continue;

                var theirs = show["courses"]!.AsArray().FirstOrDefault(c => (string)c!["difficulty"] == SongInfo.CourseName(difficulty));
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
        if (show != null)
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
