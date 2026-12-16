// Run the actual desktop renderer and PNG pipeline. Replace generation at
// the IPC boundary and fail if any request leaves the isolated test profile.
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { _electron: electron } = require('playwright-core')

const root = path.resolve(__dirname,'..')
const output = path.join(root,'test-output')

async function offline(app) {
  return app.evaluate(({app,dialog,ipcMain,nativeImage,session}) => {
    const probe = globalThis.lightTest = {external:[],calls:[]}
    session.defaultSession.webRequest.onBeforeRequest(
      {urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},
      (request,done) => {probe.external.push(request.url); done({cancel:true})})
    dialog.showMessageBoxSync = () => 1
    for (const name of ['api:generate','api:models','codex:status','codex:generate']) ipcMain.removeHandler(name)
    ipcMain.handle('codex:status',() => ({ok:true}))
    ipcMain.handle('codex:generate',(_event,{prompt,image,mask,sketch,reference,move}) => {
      const photo = nativeImage.createFromBuffer(Buffer.from(image))
      const labels = nativeImage.createFromBuffer(Buffer.from(mask)).toBitmap()
      const data = photo.toBitmap()
      let white = 0
      for (let i=0; i<data.length; i+=4) {
        if (labels[i]===255) white++
        // Also corrupt sparse locked pixels throughout the crop. Both the
        // moved subject and the lake outside the light mask must survive.
        if (labels[i]===255 || i/4%113===0) data.writeUInt32LE(0xffeb16c6,i)
      }
      probe.calls.push({prompt,white,attachment:!!(sketch || reference),move:move===true})
      const result = nativeImage.createFromBitmap(data,photo.getSize())
      return {ok:true,image:new Uint8Array(result.toPNG())}
    })
    return app.getPath('userData')
  })
}

