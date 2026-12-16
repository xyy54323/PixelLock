// Standalone, offline regression checks for touch layers and smart move.
'use strict'
const assert = require('node:assert/strict')
const {withPhone} = require('./mobile.cjs')

async function layout(page,width,height,controls) {
  await page.setViewportSize({width,height})
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const overflow = await page.evaluate(() => [...document.querySelectorAll('html,body,dialog[open]')]
    .filter(el => el.scrollWidth > el.clientWidth+1).map(el => el.id || el.tagName))
  assert.deepEqual(overflow,[],'horizontal overflow at '+width+'×'+height)
  for (const selector of controls) {
    const rect = await page.locator(selector).boundingBox()
    assert.ok(rect && rect.x>=-1 && rect.x+rect.width<=width+1 && rect.y>=-1 && rect.y+rect.height<=height+1,
      selector+' must fit '+width+'×'+height)
  }
}

const digest = (page,selector='#image') => page.locator(selector).evaluate(async canvas => {
  const {data} = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height)
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',data))]
})

async function checkPng(page) {
  const expected = await digest(page)
  await page.locator('#save').tap()
  await page.waitForFunction(() => phoneTest.png && !document.getElementById('busy').open)
  const png = await page.evaluate(async () => {
    const bytes = Uint8Array.from(atob(phoneTest.png),c => c.charCodeAt(0))
    const {width,height,data} = await Imaging.decode(new Blob([bytes],{type:'image/png'}))
    return {width,height,parts:phoneTest.parts,digest:[...new Uint8Array(await crypto.subtle.digest('SHA-256',data))]}
  })
  assert.ok(png.parts>1,'must exercise native PNG chunking')
  assert.deepEqual([png.width,png.height],[960,1000])
  assert.deepEqual(png.digest,expected,'export must match the visible composite without controls or masks')
}

const pose = page => page.evaluate(() =>
  ['moveX','moveY','moveScale','moveAngle'].map(id => Number(document.getElementById(id).value)))
async function number(page,selector,value) {
  await page.fill(selector,String(value))
  await page.locator(selector).blur()
}

async function layers(page,{tap,line,coordinates,pixel}) {
  const original = await digest(page)
  const paints = page.locator('#layerList [data-kind=paint]')
  const first = paints.first()
  await tap('#layersToggle')
  await layout(page,320,600,['#layerPanel','#closeLayers','#newLayer'])
  await layout(page,812,375,['#layerPanel','#newLayer'])
  await tap('#newLayer')
  await layout(page,390,844,['#boardSize','#boardPalette','#boardDone'])
  assert.deepEqual(await digest(page),original,'new layer starts transparent')
  await page.locator('#boardPalette button').first().tap()
  await page.fill('#boardColor','#ef3567')
  await page.fill('#boardSize','44')
  let at = await coordinates()
  await line(at(.2,.4),at(.6,.4))
  await tap('#undo')
  await tap('#redo')
  await tap('#boardErase')
  await line(at(.36,.4),at(.44,.4))
  await tap('#undo')
  await tap('#boardDone')
  const red = [239,53,103,255]
  assert.deepEqual(await pixel(384,400),red)
  const one = await digest(page)
  await tap('#layersToggle')
  await tap('#newLayer')
  await page.fill('#boardColor','#269fda')
  await page.fill('#boardSize','38')
  at = await coordinates()
  await line(at(.4,.25),at(.4,.65))
  await tap('#boardDone')
  const two = await digest(page)
  assert.deepEqual(await pixel(384,400),[38,159,218,255])
  await tap('#layersToggle')
  assert.equal(await paints.count(),2)
  const toggle = first.locator('[data-layer-action=toggle]')
  await toggle.tap()
  assert.deepEqual(await digest(page),one)
  await toggle.tap()
  await first.locator('[data-layer-action=select]').tap()
  await tap('#layerRename')
  await page.fill('#layerList input','蓝色')
  await page.locator('#layerList input').blur()
  await tap('#layerDown')
  assert.deepEqual(await pixel(384,400),red,'reordering changes the visible intersection')
  await tap('#layerUp')
  assert.match(await first.innerText(),/蓝色/)
  await tap('#layerCopy')
  assert.equal(await paints.count(),3)
  await tap('#layerUndo')
  assert.deepEqual(await digest(page),two)
  await page.fill('#layerOpacity','50')
  const mixed = await pixel(384,400)
  assert.ok(mixed[0]>130 && mixed[0]<145 && mixed[2]>150 && mixed[2]<170)
  await page.fill('#layerOpacity','100')
  await tap('#layerDelete')
  assert.deepEqual(await digest(page),one)
  await tap('#layerUndo')
  assert.deepEqual(await digest(page),two)
  await tap('#layerRedo')
  assert.equal(await paints.count(),1)
  await tap('#layerUndo')
  await first.locator('[data-layer-action=select]').tap()
  await tap('#layerDraw')
  await tap('#boardErase')
  at = await coordinates()
  await line(at(.4,.35),at(.4,.45))
  await tap('#boardDone')
  assert.deepEqual(await pixel(384,400),red,'erasing the top layer reveals the stroke below')
  await tap('#layersToggle')
  await first.locator('[data-layer-action=select]').tap()
  await tap('#layerMove')
  await number(page,'#moveX',160)
  await tap('#moveApply')
  await page.locator('#moveApply').waitFor({state:'hidden'})
  if (await page.isVisible('#layerPanel')) await tap('#closeLayers')
  assert.deepEqual(await pixel(544,300),[38,159,218,255])
  assert.equal(await page.evaluate(() => phoneTest.requests.length),0,'paint layers move locally')
  await checkPng(page)
}

