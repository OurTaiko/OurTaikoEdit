# taiko_video：批量出全难度同屏视频

`taiko_video.py` 驱动 OurTaikoEdit 的命令行（`OurTaikoEdit --export-video`，场景 `all-courses`，见仓库 README「全难度同屏视频」）与 ffprobe/ffmpeg，一首歌出一个 MP4。只用 Python 标准库（3.10+），不连任何在线服务，不上传。

需要：本仓库的 Release 构建（`dotnet build OurTaikoEdit.slnx -c Release`，Mod 会自己放进应用的 `Mods/CourseVideo/`；或用 `--app` 指定），ffmpeg 与 ffprobe（PATH 上；Windows 上也找 winget 装的 Gyan.FFmpeg）。

```powershell
python tools/taiko_video/taiko_video.py info
```

```powershell
python tools/taiko_video/taiko_video.py scan songs
```

```powershell
python tools/taiko_video/taiko_video.py export songs --out videos
```

## 做什么

- `scan`：递归找 `.tja`，列出每首歌的难度（里鬼、鬼、困难、普通、简单里有的单人谱）、音频与问题。
- `export`：每首歌先 `--dry-run` 跑一遍自动演奏（拿到各难度的内容哈希与帧数），算出缓存键；键没变且视频还在就跳过（`up to date`），否则做到 `video.partial.mp4`，ffprobe 与整片解码校验通过后才改名为 `video.mp4` 并写 `manifest.json`。中断（Ctrl+C、断电）后再跑一次就从没做完的歌接着做；被中断的应用及其子进程一起结束，半成品不会被当成做完。一首失败按 `--retries` 重试，仍失败就记下原因、接着做下一首，最后退出码为 1。没有音频的歌记为 `skipped`。
- 每首歌的文件夹（`<文件夹名>-<谱面名>/`）：`video.mp4`、`cover.png`（视频 40% 处的一帧，与视频同一画法）、`title.txt` 与 `description.txt`（中文模板，只写文件，不上传）、`manifest.json`、`report.json`（应用的报告）、`validation.json`、`plan.json`、`export.log`。输出目录下 `batch.json` 汇总这一批。
- `validate <video.mp4> [--report report.json]`：只做校验。
- `benchmark <tja>... [--draw-only]`：按批量的设置做一遍并计时（`--draw-only` 先只画帧不编码，分开画帧与编码的耗时），写 `benchmark.json`。

## 选项（export／benchmark）

| 选项 | 默认 | 说明 |
|---|---|---|
| `--preset` | `1080p60` | 另有 `1440p60`、`2160p60`（`4k60`）、`720p60` |
| `--size WxH`、`--fps N` | | 盖过预设 |
| `--encoding` | `hardware` | 硬件编码器（NVENC／VideoToolbox／AMF／QSV，应用先试编 5 帧，能用才用），都不行用 x264 `medium`；也可直接写 x264 档位（`ultrafast`…`veryslow`）；`none` 是无压缩 MOV |
| `--workers` | `auto` | 并行画帧的应用份数 |
| `--audio` | `song` | 只有歌曲；`mute` 静音（仍有 AAC 音轨）；`hits:top`／`hits:<难度>` 歌曲加上那个难度的击打音 |
| `--five` | | 固定五条轨道，没有的难度是空轨 |
| `--route` | `auto` | 分歧按条件判；`normal`／`expert`／`master` 固定路线（记在 manifest 里） |
| `--end` | `song` | 到歌曲结束（比谱面长时）；`chart` 到最后一个难度结束后 2 秒 |
| `--language` | `zh` | 信息栏与标题用哪种语言的标题（`TITLEZH`、`TITLEJA`…） |
| `--retries` | `1` | |
| `--force` | | 键没变也重做 |
| `--dry-run` | | 只判定、算键，写 `plan.json`，不出视频 |
| `--no-decode-check` | | 校验时不整片解码 |

## 缓存键

SHA-256，覆盖：音频文件的字节、谱面文件的字节、每个难度的内容哈希（TJAParser 的 `ChartHash`），应用与各程序集的构建 id（`--info` 的 `versions`：应用、判定、解析器、皮肤图都编在这些程序集里，代码或图一变 id 就变）及 Mod 的版本与构建 id，输出设置（尺寸、帧率、编码、音频、轨道、路线、结尾、语言、场景），以及本脚本的版本。

## 校验

`video.mp4` 只在下面全部通过后才算做完：只有一路视频一路音频；H.264、yuv420p、要求的尺寸；恒定帧率，帧数等于应用报告的帧数，每帧时间戳正好相隔一帧；AAC、48 kHz；音轨与画面等长（差不超过一帧加一个 AAC 块 1024 样本）；`ffmpeg -xerror` 整片解码没有错误。

## 测试

```powershell
python -m unittest discover -s tools/taiko_video -v
```

`test_taiko_video.py`：谱面扫描、编码识别、缓存键对每一项输入都敏感；有 Release 构建与 ffmpeg 时再用应用做一批（一首好的、一首没音频、一首应用读不了的）：好的做出并校验通过、另两首记下原因而不中断，再跑一次是 `up to date`，删掉 manifest 并留下半成品会重做，改了谱面键就变、重做，`--five` 排出五条轨道。

`av_sync.py`：音画同步。写一首每个音符一声短促提示音的歌（BPM 117，音符落在帧与帧之间的各种相位上）和每个音符一个咚的谱面，按批量的设置做出视频后再解码：音轨里每声的起点（到样本）与画面里鼓每次被打亮的那一帧。自动演奏在音符时刻当帧或下一帧打，所以要求每个音符画面比声音晚 0 到 1 帧，且这个差不随时间增长（无漂移）。

```powershell
python tools/taiko_video/av_sync.py --minutes 3 --out av-sync
```
