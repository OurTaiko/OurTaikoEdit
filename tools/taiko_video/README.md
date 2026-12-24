# taiko_video：批量出谱面演示视频与 B 站多P投稿素材包

`taiko_video.py` 驱动 OurTaikoEdit 的命令行（`OurTaikoEdit --export-video`，场景 `all-courses`，见仓库 README「全难度同屏视频」）与 ffprobe/ffmpeg。两种出片方式：

- **逐难度出片（`--per-course`）**：一首歌的每个难度各出一个单轨视频，并整理成一个可以直接手工投稿的文件夹（一首歌 = 一个多P稿件，一个难度 = 一个分P）。见下面「逐难度出片与投稿包」。
- **同屏**（默认）：一首歌出一个 MP4，所有（或所选）难度同屏。

只用 Python 标准库（3.10+），不连任何在线服务；**不上传、不登录、不读取任何账号信息**，只在本地生成素材。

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

## 逐难度出片与投稿包

```powershell
python tools/taiko_video/taiko_video.py export input --out output --per-course
```

把所有 TJA（连同音频）放进 `input`，跑完后 `output/upload-ready/` 下每首歌一个文件夹：

```
output/
  upload-ready/
    テラテラ/
      parts/
        P01-テラテラ-简单.mp4
        P02-テラテラ-普通.mp4
        P03-テラテラ-困难.mp4
        P04-テラテラ-鬼.mp4
        P05-テラテラ-里鬼.mp4
      cover.png          一首歌一张封面（1920×1080）
      title.txt          【太鼓之达人】テラテラ 全难易度谱面确认
      description.txt    简介
      upload.json        投稿元数据（唯一来源）：标题、标签、封面、各分P的标题与文件
      manifest.json      内部技术信息（不进简介）
  render-state/
    <歌曲标识>/          每个难度的缓存键、应用报告、校验报告、日志、任务状态（没有视频）
  batch.json             这一批的汇总
```

- 歌曲实际有几个单人难度就出几个视频，按 简单 → 普通 → 困难 → 鬼 → 里鬼 排成 P1…；没有的难度不出空分P。只有双人谱（P1/P2）的难度、没有音符的难度不算。
- 每个视频只画当前难度一条轨道：游戏原尺寸的整条轨道（1920×264，不缩放、不是五轨画面裁出来的），1080p60、AUTO、信息栏默认关闭。
- 声音 `--audio`：`hits:top`（默认，BGM + **当前这个难度**的击打音）、`song`（只有 BGM）、`mute`（静音）。逐难度时不接受 `hits:<别的难度>`，也不会叠加多个难度的击打音。
- `--courses oni,edit` 与 `--per-course` 同用：鬼和里鬼**各出一个**视频（不是同屏）。此时投稿包只有部分难度：`upload.json` 的 `status` 是 `partial`，`coverage` 写明有哪些、缺哪些；之后补做其余难度，已做好的不重做，补齐后变成 `ready`。分P序号始终按歌曲的全部难度排（只出鬼时它仍是 `P04`）。
- 稿件标题固定 `【太鼓之达人】曲名 全难易度谱面确认`；分P标题 `曲名-简单` …（不带 P 序号）；标签固定四个：`太鼓之达人`、`演示`、`谱面确认`、曲名。`--collection` 写进 `upload.json` 的 `collectionTitle`（默认 `太鼓×PJSK联动曲`）。
- 简介只写歌曲本身：曲名、原曲名、副标题、BPM、时长、各难度星级，全部来自谱面；不写成绩、哈希、工具版本。
- 封面是全难度同屏场景的一帧（歌曲 40% 处，显示全部已有难度）加上曲名与「全难易度谱面确认」，由 ffmpeg 的 drawtext 合成。字体默认找系统里的中日文字体（Windows 上是微软雅黑），可用 `--cover-font` 指定；找不到字体、文字合成失败时，`cover.png` 只留下那一帧画面供查看，但不算封面：歌曲状态是 `partial`、命令以 1 结束，`manifest.json` 的 `cover.error` 写明原因，下次运行（给出 `--cover-font` 后）只重做封面，不重编码视频。
- 曲名相同的不同歌曲不会互相覆盖：先来的用 `曲名/`，后来的用 `曲名-所在文件夹名/`；每首歌以后一直用自己的那个文件夹。
- `--dry-run` 只判定、列出每个难度会不会出，不创建投稿目录。`--events` 另外输出给窗口用的进度行。

### 缓存与续做

视频只保存一份，就在 `upload-ready/<歌>/parts/`；`render-state/` 只有元数据。再跑一次只做缺的和变了的：

