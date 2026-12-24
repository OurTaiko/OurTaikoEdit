#!/usr/bin/env python3
"""Batch production of course videos with OurTaikoEdit's course-video mod.

Every song (a .tja with its audio) becomes either one MP4 in which all of its single-player
courses are played at once by auto play, a lane each (OurTaikoEdit's "all-courses" video scene),
or, with --per-course, one MP4 a course and a folder ready to be uploaded by hand as one
multi-part post (multipart.py: the parts, one cover, the title, the description, upload.json).
This script only drives the app (`OurTaikoEdit --export-video`) and ffprobe/ffmpeg; it uses
Python's standard library alone, talks to no online service and uploads nothing.

    python taiko_video.py info
    python taiko_video.py scan   <dir-or-tja>...                 # what would be made, from the charts
    python taiko_video.py export <dir-or-tja>... --out <dir>     # make what is missing or stale
    python taiko_video.py export ... --per-course                # a video a course, and the upload folder
    python taiko_video.py export ... --dry-run                   # judge every course, make nothing
    python taiko_video.py validate <video.mp4> [--report report.json]
    python taiko_video.py verify-package <out>/upload-ready     # recheck upload materials
    python taiko_video.py benchmark <tja> [--out <dir>] [--draw-only]

A song is done only when its video passed validation; then `manifest.json` is written beside it
with the cache key. A song whose key has not changed is skipped (`--force` makes it again), so an
interrupted batch resumes where it stopped. A song that fails is retried (`--retries`), and then
left for the next run while the others go on.

The cache key is the SHA-256 of: the audio file's bytes, the chart file's bytes and every course's
content hash (TJAParser's), the app's and the mod's build ids (they change with the renderer, the
judge, the skin art built into the app and the parser), and the output settings.
"""

from __future__ import annotations

import argparse
import datetime as _dt
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import tempfile
from dataclasses import dataclass, field, replace
from pathlib import Path

TOOL_VERSION = "0.3.0"
# What an all-courses video's cache key is versioned by: not the tool's version, so that work on
# the tool that leaves those videos as they are does not make them again.
KEY_VERSION = "0.1.0"
SCENE = "all-courses"
PRESETS = {
    "1080p60": (1920, 1080, 60),
    "1440p60": (2560, 1440, 60),
    "2160p60": (3840, 2160, 60),
    "4k60": (3840, 2160, 60),
    "720p60": (1280, 720, 60),
}
COURSE_ORDER = ["Edit", "Oni", "Hard", "Normal", "Easy"]   # the lanes, top first
PART_ORDER = ["Easy", "Normal", "Hard", "Oni", "Edit"]     # the parts of a post, first first
COURSE_ZH = {"Edit": "里鬼", "Oni": "鬼", "Hard": "困难", "Normal": "普通", "Easy": "简单"}
AUDIO_MODES = ("song", "mute")  # and "hits:<course>" / "hits:top"
# The song with the hit sounds of the course shown (of the top lane, when several are): the same
# in this script and in the window (taiko_video_gui.py).
DEFAULT_AUDIO = "auto"


# ---------------------------------------------------------------------------------------------
# Finding the tools


def default_app() -> str | None:
    here = Path(__file__).resolve().parent
    root = here.parent.parent
    exe = "OurTaikoEdit.exe" if os.name == "nt" else "OurTaikoEdit"
    for config in ("Release", "Debug"):
        candidate = root / "src" / "OurTaikoEdit.App" / "bin" / config / "net10.0" / exe
        if candidate.exists():
            return str(candidate)
    return shutil.which("OurTaikoEdit")


def find_tool(name: str, near: str | None) -> str | None:
    exe = name + (".exe" if os.name == "nt" else "")
    if near:
        candidate = Path(near).with_name(exe)
        if candidate.exists():
            return str(candidate)
    found = shutil.which(name)
    if found:
        return found
    if os.name == "nt":
        winget = Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "WinGet" / "Packages"
        for candidate in sorted(winget.glob(f"Gyan.FFmpeg*/*/bin/{exe}"), reverse=True):
            return str(candidate)
    return None


# ---------------------------------------------------------------------------------------------
# Charts


ENCODINGS = ("utf-8-sig", "utf-8", "shift_jis", "gb18030")


def read_chart(path: Path) -> str:
    data = path.read_bytes()
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return data.decode("utf-16")
    for encoding in ENCODINGS:
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


COURSE_NAMES = {"0": "Easy", "1": "Normal", "2": "Hard", "3": "Oni", "4": "Edit",
                "easy": "Easy", "normal": "Normal", "hard": "Hard", "oni": "Oni", "edit": "Edit", "ura": "Edit"}


@dataclass
class Song:
    chart: Path
    movie: str = ""
    movie_offset: str = ""
    song_id: str = ""
    title: str = ""
    titles: dict = field(default_factory=dict)
    subtitle: str = ""
    subtitles: dict = field(default_factory=dict)
    wave: str = ""
    audio: Path | None = None
    bpm: str = ""
    courses: list = field(default_factory=list)   # [(course, level)] with notes, single player
    problems: list = field(default_factory=list)

    @property
    def name(self) -> str:
        return self.titles.get("zh") or self.titles.get("ja") or self.title or self.chart.stem

    @property
    def original(self) -> str:
        """The song's own title: the Japanese one, else the one written as TITLE."""
        return self.titles.get("ja") or self.title

    def subtitle_in(self, language: str) -> str:
        return self.subtitles.get(language) or self.subtitles.get("ja") or self.subtitle


