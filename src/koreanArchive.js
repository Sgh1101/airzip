const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const eucKrDecoder = new TextDecoder('euc-kr');
const utf8Decoder = new TextDecoder('utf-8');

function decodeKoreanName(buf, preferUtf8 = false) {
  if (preferUtf8) {
    try {
      const s = utf8Decoder.decode(buf);
      if (!s.includes('\uFFFD')) return s;
    } catch (_) {}
  }
  try {
    return eucKrDecoder.decode(buf);
  } catch (_) {
    return buf.toString('utf8');
  }
}

function dosTimeToStr(dosTimeDate) {
  const sec = (dosTimeDate & 0x1f) * 2;
  const min = (dosTimeDate >> 5) & 0x3f;
  const hour = (dosTimeDate >> 11) & 0x1f;
  const day = (dosTimeDate >> 16) & 0x1f;
  const month = (dosTimeDate >> 21) & 0x0f;
  const year = ((dosTimeDate >> 25) & 0x7f) + 1980;
  const pad = (n) => String(n).padStart(2, '0');
  if (!month || !day) return '';
  return `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(min)}`;
}

function winFileTimeToStr(lo, hi) {
  try {
    const filetime = (BigInt(hi) << 32n) | BigInt(lo);
    const ms = Number((filetime - 116444736000000000n) / 10000n);
    const d = new Date(ms);
    if (isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch (_) {
    return '';
  }
}

// Standard ZipCrypto (used by encrypted ALZ)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32Byte(crc, b) {
  return (CRC_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8)) >>> 0;
}

function decryptZipCrypto(buf, password, checkByte) {
  let k0 = 0x12345678 >>> 0;
  let k1 = 0x23456789 >>> 0;
  let k2 = 0x34567890 >>> 0;

  const updateKeys = (c) => {
    k0 = crc32Byte(k0, c);
    k1 = (Math.imul((k1 + (k0 & 0xff)) >>> 0, 134775813) + 1) >>> 0;
    k2 = crc32Byte(k2, (k1 >>> 24) & 0xff);
  };

  const pwBuf = Buffer.from(password, 'utf8');
  for (let i = 0; i < pwBuf.length; i++) updateKeys(pwBuf[i]);

  const decryptByte = () => {
    const t = (k2 | 2) >>> 0;
    return (Math.imul(t, t ^ 1) >>> 8) & 0xff;
  };

  if (buf.length < 12) return null;
  let lastHdr = 0;
  for (let i = 0; i < 12; i++) {
    const c = buf[i] ^ decryptByte();
    updateKeys(c);
    lastHdr = c;
  }
  if (checkByte !== null && checkByte !== undefined && lastHdr !== checkByte) {
    return null;
  }

  const out = Buffer.alloc(buf.length - 12);
  for (let i = 12; i < buf.length; i++) {
    const c = buf[i] ^ decryptByte();
    updateKeys(c);
    out[i - 12] = c;
  }
  return out;
}

function readUIntLE(buf, offset, byteLen) {
  if (byteLen === 1) return buf.readUInt8(offset);
  if (byteLen === 2) return buf.readUInt16LE(offset);
  if (byteLen === 4) return buf.readUInt32LE(offset);
  if (byteLen === 8) return Number(buf.readBigUInt64LE(offset));
  return 0;
}

/* ==========================================================================
   ALZ Format Parser & Extractor
   ========================================================================== */

