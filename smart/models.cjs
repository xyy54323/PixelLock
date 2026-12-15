'use strict'

const path = require('node:path')
const {readFileSync} = require('node:fs')
const {createHash} = require('node:crypto')
const revision = '0d3b403339b4674a82493d5e97964dd78089ddc8'
const models = [
  ['mobile_sam_image_encoder.onnx','580f5fb648ea1062c0aabc26217aed56921985f03f0cbbd852bba81d760cc749'],
  ['sam_mask_decoder_multi.onnx','8976b90a87ba50a6a72217a5ff994f7d25ce16f2229fcc1ed259e1294c622ffe']
].map(([name,hash]) => ({
  name,hash,file:path.join(__dirname,'models',name),
  url:'https://huggingface.co/Acly/MobileSAM/resolve/' + revision + '/' + name
}))

function verified(model,file = model.file) {
  const bytes = readFileSync(file)
  if (createHash('sha256').update(bytes).digest('hex') !== model.hash) {
    throw new Error('模型校验失败 ' + model.name)
  }
  return bytes
}
module.exports = {models,verified}