| 改了什么 | 重做什么 |
|---|---|
| 什么都没改 | 什么都不做（也不启动应用重新读谱面） |
| 只改了鬼的谱面 | 只重做鬼的视频（和封面） |
| 公共的 `OFFSET`、`BPM`、标题等任何不在某个难度段里的行 | 这首歌的每个视频 |
| 音频文件、应用／解析器／Mod 的构建、画质、编码、声音、路线、结尾、语言、信息栏 | 受影响的每个视频 |
| 封面版式（`COVER_TEMPLATE`） | 只重做封面，不重编码视频 |
| 文案（合集名、简介格式） | 只重写 `title.txt`、`description.txt`、`upload.json`、`manifest.json` |
| 歌曲少了一个难度 | 删掉那个分P，其余分P重新编号（改名，不重编码） |

每个难度的缓存键 = SHA-256（音频文件、该难度的 TJAParser 内容哈希与星级、该难度自己的行（`COURSE:` 起到 `#END`，含它的 `LEVEL`／`BALLOON` 等）、所有难度共用的行、应用各程序集与 Mod 的构建 id、输出设置、`RECIPE`）。内容哈希覆盖实际打到的东西（音符时刻已含 OFFSET、BPM 变化、DELAY 的效果）；「自己的行」和「共用的行」覆盖只影响画面的东西（标题、星级、写着的 BPM）。封面另有自己的键（全部难度的哈希与星级、曲名、版式版本、字体、渲染器）。

构建 id 是程序集的模块版本 id，只在编译结果变了时才变：没有改应用代码的提交（文档、测试、这个脚本）之后重新构建，id 不变，视频不重做。这靠 `Directory.Build.props` 里的 `EnableSourceControlManagerQueries=false`（否则 SDK 会把提交号写进每个程序集，每次提交后重新构建都会让全部视频重做）。改了应用或 Mod 的代码再构建，受影响的程序集 id 会变，视频全部重做。

新视频先做到 `render-state/<歌>/<难度>/render.partial.mp4`，ffprobe 与整片解码校验通过后才原子地换进 `parts/`。某个难度失败（读不了、编码失败、校验不过）只影响它自己：其余难度照常做，它原来那个通过校验的视频原样留着（`manifest.json` 里标 `stale`），投稿包标为 `partial`，退出码 1；修好后再跑只重做它。中途停止（Ctrl+C、关机）后再跑，从没做完的难度接着做。

歌曲与难度的状态：`planned`（已扫描未出片）、`rendering`、`partial`（缺难度）、`ready`（全部难度通过校验，封面与文案齐全）、`skipped`（没有音频、没有可出的难度）、`failed`。

## R1.3 本地视频背景

本轮实测见 [R1.3 验收报告](ACCEPTANCE-R1.3.md)。新版 OTView 的接入另列为[迁移评估任务](OTVIEW-MIGRATION.md)。

首次运行建议指定新输出目录。渲染程序集变化会使旧缓存失效。下例用独立素材目录混合导出，未匹配视频的歌曲沿用静态背景。素材都可放在曲目目录时，直接省略 `--background-dir`。

```powershell
$tool = "tools/taiko_video/taiko_video.py"
python $tool scan input --background-dir "E:\MV" --json matches.json
python $tool export input --per-course --background-dir "E:\MV" --out output-r13 --dry-run
python $tool export input --per-course --background-dir "E:\MV" --out output-r13
python $tool verify-package output-r13/upload-ready
```

只指定一首歌的视频，延后 0.25 秒开始，轨道底色不透明度设为 75%。

```powershell
python $tool export "input/テラテラ/teratera.tja" --per-course --out output-r13 --background-file "E:\MV\clip.mp4" --movie-offset 0.25 --lane-opacity 0.75
```

| 参数 | 默认 | 行为 |
|---|---|---|
| `--background` | `auto` | `off` 强制静态，`required` 缺失时将该曲标为失败 |
| `--background-file` | 空 | 对本次选择的每首歌使用同一个视频。指定文件不存在时报错 |
| `--background-dir` | 空 | 按歌曲 ID 查询独立素材库，无需改 TJA |
| `--movie-offset` | 自动 | 单位为秒。正值延后，负值提前。匹配 TJA 声明的文件时读取 MOVIEOFFSET，其余默认 0。显式设置含 0 优先 |
| `--lane-opacity` | `0.8` | 取值 0 到 1。视频显示时与谱面 LANE_ALPHA 相乘，音符、判定和信息栏保持原样 |

自动匹配依次检查下列位置，首个存在的文件生效。

