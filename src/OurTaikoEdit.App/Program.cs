using Avalonia;
using Avalonia.Headless;
using OurTaikoEdit.App.Export;
using OurTaikoEdit.App.Localization;
using OurTaikoEdit.Core.Projects;
using OurTaikoEdit.Core.Settings;

namespace OurTaikoEdit.App;

sealed class Program
{
    [STAThread]
    public static void Main(string[] args)
    {
        // A copy of the app drawing a video's frames for the app (ProcessFrames): no window.
        if (args is [ProcessFrames.Argument])
        {
            BuildHeadlessApp(VideoCli.Language(args)).SetupWithoutStarting();
            // A scene a mod added is found by loading the mods, when it is the one asked for.
            VideoScenes.Missing = () => App.LoadMods();
            ProcessFrames.Child();
            return;
        }
        // A video made from the command line (VideoCli): no window either.
        if (args.Length > 0 && args[0] == VideoCli.Argument)
        {
            BuildHeadlessApp(VideoCli.Language(args)).SetupWithoutStarting();
            App.LoadMods();
            VideoExporter.DrawElsewhere = ProcessFrames.RunAsync;
            Environment.ExitCode = VideoCli.Run(args[1..]);
            return;
        }
        VideoExporter.DrawElsewhere = ProcessFrames.RunAsync;
        BuildAvaloniaApp().StartWithClassicDesktopLifetime(args);
    }

    public static AppBuilder BuildAvaloniaApp()
        => AppBuilder.Configure<App>()
            .UsePlatformDetect()
#if DEBUG
            .WithDeveloperTools()
#endif
            .WithInterFont()
            .With(Fonts.Options(AppSettings.Load(ProjectRegistry.DefaultDataFolder).UiLanguage))
            .LogToTrace();

    // Avalonia without a window, drawing with Skia into memory, with the app's fonts.
    // `language`: the interface's (null: the settings' own), which orders the fonts.
    public static AppBuilder BuildHeadlessApp(string? language = null)
        => AppBuilder.Configure<App>()
            .UseSkia()
            .UseHeadless(new AvaloniaHeadlessPlatformOptions { UseHeadlessDrawing = false })
            .WithInterFont()
            .With(Fonts.Options(language ?? AppSettings.Load(ProjectRegistry.DefaultDataFolder).UiLanguage));
}
