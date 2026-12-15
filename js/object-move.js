'use strict'

// A transform is a transaction. Neither a drag nor an AI response writes to
// the document until Apply. Always sample the original, untransformed cutout.
class ObjectMove {
  constructor(view,generation,callbacks) {
    this.view = view
    this.generation = generation
    this.callbacks = callbacks
    const $ = id => document.getElementById(id)
    for (const id of ['moveBox','moveHeading','moveApply','moveRepair','moveReset','moveSource','moveWarning','moveLocal']) this[id] = $(id)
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
    this.lighting = $('moveLighting')
    this.lightToggle = $('moveLightToggle')
    this.lighting.onclick = () => this.repair(true)
    this.lightToggle.onclick = () => {
      this.light = {...this.light,visible:!this.light.visible}
      this.preview()
    }
    this.moveLocal.onclick = () => {
      this.useAI = !this.useAI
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
    this.local = item ? null : MoveRaster.fill(doc.result,this.source)
    this.repaired = null
    this.useAI = false
    this.object = item || LayerStack.make('object','移动物体',null,{source:this.source,block:this.block})
    this.background = item ? null : LayerStack.make('repair','原位修补',this.local)
    this.initial = item?.transform ?? {dx:0,dy:0,scale:1,angle:0}
    this.fields.dx.min = -width; this.fields.dx.max = width
    this.fields.dy.min = -height; this.fields.dy.max = height
    this.moveHeading.textContent = !item ? '智能移动' : adding ? '添加图片' : '调整位置'
    document.getElementById('moveFill').hidden = !!item
    this.moveRepair.disabled = !window.desktop
    this.view.moving = this
    this.set(this.initial)
  }
  close() {
    this.moveBox.hidden = true
    this.view.moving = this.doc = this.item = this.object = this.source = this.background = this.block = null
    this.local = this.repaired = this.image = this.light = this.effect = this.lastDrag = null
  }
  set(t) {
    const clamp = (v,min,max) => Math.max(min,Math.min(v,max))
    this.t = {
      dx:clamp(Math.round(t.dx),-this.view.w,this.view.w),
      dy:clamp(Math.round(t.dy),-this.view.h,this.view.h),
      scale:clamp(Math.round(t.scale*10000)/10000,.01,8),
      angle:clamp(Math.round(t.angle*10)/10,-180,180)
    }
    this.updateFields()
    this.preview()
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
      this.set({...d.t,dx:d.t.dx+pt.x-start.x,dy:d.t.dy+pt.y-start.y})
      return
    }
    const {x,y} = d.center
    if (d.handle==='turn') {
      const rad = Math.atan2(pt.y-y,pt.x-x)-Math.atan2(start.y-y,start.x-x)
      this.set({...d.t,angle:(d.t.angle+rad*180/Math.PI+540)%360-180})
    } else {
      const ratio = Math.hypot(pt.x-x,pt.y-y) / Math.max(.001,Math.hypot(start.x-x,start.y-y))
      this.set({...d.t,scale:d.t.scale*ratio})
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
    const unchanged = Object.keys(t).every(k => t[k]===this.initial[k])
    this.moveApply.disabled = !part || (!this.adding && unchanged)
    this.lighting.disabled = this.moveApply.disabled || !window.desktop
    this.moveWarning.textContent = message
    this.moveWarning.hidden = !message
    if (this.adding) {
      this.image = part ? LayerStack.render(doc.result,[this.object]) : doc.result
    } else if (this.item) {
      const items = this.adjustedItems()
      const flattened = LayerStack.render(doc.layers.original,items.filter(l => l.part))
      this.image = this.callbacks.blend(flattened)
    } else {
      const fill = this.useAI ? this.repaired : this.local
      this.background = {...this.background,part:fill,name:this.useAI ? '原位修补 · AI' : '原位修补'}
      this.moveSource.textContent = this.useAI ? 'AI 修补' : '本地修补'
      this.moveLocal.hidden = !this.repaired
      this.moveLocal.textContent = this.useAI ? '切换到本地修补' : '切换到 AI 修补'
      this.effect = this.light && this.light.fill===fill && Object.keys(t).every(k => t[k]===this.light.position[k]) ? this.light : null
      this.lightToggle.hidden = !this.effect
      this.lightToggle.textContent = this.effect?.visible ? '隐藏光影' : '显示光影'
      if (this.light && !this.effect && !message) {
        this.moveWarning.textContent = '位置或修补图已变化，旧光影不再应用。'
        this.moveWarning.hidden = false
      }
      // For a continuous drag, restore the old footprint and reuse the same
      // full-sized preview buffer. Never write into the document itself.
      if (view.drag?.type==='move' && this.lastDrag && !unchanged && part && !this.effect) {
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
    const changed = Object.keys(this.t).some(k => this.initial[k]!==this.t[k])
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
  repair(lighting) {
    const {protect,protected:locked} = this.doc
    try {
      const base = lighting ? LayerStack.render(this.doc.result,[this.background,this.object]) : this.doc.result
      const edit = lighting ? LayerStack.lighting(base,this.source,this.object.part,protect) : this.doc.edit
      const direction = [(this.t.dx>0?'右':'左'),(this.t.dy>0?'下':'上')]
      const where = Math.abs(this.t.dx)>Math.abs(this.t.dy) ? direction[0] : direction[1]
      const prompt = (this.t.dx || this.t.dy ? '物体已向'+where+'移动。清除旧位置残留的阴影或倒影。' : '') +
        '在主体新位置周围延续原画的纹理与光照，按环境补出自然的接触阴影，水面补倒影。保留主体外形和色彩，不新增物体。'
      this.generation.open({base,edit,protect,protected:locked},{repair:true,lighting,prompt,install:(generated,t) => {
        const {source,patch,region,box} = generated
        const match = EditPatch.registration(t,box)
        const warped = match?.ok ? Imaging.transform(patch,match) : {image:patch,coverage:null}
        const corrected = EditPatch.matchColor(source,warped.image,region,warped.coverage)
        const placed = EditPatch.place(base,corrected,box,warped.coverage)
        if (lighting) {
          const mixed = ImageComposite.compose(base,placed,edit,protect,{feather:3})
          const part = MoveRaster.cut(new ImageData(mixed.data,base.width,base.height),edit,protect)
          this.light = LayerStack.make('light','环境光影 · AI',part,{
            position:this.t,owner:this.object.id,fill:this.background.part
          })
        } else {
          this.repaired = MoveRaster.cut(placed,edit,protect)
          this.useAI = true
        }
        this.preview()
      }})
    } catch (err) { this.callbacks.error(err.message) }
  }
}
