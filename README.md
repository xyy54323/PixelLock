<p align="center">
  <img src="assets/mark.svg" width="76" height="76" alt="叠像图标">
</p>

<h1 align="center">叠像 · PixelLock</h1>

<p align="center">
  <strong>AI 局部重绘，选区外的像素保持原样。</strong>
</p>

<p align="center">
  <a href="https://github.com/xyy54323/PixelLock/releases/download/v1.1.2/PixelLock-Setup-1.1.2.exe"><img src="docs/images/windows.svg" width="164" alt="下载 Windows 64 位安装包 1.1.2"></a>
  &nbsp;
  <a href="https://github.com/xyy54323/PixelLock/releases/download/v1.1.2/PixelLock-Android-1.1.2.apk"><img src="docs/images/android.svg" width="164" alt="下载 Android 8.0 及以上版本 APK 1.1.2"></a>
</p>

<p align="center">
  <a href="#效果预览">效果预览</a> ·
  <a href="#快速上手">快速上手</a> ·
  <a href="https://github.com/xyy54323/PixelLock/releases/latest">版本与校验</a> ·
  <a href="https://github.com/xyy54323/PixelLock/issues">问题反馈</a>
</p>

<p align="center">
  <img src="docs/images/desktop.png" width="100%" alt="Windows 版对比视图，滑动分隔线查看灯塔由蓝变红，远山、海面和房屋保持原样">
  <br>
  <sub>Windows 版 · 灯塔改色前后对比。本次合成改变了 35,586 个像素，选区外及保护区变化为 0。</sub>
</p>

## 效果预览

### 移除小船，保留水面的波光

把船身、桅杆和倒影一起涂进选区，输入「去掉小船，沿着周围的波纹补全水面」。叠像会自动对齐生成图，根据周围的水色校正局部偏色，再把选区内的结果合成到原图上。

| 原图 | 去除小船并自动校色后 |
| :---: | :---: |
| ![原图中的帆船和水面倒影](docs/images/boat-before.png) | ![移除帆船和倒影后，同一位置的水纹与反光](docs/images/boat-corrected.png) |

### 在电脑上把彩色草稿变成热气球

先涂抹或框选天空，再点左侧 **「画板」**（`D`）。在右侧选颜色和粗细，沿着原图画出热气球。亮区可以落笔，暗区和保护区保持原样。可以用 16 个常用色，也可以点颜色框自定义。

<p align="center">
  <img src="docs/images/desktop-board.png" width="100%" alt="Windows 画板模式，在天空选区用红色、黄色和蓝色画出热气球草稿">
  <br>
  <sub>Windows 版 · 在原图上画草稿，用颜色指示不同部位</sub>
</p>

画好后点 **「AI 生成」**，确认原图范围、选区和草稿，再点「开始生成」。下面的热气球由叠像 Windows 版调用本机 Codex 生成，三张图展示同一范围。

| 原图局部 | 发送的彩色草稿 | 生成并合成后 |
| :---: | :---: | :---: |
| ![落日与远山上方的天空](docs/images/balloon-before.png) | ![红色球囊、两道黄带、深蓝吊绳和棕色吊篮的草稿](docs/images/balloon-sketch.png) | ![按草稿绘制的热气球，夕阳照亮球囊边缘](docs/images/balloon-after.png) |

<p align="center">
  <a href="docs/images/balloon-result.png">查看完整合成图（1600 × 1000 PNG）</a> ·
  <a href="docs/images/balloon-send.png">发送预览</a> ·
  <a href="docs/images/balloon-editor.png">合成界面</a>
</p>

这次合成改变了 174,773 个像素，选区外变化为 0。灯塔、海面和帆船都保留了原样。

<details>
<summary><strong>查看这次使用的提示词</strong></summary>

> 按草稿的位置、轮廓和配色画一只朱红色热气球，球囊上有两道弧形的金黄色横带，下方是深蓝色吊绳和棕色藤编吊篮。让夕阳勾亮球囊边缘，延续原画的复古插画风格和纸张颗粒。保留原有的云、飞鸟、落日和远山。

</details>

点「完成绘画」可以回去调整选区，本轮笔迹会保留。换到下一轮时画板会清空，导出的 PNG 只包含合成结果。

| 画板操作 | 快捷键 |
| --- | --- |
| 画笔、橡皮 | `B`、`E` |
| 减小、增大笔刷 | `[`、`]` |
| 撤销、重做笔迹 | `Ctrl+Z`、`Ctrl+Shift+Z` |
| 平移、缩放 | 按住空格拖动、滚轮缩放 |
| 完成绘画 | `Esc` |

### 在手机上画草稿

在手机上单指涂抹或框选水面，双指缩放查看细节。打开「局部重绘」里的「画草稿」，直接沿着底图画出船帆和船身。点「使用草稿」后，可以加一句「按草稿的轮廓画一艘木帆船，延续原图的插画风格」。

<p align="center">
  <img src="docs/images/android-home.png" width="31%" alt="Android 版打开海岸灯塔插画">
  <img src="docs/images/android-selected.png" width="31%" alt="框选水面，松手后绿色选区保持可见">
  <img src="docs/images/android-sketch.png" width="31%" alt="在选区内画出帆船草稿，指定船的位置和比例">
  <br>
  <sub>Android 版 · 打开原图 → 框选水面 → 画出帆船轮廓</sub>
</p>

### 用照片替换物品

点「添加参考图」，再写「把小船换成参考图里的红帆船」。每次可以用一张参考图或一幅草稿，需要模型支持多图编辑。模型会参考图片重新绘制，细节可能与参考图不同。

## 快速上手

| 平台 | 安装 | 可用的编辑方式 |
| --- | --- | --- |
| Windows 64 位 | [下载安装程序](https://github.com/xyy54323/PixelLock/releases/download/v1.1.2/PixelLock-Setup-1.1.2.exe)，运行后选择安装位置 | 本机 Codex、兼容图片编辑的 API、离线导入已有生成图 |
| Android 8.0 及以上 | [下载 APK](https://github.com/xyy54323/PixelLock/releases/download/v1.1.2/PixelLock-Android-1.1.2.apk)，在手机上打开安装 | 兼容图片编辑的 API |

1. **连接模型**　点「API」，填写服务商的接口地址和密钥，点「获取模型」或直接填写图像编辑模型名，再点「保存并使用」。Windows 用户也可在「AI 生成」里选择已登录并支持生图的本机 Codex。
2. **圈出要改的部分**　打开图片，用「修改」涂抹或「框选」画出绿色区域。选区外自动保留。想在选区内保留文字、人脸等细节，用「保护」把它们标蓝。
3. **描述修改内容**　电脑可先切到「画板」画草稿，再点「AI 生成」。手机点「局部重绘」后可画草稿。也可以只输入文字或添加参考图。检查将要发送的内容，再点「开始生成」。
4. **对比并保存**　电脑拖动「对比」分隔线，或切到「差异」查看实际变化的像素。手机按住对比按钮查看原图。满意后，电脑点「导出 PNG」，手机点「保存」。

想接着改下一处，先点 **「继续编辑」**。当前合成图会成为下一轮的原图，原来的选区会清空。直接再次生成则会从本轮原图重试。

## 常见问题

<details>
<summary><strong>选区外为什么能保持原样？</strong></summary>

即使模型重新画了背景，叠像在本地合成时也只取绿色选区内允许修改的部分。选区外和蓝色保护区直接沿用本轮原图的像素。像素校验能确认修改范围，接缝和纹理是否自然仍需放大查看。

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
