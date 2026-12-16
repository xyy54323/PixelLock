// Exercise real paint-layer input, compositing, undo and PNG export in an
// isolated desktop window. No online generation handlers are available.
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { _electron: electron } = require('playwright-core')
const root = path.resolve(__dirname,'..')
const output = path.join(root,'test-output')

async function offline(app,target) {
  return app.evaluate(({app,dialog,ipcMain,session},target) => {
    const requests = globalThis.paintRequests = []
    session.defaultSession.webRequest.onBeforeRequest(
      {urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},
      (r,done) => { requests.push(r.url); done({cancel:true}) })
    for (const name of ['codex:generate','codex:status','api:generate','api:models']) {
      ipcMain.removeHandler(name)
      ipcMain.handle(name,() => { requests.push(name); return {ok:false} })
    }
    dialog.showSaveDialog = async () => ({canceled:false,filePath:target})
    dialog.showMessageBoxSync = () => 1
    return app.getPath('userData')
  },target)
}

async function paint(page,target) {
  const click = selector => page.locator(selector).click()
  const canvas = page.locator('#image')
  const rows = () => page.locator('#layerList .layerRow').evaluateAll(nodes => nodes.map(n => n.dataset.kind))
  const hash = png => canvas.evaluate(async (c,png) => {
    const image = png ? await Imaging.decode(new Blob([Uint8Array.from(atob(png),v=>v.charCodeAt(0))])) :
      c.getContext('2d').getImageData(0,0,c.width,c.height)
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256',image.data))]
  },png)
  const pixel = x => canvas.evaluate((c,x) => [...c.getContext('2d').getImageData(x,200,1,1).data],x)
  const draw = async (x,to=x) => {
    const box = await canvas.boundingBox()
    const at = i => [box.x+box.width*i/1600,box.y+box.height*200/1000]
    await page.mouse.move(...at(x))
    await page.mouse.down()
    await page.mouse.move(...at(to),{steps:6})
    await page.mouse.up()
  }
  await page.locator('#changed:not(:empty)').waitFor()
  await page.setViewportSize({width:1312,height:820})
  await click('#fit')
  await click('[data-view=candidate]')
  const candidate = await hash()
  await click('#layersToggle')
  const original = await hash(), sky = await pixel(350)
  const ai = '#layerList [data-kind=ai]', ink = '#layerList [data-kind=paint]'
  assert.equal(await page.textContent(ai+' small'),'本轮')
  await click('#newLayer')
  assert.deepEqual(await rows(),['paint','ai','base'])
  assert.ok(await page.isVisible(ink+'.active'))
  assert.notEqual(await page.textContent(ai+' small'),'本轮')
  assert.deepEqual(await hash(),original,'a transparent layer preserves the previous composite')
  await click('#undo')
  assert.deepEqual(await rows(),['ai','base'])
  assert.equal(await page.textContent(ai+' small'),'本轮')
  await click('[data-view=candidate]')
  assert.deepEqual(await hash(),candidate,'undo restores the live candidate')
  await click('#redo')
  assert.deepEqual(await hash(),original)
  assert.ok(await page.isVisible(ink+'.active'))
  await click(ai+' [data-layer-action=toggle]')
  assert.notDeepEqual(await hash(),original,'the frozen AI edit can be hidden independently')
  await click(ai+' [data-layer-action=toggle]')
  await click(ink+' [data-layer-action=select]')
  assert.deepEqual(await hash(),original)

  // Paint in the sky outside the sample AI selection and erase the center.
  const color = [255,100,79,255]
  await click('#boardPalette [data-color="#ff644f"]')
  await page.fill('#boardSize','24')
  await draw(300,420)
  const painted = await hash()
  assert.deepEqual(await pixel(350),color)
  await click('#undo')
  assert.deepEqual(await hash(),original,'one undo removes a complete stroke')
  await click('#redo')
  assert.deepEqual(await hash(),painted)
  await click('#boardDone')
  assert.ok(await page.isHidden('#boardPalette'))
  await click('#layerDraw')
  await click('#boardErase')
  await draw(350)
  assert.deepEqual(await pixel(350),sky)
  assert.deepEqual(await pixel(400),color)
  await click('#undo')
  assert.deepEqual(await hash(),painted)
  await click(ink+' [data-layer-action=toggle]')
  assert.deepEqual(await hash(),original)
  await click(ink+' [data-layer-action=toggle]')
  assert.deepEqual(await hash(),painted)

  await click('#layerMove')
  assert.ok(await page.isHidden('#moveRepair'))
  await page.fill('#moveX','200')
  await page.press('#moveX','Tab')
  await click('#moveApply')
  assert.deepEqual(await pixel(350),sky)
  assert.deepEqual(await pixel(550),color)
  const moved = await hash()
  await click('#undo')
  assert.deepEqual(await hash(),painted)
  await click('#redo')
  assert.deepEqual(await hash(),moved)
  await click('#editToggle')
  await page.keyboard.press('Control+Shift+n')
  assert.deepEqual(await rows(),['paint','paint','ai','base'])
  assert.deepEqual(await hash(),moved)
  await click('#undo')
  assert.deepEqual(await rows(),['paint','ai','base'])
  assert.equal(await page.textContent('#outside'),'0 像素')
  await click('#export')
  await page.locator('body:not(.busy)').waitFor()
  assert.deepEqual(await hash((await fs.readFile(target)).toString('base64')),moved,'PNG includes visible moved ink')
}

async function run() {
  await fs.mkdir(output,{recursive:true})
  const profile = await fs.mkdtemp(path.join(output,'paint-test-'))
  const target = path.join(profile,'drawing.png')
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
    assert.equal(path.resolve(await offline(app,target)),profile)
    await paint(page,target)
    assert.deepEqual(await app.evaluate(()=>globalThis.paintRequests),[])
    assert.deepEqual(errors,[])
    console.log('Paint layer checks passed: new, freeze, draw, erase, move, undo, redo, visibility and export.')
  } finally {
    await app?.close()
    assert.equal(path.dirname(profile),output)
    assert.match(path.basename(profile),/^paint-test-[a-zA-Z0-9]{6}$/)
    await fs.rm(profile,{recursive:true,force:true,maxRetries:5})
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
