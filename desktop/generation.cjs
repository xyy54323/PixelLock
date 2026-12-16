'use strict'

const maxImage = 32 * 1024 * 1024
// A 1536px square in RGBA8 is 9 MiB before PNG overhead.
const maxReference = 12 * 1024 * 1024
const png = Buffer.from([137,80,78,71,13,10,26,10])
const header = Buffer.from('0000000d49484452','hex') // 13-byte IHDR
const end = Buffer.from('0000000049454e44ae426082','hex') // empty IEND and CRC

const continuity = [
  'When removing an object, reconstruct what continues behind it, including where its own shadow or reflection was. Do not replace it with a new object.',
  'Use the nearest unmasked parts of the same surface at the same depth as references. Trace features crossing the selection and continue them from both sides at their actual positions.',
  'Match the local texture direction, spacing, scale, sharpness, grain, light and color gradients. Keep the original medium and mark-making.',
  'For instance, on water continue the neighboring ripples and reflected highlights at the same height, width and rhythm. Avoid a smooth, blurry or repeated patch.',
  'Apply these continuity constraints only to surfaces that should continue. Honor intentional material or style changes in the requested subject.',
  'Preserve the exact framing, aspect ratio, geometry, lighting, viewpoint and unmasked background.',
].join(' ')

function referenceInstructions(sketch) {
  const role = sketch ?
    'Image 2 is a rough sketch aligned pixel for pixel to image 1. Use its exact positions, proportions, outlines, pose and layout together with the requested edit to render the finished subject. Treat colored marks as color guidance for those parts unless the user specifies otherwise. Ignore the plain background. Do not render the sketch strokes or construction lines.' :
    'Follow the requested edit about how to use image 2 first. Otherwise judge whether image 2 is a rough sketch or a subject reference. ' +
    'For a sketch, render the finished subject in the selection following its composition, outlines, pose and proportions. Omit construction lines. ' +
    'For a subject reference, replace the selected subject in image 1 with the subject from image 2. Preserve its distinctive features, colors and material. Exclude the background of image 2.'
  return 'The mask applies to image 1. ' + role +
    ' Match the perspective, light, shadows, reflections, texture and visual style of image 1. Keep its framing, aspect ratio and unmasked background.'
}

function pngDimensions(data,label,limit = maxImage) {
  if (!(data instanceof Uint8Array) || data.length < 57 || data.length > limit) {
    throw new Error(label + '大小无效，请重新选择图片。')
  }
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  if (!bytes.subarray(0,8).equals(png) || !bytes.subarray(8,16).equals(header) || !bytes.subarray(-12).equals(end)) {
    throw new Error(label + '的 PNG 数据无效，请重新选择图片。')
  }
  const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20)
  if (!w || !h || w > 1536 || h > 1536) throw new Error(label + '尺寸无效，长边不得超过 1536 像素。')
  return w + '×' + h
}

function validateRequest(request) {
  const { prompt = '', image, mask, reference, sketch = false, move = false } = request || {}
  if (typeof move !== 'boolean' || (move && reference !== undefined)) throw new Error('智能移动请求无效，请重新选择移动区域。')
  if (typeof sketch !== 'boolean' || (sketch && !reference)) throw new Error('草稿数据无效，请重新绘制。')
  if (typeof prompt !== 'string' || prompt.length > 2000) throw new Error('修改要求应为不超过 2000 个字符的文字。')
  if (!prompt.trim() && reference === undefined) throw new Error('请输入修改要求或添加参考图。')
  const size = pngDimensions(image,'原图裁剪')
  if (size !== pngDimensions(mask,'选区蒙版')) throw new Error('原图裁剪与蒙版尺寸不匹配。')
  if (reference !== undefined) {
    const referenceSize = pngDimensions(reference,sketch ? '草稿' : '参考图',maxReference)
    if (sketch && size !== referenceSize) throw new Error('草稿与原图裁剪尺寸不匹配，请重新绘制。')
  }
}

function supportedImage(bytes) {
  return bytes.length <= maxImage && bytes.length >= 24 &&
    (bytes.subarray(0,8).equals(png) || (bytes[0] === 255 && bytes[1] === 216) ||
      (bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP'))
}

function decodeImage(value) {
  if (typeof value === 'string' && value) {
    const encoded = value.replace(/^data:image\/(png|webp|jpeg);base64,/i, '')
    if (encoded.length <= Math.ceil(maxImage/3)*4) {
      const bytes = Buffer.from(encoded,'base64')
      if (supportedImage(bytes)) return bytes
    }
  }
}

module.exports = {continuity,referenceInstructions,validateRequest,supportedImage,decodeImage,maxImage}
