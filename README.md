<p align="center">
  <img src="assets/mark.svg" width="76" height="76" alt="叠像图标">
</p>

<h1 align="center">叠像 · PixelLock</h1>

<p align="center">
  <strong>只重绘选中的区域，选区外的像素保持原样。</strong>
  <br>
  适用于 Windows 和 Android 的开源 AI 图片编辑器 · <a href="LICENSE">MIT 许可证</a>
</p>

<p align="center">
  <a href="https://github.com/xyy54323/PixelLock/releases/download/v1.1.9/PixelLock-Setup-1.1.9.exe"><img src="docs/images/windows.svg" width="164" alt="下载 Windows 64 位安装包 1.1.9"></a>
  &nbsp;
  <a href="https://github.com/xyy54323/PixelLock/releases/download/v1.1.9/PixelLock-Android-1.1.8.apk"><img src="docs/images/android.svg" width="164" alt="下载 Android 8.0 及以上版本 APK 1.1.8"></a>
</p>

<p align="center">
  <a href="#效果预览">效果预览</a> ·
  <a href="#快速上手">快速上手</a> ·
  <a href="#桌面设置">桌面设置</a> ·
  <a href="#常见问题">常见问题</a> ·
  <a href="https://github.com/xyy54323/PixelLock/releases/latest">版本与校验</a> ·
  <a href="#开源与贡献">开源与贡献</a>
</p>

<p align="center">
  <img src="docs/images/desktop.png" width="100%" alt="Windows 版对比视图，滑动分隔线查看灯塔由蓝变红，远山、海面和房屋保持原样">
  <br>
  <sub>Windows 版 · 灯塔改色前后对比。本次合成改变了 35,586 个像素，选区外及保护区变化为 0。</sub>
</p>

## 效果预览

圈出要修改的位置，用一句话、一张参考照片或一幅彩色草稿告诉模型怎么改。叠像在本地对齐生成图，只把允许修改的部分合成到原图。导出前，软件会逐像素检查选区外和保护区，确认这些位置没有变化。

### 粗圈物体，自动选中轮廓

**Windows 1.4.0 源码预览**　点左侧「框选」，在右侧「选区与蒙版」中选择画法。线圈和线条在本机识别物体，无需联网或 API 密钥。上方的 1.1.9 安装包仅提供矩形框选，尚未包含智能移动和图层。

| 画法 | 操作 |
| --- | --- |
| 矩形（`R`） | 拖出一个矩形，选中框内的区域。 |
| 线圈（`W`） | 沿物体外侧粗圈，松手时自动闭合并识别轮廓。 |
| 线条 | 在物体内部划一笔，沿线识别物体。 |

<p align="center">
  <img src="docs/images/smart-lasso.png" width="45%" alt="在小船周围粗略画一个圈">
  &nbsp;
  <img src="docs/images/smart-preview.png" width="45%" alt="松开鼠标后，绿色选区覆盖船帆、桅杆和船身，保留帆下的水面">
  <br>
  <sub>左图是手画的套索，右图是松开鼠标后的选区。</sub>
</p>

线圈和线条也支持单击选取。左键继续选，右键点多选处，`Ctrl+Z` 撤销上一步。识别完成后自动保留选区，直接切回「修改」就能补画。深色轮廓会自动补选，默认再向外扩 1 像素。

### 智能移动，同时修补原位和新位置

用线圈选中灯塔，按 `T` 或点左侧「移动」，把灯塔拖到水面上。棋盘格标出需要补全的原位置。拖动四角等比缩放，拖动上方圆点旋转。方向键每次微调 1 像素，按住 `Shift` 时每次移动 10 像素。

点「AI 修补并应用」或按 `Enter`，先检查白色修补范围。预览中的两座灯塔分别标明原位和落点。确认「生成并应用」后，叠像向所选的 Codex 或 API 发送一次请求，让模型补全原位的天空、远山和水面，同时在新位置衔接边缘、补上倒影。灯塔本身由叠像在本机合成。

<p align="center">
  <img src="docs/images/move-layers.png" width="100%" alt="灯塔从岸边移到水面，原位补全了远山和海面，塔底出现倒影，右侧图层可以独立调整">
  <br>
  <sub>Codex 实测 · 灯塔向左平移 390 像素、向上平移 5 像素。塔身选中的 116,402 个像素保持原样，移动和修补范围外的变化为 0。</sub>
