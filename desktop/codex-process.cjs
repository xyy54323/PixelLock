'use strict'

const fs = require('node:fs')
const path = require('node:path')
const childProcess = require('node:child_process')
const { TextDecoder } = require('node:util')

const maxLine = 64 * 1024 * 1024
const allowedEnv = new Set([
  'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)',
  'USERPROFILE', 'USERNAME', 'HOMEDRIVE', 'HOMEPATH', 'HOME', 'LOCALAPPDATA', 'APPDATA',
  'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'CODEX_HOME',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'SSL_CERT_FILE', 'SSL_CERT_DIR'
])

function absolute(value) {
  if (!value || !path.isAbsolute(value)) return false
  // Reject UNC paths and drive-relative paths such as "\\bin".
  return process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(value)
}

function canonical(file) {
  try { return fs.realpathSync.native(file) } catch { return path.normalize(file) }
}

function within(folder, file) {
  const relative = path.relative(folder, file)
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
}

function environment(cwd) {
  // Codex reads its own login from the normal profile. Never copy arbitrary
  // credentials, API keys, parent-session pipes or Node startup hooks.
  const env = {}
  for (const [key, value] of Object.entries(process.env)) {
    const name = key.toUpperCase()
    if (allowedEnv.has(name) && (name !== 'CODEX_HOME' || absolute(value))) env[name] = value
  }
  const excluded = [canonical(process.cwd()), canonical(cwd)]
  const safe = file => absolute(file) && !excluded.some(dir => within(dir, file))
  const paths = (process.env.PATH || '').split(path.delimiter)
    .map(entry => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter(absolute).map(canonical).filter(safe)
  env.PATH = [...new Set(paths)].join(path.delimiter)
  return { env, paths, safe }
}

function findExecutable({ env, paths, safe }) {
  function candidate(file) {
    if (!safe(file)) return
    const info = fs.statSync(file, { throwIfNoEntry: false })
    if (info?.isFile() && safe(canonical(file))) return { file, modified: info.mtimeMs }
  }
  function check(file) {
    // Missing, inaccessible or stale PATH entries should not stop discovery.
    try { return candidate(file) } catch { return undefined }
  }
  const local = env.LOCALAPPDATA
  if (absolute(local)) {
    const bin = path.join(local, 'OpenAI', 'Codex', 'bin')
    for (const dir of paths) {
      if (path.relative(bin, path.dirname(dir)) !== '') continue
      const active = check(path.join(dir, 'codex.exe'))
      if (active) return active.file
    }
    let versions = []
    try { versions = fs.readdirSync(bin, { withFileTypes: true }) } catch {}
    const newest = versions.filter(dir => dir.isDirectory())
      .map(dir => check(path.join(bin, dir.name, 'codex.exe'))).filter(Boolean)
      .sort((a, b) => b.modified - a.modified)[0]
    if (newest) return newest.file
  }
  for (const dir of paths) {
    const found = check(path.join(dir, 'codex.exe'))
    if (found) return found.file
  }
  // npm's .cmd / .ps1 shims require a shell and Node. Locate their native
  // executable instead, including nested and hoisted platform packages.
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  const triple = (arch === 'arm64' ? 'aarch64' : 'x86_64') + '-pc-windows-msvc'
  const platform = 'codex-win32-' + arch
  const prefixes = new Set(paths)
  if (absolute(env.APPDATA)) prefixes.add(path.join(env.APPDATA, 'npm'))
  for (const dir of prefixes) {
    const scope = path.join(dir, 'node_modules', '@openai')
    if (!fs.existsSync(scope)) continue
    const pkg = path.join(scope, 'codex')
    for (const root of [path.join(pkg, 'node_modules', '@openai', platform), path.join(scope, platform), pkg]) {
      for (const folder of ['bin', 'codex']) {
        const found = check(path.join(root, 'vendor', triple, folder, 'codex.exe'))
        if (found) return found.file
      }
    }
  }
  throw new Error('未找到 Codex，请安装或更新官方 Codex 客户端，登录 ChatGPT 后重试。')
}

// Only the main process supplies these arguments. Executable overrides are
// for trusted callers such as tests and must never come from the renderer.
function openTransport({ cwd, onMessage, onError, executable }) {
  if (!absolute(cwd)) throw new Error('Codex 工作目录无效。')
  const options = environment(cwd)
  const file = executable ?? findExecutable(options)
  if (!absolute(file)) throw new Error('Codex 程序路径无效。')
  let child
  const launchError = '无法启动 Codex，请检查官方客户端是否已正确安装。'
  try {
    child = childProcess.spawn(file, [
      'app-server', '--stdio',
      '-c', 'features.shell_tool=false', '-c', 'features.apps=false',
      '-c', 'features.plugins=false', '-c', 'features.multi_agent=false',
      '-c', 'web_search="disabled"'
    ], {
      cwd, env: options.env, shell: false, windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore']
    })
  } catch { throw new Error(launchError) }

  let closed = false, timer, deadline, line = '', bytes = 0
  let resolveClose
  const stopped = new Promise(resolve => { resolveClose = resolve })
  const decoder = new TextDecoder('utf-8', { fatal: true })

  function terminate() {
    if (child.pid && child.exitCode == null && child.signalCode == null) {
      try { child.kill('SIGKILL') } catch {}
    }
  }
  function close() {
    if (closed) return stopped
    closed = true
    line = ''
    // Let the server flush on EOF, but do not leave a stalled process behind.
    timer = setTimeout(terminate, 1200)
    deadline = setTimeout(() => {
      child.stdin.destroy()
      child.stdout.destroy()
      child.unref()
      resolveClose()
    }, 2400)
    try { child.stdin.end() } catch { terminate() }
    return stopped
  }
  function fail(message) {
    if (closed) return
    close()
    onError(new Error(message))
  }
  function send(message) {
    if (closed || !child.stdin.writable) throw new Error('Codex 连接已关闭。')
    const json = JSON.stringify(message)
    if (!json || Buffer.byteLength(json) > maxLine) throw new Error('Codex 请求无效或超过 64 MiB。')
    child.stdin.write(json + '\n')
  }

  process.once('exit', terminate)
  child.on('error', () => fail(launchError))
  child.stdin.on('error', () => fail('向 Codex 发送数据失败。'))
  child.stdout.on('error', () => fail('读取 Codex 响应失败。'))
  child.once('close', code => {
    fail(bytes ? 'Codex 返回了不完整的数据。' : 'Codex 进程意外结束' + (Number.isInteger(code) ? '（退出码 ' + code + '）' : '') + '。')
    clearTimeout(timer)
    clearTimeout(deadline)
    process.off('exit', terminate)
    resolveClose()
  })

  // Limit bytes before decoding, including lines split across many chunks.
  // Never log the response text, stderr or JSON parsing diagnostics.
  child.stdout.on('data', chunk => {
    let start = 0
    while (!closed && start < chunk.length) {
      const lf = chunk.indexOf(10, start)
      const end = lf < 0 ? chunk.length : lf
      bytes += end - start
      if (bytes > maxLine) return fail('Codex 单条响应超过 64 MiB。')
      let message
      try {
        line += decoder.decode(chunk.subarray(start, end), { stream: lf < 0 })
        if (lf < 0) return
        start = lf + 1
        const json = line
        bytes = 0
        line = ''
        if (!json || json === '\r') continue
        message = JSON.parse(json)
        if (!message || typeof message !== 'object' || Array.isArray(message)) throw new Error()
      } catch { return fail('Codex 返回的数据格式无效，请检查客户端版本。') }
      onMessage(message)
    }
  })
  return { send, close }
}

module.exports = { openTransport }
