using System;
using System.Globalization;

// The little of UnityEngine that the game's files in Game/ use (the lyric files' colours, points
// and arithmetic), so they are copied unchanged.
namespace UnityEngine
{
    public struct Color32
    {
        public byte r, g, b, a;

        public Color32(byte r, byte g, byte b, byte a) { this.r = r; this.g = g; this.b = b; this.a = a; }
    }

    public struct Color
    {
        public float r, g, b, a;

        public Color(float r, float g, float b, float a) { this.r = r; this.g = g; this.b = b; this.a = a; }

        public static implicit operator Color32(Color c) => new Color32(Byte(c.r), Byte(c.g), Byte(c.b), Byte(c.a));

        static byte Byte(float v) => (byte)Math.Round(Mathf.Clamp01(v) * 255f);
    }

    public struct Vector2 : IEquatable<Vector2>
    {
        public float x, y;

        public Vector2(float x, float y) { this.x = x; this.y = y; }

        public static Vector2 Lerp(Vector2 a, Vector2 b, float t)
        {
            t = Mathf.Clamp01(t);
            return new Vector2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
        }

        public static Vector2 Scale(Vector2 a, Vector2 b) => new Vector2(a.x * b.x, a.y * b.y);

        public bool Equals(Vector2 other) => x == other.x && y == other.y;
        public override bool Equals(object obj) => obj is Vector2 other && Equals(other);
        public override int GetHashCode() => HashCode.Combine(x, y);
        public static bool operator ==(Vector2 a, Vector2 b) => a.Equals(b);
        public static bool operator !=(Vector2 a, Vector2 b) => !a.Equals(b);
    }

    public static class Mathf
    {
        public static int Clamp(int value, int min, int max) => value < min ? min : value > max ? max : value;
        public static float Clamp(float value, float min, float max) => value < min ? min : value > max ? max : value;
        public static float Clamp01(float value) => Clamp(value, 0f, 1f);
        public static float Min(float a, float b) => Math.Min(a, b);
        public static float Max(float a, float b) => Math.Max(a, b);
    }

    public static class ColorUtility
    {
        // #RGB, #RGBA, #RRGGBB, #RRGGBBAA, or one of Unity's colour names.
        public static bool TryParseHtmlString(string htmlString, out Color color)
        {
            color = default;
            if (string.IsNullOrEmpty(htmlString)) return false;
            string s = htmlString.Trim();
            if (!s.StartsWith("#"))
            {
                uint named;
                switch (s.ToLowerInvariant())
                {
                    case "red": named = 0xFF0000FF; break;
                    case "cyan": case "aqua": named = 0x00FFFFFF; break;
                    case "blue": named = 0x0000FFFF; break;
                    case "darkblue": named = 0x0000A0FF; break;
                    case "lightblue": named = 0xADD8E6FF; break;
                    case "purple": named = 0x800080FF; break;
                    case "yellow": named = 0xFFFF00FF; break;
                    case "lime": named = 0x00FF00FF; break;
                    case "fuchsia": case "magenta": named = 0xFF00FFFF; break;
                    case "white": named = 0xFFFFFFFF; break;
                    case "silver": named = 0xC0C0C0FF; break;
                    case "grey": case "gray": named = 0x808080FF; break;
                    case "black": named = 0x000000FF; break;
                    case "orange": named = 0xFFA500FF; break;
                    case "brown": named = 0xA52A2AFF; break;
                    case "maroon": named = 0x800000FF; break;
                    case "green": named = 0x008000FF; break;
                    case "olive": named = 0x808000FF; break;
                    case "navy": named = 0x000080FF; break;
                    case "teal": named = 0x008080FF; break;
                    default: return false;
                }
                color = From(named);
                return true;
            }
            string hex = s.Substring(1);
            if (hex.Length == 3 || hex.Length == 4)
            {
                var wide = new char[hex.Length * 2];
                for (int i = 0; i < hex.Length; i++) wide[i * 2] = wide[i * 2 + 1] = hex[i];
                hex = new string(wide);
            }
            if (hex.Length == 6) hex += "FF";
            if (hex.Length != 8 || !uint.TryParse(hex, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out uint value)) return false;
            color = From(value);
            return true;
        }

        static Color From(uint rgba) => new Color((rgba >> 24) / 255f, (rgba >> 16 & 0xFF) / 255f, (rgba >> 8 & 0xFF) / 255f, (rgba & 0xFF) / 255f);
    }
}
