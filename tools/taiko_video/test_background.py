"""Background discovery, rendered pixels and per-song cache isolation."""
import contextlib
import io
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from test_multipart import chart, song, tv, gui, mp


class Discovery(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.path = song(self.root, "123_name", chart("MV", "song.wav", ["Oni"],
                         "SONGID:42\nBGMOVIE:native.mp4\nMOVIEOFFSET:-0.3"), audio=False)
        self.s = tv.scan_chart(self.path)

    def test_precedence_and_offset(self):
        folder = self.path.parent
        def match(**kwargs):
            return tv.match_background(self.s, directory=self.root, **kwargs)
        self.assertEqual(match()["declared"], "native.mp4")
        with self.assertRaises(ValueError):
            match(mode="required")
        with self.assertRaises(ValueError):
            match(file="missing.mp4")
        (folder / "native.mp4").touch()
        self.assertEqual((match()["source"], match()["offset"]), ("tja", -0.3))
        self.assertEqual(match(offset=0)["offset"], 0)
        (self.root / "123.mp4").touch()
        self.assertEqual(match()["source"], "library")
        (self.root / "42.mp4").touch()
        self.assertEqual(Path(match()["file"]).name, "42.mp4")
        (folder / "bgmovie.mp4").touch()
        self.assertEqual(match()["source"], "bgmovie")
        (folder / "SONG.MOV").touch()
        self.assertEqual((match()["source"], match()["offset"]), ("same-name", 0))
        self.assertEqual(match(file=folder / "native.mp4")["source"], "explicit")
        self.s.movie = "SONG.MOV"
        self.assertEqual(match()["offset"], -0.3)
        self.assertEqual(match(file=folder / "SONG.MOV")["offset"], 0)
        self.assertEqual(match(mode="off")["mode"], "static")

    def test_keys_and_gui(self):
        path = self.path.with_suffix(".mp4")
        path.write_bytes(b"first")
        def key(**options):
            cfg = tv.Settings("app", "ffprobe", "ffmpeg", self.root, **options).for_song(self.s)
            return mp.digest(mp.course_output(cfg, "Oni"))
        initial = key()
        self.assertNotEqual(initial, key(movie_offset=-1))
        self.assertNotEqual(initial, key(lane_opacity=0))
        path.write_bytes(b"second")
        self.assertNotEqual(initial, key())
        values = dict(gui.DEFAULTS, movie_offset="0.5", lane_opacity="0.25", background_file=str(path))
        args = gui.build_command(gui.load_settings(values), [str(self.path)])
        for option, value in [("--background-file", str(path)), ("--movie-offset", "0.5"), ("--lane-opacity", "0.25")]:
            self.assertEqual(args[args.index(option) + 1], value)
        for bad in ("-1", "1.01", "NaN", "inf"):
            self.assertTrue(gui.problem_with(dict(values, lane_opacity=bad)))
            with self.assertRaises(ValueError):
                tv.match_background(self.s, opacity=bad)


FF = tv.find_tool("ffmpeg", None)


@unittest.skipUnless(tv.default_app() and FF and tv.find_tool("ffprobe", None), "needs Release app and FFmpeg")
class RenderedBackground(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.charts, self.out = self.root / "in", self.root / "out"
        self.path = song(self.charts, "good", chart("Good", "song.wav", ["Oni"]))
        self.movie = self.path.with_suffix(".mp4")

    def color(self, name, size="160x90", fps=30):
        subprocess.run([FF, "-v", "error", "-f", "lavfi", "-i", f"color=c={name}:s={size}:r={fps}:d=1",
                        "-an", "-y", str(self.movie)], check=True)

    def test_preview_timing_aspect_ratio_and_lane(self):
        s = tv.scan_chart(self.path)
        def frame(at, **kw):
            png = gui.preview_frame(s, dict(gui.DEFAULTS, preview_at=str(at), movie_offset="0.25", **kw))
            return subprocess.check_output([FF, "-v", "error", "-i", "pipe:0", "-pix_fmt", "rgb24",
                                            "-f", "rawvideo", "-"], input=png)
        for rate, size in [(24, "90x160"), (30, "160x160"), (60, "320x180")]:
            self.color("white", size, rate)
            # Fixture has a 1.5 second lead-in. The movie therefore occupies [1.75, 2.75).
            active = frame(2)
            self.assertEqual(len(active), 960 * 540 * 3)
            self.assertGreater(active[3 * (960 * 40 + 480)], 220)
            self.assertEqual(active[3 * (960 * 40 + 15)] > 220, rate == 60)
        for at in (1.6, 3):
            self.assertEqual(frame(at), frame(at, background="off"))
        clear, solid = frame(2, lane_opacity="0"), frame(2, lane_opacity="1")
        self.assertNotEqual(clear, solid)
        self.assertEqual(clear[:960 * 180 * 3], solid[:960 * 180 * 3])

    def test_mixed_batch_and_corrupt_movie(self):
        def export(code):
            with contextlib.redirect_stdout(io.StringIO()) as log:
                result = tv.main(["export", str(self.charts), "--out", str(self.out), "--per-course",
                                  "--size", "640x360", "--fps", "30", "--encoding", "ultrafast",
                                  "--workers", "2", "--retries", "0"])
            self.assertEqual(result, code, log.getvalue())
            return json.loads((self.out / "batch.json").read_text(encoding="utf-8"))
        self.color("red")
        broken = song(self.charts, "bad", chart("Broken", "song.wav", ["Oni"])).with_suffix(".mp4")
        broken.write_bytes(b"not a movie")
        song(self.charts, "static", chart("Static", "song.wav", ["Oni"]))
        batch = export(1)
        self.assertEqual(batch["counts"], {"failed": 1, "ready": 2})
        self.assertIn("background", next(s for s in batch["songs"] if s["status"] == "failed")["reason"].lower())
        broken.unlink()
        self.assertEqual(export(0)["videos"], {"made": 1, "up to date": 2})
        self.color("blue")
        self.assertEqual(export(0)["videos"], {"made": 1, "up to date": 2})
        folder = self.out / "upload-ready" / "Good"
        mp.verify_package(folder)
        (folder / "description.txt").write_text("wrong", encoding="utf-8")
        with self.assertRaises(ValueError):
            mp.verify_package(folder)
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(tv.main(["verify-package", str(folder.parent)]), 1)
        self.assertEqual(export(0)["videos"], {"up to date": 3})
        mp.verify_package(folder)
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(tv.main(["verify-package", str(folder.parent)]), 0)

    def test_shared_board_preserves_info_column(self):
        self.color("white")
        self.path.write_text(chart("Good", "song.wav", ["Oni", "Hard", "Normal", "Easy"]), encoding="utf-8")
        s = tv.scan_chart(self.path)
        def preview(mode):
            png = gui.preview_frame(s, dict(gui.DEFAULTS, mode="same", background=mode, preview_at="2"))
            return subprocess.check_output([FF, "-v", "error", "-i", "pipe:0", "-pix_fmt", "rgb24",
                                            "-f", "rawvideo", "-"], input=png)
        video, static = preview("auto"), preview("off")
        self.assertNotEqual(video, static)
        for y in range(540):
            region = slice(3 * (960 * y + 786), 3 * 960 * (y + 1))
            self.assertEqual(video[region], static[region])
