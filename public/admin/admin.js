// Trang quản lý bãi xe (tổ bảo vệ). Dữ liệu server luôn qua PQ.esc trước khi ghép HTML.
const A = PQ.client('staff');
const { esc, fmt } = PQ;
const $ = s => document.querySelector(s);
let FEE = 3000;   // phí 1 lượt, cập nhật từ /api/admin/stats

let sock = null, inside = [], zones = [], refreshTimer = null, tick = null, cashTarget = null;

/* ---------- tiện ích ---------- */
function toast(msg, bad) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(t._h); t._h = setTimeout(() => t.className = 'toast', 3500);
}
const n = v => (+v || 0).toLocaleString('vi-VN');

/* ---------- đăng nhập / đăng xuất ---------- */
function showLogin() {
  clearInterval(tick); sock?.disconnect(); sock = null;
  $('#dash').hidden = true; $('#login').hidden = false;
  $('#pin').value = ''; $('#pin').focus();
}
$('#loginForm').onsubmit = async e => {
  e.preventDefault();
  $('#loginErr').textContent = '';
  try { await A.staffLogin($('#pin').value.trim()); start(); }
  catch (err) { $('#loginErr').textContent = err.message; $('#pin').select(); }
};
$('#logout').onclick = () => A.logout();
A.onLogout(showLogin);

function start() {
  $('#login').hidden = true; $('#dash').hidden = false;
  sock = A.socket();
  let first = true;
  sock.on('connect', () => { $('#live').className = 'live on'; $('#live').textContent = 'Realtime'; if (!first) refresh(true); first = false; });   // kết nối lại → tải lại cho đủ
  sock.on('disconnect', () => { $('#live').className = 'live'; $('#live').textContent = 'Mất kết nối'; });
  sock.on('zones', z => { zones = z; renderZones(); });
  sock.on('event', ev => { addEvent(ev, true); refreshSoon(); });
  clearInterval(tick);
  tick = setInterval(() => { clock(); if (new Date().getSeconds() % 30 === 0) refresh(); }, 1000);
  clock(); loadSim(); refresh(true);
}
function clock() {
  const d = new Date();
  $('#clock').textContent = d.toLocaleDateString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit' }) + ' · ' + d.toLocaleTimeString('vi-VN');
}

/* ---------- làm mới số liệu ---------- */
function refreshSoon() { clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 600); }   // gộp nhiều sự kiện liên tiếp
async function refresh(withEvents) {
  try {
    const [st, ins, evs] = await Promise.all([
      A.api('GET', '/api/admin/stats'), A.api('GET', '/api/admin/inside'),
      withEvents ? A.api('GET', '/api/admin/events') : null]);
    inside = ins; zones = st.zones; if (st.fee) FEE = st.fee;
    renderStats(st); renderZones(); renderChart(st.hourly); renderInside();
    if (evs) { $('#events').innerHTML = ''; evs.slice().reverse().forEach(ev => addEvent(ev)); }
  } catch (err) { if (err.status !== 401) toast('Không tải được số liệu: ' + err.message, true); }
}

function renderStats(s) {
  const outs = s.hourly.reduce((a, h) => a + h.out, 0);
  $('#kInside').textContent = n(s.insideCount);
  $('#kCount').textContent = n(s.count);
  $('#kOut').textContent = outs + ' lượt ra';
  $('#kRev').textContent = fmt.money(s.revenue);
  $('#kCash').textContent = fmt.money(s.cash);
  $('#kPass').textContent = n(s.passSales);
  $('#kPassRev').textContent = fmt.money(s.passRevenue);
}

/* ---------- chỗ trống từng khu ---------- */
// Số xe không dùng app (server trả trong Zone.other)
const otherOf = z => z.other ?? Math.max(0, z.used - inside.filter(r => r.zone === z.id).length);
function renderZones() {
  const box = $('#zones');
  for (const z of zones) {
    let el = box.querySelector(`[data-zone="${CSS.escape(z.id)}"]`);
    if (!el) {
      el = document.createElement('div');
      el.dataset.zone = z.id;
      el.innerHTML = `<div class="zone-h"><b>${esc(z.name)}</b><span class="meta"></span></div>
        <div class="free"></div><div class="meter"><i></i></div>
        <form class="other"><label for="o-${esc(z.id)}">Xe không dùng app</label>
          <input id="o-${esc(z.id)}" type="number" min="0" max="${+z.cap}" step="1" required>
          <button class="btn primary" type="submit">Lưu</button></form>`;
      el.querySelector('form').onsubmit = e => { e.preventDefault(); saveOther(z.id, e.target.elements[0]); };
      box.append(el);
    }
    const pct = z.cap ? Math.round(z.used / z.cap * 100) : 100;
    el.className = 'zone ' + (pct >= 95 ? 'lv-bad' : pct >= 80 ? 'lv-warn' : 'lv-ok');
    el.querySelector('.meta').textContent = `${z.used}/${z.cap} xe · ${pct}%`;
    el.querySelector('.free').innerHTML = `${+z.free}<small>chỗ trống</small>`;
    el.querySelector('.meter i').style.width = pct + '%';
    const inp = el.querySelector('input');
    if (document.activeElement !== inp) inp.value = otherOf(z);   // không ghi đè khi đang gõ
  }
}
async function saveOther(id, inp) {
  try { zones = await A.api('POST', '/api/admin/zones/' + encodeURIComponent(id), { other: +inp.value }); inp.blur(); renderZones(); toast('Đã cập nhật Khu ' + id); }
  catch (err) { toast(err.message, true); }
}

