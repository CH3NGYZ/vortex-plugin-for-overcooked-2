# Vortex plugin for Overcooked! 2

为 Vortex 提供《胡闹厨房 2》（Overcooked! 2）的游戏发现和 MOD ZIP 结构识别，并把各类包安装到对应位置。

## 手动加载

1. 完全退出 Vortex。
2. 将本仓库的整个 `game-overcooked2` 文件夹复制到 `%APPDATA%\Vortex\plugins\`。
3. 确认最终结构如下，文件夹层级只出现一次。

   ```text
   %APPDATA%\Vortex\plugins\game-overcooked2\
   ├── bepinex.js
   ├── gameart.png
   ├── index.js
   ├── info.json
   └── installers.js
   ```

4. 启动 Vortex，在 Extensions 中确认 `Overcooked 2` 已启用。若切换了启用状态，按界面提示重启。
5. 在 Games 中搜索 `Overcooked 2` 并选择 Manage。Steam 自动发现使用 App ID `728880`。自动发现失败时，使用游戏菜单中的手动定位功能，选择包含 `Overcooked2.exe` 和 `Overcooked2_Data\globalgamemanagers` 的游戏根目录。
6. 在该游戏下导入自己的插件或地图归档，安装、启用后执行 Deploy Mods。通过禁用并再次部署验证移除行为。

运行文件直接使用 CommonJS JavaScript。手动加载时复制上述五个文件即可；开发验证使用 Node.js，无需安装 npm 依赖或执行构建。

## 标识与本机核对

| 字段 | 值 | 用途 |
| --- | --- | --- |
| 游戏注册 ID / Nexus domain | `overcooked2` | Vortex 游戏与安装器范围 |
| Steam App ID | `728880` | Steam 自动发现、启动环境与商店详情 |
| `info.json.gameId` | `5891`，JSON 数字 | Nexus 游戏条目 |
| 扩展 ID | `game-overcooked2` | 本地扩展身份 |

本次按已安装的 **Vortex 2.12.0** 核对了 `@nexusmods/vortex-api`、`registerGame`、`registerInstaller`、`GameStoreHelper.findByAppId`、扩展加载器与 manifest 解析器。Steam 本地 `appmanifest_728880.acf` 与实际游戏目录确认了上述必要文件。必要文件检查针对 Windows 游戏布局，BepInEx 与地图依赖检查在选择游戏之后进行。

## 依赖

- **BepInEx 框架**负责加载游戏插件。扩展从 [Nexus Mods 上的 BepInEx 文件列表](https://www.nexusmods.com/site/mods/115?tab=files) 筛选 Windows x86 的 `5.4.x` 正式版。不会在后台下载或捆绑框架。
- Overcooked! 2 本机 `Overcooked2.exe` 的 PE Machine 是 `0x014C`，必须使用 Windows x86（32 位）包，不使用 x64 或 BepInEx 6。
- 框架包必须包含根部 `.doorstop_version`、`winhttp.dll`、`doorstop_config.ini`、`BepInEx/core/BepInEx.dll` 与 `BepInEx/core/BepInEx.Preloader.dll`。安装时会检查 Windows hook、core assembly 和 Preloader 的 PE Machine，非 x86 或缺少启动文件的 loader 包会被拒绝。
- **普通插件、街机 MOD 和 Mod Settings 面板**都应各自作为独立 MOD 管理；如果它们以 BepInEx 插件包发布，就分别解压到各自的 `BepInEx plugin` MOD 目录，部署到 `BepInEx/plugins`。不要把这些 MOD 合并进游戏扩展。
- **自定义地图**同样作为独立地图 MOD 管理。若具体地图依赖 DIYLevel，应在该地图的 Nexus Requirements 声明该依赖，而不是让扩展对所有游戏显示全局提醒。
- **DIYLevel 本体**是单独的 MOD，不是扩展自身要装的依赖。地图包若需要它，应由该地图的 Nexus MOD 页明确声明 Requirement（或由用户单独安装）；仅仅开始管理游戏时不提醒安装 DIYLevel。其完整安装目录应为 `BepInEx/plugins/OC2DIYLevel`，其中至少包含 `OC2DIYLevel.dll` 与作者提供的 `common` 资源。
- **地图集**只提供关卡内容，作为独立的 `DIYLevel map set` MOD 部署到 `BepInEx/plugins/OC2DIYLevel/levels/<地图集名>`。

### BepInEx 首次安装与更新提示

1. 发现游戏根目录缺少有效的 x86 框架时，扩展会查询 Nexus 上该 MOD 的文件；筛选架构明确为 Windows x86、分类可下载且版本为 `5.4.x` 的文件。
2. 提示中的 **Download with Vortex** 按钮打开该文件的 Nexus **Mod Manager Download** 页面（链接含 `&nmm=1`）。按网页提示确认下载；Nexus 会把下载交给已关联 Nexus 链接的 Vortex，而不是保存到浏览器。
3. 下载后确认它作为独立的 `BepInEx framework` MOD 安装到 `Overcooked 2`。启用并执行 Deploy Mods；`winhttp.dll`、`.doorstop_version` 和 `doorstop_config.ini` 会部署到 `Overcooked2.exe` 同级，`BepInEx` 目录也会部署在游戏根目录。
4. 检查到已部署且归属于 Vortex 管理的框架之后，才按 MOD 版本号比较 Nexus x86 5.4.x 最新文件。发现较新版本只显示提示，不自动下载、不替换 MOD；在 Nexus 页面选择下载后由用户检查并更新。
5. 启动游戏一次，确认生成 `BepInEx/LogOutput.log`。

如果查不到符合条件的 Nexus 文件，缺失提示会提供已知的 x86 文件 `11579` 作为备用，不标为最新版。手动安装或无法确认版本的框架不会收到新版通知。

框架内容不嵌入扩展，版本兼容性及更新后实际加载仍需在游戏中验证。[BepInEx Nexus Mods 文件列表](https://www.nexusmods.com/site/mods/115?tab=files) · [BepInEx 安装说明](https://docs.bepinex.dev/articles/user_guide/installation/index.html)

Vortex API 方案把 `queryModPath` 设为游戏根目录 `.`，每个安装器返回完整的相对目标路径，并通过 `setmodtype` 区分框架、插件和地图。Vortex 官方 `modtype-bepinex` 扩展使用同样的根目录安装器与独立 mod type 模式。游戏扩展不安装或提醒缺失的 MOD，也不创建部署目录；实际导入 ZIP 时才根据包结构选择独立 MOD 类型和部署路径。BepInEx、DIYLevel、普通插件和地图内容都分别作为独立 MOD；BepInEx 首装/更新提醒仅在此前明确约定的情况下出现。DIYLevel 不作为全局前置条件，应在依赖它的具体地图 Nexus MOD 条目上声明。检查依据是文件存在性和框架 PE 架构，实际版本兼容性与加载结果仍需游戏内验证。地图检测参考 MOD 管理器的 `info` / `info_` 布局，并保留 DIYLevel 0.10/0.11 对 `info.bundle` 等文件名的兼容。自动地图测试使用合成文件。

## 支持的包结构

### BepInEx 框架

直接导入官方 `BepInEx_win_x86_5.4.23.5.zip`。当前 release 的实际根部结构如下。

```text
.doorstop_version
winhttp.dll
doorstop_config.ini
BepInEx/core/BepInEx.dll
BepInEx/core/BepInEx.Preloader.dll
```

框架安装器保留这些文件的完整相对结构，将 `winhttp.dll` 与 `BepInEx` 目录放在 `Overcooked2.exe` 同级，并把框架登记为单独的 `BepInEx framework` MOD。缺失时可从 Nexus 页面发起 Vortex 下载，但扩展不会在后台静默下载、安装或替换框架。

### BepInEx 插件

下列路径均以游戏根目录为部署起点。

| 归档中的文件 | 部署后的文件 |
| --- | --- |
| `MyMod.dll` | `BepInEx/plugins/MyMod.dll` |
| `MyMod/MyMod.dll` 及其子目录资源 | `BepInEx/plugins/MyMod/MyMod.dll` 及同目录资源 |
| `plugins/MyMod/MyMod.dll` | `BepInEx/plugins/MyMod/MyMod.dll` |
| `BepInEx/plugins/MyMod/MyMod.dll` | `BepInEx/plugins/MyMod/MyMod.dll` |
| `Release/BepInEx/plugins/MyMod/MyMod.dll` | `BepInEx/plugins/MyMod/MyMod.dll` |
| `WeekendTools.zip` 根部的 `Tools.dll` 和 `assets/data.json` | `BepInEx/plugins/WeekendTools/Tools.dll` 和 `BepInEx/plugins/WeekendTools/assets/data.json` |
| `OC2DIYLevel/OC2DIYLevel.dll` 与 `OC2DIYLevel/common` | `BepInEx/plugins/OC2DIYLevel/`，作为独立插件安装 |

安装器根据 ZIP 的内容决定目标；地图 ZIP 的原始文件名用于给根部散装地图分配稳定目录名。只含根部 DLL 的包直接部署到 `BepInEx/plugins`；单一普通目录按原层级保留；有不同顶层目录或 DLL 与散装资源混放时，用归档名创建独立子目录，保留其中的相对路径。说明文档不参与布局判定。

带 `plugins/` 或 `BepInEx/plugins/` 部署前缀的包只复制该前缀内的内容，不重复套目录；外层说明文档与系统打包杂项不影响识别。混合多个部署根、包含 `BepInEx/config` 或 `patchers` 的非框架包会被拒绝，不会只部署其中一部分。DLL 检测用于选择安装方式，不验证插件的 BepInEx 元数据；请确认 MOD 的来源及适用游戏。

Custom Map 允许和其专用 DLL 放在同一个 ZIP 中。除 DIYLevel 本体外，只要包内能识别出单一地图目录，同时包含 DLL，就按“地图 + 插件”整体安装：地图目录名作为 `<地图名>`，地图目录内文件去掉这一层包装，ZIP 中位于地图目录之外的 DLL 和其他资源保持原相对路径，一并部署到 `BepInEx/plugins/OC2DIYLevel/levels/<地图名>/`。例如 `BlameTheKeyboard.dll` 加 `keyboard_1.0.0/info_twin_wok` 会分别部署为 `levels/keyboard_1.0.0/BlameTheKeyboard.dll` 与 `levels/keyboard_1.0.0/info_twin_wok`。DIYLevel 本体 MOD 自己的 `OC2DIYLevel.dll + OC2DIYLevel/levels/...` ZIP 仍按独立插件原结构安装，不套入某个地图目录。一个 DLL 包同时混入多个地图根时仍会拒绝，避免无法判断 DLL 应归属哪个地图。

### 纯地图 ZIP

DIYLevel 纯地图包的发布格式是：地图文件平铺在 ZIP 根目录，**不要额外套一个文件夹**。`info*` 的 AssetBundle 和关卡内容 bundle 同级；地图 ZIP 文件名就是地图集稳定目录名。

```text
test_level.zip
├── info_test_level
├── s_test_level
├── s_test_level_2
├── s_test_level_3
├── s_test_level_4
└── s_test_level_5

