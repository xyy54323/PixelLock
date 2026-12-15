'use strict'

const {utilityProcess} = require('electron')
const path = require('node:path')

// The renderer can submit a bounded raster and prompts, never paths or model
// bytes. Keep just one running job and the latest correction, even on slow CPUs.
function valid({rgba,width,height,points,box} = {}) {
  if (![width,height].every(n => Number.isInteger(n) && n > 0 && n <= 1024) ||
      Math.max(width,height) !== 1024 || !(rgba instanceof Uint8Array) ||
      rgba.byteLength !== width * height * 4) return false
  if (!Array.isArray(points) || !points.length || points.length > 64 ||
      !points.every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y) &&
        p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height && typeof p.positive === 'boolean') ||
      !points.some(p => p.positive)) return false
  return box == null || ([box.x,box.y,box.width,box.height].every(Number.isFinite) &&
    box.x >= 0 && box.y >= 0 && box.width > 0 && box.height > 0 &&
    box.x + box.width <= width + .001 && box.y + box.height <= height + .001)
}

function createSegmenter(root) {
  let child, active, queued, timer
  const stopped = {ok:false,error:'本地识别已停止，请重新选择。'}
  function stop(error = stopped) {
    clearTimeout(timer)
    const old = child
    child = null
    active?.resolve(error)
    queued?.resolve(error)
    active = queued = null
    old?.kill()
  }
  function submit(job) {
    clearTimeout(timer)
    active = job
    try {
      if (!child) {
        const proc = child = utilityProcess.fork(path.join(root,'smart','worker.cjs'),[],{
          serviceName:'PixelLock · 智能选择',stdio:'ignore'
        })
        const failed = () => {
          if (proc === child) stop({ok:false,error:'识别组件无法启动，请检查安装文件。'})
        }
        proc.on('exit',failed)
        proc.on('error',failed)
        proc.on('message',result => {
          if (child !== proc || !active) return
          clearTimeout(timer)
          active.resolve(result)
          active = null
          if (queued) {
            const next = queued
            queued = null
            submit(next)
          } else timer = setTimeout(stop,120000)
        })
      }
      timer = setTimeout(() => stop({ok:false,error:'识别超时，请缩小圈选范围再试。'}),45000)
      child.postMessage(job.input)
    } catch { stop() }
  }
  function run(input) {
    if (!input || !valid(input)) return {ok:false,error:'智能选择的图像或标记无效。'}
    return new Promise(resolve => {
      if (!active) submit({input,resolve})
      else {
        queued?.resolve(stopped)
        queued = {input,resolve}
      }
    })
  }
  return {run,stop}
}
module.exports = {createSegmenter}
