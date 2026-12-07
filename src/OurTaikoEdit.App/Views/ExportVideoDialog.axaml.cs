using System.Globalization;
using Avalonia.Controls;
using Avalonia.Interactivity;
using Avalonia.Platform.Storage;
using OurTaikoEdit.App.Export;
using OurTaikoEdit.App.ViewModels;
using OurTaikoEdit.Core.Localization;
using OurTaikoEdit.Core.Settings;

namespace OurTaikoEdit.App.Views;

// The preview video's size, frame rate, start, sounds, file and ffmpeg. Starts from the last
// video's choices (kept in the settings by the editor once the video is asked for).
public partial class ExportVideoDialog : Dialog
{
    static readonly (int Width, int Height, string Name)[] Sizes =
    {
        (3840, 2160, "4K"), (2560, 1440, "1440p"), (1920, 1080, "1080p"), (1600, 900, "900p"), (1280, 720, "720p"), (854, 480, "480p"),
    };
    static readonly int[] Rates = { 24, 25, 30, 50, 60, 120 };

    readonly VideoExportRequest? request;
    readonly AppSettings? settings;

    public ExportVideoDialog() => InitializeComponent();

    public ExportVideoDialog(AppSettings settings, VideoExportRequest request) : this()
    {
        this.settings = settings;
        this.request = request;

        SizeBox.ItemsSource = Sizes.Select(s => $"{s.Width} × {s.Height} ({s.Name})").Append(Loc.T("VideoCustom")).ToList();
        int size = Array.FindIndex(Sizes, s => s.Width == settings.VideoWidth && s.Height == settings.VideoHeight);
        SizeBox.SelectedIndex = size >= 0 ? size : Sizes.Length;
        foreach (var box in new[] { WidthBox, HeightBox })
        {
            box.Minimum = AppSettings.MinVideoSide;
            box.Maximum = AppSettings.MaxVideoSide;
        }
        WidthBox.Value = settings.VideoWidth;
        HeightBox.Value = settings.VideoHeight;
        SizeBox.SelectionChanged += (_, _) => { CustomSize.IsVisible = SizeBox.SelectedIndex == Sizes.Length; ShowHint(); ShowWorkers(); };
        WidthBox.ValueChanged += (_, _) => { ShowHint(); ShowWorkers(); };
        HeightBox.ValueChanged += (_, _) => { ShowHint(); ShowWorkers(); };
        CustomSize.IsVisible = SizeBox.SelectedIndex == Sizes.Length;

        FpsBox.ItemsSource = Rates.Select(r => r.ToString(CultureInfo.InvariantCulture)).Append(Loc.T("VideoCustom")).ToList();
        int rate = Array.IndexOf(Rates, settings.VideoFps);
        FpsBox.SelectedIndex = rate >= 0 ? rate : Rates.Length;
        CustomFps.Minimum = 1;
        CustomFps.Maximum = AppSettings.MaxVideoFps;
        CustomFps.Value = settings.VideoFps;
        FpsBox.SelectionChanged += (_, _) => { CustomFps.IsVisible = FpsBox.SelectedIndex == Rates.Length; ShowHint(); };
        CustomFps.ValueChanged += (_, _) => ShowHint();
        CustomFps.IsVisible = FpsBox.SelectedIndex == Rates.Length;

        RangeBox.ItemsSource = new[] { Loc.T("VideoFromStart"), Loc.T("VideoFromPlayhead") };
        RangeBox.SelectedIndex = 0;
        RangeBox.SelectionChanged += (_, _) => ShowHint();
        EncodingBox.ItemsSource = VideoEncodings.All.Select(EncodingName).ToList();
        EncodingBox.SelectedIndex = Math.Max(0, VideoEncodings.All.ToList().IndexOf(VideoEncodings.Normalize(settings.VideoEncoding)));
        EncodingBox.SelectionChanged += (_, _) => { OutputBox.Text = WithExtension(OutputBox.Text ?? ""); ShowHint(); };
        // Auto (0), then 1, 2… as many as the computer has cores.
        ShowWorkers();
        WorkersBox.SelectedIndex = Math.Clamp(settings.VideoWorkers, 0, VideoWorkers.Choices);
        HitsBox.IsChecked = request.HitSounds;
        OutputBox.Text = WithExtension(request.SuggestedOutput);
        if (request.Scenes.Count > 1)
        {
            ScenePanel.IsVisible = true;
            SceneBox.ItemsSource = request.Scenes.Select(s => s.Name).ToList();
            SceneBox.SelectedIndex = 0;
            suggested = request.Scenes[0].SuggestedOutput;
            SceneBox.SelectionChanged += (_, _) => ShowScene();
        }
        // The one chosen before, else (it is gone) the one found where ffmpeg usually is.
        FfmpegBox.Text = VideoExporter.FindFfmpeg(settings.Ffmpeg) ?? VideoExporter.FindFfmpeg(null, Tools) ?? settings.Ffmpeg ?? "";
        ShowHint();
        // A browser encodes with its own encoder and ffmpeg.wasm, and downloads the video: no
        // ffmpeg, no x264 preset, no folder to choose.
        if (OperatingSystem.IsBrowser())
        {
            FfmpegPanel.IsVisible = EncodingPanel.IsVisible = BrowseOutputButton.IsVisible = false;
            EncodingBox.SelectedIndex = Math.Max(0, VideoEncodings.All.ToList().IndexOf(VideoEncodings.Default));
            OutputBox.Text = WithExtension(request.SuggestedOutput);
        }
        else if (VideoExporter.FindFfmpeg(FfmpegBox.Text) == null) NoFfmpeg();
    }

