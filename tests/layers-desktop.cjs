// A real local smart selection, renderer, IPC, decoder and PNG export.
// Codex is replaced at the IPC boundary, before any generation requests.
'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')
const { _electron: electron } = require('playwright-core')

const root = path.resolve(__dirname,'..')
const output = path.join(root,'test-output')

async function offline(app,target) {
  return app.evaluate(({app,dialog,ipcMain,nativeImage,session},target) => {
    const probe = globalThis.layerTest = {mode:'blocked',calls:[],external:[]}
    session.defaultSession.webRequest.onBeforeRequest(
      {urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},
      (request,cb) => { probe.external.push(request.url); cb({cancel:true}) })
    dialog.showMessageBoxSync = () => 1
    dialog.showSaveDialog = async () => ({canceled:false,filePath:target})
    for (const name of ['api:models','api:generate','codex:status','codex:generate','generation:cancel']) ipcMain.removeHandler(name)
    ipcMain.handle('codex:status',() => ({ok:true}))
    let finish
    ipcMain.handle('generation:cancel',() => {
      finish?.({ok:false,canceled:true})
      finish = null
      probe.pending = false
      return true
    })
    ipcMain.handle('codex:generate',(_event,{prompt,image,mask,reference,sketch}) => {
      const call = {mode:probe.mode,prompt,reference:!!reference,sketch:!!sketch}
      probe.calls.push(call)
      if (probe.mode==='cancel') return new Promise(resolve => { finish=resolve; probe.pending=true })
      if (probe.mode==='unchanged') return {ok:true,image}
      if (probe.mode!=='success') return {ok:false,error:'模拟补图失败'}
      const photo = nativeImage.createFromBuffer(Buffer.from(image))
      const stencil = nativeImage.createFromBuffer(Buffer.from(mask))
      const {width,height} = photo.getSize()
      const data = photo.toBitmap(), labels = stencil.toBitmap()
      const source = Buffer.from(data)
      let selected = 0
      // Fill with a nearby lake sample and deliberately corrupt the crop
      // corner outside the request mask to test local clipping.
      for (let i = 0; i < data.length; i += 4) {
        if (labels[i] === 255) {
          selected++
          const sample = i+(i/4%width+80<width ? 320 : -320)
          source.copy(data,i,sample,sample+4)
        } else if (i/4 % width < 18 && i < 4*width*18) data.writeUInt32LE(0xffff00ff,i)
      }
      Object.assign(call,{selected,photo:photo.getSize(),mask:stencil.getSize()})
      const result = nativeImage.createFromBitmap(data,{width,height})
      return {ok:true,image:new Uint8Array(result.toPNG())}
    })
    return app.getPath('userData')
  },target)
}

const pose = page => page.evaluate(() =>
  ['moveX','moveY','moveScale','moveAngle'].map(id => document.getElementById(id).valueAsNumber))

