'use strict'

class LayerPanel {
  constructor(callbacks) {
    this.callbacks = callbacks
    this.open = false
    this.thumbs = new WeakMap()
    const $ = id => document.getElementById(id)
    this.list = $('layerList')
    this.opacity = $('layerOpacity')
    $('newLayer').onclick = callbacks.create
    $('layerDraw').onclick = () => callbacks.paint(true)
    $('layersToggle').onclick = () => callbacks.toggle(!this.open)
    $('editToggle').onclick = () => callbacks.toggle(false)
    this.opacity.oninput = () => {
      if (!this.current) return
      this.stack.change(this.current,{opacity:+this.opacity.value},true)
      callbacks.changed()
    }
    this.opacity.onchange = () => { this.stack.sliding = false }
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
    $('layerMove').onclick = () => callbacks.move(this.current)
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
    $('addLayer').onclick = () => { $('layerFile').value = ''; $('layerFile').click() }
    $('layerFile').onchange = () => {
      const file = $('layerFile').files[0]
      if (file) callbacks.add(file)
    }
  }

  show(open) {
    this.open = open
    document.body.classList.toggle('showLayers',open)
    document.getElementById('layersToggle').setAttribute('aria-pressed',open)
    document.getElementById('editToggle').setAttribute('aria-pressed',!open)
    document.querySelector('aside').scrollTop = 0
  }

  rename() {
    const item = this.current
    const label = this.list.querySelector('.active span')
    if (!item || !label || label.querySelector('input')) return
    const input = document.createElement('input')
    input.setAttribute('aria-label','图层名称')
    input.maxLength = 48
    input.value = item.name
    label.replaceChildren(input)
    input.onkeydown = event => {
      event.stopPropagation()
      if (event.isComposing) return
      if (event.key==='Escape') input.value = item.name
      if (event.key==='Enter' || event.key==='Escape') input.blur()
    }
    input.onclick = e => e.stopPropagation()
    input.onblur = () => {
      const name = input.value.trim() || item.name
      label.textContent = name
      if (name !== item.name) {
        this.stack.change(item,{name})
        this.callbacks.changed()
      }
    }
    input.select()
  }

  thumbnail(canvas,part) {
    if (!part) return
    const cached = this.thumbs.get(part)
    const ctx = canvas.getContext('2d')
    if (cached) return ctx.drawImage(cached,0,0)
    const {width:w,height:h,data,mask} = part
    const surface = new OffscreenCanvas(w,h)
    const image = mask ? new ImageData(data.slice(),w,h) : part
    if (mask) for (let i=0; i<mask.length; i++) if (!mask[i]) image.data[i*4+3]=0
    surface.getContext('2d').putImageData(image,0,0)
    const scale = Math.min(canvas.width/w,canvas.height/h)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(surface,(canvas.width-w*scale)/2,(canvas.height-h*scale)/2,w*scale,h*scale)
    surface.width = 0
    this.thumbs.set(part,canvas)
  }

  render(doc) {
    const $ = id => document.getElementById(id)
    const stack = this.stack = doc.layers
    const live = doc.candidate && doc.stats.selected && !stack.live.removed ? stack.live : null
    const layers = stack.items.slice().reverse()
    if (live) layers.unshift(live)
    $('layerCount').textContent = layers.length+1
    if (!this.open) { this.current = null; return }
    const active = this.current = layers.find(l => l.id===stack.selected) || layers[0]
    stack.selected = active?.id
    const amount = active?.opacity ?? 100
    this.opacity.value = amount
    this.opacity.style.setProperty('--pct',amount+'%')
    this.opacity.previousElementSibling.value = amount+'%'
    this.opacity.disabled = $('layerDelete').disabled = $('layerRename').disabled = !active
    const index = stack.items.indexOf(active)
    $('layerUp').disabled = index<0 || index===stack.items.length-1
    $('layerDown').disabled = index<=0
    $('layerCopy').disabled = index<0
    const paint = active?.kind==='paint'
    $('layerMove').hidden = active?.kind!=='object' && !(paint && active.part)
    $('layerMove').disabled = !active?.visible || !active.opacity
    $('layerNote').textContent = !active ? '原图已锁定。可新建透明图层或添加图片。' :
      paint ? !active.visible || !active.opacity ? '请先显示图层并提高不透明度，再继续绘制。' :
        '笔迹随 PNG 导出，保护区不会落笔。' :
      active===live ? '本轮重绘跟随选区变化。继续编辑或新建图层时，会将当前效果保留为独立图层。' :
        '导出 PNG 会合并可见图层。关闭图片前请导出需要的结果。'
    layers.push({kind:'base',name:'原图',part:stack.original,visible:true})
    const rows = layers.map(item => {
      const row = $('layerRow').content.firstElementChild.cloneNode(true)
      const fixed = item.kind==='base'
      row.dataset.kind = item.kind
      row.classList.toggle('active',item===active)
      row.querySelector('span').textContent = item.name
      row.querySelector('small').textContent = fixed ? '锁定' : item===live ? '本轮' : item.opacity+'%'
      this.thumbnail(row.querySelector('canvas'),item===live ? doc.candidate : item.part)
      const [eye,select] = row.querySelectorAll('button')
      eye.disabled = select.disabled = fixed
      eye.title = fixed ? '原图已锁定' : (item.visible ? '隐藏' : '显示')+'「'+item.name+'」'
      eye.setAttribute('aria-label',eye.title)
      eye.setAttribute('aria-pressed',item.visible)
      eye.onclick = () => {
        stack.change(item,{visible:!item.visible})
        stack.selected = item.id
        this.callbacks.changed()
      }
      select.title = item.name
      select.onclick = () => {
        if (stack.selected===item.id) return
        stack.selected = item.id
        this.render(doc)
        this.callbacks.paint(true)
      }
      select.ondblclick = () => this.rename()
      return row
    })
    this.list.replaceChildren(...rows)
    const selected = this.list.querySelector('.active')
    if (selected) {
      const top = selected.getBoundingClientRect().top - this.list.getBoundingClientRect().top
      if (top<0) this.list.scrollTop += top
      else if (top+selected.offsetHeight>this.list.clientHeight) this.list.scrollTop += top+selected.offsetHeight-this.list.clientHeight
    }
  }
}
