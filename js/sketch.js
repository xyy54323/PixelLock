// A separate, crop-sized drawing. The faded photo and the selection overlay
// are display layers only, never part of the sketch sent to the model.
(() => {
  'use strict'
  function draw(photo, mask, previous = null) {
    const {width:w, height:h} = photo
    const dialog = document.createElement('dialog')
    dialog.id = 'sketchDialog'
    dialog.setAttribute('aria-labelledby','sketchTitle')
    dialog.innerHTML = `
      <div class="sketchHead">
        <button id="sketchCancel">取消</button>
        <h2 id="sketchTitle">画草稿</h2>
        <button id="sketchUse" class="primary" disabled>使用草稿</button>
      </div>
      <div id="sketchStage">
        <div id="sketchPaper">
          <canvas id="sketchPhoto" aria-hidden="true"></canvas>
          <canvas id="sketchInk" aria-label="在亮色区域画出想要的轮廓"></canvas>
          <div id="sketchCursor" hidden></div>
        </div>
      </div>
      <div class="sketchHint">在亮区画出轮廓，AI 会按草稿的位置和比例生成。</div>
      <div class="sketchTools">
        <button id="sketchPen" aria-pressed="true">画笔</button>
        <button id="sketchErase" aria-pressed="false">橡皮</button>
        <button id="sketchUndo" disabled>撤销</button>
        <button id="sketchRedo" disabled>重做</button>
        <button id="sketchClear" disabled>清空</button>
      </div>
      <div class="sketchWidth">
        <label for="sketchSize">粗细</label>
        <input id="sketchSize" type="range" min="1">
        <output id="sketchDiameter" for="sketchSize"></output>
      </div>`
    const el = id => dialog.querySelector('#sketch'+id)
    const canvas = el('Ink'), cursor = el('Cursor'), size = el('Size')
    const stage = el('Stage'), paper = el('Paper')
    const ink = new Uint8Array(w*h), history = new MaskHistory(w,h,ink,new Uint8Array(w*h))
    const backdrop = new ImageData(w,h), layer = new ImageData(w,h)
    for (let p=0,i=0; p<ink.length; p++,i+=4) {
      const allowed = mask.data[i] > 127
      if (allowed && previous && previous.data[i] < 128) ink[p] = 255
      const strength = (allowed ? .32 : .45) * photo.data[i+3] / 255
      const tone = allowed ? 255*(1-strength) : 18
      for (let c=0;c<3;c++) backdrop.data[i+c] = tone + photo.data[i+c]*strength
      backdrop.data[i+3] = 255
    }
    for (const target of [canvas,el('Photo')]) {
      target.width = w
      target.height = h
    }
    el('Photo').getContext('2d').putImageData(backdrop,0,0)
    const ctx = canvas.getContext('2d')
    let pointer = null, last, erasing = false, count = 0
    function paint(x=0,y=0,right=w,bottom=h) {
      x = Math.max(0,Math.floor(x))
      y = Math.max(0,Math.floor(y))
      right = Math.min(w,Math.ceil(right))
      bottom = Math.min(h,Math.ceil(bottom))
      if (right<=x || bottom<=y) return
      for (let row=y; row<bottom; row++) {
        for (let p=row*w+x, end=row*w+right; p<end; p++) {
          // Clip before committing the stroke so undo never resurrects ink
          // outside the mask, including holes made with the protection tool.
          if (!mask.data[p*4]) ink[p] = 0
          const alpha = p*4+3
          if (layer.data[alpha] === ink[p]) continue
          count += ink[p] ? 1 : -1
          layer.data[alpha] = ink[p]
        }
      }
      ctx.putImageData(layer,0,0,x,y,right-x,bottom-y)
    }
    const fit = new ResizeObserver(() => {
      const scale = Math.min(stage.clientWidth/w,stage.clientHeight/h)
      paper.style.width = w*scale+'px'
      paper.style.height = h*scale+'px'
    })
    function controls() {
      const active = pointer !== null
      el('Use').disabled = el('Clear').disabled = active || !count
      el('Undo').disabled = !history.canUndo
      el('Redo').disabled = !history.canRedo
      el('Pen').disabled = el('Erase').disabled = size.disabled = active
      el('Pen').setAttribute('aria-pressed',!erasing)
      el('Erase').setAttribute('aria-pressed',erasing)
    }
    function command(action) {
      if (pointer !== null) return
      if (action === 'clear') {
        history.begin()
        history.clear('all')
        history.commit()
      } else history[action]()
      paint()
      controls()
    }
    el('Undo').onclick = () => command('undo')
    el('Redo').onclick = () => command('redo')
    el('Clear').onclick = () => command('clear')
    el('Pen').onclick = () => { erasing = false; controls() }
    el('Erase').onclick = () => { erasing = true; controls() }
    size.max = Math.max(8,Math.round(Math.max(w,h)/10))
    size.value = Math.max(1,Math.round(Math.max(w,h)/120))
    size.oninput = () => {
      el('Diameter').textContent = size.value+' px'
      size.style.setProperty('--pct', (size.value-1)/(size.max-1)*100+'%')
    }
    size.oninput()
    function move(e) {
      if (pointer !== null && pointer !== e.pointerId) return
      const rect = canvas.getBoundingClientRect()
      const x = (e.clientX-rect.left)*w/rect.width, y = (e.clientY-rect.top)*h/rect.height
      const thickness = +size.value
      cursor.hidden = false
      cursor.style.left = x*100/w+'%'
      cursor.style.top = y*100/h+'%'
      cursor.style.width = cursor.style.height = Math.max(4,thickness*rect.width/w)+'px'
      if (pointer === null) return
      const a = last || {x,y}, r = thickness/2+1
      history.line(erasing ? 'erase':'edit',a.x,a.y,x,y,thickness)
      paint(Math.min(x,a.x)-r,Math.min(y,a.y)-r,Math.max(x,a.x)+r,Math.max(y,a.y)+r)
      last = {x,y}
    }
    function stop() {
      cursor.hidden = true
      if (pointer === null) return
      pointer = null
      history.cancel()
      paint()
      controls()
    }
    canvas.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0 || pointer !== null) return
      canvas.setPointerCapture(e.pointerId)
      pointer = e.pointerId
      last = null
      history.begin()
      controls()
      move(e)
    }
    canvas.onpointermove = move
    canvas.onpointerup = e => {
      if (pointer !== e.pointerId) return
      move(e)
      pointer = null
      history.commit()
      cursor.hidden = true
      controls()
    }
    canvas.onpointercancel = canvas.onlostpointercapture = e => { if (pointer===e.pointerId) stop() }
    canvas.onpointerleave = () => { cursor.hidden = true }
    canvas.oncontextmenu = e => e.preventDefault()
    canvas.addEventListener('touchstart',e => e.preventDefault(),{passive:false})
    dialog.onkeydown = e => {
      if ((e.ctrlKey || e.metaKey) && ['z','y'].includes(e.key.toLowerCase())) {
        e.preventDefault()
        command(e.shiftKey || e.key.toLowerCase()==='y' ? 'redo' : 'undo')
      }
    }
    paint()
    controls()
    document.body.append(dialog)
    dialog.showModal()
    fit.observe(stage)
    window.addEventListener('blur',stop)
    return new Promise(resolve => {
      function finish(result) {
        window.removeEventListener('blur',stop)
        fit.disconnect()
        dialog.close()
        dialog.remove()
        resolve(result)
      }
      el('Cancel').onclick = () => finish(null)
      dialog.oncancel = e => { e.preventDefault(); finish(null) }
      el('Use').onclick = () => {
        const result = new ImageData(w,h)
        result.data.fill(255)
        for (let p=0,i=0;p<ink.length;p++,i+=4) {
          if (ink[p]) result.data[i] = result.data[i+1] = result.data[i+2] = 0
        }
        finish(result)
      }
    })
  }
  window.Sketch = {draw}
})()
