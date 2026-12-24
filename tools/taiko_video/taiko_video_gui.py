#!/usr/bin/env python3
"""Local batch-export configuration window. Uses only Python's standard library.

The window only writes the command line of taiko_video.py and shows what it says. What is in
this file above ExportWindow (the settings and their old spellings, the command, the task
board) has no window in it, so the tests read it without one.
"""
from __future__ import annotations

import codecs
import json
import os
from pathlib import Path
import queue
import subprocess
import sys
import threading
import tempfile

import taiko_video as tv

ROOT = Path(__file__).absolute().parents[2]
CONFIG = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "OurTaikoEdit" / "video-export.json"

# What is shown, and what it is on the command line.
MODES = {"全部难度分别出片（多P投稿包）": "per-course", "全难度同屏": "same", "指定难度组合（同屏）": "combo"}
COURSES = {"简单": "easy", "普通": "normal", "困难": "hard", "鬼": "oni", "里鬼": "edit"}
AUDIO = {"自动（按输出模式）": "auto", "BGM + 当前难度击打音": "hits:top", "仅 BGM": "song", "静音": "mute"}
ENCODING = {"自动硬件编码（本机 NVENC）": "hardware", "CPU x264 medium": "medium", "CPU x264 ultrafast": "ultrafast"}
ROUTES = {"自动判定": "auto", "普通分歧": "normal", "玄人分歧": "expert", "达人分歧": "master"}
ENDS = {"歌曲结束": "song", "谱面结束后 2 秒": "chart"}
WORKERS = ["auto", "1", "2", "4", "6", "8"]
BACKGROUNDS = {"自动匹配": "auto", "关闭（静态）": "off", "必须有视频": "required"}
CHOICES = {"mode": MODES, "audio": AUDIO, "encoding": ENCODING, "route": ROUTES, "end": ENDS, "background": BACKGROUNDS}
# How the first version of this window wrote some of them.
OLD_LABELS = {"audio": {"BGM + 最高所选难度击打音": "hits:top"},
              "course": {"全部已有难度": "", "里鬼 / Edit": "edit", "鬼 / Oni": "oni", "困难 / Hard": "hard",
                         "普通 / Normal": "normal", "简单 / Easy": "easy"}}

DEFAULTS = dict(input=str(ROOT / "input"), output=str(ROOT / "output"), mode="per-course", courses=[], audio=tv.DEFAULT_AUDIO,
                preset="1080p60", encoding="hardware", route="auto", end="song", workers="auto",
                info=True, info_per_course=False, force=False, collection="太鼓×PJSK联动曲",
                background="auto", background_dir="", background_file="", movie_offset="", lane_opacity="0.8", preview_at="10")


def load_settings(saved) -> dict:
    """The settings to start with: the defaults, and over them what was saved, whichever version
    of the window saved it (the first one saved the words it showed, and one course or all)."""
    values = dict(DEFAULTS)
    if not isinstance(saved, dict):
        return values
    for key, default in DEFAULTS.items():
        if key not in saved:
            continue
        value = saved[key]
        if key in CHOICES:
            if value in CHOICES[key]:                           # the words shown
                value = CHOICES[key][value]
            value = OLD_LABELS.get(key, {}).get(value, value)
            if value in CHOICES[key].values():
                values[key] = value
        elif key == "courses":
            if isinstance(value, list):
                values[key] = [c for c in COURSES.values() if c in value]
        elif key == "preset":
            if value in tv.PRESETS:
                values[key] = value
        elif key == "workers":
            if str(value) in WORKERS:
                values[key] = str(value)
        elif isinstance(default, bool):
            if isinstance(value, bool):
                values[key] = value
        elif isinstance(value, str):
            values[key] = value
    if "mode" not in saved:
        # Saved before there were modes: every course in one video, or one course alone, as it was.
        old = OLD_LABELS["course"].get(saved.get("course"), saved.get("course") if saved.get("course") in COURSES.values() else "")
        values["mode"] = "combo" if old else "same"
        values["courses"] = [old] if old else []
    return values


def problem_with(values: dict) -> str:
    """Why these settings cannot be started ("" when they can)."""
    if values["mode"] == "combo" and not values["courses"]:
        return "「指定难度组合」需要至少勾选一个难度。"
    try:
        if not 0 <= float(values["lane_opacity"]) <= 1 or not -86400 <= float(values["movie_offset"] or 0) <= 86400:
            raise ValueError
    except ValueError:
        return "轨道不透明度应在 0–1 之间，视频偏移应为 ±86400 秒以内的数字。"
    return ""


