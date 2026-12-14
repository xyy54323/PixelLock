// Exercise the real renderer, worker, native IPC and PNG writer. Only the
// destination chooser is stubbed, so an unattended run never overwrites a photo.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { _electron: electron } = require('playwright-core')
const ImagePng = require('../js/png.js')
const output = path.resolve('test-output')

async function fixture(changed) {
  const width = 320, height = 200
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const a = changed ? x-9 : x, b = changed ? y-4 : y
    const k = (y * width + x) * 4
    const u = Math.floor(a/5), v = Math.floor(b/5)
    data[k] = (u*19 + v*71 + u*v*7) & 255
    data[k+1] = (u*53 ^ v*17) & 255
    data[k+2] = (u*u+v*v) & 255
    data[k+3] = 255
    if (changed && a >= 110 && a < 210 && b >= 70 && b < 130) data.set([255,60,0,255], k)
  }
  // Include RGBA values that would not survive a premultiplied canvas round trip.
  if (!changed) data.set([43,29,88,0, 244,3,16,42])
  return Buffer.from(await (await ImagePng.encode({ width, height, data })).arrayBuffer())
}

async function checkBrush(page) {
  const box = await page.locator('#image').boundingBox()
  const x = Math.round(box.x + box.width * .32), y = Math.round(box.y + box.height * .44)
  const stamp = page.locator('#footprint'), cursor = page.locator('#cursor')
  const press = key => page.keyboard.press(key)
  const maskVisible = async expected => {
    assert.equal(await page.isVisible('#mask'),expected)
    assert.equal(await page.getAttribute('#overlay','aria-pressed'),String(expected))
  }
  const state = () => page.evaluate(() => ['dirty','area','protected','changed','undo','redo'].map(id => {
    const node = document.getElementById(id)
    return [node.textContent,node.hidden,node.disabled]
  }))
  const before = await state()
  await page.mouse.move(x,y)
  assert.equal(await stamp.isVisible(),true)
  const width = (await cursor.boundingBox()).width
  assert.ok(Math.abs(width - box.width / 16) < .1)
  await press(']')
  assert.ok((await cursor.boundingBox()).width > width)
  await page.mouse.wheel(0,-200)
  await page.waitForFunction(w => document.querySelector('#cursor').getBoundingClientRect().width > w * 1.3,width)
  assert.equal(await stamp.isVisible(),true)
  await press('Control+0')
  for (const [key,tool] of [['p','protect'],['e','erase'],['b','edit']]) {
    await press(key)
    assert.equal(await cursor.getAttribute('data-tool'),tool)
    assert.equal(await stamp.isVisible(),true)
  }
  await maskVisible(true)
  for (const key of ['Space','\\']) {
    await page.keyboard.down(key)
    assert.equal(await cursor.isVisible(),false)
    assert.equal(await stamp.isVisible(),false)
    await page.keyboard.up(key)
    assert.equal(await stamp.isVisible(),true)
  }
  for (const key of ['h','r','1','4','5']) {
    await press(key)
    assert.equal(await stamp.isVisible(),false)
    await press('b')
    assert.equal(await stamp.isVisible(),true)
  }
  await press('m')
  await maskVisible(false)
  assert.deepEqual(await state(),before)

  // Compare the actual pixels of a cropped preview with the released stroke.
  const paint = async (x,y,size) => {
    await page.mouse.move(x,y)
    await page.locator('#size').evaluate((node,size) => {
      node.value = size
      node.dispatchEvent(new Event('input'))
    },size)
    const preview = await stamp.evaluate(node => {
      const zoom = parseFloat(node.parentElement.style.width) / document.querySelector('#image').width
      const left = Math.round(parseFloat(node.style.left) / zoom)
      const top = Math.round(parseFloat(node.style.top) / zoom)
      const {width,height} = node
      const data = node.getContext('2d').getImageData(0,0,width,height).data
      return {left,top,width,height,alpha:[...data.filter((_,i)=>i%4===3)].map(Boolean)}
    })
    assert.ok(preview.alpha.some(Boolean))
    if (size === 1) assert.equal(preview.alpha.filter(Boolean).length,1)
    await page.mouse.down()
    assert.equal(await stamp.isVisible(),false)
    await maskVisible(true)
    await page.mouse.up()
    await maskVisible(true)
    assert.equal(await stamp.isVisible(),true)
    const same = await page.locator('#mask').evaluate((node,{left,top,width,height,alpha}) => {
      const data = node.getContext('2d').getImageData(left,top,width,height).data
      return alpha.every((on,i)=>on===!!data[i*4+3])
    },preview)
    assert.ok(same,'visible pixels must match the preview')
    await press('Control+z')
  }
  await paint(Math.ceil(box.x),Math.ceil(box.y),39)
  await paint(x,y,1)
  await press('p')
  await page.mouse.click(x,y)
  await press('b')
  assert.equal(await stamp.evaluate(n=>n.getContext('2d').getImageData(0,0,n.width,n.height).data.some(Boolean)),false)
  await press('Control+z')
  await page.mouse.move(0,0)
  assert.equal(await stamp.isVisible(),false)
  await page.locator('#example').click()
  await page.locator('#confirm [value=replace]').click()
  await page.waitForFunction(() => !document.body.classList.contains('busy'))
}

