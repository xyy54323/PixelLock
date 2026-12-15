// Run the real local segmentation model against the built-in lighthouse.
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { _electron: electron } = require('playwright-core')

const root = path.resolve(__dirname, '..')
const output = path.join(root, 'test-output')

// The preview and committed mask have different opacities. Compare membership
// on the original pixel grid, also checking that the blue pixels never move.
async function selection(page) {
  return page.locator('#mask').evaluate(async canvas => {
    const { width, height } = canvas
    const data = canvas.getContext('2d').getImageData(0,0,width,height).data
    const labels = new Uint8Array(width * height), blue = []
    let selected = 0, sail = 0, farSail = 0, distant = 0, tower = 0, sky = 0
    for (let p = 0; p < labels.length; p++) {
      if (!data[p*4+3]) continue
      if (data[p*4+2] > data[p*4+1]) {
        blue.push(p)
        continue
      }
      const x = p % width, y = Math.floor(p / width)
      if (x >= 184 && x <= 199 && y >= 717 && y <= 738) sail++
      if (x >= 529 && x <= 536 && y >= 647 && y <= 657) farSail++
      if (x < 120 || x > 290 || y < 610 || y > 820) distant++
      if (x >= 790 && x <= 820 && y >= 390 && y <= 425) tower++
      if (y < 310 && (x < 600 || x > 1050)) sky++
      labels[p] = 1
      selected++
    }
    const digest = await crypto.subtle.digest('SHA-256',labels)
    return { selected, sail, farSail, distant, tower, sky, blue, hash:[...new Uint8Array(digest)] }
  })
}

