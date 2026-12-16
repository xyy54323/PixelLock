// Keep the installation step transactional. Closing or cancelling a request
// never changes the current image, mask, previous round or export state.
class Repaint {
  constructor(install,notify) {
    this.install = install
    this.notify = notify
    this.options = {}
    this.dialog = document.getElementById('generateDialog')
    for (const el of this.dialog.querySelectorAll('[id]')) this[el.id] = el
    this.settings = new ApiSettings(config => {
      if (this.dialog.open) this.update(config)
      else notify(config.hasKey ? 'API 设置已加密保存' : '已清除 API 设置')
    })
    this.configure.onclick = () => this.settings.open(this.config)
    this.promptHint = this.prompt.placeholder
    this.originalTitle = this.redrawTitle.lastChild.nodeValue
    this.originalAction = this.generate.lastChild.nodeValue
    this.addReference.onclick = this.replaceReference.onclick = () => this.referenceFile.click()
    this.referenceFile.onchange = () => {
      const file = this.referenceFile.files[0]
      this.referenceFile.value = ''
      if (file) this.loadReference(file)
    }
    this.removeReference.onclick = () => this.setReference(null)
    const preview = document.getElementById('referenceView'), large = document.getElementById('referenceLarge')
    this.viewReference.onclick = () => {
      const {width,height} = this.reference
      document.getElementById('referenceTitle').textContent = this.referenceLabel.textContent+' · '+width+' × '+height
      large.width = width
      large.height = height
      large.getContext('2d').putImageData(this.reference,0,0)
      preview.showModal()
    }
    document.getElementById('closeReference').onclick = () => preview.close()
    preview.onclose = () => { if (!preview.open) large.width = large.height = 1 }
    this.closeGenerate.onclick = () => this.dialog.close()
    this.prompt.oninput = () => this.controls()
    this.generate.onclick = () => this.submit()
    this.stop.onclick = () => this.cancel()
    this.dialog.oncancel = e => { if (this.running) e.preventDefault() }
    this.dialog.onclose = () => {
      if (this.dialog.open) return
      this.resetOptions()
      this.setReference(null)
      this.doc = this.crop = this.guide = this.photo = null
      this.sendPhoto.width = this.sendMask.width = 1
    }
  }
  resetOptions() {
    if (this.options.repair) {
      this.referenceRow.hidden = false
      this.redrawTitle.lastChild.nodeValue = this.originalTitle
      this.generate.lastChild.nodeValue = this.originalAction
      this.prompt.value = this.originalPrompt
    }
    this.options = {}
  }
  async loadReference(file) {
    if (this.options.repair || !this.dialog.open || this.reading || this.running) return
    const token = this.reading = {}
    this.generationError.hidden = true
    this.controls()
    try {
      const result = await Imaging.reference(file)
      if (this.reading === token && this.dialog.open && result) this.setReference(result)
    } catch (error) {
      if (this.reading !== token || !this.dialog.open) return
      this.generationError.textContent = (this.reference ? '未更换，已保留原参考图。' : '未添加参考图。')+
        (error.message || '请重新选择图片。')
      this.generationError.hidden = false
      this.generationError.scrollIntoView({block:'nearest'})
    } finally {
      if (this.reading === token) {
        this.reading = null
        this.controls()
      }
    }
  }
  setReference(image,sketch = false) {
    this.reading = null
    this.reference = image
    this.sketch = sketch
    this.generationError.hidden = true
    this.referenceRow.classList.toggle('attached',!!image)
    this.addReference.hidden = !!image
    this.viewReference.hidden = this.replaceReference.hidden = this.removeReference.hidden = !image
    this.sendReference.width = image?.width || 1
    this.sendReference.height = image?.height || 1
    if (image) this.sendReference.getContext('2d').putImageData(image,0,0)
    this.referenceLabel.textContent = sketch ? '草稿' : '参考图'
    this.removeReference.textContent = sketch ? '本次移除' : '移除'
    this.promptLabel.textContent = image ? '补充说明（可选）' : '想改什么？'
    this.prompt.placeholder = sketch ? '按画板草稿的位置、轮廓和配色生成。可补充主体和材质。' :
      image ? '可按参考图替换主体，也可按草稿生成。例如，按草稿画一艘帆船。' : this.promptHint
    this.describeUpload()
    this.controls()
  }
  controls() {
    const busy = !!(this.running || this.reading)
    this.generate.disabled = busy || !this.config?.hasKey || (!this.reference && !this.prompt.value.trim())
    this.referenceAction.textContent = this.reading ? '正在读取…' : '添加参考图'
    this.addReference.disabled = this.replaceReference.disabled =
      this.viewReference.disabled = this.removeReference.disabled = busy
    this.generate.hidden = !!this.running
    this.stop.hidden = !this.running
    this.stop.disabled = !!this.canceled
    this.prompt.disabled = this.configure.disabled = this.closeGenerate.disabled = !!this.running
  }
  update(config) {
    this.config = config
    this.modelName.textContent = config.hasKey ? config.model : '尚未配置 API'
    this.host.textContent = config.baseUrl || '点击设置服务地址与模型'
    this.generationError.hidden = true
    this.selection = config.baseUrl?.endsWith('/images/generations') ? EditPatch.promptRegion(this.guide) : null
    this.describeUpload()
    this.progress.textContent = this.options.apply ? '完成后自动应用移动' :
      this.options.repair ? '预览原位修补与新位置光影' :
      this.doc.patch ? '重绘会从本轮原图开始' : '选区外像素由本机保留'
    this.controls()
  }
  describeUpload() {
    if (!this.config?.hasKey) {
      this.disclosure.textContent = '请先在「API 设置」填写服务地址、密钥和图像模型。'
      return
    }
    const mask = !this.selection ? '透明蒙版' : this.selection.rectangular ? '选区坐标' : '选区坐标、黑白选区图'
    const ref = this.sketch ? '、手绘草稿' : this.reference ? '、参考图' : ''
    this.disclosure.textContent = '将向上方服务发送裁剪图'+ref+'、'+mask+'和提示词。保护区内容仍可见，费用由服务商收取。'
  }
  async open(doc,options = {}) {
    if (this.dialog.open || this.opening) return
    this.opening = true
    try {
      this.resetOptions()
      this.setReference(null)
      const crop = EditPatch.prepare(doc.base,doc.edit,doc.protect,{repair:options.repair})
      const {width,height} = crop.image
      const factor = Math.min(1,1536/Math.max(width,height))
      const w = Math.max(1,Math.round(width*factor)),h = Math.max(1,Math.round(height*factor))
      const photo = Imaging.resize(crop.image,w,h), guide = Imaging.resize(crop.mask,w,h)
      // Hidden RGB belongs to the local image only.
      const visible = new ImageData(photo.data.slice(),w,h)
      let selected = false
      for (let i = 0; i < guide.data.length; i += 4) {
        if (!visible.data[i+3]) visible.data[i] = visible.data[i+1] = visible.data[i+2] = 0
        const bit = guide.data[i] >= 128 ? 255 : 0
        guide.data[i] = guide.data[i+1] = guide.data[i+2] = bit
        if (bit) selected = true
      }
      if (!selected) throw new Error('选区过细，请加粗笔画或缩小选区跨度。')
      for (const [canvas,image] of [[this.sendPhoto,visible],[this.sendMask,guide]]) {
        canvas.width = w
        canvas.height = h
        canvas.getContext('2d').putImageData(image,0,0)
      }
      this.dimensions.textContent = (options.repair ? '原位与新位置 · ' : '发送范围 · ')+w+' × '+h
      Object.assign(this,{doc,crop,photo:visible,guide,canceled:false})
      const sketch = !options.repair && doc.board?.reference(crop.box,guide)
      if (sketch) this.setReference(sketch,true)
      this.options = options
      if (options.repair) {
        this.referenceRow.hidden = true
        this.redrawTitle.lastChild.nodeValue = 'AI 智能移动'
        this.generate.lastChild.nodeValue = options.apply ? '生成并应用' : '生成预览'
        this.originalPrompt = this.prompt.value
        this.promptLabel.textContent = '原位背景与新位置光影'
        this.prompt.placeholder = '描述如何补全原位、融合新位置的光影。'
        this.prompt.value = options.prompt(crop.box)
        this.prompt.setSelectionRange(0,0)
      }
      this.update({})
      this.configure.disabled = true
      this.dialog.showModal()
      this.dialog.scrollTop = 0
      if (options.repair) this.prompt.scrollTop = 0
      const config = await window.desktop.readApi()
      if (!this.dialog.open) return
      this.update(config)
      if (!config.hasKey) this.settings.open(config)
    } catch (error) {
      if (this.dialog.open) this.dialog.close()
      this.resetOptions()
      this.notify(error.message)
    } finally { this.opening = false }
  }
  cancel() {
    if (!this.running || this.canceled) return
    this.canceled = true
    this.step = '正在取消'
    this.controls()
    if (this.sent) Phone.cancel().catch(() => {})
  }
  async submit() {
    if (this.generate.disabled || !this.doc || this.running) return
    this.running = true
    this.sent = this.canceled = false
    this.generationError.hidden = true
    this.controls()
    const start = Date.now()
    this.step = '正在准备'
    const tick = () => { this.progress.textContent = this.step+' · '+Math.floor((Date.now()-start)/1000)+' 秒' }
    tick()
    const timer = setInterval(tick,1000)
    try {
      let stencil = this.guide
      if (!this.selection) {
        const data = stencil.data.slice()
        for (let i=0; i<data.length; i+=4) data[i+3] = 255-data[i]
        stencil = {width:stencil.width,height:stencil.height,data}
      }
      const image = await Phone.base64(await ImagePng.encode(this.photo))
      const mask = await Phone.base64(await ImagePng.encode(stencil))
      const reference = this.reference && !this.canceled ? await Phone.base64(await ImagePng.encode(this.reference)) : undefined
      if (this.canceled) return
      const {baseUrl,model} = this.config
      this.step = '正在生成'
      this.sent = true
      const output = await Phone.generate({
        config:{baseUrl,model},prompt:this.prompt.value.trim(),image,mask,selection:this.selection,
        reference,sketch:this.sketch || undefined,move:this.options.repair || undefined
      })
      this.sent = false
      if (this.canceled || output.canceled) { this.canceled = true; return }
      if (!output.ok || !output.image) throw new Error(output.error || '没有收到图片，请检查模型设置。')
      this.step = '对齐与校色'
      const result = await this.align(await Imaging.decode(output.image))
      if (this.canceled) return
      if (this.options.repair) await this.options.install(result.generated,result.estimate)
      else this.install(result)
      // Restore the normal prompt before applying the move starts a new round.
      const apply = this.options.apply
      this.resetOptions()
      this.dialog.close()
      apply?.()
    } catch (error) {
      if (!this.canceled) {
        this.generationError.textContent = error.message || '本次生成失败，请检查 API 设置。'
        this.generationError.hidden = false
        this.generationError.scrollIntoView({block:'nearest'})
      }
    } finally {
      clearInterval(timer)
      this.running = this.sent = false
      this.progress.textContent = this.canceled ? '已取消，当前图片未替换' : '本次操作结束'
      this.controls()
    }
  }
  async align(returned) {
    const {box,image:source} = this.crop, {width:w,height:h} = box
    const {base,edit,protect} = this.doc
    const selection = EditPatch.selection(edit,protect,base.width,box)
    let patch
    if (Math.abs(1-returned.width*h/(returned.height*w)) > .035) {
      const src = new OffscreenCanvas(returned.width,returned.height)
      src.getContext('2d').putImageData(returned,0,0)
      const ctx = new OffscreenCanvas(w,h).getContext('2d')
      const scale = Math.max(w/returned.width,h/returned.height)
      const rw = returned.width*scale,rh = returned.height*scale
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(src,(w-rw)/2,(h-rh)/2,rw,rh)
      src.width = 0
      patch = ctx.getImageData(0,0,w,h)
    } else patch = EditPatch.resizeGenerated(source,returned,selection,Imaging.resize)
    const estimate = await Imaging.estimate(source,patch,selection).catch(() => null)
    const region = EditPatch.selection(edit,protect,base.width,box,true)
    // ObjectMove registers the patch and blends the two repair areas separately.
    if (this.options.repair) return {generated:{box,source,patch,region},estimate}
    const transform = EditPatch.registration(estimate,box)
    const {image,coverage} = Imaging.transform(patch,transform?.ok ? transform : {})
    const corrected = EditPatch.matchColor(source,image,region,coverage)
    return {image:corrected,box,coverage,matched:corrected !== image,aligned:!!transform?.ok}
  }
}
