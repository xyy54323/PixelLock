(() => {
  'use strict'
  const button = document.getElementById('blendHelp')
  const note = document.getElementById('blendHelpText')
  const sheet = button.closest('dialog')
  for (const [title,text] of [
    ['向内羽化','控制选区边缘向内过渡的宽度。'],
    ['不透明度','数值越低，透出的原图越多。']
  ]) {
    const line = document.createElement('p')
    const label = document.createElement('strong')
    label.textContent = title
    line.append(label,text)
    note.append(line)
  }

  let pinned = false, leaveTimer
  function place() {
    if (note.hidden) return
    const icon = button.getBoundingClientRect()
    const center = icon.left + icon.width / 2
    const left = Math.max(8,Math.min(center - note.offsetWidth/2,innerWidth - note.offsetWidth - 8))
    const above = icon.top - note.offsetHeight - 7
    const below = above < 8
    note.classList.toggle('below',below)
    note.style.setProperty('--tip-center',center - left + 'px')
    note.style.left = left + 'px'
    note.style.top = (below ? icon.bottom + 7 : above) + 'px'
  }
  function show(open,keep = false) {
    clearTimeout(leaveTimer)
    pinned = open && keep
    button.setAttribute('aria-expanded',open)
    note.hidden = !open
    place()
  }
  button.onclick = () => show(!pinned,true)
  button.onpointerenter = event => { if (event.pointerType === 'mouse') show(true,pinned) }
  note.onpointerenter = () => clearTimeout(leaveTimer)
  button.onpointerleave = note.onpointerleave = () => {
    if (!pinned) leaveTimer = setTimeout(() => show(false),180)
  }
  button.addEventListener('keydown',event => {
    if (event.key === ' ' || event.key === 'Enter') event.stopPropagation()
  })
  document.addEventListener('keydown',event => {
    if (!note.hidden && event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      show(false)
    }
  },true)
  document.addEventListener('pointerdown',event => {
    if (!note.hidden && !button.contains(event.target) && !note.contains(event.target)) show(false)
  },true)
  window.addEventListener('blur',() => show(false))
  window.addEventListener('resize',place)
  if (sheet) {
    sheet.addEventListener('cancel',event => {
      if (note.hidden) return
      event.preventDefault()
      show(false)
    })
    sheet.addEventListener('close',() => show(false))
    new ResizeObserver(place).observe(sheet)
    sheet.addEventListener('scroll',() => show(false))
  } else {
    button.addEventListener('blur',() => show(false))
    button.closest('aside').addEventListener('scroll',() => show(false))
  }
})()
