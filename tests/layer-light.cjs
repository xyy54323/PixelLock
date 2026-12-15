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
    ipcMain.handle('codex:generate',(_event,{prompt,image,mask,sketch,reference}) => {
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
      probe.calls.push({prompt,white,attachment:!!(sketch || reference)})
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
  await page.evaluate(() => {
    const pixels = id => {
      const c = document.getElementById(id)
      return new Uint32Array(c.getContext('2d').getImageData(0,0,c.width,c.height).data.buffer)
    }
    globalThis.probe = {pixels,before:pixels('image'),mask:pixels('mask')}
  })
  await page.click('#moveTool')
  await drag(193,724,423,758)
  const dx = Number(await page.inputValue('#moveX')), dy = Number(await page.inputValue('#moveY'))
  assert.ok(Math.abs(dx-230)<=2 && Math.abs(dy-34)<=2)
  await page.evaluate(() => {probe.local = probe.pixels('image')})
  await page.click('#moveLighting')
  await page.locator('#generateDialog').waitFor()
  assert.equal(await page.textContent('#generationTitle'),'AI 融合光影')
  assert.ok(await page.isHidden('#referenceBox'))
  const scope = await page.evaluate(({dx,dy}) => {
    const {pixels,local,mask} = probe
    const photo = pixels('sendPhoto'), guide = pixels('sendMask')
    const {width:w,height:h} = document.getElementById('sendPhoto')
    // Recover the crop origin from actual pixels, independently of the
    // production crop/expansion code and of display zoom and rounding.
    const origin = local.findIndex((v,p) => v===photo[0] && p%1600+w<=1600 &&
      local[p+w-1]===photo[w-1] && local[p+(h-1)*1600]===photo[(h-1)*w] &&
      local[p+(h-1)*1600+w-1]===photo.at(-1))
    if (origin<0) throw new Error('Lighting input must use the local move preview')
    const start = mask.findIndex(Boolean), end = mask.findLastIndex(Boolean)
    const near = p => p%1600>=start%1600-25 && p%1600<=end%1600+25 &&
      Math.floor(p/1600)>=Math.floor(start/1600)-25 && Math.floor(p/1600)<=Math.floor(end/1600)+60
    const allowed = probe.allowed = new Uint8Array(local.length)
    probe.offset = dy*1600+dx
    let source = 0, target = 0, invalid = 0
    for (let i=0; i<photo.length; i++) {
      const p = origin+Math.floor(i/w)*1600+i%w, q = p-probe.offset
      if (photo[i]!==local[p]) invalid++
      if (!(guide[i]&255)) continue
      allowed[p] = 1
      if (mask[p] || mask[q]) invalid++
      else if (near(p)) source++
      else if (near(q)) target++
      else invalid++
    }
    return {source,target,invalid}
  },{dx,dy})
  assert.ok(scope.source>0 && scope.target>0)
  assert.equal(scope.invalid,0,'only the two neighborhoods outside the footprints may be painted')
  assert.equal(await app.evaluate(() => globalThis.lightTest.calls.length),0)
  await page.click('#generate')
  await page.locator('#generateDialog').waitFor({state:'hidden'})
  const call = await app.evaluate(() => globalThis.lightTest.calls[0])
  assert.equal(call.white,scope.source+scope.target)
  assert.equal(call.attachment,false)
  await page.evaluate(() => {probe.preview = probe.pixels('image')})
  await page.click('#moveLightToggle')
  assert.ok(await page.evaluate(() => probe.pixels('image').every((v,i) => v===probe.local[i])))
  await page.click('#moveLightToggle')
  await page.click('#moveApply')
  const eye = page.locator('#layerList [data-kind=light] [data-layer-action=toggle]')
  await eye.waitFor()
  const inspect = () => page.evaluate(() => {
    const {pixels,before,mask,offset,local,preview,allowed} = probe
    const image = pixels('image')
    let changed = 0, outside = 0, damaged = 0, mismatch = 0
    for (let i=0; i<image.length; i++) {
      if (mask[i] && image[i+offset]!==before[i]) damaged++
      if (image[i]!==preview[i]) mismatch++
      if (image[i]!==local[i]) {
        if (allowed[i]) changed++
        else outside++
      }
    }
    return {changed,outside,damaged,mismatch}
  })
  const result = await inspect()
  assert.ok(result.changed>0)
  assert.equal(result.outside,0)
  assert.equal(result.damaged,0)
  assert.equal(result.mismatch,0,'Apply must preserve the preview')
  await eye.click()
  const hidden = await inspect()
  assert.equal(hidden.changed+hidden.outside+hidden.damaged,0,'hiding light must restore the local move')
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
    assert.equal(probe.calls.length,2)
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
