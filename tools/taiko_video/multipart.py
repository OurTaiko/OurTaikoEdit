#!/usr/bin/env python3
"""A video a course, and a folder a song ready to be uploaded by hand as one multi-part post.

`taiko_video.py export <songs> --out <dir> --per-course` makes, for every song:

    <dir>/upload-ready/<song>/parts/P01-<song>-简单.mp4 ...   a video a course, Easy first
    <dir>/upload-ready/<song>/cover.png                        one cover for the post
    <dir>/upload-ready/<song>/title.txt, description.txt       what the post says
    <dir>/upload-ready/<song>/upload.json                      the post: title, tags, cover, parts
    <dir>/upload-ready/<song>/manifest.json                    how it was made (never posted)
    <dir>/render-state/<song id>/                              what is done: keys, reports, logs

Nothing is uploaded, and no account is asked for: the folder is for a person to upload.

A video is kept once, in `parts/`; `render-state/` has only what was said about it. A course is
made again only when its own cache key changes (`course_key`), a cover only when its own does
(`cover_key`), and the words every time (they cost nothing). A new video is made beside the old
one and takes its place only after it passed validation, so a video that was good stays good
whatever happens to the one meant to replace it.
"""

from __future__ import annotations

import datetime as _dt
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path

import taiko_video as tv

# What a part's video is made by besides its inputs: raise it to make every part again.
RECIPE = 1
# The cover's layout (compose_cover): raise it to make every cover again, and no video.
COVER_TEMPLATE = 1
PACK_SCHEMA = 1
UPLOAD_DIR, STATE_DIR = "upload-ready", "render-state"
COVER_SIZE = (1920, 1080)

# A song's, and a course's, state.
PLANNED, RENDERING, PARTIAL, READY, SKIPPED, FAILED = "planned", "rendering", "partial", "ready", "skipped", "failed"


# ---------------------------------------------------------------------------------------------
# Small things


def write_json(path: Path, data) -> None:
    """Whole or not at all: written beside the file, then put in its place."""
    path.parent.mkdir(parents=True, exist_ok=True)
    pending = path.with_name(path.name + ".tmp")
    pending.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(pending, path)


def read_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def digest(value) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def now() -> str:
    return _dt.datetime.now().astimezone().isoformat(timespec="seconds")


# ---------------------------------------------------------------------------------------------
# What a course is written as
#
# A course's video is keyed by what that course is made of, not by the file: changing the Oni
# chart must not make the Easy video again. TJAParser's content hash of the course (as the app
# reports it) says what is played, on the song's clock (so OFFSET, BPM, #BPMCHANGE, #DELAY and
# every other thing that moves a note in time change it). It leaves out what is only drawn or
# said (the titles, the stars, the written tempo of the beat animations), so the key also has
# the course's own lines as written and the lines every course shares.

# The headers that are one course's (the ones written again for each course).
COURSE_HEADERS = {"COURSE", "LEVEL", "BALLOON", "BALLOONNOR", "BALLOONEXP", "BALLOONMAS", "SCOREINIT", "SCOREDIFF", "STYLE",
                  "GAUGEINCR", "TOTAL", "HIDDENBRANCH", "DANTICK", "DANTICKCOLOR"}


def course_sources(text: str) -> tuple[str, dict[str, str]]:
    """The hash of the lines every course shares, and of each course's own lines.

    A line is a course's when it is between its #START and #END, or is one of the headers written
    for each course before it. Every other line is shared, wherever it is written, so that a line
    this does not know counts for every course rather than for none."""
    shared: list[str] = []
    own: dict[str, list[str]] = {}
    course, pending, inside = "Oni", [], False
    for raw in text.splitlines():
        line = raw.split("//", 1)[0].strip()
        if not line:
            continue
        upper = line.upper()
        if inside:
            own.setdefault(course, []).append(line)
            if upper.startswith("#END"):
                inside = False
            continue
        if upper.startswith("#START"):
            inside = True
            own.setdefault(course, []).extend([*pending, line])
            pending = []
            continue
        key = line.split(":", 1)[0].strip().upper() if ":" in line and not line.startswith("#") else ""
        if key in COURSE_HEADERS or key.startswith("EXAM"):
            if key == "COURSE":
                value = line.split(":", 1)[1].strip()
                course = tv.COURSE_NAMES.get(value.lower(), value)
            pending.append(line)
        else:
            shared.append(line)
    shared += pending   # headers of a course that never started
    return digest(shared), {name: digest(lines) for name, lines in own.items()}


def course_output(settings: tv.Settings, course: str) -> dict:
    """The settings a course's video depends on (not the workers: they draw the same frames)."""
    return {"scene": tv.SCENE, "layout": "single", "course": course.lower(), "width": settings.width, "height": settings.height,
            "fps": settings.fps, "encoding": settings.encoding, "audio": settings.audio, "audio_rate": 48000,
            "route": settings.route, "end": settings.end, "language": settings.language, "info": settings.info,
            "background": settings.movie}


def course_key(audio_hash: str, shared: str, source: str, chart_hash: str, level: int, renderer: dict, output: dict) -> str:
    return digest({"recipe": RECIPE, "audio": audio_hash, "shared": shared, "source": source, "chart": chart_hash, "level": level,
                   "renderer": renderer, "output": output})


def cover_key(title: str, courses: list, audio_hash: str, renderer: dict, settings: tv.Settings, font: str) -> str:
    """`courses`: [course, content hash, level] of every course of the song."""
    return digest({"template": COVER_TEMPLATE, "title": title, "caption": tv.CAPTION, "brand": tv.BRAND, "courses": courses,
                   "audio": audio_hash, "renderer": renderer, "size": COVER_SIZE, "at": settings.cover_at, "route": settings.route,
                   "language": settings.language, "background": settings.movie,
                   "font": {"name": Path(font).name, "sha256": tv.sha256_file(Path(font)) if Path(font).is_file() else ""} if font else None})