</p>

移动提示词由软件在本机填入两处坐标，可以在生成前修改。移动飞鸟时，模板会保留鸟群的数量和姿态，阴影或倒影只在场景需要时调整。

用左上角的箭头或 `Ctrl+Z` 逐步撤销拖动、缩放、旋转和微调，按 `Ctrl+Shift+Z` 或 `Ctrl+Y` 重做。点「预览 AI 效果」并确认生成后，撤销回最近预览过的位置可直接应用缓存结果。按 `Esc` 退出移动。刚应用的移动可以在「图层」或「编辑」中整次撤销，重做会还原原有结果。

### 在透明图层上绘画

按 `Ctrl+Shift+N`，或在「图层」里点「新建图层」。叠像会选中新建的透明层，可以直接在画布上落笔。用顶部的画笔菜单切换笔刷，在右侧选颜色和大小。橡皮只擦当前层，保护区不会落笔。点「完成绘画」收起画笔，之后可点「绘制图层」接着画。

<p align="center">
  <img src="docs/images/paint-layer.png" width="100%" alt="在新建的星光图层画出白色星星，灯塔改色和原图分别保留在下方">
  <br>
  <sub>白色星星画在独立图层上，可以单独移动、调淡或隐藏。导出 PNG 会保留可见笔迹。</sub>
</p>

新建时，当前重绘效果会保留为下方的独立图层。撤销新建可恢复原先的可编辑状态。想给 AI 画参考草稿时，仍可使用左侧「画板」。

### 分层调整，随时重新摆放

按 `L` 打开右侧「图层」。移动后，物体、原位修补和生成的环境光影分别成层。选中物体层，点「调整位置」即可重新摆放，之前生成的光影会自动隐藏。点「添加图片」也能把本地照片或透明 PNG 放到画布上。

点眼睛开关图层，拖动滑块调整不透明度。选中图层后可以排序、复制、重命名或删除。图层面板中的 `Ctrl+Z` 可撤销图层操作和笔画。在「编辑」中修改选区后，撤销会优先恢复蒙版。

**图层只在本次编辑中保留。** 导出 PNG 会合并可见层，重新打开 PNG 后无法再拆分。

### 移除小船，保留水面的波光

把船身、桅杆和倒影一起涂进选区，输入「去掉小船，沿着周围的波纹补全水面」。叠像会自动对齐生成图，根据周围的水色校正局部偏色，再把选区内的结果合成到原图上。

| 原图 | 去除小船并自动校色后 |
| :---: | :---: |
| ![原图中的帆船和水面倒影](docs/images/boat-before.png) | ![移除帆船和倒影后，同一位置的水纹与反光](docs/images/boat-corrected.png) |

### 在电脑上把彩色草稿变成热气球

先涂抹或框选天空，再点左侧 **「画板」**（默认键 `D`）。在右侧选好画笔粗细，用红色勾出球囊，黄色画出条纹，深蓝色标出吊绳。亮区可以落笔，暗区和保护区保持原样。除了 16 个常用色，还可以点颜色框自定义。

点击画板顶部的**画笔名称**，从下拉菜单中选择笔刷。用圆笔勾轮廓、铅笔画细节、马克笔铺色、喷笔画出疏密变化。电脑默认使用白色，切换颜色后预览同步更新。按 `Esc` 可收起菜单。

<p align="center">
  <img src="docs/images/desktop-board.png" width="100%" alt="Windows 画板模式，在天空选区用红色、黄色和蓝色画出热气球草稿">
  <br>
  <sub>Windows 版 · 在原图上画草稿，用颜色指示不同部位</sub>
</p>

画好后点 **「AI 生成」**，确认原图范围、选区和草稿，再点「开始生成」。

<p align="center">
  <img src="docs/images/balloon-result.png" width="100%" alt="夕阳下，红黄相间的热气球飘在海岸灯塔旁，远山、帆船和海面保持原样">
  <br>
  <sub>叠像 Windows 版调用本机 Codex 生成热气球。合成后，选区外变化为 0 像素。</sub>
</p>

<details>
<summary><strong>查看这次使用的提示词</strong></summary>

> 按草稿的位置、轮廓和配色画一只朱红色热气球，球囊上有两道弧形的金黄色横带，下方是深蓝色吊绳和棕色藤编吊篮。让夕阳勾亮球囊边缘，延续原画的复古插画风格和纸张颗粒。保留原有的云、飞鸟、落日和远山。

