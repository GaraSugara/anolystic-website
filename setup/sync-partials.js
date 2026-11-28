// Menyalin header (menu) & footer bersama ke SEMUA halaman.
// Cara pakai (di folder "Website Anolystic"):  node setup/sync-partials.js
//
// Edit menu/footer hanya di setup/partials/header.html dan setup/partials/footer.html,
// lalu jalankan skrip ini. Halaman baru: tambahkan ke daftar PAGES di bawah.
// {{HOME}}      -> '' di beranda (link "#token"), 'index.html' di halaman lain ("index.html#token")
// {{HOME_LINK}} -> '#home' di beranda, 'index.html' di halaman lain
// data-page="x" -> diberi aria-current="page" di halaman x (penanda menu aktif)

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PAGES = [
    { file: 'index.html', page: 'index' },
    { file: 'koleksi-nft.html', page: 'koleksi-nft' },
    { file: 'verifikasi.html', page: 'verifikasi' },
    { file: 'voting.html', page: 'voting' },
    { file: 'mystic-streets.html', page: 'mystic-streets' },
];

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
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
    if (!html.includes('js/site.js')) {
        html = html.replace('</body>', '    <script src="js/site.js" defer></script>\n</body>');
    }

    if (html !== before) {
        fs.writeFileSync(path.join(ROOT, file), html);
        console.log('diperbarui:', file);
    } else {
        console.log('sudah sama:', file);
    }
}