def course_scene_args(settings: tv.Settings, course: str) -> str:
    parts = ["slots=existing", f"route={settings.route}", f"end={settings.end}", f"info={settings.info}", f"courses={course.lower()}"]
    if settings.audio == "hits:top":
        # The hit sounds of the course this video shows, never another's and never several.
        parts.append(f"hits={course.lower()}")
    return ";".join(parts)


def course_app_args(settings: tv.Settings, chart: Path, course: str) -> list[str]:
    args = [str(chart), "--scene", tv.SCENE, "--scene-args", course_scene_args(settings, course),
            "--size", f"{settings.width}x{settings.height}", "--fps", str(settings.fps), "--encoding", settings.encoding,
            "--workers", settings.workers, "--audio-rate", "48000", "--language", settings.language, "--ffmpeg", settings.ffmpeg]
    if settings.audio == "hits:top":
        args.append("--hit-sounds")
    if settings.audio == "mute":
        args += ["--song-volume", "0"]
    return args + settings.movie_args()


# ---------------------------------------------------------------------------------------------
# Jobs


@dataclass
class CourseExportJob:
    """One course of a song: one video, one part of the post."""
    course: str
    level: int = 0
    index: int = 0              # the part's number, from 1, among the song's courses
    target: bool = True         # asked for in this run (--courses)
    status: str = PLANNED       # planned, rendering, ready, failed, skipped (not asked for and not there)
    outcome: str = ""           # made, up to date, planned, failed, not selected
    reason: str = ""
    key: str = ""
    chart_hash: str = ""
    file: str = ""
    realtime: float = 0.0
    seconds: float = 0.0        # what making it took, validation included

    @property
    def difficulty(self) -> str:
        return tv.COURSE_ZH.get(self.course, self.course)

    def summary(self) -> dict:
        row = {"course": self.course, "difficulty": self.difficulty, "level": self.level, "index": self.index, "target": self.target,
               "status": self.status, "outcome": self.outcome}
        for name in ("reason", "key", "file"):
            if getattr(self, name):
                row[name] = getattr(self, name)
        if self.realtime:
            row.update(realtime=self.realtime, seconds=self.seconds)
        return row


@dataclass
class SongBatchJob:
    """One song: its courses' videos, and the folder they are uploaded from."""
    song: tv.Song
    song_id: str
    state: Path                             # render-state/<song id>
    status: str = PLANNED
    reason: str = ""
    title: str = ""
    folder: Path | None = None              # upload-ready/<song>
    courses: list[CourseExportJob] = field(default_factory=list)
    cover: str = ""                         # made, up to date, failed
    background: dict = field(default_factory=dict)
    started: float = 0.0
    seconds: float = 0.0

    def summary(self) -> dict:
        done = sum(c.status == READY for c in self.courses)
        row = {"chart": str(self.song.chart), "songId": self.song_id, "title": self.title or self.song.name, "status": self.status,
               "done": done, "total": len(self.courses), "courses": [c.summary() for c in self.courses], "seconds": self.seconds,
               "background": self.background}
        if self.reason:
            row["reason"] = self.reason
        if self.folder:
            row["folder"] = str(self.folder)
        if self.cover:
            row["cover"] = self.cover
        return row


class Reporter:
    """What happens, said to a person, and (with --events) to the window as '@@' and a JSON object."""

    def __init__(self, events: bool):
        self.events = events

    def say(self, text: str) -> None:
        print(text, flush=True)

    def event(self, kind: str, **data) -> None:
        if self.events:
            print("@@" + json.dumps({"event": kind, **data}, ensure_ascii=False), flush=True)

    def song(self, job: SongBatchJob) -> None:
        self.event("song", id=job.song_id, **{k: v for k, v in job.summary().items() if k != "songId"})

    def course(self, job: SongBatchJob, course: CourseExportJob) -> None:
        self.event("course", id=job.song_id, **course.summary())


def claim_ids(songs: list[tv.Song], out: Path) -> list[str]:
    """A name for each song's state that stays its own: its folder and its chart's name, and a
    piece of its path's hash when another song has those."""
    taken: set[str] = set()
    ids = []
    for song in songs:
        chart = song.chart.resolve()
        base = tv.slug(f"{chart.parent.name}-{chart.stem}")
        chosen = None
        for name in (base, f"{base}-{hashlib.sha256(str(chart).lower().encode('utf-8')).hexdigest()[:6]}"):
            if name.lower() in taken:
                continue
            known = read_json(out / STATE_DIR / name / "song.json")
            other = known.get("chart") if known else None
            # Another song's only while that song is still where it was: a library that moved keeps its state.
            if other and Path(other) != chart and Path(other).exists():
                continue
            chosen = name
            break
        chosen = chosen or f"{base}-{hashlib.sha256(str(chart).encode('utf-8')).hexdigest()[:12]}"
        taken.add(chosen.lower())
        ids.append(chosen)
    return ids


