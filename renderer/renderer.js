/* ============== 状态 ============== */
const state = {
  dirs: [],          // [{path, label}]
  activeDir: null,   // path
  files: [],         // 当前文件列表
  activeFile: null,  // 当前打开的文件 path
  recentlyDecrypted: new Set(),
  // 日志正文 / 关键词库 / 搜索结果
  currentLogLines: [],  // 当前已打开 .log 的按行数组
  keywords: [],         // 持久化的关键词库
  lastSearchKeywords: [], // 上次搜索使用的关键词（用于结果高亮的 keyword→color 映射）
};

/* ============== DOM ============== */
const $ = (id) => document.getElementById(id);
const dirListEl = $('dirList');
const fileListEl = $('fileList');
const dirCountEl = $('dirCount');
const fileCountEl = $('fileCount');
const logTitleEl = $('logTitle');
const logMetaEl = $('logMeta');
const logBodyEl = $('logBody');
const ctxMenuEl = $('ctxMenu');
const topInfoEl = $('topInfo');
const kwInputEl = $('kwInput');
const caseSensEl = $('caseSens');
const libListEl = $('libList');
const libInputEl = $('libInput');
const searchResultsEl = $('searchResults');
const searchStatEl = $('searchStat');

// CodeMirror 6 viewer (lazy init)
let logViewer = null;
function ensureViewer() {
  if (logViewer) return logViewer;
  if (!window.CM6) return null;
  logBodyEl.innerHTML = '';
  logViewer = window.CM6.createLogViewer(logBodyEl);
  return logViewer;
}
function showEmpty(text) {
  if (logViewer) { logViewer.destroy(); logViewer = null; }
  logBodyEl.innerHTML = `<div class="log-empty">${text}</div>`;
}

/* ============== 工具 ============== */
function showToast(msg, ms = 1800) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { el.hidden = true; }, ms);
}

function fmtTime(ms) {
  const d = new Date(ms);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(2) + ' MB';
  return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

/* 稳定哈希：同一文件名 -> 同一颜色 */
function hashCode(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h) + s.charCodeAt(i);
    h |= 0;
  }
  return Math.abs(h);
}

/* 马卡龙色板 */
const MACARON_COLORS = [
  '#FFD1DC', // 樱花粉
  '#FFE4B5', // 杏黄
  '#FDFD96', // 奶油黄
  '#C1F0C1', // 薄荷绿
  '#B5EAD7', // 青柠绿
  '#B0E0E6', // 粉蓝
  '#A0D8EF', // 天空蓝
  '#CDB4DB', // 薰衣草
  '#F4C2C2', // 玫瑰
  '#FFCBA4', // 桃子
  '#E0BBE4', // 紫丁香
  '#D4F0F0', // 海雾
  '#FFDFD3', // 蜜桃奶
  '#C7CEEA', // 雾蓝
];
function macaronColor(name) {
  return MACARON_COLORS[hashCode(name) % MACARON_COLORS.length];
}

/* ============== 弹窗 ============== */
function showModal(title, defaultValue = '') {
  return new Promise((resolve) => {
    const modal = $('modal');
    $('modalTitle').textContent = title;
    const input = $('modalInput');
    input.value = defaultValue;
    modal.hidden = false;
    setTimeout(() => { input.focus(); input.select(); }, 30);

    const cleanup = () => {
      modal.hidden = true;
      $('modalOk').onclick = null;
      $('modalCancel').onclick = null;
      input.onkeydown = null;
    };
    $('modalOk').onclick = () => { const v = input.value.trim(); cleanup(); resolve(v || null); };
    $('modalCancel').onclick = () => { cleanup(); resolve(null); };
    input.onkeydown = (e) => {
      if (e.key === 'Enter') $('modalOk').click();
      else if (e.key === 'Escape') $('modalCancel').click();
    };
  });
}

/* ============== 目录管理 ============== */
async function loadDirs() {
  state.dirs = await window.api.listDirs();
  renderDirs();
}

