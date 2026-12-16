'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Stack = require('../js/layers.js')
require('../js/composite.js')
require('../js/smart-mask.js')
const Raster = require('../js/move-raster.js')

globalThis.ImageData = class {
  constructor(data,width,height) {
    if (height===undefined) [data,width,height] = [new Uint8ClampedArray(data*width*4),data,width]
    Object.assign(this,{data,width,height})
  }
}
function base(width,height) {
  const data = new Uint8ClampedArray(width*height*4)
  for (let i=0;i<data.length;i+=4) data.set([12,23,34,255],i)
  return new ImageData(data,width,height)
}

test('a new paint layer has no footprint, and undo restores the live edit and layer order',() => {
  const original=base(3,4), stack=new Stack(original)
  const edit=stack.live
  const frozen={...edit,part:Raster.cut(original,new Uint8Array(12).fill(1))}
  const a=stack.newPaint(frozen)
  assert.equal(stack.live.removed,true)
  assert.notEqual(stack.items[0].id,stack.live.id)
  assert.equal(stack.selected,a.id)
  assert.equal(Stack.render(original,[a]),original)
  assert.equal(Stack.inspect(original,original,[a]).selected,0)
  const b=stack.newPaint()
  assert.notEqual(a.name,b.name)
  assert.ok(stack.step(true) && stack.step(true))
  assert.equal(stack.items.length,0)
  assert.equal(stack.live,edit)
  assert.ok(stack.step(false))
  assert.equal(stack.selected,a.id)
})

test('stroke previews match the final stack through layers above, clipped crops, opacity and erasing',() => {
  const orig=base(6,5)
  const ink=Stack.make('paint','ink',null,{opacity:65})
  const patch=(x,y,w,h,rgba) => {
    const part={x,y,width:w,height:h,mask:new Uint8Array(w*h).fill(1),data:new Uint8ClampedArray(w*h*4)}
    for (let i=0;i<w*h;i++) part.data.set(rgba,i*4)
    return part
  }
  const under=Stack.make('object','under',patch(0,0,4,4,[20,180,42,255]))
  const over=Stack.make('ai','over',patch(3,3,3,2,[255,190,60,255]),{opacity:40})
  const stack=new Stack(orig,[under,ink,over])
  const part=patch(2,2,3,2,[110,180,220,255])
  part.mask[1]=0
  const preview=stack.previewPaint(ink,part)
  const full=Stack.render(orig,[under,{...ink,part},over])
  for (let y=0;y<2;y++) {
    const i=((y+2)*6+2)*4
    assert.deepEqual(preview.data.slice(y*12,y*12+12),full.data.slice(i,i+12))
  }
  assert.equal(ink.part,null)
})

test('translate through a protected target, verify both footprints and reject a stray edit',() => {
  const image = base(6,2)
  image.data.set([51,103,74,255,42,90,0,255])
  const edit = new Uint8Array(12), protect = new Uint8Array(12)
  edit[0]=edit[1]=255
  protect[3]=255
  const part = Raster.cut(image,edit,protect)
  const shifted = Raster.transform(part,{dx:3},6,2)
  const clipped = Stack.except(shifted,protect,6)
  assert.deepEqual([...part.mask],[1,1])
  assert.deepEqual([...clipped.mask],[0,1])
  const items = [Stack.make('repair','gap',Raster.gap(part)),Stack.make('object','move',clipped)]
  const output = Stack.render(image,items)
  assert.deepEqual(output.data.slice(12,16),image.data.slice(12,16))
  assert.deepEqual(output.data.slice(16,20),image.data.slice(4,8))
  assert.equal(Stack.inspect(image,output,items).outside,0)
  output.data[12]++
  output.data[44]++
  assert.equal(Stack.inspect(image,output,items).outside,2)
  protect[4]=255
  assert.equal(Stack.except(shifted,protect,6),null)
})

