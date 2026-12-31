// Menyalin header (menu) & footer bersama ke SEMUA halaman.
// Cara pakai (di folder "Website Anolystic"):  node setup/sync-partials.js
//
// Edit menu/footer hanya di setup/partials/header.html dan setup/partials/footer.html,
// lalu jalankan skrip ini. Halaman baru: tambahkan ke daftar PAGES di bawah.
// {{HOME}}      -> '' di beranda (link "#token"), 'index.html' di halaman lain ("index.html#token")
// {{HOME_LINK}} -> '#home' di beranda, 'index.html' di halaman lain
// data-page="x" -> diberi aria-current="page" di halaman x (penanda menu aktif)
//
// Skrip ini juga memberi NOMOR VERSI pada css/style.css dan js/site.js di semua halaman
// (contoh: css/style.css?v=1a2b3c4d). Nomornya berubah otomatis kalau isi file berubah,
// jadi browser pengunjung pasti mengambil CSS/JS baru (tidak memakai cache lama).
// WAJIB dijalankan lagi setiap kali css/style.css atau js/site.js berubah.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const PAGES = [
    { file: 'index.html', page: 'index' },
    { file: 'koleksi-nft.html', page: 'koleksi-nft' },
    { file: 'verifikasi.html', page: 'verifikasi' },
    { file: 'voting.html', page: 'voting' },
    { file: 'mystic-streets.html', page: 'mystic-streets' },
    { file: 'gang.html', page: 'gang' },
    // Halaman PO Limited (semua menandai menu "PO" sebagai aktif)
    { file: 'po.html', page: 'po' },
    { file: 'po-drop.html', page: 'po' },
    { file: 'po-akun.html', page: 'po' },
    { file: 'po-pesanan.html', page: 'po' },
    { file: 'po-bayar.html', page: 'po' },
    { file: 'po-admin.html', page: 'po' },
    { file: 'po-syarat.html', page: 'po' },
];

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const version = (p) => crypto.createHash('md5').update(fs.readFileSync(path.join(ROOT, p))).digest('hex').slice(0, 8);
const CSS_V = version('css/style.css');
const JS_V = version('js/site.js');
// Skrip lain yang juga diberi nomor versi bila dipakai sebuah halaman (halaman PO)
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const OTHER_JS = ['js/po.js', 'js/po-admin.js', 'js/vendor/supabase.js']
    .map((f) => ({ f, v: version(f), re: new RegExp(`src="${escapeRe(f)}(?:\\?v=[0-9a-f]+)?"`, 'g') }));
const partials = { header: read('setup/partials/header.html'), footer: read('setup/partials/footer.html') };
const legacy = {
    header: /[ \t]*(?:<!-- Navigation -->\s*)?<nav\b[\s\S]*?<\/nav>/,
    footer: /[ \t]*(?:<!-- Footer -->\s*)?<footer\b[\s\S]*?<\/footer>/,
};

function render(tpl, page) {
    const home = page === 'index';
    return tpl
        .replace(/\{\{HOME\}\}/g, home ? '' : 'index.html')
        .replace(/\{\{HOME_LINK\}\}/g, home ? '#home' : 'index.html')
        .replace(new RegExp(`data-page="${page}"`, 'g'), `data-page="${page}" aria-current="page"`)
        .replace(/\s+$/, '');
}

function putBlock(html, name, content, file) {
    const block = `    <!-- PARTIAL:${name} | jangan edit di sini: edit setup/partials/${name}.html lalu jalankan node setup/sync-partials.js -->\n`
        + `${content}\n    <!-- /PARTIAL:${name} -->`;
    const marked = new RegExp(`[ \\t]*<!-- PARTIAL:${name}\\b[\\s\\S]*?<!-- /PARTIAL:${name} -->`);
    if (marked.test(html)) return html.replace(marked, () => block);
    if (legacy[name].test(html)) return html.replace(legacy[name], () => block);
    throw new Error(`${file}: tidak menemukan ${name} untuk diganti`);
}

for (const { file, page } of PAGES) {
    let html = read(file);
    const before = html;
    html = putBlock(html, 'header', render(partials.header, page), file);
    html = putBlock(html, 'footer', render(partials.footer, page), file);

    // <main id="main"> untuk skip link (sekali saja)
    if (!/<main\b/.test(html)) {
        html = html.replace('<!-- /PARTIAL:header -->', '<!-- /PARTIAL:header -->\n\n    <main id="main">');
        html = html.replace(/([ \t]*<!-- PARTIAL:footer\b)/, '    </main>\n\n$1');
    }
    // Skrip bersama (sekali saja)
    if (!/<script\b[^>]*\bsrc="js\/site\.js/.test(html)) {
        html = html.replace('</body>', '    <script src="js/site.js" defer></script>\n</body>');
    }
    // Nomor versi (anti-cache) untuk CSS & JS bersama
    html = html
        .replace(/href="css\/style\.css(?:\?v=[0-9a-f]+)?"/g, `href="css/style.css?v=${CSS_V}"`)
        .replace(/src="js\/site\.js(?:\?v=[0-9a-f]+)?"/g, `src="js/site.js?v=${JS_V}"`);
    for (const js of OTHER_JS) html = html.replace(js.re, `src="${js.f}?v=${js.v}"`);

    if (html !== before) {
        fs.writeFileSync(path.join(ROOT, file), html);
        console.log('diperbarui:', file);
    } else {
        console.log('sudah sama:', file);
    }
}