async function lighting(page,app) {
  await page.click('#clear')
  await page.click('[data-tool=rect]')
  const drag = async (x,y,u,v) => {
    const box = await page.locator('#image').boundingBox()
    const at = (i,j) => [box.x+box.width*i/1600,box.y+box.height*j/1000]
    await page.mouse.move(...at(x,y))
    await page.mouse.down()
    await page.mouse.move(...at(u,v),{steps:5})
    await page.mouse.up()
  }
  await drag(162,655,250,764)
  // One protected island inside the original selection and a second where
  // the cutout will be placed. Neither repair nor lighting may touch them.
  await page.click('[data-tool=protect]')
  await page.fill('#size','15')
  await drag(211,711,211,711)
  await drag(423,756,423,756)
  await page.evaluate(() => {
    const pixels = id => {
      const c = document.getElementById(id)
      return new Uint32Array(c.getContext('2d').getImageData(0,0,c.width,c.height).data.buffer)
    }
    const tint = pixels('mask')
    const mask = Uint8Array.from(tint,c => (c&255)>150 ? 1 : 0)
    const locked = Uint8Array.from(tint,(c,i) => c && !mask[i] ? 1 : 0)
    globalThis.probe = {pixels,before:pixels('image'),mask,locked}
  })
  assert.ok(await page.evaluate(() => probe.locked[711*1600+211] && probe.locked[756*1600+423]))
  await page.click('#moveTool')
  await drag(193,724,423,758)
  const dx = Number(await page.inputValue('#moveX')), dy = Number(await page.inputValue('#moveY'))
  assert.ok(Math.abs(dx-230)<=2 && Math.abs(dy-34)<=2)
  const dialog = page.locator('#generateDialog')
  const requests = () => app.evaluate(() => globalThis.lightTest.calls.length)
  const moveX = async x => {
    await page.fill('#moveX',String(x))
    await page.press('#moveX','Tab')
  }

  // A preview cannot be reused after the target position changes.
  await moveX(dx+70)
  await page.click('#moveRepair')
  await dialog.waitFor()
  assert.equal(await page.textContent('#generationTitle'),'AI 智能移动')
  assert.equal(await requests(),0)
  await page.click('#generate')
  await dialog.waitFor({state:'hidden'})
  assert.ok(await page.isVisible('#moveLightToggle'))
  assert.ok(await page.isHidden('#layerPanel'))
  await moveX(dx)
  assert.ok(await page.isHidden('#moveLightToggle'))
  await page.click('#moveApply')
  await dialog.waitFor()
  assert.equal(await page.textContent('#generationTitle'),'AI 智能移动')
  assert.equal(await requests(),1)
  await page.click('#closeGeneration')
  await dialog.waitFor({state:'hidden'})

  // Generate both neighborhoods in one request, remaining in preview.
  await page.click('#moveRepair')
  await dialog.waitFor()
  assert.ok(await page.isHidden('#referenceBox'))
  const scope = await page.evaluate(({dx,dy}) => {
    const {pixels,before,mask,locked} = probe
    const photo = pixels('sendPhoto'), guide = pixels('sendMask')
    const {width:w,height:h} = document.getElementById('sendPhoto')
    const offset = probe.offset = dy*1600+dx
    // The uploaded scene contains the original boat plus its moved copy.
    const scene = probe.scene = before.slice()
    for (let i=0; i<before.length; i++) {
      if (mask[i] && !locked[i+offset]) scene[i+offset] = before[i]
    }
    // Recover the crop origin from pixels independently of production code.
    const origin = scene.findIndex((v,p) => v===photo[0] && p%1600+w<=1600 &&
      scene[p+w-1]===photo[w-1] && scene[p+(h-1)*1600]===photo[(h-1)*w] &&
      scene[p+(h-1)*1600+w-1]===photo.at(-1))
    if (origin<0) throw new Error('Unknown move input crop')
    const start = mask.findIndex(Boolean), end = mask.findLastIndex(Boolean)
    // The protected islands are interior to the rectangle. Use its corners
    // and the independently located crop to check each center in the prompt.
    const x = (start%1600 + end%1600 + 1)/2 - origin%1600
    const y = (Math.floor(start/1600) + Math.floor(end/1600) + 1)/2 - Math.floor(origin/1600)
    const centers = [x/w,y/h,(x+dx)/w,(y+dy)/h].map(v => Math.round(100*v))
    const near = p => p%1600>=start%1600-25 && p%1600<=end%1600+25 &&
      Math.floor(p/1600)>=Math.floor(start/1600)-25 && Math.floor(p/1600)<=Math.floor(end/1600)+60
    const allowed = probe.allowed = new Uint8Array(scene.length)
    let source = 0, target = 0, invalid = 0, cut = 0, belowSource = 0, belowTarget = 0
    for (let i=0; i<photo.length; i++) {
      const p = origin+Math.floor(i/w)*1600+i%w, q = p-offset
      if (photo[i]!==scene[p]) invalid++
      if (!(guide[i]&255)) continue
      if (locked[p] || mask[q]) invalid++
      else if (near(p)) {
        allowed[p] = 1
        source++
        if (mask[p]) cut++
        if (p>end+1600*25) belowSource++
      } else if (near(q)) {
        allowed[p] = 2
        target++
        if (q>end+1600*25) belowTarget++
      } else invalid++
    }
    return {source,target,invalid,cut,belowSource,belowTarget,centers,selected:mask.reduce((sum,v) => sum+v,0)}
  },{dx,dy})
  assert.equal(scope.invalid,0,'exclude the moved subject, protection and distant background')
  assert.equal(scope.cut,scope.selected,'repair the entire unprotected source footprint')
  assert.ok(scope.source>scope.cut && scope.target>0)
  assert.ok(scope.belowSource>0 && scope.belowTarget>0,'allow reflections under both positions')
  assert.equal(await requests(),1)
  await page.click('#generate')
  await dialog.waitFor({state:'hidden'})
  assert.ok(await page.isVisible('#moveApply'))
  assert.ok(await page.isHidden('#layerPanel'))
  const call = await app.evaluate(() => globalThis.lightTest.calls[1])
  assert.equal(call.white,scope.source+scope.target)
  assert.equal(call.attachment,false)
  const coordinates = [...call.prompt.matchAll(/(\d+)\s*%/g)].map(match => +match[1])
  assert.deepEqual(coordinates,scope.centers,'use both centers in crop coordinates')
  assert.doesNotMatch(call.prompt,/补足支撑|不悬空|避免悬空|必须落地|只保留新位置的一个主体/,
    'the default prompt must also work for flying birds and groups')
  await page.evaluate(() => {probe.preview = probe.pixels('image')})
  const inspect = () => page.evaluate(() => {
    const {pixels,before,scene,mask,locked,offset,preview,allowed} = probe
    const image = pixels('image')
    let source = 0, target = 0, outside = 0, damaged = 0, mismatch = 0
    for (let i=0; i<image.length; i++) {
      if (locked[i] && image[i]!==before[i]) damaged++
      if (mask[i] && !locked[i+offset] && image[i+offset]!==before[i]) damaged++
      if (image[i]!==preview[i]) mismatch++
      if (image[i]===scene[i]) continue
      if (allowed[i]===1) source++
      else if (allowed[i]===2) target++
      else outside++
    }
    return {source,target,outside,damaged,mismatch}
  })
  const result = await inspect()
  assert.ok(result.source>=scope.cut && result.target>0)
  assert.equal(result.outside,0)
  assert.equal(result.damaged,0)
  // Leave the generated position and return to it using the transform
  // history. Both the pixels and the cached Apply action should return.
  await moveX(dx-20)
  assert.ok(await page.isHidden('#moveLightToggle'))
  await page.click('#undo')
  assert.ok(await page.isVisible('#moveLightToggle'))
  assert.deepEqual(await inspect(),result)
  await page.keyboard.press('Control+y')
  assert.equal(Number(await page.inputValue('#moveX')),dx-20)
  assert.ok(await page.isHidden('#moveLightToggle'))
  await page.keyboard.press('Control+z')
  assert.deepEqual(await inspect(),result)
  assert.equal(await requests(),2,'undo and redo reuse the generated pixels locally')
  await page.click('#moveLightToggle')
  const hidden = await inspect()
  assert.equal(hidden.source,result.source)
  assert.equal(hidden.target+hidden.outside+hidden.damaged,0,'hiding light preserves repair and hides target effects')
  await page.click('#moveLightToggle')
  await page.click('#moveApply')
  const eye = page.locator('#layerList [data-kind=light] [data-layer-action=toggle]')
  await eye.waitFor()
  assert.equal(await requests(),2,'Apply reuses the preview at an unchanged position')
  assert.deepEqual(await inspect(),result,'Apply must preserve the preview')
  await eye.click()
  assert.deepEqual(await inspect(),hidden)
  await eye.click()
  assert.deepEqual(await inspect(),result)
  assert.equal(await page.textContent('#outside'),'0 像素')

  // Moving the cutout again must not leave its old shadow on the water.
  await page.click('#layerList [data-kind=object] [data-layer-action=select]')
  await page.click('#layerMove')
  await page.fill('#moveX',String(dx+70))
  await page.press('#moveX','Tab')
  await page.click('#moveApply')
  assert.equal(await eye.getAttribute('aria-pressed'),'false')
  assert.equal(await requests(),2,'moving the committed layer alone does not start a new request')
  await page.click('#undo')
  assert.deepEqual(await inspect(),result)
}

