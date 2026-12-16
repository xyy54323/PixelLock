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

async function checkBlendHelp(page, back) {
  const sheet = page.locator('#adjust')
  const button = sheet.locator('button#blendHelp[aria-controls="blendHelpText"]')
  const note = sheet.locator('#blendHelpText')
  const sliders = () => Promise.all(['#feather','#opacity'].map(id => page.inputValue(id)))
  const status = await page.innerText('#status')
  await page.locator('#options').tap()
  await sheet.waitFor()
  assert.ok(await note.isHidden())
  const original = await sliders()
  await page.fill('#feather','17')
  await page.fill('#opacity','64')
  const geometry = () => page.evaluate(() => ['adjust','feather','opacity','done'].map(id => {
    const el = document.getElementById(id)
    return [el.offsetLeft,el.offsetTop,el.offsetWidth,el.offsetHeight,el.scrollHeight]
  }))
  const originalLayout = await geometry()
  await button.tap()
  await note.waitFor()
  assert.equal(await button.getAttribute('aria-expanded'),'true')
  const text = await note.innerText()
  assert.deepEqual(await note.locator('strong').allTextContents(),['向内羽化','不透明度'])
  assert.doesNotMatch(text,/小船|本地合成|保护区/)
  assert.equal(await note.evaluate(el => getComputedStyle(el).position),'fixed')
  assert.deepEqual(await geometry(),originalLayout)
  async function checkAnchor() {
    // Let the WebView's resize observer reposition the floating note after rotation.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const icon = await button.boundingBox()
    const bubble = await note.boundingBox()
    const arrow = await note.evaluate(el => parseFloat(el.style.getPropertyValue('--tip-center')))
    assert.ok(Math.abs(icon.x+icon.width/2 - bubble.x-arrow) < 1)
    assert.ok(Math.abs(icon.y-bubble.y-bubble.height-7) < 1)
  }
  await checkAnchor()
  await page.setViewportSize({width:812,height:375})
  await page.waitForFunction(() => document.querySelector('#stage').clientHeight===innerHeight)
  await checkAnchor()
  const wide = await geometry()
  await button.tap()
  assert.ok(await note.isHidden())
  assert.deepEqual(await geometry(),wide)
  await button.tap()
  await page.setViewportSize({width:390,height:844})
  await page.waitForFunction(() => document.querySelector('#stage').clientHeight<innerHeight)
  await checkAnchor()
  assert.deepEqual(await geometry(),originalLayout)
  assert.deepEqual(await sliders(),['17','64'])
  await button.tap()
  await note.waitFor({state:'hidden'})
  assert.ok(await sheet.isVisible())
  await button.tap()
  await note.waitFor()
  await back()
  await note.waitFor({state:'hidden'})
  assert.equal(await button.getAttribute('aria-expanded'),'false')
  assert.ok(await sheet.isVisible())
  assert.deepEqual(await sliders(),['17','64'])
  await back()
  await sheet.waitFor({state:'hidden'})
  assert.equal(await page.innerText('#status'),status)

  await page.locator('#options').tap()
  assert.ok(await note.isHidden())
  assert.deepEqual(await sliders(),['17','64'])
  await page.fill('#feather',original[0])
  await page.fill('#opacity',original[1])
  await page.locator('#done').tap()
}

async function checkLayout(page, width, height, selectors) {
  await page.setViewportSize({width,height})
  await page.waitForFunction(() => document.body.clientWidth===window.innerWidth)
  if (width > height) {
    assert.ok(await page.isHidden('.brand') && await page.isHidden('#name'))
    const stage = await page.locator('#stage').boundingBox()
    assert.equal(stage.y,0)
    assert.equal(stage.height,height)
    for (const selector of ['#open','#save','#fit','#undo','#redo','#redraw']) {
      assert.ok((await page.locator(selector).boundingBox()).x >= stage.width - 1)
    }
  } else {
    assert.ok(await page.isVisible('.brand') && await page.isVisible('#name'))
    assert.ok((await page.locator('footer').boundingBox()).height <= 152)
  }
  // Let the stage's ResizeObserver lay out the canvas before sampling its position.
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  for (const selector of selectors) {
    const rect = await page.locator(selector).boundingBox()
    assert.ok(rect && rect.x >= 0 && rect.y >= 0 && rect.x+rect.width <= width+1 && rect.y+rect.height <= height+1,
      selector+' must fit '+width+'×'+height)
  }
}

