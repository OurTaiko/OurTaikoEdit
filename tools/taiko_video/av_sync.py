#!/usr/bin/env python3
"""Checks that an all-courses video's picture and sound keep together, from start to end.

It writes a song of short clicks and a chart with one don on each click, at a tempo whose notes
fall between frames (so every phase of a note against the frame clock is met), makes the video
with the app as `taiko_video.py export` does, and decodes it again:

  * the sound: the time of each click in the MP4's AAC track, to the sample;
  * the picture: the frame on which the drum flashes for the don (auto play strikes it), from the
    brightness of the drum in each frame of the H.264 track.

Auto play strikes a note on the first frame at or after its time, so the flash should be seen
on the frame the click falls in or the next one: never earlier than the click, never more than
one frame later, and that offset may not grow along the song (no drift).

    python av_sync.py [--minutes 3] [--size 1920x1080] [--fps 60] [--encoding hardware] [--out <dir>]
    python av_sync.py --per-course                 # the video of one course, as `export --per-course` makes it
    python av_sync.py --per-course --audio hits    # the same with the hit sounds alone: each is heard within a frame of its flash

A note due exactly on a frame's time may be struck on the next frame: the frame's time,
begin + k / fps, can come out a hair before the note's in floating point. That is still within
one frame.

It prints a JSON summary and exits 0 when every click is within one frame of its flash.
"""

from __future__ import annotations

import argparse
import json
import math
import struct
import subprocess
import sys
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import taiko_video as tv  # noqa: E402

RATE = 48000
BPM = 117.0           # a measure is 2.0513 s: the notes drift across the frame grid
OFFSET = -1.2345      # the first note 1.2345 s into the song, between two frames
CLICK = 0.010         # seconds of a 2 kHz tone at each note
# Where the drum is in the game's 1920x1080 frame (CourseBoard draws it from lane/drum at 262,258;
# the player's panel ends at x 498, the lane strip is y 276..540).
DRUM = (270, 290, 490, 530)


