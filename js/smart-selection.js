'use strict'

class SmartSelection {
  constructor(view, onCommit, onState) {
    this.view = view
    this.onCommit = onCommit
    this.onState = onState
    this.serial = 0
    this.queue = []
    this.status = document.getElementById('smartStatus')
    this.expand = document.getElementById('smartExpand')
    this.expand.onchange = () => { this.adjusting = null }
  }

  get pending() { return this.working }
  get objects() { return this.view.doc.history.selection?.objects ?? [] }

  hint() {
    return this.view.selection === 'stroke' ? '在物体上划一笔，右键排除误选。' : '沿物体外侧画圈，松开自动闭合。'
  }

  update(state, text = this.hint()) {
    this.working = state === 'busy'
    this.status.dataset.state = state
    this.status.textContent = text
    this.onState()
  }

  reset() {
    this.serial++
    this.queue.length = 0
    this.adjusting = null
    this.update('idle')
  }

  cancelLast() {
    if (this.queue.length) this.queue.pop()
    else this.reset()
  }

  target(point) {
    const objects = [...this.objects].reverse()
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

  // Remove only the pixels owned by the current run of smart selections,
  // then add the revised union. A brush or rectangle starts a new run, so a
  // correction can never erase pixels already selected manually.
  write(objects) {
    const {base,edit,protect,history} = this.view.doc
    const prior = history.selection?.added
    const radius = +this.expand.value
    const {mask,box} = SmartMask.union(objects.map(item => item.part),base,radius)
    history.begin()
    try {
      if (prior) {
        const previous = SmartMask.union([prior],base,0)
        history.applyMask(previous.mask,previous.box,'subtract')
      }
      for (let y = 0, i = 0; y < box.height; y++) {
        let pixel = (y+box.y)*base.width+box.x
        for (let x = 0; x < box.width; x++, pixel++, i++) {
          if (edit[pixel] || protect[pixel]) mask[i] = 0
        }
      }
      history.applyMask(mask,box)
      const added = SmartMask.pack(mask,box)
      const bytes = objects.reduce((sum,item) => sum+item.part.bits.byteLength,added?.bits.byteLength ?? 0)
      const changed = history.commit({objects,added,radius,bytes})
      if (changed) this.onCommit()
      return changed
    } catch (error) {
      history.cancel()
      throw error
    }
  }

  adjust() {
    const {history} = this.view.doc
    const current = history.selection
    if (!current || this.view.drag) return
    // Keep a continuous slider drag as one edit.
    const extending = this.adjusting === current
    if (extending) history.undo()
    try {
      const changed = this.write(current.objects)
      this.adjusting = changed ? history.selection : null
      if (extending && !changed) this.onCommit()
      if (!this.working) this.update('ready')
    } catch (error) {
      if (extending) history.redo()
      this.update('error',error.message)
    }
  }

  // Switching tools does not invalidate an input. Only clearing, cancelling
  // or changing the document invalidates results that are still in flight.
  async gesture(path,{alt,zoom,mode}) {
    let gesture
    try { gesture = SmartMask.gesture(path,zoom,mode) }
    catch (error) {
      if (!this.working) this.update('error',error.message)
      return
    }
    this.queue.push({gesture,alt})
    if (this.working) return
    const serial = this.serial
    while (this.queue.length) {
      const {gesture,alt} = this.queue.shift()
      this.update('busy',alt ? '正在调整选区…' : '正在本机识别物体…')
      try {
        const previous = this.view.doc.history.selection
        const step = await this.identify(gesture,alt,serial)
        // Never start a second history transaction during a manual stroke.
        while (this.view.drag && serial === this.serial) {
          await new Promise(resolve => requestAnimationFrame(resolve))
        }
        if (serial !== this.serial) return
        if (alt && previous !== this.view.doc.history.selection) {
          throw new Error('选区已改变，请重新标记要排除的部分。')
        }
        const objects = [...this.objects]
        if (alt) objects[step.id] = step
        else objects.push({...step,id:objects.length})
        this.write(objects)
        if (!this.queue.length) this.update('ready')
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
    return {id:previous ? previous.id : this.objects.length,crop,box,points,part:SmartMask.pack(raw,crop)}
  }
}