async function checkBoard(page, {tap,back,touch,line}) {
  const ink = (x,y) => page.locator('#mask').evaluate((canvas,[x,y]) =>
    [...canvas.getContext('2d').getImageData(x,y,1,1).data],[x,y])
  const red = [239,53,103,255], blue = [38,159,218,255]
  const board = '#boardTool[data-tool=board]'
  const mask = await ink(480,500)
  await tap(board)
  await page.locator('#boardPen').waitFor()
  assert.ok(await page.isVisible('#mask'))
  assert.equal(await page.getAttribute('#boardColor','type'),'color')
  assert.ok(await page.isDisabled('#undo'),'the board has its own undo history')
  const blank = await ink(336,500), hole = await ink(480,500), outside = await ink(144,500)
  const bounds = await page.locator('#image').boundingBox()
  const pen = (x,y) => [bounds.x+bounds.width*x,bounds.y+bounds.height*y]
  const zoom = await page.innerText('#zoom')
  const pinch = async () => {
    await touch('touchStart',[pen(.35,.5)])
    await touch('touchStart',[pen(.35,.5),pen(.65,.5)])
    await touch('touchMove',[pen(.15,.5),pen(.75,.5)])
    await touch('touchEnd',[])
  }
  await pinch()
  assert.notEqual(await page.innerText('#zoom'),zoom)
  assert.ok(await page.isDisabled('#undo'),'pinch zoom must cancel the initial pen dab')
  assert.deepEqual(await ink(336,500),blank)
  await tap('#fit')

  const picker = page.locator('#brushDialog')
  const brushes = {round:'圆笔',pencil:'铅笔',marker:'马克笔',spray:'喷笔'}
  const option = id => picker.locator('button[data-brush='+id+']')
  const chooseBrush = async id => {
    await tap('#boardPen')
    await option(id).tap()
    await picker.waitFor({state:'hidden'})
    assert.equal(await page.getAttribute('#boardPen','data-brush'),id)
    assert.equal(await page.getAttribute('#boardPen','aria-pressed'),'true')
    assert.equal(await page.getAttribute('#boardErase','aria-pressed'),'false')
  }
  assert.equal(await page.getAttribute('#boardPen','data-brush'),'round')
  await tap('#boardPen')
  await picker.waitFor()
  assert.equal(await picker.locator('button[data-brush]').count(),4)
  for (const [id,name] of Object.entries(brushes)) {
    const brush = option(id)
    assert.equal((await brush.innerText()).trim(),name)
    const preview = brush.locator('canvas')
    assert.ok(await preview.isVisible())
    assert.ok(await preview.evaluate(canvas => {
      const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height)
      return new Set(new Uint32Array(pixels.data.buffer)).size > 1
    }),name+' should have a nonblank preview')
  }
  await tap('#closeBrush')
  await picker.waitFor({state:'hidden'})
  assert.equal(await page.getAttribute('#boardPen','data-brush'),'round')
  const chip = page.locator('#boardPalette button[aria-pressed=false]').first()
  const preset = await chip.getAttribute('data-color')
  await chip.tap()
  assert.equal(await page.inputValue('#boardColor'),preset)
  await page.fill('#boardSize','22')
  await page.fill('#boardColor','#ef3567')
  const maskPixels = () => page.locator('#mask').evaluate(canvas => canvas.toDataURL())
  const clean = await maskPixels()
  await chooseBrush('spray')
  await line(pen(.1,.5),pen(.9,.5))
  const spray = await maskPixels()
  assert.ok(spray !== clean,'spray should leave visible ink')
  assert.deepEqual(await ink(480,500),hole)
  assert.deepEqual(await ink(144,500),outside)
  await tap('#undo')
  assert.ok(await maskPixels() === clean)
  await chooseBrush('round')
  await line(pen(.1,.5),pen(.9,.5))
  assert.ok(await maskPixels() !== spray,'switching brushes must change the actual stroke')
  assert.deepEqual(await ink(336,500),red)
  assert.deepEqual(await ink(480,500),hole)
  assert.deepEqual(await ink(144,500),outside)
  await tap('#undo')
  assert.deepEqual(await ink(336,500),blank)
  assert.ok(await page.isDisabled('#clear'))
  await tap('#redo')
  assert.deepEqual(await ink(336,500),red)
  await tap('#boardErase')
  await line(pen(.32,.5),pen(.38,.5))
  assert.deepEqual(await ink(336,500),blank)
  await tap('#undo')
  assert.deepEqual(await ink(336,500),red)
  await tap('#clear')
  assert.deepEqual(await ink(336,500),blank)
  await tap('#undo')
  assert.deepEqual(await ink(336,500),red)

  // Rotate a live drawing, edit in landscape, then return to portrait.
  const controls = ['#boardPen','#boardErase','#boardPalette','#boardColor','#boardSize','#inkLabel','#boardDone',
    '#undo','#redo','#clear','#redraw']
  await pinch()
  const portrait = await page.locator('#image').boundingBox()
  await checkLayout(page,812,375,controls)
  assert.equal(await page.innerText('#inkLabel'),'橡皮')
  await chooseBrush('marker')
  assert.equal(await page.innerText('#inkLabel'),brushes.marker)
  await tap('#inkLabel')
  for (const id of Object.keys(brushes)) await option(id).tap({trial:true})
  await tap('#closeBrush')
  await picker.waitFor({state:'hidden'})
  assert.equal(await page.getAttribute('#boardPen','data-brush'),'marker')
  assert.equal(await page.innerText('#inkLabel'),brushes.marker)
  await chooseBrush('round')
  assert.equal(await page.innerText('#inkLabel'),brushes.round)
  assert.deepEqual(await ink(336,500),red)
  await page.fill('#boardColor','#269fda')
  const wide = await page.locator('#image').boundingBox()
  const across = x => [wide.x+wide.width*x,wide.y+wide.height*.38]
  await line(across(.3),across(.7))
  assert.deepEqual(await ink(480,380),blue)
  await chooseBrush('pencil')
  assert.equal(await page.innerText('#inkLabel'),brushes.pencil)
  await checkLayout(page,390,844,controls)
  assert.equal(await page.getAttribute('#boardPen','data-brush'),'pencil')
  const restored = await page.locator('#image').boundingBox()
  for (const key of ['x','y','width','height']) {
    assert.ok(Math.abs(portrait[key]-restored[key])<1,'rotation should preserve zoom and position: '+key)
  }
  await tap('#fit')
  assert.deepEqual(await ink(480,380),blue)
  assert.deepEqual(await ink(336,500),red)
  await back()
  await page.locator('#boardDone').waitFor({state:'hidden'})
  assert.ok(await page.isHidden('#confirm'))
  assert.deepEqual(await ink(480,500),mask)
  await tap(board)
  assert.deepEqual(await ink(336,500),red)
  assert.deepEqual(await ink(480,380),blue)
  await checkLayout(page,320,600,controls)
  await chooseBrush('round')
  await tap('#boardDone')
  await checkLayout(page,390,844,[board])
  assert.deepEqual(await ink(480,500),mask)

  // Drawing persists between submissions, even if this attachment was removed.
  await tap(board)
  await tap('#redraw')
  await page.locator('#disclosure').filter({hasText:'草稿'}).waitFor()
  assert.equal(await page.locator('#drawSketch').count(),0)
  const preview = () => page.locator('#sendReference').evaluate(canvas => canvas.toDataURL())
  const drawing = await preview()
  await tap('#removeReference')
  assert.ok(await page.isHidden('#sendReference'))
  assert.ok(await page.isDisabled('#generate'))
  await tap('#closeGenerate')
  if (await page.isVisible('#boardDone')) await tap('#boardDone')
  await tap('#redraw')
  await page.locator('#disclosure').filter({hasText:'草稿'}).waitFor()
  assert.equal(await preview(),drawing)
}

