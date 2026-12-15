'use strict'
const { app, BrowserWindow, dialog, ipcMain, Menu, protocol, safeStorage, session } = require('electron')
const { readFile, writeFile } = require('node:fs/promises')
const { mkdirSync } = require('node:fs')
const path = require('node:path')
const { runCodex } = require('./codex.cjs')
const { runApi } = require('./api.cjs')
const { createApiSettings } = require('./api-settings.cjs')
const { createSegmenter } = require('./segment.cjs')

// Keep cache and preferences on the installation drive, outside the
// executable folder so replacing the application cannot erase them.
if (process.platform === 'win32') {
  const folder = path.dirname(process.execPath)
  const testProfile = process.env.PIXELLOCK_TEST === 'hidden' && process.env.PIXELLOCK_TEST_PROFILE
  const profile = app.isPackaged ? path.join(folder, '..', 'PixelLockData') :
    testProfile || path.join(__dirname, '..', 'test-output', 'profile')
  if (!app.isPackaged || path.parse(folder).root.toLowerCase() !== path.parse(app.getPath('home')).root.toLowerCase()) {
    mkdirSync(profile, { recursive:true })
    app.setPath('userData', profile)
    app.setPath('sessionData', profile)
    app.setPath('crashDumps', path.join(profile, 'Crashpad'))
    app.setAppLogsPath(path.join(profile, 'logs'))
  }
}

const home = 'pixellock://editor/index.html'
const root = path.join(__dirname, '..')
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' }
protocol.registerSchemesAsPrivileged([{
  scheme: 'pixellock', privileges: { standard: true, secure: true, supportFetchAPI: true }
}])

// Local, read-only application resources. Never resolve arbitrary file URLs.
async function serve(request) {
  const { hostname, pathname } = new URL(request.url)
  const allowed = /^\/(index\.html|style\.css|js\/[a-z-]+\.js|assets\/mark\.svg)$/
  if (hostname !== 'editor' || !allowed.test(pathname)) return new Response(null, { status: 404 })
  try {
    const resource = await readFile(path.join(root, pathname))
    return new Response(resource, {
      headers: {
        'Content-Type': mime[path.extname(pathname)] + '; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
      }
    })
  } catch { return new Response(null, { status: 404 }) }
}

let windowRef
let dirty = false
let activeJob = null
const settings = createApiSettings({directory:app.getPath('userData'),safeStorage})
function trusted(event) {
  return windowRef && event.sender === windowRef.webContents &&
    event.senderFrame === windowRef.webContents.mainFrame && event.senderFrame.url === home
}
ipcMain.on('editor:modified', (event, modified) => {
  if (trusted(event)) dirty = modified === true
})
const segmenter = createSegmenter(app.isPackaged ? process.resourcesPath : root)
ipcMain.handle('smart:segment', (event, input) => {
  if (!trusted(event)) return {ok:false,error:'无法识别当前窗口。'}
  return segmenter.run(input)
})
app.on('before-quit', () => segmenter.stop())
ipcMain.handle('codex:status', async event => {
  if (!trusted(event)) return {ok:false,error:'无法识别当前窗口。'}
  return runCodex({ directory:path.join(app.getPath('userData'),'codex') })
})
// Normal reads never return secrets. Explicit reveal is gated by a trusted
// click in the isolated preload and the exact saved destination here.
ipcMain.handle('api:reveal', async (event, expected) => {
  if (!trusted(event) || activeJob) return null
  try {
    const {key} = await settings.resolve(expected)
    return trusted(event) ? key : null
  } catch { return null }
})
for (const action of ['read','save','clear','models']) {
  ipcMain.handle('api:' + action, async (event, input) => {
    if (!trusted(event)) return {ok:false,error:'无法识别当前窗口。'}
    if (activeJob && action !== 'read') return {ok:false,error:'请等待当前生成任务完成。'}
    try {
      if (action === 'models') return await runApi({config:await settings.forModels(input)})
      return await settings[action](input)
    } catch (err) { return {ok:false,error:err.message} }
  })
}