function parseAlzBuffer(buf, archivePath) {
  if (buf.length < 8 || buf.readUInt32LE(0) !== 0x015a4c41) {
    throw new Error('유효한 ALZ 압축 파일이 아닙니다.');
  }
  let pos = 8; // ALZ\x01 + version(2) + id(2)
  const entries = [];

  while (pos + 4 <= buf.length) {
    const sig = buf.readUInt32LE(pos);
    pos += 4;

    if (sig === 0x015a4c42) {
      // BLZ\x01 Local File Header
      if (pos + 9 > buf.length) break;
      const nameLen = buf.readUInt16LE(pos); pos += 2;
      const fileAttr = buf.readUInt8(pos); pos += 1;
      const dosTime = buf.readUInt32LE(pos); pos += 4;
      const desc = buf.readUInt8(pos); pos += 1;
      const unknown = buf.readUInt8(pos); pos += 1;

      const encrypted = (desc & 0x01) !== 0;
      const sizeBytes = (desc >> 4) & 0x0f; // 0, 1, 2, 4, 8

      let compMethod = 0;
      let crc = 0;
      let compSize = 0;
      let uncompSize = 0;

      if (sizeBytes > 0) {
        compMethod = buf.readUInt8(pos); pos += 1;
        pos += 1; // unknown
        crc = buf.readUInt32LE(pos); pos += 4;
        compSize = readUIntLE(buf, pos, sizeBytes); pos += sizeBytes;
        uncompSize = readUIntLE(buf, pos, sizeBytes); pos += sizeBytes;
      }

      const nameBuf = buf.subarray(pos, pos + nameLen);
      pos += nameLen;
      const rawName = decodeKoreanName(nameBuf, false).replace(/\\/g, '/').replace(/^\/+/, '');
      const isDir = (fileAttr & 0x10) !== 0 || rawName.endsWith('/');
      const cleanPath = rawName.replace(/\/+$/, '');

      const dataOffset = pos;
      pos += compSize;

      if (cleanPath) {
        entries.push({
          path: cleanPath,
          name: path.posix.basename(cleanPath),
          size: uncompSize,
          packedSize: compSize,
          modified: dosTimeToStr(dosTime),
          isDir,
          encrypted,
          method: compMethod === 2 ? 'ALZ Deflate' : compMethod === 0 ? 'ALZ Store' : `ALZ(${compMethod})`,
          crc: crc ? crc.toString(16).toUpperCase().padStart(8, '0') : '',
          _rawCrc: crc,
          _compMethod: compMethod,
          _dataOffset: dataOffset,
          _compSize: compSize
        });
      }
    } else if (sig === 0x015a4c43 || sig === 0x025a4c43) {
      // CLZ\x01 / CLZ\x02 Central / End
      break;
    } else {
      break;
    }
  }

  return buildMetaResult(archivePath, 'ALZ', buf.length, entries);
}

/* ==========================================================================
   EGG Format Parser & Extractor (Official ESTsoft EGG Spec)
   ========================================================================== */

