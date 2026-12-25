const { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme, screen, Tray, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

// Lazy-load heavy modules so window opens immediately
let _engine = null;
let _archiveMod = null;
let _ctxMod = null;
function getArchiveMod() {
  if (!_archiveMod) _archiveMod = require('./src/archiveEngine');
  return _archiveMod;
}
function getEngine() {
  if (!_engine) _engine = new (getArchiveMod().ArchiveEngine)();
  return _engine;
}
function getCtxMod() {
  if (!_ctxMod) _ctxMod = require('./src/contextMenu');
  return _ctxMod;
}

let mainWindow = null;
let hudWindow = null;
let tray = null;
let isQuitting = false;
let hudPasswordResolver = null;
let pendingCliCommand = null;

const HUD_ACTIONS = new Set(['smart-extract', 'extract-here', 'quick-zip']);

function getAppRoot() {
  return __dirname;
}

function getLaunchBinaryInfo() {
  if (app.isPackaged) {
    return {
      isPackaged: true,
      exePath: process.execPath,
      iconPath: process.execPath
    };
  }
  return {
    isPackaged: false,
    appRoot: __dirname,
    iconPath: path.join(__dirname, 'assets', 'icon.ico')
  };
}

function parseCliArgs(argv) {
  const args = argv.slice(app.isPackaged ? 1 : 2);
  let action = null;
  const targets = [];

  for (const arg of args) {
    if (!arg || arg.startsWith('--inspect') || arg.startsWith('--remote-debugging')) continue;
    if (arg.startsWith('--action=')) {
      action = arg.slice('--action='.length).trim();
    } else if (!arg.startsWith('-')) {
      const resolved = path.resolve(arg);
      if (fs.existsSync(resolved)) {
        targets.push(resolved);
      }
    }
  }

  if (targets.length === 0) return null;
  if (!action) {
    action = getArchiveMod().isArchiveFile(targets[0]) ? 'open' : 'compress';
  }
  return { action, targets };
}

function dispatchCli(cli) {
  if (!cli) return;
  if (HUD_ACTIONS.has(cli.action)) {
    runHudAction(cli);
    return;
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    pendingCliCommand = cli;
    createWindow();
  } else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    mainWindow.webContents.send('cli:command', cli);
  }
}

// Single instance lock
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    const cli = parseCliArgs(commandLine);
    if (cli) {
      dispatchCli(cli);
    } else if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    } else {
      createWindow();
    }
  });
}

/* ==========================================================================
   Mini Floating Apple Liquid Glass HUD (for right-click Quick Actions)
   ========================================================================== */

function sendHud(data) {
  if (hudWindow && !hudWindow.isDestroyed()) {
    hudWindow.webContents.send('hud:update', data);
  }
}

function waitForHudPassword(message) {
  return new Promise((resolve) => {
    hudPasswordResolver = resolve;
    if (hudWindow && !hudWindow.isDestroyed()) {
      hudWindow.setSize(400, 198, true);
    }
    sendHud({ state: 'password', message });
  });
}