def claim_folder(job: SongBatchJob, root: Path, taken: set[str]) -> Path:
    """The song's folder under upload-ready/: its title, and what tells it from another song with
    that title. A song keeps the folder it has (renamed with its title), never takes another's."""
    known = read_json(job.state / "song.json") or {}
    previous = known.get("uploadFolder")

    def mine(name: str) -> bool:
        manifest = read_json(root / name / "manifest.json")
        return manifest.get("songId") == job.song_id if manifest else name == previous

    base = tv.slug(job.title)
    names = [base, f"{base}-{tv.slug(job.song.chart.resolve().parent.name)}", f"{base}-{job.song_id}"]
    chosen = next((n for n in names if n.lower() not in taken and (not (root / n).exists() or mine(n))), None)
    if chosen is None:
        chosen = f"{base}-{hashlib.sha256(job.song_id.encode('utf-8')).hexdigest()[:8]}"
    taken.add(chosen.lower())
    if previous and previous != chosen and (root / previous).is_dir() and mine(previous) and not (root / chosen).exists():
        (root / previous).rename(root / chosen)
    return root / chosen


# ---------------------------------------------------------------------------------------------
# The plan: what the app reads of the song (once for a chart, a song and a build of the app)


def plan_song(job: SongBatchJob, settings: tv.Settings, renderer: dict, basis: dict, log) -> dict:
    """Every course's content hash and stars and the song's title as the app reads them: one dry
    run of the app for the whole song, kept (plan.json) until the chart, the song or the app
    changes. A course the app cannot read has its error; the others are still planned."""
    path = job.state / "plan.json"
    kept = read_json(path)
    if kept and kept.get("basis") == basis and not settings.force:
        return kept
    report_path = job.state / "plan-report.json"

    def rehearse(scene_args: str) -> tuple[dict | None, str]:
        report_path.unlink(missing_ok=True)
        code, events = tv.run_app(settings.app, [str(job.song.chart), "--scene", tv.SCENE, "--scene-args", scene_args,
                                                 "--language", settings.language, "--dry-run", "--report", str(report_path)], log=log, quiet=True)
        if code != 0:
            return None, next((e.get("message") for e in events if e.get("event") == "error"), f"exit {code}")
        return json.loads(report_path.read_text(encoding="utf-8")), ""

    def lanes(report: dict) -> list[dict]:
        return [{"course": c["difficulty"], "level": int(c.get("level") or 0), "hash": c["hash"], "notes": c.get("notes"),
                 "title": c.get("title") or ""} for c in report["show"]["courses"] if not c.get("empty")]

    plan = {"basis": basis, "made": now(), "courses": [], "errors": {}, "diagnostics": []}
    report, error = rehearse("slots=existing;info=off")
    if report is not None:
        plan["courses"] = lanes(report)
        plan["diagnostics"] = report["show"].get("diagnostics", [])
        plan["songSeconds"] = report["show"].get("songSeconds") or 0
    else:
        # One course at a time: a course that cannot be read fails alone.
        plan["error"] = error
        for course, level in job.song.courses:
            one, said = rehearse(f"slots=existing;info=off;courses={course.lower()}")
            if one is None:
                plan["errors"][course] = said
                plan["courses"].append({"course": course, "level": level, "hash": "", "notes": None, "title": ""})
            else:
                plan["courses"] += lanes(one)
                plan["songSeconds"] = one["show"].get("songSeconds") or 0
    report_path.unlink(missing_ok=True)
    plan["title"] = next((c["title"] for c in plan["courses"] if c["title"]), "") or job.song.name
    plan["courses"].sort(key=lambda c: tv.PART_ORDER.index(c["course"]) if c["course"] in tv.PART_ORDER else len(tv.PART_ORDER))
    write_json(path, plan)
    return plan


# ---------------------------------------------------------------------------------------------
# A course's video


def part_name(index: int, title: str, course: str) -> str:
    return f"P{index:02d}-{tv.slug(title)}-{tv.slug(tv.COURSE_ZH.get(course, course))}.mp4"


def part_valid(state: dict | None, parts: Path, key: str) -> bool:
    """The video this key asks for is there: made with this key, validated, and still the file it was."""
    if not state or state.get("key") != key or not state.get("file") or not state.get("validated"):
        return False
    video = parts / state["file"]
    try:
        return (video.is_file() and video.stat().st_size == state.get("bytes")
                and tv.sha256_file(video) == state.get("sha256")
                and state.get("validation", {}).get("ok") is True)
    except OSError:
        return False


