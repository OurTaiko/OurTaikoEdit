using System.Runtime.Intrinsics;
using System.Runtime.Intrinsics.X86;

namespace OurTaikoEdit.App.Export;

// A frame's RGBA or BGRA pixels as YUV 4:2:0 (planar: all of Y, then U, then V, each chroma sample the
// average of a 2×2 block), BT.709 in the video range (16–235, 16–240): what x264 encodes. Done here,
// on every core, rather than by ffmpeg on one; it also makes what goes through the pipe 3/8 of the size.
// With AVX2, 32 pixels of each of a pair of rows at a time (the same integer sums, so the same bytes).
public static class Yuv420
{
    // The bytes of a frame of this size (even width and height).
    public static int Size(int width, int height) => width * height * 3 / 2;

    // BT.709 limited range, ×65536: Y from R, G, B, and the chroma differences.
    const int YR = 11966, YG = 40254, YB = 4064;            // 0.1826, 0.6142, 0.0620
    const int UR = -6596, UG = -22189, UB = 28785;          // -0.1006, -0.3386, 0.4392
    const int VR = 28785, VG = -26145, VB = -2640;          // 0.4392, -0.3989, -0.0403
    const int Half = 1 << 15;

    // parallel: the rows shared out over every core. A copy drawing frames (ProcessFrames) does
    // without: the copies already keep every core busy, and sharing each frame out among them all
    // would cost more than the work.
    public static void Convert(ReadOnlySpan<byte> pixels, Span<byte> yuv, int width, int height, bool rgba, bool parallel = true)
    {
        if ((width | height) % 2 != 0) throw new ArgumentException("The width and height have to be even.");
        if (pixels.Length < width * height * 4 || yuv.Length < Size(width, height)) throw new ArgumentException("A buffer is too small.");
        unsafe
        {
            fixed (byte* src = pixels)
            fixed (byte* dst = yuv)
            {
                int pairs = height / 2;
                if (!parallel)
                {
                    for (int pair = 0; pair < pairs; pair++) RowPair(src, dst, width, height, pair, rgba);
                    return;
                }
                var s = (IntPtr)src;
                var d = (IntPtr)dst;
                // About 16 pairs of rows a piece: enough work per piece, enough pieces for every core.
                int pieces = Math.Max(1, Math.Min(pairs, Environment.ProcessorCount * 4));
                Parallel.For(0, pieces, piece =>
                {
                    int from = pairs * piece / pieces, to = pairs * (piece + 1) / pieces;
                    for (int pair = from; pair < to; pair++) RowPair((byte*)s, (byte*)d, width, height, pair, rgba);
                });
            }
        }
    }

    // Rows `top`…`top + rows` of the frame (both even), their pixels alone in `band`, into the
    // frame's YUV: the rest of it as it was.
    public static void ConvertRows(ReadOnlySpan<byte> band, Span<byte> yuv, int width, int height, int top, int rows, bool rgba)
    {
        if ((width | height | top | rows) % 2 != 0) throw new ArgumentException("The width, height, top and rows have to be even.");
        if (top < 0 || rows < 0 || top + rows > height) throw new ArgumentException("The rows are not the frame's.");
        if (band.Length < width * rows * 4 || yuv.Length < Size(width, height)) throw new ArgumentException("A buffer is too small.");
        unsafe
        {
            fixed (byte* src = band)
            fixed (byte* dst = yuv)
            {
                // As if `band` were the whole frame: only its own rows are read.
                byte* frame = src - (nint)top * width * 4;
                for (int pair = top / 2; pair < (top + rows) / 2; pair++) RowPair(frame, dst, width, height, pair, rgba);
            }
        }
    }

    static unsafe void RowPair(byte* src, byte* dst, int width, int height, int pair, bool rgba)
    {
        int stride = width * 4;
        byte* top = src + (2 * pair) * stride, bottom = top + stride;
        byte* y0 = dst + (2 * pair) * width, y1 = y0 + width;
        byte* u = dst + width * height + pair * (width / 2);
        byte* v = dst + width * height + width * height / 4 + pair * (width / 2);
        // What AVX2 did not reach (all of it without), a block at a time.
        int x = Avx2.IsSupported ? Blocks(top, bottom, y0, y1, u, v, width, rgba) : 0;
        int r = rgba ? 0 : 2, b = rgba ? 2 : 0;
        for (; x < width; x += 2)
        {
            byte* p = top + x * 4, q = bottom + x * 4;
            int r0 = p[r], g0 = p[1], b0 = p[b], r1 = p[4 + r], g1 = p[5], b1 = p[4 + b];
            int r2 = q[r], g2 = q[1], b2 = q[b], r3 = q[4 + r], g3 = q[5], b3 = q[4 + b];
            y0[x] = (byte)(16 + ((YR * r0 + YG * g0 + YB * b0 + Half) >> 16));
            y0[x + 1] = (byte)(16 + ((YR * r1 + YG * g1 + YB * b1 + Half) >> 16));
            y1[x] = (byte)(16 + ((YR * r2 + YG * g2 + YB * b2 + Half) >> 16));
            y1[x + 1] = (byte)(16 + ((YR * r3 + YG * g3 + YB * b3 + Half) >> 16));
            // The block's sums, so the average is taken once (÷4 in the shift).
            int rs = r0 + r1 + r2 + r3, gs = g0 + g1 + g2 + g3, bs = b0 + b1 + b2 + b3;
            u[x / 2] = (byte)(128 + ((UR * rs + UG * gs + UB * bs + (Half << 2)) >> 18));
            v[x / 2] = (byte)(128 + ((VR * rs + VG * gs + VB * bs + (Half << 2)) >> 18));
        }
    }

