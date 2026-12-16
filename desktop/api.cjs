'use strict'

const {continuity,referenceInstructions,validateRequest,supportedImage,decodeImage,maxImage} = require('./generation.cjs')
const {validateModel} = require('./api-settings.cjs')

// Reject oversized responses while streaming, including compressed HTTP bodies.
const maxJson = Math.ceil(maxImage / 3) * 4 + 1024 * 1024
class ApiError extends Error {}

// An upstream proxy can echo the prompt, authorization header, or URL even in
// error.code. Only exact, known identifiers can cross the IPC boundary.
const errorKinds = new Map([
  ['unavailable',['InvalidEndpointOrModel.NotFound','InvalidModel.NotFound','InvalidEndpoint.NotFound',
    'ModelNotFound','model_not_found','EndpointNotFound']],
  ['disabled',['ModelNotOpen','InvalidEndpointOrModel.NotOpen']],
  ['deployment',['InvalidEndpointOrModel.ModelIDAccessDisabled']],
  ['unsupported',['UnsupportedModel']],
  ['service',['OperationDenied.ServiceNotOpen']],
  ['overdue',['AccountOverdueError']],
  ['denied',['PermissionDenied','permission_denied','AccessDenied','ModelAccessDenied','InvalidEndpointOrModel.AccessDenied']],
  ['auth',['invalid_api_key','InvalidApiKey']],
  ['path',['PathNotFound','RouteNotFound','route_not_found']],
  ['action',['InvalidAction']],
  ['method',['MethodNotAllowed','method_not_allowed']],
  ['model',['InvalidParameter.Model']],
  ['parameter',['InvalidParameter','invalid_parameter','MissingParameter','invalid_request_error']]
].flatMap(([kind,codes]) => codes.map(code => [code,kind])))

async function errorCode(response) {
  try {
    if (response.status < 400 || response.status >= 500) {
      await response.body?.cancel()
      return
    }
    const body = await readBody(response,16 * 1024)
    const data = JSON.parse(body.toString('utf8'))
    const code = data?.error?.code ?? data?.code
    if (errorKinds.has(code)) return code
  } catch {
    // Empty, oversized, malformed, or interrupted replies still have a status.
  }
}

function httpAdvice(status, checking, hasReference, kind) {
  if (status >= 300 && status < 400) return 'API 地址发生跳转，已停止请求。请填写最终地址。'
  if (status === 401 || kind === 'auth') return 'API 密钥无效或已过期，请重新填写。'
  if (kind === 'service') return '当前账号尚未开通该服务。请在服务商控制台开通后再试。'
  if (kind === 'overdue') return '服务商提示账号欠费或计费受限。请在费用中心检查余额、账单和计费项。'
  if (status === 405 || kind === 'method') return checking ?
    '当前接口不支持用 GET 获取模型。请核对服务地址或手动填写模型 ID。' :
    '当前接口不支持用 POST 生成图片。请在「API 设置」核对图片接口路径。'
  if (kind === 'path') return checking ?
    '找不到模型列表接口。请核对服务地址或手动填写模型 ID。' :
    '找不到图片接口。请在「API 设置」核对服务地址和图片接口路径。'
  if (kind === 'action') return '服务不支持当前操作。请核对接口路径、API 版本和请求方法。'
  if (!checking && kind === 'deployment') return '当前账号不能直接使用模型 ID。请在服务商控制台获取自定义推理接入点 ID（ep-…），填入「API 设置」的图像模型栏。'
  if (!checking && kind === 'unsupported') return '当前接口不支持该模型。请核对图片接口并改用支持图生图的模型。'
  if (!checking && kind === 'disabled') return '当前账号未开通此模型。请在服务商控制台开通，或在「API 设置」改用已开通的模型。'
  if (!checking && kind === 'unavailable') return '模型或推理接入点不存在，或当前密钥无权访问。请在「API 设置」点「获取模型」核对 ID，并确认已开通模型。'
  if (!checking && kind === 'model') return '模型参数无效。请在「API 设置」点「获取模型」核对模型 ID。'
  if (status === 403 || kind === 'denied') return checking ?
    '当前密钥无权获取模型列表。请检查查询权限或手动填写模型 ID。' :
    'API 拒绝访问。请确认当前密钥有权使用该模型和图片编辑接口。'
  if (status === 402 || status === 429) return 'API 额度不足或请求过于频繁，请检查用量或稍后再试。'
  if (checking) return '无法获取模型列表。请核对服务地址，或手动填写模型 ID。'
  if (status === 404) return '未找到请求的资源。请在「API 设置」核对图片接口路径，点「获取模型」核对模型 ID，并检查访问权限。'
  if (hasReference && status === 413) return '上传内容过大，请缩小选区或换一张较小的参考图。'
  if (hasReference && (status === 400 || status === 422)) return 'API 未接受请求，请确认模型和接口支持多图编辑，并检查参考图及修改要求。'
  if (status === 413) return 'API 拒绝了图片大小，请缩小选区后再试。'
  if (status === 400 || status === 422) return 'API 未接受请求，请检查模型是否支持参考图编辑，以及图片和描述是否符合要求。'
  return 'API 请求失败，请检查地址或服务状态。'
}

