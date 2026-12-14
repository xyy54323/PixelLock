// Touch UI and transport contract test. No device, API account, or network.
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {chromium} = require('playwright-core')
const root = path.resolve(__dirname,'..')
const assets = process.env.PIXELLOCK_ASSETS || root
const output = path.join(root,'test-output')
const origin = 'https://appassets.androidplatform.net'

function fakeAndroid() {
  const test = window.phoneTest = {requests:[],config:null,parts:0,mode:'success'}
  let png = '', active
  window.PixelLock = {request(id,method,json) {
    const input = JSON.parse(json)
    const reply = result => window.nativeResult(id,result)
    const summary = () => ({ok:true,hasKey:!!test.config,baseUrl:test.config?.baseUrl,model:test.config?.model})
    setTimeout(async () => {
      switch (method) {
        case 'privacy': test.privacy = input.enabled; return reply({ok:true})
        case 'readApi': return reply(summary())
        case 'saveApi': test.config = input; return reply(summary())
        case 'clearApi': test.config = null; return reply(summary())
        case 'revealApiKey': return reply({ok:true,key:test.config.key})
        case 'fetchModels': return reply({ok:true,models:['studio-image','quick-image'],unknown:['alias']})
        case 'cancel':
          if (active) window.nativeResult(active,{ok:false,canceled:true})
          return reply({ok:true})
        case 'generate': {
          test.requests.push(input)
          if (test.mode==='failure') return reply({ok:false,error:'模拟接口错误'})
          if (test.mode==='pending') { active = id; return }
          const photo = new Image()
          photo.src = 'data:image/png;base64,'+input.image
          await photo.decode()
          const canvas = document.createElement('canvas')
          canvas.width = photo.width
          canvas.height = photo.height
          const ctx = canvas.getContext('2d')
          ctx.drawImage(photo,0,0)
          // Deliberately recolor beyond both edit and protection boundaries.
          ctx.fillStyle = '#ff00aa'
          ctx.fillRect(0,0,canvas.width,canvas.height)
          const b64 = canvas.toDataURL().split(',')[1]
          for (let i=0; i<b64.length; i+=1024) window.nativePart(id,b64.slice(i,i+1024))
          return reply({ok:true})
        }
        case 'savePart':
          if (!input.offset) png = ''
          if (png.length !== input.offset || input.data.length > 192*1024) throw new Error('Invalid PNG part')
          png += input.data
          test.parts++
          return reply({ok:true})
        case 'save': test.png = png; return reply({ok:true,name:input.name})
        case 'exit': test.exited = true; return reply({ok:true})
        default: throw new Error(method)
      }
    },0)
  }}
}

