/* Anolystic: skrip bersama semua halaman.
   - Menu HP (aria-expanded, tombol Esc, fokus kembali ke tombol)
   - Bar kemajuan baca di bawah header
   - Animasi muncul saat discroll (.reveal), mati otomatis jika pengguna memilih "kurangi gerak"
   - Tombol salin: <button data-copy="teks" data-copy-status="id-elemen-status">
   - Tombol WhatsApp melayang (.fab-wa) disembunyikan selama hero ([data-hero]) terlihat */
(function () {
    'use strict';

    var root = document.documentElement;
    var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    /* ── Menu HP ── */
    var menuBtn = document.getElementById('mobile-menu-btn');
    var menu = document.getElementById('mobile-menu');
    if (menuBtn && menu) {
        var icon = menuBtn.querySelector('use');
        var setMenu = function (open, returnFocus) {
            menu.hidden = !open;
            menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
            menuBtn.setAttribute('aria-label', open ? 'Tutup menu' : 'Buka menu');
            if (icon) icon.setAttribute('href', open ? '#i-x' : '#i-menu');
            if (!open && returnFocus) menuBtn.focus();
        };
        menuBtn.addEventListener('click', function () { setMenu(menu.hidden); });
        menu.addEventListener('click', function (e) { if (e.target.closest('a')) setMenu(false); });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && !menu.hidden) setMenu(false, true);
        });
        if (window.matchMedia) {
            var desktop = window.matchMedia('(min-width: 1024px)');
            var onChange = function (m) { if (m.matches) setMenu(false); };
            if (desktop.addEventListener) desktop.addEventListener('change', onChange);
            else if (desktop.addListener) desktop.addListener(onChange);
        }
    }

    /* ── Bar kemajuan baca ── */
    var bar = document.querySelector('.scroll-progress > span');
    if (bar) {
        var ticking = false;
        var paint = function () {
            var max = root.scrollHeight - window.innerHeight;
            var p = max > 0 ? Math.min(window.scrollY / max, 1) : 0;
            bar.style.transform = 'scaleX(' + p.toFixed(4) + ')';
            ticking = false;
        };
        window.addEventListener('scroll', function () {
            if (!ticking) { ticking = true; window.requestAnimationFrame(paint); }
        }, { passive: true });
        window.addEventListener('resize', paint, { passive: true });
        paint();
    }

    /* ── Animasi muncul ──
       Dicek dari posisi elemen setiap kali digulir (bukan IntersectionObserver, yang terbukti
       kadang tidak melapor). Elemen yang sudah masuk layar ATAU sudah terlewati (misal lompat
       lewat menu) langsung ditampilkan, jadi tidak mungkin ada bagian yang tetap kosong. */
    var pending = Array.prototype.slice.call(document.querySelectorAll('.reveal'));
    if (pending.length && !reduceMotion && window.requestAnimationFrame) {
        root.classList.add('reveal-ready');
        var queued = false;
        var check = function () {
            queued = false;
            var limit = window.innerHeight * 0.92;
            var show = [];
            pending = pending.filter(function (el) {             // baca posisi dulu...
                if (el.getBoundingClientRect().top < limit) { show.push(el); return false; }
                return true;
            });
            show.forEach(function (el) { el.classList.add('is-in'); }); // ...baru ubah class
            if (!pending.length) {
                window.removeEventListener('scroll', schedule);
                window.removeEventListener('resize', schedule);
            }
        };
        var schedule = function () {
            if (!queued) { queued = true; window.requestAnimationFrame(check); }
        };
        window.addEventListener('scroll', schedule, { passive: true });
        window.addEventListener('resize', schedule, { passive: true });
        window.addEventListener('load', schedule);
        check();
    }

    /* ── Tombol salin ── */
    var fallbackCopy = function (text) {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
        document.body.removeChild(ta);
        return ok;
    };
    document.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-copy]');
        if (!btn) return;
        var text = btn.getAttribute('data-copy');
        var label = btn.querySelector('[data-copy-label]');
        var status = document.getElementById(btn.getAttribute('data-copy-status') || '');
        var done = function (ok) {
            if (label) {
                if (!label.dataset.original) label.dataset.original = label.textContent;
                label.textContent = ok ? 'Tersalin' : 'Gagal';
                clearTimeout(btn._copyTimer);
                btn._copyTimer = setTimeout(function () { label.textContent = label.dataset.original; }, 2200);
            }
            if (status) status.textContent = ok ? 'Alamat tersalin ke clipboard.' : 'Gagal menyalin otomatis. Salin manual dari kotak alamat.';
        };
        if (navigator.clipboard && window.isSecureContext) {
            navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fallbackCopy(text)); });
        } else {
            done(fallbackCopy(text));
        }
    });

    /* ── PO Limited ──
       Alamat database PO. Kunci ini kunci "anon/publishable" yang memang dibuat untuk browser:
       data pembeli dijaga Row Level Security di database, bukan oleh kerahasiaan kunci ini.
       Dipakai juga oleh js/po.js. Menu "PO" ([data-po-link]) hanya muncul saat ada drop yang
       tampil publik (Segera hadir s/d Pengiriman), atau saat sedang membuka halaman PO. */
    var PO = window.ANOLYSTIC_PO = {
        url: 'https://zkgjpenyhpcbfsaiglkl.supabase.co',
        key: 'sb_publishable_MDliVbKMXgsuwwTjd1b3gA_67U9_SNt'
    };
    var poLinks = document.querySelectorAll('[data-po-link]');
    var showPo = function () { for (var i = 0; i < poLinks.length; i++) poLinks[i].hidden = false; };
    if (poLinks.length) {
        var cached = null;
        try { cached = JSON.parse(sessionStorage.getItem('anol-po-live') || 'null'); } catch (err) { cached = null; }
        if (document.body.hasAttribute('data-po')) {
            showPo();
        } else if (cached && Date.now() - cached.t < 5 * 60 * 1000) {
            if (cached.live) showPo();
        } else if (PO.key !== 'BELUM_DIISI' && window.fetch) {
            fetch(PO.url + '/rest/v1/po_drops?select=id&phase=in.(announce,open,production,settlement,shipping)&limit=1', { headers: { apikey: PO.key } })
                .then(function (r) { return r.ok ? r.json() : []; })
                .then(function (rows) {
                    var live = Array.isArray(rows) && rows.length > 0;
                    try { sessionStorage.setItem('anol-po-live', JSON.stringify({ t: Date.now(), live: live })); } catch (err) { /* mode privat */ }
                    if (live) showPo();
                })
                .catch(function () { /* database tidak bisa dihubungi: menu PO tetap tersembunyi */ });
        }
    }

    /* ── Tombol WhatsApp melayang ── */
    var fab = document.querySelector('.fab-wa');
    var hero = document.querySelector('[data-hero]');
    if (fab && hero && 'IntersectionObserver' in window) {
        new IntersectionObserver(function (entries) {
            fab.setAttribute('data-hidden', entries[0].isIntersecting ? 'true' : 'false');
        }).observe(hero);
    }
})();
