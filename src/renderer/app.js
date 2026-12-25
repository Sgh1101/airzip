/* ==========================================================================
   AirZip Renderer — Full ALZip Feature Parity + Apple HIG Interactions
   ========================================================================== */

const state = {
  archivePath: null,
  archiveMeta: null,
  archivePassword: '',
  entries: [],
  currentDir: '', // '' = root, 'a/b' = subfolder
  selectedPaths: new Set(),
  focusedPath: null,
  searchQuery: '',
  sortBy: 'name',
  sortDir: 'asc',
  inspectorVisible: true,
  recentArchives: JSON.parse(localStorage.getItem('airzip.recent') || '[]'),
  themePref: localStorage.getItem('airzip.theme') || 'system',
  openAfterDefault: localStorage.getItem('airzip.openAfter') !== 'false',
  // Compress sheet state
  compressSources: [],
  compressFormat: 'zip',
  compressLevel: 5,
  // Extract sheet state
  extractScope: 'all',
  extractOverwrite: 'overwrite',
  // Quick Look state
  qlEntryPath: null,
  // Password modal resolver
  passwordResolver: null
};

// DOM Shortcuts
const $ = (id) => document.getElementById(id);

const els = {
  // Sidebar
  sidebarTreeSection: $('sidebar-tree-section'),
  folderTree: $('folder-tree'),
  recentList: $('recent-list'),
  ctxDot: $('context-status-dot'),
  ctxText: $('context-status-text'),

  // Toolbar
  btnUp: $('btn-up'),
  breadcrumb: $('breadcrumb'),
  archiveActions: $('archive-actions'),
  archiveToolIcons: $('archive-tool-icons'),
  searchBox: $('search-box'),
  searchInput: $('search-input'),
  btnDeleteEntries: $('btn-delete-entries'),
  btnQuickLook: $('btn-quick-look'),
  btnToggleInspector: $('btn-toggle-inspector'),

  // Views
  welcomeView: $('welcome-view'),
  explorerView: $('explorer-view'),
  inspectorPanel: $('inspector-panel'),
  inspectorContent: $('inspector-content'),
  fileTbody: $('file-tbody'),
  checkAll: $('check-all'),
  emptyFolderMsg: $('empty-folder-msg'),
  statusLeft: $('status-left'),
  statusRight: $('status-right'),

  // Overlays & HUD
  dropOverlay: $('drop-overlay'),
  rowContextMenu: $('row-context-menu'),
  progressHud: $('progress-hud'),
  hudTitle: $('hud-title'),
  hudPercent: $('hud-percent'),
  hudBarFill: $('hud-bar-fill'),
  hudFile: $('hud-file'),
  toastContainer: $('toast-container')
};

/* ---------- Formatting & Helpers ---------- */

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, i);
  return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

function calcRatio(size, packed) {
  if (!size || size <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((1 - packed / size) * 100)));
}

function getFileKind(name, isDir) {
  if (isDir) return { label: '폴더', cat: 'folder' };
  const ext = (name.includes('.') ? name.split('.').pop() : '').toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'heic'].includes(ext)) return { label: `${ext.toUpperCase()} 이미지`, cat: 'image' };
  if (['js', 'ts', 'jsx', 'tsx', 'py', 'java', 'c', 'cpp', 'cs', 'go', 'rs', 'html', 'css', 'json', 'xml', 'yml', 'yaml', 'sh', 'ps1', 'sql'].includes(ext)) return { label: `${ext.toUpperCase()} 소스`, cat: 'code' };
  if (['zip', '7z', 'rar', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'iso', 'cab', 'jar', 'apk'].includes(ext)) return { label: `${ext.toUpperCase()} 압축`, cat: 'archive' };
  if (['pdf', 'doc', 'docx', 'hwp', 'hwpx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv'].includes(ext)) return { label: `${ext.toUpperCase()} 문서`, cat: 'doc' };
  return { label: ext ? `${ext.toUpperCase()} 파일` : '파일', cat: 'other' };
}

