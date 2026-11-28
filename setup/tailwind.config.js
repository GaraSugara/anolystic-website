// Konfigurasi Tailwind untuk membuat css/style.css (lihat PANDUAN_WEBSITE.txt)
// Warna di sini = token design system Anolystic. Pakai nama token, jangan kode hex langsung di HTML.
module.exports = {
    content: ['./*.html', './js/*.js'],
    theme: {
        extend: {
            colors: {
                'anol-black': '#0a0a0a',     // latar utama (ink)
                'anol-dark': '#141414',      // permukaan / kartu
                'anol-gray': '#1f1f1f',      // permukaan naik / garis tebal
                'anol-line': '#2e2e2e',      // garis pemisah tipis (dekoratif)
                'anol-muted': '#a3a3a3',     // teks sekunder di latar gelap (7.8:1)
                'anol-red': '#dc2626',       // merah brand: latar, teks besar
                'anol-red-light': '#ef4444', // teks merah kecil di latar gelap (5.3:1)
                'anol-red-deep': '#b91c1c',  // merah di latar kertas (5.6:1), hover
                'anol-paper': '#f2efe8',     // latar "kertas poster"
                'anol-stone': '#57534e',     // teks sekunder di latar kertas (6.6:1)
            },
            fontFamily: {
                'sans': ['Inter', 'sans-serif'],
                'display': ['"Dela Gothic One"', 'Inter', 'sans-serif'],
                'jp': ['"Noto Sans JP"', 'sans-serif'],
            }
        }
    }
}
