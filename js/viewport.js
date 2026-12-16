// All pointer positions and brush sizes refer to the original image grid.
class Viewport {
  constructor(callbacks) {
    this.callbacks = callbacks
    this.stage = document.querySelector('#stage')
    this.art = document.querySelector('#art')
    this.screen = document.querySelector('#image').getContext('2d')
    this.mask = document.querySelector('#mask').getContext('2d')
    this.maskButton = document.querySelector('#overlay')
    this.footprint = document.querySelector('#footprint').getContext('2d')
    this.split = document.querySelector('#split')
    this.rect = document.querySelector('#previewRect')
    this.smartPath = document.querySelector('#smartPath')
    this.selection = 'rect'
    this.cursor = document.querySelector('#cursor')
    this.brush = document.querySelector('#size')
    this.boardSize = document.querySelector('#boardSize')
    this.boardColor = document.querySelector('#boardColor')
    this.erasingInk = false
    this.mode = 'result'
    this.tool = 'edit'
    this.space = false
    this.peek = false
    this.overlay = false
    this.division = 0.5
    this.stage.onpointerdown = event => this.begin(event)
    this.stage.onpointermove = event => this.move(event)
    this.stage.onpointerup = event => this.end(event)
    this.stage.onpointercancel = this.stage.onlostpointercapture = e => {
      if (this.drag?.id === e.pointerId) this.cancel()
    }
    this.stage.oncontextmenu = e => { if (this.tool === 'rect' && this.selection !== 'rect') e.preventDefault() }
    this.stage.onpointerleave = () => this.leave()
    this.stage.addEventListener('wheel', e => {
      e.preventDefault()
      if (!this.drag) this.zoom(this.z * Math.exp(-e.deltaY * 0.0016), this.track(e))
    }, { passive: false })
    new ResizeObserver(() => {
      if (this.doc) this.fitting ? this.fit() : this.layout()
    }).observe(this.stage)
  }
  load(doc, keepPosition = false) {
    const sameSize = doc.base.width === this.w && doc.base.height === this.h
    if (this.drag?.type === 'smart') this.cancel()
    this.doc = doc
    this.w = doc.base.width
    this.h = doc.base.height
    this.division = .5
    this.mode = 'result'
    this.overlay = !doc.candidate
    this.peek = false
    if (keepPosition && sameSize) return
    for (const ctx of [this.screen, this.mask]) {
      ctx.canvas.width = this.w
      ctx.canvas.height = this.h
    }
    this.fit()
  }
  fit() {
    this.fitting = true
    this.x = this.y = 0
    this.z = Math.min((this.stage.clientWidth - 68) / this.w, (this.stage.clientHeight - 40) / this.h, 8)
    this.fitZoom = this.z
    this.layout()
  }
  layout() {
    const width = this.w * this.z, height = this.h * this.z
    const sw = this.stage.clientWidth, sh = this.stage.clientHeight
    const bound = (v, limit) => Math.max(-limit, Math.min(v, limit))
    this.x = bound(this.x, (sw + width) / 2 - Math.min(60, width / 2))
    this.y = bound(this.y, (sh + height) / 2 - Math.min(60, height / 2))
    this.left = (sw - width) / 2 + this.x
    this.top = (sh - height) / 2 + this.y
    Object.assign(this.art.style, {
      width: width + 'px', height: height + 'px', left: this.left + 'px', top: this.top + 'px',
      imageRendering: this.z >= 3 ? 'pixelated' : 'auto'
    })
    document.querySelector('#percent').textContent = +(this.z * 100).toFixed(1) + '%'
    this.moving?.layout()
    this.refreshCursor()
  }
  zoom(amount, origin) {
    if (this.drag) return
    this.fitting = false
    const next = Math.max(Math.min(this.fitZoom, .05), Math.min(32, amount))
    const factor = next / this.z
    const ox = origin ? origin.x - this.stage.clientWidth / 2 : 0
    const oy = origin ? origin.y - this.stage.clientHeight / 2 : 0
    this.x = ox - (ox - this.x) * factor
    this.y = oy - (oy - this.y) * factor
    this.z = next
    this.layout()
  }
  local(e) {
    const bounds = this.stage.getBoundingClientRect()
    return { x: e.clientX - bounds.left, y: e.clientY - bounds.top }
  }
  point(local) {
    return { x: (local.x - this.left) / this.z, y: (local.y - this.top) / this.z }
  }
  hit(pt) {
    return pt.x >= 0 && pt.x < this.w && pt.y >= 0 && pt.y < this.h
  }
  // Repaint only the touched rectangle during a brush stroke.
  tint(x = 0, y = 0, right = this.w, bottom = this.h) {
    const { edit, protect } = this.doc
    const board = this.tool === 'board' && this.doc.board
    x = Math.max(0, Math.floor(x))
    y = Math.max(0, Math.floor(y))
    const width = Math.min(this.w, Math.ceil(right)) - x
    const height = Math.min(this.h, Math.ceil(bottom)) - y
    if (width <= 0 || height <= 0) return
    if (this.drag?.paint) {
      const part = this.drag.board.part({x,y,width,height})
      const preview = this.doc.layers.previewPaint(this.drag.paint,part)
      this.screen.putImageData(preview,x,y)
      return
    }
    const part = new ImageData(width, height)
    const pixels = new Uint32Array(part.data.buffer)
    for (let j = 0; j < height; j++) {
      let src = (y + j) * this.w + x
      for (let i = j * width, end = i + width; i < end; i++, src++) {
        if (board) {
          // Dim locked areas, including holes in the selection. Never mix these
          // display colors into the sketch that will be sent to the model.
          pixels[i] = protect[src] ? 0xc5453017 : !edit[src] ? 0xb8171411 : board.pixel(src) || 0x61ffffff
        } else pixels[i] = protect[src] ? 0xbafccb73 : edit[src] ? 0x8170f5c2 : 0
      }
    }
    this.mask.putImageData(part, x, y)
  }
  difference() {
    const { result } = this.doc
    const base = this.compareBase
    const diff = new ImageData(this.w, this.h)
    const a = new Uint32Array(base.data.buffer), b = new Uint32Array(result.data.buffer)
    const pixels = new Uint32Array(diff.data.buffer)
    for (let i = 0; i < pixels.length; i++) {
      if (a[i] !== b[i]) pixels[i] = 0xff70f5c2
      else {
        const gray = 14 + ((base.data[4*i] + 2*base.data[4*i+1] + base.data[4*i+2]) >> 4)
        pixels[i] = 0xff000000 | gray * 0x010101
      }
    }
    return diff
  }
  get compareBase() {
    return this.layersOpen ? this.doc.layers.original : this.doc.base
  }
  paint() {
    const d = this.doc
    if (this.moving) {
      this.split.hidden = this.mask.canvas.hidden = true
      this.screen.putImageData(this.peek ? d.result : this.moving.image,0,0)
      this.moving.layout()
      this.refreshCursor()
      return
    }
    const mode = this.peek ? 'base' : this.mode
    const ghost = !this.peek && d.candidate && document.querySelector('#ghost').checked
    this.split.hidden = mode !== 'split' || ghost
    this.mask.canvas.hidden = this.peek || ghost || mode !== 'result' || (!this.overlay && !this.drag?.drawing)
    this.maskButton.setAttribute('aria-pressed', !this.mask.canvas.hidden)
    if (ghost) {
      this.screen.putImageData(d.base, 0, 0)
      const ghostLayer = document.createElement('canvas')
      ghostLayer.width = this.w
      ghostLayer.height = this.h
      ghostLayer.getContext('2d').putImageData(d.warp.image, 0, 0)
      this.screen.globalAlpha = .5
      this.screen.drawImage(ghostLayer, 0, 0)
      this.screen.globalAlpha = 1
      ghostLayer.width = 0
    } else if (mode === 'split') {
      this.screen.putImageData(d.result, 0, 0)
      this.screen.putImageData(this.compareBase, 0, 0, 0, 0, Math.round(this.w * this.division), this.h)
      document.querySelector('#splitLine').style.left = this.division * 100 + '%'
    } else {
      const useBase = this.tool === 'board'
      const source = useBase || mode === 'base' ? this.compareBase : mode === 'diff' ? this.difference() : d[mode]
      this.screen.putImageData(source, 0, 0)
    }
    if (!this.mask.canvas.hidden) this.tint()
    this.refreshCursor()
  }
  action(pt) {
    if (this.moving) return this.space || this.peek || !this.hit(pt) ? 'pan' : 'move'
    if (this.paintLayer) return this.space || this.peek || !this.hit(pt) ? 'pan' : 'board'
    if (this.layersOpen && this.split.hidden) return 'pan'
    if (this.space || this.tool === 'hand') return 'pan'
    if (!this.split.hidden) return 'split'
    if (this.peek || this.mode !== 'result' || document.querySelector('#ghost').checked) return 'pan'
    if (!this.hit(pt)) return 'pan'
    return this.tool === 'rect' && this.selection !== 'rect' ? 'smart' : this.tool
  }
  track(e) {
    this.pointer = { clientX:e.clientX, clientY:e.clientY }
    return this.local(e)
  }
  leave() {
    this.pointer = null
    this.refreshCursor()
  }
  // Keep the preview separate from both the image and the editable masks.
  // Reuse one brush-sized buffer even when working on a multi-megapixel image.
  preview(pt, size, type) {
    const ctx = this.footprint, canvas = ctx.canvas
    const side = size + 2
    if (!this.stamp || this.stamp.width !== side) {
      canvas.width = canvas.height = side
      this.stamp = ctx.createImageData(side, side)
      this.stampPixels = new Uint32Array(this.stamp.data.buffer)
    }
    const x = Math.floor(pt.x - size / 2), y = Math.floor(pt.y - size / 2)
    const color = type === 'board' ? this.erasingInk ? 0x90ffffff : this.penPreview :
      type === 'protect' ? 0x66fcc873 : type === 'erase' ? 0x50ffffff : 0x6070f5c2
    const pixels = this.stampPixels
    pixels.fill(0)
    const fill = (row, left, right) => {
      const offset = (row - y) * side - x
      pixels.fill(color, offset + left, offset + right)
      if (type === 'board' || (type === 'edit' && this.doc.protected)) {
        for (let i = left; i < right; i++) {
          const p = row * this.w + i
          if (this.doc.protect[p] || (type === 'board' && !this.paintLayer && !this.doc.edit[p])) pixels[offset + i] = 0
        }
      }
    }
    if (type === 'board' && !this.erasingInk) (this.paintBoard || this.doc.board).preview(pt.x, pt.y, size, this.brushType, fill)
    else this.doc.history.preview(pt.x, pt.y, size, fill)
    ctx.putImageData(this.stamp, 0, 0)
    const length = side * this.z + 'px'
    Object.assign(canvas.style, {
      left:x * this.z + 'px', top:y * this.z + 'px', width:length, height:length
    })
  }
  refreshCursor(pos = this.pointer && this.local(this.pointer)) {
    if (!pos || !this.doc) {
      this.stage.style.cursor = ''
      this.cursor.hidden = this.footprint.canvas.hidden = true
      return
    }
    const pt = this.point(pos)
    const type = this.drag?.type || this.action(pt)
    this.stage.style.cursor = type === 'pan' ? (this.drag ? 'grabbing' : 'grab') :
      type === 'move' ? 'move' : type === 'split' ? 'ew-resize' : type === 'rect' || type === 'smart' ? 'crosshair' : 'none'
    const brush = ['edit','protect','erase','board'].includes(type) && this.hit(pt)
    this.cursor.hidden = !brush
    this.footprint.canvas.hidden = !brush || !!this.drag
    if (!brush) return
    const size = Number(type === 'board' ? this.boardSize.value : this.brush.value)
    const diameter = this.z * size
    // One-pixel tools snap to the containing pixel, even at high zoom.
    const center = n => size === 1 ? Math.floor(n) + .5 : n
    this.cursor.dataset.tool = type === 'board' && this.erasingInk ? 'erase' : type
    this.cursor.classList.toggle('single', size === 1)
    this.cursor.classList.toggle('tiny', diameter < 4)
    Object.assign(this.cursor.style, {
      left: this.left + center(pt.x) * this.z + 'px', top: this.top + center(pt.y) * this.z + 'px',
      width: diameter + 'px', height: diameter + 'px'
    })
    if (!this.drag) this.preview(pt, size, type)
  }
  begin(e) {
    if (this.drag) return
    const pos = this.local(e), pt = this.point(pos)
    const handle = this.moving && !this.space && !this.peek && e.target.dataset.handle
    const type = e.button === 1 ? 'pan' : handle ? 'move' : this.action(pt)
    if (e.button > 1 && !(type === 'smart' && e.button === 2)) return
    const drawing = !['split', 'pan','move'].includes(type)
    this.stage.setPointerCapture(e.pointerId)
    this.drag = { id:e.pointerId, type, pos, start:pt, last:pt, x:this.x, y:this.y, drawing }
    if (type === 'move') {
      Object.assign(this.drag,{handle,t:this.moving.t,center:this.moving.center})
      return
    } else if (type === 'smart') {
      if (!this.overlay) { this.overlay = true; this.paint() }
      this.drag.points = []
      this.drag.selection = this.selection
      this.drag.lines = this.smartPath.querySelectorAll(this.selection === 'lasso' ? 'polygon' : 'polyline')
      this.drag.alt = e.button === 2 || e.altKey
      this.smartPath.setAttribute('viewBox', '0 0 ' + this.w + ' ' + this.h)
      for (const line of this.smartPath.children) line.points.clear()
      this.smartPath.removeAttribute('hidden')
    } else if (type === 'board') {
      this.drag.paint = this.paintLayer
      this.drag.board = this.paintBoard || this.doc.board
      this.drag.board.begin()
      this.drag.ink = this.erasingInk ? null : this.boardColor.value
      this.drag.brushType = this.brushType
      this.drag.size = Number(this.boardSize.value)
    } else if (drawing) {
      this.doc.history.begin()
      if (this.mask.canvas.hidden) {
        this.tint()
        this.mask.canvas.hidden = false
        this.maskButton.setAttribute('aria-pressed', true)
      }
    }
    this.move(e)
  }
  traceSmart(points, pt) {
    // Sample in screen pixels while preserving the original image coordinates.
    const x = Math.min(this.w - .001, Math.max(0, pt.x))
    const y = Math.min(this.h - .001, Math.max(0, pt.y))
    const last = points.at(-1)
    if (last && Math.hypot(last.x - x, last.y - y) * this.z < 1) return
    points.push({ x, y })
    for (const line of this.drag.lines) {
      const point = this.smartPath.createSVGPoint()
      point.x = x
      point.y = y
      line.points.appendItem(point)
    }
  }
  move(e) {
    const d = this.drag
    if (d && d.id !== e.pointerId) return
    const pos = this.track(e)
    this.refreshCursor(pos)
    if (!d) return
    const pt = this.point(pos), type = d.type
    if (type === 'pan') {
      this.x = d.x + pos.x - d.pos.x
      this.y = d.y + pos.y - d.pos.y
      this.fitting = false
      this.layout()
    } else if (type === 'move') {
      this.moving.drag(d,pt)
    } else if (type === 'split') {
      this.division = Math.max(0, Math.min(1, pt.x / this.w))
      this.paint()
    } else if (type === 'smart') {
      this.traceSmart(d.points, pt)
    } else if (type === 'rect') {
      const x = Math.max(0, Math.min(this.w, pt.x)), y = Math.max(0, Math.min(this.h, pt.y))
      this.rect.hidden = false
      Object.assign(this.rect.style, {
        left: Math.min(d.start.x, x) * this.z + 'px', top: Math.min(d.start.y, y) * this.z + 'px',
        width: Math.abs(d.start.x - x) * this.z + 'px', height: Math.abs(d.start.y - y) * this.z + 'px'
      })
    } else {
      const { x, y } = d.last
      const size = type === 'board' ? d.size : Number(this.brush.value)
      if (type === 'board') d.board.line(x, y, pt.x, pt.y, size, d.ink, d.brushType)
      else this.doc.history.line(type, x, y, pt.x, pt.y, size)
      const r = size / 2 + 2
      this.tint(Math.min(x, pt.x) - r, Math.min(y, pt.y) - r, Math.max(x, pt.x) + r, Math.max(y, pt.y) + r)
    }
    d.last = pt
  }
  end(e) {
    const d = this.drag
    if (!d || d.id !== e.pointerId) return
    this.move(e)
    this.drag = null
    this.rect.hidden = true
    if (d.type === 'move') {
      this.moving.inspect()
      this.moving.record(d.t)
    }
    if (d.type === 'smart') {
      this.smartPath.setAttribute('hidden', '')
      this.refreshCursor()
      this.callbacks.smartGesture(d.points, { alt:d.alt || e.altKey, zoom:this.z, mode:d.selection })
      return
    }
    if (d.type === 'rect') this.doc.history.rect(d.start.x, d.start.y, d.last.x, d.last.y)
    if (d.type === 'board') {
      if (d.board.commit()) {
        if (d.paint) this.callbacks.painted(d.paint,d.board.part())
        else this.callbacks.inkChanged()
      }
      this.refreshCursor()
    } else if (d.drawing) {
      this.overlay = true
      if (this.doc.history.commit()) this.callbacks.changed()
      else this.paint()
    } else this.refreshCursor()
  }
  cancel() {
    if (!this.drag) return
    if (this.drag.type === 'move') {
      const t = this.drag.t
      this.drag = null
      this.moving.set(t,false)
      return
    }
    if (this.drag.type === 'smart') this.smartPath.setAttribute('hidden', '')
    else if (this.drag.type === 'board') this.drag.board.cancel()
    else if (this.drag.drawing) this.doc.history.cancel()
    this.drag = null
    this.rect.hidden = true
    this.paint()
  }
}
