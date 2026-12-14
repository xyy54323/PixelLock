'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const {createApiSettings,normalizeBaseUrl,validateModel} = require('../desktop/api-settings.cjs')

const api = {baseUrl:'https://images.example.org/v1',model:'editor-1'}
const key = 'fake-test-secret'

async function fixture(t) {
  const root = path.resolve('test-output')
  await fs.mkdir(root,{recursive:true})
  const directory = await fs.mkdtemp(path.join(root,'settings-'))
  const file = path.join(directory,'api-settings.bin')
  t.after(async () => {
    await fs.rm(file,{force:true})
    await fs.rmdir(directory)
  })
  // Opaque tokens stand in for OS encryption. No real profile or keys involved.
  const messages = new Map()
  const safeStorage = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async text => {
      const token = 'opaque-' + messages.size
      messages.set(token,text)
      return Buffer.from(token)
    },
    decryptStringAsync: async bytes => {
      if (!messages.has(bytes.toString())) throw new Error('sensitive decryption error')
      return {result:messages.get(bytes.toString()),shouldReEncrypt:false}
    }
  }
  const open = () => createApiSettings({directory,safeStorage})
  return {directory,file,safeStorage,open,settings:open()}
}

test('normalizes image edit endpoints, defaults to HTTPS and limits unencrypted HTTP to loopback', () => {
  for (const input of ['images.example.org',' https://IMAGES.example.org:443/ ',api.baseUrl + '/images/edits/',api.baseUrl + '/models/']) {
    assert.equal(normalizeBaseUrl(input),api.baseUrl)
  }
  assert.equal(normalizeBaseUrl(api.baseUrl+'/images/generations/'),api.baseUrl+'/images/generations')
  for (const suffix of ['/chat/completions/','/responses']) {
    assert.throws(() => normalizeBaseUrl(api.baseUrl + suffix),/Base URL.*图片编辑/)
  }
  for (const suffix of ['/images/edits/models','/models/models','/images/edits/images/edits','/images/generations/images/generations']) {
    assert.throws(() => normalizeBaseUrl(api.baseUrl + suffix),/地址/)
  }
  for (const host of ['127.0.0.1','localhost','[::1]']) {
    const local = 'http://' + host + ':9000/proxy/v1'
    assert.equal(normalizeBaseUrl(local + '/images/edits'),local)
  }
  for (const input of [undefined,'','//images.example.org','ftp://images.example.org','https:///images.example.org',
    'http://images.example.org','http://127.0.0.1.example.org','http://192.168.0.1','https://user:pass@host',
    'https://host#','https://host?key=' + key,'https://host\\other','https://host/\nabc']) {
    assert.throws(() => normalizeBaseUrl(input),error => /地址/.test(error.message) && !error.message.includes(key))
  }
  assert.equal(validateModel(' org/editor:2.1 '),'org/editor:2.1')
  for (const input of [null,'','x'.repeat(129),'bad name','x\ny','a\u202eb']) assert.throws(() => validateModel(input),/模型/)
})

test('encrypts destination, model and key together and only returns credentials for the exact confirmed settings', async t => {
  const {settings,file,open} = await fixture(t)
  const initial = await settings.read()
  assert.deepEqual(initial,{ok:true,baseUrl:'',model:'',hasKey:false})
  await assert.rejects(settings.resolve(initial),/保存/)
  for (const input of ['',null,'bad key','key\nheader','x'.repeat(4097)]) {
    await assert.rejects(settings.save({...api,key:input}),/密钥/)
  }
  const saved = await settings.save({...api,baseUrl:api.baseUrl + '/images/edits',key})
  assert.deepEqual(saved,{...api,ok:true,hasKey:true})
  assert.equal(await fs.readFile(file,'utf8'),'opaque-0')
  const restarted = open()
  assert.deepEqual(await restarted.read(),saved)
  assert.deepEqual(await restarted.resolve(saved),{...api,key})
  await assert.rejects(restarted.resolve(),/确认/)
  await assert.rejects(restarted.resolve({...api,model:'editor-2'}),/确认/)
  for (const baseUrl of [api.baseUrl + '/other','https://elsewhere.example.org/v1']) {
    await assert.rejects(restarted.resolve({...api,baseUrl}),/确认/)
    await assert.rejects(restarted.save({...api,baseUrl,key:''}),/地址/)
  }
  const updated = {...api,model:'editor-2'}
  await restarted.save(updated)
  await assert.rejects(settings.resolve(saved),/确认/)
  assert.deepEqual(await settings.resolve(updated),{...updated,key})
  assert.deepEqual(await settings.clear(),initial)
  assert.deepEqual(await restarted.read(),initial)
  assert.deepEqual(await restarted.clear(),initial)
})

