'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { runCodex } = require('../desktop/codex.cjs')

// Three distinct 1×1 PNGs. No external client, model, account or network.
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAAklEQVR4nGKkkSsAAAALSURBVGP8z8DwHwAFBQIAJ2rzDgAAAABJRU5ErkJggg==', 'base64')
const mask = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAAklEQVR4nGKkkSsAAAALSURBVGP8////fwAKAAP+trwxWQAAAABJRU5ErkJggg==', 'base64')
const blue = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAAklEQVR4nGKkkSsAAAALSURBVGNkYPj/HwADBwIASITFvQAAAABJRU5ErkJggg=='
const input = { prompt: '把红色改成蓝色', image, mask }
const ids = { threadId: 'thread-1', turnId: 'turn-1' }
const generated = { id: 'g1', type: 'imageGeneration', status: 'completed' }

function fixture(t) {
  const output = path.resolve(__dirname, '..', 'test-output')
  fs.mkdirSync(output, { recursive: true })
  const home = fs.mkdtempSync(path.join(output, 'protocol-'))
  const directory = path.join(home, 'jobs')
  fs.mkdirSync(directory)
  t.after(() => {
    fs.rmdirSync(directory)
    fs.rmdirSync(home)
  })

  async function run(options = {}) {
    const sent = [], progress = [], files = []
    const controller = new AbortController()
    let cwd, closed = 0
    function transport({ cwd: job, onMessage }) {
      cwd = job
      const notify = (method, params) => onMessage({ method, params: { ...ids, ...params } })
      return {
        close() { closed++ },
        send(message) {
          sent.push(message)
          const { method, id, params } = message
          const reply = result => onMessage({ id, result })
          if (method === 'initialize') reply({ codexHome: home })
          if (method === 'account/read') reply({ account: options.account ?? { type: 'chatgpt' } })
          if (method === 'experimentalFeature/list') {
            if (!params.cursor) reply({ data: [], nextCursor: 'page2' })
            else reply({ data: [{ name: 'image_generation', enabled: options.enabled !== false }] })
          }
          if (method === 'thread/start') reply({
            thread: { id: ids.threadId }, modelProvider: 'openai', approvalPolicy: 'never',
            sandbox: { type: 'readOnly', networkAccess: false }, ...options.thread
          })
          if (method === 'turn/start') {
            for (const part of params.input) {
              if (part.type === 'localImage') {
                assert.equal(path.dirname(part.path), job)
                files.push(fs.readFileSync(part.path))
              }
            }
            reply({ turn: { id: ids.turnId } })
            options.events?.(notify, onMessage, controller)
          }
        }
      }
    }
    const request = options.check ? undefined : options.request ?? input
    const result = await runCodex({
      directory, request, transport, progress: stage => progress.push(stage),
      signal: controller.signal, timeout: options.timeout ?? 1000
    })
    assert.equal(closed, cwd ? 1 : 0)
    assert.deepEqual(fs.readdirSync(directory), [], 'temporary inputs and job directory must be removed')
    return { result, sent, progress, files, cwd, params: method => sent.find(m => m.method === method)?.params }
  }
  return { home, run }
}

test('status checks ChatGPT login and paginated image generation capability without starting a thread', async t => {
  const { run } = fixture(t)
  const status = await run({ check: true })
  assert.deepEqual(status.result, { ok: true })
  assert.deepEqual(status.sent.map(m => m.method), [
    'initialize', 'initialized', 'account/read', 'experimentalFeature/list', 'experimentalFeature/list'
  ])
  assert.equal(status.params('initialize').clientInfo.version, require('../package.json').version)
  assert.deepEqual(status.params('account/read'), { refreshToken: false })
  assert.equal(status.sent.at(-1).params.cursor, 'page2')
  const key = await run({ account: { type: 'apiKey' } })
  assert.match(key.result.error, /登录 ChatGPT/)
  assert.equal(key.params('thread/start'), undefined)
  const disabled = await run({ enabled: false })
  assert.match(disabled.result.error, /未启用图片生成/)
  assert.equal(disabled.params('thread/start'), undefined)
})

