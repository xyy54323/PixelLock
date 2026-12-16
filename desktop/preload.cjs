'use strict'
const { contextBridge, ipcRenderer } = require('electron')
let revealClick
window.addEventListener('click', event => {
  if (event.isTrusted && event.target.closest?.('#apiDialog[open] #toggleApiKey')) revealClick = event
},true)
contextBridge.exposeInMainWorld('desktop', {
  modified: value => ipcRenderer.send('editor:modified', value === true),
  segment: ({rgba,width,height,points,box}) => ipcRenderer.invoke('smart:segment',{rgba,width,height,points,box}),
  codexStatus: () => ipcRenderer.invoke('codex:status'),
  readApi: () => ipcRenderer.invoke('api:read'),
  revealApiKey: ({baseUrl,model}) => {
    // Only allow one read during dispatch of the actual eye button click.
    if (!revealClick?.eventPhase) return null
    revealClick = null
    return ipcRenderer.invoke('api:reveal',{baseUrl,model})
  },
  saveApi: ({baseUrl,model,key}) => ipcRenderer.invoke('api:save',{baseUrl,model,key}),
  clearApi: () => ipcRenderer.invoke('api:clear'),
  fetchModels: ({baseUrl,key}) => ipcRenderer.invoke('api:models',{baseUrl,key}),
  generate: ({prompt,image,mask,reference,sketch,move,config,selection}) => config
    ? ipcRenderer.invoke('api:generate',{prompt,image,mask,reference,sketch,move,selection,config:{baseUrl:config.baseUrl,model:config.model}})
    : ipcRenderer.invoke('codex:generate',{prompt,image,mask,reference,sketch,move}),
  cancelGeneration: () => ipcRenderer.invoke('generation:cancel'),
  onGenerationProgress: fn => { ipcRenderer.on('generation:progress', (_event,step) => fn(step)) },
  save: (name, png) => ipcRenderer.invoke('editor:save', name, png)
})
