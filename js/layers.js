'use strict'

// Layer rasters are immutable and cropped to their own bounds. A history entry
// shares the pixel buffers; dragging the opacity slider never copies them.
class LayerStack {
  static next = 1

  static make(kind,name,part,extra = {}) {
    return {id:this.next++,kind,name,part,visible:true,opacity:100,...extra}
  }

  static except(part,protect,stride) {
    if (!part || !protect) return part
    const mask = part.mask.slice()
    let kept = 0
    for (let y=0, i=0; y<part.height; y++) {
      let p = (part.y+y)*stride+part.x
      for (let x=0; x<part.width; x++,i++,p++) {
        if (protect[p]) mask[i] = 0
        kept += mask[i]
      }
    }
    return kept ? {...part,mask} : null
  }

  // The model sees both placements in one scene. The two output layers
  // are disjoint, even where a short drag overlaps the original footprint.
  static moveMasks(base,source,target,protect) {
    const edit = new Uint8Array(base.width*base.height)
    const origin = new Uint8Array(edit.length), light = new Uint8Array(edit.length)
    const stamp = (piece,write) => {
      for (let row=0,i=0; row<piece.height; row++) {
        let p = (piece.y+row)*base.width+piece.x
        for (let col=0; col<piece.width; col++,p++,i++) if (piece.mask[i]) write(p)
      }
    }
    function surround(piece,out,ratio) {
      const {x,y,width:w,height:h} = piece
      const radius = Math.max(4,Math.min(24,Math.round(Math.min(w,h)*ratio)))
      const {box,mask} = SmartMask.union([SmartMask.pack(piece.mask,piece)],base,radius)
      stamp({...box,mask},p => {out[p]=255})
      // Include the surface where a shadow or reflection meets the object.
      const depth = Math.max(radius,Math.round(Math.min(h*.48,w*.6,144)))
      // Carry the contact patch a little above the lowest point so
      // shallow notches along a base don't leave detached strips behind.
      for (let row=-Math.min(h,Math.floor(depth*.22)); row<depth && y+h+row<base.height; row++) {
        const span = .7*w*Math.sqrt(1-(row/depth)**2)
        const offset = (y+h+row)*base.width
        out.fill(255,offset+Math.max(0,Math.floor(x+w/2-span)),offset+Math.min(base.width,Math.ceil(x+w/2+span)))
      }
      return radius
    }
    const feather = surround(source,origin,.04)
    surround(target,light,.14)
    stamp(source,p => {light[p]=0})
    stamp(target,p => {origin[p]=light[p]=0})
    for (let p=0; p<edit.length; p++) {
      if (protect[p]) origin[p]=light[p]=0
      if (light[p]) origin[p]=0
      edit[p]=origin[p] || light[p]
    }
    return {edit,origin,light,feather}
  }

  // Let contact shadows reach the foot of the subject. Extend only the
  // feather distance field, never the request mask or either output layer.
  static contactBlend(edit,target,stride,feather) {
    const blend = edit.slice()
    const {x,y,width,height,mask} = target
    for (let row=Math.max(0,height-3*feather); row<height; row++) {
      const start = (y+row)*stride+x
      for (let col=0; col<width; col++) {
        if (mask[row*width+col]) blend[start+col]=255
      }
    }
    return blend
  }

  // AI and repair layers replace a patch of the document, including alpha.
  // Cutouts and imported pictures are independent foregrounds (source over).
  static draw(target,layer,clip=null) {
    if (!layer.visible || !layer.opacity || !layer.part) return
    const {x,y,width,height,data,mask} = layer.part
    if (x<0 || y<0 || (!clip && (x+width>target.width || y+height>target.height)) ||
        data.length !== width*height*4 || mask.length !== width*height) {
      throw new RangeError('图层超出画布范围')
    }
    const dst = target.data, opacity = layer.opacity/100
    const over = layer.kind === 'object' || layer.kind === 'paint'
    const dx = x-(clip?.x ?? 0), dy = y-(clip?.y ?? 0)
    const left = Math.max(0,-dx), right = Math.min(width,target.width-dx)
    const end = Math.min(height,target.height-dy)
    for (let row=Math.max(0,-dy); row<end; row++) {
      let i = row*width+left, j = 4*((row+dy)*target.width+dx+left)
      for (let col=left; col<right; col++, i++, j+=4) {
        if (!mask[i]) continue
        const k=i*4
        const t = layer.strength ? layer.strength[i]*opacity : opacity
        if (t===1 && (!over || data[k+3]===255)) {
          dst[j]=data[k]; dst[j+1]=data[k+1]; dst[j+2]=data[k+2]; dst[j+3]=data[k+3]
        } else {
          const added = data[k+3]*t
          if (over && !added) continue
          const alpha = added + dst[j+3]*(1-(over ? added/255 : t))
          if (!alpha) continue
          const ratio = added/alpha
          for (let c=0; c<3; c++) dst[j+c] = Math.round(dst[j+c]+(data[k+c]-dst[j+c])*ratio)
          dst[j+3] = Math.round(alpha)
        }
      }
    }
  }

