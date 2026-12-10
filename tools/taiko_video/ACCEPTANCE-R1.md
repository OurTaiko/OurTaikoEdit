# OurTaikoEdit R1.2 合并前验收报告

2026-12-10，`feat/all-course`。本文替代旧 R1 报告，所有数字来自本轮本机运行。曲库、参考游戏 checkout、视频、截图、日志均未加入 Git。

## 代码与来源

- 验收代码 HEAD：`8f0d4a2e692f02e63244936a4ee602be4c617389`；本报告后续文档提交不改变程序集身份。
- 远端 feature 基线：`9a3015b87e7f02213373b32c6c12e5b8b192e045`。
- 已合并 main：`0cd38b53b9036e4771b98f7a4bebf105f2065ad4`，合并提交 `0bbe8e1`。完成前再次 fetch 并检查 main 是 HEAD 的祖先。
- TJAParser v0.22.0：`9a99b37d5701296e96e4dc370d82bea81893a025`。
- OurTaikoPlay：`0ee79c11fd7314ed48873c000b84849d50c213c8`，直接编译真实 checkout 的 Reference。13 个来源文件逐一核对；PlaySession 仅保留已标记的 `AutoLongHitTime` 本地扩展。
- AUTO 连打为 30 Hz；击打音调度的每次事件时间、数量与判定一致，专门的回归测试通过。

本轮提交（不改写共享历史）：

```text
8f0d4a2 fix(video): track cover font contents and verify toolchain cache changes
37cbb03 fix(video): update song totals as individual GUI parts finish
09169a7 docs(build): explain stable parser and renderer build identities
d51495c fix(build): keep pinned parser build IDs stable across documentation commits
f70c2a5 docs(video): document R1.2 judge, scene boundaries and cache policy
e259258 fix(video): harden production caches and restore mode-aware defaults
0bbe8e1 Merge origin/main into feat/all-course for R1.2 compatibility
0cd38b5 feat(play): the game's play backdrops, by the chart's SCENEPRESET
55d74d4 feat(play): the chart's lyrics and background movie, and the game's current judge
7731ab1 chore(parser): TJAParser v0.22.0; autoplay strikes drumrolls 30 times a second
0ff5660 chore(parser): TJAParser v0.20.0, hand-holding notes A and B
```

## 构建与自动化

Windows 10、Ryzen 5 7500F（6 核 12 线程）、32 GiB RAM、RTX 4060 Ti 8 GiB，NVIDIA 621.47，FFmpeg/FFprobe 8.0.1，Python 3.13.7，.NET SDK 10.0.400。

| 项目 | 通过 | 失败 | 跳过 |
|---|---:|---:|---:|
| Release build | 成功，0 错误 | 0 | 0 |
| OurTaikoEdit.Tests | 116 | 0 | 0 |
| OurTaikoEdit.UiTests（含实际联网舞台资源） | 128 | 0 | 0 |
| Python 全套（含真实 Mod/FFmpeg 成片） | 33 | 0 | 0 |
| 最后缓存/编码工具/音频/GUI 专项回归 | 15 | 0 | 0 |

clean build 有 12 个警告：7 个现有 Avalonia Bitmap.Save 过时提示（CS0618），5 个测试取消令牌提示（xUnit1051）。未隐藏警告。日志：`parser-id-fix-build.log`、`dotnet-final.log`、`python-final.log`、`targeted-final-tests.log`、`test-results/*.trx`。

执行：

```powershell
dotnet build OurTaikoEdit.slnx -c Release
dotnet test OurTaikoEdit.slnx -c Release --no-build
python -W error::ResourceWarning -m unittest discover -s tools/taiko_video -v
```

CI 配置为 Ubuntu + .NET 10 + Python 3.12 + FFmpeg/FFprobe + Noto CJK + Xvfb。先断言 Release 应用及 `all-courses` Mod 真正可用，再执行 Python 真实集成测试；Tk 窗口测试在 Xvfb 下运行。TRX、截图、Python 日志上传为 CI artifact。联网舞台测试保留 main 的显式 opt-in 边界，本机已启用并实际通过。CI 运行结果以 Draft PR 的 Checks 为准；本轮只运行 CI，不触发 Build/Release。

## 场景与兼容性

标准 Play 保留歌词、BGMOVIE、SCENEPRESET、舞台、媒体生命周期及多进程 FrameRequest 传递；CourseVideo 保留独立多轨/单轨 Board、AUTO、路线、每轨独立判定与击打音。CourseVideo 不包含歌词、背景电影或舞者，也不会准备/下载 Play 的舞台资源。

FrameRequest 的 Scene、SceneArgs、SongSeconds、Language、Yuv、Media、Stage 均保留。测试覆盖标准 Play 媒体/舞台真实渲染、CourseVideo 与共用 VideoExporter 的隔离、序列化恢复、单/多进程逐像素对比。AppSettings 的 PlayLyrics、PlayMovie、PlayStage、MovieLaneOpacity 与硬件编码和 Worker 配置同时保留。ChartStatistics 保持删除。

