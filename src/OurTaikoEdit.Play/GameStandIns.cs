using System;
using System.Text;

namespace OurTaiko
{
    // What the lyric files in Game/ use of the rest of the game: its log (OurTaikoPlay Core/Log.cs)
    // and how it reads a text file (Core/LocalSongScanner.cs).
    public static class Log
    {
        // Told what the game would write to its log (a lyric file left out, and why).
        public static event Action<string, string> Warned;

        public static void Warn(string tag, string message) => Warned?.Invoke(tag, message);
    }

    public static class LocalSongScanner
    {
        static LocalSongScanner() => Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);

        // A BOM decides; without one the file is UTF-8 when it decodes cleanly, otherwise
        // Shift-JIS (code page 932). The game's own rule, for charts and lyric files alike.
        public static string ReadText(byte[] bytes)
        {
            if (bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF)
                return new UTF8Encoding(false).GetString(bytes, 3, bytes.Length - 3);
            if (bytes.Length >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE) return Encoding.Unicode.GetString(bytes, 2, bytes.Length - 2);
            if (bytes.Length >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF) return Encoding.BigEndianUnicode.GetString(bytes, 2, bytes.Length - 2);
            try { return new UTF8Encoding(false, true).GetString(bytes); }
            catch (DecoderFallbackException) { }
            try { return Encoding.GetEncoding(932).GetString(bytes); }
            catch (Exception error) when (error is ArgumentException || error is NotSupportedException) { }
            return new UTF8Encoding(false).GetString(bytes);
        }
    }
}