async function withPhone(check) {
  const executablePath = process.env.PIXELLOCK_CHROMIUM || [
    chromium.executablePath(),
    ...[process.env['ProgramFiles(x86)'],process.env.ProgramFiles].filter(Boolean)
      .map(dir=>path.join(dir,'Microsoft','Edge','Application','msedge.exe'))
  ].find(f => fs.existsSync(f))
  const browser = await chromium.launch({executablePath,headless:true})
  try {
    const page = await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:390,height:844}})
    const errors = []
    page.setDefaultTimeout(8000)
    page.on('pageerror',err => errors.push(err.message))
    await page.addInitScript(fakeAndroid)
    await page.route('**/*',route => {
      const url = new URL(route.request().url())
      if (url.origin !== origin || !/^\/(mobile|js|assets)\/[\w.-]+$/.test(url.pathname)) {
        errors.push('Unrecognized resource: '+url.origin)
        return route.abort()
      }
      const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'"
      return route.fulfill({path:path.resolve(assets,'.'+url.pathname),headers:{'Content-Security-Policy':csp}})
    })
    await page.goto(origin+'/mobile/index.html')
    await page.locator('#name:not(:empty)').waitFor()
    const tap = selector => page.locator(selector).tap()
    const back = () => page.evaluate(() => { void window.mobileBack() })
    const screen = await page.context().newCDPSession(page)
    const touch = (type,points) => screen.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([x,y],id)=>({x,y,id}))})
    const line = async (a,b,steps = 1) => {
      await touch('touchStart',[a])
      for (let i=1; i<=steps; i++) await touch('touchMove',[a.map((v,j) => v+(b[j]-v)*i/steps)])
      await touch('touchEnd',[])
    }
    const coordinates = async () => {
      const stage = await page.locator('#image').boundingBox()
      return (x,y) => [stage.x+stage.width*x,stage.y+stage.height*y]
    }
    const pixel = (x,y) => page.evaluate(([x,y]) => [...document.querySelector('#image').getContext('2d').getImageData(x,y,1,1).data],[x,y])
    await check(page,{tap,back,touch,line,coordinates,pixel})
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
}

