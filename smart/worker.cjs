'use strict'

// Private Electron utility process. No network, filesystem paths or user
// preferences cross the renderer bridge. The most recent embedding is reused
// while the user adds positive/negative points to the same region.
const {createHash} = require('node:crypto')
const {models,verified} = require('./models.cjs')
let ort,encoder,decoder,cache
const tensor = (data,shape) => new ort.Tensor('float32',Float32Array.from(data),shape)

async function load() {
  ort = require('onnxruntime-node')
  const options = {
    executionProviders:['cpu'], intraOpNumThreads:4, interOpNumThreads:1,
    enableCpuMemArena:false, logSeverityLevel:3
  }
  encoder = await ort.InferenceSession.create(verified(models[0]),options)
  decoder = await ort.InferenceSession.create(verified(models[1]),options)
}

async function embed({rgba,width,height}) {
  const key = width + 'x' + height + ':' + createHash('sha256').update(rgba).digest('hex')
  if (cache?.key === key) return cache.embedding
  const rgb = new Float32Array(width * height * 3)
  for (let i = 0, j = 0; i < rgba.length; i += 4) {
    const a = rgba[i+3] / 255, gray = 128 * (1-a)
    rgb[j++] = rgba[i] * a + gray
    rgb[j++] = rgba[i+1] * a + gray
    rgb[j++] = rgba[i+2] * a + gray
  }
  const input = new ort.Tensor('float32',rgb,[height,width,3])
  const {image_embeddings:embedding} = await encoder.run({input_image:input})
  cache = {key,embedding}
  return embedding
}

// Drop small isolated patches such as a glint beside the selected boat.
// Prompted details and substantial separate parts must survive the cleanup.
function removeSpecks(mask,width,height,points,area) {
  const limit = Math.min(1024,Math.floor(area * .02))
  if (limit < 2) return
  const queue = new Uint32Array(area)
  for (const {x,y,positive} of points) {
    const p = Math.min(height-1,Math.floor(y))*width + Math.min(width-1,Math.floor(x))
    if (positive && mask[p]) mask[p] = 254
  }
  for (let seed = 0; seed < mask.length; seed++) {
    if (mask[seed] < 254) continue
    let size = 1, prompted = mask[seed] === 254
    queue[0] = seed
    mask[seed] = 1
    for (let head = 0; head < size; head++) {
      const p = queue[head], x = p % width
      const left = x ? -1 : 0, right = x+1 < width ? 1 : 0
      for (let row = p-width; row <= p+width; row += width) {
        if (row < 0 || row >= mask.length) continue
        for (let j = row + left; j <= row + right; j++) {
          if (mask[j] < 254) continue
          if (mask[j] === 254) prompted = true
          mask[j] = 1
          queue[size++] = j
        }
      }
    }
    if (!prompted && size < limit) for (let i = 0; i < size; i++) mask[queue[i]] = 0
  }
  for (let i = 0; i < mask.length; i++) if (mask[i]) mask[i] = 255
}

// A single pixel may describe a detail as well as the whole object. Prefer
// a complete object when scores are close, but reject background floods and
// candidates contradicting user corrections.
function choose({width,height,points,box},logits,scores) {
  const n = width * height
  let best = -Infinity, start = -1, selected = 0
  for (let k = 0; k < scores.length; k++) {
    const offset = n * k
    let area = 0, left = width, right = -1, top = height, bottom = -1
    for (let y = 0, i = offset; y < height; y++) {
      for (let x = 0; x < width; x++, i++) {
        if (logits[i] <= 0) continue
        area++
        if (x < left) left = x
        if (x > right) right = x
        if (y < top) top = y
        bottom = y
      }
    }
    if (!area || area > n * .94) continue
    let score = scores[k]
    let hits = 0
    for (const p of points) {
      const x = Math.min(width-1,Math.floor(p.x)), y = Math.min(height-1,Math.floor(p.y))
      const on = logits[offset+y*width+x] > 0
      if (p.positive && on) hits++
      if (on !== p.positive) score -= p.positive ? .3 : .7
    }
    if (!hits && !box) continue
    if (box) {
      const w = right+1-left, h = bottom+1-top
      const overlapX = Math.max(0,Math.min(right+1,box.x+box.width) - Math.max(left,box.x))
      const overlapY = Math.max(0,Math.min(bottom+1,box.y+box.height) - Math.max(top,box.y))
      const coverage = overlapX*overlapY / (w*h)
      if (coverage < .42) continue
      score += .17 * (overlapX * overlapY) / (box.width * box.height) - (1-coverage) * .5
    } else {
      // Penalize masks spread over unrelated parts of the image. SAM's
      // widest candidate sometimes groups foreground objects with the sky.
      const extent = (right+1-left)*(bottom+1-top)
      if (area > n * .6) score -= .4
      if (extent > n * .3 && area < extent * .36) score -= .18
      if (k === 3 && extent < n * .3 && area >= extent * .28) score += .08
      if (points.length > 1 && k === 0) score += .04
    }
    if (score > best) { best = score; start = offset; selected = area }
  }
  if (start < 0) return {ok:false,error:'没能分清物体边缘，请沿物体外侧粗圈一遍。'}
  const mask = new Uint8Array(n)
  for (let i = 0; i < n; i++) if (logits[start+i] > 0) mask[i] = 255
  removeSpecks(mask,width,height,points,selected)
  return {ok:true,mask,width,height}
}

async function segment(input) {
  if (!decoder) await load()
  const {width,height,points,box} = input
  const embedding = await embed(input)
  const coords = [], labels = []
  for (const p of points) {
    coords.push(p.x,p.y)
    labels.push(p.positive ? 1 : 0)
  }
  if (box) {
    coords.push(box.x,box.y,box.x+box.width,box.y+box.height)
    labels.push(2,3)
  } else {
    coords.push(0,0)
    labels.push(-1)
  }
  const output = await decoder.run({
    image_embeddings:embedding, point_coords:tensor(coords,[1,labels.length,2]),
    point_labels:tensor(labels,[1,labels.length]), mask_input:tensor(new Float32Array(256*256),[1,1,256,256]),
    has_mask_input:tensor([0],[1]), orig_im_size:tensor([height,width],[2])
  },['masks','iou_predictions'])
  return choose(input,output.masks.data,output.iou_predictions.data)
}

if (process.parentPort) process.parentPort.on('message',async ({data}) => {
  try { process.parentPort.postMessage(await segment(data)) }
  catch {
    process.parentPort.postMessage({ok:false,error:decoder ? '识别失败，请重新圈选。' : '无法加载本地模型，请检查安装文件。'})
  }
})
module.exports = {segment,choose}