async function checkBlendHelp(page) {
  const button = page.locator('button#blendHelp[aria-controls="blendHelpText"]')
  const note = page.locator('#blendHelpText')
  const away = page.locator('#dimensions')
  const state = () => page.evaluate(() => ({
    sliders: ['feather','opacity'].map(id => document.getElementById(id).value),
    stats: ['area','protected','changed','outside'].map(id => document.getElementById(id).textContent),
    history: ['undo','redo'].map(id => document.getElementById(id).disabled),
    maskHidden: document.getElementById('mask').hidden,
    saved: document.getElementById('dirty').hidden
  }))
  const before = await state()
  assert.ok(await note.isHidden())
  assert.equal(await button.getAttribute('aria-expanded'),'false')
  await button.hover()
  await note.waitFor()
  assert.equal(await button.getAttribute('aria-expanded'),'true')
  const text = await note.innerText()
  assert.deepEqual(await note.locator('strong').allTextContents(),['向内羽化','不透明度'])
  assert.doesNotMatch(text,/小船|本地合成|保护区/)
  assert.equal(await note.evaluate(el => getComputedStyle(el).position),'fixed')
  await away.hover()
  await note.waitFor({state:'hidden'})

  // Clicking a hover preview pins it until a second click, Escape or an outside click.
  await button.click()
  await away.hover()
  assert.ok(await note.isVisible())
  assert.deepEqual(await state(), before)
  await button.click()
  await note.waitFor({state:'hidden'})
  await button.click()
  await note.waitFor()
  await page.keyboard.press('Escape')
  await note.waitFor({state:'hidden'})
  await button.click()
  await note.waitFor()
  await away.click()
  await note.waitFor({state:'hidden'})
  assert.equal(await button.getAttribute('aria-expanded'),'false')
  assert.deepEqual(await state(), before)
}