# Vortex 安装目标
BepInEx/plugins/OC2DIYLevel/levels/test_level/<上述全部六个文件>
```

纯地图 ZIP 不含 DLL，也不携带 DIYLevel 本体。测试地图应发布为 `test_level.zip`，老游戏移植地图应发布为 `oc1_story.zip`；分别安装成两个独立的地图 MOD。ZIP 根目录只有 `info*` 和同级内容文件时，扩展从原始 ZIP 文件名取 `<地图名>`。ZIP 里包一层 `test_level/` 也可识别，但优先按根目录平铺制作，避免重复目录；内容会被放入同样的稳定地图目录。

只含 `information`、README 等普通文件的 ZIP 不会识别为地图。确认布局后扩展验证每个 `info*` 文件的 Unity AssetBundle 签名。一个纯地图包可有多个根部内容 bundle；不同 `info*` 子目录会成为不同地图根。但**地图与 DLL 混装时只支持唯一一个地图根**，否则拒绝，需拆包。

### DIYLevel + 地图 DLL

地图专用 DLL 要和唯一一张地图一起发布为一个地图 MOD。ZIP 只有一个地图根和它的 DLL/资源时，整体落在同一地图目录；根部 DLL 和根部平铺地图（例如 `info_test_level`）也按这个规则处理。地图专用 DLL **不会**被送到普通插件路径。

```text
TestMap.zip
├── info_test_level
├── s_test_level
└── TestMap.dll