1. 显式指定的文件。
2. TJA 所在目录与谱面同名的视频，按 mp4、webm、mkv、mov、avi、m4v 顺序。
3. 同目录的 `bgmovie.mp4`。
4. 素材库的 `<ID>.mp4` 等同名视频或 `<ID>/bgmovie.mp4`。依次使用 TJA 的 `SONGID` 或 `ID`、歌曲目录的数字前缀（例如 `1426_CR詠ZY` 取 `1426`）、TJA 文件主名。
5. TJA 的 `BGMOVIE` 路径。缺失声明文件会在扫描结果中保留原声明。

GUI 的“视频背景”可浏览文件或目录。扫描后查看“背景匹配”列，再点选曲目或难度，输入成片时间（秒）并点击“预览所选歌曲”。逐难度模式优先显示列表选中的难度，否则显示勾选范围内的最高难度。预览调用实际渲染器生成 960×540 静帧，不写入投稿目录。扫描和试算只检查匹配，实际解码发生在预览与导出时。

每个绘制进程为整张画面复用一个 FFmpeg 解码器，有视频时自动选择一个绘制进程。画面按比例完整放入轨道区域，留边处保留底色。以原曲音频起点为零点，视频开始前、结束后回到静态背景。只取视频画面，原曲与击打音仍由现有混音器生成。直接调用 C# 的 `--export-video` 时用 `--scene all-courses --background-file <文件>` 并按需提供偏移和透明度。自动匹配由 Python CLI 和 GUI 负责。

视频内容 SHA-256、时间偏移和轨道不透明度进入该曲视频与封面的缓存键。损坏的视频会产生解码失败记录，批次继续处理其他歌曲。修复素材或中断后，用原命令重跑即可。发布前可对单个曲目目录或整个 `upload-ready` 执行 `verify-package`，只读复核分 P 顺序、校验记录、文件哈希、封面、标题、简介和标签。该命令复用导出时的解码记录，需要重新解码时用 `validate`。同时核对 `batch.json` 中本次计划的歌曲数和失败项，确认没有遗漏整首歌。投稿由人工完成。

## 图形配置窗口

Windows 可双击仓库根目录的 `export-videos-gui.cmd` 打开配置窗口；`export-videos-parts.cmd` 按默认设置逐难度出片（`input` → `output/upload-ready`），`export-videos.cmd` 按默认设置出同屏视频。需要 Python（含 Tkinter）、.NET 10 运行时、Release 构建及 FFmpeg；也可在仓库的 `.dotnet` 目录放置本地 .NET 安装，启动脚本会自动使用它。输入、输出与本地 .NET 目录均已忽略，不会加入 Git。

```powershell
python tools/taiko_video/taiko_video_gui.py
```

输出模式三选一：**全部难度分别出片（多P投稿包）**、**全难度同屏**、**指定难度组合（同屏）**。逐难度时难度不勾选就是全部实际存在的难度，勾选后只出所选的；另可选声音、画质、编码器、分歧路线、结束时机、绘制进程数、信息栏、合集名称、强制重导。歌曲列表里每首歌展开为各难度，导出时逐行显示「等待中／正在导出 37%／完成／完成（已是最新）／失败／未选择」，歌曲一行显示「3/5 难度完成」「投稿包：进行中／READY／未完成」。未选择歌曲时处理输入目录的全部谱面（Ctrl / Shift 多选）。「仅试算」只判定和列计划；「停止」结束本次导出的进程树，再次开始从没做完的难度续跑。

设置保存在用户的 LocalAppData/OurTaikoEdit/video-export.json，下次打开自动恢复；旧版窗口保存的设置照旧读取（「全部已有难度」→ 全难度同屏，单个难度 → 指定难度组合），显式声音设置也保留。全新打开时默认逐难度出片，声音为「自动（按输出模式）」：逐难度用 `hits:top`，同屏和组合用 `song`。

## 同屏与单难度

仅导出鬼难度（一个视频），保留歌曲和鬼难度击打音：

```powershell
python tools/taiko_video/taiko_video.py export input --out output --courses oni --audio hits:top
```

难度名称为 `easy`（简单）、`normal`（普通）、`hard`（困难）、`oni`（鬼）、`edit` / `ura`（里鬼），可用逗号组合（如 `--courses edit,oni`）。缺少全部所选难度时记录为跳过，不会改导其他难度。指定难度时输出子目录附加 `--oni` 等后缀，与全难度视频分别缓存，避免覆盖。只有一条难度轨道时仍沿用同屏场景的布局；`--info off` 可关闭侧边信息栏。

## 做什么