def scan_chart(path: Path) -> Song:
    """What the chart says about itself, read the simple way (the app reads it for real)."""
    song = Song(chart=path)
    try:
        text = read_chart(path)
    except OSError as e:
        song.problems.append(f"cannot read: {e}")
        return song
    course, level, inside, has_notes, player = "Oni", 0, False, False, ""
    seen = {}
    for raw in text.splitlines():
        line = raw.split("//", 1)[0].strip()
        if not line:
            continue
        upper = line.upper()
        if upper.startswith("#START"):
            inside, has_notes, player = True, False, line[6:].strip().upper()
            continue
        if upper.startswith("#END"):
            if inside and player == "" and has_notes:
                seen[course] = level
            inside = False
            continue
        if inside:
            if not line.startswith("#") and re.search(r"[1-9A-Ha-h]", line.split(",")[0]):
                has_notes = True
            continue
        if ":" not in line:
            continue
        key, value = line.split(":", 1)
        key, value = key.strip().upper(), value.strip()
        if key == "TITLE":
            song.title = value
        elif key.startswith("TITLE") and len(key) > 5:
            song.titles[key[5:].lower().replace("jp", "ja").replace("cn", "zh")] = value
        elif key == "SUBTITLE":
            song.subtitle = value.lstrip("-+").strip()
        elif key.startswith("SUBTITLE") and len(key) > 8:
            song.subtitles[key[8:].lower().replace("jp", "ja").replace("cn", "zh")] = value.lstrip("-+").strip()
        elif key == "WAVE":
            song.wave = value
        elif key == "BGMOVIE":
            song.movie = value.strip('"')
        elif key == "MOVIEOFFSET":
            song.movie_offset = value
        elif key in ("SONGID", "ID"):
            song.song_id = value
        elif key == "BPM":
            song.bpm = value
        elif key == "COURSE":
            course = COURSE_NAMES.get(value.lower(), value)
        elif key == "LEVEL":
            try:
                level = int(float(value))
            except ValueError:
                level = 0
    song.courses = [(c, seen[c]) for c in COURSE_ORDER if c in seen]
    if song.wave:
        audio = path.parent / song.wave
        song.audio = audio if audio.exists() else None
        if song.audio is None:
            song.problems.append(f"audio '{song.wave}' is missing")
    else:
        song.problems.append("no WAVE: header")
    if not song.courses:
        song.problems.append("no single-player course with notes")
    return song


def match_background(song: Song, mode="auto", directory="", file="", offset=None, opacity=0.8) -> dict:
    """Resolve one chart without opening a decoder. An optional flat library is indexed by ID."""
    if mode == "off":
        return {"mode": "static", "source": "disabled"}
    chart = song.chart
    native = chart.parent / song.movie.replace("\\", "/") if song.movie and not file else None
    selected, source = None, ""
    if file:
        selected, source = Path(file).expanduser(), "explicit"
    else:
        extensions = (".mp4", ".webm", ".mkv", ".mov", ".avi", ".m4v")
        # On Windows direct lookups avoid enumerating a large flat library for each song.
        local = {} if os.name == "nt" else {
            p.name.casefold(): p for p in chart.parent.iterdir() if p.suffix.lower() in extensions
        }

        def lookup(name):
            return chart.parent / name if os.name == "nt" else local.get(name.casefold())

        candidates = [(lookup(chart.stem + ext), "same-name") for ext in extensions]
        candidates.append((lookup("bgmovie.mp4"), "bgmovie"))
        selected, source = next(((p, why) for p, why in candidates if p and p.is_file()), (None, "missing"))
        if directory and not selected:
            root = Path(directory).expanduser()
            if not root.is_dir():
                raise ValueError(f"Background directory missing: {root}")
            prefix = re.match(r"^(\d+)(?:[_ -]|$)", chart.parent.name)
            ids = [song.song_id, prefix[1] if prefix else "", chart.stem]
            library = []
            for key in dict.fromkeys(ids):
                if not key or key in (".", "..") or any(c in key for c in "/\\:"):
                    continue
                library.extend(root / (key + ext) for ext in extensions)
                library.append(root / key / "bgmovie.mp4")
            selected = next((p for p in library if p.is_file()), None)
            source = "library"
        if not selected and native and native.is_file():
            selected, source = native, "tja"
    if not selected:
        if mode == "required":
            raise ValueError(f"Background required but not found for {chart.name}")
        return {"mode": "static", "source": "not-found", "declared": song.movie or None}
    if not selected.is_file():
        raise ValueError(f"Background file missing: {selected}")
    default_offset = song.movie_offset if native and native.resolve() == selected.resolve() else ""
    seconds = float(offset if offset is not None else default_offset or 0)
    if not -86400 <= seconds <= 86400 or not 0 <= float(opacity) <= 1:
        raise ValueError("Invalid movie offset or lane opacity")
    return {"mode": "video", "source": source, "file": str(selected.resolve()), "offset": seconds, "laneOpacity": float(opacity)}


def find_charts(paths: list[str]) -> list[Path]:
    charts: list[Path] = []
    for given in paths:
        path = Path(given)
        if path.is_dir():
            charts.extend(sorted(p for p in path.rglob("*") if p.suffix.lower() == ".tja"))
        elif path.suffix.lower() == ".tja" and path.exists():
            charts.append(path)
        else:
            print(f"skipped {given}: not a .tja or a folder", file=sys.stderr)
    seen, unique = set(), []
    for chart in charts:
        key = str(chart.resolve()).lower()
        if key not in seen:
            seen.add(key)
            unique.append(chart)
    return unique


# ---------------------------------------------------------------------------------------------
# The app


class AppError(Exception):
    pass


def run_app(app: str, args: list[str], log=None, quiet=False, on_progress=None) -> tuple[int, list[dict]]:
    """Runs `OurTaikoEdit --export-video ...`; returns its exit code and its JSON lines."""
    with subprocess.Popen([app, "--export-video", *args], stdout=subprocess.PIPE, stderr=subprocess.PIPE) as process:
        events = []
        assert process.stdout is not None
        try:
            for raw in process.stdout:
                line = raw.decode("utf-8", errors="replace").strip()
                if not line:
                    continue
                try:
                    event = json.loads(line)
                except json.JSONDecodeError:
                    event = {"event": "text", "text": line}
                events.append(event)
                if log:
                    log.write(line + "\n")
                    log.flush()
                if on_progress and event.get("event") == "progress":
                    on_progress(event.get("frame", 0), max(1, event.get("frames", 1)))
                if not quiet and event.get("event") == "progress":
                    frame, frames = event.get("frame", 0), max(1, event.get("frames", 1))
                    print(f"\r    {frame}/{frames} frames ({100 * frame / frames:5.1f}%)", end="", flush=True)
            process.wait()
        except BaseException:
            # Interrupted (Ctrl+C): the app stops too, and with it its encoder and the copies drawing
            # frames for it; what it was making is left unfinished, never taken for done.
            process.kill()
            process.wait()
            raise
        errors = process.stderr.read().decode("utf-8", errors="replace") if process.stderr else ""
        if log and errors.strip():
            log.write(errors)
        if not quiet and any(e.get("event") == "progress" for e in events):
            print()
        return process.returncode, events


