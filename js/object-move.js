'use strict'

// A transform is a transaction. Neither a drag nor an AI response writes to
// the document until Apply. Always sample the original, untransformed cutout.
class ObjectMove {
  past = []
  future = []
  repairs = new Map()

  constructor(view,generation,callbacks) {
    this.view = view
    this.generation = generation
    this.callbacks = callbacks
    const $ = id => document.getElementById(id)
    for (const id of ['moveBox','moveHeading','moveApply','moveRepair','moveReset','moveSource','moveWarning','moveHint']) this[id] = $(id)
    this.fields = {dx:$('moveX'),dy:$('moveY'),scale:$('moveScale'),angle:$('moveAngle')}
    for (const [key,field] of Object.entries(this.fields)) {
      field.onchange = () => {
        if (Number.isFinite(field.valueAsNumber)) this.set({...this.t,[key]:+field.value/(key==='scale'?100:1)})
        else this.updateFields()
      }
    }
    $('moveCancel').onclick = () => callbacks.finish(false)
    this.moveApply.onclick = () => callbacks.finish(true)
    this.moveReset.onclick = () => this.set(this.initial)
    this.moveRepair.onclick = () => this.repair(false)
    this.lightToggle = $('moveLightToggle')
    this.lightToggle.onclick = () => {
      const repair = this.repairs.get(this.positionKey())
      if (!repair?.light) return
      repair.light = {...repair.light,visible:!repair.light.visible}
      this.preview()
    }
  }
  start(doc,item,adding) {
    this.doc = doc
    this.item = item
    this.adding = adding
    this.source = item?.source || MoveRaster.cut(doc.result,doc.edit,doc.protect)
    if (!this.source) throw new Error('先选中要移动的物体')
    const {width,height} = doc.base
    this.block = item?.block ?? null
    if (doc.protected) {
      this.block = this.block ? this.block.slice() : new Uint8Array(doc.protect.length)
      for (let i=0; i<this.block.length; i++) if (doc.protect[i]) this.block[i]=255
    }
    this.object = item || LayerStack.make('object','移动物体',null,{source:this.source,block:this.block})
    this.gap = item ? null : LayerStack.make('repair','待修补',MoveRaster.gap(this.source))
    this.initial = this.normalize(item?.transform ?? {dx:0,dy:0,scale:1,angle:0})
    this.fields.dx.min = -width; this.fields.dx.max = width
    this.fields.dy.min = -height; this.fields.dy.max = height
    this.moveHeading.textContent = !item ? '智能移动' : adding ? '添加图片' : '调整位置'
    document.getElementById('moveFill').hidden = !!item
    this.view.moving = this
    this.set(this.initial,false)
    this.callbacks.history?.()
  }
  close() {
    this.moveBox.hidden = true
    this.view.moving = this.doc = this.item = this.object = this.source = this.background = this.block = null
    this.gap = this.image = this.effect = this.lastDrag = this.t = null
    this.past.length = this.future.length = 0
    this.repairs.clear()
    this.callbacks.history?.()
  }
  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }
  // Only keep transform parameters in the history, never the full preview.
  // A drag commits once on release, including rotations and corner handles.
  record(from) {
    if (this.positionKey(from)===this.positionKey()) return
    this.past.push(from)
    if (this.past.length>100) this.past.shift()
    this.future.length = 0
    this.callbacks.history?.()
  }
  step(undo) {
    const incoming = undo ? this.past : this.future
    if (this.view.drag || !incoming.length) return false
    const outgoing = undo ? this.future : this.past
    outgoing.push(this.t)
    this.set(incoming.pop(),false)
    this.callbacks.history?.()
    return true
  }
  positionKey(t=this.t) {
    return [t.dx,t.dy,t.scale,t.angle].join(',')
  }
  // Keep recent AI patches for undo/redo without retaining a full raster
  // per gesture. Always keep the latest result, even on a very large image.
  cacheRepair(background,light) {
    const key = this.positionKey()
    const bytes = layer => layer ? layer.part.data.byteLength+layer.part.mask.byteLength : 0
    this.repairs.delete(key)
    this.repairs.set(key,{background,light,bytes:bytes(background)+bytes(light)})
    let total = 0, count = 0
    for (const [id,repair] of [...this.repairs].reverse()) {
      total += repair.bytes
      count++
      if (id!==key && (total>64*1024*1024 || count>100)) this.repairs.delete(id)
    }
  }
  get needsRepair() {
    return !!this.t && !this.item && !this.repairs.has(this.positionKey())
  }
  updateRepair() {
    const pending = this.needsRepair
    this.moveApply.lastChild.nodeValue = pending ? 'AI 修补并应用' : '应用'
    this.moveApply.title = pending ? '确认后一次生成原位背景和新位置光影 (Enter)' : '确认位置并保留图层 (Enter)'
    this.moveRepair.lastChild.nodeValue = pending ? '预览 AI 效果' : '重新生成'
    this.moveSource.textContent = pending ? '待生成' : '已生成'
    this.moveHint.textContent = pending ?
      (this.repairs.size ? '位置已变化。回到最近预览的位置可沿用生成结果。' : '棋盘格是待修补区域。确认生成后，AI 将补全原位背景，并融合新位置的边缘和光影。') :
      '此位置已生成。应用会直接使用当前预览。'
  }
  normalize(t) {
    const clamp = (v,min,max) => Math.max(min,Math.min(v,max))
    return {
      dx:clamp(Math.round(t.dx),-this.view.w,this.view.w),
      dy:clamp(Math.round(t.dy),-this.view.h,this.view.h),
      scale:clamp(Math.round(t.scale*10000)/10000,.01,8),
      angle:clamp(Math.round(t.angle*10)/10,-180,180)
    }
  }
  set(t,record=true) {
    const previous = this.t
    this.t = this.normalize(t)
    this.updateFields()
    this.preview()
    if (record) this.record(previous)
  }
  updateFields() {
    for (const [key,field] of Object.entries(this.fields)) field.value = key==='scale' ? +(100*this.t.scale).toFixed(2) : this.t[key]
  }
  get center() {
    const s = this.source
    return {x:s.x+s.width/2+this.t.dx,y:s.y+s.height/2+this.t.dy}
  }
  layout() {
    const {x,y} = this.center, z = this.view.z
    const w = this.source.width*this.t.scale*z, h = this.source.height*this.t.scale*z
    Object.assign(this.moveBox.style,{
      left:(x*z-w/2)+'px', top:(y*z-h/2)+'px', width:w+'px', height:h+'px',
      transform:'rotate('+this.t.angle+'deg)'
    })
    this.moveBox.hidden = this.view.peek
    this.moveBox.classList.toggle('tiny',Math.min(w,h)<24)
  }
  drag(d,pt) {
    const start = d.start
    if (!d.handle) {
      this.set({...d.t,dx:d.t.dx+pt.x-start.x,dy:d.t.dy+pt.y-start.y},false)
      return
    }
    const {x,y} = d.center
    if (d.handle==='turn') {
      const rad = Math.atan2(pt.y-y,pt.x-x)-Math.atan2(start.y-y,start.x-x)
      this.set({...d.t,angle:(d.t.angle+rad*180/Math.PI+540)%360-180},false)
    } else {
      const ratio = Math.hypot(pt.x-x,pt.y-y) / Math.max(.001,Math.hypot(start.x-x,start.y-y))
      this.set({...d.t,scale:d.t.scale*ratio},false)
    }
  }
  preview() {
    const {doc,source,t,view} = this
    const transformed = MoveRaster.transform(source,t,view.w,view.h)
    const part = LayerStack.except(transformed,this.block,view.w)
    this.object = {...this.object,part,transform:t,block:this.block}
    let message = ''
    if (!part) message = '物体已移出画布或落在保护区，请调整位置。'
    else if (this.block && part.mask.some((v,i) => !v && transformed.mask[i])) message = '与保护区重叠的部分将隐藏。'
    else if (part.x===0 || part.y===0 || part.x+part.width===view.w || part.y+part.height===view.h) {
      message = '超出画布的部分不会导出，之后可在图层中移回。'
    }
    const unchanged = this.positionKey()===this.positionKey(this.initial)
    this.moveReset.disabled = unchanged
    this.moveApply.disabled = !part || (!this.adding && unchanged)
    this.moveRepair.disabled = this.moveApply.disabled || !window.desktop
    this.updateRepair()
    this.moveWarning.textContent = message
    this.moveWarning.hidden = !message
    if (this.adding) {
      this.image = part ? LayerStack.render(doc.result,[this.object]) : doc.result
    } else if (this.item) {
      const items = this.adjustedItems()
      const flattened = LayerStack.render(doc.layers.original,items.filter(l => l.part))
      this.image = this.callbacks.blend(flattened)
    } else {
      const previous = this.background
      const repair = this.repairs.get(this.positionKey())
      this.background = repair ? repair.background : this.gap
      this.effect = repair?.light
      this.lightToggle.hidden = !this.effect
      this.lightToggle.textContent = this.effect?.visible ? '隐藏新位置光影' : '显示新位置光影'
      if (previous!==this.background) this.lastDrag = null
      // For a continuous drag, restore the old footprint and reuse the same
      // full-sized preview buffer. Never write into the document itself.
      if (view.drag?.type==='move' && this.lastDrag && !unchanged && part && this.background && !this.effect) {
        const old = this.lastDrag
        for (let row=0; row<old.height; row++) {
          const start = 4*((old.y+row)*view.w+old.x)
          this.image.data.set(doc.result.data.subarray(start,start+4*old.width),start)
        }
        LayerStack.draw(this.image,this.background)
        LayerStack.draw(this.image,this.object)
      } else this.image = unchanged ? doc.result : LayerStack.render(doc.result,this.parts())
      this.lastDrag = !unchanged && !this.effect && this.image!==doc.result ? part : null
    }
    view.paint()
    if (!view.drag) this.inspect()
  }
  adjustedItems() {
    const changed = this.positionKey()!==this.positionKey(this.initial)
    return this.doc.layers.items.map(l => l.id===this.item.id ? this.object :
      changed && l.owner===this.item.id ? {...l,visible:false} : l)
  }
  parts() {
    return [this.background,this.effect,this.object].filter(l => l?.part)
  }
  inspect() {
    if (this.item) {
      const items = this.doc.layers.items.filter(l => l!==this.item)
      if (this.object.part) items.push(this.object)
      this.stats = LayerStack.inspect(this.doc.layers.original,this.image,items,this.doc.edit,this.doc.protect)
    } else {
      this.stats = LayerStack.inspect(this.doc.result,this.image,this.parts())
    }
    this.callbacks.stats(this.stats)
    if (this.stats.outside) this.moveApply.disabled = true
  }
  instructions(box) {
    const center = p => {
      const x = Math.round((p.x+p.width/2-box.x)*100/box.width)
      const y = Math.round((p.y+p.height/2-box.y)*100/box.height)
      return '（距左 '+x+'%，距顶 '+y+'%）'
    }
    return '只在选区内修补。移除原位置'+center(this.source)+'的旧主体及其残影，沿周围纹理自然补全背景。' +
      '保留新位置'+center(this.object.part)+'已放好的内容，保持数量和姿态不变，衔接边缘与环境光。' +
      '仅在符合场景时调整阴影或倒影。保持原有透视和画风。'
  }
  repair(apply) {
    if (!window.desktop) return this.callbacks.error('请在桌面版使用 AI 智能移动。')
    if (this.moveApply.disabled || this.item) return
    const {protect,protected:locked,result,edit:selected} = this.doc
    try {
      // Show the model the source to erase and the exact new placement.
      // The drag preview's transparent placeholder is never uploaded.
      const base = LayerStack.render(result,[this.object])
      const {edit,origin,light,feather} = LayerStack.moveMasks(base,this.source,this.object.part,protect)
      const request = {base,edit,protect,protected:locked}
      this.generation.open(request,{
        repair:true,prompt:box => this.instructions(box),
        apply:apply ? () => this.callbacks.finish(true) : null,
        install:(generated,t) => {
          const {source,patch,region,box} = generated
          const match = EditPatch.registration(t,box)
          const warped = match?.ok ? Imaging.transform(patch,match) : {image:patch,coverage:null}
          const corrected = EditPatch.matchColor(source,warped.image,region,warped.coverage)
          if (!MoveRaster.changed(base,corrected,selected,origin,{box,coverage:warped.coverage,light})) {
            throw new Error('没有检测到有效修补，移动已保留。请调整描述后重试。')
          }
          const textured = EditPatch.matchGrain(source,corrected,region,warped.coverage)
          const restored = EditPatch.place(base,textured,box,warped.coverage)
          const blend = LayerStack.contactBlend(edit,this.object.part,base.width,feather)
          const mixed = ImageComposite.compose(base,restored,blend,protect,{feather})
          // Never feather the old object back into its own hole. The blend
          // belongs to the extra context ring and the new contact shadow.
          for (let p=0;p<origin.length;p++) {
            if (!origin[p] || !selected[p]) continue
            for (let i=4*p; i<4*p+4; i++) mixed.data[i]=restored.data[i]
          }
          const image = new ImageData(mixed.data,base.width,base.height)
          const fill = MoveRaster.cut(image,origin,protect)
          const shade = MoveRaster.cut(image,light,protect)
          const background = fill && LayerStack.make('repair','原位修补 · AI',fill)
          const lightLayer = shade && LayerStack.make('light','新位置光影 · AI',shade,{owner:this.object.id})
          this.cacheRepair(background,lightLayer)
          this.preview()
        }
      })
    } catch (err) { this.callbacks.error(err.message) }
  }
}
if (typeof module !== 'undefined') module.exports = ObjectMove
