// Exercise the desktop settings UI and persisted bindings in a fresh profile.
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { _electron: electron } = require('playwright-core')

const root = path.resolve(__dirname, '..')
const output = path.join(root, 'test-output')

async function run() {
  await fs.mkdir(output, {recursive:true})
  const profile = await fs.mkdtemp(path.join(output, 'bindings-test-'))
  const errors = []
  let app, page
  async function launch() {
    app = await electron.launch({
      executablePath:path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
      cwd:root, args:[root, '--disable-background-networking'],
      env:{...process.env, PIXELLOCK_TEST:'hidden', PIXELLOCK_TEST_PROFILE:profile}, timeout:20000
    })
    page = await app.firstWindow({timeout:18000})
    page.setDefaultTimeout(12000)
    page.on('pageerror', error => errors.push(error.message))
    const directory = await app.evaluate(({app, ipcMain, dialog}) => {
      dialog.showMessageBoxSync = () => 1
      for (const channel of ['codex:status','codex:generate','api:generate','api:models']) {
        ipcMain.removeHandler(channel)
      }
      ipcMain.handle('codex:status', () => ({ok:true}))
      return app.getPath('userData')
    })
    assert.equal(path.resolve(directory), profile)
    await page.locator('#changed:not(:empty)').waitFor()
  }
  const click = selector => page.locator(selector).click()
  const press = key => page.keyboard.press(key)
  const binding = name => page.locator('button[data-bind="' + name + '"]')
  const key = async name => (await binding(name).innerText()).replace(/\s+/g, '')
  const tool = () => page.getAttribute('nav [data-tool][aria-pressed=true]', 'data-tool')
  const title = name => page.getAttribute('nav [data-tool="' + name + '"]','title')
  const open = async () => {
    await click('#settings')
    await binding('rect').waitFor()
    assert.ok(await page.isHidden('#apiForm'))
  }
  const bind = async (name, shortcut) => {
    await binding(name).click()
    await press(shortcut)
  }

  try {
    await launch()
    await page.setViewportSize({width:944,height:620})
    const settings = await page.locator('nav #settings').boundingBox()
    assert.ok(settings && settings.x < 100 && settings.y > 310 && settings.y + settings.height <= 620)
    assert.equal(await tool(), 'edit')
    await open()
    for (const [name,letter] of [['rect','R'],['protect','P'],['board','D']]) {
      assert.equal(await key(name), letter)
    }

    // Esc cancels a pending capture without closing the settings window.
    await bind('rect','Escape')
    assert.ok(await page.isVisible('#apiDialog'))
    assert.equal(await key('rect'), 'R')
    await bind('rect','p')
    await page.locator('#bindingStatus').filter({hasText:/已绑定|冲突/}).waitFor()
    assert.equal(await key('rect'), 'R')
    assert.equal(await key('protect'), 'P')

    await bind('rect','v')
    await bind('protect','Control+k')
    await bind('board','j')
    assert.equal(await key('rect'), 'V')
    assert.equal(await key('protect'), 'Ctrl+K')
    assert.equal(await key('board'), 'J')
    await bind('pan','Delete')
    assert.equal(await key('pan'), '未绑定')
    await bind('peek','Space')
    assert.equal(await key('peek'), '空格')
    await bind('pan','Control+l')
    assert.equal(await key('pan'), 'Ctrl+L')
    await click('#apiSettings')
    await page.locator('#apiForm').waitFor()
    assert.ok(await binding('rect').isHidden())
    await page.locator('#apiModel').pressSequentially('vrj')
    assert.equal(await page.inputValue('#apiModel'), 'vrj')
    await page.fill('#apiKey','local-test-only')
    await click('#toggleApiKey')
    assert.equal(await page.getAttribute('#apiKey','type'), 'text')
    await click('#keySettings')
    await binding('rect').waitFor()
    assert.equal(await page.getAttribute('#apiKey','type'), 'password')
    await click('#apiSettings')
    assert.equal(await page.inputValue('#apiKey'), 'local-test-only')
    assert.equal(await page.inputValue('#apiModel'), 'vrj')
    await click('#closeApi')
    await page.waitForFunction(() => document.getElementById('apiKey').value === '')

    // Recording and entering text in settings cannot modify the active tool.
    assert.equal(await tool(), 'edit')
    assert.ok(await page.isHidden('#dirty'))
    assert.match(await title('rect'), /V/)
    assert.match(await title('protect'), /Ctrl\s*\+\s*K/)
    assert.match(await title('board'), /J/)
    const box = await page.locator('#image').boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    assert.ok(await page.isVisible('#footprint'))
    await page.keyboard.down('Control')
    await page.keyboard.down('l')
    assert.ok(await page.isHidden('#footprint'))
    await page.keyboard.up('Control')
    await page.keyboard.up('l')
    assert.ok(await page.isVisible('#footprint'))
    await press('m')
    assert.ok(await page.isVisible('#mask'))
    await page.keyboard.down('Space')
    assert.ok(await page.isHidden('#mask'))
    await page.keyboard.up('Space')
    assert.ok(await page.isVisible('#mask'))
    await press('Shift+/')
    assert.equal(await page.locator('#keys .keylist div').filter({hasText:'框选'}).locator('kbd').innerText(), 'V')
    await click('#keys [data-close]')
    for (const old of ['r','p','d']) await press(old)
    assert.equal(await tool(), 'edit')
    await press('v')
    assert.equal(await tool(), 'rect')
    await press('Control+k')
    assert.equal(await tool(), 'protect')
    await press('j')
    assert.ok(await page.isVisible('#boardPanel'))
    await press('Escape')
    assert.equal(await tool(), 'edit')
    await click('#codex')
    await page.locator('#codexStatus.ready').waitFor()
    await page.locator('#prompt').pressSequentially('vrj')
    assert.equal(await page.inputValue('#prompt'), 'vrj')
    await click('#closeGeneration')
    assert.equal(await tool(), 'edit')
    await app.close()

    // Persisted bindings work before visiting settings after restart.
    await launch()
    await press('v')
    assert.equal(await tool(), 'rect')
    await press('Control+k')
    assert.equal(await tool(), 'protect')
    await press('Control+,')
    await binding('board').waitFor()
    assert.equal(await key('board'), 'J')
    assert.equal(await key('peek'), '空格')
    await click('#resetBindings')
    assert.equal(await key('pan'), '空格')
    assert.equal(await key('rect'), 'R')
    assert.equal(await key('protect'), 'P')
    assert.equal(await key('board'), 'D')
    await click('#closeApi')
    await press('r')
    assert.equal(await tool(), 'rect')
    await press('Control+k')
    assert.equal(await tool(), 'rect')
    await press('p')
    assert.equal(await tool(), 'protect')
    assert.match(await title('board'), /D/)
    assert.deepEqual(errors, [])
    console.log('Settings desktop checks passed: tabs, capture, conflicts, shortcuts, tooltips, modal isolation, restart and reset.')
  } finally {
    await app?.close()
    assert.equal(path.dirname(profile), output)
    assert.match(path.basename(profile), /^bindings-test-[a-zA-Z0-9]{6}$/)
    await fs.rm(profile, {recursive:true,force:true,maxRetries:5})
  }
}

run().catch(error => { console.error(error); process.exitCode = 1 })
