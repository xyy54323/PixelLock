class TouchCanvas {
  get z() { return this.scale }
  get peek() { return this.peeking }
  constructor(changed,inkChanged,painted) {
    this.changed = changed
    this.inkChanged = inkChanged
    this.painted = painted
    this.inkColor = '#ff644f'
    for (const id of ['stage','art','image','mask','rectangle','cursor','zoom','size','boardSize','overlay','peekLabel']) {
      this[id] = document.getElementById(id)
    }
    this.pointers = new Map()
    this.tool = 'edit'
    // Let pointer events own the canvas gesture. A synthetic fling after a
    // swift stroke can otherwise consume the next tap on a tool button.
    this.stage.addEventListener('touchstart',e => e.preventDefault(),{passive:false})
    this.stage.onpointerdown = e => this.start(e)
    this.stage.onpointermove = e => this.move(e)
    this.stage.onpointerup = e => this.end(e)
    this.stage.onpointercancel = this.stage.onlostpointercapture = e => {
      if (this.pointers.has(e.pointerId)) this.cancel()
    }
    this.stage.oncontextmenu = e => e.preventDefault()
    window.addEventListener('blur', () => this.cancel())
    new ResizeObserver(() => this.resize()).observe(this.stage)
  }
  load(doc,keep = false) {
    this.cancel()
    this.doc = doc
    this.w = doc.base.width
    this.h = doc.base.height
    if (!keep) {
      this.image.width = this.mask.width = this.w
      this.image.height = this.mask.height = this.h
      this.fit()
    }
    this.showMask(true)
    this.paint()
    this.tint()
  }
  fit() {
    this.focus = null
    this.resize(true)
  }
  resize(force = false) {
    if (!this.doc) return
    const width = this.stage.clientWidth, height = this.stage.clientHeight
    if (!force && width === this.stageWidth && height === this.stageHeight) return
    this.cancel()
    this.stageWidth = width
    this.stageHeight = height
    // The WebView can report a collapsed stage during rotation. Leave the
    // last transform intact until the editor has usable dimensions again.
    if (width <= 20 || height <= 0) return
    this.fitScale = Math.min((width-20)/this.w,height/this.h,8)
    const {x,y,zoom} = this.focus || {x:this.w/2,y:this.h/2,zoom:1}
    this.scale = Math.min(32,this.fitScale*zoom)
    this.layout(width/2-x*this.scale,height/2-y*this.scale)
  }
  rememberFocus() {
    // Save only user navigation. Intermediate resize events must not shift
    // the intended center or compound zoom rounding and edge clamping.
    this.focus = {
      x:(this.stageWidth/2-this.left)/this.scale,
      y:(this.stageHeight/2-this.top)/this.scale,
      zoom:this.scale/this.fitScale
    }
  }
  layout(left,top) {
    const width = this.w*this.scale, height = this.h*this.scale
    const clamp = (start,extent,visible) => {
      const margin = Math.min(55,extent/2,visible/2)
      return Math.max(margin-extent,Math.min(visible-margin,start))
    }
    this.left = clamp(left,width,this.stage.clientWidth)
    this.top = clamp(top,height,this.stage.clientHeight)
    Object.assign(this.art.style, {
      left:this.left+'px',top:this.top+'px',width:width+'px',height:height+'px',
      imageRendering:this.scale >= 3 ? 'pixelated' : 'auto'
    })
    this.zoom.textContent = Math.round(100*this.scale)+'%'
    this.moving?.layout()
  }
  showMask(visible) {
    this.visible = visible
    this.mask.hidden = !visible || this.peeking || !!this.moving || this.tool==='paint'
    this.overlay.setAttribute('aria-pressed',visible)
  }
  paint(peek = false) {
    this.peeking = peek
    this.peekLabel.hidden = !peek
    this.showMask(this.visible)
    this.moving?.layout()
    const source = peek ? (this.doc.patch ? this.doc.base : this.doc.layers.original)
      : this.moving?.image ?? (this.tool === 'board' ? this.doc.base : this.doc.result)
    this.image.getContext('2d').putImageData(source,0,0)
  }
  tint(left = 0,top = 0,right = this.w,bottom = this.h) {
    const x = Math.max(0,Math.floor(left)), y = Math.max(0,Math.floor(top))
    const w = Math.min(this.w,Math.ceil(right))-x, h = Math.min(this.h,Math.ceil(bottom))-y
    if (w <= 0 || h <= 0) return
    if (this.tool==='paint') {
      if (this.drag?.board) {
        const part = this.drag.board.part({x,y,width:w,height:h})
        const preview = this.doc.layers.previewPaint(this.paintLayer,part)
        if (this.paintOverlay) LayerStack.draw(preview,this.paintOverlay,part)
        this.image.getContext('2d').putImageData(preview,x,y)
      }
      return
    }
    const {edit,protect} = this.doc
    const board = this.tool === 'board' && this.doc.board
    // Bound transient allocations even when refreshing a full-resolution mask.
    for (let row = y; row < y+h; row += 128) {
      const rows = Math.min(128,y+h-row)
      const part = new ImageData(w,rows)
      const pixels = new Uint32Array(part.data.buffer)
      for (let j = 0; j < rows; j++) {
        let p = (row+j)*this.w+x
        for (let i = j*w, end = i+w; i<end; i++,p++) {
          if (board) {
            pixels[i] = protect[p] ? 0xc5453017 : !edit[p] ? 0xb8171411 : board.pixel(p) || 0x61ffffff
          } else pixels[i] = protect[p] ? 0xbafccb73 : edit[p] ? 0x9570f5c2 : 0
        }
      }
      this.mask.getContext('2d').putImageData(part,x,row)
    }
  }
  local(e) {
    const bounds = this.stage.getBoundingClientRect()
    return {x:e.clientX-bounds.left,y:e.clientY-bounds.top}
  }
  point(pos) {
    return {x:(pos.x-this.left)/this.scale,y:(pos.y-this.top)/this.scale}
  }
  pair() {
    const [a,b] = this.pointers.values()
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,span:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))}
  }
  start(e) {
    if (e.button !== 0 || this.peeking || !this.doc || this.stageWidth <= 20 || !this.stageHeight ||
      document.querySelector('dialog[open]')) return
    this.stage.setPointerCapture(e.pointerId)
    const pos = this.local(e)
    this.pointers.set(e.pointerId,pos)
    if (this.pointers.size === 2) {
      // Roll back the first finger, including its initial dab, before pinching.
      this.rollback()
      const pair = this.pair()
      this.pinch = {span:pair.span,anchor:this.point(pair),scale:this.scale}
      return
    }
    if (this.pointers.size > 2) return
    const pt = this.point(pos)
    const hit = pt.x>=0 && pt.x<this.w && pt.y>=0 && pt.y<this.h
    if (this.moving && (hit || e.target.dataset.handle)) {
      this.drag = {type:'move',tool:'move',start:pt,t:this.moving.t,center:this.moving.center,handle:e.target.dataset.handle}
      return
    }
    const tool = hit ? this.tool : 'pan'
    this.drag = {tool,start:pt,last:pt,visible:this.visible}
    if (tool !== 'pan') {
      if (tool === 'board' || tool === 'paint') {
        this.drag.ink = this.inkColor
        this.drag.brushType = this.brushType
        this.drag.diameter = Number(this.boardSize.value)
        this.drag.board = tool==='paint' ? this.paintBoard : this.doc.board
        this.drag.board.begin()
      } else this.doc.history.begin()
      this.showMask(true)
    }
    this.move(e)
  }
  move(e) {
    if (!this.pointers.has(e.pointerId)) return
    const pos = this.local(e)
    this.pointers.set(e.pointerId,pos)
    if (this.pinch && this.pointers.size===2) {
      const pair = this.pair(), {span,anchor,scale} = this.pinch
      this.scale = Math.max(this.fitScale*.8,Math.min(32,scale*pair.span/span))
      this.layout(pair.x-anchor.x*this.scale,pair.y-anchor.y*this.scale)
      this.rememberFocus()
      return
    }
    const d = this.drag
    if (!d || this.pointers.size !== 1) return
    const pt = this.point(pos)
    if (d.tool === 'move') {
      if (!d.last && pt.x===d.start.x && pt.y===d.start.y) return
      this.moving.drag(d,pt)
    } else if (d.tool === 'pan') {
      this.layout(pos.x-d.start.x*this.scale,pos.y-d.start.y*this.scale)
      this.rememberFocus()
    } else if (d.tool === 'rect') {
      const x = Math.min(this.w,Math.max(0,pt.x)),y = Math.min(this.h,Math.max(0,pt.y))
      this.rectangle.hidden = false
      Object.assign(this.rectangle.style,{
        left:Math.min(x,d.start.x)*this.scale+'px',top:Math.min(y,d.start.y)*this.scale+'px',
        width:Math.abs(x-d.start.x)*this.scale+'px',height:Math.abs(y-d.start.y)*this.scale+'px'
      })
    } else {
      const drawing = !!d.board
      const diameter = drawing ? d.diameter : Number(this.size.value), r = diameter/2+2
      if (drawing) d.board.line(d.last.x,d.last.y,pt.x,pt.y,diameter,d.ink,d.brushType)
      else this.doc.history.line(d.tool,d.last.x,d.last.y,pt.x,pt.y,diameter)
      this.tint(Math.min(pt.x,d.last.x)-r,Math.min(pt.y,d.last.y)-r,
        Math.max(pt.x,d.last.x)+r,Math.max(pt.y,d.last.y)+r)
      this.cursor.hidden = false
      this.cursor.dataset.tool = drawing && !d.ink ? 'erase' : d.tool
      this.cursor.style.borderColor = d.ink || ''
      Object.assign(this.cursor.style,{
        left:pos.x+'px',top:pos.y+'px',width:diameter*this.scale+'px',height:diameter*this.scale+'px'
      })
    }
    d.last = pt
  }
  end(e) {
    if (!this.pointers.has(e.pointerId)) return
    this.move(e)
    this.pointers.delete(e.pointerId)
    if (this.pinch) {
      if (this.pointers.size === 2) {
        const pair = this.pair()
        this.pinch = {span:pair.span,anchor:this.point(pair),scale:this.scale}
      } else if (this.pointers.size < 2) this.pinch = null
      // The finger still on the screen must lift before it can draw again.
      return
    }
    const d = this.drag
    this.drag = null
    this.rectangle.hidden = this.cursor.hidden = true
    if (!d || d.tool === 'pan') return
    if (d.tool === 'move') {
      this.moving.inspect()
      this.moving.record(d.t)
      return
    }
    if (d.board) {
      if (d.board.commit()) {
        if (d.tool==='paint') this.painted(this.paintLayer,d.board.part())
        else this.inkChanged()
      }
      return
    }
    const rect = d.tool === 'rect'
    if (rect) this.doc.history.rect(d.start.x,d.start.y,d.last.x,d.last.y)
    if (!this.doc.history.commit()) return
    // Brush strokes tint the mask as they move. A rectangle has only an
    // outline preview until release, so paint the newly committed pixels now.
    if (rect) this.tint(Math.min(d.start.x,d.last.x),Math.min(d.start.y,d.last.y),
      Math.max(d.start.x,d.last.x),Math.max(d.start.y,d.last.y))
    this.changed()
  }
  rollback() {
    const d = this.drag
    this.drag = null
    this.rectangle.hidden = this.cursor.hidden = true
    if (!d || d.tool==='pan') return
    if (d.tool==='move') return this.moving.set(d.t,false)
    if (d.board) d.board.cancel()
    else this.doc.history.cancel()
    this.showMask(d.visible)
    if (d.tool==='paint') this.paint()
    else this.tint()
  }
  cancel() {
    this.rollback()
    this.pinch = null
    this.pointers.clear()
    if (this.peeking) this.paint()
  }
}