def render_course(job: SongBatchJob, course: CourseExportJob, settings: tv.Settings, reporter: Reporter, log) -> dict | None:
    """Makes the course's video beside the others (render-state), validates it, and only then puts
    it in parts/ in place of the old one. Returns the course's new state, or None (course.reason)."""
    assert job.folder is not None
    folder = job.state / course.course
    folder.mkdir(parents=True, exist_ok=True)
    parts = job.folder / "parts"
    parts.mkdir(parents=True, exist_ok=True)
    partial, report_path = folder / "render.partial.mp4", folder / "report.json"
    args = course_app_args(settings, job.song.chart, course.course)
    started = time.time()
    last_error, report, checked = "", None, None

    def progress(frame: int, frames: int) -> None:
        reporter.event("progress", id=job.song_id, course=course.course, frame=frame, frames=frames)

    for attempt in range(1, settings.retries + 2):
        partial.unlink(missing_ok=True)
        reporter.say(f"    {course.difficulty}: attempt {attempt}")
        code, events = tv.run_app(settings.app, args + ["--out", str(partial), "--report", str(report_path)], log=log,
                                  quiet=settings.events, on_progress=progress)
        if code == 0:
            report = json.loads(report_path.read_text(encoding="utf-8"))
            shown = [c["difficulty"] for c in report["show"]["courses"] if not c.get("empty")]
            checked = tv.validate(partial, settings.ffprobe, settings.ffmpeg,
                                  {"width": settings.width & ~1, "height": settings.height & ~1, "fps": settings.fps,
                                   "frames": report["frames"], "audio_rate": 48000}, decode=settings.decode_check)
            heard = report["show"].get("hitSoundsOf")
            checked["checks"].append({"check": "one lane, this course's", "ok": shown == [course.course], "detail": shown})
            checked["checks"].append({"check": "hit sounds of this course or none",
                                      "ok": heard == (course.course if settings.audio == "hits:top" else None), "detail": heard})
            # A device can disappear between planning and rendering. Never publish a video
            # under a cache identity for a different encoder; a fresh invocation reprobes it.
            checked["checks"].append({"check": "encoder matches production identity",
                                      "ok": not settings.production_identity or report["encoder"] == settings.production_identity["encoder"],
                                      "detail": report["encoder"]})
            checked["ok"] = all(c["ok"] for c in checked["checks"])
            write_json(folder / "validation.json", checked)
            if checked["ok"]:
                break
            last_error = "validation: " + "; ".join(c["check"] for c in checked["checks"] if not c["ok"])
        else:
            last_error = next((e.get("message") for e in events if e.get("event") == "error"), f"exit {code}")
        log.write(f"{course.course} attempt {attempt} failed: {last_error}\n")
        reporter.say(f"    {course.difficulty}: attempt {attempt} failed: {last_error}")
    else:
        partial.unlink(missing_ok=True)
        course.reason = last_error
        return None

    old = read_json(folder / "state.json") or {}
    name = part_name(course.index, job.title, course.course)
    video = parts / name
    digest_ = tv.sha256_file(partial)
    size = partial.stat().st_size
    try:
        os.replace(partial, video)   # the old video is whole until this, and the new one whole after
    except OSError as e:
        partial.unlink(missing_ok=True)
        course.reason = f"could not put the video in place: {e}"
        return None
    if old.get("file") and old["file"] != name:
        (parts / old["file"]).unlink(missing_ok=True)
    played = next(c for c in report["show"]["courses"] if not c.get("empty"))
    state = {
        "schemaVersion": PACK_SCHEMA, "course": course.course, "key": course.key, "validated": True, "made": now(),
        "productionIdentity": settings.production_identity, "validatorIdentity": settings.validator_identity,
        "chartHash": played["hash"], "level": course.level, "file": name, "bytes": size, "sha256": digest_,
        "video": checked["video"], "audioStream": checked["audio"], "validation": {"ok": True, "checks": checked["checks"]},
        "frames": report["frames"], "videoSeconds": report["seconds"], "begin": report.get("begin"),
        "encoder": report["encoder"], "workers": report["workers"], "timings": report["timings"], "realtime": report["realtime"],
        "wallSeconds": time.time() - started, "output": course_output(settings, course.course),
        "command": [settings.app, "--export-video", *args, "--out", str(video)],
        "hitSoundsOf": report["show"].get("hitSoundsOf"), "results": played, "diagnostics": report["show"].get("diagnostics", []),
    }
    write_json(folder / "state.json", state)
    course.realtime, course.seconds = report["realtime"], state["wallSeconds"]
    return state


# ---------------------------------------------------------------------------------------------
# The cover: one a song, a still of all its courses at once with the song's name over it


FONTS = [
    "C:/Windows/Fonts/msyhbd.ttc", "C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simhei.ttf",
    "/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/Hiragino Sans GB.ttc", "/System/Library/Fonts/STHeiti Medium.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc", "/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc", "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
]


def find_font(asked: str = "") -> str:
    """A font with Chinese and Japanese letters for the cover's words ("" when there is none)."""
    if asked:
        return asked if Path(asked).is_file() else ""
    return next((f for f in FONTS if Path(f).is_file()), "")


def text_units(text: str) -> float:
    """How wide a line is, in letters of its font's size (wide letters 1, the others about half)."""
    return sum(1.0 if ord(ch) >= 0x2E80 else 0.3 if ch == " " else 0.6 for ch in text)


def title_lines(title: str, width: int = 1720, largest: int = 170, smallest: int = 84) -> tuple[list[str], int]:
    """The title on one line as large as fits, or on two when one line would be too small."""
    size = int(min(largest, width / max(1.0, text_units(title))))
    if size >= smallest or len(title) < 4:
        return [title], max(40, size)
    middle = len(title) // 2
    spaces = [i for i, ch in enumerate(title) if ch in " 　"]
    cut = min(spaces, key=lambda i: abs(i - middle)) if spaces else middle
    lines = [title[:cut].strip(), title[cut:].strip()]
    lines = [line for line in lines if line] or [title]
    size = int(min(120, width / max(text_units(line) for line in lines)))
    return lines, max(36, size)


def escape_filter_path(path: str) -> str:
    return path.replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