async function importAndFreeze(page,{tap,line,coordinates,pixel}) {
  const original = await digest(page)
  const buffer = Buffer.from(await page.evaluate(async () => {
    const image = new ImageData(128,128)
    const words = new Uint32Array(image.data.buffer)
    for (let y=32;y<96;y++) words.fill(0xffef3c16,y*128+32,y*128+96)
    return Phone.base64(await ImagePng.encode(image))
  }),'base64')
  const edge = await pixel(430,450)
  const add = async () => {
    await tap('#layersToggle')
    const chooser = page.waitForEvent('filechooser')
    await tap('#addLayer')
    await (await chooser).setFiles({name:'透明图片.png',mimeType:'image/png',buffer})
    await page.locator('#moveApply').waitFor()
    await page.locator('#busy').waitFor({state:'hidden'})
    assert.ok(await page.isHidden('#moveRepair'))
    assert.deepEqual(await pixel(430,450),edge,'transparent border should reveal original pixels')
    assert.deepEqual(await pixel(480,500),[22,60,239,255])
  }
  await add()
  await tap('#moveCancel')
  assert.deepEqual(await digest(page),original)
  await add()
  await tap('#moveApply')
  const imported = await digest(page)
  await tap('#undo')
  assert.deepEqual(await digest(page),original)
  await tap('#redo')
  assert.deepEqual(await digest(page),imported)
  await page.evaluate(() => { phoneTest.config={baseUrl:'https://example.invalid/v1',model:'studio-image'} })
  await tap('[data-tool=rect]')
  const at = await coordinates()
  await line(at(.18,.34),at(.62,.65))
  await tap('#redraw')
  await page.fill('#prompt','更换颜色')
  await tap('#generate')
  await page.locator('#generateDialog').waitFor({state:'hidden'})
  await tap('#layersToggle')
  await page.fill('#layerOpacity','68')
  const live = await digest(page)
  assert.notDeepEqual(live,imported)
  await tap('#newLayer')
  await tap('#boardDone')
  assert.deepEqual(await digest(page),live,'freezing a live AI layer must retain feathering and opacity')
  await tap('#layersToggle')
  const toggle = '#layerList [data-kind=ai] [data-layer-action=toggle]'
  await tap(toggle)
  assert.deepEqual(await digest(page),imported)
  await tap('#layerUndo')
  assert.deepEqual(await digest(page),live)
  await tap('#layerUndo')
  assert.equal(await page.locator('#layerList [data-kind=paint]').count(),0)
  await tap('#closeLayers')
  assert.ok(await page.isVisible('#continueEdit'),'undoing creation restores editable AI result')
  await tap('#clear')
  assert.deepEqual(await digest(page),imported,'the live result follows the selection again')
  await tap('#undo')
  assert.deepEqual(await digest(page),live)
  assert.ok(await page.evaluate(() => phoneTest.requests.length===1 && !phoneTest.requests[0].move))
  await checkPng(page)
}

