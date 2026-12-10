"""Tests of taiko_video.py: what it reads of the charts and how it keys a video, and a whole batch
made by the app (skipped when the app's Release build or ffmpeg is not there).

    python -m unittest discover -s tools/taiko_video -v
"""

from __future__ import annotations

import json
import io
import contextlib
import math
import shutil
import struct
import sys
import tempfile
import unittest
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import taiko_video as tv  # noqa: E402

FIXTURE = Path(__file__).resolve().parents[2] / "tests" / "OurTaikoEdit.UiTests" / "Fixtures" / "CourseVideo.tja"
# What a post's description never says: how the video was made, and what auto play scored.
FORBIDDEN = ("自动演奏", "良", "不可", "分数", "combo", "连击", "连打", "哈希", "hash", "sha", "OurTaikoEdit", "course-video",
             "taiko_video", "Mod", "manifest", "fps", "x1080")


def write_wav(path: Path, seconds: float, rate: int = 44100) -> None:
    frames = bytearray()
    for i in range(int(seconds * rate)):
        v = int(8000 * math.sin(2 * math.pi * 440 * i / rate))
        frames += struct.pack("<hh", v, v)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(bytes(frames))


def chart(title: str, wave_name: str, courses: dict[str, str], bpm: int = 120) -> str:
    lines = [f"TITLE:{title}", f"BPM:{bpm}", f"WAVE:{wave_name}", "OFFSET:0", ""]
    for course, notes in courses.items():
        lines += [f"COURSE:{course}", "LEVEL:3", "#START", notes, "#END", ""]
    return "\n".join(lines)


class ChartsAndKeys(unittest.TestCase):
    def setUp(self) -> None:
        self.dir = Path(tempfile.mkdtemp(prefix="taiko-video-test-"))

    def tearDown(self) -> None:
        shutil.rmtree(self.dir, ignore_errors=True)

    def test_the_fixture_has_all_five_courses_top_first(self) -> None:
        song = tv.scan_chart(FIXTURE)
        self.assertEqual([c for c, _ in song.courses], ["Edit", "Oni", "Hard", "Normal", "Easy"])
        self.assertIsNone(song.audio)
        self.assertTrue(any("CourseVideo.wav" in p for p in song.problems))

    def test_a_song_found_in_folders_below_with_its_courses_and_audio(self) -> None:
        folder = self.dir / "a" / "b"
        folder.mkdir(parents=True)
        (folder / "song.tja").write_text(chart("Song", "song.wav", {"Hard": "1,", "Easy": "1,"}), encoding="utf-8")
        write_wav(folder / "song.wav", 0.1)
        (self.dir / "notes.txt").write_text("not a chart", encoding="utf-8")
        found = tv.find_charts([str(self.dir)])
        self.assertEqual(found, [folder / "song.tja"])
        song = tv.scan_chart(found[0])
        self.assertEqual([c for c, _ in song.courses], ["Hard", "Easy"])
        self.assertEqual(song.audio, folder / "song.wav")
        self.assertEqual(song.problems, [])

    def test_a_shift_jis_chart_is_read(self) -> None:
        path = self.dir / "sjis.tja"
        path.write_bytes(chart("太鼓の達人", "x.ogg", {"Oni": "1,"}).encode("shift_jis"))
        self.assertEqual(tv.scan_chart(path).title, "太鼓の達人")

    def test_the_key_changes_with_everything_the_video_is_made_of(self) -> None:
        base = dict(audio_hash="a", chart_hash="c", course_hashes=[["Oni", "h"]], renderer={"app": "1"}, output={"fps": 60})
        key = tv.cache_key(**base)
        self.assertEqual(key, tv.cache_key(**base))
        for name, other in [("audio_hash", "b"), ("chart_hash", "d"), ("course_hashes", [["Oni", "i"]]),
                            ("renderer", {"app": "2"}), ("output", {"fps": 30})]:
            self.assertNotEqual(key, tv.cache_key(**{**base, name: other}), name)

    def test_titles_name_the_courses_in_chinese_with_their_stars(self) -> None:
        courses = [{"difficulty": "Edit", "level": 10}, {"difficulty": "Oni", "level": 9}, {"difficulty": "Easy", "level": 0, "empty": True}]
        self.assertEqual(tv.stars(courses), "里鬼★10 / 鬼★9")
        self.assertEqual(tv.slug('a/b:c*"d'), "a_b_c_d")

    def test_selected_courses_are_validated_and_canonicalized(self) -> None:
        self.assertEqual(tv.parse_courses("ONI, ura,oni"), "edit,oni")
        with self.assertRaises(tv.argparse.ArgumentTypeError):
            tv.parse_courses("oni,typo")