async function loadSim() { try { $('#sim').checked = (await A.api('GET', '/api/admin/sim')).on; } catch {} }
$('#sim').onchange = async e => {
  try { e.target.checked = (await A.api('POST', '/api/admin/sim', { on: e.target.checked })).on; toast(e.target.checked ? 'Đang mô phỏng xe khác ra vào' : 'Đã tắt mô phỏng'); }
  catch (err) { e.target.checked = !e.target.checked; toast(err.message, true); }
};

/* ---------- biểu đồ theo giờ (SVG tự vẽ) ---------- */
function renderChart(hourly) {
  const used = hourly.filter(h => h.in || h.out).map(h => h.h);
  const lo = Math.min(6, ...used), hi = Math.max(22, ...used);
  const hrs = hourly.slice(lo, hi + 1);
  const max = Math.max(4, ...hrs.map(h => Math.max(h.in, h.out)));
  const step = Math.ceil(max / 4), top = step * 4;
  const W = 40, H = 150, L = 28, T = 14, bw = 13;
  const y = v => T + H - v / top * H;
  const nowH = new Date().getHours();
  let s = '';
  for (let v = 0; v <= top; v += step) s += `<line class="grid" x1="${L}" x2="${L + hrs.length * W}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  hrs.forEach((h, i) => {
    const x = L + i * W;
    if (h.h === nowH) s += `<rect class="now" x="${x}" y="${T}" width="${W}" height="${H}"/>`;
    for (const [k, dx] of [['in', 6], ['out', 6 + bw + 2]]) {
      const v = h[k];
      if (v) s += `<rect class="${k}" x="${x + dx}" y="${y(v)}" width="${bw}" height="${H + T - y(v)}" rx="2"><title>${h.h}h: ${v} lượt ${k === 'in' ? 'vào' : 'ra'}</title></rect>
        <text class="val" x="${x + dx + bw / 2}" y="${y(v) - 3}" text-anchor="middle">${v}</text>`;
    }
    s += `<text x="${x + W / 2}" y="${T + H + 16}" text-anchor="middle"${h.h === nowH ? ' style="fill:var(--orange);font-weight:700"' : ''}>${h.h}h</text>`;
  });
  const w = L + hrs.length * W + 4;
  $('#chart').innerHTML = `<svg viewBox="0 0 ${w} ${T + H + 24}" role="img" aria-label="Lượt vào và ra theo giờ hôm nay">${s}</svg>`;
  $('#chart').scrollLeft = 1e4;   // màn hẹp: cuộn tới giờ mới nhất
}

/* ---------- xe đang trong bãi ---------- */
function renderInside() {
  const q = $('#filter').value.trim().toLowerCase();
  const rows = inside.filter(r => !q || [r.name, r.studentId, r.plate, 'khu ' + r.zone].join(' ').toLowerCase().includes(q));
  $('#insideN').textContent = inside.length;
  const now = Date.now();
  $('#insideBody').innerHTML = rows.map(r => `<tr>
    <td>${r.photoIn
      ? `<button class="thumb" type="button" data-photo="${esc(r.photoIn)}" data-cap="${esc(r.name + ' · ' + r.plate + ' · vào ' + fmt.time(r.tIn))}" aria-label="Xem ảnh lúc vào"><img class="thumb" src="${esc(A.photo(r.photoIn))}" alt="" loading="lazy"></button>`
      : '<div class="nophoto">Không có ảnh</div>'}</td>
    <td><b>${esc(r.name)}</b><div class="id">${esc(r.studentId)}</div></td>
    <td class="plate">${esc(r.plate)}</td>
    <td>Khu ${esc(r.zone)} · H${esc(r.row)}</td>
    <td>${fmt.time(r.tIn)}${new Date(r.tIn).toDateString() !== new Date().toDateString() ? ' <span class="mono">' + fmt.date(r.tIn) + '</span>' : ''}</td>
    <td class="${now - r.tIn > 12 * 36e5 ? 'long' : ''}">${fmt.dur(now - r.tIn)}</td></tr>`).join('')
    || `<tr><td colspan="6" class="empty">${inside.length ? 'Không có xe khớp bộ lọc' : 'Bãi chưa có xe dùng app'}</td></tr>`;
}
$('#filter').oninput = renderInside;
$('#insideBody').onclick = e => {
  const b = e.target.closest('[data-photo]');
  if (!b) return;
  $('#photoBig').src = A.photo(b.dataset.photo);
  $('#photoCap').textContent = b.dataset.cap;
  $('#photoDlg').showModal();
};
$('#photoDlg').onclick = e => { if (e.target === e.currentTarget) e.currentTarget.close(); };   // bấm nền để đóng

/* ---------- xử lý sự cố ---------- */
let found = [];
$('#findForm').onsubmit = e => { e.preventDefault(); find(); };
async function find() {
  const q = $('#q').value.trim();
  if (!q) return;
  try { found = await A.api('GET', '/api/admin/find?q=' + encodeURIComponent(q)); }
  catch (err) { return toast(err.message, true); }
  $('#found').innerHTML = found.map((s, i) => `<div class="hit">
      <b>${esc(s.name)}</b><span class="mono">${esc(s.id)} · ${esc(s.plate)}</span>
      ${s.inside
        ? `<div class="st in-yes">Đang trong bãi: Khu ${esc(s.inside.zone)} · Hàng ${esc(s.inside.row)} · vào ${fmt.time(s.inside.tIn)} (${fmt.dur(Date.now() - s.inside.tIn)})</div>
           <button class="btn warn" type="button" data-cash="${i}">Cho ra – thu tiền mặt ${fmt.money(FEE)}</button>`
        : '<div class="st in-no">Không có xe trong bãi</div>'}
    </div>`).join('') || '<p class="note">Không tìm thấy sinh viên nào.</p>';
}
$('#found').onclick = e => {
  const b = e.target.closest('[data-cash]');
  if (!b) return;
  cashTarget = found[+b.dataset.cash];
  const s = cashTarget, r = inside.find(x => x.sessionId === s.inside.sessionId);
  $('#cashInfo').innerHTML = `${r?.photoIn ? `<img class="pic" src="${esc(A.photo(r.photoIn))}" alt="Ảnh lúc xe vào">` : ''}
    <dl><dt>Sinh viên</dt><dd>${esc(s.name)} (${esc(s.id)})</dd>
    <dt>Biển số</dt><dd>${esc(s.plate)}</dd>
    <dt>Vị trí</dt><dd>Khu ${esc(s.inside.zone)} · Hàng ${esc(s.inside.row)}</dd>
    <dt>Giờ vào</dt><dd>${fmt.time(s.inside.tIn)} (${fmt.dur(Date.now() - s.inside.tIn)})</dd>
    <dt>Thu</dt><dd>${fmt.money(FEE)} tiền mặt</dd></dl>
    <p class="note">Đối chiếu thẻ sinh viên / giấy tờ xe và biển số trước khi cho ra.</p>`;
  $('#cashErr').textContent = '';
  $('#cashOk').disabled = false;
  $('#cashDlg').showModal();
};
$('#cashCancel').onclick = () => $('#cashDlg').close();
$('#cashOk').onclick = async () => {
  $('#cashOk').disabled = true;
  try {
    const r = await A.api('POST', '/api/gate/confirm', { sessionId: cashTarget.inside.sessionId, cash: true });
    $('#cashDlg').close();
    toast(`${r.student.name} đã ra – thu ${fmt.money(r.fee)} tiền mặt`);
    find(); refresh();
  } catch (err) { $('#cashErr').textContent = err.message; $('#cashOk').disabled = false; }
};

/* ---------- nhật ký ---------- */
function addEvent(ev, fresh) {
  const ol = $('#events');
  const li = document.createElement('li');
  li.className = esc(ev.level) + (fresh ? ' new' : '');
  li.innerHTML = `<time title="${esc(new Date(ev.t).toLocaleString('vi-VN'))}">${fmt.time(ev.t)}</time><span>${esc(ev.message)}</span>`;
  ol.prepend(li);
  while (ol.children.length > 100) ol.lastChild.remove();
}

/* ---------- khởi động ---------- */
A.token ? start() : showLogin();