async function runHudAction({ action, targets }) {
  const first = targets[0];
  const baseName = path.basename(first);
  const titleMap = {
    'smart-extract': '알아서 푸는 중...',
    'extract-here': '여기에 푸는 중...',
    'quick-zip': '빠른 ZIP 압축 중...'
  };

  if (hudWindow && !hudWindow.isDestroyed()) {
    try { hudWindow.close(); } catch (_) {}
  }

  const display = screen.getPrimaryDisplay();
  const { width: sw, height: sh } = display.workAreaSize;
  const winW = 400;
  const winH = 144;

  hudWindow = new BrowserWindow({
    width: winW,
    height: winH,
    x: sw - winW - 24,
    y: sh - winH - 24,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  hudWindow.loadFile(path.join(__dirname, 'src', 'renderer', 'hud.html'));

  hudWindow.once('ready-to-show', async () => {
    if (!hudWindow || hudWindow.isDestroyed()) return;
    hudWindow.show();
    sendHud({ title: titleMap[action] || '작업 중...', target: baseName, percent: 0 });

    const onProgress = (p) => {
      sendHud({ percent: p.percent >= 0 ? p.percent : 50, currentFile: p.currentFile });
    };

    try {
      if (action === 'quick-zip') {
        const parent = path.dirname(first);
        const outBase = targets.length === 1
          ? (fs.statSync(first).isDirectory() ? path.basename(first) : getArchiveMod().getArchiveBaseName(first))
          : path.basename(parent) || 'Archive';
        let outPath = path.join(parent, `${outBase}.zip`);
        let n = 1;
        while (fs.existsSync(outPath)) {
          outPath = path.join(parent, `${outBase} (${n++}).zip`);
        }
        await getEngine().compress({
          sources: targets,
          outputPath: outPath,
          format: 'zip',
          level: 5,
          onProgress
        });
        sendHud({ state: 'done', title: '압축 완료', message: path.basename(outPath), percent: 100 });
        setTimeout(() => {
          if (hudWindow && !hudWindow.isDestroyed()) hudWindow.close();
        }, 1200);
      } else {
        const mode = action === 'extract-here' ? 'here' : 'smart';
        let password = '';
        let res;
        while (true) {
          res = await getEngine().extract({
            archivePath: first,
            mode,
            overwrite: 'overwrite',
            password,
            onProgress
          });
          if (res.needsPassword) {
            const pw = await waitForHudPassword(password ? '암호가 틀렸습니다. 다시 입력하세요.' : '암호로 보호된 파일입니다.');
            if (pw === null) {
              if (hudWindow && !hudWindow.isDestroyed()) hudWindow.close();
              return;
            }
            password = pw;
            if (hudWindow && !hudWindow.isDestroyed()) hudWindow.setSize(winW, winH, true);
          } else {
            break;
          }
        }
        if (res.success) {
          sendHud({ state: 'done', title: '압축 해제 완료', message: res.outputFolder || res.destination, percent: 100 });
          if (res.outputFolder) {
            shell.openPath(res.outputFolder);
          }
          setTimeout(() => {
            if (hudWindow && !hudWindow.isDestroyed()) hudWindow.close();
          }, 1100);
        }
      }
    } catch (err) {
      sendHud({ state: 'error', title: '작업 실패', message: err.message || '오류가 발생했습니다.' });
    }
  });

  hudWindow.on('closed', () => {
    hudWindow = null;
    if (hudPasswordResolver) {
      const r = hudPasswordResolver;
      hudPasswordResolver = null;
      r(null);
    }
  });
}

ipcMain.on('hud:password', (_e, pw) => {
  if (hudPasswordResolver) {
    const r = hudPasswordResolver;
    hudPasswordResolver = null;
    r(pw);
  }
});

ipcMain.on('hud:close', () => {
  if (hudWindow && !hudWindow.isDestroyed()) hudWindow.close();
});

/* ==========================================================================
   Main Explorer Window
   ========================================================================== */

function getIconPath() {
  const unpacked = path.join(__dirname.replace('app.asar', 'app.asar.unpacked'), 'assets', 'icon.ico');
  if (fs.existsSync(unpacked)) return unpacked;
  return path.join(__dirname, 'assets', 'icon.ico');
}

function ensureTray() {
  if (tray) return;
  const iconPath = getIconPath();
  if (!fs.existsSync(iconPath)) return;
  tray = new Tray(iconPath);
  tray.setToolTip('AirZip (빠른 실행 대기 중)');
  const menu = Menu.buildFromTemplate([
    {
      label: 'AirZip 열기',
      click: () => {
        if (!mainWindow || mainWindow.isDestroyed()) createWindow();
        else {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
      }
    },
    { type: 'separator' },
    {
      label: '완전 종료',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) createWindow();
    else {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function createWindow() {
  const iconPath = path.join(__dirname, 'assets', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 740,
    minWidth: 820,
    minHeight: 540,
    frame: false,
    transparent: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1C1C1E' : '#F5F5F7',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    show: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));

  mainWindow.webContents.once('did-finish-load', () => {
    if (pendingCliCommand) {
      const cmd = pendingCliCommand;
      pendingCliCommand = null;
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('cli:command', cmd);
      }
    }
  });

  // Keep warm in tray on close so next open is instant (~50ms)
  mainWindow.on('close', (e) => {
    if (!isQuitting && tray) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:maximized', true);
    }
  });
  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:maximized', false);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  ensureTray();
  // On first launch of packaged installer on a new PC, auto-register right-click context menu
  if (app.isPackaged) {
    const marker = path.join(app.getPath('userData'), '.ctx-initialized');
    if (!fs.existsSync(marker)) {
      getCtxMod().registerContextMenu(getLaunchBinaryInfo())
        .then(() => {
          try { fs.writeFileSync(marker, '1'); } catch (_) {}
        })
        .catch(() => {});
    }
  }

  const initialCli = parseCliArgs(process.argv);
  if (initialCli && HUD_ACTIONS.has(initialCli.action)) {
    runHudAction(initialCli);
  } else {
    pendingCliCommand = initialCli;
    createWindow();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  if (_engine) _engine.cancelCurrent();
});

app.on('window-all-closed', () => {
  if (_engine) _engine.cancelCurrent();
  if (!tray && process.platform !== 'darwin') app.quit();
});

// Window Controls
ipcMain.handle('window:minimize', () => mainWindow && mainWindow.minimize());
ipcMain.handle('window:maximize', () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
    return false;
  } else {
    mainWindow.maximize();
    return true;
  }
});
ipcMain.handle('window:close', () => mainWindow && mainWindow.close());
ipcMain.handle('theme:getSystem', () => (nativeTheme.shouldUseDarkColors ? 'dark' : 'light'));

nativeTheme.on('updated', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('theme:systemChanged', nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
  }
});

// File Dialogs
ipcMain.handle('dialog:openArchive', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '압축 파일 열기',
    properties: ['openFile'],
    filters: [
      {
        name: '모든 압축 파일',
        extensions: ['zip', '7z', 'rar', 'egg', 'alz', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'iso', 'cab', 'jar', 'apk', 'wim', 'arj', 'lzh']
      },
      { name: '모든 파일', extensions: ['*'] }
    ]
  });
  return res.canceled ? null : res.filePaths[0];
});