function renderDirs() {
  dirListEl.innerHTML = '';
  dirCountEl.textContent = state.dirs.length ? `${state.dirs.length} 个` : '';

  if (state.dirs.length === 0) {
    const tip = document.createElement('div');
    tip.className = 'empty-tip';
    tip.textContent = '点击右上方"添加目录"';
    dirListEl.appendChild(tip);
    return;
  }

  state.dirs.forEach(d => {
    const div = document.createElement('div');
    div.className = 'dir-item' + (state.activeDir === d.path ? ' active' : '');
    div.innerHTML = `
      <span class="icon">📁</span>
      <div class="meta">
        <div class="label"></div>
        <div class="path"></div>
      </div>
      <div class="dir-actions">
        <button class="icon-btn" data-act="rename" title="重命名">✎</button>
        <button class="icon-btn danger" data-act="remove" title="移除">✕</button>
      </div>
    `;
    div.querySelector('.label').textContent = d.label;
    div.querySelector('.path').textContent = d.path;
    div.title = d.path;

    div.onclick = (e) => {
      if (e.target.closest('[data-act]')) return;
      selectDir(d.path);
    };
    div.querySelector('[data-act="rename"]').onclick = async (e) => {
      e.stopPropagation();
      const v = await showModal('重命名目录', d.label);
      if (v) {
        state.dirs = await window.api.renameDir(d.path, v);
        renderDirs();
      }
    };
    div.querySelector('[data-act="remove"]').onclick = async (e) => {
      e.stopPropagation();
      state.dirs = await window.api.removeDir(d.path);
      if (state.activeDir === d.path) {
        state.activeDir = null;
        state.files = [];
        state.activeFile = null;
        renderFiles();
        clearLog();
      }
      renderDirs();
    };
    dirListEl.appendChild(div);
  });
}

async function addDir() {
  const folder = await window.api.pickFolder();
  if (!folder) return;
  const exists = state.dirs.find(d => d.path === folder);
  if (exists) {
    showToast('该目录已存在');
    selectDir(folder);
    return;
  }
  const lastSeg = folder.replace(/\\/g, '/').split('/').filter(Boolean).pop() || folder;
  const label = await showModal('为该目录设置备注名称', lastSeg);
  if (label === null) return; // 取消
  state.dirs = await window.api.addDir({ path: folder, label: label || lastSeg });
  renderDirs();
  selectDir(folder);
}

/* ============== 文件列表 ============== */
async function selectDir(p) {
  if (state.activeDir !== p) state.recentlyDecrypted.clear();
  state.activeDir = p;
  state.activeFile = null;
  renderDirs();
  await refreshFiles();
}

async function refreshFiles() {
  if (!state.activeDir) {
    state.files = [];
    renderFiles();
    return;
  }
  const res = await window.api.readFolder(state.activeDir);
  if (!res.ok) {
    state.files = [];
    renderFiles();
    showToast('读取失败：' + res.error);
    return;
  }
  state.files = res.files;
  renderFiles();
  topInfoEl.textContent = state.activeDir;
}

function renderFiles() {
  fileListEl.innerHTML = '';
  fileCountEl.textContent = state.files.length ? `${state.files.length} 个文件` : '';

  if (!state.activeDir) {
    const tip = document.createElement('div');
    tip.className = 'empty-tip';
    tip.textContent = '请选择左侧目录';
    fileListEl.appendChild(tip);
    return;
  }
  if (state.files.length === 0) {
    const tip = document.createElement('div');
    tip.className = 'empty-tip';
    tip.textContent = '该目录下暂无 .log / .logx / .zip 文件';
    fileListEl.appendChild(tip);
    return;
  }

  state.files.forEach(f => {
    const ext = f.type.replace('.', ''); // log/logx/zip
    const div = document.createElement('div');
    div.className = `file-item ${ext}` + (state.activeFile === f.path ? ' active' : '');
    div.innerHTML = `
      <span class="ext">${ext.toUpperCase()}</span>
      <span class="name"></span>
      <span class="time"></span>
    `;
    div.querySelector('.name').textContent = f.name;
    div.querySelector('.time').textContent = fmtTime(f.mtime);
    div.title = `${f.name}\n${fmtSize(f.size)} · ${fmtTime(f.mtime)}`;

    if (f.type === '.logx') {
      const c = macaronColor(f.name);
      div.style.background = c;
      div.style.borderColor = 'rgba(0,0,0,0.06)';
    }

    if (state.recentlyDecrypted.has(f.path)) {
      div.classList.add('newly-decrypted');
    }

    if (f.type === '.log') {
      div.onclick = () => openLog(f);
    } else if (f.type === '.logx') {
      div.onclick = () => showToast('.logx 为加密日志，请右键解析');
    } else {
      div.onclick = () => showToast('.zip 文件不支持预览');
    }
    div.oncontextmenu = (e) => { e.preventDefault(); openCtxMenu(e.clientX, e.clientY, f); };

    fileListEl.appendChild(div);
  });
}

