/* PTIT ParkQR – app sinh viên. Không framework: mỗi tab là 1 hàm render() trả về HTML,
   nút bấm dùng data-act="tên" data-arg="x" → acts.tên(arg). Dữ liệu từ máy chủ luôn qua esc(). */
{
  const A = PQ.client('student'), f = PQ.fmt, esc = PQ.esc;
  const $ = id => document.getElementById(id);
  const DAY = 864e5;

  /* ---------- trạng thái ---------- */
  const S = {
    me: null, zones: [], cfg: { topupAmounts: [] },
    tab: 'qr', sel: null,
    qr: null, qrBusy: false, qrErr: '',
    hist: null, tx: null,
    zonesAt: 0, online: true,
  };
  try { S.tab = localStorage.getItem('parkqr-tab') || 'qr'; } catch {}
  let sock = null, busy = false;

  /* ---------- tiện ích ---------- */
  let tt;
  function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => el.classList.remove('on'), 3000); }
  function modal(html) { const o = $('ov'); o.innerHTML = '<div class="sheet" role="dialog" aria-modal="true">' + html + '</div>'; o.hidden = false; o.querySelector('button')?.focus({ preventScroll: true }); }
  function close() { const o = $('ov'); o.hidden = true; o.innerHTML = ''; }
  // flash({kind, title, big, lines:[html đã escape], btn:{label, act, arg}})
  function flash(o) {
    const k = o.kind || 'ok';
    const col = { ok: 'var(--green)', warn: 'var(--orange)', bad: 'var(--red)' }[k], sym = { ok: '✓', warn: '!', bad: '×' }[k];
    modal('<div class="flash"><div class="mark" style="background:' + col + '" aria-hidden="true">' + sym + '</div>' +
      '<div class="h">' + o.title + '</div>' + (o.big ? '<div class="big">' + o.big + '</div>' : '') +
      (o.lines || []).map(l => '<p class="muted" style="margin:6px 0">' + l + '</p>').join('') +
      (o.btn ? '<button class="btn alt" data-act="' + o.btn.act + '" data-arg="' + (o.btn.arg || '') + '">' + o.btn.label + '</button>' : '') +
      '<button class="btn ghost" data-act="close">Đóng</button></div>');
  }
  const wait = msg => modal('<div class="loading" style="padding:24px 0"><div class="spin"></div><div class="h">' + msg + '</div><p class="muted">Giả lập ngân hàng, không có giao dịch thật.</p></div>');
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const passOn = () => S.me && S.me.passUntil > Date.now();

  // gọi API: lỗi mạng → câu tiếng Việt; 401 → client tự gọi onLogout
  async function call(method, path, body) {
    try { return await A.api(method, path, body); }
    catch (e) {
      if (!e.status) e.message = 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.';
      throw e;
    }
  }
  const fail = e => { if (e.status !== 401) toast(e.message); };

  /* ---------- biểu tượng tab ---------- */
  const svg = p => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  const TABS = {
    qr: { title: 'PTIT ParkQR', label: 'Mã QR', icon: svg('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20v.01M17 20h4v-3"/>') },
    spots: { title: 'Chỗ trống', label: 'Chỗ trống', icon: svg('<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9.5 17V7h3.5a3 3 0 0 1 0 6H9.5"/>') },
    wallet: { title: 'Ví & vé tháng', label: 'Ví', icon: svg('<path d="M20 7V5a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V6"/><circle cx="16.5" cy="13.5" r="1.2"/>') },
    history: { title: 'Lịch sử gửi xe', label: 'Lịch sử', icon: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>') },
  };
  const LOADING = '<div class="loading"><div class="spin"></div>Đang tải…</div>';

  /* ---------- tab Mã QR ---------- */
  const qrLeft = () => S.qr ? Math.max(0, Math.ceil((S.qr.until - Date.now()) / 1000)) : 0;
  const since = t => f.dur(Date.now() - t);

  async function loadQr() {
    if (S.qrBusy) return;
    S.qrBusy = true;
    try {
      const r = await call('GET', '/api/me/qr');
      S.qr = { svg: r.svg, until: Date.now() + Math.max(1, +r.expiresIn || 0) * 1000 };
      S.qrErr = '';
    } catch (e) { S.qrErr = e.message; if (e.status === 401) return; }
    finally { S.qrBusy = false; }
    if (S.tab === 'qr') paintQr();
  }
  function paintQr() {
    const box = $('qr-code'); if (!box) return;
    // svg do thư viện qrcode trên máy chủ sinh ra (chỉ chứa path) – chèn trực tiếp
    if (S.qr && qrLeft() > 0) { box.innerHTML = S.qr.svg; box.classList.remove('stale'); }
    else if (S.qr) box.classList.add('stale');
    else box.innerHTML = S.qrErr ? '<span class="muted bad">' + esc(S.qrErr) + '</span>' : '<div class="spin"></div>';
    const l = $('qr-left'); if (l) l.textContent = qrLeft() || '…';
  }

  function renderQr() {
    const me = S.me, totalFree = S.zones.reduce((a, z) => a + Math.max(0, z.free), 0);
    let h = '<div class="qr-hi"><b>Xin chào, ' + esc(me.name) + '</b><div class="muted">' + esc(me.id) + ' · ' + esc(me.plate) + '</div></div>';
    h += '<div class="card center"><div class="h">Mã gửi xe của bạn</div>' +
      '<div class="qr-box" id="qr-code" role="img" aria-label="Mã QR gửi xe"></div>' +
      '<div>Đưa mã vào máy quét ở cổng</div><div class="muted">Mã tự đổi sau <b class="qr-ring" id="qr-left">…</b> giây</div>' +
      '<div class="muted qr-sun">' + svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>') + 'Tăng độ sáng màn hình để quét nhanh hơn</div></div>';
    if (me.inside) {
      const i = me.inside;
      h += '<div class="card tint"><div class="qr-lbl">Xe của bạn đang trong bãi</div><div class="big">Khu ' + esc(i.zone) + ' · Hàng ' + esc(i.row) + '</div>' +
        '<div class="muted">Gửi lúc ' + f.time(i.tIn) + ' · đã gửi <span id="qr-since">' + since(i.tIn) + '</span></div>' +
        '<button class="btn" data-act="findCar">Chỉ đường tới xe</button></div>';
    } else {
      h += '<div class="card"><div class="h">Bạn chưa gửi xe</div><div class="muted">Quét mã ở cổng vào để gửi xe. Bãi đang còn ' + totalFree + ' chỗ.</div></div>';
    }
    if (passOn()) h += '<p class="muted center qr-note">Vé tháng còn hạn đến <b>' + f.date(me.passUntil) + '</b> · Số dư ví ' + f.money(me.balance) + '</p>';
    else if (me.balance < me.fee) h += '<div class="card"><div class="warn" style="font-weight:700">Số dư ví ' + f.money(me.balance) + ' – không đủ phí ' + f.money(me.fee) + '/lượt</div><div class="muted">Nạp thêm hoặc mua vé tháng trước khi lấy xe.</div><button class="btn alt" data-act="tab" data-arg="wallet">Nạp tiền · Vé tháng</button></div>';
    else h += '<p class="muted center qr-note">Số dư ví: <b>' + f.money(me.balance) + '</b> · phí ' + f.money(me.fee) + '/lượt tự trừ khi ra</p>';
    return h;
  }

  /* ---------- tab Chỗ trống ---------- */
  const lvl = n => n > 10 ? 'ok' : n > 0 ? 'warn' : 'bad';
  const freeTxt = n => n > 0 ? n + ' chỗ' : 'Đầy';
  // sơ đồ minh họa: viewBox 320x250, đường chính dọc ở giữa, cổng ở dưới
  const BOX = { A: [16, 16], B: [176, 16], C: [16, 104], D: [176, 104] }, W = 128, H = 72;
  const PATH = { A: 'M160 226V52H144', B: 'M160 226V52H176', C: 'M160 226V140H144', D: 'M160 226V140H176' };
  const DIR = {
    A: 'Từ cổng đi thẳng qua Khu C khoảng 60 m, rẽ trái vào Khu A.',
    B: 'Từ cổng đi thẳng qua Khu D khoảng 60 m, rẽ phải vào Khu B.',
    C: 'Từ cổng đi thẳng khoảng 30 m, rẽ trái vào Khu C.',
    D: 'Từ cổng đi thẳng khoảng 30 m, rẽ phải vào Khu D.',
  };
  const zoneOf = id => S.zones.find(z => z.id === id);

  function map() {
    const car = S.me.inside && BOX[S.me.inside.zone];
    return '<svg viewBox="0 0 320 250" role="img" aria-label="Sơ đồ bãi xe, đường từ cổng tới Khu ' + esc(S.sel) + '">' +
      '<rect x="146" y="10" width="28" height="222" rx="4" fill="var(--line)"/>' +
      S.zones.filter(z => BOX[z.id]).map(z => {
        const [x, y] = BOX[z.id];
        return '<g class="sp-z ' + lvl(z.free) + (z.id === S.sel ? ' on' : '') + '" data-act="pickZone" data-arg="' + esc(z.id) + '">' +
          '<rect x="' + x + '" y="' + y + '" width="' + W + '" height="' + H + '" rx="10"/>' +
          '<text x="' + (x + 12) + '" y="' + (y + 28) + '" font-size="17" font-weight="800">Khu ' + esc(z.id) + '</text>' +
          '<text x="' + (x + 12) + '" y="' + (y + 52) + '" font-size="14" font-weight="600">' + freeTxt(z.free) + '</text></g>';
      }).join('') +
      (PATH[S.sel] ? '<path d="' + PATH[S.sel] + '" fill="none" stroke="var(--orange)" stroke-width="4" stroke-dasharray="8 6" stroke-linecap="round"/>' : '') +
      (car ? '<g class="sp-car' + (S.me.inside.zone === S.sel ? ' on' : '') + '"><circle cx="' + (car[0] + W - 20) + '" cy="' + (car[1] + 22) + '" r="9" fill="var(--orange)" stroke="#fff" stroke-width="2"/>' +
        '<text x="' + (car[0] + W - 8) + '" y="' + (car[1] + H - 8) + '" font-size="11" font-weight="700" text-anchor="end">Xe của bạn</text></g>' : '') +
      '<rect x="128" y="226" width="64" height="20" rx="6" fill="var(--teal)"/>' +
      '<text x="160" y="241" font-size="12" font-weight="700" text-anchor="middle" style="fill:#fff">Cổng</text></svg>';
  }

  function renderSpots() {
    if (!S.zones.length) return LOADING;
    if (!zoneOf(S.sel)) S.sel = S.me.inside?.zone || [...S.zones].sort((a, b) => b.free - a.free)[0].id;
    const best = [...S.zones].sort((a, b) => b.free - a.free)[0], sel = zoneOf(S.sel);
    const mine = S.me.inside?.zone;
    const cards = S.zones.map(z => {
      const l = lvl(z.free);
      return '<button class="card sp-card" data-act="pickZone" data-arg="' + esc(z.id) + '" aria-pressed="' + (z.id === S.sel) + '">' +
        '<div class="row"><span class="sp-name">Khu ' + esc(z.id) + (mine === z.id ? '<span class="sp-here">Xe của bạn ở đây</span>' : '') +
        '</span><span class="sp-free ' + l + '">' + freeTxt(z.free) + '</span></div>' +
        '<div class="bar"><i style="width:' + Math.min(100, z.used / (z.cap || 1) * 100).toFixed(1) + '%;background:var(--' + l + ')"></i></div>' +
        '<div class="muted" style="margin-top:4px">' + z.used + '/' + z.cap + ' xe đang gửi</div></button>';
    }).join('');
    return '<p class="muted center sp-live"><span class="sp-dot' + (S.online ? '' : ' off') + '" aria-hidden="true"></span>' +
      (S.online ? 'Cập nhật theo thời gian thực' : 'Đang kết nối lại…') + ' · ' + f.time(S.zonesAt || Date.now()) + '</p>' +
      cards +
      '<div class="card sp-map"><div class="muted">Sơ đồ minh họa · chạm vào khu để xem đường đi</div>' + map() +
      '<p class="sp-dir">' + (mine === S.sel ? 'Xe của bạn: Khu ' + esc(mine) + ' · Hàng ' + esc(S.me.inside.row) + '. ' : '') + esc(DIR[S.sel] || 'Từ cổng đi theo biển chỉ dẫn tới Khu ' + S.sel + '.') + '</p></div>' +
      (sel && sel.free <= 0 && best.id !== S.sel && mine !== S.sel ? '<p class="muted">Khu ' + esc(S.sel) + ' đã đầy, khu còn nhiều chỗ nhất: <b>Khu ' + esc(best.id) + '</b> (' + best.free + ' chỗ)</p>' : '');
  }

  /* ---------- tab Ví ---------- */
  function renderWallet() {
    const me = S.me, m = f.money;
    const pass = passOn()
      ? '<div class="h ok">Vé tháng đang dùng</div><div>Còn hạn đến <b>' + f.date(me.passUntil) + '</b> (còn ' + Math.ceil((me.passUntil - Date.now()) / DAY) + ' ngày)</div>' +
        '<p class="muted" style="margin:4px 0 0">Gửi xe không giới hạn, không trừ tiền mỗi lượt.</p><button class="btn ghost" data-act="buyPass">Gia hạn thêm ' + me.passDays + ' ngày</button>'
      : '<div class="h">Vé tháng</div><div><b>' + m(me.passPrice) + '</b> / ' + me.passDays + ' ngày, gửi không giới hạn</div>' +
        '<p class="muted" style="margin:4px 0 0">Có lợi khi gửi từ ' + Math.ceil(me.passPrice / me.fee) + ' lượt/tháng.</p><button class="btn alt" data-act="buyPass">Mua vé tháng</button>';
    const tx = S.tx === null ? LOADING : S.tx.length ? '<ul class="list">' + S.tx.map(t =>
      '<li><div><div>' + esc(t.label) + '</div><div class="muted">' + f.date(t.t) + ' · ' + f.time(t.t) + '</div></div>' +
      '<div class="amt-r' + (t.amount > 0 ? ' ok' : '') + '">' + (t.amount > 0 ? '+' : t.amount < 0 ? '−' : '') + m(Math.abs(t.amount)) + '</div></li>').join('') + '</ul>'
      : '<p class="muted">Chưa có giao dịch.</p>';
    return '<div class="card wl-bal"><div>Số dư ví ParkQR</div><div class="wl-amt">' + m(me.balance) + '</div><button class="btn" data-act="topup">Nạp tiền</button></div>' +
      '<div class="card">' + pass + '</div>' +
      '<p class="muted" style="margin:0 2px 12px">Phí gửi xe: ' + m(me.fee) + '/lượt, tự trừ khi quét mã ở cổng ra' + (passOn() ? ' (đang dùng vé tháng nên không trừ)' : '') + '.</p>' +
      '<div class="card"><div class="h">Giao dịch gần đây</div>' + tx + '</div>';
  }

  /* ---------- tab Lịch sử ---------- */
  function renderHistory() {
    if (S.hist === null) return LOADING;
    const done = S.hist.filter(h => h.tOut), from = Date.now() - 30 * DAY;
    const n30 = done.filter(h => h.tOut >= from).length;
    const paid = done.reduce((s, h) => s + (h.fee || 0), 0);
    const i = S.me.inside;
    const rows = done.map(h =>
      '<li><div><div><b>Khu ' + esc(h.zone) + '</b> · Hàng ' + esc(h.row) + '</div><div class="muted">' + f.date(h.tIn) + ' · ' + f.time(h.tIn) + ' → ' + f.time(h.tOut) + ' (' + f.dur(h.tOut - h.tIn) + ')</div></div>' +
      '<div class="hs-r"><div><b>' + f.money(h.fee || 0) + '</b></div><div class="muted">' + esc(f.pay(h.pay)) + '</div></div></li>').join('');
    return (i ? '<div class="card tint"><b>Đang gửi</b> · Khu ' + esc(i.zone) + ' · Hàng ' + esc(i.row) + ' · vào lúc ' + f.time(i.tIn) + '</div>' : '') +
      '<div class="hs-sum"><div class="card"><span class="muted">Lượt gửi 30 ngày</span><b>' + n30 + '</b></div><div class="card"><span class="muted">Tổng đã trả</span><b>' + f.money(paid) + '</b></div></div>' +
      '<div class="card">' + (rows ? '<ul class="list">' + rows + '</ul>' : '<p class="muted">Chưa có lượt gửi xe nào.</p>') + '</div>' +
      '<p class="muted center">Không còn vé giấy: mọi lượt gửi đều lưu trong app.</p>' +
      '<button class="btn ghost" data-act="logout">Đăng xuất (' + esc(S.me.id) + ')</button>';
  }

  /* ---------- vẽ màn hình ---------- */
  const VIEWS = { qr: renderQr, spots: renderSpots, wallet: renderWallet, history: renderHistory };
  function render() {
    if (!S.me) return;
    if (!VIEWS[S.tab]) S.tab = 'qr';
    $('vtitle').textContent = TABS[S.tab].title;
    $('view').innerHTML = VIEWS[S.tab]();
    if (S.tab === 'qr') paintQr();
    $('tabs').innerHTML = Object.entries(TABS).map(([k, t]) =>
      '<button data-act="tab" data-arg="' + k + '"' + (k === S.tab ? ' aria-current="page"' : '') + '>' + t.icon + '<span>' + t.label + '</span></button>').join('');
  }

  // tải dữ liệu riêng của tab (lịch sử / giao dịch) mỗi lần mở tab
  async function loadTab(t) {
    try {
      if (t === 'history') S.hist = await call('GET', '/api/me/history');
      else if (t === 'wallet') S.tx = await call('GET', '/api/me/tx');
      else if (t === 'qr' && qrLeft() <= 0) return loadQr();
      else return;
      if (S.tab === t) render();
    } catch (e) { fail(e); }
  }
  function go(t) {
    S.tab = t; try { localStorage.setItem('parkqr-tab', t); } catch {}
    render(); window.scrollTo(0, 0); loadTab(t); wake();
  }

  // cuộn tới sơ đồ để thấy đường đi
  const showMap = () => document.querySelector('.sp-map')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });

  // giữ màn hình sáng khi đang mở mã QR (nếu trình duyệt hỗ trợ)
  let lock = null;
  async function wake() {
    try {
      if (S.tab === 'qr' && !document.hidden && 'wakeLock' in navigator) { if (!lock) { lock = await navigator.wakeLock.request('screen'); lock.onrelease = () => { lock = null; }; } }
      else if (lock) { await lock.release(); lock = null; }
    } catch {}
  }

  /* ---------- realtime ---------- */
  function connect() {
    sock = A.socket();
    let first = true;
    sock.on('connect', () => {
      S.online = true; $('net').hidden = true;
      if (!first) refreshMe(); // kết nối lại: có thể đã lỡ sự kiện
      first = false;
      if (S.tab === 'spots') render();
    });
    sock.on('disconnect', () => { S.online = false; $('net').hidden = false; if (S.tab === 'spots') render(); });
    sock.on('zones', z => { S.zones = z; S.zonesAt = Date.now(); if (S.tab === 'spots' || (S.tab === 'qr' && !S.me?.inside)) render(); });
    sock.on('me', d => {
      if (d.student) S.me = d.student;
      S.hist = null; S.tx = null;
      if (d.type === 'in') {
        S.sel = d.zone;
        navigator.vibrate?.([80, 60, 80]);
        flash({ kind: 'ok', title: 'Đã gửi xe', big: 'Khu ' + esc(d.zone) + ' · Hàng ' + esc(d.row),
          lines: ['Vào lúc ' + f.time(d.tIn) + '. App đã nhớ vị trí xe, không cần giữ vé giấy.'],
          btn: { label: 'Chỉ đường tới xe', act: 'findCar' } });
      } else if (d.type === 'out') {
        navigator.vibrate?.(120);
        const how = d.pay === 'pass' ? 'Đã dùng vé tháng, không trừ tiền.'
          : d.pay === 'cash' ? 'Đã trả ' + f.money(d.fee) + ' tiền mặt cho bảo vệ.'
          : 'Đã trừ <b>' + f.money(d.fee) + '</b> từ ví. Số dư còn ' + f.money(S.me.balance) + '.';
        flash({ kind: 'ok', title: 'Tạm biệt, hẹn gặp lại!', big: 'Khu ' + esc(d.zone) + ' · Hàng ' + esc(d.row),
          lines: [how, 'Thời gian gửi: ' + f.dur(d.tOut - d.tIn) + ' (' + f.time(d.tIn) + ' → ' + f.time(d.tOut) + ').'] });
      }
      render(); loadTab(S.tab);
    });
  }
  async function refreshMe() {
    try { S.me = await call('GET', '/api/me'); render(); loadTab(S.tab); } catch (e) { fail(e); }
  }

  /* ---------- khởi động / đăng nhập ---------- */
  function showLogin(msg) {
    close(); $('app').hidden = true; $('login').hidden = false;
    $('lerr').textContent = msg || '';
    $('lbtn').disabled = false; $('lbtn').textContent = 'Đăng nhập';
  }
  async function start() {
    $('login').hidden = true; $('app').hidden = false;
    $('view').innerHTML = LOADING;
    try {
      const [me, zones, cfg] = await Promise.all([call('GET', '/api/me'), call('GET', '/api/zones'), call('GET', '/api/config')]);
      Object.assign(S, { me, zones, cfg, zonesAt: Date.now() });
      render(); connect(); loadTab(S.tab); wake();
    } catch (e) {
      if (e.status === 401) return;
      $('view').innerHTML = '<div class="errbox"><div class="h">Không tải được dữ liệu</div><p class="muted">' + esc(e.message) + '</p><button class="btn" data-act="retry">Thử lại</button></div>';
    }
  }

  $('loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const id = $('lid').value.trim().toUpperCase(), pw = $('lpw').value;
    if (!id || !pw) { $('lerr').textContent = 'Nhập mã sinh viên và mật khẩu.'; return; }
    $('lbtn').disabled = true; $('lbtn').textContent = 'Đang đăng nhập…'; $('lerr').textContent = '';
    try {
      await A.login(id, pw).catch(err => { if (!err.status) err.message = 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.'; throw err; });
      $('lpw').value = '';
      start();
    } catch (err) {
      $('lerr').textContent = err.message;
      $('lbtn').disabled = false; $('lbtn').textContent = 'Đăng nhập';
    }
  });

  // token hết hạn (401) hoặc bấm đăng xuất → về màn đăng nhập
  let leaving = false;
  A.onLogout(() => {
    sock?.disconnect(); sock = null;
    const wasIn = !!S.me && !leaving; leaving = false;
    Object.assign(S, { me: null, qr: null, hist: null, tx: null });
    showLogin(wasIn ? 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.' : '');
  });

  /* ---------- hành động ---------- */
  const acts = {
    close, retry: start,
    tab: t => { close(); go(t); },
    findCar: () => { close(); if (S.me?.inside) S.sel = S.me.inside.zone; go('spots'); showMap(); },
    pickZone: (z, el) => { S.sel = z; render(); if (el.tagName === 'BUTTON') showMap(); },
    logout: () => modal('<div class="h">Đăng xuất?</div><p class="muted" style="margin:0">Bạn cần đăng nhập lại để lấy mã QR gửi xe.</p>' +
      '<button class="btn alt" data-act="logoutGo">Đăng xuất</button><button class="btn ghost" data-act="close">Huỷ</button>'),
    logoutGo: () => { leaving = true; A.logout(); },

    topup: () => modal('<div class="h">Nạp tiền vào ví</div><p class="muted" style="margin:0 0 10px">Số dư hiện tại: ' + f.money(S.me.balance) + '</p>' +
      '<div class="wl-opts">' + S.cfg.topupAmounts.map(a => '<button class="btn" data-act="topupGo" data-arg="' + (+a) + '">' + f.money(a) + '</button>').join('') + '</div>' +
      '<p class="muted center">Thanh toán qua ứng dụng ngân hàng <span class="wl-sim">giả lập</span></p><button class="btn ghost" data-act="close">Huỷ</button>'),
    topupGo: async a => {
      if (busy) return; busy = true;
      wait('Đang chuyển tới ngân hàng…');
      try {
        await sleep(700);
        S.me = await call('POST', '/api/me/topup', { amount: +a });
        flash({ kind: 'ok', title: 'Nạp tiền thành công', big: '+' + f.money(+a), lines: ['Số dư mới: ' + f.money(S.me.balance)] });
        render(); loadTab('wallet');
      } catch (e) { if (e.status !== 401) flash({ kind: 'bad', title: 'Nạp tiền không thành công', lines: [esc(e.message)] }); }
      finally { busy = false; }
    },

    buyPass: () => {
      const me = S.me, enough = me.balance >= me.passPrice;
      modal('<div class="h">' + (passOn() ? 'Gia hạn vé tháng' : 'Mua vé tháng') + '</div>' +
        '<div class="row"><span>Giá</span><b>' + f.money(me.passPrice) + '</b></div><div class="row"><span>Thời hạn</span><b>' + me.passDays + ' ngày</b></div>' +
        (passOn() ? '<p class="muted" style="margin:6px 0 0">Cộng thêm ' + me.passDays + ' ngày sau hạn hiện tại (' + f.date(me.passUntil) + ').</p>' : '') +
        '<button class="btn" data-act="buyGo" data-arg="wallet"' + (enough ? '' : ' disabled') + '>Trả bằng ví (số dư ' + f.money(me.balance) + ')</button>' +
        (enough ? '' : '<p class="muted center" style="margin:4px 0 0">Số dư ví không đủ.</p>') +
        '<button class="btn alt" data-act="buyGo" data-arg="bank">Trả qua ngân hàng (giả lập)</button>' +
        '<button class="btn ghost" data-act="close">Huỷ</button>');
    },
    buyGo: async method => {
      if (busy) return; busy = true;
      if (method === 'bank') wait('Đang chuyển tới ngân hàng…');
      try {
        if (method === 'bank') await sleep(700);
        S.me = await call('POST', '/api/me/pass', { method });
        flash({ kind: 'ok', title: 'Mua vé tháng thành công', lines: ['Vé dùng đến <b>' + f.date(S.me.passUntil) + '</b>.',
          method === 'wallet' ? 'Đã trừ ' + f.money(S.me.passPrice) + ' từ ví. Số dư: ' + f.money(S.me.balance) : 'Đã thanh toán ' + f.money(S.me.passPrice) + ' qua ngân hàng (giả lập).'] });
        render(); loadTab('wallet');
      } catch (e) { if (e.status !== 401) flash({ kind: 'bad', title: 'Chưa mua được vé tháng', lines: [esc(e.message)] }); }
      finally { busy = false; }
    },
  };

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (b && acts[b.dataset.act]) { if (!b.disabled) acts[b.dataset.act](b.dataset.arg, b); return; }
    if (e.target.id === 'ov' && !busy) close();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !busy) close(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !S.me) return;
    wake();
    if (S.tab === 'qr' && qrLeft() <= 0) loadQr();
  });

  // mỗi giây: đếm ngược mã QR, thời gian đã gửi; hết hạn thì lấy mã mới
  setInterval(() => {
    if (!S.me || S.tab !== 'qr' || document.hidden) return;
    const left = qrLeft();
    const l = $('qr-left'); if (l) l.textContent = left || '…';
    if (left <= 0) { $('qr-code')?.classList.add('stale'); loadQr(); }
    const s = $('qr-since'); if (s && S.me.inside) s.textContent = since(S.me.inside.tIn);
  }, 1000);

  if (A.token) start(); else showLogin();
}
