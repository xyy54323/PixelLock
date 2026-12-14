class BrushPicker {
  constructor(onPick) {
    const dialog = document.getElementById('brushDialog')
    const trigger = document.getElementById('boardPen')
    const list = document.getElementById('brushTypes')
    const brushes = {round:'圆笔', pencil:'铅笔', marker:'马克笔', spray:'喷笔'}
    const select = type => {
      this.type = trigger.dataset.brush = type
      this.name = brushes[type]
      trigger.setAttribute('aria-label', '选择画笔，当前为' + this.name)
      for (const button of list.children) button.setAttribute('aria-pressed', button.dataset.brush === type)
    }
    for (const [type, name] of Object.entries(brushes)) {
      const option = document.createElement('button')
      option.dataset.brush = type
      const canvas = document.createElement('canvas')
      canvas.setAttribute('aria-hidden','true')
      option.append(canvas, name)
      option.onclick = () => {
        select(type)
        dialog.close()
        onPick()
      }
      list.append(option)
    }
    select('round')
    document.getElementById('closeBrush').onclick = () => dialog.close()
    dialog.addEventListener('click', e => {
      if (e.target !== dialog) return
      const box = dialog.getBoundingClientRect()
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) dialog.close()
    })
    this.open = () => {
      const color = document.getElementById('boardColor').value
      if (color !== this.previewColor) {
        const rgb = parseInt(color.slice(1),16)
        const brightness = .299 * (rgb >> 16) + .587 * (rgb >> 8 & 255) + .114 * (rgb & 255)
        list.classList.toggle('lightPaper',brightness < 105)
        for (const button of list.children) this.sample(button.firstChild,button.dataset.brush,color)
        this.previewColor = color
      }
      dialog.showModal()
      list.querySelector('[aria-pressed=true]').focus({preventScroll:true})
    }
  }

  // Render the same gesture on a small, independent board for each nib.
  sample(canvas, type, color) {
    const width = canvas.width = 256, height = canvas.height = 80
    const edit = new Uint8Array(width * height).fill(255), protect = new Uint8Array(edit.length)
    const history = new MaskHistory(width,height,edit,protect)
    const board = new SketchBoard({base:canvas,edit,protect,history})
    board.begin()
    let x = 20, y = 56
    for (let i = 1; i <= 54; i++) {
      const nextX = x + 4, nextY = 40 + 19 * Math.cos(i / 54 * Math.PI * 3 + .5)
      board.line(x,y,nextX,nextY,28,color,type)
      x = nextX
      y = nextY
    }
    board.commit()
    const image = new ImageData(width,height)
    const pixels = new Uint32Array(image.data.buffer)
    for (let i = 0; i < pixels.length; i++) pixels[i] = board.pixel(i)
    canvas.getContext('2d').putImageData(image,0,0)
  }
}