async function exercise(page,app) {
  const click = id => page.locator(id).click()
  const press = key => page.keyboard.press(key)
  const tool = () => page.getAttribute('nav [data-tool][aria-pressed=true]','data-tool')
  const shot = name => page.screenshot({path:path.join(output,'smart-' + name + '.png')})
  const detail = async name => {
    const png = await app.evaluate(async ({BrowserWindow}) => {
      const view = BrowserWindow.getAllWindows()[0].webContents
      const image = await view.capturePage({x:320,y:230,width:436,height:432})
      return image.toPNG().toString('base64')
    })
    await fs.writeFile(path.join(output,'smart-detail-' + name + '.png'),Buffer.from(png,'base64'))
  }
  const scale = async () => {
    const box = await page.locator('#image').boundingBox()
    return (x,y) => [box.x + box.width*x/1600, box.y + box.height*y/1000]
  }
  const enterSmart = async () => {
    if (await tool() !== 'smart') await click('[data-tool=smart]')
    await page.locator('#smartPanel').waitFor()
    assert.equal(await tool(),'smart')
  }
  const previewStats = async () => {
    const status = page.locator('#smartStatus')
    await page.locator('#smartStatus:is([data-state=ready],[data-state=error])').waitFor({timeout:60000})
    assert.equal(await status.getAttribute('data-state'),'ready',await status.textContent())
    assert.ok(await page.isEnabled('#smartApply'))
    assert.ok(await page.isVisible('#mask'))
    return selection(page)
  }
  const ready = async () => {
    const stats = await previewStats()
    assert.ok(stats.selected > 100 && stats.sail > 20,'selection should include the sail')
    assert.equal(stats.distant,0,'water and lighthouse outside the boat must remain unselected')
    return stats
  }

  await page.locator('#changed:not(:empty)').waitFor()
  await page.setViewportSize({width:1312,height:820})
  await click('#clear')
  await press('w')
  assert.equal(await tool(),'smart')
  await enterSmart()
  assert.equal(await page.locator('#smartModes,[data-merge]').count(),0)
  const empty = await selection(page)
  assert.equal(empty.selected,0)
  assert.equal(await page.textContent('#area'),'0%')

  // Move the boat into the middle and zoom in via the real tools. Every
  // gesture below is expressed in source coordinates, including after zoom.
  const stage = await page.locator('#stage').boundingBox()
  const focus = async (x,y,steps) => {
    await click('#fit')
    await page.mouse.move(...(await scale())(x,y))
    await page.keyboard.down('Space')
    await page.mouse.down()
    await page.mouse.move(stage.x+stage.width/2,stage.y+stage.height/2,{steps:4})
    await page.mouse.up()
    await page.keyboard.up('Space')
    for (let i = 0; i < steps; i++) await click('#plus')
    return scale()
  }
  const at = await focus(206,714,8)
  const point = () => page.mouse.click(...at(193,724))
  const circle = async (locate,{far=false,capture=false}={}) => {
    const [x,y,rx,ry] = far ? [540,645,28,32] : [206,714,50,56]
    for (let i = 0; i <= 48; i++) {
      const angle = Math.PI*2*i/48
      await page.mouse.move(...locate(x+rx*Math.cos(angle),y+ry*Math.sin(angle)))
      if (!i) await page.mouse.down()
    }
    assert.ok(await page.isVisible('#smartPath'))
    if (capture) {
      await shot('lasso')
      await detail('lasso')
    }
    await page.mouse.up()
    assert.ok(await page.isHidden('#smartPath'))
  }

  // Cancel an in-flight request immediately. A second hand-drawn selection
  // and its undo entry must survive completion of the previous inference.
  await point()
  await press('r')
  assert.equal(await tool(),'rect')
  await page.mouse.move(...at(129,681))
  await page.mouse.down()
  await page.mouse.move(...at(145,697))
  await page.mouse.up()
  const rectangle = await selection(page)
  assert.ok(rectangle.selected > 0 && !rectangle.sail)
  await enterSmart()
  await point()
  const combined = await ready()
  assert.ok(await page.isDisabled('#codex'))
  await press('Escape')
  assert.deepEqual(await selection(page),rectangle)
  await click('#undo')
  assert.deepEqual(await selection(page),empty)

  await enterSmart()
  await point()
  const single = await ready()
  assert.equal(combined.selected,rectangle.selected+single.selected,'preserve the hand-drawn rectangle')
  await shot('point')
  assert.equal(await page.textContent('#area'),'0%','preview must not commit edits')
  // Correct a sliver of water between the hull and sail, then add the flag.
  await page.mouse.click(...at(184,744),{button:'right'})
  const refined = await ready()
  assert.notDeepEqual(refined.hash,single.hash)
  await page.mouse.click(...at(194,677))
  await ready()
  await click('#smartCancel')
  assert.deepEqual(await selection(page),empty)

  // An open brush stroke inside the sail must also produce a segmentation.
  await enterSmart()
  await page.mouse.move(...at(185,734))
  await page.mouse.down()
  await page.mouse.move(...at(192,723),{steps:4})
  await page.mouse.move(...at(196,710),{steps:4})
  await page.mouse.up()
  const stroke = await ready()
  await click('nav [data-tool=hand]')
  assert.deepEqual(await selection(page),empty)

  // A loose circle should capture the boat, not fill the entire ellipse.
  await enterSmart()
  await circle(at,{capture:true})
  const automatic = await ready()
  assert.equal(await page.inputValue('#smartExpand'),'1')
  const outline = await page.evaluate(() => {
    const pixels = id => document.getElementById(id).getContext('2d').getImageData(0,0,1600,1000).data
    const image = pixels('image'), mask = pixels('mask')
    let dark = 0, missed = 0
    // The demo draws the hull and mast in ink with a little paper grain.
    for (const [x0,y0,x1,y1] of [[174,748,240,757],[204,671,206,748]]) {
      for (let y=y0; y<y1; y++) for (let x=x0; x<x1; x++) {
        const p = 4*(y*1600+x)
        if (image[p]>=40 || image[p+1]>=65 || image[p+2]>=80) continue
        dark++
        if (!mask[p+3]) missed++
      }
    }
    return {dark,missed,water:mask[4*(744*1600+184)+3]}
  })
  assert.ok(outline.dark>600)
  assert.equal(outline.missed,0,'the hull and mast should not retain a dark fringe')
  assert.equal(outline.water,0,'the opening between the sail and the hull must stay clear')
  await page.locator('#dimensions').hover()
  await shot('preview')
  await detail('preview')
  await page.fill('#smartExpand','0')
  const boat = await ready()
  assert.ok(automatic.selected > boat.selected)
  assert.ok(boat.selected < 6500,'segmentation should exclude water inside the lasso')
  await page.fill('#smartExpand','6')
  const expanded = await ready()
  assert.ok(expanded.selected > boat.selected,'expansion should add a margin')
  await click('#smartApply')
  assert.equal(await tool(),'edit')
  assert.deepEqual(await selection(page),expanded)
  assert.notEqual(await page.textContent('#area'),'0%')
  await press('Control+z')
  assert.deepEqual(await selection(page),empty)
  await press('Control+Shift+z')
  assert.deepEqual(await selection(page),expanded)
  await click('#undo')

  await click('nav [data-tool=protect]')
  await page.fill('#size','8')
  await page.mouse.click(...at(218,733))
  const protectedOnly = await selection(page)
  assert.ok(protectedOnly.blue.length > 0)
  await enterSmart()
  await circle(at)
  const preview = await ready()
  assert.deepEqual(preview.blue,protectedOnly.blue)
  await press('Enter')
  assert.equal(await tool(),'edit')
  assert.deepEqual(await selection(page),preview)
  await click('#undo')
  assert.deepEqual(await selection(page),protectedOnly)

  await click('#clear')
  await enterSmart()
  await page.fill('#smartExpand','1')
  const both = await focus(370,677,6)
  const checkBoth = async first => {
    const second = await previewStats()
    assert.equal(second.selected-second.distant,first.selected,'the near boat must stay selected')
    assert.equal(second.sail,first.sail)
    assert.ok(second.farSail > 20,'select the distant boat too')
    assert.equal(second.tower,0)
    return second
  }

  // Selecting another object should work both before and after Enter.
  await circle(both)
  const first = await ready()
  await circle(both,{far:true})
  const pair = await checkBoth(first)
  assert.equal(await page.textContent('#area'),'0%')
  // Exclude the small reflection just over the distant mast. Undoing this
  // correction must recover the pair, without dropping the earlier boat.
  await page.mouse.click(...both(530,618),{button:'right'})
  const corrected = await checkBoth(first)
  assert.notDeepEqual(corrected.hash,pair.hash)
  await page.locator('#dimensions').hover()
  await shot('multiple')
  await press('Control+z')
  assert.deepEqual(await previewStats(),pair)
  await press('Control+z')
  assert.deepEqual(await previewStats(),first,'preview undo should keep the first boat')
  await press('Control+Shift+z')
  assert.deepEqual(await previewStats(),pair,'preview redo should restore both boats')
  await press('Enter')
  assert.deepEqual(await selection(page),pair)
  await press('Control+z')
  assert.deepEqual(await selection(page),empty)
  await press('Control+Shift+z')
  assert.deepEqual(await selection(page),pair)
  await click('#undo')

  await press('w')
  await circle(both)
  await ready()
  await press('Enter')
  assert.deepEqual(await selection(page),first)
  await press('w')
  await circle(both,{far:true})
  assert.deepEqual(await checkBoth(first),pair)
  await press('Escape')
  assert.deepEqual(await selection(page),first)
  await circle(both,{far:true})
  await previewStats()
  await press('Enter')
  assert.deepEqual(await selection(page),pair)
  await click('#undo')
  assert.deepEqual(await selection(page),first)
  await click('#undo')
  assert.deepEqual(await selection(page),empty)

  // Don't wait for the first inference. The second click must be queued.
  await press('w')
  await page.mouse.click(...both(193,724))
  await page.mouse.click(...both(533,651))
  const pointPair = await previewStats()
  assert.ok(pointPair.sail > 20 && pointPair.farSail > 20,'both fast clicks should survive')
  assert.equal(pointPair.tower,0)
  await press('Escape')
  assert.deepEqual(await selection(page),empty)

  await click('#fit')
  await enterSmart()
  await page.fill('#smartExpand','0')
  await page.mouse.click(...(await scale())(807,408))
  const tower = await previewStats()
  assert.ok(tower.tower > 500 && tower.selected > 10000,'select the lighthouse body')
  assert.equal(tower.sky,0,'distant sky must remain clear')
  assert.equal(tower.sail,0,'the boat must remain clear')
  await shot('tower')
  console.log('Real segmentation selected pixels:',{
    point:single.selected, stroke:stroke.selected, lasso:automatic.selected, outline,
    tight:boat.selected, expanded:expanded.selected, tower:tower.selected,
    lassoPair:pair.selected, correctedPair:corrected.selected, pointPair:pointPair.selected
  })
}

