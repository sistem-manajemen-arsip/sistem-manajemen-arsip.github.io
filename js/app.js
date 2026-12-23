/* Antarmuka, pemilihan file, pembuatan ZIP, dan PWA. */
(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const state = {
    sources: { files: [], folders: [] },
    edits: { codes: {}, excluded: new Set(), moves: {} },
    open: new Set(),
    results: [],
    busy: false,
    seq: 0,
    dest: null,
  };
  const nextId = () => ++state.seq;

  /* ---------- util DOM (selalu textContent, aman dari nama file berisi HTML) ---------- */
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k in node) node[k] = v;
      else node.setAttribute(k, v);
    }
    node.append(...children.filter((c) => c !== null && c !== false && c !== undefined));
    return node;
  }
  const button = (text, onclick, cls = 'btn small', extra = {}) =>
    el('button', { type: 'button', class: cls, text, onclick, ...extra });

  function formatSize(bytes) {
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0, v = bytes;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return `${i ? v.toFixed(1) : v} ${units[i]}`;
  }

  function notify(message) {
    const n = $('#notice');
    n.textContent = message || '';
    n.hidden = !message;
    if (message) n.scrollIntoView({ block: 'nearest' });
  }

  /* ---------- sumber ---------- */
  const signature = (f, path) => `${path}|${f.size}|${f.lastModified}`;

  function addFiles(files) {
    const seen = new Set(state.sources.files.map((s) => signature(s.file, s.path)));
    let dup = 0;
    for (const file of files) {
      const sig = signature(file, file.name);
      if (seen.has(sig)) { dup++; continue; }
      seen.add(sig);
      const id = nextId();
      state.sources.files.push({ id, order: id, name: file.name, path: file.name, file });
    }
    if (dup) notify(`${dup} file duplikat (nama, ukuran, dan waktu ubah sama) tidak ditambahkan.`);
    sourcesChanged();
  }

  const folderSignature = (name, files, dirs) =>
    JSON.stringify([name, files.map((f) => signature(f.file, f.path)).sort(), dirs.slice().sort()]);

  /** entries: [{path, file}] ; dirs: ["Root", "Root/sub"] */
  function addFolder(name, entries, dirs) {
    const id = nextId();
    const allDirs = new Set(dirs);
    allDirs.add(name);
    for (const e of entries) {
      const parts = e.path.split('/');
      for (let i = 1; i < parts.length; i++) allDirs.add(parts.slice(0, i).join('/'));
    }
    const files = entries.map((e) => {
      const fid = nextId();
      return { id: fid, order: fid, name: e.file.name, path: e.path, file: e.file };
    });
    const folder = { id, order: id, name, files, dirs: [...allDirs] };
    const sig = folderSignature(name, files, folder.dirs);
    if (state.sources.folders.some((f) => folderSignature(f.name, f.files, f.dirs) === sig)) {
      notify(`Folder "${name}" sudah ada, tidak ditambahkan lagi.`);
      return;
    }
    state.sources.folders.push(folder);
    sourcesChanged();
  }

  /** Pecah folder induk: setiap subfolder tingkat pertama menjadi folder utama. */
  function splitFolder(folder) {
    const prefix = folder.name + '/';
    const subs = folder.dirs.filter((d) => d.startsWith(prefix) && !d.slice(prefix.length).includes('/'));
    const loose = folder.files.filter((f) => f.path.split('/').length === 2);
    state.sources.folders = state.sources.folders.filter((f) => f !== folder);
    subs.sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
    for (const dir of subs) {
      const name = dir.slice(prefix.length);
      addFolder(
        name,
        folder.files.filter((f) => f.path.startsWith(dir + '/')).map((f) => ({ file: f.file, path: f.path.slice(prefix.length) })),
        folder.dirs.filter((d) => d === dir || d.startsWith(dir + '/')).map((d) => d.slice(prefix.length)),
      );
    }
    for (const f of loose) state.sources.files.push({ ...f, path: f.name });
    if (loose.length) notify(`${loose.length} file yang langsung berada di "${folder.name}" dipindahkan ke daftar file lepas.`);
    sourcesChanged();
  }

  function sourcesChanged() {
    state.results = [];
    renderSources();
  }

  function renderSources() {
    const box = $('#sourceList');
    box.textContent = '';
    const { files, folders } = state.sources;
    if (!files.length && !folders.length) return;
    const total = files.length + folders.reduce((n, f) => n + f.files.length, 0);
    box.append(el('p', { class: 'msg', text: `${folders.length} folder, ${total} file dipilih.` }));
    const list = el('ul', { class: 'list' });
    for (const d of folders) {
      const hasSub = d.dirs.some((x) => x.split('/').length === 2);
      list.append(el('li', {},
        el('span', { class: 'name', text: `📁 ${d.name} (${d.files.length} file)` }),
        el('span', { class: 'row' },
          hasSub && button('Pecah per subfolder', () => splitFolder(d), 'btn small', { title: 'Jadikan setiap subfolder sebagai folder utama' }),
          button('Hapus', () => { state.sources.folders = folders.filter((x) => x !== d); sourcesChanged(); }, 'btn small', { 'aria-label': `Hapus folder ${d.name}` }))));
    }
    for (const f of files) {
      list.append(el('li', {},
        el('span', { class: 'name', text: `📄 ${f.name} (${formatSize(f.file.size)})` }),
        button('Hapus', () => { state.sources.files = state.sources.files.filter((x) => x !== f); sourcesChanged(); }, 'btn small', { 'aria-label': `Hapus file ${f.name}` })));
    }
    box.append(list);
  }

  /* ---------- membaca folder ---------- */
  async function readHandle(handle, prefix, out) {
    out.dirs.push(prefix);
    for await (const child of handle.values()) {
      const path = `${prefix}/${child.name}`;
      try {
        if (child.kind === 'file') out.files.push({ path, file: await child.getFile() });
        else await readHandle(child, path, out);
      } catch (e) { out.errors.push(path); }
    }
  }

  async function readEntry(entry, prefix, out) {
    if (entry.isFile) {
      try {
        const file = await new Promise((res, rej) => entry.file(res, rej));
        out.files.push({ path: prefix, file });
      } catch (e) { out.errors.push(prefix); }
      return;
    }
    out.dirs.push(prefix);
    const reader = entry.createReader();
    try {
      for (;;) { // readEntries memberi hasil bertahap
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const child of batch) await readEntry(child, `${prefix}/${child.name}`, out);
      }
    } catch (e) { out.errors.push(prefix); }
  }

  const reportUnreadable = (errors) => {
    if (errors.length) notify(`Tidak dapat dibaca:\n${errors.join('\n')}`);
  };

  async function pickFolder() {
    if (window.showDirectoryPicker) { // mendukung folder kosong
      try {
        const handle = await window.showDirectoryPicker();
        const out = { files: [], dirs: [], errors: [] };
        await readHandle(handle, handle.name, out);
        addFolder(handle.name, out.files, out.dirs);
        reportUnreadable(out.errors);
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }
    if ('webkitdirectory' in $('#folderInput')) $('#folderInput').click();
    else notify('Browser ini tidak mendukung pemilihan folder. Gunakan "Pilih file".');
  }

  async function handleDrop(event) {
    event.preventDefault();
    $('#dropzone').classList.remove('over');
    if (state.busy) return;
    // Entry harus diambil sebelum await pertama.
    const items = [...event.dataTransfer.items].filter((i) => i.kind === 'file');
    const entries = items.map((i) => ({ entry: i.webkitGetAsEntry && i.webkitGetAsEntry(), file: i.getAsFile() }));
    const loose = [], errors = [];
    for (const { entry, file } of entries) {
      if (entry && entry.isDirectory) {
        const out = { files: [], dirs: [], errors };
        await readEntry(entry, entry.name, out);
        addFolder(entry.name, out.files, out.dirs);
      } else if (file) loose.push(file);
    }
    if (loose.length) addFiles(loose);
    reportUnreadable(errors);
  }

  /* ---------- pengaturan ---------- */
  function settings() {
    const int = (id, min, fallback) => {
      const v = Math.floor(Number($(id).value));
      return $(id).value !== '' && Number.isSafeInteger(v) && v >= min ? v : fallback;
    };
    return {
      mode: $('input[name=mode]:checked').value,
      codeLength: int('#codeLength', 1, 3),
      start: int('#startNumber', 0, 1),
      sort: $('#sort').value,
      format: $('#format').value,
      digits: Number($('#digits').value),
      letterCase: $('#letterCase').value,
      separator: $('#separator').value === 'custom' ? $('#customSeparator').value : $('#separator').value,
      delimiterMode: $('#delimiterMode').value,
      customDelimiter: $('#customDelimiter').value,
    };
  }
  const plan = () => Core.buildPlan(state.sources, settings(), state.edits);

  const EXPLAIN = {
    individual: 'Setiap file akan menjadi satu arsip terpisah.',
    folder: 'Setiap folder utama akan menjadi satu arsip, lengkap dengan subfoldernya.',
    category: 'File dalam kelompok yang sama akan digabung menjadi satu arsip.',
  };
  const destText = () => state.dest ? `Hasil disimpan ke folder "${state.dest.name}".`
    : 'Belum memilih folder — hasil akan diunduh melalui browser.';

  function syncSettingsUi() {
    const s = settings();
    $('#customWrap').hidden = $('#delimiterMode').value !== 'custom';
    $('#customSepWrap').hidden = $('#separator').value !== 'custom';
    $('#modeExplain').textContent = EXPLAIN[s.mode];
    $('#rarNote').hidden = s.format !== 'rar';
    $('#destName').textContent = destText();
    $('#clearDest').hidden = !state.dest;
    const sample = { id: 0, order: 0, name: 'Administrasi.docx', path: 'Administrasi.docx' };
    const demo = Core.buildPlan({ files: [sample], folders: [] }, { ...s, mode: 'individual' },
      { codes: {}, excluded: new Set(), moves: {} }).items[0];
    $('#example').textContent = `Contoh: Administrasi.docx → ${demo.archiveName}. Ekstensi file asli tetap dipertahankan di dalam arsip.`;
  }

  async function pickDestination() {
    if (!window.showDirectoryPicker) return notify('Browser ini tidak dapat memilih folder tujuan. Hasil akan diunduh melalui browser.');
    try {
      state.dest = await window.showDirectoryPicker({ mode: 'readwrite' });
      notify('');
    } catch (e) {
      if (e.name !== 'AbortError') notify('Folder tidak dapat dipakai. Hasil akan diunduh melalui browser.');
    }
    syncSettingsUi();
  }

  function show(view) {
    for (const v of ['setup', 'preview', 'process']) $(`#view-${v}`).hidden = v !== view;
    window.scrollTo(0, 0);
  }

  /* ---------- preview ---------- */
  function setSetting(id, value) {
    $(id).value = value;
    syncSettingsUi();
    renderPreview();
  }

  function control(label, settingId, type) {
    const src = $(settingId);
    let input;
    if (src.tagName === 'SELECT') {
      input = src.cloneNode(true);
      input.removeAttribute('id');
    } else input = el('input', type === 'text' ? { type, maxLength: 10 } : { type, min: src.min, max: src.max });
    input.value = src.value;
    input.dataset.fkey = 'set' + settingId;
    input.addEventListener('change', () => setSetting(settingId, input.value));
    return el('label', { class: 'field' }, label, input);
  }

  function lazyDetails(key, title, build) {
    const d = el('details', {}, el('summary', { text: title, 'data-fkey': 'sum' + key }));
    let built = false;
    const fill = () => { if (!built && d.open) { built = true; d.append(build()); } };
    d.addEventListener('toggle', () => {
      if (d.open) state.open.add(key); else state.open.delete(key);
      fill();
    });
    d.open = state.open.has(key);
    fill();
    return d;
  }

  function moveSelect(file, current, p) {
    const sel = el('select', { 'aria-label': `Pindahkan ${file.name}`, 'data-fkey': 'mv' + file.id });
    sel.append(el('option', { value: '', text: current === null ? 'Pilih tindakan…' : 'Pindahkan…' }));
    p.categories.forEach((name, i) => {
      if (current === null || Core.categoryKey(name) !== current) sel.append(el('option', { value: 'c' + i, text: `Ke kategori: ${name}` }));
    });
    sel.append(
      el('option', { value: 'new', text: 'Ke kategori baru…' }),
      el('option', { value: 'solo', text: 'Arsipkan sendiri' }),
      el('option', { value: 'exclude', text: 'Kecualikan' }));
    if (state.edits.moves[file.id]) sel.append(el('option', { value: 'reset', text: 'Kembalikan ke deteksi otomatis' }));
    sel.addEventListener('change', () => {
      const v = sel.value;
      if (v === 'new') {
        const name = (prompt('Nama kategori baru:') || '').trim();
        if (name) state.edits.moves[file.id] = { type: 'cat', name };
      } else if (v === 'reset') delete state.edits.moves[file.id];
      else if (v === 'solo' || v === 'exclude') state.edits.moves[file.id] = { type: v };
      else if (v) state.edits.moves[file.id] = { type: 'cat', name: p.categories[Number(v.slice(1))] };
      renderPreview();
    });
    return sel;
  }

  function contents(item, p, mode) {
    const list = el('ul', { class: 'tree' });
    const rows = item.files.map((f) => ({ path: f.zipPath, file: f }))
      .concat(item.dirs.map((d) => ({ path: d + '/', file: null })));
    if (mode === 'folder') rows.sort((a, b) => a.path.localeCompare(b.path, 'id', { numeric: true }));
    for (const r of rows) {
      list.append(el('li', {},
        el('span', { class: 'name', text: `${r.file ? '📄' : '📁'} ${r.path}` }),
        r.file && mode === 'category' ? moveSelect(r.file, item.solo ? null : item.catKey, p) : null));
    }
    return list;
  }

  function renameCategory(item, value) {
    const name = value.trim();
    if (!name || name === item.sourceName) return renderPreview();
    for (const f of item.files) state.edits.moves[f.id] = { type: 'cat', name };
    delete state.edits.codes[item.key];
    if (state.edits.excluded.delete(item.key)) state.edits.excluded.add('cat:' + Core.categoryKey(name));
    renderPreview();
  }

  function itemCard(item, p, mode) {
    const card = el('article', { class: 'panel item' + (item.excluded ? ' excluded' : '') });
    card.append(el('div', { class: 'item-head' },
      el('span', { class: 'archive', text: item.excluded ? `Dilewati: ${item.sourceName}` : item.archiveName }),
      button(item.excluded ? 'Kembalikan' : 'Keluarkan', () => {
        if (!state.edits.excluded.delete(item.key)) state.edits.excluded.add(item.key);
        renderPreview();
      }, 'btn small', { 'data-fkey': 'ex' + item.key, 'aria-label': `${item.excluded ? 'Kembalikan' : 'Keluarkan'} ${item.sourceName}` })));

    const kind = mode === 'individual' || item.solo ? 'nama file' : mode === 'folder' ? 'nama folder' : 'nama kategori';
    card.append(el('div', { class: 'msg' },
      el('span', { class: 'name', text: `Nomor ${item.number || '—'} · Kode ${item.code || '(kosong)'} dari ${item.manualCode ? 'isian manual' : kind + ' "' + item.sourceName + '"'} · ${item.files.length} file · ${settings().format.toUpperCase()}` })));

    const grid = el('div', { class: 'grid' });
    const code = el('input', { type: 'text', value: item.code, maxLength: 100, 'data-fkey': 'code' + item.key });
    code.addEventListener('change', () => {
      if (code.value.trim()) state.edits.codes[item.key] = code.value;
      else delete state.edits.codes[item.key];
      renderPreview();
    });
    grid.append(el('label', { class: 'field' }, 'Kode', code));
    if (mode === 'category' && !item.solo) {
      const cat = el('input', { type: 'text', value: item.sourceName, 'data-fkey': 'cat' + item.key });
      cat.addEventListener('change', () => renameCategory(item, cat.value));
      grid.append(el('label', { class: 'field' }, 'Nama kategori', cat));
    }
    card.append(grid);
    if (item.solo) card.append(button('Batalkan arsip sendiri', () => { delete state.edits.moves[item.solo]; renderPreview(); }));

    for (const m of item.errors) card.append(el('p', { class: 'msg error', text: '⛔ ' + m }));
    for (const m of item.warnings) card.append(el('p', { class: 'msg warning', text: '⚠️ ' + m }));
    card.append(lazyDetails(item.key, mode === 'folder' ? 'Struktur folder' : 'Daftar file', () => contents(item, p, mode)));
    return card;
  }

  function filePanel(title, files, action) {
    return el('div', { class: 'panel unmatched' },
      el('h2', { text: title }),
      el('ul', { class: 'tree' }, ...files.map((f) => el('li', {}, el('span', { class: 'name', text: f.path }), action && action(f)))));
  }

  function renderPreview() {
    const root = $('#view-preview');
    const focusKey = document.activeElement && document.activeElement.dataset.fkey;
    const y = window.scrollY;
    const s = settings();
    const p = plan();
    root.textContent = '';

    const controls = el('div', { class: 'grid' },
      control('Urutkan file berdasarkan', '#sort'),
      control('Nomor urut dimulai dari', '#startNumber', 'number'),
      control('Jumlah digit nomor', '#digits'),
      control('Ambil huruf dari nama file', '#codeLength', 'number'),
      control('Format huruf', '#letterCase'),
      control('Pemisah nomor dan kode', '#separator'));
    if ($('#separator').value === 'custom') controls.append(control('Pemisah buatan sendiri', '#customSeparator', 'text'));
    controls.append(control('Pemisah kelompok pada nama file', '#delimiterMode'));
    if (s.delimiterMode === 'custom') controls.append(control('Pemisah kelompok buatan sendiri', '#customDelimiter', 'text'));
    const active = p.items.filter((i) => !i.excluded);
    const head = el('div', { class: 'panel' },
      el('h2', {}, el('span', { class: 'badge', text: '4' }), ` Periksa nama hasil (${active.length} arsip)`),
      el('p', { class: 'msg', text: `Format arsip: ${s.format.toUpperCase()}` }),
      el('p', { class: 'msg name', text: `Folder tujuan: ${state.dest ? state.dest.name : 'unduhan browser'}` }),
      controls);
    if (s.mode === 'category') {
      const shown = p.delimiter === ' ' ? 'spasi' : `"${p.delimiter || ''}"`;
      head.append(el('p', { class: 'msg', text: !p.detected ? `Pemisah kelompok: ${shown}.`
        : p.fallback ? `Pola tidak ditemukan, memakai garis bawah ${shown}.`
          : `Pemisah kelompok terdeteksi otomatis: ${shown}.` }));
      head.append(el('p', { class: 'msg', text: `Kategori: ${p.categories.join(', ') || '—'}` }));
    }
    root.append(head);

    if (p.unmatched.length) {
      const panel = filePanel(`Belum terkelompok (${p.unmatched.length})`, p.unmatched, (f) => moveSelect(f, null, p));
      const bulk = (type) => () => { for (const f of p.unmatched) state.edits.moves[f.id] = { type }; renderPreview(); };
      panel.append(el('div', { class: 'row' },
        button('Arsipkan semua sendiri-sendiri', bulk('solo')),
        button('Kecualikan semua', bulk('exclude'))));
      root.append(panel);
    }
    if (p.excludedFiles.length) {
      root.append(filePanel(`File dikecualikan (${p.excludedFiles.length})`, p.excludedFiles,
        (f) => button('Kembalikan', () => { delete state.edits.moves[f.id]; renderPreview(); })));
    }
    if (p.ignored.length) {
      root.append(filePanel(`Dilewati: ${p.ignored.length} file lepas (tidak termasuk Mode Folder)`, p.ignored));
    }
    for (const item of p.items) root.append(itemCard(item, p, s.mode));

    const bar = el('div', { class: 'sticky' });
    for (const b of p.blockers) bar.append(el('p', { class: 'msg error', text: '⛔ ' + b }));
    bar.append(el('div', { class: 'actions' },
      button('← Kembali ke pengaturan', () => show('setup'), 'btn'),
      button(`Konfirmasi & buat ${active.length} arsip`, runProcess, 'btn primary', { id: 'confirmBtn', disabled: p.blockers.length > 0 })));
    root.append(bar);

    window.scrollTo(0, y);
    if (focusKey) {
      const again = [...root.querySelectorAll('[data-fkey]')].find((n) => n.dataset.fkey === focusKey);
      if (again) again.focus({ preventScroll: true });
    }
  }

  /* ---------- pemrosesan ---------- */
  const STATUS = {
    waiting: '⏳ Menunggu', running: '🔄 Sedang diproses', success: '✅ Berhasil',
    failed: '❌ Gagal', skipped: '⏭️ Dilewati', prepared: '📦 Siap diproses skrip',
  };
  const PACKED = /\.(zip|rar|7z|gz|jpe?g|png|webp|gif|mp3|mp4|mov|mkv|docx|xlsx|pptx)$/i;

  // JSZip menyimpan waktu sebagai UTC, sedangkan format ZIP memakai waktu lokal.
  const zipDate = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000);

  async function makeZip(item, onPercent) {
    const zip = new JSZip();
    for (const dir of item.dirs) zip.file(dir + '/', null, { dir: true });
    for (const f of item.files) {
      let data;
      try { data = await f.file.arrayBuffer(); }
      catch (e) { throw new Error(`File "${f.path}" tidak dapat dibaca. Pilih ulang file tersebut.`); }
      zip.file(f.zipPath, data, {
        date: zipDate(f.file.lastModified), binary: true,
        compression: PACKED.test(f.name) ? 'STORE' : 'DEFLATE',
      });
    }
    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } },
      (meta) => onPercent(meta.percent));
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function renderProcess() {
    const root = $('#view-process');
    root.textContent = '';
    const count = (s) => state.results.filter((r) => r.status === s).length;
    const ok = count('success') + count('prepared'), failed = count('failed'), skipped = count('skipped');
    const total = state.results.length - skipped;
    const running = state.results.find((r) => r.status === 'running');

    const head = el('div', { class: 'panel' },
      el('h2', { text: state.busy ? 'Membuat arsip…' : 'Selesai' }),
      el('progress', { id: 'overall', max: total || 1, value: ok + failed, 'aria-label': 'Progres keseluruhan' }),
      el('p', { class: 'msg', role: 'status', text: `${state.rar ? 'Siap' : 'Berhasil'} ${ok} · Gagal ${failed} · Menunggu ${count('waiting')} · Dilewati ${skipped}` }),
      running ? el('p', { class: 'msg', id: 'current', text: `Sedang diproses: ${running.name}` }) : null);
    if (!state.busy && !state.rar) {
      head.append(el('div', { class: 'row' },
        button(`Unduh Semua (${ok})`, downloadAll, 'btn primary', { id: 'allBtn', disabled: !ok }),
        failed ? button('Coba lagi yang gagal', () => processQueue(state.results.filter((r) => r.status === 'failed')), 'btn') : null));
    }
    if (state.note) head.append(el('p', { class: 'msg name', text: state.note }));
    if (!state.busy && state.rar && state.rarBlob) {
      head.append(button('Unduh Siapkan_RAR.zip', () => download(state.rarBlob, 'Siapkan_RAR.zip'), 'btn primary', { id: 'rarBtn' }));
    }
    root.append(head);

    const failures = state.results.filter((r) => r.status === 'failed');
    if (!state.busy && failures.length) {
      root.append(el('div', { class: 'panel unmatched' }, el('h2', { text: 'Ringkasan kesalahan' }),
        ...failures.map((r) => el('p', { class: 'msg error', text: `${r.name}: ${r.error}` }))));
    }

    const list = el('ul', { class: 'list panel' });
    list.style.maxHeight = 'none';
    for (const r of state.results) {
      list.append(el('li', {},
        el('span', { class: 'name', text: r.blob ? `${r.name} (${formatSize(r.blob.size)})` : r.name }),
        el('span', { class: 'row' },
          el('span', { class: 'status ' + r.status, text: STATUS[r.status] }),
          r.blob ? button('Unduh', () => download(r.blob, r.name), 'btn small', { 'aria-label': `Unduh ${r.name}` }) : null)));
    }
    root.append(list);
    if (!state.busy) {
      root.append(el('div', { class: 'actions' },
        button('← Kembali ke preview', () => { renderPreview(); show('preview'); }, 'btn'),
        button('Mulai baru', reset, 'btn')));
    }
  }

  /* ---------- folder tujuan ---------- */
  async function exists(dir, name) {
    for (const get of ['getFileHandle', 'getDirectoryHandle']) {
      try { await dir[get](name); return true; }
      catch (e) { if (e.name === 'TypeMismatchError') return true; }
    }
    return false;
  }

  /** Tidak pernah menimpa: tambahkan (2), (3), ... bila nama sudah ada. */
  async function freeName(dir, name) {
    const dot = name.lastIndexOf('.');
    const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    let candidate = name;
    for (let i = 2; await exists(dir, candidate); i++) candidate = `${base} (${i})${ext}`;
    return candidate;
  }

  async function writeFile(dir, path, data) {
    const parts = path.split('/');
    const name = parts.pop();
    for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true });
    if (!name) return;
    const stream = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await stream.write(data);
    await stream.close();
  }

  async function processQueue(queue) {
    if (state.busy) return;
    state.busy = true;
    for (const r of queue) { r.status = 'waiting'; r.error = ''; }
    for (const r of queue) {
      r.status = 'running';
      renderProcess();
      await new Promise((res) => setTimeout(res, 0)); // beri waktu layar diperbarui
      try {
        r.blob = await makeZip(r.item, (pct) => {
          const c = $('#current');
          if (c) c.textContent = `Sedang diproses: ${r.name} (${Math.round(pct)}%)`;
        });
        if (state.dest) {
          try {
            const saved = await freeName(state.dest, r.item.archiveName);
            await writeFile(state.dest, saved, r.blob);
            r.name = saved;
          } catch (e) {
            throw new Error('Tidak dapat disimpan ke folder tujuan. Gunakan tombol Unduh.');
          }
        }
        r.status = 'success';
      } catch (e) {
        r.status = 'failed';
        r.error = e.message || 'Kesalahan tidak diketahui (kemungkinan memori tidak cukup).';
      }
    }
    state.busy = false;
    renderProcess();
  }

  /** RAR: siapkan file sumber dan skrip, bukan arsip .rar. */
  async function prepareRar() {
    state.busy = true;
    const ready = [], entries = [];
    for (const r of state.results.filter((x) => x.status === 'waiting')) {
      r.status = 'running';
      renderProcess();
      try {
        const n = ready.length + 1;
        const own = [{ path: `sumber/${n}/` }];
        for (const d of r.item.dirs) own.push({ path: `sumber/${n}/${d}/` });
        for (const f of r.item.files) {
          let data;
          try { data = await f.file.arrayBuffer(); }
          catch (e) { throw new Error(`File "${f.path}" tidak dapat dibaca. Pilih ulang file tersebut.`); }
          own.push({ path: `sumber/${n}/${f.zipPath}`, data, date: f.file.lastModified });
        }
        entries.push(...own);
        ready.push(r);
        r.status = 'prepared';
      } catch (e) {
        r.status = 'failed';
        r.error = e.message;
      }
    }
    if (ready.length) {
      entries.push({ path: 'Buat-RAR.bat', data: Core.rarScript(ready.map((r) => r.item.archiveName)), date: Date.now() });
      let saved = false;
      if (state.dest) {
        try {
          const name = await freeName(state.dest, 'Siapkan_RAR');
          const root = await state.dest.getDirectoryHandle(name, { create: true });
          for (const e of entries) await writeFile(root, e.path, e.data);
          state.note = `Tersimpan di ${state.dest.name}/${name}. Buka folder itu di Windows, lalu klik dua kali Buat-RAR.bat.`;
          saved = true;
        } catch (e) {
          state.note = 'Browser menolak menyimpan ke folder tujuan. Unduh paketnya lewat tombol di bawah.';
        }
      }
      if (!saved) {
        try {
          const zip = new JSZip();
          for (const e of entries) {
            if (e.path.endsWith('/')) zip.file(e.path, null, { dir: true });
            else zip.file(e.path, e.data, { date: zipDate(e.date) });
          }
          state.rarBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
          state.note = (state.note ? state.note + ' ' : '') + 'Ekstrak Siapkan_RAR.zip di Windows, lalu klik dua kali Buat-RAR.bat.';
        } catch (e) {
          for (const r of ready) { r.status = 'failed'; r.error = 'Paket RAR gagal disiapkan (memori tidak cukup).'; }
        }
      }
    }
    state.busy = false;
    renderProcess();
  }

  function runProcess() {
    const p = plan();
    if (p.blockers.length || state.busy) return;
    state.results = p.items.map((item) => ({
      item, name: item.excluded ? item.sourceName : item.archiveName,
      status: item.excluded ? 'skipped' : 'waiting', blob: null, error: '',
    }));
    state.rar = settings().format === 'rar';
    state.rarBlob = null;
    state.note = !state.rar && state.dest ? `Arsip disimpan ke folder "${state.dest.name}".` : '';
    show('process');
    if (state.rar) prepareRar();
    else processQueue(state.results.filter((r) => r.status === 'waiting'));
  }

  async function downloadAll() {
    const btn = $('#allBtn');
    btn.disabled = true;
    btn.textContent = 'Menyiapkan…';
    try {
      const zip = new JSZip();
      for (const r of state.results) {
        if (r.blob) zip.file(r.name, await r.blob.arrayBuffer(), { date: zipDate(Date.now()) });
      }
      download(await zip.generateAsync({ type: 'blob', compression: 'STORE' }), 'Hasil_Arsip.zip');
    } catch (e) {
      notify('Gagal membuat Hasil_Arsip.zip. Unduh arsip satu per satu.');
    }
    renderProcess();
  }

  function reset() {
    state.sources = { files: [], folders: [] };
    state.edits = { codes: {}, excluded: new Set(), moves: {} };
    state.open.clear();
    state.rarBlob = null;
    notify('');
    sourcesChanged();
    show('setup');
  }

  /* ---------- event ---------- */
  $('#pickFiles').addEventListener('click', () => $('#fileInput').click());
  $('#pickFolder').addEventListener('click', pickFolder);
  $('#fileInput').addEventListener('change', (e) => {
    notify('');
    addFiles([...e.target.files]);
    e.target.value = '';
  });
  $('#folderInput').addEventListener('change', (e) => {
    notify('');
    const roots = new Map();
    for (const file of e.target.files) {
      const path = file.webkitRelativePath || file.name;
      const name = path.split('/')[0];
      if (!roots.has(name)) roots.set(name, []);
      roots.get(name).push({ path, file });
    }
    if (!roots.size) notify('Folder kosong tidak dapat dibaca oleh browser ini. Coba seret folder ke area unggah.');
    for (const [name, entries] of roots) addFolder(name, entries, []);
    e.target.value = '';
  });

  const zone = $('#dropzone');
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', handleDrop);
  // Cegah browser membuka file yang dijatuhkan di luar area.
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  $('#view-setup').addEventListener('input', syncSettingsUi);
  $('#view-setup').addEventListener('change', syncSettingsUi);
  $('#pickDest').addEventListener('click', pickDestination);
  $('#clearDest').addEventListener('click', () => { state.dest = null; syncSettingsUi(); });
  $('#resetBtn').addEventListener('click', reset);
  $('#toPreview').addEventListener('click', () => {
    if (!state.sources.files.length && !state.sources.folders.length) return notify('Pilih minimal satu file atau folder.');
    notify('');
    renderPreview();
    show('preview');
  });
  window.addEventListener('beforeunload', (e) => {
    if (state.busy || state.results.some((r) => r.blob) || state.rarBlob) e.preventDefault();
  });

  /* ---------- PWA ---------- */
  let installPrompt = null;
  let offlineReady = false;
  const updateStatus = () => {
    $('#pwaStatus').textContent = !navigator.onLine ? '● Offline' : offlineReady ? '✓ Siap offline' : '○ Online';
  };
  window.addEventListener('online', updateStatus);
  window.addEventListener('offline', updateStatus);
  const LATER_KEY = 'pwa-install-later';
  const LATER_DAYS = 7;
  const card = $('#pwa-install-card');
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  // iPhone/iPad tidak punya prompt pasang otomatis. iPadOS mengaku sebagai Mac.
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  function postponed() {
    try { return Date.now() - Number(localStorage.getItem(LATER_KEY)) < LATER_DAYS * 86400000; }
    catch (e) { return false; }
  }
  function hideInstall() {
    card.hidden = true;
    $('#installBtn').hidden = true;
  }
  async function install() {
    if (!installPrompt) return;
    const prompt = installPrompt;
    installPrompt = null; // hanya bisa dipakai sekali
    hideInstall();
    await prompt.prompt();
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e;
    $('#installBtn').hidden = false;
    card.hidden = postponed();
  });
  window.addEventListener('appinstalled', hideInstall);
  $('#installBtn').addEventListener('click', install);
  $('#btn-install-pwa').addEventListener('click', install);
  $('#btn-install-later').addEventListener('click', () => {
    card.hidden = true;
    try { localStorage.setItem(LATER_KEY, String(Date.now())); } catch (e) { /* mode privat */ }
  });
  if (isIos && !standalone && !postponed()) {
    $('#pwa-install-text').textContent = 'Di Safari, ketuk tombol Bagikan, lalu pilih "Tambahkan ke Layar Utama".';
    $('#btn-install-pwa').hidden = true;
    card.hidden = false;
  }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    navigator.serviceWorker.ready.then(() => { offlineReady = true; updateStatus(); });
  }

  updateStatus();
  syncSettingsUi();
})();