def compose_cover(ffmpeg: str, still: Path, cover: Path, title: str, font: str, work: Path) -> str:
    """The still, dimmed, with a band across it: the game's name, the song's title, and the
    caption. Words are read from files beside the filter (no escaping of what a title has).
    Returns "" or what went wrong."""
    work.mkdir(parents=True, exist_ok=True)
    # ffmpeg runs in `work` (the words' files are named from there), so the picture's own paths
    # must not be read from there: an --out given as "../out" is one.
    still, cover = still.resolve(), cover.resolve()
    lines, size = title_lines(title)
    step = int(size * 1.18)
    block = step * len(lines)
    band_top, band_height = 270, 540
    top = band_top + 118 + (250 - block) // 2          # the title's room: 250 high under the brand
    face = f"fontfile='{escape_filter_path(font)}'"
    filters = [
        "gblur=sigma=2.5",
        "drawbox=x=0:y=0:w=iw:h=ih:color=black@0.38:t=fill",
        f"drawbox=x=0:y={band_top}:w=iw:h={band_height}:color=0x15110F@0.82:t=fill",
        f"drawbox=x=0:y={band_top}:w=iw:h=10:color=0xF84828@1:t=fill",
        f"drawbox=x=0:y={band_top + band_height - 10}:w=iw:h=10:color=0x68C0C0@1:t=fill",
    ]
    (work / "brand.txt").write_text(f"【{tv.BRAND}】", encoding="utf-8")
    filters.append(f"drawtext={face}:textfile=brand.txt:fontsize=58:fontcolor=0xFFFFFF@0.92:x=(w-text_w)/2:y={band_top + 40}")
    for i, line in enumerate(lines):
        (work / f"title{i}.txt").write_text(line, encoding="utf-8")
        filters.append(f"drawtext={face}:textfile=title{i}.txt:fontsize={size}:fontcolor=white:borderw=6:bordercolor=0x15110F"
                       f":shadowx=4:shadowy=6:shadowcolor=black@0.6:x=(w-text_w)/2:y={top + i * step}")
    (work / "caption.txt").write_text(tv.CAPTION, encoding="utf-8")
    filters.append(f"drawtext={face}:textfile=caption.txt:fontsize=96:fontcolor=0xFFD23C:borderw=5:bordercolor=0x15110F"
                   f":x=(w-text_w)/2:y={band_top + band_height - 150}")
    pending = cover.with_name("cover.partial.png")
    out = subprocess.run([ffmpeg, "-v", "error", "-y", "-i", str(still), "-vf", ",".join(filters), "-frames:v", "1", "-update", "1",
                          str(pending)], cwd=str(work), capture_output=True, check=False)
    if out.returncode != 0 or not pending.exists():
        pending.unlink(missing_ok=True)
        return out.stderr.decode("utf-8", errors="replace").strip()[-400:] or f"ffmpeg exit {out.returncode}"
    os.replace(pending, cover)
    return ""


def make_cover(job: SongBatchJob, plan: dict, settings: tv.Settings, renderer: dict, audio_hash: str, log) -> dict:
    """The song's cover, made when its own key changed (cover_key): a still of the all-courses
    scene with every course the song has, and the words over it. Returns its state."""
    assert job.folder is not None
    folder = job.state / "cover"
    cover = job.folder / "cover.png"
    font = find_font(settings.cover_font)
    courses = [[c["course"], c["hash"], c["level"]] for c in plan["courses"] if c["hash"]]
    key = cover_key(job.title, courses, audio_hash, renderer, settings, font)
    state = read_json(folder / "state.json")
    if (not settings.force and state and state.get("key") == key and state.get("words") and cover.is_file()
            and cover.stat().st_size == state.get("bytes") and tv.sha256_file(cover) == state.get("sha256")):
        job.cover = "up to date"
        return state
    stills = folder / "stills"
    shutil.rmtree(stills, ignore_errors=True)
    at = round((plan.get("songSeconds") or 0) * settings.cover_at, 3)
    shown = ",".join(c[0].lower() for c in courses)
    code, events = tv.run_app(settings.app, [str(job.song.chart), "--scene", tv.SCENE,
                                             "--scene-args", f"slots=existing;route={settings.route};info=off;courses={shown}",
                                             "--size", f"{COVER_SIZE[0]}x{COVER_SIZE[1]}", "--fps", "60", "--language", settings.language,
                                             "--ffmpeg", settings.ffmpeg, *settings.movie_args(),
                                             "--stills", str(at), "--stills-dir", str(stills)], log=log, quiet=True)
    shot = next(iter(sorted(stills.glob("frame-*.png"))), None) if code == 0 else None
    if shot is None:
        job.cover = "failed"
        error = next((e.get("message") for e in events if e.get("event") == "error"), f"exit {code}")
        return {"key": "", "error": f"the still was not made: {error}"}
    words, problem = bool(font), ""
    if font:
        problem = compose_cover(settings.ffmpeg, shot, cover, job.title, font, folder / "work")
        words = not problem
    else:
        problem = "no font with Chinese and Japanese letters was found (--cover-font): the cover has no words"
    if not words:
        # The still alone is left there to be seen, but it is not the song's cover: a cover says
        # the song's name. It has no key, so the next run makes it again, and the post is not ready.
        os.replace(shot, cover)
        log.write(f"cover: {problem}\n")
    shutil.rmtree(stills, ignore_errors=True)
    shutil.rmtree(folder / "work", ignore_errors=True)
    state = {"schemaVersion": PACK_SCHEMA, "key": key if words else "", "made": now(), "file": cover.name, "bytes": cover.stat().st_size,
             "sha256": tv.sha256_file(cover), "template": COVER_TEMPLATE, "width": COVER_SIZE[0], "height": COVER_SIZE[1],
             "atSeconds": at, "courses": [c[0] for c in courses], "words": words, "font": Path(font).name if font else None}
    if problem:
        state["problem"] = state["error"] = problem
    write_json(folder / "state.json", state)
    job.cover = "made" if words else "failed"
    return state


# ---------------------------------------------------------------------------------------------
# The folder to upload