    // The scene chosen (null: the app's own, the only one).
    VideoSceneChoice? Scene => request != null && SceneBox.SelectedIndex >= 0 && SceneBox.SelectedIndex < request.Scenes.Count ? request.Scenes[SceneBox.SelectedIndex] : null;
    string suggested = "";

    // Another scene: its file suggested where the one before's still stands, its start, and why
    // it cannot show this chart.
    void ShowScene()
    {
        if (Scene is not { } scene) return;
        if (OutputBox.Text == WithExtension(suggested)) OutputBox.Text = WithExtension(scene.SuggestedOutput);
        suggested = scene.SuggestedOutput;
        if (!scene.StartsAnywhere) RangeBox.SelectedIndex = 0;
        RangeBox.IsEnabled = scene.StartsAnywhere;
        ShowError(string.IsNullOrEmpty(scene.Unavailable) ? scene.Unavailable == null ? null : Loc.T("NothingToPlay") : scene.Unavailable);
        ShowHint();
    }

    OurTaikoEdit.Core.Ffmpeg.FfmpegTools? Tools => request?.Tools;
    CancellationTokenSource? download;

    bool FromPlayhead => RangeBox.SelectedIndex == 1;

    // The choices, Auto saying how many it is for the size chosen (the choice is kept).
    void ShowWorkers()
    {
        if (settings == null) return;
        var (width, height, _) = Chosen();
        int selected = WorkersBox.SelectedIndex;
        WorkersBox.ItemsSource = Enumerable.Range(1, VideoWorkers.Choices)
            .Select(n => n == 1 ? Loc.T("VideoWorkersOne") : n.ToString(CultureInfo.InvariantCulture))
            .Prepend(Loc.F("VideoWorkersAuto", VideoWorkers.Auto(width, height)))
            .ToList();
        if (selected >= 0) WorkersBox.SelectedIndex = selected;
    }

    // Auto is 0; else the number.
    int WorkersChosen => Math.Max(0, WorkersBox.SelectedIndex);

    // No ffmpeg: said, with the app's own to download where there is one for this platform.
    void NoFfmpeg()
    {
        ShowError(Loc.T(Tools?.Rid != null ? "VideoNoFfmpegDownload" : "VideoNoFfmpeg"));
        DownloadRow.IsVisible = Tools?.Rid != null;
    }

