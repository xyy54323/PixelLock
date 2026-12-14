// Exercise the real desktop settings, IPC and HTTP client against loopback only.
'use strict'
const assert = require('node:assert/strict')
const { once } = require('node:events')
const fs = require('node:fs/promises')
const http = require('node:http')
const path = require('node:path')
const { _electron: electron } = require('playwright-core')

const root = path.resolve(__dirname, '..')
const key = 'sk-local-test-only-do-not-send'
const model = 'local-image-edit'
const prompt = '把灯塔条纹改成紫色'
const referencePrompt = '将选中区域换成参考图中的主体'

async function checkReference(app, base64, sketch = false) {
  const received = await app.evaluate(({ nativeImage },[data, sketch]) => {
    const image = nativeImage.createFromBuffer(Buffer.from(data,'base64'))
    const size = image.getSize()
    const offset = sketch ? (size.width * 320 + 275) * 4 : 0
    return {size, pixel:[...image.toBitmap().subarray(offset,offset+4)]}
  },[base64, sketch])
  assert.deepEqual(received,sketch
    ? {size:{width:500,height:1000},pixel:[103,53,239,255]}
    : {size:{width:1536,height:768},pixel:[227,63,29,255]})
}

async function edit(app, image, mask, blackWhite = false) {
  const result = await app.evaluate(({ nativeImage }, [image, mask, blackWhite]) => {
    const decode = s => nativeImage.createFromBuffer(Buffer.from(s, 'base64'))
    const photo = decode(image), guide = decode(mask)
    const size = photo.getSize(), pixels = photo.toBitmap(), stencil = guide.toBitmap()
    const offset = (x, y) => 4 * (y * size.width + x)
    const label = (x, y) => stencil[offset(x, y) + (blackWhite ? 0 : 3)]
    // Deliberately overwrite the sky, editable stripe and protected area.
    for (const [x, y] of [[25,320], [275,320], [250,400]]) {
      for (let j = y-12; j <= y+12; j++) for (let i = x-12; i <= x+12; i++) {
        pixels.set([228,32,blackWhite ? 14 : 174,255], offset(i,j))
      }
    }
    return {
      size, maskSize:guide.getSize(), labels:[label(25,320),label(275,320),label(250,400)],
      output:nativeImage.createFromBitmap(pixels, size).toPNG().toString('base64')
    }
  }, [image, mask, blackWhite])
  assert.deepEqual(result.size, { width:500, height:1000 })
  assert.deepEqual(result.maskSize, result.size)
  assert.deepEqual(result.labels, blackWhite ? [0,255,0] : [255,0,255])
  return result.output
}