ipcMain.handle('dialog:selectFolder', async (_e, defaultPath) => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '폴더 선택',
    defaultPath: defaultPath || undefined,
    properties: ['openDirectory', 'createDirectory']
  });
  return res.canceled ? null : res.filePaths[0];
});

ipcMain.handle('dialog:selectFilesToCompress', async (_e, type = 'files') => {
  const props = type === 'folder' ? ['openDirectory', 'multiSelections'] : ['openFile', 'multiSelections'];
  const res = await dialog.showOpenDialog(mainWindow, {
    title: type === 'folder' ? '압축할 폴더 선택' : '압축할 파일 선택',
    properties: props
  });
  return res.canceled ? [] : res.filePaths;
});

ipcMain.handle('dialog:saveArchive', async (_e, defaultPath, format = 'zip') => {
  const filterMap = {
    zip: { name: 'ZIP 압축 파일 (*.zip)', extensions: ['zip'] },
    '7z': { name: '7-Zip 압축 파일 (*.7z)', extensions: ['7z'] },
    tar: { name: 'TAR 아카이브 (*.tar)', extensions: ['tar'] },
    'tar.gz': { name: 'TAR.GZ 압축 파일 (*.tar.gz)', extensions: ['tar.gz', 'tgz'] }
  };
  const res = await dialog.showSaveDialog(mainWindow, {
    title: '압축 파일 저장 위치',
    defaultPath: defaultPath || undefined,
    filters: [filterMap[format] || filterMap.zip]
  });
  return res.canceled ? null : res.filePath;
});

// Archive Operations
ipcMain.handle('archive:list', async (_e, { archivePath, password }) => {
  return await getEngine().listArchive(archivePath, password || '');
});

ipcMain.handle('archive:extract', async (_e, opts) => {
  const sendProgress = (p) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('archive:progress', { type: 'extract', ...p });
    }
  };
  const result = await getEngine().extract({ ...opts, onProgress: sendProgress });
  if (result.success && opts.openAfter && result.outputFolder) {
    shell.openPath(result.outputFolder);
  }
  return result;
});

ipcMain.handle('archive:compress', async (_e, opts) => {
  const sendProgress = (p) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('archive:progress', { type: 'compress', ...p });
    }
  };
  const result = await getEngine().compress({ ...opts, onProgress: sendProgress });
  if (result.success && opts.openAfter && result.outputPath) {
    shell.showItemInFolder(result.outputPath);
  }
  return result;
});

ipcMain.handle('archive:quickZip', async (_e, { targets }) => {
  if (!targets || targets.length === 0) throw new Error('대상 파일이 없습니다.');
  const first = targets[0];
  const parent = path.dirname(first);
  const baseName = targets.length === 1
    ? (fs.statSync(first).isDirectory() ? path.basename(first) : getArchiveMod().getArchiveBaseName(first))
    : path.basename(parent) || 'Archive';
  let outPath = path.join(parent, `${baseName}.zip`);
  let counter = 1;
  while (fs.existsSync(outPath)) {
    outPath = path.join(parent, `${baseName} (${counter++}).zip`);
  }
  const sendProgress = (p) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('archive:progress', { type: 'compress', ...p });
    }
  };
  return await getEngine().compress({
    sources: targets,
    outputPath: outPath,
    format: 'zip',
    level: 5,
    onProgress: sendProgress
  });
});

ipcMain.handle('archive:addFiles', async (_e, { archivePath, filePaths, password }) => {
  const sendProgress = (p) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('archive:progress', { type: 'add', ...p });
    }
  };
  return await getEngine().addFiles(archivePath, filePaths, password || '', sendProgress);
});

