const fs = require('fs');
const path = require('path');

let unrarModule = null;
function getUnrar() {
  if (!unrarModule) {
    unrarModule = require('node-unrar-js');
  }
  return unrarModule;
}

function isRarPasswordError(err) {
  const msg = String(err && (err.message || err.reason || err) || '').toLowerCase();
  return (
    msg.includes('password') ||
    msg.includes('missing password') ||
    msg.includes('er_missing_password') ||
    msg.includes('er_bad_pwd') ||
    msg.includes('encrypted')
  );
}

async function listRar(archivePath, password = '') {
  const { createExtractorFromFile } = getUnrar();
  try {
    const extractor = await createExtractorFromFile({
      filepath: archivePath,
      password: password || undefined
    });
    const list = extractor.getFileList();
    const fileHeaders = Array.from(list.fileHeaders || []);

    const entries = fileHeaders.map((h) => {
      const normalizedPath = String(h.name || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
      const isDir = !!(h.flags && h.flags.directory);
      const encrypted = !!(h.flags && h.flags.encrypted);
      const mod = h.time ? String(h.time).replace('T', ' ').slice(0, 16) : '';
      return {
        path: normalizedPath,
        name: path.posix.basename(normalizedPath),
        size: h.unpSize || 0,
        packedSize: isDir ? 0 : (h.packSize || 0),
        modified: mod,
        isDir,
        encrypted,
        method: `RAR${h.unpVer >= 50 ? '5' : ''}`,
        crc: h.crc ? h.crc.toString(16).toUpperCase().padStart(8, '0') : ''
      };
    }).filter((e) => e.path);

    const stat = fs.statSync(archivePath);
    const totalSize = entries.reduce((s, e) => s + (e.isDir ? 0 : e.size), 0);
    const totalPacked = entries.reduce((s, e) => s + (e.isDir ? 0 : e.packedSize), 0) || stat.size;

    return {
      needsPassword: false,
      engine: 'unrar',
      entries,
      meta: {
        path: archivePath,
        name: path.basename(archivePath),
        type: 'RAR',
        physicalSize: stat.size,
        totalSize,
        totalPacked,
        fileCount: entries.filter((e) => !e.isDir).length,
        folderCount: entries.filter((e) => e.isDir).length,
        encrypted: entries.some((e) => e.encrypted)
      }
    };
  } catch (err) {
    if (isRarPasswordError(err)) {
      return { needsPassword: true, entries: [], meta: {} };
    }
    throw new Error(err.message || 'RAR 압축 파일을 열 수 없습니다.');
  }
}

async function extractRar({ archivePath, destination, password = '', files = [], onProgress }) {
  const { createExtractorFromFile } = getUnrar();
  fs.mkdirSync(destination, { recursive: true });

  try {
    const extractor = await createExtractorFromFile({
      filepath: archivePath,
      targetPath: destination,
      password: password || undefined
    });

    const filterList = files && files.length > 0 ? files : undefined;
    const extracted = extractor.extract({ files: filterList });
    const extractedFiles = Array.from(extracted.files || []);

    extractedFiles.forEach((f, idx) => {
      const pct = Math.round(((idx + 1) / Math.max(1, extractedFiles.length)) * 100);
      if (onProgress) {
        onProgress({ percent: pct, currentFile: f.fileHeader ? f.fileHeader.name : '' });
      }
    });

    if (onProgress) onProgress({ percent: 100, currentFile: '완료' });
    return { success: true, destination, outputFolder: destination };
  } catch (err) {
    if (isRarPasswordError(err)) {
      return { success: false, needsPassword: true };
    }
    throw new Error(err.message || 'RAR 압축 해제 중 오류가 발생했습니다.');
  }
}

async function testRar(archivePath, password = '', onProgress) {
  const { createExtractorFromFile } = getUnrar();
  try {
    const extractor = await createExtractorFromFile({
      filepath: archivePath,
      password: password || undefined
    });
    const res = extractor.test();
    const files = Array.from(res.files || []);
    if (onProgress) onProgress({ percent: 100, currentFile: `${files.length}개 검사 완료` });
    return {
      ok: true,
      needsPassword: false,
      message: `RAR 압축 파일 정상 (${files.length}개 항목 검증 완료)`
    };
  } catch (err) {
    if (isRarPasswordError(err)) {
      return { ok: false, needsPassword: true, message: '암호가 필요한 RAR 파일입니다.' };
    }
    return {
      ok: false,
      needsPassword: false,
      message: err.message || 'RAR 압축 파일이 손상되었습니다.'
    };
  }
}

module.exports = {
  listRar,
  extractRar,
  testRar
};