def write_package(job: SongBatchJob, plan: dict, states: dict, cover: dict, settings: tv.Settings, renderer: dict, info: dict,
                  hashes: dict) -> None:
    """title.txt, description.txt, upload.json (what the post is) and manifest.json (how it was
    made), written anew every time from what is there now. The post is `ready` only with every
    course the song has; with fewer it says which it has and which it lacks."""
    assert job.folder is not None
    song, folder = job.song, job.folder
    have = [c for c in job.courses if c.status == READY]
    missing = [c for c in job.courses if c.status != READY]
    complete = bool(job.courses) and not missing and bool(cover.get("key"))
    coverage = {"complete": complete, "courses": [c.course for c in have], "missing": [c.course for c in missing],
                "expected": [c.course for c in job.courses]}
    title = tv.upload_title(job.title)
    description = tv.description_text(job.title, song.original, song.subtitle_in(settings.language), song.bpm,
                                      plan.get("songSeconds") or 0, [(c.course, c.level) for c in job.courses])
    (folder / "title.txt").write_text(title + "\n", encoding="utf-8")
    (folder / "description.txt").write_text(description + "\n", encoding="utf-8")
    upload = {
        "schemaVersion": PACK_SCHEMA,
        "collectionTitle": settings.collection,
        "title": title,
        "descriptionFile": "description.txt",
        "tags": tv.upload_tags(job.title),
        "cover": "cover.png" if (folder / "cover.png").is_file() else None,
        "status": READY if complete else PARTIAL,
        "coverage": coverage,
        "parts": [{"index": c.index, "course": c.course, "difficulty": c.difficulty, "level": c.level,
                   "title": f"{job.title}-{c.difficulty}", "file": f"parts/{c.file}"} for c in have],
    }
    write_json(folder / "upload.json", upload)
    rows = []
    for c in job.courses:
        state = states.get(c.course) or {}
        current = c.status == READY
        row = {"course": c.course, "difficulty": c.difficulty, "level": c.level, "index": c.index, "status": c.status,
               "outcome": c.outcome, "cacheKey": c.key, "chartHash": c.chart_hash}
        if c.reason:
            row["reason"] = c.reason
        if state.get("file"):
            # A video that is there but was made from what the course was before is said to be stale.
            row.update({"file": f"parts/{state['file']}", "bytes": state.get("bytes"), "sha256": state.get("sha256"),
                        "stale": not current, "madeWithKey": state.get("key"), "made": state.get("made"),
                        "video": state.get("video"), "audioStream": state.get("audioStream"), "encoder": state.get("encoder"),
                        "productionIdentity": state.get("productionIdentity"), "validatorIdentity": state.get("validatorIdentity"),
                        "validation": state.get("validation"), "frames": state.get("frames"), "videoSeconds": state.get("videoSeconds"),
                        "timings": state.get("timings"), "realtime": state.get("realtime"), "wallSeconds": state.get("wallSeconds"),
                        "workers": state.get("workers"), "hitSoundsOf": state.get("hitSoundsOf"), "command": state.get("command"),
                        "results": state.get("results"), "diagnostics": state.get("diagnostics")})
        rows.append(row)
    manifest = {
        "schemaVersion": PACK_SCHEMA, "songId": job.song_id, "status": READY if complete else PARTIAL, "coverage": coverage,
        "title": job.title, "descriptionSha256": tv.sha256_file(folder / "description.txt"),
        "written": now(), "tool": tv.TOOL_VERSION, "recipe": RECIPE,
        "chart": {"path": str(song.chart.resolve()), "sha256": hashes["chart"], "sharedLines": hashes["shared"],
                  "courseLines": hashes["sources"]},
        "audio": {"path": str(song.audio.resolve()) if song.audio else None, "sha256": hashes["audio"], "seconds": plan.get("songSeconds")},
        "versions": {**(info.get("versions") or {}), "tjaParserPackage": parser_package()}, "renderer": renderer,
        "background": settings.movie,
        "output": {"width": settings.width, "height": settings.height, "fps": settings.fps, "encoding": settings.encoding,
                   "audio": settings.audio, "audioRate": 48000, "route": settings.route, "end": settings.end,
                   "language": settings.language, "info": settings.info},
        "courses": rows,
        "cover": cover,
        "upload": "upload.json",
        "diagnostics": plan.get("diagnostics", []),
    }
    write_json(folder / "manifest.json", manifest)


def verify_package(folder: Path) -> None:
    """Check the files a person will actually upload, including the text and ordering."""
    upload, manifest = read_json(folder / "upload.json"), read_json(folder / "manifest.json")
    if not upload or not manifest or upload["status"] != READY or manifest["status"] != READY:
        raise ValueError("Package is not READY")
    parts, rows = upload["parts"], manifest["courses"]
    expected = [c for c in tv.PART_ORDER if any(r["course"] == c for r in rows)]
    if (not parts or len(parts) != len(rows) or [p["course"] for p in parts] != expected
            or manifest["coverage"] != upload["coverage"] or upload["coverage"]["expected"] != expected
            or upload["coverage"]["courses"] != expected or not upload["coverage"]["complete"] or upload["coverage"]["missing"]):
        raise ValueError("Missing or unordered parts")
    title = manifest.get("title") or upload["tags"][-1]
    if (upload["tags"] != tv.upload_tags(title) or upload["title"] != tv.upload_title(title)
            or (folder / "title.txt").read_text(encoding="utf-8").strip() != upload["title"]
            or not (folder / "description.txt").read_text(encoding="utf-8").strip()
            or ("descriptionSha256" in manifest and tv.sha256_file(folder / "description.txt") != manifest["descriptionSha256"])
            or upload["descriptionFile"] != "description.txt" or upload["cover"] != "cover.png"
            or not manifest["cover"]["words"] or tv.sha256_file(folder / "cover.png") != manifest["cover"]["sha256"]):
        raise ValueError("Invalid title, description, tags or cover")
    for i, (part, row) in enumerate(zip(parts, rows), 1):
        name = part_name(i, title, part["course"])
        video = folder / "parts" / name
        if (part["index"] != i or part["title"] != f"{title}-{tv.COURSE_ZH[part['course']]}"
                or row["course"] != part["course"] or part["file"] != f"parts/{name}" or row["file"] != part["file"]
                or row["index"] != i or row["level"] != part["level"] or row["status"] != READY
                or row["madeWithKey"] != row["cacheKey"] or not row["validation"]["ok"] or row["stale"] or video.stat().st_size != row["bytes"]
                or tv.sha256_file(video) != row["sha256"]):
            raise ValueError(f"Invalid part {i}: {name}")


