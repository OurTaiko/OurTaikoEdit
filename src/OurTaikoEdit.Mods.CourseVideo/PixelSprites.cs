using Avalonia;
using Avalonia.Media;
using Avalonia.Media.Imaging;
using OurTaikoEdit.App.Controls;

namespace OurTaikoEdit.Mods.CourseVideo;

// Sprites at the video's own pixels. A sheet drawn larger or smaller than itself is filtered by
// Skia each time it is drawn (some 3 ns a pixel on the processor); one drawn at its own size is
// copied, six or seven times faster. So each sprite is drawn once at the size it is shown at, with
// high-quality filtering, and then copied each frame. Skia puts a sprite drawn at its own size on
// whole pixels, so it is made at each quarter of a pixel it may stand at: where it is drawn is
// kept to an eighth of a pixel, as a sheet filtered each frame keeps it.
//
// Whether a draw is made so depends on that draw alone, never on what was drawn before: a frame is
// the same however the video's frames are shared out among the processes drawing them.
public sealed class PixelSprites
{
    const int Phases = 4;
    // Larger than this (in pixels) is drawn as before unless it is steady: a size it is shown at
    // for long (the caller says), not one of many it passes through as it grows.
    const int MostArea = 512 * 512;

    // The most the sprites kept may take: past it they all go and are made again as they are drawn
    // (a sprite is the same whenever it is made, so the frames are too). A song keeps some 60 MB.
    const long MostBytes = 192L << 20;

    readonly record struct Key(IImage Image, Rect Source, int Width, int Height, int X, int Y);
    readonly Dictionary<Key, Bitmap> made = new();
    long bytes;

    // How many sprites are kept (for a test).
    public int Count => made.Count;

    // `source` of `image` drawn into `dest`, which `toPixels` (a scale and an offset, no turn)
    // takes to the video's pixels; false when it is not to be drawn so (the caller draws it).
    public bool Draw(DrawingContext ctx, Matrix toPixels, IImage image, Rect source, Rect dest, bool steady = false)
    {
        if (toPixels.M12 != 0 || toPixels.M21 != 0 || !toPixels.TryInvert(out var back)) return false;
        var r = dest.TransformToAABB(toPixels);
        int w = (int)Math.Round(r.Width), h = (int)Math.Round(r.Height);
        if (w < 1 || h < 1 || (!steady && (long)w * h > MostArea)) return false;
        double left = Math.Floor(r.X), top = Math.Floor(r.Y);
        int px = (int)Math.Round((r.X - left) * Phases), py = (int)Math.Round((r.Y - top) * Phases);
        if (px == Phases) { left++; px = 0; }
        if (py == Phases) { top++; py = 0; }
        var key = new Key(image, source, w, h, px, py);
        if (!made.TryGetValue(key, out var sprite))
        {
            long more = 4L * (w + 1) * (h + 1);
            if (bytes + more > MostBytes)
            {
                // What was drawn with them is in the frame already (Skia draws them as it is told).
                foreach (var old in made.Values) old.Dispose();
                made.Clear();
                bytes = 0;
            }
            made[key] = sprite = Make(image, source, w, h, px, py);
            bytes += more;
        }
        var size = sprite.PixelSize;
        // Back to the video's pixels (the scale is 1 again once a float), the sprite as it is.
        using (ctx.PushTransform(back))
            ctx.DrawImage(sprite, new Rect(0, 0, size.Width, size.Height), new Rect(left, top, size.Width, size.Height));
        return true;
    }

    static Bitmap Make(IImage image, Rect source, int w, int h, int px, int py)
    {
        var target = new RenderTargetBitmap(new PixelSize(w + (px > 0 ? 1 : 0), h + (py > 0 ? 1 : 0)));
        using (var ctx = target.CreateDrawingContext())
        using (ctx.PushRenderOptions(new RenderOptions { BitmapInterpolationMode = BitmapInterpolationMode.HighQuality }))
            ctx.DrawImage(image, source, new Rect((double)px / Phases, (double)py / Phases, w, h));
        return PlaySprites.Freeze(target);
    }
}
