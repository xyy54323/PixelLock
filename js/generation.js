// A generation works from the original pixels. Nothing becomes the current
// candidate until the image is decoded, resized and registration is complete.
class Generation {
  constructor(install, notify) {
    this.install = install
    this.dialog = document.getElementById('generateDialog')
    for (const el of this.dialog.querySelectorAll('[id]')) this[el.id] = el
    this.serial = 0
    this.running = false
    this.options = {}
    this.settings = new DesktopSettings(config => {
      this.remember(config.hasKey)
      if (this.dialog.open) {
        this.renderApi(config)
        this.prompt.focus()
      } else notify(config.hasKey ? '已保存设置，「AI 生成」将使用 API' : '已清除 API 设置和密钥')
    })
    this.providerCodex.onclick = () => this.choose(false)
    this.providerApi.onclick = () => this.choose(true)
    this.editApi.onclick = () => this.settings.open(this.config)
    this.generate.onclick = () => this.submit()
    this.prompt.oninput = () => this.controls()
    this.originalHint = this.prompt.placeholder
    this.addReference.onclick = this.replaceReference.onclick = () => this.referenceFile.click()
    this.removeReference.onclick = () => {
      this.generationError.hidden = true
      this.setReference(null)
      this.addReference.focus()
    }
    this.referenceFile.onchange = () => {
      this.loadReference(this.referenceFile.files)
      this.referenceFile.value = ''
    }
    this.dialog.ondragover = event => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      if (!this.options.repair && !this.running && !this.reading) this.referenceBox.classList.add('receiving')
    }
    this.dialog.ondragleave = event => {
      if (!this.dialog.contains(event.relatedTarget)) this.referenceBox.classList.remove('receiving')
    }
    this.dialog.ondrop = event => {
      this.referenceBox.classList.remove('receiving')
      event.preventDefault()
      event.stopPropagation()
      this.loadReference(event.dataTransfer.files)
    }
    this.dialog.onpaste = event => {
      if (!event.clipboardData.files.length) return
      event.preventDefault()
      this.loadReference(event.clipboardData.files)
    }
    this.closeGeneration.onclick = () => this.dialog.close()
    this.checkCodex.onclick = () => this.check()
    this.cancelGeneration.onclick = () => this.cancel()
    this.dialog.oncancel = e => { if (this.running) e.preventDefault() }
    this.dialog.onclose = () => {
      if (this.dialog.open) return
      this.serial++
      this.resetOptions()
      this.setReference(null)
      this.prepared = this.input = this.doc = null
      this.sendPhoto.width = this.sendMask.width = 1
    }
    window.desktop?.onGenerationProgress(step => {
      if (this.running && !this.canceled) this.progress(step)
    })
  }
  resetOptions() {
    if (this.options.repair) {
      this.dialog.classList.remove('repair')
      this.referenceBox.hidden = false
      this.generationTitle.lastChild.nodeValue = this.originalTitle
      this.generate.lastChild.nodeValue = this.originalAction
      this.inputScene.textContent = '原图范围'
      this.prompt.value = this.originalPrompt
    }
    this.options = {}
  }
  async loadReference(files) {
    if (this.options.repair || !this.dialog.open || this.running || this.reading || !files.length) return
    const task = this.reading = {}
    this.generationError.hidden = true
    this.controls()
    try {
      if (files.length !== 1) throw new Error('请一次选择一张参考图。')
      const file = files[0]
      const image = await Imaging.reference(file)
      if (this.reading === task && this.dialog.open && image) this.setReference(image,file.name)
    } catch (error) {
      if (this.reading !== task || !this.dialog.open) return
      const message = this.reference ? '更换失败，已保留当前预览。' : '未添加参考图。'
      this.generationError.textContent = message + (error.message || '请重新选择图片。')
      this.generationError.hidden = false
    } finally {
      if (this.reading === task) {
        this.reading = null
        this.controls()
      }
    }
  }
  setReference(image,name,sketch = false) {
    // Closing the dialog also invalidates pending decodes and releases the pixels.
    this.reading = null
    this.reference = image
    this.sketch = sketch
    this.referenceBox.classList.remove('receiving')
    this.addReference.hidden = !!image
    this.sendReference.hidden = this.removeReference.hidden = this.replaceReference.hidden = !image
    this.sendReference.width = image?.width || 1
    this.sendReference.height = image?.height || 1
    this.sendReference.title = image ? name + ' · ' + image.width + ' × ' + image.height : ''
    if (image) this.sendReference.getContext('2d').putImageData(image,0,0)
    this.referenceLabel.textContent = sketch ? '草稿' : image ? '参考图' : '参考图（可选）'
    this.removeReference.title = sketch ? '本次不发送草稿，保留画板上的笔迹' : '移除参考图'
    this.removeReference.setAttribute('aria-label',this.removeReference.title)
    this.removeReference.textContent = sketch ? '本次移除' : '移除'
    this.promptLabel.textContent = image ? '补充说明（可选）' : '想改什么？'
    this.prompt.placeholder = sketch ? '按草稿的轮廓和位置生成。可以补充主体、颜色和材质。' :
      image ? '可按参考图替换主体，也可按草稿生成。例如，按草稿画一艘帆船。' : this.originalHint
    this.describeUpload()
    this.controls()
  }
  describeUpload() {
    if (this.api && !this.config?.hasKey) {
      this.disclosure.textContent = '请先在「API 设置」填写服务地址、密钥和图像模型。'
      return
    }
    const guide = !this.api ? '黑白选区图' : !this.apiSelection ? '透明蒙版' :
      this.apiSelection.rectangular ? '选区坐标' : '选区坐标、黑白选区图'
    const provider = this.api ? '上方 API，由服务商计费' : 'Codex，消耗 Codex 额度'
    const reference = this.sketch ? '、手绘草稿' : this.reference ? '、参考图' : ''
    this.disclosure.textContent = '开始生成后，裁剪图' + reference + '、' + guide + '和提示词将发往' + provider +
      '。保护区内容仍可见，合成时保留原像素。'
  }
  controls() {
    this.generate.disabled = this.running || this.checking || !this.ready || !!this.reading || (!this.reference && !this.prompt.value.trim())
    this.addReference.disabled = this.replaceReference.disabled = this.removeReference.disabled =
      !!this.options.repair || this.running || !!this.reading
    this.referenceAction.textContent = this.reading ? '正在读取…' : '添加参考图'
    this.generate.hidden = this.running
    this.cancelGeneration.hidden = !this.running
    this.cancelGeneration.disabled = this.canceled
    this.closeGeneration.disabled = this.running
    this.prompt.disabled = this.running
    this.checkCodex.disabled = this.running || this.checking
    this.providerApi.disabled = this.providerCodex.disabled = this.running
    this.editApi.disabled = this.running || this.checking
    this.dialog.classList.toggle('working', this.running)
  }
  progress(step) {
    const steps = {
      preparing:'准备图像与蒙版', sending:this.api ? '正在等待 API 生成图片' : '正在发送至 Codex',
      working:this.options.repair ? '正在等待 Codex 生成图片' : 'Codex 正在分析修改要求',
      generating:'Codex 正在生成图片', receiving:'正在接收图片', aligning:'正在对齐局部图像',
      stopping:'正在取消生成'
    }
    this.step = steps[step] || '正在处理'
    this.showTime()
  }
  showTime() {
    const elapsed = Math.floor((Date.now() - this.started) / 1000)
    this.generationProgress.textContent = this.running ? this.step + ' · ' + elapsed + ' 秒' :
      this.options.apply ? '一次生成原位背景和新位置光影，完成后自动应用。' :
      this.options.repair ? '同时预览两处效果。位置不变时应用不会重复生成。' :
      this.doc?.candidate ? '从本轮原图重绘。要保留当前效果，请先点「继续编辑」' :
      this.doc?.round > 1 ? '本轮原图为第 ' + (this.doc.round - 1) + ' 轮的合成图' :
      '结果将作为新候选图，可切回上一版'
  }
  remember(api) {
    try { localStorage.setItem('generationProvider',api ? 'api' : 'codex') } catch {}
  }
  async choose(api) {
    if (this.running) return
    this.api = api
    this.providerApi.setAttribute('aria-pressed',api)
    this.providerCodex.setAttribute('aria-pressed',!api)
    this.codexPanel.hidden = api
    this.apiPanel.hidden = !api
    this.generationError.hidden = true
    if (!api) {
      this.remember(false)
      this.describeUpload()
      return this.check()
    }
    const serial = ++this.serial
    this.ready = false
    this.checking = true
    this.apiStatus.textContent = '正在读取本机配置…'
    this.disclosure.textContent = ''
    this.controls()
    let config
    try { config = await window.desktop.readApi() }
    catch { config = {error:'无法读取 API 配置。'} }
    if (serial !== this.serial || !this.dialog.open) return
    this.renderApi(config)
    if (this.ready) this.remember(true)
    else this.settings.open(config)
  }
  renderApi(config) {
    this.config = config
    this.checking = false
    this.ready = !!config.hasKey
    this.generationError.hidden = true
    this.apiStatus.textContent = this.ready ? config.model + '\n' + config.baseUrl :
      config.error || '尚未配置 API'
    this.apiStatus.title = this.apiStatus.textContent
    this.apiSelection = config.baseUrl?.endsWith('/images/generations') ? EditPatch.promptRegion(this.input.mask) : null
    this.describeUpload()
    this.controls()
  }
  async check() {
    if (this.running) return
    const serial = ++this.serial
    this.checking = true
    this.ready = false
    this.controls()
    this.codexStatus.className = ''
    this.codexStatus.textContent = '正在检测本机 Codex…'
    let response
    try { response = await window.desktop.codexStatus() } catch {}
    if (serial !== this.serial || !this.dialog.open) return
    this.checking = false
    this.ready = !!response?.ok
    this.codexStatus.textContent = this.ready ? '已连接本机 Codex · ChatGPT 登录' :
      response?.error || '无法连接 Codex，请重新检测。'
    this.codexStatus.className = this.ready ? 'ready' : 'problem'
    this.controls()
  }
  open(doc, options = {}) {
    if (this.dialog.open) return
    this.resetOptions()
    this.setReference(null)
    this.doc = doc
    this.prepared = EditPatch.prepare(doc.base,doc.edit,doc.protect,{repair:options.repair})
    const { image, mask } = this.prepared
    const factor = Math.min(1,1536 / Math.max(image.width,image.height))
    const w = Math.max(1,Math.round(image.width * factor))
    const h = Math.max(1,Math.round(image.height * factor))
    const photo = Imaging.resize(image,w,h)
    const guide = Imaging.resize(mask,w,h)
    // Do not send any hidden RGB from fully transparent pixels. Keep the
    // original bytes untouched for local comparison and export.
    const visible = new ImageData(photo.data.slice(),w,h)
    let any = false
    for (let i = 0; i < visible.data.length; i += 4) {
      if (!visible.data[i+3]) visible.data[i] = visible.data[i+1] = visible.data[i+2] = 0
      const value = guide.data[i] >= 128 ? 255 : 0
      guide.data[i] = guide.data[i+1] = guide.data[i+2] = value
      if (value) any = true
    }
    if (!any) {
      this.prepared = this.doc = null
      throw new Error('选区缩小后没有可见的修改区域，请加粗笔画或缩小选区跨度。')
    }
    this.input = { image:visible, mask:guide }
    // Resolve against the current mask and crop, even after changing the selection.
    const sketch = !options.repair && doc.board?.reference(this.prepared.box,guide)
    if (sketch) this.setReference(sketch,'画板草稿',true)
    for (const [canvas, raster] of [[this.sendPhoto,visible],[this.sendMask,guide]]) {
      canvas.width = w
      canvas.height = h
      canvas.getContext('2d').putImageData(raster,0,0)
    }
    this.cropSize.textContent = w + ' × ' + h
    this.generationError.hidden = true
    this.canceled = false
    this.options = options
    if (options.repair) {
      this.dialog.classList.add('repair')
      this.referenceBox.hidden = true
      // The heading also contains the spark icon. Only change its text node.
      this.originalTitle = this.generationTitle.lastChild.nodeValue
      this.originalAction = this.generate.lastChild.nodeValue
      if (options.apply) this.generate.lastChild.nodeValue = '生成并应用'
      this.generationTitle.lastChild.nodeValue = 'AI 智能移动'
      this.inputScene.textContent = '原位与新位置'
      this.originalPrompt = this.prompt.value
      this.promptLabel.textContent = '原位背景与新位置光影'
      this.prompt.placeholder = '描述如何补全原位、融合新位置的光影。'
      this.prompt.value = options.prompt(this.prepared.box)
    }
    this.showTime()
    this.dialog.showModal()
    let api = false
    try { api = localStorage.getItem('generationProvider') === 'api' } catch {}
    this.choose(api)
    if (options.repair) this.prompt.setSelectionRange(0,0)
    this.prompt.focus()
    if (options.repair) this.prompt.scrollTop = 0
  }
  cancel() {
    if (this.canceled || !this.running) return
    this.canceled = true
    this.progress('stopping')
    this.controls()
    if (this.sent) window.desktop.cancelGeneration().catch(() => {})
  }
  async submit() {
    if (!this.doc || this.generate.disabled) return
    this.running = true
    this.sent = this.canceled = false
    this.started = Date.now()
    this.controls()
    this.generationError.hidden = true
    this.progress('preparing')
    const timer = setInterval(() => this.showTime(), 1000)
    try {
      const encode = async im => new Uint8Array(await (await ImagePng.encode(im)).arrayBuffer())
      let stencil = this.input.mask
      if (this.api && !this.apiSelection) {
        // Images Edits uses a transparent hole where our white preview is editable.
        const data = stencil.data.slice()
        for (let i = 0; i < data.length; i += 4) data[i+3] = 255 - data[i]
        stencil = {width:stencil.width,height:stencil.height,data}
      }
      const [image,mask,reference] = await Promise.all([
        encode(this.input.image),encode(stencil),this.reference && encode(this.reference)
      ])
      if (this.canceled) return
      this.sent = true
      const output = await window.desktop.generate({
        prompt:this.prompt.value.trim(), image, mask, ...(reference ? {reference} : {}), ...(this.sketch ? {sketch:true} : {}),
        move:!!this.options.repair,
        config:this.api ? this.config : undefined, selection:this.api ? this.apiSelection : undefined
      })
      this.sent = false
      if (this.canceled || output.canceled) { this.canceled = true; return }
      if (!output.ok) throw new Error(output.error || '没有收到图片，请重试。')
      this.progress('aligning')
      const returned = await Imaging.decode(new Blob([output.image]))
      const { box, image:source } = this.prepared
      const {width:w, height:h} = box
      const { base,edit,protect } = this.doc
      const selection = EditPatch.selection(edit,protect,base.width,box)
      const ratio = returned.width*h/(returned.height*w)
      // Most outputs preserve the crop ratio but use a different resolution.
      // If the canvas changed substantially, center-crop instead of stretching.
      let patch
      const reframed = Math.abs(1-ratio) > .035
      if (reframed) {
        const src = new OffscreenCanvas(returned.width,returned.height)
        src.getContext('2d').putImageData(returned,0,0)
        const ctx = new OffscreenCanvas(w,h).getContext('2d')
        const scale = Math.max(w/returned.width,h/returned.height)
        const rw = returned.width*scale, rh = returned.height*scale
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(src,(w-rw)/2,(h-rh)/2,rw,rh)
        patch = ctx.getImageData(0,0,w,h)
      } else patch = EditPatch.resizeGenerated(source,returned,selection,Imaging.resize)
      if (this.canceled) return
      const t = await Imaging.estimate(source,patch,selection).catch(() => null)
      if (this.canceled) return
      // Keep the request mask with the candidate. Later brush strokes must
      // never turn the removed subject into a color reference.
      const region = this.doc.protected ? EditPatch.selection(edit,protect,base.width,box,true) : selection
      const provider = this.api ? 'API · ' + this.config.model : 'Codex'
      const install = this.options.install ?? this.install
      await install({box,source,patch,reframed,region,provider},t)
      // Restore the editing prompt before the move creates a new round.
      const apply = this.options.apply
      if (apply) this.resetOptions()
      this.dialog.close()
      apply?.()
    } catch (error) {
      this.generationError.textContent = error.message || '本次生成未完成，请检查连接。'
      this.generationError.hidden = false
    } finally {
      clearInterval(timer)
      this.sent = this.running = false
      this.controls()
      this.showTime()
      if (this.canceled) this.generationProgress.textContent = '已取消，本次结果不会替换原图'
    }
  }
}
