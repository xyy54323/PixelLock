'use strict'

class MobileLayers {
  constructor(callbacks) {
    this.callbacks = callbacks
    const dialog = this.dialog = document.getElementById('layerPanel')
    const $ = id => dialog.querySelector('#'+id)
    this.template = dialog.querySelector('template').content.firstElementChild
    this.list = $('layerList')
    this.opacity = $('layerOpacity')
    this.rows = new Map()
    dialog.addEventListener('close',() => {
      if (dialog.open) return
      this.stack.sliding = false
      this.stack = this.current = null
      this.list.replaceChildren()
      this.rows.clear()
    })
    $('closeLayers').onclick = () => dialog.close()
    $('layerUndo').onclick = () => callbacks.history(true)
    $('layerRedo').onclick = () => callbacks.history(false)
    $('newLayer').onclick = () => { dialog.close(); callbacks.create() }
    $('addLayer').onclick = () => { dialog.close(); callbacks.add() }
    $('layerDraw').onclick = () => { dialog.close(); callbacks.draw(this.current) }
    $('layerMove').onclick = () => { dialog.close(); callbacks.move(this.current) }
    this.opacity.oninput = () => {
      this.stack.change(this.current,{opacity:+this.opacity.value},true)
      callbacks.changed()
    }
    this.opacity.onchange = this.opacity.onpointercancel = () => { this.stack.sliding = false }
    $('layerDelete').onclick = () => {
      this.stack.remove(this.current)
      callbacks.changed()
    }
    for (const [id,direction] of [['layerUp',1],['layerDown',-1]]) {
      $(id).onclick = () => {
        this.stack.reorder(this.current,direction)
        callbacks.changed()
      }
    }
    $('layerRename').onclick = () => this.rename()
    $('layerCopy').onclick = () => {
      const item = this.current
      const copy = {...item,id:LayerStack.next++,name:item.name+' 副本',visible:true}
      const items = this.stack.items.slice()
      items.splice(items.indexOf(item)+1,0,copy)
      this.stack.snapshot()
      this.stack.items = items
      this.stack.selected = copy.id
      callbacks.changed()
    }
  }

  open(doc) {
    this.dialog.showModal()
    this.render(doc)
  }

  rename() {
    const item = this.current
    const row = this.rows.get(item.id)
    const select = row.querySelector('[data-layer-action=select]')
    const input = document.createElement('input')
    input.setAttribute('aria-label','图层名称')
    input.maxLength = 48
    input.enterKeyHint = 'done'
    input.value = item.name
    select.hidden = true
    row.append(input)
    input.onkeydown = event => {
      if (event.isComposing) return
      if (event.key==='Escape' || event.key==='Enter') {
        event.preventDefault()
        if (event.key==='Escape') input.value = item.name
        input.blur()
      }
    }
    input.onblur = () => {
      const name = input.value.trim()
      select.hidden = false
      input.remove()
      if (name && name!==item.name) {
        this.stack.change(item,{name})
        this.callbacks.changed()
      }
    }
    input.focus()
    input.select()
  }

  // Sample straight into the thumbnail. Avoid a second full-size surface on phones.
  thumbnail(canvas,part) {
    if (canvas.source===part) return
    canvas.source = part
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0,0,canvas.width,canvas.height)
    if (!part) return
    const {width,height,data,mask} = part
    const scale = Math.min(canvas.width/width,canvas.height/height)
    const w = Math.max(1,Math.round(width*scale)), h = Math.max(1,Math.round(height*scale))
    const thumb = new ImageData(w,h)
    const pixels = new Uint32Array(data.buffer,data.byteOffset,width*height)
    const dest = new Uint32Array(thumb.data.buffer)
    for (let y=0; y<h; y++) {
      const offset = Math.floor((y+.5)*height/h)*width
      for (let x=0; x<w; x++) {
        const i = offset+Math.floor((x+.5)*width/w)
        if (!mask || mask[i]) dest[y*w+x] = pixels[i]
      }
    }
    ctx.putImageData(thumb,Math.floor((canvas.width-w)/2),Math.floor((canvas.height-h)/2))
  }

  render(doc) {
    if (!this.dialog.open) return
    const $ = id => document.getElementById(id)
    const stack = this.stack = doc.layers
    const live = doc.patch && doc.stats.selected && !stack.live.removed ? stack.live : null
    const layers = stack.items.slice().reverse()
    if (live) layers.unshift(live)
    const active = this.current = layers.find(l => l.id===stack.selected) || layers[0]
    stack.selected = active?.id
    const index = stack.items.indexOf(active)
    $('layerUndo').disabled = !this.callbacks.canStep(true)
    $('layerRedo').disabled = !this.callbacks.canStep(false)
    $('layerUp').disabled = index<0 || index===stack.items.length-1
    $('layerDown').disabled = index<=0
    $('layerCopy').disabled = $('layerDelete').disabled = index<0
    $('layerRename').disabled = this.opacity.disabled = !active
    const amount = active?.opacity ?? 100
    this.opacity.value = amount
    this.opacity.style.setProperty('--pct',amount+'%')
    $('layerPercent').value = amount+'%'
    const paint = active?.kind==='paint'
    $('layerDraw').hidden = !paint
    $('layerMove').hidden = active?.kind!=='object' && !(paint && active.part)
    $('layerMove').disabled = $('layerDraw').disabled = !active?.visible || !amount
    this.dialog.querySelector('.layerEdit').hidden = $('layerDraw').hidden && $('layerMove').hidden
    this.dialog.querySelector('.layerSettings').hidden = !active

    layers.push({id:'base',kind:'base',name:'原图',part:stack.original,visible:true})
    $('layerCount').textContent = layers.length
    // Keep rows in place during slider drags and rename blur / button taps.
    const rows = new Map()
    layers.forEach((item,i) => {
      const fixed = item.kind==='base'
      const row = this.rows.get(item.id) || this.template.cloneNode(true)
      rows.set(item.id,row)
      row.dataset.kind = item.kind
      row.classList.toggle('active',item===active)
      row.querySelector('span').textContent = item.name
      row.querySelector('small').textContent = fixed ? '锁定' : item===live ? '本轮' : item.opacity+'%'
      this.thumbnail(row.querySelector('canvas'),item===live ? doc.result : item.part)
      const [eye,select] = row.querySelectorAll('button')
      eye.disabled = select.disabled = fixed
      eye.setAttribute('aria-label',fixed ? '原图已锁定' : (item.visible ? '隐藏' : '显示')+'「'+item.name+'」')
      eye.setAttribute('aria-pressed',item.visible)
      select.setAttribute('aria-pressed',item===active)
      eye.onclick = () => {
        stack.change(item,{visible:!item.visible})
        stack.selected = item.id
        this.callbacks.changed()
      }
      select.onclick = () => {
        if (stack.selected===item.id) return
        stack.selected = item.id
        this.render(doc)
      }
      if (this.list.children[i]!==row) this.list.insertBefore(row,this.list.children[i] || null)
    })
    for (const [id,row] of this.rows) if (!rows.has(id)) row.remove()
    this.rows = rows
    if (active) rows.get(active.id).scrollIntoView({block:'nearest'})
  }
}