def build_command(values: dict, paths: list[str], dry_run: bool = False, python: str | None = None, events: bool = True) -> list[str]:
    """The command line of taiko_video.py for these settings."""
    python = python or sys.executable
    # pythonw has no stdout; the child must use the console interpreter with captured pipes.
    if Path(python).stem.lower() == "pythonw":
        python = str(Path(python).with_name("python.exe"))
    per_course = values["mode"] == "per-course"
    info = values["info_per_course"] if per_course else values["info"]
    args = [python, "-u", str(Path(__file__).with_name("taiko_video.py")), "export", *paths,
            "--out", values["output"], "--audio", values["audio"], "--preset", values["preset"],
            "--encoding", values["encoding"], "--route", values["route"], "--end", values["end"],
            "--workers", values["workers"], "--info", "on" if info else "off"]
    courses = ",".join(c for c in COURSES.values() if c in values["courses"])
    args += ["--background", values["background"], "--lane-opacity", values["lane_opacity"]]
    for key in ("background_dir", "background_file", "movie_offset"):
        if values[key].strip():
            args.extend(["--" + key.replace("_", "-"), values[key].strip()])
    if per_course:
        args.append("--per-course")
        if values.get("collection"):
            args += ["--collection", values["collection"]]
        if events:
            args.append("--events")
    if courses and values["mode"] != "same":
        args += ["--courses", courses]
    if values["force"]:
        args.append("--force")
    if dry_run:
        args.append("--dry-run")
    return args


def background_of(song, values):
    return tv.match_background(song, values["background"], values["background_dir"].strip(),
                               values["background_file"].strip(), values["movie_offset"].strip() or None,
                               values["lane_opacity"])


def preview_frame(song, values):
    """Render a real CourseBoard still without writing to the batch folder."""
    app, ffmpeg = tv.default_app(), tv.find_tool("ffmpeg", None)
    if not app or not ffmpeg:
        raise ValueError("未找到 Release 应用或 FFmpeg。")
    at = float(values["preview_at"])
    if not 0 <= at <= 86400:
        raise ValueError("预览时间应在 0–86400 秒之间。")
    per = values["mode"] == "per-course"
    courses = [c.lower() for c, _ in song.courses if not values["courses"] or c.lower() in values["courses"]]
    if not courses and values["mode"] != "same":
        raise ValueError("这首歌没有所选难度。")
    with tempfile.TemporaryDirectory(prefix="taiko-preview-") as folder:
        config = tv.Settings(app, "", ffmpeg, Path(folder), width=960, height=540,
                             per_course=per, route=values["route"], end=values["end"], audio=values["audio"],
                             courses="" if values["mode"] == "same" else ",".join(courses[:1] if per else courses),
                             info="on" if values["info_per_course" if per else "info"] else "off",
                             movie=background_of(song, values))
        args = config.app_args(song.chart) + ["--stills", str(at), "--stills-dir", folder]
        code, events = tv.run_app(app, args, quiet=True)
        if code:
            raise ValueError(next((e["message"] for e in events if e.get("event") == "error"), "预览失败"))
        return next(Path(folder).glob("frame-*.png")).read_bytes()


