class ApiSettings {
  constructor(changed) {
    this.changed = changed
    this.dialog = document.getElementById('apiDialog')
    for (const el of this.dialog.querySelectorAll('[id]')) this[el.id] = el
    const shortcut = document.getElementById('apiSettings')
    shortcut.hidden = !window.desktop
    shortcut.onclick = () => this.open()
    this.closeApi.onclick = this.cancelApi.onclick = () => this.dialog.close()
    this.serial = 0
    this.keySerial = 0
    this.toggleApiKey.onclick = () => this.toggleKey()
    window.addEventListener('blur', () => this.hideKey())
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.hideKey() })
    this.dialog.oncancel = e => {
      if (!this.modelPicker.hidden) { e.preventDefault(); this.hideModels(); this.showField(this.apiModel) }
      else if (this.saving) e.preventDefault()
    }
    this.dialog.onclose = () => {
      this.hideKey()
      this.apiKey.value = ''
      this.hideModels()
    }
    this.fetchModels.onclick = () => this.listModels()
    this.closeModels.onclick = () => { this.hideModels(); this.showField(this.apiModel) }
    this.modelList.onchange = () => this.selectModel(this.modelList.value)
    this.modelSearch.oninput = () => this.filterModels()
    this.modelSearch.onkeydown = e => {
      if (e.isComposing || !['Enter','ArrowDown'].includes(e.key)) return
      e.preventDefault()
      if (e.key === 'Enter') this.selectModel(this.modelList.options[0]?.value)
      else this.modelList.focus()
    }
    this.apiForm.oninput = e => {
      if (e.target === this.apiKey) this.keySerial++
      if (e.target === this.apiBaseUrl || e.target === this.apiModel) this.hideKey()
      if (e.target === this.apiBaseUrl) this.apiKey.value = ''
      if ([this.apiBaseUrl,this.apiKey,this.apiModel].includes(e.target)) {
        this.hideModels()
        this.refresh()
      }
    }
    this.apiForm.onsubmit = e => { e.preventDefault(); this.save(false) }
    this.clearApi.onclick = () => {
      this.hideKey()
      this.hideModels()
      this.confirmClearApi.hidden = false
      this.clearApi.hidden = this.saveApi.hidden = true
      this.cancelApi.focus()
    }
    this.confirmClearApi.onclick = () => this.save(true)
    if (this.apiFields) {
      // Android resizes the field area when the IME appears or the phone rotates.
      new ResizeObserver(() => {
        const field = document.activeElement
        if (this.dialog.open && this.apiFields.contains(field)) field.scrollIntoView({block:'nearest'})
      }).observe(this.apiFields)
    }
  }
  showField(field) {
    if (!this.apiFields) return field.focus()
    // Wait for an explicit tap before opening the phone keyboard.
    if (this.apiFields.contains(document.activeElement)) document.activeElement.blur()
    field.scrollIntoView({block:'nearest'})
  }
  canReuse() {
    return this.previous?.hasKey && this.apiBaseUrl.value.trim().replace(/\/+$/,'') === this.previous.baseUrl
  }
  updateEye() {
    const visible = this.apiKey.type === 'text'
    const label = visible ? '隐藏密钥' : '显示密钥'
    this.toggleApiKey.title = visible ? label : '显示密钥（15 秒后自动隐藏）'
    this.toggleApiKey.setAttribute('aria-label',label)
    this.toggleApiKey.setAttribute('aria-pressed',visible)
    this.toggleApiKey.disabled = this.saving || (!this.apiKey.value && !this.canReuse() && !visible)
  }
  hideKey() {
    this.keySerial++
    clearTimeout(this.hideTimer)
    this.apiKey.type = 'password'
    // A revealed saved key is only a preview. Never resubmit it as a new key.
    if (this.apiKey.readOnly) this.apiKey.value = ''
    this.apiKey.readOnly = false
    this.updateEye()
  }
  async toggleKey() {
    if (this.apiKey.type === 'text') return this.hideKey()
    if (!this.apiKey.value) {
      if (!this.canReuse()) return
      const serial = ++this.keySerial
      this.toggleApiKey.disabled = true
      let key
      try { key = await window.desktop.revealApiKey(this.previous) } catch {}
      if (serial !== this.keySerial || !this.dialog.open) return
      this.updateEye()
      if (!key) return this.error('无法读取已保存的密钥，请重新打开 API 设置。')
      this.apiKey.readOnly = true
      this.apiKey.value = key
      this.apiKey.scrollLeft = 0
    }
    this.apiKey.type = 'text'
    this.updateEye()
    this.hideTimer = setTimeout(() => this.hideKey(),15000)
  }
  refresh() {
    const baseUrl = this.apiBaseUrl.value.trim().replace(/\/+$/,'')
    this.updateEye()
    this.endpointNote.textContent = !baseUrl ? '' : /\/images\/generations$/i.test(baseUrl) ?
      '使用图生图接口与选区坐标，输出 2K，开启水印。' : '使用 /images/edits 和透明 PNG 蒙版。'
    this.apiKey.placeholder = this.canReuse() ? '已加密保存，留空沿用原密钥' : '粘贴密钥，无需填写 Bearer'
    this.confirmClearApi.hidden = this.apiError.hidden = true
    this.saveApi.hidden = false
    this.clearApi.hidden = !this.previous?.hasKey && !this.previous?.error
  }
  hideModels() {
    this.serial++
    this.models = []
    this.unknown = []
    this.modelSearch.value = ''
    this.modelList.replaceChildren()
    this.modelPicker.hidden = true
    this.fetchModels.setAttribute('aria-expanded',false)
    this.fetchModels.disabled = false
    this.fetchModels.textContent = '获取模型'
  }
  filterModels() {
    const query = this.modelSearch.value.trim().toLowerCase()
    const matches = id => id.toLowerCase().includes(query)
    const images = this.models.filter(matches)
    const filtered = query ? images.concat(this.unknown.filter(matches)) : images
    this.modelCount.textContent = filtered.length ? filtered.length + ' 个模型' : query ? '无匹配模型' : '未识别到图像模型'
    // Limit the visible list for large gateways. Search still covers every ID.
    const visible = filtered.slice(0,500)
    if (visible.length < filtered.length) this.modelCount.textContent = '前 500 / ' + filtered.length
    this.modelList.replaceChildren(...visible.map((id,i) => new Option(i < images.length ? id : id + '  ·  用途未确认',id)))
    this.modelList.selectedIndex = -1
    this.modelList.hidden = !filtered.length
  }
  selectModel(model) {
    if (!model) return
    this.apiModel.value = model
    this.hideModels()
    this.showField(this.apiModel)
  }
  async listModels() {
    if (this.saving || this.fetchModels.disabled) return
    this.hideKey()
    this.refresh()
    this.hideModels()
    const serial = this.serial
    this.fetchModels.disabled = true
    this.fetchModels.textContent = '获取中…'
    let result
    try {
      result = await window.desktop.fetchModels({
        baseUrl:this.apiBaseUrl.value,key:this.apiKey.value.trim()
      })
    } catch {}
    if (this.serial !== serial || !this.dialog.open) return
    this.fetchModels.disabled = false
    this.fetchModels.textContent = '获取模型'
    if (!result?.ok) return this.error(result?.error || '无法获取模型，请检查连接或手动填写。')
    this.models = result.models
    this.unknown = result.unknown
    this.modelPicker.hidden = false
    this.fetchModels.setAttribute('aria-expanded',true)
    this.filterModels()
    this.showField(this.apiFields ? this.modelPicker : this.modelSearch)
  }
  error(message) {
    this.apiError.textContent = message
    this.apiError.hidden = false
    if (this.apiFields) this.apiError.scrollIntoView({block:'nearest'})
  }
  async open(config) {
    if (this.dialog.open) return
    if (!config) {
      try { config = await window.desktop.readApi() }
      catch { config = {error:'读取配置失败，请重新打开设置。'} }
      if (document.querySelector('dialog[open]')) return
    }
    const saved = config.ok && config.hasKey
    this.previous = saved ? config : {hasKey:false,error:config.error}
    this.apiBaseUrl.value = saved ? config.baseUrl : ''
    this.apiModel.value = saved ? config.model : ''
    this.apiKey.value = ''
    this.refresh()
    this.dialog.showModal()
    if (this.apiFields) this.apiFields.scrollTop = 0
    else this.showField(saved ? this.apiKey : this.apiBaseUrl)
    if (!config.ok) this.error(config.error)
  }
  async save(clear) {
    if (this.saving || !this.dialog.open || clear !== this.saveApi.hidden) return
    this.hideKey()
    this.hideModels()
    this.saving = true
    const fields = this.dialog.querySelectorAll('button,input')
    fields.forEach(el => { el.disabled = true })
    try {
      const result = clear ? await window.desktop.clearApi() : await window.desktop.saveApi({
        baseUrl:this.apiBaseUrl.value, model:this.apiModel.value, key:this.apiKey.value.trim()
      })
      if (!result.ok) return this.error(result.error)
      this.apiKey.value = ''
      this.dialog.close()
      this.changed(result)
    } catch { this.error('未能更新 API 设置，请重试。') }
    finally {
      this.saving = false
      fields.forEach(el => { el.disabled = false })
      this.updateEye()
    }
  }
}