async function readBody(response, limit) {
  const tooBig = new ApiError('API 返回的数据过大，已停止接收。')
  if (!response.body) throw new ApiError('API 没有返回数据。')
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body.cancel()
    throw tooBig
  }
  const chunks = []
  let length = 0
  for await (const bytes of response.body) {
    length += bytes.byteLength
    if (length > limit) throw tooBig
    chunks.push(bytes)
  }
  return Buffer.concat(chunks, length)
}

function formFor({prompt = '',image,mask,reference,sketch,move}, model) {
  const form = new FormData()
  form.set('model', model)
  form.set('prompt', [
    'Edit only the transparent area of the mask. Keep details that do not need to change.',
    move ? '' : reference ? referenceInstructions(sketch) : continuity,
    'Return one complete edited image with no borders or annotations.',
    prompt.trim() && 'Requested edit: ' + prompt.trim()
  ].filter(Boolean).join('\n'))
  // Images Edits applies the mask to the first file in the ordered image array.
  const file = bytes => new Blob([bytes], {type:'image/png'})
  form.append(reference ? 'image[]' : 'image', file(image), 'original.png')
  if (reference) form.append('image[]', file(reference), 'reference.png')
  form.set('mask', file(mask), 'mask.png')
  return form
}

// Some compatible Images Generations services accept inline reference images.
// The exact selection is always enforced independently by the compositor.
function generationBody({prompt = '',image,mask,reference,sketch,selection,move},model) {
  const bbox = selection?.bbox
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(n => Number.isInteger(n) && n >= 0 && n <= 999) ||
      bbox[0] > bbox[2] || bbox[1] > bbox[3]) throw new ApiError('选区坐标无效，请重新选区。')
  const photo = data => 'data:image/png;base64,' + Buffer.from(data).toString('base64')
  const images = [photo(image)]
  if (reference) images.push(photo(reference))
  let guide = ''
  if (selection.rectangular !== true) {
    images.push(photo(mask))
    guide = '图' + images.length + '仅为对应图1的选区示意，框内只改白色部分，黑色区域保持原样。不要将示意图画进结果。'
  }
  const role = sketch ?
    '图2是与图1坐标逐像素对应的草稿。结合用户描述，按草稿中各部分的位置、比例、轮廓、姿态和布局生成完整成品，不画出草稿笔迹和辅助线。' :
    '优先按用户描述使用图2。用户未指定用途时，请自行判断图2是草稿还是主体参考图。' +
    '如果是草稿，按其构图、比例、轮廓和姿态在选区内生成完整成品，不保留辅助线。' +
    '如果是主体参考图，将选区内的主体替换成图2的主体，保留其形状、配色、标志性细节和材质，不带入图2的背景。'
  const instruction = reference ? role + '让成品的材质、透视、光线、投影和倒影与图1自然协调，使边缘纹理自然衔接。' : ''
  const edit = prompt.trim() ? prompt.trim() + (move ? '\n' : '。') : ''
  return JSON.stringify({
    model, image:images.length === 1 ? images[0] : images,
    prompt:'仅在图1的 <bbox>' + bbox.join(' ') + '</bbox> 区域内进行以下修改：' + instruction + edit + guide +
      '保留区域内无需修改的细节。' +
      (reference || move ? '' : '移除物体时同时去除它的投影和倒影，按周围同一表面补全背景，延续两侧纹理的方向、间距、粗细、清晰度、颗粒与色彩渐变。') +
      '保留原画风、光照、视角、构图和宽高比。只输出一张完整的修改结果，不画框、不加标签。',
    size:'2K',response_format:'b64_json',stream:false,watermark:true
  })
}

// OpenAI's standard model list only guarantees an ID and basic metadata.
// Prefer explicit endpoint/output declarations from compatible providers.
// Image input alone (vision/chat) is not evidence of image output.
function modelKind(item, id) {
  const tags = values => Array.isArray(values) ? values.filter(v => typeof v === 'string').map(v => v.toLowerCase()) : []
  const endpoints = tags(item.supported_endpoints ?? item.endpoints)
  if (endpoints.some(s => /(?:^|\/)images\/(edits|generations)\/?$/.test(s))) return 'image'
  if (endpoints.length && endpoints.every(s => s.startsWith('/'))) return 'other'
  const outputs = tags(item.output_modalities ?? item.architecture?.output_modalities ?? item.modalities?.output)
  if (outputs.length) return outputs.includes('image') ? 'image' : 'other'
  const capabilities = item.capabilities
  if (capabilities?.image_editing === false) return 'other'
  if (capabilities?.image_editing === true || tags(capabilities).some(v => /^(image[_-]edit(ing)?|inpaint(ing)?)$/.test(v))) return 'image'
  const type = String(item.type ?? item.task ?? '').toLowerCase()
  if (/^(text|chat|audio|embedding|image-to-text|text-generation|video)$/.test(type)) return 'other'
  if (/^(image|image-editing|image-to-image|inpainting)$/.test(type)) return 'image'
  if (/embedding|rerank|moderation|audio|whisper|speech|transcri|tts|video|image[-_]to[-_]text|image[-_]caption|ocr|dall-e-3/i.test(id)) return 'other'
  if (/(?:^|[./:_-])(image|images|img2img|inpaint(?:ing)?|flux|sdxl|stable[-_]diffusion|kontext|seedream)(?:$|[./:_-])|绘图|图像编辑|生图/i.test(id)) return 'image'
  if (/(?:^|[./:_-])(gpt|chatgpt|o[1-9]|text|chat|vision|coder|llama|claude|gemini|deepseek|qwen|mistral|realtime|reasoner|vl|llm)(?:$|[./:_-])/i.test(id)) return 'other'
  return 'unknown'
}

