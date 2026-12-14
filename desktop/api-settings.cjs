'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const invalidAddress = '请输入有效的 API 地址，不要包含账号、密码、查询参数或片段。'
const encryptionError = '系统加密服务不可用，无法安全使用 API 密钥。'

function normalizeBaseUrl(value) {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw || raw.length > 2048 || /[\s\x00-\x1f\\?#@]/.test(raw)) throw new Error(invalidAddress)
  const bare = !raw.includes('://')
  const address = bare ? 'https://' + raw : raw
  if (!/^https?:\/\/[^/]/i.test(address)) throw new Error(invalidAddress)
  let url
  try { url = new URL(address) } catch { throw new Error(invalidAddress) }
  const host = url.hostname
  const local = host === 'localhost' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host)
  if (bare && !local && !host.includes('.')) throw new Error(invalidAddress)
  if (url.protocol === 'http:' && !local) throw new Error('请使用 HTTPS 地址，只有本机回环地址可使用 HTTP。')
  const endpoint = /\/(?:images\/(?:edits|generations)|models)$/i
  const pathname = url.pathname.replace(/\/+$/, '')
  const prefix = pathname.replace(endpoint, '').replace(/\/+$/, '')
  if (/\/(?:chat\/completions|responses)$/i.test(prefix)) {
    throw new Error('请填写 Base URL 或图片编辑接口地址（/images/edits）。')
  }
  // A full generations URL explicitly opts into JSON image-to-image input.
  // Keep it bound to the key so a model name can never switch protocols.
  const baseUrl = url.origin + (/\/images\/generations$/i.test(pathname) ? prefix + '/images/generations' : prefix || '/v1')
  if (baseUrl.length > 2048 || endpoint.test(prefix)) throw new Error(invalidAddress)
  return baseUrl
}

function validateModel(value) {
  const model = typeof value === 'string' ? value.trim() : ''
  if (!model || model.length > 128 || /[\s\p{C}]/u.test(model)) throw new Error('请输入 1 至 128 个字符的模型名称，不能包含空白字符。')
  return model
}

function validateKey(key) {
  if (typeof key !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(key)) throw new Error('请填写有效的 API 密钥，不要包含空格或换行。')
  return key
}

function publicSettings(record) {
  const {baseUrl,model} = record || {baseUrl:'',model:''}
  return {ok:true,baseUrl,model,hasKey:!!record}
}

function createApiSettings({directory,safeStorage}) {
  const file = path.join(directory,'api-settings.bin')
  // Serialize even a model-only update with pending replacements and clears.
  let pending = Promise.resolve()
  function schedule(operation) {
    const result = pending.then(operation)
    pending = result.catch(() => {})
    return result
  }

  async function requireEncryption() {
    try {
      if (await safeStorage.isAsyncEncryptionAvailable() && safeStorage.getSelectedStorageBackend?.() !== 'basic_text') return
    } catch {}
    throw new Error(encryptionError)
  }

  async function load() {
    let bytes
    try { bytes = await fs.readFile(file) } catch (error) {
      if (error.code === 'ENOENT') return null
      throw new Error('无法读取 API 配置，请检查数据目录权限。')
    }
    await requireEncryption()
    try {
      const {result} = await safeStorage.decryptStringAsync(bytes)
      const {baseUrl,model,key} = JSON.parse(result)
      if (baseUrl !== normalizeBaseUrl(baseUrl) || model !== validateModel(model)) throw new Error()
      return {baseUrl,model,key:validateKey(key)}
    } catch { throw new Error('无法解密 API 配置，请重新填写地址、模型和密钥后保存。') }
  }

  async function credentials(input) {
    const baseUrl = normalizeBaseUrl(input?.baseUrl)
    let key = input?.key
    if (key === undefined || key === '') {
      const previous = await load()
      if (!previous) throw new Error('请填写 API 密钥。')
      if (baseUrl !== previous.baseUrl) throw new Error('API 地址已改变，请为新地址重新填写密钥。')
      key = previous.key
    }
    return {baseUrl,key:validateKey(key)}
  }

  async function save(input) {
    const model = validateModel(input?.model)
    const {baseUrl,key} = await credentials(input)
    await requireEncryption()
    // Encrypt the destination and key together. Never trust a separate plaintext URL.
    const record = {baseUrl,model,key}
    const temp = file + '.' + randomUUID()
    try {
      const bytes = await safeStorage.encryptStringAsync(JSON.stringify(record))
      await fs.mkdir(directory,{recursive:true})
      await fs.writeFile(temp,bytes,{flag:'wx',mode:0o600})
      await fs.rename(temp,file)
    } catch {
      await fs.unlink(temp).catch(() => {})
      throw new Error('无法加密保存 API 配置，请检查系统加密服务和数据目录权限。')
    }
    return publicSettings(record)
  }

  return {
    read: () => schedule(async () => publicSettings(await load())),
    // Main process only. A draft can list models without persisting the new key.
    forModels: input => schedule(() => credentials(input)),
    save: input => schedule(() => save(input)),
    clear: () => schedule(async () => {
      try { await fs.unlink(file) } catch (error) {
        if (error.code !== 'ENOENT') throw new Error('无法清除 API 配置，请检查数据目录权限。')
      }
      return publicSettings(null)
    }),
    resolve: expected => schedule(async () => {
      const record = await load()
      if (!record) throw new Error('请先保存 API 配置。')
      if (record.baseUrl !== expected?.baseUrl || record.model !== expected?.model) {
        throw new Error('API 配置已更改，请重新确认地址和模型。')
      }
      return record
    })
  }
}

module.exports = {createApiSettings,normalizeBaseUrl,validateModel}