    async void DownloadFfmpeg(object? sender, RoutedEventArgs e)
    {
        if (Tools is not { } tools || download != null) return;
        download = new CancellationTokenSource();
        DownloadButton.IsEnabled = OkButton.IsEnabled = false;
        DownloadBar.IsVisible = true;
        DownloadBar.IsIndeterminate = true;
        ShowError(null);
        try
        {
            var manifest = await tools.FetchManifestAsync(download.Token);
            var installed = await tools.InstallAsync(manifest, new Progress<(long Done, long Total)>(p =>
            {
                DownloadBar.IsIndeterminate = false;
                DownloadBar.Value = p.Total > 0 ? (double)p.Done / p.Total : 0;
            }), download.Token);
            FfmpegBox.Text = installed.Ffmpeg;
            DownloadRow.IsVisible = false;
        }
        catch (OperationCanceledException) { }
        catch (Exception ex) when (ex is HttpRequestException or OurTaikoEdit.Core.Ffmpeg.ToolsManifestException or OurTaikoEdit.Core.Ffmpeg.FfmpegToolsException
            or IOException or UnauthorizedAccessException or InvalidDataException)
        {
            ShowError(Loc.F("FfmpegDownloadFailed", ex.Message));
        }
        finally
        {
            download.Dispose();
            download = null;
            DownloadButton.IsEnabled = OkButton.IsEnabled = true;
            DownloadBar.IsVisible = false;
        }
    }

    protected override void OnClosed(EventArgs e)
    {
        download?.Cancel();
        base.OnClosed(e);
    }
    string Encoding => EncodingBox.SelectedIndex >= 0 ? VideoEncodings.All[EncodingBox.SelectedIndex] : VideoEncodings.Default;
    bool Raw => Encoding == VideoEncodings.None;

    static string EncodingName(string encoding) => encoding switch
    {
        VideoEncodings.None => Loc.T("VideoEncodingNone"),
        VideoEncodings.Hardware => Loc.T("VideoEncodingHardware"),
        VideoEncodings.Default => Loc.F("VideoEncodingDefault", encoding),
        "ultrafast" or "superfast" or "veryfast" => Loc.F("VideoEncodingFast", encoding),
        "slow" or "slower" or "veryslow" => Loc.F("VideoEncodingSlow", encoding),
        _ => encoding,
    };

    // The path with the extension of the encoding chosen (.mp4, or .mov for frames not encoded);
    // another extension is kept, one of the two is swapped.
    string WithExtension(string path)
    {
        string want = VideoEncodings.Extension(Encoding);
        if (path.Length == 0) return path;
        string ext = Path.GetExtension(path);
        if (ext.Equals(".mp4", StringComparison.OrdinalIgnoreCase) || ext.Equals(".mov", StringComparison.OrdinalIgnoreCase))
            return path[..^ext.Length] + want;
        return path + want;
    }

    void ShowHint()
    {
        if (request == null) return;
        // (Another scene's start is its own to say.)
        Hint.IsVisible = Scene == null || SceneBox.SelectedIndex == 0;
        double start = FromPlayhead ? request.Playhead - PlayViewModel.LeadIn : request.Beginning;
        Hint.Text = Loc.F("VideoHint", start.ToString("0.0", CultureInfo.InvariantCulture));
        if (Raw && settings != null)
        {
            // Three bytes a pixel, every frame: say how big that gets.
            var (width, height, fps) = Chosen();
            double perMinute = width * (double)height * 3 * fps * 60;
            Hint.Text += " " + Loc.F("VideoRawSize", (perMinute / 1e9).ToString("0.#", CultureInfo.InvariantCulture));
        }
    }

    void ShowError(string? error)
    {
        Error.Text = error;
        Error.IsVisible = error != null;
    }

