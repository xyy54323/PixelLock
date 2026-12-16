'use strict'

class Shortcuts {
  static groups = [
    ['工具', [
      ['edit','修改画笔 / 画板画笔','B'], ['protect','保护画笔','P'],
      ['erase','擦除 / 画板橡皮','E'], ['rect','矩形框选','R'],
      ['smart','智能线圈','W'], ['move','智能移动','T'], ['board','画板','D'], ['hand','抓手','H'],
      ['smaller','减小画笔','['], ['larger','增大画笔',']']
    ]],
    ['编辑', [
      ['undo','撤销','Ctrl+Z'], ['redo','重做','Ctrl+Shift+Z'],
      ['selectAll','全选','Ctrl+A'], ['overlay','显示 / 隐藏蒙版','M'],
      ['codex','AI 生成','Ctrl+G'], ['continueEdit','继续编辑','Ctrl+Enter'], ['layersToggle','图层面板','L'],
      ['newLayer','新建图层','Ctrl+Shift+N']
    ]],
    ['画布与视图', [
      ['pan','临时抓手（按住）','Space'], ['peek','查看原图（按住）','\\'],
      ['minus','缩小','-'], ['plus','放大','='],
      ['fit','适应窗口','Ctrl+0'], ['percent','实际大小','Ctrl+1'],
      ['view-base','原图','1'], ['view-candidate','AI 图','2'],
      ['view-result','合成','3'], ['view-split','对比','4'], ['view-diff','差异','5']
    ]],
    ['文件与设置', [
      ['open','打开原图','Ctrl+O'], ['candidate','导入 AI 图','Ctrl+Shift+O'],
      ['export','导出 PNG','Ctrl+S'], ['settings','设置','Ctrl+,'], ['help','操作指南','Shift+/']
    ]]
  ]
  static items = Shortcuts.groups.flatMap(([,items]) => items)
  static defaults = new Map(Shortcuts.items.map(([id,,key]) => [id,key]))
  static labels = new Map(Shortcuts.items.map(([id,label]) => [id,label]))
  static storageKey = 'pixellock.shortcuts.v1'
  static aliases = new Map([
    ['Ctrl+Y','redo'], ['Shift+=','plus'], ['Ctrl+=','plus'], ['Ctrl+Shift+=','plus'], ['Ctrl+-','minus']
  ])

  static valid(key) {
    return typeof key === 'string' && /^(Ctrl\+)?(Alt\+)?(Shift\+)?([A-Z0-9]|[.,;'/=\x60\[\]\\-]|Space|Enter|Home|End|PageUp|PageDown|Arrow(Up|Down|Left|Right)|F([1-9]|1[0-2]))$/.test(key)
      && !['Alt+F4','Ctrl+W','Ctrl+R','Ctrl+Shift+R','Ctrl+Shift+I','Ctrl+Alt+Delete'].includes(key)
  }

  static chord(event) {
    if (event.isComposing || event.keyCode === 229) return ''
    const {code, key} = event
    const punctuation = {
      Space:'Space', BracketLeft:'[', BracketRight:']', Backslash:'\\', Equal:'=', Minus:'-',
      Comma:',', Period:'.', Slash:'/', Semicolon:';', Quote:"'", Backquote:'\x60',
      NumpadEnter:'Enter', NumpadAdd:'=', NumpadSubtract:'-'
    }
    let base = /^(Key[A-Z]|Digit\d|Numpad\d)$/.test(code) ? code.slice(-1) : punctuation[code] || key
    if (!base) return ''
    if (base === ' ') base = 'Space'
    if (base === '?') base = '/'
    if (base === '+') base = '='
    if (base.length === 1) base = base.toUpperCase()
    const shift = event.shiftKey || key === '?' || key === '+'
    const chord = (event.ctrlKey || event.metaKey ? 'Ctrl+' : '') + (event.altKey ? 'Alt+' : '') +
      (shift ? 'Shift+' : '') + base
    return Shortcuts.valid(chord) ? chord : ''
  }

  constructor(storage) {
    this.keys = new Map(Shortcuts.defaults)
    try {
      this.storage = storage || window.localStorage
      const saved = JSON.parse(this.storage.getItem(Shortcuts.storageKey))
      if (!saved || typeof saved !== 'object') return
      const keys = new Map(this.keys)
      for (const id of keys.keys()) {
        if (!Object.hasOwn(saved,id)) continue
        if (saved[id] !== '' && !Shortcuts.valid(saved[id])) return
        keys.set(id,saved[id])
      }
      // A new default must never take over a shortcut from an older profile.
      for (const id of ['smart','move','layersToggle','newLayer']) {
        if (!Object.hasOwn(saved,id) && Object.values(saved).includes(keys.get(id))) keys.set(id,'')
      }
      const used = [...keys.values()].filter(Boolean)
      if (new Set(used).size === used.length) this.keys = keys
    } catch { /* Inaccessible or malformed preferences leave the defaults intact. */ }
  }

  get(id) { return this.keys.get(id) }
  display(id) { return this.get(id)?.replace('Space','空格') || '' }
  title(id, label) {
    const key = this.display(id)
    return key ? label + ' (' + key + ')' : label
  }
  action(event) {
    const key = Shortcuts.chord(event)
    if (!key) return
    return this.owner(key)
  }
  owner(key) {
    for (const [id,value] of this.keys) if (value === key) return id
    // Preserve additional zoom and redo keys until the corresponding action is customized.
    const alias = Shortcuts.aliases.get(key)
    if (alias && this.keys.get(alias) === Shortcuts.defaults.get(alias)) return alias
  }
  bind(id,key) {
    if (!this.keys.has(id) || (key !== '' && !Shortcuts.valid(key))) return {ok:false,error:'不支持这个按键，请换一个。'}
    const other = key && this.owner(key)
    if (other && other !== id) {
      return {ok:false,error:key + ' 已绑定「' + Shortcuts.labels.get(other) + '」，请先清除原绑定。'}
    }
    const next = new Map(this.keys)
    next.set(id,key)
    return this.save(next)
  }
  reset() { return this.save(new Map(Shortcuts.defaults), true) }
  save(keys, reset = false) {
    try {
      if (reset) this.storage.removeItem(Shortcuts.storageKey)
      else this.storage.setItem(Shortcuts.storageKey,JSON.stringify(Object.fromEntries(keys)))
    } catch { return {ok:false,error:'无法保存按键设置，请检查本地存储空间。'} }
    this.keys = keys
    this.onChange?.()
    return {ok:true}
  }
}

if (typeof module !== 'undefined') module.exports = Shortcuts
