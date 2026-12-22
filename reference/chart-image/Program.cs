using System.Text.Encodings.Web;
using System.Text.Json;
using OurTaikoEdit.Mods.ChartImage;

var json = new JsonSerializerOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
foreach (string file in args.SelectMany(a => Directory.Exists(a) ? Directory.GetFiles(a, "*.png").Order(StringComparer.Ordinal) : new[] { a }.AsEnumerable()))
{
    object result;
    try
    {
        var chart = ChartImageDecoder.Decode(file);
        result = new
        {
            file = Path.GetFileName(file), bpm = chart.Bpm, pixelsPerBeat = chart.PixelsPerBeat, balloonHits = chart.BalloonHits,
            measures = chart.Measures.Select(m => new
            {
                number = m.Number, beats = m.Beats, notes = string.Concat(m.Notes),
                commands = m.Commands.Select(c => new { noteIndex = c.NoteIndex, text = c.Text }), unread = m.Unread,
            }),
        };
    }
    catch (DecodeException e) { result = new { file = Path.GetFileName(file), error = e.Message }; }
    Console.WriteLine(JsonSerializer.Serialize(result, json));
}

namespace OurTaikoEdit.Core.Localization
{
    // The reasons by their key, for the comparison: the words are the app's.
    static class Loc
    {
        public static string T(string key) => key;
        public static string F(string key, params object?[] args)
            => key + "(" + string.Join("|", args.Select(a => Convert.ToString(a, System.Globalization.CultureInfo.InvariantCulture))) + ")";
    }
}
