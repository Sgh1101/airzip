const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { listRar, extractRar, testRar } = require('./rarEngine');
const { listKoreanArchive, extractKoreanArchive } = require('./koreanArchive');

let path7za = null;
function get7zaPath() {
  if (!path7za) {
    const sevenBin = require('7zip-bin');
    path7za = sevenBin.path7za.replace('app.asar', 'app.asar.unpacked');
  }
  return path7za;
}

const SUPPORTED_ARCHIVE_EXTS = new Set([
  '.zip', '.7z', '.tar', '.gz', '.tgz', '.bz2', '.tbz2', '.xz', '.txz',
  '.rar', '.cab', '.iso', '.jar', '.apk', '.wim', '.arj', '.lzh', '.lzma',
  '.z', '.cpio', '.rpm', '.deb', '.dmg', '.vhd', '.xar', '.egg', '.alz'
]);

function isArchiveFile(filePath) {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tar.bz2') || lower.endsWith('.tar.xz')) {
    return true;
  }
  return SUPPORTED_ARCHIVE_EXTS.has(path.extname(lower));
}

function getArchiveBaseName(filePath) {
  const base = path.basename(filePath);
  const lower = base.toLowerCase();
  for (const doubleExt of ['.tar.gz', '.tar.bz2', '.tar.xz']) {
    if (lower.endsWith(doubleExt)) {
      return base.slice(0, -doubleExt.length);
    }
  }
  const ext = path.extname(base);
  return ext ? base.slice(0, -ext.length) : base;
}

class ArchiveEngine {
  constructor() {
    this.activeChild = null;
  }

  cancelCurrent() {
    if (this.activeChild) {
      try {
        this.activeChild.kill();
      } catch (_) {}
      this.activeChild = null;
      return true;
    }
    return false;
  }

  _run7z(args, onProgress) {
    return new Promise((resolve, reject) => {
      const bin = get7zaPath();
      const child = spawn(bin, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      this.activeChild = child;

      let stdout = '';
      let stderr = '';
      let lastPercent = -1;

      child.stdout.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        stdout += text;
        if (onProgress) {
          const lines = text.split(/[\r\n]+/);
          for (const line of lines) {
            const m = line.match(/(\d{1,3})%(?:\s+\d+)?(?:\s+[-+U]\s+(.+))?/);
            if (m) {
              const percent = Math.min(100, parseInt(m[1], 10));
              const currentFile = m[2] ? m[2].trim() : '';
              if (percent !== lastPercent || currentFile) {
                lastPercent = percent;
                onProgress({ percent, currentFile });
              }
            }
          }
        }
      });

      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        if (this.activeChild === child) this.activeChild = null;
        reject(err);
      });

