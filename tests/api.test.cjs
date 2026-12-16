'use strict'

const { test, before } = require('node:test')
const assert = require('node:assert/strict')
const { runApi } = require('../desktop/api.cjs')
const { encode } = require('../js/png.js')
const { promptRegion } = require('../js/patch.js')

const config = { baseUrl:'https://example.test/v1', model:'studio-image', key:'fake-private-key' }
const request = { prompt:'去掉小船' }
let output, reference
before(async () => {
  const pixel = async (...rgba) => Buffer.from(await (await encode({
    width:1, height:1, data:Uint8Array.from(rgba)
  })).arrayBuffer())
  request.image = await pixel(255,0,0,255)
  request.mask = await pixel(0,0,0,0)
  // Reference dimensions are independent of the original and its mask.
  reference = Buffer.from(await (await encode({
    width:2,height:1,data:Uint8Array.from([1,2,3,255,4,5,6,255])
  })).arrayBuffer())
  output = await pixel(0,0,255,255)
})

// All traffic terminates here. Inspect requests after the call so the API's
// error mapper cannot turn a failed assertion into a passing error case.
async function run(reply, options = {}) {
  const calls = []
  const fetchImpl = (url, init) => {
    calls.push({ url:String(url), ...init })
    return typeof reply === 'function' ? reply(init) : reply
  }
  const result = await runApi({ config, request, ...options, fetchImpl })
  for (const call of calls) {
    assert.ok(['manual','error'].includes(call.redirect))
    assert.equal(new Headers(call.headers).get('authorization'), 'Bearer ' + config.key)
  }
  return { calls, result }
}

function rejected(result) {
  assert.equal(result.ok, false)
  assert.match(result.error, /[\u4e00-\u9fff]/)
  assert.doesNotMatch(JSON.stringify(result), /fake-private-key|service-detail/)
}

test('edits send one multipart request with the requested model, texture guidance and PNGs', async () => {
  const { calls, result } = await run(Response.json({data:[{b64_json:output.toString('base64')}]}))
  assert.deepEqual(result, {ok:true,image:output})
  assert.equal(calls.length, 1)
  const {url,method,body} = calls[0]
  assert.equal(url, config.baseUrl + '/images/edits')
  assert.equal(method, 'POST')
  assert.ok(body instanceof FormData)
  assert.equal(body.has('image[]'),false)
  assert.equal(body.get('model'), config.model)
  assert.ok(body.get('prompt').includes(request.prompt))
  assert.match(body.get('prompt'), /texture|纹理/i)
  for (const name of ['image','mask']) {
    assert.equal(body.get(name).type, 'image/png')
    assert.deepEqual(Buffer.from(await body.get(name).arrayBuffer()), request[name])
  }
})

test('smart move preserves the confirmed prompt with protocol-specific masks and no scene assumptions', async () => {
  const prompt = '移走原位的鸟群。\n新位置保留原有飞行姿态。'
  const input = {...request,move:true,prompt}
  const edits = await run(new Response(output),{request:input})
  assert.ok(edits.result.ok)
  assert.equal(edits.calls.length,1)
  const form = edits.calls[0].body
  assert.equal(form.has('move'),false)
  assert.match(form.get('prompt'),/transparent area of the mask/)
  assert.ok(form.get('prompt').endsWith(prompt))
  assert.doesNotMatch(form.get('prompt'),/water|reflection|shadow|白色/i)
  const selection = {bbox:[10,20,700,800],rectangular:false}
  const endpoint = {...config,baseUrl:config.baseUrl+'/images/generations'}
  const generations = await run(new Response(output),{config:endpoint,request:{...input,selection}})
  assert.ok(generations.result.ok)
  assert.equal(generations.calls.length,1)
  const body = JSON.parse(generations.calls[0].body)
  assert.equal(body.move,undefined)
  assert.equal(body.image.length,2)
  assert.ok(body.prompt.includes(prompt))
  assert.match(body.prompt,/图2仅为对应图1的选区示意.*白色.*黑色/)
  assert.doesNotMatch(body.prompt,/投影|倒影|水面|支撑|悬空/)
})

