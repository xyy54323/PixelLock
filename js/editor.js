(() => {
  'use strict'
  const $ = id => document.getElementById(id)
  const all = selector => Array.from(document.querySelectorAll(selector))
  const identity = () => ({ dx:0, dy:0, scale:1, angle:0 })
  const number = n => n.toLocaleString('zh-CN')
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)))
  const view = new Viewport({ changed: masksChanged, inkChanged, painted,
    smartGesture:(points,keys) => smart.gesture(points,keys) })
  const smart = new SmartSelection(view, () => masksChanged(true), () => {
    if (doc?.stats) { grade(doc.stats); updateHistory() }
  })
  const brushes = new BrushPicker(() => boardPen(false))
  const generation = new Generation(installGenerated, notify)
  const panel = new LayerPanel({toggle:toggleLayers,changed:layersChanged,move:startMove,add:addPicture,
    create:newLayer,paint:layerDrawing})
  const move = new ObjectMove(view,generation,{
    finish:finishMove, history:updateHistory, error:text => notify(text,true),
    blend:base => doc.warp ? new ImageData(blend(base).data,base.width,base.height) : base,
    stats:stats => showStats(stats,true)
  })
  const shortcuts = generation.settings.shortcuts
  const ranges = all('input[type=range]:not(#layerOpacity)')
  const buttons = all('[data-view]')
  const transformFields = ['dx','dy','scale','angle']
  let doc, previousRound, redoMove, moveState, timer, paintTimer, dirty = false, busy = false, fileTarget = 'base'
  document.body.classList.toggle('desktop', !!window.desktop)

  function setDirty(value) {
    dirty = value
    $('dirty').hidden = !dirty
    window.desktop?.modified(value)
  }
  function modified(value = true) {
    if (value) redoMove = null
    if (value) doc.layerFocus = panel.open
    doc.touched = value
    setDirty(value)
  }
  function notify(text, error = false, delay = 3200) {
    clearTimeout(timer)
    $('toast').textContent = text
    $('toast').classList.toggle('error', error)
    $('toast').hidden = !text
    if (delay) timer = setTimeout(() => { $('toast').hidden = true }, delay)
  }
  async function run(text, fn) {
    if (busy || view.drag) return
    busy = true
    document.body.classList.add('busy')
    notify(text, false, 0)
    try {
      await nextFrame()
      const message = await fn()
      notify(message || '')
    } catch (error) {
      console.error(error)
      notify(error.message || '操作失败，请重试', true, 5500)
    } finally {
      busy = false
      document.body.classList.remove('busy')
    }
  }
  function canReplace(goingBack = false) {
    // A new round can inherit unsaved pixels before it has any edits of its own.
    if (!dirty || (goingBack && !doc.touched)) return true
    const dialog = $('confirm')
    dialog.querySelector('h2').textContent = goingBack ? '返回上一轮？' : '替换当前图片？'
    dialog.querySelector('p').textContent = goingBack ?
      '本轮还有未导出的修改。返回后会放弃本轮修改并恢复上一轮的选区和候选图。' :
      '还有未导出的修改。继续后无法恢复当前的合成结果。'
    dialog.querySelector('[value=replace]').textContent = goingBack ? '放弃本轮并返回' : '放弃修改并替换'
    dialog.returnValue = 'cancel'
    dialog.showModal()
    return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'replace'), { once:true }))
  }
  function thumbnail(key) {
    const node = $(key), image = doc[key]
    const c = node.querySelector('canvas'), ctx = c.getContext('2d')
    ctx.clearRect(0, 0, c.width, c.height)
    node.classList.toggle('empty', !image)
    if (image) {
      const src = new OffscreenCanvas(image.width, image.height)
      src.getContext('2d').putImageData(image, 0, 0)
      const scale = Math.max(c.width/image.width, c.height/image.height)
      const w = image.width*scale, h = image.height*scale
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(src, (c.width-w)/2, (c.height-h)/2, w, h)
      src.width = 0
    } else {
      ctx.strokeStyle = '#c2f570'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(47,44); ctx.lineTo(77,44); ctx.moveTo(62,29); ctx.lineTo(62,59)
      ctx.stroke()
    }
    node.querySelector('strong').textContent = key === 'base' ?
      (doc.round > 1 ? '原图 · 上轮合成' : '原图') : image ? 'AI 生成图' : '选择 AI 生成图'
    const caption = node.querySelector('small')
    caption.textContent = doc[key + 'Name'] || '点击选择或拖入图片'
    caption.title = caption.textContent
  }
  // After applying a move, the edit tab still belongs to that transaction
  // until the user makes a mask edit. A board has its own stroke history.
  function useLayers(undo) {
    if (panel.open) return true
    if (smart.pending || view.tool==='board') return false
    if (!undo && redoMove) return true
    if (undo && doc.moveStart && !doc.history.canUndo && previousRound) return true
    return doc.layerFocus && (undo ? doc.layers.canUndo : doc.layers.canRedo)
  }
  function updateHistory() {
    const board = view.tool === 'board'
    $('boardClear').disabled = !doc.board?.hasInk
    $('boardTool').classList.toggle('hasInk', !!doc.board?.hasInk)
    $('boardTool').title = shortcuts.title('board',doc.board?.hasInk ? '继续绘制本轮草稿' : '在修改区内画彩色草稿')
    for (const [id,label] of [['undo','撤销'],['redo','重做']]) {
      const undo = id==='undo', layers = useLayers(undo)
      const history = view.moving || (layers ? doc.layers : board ? doc.board : doc.history)
      const round = layers && (undo ? doc.moveStart && previousRound : redoMove)
      $(id).disabled = undo ? !(history.canUndo || (!view.moving && (round || smart.pending))) :
        !(history.canRedo || (!view.moving && round)) || smart.pending
      const text = label + (view.moving || (round && !(undo && history.canUndo)) ? '移动' :
        layers ? '图层操作' : board ? '草稿' : '蒙版')
      $(id).setAttribute('aria-label', text)
      $(id).title = shortcuts.title(id,text)
    }
  }
  function inkChanged() {
    modified()
    updateHistory()
  }
  function boardPen(erase) {
    if (view.drag) return
    view.erasingInk = erase
    view.brushType = brushes.type
    $('brushName').textContent = brushes.name
    $('boardPen').setAttribute('aria-pressed', !erase)
    $('boardErase').setAttribute('aria-pressed', erase)
    $('boardSizeLabel').textContent = erase ? '橡皮大小' : '画笔大小'
    view.refreshCursor()
  }
  function pickColor(color) {
    $('boardColor').value = color
    $('boardHex').textContent = color.toUpperCase()
    view.cursor.style.setProperty('--pen-color', color)
    const rgb = parseInt(color.slice(1), 16)
    view.penPreview = new Uint32Array(Uint8Array.of(rgb >> 16, rgb >> 8, rgb, 180).buffer)[0]
    for (const chip of $('boardPalette').children) chip.setAttribute('aria-pressed', chip.dataset.color === color)
    boardPen(false)
  }
  function setTool(tool, show = true) {
    if (view.drag || view.moving) return
    if (tool === 'move') return startMove()
    if (panel.open) toggleLayers(false)
    const leavingBoard = view.tool === 'board' && tool !== 'board'
    if (tool === 'board') {
      if (show && smart.pending) return notify('正在识别物体，请稍候')
      if (show && !doc.stats.selected) return notify('请先选出要画的区域')
      doc.board ??= new SketchBoard(doc)
      boardPen(false)
    }
    view.tool = tool
    $('selectionModes').hidden = tool !== 'rect'
    $('brushSize').hidden = tool === 'rect'
    $('smartOptions').hidden = view.selection === 'rect'
    for (const b of all('[data-selection]')) b.setAttribute('aria-pressed',b.dataset.selection === view.selection)
    if (tool === 'rect' && !smart.pending) smart.update('idle')
    document.body.classList.toggle('drawingBoard', tool === 'board')
    all('button[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === tool))
    updateHistory()
    if (show && (tool !== 'hand' || leavingBoard)) {
      view.overlay = true
      setMode('result')
    } else view.refreshCursor()
  }
  function selectShape(shape) {
    if (view.drag) return
    view.selection = shape
    setTool('rect')
  }
  function refreshView() {
    syncPaint()
    buttons.forEach(b => {
      b.disabled = !available(b.dataset.view)
      b.setAttribute('aria-pressed', b.dataset.view === view.mode)
    })
    const hint = $('hint')
    hint.textContent = panel.open || view.tool === 'board' || view.tool === 'rect' ? '' :
      $('ghost').checked ? '半透明对位预览 · 仅用于微调' :
      view.mode === 'diff' ? '亮绿色为合成图中发生变化的像素' :
      doc.round > 1 && !doc.candidate && !doc.stats.selected ? '已保留上轮效果，涂抹或框选下一处' :
      !doc.candidate && !doc.stats.selected ? '先涂抹或框选要修改的区域，也可导入已有 AI 图' :
      !doc.candidate ? (doc.board?.hasInk ? '画板已保留草稿，点「AI 生成」预览发送内容' : '可切换到「画板」画草稿，或直接点「AI 生成」') :
      view.mode === 'result' && !doc.stats.selected ? '用画笔涂抹或框选允许修改的区域' : ''
    hint.hidden = !hint.textContent
    view.paint()
  }
  function available(mode) {
    return ['base','result'].includes(mode) || !!doc.candidate || (panel.open && mode!=='candidate' && !!doc.layers.items.length)
  }
  function setMode(mode) {
    if (view.drag || view.moving || !available(mode)) return
    if (view.tool === 'board' && mode !== 'result') setTool('edit', false)
    view.mode = mode
    $('ghost').checked = false
    refreshView()
  }
  function slide(node) {
    const value = +node.value
    node.style.setProperty('--pct', (value - node.min) / (node.max - node.min) * 100 + '%')
    node.previousElementSibling.value = value + (node.id === 'opacity' ? '%' : ' px')
  }
  function presets() {
    $('opacity').value = 100
    $('feather').value = Math.min(8, Math.round(Math.min(doc.base.width, doc.base.height) / 80))
    ranges.forEach(slide)
  }
  function canContinue(stats) {
    return !!doc.candidate && !doc.layers.live.removed && !!stats.selected && !stats.outside
  }
  function canExport(stats) {
    return canContinue(stats) || ((doc.round > 1 || doc.layers.items.length) && !stats.outside)
  }
  function showStats(stats,combined) {
    const { changed, outside, selected } = stats
    $('verifyScope').textContent = view.moving ? '移动范围外变化' : combined ? '图层范围外变化' : '选区外及保护区变化'
    $('outside').textContent = number(outside) + ' 像素'
    $('changed').textContent = number(changed) + ' 像素'
    $('verifyStatus').textContent = outside ? '异常' : combined ? '通过' : !doc.candidate ? '待生成' : selected ? '通过' : '待选择'
    document.querySelector('.verify').classList.toggle('failed', !!outside)
  }
  function stackStats() {
    return LayerStack.inspect(doc.layers.original,doc.result,doc.layers.items,
      doc.candidate && doc.layers.live.visible ? doc.edit : null,doc.protect)
  }
  function grade(stats) {
    const {outside,selected} = stats
    const combined = panel.open && !!doc.layers.items.length
    const report = combined ? stackStats() : stats
    showStats(report,combined)
    $('moveTool').disabled = $('layersToggle').disabled = smart.pending
    $('export').disabled = smart.pending || !!report.outside || !canExport(stats)
    $('continueEdit').disabled = smart.pending || !!report.outside || !canContinue(stats)
    $('continueEdit').title = canContinue(stats) ? shortcuts.title('continueEdit','用合成图开始下一轮，清空选区和保护区') :
      outside ? '选区外出现变化，无法继续' : '请先选择修改区并生成或导入 AI 图'
    $('codex').disabled = smart.pending || !selected || !window.desktop
    $('boardGenerate').disabled = $('codex').disabled
    $('clear').disabled = !smart.pending && !selected && !doc.protected
    $('codex').title = smart.pending ? '正在识别物体，请稍候' : !selected ? '先画出修改区，再用 AI 生成' :
      window.desktop ? shortcuts.title('codex','用 Codex 或 API 局部重绘') : '请在叠像桌面版中使用 AI 生成'
    $('boardGenerate').title = $('codex').title
  }
  function blend(base,amount=doc.layers.live.visible ? doc.layers.live.opacity : 0,capture) {
    return ImageComposite.compose(base,doc.warp.image,doc.edit,doc.protect,{
      feather:+$('feather').value,opacity:+$('opacity').value/100,layerOpacity:amount/100,capture,
      coverage:doc.warp.coverage,changeWeights:doc.weights
    })
  }
  function compose() {
    clearTimeout(paintTimer)
    paintTimer = null
    const { base, warp, edit, protect } = doc
    $('toneControl').hidden = !doc.generated
    if (doc.generated && $('preserveTone').checked) {
      doc.weights ??= EditPatch.changeWeights(base,warp.image,doc.generated.box)
    } else doc.weights = null
    const stats = warp ? blend(base) : ImageComposite.inspect(base, base, edit, protect)
    doc.result = warp ? new ImageData(stats.data, base.width, base.height) : base
    doc.stats = stats
    panel.render(doc)
    grade(stats)
    updateHistory()
    const percentage = n => n > 0 && n < edit.length * .0005 ? '<0.1%' : +(n / edit.length * 100).toFixed(1) + '%'
    $('area').textContent = percentage(stats.selected)
    $('protected').textContent = percentage(doc.protected)
    refreshView()
  }
  function masksChanged(keepView = false) {
    modified()
    let count = 0
    for (const value of doc.protect) if (value) count++
    doc.protected = count
    if (!keepView) {
      view.overlay = true
      $('ghost').checked = false
      view.mode = 'result'
    }
    compose()
  }
  function command(name) {
    if (busy || view.drag) return
    const historyAction = name==='undo' || name==='redo'
    if (view.moving) {
      if (historyAction) move.step(name==='undo')
      return
    }
    if (historyAction && useLayers(name==='undo')) return layerHistory(name==='undo')
    if (panel.open) {
      toggleLayers(false)
    }
    if (view.tool === 'board') {
      if (name !== 'all' && doc.board[name]()) {
        inkChanged()
        view.tint()
      }
      return
    }
    const history = doc.history
    if (smart.pending && name === 'undo') return smart.cancelLast()
    if (smart.pending && name === 'redo') return
    if (name === 'undo' || name === 'redo') {
      if (history[name]()) {
        if (history.selection) {
          $('smartExpand').value = history.selection.radius
          slide($('smartExpand'))
        }
        smart.reset()
        masksChanged()
      }
    } else {
      smart.reset()
      history.begin()
      if (name === 'all') history.fill()
      else history.clear('all')
      if (history.commit()) masksChanged()
    }
  }
  function setTransform(transform, label, warning = '') {
    doc.alignment = transform
    doc.weights = null
    let colorMatched = false
    if (doc.generated) {
      const { patch,box,source,region } = doc.generated
      const { image,coverage } = Imaging.transform(patch,transform)
      const corrected = EditPatch.matchColor(source,image,region,coverage)
      colorMatched = corrected !== image
      const full = corrected === patch ? doc.candidate : EditPatch.place(doc.base,corrected,box,coverage)
      doc.warp = {image:full,coverage:null}
    } else doc.warp = doc.candidate ? Imaging.transform(doc.candidate, transform) : null
    if (doc.generated?.reframed && !warning) warning = '生成图比例有变化，已居中裁剪，请检查对齐。'
    doc.alignmentLabel = label
    doc.warning = warning
    for (const key of transformFields) {
      const field = $(key)
      const value = key === 'scale' ? transform.scale * 100 : transform[key]
      field.value = +value.toFixed(4)
    }
    const { dx, dy, angle, scale } = transform
    const status = $('alignInfo')
    status.className = warning ? 'warn' : label ? 'ok' : ''
    const summary = label + (colorMatched ? ' · 已校色' : '')
    status.textContent = warning || (label ? summary + '  ·  X ' + +dx.toFixed(1) + ' px  /  Y ' + +dy.toFixed(1) + ' px' : '支持 PNG、JPEG 和 WebP')
    status.title = '缩放 ' + +(scale*100).toFixed(3) + '% · 旋转 ' + angle + '°'
    compose()
  }
  function adjust(open) {
    $('manual').hidden = !open
    $('adjust').setAttribute('aria-expanded', open)
    if (!open) $('ghost').checked = false
  }
  async function autoAlign(importing = false) {
    $('alignInfo').textContent = '正在匹配选区外的特征…'
    let t
    try {
      if (doc.generated) {
        const {source,patch,box} = doc.generated
        t = await Imaging.estimate(source,patch,EditPatch.selection(doc.edit,doc.protect,doc.base.width,box))
        t = EditPatch.registration(t,box)
      } else t = await Imaging.estimate(doc.base, doc.candidate, doc.edit)
    } catch (error) {
      console.error(error)
      t = { ok:false, reason:'无法自动对齐，请手动微调' }
    }
    if (!importing && t.ok) modified()
    setTransform(t.ok ? t : doc.alignment, '已对齐', t.ok ? '' : t.reason)
    if (!t.ok) adjust(true)
    return t.ok ? '已完成自动对齐' : t.reason
  }
  function snapshot() {
    const {candidate,candidateName,generated,alignment,alignmentLabel,warning} = doc
    return {candidate,candidateName,generated,alignment,alignmentLabel,warning,overlay:view.overlay,
      live:doc.layers.live,preserveTone:$('preserveTone').checked}
  }
  function candidateControls() {
    $('previousCandidate').hidden = !doc.previous
    $('previousCandidate').textContent = doc.previous?.candidate ? '切换到上一版' : '恢复到生成前'
    $('align').disabled = $('adjust').disabled = !doc.candidate
    thumbnail('candidate')
  }
  function switchCandidate(next) {
    if (paintTimer) compose()
    if (view.tool === 'board') setTool('edit', false)
    const previous = snapshot()
    archiveLive(next.live)
    const {live,...candidate} = next
    doc.layers.live = live || LayerStack.make('ai','局部重绘 '+((doc.generationCount || 0)+1),null)
    doc.layers.selected = doc.layers.live.id
    Object.assign(doc,candidate)
    doc.previous = previous
    candidateControls()
    view.mode = 'result'
    view.overlay = next.overlay
    $('preserveTone').checked = next.preserveTone
    adjust(false)
    setTransform(next.alignment,next.alignmentLabel,next.warning)
    modified()
  }
  function installGenerated(generated, t) {
    t = EditPatch.registration(t,generated.box)
    const candidate = EditPatch.place(doc.base, generated.patch, generated.box)
    const count = (doc.generationCount || 0) + 1
    switchCandidate({
      candidate, generated, candidateName:generated.provider + ' · 第 ' + count + ' 版.png',
      preserveTone: false,
      alignment:t?.ok ? t : identity(), alignmentLabel:'局部已对齐',
      warning:t?.ok ? '' : '已按原坐标贴回，匹配不足，可手动微调。', overlay:false
    })
    doc.generationCount = count
    notify('已合成。点「继续编辑」可保留效果，再改下一处')
  }
  function makeDocument({ base, candidate = null, baseName, candidateName = '', sample = false, round = 1,
    edit = new Uint8Array(base.width*base.height), protect = new Uint8Array(edit.length), alignment = identity(),
    layers = new LayerStack(base,[],sample ? '灯塔改色' : '局部重绘') }) {
    const { width, height } = base
    return { base, candidate, edit, protect, baseName, candidateName, sample, round, protected:0, alignment,layers,
      alignmentLabel:sample ? '已对齐' : '', touched:false,
      history: new MaskHistory(width, height, edit, protect) }
  }
  function roundBadge() {
    $('sample').hidden = !doc.sample && doc.round === 1
    $('sample').textContent = doc.round > 1 ? '第 ' + doc.round + ' 轮' : '示例'
    $('backRound').hidden = !previousRound
  }
  function activate(next, restore = null) {
    panel.show(false)
    view.layersOpen = false
    redoMove = null
    smart.reset()
    doc = next
    const { width, height } = doc.base
    const keepPosition = !!restore || doc.round > 1
    view.load(doc, keepPosition)
    $('prompt').value = restore?.prompt ?? ''
    $('preserveTone').checked = restore?.preserveTone ?? false
    roundBadge()
    $('name').textContent = doc.baseName.replace(/\.[^.]+$/, '')
    $('dimensions').textContent = width + ' × ' + height + ' px'
    if (!keepPosition) {
      $('size').value = Math.max(1, Math.min(500, Math.round(Math.min(width,height)/10)))
      $('boardSize').value = Math.max(1, Math.min(48, Math.round(Math.min(width,height)/100)))
    }
    $('dx').min = -width; $('dx').max = width
    $('dy').min = -height; $('dy').max = height
    if (restore) {
      Object.assign(view, restore.viewport)
      view.fitting ? view.fit() : view.layout()
      for (const field of ranges) {
        field.value = restore.sliders[field.id]
        slide(field)
      }
    } else presets()
    adjust(!!restore?.manual)
    $('ghost').checked = !!restore?.ghost
    thumbnail('base')
    candidateControls()
    setTool(restore?.tool ?? 'edit', false)
    setTransform(doc.alignment, doc.alignmentLabel, doc.warning)
    setDirty(restore?.dirty ?? previousRound?.dirty ?? false)
  }
  function project(input) {
    const next = makeDocument(input)
    previousRound = null
    activate(next)
  }
  function rememberRound() {
    // Never retain a chain of full-resolution documents or recomputable rasters.
    const { warp, weights, result, stats, ...data } = doc
    const { x, y, z, fitting, mode, overlay, division } = view
    return {
      data, dirty, tool:view.tool, viewport:{ x, y, z, fitting, mode, overlay, division },
      sliders:Object.fromEntries(ranges.map(field => [field.id, field.value])),
      prompt:$('prompt').value, preserveTone:$('preserveTone').checked,
      manual:!$('manual').hidden, ghost:$('ghost').checked
    }
  }
  function checkedResult() {
    if (paintTimer) compose()
    const { base, result, edit, protect } = doc
    const check = ImageComposite.inspect(base, result, edit, protect)
    if (doc.layers.items.length && stackStats().outside) throw new Error('图层范围外出现变化，已阻止使用此结果')
    grade(check)
    if (check.outside) throw new Error('选区外或保护区出现变化，已阻止使用此结果')
    return check
  }
  function continueEdit() {
    if (!canContinue(checkedResult())) throw new Error('请先选择修改区并生成或导入 AI 图')
    // Compositing allocates new RGBA bytes. Keep them directly, including
    // transparent colors that a canvas readback would lose.
    const next = makeDocument({base:doc.result, baseName:doc.baseName, round:doc.round + 1,
      layers:new LayerStack(doc.layers.original,commitLayers())})
    previousRound = rememberRound()
    activate(next)
    return '第 ' + doc.round + ' 轮 · 已用合成图作为原图，请重新选区'
  }
  function backRound() {
    const restore = previousRound
    previousRound = null
    activate(restore.data, restore)
    return '已返回第 ' + doc.round + ' 轮'
  }
  // Freeze only the affected pixels. Future rounds can still change the
  // position, visibility and opacity of every earlier layer independently.
  function frozenLive() {
    const {base,layers,warp,stats,edit,protect} = doc
    if (!warp || !stats.selected || layers.live.removed) return null
    const live = layers.live
    const part = MoveRaster.cut(warp.image,edit,protect)
    if (!part) return null
    // Preserve the actual foreground and feather weights rather than baking
    // the layers underneath it into translucent pixels.
    part.mask.fill(0)
    let strength
    const composed = blend(base,100,(x,y,t) => {
      const i = (y-part.y)*part.width+x-part.x
      part.mask[i] = 1
      if (t===1) return
      strength ??= new Float64Array(part.mask.length).fill(1)
      strength[i] = t
    })
    const raw = new Uint32Array(base.data.buffer), pixels = new Uint32Array(composed.data.buffer)
    for (let y=0,i=0; y<part.height; y++) {
      let p = (y+part.y)*base.width+part.x
      for (let x=0; x<part.width; x++,p++,i++) if (raw[p]===pixels[p]) part.mask[i]=0
    }
    return composed.changed ? {...live,part,strength} : null
  }
  function commitLayers() {
    const layer = frozenLive()
    return layer ? [...doc.layers.items,layer] : doc.layers.items
  }
  function archiveLive(next) {
    const stack = doc.layers
    doc.moveStart = false
    doc.removedCandidate = null
    const old = doc.generated && frozenLive()
    if (old) stack.items = [...stack.items,{...old,visible:false}]
    if (next && stack.items.some(l => l.id===next.id)) {
      stack.items = stack.items.filter(l => l.id!==next.id)
      doc.base = LayerStack.render(stack.original,stack.items)
      thumbnail('base')
    }
    stack.resetHistory()
  }
  function toggleLayers(open) {
    if (view.moving || view.drag || smart.pending || open===panel.open) return
    if (paintTimer) compose()
    if (view.tool==='board') setTool('edit',false)
    panel.show(open)
    panel.paused = false
    view.layersOpen = open
    view.overlay = !open && !!(doc.stats.selected || doc.protected)
    $('ghost').checked = false
    view.mode = 'result'
    panel.render(doc)
    grade(doc.stats)
    updateHistory()
    refreshView()
  }
  function newLayer() {
    if (busy || view.drag || view.moving || smart.pending) return
    if (!panel.open) toggleLayers(true)
    if (!panel.open) return
    doc.layers.newPaint(frozenLive())
    panel.paused = false
    boardPen(false)
    layersChanged()
  }
  function layerDrawing(draw) {
    if (view.drag || view.moving) return
    panel.paused = !draw
    if (draw) boardPen(false)
    view.overlay = false
    setMode('result')
  }
  function syncPaint() {
    const item = panel.open && panel.current?.kind==='paint' ? panel.current : null
    const paint = item?.visible && item.opacity && !panel.paused && view.mode==='result' ? item : null
    $('layerDraw').hidden = !item || !!paint
    $('layerDraw').disabled = !item?.visible || !item.opacity
    if (paint===view.paintLayer) return
    document.body.classList.toggle('paintingLayer',!!paint)
    $('boardDone').title = paint ? '收起图层画笔 (Esc)' : '保留草稿并返回编辑区 (Esc)'
    $('boardErase').title = shortcuts.title('erase',paint ? '擦除当前图层笔迹' : '擦除草稿')
    if (!paint) view.paintBoard = null
    else if (!view.paintBoard || view.paintLayer?.part!==paint.part) view.paintBoard = new SketchBoard(doc,paint)
    view.paintLayer = paint
  }
  function painted(layer,part) {
    // A new stroke starts from the current on-canvas appearance, even after
    // a transform. Undo still owns the previous full-resolution source.
    doc.layers.change(layer,{part,source:part,transform:identity(),block:null})
    view.paintLayer = doc.layers.items.find(item => item.id===layer.id)
    layersChanged()
  }
  function layersChanged() {
    const stack = doc.layers
    doc.base = LayerStack.render(stack.original,stack.items)
    // Detach a deleted live candidate from alignment, thumbnails and the
    // generation dialog too. Restore it if this deletion is undone.
    if (stack.live.removed && doc.candidate) {
      doc.removedCandidate = {...snapshot(),warp:doc.warp,previous:doc.previous}
      Object.assign(doc,{candidate:null,candidateName:'',warp:null,generated:null,previous:null})
      candidateControls()
      adjust(false)
      $('alignInfo').textContent = '支持 PNG、JPEG 和 WebP'
    } else if (!stack.live.removed && doc.removedCandidate) {
      const {candidate,candidateName,warp,generated,previous} = doc.removedCandidate
      Object.assign(doc,{candidate,candidateName,warp,generated,previous,removedCandidate:null})
      candidateControls()
      $('alignInfo').textContent = doc.warning || doc.alignmentLabel || '已恢复重绘图层'
    }
    view.mode = 'result'
    view.overlay = false
    doc.weights = null
    thumbnail('base')
    modified()
    doc.layerFocus = true
    compose()
  }
  function layerHistory(undo) {
    const open = panel.open
    if (!undo && redoMove) {
      const next = redoMove
      previousRound = rememberRound()
      activate(next.data,next)
      if (open) toggleLayers(true)
    } else if (doc.layers.step(undo)) layersChanged()
    else if (undo && doc.moveStart && previousRound) {
      const next = rememberRound()
      backRound()
      redoMove = next
      if (open) toggleLayers(true)
      else updateHistory()
    }
  }
  function addPicture(file) {
    run('正在读取图层…',async () => {
      const picture = await Imaging.decode(file)
      if (!picture) return
      const {width,height,data} = picture
      const mask = new Uint8Array(width*height)
      for (let i=0; i<mask.length; i++) mask[i] = data[i*4+3] ? 1 : 0
      if (!mask.includes(1)) throw new Error('图片完全透明，请换一张图片。')
      const source = {width,height,data,mask,x:Math.round((view.w-width)/2),y:Math.round((view.h-height)/2)}
      const transform = {...identity(),scale:Math.min(1,view.w/width,view.h/height)}
      startMove(LayerStack.make('object',file.name.replace(/\.[^.]+$/,''),null,{source,transform}),true)
    })
  }
  function moveMode(on) {
    document.body.classList.toggle('moving',on)
    for (const node of all('header button,nav button')) node.inert = on
    for (const button of all('[data-tool]')) button.setAttribute('aria-pressed',button.dataset.tool===(on?'move':view.tool))
    document.querySelector('aside').scrollTop = 0
  }
  function startMove(item=null,adding=false) {
    if (smart.pending || view.drag || view.moving) return
    if (paintTimer) compose()
    if (!item && panel.open && panel.current?.kind==='paint') {
      if (!panel.current.part) return notify('先在透明图层上画一笔，再移动笔迹')
      if ($('layerMove').disabled) return notify('请先显示要移动的图层')
      item = panel.current
    }
    if (!item && !doc.stats.selected) {
      if (panel.open && panel.current?.kind==='object' && !$('layerMove').disabled) return startMove(panel.current)
      return notify('请先用框选或修改画笔选中要移动的物体')
    }
    try {
      checkedResult()
      moveState = {panel:panel.open,dirty}
      panel.show(false)
      syncPaint()
      moveMode(true)
      move.start(doc,item,adding)
      setDirty(true)
    } catch (err) {
      if (moveState) finishMove(false)
      notify(err.message,true)
    }
  }
  function finishMove(apply) {
    if (!moveState || view.drag || (apply && move.moveApply.disabled)) return
    // Both the toolbar and Enter must pass this gate. A drag only shows
    // a transparent placeholder, never a final background.
    if (apply && move.needsRepair) return move.repair(true)
    const {item,adding,object,image} = move
    const state = moveState
    if (apply) {
      move.inspect()
      if (move.stats.outside) return notify('移动范围外出现变化，已阻止应用。',true)
    }
    const adjusted = item && !adding && apply ? move.adjustedItems() : null
    const parts = !item && apply ? move.parts() : [object]
    moveState = null
    move.close()
    moveMode(false)
    panel.show(state.panel)
    if (!apply) {
      setDirty(state.dirty)
      grade(doc.stats)
      updateHistory()
      refreshView()
      return
    }
    if (item && !(adding && doc.candidate && doc.stats.selected)) {
      const stack = doc.layers
      stack.snapshot()
      stack.items = adding ? [...stack.items,object] : adjusted
      stack.selected = object.id
      layersChanged()
      return
    }
    const stack = new LayerStack(doc.layers.original,[...commitLayers(),...parts])
    stack.selected = object.id
    const next = makeDocument({base:image,baseName:doc.baseName,round:doc.round+1,layers:stack})
    previousRound = rememberRound()
    previousRound.dirty = state.dirty
    activate(next)
    modified()
    next.moveStart = next.layerFocus = true
    toggleLayers(true)
  }

  function example() {
    project({ ...ImageDemo.create(), baseName:'海岸灯塔.png', candidateName:'红色灯塔.png', sample:true })
  }
  function choose(target) {
    fileTarget = target
    $('files').value = ''
    $('files').click()
  }
  async function importFiles(files, target) {
    if (!files.length || busy || view.drag || view.moving || document.querySelector('dialog[open]')) return
    if (files.length > 2) return notify('一次最多导入两张图片', true)
    if (files.length === 2) target = 'base'
    if ((target === 'base' || doc.candidate) && !await canReplace()) return
    run('正在加载图片…', async () => {
      const original = target === 'base' ? await Imaging.decode(files[0]) : doc.base
      const extra = files[target === 'base' ? 1 : 0]
      const candidate = extra ? Imaging.normalize(await Imaging.decode(extra), original.width, original.height) : null
      if (target === 'base') {
        project({ base:original, candidate, baseName:files[0].name, candidateName:extra?.name })
      } else {
        if (view.tool === 'board') setTool('edit', false)
        if (paintTimer) compose()
        archiveLive()
        doc.layers.live = LayerStack.make('ai','导入重绘',null)
        doc.layers.selected = doc.layers.live.id
        doc.candidate = candidate
        doc.candidateName = extra.name
        doc.generated = doc.previous = null
        doc.alignment = identity()
        doc.sample = false
        if (doc.round > 1) modified()
        roundBadge()
        candidateControls()
        adjust(false)
        view.mode = 'result'
        view.overlay = false
        setTransform(doc.alignment, '')
      }
      if (candidate) {
        notify('正在自动对齐…', false, 0)
        return autoAlign(true)
      }
    })
  }
  async function save() {
    const check = checkedResult()
    if (!canExport(check)) throw new Error('请先导入 AI 图并画出修改区')
    const png = await ImagePng.encode(doc.result)
    const name = ($('name').textContent || '图片') + (doc.round > 1 ? '-第' + doc.round + '轮' : '')
    let saved
    if (window.desktop) {
      saved = await window.desktop.save(name, new Uint8Array(await png.arrayBuffer()))
      if (!saved) return
    } else {
      const a = document.createElement('a')
      a.download = saved = name + '-合成.png'
      a.href = URL.createObjectURL(png)
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    }
    if (previousRound && !check.changed && !doc.layers.canUndo && !doc.moveStart) previousRound.dirty = false
    modified(false)
    return '已导出 ' + saved
  }

  $('open').onclick = $('base').onclick = () => choose('base')
  $('codex').onclick = () => {
    if (busy || view.drag || !doc.stats.selected) return
    try { generation.open(doc) } catch (err) { notify(err.message,true) }
  }
  $('previousCandidate').onclick = () => { if (doc.previous) switchCandidate(doc.previous) }
  $('continueEdit').onclick = () => run('正在校验合成图…', continueEdit)
  $('backRound').onclick = async () => {
    if (!previousRound || busy || view.drag || !await canReplace(true)) return
    run('正在恢复上一轮…', backRound)
  }
  $('candidate').onclick = () => choose('candidate')
  $('files').onchange = e => importFiles([...e.target.files], fileTarget)
  $('example').onclick = async () => { if (await canReplace()) run('正在载入示例…', example) }
  $('export').onclick = () => run('正在校验与导出…', save)
  $('align').onclick = () => run('正在自动对齐…', () => autoAlign())
  $('adjust').onclick = () => { adjust($('manual').hidden); refreshView() }
  $('ghost').onchange = refreshView
  $('reset').onclick = () => { modified(); setTransform(identity(), '原始位置') }
  transformFields.forEach(key => {
    const field = $(key)
    field.onchange = () => {
      const value = Math.max(+field.min, Math.min(+field.max, field.valueAsNumber))
      if (!Number.isFinite(value)) {
        field.value = doc.alignment[key] * (key === 'scale' ? 100 : 1)
        return
      }
      modified()
      setTransform({ ...doc.alignment, [key]: key === 'scale' ? value / 100 : value }, '手动对齐')
    }
  })
  ranges.forEach(input => {
    input.oninput = () => {
      slide(input)
      if (input.id === 'smartExpand') return smart.adjust()
      if (input.id === 'size' || input.id === 'boardSize') return view.refreshCursor()
      modified()
      clearTimeout(paintTimer)
      paintTimer = setTimeout(compose, doc.edit.length > 4000000 ? 110 : 35)
    }
  })
  $('blendReset').onclick = () => { presets(); $('preserveTone').checked = false; modified(); compose() }
  $('preserveTone').onchange = () => { modified(); compose() }
  $('guide').onclick = $('help').onclick = () => $('keys').showModal()
  document.querySelector('[data-close]').onclick = () => $('keys').close()
  all('[data-tool],[data-action]').forEach(b => b.onclick = () => setTool(b.dataset.tool || b.dataset.action))
  all('[data-selection]').forEach(b => b.onclick = () => selectShape(b.dataset.selection))
  for (const color of ['#18191c','#ffffff','#ff644f','#ff983d','#ffcf4a','#8fdf53','#35ccb3','#40b9ff',
    '#776e67','#d4ab88','#af4434','#d75ba9','#a684ff','#435cea','#317c62','#245574']) {
    const chip = document.createElement('button')
    chip.dataset.color = color
    chip.title = color.toUpperCase()
    chip.setAttribute('aria-label', '画笔颜色 ' + chip.title)
    chip.style.setProperty('--chip', color)
    chip.onclick = () => pickColor(color)
    $('boardPalette').append(chip)
  }
  $('boardColor').oninput = () => pickColor($('boardColor').value)
  pickColor($('boardColor').value)
  $('boardPen').onclick = () => { if (!view.drag) brushes.open() }
  $('boardErase').onclick = () => boardPen(true)
  $('boardClear').onclick = () => command('clear')
  $('boardDone').onclick = () => view.paintLayer ? layerDrawing(false) : setTool('edit')
  $('boardGenerate').onclick = () => $('codex').click()
  buttons.forEach(b => b.onclick = () => setMode(b.dataset.view))
  $('overlay').onclick = () => {
    view.overlay = $('overlay').getAttribute('aria-pressed') !== 'true'
    setMode('result')
  }
  $('undo').onclick = () => command('undo')
  $('redo').onclick = () => command('redo')
  $('clear').onclick = () => command('clear')
  $('selectAll').onclick = () => command('all')
  $('plus').onclick = () => view.zoom(view.z * 1.25)
  $('minus').onclick = () => view.zoom(view.z / 1.25)
  $('fit').onclick = () => view.fit()
  $('percent').onclick = () => view.zoom(1)

  function dropTarget(event) {
    const slot = event.target.closest('.file')
    if (slot) return slot.id
    return doc.sample || doc.candidate ? 'base' : 'candidate'
  }
  function stopDrop() {
    $('drop').hidden = true
    all('.drop-target').forEach(b => b.classList.remove('drop-target'))
  }
  document.ondragover = event => {
    event.preventDefault()
    if (busy || view.moving || document.querySelector('dialog[open]') || !event.dataTransfer.types.includes('Files')) return
    const multiple = event.dataTransfer.items.length > 1
    const target = dropTarget(event)
    stopDrop()
    if (!multiple) $(target).classList.add('drop-target')
    $('drop').textContent = multiple ? '第一张作为原图，第二张作为 AI 生成图' :
      target === 'base' ? '松开以打开原图' : '松开以导入 AI 生成图'
    $('drop').hidden = false
  }
  document.ondragleave = event => { if (!event.relatedTarget) stopDrop() }
  document.ondrop = event => {
    event.preventDefault()
    stopDrop()
    importFiles([...event.dataTransfer.files], dropTarget(event))
  }

  const buttonAliases = {guide:'help', base:'open', boardPen:'edit', boardErase:'erase', rectSelect:'rect', lassoSelect:'smart'}
  const shortcutHints = all('button').map(button => {
    const {tool,view,action} = button.dataset
    const id = view ? 'view-' + view : tool || action || buttonAliases[button.id] || button.id
    return {button,id,label:button.title || Shortcuts.labels.get(id)}
  }).filter(({id}) => Shortcuts.defaults.has(id))

  function refreshShortcuts() {
    const pan = shortcuts.display('pan')
    for (const {button,id,label} of shortcutHints) {
      button.title = shortcuts.title(id,label)
      if (id === 'hand' && pan) button.title += '，或按住' + pan + '拖动'
    }
    $('panTip').textContent = pan ? '按住' + pan + '可拖动画布。' : ''
    const badge = $('overlay').querySelector('kbd')
    badge.textContent = shortcuts.display('overlay')
    badge.hidden = !badge.textContent || badge.textContent.length > 6
    const list = document.querySelector('#keys .keylist')
    list.replaceChildren()
    for (const [id,label] of Shortcuts.items) {
      const row = document.createElement('div')
      const key = document.createElement('kbd')
      row.textContent = label
      key.textContent = shortcuts.display(id) || '未绑定'
      row.append(key)
      list.append(row)
    }
    if (doc?.stats) {
      updateHistory()
      grade(doc.stats)
    }
  }
  shortcuts.onChange = refreshShortcuts
  refreshShortcuts()

  const tools = new Set(all('[data-tool]').map(b => b.dataset.tool))
  const held = new Map()
  window.addEventListener('keydown', e => {
    if (busy || document.querySelector('dialog[open]') || e.isComposing || e.defaultPrevented) return
    if (e.key === 'Escape') {
      if (view.drag) view.cancel()
      else if (view.moving) finishMove(false)
      else if (smart.pending) smart.reset()
      else if (view.paintLayer) layerDrawing(false)
      else if (view.tool === 'board') setTool('edit')
      else if (panel.open) toggleLayers(false)
      return
    }
    if (view.moving && !view.drag && e.key==='Enter' && !e.target.closest('button')) {
      e.preventDefault()
      e.target.blur?.()
      return finishMove(true)
    }
    if (view.drag || e.target.isContentEditable) return
    const id = shortcuts.action(e)
    if (e.target.matches?.('input:not([type=range],[type=checkbox],[type=color]),textarea,select')) {
      if (!view.moving || !['undo','redo'].includes(id) || !e.target.closest('#movePanel')) return
      e.preventDefault()
      e.target.blur()
      return command(id)
    }
    if (view.moving) {
      const arrow = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key]
      if (arrow) {
        e.preventDefault()
        const step = e.shiftKey ? 10 : 1
        return move.set({...move.t,dx:move.t.dx+step*arrow[0],dy:move.t.dy+step*arrow[1]})
      }
      if (!['plus','minus','pan','fit','percent','peek','undo','redo'].includes(id)) {
        if (id) e.preventDefault()
        return
      }
    }
    if (!id) return
    e.preventDefault()
    if (e.repeat && !['smaller','larger','plus','minus','undo','redo'].includes(id)) return
    if (view.tool === 'board' || view.paintLayer) {
      if (id === 'edit' || id === 'erase') return boardPen(id === 'erase')
      if (id === 'overlay') return
    }
    if (id === 'rect' || id === 'smart') selectShape(id === 'rect' ? 'rect' : 'lasso')
    else if (tools.has(id)) setTool(id)
    else if (id.startsWith('view-')) buttons.find(b => b.dataset.view === id.slice(5)).click()
    else if (id === 'pan' || id === 'peek') {
      held.set(e.code || e.key,id)
      if (id === 'pan') { view.space = true; view.refreshCursor() }
      else { view.peek = true; view.paint() }
    } else if (id === 'smaller' || id === 'larger') {
      const range = view.tool === 'board' || view.paintLayer ? $('boardSize') : $('size')
      const diameter = +range.value
      range.value = diameter + (id === 'smaller' ? -1 : 1) * Math.max(1, Math.round(diameter * .1))
      slide(range)
      view.refreshCursor()
    } else $(id).click()
  })
  function release() {
    const active = [...held.values()]
    view.space = active.includes('pan')
    if (view.peek && !active.includes('peek')) { view.peek = false; view.paint() }
    else view.refreshCursor()
  }
  window.addEventListener('keyup', e => { if (held.delete(e.code || e.key)) release() })
  window.addEventListener('blur', () => { view.leave(); held.clear(); release(); view.cancel() })
  example()
})()