/* ============== 日志预览 ============== */
function clearLog() {
  logTitleEl.textContent = '未选择文件';
  logMetaEl.textContent = '';
  showEmpty('未选择文件');
  state.currentLogLines = [];
  clearSearchResults();
}

async function openLog(file) {
  state.activeFile = file.path;
  renderFiles();
  logTitleEl.textContent = file.name;
  logMetaEl.textContent = '加载中…';

  const t0 = performance.now();
  const res = await window.api.readLog(file.path);
  if (!res.ok) {
    logMetaEl.textContent = '读取失败';
    showEmpty('读取失败');
    showToast('读取失败：' + res.error);
    return;
  }
  const v = ensureViewer();
  if (!v) {
    showEmpty('CodeMirror 未加载，请先 npm run build');
    return;
  }
  v.setContent(res.content);
  state.currentLogLines = res.content.split(/\r\n|\r|\n/);
  // 末尾换行会产生一个多余空行，CodeMirror 行数会少 1；不影响搜索定位（行号 1-based）
  clearSearchResults();
  const ms = (performance.now() - t0).toFixed(0);
  logMetaEl.textContent = `${res.lineCount.toLocaleString()} 行 · ${fmtSize(res.size)} · ${fmtTime(file.mtime)} · ${ms} ms`;
}

/* ============== 右键菜单 ============== */
let ctxTarget = null;

function buildCtxItems(file) {
  const items = [];
  if (file.type === '.log') {
    items.push({ action: 'compress', label: '压缩并复制' });
  } else if (file.type === '.logx') {
    items.push({ action: 'decrypt', label: '解析为 .log' });
  }
  items.push({ action: 'reveal', label: '在资源管理器打开' });
  return items;
}

function openCtxMenu(x, y, file) {
  ctxTarget = file;
  ctxMenuEl.innerHTML = '';
  buildCtxItems(file).forEach(it => {
    const d = document.createElement('div');
    d.className = 'ctx-item';
    d.dataset.action = it.action;
    d.textContent = it.label;
    ctxMenuEl.appendChild(d);
  });
  ctxMenuEl.hidden = false;
  ctxMenuEl.style.left = '0px';
  ctxMenuEl.style.top = '0px';
  const rect = ctxMenuEl.getBoundingClientRect();
  const maxX = window.innerWidth - rect.width - 4;
  const maxY = window.innerHeight - rect.height - 4;
  ctxMenuEl.style.left = Math.min(x, maxX) + 'px';
  ctxMenuEl.style.top = Math.min(y, maxY) + 'px';
}
function hideCtxMenu() {
  ctxMenuEl.hidden = true;
  ctxTarget = null;
}

ctxMenuEl.addEventListener('click', async (e) => {
  const item = e.target.closest('.ctx-item');
  if (!item || !ctxTarget) return;
  const act = item.dataset.action;
  const f = ctxTarget;
  hideCtxMenu();

  if (act === 'compress') {
    showToast('压缩中…');
    const r = await window.api.compressLog(f.path);
    if (!r.ok) { showToast('压缩失败：' + r.error); return; }
    showToast(r.clipboardMode === 'file' ? '已压缩并复制到剪贴板' : '已压缩，路径已复制为文本');
    await refreshFiles();
  } else if (act === 'decrypt') {
    if (!confirm(`确认解析该 .logx 文件？\n\n${f.name}\n\n将调用本地 LogDecryptor.exe，结果会输出到同目录。`)) return;
    showToast('解析中…');
    const r = await window.api.decryptLogx(f.path);
    if (!r.ok) { showToast('解析失败：' + r.error, 3500); return; }
    if (!r.newFiles || r.newFiles.length === 0) {
      showToast('解析完成，但未检测到新文件');
    } else {
      r.newFiles.forEach(p => state.recentlyDecrypted.add(p));
      showToast(`解析完成，新增 ${r.newFiles.length} 个 .log`);
    }
    await refreshFiles();
  } else if (act === 'reveal') {
    await window.api.reveal(f.path);
  }
});