test('a short drag repairs exposed pixels without repainting the new object, protected pixels or distant corners',() => {
  const image = base(38,33)
  const mask = new Uint8Array(49).fill(1)
  const src = {x:10,y:11,width:7,height:7,mask}
  const dst = {...src,x:14,y:10}
  const protect = new Uint8Array(38*33)
  protect[19*38+19]=255
  const {edit,origin,light} = Stack.moveMasks(image,src,dst,protect)
  for (let y=0; y<7; y++) for (let x=0; x<7; x++) {
    assert.equal(edit[(dst.y+y)*38+dst.x+x],0)
    assert.equal(origin[(src.y+y)*38+src.x+x],x>=4 && y<6 ? 0 : 255)
  }
  for (let i=0;i<edit.length;i++) {
    assert.equal(edit[i],origin[i]+light[i])
    assert.ok(edit[i]===255 || edit[i]===0)
  }
  assert.equal(edit[0],0)
  assert.equal(edit[19*38+19],0)
  assert.equal(edit[19*38+18],255)
  assert.equal(edit.at(-1),0)
})

test('the shadow meets the foot of the object without giving the AI permission to redraw it',() => {
  const target = {x:3,y:4,width:2,height:8,mask:new Uint8Array(16).fill(1)}
  target.mask[15]=0
  const edit = new Uint8Array(20*20)
  edit[12*20+3]=255
  const blend=Stack.contactBlend(edit,target,20,2)
  assert.equal(blend[11*20+3],255)
  assert.equal(blend[11*20+4],0)
  assert.equal(blend[4*20+3],0)
  assert.equal(blend[12*20+3],255)
  assert.equal(edit.filter(Boolean).length,1)
})

test('transparent foreground blends over lower layers while a replacement can clear alpha',() => {
  const paper = base(2,1)
  const part = {x:0,y:0,width:2,height:1,data:Uint8ClampedArray.of(112,123,134,128,10,20,30,0),mask:Uint8Array.of(1,1)}
  const object = Stack.make('object','top',part)
  assert.deepEqual([...Stack.render(paper,[object]).data],[62,73,84,255,12,23,34,255])
  assert.deepEqual([...Stack.render(paper,[{...object,kind:'ai'}]).data],[...part.data])
  assert.deepEqual([...Stack.render(paper,[{...object,opacity:50}]).data],[37,48,59,255,12,23,34,255])
  assert.deepEqual([...paper.data],[12,23,34,255,12,23,34,255])
  assert.throws(() => Stack.render(paper,[{...object,part:{...part,x:1}}]),RangeError)
})

test('mixed opacity and reorder history shares source buffers and drops redo on a new edit',() => {
  const image = base(2,1)
  const a = Stack.make('ai','A',Raster.cut(image,Uint8Array.of(0,255)))
  const b = Stack.make('object','B',Raster.cut(image,Uint8Array.of(255,0)))
  const stack = new Stack(image,[a,b])
  stack.change(a,{opacity:64},true)
  stack.change(a,{opacity:7},true)
  assert.equal(stack.items[0].opacity,7)
  assert.equal(stack.items[0].part,a.part)
  stack.step(true)
  assert.equal(stack.canUndo,false)
  assert.equal(stack.items[0],a)
  stack.reorder(a,1)
  assert.deepEqual(stack.items,[b,a])
  assert.equal(stack.canRedo,false)
  stack.remove(b)
  stack.step(true)
  assert.deepEqual(stack.items,[b,a])
  stack.step(false)
  assert.deepEqual(stack.items,[a])
})

test('two exact per-pixel feather weights remain adjustable over different backgrounds',() => {
  const candidate = base(2,1)
  candidate.data.set([212,223,234,255,112,123,134,255])
  const item = Stack.make('ai','paint',Raster.cut(candidate,Uint8Array.of(255,255)),{strength:Float64Array.of(.5,.75)})
  const paper = base(2,1)
  assert.deepEqual([...Stack.render(paper,[{...item,opacity:40}]).data],[52,63,74,255,42,53,64,255])
  paper.data.fill(255)
  assert.deepEqual([...Stack.render(paper,[item]).data],[234,239,245,255,148,156,164,255])
})