# 全部一起部署
BepInEx/plugins/OC2DIYLevel/levels/TestMap/<上述三个文件>
```

若 ZIP 中一个 DLL 同时搭配多个地图根，安装器拒绝猜测 DLL 属于哪张地图，应拆成“一张地图一个包”。DIYLevel 运行时通过文件名查找地图文件时，请让 ZIP 文件名与其内 `info_*` 的地图标识一致，避免下载名与实际地图内部 ID 不一致。

## ZIP 顶层结构与分流

以下均相对于 ZIP 内部；Archive installer 去掉它识别的外层包装后，MOD 自己的目录结构仍需一致。Nexus 页面的类别（例如拟新增的 `Custom Maps`）用作网页整理，不改变下面依据 ZIP 内容的识别规则。

| 独立 Nexus MOD 类型 | 推荐 ZIP 根结构 | 安装目标 |
| --- | --- | --- |
| BepInEx 框架 | 根部 `.doorstop_version`、`winhttp.dll`、`doorstop_config.ini`、`BepInEx/core/BepInEx.dll`、`BepInEx/core/BepInEx.Preloader.dll` | 游戏根目录；独立 `BepInEx framework` MOD |
| DIYLevel 本体（当前 `DIYLevel.zip`） | 根部 `OC2DIYLevel.dll`、`common`、`common01`、`common01_textures`、`common02`、`common03`、`common04`、`LevelEditorStub.dll`、`modules/…` | `BepInEx/plugins/OC2DIYLevel/`；独立 `BepInEx plugin` MOD |
| 普通 BepInEx 插件（包括街机 MOD、Mod Settings 面板） | 插件 DLL 与它自己的资源，推荐包在唯一插件目录，例如 `MyMod/MyMod.dll` | `BepInEx/plugins/MyMod/`；每个项目单独一个 MOD |
| 单地图纯资源（当前 `test_level.zip`） | ZIP 根部 `info_test_level`、`s_test_level`…；不带 DLL | `BepInEx/plugins/OC2DIYLevel/levels/test_level/`；独立地图 MOD |
| 单地图纯资源（当前 `oc1_story.zip`） | ZIP 根部 `info_oc1_story`、`s_oc1_story_1_1`…；不带 DLL | `BepInEx/plugins/OC2DIYLevel/levels/oc1_story/`；独立地图 MOD |
| 单地图 + 专用 DLL/资源 | 唯一地图根 + 同包 DLL/资源 | 全包进入 `BepInEx/plugins/OC2DIYLevel/levels/<地图名>/`，作为一个地图 MOD |

`DIYLevel.zip` 当前实际是根部平铺，不是 `OC2DIYLevel/OC2DIYLevel.dll`。安装器会为该独立 MOD 显式建立**单一托管根** `BepInEx/plugins/OC2DIYLevel/`。若作者重打包并加 `DIYLevel/` 或 `OC2DIYLevel/` 一层，会剥掉这一层包装，落盘仍是同一目标。普通插件 ZIP 里不要附带 BepInEx 框架 DLL；框架与各个插件、DIYLevel 本体、街机 MOD、Settings 面板、地图都各自独立安装。

正式发布前确认：ZIP 顶层布局符合表格、地图包不夹带本体 DLL、地图专用 DLL 不拆出地图独立发布、ZIP 文件名与地图 ID 对得上，且先用 Vortex 安装计划确认目标路径。Nexus 的 `Custom Maps` 仅为网页分类建议，不充当 ZIP 安装规范。

地图集名取 `info*` 所在目录的最后一级，外层包装层被移除。地图集内的子目录保留。根部散装地图优先取原始归档名，API 未提供归档路径时使用解压目录名并去掉 `.installing`。请给散装包使用有意义的 ZIP、7z 或 RAR 文件名。`levels.zip` 等通用目录名会提示重新命名。

文件名检测覆盖上述约定。Unity 签名检查只证明输入属于对应文件格式，关卡能否被该版本 DIYLevel 读取仍需实测。结构不符的包由兜底安装器提示用户调整。路径穿越、Windows 非法路径和大小写不敏感的目标文件冲突会终止安装。

## 自动验证

在仓库根目录执行以下命令。测试使用 Node.js 内置模块，建议 Node.js 18 或更新版本。

```powershell
node --check game-overcooked2/index.js
node --check game-overcooked2/installers.js
node --check tests/extension.test.js
node --test tests/extension.test.js
```

测试从扩展入口捕获游戏和安装器注册，按优先级验证选择结果、MOD 类型与完整部署路径。覆盖框架、裸 DLL、单目录插件、显式部署前缀、混合散装包、不同地图包装与合辑，以及未知包、路径穿越和目录冲突的拒绝行为。测试临时文件在仓库根目录的 `TMP/` 下创建，并在测试结束时清理。

当前验证覆盖 Vortex 2.12.0 安装器调用参数、JavaScript 语法、离线回归，以及本地插件发布 ZIP 和 DIYLevel 样本的离线落盘。Vortex 客户端实际加载、部署、禁用后移除以及游戏内地图加载仍需实机验收。

## 图片与正式分发

Vortex 2.12.0 的本地加载器检查顶层 `index.js` 与 `info.json`，游戏图片解析支持省略 `logo`。因此本地手动加载需要上述五个文件。Nexus 扩展 ZIP 在归档根部包含 `index.js`、`info.json`、`installers.js`、`bepinex.js` 和 `gameart.png`。`gameart.png` 使用 640 × 360 的 16∶9 PNG，无文字且小于 1 MB。当前 `game-overcooked2/gameart.png` 已按该规格准备。Nexus 页面横幅和 Vortex 截图放在 `nexus-assets/`，不属于扩展 ZIP。发布时还应核实作者署名和版本信息。[官方打包规范](https://github.com/Nexus-Mods/Vortex/wiki/How-to-package-a-game-extension)

### 用 tag 发布到 Nexus Mods

[发布工作流](.github/workflows/publish-nexus.yml) 在推送新 `vMAJOR.MINOR.PATCH` tag 时运行。先确保 tag 指向包含该工作流的提交，且 tag 版本与 `game-overcooked2/info.json` 一致，例如 `v0.1.1` 对应 `0.1.1`。

首次使用，在 GitHub 仓库 **Settings → Secrets and variables → Actions** 中添加 `NEXUSMODS_API_KEY`，值为有权更新该文件的 [Nexus API Key](https://www.nexusmods.com/settings/api-keys)。不要将密钥写进源码。随后创建并推送版本 tag，例如：

```sh
git tag v0.1.1
git push origin refs/tags/v0.1.1
```

工作流从 tag 的源码运行 Node 测试，打包根目录五个运行文件并逐个核对内容，再调用 [Nexus 官方上传 Action](https://github.com/Nexus-Mods/upload-action)，为 [扩展页面 #3092 的 Main 文件](https://www.nexusmods.com/site/mods/3092?tab=files) 添加新版本。上传使用 Advanced 面板对应的文件组 ID `8740527`，不是下载链接中的 `file_id=14710`。它会启用 **Mod Manager Download**、将该版本设为默认管理器下载、同步页面版本号，不主动归档旧版。发布后在 GitHub Actions 摘要查看 Nexus 版本 ID，并到公开 Files 页核对新版本及下载按钮。建议逐个发布 tag；若上传后任务报错，重跑前先检查 Nexus 是否已创建该版本。

API 与手动测试方式可参阅官方教程。本机核对使用的实现位于 Vortex 安装目录 `resources/app.asar` 的 source map，以及 `resources/app.asar.unpacked/bundledPlugins` 中的游戏扩展。[创建游戏扩展](https://github.com/Nexus-Mods/Vortex/wiki/MODDINGWIKI-Developers-General-Creating-a-game-extension) · [测试游戏扩展](https://github.com/Nexus-Mods/Vortex/wiki/How-to-test-a-game-extension)