async function run() {
  const executablePath = process.env.PIXELLOCK_CHROMIUM || [
    chromium.executablePath(),
    ...[process.env['ProgramFiles(x86)'],process.env.ProgramFiles].filter(Boolean)
      .map(dir=>path.join(dir,'Microsoft','Edge','Application','msedge.exe'))
  ].find(f => fs.existsSync(f))
  const browser = await chromium.launch({executablePath,headless:true})
  try {
    fs.mkdirSync(output,{recursive:true})
    const page = await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:390,height:844}})
    const errors = []
    page.setDefaultTimeout(8000)
    page.on('pageerror',err => errors.push(err.message))
    await page.addInitScript(fakeAndroid)
    await page.route('**/*',route => {
      const url = new URL(route.request().url())
      if (url.origin !== origin || !/^\/(?:(mobile|js|assets)\/[\w.-]+|sketch\.css)$/.test(url.pathname)) {
        errors.push('Unrecognized resource: '+url.origin)
        return route.abort()
      }
      const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'"
      return route.fulfill({path:path.resolve(assets,'.'+url.pathname),headers:{'Content-Security-Policy':csp}})
    })
    await page.goto(origin+'/mobile/index.html')
    await page.locator('#name:not(:empty)').waitFor()
    const tap = selector => page.locator(selector).tap()
    const stage = await page.locator('#image').boundingBox()
    const screen = await page.context().newCDPSession(page)
    const touch = (type,points) => screen.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([x,y],id)=>({x,y,id}))})
    const line = async (a,b) => {
      await touch('touchStart',[a])
      await touch('touchMove',[b])
      await touch('touchEnd',[])
    }
    const at = (x,y) => [stage.x+stage.width*x,stage.y+stage.height*y]
    const pixel = (x,y) => page.evaluate(([x,y]) => [...document.querySelector('#image').getContext('2d').getImageData(x,y,1,1).data],[x,y])
    const size = await page.innerText('#zoom')
    await page.screenshot({path:path.join(output,'android-home.png')})
    const a = at(.35,.4)
    await touch('touchStart',[a])
    await touch('touchStart',[a,at(.65,.4)])
    await touch('touchMove',[at(.2,.4),at(.8,.4)])
    await touch('touchEnd',[])
    assert.notEqual(await page.innerText('#zoom'),size)
    assert.ok(await page.isDisabled('#undo'),'a pinch must not leave a dot')
    await tap('#fit')
    await line(at(.23,.3),at(.42,.45))
    await tap('#undo')
    assert.ok(await page.isDisabled('#clear'))
    await tap('#redo')
    await tap('#clear')
    await tap('[data-tool=rect]')
    const selection = () => page.evaluate(() => {
      const canvas = document.getElementById('mask')
      const ctx = canvas.getContext('2d')
      // Transparent canvas round-trips may round RGB channels by a unit.
      const at = (x,y) => {
        const [r,g,b,a] = ctx.getImageData(x,y,1,1).data
        return {alpha:a,green:g>r && g>b}
      }
      return {visible:!canvas.hidden,preview:!document.getElementById('rectangle').hidden,
        inside:at(480,500),outside:at(88,111)}
    })
    const shown = {visible:true,preview:false,inside:{alpha:149,green:true},outside:{alpha:0,green:false}}
    await line(at(.75,.75),at(.25,.25))
    assert.deepEqual(await selection(),shown,'release must replace the rectangle with a visible mask')
    await tap('#undo')
    assert.equal((await selection()).inside.alpha,0)
    await tap('#redo')
    assert.deepEqual(await selection(),shown)
    await tap('#clear')
    await tap('#overlay')
    assert.equal((await selection()).visible,false)
    await line(at(.25,.25),at(.75,.75))
    assert.deepEqual(await selection(),shown,'drawing with the mask hidden must show the new rectangle')
    await tap('[data-tool=protect]')
    await page.touchscreen.tap(...at(.5,.5))
    const before = await Promise.all([pixel(12,12),pixel(480,500),pixel(335,395)])
    await tap('#redraw')
    await page.locator('#apiDialog').waitFor()
    await page.waitForFunction(() => phoneTest.privacy)
    const expectBlankApi = async () => {
      for (const id of ['#apiBaseUrl','#apiModel','#apiKey']) assert.equal(await page.inputValue(id),'')
      assert.equal(await page.textContent('#endpointNote'),'')
      assert.ok(await page.isDisabled('#toggleApiKey'))
    }
    await expectBlankApi()
    const endpoint = 'https://images.example.org/v1/images/generations'
    await page.fill('#apiBaseUrl',endpoint)
    await page.fill('#apiKey','fake-test-only')
    await tap('#toggleApiKey')
    assert.equal(await page.getAttribute('#apiKey','type'),'text')
    await tap('#fetchModels')
    await page.selectOption('#modelList','studio-image')
    await tap('#saveApi')
    await page.waitForFunction(() => !phoneTest.privacy)
    assert.equal(await page.inputValue('#apiKey'),'')
    await page.fill('#prompt','重绘选区')
    assert.equal(await page.evaluate(() => phoneTest.requests.length),0)
    await page.evaluate(() => { phoneTest.mode='failure' })
    await tap('#generate')
    await page.locator('#generationError').waitFor()
    assert.deepEqual(await pixel(335,395),before[2])
    assert.ok(await page.evaluate(()=>!('reference' in phoneTest.requests[0])))
    await page.fill('#prompt','')
    const reference = {
      name:'photo.png', mimeType:'image/png',
      buffer: Buffer.from(await page.evaluate(async()=>{
        const pixels = new ImageData(2048,1024)
        // Include hidden RGB. This must never reach the model.
        const data = new Uint32Array(pixels.data.buffer)
        data.fill(0x00123456)
        data.fill(0xff0099ff,0,data.length/2)
        return Phone.base64(await ImagePng.encode(pixels))
      }),'base64')
    }
    const upload = async (button,files) => {
      const chooser = page.waitForEvent('filechooser')
      await tap(button)
      await (await chooser).setFiles(files)
    }
    assert.ok(await page.isDisabled('#generate'))
    await upload('#addReference',reference)
    await page.locator('#viewReference').waitFor()
    await tap('#viewReference')
    assert.match(await page.innerText('#referenceTitle'),/1536 × 768/)
    await page.evaluate(()=>window.mobileBack())
    await tap('#removeReference')
    assert.ok(await page.isDisabled('#generate'))
    await upload('#addReference',reference)
    await page.locator('#viewReference').waitFor()
    assert.match(await page.innerText('#disclosure'),/参考图/)
    assert.equal(await page.evaluate(()=>phoneTest.requests.length),1)
    await page.evaluate(() => { phoneTest.mode='pending' })
    await tap('#generate')
    await page.waitForFunction(() => phoneTest.requests.length===2)
    assert.ok(await page.isDisabled('#drawSketch'))
    assert.equal(await page.evaluate(()=>phoneTest.requests[1].prompt),'')
    assert.deepEqual(await page.evaluate(async()=>{
      const src = phoneTest.requests[1]
      const photo = await Imaging.decode(new Blob([Uint8Array.from(atob(src.reference),c=>c.charCodeAt(0))]))
      return [src.sketch===undefined,photo.width,photo.height,...photo.data.slice(0,4),...photo.data.slice(-4)]
    }),[true,1536,768,255,153,0,255,0,0,0,0])
    await tap('#stop')
    await page.locator('#progress').filter({hasText:'已取消'}).waitFor()
    await tap('#drawSketch')
    await page.locator('#sketchInk').waitFor()
    assert.ok(await page.isDisabled('#sketchUse'))
    const bounds = await page.locator('#sketchInk').boundingBox()
    const pen = (x,y) => [bounds.x+bounds.width*x,bounds.y+bounds.height*y]
    await line(pen(.01,.5),pen(.99,.5))
    await tap('#sketchUndo')
    assert.ok(await page.isDisabled('#sketchUse'))
    await tap('#sketchRedo')
    await tap('#sketchClear')
    assert.ok(await page.isDisabled('#sketchUse'))
    await tap('#sketchUndo')
    await tap('#sketchErase')
    await line(pen(.01,.5),pen(.99,.5))
    assert.ok(await page.isDisabled('#sketchUse'))
    await tap('#sketchPen')
    await line(pen(.01,.5),pen(.99,.5))
    await tap('#sketchUse')
    assert.match(await page.innerText('#disclosure'),/手绘草稿/)
    await tap('#drawSketch')
    await tap('#sketchClear')
    await tap('#sketchCancel')
    await upload('#replaceReference',{name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('not an image')})
    await page.locator('#generationError').filter({hasText:'已保留'}).waitFor()
    assert.equal(await page.innerText('#referenceLabel'),'草稿')
    assert.equal(await page.evaluate(()=>phoneTest.requests.length),2)
    await page.evaluate(() => { phoneTest.mode='success' })
    await tap('#generate')
    await page.locator('#generateDialog').waitFor({state:'hidden'})
    const ink = await page.evaluate(async()=>{
      const {reference,mask,sketch,prompt} = phoneTest.requests[2]
      const read = value => Imaging.decode(new Blob([Uint8Array.from(atob(value),c=>c.charCodeAt(0))]))
      const [a,b] = await Promise.all([read(reference),read(mask)])
      let ink = 0, outside = 0, colorful = 0
      for (let i=0;i<a.data.length;i+=4) {
        const value = a.data[i]
        if (value===0) {
          ink++
          if (!b.data[i]) outside++
        }
        if (a.data[i+1]!==value || a.data[i+2]!==value || ![0,255].includes(value) || a.data[i+3]!==255) colorful++
      }
      return {sketch,prompt,ink,outside,colorful,same:a.width===b.width && a.height===b.height}
    })
    assert.ok(ink.ink>0 && ink.same && ink.sketch)
    assert.equal(ink.prompt,'')
    assert.equal(ink.outside,0)
    assert.equal(ink.colorful,0)
    assert.equal(await page.evaluate(() => phoneTest.requests[2].selection.rectangular),false)
    assert.equal(await page.evaluate(() => phoneTest.requests[2].config.model),'studio-image')
    assert.deepEqual(await pixel(12,12),before[0])
    assert.deepEqual(await pixel(480,500),before[1])
    assert.deepEqual(await pixel(335,395),[255,0,170,255])
    assert.match(await page.innerText('#status'),/选区外 0/)
    const compare = await page.locator('#compare').boundingBox()
    await touch('touchStart',[[compare.x+15,compare.y+15]])
    assert.deepEqual(await pixel(335,395),before[2])
    await touch('touchEnd',[])
    await tap('#save')
    await page.waitForFunction(() => phoneTest.png && !document.querySelector('#busy').open)
    const bytes = Buffer.from(await page.evaluate(() => phoneTest.png),'base64')
    assert.equal(bytes.readUint32BE(16),960)
    assert.equal(bytes.readUint32BE(20),1000)
    assert.ok(await page.evaluate(() => phoneTest.parts>1))
    await tap('#continueEdit')
    assert.deepEqual(await pixel(335,395),[255,0,170,255])
    assert.ok(await page.isDisabled('#clear'))
    await tap('#backRound')
    await tap('#apiSettings')
    await page.locator('#apiDialog').waitFor()
    assert.equal(await page.inputValue('#apiBaseUrl'),endpoint)
    assert.equal(await page.inputValue('#apiModel'),'studio-image')
    assert.equal(await page.inputValue('#apiKey'),'')
    await tap('#toggleApiKey')
    await page.waitForFunction(()=>document.querySelector('#apiKey').type==='text')
    await page.evaluate(()=>window.dispatchEvent(new Event('blur')))
    assert.equal(await page.inputValue('#apiKey'),'')
    await page.fill('#apiBaseUrl','https://api.example.com/v1')
    await page.fill('#apiKey','test-only')
    await tap('#saveApi')
    await page.locator('#apiDialog').waitFor({state:'hidden'})
    await page.setInputFiles('#file',{name:'round.png',mimeType:'image/png',buffer:bytes})
    await page.locator('#name').filter({hasText:'round'}).waitFor()
    assert.deepEqual(await pixel(335,395),[255,0,170,255])
    await page.touchscreen.tap(...at(.5,.5))
    await tap('#redraw')
    assert.ok(await page.isHidden('#viewReference'))
    await upload('#addReference',reference)
    await page.locator('#viewReference').waitFor()
    await page.fill('#prompt','再次修改')
    await tap('#generate')
    await page.locator('#generateDialog').waitFor({state:'hidden'})
    assert.ok(await page.evaluate(()=>!!phoneTest.requests[3].reference && !phoneTest.requests[3].sketch))
    const alphas = await page.evaluate(async () => {
      const mask = new Image()
      mask.src = 'data:image/png;base64,'+phoneTest.requests[3].mask
      await mask.decode()
      const ctx = new OffscreenCanvas(mask.width,mask.height).getContext('2d')
      ctx.drawImage(mask,0,0)
      return [ctx.getImageData(0,0,1,1).data[3],ctx.getImageData(mask.width/2,mask.height/2,1,1).data[3]]
    })
    assert.deepEqual(alphas,[255,0])
    await tap('#apiSettings')
    await tap('#clearApi')
    await tap('#confirmClearApi')
    await page.locator('#apiDialog').waitFor({state:'hidden'})
    await tap('#apiSettings')
    await page.locator('#apiDialog').waitFor()
    await expectBlankApi()
    await tap('#cancelApi')
    for (const [width,height] of [[320,600],[812,375],[390,844]]) {
      await page.setViewportSize({width,height})
      await page.waitForFunction(()=>document.body.clientWidth===window.innerWidth)
      for (const selector of ['#save','#redraw','#continueEdit','#apiSettings']) {
        const rect = await page.locator(selector).boundingBox()
        assert.ok(rect && rect.x >= 0 && rect.y >= 0 && rect.x+rect.width <= width+1 && rect.y+rect.height <= height+1,selector)
      }
    }
    // Hardware back should close the foremost sheet before asking to exit.
    const back = () => page.evaluate(() => { void window.mobileBack() })
    await tap('#options')
    await back()
    await page.locator('#adjust').waitFor({state:'hidden'})
    await back()
    await page.locator('#confirm').waitFor()
    await tap('#negative')
    await page.locator('#confirm').waitFor({state:'hidden'})
    assert.ok(!await page.evaluate(() => phoneTest.exited))
    await back()
    await back()
    assert.ok(!await page.evaluate(() => phoneTest.exited))
    await back()
    await tap('#positive')
    await page.waitForFunction(() => phoneTest.exited)
    assert.deepEqual(errors,[])
    console.log('Mobile checks passed: touch masks, history, credentials, API protocols, references, sketches, cancel, protected pixels, PNG, rounds, layouts, back and unsaved edits.')
  } finally { await browser.close() }
}

run().catch(err => {console.error(err); process.exitCode=1})
