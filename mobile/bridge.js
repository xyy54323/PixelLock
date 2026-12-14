// The native client owns credentials, network requests and the save picker.
// Only a deliberate reveal gesture can read the stored key into the form.
(() => {
  'use strict'
  const requests = new Map()
  let serial = 0, revealClick
  function call(method, payload = {}) {
    return new Promise((resolve,reject) => {
      const id = String(++serial)
      requests.set(id,{resolve,reject,chunks:[]})
      try { window.PixelLock.request(id,method,JSON.stringify(payload)) }
      catch {
        requests.delete(id)
        reject(new Error('无法连接手机端服务，请重新打开应用。'))
      }
    })
  }
  window.nativePart = (id,base64) => {
    const job = requests.get(String(id))
    if (!job) return
    try {
      const raw = atob(base64), bytes = new Uint8Array(raw.length)
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
      job.chunks.push(bytes)
    } catch {
      requests.delete(String(id))
      job.reject(new Error('接收图片失败，请检查服务返回格式。'))
    }
  }
  window.nativeResult = (id,response) => {
    const job = requests.get(String(id))
    if (!job) return
    requests.delete(String(id))
    try {
      const result = typeof response === 'string' ? JSON.parse(response) : response
      if (job.chunks.length && result.ok) result.image = new Blob(job.chunks)
      job.resolve(result)
    } catch { job.reject(new Error('手机端返回的数据无效。')) }
  }
  window.addEventListener('click',e => {
    if (e.isTrusted && e.target.closest?.('#apiDialog[open] #toggleApiKey')) revealClick = e
  },true)
  const settings = document.getElementById('apiDialog')
  new MutationObserver(() => {
    call('privacy',{enabled:settings.open}).catch(() => {})
  }).observe(settings,{attributes:true,attributeFilter:['open']})
  function base64(blob) {
    return new Promise((resolve,reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result.split(',')[1])
      reader.onerror = () => reject(new Error('无法读取图片。'))
      reader.readAsDataURL(blob)
    })
  }
  // Common API settings page, backed entirely by Android on this platform.
  window.desktop = {
    readApi:() => call('readApi'),
    saveApi:input => call('saveApi',input),
    clearApi:() => call('clearApi'),
    fetchModels:input => call('fetchModels',input),
    revealApiKey:async ({baseUrl,model}) => {
      if (!revealClick?.eventPhase) return null
      revealClick = null
      return (await call('revealApiKey',{baseUrl,model})).key
    }
  }
  window.Phone = {
    base64,
    generate:request => call('generate',request),
    cancel:() => call('cancel'),
    exit:() => call('exit'),
    async save(name,blob) {
      // Each slice ends on a full Base64 quantum except for the last one.
      const size = 144 * 1024
      let offset = 0
      for (let i = 0; i < blob.size; i += size) {
        const data = await base64(blob.slice(i,i+size))
        const part = await call('savePart',{offset,data})
        if (!part.ok) return part
        offset += data.length
      }
      return call('save',{name})
    }
  }
})()