- `scan`：递归找 `.tja`，列出每首歌的难度（里鬼、鬼、困难、普通、简单里有的单人谱）、音频与问题。
- `export`：每首歌先 `--dry-run` 跑一遍自动演奏（拿到各难度的内容哈希与帧数），算出缓存键；键没变且视频还在就跳过（`up to date`），否则做到 `video.partial.mp4`，ffprobe 与整片解码校验通过后才改名为 `曲名-难度.mp4` 并写 `manifest.json`。中断（Ctrl+C、断电）后再跑一次就从没做完的歌接着做；被中断的应用及其子进程一起结束，半成品不会被当成做完。一首失败按 `--retries` 重试，仍失败就记下原因、接着做下一首，最后退出码为 1。没有音频的歌记为 `skipped`。
- 每首歌的文件夹（`<文件夹名>-<谱面名>/`）：`曲名-难度.mp4`、`cover.png`（视频 40% 处的一帧，与视频同一画法）、`title.txt` 与 `description.txt`（与投稿包同一套文案：只写歌曲本身，不写成绩与工具信息；只写文件，不上传）、`manifest.json`、`report.json`（应用的报告）、`validation.json`、`plan.json`、`export.log`。输出目录下 `batch.json` 汇总这一批。
- `validate <video.mp4> [--report report.json]`：只做校验。
- `benchmark <tja>... [--draw-only]`：按批量的设置做一遍并计时（`--draw-only` 先只画帧不编码，分开画帧与编码的耗时），写 `benchmark.json`。

## 选项（export／benchmark）

| 选项 | 默认 | 说明 |
|---|---|---|
| `--preset` | `1080p60` | 另有 `1440p60`、`2160p60`（`4k60`）、`720p60` |
| `--size WxH`、`--fps N` | | 盖过预设 |
| `--encoding` | `hardware` | 硬件编码器（NVENC／VideoToolbox／AMF／QSV，应用先试编 5 帧，能用才用），都不行用 x264 `medium`；也可直接写 x264 档位（`ultrafast`…`veryslow`）；`none` 是无压缩 MOV |
| `--workers` | `auto` | 并行画帧的应用份数 |
| `--audio` | `auto` | 自动：同屏和组合用 `song`，逐难度用 `hits:top`；显式 `hits:top` 为歌曲加当前/最上方难度击打音；`song` 只有歌曲；`mute` 静音（仍有 AAC 音轨）；同屏还可 `hits:<难度>`。GUI 遵循相同规则 |
| `--per-course` | | 每个难度一个视频，并生成投稿包（见上）；与 `--five` 不能同用 |
| `--collection` | `太鼓×PJSK联动曲` | 逐难度：写进 `upload.json` 的合集名 |
| `--cover-font` | 系统中日文字体 | 逐难度：封面文字的字体文件 |
| `--events` | | 逐难度：另外输出 `@@` 加一个 JSON 对象的进度行（窗口用） |
| `--five` | | 同屏：固定五条轨道，没有的难度是空轨 |
| `--courses` | 全部已有难度 | 只导出指定难度，如 `oni` 或 `edit,oni`：同屏时画在同一个视频里，逐难度时各出一个；缺少所选难度的歌曲跳过 |
| `--info` | `on`（逐难度 `off`） | 歌曲信息栏 |
| `--route` | `auto` | 分歧按条件判；`normal`／`expert`／`master` 固定路线（记在 manifest 里） |
| `--end` | `song` | 到歌曲结束（比谱面长时）；`chart` 到最后一个难度结束后 2 秒 |
| `--language` | `zh` | 信息栏与标题用哪种语言的标题（`TITLEZH`、`TITLEJA`…） |
| `--retries` | `1` | |
| `--force` | | 键没变也重做 |
| `--dry-run` | | 只判定、算键和输出计划；临时报告在系统临时目录，用后删除；不创建或修改 `--out`，不生成持久缓存或投稿包 |
| `--no-decode-check` | | 校验时不整片解码 |

## 缓存键（同屏）

SHA-256，覆盖：音频文件的字节、谱面文件的字节、每个难度的内容哈希（TJAParser 的 `ChartHash`），应用与各程序集的构建 id（`--info` 的 `versions`：应用、判定、解析器、皮肤图都编在这些程序集里，代码或图一变 id 就变）及 Mod 的版本与构建 id，输出设置（尺寸、帧率、编码、音频、轨道、路线、结尾、语言、场景），以及键的版本（`KEY_VERSION`，不随脚本版本变）。逐难度视频的键见上面「缓存与续做」。

## 校验

