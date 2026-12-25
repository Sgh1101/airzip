$ErrorActionPreference = 'Stop'
$appRoot = Split-Path -Parent $PSScriptRoot
Set-Location $appRoot
node -e "const cm = require('./src/contextMenu'); cm.unregisterContextMenu().then(r => console.log('Unregistered:', JSON.stringify(r))).catch(e => { console.error(e); process.exit(1); });"