class TaskBoard:
    """What the batch said of each song and each of its courses (the '@@' lines of
    `taiko_video.py export --per-course --events`), and the words shown for it."""

    def __init__(self):
        self.songs: dict[str, dict] = {}      # by song id
        self.order: list[str] = []
        self.dry_run = False
        self.finished: dict | None = None

    def apply(self, event: dict) -> str | None:
        """Takes one event; returns the id of the song whose rows changed."""
        kind = event.get("event")
        if kind == "batch":
            self.songs, self.order, self.finished = {}, [], None
            self.dry_run = bool(event.get("dryRun"))
            for row in event.get("list", []):
                self.order.append(row["id"])
                self.songs[row["id"]] = {"id": row["id"], "chart": row.get("chart"), "title": row.get("title", ""), "status": "planned",
                                         "done": 0, "total": len(row.get("courses", [])), "reason": "",
                                         "courses": {c: {"course": c, "status": "planned", "outcome": "", "target": True} for c in row.get("courses", [])}}
            return None
        if kind == "done":
            self.finished = event
            return None
        song = self.songs.get(event.get("id"))
        if song is None:
            return None
        if kind == "song":
            for key in ("title", "status", "done", "total", "chart", "folder", "cover"):
                if key in event:
                    song[key] = event[key]
            song["reason"] = event.get("reason", "")
            listed = {c["course"]: c for c in event.get("courses", [])}
            if listed:
                song["courses"] = {name: {**song["courses"].get(name, {}), **row} for name, row in listed.items()}
        elif kind == "course":
            row = song["courses"].setdefault(event["course"], {"course": event["course"]})
            row.update({k: v for k, v in event.items() if k not in ("event", "id")})
            row.pop("percent", None)
            if "reason" not in event:
                row.pop("reason", None)
        elif kind == "progress":
            row = song["courses"].get(event.get("course"))
            if row is not None:
                row["percent"] = 100 * event.get("frame", 0) / max(1, event.get("frames", 1))
        if kind in ("song", "course") and song["courses"]:
            song["done"] = sum(c.get("status") == "ready" for c in song["courses"].values())
        return song["id"]

    @staticmethod
    def course_name(row: dict) -> str:
        name = tv.COURSE_ZH.get(row["course"], row["course"])
        return f"{name} ★{row['level']}" if row.get("level") else name

    def course_state(self, row: dict) -> str:
        status, outcome = row.get("status"), row.get("outcome")
        if status == "rendering":
            return f"正在导出 {row['percent']:.0f}%" if "percent" in row else "正在导出"
        if status == "ready":
            return "完成（已是最新）" if outcome == "up to date" else "完成"
        if status == "failed":
            return "失败"
        if status == "skipped" or row.get("target") is False:
            return "未选择"
        return "待导出" if self.dry_run and outcome == "planned" else "等待中"

    def song_state(self, song: dict) -> str:
        if song["status"] == "skipped":
            return "已跳过"
        return f"{song.get('done', 0)}/{song.get('total', 0)} 难度完成"

    def package_state(self, song: dict) -> str:
        status = song["status"]
        if status == "ready":
            return "投稿包：READY"
        if status == "rendering":
            return "投稿包：进行中"
        if status == "partial":
            return "投稿包：未完成" + (f"（{song['reason']}）" if song.get("reason") else "")
        if status == "failed":
            return "投稿包：失败" + (f"（{song['reason']}）" if song.get("reason") else "")
        if status == "skipped":
            return song.get("reason") or "已跳过"
        return "投稿包：仅试算" if self.dry_run else "投稿包：等待中"

    def lines(self, song_id: str) -> list[str]:
        """The song's task as text: its name, a line a course, and its package."""
        song = self.songs[song_id]
        rows = [song["title"]]
        for name in tv.PART_ORDER:
            if name in song["courses"]:
                row = song["courses"][name]
                rows.append(f"{tv.COURSE_ZH.get(name, name)}   {self.course_state(row)}")
        rows += [self.song_state(song), self.package_state(song)]
        return rows


def main():
    import tkinter as tk
    from tkinter import ttk
    if os.name == "nt":
        import ctypes
        ctypes.windll.shcore.SetProcessDpiAwareness(1)
    root = tk.Tk()
    ttk.Style(root).theme_use("vista" if os.name == "nt" else "clam")
    ExportWindow(root)
    root.mainloop()


