const test = require('node:test')
const assert = require('node:assert/strict')
const { choose } = require('../smart/worker.cjs')

const width = 12, height = 10
const click = {x:5.7, y:4.3, positive:true}
const tower = (x,y) => x >= 4 && x <= 6 && y >= 3 && y <= 7
const window = (x,y) => x === 5 && y === 4
const sky = (x,y) => tower(x,y) || (y === 0 && (x === 0 || x === 11))

// Model output is a contiguous stack of unthresholded masks and one score per mask.
function predict(candidates, points = [click], box = null) {
  const logits = new Float32Array(width * height * candidates.length)
  const scores = Float32Array.from(candidates, ([score]) => score)
  let i = 0
  for (const [,contains] of candidates) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) logits[i++] = contains(x,y) ? .8 : -.2
    }
  }
  return choose({width,height,points,box},logits,scores)
}

function expectMask(result, contains) {
  const mask = Uint8Array.from({length:width * height}, (_,i) =>
    contains(i % width, Math.floor(i / width)) ? 255 : 0)
  assert.deepEqual(result, {ok:true, width, height, mask})
}

test('empty masks, full-frame floods and masks missing the click are rejected', () => {
  for (const shape of [() => false, () => true, x => x < 3]) {
    assert.equal(predict([[.99,shape]]).ok, false)
  }
})

test('a compact whole object beats a tiny detail and a higher-scoring mask with scattered sky', () => {
  expectMask(predict([[.84,window],[.94,sky],[.99,x => x < 3],[.8,tower]]), tower)
})

test('a negative correction changes the winning mask while preserving the positive point', () => {
  const candidates = [[.94,tower],[.71,window]]
  expectMask(predict(candidates), tower)
  expectMask(predict(candidates, [click, {x:6.1,y:4.7,positive:false}]), window)
})

test('a lasso box rejects a candidate extending far outside even when it contains the click', () => {
  const box = {x:4,y:3,width:3,height:5}
  const spill = (x,y) => y >= 3 && y <= 7
  assert.equal(predict([[.99,spill]], [click], box).ok, false)
  expectMask(predict([[.99,spill],[.64,tower]], [click], box), tower)
})

test('a detached glint is dropped unless explicitly marked as part of the object', () => {
  const width=20, height=15
  const values = new Float32Array(width*height)
  values.fill(1,0,160)
  values[299] = 1
  const predict = points => choose({width,height,points},values,[.9]).mask
  const clean = predict([click])
  assert.equal(clean[299],0)
  assert.equal(clean[0],255)
  assert.equal(predict([click,{x:19,y:14,positive:true}])[299],255)
})
