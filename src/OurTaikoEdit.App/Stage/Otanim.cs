using System.IO.Compression;
using System.Text;

namespace OurTaikoEdit.App.Stage;

// An .otanim file: baked 2D cut-out animation. One picture, parts (triangles with fixed texture
// coordinates) and clips whose frames give every drawn part's vertex positions. The format is
// SPEC.md of the otanim repository (github.com/OurTaiko/otanim); this reader follows OurTaikoPlay's
// (Runtime/Chara/Otanim.cs), which the stage's files are made for.
public sealed class Otanim
{
    public const int Version = 1;

    public enum Blend : byte { Normal = 0, Additive = 1, Multiply = 2, Screen = 3 }

    public sealed class Part
    {
        public string Name = "";
        public Blend Blend;
        // u, v pairs, 0..1, v down from the picture's top.
        public float[] UVs = [];
        public ushort[] Indices = [];
        public int Vertices => UVs.Length / 2;
    }

    public struct Draw
    {
        public int Part;
        public byte R, G, B, A;
        // Into Clip.Positions, 2 floats a vertex.
        public int Offset;
    }

    public sealed class Clip
    {
        public string Name = "";
        public float Fps;
        public bool Loop;
        // The frame a loop goes back to: the frames before it are an intro played once.
        public int LoopStart;
        public Draw[][] Frames = [];
        // Every frame's vertices, x, y in units (y up).
        public float[] Positions = [];

        // A loop's frames cover [0, n/fps) the first time, then wrap to LoopStart; a one-shot's
        // last frame is its end.
        public float Duration => Loop ? Frames.Length / Fps : Math.Max(0, Frames.Length - 1) / Fps;
    }

    public string Name = "";
    // The picture's colours are already multiplied by its alpha.
    public bool Premultiplied;
    // The view, in units, y up.
    public float Left, Bottom, Right, Top;
    public float Unit;
    // The picture, a PNG.
    public byte[] Texture = [];
    public Part[] Parts = [];
    public Clip[] Clips = [];

    public float ViewWidth => Right - Left;
    public float ViewHeight => Top - Bottom;

    public Clip? Find(string name)
    {
        foreach (var c in Clips) if (c.Name == name) return c;
        return null;
    }

    sealed class Reader(byte[] b)
    {
        int p;
        public bool AtEnd => p >= b.Length;
        void Need(int n) { if (n < 0 || p + n > b.Length) throw new InvalidDataException("the otanim file ends early"); }
        public byte U8() { Need(1); return b[p++]; }
        public ushort U16() { Need(2); var v = (ushort)(b[p] | b[p + 1] << 8); p += 2; return v; }
        public short I16() => (short)U16();
        public uint U32() { Need(4); var v = (uint)(b[p] | b[p + 1] << 8 | b[p + 2] << 16 | b[p + 3] << 24); p += 4; return v; }
        public float F32() => BitConverter.Int32BitsToSingle((int)U32());
        public byte[] Bytes(int n) { Need(n); var v = new byte[n]; Buffer.BlockCopy(b, p, v, 0, n); p += n; return v; }
        public string Str() => Encoding.UTF8.GetString(Bytes(U16()));
    }

    static byte[] Inflate(byte[] data)
    {
        using var input = new MemoryStream(data);
        using var z = new DeflateStream(input, CompressionMode.Decompress);
        using var output = new MemoryStream();
        z.CopyTo(output);
        return output.ToArray();
    }

    public static bool IsOtanim(byte[] bytes) => bytes is { Length: >= 8 } && bytes[0] == 'O' && bytes[1] == 'T' && bytes[2] == 'A' && bytes[3] == 'N';