document.addEventListener('click', (e) => {
  if (!ctxMenuEl.hidden && !ctxMenuEl.contains(e.target)) hideCtxMenu();
});
document.addEventListener('contextmenu', (e) => {
  if (!e.target.closest('.file-item')) hideCtxMenu();
});
window.addEventListener('blur', hideCtxMenu);
window.addEventListener('resize', hideCtxMenu);

/* ============== 全局事件 ============== */
$('btnAddDir').onclick = addDir;
$('btnRefresh').onclick = async () => {
  await refreshFiles();
  if (state.activeFile) {
    const f = state.files.find(x => x.path === state.activeFile);
    if (f) await openLog(f);
    else { state.activeFile = null; clearLog(); }
  }
  showToast('已刷新');
};

window.addEventListener('keydown', (e) => {
  if (e.key === 'F5') { e.preventDefault(); $('btnRefresh').click(); }
  if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
    if (logViewer) { e.preventDefault(); logViewer.openSearch(); }
  }
});

/* ============== 关键词搜索 ============== */
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}
function escapeRegex(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/* 关键词颜色（多关键词时区分色，单关键词也走这套） */
const KW_COLORS = [
  '#FFD8A8', '#A0E7B5', '#B6E0FE', '#FFC1B6', '#D7BDE2',
  '#FAD9C1', '#C9F0DD', '#FFE066', '#C1F0F6', '#F5B7B1',
  '#A9DFBF', '#F9E79F', '#D5DBDB', '#F8C8DC', '#C5CAE9'
];
function kwColor(word) { return KW_COLORS[hashCode(word) % KW_COLORS.length]; }

/**
 * 在 line 中查找所有 keywords 的命中区间
 * @returns {Array<{start,end,keyword}>} 按 start 排序、不重叠（贪婪取最早最长）
 */
function findMatches(line, keywords, caseSensitive) {
  const matches = [];
  for (const kw of keywords) {
    if (!kw) continue;
    const re = new RegExp(escapeRegex(kw), caseSensitive ? 'g' : 'gi');
    let m;
    while ((m = re.exec(line)) !== null) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      matches.push({ start: m.index, end: m.index + m[0].length, keyword: kw });
    }
  }
  if (matches.length === 0) return matches;
  // 排序 + 去重叠（保留靠前的；同 start 取较长的）
  matches.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const out = [];
  let lastEnd = -1;
  for (const m of matches) {
    if (m.start >= lastEnd) {
      out.push(m);
      lastEnd = m.end;
    }
  }
  return out;
}

function highlightLineHtml(line, matches, colorMap) {
  if (matches.length === 0) return escapeHtml(line);
  let html = '';
  let cursor = 0;
  for (const m of matches) {
    if (m.start > cursor) html += escapeHtml(line.slice(cursor, m.start));
    const color = colorMap[m.keyword] || '#FFE066';
    html += `<mark style="background:${color}">${escapeHtml(line.slice(m.start, m.end))}</mark>`;
    cursor = m.end;
  }
  if (cursor < line.length) html += escapeHtml(line.slice(cursor));
  return html;
}

function runSearch(keywords, caseSensitive) {
  if (state.currentLogLines.length === 0) {
    showToast('请先打开一个 .log 文件');
    return;
  }
  keywords = keywords.map(k => String(k).trim()).filter(Boolean);
  if (keywords.length === 0) {
    showToast('请输入关键词或先添加到关键词库');
    return;
  }

  const colorMap = {};
  keywords.forEach(k => { colorMap[k] = kwColor(k); });
  state.lastSearchKeywords = keywords;

  const t0 = performance.now();
  const lines = state.currentLogLines;
  const results = [];
  let total = 0;
  for (let i = 0; i < lines.length; i++) {
    const ms = findMatches(lines[i], keywords, caseSensitive);
    if (ms.length > 0) {
      results.push({ lineNo: i + 1, text: lines[i], matches: ms });
      total += ms.length;
    }
  }
  const ms = (performance.now() - t0).toFixed(0);

  renderResults(results, colorMap);
  searchStatEl.textContent = `${results.length} 行 / ${total} 处命中 · ${ms} ms`;
}