// Attach a cropped transparent image to the existing move stack. Check the
// actual transform handles separately from the numeric input controls.
async function addPicture(page,digest) {
  const before = await digest()
  await page.click('#fit')
  const bytes = await page.evaluate(async () => {
    const picture = new ImageData(100,60)
    for (let y=0; y<60; y++) for (let x=50; x<100; x++) picture.data.set([244,37,98,255],(y*100+x)*4)
    return [...new Uint8Array(await (await ImagePng.encode(picture)).arrayBuffer())]
  })
  const pixel = x => page.locator('#image').evaluate((canvas,x) =>
    [...canvas.getContext('2d').getImageData(x,500,1,1).data],x)
  const under = await pixel(775)
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'),page.click('#addLayer')])
  await chooser.setFiles({name:'透明素材.png',mimeType:'image/png',buffer:Buffer.from(bytes)})
  await page.locator('#moveBox').waitFor()
  // Very small selections omit corner handles until zoomed in.
  if (await page.isHidden('#moveBox [data-handle=se]')) await page.click('#percent')
  const drag = async (handle,dx,dy) => {
    const box = await page.locator('#moveBox [data-handle='+handle+']').boundingBox()
    const x = box.x+box.width/2, y = box.y+box.height/2
    await page.mouse.move(x,y)
    await page.mouse.down()
    await page.mouse.move(x+dx,y+dy,{steps:4})
    await page.mouse.up()
  }
  const initial = await pose(page)
  await drag('se',24,16)
  const enlarged = await pose(page)
  assert.ok(enlarged[2] > 130)
  await drag('turn',32,12)
  const turned = await pose(page)
  assert.ok(turned[3] > 10)
  await page.click('#moveReset')
  assert.deepEqual(await pose(page),initial)
  for (const state of [turned,enlarged,initial]) {
    await page.keyboard.press('Control+z')
    assert.deepEqual(await pose(page),state,'each transform gesture and reset takes exactly one step')
  }
  assert.ok(await page.isDisabled('#undo'))
  for (const state of [enlarged,turned,initial]) {
    await page.keyboard.press('Control+Shift+z')
    assert.deepEqual(await pose(page),state)
  }
  assert.ok(await page.isDisabled('#redo'))
  await page.click('#moveApply')
  assert.deepEqual(await pixel(775),under,'transparent pixels leave lower layers intact')
  assert.deepEqual(await pixel(825),[244,37,98,255])
  assert.equal(await page.locator('#layerList .layerRow').first().locator('span').textContent(),'透明素材')
  await page.click('#undo')
  assert.deepEqual(await digest(),before)
}