test('reference edits send ordered multipart files and a mask for the original even without text', async () => {
  for (const prompt of ['', '  只替换左侧小船  ']) {
    const {calls,result} = await run(new Response(output),{request:{...request,prompt,reference}})
    assert.deepEqual(result,{ok:true,image:output})
    assert.equal(calls.length,1)
    assert.equal(calls[0].url,config.baseUrl+'/images/edits')
    const form = await new Response(calls[0].body).formData()
    assert.equal(form.has('image'),false)
    const files = [...form.getAll('image[]'),...form.getAll('mask')]
    assert.deepEqual(files.map(f => f.name),['original.png','reference.png','mask.png'])
    assert.ok(files.every(f => f.type === 'image/png'))
    assert.deepEqual(await Promise.all(files.map(async file => Buffer.from(await file.arrayBuffer()))),
      [request.image,reference,request.mask])
    const text = form.get('prompt')
    assert.match(text,/mask applies to image 1/i)
    assert.match(text,/sketch.*finished subject/i)
    assert.match(text,/replace.*image 2/i)
    if (prompt) assert.ok(text.includes(prompt.trim()))
    else assert.doesNotMatch(text,/Requested edit|undefined/)
  }
})

test('normalized region represents the boat rectangle and detects holes and edges', () => {
  const width = 384, height = 384
  const data = new Uint8Array(width*height*4)
  assert.throws(() => promptRegion({width,height,data}))
  for (let y=112; y<272; y++) data.fill(255,(y*width+136)*4,(y*width+248)*4)
  const bbox = [354,292,646,708]
  assert.deepEqual(promptRegion({width,height,data}),{bbox,rectangular:true})
  data[4*(width*120+150)] = 0
  assert.deepEqual(promptRegion({width,height,data}),{bbox,rectangular:false})
  assert.deepEqual(promptRegion({width,height,data:data.fill(255)}),{bbox:[0,0,999,999],rectangular:true})
})

test('full generations endpoint sends one image for rectangles and queries sibling models', async () => {
  const url = config.baseUrl + '/images/generations'
  const endpoint = {...config,baseUrl:url}
  const reply = Response.json({data:[{b64_json:output.toString('base64')}]})
  const selection = {bbox:[0,0,999,999],rectangular:true}
  const {calls,result} = await run(reply,{config:endpoint,request:{...request,selection}})
  assert.deepEqual(result,{ok:true,image:output})
  assert.equal(calls.length,1)
  assert.equal(calls[0].url,url)
  assert.equal(calls[0].headers['Content-Type'],'application/json')
  const body = JSON.parse(calls[0].body)
  assert.equal(body.image,'data:image/png;base64,'+request.image.toString('base64'))
  assert.equal(body.model,config.model)
  assert.ok(body.prompt.includes('<bbox>0 0 999 999</bbox>'))
  assert.ok(body.prompt.includes(request.prompt))
  assert.equal(body.response_format,'b64_json')
  assert.equal(body.watermark,true)
  const check = await run(Response.json({data:[{id:config.model}]}),{config:endpoint,request:undefined})
  assert.equal(check.calls[0].url,config.baseUrl + '/models')
  assert.equal(check.calls[0].method,'GET')
  assert.equal(check.calls[0].body,undefined)
  assert.equal((await run(null,{config:endpoint})).calls.length,0)
})

test('generations keep the reference second and number the optional selection guide last', async () => {
  const endpoint = {...config,baseUrl:config.baseUrl+'/images/generations'}
  const encoded = file => 'data:image/png;base64,'+file.toString('base64')
  for (const rectangular of [true,false]) {
    const selection = {bbox:[10,20,700,800],rectangular}
    const prompt = rectangular ? undefined : '船头朝左'
    const {calls,result} = await run(new Response(output),{config:endpoint,request:{...request,selection,reference,prompt}})
    assert.deepEqual(result,{ok:true,image:output})
    assert.equal(calls.length,1)
    const body = JSON.parse(calls[0].body)
    const expected = [request.image,reference]
    if (!rectangular) expected.push(request.mask)
    assert.deepEqual(body.image,expected.map(encoded))
    assert.ok(body.prompt.includes('<bbox>10 20 700 800</bbox>'))
    assert.match(body.prompt,/草稿.*构图.*完整成品/)
    assert.match(body.prompt,/替换.*图2的主体/)
    assert.doesNotMatch(body.prompt,/图2仅为|undefined/)
    if (rectangular) assert.doesNotMatch(body.prompt,/图3|选区示意/)
    else {
      assert.match(body.prompt,/图3仅为对应图1的选区示意/)
      assert.ok(body.prompt.includes(prompt))
    }
  }
  // Without a user reference, the guide is still image 2.
  const selection = {bbox:[10,20,700,800],rectangular:false}
  const {calls} = await run(new Response(output),{config:endpoint,request:{...request,selection}})
  const body = JSON.parse(calls[0].body)
  assert.deepEqual(body.image,[request.image,request.mask].map(encoded))
  assert.match(body.prompt,/图2仅为对应图1的选区示意/)
  assert.doesNotMatch(body.prompt,/图3/)
})

