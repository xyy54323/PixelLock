'use strict'

// Build-time fetch only. Installed copies of PixelLock never download code or weights.
const {mkdirSync,renameSync,existsSync,rmSync} = require('node:fs')
const {execFileSync} = require('node:child_process')
const {dirname} = require('node:path')
const {models,verified} = require('../smart/models.cjs')
for (const model of models) {
  if (!existsSync(model.file)) {
    mkdirSync(dirname(model.file),{recursive:true})
    const tmp = model.file + '.' + process.pid + '.part'
    try {
      execFileSync(process.platform === 'win32' ? 'curl.exe' : 'curl',
        ['--fail','--location','--proto','=https','--retry','2','--max-time','300',
          '--output',tmp,model.url],{stdio:'inherit',windowsHide:true})
      verified(model,tmp)
      renameSync(tmp,model.file)
    } finally { rmSync(tmp,{force:true}) }
  }
  verified(model)
  console.log('SHA-256 OK',model.name)
}
