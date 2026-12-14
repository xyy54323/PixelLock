'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const childProcess = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const { openTransport } = require('../desktop/codex-process.cjs')

const cwd = path.join(process.cwd(), 'test-output')
const root = path.join(path.parse(cwd).root, 'mock installation')
const executable = path.join(root, 'codex.exe')

function simulate(t, environment = {}) {
  const previous = process.env
  process.env = environment
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stdin = new PassThrough()
  child.pid = 123
  child.kill = t.mock.fn()
  child.unref = t.mock.fn()
  const spawn = t.mock.method(childProcess, 'spawn', () => child)
  const messages = [], errors = []
  const handlers = {
    cwd, onMessage: value => messages.push(value), onError: error => errors.push(error)
  }
  t.after(() => {
    process.env = previous
    child.emit('close', 0)
  })
  return { child, spawn, messages, errors, handlers }
}

test('uses stdio directly, keeps the local profile and drops API keys and parent session secrets', t => {
  const { child, spawn, handlers, errors } = simulate(t, {
    PATH: ['.', '', cwd, path.dirname(cwd), root].join(path.delimiter),
    USERPROFILE: root, CODEX_HOME: path.join(root, 'profile'),
    OPENAI_API_KEY: 'secret', CODEX_API_KEY: 'secret', openai_auth_token: 'secret',
    CODEX_SESSION_ID: 'session', CODEX_APP_TOOLS_PIPE_PATH: 'pipe',
    NODE_OPTIONS: '--import unsafe', AWS_SECRET_ACCESS_KEY: 'secret'
  })
  const transport = openTransport({ ...handlers, executable })
  const [file, args, options] = spawn.mock.calls[0].arguments
  assert.equal(file, executable)
  assert.deepEqual(args, [
    'app-server', '--stdio', '-c', 'features.shell_tool=false', '-c', 'features.apps=false',
    '-c', 'features.plugins=false', '-c', 'features.multi_agent=false', '-c', 'web_search="disabled"'
  ])
  assert.deepEqual(options, {
    cwd, env: { USERPROFILE: root, CODEX_HOME: path.join(root, 'profile'), PATH: root },
    shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']
  })
  const request = { id: 1, method: 'initialize', params: { text: '一行\n两行' } }
  transport.send(request)
  assert.equal(child.stdin.read().toString(), JSON.stringify(request) + '\n')
  transport.close()
  transport.close()
  assert.ok(child.stdin.writableEnded)
  assert.throws(() => transport.send(request), /关闭/)
  child.emit('close', 0)
  assert.equal(errors.length, 0)
})

test('prefers the active Codex desktop build before other binaries and newer inactive builds', t => {
  const bin = path.join(root, 'OpenAI', 'Codex', 'bin')
  const active = path.join(bin, 'active')
  const { spawn, handlers } = simulate(t, {
    LOCALAPPDATA: root, PATH: [root, active].join(path.delimiter)
  })
  t.mock.method(fs, 'statSync', file => ({ isFile: () => true, mtimeMs: file.includes('newest') ? 10 : 1 }))
  t.mock.method(fs, 'readdirSync', () => [{ name: 'newest', isDirectory: () => true }])
  openTransport(handlers).close()
  assert.equal(spawn.mock.calls[0].arguments[0], path.join(active, 'codex.exe'))
})

test('finds the native npm executable without starting a script, Node or a shell', t => {
  const { spawn, handlers } = simulate(t, { PATH: root })
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  const triple = (arch === 'arm64' ? 'aarch64' : 'x86_64') + '-pc-windows-msvc'
  const file = path.join(root, 'node_modules', '@openai', 'codex', 'node_modules', '@openai',
    'codex-win32-' + arch, 'vendor', triple, 'bin', 'codex.exe')
  t.mock.method(fs, 'existsSync', () => true)
  t.mock.method(fs, 'statSync', name => name === file ? { isFile: () => true } : undefined)
  openTransport(handlers).close()
  assert.equal(spawn.mock.calls[0].arguments[0], file)
})

test('will not discover Codex in the workspace or through a relative executable override', t => {
  const { spawn, handlers } = simulate(t, {
    PATH: [cwd, '.', '', 'bin', process.cwd(), path.join(cwd, 'bin')].join(path.delimiter)
  })
  t.mock.method(fs, 'statSync', () => ({ isFile: () => true }))
  assert.throws(() => openTransport(handlers), /未找到 Codex/)
  assert.throws(() => openTransport({ ...handlers, executable: 'codex.exe' }), /路径/)
  assert.equal(spawn.mock.callCount(), 0)
})

test('parses split UTF-8, CRLF, several messages per chunk and a large response', t => {
  const { child, messages, handlers, errors } = simulate(t)
  const transport = openTransport({ ...handlers, executable })
  const payload = 'X'.repeat(2 * 1024 * 1024)
  const bytes = Buffer.from('{"text":"叠像"}\r\n\n{"id":2}\n{"result":"' + payload + '"}\n')
  const split = bytes.indexOf('叠') + 1
  child.stdout.emit('data', bytes.subarray(0, split))
  for (let start = split; start < bytes.length; start += 8192) {
    child.stdout.emit('data', bytes.subarray(start, start + 8192))
  }
  assert.deepEqual(messages, [{ text: '叠像' }, { id: 2 }, { result: payload }])
  assert.equal(errors.length, 0)
  transport.close()
})

test('limits a single unterminated line in bytes even across many chunks', t => {
  const { child, handlers, errors } = simulate(t)
  openTransport({ ...handlers, executable })
  const chunk = Buffer.alloc(256 * 1024, 65)
  for (let i = 0; i < 256; i++) child.stdout.emit('data', chunk)
  assert.equal(errors.length, 0)
  child.stdout.emit('data', Buffer.from('A'))
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /64 MiB/)
})

test('protocol errors close once without leaking received content or stderr details', t => {
  const { child, handlers, errors, messages } = simulate(t)
  openTransport({ ...handlers, executable })
  child.stdout.emit('data', Buffer.from('secret material\n{"id":1}\n'))
  child.stdin.emit('error', new Error('private path'))
  child.emit('error', new Error('private path'))
  child.emit('close', 1)
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /格式/)
  assert.doesNotMatch(errors[0].message, /secret|private/)
  assert.equal(messages.length, 0)
  assert.ok(child.stdin.writableEnded)
})

test('unexpected process termination reports an error and removes the cleanup listener', t => {
  const { child, handlers, errors } = simulate(t)
  const before = process.listenerCount('exit')
  openTransport({ ...handlers, executable })
  child.emit('close', 5)
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /退出码 5/)
  assert.equal(process.listenerCount('exit'), before)
})

test('close waits for process exit and bounds cleanup time for a stalled server', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { child, handlers, errors } = simulate(t)
  const transport = openTransport({ ...handlers, executable })
  const stopped = transport.close()
  assert.equal(transport.close(), stopped)
  let finished = false
  stopped.then(() => { finished = true })
  await Promise.resolve()
  assert.equal(finished, false)
  t.mock.timers.tick(1200)
  assert.equal(child.kill.mock.callCount(), 1)
  assert.equal(finished, false)
  t.mock.timers.tick(1200)
  await stopped
  assert.equal(child.unref.mock.callCount(), 1)
  assert.equal(errors.length, 0)
})