// Independently compare every pixel with the original selection and the exact
// black-and-white stencil shown before sending. Avoid calling the mask builder.
async function rememberSelection(page) {
  const counts = await page.evaluate(() => {
    const pixels = canvas => new Uint32Array(canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.buffer)
    const labels = pixels(document.getElementById('mask'))
    const selected = Uint8Array.from(labels,v => (v>>>24) && (v>>8&255)>(v>>16&255) ? 1 : 0)
    const locked = Uint8Array.from(labels,(v,i) => (v>>>24) && !selected[i] ? 1 : 0)
    phoneTest.snapshot = {pixels,selected,locked,original:pixels(document.getElementById('image'))}
    return [selected.reduce((n,v)=>n+v),locked.reduce((n,v)=>n+v)]
  })
  assert.ok(counts[0]>10000 && counts[1]>1000,'selection and protection must both be present')
}

async function checkStencil(page,delta) {
  await page.evaluate(([dx,dy]) => {
    const {pixels,original,selected,locked} = phoneTest.snapshot
    const width = document.getElementById('image').width, offset = dy*width+dx
    const canvas = document.getElementById('sendPhoto'), {width:w,height:h} = canvas
    const photo = pixels(canvas), stencil = pixels(document.getElementById('sendMask'))
    const start = original.findIndex((color,p) => color===photo[0] && p%width+w<=width &&
      original[p+w-1]===photo[w-1] && original[p+(h-1)*width]===photo[(h-1)*w] &&
      original[p+(h-1)*width+w-1]===photo.at(-1))
    if (start<0) throw new Error('Cannot locate repair crop')
    const allowed = phoneTest.snapshot.allowed = new Uint8Array(original.length)
    let light = 0
    for (let i=0;i<photo.length;i++) {
      const p = start+Math.floor(i/w)*width+i%w
      const copy = selected[p-offset]
      if (photo[i]!==original[copy ? p-offset : p]) throw new Error('Upload needs both intact subjects')
      if (stencil[i]&255) {
        if (copy || locked[p]) throw new Error('Destination or protected pixel included in repair mask')
        allowed[p]=1
        if (p%width > width/2) light++
      }
    }
    if (!light || selected.some((v,p) => v && !allowed[p])) throw new Error('Repair must cover both locations')
  },delta)
}

async function checkResult(page,delta) {
  await page.evaluate(([dx,dy]) => {
    const {pixels,original,selected,locked,allowed} = phoneTest.snapshot
    const canvas = document.getElementById('image'), image = pixels(canvas), offset = dy*canvas.width+dx
    let changed = 0, shadow = 0
    for (let i=0;i<original.length;i++) {
      if (selected[i] && image[i+offset]!==original[i]) throw new Error('Moved subject changed')
      if ((image[i]>>>24)!==255) throw new Error('Unfilled hole after applying move')
      if (image[i]===original[i]) continue
      if (locked[i] || (!allowed[i] && !selected[i-offset])) throw new Error('Protected or unrelated pixel changed')
      if (selected[i]) changed++
      if (allowed[i] && i%canvas.width > canvas.width/2) shadow++
    }
    if (!changed || !shadow) throw new Error('Missing background or destination shading')
  },delta)
}