</details>

点「完成绘画」可以回去调整选区，本轮笔迹会保留。换到下一轮时画板会清空，导出的 PNG 只包含合成结果。

| 画板操作 | 默认快捷键 |
| --- | --- |
| 画笔、橡皮 | `B`、`E` |
| 减小、增大笔刷 | `[`、`]` |
| 撤销、重做笔迹 | `Ctrl+Z`、`Ctrl+Shift+Z` |
| 平移、缩放 | 按住空格拖动、滚轮缩放 |
| 完成绘画 | `Esc` |

### 用照片替换物品

把画面左下方的[白帆船](docs/images/boat-before.png)换成照片里的红帆木船。新船比原来的船宽，框选时给船头、船尾和水面倒影多留一点空间。

点 **「AI 生成」→「添加参考图」**，选择下面这张照片，写明要保留的特征，再点「开始生成」。

<p align="center">
  <img src="docs/images/red-sails-reference.jpg" width="480" alt="香港维多利亚港的中式木船，深色船身前后各有一面红帆">
  <br>
  <sub>参考照片 · <a href="https://www.flickr.com/photos/volvob12b/15847086937/">Aqualuna. Hong Kong.</a> · Bernard Spragg · <a href="https://commons.wikimedia.org/wiki/File:Aqualuna._Hong_Kong._%2815847086937%29.jpg">CC0</a></sub>
</p>

<p align="center">
  <img src="docs/images/red-sails-result.png" width="100%" alt="灯塔下近处的白帆船已换成红帆木船，夕阳映在船身和水面上，远处的白帆船仍在原位">
  <br>
  <sub>叠像 Windows 版调用本机 Codex 生成。木船保留了照片里的两面红帆和船篷，选区外变化为 0 像素。</sub>
</p>

<details>
<summary><strong>查看这次使用的提示词</strong></summary>

> 把近处的白帆船和倒影替换成参考照片里的中式木帆船，船头朝右，保留深棕色木船身、船篷和前后两面红帆。让新船比原来的白帆船大一些，约占选区宽度的四分之三，停在原船的水面位置。按原画的复古插画风格绘制，延续夕阳的光线和纸张颗粒，在船底加几道随波纹散开的倒影。不要带入照片里的城市、文字或标志。

</details>

每次可以用一张参考图或一幅草稿，需要模型支持多图编辑。模型会参考图片重新绘制，细节可能与参考图不同。

## 快速上手