class ExportWindow:
    def __init__(self, root, config: Path = CONFIG, autoscan: bool = True):
        import tkinter as tk
        from tkinter import ttk
        from tkinter.scrolledtext import ScrolledText
        self.tk, self.ttk = tk, ttk
        self.root, self.config = root, config
        root.title("OurTaikoEdit · 视频批量导出")
        root.geometry(f"1100x{min(1010, root.winfo_screenheight() - 90)}")
        root.minsize(960, min(820, root.winfo_screenheight() - 90))
        self.events = queue.Queue()
        self.process = None
        self.busy = False
        self.stopping = False
        self.charts = []
        self.board = TaskBoard()
        self.rows: dict[str, str] = {}       # chart path -> the song's row in the table
        self.pending = ""                    # a line of the batch's output not yet whole
        try:
            saved = json.loads(config.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            saved = None
        values = load_settings(saved)
        label = {key: {code: text for text, code in choices.items()} for key, choices in CHOICES.items()}
        self.v = {}
        for key, value in values.items():
            if key == "courses":
                continue
            self.v[key] = tk.BooleanVar(value=value) if isinstance(value, bool) else tk.StringVar(value=label.get(key, {}).get(value, value))
        self.course = {code: tk.BooleanVar(value=code in values["courses"]) for code in COURSES.values()}

        compact = root.winfo_screenheight() < 900
        outer = ttk.Frame(root, padding=8 if compact else 16)
        outer.pack(fill="both", expand=True)
        if not compact:
            ttk.Label(outer, text="视频批量导出", font=("Microsoft YaHei UI", 19, "bold")).pack(anchor="w")
            ttk.Label(outer, text="AUTO 演示 · 原始谱面和音频只读 · 支持缓存续跑 · 只生成本地投稿素材，不上传").pack(anchor="w", pady=(3, 10))
        paths = ttk.Frame(outer)
        paths.pack(fill="x")
        paths.columnconfigure(1, weight=1)
        for row, (key, text) in enumerate((("input", "输入文件夹"), ("output", "输出文件夹"))):
            ttk.Label(paths, text=text).grid(row=row, column=0, padx=(0, 10), pady=3)
            ttk.Entry(paths, textvariable=self.v[key]).grid(row=row, column=1, sticky="ew", pady=3)
            ttk.Button(paths, text="浏览…", command=lambda k=key: self.browse(k)).grid(row=row, column=2, padx=(8, 0))

        if root.winfo_screenheight() < 1040:
            tabs = ttk.Notebook(outer)
            tabs.pack(fill="x", pady=6)
            options = ttk.Frame(tabs, padding=5)
            movies = ttk.Frame(tabs, padding=5)
            tabs.add(options, text="导出配置")
            tabs.add(movies, text="视频背景 · 只使用画面")
        else:
            options = ttk.LabelFrame(outer, text="导出配置", padding=10)
            options.pack(fill="x", pady=8)
            movies = ttk.LabelFrame(outer, text="视频背景 · 只使用画面", padding=8)
            movies.pack(fill="x", pady=(0, 7))
        for column in (1, 3):
            options.columnconfigure(column, weight=1)
        modes = ttk.Frame(options)
        modes.grid(row=0, column=0, columnspan=4, sticky="w")
        ttk.Label(modes, text="输出模式").pack(side="left", padx=(0, 12))
        for text in MODES:
            ttk.Radiobutton(modes, text=text, value=text, variable=self.v["mode"], command=self.mode_changed).pack(side="left", padx=(0, 18))
        picks = ttk.Frame(options)
        picks.grid(row=1, column=0, columnspan=4, sticky="w", pady=(6, 2))
        ttk.Label(picks, text="难度").pack(side="left", padx=(0, 12))
        self.course_boxes = [ttk.Checkbutton(picks, text=text, variable=self.course[code]) for text, code in COURSES.items()]
        for box in self.course_boxes:
            box.pack(side="left", padx=(0, 14))
        self.course_hint = ttk.Label(picks, text="")
        self.course_hint.pack(side="left", padx=(8, 0))
        fields = [("audio", "声音", AUDIO), ("preset", "画质", tv.PRESETS), ("encoding", "编码器", ENCODING),
                  ("route", "分歧路线", ROUTES), ("end", "结束时机", ENDS), ("workers", "绘制进程", WORKERS)]
        for index, (key, text, choices) in enumerate(fields):
            row, column = divmod(index, 2)
            ttk.Label(options, text=text).grid(row=row + 2, column=column * 2, sticky="w", padx=(0, 8), pady=3)
            ttk.Combobox(options, textvariable=self.v[key], values=list(choices), state="readonly", width=29).grid(
                row=row + 2, column=column * 2 + 1, sticky="ew", padx=(0, 16), pady=3)
        ttk.Label(options, text="合集名称").grid(row=5, column=0, sticky="w", padx=(0, 8), pady=3)
        self.collection_entry = ttk.Entry(options, textvariable=self.v["collection"])
        self.collection_entry.grid(row=5, column=1, sticky="ew", padx=(0, 16), pady=3)
        checks = ttk.Frame(options)
        checks.grid(row=5, column=2, columnspan=2, sticky="w")
        self.info_box = ttk.Checkbutton(checks, text="显示歌曲信息栏")
        self.info_box.pack(side="left", padx=(0, 20))
        ttk.Checkbutton(checks, text="强制重新导出（忽略缓存）", variable=self.v["force"]).pack(side="left")
        self.mode_hint = ttk.Label(options, text="", wraplength=980)
        self.mode_hint.grid(row=6, column=0, columnspan=4, sticky="w", pady=(6, 0))

        movies.columnconfigure(1, weight=1)
        for row, (key, caption) in enumerate((("background_file", "指定视频"), ("background_dir", "素材目录"))):
            ttk.Label(movies, text=caption).grid(row=row, column=0, padx=(0, 8))
            ttk.Entry(movies, textvariable=self.v[key]).grid(row=row, column=1, sticky="ew", pady=2)
            ttk.Button(movies, text="浏览…", command=lambda k=key: self.browse(k)).grid(row=row, column=2, padx=5)
            ttk.Button(movies, text="清除", width=7, command=lambda k=key: self.v[k].set("")).grid(row=row, column=3)
        controls = ttk.Frame(movies)
        controls.grid(row=2, column=0, columnspan=4, sticky="ew", pady=(5, 0))
        ttk.Combobox(controls, textvariable=self.v["background"], values=list(BACKGROUNDS), width=14, state="readonly").pack(side="left")
        for key, caption in (("lane_opacity", "轨道不透明度 0–1"), ("movie_offset", "偏移秒（空为自动）"), ("preview_at", "预览秒")):
            ttk.Label(controls, text=caption).pack(side="left", padx=(13, 4))
            ttk.Entry(controls, width=7, textvariable=self.v[key]).pack(side="left")
        self.preview_button = ttk.Button(controls, text="预览所选歌曲", command=self.preview)
        self.preview_button.pack(side="right")

        listing = ttk.Frame(outer)
        listing.pack(fill="both", expand=True)
        tools = ttk.Frame(listing)
        tools.pack(fill="x", pady=(0, 6))
        self.scan_button = ttk.Button(tools, text="扫描输入文件夹", command=self.scan)
        self.scan_button.pack(side="left")
        ttk.Label(tools, text="  可按 Ctrl / Shift 多选歌曲；未选择时导出列表中的全部歌曲").pack(side="left")
        # Rows as high as their letters are on this screen (the theme's own height is for 96 dpi).
        from tkinter import font as tkfont
        ttk.Style(root).configure("Treeview", rowheight=int(tkfont.nametofont("TkDefaultFont").metrics("linespace") * 1.45))
        self.table = ttk.Treeview(listing, columns=("state", "detail", "movie"), show="tree headings",
                                  height=3 if compact else 6, selectmode="extended")
        self.table.heading("#0", text="歌曲 / 难度")
        self.table.column("#0", width=300)
        for key, text, width in (("state", "进度", 160), ("detail", "投稿包 / 说明", 240), ("movie", "背景匹配", 245)):
            self.table.heading(key, text=text)
            self.table.column(key, width=width)
        self.match_timer = None
        for key in ("background", "background_dir", "background_file", "movie_offset", "lane_opacity"):
            self.v[key].trace_add("write", self.schedule_backgrounds)
        scroll = ttk.Scrollbar(listing, orient="vertical", command=self.table.yview)
        self.table.configure(yscrollcommand=scroll.set)
        scroll.pack(side="right", fill="y")
        self.table.pack(fill="both", expand=True)

        actions = ttk.Frame(outer)
        actions.pack(fill="x", pady=8)
        self.start_button = ttk.Button(actions, text="开始导出", command=lambda: self.start(False))
        self.start_button.pack(side="left")
        self.plan_button = ttk.Button(actions, text="仅试算", command=lambda: self.start(True))
        self.plan_button.pack(side="left", padx=8)
        self.stop_button = ttk.Button(actions, text="停止", command=self.stop, state="disabled")
        self.stop_button.pack(side="left")
        ttk.Button(actions, text="保存配置", command=self.save).pack(side="left", padx=8)
        ttk.Button(actions, text="打开输出文件夹", command=self.open_output).pack(side="right")
        self.status = tk.StringVar(value="就绪。选择输出模式后点击「开始导出」。")
        ttk.Label(outer, textvariable=self.status).pack(anchor="w")
        self.progress = ttk.Progressbar(outer, mode="indeterminate")
        self.progress.pack(fill="x", pady=5)
        self.log = ScrolledText(outer, height=4, state="disabled", font=("Consolas", 10))
        self.log.pack(fill="x")
        self.mode_changed()
        root.protocol("WM_DELETE_WINDOW", self.close)
        root.after(100, self.poll)
        if autoscan:
            root.after(200, self.scan)

    # -- settings

    def values(self) -> dict:
        """The settings as they are on the command line."""
        values = {}
        for key, var in self.v.items():
            value = var.get()
            values[key] = CHOICES[key].get(value, value) if key in CHOICES else value
        values["courses"] = [code for code, var in self.course.items() if var.get()]
        return load_settings(values)

    def mode_changed(self):
        mode = MODES.get(self.v["mode"].get(), "per-course")
        for box in self.course_boxes:
            box.configure(state="disabled" if mode == "same" else "normal")
        self.info_box.configure(variable=self.v["info_per_course" if mode == "per-course" else "info"])
        self.collection_entry.configure(state="normal" if mode == "per-course" else "disabled")
        self.course_hint.configure(text={"per-course": "不勾选 = 全部实际存在的难度；勾选后只出所选难度（各自独立成片）",
                                         "same": "同屏显示歌曲已有的全部难度",
                                         "combo": "勾选的难度显示在同一个视频里（至少选一个）"}[mode])
        self.mode_hint.configure(text={
            "per-course": "每首歌按 简单→普通→困难→鬼→里鬼 各出一个单轨视频，并在输出目录 upload-ready/ 下生成投稿包"
                          "（parts/ 分P视频、cover.png、title.txt、description.txt、upload.json）。自动声音：BGM + 当前难度击打音。",
            "same": "每首歌一个视频，所有已有难度同屏。自动声音：仅 BGM；也可显式选择击打音。",
            "combo": "每首歌一个视频，只画勾选的难度；缺少全部所选难度的歌曲跳过。自动声音：仅 BGM；也可显式选择击打音。"}[mode])

    def browse(self, key):
        from tkinter import filedialog
        chosen = (filedialog.askopenfilename(parent=self.root, filetypes=[("视频", "*.mp4 *.webm *.mkv *.mov *.avi *.m4v"), ("全部", "*")])
                  if key == "background_file" else filedialog.askdirectory(initialdir=self.v[key].get(), parent=self.root))
        if chosen:
            self.v[key].set(chosen)

    def save(self, notify=True):
        from tkinter import messagebox
        try:
            self.config.parent.mkdir(parents=True, exist_ok=True)
            self.config.write_text(json.dumps(self.values(), ensure_ascii=False, indent=2), encoding="utf-8")
        except OSError as error:
            messagebox.showerror("保存失败", str(error))
            return False
        if notify:
            self.status.set("配置已保存，下次打开自动恢复。")
        return True

    def set_busy(self, value):
        self.busy = value
        for widget in (self.start_button, self.plan_button, self.scan_button, self.preview_button):
            widget.configure(state="disabled" if value else "normal")
        self.stop_button.configure(state="normal" if value and self.process else "disabled")
        if value:
            self.progress.configure(mode="indeterminate")
            self.progress.start(15)
        else:
            self.progress.stop()
            self.progress.configure(mode="determinate", value=0)

    # -- the list of songs

    def scan(self):
        from tkinter import messagebox
        if self.busy:
            return
        source = Path(self.v["input"].get()).expanduser().absolute()
        if not source.is_dir():
            messagebox.showerror("输入目录不存在", str(source))
            return
        self.set_busy(True)
        self.status.set("正在扫描谱面与音频…")

        def work():
            try:
                songs = [tv.scan_chart(p) for p in tv.find_charts([str(source)])]
                self.events.put(("scan", (source, songs)))
            except Exception as error:
                self.events.put(("error", str(error)))
        threading.Thread(target=work, daemon=True).start()

    def show_scan(self, source, songs):
        self.scanned_source, self.charts = source, songs
        self.table.delete(*self.table.get_children())
        self.rows = {}
        for index, song in enumerate(songs):
            courses = sorted(song.courses, key=lambda c: tv.PART_ORDER.index(c[0]))
            row = self.table.insert("", "end", iid=f"song{index}", text=song.name, open=True,
                                    values=(f"{len(courses)} 个难度", "; ".join(song.problems) or "就绪"))
            self.rows[str(song.chart.resolve()).lower()] = row
            for course, level in courses:
                self.table.insert(row, "end", iid=f"{row}/{course}", text=f"    {tv.COURSE_ZH.get(course, course)} ★{level}", values=("", ""))

        self.refresh_backgrounds()

    def schedule_backgrounds(self, *_):
        if self.match_timer:
            self.root.after_cancel(self.match_timer)
        self.match_timer = self.root.after(250, self.refresh_backgrounds)

    def refresh_backgrounds(self, start=0):
        if self.match_timer:
            self.root.after_cancel(self.match_timer)
            self.match_timer = None
        values = self.values()
        end = min(start + 40, len(self.charts))
        for i in range(start, end):
            song = self.charts[i]
            try:
                data = background_of(song, values)
                label = "已匹配 · " + Path(data["file"]).name if data.get("file") else "静态 · 无 MV"
                if data.get("declared"):
                    label = "静态 · 声明的 MV 未找到"
                if data["source"] == "disabled":
                    label = "静态 · 已关闭"
            except (ValueError, OSError) as e:
                label = f"匹配失败 · {e}"
            self.table.set(f"song{i}", "movie", label)
        if end < len(self.charts):
            self.match_timer = self.root.after(1, self.refresh_backgrounds, end)

    def preview(self):
        from tkinter import messagebox
        values = self.values()
        if not self.charts or self.busy:
            self.status.set("请先扫描输入文件夹。")
            return
        if problem := problem_with(values):
            messagebox.showerror("配置不完整", problem)
            return
        index = (self.selected_songs() or [0])[0]
        song = self.charts[index]
        if values["mode"] == "per-course":
            selected = [row.split("/")[1].lower() for row in self.table.selection() if row.startswith(f"song{index}/")]
            if selected:
                values["courses"] = selected
        self.set_busy(True)
        self.status.set("正在生成实际轨道预览…")
        def work():
            try:
                self.events.put(("preview", (song.name, preview_frame(song, values))))
            except Exception as error:
                self.events.put(("preview-error", str(error)))
        threading.Thread(target=work, daemon=True).start()

    def selected_songs(self) -> list[int]:
        chosen = set()
        for item in self.table.selection():
            chosen.add(int(item.split("/")[0][4:]))
        return sorted(chosen)

    def show_song(self, song_id: str):
        """A song's rows as the batch last said they are."""
        song = self.board.songs[song_id]
        row = self.rows.get(str(Path(song["chart"]).resolve()).lower()) if song.get("chart") else None
        if row is None or not self.table.exists(row):
            return
        self.table.item(row, text=song["title"], values=(self.board.song_state(song), self.board.package_state(song), self.table.set(row, "movie")))
        for name, course in song["courses"].items():
            item = f"{row}/{name}"
            text = "    " + self.board.course_name(course)
            values = (self.board.course_state(course), course.get("reason", ""))
            if self.table.exists(item):
                self.table.item(item, text=text, values=values)
            else:
                self.table.insert(row, "end", iid=item, text=text, values=values)
        if any(c.get("status") == "rendering" for c in song["courses"].values()):
            self.table.see(row)
            percent = next((c["percent"] for c in song["courses"].values() if c.get("status") == "rendering" and "percent" in c), None)
            if percent is not None:
                self.progress.stop()
                self.progress.configure(mode="determinate", value=percent)

    # -- the batch

    def start(self, dry_run):
        from tkinter import messagebox
        if self.busy:
            return
        values = self.values()
        source = Path(values["input"]).expanduser().absolute()
        output = Path(values["output"]).expanduser().absolute()
        if not source.is_dir():
            messagebox.showerror("输入目录不存在", str(source))
            return
        if source.resolve() == output.resolve() or source.resolve() in output.resolve().parents or output.resolve() in source.resolve().parents:
            messagebox.showerror("目录冲突", "输入与输出请使用互不包含的独立文件夹。")
            return
        if problem := problem_with(values):
            messagebox.showerror("配置不完整", problem)
            return
        selected = self.selected_songs()
        if selected and source != getattr(self, "scanned_source", None):
            messagebox.showinfo("请重新扫描", "输入目录已更改，请先扫描再选择歌曲。")
            return
        paths = [str(self.charts[i].chart) for i in selected] if selected else [str(source)]
        args = build_command({**values, "output": str(output)}, paths, dry_run)
        if not self.save(False):
            return
        self.stopping = False
        self.dry_run = dry_run
        self.pending = ""
        self.board = TaskBoard()
        self.set_busy(True)
        self.status.set("正在试算…" if dry_run else "正在导出…（上方列表显示每首歌各难度的进度）")
        selection = f"{len(selected)} 首已选歌曲" if selected else "输入文件夹内全部歌曲"
        self.append(f"\n{'试算' if dry_run else '导出'}：{selection} · {self.v['mode'].get()} · {values['preset']}\n")
        self.append(f"输出：{output}\n")
        try:
            self.process = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                            env={**os.environ, "PYTHONUTF8": "1"},
                                            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
        except OSError as error:
            self.set_busy(False)
            messagebox.showerror("启动失败", str(error))
            return
        self.stop_button.configure(state="normal")
        process = self.process

        def work():
            decoder = codecs.getincrementaldecoder("utf-8")("replace")
            with process:
                while chunk := process.stdout.read1(4096):
                    self.events.put(("log", decoder.decode(chunk)))
                self.events.put(("log", decoder.decode(b"", final=True)))
                code = process.wait()
            self.events.put(("done", code))
        threading.Thread(target=work, daemon=True).start()

    def stop(self):
        if not self.process or self.stopping:
            return
        self.stopping = True
        self.stop_button.configure(state="disabled")
        self.status.set("正在停止本次导出及其子进程；重新开始可继续未完成的难度…")
        process = self.process

        def work():
            if process.poll() is None:
                if os.name == "nt":
                    subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], stdout=subprocess.DEVNULL,
                                   stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
                else:
                    process.terminate()
        threading.Thread(target=work, daemon=True).start()

    def take_output(self, text: str):
        """What the batch said: its '@@' lines move the task board, the rest goes to the log."""
        whole = (self.pending + text).replace("\r", "\n")
        *lines, self.pending = whole.split("\n")
        shown = []
        for line in lines:
            if line.startswith("@@"):
                try:
                    event = json.loads(line[2:])
                    changed = self.board.apply(event)
                except ValueError:
                    continue
                if event.get("event") == "plan" and not self.board.songs:
                    for song in event["summary"]["songs"]:
                        row = self.rows.get(str(Path(song["chart"]).resolve()).lower())
                        if row and self.table.exists(row):
                            lanes = song.get("lanes", [])
                            self.table.item(row, values=("待导出" if song["status"] == "planned" else song["status"],
                                                         song.get("reason") or "仅试算：" + "、".join(tv.COURSE_ZH.get(c, c) for c in lanes), self.table.set(row, "movie")))
                            for child in self.table.get_children(row):
                                self.table.item(child, values=("待导出" if child.split("/")[-1] in lanes else "未选择", ""))
                if changed:
                    self.show_song(changed)
            elif line.strip():
                shown.append(line)
        if shown:
            self.append("\n".join(shown) + "\n")

    def append(self, text):
        self.log.configure(state="normal")
        self.log.insert("end", text.replace("\r", "\n"))
        lines = int(self.log.index("end-1c").split(".")[0])
        if lines > 1500:
            self.log.delete("1.0", f"{lines - 1200}.0")
        self.log.see("end")
        self.log.configure(state="disabled")

    def poll(self):
        from tkinter import messagebox
        for _ in range(150):
            try:
                kind, value = self.events.get_nowait()
            except queue.Empty:
                break
            if kind == "log":
                self.take_output(value)
            elif kind == "preview":
                self.set_busy(False)
                title, png = value
                popup = self.tk.Toplevel(self.root)
                popup.title(f"成片预览 · {title}")
                popup.image = self.tk.PhotoImage(data=png, format="png")
                self.ttk.Label(popup, image=popup.image).pack()
                self.status.set("预览完成。逐难度模式优先预览列表中选中的难度。")
            elif kind == "preview-error":
                self.set_busy(False)
                self.status.set("预览失败")
                messagebox.showerror("预览失败", value)
            elif kind == "scan":
                self.show_scan(*value)
                self.set_busy(False)
                self.status.set(f"找到 {len(self.charts)} 份谱面；未选择时导出全部，也可多选后开始。")
            elif kind == "error":
                self.set_busy(False)
                self.status.set("扫描失败")
                messagebox.showerror("扫描失败", value)
            elif kind == "done":
                self.take_output("\n")
                self.process = None
                self.set_busy(False)
                ready = sum(s["status"] == "ready" for s in self.board.songs.values())
                packs = f" 投稿包 READY：{ready}/{len(self.board.songs)}。" if self.board.songs and not self.board.dry_run else ""
                self.status.set("已停止。再次开始可续跑，已完成的视频会按缓存跳过。" if self.stopping else
                                "试算完成。计划见列表和下方日志；输出目录未修改。" if value == 0 and self.dry_run else
                                f"完成。{packs} 详细结果见列表、下方日志与输出目录 batch.json。" if value == 0 else
                                f"本批存在失败或跳过项（退出码 {value}）。{packs} 请查看列表、下方日志与 batch.json。")
        self.root.after(100, self.poll)

    def open_output(self):
        folder = Path(self.v["output"].get()).expanduser().absolute()
        folder.mkdir(parents=True, exist_ok=True)
        if os.name == "nt":
            os.startfile(folder)

    def close(self):
        from tkinter import messagebox
        if self.busy:
            messagebox.showinfo("任务进行中", "请先点击「停止」，等待任务结束后再关闭窗口。" if self.process else "正在扫描，请稍候再关闭。")
            return
        self.save(False)
        self.root.destroy()


if __name__ == "__main__":
    main()