ipcMain.handle('archive:deleteEntries', async (_e, { archivePath, entryPaths, password }) => {
  return await getEngine().deleteEntries(archivePath, entryPaths, password || '');
});

ipcMain.handle('archive:test', async (_e, { archivePath, password }) => {
  const sendProgress = (p) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('archive:progress', { type: 'test', ...p });
    }
  };
  return await getEngine().testArchive(archivePath, password || '', sendProgress);
});

ipcMain.handle('archive:previewEntry', async (_e, { archivePath, entryPath, password }) => {
  const extracted = await getEngine().extractEntryToTemp(archivePath, entryPath, password || '');
  if (extracted.needsPassword) return { needsPassword: true };

  const ext = path.extname(extracted.filePath).toLowerCase();
  const stat = fs.statSync(extracted.filePath);
  const imageExts = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico']);
  const textExts = new Set([
    '.txt', '.md', '.json', '.js', '.ts', '.jsx', '.tsx', '.html', '.css', '.scss',
    '.py', '.java', '.c', '.cpp', '.h', '.cs', '.go', '.rs', '.rb', '.php', '.sh',
    '.ps1', '.bat', '.cmd', '.xml', '.yml', '.yaml', '.toml', '.ini', '.env', '.log',
    '.csv', '.sql', '.gitignore', '.dockerfile'
  ]);

  if (imageExts.has(ext)) {
    const data = fs.readFileSync(extracted.filePath);
    const mime = ext === '.svg' ? 'image/svg+xml' : ext === '.jpg' ? 'image/jpeg' : `image/${ext.slice(1)}`;
    return {
      needsPassword: false,
      kind: 'image',
      filePath: extracted.filePath,
      size: stat.size,
      dataUrl: `data:${mime};base64,${data.toString('base64')}`
    };
  }

  if (textExts.has(ext) || stat.size < 256 * 1024) {
    const maxBytes = 256 * 1024;
    const fd = fs.openSync(extracted.filePath, 'r');
    const buf = Buffer.alloc(Math.min(stat.size, maxBytes));
    fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    let isBinary = false;
    for (let i = 0; i < Math.min(buf.length, 1024); i++) {
      if (buf[i] === 0) { isBinary = true; break; }
    }
    if (!isBinary) {
      return {
        needsPassword: false,
        kind: 'text',
        filePath: extracted.filePath,
        size: stat.size,
        truncated: stat.size > maxBytes,
        content: buf.toString('utf8')
      };
    }
  }

  return {
    needsPassword: false,
    kind: 'binary',
    filePath: extracted.filePath,
    size: stat.size
  };
});

ipcMain.handle('archive:openEntryExternal', async (_e, { archivePath, entryPath, password }) => {
  const extracted = await getEngine().extractEntryToTemp(archivePath, entryPath, password || '');
  if (extracted.needsPassword) return { needsPassword: true };
  await shell.openPath(extracted.filePath);
  return { needsPassword: false, opened: true };
});

ipcMain.handle('archive:cancel', () => (_engine ? _engine.cancelCurrent() : false));

// Shell helpers
ipcMain.handle('shell:openPath', (_e, p) => shell.openPath(p));
ipcMain.handle('shell:showInFolder', (_e, p) => shell.showItemInFolder(p));
ipcMain.handle('fs:pathInfo', (_e, paths) => {
  const { isArchiveFile } = getArchiveMod();
  return (paths || []).filter((p) => fs.existsSync(p)).map((p) => {
    const stat = fs.statSync(p);
    return {
      path: p,
      name: path.basename(p),
      dir: path.dirname(p),
      isDir: stat.isDirectory(),
      size: stat.isDirectory() ? 0 : stat.size,
      isArchive: !stat.isDirectory() && isArchiveFile(p)
    };
  });
});

// Windows Explorer Right-Click Context Menu & Double-Click File Association
ipcMain.handle('contextMenu:status', () => getCtxMod().isContextMenuRegistered());
ipcMain.handle('contextMenu:register', () => getCtxMod().registerContextMenu(getLaunchBinaryInfo()));
ipcMain.handle('contextMenu:unregister', () => getCtxMod().unregisterContextMenu());
ipcMain.handle('fileAssoc:status', () => getCtxMod().isFileAssocRegistered());
ipcMain.handle('fileAssoc:register', () => getCtxMod().registerFileAssoc(getLaunchBinaryInfo()));
ipcMain.handle('fileAssoc:unregister', () => getCtxMod().unregisterFileAssoc());