async function aiLayer(page) {
  await page.click('#editToggle')
  await page.click('#example')
  await page.click('#confirm [value=replace]')
  await page.locator('body:not(.busy)').waitFor()
  // Compare the whole raster, including partially blended edge pixels.
  const sample = () => page.locator('#image').evaluate(async canvas => {
    const image = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height)
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256',image.data))]
  })
  await page.click('[data-view=base]')
  const base = await sample()
  await page.click('#codex')
  await page.fill('#prompt','把灯塔条纹改为紫色')
  await page.click('#generate')
  await page.locator('#generateDialog').waitFor({state:'hidden'})
  const full = await sample()
  assert.notDeepEqual(full,base)
  await page.click('#layersToggle')
  const eye = page.locator('#layerList [data-kind=ai] [data-layer-action=toggle]')
  await page.click('#layerDelete')
  assert.equal(await eye.count(),0)
  assert.deepEqual(await sample(),base)
  await page.click('#undo')
  assert.deepEqual(await sample(),full)
  await eye.click()
  assert.deepEqual(await sample(),base)
  await eye.click()
  assert.deepEqual(await sample(),full)
  await page.fill('#layerOpacity','40')
  const faded = await sample()
  assert.notDeepEqual(faded,base)
  assert.notDeepEqual(faded,full)
  await page.click('#continueEdit')
  await page.locator('#backRound').waitFor()
  assert.deepEqual(await sample(),faded)
  await page.click('#layersToggle')
  assert.equal(await page.inputValue('#layerOpacity'),'40')
  await eye.click()
  assert.deepEqual(await sample(),base)
  await eye.click()
  assert.deepEqual(await sample(),faded)
  await page.fill('#layerOpacity','100')
  assert.deepEqual(await sample(),full,'frozen AI layer retains its full opacity pixels')
  assert.equal(await page.textContent('#outside'),'0 像素')
}

async function run() {
  await fs.mkdir(output,{recursive:true})
  const profile = await fs.mkdtemp(path.join(output,'light-test-'))
  let app
  try {
    app = await electron.launch({
      executablePath:path.join(root,'node_modules','electron','dist','electron.exe'),
      cwd:root,args:[root,'--disable-background-networking'],
      env:{...process.env,PIXELLOCK_TEST:'hidden',PIXELLOCK_TEST_PROFILE:profile},timeout:20000
    })
    const page = await app.firstWindow({timeout:18000})
    const errors = []
    page.on('pageerror',e => errors.push(e.message))
    page.setDefaultTimeout(12000)
    assert.equal(path.resolve(await offline(app)),profile)
    await page.locator('#changed:not(:empty)').waitFor()
    await page.setViewportSize({width:1312,height:820})
    await page.click('#fit')
    await lighting(page,app)
    await aiLayer(page)
    const probe = await app.evaluate(() => globalThis.lightTest)
    assert.equal(probe.calls.length,3)
    assert.deepEqual(probe.calls.map(c=>c.move),[true,true,false],
      'forward the move flag through preload only for smart move requests')
    assert.deepEqual(probe.external,[])
    assert.deepEqual(errors,[])
    console.log('Lighting and AI layer desktop checks passed.')
  } finally {
    await app?.close()
    assert.equal(path.dirname(profile),output)
    assert.match(path.basename(profile),/^light-test-[a-zA-Z0-9]{6}$/)
    await fs.rm(profile,{recursive:true,force:true,maxRetries:5})
  }
}

run().catch(error => { console.error(error); process.exitCode = 1 })