test('a drawn sketch is registered to the original for both protocols, with or without a description', async () => {
  const endpoint = {...config,baseUrl:config.baseUrl+'/images/generations'}
  const selection = {bbox:[100,150,800,900],rectangular:false}
  for (const prompt of ['', '灯塔下画一艘帆船']) {
    const input = {...request,reference:output,sketch:true,selection,prompt}
    const edits = await run(new Response(output),{request:input})
    assert.ok(edits.result.ok)
    const form = edits.calls[0].body
    const message = form.get('prompt')
    assert.match(message,/image 2.*sketch aligned pixel for pixel to image 1/i)
    assert.match(message,/outlines.*pose.*layout.*finished subject/i)
    assert.match(message,/do not render.*construction lines/i)
    assert.doesNotMatch(message,/replace the selected subject/i)
    assert.deepEqual(Buffer.from(await form.getAll('image[]')[1].arrayBuffer()),output)
    const generations = await run(new Response(output),{config:endpoint,request:input})
    assert.ok(generations.result.ok)
    const body = JSON.parse(generations.calls[0].body)
    assert.deepEqual(body.image,[request.image,output,request.mask].map(bytes => 'data:image/png;base64,'+bytes.toString('base64')))
    assert.match(body.prompt,/图2.*图1坐标逐像素对应.*草稿.*轮廓.*姿态.*布局.*完整成品.*辅助线/)
    assert.match(body.prompt,/图3仅为对应图1的选区示意/)
    assert.doesNotMatch(body.prompt,/替换成图2/)
    if (prompt) assert.ok(message.includes(prompt) && body.prompt.includes(prompt))
  }
})

test('sketch mode requires a matching raster and never implies a second upload on its own', async () => {
  for (const fields of [{sketch:true},{reference,sketch:true},{reference:output,sketch:'true'}]) {
    const {calls,result} = await run(null,{request:{...request,...fields}})
    rejected(result)
    assert.match(result.error,/草稿/)
    assert.equal(calls.length,0)
  }
  const {calls,result} = await run(new Response(output),{request:{...request,sketch:false}})
  assert.ok(result.ok)
  assert.ok(calls[0].body.has('image'))
  assert.equal(calls[0].body.has('image[]'),false)
})

test('invalid references and malformed optional text cannot start an upload', async () => {
  const wide = Buffer.from(reference)
  wide.writeUInt32BE(1537,16)
  const large = Buffer.alloc(12*1024*1024+1)
  reference.copy(large)
  for (const invalid of [null,'path.png',[],Buffer.alloc(33),reference.subarray(0,-1),wide,large]) {
    const {calls,result} = await run(null,{request:{...request,reference:invalid}})
    assert.equal(calls.length,0)
    rejected(result)
    assert.match(result.error,/参考图/)
  }
  for (const prompt of [null,42,'x'.repeat(2001)]) {
    const {calls,result} = await run(null,{request:{...request,prompt,reference}})
    assert.equal(calls.length,0)
    rejected(result)
  }
})

test('unsupported multi-image edits never retry without the reference', async () => {
  const reply = Response.json({error:'service-detail'},{status:422})
  const {calls,result} = await run(reply,{request:{...request,reference}})
  rejected(result)
  assert.match(result.error,/多图/)
  assert.equal(calls.length,1)
})

test('listing models needs no model, sends no images, deduplicates and keeps non-standard aliases', async () => {
  const ids = ['writer','private/model:2','gpt-image-2','writer','gpt-image-2','',config.key,
    'echo-' + config.key,'two words','\u202ebad','x'.repeat(129),null,{}]
  const reply = Response.json({data:ids.map(id => ({id}))})
  const {calls,result} = await run(reply,{config:{baseUrl:config.baseUrl,key:config.key},request:undefined})
  assert.deepEqual(result, {ok:true,models:['gpt-image-2'],unknown:['private/model:2','writer']})
  assert.equal(calls.length,1)
  assert.equal(calls[0].url,config.baseUrl + '/models')
  assert.equal(calls[0].method,'GET')
  assert.ok(!calls[0].body)
})

