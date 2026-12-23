# OurTaikoEdit

太鼓谱面编辑器，用 TypeScript 写，同一份代码跑在浏览器（单独打开，或嵌在 net.ourtaiko.org 里）和桌面（Electron）上。支持 TJA：左边写代码，右上是轨道预览，右下是可编辑的时间轴（参考 MiaCode 与 PeepoDrumKit）。

- 代码编辑器是 [Monaco](https://microsoft.github.io/monaco-editor/)；轨道、试玩和导出视频用 [OTView](https://github.com/OurTaiko/OTView)。
- 读谱只有一份：[TJAParser-TypeScript](https://github.com/OurTaiko/TJAParser-TypeScript)，播放和编辑用的是同一个解析器，逐项和 C# 的 [TJAParser](https://github.com/OurTaiko/TJAParser)、旧版编辑器对照过。产品里没有 .NET。
- 0.1.x 是 Avalonia 写的旧版，在 `0cd38b5` 及以前的历史里。

## 开发

需要 Node 24 以上和 pnpm 12。

```bash
git submodule update --init
pnpm install
pnpm dev        # http://127.0.0.1:5290
pnpm check      # 类型检查
pnpm test
pnpm build      # 静态网站，在 dist/
```

桌面版：

```bash
pnpm desktop                                   # 构建并启动
pnpm package                                   # 打当前系统的安装包，在 release/
node desktop/smoke.mjs <打好的程序>             # 启动它走一遍（数据放在临时目录）
```

桌面版沿用旧版的数据目录（设置、项目列表）。窗口开沙箱，页面只能经 `desktop/preload.ts` 的接口读写项目列表里的文件夹；转码用的 ffmpeg 依次找设置里选的、应用下载的（签名清单）、系统里的。

各部分怎么分、有哪些规矩，见 [docs/DESIGN.md](docs/DESIGN.md)。`dev/*.html` 是单独试一个部分的页面（`dev/embed.html` 扮演网站那一侧）。

### 与 C# 对照

只在开发时用，需要 .NET 10 SDK，产物在 `reference/out`（不进仓库）；没有跑过时相应的测试跳过大样本，只比仓库里的小样本。

| 目录 | 对照什么 |
|---|---|
| `reference/editor` | 分析、诊断（三种语言）、补全、悬停、折叠、格式化等：C# TJAParser 与旧版的 `TjaLanguage` |
| `reference/editing` | 时间轴编辑写回的文本：旧版的 `TjaEditing`，随机操作 |
| `reference/chart-image` | 谱面图片导入：旧版的 Mod |

有意和旧版不同的地方：

- 紧挨分歧标记的指令按它写在哪里算路线（写在各路线之前的算共通，写在路线里的算那条路线），旧版会算到后一格的路线上。
- `[1][2]` 开头的谱面块、过细的速度或拍号单位会让 C# 的分析抛异常，这里给出诊断。

## 功能

- **项目**：一个项目是一个文件夹，`ourtaikoedit.json` 记名称、谱面类型、谱面文件、创建时间和上次打开的难度，与旧版相同。桌面版直接用电脑上的文件夹；浏览器里新建和导入的项目存在浏览器自己的存储（IndexedDB）里，可以下载成 .zip，Chromium 里还能打开电脑上的文件夹。可以从歌曲、.zip、.tja 或谱面图片新建，也可以直接拖进来。
- **代码**：着色、诊断、补全、悬停说明、参数提示、折叠、行尾提示（小节、时刻、BPM）、快速修复与重构（⌘/Ctrl+.）、格式化（Shift+Alt+F）、查找替换。其他编码的文件可以换编码重开，保存一律是不带 BOM 的 UTF-8。
- **时间轴**：分歧谱面每条路线一行；放置、框选、移动、拉伸、剪切复制粘贴、改种类；插入、移动、修改、删除指令；新建和修改分歧；把第一小节放到播放头。工具键 Q、1–7、9、G、C、F。
- **播放**：代码里的方框和光标跟着走。21 套打击音，音量可调。
- **试玩**：F6 从当前位置、Shift+F6 从开头。D、K 咔，F、J 咚，空格暂停，R 重来，Tab 自动演奏，Esc 返回。歌词（LRC、SRT、VTT、ASS）、背景视频（`BGMOVIE`）、背景图片（`BGIMAGE`）和按 `SCENEPRESET` 选的舞台，选哪个和游戏一样。
- **导出视频**：自动演奏的 MP4（浏览器自带的 H.264 编码），带歌词和背景。
- **转换音视频**：桌面用电脑上的 ffmpeg，浏览器用 ffmpeg.wasm。
- **没保存的内容**会留草稿，异常退出后再打开会问要不要恢复。
- 界面有英文、简体中文、日文。文字在 `src/i18n`。

## 时间轴编辑如何写回文本

代码是唯一的数据源：时间轴编辑先变成文本编辑，再由解析器重读。

- 落在已有字符格上就替换那一格；不在格上时把整小节每一格等分（`1020,` → `10002000,`），指令与换行原地不动；单小节最多 384 格。
- 放连打／气球会写 `8`，并清掉被它覆盖的音符；在连打中间放音符会被拒绝（否则连打提前结束）；删除或替换连打头时一并清掉它的 `8`。
- 气球数列表（`BALLOON`、`BALLOONNOR/EXP/MAS`）随气球的增删保持每个剩余气球的打数，新气球为 5；列表写在第一个 `COURSE:` 之前（各难度共用）时，给本难度另写一行而不改共用的。
- 多个音符的移动、粘贴、改种类是一次「先删后放」：同一位置上放置优先于删除，所以音符可以移到彼此原来的位置；新连打覆盖的旧音符会被清掉，但同一批放进来的音符若落在新连打中间则拒绝。
- 指令写在它生效的字符格前：该格在行首时另起一行写在上面，否则在该处断行；不在格上时先等分小节。`#MEASURE` 只能写在小节开头。删除指令时，指令独占一行就连行删掉。
- 移动指令是「删掉原行＋写到新位置」的一次修改。指令的生效时刻是它之后的第一格的时刻；写在分歧标记之前的算共通。
- 字符格的时刻按小节内的 BPM 与 `#DELAY` 逐格推算（有音符的格直接用音符时刻），所以小节中途变速时网格也对。
- 跨分歧边界的连打、`#MEASURE` 小节中途改变等情况请在代码里写。

## 嵌进网站

net.ourtaiko.org 在 `/edit/app/` 放一个 iframe（`?embed=1&lang=`），两边用 `postMessage` 通信，只认同源。协议在 [src/embed/protocol.ts](src/embed/protocol.ts)，网站那边是 OurTaikoNet 的 `web/src/kit/editor-frame.tsx`，**两边一起改并保持兼容**。页面由网站给，其余文件来自 CDN，所以脚本、Worker、字体的地址都要能跨域用。

试玩和导出视频里的小咚和名牌由网站画好交进来（同一文件里的 `FiguresPlace`），编辑器只转交给 OTView，自己不画；桌面版没有网站，所以没有这两样。

舞台和烟花由 OTView 从 `distrib.ourtaiko.org` 或大陆镜像 `static.sakura-bot.cn/ourtaiko/` 下载，地址在 [src/platform/distribution.ts](src/platform/distribution.ts)。先试哪个：网页版看编辑器自己的文件来自哪边，桌面版由主进程问网站。桌面版页面的内容安全策略只放行这两处。

## 发布

推 `main` 或 `v*` 标签时，`build.yml` 先跑 `ci.yml` 的检查，再打包发布。版本号是 `package.json` 的版本（标签则取标签）加提交数。

- macOS（arm64、x64）、Windows（x64）、Linux（AppImage）安装包发到 GitHub Release：`main` 覆盖 `nightly`，标签建正式版。
- macOS（arm64）和 Windows 同时上 RhythmHub（`main` 是 nightly 频道，标签是 stable）。需要 Variable `AWS_ROLE_ARN` 和 Secret `RHYTHMHUB_SIGNING_KEY`。
- 网页版由 `build/publish-web.py` 发到 `ourtaiko-public` 的 `edit/<构建 id>/`，再改 `edit-nightly.json` 或 `edit-stable.json`。net.ourtaiko.org 读的是 `edit-nightly.json`，所以**推 `main` 就会更新网站上的编辑器**。需要 Variable `OURTAIKO_PUBLIC_ROLE_ARN`。
- 安装包没有证书：macOS 只有 ad-hoc 签名，设了 `CSC_LINK` 等变量才正式签名。

## 许可

GPL-3.0-or-later。打击音与音效的来历见 `public/sounds/*/PROVENANCE.md`。