  static render(base,items) {
    if (!items.some(l => l.part && l.visible && l.opacity)) return base
    const result = new ImageData(base.data.slice(),base.width,base.height)
    for (const item of items) this.draw(result,item)
    return result
  }

  // Verify the actual output against the union of allowed footprints, never
  // against the bounding box or a mask inferred from the output differences.
  static inspect(base,result,items,edit,protect) {
    const size = base.width*base.height
    const allowed = new Uint8Array(size)
    for (const item of items) {
      if (!item?.visible || !item.opacity || !item.part) continue
      const {mask,x,y,width,height} = item.part
      for (let row=0,i=0; row<height; row++) {
        let p = (row+y)*base.width+x
        for (let col=0; col<width; col++,i++,p++) if (mask[i]) allowed[p]=255
      }
    }
    if (edit) for (let p=0; p<size; p++) if (edit[p] && !protect[p]) allowed[p]=255
    return ImageComposite.inspect(base,result,allowed,new Uint8Array(size))
  }

  constructor(original,items=[],name='局部重绘') {
    this.original = original
    this.items = items
    this.live = LayerStack.make('ai',name,null)
    this.selected = null
    this.resetHistory()
  }
  // Keep an existing live edit at its current position when adding a layer
  // above it. The panel's undo restores the editable candidate in one step.
  newPaint(frozen=null) {
    this.snapshot()
    if (frozen) {
      this.items = [...this.items,{...frozen,id:LayerStack.next++}]
      this.live = {...this.live,removed:true,visible:false}
    }
    let n=1
    while (this.items.some(l => l.name==='图层 '+n)) n++
    const layer = LayerStack.make('paint','图层 '+n,null)
    this.items = [...this.items,layer]
    this.selected = layer.id
    return layer
  }
  // Composite the brush rectangle at its actual stack depth. This also
  // reveals the correct lower pixels as the eraser crosses existing ink.
  previewPaint(layer,part) {
    const {x,y,width,height} = part
    const image = new ImageData(width,height)
    for (let row=0; row<height; row++) {
      const i=4*((row+y)*this.original.width+x)
      image.data.set(this.original.data.subarray(i,i+4*width),4*row*width)
    }
    for (const item of this.items) LayerStack.draw(image,item===layer ? {...item,part} : item,part)
    return image
  }
  resetHistory() {
    this.past = []
    this.future = []
    this.sliding = false
  }
  get canUndo() { return !!this.past.length }
  get canRedo() { return !!this.future.length }
  state() {
    return {items:this.items,live:this.live,selected:this.selected}
  }
  snapshot(slider=false) {
    if (!slider || !this.sliding) {
      this.past.push(this.state())
      if (this.past.length>40) this.past.shift()
      // Large brush marks may span the entire canvas. Limit the distinct
      // paint buffers held for undo, keeping at least the latest stroke.
      const seen = new Set()
      let bytes = 0
      for (let i=this.past.length-1; i>=0; i--) {
        for (const item of this.past[i].items) {
          if (item.kind!=='paint' || !item.part || seen.has(item.part)) continue
          seen.add(item.part)
          bytes += item.part.data.byteLength + item.part.mask.byteLength
        }
        if (bytes>96*1024*1024 && i<this.past.length-1) {
          this.past.splice(0,i+1)
          break
        }
      }
    }
    this.sliding = slider
    this.future.length = 0
  }
  step(undo) {
    const incoming = undo ? this.past : this.future
    if (!incoming.length) return false
    const outgoing = undo ? this.future : this.past
    outgoing.push(this.state())
    Object.assign(this,incoming.pop())
    this.sliding = false
    return true
  }
  change(layer,fields,slider=false) {
    this.snapshot(slider)
    if (layer.id===this.live.id) this.live = {...this.live,...fields}
    else this.items = this.items.map(l => l.id===layer.id ? {...l,...fields} : l)
  }
  remove(layer) {
    if (layer.id===this.live.id) this.change(layer,{removed:true,visible:false})
    else {
      this.snapshot()
      this.items = this.items.filter(l => l.id!==layer.id)
    }
    this.selected = null
  }
  reorder(layer,direction) {
    const i = this.items.findIndex(l => l.id===layer.id)
    if (i<0 || !this.items[i+direction]) return
    this.snapshot()
    const next = this.items.slice()
    next.splice(i,1)
    next.splice(i+direction,0,layer)
    this.items = next
  }
}
if (typeof module !== 'undefined') module.exports = LayerStack