function parseEggBuffer(buf, archivePath) {
  if (buf.length < 14 || buf.readUInt32LE(0) !== 0x41474745) {
    throw new Error('유효한 EGG 압축 파일이 아닙니다.');
  }

  let pos = 14; // EGGA(4) + version(2) + headerID(4) + reserved(4)
  const entries = [];
  let currentFile = null;

  const readExtraHeaders = () => {
    const info = { filename: '', isUtf8: true, modified: '', isDir: false, encrypted: false, encryptMethod: -1 };
    while (pos + 4 <= buf.length) {
      const sig = buf.readUInt32LE(pos);
      pos += 4;
      if (sig === 0x08e28222) {
        // End of header
        break;
      }
      if (pos + 3 > buf.length) break;
      const bitFlag = buf.readUInt8(pos); pos += 1;
      const size = (bitFlag & 0x01) ? buf.readUInt32LE(pos) : buf.readUInt16LE(pos);
      pos += (bitFlag & 0x01) ? 4 : 2;
      const fieldStart = pos;

      if (sig === 0x0a8591ac) {
        // Filename Header
        const isNotUtf8 = (bitFlag & 0x08) !== 0;
        let nameOff = fieldStart;
        let nameLen = size;
        if (isNotUtf8 && size >= 2) {
          // Locale (2 bytes) + optional parentPathId
          nameOff += 2;
          nameLen -= 2;
        }
        info.isUtf8 = !isNotUtf8;
        info.filename = decodeKoreanName(buf.subarray(nameOff, nameOff + nameLen), !isNotUtf8);
      } else if (sig === 0x2c86950b) {
        // Windows File Information
        if (size >= 9) {
          const lo = buf.readUInt32LE(fieldStart);
          const hi = buf.readUInt32LE(fieldStart + 4);
          const attr = buf.readUInt8(fieldStart + 8);
          info.modified = winFileTimeToStr(lo, hi);
          info.isDir = (attr & 0x10) !== 0;
        }
      } else if (sig === 0x08d1470f) {
        // Encrypt Header
        info.encrypted = true;
        if (size >= 1) info.encryptMethod = buf.readUInt8(fieldStart);
      }

      pos = fieldStart + size;
    }
    return info;
  };

  // Skip archive-level extra headers
  readExtraHeaders();

  while (pos + 4 <= buf.length) {
    const sig = buf.readUInt32LE(pos);
    pos += 4;

    if (sig === 0x0a8590e3) {
      // File Header
      if (pos + 12 > buf.length) break;
      const fileId = buf.readUInt32LE(pos); pos += 4;
      const fileLen = Number(buf.readBigUInt64LE(pos)); pos += 8;
      const extra = readExtraHeaders();
      const cleanPath = (extra.filename || `file_${fileId}`).replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
      currentFile = {
        path: cleanPath,
        name: path.posix.basename(cleanPath),
        size: fileLen,
        packedSize: 0,
        modified: extra.modified,
        isDir: extra.isDir || extra.filename.endsWith('/') || extra.filename.endsWith('\\'),
        encrypted: extra.encrypted,
        method: 'EGG',
        crc: '',
        _blocks: []
      };
      entries.push(currentFile);
    } else if (sig === 0x02b50c13) {
      // Block Header
      if (pos + 14 > buf.length) break;
      const compMethod = buf.readUInt8(pos); pos += 1;
      const compHint = buf.readUInt8(pos); pos += 1;
      const uncompSize = buf.readUInt32LE(pos); pos += 4;
      const compSize = buf.readUInt32LE(pos); pos += 4;
      const crc = buf.readUInt32LE(pos); pos += 4;
      // End of block header
      readExtraHeaders();
      const dataOffset = pos;
      pos += compSize;

      if (currentFile) {
        const methodNames = { 0: 'EGG Store', 1: 'EGG Deflate', 2: 'EGG BZip2', 3: 'EGG AZO', 4: 'EGG LZMA' };
        currentFile.method = methodNames[compMethod] || `EGG(${compMethod})`;
        currentFile.packedSize += compSize;
        currentFile.crc = crc.toString(16).toUpperCase().padStart(8, '0');
        currentFile._blocks.push({ compMethod, uncompSize, compSize, dataOffset, crc });
      }
    } else if (sig === 0x08e28222) {
      // End of archive / solid section
      break;
    } else {
      break;
    }
  }

  return buildMetaResult(archivePath, 'EGG', buf.length, entries);
}

function buildMetaResult(archivePath, type, physicalSize, entries) {
  const totalSize = entries.reduce((s, e) => s + (e.isDir ? 0 : e.size), 0);
  const totalPacked = entries.reduce((s, e) => s + (e.isDir ? 0 : e.packedSize), 0) || physicalSize;
  return {
    needsPassword: false,
    engine: type.toLowerCase(),
    entries,
    meta: {
      path: archivePath,
      name: path.basename(archivePath),
      type,
      physicalSize,
      totalSize,
      totalPacked,
      fileCount: entries.filter((e) => !e.isDir).length,
      folderCount: entries.filter((e) => e.isDir).length,
      encrypted: entries.some((e) => e.encrypted)
    }
  };
}

function sanitizeEntries(entries) {
  return entries.map(({ _rawCrc, _compMethod, _dataOffset, _compSize, _blocks, ...pub }) => pub);
}