def parser_package() -> str | None:
    """TJAParser's own version (its package.json), when the tool is run from the repository the
    app was built in: the app's assemblies carry a build id, not the parser's release number."""
    package = read_json(Path(__file__).resolve().parents[2] / "external" / "TJAParser" / "package.json")
    return (package or {}).get("version")


def forget_gone_courses(job: SongBatchJob) -> None:
    """A course the song no longer has: its video leaves the folder, and its state goes."""
    if not job.state.is_dir() or job.folder is None:
        return
    for folder in job.state.iterdir():
        if folder.is_dir() and folder.name in tv.PART_ORDER and folder.name not in {c.course for c in job.courses}:
            state = read_json(folder / "state.json")
            if state and state.get("file"):
                (job.folder / "parts" / state["file"]).unlink(missing_ok=True)
            shutil.rmtree(folder, ignore_errors=True)


# ---------------------------------------------------------------------------------------------
# A song, and the batch


def export_song(job: SongBatchJob, settings: tv.Settings, renderer: dict, info: dict, reporter: Reporter, taken: set[str]) -> None:
    song = job.song
    job.started = time.time()
    wanted = set(settings.courses.split(",")) if settings.courses else None
    if song.audio is None or not song.courses:
        job.status, job.reason = SKIPPED, "; ".join(song.problems)
        return
    if wanted and not ({c.lower() for c, _ in song.courses} & wanted):
        job.status, job.reason = SKIPPED, f"no selected course ({settings.courses})"
        return
    settings = settings.for_song(song)
    job.background = settings.movie
    reporter.say("    background: " + (settings.movie.get("file") or "static"))
    job.state.mkdir(parents=True, exist_ok=True)
    with (job.state / "export.log").open("a", encoding="utf-8") as log:
        log.write(f"\n=== {now()} {song.chart}\n")
        hashes = {"chart": tv.sha256_file(song.chart), "audio": tv.sha256_file(song.audio)}
        hashes["shared"], hashes["sources"] = course_sources(tv.read_chart(song.chart))
        basis = {"chart": hashes["chart"], "audio": hashes["audio"], "renderer": digest(renderer), "language": settings.language}
        plan = plan_song(job, settings, renderer, basis, log)
        if not any(c["hash"] for c in plan["courses"]):
            job.status, job.reason = FAILED, "dry run: " + (plan.get("error") or "; ".join(plan["errors"].values()) or "no course")
            return
        job.title = plan["title"]
        for index, planned in enumerate(plan["courses"], 1):
            name = planned["course"]
            course = CourseExportJob(course=name, level=planned["level"], index=index, chart_hash=planned["hash"],
                                     target=wanted is None or name.lower() in wanted)
            if planned["hash"]:
                course.key = course_key(hashes["audio"], hashes["shared"], hashes["sources"].get(name, ""), planned["hash"],
                                        planned["level"], renderer, course_output(settings, name))
            job.courses.append(course)
        if not any(c.target for c in job.courses):
            job.status, job.reason = SKIPPED, f"no selected course ({settings.courses})"
            return
        if not settings.dry_run:
            job.folder = claim_folder(job, settings.out / UPLOAD_DIR, taken)
            write_json(job.state / "song.json", {"schemaVersion": PACK_SCHEMA, "songId": job.song_id, "chart": str(song.chart.resolve()),
                                                  "title": job.title, "uploadFolder": job.folder.name})
        else:
            known = read_json(job.state / "song.json") or {}
            job.folder = settings.out / UPLOAD_DIR / (known.get("uploadFolder") or tv.slug(job.title))
        parts = job.folder / "parts"
        job.status = RENDERING
        reporter.song(job)
        write_json(job.state / "job.json", job.summary())

        # What is already there, for every course of the song (those not asked for too: the post
        # is whole only with all of them).
        states: dict[str, dict] = {}
        for course in job.courses:
            state = read_json(job.state / course.course / "state.json")
            if state:
                states[course.course] = state
            name = part_name(course.index, job.title, course.course)
            valid = bool(course.key) and part_valid(state, parts, course.key)
            if valid and state.get("validatorIdentity") != settings.validator_identity:
                checked = tv.validate(parts / state["file"], settings.ffprobe, settings.ffmpeg,
                                      {"width": settings.width, "height": settings.height, "fps": settings.fps,
                                       "frames": state["frames"], "audio_rate": 48000}, decode=settings.decode_check)
                valid = checked["ok"]
                if valid and not settings.dry_run:
                    state["validation"] = checked
                    state["validatorIdentity"] = settings.validator_identity
                    write_json(job.state / course.course / "state.json", state)
            course.file = name
            if not course.key:
                course.status, course.outcome = FAILED, "failed"
                course.reason = plan["errors"].get(course.course, "the course could not be read")
            elif valid and not (course.target and settings.force):
                course.status, course.outcome = READY, "up to date"
                if state["file"] != name and not settings.dry_run:
                    # The same video under the name it has now (its number or the title changed).
                    os.replace(parts / state["file"], parts / name)
                    state["file"] = name
                    write_json(job.state / course.course / "state.json", state)
                course.realtime = 0.0
            elif not course.target:
                course.status, course.outcome = SKIPPED, "not selected"
            else:
                course.status, course.outcome = PLANNED, "planned"
            reporter.course(job, course)

        if settings.dry_run:
            job.status = PLANNED if any(c.outcome == "planned" for c in job.courses) else \
                READY if all(c.status == READY for c in job.courses) else PARTIAL
            for course in job.courses:
                reporter.say(f"    {course.difficulty} ★{course.level}: {course.outcome}")
            return

        # One course at a time, Easy first: each has every core and the encoder to itself.
        for course in job.courses:
            if course.outcome != "planned":
                if course.target or course.status == READY:
                    reporter.say(f"    {course.difficulty} ★{course.level}: {course.outcome}" + (f" ({course.reason})" if course.reason else ""))
                continue
            course.status = RENDERING
            reporter.course(job, course)
            write_json(job.state / "job.json", job.summary())
            try:
                state = render_course(job, course, settings, reporter, log)
            except KeyboardInterrupt:
                raise
            except Exception as e:   # one course's failure is not the song's
                state, course.reason = None, f"{type(e).__name__}: {e}"
                log.write(f"{course.course}: {course.reason}\n")
            if state is None:
                course.status, course.outcome = FAILED, "failed"
                reporter.say(f"    {course.difficulty} ★{course.level}: failed: {course.reason}")
            else:
                states[course.course] = state
                course.status, course.outcome = READY, "made"
                reporter.say(f"    {course.difficulty} ★{course.level}: made ({course.realtime:.2f}x realtime, {course.seconds:.1f} s)")
            reporter.course(job, course)

        forget_gone_courses(job)
        try:
            cover = make_cover(job, plan, settings, renderer, hashes["audio"], log)
        except Exception as e:   # the cover's failure is not the videos'
            job.cover, cover = "failed", {"key": "", "error": f"{type(e).__name__}: {e}"}
            log.write(f"cover: {cover['error']}\n")
        reporter.say(f"    cover: {job.cover}" + (f" ({cover['error']})" if cover.get("error") else ""))
        write_package(job, plan, states, cover, settings, renderer, info, hashes)
        done = sum(c.status == READY for c in job.courses)
        if done == len(job.courses) and cover.get("key"):
            try:
                verify_package(job.folder)
            except Exception:
                for filename in ("upload.json", "manifest.json"):
                    path = job.folder / filename
                    data = read_json(path)
                    if data:
                        data["status"] = PARTIAL
                        data["coverage"]["complete"] = False
                        write_json(path, data)
                raise
            job.status = READY
        elif done == 0:
            job.status, job.reason = FAILED, "; ".join(f"{c.difficulty}: {c.reason}" for c in job.courses if c.reason) or "no video was made"
        else:
            job.status = PARTIAL
            lacking = [c.difficulty for c in job.courses if c.status != READY]
            job.reason = "without " + "、".join(lacking) if lacking else f"the cover was not made: {cover.get('error') or 'no cover'}"