function modelList(data, key) {
  if (!Array.isArray(data)) throw new ApiError('API 未返回有效的模型列表，请检查接口地址。')
  const ids = new Map()
  for (const item of data) {
    if (typeof item?.id !== 'string' || item.id === key || (key.length >= 8 && item.id.includes(key))) continue
    let id
    try { id = validateModel(item.id) } catch { continue }
    const kind = modelKind(item,id)
    if (!ids.has(id) || kind !== 'unknown') ids.set(id,kind)
  }
  if (!ids.size) throw new ApiError('该密钥没有可用的模型列表。可以手动填写模型名。')
  const models = [], unknown = []
  for (const [id,kind] of ids) {
    if (kind === 'image') models.push(id)
    if (kind === 'unknown') unknown.push(id)
  }
  return {ok:true,models:models.sort(),unknown:unknown.sort()}
}

// config comes only from the encrypted main-process store, never the renderer.
// A check is explicit and sends no image. A generation never retries or falls
// back to another provider.
async function runApi({config,request,signal,progress,fetchImpl = fetch,timeout}) {
  const checking = request === undefined
  if (signal?.aborted) return {ok:false,canceled:true}
  if (!checking) {
    try { validateRequest(request) } catch (err) { return {ok:false,error:err.message} }
  }
  const deadline = AbortSignal.timeout(timeout ?? (checking ? 15000 : 8 * 60 * 1000))
  const stop = signal ? AbortSignal.any([signal,deadline]) : deadline
  try {
    const {baseUrl,model,key} = config
    const json = baseUrl.endsWith('/images/generations')
    const url = checking ? baseUrl.replace(/\/images\/generations$/,'') + '/models' :
      json ? baseUrl : baseUrl + '/images/edits'
    const headers = {Authorization:'Bearer ' + key}
    if (!checking && json) headers['Content-Type'] = 'application/json'
    if (!checking) progress?.('sending')
    const requestController = new AbortController()
    const response = await fetchImpl(url, {
      method:checking ? 'GET' : 'POST', redirect:'manual', signal:AbortSignal.any([stop,requestController.signal]),
      headers,
      body:checking ? undefined : json ? generationBody(request,model) : formFor(request,model)
    })
    if (!response.ok) {
      // Don't wait for the full generation timeout on a stalled error body.
      const cancelRead = setTimeout(() => requestController.abort(),5000)
      let code
      try { code = await errorCode(response) }
      finally { clearTimeout(cancelRead) }
      stop.throwIfAborted()
      const detail = 'HTTP ' + response.status + (code ? ' · ' + code : '')
      throw new ApiError(httpAdvice(response.status,checking,!!request?.reference,errorKinds.get(code)) + '（' + detail + '）')
    }
    if (!checking) progress?.('receiving')
    const bytes = await readBody(response, checking ? 2 * 1024 * 1024 : maxJson)
    stop.throwIfAborted()
    if (!checking && supportedImage(bytes)) return {ok:true,image:bytes}
    let result
    try { result = JSON.parse(bytes.toString('utf8')) }
    catch { throw new ApiError('API 返回格式无法识别，请检查接口地址和协议。') }
    if (checking) return modelList(result?.data,key)
    const output = result?.data?.[0]
    const image = decodeImage(output?.b64_json)
    if (image) return {ok:true,image}
    if (output?.url) throw new ApiError('服务只返回了图片链接，请将服务的返回格式设为 b64_json。')
    throw new ApiError('API 没有返回可用的图片，请检查模型及 b64_json 返回格式。')
  } catch (err) {
    if (signal?.aborted) return {ok:false,canceled:true}
    if (deadline.aborted) return {ok:false,error:'等待 API 超时，请检查网络和服务状态。'}
    // Neither upstream error bodies nor exception messages are safe to display.
    return {ok:false,error:err instanceof ApiError ? err.message : '无法连接 API，请检查网络、证书和接口地址。'}
  }
}

module.exports = {runApi}