function listKoreanArchive(archivePath) {
  const buf = fs.readFileSync(archivePath);
  const ext = path.extname(archivePath).toLowerCase();
  const parsed = ext === '.alz' ? parseAlzBuffer(buf, archivePath) : parseEggBuffer(buf, archivePath);
  return { ...parsed, entries: sanitizeEntries(parsed.entries) };
}

function writeFileWithPolicy(outPath, data, overwrite) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  if (fs.existsSync(outPath)) {
    if (overwrite === 'skip') return;
    if (overwrite === 'rename') {
      const ext = path.extname(outPath);
      const base = outPath.slice(0, outPath.length - ext.length);
      let n = 1;
      while (fs.existsSync(`${base} (${n})${ext}`)) n++;
      outPath = `${base} (${n})${ext}`;
    }
  }
  fs.writeFileSync(outPath, data);
}

function extractKoreanArchive({ archivePath, destination, overwrite = 'overwrite', password = '', files = [], onProgress }) {
  const buf = fs.readFileSync(archivePath);
  const ext = path.extname(archivePath).toLowerCase();
  const parsed = ext === '.alz' ? parseAlzBuffer(buf, archivePath) : parseEggBuffer(buf, archivePath);

  const filterSet = files && files.length > 0 ? new Set(files.map((f) => f.replace(/\\/g, '/'))) : null;
  const targets = parsed.entries.filter((e) => {
    if (!filterSet) return true;
    return filterSet.has(e.path) || Array.from(filterSet).some((f) => e.path.startsWith(`${f}/`));
  });

  if (targets.some((e) => e.encrypted) && !password) {
    return { success: false, needsPassword: true };
  }

  fs.mkdirSync(destination, { recursive: true });

  targets.forEach((entry, idx) => {
    const pct = Math.round(((idx + 1) / Math.max(1, targets.length)) * 100);
    if (onProgress) onProgress({ percent: pct, currentFile: entry.path });

    const outPath = path.join(destination, entry.path.replace(/\//g, path.sep));
    if (entry.isDir) {
      fs.mkdirSync(outPath, { recursive: true });
      return;
    }

    if (ext === '.alz') {
      let raw = buf.subarray(entry._dataOffset, entry._dataOffset + entry._compSize);
      if (entry.encrypted) {
        const dec = decryptZipCrypto(raw, password, null);
        if (!dec) throw new Error('ALZ 암호가 올바르지 않습니다.');
        raw = dec;
      }
      let outData;
      if (entry._compMethod === 0) {
        outData = raw;
      } else if (entry._compMethod === 2) {
        try {
          outData = zlib.inflateRawSync(raw);
        } catch (_) {
          if (entry.encrypted) throw new Error('ALZ 암호가 올바르지 않습니다.');
          throw new Error(`ALZ 압축 해제 실패: ${entry.name}`);
        }
      } else {
        throw new Error(`지원하지 않는 ALZ 압축 방식(${entry._compMethod})입니다.`);
      }
      writeFileWithPolicy(outPath, outData, overwrite);
    } else {
      // EGG
      if (entry.encrypted) {
        throw new Error('암호화된 EGG 파일은 ESTsoft 독자 암호화 규격으로 현재 해제할 수 없습니다.');
      }
      const chunks = [];
      for (const blk of entry._blocks || []) {
        const raw = buf.subarray(blk.dataOffset, blk.dataOffset + blk.compSize);
        if (blk.compMethod === 0) {
          chunks.push(raw);
        } else if (blk.compMethod === 1) {
          chunks.push(zlib.inflateRawSync(raw));
        } else {
          throw new Error(`이 EGG 파일은 독자 압축 코덱(${entry.method})을 사용하여 해제할 수 없습니다.`);
        }
      }
      writeFileWithPolicy(outPath, Buffer.concat(chunks), overwrite);
    }
  });

  if (onProgress) onProgress({ percent: 100, currentFile: '완료' });
  return { success: true, destination, outputFolder: destination };
}

module.exports = {
  listKoreanArchive,
  extractKoreanArchive
};
