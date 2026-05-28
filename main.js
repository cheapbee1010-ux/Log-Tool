const { app, BrowserWindow, ipcMain, dialog, clipboard, Menu, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');
const os = require('os');

const DECRYPTOR_PATH = app.isPackaged
  ? path.join(process.resourcesPath, 'bin', 'LogDecryptor.exe')
  : path.join(__dirname, 'bin', 'LogDecryptor.exe');

let win;

const CONFIG_DIR = path.join(app.getPath('userData'));
const CONFIG_FILE = path.join(CONFIG_DIR, 'dirs.json');
const KW_FILE = path.join(CONFIG_DIR, 'keywords.json');

function ensureConfig() {
  try {
    if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
    if (!fs.existsSync(CONFIG_FILE)) fs.writeFileSync(CONFIG_FILE, '[]', 'utf8');
  } catch (e) { /* ignore */ }
}

function loadDirs() {
  ensureConfig();
  try {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

function saveDirs(dirs) {
  ensureConfig();
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(dirs, null, 2), 'utf8');
}

function loadKeywords() {
  ensureConfig();
  try {
    if (!fs.existsSync(KW_FILE)) return [];
    const raw = fs.readFileSync(KW_FILE, 'utf8');
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
function saveKeywords(list) {
  ensureConfig();
  fs.writeFileSync(KW_FILE, JSON.stringify(list, null, 2), 'utf8');
}

app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#f2f2f7',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  win.loadFile('renderer/index.html');
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// 选择目录
ipcMain.handle('pick-folder', async () => {
  const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  if (result.canceled || !result.filePaths[0]) return null;
  return result.filePaths[0];
});

// 读取目录文件列表
ipcMain.handle('read-folder', async (_e, folderPath) => {
  if (!folderPath || !fs.existsSync(folderPath)) {
    return { ok: false, error: '目录不存在', files: [] };
  }
  try {
    const entries = fs.readdirSync(folderPath, { withFileTypes: true });
    const files = entries
      .filter(d => d.isFile())
      .map(d => {
        const full = path.join(folderPath, d.name);
        let stat;
        try { stat = fs.statSync(full); } catch { return null; }
        return {
          name: d.name,
          path: full,
          type: path.extname(d.name).toLowerCase(),
          size: stat.size,
          mtime: stat.mtimeMs
        };
      })
      .filter(Boolean)
      .filter(f => ['.log', '.logx', '.zip'].includes(f.type))
      .sort((a, b) => b.mtime - a.mtime);
    return { ok: true, files };
  } catch (e) {
    return { ok: false, error: String(e), files: [] };
  }
});

// 读取日志内容（流式：避免一次性同步读阻塞主进程）
ipcMain.handle('read-log', async (_e, filePath) => {
  return new Promise((resolve) => {
    try {
      const stat = fs.statSync(filePath);
      const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 1 << 20 });
      const chunks = [];
      let lineCount = 0;
      let lastCharIsNewline = false;

      stream.on('data', (chunk) => {
        chunks.push(chunk);
        for (let i = 0; i < chunk.length; i++) {
          if (chunk.charCodeAt(i) === 10) lineCount++;
        }
        lastCharIsNewline = chunk.charCodeAt(chunk.length - 1) === 10;
      });
      stream.on('error', (err) => resolve({ ok: false, error: String(err) }));
      stream.on('end', () => {
        const content = chunks.join('');
        // 末尾不是换行的话，最后一行也算一行
        if (content.length > 0 && !lastCharIsNewline) lineCount++;
        resolve({ ok: true, content, lineCount, size: stat.size });
      });
    } catch (e) {
      resolve({ ok: false, error: String(e) });
    }
  });
});

// 压缩 .log -> .zip 并复制到剪贴板
ipcMain.handle('compress-log', async (_e, filePath) => {
  return new Promise((resolve) => {
    try {
      if (!fs.existsSync(filePath)) {
        return resolve({ ok: false, error: '文件不存在' });
      }
      const dir = path.dirname(filePath);
      const base = path.basename(filePath, path.extname(filePath));
      let zipPath = path.join(dir, base + '.zip');
      // 防止覆盖
      let i = 1;
      while (fs.existsSync(zipPath)) {
        zipPath = path.join(dir, `${base}(${i}).zip`);
        i++;
      }

      // 使用 PowerShell 的 Compress-Archive（Windows 内置）
      const psCmd = `Compress-Archive -LiteralPath "${filePath.replace(/"/g, '`"')}" -DestinationPath "${zipPath.replace(/"/g, '`"')}" -Force`;
      execFile('powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psCmd],
        { windowsHide: true },
        (err) => {
          if (err) {
            return resolve({ ok: false, error: err.message });
          }
          // 复制 zip 文件到剪贴板（Windows 资源管理器可粘贴文件）
          const psCopy = `Set-Clipboard -LiteralPath "${zipPath.replace(/"/g, '`"')}"`;
          execFile('powershell.exe',
            ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psCopy],
            { windowsHide: true },
            (err2) => {
              // 即使 Set-Clipboard 失败，也降级复制路径文本
              if (err2) {
                clipboard.writeText(zipPath);
                return resolve({ ok: true, zipPath, clipboardMode: 'text', warning: err2.message });
              }
              // 同时把路径写入文本剪贴板作为兜底
              return resolve({ ok: true, zipPath, clipboardMode: 'file' });
            }
          );
        }
      );
    } catch (e) {
      resolve({ ok: false, error: String(e) });
    }
  });
});

// 持久化目录管理
ipcMain.handle('dirs:list', () => loadDirs());
ipcMain.handle('dirs:add', (_e, dir) => {
  const dirs = loadDirs();
  if (!dirs.find(d => d.path === dir.path)) {
    dirs.push({ path: dir.path, label: dir.label || path.basename(dir.path) });
    saveDirs(dirs);
  }
  return dirs;
});
ipcMain.handle('dirs:remove', (_e, dirPath) => {
  let dirs = loadDirs();
  dirs = dirs.filter(d => d.path !== dirPath);
  saveDirs(dirs);
  return dirs;
});
ipcMain.handle('dirs:rename', (_e, dirPath, label) => {
  const dirs = loadDirs();
  const idx = dirs.findIndex(d => d.path === dirPath);
  if (idx >= 0) {
    dirs[idx].label = label;
    saveDirs(dirs);
  }
  return dirs;
});

ipcMain.handle('reveal', (_e, p) => { shell.showItemInFolder(p); });

// 关键词库
ipcMain.handle('kw:list', () => loadKeywords());
ipcMain.handle('kw:add', (_e, word) => {
  const w = String(word || '').trim();
  if (!w) return loadKeywords();
  const list = loadKeywords();
  if (!list.includes(w)) {
    list.push(w);
    saveKeywords(list);
  }
  return list;
});
ipcMain.handle('kw:remove', (_e, word) => {
  let list = loadKeywords();
  list = list.filter(w => w !== word);
  saveKeywords(list);
  return list;
});

// 解析 .logx -> .log（调用本地 LogDecryptor.exe，模拟拖拽：把文件路径作为 argv 传入）
ipcMain.handle('decrypt-logx', async (_e, logxPath) => {
  return new Promise((resolve) => {
    try {
      if (!fs.existsSync(DECRYPTOR_PATH)) {
        return resolve({ ok: false, error: `未找到解析工具：${DECRYPTOR_PATH}` });
      }
      if (!fs.existsSync(logxPath)) {
        return resolve({ ok: false, error: '.logx 文件不存在' });
      }
      const dir = path.dirname(logxPath);

      // 解析前快照：该目录下现有 .log 文件名集合
      const before = new Set(
        fs.readdirSync(dir)
          .filter(n => n.toLowerCase().endsWith('.log'))
      );

      // 拖拽到 exe 等价于：以文件路径作为 argv[1] 启动 exe
      const child = spawn(DECRYPTOR_PATH, [logxPath], {
        cwd: dir,
        windowsHide: true,
        stdio: 'ignore',
        detached: false
      });

      let timeoutHit = false;
      const killer = setTimeout(() => {
        timeoutHit = true;
        try { child.kill(); } catch {}
      }, 60_000);

      child.on('error', (err) => {
        clearTimeout(killer);
        resolve({ ok: false, error: '启动解析工具失败：' + err.message });
      });

      child.on('exit', (code) => {
        clearTimeout(killer);
        if (timeoutHit) {
          return resolve({ ok: false, error: '解析超时（60s）' });
        }

        // 解析后快照：找出新增的 .log
        let after = [];
        try {
          after = fs.readdirSync(dir).filter(n => n.toLowerCase().endsWith('.log'));
        } catch (e) {
          return resolve({ ok: false, error: '读取目录失败：' + e.message });
        }

        const newFiles = after
          .filter(n => !before.has(n))
          .map(n => path.join(dir, n));

        if (code !== 0 && newFiles.length === 0) {
          return resolve({ ok: false, error: `解析工具退出码 ${code}，未生成任何文件` });
        }

        resolve({ ok: true, exitCode: code, newFiles });
      });
    } catch (e) {
      resolve({ ok: false, error: String(e) });
    }
  });
});
