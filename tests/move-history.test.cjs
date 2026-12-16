'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const ObjectMove = require('../js/object-move.js')
globalThis.LayerStack = require('../js/layers.js')
require('../js/composite.js')
require('../js/move-raster.js')
globalThis.window = {desktop:{}}
globalThis.ImageData = class {
  constructor(data,width,height) { Object.assign(this,{data,width,height}) }
}

function fixture() {
  const inputs = {}
  globalThis.document = {getElementById:id => inputs[id] ??= {lastChild:{}}}
  const view = {w:20,h:10,paint() {}}
  const changes = []
  const move = new ObjectMove(view,null,{
    history:() => changes.push([move.canUndo,move.canRedo]),
    stats:stats => assert.equal(stats.outside,0)
  })
  const edit = new Uint8Array(view.w*view.h), protect = edit.slice()
  const base = new ImageData(new Uint8ClampedArray(4*edit.length).fill(255),view.w,view.h)
  edit[43] = 255
  const doc = {edit,protect,base,result:base}
  move.start(doc)
  return {move,view,doc,changes}
}

test('cancelled and zero-distance gestures keep the redo branch and leave the document intact',() => {
  const {move,view,doc,changes} = fixture()
  const first = move.t
  move.set({...first,dx:6})
  assert.ok(move.step(true))
  const drag = view.drag = {type:'move',start:{x:3,y:2},t:move.t}
  move.drag(drag,{x:4,y:5})
  assert.equal(move.step(false),false)
  view.drag = null
  move.set(drag.t,false)
  move.record(first)
  move.set({...first,scale:1.00001})
  assert.deepEqual(changes,[[false,false],[true,false],[false,true]])
  assert.equal(move.image,doc.result)
  assert.ok(move.step(false))
  assert.equal(move.t.dx,6)
  assert.ok(doc.result.data.every(value => value===255))
})

test('undo between generated positions reuses both results with their own light visibility',() => {
  const {move,doc} = fixture()
  const layer = kind => LayerStack.make(kind,kind,move.source)
  const a = layer('repair'), b = layer('repair')
  move.set({...move.t,dx:2})
  move.cacheRepair(a,layer('light'))
  move.lightToggle.onclick()
  move.set({...move.t,dx:4})
  assert.equal(move.needsRepair,true)
  move.cacheRepair(b,layer('light'))
  move.preview()
  assert.ok(move.step(true))
  assert.equal(move.background,a)
  assert.equal(move.effect.visible,false)
  assert.equal(move.needsRepair,false)
  assert.ok(move.step(false))
  assert.equal(move.background,b)
  assert.equal(move.effect.visible,true)
  move.close()
  move.start(doc)
  assert.ok(!move.canUndo && !move.canRedo)
  move.set({...move.t,dx:4})
  assert.equal(move.needsRepair,true)
})

test('old previews are evicted within a bounded budget and the latest always survives',() => {
  const {move} = fixture()
  const patch = mb => ({part:{data:{byteLength:mb*1024*1024},mask:{byteLength:0}}})
  move.set({...move.t,dx:1})
  move.cacheRepair(patch(31),patch(2))
  move.set({...move.t,dx:2})
  move.cacheRepair(patch(32),null)
  assert.equal(move.needsRepair,false)
  move.step(true)
  assert.equal(move.needsRepair,true)
  move.cacheRepair(patch(65),null)
  assert.equal(move.needsRepair,false)
  move.step(false)
  assert.equal(move.needsRepair,true)
})