    // Throws InvalidDataException for a file that is not one.
    public static Otanim Parse(byte[] bytes)
    {
        if (!IsOtanim(bytes)) throw new InvalidDataException("not an otanim file");
        var head = new Reader(bytes);
        head.Bytes(4);
        int version = head.U16();
        if (version != Version) throw new InvalidDataException("otanim version " + version + " is not supported");
        var file = new Otanim { Premultiplied = (head.U16() & 1) != 0 };
        int partCount = -1, clipCount = 0;
        bool parts = false, texture = false;
        var clips = new List<Clip>();
        while (!head.AtEnd)
        {
            string tag = Encoding.ASCII.GetString(head.Bytes(4));
            byte[] payload = head.Bytes(checked((int)head.U32()));
            switch (tag)
            {
                case "INFO":
                {
                    var r = new Reader(payload);
                    (file.Left, file.Bottom, file.Right, file.Top) = (r.F32(), r.F32(), r.F32(), r.F32());
                    file.Unit = r.F32();
                    partCount = r.U16();
                    clipCount = r.U16();
                    file.Name = r.Str();
                    break;
                }
                case "TEXR":
                    file.Texture = payload;
                    texture = true;
                    break;
                case "PART":
                {
                    if (partCount < 0) throw new InvalidDataException("PART before INFO");
                    var r = new Reader(Inflate(payload));
                    file.Parts = new Part[partCount];
                    for (int i = 0; i < partCount; i++)
                    {
                        var part = new Part { Name = r.Str(), Blend = (Blend)r.U8() };
                        int vc = r.U16(), ic = r.U16();
                        part.UVs = new float[vc * 2];
                        for (int j = 0; j < vc * 2; j++) part.UVs[j] = r.U16() / 65535f;
                        part.Indices = new ushort[ic];
                        for (int j = 0; j < ic; j++)
                        {
                            part.Indices[j] = r.U16();
                            if (part.Indices[j] >= vc) throw new InvalidDataException("part " + part.Name + " indexes past its vertices");
                        }
                        file.Parts[i] = part;
                    }
                    parts = true;
                    break;
                }
                case "CLIP":
                    if (!parts) throw new InvalidDataException("CLIP before PART");
                    clips.Add(ReadClip(new Reader(Inflate(payload)), file));
                    break;
                // Unknown chunks are skipped: later versions may add some.
            }
        }
        if (!texture || !parts || clips.Count != clipCount || clipCount == 0)
            throw new InvalidDataException("the otanim file is missing INFO, TEXR, PART or a CLIP");
        if (!(file.ViewWidth > 0) || !(file.ViewHeight > 0)) throw new InvalidDataException("the otanim view is empty");
        file.Clips = clips.ToArray();
        return file;
    }

    static Clip ReadClip(Reader r, Otanim file)
    {
        var clip = new Clip { Name = r.Str(), Fps = r.F32() };
        clip.Loop = (r.U8() & 1) != 0;
        uint frameCount = r.U32(), loopStart = r.U32();
        if (frameCount == 0 || frameCount > 1_000_000 || !(clip.Fps > 0)) throw new InvalidDataException("clip " + clip.Name + " has no frames or no rate");
        if (loopStart >= frameCount || (!clip.Loop && loopStart != 0)) throw new InvalidDataException("clip " + clip.Name + " loops back to a frame it does not have");
        clip.LoopStart = (int)loopStart;
        clip.Frames = new Draw[frameCount][];
        var positions = new List<float>();
        var previous = new Dictionary<int, short[]>();
        for (int f = 0; f < frameCount; f++)
        {
            var draws = new Draw[r.U16()];
            var now = new Dictionary<int, short[]>();
            for (int d = 0; d < draws.Length; d++)
            {
                int part = r.U16();
                if (part >= file.Parts.Length) throw new InvalidDataException("clip " + clip.Name + " draws a part that is not there");
                bool delta = (r.U8() & 1) != 0;
                var draw = new Draw { Part = part, R = r.U8(), G = r.U8(), B = r.U8(), A = r.U8(), Offset = positions.Count };
                int n = file.Parts[part].UVs.Length;
                short[]? before = null;
                if (delta && !previous.TryGetValue(part, out before))
                    throw new InvalidDataException("clip " + clip.Name + " frame " + f + " is a change of a part the frame before does not draw");
                var q = new short[n];
                for (int i = 0; i < n; i++)
                {
                    q[i] = r.I16();
                    if (delta) q[i] = unchecked((short)(q[i] + before![i]));
                    positions.Add(q[i] * file.Unit);
                }
                draws[d] = draw;
                now[part] = q;
            }
            previous = now;
            clip.Frames[f] = draws;
        }
        clip.Positions = positions.ToArray();
        return clip;
    }

    // The frame at t seconds into the clip and how far toward the next (0..1); next is -1 when
    // there is none to ease toward (a one-shot's end).
    public static void FrameAt(Clip clip, double seconds, out int frame, out int next, out float toward)
    {
        int n = clip.Frames.Length;
        double at = Math.Max(0, seconds) * clip.Fps;
        if (clip.Loop)
        {
            // The intro (frames before LoopStart) once, then LoopStart..n-1 over and over.
            int start = clip.LoopStart;
            if (at >= n) at = start + (at - start) % (n - start);
            frame = Math.Min(n - 1, (int)at);
            next = frame + 1 < n ? frame + 1 : start;
        }
        else
        {
            frame = Math.Min(n - 1, (int)at);
            next = frame + 1 < n ? frame + 1 : -1;
        }
        toward = next < 0 ? 0 : (float)(at - Math.Floor(at));
    }
}
