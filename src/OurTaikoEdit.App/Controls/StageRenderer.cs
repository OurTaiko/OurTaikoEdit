using Avalonia;
using Avalonia.Media;
using Avalonia.Platform;
using Avalonia.Rendering.SceneGraph;
using Avalonia.Skia;
using OurTaikoEdit.App.Stage;
using SkiaSharp;

namespace OurTaikoEdit.App.Controls;

// Draws a backdrop's clips (StageBackdrop.Draws) on the play stage. An .otanim frame is triangles
// with a picture on them, which Avalonia's own drawing has no call for, so they are drawn with
// Skia itself (the canvas Avalonia draws on, through a custom draw operation): each frame is
// sampled into meshes here, on the UI thread, a mesh a run of parts blended alike, and the
// operation only hands them to the canvas (on the render thread, later, for a window).
public static class StageRenderer
{
    // A mesh has 16-bit indices.
    const int MostVertices = 65000;

    sealed class Mesh
    {
        public required SKShader Shader;
        public required SKBlendMode Blend;
        public required SKPoint[] Positions, Texture;
        public required SKColor[] Colours;
        public required ushort[] Indices;
    }

    // The clips, back to front, in stage pixels (the context's transform puts the stage in the window).
    public static void Draw(DrawingContext ctx, IReadOnlyList<StageDraw> draws, Rect bounds)
    {
        if (draws.Count == 0) return;
        var meshes = new List<Mesh>();
        foreach (var draw in draws) Sample(draw, meshes);
        if (meshes.Count > 0) ctx.Custom(new Operation(meshes, bounds));
    }

    // How many meshes the clips make (tests).
    public static int Meshes(IReadOnlyList<StageDraw> draws)
    {
        var meshes = new List<Mesh>();
        foreach (var draw in draws) Sample(draw, meshes);
        return meshes.Count;
    }

    // Otanim.Sample of the game: the frame at the clip's time, eased toward the next where the
    // same part is in both, fitted into the box keeping the view's aspect.
    static void Sample(StageDraw draw, List<Mesh> meshes)
    {
        if (draw.Alpha <= 0) return;
        var file = draw.File.File;
        var clip = draw.Clip;
        Otanim.FrameAt(clip, draw.Seconds, out int f, out int nf, out float t);
        var frame = clip.Frames[f];
        var next = nf >= 0 && t > 0 ? clip.Frames[nf] : null;
        var box = draw.Box;
        double scale = Math.Min(box.Width / file.ViewWidth, box.Height / file.ViewHeight);
        // The view's centre on the box's; y up in the file, down on the stage.
        double cx = box.Center.X + draw.Dx, cy = box.Center.Y + draw.Dy;
        double vx = (file.Left + file.Right) / 2, vy = (file.Bottom + file.Top) / 2;
        float width = draw.File.Picture.Width, height = draw.File.Picture.Height;
        float shade = Math.Clamp(draw.Shade, 0, 1), alpha = Math.Clamp(draw.Alpha, 0, 1);

        var positions = new List<SKPoint>();
        var texture = new List<SKPoint>();
        var colours = new List<SKColor>();
        var indices = new List<ushort>();
        var blend = SKBlendMode.SrcOver;
        void Flush()
        {
            if (indices.Count > 0)
                meshes.Add(new Mesh { Shader = draw.File.Shader, Blend = blend, Positions = positions.ToArray(), Texture = texture.ToArray(), Colours = colours.ToArray(), Indices = indices.ToArray() });
            positions.Clear(); texture.Clear(); colours.Clear(); indices.Clear();
        }

        foreach (var d in frame)
        {
            var part = file.Parts[d.Part];
            var wanted = part.Blend switch
            {
                Otanim.Blend.Additive => SKBlendMode.Plus,
                Otanim.Blend.Multiply => SKBlendMode.Multiply,
                Otanim.Blend.Screen => SKBlendMode.Screen,
                _ => SKBlendMode.SrcOver,
            };
            int count = part.Vertices;
            if (wanted != blend || positions.Count + count > MostVertices) Flush();
            blend = wanted;
            int nextOffset = -1;
            float r = d.R, g = d.G, b = d.B, a = d.A;
            if (next != null)
                foreach (var n in next)
                    if (n.Part == d.Part)
                    {
                        nextOffset = n.Offset;
                        (r, g, b, a) = (r + (n.R - r) * t, g + (n.G - g) * t, b + (n.B - b) * t, a + (n.A - a) * t);
                        break;
                    }
            var colour = new SKColor((byte)(r * shade), (byte)(g * shade), (byte)(b * shade), (byte)(a * alpha));
            if (colour.Alpha == 0) continue;
            int start = positions.Count;
            for (int i = 0; i < count; i++)
            {
                float x = clip.Positions[d.Offset + 2 * i], y = clip.Positions[d.Offset + 2 * i + 1];
                if (nextOffset >= 0)
                {
                    x += (clip.Positions[nextOffset + 2 * i] - x) * t;
                    y += (clip.Positions[nextOffset + 2 * i + 1] - y) * t;
                }
                positions.Add(new SKPoint((float)(cx + (x - vx) * scale), (float)(cy - (y - vy) * scale)));
                texture.Add(new SKPoint(part.UVs[2 * i] * width, part.UVs[2 * i + 1] * height));
                colours.Add(colour);
            }
            foreach (ushort i in part.Indices) indices.Add((ushort)(start + i));
        }
        Flush();
    }

    sealed class Operation(List<Mesh> meshes, Rect bounds) : ICustomDrawOperation
    {
        public Rect Bounds => bounds;
        public bool HitTest(Point p) => false;
        public bool Equals(ICustomDrawOperation? other) => ReferenceEquals(this, other);
        public void Dispose() { }

        public void Render(ImmediateDrawingContext context)
        {
            if (context.TryGetFeature<ISkiaSharpApiLeaseFeature>() is not { } feature) return;
            using var lease = feature.Lease();
            var canvas = lease.SkCanvas;
            using var paint = new SKPaint { IsAntialias = true };
            foreach (var mesh in meshes)
            {
                paint.Shader = mesh.Shader;
                paint.BlendMode = mesh.Blend;
                // The picture times the part's colour (its tint and how see-through it is).
                canvas.DrawVertices(SKVertexMode.Triangles, mesh.Positions, mesh.Texture, mesh.Colours, SKBlendMode.Modulate, mesh.Indices, paint);
            }
        }
    }
}