async function move(page,{tap,line,coordinates},preview) {
  const calls = () => page.evaluate(() => phoneTest.requests.length)
  const dialog = page.locator('#generateDialog')
  const original = await digest(page)
  await page.evaluate(preview => {
    phoneTest.config = {baseUrl:'https://example.invalid/v1'+(preview ? '/images/generations' : ''),model:'studio-image'}
    document.getElementById('prompt').value = '普通重绘'
  },preview)
  await tap('[data-tool=rect]')
  const at = await coordinates()
  await line(at(.14,.34),at(.32,.54))
  await tap('[data-tool=protect]')
  await page.fill('#size','44')
  await page.touchscreen.tap(...at(.2,.4))
  await page.touchscreen.tap(...at(.62,.575))
  await rememberSelection(page)
  const mask = await digest(page,'#mask')
  const start = async () => {
    await tap('#moveTool')
    assert.ok(await page.isDisabled('#undo') && await page.isDisabled('#redo'))
    const point = await coordinates()
    await line(point(.24,.47),point(.62,.47),6)
    const delta = await pose(page)
    assert.ok(delta[0]>350 && delta[0]<380 && delta[1]===0,'drag translates selected pixels, got '+delta)
    return delta
  }
  if (preview) {
    const delta = await start()
    await tap('#undo')
    assert.deepEqual(await pose(page),[0,0,100,0],'one undo reverses an entire drag')
    assert.ok(await page.isDisabled('#moveApply'))
    await tap('#redo')
    assert.deepEqual(await pose(page),delta)
    await number(page,'#moveScale',125)
    await number(page,'#moveAngle',15)
    await tap('#undo')
    assert.deepEqual(await pose(page),[delta[0],0,125,0])
    await tap('#redo')
    const controls = ['#moveX','#moveY','#moveAngle','#moveScale','#moveReset','#moveApply','#moveRepair','#moveCancel','#undo','#redo']
    for (const [w,h] of [[320,600],[812,375],[390,844]]) await layout(page,w,h,controls)
    assert.deepEqual(await pose(page),[delta[0],0,125,15])
    await tap('#moveReset')
    assert.deepEqual(await pose(page),[0,0,100,0])
    await tap('#undo')
    assert.deepEqual(await pose(page),[delta[0],0,125,15])
    await tap('#moveCancel')
    assert.deepEqual(await digest(page),original)
    assert.deepEqual(await digest(page,'#mask'),mask)
  }
  const delta = await start()
  const pending = await digest(page)
  assert.notDeepEqual(pending,original)
  await tap(preview ? '#moveRepair' : '#moveApply')
  await dialog.waitFor()
  assert.equal(await calls(),0,'no model call before confirmation')
  assert.ok(await page.isHidden('#addReference'))
  const prompt = await page.inputValue('#prompt')
  assert.match(prompt,/原位置.*新位置/)
  assert.equal((prompt.match(/距左\s*\d+%/g)||[]).length,2)
  assert.doesNotMatch(prompt,/支撑|悬空|水面|建筑|灯塔/)
  await checkStencil(page,delta)
  if (preview) {
    await page.evaluate(() => { phoneTest.mode='pending' })
    await tap('#generate')
    await page.waitForFunction(() => phoneTest.requests.length===1)
    await tap('#stop')
    await page.locator('#progress').filter({hasText:'已取消'}).waitFor()
    await tap('#closeGenerate')
    await page.waitForFunction(() => document.getElementById('prompt').value==='普通重绘')
    assert.deepEqual(await digest(page),pending)
    await tap('#moveRepair')
    await page.evaluate(() => { phoneTest.mode='failure' })
    await tap('#generate')
    await page.locator('#generationError').filter({hasText:'模拟接口错误'}).waitFor()
    assert.deepEqual(await digest(page),pending)
    await page.evaluate(() => { phoneTest.mode='success' })
  }
  await tap('#generate')
  await dialog.waitFor({state:'hidden'})
  const sent = preview ? 3 : 1
  assert.equal(await calls(),sent)
  assert.ok(await page.evaluate(prompt => phoneTest.requests.every(r =>
    r.move===true && r.mask && r.image && !r.reference && !r.sketch && r.prompt===prompt),prompt))
  if (preview) {
    const ready = await digest(page)
    assert.notDeepEqual(ready,pending)
    await number(page,'#moveY',45)
    assert.notDeepEqual(await digest(page),ready)
    await tap('#undo')
    assert.deepEqual(await digest(page),ready,'return to a cached preview')
    await tap('#moveApply')
    await page.locator('#moveApply').waitFor({state:'hidden'})
    assert.deepEqual(await digest(page),ready)
  }
  assert.ok(await page.isHidden('#moveApply'))
  if (await page.isVisible('#layerPanel')) await tap('#closeLayers')
  await checkResult(page,delta)
  const applied = await digest(page)
  await tap('#undo')
  assert.deepEqual(await digest(page),original)
  assert.deepEqual(await digest(page,'#mask'),mask)
  await tap('#redo')
  assert.deepEqual(await digest(page),applied)
  assert.equal(await calls(),sent,'applying a preview and redoing a move must not regenerate')
  await tap('#layersToggle')
  for (const kind of ['object','repair','light']) assert.equal(await page.locator('#layerList [data-kind='+kind+']').count(),1)
  await tap('#closeLayers')
  await checkPng(page)
}

