# 叠像 · 项目交接

公开仓库为 [xyy54323/PixelLock](https://github.com/xyy54323/PixelLock)。使用说明见 [README.md](README.md)。

## 2026-12-15 · Windows 1.2.0 智能选择预览

- 左侧「智能选择」默认绑定 `W`。旧设置若把 W 分配给别的命令，原绑定不变，可在设置里另选快捷键。点击、在物体上划线或粗圈都能开始识别。预览时左键补选、右键或 Alt 排除，重新粗圈更换目标。顶部切换新选区、添加或减去。Enter 应用，Esc 取消。应用后回到修改画笔，单次撤销即可还原。
- 智能选择使用本轮原图。套索按外接框长边约 2.75 倍取上下文，并提供框和内部点。点选和划线使用全图。模型输入长边为 1024，最多 64 个正负标记。输出按原图尺寸恢复，过滤无提示的小块，依据原图亮度补选深色外沿。默认再向外扩 1 px，范围为 0 到 24 px。预览和写入使用同一蒙版，保留蓝色保护区，合成时不会在选区外补边。低对比度、细尖、倒影仍可能要手动补选。向内羽化过宽时，旧轮廓可能在合成时透出。
- Windows x64 安装包内含 MobileSAM 编码器、SAM 解码器、ONNX Runtime 1.31.1 和许可声明。仅首次选择时启动 Electron 独立进程，在本机 CPU 推理，复用最近一张图的特征，空闲 120 秒后释放。处理中的请求最多保留一个待执行的修正，超时为 45 秒。取消、换工具或换图后丢弃旧结果。识别不调用图片生成接口，不上传图片。
- 已运行 116 项单元测试、桌面与移动网页回归和真实模型测试。打包版另用离线渲染窗口、移除生成处理器复测。内置图粗圈前景帆船，默认选中 2,963 像素，船身和桅杆抽查的 644 个深色像素全部覆盖，帆下水面取样点未选中。扩边 0 和 6 px 分别为 2,611 和 4,654 像素。另测点选灯塔、缩放、左右修正、撤销重做、保护和过期请求。不同推理环境的选区可能略有差异。
- 本地未签名安装包 `dist/PixelLock-Setup-1.2.0.exe` 的 SHA-256 为 `48a2ce4dd91e04036fb8546d2bd2a1da466a33348a12977e17c58ed62aba7303`。本次只做 Windows 预览，未发布新 GitHub Release，公开下载仍指向 v1.1.9，Android 仍为 1.1.8。

## 2026-12-14 · GitHub 正式版 v1.1.9

- [v1.1.9 发布页](https://github.com/xyy54323/PixelLock/releases/tag/v1.1.9) 同时提供 Windows 1.1.9 和 Android 1.1.8。README 的下载按钮及安装表格使用同一个发布标签，附件文件名和按钮显示各自的实际版本。上一公开版本 v1.1.2 继续保留。
- `PixelLock-Setup-1.1.9.exe` 来自 `7bfd456`，Windows x64 安装包未签名。已核对安装程序、主程序、打包源码和 MIT 许可文件。SHA-256 为 `8cf10a968342485c5cec3b4c9fae44b137a31498c386655e1f70d22637446030`。
- `PixelLock-Android-1.1.8.apk` 来自 `bfb6756`，versionCode 9。该包与手机上已验证的构建相同。已核对 21 项资源，v2 和 v3 签名验证通过，证书与 v1.1.2 相同。SHA-256 为 `cdc4380c1ba140f0ba48bea137c0facad94715c8bff616e0cd9b433183b426b2`。
- 附件 `PixelLock-1.1.9-SHA256SUMS.txt` 列出两个安装包的校验值。已核对 GitHub 返回的三项附件大小和 SHA-256，并检查 README 的下载目标、按钮版本及图片路径。

## 2026-12-14 · Windows 1.1.9 画笔下拉菜单

- 桌面画板的 `#brushTypes` 移到 `#boardTools` 内，紧贴画笔按钮下方，四种笔型按行展示。展开时画布亮度和布局不变。默认笔色、色值和笔触预览均为白色（`#FFFFFF`），之后预览跟随用户当前选色。Android 保持 1.1.8 的触屏选择面板和初始笔色。
- `js/brush-picker.js` 共用笔触绘制逻辑。桌面用方向键、Home、End 浏览，Enter 或空格选定，Esc 只收起菜单。再次点击画笔、点外部或窗口失去焦点时收起。打开菜单后点画布的第一次按下仅收起菜单，避免误落笔。
- 102 项单元测试、4 组 Windows 桌面测试及移动端回归测试通过。`tests/codex-desktop.cjs` 覆盖菜单位置、焦点、收起行为、默认白色实际落笔、换色后预览像素及撤销。已核对 Windows 安装包资源，覆盖安装到 D 盘后确认程序响应及已保存的配置未变。本次未调用真实模型，未发布新 Release。

## 2026-12-14 · 双端 1.1.8 画板笔刷

- Windows 与 Android（versionCode 9）先选区，再进入「画板」，点画笔图标选择圆笔、铅笔、马克笔或喷笔。手机还可以点粗细滑块旁的笔名。竖屏两列、横屏四列，收起后不增加工具栏高度。换色、重新进入画板和旋转屏幕会保留笔型，重新启动默认选中圆笔。桌面画笔快捷键直接切回已选笔型。
- `js/brush-picker.js` 用独立的小画板，按当前颜色绘制四种笔触预览。两端在按下时记录笔型、颜色和大小，桌面悬停由 `SketchBoard.preview` 调用与落笔相同的绘制逻辑。`js/board.js` 保留原圆笔，铅笔使用细颗粒线条，马克笔沿斜口笔尖扫过的范围填色，喷笔从中心向外逐渐稀疏。颗粒按原图坐标分布，在同一位置重复涂抹不会额外叠加密度。1 px 时统一使用像素笔，橡皮始终为圆形。修改、保护和擦除蒙版的工具不变。
- 已通过 102 项单元测试、4 组桌面测试和签名 APK 解包后的触屏测试。覆盖悬停与落笔像素对比、笔型切换、旋转、撤销与重做、选区和保护区裁剪、草稿发送内容。已核对打包资源，Windows 在 D 盘升级并验证已保存的配置未变，Android 使用原签名覆盖安装，验证安装包哈希、首次安装时间及启动界面。测试未调用真实模型，未更新 GitHub Releases。

## 2026-12-14 · Android 1.1.7 紧凑 API 设置

- Android versionCode 8。竖屏使用单栏，宽度至少 560 px 时地址和密钥在左、模型在右。设置窗口限制在可用高度内，只有 `#apiFields` 滚动，底部操作区始终独立。高度不超过 225 px 时隐藏标题，仍可取消或保存。
- `js/api-settings.js` 通过移动端独有的 `#apiFields` 区分触屏表单。首次打开和获取模型后不自动聚焦输入框，键盘弹出或旋转时让焦点控件滚动到可见范围。桌面继续使用原先的输入焦点逻辑。
- `tests/mobile-api-layout.cjs` 从移动端测试调用，检查 320 × 568、735 × 300、390 × 440、730 × 175 下的控件可见性和点击区域、展开与收起模型列表以及输入保留。已在签名 APK 解包资源上通过移动测试，另通过 98 项单元测试及桌面 API、设置两组测试。真机已从 1.1.6 覆盖安装并验证竖屏三处输入框与底部按钮的位置。未请求真实模型。

## 2026-12-14 · 双端 1.1.6 画板、横屏和融合说明

- Android 1.1.6（versionCode 7）与 Windows 共用 `js/board.js`。主画布选区完成后点「画板」，可用 16 种预设色、自定义颜色、笔刷大小和橡皮。撤销、重做、清空按当前模式区分。退回选区保留本轮笔迹，双指缩放回滚首指临时笔迹。重绘只发送落在当前修改区且不受保护的草稿，支持仅本次移除或换成照片。导出不含草稿。旧版手机草稿弹窗及打包条目已移除。
- 竖屏底栏在 390 × 844 下由 225 px 减到 149 px。宽度至少 500 px 的横屏将操作集中到右侧，左侧画布用满可用高度，隐藏应用标题和文件名。触摸视口保存缩放倍率及中心点，旋转时按新尺寸恢复。按适应按钮重新居中。
- 两端使用 `js/blend-help.js` 在问号上方或下方浮动显示向内羽化和不透明度两项说明。没有固定说明栏，点外部、再点问号或返回可收起，桌面另支持悬停。按钮和滑块不随气泡移动。
- 98 项单元测试、4 组桌面端到端测试和 APK 解包后的移动端测试通过。覆盖横竖屏来回切换、气泡定位、画笔和蒙版的独立历史、生成预览及导出隔离。双端安装包已在本机与手机上覆盖安装，未更换 Android 签名。GitHub Releases 本次未更新。

## 2026-12-14 · MIT 开源许可与 README

- 根目录 [LICENSE](LICENSE) 采用 GitHub 标准 MIT 文本，版权署名为 `2026 xyy54323`。`package.json` 和锁文件根包声明 `MIT`。保留 `private: true` 防止误发到 npm，GitHub 仓库公开。第三方组件沿用原许可，README 保留红帆船参考照片的作者和 CC0 来源。
- 后续 Windows 构建通过 electron-builder 的 `extraFiles` 将原文放在程序同目录的 `LICENSE.PixelLock.txt`，与 Electron、Chromium 声明分开。Android 打包清单加入 `LICENSE`，APK 内路径为 `assets/LICENSE`。两端共用仓库根目录这一份文件。
- README 补充了桌面设置截图、开源许可、贡献方式及从源码启动 Windows 版的步骤。截图来自独立空配置下的 1.1.3，未展示密钥。GitHub Releases 仍提供 1.1.2，已有下载资产和版本标签未改动。
- 在独立目录构建 Windows 安装包和临时签名 APK，核对了 Windows 打包目录与 APK 中的许可文件，SHA-256 均与根目录一致。98 项单元测试、4 组桌面测试及解包后移动端测试通过。已用 GitHub Markdown 渲染检查 11 张图片、章节跳转和两个下载目标。

## 2026-12-14 · Windows 1.1.3 设置与按键绑定

- 左下角「设置」和默认快捷键 `Ctrl+,` 打开「按键绑定」。切到「API 设置」可配置原有的 OpenAI 兼容接口。「AI 生成」内的设置入口直达 API 页。切到按键页时密钥会重新隐藏，未保存的输入在同一窗口内保留。关闭窗口会清空密钥输入框。Android 沿用原有入口。
- `js/settings.js` 扩展两端共用的 `ApiSettings`。`js/shortcuts.js` 定义 30 个可改操作、默认键和兼容键。修改前检查冲突，只在本机 `localStorage` 的 `pixellock.shortcuts.v1` 中保存按键映射。读取损坏配置时回到默认值，写入失败时保留上次绑定。原有 API 加密配置单独存放。
- 点击按键后录入，`Esc` 取消录入，`Delete` 或 `Backspace` 解绑，「恢复默认」重置全部按键。编辑器、画板、悬停提示和操作指南使用同一套映射。临时抓手和查看原图跟踪实际按下的键，松开或窗口失焦时恢复。弹窗和输入法组字期间暂停画布快捷键。
- 98 项单元测试、4 组桌面端到端测试及移动端测试通过。新增 `tests/shortcuts.test.cjs` 和 `tests/settings-desktop.cjs`，覆盖改键冲突、解绑、保存失败、重启恢复、组合键松开和 API 页切换。检查了 944 × 620、1220 × 760 两种布局。本次使用模拟服务，未发起在线生图。
- 已构建未签名的 Windows x64 安装包 `PixelLock-Setup-1.1.3.exe`，验证从 1.1.2 升级后应用可启动、安装资源与构建一致、原有加密配置未变。GitHub Releases 仍为 v1.1.2。

## 2026-12-14 · 用参考照片替换帆船

- README「用照片替换物品」展示实际上传的照片、完整合成图和本次提示词。`docs/images/red-sails-reference.jpg` 是 Bernard Spragg 在 [Flickr](https://www.flickr.com/photos/volvob12b/15847086937/) 发布的《Aqualuna. Hong Kong.》1024 × 691 版本，[Wikimedia Commons 的许可记录](https://commons.wikimedia.org/wiki/File:Aqualuna._Hong_Kong._%2815847086937%29.jpg) 为 CC0。
- Windows 1.1.2 从内置灯塔原图开始，清空示例选区，框选近处白帆船及周围水面。在「AI 生成」里点「添加参考图」，选择上述 JPEG，经本机 Codex 生成一次。裁剪范围从 (0, 479) 起，尺寸为 504 × 430。
- `docs/images/red-sails-result.png` 是软件直接导出的 1600 × 1000 PNG。已确认导出与合成画布逐像素一致，并用发送时的蒙版复核。选区共 96,096 个像素，实际变化 94,295 个，选区外变化 0。

## 2026-12-14 · Windows 画板实机生图预览

- 在已安装的 Windows 1.1.2 里重放示例画笔操作，确认画板截图一致，通过「AI 生成 → Codex → 开始生成」调用本机 Codex 一次。生图和合成使用正式流程，导出时自动指定 PNG 保存位置。README 使用软件实际收到并合成的结果。
- 原图裁剪范围为左上角 (45, 0) 起的 592 × 676 像素。导出的 `docs/images/balloon-result.png` 与合成画布一致。整图 1600 × 1000，选区 177,300 像素，实际变化 174,773 像素，选区外变化 0。
- README 保留 Windows 画板截图，生成步骤下方只展示完整成图。已移除局部三图对照、附加预览链接和手机草稿演示，保留 Android 下载入口及使用说明。

## 2026-12-14 · Windows 主画布彩色画板

- 选区就绪后，用左侧「画板」或 D 进入原图坐标系绘画。支持 16 个常用色、自定义颜色、粗细、橡皮、清空与独立撤销。画板复用视口平移与缩放。桌面生成窗口只负责预览、替换或本次移除草稿，退出弹窗保留画板。Android 继续在局部重绘中画草稿，发布的 APK 沿用原有已签名 1.1.2 构建。
- `js/board.js` 以 32 × 32 像素分块存笔迹，使用 `MaskHistory.raster` 的画笔轨迹。草稿按本轮原图定位，保护区和选区外不能落笔。缩小选区会隐藏超出部分，恢复选区可以再次看见，清空草稿可移除全部笔迹。新轮次另起空画板，返回上一轮恢复旧画板。
- 预览只取当前可修改区内的笔迹，按实际发送尺寸和选区图二次裁切，在中性底上保留笔迹原色。无可见笔迹不附加草稿。合成、校验和导出不读取草稿层。README 新增电脑画板截图，刷新桌面对比动图。
- 91 项单元测试、三组桌面端到端测试及移动端触屏测试通过。用模拟 Codex 与本机 API 校验彩色笔迹、保护孔、草稿重开与发送。另检查 944 × 620 和 1220 × 760 布局、画板快捷键及取消笔画。未调用在线生图。

## 2026-12-14 · 双端版本号与去船预览

- [首个公开版本](https://github.com/xyy54323/PixelLock/releases/tag/v1.1.2) 统一使用 `v1.1.2`，对应 `PixelLock-Setup-1.1.2.exe`、`PixelLock-Android-1.1.2.apk` 和 `PixelLock-1.1.2-SHA256SUMS.txt`。Windows x64 安装包未签名，Android 沿用已签名的 1.1.2 APK。Windows 安装程序、应用文件、内置 package.json 和 Codex 连接使用同一版本号。版本改动通过 84 项单元测试和三组桌面测试。
- 去船右图用校色后的最终导出裁剪，资源名为 `docs/images/boat-corrected.png`。核对 1600 × 1000 完整导出图从 (14, 537) 起的 384 × 384 区域，逐像素一致。与左图相比改变 17,228 个像素，选区外变化为 0。原先名为 `boat-final.png` 的本地文件是校色前的中间结果。
- README 面向使用者，包含下载入口、Windows 对比视图录屏、去船前后同一区域的图片及热气球画板示例。素材位于 `docs/images/`。桌面动图采用 APNG，首帧保留分屏对比。
- 后续发布使用 `v主版本.次版本.修订号`，同步核对 README 下载链接、下载按钮上的版本号、安装包属性、签名与发布附件的 SHA-256。

## 2026-12-14 · Windows 0.5.2 与 Android 1.1.2

- 修复安卓框选后松手只剩底图的问题。拖动期间显示矩形预览，提交后立即按实际边界刷新蒙版。正向、反向及隐藏蒙版后框选均有回归测试。撤销、重做和选区合成沿用原逻辑。
- 两端的 API 地址、密钥、模型名首次打开均为空，清除配置后也恢复为空。已有加密配置可继续使用，常规读取不会把保存过的密钥显示在输入框中。
- 完成 84 项单元测试和三组 Electron 端到端测试。在签名 APK 中核对 19 个界面及脚本资源，用其中的文件运行触屏模拟测试。另在 Android 16 真机上验证覆盖安装、启动、示例选区的显示和撤销。未发送真实生图请求。

## 模块与数据流

| 目录或文件 | 职责 |
| --- | --- |
| `desktop/main.cjs`、`desktop/preload.cjs` | Electron 隔离窗口、本地资源、IPC、退出保护与导出 |
| `desktop/segment.cjs`、`smart/worker.cjs` | 输入校验、任务调度、CPU 推理、候选蒙版评分与散点过滤 |
| `js/smart-mask.js`、`js/smart-selection.js` | 手势分类、选区修正、轮廓补全、扩边和智能选择预览 |
| `desktop/api.cjs`、`desktop/api-settings.cjs` | 兼容接口、模型查询、错误过滤和本机加密配置 |
| `desktop/codex.cjs`、`desktop/codex-process.cjs` | Windows 上可选的本机 Codex 连接、临时输入、进度与取消 |
| `index.html`、`style.css`、`js/editor.js`、`js/viewport.js` | 桌面编辑器、候选图、画布交互与轮次管理 |
| `mobile/` | 触屏界面、手势、选区显示、局部重绘、原生通信与分块导出 |
| `android/src/local/pixellock/mobile/` | Android WebView 本地资源、文件选择器、HTTPS 请求和 Android Keystore |
| `js/generation.js`、`js/api-settings.js`、`js/board.js`、`js/blend-help.js` | 桌面生成流程、共用 API 设置、彩色画板与融合说明 |
| `js/imaging.js`、`js/patch.js` | 图片解码、裁剪、蒙版转换、生成图回贴及局部校色 |
| `js/align-worker.js`、`js/alignment.js` | 排除选区后估计位移、旋转及等比缩放 |
| `js/masks.js`、`js/composite.js`、`js/png.js` | 双蒙版、撤销重做、向内羽化、像素校验和 RGBA 导出 |

### 合成约束

- 每轮以解码后的 8 位 RGBA 底图为准。仅允许修改蒙版非零且保护蒙版为零的区域。候选图未覆盖的位置使用底图。导出前再次检查所有通道，选区外或保护区发生变化时阻止保存。
- 「继续编辑」以合成结果开始下一轮，清空选区并保留紧邻的上一轮。重绘同一轮时从该轮底图取样。手绘草稿、预览和蒙版颜色不会直接合入导出图。
- 配准可以修正平移、旋转和等比缩放。无法保证校正非刚性变形或透视变化。校色只在存在可靠的邻近参考像素时生效。选区外像素校验无法衡量选区内部的纹理质量。
- 桌面输入最长边 16,384 像素，总量不超过 2,400 万像素。手机超过 600 万像素或单边 8192 像素时，需确认等比缩小后再编辑、导出。原始文件不被覆盖。

### 生成与隐私

- 上传的裁剪图和可选参考图最长边各为 1536 像素。参考图重新编码为 PNG，透明像素中隐藏的颜色清零。手绘草稿必须与裁剪图同尺寸。启动生成前显示发送预览，保护区锁住写入，但其内容仍可能出现在裁剪图里。
- 基础地址使用 `/images/edits`。有参考图时按顺序传两项 `image[]`，透明 PNG 蒙版对应第一张裁剪图。完整 `/images/generations` 地址使用 JSON 传递裁剪图、可选参考图、选区坐标及必要的黑白选区图。服务须支持相应格式和输入数量。
- 客户端接收 `data[0].b64_json` 或 PNG、JPEG、WebP 图片字节，不自动下载响应中的外部 URL。服务失败时不自动重试。只显示受支持的错误码、HTTP 状态和本地提示。
- 模型列表只反映可见性。配置地址和密钥一起加密保存，地址改变需重新填写密钥。点击小眼睛可短暂查看密钥，15 秒、失焦或退出设置后自动遮挡。
- 不提交生产凭据、用户图片、设备配置、测试目录或私有签名文件。测试使用模拟凭据与本地响应。

## 开发和测试

在 Windows 和 Node.js 24 环境中，从仓库根目录执行以下命令。Electron 和 electron-builder 版本由锁文件固定。

```powershell
npm ci
npm run models
npm start
npm test
npm run test:desktop
npm run test:smart
npm run test:mobile
```

如果 Electron 运行文件缺失，可运行 `node node_modules/electron/install.js`。移动端测试使用 Playwright，支持通过 `PIXELLOCK_CHROMIUM` 指定浏览器可执行文件。默认查找本机 Playwright Chromium 和 Microsoft Edge。设置 `PIXELLOCK_ASSETS` 时可以用 APK 解压后的 assets 目录验证实际打包资源。模拟器测试不能代替原生文件选择器、密钥库和系统网络的真机验证。

`npm run models` 通过系统 curl 从 [Acly/MobileSAM 固定版本](https://huggingface.co/Acly/MobileSAM/tree/0d3b403339b4674a82493d5e97964dd78089ddc8) 下载缺失的两个模型到 `smart/models/`。文件不进 Git。启动开发版、运行智能选择测试和打包前均自动检查。下载后和加载时均校验 `smart/models.cjs` 中的 SHA-256。离线构建可预先放入相同文件。更换权重或推理库须同步核对 `third_party/smart/` 的来源和许可。安装版从 `resources/smart/` 加载，许可位于该目录下的 `licenses/`。

### Windows 安装包

```powershell
npm run build -- --publish never --config.electronDist=node_modules/electron/dist
```

输出在 `dist/`。桌面版本号在 `package.json` 和 `package-lock.json` 中保持一致。

### Android 安装包

准备 JDK 17 或以上、Android SDK 36 和 Build Tools 36.0.0。在 PowerShell 中设置 `JAVA_HOME`、`ANDROID_HOME` 和 `PIXELLOCK_SIGNING_DIR`，或为脚本提供 `-Jdk`、`-Sdk`、`-SigningDir`。签名目录应位于仓库外。

第一次创建独立的签名身份时，使用尚不存在的签名目录并执行以下命令。

```powershell
.\android\build.ps1 -InitializeSigning
```

后续版本在 `android/AndroidManifest.xml` 更新 versionName 并递增 versionCode，复用已有签名目录。

```powershell
.\android\build.ps1
```

脚本使用本机 Android 工具链编译 Java、打包资源、对齐并签名，同时核验签名。安装包位于 `dist/`。应用 ID 为 `local.pixellock.mobile`，最低 SDK 26，目标 SDK 36。只有相同签名身份的安装包才能直接覆盖更新。签名密码由创建签名时的 Windows 用户通过 DPAPI 保护。
