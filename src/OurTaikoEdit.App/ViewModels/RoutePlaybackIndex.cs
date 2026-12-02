using OurTaiko;
using OurTaikoEdit.Core.Languages;

namespace OurTaikoEdit.App.ViewModels;

// One analysis and resolved route. Looking up a position works in either seek direction.
internal sealed class RoutePlaybackIndex
{
    readonly record struct Slot(double Time, double MeasureStart, SourceSpan Source);
    readonly Slot[] slots;
    readonly double[] hitTimes;

    public RoutePlaybackIndex(ChartAnalysis analysis, BranchRoute route)
    {
        var chart = analysis.Chart;
        bool Shown(int branch, BranchRoute written) => branch < 0 ||
            chart != null && branch < chart.Branches.Count && chart.Branches[branch].ResolveRoute(route) == written;

        var entries = new List<Slot>();
        foreach (var measure in analysis.Measures)
        {
            if (chart == null || !Shown(measure.BranchId, measure.Route)) continue;
            if (measure.Slots.Count == 0 && !measure.Comma.IsEmpty)
                entries.Add(new Slot(measure.Time, measure.Time, measure.Comma));
            foreach (var slot in measure.Slots)
                entries.Add(new Slot(slot.Time, measure.Time, slot.Source));
        }
        // A stable sort keeps the last written slot at coincident times.
        slots = entries.OrderBy(s => s.Time).ToArray();
        hitTimes = chart?.Notes.Where(n => !n.IsLong && !n.IsAdLib && !n.IsMine && Shown(n.BranchId, n.Route))
            .Select(n => n.Time).ToArray() ?? [];
    }

    public SourceSpan SourceAt(double time)
    {
        int end = After(slots, time + 1e-6, static s => s.Time);
        // Slot times allow a microsecond of tolerance, measure starts do not.
        for (int i = end - 1; i >= 0; i--)
            if (slots[i].MeasureStart <= time) return slots[i].Source;
        return default;
    }

    public (int Passed, int Total) HitsAt(double time) =>
        (After(hitTimes, time, static t => t), hitTimes.Length);

    // First element strictly after the query, including all ties in the prefix.
    internal static int After<T>(IReadOnlyList<T> sorted, double time, Func<T, double> timeOf)
    {
        int lo = 0, hi = sorted.Count;
        while (lo < hi)
        {
            int mid = lo + (hi - lo) / 2;
            if (timeOf(sorted[mid]) <= time) lo = mid + 1;
            else hi = mid;
        }
        return lo;
    }
}