    async void BrowseOutput(object? sender, RoutedEventArgs e)
    {
        string current = OutputBox.Text?.Trim() ?? "";
        IStorageFolder? folder = null;
        try
        {
            string? dir = Path.GetDirectoryName(current);
            if (!string.IsNullOrEmpty(dir) && Directory.Exists(dir)) folder = await StorageProvider.TryGetFolderFromPathAsync(dir);
        }
        catch (ArgumentException) { }
        var file = await StorageProvider.SaveFilePickerAsync(new FilePickerSaveOptions
        {
            Title = Loc.T("VideoOutput"),
            SuggestedFileName = Path.GetFileName(current),
            SuggestedStartLocation = folder,
            DefaultExtension = Raw ? "mov" : "mp4",
            FileTypeChoices = new[] { Raw
                ? new FilePickerFileType(Loc.T("VideoRawFileType")) { Patterns = new[] { "*.mov" } }
                : new FilePickerFileType(Loc.T("VideoFileType")) { Patterns = new[] { "*.mp4" } } },
        });
        if (file?.TryGetLocalPath() is { } path) OutputBox.Text = path;
    }

    async void BrowseFfmpeg(object? sender, RoutedEventArgs e)
    {
        if (Dialogs is not { } dialogs) return;
        if (await dialogs.PickFileAsync(Loc.T("VideoFfmpeg"), "ffmpeg", OperatingSystem.IsWindows() ? "ffmpeg.exe" : "ffmpeg") is { } file)
        {
            FfmpegBox.Text = file;
            ShowError(null);
        }
    }

    void Accept(object? sender, RoutedEventArgs e)
    {
        if (settings == null || request == null) { Close(null); return; }
        if (Scene is { Unavailable: not null }) { ShowScene(); return; }
        string output = OutputBox.Text?.Trim() ?? "";
        if (output.Length == 0 || !Path.IsPathRooted(output)) { ShowError(Loc.T("VideoNeedOutput")); return; }
        output = WithExtension(output);
        string? dir = Path.GetDirectoryName(output);
        if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) { ShowError(Loc.T("VideoNeedOutput")); return; }
        string typed = FfmpegBox.Text?.Trim() ?? "";
        string? ffmpeg = OperatingSystem.IsBrowser() ? "" : VideoExporter.FindFfmpeg(typed.Length > 0 ? typed : null, Tools);
        if (ffmpeg == null) { NoFfmpeg(); return; }
        // The ffmpeg chosen by hand is remembered; one found on its own is looked for again next time.
        settings.Ffmpeg = typed.Length > 0 && typed != VideoExporter.FindFfmpeg(null, Tools) ? typed : null;

        var (width, height, fps) = Chosen();
        settings.VideoWorkers = WorkersChosen;
        Close(new VideoExportOptions(output, width, height, fps, FromPlayhead, HitsBox.IsChecked == true, ffmpeg, Encoding,
            VideoWorkers.Resolve(WorkersChosen, width, height)) { Scene = Scene?.Id ?? VideoScenes.Play });
    }

    (int Width, int Height, int Fps) Chosen()
    {
        int width, height;
        if (SizeBox.SelectedIndex >= 0 && SizeBox.SelectedIndex < Sizes.Length) (width, height, _) = Sizes[SizeBox.SelectedIndex];
        else { width = (int)(WidthBox.Value ?? 1920); height = (int)(HeightBox.Value ?? 1080); }
        width = Math.Clamp(width, AppSettings.MinVideoSide, AppSettings.MaxVideoSide) & ~1;
        height = Math.Clamp(height, AppSettings.MinVideoSide, AppSettings.MaxVideoSide) & ~1;
        int fps = FpsBox.SelectedIndex >= 0 && FpsBox.SelectedIndex < Rates.Length ? Rates[FpsBox.SelectedIndex] : (int)(CustomFps.Value ?? 60);
        return (width, height, Math.Clamp(fps, 1, AppSettings.MaxVideoFps));
    }

    void Cancel(object? sender, RoutedEventArgs e) => Close(null);
}