async function run() {
  const testDir = path.join(root, 'test-output')
  await fs.mkdir(testDir, {recursive:true})
  const profile = await fs.mkdtemp(path.join(testDir, 'api-test-'))
  const settings = path.join(profile, 'api-settings.bin')
  const errors = []
  let app, page, calls = 0, lookups = 0, serverError
  const server = http.createServer(async (req,res) => {
    try {
      assert.equal(req.headers.authorization, 'Bearer ' + key)
      res.setHeader('Content-Type', 'application/json')
      if (req.method === 'GET') {
        assert.equal(req.url, '/v1/models')
        assert.ok(++lookups <= 3, 'unexpected model lookup')
        return res.end(JSON.stringify({data:[{id:'studio-image-quick'},{id:model},{id:'gpt-4o'},
          {id:'private-alias'},{id:'image-reader',output_modalities:['text']}]}))
      }
      calls++
      assert.equal(req.method, 'POST')
      if (req.url === '/v1/images/generations') {
        assert.ok([5,6,7].includes(calls))
        const attached = calls >= 6, sketch = calls === 7
        assert.match(req.headers['content-type'], /^application\/json/)
        const body = await new Response(req).json()
        assert.equal(body.model, 'studio-image-quick')
        assert.equal(body.response_format, 'b64_json')
        assert.ok(body.prompt.includes('<bbox>'))
        if (sketch) assert.match(body.prompt,/图2.*草稿/)
        else assert.ok(body.prompt.includes(attached ? referencePrompt : prompt))
        assert.ok(Array.isArray(body.image) && body.image.length === (attached ? 3 : 2))
        const images = body.image.map(value => {
          assert.ok(value.startsWith('data:image/png;base64,'))
          return value.split(',')[1]
        })
        if (attached) await checkReference(app,images[1],sketch)
        const output = await edit(app, images[0], images.at(-1), true)
        return res.end(JSON.stringify({data:[{b64_json:output}]}))
      }
      assert.equal(req.url, '/v1/images/edits')
      const form = await new Response(req, {headers:req.headers}).formData()
      assert.equal(form.get('model'), model)
      if (calls === 4) {
        assert.ok(!form.has('image'))
        const images = form.getAll('image[]')
        assert.equal(images.length,2)
        assert.ok(form.get('prompt').trim() && !form.get('prompt').includes(prompt))
        const png = async file => Buffer.from(await file.arrayBuffer()).toString('base64')
        await checkReference(app,await png(images[1]))
        const output = await edit(app,await png(images[0]),await png(form.get('mask')))
        return res.end(JSON.stringify({data:[{b64_json:output}]}))
      }
      assert.ok(!form.has('image[]'))
      assert.ok(form.get('prompt').includes(prompt))
      if (calls === 1) {
        res.statusCode = 404
        return res.end(JSON.stringify({error:{code:'ModelNotOpen',message:'Rejected key ' + key}}))
      }
      if (calls === 2) return server.emit('pending')
      assert.equal(calls, 3, 'unexpected additional generation')
      const png = async name => Buffer.from(await form.get(name).arrayBuffer()).toString('base64')
      const output = await edit(app, await png('image'), await png('mask'))
      res.end(JSON.stringify({data:[{b64_json:output}]}))
    } catch (err) {
      serverError = err
      res.destroy()
    }
  })
  async function launch() {
    app = await electron.launch({
      executablePath:path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
      cwd:root, args:[root, '--disable-background-networking'],
      env:{...process.env, PIXELLOCK_TEST:'hidden', PIXELLOCK_TEST_PROFILE:profile}, timeout:20000
    })
    page = await app.firstWindow({timeout:18000})
    page.setDefaultTimeout(12000)
    page.on('pageerror', error => errors.push(error.message))
    const directory = await app.evaluate(({app, ipcMain, dialog}, port) => {
      dialog.showMessageBoxSync = () => 1
      ipcMain.removeHandler('codex:status')
      ipcMain.removeHandler('codex:generate')
      ipcMain.handle('codex:status', () => ({ok:true}))
      const fetchLocal = globalThis.fetch
      globalThis.fetch = (url, options) => {
        if (new URL(url).origin !== 'http://127.0.0.1:' + port) throw new Error('Non-test URL')
        return fetchLocal(url, options)
      }
      return app.getPath('userData')
    }, server.address().port)
    assert.equal(path.resolve(directory), profile)
    await page.locator('#changed:not(:empty)').waitFor()
  }
  const click = selector => page.locator(selector).click()
  const openApi = async () => {
    await click('#settings')
    await click('#apiSettings')
    await page.locator('#apiForm').waitFor()
  }
  const expectKey = async (visible, value) => {
    const type = visible ? 'text' : 'password'
    await page.locator('#apiKey[type="' + type + '"]').waitFor()
    assert.equal(await page.getAttribute('#toggleApiKey', 'aria-pressed'), String(visible))
    assert.equal(await page.inputValue('#apiKey'), value)
  }
  const sample = () => page.locator('#image').evaluate(canvas => {
    const ctx = canvas.getContext('2d')
    return [[602,320],[852,320],[827,400]].map(([x,y]) => [...ctx.getImageData(x,y,1,1).data])
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1'
    await launch()
    await click('#codex')
    await page.locator('#codexStatus.ready').waitFor()
    await click('#providerApi')
    await page.locator('#apiDialog').waitFor()
    assert.ok(await page.isVisible('#apiForm'))
    const expectBlankApi = async () => {
      for (const id of ['#apiBaseUrl','#apiModel','#apiKey']) assert.equal(await page.inputValue(id),'')
      assert.equal(await page.textContent('#endpointNote'),'')
      assert.ok(await page.isDisabled('#toggleApiKey'))
    }
    await expectBlankApi()
    await page.fill('#apiBaseUrl', baseUrl)
    await page.fill('#apiModel', '')
    await page.fill('#apiKey', key)
    await expectKey(false, key)
    await click('#toggleApiKey')
    await expectKey(true, key)
    await click('#toggleApiKey')
    await expectKey(false, key)
    // No model or previously saved credentials needed to fetch a model list.
    assert.equal(lookups, 0)
    await click('#fetchModels')
    await page.locator('#modelList').waitFor()
    const choices = () => page.locator('#modelList option').evaluateAll(options => options.map(o => o.value).sort())
    assert.deepEqual(await choices(), [model, 'studio-image-quick'])
    await page.fill('#modelSearch', 'gpt')
    assert.deepEqual(await choices(), [])
    await page.fill('#modelSearch', 'alias')
    assert.deepEqual(await choices(), ['private-alias'])
    assert.match(await page.locator('#modelList option').innerText(),/用途未确认/)
    await page.fill('#modelSearch', 'local-image')
    assert.deepEqual(await choices(), [model])
    await page.selectOption('#modelList', model)
    await page.locator('#modelList').waitFor({state:'hidden'})
    assert.equal(await page.inputValue('#apiModel'), model)
    assert.equal(lookups, 1)
    await assert.rejects(fs.access(settings), {code:'ENOENT'})
    await click('#saveApi')
    await page.locator('#apiDialog').waitFor({state:'hidden'})
    assert.equal(await page.inputValue('#apiKey'), '')
    const stored = await fs.readFile(settings)
    assert.ok(stored.length && !stored.includes(key) && !stored.includes(Buffer.from(key, 'utf16le')))
    assert.deepEqual(await page.evaluate(() => window.desktop.readApi()), {ok:true,baseUrl,model,hasKey:true})
    assert.equal(lookups, 1)
    await click('#closeGeneration')
    await app.close()

    // Restart with the same isolated profile. No re-entry of the key or Codex login.
    await launch()
    await openApi()
    assert.equal(await page.inputValue('#apiBaseUrl'), baseUrl)
    assert.equal(await page.inputValue('#apiModel'), model)
    // An existing credential is revealed on demand and removed again when hidden.
    await expectKey(false, '')
    const revealWithoutClick = () => page.evaluate(async () =>
      window.desktop.revealApiKey(await window.desktop.readApi()))
    assert.equal(await revealWithoutClick(),null)
    await click('#toggleApiKey')
    await expectKey(true, key)
    assert.equal(await revealWithoutClick(),null)
    await click('#toggleApiKey')
    await expectKey(false, '')
    await click('#toggleApiKey')
    await expectKey(true, key)
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expectKey(false, '')
    await page.clock.install()
    await click('#toggleApiKey')
    await expectKey(true,key)
    await page.clock.fastForward(15100)
    await expectKey(false,'')
    await click('#toggleApiKey')
    await expectKey(true,key)
    await click('#cancelApi')
    await page.locator('#apiDialog').waitFor({state:'hidden'})
    await openApi()
    await expectKey(false,'')
    await click('#fetchModels')
    await page.locator('#modelList').waitFor()
    assert.deepEqual(await choices(), [model, 'studio-image-quick'])
    assert.equal(lookups, 2)
    assert.equal(await page.inputValue('#apiKey'), '')
    await page.fill('#apiBaseUrl', baseUrl + '/other')
    assert.ok(await page.isDisabled('#toggleApiKey'))
    await page.locator('#modelList').waitFor({state:'hidden'})
    await click('#fetchModels')
    await page.locator('#apiError').filter({hasText:'密钥'}).waitFor()
    assert.equal(lookups, 2)
    await page.fill('#apiModel', 'studio-image-quick')
    await page.locator('#apiError').waitFor({state:'hidden'})
    await click('#saveApi')
    await page.locator('#apiError').filter({hasText:'密钥'}).waitFor()
    assert.deepEqual(await fs.readFile(settings), stored)
    await click('#cancelApi')
    await click('[data-tool=protect]')
    const box = await page.locator('#image').boundingBox()
    await page.mouse.click(box.x + box.width * 827/1600, box.y + box.height * .4)
    await click('[data-view=base]')
    const original = await sample()
    await click('[data-view=result]')
    const previous = await sample()
    await click('#codex')
    await page.locator('#apiStatus').filter({hasText:model}).waitFor()
    assert.ok((await page.innerText('#apiStatus')).includes('127.0.0.1'))
    const referenceFile = async width => ({
      name:'sample-'+width+'.png',mimeType:'image/png',
      buffer:Buffer.from(await page.evaluate(width => {
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = width/2
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#1d3fe3'
        ctx.fillRect(0,0,canvas.width,canvas.height)
        return canvas.toDataURL().split(',')[1]
      },width),'base64')
    })
    const example = await referenceFile(1800)
    const attach = async (selector,file,expected) => {
      const [picker] = await Promise.all([page.waitForEvent('filechooser'),click(selector)])
      await picker.setFiles(file)
      await page.waitForFunction(width => document.querySelector('#sendReference').width === width,expected)
      assert.ok(await page.isVisible('#sendReference'))
      assert.match(await page.innerText('#disclosure'),/参考图/)
    }
    await page.fill('#prompt','')
    const broken = {name:'broken.png',mimeType:'image/png',buffer:Buffer.from('bad')}
    await page.setInputFiles('#referenceFile',broken)
    await page.locator('#generationError').filter({hasText:'参考图'}).waitFor()
    assert.ok(await page.isDisabled('#generate'))
    await attach('#addReference',await referenceFile(100),100)
    await page.setInputFiles('#referenceFile',broken)
    await page.locator('#generationError').filter({hasText:'已保留当前预览'}).waitFor()
    assert.equal(await page.locator('#sendReference').evaluate(canvas => canvas.width),100)
    await attach('#replaceReference',example,1536)
    assert.ok(await page.isEnabled('#generate'))
    await click('#providerCodex')
    await page.locator('#codexStatus.ready').waitFor()
    assert.match(await page.innerText('#disclosure'),/参考图.*Codex/)
    await click('#providerApi')
    await page.locator('#apiStatus').filter({hasText:model}).waitFor()
    assert.match(await page.innerText('#disclosure'),/参考图.*API/)
    await click('#removeReference')
    assert.ok(await page.isDisabled('#generate'))
    assert.doesNotMatch(await page.innerText('#disclosure'),/参考图/)
    await attach('#addReference',example,1536)
    await click('#closeGeneration')
    await click('#codex')
    await page.locator('#apiStatus').filter({hasText:model}).waitFor()
    assert.ok(await page.isVisible('#addReference'))
    assert.ok(await page.isDisabled('#generate'))
    await page.fill('#prompt', prompt)
    assert.equal(calls, 0)
    await click('#generate')
    await page.locator('#generationError').waitFor()
    assert.match(await page.innerText('#generationError'),/未开通此模型.*HTTP 404.*ModelNotOpen/)
    assert.ok(!(await page.innerText('#generateDialog')).includes(key))
    assert.deepEqual(await sample(), previous)
    await Promise.all([
      once(server, 'pending', {signal:AbortSignal.timeout(12000)}),
      click('#generate')
    ])
    await click('#cancelGeneration')
    await page.locator('#generationProgress').filter({hasText:'已取消'}).waitFor()
    assert.deepEqual(await sample(), previous)
    await click('#generate')
    await page.locator('#generateDialog').waitFor({state:'hidden'})
    assert.match(await page.innerText('#candidate small'), /API/)
    assert.deepEqual(await sample(), [original[0],[174,32,228,255],original[2]])
    assert.equal(await page.innerText('#outside'), '0 像素')

    // Reference-only edit through the real preload, main process and HTTP client.
    await click('#codex')
    await page.fill('#prompt','   ')
    await attach('#addReference',example,1536)
    assert.equal(calls,3)
    await click('#generate')
    await page.locator('#generateDialog').waitFor({state:'hidden'})
    assert.equal(await page.innerText('#outside'), '0 像素')

    // A full generation endpoint changes the wire format, not the local mask.
    await click('#codex')
    await click('#editApi')
    await page.fill('#apiBaseUrl', baseUrl + '/images/generations')
    await page.fill('#apiKey', key)
    await click('#fetchModels')
    await page.selectOption('#modelList', 'studio-image-quick')
    assert.equal(lookups, 3)
    await click('#saveApi')
    await page.locator('#apiDialog').waitFor({state:'hidden'})
    await page.fill('#prompt', prompt)
    await click('#generate')
    await page.locator('#generateDialog').waitFor({state:'hidden'})
    assert.deepEqual(await sample(), [original[0],[14,32,228,255],original[2]])
    assert.equal(await page.innerText('#outside'), '0 像素')

    await click('#codex')
    await page.fill('#prompt',referencePrompt)
    await attach('#addReference',example,1536)
    await click('#generate')
    await page.locator('#generateDialog').waitFor({state:'hidden'})
    assert.deepEqual(await sample(), [original[0],[14,32,228,255],original[2]])
    assert.equal(await page.innerText('#outside'), '0 像素')

    // Replacing a sketch with a photo is local to this dialog. Reopening
    // uses the colored stroke at the same pixel as the original crop.
    await click('[data-tool=board]')
    await page.evaluate(() => {
      for (const [id,value] of [['boardSize','12'],['boardColor','#ef3567']]) {
        const el = document.getElementById(id)
        el.value = value
        el.dispatchEvent(new Event('input', {bubbles:true}))
        el.dispatchEvent(new Event('change', {bubbles:true}))
      }
    })
    const canvas = await page.locator('#image').boundingBox()
    await page.mouse.click(canvas.x + canvas.width * 852/1600, canvas.y + canvas.height * .32)
    await click('#codex')
    await page.locator('#apiStatus').filter({hasText:'studio-image-quick'}).waitFor()
    assert.match(await page.innerText('#disclosure'),/手绘草稿/)
    await page.fill('#prompt','')
    await attach('#replaceReference',example,1536)
    await click('#closeGeneration')
    await click('#codex')
    await page.locator('#apiStatus').filter({hasText:'studio-image-quick'}).waitFor()
    assert.match(await page.innerText('#disclosure'),/手绘草稿/)
    assert.equal(calls,6)
    await click('#generate')
    await page.locator('#generateDialog').waitFor({state:'hidden'})
    assert.deepEqual(await sample(),[original[0],[14,32,228,255],original[2]])
    assert.equal(await page.innerText('#outside'), '0 像素')

    await click('#codex')
    await click('#editApi')
    await click('#clearApi')
    await fs.access(settings)
    await click('#confirmClearApi')
    await page.locator('#apiDialog').waitFor({state:'hidden'})
    await assert.rejects(fs.access(settings), {code:'ENOENT'})
    assert.ok(await page.isDisabled('#generate'))
    await click('#editApi')
    await expectBlankApi()
    await click('#cancelApi')
    await click('#providerCodex')
    await page.locator('#codexStatus.ready').waitFor()
    await click('#closeGeneration')
    // A decryption failure must never backfill any old or preset address.
    await fs.writeFile(settings,'invalid-test-fixture')
    await openApi()
    await page.locator('#apiError').filter({hasText:'解密'}).waitFor()
    await expectBlankApi()
    await click('#cancelApi')
    assert.equal(calls, 7)
    assert.equal(lookups, 3)
    if (serverError) throw serverError
    assert.deepEqual(errors, [])
    console.log('API desktop checks passed: model lookup, search, key visibility and isolation, encrypted restart, failure, cancel, reference lifecycle, edits and generations with and without a reference, color sketch, composite and clear.')
  } catch (error) {
    throw serverError || error
  } finally {
    server.close()
    server.closeAllConnections()
    await app?.close()
    assert.equal(path.dirname(profile), testDir)
    assert.match(path.basename(profile), /^api-test-[a-zA-Z0-9]{6}$/)
    await fs.rm(profile, {recursive:true, force:true, maxRetries:5})
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