test('model list separates image output from chat, vision, audio and unclassified aliases', async () => {
  const data = [
    {id:'gpt-4o'}, {id:'text-embedding-3-small'}, {id:'o3-mini'}, {id:'image-to-text'},
    {id:'qwen-vl'}, {id:'gpt-audio'}, {id:'gpt-image-2'}, {id:'chatgpt-image-latest'},
    {id:'my-image',input_modalities:['image'],output_modalities:['text']},
    {id:'private-vision',architecture:{output_modalities:['image','text']}},
    {id:'prod',supported_endpoints:['/v1/images/edits']},
    {id:'image-demo',supported_endpoints:['/chat/completions']},
    {id:'image-test',capabilities:{image_editing:false}},
    {id:'local',capabilities:{image_editing:true}}, {id:'custom-v1'}
  ]
  const {result} = await run(Response.json({data}),{request:undefined})
  assert.deepEqual(result,{ok:true,models:['chatgpt-image-latest','gpt-image-2','local','private-vision','prod'],unknown:['custom-v1']})
  const textOnly = await run(Response.json({data:[{id:'gpt-4o'}]}),{request:undefined})
  assert.deepEqual(textOnly.result,{ok:true,models:[],unknown:[]})
})

test('unavailable model listings do not start a generation or leak upstream text', async () => {
  for (const body of [{data:[]},{data:[{}]},{error:'service-detail'},null]) {
    const {calls,result} = await run(Response.json(body),{request:undefined})
    rejected(result)
    assert.equal(calls.length,1)
  }
})

test('invalid prompts and missing, invalid or misaligned masks are blocked before upload', async () => {
  const mismatch = Buffer.from(request.mask)
  mismatch.writeUInt32BE(2,16)
  for (const fields of [{prompt:' '},{prompt:'x'.repeat(2001)},{mask:null},{mask:mismatch},{image:Buffer.alloc(33)}]) {
    const {calls,result} = await run(null,{request:{...request,...fields}})
    assert.equal(calls.length, 0)
    rejected(result)
  }
})

test('binary PNG responses are accepted, misleading content types and oversized replies are rejected', async () => {
  const png = {'Content-Type':'image/png'}
  const { result } = await run(new Response(output,{headers:png}))
  assert.deepEqual(result, {ok:true,image:output})
  rejected((await run(new Response('service-detail',{headers:png}))).result)
  rejected((await run(new Response(output,{headers:{...png,'Content-Length':'100000000'}}))).result)
})

test('a model list with no Content-Length is stopped if the stream exceeds the limit', async () => {
  let canceled = false, count = 0
  const block = new Uint8Array(1024 * 1024)
  const body = new ReadableStream({
    pull(controller) { if (++count <= 4) controller.enqueue(block); else controller.close() },
    cancel() { canceled = true }
  })
  rejected((await run(new Response(body), {request:undefined})).result)
  assert.equal(canceled,true)
})

test('image failures explain the provider code and HTTP status without displaying remote details', async () => {
  const detail = [config.key,request.prompt,'https://service-detail.test'].join(' ')
  const endpoint = {...config,baseUrl:config.baseUrl+'/images/generations'}
  const selection = {bbox:[10,20,700,800],rectangular:false}
  for (const [status,code,advice] of [
    [404,'ModelNotOpen',/未开通此模型/],
    [404,'InvalidEndpointOrModel.NotFound',/不存在.*无权访问.*获取模型/],
    [404,'InvalidEndpointOrModel.ModelIDAccessDisabled',/自定义推理接入点.*ep-/],
    [404,'PathNotFound',/图片接口路径/],
    [404,'InvalidAction',/操作.*请求方法/],
    [404,'UnsupportedModel',/不支持该模型/],
    [403,'OperationDenied.ServiceNotOpen',/未开通该服务/],
    [403,'AccountOverdueError',/账号欠费/],
    [403,'PermissionDenied',/拒绝访问/],
    [404,'model_not_found',/获取模型/],
    [400,'InvalidParameter.Model',/模型参数无效/],
    [401,'invalid_api_key',/密钥无效/]
  ]) {
    const reply = Response.json({error:{code,message:detail,param:detail,type:detail}},{status})
    const {calls,result} = await run(reply,{config:endpoint,request:{...request,selection}})
    rejected(result)
    assert.equal(calls.length,1)
    assert.match(result.error,advice)
    assert.ok(result.error.includes('HTTP '+status+' · '+code))
    assert.ok(!result.error.includes(request.prompt))
  }
})

