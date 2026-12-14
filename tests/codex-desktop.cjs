// Run the actual renderer, IPC bridge, image decoder and alignment worker.
// Generation is simulated entirely in memory, with no CLI, account or network.
'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { _electron: electron } = require('playwright-core')

const root = path.resolve(__dirname, '..')
const prompt = '将灯塔的蓝色条纹改成亮紫色，保留窗户'
const failure = '模拟生成失败，请稍后重试'

async function installMock(app) {
  await app.evaluate(({ ipcMain, nativeImage, session, dialog }, failure) => {
    const test = globalThis.codexTest = {
      mode: 'blocked', calls: [], external: [], cancels: 0, pending: null
    }
    dialog.showMessageBoxSync = () => 1
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      (request, callback) => {
        test.external.push(request.url)
        callback({ cancel: true })
      }
    )
    for (const channel of ['codex:status', 'codex:generate', 'generation:cancel']) {
      ipcMain.removeHandler(channel)
    }
    ipcMain.handle('codex:status', () => ({ ok: true }))
    ipcMain.handle('generation:cancel', () => {
      test.cancels++
      test.pending?.({ ok: false, canceled: true })
      test.pending = null
      return true
    })
    ipcMain.handle('codex:generate', async (_event, { prompt, image, mask, reference, sketch }) => {
      const png = bytes => bytes instanceof Uint8Array &&
        Buffer.from(bytes.subarray(0, 8)).toString('hex') === '89504e470d0a1a0a'
      const call = { prompt, mode: test.mode, valid: png(image) && png(mask) }
      if (reference) {
        const ref = nativeImage.createFromBuffer(Buffer.from(reference))
        const guide = nativeImage.createFromBuffer(Buffer.from(mask))
        call.sketch = sketch
        call.reference = ref.getSize()
        call.referenceMaskSize = guide.getSize()
        // Native bitmap order on Windows is BGRA. Every pixel must be either
        // a user-selected pen color inside the mask or the uniform paper.
        const data = ref.toBitmap(), labels = guide.toBitmap()
        const paper = data.readUInt32LE(0)
        call.red = call.blue = call.outside = call.unexpected = 0
        for (let i = 0; i < data.length; i += 4) {
          const color = data.readUInt32LE(i)
          if (color === paper) continue
          if (labels[i] !== 255) call.outside++
          if (color === 0xffef3567) call.red++
          else if (color === 0xff269fda) call.blue++
          else call.unexpected++
        }
      }
      test.calls.push(call)
      if (test.mode === 'cancel') return new Promise(resolve => { test.pending = resolve })
      const nextRound = test.mode === 'nextRound'
      if (!call.valid || !['success','nextRound','cast'].includes(test.mode)) return { ok: false, error: failure }

      const photo = nativeImage.createFromBuffer(Buffer.from(image))
      const stencil = nativeImage.createFromBuffer(Buffer.from(mask))
      call.photo = photo.getSize()
      call.mask = stencil.getSize()
      const { width, height } = call.photo
      const bytes = photo.toBitmap(), labels = stencil.toBitmap()
      if (test.mode === 'cast') {
        // A constant cool bias in both the result and its reference border.
        for (let i=0; i<bytes.length; i+=4) {
          bytes[i] = Math.min(255,bytes[i]+7)
          bytes[i+1] = Math.min(255,bytes[i+1]+4)
          bytes[i+2] = Math.max(0,bytes[i+2]-13)
        }
        const generated = nativeImage.createFromBitmap(bytes, {width,height})
        return {ok:true,image:new Uint8Array(generated.toPNG())}
      }
      call.white = 0
      call.invalid = 0
      // Windows nativeImage stores BGRA. The sample is blue in the original
      // crop and purple in the smaller crop sent after continuing the edit.
      const stripe = 4 * (nextRound ? 112 * width + 217 : 320 * width + 275)
      call.stripe = [bytes[stripe + 2], bytes[stripe + 1], bytes[stripe]]
      const label = (x, y) => labels[4 * (y * width + x)]
      call.labels = nextRound ? [label(217, 112), label(192, 192)] :
        [label(25, 320), label(275, 320), label(250, 400)]
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4, v = labels[i]
        if ((v !== 0 && v !== 255) || labels[i+1] !== v || labels[i+2] !== v || labels[i+3] !== 255) {
          call.invalid++
        }
        if (v === 255) call.white++
        // Deliberately ignore the mask in two places: the sky in the crop's
        // margin and the protected center. Neither may reach the final image.
        if (v || (x < 44 && y < 80) || (Math.abs(x-250) < 18 && Math.abs(y-400) < 18)) {
          bytes[i] = nextRound ? 166 : 228
          bytes[i+1] = nextRound ? 218 : 32
          bytes[i+2] = nextRound ? 12 : 174
          bytes[i+3] = 255
        }
      }
      const generated = nativeImage.createFromBitmap(bytes, { width, height })
      return { ok: true, image: new Uint8Array(generated.toPNG()) }
    })
  }, failure)
}