async function exercise(page,app,target) {
  const click = selector => page.locator(selector).click()
  const idle = () => page.locator('body:not(.busy)').waitFor()
  const field = async (selector,value) => {
    await page.fill(selector,String(value))
    await page.press(selector,'Tab')
    await idle()
  }
  const screenshot = async name => {
    await page.mouse.move(10,20)
    await page.locator('#toast').waitFor({state:'hidden'})
    await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))))
    const png = await app.evaluate(async ({BrowserWindow}) => {
      const view = BrowserWindow.getAllWindows()[0].webContents
      return (await view.capturePage()).toPNG().toString('base64')
    })
    await fs.writeFile(path.join(output,'layers-mock-' + name + '.png'),Buffer.from(png,'base64'))
  }
  const at = async () => {
    const frame = await page.locator('#image').boundingBox()
    return (x,y) => [frame.x+frame.width*x/1600,frame.y+frame.height*y/1000]
  }
  const drag = async () => {
    const point = await at()
    await page.mouse.move(...point(193,724))
    await page.mouse.down()
    await page.mouse.move(...point(423,758),{steps:7})
    await page.mouse.up()
    const dx = Number(await page.inputValue('#moveX')), dy = Number(await page.inputValue('#moveY'))
    assert.ok(Math.abs(dx-230) <= 2 && Math.abs(dy-34) <= 2,'drag uses original pixel coordinates')
    return {dx,dy}
  }
  const digest = (canvas = '#image') => page.locator(canvas).evaluate(node => globalThis.layerTest.digest(node))
  const mock = () => app.evaluate(() => globalThis.layerTest)
  await page.locator('#changed:not(:empty)').waitFor()
  await page.setViewportSize({width:1312,height:820})
  await click('#example')
  await idle()
  await click('#clear')
  // Center the near boat and destination together, then test non-default zoom.
  const stage = await page.locator('#stage').boundingBox()
  await page.mouse.move(...(await at())(371,655))
  await page.keyboard.down('Space')
  await page.mouse.down()
  await page.mouse.move(stage.x+stage.width/2,stage.y+stage.height/2,{steps:4})
  await page.mouse.up()
  await page.keyboard.up('Space')
  for (let i = 0; i < 4; i++) await click('#plus')
  await page.keyboard.press('w')
  const point = await at()
  for (let i = 0; i <= 48; i++) {
    const t = 2*Math.PI*i/48
    await page.mouse.move(...point(206+50*Math.cos(t),714+56*Math.sin(t)))
    if (!i) await page.mouse.down()
  }
  await page.mouse.up()
  const status = page.locator('#smartStatus:is([data-state=ready],[data-state=error])')
  await status.waitFor({state:'attached',timeout:60000})
  assert.equal(await status.getAttribute('data-state'),'ready',await status.textContent())

  const selected = await page.evaluate(() => {
    const pixels = c => c.getContext('2d').getImageData(0,0,c.width,c.height).data
    const original = new Uint32Array(pixels(document.querySelector('#image')).buffer)
    const labels = pixels(document.querySelector('#mask'))
    const inside = Uint8Array.from(original,(_,i) => labels[4*i+3] ? 1 : 0)
    globalThis.layerTest = {
      original, inside, pixels,
      digest:async c => [...new Uint8Array(await crypto.subtle.digest('SHA-256',pixels(c)))]
    }
    return inside.reduce((a,b) => a+b,0)
  })
  assert.ok(selected > 500 && selected < 7000)
  const before = await digest(), mask = await digest('#mask')
  await click('#moveTool')
  for (const selector of ['#undo','#redo']) {
    assert.ok(await page.isVisible(selector))
    assert.ok(await page.isDisabled(selector),'move history starts empty despite earlier selection edits')
  }
  const {dx,dy} = await drag()
  const dragged = await digest()
  await page.keyboard.press('Control+z')
  assert.deepEqual(await pose(page),[0,0,100,0],'one undo reverses the entire 7-event drag')
  assert.deepEqual(await digest(),before)
  assert.ok(await page.isDisabled('#moveApply'))
  assert.ok(await page.isDisabled('#undo'))
  await click('#redo')
  assert.deepEqual(await digest(),dragged)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Shift+ArrowUp')
  assert.deepEqual(await pose(page),[dx+1,dy-10,100,0])
  await click('#undo')
  assert.deepEqual(await pose(page),[dx+1,dy,100,0])
  await page.keyboard.press('Control+z')
  assert.deepEqual(await digest(),dragged)
  await page.keyboard.press('Control+y')
  assert.deepEqual(await pose(page),[dx+1,dy,100,0])
  await field('#moveScale',135)
  assert.ok(await page.isDisabled('#redo'),'a new value discards the abandoned transform')
  await field('#moveAngle',17)
  await click('#undo')
  assert.deepEqual(await pose(page),[dx+1,dy,135,0])
  await click('#redo')
  assert.deepEqual(await pose(page),[dx+1,dy,135,17])
  assert.notDeepEqual(await digest(),before)
  await page.keyboard.press('Escape')
  await page.locator('#moveApply').waitFor({state:'hidden'})
  assert.deepEqual(await digest(),before)
  assert.deepEqual(await digest('#mask'),mask,'cancel must preserve the selection')

  // Dragging previews a transparent hole. A missing background must never
  // enter the layer stack, even on Enter or when a generation fails.
  await page.evaluate(() => { document.querySelector('#prompt').value = '保留原来的提示词' })
  await click('#moveTool')
  assert.ok(await page.isDisabled('#undo') && await page.isDisabled('#redo'))
  const delta = await drag()
  const pending = await digest()
  assert.equal(await page.locator('#moveLocal,#moveLighting').count(),0)
  const holes = await page.evaluate(({dx,dy}) => {
    const {original,inside,pixels} = layerTest
    const image = new Uint32Array(pixels(document.querySelector('#image')).buffer)
    const offset = 1600*dy+dx
    let transparent = 0, moved = 0, outside = 0
    for (let i=0;i<image.length;i++) {
      if (inside[i]) {
        if (!(image[i]>>>24)) transparent++
        if (image[i+offset]===original[i]) moved++
      } else if (!inside[i-offset] && image[i]!==original[i]) outside++
    }
    return {transparent,moved,outside}
  },delta)
  assert.deepEqual(holes,{transparent:selected,moved:selected,outside:0})
  await screenshot('move')
  assert.equal((await mock()).calls.length,0)

  const dialog = page.locator('#generateDialog')
  let white
  const runRepair = async mode => {
    const sent = (await mock()).calls.length
    if (mode==='cancel') await page.press('#moveX','Enter')
    else await click('#moveApply')
    await dialog.waitFor()
    assert.equal(await page.textContent('#generationTitle'),'AI 智能移动')
    assert.ok((await page.inputValue('#prompt')).trim())
    assert.ok(await page.isHidden('#addReference'))
    assert.equal((await mock()).calls.length,sent,'Apply cannot upload an image without confirmation')
    if (mode==='success') {
      // Read back the same mask presented to the user, including the new
      // shadow footprint. No calls into the production mask builder.
      white = await page.evaluate(({dx,dy}) => {
        const {original,inside,pixels} = layerTest
        const photo = new Uint32Array(pixels(document.querySelector('#sendPhoto')).buffer)
        const labels = pixels(document.querySelector('#sendMask'))
        const {width:w,height:h} = document.querySelector('#sendPhoto')
        const origin = original.findIndex((v,p) => v===photo[0] && p%1600+w<=1600 &&
          original[p+w-1]===photo[w-1] && original[p+(h-1)*1600]===photo[(h-1)*w] &&
          original[p+(h-1)*1600+w-1]===photo.at(-1))
        if (origin<0) throw new Error('unknown crop location')
        const offset = dy*1600+dx
        const allowed = layerTest.allowed = new Uint8Array(original.length)
        let white = 0
        for (let i=0; i<photo.length; i++) {
          const p = origin+Math.floor(i/w)*1600+i%w
          const copy = inside[p-offset]
          if (photo[i]!==original[copy ? p-offset : p]) throw new Error('model input must include both boats')
          if (labels[4*i]) {
            if (copy) throw new Error('the destination boat cannot be redrawn')
            allowed[p]=1
            white++
          }
        }
        if (inside.some((v,p) => v && !allowed[p])) throw new Error('original boat omitted from repair mask')
        return white
      },delta)
      assert.ok(white>selected)
    }
    if (mode!=='close') {
      await app.evaluate((_,mode) => {globalThis.layerTest.mode=mode},mode)
      await click('#generate')
      if (mode==='success') return
      if (mode==='cancel') {
        const deadline = Date.now()+8000
        while (!(await mock()).pending) {
          if (Date.now()>deadline) assert.fail('cancel test did not reach the mock provider')
          await new Promise(resolve => setTimeout(resolve,25))
        }
        await click('#cancelGeneration')
        await page.locator('#generationProgress').filter({hasText:/已取消/}).waitFor()
      } else {
        const error = page.locator('#generationError')
        await error.waitFor()
        if (mode==='failure') assert.match(await error.textContent(),/模拟补图失败/)
        else assert.ok((await error.textContent()).trim())
      }
    }
    await click('#closeGeneration')
    await dialog.waitFor({state:'hidden'})
    await page.waitForFunction(() => document.getElementById('prompt').value==='保留原来的提示词')
    assert.equal((await mock()).calls.length,sent+(mode==='close' ? 0 : 1))
    assert.deepEqual(await digest(),pending,'a failed repair must preserve the move preview')
    assert.ok(await page.isVisible('#moveApply'))
    assert.ok(await page.isHidden('#moveLightToggle'))
    assert.ok(await page.isHidden('#layerPanel'))
    assert.equal(Number(await page.inputValue('#moveX')),delta.dx)
    assert.equal(Number(await page.inputValue('#moveY')),delta.dy)
  }
  for (const mode of ['close','cancel','failure','unchanged','success']) await runRepair(mode)
  await dialog.waitFor({state:'hidden'})
  await page.locator('#layerPanel').waitFor()
  assert.ok(await page.isHidden('#moveApply'))
  const {calls} = await mock()
  assert.deepEqual(calls.map(c => c.mode),['cancel','failure','unchanged','success'])
  const call = calls.at(-1)
  assert.equal(call.selected,white,'one request must cover both neighborhoods')
  assert.equal(call.reference || call.sketch,false)
  assert.deepEqual(call.photo,call.mask)
  assert.ok(call.photo.width < 1600 && call.photo.height < 1000)
  const preview = await digest()
  assert.notDeepEqual(preview,pending,'successful repair replaces the transparent hole')
  await screenshot('applied')
  await click('#undo')
  assert.deepEqual(await digest(),before)
  assert.equal(await page.inputValue('#prompt'),'保留原来的提示词')
  await click('#redo')
  assert.deepEqual(await digest(),preview)
  // The same move remains undoable after returning to the editing tools.
  await click('#editToggle')
  await page.locator('#layerPanel').waitFor({state:'hidden'})
  await page.keyboard.press('Control+z')
  assert.deepEqual(await digest(),before,'undo the entire move in the edit panel')
  assert.deepEqual(await digest('#mask'),mask,'restore the original selection')
  assert.ok(await page.isHidden('#layerPanel'))
  await page.keyboard.press('Control+y')
  assert.deepEqual(await digest(),preview,'redo the move without running the model again')
  assert.equal((await mock()).calls.length,calls.length)
  assert.ok(await page.isHidden('#layerPanel'))
  await click('#layersToggle')
  const object = '#layerList [data-kind=object]'
  const repair = '#layerList [data-kind=repair]'
  const light = '#layerList [data-kind=light]'
  await page.locator(object).waitFor()
  await page.locator(repair).waitFor()
  await page.locator(light).waitFor()
  assert.deepEqual(await digest(),preview,'applying must match the on-screen preview')
  assert.equal(await page.textContent('#outside'),'0 像素')

  const stats = await page.evaluate(({dx,dy}) => {
    const {original,inside,pixels,allowed} = globalThis.layerTest
    const image = new Uint32Array(pixels(document.querySelector('#image')).buffer)
    const offset = dy*1600+dx
    let moved = 0, repaired = 0, outside = 0, missing = 0
    for (let i = 0; i < image.length; i++) {
      if (inside[i]) {
        if ((image[i]>>>24)!==255) missing++
        if (image[i] !== original[i]) repaired++
        if (image[i+offset] === original[i]) moved++
      } else if (!inside[i-offset] && !allowed[i] && original[i] !== image[i]) outside++
    }
    return {moved,repaired,outside,missing}
  },delta)
  assert.equal(stats.missing,0)
  assert.equal(stats.outside,0)
  assert.equal(stats.moved,selected,'preserve every original pixel when translating')
  assert.ok(stats.repaired > selected*.95)

  // Editing the same cutout must neither repair the lake again nor create
  // a second copy at the previous destination.
  await click(object+' [data-layer-action=select]')
  await click('#layerMove')
  assert.ok(await page.isHidden('#moveRepair'))
  assert.equal(Number(await page.inputValue('#moveX')),delta.dx)
  await field('#moveX',delta.dx-110)
  await click('#undo')
  assert.deepEqual(await digest(),preview,'reverting a layer transform restores its associated shadow')
  assert.ok(await page.isDisabled('#moveApply'))
  await click('#redo')
  await click('#moveApply')
  await idle()
  assert.equal(await page.locator(object).count(),1)
  assert.equal(await page.locator(repair).count(),1)
  assert.equal(await page.getAttribute(light+' [data-layer-action=toggle]','aria-pressed'),'false')
  assert.notDeepEqual(await digest(),preview)
  assert.equal((await mock()).calls.length,calls.length)
  await click('#undo')
  assert.deepEqual(await digest(),preview,'undo restores the first position')

  const objectNames = () => page.locator(object+' [data-layer-action=select] span').allTextContents()
  const originalNames = await objectNames()
  await click(object+' [data-layer-action=select]')
  await click('#layerCopy')
  const copies = await objectNames()
  assert.equal(copies.length,2)
  assert.notEqual(copies[0],copies[1])
  await click('#layerRename')
  const name = page.locator('#layerList input[aria-label="图层名称"]')
  await name.fill('第二艘船')
  await name.press('Enter')
  copies[0] = '第二艘船'
  assert.deepEqual(await objectNames(),copies)
  await click('#layerDown')
  assert.deepEqual(await objectNames(),[...copies].reverse())
  await click('#layerUp')
  assert.deepEqual(await objectNames(),copies)
  await click('#layerDelete')
  assert.deepEqual(await objectNames(),originalNames)
  assert.deepEqual(await digest(),preview)

  await click(object+' [data-layer-action=toggle]')
  const fill = await digest()
  assert.notDeepEqual(fill,preview)
  await click(light+' [data-layer-action=toggle]')
  await click(repair+' [data-layer-action=toggle]')
  assert.deepEqual(await digest(),before,'hiding all three layers restores the exact input')
  await click(repair+' [data-layer-action=toggle]')
  await click(light+' [data-layer-action=toggle]')
  await click(object+' [data-layer-action=toggle]')
  assert.deepEqual(await digest(),preview)
  await click(object+' [data-layer-action=select]')
  await field('#layerOpacity',48)
  const faded = await digest()
  assert.notDeepEqual(faded,fill)
  assert.notDeepEqual(faded,preview)
  await click('#layerDelete')
  assert.deepEqual(await digest(),fill)
  await click('#undo')
  assert.deepEqual(await digest(),faded)
  await click('#redo')
  assert.deepEqual(await digest(),fill)
  await click('#undo')
  await click('#undo')
  assert.deepEqual(await digest(),preview,'opacity drag is a single history entry')
  await click('#editToggle')
  await page.locator('#layerPanel').waitFor({state:'hidden'})
  await click('#layersToggle')
  await page.locator('#layerPanel').waitFor()
  await addPicture(page,digest)
  await click('#export')
  await idle()
  assert.match(await page.innerText('#toast'),/已导出/)
  const exported = await page.evaluate(async png => {
    const data = Uint8Array.from(atob(png),c => c.charCodeAt(0))
    const image = await Imaging.decode(new Blob([data],{type:'image/png'}))
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256',image.data))]
  },(await fs.readFile(target)).toString('base64'))
  assert.deepEqual(exported,preview,'export the visible stack without the transform handles')
  assert.equal((await mock()).calls.length,calls.length,'layer adjustments must reuse the repair')
  assert.deepEqual((await mock()).external,[])
  console.log('Layers desktop checks passed:',{selected,...stats,...delta})
}

async function run() {
  await fs.mkdir(output,{recursive:true})
  const profile = await fs.mkdtemp(path.join(output,'layers-test-'))
  const target = path.join(profile,'visible.png')
  let app
  try {
    app = await electron.launch({
      executablePath:path.join(root,'node_modules','electron','dist','electron.exe'),
      cwd:root, args:[root,'--disable-background-networking'],
      env:{...process.env,PIXELLOCK_TEST:'hidden',PIXELLOCK_TEST_PROFILE:profile},timeout:20000
    })
    const errors = []
    const page = await app.firstWindow({timeout:18000})
    page.setDefaultTimeout(12000)
    page.on('pageerror',e => errors.push(e.message))
    assert.equal(path.resolve(await offline(app,target)),profile)
    await exercise(page,app,target)
    assert.deepEqual(errors,[])
  } finally {
    await app?.close()
    assert.equal(path.dirname(profile),output)
    assert.match(path.basename(profile),/^layers-test-[a-zA-Z0-9]{6}$/)
    await fs.rm(profile,{recursive:true,force:true,maxRetries:5})
  }
}

run().catch(error => { console.error(error); process.exitCode = 1 })