    // 32 pixels of both rows at a time, each pixel a 32-bit lane; returns how far it got.
    static unsafe int Blocks(byte* top, byte* bottom, byte* y0, byte* y1, byte* u, byte* v, int width, bool rgba)
    {
        int rShift = rgba ? 0 : 16, bShift = rgba ? 16 : 0;
        int x = 0;
        for (; x + 32 <= width; x += 32)
        {
            int* t = (int*)(top + x * 4), w = (int*)(bottom + x * 4);
            var (tr0, tg0, tb0) = Split(Vector256.Load(t), rShift, bShift);
            var (tr1, tg1, tb1) = Split(Vector256.Load(t + 8), rShift, bShift);
            var (tr2, tg2, tb2) = Split(Vector256.Load(t + 16), rShift, bShift);
            var (tr3, tg3, tb3) = Split(Vector256.Load(t + 24), rShift, bShift);
            var (br0, bg0, bb0) = Split(Vector256.Load(w), rShift, bShift);
            var (br1, bg1, bb1) = Split(Vector256.Load(w + 8), rShift, bShift);
            var (br2, bg2, bb2) = Split(Vector256.Load(w + 16), rShift, bShift);
            var (br3, bg3, bb3) = Split(Vector256.Load(w + 24), rShift, bShift);
            StoreBytes(y0 + x, Luma(tr0, tg0, tb0), Luma(tr1, tg1, tb1), Luma(tr2, tg2, tb2), Luma(tr3, tg3, tb3));
            StoreBytes(y1 + x, Luma(br0, bg0, bb0), Luma(br1, bg1, bb1), Luma(br2, bg2, bb2), Luma(br3, bg3, bb3));
            // Each 2×2 block's sums: the two rows added, then each pair of neighbours (16 blocks).
            var rsA = Pairs(tr0 + br0, tr1 + br1);
            var rsB = Pairs(tr2 + br2, tr3 + br3);
            var gsA = Pairs(tg0 + bg0, tg1 + bg1);
            var gsB = Pairs(tg2 + bg2, tg3 + bg3);
            var bsA = Pairs(tb0 + bb0, tb1 + bb1);
            var bsB = Pairs(tb2 + bb2, tb3 + bb3);
            StoreBytes(u + x / 2, Chroma(rsA, gsA, bsA, UR, UG, UB), Chroma(rsB, gsB, bsB, UR, UG, UB));
            StoreBytes(v + x / 2, Chroma(rsA, gsA, bsA, VR, VG, VB), Chroma(rsB, gsB, bsB, VR, VG, VB));
        }
        return x;
    }

    static (Vector256<int> R, Vector256<int> G, Vector256<int> B) Split(Vector256<int> pixels, int rShift, int bShift)
    {
        var mask = Vector256.Create(0xFF);
        return (Vector256.ShiftRightLogical(pixels, rShift) & mask,
                Vector256.ShiftRightLogical(pixels, 8) & mask,
                Vector256.ShiftRightLogical(pixels, bShift) & mask);
    }

    static Vector256<int> Luma(Vector256<int> r, Vector256<int> g, Vector256<int> b) =>
        Vector256.Create(16) + Vector256.ShiftRightArithmetic(r * YR + g * YG + b * YB + Vector256.Create(Half), 16);

    static Vector256<int> Chroma(Vector256<int> rs, Vector256<int> gs, Vector256<int> bs, int cr, int cg, int cb) =>
        Vector256.Create(128) + Vector256.ShiftRightArithmetic(rs * cr + gs * cg + bs * cb + Vector256.Create(Half << 2), 18);

    // Neighbouring lanes added, in order: a's four pairs, then b's (hadd works within each half).
    static Vector256<int> Pairs(Vector256<int> a, Vector256<int> b) =>
        Avx2.Permute4x64(Avx2.HorizontalAdd(a, b).AsInt64(), 0b11_01_10_00).AsInt32();

    // 32 samples, each in 0–255, as bytes in order.
    static unsafe void StoreBytes(byte* to, Vector256<int> a, Vector256<int> b, Vector256<int> c, Vector256<int> d) =>
        Vector256.Narrow(Vector256.Narrow(a, b).AsUInt16(), Vector256.Narrow(c, d).AsUInt16()).Store(to);

    // 16 samples.
    static unsafe void StoreBytes(byte* to, Vector256<int> a, Vector256<int> b)
    {
        var s = Vector256.Narrow(a, b).AsUInt16();
        Vector128.Narrow(s.GetLower(), s.GetUpper()).Store(to);
    }
}