test('model lookup validates unsaved credentials without a model, encryption service or disk writes', async t => {
  const {settings,safeStorage,directory} = await fixture(t)
  safeStorage.isAsyncEncryptionAvailable = async () => false
  const baseUrl = 'https://proxy.example.org/prefix/v1'
  assert.deepEqual(await settings.forModels({baseUrl:baseUrl + '/models',key}),{baseUrl,key})
  for (const invalid of [undefined,'',null,'bad key','key\nheader','x'.repeat(4097)]) {
    await assert.rejects(settings.forModels({baseUrl,key:invalid}),/密钥/)
  }
  await assert.rejects(settings.forModels({baseUrl:'http://proxy.example.org',key}),/HTTPS/)
  await assert.rejects(settings.forModels({baseUrl:baseUrl + '/responses',key}),/Base URL/)
  assert.deepEqual(await fs.readdir(directory),[])
})

test('model lookup reuses a key only for its canonical address and leaves saved credentials intact', async t => {
  const {settings,file} = await fixture(t)
  await settings.save({...api,key})
  const before = await fs.readFile(file)
  for (const address of [api.baseUrl + '/images/edits','https://IMAGES.example.org:443/v1/models/']) {
    assert.deepEqual(await settings.forModels({baseUrl:address,key:''}),{baseUrl:api.baseUrl,key})
  }
  assert.deepEqual(await settings.forModels({baseUrl:api.baseUrl}),{baseUrl:api.baseUrl,key})
  for (const baseUrl of [api.baseUrl + '/other','https://elsewhere.example.org/v1','https://images.example.org:9000/v1']) {
    await assert.rejects(settings.forModels({baseUrl,key:''}),/地址/)
    assert.deepEqual(await settings.forModels({baseUrl,key:'draft'}),{baseUrl,key:'draft'})
  }
  assert.deepEqual(await settings.resolve(api),{...api,key})
  assert.deepEqual(await fs.readFile(file),before)
})

test('rejects weak or unavailable encryption and hides failures without replacing working settings', async t => {
  const {settings,file,safeStorage,directory} = await fixture(t)
  safeStorage.getSelectedStorageBackend = () => 'basic_text'
  await assert.rejects(settings.save({...api,key}),/加密服务/)
  delete safeStorage.getSelectedStorageBackend
  safeStorage.isAsyncEncryptionAvailable = async () => false
  await assert.rejects(settings.save({...api,key}),/加密服务/)
  assert.deepEqual(await fs.readdir(directory),[])
  safeStorage.isAsyncEncryptionAvailable = async () => true
  await settings.save({...api,key})
  safeStorage.encryptStringAsync = async () => { throw new Error(key) }
  await assert.rejects(settings.save({...api,key:'replacement'}),error => /加密/.test(error.message) && !error.message.includes(key))
  assert.deepEqual(await settings.resolve(api),{...api,key})
  await fs.writeFile(file,'damaged')
  await assert.rejects(settings.read(),error => /解密/.test(error.message) && !error.message.includes('sensitive'))
  assert.equal((await settings.clear()).hasKey,false)
})

test('orders concurrent writes, model changes and clears even across failed operations', async t => {
  const {settings,directory} = await fixture(t)
  const updated = {...api,model:'latest'}
  const results = await Promise.all([
    settings.save({...api,key}),settings.save({...api,key:'new'}),
    assert.rejects(settings.save({...api,baseUrl:'https://other.example.org'}),/地址/),
    settings.save({...updated,key:''}),settings.resolve(updated),settings.clear(),settings.read()
  ])
  assert.deepEqual(results[4],{...updated,key:'new'})
  assert.equal(results[6].hasKey,false)
  assert.deepEqual(await fs.readdir(directory),[])
})