async function generate(event, request, api) {
  if (!trusted(event) || !request) return {ok:false,error:'无效的生图请求。'}
  if (activeJob) return {ok:false,error:'已有一个生成任务正在运行。'}
  const job = new AbortController()
  activeJob = job
  try {
    const options = {
      request,
      signal:job.signal,
      progress:step => {
        if (activeJob === job && !job.signal.aborted && !event.sender.isDestroyed()) {
          event.sender.send('generation:progress',step)
        }
      }
    }
    const output = api
      ? await runApi({...options,config:await settings.resolve(request.config)})
      : await runCodex({...options,directory:path.join(app.getPath('userData'),'codex')})
    return job.signal.aborted ? {ok:false,canceled:true} : output
  } catch (err) {
    return {ok:false,error:err.message}
  } finally {
    activeJob = null
  }
}
ipcMain.handle('codex:generate', (event, request) => generate(event,request,false))
ipcMain.handle('api:generate', (event, request) => generate(event,request,true))
ipcMain.handle('generation:cancel', event => {
  if (!trusted(event) || !activeJob) return false
  activeJob.abort()
  return true
})
ipcMain.handle('editor:save', async (event, name, png) => {
  if (!trusted(event) || typeof name !== 'string' || !(png instanceof Uint8Array) ||
      png.length > 160 * 1024 * 1024 || png.length < 33 ||
      !Buffer.from(png.buffer, png.byteOffset, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) {
    throw new Error('无效的导出数据')
  }
  const safe = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').slice(0, 90)
  const result = await dialog.showSaveDialog(windowRef, {
    title: '导出合成图', defaultPath: path.join(app.getPath('pictures'), safe + '-合成.png'),
    filters: [{ name: 'PNG 图片', extensions: ['png'] }], properties: ['showOverwriteConfirmation']
  })
  if (result.canceled || !result.filePath) return null
  if (path.extname(result.filePath).toLowerCase() !== '.png') throw new Error('请使用 .png 扩展名')
  await writeFile(result.filePath, png)
  return path.basename(result.filePath)
})

function openWindow() {
  dirty = false
  const offscreen = process.env.PIXELLOCK_TEST === 'hidden'
  const win = new BrowserWindow({
    title: '叠像 · PixelLock', width: 1440, height: 940, minWidth: 944, minHeight: 620,
    show: false, backgroundColor: '#15171b', icon: path.join(root, 'assets/app.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#1b1d21', symbolColor: '#d8dadd', height: 56 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true,
      offscreen, backgroundThrottling: !offscreen
    }
  })
  windowRef = win
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  if (!offscreen) win.once('ready-to-show', () => win.show())
  win.on('close', event => {
    if (!dirty && !activeJob) return
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question', title: '退出叠像', message: activeJob ? '正在生成图片，确定停止并退出？' : '当前编辑还没有导出，确定退出？',
      detail: '退出后，当前蒙版、候选图和对齐参数会丢失。', buttons: ['继续编辑', '放弃并退出'],
      defaultId: 0, cancelId: 0
    })
    if (choice !== 1) event.preventDefault()
    else activeJob?.abort()
  })
  win.on('closed', () => { activeJob?.abort(); segmenter.stop(); windowRef = null })
  win.webContents.on('render-process-gone', () => activeJob?.abort())
  win.loadURL(home)
}
app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  app.setAppUserModelId('local.pixellock.editor')
  protocol.handle('pixellock', serve)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, reject) => reject(false))
  openWindow()
})
app.on('window-all-closed', () => {
  if (!activeJob) return app.quit()
  activeJob.abort()
  const limit = Date.now() + 4500
  const timer = setInterval(() => {
    if (!activeJob || Date.now() >= limit) {
      clearInterval(timer)
      app.quit()
    }
  }, 100)
})
