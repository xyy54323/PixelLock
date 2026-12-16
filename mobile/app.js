(() => {
  'use strict'
  const $ = id => document.getElementById(id)
  const tools = [...document.querySelectorAll('[data-tool]')]
  let doc, previous, redoMove, dirty = false, toastTimer, blendTimer
  const view = new TouchCanvas(changed,inkChanged,painted)
  const brushes = new BrushPicker(() => boardPen(false))
  const repaint = new Repaint(install,notify)
  const panel = new MobileLayers({
    changed:layersChanged, create:newLayer, draw:drawLayer, move:startMove, add:() => $('layerFile').click(),
    history:layerHistory, canStep:canLayerStep
  })
  const move = new ObjectMove(view,repaint,{
    finish:finishMove, error:notify, history:historyControls,
    blend:base => doc.patch ? blend(base).image : base,
    stats:stats => { if (stats.outside) notify('移动范围外出现变化，已阻止应用') }
  })
  const idle = () => !view.pointers.size && !view.peeking && !document.querySelector('dialog[open]')
  function notify(message) {
    clearTimeout(toastTimer)
    $('toast').textContent = message
    $('toast').hidden = false
    toastTimer = setTimeout(() => { $('toast').hidden = true },3200)
  }
  function confirmAction(title,detail,action) {
    $('question').textContent = title
    $('explanation').textContent = detail
    $('positive').textContent = action
    const dialog = $('confirm')
    dialog.showModal()
    // The close event may arrive after the next hardware back press. Resolve
    // the current question as soon as the user chooses an action.
    return new Promise(resolve => {
      const finish = accepted => {
        $('positive').onclick = $('negative').onclick = dialog.oncancel = null
        dialog.close()
        resolve(accepted)
      }
      $('positive').onclick = () => finish(true)
      $('negative').onclick = () => finish(false)
      dialog.oncancel = event => { event.preventDefault(); finish(false) }
    })
  }
  function canReplace() {
    return !dirty || confirmAction('放弃当前编辑？','当前选区和未保存的结果会丢失。需要保留图片时，请先保存。','放弃编辑')
  }
  async function busy(text,task) {
    $('busyText').textContent = text
    $('busy').showModal()
    try {
      await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve,0)))
      return await task()
    } catch (error) {
      notify(error.message || '操作失败，请重试')
    } finally { $('busy').close() }
  }
  function setRange(id,label) {
    const input = $(id)
    input.style.setProperty('--pct', (input.value-input.min)/(input.max-input.min)*100+'%')
    $(label).textContent = input.value+(id==='opacity' ? '%' : ' px')
  }
  function pickInk(color) {
    $('boardColor').value = color
    for (const chip of $('boardPalette').children) chip.setAttribute('aria-pressed',chip.dataset.color === color)
    boardPen(false)
  }
  function boardPen(erase) {
    view.inkColor = erase ? null : $('boardColor').value
    view.brushType = brushes.type
    $('boardPen').setAttribute('aria-pressed',!erase)
    $('boardErase').setAttribute('aria-pressed',erase)
    $('inkLabel').textContent = erase ? '橡皮' : brushes.name
  }
  function tool(mode) {
    if (view.pointers.size || view.peeking || view.moving) return
    const painting = mode==='paint', drawing = painting || mode==='board'
    const switching = mode!==view.tool && (drawing || view.tool==='board' || view.tool==='paint')
    if (mode==='board') {
      if (!doc.stats?.selected) return notify('请先涂抹或框选要画草稿的区域')
      doc.board ??= new SketchBoard(doc)
    }
    if (drawing) boardPen(false)
    if (!painting) view.paintBoard = view.paintLayer = view.paintOverlay = null
    view.tool = mode
    document.body.classList.toggle('drawingBoard',drawing)
    document.body.classList.toggle('painting',painting)
    $('boardDone').hidden = $('boardTools').hidden = $('inkParameters').hidden = !drawing
    $('parameters').hidden = $('overlay').hidden = document.querySelector('nav').hidden = drawing
    $('boardSize').setAttribute('aria-label',painting ? '图层画笔大小' : '草稿笔刷大小')
    for (const el of tools) el.setAttribute('aria-pressed',el.dataset.tool===mode)
    const brush = !['rect','pan'].includes(mode)
    $('toolHint').hidden = brush
    $('toolHint').textContent = mode==='rect' ? '拖动划出矩形修改区' : '单指移动图片，双指缩放'
    for (const id of ['sizeLabel','size','diameter']) $(id).hidden = !brush
    if (mode !== 'pan') view.showMask(true)
    $('size').style.setProperty('--accent',mode==='protect'?'var(--blue)':'')
    if (switching) {
      view.tint()
      view.paint()
      if (doc.stats) controls()
    }
  }
  function create(base,name,round = 1) {
    const edit = new Uint8Array(base.width*base.height),protect = new Uint8Array(edit.length)
    return {base,name,round,edit,protect,layers:new LayerStack(base),history:new MaskHistory(base.width,base.height,edit,protect),
      result:base,opacity:100,feather:Math.min(8,Math.round(Math.min(base.width,base.height)/80))}
  }
  function activate(next,keep = false) {
    clearTimeout(blendTimer)
    redoMove = null
    doc = next
    const {width,height} = doc.base
    $('name').textContent = doc.name+' · '+width+' × '+height
    $('round').textContent = doc.sample ? '示例' : '第 '+doc.round+' 轮'
    $('prompt').value = ''
    $('feather').value = doc.feather
    $('opacity').value = doc.opacity
    if (!keep) {
      $('size').value = Math.max(1,Math.round(Math.min(width,height)/10))
      $('boardSize').value = Math.max(1,Math.round(Math.min(width,height)/96))
    }
    setRange('boardSize','inkDiameter')
    setRange('size','diameter')
    setRange('feather','featherValue')
    setRange('opacity','opacityValue')
    view.load(doc,keep)
    tool('edit')
    compose()
    if (doc.patch) view.showMask(false)
  }
  function demo() {
    // A portrait crop of the bundled illustration keeps both boats visible.
    const {base} = ImageDemo.create()
    const sample = new ImageData(960,1000)
    for (let y = 0; y < sample.height; y++) {
      const start = (y*base.width+105)*4
      sample.data.set(base.data.subarray(start,start+sample.width*4),y*sample.width*4)
    }
    dirty = false
    previous = null
    activate({...create(sample,'海岸灯塔'),sample:true})
  }
  function blend(base,amount=doc.layers.live.visible ? doc.layers.live.opacity : 0,capture) {
    const {edit,protect,patch,opacity,feather} = doc
    const candidate = EditPatch.place(base,patch.image,patch.box,patch.coverage)
    const {data,...stats} = ImageComposite.compose(base,candidate,edit,protect,{
      feather,opacity:opacity/100,layerOpacity:amount/100,capture
    })
    return {candidate,image:new ImageData(data,base.width,base.height),stats}
  }
  function compose() {
    clearTimeout(blendTimer)
    blendTimer = null
    const {base,edit,protect,patch} = doc
    doc.protected = protect.some(Boolean)
    if (patch) {
      const {image,stats} = blend(base)
      doc.result = image
      doc.stats = stats
    } else {
      doc.result = base
      doc.stats = ImageComposite.inspect(base,base,edit,protect)
    }
    controls()
    view.paint()
  }
  function historyControls() {
    const drawing = view.tool === 'board'
    const history = view.moving || (drawing ? doc.board : doc.history)
    for (const undo of [true,false]) {
      const layers = !view.moving && !drawing && useLayers(undo)
      $(undo?'undo':'redo').disabled = !(layers ? canLayerStep(undo) : undo ? history.canUndo : history.canRedo)
    }
    $('clear').disabled = drawing ? !doc.board.hasInk : !doc.stats.selected && !doc.protect.some(Boolean)
    $('clear').textContent = drawing ? '清空草稿' : '清空'
    $('boardTool').classList.toggle('hasInk',!!doc.board?.hasInk)
  }
  function controls() {
    const {outside,changed,selected} = doc.stats
    const {patch,edit} = doc
    const drawing = view.tool === 'board' || view.tool === 'paint'
    const result = !!patch && !!selected
    const hasLayers = doc.layers.items.some(l => l.visible && l.opacity && l.part)
    historyControls()
    $('save').disabled = drawing || !!outside || (!result && !hasLayers && doc.round===1)
    $('backRound').hidden = drawing || !previous
    $('continueEdit').hidden = drawing || !result
    $('continueEdit').disabled = !!outside || !changed
    $('compare').disabled = !result && !selected && !hasLayers && $('clear').disabled
    $('peekLabel').textContent = !patch && hasLayers ? '原图' : '本轮原图'
    document.body.classList.toggle('hasResult',result && !drawing)
    $('status').classList.toggle('ok',!drawing && result && !outside)
    $('status').textContent = outside ? '校验异常，禁止导出' : view.paintLayer ? '绘制 · '+view.paintLayer.name : drawing ? '在亮区画草稿' :
      result ? '选区外 0 像素变化' : selected ? '选区 '+(selected*100/edit.length).toFixed(1)+'%' :
      doc.round > 1 ? '请重新选区' : '双指缩放'
    const summary = result ? (patch.aligned?'已对齐':'按原位贴回')+(patch.matched?' · 已校色':'')+' · ' : ''
    $('verified').lastElementChild.textContent = summary+'选区外和保护区变化 '+outside+' 像素'
    panel.render(doc)
  }
  function inkChanged() {
    redoMove = null
    dirty = true
    historyControls()
  }
  function changed() {
    doc.layerFocus = false
    redoMove = null
    dirty = true
    view.showMask(true)
    compose()
  }
  function command(name) {
    if (!idle()) return
    const undo = name==='undo'
    if (view.moving) return move.step(undo)
    if (view.tool === 'board') {
      if (name!=='all' && doc.board[name]()) {
        view.tint()
        inkChanged()
      }
      return
    }
    const history = doc.history
    let edited
    if (name==='undo' || name==='redo') {
      if (useLayers(undo)) return layerHistory(undo)
      edited = history[name]()
    }
    else {
      history.begin()
      if (name==='all') history.fill()
      else history.clear('all')
      edited = history.commit()
    }
    if (edited) { view.tint(); changed() }
  }
  function install(patch) {
    const stack = doc.layers
    const old = doc.patch, live = stack.live, selected = stack.selected
    stack.live = LayerStack.make('ai','局部重绘',null)
    stack.selected = stack.live.id
    doc.patch = patch
    try { compose() } catch (error) {
      doc.patch = old
      stack.live = live
      stack.selected = selected
      throw error
    }
    doc.livePatch = patch
    stack.resetHistory()
    doc.layerFocus = false
    redoMove = null
    dirty = true
    if (view.tool === 'board') tool('edit')
    historyControls()
    view.showMask(false)
    notify('已合成，按住对比查看原图')
  }
  function checked() {
    const stats = ImageComposite.inspect(doc.base,doc.result,doc.edit,doc.protect)
    if (stats.outside) throw new Error('选区外出现变化，已停止操作。')
    const {original,items,live} = doc.layers
    if (items.length && LayerStack.inspect(original,doc.result,items,
      doc.patch && live.visible ? doc.edit : null,doc.protect).outside) {
      throw new Error('图层范围外出现变化，已停止操作。')
    }
  }
  // Keep the unblended foreground and its weights so the layers underneath
  // can still be edited after creating a paint layer or starting a new round.
  function frozenLive(preview=false) {
    if (!doc.patch || !doc.stats.selected) return null
    const {base,edit,protect} = doc
    const part = MoveRaster.cut(base,edit,protect)
    if (!part) return null
    part.mask.fill(0)
    let strength
    const {candidate,image} = blend(base,100,(x,y,t) => {
      const i = (y-part.y)*part.width+x-part.x
      part.mask[i] = 1
      if (t===1) return
      strength ??= new Float64Array(part.mask.length).fill(1)
      strength[i] = t
    })
    const raw = new Uint32Array(base.data.buffer), pixels = new Uint32Array(image.data.buffer)
    const source = new Uint32Array(candidate.data.buffer), dst = new Uint32Array(part.data.buffer)
    for (let y=0,i=0; y<part.height; y++) {
      let p = (part.y+y)*base.width+part.x
      for (let x=0; x<part.width; x++,p++,i++) {
        if (!preview && raw[p]===pixels[p]) part.mask[i]=0
        dst[i]=source[p]
      }
    }
    return {...doc.layers.live,part,strength}
  }
  function remember() {
    const {stats,result,...snapshot} = doc
    return {snapshot,dirty,prompt:$('prompt').value,visible:view.visible}
  }
  function advance(image,parts=[],selected=null) {
    const live = frozenLive()
    const items = live ? [...doc.layers.items,live,...parts] : [...doc.layers.items,...parts]
    const next = create(image,doc.name,doc.round+1)
    next.layers = new LayerStack(doc.layers.original,items)
    next.layers.selected = selected
    next.moveStart = next.layerFocus = !!parts.length
    previous = remember()
    if (parts.length) dirty = true
    activate(next,true)
  }
  function restore(round) {
    dirty = round.dirty
    activate({...round.snapshot,result:round.snapshot.base},true)
    $('prompt').value = round.prompt
    view.showMask(round.visible)
  }
  function canLayerStep(undo) {
    if (undo) return doc.layers.canUndo || !!(doc.moveStart && previous && !doc.patch && !doc.history.canUndo && !doc.board?.hasInk)
    return doc.layers.canRedo || !!redoMove
  }
  function useLayers(undo) {
    if (view.paintLayer || (!undo && redoMove)) return true
    return canLayerStep(undo) && (doc.layerFocus || !(undo ? doc.history.canUndo : doc.history.canRedo))
  }
  function layerHistory(undo) {
    if (!canLayerStep(undo)) return
    if (!undo && redoMove) {
      previous = remember()
      restore(redoMove)
    } else if (doc.layers.step(undo)) layersChanged()
    else if (undo && doc.moveStart && previous) {
      const next = remember(), prior = previous
      previous = null
      restore(prior)
      redoMove = next
      controls()
    }
  }
  function layersChanged(keepBrush=false) {
    const stack = doc.layers
    doc.base = LayerStack.render(stack.original,stack.items)
    doc.patch = stack.live.removed ? null : doc.livePatch
    redoMove = null
    dirty = doc.layerFocus = true
    if (view.paintLayer) {
      const layer = stack.items.find(l => l.id===view.paintLayer.id)
      if (layer?.visible && layer.opacity) {
        view.paintLayer = layer
        if (!keepBrush) {
          view.paintBoard = new SketchBoard(doc,layer)
          view.paintOverlay = frozenLive(true)
        }
      } else tool('edit')
    }
    compose()
    view.showMask(false)
  }
  function drawLayer(layer) {
    view.paintLayer = layer
    view.paintBoard = new SketchBoard(doc,layer)
    view.paintOverlay = frozenLive(true)
    tool('paint')
    controls()
  }
  function newLayer() {
    const layer = doc.layers.newPaint(frozenLive())
    layersChanged()
    drawLayer(layer)
  }
  function painted(layer,part) {
    doc.layers.change(layer,{part,source:part,transform:{dx:0,dy:0,scale:1,angle:0},block:null})
    layersChanged(true)
  }
  function startMove(item=null,adding=false) {
    if (view.moving || view.pointers.size) return
    if (!item && !doc.stats.selected) return notify('先用修改画笔或框选选中要移动的物体')
    try {
      checked()
      document.body.classList.add('moving')
      document.querySelector('header').inert = true
      move.start(doc,item,adding)
    } catch (error) {
      finishMove(false)
      notify(error.message)
    }
  }
  function finishMove(apply) {
    if (view.pointers.size || (apply && move.moveApply.disabled)) return
    if (apply && move.needsRepair) return move.repair(true)
    const {item,adding,object,image} = move
    if (apply) {
      move.inspect()
      if (move.stats.outside) return
    }
    const adjusted = item && !adding && apply ? move.adjustedItems() : null
    const parts = !item && apply ? move.parts() : [object]
    move.close()
    document.body.classList.remove('moving')
    document.querySelector('header').inert = false
    if (!apply) return view.paint()
    if (item && !(adding && doc.patch && doc.stats.selected)) {
      const stack = doc.layers
      stack.snapshot()
      stack.items = adding ? [...stack.items,object] : adjusted
      stack.selected = object.id
      layersChanged()
    } else advance(image,parts,object.id)
  }
  $('continueEdit').onclick = () => {
    if (!idle() || !doc.patch || !doc.stats.changed) return
    try {
      checked()
      advance(doc.result)
    } catch (e) { notify(e.message) }
  }
  $('backRound').onclick = async () => {
    if (!idle() || !previous) return
    if ((doc.history.canUndo || doc.board?.hasInk || doc.patch || doc.layers.canUndo || doc.moveStart) &&
      !await confirmAction('返回上一轮？','本轮的编辑、草稿和选区会被清除。','返回上轮')) return
    const prior = previous
    previous = null
    restore(prior)
  }
  $('save').onclick = () => {
    if (!idle()) return
    busy('正在导出 PNG…',async () => {
      checked()
      const result = await Phone.save(doc.name+'-合成.png',await ImagePng.encode(doc.result))
      if (result.canceled) return
      if (!result.ok) throw new Error(result.error || '保存失败')
      if (previous && !doc.stats.changed && !doc.moveStart && !doc.layers.canUndo) previous.dirty = false
      dirty = false
      notify('已保存 '+result.name)
    })
  }
  async function load(file,asLayer=false) {
    if (!file || (!asLayer && !await canReplace())) return
    await busy('正在读取图片…',async () => {
      // Check camera resolution before allocating all editing layers.
      const bitmap = await createImageBitmap(file,{imageOrientation:'from-image'})
      let base
      try {
        const {width,height} = bitmap
        const scale = Math.min(1,Math.sqrt(6000000/(width*height)),8192/width,8192/height)
        if (scale < 1) {
          const w = Math.max(1,Math.floor(width*scale)), h = Math.max(1,Math.floor(height*scale))
          const ok = await confirmAction('这张图片较大','为减少手机内存占用，编辑和导出尺寸将从 '+width+' × '+height+' 等比缩小至 '+w+' × '+h+'。原文件不变。','缩小并打开')
          if (!ok) return
          const ctx = new OffscreenCanvas(w,h).getContext('2d')
          ctx.imageSmoothingQuality = 'high'
          ctx.drawImage(bitmap,0,0,w,h)
          base = ctx.getImageData(0,0,w,h)
        }
      } finally { bitmap.close() }
      base ??= await Imaging.decode(file)
      if (asLayer) {
        const {width,height,data} = base
        const mask = new Uint8Array(width*height)
        for (let i=0; i<mask.length; i++) if (data[4*i+3]) mask[i]=1
        if (!mask.includes(1)) throw new Error('图片完全透明，请换一张图片。')
        const source = {width,height,data,mask,x:Math.round((view.w-width)/2),y:Math.round((view.h-height)/2)}
        const transform = {dx:0,dy:0,scale:Math.min(1,view.w/width,view.h/height),angle:0}
        return startMove(LayerStack.make('object',file.name.replace(/\.[^.]+$/,''),null,{source,transform}),true)
      }
      const next = create(base,file.name.replace(/\.[^.]+$/,'') || '图片')
      previous = null
      dirty = false
      activate(next)
    })
  }
  $('open').onclick = () => { if (idle()) $('file').click() }
  $('moveTool').onclick = () => { if (idle()) startMove() }
  $('layersToggle').onclick = () => {
    if (!idle()) return
    if (view.tool==='board' || view.tool==='paint') tool('edit')
    panel.open(doc)
  }
  $('file').onchange = $('layerFile').onchange = e => {
    const file = e.target.files[0]
    e.target.value = ''
    load(file,e.target.id==='layerFile')
  }
  $('redraw').onclick = () => {
    if (!idle()) return
    if (!doc.stats.selected) return notify('请先涂抹或框选需要修改的地方')
    repaint.open(doc)
  }
  for (const el of tools) el.onclick = () => tool(el.dataset.tool)
  for (const color of ['#ff644f','#ffcf4a','#40b9ff','#18191c','#ffffff','#8fdf53','#776e67','#d4ab88',
    '#ff983d','#35ccb3','#4fab88','#a684ff','#d75ba9','#a83e3b','#435cea','#245574']) {
    const chip = document.createElement('button')
    chip.dataset.color = color
    chip.setAttribute('aria-label','画笔颜色 '+color.toUpperCase())
    chip.style.setProperty('--ink',color)
    chip.onclick = () => pickInk(color)
    $('boardPalette').append(chip)
  }
  $('boardColor').oninput = () => pickInk($('boardColor').value)
  $('boardPen').onclick = $('inkLabel').onclick = () => { if (idle()) brushes.open() }
  $('boardErase').onclick = () => boardPen(true)
  $('boardSize').oninput = () => setRange('boardSize','inkDiameter')
  $('boardDone').onclick = () => tool('edit')
  pickInk($('boardColor').value)
  for (const id of ['undo','redo','clear']) $(id).onclick = () => command(id)
  $('overlay').onclick = () => { if (idle()) view.showMask(!view.visible) }
  $('fit').onclick = () => { if (idle()) view.fit() }
  $('size').oninput = () => setRange('size','diameter')
  $('compare').onpointerdown = e => {
    if (!idle()) return
    $('compare').setPointerCapture(e.pointerId)
    view.paint(true)
  }
  const release = () => { if (view.peeking) view.paint() }
  $('compare').onpointerup = $('compare').onlostpointercapture = $('compare').onpointercancel = release
  $('compare').oncontextmenu = e => e.preventDefault()
  $('options').onclick = () => { if (idle()) $('adjust').showModal() }
  $('closeAdjust').onclick = $('done').onclick = () => $('adjust').close()
  $('adjust').onclose = () => { if (blendTimer) compose() }
  $('selectAll').onclick = () => { $('adjust').close(); command('all') }
  $('loadDemo').onclick = async () => {
    $('adjust').close()
    if (await canReplace()) demo()
  }
  for (const id of ['feather','opacity']) {
    $(id).oninput = () => {
      setRange(id,id+'Value')
      doc[id] = Number($(id).value)
      if (!doc.patch) return
      redoMove = null
      dirty = true
      clearTimeout(blendTimer)
      blendTimer = setTimeout(compose,100)
    }
  }
  $('busy').oncancel = e => e.preventDefault()
  window.mobileBack = async () => {
    const top = $('confirm').open ? $('confirm') : [...document.querySelectorAll('dialog[open]')].pop()
    if (top) {
      if (top.id === 'generateDialog' && repaint.running) return notify('要停止本次请求，请点「取消生成」')
      if (top.dispatchEvent(new Event('cancel',{cancelable:true}))) top.close()
      return
    }
    view.cancel()
    if (view.moving) return finishMove(false)
    if (view.tool === 'board' || view.tool === 'paint') return tool('edit')
    if (!dirty || await confirmAction('退出叠像？','当前编辑还没有保存，退出会丢失本次修改。','放弃并退出')) Phone.exit()
  }
  $('verified').appendChild(document.createElement('span'))
  if (typeof OffscreenCanvas === 'undefined' || typeof $('busy').showModal !== 'function') {
    $('status').textContent = '请更新 Android 系统 WebView 后重新打开应用。'
  } else demo()
})()
