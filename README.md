# Arsip & Penamaan File (PWA)

HTML, CSS, dan JavaScript murni. Tanpa proses build, tanpa server backend.

## Menjalankan
- **Di komputer:** `python -m http.server 8000` di folder ini, lalu buka http://localhost:8000
- **Online:** unggah seluruh isi folder ke hosting statis ber-HTTPS (GitHub Pages, Netlify, dan sejenisnya).

Membuka `index.html` langsung (file://) bisa dipakai untuk mencoba, tetapi pemasangan PWA dan mode offline
memerlukan localhost atau HTTPS. Setelah mengubah file, naikkan `VERSION` di `sw.js`.

## Keputusan yang dipakai (melengkapi PRD)
1. Digit nomor bisa dipilih (awal: 3 digit, `001`).
2. Delimiter awal "Otomatis", dengan `_` sebagai cadangan.
3. Kode hanya mengambil huruf: `PT. Maju` menjadi `PTM`.
4. ZIP dibuat langsung. RAR lewat `Buat-RAR.bat`: ekstrak paketnya di Windows yang sudah terpasang
   WinRAR, lalu klik dua kali skrip tersebut.
   Folder tujuan bisa dipilih di Chrome/Edge; arsip yang sudah ada tidak ditimpa.
5. Folder ditambahkan satu per satu, atau diseret sekaligus di desktop. Folder induk dapat dipecah
   lewat tombol "Pecah per subfolder".

## Batasan
- Semua diproses di memori browser, jadi batch sangat besar (ratusan MB ke atas) bisa gagal, terutama di ponsel.
- Folder kosong hanya terbaca lewat drag-and-drop atau browser yang mendukung pemilih folder modern (Chrome/Edge desktop).
- Pemilihan folder di ponsel bergantung pada browser.

## Struktur
`index.html`, `css/style.css`, `js/core.js` (aturan penamaan dan pengelompokan), `js/app.js` (antarmuka),
`js/jszip.min.js` (JSZip, lisensi di `js/jszip-LICENSE.md`), `sw.js`, `manifest.webmanifest`, `icons/`.