成片只在下面全部通过后才算做完：只有一路视频一路音频；H.264、yuv420p、要求的尺寸；恒定帧率，帧数等于应用报告的帧数，每帧时间戳正好相隔一帧；AAC、48 kHz；音轨与画面等长（差不超过一帧加一个 AAC 块 1024 样本）；`ffmpeg -xerror` 整片解码没有错误。

## 测试

```powershell
python -m unittest discover -s tools/taiko_video -v
```

`test_multipart.py`：逐难度出片。不需要应用的：难度的行归属与缓存键（只改一个难度只变它的键；OFFSET／BPM 变所有难度的键；封面版式与工具版本不进视频的键）、标题／标签／简介（不含成绩与内部信息）、封面标题排版、命令行规则与默认值、窗口设置（含旧版设置兼容）、三种模式的命令行、任务进度文字、同名歌曲的文件夹归属。有 Release 构建与 ffmpeg 时再做真实的批次：五难度、四难度、缺中间难度、单难度、双人谱、无音符难度、缺音频、读不了的谱面、读不了的单个难度、同名歌曲；投稿包内容与文件一一对应；重跑不重编码；只改鬼只重做鬼；改 OFFSET 全部重做；改封面版式只重做封面；失败与校验不过不破坏原有成品；中断续做；删掉难度后重新编号；指定难度的覆盖范围与之后补齐；`--out` 是相对路径时封面照样有字，没有字体时投稿包不算 `ready`；试算不出文件；三种声音（各难度自己的击打音、只有歌曲、静音，按音轨能量核对）；硬件编码与 x264；各难度单独出片的判定结果与同屏时该轨道完全相同（含手拉手音符 A/B）。

`test_taiko_video.py`：谱面扫描、编码识别、缓存键对每一项输入都敏感；有 Release 构建与 ffmpeg 时再用应用做一批（一首好的、一首没音频、一首应用读不了的）：好的做出并校验通过、另两首记下原因而不中断，再跑一次是 `up to date`，删掉 manifest 并留下半成品会重做，改了谱面键就变、重做，`--five` 排出五条轨道。

`av_sync.py`：音画同步。写一首每个音符一声短促提示音的歌（BPM 117，音符落在帧与帧之间的各种相位上）和每个音符一个咚的谱面，按批量的设置做出视频后再解码：音轨里每声的起点（到样本）与画面里鼓每次被打亮的那一帧。自动演奏在音符时刻当帧或下一帧打，所以要求每个音符画面比声音晚 0 到 1 帧，且这个差不随时间增长（无漂移）。

```powershell
python tools/taiko_video/av_sync.py --minutes 3 --out av-sync
```

## 成片文件名

单难度使用 `曲名-鬼.mp4`、`曲名-里鬼.mp4`、`曲名-困难.mp4`、`曲名-普通.mp4` 或 `曲名-简单.mp4`。全部难度同屏为 `曲名-全难度.mp4`，自选多个难度为 `曲名-里鬼+鬼.mp4` 等。曲名与画面中的标题一致；文件名不允许的字符替换成下划线。子目录及辅助文件名称保持原样。旧版 `video.mp4` 在正常导出的缓存命中时自动改名并更新 manifest，不重新编码；仅试算不会改名。

这一轮（R1.2）实际跑过的构建、测试、真实成片、判定与同步核对、速度，记在 [ACCEPTANCE-R1.md](ACCEPTANCE-R1.md)。


## R1.2 兼容性与可靠性

当前判定来源为 OurTaikoPlay `0ee79c11` + TJAParser v0.22.0（30 Hz AUTO 连打）。
根构建配置对应用及固定子模块均关闭提交号注入，避免文档提交改变解析器及其依赖方的 Build ID；代码和解析器源码变化仍会改变 ID。
同屏和指定难度组合默认 `song`，逐难度多P默认 `hits:top`；`--audio auto` 自动选择，显式音频优先。
GUI 默认自动模式，仍保留旧配置的显式音频。多P仅接受 MP4/H.264/AAC，提前拒绝 `--encoding none`。
R1.2 的 CourseVideo 使用静态背景。R1.3 沿用独立 Board，新增本地视频背景，不下载资源。

`--dry-run` 不创建或修改 `--out`，临时计划只存在于系统临时目录，stdout `@@plan` 事件携带完整汇总，
多P任务事件继续供 GUI 展示。旧版本会留下计划文件的行为已取消。
缓存检查视频及封面 SHA-256；FFmpeg 可执行文件 SHA-256/版本、实际编码器及参数影响生产身份。
FFprobe 身份与完整解码校验要求单独记录，变化时优先重新校验现有视频。
只修改合集/投稿文案不重编码；封面模板版本变化仅重做封面。已有 partial 投稿包补齐缺失难度即可 READY。