async function handles(page,{tap,coordinates,line,touch,back}) {
  const at = await coordinates()
  const center = async selector => {
    const {x,y,width,height} = await page.locator(selector).boundingBox()
    return [x+width/2,y+height/2]
  }
  await tap('[data-tool=rect]')
  await line(at(.24,.3),at(.51,.5))
  await tap('#moveTool')
  const [x,y] = await center('#moveBox')
  const corner = await center('[data-handle="se"]')
  await line(corner,corner.map(v => v+20),4)
  assert.ok((await pose(page))[2]>125)
  const turn = await center('[data-handle="turn"]')
  await line(turn,[turn[0]+50,turn[1]+15],5)
  assert.ok((await pose(page))[3]>10)
  await tap('#undo')
  await tap('#undo')
  // A second finger switches to zoom, rolling back the first finger's drag.
  await touch('touchStart',[[x,y]])
  await touch('touchMove',[[x+20,y]])
  await touch('touchStart',[[x+20,y],[x-100,y]])
  await touch('touchMove',[[x+66,y],[x-123,y]])
  await touch('touchEnd',[])
  assert.deepEqual(await pose(page),[0,0,100,0])
  assert.ok(await page.isDisabled('#undo') && await page.isEnabled('#redo'))
  await back()
  await page.locator('#moveApply').waitFor({state:'hidden'})
  await tap('#layersToggle')
  await tap('#newLayer')
  const p = await coordinates(), original = await digest(page)
  await touch('touchStart',[p(.35,.35)])
  await touch('touchMove',[p(.5,.5)])
  await touch('touchStart',[p(.5,.5),p(.6,.7)])
  await touch('touchMove',[p(.47,.48),p(.63,.72)])
  await touch('touchEnd',[])
  assert.deepEqual(await digest(page),original,'pinch must leave no ink on the layer')
}

async function run() {
  await withPhone(handles)
  await withPhone(layers)
  await withPhone(importAndFreeze)
  for (const preview of [true,false]) await withPhone((page,phone) => move(page,phone,preview))
  console.log('Mobile layers passed: touch painting, opacity, eraser, import, AI layers, transforms, protected pixels, both API modes, cancel, preview reuse, history, layouts and PNG.')
}

run().catch(error => {console.error(error); process.exitCode=1})
