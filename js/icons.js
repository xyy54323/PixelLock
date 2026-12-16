(() => {
  const lines = {
    picture:'M3 4h18v16H3zM3 16l5-5 5 5 3-3 5 5M17 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
    move:'M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3',
    up:'M12 20V4m-7 7 7-7 7 7',
    down:'M12 4v16m7-7-7 7-7-7',
    trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
    check:'M4 12l5 5L20 6',
    copy:'M8 8h12v13H8zM4 16V4h11',
    stroke: 'M3 17C5 9 7 4 10 5s-1 14 3 14c3 0 4-11 8-11',
    lasso: 'M19 12c-1 3-5 5-9 5-5 0-8-2.5-8-6s4-6.5 9-6.5h1M7 15c-2 0-3 1.5-2.5 3S7 20 8.5 19c2-1.5.5-4-1.5-4m0 4.5c1 2 5 2 7 1M18 2l1.4 3.6L23 7l-3.6 1.4L18 12l-1.4-3.6L13 7l3.6-1.4Z',
    settings: 'M10 2h4l.6 2.6 1.8 1 2.6-.8 2 3.5-2 1.8v3.8l2 1.8-2 3.5-2.6-.8-1.8 1L14 22h-4l-.6-2.6-1.8-1-2.6.8-2-3.5 2-1.8v-3.8l-2-1.8 2-3.5 2.6.8 1.8-1ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
    pencil: 'm15 5 2.5-2.5a1.5 1.5 0 0 1 2 0l2 2a1.5 1.5 0 0 1 0 2L19 9M15 5 4 16l-1 5 5-1L19 9m-4-4 4 4M13 21h8',
    spark: 'm10 3 2.4 6.6L19 12l-6.6 2.4L10 21l-2.4-6.6L1 12l6.6-2.4ZM19 2v6m-3-3h6m-2 12v4m-2-2h4',
    brush: 'm9 12 8.8-9a2.25 2.25 0 0 1 3.2 3.2L12 15M6 14c-2 1-1.2 4.7-4 6 5 1.6 10 .4 10-3.6a3.7 3.7 0 0 0-6-2.4Z',
    shield: 'M12 2 4 5.5V12q0 6 8 10 8-4 8-10V5.5ZM12 8v7m-3.5-3.5h7',
    verified: 'M12 2 4 5.5V12q0 6 8 10 8-4 8-10V5.5ZM8 11.5l3 3 5-5',
    erase: 'm3 13 9-10a2 2 0 0 1 3 0l6 6a2 2 0 0 1 0 3l-8 9H8l-5-5a2 2 0 0 1 0-3ZM7 9l9 9m-4 3h10',
    rect: 'M8 3H5a2 2 0 0 0-2 2v3m0 3v2m0 3v3a2 2 0 0 0 2 2h3m3 0h2m3 0h3a2 2 0 0 0 2-2v-3m0-3v-2m0-3V5a2 2 0 0 0-2-2h-3m-3 0h-2',
    hand: 'M7 12V5a1.7 1.7 0 1 1 3.4 0v6-8a1.7 1.7 0 0 1 3.4 0v8-6a1.7 1.7 0 0 1 3.4 0v7-4a1.7 1.7 0 0 1 3.4 0v6c0 5-3 8-7.6 8-3.4 0-5-1.5-7-4l-4-6a1.8 1.8 0 0 1 3-2l2 2Z',
    help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2m0 3v.2',
    keyboard: 'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 12h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M8 15h8',
    folder: 'M3 18V6q0-2 2-2h5l2 3h7q2 0 2 2v1M3 19l3-8h16l-3 9H4q-1 0-1-1Z',
    download: 'M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
    layers: 'm12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5',
    undo: 'm9 5-6 6 6 6M3 11h11q7 0 7 8',
    redo: 'm15 5 6 6-6 6m6-6H10q-7 0-7 8',
    eye: 'M2 12Q12-4 22 12 12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
    compare: 'M12 2v20M8 5H4v14h4m8 0h4V5h-4',
    arrows: 'm9 8-4 4 4 4m6-8 4 4-4 4',
    minus: 'M5 12h14',
    plus: 'M5 12h14m-7-7v14',
    fit: 'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5M7 8h10v8H7Z',
    reset: 'M3 4v6h6M3.5 10a9 9 0 1 1 1.4 7',
    replace: 'M3 8h17l-4-4m5 12H4l4 4',
    align: 'M3 8V5q0-2 2-2h3m8 0h3q2 0 2 2v3m0 8v3q0 2-2 2h-3m-8 0H5q-2 0-2-2v-3M12 6v12m-6-6h12m-2 0a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
    tune: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    lock: 'M5 10h14v10H5ZM8 10V7a4 4 0 1 1 8 0v3m-4 4v2',
    close: 'M6 6l12 12M18 6 6 18'
  }
  const template = document.querySelector('#layerRow')?.content
  const elements = [...document.querySelectorAll('[data-icon]'),...(template?.querySelectorAll('[data-icon]') || [])]
  elements.forEach(el => {
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const path = document.createElementNS(icon.namespaceURI, 'path')
    icon.setAttribute('viewBox', '0 0 24 24')
    icon.setAttribute('aria-hidden', 'true')
    path.setAttribute('d', lines[el.dataset.icon])
    icon.append(path)
    el.prepend(icon)
  })
})()