test('unknown, non-string and non-JSON errors stay private, 404 and 405 require different actions', async () => {
  for (const code of ['UnknownCode','constructor','__proto__','ModelNotOpen '+config.key,request.prompt,
    ['ModelNotOpen'],null,{type:'PathNotFound'}]) {
    const {result} = await run(Response.json({error:{code,message:'ModelNotOpen'}},{status:404}))
    rejected(result)
    assert.match(result.error,/接口路径.*获取模型.*HTTP 404/)
    assert.doesNotMatch(result.error,/UnknownCode|constructor|__proto__|ModelNotOpen|PathNotFound|去掉小船|未开通| · /)
  }
  for (const body of ['<html>service-detail</html>',null,'{']) {
    for (const checking of [true,false]) {
      const options = checking ? {request:undefined} : {}
      const {calls,result} = await run(new Response(body,{status:405}),options)
      rejected(result)
      assert.equal(calls.length,1)
      assert.match(result.error,checking ? /GET.*模型.*HTTP 405/ : /POST.*接口路径.*HTTP 405/)
    }
  }
  const list = await run(Response.json({error:{code:'PathNotFound'}},{status:404}),{request:undefined})
  assert.match(list.result.error,/模型列表接口.*HTTP 404/)
  assert.equal(list.calls.length,1)
})

test('oversized and interrupted error bodies retain HTTP advice without following a redirect', async () => {
  for (const declared of [true,false]) {
    let canceled = false
    const stream = new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(16385)) },
      cancel() { canceled = true }
    })
    const headers = declared ? {'Content-Length':'16385'} : {}
    const {result,calls} = await run(new Response(stream,{status:404,headers}))
    rejected(result)
    assert.match(result.error,/获取模型.*HTTP 404/)
    assert.equal(canceled,true)
    assert.equal(calls.length,1)
  }
  const failed = new ReadableStream({start(controller){controller.error(new Error(config.key))}})
  const broken = await run(new Response(failed,{status:403}))
  rejected(broken.result)
  assert.match(broken.result.error,/拒绝访问.*HTTP 403/)
  const redirect = await run(Response.json({error:{code:'ModelNotOpen'}},{status:307}))
  rejected(redirect.result)
  assert.match(redirect.result.error,/跳转.*HTTP 307/)
  assert.doesNotMatch(redirect.result.error,/ModelNotOpen/)
  assert.equal(redirect.calls.length,1)
})

test('remote failures stay private, with no retries, redirects or secondary URL downloads', async () => {
  const detail = 'service-detail ' + config.key
  for (const reply of [
    ...[400,401,403,404,429,500].map(status => Response.json({error:{message:detail}},{status})),
    new Response(null,{status:307,headers:{location:'https://service-detail.test'}}),
    Response.json({data:[{url:'https://service-detail.test/other.png'}]}),
    Response.json({data:[{b64_json:Buffer.from(detail).toString('base64')}]}),
    new Response(detail), () => { throw new Error(detail) }
  ]) {
    const { calls, result } = await run(reply)
    assert.equal(calls.length, 1)
    rejected(result)
  }
})

test('cancel and timeout abort the pending fetch without retrying', async () => {
  const stopped = await run(null, {signal:AbortSignal.abort()})
  assert.equal(stopped.calls.length,0)
  assert.deepEqual(stopped.result, {ok:false,canceled:true})
  const controller = new AbortController()
  const pending = ({signal}) => new Promise((_, reject) => {
    // Keep the event loop alive for AbortSignal.timeout, as a socket would.
    const timer = setTimeout(() => reject(new Error('missing abort')),1000)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(signal.reason)
    }, {once:true})
  })
  const canceled = await run(init => {
    const response = pending(init)
    controller.abort()
    return response
  }, {signal:controller.signal})
  assert.deepEqual(canceled.result, {ok:false,canceled:true})
  const timeout = await run(pending, {timeout:20})
  rejected(timeout.result)
  for (const {calls} of [canceled,timeout]) {
    assert.equal(calls.length, 1)
    assert.ok(calls[0].signal.aborted)
  }
})
