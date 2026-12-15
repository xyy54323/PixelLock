'use strict'

class SmartSelection {
  constructor(view, onApply, onExit, onState) {
    this.view = view
    this.onApply = onApply
    this.onExit = onExit
    this.onState = onState
    this.serial = 0
    this.mode = 'replace'
    this.status = document.getElementById('smartStatus')
    this.expand = document.getElementById('smartExpand')
    this.confirm = document.getElementById('smartApply')
    this.cancel = document.getElementById('smartCancel')
    this.modes = document.querySelectorAll('#smartModes button')
    for (const button of this.modes) button.onclick = () => this.setMode(button.dataset.merge)
    this.confirm.onclick = () => this.apply()
    this.cancel.onclick = () => this.reset()
    document.getElementById('smartExit').onclick = () => this.onExit()
  }

  get pending() { return this.working || !!this.session }

  update(state, text) {
    this.working = state === 'busy'
    this.status.dataset.state = state
    this.status.textContent = text
    this.confirm.disabled = this.working || !this.view.smartPreview
    this.cancel.disabled = !this.pending
    this.onState()
  }

  reset(repaint = true) {
    this.serial++
    this.session = this.view.smartPreview = null
    this.update('idle','点击物体，沿轮廓粗圈，或在物体上划一笔。')
    if (repaint) this.view.paint()
  }

  setMode(mode) {
    this.mode = mode
    for (const b of this.modes) b.setAttribute('aria-pressed',b.dataset.merge === mode)
    if (this.view.smartPreview) {
      this.view.smartPreview.mode = mode
      this.view.tint()
    }
  }

  // Keep the contour of a small object at high resolution. A lasso acts as
  // a prompt, not a hard boundary; retain context on all four sides.
  crop(base,box) {
    if (!box) return {x:0,y:0,width:base.width,height:base.height}
    const size = Math.max(128,Math.ceil(2.75 * Math.max(box.width,box.height)))
    const width = Math.min(base.width,size), height = Math.min(base.height,size)
    const center = (x,w,limit,s) => Math.max(0,Math.min(limit-s,Math.round(x + (w-s)/2)))
    return {x:center(box.x,box.width,base.width,width),y:center(box.y,box.height,base.height,height),width,height}
  }

  prepare(base,crop) {
    const scale = 1024 / Math.max(crop.width,crop.height)
    const width = Math.max(1,Math.round(crop.width*scale))
    const height = Math.max(1,Math.round(crop.height*scale))
    const src = new OffscreenCanvas(crop.width,crop.height)
    const dst = new OffscreenCanvas(width,height)
    src.getContext('2d').putImageData(base,-crop.x,-crop.y)
    const ctx = dst.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(src,0,0,width,height)
    src.width = 0
    const rgba = new Uint8Array(ctx.getImageData(0,0,width,height).data.buffer)
    return {width,height,rgba}
  }

  restore(result,crop) {
    const {width,height,mask} = result
    if (!(mask instanceof Uint8Array) || mask.length !== width * height) throw new Error('无法读取选区。')
    const image = new ImageData(width,height), pixels = new Uint32Array(image.data.buffer)
    for (let i = 0; i < pixels.length; i++) if (mask[i]) pixels[i] = 0xffffffff
    const resized = Imaging.resize(image,crop.width,crop.height,'low')
    const data = new Uint8Array(crop.width*crop.height)
    for (let i = 0; i < data.length; i++) if (resized.data[i*4+3] >= 128) data[i] = 255
    return data
  }

  preview(fresh = false) {
    if (!this.session) return
    const {crop,raw} = this.session
    const radius = +this.expand.value
    const mask = radius ? SmartMask.expand(raw,crop.width,crop.height,radius) : raw
    const doc = this.view.doc
    let count = 0
    for (let y = 0, i = 0; y < crop.height; y++) {
      let pixel = (y+crop.y)*doc.base.width+crop.x
      for (let x = 0; x < crop.width; x++, pixel++, i++) {
        if (mask[i] && !doc.protect[pixel]) count++
      }
    }
    this.view.smartPreview = {box:crop,mask,mode:this.mode}
    this.view.overlay = true
    this.view.paint()
    if (fresh || !this.working) this.update('ready','已识别 ' + count.toLocaleString('zh-CN') + ' 像素。按 Enter 应用。')
  }

  async gesture(path,{alt,shift,zoom}) {
    const view = this.view, doc = view.doc
    const serial = ++this.serial
    const previous = this.session
    const gesture = SmartMask.gesture(path,zoom)
    const refine = previous && gesture.kind !== 'lasso'
    if (!refine && (alt || shift)) this.setMode(alt ? 'subtract' : 'add')
    const box = refine ? previous.box : gesture.box
    const points = [
      ...(refine ? previous.points : []),
      ...gesture.points.map(p => ({...p,positive:!(refine && alt)}))
    ]
    if (points.length > 64) return this.update('error','标记过多，请重新圈选目标。')
    let crop = refine ? previous.crop : this.crop(doc.base,box)
    if (points.some(p => p.x < crop.x || p.y < crop.y || p.x >= crop.x+crop.width || p.y >= crop.y+crop.height)) {
      crop = this.crop(doc.base,null)
    }
    this.update('busy',refine ? '正在调整选区…' : '正在本机识别物体…')
    try {
      if (!window.desktop?.segment) throw new Error('请在 Windows 版中使用智能选择。')
      const image = refine && crop === previous.crop ? previous.image : this.prepare(doc.base,crop)
      const sx = image.width/crop.width, sy = image.height/crop.height
      const scalePoint = p => ({x:(p.x-crop.x)*sx,y:(p.y-crop.y)*sy})
      const result = await window.desktop.segment({
        ...image,points:points.map(p => ({...scalePoint(p),positive:p.positive})),
        box:box && {...scalePoint(box),width:box.width*sx,height:box.height*sy}
      })
      if (serial !== this.serial || doc !== view.doc || view.tool !== 'smart') return
      if (!result?.ok) throw new Error(result?.error || '未识别到物体，请重新圈选。')
      const original = this.restore(result,crop)
      const radius = Math.max(6,Math.min(8,Math.ceil(4 / Math.min(sx,sy))))
      const raw = SmartMask.recoverOutline(original,doc.base,crop,doc.protect,radius)
      // Never let the extension of a fully protected object select its background.
      if (!raw.some((value,i) => value && !doc.protect[(crop.y+Math.floor(i/crop.width))*doc.base.width+crop.x+i%crop.width])) {
        throw new Error('没有可选的像素，请检查保护区或重新圈选。')
      }
      this.session = {crop,box,points,image,raw}
      this.preview(true)
    } catch (error) {
      if (serial === this.serial) this.update('error',error.message)
    }
  }

  apply() {
    if (this.confirm.disabled || this.view.drag || this.view.tool !== 'smart') return
    const {mask,box,mode} = this.view.smartPreview
    const history = this.view.doc.history
    history.begin()
    try {
      history.applyMask(mask,box,mode)
      const changed = history.commit()
      this.onApply(changed)
    } catch (error) {
      history.cancel()
      this.update('error',error.message)
    }
  }
}
