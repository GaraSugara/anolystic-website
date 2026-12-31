/* Anolystic PO Limited: logika halaman PO (po.html, po-drop.html, po-akun.html, po-pesanan.html, po-bayar.html).
   Halaman admin memakai js/po-admin.js (dimuat setelah file ini, memakai window.AnolPO).

   Cara kerja: situs ini statis (GitHub Pages), jadi browser memanggil database Supabase langsung
   dengan kunci anon publik (alamat & kunci di js/site.js → window.ANOLYSTIC_PO).
   Aturan uang TIDAK ada di file ini: semua perubahan data lewat fungsi RPC di database
   (migrasi 0003_po_limited.sql + 0004_po_anolystic_site.sql di repo Nabung HP) yang memvalidasi ulang.
   Fungsi aturan di sini hanya untuk memilih tombol yang ditampilkan.

   Bagian halaman dipilih lewat <body data-po="list|drop|akun|pesanan|bayar|admin">. */
(function () {
    'use strict';

    var PAGE = document.body.getAttribute('data-po');
    var HASH = new URLSearchParams(location.hash.slice(1)); // dibaca sebelum supabase-js menghapusnya dari URL
    var CFG = window.ANOLYSTIC_PO || {};
    var READY = !!(CFG.url && CFG.key && CFG.key !== 'BELUM_DIISI' && window.supabase);
    var sb = READY ? window.supabase.createClient(CFG.url, CFG.key, {
        auth: { flowType: 'implicit', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'anolystic-po-auth' }
    }) : null;

    /* ── Data tetap ─────────────────────────────────────────── */
    // Rekening khusus PO (Kantong Bank Jago), terpisah dari dana operasional. Isi `holder` persis seperti
    // nama penerima yang muncul saat transfer ke kantong ini; kosong = tidak ditampilkan.
    var BANK = { name: 'Bank Jago', code: '542', number: '108345373193', holder: 'Sugara' };
    var TERMS = 'PO-2026-12';
    var WA_CHANNEL = 'https://whatsapp.com/channel/0029VbBKjevAYlUJnYUWL13u';
    var CS_WA = '6285352990189';
    var TZ = 'Asia/Jakarta';
    var MAX_FILE = 5 * 1024 * 1024;

    var PHASE = { draft: 'Tersembunyi', announce: 'Segera hadir', open: 'PO dibuka', production: 'Produksi', settlement: 'Pelunasan', shipping: 'Pengiriman', closed: 'Selesai' };
    var STATUS = {
        awaiting_dp: ['Menunggu DP', 'badge-warn'],
        dp_paid: ['DP lunas · slot aman', 'badge-ok'],
        paid: ['Lunas · menunggu kirim', 'badge-ok'],
        shipped: ['Dikirim', 'badge-info'],
        released: ['Slot dilepas', 'badge-warn'],
        replaced: ['Slot diambil pembeli lain', 'badge-muted'],
        awaiting_full: ['Menunggu bayar penuh', 'badge-warn'],
        cancelled: ['Dibatalkan', 'badge-muted'],
        refunded: ['Batal · dana dikembalikan', 'badge-muted'],
        expired: ['Kedaluwarsa', 'badge-muted'],
        forfeited: ['DP hangus', 'badge-red']
    };
    var REFUND_STATUS = { waiting_replacement: 'Menunggu slot dibayar pembeli lain', pending: 'Diproses admin, maks. 2 hari kerja', disbursed: 'Sudah ditransfer', withdrawn: 'Dibatalkan', forfeited: 'Hangus' };
    var REFUND_REASON = { cancel_window: 'Batal di masa PO', seller_delay: 'Produksi terlambat', released: 'Slot dilepas', admin: 'Dibatalkan admin' };
    var PURPOSE = { dp: 'DP', settlement: 'Pelunasan', full: 'Bayar penuh (ambil alih slot)' };
    var FINISHED = ['cancelled', 'refunded', 'expired', 'replaced', 'forfeited'];
    var LIVE_PHASES = ['announce', 'open', 'production', 'settlement', 'shipping'];

    /* ── Utilitas ───────────────────────────────────────────── */
    var $ = function (sel, root) { return (root || document).querySelector(sel); };
    var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
    function esc(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    var rp = function (n) { return 'Rp' + Math.round(Number(n) || 0).toLocaleString('id-ID'); };
    var num = function (n) { return Number(n) || 0; };
    var pad3 = function (n) { return String(n).padStart(3, '0'); };
    function toDate(v) { return new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? v + 'T00:00:00+07:00' : v); }
    function fmtDate(v) { return new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' }).format(toDate(v)); }
    function fmtDateTime(v) {
        return new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(toDate(v)) + ' WIB';
    }
    var icon = function (id, cls) { return '<svg class="icon ' + (cls || '') + '" aria-hidden="true"><use href="#' + id + '"/></svg>'; };
    var waLink = function (number, text) { return 'https://wa.me/' + number + '?text=' + encodeURIComponent(text); };
    /** 08xx / +628xx / 628xx → 628xx (format WhatsApp). null jika tidak valid. */
    function normalizePhone(raw) {
        var p = String(raw || '').replace(/\D/g, '');
        if (p.indexOf('0') === 0) p = '62' + p.slice(1);
        if (p.indexOf('8') === 0) p = '62' + p;
        return /^628\d{7,12}$/.test(p) ? p : null;
    }
    var localPhone = function (p) { return p ? String(p).replace(/^62/, '0') : ''; };
    var qs = function (k) { return new URLSearchParams(location.search).get(k); };
    /** Tujuan setelah login: hanya halaman PO di situs ini (cegah open redirect). */
    function safeNext(raw) {
        return raw && /^po(-[a-z]+)?\.html(\?[A-Za-z0-9=&%._-]*)?$/.test(raw) ? raw : 'po-pesanan.html';
    }
    var here = function () { return (location.pathname.split('/').pop() || 'po.html') + location.search; };

    function missing(err) {
        return !!err && (err.code === '42P01' || err.code === 'PGRST205' || err.code === 'PGRST202' || /does not exist|schema cache|could not find the/i.test(err.message || ''));
    }
    function msg(err) {
        if (!err) return 'Terjadi kesalahan.';
        var m = String(err.message || err.msg || err.error_description || err);
        var l = m.toLowerCase();
        if (/failed to fetch|networkerror|load failed|network request failed/.test(l)) return 'Tidak bisa terhubung ke server. Cek koneksi internet lalu coba lagi.';
        if (missing(err)) return 'Sistem PO belum dipasang di database. Hubungi admin.';
        if (/jwt expired|invalid jwt|bad_jwt|not authenticated/.test(l)) return 'Sesi login habis. Silakan masuk lagi.';
        if (l.indexOf('invalid login credentials') > -1) return 'Email atau kata sandi salah.';
        if (l.indexOf('email not confirmed') > -1) return 'Email belum dikonfirmasi. Buka link di email dari kami (cek juga folder spam).';
        if (l.indexOf('already registered') > -1) return 'Email ini sudah terdaftar. Silakan masuk.';
        if (l.indexOf('database error saving new user') > -1) return 'Pendaftaran ditolak. Hubungi admin Anolystic.';
        if (l.indexOf('rate limit') > -1 || l.indexOf('security purposes') > -1) return 'Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.';
        if (l.indexOf('same_password') > -1 || l.indexOf('different from the old') > -1) return 'Kata sandi baru harus berbeda dari yang lama.';
        if (l.indexOf('password') > -1 && l.indexOf('characters') > -1) return 'Kata sandi minimal 8 karakter.';
        if (/permission denied|row-level security/.test(l)) return 'Akses ditolak. Coba keluar lalu masuk lagi.';
        return m;
    }

    /* ── Potongan tampilan ──────────────────────────────────── */
    var ALERT_ICON = { danger: 'i-alert', warn: 'i-clock', ok: 'i-circle-check', info: 'i-info' };
    var ALERT_CLASS = { danger: 'alert-danger', warn: 'alert-warn', ok: 'alert-ok', info: 'alert-info' };
    function alertBox(kind, html, extra) {
        return '<div class="alert ' + (ALERT_CLASS[kind] || 'alert-info') + ' ' + (extra || '') + '" role="' + (kind === 'danger' ? 'alert' : 'status') + '">' +
            icon(ALERT_ICON[kind] || 'i-info') + '<div class="min-w-0">' + html + '</div></div>';
    }
    function statusBadge(s) { var x = STATUS[s] || [s, 'badge-muted']; return '<span class="badge ' + x[1] + '">' + esc(x[0]) + '</span>'; }
    function phaseBadge(p) {
        var tone = p === 'open' ? 'badge-red' : p === 'announce' ? 'badge-warn' : p === 'closed' ? 'badge-muted' : 'badge-white';
        return '<span class="badge ' + tone + '">' + esc(PHASE[p] || p) + '</span>';
    }
    var loadingHtml = function (text) { return '<div class="flex items-center gap-3 text-anol-muted py-10"><span class="loader"></span>' + esc(text || 'Memuat…') + '</div>'; };
    function emptyCard(title, html, actions) {
        return '<div class="card-ink p-8 md:p-12 text-center max-w-2xl mx-auto">' +
            '<h2 class="font-display text-2xl md:text-3xl">' + title + '</h2>' +
            '<p class="text-anol-muted mt-3 leading-relaxed">' + html + '</p>' +
            (actions ? '<div class="mt-8 flex flex-col sm:flex-row gap-4 justify-center">' + actions + '</div>' : '') + '</div>';
    }
    var waChannelBtn = function (label) {
        return '<a href="' + WA_CHANNEL + '" target="_blank" rel="noopener" class="btn btn-primary">' + icon('b-wa') + esc(label || 'Ikuti Saluran WhatsApp') + '<span class="sr-only">(tab baru)</span></a>';
    };
    var csLink = function (text) {
        return '<a class="link-inline" target="_blank" rel="noopener" href="' + waLink(CS_WA, text || 'Halo Admin Anolystic, saya mau tanya soal PO Limited.') + '">WhatsApp admin</a>';
    };

    var toastTimer;
    function toast(text, isError) {
        var t = $('#po-toast');
        if (!t) { t = document.createElement('div'); t.id = 'po-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
        t.className = 'toast' + (isError ? ' toast-error' : '');
        t.textContent = text;
        t.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { t.hidden = true; }, isError ? 6500 : 3800);
    }
    function setBusy(btn, busy, label) {
        if (!btn) return;
        if (busy) { btn.dataset.label = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="loader !w-4 !h-4 !border-2"></span>' + esc(label || 'Memproses…'); }
        else { btn.disabled = false; if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
    }
    function showError(el, text) {
        if (!el) return;
        el.innerHTML = text ? alertBox('danger', esc(text)) : '';
        if (text) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    /* Hitung mundur: <div data-countdown="ISO"> (kotak hari/jam/menit/detik) atau <span data-timer="ISO"> (00:00:00) */
    var countdownTimer = null;
    function startCountdowns() {
        if (countdownTimer) clearInterval(countdownTimer);
        var tick = function () {
            var now = Date.now();
            $$('[data-countdown]').forEach(function (el) {
                var left = Math.max(0, new Date(el.getAttribute('data-countdown')).getTime() - now);
                if (left === 0) { el.outerHTML = '<p class="font-bold text-white">PO segera dibuka. Muat ulang halaman ini sebentar lagi.</p>'; return; }
                var parts = [Math.floor(left / 864e5), Math.floor(left % 864e5 / 36e5), Math.floor(left % 36e5 / 6e4), Math.floor(left % 6e4 / 1e3)];
                $$('[data-cd]', el).forEach(function (b, i) { b.textContent = String(parts[i]).padStart(2, '0'); });
            });
            $$('[data-timer]').forEach(function (el) {
                var left = Math.max(0, new Date(el.getAttribute('data-timer')).getTime() - now);
                el.textContent = [Math.floor(left / 36e5), Math.floor(left % 36e5 / 6e4), Math.floor(left % 6e4 / 1e3)].map(function (n) { return String(n).padStart(2, '0'); }).join(':');
                if (left === 0 && el.getAttribute('data-expired') !== 'done') {
                    el.setAttribute('data-expired', 'done');
                    el.dispatchEvent(new CustomEvent('po:expired', { bubbles: true }));
                }
            });
        };
        tick();
        countdownTimer = setInterval(tick, 1000);
    }
    function countdownHtml(iso) {
        return '<div data-countdown="' + esc(iso) + '" class="grid grid-cols-4 gap-2 text-center" role="timer" aria-label="Hitung mundur PO dibuka">' +
            ['hari', 'jam', 'menit', 'detik'].map(function (l) {
                return '<div class="bg-anol-black border-2 border-anol-gray py-3"><p class="font-display text-3xl tabular" data-cd>--</p><p class="text-[11px] font-extrabold uppercase tracking-[0.2em] text-anol-muted mt-1">' + l + '</p></div>';
            }).join('') + '</div>';
    }

    /* ── Aturan (cermin fungsi SQL; database tetap memvalidasi ulang) ── */
    var jakartaToday = function () { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date()); };
    function addDays(ymd, n) { var p = String(ymd).slice(0, 10).split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10); }
    var dpAmount = function (d) { return Math.round(num(d.price) * d.dp_percent / 100); };
    function inWindow(d) { return d.phase === 'open' && (!d.po_closes_at || Date.now() < new Date(d.po_closes_at).getTime()); }
    function isDelayed(d) { return !!d.promised_ship_date && jakartaToday() > addDays(d.promised_ship_date, d.delay_grace_days); }
    function settlementDeadline(d) { return d.settlement_opened_at ? new Date(new Date(d.settlement_opened_at).getTime() + d.settlement_days * 864e5) : null; }
    var byNewest = function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); };
    function openInvoice(o) { return o.payments.filter(function (p) { return p.status === 'awaiting_proof' && new Date(p.expires_at).getTime() > Date.now(); })[0]; }
    function pendingPayment(o) { return o.payments.filter(function (p) { return p.status === 'pending_verification'; })[0]; }
    function lastRejected(o) { var l = o.payments.slice().sort(byNewest)[0]; return l && l.status === 'rejected' ? l : null; }
    function activeRefund(o) { return o.refunds.filter(function (r) { return r.status !== 'withdrawn'; }).sort(byNewest)[0]; }
    var settlementDue = function (o) { return Math.max(0, num(o.price) + num(o.shipping_fee) - o.paidTotal); };
    function orderActions(o) {
        var d = o.drop, pending = !!pendingPayment(o), win = inWindow(d), delayed = isDelayed(d) && !o.shipped_at;
        var pay = null, cancel = null;
        if (!pending) {
            if (o.status === 'awaiting_dp' && win) pay = 'dp';
            if (o.status === 'dp_paid' && (d.phase === 'settlement' || d.phase === 'shipping')) pay = 'settlement';
            if (o.status === 'awaiting_full') pay = 'full';
            if (o.status === 'awaiting_dp' || o.status === 'awaiting_full') cancel = 'unpaid';
            else if (o.status === 'dp_paid' && win) cancel = 'window';
            else if ((o.status === 'dp_paid' || o.status === 'paid') && delayed) cancel = 'delay';
        }
        return {
            pay: pay, cancel: cancel,
            release: !pending && o.status === 'dp_paid' && !win && d.phase !== 'closed' && d.phase !== 'draft',
            unrelease: o.status === 'released' && d.phase !== 'closed'
        };
    }
    /** Gabungkan baris pesanan + pembayaran + refund + drop (tanpa embed PostgREST, agar sederhana). */
    function assemble(orders, payments, refunds, drops) {
        var dropById = {};
        drops.forEach(function (d) { dropById[d.id] = d; });
        return orders.filter(function (o) { return dropById[o.drop_id]; }).map(function (o) {
            var pays = payments.filter(function (p) { return p.po_order_id === o.id; }).sort(byNewest);
            return Object.assign({}, o, {
                drop: dropById[o.drop_id],
                payments: pays,
                refunds: refunds.filter(function (r) { return r.order_id === o.id; }),
                paidTotal: pays.filter(function (p) { return p.status === 'paid'; }).reduce(function (s, p) { return s + num(p.amount); }, 0)
            });
        });
    }
    var PAY_COLS = 'id,po_order_id,po_purpose,invoice_number,base_amount,unique_code,amount,status,expires_at,created_at,submitted_at,paid_at,rejection_reason,receipt_number';

    /* ── Sesi & menu PO ─────────────────────────────────────── */
    var session = null, me = null;
    function loadMe() {
        if (!sb) return Promise.resolve(null);
        return sb.auth.getSession().then(function (r) {
            session = r.data.session;
            if (!session) return null;
            return sb.from('profiles').select('id,full_name,email,phone,role,status').eq('id', session.user.id).maybeSingle()
                .then(function (p) { me = p.data || { id: session.user.id, email: session.user.email, full_name: '', role: 'customer' }; return me; });
        }).catch(function () { return null; });
    }
    function goLogin() { location.replace('po-akun.html?next=' + encodeURIComponent(here())); }

    function renderBar() {
        var bar = $('#po-bar');
        if (!bar) return;
        var tabs = [['po.html', 'Drop', 'list'], ['po-pesanan.html', 'Pesananku', 'pesanan'], ['po-akun.html', me ? 'Akun' : 'Masuk / Daftar', 'akun']];
        if (me && me.role === 'admin') tabs.push(['po-admin.html', 'Admin', 'admin']);
        var current = PAGE === 'drop' ? 'list' : PAGE === 'bayar' ? 'pesanan' : PAGE;
        bar.innerHTML = tabs.map(function (t) {
            return '<a href="' + t[0] + '" class="tab"' + (t[2] === current ? ' aria-current="page"' : '') + '>' + (t[2] === 'akun' ? icon('i-user') : '') + esc(t[1]) + '</a>';
        }).join('') + '<a href="po-syarat.html" class="tab">Syarat</a>';
        showActiveTab(bar);
    }
    /* Di HP baris tab bisa lebih lebar dari layar: geser supaya tab yang aktif kelihatan. */
    function showActiveTab(strip) {
        var on = strip && strip.querySelector('[aria-current="page"], [aria-selected="true"]');
        if (!on || strip.scrollWidth <= strip.clientWidth) return;
        var a = on.getBoundingClientRect(), b = strip.getBoundingClientRect();
        if (a.left < b.left || a.right > b.right) strip.scrollLeft += a.left - b.left - 16;
    }

    function notReady(root) {
        root.innerHTML = emptyCard('BELUM ADA PO YANG DIBUKA',
            'Jadwal PO berikutnya diumumkan pertama kali di saluran WhatsApp Anolystic. Ikuti supaya tidak kehabisan slot.', waChannelBtn());
    }

    /* ═══ HALAMAN: DAFTAR DROP (po.html) ═══════════════════════ */
    function stats(dropId) {
        return sb.rpc('po_drop_stats', { p_drop_id: dropId }).then(function (r) { return r.data && r.data[0]; });
    }
    function priceTrio(d) {
        var cell = function (label, value, accent) {
            return '<div class="border-2 ' + (accent ? 'border-anol-red bg-anol-red text-white' : 'border-anol-gray') + ' p-3 flex items-center justify-between gap-3 sm:block">' +
                '<dt class="text-[11px] font-extrabold uppercase tracking-[0.16em] ' + (accent ? 'text-white' : 'text-anol-muted') + '">' + label + '</dt>' +
                '<dd class="font-display text-lg sm:text-xl sm:mt-1 tabular">' + value + '</dd></div>';
        };
        return '<dl class="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3">' + cell('Harga', rp(d.price)) + cell('DP ' + d.dp_percent + '%', rp(dpAmount(d)), true) +
            cell('Ongkir', num(d.shipping_fee) ? rp(d.shipping_fee) : 'Gratis') + '</dl>';
    }
    function meterHtml(s, d) {
        var quota = s ? s.quota : d.quota, taken = s ? s.taken : 0, remaining = s ? s.remaining : d.quota;
        var pct = Math.min(100, Math.round(taken / Math.max(quota, 1) * 100));
        return '<div><div class="flex items-baseline justify-between gap-3 text-sm font-bold"><span>' + (remaining > 0 ? 'Sisa ' + remaining + ' slot' : 'Slot habis') + '</span>' +
            '<span class="text-anol-muted tabular">' + taken + '/' + quota + ' terpesan</span></div>' +
            '<div class="meter mt-2" role="meter" aria-valuemin="0" aria-valuemax="' + quota + '" aria-valuenow="' + taken + '" aria-label="Slot terpesan"><span style="width:' + pct + '%"></span></div></div>';
    }
    function dropImage(d, cls) {
        return d.image_url
            ? '<img src="' + esc(d.image_url) + '" alt="' + esc('Kaos ' + d.name) + '" class="' + cls + '" loading="lazy">'
            : '<div class="' + cls + ' flex items-center justify-center font-display text-5xl text-anol-line">' + esc(d.name.slice(0, 1)) + '</div>';
    }
    function dropCard(d, s) {
        var link = 'po-drop.html?d=' + encodeURIComponent(d.slug);
        var body = d.phase === 'announce'
            ? (d.release_at ? '<div><p class="form-label">PO dibuka ' + esc(fmtDateTime(d.release_at)) + '</p>' + countdownHtml(d.release_at) + '</div>' : '<p class="font-bold">Tanggal PO segera diumumkan.</p>')
            : meterHtml(s, d);
        var cta = d.phase === 'announce' ? 'Lihat detail' : inWindow(d) ? 'Pesan sekarang' : 'Lihat drop';
        return '<article class="card-ink grid md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">' +
            '<a href="' + link + '" class="block bg-anol-black border-b-2 md:border-b-0 md:border-r-2 border-anol-gray" tabindex="-1" aria-hidden="true">' + dropImage(d, 'w-full h-full aspect-square object-cover') + '</a>' +
            '<div class="p-6 md:p-8 flex flex-col gap-5">' +
            '<div class="flex flex-wrap items-center gap-2">' + phaseBadge(d.phase) + '<span class="badge badge-muted">' + d.quota + ' pcs</span></div>' +
            '<div><h3 class="font-display text-3xl md:text-4xl leading-tight">' + esc(d.name) + '</h3>' + (d.subtitle ? '<p class="text-anol-muted mt-2">' + esc(d.subtitle) + '</p>' : '') + '</div>' +
            priceTrio(d) + body +
            '<a href="' + link + '" class="btn btn-primary sm:self-start mt-auto">' + esc(cta) + icon('i-arrow-right') + '</a>' +
            '</div></article>';
    }
    function pageList(root) {
        if (!sb) return notReady(root);
        sb.from('po_drops').select('*').neq('phase', 'draft').order('created_at', { ascending: false }).then(function (r) {
            if (r.error) return missing(r.error) ? notReady(root) : (root.innerHTML = alertBox('danger', esc(msg(r.error))));
            var live = r.data.filter(function (d) { return LIVE_PHASES.indexOf(d.phase) > -1; });
            var past = r.data.filter(function (d) { return d.phase === 'closed'; });
            var pastHtml = past.length ? '<div class="mt-16"><p class="kicker">PO sebelumnya</p><ul class="mt-4 divide-y-2 divide-anol-gray border-y-2 border-anol-gray">' +
                past.map(function (d) {
                    return '<li><a class="flex items-center justify-between gap-4 py-4 hover:text-anol-red-light" href="po-drop.html?d=' + encodeURIComponent(d.slug) + '"><span class="font-bold">' + esc(d.name) + '</span>' + phaseBadge(d.phase) + '</a></li>';
                }).join('') + '</ul></div>' : '';
            if (!live.length) { notReady(root); root.insertAdjacentHTML('beforeend', pastHtml); return; }
            Promise.all(live.map(function (d) { return d.phase === 'announce' ? null : stats(d.id); })).then(function (st) {
                root.innerHTML = '<div class="grid gap-10">' + live.map(function (d, i) { return dropCard(d, st[i]); }).join('') + '</div>' + pastHtml;
                startCountdowns();
            });
        });
    }

    /* ═══ HALAMAN: DETAIL DROP (po-drop.html?d=slug) ═══════════ */
    function rulesHtml(d) {
        var rules = [
            ['Pesan', 'Bayar DP ' + d.dp_percent + '% untuk mengamankan slot. Nomor edisi diberikan sesuai urutan DP yang terverifikasi.'],
            ['Batal di masa PO', 'Tombol Batalkan aktif selama PO dibuka. DP kembali 100%, paling lambat 2 hari kerja.'],
            ['Setelah PO ditutup', 'Kaos mulai diproduksi bernomor. Tombol Lepas slot: DP kembali 100% begitu slotmu dibayar pembeli lain.'],
            ['Pelunasan', 'Dibuka saat produksi selesai, batasnya ' + d.settlement_days + ' hari. Tidak lunas berarti slot otomatis dilepas.'],
            ['Produksi telat', 'Lewat ' + d.delay_grace_days + ' hari dari janji kirim, semua pembeli boleh batal dengan pengembalian 100%.'],
            ['DP hangus', 'Hanya jika slot dilepas, tidak ada yang mengambil, dan tidak kamu lunasi sampai ' + d.release_keep_days + ' hari setelah pengiriman dimulai.']
        ];
        return '<ul class="space-y-4">' + rules.map(function (r) {
            return '<li class="flex gap-3"><span class="mt-2 w-2 h-2 shrink-0 rotate-45 bg-anol-red" aria-hidden="true"></span><p><b class="text-white">' + r[0] + '.</b> <span class="text-anol-muted">' + r[1] + '</span></p></li>';
        }).join('') + '</ul><a href="po-syarat.html" class="link-arrow text-white mt-6">Syarat &amp; Ketentuan PO lengkap' + icon('i-arrow-right') + '</a>';
    }
    function info(label, value) {
        return '<div class="flex justify-between gap-4 py-3 border-b border-anol-gray last:border-0"><dt class="text-anol-muted">' + label + '</dt><dd class="font-bold text-right">' + value + '</dd></div>';
    }
    function loginCta(slug) {
        var next = encodeURIComponent('po-drop.html?d=' + slug);
        return '<div class="border-2 border-anol-gray p-6 text-center"><p class="text-anol-muted">Masuk atau daftar dulu supaya pesanan, nomor edisi, dan pengembalian dana tercatat atas namamu.</p>' +
            '<div class="mt-6 flex flex-col sm:flex-row gap-4 justify-center"><a href="po-akun.html?mode=daftar&amp;next=' + next + '" class="btn btn-primary">Daftar</a>' +
            '<a href="po-akun.html?next=' + next + '" class="btn btn-outline">Masuk</a></div></div>';
    }
    function orderFormHtml(d, mode, available) {
        var sizes = mode === 'takeover' ? d.sizes.filter(function (s) { return (available[s] || 0) > 0; }) : d.sizes;
        if (!sizes.length) return alertBox('info', 'Belum ada slot yang bisa dipesan saat ini.');
        var dp = dpAmount(d), full = num(d.price) + num(d.shipping_fee);
        var row = function (l, v, strong) { return '<div class="flex justify-between gap-4 py-1"><span class="' + (strong ? 'font-bold text-white' : 'text-anol-muted') + '">' + l + '</span><span class="tabular ' + (strong ? 'font-extrabold text-white' : '') + '">' + v + '</span></div>'; };
        var summary = mode === 'preorder'
            ? row('DP ' + d.dp_percent + '% (bayar sekarang)', rp(dp), true) + row('Pelunasan (saat produksi selesai)', rp(num(d.price) - dp)) + (num(d.shipping_fee) ? row('Ongkir (ditagih saat pelunasan)', rp(d.shipping_fee)) : '')
            : row('Harga kaos', rp(d.price)) + (num(d.shipping_fee) ? row('Ongkir', rp(d.shipping_fee)) : '') + row('Bayar penuh sekarang', rp(full), true);
        var name = me && me.full_name ? me.full_name : '';
        return '<form id="order-form" class="space-y-6" novalidate data-mode="' + mode + '">' +
            '<fieldset><legend class="form-label">Ukuran</legend><div class="flex flex-wrap gap-2" role="group">' +
            sizes.map(function (s) {
                return '<button type="button" class="chip-choice" data-size="' + esc(s) + '" aria-pressed="' + (sizes.length === 1 ? 'true' : 'false') + '">' + esc(s) +
                    (mode === 'takeover' ? ' <span class="text-xs opacity-70">(' + available[s] + ')</span>' : '') + '</button>';
            }).join('') + '</div></fieldset>' +
            '<div class="grid gap-5 sm:grid-cols-2">' +
            '<div><label class="form-label" for="f-name">Nama penerima</label><input id="f-name" class="form-field" autocomplete="name" value="' + esc(name) + '" placeholder="Sesuai identitas"></div>' +
            '<div><label class="form-label" for="f-phone">No. WhatsApp penerima</label><input id="f-phone" class="form-field" inputmode="tel" autocomplete="tel" value="' + esc(localPhone(me && me.phone)) + '" placeholder="08xxxxxxxxxx"></div></div>' +
            '<div><label class="form-label" for="f-address">Alamat pengiriman lengkap</label><textarea id="f-address" class="form-field" rows="3" autocomplete="street-address" placeholder="Jalan, no. rumah, RT/RW, kelurahan, kecamatan, kota/kabupaten, kode pos"></textarea></div>' +
            '<div class="bg-anol-black border-2 border-anol-gray p-4 text-sm">' + summary +
            '<p class="form-hint mt-3">Ditambah kode unik Rp1–999 supaya transfermu mudah dicocokkan. Kode unik ikut terhitung sebagai pembayaran dan ikut dikembalikan saat refund.</p></div>' +
            '<label class="form-check"><input type="checkbox" id="f-agree"><span>Saya sudah membaca dan setuju dengan <a href="po-syarat.html" target="_blank" class="link-inline">Syarat &amp; Ketentuan PO</a>, termasuk aturan batal, lepas slot, dan pengembalian DP.</span></label>' +
            '<div id="order-error" aria-live="assertive"></div>' +
            '<button type="submit" class="btn btn-primary w-full">' + (mode === 'preorder' ? 'Pesan &amp; Bayar DP ' + rp(dp) : 'Ambil Slot &amp; Bayar ' + rp(full)) + '</button>' +
            '<p class="text-center text-sm text-anol-muted">Maksimal ' + d.max_per_user + ' pcs per akun. 1 pesanan = 1 pcs = 1 nomor edisi.</p></form>';
    }
    function bindOrderForm(d) {
        var form = $('#order-form');
        if (!form) return;
        form.addEventListener('click', function (e) {
            var b = e.target.closest('[data-size]');
            if (!b) return;
            $$('[data-size]', form).forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
        });
        form.addEventListener('submit', function (e) {
            e.preventDefault();
            var err = $('#order-error'), btn = form.querySelector('[type=submit]');
            var sizeBtn = $('[data-size][aria-pressed="true"]', form);
            var name = $('#f-name').value.trim(), phone = $('#f-phone').value, address = $('#f-address').value.trim();
            showError(err, '');
            if (!sizeBtn) return showError(err, 'Pilih ukuran dulu.');
            if (name.length < 3) return showError(err, 'Isi nama penerima.');
            if (phone.replace(/\D/g, '').length < 9) return showError(err, 'Isi nomor WhatsApp penerima yang aktif.');
            if (address.length < 15) return showError(err, 'Isi alamat lengkap: jalan, RT/RW, kecamatan, kota, kode pos.');
            if (!$('#f-agree').checked) return showError(err, 'Centang persetujuan Syarat & Ketentuan PO.');
            setBusy(btn, true, 'Membuat pesanan…');
            var fn = form.getAttribute('data-mode') === 'preorder' ? 'po_create_order' : 'po_takeover';
            sb.rpc(fn, { p_drop_id: d.id, p_size: sizeBtn.getAttribute('data-size'), p_ship_name: name, p_ship_phone: phone, p_ship_address: address, p_terms_version: TERMS })
                .then(function (r) {
                    if (r.error || !r.data) { setBusy(btn, false); return showError(err, msg(r.error)); }
                    location.href = 'po-bayar.html?id=' + encodeURIComponent(r.data.po_order_id);
                });
        });
    }
    function pageDrop(root) {
        var slug = qs('d');
        if (!sb) return notReady(root);
        if (!slug) { location.replace('po.html'); return; }
        sb.from('po_drops').select('*').eq('slug', slug).maybeSingle().then(function (r) {
            if (r.error && !missing(r.error)) return (root.innerHTML = alertBox('danger', esc(msg(r.error))));
            var d = r.data;
            if (!d) return (root.innerHTML = emptyCard('DROP TIDAK DITEMUKAN', 'Drop ini tidak ada atau belum diumumkan.', '<a href="po.html" class="btn btn-primary">Lihat semua PO</a>'));
            document.title = 'PO ' + d.name + ' | Anolystic';
            var h1 = $('#po-title');
            if (h1) h1.textContent = d.name.toUpperCase();
            var sub = $('#po-subtitle');
            if (sub) sub.textContent = d.subtitle || 'Edisi terbatas Anolystic. DP ' + d.dp_percent + '%, batal di masa PO uang kembali 100%.';
            var mineReq = session ? sb.from('po_orders').select('id,status').eq('drop_id', d.id).eq('user_id', session.user.id) : Promise.resolve({ data: [] });
            Promise.all([d.phase === 'announce' ? null : stats(d.id), mineReq]).then(function (res) {
                var s = res[0] || { quota: d.quota, taken: 0, remaining: d.quota, released: {} };
                var mine = (res[1].data || []).filter(function (o) { return ['cancelled', 'refunded', 'expired'].indexOf(o.status) === -1; });
                renderDrop(root, d, s, mine);
            });
        });
    }
    function renderDrop(root, d, s, mine) {
        var announce = d.phase === 'announce', open = inWindow(d);
        var releasedTotal = Object.keys(s.released || {}).reduce(function (t, k) { return t + s.released[k]; }, 0);
        var takeover = !open && !announce && d.phase !== 'closed' && d.phase !== 'draft' && releasedTotal > 0;
        var deadline = settlementDeadline(d);
        var action;
        if (announce) {
            action = '<h2 class="font-display text-2xl">SEGERA HADIR</h2>' +
                '<p class="text-anol-muted mt-2">' + (d.release_at ? 'PO dibuka ' + esc(fmtDateTime(d.release_at)) + ', dalam:' : 'Tanggal PO segera diumumkan.') + '</p>' +
                (d.release_at ? '<div class="mt-5">' + countdownHtml(d.release_at) + '</div>' : '') +
                '<p class="mt-5">Siapkan DP <b class="text-white">' + rp(dpAmount(d)) + '</b> supaya tidak kehabisan slot. Hanya ' + d.quota + ' pcs.</p>' +
                '<div class="mt-6 flex flex-col gap-4">' + waChannelBtn('Ingatkan saya lewat WhatsApp') +
                (session ? '' : '<p class="text-sm text-anol-muted text-center">Biar cepat saat PO dibuka, <a class="link-inline" href="po-akun.html?mode=daftar&amp;next=' + encodeURIComponent('po-drop.html?d=' + d.slug) + '">daftar akun sekarang</a>.</p>') + '</div>';
        } else if (open && s.remaining > 0) {
            action = '<h2 class="font-display text-2xl mb-6">PESAN SEKARANG</h2>' + (session ? orderFormHtml(d, 'preorder', {}) : loginCta(d.slug));
        } else if (open) {
            action = '<h2 class="font-display text-2xl">SLOT PO HABIS</h2><p class="text-anol-muted mt-2">Pesanan yang belum dibayar gugur setelah tagihannya kedaluwarsa, jadi cek lagi nanti. Setelah PO ditutup, slot yang dilepas pembeli bisa diambil alih di halaman ini.</p>';
        } else if (takeover) {
            action = '<h2 class="font-display text-2xl">AMBIL ALIH SLOT</h2><p class="text-anol-muted mt-2 mb-6">Pembeli lain melepas slotnya. Bayar penuh sekarang, kaos bernomor edisi itu jadi milikmu.</p>' +
                (session ? orderFormHtml(d, 'takeover', s.released) : loginCta(d.slug));
        } else if (d.phase === 'draft') {
            action = '<h2 class="font-display text-2xl">BELUM TAMPIL KE PUBLIK</h2><p class="text-anol-muted mt-2">Pilih tahap "Segera hadir" atau "Buka PO" di halaman <a class="link-inline" href="po-admin.html">Admin PO</a> supaya pembeli bisa melihat drop ini.</p>';
        } else if (d.phase === 'closed') {
            action = '<h2 class="font-display text-2xl">PO INI SUDAH SELESAI</h2><p class="text-anol-muted mt-2">Terima kasih untuk semua yang ikut. Pantau saluran WhatsApp Anolystic untuk drop berikutnya.</p><div class="mt-6">' + waChannelBtn() + '</div>';
        } else {
            action = '<h2 class="font-display text-2xl">MASA PO SUDAH DITUTUP</h2><p class="text-anol-muted mt-2">Belum ada slot yang dilepas. Slot yang dilepas pembeli akan muncul di sini dan bisa diambil alih dengan bayar penuh.</p>';
        }
        root.innerHTML =
            '<a href="po.html" class="link-arrow text-anol-muted hover:text-white mb-8"><span aria-hidden="true">←</span> Semua PO</a>' +
            (d.phase === 'draft' ? alertBox('warn', '<b>Pratinjau admin:</b> drop ini masih Tersembunyi dan belum terlihat publik.', 'mb-8') : '') +
            '<div class="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">' +
            '<div class="self-start lg:sticky lg:top-28 border-2 border-anol-gray bg-anol-dark">' + dropImage(d, 'w-full aspect-square object-cover') + '</div>' +
            '<div class="space-y-8 min-w-0">' +
            '<div><div class="flex flex-wrap gap-2">' + phaseBadge(d.phase) + '<span class="badge badge-muted">' + d.quota + ' pcs · tidak diproduksi ulang</span></div>' +
            (d.description ? '<p class="mt-5 text-lg leading-relaxed">' + esc(d.description) + '</p>' : '') + '</div>' +
            priceTrio(d) +
            (announce ? '<p class="font-bold">Hanya ' + d.quota + ' pcs. Maksimal ' + d.max_per_user + ' pcs per akun.</p>' : meterHtml(s, d)) +
            '<dl class="border-2 border-anol-gray px-4 text-sm">' +
            (announce && d.release_at ? info('PO dibuka', esc(fmtDateTime(d.release_at))) : '') +
            (d.po_closes_at ? info('Masa PO ditutup', esc(fmtDateTime(d.po_closes_at))) : '') +
            (d.promised_ship_date ? info('Janji mulai kirim', esc(fmtDate(d.promised_ship_date))) : '') +
            (deadline && (d.phase === 'settlement' || d.phase === 'shipping') ? info('Batas pelunasan', esc(fmtDateTime(deadline))) : '') +
            info('Ukuran', esc(d.sizes.join(' · '))) + '</dl>' +
            (mine.length ? '<a href="po-pesanan.html" class="alert alert-ok hover:border-white">' + icon('i-bag') + '<span>Kamu punya ' + mine.length + ' pesanan untuk drop ini. <b class="underline">Lihat di Pesananku</b></span></a>' : '') +
            '<section class="card-ink p-6 md:p-8">' + action + '</section>' +
            '<section class="border-2 border-anol-gray p-6 md:p-8"><h2 class="font-display text-2xl mb-6">ATURAN BATAL &amp; REFUND</h2>' + rulesHtml(d) + '</section>' +
            '</div></div>';
        bindOrderForm(d);
        startCountdowns();
    }

    /* ═══ HALAMAN: AKUN (po-akun.html) ═════════════════════════ */
    function pageAkun(root) {
        if (!sb) return notReady(root);
        var next = safeNext(qs('next'));
        var linkError = HASH.get('error_description');
        var type = HASH.get('type');
        if (session && type === 'recovery') return renderReset(root);
        if (session && (type === 'signup' || type === 'email' || type === 'magiclink')) {
            root.innerHTML = alertBox('ok', '<b>Email terkonfirmasi.</b> Akunmu sudah aktif, mengalihkan…', 'max-w-xl mx-auto');
            setTimeout(function () { location.replace(next); }, 1200);
            return;
        }
        if (session) {
            if (qs('next')) { location.replace(next); return; }
            return renderAccount(root);
        }
        renderAuthForms(root, ['daftar', 'lupa'].indexOf(qs('mode')) >= 0 ? qs('mode') : 'masuk', next,
            linkError ? 'Link dari email sudah kedaluwarsa atau sudah pernah dipakai. Masuk dengan email & kata sandi, atau minta link baru lewat "Lupa kata sandi".' : '');
    }
    function renderAccount(root) {
        root.innerHTML = '<div class="card-ink p-6 md:p-10 max-w-xl mx-auto">' +
            '<p class="kicker">Akun PO</p><h2 class="font-display text-3xl mt-3 break-words">' + esc(me.full_name || 'Akunmu') + '</h2>' +
            '<dl class="mt-6 text-sm border-2 border-anol-gray px-4">' + info('Email', esc(me.email || session.user.email)) + info('WhatsApp', esc(localPhone(me.phone) || '–')) + '</dl>' +
            (me.status && me.status !== 'active' ? alertBox('danger', 'Akunmu sedang dibatasi. Pesanan yang sudah dibayar tetap bisa dibatalkan & dikembalikan. Hubungi ' + csLink() + '.', 'mt-6') : '') +
            '<div class="mt-8 flex flex-col sm:flex-row gap-4"><a href="po-pesanan.html" class="btn btn-primary">' + icon('i-bag') + 'Pesananku</a>' +
            (me.role === 'admin' ? '<a href="po-admin.html" class="btn btn-outline">' + icon('i-shield') + 'Admin PO</a>' : '') + '</div>' +
            '<button type="button" id="logout" class="link-arrow text-anol-muted hover:text-white mt-8">' + icon('i-logout') + 'Keluar</button>' +
            '<p class="text-sm text-anol-muted mt-6">Ganti nomor WhatsApp atau email? Hubungi ' + csLink('Halo Admin Anolystic, saya mau mengubah data akun PO saya.') + '.</p></div>';
        $('#logout').addEventListener('click', function () {
            sb.auth.signOut().finally(function () { location.replace('po.html'); });
        });
    }
    function authTabs(mode) {
        var t = function (m, label) { return '<button type="button" role="tab" class="tab flex-1 justify-center" data-mode="' + m + '" aria-selected="' + (mode === m) + '">' + label + '</button>'; };
        return '<div class="tabs mb-8" role="tablist">' + t('masuk', 'Masuk') + t('daftar', 'Daftar') + '</div>';
    }
    function renderAuthForms(root, mode, next, notice) {
        var field = function (id, label, type, ac, extra) {
            return '<div><label class="form-label" for="' + id + '">' + label + '</label><input id="' + id + '" type="' + type + '" class="form-field" autocomplete="' + ac + '" ' + (extra || '') + '></div>';
        };
        var body;
        if (mode === 'masuk') {
            body = '<form id="auth-form" class="space-y-5" novalidate>' + field('a-email', 'Email', 'email', 'email', 'inputmode="email"') +
                field('a-pass', 'Kata sandi', 'password', 'current-password') +
                '<div id="auth-msg" aria-live="assertive"></div><button type="submit" class="btn btn-primary w-full">Masuk</button>' +
                '<button type="button" class="link-arrow text-anol-muted hover:text-white" data-mode="lupa">Lupa kata sandi?</button></form>';
        } else if (mode === 'daftar') {
            body = '<form id="auth-form" class="space-y-5" novalidate>' + field('a-name', 'Nama lengkap', 'text', 'name', 'placeholder="Sesuai KTP"') +
                field('a-phone', 'No. WhatsApp', 'tel', 'tel', 'inputmode="tel" placeholder="08xxxxxxxxxx"') +
                '<p class="form-hint -mt-3">Untuk kabar pembayaran, pengiriman, dan refund. Tidak dibagikan ke pihak lain.</p>' +
                field('a-email', 'Email', 'email', 'email', 'inputmode="email"') +
                field('a-pass', 'Kata sandi (min. 8 karakter)', 'password', 'new-password', 'minlength="8"') +
                '<label class="form-check"><input type="checkbox" id="a-terms"><span>Saya setuju dengan <a href="po-syarat.html" target="_blank" class="link-inline">Syarat &amp; Ketentuan PO</a>.</span></label>' +
                '<div id="auth-msg" aria-live="assertive"></div><button type="submit" class="btn btn-primary w-full">Daftar</button></form>';
        } else {
            body = '<form id="auth-form" class="space-y-5" novalidate><p class="text-anol-muted">Masukkan email akunmu. Kami kirim link untuk membuat kata sandi baru.</p>' +
                field('a-email', 'Email', 'email', 'email', 'inputmode="email"') +
                '<div id="auth-msg" aria-live="assertive"></div><button type="submit" class="btn btn-primary w-full">Kirim link</button>' +
                '<button type="button" class="link-arrow text-anol-muted hover:text-white" data-mode="masuk"><span aria-hidden="true">←</span> Kembali ke Masuk</button></form>';
        }
        root.innerHTML = '<div class="card-ink p-6 md:p-10 max-w-xl mx-auto">' + (mode === 'lupa' ? '<h2 class="font-display text-2xl mb-6">LUPA KATA SANDI</h2>' : authTabs(mode)) +
            (notice ? alertBox('warn', esc(notice), 'mb-6') : '') + body +
            '<p class="text-sm text-anol-muted mt-8">Satu akun untuk semua PO Anolystic. Admin tidak pernah meminta kata sandi atau kode OTP-mu.</p></div>';
        $$('[data-mode]', root).forEach(function (b) {
            b.addEventListener('click', function () {
                var url = new URL(location.href);
                url.searchParams.set('mode', b.getAttribute('data-mode'));
                history.replaceState(null, '', url);
                renderAuthForms(root, b.getAttribute('data-mode'), next, '');
                var first = $('input', root);
                if (first) first.focus();
            });
        });
        $('#auth-form').addEventListener('submit', function (e) {
            e.preventDefault();
            var out = $('#auth-msg'), btn = e.target.querySelector('[type=submit]');
            var email = $('#a-email').value.trim().toLowerCase();
            showError(out, '');
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showError(out, 'Format email tidak valid.');
            if (mode === 'masuk') {
                var pass = $('#a-pass').value;
                if (!pass) return showError(out, 'Isi kata sandi.');
                setBusy(btn, true, 'Masuk…');
                sb.auth.signInWithPassword({ email: email, password: pass }).then(function (r) {
                    if (r.error) {
                        setBusy(btn, false);
                        showError(out, msg(r.error));
                        if (/not confirmed/i.test(r.error.message)) offerResend(out, email, next);
                        return;
                    }
                    location.replace(next);
                });
            } else if (mode === 'daftar') {
                var name = $('#a-name').value.trim(), phone = normalizePhone($('#a-phone').value), pw = $('#a-pass').value;
                if (name.length < 3) return showError(out, 'Isi nama lengkap sesuai KTP.');
                if (!phone) return showError(out, 'Nomor WhatsApp tidak valid (contoh: 081234567890).');
                if (pw.length < 8) return showError(out, 'Kata sandi minimal 8 karakter.');
                if (!$('#a-terms').checked) return showError(out, 'Centang persetujuan Syarat & Ketentuan PO.');
                setBusy(btn, true, 'Mendaftar…');
                sb.auth.signUp({
                    email: email, password: pw,
                    options: { data: { full_name: name, phone: phone, terms_version: TERMS }, emailRedirectTo: location.origin + '/po-akun.html?next=' + encodeURIComponent(next) }
                }).then(function (r) {
                    setBusy(btn, false);
                    if (r.error) return showError(out, msg(r.error));
                    if (r.data.session) return location.replace(next);
                    if (r.data.user && r.data.user.identities && r.data.user.identities.length === 0) return showError(out, 'Email ini sudah terdaftar. Silakan masuk.');
                    root.innerHTML = '<div class="card-ink p-6 md:p-10 max-w-xl mx-auto text-center">' + icon('i-mail', 'w-12 h-12 text-anol-red-light mx-auto') +
                        '<h2 class="font-display text-2xl mt-5">CEK EMAIL KAMU</h2><p class="text-anol-muted mt-3 leading-relaxed">Kami mengirim link konfirmasi ke <b class="text-white break-all">' + esc(email) +
                        '</b>. Klik link itu untuk mengaktifkan akun. Tidak ada? Cek folder spam / promosi.</p><div id="auth-msg" class="mt-6 text-left"></div></div>';
                    offerResend($('#auth-msg'), email, next);
                });
            } else {
                setBusy(btn, true, 'Mengirim…');
                sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/po-akun.html' }).then(function (r) {
                    setBusy(btn, false);
                    if (r.error && /rate limit|security purposes/i.test(r.error.message)) return showError(out, msg(r.error));
                    out.innerHTML = alertBox('ok', 'Jika <b>' + esc(email) + '</b> terdaftar, link untuk membuat kata sandi baru sudah dikirim. Cek kotak masuk & folder spam.');
                });
            }
        });
    }
    function offerResend(el, email, next) {
        el.insertAdjacentHTML('beforeend', '<button type="button" class="link-arrow text-white mt-3" id="resend">' + icon('i-refresh') + 'Kirim ulang email konfirmasi</button>');
        $('#resend').addEventListener('click', function (e) {
            var b = e.currentTarget;
            setBusy(b, true, 'Mengirim…');
            sb.auth.resend({ type: 'signup', email: email, options: { emailRedirectTo: location.origin + '/po-akun.html?next=' + encodeURIComponent(next) } }).then(function (r) {
                b.outerHTML = r.error ? alertBox('danger', esc(msg(r.error)), 'mt-3') : alertBox('ok', 'Email konfirmasi dikirim ulang ke ' + esc(email) + '.', 'mt-3');
            });
        });
    }
    function renderReset(root) {
        root.innerHTML = '<div class="card-ink p-6 md:p-10 max-w-xl mx-auto"><h2 class="font-display text-2xl mb-6">BUAT KATA SANDI BARU</h2>' +
            '<form id="reset-form" class="space-y-5" novalidate>' +
            '<div><label class="form-label" for="r-pass">Kata sandi baru (min. 8 karakter)</label><input id="r-pass" type="password" class="form-field" autocomplete="new-password"></div>' +
            '<div><label class="form-label" for="r-pass2">Ulangi kata sandi baru</label><input id="r-pass2" type="password" class="form-field" autocomplete="new-password"></div>' +
            '<div id="reset-msg" aria-live="assertive"></div><button type="submit" class="btn btn-primary w-full">Simpan kata sandi</button></form></div>';
        $('#reset-form').addEventListener('submit', function (e) {
            e.preventDefault();
            var out = $('#reset-msg'), btn = e.target.querySelector('[type=submit]'), pw = $('#r-pass').value;
            if (pw.length < 8) return showError(out, 'Kata sandi minimal 8 karakter.');
            if (pw !== $('#r-pass2').value) return showError(out, 'Kedua kata sandi tidak sama.');
            setBusy(btn, true, 'Menyimpan…');
            sb.auth.updateUser({ password: pw }).then(function (r) {
                setBusy(btn, false);
                if (r.error) return showError(out, msg(r.error));
                root.innerHTML = alertBox('ok', '<b>Kata sandi baru tersimpan.</b> <a class="link-inline" href="po-pesanan.html">Lanjut ke Pesananku</a>', 'max-w-xl mx-auto');
            });
        });
    }

    /* ═══ HALAMAN: PESANANKU (po-pesanan.html) ═════════════════ */
    function loadMyOrders(orderId) {
        var uid = session.user.id;
        var oq = sb.from('po_orders').select('*').eq('user_id', uid).order('created_at', { ascending: false });
        if (orderId) oq = oq.eq('id', orderId);
        return oq.then(function (o) {
            if (o.error) throw o.error;
            var ids = o.data.map(function (x) { return x.id; });
            if (!ids.length) return [];
            var dropIds = o.data.map(function (x) { return x.drop_id; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
            return Promise.all([
                sb.from('payments').select(PAY_COLS).eq('user_id', uid).in('po_order_id', ids),
                sb.from('po_refunds').select('*').eq('user_id', uid).in('order_id', ids),
                sb.from('po_drops').select('*').in('id', dropIds)
            ]).then(function (r) {
                var e = r[0].error || r[1].error || r[2].error;
                if (e) throw e;
                return assemble(o.data, r[0].data, r[1].data, r[2].data);
            });
        });
    }
    function edition(o) { return o.edition_no ? 'No. ' + pad3(o.edition_no) + '/' + o.drop.quota : ''; }
    function orderCard(o, compact) {
        var a = orderActions(o), refund = activeRefund(o), pending = pendingPayment(o), deadline = settlementDeadline(o.drop);
        var notes = '';
        if (pending) notes += alertBox('warn', esc(PURPOSE[pending.po_purpose]) + ' <b>' + rp(pending.amount) + '</b> sedang diverifikasi admin.');
        if (!pending && openInvoice(o)) notes += alertBox('info', 'Ada tagihan ' + esc(PURPOSE[openInvoice(o).po_purpose]) + ' yang belum dibayar. <a class="link-inline" href="po-bayar.html?id=' + o.id + '">Lihat cara bayar</a>');
        if (!pending && lastRejected(o) && !openInvoice(o)) notes += alertBox('danger', 'Bukti pembayaran ditolak: <b>' + esc(lastRejected(o).rejection_reason) + '</b>.');
        if (o.status === 'dp_paid' && o.drop.phase === 'production') notes += alertBox('info', 'Kaos sedang diproduksi. Tagihan pelunasan dibuka saat produksi selesai.' + (o.drop.promised_ship_date ? ' Janji mulai kirim: <b>' + esc(fmtDate(o.drop.promised_ship_date)) + '</b>.' : ''));
        if (o.status === 'dp_paid' && deadline && (o.drop.phase === 'settlement' || o.drop.phase === 'shipping')) notes += alertBox('danger', '<b>Pelunasan dibuka!</b> Lunasi sebelum <b>' + esc(fmtDateTime(deadline)) + '</b>. Lewat dari itu slotmu otomatis dilepas.');
        if (o.status === 'shipped') notes += alertBox('info', 'Dikirim lewat <b>' + esc(o.courier) + '</b> · resi <b class="font-mono">' + esc(o.tracking_number) + '</b>');
        if (o.status === 'released') notes += alertBox('warn', 'Slotmu sedang ditawarkan ke pembeli lain. DP kembali 100% begitu slot ini dibayar penuh. Berubah pikiran? Tarik kembali selama belum ada yang mengambil.');
        if (a.cancel === 'delay') notes += alertBox('danger', 'Produksi terlambat dari janji. Kamu boleh membatalkan pesanan dengan pengembalian 100%.');
        if (refund) {
            notes += '<div class="border-2 border-anol-gray p-4 text-sm"><p class="font-bold">Pengembalian ' + rp(refund.amount) + ' · ' + esc(REFUND_REASON[refund.reason]) + '</p>' +
                '<p class="text-anol-muted mt-1">' + esc(REFUND_STATUS[refund.status]) + (refund.status === 'disbursed' && refund.disbursement_ref ? ' · ref <span class="font-mono text-white">' + esc(refund.disbursement_ref) + '</span>' : '') + '</p>' +
                (refund.account_number ? '<p class="text-anol-muted mt-1">Ke ' + esc(refund.bank_name) + ' ' + esc(refund.account_number) + ' a.n. ' + esc(refund.account_holder) + '</p>'
                    : '<p class="font-bold text-[color:var(--c-warn)] mt-1">Rekening tujuan belum diisi.</p>') + '</div>';
        }
        var remain = o.status === 'awaiting_dp' ? num(o.price) + num(o.shipping_fee) : ['dp_paid', 'awaiting_full'].indexOf(o.status) > -1 ? settlementDue(o) : null;
        var needAccount = refund && !refund.account_number && ['pending', 'waiting_replacement'].indexOf(refund.status) > -1;
        var buttons = [];
        if (a.pay) buttons.push('<a href="po-bayar.html?id=' + o.id + '" class="btn btn-primary btn-sm">Bayar ' + esc(PURPOSE[a.pay]) + '</a>');
        if (needAccount) buttons.push('<button type="button" class="btn btn-light btn-sm" data-act="account" data-refund="' + refund.id + '" data-amount="' + refund.amount + '">Isi rekening refund</button>');
        if (a.unrelease) buttons.push('<button type="button" class="btn btn-outline btn-sm" data-act="unrelease">Tarik kembali, saya tetap beli</button>');
        if (a.release) buttons.push('<button type="button" class="btn btn-outline btn-sm" data-act="release">Lepas slot</button>');
        if (a.cancel) buttons.push('<button type="button" class="btn btn-outline btn-sm text-anol-red-light" data-act="cancel" data-cancel="' + a.cancel + '">Batalkan pesanan</button>');
        return '<article class="card-ink ' + (compact ? 'p-5' : 'p-6 md:p-8') + '" data-order="' + o.id + '" data-paid="' + o.paidTotal + '">' +
            '<div class="flex flex-wrap items-start justify-between gap-4"><div class="min-w-0"><p class="font-mono text-xs text-anol-muted">' + esc(o.order_number) + '</p>' +
            '<h2 class="font-display text-2xl mt-1">' + esc(o.drop.name) + ' · ' + esc(o.size) + '</h2>' +
            (o.edition_no ? '<p class="font-display text-anol-red-light mt-1 tabular">' + edition(o) + '</p>' : '') +
            '<p class="text-sm text-anol-muted mt-1">' + (o.kind === 'takeover' ? 'Ambil alih slot · ' : '') + 'Dipesan ' + esc(fmtDateTime(o.created_at)) + '</p></div>' + statusBadge(o.status) + '</div>' +
            (compact ? '' : '<dl class="grid grid-cols-3 gap-2 sm:gap-3 mt-6 text-sm">' +
                ['Harga' + (num(o.shipping_fee) ? ' + ongkir' : ''), rp(num(o.price) + num(o.shipping_fee)), 'Sudah dibayar', rp(o.paidTotal), 'Sisa', remain === null ? '–' : rp(remain)].reduce(function (h, v, i, arr) {
                    return i % 2 ? h : h + '<div class="border-2 border-anol-gray p-3"><dt class="text-[11px] font-extrabold uppercase tracking-[0.14em] text-anol-muted">' + v + '</dt><dd class="font-bold mt-1 tabular">' + arr[i + 1] + '</dd></div>';
                }, '') + '</dl>') +
            (notes ? '<div class="space-y-3 mt-5">' + notes + '</div>' : '') +
            (!compact && buttons.length ? '<div class="flex flex-wrap gap-3 mt-6" data-buttons>' + buttons.join('') + '</div><div data-panel></div>' : '') +
            '</article>';
    }
    function pagePesanan(root) {
        if (!sb) return notReady(root);
        if (!session) return goLogin();
        root.innerHTML = loadingHtml('Memuat pesanan…');
        loadMyOrders().then(function (orders) {
            if (!orders.length) {
                root.innerHTML = emptyCard('BELUM ADA PESANAN', 'Pesanan yang kamu buat di halaman PO akan muncul di sini, lengkap dengan status bayar, nomor edisi, dan pengiriman.', '<a href="po.html" class="btn btn-primary">Lihat PO</a>');
                return;
            }
            var isActive = function (o) { var r = activeRefund(o); return FINISHED.indexOf(o.status) === -1 || (r && (r.status === 'pending' || r.status === 'waiting_replacement')); };
            var active = orders.filter(isActive), history = orders.filter(function (o) { return !isActive(o); });
            root.innerHTML = '<div class="max-w-3xl mx-auto space-y-8">' + active.map(function (o) { return orderCard(o); }).join('') +
                (active.length ? '' : '<div class="card-ink p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"><p class="text-anol-muted">Tidak ada pesanan yang sedang berjalan. Pesanan selesai, batal, dan refund ada di Riwayat.</p><a href="po.html" class="btn btn-primary btn-sm shrink-0">Lihat PO</a></div>') +
                (history.length ? '<details class="border-2 border-anol-gray p-5"><summary class="font-bold cursor-pointer min-h-[44px] flex items-center">Riwayat (' + history.length + ')</summary><div class="space-y-5 mt-5">' +
                    history.map(function (o) { return orderCard(o, true); }).join('') + '</div></details>' : '') +
                '<p class="text-sm text-anol-muted">Ada kendala? Hubungi ' + csLink() + '. Admin tidak pernah meminta kata sandi atau kode OTP.</p></div>';
            bindOrderActions(root);
        }).catch(function (e) { root.innerHTML = alertBox('danger', esc(msg(e))); });
    }
    function bindOrderActions(root) {
        if (root._poBound) return;
        root._poBound = true;
        root.addEventListener('click', function (e) {
            var b = e.target.closest('[data-act]');
            if (!b) return;
            var card = b.closest('[data-order]'), orderId = card.getAttribute('data-order'), act = b.getAttribute('data-act');
            if (act === 'unrelease') {
                setBusy(b, true);
                return sb.rpc('po_unrelease', { p_order_id: orderId }).then(function (r) {
                    if (r.error) { setBusy(b, false); return toast(msg(r.error), true); }
                    toast('Slot ditarik kembali. Pesananmu berjalan lagi.');
                    pagePesanan(root);
                });
            }
            openPanel(card, act, b);
        });
    }
    function openPanel(card, act, btn) {
        var paid = rp(card.getAttribute('data-paid')), cancelKind = btn.getAttribute('data-cancel');
        var needsBank = act === 'account' || act === 'release' || (act === 'cancel' && cancelKind !== 'unpaid');
        var text = act === 'account' ? 'Isi rekening untuk menerima pengembalian <b>' + rp(btn.getAttribute('data-amount')) + '</b>.'
            : act === 'release' ? 'Slotmu akan ditawarkan ke pembeli lain. <b>DP ' + paid + ' kembali 100%</b> begitu slotnya dibayar penuh oleh pembeli lain. Selama belum ada yang mengambil, kamu boleh menariknya kembali.'
                : cancelKind === 'unpaid' ? 'Pesanan yang belum dibayar akan dibatalkan dan slotnya dilepas untuk pembeli lain. Jangan transfer ke tagihan ini lagi.'
                    : cancelKind === 'window' ? 'Masih masa PO: <b>DP ' + paid + ' kembali 100%</b>, ditransfer paling lambat 2 hari kerja ke rekening di bawah.'
                        : 'Produksi terlambat dari janji: <b>semua pembayaran ' + paid + ' kembali 100%</b>.';
        var bankField = function (id, label, ph, ac) { return '<div><label class="form-label" for="' + id + '">' + label + '</label><input id="' + id + '" class="form-field" placeholder="' + ph + '" autocomplete="' + (ac || 'off') + '"></div>'; };
        var panel = $('[data-panel]', card), buttons = $('[data-buttons]', card);
        buttons.hidden = true;
        panel.innerHTML = '<div class="bg-anol-black border-2 border-anol-gray p-5 mt-6 space-y-5"><p>' + text + '</p>' +
            (needsBank ? '<div class="grid gap-4 sm:grid-cols-3">' + bankField('b-bank', 'Bank / e-wallet', 'BCA, BRI, DANA…') + bankField('b-number', 'No. rekening / HP', '1234567890') + bankField('b-holder', 'Atas nama', 'Nama pemesan', 'name') + '</div>' +
                '<p class="form-hint">Refund hanya ke rekening / e-wallet atas nama pemesan. Biaya transfer ditanggung Anolystic.</p>' : '') +
            '<div data-err aria-live="assertive"></div><div class="flex flex-col sm:flex-row gap-3"><button type="button" class="btn btn-outline btn-sm" data-back>Kembali</button>' +
            '<button type="button" class="btn btn-primary btn-sm" data-go>' + (act === 'cancel' ? 'Ya, batalkan' : act === 'release' ? 'Ya, lepas slot' : 'Simpan rekening') + '</button></div></div>';
        var first = $('input', panel);
        if (first) first.focus();
        $('[data-back]', panel).addEventListener('click', function () { panel.innerHTML = ''; buttons.hidden = false; btn.focus(); });
        $('[data-go]', panel).addEventListener('click', function (e) {
            var go = e.currentTarget, err = $('[data-err]', panel), orderId = card.getAttribute('data-order');
            var bank = needsBank ? { p_bank_name: $('#b-bank', panel).value, p_account_number: $('#b-number', panel).value, p_account_holder: $('#b-holder', panel).value } : { p_bank_name: null, p_account_number: null, p_account_holder: null };
            if (needsBank && (bank.p_bank_name.trim().length < 2 || bank.p_account_number.replace(/\D/g, '').length < 6 || bank.p_account_holder.trim().length < 3)) {
                return showError(err, 'Lengkapi bank / e-wallet, nomor rekening, dan nama pemilik rekening.');
            }
            setBusy(go, true);
            var call = act === 'account' ? sb.rpc('po_set_refund_account', Object.assign({ p_refund_id: btn.getAttribute('data-refund') }, bank))
                : sb.rpc(act === 'release' ? 'po_release_slot' : 'po_cancel_order', Object.assign({ p_order_id: orderId }, bank));
            call.then(function (r) {
                if (r.error) { setBusy(go, false); return showError(err, msg(r.error)); }
                toast(act === 'account' ? 'Rekening refund tersimpan.' : act === 'release' ? 'Slot dilepas. DP kembali setelah slot dibayar pembeli lain.' : 'Pesanan dibatalkan.');
                pagePesanan(card.closest('#po-root'));
            });
        });
    }

    /* ═══ HALAMAN: BAYAR (po-bayar.html?id=pesanan) ═════════════ */
    function breakdown(o, purpose) {
        if (purpose === 'dp') return [['DP ' + o.drop.dp_percent + '%', num(o.dp_amount)]];
        var rows = [['Harga kaos', num(o.price)]];
        if (num(o.shipping_fee)) rows.push(['Ongkir', num(o.shipping_fee)]);
        if (purpose === 'settlement') rows.push(['Sudah dibayar (DP + kode unik)', -o.paidTotal]);
        return rows;
    }
    function breakdownHtml(rows, compact) {
        return '<dl class="' + (compact ? 'max-w-xs mx-auto mt-3 text-xs' : 'mt-5 text-sm') + ' space-y-1 text-anol-muted">' + rows.map(function (r) {
            return '<div class="flex justify-between gap-4"><dt>' + esc(r[0]) + '</dt><dd class="text-white font-bold tabular">' + (r[1] < 0 ? '− ' + rp(-r[1]) : rp(r[1])) + '</dd></div>';
        }).join('') + '</dl>';
    }
    function copyBtn(text, label) {
        return '<button type="button" class="btn btn-outline btn-sm shrink-0" data-copy="' + esc(text) + '">' + icon('i-copy') + '<span data-copy-label>' + esc(label || 'Salin') + '</span></button>';
    }
    function pageBayar(root) {
        if (!sb) return notReady(root);
        if (!session) return goLogin();
        var id = qs('id');
        root.innerHTML = loadingHtml('Memuat tagihan…');
        loadMyOrders(id).then(function (list) {
            var o = list[0];
            if (!o) { root.innerHTML = emptyCard('PESANAN TIDAK DITEMUKAN', 'Pesanan ini tidak ada atau bukan milik akunmu.', '<a href="po-pesanan.html" class="btn btn-primary">Pesananku</a>'); return; }
            renderBayar(root, o);
        }).catch(function (e) { root.innerHTML = alertBox('danger', esc(msg(e))); });
    }
    function renderBayar(root, o, step) {
        var invoice = openInvoice(o), pending = pendingPayment(o), rejected = lastRejected(o), a = orderActions(o);
        var purpose = invoice ? invoice.po_purpose : a.pay;
        var head = '<a href="po-pesanan.html" class="link-arrow text-anol-muted hover:text-white mb-6"><span aria-hidden="true">←</span> Pesananku</a>' +
            '<section class="card-ink p-6"><div class="flex flex-wrap items-start justify-between gap-4"><div class="min-w-0"><p class="font-mono text-xs text-anol-muted">' + esc(o.order_number) + '</p>' +
            '<h2 class="font-display text-2xl mt-1">' + esc(o.drop.name) + ' · Ukuran ' + esc(o.size) + '</h2>' +
            '<p class="text-sm text-anol-muted mt-1">' + (o.edition_no ? 'Nomor edisi ' + pad3(o.edition_no) + '/' + o.drop.quota : 'Nomor edisi diberikan setelah DP terverifikasi') + '</p></div>' + statusBadge(o.status) + '</div>' +
            (o.paidTotal > 0 ? '<p class="text-sm mt-4">Sudah dibayar <b>' + rp(o.paidTotal) + '</b>' + (o.status === 'dp_paid' ? ' · sisa pelunasan ±' + rp(settlementDue(o)) : '') + '</p>' : '') + '</section>';
        var body;
        if (pending || step === 'done') {
            var p = pending || invoice;
            body = '<section class="card-ink p-8 text-center">' + icon('i-clock', 'w-12 h-12 text-[color:var(--c-warn)] mx-auto') +
                '<h2 class="font-display text-2xl mt-5">MENUNGGU VERIFIKASI</h2><p class="text-anol-muted mt-3 leading-relaxed">Admin mencocokkan <b class="text-white">' + rp(p ? p.amount : 0) + '</b> dengan mutasi masuk ' + BANK.name +
                '. Biasanya kurang dari 1×24 jam.' + (p && p.po_purpose === 'dp' ? ' Nomor edisimu muncul setelah DP terverifikasi.' : '') + '</p>' +
                '<a href="po-pesanan.html" class="btn btn-primary mt-8">Lihat Pesananku</a></section>';
        } else if (invoice && step === 'upload') {
            body = uploadHtml(invoice);
        } else if (invoice) {
            body = transferHtml(o, invoice);
        } else if (a.pay) {
            body = '<section class="card-ink p-6 md:p-8"><h2 class="font-display text-2xl">BAYAR ' + esc(PURPOSE[a.pay]).toUpperCase() + '</h2>' + breakdownHtml(breakdown(o, a.pay)) +
                '<div id="pay-err" class="mt-5" aria-live="assertive"></div><button type="button" id="make-invoice" class="btn btn-primary w-full mt-5">Buat Tagihan Transfer</button>' +
                '<p class="form-hint text-center mt-4">Tagihan berlaku ' + o.drop.invoice_ttl_hours + ' jam dengan kode unik.</p></section>';
        } else {
            body = '<section class="card-ink p-8 text-center"><h2 class="font-display text-2xl">TIDAK ADA TAGIHAN SAAT INI</h2><p class="text-anol-muted mt-3">' +
                (o.status === 'dp_paid' ? 'DP-mu sudah lunas. Tagihan pelunasan dibuka saat produksi selesai, kamu akan dikabari lewat WhatsApp.' : 'Lihat status lengkap pesanan ini di halaman Pesananku.') +
                '</p><a href="po-pesanan.html" class="btn btn-primary mt-8">Pesananku</a></section>';
        }
        root.innerHTML = '<div class="max-w-xl mx-auto space-y-6">' + head +
            (rejected && !invoice && !pending ? alertBox('danger', 'Bukti pembayaran sebelumnya ditolak: <b>' + esc(rejected.rejection_reason) + '</b>. Buat tagihan baru lalu transfer sesuai nominal.') : '') +
            body + '</div>';
        bindBayar(root, o, invoice);
        startCountdowns();
    }
    function transferHtml(o, inv) {
        var f = num(inv.amount).toLocaleString('id-ID');
        var acct = BANK.number.replace(/(\d{4})(?=\d)/g, '$1 ');
        return '<section class="card-ink p-6 md:p-8">' +
            '<div class="flex flex-wrap items-center justify-between gap-3"><span class="badge badge-white">' + esc(PURPOSE[inv.po_purpose]) + '</span>' +
            '<span class="badge badge-muted">' + icon('i-clock') + '<span data-timer="' + esc(inv.expires_at) + '" class="tabular">--:--:--</span></span></div>' +
            '<p class="text-center text-sm text-anol-muted mt-6">Transfer TEPAT sebesar</p>' +
            '<div class="flex flex-wrap items-center justify-center gap-3 mt-2"><p class="font-display text-4xl sm:text-5xl tabular">Rp' + esc(f.slice(0, -3)) +
            '<span class="bg-[color:var(--c-warn)] text-anol-black px-1">' + esc(f.slice(-3)) + '</span></p>' + copyBtn(String(inv.amount), 'Salin nominal') + '</div>' +
            breakdownHtml(breakdown(o, inv.po_purpose).concat([['Kode unik', num(inv.unique_code)]]), true) +
            '<div class="bg-white text-anol-black border-2 border-white p-5 mt-6" style="box-shadow:6px 6px 0 #dc2626">' +
            '<p class="text-xs font-extrabold uppercase tracking-[0.2em] text-anol-stone">Transfer ke</p>' +
            '<p class="font-display text-xl mt-1">' + esc(BANK.name) + ' <span class="text-sm font-sans font-bold text-anol-stone">kode bank ' + esc(BANK.code) + '</span></p>' +
            '<div class="flex flex-wrap items-center justify-between gap-3 mt-2"><p class="font-mono text-2xl font-bold tracking-wider">' + esc(acct) + '</p>' +
            '<button type="button" class="btn btn-dark btn-sm" data-copy="' + esc(BANK.number) + '">' + icon('i-copy') + '<span data-copy-label>Salin</span></button></div>' +
            (BANK.holder ? '<p class="text-sm font-bold mt-2">a.n. ' + esc(BANK.holder) + '</p>' : '') +
            '<p class="text-xs text-anol-stone mt-3">Rekening khusus PO Limited Anolystic, terpisah dari dana operasional.</p></div>' +
            '<ol class="mt-6 space-y-3 text-sm">' + [
                'Buka m-banking atau e-wallet, pilih <b class="text-white">Transfer ke bank</b> → ' + esc(BANK.name) + '.',
                'Masukkan nomor rekening di atas' + (BANK.holder ? ', pastikan nama penerima <b class="text-white">' + esc(BANK.holder) + '</b>' : '') + '.',
                'Ketik nominal <b class="text-white">persis Rp' + esc(f) + '</b>, termasuk 3 digit terakhir.',
                'Setelah berhasil, <b class="text-white">screenshot</b> bukti transfer lalu upload di langkah berikutnya.'
            ].map(function (t, i) { return '<li class="flex gap-3"><span class="chapter-no shrink-0">0' + (i + 1) + '</span><span class="text-anol-muted">' + t + '</span></li>'; }).join('') + '</ol>' +
            alertBox('danger', 'Jangan membulatkan nominal. Pembayaran baru tercatat setelah dicek admin dengan mutasi rekening.', 'mt-6 text-sm') +
            '<button type="button" id="to-upload" class="btn btn-primary w-full mt-6">Saya Sudah Transfer, Upload Bukti</button></section>';
    }
    function uploadHtml(inv) {
        return '<section class="card-ink p-6 md:p-8"><h2 class="font-display text-2xl">UPLOAD BUKTI TRANSFER</h2>' +
            '<p class="text-sm text-anol-muted mt-2">Tagihan ' + esc(inv.invoice_number) + ' · <b class="text-white">' + rp(inv.amount) + '</b></p>' +
            '<label class="mt-6 flex flex-col items-center justify-center gap-2 border-2 border-dashed border-anol-line bg-anol-black p-6 text-center cursor-pointer hover:border-white min-h-[180px]" for="proof-file">' +
            '<span id="proof-preview" class="flex flex-col items-center gap-2">' + icon('i-image', 'w-10 h-10 text-anol-muted') +
            '<span class="font-bold">Pilih screenshot bukti transfer</span><span class="text-xs text-anol-muted">JPG / PNG / WEBP, maks. 5 MB</span></span></label>' +
            '<input id="proof-file" type="file" accept="image/jpeg,image/png,image/webp" class="sr-only">' +
            '<div class="mt-5"><label class="form-label" for="proof-ref">No. referensi / ID transaksi di bukti</label>' +
            '<input id="proof-ref" class="form-field font-mono" placeholder="mis. 20261231BIFAST1234…" autocomplete="off">' +
            '<p class="form-hint">Satu bukti &amp; satu nomor referensi hanya bisa dipakai sekali.</p></div>' +
            '<div id="proof-err" class="mt-5" aria-live="assertive"></div>' +
            '<p class="text-xs text-anol-muted mt-4">Mengunggah bukti palsu atau hasil edit membuat akun <b class="text-white">dibekukan / diblacklist</b>.</p>' +
            '<div class="flex flex-col-reverse sm:flex-row gap-3 mt-6"><button type="button" id="back-transfer" class="btn btn-outline btn-sm sm:flex-1">Kembali</button>' +
            '<button type="button" id="send-proof" class="btn btn-primary sm:flex-[2]">' + icon('i-upload') + 'Kirim untuk Verifikasi</button></div></section>';
    }
    function detectImage(u8) {
        if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'jpg';
        if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every(function (b, i) { return u8[i] === b; })) return 'png';
        var s = function (a, b) { return String.fromCharCode.apply(null, u8.slice(a, b)); };
        if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return 'webp';
        return null;
    }
    function sha256Hex(buf) {
        return crypto.subtle.digest('SHA-256', buf).then(function (h) {
            return Array.prototype.map.call(new Uint8Array(h), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
        });
    }
    function bindBayar(root, o, invoice) {
        var rerender = function (step) { renderBayar(root, o, step); };
        var reload = function () { loadMyOrders(o.id).then(function (l) { if (l[0]) { o = l[0]; rerender(); } }); };
        var mk = $('#make-invoice');
        if (mk) mk.addEventListener('click', function () {
            setBusy(mk, true, 'Membuat tagihan…');
            sb.rpc('po_pay', { p_order_id: o.id }).then(function (r) {
                if (r.error) { setBusy(mk, false); return showError($('#pay-err'), msg(r.error)); }
                reload();
            });
        });
        if (!root._poExpiry) {
            root._poExpiry = true;
            root.addEventListener('po:expired', function () {
                root.innerHTML = '<div class="max-w-xl mx-auto">' + emptyCard('TAGIHAN KEDALUWARSA', 'Jangan transfer ke tagihan ini lagi. Muat ulang untuk melihat langkah berikutnya.', '<a href="' + esc(here()) + '" class="btn btn-primary">Muat ulang</a>') + '</div>';
            });
        }
        var up = $('#to-upload');
        if (up) up.addEventListener('click', function () { rerender('upload'); window.scrollTo({ top: 0 }); });
        var back = $('#back-transfer');
        if (back) back.addEventListener('click', function () { rerender(); });
        var fileInput = $('#proof-file'), picked = null;
        if (fileInput) fileInput.addEventListener('change', function () {
            var f = fileInput.files[0], err = $('#proof-err');
            showError(err, '');
            picked = null;
            if (!f) return;
            if (f.size > MAX_FILE) return showError(err, 'Ukuran file maksimal 5 MB. Kirim screenshot, bukan foto layar.');
            f.arrayBuffer().then(function (buf) {
                var ext = detectImage(new Uint8Array(buf.slice(0, 16)));
                if (!ext) return showError(err, 'File harus gambar JPG, PNG, atau WEBP (screenshot dari HP).');
                picked = { buf: buf, ext: ext, type: ext === 'jpg' ? 'image/jpeg' : 'image/' + ext };
                var url = URL.createObjectURL(f);
                $('#proof-preview').innerHTML = '<img src="' + url + '" alt="Pratinjau bukti transfer" class="max-h-72 mx-auto"><span class="text-xs text-anol-muted">Ketuk untuk ganti gambar</span>';
            });
        });
        var send = $('#send-proof');
        if (send) send.addEventListener('click', function () {
            var err = $('#proof-err'), ref = $('#proof-ref').value.trim();
            showError(err, '');
            if (!picked) return showError(err, 'Pilih screenshot bukti transfer.');
            if (ref.length < 6) return showError(err, 'Isi No. referensi / ID transaksi yang tertera di bukti transfer.');
            if (!window.crypto || !crypto.subtle) return showError(err, 'Browser ini tidak mendukung upload aman. Buka lewat Chrome / Safari terbaru.');
            setBusy(send, true, 'Mengirim…');
            var path = session.user.id + '/' + invoice.id + '-' + Date.now() + '.' + picked.ext;
            sha256Hex(picked.buf).then(function (hash) {
                return sb.storage.from('payment-proofs').upload(path, picked.buf, { contentType: picked.type, upsert: false }).then(function (u) {
                    if (u.error) throw u.error;
                    return sb.rpc('po_submit_proof', { p_payment_id: invoice.id, p_proof_path: path, p_proof_sha256: hash, p_reference: ref });
                });
            }).then(function (r) {
                if (r.error) throw r.error;
                window.scrollTo({ top: 0 });
                loadMyOrders(o.id).then(function (l) { o = l[0] || o; rerender('done'); });
            }).catch(function (e) {
                setBusy(send, false);
                var m = msg(e);
                if (/exceeded the maximum|too large/i.test(m)) m = 'Ukuran file maksimal 5 MB.';
                if (/mime type/i.test(m)) m = 'File harus gambar JPG, PNG, atau WEBP.';
                showError(err, m);
            });
        });
    }

    /* ── Mulai ──────────────────────────────────────────────── */
    window.AnolPO = {
        showActiveTab: showActiveTab,
        sb: sb, ready: READY, page: PAGE, BANK: BANK, PHASE: PHASE, STATUS: STATUS, REFUND_REASON: REFUND_REASON, REFUND_STATUS: REFUND_STATUS, PURPOSE: PURPOSE,
        $: $, $$: $$, esc: esc, rp: rp, num: num, pad3: pad3, icon: icon, fmtDate: fmtDate, fmtDateTime: fmtDateTime, waLink: waLink,
        msg: msg, missing: missing, alertBox: alertBox, statusBadge: statusBadge, phaseBadge: phaseBadge, loadingHtml: loadingHtml, emptyCard: emptyCard,
        toast: toast, setBusy: setBusy, showError: showError, info: info, dpAmount: dpAmount, settlementDeadline: settlementDeadline, stats: stats,
        notReady: notReady, goLogin: goLogin, me: function () { return me; }, session: function () { return session; }
    };
    var root = $('#po-root');
    if (!root) return;
    var pages = { list: pageList, drop: pageDrop, akun: pageAkun, pesanan: pagePesanan, bayar: pageBayar };
    loadMe().then(function () {
        renderBar();
        if (pages[PAGE]) pages[PAGE](root);
        window.AnolPO.isReady = true;
        document.dispatchEvent(new CustomEvent('po:ready'));
    });
})();
