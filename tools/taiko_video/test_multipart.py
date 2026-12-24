"""Tests of the per-course batch (multipart.py) and of the window's settings (taiko_video_gui.py):
what a course's video is keyed by, what a post says, and whole batches made by the app (skipped
when the app's Release build or ffmpeg is not there).

    python -m unittest discover -s tools/taiko_video -v
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import multipart as mp  # noqa: E402
import taiko_video as tv  # noqa: E402
import taiko_video_gui as gui  # noqa: E402
from test_taiko_video import FIXTURE, FORBIDDEN, write_wav  # noqa: E402

NOTES = {"Easy": "1000100010001000,\n1000100010002000,", "Normal": "1010101010101010,\n1010101020202020,",
         "Hard": "1011101110111011,\n2022202220222022,", "Oni": "1111222211112222,\n1212121212121212,",
         "Edit": "1212121221212121,\n1122112211221122,"}
LEVELS = {"Easy": 3, "Normal": 5, "Hard": 7, "Oni": 8, "Edit": 10}


def chart(title: str, wave_name: str, courses: list[str], more: str = "", blocks: dict | None = None) -> str:
    """A chart with these courses, each with its own notes and stars (a course's block may be given whole)."""
    lines = [f"TITLE:{title}", "BPM:240", f"WAVE:{wave_name}", "OFFSET:-0.5", more, ""]
    for course in courses:
        block = (blocks or {}).get(course) or f"#START\n{NOTES[course]}\n#END"
        lines += [f"COURSE:{course}", f"LEVEL:{LEVELS[course]}", block, ""]
    return "\n".join(lines)


def song(root: Path, folder: str, text: str, name: str = "song", audio: bool = True) -> Path:
    where = root / folder
    where.mkdir(parents=True, exist_ok=True)
    path = where / f"{name}.tja"
    path.write_text(text.replace("WAVE:song.wav", f"WAVE:{name}.wav"), encoding="utf-8")
    if audio:
        write_wav(where / f"{name}.wav", 3)
    return path


class WhatACourseIsKeyedBy(unittest.TestCase):
    TEXT = chart("Song", "song.wav", ["Easy", "Oni", "Edit"])

    def test_a_courses_lines_are_its_own_and_the_rest_are_shared(self) -> None:
        shared, own = mp.course_sources(self.TEXT)
        self.assertEqual(set(own), {"Easy", "Oni", "Edit"})
        # Only the Oni chart changes: the other courses' lines and the shared lines are as they were.
        other, changed = mp.course_sources(self.TEXT.replace("1111222211112222,", "1111222211112221,"))
        self.assertEqual(other, shared)
        self.assertNotEqual(changed["Oni"], own["Oni"])
        self.assertEqual((changed["Easy"], changed["Edit"]), (own["Easy"], own["Edit"]))
        # A course's own header is its own.
        _, starred = mp.course_sources(self.TEXT.replace("LEVEL:8", "LEVEL:9"))
        self.assertNotEqual(starred["Oni"], own["Oni"])
        self.assertEqual(starred["Easy"], own["Easy"])
        # What every course is timed by is every course's: OFFSET, BPM, and a line this does not know.
        for old, new in (("OFFSET:-0.5", "OFFSET:-0.6"), ("BPM:240", "BPM:200"), ("TITLE:Song", "TITLE:Song\nSOMETHING:new")):
            moved, same = mp.course_sources(self.TEXT.replace(old, new))
            self.assertNotEqual(moved, shared, old)
            self.assertEqual(same, own, old)
        # Comments, blank lines and spaces at the ends of lines are nothing.
        self.assertEqual(mp.course_sources(self.TEXT.replace("#START", "#START   // here\n\n")), (shared, own))

    def test_a_course_written_before_its_headers_and_a_two_player_chart(self) -> None:
        text = "TITLE:x\nBPM:120\nWAVE:x.ogg\nLEVEL:7\nCOURSE:Hard\nSTYLE:Double\n#START P1\n1,\n#END\n#START P2\n2,\n#END\nCOURSE:Oni\nLEVEL:9\n#START\n1,\n#END\n"
        shared, own = mp.course_sources(text)
        _, changed = mp.course_sources(text.replace("#START P2\n2,", "#START P2\n1,"))
        self.assertNotEqual(changed["Hard"], own["Hard"])
        self.assertEqual(changed["Oni"], own["Oni"])
        _, starred = mp.course_sources(text.replace("LEVEL:7", "LEVEL:6"))
        self.assertNotEqual(starred["Hard"], own["Hard"])
        self.assertEqual(starred["Oni"], own["Oni"])

    def test_the_key_changes_with_everything_the_video_is_made_of_and_nothing_else(self) -> None:
        base = dict(audio_hash="a", shared="s", source="o", chart_hash="v2:h", level=8, renderer={"app": "1"}, output={"fps": 60})
        key = mp.course_key(**base)
        self.assertEqual(key, mp.course_key(**base))
        for name, other in [("audio_hash", "b"), ("shared", "t"), ("source", "p"), ("chart_hash", "v2:i"), ("level", 9),
                            ("renderer", {"app": "2"}), ("output", {"fps": 30})]:
            self.assertNotEqual(key, mp.course_key(**{**base, name: other}), name)
        # The cover's layout and the tool's own version are not what a video is made of.
        with mock.patch.object(mp, "COVER_TEMPLATE", mp.COVER_TEMPLATE + 1), mock.patch.object(tv, "TOOL_VERSION", "9.9.9"):
            self.assertEqual(key, mp.course_key(**base))
        with mock.patch.object(mp, "RECIPE", mp.RECIPE + 1):
            self.assertNotEqual(key, mp.course_key(**base))

    def test_a_videos_settings_are_in_its_key_and_the_workers_are_not(self) -> None:
        settings = tv.Settings(app="app", ffprobe="ffprobe", ffmpeg="ffmpeg", out=Path("out"), per_course=True, info="off")
        base = mp.course_output(settings, "Oni")
        self.assertEqual((base["course"], base["audio"], base["info"], base["layout"]), ("oni", "hits:top", "off", "single"))
        for name, value in [("audio", "song"), ("audio", "mute"), ("width", 1280), ("fps", 30), ("encoding", "medium"), ("route", "master"),
                            ("end", "chart"), ("language", "ja"), ("info", "on")]:
            other = tv.Settings(**{**settings.__dict__, name: value})
            self.assertNotEqual(mp.course_output(other, "Oni"), base, name)
        self.assertEqual(mp.course_output(tv.Settings(**{**settings.__dict__, "workers": "2", "force": True, "collection": "x"}), "Oni"), base)
        self.assertNotEqual(mp.course_output(settings, "Edit"), base)

    def test_the_cover_has_a_key_of_its_own(self) -> None:
        settings = tv.Settings(app="app", ffprobe="ffprobe", ffmpeg="ffmpeg", out=Path("out"))
        base = dict(title="Song", courses=[["Easy", "v2:a", 3], ["Oni", "v2:b", 8]], audio_hash="a", renderer={"app": "1"},
                    settings=settings, font="C:/Windows/Fonts/msyhbd.ttc")
        key = mp.cover_key(**base)
        for name, other in [("title", "Other"), ("courses", [["Oni", "v2:b", 8]]), ("courses", [["Easy", "v2:a", 4], ["Oni", "v2:b", 8]]),
                            ("renderer", {"app": "2"}), ("font", "other.ttf")]:
            self.assertNotEqual(key, mp.cover_key(**{**base, name: other}), name)
        with mock.patch.object(mp, "COVER_TEMPLATE", mp.COVER_TEMPLATE + 1):
            self.assertNotEqual(key, mp.cover_key(**base))
        with tempfile.TemporaryDirectory() as directory:
            font = Path(directory) / "same-name.ttf"
            font.write_bytes(b"old font")
            first = mp.cover_key(**{**base, "font": str(font)})
            font.write_bytes(b"new font")
            self.assertNotEqual(first, mp.cover_key(**{**base, "font": str(font)}))
        # Whether a course has its hit sounds is the videos' matter, not the cover's.
        self.assertEqual(key, mp.cover_key(**{**base, "settings": tv.Settings(**{**settings.__dict__, "audio": "mute", "encoding": "medium"})}))

    def test_each_video_has_its_own_courses_hit_sounds_or_none(self) -> None:
        settings = tv.Settings(app="app", ffprobe="ffprobe", ffmpeg="ffmpeg", out=Path("out"), per_course=True, info="off")
        args = mp.course_app_args(settings, Path("song.tja"), "Hard")
        scene = args[args.index("--scene-args") + 1]
        self.assertEqual(scene, "slots=existing;route=auto;end=song;info=off;courses=hard;hits=hard")
        self.assertIn("--hit-sounds", args)
        self.assertEqual(args[args.index("--scene") + 1], "all-courses")
        for audio in ("song", "mute"):
            args = mp.course_app_args(tv.Settings(**{**settings.__dict__, "audio": audio}), Path("song.tja"), "Hard")
            self.assertNotIn("--hit-sounds", args)
            self.assertNotIn("hits=", args[args.index("--scene-args") + 1])
            self.assertEqual("--song-volume" in args, audio == "mute")


class WhatAPostSays(unittest.TestCase):
    def test_the_title_the_tags_and_the_parts(self) -> None:
        self.assertEqual(tv.upload_title("テラテラ"), "【太鼓之达人】テラテラ 全难易度谱面确认")
        self.assertEqual(tv.upload_tags("テラテラ"), ["太鼓之达人", "演示", "谱面确认", "テラテラ"])
        self.assertEqual([mp.part_name(i, "テラテラ", c) for i, c in enumerate(tv.PART_ORDER, 1)],
                         ["P01-テラテラ-简单.mp4", "P02-テラテラ-普通.mp4", "P03-テラテラ-困难.mp4", "P04-テラテラ-鬼.mp4", "P05-テラテラ-里鬼.mp4"])
        self.assertEqual(mp.part_name(2, 'a/b:c?', "Oni"), "P02-a_b_c-鬼.mp4")

    def test_the_description_is_the_songs_facts_alone(self) -> None:
        text = tv.description_text("テラテラ", "テラテラ", "", "192", 0, [("Edit", 10), ("Oni", 8), ("Hard", 7), ("Normal", 5), ("Easy", 3)])
        self.assertEqual(text, "テラテラ\n\n原曲：テラテラ\n\nBPM：192\n\n难度：\n\n简单 ★3\n普通 ★5\n困难 ★7\n鬼 ★8\n里鬼 ★10")
        full = tv.description_text("消失", "初音ミクの消失", "cosMo＠暴走P", "100.0", 138.6, [("Oni", 9), ("Easy", 5)])
        self.assertEqual(full, "消失\n\n原曲：初音ミクの消失\ncosMo＠暴走P\n\nBPM：100\n时长：2:19\n\n难度：\n\n简单 ★5\n鬼 ★9")
        for word in FORBIDDEN:
            self.assertNotIn(word, full)
        self.assertEqual(tv.description_text("x", "", "", "", 0, [("Oni", 1)]), "x\n\n难度：\n\n鬼 ★1")
        self.assertEqual((tv.format_bpm("186"), tv.format_bpm("132.50"), tv.format_bpm(""), tv.format_bpm("fast")), ("186", "132.5", "", "fast"))

    def test_a_long_title_is_made_to_fit_the_cover(self) -> None:
        for title in ("バグ", "初音未来的消失-剧场版-", "Hatsune Miku no Shoushitsu -Gekijouban- and then some more words",
                      "ニジイロストーリーズ　〜スペシャルメドレー〜　フルバージョン"):
            lines, size = mp.title_lines(title)
            self.assertIn(len(lines), (1, 2))
            self.assertEqual("".join(lines).replace(" ", "").replace("　", ""), title.replace(" ", "").replace("　", ""))
            self.assertTrue(all(mp.text_units(line) * size <= 1721 for line in lines), (title, lines, size))
        self.assertEqual(mp.title_lines("バグ"), (["バグ"], 170))
        self.assertEqual(mp.escape_filter_path("C:\\Windows\\Fonts\\a.ttc"), "C\\:/Windows/Fonts/a.ttc")


class TheCommandLine(unittest.TestCase):
    def settings(self, *args: str) -> tv.Settings:
        parser_args = ["export", "songs", "--app", sys.executable, "--ffmpeg", sys.executable, "--ffprobe", sys.executable, *args]
        captured = {}
        with mock.patch.object(tv, "cmd_export", lambda a: captured.setdefault("settings", tv.make_settings(a)) and 0):
            tv.main(parser_args)
        return captured["settings"]

    def test_audio_defaults_follow_mode_and_explicit_choices_win(self) -> None:
        self.assertEqual(self.settings().audio, "song")
        self.assertEqual(self.settings("--per-course").audio, "hits:top")
        self.assertEqual(tv.DEFAULT_AUDIO, gui.DEFAULTS["audio"])
        self.assertEqual(self.settings("--audio", "song").audio, "song")
        self.assertEqual(self.settings("--courses", "oni,hard").audio, "song")
        for mode in ([], ["--per-course"], ["--courses", "oni"]):
            for explicit in ("hits:top", "song", "mute"):
                self.assertEqual(self.settings(*mode, "--audio", explicit).audio, explicit)
        with self.assertRaises(SystemExit):
            self.settings("--per-course", "--encoding", "none")

    def test_the_information_column_is_off_beside_a_course_alone(self) -> None:
        self.assertEqual((self.settings().info, self.settings().per_course), ("on", False))
        self.assertEqual(self.settings("--per-course").info, "off")
        self.assertEqual(self.settings("--per-course", "--info", "on").info, "on")
        self.assertEqual(self.settings("--info", "off").info, "off")

    def test_per_course_is_not_five_lanes_nor_another_courses_hit_sounds(self) -> None:
        for wrong in (["--per-course", "--five"], ["--per-course", "--audio", "hits:oni"]):
            with self.assertRaises(SystemExit) as stopped:
                self.settings(*wrong)
            self.assertIn("--per-course", str(stopped.exception.code))
        self.assertEqual(self.settings("--per-course", "--courses", "ura,oni").courses, "edit,oni")
        self.assertEqual(self.settings("--courses", "oni", "--audio", "hits:oni").audio, "hits:oni")


class TheWindowsSettings(unittest.TestCase):
    def test_new_settings_make_a_video_a_course(self) -> None:
        values = gui.load_settings(None)
        self.assertEqual((values["mode"], values["courses"], values["audio"], values["info_per_course"], values["info"]),
                         ("per-course", [], "auto", False, True))
        args = gui.build_command({**values, "output": "out"}, ["in"], python="python")
        self.assertEqual(args[:5], ["python", "-u", str(Path(gui.__file__).with_name("taiko_video.py")), "export", "in"])
        for pair in (["--out", "out"], ["--audio", "auto"], ["--preset", "1080p60"], ["--encoding", "hardware"], ["--info", "off"],
                     ["--collection", "太鼓×PJSK联动曲"]):
            self.assertEqual(args[args.index(pair[0]) + 1], pair[1])
        self.assertIn("--per-course", args)
        self.assertIn("--events", args)
        self.assertNotIn("--courses", args)
        self.assertNotIn("--dry-run", args)

    def test_settings_saved_by_the_first_window_are_what_they_were(self) -> None:
        old = {"input": "D:/in", "output": "D:/out", "course": "鬼 / Oni", "audio": "BGM + 最高所选难度击打音", "preset": "1440p60",
               "encoding": "CPU x264 medium", "route": "达人分歧", "end": "谱面结束后 2 秒", "workers": "4", "info": False, "force": True}
        values = gui.load_settings(old)
        self.assertEqual({k: values[k] for k in ("input", "output", "mode", "courses", "audio", "preset", "encoding", "route", "end", "workers",
                                                  "info", "force")},
                         {"input": "D:/in", "output": "D:/out", "mode": "combo", "courses": ["oni"], "audio": "hits:top", "preset": "1440p60",
                          "encoding": "medium", "route": "master", "end": "chart", "workers": "4", "info": False, "force": True})
        args = gui.build_command(values, ["D:/in"], python="python")
        self.assertNotIn("--per-course", args)
        self.assertEqual(args[args.index("--courses") + 1], "oni")
        self.assertEqual(args[args.index("--info") + 1], "off")
        self.assertIn("--force", args)
        # Every course in one video, as "全部已有难度" was.
        every = gui.load_settings({**old, "course": "全部已有难度", "audio": "仅 BGM"})
        self.assertEqual((every["mode"], every["courses"], every["audio"]), ("same", [], "song"))
        self.assertNotIn("--courses", gui.build_command(every, ["D:/in"], python="python"))
        # What it cannot read is the default, never an error.
        odd = gui.load_settings({"audio": "loud", "preset": "8k", "workers": 99, "info": "yes", "mode": "sideways", "courses": "oni"})
        self.assertEqual({k: odd[k] for k in ("audio", "preset", "workers", "info", "mode", "courses")},
                         {k: gui.DEFAULTS[k] for k in ("audio", "preset", "workers", "info", "mode", "courses")})
        # What this window saves is read back as it was.
        self.assertEqual(gui.load_settings(json.loads(json.dumps(values))), values)

    def test_the_three_modes_on_the_command_line(self) -> None:
        base = {**gui.load_settings(None), "courses": ["edit", "oni"], "info": True, "info_per_course": False}
        per = gui.build_command({**base, "mode": "per-course"}, ["in"], dry_run=True, python="C:/py/pythonw.exe")
        self.assertEqual(Path(per[0]).name, "python.exe")
        self.assertTrue({"--per-course", "--dry-run", "--events"} <= set(per))
        self.assertEqual((per[per.index("--courses") + 1], per[per.index("--info") + 1]), ("oni,edit", "off"))
        same = gui.build_command({**base, "mode": "same"}, ["in"], python="python")
        self.assertFalse({"--per-course", "--courses", "--events", "--collection"} & set(same))
        self.assertEqual(same[same.index("--info") + 1], "on")
        combo = gui.build_command({**base, "mode": "combo"}, ["in"], python="python")
        self.assertNotIn("--per-course", combo)
        self.assertEqual(combo[combo.index("--courses") + 1], "oni,edit")
        self.assertEqual(gui.problem_with({**base, "mode": "combo", "courses": []}), "「指定难度组合」需要至少勾选一个难度。")
        self.assertEqual(gui.problem_with({**base, "mode": "per-course", "courses": []}), "")
        # The command the window writes is one the tool reads.
        with mock.patch.object(tv, "cmd_export", lambda a: 0), mock.patch.object(tv, "default_app", lambda: sys.executable):
            for args in (per, same, combo):
                self.assertEqual(tv.main(args[3:]), 0)

    def test_the_task_board_says_each_courses_state_and_the_package(self) -> None:
        board = gui.TaskBoard()
        say = board.apply
        say({"event": "batch", "songs": 1, "dryRun": False, "list": [{"id": "s", "chart": "s.tja", "title": "テラテラ",
                                                                       "courses": ["Easy", "Normal", "Hard", "Oni", "Edit"]}]})
        courses = [{"course": c, "level": n, "status": "planned", "outcome": "planned", "target": True}
                   for c, n in (("Easy", 3), ("Normal", 5), ("Hard", 7), ("Oni", 8), ("Edit", 10))]
        self.assertEqual(say({"event": "song", "id": "s", "title": "テラテラ", "status": "rendering", "done": 0, "total": 5, "courses": courses}), "s")
        for name in ("Easy", "Normal", "Hard"):
            say({"event": "course", "id": "s", "course": name, "status": "rendering", "outcome": "planned"})
            say({"event": "course", "id": "s", "course": name, "status": "ready", "outcome": "made"})
        say({"event": "course", "id": "s", "course": "Oni", "status": "rendering", "outcome": "planned"})
        self.assertEqual(board.lines("s"), ["テラテラ", "简单   完成", "普通   完成", "困难   完成", "鬼   正在导出", "里鬼   等待中",
                                            "3/5 难度完成", "投稿包：进行中"])
        say({"event": "progress", "id": "s", "course": "Oni", "frame": 370, "frames": 1000})
        self.assertEqual(board.lines("s")[4], "鬼   正在导出 37%")
        say({"event": "course", "id": "s", "course": "Oni", "status": "ready", "outcome": "made"})
        say({"event": "course", "id": "s", "course": "Edit", "status": "ready", "outcome": "up to date"})
        say({"event": "song", "id": "s", "title": "テラテラ", "status": "ready", "done": 5, "total": 5})
        self.assertEqual(board.lines("s")[-3:], ["里鬼   完成（已是最新）", "5/5 难度完成", "投稿包：READY"])
        self.assertEqual(board.course_name(board.songs["s"]["courses"]["Oni"]), "鬼 ★8")
        # A course that failed, one not asked for, and a song without all of its courses.
        say({"event": "course", "id": "s", "course": "Oni", "status": "failed", "outcome": "failed", "reason": "validation: frame count"})
        say({"event": "course", "id": "s", "course": "Easy", "status": "skipped", "outcome": "not selected", "target": False})
        say({"event": "song", "id": "s", "title": "テラテラ", "status": "partial", "done": 3, "total": 5, "reason": "without 简单、鬼"})
        self.assertEqual((board.lines("s")[1], board.lines("s")[4], board.lines("s")[-1]),
                         ("简单   未选择", "鬼   失败", "投稿包：未完成（without 简单、鬼）"))
        self.assertIsNone(say({"event": "course", "id": "nobody", "course": "Oni", "status": "ready"}))
        self.assertIsNone(say({"event": "done", "counts": {"partial": 1}}))
        self.assertEqual(board.finished["counts"], {"partial": 1})

    def test_the_window_opens_with_its_settings_and_reads_the_batchs_lines(self) -> None:
        try:
            import tkinter as tk
            root = tk.Tk()
        except Exception as e:   # no display, or no Tk
            self.skipTest(f"no window here: {e}")
        folder = Path(tempfile.mkdtemp(prefix="taiko-video-gui-"))
        try:
            root.withdraw()
            path = song(folder / "in", "a", chart("Song", "song.wav", ["Easy", "Oni"]))
            config = folder / "config.json"
            config.write_text(json.dumps({"input": str(folder / "in"), "output": str(folder / "out"), "course": "鬼 / Oni"}), encoding="utf-8")
            window = gui.ExportWindow(root, config=config, autoscan=False)
            self.assertEqual(gui.MODES[window.v["mode"].get()], "combo")
            self.assertEqual(window.values()["courses"], ["oni"])
            window.v["mode"].set(next(t for t, c in gui.MODES.items() if c == "per-course"))
            window.mode_changed()
            window.course["oni"].set(False)
            self.assertEqual((window.values()["mode"], window.values()["courses"]), ("per-course", []))
            window.show_scan(folder / "in", [tv.scan_chart(path)])
            self.assertEqual(window.table.item("song0")["text"], "Song")
            self.assertEqual([window.table.item(i)["text"].strip() for i in window.table.get_children("song0")], ["简单 ★3", "鬼 ★8"])
            window.table.selection_set("song0/Oni")
            self.assertEqual(window.selected_songs(), [0])
            # The batch's lines, cut anywhere: '@@' lines move the rows, the others are the log's.
            lines = [
                "1 chart(s); app\n",
                "@@" + json.dumps({"event": "batch", "songs": 1, "dryRun": False, "list": [{"id": "a-song", "chart": str(path), "title": "Song",
                                                                                             "courses": ["Easy", "Oni"]}]}) + "\n",
                "@@" + json.dumps({"event": "song", "id": "a-song", "chart": str(path), "title": "Song", "status": "rendering", "done": 0, "total": 2,
                                   "courses": [{"course": "Easy", "level": 3, "status": "ready", "outcome": "up to date", "target": True},
                                               {"course": "Oni", "level": 8, "status": "planned", "outcome": "planned", "target": True}]}) + "\n",
                "@@" + json.dumps({"event": "course", "id": "a-song", "course": "Oni", "level": 8, "status": "rendering", "outcome": "planned"}) + "\n",
                "@@" + json.dumps({"event": "progress", "id": "a-song", "course": "Oni", "frame": 50, "frames": 200}) + "\n    鬼: attempt 1\n",
            ]
            text = "".join(lines)
            for start in range(0, len(text), 37):
                window.take_output(text[start:start + 37])
            self.assertEqual(window.table.item("song0")["values"], ["1/2 难度完成", "投稿包：进行中", "静态 · 无 MV"])
            self.assertEqual(window.table.item("song0/Easy")["values"][0], "完成（已是最新）")
            self.assertEqual(window.table.item("song0/Oni")["values"][0], "正在导出 25%")
            shown = window.log.get("1.0", "end")
            self.assertIn("鬼: attempt 1", shown)
            self.assertNotIn("@@", shown)
            window.take_output("@@" + json.dumps({"event": "course", "id": "a-song", "course": "Oni", "level": 8, "status": "ready", "outcome": "made"}) + "\n"
                               + "@@" + json.dumps({"event": "song", "id": "a-song", "title": "Song", "status": "ready", "done": 2, "total": 2}) + "\n")
            self.assertEqual(window.table.item("song0")["values"], ["2/2 难度完成", "投稿包：READY", "静态 · 无 MV"])
            self.assertEqual(window.table.item("song0/Oni")["values"][0], "完成")
            self.assertTrue(window.save(False))
            self.assertEqual(gui.load_settings(json.loads(config.read_text(encoding="utf-8")))["mode"], "per-course")
        finally:
            root.destroy()
            shutil.rmtree(folder, ignore_errors=True)


class WhoseFolderIsWhose(unittest.TestCase):
    def setUp(self) -> None:
        self.dir = Path(tempfile.mkdtemp(prefix="taiko-video-names-"))
        self.out = self.dir / "out"

    def tearDown(self) -> None:
        shutil.rmtree(self.dir, ignore_errors=True)

    def job(self, folder: str, title: str = "Song", name: str = "song") -> mp.SongBatchJob:
        path = song(self.dir / "in", folder, chart(title, "song.wav", ["Oni"]), name=name, audio=False)
        found = tv.scan_chart(path)
        song_id = mp.claim_ids([found], self.out)[0]
        return mp.SongBatchJob(song=found, song_id=song_id, state=self.out / mp.STATE_DIR / song_id, title=title)

    def test_songs_named_alike_keep_apart(self) -> None:
        a = tv.scan_chart(song(self.dir / "in", "x/pack", chart("Song", "song.wav", ["Oni"]), audio=False))
        b = tv.scan_chart(song(self.dir / "in", "y/pack", chart("Song", "song.wav", ["Oni"]), audio=False))
        ids = mp.claim_ids([a, b], self.out)
        self.assertEqual(ids[0], "pack-song")
        self.assertRegex(ids[1], r"^pack-song-[0-9a-f]{6}$")
        # Whichever is asked for, and in whatever order, once it has its state it keeps its name.
        for song_id, found in zip(ids, (a, b)):
            mp.write_json(self.out / mp.STATE_DIR / song_id / "song.json", {"chart": str(found.chart.resolve())})
        self.assertEqual(mp.claim_ids([b, a], self.out), [ids[1], ids[0]])
        self.assertEqual(mp.claim_ids([b], self.out), [ids[1]])

    def test_two_songs_of_one_title_have_two_folders_and_each_keeps_its_own(self) -> None:
        root = self.out / mp.UPLOAD_DIR
        first, second = self.job("one"), self.job("two")
        taken: set[str] = set()
        a = mp.claim_folder(first, root, taken)
        b = mp.claim_folder(second, root, taken)
        self.assertEqual((a.name, b.name), ("Song", "Song-two"))
        for job, folder in ((first, a), (second, b)):
            folder.mkdir(parents=True)
            mp.write_json(folder / "manifest.json", {"songId": job.song_id})
            mp.write_json(job.state / "song.json", {"uploadFolder": folder.name, "chart": str(job.song.chart.resolve())})
        # Another run, the second song alone or first: it does not take the first song's folder.
        self.assertEqual(mp.claim_folder(second, root, set()).name, "Song-two")
        taken = set()
        self.assertEqual((mp.claim_folder(second, root, taken).name, mp.claim_folder(first, root, taken).name), ("Song-two", "Song"))
        # A song whose title changed takes its folder with it.
        (a / "parts").mkdir()
        (a / "parts" / "P01.mp4").write_bytes(b"video")
        first.title = "Renamed"
        moved = mp.claim_folder(first, root, set())
        self.assertEqual(moved.name, "Renamed")
        self.assertEqual((moved / "parts" / "P01.mp4").read_bytes(), b"video")
        self.assertFalse(a.exists())


@unittest.skipUnless(tv.default_app() and tv.find_tool("ffmpeg", None) and tv.find_tool("ffprobe", None),
                     "needs the app's Release build and ffmpeg")
class APerCourseBatch(unittest.TestCase):
    """Songs with five courses, four, a gap, one; a two-player chart; a course without notes; a song
    without its audio; a chart the app cannot read; a course it cannot read; two songs of one title."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.dir = Path(tempfile.mkdtemp(prefix="taiko-video-parts-"))
        songs = cls.dir / "songs"
        song(songs, "five", chart("Five", "song.wav", ["Edit", "Oni", "Hard", "Normal", "Easy"], more="TITLEJA:ファイブ\nSUBTITLE:--Somebody"))
        song(songs, "four", chart("Four", "song.wav", ["Oni", "Hard", "Normal", "Easy"]))
        song(songs, "gap", chart("Gap", "song.wav", ["Oni", "Hard", "Easy"]))
        song(songs, "single", chart("Single", "song.wav", ["Oni"]))
        song(songs, "double", chart("Double", "song.wav", ["Oni", "Hard"], blocks={"Hard": "STYLE:Double\n#START P1\n1,\n#END\n#START P2\n2,\n#END\nSTYLE:Single"}))
        song(songs, "nonotes", chart("No Notes", "song.wav", ["Oni", "Easy"], blocks={"Easy": "#START\n0,\n0,\n#END"}))
        song(songs, "silent", chart("Silent", "song.wav", ["Oni"]), audio=False)
        song(songs, "broken", chart("Broken", "song.wav", ["Oni"], blocks={"Oni": "#START\n1,\n#BPMCHANGE 0\n1,\n#END"}))
        song(songs, "onebad", chart("One Bad", "song.wav", ["Oni", "Hard"], blocks={"Hard": "#START\n1D11,\n#END"}))
        song(songs, "twin", chart("ファイブ", "song.wav", ["Oni"]))
        cls.songs, cls.out = songs, cls.dir / "out"

    @classmethod
    def tearDownClass(cls) -> None:
        shutil.rmtree(cls.dir, ignore_errors=True)

    def export(self, *more: str, paths: list | None = None, out: Path | None = None) -> tuple[int, dict]:
        out = out or self.out
        with contextlib.redirect_stdout(io.StringIO()) as said:
            code = tv.main(["export", *[str(p) for p in (paths or [self.songs])], "--out", str(out), "--per-course", "--size", "640x360",
                            "--fps", "30", "--encoding", "ultrafast", "--workers", "2", "--retries", "0", *more])
        batch = next(json.loads(line[2:])["summary"] for line in said.getvalue().splitlines() if line.startswith("@@") and json.loads(line[2:]).get("event") == "plan") if "--dry-run" in more else json.loads((out / "batch.json").read_text(encoding="utf-8"))
        batch["said"] = said.getvalue()
        return code, batch

    @staticmethod
    def of(batch: dict, folder: str) -> dict:
        return next(s for s in batch["songs"] if Path(s["chart"]).parent.name == folder)

    def package(self, batch: dict, folder: str) -> tuple[Path, dict, dict]:
        where = Path(self.of(batch, folder)["folder"])
        return (where, json.loads((where / "upload.json").read_text(encoding="utf-8")),
                json.loads((where / "manifest.json").read_text(encoding="utf-8")))

    def videos(self, where: Path) -> dict[str, tuple[str, int]]:
        return {p.name: (tv.sha256_file(p), p.stat().st_mtime_ns) for p in sorted((where / "parts").glob("*.mp4"))}

    def check_package(self, batch: dict, folder: str, courses: list[str], title: str) -> tuple[Path, dict, dict]:
        """A whole package: a video a course in order, one cover, the words, and files that are what upload.json says."""
        where, upload, manifest = self.package(batch, folder)
        zh = [tv.COURSE_ZH[c] for c in courses]
        self.assertEqual((upload["status"], manifest["status"], upload["coverage"]["complete"]), ("ready", "ready", True), folder)
        self.assertEqual(upload["title"], f"【太鼓之达人】{title} 全难易度谱面确认")
        self.assertEqual((where / "title.txt").read_text(encoding="utf-8"), upload["title"] + "\n")
        self.assertEqual(upload["tags"], ["太鼓之达人", "演示", "谱面确认", title])
        self.assertEqual(upload["collectionTitle"], "太鼓×PJSK联动曲")
        self.assertEqual((upload["descriptionFile"], upload["cover"], upload["schemaVersion"]), ("description.txt", "cover.png", 1))
        self.assertEqual([p["index"] for p in upload["parts"]], list(range(1, len(courses) + 1)))
        self.assertEqual([p["course"] for p in upload["parts"]], courses)
        self.assertEqual([p["title"] for p in upload["parts"]], [f"{title}-{d}" for d in zh])
        self.assertEqual([p["file"] for p in upload["parts"]], [f"parts/P{i:02d}-{tv.slug(title)}-{d}.mp4" for i, d in enumerate(zh, 1)])
        self.assertEqual([p["level"] for p in upload["parts"]], [LEVELS[c] for c in courses])
        # The folder has those videos and no other, one cover, and nothing but what a post is made of.
        self.assertEqual(sorted(p.name for p in (where / "parts").iterdir()), sorted(Path(p["file"]).name for p in upload["parts"]))
        self.assertEqual(sorted(p.name for p in where.iterdir()), ["cover.png", "description.txt", "manifest.json", "parts", "title.txt", "upload.json"])
        self.assertEqual((where / "cover.png").read_bytes()[:8], b"\x89PNG\r\n\x1a\n")
        description = (where / "description.txt").read_text(encoding="utf-8")
        self.assertTrue(description.startswith(f"{title}\n\n"))
        self.assertTrue(description.endswith("难度：\n\n" + "\n".join(f"{d} ★{LEVELS[c]}" for c, d in zip(courses, zh)) + "\n"), description)
        self.assertIn("BPM：240", description)
        for word in FORBIDDEN:
            self.assertNotIn(word, description)
        # How it was made is in the manifest, and each video is what the manifest says it is.
        self.assertEqual([c["course"] for c in manifest["courses"]], courses)
        for row, part in zip(manifest["courses"], upload["parts"]):
            video = where / part["file"]
            self.assertEqual((row["file"], row["stale"], row["status"]), (part["file"], False, "ready"))
            self.assertEqual((row["bytes"], row["sha256"]), (video.stat().st_size, tv.sha256_file(video)))
            self.assertTrue(row["validation"]["ok"])
            self.assertEqual((row["video"]["codec"], row["video"]["width"], row["video"]["height"], row["video"]["fps"]), ("h264", 640, 360, 30))
            self.assertEqual((row["audioStream"]["codec"], row["audioStream"]["sample_rate"]), ("aac", 48000))
            self.assertEqual((row["hitSoundsOf"], row["results"]["difficulty"], row["results"]["bad"]), (row["course"], row["course"], 0))
            self.assertTrue(row["chartHash"].startswith("v2:") and len(row["cacheKey"]) == 64 and row["realtime"] > 0)
        self.assertEqual(len({c["cacheKey"] for c in manifest["courses"]}), len(courses))
        self.assertEqual(len(manifest["chart"]["sha256"]), 64)
        self.assertEqual(len(manifest["audio"]["sha256"]), 64)
        self.assertIn("OurTaiko.TjaParser", manifest["versions"]["assemblies"])
        self.assertRegex(manifest["versions"]["tjaParserPackage"], r"^\d+\.\d+\.\d+$")
        self.assertEqual((manifest["cover"]["file"], manifest["cover"]["width"], manifest["cover"]["height"]), ("cover.png", 1920, 1080))
        self.assertEqual((manifest["cover"]["words"], manifest["cover"].get("problem")), (True, None))
        return where, upload, manifest

    def test_a_cover_says_the_songs_name_or_the_post_is_not_ready(self) -> None:
        """An --out that is not a whole path is as good as one that is; a cover without its words is not a cover."""
        here = os.getcwd()
        os.chdir(self.dir)
        try:
            out = Path("out-beside") / ".." / "out-beside"
            code, batch = self.export(paths=[self.songs / "single"], out=out)
            self.assertEqual((code, batch["counts"], batch["videos"]), (0, {"ready": 1}, {"made": 1}), batch["said"])
            where, _, manifest = self.check_package(batch, "single", ["Oni"], "Single")
            plain = (where / "cover.png").read_bytes()

            # No font for the words: the still is left to be seen, and the post waits for its cover.
            code, batch = self.export("--cover-font", "no-such-font.ttf", paths=[self.songs / "single"], out=out)
            song = self.of(batch, "single")
            self.assertEqual((code, song["status"], song["cover"], batch["videos"]), (1, "partial", "failed", {"up to date": 1}))
            self.assertIn("--cover-font", song["reason"])
            _, upload, manifest = self.package(batch, "single")
            self.assertEqual((upload["status"], upload["coverage"]["complete"], manifest["cover"]["words"]), ("partial", False, False))
            self.assertNotEqual((where / "cover.png").read_bytes(), plain)

            # With a font again the cover is made again, and the video is not.
            code, batch = self.export(paths=[self.songs / "single"], out=out)
            self.assertEqual((code, self.of(batch, "single")["cover"], batch["videos"]), (0, "made", {"up to date": 1}))
            self.check_package(batch, "single", ["Oni"], "Single")
        finally:
            os.chdir(here)

    def test_a_batch_makes_a_package_a_song_and_keeps_what_is_good(self) -> None:
        code, batch = self.export()
        self.assertEqual(code, 1)   # a song without audio, a chart and a course that cannot be read
        self.assertEqual(batch["counts"], {"failed": 1, "partial": 1, "ready": 7, "skipped": 1})
        self.assertEqual(batch["videos"], {"failed": 1, "made": 17})

        # -- Five courses are five videos, four are four; a gap and a single course are what they are.
        five, upload, manifest = self.check_package(batch, "five", ["Easy", "Normal", "Hard", "Oni", "Edit"], "ファイブ")
        self.assertEqual((five / "description.txt").read_text(encoding="utf-8").split("\n\n")[1], "原曲：ファイブ\nSomebody")
        self.check_package(batch, "four", ["Easy", "Normal", "Hard", "Oni"], "Four")
        self.check_package(batch, "gap", ["Easy", "Hard", "Oni"], "Gap")
        self.check_package(batch, "single", ["Oni"], "Single")
        # A two-player chart is not a course of one player's, nor is a course without notes a video.
        self.check_package(batch, "double", ["Oni"], "Double")
        _, _, notes = self.check_package(batch, "nonotes", ["Oni"], "No Notes")
        self.assertTrue(any("no notes" in d for d in notes["diagnostics"]))
        # A song of the same title has a folder of its own.
        twin, _, twin_manifest = self.package(batch, "twin")
        self.assertEqual((five.name, twin.name), ("ファイブ", "ファイブ-twin"))
        self.assertNotEqual(manifest["songId"], twin_manifest["songId"])

        # -- What cannot be made is said, and stops nothing else.
        silent, broken, onebad = self.of(batch, "silent"), self.of(batch, "broken"), self.of(batch, "onebad")
        self.assertEqual((silent["status"], broken["status"], onebad["status"]), ("skipped", "failed", "partial"))
        self.assertIn("missing", silent["reason"])
        self.assertIn("BPMCHANGE", broken["reason"])
        self.assertEqual([(c["course"], c["status"]) for c in onebad["courses"]], [("Hard", "failed"), ("Oni", "ready")])
        where, upload, manifest = self.package(batch, "onebad")
        self.assertEqual((upload["status"], upload["coverage"]["complete"], upload["coverage"]["missing"]), ("partial", False, ["Hard"]))
        self.assertEqual([p["file"] for p in upload["parts"]], ["parts/P02-One Bad-鬼.mp4"])
        self.assertIn("Unsupported TJA note", manifest["courses"][0]["reason"])
        # Nothing of a video is kept twice: the state has no video, and nothing is left half made.
        self.assertEqual(list((self.out / mp.STATE_DIR).rglob("*.mp4")), [])
        self.assertEqual(len(list((self.out / mp.UPLOAD_DIR).rglob("*.mp4"))), 17)
        self.assertEqual(len(list((self.out / mp.UPLOAD_DIR).rglob("*.png"))), 8)   # a cover a song, and no other picture

        # -- Again: nothing has changed, so nothing is made, and the app is not asked to read a chart again.
        before = self.videos(five)
        plan = (self.out / mp.STATE_DIR / manifest["songId"] / "plan.json")
        plans = {p: p.stat().st_mtime_ns for p in (self.out / mp.STATE_DIR).rglob("plan.json")}
        cover = (five / "cover.png").stat().st_mtime_ns
        code, batch = self.export()
        self.assertEqual(batch["videos"], {"failed": 1, "up to date": 17})
        self.assertEqual(self.videos(five), before)
        self.assertEqual({p: p.stat().st_mtime_ns for p in plans}, plans)
        self.assertEqual((five / "cover.png").stat().st_mtime_ns, cover)
        self.assertTrue(plan.exists())

        # Same-length corruption must invalidate each asset independently.
        damaged = next((five / "parts").glob("*.mp4"))
        data = bytearray(damaged.read_bytes()); data[0] ^= 1; damaged.write_bytes(data)
        cover_path = five / "cover.png"
        data = bytearray(cover_path.read_bytes()); data[0] ^= 1; cover_path.write_bytes(data)
        code, repaired = self.export(paths=[self.songs / "five"])
        self.assertEqual((code, repaired["videos"]), (0, {"made": 1, "up to date": 4}))
        self.assertEqual(self.of(repaired, "five")["cover"], "made")
        before = self.videos(five)
        cover = cover_path.stat().st_mtime_ns
        # A validator-only change rechecks existing videos, preserving their bytes and times.
        identity = tv.tool_identity
        def changed_probe(program):
            value = identity(program)
            return {**value, "version": value["version"] + " test-update"} if Path(program).stem.lower() == "ffprobe" else value
        with mock.patch.object(tv, "tool_identity", side_effect=changed_probe):
            code, rechecked = self.export(paths=[self.songs / "five"])
        self.assertEqual((code, rechecked["videos"]), (0, {"up to date": 5}))
        self.assertEqual(self.videos(five), before)

        # -- The words alone change: the videos and the cover stay, upload.json is new.
        code, batch = self.export("--collection", "另一个合集", paths=[self.songs / "five"])
        self.assertEqual((code, batch["videos"]), (0, {"up to date": 5}))
        self.assertEqual(self.package(batch, "five")[1]["collectionTitle"], "另一个合集")
        self.assertEqual((self.videos(five), (five / "cover.png").stat().st_mtime_ns), (before, cover))

        # -- A new cover layout makes the covers again, and no video.
        with mock.patch.object(mp, "COVER_TEMPLATE", mp.COVER_TEMPLATE + 1):
            code, batch = self.export(paths=[self.songs / "five"])
            self.assertEqual((batch["videos"], self.of(batch, "five")["cover"]), ({"up to date": 5}, "made"))
            self.assertEqual(self.videos(five), before)
            self.assertNotEqual((five / "cover.png").stat().st_mtime_ns, cover)
            self.assertEqual(self.package(batch, "five")[2]["cover"]["template"], mp.COVER_TEMPLATE)
            code, batch = self.export(paths=[self.songs / "five"])
            self.assertEqual(self.of(batch, "five")["cover"], "up to date")
        code, batch = self.export(paths=[self.songs / "five"])
        self.assertEqual((batch["videos"], self.of(batch, "five")["cover"]), ({"up to date": 5}, "made"))

        # -- The Oni chart alone changes: the Oni video alone is made again.
        path = self.songs / "five" / "song.tja"
        original = path.read_text(encoding="utf-8")
        self.addCleanup(path.write_text, original, encoding="utf-8")   # the other tests have the song as it was
        path.write_text(original.replace("1111222211112222,", "1111222211112221,"), encoding="utf-8")
        code, batch = self.export(paths=[self.songs / "five"])
        self.assertEqual([(c["course"], c["outcome"]) for c in self.of(batch, "five")["courses"]],
                         [("Easy", "up to date"), ("Normal", "up to date"), ("Hard", "up to date"), ("Oni", "made"), ("Edit", "up to date")])
        after = self.videos(five)
        oni = "P04-ファイブ-鬼.mp4"
        self.assertEqual({k: v for k, v in after.items() if k != oni}, {k: v for k, v in before.items() if k != oni})
        self.assertNotEqual(after[oni][0], before[oni][0])
        self.check_package(batch, "five", ["Easy", "Normal", "Hard", "Oni", "Edit"], "ファイブ")

        # -- A course that fails leaves the video it had, whole, and the others as they are.
        path.write_text(original.replace("1111222211112222,", "11112222111D2222,"), encoding="utf-8")
        code, batch = self.export(paths=[self.songs / "five"])
        failed = self.of(batch, "five")
        self.assertEqual((code, failed["status"]), (1, "partial"))
        self.assertEqual([(c["course"], c["status"]) for c in failed["courses"]],
                         [("Easy", "ready"), ("Normal", "ready"), ("Hard", "ready"), ("Oni", "failed"), ("Edit", "ready")])
        self.assertEqual(self.videos(five), after)
        _, upload, manifest = self.package(batch, "five")
        self.assertEqual((upload["status"], upload["coverage"]["missing"], [p["index"] for p in upload["parts"]]), ("partial", ["Oni"], [1, 2, 3, 5]))
        row = manifest["courses"][3]
        self.assertEqual((row["status"], row["stale"], row["file"]), ("failed", True, f"parts/{oni}"))
        # A video that does not pass validation never takes the place of the one that did.
        path.write_text(original.replace("1111222211112222,", "1111222211112212,"), encoding="utf-8")
        real = tv.validate

        def refuse(video, *args, **kwargs):
            result = real(video, *args, **kwargs)
            result["checks"].append({"check": "refused by the test", "ok": False, "detail": ""})
            return {**result, "ok": False}
        with mock.patch.object(tv, "validate", refuse):
            code, batch = self.export(paths=[self.songs / "five"])
        failed = self.of(batch, "five")
        self.assertEqual((code, failed["status"], failed["courses"][3]["reason"]), (1, "partial", "validation: refused by the test"))
        self.assertEqual(self.videos(five), after)
        self.assertEqual(list((self.out / mp.STATE_DIR).rglob("*.mp4")), [])
        # The next run makes only that course.
        code, batch = self.export(paths=[self.songs / "five"])
        self.assertEqual((code, batch["videos"]), (0, {"made": 1, "up to date": 4}))
        self.check_package(batch, "five", ["Easy", "Normal", "Hard", "Oni", "Edit"], "ファイブ")

        # -- A run cut short (its half-made video left behind, the video's state gone) makes that course again.
        state = self.out / mp.STATE_DIR / "five-song" / "Hard"
        (state / "state.json").unlink()
        (state / "render.partial.mp4").write_bytes(b"cut short")
        code, batch = self.export(paths=[self.songs / "five"])
        self.assertEqual((code, batch["videos"]), (0, {"made": 1, "up to date": 4}))
        self.assertFalse((state / "render.partial.mp4").exists())
        # A video that is no longer the file it was (cut, or replaced) is made again too.
        hard = five / "parts" / "P03-ファイブ-困难.mp4"
        hard.write_bytes(hard.read_bytes()[:1000])
        code, batch = self.export(paths=[self.songs / "five"])
        self.assertEqual(batch["videos"], {"made": 1, "up to date": 4})
        steady = self.videos(five)

        # -- The song's OFFSET moves every course: every video is made again.
        path.write_text(path.read_text(encoding="utf-8").replace("OFFSET:-0.5", "OFFSET:-0.75"), encoding="utf-8")
        code, batch = self.export(paths=[self.songs / "five"])
        self.assertEqual((code, batch["videos"]), (0, {"made": 5}))
        moved = self.videos(five)
        self.assertTrue(all(moved[name][0] != steady[name][0] for name in steady))

        # -- A course the song no longer has leaves the post, and the parts are numbered anew without a new video.
        path.write_text(path.read_text(encoding="utf-8").replace("COURSE:Easy\nLEVEL:3\n#START\n" + NOTES["Easy"] + "\n#END\n", ""), encoding="utf-8")
        code, batch = self.export(paths=[self.songs / "five"])
        self.assertEqual((code, batch["videos"]), (0, {"up to date": 4}))
        _, upload, _ = self.check_package(batch, "five", ["Normal", "Hard", "Oni", "Edit"], "ファイブ")
        renamed = self.videos(five)
        self.assertEqual(sorted(v[0] for v in renamed.values()), sorted(v[0] for k, v in moved.items() if "简单" not in k))
        self.assertFalse((self.out / mp.STATE_DIR / "five-song" / "Easy").exists())

        # -- Made again when asked to, whatever is there.
        code, batch = self.export("--force", "--courses", "edit", paths=[self.songs / "five"])
        self.assertEqual([(c["course"], c["outcome"]) for c in self.of(batch, "five")["courses"]],
                         [("Normal", "up to date"), ("Hard", "up to date"), ("Oni", "up to date"), ("Edit", "made")])
        self.assertEqual(self.of(batch, "five")["status"], "ready")

    def test_some_courses_asked_for_are_videos_of_their_own_and_not_a_whole_post(self) -> None:
        out = self.dir / "out-some"
        code, batch = self.export("--courses", "oni,edit", paths=[self.songs / "five", self.songs / "gap", self.songs / "single"], out=out)
        self.assertEqual((code, batch["counts"], batch["videos"]), (0, {"partial": 2, "ready": 1}, {"made": 4, "not selected": 5}))
        where, upload, manifest = self.package(batch, "five")
        # Two videos, one a course (not the two in one video), each the part it is in the whole post.
        self.assertEqual(sorted(p.name for p in (where / "parts").iterdir()), ["P04-ファイブ-鬼.mp4", "P05-ファイブ-里鬼.mp4"])
        self.assertEqual([(p["index"], p["course"]) for p in upload["parts"]], [(4, "Oni"), (5, "Edit")])
        self.assertEqual((upload["status"], manifest["status"]), ("partial", "partial"))
        self.assertEqual(upload["coverage"], {"complete": False, "courses": ["Oni", "Edit"], "missing": ["Easy", "Normal", "Hard"],
                                              "expected": ["Easy", "Normal", "Hard", "Oni", "Edit"]})
        self.assertEqual([len(c["results"]) > 0 and c["results"]["difficulty"] for c in manifest["courses"] if c.get("results")], ["Oni", "Edit"])
        self.assertEqual(self.of(batch, "single")["status"], "ready")   # its one course is all it has
        made = self.videos(where)
        # A song without any of them is passed over.
        code, batch = self.export("--courses", "edit", paths=[self.songs / "gap"], out=self.dir / "out-none")
        self.assertEqual((code, self.of(batch, "gap")["status"]), (1, "skipped"))
        self.assertIn("no selected course", self.of(batch, "gap")["reason"])
        # The rest made later completes the post; what was made is not made again.
        code, batch = self.export(paths=[self.songs / "five"], out=out)
        self.assertEqual((code, batch["videos"]), (0, {"made": 3, "up to date": 2}))
        self.assertEqual({k: v for k, v in self.videos(where).items() if k in made}, made)
        self.assertEqual(self.package(batch, "five")[1]["status"], "ready")
        # Asking for some of them again leaves the whole post whole.
        code, batch = self.export("--courses", "easy", paths=[self.songs / "five"], out=out)
        self.assertEqual((self.of(batch, "five")["status"], batch["videos"]), ("ready", {"up to date": 5}))

    def test_a_dry_run_plans_and_makes_nothing(self) -> None:
        out = self.dir / "out-dry"
        code, batch = self.export("--dry-run", "--events", paths=[self.songs / "four", self.songs / "silent"], out=out)
        self.assertEqual((code, batch["counts"], batch["videos"]), (1, {"planned": 1, "skipped": 1}, {"planned": 4}))
        self.assertFalse(out.exists())
        self.assertEqual(list(out.rglob("*.mp4")), [])
        out.mkdir()
        marker = out / "keep.bin"
        marker.write_bytes(b"existing output stays byte-for-byte intact")
        before = {p.relative_to(out): (tv.sha256_file(p), p.stat().st_mtime_ns) for p in out.rglob("*") if p.is_file()}
        self.export("--dry-run", paths=[self.songs / "four"], out=out)
        self.assertEqual({p.relative_to(out): (tv.sha256_file(p), p.stat().st_mtime_ns) for p in out.rglob("*") if p.is_file()}, before)
        # What the window is told: the batch, each song and each course.
        events = [json.loads(line[2:]) for line in batch["said"].splitlines() if line.startswith("@@") and json.loads(line[2:]).get("event") != "plan"]
        self.assertEqual([e["event"] for e in events][:1] + [events[-1]["event"]], ["batch", "done"])
        self.assertEqual({e["course"] for e in events if e["event"] == "course"}, {"Easy", "Normal", "Hard", "Oni"})
        board = gui.TaskBoard()
        for event in events:
            board.apply(event)
        self.assertEqual(board.lines("four-song"), ["Four", "简单   待导出", "普通   待导出", "困难   待导出", "鬼   待导出", "0/4 难度完成", "投稿包：仅试算"])
        self.assertEqual(board.package_state(board.songs["silent-song"]), "audio 'song.wav' is missing")

    def test_the_sound_is_the_songs_with_the_courses_hits_the_song_alone_or_none(self) -> None:
        results = {}
        for audio in ("hits:top", "song", "mute"):
            out = self.dir / f"out-{audio.replace(':', '-')}"
            code, batch = self.export("--audio", audio, "--events", paths=[self.songs / "gap"], out=out)
            self.assertEqual((code, batch["videos"]), (0, {"made": 3}), audio)
            where, upload, manifest = self.package(batch, "gap")
            self.assertEqual(manifest["output"]["audio"], audio)
            heard = [c["hitSoundsOf"] for c in manifest["courses"]]
            self.assertEqual(heard, ["Easy", "Hard", "Oni"] if audio == "hits:top" else [None, None, None])
            results[audio] = {c["course"]: (c["cacheKey"], self.energy(where / c["file"])) for c in manifest["courses"]}
            if audio == "hits:top":
                progress = [json.loads(line[2:]) for line in batch["said"].splitlines() if line.startswith('@@{"event": "progress"')]
                self.assertEqual({e["course"] for e in progress}, {"Easy", "Hard", "Oni"})
                self.assertTrue(all(0 <= e["frame"] <= e["frames"] for e in progress))
        for course in ("Easy", "Hard", "Oni"):
            keys = {results[a][course][0] for a in results}
            self.assertEqual(len(keys), 3, course)              # the sound is in the key
            hits, alone, mute = (results[a][course][1] for a in ("hits:top", "song", "mute"))
            self.assertGreater(hits, alone * 1.02, course)       # the hits are heard over the song
            self.assertLess(mute, alone * 1e-6, course)          # and nothing at all when mute
        # More notes are more hits: each video has its own course's, not the top one's for all.
        self.assertGreater(results["hits:top"]["Oni"][1] - results["song"]["Oni"][1],
                           2 * (results["hits:top"]["Easy"][1] - results["song"]["Easy"][1]))

    @staticmethod
    def energy(video: Path) -> float:
        """The sum of the squares of the video's sound (mono, 16 kHz), a sample being -1 to 1."""
        import array
        import subprocess
        out = subprocess.run([tv.find_tool("ffmpeg", None), "-v", "error", "-i", str(video), "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"],
                             capture_output=True, check=True).stdout
        samples = array.array("h", out[:len(out) // 2 * 2])
        return sum(v * v for v in samples) / 32768.0 ** 2

    def test_the_hardware_encoder_or_x264_in_its_place_and_x264_when_asked(self) -> None:
        info = tv.app_info(tv.default_app())
        for encoding, expected in (("hardware", info.get("hardwareEncoder") or "libx264"), ("medium", "libx264")):
            out = self.dir / f"out-{encoding}"
            code, batch = self.export("--encoding", encoding, paths=[self.songs / "single"], out=out)
            self.assertEqual((code, batch["videos"]), (0, {"made": 1}), encoding)
            _, _, manifest = self.package(batch, "single")
            row = manifest["courses"][0]
            self.assertIn(expected, row["encoder"])
            self.assertEqual(row["encoder"], row["productionIdentity"]["encoder"])
            self.assertTrue(row["productionIdentity"]["ffmpeg"]["sha256"])
            self.assertTrue(row["validation"]["ok"])
            self.assertEqual((row["video"]["codec"], row["video"]["pix_fmt"], row["audioStream"]["codec"]), ("h264", "yuv420p", "aac"))
        # Updating only the production tool invalidates this existing video's cache. Updating
        # just the validator is covered separately and must leave the video untouched.
        identity = tv.tool_identity
        def changed_ffmpeg(program):
            value = identity(program)
            return {**value, "version": value["version"] + " test-update"} if Path(program).stem.lower() == "ffmpeg" else value
        with mock.patch.object(tv, "tool_identity", side_effect=changed_ffmpeg):
            code, batch = self.export("--encoding", "medium", paths=[self.songs / "single"], out=self.dir / "out-medium")
            self.assertEqual((code, batch["videos"]), (0, {"made": 1}))
            code, batch = self.export("--encoding", "medium", paths=[self.songs / "single"], out=self.dir / "out-medium")
            self.assertEqual((code, batch["videos"]), (0, {"up to date": 1}))

    def test_each_course_alone_is_judged_as_it_is_among_the_others(self) -> None:
        """The fixture the app's own tests use (OFFSET, BPMCHANGE, DELAY, MEASURE, SCROLL, BM/HB scroll,
        #SUDDEN, #JPOSSCROLL, branches with #LEVELHOLD, big notes, rolls, balloons, a kusudama, Ad-Lib,
        mines, notes closer than a frame), with hand-holding notes written in: each course's video of
        its own counts what that course counts in the all-courses video."""
        folder = self.dir / "fixture"
        folder.mkdir()
        text = FIXTURE.read_text(encoding="utf-8").replace("\r\n", "\n")
        self.assertIn("3040304030403040,", text)
        (folder / "CourseVideo.tja").write_text(text.replace("3040304030403040,", "A0B0A0B0A0B0A0B0,"), encoding="utf-8")
        wave_name = next(line.split(":", 1)[1].strip() for line in text.splitlines() if line.startswith("WAVE:"))
        write_wav(folder / wave_name, 5)
        out = self.dir / "out-fixture"
        code, batch = self.export(paths=[folder], out=out)
        self.assertEqual((code, batch["videos"]), (0, {"made": 5}), batch["songs"])
        _, upload, manifest = self.package(batch, "fixture")
        self.assertEqual([p["course"] for p in upload["parts"]], ["Easy", "Normal", "Hard", "Oni", "Edit"])
        together = out / "together.json"
        code, _ = tv.run_app(tv.default_app(), [str(folder / "CourseVideo.tja"), "--scene", "all-courses", "--scene-args", "info=off",
                                                "--size", "640x360", "--fps", "30", "--dry-run", "--report", str(together)], quiet=True)
        self.assertEqual(code, 0)
        lanes = {c["difficulty"]: c for c in json.loads(together.read_text(encoding="utf-8"))["show"]["courses"]}
        counted = ("hash", "level", "notes", "routeNotes", "baseScore", "kiwami", "score", "good", "ok", "bad", "rolls", "maxCombo", "combo",
                   "adLibGood", "adLibOk", "minesHit", "gaugePercent", "clear", "branches", "branching", "firstNote", "chartEnd")
        for row in manifest["courses"]:
            alone, lane = row["results"], lanes[row["course"]]
            self.assertEqual({k: alone[k] for k in counted}, {k: lane[k] for k in counted}, row["course"])
            self.assertEqual((alone["bad"], row["chartHash"]), (0, lane["hash"]))
            self.assertTrue(row["validation"]["ok"])
        # The hand-holding notes were read (no parser warning) and struck as the big notes they are.
        normal = next(c for c in manifest["courses"] if c["course"] == "Normal")
        self.assertEqual(normal["results"]["good"], 8)
        self.assertEqual([d for d in normal["results"]["diagnostics"] if d["code"] == "PARSER"], [])
        # Each video has one lane at the game's own size: not five lanes cut or made small.
        for name in ("Easy", "Edit"):
            report = json.loads((out / mp.STATE_DIR / manifest["songId"] / name / "report.json").read_text(encoding="utf-8"))
            layout = report["show"]["layout"]
            self.assertEqual((layout["lanes"], layout["laneScale"], layout["laneHeight"], layout["info"]), (1, 1, 264, False))


if __name__ == "__main__":
    unittest.main()
