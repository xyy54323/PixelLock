(() => {
  'use strict'
  const $ = id => document.getElementById(id)
  const tools = [...document.querySelectorAll('[data-tool]')]
  let doc, previous, dirty = false, toastTimer, blendTimer
  const view = new TouchCanvas(changed)
  const repaint = new Repaint(install,notify)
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
  function tool(mode) {
    if (view.pointers.size) return
    view.tool = mode
    for (const el of tools) el.setAttribute('aria-pressed',el.dataset.tool===mode)
    const brush = !['rect','pan'].includes(mode)
    $('toolHint').hidden = brush
    $('toolHint').textContent = mode==='rect' ? '拖动划出矩形修改区' : '单指移动图片，双指缩放'
    for (const id of ['sizeLabel','size','diameter']) $(id).hidden = !brush
    if (mode !== 'pan') view.showMask(true)
    $('size').style.setProperty('--accent',mode==='protect'?'var(--blue)':'')
  }
  function create(base,name,round = 1) {
    const edit = new Uint8Array(base.width*base.height),protect = new Uint8Array(edit.length)
    return {base,name,round,edit,protect,history:new MaskHistory(base.width,base.height,edit,protect),
      result:base,opacity:100,feather:Math.min(8,Math.round(Math.min(base.width,base.height)/80))}
  }
  function activate(next,keep = false) {
    clearTimeout(blendTimer)
    doc = next
    const {width,height} = doc.base
    $('name').textContent = doc.name+' · '+width+' × '+height
    $('round').textContent = doc.sample ? '示例' : '第 '+doc.round+' 轮'
    $('backRound').hidden = !previous
    $('prompt').value = ''
    $('feather').value = doc.feather
    $('opacity').value = doc.opacity
    if (!keep) $('size').value = Math.max(1,Math.round(Math.min(width,height)/10))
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
  function compose() {
    clearTimeout(blendTimer)
    blendTimer = null
    const {base,edit,protect,patch,opacity,feather,history} = doc
    if (patch) {
      const candidate = EditPatch.place(base,patch.image,patch.box,patch.coverage)
      const {data,...stats} = ImageComposite.compose(base,candidate,edit,protect,{feather,opacity:opacity/100})
      doc.result = new ImageData(data,base.width,base.height)
      doc.stats = stats
    } else doc.stats = ImageComposite.inspect(base,base,edit,protect)
    const {outside,changed,selected} = doc.stats
    const result = !!patch && !!selected
    $('undo').disabled = !history.canUndo
    $('redo').disabled = !history.canRedo
    $('clear').disabled = !selected && !protect.some(Boolean)
    $('save').disabled = !!outside || (!result && doc.round===1)
    $('continueEdit').hidden = !result
    $('continueEdit').disabled = !!outside || !changed
    $('compare').disabled = !result && !selected && $('clear').disabled
    document.body.classList.toggle('hasResult',result)
    $('status').classList.toggle('ok',result && !outside)
    $('status').textContent = outside ? '选区外存在变化，已禁止导出' :
      result ? (patch.aligned?'已对齐':'按原位贴回')+(patch.matched?' · 已校色':'')+' · 选区外 0 像素变化' :
      selected ? '修改区 '+(selected*100/edit.length).toFixed(1)+'% · 选区外自动锁定' :
      doc.round > 1 ? '已保留上一轮的效果，请重新选区' : '单指涂抹修改区，双指缩放或移动'
    $('verified').lastElementChild.textContent = '选区外和保护区变化 '+outside+' 像素'
    view.paint()
  }
  function changed() {
    dirty = true
    view.showMask(true)
    compose()
  }
  function command(name) {
    if (!idle()) return
    const history = doc.history
    let edited
    if (name==='undo' || name==='redo') edited = history[name]()
    else {
      history.begin()
      if (name==='all') history.fill()
      else history.clear('all')
      edited = history.commit()
    }
    if (edited) { view.tint(); changed() }
  }
  function install(patch) {
    const old = doc.patch
    doc.patch = patch
    try { compose() } catch (error) { doc.patch = old; throw error }
    dirty = true
    view.showMask(false)
    notify('已合成，按住对比查看原图')
  }
  function checked() {
    const stats = ImageComposite.inspect(doc.base,doc.result,doc.edit,doc.protect)
    if (stats.outside) throw new Error('选区外出现变化，已停止操作。')
  }
  $('continueEdit').onclick = () => {
    if (!idle() || !doc.patch || !doc.stats.changed) return
    try {
      checked()
      const next = create(doc.result,doc.name,doc.round+1)
      const {result,stats,...snapshot} = doc
      previous = {snapshot,dirty}
      activate(next,true)
    } catch (e) { notify(e.message) }
  }
  $('backRound').onclick = async () => {
    if (!idle() || !previous) return
    if ((doc.history.canUndo || doc.patch) && !await confirmAction('返回上一轮？','本轮的编辑和选区会被清除。','返回上轮')) return
    const {snapshot,dirty:wasDirty} = previous
    previous = null
    dirty = wasDirty
    activate({...snapshot,result:snapshot.base},true)
  }
  $('save').onclick = () => {
    if (!idle()) return
    busy('正在导出 PNG…',async () => {
      checked()
      const result = await Phone.save(doc.name+'-合成.png',await ImagePng.encode(doc.result))
      if (result.canceled) return
      if (!result.ok) throw new Error(result.error || '保存失败')
      if (previous && !doc.stats.changed) previous.dirty = false
      dirty = false
      notify('已保存 '+result.name)
    })
  }
  async function load(file) {
    if (!file || !await canReplace()) return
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
      const next = create(base,file.name.replace(/\.[^.]+$/,'') || '图片')
      previous = null
      dirty = false
      activate(next)
    })
  }
  $('open').onclick = () => { if (idle()) $('file').click() }
  $('file').onchange = e => {
    const file = e.target.files[0]
    e.target.value = ''
    load(file)
  }
  $('redraw').onclick = () => {
    if (!idle()) return
    if (!doc.stats.selected) return notify('请先涂抹或框选需要修改的地方')
    repaint.open(doc)
  }
  for (const el of tools) el.onclick = () => tool(el.dataset.tool)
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
    if (!dirty || await confirmAction('退出叠像？','当前编辑还没有保存，退出会丢失本次修改。','放弃并退出')) Phone.exit()
  }
  $('verified').appendChild(document.createElement('span'))
  if (typeof OffscreenCanvas === 'undefined' || typeof $('busy').showModal !== 'function') {
    $('status').textContent = '请更新 Android 系统 WebView 后重新打开应用。'
  } else demo()
})()
