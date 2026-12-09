#!/usr/bin/env python3
"""Local batch-export configuration window. Uses only Python's standard library."""
from __future__ import annotations

import codecs
import json
import os
from pathlib import Path
import queue
import subprocess
import sys
import threading
import tkinter as tk
from tkinter import filedialog, messagebox, ttk
from tkinter.scrolledtext import ScrolledText

import taiko_video as tv

ROOT = Path(__file__).absolute().parents[2]
CONFIG = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "OurTaikoEdit" / "video-export.json"
COURSES = {"全部已有难度": "", "里鬼 / Edit": "edit", "鬼 / Oni": "oni", "困难 / Hard": "hard",
           "普通 / Normal": "normal", "简单 / Easy": "easy"}
AUDIO = {"BGM + 最高所选难度击打音": "hits:top", "仅 BGM": "song", "静音": "mute"}
ENCODING = {"自动硬件编码（本机 NVENC）": "hardware", "CPU x264 medium": "medium", "CPU x264 ultrafast": "ultrafast"}
ROUTES = {"自动判定": "auto", "普通分歧": "normal", "玄人分歧": "expert", "达人分歧": "master"}
ENDS = {"歌曲结束": "song", "谱面结束后 2 秒": "chart"}


class ExportWindow:
    def __init__(self, root: tk.Tk):
        self.root = root
        root.title("OurTaikoEdit · 视频批量导出")
        root.geometry("1020x800")
        root.minsize(900, 720)
        self.events = queue.Queue()
        self.process = None
        self.busy = False
        self.stopping = False
        self.charts = []
        defaults = dict(input=str(ROOT / "input"), output=str(ROOT / "output"), course=next(iter(COURSES)),
                        audio=next(iter(AUDIO)), preset="1080p60", encoding=next(iter(ENCODING)),
                        route=next(iter(ROUTES)), end=next(iter(ENDS)), workers="auto", info=True, force=False)
        try:
            saved = json.loads(CONFIG.read_text(encoding="utf-8"))
            defaults.update({k: v for k, v in saved.items() if k in defaults})
        except (OSError, ValueError, TypeError, AttributeError):
            pass
        self.v = {k: tk.BooleanVar(value=v) if isinstance(v, bool) else tk.StringVar(value=v) for k, v in defaults.items()}
        for key, choices in (("course", COURSES), ("audio", AUDIO), ("encoding", ENCODING), ("route", ROUTES),
                             ("end", ENDS), ("preset", tv.PRESETS)):
            if self.v[key].get() not in choices:
                self.v[key].set(next(iter(choices)))
        outer = ttk.Frame(root, padding=16)
        outer.pack(fill="both", expand=True)
        ttk.Label(outer, text="视频批量导出", font=("Microsoft YaHei UI", 19, "bold")).pack(anchor="w")
        ttk.Label(outer, text="单难度或全难度 AUTO 演示 · 原始谱面和音频只读 · 支持缓存续跑").pack(anchor="w", pady=(3, 12))
        paths = ttk.Frame(outer)
        paths.pack(fill="x")
        paths.columnconfigure(1, weight=1)
        for row, (key, label) in enumerate((("input", "输入文件夹"), ("output", "输出文件夹"))):
            ttk.Label(paths, text=label).grid(row=row, column=0, padx=(0, 10), pady=4)
            ttk.Entry(paths, textvariable=self.v[key]).grid(row=row, column=1, sticky="ew", pady=4)
            ttk.Button(paths, text="浏览…", command=lambda k=key: self.browse(k)).grid(row=row, column=2, padx=(8, 0))
        options = ttk.LabelFrame(outer, text="导出配置", padding=10)
        options.pack(fill="x", pady=10)
        for column in (1, 3):
            options.columnconfigure(column, weight=1)
        fields = [("course", "导出难度", COURSES), ("audio", "声音", AUDIO), ("preset", "画质", tv.PRESETS),
                  ("encoding", "编码器", ENCODING), ("route", "分歧路线", ROUTES), ("end", "结束时机", ENDS),
                  ("workers", "绘制进程", ["auto", "1", "2", "4", "6", "8"])]
        for index, (key, label, values) in enumerate(fields):
            row, column = divmod(index, 2)
            ttk.Label(options, text=label).grid(row=row, column=column * 2, sticky="w", padx=(0, 8), pady=4)
            ttk.Combobox(options, textvariable=self.v[key], values=list(values), state="readonly", width=29).grid(
                row=row, column=column * 2 + 1, sticky="ew", padx=(0, 16), pady=4)
        checks = ttk.Frame(options)
        checks.grid(row=4, column=0, columnspan=4, sticky="w", pady=(6, 0))
        ttk.Checkbutton(checks, text="显示歌曲信息栏", variable=self.v["info"]).pack(side="left", padx=(0, 24))
        ttk.Checkbutton(checks, text="强制重新导出（忽略缓存）", variable=self.v["force"]).pack(side="left")
        ttk.Label(options, text="单难度只画一条轨道；缺少该难度的歌曲跳过。击打音取当前所选难度。完整解码校验默认开启。",
                  wraplength=900).grid(row=5, column=0, columnspan=4, sticky="w", pady=(8, 0))
        listing = ttk.Frame(outer)
        listing.pack(fill="both", expand=True)
        tools = ttk.Frame(listing)
        tools.pack(fill="x", pady=(0, 6))
        self.scan_button = ttk.Button(tools, text="扫描输入文件夹", command=self.scan)
        self.scan_button.pack(side="left")
        ttk.Label(tools, text="  可按 Ctrl / Shift 多选；未选择时导出列表中的全部歌曲").pack(side="left")
        self.table = ttk.Treeview(listing, columns=("song", "courses", "check"), show="headings", height=6,
                                  selectmode="extended")
        for key, label, width in (("song", "歌曲 / 文件", 400), ("courses", "已有难度", 260), ("check", "音频 / 检查", 230)):
            self.table.heading(key, text=label)
            self.table.column(key, width=width)
        scroll = ttk.Scrollbar(listing, orient="vertical", command=self.table.yview)
        self.table.configure(yscrollcommand=scroll.set)
        scroll.pack(side="right", fill="y")
        self.table.pack(fill="both", expand=True)
        actions = ttk.Frame(outer)
        actions.pack(fill="x", pady=10)
        self.start_button = ttk.Button(actions, text="开始导出", command=lambda: self.start(False))
        self.start_button.pack(side="left")
        self.plan_button = ttk.Button(actions, text="仅试算", command=lambda: self.start(True))
        self.plan_button.pack(side="left", padx=8)
        self.stop_button = ttk.Button(actions, text="停止", command=self.stop, state="disabled")
        self.stop_button.pack(side="left")
        ttk.Button(actions, text="保存配置", command=self.save).pack(side="left", padx=8)
        ttk.Button(actions, text="打开输出文件夹", command=self.open_output).pack(side="right")
        self.status = tk.StringVar(value="就绪。选择难度后点击「开始导出」。")
        ttk.Label(outer, textvariable=self.status).pack(anchor="w")
        self.progress = ttk.Progressbar(outer, mode="indeterminate")
        self.progress.pack(fill="x", pady=5)
        self.log = ScrolledText(outer, height=8, state="disabled", font=("Consolas", 10))
        self.log.pack(fill="both", expand=True)
        root.protocol("WM_DELETE_WINDOW", self.close)
        root.after(100, self.poll)
        root.after(200, self.scan)

    def browse(self, key):
        chosen = filedialog.askdirectory(initialdir=self.v[key].get(), parent=self.root)
        if chosen:
            self.v[key].set(chosen)

    def save(self, notify=True):
        try:
            CONFIG.parent.mkdir(parents=True, exist_ok=True)
            CONFIG.write_text(json.dumps({k: v.get() for k, v in self.v.items()}, ensure_ascii=False, indent=2), encoding="utf-8")
        except OSError as error:
            messagebox.showerror("保存失败", str(error))
            return False
        if notify:
            self.status.set("配置已保存，下次打开自动恢复。")
        return True

    def set_busy(self, value):
        self.busy = value
        for widget in (self.start_button, self.plan_button, self.scan_button):
            widget.configure(state="disabled" if value else "normal")
        self.stop_button.configure(state="normal" if value and self.process else "disabled")
        self.progress.start(15) if value else self.progress.stop()

    def scan(self):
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

    def start(self, dry_run):
        if self.busy:
            return
        source = Path(self.v["input"].get()).expanduser().absolute()
        output = Path(self.v["output"].get()).expanduser().absolute()
        if not source.is_dir():
            messagebox.showerror("输入目录不存在", str(source))
            return
        if source.resolve() == output.resolve() or source.resolve() in output.resolve().parents or output.resolve() in source.resolve().parents:
            messagebox.showerror("目录冲突", "输入与输出请使用互不包含的独立文件夹。")
            return
        selected = self.table.selection()
        if selected and source != getattr(self, "scanned_source", None):
            messagebox.showinfo("请重新扫描", "输入目录已更改，请先扫描再选择歌曲。")
            return
        paths = [str(self.charts[int(i)].chart) for i in selected] if selected else [str(source)]
        args = [sys.executable, "-u", str(Path(__file__).with_name("taiko_video.py")), "export", *paths,
                "--out", str(output), "--audio", AUDIO[self.v["audio"].get()], "--preset", self.v["preset"].get(),
                "--encoding", ENCODING[self.v["encoding"].get()], "--route", ROUTES[self.v["route"].get()],
                "--end", ENDS[self.v["end"].get()], "--workers", self.v["workers"].get(),
                "--info", "on" if self.v["info"].get() else "off"]
        # pythonw has no stdout; the child must use the console interpreter with captured pipes.
        if Path(args[0]).stem.lower() == "pythonw":
            args[0] = str(Path(args[0]).with_name("python.exe"))
        course = COURSES[self.v["course"].get()]
        if course:
            args += ["--courses", course]
        if self.v["force"].get():
            args.append("--force")
        if dry_run:
            args.append("--dry-run")
        if not self.save(False):
            return
        self.stopping = False
        self.set_busy(True)
        self.status.set("正在试算…" if dry_run else "正在导出…（下方显示当前歌曲及帧进度）")
        selection = f"{len(selected)} 首已选歌曲" if selected else "输入文件夹内全部歌曲"
        self.append(f"\n{'试算' if dry_run else '导出'}：{selection} · {self.v['course'].get()} · {self.v['preset'].get()}\n")
        self.append(f"输出：{output}\n")
        try:
            self.process = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                env={**os.environ, "PYTHONUTF8": "1"}, creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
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
        self.status.set("正在停止本次导出及其子进程；重新开始可继续未完成的歌曲…")
        process = self.process
        def work():
            if process.poll() is None:
                if os.name == "nt":
                    subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], stdout=subprocess.DEVNULL,
                                   stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
                else:
                    process.terminate()
        threading.Thread(target=work, daemon=True).start()

    def append(self, text):
        self.log.configure(state="normal")
        self.log.insert("end", text.replace("\r", "\n"))
        lines = int(self.log.index("end-1c").split(".")[0])
        if lines > 1500:
            self.log.delete("1.0", f"{lines - 1200}.0")
        self.log.see("end")
        self.log.configure(state="disabled")

    def poll(self):
        for _ in range(150):
            try:
                kind, value = self.events.get_nowait()
            except queue.Empty:
                break
            if kind == "log":
                self.append(value)
            elif kind == "scan":
                self.scanned_source, self.charts = value
                self.table.delete(*self.table.get_children())
                for index, song in enumerate(self.charts):
                    self.table.insert("", "end", iid=str(index), values=(song.name,
                        " / ".join(tv.COURSE_ZH.get(c, c) for c, _ in song.courses), "; ".join(song.problems) or "就绪"))
                self.set_busy(False)
                self.status.set(f"找到 {len(self.charts)} 份谱面；未选择时导出全部，也可多选后开始。")
            elif kind == "error":
                self.set_busy(False)
                self.status.set("扫描失败")
                messagebox.showerror("扫描失败", value)
            elif kind == "done":
                self.process = None
                self.set_busy(False)
                self.status.set("已停止。再次开始可续跑，已完成视频会按缓存跳过。" if self.stopping else
                                "完成。详细结果见下方日志与输出目录 batch.json。" if value == 0 else
                                f"本批存在失败或跳过项（退出码 {value}），请查看下方日志与 batch.json。")
        self.root.after(100, self.poll)

    def open_output(self):
        folder = Path(self.v["output"].get()).expanduser().absolute()
        folder.mkdir(parents=True, exist_ok=True)
        if os.name == "nt":
            os.startfile(folder)

    def close(self):
        if self.busy:
            messagebox.showinfo("任务进行中", "请先点击「停止」，等待任务结束后再关闭窗口。" if self.process else "正在扫描，请稍候再关闭。")
            return
        self.save(False)
        self.root.destroy()


def main():
    if os.name == "nt":
        import ctypes
        ctypes.windll.shcore.SetProcessDpiAwareness(1)
    root = tk.Tk()
    ttk.Style(root).theme_use("vista" if os.name == "nt" else "clam")
    ExportWindow(root)
    root.mainloop()


if __name__ == "__main__":
    main()