test('rejects unsafe or incomplete thread settings before sending image paths', async t => {
  const { run } = fixture(t)
  for (const thread of [
    { sandbox: { type: 'workspaceWrite' } }, { sandbox: { type: 'readOnly', networkAccess: true } },
    { modelProvider: 'other' }, { approvalPolicy: 'on-request' }, { thread: {} }
  ]) {
    const call = await run({ thread })
    assert.match(call.result.error, /只读/)
    assert.equal(call.params('turn/start'), undefined)
  }
})

test('uses isolated read-only inputs, refuses approval requests and ignores other threads and turns', async t => {
  const { run } = fixture(t)
  const call = await run({ events(notify, receive) {
    receive({ id: 90, method: 'item/commandExecution/requestApproval', params: ids })
    const foreign = { ...generated, result: image.toString('base64') }
    notify('item/completed', { item: foreign, threadId: 'other' })
    notify('item/completed', { item: foreign, turnId: 'other' })
    notify('item/started', { item: { type: 'imageGeneration', id: generated.id } })
    notify('item/completed', { item: { ...generated, result: 'data:image/png;base64,' + blue } })
    notify('turn/completed', { turn: { id: ids.turnId, items: [] } })
  } })
  assert.deepEqual(call.result, { ok: true, image: Buffer.from(blue, 'base64') })
  assert.deepEqual(call.progress, ['preparing', 'sending', 'working', 'generating', 'receiving'])
  const thread = call.params('thread/start')
  assert.equal(thread.cwd, call.cwd)
  assert.equal(thread.sandbox, 'read-only')
  assert.equal(thread.approvalPolicy, 'never')
  assert.equal(thread.ephemeral, true)
  assert.equal(thread.config.features.shell_tool, false)
  assert.equal(call.sent.find(m => m.id === 90).error.code, -32601)
  const turn = call.params('turn/start')
  assert.equal(turn.threadId, ids.threadId)
  assert.deepEqual(turn.input.slice(0, 2), ['original.png', 'selection.png'].map(name =>
    ({ type: 'localImage', path: path.join(call.cwd, name) })))
  assert.ok(turn.input[2].text.includes(input.prompt))
  assert.deepEqual(call.files, [image, mask])
})

test('Codex separates an optional reference or aligned sketch from the guide, even without text', async t => {
  const {run} = fixture(t)
  const reference = Buffer.from(blue,'base64')
  for (const sketch of [false,true]) {
    const request = {image,mask,reference,sketch}
    const call = await run({request, events(notify) {
      notify('item/completed', { item: { ...generated, result: blue } })
    }})
    assert.equal(call.result.ok,true)
    assert.deepEqual(call.files,[image,reference,mask])
    assert.equal(call.sent.filter(m => m.method==='turn/start').length,1)
    const turn = call.params('turn/start')
    assert.deepEqual(turn.input.slice(0,-1).map(part=>path.basename(part.path)),
      ['original.png','reference.png','selection.png'])
    assert.match(turn.input.at(-1).text,/Image 3 is a black\/white/)
    const rules = call.params('thread/start').developerInstructions
    assert.match(rules,/Image 3 is a matching edit guide/)
    assert.match(rules,sketch ? /pixel for pixel/ : /rough sketch or a subject reference/)
    assert.doesNotMatch(rules,/Image 2 is a matching edit guide/)
  }
  const canceled = await run({request:{...input,reference},events(_notify,_receive,controller){controller.abort()}})
  assert.ok(canceled.result.canceled)
})

test('simple removal requests instruct Codex to match the actual surrounding texture in a single edit', async t => {
  const { run } = fixture(t)
  const request = { ...input, prompt: '去掉小船' }
  const call = await run({ request, events(notify) {
    notify('item/completed', { item: { ...generated, result: blue } })
  } })
  assert.equal(call.result.ok, true)
  const rules = call.params('thread/start').developerInstructions
  assert.match(rules, /scene-specific observations/)
  assert.match(rules, /same surface at the same depth/)
  assert.match(rules, /texture direction, spacing, scale/)
  assert.match(rules, /exactly one image tool call/)
  const turn = call.params('turn/start')
  assert.equal(turn.input.length, 3)
  assert.match(turn.input[2].text, /textures and how to join them at the boundary/)
  assert.ok(turn.input[2].text.endsWith(JSON.stringify(request.prompt)))
  assert.equal(call.sent.filter(m => m.method === 'turn/start').length, 1)
  assert.deepEqual(call.files, [image, mask])
})