async function exercise(page, target) {
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  const click = selector => page.locator(selector).click()
  const text = selector => page.locator(selector).innerText()
  const idle = () => page.waitForFunction(() => !document.body.classList.contains('busy'))
  const upload = async (id, name, buffer) => {
    const pick = page.waitForEvent('filechooser')
    await click(id)
    await (await pick).setFiles({name, mimeType:'image/png', buffer})
    await idle()
  }
  const stroke = async (x0,y0,x1,y1) => {
    const box = await page.locator('#image').boundingBox()
    const pos = (x,y) => [box.x + box.width*x, box.y + box.height*y]
    await page.mouse.move(...pos(x0,y0))
    await page.mouse.down()
    await page.mouse.move(...pos(x1,y1), {steps:4})
    await page.mouse.up()
  }
  await page.locator('#changed:not(:empty)').waitFor()
  await checkBrush(page)
  assert.equal(await text('#outside'), '0 像素')
  assert.equal(await text('#changed'), '35,586 像素')
  await click('[data-view=split]')
  await stroke(.5,.4,.7,.4)
  const split = await page.locator('#splitLine').evaluate(e => parseFloat(e.style.left))
  assert.ok(Math.abs(split-70)<1)
  await click('[data-view=diff]')
  await click('[data-view=result]')
  await click('#align')
  await idle()
  assert.match(await text('#alignInfo'), /-26 px .* -12 px/)
  await click('#clear')
  assert.equal(await text('#changed'), '0 像素')
  await click('#undo')
  assert.equal(await text('#changed'), '35,586 像素')
  await click('#redo')
  await click('[data-tool=rect]')
  await stroke(.38,.1,.65,.7)
  assert.equal(await page.isVisible('#mask'), true)
  assert.notEqual(await text('#changed'), '0 像素')
  await click('[data-tool=erase]')
  await stroke(.52,.25,.52,.65)
  await click('#undo')
  await click('#adjust')
  await click('#ghost')
  await click('#reset')
  await click('#adjust')
  await click('#example')
  await click('#confirm [value=replace]')
  await idle()

  await upload('#open','原始.png', await fixture(false))
  assert.equal(await text('#dimensions'), '320 × 200 px')
  assert.equal(await page.locator('#export').isDisabled(), true)
  await upload('#candidate','生成.png', await fixture(true))
  assert.match(await text('#alignInfo'), /-9 px .* -4 px/)
  await click('[data-tool=rect]')
  await stroke(.25,.2,.75,.8)
  assert.equal(await text('#changed'), '6,000 像素')
  await click('[data-tool=protect]')
  await stroke(.5,.45,.5,.55)
  const changes = Number((await text('#changed')).replace(/\D/g,''))
  assert.ok(changes > 0 && changes < 6000)
  await page.keyboard.press('Control+z')
  assert.equal(await text('#changed'), '6,000 像素')
  await page.keyboard.press('Control+Shift+z')
  await click('[data-view=diff]')
  await click('#export')
  await idle()
  assert.match(await text('#toast'), /已导出/)
  const bytes = await fs.readFile(target)
  assert.equal(bytes.readUInt32BE(16),320)
  assert.equal(bytes.readUInt32BE(20),200)
  const roundtrip = await page.evaluate(async encoded => {
    const file = new File([Uint8Array.from(atob(encoded), c => c.charCodeAt(0))],'saved.png',{type:'image/png'})
    const {data} = await Imaging.decode(file)
    const pixel = (x,y) => Array.from(data.slice((y*320+x)*4,(y*320+x+1)*4))
    return [pixel(0,0),pixel(1,0),pixel(160,100),pixel(120,100)]
  }, bytes.toString('base64'))
  assert.deepEqual(roundtrip,[[43,29,88,0],[244,3,16,42],[(32*19+20*71+32*20*7)&255,(32*53^20*17)&255,(32*32+20*20)&255,255],[255,60,0,255]])

  // Continue from the difference view. A direct export must preserve even
  // invisible RGB bytes and the protected area of the previous composite.
  await page.keyboard.press('Control+1')
  const zoom = await text('#percent')
  await page.keyboard.press('Control+Enter')
  await idle()
  assert.equal(await text('#sample'),'第 2 轮')
  assert.equal(await text('#percent'),zoom)
  assert.ok(await page.isDisabled('#continueEdit'))
  assert.ok(await page.isEnabled('#export'))
  assert.ok(await page.isHidden('#dirty'))
  await click('#export')
  await idle()
  assert.match(await text('#toast'),/已导出/)
  assert.ok((await fs.readFile(target)).equals(bytes))

  // Apply a second local candidate with a pending slider change and keep
  // the final blend, including pixels carried over from the first round.
  await upload('#candidate','第二次.png',await fixture(false))
  await click('[data-tool=rect]')
  await stroke(.32,.36,.44,.64)
  await page.evaluate(() => {
    const opacity = document.getElementById('opacity')
    opacity.value = 50
    opacity.dispatchEvent(new Event('input'))
    document.getElementById('continueEdit').click()
  })
  await idle()
  assert.equal(await text('#sample'),'第 3 轮')
  const result = await page.locator('#image').evaluate(canvas => {
    const rgb = x => [...canvas.getContext('2d').getImageData(x,100,1,1).data]
    return [rgb(120),rgb(195)]
  })
  const old = [(24*19+20*71+24*20*7)&255,(24*53^20*17)&255,(24*24+20*20)&255,255]
  assert.deepEqual(result,[old.map((v,i)=>Math.round((v+roundtrip[3][i])/2)),roundtrip[3]])
  await click('#backRound')
  await idle()
  assert.equal(await text('#sample'),'第 2 轮')
  assert.equal(await page.inputValue('#opacity'),'50')
  await checkBlendHelp(page)
  assert.equal(await text('#candidate small'),'第二次.png')
  assert.ok(await page.isHidden('#backRound'))
  assert.equal(await text('#outside'),'0 像素')
  await click('#example')
  await click('#confirm [value=replace]')
  await page.waitForFunction(() => document.getElementById('sample').textContent === '示例')
  await idle()
  assert.equal(await text('#sample'),'示例')
  assert.ok(await page.isHidden('#backRound'))
  assert.deepEqual(errors,[])
  console.log('Desktop checks passed: brush preview, blend help, masks, alignment, comparison, history, RGBA export and three editing rounds.')
}

async function run() {
  await fs.mkdir(output, { recursive:true })
  const target = path.join(output,'roundtrip.png')
  const app = await electron.launch({
    executablePath:process.env.ELECTRON_OVERRIDE_DIST_PATH
      ? path.join(process.env.ELECTRON_OVERRIDE_DIST_PATH,'electron.exe') : require('electron'),
    args:['.'], env:{ ...process.env, PIXELLOCK_TEST:'hidden' }, timeout:20000
  })
  try {
    await app.evaluate(({dialog}, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled:false, filePath })
      dialog.showMessageBoxSync = () => 1
    }, target)
    const page = await app.firstWindow({timeout:18000})
    await exercise(page,target)
  } finally {
    await app.close()
  }
}
run().catch(err => { console.error(err); process.exitCode = 1 })
