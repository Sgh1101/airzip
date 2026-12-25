const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');

const ARCHIVE_EXTENSIONS = [
  '.zip', '.7z', '.rar', '.egg', '.alz', '.tar', '.gz', '.tgz', '.bz2', '.xz',
  '.cab', '.iso', '.jar', '.apk', '.wim', '.arj', '.lzh'
];

// Extensions safe to associate for double-click open (excluding .iso/.jar/.apk which users may want for other apps)
const DOUBLE_CLICK_EXTENSIONS = [
  '.zip', '.7z', '.rar', '.egg', '.alz', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.cab', '.arj', '.lzh'
];

function runReg(args) {
  return new Promise((resolve, reject) => {
    execFile('reg.exe', args, { windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error(stderr || err.message));
      else resolve(stdout);
    });
  });
}

function notifyShellAssocChanged() {
  return new Promise((resolve) => {
    const ps = 'Add-Type -TypeDefinition "using System; using System.Runtime.InteropServices; public class Sh { [DllImport(\\"shell32.dll\\")] public static extern void SHChangeNotify(int id, uint flags, IntPtr i1, IntPtr i2); }"; [Sh]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)';
    execFile('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: true }, () => resolve());
  });
}

function resolveLaunchConfig(launchInfo) {
  // Accept either a string (appRoot) or { isPackaged, exePath, appRoot, iconPath }
  if (typeof launchInfo === 'string') {
    const distExe = path.join(launchInfo, 'dist', 'AirZip-win32-x64', 'AirZip.exe');
    if (fs.existsSync(distExe)) {
      return {
        isPackaged: true,
        exePath: distExe,
        iconPath: distExe
      };
    }
    return {
      isPackaged: false,
      vbsPath: path.join(launchInfo, 'scripts', 'launch.vbs'),
      iconPath: path.join(launchInfo, 'assets', 'icon.ico')
    };
  }
  if (launchInfo && launchInfo.isPackaged && launchInfo.exePath) {
    return {
      isPackaged: true,
      exePath: launchInfo.exePath,
      iconPath: launchInfo.iconPath || launchInfo.exePath
    };
  }
  const root = (launchInfo && launchInfo.appRoot) || path.join(__dirname, '..');
  const distExe = path.join(root, 'dist', 'AirZip-win32-x64', 'AirZip.exe');
  if (fs.existsSync(distExe)) {
    return { isPackaged: true, exePath: distExe, iconPath: distExe };
  }
  return {
    isPackaged: false,
    vbsPath: path.join(root, 'scripts', 'launch.vbs'),
    iconPath: (launchInfo && launchInfo.iconPath) || path.join(root, 'assets', 'icon.ico')
  };
}

function buildCommand(cfg, action, targetPlaceholder = '%1') {
  if (cfg.isPackaged) {
    return `"${cfg.exePath}" --action=${action} "${targetPlaceholder}"`;
  }
  return `wscript.exe "${cfg.vbsPath}" --action=${action} "${targetPlaceholder}"`;
}

async function isContextMenuRegistered() {
  try {
    await runReg(['query', 'HKCU\\Software\\Classes\\*\\shell\\AirZipCompress']);
    return true;
  } catch (_) {
    return false;
  }
}

async function registerContextMenu(launchInfo) {
  const cfg = resolveLaunchConfig(launchInfo);
  if (!cfg.isPackaged && !fs.existsSync(cfg.vbsPath)) {
    throw new Error(`런처 스크립트를 찾을 수 없습니다: ${cfg.vbsPath}`);
  }
  const hasIcon = cfg.iconPath && fs.existsSync(cfg.iconPath);
  const iconVal = cfg.isPackaged ? `"${cfg.iconPath}",0` : cfg.iconPath;

  const addShellEntry = async (baseKey, label, command) => {
    await runReg(['add', baseKey, '/ve', '/d', label, '/f']);
    if (hasIcon) {
      await runReg(['add', baseKey, '/v', 'Icon', '/d', iconVal, '/f']);
    }
    await runReg(['add', `${baseKey}\\command`, '/ve', '/d', command, '/f']);
  };

  // 1. General files (*) -> Compress options
  await addShellEntry(
    'HKCU\\Software\\Classes\\*\\shell\\AirZipCompress',
    'AirZip으로 압축하기...',
    buildCommand(cfg, 'compress')
  );
  await addShellEntry(
    'HKCU\\Software\\Classes\\*\\shell\\AirZipQuickZip',
    'AirZip으로 빠른 ZIP 압축',
    buildCommand(cfg, 'quick-zip')
  );

  // 2. Directories -> Compress options
  await addShellEntry(
    'HKCU\\Software\\Classes\\Directory\\shell\\AirZipCompress',
    'AirZip으로 압축하기...',
    buildCommand(cfg, 'compress')
  );
  await addShellEntry(
    'HKCU\\Software\\Classes\\Directory\\shell\\AirZipQuickZip',
    'AirZip으로 빠른 ZIP 압축',
    buildCommand(cfg, 'quick-zip')
  );

  // 3. Archive extensions -> Open, Smart Extract, Extract Here, Extract To Folder
  for (const ext of ARCHIVE_EXTENSIONS) {
    const extRoot = `HKCU\\Software\\Classes\\SystemFileAssociations\\${ext}\\shell`;
    await addShellEntry(`${extRoot}\\AirZip01Open`, 'AirZip으로 열기', buildCommand(cfg, 'open'));
    await addShellEntry(`${extRoot}\\AirZip02SmartExtract`, 'AirZip으로 알아서 풀기', buildCommand(cfg, 'smart-extract'));
    await addShellEntry(`${extRoot}\\AirZip03ExtractHere`, 'AirZip으로 여기에 풀기', buildCommand(cfg, 'extract-here'));
    await addShellEntry(`${extRoot}\\AirZip04ExtractTo`, 'AirZip으로 지정 폴더에 풀기...', buildCommand(cfg, 'extract-to'));
  }

  return { registered: true, extensionsCount: ARCHIVE_EXTENSIONS.length, mode: cfg.isPackaged ? 'exe' : 'vbs' };
}

async function unregisterContextMenu() {
  const safeDelete = async (key) => {
    try { await runReg(['delete', key, '/f']); } catch (_) {}
  };

  await safeDelete('HKCU\\Software\\Classes\\*\\shell\\AirZipCompress');
  await safeDelete('HKCU\\Software\\Classes\\*\\shell\\AirZipQuickZip');
  await safeDelete('HKCU\\Software\\Classes\\Directory\\shell\\AirZipCompress');
  await safeDelete('HKCU\\Software\\Classes\\Directory\\shell\\AirZipQuickZip');

  for (const ext of ARCHIVE_EXTENSIONS) {
    const extRoot = `HKCU\\Software\\Classes\\SystemFileAssociations\\${ext}\\shell`;
    await safeDelete(`${extRoot}\\AirZip01Open`);
    await safeDelete(`${extRoot}\\AirZip02SmartExtract`);
    await safeDelete(`${extRoot}\\AirZip03ExtractHere`);
    await safeDelete(`${extRoot}\\AirZip04ExtractTo`);
  }

  return { registered: false };
}

/* ==========================================================================
   Double-Click Default File Association (HKCU\Software\Classes\AirZip.Archive)
   ========================================================================== */

async function isFileAssocRegistered() {
  try {
    await runReg(['query', 'HKCU\\Software\\Classes\\AirZip.Archive\\shell\\open\\command']);
    return true;
  } catch (_) {
    return false;
  }
}

async function registerFileAssoc(launchInfo) {
  const cfg = resolveLaunchConfig(launchInfo);
  const openCmd = buildCommand(cfg, 'open');
  const iconVal = cfg.isPackaged ? `"${cfg.iconPath}",0` : cfg.iconPath;

  // Register ProgID AirZip.Archive
  await runReg(['add', 'HKCU\\Software\\Classes\\AirZip.Archive', '/ve', '/d', 'AirZip 압축 파일', '/f']);
  if (cfg.iconPath && fs.existsSync(cfg.iconPath)) {
    await runReg(['add', 'HKCU\\Software\\Classes\\AirZip.Archive\\DefaultIcon', '/ve', '/d', iconVal, '/f']);
  }
  await runReg(['add', 'HKCU\\Software\\Classes\\AirZip.Archive\\shell\\open\\command', '/ve', '/d', openCmd, '/f']);

  // Register Applications\AirZip.exe for Windows "Open With" menu
  if (cfg.isPackaged) {
    await runReg(['add', 'HKCU\\Software\\Classes\\Applications\\AirZip.exe', '/v', 'FriendlyAppName', '/d', 'AirZip', '/f']);
    await runReg(['add', 'HKCU\\Software\\Classes\\Applications\\AirZip.exe\\shell\\open\\command', '/ve', '/d', openCmd, '/f']);
  }

  for (const ext of DOUBLE_CLICK_EXTENSIONS) {
    await runReg(['add', `HKCU\\Software\\Classes\\${ext}`, '/ve', '/d', 'AirZip.Archive', '/f']);
    await runReg(['add', `HKCU\\Software\\Classes\\${ext}\\OpenWithProgids`, '/v', 'AirZip.Archive', '/t', 'REG_NONE', '/f']);
  }

  await notifyShellAssocChanged();
  return { registered: true, extensionsCount: DOUBLE_CLICK_EXTENSIONS.length };
}

async function unregisterFileAssoc() {
  const safeDelete = async (key) => {
    try { await runReg(['delete', key, '/f']); } catch (_) {}
  };
  await safeDelete('HKCU\\Software\\Classes\\AirZip.Archive');
  await safeDelete('HKCU\\Software\\Classes\\Applications\\AirZip.exe');
  for (const ext of DOUBLE_CLICK_EXTENSIONS) {
    try {
      const out = await runReg(['query', `HKCU\\Software\\Classes\\${ext}`, '/ve']);
      if (out.includes('AirZip.Archive')) {
        await runReg(['delete', `HKCU\\Software\\Classes\\${ext}`, '/ve', '/f']);
      }
    } catch (_) {}
    try {
      await runReg(['delete', `HKCU\\Software\\Classes\\${ext}\\OpenWithProgids`, '/v', 'AirZip.Archive', '/f']);
    } catch (_) {}
  }
  await notifyShellAssocChanged();
  return { registered: false };
}

module.exports = {
  ARCHIVE_EXTENSIONS,
  DOUBLE_CLICK_EXTENSIONS,
  isContextMenuRegistered,
  registerContextMenu,
  unregisterContextMenu,
  isFileAssocRegistered,
  registerFileAssoc,
  unregisterFileAssoc
};