def app_info(app: str, ffmpeg: str | None = None) -> dict:
    code, events = run_app(app, ["--info", *(["--ffmpeg", ffmpeg] if ffmpeg else [])], quiet=True)
    info = next((e for e in events if e.get("event") == "info"), None)
    if code != 0 or info is None:
        raise AppError(f"`{app} --export-video --info` failed: {events}")
    if not any(s.get("id") == SCENE for s in info.get("scenes", [])):
        raise AppError(f"The app has no '{SCENE}' scene: is the course-video mod in its Mods folder? "
                       f"Mods that failed: {info.get('modsFailed')}")
    return info


def renderer_identity(info: dict) -> dict:
    """What in the app makes the pictures and the judge: changes with any of their code or art."""
    versions = info["versions"]
    return {
        "app": versions.get("app"),
        "assemblies": {name: part.get("build") for name, part in sorted(versions.get("assemblies", {}).items())},
        "mods": {m["id"]: f'{m.get("version")}+{m.get("build")}' for m in versions.get("mods", []) if m["id"] == "course-video"},
    }


# ---------------------------------------------------------------------------------------------
# ffprobe validation


def probe(ffprobe: str, video: Path, count_frames: bool = True) -> dict:
    args = [ffprobe, "-v", "error", "-print_format", "json", "-show_format", "-show_streams"]
    if count_frames:
        args += ["-count_packets"]
    args.append(str(video))
    out = subprocess.run(args, capture_output=True, check=False)
    if out.returncode != 0:
        raise AppError(f"ffprobe failed: {out.stderr.decode(errors='replace')[-400:]}")
    return json.loads(out.stdout.decode("utf-8", errors="replace"))


def video_timestamps(ffprobe: str, video: Path) -> list[float]:
    out = subprocess.run([ffprobe, "-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time",
                          "-of", "csv=p=0", str(video)], capture_output=True, check=False)
    times = []
    for line in out.stdout.decode(errors="replace").splitlines():
        line = line.strip().strip(",")
        if line and line != "N/A":
            times.append(float(line))
    return sorted(times)


def ratio(text: str) -> float:
    if "/" in text:
        a, b = text.split("/", 1)
        return float(a) / float(b) if float(b) else 0.0
    return float(text or 0)


def validate(video: Path, ffprobe: str, ffmpeg: str, expect: dict | None = None, decode: bool = True) -> dict:
    """Checks a video: H.264 yuv420p at the size and constant rate asked for, every frame there on
    its own time, AAC at 48 kHz as long as the video, and the whole file decoding without error."""
    checks: list[dict] = []

    def check(name: str, ok: bool, detail) -> None:
        checks.append({"check": name, "ok": bool(ok), "detail": detail})

    expect = expect or {}
    check("file exists", video.exists() and video.stat().st_size > 0, str(video))
    if not checks[-1]["ok"]:
        return {"ok": False, "checks": checks}
    info = probe(ffprobe, video)
    streams = info.get("streams", [])
    v = next((s for s in streams if s.get("codec_type") == "video"), None)
    a = next((s for s in streams if s.get("codec_type") == "audio"), None)
    check("one video stream", v is not None and sum(s.get("codec_type") == "video" for s in streams) == 1, len(streams))
    check("one audio stream", a is not None and sum(s.get("codec_type") == "audio" for s in streams) == 1, len(streams))
    if v is None or a is None:
        return {"ok": False, "checks": checks, "probe": info}
    fps = expect.get("fps") or ratio(v.get("r_frame_rate", "0"))
    frames = int(v.get("nb_read_packets") or v.get("nb_frames") or 0)
    check("video codec H.264", v.get("codec_name") == "h264", v.get("codec_name"))
    check("pixel format yuv420p", v.get("pix_fmt") == "yuv420p", v.get("pix_fmt"))
    if "width" in expect:
        check("size", (v.get("width"), v.get("height")) == (expect["width"], expect["height"]), f'{v.get("width")}x{v.get("height")}')
    check("constant frame rate", abs(ratio(v.get("r_frame_rate", "0")) - fps) < 1e-6 and abs(ratio(v.get("avg_frame_rate", "0")) - fps) < 0.01,
          {"r_frame_rate": v.get("r_frame_rate"), "avg_frame_rate": v.get("avg_frame_rate")})
    if "frames" in expect:
        check("frame count", frames == expect["frames"], {"found": frames, "expected": expect["frames"]})
    times = video_timestamps(ffprobe, video)
    step = 1 / fps if fps else 0
    gaps = [b - a for a, b in zip(times, times[1:])]
    bad = [i for i, g in enumerate(gaps) if abs(g - step) > step * 0.01]
    check("timestamps one frame apart", len(times) == frames and not bad,
          {"timestamps": len(times), "irregular": len(bad), "first": times[0] if times else None})
    check("audio codec AAC", a.get("codec_name") == "aac", a.get("codec_name"))
    if expect.get("audio_rate"):
        check("audio sample rate", int(a.get("sample_rate", 0)) == expect["audio_rate"], a.get("sample_rate"))
    video_seconds = frames / fps if fps else 0
    audio_seconds = float(a.get("duration") or 0)
    # AAC is coded in blocks of 1024 samples: the track may run up to one block past the picture.
    allowed = (1 / fps if fps else 0) + 1024 / max(1, int(a.get("sample_rate", 48000)))
    check("audio as long as the video", abs(audio_seconds - video_seconds) <= allowed,
          {"video": round(video_seconds, 4), "audio": round(audio_seconds, 4), "allowed": round(allowed, 4)})
    if decode:
        out = subprocess.run([ffmpeg, "-v", "error", "-xerror", "-i", str(video), "-f", "null", "-"], capture_output=True, check=False)
        said = out.stderr.decode(errors="replace").strip()
        check("decodes without error", out.returncode == 0 and not said, said[-400:] if said else "")
    return {
        "ok": all(c["ok"] for c in checks),
        "checks": checks,
        "video": {"codec": v.get("codec_name"), "profile": v.get("profile"), "width": v.get("width"), "height": v.get("height"),
                  "fps": fps, "frames": frames, "seconds": video_seconds, "pix_fmt": v.get("pix_fmt"),
                  "bit_rate": int(v.get("bit_rate") or 0), "color": v.get("color_space")},
        "audio": {"codec": a.get("codec_name"), "sample_rate": int(a.get("sample_rate") or 0), "channels": a.get("channels"),
                  "seconds": audio_seconds},
        "bytes": video.stat().st_size,
    }


