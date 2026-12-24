# OurTaikoEdit

跨平台（Avalonia）太鼓谱面 IDE。第一版支持 TJA：左边写代码，右上是轨道预览，右下是可编辑的时间轴（参考 MiaCode 与 PeepoDrumKit）。解析用 [TJAParser](https://github.com/OurTaiko/TJAParser)——游戏与两站用的同一份解析器，所以编辑器里看到的就是游戏里玩到的。

## 构建与运行

仓库：<https://github.com/OurTaiko/OurTaikoEdit>（私有）。开 PR 时 `ci.yml` 跑全部测试（含 Headless UI 测试，截图作为构件上传）；推送 main 或 `v*` 标签时 `build.yml` 先跑同一份测试再打包发布（见下文「发布」）。


```bash
git submodule update --init
dotnet run --project src/OurTaikoEdit.App
dotnet test OurTaikoEdit.slnx
```

需要 .NET 10 SDK。UI 测试（`tests/OurTaikoEdit.UiTests`）用 Avalonia Headless + Skia 渲染真实窗口，截图存到 `$OURTAIKOEDIT_SCREENSHOTS`（默认在测试程序目录的 `screenshots/`）。

## 发布

`build.yml`（Build 工作流）照 OurTaikoPlay 的做法：

- 版本号是 `版本-提交数`（例如 `0.1.0-22`）。版本取 `Directory.Build.props` 的 `<Version>`，推 `vX.Y.Z` 标签时取标签。
- macOS（Apple Silicon，GitHub `macos-latest`）与 Windows（x64，Ubuntu 上交叉发布）都由 `build/package.sh` 自包含发布：macOS 拼成 `OurTaikoEdit.app`（`Info.plist`、图标、ad-hoc 签名，bundle id `org.ourtaiko.edit`），Windows 是带 `OurTaikoEdit.exe` 的文件夹；原生库的 `.pdb` 不带。
- 两个包都通过 RhythmHub 的 `upload-build` Action 上传到 S3 桶 `sparkbarry-public`（CDN `distrib.sparkbarry.com`），游戏 ID `OurTaikoEdit`：`main` 上线 nightly 频道（只留最新），`v*` 标签上线 stable 频道。仓库需要 Variable `AWS_ROLE_ARN` 与 Secret `RHYTHMHUB_SIGNING_KEY`，CI 角色要信任本仓库（见 sparkbarry/RhythmHub `docs/operations.md` §5）。
- 同时把 zip 发到 GitHub Release：`main` 覆盖 `nightly` 预发布，`v*` 标签建正式 Release。
- 网页版：任务 Build (Web) 装 `wasm-tools` 后由 `build/package-web.sh` 发布成静态网站（SDK 由 `global.json` 固定在 10.0.4xx；`WasmBuildNative` 必须开，否则运行时没有 IDBFS、页面停在启动），任务 Publish (Web) 再用 `build/publish-web.py` 照网页播放器（OurTaikoView_Web）的做法发到桶 `ourtaiko-public`（`https://distrib.ourtaiko.org`，国内镜像 `https://static.sakura-bot.cn/ourtaiko/`）：每个构建放进按文件哈希命名、永不修改的 `edit/<构建 id>/`（缓存一年，每个文件以 Brotli 副本上传、带 `Content-Encoding: br`，约 10 MB），全部经 CDN 逐字节核对后才替换清单 `edit-nightly.json`（main）或 `edit-stable.json`（`v*` 标签），清单的 `path` 是入口 `index.html`（它不压缩：OurTaikoNet 读它，在 https://net.ourtaiko.org/edit/ 上加 `<base>` 指向访客所在地区的构建目录后返回；页面在 net.ourtaiko.org，其余文件跨源从 CDN 取，所以 ffmpeg.wasm 的 worker 由 `ffmpeg-bridge.js` 取来做成 blob 启动）。旧构建不删。需要仓库变量 `OURTAIKO_PUBLIC_ROLE_ARN`（只能写 `edit/*` 和这两个清单的角色）；没有它这个任务只给出警告。

本地打包：

```bash
build/package.sh osx-arm64 dist/osx
```

## 网页版（`src/OurTaikoEdit.Browser`）

同一个应用（`OurTaikoEdit.App`）跑在 Avalonia.Browser（WebAssembly）上，功能与桌面版相同，换掉的只有依赖平台的部分：

| 桌面 | 网页 |
|---|---|
| 项目＝电脑上的文件夹 | 项目在浏览器自己的存储里：`main.js` 把 HOME（`/home/web_user`）挂到 IndexedDB（Emscripten IDBFS），定时与离开页面时写回；项目列表上有「导入 .zip」与每个项目的「下载」。「打开文件夹」只在能选文件夹的浏览器（Chromium）里出现，选中的文件夹被复制进来 |
| 对话框是窗口 | 对话框盖在页面上（`Views/Dialog.cs` 的 `OverlayDialogHost`；桌面用 `WindowDialogHost`，两者显示同一个 `Dialog` 控件） |
| 选中的文件就地读写 | 复制进 `/tmp/picked`（`BrowserFiles`），做出的文件（视频、转换结果、项目 zip）下载给用户（`IDialogService.OfferAsync`） |
| OpenAL 播放 | Web Audio（`wwwroot/audio.js`、`WebAudioPlayer`），歌曲与打击音都按 AudioContext 的时钟排 |
| ffmpeg 程序（转码） | ffmpeg.wasm（`ffmpeg-bridge.js`、`WasmFfmpeg`）：内核 @ffmpeg/core 0.12.10（约 31 MB，Brotli 后 7 MB）首次用到时从 `ourtaiko-public` 的 `edit/vendor/ffmpeg-core-0.12.10/` 取（从构建目录用相对路径，跟页面同一个来源：distrib 或国内镜像；`dotnet run` 时退回 distrib），加载器 `wwwroot/ffmpeg/` 两个小文件放在本站；Opus 用 ffmpeg 自带编码器、WebM 是 VP8（`TranscodeFormat.Wasm`） |
| ffmpeg 编码视频 | 浏览器的 H.264 编码器（WebCodecs，`video.js`、`WebCodecsSink`），ffmpeg.wasm 只负责配上 AAC 声音、封装 MP4；没有 x264 档位和「不编码」 |
| 背景视频（`BGMOVIE`）由 ffmpeg 解码 | 不播放（游玩场景保持舞台背景，回到编辑器时状态栏说明）；歌词照常显示 |
| 舞台背景从 distrib 下载到应用数据目录 | 同样的代码（下载到浏览器存储里的 HOME；distrib 对任何来源都允许跨域读取），**还没有在浏览器里实际跑过**；导出视频不带 |
| 系统的中日文字体 | 启动前取 Noto Sans SC（`ourtaiko-public` 的 `fonts/noto-sans-sc/a85815a/`，google/fonts 固定提交，Brotli 后 8.5 MB，取法同上）作回退字体（`CjkFont`） |
| Mods 文件夹 | 只有内置的 Mod（编进来的「谱面图片导入」） |

需要 .NET 的 `wasm-tools` 工作负载（`sudo dotnet workload install wasm-tools`）。网页版不在 `OurTaikoEdit.slnx` 里（跑测试的 CI 不装这个工作负载；构建网页版的任务自己装，见「发布」）。

```bash
dotnet run --project src/OurTaikoEdit.Browser                 # http://localhost:5280
dotnet publish src/OurTaikoEdit.Browser -c Release -o dist/web   # 静态网站：dist/web/wwwroot
build/package-web.sh dist/site                                 # 同上，只留网站（CI 用的这个）
```

发布用的是完全裁剪；`OurTaikoEdit.Core` 整个保留（界面文字的索引器与设置 JSON 靠反射）。压缩后的 WebAssembly 约 9 MB。

## 目录

```
build/package.sh         自包含发布并打成 .app（osx-arm64）或文件夹（win-x64），CI 与本地共用
build/package-web.sh     发布网页版的静态网站；build/publish-web.py 把它发到 ourtaiko-public（CI 用）
build/publish-web-vendor.py  手动运行一次：把字体、ffmpeg.wasm 内核及其源码放到 ourtaiko-public 永不修改的路径（只补缺，从不覆盖）
external/TJAParser/      子模块，指 TJAParser 的 tag（现在 v0.22.0）
src/OurTaikoEdit.Core/      项目模型、项目列表、谱面语言扩展点（IChartLanguage）与语言无关的分析模型，界面文字表（Localization）与设置（Settings），Mod 的接口与加载（Mods/）、导入器的接口（Importing/）
src/OurTaikoEdit.Tja/       TJA 语言：分析、诊断与补全都用 TJAParser 的编辑器接口（TjaDocument、TjaAnalysis、TjaCompletion），高亮（Tja.xshd），时间轴编辑转文本编辑
src/OurTaikoEdit.Audio/     歌曲音频：解码 OGG（NVorbis）／MP3（NLayer）／WAV，波形，OpenAL Soft 播放，游戏的 21 套打击音（HitSounds/）
src/OurTaikoEdit.Play/      游玩的判定与歌词文件的读取：OurTaikoPlay 的 PlaySession、真打计分、魂槽、分歧条件、LyricFile／LyricAss／LyricText／LyricTrack（Game/ 下原样拷贝，见 PROVENANCE.md；Unity.cs 与 GameStandIns.cs 顶替它们用到的 Unity 类型和游戏的日志、读文本）
src/OurTaikoEdit.App/       Avalonia 应用：Projects 与编辑两个场景，以及盖在编辑场景上的游玩场景；界面的颜色、图标与控件样式在 Theme/；`Media/` 是歌词与背景视频，`Stage/` 是游戏的舞台背景（otanim 读取、目录表、下载、各部件的行为）
src/OurTaikoEdit.Mods.ChartImage/  Mod「谱面图片导入」：从谱面图片新建项目（见下文「Mod」）
src/OurTaikoEdit.Mods.CourseVideo/ Mod「全难度同屏视频」：一首歌的所有难度同屏自动演奏的视频场景（见下文「Mod」）
src/OurTaikoEdit.Browser/   网页版的宿主（见上文「网页版」）：入口、浏览器存储、Web Audio、ffmpeg.wasm、WebCodecs、字体
tests/OurTaikoEdit.Tests/   语言与项目的单元测试
tests/OurTaikoEdit.UiTests/ Headless UI 测试与截图
tools/taiko_video/          批量出视频的 Python 脚本（只用标准库）：全难度同屏，或逐难度出片并生成 B 站多P投稿素材包（分P视频、封面、标题、简介、upload.json）；扫描、缓存键、续做、校验、配置窗口、音画同步测试
tools/ourtaikoplay-reference/ 用 OurTaikoPlay 仓库里的判定源码直接编译，逐难度对照视频报告里的成绩（不在 slnx 里）
```

## 项目

项目是一个文件夹：谱面文件、音频，以及 `ourtaikoedit.json`（`name`、`chartType`、`chart`、`created`、`lastBlock`）。应用在数据目录（macOS `~/Library/Application Support/OurTaikoEdit/projects.json`）里记录跟踪的项目文件夹。

- **New Project**：在所选位置建文件夹，按语言模板写谱面，可选把音频复制进来并写入 `WAVE:`。有 Mod 提供导入器时，对话框多一栏「起点」：选「空白谱面」之外的一项（例如「谱面图片」）就再选一个要读取的文件，谱面由它转成所选的谱面类型（只列出这个导入器能写的类型）；读不了时原因写在对话框里，对话框不关。
- **Open Folder**：有 `ourtaikoedit.json` 就读它；没有就取文件夹里第一个已知语言的谱面文件，生成一个。
- 从列表移除只是不再跟踪，文件不动。
- 2026-11-11 由 CharTaiko 改名：旧项目里的 `chartaiko.json` 在打开时改名为 `ourtaikoedit.json`；数据目录 `CharTaiko` 在应用第一次取数据目录时整体改名为 `OurTaikoEdit`（已有新目录时不动旧的）。

## 编辑场景

播放头在同一页内移动时，时间轴复用当前的波形、网格与音符绘制结果。代码区按当前路线查找播放位置；轨道预览和游玩场景会跳过整组都在画面外的普通滚动音符，含特殊滚动的组仍逐个计算位置。

- **代码**（AvaloniaEdit）：TJA 高亮；补全来自库的 `TjaCompletion`（头部、取值、指令、分歧条件、音符；输入时弹出，⌘/Ctrl+Space 手动）；诊断来自 `TjaDocument.Diagnostics`（解析器错误与警告 TJA1xxx／2xxx，加编辑器检查 TJA3xxx），画波浪线并列在 Problems 里，点击跳到行。解析出错后库会继续读，预览照常显示，但时间轴在该块有错误时拒绝编辑。
- **难度标签**：文件里每个 `#START` 块一个标签；光标进入哪个块就切到哪个。分歧里也一样：光标进入另一条路线（`#N`／`#E`／`#M`）的音符、指令或其间的空行，轨道预览右上角的 Route 就切到那条路线（当前路线在这个分歧上本来就落到它时不切）；分歧标记行与各路线共用的部分不改路线。什么都没写的小节（只有逗号）以它的逗号为位置：播放头走到这样的小节时光标与红框落在逗号上，光标放在逗号上时播放头到该小节开头。
- **新建难度**：难度标签后面的「＋」。对话框里选难度（只列谱面里还没有的：Easy／Normal／Hard／Oni／Edit）与星级，再选「继承自」哪个已有难度（默认是正在编辑的那个；也可以选「不继承」，得到四个空小节）以及继承什么：
  - 速度与小节：`#BPMCHANGE`、`#MEASURE`、`#DELAY`——决定每个小节落在什么时刻的指令，所以三个是一起的；
  - 分歧：`#BRANCHSTART`／`#N`／`#E`／`#M`／`#BRANCHEND`（连同 `#SECTION`、`#LEVELHOLD`），各路线都写出来；不继承分歧时，每个分歧只取普通路线（没写普通路线的取写在最前面的那条），成为各路线共用的小节；
  - Go-go time：`#GOGOSTART`、`#GOGOEND`。

  新难度写在文件最后（`COURSE:`、`LEVEL:`、空的 `BALLOON:`、`#START`…`#END`）：被继承难度的每个小节写成一个空小节（`,`），勾选的指令留在原来的位置；写在小节中间的指令靠补 `0` 保住位置，补得尽量少（十六个音符正中间的 `#BPMCHANGE` 写成 `0`、指令、`0,`）。音符、气球打数、`#SCROLL` 等其他指令和注释都不带过去。写完会读回核对：新难度没有错误，继承了速度时每个小节的起止时刻与原难度一致，否则拒绝。被继承的难度有错误时拒绝。一次修改，撤销一步恢复；完成后切到新难度。
- **轨道预览**：按 OurTaikoPlay 的轨道版式画（Nijiiro 1920 宽舞台按面板缩放：轨道 200 高、判定点在轨道左起 120、下方音符文字条），音符位置用 TJAParser 的 `NoteScroll`／`ScrollClockTimeline`（v0.11.0 起从游戏移入库，游戏、View_Web 与 OurTaikoEdit 共用），所以普通／BM／HB 滚动、`#SUDDEN`、连打作为刚体、`#JPOSSCROLL` 移动判定点都与游戏一致；小节线 3 宽（分歧起点 6 宽金色）；分歧决定后轨道按路线着色（玄人蓝、達人紫），go-go 时轨道变红，`#LANE_ALPHA` 调轨道透明度；音符下方显示音符文字（ドン、カッ、連打…ーっ!! 等，取自解析器的 `NoteMoji`）。音符、连打身体与尾巴、气球、音符文字都用游戏的贴图（`Assets/Game/`，取自 OurTaikoPlay，见其中的 PROVENANCE.md），按游戏的切片与摆法画（`Controls/GameSprites.cs`）；表情帧固定为第一帧（游戏里 50 连击后才随拍子换）。Ad-lib 游戏里不画，这里画淡圈方便找。点音符跳到代码。
- **时间轴**：每条路线一行（无分歧时一行），小节按 Grid（1/4–1/192，以 4/4 小节计）切分。
  - 音符工具：单击放置，连打／气球拖到终点，右键删除。
  - Select 工具（Q）：单击选中并在代码里定位，Shift 或 ⌘/Ctrl 单击加减选，空白处拖框选择；拖动选中的音符按网格整格移动（连打连同终点）；Delete 删除，Esc 取消选择，⌘/Ctrl+A 全选，⌘/Ctrl+C／X／V 复制、剪切、粘贴（粘贴到指针所在格，指针不在行上时到播放头）；←／→ 有选择时移动一格、没有时播放头走一格；有选择时按音符键（1–9、G、C、F）改种类（短音符之间、连打／气球之间）；右键菜单：删除、改为…、咚咔互换、剪切、复制、在此粘贴、全选。
  - 拖连打／气球的尾端（Select 下光标变为左右箭头）改长度。
  - Commands 行：块里的每条指令画成小刻度加标签（BPM 数值、×SCROLL、拍号、+DELAY、GO▸／◂GO、|off／|on，其余为指令名），另有 go-go 区间与开头的 BPM；拖动指令按网格移动（`#MEASURE` 只落在小节开头），双击改值，右键插入 `#BPMCHANGE`／`#SCROLL`／`#MEASURE`／`#DELAY`／`#GOGOSTART`／`#GOGOEND`／`#BARLINEOFF`／`#BARLINEON`，或改值、删除、在代码里显示附近的指令。
  - 分歧：每个 `#BRANCHSTART` 在各行上画一条紫色实线，线顶的旗标写着它的条件（如「分歧 p,60,85」）；条件的判定点（库的 `ChartBranch.DecisionTime`：分歧前最后一条小节线，连打／气球条件会等到那一小节里的连打结束）画虚线和「判定」旗标。单击旗标在代码里定位到 `#BRANCHSTART`，双击改条件，右键菜单有编辑、「在代码中显示」和「删除分歧（保留普通路线）」：删掉 `#BRANCHSTART`、路线标记行、其余路线的整段和 `#BRANCHEND`，普通路线写的内容原地留下、成为各路线共用的部分，气球打数列表（`BALLOON`／`BALLOONEXP`／`BALLOONMAS`）随之改写；整个操作是一次修改，撤销一步恢复。这个分歧没写普通路线时拒绝。新建分歧：在各行（Select 工具）或 Commands 行右键「在这一小节新建分歧…」，先在分歧条件对话框里填条件，然后把指针所在的那个小节（从第一个音符到逗号，连同写在里面的指令）包成 `#BRANCHSTART`／`#N`／`#E`／`#M`／`#BRANCHEND`，三条路线都是这个小节的原样，所以各路线演奏不变；气球打数列表随之补写；已经在分歧里的小节不能再建，结果读回来与原来不一致（例如有连打跨过小节两端）时拒绝；一次修改，撤销一步恢复。分歧条件对话框（新建与编辑共用）：下拉选条件种类（`p`、`pp`、`jp`、`d`、`jg`、`jb`、`r`、`rb`、`s`，各带说明），玄人、达人阈值各一个输入框，「只算大音符／大连打／彩球」（写成大写）与「阈值为上界（`l`）」两个勾选，底部显示写出来的样子；阈值不是数字时不能确定。移动分歧在代码里做。
  - 点或拖标尺跳转播放头；滚轮横移，⌘/Ctrl + 滚轮缩放；空格播放。
  - 对齐歌曲：把播放头放到歌曲里第一小节该开始的地方（听着播放停下，或对着波形点标尺），然后「把第一小节放到播放头处」——在标尺上右键（播放头先跳到右键的位置），或在各行（Select 工具）、Commands 行的右键菜单最后一项。它改写 `OFFSET`（没有就写在 `BPM:` 下一行），使第一小节从播放头的时刻开始，整张谱连同共用这个 `OFFSET` 的其他难度一起平移；数值取到毫秒；一次修改，撤销一步恢复。从谱面图片导入的谱面 `OFFSET` 是 0，就用它来对。
- **代码辅助**（都来自 TJAParser）：悬停提示（含该处诊断）、写指令参数时的参数提示、块／分歧／路线折叠、行尾的小节号·时刻·BPM 提示、右键菜单或 ⌘/Ctrl+. 的快速修复与重构（拆分／合并小节、气球打数写成内联），顶栏的格式化按钮（Shift+Alt+F，保证每块哈希不变）；轨道下方显示所选块的音符数、最大连击、时长、峰值密度与哈希；诊断消息可选英／中／日文（默认与界面相同）。
- **播放**：读 `WAVE:` 指定的音频（OGG、MP3、WAV），后台解码，时间轴行背后画波形；播放头跟随歌曲位置（`OFFSET` 已含在音符时刻里，所以波形与音符直接对齐），播放头在 0 之前或歌曲之后用时钟走；可调音量，顶栏的 `Hits` 按下时音符经过判定点播放游戏的打击音（设置里可在游戏的 21 套音色中选，默认「太鼓」；文件缺失时退回合成音）；播放头跟的是**听到的位置**：歌曲比播放头提前一个输出延迟播放。输出延迟＝系统报告的设备延迟（macOS 上向 Core Audio 取：设备延迟＋安全偏移＋缓冲＋流延迟，本机约 27 ms；其他系统取不到，算 0）＋设置里的「音频延迟微调」（−200–500 ms，无线耳机之类系统不知道的延迟在这里补）。打击音按歌曲自己的时间走（`HitPlayback`）：歌曲播放时，每个音符的打击音提前 60 ms 交给播放器，由 OpenAL Soft 的 `alSourcePlayAtTimeSOFT` 在歌曲的那一个采样上开始，所以和歌曲一起被听到，也就是在播放头经过音符的时候（做法同 OpenSekai、OurTaikoPlay 的「自动演奏音符音提前一个输出延迟」）。没有这个扩展时，退回到在最接近的混音块上开始。没有音频设备时退回无声时钟。代码里正在演奏的字符会被框出并跟随滚动。
- 撤销覆盖时间轴编辑（一次放置是一次撤销）。撤销（⌘/Ctrl+Z）、重做（⇧⌘Z、Ctrl+Shift+Z 或 ⌘/Ctrl+Y）、查找（⌘/Ctrl+F，顶栏的放大镜按钮；AvaloniaEdit 自带的搜索面板，可切到替换）在整个编辑场景都有效，焦点在时间轴或轨道上时也一样。读取时按 BOM、严格 UTF-8、再 Shift-JIS 的顺序判断编码，状态栏点编码可改用 Shift-JIS、GB18030、Big5、EUC-KR、UTF-16 重新读取；**保存一律写 UTF-8（无 BOM）**，因为游戏与两站只认 UTF-8——用其他编码读入的文件打开时就标为未保存，状态栏显示「SHIFT_JIS → UTF-8」。

## 游玩场景

播放按钮右边两个按钮：**从当前位置开始游玩**（F6）、**从开头开始游玩**（Shift+F6）。点了就进入游玩场景（`PlayView`＋`PlayStage`），它盖在编辑场景上面，编辑器原样留在下面（代码、撤销历史、歌曲都不动），Esc 回来。

- 画面照 OurTaikoPlay 的单人演奏场景（`Play.Single`）在 1920×1080 的画布上手画，等比缩放到窗口：背景、轨道、判定圈、魂槽（50 格、过关线、满槽彩虹与魂火）、鼓与四个鼓面闪光、连击、分数、良／可／不可、判定数面板、连打与气球计数、go-go 的轨道色与火焰、分歧的路线色与标签、飞向魂槽的音符；各元素的位置、切片、时长都取自游戏的场景与动画。素材在 `Assets/Game/play/`（来源见 `Assets/Game/PROVENANCE.md`）。没有画的：名牌、连击播报、go-go 烟花、彩球（按气球计数）、结束动画。
- 判定是游戏自己的（`OurTaikoEdit.Play`）：按课程的判定窗、咚咔分轨、真打计分、魂槽、按条件判定分歧。分歧缺 `#E`／`#M` 的谱面不判定，按编辑器当前的路线演奏。Tower、Dan 等课程游戏的魂槽不认，不能游玩（状态栏会说明）。
- **歌词**（`Controls/LyricsLayer.cs`，照游戏的 `LyricsView`）：谱面头部 `LYRICS:`（或 `LYRICFILE:`，逗号分隔可写几个）指的歌词文件在谱面旁边找，格式 `.lrc`（含增强 LRC 的字级时间）、`.srt`、`.vtt`、`.ass`／`.ssa`，读取用游戏自己的代码（`OurTaikoEdit.Play` 的 `LyricFile` 等；编码规则同游戏：BOM、UTF-8、Shift-JIS）。按音乐位置画在舞台最上面：ASS 的画布缩放到 1920×1080，保留样式的颜色、字号、斜体、下划线、描边、阴影、方框（BorderStyle 3）、对齐与边距、`\pos`／`\move`、`\fad`／`\fade`，`\k`／`\kf`／`\ko` 与字级时间的卡拉 OK 由次要色变主要色（`\kf` 与字级时间从左向右扫过）；同一位置的几行照 ASS 叠放。与游戏一样不画：别的字体、粗体、旋转、裁剪、`\t`、绘图；这里另外不画字距（`\fsp`）。字体是界面的字体，不是游戏的 Resource Han Rounded。
- **舞台背景**（`Stage/`、`Controls/StageRenderer.cs`，照游戏的 `StageView`）：背景是游戏的那一套，按谱面头部的 `SCENEPRESET:` 选（不分大小写，例如 `TOHO`、`MIKU`；只看谱面自己的头部，不找外层 box.def 的 `#SCENEPRESET`），没写或游戏里没有这个名字就每个部件各自从随机池里抽一套，每次进游玩都重新抽。七种部件都画，行为照游戏：头带与下方场景循环，过クリア线时クリア场景淡入（0.25 秒），连续 6 个不可头带变暗；舞者按魂槽上场（开场 3 人、过半第 4 人、クリア第 5 人；联动团领舞先上），跟着谱面的速度跳；台子画在舞者前面；魂槽满时出观众；每打中一下连打抛出一个连打特效（一帧最多一个）；有的预设在判定时冒出小人。素材是游戏发布在 `distrib.ourtaiko.org/stage/` 的原始 `.otanim`（目录表 `stage/bundle/2/catalog.json`、索引 `stage/otanim/index.json`，一共约 250 MB，一局用到十来个）：目录表和索引每次启动取一次并留一份在应用数据目录的 `stage/`，一局要用的文件在开始游玩时下载（4 个并行，核对大小与 SHA-256，按哈希命名、下过就不再下），进入游玩场景之前先把这一局的文件备齐：有要下载的就弹出进度对话框（已下载／共多少 MB），下完才进入，所以一进去就是带背景的；都在本机时不弹。在对话框里点取消就不等了，这一局画原来那张静态的祭典图；取不到时（离线且没下过、设置里关掉）也一样。`.otanim` 是带贴图的三角网格，Avalonia 自己的绘图接口画不了，所以这一层直接用 Skia 画（`DrawVertices`，经自定义绘制操作拿到 Avalonia 的画布）。与游戏不同的两点：游戏的背景按真实时间循环、暂停时也在动，这里跟游玩的时钟走，暂停就停；连打特效选哪一段、抛到哪里用固定的种子，所以同一局重来或导出视频时结果相同。有背景视频时不画舞台背景（与游戏相同）。
- **背景视频**（`Media/FfmpegMovie.cs`，照游戏的 `BackgroundMovieView`）：头部 `BGMOVIE:` 指的视频在谱面旁边找，`MOVIEOFFSET:` 是视频比音乐晚开始的秒数。有视频时舞台背景换成黑底加视频（按高度铺满、居中），视频开始前是黑的，结束后停在最后一帧，轨道背景（连同路线色与 go-go 色）变成半透明（设置里的不透明度，默认 40%，与谱面的 `#LANE_ALPHA` 相乘）。解码交给 **ffmpeg**（导出视频用的那个：设置里选的、应用下载的或系统里的；没有时不播放，回到编辑器时状态栏说明）：ffmpeg 从某一帧起把画面按原始 BGRA 写到标准输出，应用留 3 帧备用，每帧取时钟所在的那一帧（第 k 帧＝k÷帧率，全片一张网格）；暂停时不取帧，ffmpeg 就停在管道上；时钟往回走或一下子走远超过 2 秒就从新位置重启 ffmpeg。游玩时最多按 720 行、60 帧／秒解码。打不开的视频照常演奏，舞台背景照旧。
- 歌词、背景视频、游戏的舞台背景各有一个开关（设置 › 播放），关掉就不读文件、不下载。文件找不到、不是认识的歌词格式、没有 ffmpeg 时照常游玩，原因在回到编辑器后的状态栏里。
- 按键：D、K 咔，F、J 咚；空格暂停，R 重新开始，Tab 自动演奏，Esc 回编辑器。底部有同样的按钮。
- 从当前位置开始：从播放头前 2 秒起播，播放头之前的音符直接跳过（不判、不显示）；之前的分歧按编辑器当前的路线算，之后的照常判定。从开头开始：从第一个音符前 2 秒或歌曲开头（取较早的）起播。
- 时钟与编辑器的播放相同：歌曲听到的位置（已含设备延迟与设置里的微调）；自动演奏的打击音提前交给播放器，落在音符的采样上；自己打的鼓声在按下时立即播放。气球吹爆、彩球打破时各响一次游戏的音效（`src/OurTaikoEdit.Audio/Effects/`，取自 OurTaikoPlay；音量同打击音，关掉 Hits 时也不响）：自动演奏时与吹爆的那一下一起提前交给播放器，自己打时在吹爆的那一下播放。
- 谱面结束 2 秒后出结算卡片（分数、良／可／不可、连打数、最大连击、魂槽）。

## 导出预览视频

游玩按钮右边的摄像机按钮：把谱面的自动演奏导出成 MP4（`Export/VideoExport.cs`、`Views/ExportVideoDialog`）。

- 可选：分辨率（4K、1440p、1080p、900p、720p、480p 或自定义，宽高取偶数，64–7680）、帧率（24、25、30、50、60、120 或自定义 1–240）、从开头或从当前位置开始、编码、并行画帧（自动、1＝不并行、2…核数）、是否带击打音、保存位置、ffmpeg 的位置。上次的分辨率、帧率、编码与并行画帧记在设置里（`videoWidth`、`videoHeight`、`videoFps`、`videoEncoding`、`videoWorkers`＝0 为自动；手选的 ffmpeg 记在 `ffmpeg`）。
- 画面是游玩场景（`PlayStage`）的自动演奏，按视频自己的时钟逐帧画（第 k 帧＝起点＋k/帧率），不受屏幕刷新率影响；长度与游玩相同：从开始处前 2 秒到谱面结束后 2 秒。非 16:9 的尺寸两边补黑。
- 谱面的歌词与背景视频也在视频里（同样受设置里两个开关控制）：视频每一帧都等到背景视频对应的那一帧解码出来再画，按导出的高度解码（不超过原片），用导出所选的 ffmpeg；并行画帧时每份应用各自解码自己那一段（歌词文件的内容和视频路径随 `FrameRequest` 传过去）。网页版的视频只有歌词。
- 舞台背景也在视频里：导出前先选定这一局的背景并把文件下载好（同一个进度对话框），选定的结果（各部件的名字、文件在本机的路径）随 `FrameRequest` 传给画帧的子进程，各自从缓存读。网页版的视频用静态的祭典图（Web Worker 里没有这些文件）。
- 声音：先不画图把同一场演奏跑一遍，记下自动演奏的每个打击音（落在音符的歌曲时刻上，与游玩场景提前交给播放器的是同一套），再把歌曲（编辑器的音量）与打击音（设置里的击打音色与音量，小音符 0.7 倍）、气球吹爆与彩球打破的音效混成立体声。
- 编码交给 **ffmpeg**（不随应用打包）：在 PATH、`/opt/homebrew/bin`、`/usr/local/bin` 等处找，找不到要在对话框里指定。有 libx264 时用 H.264（CRF 18，速度档 x264 的 `ultrafast`…`veryslow` 可选，默认 `medium`；越快文件越大，画质相同），没有时用 MPEG-4（速度档不起作用）；音频 AAC 192k。选「不编码」时写成无压缩的 MOV（QuickTime 的未压缩 RGB 与 16 位 PCM，剪辑软件能直接读），扩展名随之改成 `.mov`，对话框会提示每分钟大约多少 GB（1080p60 约 22 GB）。导出时有进度窗口，可取消；取消或失败不留下文件。
- 画一帧与 ffmpeg 读上一帧同时进行（两块像素缓冲交替）；要编码时帧在应用里多核转成 YUV 4:2:0（BT.709，视频范围，`Export/Yuv420.cs`）再交给 ffmpeg，文件标明 BT.709。界面线程约每 15 ms 让出一次。macOS 上导出期间告诉系统这是用户在等的工作（`BusyActivity`），窗口不在前台也不被 App Nap 降速。
- 逐帧绘制在 `VideoFrames`：可以从任意一帧开始画（先只推进演奏到那一帧），画出的帧与一次画完的逐字节相同（测试 `FramesDrawnFromAnyFrameOnAreTheFramesDrawnInOneGo`）。
- **并行画帧**（两边同一个设置）：Avalonia 只能在界面线程上画，一个进程一个，所以要多核画帧就得有几份应用。`VideoExporter.DrawElsewhere` 由宿主设置：
  - 桌面 `Export/ProcessFrames.cs`：以 `--draw-frames` 再启动本程序几份（无窗口，Avalonia 无界面平台＋Skia），标准输入给谱面（`FrameRequest` 的 JSON）与「draw 起始 帧数」，标准输出回每帧的像素；本进程按每 4 帧一块分给空闲的子进程，按序交给 ffmpeg（YUV 转换照旧），最多领先子进程数×8 帧。
  - 网页 `ParallelFrames.cs`：几个 Web Worker（`frame-worker.js`，从 blob 起，以便应用文件来自 distrib／镜像时也能起）各自启动同一份 .NET，不跑 `Main`，在内存里画（`FrameWorker.cs`，CJK 字体由页面传过去）；页面（`video.js` 的 `parallel`）每 3 帧一块分给空闲的 Worker，按序交给 WebCodecs，最多领先 Worker 数×6 帧。
  - 数量（`VideoWorkers`）：「自动」＝核数减 2，最多 4，且按内存估算（每份约 150 MB＋每个 1080p 画面 110 MB，不超过内存的四分之一；网页按浏览器报的，没报按 1 GB），对话框里写出自动是几；也可手选 1（不并行）到核数。不到 2 就在本进程画。子进程／Worker 没能起来、还没交出一帧时，改回本进程画。
- **画什么**由视频场景决定（`Export/VideoScene.cs`：`IVideoScene` 打开一场 `IVideoShow`，它推进自己的时钟、给出要画的控件与打击音、最后写一段报告）。应用自带的是「游玩」（`play`，上面说的一个难度的自动演奏）；Mod 可以 `VideoScenes.Register` 加自己的，对话框多一栏「画面」。子进程画帧时按场景的 id 找回它（找不到就先加载 Mod）。
- 编码多一档「硬件」（默认）：依次试 `h264_nvenc`、`h264_videotoolbox`、`h264_amf`、`h264_qsv`，先用 ffmpeg 编 5 帧试过能用才用，都不行就用 x264 `medium`。
- **命令行**：`OurTaikoEdit --export-video <谱面.tja> --out <视频.mp4> [选项]`（`Export/VideoCli.cs`，选项见文件开头），不开窗口，同一套导出（含并行画帧）；标准输出每行一个 JSON 事件，`--report` 写出报告（版本与构建 id、各阶段耗时、CPU 与内存、场景的报告）；`--dry-run` 只跑一遍演奏不画图，`--draw-only` 画帧不编码（测速），`--stills 秒,秒` 存几张 PNG，`--info` 列出场景、编码器与版本。退出码 0 成功、1 失败、2 命令行不对。
- 本机（Apple M5，Release）2 分 12 秒的歌（the EmpErroR）1080p60：桌面 `medium` 约 42–48 秒、`veryfast` 约 38 秒；网页单线程约 208 秒，4 个 Worker 约 84 秒（画帧加编码 80 秒）。

## 界面

- **版式**：编辑场景最上面一条顶栏——左边是回到 Projects、项目名（有未保存的更改时带红点）与保存／撤销／重做／查找／格式化，中间是回到开头与播放，右边是音频状态、音量、`Hits` 与设置。下面左半是代码：难度是代码上方的标签页（圆点是难度色），底部一条 Problems（点它展开或收起问题列表，右边选谱面提示的语言）；右半上面是轨道预览（左上角是时刻、BPM、小节，谱面有分歧时右上角是 Route），下面是时间轴，时间轴上方一条是音符工具（按时间轴画音符的样子画，旁边是快捷键，名称在提示与工具条末尾）和 Grid。最下面是状态栏（文件、消息、光标位置、编码、谱面类型）。
- **颜色**：沿用 OurTaiko 网站的纸墨配色的深色一侧——暖色的近黑底、米色字，咚红（`#F65040`，白字用较深的 `#D83A2C`）给会动作的东西，咔青（`#68D0D7`）给焦点与选区，难度色与网站相同。都定义在 `src/OurTaikoEdit.App/Theme/Ui.cs`：`App.axaml` 把它们命名成资源（`PanelBrush`、`MutedBrush`…）并据此改写 Fluent 主题的调色板与各控件的资源；自己画的控件（轨道、时间轴、代码区的标记）直接用 `Ui`。新增界面颜色先加到 `Ui.cs`，不在视图里写色值（音符、go-go、轨道本身的颜色除外，它们跟游戏走，在 `ChartPalette` 与 `LaneView`）。
- **样式**：`Theme/Styles.axaml`——文字（`muted`、`faint`、`label`、`caption`、`section`、`h1`）、按钮（默认、`accent`、无边框的 `ghost`、方形的 `icon`、状态栏里的 `status`）、列表（`tabs`、`palette`、`cards`、`rows`）、对话框的页脚（`Border.footer`）。对话框都是「内容＋页脚里靠右的按钮」，`DialogService` 里用代码建的那几个也一样。
- **图标**：`Theme/Icons.axaml` 是 16 格上的线条路径（为本应用画的），由 `Controls/Icon` 按所在文字的颜色描出来，所以跟着按钮的悬停、按下变色。`Controls/NoteGlyph` 是工具条上的音符，`Controls/Logo` 是应用的标记（一个咚、后面一个咔）；`Assets/app.ico` 是这个标记放在深色圆角方块上，各尺寸由 `Logo` 离屏渲染后打包。
- 只有深色；浅色主题要把 `Ui` 的颜色做成随主题取值，还没做。

## 界面语言与设置

- 界面有英文、简体中文、日文，默认跟随系统语言（其他语言用英文）。文字表是 `src/OurTaikoEdit.Core/Localization/Strings.csv`（UTF-8 带 BOM，可直接用 Excel／Numbers 打开；列 `key,en,zh,ja` 按表头认，键以 `#` 开头的行是分节标题、空行忽略；含逗号、引号或换行的格按 CSV 规则加引号），编进 Core 程序集、启动时读入。单元测试检查每条都有三种语言、占位符一致，以及 XAML 和代码里写死的键都在表里。XAML 里写 `{l:T 键}`，切换语言即时生效；代码里用 `Loc.T`／`Loc.F`／`Loc.Plural`。
- 诊断、悬停说明、补全说明、参数提示、修复与重构的标题、轨道下方的摘要来自 TJAParser（v0.10.0 起三种语言），语言由设置里的「谱面提示的语言」决定（默认与界面相同）。
- 中日文字体：先找 PingFang SC／微软雅黑／Noto Sans CJK 等（界面为日文时先找 Hiragino／Yu Gothic），避免同一行里字重不一；顺序在启动时按界面语言定，切换语言后重启才换。
- 设置（Projects 场景右上的「设置」，或编辑场景顶栏最右的按钮）存在数据目录的 `settings.json`：界面语言、诊断消息语言、新项目的默认位置、代码字号、行尾提示、自动换行、打开项目时的网格、歌曲音量、打击音开关与音量、音频延迟微调（−200–500 ms，加在系统报告的设备延迟上）、关闭的 Mod；另记窗口大小。工具栏上改的音量与打击音开关也会存下来。文件读不了或数值越界时退回默认值。

### 时间轴编辑如何写回文本

代码是唯一的数据源：时间轴编辑先变成文本编辑，再由解析器重读。

- 落在已有字符格上就替换那一格；不在格上时把整小节每一格等分（`1020,` → `10002000,`），指令与换行原地不动；单小节最多 384 格。
- 放连打／气球会写 `8`，并清掉被它覆盖的音符；在连打中间放音符会被拒绝（否则连打提前结束）；删除或替换连打头时一并清掉它的 `8`。
- 气球数列表（`BALLOON`、`BALLOONNOR/EXP/MAS`）随气球的增删保持每个剩余气球的打数，新气球为 5；列表写在第一个 `COURSE:` 之前（各难度共用）时，给本难度另写一行而不改共用的。
- 多个音符的移动、粘贴、改种类是一次「先删后放」：同一位置上放置优先于删除，所以音符可以移到彼此原来的位置；新连打覆盖的旧音符会被清掉，但同一批放进来的音符若落在新连打中间则拒绝。
- 指令写在它生效的字符格前：该格在行首时另起一行写在上面，否则在该处断行；不在格上时先等分小节。`#MEASURE` 只能写在小节开头。删除指令时，指令独占一行就连行删掉。
- 移动指令是「删掉原行＋写到新位置」的一次修改。指令的生效时刻是它之后的第一格的时刻；写在分歧标记之前的算共通。
- 字符格的时刻按小节内的 BPM 与 `#DELAY` 逐格推算（有音符的格直接用音符时刻），所以小节中途变速时网格也对。
- 跨分歧边界的连打、`#MEASURE` 小节中途改变等情况请在代码里写。

## Mod

Mod 是放在自己程序集里的功能，只通过 `OurTaikoEdit.Core` 认识应用：程序集里有一个实现 `IMod` 的公开类，应用把 `IModHost` 交给它，它登记自己加的东西——谱面类型（`AddLanguage`）、新建项目的起点（`AddImporter`，`IChartImporter`）、自己的界面文字（`AddStrings`，与 `Strings.csv` 同样的 CSV，键以 Mod 自己的名字开头）。

- 一个 Mod 是一个文件夹：`mod.json`（`id`、`name`、`version`、`assembly`）和它的程序集。应用启动时先读自己旁边的 `Mods/`（随应用提供的），再读数据目录的 `Mods/`（用户自己放的，macOS `~/Library/Application Support/OurTaikoEdit/Mods/`）；同一个 `id` 先到的算数。Mod 用应用自己的 Core、TJAParser 与框架程序集，其余依赖从 Mod 的文件夹里找。
- 设置的「Mod」一节列出找到的 Mod，取消勾选即关闭（`settings.json` 的 `disabledMods`），下次启动生效；加载失败的 Mod 列出原因，应用照常运行。
- 随应用提供的 Mod 不被应用引用：`OurTaikoEdit.App.csproj` 里的 `ShippedMod` 项目引用只负责一起构建，并把程序集与 `mod.json` 放到输出与发布目录的 `Mods/<ModFolder>/`。新加一个随应用提供的 Mod 就在那里加一行。

### 谱面图片导入（`src/OurTaikoEdit.Mods.ChartImage`）

把一张谱面图片读回谱面：新建项目时「起点」选「谱面图片」、选 PNG，转成 TJA。读的是 wiki 上那种谱面图（灰色轨道、红蓝音符、5 像素高的点阵字）。版式、标签与网格的读法来自 [TJAAnalyzer](https://github.com/jack9966qk/TJAAnalyzer) 的 `offline-analysis/chart-image-decoder.ts`（MIT，见该目录的 `PROVENANCE.md`）；音符与连打的识别是这里重写的：

- 形状是量出来的：音符是一个圆盘（小 12 像素、大 16 像素宽，`Small`／`Big` 两张逐行的像素表）外加一圈环（半径 9／12）；连打是起点一个圆盘、终点一个圆盘、中间一条带；气球是带数字的头加一条带。
- 画的顺序是后打的先画，所以**先打的盖在上面**：每样东西的右端总是露着，左边可能被前一个音符的环盖住。于是一律从轨道中线上的右端找起。
- 音符：右端确定后只有「小」和「大」两种可能的位置，取那个「整个圆盘减去前面的东西盖住的部分，恰好等于图上像素」的；两种都说得通（露得太少）或都说不通就拒绝。
- 连打的起点：圆盘每一行的左端本应在固定的位置；凡是「左边那个像素没有被任何环碰到」的行都直接给出起点，这些行必须一致。所有行都被盖住时才交给网格，在盖住它的音符与上限之间只有一个格时采用，否则拒绝。

- 图是逐像素精确的：颜色与位置都按渲染器的原值比对，不做阈值或猜测。所以**只能读原始 PNG**，截图、缩放过的、另存为 JPEG 的都读不了。PNG 由 Mod 自己的 `Png.cs` 读（各种颜色类型与位深，不支持隔行扫描）。
- 读得到：小节与拍号（`#MEASURE`，由小节宽度得出）、咚咔与大音符、连打与大连打、气球及打数、BPM 与 `#BPMCHANGE`、`#SCROLL`、go-go 区间。每个小节取能容纳其中所有内容的最粗网格；落不到网格上、被遮住而无法确定的一律拒绝并说明原因，不挪到最近的位置。
- 图里没有的：`OFFSET`、难度与星级（写成 `COURSE:Oni`、`LEVEL:0`）、分歧条件（有分歧的图没有试过，解码器是按一行一条轨道写的）、标题（用项目名）、图上没画出的 BPM／SCROLL 小数位。导入后弹出的说明会列出这些，以及每格不到 4 像素、需要核对的小节。
- 写出的谱面交给目标谱面类型读回一遍，逐小节与解码结果比对，一致才交给新项目。
- 现在只会写 TJA，所以谱面类型一栏只有 TJA；别的谱面类型要在 `ChartImageImporter` 里加它的写法（`CanWrite` 与写出）。

### 全难度同屏视频（`src/OurTaikoEdit.Mods.CourseVideo`）

导出视频的一个场景（`all-courses`，对话框「画面」一栏的「全难度同屏」）：一首歌已有的单人难度，从上到下里鬼、鬼、困难、普通、简单，各占一条轨道，在同一条时间轴上同时由自动演奏打完，配歌曲本身。用于一次看完一首歌的所有谱面（第一批是 PJSK × 国行太鼓的合作曲）。

- **轨道**是游玩场景那条 1920×264 的轨道带原样等比缩小（不拉伸），竖着排在左边，右边 350 像素是信息栏（标题、副标题、BPM、时间与进度、各难度的星级与音符数；标题按界面语言取 `TITLEZH`／`TITLEJA`…）。五条时缩放 0.818，四条一样大、上下留空居中。保留：难度标识、鼓、连击、分数、音符与音符上的字、良／可／不可、连打与气球（含彩球）的计数、分歧的底色与路线、GOGO 的轨道与火焰；不画选歌、投币、3D 角色、舞者、名牌。前面板只盖轨道带的左端，轨道背景、空轨与信息栏每帧不变的部分预先画好。
- **每条轨道就是那个难度自己的一场游玩**：一份 `PlayViewModel`＋`PlaySession`（OurTaikoPlay 的判定，自动演奏），各自的计分、魂槽、连打、气球、彩球与分歧，互不相干；一帧里落下几个音符就判几个。所有难度共用视频的时钟：从最早开始的难度的第一个音符前 2 秒（不晚于歌曲开头）到最晚结束的难度结束后 2 秒，歌曲比谱面长时到歌曲结束（`end=song`，默认）。每个难度保留自己的 `OFFSET`。
- **场景参数**（`--scene-args`，`;` 分隔）：`courses=Oni,Hard` 只要这几个；`slots=five` 固定五条轨道，没有的难度是空轨（默认 `existing`，只排已有的）；`hits=top|none|<难度>` 击打音用哪个难度的（命令行加 `--hit-sounds` 才听得到，默认最上面那条）；`route=auto|normal|expert|master` 分歧按条件判（默认）或固定一条路线，`route.<难度>=` 单独指定；`end=song|chart`；`info=off` 不要信息栏。不认识的参数是错误，不忽略。
- **画不了原样的地方会说出来**，不会悄悄丢音符：报告的 `diagnostics` 与每个难度的 `diagnostics` 写出 `JPOSSCROLL`、复数 `SCROLL`（竖向移动）、实际移出轨道带的音符数（`OUT_OF_LANE`，轨道之间不裁剪，音符照画）、`BMSCROLL`／`HBSCROLL`、`SUDDEN`、负 `SCROLL`、只有两人谱（P1/P2）而没有单人谱的难度、没有音符的难度、TJAParser 的警告。
- 报告（`--report` 的 `show`）里每个难度有：分数、良／可／不可、连打数、最大连击、Ad-Lib、炸弹、魂槽与是否通关、走过的分歧、底分与极分线、各路线的音符数、谱面的内容哈希（`ChartHash`）。`tools/ourtaikoplay-reference` 用 OurTaikoPlay 自己的源码逐项对照这些成绩。
- Mod 引用了应用本身（场景要用应用的游玩场景与画图），所以不能像谱面图片导入那样做成 `ShippedMod`：它构建后把自己复制到应用输出目录的 `Mods/CourseVideo/`（`ShipCourseVideo=false` 关掉），`build/package.sh` 单独构建后放进发布目录。

- 只要一个难度（`courses=oni`）时，那条轨道按游戏原尺寸（1920×264）居中画一条，不缩放。读不了的难度只妨碍要显示它的视频：`courses=` 没选到它时，其余难度照常出。

批量出视频用 `tools/taiko_video/taiko_video.py`（见那里的 README）：`--per-course` 每个难度出一个视频，并把一首歌整理成可以直接手工投稿的文件夹（`upload-ready/<曲名>/`）。

## 扩展新的谱面格式

实现 `IChartLanguage`（分析、补全、高亮、`IChartEditing`），在 `App.OnFrameworkInitializationCompleted` 里 `ChartLanguages.Register`（或者做成 Mod，在 `IMod.Load` 里 `host.AddLanguage`），`ourtaikoedit.json` 的 `chartType` 用它的 `Id`。预览与时间轴读的是语言无关的 `ChartAnalysis`（`TaikoChart` + 小节／字符格的源码位置）。

## 许可

GPL-3.0-or-later（与 TJAParser 相同）。


### R1.3 视频场景与默认策略

当前解析器为 TJAParser v0.22.0，判定来源为 OurTaikoPlay `0ee79c11`，AUTO 连打为 30 Hz。
标准 `play` 场景支持歌词、BGMOVIE 与 SCENEPRESET 舞台资源，以及多进程传递。
CourseVideo 的 `all-courses` 场景沿用独立的单轨/多轨 Board，支持 AUTO、分歧、击打音和信息栏。
批量导出默认自动查找本地视频背景，保留原宽高比，忽略视频音轨，无视频时使用静态背景。
可用 `--background off` 关闭。单首指定、按 ID 匹配、偏移、轨道不透明度及 GUI 预览见
[视频导出说明](tools/taiko_video/README.md#r13-本地视频背景)。该场景不加载歌词或舞台舞者。

批量脚本未指定音频时：同屏（包括指定难度组合）仅 BGM，`--per-course` 默认 BGM 加当前难度击打音；
`--audio song|hits:top|mute` 显式选择优先。GUI 的自动模式遵循相同策略，旧配置显式选择保持原样。
`--per-course --encoding none` 会在参数阶段拒绝；标准预览仍支持无压缩 MOV。

真正的 `--dry-run` 将计划及临时报告放在系统临时目录，不创建或修改输出目录、持久缓存或投稿包；
计划通过 stdout 的 `@@` JSON 事件返回 GUI/调用者。视频/封面缓存检查内容 SHA-256、文件大小和校验状态；
FFmpeg 身份、实际编码器和编码参数纳入生产身份，FFprobe 单独更新优先重新校验，不重编码。
投稿包、READY/partial 语义及性能实测见 `tools/taiko_video/README.md` 与 `ACCEPTANCE-R1.md`。