function getFileIconSvg(cat) {
  switch (cat) {
    case 'folder':
      return `<svg class="file-ico folder" viewBox="0 0 20 20" fill="currentColor"><path d="M2.5 5.5A2 2 0 0 1 4.5 3.5h3.1c.53 0 1.04.22 1.4.61l.92 1c.19.2.46.32.74.32h4.84a2 2 0 0 1 2 2v7.07a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2V5.5Z"/></svg>`;
    case 'image':
      return `<svg class="file-ico image" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="4" width="14" height="12" rx="2"/><circle cx="7.5" cy="8" r="1.2" fill="currentColor"/><path d="M3.5 14l3.5-3.5 2.5 2.5 3-3.5 4 4.5"/></svg>`;
    case 'code':
      return `<svg class="file-ico code" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M7 6.5L3.5 10 7 13.5M13 6.5L16.5 10 13 13.5M11 4.5l-2 11"/></svg>`;
    case 'archive':
      return `<svg class="file-ico archive" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3.5" y="3.5" width="13" height="13" rx="2.5"/><path d="M10 3.5v13M8.5 6.5h3M8.5 9.5h3M8.5 12.5h3"/></svg>`;
    default:
      return `<svg class="file-ico ${cat}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M5 3.5h6.5L15.5 7.5v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1Z"/><path d="M11.5 3.5V7.5h4"/></svg>`;
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getBaseName(p) {
  return p.split(/[\\/]/).filter(Boolean).pop() || p;
}

function getParentDir(p) {
  const normalized = p.replace(/[\\/]+$/, '');
  const idx = Math.max(normalized.lastIndexOf('\\'), normalized.lastIndexOf('/'));
  return idx > 0 ? normalized.slice(0, idx) : normalized;
}

function stripArchiveExt(name) {
  const lower = name.toLowerCase();
  for (const dbl of ['.tar.gz', '.tar.bz2', '.tar.xz']) {
    if (lower.endsWith(dbl)) return name.slice(0, -dbl.length);
  }
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/* ---------- Toast & Progress HUD ---------- */

function showToast(message, type = 'info', actionLabel = null, onAction = null) {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<span>${escapeHtml(message)}</span>`;
  if (actionLabel && onAction) {
    const btn = document.createElement('button');
    btn.className = 'apple-btn secondary sm';
    btn.textContent = actionLabel;
    btn.onclick = () => {
      onAction();
      el.remove();
    };
    el.appendChild(btn);
  }
  els.toastContainer.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, actionLabel ? 5500 : 3400);
}

function showHud(title) {
  els.hudTitle.textContent = title;
  els.hudPercent.textContent = '0%';
  els.hudBarFill.style.width = '0%';
  els.hudFile.textContent = '준비 중...';
  els.progressHud.classList.remove('hidden');
}

function updateHud(percent, file) {
  if (percent >= 0) {
    els.hudPercent.textContent = `${percent}%`;
    els.hudBarFill.style.width = `${percent}%`;
  } else {
    els.hudPercent.textContent = '진행 중';
    els.hudBarFill.style.width = '60%';
  }
  if (file) els.hudFile.textContent = file;
}

function hideHud() {
  els.progressHud.classList.add('hidden');
}

/* ---------- Theme Management ---------- */

async function applyTheme(pref) {
  state.themePref = pref;
  localStorage.setItem('airzip.theme', pref);
  let effective = pref;
  if (pref === 'system') {
    effective = await window.airzip.getSystemTheme();
  }
  document.body.setAttribute('data-theme', effective);
  document.querySelectorAll('#settings-theme-seg button').forEach((b) => {
    b.classList.toggle('active', b.dataset.val === pref);
  });
}

/* ---------- Recent Archives ---------- */

function addRecentArchive(archivePath) {
  const filtered = state.recentArchives.filter((p) => p !== archivePath);
  filtered.unshift(archivePath);
  state.recentArchives = filtered.slice(0, 8);
  localStorage.setItem('airzip.recent', JSON.stringify(state.recentArchives));
  renderRecentList();
}

function renderRecentList() {
  if (state.recentArchives.length === 0) {
    els.recentList.innerHTML = `<div class="sidebar-empty">최근 연 압축 파일이 없습니다</div>`;
    return;
  }
  els.recentList.innerHTML = '';
  for (const p of state.recentArchives) {
    const btn = document.createElement('button');
    btn.className = 'recent-item';
    btn.innerHTML = `
      <span class="recent-name">${escapeHtml(getBaseName(p))}</span>
      <span class="recent-path">${escapeHtml(getParentDir(p))}</span>
    `;
    btn.onclick = () => openArchive(p);
    els.recentList.appendChild(btn);
  }
}

/* ---------- Password Prompt ---------- */

function askPassword(desc = '이 압축 파일은 암호로 보호되어 있습니다.') {
  return new Promise((resolve) => {
    state.passwordResolver = resolve;
    $('pw-prompt-desc').textContent = desc;
    $('pw-prompt-input').value = '';
    openSheet('sheet-password');
    setTimeout(() => $('pw-prompt-input').focus(), 40);
  });
}

/* ---------- Archive Opening & Virtual Directory Tree ---------- */

async function openArchive(archivePath, password = '') {
  try {
    showHud('압축 파일 읽는 중...');
    const res = await window.airzip.listArchive(archivePath, password);
    hideHud();

    if (res.needsPassword) {
      const pw = await askPassword(password ? '암호가 올바르지 않습니다. 다시 입력하세요.' : '이 압축 파일은 암호로 보호되어 있습니다.');
      if (pw !== null) {
        return openArchive(archivePath, pw);
      }
      return;
    }

    state.archivePath = archivePath;
    state.archivePassword = password;
    state.archiveMeta = res.meta;
    state.entries = res.entries || [];
    state.currentDir = '';
    state.selectedPaths.clear();
    state.focusedPath = null;
    state.searchQuery = '';
    els.searchInput.value = '';

    addRecentArchive(archivePath);
    showExplorerMode();
    renderAll();
  } catch (err) {
    hideHud();
    showToast(err.message || '압축 파일을 열 수 없습니다.', 'error');
  }
}

function showExplorerMode() {
  els.welcomeView.classList.add('hidden');
  els.explorerView.classList.remove('hidden');
  els.archiveActions.classList.remove('hidden');
  els.archiveToolIcons.classList.remove('hidden');
  els.searchBox.classList.remove('hidden');
  els.sidebarTreeSection.classList.remove('hidden');
  els.inspectorPanel.classList.toggle('hidden', !state.inspectorVisible);
}

function getAllFolderPaths() {
  const set = new Set(['']);
  for (const e of state.entries) {
    const parts = e.path.split('/').filter(Boolean);
    const limit = e.isDir ? parts.length : parts.length - 1;
    let acc = '';
    for (let i = 0; i < limit; i++) {
      acc = acc ? `${acc}/${parts[i]}` : parts[i];
      set.add(acc);
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'ko'));
}

function getVisibleRows() {
  const q = state.searchQuery.trim().toLowerCase();
  if (q) {
    return state.entries.filter((e) => e.name.toLowerCase().includes(q) || e.path.toLowerCase().includes(q));
  }

  const prefix = state.currentDir ? `${state.currentDir}/` : '';
  const map = new Map();

  for (const e of state.entries) {
    if (prefix && !e.path.startsWith(prefix)) continue;
    const rel = prefix ? e.path.slice(prefix.length) : e.path;
    if (!rel) continue;

    const slashIdx = rel.indexOf('/');
    if (slashIdx === -1) {
      map.set(e.path, e);
    } else {
      // Synthesize virtual intermediate folder if not explicitly listed
      const folderName = rel.slice(0, slashIdx);
      const folderPath = prefix ? `${prefix}${folderName}` : folderName;
      if (!map.has(folderPath)) {
        map.set(folderPath, {
          path: folderPath,
          name: folderName,
          size: 0,
          packedSize: 0,
          modified: e.modified,
          isDir: true,
          encrypted: e.encrypted,
          method: '',
          crc: ''
        });
      }
    }
  }

  const rows = Array.from(map.values());
  const dir = state.sortDir === 'asc' ? 1 : -1;

  rows.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    switch (state.sortBy) {
      case 'size': return (a.size - b.size) * dir;
      case 'packedSize': return (a.packedSize - b.packedSize) * dir;
      case 'ratio': return (calcRatio(a.size, a.packedSize) - calcRatio(b.size, b.packedSize)) * dir;
      case 'modified': return (a.modified || '').localeCompare(b.modified || '') * dir;
      case 'kind': return getFileKind(a.name, a.isDir).label.localeCompare(getFileKind(b.name, b.isDir).label, 'ko') * dir;
      default: return a.name.localeCompare(b.name, 'ko', { numeric: true }) * dir;
    }
  });

  return rows;
}

function renderAll() {
  renderBreadcrumb();
  renderFolderTree();
  renderTable();
  renderInspector();
  updateToolbarButtons();
}

function renderBreadcrumb() {
  els.btnUp.disabled = !state.currentDir;
  els.breadcrumb.innerHTML = '';

  const rootBtn = document.createElement('button');
  rootBtn.className = `crumb-btn ${!state.currentDir ? 'current' : ''}`;
  rootBtn.textContent = state.archiveMeta ? state.archiveMeta.name : 'AirZip';
  rootBtn.onclick = () => navigateToDir('');
  els.breadcrumb.appendChild(rootBtn);

  if (state.currentDir) {
    const parts = state.currentDir.split('/');
    let acc = '';
    parts.forEach((part, idx) => {
      const sep = document.createElement('span');
      sep.className = 'crumb-sep';
      sep.textContent = '›';
      els.breadcrumb.appendChild(sep);

      acc = acc ? `${acc}/${part}` : part;
      const target = acc;
      const btn = document.createElement('button');
      btn.className = `crumb-btn ${idx === parts.length - 1 ? 'current' : ''}`;
      btn.textContent = part;
      btn.onclick = () => navigateToDir(target);
      els.breadcrumb.appendChild(btn);
    });
  }
}

function renderFolderTree() {
  const folders = getAllFolderPaths();
  els.folderTree.innerHTML = '';

  for (const fp of folders) {
    const depth = fp ? fp.split('/').length : 0;
    const label = fp ? fp.split('/').pop() : (state.archiveMeta ? state.archiveMeta.name : '루트');
    const div = document.createElement('div');
    div.className = `tree-node ${fp === state.currentDir ? 'active' : ''}`;
    div.style.paddingLeft = `${8 + depth * 14}px`;
    div.innerHTML = `
      <svg viewBox="0 0 20 20" fill="currentColor"><path d="M2.5 5.5A2 2 0 0 1 4.5 3.5h3.1c.53 0 1.04.22 1.4.61l.92 1c.19.2.46.32.74.32h4.84a2 2 0 0 1 2 2v7.07a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2V5.5Z"/></svg>
      <span>${escapeHtml(label)}</span>
    `;
    div.onclick = () => navigateToDir(fp);
    els.folderTree.appendChild(div);
  }
}

function navigateToDir(dirPath) {
  state.currentDir = dirPath;
  state.selectedPaths.clear();
  state.focusedPath = null;
  renderAll();
}

function renderTable() {
  const rows = getVisibleRows();
  els.fileTbody.innerHTML = '';
  els.emptyFolderMsg.classList.toggle('hidden', rows.length > 0);
  els.checkAll.checked = rows.length > 0 && rows.every((r) => state.selectedPaths.has(r.path));

  // Update sort arrows
  document.querySelectorAll('.file-table th.sortable').forEach((th) => {
    const arrow = th.querySelector('.sort-arrow');
    if (th.dataset.sort === state.sortBy) {
      arrow.textContent = state.sortDir === 'asc' ? '▲' : '▼';
    } else {
      arrow.textContent = '';
    }
  });

  const frag = document.createDocumentFragment();
  for (const row of rows) {
    const tr = document.createElement('tr');
    const isSel = state.selectedPaths.has(row.path);
    if (isSel) tr.classList.add('selected');

    const kind = getFileKind(row.name, row.isDir);
    const ratio = row.isDir ? '—' : `${calcRatio(row.size, row.packedSize)}%`;

    tr.innerHTML = `
      <td class="col-check"><input type="checkbox" ${isSel ? 'checked' : ''} /></td>
      <td class="col-name">
        <div class="name-cell">
          ${getFileIconSvg(kind.cat)}
          <span class="file-name-text" title="${escapeHtml(row.path)}">${escapeHtml(row.name)}</span>
          ${row.encrypted ? '<span class="lock-tag" title="암호화됨">🔒</span>' : ''}
        </div>
      </td>
      <td class="col-size num muted">${row.isDir ? '—' : formatBytes(row.size)}</td>
      <td class="col-packed num muted">${row.isDir ? '—' : formatBytes(row.packedSize)}</td>
      <td class="col-ratio num muted">${ratio}</td>
      <td class="col-date muted tabular">${escapeHtml(row.modified || '—')}</td>
      <td class="col-kind muted">${escapeHtml(kind.label)}</td>
    `;

    const chk = tr.querySelector('input[type="checkbox"]');
    chk.addEventListener('click', (e) => {
      e.stopPropagation();
      if (chk.checked) state.selectedPaths.add(row.path);
      else state.selectedPaths.delete(row.path);
      state.focusedPath = row.path;
      tr.classList.toggle('selected', chk.checked);
      renderInspector();
      updateToolbarButtons();
    });

    tr.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey) {
        if (state.selectedPaths.has(row.path)) state.selectedPaths.delete(row.path);
        else state.selectedPaths.add(row.path);
      } else {
        state.selectedPaths.clear();
        state.selectedPaths.add(row.path);
      }
      state.focusedPath = row.path;
      renderTable();
      renderInspector();
      updateToolbarButtons();
    });

    tr.addEventListener('dblclick', () => {
      if (row.isDir) {
        navigateToDir(row.path);
      } else {
        openEntryExternally(row.path);
      }
    });

    tr.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (!state.selectedPaths.has(row.path)) {
        state.selectedPaths.clear();
        state.selectedPaths.add(row.path);
        state.focusedPath = row.path;
        renderTable();
        renderInspector();
        updateToolbarButtons();
      }
      showRowContextMenu(e.clientX, e.clientY, row);
    });

    frag.appendChild(tr);
  }
  els.fileTbody.appendChild(frag);

  // Status Bar
  const meta = state.archiveMeta;
  const selCount = state.selectedPaths.size;
  els.statusLeft.textContent = selCount > 0
    ? `${rows.length}개 항목 중 ${selCount}개 선택됨`
    : `${rows.length}개 항목 (전체 ${meta.fileCount}개 파일 · ${meta.folderCount}개 폴더)`;
  const totalRatio = calcRatio(meta.totalSize, meta.physicalSize);
  els.statusRight.textContent = `${formatBytes(meta.totalSize)} → ${formatBytes(meta.physicalSize)} (${totalRatio}% 절감)`;
}

function renderInspector() {
  if (!state.archiveMeta) return;
  const focused = state.focusedPath
    ? state.entries.find((e) => e.path === state.focusedPath)
    : null;

  if (focused && state.selectedPaths.size === 1) {
    const kind = getFileKind(focused.name, focused.isDir);
    const ratio = calcRatio(focused.size, focused.packedSize);
    els.inspectorContent.innerHTML = `
      <div class="insp-hero">
        <div class="insp-hero-icon">${getFileIconSvg(kind.cat)}</div>
        <div class="insp-title">${escapeHtml(focused.name)}</div>
        <div class="insp-badge">${escapeHtml(kind.label)}</div>
      </div>
      <div class="insp-rows">
        <div class="insp-row"><span class="k">원본 크기</span><span class="v">${focused.isDir ? '폴더' : formatBytes(focused.size)}</span></div>
        <div class="insp-row"><span class="k">압축 크기</span><span class="v">${focused.isDir ? '—' : formatBytes(focused.packedSize)}</span></div>
        ${!focused.isDir ? `
          <div class="insp-row"><span class="k">압축률</span><span class="v">${ratio}%</span></div>
          <div class="ratio-bar"><div class="ratio-fill" style="width:${ratio}%"></div></div>
        ` : ''}
        <div class="insp-row"><span class="k">수정한 날짜</span><span class="v">${escapeHtml(focused.modified || '—')}</span></div>
        <div class="insp-row"><span class="k">압축 방식</span><span class="v">${escapeHtml(focused.method || '—')}</span></div>
        <div class="insp-row"><span class="k">CRC-32</span><span class="v">${escapeHtml(focused.crc || '—')}</span></div>
        <div class="insp-row"><span class="k">암호화</span><span class="v">${focused.encrypted ? '예 (암호 보호)' : '아니요'}</span></div>
      </div>
      ${!focused.isDir ? `
        <div class="insp-actions">
          <button id="insp-ql-btn" class="apple-btn primary">미리보기 (Space)</button>
          <button id="insp-ext-btn" class="apple-btn secondary">이 파일만 풀기</button>
          <button id="insp-open-btn" class="apple-btn secondary">외부 앱으로 열기</button>
        </div>
      ` : `
        <div class="insp-actions">
          <button id="insp-ext-btn" class="apple-btn primary">이 폴더만 풀기</button>
        </div>
      `}
    `;
    const qlBtn = $('insp-ql-btn');
    if (qlBtn) qlBtn.onclick = () => openQuickLook(focused.path);
    const extBtn = $('insp-ext-btn');
    if (extBtn) extBtn.onclick = () => openExtractSheet('selected');
    const openBtn = $('insp-open-btn');
    if (openBtn) openBtn.onclick = () => openEntryExternally(focused.path);
  } else {
    const m = state.archiveMeta;
    const ratio = calcRatio(m.totalSize, m.physicalSize);
    els.inspectorContent.innerHTML = `
      <div class="insp-hero">
        <div class="insp-hero-icon">${getFileIconSvg('archive')}</div>
        <div class="insp-title">${escapeHtml(m.name)}</div>
        <div class="insp-badge">${escapeHtml(m.type)} 아카이브</div>
      </div>
      <div class="insp-rows">
        <div class="insp-row"><span class="k">파일 수</span><span class="v">${m.fileCount}개</span></div>
        <div class="insp-row"><span class="k">폴더 수</span><span class="v">${m.folderCount}개</span></div>
        <div class="insp-row"><span class="k">원본 총 크기</span><span class="v">${formatBytes(m.totalSize)}</span></div>
        <div class="insp-row"><span class="k">압축 파일 크기</span><span class="v">${formatBytes(m.physicalSize)}</span></div>
        <div class="insp-row"><span class="k">압축 효율</span><span class="v">${ratio}% 절감</span></div>
        <div class="ratio-bar"><div class="ratio-fill" style="width:${ratio}%"></div></div>
        <div class="insp-row"><span class="k">암호 보호</span><span class="v">${m.encrypted ? '예' : '아니요'}</span></div>
      </div>
      <div class="insp-actions">
        <button id="insp-show-folder" class="apple-btn secondary">탐색기에서 위치 열기</button>
      </div>
    `;
    $('insp-show-folder').onclick = () => window.airzip.showInFolder(m.path);
  }
}

function updateToolbarButtons() {
  const hasSel = state.selectedPaths.size > 0;
  els.btnDeleteEntries.disabled = !hasSel;
  const focused = state.focusedPath ? state.entries.find((e) => e.path === state.focusedPath) : null;
  els.btnQuickLook.disabled = !(focused && !focused.isDir);
}

/* ---------- Extraction Operations (ALZip Parity) ---------- */

async function runExtract({ mode, destination = '', overwrite = 'overwrite', files = [], openAfter = state.openAfterDefault, password = state.archivePassword }) {
  if (!state.archivePath) return;
  try {
    const labelMap = { smart: '알아서 푸는 중...', here: '여기에 푸는 중...', folder: '압축 푸는 중...', selected: '선택 항목 푸는 중...' };
    showHud(labelMap[mode] || '압축 푸는 중...');
    const res = await window.airzip.extract({
      archivePath: state.archivePath,
      destination,
      mode,
      overwrite,
      password,
      files,
      openAfter
    });
    hideHud();

    if (res.needsPassword) {
      const pw = await askPassword('압축을 풀기 위해 암호를 입력하세요.');
      if (pw !== null) {
        state.archivePassword = pw;
        return runExtract({ mode, destination, overwrite, files, openAfter, password: pw });
      }
      return;
    }

    if (res.success) {
      showToast('압축 해제가 완료되었습니다.', 'success', '폴더 열기', () => {
        window.airzip.openPath(res.outputFolder || res.destination);
      });
    }
  } catch (err) {
    hideHud();
    showToast(err.message || '압축 해제에 실패했습니다.', 'error');
  }
}

function openExtractSheet(defaultScope = 'all') {
  if (!state.archivePath) return;
  const parent = getParentDir(state.archivePath);
  $('ext-dest-input').value = parent;
  $('ext-password-input').value = state.archivePassword || '';
  $('ext-open-after-chk').checked = state.openAfterDefault;
  $('ext-subfolder-chk').checked = true;

  state.extractScope = defaultScope === 'selected' && state.selectedPaths.size > 0 ? 'selected' : 'all';
  document.querySelectorAll('#ext-scope-seg button').forEach((b) => {
    b.classList.toggle('active', b.dataset.val === state.extractScope);
  });
  openSheet('sheet-extract');
}

/* ---------- Compression Operations (ALZip Parity) ---------- */

function openCompressSheet(initialSources = []) {
  state.compressSources = [...initialSources];
  state.compressFormat = 'zip';
  state.compressLevel = 5;
  $('comp-password-input').value = '';
  $('comp-encrypt-headers').checked = false;
  $('comp-split-select').value = '';
  $('comp-open-after').checked = true;

  document.querySelectorAll('#comp-format-seg button').forEach((b) => b.classList.toggle('active', b.dataset.val === 'zip'));
  document.querySelectorAll('#comp-level-seg button').forEach((b) => b.classList.toggle('active', b.dataset.val === '5'));

  updateCompressSourceList();
  suggestCompressOutputPath();
  openSheet('sheet-compress');
}

function suggestCompressOutputPath() {
  if (state.compressSources.length === 0) {
    $('comp-output-input').value = '';
    return;
  }
  const first = state.compressSources[0];
  const parent = getParentDir(first);
  const name = state.compressSources.length === 1
    ? stripArchiveExt(getBaseName(first))
    : (getBaseName(parent) || 'Archive');
  const ext = state.compressFormat === 'tar.gz' ? 'tar.gz' : state.compressFormat;
  $('comp-output-input').value = `${parent}\\${name}.${ext}`;
}

function updateCompressSourceList() {
  const list = $('comp-source-list');
  $('comp-count').textContent = state.compressSources.length;
  if (state.compressSources.length === 0) {
    list.innerHTML = `<div class="source-empty">압축할 파일이나 폴더를 추가하세요</div>`;
    return;
  }
  list.innerHTML = '';
  state.compressSources.forEach((p, idx) => {
    const chip = document.createElement('div');
    chip.className = 'source-chip';
    chip.innerHTML = `
      <span class="source-chip-name" title="${escapeHtml(p)}">${escapeHtml(getBaseName(p))}</span>
      <button title="제거">&times;</button>
    `;
    chip.querySelector('button').onclick = () => {
      state.compressSources.splice(idx, 1);
      updateCompressSourceList();
      suggestCompressOutputPath();
    };
    list.appendChild(chip);
  });
}

async function runCompress() {
  const outputPath = $('comp-output-input').value.trim();
  if (state.compressSources.length === 0) {
    showToast('압축할 파일이나 폴더를 먼저 추가하세요.', 'error');
    return;
  }
  if (!outputPath) {
    showToast('저장할 압축 파일 경로를 지정하세요.', 'error');
    return;
  }

  closeSheet('sheet-compress');
  try {
    showHud('압축 파일 생성 중...');
    const res = await window.airzip.compress({
      sources: state.compressSources,
      outputPath,
      format: state.compressFormat,
      level: state.compressLevel,
      password: $('comp-password-input').value,
      encryptHeaders: $('comp-encrypt-headers').checked,
      splitVolume: $('comp-split-select').value,
      openAfter: $('comp-open-after').checked
    });
    hideHud();
    if (res.success) {
      showToast('압축이 완료되었습니다.', 'success', '열기', () => openArchive(outputPath));
    }
  } catch (err) {
    hideHud();
    showToast(err.message || '압축 중 오류가 발생했습니다.', 'error');
  }
}

/* ---------- Quick Look & External Open & Test & Add/Delete ---------- */

async function openQuickLook(entryPath) {
  if (!state.archivePath || !entryPath) return;
  try {
    const res = await window.airzip.previewEntry(state.archivePath, entryPath, state.archivePassword);
    if (res.needsPassword) {
      const pw = await askPassword('미리보기를 위해 암호를 입력하세요.');
      if (pw !== null) {
        state.archivePassword = pw;
        return openQuickLook(entryPath);
      }
      return;
    }

    state.qlEntryPath = entryPath;
    $('ql-filename').textContent = getBaseName(entryPath);
    $('ql-meta').textContent = formatBytes(res.size);
    const body = $('ql-body');
    body.innerHTML = '';

    if (res.kind === 'image') {
      const img = document.createElement('img');
      img.src = res.dataUrl;
      body.appendChild(img);
    } else if (res.kind === 'text') {
      const pre = document.createElement('pre');
      pre.textContent = res.content + (res.truncated ? '\n\n... (파일이 커서 앞 256KB만 미리보기로 표시합니다)' : '');
      body.appendChild(pre);
    } else {
      body.innerHTML = `<div style="text-align:center;color:var(--text-secondary);">
        <p style="margin-bottom:12px;">이 형식은 내장 미리보기를 지원하지 않습니다.</p>
        <button id="ql-fallback-open" class="apple-btn primary">외부 앱으로 열기</button>
      </div>`;
      $('ql-fallback-open').onclick = () => {
        closeSheet('sheet-quicklook');
        openEntryExternally(entryPath);
      };
    }

    openSheet('sheet-quicklook');
  } catch (err) {
    showToast(err.message || '미리보기를 열 수 없습니다.', 'error');
  }
}

async function openEntryExternally(entryPath) {
  if (!state.archivePath || !entryPath) return;
  try {
    const res = await window.airzip.openEntryExternal(state.archivePath, entryPath, state.archivePassword);
    if (res.needsPassword) {
      const pw = await askPassword('파일을 열기 위해 암호를 입력하세요.');
      if (pw !== null) {
        state.archivePassword = pw;
        return openEntryExternally(entryPath);
      }
    }
  } catch (err) {
    showToast(err.message || '파일을 열 수 없습니다.', 'error');
  }
}

async function testCurrentArchive() {
  if (!state.archivePath) return;
  try {
    showHud('압축 파일 무결성 검사 중...');
    const res = await window.airzip.testArchive(state.archivePath, state.archivePassword);
    hideHud();
    if (res.needsPassword) {
      const pw = await askPassword('검사를 위해 암호를 입력하세요.');
      if (pw !== null) {
        state.archivePassword = pw;
        return testCurrentArchive();
      }
      return;
    }
    showToast(res.message, res.ok ? 'success' : 'error');
  } catch (err) {
    hideHud();
    showToast(err.message || '검사 중 오류가 발생했습니다.', 'error');
  }
}

async function addFilesToCurrentArchive(filePaths) {
  if (!state.archivePath || !filePaths || filePaths.length === 0) return;
  try {
    showHud('압축 파일에 추가 중...');
    const res = await window.airzip.addFiles(state.archivePath, filePaths, state.archivePassword);
    hideHud();
    if (res.needsPassword) {
      const pw = await askPassword('파일을 추가하려면 암호를 입력하세요.');
      if (pw !== null) {
        state.archivePassword = pw;
        return addFilesToCurrentArchive(filePaths);
      }
      return;
    }
    showToast(`${filePaths.length}개 항목을 추가했습니다.`, 'success');
    await openArchive(state.archivePath, state.archivePassword);
  } catch (err) {
    hideHud();
    showToast(err.message || '파일 추가에 실패했습니다.', 'error');
  }
}

async function deleteSelectedEntries() {
  if (!state.archivePath || state.selectedPaths.size === 0) return;
  const targets = Array.from(state.selectedPaths);
  try {
    showHud('선택한 항목 삭제 중...');
    const res = await window.airzip.deleteEntries(state.archivePath, targets, state.archivePassword);
    hideHud();
    if (res.needsPassword) {
      const pw = await askPassword('항목을 삭제하려면 암호를 입력하세요.');
      if (pw !== null) {
        state.archivePassword = pw;
        return deleteSelectedEntries();
      }
      return;
    }
    showToast(`${targets.length}개 항목을 삭제했습니다.`, 'success');
    await openArchive(state.archivePath, state.archivePassword);
  } catch (err) {
    hideHud();
    showToast(err.message || '삭제에 실패했습니다.', 'error');
  }
}

/* ---------- Windows Explorer Right-Click Menu Status ---------- */

async function refreshContextMenuStatus() {
  const [registered, assocRegistered] = await Promise.all([
    window.airzip.getContextMenuStatus(),
    window.airzip.getFileAssocStatus()
  ]);
  els.ctxDot.className = `status-dot ${registered ? 'on' : 'off'}`;
  els.ctxText.textContent = registered ? '탐색기 우클릭 연동됨' : '우클릭 연동 설정 필요';
  const badge = $('settings-ctx-badge');
  if (badge) {
    badge.className = `badge ${registered ? 'on' : ''}`;
    badge.textContent = registered ? '연동됨 (활성)' : '미연동';
  }
  const assocBadge = $('settings-assoc-badge');
  if (assocBadge) {
    assocBadge.className = `badge ${assocRegistered ? 'on' : ''}`;
    assocBadge.textContent = assocRegistered ? '연결됨 (활성)' : '미연결';
  }
}

/* ---------- Sheet & Context Menu Helpers ---------- */

function openSheet(id) {
  $(id).classList.remove('hidden');
}

function closeSheet(id) {
  $(id).classList.add('hidden');
  if (id === 'sheet-password' && state.passwordResolver) {
    const r = state.passwordResolver;
    state.passwordResolver = null;
    r(null);
  }
}

function showRowContextMenu(x, y, row) {
  const menu = els.rowContextMenu;
  menu.querySelector('[data-ctx="quicklook"]').style.display = row.isDir ? 'none' : 'block';
  menu.querySelector('[data-ctx="open-ext"]').style.display = row.isDir ? 'none' : 'block';
  menu.classList.remove('hidden');
  const maxX = window.innerWidth - 200;
  const maxY = window.innerHeight - 180;
  menu.style.left = `${Math.min(x, maxX)}px`;
  menu.style.top = `${Math.min(y, maxY)}px`;
}

function hideRowContextMenu() {
  els.rowContextMenu.classList.add('hidden');
}

/* ---------- CLI / Windows Right-Click Action Handler ---------- */

async function handleCliCommand({ action, targets }) {
  if (!targets || targets.length === 0) return;
  const first = targets[0];

  switch (action) {
    case 'open':
      await openArchive(first);
      break;
    case 'smart-extract':
      await openArchive(first);
      if (state.archivePath === first) {
        await runExtract({ mode: 'smart' });
      }
      break;
    case 'extract-here':
      await openArchive(first);
      if (state.archivePath === first) {
        await runExtract({ mode: 'here' });
      }
      break;
    case 'extract-to':
      await openArchive(first);
      if (state.archivePath === first) {
        openExtractSheet('all');
      }
      break;
    case 'compress':
      openCompressSheet(targets);
      break;
    case 'quick-zip':
      try {
        showHud('빠른 ZIP 압축 중...');
        const res = await window.airzip.quickZip(targets);
        hideHud();
        if (res.success) {
          showToast(`압축 완료: ${getBaseName(res.outputPath)}`, 'success', '열기', () => openArchive(res.outputPath));
          await openArchive(res.outputPath);
        }
      } catch (err) {
        hideHud();
        showToast(err.message || '빠른 압축에 실패했습니다.', 'error');
      }
      break;
    default:
      await openArchive(first);
  }
}

/* ---------- Event Listeners & Initialization ---------- */

function bindEvents() {
  // Window Controls (Windows top-right style)
  $('btn-win-close').onclick = () => window.airzip.close();
  $('btn-win-min').onclick = () => window.airzip.minimize();
  $('btn-win-max').onclick = () => window.airzip.maximize();
  window.airzip.onWindowMaximized((isMax) => {
    const btn = $('btn-win-max');
    const icon = $('icon-win-max');
    if (btn) btn.title = isMax ? '이전 크기로 복원' : '최대화';
    if (icon) {
      icon.innerHTML = isMax
        ? '<rect x="1.8" y="3.4" width="6.6" height="6.6" rx="0.8"/><path d="M3.6 3.4V2.2a.8.8 0 0 1 .8-.8h5.4a.8.8 0 0 1 .8.8v5.4a.8.8 0 0 1-.8.8H8.4"/>'
        : '<rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1"/>';
    }
  });

  // Sidebar & Welcome Actions
  const triggerOpen = async () => {
    const file = await window.airzip.openArchiveDialog();
    if (file) openArchive(file);
  };
  $('nav-open').onclick = triggerOpen;
  $('welcome-open-btn').onclick = triggerOpen;
  $('nav-new-archive').onclick = () => openCompressSheet([]);
  $('welcome-compress-btn').onclick = () => openCompressSheet([]);
  $('nav-settings').onclick = () => { refreshContextMenuStatus(); openSheet('sheet-settings'); };
  $('btn-context-pill').onclick = () => { refreshContextMenuStatus(); openSheet('sheet-settings'); };
  $('btn-clear-recent').onclick = () => {
    state.recentArchives = [];
    localStorage.setItem('airzip.recent', '[]');
    renderRecentList();
  };

  // Toolbar Actions
  els.btnUp.onclick = () => {
    if (!state.currentDir) return;
    const parts = state.currentDir.split('/');
    parts.pop();
    navigateToDir(parts.join('/'));
  };

  $('btn-smart-extract').onclick = () => runExtract({ mode: 'smart' });
  $('btn-extract-here').onclick = () => runExtract({ mode: 'here' });
  $('btn-extract-to').onclick = () => openExtractSheet('all');
  $('btn-add-files').onclick = async () => {
    const files = await window.airzip.selectFilesToCompress('files');
    if (files.length > 0) addFilesToCurrentArchive(files);
  };
  els.btnDeleteEntries.onclick = deleteSelectedEntries;
  $('btn-test-archive').onclick = testCurrentArchive;
  els.btnQuickLook.onclick = () => {
    if (state.focusedPath) openQuickLook(state.focusedPath);
  };
  els.btnToggleInspector.onclick = () => {
    state.inspectorVisible = !state.inspectorVisible;
    els.btnToggleInspector.classList.toggle('active', state.inspectorVisible);
    els.inspectorPanel.classList.toggle('hidden', !state.inspectorVisible);
  };

  $('btn-theme-toggle').onclick = () => {
    const cur = document.body.getAttribute('data-theme');
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  };

  // Search
  els.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderTable();
  });

  // Table Sorting & Select All
  document.querySelectorAll('.file-table th.sortable').forEach((th) => {
    th.onclick = () => {
      const col = th.dataset.sort;
      if (state.sortBy === col) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
      else { state.sortBy = col; state.sortDir = 'asc'; }
      renderTable();
    };
  });

  els.checkAll.addEventListener('change', () => {
    const rows = getVisibleRows();
    if (els.checkAll.checked) rows.forEach((r) => state.selectedPaths.add(r.path));
    else state.selectedPaths.clear();
    renderTable();
    renderInspector();
    updateToolbarButtons();
  });

  // Row Context Menu
  els.rowContextMenu.addEventListener('click', (e) => {
    const action = e.target.dataset.ctx;
    hideRowContextMenu();
    if (!action) return;
    if (action === 'quicklook' && state.focusedPath) openQuickLook(state.focusedPath);
    else if (action === 'open-ext' && state.focusedPath) openEntryExternally(state.focusedPath);
    else if (action === 'extract-selected') openExtractSheet('selected');
    else if (action === 'delete') deleteSelectedEntries();
  });
  document.addEventListener('click', hideRowContextMenu);

  // Sheet Close Buttons
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.onclick = () => closeSheet(btn.dataset.close);
  });

  // Extract Sheet
  $('ext-browse-btn').onclick = async () => {
    const folder = await window.airzip.selectFolderDialog($('ext-dest-input').value);
    if (folder) $('ext-dest-input').value = folder;
  };
  document.querySelectorAll('#ext-scope-seg button').forEach((b) => {
    b.onclick = () => {
      state.extractScope = b.dataset.val;
      document.querySelectorAll('#ext-scope-seg button').forEach((x) => x.classList.toggle('active', x === b));
    };
  });
  document.querySelectorAll('#ext-overwrite-seg button').forEach((b) => {
    b.onclick = () => {
      state.extractOverwrite = b.dataset.val;
      document.querySelectorAll('#ext-overwrite-seg button').forEach((x) => x.classList.toggle('active', x === b));
    };
  });
  $('ext-confirm-btn').onclick = () => {
    let dest = $('ext-dest-input').value.trim();
    if (!dest) return showToast('대상 폴더를 입력하세요.', 'error');
    if ($('ext-subfolder-chk').checked && state.archiveMeta) {
      dest = `${dest.replace(/[\\/]+$/, '')}\\${stripArchiveExt(state.archiveMeta.name)}`;
    }
    const files = state.extractScope === 'selected' ? Array.from(state.selectedPaths) : [];
    const pw = $('ext-password-input').value;
    const openAfter = $('ext-open-after-chk').checked;
    closeSheet('sheet-extract');
    runExtract({
      mode: files.length > 0 ? 'selected' : 'folder',
      destination: dest,
      overwrite: state.extractOverwrite,
      files,
      openAfter,
      password: pw
    });
  };

  // Compress Sheet
  $('comp-add-files').onclick = async () => {
    const files = await window.airzip.selectFilesToCompress('files');
    if (files.length > 0) {
      state.compressSources = Array.from(new Set([...state.compressSources, ...files]));
      updateCompressSourceList();
      if (!$('comp-output-input').value) suggestCompressOutputPath();
    }
  };
  $('comp-add-folder').onclick = async () => {
    const folders = await window.airzip.selectFilesToCompress('folder');
    if (folders.length > 0) {
      state.compressSources = Array.from(new Set([...state.compressSources, ...folders]));
      updateCompressSourceList();
      if (!$('comp-output-input').value) suggestCompressOutputPath();
    }
  };
  $('comp-browse-btn').onclick = async () => {
    const saved = await window.airzip.saveArchiveDialog($('comp-output-input').value, state.compressFormat);
    if (saved) $('comp-output-input').value = saved;
  };
  document.querySelectorAll('#comp-format-seg button').forEach((b) => {
    b.onclick = () => {
      state.compressFormat = b.dataset.val;
      document.querySelectorAll('#comp-format-seg button').forEach((x) => x.classList.toggle('active', x === b));
      suggestCompressOutputPath();
    };
  });
  document.querySelectorAll('#comp-level-seg button').forEach((b) => {
    b.onclick = () => {
      state.compressLevel = parseInt(b.dataset.val, 10);
      document.querySelectorAll('#comp-level-seg button').forEach((x) => x.classList.toggle('active', x === b));
    };
  });
  $('comp-confirm-btn').onclick = runCompress;

  // Password Sheet
  const submitPw = () => {
    const val = $('pw-prompt-input').value;
    const r = state.passwordResolver;
    state.passwordResolver = null;
    $('sheet-password').classList.add('hidden');
    if (r) r(val);
  };
  $('pw-confirm-btn').onclick = submitPw;
  $('pw-prompt-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitPw();
  });

  // Settings Sheet
  $('btn-register-ctx').onclick = async () => {
    try {
      const res = await window.airzip.registerContextMenu();
      await refreshContextMenuStatus();
      showToast(`Windows 탐색기 우클릭 메뉴가 등록되었습니다. (${res.extensionsCount}개 압축 형식 지원)`, 'success');
    } catch (err) {
      showToast(err.message || '우클릭 메뉴 등록에 실패했습니다.', 'error');
    }
  };
  $('btn-unregister-ctx').onclick = async () => {
    try {
      await window.airzip.unregisterContextMenu();
      await refreshContextMenuStatus();
      showToast('Windows 탐색기 우클릭 메뉴가 해제되었습니다.', 'info');
    } catch (err) {
      showToast(err.message || '해제 중 오류가 발생했습니다.', 'error');
    }
  };
  $('btn-register-assoc').onclick = async () => {
    try {
      const res = await window.airzip.registerFileAssoc();
      await refreshContextMenuStatus();
      showToast(`더블클릭 기본 연결이 등록되었습니다. (${res.extensionsCount}개 형식)`, 'success');
    } catch (err) {
      showToast(err.message || '기본 앱 연결에 실패했습니다.', 'error');
    }
  };
  $('btn-unregister-assoc').onclick = async () => {
    try {
      await window.airzip.unregisterFileAssoc();
      await refreshContextMenuStatus();
      showToast('더블클릭 기본 연결이 해제되었습니다.', 'info');
    } catch (err) {
      showToast(err.message || '연결 해제에 실패했습니다.', 'error');
    }
  };
  document.querySelectorAll('#settings-theme-seg button').forEach((b) => {
    b.onclick = () => applyTheme(b.dataset.val);
  });
  $('settings-open-after').checked = state.openAfterDefault;
  $('settings-open-after').onchange = (e) => {
    state.openAfterDefault = e.target.checked;
    localStorage.setItem('airzip.openAfter', String(e.target.checked));
  };

  // Quick Look
  $('ql-open-ext').onclick = () => {
    if (state.qlEntryPath) {
      closeSheet('sheet-quicklook');
      openEntryExternally(state.qlEntryPath);
    }
  };

  // Progress HUD Cancel
  $('hud-cancel').onclick = async () => {
    await window.airzip.cancelOperation();
    hideHud();
    showToast('작업을 중단했습니다.', 'info');
  };

  // IPC Events
  window.airzip.onProgress((data) => updateHud(data.percent, data.currentFile));
  window.airzip.onCliCommand((cmd) => handleCliCommand(cmd));
  window.airzip.onSystemThemeChanged((theme) => {
    if (state.themePref === 'system') document.body.setAttribute('data-theme', theme);
  });

  // Global Drag & Drop
  let dragDepth = 0;
  document.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    els.dropOverlay.classList.remove('hidden');
  });
  document.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  document.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.dropOverlay.classList.add('hidden');
  });
  document.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    els.dropOverlay.classList.add('hidden');

    const droppedPaths = Array.from(e.dataTransfer.files || [])
      .map((f) => window.airzip.getDroppedFilePath(f))
      .filter(Boolean);
    if (droppedPaths.length === 0) return;

    const infos = await window.airzip.getPathInfo(droppedPaths);
    if (infos.length === 0) return;

    if (infos.length === 1 && infos[0].isArchive) {
      openArchive(infos[0].path);
    } else if (state.archivePath && !$('sheet-compress').classList.contains('hidden')) {
      state.compressSources = Array.from(new Set([...state.compressSources, ...infos.map((i) => i.path)]));
      updateCompressSourceList();
      if (!$('comp-output-input').value) suggestCompressOutputPath();
    } else if (state.archivePath) {
      addFilesToCurrentArchive(infos.map((i) => i.path));
    } else {
      openCompressSheet(infos.map((i) => i.path));
    }
  });

  // Keyboard Shortcuts
  document.addEventListener('keydown', (e) => {
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    if (e.key === 'Escape') {
      ['sheet-quicklook', 'sheet-extract', 'sheet-compress', 'sheet-password', 'sheet-settings'].forEach(closeSheet);
      hideRowContextMenu();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      triggerOpen();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      openCompressSheet([]);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && state.archivePath) {
      e.preventDefault();
      els.searchInput.focus();
      els.searchInput.select();
      return;
    }

    if (isTyping || !state.archivePath) return;

    if (e.key === ' ' && state.focusedPath) {
      const entry = state.entries.find((x) => x.path === state.focusedPath);
      if (entry && !entry.isDir) {
        e.preventDefault();
        openQuickLook(entry.path);
      }
    } else if (e.key === 'Backspace' && state.currentDir) {
      e.preventDefault();
      els.btnUp.click();
    } else if (e.key === 'Delete' && state.selectedPaths.size > 0) {
      e.preventDefault();
      deleteSelectedEntries();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      getVisibleRows().forEach((r) => state.selectedPaths.add(r.path));
      renderTable();
      renderInspector();
      updateToolbarButtons();
    }
  });
}

// Init
(async function init() {
  bindEvents();
  await applyTheme(state.themePref);
  renderRecentList();
  // Defer registry query so first paint is instant
  setTimeout(() => { refreshContextMenuStatus(); }, 400);
})();