# ---------------------------------------------------------------------------------------------
# Hashes and the cache key


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def cache_key(audio_hash: str, chart_hash: str, course_hashes: list, renderer: dict, output: dict) -> str:
    material = json.dumps({
        "audio": audio_hash, "chart": chart_hash, "courses": course_hashes, "renderer": renderer, "output": output,
        "tool": KEY_VERSION,
    }, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


def slug(text: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "_", text).strip(" ._")
    return cleaned[:80] or "song"


def video_filename(song: Song, courses: list, selected: bool = False) -> str:
    played = [c for c in courses if not c.get("empty")]
    title = next((c.get("title") for c in played if c.get("title")), None) or song.name
    names = [COURSE_ZH.get(c["difficulty"], c["difficulty"]) for c in played]
    difficulty = names[0] if len(names) == 1 else "+".join(names) if selected else "全难度"
    return f"{slug(title)}-{slug(difficulty)}.mp4"


def rename_cached_video(folder: Path, manifest: dict, name: str) -> Path:
    """Rename a completed video and its references, without changing its content/cache key."""
    old_name = manifest.get("video", {}).get("file", "video.mp4")
    if Path(old_name).name != old_name:
        raise ValueError("manifest video.file must be a file name")
    source, target = folder / old_name, folder / name
    if source != target:
        if target.exists():
            raise FileExistsError(f"refusing to overwrite {target}")
        updated = json.loads(json.dumps(manifest))
        updated["video"]["file"] = name
        command = updated.get("command", [])
        if "--out" in command and command.index("--out") + 1 < len(command):
            command[command.index("--out") + 1] = str(target)
        pending = folder / "manifest.rename.tmp"
        pending.write_text(json.dumps(updated, indent=2, ensure_ascii=False), encoding="utf-8")
        source.rename(target)
        try:
            pending.replace(folder / "manifest.json")
        except OSError:
            target.rename(source)
            raise
        manifest.update(updated)
    return target


# ---------------------------------------------------------------------------------------------
# Titles and descriptions (written, never uploaded)
#
# What a post says is the song's own facts, as its chart has them: its name, its original title,
# its subtitle, its tempo, how long it is, and its courses with their stars. Nothing of how the
# video was made (the results of auto play, hashes, versions) goes there: that is manifest.json's.

BRAND = "太鼓之达人"
CAPTION = "全难易度谱面确认"
FIXED_TAGS = ("太鼓之达人", "演示", "谱面确认")


def upload_title(name: str, courses: list | None = None) -> str:
    """The post's title. `courses` (Chinese names) only for a video of some of the courses at once."""
    if courses:
        return f"【{BRAND}】{name} {'+'.join(courses)} 谱面确认"
    return f"【{BRAND}】{name} {CAPTION}"


def upload_tags(name: str) -> list[str]:
    return [*FIXED_TAGS, name]


def stars(courses: list) -> str:
    return " / ".join(f'{COURSE_ZH.get(c["difficulty"], c["difficulty"])}★{c["level"]}' for c in courses if not c.get("empty"))


def format_bpm(text: str) -> str:
    try:
        value = float(text)
    except (TypeError, ValueError):
        return (text or "").strip()
    return str(int(value)) if value == int(value) else f"{value:.3f}".rstrip("0").rstrip(".")


def format_length(seconds: float) -> str:
    whole = int(round(seconds))
    return f"{whole // 60}:{whole % 60:02d}"


def description_text(name: str, original: str, subtitle: str, bpm: str, seconds: float, courses: list) -> str:
    """`courses`: (course, level) of every course the post has; written from Easy up."""
    lines = [name, ""]
    about = ([f"原曲：{original}"] if original else []) + ([subtitle] if subtitle else [])
    if about:
        lines += [*about, ""]
    facts = ([f"BPM：{format_bpm(bpm)}"] if format_bpm(bpm) else []) + ([f"时长：{format_length(seconds)}"] if seconds > 0 else [])
    if facts:
        lines += [*facts, ""]
    levels = dict(courses)
    listed = [c for c in PART_ORDER if c in levels] + [c for c in levels if c not in PART_ORDER]
    lines += ["难度：", "", *[f"{COURSE_ZH.get(c, c)} ★{levels[c]}" for c in listed]]
    return "\n".join(lines)


def write_texts(folder: Path, report: dict, song: Song, language: str = "zh", selected: bool = False) -> dict:
    show = report["show"]
    courses = [c for c in show["courses"] if not c.get("empty")]
    name = (courses[0].get("title") if courses else "") or song.name
    some = [COURSE_ZH.get(c["difficulty"], c["difficulty"]) for c in courses] if selected else None
    title = upload_title(name, some)
    description = description_text(name, song.original, song.subtitle_in(language), song.bpm, show.get("songSeconds") or 0,
                                   [(c["difficulty"], c["level"]) for c in courses])
    (folder / "title.txt").write_text(title + "\n", encoding="utf-8")
    (folder / "description.txt").write_text(description + "\n", encoding="utf-8")
    return {"title": title, "description": description}


# ---------------------------------------------------------------------------------------------
# Export


@dataclass
class Settings:
    app: str
    ffprobe: str
    ffmpeg: str
    out: Path
    width: int = 1920
    height: int = 1080
    fps: int = 60
    encoding: str = "hardware"
    workers: str = "auto"
    audio: str = DEFAULT_AUDIO
    slots: str = "existing"
    route: str = "auto"
    end: str = "song"
    language: str = "zh"
    retries: int = 1
    force: bool = False
    dry_run: bool = False
    cover_at: float = 0.4
    decode_check: bool = True
    courses: str = ""
    info: str = "on"
    per_course: bool = False
    collection: str = ""
    cover_font: str = ""
    events: bool = False
    production_identity: dict = field(default_factory=dict)
    validator_identity: dict = field(default_factory=dict)
    background: str = "auto"
    background_dir: str = ""
    background_file: str = ""
    movie_offset: float | None = None
    lane_opacity: float = 0.8
    movie: dict = field(default_factory=dict)

    def for_song(self, song: Song) -> Settings:
        match = match_background(song, self.background, self.background_dir, self.background_file,
                                 self.movie_offset, self.lane_opacity)
        if match["mode"] == "video":
            match["sha256"] = sha256_file(Path(match["file"]))
        return replace(self, movie=match)

    def movie_args(self) -> list[str]:
        if not self.movie.get("file"):
            return []
        return ["--background-file", self.movie["file"], "--movie-offset", str(self.movie["offset"]),
                "--lane-opacity", str(self.movie["laneOpacity"])]

    def __post_init__(self):
        self.audio = effective_audio(self.audio, self.per_course)

    def output_config(self) -> dict:
        return {"width": self.width, "height": self.height, "fps": self.fps, "encoding": self.encoding, "audio": self.audio,
                "audio_rate": 48000, "slots": self.slots, "route": self.route, "end": self.end, "language": self.language,
                "scene": SCENE, "courses": self.courses, "info": self.info, "background": self.movie}

    def scene_args(self) -> str:
        parts = [f"slots={self.slots}", f"route={self.route}", f"end={self.end}", f"info={self.info}"]
        if self.courses:
            parts.append(f"courses={self.courses}")
        if self.audio.startswith("hits:"):
            parts.append(f"hits={self.audio[5:]}")
        return ";".join(parts)

    def app_args(self, chart: Path) -> list[str]:
        args = [str(chart), "--scene", SCENE, "--scene-args", self.scene_args(), "--size", f"{self.width}x{self.height}",
                "--fps", str(self.fps), "--encoding", self.encoding, "--workers", self.workers, "--audio-rate", "48000",
                "--language", self.language, "--ffmpeg", self.ffmpeg]
        if self.audio.startswith("hits:"):
            args.append("--hit-sounds")
        if self.audio == "mute":
            args += ["--song-volume", "0"]
        return args + self.movie_args()


def export_song(song: Song, settings: Settings, renderer: dict, log_root: Path) -> dict:
    """One song: judged (dry run, for the courses' hashes and the cache key), made, validated, and
    its manifest written. Returns what happened."""
    started = time.time()
    result = {"chart": str(song.chart), "status": "failed"}
    if song.audio is None or not song.courses:
        result.update(status="skipped", reason="; ".join(song.problems))
        return result
    if settings.courses and not ({c.lower() for c, _ in song.courses} & set(settings.courses.split(","))):
        result.update(status="skipped", reason=f"no selected course ({settings.courses})")
        return result
    suffix = "--" + settings.courses.replace(",", "-") if settings.courses else ""
    folder = settings.out / (slug(f"{song.chart.parent.name}-{song.chart.stem}") + suffix)
    folder.mkdir(parents=True, exist_ok=True)
    log_path = folder / "export.log"
    with log_path.open("a", encoding="utf-8") as log:
        log.write(f"\n=== {_dt.datetime.now().isoformat(timespec='seconds')} {song.chart}\n")
        plan_report = folder / "plan.json"
        code, events = run_app(settings.app, settings.app_args(song.chart) + ["--dry-run", "--report", str(plan_report)], log=log, quiet=True)
        if code != 0:
            error = next((e.get("message") for e in events if e.get("event") == "error"), f"exit {code}")
            result.update(reason=f"dry run: {error}")
            return result
        plan = json.loads(plan_report.read_text(encoding="utf-8"))
        courses = [c for c in plan["show"]["courses"] if not c.get("empty")]
        course_hashes = [[c["difficulty"], c["hash"]] for c in courses]
        key = cache_key(sha256_file(song.audio), sha256_file(song.chart), course_hashes, renderer, settings.output_config())
        result.update(key=key, folder=str(folder), lanes=[c["difficulty"] for c in plan["show"]["courses"]],
                      frames=plan["frames"], seconds=plan["seconds"], diagnostics=plan["show"]["diagnostics"])
        manifest_path = folder / "manifest.json"
        video = folder / video_filename(song, courses, bool(settings.courses))
        if not settings.force and manifest_path.exists():
            cached = False
            try:
                done = json.loads(manifest_path.read_text(encoding="utf-8"))
                old_name = done.get("video", {}).get("file", "video.mp4")
                previous = folder / old_name if Path(old_name).name == old_name else video
                cached = done.get("key") == key and previous.exists() and done.get("video", {}).get("bytes") == previous.stat().st_size and sha256_file(previous) == done.get("video", {}).get("sha256") and done.get("validation") == "validation.json" and json.loads((folder / "validation.json").read_text(encoding="utf-8")).get("ok") is True
            except (json.JSONDecodeError, OSError):
                pass
            if cached and done.get("validatorIdentity") != settings.validator_identity:
                checked = validate(previous, settings.ffprobe, settings.ffmpeg,
                                   {"width": settings.width, "height": settings.height, "fps": settings.fps, "frames": plan["frames"], "audio_rate": 48000}, decode=settings.decode_check)
                cached = checked["ok"]
                if cached and not settings.dry_run:
                    (folder / "validation.json").write_text(json.dumps(checked, indent=2, ensure_ascii=False), encoding="utf-8")
                    done["validatorIdentity"] = settings.validator_identity
                    manifest_path.write_text(json.dumps(done, indent=2, ensure_ascii=False), encoding="utf-8")
            if cached:
                current = previous if settings.dry_run else rename_cached_video(folder, done, video.name)
                result.update(status="up to date", video=str(current))
                return result
        if settings.dry_run:
            result.update(status="planned")
            return result
        # Not done until validated: the old manifest goes first, the video is made under another name.
        manifest_path.unlink(missing_ok=True)
        partial = folder / "video.partial.mp4"
        report_path = folder / "report.json"
        last_error = ""
        for attempt in range(1, settings.retries + 2):
            partial.unlink(missing_ok=True)
            print(f"  attempt {attempt}: {len(courses)} courses, {plan['frames']} frames")
            code, events = run_app(settings.app, settings.app_args(song.chart) + ["--out", str(partial), "--report", str(report_path)], log=log)
            if code == 0:
                report = json.loads(report_path.read_text(encoding="utf-8"))
                checked = validate(partial, settings.ffprobe, settings.ffmpeg,
                                   {"width": settings.width, "height": settings.height, "fps": settings.fps,
                                    "frames": report["frames"], "audio_rate": 48000}, decode=settings.decode_check)
                checked["checks"].append({"check": "encoder matches production identity",
                                          "ok": not settings.production_identity or report["encoder"] == settings.production_identity["encoder"],
                                          "detail": report["encoder"]})
                checked["ok"] = all(c["ok"] for c in checked["checks"])
                (folder / "validation.json").write_text(json.dumps(checked, indent=2, ensure_ascii=False), encoding="utf-8")
                if checked["ok"]:
                    break
                last_error = "validation: " + "; ".join(c["check"] for c in checked["checks"] if not c["ok"])
            else:
                last_error = next((e.get("message") for e in events if e.get("event") == "error"), f"exit {code}")
            log.write(f"attempt {attempt} failed: {last_error}\n")
            print(f"  attempt {attempt} failed: {last_error}")
        else:
            partial.unlink(missing_ok=True)
            result.update(reason=last_error)
            return result
        video.unlink(missing_ok=True)
        partial.replace(video)
        # The cover: a still of the video, as the video draws it.
        stills = folder / "stills"
        cover_seconds = round(report["seconds"] * settings.cover_at, 3)
        code, _ = run_app(settings.app, settings.app_args(song.chart) + ["--stills", str(cover_seconds), "--stills-dir", str(stills)], log=log, quiet=True)
        cover = None
        if code == 0:
            shot = next(iter(sorted(stills.glob("frame-*.png"))), None)
            if shot:
                cover = folder / "cover.png"
                shutil.move(str(shot), cover)
        shutil.rmtree(stills, ignore_errors=True)
        texts = write_texts(folder, report, song, settings.language, bool(settings.courses))
        manifest = {
            "key": key,
            "tool": TOOL_VERSION,
            "made": _dt.datetime.now().astimezone().isoformat(timespec="seconds"),
            "chart": {"path": str(song.chart.resolve()), "sha256": sha256_file(song.chart), "courses": course_hashes},
            "audio": {"path": str(song.audio.resolve()), "sha256": sha256_file(song.audio)},
            "renderer": renderer,
            "output": settings.output_config(),
            "command": [settings.app, "--export-video", *settings.app_args(song.chart), "--out", str(video)],
            "video": {"file": video.name, "bytes": video.stat().st_size, "sha256": sha256_file(video), **checked["video"]},
            "audioStream": checked["audio"],
            "validation": "validation.json",
            "validatorIdentity": settings.validator_identity,
            "report": "report.json",
            "cover": cover.name if cover else None,
            "title": texts["title"],
            "timings": report["timings"],
            "realtime": report["realtime"],
            "encoder": report["encoder"],
            "results": report["show"]["courses"],
            "diagnostics": report["show"]["diagnostics"],
        }
        manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
        result.update(status="made", video=str(video), realtime=report["realtime"], took=time.time() - started, encoder=report["encoder"])
        return result


def make_settings(a) -> Settings:
    app = a.app or default_app()
    if not app or not Path(app).exists():
        sys.exit("OurTaikoEdit was not found: build it (dotnet build -c Release) or pass --app.")
    ffmpeg = a.ffmpeg or find_tool("ffmpeg", None)
    ffprobe = a.ffprobe or find_tool("ffprobe", ffmpeg)
    if not ffmpeg or not ffprobe:
        sys.exit("ffmpeg and ffprobe are needed: put them on PATH or pass --ffmpeg/--ffprobe.")
    width, height, fps = PRESETS[a.preset]
    if a.size:
        width, height = (int(x) for x in a.size.lower().split("x"))
    if a.fps:
        fps = a.fps
    per_course = bool(getattr(a, "per_course", False))
    if not 0 <= a.lane_opacity <= 1 or (a.movie_offset is not None and not -86400 <= a.movie_offset <= 86400):
        sys.exit("--lane-opacity must be 0..1 and --movie-offset must be -86400..86400 seconds")
    a.audio = effective_audio(a.audio, per_course)
    if a.audio not in AUDIO_MODES and not a.audio.startswith("hits:"):
        sys.exit("--audio is song, mute, hits:top or hits:<course>")
    if per_course and a.encoding == "none":
        sys.exit("--per-course requires MP4/H.264/AAC; --encoding none is only for preview MOV.")
    if per_course and a.five:
        sys.exit("--per-course makes a video a course; --five is five lanes in one video. Use one of them.")
    if per_course and a.audio.startswith("hits:") and a.audio != "hits:top":
        sys.exit("--per-course: each video has its own course's hit sounds (--audio hits:top), the song alone (song) or no sound (mute).")
    # The song's information column: beside the lanes of an all-courses video, not beside a course alone.
    info = a.info or ("off" if per_course else "on")
    return Settings(app=app, ffprobe=ffprobe, ffmpeg=ffmpeg, out=Path(a.out), width=width, height=height, fps=fps,
                    encoding=a.encoding, workers=str(a.workers), audio=a.audio, slots="five" if a.five else "existing",
                    route=a.route, end=a.end, language=a.language, retries=a.retries, force=a.force, dry_run=a.dry_run,
                    decode_check=not a.no_decode_check, courses=a.courses, info=info, per_course=per_course,
                    collection=getattr(a, "collection", "") or "", cover_font=getattr(a, "cover_font", "") or "",
                    events=bool(getattr(a, "events", False)), background=a.background, background_dir=a.background_dir,
                    background_file=a.background_file, movie_offset=a.movie_offset, lane_opacity=a.lane_opacity)


def tool_identity(program: str) -> dict:
    path = Path(shutil.which(program) or program).resolve()
    version = subprocess.run([str(path), "-version"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             check=True, timeout=30).stdout.decode("utf-8", errors="replace").splitlines()[0]
    return {"path": str(path), "sha256": sha256_file(path), "version": version}


def production_identity(settings, info: dict) -> dict:
    codec = (info.get("hardwareEncoder") or info.get("softwareEncoder") or "libx264") if settings.encoding == "hardware" else info.get("softwareEncoder") or "libx264"
    preset = "medium" if settings.encoding == "hardware" else settings.encoding
    hardware = {"h264_nvenc": ["-preset", "p4", "-tune", "hq", "-rc", "vbr", "-cq", "18", "-b:v", "0"],
                "h264_videotoolbox": ["-q:v", "65"], "h264_amf": ["-quality", "quality", "-rc", "cqp", "-qp_i", "18", "-qp_p", "20", "-qp_b", "22"],
                "h264_qsv": ["-global_quality", "20"]}
    arguments = hardware.get(codec, ["-preset", preset, "-crf", "18"] if codec == "libx264" else ["-q:v", "2"])
    return {"ffmpeg": tool_identity(settings.ffmpeg), "encoder": codec, "arguments": arguments, "pixelFormat": "yuv420p"}


def effective_audio(audio: str, per_course: bool) -> str:
    return ("hits:top" if per_course else "song") if audio == "auto" else audio


def cmd_export(a) -> int:
    if a.dry_run:
        # Plans and application reports are disposable; even existing output bytes stay untouched.
        import argparse
        with tempfile.TemporaryDirectory(prefix="taiko-video-plan-") as temporary:
            planned = argparse.Namespace(**vars(a))
            planned.out = str(Path(temporary) / "out")
            code = _cmd_export(planned)
            summary_path = Path(planned.out) / "batch.json"
            if summary_path.exists():
                summary = json.loads(summary_path.read_text(encoding="utf-8"))
                print("@@" + json.dumps({"event": "plan", "out": a.out, "summary": summary}, ensure_ascii=False), flush=True)
            return code
    return _cmd_export(a)


def _cmd_export(a) -> int:
    settings = make_settings(a)
    info = app_info(settings.app, settings.ffmpeg)
    renderer = renderer_identity(info)
    settings.production_identity = production_identity(settings, info)
    settings.validator_identity = {**tool_identity(settings.ffprobe), "fullDecode": settings.decode_check}
    renderer["production"] = settings.production_identity
    charts = find_charts(a.paths)
    settings.out.mkdir(parents=True, exist_ok=True)
    # A preset (ultrafast … slow) is x264's; "hardware" is the graphics card's encoder, or x264 without one.
    software = info.get("softwareEncoder") or "libx264"
    encoder = (info.get("hardwareEncoder") or software) if settings.encoding == "hardware" else software
    print(f"{len(charts)} chart(s); app {renderer['app']}; encoder {encoder}"
          f" ({settings.encoding}); {settings.width}x{settings.height}@{settings.fps}")
    if settings.per_course:
        import multipart
        return multipart.export_per_course(charts, settings, renderer, info)
    results, started = [], time.time()
    for n, chart in enumerate(charts, 1):
        song = scan_chart(chart)
        print(f"[{n}/{len(charts)}] {song.name} ({', '.join(c for c, _ in song.courses) or 'no courses'})")
        try:
            selected = settings.for_song(song)
            result = export_song(song, selected, renderer, settings.out)
            result["background"] = selected.movie
        except Exception as e:   # one song's failure is not the batch's
            result = {"chart": str(chart), "status": "failed", "reason": f"{type(e).__name__}: {e}"}
        results.append(result)
        print(f"  -> {result['status']}" + (f": {result.get('reason')}" if result.get("reason") else "")
              + (f" ({result['realtime']:.2f}x realtime)" if result.get("realtime") else ""))
    summary = {
        "tool": TOOL_VERSION, "finished": _dt.datetime.now().astimezone().isoformat(timespec="seconds"),
        "seconds": time.time() - started, "settings": settings.output_config(), "renderer": renderer, "songs": results,
        "counts": {s: sum(r["status"] == s for r in results) for s in sorted({r["status"] for r in results})},
    }
    (settings.out / "batch.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")
    print("done:", summary["counts"])
    return 0 if all(r["status"] in ("made", "up to date", "planned") for r in results) else 1


def cmd_scan(a) -> int:
    rows = []
    for chart in find_charts(a.paths):
        song = scan_chart(chart)
        try:
            match = match_background(song, a.background, a.background_dir, a.background_file, a.movie_offset, a.lane_opacity)
        except (ValueError, OSError) as e:
            match = {"mode": "error", "reason": str(e)}
            song.problems.append(str(e))
        print("  background:", match.get("file") or match["mode"], match.get("source", ""))
        rows.append({"chart": str(chart), "background": match, "title": song.name, "courses": song.courses, "audio": str(song.audio) if song.audio else None,
                     "problems": song.problems})
        print(f"{song.name}: {len(song.courses)} lanes {song.courses}" + (f"  !! {'; '.join(song.problems)}" if song.problems else ""))
    if a.json:
        Path(a.json).write_text(json.dumps(rows, indent=2, ensure_ascii=False), encoding="utf-8")
    return 0


def cmd_verify_package(a) -> int:
    """Read-only checks for a single post, or every post in upload-ready."""
    import multipart
    root = Path(a.folder)
    if not root.is_dir():
        print(f"Missing folder: {root}", file=sys.stderr)
        return 1
    folders = sorted(p for p in root.iterdir() if p.is_dir()) if root.name == multipart.UPLOAD_DIR and not (root / "upload.json").is_file() else [root]
    if not folders:
        print(f"No packages in {root}", file=sys.stderr)
        return 1
    failed = 0
    for folder in folders:
        try:
            multipart.verify_package(folder)
            print(f"READY  {folder.name}")
        except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError) as error:
            failed += 1
            print(f"FAILED {folder.name}  {error}", file=sys.stderr)
    print(f"{len(folders) - failed}/{len(folders)} packages ready")
    return int(failed > 0)


def cmd_info(a) -> int:
    app = a.app or default_app()
    if not app:
        sys.exit("OurTaikoEdit was not found: pass --app.")
    info = app_info(app)
    info["ffprobe"] = a.ffprobe or find_tool("ffprobe", info.get("ffmpeg"))
    info["presets"] = {k: list(v) for k, v in PRESETS.items()}
    info["renderer"] = renderer_identity(info)
    print(json.dumps(info, indent=2, ensure_ascii=False))
    return 0


def cmd_validate(a) -> int:
    ffmpeg = a.ffmpeg or find_tool("ffmpeg", None)
    ffprobe = a.ffprobe or find_tool("ffprobe", ffmpeg)
    expect = {}
    if a.report:
        report = json.loads(Path(a.report).read_text(encoding="utf-8"))
        expect = {"width": report["width"], "height": report["height"], "fps": report["fps"], "frames": report["frames"],
                  "audio_rate": report.get("audioRate") or 48000}
    result = validate(Path(a.video), ffprobe, ffmpeg, expect)
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0 if result["ok"] else 1


def cmd_benchmark(a) -> int:
    """One song made the way a batch makes it, its parts timed; with --draw-only the frames are
    drawn and thrown away (no encoder), to tell drawing from encoding."""
    settings = make_settings(a)
    info = app_info(settings.app)
    charts = find_charts(a.paths)
    settings.out.mkdir(parents=True, exist_ok=True)
    rows = []
    for chart in charts:
        selected = settings.for_song(scan_chart(chart))
        for mode in (["draw-only"] if a.draw_only else []) + ["video"]:
            report_path = settings.out / f"bench-{slug(chart.stem)}-{mode}.json"
            args = selected.app_args(chart) + ["--report", str(report_path)]
            args += ["--draw-only"] if mode == "draw-only" else ["--out", str(settings.out / f"bench-{slug(chart.stem)}.mp4")]
            started = time.time()
            code, events = run_app(settings.app, args)
            wall = time.time() - started
            if code != 0:
                rows.append({"chart": str(chart), "mode": mode, "error": [e for e in events if e.get("event") == "error"]})
                continue
            report = json.loads(report_path.read_text(encoding="utf-8"))
            row = {
                "chart": str(chart), "mode": mode, "lanes": len(report["show"]["courses"]), "frames": report["frames"],
                "videoSeconds": report["seconds"], "wallSeconds": wall, "timings": report["timings"], "realtime": report["realtime"],
                "encoder": report["encoder"], "workers": report["workers"], "process": report["process"],
                "bytes": (settings.out / f"bench-{slug(chart.stem)}.mp4").stat().st_size if mode == "video" else None,
            }
            frames = max(1, report["frames"])
            row["msPerFrame"] = 1000 * report["timings"]["encode"] / frames
            rows.append(row)
            print(f"{chart.name} [{mode}]: {report['frames']} frames in {report['timings']['total']:.1f} s "
                  f"= {report['realtime']:.2f}x realtime ({row['msPerFrame']:.2f} ms/frame drawn+encoded, encoder {report['encoder']})")
    out = {"tool": TOOL_VERSION, "machine": {"processors": os.cpu_count(), "platform": sys.platform},
           "hardwareEncoder": info.get("hardwareEncoder"), "softwareEncoder": info.get("softwareEncoder"), "runs": rows}
    (settings.out / "benchmark.json").write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
    return 0 if all("error" not in r for r in rows) else 1


def parse_courses(value: str) -> str:
    if value == "":
        return ""
    names = {"ura": "edit", **{c.lower(): c.lower() for c in COURSE_ORDER}}
    parts = [p.strip().lower() for p in value.split(",")]
    if not parts or any(p not in names for p in parts):
        raise argparse.ArgumentTypeError("courses: edit (ura), oni, hard, normal, easy; separate with commas")
    selected = {names[p] for p in parts}
    return ",".join(c.lower() for c in COURSE_ORDER if c.lower() in selected)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="taiko_video", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    def tools(p):
        p.add_argument("--app", help="OurTaikoEdit executable (default: this checkout's Release build)")
        p.add_argument("--ffmpeg")
        p.add_argument("--ffprobe")

    def backgrounds(p):
        p.add_argument("--background", choices=("auto", "off", "required"), default="auto")
        p.add_argument("--background-dir", default="", help="video library by song ID or chart stem")
        p.add_argument("--background-file", default="", help="explicit movie for the selected songs")
        p.add_argument("--movie-offset", type=float, help="seconds after song start (negative starts earlier)")
        p.add_argument("--lane-opacity", type=float, default=0.8, help="lane background opacity over video, 0..1")

    def output(p):
        backgrounds(p)
        tools(p)
        p.add_argument("paths", nargs="+", help=".tja files or folders (searched recursively)")
        p.add_argument("--out", default="videos", help="folder of the videos, one subfolder a song")
        p.add_argument("--preset", choices=sorted(PRESETS), default="1080p60")
        p.add_argument("--size", help="WIDTHxHEIGHT, over the preset's")
        p.add_argument("--fps", type=int)
        p.add_argument("--encoding", default="hardware", help="hardware (GPU, else x264 medium), an x264 preset, or none")
        p.add_argument("--workers", default="auto", help="copies of the app drawing frames (auto or a number)")
        p.add_argument("--audio", default=DEFAULT_AUDIO, help="auto (song for combined, hits:top per course), song, mute or hits:<course>")
        p.add_argument("--five", action="store_true", help="five lanes always (an empty one for a missing course)")
        p.add_argument("--courses", default="", type=parse_courses, help="only these courses, e.g. oni or edit,oni (default: all existing); "
                       "in one video, or with --per-course a video each")
        p.add_argument("--per-course", action="store_true", help="a video a course, and a folder a song ready to upload as one "
                       "multi-part post (upload-ready/<song>/: parts, cover, title, description, upload.json)")
        p.add_argument("--collection", default="太鼓×PJSK联动曲", help="with --per-course: the collection the posts go into, written to upload.json")
        p.add_argument("--cover-font", default="", help="with --per-course: the font file of the cover's words (default: a Chinese/Japanese system font)")
        p.add_argument("--events", action="store_true", help="with --per-course: also say what happens as lines of '@@' and a JSON object (for the window)")
        p.add_argument("--info", default=None, choices=["on", "off"], help="song information sidebar (default: on; off with --per-course)")
        p.add_argument("--route", default="auto", choices=["auto", "normal", "expert", "master"], help="branch route (auto: judged)")
        p.add_argument("--end", default="song", choices=["song", "chart"], help="end with the song (default) or after the last note")
        p.add_argument("--language", default="zh", choices=["zh", "ja", "en"])
        p.add_argument("--retries", type=int, default=1)
        p.add_argument("--force", action="store_true", help="make again even when up to date")
        p.add_argument("--dry-run", action="store_true", help="judge and plan only")
        p.add_argument("--no-decode-check", action="store_true", help="skip decoding the whole video in validation")

    p = sub.add_parser("export", help="make the videos that are missing or stale")
    output(p)
    p.set_defaults(func=cmd_export)
    p = sub.add_parser("benchmark", help="time one or more songs")
    output(p)
    p.add_argument("--draw-only", action="store_true", help="also time drawing alone, without encoding")
    p.set_defaults(func=cmd_benchmark)
    p = sub.add_parser("scan", help="list the songs and their courses")
    backgrounds(p)
    p.add_argument("paths", nargs="+")
    p.add_argument("--json")
    p.set_defaults(func=cmd_scan)
    p = sub.add_parser("info", help="the app, its scenes, encoders and versions")
    tools(p)
    p.set_defaults(func=cmd_info)
    p = sub.add_parser("validate", help="check a video with ffprobe and a full decode")
    tools(p)
    p.add_argument("video")
    p.add_argument("--report", help="the app's report, for the expected size, rate and frame count")
    p.set_defaults(func=cmd_validate)
    p = sub.add_parser("verify-package", help="verify one upload folder or all folders in upload-ready")
    p.add_argument("folder")
    p.set_defaults(func=cmd_verify_package)
    a = parser.parse_args(argv)
    return a.func(a)


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    # Run as the module other files import (multipart.py), not as a second copy named __main__.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import taiko_video
    sys.exit(taiko_video.main())
