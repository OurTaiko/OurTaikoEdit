using OurTaiko;
using OurTaikoEdit.App.Controls;
using OurTaikoEdit.App.ViewModels;
using OurTaikoEdit.Core.Languages;

namespace OurTaikoEdit.UiTests;

public class PlaybackIndexTests
{
    [Fact]
    public void CullingKeepsVisibleHeadsTailsAndHeldBalloonsInDrawOrder()
    {
        var chart = new TaikoChart { Bpm = 120 };
        for (int i = 0; i < 768; i++)
            chart.Notes.Add(new ChartNote { Kind = NoteKind.Don, Time = i / 8.0 - 1, Bpm = 120 + i % 5 * 30 });
        chart.Notes[5].Kind = NoteKind.Roll;
        chart.Notes[5].EndTime = 18;
        chart.Notes[70].Kind = NoteKind.Kusudama;
        chart.Notes[133].ScrollX = -0.5;
        chart.Notes[195].ScrollX = 0;
        chart.Notes[310].ScrollMode = ScrollMode.HBScroll;
        chart.Notes[390].ScrollMode = ScrollMode.BMScroll;
        chart.Notes[452].SuddenMove = 0.2;
        chart.Notes[452].SuddenShow = 8;

        var ranges = new LaneNoteRanges(chart.Notes);
        var clocks = new ScrollClockTimeline(chart);
        foreach (double time in new[] { 88.01, -0.0075, 42.35, 18, 23.9999 })
        foreach (var (left, right) in new[] { (-312.0, 1450.0), (20.0, 1520.0), (-1500.0, -8.0) })
        {
            var candidates = ranges.BackToFront(time, left, right).ToArray();
            Assert.True(candidates.Length < chart.Notes.Count);
            Assert.Equal(candidates.OrderDescending(), candidates);
            var kept = candidates.ToHashSet();
            for (int i = 0; i < chart.Notes.Count; i++)
            {
                var n = chart.Notes[i];
                double x = n.IsBalloon && n.Time <= time ? 0 : NoteScroll.Distance(n, time, clocks, NoteScroll.MeasureWidth).X;
                double tail = n.IsDrumroll ? NoteScroll.TailDistance(n, time, clocks, NoteScroll.MeasureWidth).X : x;
                if (x <= right && Math.Max(x, tail) >= left) Assert.Contains(i, kept);
            }
        }
    }

    [Fact]
    public void SeekingRespectsMeasureBoundariesSourceOrderAndOmittedRoutes()
    {
        var chart = new TaikoChart();
        var branch = new ChartBranch();
        branch.Routes[(int)BranchRoute.Master] = BranchRoute.Expert;
        chart.Branches.Add(branch);
        var comma = new SourceSpan(4, 1, 1);
        var early = new SourceSpan(6, 1, 1);
        var last = new SourceSpan(6, 2, 1);
        var analysis = new ChartAnalysis
        {
            Chart = chart,
            Measures = [
                new MeasureView { Time = -1, Comma = comma },
                new MeasureView { Time = 0, BranchId = 0, Route = BranchRoute.Expert,
                    Slots = [new ChartSlot(early, "1", 0, null), new ChartSlot(last, "2", 0, null)] },
            ],
        };
        var index = new RoutePlaybackIndex(analysis, BranchRoute.Master);
        Assert.Equal(last, index.SourceAt(1));
        Assert.Equal(comma, index.SourceAt(-0.0000005));
        Assert.Equal(default, index.SourceAt(-1.0000005));
        Assert.Equal(last, index.SourceAt(0));
        Assert.Equal(comma, new RoutePlaybackIndex(analysis, BranchRoute.Normal).SourceAt(1));
    }
}