test('smart move passes the confirmed description once without asking Codex to write another prompt', async t => {
  const { run } = fixture(t)
  const prompt = '保留新位置的两只飞鸟。\n只在选区内修补，保留云层。'
  const call = await run({request:{...input,prompt,move:true}, events(notify) {
    notify('item/completed',{item:{...generated,result:blue}})
  }})
  assert.ok(call.result.ok)
  assert.deepEqual(call.files,[image,mask])
  assert.equal(call.sent.filter(m => m.method==='turn/start').length,1)
  const rules = call.params('thread/start').developerInstructions
  assert.match(rules,/exactly one image tool call/)
  assert.match(rules,/white means editable, black means unchanged/)
  assert.match(rules,/verbatim/)
  assert.match(rules,/Do not run commands/)
  const text = call.params('turn/start').input.at(-1).text
  assert.ok(text.endsWith(JSON.stringify(prompt)))
  assert.doesNotMatch(rules + text,/scene-specific observations|describe the specific|water|shadow|reflection/i)
})

test('turn completion accepts explicit generated outputs only and leaves original files intact', async t => {
  const { home, run } = fixture(t)
  const folder = path.join(home, 'generated_images')
  fs.mkdirSync(folder)
  const inside = path.join(folder, 'result.png'), outside = path.join(home, 'other.png')
  fs.writeFileSync(inside, Buffer.from(blue, 'base64'))
  fs.writeFileSync(outside, image)
  const finish = item => run({ events(notify) {
    notify('turn/completed', { turn: { id: ids.turnId, items: [item] } })
  } })
  try {
    const saved = await finish({ ...generated, savedPath: inside })
    assert.deepEqual(saved.result, { ok: true, image: Buffer.from(blue, 'base64') })
    for (const item of [
      { ...generated, savedPath: outside }, { type: 'agentMessage', text: inside },
      { ...generated, result: 'invalid' }
    ]) assert.match((await finish(item)).result.error, /没有返回可用的图片/)
    assert.deepEqual(fs.readFileSync(inside), Buffer.from(blue, 'base64'))
    assert.deepEqual(fs.readFileSync(outside), image)
  } finally {
    fs.unlinkSync(inside)
    fs.unlinkSync(outside)
    fs.rmdirSync(folder)
  }
})

test('exposes an actionable quota failure without forwarding service details', async t => {
  const { run } = fixture(t)
  const { result } = await run({ events(notify) {
    notify('item/completed', { item: { ...generated, status: 'failed', failure: 'usage_limit private' } })
  } })
  assert.equal(result.ok, false)
  assert.match(result.error, /额度不足/)
  assert.doesNotMatch(result.error, /private/)
})

test('cancellation, timeout and a second generation each interrupt the active turn once', async t => {
  const { run } = fixture(t)
  const cancel = await run({ events: (_, __, controller) => controller.abort() })
  assert.deepEqual(cancel.result, { ok: false, canceled: true })
  const deadline = await run({ timeout: 15 })
  assert.match(deadline.result.error, /超时/)
  const duplicate = await run({ events(notify) {
    for (const id of ['g1', 'g2']) notify('item/started', { item: { type: 'imageGeneration', id } })
  } })
  assert.match(duplicate.result.error, /额外/)
  for (const call of [cancel, deadline, duplicate]) {
    assert.deepEqual(call.sent.filter(m => m.method === 'turn/interrupt').map(m => m.params), [ids])
  }
})

test('rejects malformed prompts, invalid PNGs and size mismatches before opening the transport', async t => {
  const { run } = fixture(t)
  const wide = Buffer.from(mask), mismatch = Buffer.from(mask)
  wide.writeUInt32BE(1537, 16)
  mismatch.writeUInt32BE(2, 20)
  for (const fields of [
    { move:'true' }, { move:true,reference:image },
    { prompt: '  ' }, { prompt: 'x'.repeat(2001) }, { image: Buffer.alloc(33) },
    { image: 'path.png' }, { mask: new Uint8Array(3) }, { mask: mismatch }, { image: wide, mask: wide }
  ]) {
    const call = await run({ request: { ...input, ...fields } })
    assert.equal(call.result.ok, false)
    assert.equal(call.cwd, undefined)
  }
})
