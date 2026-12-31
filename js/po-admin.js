/* Anolystic PO Limited: halaman admin (po-admin.html). Dimuat SETELAH js/po.js (memakai window.AnolPO).
   Hanya akun dengan role 'admin' di tabel profiles yang bisa memakai halaman ini. Pengamannya ada di
   database (RLS + is_admin() di setiap fungsi admin), bukan di file ini: pengunjung lain yang membuka
   halaman ini tidak bisa melihat atau mengubah data apa pun. */
(function () {
    'use strict';
    var P = window.AnolPO;
    if (!P || P.page !== 'admin') return;
    var sb = P.sb, $ = P.$, $$ = P.$$, esc = P.esc, rp = P.rp, num = P.num, icon = P.icon;
    var root = $('#po-root');

    var PHASE_ORDER = ['draft', 'announce', 'open', 'production', 'settlement', 'shipping', 'closed'];
    var OPEN_PO = { to: 'open', label: 'Buka PO', confirm: 'Buka PO sekarang? Pembeli bisa langsung memesan dan membayar DP.' };
    var HIDE = { to: 'draft', label: 'Sembunyikan', confirm: 'Sembunyikan drop ini dari publik? (Hanya bisa selama belum ada pesanan.)', secondary: true };
    var PHASE_ACTIONS = {
        draft: [{ to: 'announce', label: 'Tampilkan "Segera hadir"', confirm: 'Tampilkan drop ini ke publik sebagai Segera hadir? Pembeli bisa melihat dan menunggu hitung mundur, tapi belum bisa memesan.' },
            { to: 'open', label: 'Langsung buka PO', confirm: OPEN_PO.confirm, secondary: true }],
        announce: [OPEN_PO, HIDE],
        open: [{ to: 'production', label: 'Tutup PO → Produksi', confirm: 'Tutup masa PO? Tombol batal 100% berakhir, pesanan yang belum bayar DP gugur, dan pembeli hanya bisa melepas slot.' }, HIDE],
        production: [{ to: 'settlement', label: 'Produksi selesai → Buka pelunasan', confirm: 'Buka pelunasan? Semua pemegang DP bisa membayar sisa, dan batas pelunasan mulai dihitung dari sekarang.' }],
        settlement: [{ to: 'shipping', label: 'Mulai pengiriman', confirm: 'Mulai tahap pengiriman? Hitungan hari untuk DP hangus dimulai dari sekarang.' }],
        shipping: [{ to: 'closed', label: 'Tutup drop (selesai)', confirm: 'Tandai drop selesai? Drop hilang dari menu, lepas slot & ambil alih tidak bisa lagi.' }],
        closed: []
    };
    var FILTERS = [
        ['Aktif', function (s) { return ['awaiting_dp', 'dp_paid', 'paid', 'released', 'awaiting_full'].indexOf(s) > -1; }],
        ['Siap kirim', function (s) { return s === 'paid'; }],
        ['DP lunas', function (s) { return s === 'dp_paid'; }],
        ['Dilepas', function (s) { return s === 'released'; }],
        ['Dikirim', function (s) { return s === 'shipped'; }],
        ['Semua', function () { return true; }]
    ];
    var CHECKS = ['Nominal PERSIS sama ada di mutasi masuk Kantong Jago PO', 'Waktu mutasi sesuai (setelah tagihan dibuat)', 'No. referensi di bukti = di mutasi', 'Mutasi ini belum pernah dipakai untuk pembayaran lain'];
    var REJECT = ['Nominal tidak ditemukan di mutasi Kantong Jago PO', 'Nominal di bukti tidak sesuai tagihan (kode unik salah)', 'No. referensi transaksi tidak cocok dengan mutasi', 'Bukti tidak terbaca / terpotong', 'Bukti terindikasi hasil edit / palsu'];

    var S = { tab: 'verify', drops: [], dropId: null, queue: [], selected: null, orders: [], stats: null, refunds: [], refundOrders: {}, filter: 0, editing: false };

    var q = function (p) { return p.then(function (r) { if (r.error) throw r.error; return r.data; }); };
    function run(promise, okText, after) {
        return promise.then(function (r) {
            if (r && r.error) throw r.error;
            P.toast(typeof okText === 'function' ? okText(r && r.data) : okText);
            return (after || refresh)();
        }).catch(function (e) { P.toast(P.msg(e), true); render(); });
    }

    // po.js memberi tanda siap lewat event 'po:ready'. Kalau tanda itu sudah lewat sebelum file ini jalan
    // (mis. kunci Supabase belum diisi, jadi po.js selesai seketika), langsung mulai.
    if (P.isReady) start(); else document.addEventListener('po:ready', start, { once: true });

    function start() {
        if (!P.ready) return P.notReady(root);
        if (!P.session()) return P.goLogin();
        var me = P.me();
        if (!me || me.role !== 'admin') {
            root.innerHTML = P.emptyCard('KHUSUS ADMIN', 'Halaman ini hanya untuk admin Anolystic. Kamu masuk sebagai <b class="text-white">' + esc(P.session().user.email) + '</b>.', '<a href="po-pesanan.html" class="btn btn-primary">Pesananku</a>');
            return;
        }
        root.innerHTML = P.loadingHtml('Memuat data admin…');
        S.tab = tabFromHash();
        refresh();
        // Halaman admin sering dibiarkan terbuka di HP: data diambil ulang tiap pindah tab.
        window.addEventListener('hashchange', function () {
            var t = tabFromHash();
            if (t !== S.tab) { S.tab = t; render(); }
            refresh();
        });
    }

    function tabFromHash() {
        var t = location.hash.replace('#', '');
        return ['verify', 'drop', 'orders', 'refund'].indexOf(t) >= 0 ? t : 'verify';
    }

    function refresh() {
        return Promise.all([
            q(sb.from('po_drops').select('*').order('created_at', { ascending: false })),
            q(sb.from('admin_verification_queue').select('*').eq('pay_channel', 'transfer_jago')),
            q(sb.from('po_refunds').select('*').in('status', ['pending', 'waiting_replacement']).order('created_at', { ascending: true }))
        ]).then(function (r) {
            S.drops = r[0]; S.queue = r[1]; S.refunds = r[2];
            if (!S.dropId || !S.drops.some(function (d) { return d.id === S.dropId; })) S.dropId = S.drops[0] ? S.drops[0].id : null;
            if (S.selected && !S.queue.some(function (x) { return x.id === S.selected; })) S.selected = null;
            var refundIds = S.refunds.map(function (x) { return x.order_id; });
            return Promise.all([
                S.dropId ? q(sb.from('po_admin_orders').select('*').eq('drop_id', S.dropId).order('created_at', { ascending: false })) : [],
                S.dropId ? P.stats(S.dropId) : null,
                refundIds.length ? q(sb.from('po_admin_orders').select('id,order_number,full_name,user_phone,drop_id').in('id', refundIds)) : []
            ]);
        }).then(function (r) {
            S.orders = r[0]; S.stats = r[1];
            S.refundOrders = {};
            r[2].forEach(function (o) { S.refundOrders[o.id] = o; });
            render();
        }).catch(function (e) {
            root.innerHTML = P.missing(e)
                ? P.alertBox('warn', '<b>Database PO belum dipasang.</b> Migrasi 0003 &amp; 0004 (repo Nabung HP) perlu diterapkan dulu ke Supabase.')
                : P.alertBox('danger', esc(P.msg(e)));
        });
    }
    var drop = function () { return S.drops.filter(function (d) { return d.id === S.dropId; })[0]; };

    function render() {
        var pendingRefunds = S.refunds.filter(function (r) { return r.status === 'pending'; }).length;
        var tab = function (id, label, count) {
            return '<button type="button" class="tab" role="tab" data-tab="' + id + '" aria-selected="' + (S.tab === id) + '">' + label +
                (count ? '<span class="badge badge-red">' + count + '</span>' : '') + '</button>';
        };
        root.innerHTML = '<div class="flex flex-wrap items-center gap-3 mb-8"><div class="tabs w-full sm:w-auto sm:flex-1 min-w-0" role="tablist" aria-label="Bagian admin">' +
            tab('verify', 'Verifikasi', S.queue.length) + tab('drop', 'Drop') + tab('orders', 'Pesanan') + tab('refund', 'Refund', pendingRefunds) + '</div>' +
            '<button type="button" class="btn btn-outline btn-sm shrink-0 ml-auto" id="adm-reload" title="Ambil data terbaru">Muat ulang</button></div><div id="adm-view"></div>';
        var view = $('#adm-view');
        P.showActiveTab($('[role=tablist]', root));
        if (S.tab === 'verify') renderVerify(view);
        else if (S.tab === 'drop') renderDrop(view);
        else if (S.tab === 'orders') renderOrders(view);
        else renderRefunds(view);
        $$('[data-tab]', root).forEach(function (b) {
            b.addEventListener('click', function () { S.tab = b.getAttribute('data-tab'); history.replaceState(null, '', '#' + S.tab); render(); refresh(); });
        });
        var reload = $('#adm-reload');
        if (reload) reload.addEventListener('click', function () { setBusyText(reload); refresh(); });
    }
    function setBusyText(b) {
        b.disabled = true;
        b.textContent = 'Memuat…';
    }
    function dropChips(includeNew) {
        return '<div class="flex gap-2 overflow-x-auto pb-2 mb-6">' + S.drops.map(function (d) {
            var on = d.id === S.dropId && !(includeNew && S.editing === 'new');
            return '<button type="button" class="chip-choice whitespace-nowrap text-sm" data-drop="' + d.id + '" aria-pressed="' + on + '">' + esc(d.name) +
                ' <span class="opacity-60 font-semibold">· ' + esc(P.PHASE[d.phase]) + '</span></button>';
        }).join('') + (includeNew ? '<button type="button" class="chip-choice whitespace-nowrap text-sm text-anol-red-light" data-drop="new" aria-pressed="' + (S.editing === 'new') + '">+ Drop baru</button>' : '') + '</div>';
    }
    function bindChips(view) {
        $$('[data-drop]', view).forEach(function (b) {
            b.addEventListener('click', function () {
                var id = b.getAttribute('data-drop');
                if (id === 'new') { S.editing = 'new'; return render(); }
                S.editing = false; S.dropId = id; S.filter = 0;
                root.innerHTML = P.loadingHtml('Memuat…');
                refresh();
            });
        });
    }

    /* ── Verifikasi pembayaran PO ── */
    function amountHtml(n, cls) {
        var f = num(n).toLocaleString('id-ID');
        return '<span class="font-display tabular ' + (cls || '') + '">Rp' + esc(f.slice(0, -3)) + '<span class="bg-[color:var(--c-warn)] text-anol-black px-1">' + esc(f.slice(-3)) + '</span></span>';
    }
    function renderVerify(view) {
        if (!S.queue.length) {
            view.innerHTML = P.emptyCard('SEMUA SUDAH DIVERIFIKASI', 'Belum ada bukti transfer PO yang menunggu. Bukti baru muncul di sini begitu pembeli mengunggahnya.');
            return;
        }
        if (!S.selected) S.selected = S.queue[0].id;
        view.innerHTML = '<div class="grid gap-8 lg:grid-cols-[340px_minmax(0,1fr)]"><div>' +
            '<label class="form-label" for="mut-amount">Cari nominal dari mutasi Jago</label><input id="mut-amount" class="form-field font-mono" inputmode="numeric" placeholder="mis. 75.123">' +
            '<p id="mut-result" class="form-hint" aria-live="polite">Ketik nominal persis dari mutasi untuk menemukan tagihannya.</p>' +
            '<ul class="mt-5 space-y-3">' + S.queue.map(function (x) {
                return '<li><button type="button" class="w-full text-left border-2 p-4 ' + (x.id === S.selected ? 'border-white bg-anol-dark' : 'border-anol-gray hover:border-anol-line') + '" data-pick="' + x.id + '">' +
                    '<span class="flex justify-between gap-3"><b class="truncate">' + esc(x.full_name || 'Tanpa nama') + '</b>' + amountHtml(x.amount, 'text-sm') + '</span>' +
                    '<span class="block text-xs text-anol-muted mt-1 truncate">' + esc(x.plan_title) + '</span>' +
                    '<span class="block text-xs text-anol-muted mt-1">' + esc(P.fmtDateTime(x.submitted_at)) + '</span></button></li>';
            }).join('') + '</ul></div><div id="v-detail"></div></div>';
        $$('[data-pick]', view).forEach(function (b) { b.addEventListener('click', function () { S.selected = b.getAttribute('data-pick'); renderVerify(view); }); });
        $('#mut-amount').addEventListener('input', function (e) {
            var n = Number(e.target.value.replace(/\D/g, '')) || 0, hit = S.queue.filter(function (x) { return num(x.amount) === n; })[0];
            $('#mut-result').innerHTML = !n ? 'Ketik nominal persis dari mutasi untuk menemukan tagihannya.' : hit ? '<b class="text-[color:var(--c-ok)]">Cocok:</b> ' + esc(hit.full_name) + ' · ' + esc(hit.invoice_number) : 'Tidak ada tagihan dengan nominal ini di antrian.';
            if (hit && hit.id !== S.selected) { S.selected = hit.id; renderVerify(view); $('#mut-amount').value = e.target.value; $('#mut-amount').focus(); }
        });
        renderDetail($('#v-detail'), S.queue.filter(function (x) { return x.id === S.selected; })[0]);
    }
    function renderDetail(el, x) {
        el.innerHTML = '<div class="card-ink p-6 md:p-8"><div class="flex flex-wrap items-start justify-between gap-4"><div class="min-w-0">' +
            '<p class="font-mono text-xs text-anol-muted">' + esc(x.invoice_number) + '</p><h2 class="font-display text-2xl mt-1 break-words">' + esc(x.full_name || 'Tanpa nama') + '</h2>' +
            '<p class="text-sm text-anol-muted mt-1">' + esc(x.plan_title) + '</p>' +
            (x.phone ? '<a class="link-inline text-sm" target="_blank" rel="noopener" href="https://wa.me/' + esc(x.phone) + '">WA ' + esc(x.phone) + '</a>' : '') + '</div>' +
            '<div class="text-right"><p class="text-xs text-anol-muted">Harus ada di mutasi</p><p class="text-3xl mt-1">' + amountHtml(x.amount) + '</p>' +
            '<p class="text-xs text-anol-muted mt-1">' + rp(x.base_amount) + ' + kode ' + P.pad3(x.unique_code) + '</p></div></div>' +
            (x.fraud_strikes > 0 ? P.alertBox('danger', 'Pembeli ini pernah ' + x.fraud_strikes + '× mengunggah bukti yang ditandai palsu. Periksa lebih teliti.', 'mt-5') : '') +
            '<div class="grid gap-6 md:grid-cols-2 mt-6"><div><p class="form-label">Bukti transfer</p><div id="v-proof" class="border-2 border-anol-gray min-h-[160px] flex items-center justify-center">' + P.loadingHtml('Memuat gambar…') + '</div>' +
            '<dl class="text-sm mt-4 border-2 border-anol-gray px-4">' + P.info('No. referensi', '<span class="font-mono break-all">' + esc(x.dana_reference) + '</span>') + P.info('Dikirim', esc(P.fmtDateTime(x.submitted_at))) +
            P.info('Duplikat file', '<span class="text-[color:var(--c-ok)]">unik (SHA-256)</span>') + '</dl></div>' +
            '<div><p class="form-label">Checklist cek ganda</p><ul class="space-y-3">' + CHECKS.map(function (c, i) {
                return '<li><label class="form-check"><input type="checkbox" data-check="' + i + '"><span>' + esc(c) + '</span></label></li>';
            }).join('') + '</ul>' +
            P.alertBox('info', 'Cek mutasi kantong PO di aplikasi Jago. Transfer bank tanpa potongan MDR.', 'mt-5 text-sm') +
            '<div id="v-actions" class="mt-6"></div></div></div></div>';
        if (x.proof_path) {
            sb.storage.from('payment-proofs').createSignedUrl(x.proof_path, 600).then(function (r) {
                var box = $('#v-proof');
                if (!box) return;
                box.innerHTML = r.error || !r.data ? '<p class="text-anol-muted p-4 text-sm">Gambar tidak bisa dimuat (' + esc(P.msg(r.error)) + '). Tolak dengan alasan "Bukti tidak terbaca".</p>'
                    : '<a href="' + esc(r.data.signedUrl) + '" target="_blank" rel="noopener" title="Buka ukuran penuh"><img src="' + esc(r.data.signedUrl) + '" alt="Bukti transfer ' + esc(x.invoice_number) + '" class="w-full"></a>';
            });
        } else $('#v-proof').innerHTML = '<p class="text-anol-muted p-4 text-sm">Tidak ada file bukti.</p>';
        var actions = $('#v-actions');
        var idle = function () {
            var all = $$('[data-check]', el).every(function (c) { return c.checked; });
            actions.innerHTML = '<div class="flex flex-col-reverse sm:flex-row gap-3"><button type="button" class="btn btn-outline btn-sm text-anol-red-light sm:flex-1" id="v-reject">Tolak</button>' +
                '<button type="button" class="btn btn-primary sm:flex-[2]" id="v-approve" ' + (all ? '' : 'disabled') + '>' + icon('i-check') + 'Approve Pembayaran</button></div>' +
                (all ? '' : '<p class="form-hint text-center mt-3">Centang semua checklist untuk mengaktifkan Approve.</p>');
            $('#v-approve').addEventListener('click', function (e) {
                P.setBusy(e.currentTarget, true);
                run(sb.rpc('admin_verify_payment', { p_payment_id: x.id, p_action: 'approve' }), 'Pembayaran ' + rp(x.amount) + ' disetujui.');
            });
            $('#v-reject').addEventListener('click', rejectForm);
        };
        var rejectForm = function () {
            actions.innerHTML = '<div class="border-2 border-anol-red-light p-4 space-y-4"><div><label class="form-label" for="v-reason">Alasan penolakan (dilihat pembeli)</label>' +
                '<select id="v-reason" class="form-field">' + REJECT.map(function (r) { return '<option>' + esc(r) + '</option>'; }).join('') + '</select></div>' +
                '<label class="form-check"><input type="checkbox" id="v-fraud"><span>Tandai sebagai <b>bukti palsu</b> (+1 strike; strike ke-2 = akun otomatis dibekukan)</span></label>' +
                '<div class="flex flex-col-reverse sm:flex-row gap-3"><button type="button" class="btn btn-outline btn-sm sm:flex-1" id="v-cancel">Batal</button>' +
                '<button type="button" class="btn btn-primary btn-sm sm:flex-[2]" id="v-do-reject">Tolak Pembayaran</button></div></div>';
            $('#v-reason').addEventListener('change', function (e) { if (/palsu/.test(e.target.value)) $('#v-fraud').checked = true; });
            $('#v-cancel').addEventListener('click', idle);
            $('#v-do-reject').addEventListener('click', function (e) {
                P.setBusy(e.currentTarget, true);
                run(sb.rpc('admin_verify_payment', { p_payment_id: x.id, p_action: 'reject', p_note: $('#v-reason').value, p_mark_fraud: $('#v-fraud').checked }), 'Pembayaran ditolak. Pembeli diminta upload ulang.');
            });
        };
        $$('[data-check]', el).forEach(function (c) { c.addEventListener('change', idle); });
        idle();
    }

    /* ── Drop: tahap, ringkasan, ubah data ── */
    function renderDrop(view) {
        var d = drop();
        if (S.editing === 'new' || !d) {
            view.innerHTML = dropChips(true) + formHtml(null);
            bindChips(view); bindForm(view, null);
            return;
        }
        var count = function (s) { return S.orders.filter(function (o) { return o.status === s; }).length; };
        var collected = S.orders.reduce(function (t, o) { return t + num(o.paid_total); }, 0);
        var deadline = P.settlementDeadline(d);
        var overdue = deadline && Date.now() > deadline.getTime() && (d.phase === 'settlement' || d.phase === 'shipping');
        var actions = PHASE_ACTIONS[d.phase].filter(function (a) { return a.to !== 'draft' || S.orders.length === 0; });
        var st = S.stats || { quota: d.quota, taken: 0, remaining: d.quota };
        var stat = function (l, v, h) { return '<div class="border-2 border-anol-gray p-4"><p class="text-[11px] font-extrabold uppercase tracking-[0.14em] text-anol-muted">' + l + '</p><p class="font-display text-2xl mt-2 tabular">' + v + '</p>' + (h ? '<p class="text-xs text-anol-muted mt-1">' + h + '</p>' : '') + '</div>'; };
        view.innerHTML = dropChips(true) +
            '<section class="card-ink p-6 md:p-8"><div class="flex flex-wrap items-start justify-between gap-6"><div><p class="form-label">Tahap sekarang</p>' +
            '<p class="font-display text-3xl">' + esc(P.PHASE[d.phase]).toUpperCase() + '</p><p class="text-sm text-anol-muted mt-2">' +
            (d.po_closes_at ? 'Masa PO ditutup ' + esc(P.fmtDateTime(d.po_closes_at)) + ' · ' : '') + (deadline ? 'Batas pelunasan ' + esc(P.fmtDateTime(deadline)) + ' · ' : '') +
            '<a class="link-inline" target="_blank" href="po-drop.html?d=' + encodeURIComponent(d.slug) + '">Lihat halaman publik ↗</a></p></div>' +
            '<div class="flex flex-wrap gap-3">' + (overdue ? '<button type="button" class="btn btn-light btn-sm" id="d-overdue">Lepas slot yang belum lunas</button>' : '') +
            '<button type="button" class="btn btn-outline btn-sm" id="d-edit">' + icon('i-pencil') + 'Ubah data drop</button>' +
            actions.map(function (a, i) { return '<button type="button" class="btn ' + (a.secondary ? 'btn-outline' : 'btn-primary') + ' btn-sm" data-phase="' + i + '">' + esc(a.label) + '</button>'; }).join('') + '</div></div>' +
            '<ol class="flex flex-wrap gap-2 mt-6" aria-label="Urutan tahap">' + PHASE_ORDER.map(function (p) {
                return '<li class="badge ' + (p === d.phase ? 'badge-red' : 'badge-muted') + '"' + (p === d.phase ? ' aria-current="step"' : '') + '>' + esc(P.PHASE[p]) + '</li>';
            }).join('') + '</ol></section>' +
            (S.editing ? '<div class="mt-8">' + formHtml(d) + '</div>' : '') +
            '<div class="grid grid-cols-2 lg:grid-cols-5 gap-3 mt-8">' + stat('Slot terpakai', st.taken + '/' + st.quota, 'sisa ' + st.remaining) + stat('DP lunas', count('dp_paid'), 'belum pelunasan') +
            stat('Lunas / dikirim', count('paid') + ' / ' + count('shipped')) + stat('Slot dilepas', count('released'), 'menunggu pengganti') + stat('Dana masuk', rp(collected), 'gross, di Kantong Jago PO') + '</div>' +
            '<p class="text-sm text-anol-muted mt-8 leading-relaxed">Alur: <b class="text-white">Tersembunyi</b> (tidak terlihat publik) → <b class="text-white">Segera hadir</b> (pengumuman + hitung mundur, belum bisa pesan) → <b class="text-white">PO dibuka</b> → Produksi → Pelunasan → Pengiriman → <b class="text-white">Selesai</b>. Menu PO di situs hanya muncul saat ada drop dari Segera hadir sampai Pengiriman.</p>';
        bindChips(view);
        $$('[data-phase]', view).forEach(function (b) {
            b.addEventListener('click', function () {
                var a = actions[Number(b.getAttribute('data-phase'))];
                if (!window.confirm(a.confirm)) return;
                P.setBusy(b, true);
                run(sb.rpc('po_admin_set_phase', { p_drop_id: d.id, p_phase: a.to }), 'Tahap diubah ke "' + P.PHASE[a.to] + '".');
            });
        });
        $('#d-edit').addEventListener('click', function () { S.editing = !S.editing; renderDrop(view); });
        var ov = $('#d-overdue');
        if (ov) ov.addEventListener('click', function () {
            if (!window.confirm('Lepas semua slot yang belum lunas? Pemiliknya mendapat DP kembali setelah slot dibayar pembeli lain.')) return;
            P.setBusy(ov, true);
            run(sb.rpc('po_admin_release_overdue', { p_drop_id: d.id }), function (n) { return (n || 0) + ' slot dilepas otomatis.'; });
        });
        if (S.editing) bindForm(view, d);
    }
    /** ISO → "YYYY-MM-DDTHH:mm" waktu WIB untuk input datetime-local */
    var toWib = function (iso) { return iso ? new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' }).replace(' ', 'T').slice(0, 16) : ''; };
    var fromWib = function (v) { if (!v) return null; var d = new Date(v + ':00+07:00'); return isNaN(d.getTime()) ? undefined : d.toISOString(); };
    var slugify = function (s) { return s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40); };
    function formHtml(d) {
        var v = function (k, def) { return esc(d && d[k] != null ? d[k] : def); };
        var text = function (id, label, value, ph, hint) { return '<div><label class="form-label" for="' + id + '">' + label + '</label><input id="' + id + '" class="form-field" value="' + value + '" placeholder="' + (ph || '') + '">' + (hint ? '<p class="form-hint" id="' + id + '-hint">' + hint + '</p>' : '') + '</div>'; };
        var number = function (id, label, value, hint) { return '<div><label class="form-label" for="' + id + '">' + label + '</label><input id="' + id + '" class="form-field font-mono" inputmode="numeric" value="' + value + '">' + (hint ? '<p class="form-hint">' + hint + '</p>' : '') + '</div>'; };
        var date = function (id, label, type, value, hint) { return '<div><label class="form-label" for="' + id + '">' + label + '</label><input id="' + id + '" type="' + type + '" class="form-field" value="' + esc(value) + '">' + (hint ? '<p class="form-hint">' + hint + '</p>' : '') + '</div>'; };
        return '<form id="drop-form" class="card-ink p-6 md:p-8 space-y-6" novalidate><div><h2 class="font-display text-2xl">' + (d ? 'UBAH DATA: ' + esc(d.name).toUpperCase() : 'DROP BARU') + '</h2>' +
            '<p class="text-sm text-anol-muted mt-2">' + (d ? 'Perubahan harga hanya berlaku untuk pesanan baru.' : 'Drop baru dibuat dalam keadaan Tersembunyi. Tampilkan lewat tombol tahap setelah disimpan.') + '</p></div>' +
            '<div class="grid gap-5 sm:grid-cols-2">' + text('f-name', 'Nama drop *', v('name', ''), 'Devotion') +
            text('f-slug', 'Alamat halaman (slug) *', v('slug', ''), 'devotion', 'anolystic.site/po-drop.html?d=' + v('slug', '…')) +
            text('f-subtitle', 'Subjudul', v('subtitle', ''), 'Limited Vol. 1 · 200 pcs · Tidak diproduksi ulang') +
            text('f-image', 'URL gambar', v('image_url', ''), 'https://anolystic.site/images/…') + '</div>' +
            '<div><label class="form-label" for="f-desc">Deskripsi</label><textarea id="f-desc" class="form-field" rows="3">' + v('description', '') + '</textarea></div>' +
            '<div class="grid gap-5 grid-cols-2 lg:grid-cols-5">' + number('f-price', 'Harga (Rp) *', v('price', 150000)) + number('f-dp', 'DP (%)', v('dp_percent', 50), '10–90') +
            number('f-ship', 'Ongkir flat (Rp)', v('shipping_fee', 0), '0 = gratis') + number('f-quota', 'Kuota (pcs) *', v('quota', 200)) + number('f-max', 'Maks. per akun', v('max_per_user', 2)) + '</div>' +
            text('f-sizes', 'Ukuran (pisahkan dengan koma)', esc(d ? d.sizes.join(', ') : 'S, M, L, XL'), 'S, M, L, XL') +
            '<div class="grid gap-5 sm:grid-cols-3">' + date('f-release', 'PO dibuka (WIB)', 'datetime-local', toWib(d && d.release_at), 'Untuk hitung mundur Segera hadir') +
            date('f-close', 'Masa PO ditutup (WIB)', 'datetime-local', toWib(d && d.po_closes_at), 'Batas batal 100%') +
            date('f-promise', 'Janji mulai kirim', 'date', (d && d.promised_ship_date) || '', 'Telat > toleransi = boleh batal 100%') + '</div>' +
            '<details class="border-2 border-anol-gray p-4"><summary class="font-bold cursor-pointer min-h-[44px] flex items-center">Pengaturan lanjutan</summary><div class="grid gap-5 grid-cols-2 lg:grid-cols-4 mt-4">' +
            number('f-ttl', 'Batas tagihan (jam)', v('invoice_ttl_hours', 24)) + number('f-settle', 'Lama pelunasan (hari)', v('settlement_days', 7)) +
            number('f-grace', 'Toleransi telat (hari)', v('delay_grace_days', 14)) + number('f-keep', 'DP hangus setelah (hari)', v('release_keep_days', 30)) + '</div></details>' +
            '<div id="drop-err" aria-live="assertive"></div><div class="flex flex-col-reverse sm:flex-row gap-3">' + (d ? '<button type="button" class="btn btn-outline btn-sm" id="f-cancel">Batal</button>' : '') +
            '<button type="submit" class="btn btn-primary">' + (d ? 'Simpan perubahan' : 'Buat drop (tersembunyi)') + '</button></div></form>';
    }
    function bindForm(view, d) {
        var form = $('#drop-form', view), slugTouched = !!d;
        var val = function (id) { return $('#' + id, form).value; };
        var int = function (id) { return Number(val(id).replace(/\D/g, '')) || 0; };
        $('#f-name', form).addEventListener('input', function (e) { if (!slugTouched) { $('#f-slug', form).value = slugify(e.target.value); $('#f-slug-hint', form).textContent = 'anolystic.site/po-drop.html?d=' + ($('#f-slug', form).value || '…'); } });
        $('#f-slug', form).addEventListener('input', function (e) { slugTouched = true; $('#f-slug-hint', form).textContent = 'anolystic.site/po-drop.html?d=' + (e.target.value || '…'); });
        var cancel = $('#f-cancel', form);
        if (cancel) cancel.addEventListener('click', function () { S.editing = false; render(); });
        form.addEventListener('submit', function (e) {
            e.preventDefault();
            var err = $('#drop-err', form), btn = form.querySelector('[type=submit]');
            var sizes = val('f-sizes').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
            var slug = val('f-slug').trim().toLowerCase();
            var row = {
                name: val('f-name').trim(), slug: slug, subtitle: val('f-subtitle').trim() || null, description: val('f-desc').trim() || null, image_url: val('f-image').trim() || null,
                price: int('f-price'), dp_percent: int('f-dp'), shipping_fee: int('f-ship'), quota: int('f-quota'), max_per_user: int('f-max'), sizes: sizes,
                release_at: fromWib(val('f-release')), po_closes_at: fromWib(val('f-close')), promised_ship_date: val('f-promise') || null,
                invoice_ttl_hours: int('f-ttl'), settlement_days: int('f-settle'), delay_grace_days: int('f-grace'), release_keep_days: int('f-keep')
            };
            var problem = row.name.length < 2 ? 'Nama drop wajib diisi.'
                : !/^[a-z0-9-]{2,40}$/.test(slug) ? 'Alamat (slug) hanya huruf kecil, angka, dan tanda minus, mis. jaket-gang.'
                    : !(row.price > 0) ? 'Harga wajib diisi.' : !(row.quota > 0) ? 'Kuota wajib diisi.'
                        : row.dp_percent < 10 || row.dp_percent > 90 ? 'DP harus 10–90%.' : row.max_per_user < 1 || row.max_per_user > 10 ? 'Maks. per akun harus 1–10.'
                            : !sizes.length ? 'Isi minimal satu ukuran.' : row.invoice_ttl_hours < 1 || row.invoice_ttl_hours > 72 ? 'Batas tagihan harus 1–72 jam.'
                                : row.release_at === undefined ? 'Tanggal PO dibuka tidak valid.' : row.po_closes_at === undefined ? 'Tanggal tutup PO tidak valid.'
                                    : row.release_at && row.po_closes_at && row.po_closes_at <= row.release_at ? 'Tanggal tutup PO harus setelah tanggal PO dibuka.' : '';
            if (problem) return P.showError(err, problem);
            P.setBusy(btn, true, 'Menyimpan…');
            var req = d ? sb.from('po_drops').update(row).eq('id', d.id).select('id').single() : sb.from('po_drops').insert(row).select('id').single();
            req.then(function (r) {
                if (r.error) { P.setBusy(btn, false); return P.showError(err, r.error.code === '23505' ? 'Alamat (slug) sudah dipakai drop lain.' : P.msg(r.error)); }
                S.editing = false; S.dropId = r.data.id;
                P.toast(d ? 'Data drop tersimpan.' : 'Drop baru dibuat (tersembunyi).');
                refresh();
            });
        });
    }

    /* ── Pesanan ── */
    function renderOrders(view) {
        var d = drop();
        if (!d) { view.innerHTML = P.emptyCard('BELUM ADA DROP', 'Buat drop dulu di tab Drop.'); return; }
        var forfeitFrom = d.shipping_started_at ? new Date(d.shipping_started_at).getTime() + d.release_keep_days * 864e5 : null;
        var canForfeit = forfeitFrom && Date.now() > forfeitFrom;
        var shown = S.orders.filter(function (o) { return FILTERS[S.filter][1](o.status); });
        view.innerHTML = dropChips(false) + '<div class="flex flex-wrap gap-2 mb-6" role="group" aria-label="Saring pesanan">' + FILTERS.map(function (f, i) {
            return '<button type="button" class="chip-choice text-sm" data-filter="' + i + '" aria-pressed="' + (i === S.filter) + '">' + f[0] + ' <span class="opacity-60">' + S.orders.filter(function (o) { return f[1](o.status); }).length + '</span></button>';
        }).join('') + '</div>' +
            (shown.length ? '<ul class="space-y-4">' + shown.map(function (o) { return orderRow(o, d, canForfeit); }).join('') + '</ul>' : P.emptyCard('KOSONG', 'Tidak ada pesanan di filter ini.'));
        bindChips(view);
        $$('[data-filter]', view).forEach(function (b) { b.addEventListener('click', function () { S.filter = Number(b.getAttribute('data-filter')); renderOrders(view); }); });
        view.onclick = function (e) {
            var b = e.target.closest('[data-oact]');
            if (!b) return;
            var li = b.closest('[data-oid]'), id = li.getAttribute('data-oid'), num_ = li.getAttribute('data-onum'), act = b.getAttribute('data-oact');
            if (act === 'ship') {
                $('[data-shipform]', li).hidden = false; b.hidden = true; $('[data-courier]', li).focus();
            } else if (act === 'ship-go') {
                var courier = $('[data-courier]', li).value.trim(), track = $('[data-track]', li).value.trim();
                if (!courier || !track) return P.toast('Isi kurir dan nomor resi.', true);
                P.setBusy(b, true);
                run(sb.rpc('po_admin_ship', { p_order_id: id, p_courier: courier, p_tracking: track }), num_ + ' ditandai dikirim.');
            } else if (act === 'forfeit') {
                if (!window.confirm('Tandai DP ' + num_ + ' hangus?')) return;
                run(sb.rpc('po_admin_forfeit', { p_order_id: id }), 'DP ditandai hangus.');
            } else if (act === 'cancel') {
                var note = window.prompt('Alasan pembatalan oleh admin (dilihat pembeli). Semua yang sudah dibayar kembali 100%.');
                if (note && note.trim()) run(sb.rpc('po_admin_cancel', { p_order_id: id, p_note: note.trim() }), num_ + ' dibatalkan, refund 100% dibuat.');
            }
        };
    }
    function orderRow(o, d, canForfeit) {
        var wa = String(o.ship_phone || '').replace(/^0/, '62');
        var cancellable = ['cancelled', 'refunded', 'expired', 'replaced', 'forfeited'].indexOf(o.status) === -1;
        return '<li class="card-ink p-5" data-oid="' + o.id + '" data-onum="' + esc(o.order_number) + '"><div class="flex flex-wrap items-start justify-between gap-4"><div class="min-w-0">' +
            '<p class="font-bold">' + (o.edition_no ? '<span class="font-display text-anol-red-light mr-2">No. ' + P.pad3(o.edition_no) + '/' + d.quota + '</span>' : '') + esc(o.full_name) + ' · ' + esc(o.size) +
            (o.kind === 'takeover' ? ' <span class="badge badge-muted ml-1">ambil alih</span>' : '') + '</p>' +
            '<p class="font-mono text-xs text-anol-muted mt-1">' + esc(o.order_number) + '</p>' +
            '<p class="text-sm text-anol-muted mt-2">Kirim ke ' + esc(o.ship_name) + ' · <a class="link-inline" target="_blank" rel="noopener" href="https://wa.me/' + esc(wa) + '">' + esc(o.ship_phone) + '</a> · ' + esc(o.ship_address) + '</p>' +
            (o.tracking_number ? '<p class="text-sm mt-1 text-[color:var(--c-info)]">' + esc(o.courier) + ' · ' + esc(o.tracking_number) + '</p>' : '') + '</div>' +
            '<div class="text-right">' + P.statusBadge(o.status) + '<p class="text-xs text-anol-muted mt-2">dibayar ' + rp(o.paid_total) + '</p></div></div>' +
            '<div class="flex flex-wrap gap-3 mt-4">' +
            (o.status === 'paid' ? '<button type="button" class="btn btn-light btn-sm" data-oact="ship">' + icon('i-truck') + 'Input resi &amp; kirim</button>' : '') +
            (o.status === 'released' && canForfeit ? '<button type="button" class="btn btn-outline btn-sm text-anol-red-light" data-oact="forfeit">DP hangus</button>' : '') +
            (cancellable ? '<button type="button" class="btn btn-outline btn-sm" data-oact="cancel">Batalkan &amp; refund 100%</button>' : '') + '</div>' +
            (o.status === 'paid' ? '<div class="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)_auto] mt-4" data-shipform hidden><input class="form-field" data-courier placeholder="Kurir (JNE, J&amp;T…)" aria-label="Kurir">' +
                '<input class="form-field font-mono" data-track placeholder="No. resi" aria-label="Nomor resi"><button type="button" class="btn btn-primary btn-sm" data-oact="ship-go">Kirim</button></div>' : '') + '</li>';
    }

    /* ── Refund ── */
    function renderRefunds(view) {
        var pending = S.refunds.filter(function (r) { return r.status === 'pending'; });
        var waiting = S.refunds.length - pending.length;
        view.innerHTML = '<p class="text-anol-muted mb-6">Transfer dari Kantong Jago PO ke rekening di bawah, lalu isi no. referensi transfernya. Refund PO selalu 100%.</p>' +
            (pending.length ? '<ul class="space-y-4">' + pending.map(function (r) {
                var o = S.refundOrders[r.order_id] || {};
                return '<li class="card-ink p-5" data-rid="' + r.id + '"><div class="flex flex-wrap items-start justify-between gap-4"><div class="min-w-0 text-sm">' +
                    '<p class="font-bold text-base">' + esc(o.full_name || 'Pembeli') + ' · <span class="font-mono text-xs">' + esc(o.order_number || '') + '</span></p>' +
                    '<p class="text-anol-muted mt-1">' + esc(P.REFUND_REASON[r.reason]) + ' · diajukan ' + esc(P.fmtDateTime(r.created_at)) + '</p>' +
                    (r.account_number ? '<p class="font-mono mt-2 break-all">' + esc(r.bank_name) + ' · ' + esc(r.account_number) + ' · a.n. ' + esc(r.account_holder) + '</p>'
                        : '<p class="font-bold mt-2 text-[color:var(--c-warn)]">Pembeli belum mengisi rekening tujuan.' + (o.user_phone ? ' <a class="link-inline" target="_blank" rel="noopener" href="https://wa.me/' + esc(o.user_phone) + '">Hubungi via WA</a>' : '') + '</p>') + '</div>' +
                    '<p class="font-display text-2xl tabular">' + rp(r.amount) + '</p></div>' +
                    (r.account_number ? '<div class="flex flex-col sm:flex-row gap-3 mt-4"><input class="form-field font-mono" data-ref placeholder="No. referensi transfer" aria-label="Nomor referensi transfer">' +
                        '<button type="button" class="btn btn-primary btn-sm shrink-0" data-disburse>Sudah ditransfer</button></div>' : '') + '</li>';
            }).join('') + '</ul>' : P.emptyCard('TIDAK ADA REFUND', 'Tidak ada pengembalian dana yang menunggu transfer.')) +
            (waiting ? '<p class="text-sm text-anol-muted mt-6">+ ' + waiting + ' refund menunggu slotnya diambil alih pembeli lain (otomatis pindah ke daftar di atas).</p>' : '');
        $$('[data-disburse]', view).forEach(function (b) {
            b.addEventListener('click', function () {
                var li = b.closest('[data-rid]'), ref = $('[data-ref]', li).value.trim();
                if (ref.length < 4) return P.toast('Isi nomor referensi transfer.', true);
                P.setBusy(b, true);
                run(sb.rpc('po_admin_disburse_refund', { p_refund_id: li.getAttribute('data-rid'), p_ref: ref }), 'Refund ditandai sudah ditransfer.');
            });
        });
    }
})();