CLI 与 GUI 自动音频一致：同屏/组合默认 song；逐难度默认 hits:top；显式 song、hits:top、mute 和旧配置优先。多P提前拒绝 encoding none；标准 Play 仍可导出无压缩 MOV。真正 dry-run 使用临时目录，输出目录不存在或原有文件 SHA/mtime 不变；GUI 接收歌曲与难度计划，并明确提示输出未修改。

## 真实成片与投稿包

最终生产批次共 **7 首、29 个分P、7 个 READY 投稿包**。另保留 GUI 续跑 4 个、benchmark 2 个、同步 2 个，共 8 个专项视频；不把它们计入 29 个投稿成片。

全为 1920×1080、60 FPS、H.264/yuv420p、AAC 48 kHz。逐P只显示当前难度完整 1920×264 轨道（原尺寸居中），信息栏关闭，当前难度自己的击打音。ffprobe 核对帧数、CFR 时间戳、音视频时长、流信息，ffmpeg -xerror 完整解码通过。每个 manifest/state 均记录实际编码器、FFmpeg SHA/版本/路径/参数及 FFprobe 验证身份，报告与实际 h264_nvenc 一致。

| 歌曲 | 分P | 每P时长 | 整首全流程耗时 | 渲染倍率 | 全流程倍率 | 投稿包 |
|---|---:|---:|---:|---:|---:|---|
| !!!カオスタイム!!! | 4 | 121.23 s | 90.9 s | 6.62× | 5.34× | READY |
| 1・2・さんしのでドンドカッカッ！ | 5 | 130.78 s | 122.6 s | 6.49× | 5.33× | READY |
| CR詠ZY | 4 | 106.32 s | 80.7 s | 6.49× | 5.27× | READY |
| てらてら | 4 | 136.57 s | 103.1 s | 6.43× | 5.30× | READY |
| トンデモワンダーズ | 4 | 126.97 s | 96.8 s | 6.58× | 5.25× | READY |
| バグ | 4 | 128.50–129.18 s | 97.5 s | 6.49× | 5.29× | READY |
| モア！ジャンプ！モア！ | 4 | 126.40 s | 94.0 s | 6.62× | 5.38× | READY |

渲染倍率＝所有分P片长合计 / 应用 timings.total 合计；全流程倍率＝所有分P片长合计 / 歌曲总耗时（含计划、校验、封面、文案）。每P耗时、倍率、文件大小与 SHA 另存 `per-part-results.csv`，不把缓存命中速度当渲染速度。

投稿包位于 `baseline/upload-ready/<曲名>`、`pjsk/upload-ready/<曲名>`：每歌一张含完整标题的封面；parts 按简单→普通→困难→鬼→里鬼；固定总标题；分P标题为曲名-难度；恰好四标签；简介不含成绩、Hash 或内部工具信息；upload.json 与实际文件对应，coverage 无缺失。PJSK 全部五首均已完成。

原始 TJA/音频共 14 个文件最终 SHA 不变，见 `sources-before.json`、`sources-unchanged.json`。四/五难度截图为 `screenshot-4courses-single.png`、`screenshot-5courses-single.png`；各首 `cover.png` 是实际多轨画面背景加标题的歌曲级封面。图片与视频只留在独立验收目录，不入库。

## 游戏判定核对

真实四难度、五难度（含分歧）和五首 PJSK：29 份成片报告全部 SAME。另对真实五难度、CourseVideo 综合谱、含 A/B 的独立副本分别核对 auto/normal/expert/master。

共 19 次 Reference 调用、89 个难度比较，每个比较 16 项：routeNotes、baseScore、kiwami、score、good/ok/bad、rolls、combo/maxCombo、adLibGood/adLibOk、minesHit、gaugePercent、clear、branches，全部 SAME。综合谱另覆盖 OFFSET、BPMCHANGE、DELAY、特殊滚动、长连打、气球、Kusudama、密集音符；A/B 副本与原始素材分开。证据：`reference-*.log`、`route-reference-*.log`、`AB-*.log`、`reference-summary.json`。

## 音画同步

两段 3 分钟、1080p60 的专项视频逐样本读声音起点、逐帧读鼓亮起，87 个事件全部配对，零缺失。

| 声音 | 配对 | 画面减声音 | 整段拟合漂移 | 结果 |
|---|---:|---:|---:|---|
| song | 87/87 | -0.042–16.625 ms | -0.721 ms | 通过 |
| hits | 87/87 | -0.396–16.271 ms | -0.721 ms | 通过 |

60 FPS 一帧约 16.667 ms，两组均 ≤ 一帧、无累积漂移。`sync-song/av-sync.json`、`sync-hits/av-sync.json` 保留全部配对。负的不足 0.4 ms 来自声音攻击起点，不是半帧/一帧错位。

## 性能与资源

测速时未检测到独立游戏或模拟器进程；保留远程连接、浏览器等后台，未改 UU 启动项或重启。所有规格、CQ18 和完整解码校验均保留。四个并行画帧 Worker。

