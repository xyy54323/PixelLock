'use strict'

const smartHint = '点击物体，沿轮廓粗圈，或在物体上划一笔。'

class SmartSelection {
  constructor(view, onApply, onExit, onState) {
    this.view = view
    this.onApply = onApply
    this.onExit = onExit
    this.onState = onState
    this.serial = 0
    this.steps = []
    this.cursor = 0
    this.queue = []
    this.status = document.getElementById('smartStatus')
    this.expand = document.getElementById('smartExpand')
    this.confirm = document.getElementById('smartApply')
    this.cancel = document.getElementById('smartCancel')
    this.confirm.onclick = () => this.apply()
    this.cancel.onclick = () => this.reset()
    document.getElementById('smartExit').onclick = () => this.onExit()
  }

  get pending() { return this.working || !!this.cursor }
  get hasHistory() { return this.working || !!this.steps.length }
  get canUndo() { return this.pending }
  get canRedo() { return !this.working && this.cursor < this.steps.length }

  update(state, text) {
    this.working = state === 'busy'
    this.status.dataset.state = state
    this.status.textContent = text
    this.confirm.disabled = this.working || !this.view.smartPreview
    this.cancel.disabled = !this.hasHistory
    this.onState()
  }

  reset(repaint = true) {
    this.serial++
    this.steps.length = this.queue.length = this.cursor = 0
    this.view.smartPreview = null
    this.update('idle',smartHint)
    if (repaint) this.view.paint()
  }

  step(action) {
    if (action === 'undo' && this.canUndo) {
      if (this.queue.length) {
        this.queue.pop()
        return
      }
      if (this.working) this.serial++
      else this.cursor--
    } else if (action === 'redo' && this.canRedo) this.cursor++
    else return
    this.preview(true)
  }

  // Each positive gesture owns an independent object. A negative prompt
  // revises just that object, so undo can recover its previous shape.
  objects() {
    const objects = new Map()
    for (let i = 0; i < this.cursor; i++) {
      const step = this.steps[i]
      objects.set(step.id,step)
    }
    return [...objects.values()]
  }

  target(point) {
    const objects = this.objects().reverse()
    const x = Math.floor(point.x), y = Math.floor(point.y)
    let nearest, distance = Infinity
    for (const item of objects) {
      const {part} = item
      const dx = x-part.x, dy = y-part.y
      const i = dy*part.width+dx
      if (dx >= 0 && dy >= 0 && dx < part.width && dy < part.height &&
          (part.bits[i >> 3] & (1 << (i & 7)))) return item
      const gap = Math.hypot(Math.max(0,-dx,dx-part.width+1),Math.max(0,-dy,dy-part.height+1))
      if (gap < distance) { nearest = item; distance = gap }
    }
    return nearest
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
    const doc = this.view.doc
    const parts = this.objects().map(step => step.part)
    this.view.smartPreview = SmartMask.union(parts,doc.base,+this.expand.value)
    this.view.overlay = true
    this.view.paint()
    if (!fresh && this.working) return
    if (!this.view.smartPreview) return this.update('idle',smartHint)
    const {box,mask} = this.view.smartPreview
    let count = doc.stats.selected
    for (let y = 0, i = 0; y < box.height; y++) {
      let pixel = (y+box.y)*doc.base.width+box.x
      for (let x = 0; x < box.width; x++, pixel++, i++) {
        if (mask[i] && !doc.edit[pixel] && !doc.protect[pixel]) count++
      }
    }
    this.update('ready','已选 ' + count.toLocaleString('zh-CN') + ' 像素。可继续选，按 Enter 应用。')
  }

  // Serialize rapid clicks instead of letting a later request discard an
  // unfinished selection. Reset invalidates this batch, including late replies.
  async gesture(path,{alt,zoom}) {
    this.queue.push({gesture:SmartMask.gesture(path,zoom),alt})
    if (this.working) return
    const serial = this.serial
    while (this.queue.length) {
      const {gesture,alt} = this.queue.shift()
      this.update('busy',alt ? '正在调整选区…' : '正在本机识别物体…')
      try {
        const step = await this.identify(gesture,alt,serial)
        if (serial !== this.serial) return
        this.steps.length = this.cursor
        this.steps.push(step)
        this.cursor++
        this.preview(!this.queue.length)
      } catch (error) {
        if (serial !== this.serial) return
        this.update('error',error.message)
      }
    }
  }

  async identify(gesture,exclude,serial) {
    const doc = this.view.doc
    const previous = exclude && this.target(gesture.points[0])
    if (exclude && !previous) throw new Error('先用左键选取物体，再右键排除误选部分。')
    const box = previous ? previous.box : gesture.box
    const points = [
      ...(previous ? previous.points : []),
      ...gesture.points.map(p => ({...p,positive:!exclude}))
    ]
    if (points.length > 64) throw new Error('标记过多，请撤销部分标记再试。')
    let crop = previous ? previous.crop : this.crop(doc.base,box)
    if (points.some(p => p.x < crop.x || p.y < crop.y || p.x >= crop.x+crop.width || p.y >= crop.y+crop.height)) {
      crop = this.crop(doc.base,null)
    }
    if (!window.desktop?.segment) throw new Error('请在 Windows 版中使用智能选择。')
    const image = this.prepare(doc.base,crop)
    const sx = image.width/crop.width, sy = image.height/crop.height
    const scalePoint = p => ({x:(p.x-crop.x)*sx,y:(p.y-crop.y)*sy})
    const result = await window.desktop.segment({
      ...image,points:points.map(p => ({...scalePoint(p),positive:p.positive})),
      box:box && {...scalePoint(box),width:box.width*sx,height:box.height*sy}
    })
    if (serial !== this.serial) return
    if (!result?.ok) throw new Error(result?.error || '未识别到物体，请重新圈选。')
    const original = this.restore(result,crop)
    const radius = Math.max(6,Math.min(8,Math.ceil(4 / Math.min(sx,sy))))
    const raw = SmartMask.recoverOutline(original,doc.base,crop,doc.protect,radius)
    // Never let the extension of a fully protected object select its background.
    if (!raw.some((value,i) => value && !doc.protect[(crop.y+Math.floor(i/crop.width))*doc.base.width+crop.x+i%crop.width])) {
      throw new Error('没有可选的像素，请检查保护区或重新圈选。')
    }
    return {id:previous ? previous.id : this.cursor,crop,box,points,part:SmartMask.pack(raw,crop)}
  }

  apply() {
    if (this.confirm.disabled || this.view.drag || this.view.tool !== 'smart') return
    const {mask,box} = this.view.smartPreview
    const history = this.view.doc.history
    history.begin()
    try {
      history.applyMask(mask,box)
      const changed = history.commit()
      this.onApply(changed)
    } catch (error) {
      history.cancel()
      this.update('error',error.message)
    }
  }
}
