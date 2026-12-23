/* Logika inti: tanpa DOM, agar mudah diuji. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MIN_PAD = 3;
  const DELIMITERS = ['_', '-', ' ', '.', '#', '~', '+'];
  const collator = new Intl.Collator('id', { numeric: true, sensitivity: 'base' });

  /** Nama file tanpa ekstensi. ".env" dianggap tidak berekstensi. */
  function stem(name) {
    const i = name.lastIndexOf('.');
    return i > 0 ? name.slice(0, i) : name;
  }

  /** Hanya huruf yang diambil: "PT. Maju" (3) -> "PTM". */
  function makeCode(source, length, upper) {
    const letters = Array.from(String(source).normalize('NFC').match(/\p{L}/gu) || []);
    const code = letters.slice(0, Math.max(1, length)).join('');
    return upper ? code.toLocaleUpperCase('id') : code;
  }

  function applyCase(code, letterCase) {
    if (letterCase === 'lower') return code.toLocaleLowerCase('id');
    return letterCase === 'asis' ? code : code.toLocaleUpperCase('id');
  }

  /** Buang karakter yang tidak sah dalam nama file. */
  function cleanCode(code) {
    return String(code).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().replace(/^\.+|\.+$/g, '');
  }

  /** Digit pilihan pengguna, otomatis diperlebar bila nomor terakhir lebih panjang. */
  function padWidth(start, count, digits) {
    return Math.max(digits || MIN_PAD, String(start + Math.max(0, count - 1)).length);
  }

  const cleanSeparator = (s) => String(s).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '');

  function splitCategory(fileName, delimiter) {
    if (!delimiter) return null;
    const s = stem(fileName);
    const i = s.indexOf(delimiter);
    if (i <= 0) return null;
    const name = s.slice(0, i).trim();
    return name || null;
  }

  const categoryKey = (name) => name.trim().normalize('NFC').toLocaleLowerCase('id');

  /**
   * Pilih pemisah yang mengelompokkan file terbanyak (kelompok >= 2 anggota).
   * Seri: yang cocok dengan file terbanyak, lalu urutan DELIMITERS ("_" dulu).
   */
  function detectDelimiter(names) {
    let best = { delimiter: '_', grouped: 0, matched: 0, fallback: true };
    for (const d of DELIMITERS) {
      const counts = new Map();
      for (const n of names) {
        const c = splitCategory(n, d);
        if (c) counts.set(categoryKey(c), (counts.get(categoryKey(c)) || 0) + 1);
      }
      let grouped = 0, matched = 0;
      for (const v of counts.values()) {
        matched += v;
        if (v > 1) grouped += v;
      }
      if (grouped > best.grouped || (grouped === best.grouped && matched > best.matched)) {
        best = { delimiter: d, grouped, matched, fallback: false };
      }
    }
    return best;
  }

  function sortItems(items, mode) {
    const list = items.slice();
    const byName = (a, b) => collator.compare(a.sourceName, b.sourceName) || a.order - b.order;
    const num = (s) => {
      const m = s.match(/\d+/);
      return m ? Number(m[0]) : null;
    };
    const byNumber = (dir) => (a, b) => {
      const x = num(a.sourceName), y = num(b.sourceName);
      if (x === null && y === null) return byName(a, b);
      if (x === null) return 1; // tanpa nomor selalu di akhir
      if (y === null) return -1;
      return (x - y) * dir || byName(a, b);
    };
    if (mode === 'az') list.sort(byName);
    else if (mode === 'za') list.sort((a, b) => byName(b, a));
    else if (mode === 'numasc') list.sort(byNumber(1));
    else if (mode === 'numdesc') list.sort(byNumber(-1));
    else list.sort((a, b) => a.order - b.order);
    return list;
  }

  /**
   * sources : { files: [{id,name,path,order,file}], folders: [{id,name,order,files,dirs}] }
   * settings: { mode, codeLength, start, sort, upper, format, delimiterMode, customDelimiter }
   * edits   : { codes:{itemKey:code}, excluded:Set<itemKey>, moves:{fileId:{type,name}} }
   */
  function buildPlan(sources, settings, edits) {
    const { mode } = settings;
    const ext = settings.format || 'zip';
    const allFiles = sources.files
      .concat(...sources.folders.map((f) => f.files))
      .sort((a, b) => a.order - b.order);

    const plan = {
      items: [], unmatched: [], excludedFiles: [], ignored: [], blockers: [],
      delimiter: null, detected: false, fallback: false, categories: [],
    };
    let raw = [];

    if (mode === 'individual') {
      raw = allFiles.map((f) => ({
        key: 'file:' + f.id, sourceName: stem(f.name), sourceLabel: f.path,
        files: [{ ...f, zipPath: f.name }], dirs: [], order: f.order,
      }));
    } else if (mode === 'folder') {
      raw = sources.folders.map((d) => ({
        key: 'folder:' + d.id, folderId: d.id, sourceName: d.name, sourceLabel: d.name,
        files: d.files.map((f) => ({ ...f, zipPath: f.path })),
        dirs: d.dirs.slice(), order: d.order,
      }));
      plan.ignored = sources.files.slice();
    } else {
      let delimiter;
      if (settings.delimiterMode === 'auto') {
        const found = detectDelimiter(allFiles.map((f) => f.name));
        delimiter = found.delimiter;
        plan.detected = true;
        plan.fallback = found.fallback;
      } else if (settings.delimiterMode === 'custom') {
        delimiter = settings.customDelimiter;
        if (!delimiter) plan.blockers.push('Delimiter khusus masih kosong.');
      } else {
        delimiter = settings.delimiterMode;
      }
      plan.delimiter = delimiter;

      const groups = new Map();
      const addTo = (name, f) => {
        const k = categoryKey(name);
        if (!groups.has(k)) {
          groups.set(k, {
            key: 'cat:' + k, catKey: k, sourceName: name, sourceLabel: name,
            files: [], dirs: [], order: f.order,
          });
        }
        const g = groups.get(k);
        g.files.push({ ...f, zipPath: f.name });
        g.order = Math.min(g.order, f.order);
      };
      for (const f of allFiles) {
        const move = edits.moves[f.id];
        if (move && move.type === 'exclude') plan.excludedFiles.push(f);
        else if (move && move.type === 'solo') {
          raw.push({
            key: 'solo:' + f.id, solo: f.id, sourceName: stem(f.name), sourceLabel: f.path,
            files: [{ ...f, zipPath: f.name }], dirs: [], order: f.order,
          });
        } else if (move && move.type === 'cat') addTo(move.name, f);
        else {
          const c = splitCategory(f.name, delimiter);
          if (c) addTo(c, f);
          else plan.unmatched.push(f);
        }
      }
      plan.categories = [...groups.values()].map((g) => g.sourceName);
      raw = [...groups.values(), ...raw];
    }

    const sorted = sortItems(raw, settings.sort);
    const active = sorted.filter((i) => !edits.excluded.has(i.key));
    const width = padWidth(settings.start, active.length, settings.digits);
    const separator = cleanSeparator(settings.separator === undefined ? '-' : settings.separator);
    let n = settings.start;
    const used = new Map();

    for (const item of sorted) {
      item.excluded = edits.excluded.has(item.key);
      const manual = edits.codes[item.key];
      item.manualCode = manual !== undefined;
      item.code = item.manualCode ? cleanCode(manual) : cleanCode(applyCase(makeCode(item.sourceName, settings.codeLength, false), settings.letterCase));
      item.errors = [];
      item.warnings = [];
      if (item.excluded) {
        item.number = null;
        item.archiveName = null;
        continue;
      }
      item.number = String(n++).padStart(width, '0');
      if (!item.code) item.errors.push('Kode kosong. Isi kode secara manual atau lewati item ini.');
      item.archiveName = `${item.number}${separator}${item.code || '???'}.${ext}`;

      const lower = item.archiveName.toLocaleLowerCase('id');
      if (used.has(lower)) item.errors.push('Nama arsip bentrok dengan item lain.');
      used.set(lower, true);

      const paths = new Set();
      const clashes = new Set();
      for (const f of item.files) {
        if (paths.has(f.zipPath)) clashes.add(f.zipPath);
        paths.add(f.zipPath);
      }
      if (clashes.size) {
        item.errors.push(`Nama file ganda di dalam arsip: ${[...clashes].join(', ')}. Pindahkan atau kecualikan salah satunya.`);
      }
      if (!item.files.length) item.warnings.push('Folder kosong: arsip hanya berisi struktur folder.');
    }
    plan.items = sorted;

    if (mode === 'folder' && active.length) {
      const names = new Map();
      for (const i of active) {
        const k = categoryKey(i.sourceName);
        if (names.has(k)) i.warnings.push('Ada folder lain dengan nama yang sama. Periksa isinya.');
        names.set(k, true);
      }
    }
    if (!active.length) plan.blockers.push(mode === 'folder' && !sources.folders.length
      ? 'Mode Folder memerlukan minimal satu folder.'
      : 'Tidak ada item yang akan diarsipkan.');
    if (plan.unmatched.length) plan.blockers.push(`${plan.unmatched.length} file belum terkelompok. Tentukan tindakannya.`);
    const bad = active.filter((i) => i.errors.length).length;
    if (bad) plan.blockers.push(`${bad} item memiliki kesalahan yang harus diperbaiki.`);
    return plan;
  }

  /**
   * Skrip Windows. Folder sumber bernomor (sumber\\1, sumber\\2, ...) sehingga hanya
   * nama arsip yang berasal dari pengguna; di dalam tanda kutip cukup "%" yang di-escape.
   */
  function rarScript(names) {
    const lines = [
      '@echo off', 'chcp 65001 >nul', 'setlocal DisableDelayedExpansion',
      'set "RAR=%ProgramFiles%\\WinRAR\\Rar.exe"',
      'if not exist "%RAR%" set "RAR=%ProgramFiles(x86)%\\WinRAR\\Rar.exe"',
      'if not exist "%RAR%" goto tanpawinrar',
      'set /a OK=0', 'set /a GAGAL=0',
    ];
    names.forEach((name, i) => {
      const n = i + 1;
      const out = `"%~dp0${cleanSeparator(name).replace(/%/g, '%%')}"`;
      lines.push(
        `:item${n}`,
        `if exist ${out} goto gagal${n}`,
        `pushd "%~dp0sumber\\${n}"`,
        `if errorlevel 1 goto gagal${n}`,
        `"%RAR%" a -r -idq ${out} *`,
        `if errorlevel 1 goto rusak${n}`,
        'popd', 'set /a OK+=1', `goto item${n + 1}`,
        `:rusak${n}`, 'popd',
        `:gagal${n}`, `echo Arsip nomor urut ${n} GAGAL atau sudah ada.`, 'set /a GAGAL+=1',
      );
    });
    lines.push(
      `:item${names.length + 1}`, 'echo.', 'echo Selesai. Berhasil: %OK%  Gagal: %GAGAL%', 'pause', 'exit /b',
      ':tanpawinrar', 'echo WinRAR tidak ditemukan. Pasang WinRAR, lalu jalankan skrip ini lagi.', 'pause', 'exit /b 1', '');
    return lines.join('\r\n');
  }

  return { rarScript, applyCase, MIN_PAD, stem, makeCode, cleanCode, padWidth, splitCategory, categoryKey, detectDelimiter, sortItems, buildPlan };
});