@unittest.skipUnless(tv.default_app() and tv.find_tool("ffmpeg", None) and tv.find_tool("ffprobe", None),
                     "needs the app's Release build and ffmpeg")
class ABatch(unittest.TestCase):
    """Three songs: one good, one without its audio, one the app cannot read."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.dir = Path(tempfile.mkdtemp(prefix="taiko-video-batch-"))
        songs = cls.dir / "songs"
        good = songs / "good"
        good.mkdir(parents=True)
        (good / "good.tja").write_text(chart("Good", "good.wav", {"Oni": "1111,\n2222,", "Easy": "1,\n2,"}), encoding="utf-8")
        write_wav(good / "good.wav", 4)
        (songs / "silent").mkdir()
        (songs / "silent" / "silent.tja").write_text(chart("Silent", "nowhere.ogg", {"Oni": "1,"}), encoding="utf-8")
        (songs / "broken").mkdir()
        # A tempo of 0: the parser refuses the course, so the song fails.
        (songs / "broken" / "broken.tja").write_text(chart("Broken", "broken.wav", {"Oni": "1,\n#BPMCHANGE 0\n1,"}), encoding="utf-8")
        write_wav(songs / "broken" / "broken.wav", 2)
        cls.songs, cls.out = songs, cls.dir / "out"

    @classmethod
    def tearDownClass(cls) -> None:
        shutil.rmtree(cls.dir, ignore_errors=True)

    def export(self, *more: str) -> tuple[int, dict]:
        said = io.StringIO()
        with contextlib.redirect_stdout(said):
            code = tv.main(["export", str(self.songs), "--out", str(self.out), "--size", "640x360", "--fps", "30",
                        "--encoding", "ultrafast", "--workers", "2", "--retries", "0",
                        *([] if "--audio" in more else ["--audio", "song"]), *more])
        return code, (next(json.loads(line[2:])["summary"] for line in said.getvalue().splitlines() if line.startswith("@@") and json.loads(line[2:]).get("event") == "plan") if "--dry-run" in more else json.loads((self.out / "batch.json").read_text(encoding="utf-8")))

    @staticmethod
    def status(batch: dict, name: str) -> dict:
        return next(s for s in batch["songs"] if Path(s["chart"]).stem == name)

    def test_a_batch_makes_what_it_can_and_keeps_going(self) -> None:
        code, batch = self.export()
        self.assertEqual(code, 1)
        self.assertEqual(self.status(batch, "silent")["status"], "skipped")
        broken = self.status(batch, "broken")
        self.assertEqual(broken["status"], "failed")
        self.assertIn("BPMCHANGE", broken["reason"])
        good = self.status(batch, "good")
        self.assertEqual(good["status"], "made", good)
        folder = Path(good["folder"])
        manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["key"], good["key"])
        self.assertEqual([r["difficulty"] for r in manifest["results"]], ["Oni", "Easy"])
        validation = json.loads((folder / "validation.json").read_text(encoding="utf-8"))
        self.assertTrue(validation["ok"], validation)
        self.assertEqual((validation["video"]["width"], validation["video"]["height"], validation["video"]["fps"]), (640, 360, 30))
        self.assertEqual(manifest["video"]["file"], "Good-全难度.mp4")
        video = folder / manifest["video"]["file"]
        for name in (video.name, "cover.png", "title.txt", "description.txt", "report.json"):
            self.assertTrue((folder / name).exists(), name)
        self.assertFalse((folder / "video.partial.mp4").exists())
        self.assertEqual((folder / "title.txt").read_text(encoding="utf-8"), "【太鼓之达人】Good 全难易度谱面确认\n")
        description = (folder / "description.txt").read_text(encoding="utf-8")
        self.assertIn("简单 ★3\n鬼 ★3", description)
        for word in FORBIDDEN:
            self.assertNotIn(word, description)

        # Again: nothing has changed, so nothing is made.
        code, batch = self.export()
        self.assertEqual(self.status(batch, "good")["status"], "up to date")

        # Existing video.mp4 exports are renamed on a cache hit without encoding again.
        digest = tv.sha256_file(video)
        video.rename(folder / "video.mp4")
        manifest["video"]["file"] = "video.mp4"
        (folder / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        code, batch = self.export()
        self.assertEqual(self.status(batch, "good")["status"], "up to date")
        self.assertEqual(tv.sha256_file(video), digest)
        self.assertFalse((folder / "video.mp4").exists())
        self.assertEqual(json.loads((folder / "manifest.json").read_text(encoding="utf-8"))["video"]["file"], video.name)

        # A video cut short (no manifest; a partial file left behind) is made again.
        (folder / "manifest.json").unlink()
        (folder / "video.partial.mp4").write_bytes(b"cut short")
        code, batch = self.export()
        self.assertEqual(self.status(batch, "good")["status"], "made")
        self.assertFalse((folder / "video.partial.mp4").exists())

        # A changed chart is a new key, and a new video.
        chart_path = self.songs / "good" / "good.tja"
        chart_path.write_text(chart_path.read_text(encoding="utf-8").replace("BPM:120", "BPM:150"), encoding="utf-8")
        code, batch = self.export()
        again = self.status(batch, "good")
        self.assertEqual(again["status"], "made")
        self.assertNotEqual(again["key"], good["key"])

        # Five lanes asked for: the missing courses are empty lanes, and that is another video.
        code, batch = self.export("--five", "--dry-run")
        five = self.status(batch, "good")
        self.assertEqual(five["status"], "planned")
        self.assertEqual(five["lanes"], ["Edit", "Oni", "Hard", "Normal", "Easy"])

        # Single-course videos have their own folder and do not replace the multi-course video.
        multi_video = tv.sha256_file(video)
        code, batch = self.export("--courses", "Oni", "--info", "off", "--audio", "hits:top")
        single = self.status(batch, "good")
        self.assertEqual(single["status"], "made", single)
        self.assertEqual(single["lanes"], ["Oni"])
        single_folder = Path(single["folder"])
        self.assertNotEqual(single_folder, folder)
        self.assertEqual(tv.sha256_file(video), multi_video)
        manifest = json.loads((single_folder / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["output"]["info"], "off")
        self.assertEqual(manifest["video"]["file"], "Good-鬼.mp4")
        self.assertTrue((single_folder / "Good-鬼.mp4").exists())
        self.assertEqual(manifest["output"]["courses"], "oni")
        self.assertEqual([r["difficulty"] for r in manifest["results"]], ["Oni"])
        self.assertEqual((single_folder / "title.txt").read_text(encoding="utf-8"), "【太鼓之达人】Good 鬼 谱面确认\n")
        code, batch = self.export("--courses", "oni", "--info", "off", "--audio", "hits:top")
        self.assertEqual(self.status(batch, "good")["status"], "up to date")
        code, batch = self.export("--courses", "edit", "--dry-run")
        missing = self.status(batch, "good")
        self.assertEqual(missing["status"], "skipped")
        self.assertIn("no selected course", missing["reason"])


if __name__ == "__main__":
    unittest.main()
