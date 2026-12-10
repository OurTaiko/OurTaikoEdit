using Avalonia;
using Avalonia.Headless.XUnit;
using Avalonia.Media.Imaging;
using OurTaiko;
using OurTaikoEdit.App.Controls;
using OurTaikoEdit.App.Stage;
using OurTaikoEdit.App.ViewModels;
using OurTaikoEdit.Tja;

namespace OurTaikoEdit.UiTests;

// The game's published backdrops, downloaded and drawn: only when OURTAIKOEDIT_STAGE_NETWORK is
// set (to the folder the files are kept in), since it reads distrib.ourtaiko.org. The pictures go
// to the screenshots folder to be looked at.
public class StageRealTests
{
    // 120 BPM: don every beat for 16 measures, then a long drumroll.
    static TaikoChart Chart()
    {
        var text = new System.Text.StringBuilder("BPM:120\nOFFSET:0\nCOURSE:Easy\nLEVEL:1\n#START\n");
        for (int i = 0; i < 16; i++) text.Append("1111,\n");
        text.Append("5000000000000008,\n1111,\n#END\n");
        return new TjaLanguage().Analyze(text.ToString(), 0).Chart!;
    }

    [AvaloniaTheory]
    [InlineData("TOHO")]
    [InlineData("MIKU")]
    [InlineData("")]
    public async Task APublishedBackdropIsDownloadedAndDrawn(string preset)
    {
        string? folder = Environment.GetEnvironmentVariable("OURTAIKOEDIT_STAGE_NETWORK");
        Assert.SkipWhen(string.IsNullOrEmpty(folder), "OURTAIKOEDIT_STAGE_NETWORK is not set");
        var store = new StageStore(folder!);
        var spec = await store.PrepareAsync(preset, new Random(7), TestContext.Current.CancellationToken);
        Assert.NotNull(spec);
        if (preset.Length > 0) Assert.Equal(preset, spec.Choice.Preset);
        var stage = StageBackdrop.Load(spec);
        Assert.NotNull(stage);

        double now = 0;
        var (play, error) = PlayViewModel.Create(Chart(), "Stage " + preset, "", null, BranchRoute.Normal, null, 0, false, () => { }, () => now, stage: stage);
        Assert.Null(error);
        play!.Auto = true;
        var view = new PlayStage { DataContext = play };
        view.Measure(new Size(1280, 720));
        view.Arrange(new Rect(0, 0, 1280, 720));
        using var target = new RenderTargetBitmap(new PixelSize(1280, 720));
        string shots = Environment.GetEnvironmentVariable("OURTAIKOEDIT_SCREENSHOTS") is { Length: > 0 } dir ? dir : Path.Combine(AppContext.BaseDirectory, "screenshots");
        Directory.CreateDirectory(shots);
        string name = preset.Length > 0 ? preset.ToLowerInvariant() : "random";
        // What a copy of the app drawing a video's frames is told survives the trip as JSON, and it draws the backdrop.
        var told = System.Text.Json.JsonSerializer.Deserialize(System.Text.Json.JsonSerializer.Serialize(
            new OurTaikoEdit.App.Export.FrameRequest("BPM:120\nCOURSE:Oni\n#START\n1111,\n#END\n", 0, "", "", 0, 0, false, false, 320, 180, 30, null, spec),
            OurTaikoEdit.App.Export.FrameJson.Default.FrameRequest), OurTaikoEdit.App.Export.FrameJson.Default.FrameRequest)!;
        Assert.Equal(spec.Files.Count, told.Stage!.Files.Count);
        Assert.Equal(spec.Choice, told.Stage.Choice);
        var (frames, why) = told.Open();
        Assert.True(frames != null, why);
        using (frames)
        {
            var pixels = new byte[320 * 180 * 4];
            unsafe { fixed (byte* at = pixels) frames!.Draw((IntPtr)at, pixels.Length); }
            // The header's corner is not the black of a stage without its art.
            Assert.Contains(pixels.Take(4 * 320 * 20), v => v > 40 && v < 255);
        }

        foreach (double at in new[] { 1.0, 12.0, 30.0, 33.5 })
        {
            while (play.Time < at && !play.Finished) { now += 1 / 60.0; play.Tick(); }
            target.Render(view);
            Assert.True(view.StageClips > 0);
            target.Save(Path.Combine(shots, $"stage-{name}-{at:0}.png"));
        }
    }
}