async function run() {
  await fs.mkdir(output,{recursive:true})
  const profile = await fs.mkdtemp(path.join(output,'smart-test-'))
  let app
  try {
    app = await electron.launch({
      executablePath:path.join(root,'node_modules','electron','dist','electron.exe'),
      cwd:root, args:[root,'--disable-background-networking'],
      env:{...process.env,PIXELLOCK_TEST:'hidden',PIXELLOCK_TEST_PROFILE:profile}, timeout:20000
    })
    const page = await app.firstWindow({timeout:18000})
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror',e => errors.push(e.message))
    const directory = await app.evaluate(({app,dialog,ipcMain}) => {
      dialog.showMessageBoxSync = () => 1
      for (const channel of ['codex:generate','api:generate','api:models']) ipcMain.removeHandler(channel)
      return app.getPath('userData')
    })
    assert.equal(path.resolve(directory),profile)
    await exercise(page,app)
    assert.deepEqual(errors,[])
    console.log('Smart desktop checks passed: zoom, cancellation, multiple selections, expansion, protection and history.')
  } finally {
    await app?.close()
    assert.equal(path.dirname(profile),output)
    assert.match(path.basename(profile),/^smart-test-[a-zA-Z0-9]{6}$/)
    await fs.rm(profile,{recursive:true,force:true,maxRetries:5})
  }
}

run().catch(error => { console.error(error); process.exitCode = 1 })