| 布局 | 模式 | 帧数 | 应用总耗时 | 实时倍率 | 编码器 |
|---|---|---:|---:|---:|---|
| five | draw-only | 7847 | 22.26 s | 5.88× | none (frames thrown away) |
| five | video | 7847 | 24.34 s | 5.37× | h264_nvenc |
| single | draw-only | 7847 | 15.95 s | 8.20× | none (frames thrown away) |
| single | video | 7847 | 20.85 s | 6.27× | h264_nvenc |

Owner 的约 5× 五轨、7× 单轨是参考值，并非同机同负载保证。五轨达到该参考；单轨 6.27× 比约 7× 低约 10.4%。单轨 draw-only 为 8.20×，NVENC 采样峰值 100%，差别主要指向编码与帧传输开销；未通过降低画质或跳过验证提速。benchmark 的成片另经完整校验。

每秒采样；CPU 是全机 12 线程归一化占用，GPU 为整卡占用/独立 NVENC 占用，内存是本次 Python→应用→Worker→FFmpeg 进程树 RSS 同时合计峰值，不等同应用单进程峰值：

| 批次 | CPU平均/峰值 | GPU平均/峰值 | NVENC平均/峰值 | 显存峰值 | 进程树内存峰值 |
|---|---:|---:|---:|---:|---:|
| baseline-real | 66.4/98.4% | 35.4/61% | 66.8/99% | 1619 MiB | 3.19 GiB |
| pjsk-real | 63.4/98.9% | 36.8/50% | 68.7/100% | 1656 MiB | 3.17 GiB |
| benchmark-five | 61.7/88.8% | 32.8/47% | 40.2/99% | 1589 MiB | 3.48 GiB |
| benchmark-single | 51.7/89.9% | 14.8/33% | 52.8/100% | 1579 MiB | 3.49 GiB |

逐秒样本及命令见 `steps.json`，各应用报告另有主进程/Worker/编码器 CPU 秒数与各自峰值。资源数据包含验证阶段，不把 GPU utilization 误作 NVENC utilization。

## 缓存、续跑与 GUI

- 重跑 29 个视频的 SHA-256、mtime 均不变；baseline 续跑 5.32 s，PJSK 续跑 11.72 s，全部 up to date。
- 同字节数修改视频、封面：分别只重做受损视频/封面；新 FFprobe 身份只重新验证，不重编码；新 FFmpeg 身份使视频重导；同名封面字体内容变化只影响封面。
- 单难度谱变只重做它；OFFSET 变全部受影响难度重做；合集/文案变化不重编码；封面模板变化只重做封面；缺失难度 partial/补齐 ready，分P编号保持完整歌曲顺序。
- 本轮 clean build 暴露并修复：原来解析器项目仍注入父仓库提交号。根 props 现在对固定子模块也设置 EnableSourceControlManagerQueries=false。文档提交后 clean build ID 完全相同；临时将实际 NVENC CQ18 改 CQ19 后应用 ID 改变；恢复源码再 clean build 恢复原 ID。临时改动未提交。证据 `build-id-proof.json`。
- 只替换解析器 Build ID 的对照可改变缓存键，见 `parser-cache-proof.json`；修正解析器身份后本轮真实批次重新出片，再证明稳定续跑。
- GUI 人工验证三模式、自动声音、难度选择、计划、合集恢复、实时进度、停止、子进程清理、重启续跑、READY、打开输出目录。停止时已完成 P01 保留，恢复仅补三P，旧视频 SHA/mtime 不变；证据 `gui-stop-proof.json`、`gui-resume-proof.json`。旧配置、同名歌曲、部分失败等由真实集成和窗口回归覆盖。

## 本轮问题与处理、合并边界

1. 合并双方构造参数、FrameRequest 和媒体生命周期冲突：三方整合，标准 Play 与 CourseVideo 回归通过。
2. 全局 hits:top 改变旧同屏行为：改为模式自动默认，显式与旧配置保留。
3. 等字节数损坏命中缓存、工具身份缺失：加入 SHA、验证状态、实际生产/验证身份。设备在计划后变化导致编码器不一致时拒绝发布该文件，重跑会重新探测；硬件不可用的常规探测回退到 x264。
4. dry-run 污染输出：改为临时计划，原目录不变；GUI 提示及同屏难度计划同步修正。
5. 文档提交间接改变解析器及所有依赖方 ID：将稳定设置作用于解析器项目，clean-build 对照通过。
6. GUI 完成单个分P后歌曲计数仍是0：按已完成难度实时统计，人工观察 3/4→4/4 READY。

没有剩余功能性阻塞。性能只承诺上述本机测量，其他 GPU、驱动或系统需各自验证。CourseVideo 的媒体/舞者边界保持原设计；不实现自动上传、登录或 Cookie 管理。合并由 Owner Review 决定，本轮不自行合并、不发布、不部署。

全部本机证据：`E:\太鼓达人\OurTaikoEdit-r12-acceptance`。远端 CI 结论和 Draft 状态在 PR Checks 中核实；任何失败都不能用本机数字替代。