| 平台 | 安装 | 可用的编辑方式 |
| --- | --- | --- |
| Windows 64 位 | [下载安装程序 1.1.9](https://github.com/xyy54323/PixelLock/releases/download/v1.1.9/PixelLock-Setup-1.1.9.exe)，运行后选择安装位置 | 本机 Codex、兼容图片编辑的 API、离线导入已有生成图 |
| Android 8.0 及以上 | [下载 APK 1.1.8](https://github.com/xyy54323/PixelLock/releases/download/v1.1.9/PixelLock-Android-1.1.8.apk)，在手机上打开安装 | 兼容图片编辑的 API |

1. **连接模型**　电脑点左下角「设置」→「API 设置」，手机点顶部「API」。填写接口地址和密钥，点「获取模型」或手动输入图像编辑模型名，再点「保存并使用」。Windows 用户也可在「AI 生成」里选择本机 Codex，或导入已有的生成图离线合成。
2. **圈出要改的部分**　打开图片，用「修改」涂抹或「框选」画出绿色区域。选区外自动保留。想在选区内保留文字、人脸等细节，用「保护」把它们标蓝。
3. **描述修改内容**　想画草稿时，点「画板」在选区内绘画。手机上点粗细滑块旁的笔名就能换笔。电脑点「AI 生成」，手机点「局部重绘」，可以输入文字或添加参考图。检查将要发送的内容，再点「开始生成」。
4. **对比并保存**　电脑拖动「对比」分隔线，或切到「差异」查看实际变化的像素。手机按住对比按钮查看原图。满意后，电脑点「导出 PNG」，手机点「保存」。

想接着改下一处，先点 **「继续编辑」**。当前合成图会成为下一轮的原图，原来的选区会清空。直接再次生成则会从本轮原图重试。

## 桌面设置

点击左下角的 **「设置」**，或按 `Ctrl+,`，即可切换「按键绑定」和「API 设置」。

<p align="center">
  <img src="docs/images/desktop-settings.png" width="656" alt="Windows 设置窗口，按键绑定页显示修改画笔、框选、画板、撤销和生成等操作的快捷键，顶部可切换到 API 设置">
</p>

**按键绑定**　想用 `V` 框选，就点「框选」旁的 `R`，再按 `V`。新按键立即生效并保存在本机。遇到冲突时，窗口会提示哪个操作占用了该键，原绑定保持不变。

录入时按 `Esc` 取消，按 `Delete` 清除当前绑定。点「恢复默认」可一次还原所有快捷键。

**API 设置**　填写兼容 OpenAI 的图片接口地址和密钥，选择支持图片编辑的模型。密钥加密保存在本机，点眼睛图标可临时查看。切换设置页或窗口失去焦点时，密钥会自动隐藏。

## 常见问题

<details>
<summary><strong>选区外为什么能保持原样？</strong></summary>

局部重绘时，叠像在本地只取绿色选区内允许修改的部分，选区外和蓝色保护区沿用本轮原图的像素。智能移动会检查物体的新位置，以及你确认过的原位修补和新位置光影范围。像素校验能确认修改范围，接缝和纹理是否自然仍需放大查看。

</details>

<details>
<summary><strong>哪些内容会发送给模型？</strong></summary>

点「开始生成」后，会发送预览中的原图裁剪、选区信息、修改要求和你添加的参考图或草稿。**保护区只锁定合成结果，裁剪图里的内容仍对模型可见。** 如果选区很大，裁剪范围可能覆盖整张图。在线生成会使用你的账号或 API 额度。

Windows 版也可以打开原图后导入已有的 AI 生成图，在本地完成对齐、合成和导出，无需调用在线模型。

</details>

<details>
<summary><strong>能获取模型，为什么生成失败？</strong></summary>

先确认服务商已为当前账号开通图片编辑权限，且额度充足。模型列表只能帮助筛选，纯文生图模型无法按原图编辑。使用参考图或草稿时，还需要模型能同时接收多张图片。

标准 OpenAI 兼容服务可填 Base URL 或完整的 `/images/edits` 地址。若服务通过 `/images/generations` 接收参考图，请填写完整地址，并确认支持内嵌图片、2K 输出和 Base64 图片返回。只返回图片链接的服务暂不适用。

</details>

<details>
<summary><strong>支持哪些图片格式？退出后能继续吗？</strong></summary>

可以打开 PNG、JPEG 和 WebP，结果保存为 PNG。Windows 支持最高 2,400 万像素，单边不超过 16,384 像素。Android 遇到超过 600 万像素或单边超过 8,192 像素的图片，会先询问是否缩小。确认后按缩小后的尺寸编辑和保存，原文件保留。

退出前请保存想保留的结果。下次打开导出的 PNG 即可继续修改，之前的选区和草稿不会随图片保存。

</details>

## 开源与贡献

叠像的 Windows 和 Android 源码采用 [MIT 许可证](LICENSE)。你可以使用、修改、分发和商用。分发软件副本或其中的重要部分时，请一并保留版权声明和许可声明。第三方组件和另行标注的素材沿用各自的许可。

欢迎在 [Issues](https://github.com/xyy54323/PixelLock/issues) 反馈问题或提出建议，也欢迎提交 [Pull Request](https://github.com/xyy54323/PixelLock/pulls)。报告问题时请附上平台、版本、复现步骤和预期结果。分享截图或日志前，请遮住密钥和私人图片。

<details>
<summary><strong>从源码运行 Windows 版</strong></summary>

安装 Git 和 Node.js 24，在 PowerShell 中执行以下命令。

```powershell
git clone https://github.com/xyy54323/PixelLock.git
Set-Location PixelLock
npm.cmd ci
npm.cmd start
```

从源码首次启动时会下载约 45 MB 的[智能选择模型](https://huggingface.co/Acly/MobileSAM)并校验文件。之后可离线使用智能选择。第三方模型和推理组件的来源与许可见[第三方声明](third_party/smart/NOTICE.txt)。

关闭应用后，可用 `npm.cmd test` 运行单元测试，`npm.cmd run test:desktop` 检查桌面编辑和设置流程，`npm.cmd run test:smart` 在内置示例上实测智能选择。

</details>
