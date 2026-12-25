$ErrorActionPreference = 'Stop'
$appRoot = Split-Path -Parent $PSScriptRoot
Set-Location $appRoot
node -e "const cm = require('./src/contextMenu'); cm.registerContextMenu(process.cwd()).then(r => console.log('Registered:', JSON.stringify(r))).catch(e => { console.error(e); process.exit(1); });"