async function exercise(app, page) {
  const click = selector => page.locator(selector).click()
  const text = selector => page.locator(selector).innerText()
  const idle = () => page.waitForFunction(() => !document.body.classList.contains('busy'))
  const dialog = page.locator('dialog#generateDialog')
  const mock = () => app.evaluate(() => {
    const { calls, cancels, external, pending } = globalThis.codexTest
    return { calls, cancels, external, pending: !!pending }
  })
  const start = async (mode, description = prompt) => {
    const count = (await mock()).calls.length
    await app.evaluate((_electron, mode) => { globalThis.codexTest.mode = mode }, mode)
    await click('#codex')
    await dialog.waitFor()
    await page.fill('#prompt', description)
    assert.equal((await mock()).calls.length, count, 'opening or typing must not generate')
    await click('#generate')
  }
  const snapshot = () => page.evaluate(async () => {
    const canvas = document.querySelector('#image')
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    return {
      digest: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', pixels))),
      changed: document.querySelector('#changed').textContent,
      outside: document.querySelector('#outside').textContent,
      area: document.querySelector('#area').textContent,
      protected: document.querySelector('#protected').textContent,
      name: document.querySelector('#candidate small').textContent,
      offsets: ['dx', 'dy', 'scale', 'angle'].map(id => document.getElementById(id).value)
    }
  })
  assert.equal(await text('#changed'), '35,586 像素')
  await click('#clear')
  if (await page.isEnabled('#codex')) {
    await click('#codex')
    if (await dialog.isVisible()) {
      await page.fill('#prompt', prompt)
      if (await page.isEnabled('#generate')) await click('#generate')
      await click('#closeGeneration')
    }
  }
  await click('#undo')
  assert.equal((await mock()).calls.length, 0, 'empty selection must not reach IPC')
  assert.equal(await text('#changed'), '35,586 像素')

  // Protect a small part inside the lighthouse selection. Both the outgoing
  // mask and the local compositor must respect the hole independently.
  await click('[data-tool=protect]')
  const box = await page.locator('#image').boundingBox()
  await page.mouse.click(box.x + box.width * 827 / 1600, box.y + box.height * .4)
  assert.notEqual(await text('#protected'), '0%')
  const before = await snapshot()
  await click('#codex')
  await dialog.waitFor()
  await page.locator('#codexStatus.ready').waitFor()
  assert.equal(await text('#cropSize'), '500 × 1000')
  await page.fill('#prompt', '   ')
  assert.equal(await page.isDisabled('#generate'), true)
  await page.fill('#prompt', prompt)
  await page.press('#prompt', 'Enter')
  await click('#closeGeneration')
  assert.equal((await mock()).calls.length, 0)

  await start('error')
  await page.locator('#generationError').filter({ hasText: failure }).waitFor()
  await click('#closeGeneration')
  assert.deepEqual(await snapshot(), before, 'failure changed the previous result')

  await start('cancel')
  const deadline = Date.now() + 10000
  while (!(await mock()).pending) {
    if (Date.now() >= deadline) {
      const state = await mock()
      const message = await text('#generationProgress')
      const failure = await page.locator('#generationError').textContent()
      assert.fail('generation did not reach mock IPC ' + JSON.stringify({ state, message, failure }))
    }
    await delay(25)
  }
  await click('#cancelGeneration')
  await page.locator('#generationProgress').filter({ hasText: '已取消' }).waitFor()
  await click('#closeGeneration')
  assert.equal((await mock()).cancels, 1)
  assert.deepEqual(await snapshot(), before, 'cancellation changed the previous result')

  await click('[data-view=base]')
  const original = await page.locator('#image').evaluate(canvas =>
    Array.from(canvas.getContext('2d').getImageData(852, 320, 1, 1).data.slice(0, 3)))
  await start('success')
  await dialog.waitFor({ state: 'hidden' })
  await page.locator('#previousCandidate').waitFor()
  assert.equal(await page.getAttribute('[data-view=result]', 'aria-pressed'), 'true')
  assert.equal(await page.isChecked('#preserveTone'), false, 'do not blend original silhouettes into a new fill')
  await click('#preserveTone')
  await click('#blendReset')
  assert.equal(await page.isChecked('#preserveTone'), false)
  const { calls, external } = await mock()
  assert.deepEqual(external, [])
  assert.deepEqual(calls.map(c => c.mode), ['error', 'cancel', 'success'])
  assert.ok(calls.every(c => c.valid && c.prompt === prompt))
  const sent = calls.at(-1)
  // Demo selection x=662..992, y=16..746. The crop adds context to either
  // side and clamps to the canvas vertically. Its origin is (577, 0).
  assert.deepEqual(sent.photo, { width: 500, height: 1000 })
  assert.deepEqual(sent.mask, sent.photo)
  assert.deepEqual(sent.stripe, original)
  assert.deepEqual(sent.labels, [0, 255, 0])
  assert.equal(sent.invalid, 0)
  assert.ok(sent.white > 230000 && sent.white < 235000)
  const stats = await page.evaluate(() => {
    const { base, edit } = ImageDemo.create()
    const result = document.querySelector('#image').getContext('2d').getImageData(0, 0, 1600, 1000)
    const a = new Uint32Array(base.data.buffer), b = new Uint32Array(result.data.buffer)
    let outside = 0, changed = 0
    for (let p = 0; p < a.length; p++) {
      if (a[p] === b[p]) continue
      changed++
      const x = p % 1600, y = Math.floor(p / 1600)
      if (!edit[p] || (x-827)**2 + (y-400)**2 < 40**2) outside++
    }
    const offset = (320 * 1600 + 852) * 4
    return { changed, outside, stripe: Array.from(result.data.slice(offset, offset + 4)) }
  })
  assert.deepEqual(stats.stripe, [174, 32, 228, 255])
  assert.ok(stats.changed > .95 * sent.white && stats.changed <= sent.white)
  assert.equal(stats.outside, 0)
  assert.equal(await text('#outside'), '0 像素')
  assert.equal(await text('#changed'), stats.changed.toLocaleString('zh-CN') + ' 像素')
  const first = await snapshot()
  await click('#previousCandidate')
  assert.deepEqual(await snapshot(), before, 'restoring the previous candidate lost edits or alignment')
  await click('#previousCandidate')
  assert.deepEqual(await snapshot(), first)

  // Start another round using the full-resolution composited pixels. The
  // mock candidate itself contains deliberate corruption outside the mask.
  const advance = async () => {
    await click('#continueEdit')
    await idle()
    await page.locator('#backRound').waitFor()
    assert.deepEqual((await snapshot()).digest, first.digest)
    assert.equal(await text('#dimensions'), '1600 × 1000 px')
    assert.equal(await text('#area'), '0%')
    assert.equal(await text('#protected'), '0%')
    assert.equal(await text('#changed'), '0 像素')
    assert.ok(await page.isVisible('#dirty'))
    assert.ok(await page.isEnabled('#export'))
    assert.ok(await page.isDisabled('#codex'))
    assert.ok(await page.isDisabled('#undo'))
    assert.ok(await page.isDisabled('[data-view=candidate]'))
    assert.ok(await page.isHidden('#previousCandidate'))
  }
  await advance()
  await click('#backRound')
  await idle()
  await page.locator('#previousCandidate').waitFor()
  assert.deepEqual(await snapshot(), first)
  await click('#undo')
  assert.equal(await text('#protected'), '0%')
  await click('#redo')
  assert.deepEqual(await snapshot(), first)

  // The active preview must not become the input in place of the composite.
  await click('[data-view=base]')
  await advance()
  await click('button[data-tool=edit]')
  const nextBox = await page.locator('#image').boundingBox()
  await page.mouse.click(nextBox.x + nextBox.width * 827 / 1600, nextBox.y + nextBox.height * .4)
  const nextPrompt = '把刚才保留的圆形区域改为青色'
  await start('nextRound', nextPrompt)
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await page.isChecked('#preserveTone'), false)
  const again = await mock()
  assert.deepEqual(again.external, [])
  assert.equal(again.calls.length, 4)
  const next = again.calls.at(-1)
  assert.equal(next.prompt, nextPrompt)
  assert.deepEqual(next.photo, { width: 384, height: 384 })
  assert.deepEqual(next.mask, next.photo)
  assert.equal(next.invalid, 0)
  assert.deepEqual(next.stripe, stats.stripe.slice(0, 3))
  assert.deepEqual(next.labels, [0, 255], 'second selection must ignore both old masks')
  const samples = await page.locator('#image').evaluate(canvas => {
    const rgb = (x, y) => Array.from(canvas.getContext('2d').getImageData(x, y, 1, 1).data.slice(0, 3))
    return [rgb(852, 320), rgb(827, 400)]
  })
  assert.deepEqual(samples, [[174, 32, 228], [12, 218, 166]])
  assert.equal(await text('#outside'), '0 像素')
  const second = await snapshot()
  await click('#backRound')
  await click('#confirm [value=cancel]')
  await idle()
  assert.deepEqual(await snapshot(), second)
  await click('#backRound')
  await click('#confirm [value=replace]')
  await page.locator('#backRound').waitFor({ state: 'hidden' })
  await idle()
  await click('[data-view=result]')
  assert.deepEqual(await snapshot(), first)

  // The editable reference stays raw, while the composite receives the
  // correction once, including after changing candidates and re-aligning.
  await click('#clear')
  await click('button[data-tool=edit]')
  await page.mouse.click(box.x + box.width * 145 / 1600, box.y + box.height * .85)
  const water = () => page.locator('#image').evaluate(canvas =>
    [...canvas.getContext('2d').getImageData(145,850,1,1).data])
  await click('[data-view=base]')
  const reference = await water()
  await start('cast','延续周围的水纹')
  await dialog.waitFor({state:'hidden'})
  assert.match(await text('#alignInfo'),/已校色/)
  assert.deepEqual(await water(),reference)
  assert.equal(await text('#outside'),'0 像素')
  await click('[data-view=candidate]')
  assert.deepEqual(await water(),[reference[0]-13,reference[1]+4,reference[2]+7,255])
  await click('[data-view=result]')
  const corrected = await snapshot()
  await click('#previousCandidate')
  await click('#previousCandidate')
  assert.deepEqual(await snapshot(),corrected)
  await click('#adjust')
  await click('#reset')
  assert.deepEqual(await water(),reference)

  // Draw on the current image, crossing both selection edges and a protected
  // hole in the middle of the water. No generation window is required.
  const input = (id, value) => page.locator(id).evaluate((el, value) => {
    el.value = value
    el.dispatchEvent(new Event('input', {bubbles:true}))
    el.dispatchEvent(new Event('change', {bubbles:true}))
  }, value)
  const stroke = async (x1, x2, y) => {
    const box = await page.locator('#image').boundingBox()
    const move = x => page.mouse.move(box.x + x * box.width / 1600, box.y + y * box.height / 1000)
    await move(x1)
    await page.mouse.down()
    await move(x2)
    await page.mouse.up()
  }
  const ink = (x, y) => page.locator('#mask').evaluate((canvas, [x,y]) =>
    [...canvas.getContext('2d').getImageData(x,y,1,1).data], [x,y])
  const red = [239,53,103,255], blue = [38,159,218,255]
  await click('[data-tool=protect]')
  await input('#size',22)
  await stroke(145,145,850)
  const protectedArea = await text('#protected')
  assert.notEqual(protectedArea,'0%')
  await click('[data-tool=board]')
  assert.ok(await dialog.isHidden())
  assert.ok(await page.isVisible('#mask'))
  const blank = await ink(118,850), hole = await ink(145,850), outside = await ink(65,850)
  const trigger = page.locator('#boardPen'), picker = page.locator('#brushTypes')
  const checkMenu = async open => {
    await picker.waitFor({state:open ? 'visible' : 'hidden'})
    assert.equal(await trigger.getAttribute('aria-expanded'),String(open))
    assert.equal(await page.locator('dialog[open]').count(),0)
    assert.ok(await page.isVisible('#boardPanel'))
  }
  const openMenu = async () => {
    await trigger.click()
    await checkMenu(true)
  }
  const checkPreviews = async color => {
    const previews = await picker.locator('button[data-brush] canvas').evaluateAll((canvases,rgba) => {
      const expected = new Uint32Array(Uint8Array.from(rgba).buffer)[0]
      const strokes = new Set()
      for (const canvas of canvases) {
        const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height)
        const colors = new Set(new Uint32Array(pixels.data.buffer))
        if (colors.size === 2 && colors.has(0) && colors.has(expected)) strokes.add(canvas.toDataURL())
      }
      return strokes.size
    },color)
    assert.equal(previews,4,'all four brush previews should use the current color and distinct strokes')
  }
  const chooseBrush = async (brush,color) => {
    await openMenu()
    if (color) await checkPreviews(color)
    await picker.locator('button[data-brush='+brush+']').click()
    await checkMenu(false)
    assert.equal(await trigger.getAttribute('data-brush'),brush)
    assert.equal(await trigger.getAttribute('aria-pressed'),'true')
    assert.equal(await page.getAttribute('#boardErase','aria-pressed'),'false')
  }
  assert.equal(await trigger.getAttribute('data-brush'),'round')
  assert.equal(await page.inputValue('#boardColor'),'#ffffff')
  await checkMenu(false)
  await openMenu()
  const buttonBox = await trigger.boundingBox(), menuBox = await picker.boundingBox()
  const center = buttonBox.x + buttonBox.width / 2
  const gap = menuBox.y - buttonBox.y - buttonBox.height
  assert.ok(gap >= -1 && gap <= 16 && menuBox.x <= center && center <= menuBox.x + menuBox.width,
    'brush menu should open immediately below the pen button')
  await checkPreviews([255,255,255,255])
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  await checkMenu(false)
  assert.equal(await trigger.getAttribute('data-brush'),'round')
  await openMenu()
  await trigger.click()
  await checkMenu(false)
  await openMenu()
  await click('#dimensions')
  await checkMenu(false)
  await openMenu()
  await page.keyboard.press('Shift+Tab')
  await checkMenu(false)
  assert.ok(await trigger.evaluate(el => document.activeElement === el))
  await page.keyboard.press('ArrowDown')
  await checkMenu(true)
  const region = await page.locator('#image').boundingBox()
  const dabPoint = [region.x + 118 * region.width / 1600, region.y + .85 * region.height]
  await page.mouse.click(...dabPoint)
  await checkMenu(false)
  assert.deepEqual(await ink(118,850),blank,'a click to dismiss the menu should leave no ink')
  await page.mouse.click(...dabPoint)
  assert.deepEqual(await ink(118,850),[255,255,255,255],'default ink should match the white sample')
  await click('#undo')
  assert.deepEqual(await ink(118,850),blank)
  await openMenu()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await checkMenu(false)
  assert.notEqual(await trigger.getAttribute('data-brush'),'round')
  await input('#boardSize',12)
  await input('#boardColor','#ef3567')
  const maskPixels = () => page.locator('#mask').evaluate(canvas => canvas.toDataURL())
  const clean = await maskPixels()
  await chooseBrush('spray',red)
  await page.mouse.move(...dabPoint)
  const dab = await page.locator('#footprint').evaluate(canvas => {
    const scale = parseFloat(canvas.parentElement.style.width) / document.querySelector('#image').width
    const {width,height} = canvas
    const rgba = canvas.getContext('2d').getImageData(0,0,width,height).data
    return {
      x:Math.round(parseFloat(canvas.style.left) / scale),y:Math.round(parseFloat(canvas.style.top) / scale),
      width,height,ink:Array.from(rgba.filter((_,i) => i % 4 === 3),Boolean)
    }
  })
  assert.ok(dab.ink.some(Boolean))
  await page.mouse.down()
  await page.mouse.up()
  const actual = await page.locator('#mask').evaluate((canvas,{x,y,width,height}) => {
    const data = canvas.getContext('2d').getImageData(x,y,width,height).data
    return Array.from(data.filter((_,i) => i % 4 === 3),alpha => alpha === 255)
  },dab)
  assert.deepEqual(actual,dab.ink,'spray hover pixels must match the painted dab')
  await click('#undo')
  await stroke(55,230,850)
  const spray = await maskPixels()
  assert.ok(spray !== clean,'spray should paint inside the selection')
  assert.deepEqual(await ink(145,850),hole)
  assert.deepEqual(await ink(65,850),outside)
  await click('#undo')
  assert.ok(await maskPixels() === clean)
  await click('#redo')
  assert.ok(await maskPixels() === spray,'redo should replay the exact spray pattern')
  await click('#undo')
  await chooseBrush('round')
  await stroke(55,230,850)
  assert.ok(await maskPixels() !== spray,'round and spray must produce different strokes')
  assert.deepEqual(await ink(118,850),red)
  assert.deepEqual(await ink(145,850),hole)
  assert.deepEqual(await ink(65,850),outside)
  await input('#boardColor','#269fda')
  await stroke(100,190,827)
  assert.deepEqual(await ink(145,827),blue)
  await click('#undo')
  assert.deepEqual(await ink(118,850),red)
  assert.notDeepEqual(await ink(145,827),blue)
  await click('#redo')
  assert.deepEqual(await ink(145,827),blue)
  await click('#boardErase')
  await chooseBrush('marker',blue)
  assert.equal(await text('#brushName'),'马克笔')
  await click('#boardErase')
  await stroke(115,121,850)
  assert.deepEqual(await ink(118,850),blank)
  await page.keyboard.press('Control+z')
  assert.deepEqual(await ink(118,850),red)
  await click('#boardClear')
  assert.deepEqual(await ink(118,850),blank)
  await click('#undo')
  assert.deepEqual(await ink(145,827),blue)
  await click('#boardDone')
  assert.ok(await page.isHidden('#boardPanel'))
  assert.equal(await text('#protected'),protectedArea)
  await click('[data-tool=board]')
  assert.deepEqual(await ink(118,850),red)
  assert.deepEqual(await water(),reference)

  // Removing the attachment applies to this submission only. Reopening from
  // a different tool must restore the exact same drawing, without a photo.
  await click('#boardGenerate')
  await dialog.waitFor()
  await page.locator('#codexStatus.ready').waitFor()
  await page.fill('#prompt','')
  assert.equal(await page.locator('#drawSketch').count(),0)
  assert.ok(await page.isVisible('#sendReference'))
  const preview = () => page.locator('#sendReference').evaluate(canvas => canvas.toDataURL())
  const drawing = await preview()
  await click('#removeReference')
  assert.ok(await page.isHidden('#sendReference'))
  assert.ok(await page.isDisabled('#generate'))
  await click('#closeGeneration')
  await click('[data-tool=edit]')
  await click('#codex')
  await page.locator('#codexStatus.ready').waitFor()
  assert.ok(await page.isVisible('#sendReference'))
  assert.equal(await preview(),drawing)
  assert.match(await text('#disclosure'),/手绘草稿/)
  await app.evaluate(() => {globalThis.codexTest.mode='error'})
  await click('#generate')
  await page.locator('#generationError').filter({ hasText:failure }).waitFor()
  const sketched = (await mock()).calls.at(-1)
  assert.equal(sketched.prompt,'')
  assert.equal(sketched.sketch,true)
  assert.deepEqual(sketched.reference,sketched.referenceMaskSize)
  assert.ok(sketched.red > 0 && sketched.blue > 0)
  assert.equal(sketched.outside,0)
  assert.equal(sketched.unexpected,0)
  await click('#closeGeneration')
  await click('[data-tool=board]')
  assert.deepEqual(await ink(118,850),red)
  assert.deepEqual(await water(),reference)
  assert.deepEqual((await mock()).external,[])
}

async function run() {
  const app = await electron.launch({
    executablePath: path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
    cwd: root, args: [root, '--disable-background-networking'],
    env: { ...process.env, PIXELLOCK_TEST: 'hidden' }, timeout: 20000
  })
  try {
    const page = await app.firstWindow({ timeout: 18000 })
    const errors = []
    page.setDefaultTimeout(12000)
    page.on('pageerror', err => errors.push(err.message))
    await page.locator('#changed:not(:empty)').waitFor()
    await installMock(app)
    await exercise(app, page)
    assert.deepEqual(errors, [])
    console.log('Codex desktop checks passed: submission, crop, mask, failure, cancel, compositing, restore, continued edits, brush previews and color board input.')
  } finally {
    await app.close()
  }
}

run().catch(error => { console.error(error); process.exitCode = 1 })