def write_song(folder: Path, measures: int) -> tuple[Path, list[float]]:
    period = 4 * 60 / BPM
    notes = [-OFFSET + i * period for i in range(measures)]
    seconds = notes[-1] + 3
    samples = bytearray(int(seconds * RATE) * 2)
    for t in notes:
        start = round(t * RATE)
        for k in range(int(CLICK * RATE)):
            value = int(0.8 * 32767 * math.sin(2 * math.pi * 2000 * k / RATE))
            struct.pack_into("<h", samples, 2 * (start + k), value)
    wav = folder / "sync.wav"
    with wave.open(str(wav), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(bytes(samples))
    chart = folder / "sync.tja"
    chart.write_text("\n".join([
        "TITLE:AV sync", "SUBTITLE:--clicks and dons", f"BPM:{BPM}", "WAVE:sync.wav", f"OFFSET:{OFFSET}", "",
        "COURSE:Oni", "LEVEL:1", "", "#START", *(["1,"] * measures), "#END", "",
    ]), encoding="utf-8")
    return chart, notes


def audio_onsets(ffmpeg: str, video: Path, of_peak: float | None = None) -> list[float]:
    """Where each sound starts: where the track first passes a quarter of full scale (the clicks
    are at 0.8), or `of_peak` of its own loudest sample (hit sounds, as loud as the settings say)."""
    raw = subprocess.run([ffmpeg, "-v", "error", "-i", str(video), "-map", "0:a:0", "-ac", "1", "-ar", str(RATE),
                          "-f", "s16le", "-"], capture_output=True, check=True).stdout
    count = len(raw) // 2
    values = struct.unpack(f"<{count}h", raw[:count * 2])
    threshold, quiet = 0.25 * 32767, int(0.5 * RATE)
    if of_peak is not None:
        threshold = of_peak * max((abs(v) for v in values), default=0)
    onsets, last = [], -quiet
    for i, v in enumerate(values):
        if abs(v) > threshold:
            if i - last >= quiet:
                onsets.append(i / RATE)
            last = i
    return onsets


def flash_frames(ffmpeg: str, video: Path, layout: dict, fps: int) -> tuple[list[int], list[float]]:
    scale, left, top = layout["laneScale"], layout["left"], layout["tops"][0]
    x0, y0, x1, y1 = DRUM
    x, y = int(left + x0 * scale), int(top + (y0 - 276) * scale)
    w, h = int((x1 - x0) * scale) // 2 * 2, int((y1 - y0) * scale) // 2 * 2
    raw = subprocess.run([ffmpeg, "-v", "error", "-i", str(video), "-map", "0:v:0",
                          "-vf", f"crop={w}:{h}:{x}:{y},format=gray", "-f", "rawvideo", "-"],
                         capture_output=True, check=True).stdout
    size = w * h
    means = [sum(raw[i:i + size]) / size for i in range(0, len(raw) - size + 1, size)]
    changes = [abs(b - a) for a, b in zip(means, means[1:])]
    # Between strikes the drum's mean grey moves by a tenth of a level a frame at most (a flash
    # fading); a strike moves it by one and a half or more (how much, the combo's digits beside
    # it decide).
    jump = 0.75
    # A strike changes the drum at once (the don's flash over its face), which goes back some
    # frames later: the strike is the first large change after half a second without one.
    quiet = fps // 2
    frames, last = [], -quiet
    for k, c in enumerate(changes):
        if c >= jump:
            if k - last >= quiet:
                frames.append(k + 1)
            last = k
    return frames, means


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--minutes", type=float, default=3)
    parser.add_argument("--size", default="1920x1080")
    parser.add_argument("--fps", type=int, default=60)
    parser.add_argument("--encoding", default="hardware")
    parser.add_argument("--workers", default="auto")
    parser.add_argument("--out", default="av-sync")
    parser.add_argument("--app")
    parser.add_argument("--ffmpeg")
    parser.add_argument("--analyse-only", action="store_true", help="measure the video already in --out again")
    parser.add_argument("--per-course", action="store_true", help="the video of the course alone, as `taiko_video.py export --per-course` makes it")
    parser.add_argument("--audio", default="song", choices=["song", "hits"],
                        help="with --per-course: what is listened to, the song's clicks (default) or the course's hit sounds alone")
    a = parser.parse_args(argv)
    if a.audio == "hits" and not a.per_course:
        parser.error("--audio hits is for --per-course")

    app = a.app or tv.default_app()
    ffmpeg = a.ffmpeg or tv.find_tool("ffmpeg", None)
    if not app or not ffmpeg:
        print("needs the app (a Release build) and ffmpeg", file=sys.stderr)
        return 2
    folder = Path(a.out).resolve()
    folder.mkdir(parents=True, exist_ok=True)
    measures = max(2, int(a.minutes * 60 / (4 * 60 / BPM)))
    chart, notes = write_song(folder, measures)
    video, report_path = folder / "sync.mp4", folder / "report.json"
    if not a.analyse_only:
        args = [str(chart), "--scene", tv.SCENE, "--out", str(video), "--size", a.size,
                "--fps", str(a.fps), "--encoding", a.encoding, "--workers", a.workers, "--report", str(report_path)]
        if a.per_course:
            # The batch's own command for a course's video (multipart.course_app_args).
            import multipart
            width, height = (int(x) for x in a.size.lower().split("x"))
            settings = tv.Settings(app=app, ffprobe="", ffmpeg=ffmpeg, out=folder, width=width, height=height, fps=a.fps,
                                   encoding=a.encoding, workers=a.workers, audio="hits:top" if a.audio == "hits" else "song",
                                   info="off", per_course=True)
            args = multipart.course_app_args(settings, chart, "Oni") + ["--out", str(video), "--report", str(report_path)]
            if a.audio == "hits":
                args += ["--song-volume", "0"]   # the hit sounds alone, to hear where each is
        code, events = tv.run_app(app, args)
        if code != 0:
            print(json.dumps(events[-3:], ensure_ascii=False), file=sys.stderr)
            return 1
    report = json.loads(report_path.read_text(encoding="utf-8"))
    begin, fps = report["show"]["begin"], a.fps

    heard = audio_onsets(ffmpeg, video, 0.2 if a.audio == "hits" else None)
    seen, _ = flash_frames(ffmpeg, video, report["show"]["layout"], fps)
    # On the video's clock (0 at its first frame): where each note is, is heard and is seen.
    expected = [t - begin for t in notes]
    pairs, missing = [], []
    for i, t in enumerate(expected):
        a_t = min(heard, key=lambda h: abs(h - t)) if heard else None
        v_k = min(seen, key=lambda k: abs(k / fps - t)) if seen else None
        if a_t is None or v_k is None or abs(a_t - t) > 0.1 or abs(v_k / fps - t) > 0.1:
            missing.append(i)
            continue
        pairs.append({"note": i, "time": round(t, 6), "heard": round(a_t, 6), "frame": v_k,
                      "seen": round(v_k / fps, 6), "seenMinusHeard": round(v_k / fps - a_t, 6),
                      "framesAfterNote": round(v_k - t * fps, 3)})
    offsets = [p["seenMinusHeard"] for p in pairs]
    frame = 1 / fps
    # Drift: the offset at the end against the start, by a straight line through all of them.
    n = len(pairs)
    slope = 0.0
    if n >= 2:
        xs = [p["time"] for p in pairs]
        mx, my = sum(xs) / n, sum(offsets) / n
        slope = sum((x - mx) * (y - my) for x, y in zip(xs, offsets)) / max(1e-12, sum((x - mx) ** 2 for x in xs))
    span = pairs[-1]["time"] - pairs[0]["time"] if n >= 2 else 0
    audio_late = [round(p["heard"] - p["time"], 6) for p in pairs]
    summary = {
        "video": str(video), "size": a.size, "fps": fps, "encoder": report.get("encoder"),
        "mode": "per-course" if a.per_course else "all-courses", "listenedTo": "hit sounds" if a.audio == "hits" else "the song's clicks",
        "sceneArgs": report.get("sceneArgs"),
        "notes": len(notes), "paired": n, "missing": missing, "clicksHeard": len(heard), "flashesSeen": len(seen),
        "seenMinusHeard": {"min": min(offsets, default=None), "max": max(offsets, default=None),
                           "mean": round(sum(offsets) / n, 6) if n else None},
        "heardMinusNote": {"min": min(audio_late, default=None), "max": max(audio_late, default=None)},
        "drift": {"secondsPerMinute": round(slope * 60, 6), "overSong": round(slope * span, 6), "span": round(span, 3)},
        # A hit sound is struck on the frame the drum flashes on and takes a moment to grow loud,
        # so it may be heard a little after its flash; a click is never after its flash.
        "withinOneFrame": bool(n) and all((-frame if a.audio == "hits" else -1e-3) <= o <= frame + 1e-3 for o in offsets),
        "noDrift": abs(slope * span) < frame / 2,
    }
    summary["ok"] = bool(summary["withinOneFrame"] and summary["noDrift"] and not missing and len(heard) == len(notes) == len(seen))
    (folder / "av-sync.json").write_text(json.dumps({"summary": summary, "pairs": pairs}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0 if summary["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