function renderResults(results, colorMap) {
  searchResultsEl.innerHTML = '';
  if (results.length === 0) {
    const tip = document.createElement('div');
    tip.className = 'empty-tip';
    tip.textContent = '无匹配结果';
    searchResultsEl.appendChild(tip);
    return;
  }
  const MAX_RENDER = 5000;
  const render = results.slice(0, MAX_RENDER);
  const frag = document.createDocumentFragment();
  for (const r of render) {
    const div = document.createElement('div');
    div.className = 'result-item';
    div.dataset.line = r.lineNo;
    const lineEl = document.createElement('span');
    lineEl.className = 'result-line';
    lineEl.textContent = r.lineNo;
    const textEl = document.createElement('span');
    textEl.className = 'result-text';
    textEl.innerHTML = highlightLineHtml(r.text, r.matches, colorMap);
    div.appendChild(lineEl);
    div.appendChild(textEl);
    div.onclick = () => {
      const first = r.matches[0];
      if (logViewer && logViewer.jumpTo) {
        logViewer.jumpTo(r.lineNo, first.start, first.end);
      }
    };
    frag.appendChild(div);
  }
  if (results.length > MAX_RENDER) {
    const more = document.createElement('div');
    more.className = 'empty-tip';
    more.textContent = `… 仅展示前 ${MAX_RENDER} 行命中（共 ${results.length} 行）`;
    frag.appendChild(more);
  }
  searchResultsEl.appendChild(frag);
}

function clearSearchResults() {
  searchResultsEl.innerHTML = '<div class="empty-tip">暂无搜索结果</div>';
  searchStatEl.textContent = '';
}

/* ============== 关键词库 ============== */
async function loadKeywords() {
  state.keywords = await window.api.listKeywords();
  renderKeywords();
}

function renderKeywords() {
  libListEl.innerHTML = '';
  if (state.keywords.length === 0) {
    const tip = document.createElement('span');
    tip.className = 'lib-empty';
    tip.textContent = '（空，输入框新增）';
    libListEl.appendChild(tip);
    return;
  }
  state.keywords.forEach(k => {
    const chip = document.createElement('span');
    chip.className = 'kw-chip';
    chip.title = k;
    chip.innerHTML = `
      <span class="kw-dot"></span>
      <span class="kw-text"></span>
      <button class="kw-x" title="删除">×</button>
    `;
    chip.querySelector('.kw-dot').style.background = kwColor(k);
    chip.querySelector('.kw-text').textContent = k;
    chip.querySelector('.kw-x').onclick = async (e) => {
      e.stopPropagation();
      state.keywords = await window.api.removeKeyword(k);
      renderKeywords();
    };
    chip.onclick = () => {
      kwInputEl.value = k;
      kwInputEl.focus();
    };
    libListEl.appendChild(chip);
  });
}

async function addKeywordFromInput() {
  const w = libInputEl.value.trim();
  if (!w) return;
  state.keywords = await window.api.addKeyword(w);
  libInputEl.value = '';
  renderKeywords();
}

/* ============== 搜索面板事件 ============== */
$('btnSearch').onclick = () => {
  const w = kwInputEl.value.trim();
  if (!w) { showToast('请输入关键词'); return; }
  runSearch([w], caseSensEl.checked);
};
$('btnSearchLib').onclick = () => {
  if (state.keywords.length === 0) { showToast('关键词库为空'); return; }
  runSearch(state.keywords.slice(), caseSensEl.checked);
};
$('btnClearSearch').onclick = () => clearSearchResults();
kwInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('btnSearch').click();
});
$('btnLibAdd').onclick = addKeywordFromInput;
libInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') addKeywordFromInput();
});

/* ============== 启动 ============== */
showEmpty('未选择文件');
loadDirs();
loadKeywords();
