'use strict'

// The desktop combines shortcut preferences with the same API form used by Android.
class DesktopSettings extends ApiSettings {
  constructor(changed) {
    super(changed)
    this.shortcuts = new Shortcuts()
    this.bindingButtons = new Map()
    this.buildBindings()
    this.renderBindings()
    document.getElementById('settings').onclick = () => this.openKeys()
    this.keySettings.onclick = () => this.selectKeys(true)
    this.apiSettings.onclick = () => this.selectKeys(false)
    this.resetBindings.onclick = () => {
      this.cancelCapture()
      const result = this.shortcuts.reset()
      this.renderBindings()
      this.status(result.ok ? '已恢复默认按键。' : result.error, !result.ok)
    }
    this.dialog.addEventListener('keydown', event => this.capture(event))
    this.dialog.addEventListener('close', () => this.cancelCapture())
    window.addEventListener('blur', () => this.cancelCapture())
  }

  async openKeys() {
    if (this.dialog.open) return
    this.selectKeys(true)
    await super.open()
    if (this.dialog.open && !this.bindingsPanel.hidden) {
      this.bindingList.scrollTop = 0
      this.keySettings.focus()
    }
  }

  // The shortcut inside the generation dialog should land directly on API settings.
  open(config) {
    if (this.dialog.open) return
    this.selectKeys(false)
    return super.open(config)
  }

  selectKeys(keys) {
    this.cancelCapture()
    this.hideModels()
    this.hideKey()
    this.keySettings.setAttribute('aria-pressed',keys)
    this.apiSettings.setAttribute('aria-pressed',!keys)
    this.bindingsPanel.hidden = !keys
    this.apiForm.hidden = keys
    if (keys) {
      this.status()
      if (!this.confirmClearApi.hidden) this.refresh()
    }
  }

  buildBindings() {
    for (const [name,items] of Shortcuts.groups) {
      const group = document.createElement('div')
      const heading = document.createElement('h3')
      heading.textContent = name
      group.append(heading)
      for (const [id,label] of items) {
        const row = document.createElement('div')
        row.textContent = label
        const button = document.createElement('button')
        button.dataset.bind = id
        button.setAttribute('aria-describedby','bindingStatus')
        button.onclick = () => {
          const cancel = this.recording === id
          this.cancelCapture()
          if (cancel) return
          this.recording = id
          button.setAttribute('aria-pressed','true')
          button.textContent = '请按键…'
          this.status('为「' + label + '」按下新的快捷键。')
        }
        button.onblur = () => { if (this.recording === id) this.cancelCapture() }
        this.bindingButtons.set(id,button)
        row.append(button)
        group.append(row)
      }
      this.bindingList.append(group)
    }
  }

  renderBindings() {
    for (const [id,button] of this.bindingButtons) {
      const key = this.shortcuts.display(id)
      button.textContent = key || '未绑定'
      button.classList.toggle('unbound', !key)
      button.setAttribute('aria-label',Shortcuts.labels.get(id) + '，' + button.textContent + '，点击修改')
      button.setAttribute('aria-pressed','false')
    }
  }

  status(text = '点击右侧按键，再按下新的快捷键。', error = false) {
    this.bindingStatus.textContent = text
    this.bindingStatus.classList.toggle('conflict',error)
  }

  cancelCapture() {
    if (!this.recording) return
    this.recording = null
    this.renderBindings()
    this.status()
  }

  capture(event) {
    if (!this.recording || event.key === 'Tab') return
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat || event.isComposing || ['Control','Alt','Meta','Shift'].includes(event.key)) return
    if (event.key === 'Escape') return this.cancelCapture()
    const id = this.recording
    const clear = ['Delete','Backspace'].includes(event.key)
    const key = Shortcuts.chord(event)
    if (!clear && !key) return this.status('无法使用这个按键，请换一个或按 Esc 取消。',true)
    const result = this.shortcuts.bind(id,clear ? '' : key)
    this.cancelCapture()
    if (!result.ok) return this.status(result.error,true)
    const name = '「' + Shortcuts.labels.get(id) + '」'
    this.status(clear ? '已清除' + name + '的绑定。' : name + '已绑定 ' + this.shortcuts.display(id))
  }
}