def export_per_course(charts: list[Path], settings: tv.Settings, renderer: dict, info: dict) -> int:
    """The batch: one song after another, each song's courses one after another. Ends with 0 when
    nothing failed and nothing was skipped."""
    reporter = Reporter(settings.events)
    started = time.time()
    songs = [tv.scan_chart(chart) for chart in charts]
    ids = claim_ids(songs, settings.out)
    jobs = [SongBatchJob(song=song, song_id=song_id, state=settings.out / STATE_DIR / song_id) for song, song_id in zip(songs, ids)]
    reporter.event("batch", songs=len(jobs), out=str(settings.out), dryRun=settings.dry_run,
                   list=[{"id": j.song_id, "chart": str(j.song.chart), "title": j.song.name, "courses": [c for c, _ in sorted(j.song.courses, key=lambda c: tv.PART_ORDER.index(c[0]))]}
                         for j in jobs])
    taken: set[str] = set()
    for n, job in enumerate(jobs, 1):
        reporter.say(f"[{n}/{len(jobs)}] {job.song.name} ({', '.join(c for c, _ in job.song.courses) or 'no courses'})")
        try:
            export_song(job, settings, renderer, info, reporter, taken)
        except KeyboardInterrupt:
            raise
        except Exception as e:   # one song's failure is not the batch's
            job.status, job.reason = FAILED, f"{type(e).__name__}: {e}"
        job.seconds = time.time() - job.started if job.started else 0.0
        if job.state.is_dir():
            write_json(job.state / "job.json", job.summary())
        done = sum(c.status == READY for c in job.courses)
        reporter.say(f"  -> {job.status}" + (f": {done}/{len(job.courses)} courses" if job.courses else "")
                     + (f" ({job.reason})" if job.reason else ""))
        reporter.song(job)
    failed = [j for j in jobs if j.status == FAILED or any(c.status == FAILED for c in j.courses) or j.cover == "failed"]
    rows = [j.summary() for j in jobs]
    summary = {
        "tool": tv.TOOL_VERSION, "mode": "per-course", "finished": now(), "seconds": time.time() - started, "dryRun": settings.dry_run,
        "settings": {**course_output(settings, "*"), "courses": settings.courses, "collection": settings.collection},
        "renderer": renderer, "songs": rows,
        "counts": {s: sum(r["status"] == s for r in rows) for s in sorted({r["status"] for r in rows})},
        "videos": {o: sum(c["outcome"] == o for r in rows for c in r["courses"]) for o in sorted({c["outcome"] for r in rows for c in r["courses"]})},
    }
    write_json(settings.out / "batch.json", summary)
    reporter.say(f"done: songs {summary['counts']}; videos {summary['videos']}")
    reporter.event("done", counts=summary["counts"], videos=summary["videos"], seconds=summary["seconds"])
    return 0 if not failed and all(j.status in (READY, PARTIAL, PLANNED) for j in jobs) else 1
