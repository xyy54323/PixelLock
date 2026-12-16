'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const Shortcuts = require('../js/shortcuts.js')

function storage() {
  const values = new Map()
  return {
    getItem: name => values.get(name) ?? null,
    setItem: (name, value) => values.set(name, String(value)),
    removeItem: name => values.delete(name)
  }
}

function key(key, options = {}) {
  const code = /^[A-Za-z]$/.test(key) ? 'Key' + key.toUpperCase() : key
  return {key, code, ...options}
}

test('normalizes modifier chords and ignores lone modifiers and IME input', () => {
  assert.equal(Shortcuts.chord(key('r')), 'R')
  assert.equal(Shortcuts.chord(key('K', {ctrlKey:true, shiftKey:true})), 'Ctrl+Shift+K')
  assert.equal(Shortcuts.chord(key('Control', {code:'ControlLeft', ctrlKey:true})), '')
  assert.equal(Shortcuts.chord(key('Shift', {code:'ShiftRight', shiftKey:true})), '')
  assert.equal(Shortcuts.chord(key('r', {isComposing:true})), '')
  assert.equal(Shortcuts.chord(key('r', {keyCode:229})), '')
})

test('upgrading keeps an older custom W binding and leaves smart selection assignable', () => {
  const profile = storage()
  profile.setItem(Shortcuts.storageKey, JSON.stringify({edit:'W', protect:'A'}))
  const shortcuts = new Shortcuts(profile)
  assert.equal(shortcuts.action(key('w')), 'edit')
  assert.equal(shortcuts.action(key('a')), 'protect')
  assert.equal(shortcuts.get('smart'), '')
  assert.equal(shortcuts.bind('smart', 'Shift+W').ok, true)
  assert.equal(new Shortcuts(profile).action(key('w', {shiftKey:true})), 'smart')
  assert.equal(new Shortcuts(storage()).action(key('w')), 'smart')
})

test('adding layer tools preserves earlier assignments for layer and move keys', () => {
  const profile = storage()
  profile.setItem(Shortcuts.storageKey,JSON.stringify({edit:'T',rect:'L',open:'Ctrl+Shift+N'}))
  const sc = new Shortcuts(profile)
  assert.equal(sc.action(key('t')),'edit')
  assert.equal(sc.action(key('l')),'rect')
  assert.equal(sc.get('move'),'')
  assert.equal(sc.get('layersToggle'),'')
  assert.equal(sc.get('newLayer'),'')
  assert.equal(sc.get('open'),'Ctrl+Shift+N')
})

test('custom bindings, unbinding and reset survive reloading the same profile', () => {
  const profile = storage()
  const first = new Shortcuts(profile)
  assert.equal(first.get('rect'), 'R')
  assert.equal(first.bind('rect', 'Ctrl+Shift+K').ok, true)
  assert.equal(first.bind('protect', '').ok, true)
  const custom = key('K', {ctrlKey:true, shiftKey:true})
  for (const shortcuts of [first, new Shortcuts(profile)]) {
    assert.equal(shortcuts.get('rect'), 'Ctrl+Shift+K')
    assert.equal(shortcuts.action(custom), 'rect')
    assert.equal(shortcuts.action(key('r')), undefined)
    assert.equal(shortcuts.get('protect'), '')
    assert.equal(shortcuts.action(key('p')), undefined)
  }
  assert.equal(first.reset().ok, true)
  for (const shortcuts of [first, new Shortcuts(profile)]) {
    assert.equal(shortcuts.action(key('r')), 'rect')
    assert.equal(shortcuts.action(key('p')), 'protect')
    assert.equal(shortcuts.action(custom), undefined)
  }
})

test('a conflict never steals a key or replaces a saved binding', () => {
  const profile = storage()
  const bindings = new Shortcuts(profile)
  assert.equal(bindings.bind('rect','V').ok, true)
  const conflict = bindings.bind('rect','P')
  assert.equal(conflict.ok, false)
  assert.ok(conflict.error)
  for (const shortcuts of [bindings, new Shortcuts(profile)]) {
    assert.equal(shortcuts.action(key('v')), 'rect')
    assert.equal(shortcuts.action(key('p')), 'protect')
  }
  // A released default key can be reassigned, including after a restart.
  assert.equal(bindings.bind('protect','R').ok, true)
  assert.equal(new Shortcuts(profile).action(key('r')), 'protect')
})

test('shifted punctuation and alternate redo and zoom shortcuts preserve existing controls', () => {
  const sc = new Shortcuts(storage())
  assert.equal(sc.action({key:'?'}), 'help')
  assert.equal(sc.action({key:'+', ctrlKey:true}), 'plus')
  assert.equal(sc.action(key('?', {code:'Slash', shiftKey:true})), 'help')
  assert.equal(sc.action(key('/', {code:'Slash', shiftKey:true})), 'help')
  assert.equal(sc.action(key('y', {ctrlKey:true})), 'redo')
  assert.equal(sc.action(key('Z', {ctrlKey:true, shiftKey:true})), 'redo')
  assert.equal(sc.action(key('+', {code:'Equal', ctrlKey:true, shiftKey:true})), 'plus')
  assert.equal(sc.action(key('=', {code:'Equal', ctrlKey:true})), 'plus')
  assert.equal(sc.bind('rect','Ctrl+Y').ok, false)
  assert.equal(sc.bind('redo', 'Ctrl+K').ok, true)
  assert.equal(sc.bind('plus', '').ok, true)
  assert.equal(sc.action(key('y', {ctrlKey:true})), undefined)
  assert.equal(sc.action({key:'+', ctrlKey:true}), undefined)
  assert.equal(sc.action(key('k', {ctrlKey:true})), 'redo')
  assert.equal(sc.bind('rect','Ctrl+Y').ok, true)
  assert.equal(sc.action(key('y', {ctrlKey:true})), 'rect')
})

test('unreadable or malformed stored data falls back to working defaults', () => {
  for (const raw of ['{','null','[]','42','{"rect":false}','{"rect":"V","protect":"Ctrl+W"}','{"rect":"P"}']) {
    const sc = new Shortcuts({...storage(), getItem:() => raw})
    assert.equal(sc.action(key('r')), 'rect')
    assert.equal(sc.action(key('p')), 'protect')
  }
  const sc = new Shortcuts({...storage(), getItem() { throw new Error('storage unavailable') }})
  assert.equal(sc.action(key('r')), 'rect')
})

test('unknown commands and reserved shortcuts cannot replace an existing binding', () => {
  const sc = new Shortcuts(storage())
  assert.equal(sc.bind('unknown', 'V').ok, false)
  for (const chord of ['Ctrl+W', 'Alt+F4', 'Ctrl+', 'Ctrl+Ctrl+K']) {
    assert.equal(sc.bind('rect', chord).ok, false)
  }
  assert.equal(sc.action(key('r')), 'rect')
})

test('failed writes and resets leave active and stored keys consistent', () => {
  const profile = storage()
  const sc = new Shortcuts(profile)
  assert.equal(sc.bind('rect', 'V').ok, true)
  profile.setItem = profile.removeItem = () => { throw new Error('storage unavailable') }
  assert.equal(sc.bind('rect','K').ok, false)
  assert.equal(sc.reset().ok, false)
  assert.equal(sc.get('rect'), 'V')
  assert.equal(new Shortcuts(profile).get('rect'), 'V')
})
