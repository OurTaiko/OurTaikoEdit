using OurTaiko;

namespace OurTaikoEdit.App.Controls;

// Cull groups before doing per-note placement. A group of forward-scrolling notes cannot reach
// the lane earlier than its earliest head at its slowest speed, or outlast its latest tail.
// The caller still applies the exact sprite, judgment, branch, and appearance rules.
internal sealed class LaneNoteRanges
{
    const int GroupSize = 64;
    readonly record struct Group(double FirstMs, double LastMs, double MinSpeed);
    readonly Group[] groups;
    readonly int count;

    public LaneNoteRanges(IReadOnlyList<ChartNote> notes)
    {
        count = notes.Count;
        groups = new Group[(count + GroupSize - 1) / GroupSize];
        for (int g = 0; g < groups.Length; g++)
        {
            double first = double.PositiveInfinity, last = double.NegativeInfinity, minSpeed = double.PositiveInfinity;
            for (int i = g * GroupSize; i < Math.Min(count, (g + 1) * GroupSize); i++)
            {
                var n = notes[i];
                double speed = n.ScrollX * n.Bpm / 240000.0 * NoteScroll.MeasureWidth;
                if (n.ScrollMode != ScrollMode.Normal || !double.IsPositiveInfinity(n.SuddenMove) ||
                    !(speed > 0) || !double.IsFinite(speed))
                {
                    minSpeed = 0; // Nonlinear, reversed or stationary: use the exact renderer.
                    break;
                }
                first = Math.Min(first, TjaTime.Millis(n.Time));
                // The play stage can hold a balloon at the judge after its head arrives.
                last = n.IsBalloon ? double.PositiveInfinity :
                    Math.Max(last, TjaTime.Millis(n.IsDrumroll ? Math.Max(n.Time, n.EndTime) : n.Time));
                minSpeed = Math.Min(minSpeed, speed);
            }
            groups[g] = new Group(first, last, minSpeed);
        }
    }

    public IEnumerable<int> BackToFront(double time, double leftOfJudge, double rightOfJudge)
    {
        double now = TjaTime.Ms(time);
        // A balloon sticks using song time, which can be ahead of the truncated scroll clock.
        double future = Math.Max(now, time * 1000 + 0.001);
        for (int g = groups.Length - 1; g >= 0; g--)
        {
            var group = groups[g];
            // NoteScroll truncates distances to whole pixels.
            if (group.MinSpeed > 0 &&
                (group.FirstMs > future && (group.FirstMs - now) * group.MinSpeed > rightOfJudge + 1 ||
                 group.LastMs < now && (group.LastMs - now) * group.MinSpeed < leftOfJudge - 1)) continue;

            for (int i = Math.Min(count, (g + 1) * GroupSize) - 1; i >= g * GroupSize; i--)
                yield return i;
        }
    }
}