      child.on('close', (code) => {
        if (this.activeChild === child) this.activeChild = null;
        resolve({ code, stdout, stderr });
      });
    });
  }

  _runTar(args, onProgress) {
    return new Promise((resolve, reject) => {
      const child = spawn('tar.exe', args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      this.activeChild = child;

      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        stderr += text;
        if (onProgress) {
          const lines = text.split(/[\r\n]+/).filter(Boolean);
          const last = lines[lines.length - 1];
          if (last) {
            const clean = last.replace(/^x\s+/, '').trim();
            onProgress({ percent: -1, currentFile: clean });
          }
        }
      });
      child.on('error', (err) => {
        if (this.activeChild === child) this.activeChild = null;
        reject(err);
      });
      child.on('close', (code) => {
        if (this.activeChild === child) this.activeChild = null;
        resolve({ code, stdout, stderr });
      });
    });
  }

  _isPasswordError(text) {
    const lower = (text || '').toLowerCase();
    return (
      lower.includes('wrong password') ||
      lower.includes('cannot open encrypted archive') ||
      lower.includes('enter password') ||
      lower.includes('data error in encrypted file')
    );
  }

  _isUnsupportedError(text) {
    const lower = (text || '').toLowerCase();
    return (
      lower.includes('cannot open the file as archive') ||
      lower.includes('is not supported archive') ||
      lower.includes('unsupported method')
    );
  }

  async listArchive(archivePath, password = '') {
    if (!fs.existsSync(archivePath)) {
      throw new Error('파일을 찾을 수 없습니다.');
    }

    const ext = path.extname(archivePath).toLowerCase();
    if (ext === '.rar') {
      return await listRar(archivePath, password);
    }
    if (ext === '.alz' || ext === '.egg') {
      return listKoreanArchive(archivePath);
    }

    const args = ['l', '-slt', '-sccUTF-8', '-y'];
    if (password) {
      args.push(`-p${password}`);
    } else {
      args.push('-p');
    }
    args.push(archivePath);

    const res = await this._run7z(args);
    const combined = `${res.stdout}\n${res.stderr}`;

    if (res.code !== 0) {
      if (this._isPasswordError(combined)) {
        return { needsPassword: true, entries: [], meta: {} };
      }
      // Fallback to Windows bsdtar (supports RAR4/RAR5 and other libarchive formats)
      if (this._isUnsupportedError(combined) || path.extname(archivePath).toLowerCase() === '.rar') {
        const tarResult = await this._listWithTar(archivePath);
        if (tarResult) return tarResult;
      }
      throw new Error(res.stderr.trim() || '압축 파일을 열 수 없습니다.');
    }

    const parsed = this._parseSltOutput(res.stdout, archivePath);
    return {
      needsPassword: false,
      engine: '7za',
      ...parsed
    };
  }

  async _listWithTar(archivePath) {
    try {
      const res = await this._runTar(['-tvf', archivePath]);
      if (res.code !== 0) return null;

      const entries = [];
      const lines = res.stdout.split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        // bsdtar -tvf format: drwxr-xr-x  0 user group     0 Dec 22 10:00 path/to/file
        const m = line.match(/^([d\-lcbps][rwxstST\-]{9})\s+\S+\s+\S+\s+\S+\s+(\d+)\s+(\w+\s+\d+\s+[\d:]+)\s+(.+)$/);
        if (m) {
          const perms = m[1];
          const size = parseInt(m[2], 10) || 0;
          const modified = m[3];
          const rawPath = m[4].replace(/\\/g, '/').replace(/\/+$/, '');
          const isDir = perms.startsWith('d') || m[4].endsWith('/');
          entries.push({
            path: rawPath,
            name: path.posix.basename(rawPath),
            size,
            packedSize: size,
            modified,
            isDir,
            encrypted: false,
            method: 'libarchive',
            crc: ''
          });
        }
      }
      const stat = fs.statSync(archivePath);
      const totalSize = entries.reduce((sum, e) => sum + (e.isDir ? 0 : e.size), 0);
      return {
        needsPassword: false,
        engine: 'tar',
        entries,
        meta: {
          path: archivePath,
          name: path.basename(archivePath),
          type: path.extname(archivePath).replace('.', '').toUpperCase() || 'ARCHIVE',
          physicalSize: stat.size,
          totalSize,
          totalPacked: stat.size,
          fileCount: entries.filter((e) => !e.isDir).length,
          folderCount: entries.filter((e) => e.isDir).length,
          encrypted: false
        }
      };
    } catch (_) {
      return null;
    }
  }

  _parseSltOutput(stdout, archivePath) {
    const blocks = stdout.split(/\r?\n\r?\n/);
    const entries = [];
    let archiveType = path.extname(archivePath).replace('.', '').toUpperCase();
    let physicalSize = 0;
    try {
      physicalSize = fs.statSync(archivePath).size;
    } catch (_) {}

    let inEntries = false;
    for (const block of blocks) {
      const lines = block.split(/\r?\n/);
      const map = {};
      for (const line of lines) {
        if (line.trim() === '----------') {
          inEntries = true;
          continue;
        }
        const idx = line.indexOf(' = ');
        if (idx > 0) {
          const key = line.slice(0, idx).trim();
          const val = line.slice(idx + 3).trim();
          map[key] = val;
        }
      }

      if (!inEntries) {
        if (map['Type']) archiveType = map['Type'].toUpperCase();
        if (map['Physical Size']) physicalSize = parseInt(map['Physical Size'], 10) || physicalSize;
        // Sometimes the first entry is in the same block right after '----------'
        if (block.includes('----------') && map['Path']) {
          inEntries = true;
        } else {
          continue;
        }
      }

      if (!map['Path']) continue;
      // Skip archive-level header block
      if (map['Path'] === archivePath && map['Type']) continue;

      const normalizedPath = map['Path'].replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
      if (!normalizedPath) continue;

      const isDir = map['Folder'] === '+' || (map['Attributes'] || '').startsWith('D');
      const size = parseInt(map['Size'], 10) || 0;
      const packedSize = parseInt(map['Packed Size'], 10) || 0;
      const encrypted = map['Encrypted'] === '+';

      entries.push({
        path: normalizedPath,
        name: path.posix.basename(normalizedPath),
        size,
        packedSize: isDir ? 0 : (packedSize || size),
        modified: map['Modified'] ? map['Modified'].slice(0, 16) : '',
        isDir,
        encrypted,
        method: map['Method'] || '',
        crc: map['CRC'] || ''
      });
    }

    const totalSize = entries.reduce((sum, e) => sum + (e.isDir ? 0 : e.size), 0);
    const totalPacked = entries.reduce((sum, e) => sum + (e.isDir ? 0 : e.packedSize), 0) || physicalSize;
    const fileCount = entries.filter((e) => !e.isDir).length;
    const folderCount = entries.filter((e) => e.isDir).length;
    const encrypted = entries.some((e) => e.encrypted);

    return {
      entries,
      meta: {
        path: archivePath,
        name: path.basename(archivePath),
        type: archiveType,
        physicalSize,
        totalSize,
        totalPacked,
        fileCount,
        folderCount,
        encrypted
      }
    };
  }

  async resolveSmartDestination(archivePath, password = '') {
    const parentDir = path.dirname(archivePath);
    const baseName = getArchiveBaseName(archivePath);
    const listed = await this.listArchive(archivePath, password);
    if (listed.needsPassword) {
      return { needsPassword: true, destination: path.join(parentDir, baseName), createsSubfolder: true };
    }

    const topLevelMap = new Map();
    for (const entry of listed.entries) {
      const parts = entry.path.split('/').filter(Boolean);
      if (parts.length === 0) continue;
      const root = parts[0];
      const isFolder = parts.length > 1 || entry.isDir;
      if (!topLevelMap.has(root)) {
        topLevelMap.set(root, isFolder);
      } else if (isFolder) {
        topLevelMap.set(root, true);
      }
    }

    // ALZip "알아서 풀기" rule:
    // If there is exactly 1 root item and it is a folder, extract directly to parentDir.
    // Otherwise, create a subfolder named after the archive so files don't scatter.
    if (topLevelMap.size === 1) {
      const [[singleRoot, isFolder]] = Array.from(topLevelMap.entries());
      if (isFolder) {
        return {
          needsPassword: false,
          destination: parentDir,
          outputFolder: path.join(parentDir, singleRoot),
          createsSubfolder: false,
          engine: listed.engine
        };
      }
    }

    const dest = path.join(parentDir, baseName);
    return {
      needsPassword: false,
      destination: dest,
      outputFolder: dest,
      createsSubfolder: true,
      engine: listed.engine
    };
  }

  async extract({
    archivePath,
    destination,
    mode = 'folder', // 'smart' | 'here' | 'folder' | 'selected'
    overwrite = 'overwrite', // 'overwrite' | 'skip' | 'rename'
    password = '',
    files = [],
    onProgress
  }) {
    let targetDir = destination;
    let outputFolder = destination;
    let engine = '7za';

    if (mode === 'here') {
      targetDir = path.dirname(archivePath);
      outputFolder = targetDir;
    } else if (mode === 'smart') {
      const smart = await this.resolveSmartDestination(archivePath, password);
      if (smart.needsPassword) {
        return { success: false, needsPassword: true };
      }
      targetDir = smart.destination;
      outputFolder = smart.outputFolder;
      engine = smart.engine || '7za';
    }

    if (!targetDir) {
      throw new Error('압축을 풀 대상 폴더가 지정되지 않았습니다.');
    }

    fs.mkdirSync(targetDir, { recursive: true });

    const ext = path.extname(archivePath).toLowerCase();

    // Native UnRAR WASM engine (supports RAR4, RAR5, and encrypted RAR!)
    if (ext === '.rar') {
      const rarRes = await extractRar({
        archivePath,
        destination: targetDir,
        password,
        files,
        onProgress
      });
      if (rarRes.needsPassword) return rarRes;
      return { success: true, destination: targetDir, outputFolder };
    }

    // Native Korean ALZ / EGG engine
    if (ext === '.alz' || ext === '.egg') {
      const krRes = extractKoreanArchive({
        archivePath,
        destination: targetDir,
        overwrite,
        password,
        files,
        onProgress
      });
      if (krRes.needsPassword) return krRes;
      return { success: true, destination: targetDir, outputFolder };
    }

    // If tar engine fallback
    if (engine === 'tar') {
      const tarArgs = ['-xvf', archivePath, '-C', targetDir];
      if (files && files.length > 0) {
        tarArgs.push(...files);
      }
      const tarRes = await this._runTar(tarArgs, onProgress);
      if (tarRes.code === 0) {
        if (onProgress) onProgress({ percent: 100, currentFile: '완료' });
        return { success: true, destination: targetDir, outputFolder };
      }
    }

    const overwriteFlag = overwrite === 'skip' ? '-aos' : overwrite === 'rename' ? '-aou' : '-aoa';
    const args = ['x', archivePath, `-o${targetDir}`, overwriteFlag, '-bsp1', '-sccUTF-8', '-y'];
    if (password) {
      args.push(`-p${password}`);
    } else {
      args.push('-p');
    }
    if (files && files.length > 0) {
      args.push('--', ...files);
    }

    const res = await this._run7z(args, onProgress);
    const combined = `${res.stdout}\n${res.stderr}`;

    if (res.code !== 0) {
      if (this._isPasswordError(combined)) {
        return { success: false, needsPassword: true };
      }
      throw new Error(res.stderr.trim() || '압축 해제 중 오류가 발생했습니다.');
    }

    // Handle .tar.gz / .tgz / .tar.bz2 / .tar.xz two-step extraction cleanly
    const lower = archivePath.toLowerCase();
    if ((lower.endsWith('.tar.gz') || lower.endsWith('.tgz') || lower.endsWith('.tar.bz2') || lower.endsWith('.tar.xz')) && (!files || files.length === 0)) {
      let innerTarPath = path.join(targetDir, getArchiveBaseName(archivePath) + '.tar');
      if (!fs.existsSync(innerTarPath)) {
        const tarCandidate = fs.readdirSync(targetDir).find((f) => f.toLowerCase().endsWith('.tar'));
        if (tarCandidate) innerTarPath = path.join(targetDir, tarCandidate);
      }
      if (fs.existsSync(innerTarPath)) {
        const res2 = await this._run7z(['x', innerTarPath, `-o${targetDir}`, overwriteFlag, '-bsp1', '-sccUTF-8', '-y'], onProgress);
        try { fs.unlinkSync(innerTarPath); } catch (_) {}
        if (res2.code !== 0) {
          throw new Error(res2.stderr.trim() || '내부 TAR 해제 중 오류가 발생했습니다.');
        }
      }
    }

    if (onProgress) onProgress({ percent: 100, currentFile: '완료' });
    return { success: true, destination: targetDir, outputFolder };
  }

  async compress({
    sources,
    outputPath,
    format = 'zip', // 'zip' | '7z' | 'tar' | 'tar.gz'
    level = 5, // 0, 1, 3, 5, 7, 9
    password = '',
    encryptHeaders = false,
    splitVolume = '', // e.g., '10m', '100m', '700m', ''
    onProgress
  }) {
    if (!sources || sources.length === 0) {
      throw new Error('압축할 파일이나 폴더를 선택해주세요.');
    }

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });

    // Remove existing target if not splitting so 7za creates a fresh archive
    if (!splitVolume && fs.existsSync(outputPath)) {
      try { fs.unlinkSync(outputPath); } catch (_) {}
    }

    if (format === 'tar.gz') {
      const tempSubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'airzip-targz-'));
      const tempTar = path.join(tempSubDir, `${getArchiveBaseName(outputPath)}.tar`);
      const tarRes = await this._run7z(['a', '-ttar', '-bsp1', '-sccUTF-8', '-y', tempTar, ...sources], (p) => {
        if (onProgress) onProgress({ percent: Math.round(p.percent * 0.5), currentFile: p.currentFile });
      });
      if (tarRes.code !== 0) {
        try { fs.rmSync(tempSubDir, { recursive: true, force: true }); } catch (_) {}
        throw new Error(tarRes.stderr.trim() || 'TAR 패키징 중 오류가 발생했습니다.');
      }
      const gzArgs = ['a', '-tgzip', `-mx=${level}`, '-bsp1', '-sccUTF-8', '-y'];
      if (splitVolume) gzArgs.push(`-v${splitVolume}`);
      gzArgs.push(outputPath, tempTar);
      const gzRes = await this._run7z(gzArgs, (p) => {
        if (onProgress) onProgress({ percent: 50 + Math.round(p.percent * 0.5), currentFile: p.currentFile });
      });
      try { fs.rmSync(tempSubDir, { recursive: true, force: true }); } catch (_) {}
      if (gzRes.code !== 0) {
        throw new Error(gzRes.stderr.trim() || 'GZIP 압축 중 오류가 발생했습니다.');
      }
      if (onProgress) onProgress({ percent: 100, currentFile: '완료' });
      return { success: true, outputPath };
    }

    const typeFlag = format === '7z' ? '-t7z' : format === 'tar' ? '-ttar' : '-tzip';
    const args = ['a', typeFlag, `-mx=${level}`, '-bsp1', '-sccUTF-8', '-y'];

    if (password && (format === 'zip' || format === '7z')) {
      args.push(`-p${password}`);
      if (format === 'zip') {
        args.push('-mem=AES256');
      } else if (format === '7z' && encryptHeaders) {
        args.push('-mhe=on');
      }
    }

    if (splitVolume) {
      args.push(`-v${splitVolume}`);
    }

    args.push(outputPath, ...sources);

    const res = await this._run7z(args, onProgress);
    if (res.code !== 0) {
      throw new Error(res.stderr.trim() || '압축 중 오류가 발생했습니다.');
    }

    if (onProgress) onProgress({ percent: 100, currentFile: '완료' });
    return { success: true, outputPath };
  }

  async addFiles(archivePath, filePaths, password = '', onProgress) {
    const args = ['a', '-bsp1', '-sccUTF-8', '-y'];
    if (password) args.push(`-p${password}`);
    args.push(archivePath, ...filePaths);
    const res = await this._run7z(args, onProgress);
    if (res.code !== 0) {
      if (this._isPasswordError(`${res.stdout}\n${res.stderr}`)) {
        return { success: false, needsPassword: true };
      }
      throw new Error(res.stderr.trim() || '파일 추가 중 오류가 발생했습니다.');
    }
    return { success: true };
  }

  async deleteEntries(archivePath, entryPaths, password = '', onProgress) {
    const args = ['d', '-bsp1', '-sccUTF-8', '-y'];
    if (password) args.push(`-p${password}`);
    args.push(archivePath, '--', ...entryPaths);
    const res = await this._run7z(args, onProgress);
    if (res.code !== 0) {
      if (this._isPasswordError(`${res.stdout}\n${res.stderr}`)) {
        return { success: false, needsPassword: true };
      }
      throw new Error(res.stderr.trim() || '파일 삭제 중 오류가 발생했습니다.');
    }
    return { success: true };
  }

  async testArchive(archivePath, password = '', onProgress) {
    const ext = path.extname(archivePath).toLowerCase();
    if (ext === '.rar') {
      return await testRar(archivePath, password, onProgress);
    }
    if (ext === '.alz' || ext === '.egg') {
      const listed = listKoreanArchive(archivePath);
      if (onProgress) onProgress({ percent: 100, currentFile: '완료' });
      return {
        ok: true,
        needsPassword: false,
        message: `${listed.meta.type} 구조 정상 (${listed.meta.fileCount}개 파일 확인)`
      };
    }

    const args = ['t', '-bsp1', '-sccUTF-8', '-y'];
    if (password) {
      args.push(`-p${password}`);
    } else {
      args.push('-p');
    }
    args.push(archivePath);

    const res = await this._run7z(args, onProgress);
    const combined = `${res.stdout}\n${res.stderr}`;

    if (res.code !== 0) {
      if (this._isPasswordError(combined)) {
        return { ok: false, needsPassword: true, message: '암호가 필요한 압축 파일입니다.' };
      }
      return {
        ok: false,
        needsPassword: false,
        message: res.stderr.trim() || '압축 파일이 손상되었거나 오류가 발견되었습니다.',
        details: combined.slice(-1500)
      };
    }

    return {
      ok: true,
      needsPassword: false,
      message: '모든 파일이 정상입니다. 손상된 항목이 없습니다.',
      details: res.stdout.slice(-1500)
    };
  }

  async extractEntryToTemp(archivePath, entryPath, password = '') {
    const hash = crypto.createHash('md5').update(`${archivePath}::${entryPath}`).digest('hex').slice(0, 12);
    const tempDir = path.join(os.tmpdir(), 'airzip-preview', hash);
    fs.mkdirSync(tempDir, { recursive: true });

    const ext = path.extname(archivePath).toLowerCase();
    if (ext === '.rar') {
      const rarRes = await extractRar({
        archivePath,
        destination: tempDir,
        password,
        files: [entryPath]
      });
      if (rarRes.needsPassword) return { needsPassword: true };
    } else if (ext === '.alz' || ext === '.egg') {
      const krRes = extractKoreanArchive({
        archivePath,
        destination: tempDir,
        password,
        files: [entryPath]
      });
      if (krRes.needsPassword) return { needsPassword: true };
    } else {
      const args = ['x', archivePath, `-o${tempDir}`, '-aoa', '-sccUTF-8', '-y'];
      if (password) args.push(`-p${password}`);
      else args.push('-p');
      args.push('--', entryPath);
      const res = await this._run7z(args);
      if (res.code !== 0) {
        if (this._isPasswordError(`${res.stdout}\n${res.stderr}`)) {
          return { needsPassword: true };
        }
        throw new Error(res.stderr.trim() || '파일 추출에 실패했습니다.');
      }
    }

    const extractedPath = path.join(tempDir, entryPath.replace(/\//g, path.sep));
    if (!fs.existsSync(extractedPath)) {
      throw new Error('추출된 파일을 찾을 수 없습니다.');
    }
    return { needsPassword: false, filePath: extractedPath };
  }
}

module.exports = {
  ArchiveEngine,
  isArchiveFile,
  getArchiveBaseName,
  SUPPORTED_ARCHIVE_EXTS
};
