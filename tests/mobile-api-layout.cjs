'use strict'
const assert = require('node:assert/strict')

// Called from mobile.cjs with the mock Android bridge and a configured API sheet open.
module.exports = async function checkApiLayout(page) {
  const dialog = page.locator('#apiDialog[open]')
  const picker = dialog.locator('#modelPicker')
  const form = () => dialog.evaluate(el => ['apiBaseUrl','apiKey','apiModel'].map(id => el.querySelector('#'+id).value))
  const original = await form()
  assert.ok(await dialog.evaluate(el => !el.querySelector('input:focus')), 'opening settings should not summon the keyboard')
  const viewport = page.viewportSize()
  const settle = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  await dialog.evaluate(el => Promise.all(el.getAnimations().map(anim => anim.finished.then(() => null))))

  // Bounds alone miss inputs covered by a sticky header, action row or scroll clip.
  async function checkVisible(...ids) {
    const blocked = await page.evaluate(ids => ids.filter(id => {
      const el = document.getElementById(id)
      const {left,right,top,bottom,width,height} = el.getBoundingClientRect()
      if (!width || !height || left < -1 || right > innerWidth+1 || top < -1 || bottom > innerHeight+1) return true
      return [top+3,bottom-3].some(y => !el.contains(document.elementFromPoint(left+width/2,y)))
    }), ['cancelApi','saveApi',...ids])
    const {width,height} = page.viewportSize()
    assert.deepEqual(blocked,[], 'API controls clipped or obscured at '+width+'×'+height+': '+blocked.join(', '))
  }

  async function focus(id) {
    const field = dialog.locator('#'+id)
    await field.focus()
    await field.evaluate(el => el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}))
    await settle()
    assert.ok(await field.evaluate(el => document.activeElement === el),id+' should accept focus')
    await checkVisible(id)
  }

  try {
    for (const [width,height] of [[320,568],[735,300],[390,440],[730,175]]) {
      await page.setViewportSize({width,height})
      await settle()
      await checkVisible()
      for (const id of ['apiBaseUrl','apiKey','apiModel','fetchModels']) await focus(id)
      await dialog.locator('#fetchModels').tap()
      await picker.waitFor()
      assert.ok(await picker.evaluate(el => !el.querySelector('input:focus')), 'show the model list before opening the keyboard')
      await checkVisible()
      assert.ok(await picker.locator('#modelList option').count() > 0)
      await focus('modelSearch')
      await focus('closeModels')
      await picker.locator('#closeModels').tap()
      await picker.waitFor({state:'hidden'})
      await settle()
      await checkVisible()
    }
  } finally {
    if (await picker.isVisible()) await picker.locator('#closeModels').click()
    await page.setViewportSize(viewport)
    await settle()
  }
  const after = await form()
  assert.ok(original.every((value,i) => value === after[i]),'resizing or browsing models must preserve the form')
}