async function run() {
  fs.mkdirSync(output,{recursive:true})
  await withPhone(async (page,{tap,back,touch,line,coordinates,pixel}) => {
    const at = await coordinates()
    const size = await page.innerText('#zoom')
    await page.screenshot({path:path.join(output,'android-home.png')})
    if (await page.isEnabled('#boardTool')) await tap('#boardTool')
    assert.ok(await page.isHidden('#boardPen'),'the board requires a selection')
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
    await checkBlendHelp(page, back)
    assert.deepEqual(await selection(),shown,'blend help must leave the rectangle and mask intact')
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
    assert.ok(await page.isDisabled('#replaceReference'))
    assert.ok(await page.isDisabled('#removeReference'))
    assert.equal(await page.evaluate(()=>phoneTest.requests[1].prompt),'')
    assert.deepEqual(await page.evaluate(async()=>{
      const src = phoneTest.requests[1]
      const photo = await Imaging.decode(new Blob([Uint8Array.from(atob(src.reference),c=>c.charCodeAt(0))]))
      return [src.sketch===undefined,photo.width,photo.height,...photo.data.slice(0,4),...photo.data.slice(-4)]
    }),[true,1536,768,255,153,0,255,0,0,0,0])
    await tap('#stop')
    await page.locator('#progress').filter({hasText:'已取消'}).waitFor()
    await tap('#closeGenerate')
    await checkBoard(page,{tap,back,touch,line})
    assert.deepEqual(await pixel(335,395),before[2])
    await upload('#replaceReference',{name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('not an image')})
    await page.locator('#generationError').filter({hasText:'已保留'}).waitFor()
    assert.match(await page.innerText('#referenceLabel'),/草稿/)
    assert.equal(await page.evaluate(()=>phoneTest.requests.length),2)
    await page.evaluate(() => { phoneTest.mode='success' })
    await tap('#generate')
    await page.locator('#generateDialog').waitFor({state:'hidden'})
    const ink = await page.evaluate(async()=>{
      const {reference,mask,sketch,prompt} = phoneTest.requests[2]
      const read = value => Imaging.decode(new Blob([Uint8Array.from(atob(value),c=>c.charCodeAt(0))]))
      const [a,b] = await Promise.all([read(reference),read(mask)])
      let red = 0, blue = 0, outside = 0, unexpected = 0
      for (let i=0;i<a.data.length;i+=4) {
        const r = a.data[i], g = a.data[i+1], bChannel = a.data[i+2]
        if (a.data[i+3] !== 255) unexpected++
        if (r === 239 && g === 53 && bChannel === 103) red++
        else if (r === 38 && g === 159 && bChannel === 218) blue++
        else if (r === g && g === bChannel) continue
        else unexpected++
        if (!b.data[i]) outside++
      }
      return {sketch,prompt,red,blue,outside,unexpected,same:a.width===b.width && a.height===b.height}
    })
    assert.ok(ink.red>0 && ink.blue>0 && ink.same && ink.sketch)
    assert.equal(ink.prompt,'')
    assert.equal(ink.outside,0)
    assert.equal(ink.unexpected,0)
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
    await require('./mobile-api-layout.cjs')(page)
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
    assert.deepEqual(await pixel(336,500),[255,0,170,255],'export must not include the red guide stroke')
    assert.deepEqual(await pixel(480,380),[255,0,170,255],'export must not include the blue guide stroke')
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
      await checkLayout(page,width,height,['#save','#redraw','#continueEdit','#apiSettings','#boardTool'])
    }
    // Hardware back should close the foremost sheet before asking to exit.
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
  })
  console.log('Mobile checks passed: touch masks, blend help, history, credentials, API protocols, references, color board, rotation, cancel, protected pixels, PNG, rounds, layouts, back and unsaved edits.')
}

module.exports = {withPhone}
if (require.main === module) run().catch(err => {console.error(err); process.exitCode=1})
